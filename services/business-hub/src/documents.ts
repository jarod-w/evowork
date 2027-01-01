import { method } from './layers.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  quoteInput,
  quoteBatch,
  industryPack,
  inventory,
  sales,
  type Draft,
  type Reply,
} from '@evowork/industrial-runtime';
import {
  D,
  appFor,
  approved,
  canApprove,
  check,
  compare,
  digest,
  document,
  draftSchema,
  has,
  item,
  quantity,
  qty,
  batches,
  ref,
  text,
  valid,
  visible,
  inScope,
  purchaseNeeds,
  type Context,
  type Content,
  type Document,
} from './domain.js';
import { sync, move, release, reserve, stockDoc, rebuildMaterials, replenish } from './stock.js';

export async function calculate(
  c: Context,
  d: Draft,
  batch?: ReturnType<typeof quoteBatch>,
  index = 0,
): Promise<Content> {
  const g = item(c, d.itemId, d.qty);
  valid(d.loss === undefined || g.formula, '无物料清单时不能设置镜片损耗');
  if (d.kind === 'purchase') {
    const purchaseBasis = await compare(c, d),
      comparison = industryPack(c.a.industryCode).engines.compare(purchaseBasis);
    return {
      purchaseBasis,
      draft: d,
      rules: c.rules,
      comparison,
      needsApproval: comparison.needsApproval,
    };
  }
  valid(g.itemType === 'sku' && !d.orderId && d.taxPct !== null, '销售单请选择成品并确认税率');
  const group = batch ?? quoteBatch(c.items, c.rules, [d]);
  const result = group.results[index]!;
  return {
    draft: d,
    rules: c.rules,
    result,
    ...(index === 0 ? { requirements: group.requirements } : {}),
    basis: quoteInput(c.items, c.rules, d),
    needsApproval: !result.canSubmit || result.needsApproval,
    ...(g.formula ? { formula: g.formula } : {}),
  };
}
async function save(
  c: Context,
  kind: Document['kind'],
  s: Content,
  old?: Document,
  parent?: Document,
) {
  const d = s.draft,
    id = old?.id ?? randomUUID(),
    v = (old?.content_version ?? 0) + 1,
    rv = (old?.row_version ?? 0) + 1;
  const hash = digest([id, v, s]),
    t = c.a.tenantId;
  if (old) {
    check(
      old.kind === kind &&
        visible(c, old) &&
        ['draft', 'approved', 'pending_approval', 'rejected'].includes(old.status),
      '该单据不可改写',
    );
    await c.db.query(
      `update biz_documents set source=$3,item_id=$4,partner=$5,qty=$6,unit_price=$7,tax_pct=$8,snapshot=$9,content_digest=$10,content_version=$11,row_version=$12,status='draft',approval_digest=null,parent_id=$13 where tenant_id=$1 and id=$2`,
      [
        t,
        id,
        c.source,
        d.itemId,
        d.partner,
        d.qty,
        d.price,
        d.taxPct,
        s,
        hash,
        v,
        rv,
        d.orderId ?? null,
      ],
    );
  } else {
    await c.db.query(
      `insert into biz_documents(id,kind,origin_user_id,department_id,source,item_id,partner,qty,unit_price,tax_pct,status,content_version,row_version,content_digest,snapshot,parent_id,approval_digest)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,1,$12,$13,$14,$15)`,
      [
        id,
        kind,
        c.a.userId,
        c.a.departmentId,
        c.source,
        d.itemId,
        d.partner,
        d.qty,
        d.price,
        d.taxPct,
        parent ? 'confirmed' : 'draft',
        hash,
        s,
        parent?.id ?? d.orderId ?? null,
        parent ? hash : null,
      ],
    );
  }
  await c.db.query(
    'insert into biz_revisions(doc_id,content_version,content_digest,content) values($1,$2,$3,$4)',
    [id, v, hash, s],
  );
  if (kind !== 'stock' && kind !== 'stocktake')
    await c.db.query('insert into biz_partners(kind,name) values($1,$2) on conflict do nothing', [
      kind === 'purchase' ? 'supplier' : 'customer',
      d.partner,
    ]);
  return { recordId: id, rowVersion: rv };
}
async function checkNeed(c: Context, orderId: string, itemId: string, except?: string) {
  const origin = await document(c, orderId);
  const {
    rows: [need],
  } = await c.db.query(
    `select * from (${purchaseNeeds}) n where order_id=$3 and item_id=$4 and gap>0`,
    [c.a.tenantId, except ?? null, orderId, itemId],
  );
  const direct = visible(c, origin) || (has(c, inventory, true) && inScope(c, origin));
  check(need?.requested || direct || (!need && except), '请核对补料授权');
  check(
    origin.kind === 'sale' && ['confirmed', 'partial_shipped'].includes(origin.status) && need,
    '关联订单已取消或没有此缺口，请重新核对补料',
    409,
  );
  check(
    new D(direct ? need.total : need.delegated).gt(need.outstanding),
    '已有采购覆盖缺口，请刷新后核对',
    409,
  );
}
export async function draft(
  c: Context,
  input: unknown,
  group?: string,
  batch?: ReturnType<typeof quoteBatch>,
  index = 0,
) {
  const p = z.strictObject({ draft: draftSchema, revision: ref.optional() }).parse(input),
    d = p.draft;
  check(
    has(c, appFor(d.kind), true) &&
      (!p.revision || c.source === 'ui') &&
      (d.kind !== 'purchase' || c.cost),
  );
  if (d.orderId) {
    valid(d.kind === 'purchase');
    await checkNeed(c, d.orderId, d.itemId, p.revision?.id);
  }
  const old = p.revision ? await document(c, p.revision.id, p.revision.rowVersion) : undefined;
  if (old) check((old.group_id ?? undefined) === group, '请整单修订');
  return save(c, d.kind, await calculate(c, d, batch, index), old);
}
export async function handoff(c: Context, input: unknown) {
  const p = ref.extend({ itemId: text }).parse(input);
  const d = await document(c, p.id, p.rowVersion);
  check(d.kind === 'sale' && inScope(c, d) && (has(c, sales, true) || has(c, inventory, true)));
  valid(!d.snapshot.formula || p.itemId !== d.snapshot.draft.itemId, '请按物料发起补料');
  const updated = await c.db.query(
    'update biz_stock_reservations set requested=true,row_version=row_version+1 where tenant_id=$1 and order_id=$2 and item_id=$3 and not released and held_qty+consumed_qty<required_qty',
    [c.a.tenantId, p.id, p.itemId],
  );
  check(updated.rowCount, '缺口已变化，请刷新', 409);
  return { recordId: p.id, rowVersion: p.rowVersion };
}
export async function count(c: Context, input: unknown) {
  check(has(c, inventory, true));
  const p = z
      .strictObject({
        itemId: text,
        counted: quantity,
        batches: batches.optional(),
        reductions: z
          .array(z.strictObject({ order: text, qty }))
          .max(500)
          .default([]),
        reason: text.optional(),
      })
      .parse(input),
    g = item(c, p.itemId, p.counted);
  const shortage = new D(g.onHand).sub(p.counted);
  if (shortage.gt(0) && (await method(c, g.category)) === 'specific_id') {
    valid(p.batches?.length, '个别计价盘亏须指定批次');
    const match = (
      await c.db.query(
        'select count(*) n,coalesce(sum(remaining_qty),0) total from biz_inventory_cost_layers where tenant_id=$1 and item_id=$2 and remaining_qty>0 and id::text=any($3)',
        [c.a.tenantId, g.id, p.batches],
      )
    ).rows[0];
    valid(
      Number(match.n) === p.batches.length && shortage.lte(match.total),
      '请核对盘亏批次和剩余数量',
    );
  }
  const required = D.max(0, new D(g.reserved).sub(p.counted));
  const reductions: Record<string, string> = {};
  let total = new D(0);
  for (const r of p.reductions) {
    valid(
      !Object.hasOwn(reductions, r.order) && new D(r.qty).dp() <= g.qtyPrecision,
      '请核对预占调整数量',
    );
    const order = await document(c, r.order);
    check(inScope(c, order) && order.kind === 'sale');
    const hold = await c.db.query(
      'select 1 from biz_stock_reservations where tenant_id=$1 and order_id=$2 and item_id=$3 and not released and held_qty>=$4',
      [c.a.tenantId, r.order, g.id, r.qty],
    );
    valid(hold.rowCount, '不能超出该订单的预占量');
    reductions[r.order] = r.qty;
    total = total.add(r.qty);
  }
  valid(total.eq(required), '请指定需要释放的订单预占，合计 ' + required.toFixed());
  return save(c, 'stocktake', {
    reductions,
    ...(p.reason ? { reason: p.reason } : {}),
    draft: { kind: 'sale', itemId: g.id, qty: p.counted, price: '0', taxPct: '0', partner: '盘点' },
    rules: c.rules,
    book: g.onHand,
    stockVersion: g.version,
    ...(p.batches ? { batches: p.batches } : {}),
    ...countApproval(c, g, p.counted),
  });
}
function countApproval(c: Context, g: ReturnType<typeof item>, counted: string) {
  const n = new D(g.onHand).sub(counted).abs();
  const price = g.inventoryCost ?? g.lastBuyPrice ?? g.standardCost;
  const value = price == null ? null : n.mul(price).toDecimalPlaces(2);
  return {
    countValue: value?.toFixed(2) ?? null,
    needsApproval: !n.isZero() && (value === null || value.gte(c.rules.countLimit ?? 0)),
  };
}
async function decision(c: Context, d: Document, label: string) {
  await c.db.query(
    'insert into biz_approvals(doc_id,content_version,content_digest,decision,actor,self_decided) values($1,$2,$3,$4,$5,$6)',
    [d.id, d.content_version, d.content_digest, label, c.a.userId, label === 'direct'],
  );
}
async function lineAction(
  c: Context,
  op: string,
  input: unknown,
  group?: string,
  force = false,
  current?: Content,
): Promise<Reply> {
  const p = ref.parse(input);
  let d = await document(c, p.id, p.rowVersion);
  check((d.group_id ?? undefined) === group || op === 'cancel', '请整单操作');
  const app = appFor(d.kind);
  const reviewing = op === 'approve' || op === 'reject';
  check(
    visible(c, d) && (reviewing ? canApprove(c, d) : has(c, app, op !== 'export' || !c.readonly)),
  );
  const { draft: s } = d.snapshot;
  const g = item(c, s.itemId);
  if (d.kind === 'purchase' && d.parent_id && ['submit', 'confirm'].includes(op))
    await checkNeed(c, d.parent_id, s.itemId, d.id);
  let status = d.status,
    accept = false;
  switch (op) {
    case 'submit': {
      check(d.status === 'draft', '请先保存草稿', 409);
      if (d.kind !== 'stocktake') {
        const recalculated = current ?? (await calculate(c, s));
        // PostgreSQL JSONB 不保留键序，使用数据库的结构比较。
        const same = (
          await c.db.query('select $1::jsonb=$2::jsonb same', [recalculated, d.snapshot])
        ).rows[0].same;
        if (!same) {
          const next = await save(c, d.kind, recalculated, d);
          d = await document(c, next.recordId, next.rowVersion);
        }
        valid(
          d.snapshot.result?.canSubmit !== false && s.taxPct !== null,
          '缺少成本或税率待确认，不能提审',
        );
      }
      if (d.kind === 'stocktake') {
        check(d.snapshot.stockVersion === g.version, '账面数量已变化，请重新盘点', 409);
        if (
          d.snapshot.countValue === undefined ||
          (d.snapshot.rules.countLimit ?? 0) !== (c.rules.countLimit ?? 0)
        ) {
          const next = await save(
            c,
            d.kind,
            { ...d.snapshot, rules: c.rules, ...countApproval(c, g, s.qty) },
            d,
          );
          d = await document(c, d.id, next.rowVersion);
        }
      }
      const direct =
        c.a.roleCode === 'boss' && c.source === 'ui' && d.origin_user_id === c.a.userId;
      if ((force || d.snapshot.needsApproval) && c.a.roleCode === 'boss' && !direct)
        check(false, '请由起草人提交，负责人随后审批，避免代提交后无法审批。', 409);
      status = (force || d.snapshot.needsApproval) && !direct ? 'pending_approval' : 'approved';
      accept = status === 'approved';
      await decision(
        c,
        d,
        direct && (force || d.snapshot.needsApproval)
          ? 'direct'
          : accept
            ? 'within_limit'
            : 'submitted',
      );
      break;
    }
    case 'approve':
    case 'reject':
      check(canApprove(c, d), '需由另一位负责人、本部门主管或财务审批');
      check(
        !(
          await c.db.query(
            "select 1 from biz_approvals where tenant_id=$1 and doc_id=$2 and content_version=$3 and actor=$4 and decision='submitted'",
            [c.a.tenantId, d.id, d.content_version, c.a.userId],
          )
        ).rowCount,
        '提交人不能审批本人提交的版本',
      );
      check(status === 'pending_approval', '单据不在审批中', 409);
      accept = op === 'approve';
      status = accept ? 'approved' : 'rejected';
      await decision(c, d, status);
      break;
    case 'export':
      check(
        has(c, sales, true) &&
          d.kind === 'quote' &&
          ['approved', 'converted'].includes(status) &&
          approved(d),
        '审批通过后才能生成客户版',
      );
      return {
        customer: {
          number: d.id,
          customer: s.partner,
          item: g.id,
          name: g.itemName,
          unit: g.unit,
          qty: s.qty,
          price: s.price,
          total: new D(s.qty).mul(s.price).toFixed(2),
          taxPct: s.taxPct!,
        },
      };
    case 'convert': {
      check(d.kind === 'quote' && status === 'approved' && approved(d), '报价尚未批准或已转单');
      const next = await save(
        c,
        'sale',
        { ...d.snapshot, draft: { ...s, kind: 'sale' } },
        undefined,
        d,
      );
      const sale = await document(c, next.recordId);
      await reserve(c, sale);
      await decision(c, sale, 'quotation_carried');
      await c.db.query(
        "update biz_documents set status='converted',row_version=row_version+1 where tenant_id=$1 and id=$2",
        [c.a.tenantId, d.id],
      );
      return next;
    }
    case 'confirm':
      check(
        status === 'approved' && approved(d) && ['sale', 'purchase'].includes(d.kind),
        '需通过审批才能下达',
      );
      if (d.kind === 'sale') await reserve(c, d);
      status = d.kind === 'sale' ? 'confirmed' : 'ordered';
      break;
    case 'cancel':
      check(
        ['sale', 'purchase'].includes(d.kind) &&
          ['confirmed', 'ordered', 'partial_received', 'partial_shipped'].includes(status),
      );
      if (d.kind === 'sale') await release(c, d.id);
      status = 'cancelled';
      break;
    case 'adjust': {
      check(d.kind === 'stocktake' && status === 'approved' && approved(d));
      check(d.snapshot.stockVersion === g.version, '账面数量已变化，请重新盘点', 409);
      const delta = new D(s.qty).sub(g.onHand);
      valid(
        !delta.gt(0) || g.inventoryCost != null || g.lastBuyPrice != null || g.standardCost != null,
        '请先维护物料成本',
      );
      const changes = Object.entries(d.snapshot.reductions ?? {});
      for (const [order, n] of changes) {
        const changed = await c.db.query(
          'update biz_stock_reservations set held_qty=held_qty-$4,row_version=row_version+1 where tenant_id=$1 and order_id=$2 and item_id=$3 and not released and held_qty>=$4',
          [c.a.tenantId, order, g.id, n],
        );
        check(changed.rowCount, '订单预占已变化，请重新盘点', 409);
      }
      if (changes.length) await sync(c, g.id);
      const stock = await stockDoc(c, 'adjust', d.id, {
        book: g.onHand,
        count: s.qty,
        reductions: d.snapshot.reductions,
        reason: d.snapshot.reason,
      });
      if (!delta.isZero())
        await move(
          c,
          stock,
          g.id,
          'adjust',
          delta,
          delta
            .mul(g.inventoryCost ?? g.lastBuyPrice ?? g.standardCost ?? '0')
            .mul(100)
            .toFixed(0),
          undefined,
          undefined,
          d.snapshot.batches,
        );
      if (changes.length)
        await rebuildMaterials(
          c,
          g.id,
          changes.map(([id]) => id),
        );
      if (delta.gt(0)) await replenish(c, g.id, null);
      status = 'posted';
      break;
    }
    default:
      check(false, '操作不存在', 404);
  }
  await c.db.query(
    'update biz_documents set status=$3,row_version=row_version+1,approval_digest=case when $4 then content_digest else approval_digest end where tenant_id=$1 and id=$2',
    [c.a.tenantId, d.id, status, accept],
  );
  return { recordId: d.id, rowVersion: d.row_version + 1 };
}
// 同一单号的所有行共享审批边界。收货、发货和取消余量仍沿用各行的数量、版本和预占。
const refs = z.array(ref).min(2).max(100);
async function groupRows(c: Context, lines: z.infer<typeof refs>) {
  const first = await document(c, lines[0]!.id);
  check(first.group_id);
  const rows = (
    await c.db.query<Document>(
      'select * from biz_documents where tenant_id=$1 and group_id=$2 order by line_no for update',
      [c.a.tenantId, first.group_id],
    )
  ).rows;
  check(
    rows.length === lines.length &&
      rows.every(
        (r, i) => visible(c, r) && r.id === lines[i]!.id && r.row_version === lines[i]!.rowVersion,
      ),
    '单据行或版本变化，请刷新',
    409,
  );
  return { group: first.group_id, rows };
}
async function bind(c: Context, group: string, line: number, id: string) {
  await c.db.query('update biz_documents set group_id=$3,line_no=$4 where tenant_id=$1 and id=$2', [
    c.a.tenantId,
    id,
    group,
    line,
  ]);
}
export async function draftLines(c: Context, input: unknown) {
  const p = z
    .strictObject({ lines: z.array(draftSchema).min(2).max(100), refs: refs.optional() })
    .parse(input);
  valid(
    p.lines.every((d) => d.partner === p.lines[0]!.partner && d.kind === p.lines[0]!.kind),
    '请按往来单位和单据类型分单',
  );
  const group = p.refs ? (await groupRows(c, p.refs)).group : randomUUID();
  valid(!p.refs || p.refs.length === p.lines.length, '修订时须保留原单行数');
  const batch = p.lines[0]!.kind === 'purchase' ? undefined : quoteBatch(c.items, c.rules, p.lines);
  const records = [];
  for (const [i, line] of p.lines.entries()) {
    const r = await draft(c, { draft: line, revision: p.refs?.[i] }, group, batch, i);
    if (!p.refs) await bind(c, group, i + 1, r.recordId);
    records.push({ id: r.recordId, rowVersion: r.rowVersion });
  }
  return { recordId: records[0]!.id, records };
}
export async function transition(
  c: Context,
  op: string,
  input: Record<string, unknown>,
): Promise<Reply> {
  if (!input.refs) return lineAction(c, op, input);
  const p = z.strictObject({ refs }).parse(input);
  valid(['submit', 'approve', 'reject', 'convert', 'export', 'confirm'].includes(op));
  const { group, rows } = await groupRows(c, p.refs);
  const current: Content[] = [];
  if (op === 'submit') {
    const lines = rows.map((row) => row.snapshot.draft);
    const batch = lines[0]!.kind === 'purchase' ? undefined : quoteBatch(c.items, c.rules, lines);
    for (const [i, line] of lines.entries()) current.push(await calculate(c, line, batch, i));
  }
  const force = current.some((s) => s.needsApproval);
  const records = [],
    customers = [],
    next = randomUUID();
  for (const [i, line] of p.refs.entries()) {
    const r = await lineAction(c, op, line, group, force, current[i]);
    if (op === 'convert') await bind(c, next, i + 1, r.recordId!);
    if (r.customer) customers.push(r.customer);
    else records.push({ id: r.recordId!, rowVersion: r.rowVersion! });
  }
  if (customers.length) {
    const total = customers.reduce((a, x) => a.add(x.total), new D(0)).toFixed(2);
    return { customer: { ...customers[0]!, number: group, lines: customers, total } };
  }
  return { records, recordId: records[0]!.id };
}
