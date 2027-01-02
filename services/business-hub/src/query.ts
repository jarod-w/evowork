import { validPurchases } from './schema.js';
import { reminders } from './management.js';
import { z } from 'zod';
import {
  inventory,
  purchase,
  sales,
  type Snapshot,
  type RecordView,
  type Goods,
} from '@evowork/industrial-runtime';
import {
  D,
  appFor,
  canApprove,
  check,
  has,
  manager,
  item,
  visible,
  inScope,
  purchaseNeeds,
  text,
  type Context,
  type Document,
} from './domain.js';
const docQuery = `select d.*,exists(select from biz_approvals v where v.tenant_id=d.tenant_id and v.doc_id=d.id and v.content_version=d.content_version and v.self_decided) as direct,(select a.actor from biz_approvals a where a.tenant_id=d.tenant_id and a.doc_id=d.id and a.content_version=d.content_version and a.decision='submitted' limit 1) submitted_by from biz_documents d where d.tenant_id=$1 order by d.created_at desc`;
export async function queue(c: Context) {
  const records = (await c.db.query<Document>(docQuery, [c.a.tenantId])).rows;
  const result: NonNullable<import('@evowork/industrial-runtime').Reply['queue']> = [];
  const approvals = new Set<string>();
  for (const d of records) {
    if (!inScope(c, d)) continue;
    const app = appFor(d.kind),
      fields = { id: d.id, itemId: d.snapshot.draft.itemId };
    if (d.status === 'pending_approval' && canApprove(c, d)) {
      const group = d.group_id ?? d.id;
      if (!approvals.has(group)) result.push({ ...fields, app, action: '待我审批' });
      approvals.add(group);
    } else if (
      has(c, inventory, true) &&
      ['confirmed', 'partial_shipped', 'ordered', 'partial_received'].includes(d.status)
    )
      result.push({
        ...fields,
        app: inventory,
        action: d.kind === 'purchase' ? '待收货' : '待备料发货',
      });
    else if (
      visible(c, d) &&
      (d.owner_user_id ?? d.origin_user_id) === c.a.userId &&
      ['approved', 'rejected'].includes(d.status)
    )
      result.push({ ...fields, app, action: d.status === 'approved' ? '审批通过' : '待修改' });
  }
  return { queue: [...result, ...(await reminders(c))] };
}
export async function snapshot(
  c: Context,
  input: unknown,
  matches?: (d: Document) => boolean,
): Promise<Snapshot> {
  const { app, beforeMovement } = z
    .strictObject({
      app: z.enum([sales, inventory, purchase]),
      beforeMovement: z
        .string()
        .regex(/^[1-9]\d{0,18}$/)
        .refine((n) => n.length < 19 || n <= '9223372036854775807')
        .optional(),
    })
    .parse(input);
  check(has(c, app));
  const t = [c.a.tenantId],
    stock = app === inventory;
  const docs: RecordView[] = [];
  const holds = (await c.db.query(purchaseNeeds, [c.a.tenantId, null])).rows;
  function toBuy(h: (typeof holds)[number], delegated = false) {
    if (h.priority !== '1') return '0';
    const pack = new D(item(c, h.item_id).packSize);
    const gap = new D(delegated ? h.delegated : h.total);
    return D.max(0, gap.minus(h.outstanding)).div(pack).ceil().mul(pack).toFixed();
  }
  const records = (await c.db.query<Document>(docQuery, t)).rows;
  const scoped = new Map(records.filter((d) => inScope(c, d)).map((d) => [d.id, d]));
  for (const d of records) {
    const relevant = appFor(d.kind) === app;
    const { draft: s, result, comparison, formula } = d.snapshot;
    const picking =
      stock &&
      ((d.kind === 'sale' && ['confirmed', 'partial_shipped'].includes(d.status)) ||
        (d.kind === 'purchase' && ['ordered', 'partial_received'].includes(d.status)));
    if (!relevant && !picking) continue;
    // 仓库执行队列不带客户、采购价、销售价或报价快照。
    if (picking ? !inScope(c, d) : !visible(c, d)) continue;
    if (matches && !matches(d)) continue;
    const shortages = holds
      .filter((h) => h.order_id === d.id)
      .map((h) => {
        const gap = new D(h.gap);
        return {
          requested: Boolean(h.requested),
          itemId: String(h.item_id),
          gap: gap.toFixed(),
          held: new D(h.held_qty).toFixed(),
          buyQty: toBuy(h),
          ...(h.priority !== '1' && new D(h.total).gt(h.outstanding) ? { merged: true } : {}),
        };
      });
    docs.push({
      id: d.id,
      kind: d.kind,
      source: d.source,
      ...(d.group_id ? { groupId: d.group_id, lineNo: d.line_no! } : {}),
      delegatedByBoss: c.a.roleCode === 'boss' && d.origin_user_id !== c.a.userId,
      canDirect: c.a.roleCode === 'boss' && d.origin_user_id === c.a.userId,
      ...(d.direct ? { direct: true } : {}),
      ...(d.kind === 'stocktake'
        ? {
            countBook: d.snapshot.book!,
            ...(c.cost && d.snapshot.countValue != null
              ? { countValue: d.snapshot.countValue }
              : {}),
            reductions: Object.fromEntries(
              Object.entries(d.snapshot.reductions ?? {}).filter(([id]) => scoped.has(id)),
            ),
            reason: d.snapshot.reason ?? '',
          }
        : {}),
      status: d.status,
      rowVersion: d.row_version,
      contentVersion: d.content_version,
      qty: s.qty,
      itemId: s.itemId,
      partner: picking ? '' : s.partner,
      taxPct: picking ? null : s.taxPct,
      fulfilled: new D(d.fulfilled).toFixed(),
      remaining: new D(s.qty).sub(d.fulfilled).toFixed(),
      shortages,
      canAssemble: !!formula && d.kind === 'sale',
      canReview: !picking && d.status === 'pending_approval' && canApprove(c, d),
      needsApproval: d.snapshot.needsApproval,
      ...(!picking && s.orderId ? { orderId: s.orderId } : {}),
      ...(!picking && c.cost
        ? {
            price: s.price,
            ...(result ? { result } : {}),
            ...(d.snapshot.requirements ? { requirements: d.snapshot.requirements } : {}),
            ...(comparison ? { comparison } : {}),
            ...(s.materialRef !== undefined ? { materialRef: s.materialRef } : {}),
            ...(s.loss !== undefined ? { loss: s.loss } : {}),
          }
        : {}),
    });
  }
  const items = c.items.map((g): Goods => {
    const {
      id,
      itemName,
      itemCode,
      itemType,
      unit,
      packSize,
      qtyPrecision,
      safetyStock,
      onHand,
      reserved,
      available,
      belowSafety,
      hasBom,
      category,
      version,
    } = g;
    return c.cost
      ? g
      : {
          id,
          itemName,
          itemCode,
          itemType,
          unit,
          packSize,
          qtyPrecision,
          safetyStock,
          onHand,
          reserved,
          available,
          belowSafety,
          hasBom,
          category,
          version,
          ...(g.extAttrs ? { extAttrs: g.extAttrs } : {}),
        };
  });
  const movements = stock
    ? (
        await c.db.query(
          `select l.id::text cursor,l.item_id "itemId",l.qty,l.move_type kind,to_char(s.created_at at time zone 'UTC','YYYY-MM-DD') "date",coalesce(s.doc_id,'') "orderId" from biz_inventory_ledger l join biz_stock_docs s on s.tenant_id=l.tenant_id and s.id=l.stock_id where l.tenant_id=$1 and ($2::bigint is null or l.id<$2) order by l.id desc limit 201`,
          [...t, beforeMovement ?? null],
        )
      ).rows
    : [];
  return {
    items,
    ...(stock && manager(c) && c.cost && has(c, inventory, true)
      ? {
          bomVersions: (
            await c.db.query(
              'select item_id "itemId",version,active,formula from biz_boms where tenant_id=$1 order by item_id,version desc',
              t,
            )
          ).rows,
        }
      : {}),
    ...(stock && has(c, inventory, true)
      ? {
          batches: (
            await c.db.query(
              `select l.id,l.item_id item,l.remaining_qty qty,l.stock_id stock,case when $3 then s.doc_id end order_id,to_char(l.in_time at time zone 'UTC','YYYY-MM-DD') as "day"
    from biz_inventory_cost_layers l join biz_items i on i.tenant_id=l.tenant_id and i.id=l.item_id
    left join biz_stock_docs s on s.tenant_id=l.tenant_id and s.id=l.stock_id
    where l.tenant_id=$1 and l.remaining_qty>0 and (select p.costing_method from biz_costing_policies p where p.tenant_id=l.tenant_id and p.fiscal_year=$2 and p.item_category in ('',i.item_category) order by p.item_category desc limit 1)='specific_id' order by l.in_time,l.id`,
              [...t, c.period.slice(0, 4), c.a.dataScope === 'all'],
            )
          ).rows,
        }
      : {}),
    // 授权采购员只接收明确交办的编码与缺口，不随交办扩大销售单的可见范围。
    demand:
      app === purchase && has(c, purchase, true)
        ? holds
            .filter((h) => h.requested && new D(h.gap).gt(0))
            .flatMap((h) => {
              const buyQty = toBuy(h, true);
              return buyQty === '0'
                ? []
                : [{ itemId: String(h.item_id), orderId: String(h.order_id), buyQty }];
            })
        : [],
    docs,
    ...(stock && has(c, inventory, true)
      ? {
          holds: holds
            .filter((h) => new D(h.held_qty).gt(0) && scoped.has(h.order_id))
            .map((h) => {
              const row = scoped.get(h.order_id);
              return {
                item: h.item_id,
                order: h.order_id,
                qty: h.held_qty,
                ...(row?.group_id ? { groupId: row.group_id, lineNo: row.line_no! } : {}),
              };
            }),
        }
      : {}),
    rules: c.rules,
    readonly: c.readonly,
    cost: c.cost,
    manager: manager(c),
    grants: c.readonly
      ? []
      : c.a.grantedApps.filter((g) => g.level === 'operate').map((g) => g.appId),
    movements: movements.slice(0, 200).map(({ cursor: _cursor, ...row }) => row),
    ...(movements.length > 200 ? { movementCursor: movements[199].cursor } : {}),
  };
}
const agentQuery = z.strictObject({
  app: z.enum([sales, inventory, purchase]).optional(),
  itemId: text.optional(),
});
const documentQuery = agentQuery.extend({
  scope: z
    .enum(['self', 'member', 'others', 'department', 'company', 'visible'])
    .default('visible'),
  memberName: text.optional(),
});

