import { allocateIssueCost, type CostingMethod } from '@evowork/industrial-app';
import { industryPack } from '@evowork/industrial-runtime';
import { D, check, valid, item, type Context } from './domain.js';
type Method = CostingMethod | 'period_weighted_avg' | 'specific_id';
type N = InstanceType<typeof D>;
export type Part = { layerId: string; qty: string; costFen: string };
export const portion = (total: string, n: N, base: string) => n.mul(total).div(base).toFixed(0);
export async function method(c: Context, category: string, lock = false): Promise<Method> {
  const args = [c.a.tenantId, c.period.slice(0, 4), category];
  const policy = (
    await c.db.query(
      `select * from biz_costing_policies where tenant_id=$1 and fiscal_year=$2 and item_category in ('',$3) order by item_category=$3 desc limit 1 for update`,
      args,
    )
  ).rows[0];
  const code =
    policy?.costing_method ?? industryPack(c.a.industryCode).strategies.defaultCostingMethod;
  if (lock && !policy?.locked_at)
    await c.db.query(
      `insert into biz_costing_policies(tenant_id,fiscal_year,item_category,costing_method,locked_at,updated_by) values($1,$2,$3,$4,now(),$5) on conflict(tenant_id,fiscal_year,item_category) do update set locked_at=now(),updated_by=$5`,
      [...args, code, c.a.userId],
    );
  return code;
}
export async function deductible(c: Context) {
  await c.db.query('insert into biz_books default values on conflict do nothing');
  return (await c.db.query('select deductible from biz_books where tenant_id=$1', [c.a.tenantId]))
    .rows[0].deductible as boolean;
}
export async function configure(c: Context, category: string, code: Method, tax?: boolean) {
  const t = c.a.tenantId,
    year = c.period.slice(0, 4);
  if (tax !== undefined) {
    const previous = await deductible(c);
    if (previous !== tax) {
      check(
        !(
          await c.db.query(
            "select 1 from biz_stock_docs where tenant_id=$1 and kind='purchase_in' limit 1",
            [t],
          )
        ).rowCount,
        '已有采购入库，进项税口径已锁定',
        409,
      );
      await c.db.query('update biz_books set deductible=$2 where tenant_id=$1', [t, tax]);
    }
  }
  const result = await c.db.query(
    `insert into biz_costing_policies(tenant_id,fiscal_year,item_category,costing_method,updated_by) values($1,$2,$3,$4,$5) on conflict(tenant_id,fiscal_year,item_category) do update set costing_method=$4,updated_by=$5 where biz_costing_policies.locked_at is null`,
    [t, year, category, code, c.a.userId],
  );
  check(result.rowCount, '该大类本年度计价方法已锁定', 409);
  if (code === 'specific_id') return;
  // 跨年改法只合并年初余量，保留本年新增批次和效期。
  const cats = (
    await c.db.query(
      `select distinct item_category from biz_items where tenant_id=$1 and ($2='' or item_category=$2)`,
      [t, category],
    )
  ).rows;
  for (const row of cats) {
    const cat = row.item_category;
    if (
      !category &&
      (
        await c.db.query(
          'select 1 from biz_costing_policies where tenant_id=$1 and fiscal_year=$2 and item_category=$3',
          [t, year, cat],
        )
      ).rowCount
    )
      continue;
    const prior = (
      await c.db.query(
        'select costing_method from biz_costing_policies where tenant_id=$1 and fiscal_year<$2 and item_category=$3 order by fiscal_year desc limit 1',
        [t, year, cat],
      )
    ).rows[0];
    if (!prior || prior.costing_method === code) continue;
    await c.db.query(
      `with old as (select l.* from biz_inventory_cost_layers l join biz_items i on i.tenant_id=l.tenant_id and i.id=l.item_id where l.tenant_id=$1 and i.item_category=$3 and l.remaining_qty>0 and l.in_time<($2||'-01-01 UTC')::timestamptz), cleared as (update biz_inventory_cost_layers l set remaining_qty=0,remaining_cost_fen=0 from old where l.tenant_id=$1 and l.id=old.id)
 insert into biz_inventory_cost_layers(item_id,remaining_qty,remaining_cost_fen,in_time) select item_id,sum(remaining_qty),sum(remaining_cost_fen),($2||'-01-01 UTC')::timestamptz from old group by item_id`,
      [t, year, cat],
    );
  }
}
export async function movement(
  c: Context,
  stock: string,
  id: string,
  kind: string,
  delta: N,
  incoming = '0',
  restore?: Part[],
  remove?: Part,
  batches?: string[],
) {
  const g = item(c, id, delta.abs().toFixed()),
    t = c.a.tenantId,
    args = [t, id];
  const v = (
    await c.db.query(
      'select * from biz_inventory where tenant_id=$1 and item_id=$2 for update',
      args,
    )
  ).rows[0];
  const count = new D(v.on_hand_qty).add(delta);
  check(count.gte(v.reserved_qty), '可用库存不足，不能占用其他订单的预占', 409);
  const selected = await method(c, g.category, delta.lt(0));
  const code = selected === 'period_weighted_avg' ? 'moving_weighted_avg' : selected;
  const parts: Part[] = [];
  let cost = delta.lt(0) ? new D(0) : new D(incoming);
  if (restore) {
    for (const p of restore) {
      const found = await c.db.query(
        'update biz_inventory_cost_layers set remaining_qty=remaining_qty+$4,remaining_cost_fen=remaining_cost_fen+$5 where tenant_id=$1 and item_id=$2 and id=$3',
        [...args, p.layerId, p.qty, p.costFen],
      );
      valid(found.rowCount, '找不到原出库层');
      parts.push(p);
    }
  } else if (delta.gt(0)) {
    const layer = (
      await c.db.query(
        `insert into biz_inventory_cost_layers(item_id,stock_id,remaining_qty,remaining_cost_fen,expiry_date) select $2,id,$4,$5,(details->>'expiry')::date from biz_stock_docs where tenant_id=$1 and id=$3 returning id`,
        [...args, stock, delta.toFixed(), incoming],
      )
    ).rows[0];
    parts.push({ layerId: layer.id, qty: delta.toFixed(), costFen: incoming });
  } else if (delta.lt(0)) {
    let layers = (
      await c.db.query(
        `select id,remaining_qty,remaining_cost_fen,expiry_date::text expiry from biz_inventory_cost_layers where tenant_id=$1 and item_id=$2 and remaining_qty>0 order by in_time,id for update`,
        args,
      )
    ).rows.map((r, i) => ({
      id: String(r.id),
      remainingQty: r.remaining_qty,
      remainingCostFen: BigInt(r.remaining_cost_fen),
      receivedAtMs: i,
      ...(r.expiry ? { expiryDate: r.expiry } : {}),
    }));
    if (!remove && code === 'specific_id') {
      valid(
        batches?.length && new Set(batches).size === batches.length,
        '个别计价须指定不重复的批次或工单',
      );
      const available = new Map(layers.map((l) => [l.id, l]));
      layers = batches.map((batch, i) => {
        const found = available.get(batch);
        valid(found, '指定批次不可用，请刷新后重试');
        return { ...found, receivedAtMs: i };
      });
      valid(
        layers.reduce((sum, l) => sum.add(l.remainingQty), new D(0)).gte(delta.abs()),
        '指定批次余量不足',
      );
    }
    // 移动平均按总额结转，同时按入库顺序跟踪实物来源，供退货及加工费调整使用。
    const physical = remove
      ? [remove]
      : allocateIssueCost(
          code === 'fefo' ? 'fefo' : 'fifo',
          layers,
          delta.abs().toFixed(),
        ).allocations.map((p) => ({ ...p, costFen: String(p.costFen) }));
    if (code === 'moving_weighted_avg' && !remove) {
      let left = allocateIssueCost(
          code,
          [
            {
              id,
              remainingQty: v.on_hand_qty,
              remainingCostFen: BigInt(v.cost_fen),
              receivedAtMs: 0,
            },
          ],
          delta.abs().toFixed(),
        ).totalCostFen.toString(),
        n = delta.abs();
      for (const p of physical) {
        p.costFen = portion(left, new D(p.qty), n.toFixed());
        left = new D(left).sub(p.costFen).toFixed();
        n = n.sub(p.qty);
      }
    }
    for (const p of physical) {
      const r = await c.db.query(
        `update biz_inventory_cost_layers set remaining_qty=remaining_qty-$4,remaining_cost_fen=case when remaining_qty=$4 then 0 else greatest(0,remaining_cost_fen-$5) end where tenant_id=$1 and item_id=$2 and id=$3 and remaining_qty>=$4`,
        [...args, p.layerId, p.qty, p.costFen],
      );
      check(r.rowCount, '原批次已被使用，不能冲销', 409);
      cost = cost.sub(p.costFen);
      parts.push(p);
    }
  }
  const balance = new D(v.cost_fen).add(cost);
  check(balance.gte(0) || count.isZero(), '结存成本不足，不能冲销', 409);
  const residual = count.isZero() ? balance : new D(0);
  await c.db.query(
    'update biz_inventory set on_hand_qty=$3,cost_fen=$4,version=version+1 where tenant_id=$1 and item_id=$2',
    [...args, count.toFixed(), balance.sub(residual).toFixed()],
  );
  if (code === 'moving_weighted_avg' && delta.lt(0) && count.gt(0)) {
    // 分层累计舍入，最后一层吸收尾差。
    await c.db.query(
      `with q as (select id,remaining_qty,sum(remaining_qty) over(order by id) n from biz_inventory_cost_layers where tenant_id=$1 and item_id=$2 and remaining_qty>0)
 update biz_inventory_cost_layers l set remaining_cost_fen=round(q.n*$3::numeric/$4)-round((q.n-q.remaining_qty)*$3::numeric/$4) from q where l.tenant_id=$1 and l.id=q.id`,
      [...args, balance.toFixed(), count.toFixed()],
    );
  }
  const record = async (type: string, n: N, amount: N, alloc: Part[]) =>
    c.db.query(
      `insert into biz_inventory_ledger(stock_id,item_id,move_type,qty,cost_fen,fiscal_period,cost_allocations_json) select id,$2,$4,$5,$6,fiscal_period,$7 from biz_stock_docs where tenant_id=$1 and id=$3`,
      [...args, stock, type, n.toFixed(), amount.toFixed(), JSON.stringify(alloc)],
    );
  await record(kind, delta, cost, parts);
  if (!residual.isZero()) await record('cost_adjust', new D(0), residual.neg(), []);
  return cost.abs();
}
