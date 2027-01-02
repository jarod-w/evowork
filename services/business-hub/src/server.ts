import { createServer } from 'node:http';
import { bearer, verifyResourceToken, type PublicJwk } from '@evowork/account';
import type { Pool } from 'pg';
import { ZodError } from 'zod';
import { check, Fault, type Auth } from './domain.js';
import { isReadOp, transact } from './index.js';

const JWKS_CACHE_TTL_MS = 300_000;
const AUTHZ_READ_CACHE_TTL_MS = 30_000;
type AuthOptions = { readonly read?: boolean; readonly directory?: boolean };

export function identityReader(
  origin: string,
  internal: string,
  cacheTtlMs = AUTHZ_READ_CACHE_TTL_MS,
) {
  const url = new URL(origin);
  if (
    (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) ||
    internal.length < 32
  )
    throw new Error('请配置身份服务地址和内网凭据');
  let jwksCache: { keys: PublicJwk[]; expiresAt: number } | undefined;
  const authzCache = new Map<string, { auth: Auth; expiresAt: number }>();
  async function read(path: string, token?: string) {
    try {
      const res = await fetch(new URL(path, url), {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      if (res.status === 404) throw new Fault(403, '成员不可用');
      if (res.ok) return await res.json();
    } catch (e) {
      if (e instanceof Fault) throw e;
    }
    throw new Fault(503, '身份服务暂时不可用');
  }
  async function loadJwks(force = false) {
    const now = Date.now();
    if (!force && jwksCache && jwksCache.expiresAt > now) return jwksCache.keys;
    const { keys } = (await read('/v1/jwks')) as { keys: PublicJwk[] };
    jwksCache = { keys, expiresAt: now + JWKS_CACHE_TTL_MS };
    return keys;
  }
  return async (jwt: string, opts?: AuthOptions) => {
    let keys = await loadJwks(false);
    const verifyWith = (list: PublicJwk[]) => {
      for (const jwk of list) {
        const v = verifyResourceToken(jwt, { jwk, expectedKid: jwk.kid }, 'biz');
        if (v.ok) return v.claims;
        check(v.reason !== 'forbidden');
      }
      return undefined;
    };
    let c = verifyWith(keys);
    if (!c) {
      keys = await loadJwks(true);
      c = verifyWith(keys);
    }
    if (!c) throw new Fault(401, '请重新登录企业空间');
    check(c.aud === 'evowork-enterprise' && /^[\w-]+$/.test(c.tenant) && /^[\w-]+$/.test(c.sub));
    const cacheKey = `${c.tenant}:${c.sub}:${c.deviceId}`;
    // identity 与业务库分开部署。即使未收到变更通知，也必须先确认授权仍有效。
    // 点名查询单独取得当前可见成员，不复用或缓存姓名。
    const hit = opts?.read && !opts.directory ? authzCache.get(cacheKey) : undefined;
    const cached = hit && hit.expiresAt > Date.now() ? hit.auth : undefined;
    const params = new URLSearchParams({ device: c.deviceId, iat: String(c.iat) });
    if (opts?.directory) params.set('directory', '1');
    if (cached?.authz_version !== undefined)
      params.set('cachedVersion', String(cached.authz_version));
    const a = (await read(
      '/internal/v1/authz/' + c.tenant + '/' + c.sub + '?' + params,
      internal,
    )) as Auth | { unchanged: true; tenantId: string; userId: string; authz_version: number };
    check(c.tenant === a.tenantId && c.sub === a.userId);
    if ('unchanged' in a) {
      check(a.unchanged === true && cached && cached.authz_version === a.authz_version);
      return cached;
    }
    if (!opts?.directory && cacheTtlMs > 0 && Number.isInteger(a.authz_version)) {
      if (authzCache.size >= 1000) authzCache.delete(authzCache.keys().next().value!);
      authzCache.set(cacheKey, {
        auth: a,
        expiresAt: Date.now() + Math.min(cacheTtlMs, AUTHZ_READ_CACHE_TTL_MS),
      });
    }
    return a;
  };
}
export function hubServer(
  pool: Pool,
  identity: (jwt: string, opts?: AuthOptions) => Promise<Auth>,
  consoleOrigin?: string,
) {
  return createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    try {
      if (req.url === '/biz/v1/work/summary' && req.method === 'GET') {
        check(consoleOrigin && (!req.headers.origin || req.headers.origin === consoleOrigin));
        const jwt = bearer(req.headers.authorization);
        check(jwt, '需要企业账号', 401);
        res.end(
          JSON.stringify(
            (
              await transact(pool, await identity(jwt, { read: true }), {
                op: 'work_summary',
                source: 'ui',
                input: {},
              })
            ).summary,
          ),
        );
        return;
      }
      const work = req.url === '/biz/v1/work';
      const settings = work || req.url === '/biz/v1/costing';
      check(
        req.method === 'POST' &&
          (settings
            ? !!consoleOrigin && req.headers.origin === consoleOrigin
            : !req.headers.origin && req.url === '/biz/v1/ledger'),
      );
      const token = bearer(req.headers.authorization);
      check(token, '需要企业账号', 401);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        check(size <= 2097152, '请分批导入，每批最多 2 MB', 413);
        chunks.push(chunk);
      }
      const raw: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (settings)
        check(
          !!raw &&
            typeof raw === 'object' &&
            'op' in raw &&
            'source' in raw &&
            raw.source === 'ui' &&
            (work ? raw.op === 'work' : raw.op === 'policy' || raw.op === 'book_settings'),
        );
      const op =
        raw && typeof raw === 'object' && 'op' in raw && typeof raw.op === 'string' ? raw.op : '';
      const directory =
        (op === 'query_documents' || op === 'query_partner') &&
        !!raw &&
        typeof raw === 'object' &&
        'input' in raw &&
        !!raw.input &&
        typeof raw.input === 'object' &&
        'memberName' in raw.input;
      const auth = await identity(token, { read: isReadOp(op), directory });
      const result = await transact(pool, auth, raw);
      res.end(
        JSON.stringify(
          op.startsWith('query_') && auth.businessHistoryKey
            ? { ...result, businessHistoryKey: auth.businessHistoryKey }
            : result,
        ),
      );
    } catch (e) {
      const fault =
        e instanceof Fault
          ? e
          : e instanceof ZodError || e instanceof SyntaxError
            ? new Fault(400, '请检查字段、数量和税率')
            : new Fault(500, '业务操作失败，未完成的事务已回滚');
      res.statusCode = fault.status;
      res.end(JSON.stringify({ error: fault.message }));
    }
  });
}
