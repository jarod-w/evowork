import { aliyunSms } from './sms-provider.js';
import { expireInvites, SmsQueryTask } from './invitations.js';
import { token, digest } from './db.js';
import { releaseExpired, reconcileUnknown, usageLookup } from './reconcile.js';
import { Investigation, investigationConfig } from './investigation.js';
import { modelProxy } from './model-proxy.js';
import { createServer, type IncomingMessage } from 'node:http';
import { Pool } from 'pg';
import { ZodError } from 'zod';
import { bearer, timingSafeEqual, toJwks, verifyResourceToken } from '@evowork/account';
import { sendMail, configuredMailer } from '../mailer.js';
import { createRateLimiter, clientIp } from '../rate-limit.js';
import { parseMasterKey } from '../secret-box.js';
import { auth, bootstrapOps, currentMember } from './auth.js';
import {
  check,
  migrate,
  month,
  Problem,
  transaction,
  type Config,
  type Context,
  type Db,
} from './db.js';
import { ModelProbeTask, operations } from './ops.js';
import { assertUpstreamSafe } from '../ssrf.js';
import { memberDirectory, tenant } from './tenant.js';
import { authorization, policy } from './grants.js';
import { balance, finish, reserve } from './credits.js';

async function read(req: IncomingMessage, limit = 1024 * 1024) {
  if (req.method === 'GET' || req.method === 'DELETE') return {};
  check(req.headers['content-type']?.split(';')[0] === 'application/json', 415, '请使用 JSON');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    check(bytes <= limit, 413, '请求过大');
    chunks.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString()) as unknown;
  } catch {
    throw new Problem(400, 'JSON 格式错误');
  }
}
async function dispatch(db: Db, ctx: Context, req: IncomingMessage, path: string, body: unknown) {
  const method = req.method ?? '';
  // 复用企业令牌校验。控制台通过同源 /tenant 代理，认证域可走 /auth。
  if (
    method === 'POST' &&
    /^\/auth\/v1\/sms\/(send|verify)$/.test(path) &&
    (body as { purpose?: unknown } | null)?.purpose === 'sensitive'
  )
    path = path.replace('/auth/', '/tenant/');
  if (method === 'GET' && path === '/auth/v1/sms/status')
    return { codes: !!ctx.sms, invites: !!ctx.sms?.invites };
  if (method === 'GET' && path === '/v1/jwks') return toJwks(ctx.keys, ctx.pqcKeys);
  if (
    method === 'POST' &&
    (path.startsWith('/auth/v1/') || path === '/v1/oauth/token' || path.startsWith('/ops/v1/login'))
  )
    return auth(db, ctx, path, body);
  const jwt = bearer(req.headers.authorization) ?? '';
  if (path.startsWith('/internal/v1/')) {
    check(!req.headers.origin && timingSafeEqual(jwt, ctx.internalToken));
    const target = /^\/internal\/v1\/authz\/([\w-]+)\/([\w-]+)$/.exec(path);
    if (method === 'GET' && target) {
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const params = new URL(req.url!, 'http://localhost').searchParams;
      const device = params.get('device');
      if (device !== null) {
        // 缓存只省去权限展开。设备、成员和企业状态在同一事务快照内逐次核验。
        const current = (
          await db.query<{ authz_version: number }>(
            `SELECT t.authz_version FROM devices d
             JOIN users u ON u.id=d.user_id AND u.min_token_iat<=$4
             JOIN memberships m ON m.tenant_id=d.tenant_id AND m.user_id=d.user_id
             JOIN tenants t ON t.id=d.tenant_id
             WHERE d.tenant_id=$1 AND d.user_id=$2 AND d.device_id=$3
               AND d.challenge IS NULL AND d.expires_at>now()
               AND m.activated AND m.seat_assigned AND m.status='active'
               AND t.status IN ('active','trial','readonly') LIMIT 1`,
            [target[1], target[2], device, params.get('iat') ?? 0],
          )
        ).rows[0];
        check(current, 404, '企业、成员或设备不可用');
        if (params.get('cachedVersion') === String(current.authz_version))
          return {
            unchanged: true,
            tenantId: target[1],
            userId: target[2],
            authz_version: current.authz_version,
          };
      }
      const rights = await authorization(db, target[1]!, target[2]!);
      if (params.get('directory') === '1') {
        const directory = await memberDirectory(db, rights);
        return {
          ...rights,
          memberNames: Object.fromEntries(directory.map((r) => [r.user_id, r.label])),
        };
      }
      if (!['boss', 'admin'].includes(rights.roleCode)) return rights;
      const transfers = (
        await db.query(
          "select h.id,h.previous_id,h.next_id,m.department_id from handovers h join memberships m on h.tenant_id=m.tenant_id and m.user_id=h.next_id where h.tenant_id=$1 and h.completed_at is null and m.activated and m.status='active' and m.seat_assigned",
          [target[1]],
        )
      ).rows;
      return { ...rights, transfers };
    }
    if (method === 'POST') {
      if (path === '/internal/v1/credits/reserve') return reserve(db, body);
      for (const action of ['settle', 'unknown', 'release'] as const)
        if (path === '/internal/v1/credits/' + action) return finish(db, action, body);
    }
    check(false, 404, '接口不存在');
  }
  const resource = path.startsWith('/ops/')
    ? 'ops'
    : path.startsWith('/tenant/')
      ? 'tenant'
      : path.startsWith('/biz/')
        ? 'biz'
        : 'gateway';
  const result = verifyResourceToken(
    jwt,
    { publicPem: ctx.keys.publicPem, expectedKid: ctx.keys.kid },
    resource,
  );
  if (!result.ok)
    throw new Problem(result.reason === 'forbidden' ? 403 : 401, '请使用对应空间的有效凭据');
  const c = result.claims;
  if (!['GET', 'HEAD'].includes(method))
    await db.query(
      "select set_config('ew.actor',$1,true),set_config('ew.scope',$2,true),set_config('ew.company',$3,true),set_config('ew.action',$4,true)",
      [
        c.sub,
        c.aud === 'evowork-ops' ? 'ops' : 'tenant',
        c.aud === 'evowork-ops' ? '' : c.tenant,
        path.split('/v1/').at(-1),
      ],
    );
  if (c.aud === 'evowork-ops') return operations(db, ctx, c, method, path, body);
  const { tenant: t, sub: u } = c;
  if (method === 'GET') await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  check(
    (
      await db.query(
        'SELECT 1 FROM devices WHERE tenant_id=$1 AND user_id=$2 AND device_id=$3 AND challenge IS NULL AND expires_at>now() AND EXISTS (SELECT 1 FROM users WHERE id=$2 AND min_token_iat<=$4)',
        [t, u, c.deviceId, c.iat],
      )
    ).rowCount,
    401,
    '设备已失效',
  );
  const operation = /^\/tenant\/v1\/conversations\/(search|read|extract|history)$/.exec(path)?.[1];
  if (operation && method === 'POST') {
    const member = await currentMember(db, t, u);
    check(member.kind === 'company' && ['admin', 'boss'].includes(member.role));
    return new Investigation(t, u, operation);
  }
  if (path.startsWith('/tenant/v1/'))
    return tenant(
      db,
      ctx,
      t,
      u,
      method,
      path.slice('/tenant/v1/'.length),
      body,
      new URL(req.url!, 'http://localhost').searchParams.get('window') === '30d' ? 30 : 7,
    );
  const m = await currentMember(db, t, u);
  if (method === 'GET') {
    if (path === '/v1/policy-pack' && m.kind === 'company')
      return { pack: await policy(db, ctx, t, u) };
    if (path === '/v1/evowork/models') {
      const rows = (
        await db.query(
          `SELECT p.id,p.display_name AS "displayName",p.provider,coalesce(m.upstream,p.upstream_model) AS "upstreamModel" FROM platform_models p left join tenant_models m on p.id=m.model_id and m.tenant_id=$2 WHERE p.enabled and p.kind='text' ORDER BY (p.id=coalesce($1,(select default_model from platform_config))) DESC,p.id`,
          [m.default_model, t],
        )
      ).rows;
      return {
        data: rows.map((row) => ({
          ...row,
          capabilities: {
            streaming: true,
            toolCalls: true,
            parallelToolCalls: false,
            reasoning: false,
            promptCache: false,
            imageInput: false,
            maxContextTokens: 8000,
          },
        })),
      };
    }
    if (path === '/v1/catalog')
      return {
        data: (
          await db.query(
            `SELECT p.id,p.display_name AS "displayName",p.kind,p.provider,coalesce(m.upstream,p.upstream_model) AS "upstreamModel" FROM platform_models p left join tenant_models m on p.id=m.model_id and m.tenant_id=$2 WHERE p.enabled ORDER BY (p.id=coalesce($1,(select default_model from platform_config))) DESC,p.id`,
            [m.default_model, t],
          )
        ).rows,
      };
    if (path === '/v1/quota') {
      const b = await balance(db, t);
      const used = Number(
        (
          await db.query(
            'SELECT credits_used FROM credit_user_monthly WHERE tenant_id=$1 AND user_id=$2 AND period_month=$3',
            [t, u, month()],
          )
        ).rows[0]?.credits_used ?? 0,
      );
      return {
        used,
        limit: used + Number(b.available),
        available: b.available,
        reserved: b.reserved,
      };
    }
    if (path === '/v1/devices')
      return {
        devices: (
          await db.query(
            'SELECT DISTINCT device_id AS "deviceId" FROM devices WHERE tenant_id=$1 AND user_id=$2 AND challenge IS NULL AND expires_at>now()',
            [t, u],
          )
        ).rows,
      };
  }
  if (method === 'POST' && path === '/v1/devices/revoke') {
    const deviceId = (body as { deviceId?: string })?.deviceId;
    check(typeof deviceId === 'string', 400, '设备无效');
    await db.query('DELETE FROM devices WHERE tenant_id=$1 AND user_id=$2 AND device_id=$3', [
      t,
      u,
      deviceId,
    ]);
    return { ok: true };
  }
  throw new Problem(404, '接口不存在');
}

