import { D, positive, value } from './decimal.js';
import type { Amount } from './schema.js';

export interface CostLayer {
  readonly id: string;
  readonly remainingQty: Amount;
  readonly remainingCostFen: bigint;
  readonly receivedAtMs: number;
  /** 可空，FEFO 中无有效期的层最后使用。 */
  readonly expiryDate?: string;
}
export interface CostAllocation {
  readonly layerId: string;
  readonly qty: Amount;
  readonly costFen: bigint;
}
export type CostingMethod = 'moving_weighted_avg' | 'fifo' | 'fefo';

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}
function checkLayer(l: CostLayer) {
  const qty = value(l.remainingQty, 4, 10);
  if (
    !l.id ||
    !Number.isSafeInteger(l.receivedAtMs) ||
    typeof l.remainingCostFen !== 'bigint' ||
    l.remainingCostFen < 0n ||
    (qty.isZero() && l.remainingCostFen !== 0n)
  )
    throw new RangeError('库存成本层无效');
  if (l.expiryDate !== undefined) {
    const ms = Date.parse(l.expiryDate);
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== l.expiryDate)
      throw new RangeError('有效期无效');
  }
}
/** 单仓单物料的出库试算。移动平均由调用方传入汇总结存；分层计价传入原始成本层。
 * 不修改库存，不锁表，不落库。按层返回分摊，末次出清倒挤尾差。 */
export function allocateIssueCost(
  method: CostingMethod,
  layers: readonly CostLayer[],
  qty: Amount,
) {
  if (!['moving_weighted_avg', 'fifo', 'fefo'].includes(method))
    throw new RangeError('不支持的存货计价方法');
  if (method === 'moving_weighted_avg' && layers.length !== 1)
    throw new RangeError('移动平均需要一条汇总结存');
  if (new Set(layers.map((l) => l.id)).size !== layers.length) throw new RangeError('成本层重复');
  layers.forEach(checkLayer);
  const ordered = [...layers].sort((a, b) => {
    const expiry = method === 'fefo' ? compare(a.expiryDate ?? '~', b.expiryDate ?? '~') : 0;
    return expiry || a.receivedAtMs - b.receivedAtMs || compare(a.id, b.id);
  });
  const allocations: CostAllocation[] = [];
  let outstanding = positive(qty);
  let totalCostFen = 0n;
  for (const layer of ordered) {
    if (outstanding.isZero()) break;
    const remaining = new D(layer.remainingQty);
    if (remaining.isZero()) continue;
    const take = D.min(outstanding, remaining);
    const costFen = take.eq(remaining)
      ? layer.remainingCostFen
      : BigInt(take.times(layer.remainingCostFen.toString()).div(remaining).toFixed(0));
    allocations.push({ layerId: layer.id, qty: take.toFixed(), costFen });
    totalCostFen += costFen;
    outstanding = outstanding.minus(take);
  }
  if (!outstanding.isZero()) throw new RangeError('可计价库存不足');
  return { totalCostFen, allocations };
}
