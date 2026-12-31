#!/usr/bin/env node
/**
 * 网关进程入口。
 *
 * 两种形态共用这一个入口（Q14）：
 *   · **云端统一托管**：密钥在我们的密钥管理里，`EVOWORK_GATEWAY_TOKENS` 由 identity 服务签发；
 *   · **企业私有部署包**：客户自持厂商密钥，`authenticate` 换成客户自己的实现或简单静态 token。
 *
 * 配置全部来自环境变量，**不读配置文件也不落盘任何密钥**（K6 / Q14）。
 * `.env` 在 `.gitignore` 里；容器里用 secret 挂载。
 */
import { localBudgets } from './budget-ref.js';
import { createLogger, errorFields, jsonLinesSink } from '@evowork/logging';

import { jwtAuth } from '@evowork/account';

import {
  createModelRegistryFrom,
  P0_MODELS,
  type CapabilityLookup,
  type ModelRegistryEntry,
} from './capabilities.js';
import {
  CUSTOM_MODELS_ENV,
  customModelConfig,
  MODEL_POLICY_ENV,
  parseCustomModels,
  parseModelPolicy,
  toRegistryEntry,
  type CustomModelSpec,
} from './custom-models.js';
import { mergeModelLayers, type ResolvedModel } from './layers.js';
import { DEFAULT_BASE_URL, PROVIDERS } from './providers/registry.js';
import type { ProviderConfig } from './providers/types.js';
import { createGatewayServer } from './server.js';
import { configuredAudit } from './audit-kafka.js';
import {
  HOSTED_IMAGE_MODELS_ENV,
  IMAGE_API_BASE,
  IMAGE_CONFIGS_ENV,
  parseHostedImageModels,
  parseImageModelProfiles,
  type ResolvedImageModelProfile,
} from './images.js';
import {
  createEphemeralVideoAssetStore,
  HOSTED_VIDEO_MODELS_ENV,
  parseHostedVideoModels,
  parseVideoModelProfiles,
  VIDEO_API_BASE,
  VIDEO_CONFIGS_ENV,
  type ResolvedVideoModelProfile,
} from './videos.js';
import { ttsBaseUrl, ttsProviderMode } from './tts.js';
import { configuredGatewaySensitiveStage } from './sensitive-stage.js';
import {
  ACCESS_JWT_ENV,
  AUTH_MODE_ENV,
  parseTenantModels,
  TENANT_MODELS_ENV,
  UPSTREAM_BASE_URL_ENV,
} from './tenant-models.js';

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * 数值型环境变量。**读不懂就当没给**，用默认值。
 *
 * 这几个变量全是超时，而 `Number('300s')` 是 `NaN`、`setTimeout(fn, NaN)` 立刻就跑 ——
 * 一个拼错的环境变量会把"五分钟超时"变成"每次请求立即中断"，
 * 而现场看到的只是"这台机器上模型全都用不了"。
 */
