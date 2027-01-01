import { receiptLookup } from './receipts.js';
import { z } from 'zod';
import { transaction, type Db, type Config } from './db.js';
import { finish, checkedUsage } from './credits.js';

// 仅将随机请求号发送给部署方配置的账单适配服务。禁止转发模型密钥、用户信息或请求正文。
export function usageLookup(env: NodeJS.ProcessEnv): Pick<Config, 'lookupUsage'> {
  const url = env.EVOWORK_USAGE_LOOKUP_URL,
    token = env.EVOWORK_USAGE_LOOKUP_TOKEN;
  const directory = env.EVOWORK_USAGE_RECEIPT_DIR;
  if (directory) {
    if (url || token) throw Error('账单目录和 HTTPS 账单服务只能启用一个');
    return { lookupUsage: receiptLookup(directory) };
  }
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
        from batch where r.request_id=batch.request_id returning r.request_id,r.prices,r.tenant_id,r.user_id,r.expires_at<=now() expired,r.expires_at<=now()-interval '1 hour' overdue`,
    )
  ).rows;
  for (let i = 0; i < rows.length; i += 8) {
    await Promise.all(
      rows.slice(i, i + 8).map(async (r) => {
        let usage;
        try {
          const result = await lookup(r.request_id);
          usage = result === undefined ? undefined : checkedUsage(result);
          if (usage && Object.keys(usage).some((unit) => !Object.hasOwn(r.prices, unit)))
            throw Error('回执与预占计价单位不匹配');
        } catch {
          process.stderr.write('identity usage lookup failed\n');
          if (r.overdue) await transaction(ctx.pool, (db) => releaseStalled(db, r));
          return;
        }
        if (usage || r.expired)
          await transaction(ctx.pool, (db) =>
            finish(db, usage ? 'settle' : 'release', {
              tenantId: r.tenant_id,
              userId: r.user_id,
              requestId: r.request_id,
              usage,
            }),
          );
      }),
    );
  }
}

// 回查报错不等于服务商确认无用量。预占到期后额外保留一小时重试，
// 最后一次仍不可用则告警并释放。多实例通过余额锁和终态检查避免重复释放。
async function releaseStalled(
  db: Db,
  r: { tenant_id: string; user_id: string; request_id: string },
  unclaimedOnly = false,
) {
  const result = await finish(
    db,
    'release',
    {
      tenantId: r.tenant_id,
      userId: r.user_id,
      requestId: r.request_id,
    },
    unclaimedOnly,
  );
  if ('loss' in result)
    process.stderr.write('identity usage reconciliation expired ' + r.request_id + '\n');
}
// 无适配器时跳过其他实例正在回查的记录；明确断流且从未认领的预占按原到期时间释放。
export async function releaseExpired(db: Db) {
  const expired = await db.query(
    `SELECT tenant_id,user_id,request_id,(status='held' or lookup_after is not null) stalled
     FROM credit_reservations WHERE status in ('held','unknown') and (lookup_after is null or lookup_after<=now())
     and (expires_at<=now()-interval '1 hour' or (status='unknown' and lookup_after is null and expires_at<now()))
     ORDER BY tenant_id,expires_at LIMIT 100`,
  );
  for (const r of expired.rows)
    if (r.stalled) await releaseStalled(db, r, true);
    else
      await finish(
        db,
        'release',
        {
          tenantId: r.tenant_id,
          userId: r.user_id,
          requestId: r.request_id,
        },
        true,
      );
}
