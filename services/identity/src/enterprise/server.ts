import { modelProxy } from './model-proxy.js';
import { createServer, type IncomingMessage } from 'node:http';
import { Pool } from 'pg';
import { ZodError } from 'zod';
import { bearer, timingSafeEqual, toJwks, verifyResourceToken } from '@evowork/account';
import { configuredMailer } from '../mailer.js';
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
import { operations } from './ops.js';
import { tenant } from './tenant.js';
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
  if (method === 'GET' && path === '/v1/jwks') return toJwks(ctx.keys);
  if (
    method === 'POST' &&
    (path.startsWith('/auth/v1/') || path === '/v1/oauth/token' || path === '/ops/v1/login')
  )
    return auth(db, ctx, path, body);
  const jwt = bearer(req.headers.authorization) ?? '';
  if (path.startsWith('/internal/v1/')) {
    check(!req.headers.origin && timingSafeEqual(jwt, ctx.internalToken));
    const target = /^\/internal\/v1\/authz\/([\w-]+)\/([\w-]+)$/.exec(path);
    if (method === 'GET' && target) {
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      return authorization(db, target[1]!, target[2]!);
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
  if (c.aud === 'evowork-ops') return operations(db, ctx, c, method, path, body);
  const { tenant: t, sub: u } = c;
  if (method === 'GET') await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  check(
    (
      await db.query(
        'SELECT 1 FROM devices WHERE tenant_id=$1 AND user_id=$2 AND device_id=$3 AND challenge IS NULL AND expires_at>now()',
        [t, u, c.deviceId],
      )
    ).rowCount,
    401,
    '设备已失效',
  );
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
    if (path === '/v1/catalog')
      return {
        data: (
          await db.query(
            `SELECT id,display_name AS "displayName",kind,provider,upstream_model AS "upstreamModel" FROM platform_models WHERE enabled ORDER BY (id=$1) DESC,id`,
            [m.default_model],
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
        (path.startsWith('/auth/') || path === '/ops/v1/login' || path === '/v1/oauth/token')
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
      const result = await transaction(ctx.pool, (db) => dispatch(db, ctx, req, path, body));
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
  const timer = setInterval(() => {
    void transaction(ctx.pool, async (db) => {
      const expired = await db.query(
        "SELECT tenant_id,user_id,request_id FROM credit_reservations WHERE status IN ('held','unknown') AND expires_at<now() ORDER BY tenant_id LIMIT 100",
      );
      for (const r of expired.rows)
        await finish(db, 'release', {
          tenantId: r.tenant_id,
          userId: r.user_id,
          requestId: r.request_id,
        });
      await db.query('DELETE FROM devices WHERE expires_at<now()');
      await db.query('DELETE FROM invitations WHERE expires_at<now()');
    }).catch(() => process.stderr.write('identity sweep failed\n'));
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
    const server = await enterpriseServer({
      pool,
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