function numberEnv(name: string): number | undefined {
  const raw = env(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** 每家的密钥从环境变量取。**缺失的厂商不注册进模型表** —— 让它出现在下拉里再报错更糟。 */
const KEY_ENV: Readonly<Record<string, string>> = {
  deepseek: 'DEEPSEEK_API_KEY',
  moonshot: 'MOONSHOT_API_KEY',
  zhipu: 'ZHIPU_API_KEY',
  private: 'PRIVATE_MODEL_API_KEY',
};

const BASE_URL_ENV: Readonly<Record<string, string>> = {
  deepseek: 'DEEPSEEK_BASE_URL',
  moonshot: 'MOONSHOT_BASE_URL',
  zhipu: 'ZHIPU_BASE_URL',
  private: 'PRIVATE_MODEL_BASE_URL',
};

/**
 * 上游配置：**自定义模型一条一条地配，内置三家按厂商配**。
 *
 * 不能只按 `model.provider` 查：两条自定义模型可以都选 `private` 适配、
 * 却指向不同的 endpoint 与不同的密钥（11 §4.1 的"只能追加"就是这个场景）。
 * 按 provider 查的话，第二条会拿到第一条的地址和 key —— 而两者都是合法值，
 * 没有任何一层会报错，表现是"我加的模型答的是另一个模型的话"。
 */
export function buildConfigResolver(
  customs: readonly CustomModelSpec[] = [],
): (model: ModelRegistryEntry) => ProviderConfig {
  const byId = new Map(customs.map((spec) => [spec.id, spec]));
  return (model) => {
    const timeoutMs = numberEnv('GATEWAY_UPSTREAM_TIMEOUT_MS') ?? 300_000;
    const custom = byId.get(model.id);
    if (custom) return customModelConfig(custom, process.env, timeoutMs);
    const apiKey = env(KEY_ENV[model.provider] ?? '') ?? '';
    const baseUrl =
      env(BASE_URL_ENV[model.provider] ?? '') ?? DEFAULT_BASE_URL[model.provider] ?? '';
    return {
      baseUrl,
      apiKey,
      ...(env('PRIVATE_MODEL_AUTH_HEADER') && model.provider === 'private'
        ? { extraHeaders: { authorization: env('PRIVATE_MODEL_AUTH_HEADER') as string } }
        : {}),
      timeoutMs,
    };
  };
}

/** 只保留"密钥齐了"的模型（第①层：内置元数据**不自带凭据**，11 §4.1）。 */
export function availableModels(): ModelRegistryEntry[] {
  return P0_MODELS.filter((model) => Boolean(env(KEY_ENV[model.provider] ?? '')));
}

/** 第③层：宿主注入的自定义模型（元数据在一个 JSON 里，密钥各自一个变量）。 */
export function customModelSpecs(): {
  readonly specs: readonly CustomModelSpec[];
  readonly dropped: number;
} {
  return parseCustomModels(env(CUSTOM_MODELS_ENV));
}

/**
 * 「现在真的能选的模型」—— 这就是 `GET /v1/evowork/models` 会列出的那一份。
 *
 * **单独一个导出函数，是因为缺陷出在"组合"上而不是任何一半上。**
 * `availableModels()` 的过滤一直是对的（它有测试），`createModelRegistry` 的
 * `[...P0_MODELS, ...extra]` 也是对的（它有测试）—— 而把前者当后者的 `extra` 传进去，
 * 结果是没配密钥的厂商被原样加回来、且每条重复一次（2026-09-06 接下拉时实测到）。
 * 组合逻辑留在 `main()` 里的话，唯一能验它的方法是真起一个进程发一个请求。
 */
export function availableModelRegistry(): CapabilityLookup<ResolvedModel> {
  const { specs } = customModelSpecs();
  const policy = parseModelPolicy(env(MODEL_POLICY_ENV));
  const tenant = parseTenantModels(env(TENANT_MODELS_ENV));
  return createModelRegistryFrom(
    mergeModelLayers({
      builtin: env('EVOWORK_COMPANY_ONLY') === '1' ? [] : P0_MODELS,
      custom: env('EVOWORK_COMPANY_ONLY') === '1' ? [] : specs.map(toRegistryEntry),
      tenant: tenant.specs,
      policy: {
        disabledModelIds: policy.disabledModelIds,
        allowCustomModels: policy.allowCustomModels,
        ...(policy.reason ? { reason: policy.reason } : {}),
      },
      // 只有网关自己的进程环境知道哪家有密钥（F24 的决定性理由）
      builtinHasKey: (providerId) => Boolean(env(KEY_ENV[providerId] ?? '')),
    }),
  );
}

/**
 * 静态 token 鉴权（私有部署的默认）。云端托管形态下换成 identity 服务的校验。
 *
 * 用常量时间比较：token 校验的时序侧信道在这种薄服务上是真实存在的，而修它的成本是 3 行。
 */
export function staticTokenAuth(tokens: readonly string[]): (auth: string | undefined) => boolean {
  const expected = tokens.map((t) => `Bearer ${t}`);
  return (auth) => {
    if (!auth) return false;
    return expected.some((candidate) => timingSafeEqual(candidate, auth));
  };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function main(): void {
  /*
   * `Number('8787 ')` 能过，`Number('8787x')` 是 NaN —— 而 `listen(NaN)` 是**同步抛**
   * `ERR_SOCKET_BAD_PORT`（实测），不走下面那个 `server.on('error')`。
   * 于是一个拼错的 PORT 不会留下 `gateway.boot.bind_failed`，宿主只看到"启动后立刻退出"。
   */
  const port = numberEnv('PORT') ?? 8787;
  const host = env('HOST') ?? '127.0.0.1';
  const tokens = (env('EVOWORK_GATEWAY_TOKENS') ?? '').split(',').filter((t) => t.length > 0);

  const logger = createLogger({
    service: 'gateway',
    level: (env('LOG_LEVEL') as 'debug' | 'info' | 'warn' | 'error') ?? 'info',
    // 生产用 drop：日志不该让业务失败，而丢弃的方向永远是"少写"
    onViolation: 'drop',
    sink: jsonLinesSink((line) => process.stdout.write(`${line}\n`)),
    base: { appVersion: env('EVOWORK_VERSION') ?? '0.0.0' },
  });

  const { specs, dropped } = customModelSpecs();
  if (dropped > 0) {
    // 静默丢掉自定义模型 = 用户在设置页看到它、发过去说"未配置的模型"
    logger.warn('gateway.boot.custom_models_dropped', { itemCount: dropped });
  }
  const policy = parseModelPolicy(env(MODEL_POLICY_ENV));
  if (policy.malformed) {
    // 读不懂的策略包**按锁处理**（见 `parseModelPolicy`），但必须报出来
    logger.error('gateway.boot.policy_malformed', { reason: 'MALFORMED_MODEL_POLICY' });
  }
  const tenant = parseTenantModels(env(TENANT_MODELS_ENV));
  if (tenant.dropped > 0) {
    logger.warn('gateway.boot.tenant_models_dropped', { itemCount: tenant.dropped });
  }
  const accessJwt = env(ACCESS_JWT_ENV) ?? '';
  const upstreamBaseUrl = env(UPSTREAM_BASE_URL_ENV) ?? '';
  const canForward = accessJwt !== '' && upstreamBaseUrl !== '';
  const imageProfilesParsed = parseImageModelProfiles(env(IMAGE_CONFIGS_ENV));
  if (imageProfilesParsed.dropped > 0) {
    logger.warn('gateway.boot.custom_models_dropped', {
      itemCount: imageProfilesParsed.dropped,
    });
  }
  const hostedImageParsed = parseHostedImageModels(env(HOSTED_IMAGE_MODELS_ENV));
  if (hostedImageParsed.dropped > 0) {
    logger.warn('gateway.boot.tenant_models_dropped', {
      itemCount: hostedImageParsed.dropped,
    });
  }
  const resolvedImageProfiles: ResolvedImageModelProfile[] = imageProfilesParsed.specs.map(
    (spec) => ({
      ...spec,
      apiKey: env(spec.keyEnv) ?? '',
    }),
  );
  const videoProfilesParsed = parseVideoModelProfiles(env(VIDEO_CONFIGS_ENV));
  if (videoProfilesParsed.dropped > 0) {
    logger.warn('gateway.boot.custom_models_dropped', {
      itemCount: videoProfilesParsed.dropped,
    });
  }
  const hostedVideoParsed = parseHostedVideoModels(env(HOSTED_VIDEO_MODELS_ENV));
  if (hostedVideoParsed.dropped > 0) {
    logger.warn('gateway.boot.tenant_models_dropped', {
      itemCount: hostedVideoParsed.dropped,
    });
  }
  const resolvedVideoProfiles: ResolvedVideoModelProfile[] = videoProfilesParsed.specs.map(
    (spec) => ({
      ...spec,
      apiKey: env(spec.keyEnv) ?? '',
    }),
  );
  const models = availableModelRegistry().list();
  const imageApiKey = env('ARK_API_KEY') ?? '';
  const videoApiKey = env('ARK_VIDEO_API_KEY') ?? env('ARK_API_KEY') ?? '';
  const hasImageProvider =
    imageApiKey.length > 0 || resolvedImageProfiles.some((p) => p.apiKey.length > 0);
  const hasVideoProvider =
    videoApiKey.length > 0 || resolvedVideoProfiles.some((p) => p.apiKey.length > 0);
  if (models.length === 0 && !canForward && !hasImageProvider && !hasVideoProvider) {
    // 没有任何厂商密钥就别假装能服务：起一个"看起来正常但每次请求都失败"的网关，
    // 会让排查从"网关没配密钥"变成"模型为什么总是报错"
    logger.error('gateway.boot.no_models', { reason: 'NO_PROVIDER_KEYS' });
    process.exitCode = 1;
    return;
  }
  const authMode = env(AUTH_MODE_ENV) ?? 'local';
  const jwtPem = env('EVOWORK_JWT_PUBLIC_PEM');
  if (authMode === 'hosted' && !jwtPem) {
    logger.error('gateway.boot.no_jwks', { reason: 'NO_JWT_PUBLIC_PEM', authMode: 'hosted' });
    process.exitCode = 1;
    return;
  }
  if (authMode !== 'hosted' && tokens.length === 0) {
    logger.error('gateway.boot.no_tokens', { reason: 'NO_AUTH_TOKENS' });
    process.exitCode = 1;
    return;
  }

  /*
   * 两个超时的旋钮（默认值在 `server.ts` / `pipeline.ts` 里，**不在这儿抄一份**）：
   *   · `GATEWAY_SSE_HEARTBEAT_MS` —— 多久没往内核写东西就补一帧心跳
   *   · `GATEWAY_UPSTREAM_IDLE_MS` —— 上游安静多久算这条流死了
   * 留成环境变量是因为它们的合适值与上游厂商有关，而私有部署改不了我们的代码。
   */
  const heartbeatMs = numberEnv('GATEWAY_SSE_HEARTBEAT_MS');
  const upstreamIdleMs = numberEnv('GATEWAY_UPSTREAM_IDLE_MS');
  const maxBodyBytes = numberEnv('GATEWAY_MAX_BODY_BYTES');

  const hostedForward = upstreamBaseUrl ? { upstreamBaseUrl, accessJwt } : undefined;
  // 只有持有父进程 IPC 通道的桌面宿主能更新；不增加 HTTP 密钥入口。
  process.on('message', (message: unknown) => {
    if (!hostedForward || !message || typeof message !== 'object') return;
    const value = message as { type?: string; accessToken?: string };
    if (value.type === 'evowork-account-token' && typeof value.accessToken === 'string') {
      hostedForward.accessJwt = value.accessToken;
    }
  });
  const sensitive = configuredGatewaySensitiveStage(process.env, logger);
  const ttsMode = ttsProviderMode(env('VIDEO_TTS_MODE'));
  const ttsApiKey =
    env('VIDEO_TTS_API_KEY') ??
    (ttsMode === 'openai-compat' ? env('OPENAI_API_KEY') : undefined) ??
    env('ARK_VIDEO_API_KEY') ??
    env('ARK_API_KEY');
  const refDb = env('EVOWORK_BUDGET_DB');
  const budgets = refDb ? localBudgets(refDb) : undefined;
  const server = createGatewayServer({
    ...(budgets ? { budgetRef: budgets.resolve, billingApp: budgets.appFor } : {}),
    audit: configuredAudit(process.env),
    ...(sensitive
      ? { sensitive: sensitive.stage, resolveSensitiveActor: sensitive.resolveActor }
      : {}),
    onSensitiveSummary: (info) => {
      if (typeof process.send === 'function') {
        process.send({
          type: 'evowork-sensitive-summary',
          ...(info.threadId ? { threadId: info.threadId } : {}),
          summary: info.summary,
        });
      }
    },
    requireHostedRoute: Boolean(env('EVOWORK_AUDIT_DESKTOP_TENANT')),
    ...(hostedImageParsed.specs.length > 0
      ? {
          hostedImageModels: hostedImageParsed.specs,
          imageDenied: env('EVOWORK_DISABLE_IMAGE_GENERATION') === '1' || policy.malformed,
          imageDisabledModelIds: policy.disabledModelIds,
        }
      : {}),
    ...(hasImageProvider
      ? {
          imageProvider: {
            apiKey: imageApiKey,
            baseUrl: env('ARK_BASE_URL') ?? IMAGE_API_BASE,
            denied: env('EVOWORK_DISABLE_IMAGE_GENERATION') === '1' || policy.malformed,
            disabledModelIds: policy.disabledModelIds,
            ...(resolvedImageProfiles.length > 0 ? { profiles: resolvedImageProfiles } : {}),
          },
        }
      : {}),
    ...(hostedVideoParsed.specs.length > 0
      ? {
          hostedVideoModels: hostedVideoParsed.specs,
          videoDenied: env('EVOWORK_DISABLE_VIDEO_GENERATION') === '1' || policy.malformed,
          videoDisabledModelIds: policy.disabledModelIds,
        }
      : {}),
    ...(hasVideoProvider
      ? {
          videoProvider: {
            apiKey: videoApiKey,
            baseUrl: env('VIDEO_BASE_URL') ?? env('ARK_BASE_URL') ?? VIDEO_API_BASE,
            denied: env('EVOWORK_DISABLE_VIDEO_GENERATION') === '1' || policy.malformed,
            disabledModelIds: policy.disabledModelIds,
            ...(resolvedVideoProfiles.length > 0 ? { profiles: resolvedVideoProfiles } : {}),
            assetStore: createEphemeralVideoAssetStore(),
            ...(env('EVOWORK_VIDEO_ASSET_PUBLIC_BASE')
              ? { publicAssetBaseUrl: env('EVOWORK_VIDEO_ASSET_PUBLIC_BASE') }
              : {}),
            disableAssetRelay: env('EVOWORK_DISABLE_VIDEO_ASSET_RELAY') === '1',
          },
        }
      : {}),
    ...(ttsApiKey && env('EVOWORK_ENABLE_VIDEO_TTS') === '1'
      ? {
          ttsProvider: {
            mode: ttsMode,
            apiKey: ttsApiKey,
            baseUrl: ttsBaseUrl(env('VIDEO_TTS_BASE_URL'), ttsMode),
            ...(env('VIDEO_TTS_APP_ID') ? { appId: env('VIDEO_TTS_APP_ID') } : {}),
            ...(env('VIDEO_TTS_CLUSTER') ? { cluster: env('VIDEO_TTS_CLUSTER') } : {}),
            ...(env('VIDEO_TTS_RESOURCE_ID') ? { resourceId: env('VIDEO_TTS_RESOURCE_ID') } : {}),
            denied: env('EVOWORK_DISABLE_VIDEO_GENERATION') === '1' || policy.malformed,
          },
        }
      : {}),
    // 「真的能选的那一份」。**不要在这里重新组合** —— 见 `availableModelRegistry`
    models: createModelRegistryFrom(models),
    providers: PROVIDERS,
    configFor: buildConfigResolver(specs),
    logger,
    ...(heartbeatMs !== undefined ? { heartbeatMs } : {}),
    ...(upstreamIdleMs !== undefined ? { upstreamIdleMs } : {}),
    ...(maxBodyBytes !== undefined && maxBodyBytes > 0 ? { maxBodyBytes } : {}),
    authenticate:
      authMode === 'hosted' && jwtPem ? jwtAuth({ publicPem: jwtPem }) : staticTokenAuth(tokens),
    ...(hostedForward ? { hostedForward } : {}),
  });

  /*
   * 没人接 `error` 时，EADDRINUSE 是未捕获异常，进程照样以非 0 退出，
   * 但原因只留在 stderr 里。宿主只记字节数，不记内容，于是界面上只剩
   * 「启动后立刻退出了」。这里至少把错误码写进结构化日志。
   */
  if (budgets) server.once('close', budgets.close);
  server.on('error', (err: Error) => {
    logger.error('gateway.boot.bind_failed', errorFields(err));
    process.exit(1);
  });

  server.listen(port, host, () => {
    logger.info('gateway.boot.listening', {
      // 端口不是秘密，但也不是"内容"——它是合法的运维字段
      concurrency: models.length,
      platform: process.platform,
    });
  });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      logger.info('gateway.boot.shutdown', { reason: signal });
      /*
       * `server.close()` 要等现有连接结束才回调。内核那边的 keep-alive
       * 不关的话，这个进程就一直占着端口。先拆连接，再给一个硬超时。
       */
      const force = setTimeout(() => process.exit(0), 500);
      force.unref();
      server.closeAllConnections();
      server.close(() => process.exit(0));
    });
  }
}

// `node src/main.ts` 直接运行时启动；被 import 时不启动（测试要用上面几个导出）
if (process.argv[1]?.endsWith('main.ts') || process.argv[1]?.endsWith('main.js')) {
  main();
}
