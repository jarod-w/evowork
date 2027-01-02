import { validPurchases } from './schema.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { Decimal } from 'decimal.js';
import {
  defaults,
  finance,
  inventory,
  purchase,
  sales,
  strategies,
  industryPack,
  type Rules,
  type Goods,
  type Draft,
  type Formula,
  type Application,
} from '@evowork/industrial-runtime';
export const D = Decimal.clone({ precision: 60 });
export class Fault extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function check(ok: unknown, message = '当前账号无权执行此操作', status = 403): asserts ok {
  if (!ok) throw new Fault(status, message);
}
// 同单同料只按净缺口取一次整包。已下达的在途采购在源行取消后仍占量，
// 尚未下达的失效草稿不阻塞其他行。修订、提交及下达时排除本采购行。
export const purchaseNeeds = `
with due as (
  select coalesce(d.group_id::text,d.id) batch,p.item_id,sum(p.qty-p.fulfilled) outstanding
  from biz_documents p join biz_documents d on d.tenant_id=p.tenant_id and d.id=p.parent_id
  where p.tenant_id=$1 and p.kind='purchase' and p.id is distinct from $2::text
    and (p.status in ('ordered','partial_received') or
      (p.status in ('draft','pending_approval','approved') and exists (
        select from biz_stock_reservations a where a.tenant_id=d.tenant_id and a.order_id=d.id
        and a.item_id=p.item_id and not a.released and a.required_qty>a.consumed_qty+a.held_qty)))
  group by 1,2
), lines as (
  select r.requested,r.order_id,r.item_id,r.kind,r.held_qty,d.line_no,
    coalesce(d.group_id::text,d.id) batch,r.required_qty-r.held_qty-r.consumed_qty gap
  from biz_stock_reservations r join biz_documents d on d.tenant_id=r.tenant_id and d.id=r.order_id
  where r.tenant_id=$1 and not r.released
)
select l.*,coalesce(outstanding,0) outstanding,
  sum(gap) over same_item total,
  sum(case when requested then gap else 0 end) over same_item delegated,
  row_number() over(partition by batch,item_id order by (gap>0) desc,requested desc,line_no) priority
from lines l left join due using(batch,item_id)
window same_item as (partition by batch,item_id)`;
export function valid(ok: unknown, message = '请检查单据内容'): asserts ok {
  check(ok, message, 422);
}
export const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const text = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}]+$/u);
export const amount = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
export const percent = amount.refine((n) => new D(n).lte(100));
export const batches = z
  .array(z.string().regex(/^[1-9]\d{0,18}$/))
  .min(1)
  .max(500);
export const quantity = z.string().regex(/^\d{1,10}(\.\d{1,4})?$/);
export const qty = quantity.refine((n) => new D(n).gt(0));
export const version = z.number().int().positive();
export const ref = z.strictObject({ id: text, rowVersion: version });
export const draftSchema = z
  .strictObject({
    kind: z.enum(['quote', 'sale', 'purchase']),
    itemId: text,
    partner: text,
    qty,
    price: amount,
    taxPct: percent.nullable(),
    loss: percent.optional(),
    materialRef: amount.optional(),
    orderId: text.optional(),
  })
  .transform((d) => ({ ...d, ...(d.loss !== undefined ? { loss: d.loss } : {}) }) as Draft);
export type Auth = {
  tenantId: string;
  userId: string;
  industryCode: string;
  redlines?: {
    countLimit?: number;
    margin?: number;
    increase?: number;
    loss?: number;
    risk?: number;
  };
  authz_version?: number;
  businessHistoryKey?: string;
  companyStatus: string;
  licenseExpiresAt: string | null;
  memberStatus: string;
  roleCode: string;
  departmentId: string | null;
  departmentIds: string[];
  memberNames?: Record<string, string>;
  leadDepartmentIds?: string[];
  dataScope: string;
  grantedApps: { appId: string; level: string }[];
  can_view_cost: boolean;
  allow_cost_to_model: boolean;
  exportCost?: boolean;
  transfers?: { id: string; previous_id: string; next_id: string; department_id: string | null }[];
};
export type Context = {
  events: string[];
  period: string;
  db: PoolClient;
  a: Auth;
  source: 'agent' | 'ui';
  cost: boolean;
  readonly: boolean;
  rules: Rules;
  items: Goods[];
};
export type Content = {
  draft: Draft;
  rules: Rules;
  needsApproval: boolean;
  formula?: Formula;
  comparison?: ReturnType<typeof strategies.compare>;
  result?: ReturnType<typeof import('@evowork/industrial-runtime').preview>;
  requirements?: ReturnType<
    typeof import('@evowork/industrial-runtime').quoteBatch
  >['requirements'];
  basis?: ReturnType<typeof import('@evowork/industrial-runtime').quoteInput>;
  purchaseBasis?: Awaited<ReturnType<typeof compare>>;
  book?: string;
  batches?: string[];
  stockVersion?: number;
  countValue?: string | null;
  reductions?: Record<string, string>;
  reason?: string;
};
export type Document = {
  direct?: boolean;
  group_id?: string | null;
  line_no?: number | null;
  source: string;
  submitted_by?: string | null;
  id: string;
  owner_user_id?: string | null;
  origin_user_id: string;
  department_id: string | null;
  kind: 'quote' | 'purchase' | 'sale' | 'stocktake' | 'stock';
  status: string;
  content_digest: string;
  content_version: number;
  row_version: number;
  approval_digest: string | null;
  snapshot: Content;
  fulfilled: string;
  parent_id: string | null;
};
export function manager(c: Context) {
  return ['boss', 'admin'].includes(c.a.roleCode);
}
export function canApprove(c: Context, d: Document) {
  if (d.origin_user_id === c.a.userId || d.submitted_by === c.a.userId) return false;
  const app = appFor(d.kind);
  if (c.a.roleCode === 'boss') return has(c, app, true);
  if (c.a.roleCode === 'dept_lead')
    return (
      d.department_id !== null &&
      (c.a.leadDepartmentIds ?? []).includes(d.department_id) &&
      has(c, app, true)
    );
  if (c.a.roleCode === 'finance') return has(c, app) && has(c, finance, true);
  return false;
}
export function has(c: Context, app: string, write = false) {
  return c.a.grantedApps.some(
    (g) => g.appId === app && (g.level === 'operate' || (!write && g.level === 'view')),
  );
}
export const appFor = (kind: Document['kind']): Application =>
  kind === 'purchase' ? purchase : kind === 'stock' || kind === 'stocktake' ? inventory : sales;
