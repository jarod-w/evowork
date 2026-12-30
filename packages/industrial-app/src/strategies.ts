import { calculateQuote, comparePurchase, explodeBom, inventoryStatus } from './engine.js';
import type { IndustryPackManifest } from './manifest.js';
import { allocateIssueCost, type CostingMethod } from './costing.js';
import type { QuoteInput } from './schema.js';

export interface IndustrialStrategies {
  quote: (input: QuoteInput) => ReturnType<typeof calculateQuote>;
  compare: typeof comparePurchase;
  inventory: { readonly status: typeof inventoryStatus; readonly explode?: typeof explodeBom };
  issueCost: ReturnType<typeof costingStrategy>;
}
function costingStrategy(method: CostingMethod) {
  return allocateIssueCost.bind(undefined, method);
}
const costing = new Map([
  ['moving_weighted_avg', costingStrategy('moving_weighted_avg')],
  ['fifo', costingStrategy('fifo')],
  ['fefo', costingStrategy('fefo')],
]);
export function resolveStrategies(pack: IndustryPackManifest['strategies']): IndustrialStrategies {
  const quote = quotes.get(pack.quoteCalculatorId);
  const compare = comparisons.get(pack.purchaseCompareId);
  const inventory = inventories.get(pack.inventoryPolicyId);
  const issueCost = costing.get(pack.defaultCostingMethod);
  if (!quote || !compare || !inventory || !issueCost) throw new RangeError('行业策略未注册');
  return { quote, compare, inventory: { ...inventory }, issueCost };
}
const quotes = new Map<string, IndustrialStrategies['quote']>([
  [
    'general.quote-calc',
    (input) => {
      if ('bom' in input) throw new RangeError('贸易商品应使用商品当前成本');
      return calculateQuote(input);
    },
  ],
  ['eyewear.quote-calc', calculateQuote],
]);
const comparisons = new Map([['general.purchase-compare', comparePurchase]]);
const inventories = new Map<string, IndustrialStrategies['inventory']>([
  ['general.basic-stock', { status: inventoryStatus }],
  ['eyewear.kitting-stock', { status: inventoryStatus, explode: explodeBom }],
]);
