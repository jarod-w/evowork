import { z } from 'zod';
import { finance, methods, type Reply, type Books } from '@evowork/industrial-runtime';
import { D, check, valid, text, has, manager, type Context } from './domain.js';
import { adjustPeriod } from './period-cost.js';
import { closeJournal, journal } from './journal.js';
import { configure } from './layers.js';
import { stockDoc } from './stock.js';
import { books, balances } from './reports.js';
import { reverse, fee } from './reversals.js';
const positive = z.string().regex(/^[1-9]\d{0,15}$/);
const account = z.strictObject({ account: text, opening: z.string().regex(/^\d{1,16}$/) });
const payment = z.strictObject({
  account: text,
  kind: z.enum(['customer', 'supplier', 'subcontractor']),
  partner: text,
  amount: positive,
});
const expense = z.strictObject({
  account: text,
  category: z.enum(['人工', '房租水电', '运费', '销售管理', '其他']),
  amount: positive,
  reason: text,
});
const allocations = z.array(z.strictObject({ id: text, amount: positive })).max(500);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[012])$/);
const policy = z.strictObject({
  category: text.optional(),
  method: z.enum(Object.keys(methods) as (keyof typeof methods)[]),
  deductible: z.boolean().optional(),
});
export const financialOps = [
  'journal',
  'voucher',
  'voucher_draft',
  'post_draft',
  'discard_draft',
  'new_account',
  'start_book',
  'book_settings',
  'books',
  'query_finance',
  'policy',
  'account',
  'pay',
  'allocate',
  'expense',
  'draft_expense',
  'post_expense',
  'discard_expense',
  'reverse_cash',
  'return_goods',
  'reverse',
  'fee_adjust',
  'close',
];
export async function financial(
  c: Context,
  op: string,
  input: unknown,
): Promise<Reply & { model?: unknown; settings?: unknown }> {
  const read =
    op === 'journal' || op === 'book_settings' || op === 'books' || op === 'query_finance';
  check(
    has(c, finance, !read) && c.cost && c.a.dataScope === 'all',
    '需要财务权限、成本可见及全公司数据范围',
  );
  const t = c.a.tenantId;
  if (
    [
      'journal',
      'voucher',
      'voucher_draft',
      'post_draft',
      'discard_draft',
      'new_account',
      'start_book',
    ].includes(op)
  )
    return journal(c, op, input);
  if (op === 'book_settings') {
    check(manager(c));
    z.strictObject({}).parse(input);
    const policies = (
      await c.db.query(
        'select item_category category,costing_method method,locked_at is not null locked from biz_costing_policies where tenant_id=$1 and fiscal_year=$2 order by item_category',
        [t, c.period.slice(0, 4)],
      )
    ).rows;
    const status = (
      await c.db.query(
        "select coalesce((select deductible from biz_books where tenant_id=$1),true) deductible,exists(select 1 from biz_stock_docs where tenant_id=$1 and kind='purchase_in') locked",
        [t],
      )
    ).rows[0];
    return {
      settings: {
        policies,
        ...status,
        period: c.period,
        operate: has(c, finance, true) && !c.readonly,
      },
    };
  }
  if (read) {
    const p = z.strictObject({ period: month.optional() }).parse(input);
    valid(!p.period || p.period <= c.period, '不能查看未来期间');
    const data = await books(c, p.period ?? c.period);
    if (op === 'books') {
      data.expenseDrafts = (
        await c.db.query(
          "select id,category,amount_fen::text amount,reason from biz_expense_drafts where tenant_id=$1 and actor=$2 and status='draft' order by created_at desc",
          [t, c.a.userId],
        )
      ).rows;
      return { books: data };
    }
    return {
      model: {
        period: data.period,
        overdue: data.bills.filter((b) => b.overdue).length,
        open: data.bills.filter((b) => b.balance !== '0').length,
        ...(c.a.allow_cost_to_model ? { reports: data.reports, bills: data.bills } : {}),
      },
    };
  }
  if (op === 'draft_expense') {
    const d = expense.omit({ account: true }).parse(input);
    const row = (
      await c.db.query(
        'insert into biz_expense_drafts(actor,category,amount_fen,reason) values($1,$2,$3,$4) returning id',
        [c.a.userId, d.category, d.amount, d.reason],
      )
    ).rows[0];
    await c.db.query(
      "insert into biz_work_records(id,source,status,app_id,owner_user_id,initiator_user_id,department_id,kind) values($1,$4,'pending','psi.finance',$2,$2,$3,'expense')",
      [row.id, c.a.userId, c.a.departmentId, c.source === 'agent' ? 'agent' : 'manual'],
    );
    return { recordId: row.id };
  }
  if (op === 'post_expense' || op === 'discard_expense') {
    check(c.source === 'ui');
    const p = z.strictObject({ id: z.uuid(), account: text.optional() }).parse(input);
    const d = (
      await c.db.query(
        "select * from biz_expense_drafts where tenant_id=$1 and id=$2 and actor=$3 and status='draft' for update",
        [t, p.id, c.a.userId],
      )
    ).rows[0];
    check(d, '草稿不可用或已处理', 409);
    const posted =
      op === 'post_expense'
        ? await financial(c, 'expense', {
            account: p.account,
            category: d.category,
            amount: d.amount_fen,
            reason: d.reason,
          })
        : undefined;
    await c.db.query(
      'update biz_expense_drafts set status=$3,posted_id=$4 where tenant_id=$1 and id=$2',
      [t, d.id, posted ? 'posted' : 'discarded', posted?.recordId ?? null],
    );
    await c.db.query(
      "update biz_work_records set status='completed',updated_at=now() where tenant_id=$1 and id=$2",
      [t, d.id],
    );
    return posted ?? {};
  }
  if (op === 'policy') {
    check(manager(c));
    const p = policy.parse(input);
    await stockDoc(c, op, null, p);
    await configure(c, p.category ?? '', p.method, p.deductible);
    return {};
  }
  if (op === 'close') {
    const p = z.strictObject({ period: month }).parse(input);
    valid(p.period <= c.period, '不能提前关闭未来月份');
    await adjustPeriod(c, p.period);
    await closeJournal(c, p.period);
    const result = await c.db.query(
      `insert into biz_fiscal_periods(period,closed,closed_by,closed_at) values($1,true,$2,now()) on conflict(tenant_id,period) do update set closed=true,closed_by=$2,closed_at=now() where not biz_fiscal_periods.closed`,
      [p.period, c.a.userId],
    );
    check(result.rowCount, '本月已关账', 409);
    await c.db.query(
      "update biz_vouchers set status='closed' where tenant_id=$1 and fiscal_period=$2 and status='posted'",
      [t, p.period],
    );
    if (p.period.endsWith('-12'))
      await c.db.query(
        `insert into biz_costing_policies(fiscal_year,item_category,costing_method,updated_by) select ($2::int+1)::text,item_category,costing_method,$3 from biz_costing_policies where tenant_id=$1 and fiscal_year=$2::text on conflict do nothing`,
        [t, p.period.slice(0, 4), c.a.userId],
      );
    return {};
  }
  if (op === 'return_goods' || op === 'reverse') return reverse(c, op, input);
  if (op === 'fee_adjust') return fee(c, input);
  if (op === 'account') {
    const a = account.parse(input);
    await stockDoc(c, op, null, a);
    await c.db.query(
      'insert into biz_cash_accounts(name,opening_fen,fiscal_period,actor) values($1,$2,$3,$4)',
      [a.account, a.opening, c.period, c.a.userId],
    );
    return {};
  }
  const data = await balances(c, c.period);
  if (op === 'reverse_cash') {
    const p = z.strictObject({ original: text, reason: text }).parse(input);
    const f = data.flows.find((r) => r.id === p.original && !r.reversed);
    valid(f, '该流水不可冲销');
    const id = await stockDoc(c, op, null, p);
    await c.db.query(
      'insert into biz_cash_flows(id,account,kind,partner,amount_fen,original) values($1,$2,$3,$4,$5,$6)',
      [id, f.account, f.kind, f.partner, new D(f.amount).neg().toFixed(), f.id],
    );
    await c.db.query(
      `insert into biz_settlements(stock_id,cash_flow_id,ar_id,ap_id,amount_fen) select $3,$2,ar_id,ap_id,-sum(amount_fen) from biz_settlements where tenant_id=$1 and cash_flow_id=$2 group by ar_id,ap_id having sum(amount_fen)>0`,
      [t, f.id, id],
    );
    return { recordId: id };
  }
  if (op === 'allocate') {
    const p = z.strictObject({ flow: text, allocations: allocations.min(1) }).parse(input);
    const f = data.flows.find((r) => r.id === p.flow && !r.reversed);
    valid(f && f.kind !== 'expense', '未找到收付款');
    const id = await stockDoc(c, op, null, p);
    await settle(c, data, id, f, p.allocations);
    return { recordId: id };
  }
  const p = op === 'expense' ? expense.parse(input) : payment.extend({ allocations }).parse(input);
  valid(
    data.accounts.some((a) => a.name === p.account),
    '请选择已建资金账户',
  );
  const id = await stockDoc(c, op, null, p);
  const f = 'category' in p ? { kind: 'expense', partner: p.category } : p;
  await c.db.query(
    'insert into biz_cash_flows(id,account,kind,partner,amount_fen) values($1,$2,$3,$4,$5)',
    [id, p.account, f.kind, f.partner, p.amount],
  );
  if ('allocations' in p)
    await settle(c, data, id, { ...p, id, available: p.amount }, p.allocations);
  return { recordId: id };
}
async function settle(
  c: Context,
  data: Pick<Books, 'bills'>,
  id: string,
  f: { id: string; kind: string; partner: string; available: string },
  lines: z.infer<typeof allocations>,
) {
  let remaining = new D(f.available);
  const seen = new Set<string>();
  for (const a of lines) {
    const b = data.bills.find((b) => b.id === a.id && b.partner === f.partner && b.kind === f.kind);
    valid(
      b && !seen.has(a.id) && new D(b.balance).gte(a.amount),
      '核销单据、往来单位或未结金额不符',
    );
    seen.add(a.id);
    remaining = remaining.sub(a.amount);
    valid(remaining.gte(0), '核销金额超过流水余额');
    await c.db.query(
      `insert into biz_settlements(stock_id,cash_flow_id,${f.kind === 'customer' ? 'ar' : 'ap'}_id,amount_fen) values($1,$2,$3,$4)`,
      [id, f.id, b.id, a.amount],
    );
  }
}
