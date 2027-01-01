import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { inventory, industryPack, type Formula } from '@evowork/industrial-runtime';
import {
  D,
  has,
  amount,
  check,
  item,
  load,
  manager,
  percent,
  qty,
  quantity,
  text,
  valid,
  type Context,
} from './domain.js';
import { move, stockDoc } from './stock.js';
const row = z.strictObject({
  itemId: text,
  name: text,
  type: z.enum(['sku', 'material']),
  unit: text,
  category: text.default('*'),
  precision: z.number().int().min(0).max(4).default(0),
  pack: qty.default('1'),
  safety: quantity.default('0'),
  cost: amount.optional(),
  opening: quantity.default('0'),
  attrs: z.record(text, text).optional(),
});
const bom = z.strictObject({
  itemId: text,
  baseQty: qty,
  inhouse: amount,
  outside: amount,
  lines: z
    .array(
      z.strictObject({
        itemId: text,
        qtyPerBase: amount.refine((s) => new D(s).gt(0)),
        lossPct: percent.optional(),
      }),
    )
    .min(1)
    .max(250),
});
const opening = z.strictObject({
  kind: z.enum(['ar', 'ap']),
  partner: text,
  party: z.enum(['customer', 'supplier', 'subcontractor']).optional(),
  sourceNo: text.optional(),
  fen: z.string().regex(/^[1-9]\d{0,17}$/),
});
type Opening = z.infer<typeof opening>;
function partyOf(r: Opening) {
  return r.party ?? (r.kind === 'ar' ? 'customer' : 'supplier');
}

// 企业写事务已串行化。按原始导入行校验，历史三列文件也参与查重，不受文件名和行序影响。
async function postOpening(c: Context, balances: Opening[]) {
  check(has(c, 'psi.finance', true) && c.a.dataScope === 'all');
  const previous = await c.db.query<{ balances: Opening[] }>(
    "select details->'balances' balances from biz_stock_docs where tenant_id=$1 and kind='opening_balance'",
    [c.a.tenantId],
  );
  const refs = new Set<string>(),
    amounts = new Set<string>(),
    anonymous = new Set<string>();
  function register(r: Opening, importing: boolean) {
    const party = partyOf(r);
    const base = [party, r.partner.trim()];
    const amountKey = JSON.stringify([...base, r.fen]);
    const refKey = JSON.stringify([...base, r.sourceNo]);
    if (importing) {
      valid(
        (r.kind === 'ar') === (party === 'customer'),
        '期初应收须选择客户，应付须选择供应商或加工商',
      );
      check(
        r.sourceNo ? !refs.has(refKey) && !anonymous.has(amountKey) : !amounts.has(amountKey),
        '期初往来重复，请核对往来单位、金额及来源单号。等额原单请分别填写不同来源单号。',
        409,
      );
    }
    amounts.add(amountKey);
    if (r.sourceNo) refs.add(refKey);
    else anonymous.add(amountKey);
  }
  for (const batch of previous.rows) for (const r of batch.balances) register(r, false);
  for (const r of balances) register(r, true);
  await stockDoc(c, 'opening_balance', null, { balances });
  for (const r of balances) {
    const party = partyOf(r);
    await c.db.query('insert into biz_partners(kind,name) values($1,$2) on conflict do nothing', [
      party,
      r.partner,
    ]);
    await c.db.query(
      `insert into biz_${r.kind}(id,partner,kind,amount_fen,net_fen) values($1,$2,$3,$4,$4)`,
      [
        randomUUID(),
        r.partner,
        party === 'subcontractor' ? 'opening_subcontract' : 'opening',
        r.fen,
      ],
    );
  }
}
export async function master(c: Context, input: unknown) {
  check(c.cost && has(c, inventory, true) && manager(c));
  const p = z
    .strictObject({
      items: z.array(row).max(1000).default([]),
      boms: z.array(bom).max(500).default([]),
      balances: z.array(opening).max(1000).default([]),
    })
    .parse(input);
  valid(p.items.length + p.boms.length + p.balances.length > 0, '请选择非空数据表');
  const pack = industryPack(c.a.industryCode);
  valid(!p.boms.length || pack.engines.inventory.explode, '本行业不支持组装');
  for (const r of p.items) {
    valid(
      [r.pack, r.opening, r.safety].every((n) => new D(n).dp() <= r.precision),
      '数量不符合设置的精度',
    );
    valid(
      Object.keys(r.attrs ?? {}).every((k) => pack.entityExtensions.item?.some((e) => e.key === k)),
    );
    await c.db.query(
      `insert into biz_items(id,item_type,item_name,unit,item_category,qty_precision,pack_size,safety_stock,std_cost,ext_attrs) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        r.itemId,
        r.type,
        r.name,
        r.unit,
        r.category,
        r.precision,
        r.pack,
        r.safety,
        r.cost,
        r.attrs ?? {},
      ],
    );
    await c.db.query('insert into biz_inventory(item_id) values($1)', [r.itemId]);
  }
  if (p.items.length) await load(c);
  for (const r of p.items)
    if (new D(r.opening).gt(0)) {
      valid(r.cost !== undefined, '期初库存需要不含税成本');
      const stock = await stockDoc(c, 'opening', null, { itemId: r.itemId });
      await move(
        c,
        stock,
        r.itemId,
        'opening',
        new D(r.opening),
        new D(r.opening).mul(r.cost).mul(100).toFixed(0),
      );
    }
  for (const r of p.boms) {
    valid(
      item(c, r.itemId).itemType === 'sku' &&
        r.lines.every((l) => item(c, l.itemId).itemType === 'material'),
      '仅支持成品到物料的单层 BOM',
    );
    const formula: Formula = {
      baseQty: r.baseQty,
      lines: r.lines.map((l) => ({
        itemId: l.itemId,
        qtyPerBase: l.qtyPerBase,
        ...(l.lossPct !== undefined ? { lossPct: l.lossPct } : {}),
      })),
      inhouse: r.inhouse,
      outside: r.outside,
    };
    await c.db.query(
      'insert into biz_boms(item_id,version,formula,active) select $2,coalesce(max(version),0)+1,$3,count(*)=0 from biz_boms where tenant_id=$1 and item_id=$2',
      [c.a.tenantId, r.itemId, formula],
    );
  }
  if (p.balances.length) await postOpening(c, p.balances);
  return {};
}
export async function activateBom(c: Context, input: unknown) {
  check(c.cost && has(c, inventory, true) && manager(c));
  const p = z
    .strictObject({
      itemId: text,
      version: z.number().int().positive(),
      current: z.number().int().positive().nullable(),
      active: z.boolean(),
    })
    .parse(input);
  const current = item(c, p.itemId).formula?.version ?? null;
  check(
    current === p.current && (p.active || current === p.version),
    '生效版本已经变化，请刷新',
    409,
  );
  const args = [c.a.tenantId, p.itemId];
  await c.db.query(
    'update biz_boms set active=false where tenant_id=$1 and item_id=$2 and active',
    args,
  );
  if (p.active)
    valid(
      (
        await c.db.query(
          'update biz_boms set active=true where tenant_id=$1 and item_id=$2 and version=$3',
          [...args, p.version],
        )
      ).rowCount,
      '找不到指定版本',
    );
  return {};
}
