import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import {
  industryPack,
  grantedIndustrySkills,
  trade,
  eyewear,
  imports,
  defaults,
  preview,
  type Goods,
} from '../src/index.js';
it('A7 开户行业同时决定词典、扩展列、单位、报价和技能', () => {
  const shop = industryPack(trade.id),
    factory = industryPack(eyewear.id);
  const columns = (p: typeof shop) => p.entityExtensions.item!.map((r) => r.key);
  const sheet = [
    ['编码', '名称', '类型', '品牌', '条码', '框型'],
    ['A', '商品甲', '商品', '品牌甲', '0007', '圆'],
  ];
  expect(imports(sheet, 'items', columns(shop), shop.glossary.defaultUnit)).toMatchObject({
    items: [{ unit: '件', type: 'sku', attrs: { 品牌: '品牌甲', 条码: '0007' } }],
  });
  expect(imports(sheet, 'items', columns(factory), factory.glossary.defaultUnit)).toMatchObject({
    items: [{ unit: '副', attrs: { 框型: '圆' } }],
  });
  expect(shop.skillIds).toContain('psi-trade-quote');
  expect(shop.skillIds).not.toContain('psi-sales-quote');
  expect(factory.skillIds).toContain('psi-sales-quote');
  expect(shop.engines.inventory.explode).toBeUndefined();
  expect(factory.engines.inventory.explode).toBeTypeOf('function');
  expect(shop.glossary.itemLabel).toBe('商品');
  expect(factory.glossary.itemLabel).toBe('款号');
  const item: Goods = {
    id: 'A',
    itemCode: 'A',
    itemType: 'sku',
    itemName: '商品甲',
    unit: '件',
    category: '商品',
    packSize: '1',
    safetyStock: '0',
    qtyPrecision: 0,
    onHand: '15',
    reserved: '0',
    available: '15',
    belowSafety: false,
    version: 1,
    hasBom: false,
    standardCost: '10',
  };
  const r = preview(
    [item],
    { ...defaults, industry: trade.id, loss: '50', risk: '50' },
    { kind: 'quote', price: '22.60', taxPct: '13', qty: '12', itemId: 'A', partner: '甲' },
  );
  expect(r).toMatchObject({
    netSales: '240.00',
    difference: '120.00',
    totalCost: '120.00',
    rows: [],
  });
  expect(() => industryPack('unknown')).toThrow();
});

it('桌面开户和撤权共用当前行业和授权列表，个人空间不装工业技能', () => {
  const grantedApps = [{ appId: 'psi.sales-quote' }];
  expect(grantedIndustrySkills()).toEqual([]);
  expect(grantedIndustrySkills({ industryCode: trade.id, grantedApps })).toEqual([
    'psi-trade-quote',
  ]);
  expect(grantedIndustrySkills({ industryCode: eyewear.id, grantedApps })).toEqual([
    'psi-sales-quote',
  ]);
  expect(grantedIndustrySkills({ industryCode: trade.id, grantedApps: [] })).toEqual([]);
});

it('行业包登记的 4 个进销存角色包 TOML 全部存在且含展示元数据', () => {
  expect(eyewear.agentRoleIds).toEqual([
    'psi-sales-quote',
    'psi-inventory',
    'psi-purchase',
    'psi-finance',
  ]);
  expect(trade.agentRoleIds).toEqual(eyewear.agentRoleIds);
  for (const id of eyewear.agentRoleIds) {
    const file = resolve(import.meta.dirname, '../../../plugins/agents', id + '.toml');
    expect(existsSync(file), file).toBe(true);
    const raw = readFileSync(file, 'utf8');
    expect(raw).toContain(`name = "${id}"`);
    expect(raw).toContain('[interface]');
  }
});
