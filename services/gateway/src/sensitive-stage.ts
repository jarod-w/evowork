/**
 * 网关侧敏感信息保护执行阶段与远程策略拉取（26 §3.3 / §3.5 / §9.2）。
 *
 * 两处用途：
 *   1. 云端 / 企业终端 `services/gateway`（`EVOWORK_AUTH_MODE=hosted`）：从 `identity` 内部接口
 *      拉取租户策略并做短 TTL 内存缓存，配合 `audit` 实现「先审计再仿真、先还原再审计」；
 *   2. 预留为本机网关（方案 A）挂载同一 `SensitiveStage` 接口的统一适配层。
 */

import { bearer, verifyAccessToken } from '@evowork/account';
import { errorFields, type Logger } from '@evowork/logging';
import {
  createMasterKeyProvider,
  createSensitiveStage,
  hexToBytes,
  parseSensitivePolicyConfig,
  type SensitivePolicyConfig,
  type SensitiveStage,
  type SensitiveStatsIncrement,
  type StreamRestorer,
} from '@evowork/sensitive';

import type { ResponsesEvent } from './protocol.js';

const DEFAULT_POLICY_TTL_MS = 30_000;

/**
 * 将 `runPipeline` 产出的 `ResponsesEvent` 异步流逐条还原为原值，在流结束时冲刷残留缓冲。
 */
export async function* restoreResponsesEvents(
  events: AsyncIterable<ResponsesEvent>,
  restorer: StreamRestorer,
): AsyncGenerator<ResponsesEvent> {
  for await (const event of events) {
    const emitted = restorer.processEvent(event as unknown as Record<string, unknown>);
    for (const out of emitted) {
      yield out as unknown as ResponsesEvent;
    }
  }
  for (const tail of restorer.flush()) {
    yield tail as unknown as ResponsesEvent;
  }
}

export interface RemoteSensitiveStageOptions {
  readonly identityOrigin: string;
  readonly internalToken: string;
  readonly masterKeyHex: string;
  readonly ttlMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly logger?: Logger | undefined;
}

/**
 * 云端 / 企业终端网关从 `identity` 拉取策略并上报聚合计数的 `SensitiveStage` 工厂。
 */
export function createRemoteSensitiveStage(options: RemoteSensitiveStageOptions): SensitiveStage {
  const fetchImpl = options.fetchImpl ?? fetch;
  const ttlMs = options.ttlMs ?? DEFAULT_POLICY_TTL_MS;
  const origin = options.identityOrigin.replace(/\/+$/, '');
  const cache = new Map<
    string,
    { readonly policy: SensitivePolicyConfig | undefined; readonly expiresAt: number }
  >();

  async function fetchPolicy(tenant: string): Promise<SensitivePolicyConfig | undefined> {
    const cached = cache.get(tenant);
    const now = Date.now();
    if (cached && now < cached.expiresAt) return cached.policy;

    const url = `${origin}/v1/internal/sensitive-policy?tenant=${encodeURIComponent(tenant)}`;
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { 'x-evowork-internal': options.internalToken },
    });
    if (!res.ok) {
      throw new Error(`拉取租户敏感信息策略失败（HTTP ${res.status}）`);
    }
    const body = (await res.json()) as { policy?: unknown };
    const policy =
      body.policy === null || body.policy === undefined
        ? undefined
        : parseSensitivePolicyConfig(body.policy);
    cache.set(tenant, { policy, expiresAt: now + ttlMs });
    return policy;
  }

  function pushStats(tenant: string, increments: readonly SensitiveStatsIncrement[]): void {
    if (increments.length === 0) return;
    const url = `${origin}/v1/internal/sensitive-stats`;
    void fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-evowork-internal': options.internalToken,
      },
      body: JSON.stringify({ tenant, increments }),
    }).catch((err: unknown) => {
      options.logger?.warn('gateway.sensitive.stats_failed', {
        tenantId: tenant,
        ...errorFields(err),
      });
    });
  }

  return createSensitiveStage({
    policyProvider: { getPolicy: fetchPolicy },
    keyProvider: createMasterKeyProvider(hexToBytes(options.masterKeyHex)),
    onStats: pushStats,
    onError: ({ tenant, failMode, error }) => {
      options.logger?.warn('gateway.sensitive.error', {
        tenantId: tenant,
        sensitiveAction: failMode === 'open' ? 'fail_open' : 'fail_closed',
        ...errorFields(error),
      });
    },
  });
}

/**
 * 按环境变量决定是否启用企业/云端终端网关的敏感信息保护阶段。
 * 本机网关（有 `EVOWORK_UPSTREAM_BASE_URL` 或非 `hosted` 鉴权模式）始终返回 `undefined`（方案 A 预留）。
 */
export function configuredGatewaySensitiveStage(
  env: NodeJS.ProcessEnv,
  logger?: Logger,
):
  | {
      readonly stage: SensitiveStage;
      readonly resolveActor: (
        auth: string | undefined,
      ) => { readonly tenant: string; readonly sub: string } | undefined;
    }
  | undefined {
  if (env.EVOWORK_UPSTREAM_BASE_URL || env.EVOWORK_AUTH_MODE !== 'hosted') return undefined;
  const identityOrigin = env.EVOWORK_IDENTITY_ORIGIN?.trim();
  const internalToken = env.EVOWORK_IDENTITY_INTERNAL_TOKEN?.trim();
  const masterKeyHex = env.EVOWORK_SENSITIVE_MASTER_KEY?.trim();
  const publicPem = env.EVOWORK_JWT_PUBLIC_PEM?.trim();
  if (!identityOrigin || !internalToken || !masterKeyHex || !publicPem) return undefined;

  const stage = createRemoteSensitiveStage({
    identityOrigin,
    internalToken,
    masterKeyHex,
    ...(logger ? { logger } : {}),
  });

  return {
    stage,
    resolveActor(auth) {
      const token = bearer(auth);
      if (!token) return undefined;
      const verified = verifyAccessToken(token, { publicPem });
      if (!verified.ok) return undefined;
      return { tenant: verified.claims.tenant, sub: verified.claims.sub };
    },
  };
}
