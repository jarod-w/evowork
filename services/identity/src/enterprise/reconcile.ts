import { z } from 'zod';
import { transaction, type Db, type Config } from './db.js';
import { finish } from './credits.js';

// 仅将随机请求号发送给部署方配置的账单适配服务。禁止转发模型密钥、用户信息或请求正文。
export function usageLookup(env: NodeJS.ProcessEnv): Pick<Config, 'lookupUsage'> {
  const url = env.EVOWORK_USAGE_LOOKUP_URL,
    token = env.EVOWORK_USAGE_LOOKUP_TOKEN;
  if (!url && !token) return {};
  if (!url || !token || new URL(url).protocol !== 'https:')
    throw new Error('请配置 HTTPS 对账地址与独立对账令牌');
  return {
    lookupUsage: async (requestId) => {
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ requestId }),
      });
      if (response.status === 404 || response.status === 204) return;
      if (!response.ok) throw new Error('账单查询失败');
      return z
        .object({ requestId: z.literal(requestId), usage: z.record(z.string(), z.number()) })
        .parse(await response.json()).usage;
    },
  };
}
export async function reconcileUnknown(ctx: Pick<Config, 'pool' | 'lookupUsage'>) {
  const lookup = ctx.lookupUsage;
  if (!lookup) return;
  const rows = (
    await ctx.pool.query(
      // 多实例按请求号领取，限制单轮对账时间，避免账单接口超时阻塞过期释放。
      `with batch as (
        select request_id from credit_reservations
        where (status='unknown' or (status='held' and expires_at<=now())) and (lookup_after is null or lookup_after<=now())
        order by lookup_after nulls first, expires_at limit 40 for update skip locked
      ) update credit_reservations r set status='unknown',lookup_after=now()+interval '55 seconds'
        from batch where r.request_id=batch.request_id returning r.request_id,r.tenant_id,r.user_id,r.expires_at<=now() expired`,
    )
  ).rows;
  for (let i = 0; i < rows.length; i += 8) {
    await Promise.all(
      rows.slice(i, i + 8).map(async (r) => {
        try {
          const usage = await lookup(r.request_id);
          if (usage || r.expired)
            await transaction(ctx.pool, (db) =>
              finish(db, usage ? 'settle' : 'release', {
                tenantId: r.tenant_id,
                userId: r.user_id,
                requestId: r.request_id,
                usage,
              }),
            );
        } catch {
          process.stderr.write('identity usage lookup failed\n');
        }
      }),
    );
  }
}

// 无适配器时只清理由代理明确报告断流且从未交给回查任务的记录。
// 进程退出遗留的 held 与已领取的回查均保留，避免配置缺失或多实例滚动升级时误释放。
export async function releaseExpired(db: Db) {
  const expired = await db.query(
    "SELECT tenant_id,user_id,request_id FROM credit_reservations WHERE status='unknown' AND lookup_after IS NULL AND expires_at<now() ORDER BY tenant_id,expires_at LIMIT 100",
  );
  for (const r of expired.rows)
    await finish(db, 'release', {
      tenantId: r.tenant_id,
      userId: r.user_id,
      requestId: r.request_id,
    });
}