export async function enterpriseServer(config: Config) {
  check(config.internalToken.length >= 32, 400, '内部服务令牌过短');
  check(new URL(config.businessHubUrl).protocol === 'https:', 400, '业务中心需要 HTTPS');
  const ctx = await migrate(config);
  await bootstrapOps(ctx);
  const limiter = createRateLimiter();
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (
        req.method === 'POST' &&
        (path.startsWith('/auth/') ||
          path.startsWith('/ops/v1/login') ||
          path === '/v1/oauth/token')
      ) {
        check(
          limiter.hit(path, clientIp(req), { windowMs: 60000, limit: 30 }).ok,
          429,
          '请求过多，请稍后重试',
        );
      }
      if (
        (path === '/v1/responses' && req.method === 'POST') ||
        path.startsWith('/v1/evowork/image-') ||
        path.startsWith('/v1/evowork/video-')
      ) {
        await modelProxy(ctx, req, res, path, () => read(req, 64 * 1024 * 1024));
        return;
      }
      const body = await read(req);
      const jobs: { run: () => Promise<void>; background: boolean }[] = [];
      const session = req.headers.cookie?.match(/(?:^|; *)ew_verify=([\w-]{43})(?:;|$)/)?.[1];
      const sid = session ?? token();
      if (
        !session &&
        req.method === 'POST' &&
        /^(?:\/auth\/v1\/(?:sms|account)|\/ops\/v1\/login|\/tenant\/v1\/(?:sms|members|invitations))/.test(
          path,
        )
      ) {
        res.setHeader(
          'Set-Cookie',
          'ew_verify=' +
            sid +
            '; Path=/; HttpOnly; SameSite=Strict; Max-Age=1800' +
            (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''),
        );
      }
      const scoped = {
        ...ctx,
        request: {
          session: digest(sid),
          ip: clientIp(req),
          after: (run: () => Promise<void>, background = false) => jobs.push({ run, background }),
        },
      };
      const result = await transaction(ctx.pool, (db) => dispatch(db, scoped, req, path, body));
      if (result instanceof Problem) throw result;
      for (const job of jobs) {
        const done = job
          .run()
          .catch(() => process.stderr.write('identity delivery status unknown\n'));
        if (!job.background) await done;
      }
      if (result instanceof ModelProbeTask) {
        const target = `${result.baseUrl.replace(/\/$/, '')}/models`;
        const safe = await assertUpstreamSafe(target, { allowPrivate: false });
        if (!safe.ok) {
          res.end(JSON.stringify({ ok: false, message: safe.message }));
          return;
        }
        const started = Date.now();
        try {
          const upstream = await (ctx.modelFetch ?? fetch)(safe.url, {
            redirect: 'error',
            headers: { authorization: `Bearer ${result.apiKey}` },
            signal: AbortSignal.timeout(8000),
          });
          const latencyMs = Date.now() - started;
          if (!upstream.ok) {
            res.end(
              JSON.stringify({
                ok: false,
                latencyMs,
                message: `上游返回 HTTP ${upstream.status}，请检查服务地址与 API Key`,
              }),
            );
            return;
          }
          const payload = (await upstream.json().catch(() => null)) as {
            data?: { id?: string }[];
          } | null;
          const models = (payload?.data ?? [])
            .map((row) => row?.id)
            .filter((item): item is string => typeof item === 'string')
            .sort();
          res.end(JSON.stringify({ ok: true, latencyMs, models }));
        } catch {
          res.end(
            JSON.stringify({
              ok: false,
              latencyMs: Date.now() - started,
              message: '无法连接该上游地址，请检查网络或服务地址',
            }),
          );
        }
        return;
      }
      if (result instanceof SmsQueryTask) {
        const state = await ctx.sms!.query(
          result.phone,
          result.bizId,
          result.sent,
          result.deliveryId,
        );
        if (state === 'delivered' || state === 'failed')
          await ctx.pool.query(
            "update sms_deliveries set state=$2,error_class=case when $2='failed' then 'delivery' end where id=$1 and state in ('accepted','unknown')",
            [result.deliveryId, state],
          );
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (result instanceof Investigation) {
        await result.handle(ctx, req, res, body);
        return;
      }
      if (result && 'transfer' in result && typeof result.transfer === 'string') {
        const transfer = result.transfer;
        const response = await fetch(new URL('/biz/v1/ledger', ctx.businessHubUrl), {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
          headers: {
            'Content-Type': 'application/json',
            Authorization: req.headers.authorization!,
          },
          body: JSON.stringify({
            op: 'handover',
            source: 'ui',
            key: transfer,
            input: { transfer },
          }),
        }).catch(() => null);
        check(response?.ok, 503, '已停用离职成员，业务移交待重试，请刷新成员管理');
        await ctx.pool.query(
          'update handovers set completed_at=now() where id=$1 and completed_at is null',
          [transfer],
        );
      }
      if (result && 'code' in result && result.code === 'BUDGET_PAUSED') res.statusCode = 402;
      res.end(JSON.stringify(result));
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const code = (e as { code?: string }).code;
      const err =
        e instanceof Problem
          ? e
          : e instanceof ZodError || e instanceof RangeError
            ? new Problem(400, '请检查输入内容')
            : code === '23505'
              ? new Problem(409, '记录或申请已存在')
              : code === '23503'
                ? new Problem(409, '请检查所属部门或先移出下级与成员')
                : new Problem(503, '服务暂时不可用');
      if (err.status === 503)
        process.stderr.write('identity request failed ' + (code ?? 'unknown') + '\n');
      res.statusCode = err.status;
      res.end(JSON.stringify({ error: { message: err.message } }));
    }
  });
  let sweeping = false;
  const timer = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    void reconcileUnknown(ctx)
      .then(() =>
        transaction(ctx.pool, async (db) => {
          // 有对账服务时仅由持有回查结果的任务释放，避免清理掉未领取或正在回查的批次。
          if (!ctx.lookupUsage) await releaseExpired(db);
          await db.query('DELETE FROM account_sessions WHERE expires_at<now()');
          await db.query('DELETE FROM devices WHERE expires_at<now()');
          await expireInvites(db);
          await db.query('delete from invitations where tenant_id is null and expires_at<now()');
          await db.query('delete from sms_challenges where expires_at<now()');
          await db.query('delete from ops_login_challenges where expires_at<now()');
          await db.query("delete from sms_limits where at_time<now()-interval '1 day'");
          await db.query(
            "delete from sms_deliveries where challenge_id is not null and created_at<now()-interval '7 days'",
          );
          await db.query(
            "update sms_deliveries set state='unknown',error_class='interrupted' where state='pending' and created_at<now()-interval '1 minute'",
          );
          await db.query(
            "DELETE FROM credit_reservations WHERE status IN ('settled','released') AND expires_at<now()-interval '6 days'",
          );
          return (
            await db.query(
              `update users u set warned_month=$1 from tenants t join tenant_credit_balances b on t.id=b.tenant_id join credit_user_monthly m on t.id=m.tenant_id and m.user_id=t.owner_user_id
      where u.email is not null and u.id=t.owner_user_id and t.kind='personal' and t.status='active' and m.period_month=$1 and not u.warn_opt_out and u.warned_month is distinct from $1 and m.credits_used>0 and m.credits_used>=4*(b.available+b.reserved)
      returning u.email,m.credits_used used,m.credits_used+b.available+b.reserved quota`,
              [month()],
            )
          ).rows;
        }),
      )
      .then((rows) => {
        for (const row of rows)
          sendMail(ctx.mailer, {
            template: 'quota-warn',
            to: row.email,
            used: Number(row.used),
            limit: Number(row.quota),
            unit: '积分',
          });
      })
      .catch(() => process.stderr.write('identity sweep failed\n'))
      .finally(() => {
        sweeping = false;
      });
  }, 60000);
  timer.unref();
  server.once('close', () => clearInterval(timer));
  return server;
}

