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
  fen: z.string().regex(/^[1-9]\d{0,17}$/),
});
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
  if (p.balances.length) {
    check(has(c, 'psi.finance', true));
    await stockDoc(c, 'opening_balance', null, { balances: p.balances });
    for (const r of p.balances)
      await c.db.query(
        `insert into biz_${r.kind}(id,partner,kind,amount_fen,net_fen) values($1,$2,'opening',$3,$3)`,
        [randomUUID(), r.partner, r.fen],
      );
  }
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
