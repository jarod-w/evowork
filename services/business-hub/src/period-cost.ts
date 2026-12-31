import { check, D, type Context } from './domain.js';
import { autoPost } from './journal.js';
import { stockDoc } from './stock.js';

// 月内按移动平均暂估。单层 BOM 先重算材料领用，再将领用差额分摊至成品。
// 月结以追加金额调整保留原流水，费用、采购退货及上期出库的本期退货均进入可分配总成本。
export async function adjustPeriod(c: Context, period: string) {
  const t = c.a.tenantId;
  const items = (
    await c.db.query(
      `select i.id,i.item_type,v.on_hand_qty,v.cost_fen,coalesce(p.costing_method,'') method
 from biz_items i join biz_inventory v on v.tenant_id=i.tenant_id and v.item_id=i.id
 left join lateral(select costing_method from biz_costing_policies where tenant_id=i.tenant_id and fiscal_year=left($2,4) and item_category in ('',i.item_category) order by item_category=i.item_category desc limit 1) p on true
 where i.tenant_id=$1 order by i.item_type,i.id`,
      [t, period],
    )
  ).rows;
  if (!items.some((i) => i.method === 'period_weighted_avg')) return;
  check(
    !(
      await c.db.query(
        'select from biz_inventory_ledger where tenant_id=$1 and fiscal_period>$2 limit 1',
        [t, period],
      )
    ).rowCount,
    '已有后续月份库存流水，需先复核计价期间',
    409,
  );
  const moves = (
    await c.db.query(
      `select l.item_id,l.qty,l.cost_fen,l.move_type,s.id,product.item_id as product
 from biz_inventory_ledger l join biz_stock_docs s on s.tenant_id=l.tenant_id and s.id=l.stock_id
 left join biz_inventory_ledger product on product.tenant_id=l.tenant_id and product.stock_id=l.stock_id and product.move_type='assembly_in'
 where l.tenant_id=$1 and l.fiscal_period=$2 and (l.move_type='sale_out' or (l.move_type='assembly_out' and not exists(select from biz_stock_docs rev where rev.tenant_id=l.tenant_id and rev.kind='reverse' and rev.fiscal_period=$2 and rev.details->>'original'=l.stock_id)) or (l.move_type='sale_return' and exists(select from biz_stock_docs orig where orig.tenant_id=l.tenant_id and orig.id=s.details->>'original' and orig.fiscal_period=$2))) order by l.id`,
      [t, period],
    )
  ).rows;
  const carry = new Map<string, InstanceType<typeof D>>();
  const workCost = new Map<string, InstanceType<typeof D>>();
  const ctx = { ...c, period, events: [] as string[] };
  let stock: string | undefined;
  for (const item of items) {
    const amount = carry.get(item.id) ?? new D(0);
    const weighted = item.method === 'period_weighted_avg';
    // 月末加权的原料可用于个别计价成品。按原组装批次分摊差额，其他批次保持原值。
    if (item.method === 'specific_id') {
      const layers = (
        await c.db.query(
          `select b.id,b.stock_id,b.remaining_qty,l.qty from biz_inventory_cost_layers b join biz_inventory_ledger l on l.tenant_id=b.tenant_id and l.stock_id=b.stock_id and l.move_type='assembly_in'
      where b.tenant_id=$1 and b.item_id=$2 and l.fiscal_period=$3 and b.remaining_qty>0`,
          [t, item.id, period],
        )
      ).rows;
      let delta = new D(0);
      for (const layer of layers) {
        const change = workCost
          .get(layer.stock_id)
          ?.mul(layer.remaining_qty)
          .div(layer.qty)
          .toDecimalPlaces(0);
        if (!change || change.isZero()) continue;
        check(
          (
            await c.db.query(
              'update biz_inventory_cost_layers set remaining_cost_fen=remaining_cost_fen+$3 where tenant_id=$1 and id=$2 and remaining_cost_fen+$3>=0',
              [t, layer.id, change.toFixed()],
            )
          ).rowCount,
          '工单批次成本不足，请核对领料差异',
          409,
        );
        delta = delta.add(change);
      }
      if (!delta.isZero()) {
        stock ??= await stockDoc(ctx, 'period_cost', null, { period });
        await c.db.query(
          'update biz_inventory set cost_fen=cost_fen+$3,version=version+1 where tenant_id=$1 and item_id=$2',
          [t, item.id, delta.toFixed()],
        );
        await c.db.query(
          "insert into biz_inventory_ledger(stock_id,item_id,move_type,qty,cost_fen,fiscal_period) values($1,$2,'cost_adjust',0,$3,$4)",
          [stock, item.id, delta.toFixed(), period],
        );
      }
      continue;
    }
    if (!weighted && amount.isZero()) continue;
    const outgoing = moves.filter((m) => m.item_id === item.id);
    if (!outgoing.length && amount.isZero()) continue;
    const quantity = outgoing.reduce((n, m) => n.sub(m.qty), new D(item.on_hand_qty));
    const value = outgoing.reduce((n, m) => n.sub(m.cost_fen), new D(item.cost_fen).add(amount));
    if (quantity.isZero()) continue;
    check(value.gte(0), '月末可分配成本不足，请复核退货和成本调整', 409);
    let issued = new D(0),
      allocated = new D(0);
    for (const m of outgoing) {
      issued = issued.sub(m.qty);
      const target = value.mul(issued).div(quantity).toDecimalPlaces(0);
      if (m.product) {
        workCost.set(
          m.id,
          (workCost.get(m.id) ?? new D(0)).add(target.sub(allocated)).add(m.cost_fen),
        );
        carry.set(
          m.product,
          (carry.get(m.product) ?? new D(0)).add(target.sub(allocated)).add(m.cost_fen),
        );
      }
      allocated = target;
    }
    const end = value.sub(allocated),
      delta = end.sub(item.cost_fen);
    if (delta.isZero()) continue;
    stock ??= await stockDoc(ctx, 'period_cost', null, { period });
    await c.db.query(
      'update biz_inventory set cost_fen=$3,version=version+1 where tenant_id=$1 and item_id=$2',
      [t, item.id, end.toFixed()],
    );
    await c.db.query(
      `insert into biz_inventory_ledger(stock_id,item_id,move_type,qty,cost_fen,fiscal_period) values($1,$2,'cost_adjust',0,$3,$4)`,
      [stock, item.id, delta.toFixed(), period],
    );
    await c.db.query(
      `with q as (select id,remaining_qty,sum(remaining_qty) over(order by id) n from biz_inventory_cost_layers where tenant_id=$1 and item_id=$2 and remaining_qty>0) update biz_inventory_cost_layers l set remaining_cost_fen=round(q.n*$3::numeric/$4)-round((q.n-q.remaining_qty)*$3::numeric/$4) from q where l.tenant_id=$1 and l.id=q.id`,
      [t, item.id, end.toFixed(), item.on_hand_qty],
    );
  }
  if (stock) await autoPost(ctx);
}
