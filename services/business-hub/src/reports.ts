import {
  finance,
  yuan,
  type Books,
  type Party,
  type Bill,
  type Flow,
  type Entry,
} from '@evowork/industrial-runtime';
import { soldFees } from './sold-fees.js';
import { D, has, manager, type Context } from './domain.js';
const sum = (values: string[]) => values.reduce((a, x) => a.add(x), new D(0));
function aggregate(
  rows: { amount_fen: string }[],
  key: (r: Record<string, string>) => string | undefined,
) {
  const totals = new Map<string, InstanceType<typeof D>>();
  for (const r of rows) {
    const k = key(r);
    if (k) totals.set(k, (totals.get(k) ?? new D(0)).add(r.amount_fen));
  }
  return totals;
}
export async function balances(c: Context, period: string) {
  const args = [c.a.tenantId, period];
  const rows = async (sql: string) => (await c.db.query(sql, args)).rows;
  const today = new Date().toISOString().slice(0, 10);
  const asOf =
    period === c.period
      ? today
      : new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), 0))
          .toISOString()
          .slice(0, 10);
  const entries: Entry[] = [],
    bills: Bill[] = [];
  let sales = new D(0);
  const paid = await rows(
    `select x.* from biz_settlements x join biz_stock_docs s on s.tenant_id=x.tenant_id and s.id=x.stock_id where x.tenant_id=$1 and s.fiscal_period<=$2`,
  );
  const allocated = aggregate(paid, (r) => r.cash_flow_id);
  const timestamps = new Map<string, number>();
  const trace: string[][] = [];
  const fees = new Map<string, InstanceType<typeof D>>();
  for (const row of await rows(soldFees('period'))) {
    fees.set(row.shipment, (fees.get(row.shipment) ?? new D(0)).add(row.fen));
  }
  for (const k of ['ar', 'ap']) {
    const all =
      await rows(`select b.*,s.created_at,b.posted_on::text as "day",b.due_date::text due,s.kind event,s.doc_id,d.item_id,
 (select -sum(cost_fen) from biz_inventory_ledger l where l.tenant_id=b.tenant_id and l.stock_id=b.stock_id and move_type in ('sale_out','sale_return')) cost
 from biz_${k} b left join biz_stock_docs s on s.tenant_id=b.tenant_id and s.id=b.stock_id left join biz_documents d on d.tenant_id=s.tenant_id and d.id=s.doc_id where b.tenant_id=$1 and to_char(b.posted_on,'YYYY-MM')<=$2 order by b.posted_on,s.created_at nulls first,b.id`);
    const byBill = aggregate(paid, (r) => r[k + '_id']),
      adjustments = aggregate(all, (r) => r.original);
    for (const r of all) {
      timestamps.set(r.id, r.created_at?.getTime() ?? 0);
      const kind: Party =
        k === 'ar'
          ? 'customer'
          : ['subcontract', 'opening_subcontract'].includes(r.kind)
            ? 'subcontractor'
            : 'supplier';
      entries.push({
        id: r.id,
        date: r.day,
        type:
          r.event === 'fee_adjust'
            ? '加工费调整'
            : r.original
              ? '退货 / 红字冲销'
              : r.kind === 'opening' || r.kind === 'opening_subcontract'
                ? '期初'
                : k === 'ar'
                  ? '销售出库'
                  : r.kind === 'subcontract'
                    ? '加工费'
                    : '采购入库',
        kind,
        partner: r.partner,
        change: r.amount_fen,
      });
      if (k === 'ar' && r.kind !== 'opening') {
        const delta = fees.get(r.stock_id);
        if (r.day.startsWith(period)) {
          sales = sales.add(r.net_fen);
          trace.push([
            r.doc_id,
            r.item_id,
            r.partner,
            yuan(r.net_fen),
            yuan(new D(r.cost ?? 0).add(delta ?? 0).toFixed()),
          ]);
        } else if (delta && !delta.isZero()) {
          // 原单属于往期，补差只影响本期成本，不重计销售收入。
          trace.push([r.doc_id, r.item_id, r.partner, '0.00', yuan(delta.toFixed())]);
        }
      }
      if (r.original) continue;
      const settled = byBill.get(r.id) ?? new D(0),
        adjust = adjustments.get(r.id) ?? new D(0),
        balance = adjust.add(r.amount_fen).sub(settled);
      const days = Math.max(0, (Date.parse(asOf) - Date.parse(r.day)) / 86400000);
      bills.push({
        id: r.id,
        stock: r.stock_id,
        kind,
        partner: r.partner,
        date: r.day,
        due: r.due,
        amount: r.amount_fen,
        adjustment: adjust.toFixed(),
        paid: settled.toFixed(),
        balance: balance.toFixed(),
        days,
        bucket: days <= 30 ? '0–30' : days <= 60 ? '31–60' : days <= 90 ? '61–90' : '90+',
        overdue: !!r.due && r.due < asOf && balance.gt(0),
      });
    }
  }
  const cash = await rows(
    `select f.*,s.created_at,to_char(s.created_at at time zone 'UTC','YYYY-MM-DD') as "day" from biz_cash_flows f join biz_stock_docs s on s.tenant_id=f.tenant_id and s.id=f.id where f.tenant_id=$1 and s.fiscal_period<=$2 order by s.created_at`,
  );
  const cancellations = new Set(cash.map((r) => r.original).filter(Boolean));
  const flows: Flow[] = cash.map((f) => {
    const reversed = !!f.original || cancellations.has(f.id);
    timestamps.set(f.id, f.created_at.getTime());
    if (f.kind !== 'expense')
      entries.push({
        id: f.id,
        date: f.day,
        type: f.original ? '流水冲销' : f.kind === 'customer' ? '收款' : '付款',
        kind: f.kind,
        partner: f.partner,
        change: new D(f.amount_fen).neg().toFixed(),
      });
    return {
      id: f.id,
      account: f.account,
      date: f.day,
      amount: f.amount_fen,
      partner: f.partner,
      kind: f.kind,
      reversed,
      available:
        reversed || f.kind === 'expense'
          ? '0'
          : new D(f.amount_fen).sub(allocated.get(f.id) ?? 0).toFixed(),
    };
  });
  entries.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || (timestamps.get(a.id) ?? 0) - (timestamps.get(b.id) ?? 0),
  );
  const signed = (v: Flow) => (v.kind === 'customer' ? v.amount : new D(v.amount).neg().toFixed());
  const current = flows.filter((f) => f.date.startsWith(period));
  const accounts = (
    await rows(
      'select * from biz_cash_accounts where tenant_id=$1 and fiscal_period<=$2 order by name',
    )
  ).map((a) => ({
    name: String(a.name),
    balance: sum(flows.filter((f) => f.account === a.name).map(signed))
      .add(a.opening_fen)
      .toFixed(),
    change: sum(current.filter((f) => f.account === a.name).map(signed)).toFixed(),
  }));
  return { flows, accounts, sales, bills, entries, trace, current, signed };
}
export async function books(c: Context, period: string): Promise<Books> {
  const rows = async (sql: string) => (await c.db.query(sql, [c.a.tenantId, period])).rows;
  const { flows, accounts, sales, bills, entries, trace, current, signed } = await balances(
    c,
    period,
  );
  const amounts = (kind: Party | 'expense') =>
    sum(current.filter((f) => f.kind === kind).map((f) => f.amount));
  const [cost] = await rows(`select coalesce(sum(cost_fen),0) inventory,
 coalesce(-sum(cost_fen) filter(where fiscal_period=$2 and move_type in ('sale_out','sale_return','cost_adjust')),0) cogs from biz_inventory_ledger where tenant_id=$1 and fiscal_period<=$2`);
  const [assembly] = await rows(
    `select coalesce(sum((details->>'inhouse_cost_fen')::bigint),0) labor,coalesce(sum((details->>'soldFen')::bigint),0) sold,
      coalesce(sum((details->>'lossFen')::bigint),0) -
      (select coalesce(sum(l.cost_fen),0) from biz_inventory_ledger l join biz_stock_docs s
        on s.tenant_id=l.tenant_id and s.id=l.stock_id
        left join biz_stock_docs o on o.tenant_id=s.tenant_id and o.id=s.details->>'original'
        where l.tenant_id=$1 and l.fiscal_period=$2 and
        (s.kind='adjust' or (s.kind='reverse' and o.kind='adjust'))) loss
      from biz_stock_docs where tenant_id=$1 and fiscal_period=$2`,
  );
  const cogs = new D(cost.cogs).add(assembly.sold),
    gross = sales.sub(cogs),
    expenses = amounts('expense').sub(assembly.labor).add(assembly.loss);
  const balance = (customer: boolean) =>
    sum(bills.filter((b) => (b.kind === 'customer') === customer).map((b) => b.balance));
  const advance = (customer: boolean) =>
    sum(flows.filter((f) => (f.kind === 'customer') === customer).map((f) => f.available));
  const funds = sum(accounts.map((a) => a.balance));
  const lines = (values: Record<string, InstanceType<typeof D> | string>) =>
    Object.entries(values).map(([label, n]) => [label, yuan(String(n))]);
  const reports = [
    {
      name: '经营利润表',
      rows: [
        ...lines({
          不含税销售收入: sales,
          销售成本: cogs,
          经营毛利: gross,
          期间费用支出: amounts('expense'),
          '减 · 转入组装的自有加工': assembly.labor,
          ...(new D(assembly.loss).isZero() ? {} : { '加 · 盘亏净损失': assembly.loss }),
          期间费用净额: expenses,
          经营净利: gross.sub(expenses),
        }),
        ['人工与制造费用未分摊时毛利可能偏高。'],
        ['订单', '编码', '客户', '不含税收入', '销售成本'],
        ...trace,
      ],
    },
    {
      name: '现金流量表',
      rows: [
        ...lines({
          经营收款: amounts('customer'),
          采购付款: amounts('supplier'),
          加工付款: amounts('subcontractor'),
          期间费用支出: amounts('expense'),
          资金净变动: sum(current.map(signed)),
        }),
        ['账户', '本期净变动', '期末余额'],
        ...accounts.map((a) => [a.name, yuan(a.change), yuan(a.balance)]),
      ],
    },
    {
      name: '简版经营资产负债概览',
      rows: lines({
        资金余额: funds,
        应收余额: balance(true),
        预付款: advance(false),
        存货结存成本: cost.inventory,
        资产合计: funds.add(balance(true)).add(advance(false)).add(cost.inventory),
        应付余额: balance(false),
        预收款: advance(true),
        负债合计: balance(false).add(advance(true)),
      }),
    },
  ];
  const settings = await rows(
    `select item_category category,costing_method method,locked_at is not null locked from biz_costing_policies where tenant_id=$1 and fiscal_year=left($2,4) order by item_category`,
  );
  const [status] = await rows(
    `select coalesce((select closed from biz_fiscal_periods where tenant_id=$1 and period=$2),false) closed,coalesce((select deductible from biz_books where tenant_id=$1),true) deductible`,
  );
  const postings: Books['postings'] = [];
  const history =
    await rows(`select s.id stock,s.kind,s.doc_id,to_char(s.created_at at time zone 'UTC','YYYY-MM-DD') as "day",l.item_id,l.qty,l.cost_allocations_json parts,s.details->>'original' original,f.net_fen fee
 from biz_stock_docs s join biz_inventory_ledger l on l.tenant_id=s.tenant_id and l.stock_id=s.id left join biz_subcontract_fees f on f.tenant_id=s.tenant_id and f.stock_id=s.id
 where s.tenant_id=$1 and s.fiscal_period<=$2 and l.move_type not in ('assembly_out','cost_adjust','fee_adjust') order by l.id desc`);
  const layers = await rows(
    `select id,expiry_date::text expiry from biz_inventory_cost_layers where tenant_id=$1 and to_char(in_time at time zone 'UTC','YYYY-MM')<=$2`,
  );
  const expiry = new Map(layers.map((l) => [l.id, l.expiry]));
  const corrections = new Map<string, typeof history>();
  for (const row of history)
    if (row.original) {
      const group = corrections.get(row.original) ?? [];
      group.push(row);
      corrections.set(row.original, group);
    }
  for (const r of history) {
    if (
      !['sale_out', 'purchase_in', 'assembly', 'adjust', 'opening'].includes(r.kind) ||
      !r.parts.length
    )
      continue;
    const used = corrections.get(r.stock) ?? [];
    const remaining = new D(r.qty).abs().sub(sum(used.map((u) => new D(u.qty).abs().toFixed())));
    if (remaining.lte(0)) continue;
    postings.push({
      stock: r.stock,
      kind: r.kind,
      date: r.day,
      item: r.item_id,
      order: r.doc_id ?? '',
      remaining: remaining.toFixed(),
      fee: r.fee,
      layers: r.parts
        .map((p: import('./layers.js').Part) => ({
          id: p.layerId,
          expiry: expiry.get(p.layerId) ?? null,
          qty: new D(p.qty)
            .sub(
              sum(
                used
                  .flatMap((u) => u.parts)
                  .filter((v) => v.layerId === p.layerId)
                  .map((v) => v.qty),
              ),
            )
            .toFixed(),
        }))
        .filter((p: { qty: string }) => p.qty !== '0'),
    });
  }
  return {
    period,
    exportCost: c.a.exportCost !== false,
    current: c.period,
    operate: has(c, finance, true) && !c.readonly,
    stockWrite: has(c, 'psi.inventory', true),
    configure: manager(c),
    closed: status.closed,
    deductible: status.deductible,
    policies: settings.map((r) => ({ category: r.category, method: r.method, locked: r.locked })),
    postings,
    flows,
    accounts,
    bills,
    entries,
    reports,
  };
}
