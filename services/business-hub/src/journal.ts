import { requireSettledInventory } from './stock.js';
import { z } from 'zod';
import { yuan, type Journal } from '@evowork/industrial-runtime';
import { check, valid, manager, digest, text, type Context } from './domain.js';
import { balances } from './reports.js';

const chart: Record<string, [string, string]> = {
  '1002': ['银行存款', '资产'],
  '1122': ['应收账款', '资产'],
  '1123': ['预付账款', '资产'],
  '1403': ['原材料', '资产'],
  '1405': ['库存商品', '资产'],
  '2202': ['应付账款', '负债'],
  '2203': ['预收账款', '负债'],
  '2221': ['应交税费', '负债'],
  '4103': ['本年利润', '权益'],
  '4104': ['利润分配', '权益'],
  '6001': ['主营业务收入', '收入'],
  '6401': ['主营业务成本', '费用'],
  '6602': ['管理费用', '费用'],
};
type Aux = Record<string, string>;
type Line = { code: string; amount: bigint; aux: Aux };
const total = (lines: Line[]) => lines.reduce((v, l) => v + l.amount, 0n);
async function starting(c: Context) {
  return (
    await c.db.query('select start_period from biz_journals where tenant_id=$1', [c.a.tenantId])
  ).rows[0]?.start_period as string | undefined;
}
async function opening(c: Context) {
  const { accounts, bills, flows } = await balances(c, c.period);
  const sums: Record<string, bigint> = {};
  function add(code: string, n: bigint) {
    sums[code] = (sums[code] ?? 0n) + n;
  }
  for (const a of accounts) add('1002', BigInt(a.balance));
  for (const b of bills)
    add(
      b.kind === 'customer' ? '1122' : '2202',
      BigInt(b.balance) * (b.kind === 'customer' ? 1n : -1n),
    );
  for (const f of flows)
    if (f.kind !== 'expense')
      add(
        f.kind === 'customer' ? '2203' : '1123',
        BigInt(f.available) * (f.kind === 'customer' ? -1n : 1n),
      );
  for (const r of (
    await c.db.query(
      'select item_type,sum(cost_fen) amount from biz_inventory join biz_items on biz_inventory.tenant_id=biz_items.tenant_id and item_id=id where biz_items.tenant_id=$1 group by item_type',
      [c.a.tenantId],
    )
  ).rows)
    add(r.item_type === 'sku' ? '1405' : '1403', BigInt(r.amount));
  add('4104', -Object.values(sums).reduce((a, n) => a + n, 0n));
  return Object.entries(sums)
    .filter(([, n]) => n !== 0n)
    .map(([code, n]) => ({ code, name: chart[code]![0], fen: String(n) }));
}
async function post(
  c: Context,
  period: string,
  kind: string,
  summary: string,
  lines: Line[],
  source: string | null = null,
) {
  if (!lines.length) return;
  valid(total(lines) === 0n && lines.length >= 2, '凭证借贷不平，已回滚');
  const no =
    period.replace('-', '') +
    '-' +
    String(
      Number(
        (
          await c.db.query(
            'select count(*) n from biz_vouchers where tenant_id=$1 and fiscal_period=$2',
            [c.a.tenantId, period],
          )
        ).rows[0].n,
      ) + 1,
    ).padStart(7, '0');
  await c.db.query(
    `insert into biz_vouchers(voucher_no,voucher_date,fiscal_period,summary,posted_by,kind,source_id)
 values($1,case when $6 in ('close','period_cost') or $2<to_char(clock_timestamp() at time zone 'UTC','YYYY-MM') then (to_date($2||'-01','YYYY-MM-DD')+interval '1 month - 1 day')::date else (clock_timestamp() at time zone 'UTC')::date end,$2,$3,$4,$6,$5)`,
    [no, period, summary, c.a.userId, source, kind],
  );
  for (const [i, { code, amount, aux }] of lines.entries())
    await c.db.query(
      'insert into biz_voucher_lines(voucher_no,line_no,account_code,debit_fen,credit_fen,aux) values($1,$2,$3,$4,$5,$6)',
      [
        no,
        i + 1,
        code,
        amount > 0n ? String(amount) : '0',
        amount < 0n ? String(-amount) : '0',
        aux,
      ],
    );
}
const labels: Record<string, string> = {
  period_cost: '月末加权成本调整',
  account: '账户期初',
  opening: '期初入库',
  opening_balance: '期初往来',
  adjust: '库存盘点',
  sale_out: '销售出库',
  sale_return: '销售退货',
  purchase_in: '采购入库',
  purchase_return: '采购退货',
  assembly: '组装入库',
  reverse: '冲销',
  pay: '收付款',
  expense: '费用支出',
  allocate: '往来核销',
  fee_adjust: '加工费调整',
  reverse_cash: '资金冲销',
};
export async function autoPost(c: Context) {
  const enabled = !!(await starting(c));
  for (const id of c.events) {
    const rows = async (q: string) => (await c.db.query(q, [c.a.tenantId, id])).rows;
    const [s] = await rows(
      `select s.*,o.kind original from biz_stock_docs s left join biz_stock_docs o on o.tenant_id=s.tenant_id and o.id=s.details->>'original' where s.tenant_id=$1 and s.id=$2`,
    );
    if (s.kind === 'policy') continue;
    const kind = s.kind === 'reverse' ? s.original : s.kind;
    const financial = [
      'account',
      'pay',
      'expense',
      'reverse_cash',
      'allocate',
      'opening_balance',
      'fee_adjust',
    ].includes(kind);
    await c.db.query(
      `insert into biz_work_records(id,source,status,app_id,owner_user_id,initiator_user_id,department_id,linked_doc_id,kind) values($1,'auto','completed',$2,$3,$3,$4,$5,$6)`,
      [
        id,
        financial ? 'psi.finance' : 'psi.inventory',
        c.a.userId,
        c.a.departmentId,
        s.doc_id,
        labels[s.kind] ?? s.kind,
      ],
    );
    if (!enabled) continue;
    const lines: Line[] = [],
      base: Aux = {};
    if (s.doc_id) base.order = s.doc_id;
    if (c.a.departmentId) base.department = c.a.departmentId;
    function add(code: string, n: bigint, aux: Aux = {}) {
      if (n) lines.push({ code, amount: n, aux: { ...base, ...aux } });
    }
    let inventory = 0n;
    for (const r of await rows(
      'select l.cost_fen,i.item_type,l.move_type,l.item_id from biz_inventory_ledger l join biz_items i on i.tenant_id=l.tenant_id and i.id=l.item_id where l.tenant_id=$1 and l.stock_id=$2',
    )) {
      const n = BigInt(r.cost_fen);
      add(r.item_type === 'sku' ? '1405' : '1403', n, { item: r.item_id });
      if (r.move_type === 'cost_adjust') add('6401', -n);
      else inventory += n;
    }
    if (['sale_out', 'sale_return'].includes(kind)) add('6401', -inventory);
    if (kind === 'period_cost') add('6401', -inventory);
    if (kind === 'adjust') add('6602', -inventory);
    if (kind === 'opening') add('4104', -inventory);
    if (kind === 'assembly') add('6602', -BigInt(s.details.inhouse_cost_fen));
    if (kind === 'fee_adjust') {
      add('6401', BigInt(s.details.soldFen));
      add('6602', BigInt(s.details.lossFen ?? 0));
    }
    if (kind === 'account') {
      add('1002', BigInt(s.details.opening));
      add('4104', -BigInt(s.details.opening));
    }
    if (kind === 'opening_balance') {
      for (const b of s.details.balances)
        add(b.kind === 'ar' ? '1122' : '2202', BigInt(b.fen) * (b.kind === 'ar' ? 1n : -1n), {
          [b.kind === 'ar' ? 'customer' : b.party === 'subcontractor' ? 'processor' : 'supplier']:
            b.partner,
        });
      add('4104', -total(lines));
    }
    for (const b of await rows('select * from biz_ar where tenant_id=$1 and stock_id=$2')) {
      add('1122', BigInt(b.amount_fen), { customer: b.partner });
      add('6001', -BigInt(b.net_fen));
      add('2221', -BigInt(b.tax_fen));
    }
    for (const b of await rows('select * from biz_ap where tenant_id=$1 and stock_id=$2')) {
      add('2202', -BigInt(b.amount_fen), {
        [b.kind === 'subcontract' ? 'processor' : 'supplier']: b.partner,
      });
      if (['purchase_in', 'purchase_return'].includes(kind))
        add('2221', BigInt(b.amount_fen) - inventory);
    }
    for (const f of await rows('select * from biz_cash_flows where tenant_id=$1 and id=$2')) {
      const amount = BigInt(f.amount_fen) * (f.kind === 'customer' ? 1n : -1n);
      add('1002', amount, { account: f.account, flow: f.kind });
      add(f.kind === 'customer' ? '2203' : f.kind === 'expense' ? '6602' : '1123', -amount, {
        partner: f.partner,
      });
    }
    for (const r of await rows(
      'select a.*,f.partner from biz_settlements a join biz_cash_flows f on a.tenant_id=f.tenant_id and a.cash_flow_id=f.id where a.tenant_id=$1 and stock_id=$2',
    )) {
      const n = BigInt(r.amount_fen) * (r.ar_id ? 1n : -1n),
        aux = { partner: r.partner };
      add(r.ar_id ? '2203' : '1123', n, aux);
      add(r.ar_id ? '1122' : '2202', -n, aux);
    }
    await post(c, c.period, s.kind, labels[s.kind] ?? s.kind, lines, id);
  }
}
async function trial(c: Context, period: string): Promise<Journal['trial']> {
  return (
    await c.db.query(
      `with movement as (
 select account_code,coalesce(sum(debit_fen-credit_fen) filter(where fiscal_period<$2 or kind='start'),0) prior,
 coalesce(sum(debit_fen) filter(where fiscal_period=$2 and kind<>'start'),0) debit,
 coalesce(sum(credit_fen) filter(where fiscal_period=$2 and kind<>'start'),0) credit
 from biz_voucher_lines join biz_vouchers using(tenant_id,voucher_no) where tenant_id=$1 and fiscal_period<=$2 group by account_code)
 select code,name,category,coalesce(prior,0)::text as before,coalesce(debit,0)::text debit,coalesce(credit,0)::text credit,coalesce(prior+debit-credit,0)::text balance from biz_chart left join movement on account_code=code where tenant_id=$1 order by code`,
      [c.a.tenantId, period],
    )
  ).rows;
}
export async function closeJournal(c: Context, period: string) {
  const start = await starting(c);
  if (!start || period < start) return;
  check(
    !(
      await c.db.query(
        'select from biz_voucher_drafts where tenant_id=$1 and fiscal_period=$2 limit 1',
        [c.a.tenantId, period],
      )
    ).rowCount,
    '请先过账或删除该期间的凭证草稿',
    409,
  );
  const [state] = (
    await c.db.query(
      `select exists(select from generate_series(to_date($2||'-01','YYYY-MM-DD'),to_date($3||'-01','YYYY-MM-DD')-interval '1 month',interval '1 month') m where not exists(select from biz_fiscal_periods where tenant_id=$1 and period=to_char(m,'YYYY-MM') and closed)) gap`,
      [c.a.tenantId, start, period],
    )
  ).rows;
  valid(!state.gap, '请先结转之前月份');
  const lines = (await trial(c, period))
    .filter((a) => ['收入', '费用'].includes(a.category) && a.balance !== '0')
    .map((a) => ({ code: a.code, amount: -BigInt(a.balance), aux: {} }));
  const net = total(lines);
  if (net) lines.push({ code: '4103', amount: -net, aux: {} });
  await post(c, period, 'close', '期末结转损益', lines);
}
const entry = z.strictObject({
  code: z.string().regex(/^\d{4,12}$/),
  fen: z.string().regex(/^-?[1-9]\d{0,15}$/),
});
export async function journal(c: Context, op: string, input: unknown) {
  const t = c.a.tenantId,
    start = await starting(c);
  if (op === 'start_book') {
    check(manager(c) && !start, '需要管理员权限且尚未建账');
    await requireSettledInventory(c);
    const p = z.strictObject({ revision: text }).parse(input),
      initial = await opening(c);
    check(digest([c.period, initial]) === p.revision, '期初余额已变化，请刷新', 409);
    await c.db.query('insert into biz_fiscal_periods(period) values($1) on conflict do nothing', [
      c.period,
    ]);
    check(
      !(
        await c.db.query(
          'select from biz_fiscal_periods where tenant_id=$1 and period=$2 and closed',
          [t, c.period],
        )
      ).rowCount,
      '本月已关账',
      409,
    );
    await c.db.query('insert into biz_journals(start_period) values($1)', [c.period]);
    for (const [code, [name, category]] of Object.entries(chart))
      await c.db.query('insert into biz_chart(code,name,category) values($1,$2,$3)', [
        code,
        name,
        category,
      ]);
    await post(
      c,
      c.period,
      'start',
      '期初建账',
      initial.map((r) => ({ code: r.code, amount: BigInt(r.fen), aux: {} })),
    );
    return {};
  }
  if (op === 'new_account') {
    check(start && manager(c));
    const p = z
      .strictObject({
        code: entry.shape.code,
        name: text,
        category: z.enum(['资产', '负债', '权益', '收入', '费用']),
      })
      .parse(input);
    await c.db.query('insert into biz_chart(code,name,category) values($1,$2,$3)', [
      p.code,
      p.name,
      p.category,
    ]);
    return {};
  }
  if (op === 'post_draft' || op === 'discard_draft') {
    check(start);
    const { id } = z.strictObject({ id: z.uuid() }).parse(input);
    const d = (
      await c.db.query('delete from biz_voucher_drafts where tenant_id=$1 and id=$2 returning *', [
        t,
        id,
      ])
    ).rows[0];
    check(d, '草稿已处理', 409);
    check(d.author === c.a.userId || manager(c), '仅制单人或管理员可以处理此草稿');
    if (op === 'post_draft') {
      const lines = z.array(entry).min(2).max(100).parse(d.lines);
      await post(
        c,
        d.fiscal_period,
        'manual',
        d.summary,
        lines.map((r) => ({ code: r.code, amount: BigInt(r.fen), aux: {} })),
      );
    }
    return {};
  }
  if (op === 'voucher' || op === 'voucher_draft') {
    check(start);
    const p = z.strictObject({ summary: text, lines: z.array(entry).min(2).max(100) }).parse(input);
    await c.db.query('insert into biz_fiscal_periods(period) values($1) on conflict do nothing', [
      c.period,
    ]);
    check(
      !(
        await c.db.query(
          'select from biz_fiscal_periods where tenant_id=$1 and period=$2 and closed',
          [t, c.period],
        )
      ).rowCount,
      '本月已关账',
      409,
    );
    const codes = new Set((await trial(c, c.period)).map((a) => a.code));
    valid(
      p.lines.every((r) => codes.has(r.code)),
      '科目不存在',
    );
    if (op === 'voucher_draft') {
      valid(p.lines.reduce((a, r) => a + BigInt(r.fen), 0n) === 0n, '凭证借贷不平，请核对分录');
      await c.db.query(
        'insert into biz_voucher_drafts(fiscal_period,author,summary,lines) values($1,$2,$3,$4)',
        [c.period, c.a.userId, p.summary, JSON.stringify(p.lines)],
      );
      return {};
    }
    await post(
      c,
      c.period,
      'manual',
      p.summary,
      p.lines.map((r) => ({ code: r.code, amount: BigInt(r.fen), aux: {} })),
    );
    return {};
  }
  const { period } = z
    .strictObject({ period: z.string().regex(/^\d{4}-(0[1-9]|1[012])$/) })
    .parse(input);
  valid(period <= c.period && (!start || period >= start), '所选月份不在账期内');
  const initial = start ? [] : await opening(c);
  const data: Journal = {
    start: start ?? null,
    opening: initial,
    revision: digest([c.period, initial]),
    drafts: (
      await c.db.query(
        'select id,author,summary,lines,(author=$3 or $4) editable from biz_voucher_drafts where tenant_id=$1 and fiscal_period=$2 order by created_at',
        [t, period, c.a.userId, manager(c)],
      )
    ).rows,
    trial: [],
    entries: [],
    statements: [],
  };
  if (!start) return { journal: data };
  data.trial = await trial(c, period);
  data.entries = (
    await c.db.query(
      `select voucher_no,voucher_date::text as "day",status,summary,source_id,posted_by,line_no,account_code,name,debit_fen,credit_fen,aux,kind,category from biz_vouchers join biz_voucher_lines using(tenant_id,voucher_no) join biz_chart on biz_chart.tenant_id=biz_vouchers.tenant_id and code=account_code where biz_vouchers.tenant_id=$1 and fiscal_period=$2 order by voucher_no,line_no`,
      [t, period],
    )
  ).rows;
  const sum = (field: 'before' | 'debit' | 'credit' | 'balance', category?: string) =>
    data.trial
      .filter((a) => !category || a.category === category)
      .reduce((n, r) => n + BigInt(r[field]), 0n);
  valid(!sum('before') && !sum('balance') && sum('debit') === sum('credit'), '试算不平');
  const money = (n: bigint) => yuan(String(n));
  const outstanding = -sum('balance', '收入') - sum('balance', '费用');
  const assets = sum('balance', '资产'),
    debt = -sum('balance', '负债'),
    capital = -sum('balance', '权益') + outstanding;
  valid(assets === debt + capital, '资产负债不平');
  const rows = (category: string, sign: bigint) =>
    data.trial
      .filter((a) => a.category === category)
      .map((a) => [a.name, money(sign * BigInt(a.balance))]);
  const amounts = new Map<string, bigint>(),
    flows = new Map<string, bigint>();
  for (const e of data.entries) {
    if (['start', 'close'].includes(e.kind)) continue;
    const n = BigInt(e.debit_fen) - BigInt(e.credit_fen);
    amounts.set(e.account_code, (amounts.get(e.account_code) ?? 0n) + n);
    if (e.account_code === '1002') {
      const key = e.aux.flow ?? 'other';
      flows.set(key, (flows.get(key) ?? 0n) + n);
    }
  }
  let net = 0n;
  const income = data.trial
    .filter((a) => ['收入', '费用'].includes(a.category))
    .map((a) => {
      const n = amounts.get(a.code) ?? 0n;
      net -= n;
      return [a.name, money(a.category === '收入' ? -n : n)];
    });
  const cash = data.trial.find((a) => a.code === '1002')!,
    change = BigInt(cash.balance) - BigInt(cash.before);
  valid(change === [...flows.values()].reduce((a, b) => a + b, 0n), '现金流量与银行存款不符');
  data.statements = [
    {
      name: '资产负债表',
      rows: [
        ...rows('资产', 1n),
        ['资产合计', money(assets)],
        ...rows('负债', -1n),
        ['负债合计', money(debt)],
        ...rows('权益', -1n),
        ['未结转损益', money(outstanding)],
        ['所有者权益合计', money(capital)],
        ['负债和所有者权益总计', money(debt + capital)],
      ],
    },
    { name: '利润表', rows: [...income, ['净利润', money(net)]] },
    {
      name: '现金流量表',
      rows: [
        ['期初资金', yuan(cash.before)],
        ...Object.entries({
          customer: '销售收款',
          supplier: '采购付款',
          subcontractor: '加工付款',
          expense: '费用支出',
          other: '其他变动',
        }).map(([k, v]) => [v, money(flows.get(k) ?? 0n)]),
        ['资金净变动', money(change)],
        ['期末资金', yuan(cash.balance)],
      ],
    },
  ];
  return { journal: data };
}