export async function startEnterprise(connectionString: string) {
  const env = process.env;
  const required = (key: string) => {
    const value = env[key];
    if (!value) throw new Error('缺少环境变量 ' + key);
    return value;
  };
  const pool = new Pool({ connectionString });
  try {
    const sms = aliyunSms(env);
    const server = await enterpriseServer({
      ...(sms ? { sms } : {}),
      pool,
      ...investigationConfig(env),
      ...usageLookup(env),
      master: parseMasterKey(required('EVOWORK_IDENTITY_MASTER_KEY')),
      internalToken: required('EVOWORK_IDENTITY_INTERNAL_TOKEN'),
      businessHubUrl: required('EVOWORK_BUSINESS_HUB_URL'),
      consoleOrigin: new URL(required('EVOWORK_CONSOLE_ORIGIN')).origin,
      mailer: configuredMailer(env, required('EVOWORK_WEB_ORIGIN')),
      ...(env.EVOWORK_OPS_EMAIL
        ? {
            operator: {
              email: env.EVOWORK_OPS_EMAIL,
              password: required('EVOWORK_OPS_PASSWORD'),
              secret: required('EVOWORK_OPS_TOTP_SECRET'),
            },
          }
        : {}),
    });
    server.once('close', () => void pool.end());
    server.listen(Number(env.PORT ?? 8788), env.HOST ?? '127.0.0.1');
  } catch (e) {
    await pool.end();
    throw e;
  }
}
