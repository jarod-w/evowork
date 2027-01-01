import type { Pool } from 'pg';
import { z } from 'zod';
import {
  packs,
  materialBom,
  industryPack,
  finance,
  sales,
  purchase,
  inventory,
  tools,
  type Reply,
} from '@evowork/industrial-runtime';
import {
  check,
  valid,
  has,
  digest,
  load,
  rulesFor,
  draftSchema,
  text,
  qty as quantityRequired,
  item,
  Fault,
  type Auth,
  type Context,
} from './domain.js';
import { manage, managementOps } from './management.js';
import { review, reviewOps } from './review.js';
import { archive, archiveOps, history, taskList } from './records.js';
import { autoPost } from './journal.js';
import { financial, financialOps } from './finance.js';
import { activateBom, master } from './catalog.js';
import { calculate, count, draftLines, draft, transition, handoff } from './documents.js';
import { snapshot, queryAgent, queue } from './query.js';
import { post } from './stock.js';
export { migrate } from './schema.js';
export { Fault, type Auth };
export type Answer = Reply & { model?: unknown; work?: unknown[]; summary?: unknown };
const command = z.strictObject({
  budgetRef: z.uuidv4().optional(),
  op: z.string().min(1).max(48),
  input: z.record(z.string(), z.unknown()),
  key: z.string().uuid().optional(),
  source: z.enum(['agent', 'ui']),
});
const read = new Set([
  'history',
  'tasks',
  'archive_ticket',
  'management',
  'backtest',
  'review',
  'cost_preview',
  'book_settings',
  'books',
  'work',
  'work_summary',
  'journal',
  'queue',
  'snapshot',
  'export',
  'preview',
  'calc_quote',
  'explode_bom',
  'compare_purchase',
  ...tools.filter((t) => t.startsWith('query_')),
]);
export const isReadOp = (op: string) => read.has(op);
async function execute(c: Context, op: string, input: Record<string, unknown>): Promise<Answer> {
  if (op === 'history' || op === 'tasks') {
    z.strictObject({}).parse(input);
    return op === 'history' ? history(c) : taskList(c);
  }
  if (archiveOps.includes(op)) return archive(c, op, input);
  if (op === 'link_budget') {
    const { id } = z.strictObject({ id: z.uuid() }).parse(input);
    const r = await c.db.query(
      `update biz_work_records w set budget_ref=nullif(current_setting('app.budget_ref',true),'')::uuid where tenant_id=$1 and id=$2 and initiator_user_id=$3 and app_id=any($4) and (budget_ref is null or budget_ref::text=current_setting('app.budget_ref',true)) and (exists(select from biz_documents d where d.tenant_id=w.tenant_id and d.id=w.id and d.source='agent') or w.kind='expense') returning budget_ref`,
      [
        c.a.tenantId,
        id,
        c.a.userId,
        c.a.grantedApps.filter((g) => has(c, g.appId, true)).map((g) => g.appId),
      ],
    );
    check(r.rows[0]?.budget_ref);
    return {};
  }
  if (op === 'work_summary') {
    z.strictObject({}).parse(input);
    const row = (
      await c.db.query(
        `select
 count(distinct coalesce(d.group_id::text,w.id)) filter(where w.kind in ('sale','purchase'))::int orders,
 count(distinct coalesce(d.group_id::text,w.id)) filter(where w.status='pending_approval')::int approvals,
 count(*) filter(where w.status in ('failed','waiting_data'))::int exceptions
 from biz_work_records w left join biz_documents d on d.tenant_id=w.tenant_id and d.id=w.linked_doc_id
 where w.tenant_id=$1 and (w.owner_user_id=$2 or $3 or w.department_id=any($4)) and w.app_id=any($5)`,
        [
          c.a.tenantId,
          c.a.userId,
          c.a.dataScope === 'all',
          c.a.departmentIds,
          c.a.grantedApps.filter((g) => has(c, g.appId)).map((g) => g.appId),
        ],
      )
    ).rows[0];
    const warnings = has(c, inventory)
      ? (
          await c.db.query(
            'select count(*)::int n from biz_inventory i join biz_items g on g.tenant_id=i.tenant_id and g.id=i.item_id where i.tenant_id=$1 and i.on_hand_qty-i.reserved_qty<g.safety_stock',
            [c.a.tenantId],
          )
        ).rows[0].n
      : null;
    return { summary: { ...row, warnings } };
  }
  if (op === 'work') {
    z.strictObject({}).parse(input);
    return {
      work: (
        await c.db.query(
          `select w.*,d.status as doc_status,d.item_id,d.qty from biz_work_records w left join biz_documents d on w.tenant_id=d.tenant_id and w.linked_doc_id=d.id where w.tenant_id=$1 and (w.owner_user_id=$2 or $3 or w.department_id=any($4)) and w.app_id=any($5) order by w.updated_at desc`,
          [
            c.a.tenantId,
            c.a.userId,
            c.a.dataScope === 'all',
            c.a.departmentIds,
            c.a.grantedApps
              .filter((g) => ['view', 'operate'].includes(g.level))
              .map((g) => g.appId),
          ],
        )
      ).rows,
    };
  }
  if (op === 'handover') {
    const p = z.strictObject({ transfer: z.uuid() }).parse(input);
    const target = c.a.transfers?.find((r) => r.id === p.transfer);
    check(target);
    await c.db.query(
      `update biz_documents set owner_user_id=$2,department_id=$3,row_version=row_version+1 where tenant_id=$1 and coalesce(owner_user_id,origin_user_id)=$4 and status not in ('cancelled','posted','shipped','received','converted')`,
      [c.a.tenantId, target.next_id, target.department_id, target.previous_id],
    );
    return {};
  }
  if (managementOps.includes(op)) return manage(c, op, input);
  if (reviewOps.includes(op)) return review(c, op, input);
  if (financialOps.includes(op)) return financial(c, op, input);
  if (op === 'queue') {
    z.strictObject({}).parse(input);
    return queue(c);
  }
  if (op === 'snapshot') return { data: await snapshot(c, input) };
  if (op.startsWith('query_')) return { model: await queryAgent(c, op, input) };
  if (op === 'explode_bom') {
    check(has(c, inventory));
    // 兼容旧连接器的占位字段，仅用款号和数量展开 BOM，不走销售报价和红线判断。
    const { itemId, qty } = z.object({ itemId: text, qty: quantityRequired }).parse(input);
    const formula = item(c, itemId, qty).formula;
    valid(formula, '此商品没有物料清单');
    const requirements = industryPack(c.rules.industry).engines.inventory.explode!(
      qty,
      materialBom(c.items, c.rules, formula),
    ).rows.map(({ itemId, need, available, gap, buyQty, leftover }) => ({
      itemId,
      need,
      available,
      gap,
      buyQty,
      leftover,
    }));
    return { requirements, model: { status: 'calculated', requirements } };
  }
  if (['calc_quote', 'compare_purchase', 'preview'].includes(op)) {
    const d = draftSchema.parse(
      op === 'preview'
        ? input
        : { ...input, kind: op === 'compare_purchase' ? 'purchase' : 'quote' },
    );
    check(has(c, d.kind === 'purchase' ? purchase : sales));
    const s = await calculate(c, d),
      local: Reply = {
        draft: d,
        ...(c.cost && s.result ? { calculation: s.result } : {}),
        ...(s.requirements ? { requirements: s.requirements } : {}),
        ...(c.cost && s.comparison ? { comparison: s.comparison } : {}),
      };
    if (c.source === 'ui') return local;
    const summary = {
      status: s.result?.status ?? s.comparison?.status,
      needsApproval: s.needsApproval,
      priceIncreasePct: s.comparison?.priceIncreasePct,
      requirements: s.requirements?.map(({ itemId, need, gap, buyQty }) => ({
        itemId,
        need,
        gap,
        buyQty,
      })),
    };
    return { ...local, model: c.cost && c.a.allow_cost_to_model ? local : summary };
  }
  if (op === 'handoff') return handoff(c, input);
  if (op === 'bom_status') return activateBom(c, input);
  if (op === 'master') return master(c, input);

  if (op === 'draft_lines') return draftLines(c, input);
  if (op === 'draft') return draft(c, input);
  if (op === 'count' || op === 'draft_stock_doc') return count(c, input);
  if (op === 'draft_quotation' || op === 'draft_purchase_order') {
    const kind = op === 'draft_quotation' ? 'quote' : 'purchase';
    if (Array.isArray(input.lines)) {
      valid(input.lines.length >= 1 && input.lines.length <= 100, '单据行数须为 1 至 100 行');
      const partner = typeof input.partner === 'string' ? input.partner : undefined;
      const lines = input.lines.map((row) =>
        row && typeof row === 'object'
          ? { ...(partner !== undefined ? { partner } : {}), ...row, kind }
          : row,
      );
      if (lines.length === 1) return draft(c, { draft: lines[0] });
      return draftLines(c, { lines });
    }
    return draft(c, { draft: { ...input, kind } });
  }
  if (['assemble', 'ship', 'receive'].includes(op)) return post(c, op, input);
  return transition(c, op, input);
}
export async function transact(pool: Pool, a: Auth, raw: unknown): Promise<Answer> {
  const r = command.parse(raw);
  check(
    a.memberStatus === 'active' &&
      ['active', 'trial', 'readonly'].includes(a.companyStatus) &&
      packs.some((p) => p.id === a.industryCode),
    '企业不可用或尚未配置行业包',
  );
  const management = ['work', 'work_summary', 'handover', ...managementOps].includes(r.op);
  if (management) check(['boss', 'admin'].includes(a.roleCode));
  if (r.op === 'handover') check(r.key === r.input.transfer);
  check(
    management ||
      a.grantedApps.some((g) => [sales, inventory, purchase, finance].includes(g.appId)),
  );
  const write = !read.has(r.op);
  const readonly =
    a.companyStatus === 'readonly' ||
    !!(a.licenseExpiresAt && !(Date.parse(a.licenseExpiresAt) > Date.now()));
  check(!write || !readonly, '当前企业只读');
  check(
    r.source === 'ui' ? !tools.some((t) => t === r.op) : tools.some((t) => t === r.op),
    '智能通道只允许查询、试算和建草稿',
  );
  valid(!write || r.key, '写操作需要幂等键');
  const db = await pool.connect();
  try {
    await db.query(write ? 'begin' : 'begin isolation level repeatable read');
    await db.query("select set_config('app.tenant_id',$1,true)", [a.tenantId]);
    const hash = digest([r.source, r.op, r.input]);
    if (write) {
      // 同一请求并发重试先排队。操作之间按企业序列化分配顺序，行锁按物料编码排序。
      await db.query('select pg_advisory_xact_lock(hashtextextended($1,1))', [a.tenantId]);
      const prev = (
        await db.query('select * from biz_requests where tenant_id=$1 and id=$2', [
          a.tenantId,
          r.key,
        ])
      ).rows[0];
      if (prev) {
        check(
          (prev.actor === a.userId || r.op === 'handover') && prev.digest === hash,
          '幂等键已用于其他请求',
          409,
        );
        await db.query('commit');
        return prev.result;
      }
      await db.query(
        'select item_id from biz_inventory where tenant_id=$1 order by item_id for update',
        [a.tenantId],
      );
    }
    if (r.budgetRef) await db.query("select set_config('app.budget_ref',$1,true)", [r.budgetRef]);
    const ctx: Context = {
      events: [],
      a,
      period: (
        await db.query("select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM') period")
      ).rows[0].period,
      db,
      source: r.source,
      readonly,
      cost: a.can_view_cost === true,
      rules: rulesFor(a),
      items: [],
    };
    if (
      !management &&
      ![
        'queue',
        'tasks',
        'history',
        'archive_prepare',
        'archive_ticket',
        'archive_finish',
      ].includes(r.op) &&
      (!financialOps.includes(r.op) || ['return_goods', 'reverse', 'fee_adjust'].includes(r.op))
    )
      await load(ctx);
    const result = await execute(ctx, r.op, r.input);
    if (ctx.events.length) await autoPost(ctx);
    if (write)
      await db.query('insert into biz_requests(id,actor,digest,result) values($1,$2,$3,$4)', [
        r.key,
        a.userId,
        hash,
        result,
      ]);
    await db.query('commit');
    return result;
  } catch (e) {
    await db.query('rollback');
    if (e instanceof RangeError) throw new Fault(422, e.message);
    if (e instanceof Error && 'code' in e && e.code === '23505')
      throw new Fault(409, '编号重复，请检查后重试');
    throw e;
  } finally {
    db.release();
  }
}