// 先确定查询对象。拒绝时仅给模型提示，不能用本人可见列表代替目标成员。
function selectOwner(
  { a }: Context,
  { scope, memberName }: z.infer<typeof documentQuery>,
): { matches?: (d: Document) => boolean } | { code: string; message: string } {
  const owner = (d: Document) => d.owner_user_id ?? d.origin_user_id;
  if (!memberName && scope === 'self') return { matches: (d) => owner(d) === a.userId };
  if (!memberName && scope === 'visible') return {};
  if (a.dataScope === 'self')
    return {
      code: 'SCOPE_DENIED',
      message: '当前仅可查看本人负责的数据，无权查询其他业务员的数据。',
    };
  const denied = {
    code: 'SCOPE_DENIED',
    message: '无权查询该范围的数据或未找到指定成员，请核对姓名和数据权限。',
  };
  if (memberName || scope === 'member') {
    if (!memberName) return { code: 'MEMBER_REQUIRED', message: '请提供要查询的业务员姓名。' };
    const ids = Object.entries(a.memberNames ?? {}).filter(([, name]) => name === memberName);
    if (ids.length > 1)
      return {
        code: 'AMBIGUOUS_MEMBER',
        message: '有多位同名成员，无法确定单据归属，请联系管理员核对。',
      };
    const id = ids[0]?.[0];
    if (!id || id === a.userId) return denied;
    return { matches: (d) => owner(d) === id };
  }
  if (scope === 'others') return { matches: (d) => owner(d) !== a.userId };
  if (scope === 'department' && a.departmentId && a.departmentIds.includes(a.departmentId))
    return { matches: (d) => d.department_id === a.departmentId };
  if (scope === 'company' && a.dataScope === 'all') return {};
  return denied;
}
export async function queryAgent(c: Context, op: string, input: unknown) {
  const target =
    op === 'query_partner' || op === 'query_documents' ? documentQuery.parse(input) : undefined;
  const q = target ?? agentQuery.parse(input);
  const app =
    op === 'query_inventory' ? inventory : op === 'query_price_history' ? purchase : q.app;
  check(app && has(c, app));
  const selection = target ? selectOwner(c, target) : {};
  if ('code' in selection) return selection;
  const data = await snapshot(c, { app }, selection.matches);
  const sendCost = c.cost && c.a.allow_cost_to_model;
  if (op === 'query_inventory')
    return data.items
      .filter((i) => !q.itemId || q.itemId === i.id)
      .map((i) => ({
        itemId: i.id,
        name: i.itemName,
        attrs: i.extAttrs,
        available: i.available,
        reserved: i.reserved,
        onHand: i.onHand,
        unit: i.unit,
        belowSafety: i.belowSafety,
        ...(sendCost ? { inventoryCost: i.inventoryCost } : {}),
      }));
  const docs = data.docs.filter((d) => !q.itemId || d.itemId === q.itemId);
  if (op === 'query_partner') {
    const names = new Set(docs.map((d) => d.partner).filter(Boolean));
    // 期初无部门、经办人及商品归属。仅全公司数据范围可补充对应方向的名称。
    if (
      !selection.matches &&
      !q.itemId &&
      c.a.dataScope === 'all' &&
      (app === sales || app === purchase)
    ) {
      const table = app === sales ? 'biz_ar' : 'biz_ap';
      const opening = await c.db.query<{ partner: string }>(
        `select distinct partner from ${table} where tenant_id=$1 and kind in ('opening','opening_subcontract') order by partner`,
        [c.a.tenantId],
      );
      for (const r of opening.rows) names.add(r.partner);
    }
    return [...names];
  }
  if (op === 'query_price_history') {
    const ordered = await c.db.query(
      `select d.id ${validPurchases} group by d.id order by max(s.created_at) desc,d.id`,
      [c.a.tenantId],
    );
    const allowed = new Map(docs.map((d) => [d.id, d]));
    return ordered.rows
      .flatMap(({ id }) => allowed.get(id) ?? [])
      .map((d) => ({
        itemId: d.itemId,
        partner: d.partner,
        priceIncreasePct: d.comparison?.priceIncreasePct,
        needsApproval: d.needsApproval,
        ...(sendCost ? { price: d.price, taxPct: d.taxPct } : {}),
      }));
  }
  return docs.map((d) => ({
    id: d.id,
    kind: d.kind,
    status: d.status,
    partner: d.partner,
    itemId: d.itemId,
    qty: d.qty,
    remaining: d.remaining,
    shortages: d.shortages,
    needsApproval: d.needsApproval,
    ...(sendCost ? { price: d.price, result: d.result } : {}),
  }));
}
