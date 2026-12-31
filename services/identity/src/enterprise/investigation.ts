import { z } from 'zod';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { check, type Context } from './db.js';
import { modelProxy } from './model-proxy.js';
const query = z.strictObject({ id: z.string().min(1), reason: z.string().trim().min(1).max(1024) });
export class Investigation {
  constructor(
    readonly tenant: string,
    readonly who: string,
    readonly operation: string,
  ) {}
  async handle(ctx: Context, req: IncomingMessage, res: ServerResponse, raw: unknown) {
    const a = ctx.investigation;
    check(a && a.tenants.has(this.tenant), 403, '本企业未启用独立对话调阅服务');
    const skill =
      this.operation === 'extract'
        ? query
            .extend({
              confirmed: z.literal(true),
              model: z.string().min(1),
              material: z.string().trim().min(1).max(30000),
            })
            .parse(raw)
        : undefined;
    const q = skill
      ? { id: skill.id, reason: skill.reason }
      : this.operation === 'read'
        ? query.parse(raw)
        : raw;
    check(JSON.stringify(q).length <= 8192, 413, '查询条件过长');
    const response = await fetch('http://127.0.0.1:' + a.port + '/' + this.operation, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json', 'x-audit-token': a.token },
      body: JSON.stringify({ tenant: this.tenant, who: this.who, query: q }),
    });
    check(
      response.headers.get('content-type')?.startsWith('application/json'),
      503,
      '调阅服务不可用',
    );
    const result = await response.json();
    check(response.ok, response.status, '请检查独立调阅权限和留存期限');
    if (!skill) {
      res.end(JSON.stringify(result));
      return;
    }
    check(
      z.object({ authorized: z.literal(true) }).safeParse(result).success,
      403,
      '请先完成调阅并确认提炼授权',
    );
    check(a.gateway, 403, '未配置审计网关，无法提炼');
    await modelProxy(
      ctx,
      req,
      res,
      '/v1/responses',
      async () => ({ model: skill.model, input: [] }),
      { ...a.gateway, material: skill.material },
    );
  }
}
export function investigationConfig(env: NodeJS.ProcessEnv) {
  if (!env.EVOWORK_AUDIT_READER_TOKEN || !env.EVOWORK_AUDIT_TENANTS) return {};
  const origin = env.EVOWORK_AUDIT_GATEWAY_ORIGIN;
  const gateway =
    origin && env.EVOWORK_AUDIT_GATEWAY_TOKEN
      ? {
          origin: z.url({ protocol: /^https$/ }).parse(origin),
          token: z.string().min(32).parse(env.EVOWORK_AUDIT_GATEWAY_TOKEN),
        }
      : undefined;
  return {
    investigation: {
      tenants: new Set(
        env.EVOWORK_AUDIT_TENANTS.split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
      token: z.string().min(32).parse(env.EVOWORK_AUDIT_READER_TOKEN),
      port: z.coerce
        .number()
        .int()
        .positive()
        .max(65535)
        .parse(env.EVOWORK_AUDIT_READER_PORT ?? 8794),
      ...(gateway ? { gateway } : {}),
    },
  };
}
