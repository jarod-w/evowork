import { Decimal } from 'decimal.js';
import {
  resolveStrategies,
  type IndustryPackManifest,
  type QuoteInput,
  type Item,
  type BomLine,
} from '@evowork/industrial-app';

export const sales = 'psi.sales-quote',
  inventory = 'psi.inventory',
  purchase = 'psi.purchase';
export const applications = [
  {
    id: sales,
    name: 'AI 报价',
    workbenchViewId: 'psi-sales-quote-view',
    skillId: 'psi-sales-quote',
    engineId: 'psi.quote-calc',
  },
  {
    id: inventory,
    name: '备料核对',
    workbenchViewId: 'psi-inventory-view',
    skillId: 'psi-inventory',
    engineId: 'psi.kitting',
  },
  {
    id: purchase,
    name: '采购比价',
    workbenchViewId: 'psi-purchase-view',
    skillId: 'psi-purchase',
    engineId: 'psi.purchase-compare',
  },
] as const;
export type Application = (typeof applications)[number]['id'];
export const eyewear: IndustryPackManifest = {
  id: 'industry.eyewear-mfg',
  version: '1.0',
  name: '眼镜制造',
  glossary: { itemLabel: '款号', specLabel: '镜宽-鼻梁-镜腿', defaultUnit: '副' },
  entityExtensions: {
    item: ['框型', '颜色', '尺寸'].map((key) => ({
      type: 'string',
      key,
      label: key,
      includeInExcel: true,
      showInTable: true,
    })),
  },
  strategies: {
    quoteCalculatorId: 'eyewear.quote-calc',
    inventoryPolicyId: 'eyewear.kitting-stock',
    purchaseCompareId: 'general.purchase-compare',
    defaultCostingMethod: 'moving_weighted_avg',
  },
  defaultRules: {
    margin_approval_floor: 18,
    price_increase_warn: 5,
    lens_loss_rate: 0,
    pack_risk: 0,
  },
  skillIds: applications.map((a) => a.skillId),
  agentRoleIds: [],
  docTemplates: { customer_quote: '产品报价单', purchase_order: '采购单' },
};
export const strategies = resolveStrategies(eyewear.strategies);
const D = Decimal.clone({ precision: 60 });
export type Rules = { version: number; floor: string; warn: string; loss: string; risk: string };
export const defaults: Rules = {
  version: 0,
  floor: String(eyewear.defaultRules.margin_approval_floor),
  warn: String(eyewear.defaultRules.price_increase_warn),
  loss: String(eyewear.defaultRules.lens_loss_rate),
  risk: String(eyewear.defaultRules.pack_risk),
};
export type Formula = { baseQty: string; lines: BomLine[]; inhouse: string; outside: string };
export type Goods = Item & {
  category: string;
  onHand: string;
  reserved: string;
  available: string;
  belowSafety: boolean;
  version: number;
  inventoryCost?: string;
  lastBuyPrice?: string;
  standardCost?: string;
  formula?: Formula;
  hasBom: boolean;
};
export type Draft = {
  kind: 'quote' | 'sale' | 'purchase';
  itemId: string;
  partner: string;
  qty: string;
  price: string;
  taxPct: string | null;
  loss?: string;
  orderId?: string;
};
export function quoteInput(items: Goods[], rules: Rules, d: Draft): QuoteInput {
  const item = items.find((i) => i.id === d.itemId);
  if (!item || d.taxPct === null) throw new RangeError('请选择商品并确认税率');
  const fields = { qty: d.qty, salePrice: d.price, taxPct: d.taxPct, marginFloorPct: rules.floor };
  if (!item.formula)
    return {
      ...fields,
      itemCost: item.inventoryCost ?? item.lastBuyPrice ?? item.standardCost ?? null,
    };
  const { baseQty, lines, inhouse, outside } = item.formula;
  const materials = [...new Set(lines.map((l) => l.itemId))].map((id) => {
    const m = items.find((i) => i.id === id);
    if (!m) throw new RangeError('未找到物料');
    return { ...m, itemId: id, ruleLossPct: m.category === '镜片' ? rules.loss : '0' };
  });
  return {
    ...fields,
    bom: {
      baseQty,
      materials,
      lines: lines.map((l) =>
        d.loss !== undefined && materials.some((m) => m.id === l.itemId && m.category === '镜片')
          ? { ...l, overrideLossPct: d.loss }
          : l,
      ),
    },
    laborUnitCost: inhouse,
    otherUnitCost: outside,
    riskPct: rules.risk,
  };
}
export function preview(items: Goods[], rules: Rules, d: Draft) {
  const input = quoteInput(items, rules, d);
  const result = strategies.quote(input);
  if (!result.canSubmit) return result;
  return {
    ...result,
    difference: new D(result.netSales).sub(result.totalCost).toFixed(2),
  };
}
export type RecordView = Omit<Draft, 'price' | 'kind'> & {
  kind: Draft['kind'] | 'stocktake' | 'stock';
  id: string;
  rowVersion: number;
  contentVersion: number;
  status: string;
  price?: string;
  source: string;
  fulfilled: string;
  remaining: string;
  canReview: boolean;
  needsApproval: boolean;
  shortages: { requested: boolean; itemId: string; gap: string; buyQty: string; held: string }[];
  canAssemble: boolean;
  comparison?: ReturnType<typeof strategies.compare>;
  result?: ReturnType<typeof preview>;
};
export type Snapshot = {
  demand: { itemId: string; orderId: string; buyQty: string }[];
  items: Goods[];
  rules: Rules;
  docs: RecordView[];
  cost: boolean;
  manager: boolean;
  readonly: boolean;
  grants: string[];
  movements: { itemId: string; qty: string; kind: string; date: string; orderId: string }[];
};
export type CustomerQuote = {
  number: string;
  customer: string;
  item: string;
  name: string;
  unit: string;
  qty: string;
  price: string;
  total: string;
  taxPct: string;
};
export type Reply = {
  queue?: { id: string; app: Application; itemId: string; action: string }[];
  app?: Application;
  recordId?: string;
  rowVersion?: number;
  customer?: CustomerQuote;
  data?: Snapshot;
  draft?: Draft;
  calculation?: ReturnType<typeof preview>;
  comparison?: ReturnType<typeof strategies.compare>;
};
export type Command = { op: string; input: Record<string, unknown>; key?: string };
export const tools = [
  'query_inventory',
  'query_partner',
  'query_price_history',
  'query_documents',
  'calc_quote',
  'explode_bom',
  'compare_purchase',
  'draft_quotation',
  'draft_purchase_order',
  'draft_stock_doc',
] as const;
export type Tool = (typeof tools)[number];
export * from './sheets.js';
export function breakdown(
  result: Extract<ReturnType<typeof preview>, { canSubmit: true }>,
  g: Goods,
  items: Goods[],
  qty: string,
) {
  const part = (name: string, n: string, price: string) => {
    const sum = new D(n).mul(price);
    return {
      name,
      basis: n + ' × ' + new D(price).toFixed(),
      unit: sum.div(qty).toFixed(2),
      total: sum.toFixed(2),
    };
  };
  const rows = result.rows.map((r) =>
    part(items.find((i) => i.id === r.itemId)?.itemName ?? r.itemId, r.need, r.unitCost!),
  );
  if (g.formula) {
    rows.push(part('委外加工', qty, g.formula.outside), part('组装人工', qty, g.formula.inhouse));
    if (new D(result.packBuffer).gt(0)) rows.push(part('余料预留', '1', result.packBuffer));
  } else
    rows.push(part(g.itemName, qty, g.inventoryCost ?? g.lastBuyPrice ?? g.standardCost ?? '0'));
  return rows;
}
