import { createServer } from 'node:http';
import { bearer, verifyResourceToken, type PublicJwk } from '@evowork/account';
import type { Pool } from 'pg';
import { ZodError } from 'zod';
import { check, Fault, type Auth } from './domain.js';
import { transact } from './index.js';

export function identityReader(origin: string, internal: string) {
  const url = new URL(origin);
  if (
    (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) ||
    internal.length < 32
  )
    throw new Error('请配置身份服务地址和内网凭据');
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
  return async (jwt: string) => {
    const { keys } = (await read('/v1/jwks')) as { keys: PublicJwk[] };
    for (const jwk of keys) {
      const v = verifyResourceToken(jwt, { jwk, expectedKid: jwk.kid }, 'biz');
      if (!v.ok) {
        check(v.reason !== 'forbidden');
        continue;
      }
      const c = v.claims;
      check(c.aud === 'evowork-enterprise' && /^[\w-]+$/.test(c.tenant) && /^[\w-]+$/.test(c.sub));
      const a = (await read(
        '/internal/v1/authz/' +
          c.tenant +
          '/' +
          c.sub +
          '?device=' +
          encodeURIComponent(c.deviceId),
        internal,
      )) as Auth;
      check(c.tenant === a.tenantId && c.sub === a.userId);
      return a;
    }
    throw new Fault(401, '请重新登录企业空间');
  };
}
export function hubServer(
  pool: Pool,
  identity: (jwt: string) => Promise<Auth>,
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
              await transact(pool, await identity(jwt), {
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
      const result = await transact(pool, await identity(token), raw);
      res.end(JSON.stringify(result));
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