export function visible(c: Context, d: Document) {
  return has(c, appFor(d.kind)) && inScope(c, d);
}
export function inScope(c: Context, d: Document) {
  return (
    (d.owner_user_id ?? d.origin_user_id) === c.a.userId ||
    c.a.dataScope === 'all' ||
    (d.department_id !== null && c.a.departmentIds.includes(d.department_id))
  );
}
export function approved(d: Document) {
  return d.approval_digest === d.content_digest;
}
export async function document(c: Context, id: string, rowVersion?: number) {
  const d = (
    await c.db.query<Document>(
      'select * from biz_documents where tenant_id=$1 and id=$2 for update',
      [c.a.tenantId, id],
    )
  ).rows[0];
  check(d, '未找到单据', 404);
  check(
    rowVersion === undefined || d.row_version === rowVersion,
    '单据已经更新，请刷新后重试',
    409,
  );
  return d;
}
export function item(c: Context, id: string, n?: string) {
  const v = c.items.find((m) => m.id === id);
  valid(v, '商品或物料不存在');
  if (n !== undefined) valid(new D(n).dp() <= v.qtyPrecision, '数量不符合物料精度');
  return v;
}
export function rulesFor(a: Auth): Rules {
  const r = a.redlines;
  return {
    industry: a.industryCode,
    version: a.authz_version ?? 0,
    countLimit: r?.countLimit ?? 0,
    floor: String(r?.margin ?? defaults.floor),
    warn: String(r?.increase ?? defaults.warn),
    loss: String(r?.loss ?? defaults.loss),
    risk: String(r?.risk ?? defaults.risk),
  };
}
export async function load(c: Context) {
  const t = [c.a.tenantId];
  c.items = (
    await c.db.query(
      `select i.*,v.on_hand_qty,v.reserved_qty,v.cost_fen,v.version,
 (select formula || jsonb_build_object('version',version) from biz_boms b where b.tenant_id=i.tenant_id and b.item_id=i.id and b.active) formula
 from biz_items i join biz_inventory v on v.tenant_id=i.tenant_id and v.item_id=i.id where i.tenant_id=$1 order by i.id`,
      t,
    )
  ).rows.map((r) => {
    const onHand = new D(r.on_hand_qty).toFixed(),
      reserved = new D(r.reserved_qty).toFixed(),
      safetyStock = new D(r.safety_stock).toFixed();
    return {
      id: r.id,
      itemCode: r.id,
      itemName: r.item_name,
      itemType: r.item_type,
      unit: r.unit,
      category: r.item_category,
      qtyPrecision: r.qty_precision,
      packSize: new D(r.pack_size).toFixed(),
      safetyStock,
      extAttrs: r.ext_attrs,
      version: r.version,
      onHand,
      reserved,
      ...industryPack(c.a.industryCode).engines.inventory.status({ onHand, reserved, safetyStock }),
      hasBom: !!r.formula,
      ...(r.formula ? { formula: r.formula } : {}),
      ...(new D(onHand).gt(0)
        ? { inventoryCost: new D(r.cost_fen).div(100).div(onHand).toFixed(6) }
        : {}),
      ...(r.std_cost != null ? { standardCost: r.std_cost } : {}),
      ...(r.last_buy_price != null ? { lastBuyPrice: r.last_buy_price } : {}),
    };
  });
}
export async function compare(c: Context, d: Draft) {
  const last = (
    await c.db.query(
      `select d.unit_price price,d.tax_pct "taxPct",d.partner ${validPurchases} and d.item_id=$2 order by (d.partner=$3) desc,s.created_at desc,s.id desc limit 1`,
      [c.a.tenantId, d.itemId, d.partner],
    )
  ).rows[0];
  return {
    offer: { price: d.price, taxPct: d.taxPct },
    warningPct: c.rules.warn,
    ...(last?.partner === d.partner ? { sameSupplier: last } : last ? { recent: last } : {}),
  };
}
export function receivable(d: Draft, units: string) {
  const gross = new D(d.price).mul(units).mul(100);
  return {
    gross: gross.toFixed(0),
    net: gross
      .mul(100)
      .div(new D(d.taxPct ?? 0).add(100))
      .toFixed(0),
  };
}
