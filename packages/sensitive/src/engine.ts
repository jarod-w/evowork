/**
 * 高层统一执行封装 `createSensitiveStage`（26 §3.3 / §3.5）。
 *
 * 屏蔽策略加载、规则编译缓存、failMode 降级与统计回调，
 * 同时服务方案 C（`services/identity`、`services/gateway` 云端模式）
 * 与预留的方案 A（`services/gateway` 本机模式）。
 */

import { compileRules, type CompiledRules } from './detectors.js';
import { createMemoryScanCache, maskResponsesRequest, statsIncrementsFromOutcome } from './mask.js';
import { createStreamRestorer } from './restore.js';
import type {
  ItemScanCache,
  MaskRequestOutcome,
  SensitiveKeyProvider,
  SensitivePolicyConfig,
  SensitivePolicyProvider,
  SensitiveStage,
  SensitiveStatsIncrement,
} from './types.js';

export interface CreateSensitiveStageOptions {
  readonly policyProvider: SensitivePolicyProvider;
  readonly keyProvider: SensitiveKeyProvider;
  readonly regexBudgetMs?: number | undefined;
  readonly scanCache?: ItemScanCache | undefined;
  readonly onStats?:
    ((tenant: string, increments: readonly SensitiveStatsIncrement[]) => void) | undefined;
  readonly onError?:
    | ((info: {
        readonly tenant: string;
        readonly failMode: 'closed' | 'open';
        readonly error: unknown;
      }) => void)
    | undefined;
}

export function createSensitiveStage(options: CreateSensitiveStageOptions): SensitiveStage {
  const scanCache = options.scanCache ?? createMemoryScanCache();
  // 按 tenant 缓存最新版本号的编译规则，规则变更时自动替换
  const compiledCache = new Map<
    string,
    { readonly version: number; readonly compiled: CompiledRules }
  >();

  function getCompiled(tenant: string, policy: SensitivePolicyConfig): CompiledRules {
    const cached = compiledCache.get(tenant);
    if (cached && cached.version === policy.version) {
      return cached.compiled;
    }
    const compiled = compileRules(policy);
    compiledCache.set(tenant, { version: policy.version, compiled });
    return compiled;
  }

  return {
    onStats: options.onStats,

    async maskRequest(request, ctx): Promise<MaskRequestOutcome> {
      let policy: SensitivePolicyConfig | undefined;
      try {
        policy = await options.policyProvider.getPolicy(ctx.tenant);
      } catch (error) {
        options.onError?.({ tenant: ctx.tenant, failMode: 'closed', error });
        return {
          blocked: true,
          reason: 'engine_error',
          errorCode: 'invalid_prompt',
          message: '敏感信息保护策略加载失败，按安全策略已阻止本次发送。请稍后重试或联系管理员。',
          summary: {
            surrogate: {},
            downgraded: {},
            masked: {},
            logged: {},
            totalProtected: 0,
          },
        };
      }

      if (!policy || !policy.enabled) {
        return {
          blocked: false,
          request,
          reverseMap: new Map(),
          summary: {
            surrogate: {},
            downgraded: {},
            masked: {},
            logged: {},
            totalProtected: 0,
          },
          sessionEphemeral: false,
        };
      }

      try {
        const compiled = getCompiled(ctx.tenant, policy);
        const outcome = maskResponsesRequest(
          request,
          {
            tenant: ctx.tenant,
            subject: ctx.subject,
            policy,
            keyProvider: options.keyProvider,
            regexBudgetMs: options.regexBudgetMs,
            scanCache,
          },
          compiled,
        );
        if (options.onStats) {
          const increments = statsIncrementsFromOutcome(policy.version, outcome);
          if (increments.length > 0) {
            options.onStats(ctx.tenant, increments);
          }
        }
        return outcome;
      } catch (error) {
        options.onError?.({ tenant: ctx.tenant, failMode: policy.failMode, error });
        if (policy.failMode === 'open') {
          return {
            blocked: false,
            request,
            reverseMap: new Map(),
            summary: {
              surrogate: {},
              downgraded: {},
              masked: {},
              logged: {},
              totalProtected: 0,
            },
            sessionEphemeral: false,
          };
        }
        return {
          blocked: true,
          reason: 'engine_error',
          errorCode: 'invalid_prompt',
          message: '敏感信息检测出现异常，按安全策略已阻止本次发送。请稍后重试或联系管理员。',
          summary: {
            surrogate: {},
            downgraded: {},
            masked: {},
            logged: {},
            totalProtected: 0,
          },
        };
      }
    },

    createRestorer(reverseMap) {
      return createStreamRestorer(reverseMap);
    },
  };
}
