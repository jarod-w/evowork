import { method } from './layers.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  quoteInput,
  industryPack,
  preview,
  inventory,
  sales,
  type Draft,
  type Reply,
} from '@evowork/industrial-runtime';
import {
  D,
  appFor,
  approved,
  check,
  compare,
  digest,
  document,
  draftSchema,
  has,
  item,
  quantity,
  batches,
  ref,
  text,
  valid,
  visible,
  inScope,
  type Context,
  type Content,
  type Document,
} from './domain.js';
import { move, release, reserve, stockDoc } from './stock.js';

export async function calculate(c: Context, d: Draft): Promise<Content> {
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
  const result = preview(c.items, c.rules, d);
  return {
    draft: d,
    rules: c.rules,
    result,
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
export async function draft(c: Context, input: unknown) {
  const p = z.strictObject({ draft: draftSchema, revision: ref.optional() }).parse(input),
    d = p.draft;
  check(
    has(c, appFor(d.kind), true) &&
      (!p.revision || c.source === 'ui') &&
      (d.kind !== 'purchase' || c.cost),
  );
  if (d.orderId) {
    valid(d.kind === 'purchase');
    const origin = await document(c, d.orderId);
    const related = await c.db.query(
      `select requested from biz_stock_reservations where tenant_id=$1 and order_id=$2 and item_id=$3 and not released and required_qty>consumed_qty+held_qty`,
      [c.a.tenantId, d.orderId, d.itemId],
    );
    check(
      related.rows[0]?.requested ||
        visible(c, origin) ||
        (has(c, inventory, true) && inScope(c, origin)),
    );
    valid(related.rowCount, '关联订单没有此缺口');
  }
  return save(
    c,
    d.kind,
    await calculate(c, d),
    p.revision ? await document(c, p.revision.id, p.revision.rowVersion) : undefined,
  );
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
      .strictObject({ itemId: text, counted: quantity, batches: batches.optional() })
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
  return save(c, 'stocktake', {
    draft: { kind: 'sale', itemId: g.id, qty: p.counted, price: '0', taxPct: '0', partner: '盘点' },
    rules: c.rules,
    book: g.onHand,
    stockVersion: g.version,
    ...(p.batches ? { batches: p.batches } : {}),
    needsApproval: !new D(g.onHand).eq(p.counted),
  });
}
async function decision(c: Context, d: Document, label: string) {
  await c.db.query(
    'insert into biz_approvals(doc_id,content_version,content_digest,decision,actor) values($1,$2,$3,$4,$5)',
    [d.id, d.content_version, d.content_digest, label, c.a.userId],
  );
}
export async function transition(c: Context, op: string, input: unknown): Promise<Reply> {
  const p = ref.parse(input);
  let d = await document(c, p.id, p.rowVersion);
  const app = appFor(d.kind);
  check(visible(c, d) && has(c, app, op !== 'export' || !c.readonly));
  const { draft: s } = d.snapshot;
  const g = item(c, s.itemId);
  let status = d.status,
    accept = false;
  switch (op) {
    case 'submit': {
      check(d.status === 'draft', '请先保存草稿', 409);
      if (d.kind !== 'stocktake') {
        const recalculated = await calculate(c, s);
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
      status = d.snapshot.needsApproval ? 'pending_approval' : 'approved';
      accept = status === 'approved';
      await decision(c, d, accept ? 'within_limit' : 'submitted');
      break;
    }
    case 'approve':
    case 'reject':
      check(c.a.roleCode === 'boss' && d.origin_user_id !== c.a.userId, '需由另一位负责人审批');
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
      const stock = await stockDoc(c, 'adjust', d.id, { book: g.onHand, count: s.qty });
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
