import { z } from 'zod';
import {
  trade,
  finance,
  yuan,
  type CostSheet,
  type Review,
  type Reply,
} from '@evowork/industrial-runtime';
import { D, amount, percent, qty, text, item, has, check, valid, type Context } from './domain.js';
import { soldFees } from './sold-fees.js';
import { fee } from './reversals.js';
import { balances } from './reports.js';

export const reviewOps = [
  'review',
  'cost_preview',
  'save_sheet',
  'archive_sheet',
  'contract',
  'archive_contract',
  'subcontract',
];
export const canReview = (c: Context, write = false) =>
  has(c, finance, write) && c.cost && c.a.dataScope === 'all';
const period = z.string().regex(/^\d{4}-(0[1-9]|1[012])$/);
const money = amount.refine((v) => new D(v).dp() <= 2, '金额最多两位小数');
const costInput = z.strictObject({
  period,
  object_type: z.enum(['sku', 'order', 'work']),
  object_id: text,
  mode: z.enum(['plan', 'actual']),
  inputs: z.strictObject({
    qty,
    material: money,
    labor: money,
    overhead: money,
    outside: money,
    loss: percent,
  }),
});
const active = `not exists(select from biz_stock_docs x where x.tenant_id=s.tenant_id and x.kind='reverse' and x.details->>'original'=s.id)`;
export async function contracts(c: Context): Promise<Review['contracts']> {
  return (
    await c.db.query(
      `select id,name,owner,due_date::text due,archived_by is not null archived,due_date-(now() at time zone 'UTC')::date days from biz_contracts where tenant_id=$1 order by archived,due_date,name`,
      [c.a.tenantId],
    )
  ).rows;
}
async function production(c: Context, month: string): Promise<Review['production']> {
  return (
    await c.db.query(
      `select s.id stock,s.doc_id order_id,l.item_id item,l.qty,
 (select coalesce(-sum(cost_fen),0) from biz_inventory_ledger m where m.tenant_id=s.tenant_id and m.stock_id=s.id and m.move_type='assembly_out') material,
 s.details->>'inhouse_cost_fen' labor,
 (select coalesce(sum(a.net_fen),0) from biz_ap a join biz_stock_docs f on f.tenant_id=a.tenant_id and f.id=a.stock_id where a.tenant_id=s.tenant_id and (f.id=s.id or (f.kind='fee_adjust' and f.details->>'original'=s.id))) outside
 from biz_stock_docs s join biz_inventory_ledger l on l.tenant_id=s.tenant_id and l.stock_id=s.id and l.move_type='assembly_in'
 where s.tenant_id=$1 and s.kind='assembly' and s.fiscal_period=$2 and ${active} order by s.created_at desc`,
      [c.a.tenantId, month],
    )
  ).rows;
}
async function orders(c: Context): Promise<Review['orders']> {
  return (
    await c.db.query(
      "select id,item_id,qty from biz_documents where tenant_id=$1 and kind='sale' and status in ('confirmed','partial_shipped','shipped') order by created_at desc",
      [c.a.tenantId],
    )
  ).rows;
}
// 与经营利润表同口径。没有订单归属的月末差额单列，避免人为摊入某笔订单。
async function gross(c: Context, month: string): Promise<Review['sales']> {
  return (
    await c.db.query(
      `with parts as (
 select l.item_id item,s.doc_id order_id,coalesce(src.id,'其他来源') work,b.net_fen,abs(l.qty) units,
 -sign(l.qty)*coalesce((p.val->>'qty')::numeric,abs(l.qty)) qty,
 -sign(l.qty)*coalesce((p.val->>'costFen')::numeric,abs(l.cost_fen)) as cost,
 sum(coalesce((p.val->>'qty')::numeric,abs(l.qty))) over(partition by l.id order by p.seq) cumulative
 from biz_inventory_ledger l join biz_stock_docs s on s.tenant_id=l.tenant_id and s.id=l.stock_id
 join biz_ar b on b.tenant_id=s.tenant_id and b.stock_id=s.id
 left join lateral jsonb_array_elements(l.cost_allocations_json) with ordinality p(val,seq) on true
 left join biz_inventory_cost_layers layer on layer.tenant_id=l.tenant_id and layer.id=(p.val->>'layerId')::bigint
 left join biz_stock_docs src on src.tenant_id=layer.tenant_id and src.id=layer.stock_id and src.kind='assembly'
 where l.tenant_id=$1 and l.fiscal_period=$2 and l.move_type in ('sale_out','sale_return')
 ), lines as (
 select item,order_id,work,qty,round(net_fen*cumulative/units)-round(net_fen*(cumulative-abs(qty))/units) revenue,cost from parts
 union all select l.item_id,coalesce(s.doc_id,'期间调整'),'期间调整',0,0,-l.cost_fen from biz_inventory_ledger l join biz_stock_docs s on s.tenant_id=l.tenant_id and s.id=l.stock_id where l.tenant_id=$1 and l.fiscal_period=$2 and l.move_type='cost_adjust'
 union all select b.item_id,s.doc_id,b.stock_id,0,0,f.fen from (${soldFees('period')}) f
 join biz_stock_docs s on s.tenant_id=$1 and s.id=f.shipment
 join biz_inventory_cost_layers b on b.tenant_id=$1 and b.id=f.layer
 ) select item,coalesce(order_id,work,item) order_id,case when grouping(order_id)=0 then 'order' when grouping(work)=0 then 'work' else 'sku' end dimension,
 sum(qty) qty,sum(revenue)::text revenue,sum(cost)::text cost,sum(revenue-cost)::text profit,round(sum(revenue-cost)*100.0/nullif(sum(revenue),0),2)::text rate
 from lines group by grouping sets ((item,order_id),(item,work),(item)) order by dimension,item,order_id`,
      [c.a.tenantId, month],
    )
  ).rows;
}
async function outsourcing(c: Context): Promise<Review['subcontract']> {
  const { bills } = await balances(c, c.period);
  const byStock = new Map(bills.filter((b) => b.kind === 'subcontractor').map((b) => [b.stock, b]));
  const rows = (
    await c.db.query(
      `select s.id stock,f.partner,coalesce(r.loss_fen,0) loss,r.invoice_no invoice,r.reason,coalesce(r.version,0) version from biz_subcontract_fees f join biz_stock_docs s on s.tenant_id=f.tenant_id and s.id=f.stock_id left join biz_subcontract_reviews r on r.tenant_id=s.tenant_id and r.stock_id=s.id where f.tenant_id=$1 and ${active} order by s.created_at desc`,
      [c.a.tenantId],
    )
  ).rows;
  return rows.map((r) => {
    const b = byStock.get(r.stock);
    valid(b, '加工费缺少应付记录');
    const payable = new D(b.amount).add(b.adjustment);
    return {
      ...r,
      fee: payable.add(r.loss).toFixed(),
      payable: payable.toFixed(),
      balance: b.balance,
    };
  });
}
async function sheet(c: Context, p: z.infer<typeof costInput>): Promise<CostSheet> {
  const { object_type, object_id, mode } = p;
  valid(p.period <= c.period, '不能核算未来期间');
  let id = object_id,
    inputs = p.inputs;
  if (object_type === 'work') {
    const w = (await production(c, p.period)).find((r) => r.stock === object_id);
    valid(w, '组装工单已失效或不属于当前期间');
    id = w.item;
    if (mode === 'actual')
      inputs = {
        qty: w.qty,
        material: yuan(w.material),
        labor: yuan(w.labor),
        outside: yuan(w.outside),
        loss: '0',
        overhead: inputs.overhead,
      };
  } else if (object_type === 'order') {
    const order = (await orders(c)).find((r) => r.id === object_id);
    valid(order, '找不到有效订单');
    id = order.item_id;
  }
  const g = item(c, id, inputs.qty);
  valid(g.itemType === 'sku', '请选择成品');
  valid(mode === 'plan' || new D(inputs.loss).isZero(), '实际材料成本已含损耗');
  const n = new D(inputs.qty),
    scale = mode === 'plan' ? n : new D(1);
  const fen = (v: string, loss = '0') => new D(v).mul(scale).mul(new D(100).add(loss)).toFixed(0);
  const material = fen(inputs.material, inputs.loss),
    labor = fen(inputs.labor),
    overhead = fen(inputs.overhead),
    outside = fen(inputs.outside);
  const total = new D(material).add(labor).add(overhead).add(outside);
  valid(total.gt(0) && total.lt('1e14'), '总成本须大于零且不能超过 12 位整数');
  const unit = total.div(100).div(n).toFixed(4),
    standard = g.standardCost == null ? null : new D(g.standardCost).toFixed(4);
  valid(new D(unit).lt('1e8'), '单位成本超出范围');
  const previous = (
    await c.db.query(
      "select amounts->>'unit' as unit from biz_cost_sheets where tenant_id=$1 and item_id=$2 and fiscal_period<=$3 order by fiscal_period desc,id desc limit 1",
      [c.a.tenantId, id, p.period],
    )
  ).rows[0];
  return {
    object_type,
    object_id,
    item_id: id,
    mode,
    inputs,
    amounts: {
      material,
      labor,
      overhead,
      outside,
      total: total.toFixed(),
      unit,
      standard,
      change: previous ? new D(unit).sub(previous.unit).toFixed(4) : null,
      variance: standard === null ? null : new D(unit).sub(standard).toFixed(4),
    },
  };
}
export async function review(c: Context, op: string, input: unknown): Promise<Reply> {
  check(
    canReview(c, !['review', 'cost_preview'].includes(op)),
    '需要财务权限、成本可见及全公司数据范围',
  );
  const t = c.a.tenantId,
    user = c.a.userId;
  if (op === 'review') {
    const p = z.strictObject({ period }).parse(input);
    valid(p.period <= c.period);
    return {
      review: {
        defaultLoss: c.rules.industry === trade.id ? '0' : c.rules.loss,
        items: c.items
          .filter((g) => g.itemType === 'sku')
          .map((g) => ({ id: g.id, item_name: g.itemName })),
        orders: await orders(c),
        production: await production(c, p.period),
        sales: await gross(c, p.period),
        subcontract: await outsourcing(c),
        contracts: await contracts(c),
        sheets: (
          await c.db.query(
            `select id,fiscal_period,object_type,object_id,item_id,mode,inputs,amounts,archived_by is not null archived from biz_cost_sheets where tenant_id=$1 and fiscal_period<=$2 order by fiscal_period desc,id desc`,
            [t, p.period],
          )
        ).rows,
      },
    };
  }
  if (op === 'contract') {
    const p = z.strictObject({ name: text, owner: text, due: z.iso.date() }).parse(input);
    await c.db.query(
      'insert into biz_contracts(name,owner,due_date,created_by) values($1,$2,$3,$4)',
      [p.name, p.owner, p.due, user],
    );
  } else if (op === 'archive_contract' || op === 'archive_sheet') {
    const contract = op === 'archive_contract';
    const p = z
      .strictObject({ id: contract ? z.uuid() : z.string().regex(/^[1-9]\d{0,17}$/) })
      .parse(input);
    check(
      (
        await c.db.query(
          `update biz_${contract ? 'contracts' : 'cost_sheets'} set archived_by=$3 where tenant_id=$1 and id=$2 and archived_by is null`,
          [t, p.id, user],
        )
      ).rowCount,
      '已归档或记录不存在',
      409,
    );
  } else if (op === 'subcontract') {
    const p = z
      .strictObject({
        stock: text,
        version: z.int().nonnegative(),
        invoice: text.max(32).optional(),
        loss: z
          .string()
          .regex(/^[1-9]\d{0,13}$/)
          .optional(),
        reason: text.optional(),
      })
      .parse(input);
    const current = (await outsourcing(c)).find((r) => r.stock === p.stock);
    check(current && p.version === current.version, '加工单已变化，请刷新', 409);
    valid(p.loss || p.invoice, '请填写发票号或损耗扣款');
    if (p.loss) {
      valid(current.loss === '0' && p.reason, '已有扣款或缺少扣款原因');
      await fee(c, { original: p.stock, delta: '-' + p.loss, reason: p.reason });
    }
    await c.db.query(
      `insert into biz_subcontract_reviews(stock_id,invoice_no,loss_fen,reason,actor,version) values($1,$2,$3,$4,$5,$6) on conflict(tenant_id,stock_id) do update set invoice_no=excluded.invoice_no,loss_fen=excluded.loss_fen,reason=excluded.reason,version=excluded.version,actor=excluded.actor,updated_at=now()`,
      [
        p.stock,
        p.invoice ?? current.invoice,
        p.loss ?? current.loss,
        p.loss ? p.reason : current.reason,
        user,
        p.version + 1,
      ],
    );
  } else {
    const { preview, ...p } = costInput
      .extend({ preview: z.record(z.string(), z.string().nullable()).optional() })
      .parse(input);
    const s = await sheet(c, p);
    if (op === 'cost_preview') return { sheet: s };
    check(
      preview && Object.entries(s.amounts).every(([k, v]) => preview[k] === v),
      '核算金额已变化，请重新预览',
      409,
    );
    check(
      !(
        await c.db.query(
          'select from biz_fiscal_periods where tenant_id=$1 and period=$2 and closed',
          [t, p.period],
        )
      ).rowCount,
      '该期间已关账',
      409,
    );
    await c.db.query(
      'insert into biz_cost_sheets(fiscal_period,object_type,object_id,item_id,mode,inputs,amounts,created_by) values($1,$2,$3,$4,$5,$6,$7,$8)',
      [p.period, s.object_type, s.object_id, s.item_id, s.mode, s.inputs, s.amounts, user],
    );
  }
  return {};
}
