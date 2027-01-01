import { soldFees } from './sold-fees.js';
import { refreshBuyPrice } from './schema.js';
import { z } from 'zod';
import { inventory } from '@evowork/industrial-runtime';
import { D, check, valid, text, qty, has, item, type Context } from './domain.js';
import { bill, replenish, stockDoc } from './stock.js';
import { movement, portion, type Part } from './layers.js';

// 退货抵减已核销单时，超出部分退回原流水，成为可再次核销的预收或预付。
async function correct(
  c: Context,
  stock: string,
  k: 'ar' | 'ap',
  id: string,
  gross: string,
  net: string,
) {
  const t = c.a.tenantId;
  const b = (
    await c.db.query(
      `select b.*,(select coalesce(sum(amount_fen),0) from biz_${k} r where r.tenant_id=$1 and r.original=b.id) changes from biz_${k} b where b.tenant_id=$1 and b.id=$2`,
      [t, id],
    )
  ).rows[0];
  const total = new D(b.amount_fen).add(b.changes).add(gross);
  valid(total.gte(0), '调整超过原单余额');
  const allocations = (
    await c.db.query(
      `select cash_flow_id,sum(amount_fen) paid from biz_settlements where tenant_id=$1 and ${k}_id=$2 group by cash_flow_id having sum(amount_fen)>0 order by cash_flow_id`,
      [t, id],
    )
  ).rows;
  let extra = allocations.reduce((n, r) => n.add(r.paid), total.neg());
  for (const a of allocations) {
    if (extra.lte(0)) break;
    const n = D.min(extra, a.paid);
    await c.db.query(
      `insert into biz_settlements(stock_id,cash_flow_id,${k}_id,amount_fen) values($1,$2,$3,$4)`,
      [stock, a.cash_flow_id, id, n.neg().toFixed()],
    );
    extra = extra.sub(n);
  }
  await bill(c, stock, k, b.kind, b.partner, gross, net, b.id);
}
export async function fee(c: Context, input: unknown) {
  const p = z
    .strictObject({ original: text, reason: text, delta: z.string().regex(/^-?[1-9]\d{0,15}$/) })
    .parse(input);
  const args = [c.a.tenantId, p.original];
  const r = (
    await c.db.query(
      `select a.id,s.doc_id,l.item_id,l.qty,b.id layer,b.remaining_qty from biz_ap a join biz_stock_docs s on s.tenant_id=a.tenant_id and s.id=a.stock_id join biz_inventory_ledger l on l.tenant_id=s.tenant_id and l.stock_id=s.id and l.move_type='assembly_in' join biz_inventory_cost_layers b on b.tenant_id=s.tenant_id and b.stock_id=s.id where a.tenant_id=$1 and a.stock_id=$2 and a.kind='subcontract' and not exists(select 1 from biz_stock_docs x where x.tenant_id=$1 and x.details->>'original'=$2 and x.kind='reverse') for update of b`,
      args,
    )
  ).rows[0];
  valid(r, '没有可调整的加工费');
  const part = portion(p.delta, new D(r.remaining_qty), r.qty);
  // 盘亏也会扣减成本层。锁定补差时尚未冲销的盘亏单，按累计数量倒挤尾分。
  const losses = await c.db.query(
    `select l.stock_id, (part->>'qty')::numeric qty
     from biz_inventory_ledger l cross join lateral jsonb_array_elements(l.cost_allocations_json) part
     where l.tenant_id=$1 and l.item_id=$2 and l.move_type='adjust' and l.qty<0
       and part->>'layerId'=$3 and not exists (
         select from biz_stock_docs x where x.tenant_id=l.tenant_id and x.kind='reverse'
           and x.details->>'original'=l.stock_id)
     order by l.id`,
    [c.a.tenantId, r.item_id, r.layer],
  );
  const lossParts: Record<string, string> = {};
  let allocated = new D(part);
  let units = new D(r.remaining_qty);
  for (const loss of losses.rows) {
    units = units.add(loss.qty);
    const cumulative = new D(portion(p.delta, units, r.qty));
    lossParts[loss.stock_id] = cumulative.sub(allocated).toFixed();
    allocated = cumulative;
  }
  const stock = await stockDoc(c, 'fee_adjust', r.doc_id, {
    ...p,
    lossParts,
    lossFen: allocated.sub(part).toFixed(),
    soldFen: new D(p.delta).sub(allocated).toFixed(),
  });
  await correct(c, stock, 'ap', r.id, p.delta, p.delta);
  const layer = await c.db.query(
    'update biz_inventory_cost_layers set remaining_cost_fen=remaining_cost_fen+$3 where tenant_id=$1 and id=$2 and remaining_cost_fen+$3>=0',
    [args[0], r.layer, part],
  );
  check(layer.rowCount, '调整金额超过结存成本', 409);
  await movement(c, stock, r.item_id, 'fee_adjust', new D(0), part);
  return { recordId: stock };
}
export async function reverse(c: Context, op: string, input: unknown) {
  check(has(c, inventory, true));
  const p = z
    .strictObject({ original: text, reason: text, qty: qty.optional(), layer: text.optional() })
    .parse(input);
  const args = [c.a.tenantId, p.original];
  const s = (
    await c.db.query('select * from biz_stock_docs where tenant_id=$1 and id=$2 for update', args)
  ).rows[0];
  const sale = s?.kind === 'sale_out',
    purchase = s?.kind === 'purchase_in';
  valid(
    s && (sale || purchase || ['assembly', 'adjust', 'opening'].includes(s.kind)),
    '请选择原过账单',
  );
  const fees = new Map<string, string>();
  if (sale)
    for (const row of (await c.db.query(soldFees('shipment'), args)).rows)
      fees.set(row.layer, row.fen);
  if (s.kind === 'adjust') {
    const adjustments = await c.db.query(
      `select b.id layer, sum((f.details->'lossParts'->>$2)::bigint) fen
       from biz_stock_docs f join biz_inventory_cost_layers b
         on b.tenant_id=f.tenant_id and b.stock_id=f.details->>'original'
       where f.tenant_id=$1 and f.kind='fee_adjust' and (f.details->'lossParts') ? $2 group by b.id`,
      args,
    );
    for (const row of adjustments.rows) fees.set(row.layer, row.fen);
  }
  const partial = op === 'return_goods';
  valid(partial ? (sale || purchase) && p.qty : !p.qty && !p.layer);
  const rows = (
    await c.db.query(
      `select * from biz_inventory_ledger where tenant_id=$1 and stock_id=$2 order by qty desc`,
      args,
    )
  ).rows;
  const prior = (
    await c.db.query(
      `select l.* from biz_stock_docs s join biz_inventory_ledger l on l.tenant_id=s.tenant_id and l.stock_id=s.id where s.tenant_id=$1 and s.details->>'original'=$2`,
      args,
    )
  ).rows;
  check(rows.length && (!prior.length || partial), '已冲销、退货或调整，请核对原单', 409);
  const stock = await stockDoc(
    c,
    partial ? (sale ? 'sale_return' : 'purchase_return') : 'reverse',
    s.doc_id,
    { ...p, inhouse_cost_fen: new D(s.details.inhouse_cost_fen ?? 0).neg().toFixed() },
  );
  const n = new D(p.qty ?? rows[0].qty).abs();
  const left = prior.reduce((a, r) => a.sub(new D(r.qty).abs()), new D(rows[0].qty).abs());
  valid(n.lte(left), '超过可退数量');
  for (const r of rows) {
    const qty = partial ? n : new D(r.qty).abs();
    const g = item(c, r.item_id, qty.toFixed());
    const original: Part[] = r.cost_allocations_json;
    valid(original.length, '历史单据没有原始分摊记录');
    const parts: Part[] = [];
    let pending = qty;
    for (const part of [...original].reverse()) {
      if (p.layer && p.layer !== part.layerId) continue;
      const previous: Part[] = prior
        .flatMap((a) => a.cost_allocations_json)
        .filter((a) => a.layerId === part.layerId);
      const available = previous.reduce((v, a) => v.sub(a.qty), new D(part.qty));
      if (!pending.gt(0) || !available.gt(0)) continue;
      const cost = previous.reduce(
        (v, a) => v.sub(a.costFen),
        new D(part.costFen).add(fees.get(part.layerId) ?? 0),
      );
      const take = D.min(pending, available);
      parts.push({
        layerId: part.layerId,
        qty: take.toFixed(),
        costFen: portion(cost.toFixed(), take, available.toFixed()),
      });
      pending = pending.sub(take);
    }
    valid(pending.eq(0), '所选来源层可退数量不足');
    if (new D(r.qty).lt(0)) {
      const amount = parts.reduce((v, a) => v.add(a.costFen), new D(0));
      await movement(
        c,
        stock,
        g.id,
        sale ? 'sale_return' : 'reverse',
        qty,
        amount.toFixed(),
        parts,
      );
      if (sale || s.kind === 'adjust') await replenish(c, g.id, null);
    } else {
      check(new D(g.available).gte(qty), '原单数量已预占或已使用，不能冲销', 409);
      await movement(
        c,
        stock,
        g.id,
        purchase ? 'purchase_return' : 'reverse',
        qty.neg(),
        '0',
        undefined,
        parts[0],
      );
    }
  }
  if (purchase) await c.db.query(refreshBuyPrice, [c.a.tenantId, rows[0].item_id]);
  const k = sale ? 'ar' : 'ap';
  const b = (
    await c.db.query(
      `select b.id,b.amount_fen+coalesce(sum(r.amount_fen),0) gross,b.net_fen+coalesce(sum(r.net_fen),0) net from biz_${k} b left join biz_${k} r on r.tenant_id=b.tenant_id and r.original=b.id where b.tenant_id=$1 and b.stock_id=$2 group by b.tenant_id,b.id`,
      args,
    )
  ).rows[0];
  if (b)
    await correct(
      c,
      stock,
      k,
      b.id,
      portion(b.gross, n.neg(), left.toFixed()),
      portion(b.net, n.neg(), left.toFixed()),
    );
  return { recordId: stock };
}
