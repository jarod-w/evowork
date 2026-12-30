import type { Pool } from 'pg';
import { z } from 'zod';
import {
  defaults,
  packs,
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
  draftSchema,
  Fault,
  type Auth,
  type Context,
} from './domain.js';
import { financial, financialOps } from './finance.js';
import { master } from './catalog.js';
import { calculate, count, draft, transition, handoff } from './documents.js';
import { snapshot, queryAgent, queue } from './query.js';
import { post } from './stock.js';
export { migrate } from './schema.js';
export { Fault, type Auth };
export type Answer = Reply & { model?: unknown };
const command = z.strictObject({
  op: z.string().min(1).max(48),
  input: z.record(z.string(), z.unknown()),
  key: z.string().uuid().optional(),
  source: z.enum(['agent', 'ui']),
});
const read = new Set([
  'book_settings',
  'books',
  'queue',
  'snapshot',
  'export',
  'preview',
  'calc_quote',
  'explode_bom',
  'compare_purchase',
  ...tools.filter((t) => t.startsWith('query_')),
]);
async function execute(c: Context, op: string, input: Record<string, unknown>): Promise<Answer> {
  if (financialOps.includes(op)) return financial(c, op, input);
  if (op === 'queue') {
    z.strictObject({}).parse(input);
    return queue(c);
  }
  if (op === 'snapshot') return { data: await snapshot(c, input) };
  if (op.startsWith('query_')) return { model: await queryAgent(c, op, input) };
  if (['calc_quote', 'compare_purchase', 'explode_bom', 'preview'].includes(op)) {
    const d = draftSchema.parse(
      op === 'preview'
        ? input
        : { ...input, kind: op === 'compare_purchase' ? 'purchase' : 'quote' },
    );
    check(has(c, op === 'explode_bom' ? inventory : d.kind === 'purchase' ? purchase : sales));
    if (op === 'explode_bom')
      valid(c.items.find((i) => i.id === d.itemId)?.formula, '此商品没有物料清单');
    const s = await calculate(c, d),
      local: Reply = {
        draft: d,
        ...(c.cost && s.result ? { calculation: s.result } : {}),
        ...(s.comparison ? { comparison: s.comparison } : {}),
      };
    if (c.source === 'ui') return local;
    const summary = {
      status: s.result?.status ?? s.comparison?.status,
      needsApproval: s.needsApproval,
      priceIncreasePct: s.comparison?.priceIncreasePct,
      requirements: s.result?.rows.map(({ itemId, need, gap, buyQty }) => ({
        itemId,
        need,
        gap,
        buyQty,
      })),
    };
    return { ...local, model: c.cost && c.a.allow_cost_to_model ? local : summary };
  }
  if (op === 'handoff') return handoff(c, input);
  if (op === 'master') return master(c, input);

  if (op === 'draft') return draft(c, input);
  if (op === 'count' || op === 'draft_stock_doc') return count(c, input);
  if (op === 'draft_quotation' || op === 'draft_purchase_order')
    return draft(c, { draft: { ...input, kind: op === 'draft_quotation' ? 'quote' : 'purchase' } });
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
  check(a.grantedApps.some((g) => [sales, inventory, purchase, finance].includes(g.appId)));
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
        check(prev.actor === a.userId && prev.digest === hash, '幂等键已用于其他请求', 409);
        await db.query('commit');
        return prev.result;
      }
      await db.query(
        'select item_id from biz_inventory where tenant_id=$1 order by item_id for update',
        [a.tenantId],
      );
    }
    const ctx: Context = {
      a,
      period: (
        await db.query("select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM') period")
      ).rows[0].period,
      db,
      source: r.source,
      readonly,
      cost: a.can_view_cost === true,
      rules: defaults,
      items: [],
    };
    if (
      r.op !== 'queue' &&
      (!financialOps.includes(r.op) || ['return_goods', 'reverse', 'fee_adjust'].includes(r.op))
    )
      await load(ctx);
    const result = await execute(ctx, r.op, r.input);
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
