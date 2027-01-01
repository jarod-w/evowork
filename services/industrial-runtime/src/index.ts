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
  purchase = 'psi.purchase',
  finance = 'psi.finance';
export const applications = [
  {
    id: sales,
    name: 'AI 报价',
    workbenchViewId: 'psi-sales-quote-view',
    skillId: 'psi-sales-quote',
    agentRoleId: 'psi-sales-quote',
    engineId: 'psi.quote-calc',
  },
  {
    id: inventory,
    name: '备料核对',
    workbenchViewId: 'psi-inventory-view',
    skillId: 'psi-inventory',
    agentRoleId: 'psi-inventory',
    engineId: 'psi.kitting',
  },
  {
    id: purchase,
    name: '采购比价',
    workbenchViewId: 'psi-purchase-view',
    skillId: 'psi-purchase',
    agentRoleId: 'psi-purchase',
    engineId: 'psi.purchase-compare',
  },
  {
    id: finance,
    name: '往来对账',
    workbenchViewId: 'psi-finance-view',
    skillId: 'psi-finance',
    agentRoleId: 'psi-finance',
    engineId: 'psi.finance',
  },
] as const;
export type Application = (typeof applications)[number]['id'];
export const eyewear: IndustryPackManifest = {
  id: 'industry.eyewear-mfg',
  version: '1.0',
  name: '眼镜制造',
  glossary: { itemLabel: '款号', specLabel: '镜宽-鼻梁-镜腿', defaultUnit: '副' },
  entityExtensions: {
    item: ['框型', '颜色', '尺寸', '架型', '主材质', '色号', '码数', '包装规格'].map((key) => ({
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
  agentRoleIds: applications.map((a) => a.agentRoleId),
  docTemplates: { customer_quote: '产品报价单', purchase_order: '采购单' },
};
export const strategies = resolveStrategies(eyewear.strategies);
export const trade: IndustryPackManifest = {
  ...eyewear,
  id: 'industry.general-psi',
  name: '通用贸易',
  glossary: { itemLabel: '商品', specLabel: '规格', defaultUnit: '件' },
  entityExtensions: {
    item: ['品牌', '产地', '条码', '规格'].map((key) => ({
      type: 'string',
      key,
      label: key,
      includeInExcel: true,
      showInTable: true,
    })),
  },
  strategies: {
    ...eyewear.strategies,
    quoteCalculatorId: 'general.quote-calc',
    inventoryPolicyId: 'general.basic-stock',
  },
  skillIds: applications.map((a) =>
    a.id === sales ? 'psi-trade-quote' : a.id === inventory ? 'psi-trade-stock' : a.skillId,
  ),
};
export const packs = [eyewear, trade].map((p) => ({
  ...p,
  engines: resolveStrategies(p.strategies),
}));
export function industryPack(code = eyewear.id) {
  const p = packs.find((v) => v.id === code);
  if (!p) throw new RangeError('行业包不可用');
  return p;
}
export function grantedIndustrySkills(profile?: {
  readonly industryCode?: string | undefined;
  readonly grantedApps: readonly { readonly appId: string }[];
}) {
  if (!profile) return [];
  const pack = industryPack(profile.industryCode);
  return applications.flatMap((app, i) =>
    profile.grantedApps.some((g) => g.appId === app.id) ? [pack.skillIds[i]!] : [],
  );
}
const D = Decimal.clone({ precision: 60 });
export type Rules = {
  countLimit?: number;
  industry?: string;
  version: number;
  floor: string;
  warn: string;
  loss: string;
  risk: string;
};
export const defaults: Rules = {
  version: 0,
  floor: String(eyewear.defaultRules.margin_approval_floor),
  warn: String(eyewear.defaultRules.price_increase_warn),
  loss: String(eyewear.defaultRules.lens_loss_rate),
  risk: String(eyewear.defaultRules.pack_risk),
};
export type Formula = {
  version?: number;
  baseQty: string;
  lines: BomLine[];
  inhouse: string;
  outside: string;
};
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
  materialRef?: string;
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
  return {
    ...fields,
    bom: materialBom(items, rules, item.formula, d.loss),
    laborUnitCost: item.formula.inhouse,
    otherUnitCost: item.formula.outside,
    riskPct: rules.risk,
  };
}
export function materialBom(
  items: Goods[],
  rules: Rules,
  { baseQty, lines }: Formula,
  loss?: string,
) {
  const materials = [...new Set(lines.map((l) => l.itemId))].map((id) => {
    const m = items.find((i) => i.id === id);
    if (!m) throw new RangeError('未找到物料');
    return { ...m, itemId: id, ruleLossPct: m.category === '镜片' ? rules.loss : '0' };
  });
  return {
    baseQty,
    materials,
    lines: lines.map((l) =>
      loss !== undefined && materials.some((m) => m.id === l.itemId && m.category === '镜片')
        ? { ...l, overrideLossPct: loss }
        : l,
    ),
  };
}
export function preview(items: Goods[], rules: Rules, d: Draft) {
  return price(quoteInput(items, rules, d), rules);
}
function price(input: QuoteInput, rules: Rules, shares?: ReadonlyMap<string, string>) {
  const result = industryPack(rules.industry).engines.quote(input, shares);
  if (!result.canSubmit) return result;
  return {
    ...result,
    difference: new D(result.netSales).sub(result.totalCost).toFixed(2),
  };
}
export type RecordView = Omit<Draft, 'price' | 'kind'> & {
  groupId?: string;
  lineNo?: number;
  direct?: boolean;
  canDirect?: boolean;
  delegatedByBoss?: boolean;
  countBook?: string;
  countValue?: string;
  reductions?: Record<string, string>;
  reason?: string;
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
  shortages: {
    merged?: boolean;
    requested: boolean;
    itemId: string;
    gap: string;
    buyQty: string;
    held: string;
  }[];
  canAssemble: boolean;
  comparison?: ReturnType<typeof strategies.compare>;
  requirements?: ReturnType<typeof quoteBatch>['requirements'];
  result?: ReturnType<typeof preview>;
};
export type Snapshot = {
  bomVersions?: { itemId: string; version: number; active: boolean; formula: Formula }[];
  holds?: { order: string; item: string; qty: string; groupId?: string; lineNo?: number }[];
  batches?: StockBatch[];
  demand: { itemId: string; orderId: string; buyQty: string }[];
  items: Goods[];
  rules: Rules;
  docs: RecordView[];
  cost: boolean;
  manager: boolean;
  readonly: boolean;
  grants: string[];
  movementCursor?: string;
  movements: { itemId: string; qty: string; kind: string; date: string; orderId: string }[];
};
export type CustomerQuote = {
  lines?: CustomerQuote[];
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
export type EntryRef = { id: string; rowVersion: number };
export type HistoryEntry = {
  id: string;
  kind: RecordView['kind'];
  version: number;
  status: string;
  item: string;
  qty: string;
  partner: string;
  app: Application;
  parent?: string;
  groupId?: string;
  lineNo?: number;
  price?: string;
  taxPct?: string | null;
  countValue?: string;
  book?: string;
  decisions: string[];
  files: ArchiveFile[];
  canUpload: boolean;
  date: string;
  loss?: string;
  cost?: string;
  margin?: string;
  increase?: string | null;
  reason?: string;
  released?: Record<string, string>;
};
export type ArchiveFile = {
  delivered?: boolean;
  id: string;
  name: string;
  size: number;
  sha256: string;
};
export type WorkEntry = {
  documentStatus?: string | null;
  partner?: string | null;
  qty?: string | null;
  unit?: string | null;
  version?: number | null;
  groupId?: string | null;
  lineNo?: number | null;
  id: string;
  app: Application;
  source: string;
  status: string;
  owner: string;
  kind: string;
  item: string | null;
  doc: string | null;
  date: string;
};
export type Reply = {
  budgetWarning?: boolean;
  ticket?: { url: string; headers: Record<string, string> };
  records?: EntryRef[];
  history?: HistoryEntry[];
  tasks?: WorkEntry[];
  file?: ArchiveFile;
  bytes?: Uint8Array;
  management?: Management;
  backtest?: Comparison;
  review?: Review;
  sheet?: CostSheet;
  pdf?: Uint8Array;
  books?: Books;
  journal?: Journal;
  queue?: { id: string; app: Application; itemId: string; action: string }[];
  app?: Application;
  recordId?: string;
  rowVersion?: number;
  customer?: CustomerQuote;
  data?: Snapshot;
  draft?: Draft;
  requirements?: ReturnType<typeof quoteBatch>['requirements'];
  calculation?: ReturnType<typeof preview>;
  comparison?: ReturnType<typeof strategies.compare>;
};
export type Command = {
  taskId?: string | null;
  op: string;
  input: Record<string, unknown>;
  key?: string;
};
export const tools = [
  'query_finance',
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
  'draft_expense',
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

export const parties = { customer: '客户', supplier: '供应商', subcontractor: '加工商' } as const;
export const methods = {
  moving_weighted_avg: '移动加权平均',
  period_weighted_avg: '月末一次加权',
  specific_id: '个别计价（批次 / 工单）',
  fifo: '先进先出',
  fefo: '近效期先出',
} as const;
export type Party = keyof typeof parties;
export type Bill = {
  id: string;
  stock: string | null;
  date: string;
  due: string | null;
  amount: string;
  paid: string;
  adjustment: string;
  balance: string;
  days: number;
  bucket: string;
  overdue: boolean;
  kind: Party;
  partner: string;
};
export type Flow = {
  id: string;
  date: string;
  account: string;
  amount: string;
  available: string;
  partner: string;
  kind: Party | 'expense';
  reversed: boolean;
};
export type Entry = {
  id: string;
  date: string;
  type: string;
  kind: Party;
  partner: string;
  change: string;
};
export type Books = {
  expenseDrafts?: { id: string; category: string; amount: string; reason: string }[];
  exportCost?: boolean;
  period: string;
  current: string;
  closed: boolean;
  operate: boolean;
  stockWrite: boolean;
  configure: boolean;
  deductible: boolean;
  policies: { category: string; method: keyof typeof methods; locked: boolean }[];
  bills: Bill[];
  flows: Flow[];
  entries: Entry[];
  accounts: { name: string; balance: string; change: string }[];
  postings: {
    stock: string;
    date: string;
    order: string;
    item: string;
    kind: string;
    remaining: string;
    layers: { id: string; qty: string; expiry: string | null }[];
    fee: string | null;
  }[];
  reports: { name: string; rows: string[][] }[];
};
export const yuan = (fen: string) => new D(fen).div(100).toFixed(2);
export function statement(b: Books, kind: Party, partner: string) {
  const entries = b.entries.filter((r) => r.kind === kind && r.partner === partner);
  let balance = entries
    .filter((r) => r.date.slice(0, 7) < b.period)
    .reduce((n, r) => n.add(r.change), new D(0));
  const rows = [
    [b.period, parties[kind], partner, '往来对账单'],
    ['日期', '单号', '摘要', '发生额（元）', '余额（元）'],
    ['', '', '期初余额', '', yuan(balance.toFixed())],
  ];
  for (const r of entries.filter((e) => e.date.startsWith(b.period))) {
    balance = balance.add(r.change);
    rows.push([r.date, r.id, r.type, yuan(r.change), yuan(balance.toFixed())]);
  }
  rows.push(['', '', '期末欠款（负数为预收付）', '', yuan(balance.toFixed())]);
  return rows;
}
export type Journal = {
  drafts: {
    id: string;
    author: string;
    summary: string;
    editable: boolean;
    lines: { code: string; fen: string }[];
  }[];
  start: string | null;
  opening: { code: string; name: string; fen: string }[];
  revision: string;
  trial: {
    code: string;
    name: string;
    category: string;
    before: string;
    debit: string;
    credit: string;
    balance: string;
  }[];
  entries: {
    kind: string;
    status: 'posted' | 'closed';
    voucher_no: string;
    day: string;
    summary: string;
    source_id: string | null;
    posted_by: string;
    line_no: number;
    account_code: string;
    name: string;
    debit_fen: string;
    credit_fen: string;
    aux: Record<string, string>;
  }[];
  statements: Books['reports'];
};
export const inspectionLabels = {
  ledger: '合同到期检查',
  purchase: '采购涨幅检查',
  audit: '成本待核检查',
  receivable: '应收逾期检查',
} as const;
export type InspectionKind = keyof typeof inspectionLabels;
export type Inspection = {
  kind: InspectionKind;
  mode: 'manual' | 'day' | 'week';
  paused: boolean;
  days: number;
  version: number;
  owner: string;
};
export type InspectionRun = {
  id: string;
  kind: InspectionKind;
  actor: string;
  automatic: boolean;
  checked_at: string;
  result: { state: string; summary: string; items: string[] };
};
export type Management = {
  rules: Rules;
  readonly: boolean;
  jobs: Inspection[];
  runs: InspectionRun[];
  sources: Partial<Record<InspectionKind, number>>;
};
export type Comparison = {
  count: number;
  changed: number;
  skipped: number;
  examples: { label: string; before: string; after: string }[];
  reasons: string[];
};
export type CostSheet = {
  object_type: 'sku' | 'order' | 'work';
  object_id: string;
  item_id: string;
  mode: 'plan' | 'actual';
  inputs: {
    qty: string;
    material: string;
    labor: string;
    overhead: string;
    outside: string;
    loss: string;
  };
  amounts: {
    material: string;
    labor: string;
    overhead: string;
    outside: string;
    total: string;
    unit: string;
    standard: string | null;
    change: string | null;
    variance: string | null;
  };
};
export type Review = {
  defaultLoss: string;
  items: { id: string; item_name: string }[];
  orders: { id: string; item_id: string; qty: string }[];
  production: {
    stock: string;
    item: string;
    order_id: string;
    qty: string;
    material: string;
    labor: string;
    outside: string;
  }[];
  sheets: (CostSheet & { id: string; archived: boolean; fiscal_period: string })[];
  sales: {
    dimension: CostSheet['object_type'];
    item: string;
    order_id: string;
    qty: string;
    revenue: string;
    cost: string;
    profit: string;
    rate: string | null;
  }[];
  subcontract: {
    stock: string;
    partner: string;
    fee: string;
    loss: string;
    payable: string;
    balance: string;
    invoice: string | null;
    version: number;
    reason: string | null;
  }[];
  contracts: {
    id: string;
    name: string;
    owner: string;
    due: string;
    archived: boolean;
    days: number;
  }[];
};
export type StockBatch = {
  id: string;
  item: string;
  qty: string;
  stock: string | null;
  order_id: string | null;
  day: string;
};

/** 以本次税率折算历史单价，议价试算不修改单据。 */
export function negotiation(d: Draft, c: NonNullable<Reply['comparison']>, target: string) {
  if (
    c.status !== 'compared' ||
    !c.targetPrice ||
    !/^\d{1,12}(\.\d{1,6})?$/.test(target) ||
    new D(target).lte(0)
  )
    return;
  const total = (price: string) => new D(price).times(d.qty).toDecimalPlaces(2);
  const before = total(c.targetPrice),
    offer = total(d.price),
    proposed = total(target);
  return {
    before: before.toFixed(2),
    offer: offer.toFixed(2),
    proposed: proposed.toFixed(2),
    saved: offer.sub(proposed).toFixed(2),
    increase: proposed.sub(before).toFixed(2),
    script: `您好，${d.itemId} 本次计划采购 ${d.qty}，贵方含税报价为 ${d.price} 元/单位。参考近期同口径采购价，希望能按含税 ${target} 元/单位成交，请确认交期与付款条件是否可维持不变。`,
  };
}

// 每张单按物料合并需求，只抵一次可用量、取一次整包。按各行实际需求占比分摊余料风险，与行序无关。
export function quoteBatch(items: Goods[], rules: Rules, lines: Draft[]) {
  const bases = lines.map((d) => quoteInput(items, rules, d));
  const engine = industryPack(rules.industry).engines;
  const inventory = new Map(items.map((g) => [g.id, g]));
  const demand = new Map<string, Decimal>();
  const perLine = bases.map((input, i) => {
    const rows =
      'bom' in input
        ? engine.inventory.explode!(input.qty, input.bom).rows
        : [{ itemId: lines[i]!.itemId, need: input.qty }];
    for (const row of rows)
      demand.set(row.itemId, new D(row.need).add(demand.get(row.itemId) ?? 0));
    return rows;
  });
  const remaining = new Map<string, Decimal>();
  const requirements = Array.from(demand, ([itemId, needed]) => {
    const g = inventory.get(itemId)!;
    const gap = D.max(0, needed.minus(g.available));
    const buyQty = gap.div(g.packSize).ceil().mul(g.packSize);
    remaining.set(itemId, buyQty.minus(gap));
    return {
      itemId,
      need: needed.toFixed(),
      available: g.available,
      gap: gap.toFixed(),
      buyQty: buyQty.toFixed(),
      leftover: buyQty.minus(gap).toFixed(),
    };
  });
  // 明细按行序展示可用量及新增采购量，金额仍按需求占比分摊，避免调换行序改变审批结论。
  const stock = new Map(requirements.map((r) => [r.itemId, new D(r.available)]));
  const surplus = new Map<string, Decimal>();
  const results = bases.map((input, i) => {
    const shares = new Map<string, string>();
    for (const row of perLine[i]!)
      shares.set(
        row.itemId,
        remaining.get(row.itemId)!.mul(row.need).div(demand.get(row.itemId)!).toFixed(),
      );
    const result = price(input, rules, shares);
    for (const row of result.rows) {
      const id = row.itemId;
      const available = stock.get(id)!;
      const gap = D.max(0, new D(row.need).minus(available));
      stock.set(id, D.max(0, available.minus(row.need)));
      const rest = surplus.get(id) ?? new D(0);
      const pack = inventory.get(id)!.packSize;
      const buyQty = D.max(0, gap.minus(rest)).div(pack).ceil().mul(pack);
      const leftover = rest.plus(buyQty).minus(gap);
      surplus.set(id, leftover);
      Object.assign(row, {
        available: available.toFixed(),
        gap: gap.toFixed(),
        buyQty: buyQty.toFixed(),
        leftover: leftover.toFixed(),
      });
    }
    return result;
  });
  return { results, requirements };
}
export function quoteSummary(data: Snapshot, lines: Draft[]) {
  if (
    !data.cost ||
    !lines.length ||
    lines.some((d) => !d.qty || !d.price || !d.itemId || d.taxPct === null || d.kind === 'purchase')
  )
    return;
  let batch: ReturnType<typeof quoteBatch>;
  let gross = new D(0),
    net = new D(0),
    cost = new D(0),
    needsApproval = false;
  try {
    batch = quoteBatch(data.items, data.rules, lines);
    for (const calc of batch.results) {
      if (!calc.canSubmit) return;
      gross = gross.add(calc.grossSales);
      net = net.add(calc.netSales);
      cost = cost.add(calc.totalCost);
      needsApproval ||= calc.needsApproval;
    }
  } catch {
    return;
  }
  const difference = net.sub(cost);
  return {
    ...batch,
    grossSales: gross.toFixed(2),
    totalCost: cost.toFixed(2),
    difference: difference.toFixed(2),
    marginRatePct: net.gt(0) ? difference.div(net).times(100).toFixed(6) : null,
    needsApproval,
  };
}
