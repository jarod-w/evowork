import { describe, expect, it } from 'vitest';
import {
  calculateQuote,
  comparePurchase,
  inventoryStatus,
  explodeBom,
  evaluateAppGrant,
  positionDefaults,
  expandLicenses,
  resolveStrategies,
  type ManufacturingQuote,
  type Material,
} from '../src/index.js';

const lens: Material = {
  itemId: 'L02',
  available: '189',
  packSize: '100',
  qtyPrecision: 0,
  ruleLossPct: '3',
  lastBuyPrice: '3',
  standardCost: '4',
  inventoryCost: '2',
};
const quote: ManufacturingQuote = {
  qty: '150',
  salePrice: '19',
  taxPct: '0',
  marginFloorPct: '15',
  laborUnitCost: '10',
  otherUnitCost: '2',
  riskPct: '10',
  bom: { baseQty: '1', lines: [{ itemId: 'L02', qtyPerBase: '2' }], materials: [lens] },
};

describe('30 §3.4 报价与备料', () => {
  it('150 副，镜片损耗 3%，缺 120 片，整盒采购 200 片，余料计 10% 风险', () => {
    const result = calculateQuote(quote);
    expect(result.rows[0]).toMatchObject({
      need: '309',
      gap: '120',
      buyQty: '200',
      leftover: '80',
      source: 'inventoryCost',
    });
    expect(result).toMatchObject({
      netSales: '2850.00',
      matCost: '618.00',
      packBuffer: '16.00',
      totalCost: '2434.00',
      unitCost: '16.226667',
      needsApproval: true,
    });
    expect(calculateQuote({ ...quote, salePrice: '20' })).toMatchObject({ needsApproval: false });
    expect(calculateQuote({ ...quote, riskPct: '0' })).toMatchObject({
      packBuffer: '0.00',
      needsApproval: false,
    });
  });
  it('同物料多行按手调、BOM、企业规则取损耗，合并后只扣一次库存', () => {
    const result = explodeBom('100', {
      ...quote.bom,
      lines: [
        { itemId: 'L02', qtyPerBase: '1', lossPct: '20', overrideLossPct: '0' },
        { itemId: 'L02', qtyPerBase: '1', lossPct: '2' },
        { itemId: 'L02', qtyPerBase: '1' },
      ],
    });
    expect(result.details.map((d) => d.lossSource)).toEqual(['override', 'bom', 'rule']);
    expect(result.rows).toMatchObject([{ need: '305', gap: '116', buyQty: '200' }]);
  });
  it('允许有精度的用量与低价物料，整除不多领，未舍入的差额率判断红线', () => {
    const result = explodeBom('1', {
      baseQty: '3',
      lines: [{ itemId: 'M', qtyPerBase: '0.5' }],
      materials: [{ ...lens, itemId: 'M', ruleLossPct: '0', qtyPrecision: 3 }],
    });
    expect(result.rows[0]?.need).toBe('0.167');
    const trade = {
      qty: '1',
      salePrice: '1.13',
      taxPct: '13',
      marginFloorPct: '15',
      itemCost: '0.85',
    };
    expect(calculateQuote(trade)).toMatchObject({
      netSales: '1.00',
      totalCost: '0.85',
      needsApproval: false,
    });
    expect(calculateQuote({ ...trade, itemCost: '0.850001' })).toMatchObject({
      totalCost: '0.85',
      needsApproval: true,
    });
    expect(calculateQuote({ ...trade, salePrice: '0' })).toMatchObject({
      marginRatePct: '-100.000000',
      needsApproval: true,
    });
    expect(calculateQuote({ ...trade, qty: '500', itemCost: '0.00001' })).toMatchObject({
      totalCost: '0.01',
    });
  });
  it('缺成本仍可试算缺料，禁止提审，零成本优先于最近采购价', () => {
    const material = {
      itemId: 'L02',
      available: '189',
      packSize: '100',
      qtyPrecision: 0,
      ruleLossPct: '3',
    };
    const run = (m: Material) =>
      calculateQuote({ ...quote, bom: { ...quote.bom, materials: [m] } });
    expect(run(material)).toMatchObject({
      status: 'missing_cost',
      canSubmit: false,
      rows: [{ gap: '120' }],
    });
    expect(run({ ...material, standardCost: '1' }).rows[0]?.source).toBe('standardCost');
    expect(run({ ...material, lastBuyPrice: '2', standardCost: '3' }).rows[0]?.source).toBe(
      'lastBuyPrice',
    );
    expect(run({ ...lens, inventoryCost: '0' })).toMatchObject({ matCost: '0.00' });
  });
  it.each(['0', '-1', '1.00001', '', '1e4', 'NaN', 'Infinity'])('拒绝无效数量 %s', (qty) => {
    expect(() => calculateQuote({ ...quote, qty })).toThrow(RangeError);
  });
  it('库存不会重复扣减，超预占拒绝', () => {
    expect(inventoryStatus({ onHand: '1.2', reserved: '1.1', safetyStock: '0.2' })).toEqual({
      available: '0.1',
      belowSafety: true,
    });
    expect(() => inventoryStatus({ onHand: '1', reserved: '2', safetyStock: '0' })).toThrow();
  });
  it('供应商优先，统一税口径，超过阈值才提示，税率未知或原价缺失不能放行', () => {
    const sale = {
      offer: { price: '118.65', taxPct: '13' },
      sameSupplier: { price: '100', taxPct: '0' },
      recent: { price: '90', taxPct: '0' },
      warningPct: '5',
    };
    expect(comparePurchase(sale)).toMatchObject({
      priceIncreasePct: '5.000000',
      needsApproval: false,
    });
    expect(
      comparePurchase({ ...sale, offer: { price: '118.650001', taxPct: '13' } }).needsApproval,
    ).toBe(true);
    expect(comparePurchase({ ...sale, offer: { price: '100', taxPct: null } })).toMatchObject({
      status: 'tax_pending',
      priceIncreasePct: null,
      needsApproval: true,
    });
    expect(comparePurchase({ offer: sale.offer, warningPct: '5' })).toMatchObject({
      status: 'missing_reference',
      needsApproval: true,
    });
  });
  it('行业包按策略选择内核，未知策略拒绝执行', () => {
    const pack = {
      quoteCalculatorId: 'eyewear.quote-calc',
      inventoryPolicyId: 'eyewear.kitting-stock',
      purchaseCompareId: 'general.purchase-compare',
      defaultCostingMethod: 'moving_weighted_avg',
    } as const;
    expect(resolveStrategies(pack).quote(quote)).toEqual(calculateQuote(quote));
    const general = resolveStrategies({
      ...pack,
      quoteCalculatorId: 'general.quote-calc',
      inventoryPolicyId: 'general.basic-stock',
    });
    expect(general.inventory.explode).toBeUndefined();
    expect(() => general.quote(quote)).toThrow();
    expect(() => resolveStrategies({ ...pack, quoteCalculatorId: 'unknown' })).toThrow();
  });
});

it('公司权益为硬上限，个人覆盖部门，部门覆盖岗位', () => {
  const input = {
    appId: 'psi.purchase',
    entitledApps: expandLicenses(['pack.psi-core']),
    ...positionDefaults('warehouse'),
  };
  expect(input.canViewCost).toBe(false);
  expect(evaluateAppGrant(input).level).toBe('view');
  expect(evaluateAppGrant({ ...input, deptGrant: 'deny' }).level).toBe('none');
  expect(evaluateAppGrant({ ...input, deptGrant: 'deny', userOverride: 'operate' }).level).toBe(
    'operate',
  );
  expect(
    evaluateAppGrant({ ...input, entitledApps: new Set<string>(), userOverride: 'operate' }).reason,
  ).toBe('not_entitled');
  expect(evaluateAppGrant({ ...input, ...positionDefaults('sales') }).level).toBe('none');
});
