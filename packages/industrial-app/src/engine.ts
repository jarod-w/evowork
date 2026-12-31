import { Decimal } from 'decimal.js';
import type {
  Bom,
  Material,
  PurchaseComparison,
  PurchasePrice,
  QuoteInput,
  Stock,
} from './schema.js';

import { D, value, positive } from './decimal.js';

function pct(raw: string) {
  const n = value(raw);
  if (n.gt(100)) throw new RangeError('比例须在 0 到 100 之间');
  return n;
}
const factor = (raw: string) => pct(raw).div(100).add(1);

export function inventoryStatus(input: Stock) {
  const available = value(input.onHand, 4, 10).minus(value(input.reserved, 4, 10));
  if (available.isNegative()) throw new RangeError('预占量超过现存量');
  return {
    available: available.toFixed(),
    belowSafety: available.lt(value(input.safetyStock, 4, 10)),
  };
}

function materialCost(m: Material) {
  for (const source of ['inventoryCost', 'lastBuyPrice', 'standardCost'] as const) {
    const cost = m[source];
    if (cost !== undefined) return { source, unitCost: value(cost).toFixed(6) };
  }
  return { source: 'missing' as const, unitCost: null };
}

export function explodeBom(qty: string, bom: Bom) {
  const count = positive(qty);
  const base = positive(bom.baseQty);
  const materials = new Map(bom.materials.map((m) => [m.itemId, m]));
  if (!bom.lines.length || materials.size !== bom.materials.length)
    throw new RangeError('物料清单为空或物料档案重复');
  const needs = new Map<string, Decimal>();
  const details = bom.lines.map((line) => {
    const material = materials.get(line.itemId);
    if (!line.itemId || !material) throw new RangeError('缺少物料档案');
    const precision = material.qtyPrecision;
    if (!Number.isInteger(precision) || precision < 0 || precision > 4)
      throw new RangeError('数量精度须为 0 至 4');
    const lossPct = line.overrideLossPct ?? line.lossPct ?? material.ruleLossPct;
    const lossSource =
      line.overrideLossPct !== undefined ? 'override' : line.lossPct !== undefined ? 'bom' : 'rule';
    const need = count
      .times(positive(line.qtyPerBase, 6, 12))
      .times(factor(lossPct))
      .div(base)
      .toDecimalPlaces(precision, Decimal.ROUND_CEIL);
    needs.set(line.itemId, need.add(needs.get(line.itemId) ?? 0));
    return { itemId: line.itemId, lossPct, lossSource, need: need.toFixed() };
  });
  // 同物料多行逐行算损耗，再合并扣一次可用量、整包采购一次。
  const rows = Array.from(needs, ([itemId, need]) => {
    const material = materials.get(itemId)!;
    const available = value(material.available, material.qtyPrecision, 10);
    const pack = positive(material.packSize, material.qtyPrecision);
    const gap = D.max(0, need.minus(available));
    const buyQty = gap.div(pack).ceil().times(pack);
    return {
      itemId,
      need: need.toFixed(),
      available: available.toFixed(),
      gap: gap.toFixed(),
      buyQty: buyQty.toFixed(),
      leftover: buyQty.minus(gap).toFixed(),
      ...materialCost(material),
    };
  });
  return { details, rows };
}

export type Requirement = ReturnType<typeof explodeBom>['rows'][number];

export function calculateQuote(input: QuoteInput, sharedLeftovers?: ReadonlyMap<string, string>) {
  const qty = positive(input.qty);
  const gross = qty.times(value(input.salePrice));
  const tax = factor(input.taxPct);
  const net = gross.div(tax);
  const floor = pct(input.marginFloorPct);
  let materials = new D(0),
    buffer = new D(0),
    processing = new D(0);
  const bom = 'bom' in input ? explodeBom(input.qty, input.bom) : { details: [], rows: [] };
  let missing = false;
  if ('bom' in input) {
    const risk = pct(input.riskPct).div(100);
    for (const row of bom.rows) {
      if (row.unitCost === null) {
        missing = true;
        continue;
      }
      materials = materials.add(new D(row.need).times(row.unitCost));
      buffer = buffer.add(
        new D(sharedLeftovers?.get(row.itemId) ?? row.leftover).times(row.unitCost).times(risk),
      );
    }
    processing = qty.times(value(input.laborUnitCost).add(value(input.otherUnitCost)));
  } else if (input.itemCost === null) missing = true;
  else materials = qty.times(value(input.itemCost));
  const amounts = { ...bom, grossSales: gross.toFixed(2), netSales: net.toFixed(2) };
  if (missing) return { ...amounts, status: 'missing_cost' as const, canSubmit: false as const };
  const total = materials.plus(processing).plus(buffer);
  const margin = gross.isZero() ? new D(-100) : gross.minus(total.times(tax)).times(100).div(gross);
  const needsApproval =
    gross.isZero() ||
    total
      .times(tax)
      .times(100)
      .gt(gross.times(new D(100).minus(floor)));
  // 达标价必须按未舍入的总成本倒算并向上取分，否则建议价仍可能低于审批线。
  const targetPrice = (threshold: Decimal) =>
    threshold.gte(100)
      ? null
      : total
          .times(tax)
          .times(100)
          .div(qty.times(new D(100).minus(threshold)))
          .toDecimalPlaces(2, Decimal.ROUND_CEIL)
          .toFixed(2);
  return {
    ...amounts,
    minimum: targetPrice(floor),
    target: targetPrice(new D(20)),
    status: 'calculated' as const,
    canSubmit: true as const,
    matCost: materials.toFixed(2),
    packBuffer: buffer.toFixed(2),
    totalCost: total.toFixed(2),
    unitCost: total.div(qty).toFixed(6),
    marginRatePct: margin.toFixed(6),
    needsApproval,
  };
}

function basis(p: PurchasePrice) {
  const price = value(p.price);
  return p.taxPct === null ? null : { price, tax: factor(p.taxPct) };
}
export function comparePurchase(input: PurchaseComparison) {
  const offer = basis(input.offer);
  const previous = input.sameSupplier ?? input.recent;
  const ref = previous && basis(previous);
  const warning = value(input.warningPct);
  if (!offer || ref === null)
    return { status: 'tax_pending' as const, priceIncreasePct: null, needsApproval: true };
  if (!ref || ref.price.isZero())
    return { status: 'missing_reference' as const, priceIncreasePct: null, needsApproval: true };
  const before = ref.price.times(offer.tax);
  const delta = offer.price.times(ref.tax).minus(before).times(100);
  return {
    status: 'compared' as const,
    ...(delta.gt(before.times(warning))
      ? {
          targetPrice: before.div(ref.tax).toDecimalPlaces(6, Decimal.ROUND_FLOOR).toFixed(),
          ceilingPrice: before
            .mul(factor(input.warningPct))
            .div(ref.tax)
            .toDecimalPlaces(6, Decimal.ROUND_FLOOR)
            .toFixed(),
        }
      : {}),
    reference: input.sameSupplier ? 'supplier' : 'recent',
    priceIncreasePct: delta.div(before).toFixed(6),
    needsApproval: delta.gt(before.times(warning)),
  };
}
