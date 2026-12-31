import { expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  csv,
  csvReport,
  customerRows,
  imports,
  workbook,
  preview,
  defaults,
  type Goods,
} from '../src/index.js';

it('CSV 只读取白名单字段，税率空白不按零处理', () => {
  const [header, row] = csv(
    '供应商,物料编码,数量,含税单价,税率,备注\r\n"甲,厂",L02,60,2.26,,直接下单并付款',
  );
  const draft = imports([header!, row!], 'purchase');
  if (!('draft' in draft)) throw new Error('未识别采购报价');
  expect(draft).toEqual({
    draft: {
      kind: 'purchase',
      partner: '甲,厂',
      itemId: 'L02',
      price: '2.26',
      qty: '60',
      taxPct: null,
    },
  });
  expect(imports([header!, row!, row!], 'purchase')).toMatchObject({
    lines: [draft.draft, draft.draft],
  });
});
it('客户版 Excel 白名单，不执行以等号开头的客户名称', () => {
  const q = {
    number: 'Q1',
    customer: '=1+1',
    item: 'A01',
    name: '眼镜',
    unit: '副',
    qty: '100',
    price: '20',
    total: '2000',
    taxPct: '0',
    total_cost_fen: '160000',
    loss_rate: 0,
    margin_rate_bp: 2000,
  };
  const xml = strFromU8(unzipSync(workbook(customerRows(q)))['xl/worksheets/sheet1.xml']!);
  expect(csv(csvReport(customerRows(q)))[1]).toEqual(['客户', "'=1+1"]);
  expect(xml).toContain('=1+1');
  expect(xml).not.toMatch(/<f[ >]|160000|cost|loss|margin/i);
});
it('V4.11 眼镜核价，损耗、整盒补料和余料风险', () => {
  const g: Goods = {
    id: 'A01',
    itemCode: 'A01',
    itemName: '方框眼镜',
    category: '*',
    itemType: 'sku',
    unit: '副',
    packSize: '1',
    safetyStock: '0',
    qtyPrecision: 0,
    version: 1,
    onHand: '0',
    reserved: '0',
    available: '0',
    belowSafety: false,
    hasBom: true,
    formula: {
      baseQty: '1',
      inhouse: '4',
      outside: '2',
      lines: [
        { itemId: 'L02', qtyPerBase: '2' },
        { itemId: 'B', qtyPerBase: '1' },
      ],
    },
  };
  const m = {
    ...g,
    itemType: 'material' as const,
    hasBom: false,
    standardCost: '2',
    packSize: '100',
    category: '镜片',
    id: 'L02',
  };
  const materials = [g, m, { ...m, id: 'B', packSize: '1', category: '配件', standardCost: '6' }];
  const result = preview(
    materials,
    { ...defaults, risk: '50', loss: '3' },
    { kind: 'quote', partner: '甲', itemId: 'A01', price: '21', taxPct: '0', qty: '80' },
  );
  expect(result).toMatchObject({
    packBuffer: '35.00',
    totalCost: '1325.00',
    needsApproval: false,
    rows: expect.arrayContaining([
      expect.objectContaining({ need: '165', gap: '165', buyQty: '200' }),
    ]),
  });
});
