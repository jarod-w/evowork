import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { movement as move, deductible } from './layers.js';
import { explodeBom } from '@evowork/industrial-app';
import { inventory, materialBom } from '@evowork/industrial-runtime';
import {
  D,
  check,
  valid,
  item,
  has,
  ref,
  qty,
  quantity,
  batches,
  text,
  document,
  inScope,
  approved,
  receivable,
  type Context,
  type Document,
} from './domain.js';

export async function requireSettledInventory(c: Context) {
  check(
    !(
      await c.db.query(
        `select 1 from biz_inventory_ledger l join biz_fiscal_periods f on f.tenant_id=l.tenant_id and f.period=l.fiscal_period where l.tenant_id=$1 and l.fiscal_period<$2 and not f.closed and exists (select from biz_costing_policies p where p.tenant_id=l.tenant_id and p.fiscal_year=left(l.fiscal_period,4) and p.costing_method='period_weighted_avg') limit 1`,
        [c.a.tenantId, c.period],
      )
    ).rowCount,
    '月末一次加权需先完成上一库存期间的关账',
    409,
  );
}
export async function stockDoc(c: Context, kind: string, id: string | null, details: unknown) {
  const stock = randomUUID(),
    period = c.period;
  const params = [c.a.tenantId, period];
  if (
    [
      'sale_out',
      'purchase_in',
      'assembly',
      'adjust',
      'opening',
      'fee_adjust',
      'sale_return',
      'purchase_return',
      'reverse',
    ].includes(kind)
  )
    await requireSettledInventory(c);
  await c.db.query('insert into biz_fiscal_periods(period) values($1) on conflict do nothing', [
    period,
  ]);
  check(
    !(
      await c.db.query(
        'select closed from biz_fiscal_periods where tenant_id=$1 and period=$2 for update',
        params,
      )
    ).rows[0].closed,
    '当前月份已关账',
    409,
  );
  await c.db.query(
    'insert into biz_stock_docs(id,doc_id,kind,actor,fiscal_period,details) values($1,$2,$3,$4,$5,$6)',
    [stock, id, kind, c.a.userId, period, details],
  );
  c.events.push(stock);
  return stock;
}
export { move };
export async function sync(c: Context, id: string) {
  await c.db.query(
    `update biz_inventory i set version=version+1,reserved_qty=(select coalesce(sum(held_qty),0) from biz_stock_reservations where tenant_id=$1 and item_id=$2 and not released) where i.tenant_id=$1 and i.item_id=$2`,
    [c.a.tenantId, id],
  );
}
async function hold(c: Context, order: string, id: string, kind: string, required: string) {
  const row = (
    await c.db.query(
      `insert into biz_stock_reservations(order_id,item_id,kind,required_qty,held_qty)
 select $2,$3,$4,$5,least(on_hand_qty-reserved_qty,$5::numeric) from biz_inventory where tenant_id=$1 and item_id=$3 returning required_qty-held_qty gap`,
      [c.a.tenantId, order, id, kind, required],
    )
  ).rows[0];
  await sync(c, id);
  return new D(row.gap);
}
function needs(c: Context, d: Document, n: string) {
  const { draft, rules, formula } = d.snapshot;
  valid(formula, '订单未锁定物料清单');
  return explodeBom(n, materialBom(c.items, rules, formula, draft.loss)).rows;
}
export async function reserve(c: Context, d: Document) {
  const { draft, formula } = d.snapshot;
  const gap = await hold(c, d.id, draft.itemId, 'finished', draft.qty);
  if (gap.gt(0) && formula)
    for (const r of needs(c, d, gap.toFixed())) await hold(c, d.id, r.itemId, 'material', r.need);
}
export async function release(c: Context, order: string) {
  const rows = (
    await c.db.query(
      'update biz_stock_reservations set held_qty=0,released=true,row_version=row_version+1 where tenant_id=$1 and order_id=$2 and not released returning item_id',
      [c.a.tenantId, order],
    )
  ).rows;
  for (const r of rows) await sync(c, r.item_id);
  for (const r of rows) await replenish(c, r.item_id, null);
}
// 采购收货先补关联订单。余量按接单顺序填补其他订单的欠料。
export async function replenish(c: Context, id: string, order: string | null) {
  const t = c.a.tenantId;
  const rows = (
    await c.db.query(
      `select r.kind,r.order_id,r.required_qty-r.consumed_qty-r.held_qty gap from biz_stock_reservations r
 join biz_documents d on d.tenant_id=r.tenant_id and d.id=r.order_id where r.tenant_id=$1 and r.item_id=$2 and not r.released and r.required_qty>r.consumed_qty+r.held_qty
 order by (r.order_id=$3) desc, (d.group_id=(select group_id from biz_documents where tenant_id=$1 and id=$3)) desc nulls last,
 coalesce(r.accepted_at,d.created_at),d.id for update of r`,
      [t, id, order],
    )
  ).rows;
  let available = new D(
    (
      await c.db.query(
        'select on_hand_qty-reserved_qty n from biz_inventory where tenant_id=$1 and item_id=$2',
        [t, id],
      )
    ).rows[0].n,
  );
  for (const r of rows) {
    if (available.isZero()) break;
    const n = D.min(available, r.gap);
    await c.db.query(
      'update biz_stock_reservations set held_qty=held_qty+$4,row_version=row_version+1 where tenant_id=$1 and order_id=$2 and item_id=$3',
      [t, r.order_id, id, n.toFixed()],
    );
    available = available.minus(n);
    if (r.kind === 'finished') {
      const sale = await document(c, r.order_id);
      if (sale.snapshot.formula) await resizeMaterials(c, sale, new D(r.gap).minus(n));
    }
  }
  if (rows.length) await sync(c, id);
}
// 盘亏使成品缺口增大。整单原先由现货满足时尚无物料行，沿用成品接单时间。
export async function rebuildMaterials(c: Context, id: string, orders: string[]) {
  const rows = await c.db.query(
    `select order_id,required_qty-consumed_qty-held_qty gap,accepted_at
    from biz_stock_reservations where tenant_id=$1 and item_id=$2 and order_id=any($3)
    and kind='finished' and not released order by accepted_at,order_id`,
    [c.a.tenantId, id, orders],
  );
  const affected = new Set<string>();
  for (const r of rows.rows) {
    const sale = await document(c, r.order_id);
    if (!sale.snapshot.formula) continue;
    for (const line of needs(c, sale, r.gap)) {
      await c.db.query(
        `insert into biz_stock_reservations as h(order_id,item_id,kind,required_qty,held_qty,accepted_at)
        values($1,$2,'material',$3,0,$4) on conflict(tenant_id,order_id,item_id)
        do update set required_qty=h.consumed_qty+excluded.required_qty,row_version=h.row_version+1`,
        [r.order_id, line.itemId, line.need, r.accepted_at],
      );
      affected.add(line.itemId);
    }
  }
  for (const material of affected) await replenish(c, material, null);
}
// 外购成品补齐、分批组装后，按订单锁定的 BOM 保留尚待生产部分，释放多余预占。
async function resizeMaterials(c: Context, d: Document, remaining: InstanceType<typeof D>) {
  const required = new Map(
    remaining.gt(0) ? needs(c, d, remaining.toFixed()).map((r) => [r.itemId, r.need] as const) : [],
  );
  const rows = await c.db.query(
    "select item_id,held_qty from biz_stock_reservations where tenant_id=$1 and order_id=$2 and kind='material' and not released for update",
    [c.a.tenantId, d.id],
  );
  for (const r of rows.rows) {
    const next = required.get(r.item_id) ?? '0';
    await c.db.query(
      `update biz_stock_reservations set required_qty=consumed_qty+$4::numeric,held_qty=least(held_qty,$4::numeric),row_version=row_version+1 where tenant_id=$1 and order_id=$2 and item_id=$3`,
      [c.a.tenantId, d.id, r.item_id, next],
    );
    const held = new D(r.held_qty);
    if (held.gt(next)) await sync(c, r.item_id);
    // 分批向上取整可能增加余单用量。先补本单，释放的余料则按接单时间回补。
    if (!held.eq(next)) await replenish(c, r.item_id, held.lt(next) ? d.id : null);
  }
}
async function consume(c: Context, order: string, id: string, n: string) {
  const taken = await c.db.query(
    `update biz_stock_reservations set held_qty=greatest(0,held_qty-$4),
 consumed_qty=least(required_qty,consumed_qty+$4),row_version=row_version+1 where tenant_id=$1 and order_id=$2 and item_id=$3 and not released`,
    [c.a.tenantId, order, id, n],
  );
  check(taken.rowCount, '该订单未预占此物料', 409);
  await sync(c, id);
}
export async function bill(
  c: Context,
  stock: string,
  kind: 'ar' | 'ap',
  type: string,
  partner: string,
  gross: string,
  net: string,
  original?: string,
  due?: string,
) {
  await c.db.query(
    `insert into biz_${kind}(id,stock_id,kind,partner,amount_fen,net_fen,original,due_date) values($1,$2,$3,$4,$5,$6,$7,$8)`,
    [randomUUID(), stock, type, partner, gross, net, original, due],
  );
}
const posting = ref.extend({
  qty,
  expiry: z.iso.date().optional(),
  due: z.iso.date().optional(),
  processor: text.optional(),
  batches: z.record(text, batches).optional(),
  actual: z.record(text, quantity).optional(),
  reason: text.optional(),
});
// 同订单行按累计产出倒挤到分，委外按加工商分开。补差单不是原始加工费，不参与下批分摊。
async function assemblyFees(
  c: Context,
  order: string,
  qtyNow: InstanceType<typeof D>,
  labor: string,
  fee: string,
  processor?: string,
) {
  if (new D(fee).gt(0)) valid(processor, '请填写加工商');
  const {
    rows: [previous],
  } = await c.db.query(
    `select coalesce(sum((s.details->>'qty')::numeric),0) qty,
      coalesce(sum((s.details->>'inhouse_cost_fen')::numeric),0) labor,
      coalesce(sum((s.details->>'qty')::numeric) filter(where s.details->>'processor'=$3),0) processor_qty,
      coalesce(sum(f.net_fen) filter(where f.partner=$3),0) fee
     from biz_stock_docs s left join biz_subcontract_fees f on f.tenant_id=s.tenant_id and f.stock_id=s.id
     where s.tenant_id=$1 and s.doc_id=$2 and s.kind='assembly'
     and not exists(select from biz_stock_docs x where x.tenant_id=s.tenant_id and x.kind='reverse' and x.details->>'original'=s.id)`,
    [c.a.tenantId, order, processor ?? null],
  );
  // 历史单可能逐批向上取整，不能以负数冲减当前批次。
  const delta = (prior: string, rate: string, posted: string) =>
    D.max(
      0,
      qtyNow.add(prior).mul(rate).mul(100).toDecimalPlaces(0, D.ROUND_HALF_UP).sub(posted),
    ).toFixed(0);
  return {
    inhouse: delta(previous.qty, labor, previous.labor),
    outside: delta(previous.processor_qty, fee, previous.fee),
  };
}
export async function post(c: Context, op: string, input: unknown) {
  check(has(c, inventory, true));
  const p = posting.parse(input),
    d = await document(c, p.id, p.rowVersion);
  check(inScope(c, d));
  const { draft, formula } = d.snapshot,
    t = c.a.tenantId,
    id = draft.itemId;
  const receiving = op === 'receive',
    assembly = op === 'assemble';
  check(
    approved(d) &&
      (receiving
        ? d.kind === 'purchase' && ['ordered', 'partial_received'].includes(d.status)
        : d.kind === 'sale' && ['confirmed', 'partial_shipped'].includes(d.status)),
    '订单状态或审批无效',
    409,
  );
  item(c, id, p.qty);
  const n = new D(p.qty),
    done = new D(d.fulfilled).add(n),
    final = done.eq(draft.qty);
  valid(done.lte(draft.qty), '数量超过订单余额');
  const kind = receiving ? 'purchase_in' : assembly ? 'assembly' : 'sale_out';
  const { inhouse, outside } =
    assembly && formula
      ? await assemblyFees(c, d.id, n, formula.inhouse, formula.outside, p.processor)
      : { inhouse: '0', outside: '0' };
  const stock = await stockDoc(c, kind, d.id, { ...p, inhouse_cost_fen: inhouse });
  let status = d.status;
  if (assembly) {
    valid(formula, '该订单无需组装');
    const remaining = new D(
      (
        await c.db.query(
          `select required_qty-held_qty-consumed_qty gap from biz_stock_reservations where tenant_id=$1 and order_id=$2 and item_id=$3`,
          [t, d.id, id],
        )
      ).rows[0].gap,
    );
    valid(remaining.gte(n), '组装数量超过成品缺口');
    const lines = needs(c, d, p.qty);
    valid(Object.keys(p.actual ?? {}).every((k) => lines.some((l) => l.itemId === k)));
    let cost = new D(inhouse).add(outside);
    for (const r of lines) {
      const actual = p.actual?.[r.itemId] ?? r.need;
      valid(new D(actual).eq(r.need) || p.reason, '领料差异须填写原因');
      // 差异量不能冲减下一批物料预占，movement 在扣账时校验可用库存。
      await consume(c, d.id, r.itemId, D.min(actual, r.need).toFixed());
      if (new D(actual).gt(0))
        cost = cost.add(
          await move(
            c,
            stock,
            r.itemId,
            'assembly_out',
            new D(actual).neg(),
            '0',
            undefined,
            undefined,
            p.batches?.[r.itemId],
          ),
        );
    }
    await resizeMaterials(c, d, remaining.minus(n));
    // 倒挤为零的批次仍需保存加工商与原应付单供后续补差。
    if (formula && new D(formula.outside).gt(0)) {
      valid(p.processor, '请填写加工商');
      await c.db.query(
        "insert into biz_partners(kind,name) values('subcontractor',$1) on conflict do nothing",
        [p.processor],
      );
      await c.db.query(
        'insert into biz_subcontract_fees(stock_id,partner,net_fen) values($1,$2,$3)',
        [stock, p.processor, outside],
      );
      await bill(c, stock, 'ap', 'subcontract', p.processor, outside, outside, undefined, p.due);
    }
    await move(c, stock, id, 'assembly_in', n, cost.toFixed(0));
    await c.db.query(
      'update biz_stock_reservations set held_qty=held_qty+$4,row_version=row_version+1 where tenant_id=$1 and order_id=$2 and item_id=$3',
      [t, d.id, id, p.qty],
    );
    await sync(c, id);
  } else {
    const after = receivable(draft, done.toFixed()),
      before = receivable(draft, d.fulfilled);
    const net = new D(after.net).sub(before.net).toFixed(),
      gross = new D(after.gross).sub(before.gross).toFixed();
    if (receiving) {
      await move(c, stock, id, kind, n, (await deductible(c)) ? net : gross);
      await c.db.query('update biz_items set last_buy_price=$3 where tenant_id=$1 and id=$2', [
        t,
        id,
        new D(draft.price).mul(100).div(new D(draft.taxPct!).add(100)).toFixed(6),
      ]);
      await replenish(c, id, d.parent_id);
      status = final ? 'received' : 'partial_received';
    } else {
      await consume(c, d.id, id, p.qty);
      await move(c, stock, id, kind, n.neg(), '0', undefined, undefined, p.batches?.[id]);
      if (final) await release(c, d.id);
      status = final ? 'shipped' : 'partial_shipped';
    }
    await bill(
      c,
      stock,
      receiving ? 'ap' : 'ar',
      kind,
      draft.partner,
      gross,
      net,
      undefined,
      p.due,
    );
  }
  await c.db.query(
    'update biz_documents set fulfilled=$3,status=$4,row_version=row_version+1 where tenant_id=$1 and id=$2',
    [t, d.id, assembly ? d.fulfilled : done.toFixed(), status],
  );
  return { recordId: d.id, rowVersion: d.row_version + 1 };
}
