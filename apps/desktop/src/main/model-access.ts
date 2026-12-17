/**
 * 「模型接入」的本机状态机（M10a = 11 §4 的全部）。
 *
 * 它把四件此前散在各处、且**各自都是过渡方案**的事收拢到一处：
 *
 *   ① 厂商密钥       —— 从 `gateway.env`（明文）搬进 `secret-store.ts`（系统钥匙串）
 *   ② 网关访问令牌   —— 从 `gateway-token`（明文）搬进同一个密钥库
 *   ③ 拓扑（上游在哪）—— 从 `isLocalGateway(base_url)` 的 URL 反推改成 `app.toml` 的 `mode`（D11）
 *   ④ 有哪些模型     —— 从"硬编码三家 + 按密钥过滤"改成四层合并（11 §4.1）
 *
 * ## 为什么是一个模块而不是散在 `service-host.ts` 里
 *
 * 这四件事之间有**顺序与耦合**：拓扑决定要不要自签令牌；密钥与自定义模型一起
 * 决定网关子进程的环境；改任何一样都要重启网关再重拉目录。
 * 散在宿主里的话，"改一把密钥之后会发生什么"这条链路只能靠真跑一次来验，
 * 而它恰恰是用户在设置页每按一次保存都要走的那条。
 *
 * ## 密钥的流向（只有一个方向）
 *
 * ```
 * 渲染层（用户粘贴） ──IPC一次──▶ 主进程 ──safeStorage──▶ secrets.bin
 *                                    │
 *                                    └─解密─▶ 网关子进程的**进程环境**
 * ```
 *
 * **没有反向箭头**：`view()` 只给后四位，没有任何方法把明文交回渲染层
 * （11 §12 第 2 条）。网关只从进程环境读密钥，这条路径是现成的，全程不落明文盘。
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';

import {
  ACCESS_JWT_ENV,
  AUTO_COMPACT_TOKEN_CAP,
  CUSTOM_MODELS_ENV,
  DEFAULT_BASE_URL,
  encodeCustomModels,
  findKnownModel,
  knownContextEntries,
  MIN_CONTEXT_TOKENS,
  MODEL_POLICY_ENV,
  UPSTREAM_BASE_URL_ENV,
  validateCustomModel,
  type CustomModelSpec,
  type ProviderId,
} from '@evowork/gateway';
import type { Logger } from '@evowork/logging';

import type {
  CustomModelInput,
  CustomModelTestInput,
  CustomModelUpdateInput,
  KnownContextView,
  ModelAccessView,
  ModelCatalogResult,
  ModelProbeResult,
  ProviderKeyStateView,
  SaveProviderKeyInput,
} from '../shared/ipc.js';
import { resolveAppConfig, type GatewayMode } from './app-config.js';
import { ACCOUNT_SECRET_PREFIX, type AccountVault } from './account.js';
import {
  assignKeyEnv,
  capabilitiesFor,
  DEFAULT_CUSTOM_CAPABILITIES,
  readModelsFile,
  writeModelsFile,
  type CustomModelRecord,
} from './custom-models.js';
import { isLocalGateway } from './gateway-process.js';
import { parseGatewayEnv } from './gateway-env.js';
import { InvalidPrivateFileLink } from './private-file.js';
import {
  createSecretStore,
  migratePlaintextSecrets,
  NO_KEYRING_NOTICE,
  type SafeStorageLike,
  type SecretStore,
} from './secret-store.js';

/** 内置三家（Q16 的 P0 名单）。**顺序就是设置页与引导里的顺序**。 */
export const KEY_PROVIDERS: readonly {
  readonly id: string;
  readonly label: string;
  readonly env: string;
}[] = [
  { id: 'deepseek', label: 'DeepSeek', env: 'DEEPSEEK_API_KEY' },
  { id: 'moonshot', label: 'Kimi（Moonshot）', env: 'MOONSHOT_API_KEY' },
  { id: 'zhipu', label: 'GLM（智谱）', env: 'ZHIPU_API_KEY' },
];

/**
 * 「添加模型」弹窗里「查看文档」跳到哪（11 §4.4）。
 *
 * **白名单在主进程，渲染层只说 provider id**：让渲染层递 URL 等于给它开一个
 * "用系统浏览器打开任意地址"的口子。这是一条出网路径（用户点才发生），登记在 11 §6.3。
 * `private`（其他 OpenAI 兼容 endpoint）故意不在表里 —— 那是用户自己的机器，
 * 我们没有文档可跳，界面上那个链接会**禁用并说明原因**，不给一个点了没反应的链接。
 */
export const PROVIDER_DOCS_URL: Readonly<Record<string, string>> = Object.freeze({
  deepseek: 'https://api-docs.deepseek.com/',
  moonshot: 'https://platform.moonshot.cn/docs/api/chat',
  zhipu: 'https://open.bigmodel.cn/dev/api',
  openai: 'https://developers.openai.com/api/docs/quickstart',
});

/** 网关访问令牌在密钥库里的名字。与内核读的那个环境变量同名，少一次映射。 */
export const GATEWAY_TOKEN_SECRET = 'EVOWORK_GATEWAY_TOKEN';

/** `meta` 表里记"用户显式同意明文兜底"的键（11 §4.3）。 */
export const PLAINTEXT_FALLBACK_KEY = 'evowork.secrets.plaintext_fallback';

export interface ModelAccessDeps {
  readonly paths: {
    readonly home: string;
    readonly kernelHome: string;
    readonly secrets: string;
    readonly secretsPlain: string;
    readonly appConfig: string;
    readonly modelsFile: string;
    readonly gatewayEnv: string;
    readonly gatewayToken: string;
    readonly requirements: string;
  };
  readonly safeStorage?: SafeStorageLike | undefined;
  readonly logger?: Logger | undefined;
  /** 进程环境（开发时从终端起会带着 key，测试里注入） */
  readonly baseEnv: NodeJS.ProcessEnv;
  /** 内核 `config.toml` 里的 `base_url` —— **只在 `app.toml` 缺席时被看一眼**（D11） */
  readonly kernelBaseUrl: string;
  readonly readFlag: (key: string) => string | undefined;
  readonly writeFlag: (key: string, value: string) => void;
  /** 「测试连接」用的 fetch（测试里注入）。**只有那一个动作出网**，见 11 §6.3 */
  readonly fetchFn?: typeof fetch | undefined;
}

/** 第②层（企业覆盖）在本机的落点。M10c 接上签名下发通道时只换来源。 */
export interface LocalModelPolicy {
  readonly disabledModelIds: readonly string[];
  readonly allowCustomModels: boolean;
  readonly reason?: string | undefined;
}

/**
 * 从 `requirements.toml` 读第②层。
 *
 * **不新建下发通道**（11 §7）：策略包已经有一条通道（R11 的签名 → 校验 → 写
 * `requirements.toml`），模型锁定复用它。这里只读那一段：
 *
 * ```toml
 * [models]
 * disabled = ["evowork/glm-flash"]
 * allow_custom = false
 * reason = "..."
 * ```
 */
export function parseModelPolicyToml(text: string): LocalModelPolicy {
  let inSection = false;
  let disabled: string[] = [];
  let allowCustom = true;
  let reason: string | undefined;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      inSection = line === '[models]';
      continue;
    }
    if (!inSection) continue;
    const list = /^disabled\s*=\s*\[(.*)\]/.exec(line);
    if (list) {
      disabled = (list[1] ?? '')
        .split(',')
        .map((part) => part.trim().replace(/^["']|["']$/g, ''))
        .filter((part) => part !== '');
    }
    const allow = /^allow_custom\s*=\s*(true|false)/.exec(line);
    if (allow) allowCustom = allow[1] === 'true';
    const why = /^reason\s*=\s*["']([^"']*)["']/.exec(line);
    if (why?.[1]) reason = why[1];
  }
  return {
    disabledModelIds: disabled,
    allowCustomModels: allowCustom,
    ...(reason ? { reason } : {}),
  };
}

export interface ModelAccess {
  readonly mode: GatewayMode;
  /** 拓扑是被 URL 反推出来的（老装机）。宿主据此记一条日志 —— 静默反推在排查时看不见 */
  readonly inferredMode: boolean;
  readonly secretBackend: SecretStore['backend'];
  /** 本机网关该不该起。D11 之后恒为 true：内核 base_url 永远是 loopback */
  readonly runsLocalGateway: boolean;
  /** 默认模型的上游。`private` 时是客户机房那台；内核看不到这个值 */
  readonly upstreamBaseUrl: string;
  /** 网关访问令牌。本机网关常驻，没有就现签一个（用户不该知道有这么个东西） */
  token(): string | undefined;
  /** 网关子进程与内核的环境（密钥、自定义模型、策略）。**每次重启都重新算** */
  env(): NodeJS.ProcessEnv;
  /** 账号 refresh 与厂商密钥共用密钥库，由 `account.ts` 读写 */
  readonly accountVault: AccountVault;
  /**
   * 用户自己加的模型（元数据，**不含密钥**）。
   *
   * 给内核的模型目录要用它：内核不认识我们的任何模型，不告诉它上下文有多大，
   * 它就对**每一个**模型套用兜底的 272k（见 `ensureKernelModelCatalog`）。
   */
  customModels(): readonly CustomModelSpec[];
  /** 设置页要画的一切。`catalog` 由宿主刚拉的那一份传进来，不在这里再发一次请求 */
  view(catalog: ModelCatalogResult): ModelAccessView;
  saveProviderKey(input: SaveProviderKeyInput): boolean;
  clearProviderKey(providerId: string): boolean;
  addCustomModel(input: CustomModelInput): string | undefined;
  /** 批量添加自定义模型（全量校验后再落盘，网关只重起一次）。返回拒绝理由，`undefined` = 成功 */
  addCustomModels(inputs: readonly CustomModelInput[]): string | undefined;
  /** 改一条已存在的。返回拒绝的理由（一句给用户看的话），`undefined` = 改成功了 */
  updateCustomModel(input: CustomModelUpdateInput): string | undefined;
  removeCustomModel(id: string): boolean;
  /**
   * 保存之前的「测试连接」。**直接向上游发 GET /models**，不经本机网关 ——
   * 网关只认已经进过 env 的模型，而这一刻这条模型还不存在。
   */
  testCustomModel(input: CustomModelTestInput): Promise<ModelProbeResult>;
  /** 用户对"钥匙串不可用"的选择（11 §4.3）。选明文之后要重建密钥库 */
  setPlaintextFallback(accept: boolean): void;
}

export function createModelAccess(deps: ModelAccessDeps): ModelAccess {
  const { config, inferred } = resolveAppConfig({
    path: deps.paths.appConfig,
    kernelBaseUrl: deps.kernelBaseUrl,
    isLoopback: isLocalGateway,
  });

  let store = buildStore();
  let models = readModelsFile(deps.paths.modelsFile);
  if (models.dropped > 0) {
    // 静默丢掉 = 用户在文件里看到它、在设置页看不到它，且没有任何线索
    deps.logger?.warn('desktop.models_file.dropped', { itemCount: models.dropped });
  }

  function buildStore(): SecretStore {
    return createSecretStore({
      encryptedPath: deps.paths.secrets,
      plaintextPath: deps.paths.secretsPlain,
      ...(deps.safeStorage ? { safeStorage: deps.safeStorage } : {}),
      allowPlaintext: deps.readFlag(PLAINTEXT_FALLBACK_KEY) === '1',
      ...(deps.logger ? { logger: deps.logger } : {}),
    });
  }

  /*
   * 一次性迁移两个明文文件（见 `migratePlaintextSecrets`）。
   *
   * 白名单沿用 `gateway-env.ts` 的 `parseGatewayEnv` —— 那个文件由用户编辑，
   * 不能把任意 `PATH=` 灌进来，而这条纪律在搬进密钥库之后同样成立。
   */
  migratePlaintextSecrets({
    store,
    sources: [
      {
        path: deps.paths.gatewayEnv,
        values: existsSync(deps.paths.gatewayEnv)
          ? parseGatewayEnv(safeRead(deps.paths.gatewayEnv))
          : {},
      },
      {
        path: deps.paths.gatewayToken,
        values: existsSync(deps.paths.gatewayToken)
          ? {
              [GATEWAY_TOKEN_SECRET]:
                safeRead(deps.paths.gatewayToken).split('\n')[0]?.trim() ?? '',
            }
          : {},
      },
    ],
    ...(deps.logger ? { logger: deps.logger } : {}),
  });

  /**
   * 钥匙串不可用时的**旧明文文件回退**。
   *
   * 这一段是被一条测试逼出来的（`service-host.test.ts`「从访达启动也能拿到厂商密钥」）：
   * 迁移要求密钥库可用，而 Linux 上没有 keyring 时它不可用 —— 于是升级之后
   * 一台老机器会**静默失去所有已配置的密钥**，用户看到的是"一家密钥都没配"，
   * 而他的 `gateway.env` 明明还在那儿。
   *
   * 所以此时的处理是：**不迁移、不改名、继续读它**。这不违反"密钥不落明文盘" ——
   * 那条说的是我们不再**写**明文；已经在用户磁盘上的那个文件继续可用，
   * 而设置页会显示 11 §4.3 的那段话让他做选择（存明文 or 每次手填）。
   * 悄悄让产品不可用，比继续读一个用户自己创建的文件糟得多。
   */
  const legacyEnv: Record<string, string> = store.available
    ? {}
    : {
        ...(existsSync(deps.paths.gatewayEnv)
          ? parseGatewayEnv(safeRead(deps.paths.gatewayEnv))
          : {}),
        ...(existsSync(deps.paths.gatewayToken)
          ? {
              [GATEWAY_TOKEN_SECRET]:
                safeRead(deps.paths.gatewayToken).split('\n')[0]?.trim() ?? '',
            }
          : {}),
      };

  function readPolicy(): LocalModelPolicy {
    return existsSync(deps.paths.requirements)
      ? parseModelPolicyToml(safeRead(deps.paths.requirements))
      : { disabledModelIds: [], allowCustomModels: true };
  }

  const runsLocalGateway = true;
  const upstreamBaseUrl =
    config.mode === 'private' && config.upstreamBaseUrl
      ? config.upstreamBaseUrl
      : deps.kernelBaseUrl;

  function token(): string | undefined {
    // ① 进程环境优先（开发时从终端起、企业用 launchd 注入）
    const fromEnv = deps.baseEnv.EVOWORK_GATEWAY_TOKEN?.trim();
    if (fromEnv) return fromEnv;
    const stored = store.toEnv()[GATEWAY_TOKEN_SECRET]?.trim();
    if (stored) return stored;
    // 密钥库不可用时的旧文件（见 `legacyEnv`）。**不新签**：那会写不进去
    const legacy = legacyEnv[GATEWAY_TOKEN_SECRET]?.trim();
    if (legacy) return legacy;
    /*
     * ② 本机网关常驻（D11）：内核永远打 loopback，所以这里总是自签一把给内核用的
     * 静态 token。云端 JWT 是另一回事，走 `account.ts`，不写进这个密钥槽。
     */
    if (!store.available) return undefined;
    const minted = randomBytes(24).toString('base64url');
    if (!store.set(GATEWAY_TOKEN_SECRET, minted)) return undefined;
    deps.logger?.info('desktop.gateway_token.minted', {
      reason: 'LOCAL',
      secretStore: store.backend,
    });
    return minted;
  }

  function customSpecs(): readonly CustomModelSpec[] {
    return models.models;
  }

  function env(): NodeJS.ProcessEnv {
    const policy = readPolicy();
    const secrets = withoutAccountSecrets(store.toEnv());
    const specs = customSpecs();
    const localToken = token();
    const privateUpstream =
      config.mode === 'private' && config.upstreamBaseUrl ? config.upstreamBaseUrl : undefined;
    return {
      ...deps.baseEnv,
      // 旧明文文件（只在密钥库不可用时非空）—— 让密钥库里的值盖住它，见 `legacyEnv`
      ...legacyEnv,
      // 密钥：**解密之后只进子进程环境**，不落盘。账号 refresh 不在这里（见 withoutAccountSecrets）
      ...secrets,
      ...(specs.length > 0 ? { [CUSTOM_MODELS_ENV]: encodeCustomModels(specs) } : {}),
      [MODEL_POLICY_ENV]: JSON.stringify({
        disabledModelIds: policy.disabledModelIds,
        allowCustomModels: policy.allowCustomModels,
        ...(policy.reason ? { reason: policy.reason } : {}),
      }),
      ...(localToken ? { EVOWORK_GATEWAY_TOKEN: localToken } : {}),
      /*
       * D11：private 的上游在客户机房。内核已经改打 loopback，本机网关必须把
       * 这台机器原来直连的那把静态 token + URL 转发出去，否则老装机升级后
       * 一个模型都发不出。hosted 未登录不得写这两项（11 §12 第 14 条）。
       * 登录后 `account.gatewayInject` 会盖成 JWT + identity origin。
       */
      ...(privateUpstream ? { [UPSTREAM_BASE_URL_ENV]: privateUpstream } : {}),
      ...(privateUpstream && localToken ? { [ACCESS_JWT_ENV]: localToken } : {}),
    };
  }

  function providerStates(): readonly ProviderKeyStateView[] {
    const described = new Map(store.describe().map((d) => [d.name, d.last4]));
    return KEY_PROVIDERS.map((provider) => {
      const last4 =
        described.get(provider.env) ??
        envLast4(legacyEnv[provider.env]) ??
        envLast4(deps.baseEnv[provider.env]);
      return {
        id: provider.id,
        label: provider.label,
        saved: last4 !== undefined,
        ...(last4 !== undefined ? { last4 } : {}),
      };
    });
  }

  return {
    mode: config.mode,
    inferredMode: inferred,
    get secretBackend() {
      return store.backend;
    },
    runsLocalGateway,
    upstreamBaseUrl,
    token,
    env,
    /**
     * 用户自己加的模型（元数据，**不含密钥**）。
     *
     * 给内核的模型目录要用它（`ensureKernelModelCatalog`）：内核不认识我们的任何模型，
     * 不给它上下文大小就会对**每一个**模型套用兜底的 272k。
     */
    customModels: customSpecs,
    accountVault: {
      get: (name) => store.toEnv()[name] ?? legacyEnv[name],
      set: (name, value) => store.set(name, value),
      remove: (name) => store.remove(name),
    },

    view(catalog) {
      const policy = readPolicy();
      const described = new Map(store.describe().map((d) => [d.name, d.last4]));
      return {
        mode: config.mode,
        secretBackend: store.backend,
        // 有值 = 现在保存不了密钥，页面给两条并列的路（11 §4.3），**不替用户选**
        ...(store.available ? {} : { secretNotice: NO_KEYRING_NOTICE }),
        providers: providerStates(),
        customModels: models.models.map((model) => {
          const last4 = described.get(model.keyEnv);
          return {
            id: model.id,
            displayName: model.displayName,
            provider: model.provider,
            upstreamModel: model.upstreamModel,
            baseUrl: model.baseUrl,
            keySaved: last4 !== undefined,
            ...(last4 !== undefined ? { keyLast4: last4 } : {}),
            // 记录里的能力位读文件时已按表重算过（`capabilitiesFor`），这里就是实际生效的值
            maxContextTokens: model.capabilities.maxContextTokens,
            contextFromTable: findKnownModel(model.provider, model.upstreamModel) !== undefined,
          };
        }),
        knownContexts: KNOWN_CONTEXTS,
        contextPolicy: {
          defaultTokens: DEFAULT_CUSTOM_CAPABILITIES.maxContextTokens,
          minTokens: MIN_CONTEXT_TOKENS,
          autoCompactCap: AUTO_COMPACT_TOKEN_CAP,
        },
        models: catalog.models,
        modelsFilePath: displayPath(deps.paths.modelsFile),
        allowCustomModels: policy.allowCustomModels,
        ...(policy.allowCustomModels
          ? {}
          : {
              lockedReason:
                policy.reason ?? '你所在组织要求使用统一配置的模型，这台电脑上不能自己添加模型。',
            }),
        // 账号会话由 `account.ts` 叠上来。这里如实是未登录，避免本模块去出网。
        signedIn: false,
        ...(catalog.unavailable !== undefined ? { catalogUnavailable: catalog.unavailable } : {}),
        ...(catalog.reason !== undefined ? { catalogReason: catalog.reason } : {}),
      };
    },

    saveProviderKey(input) {
      const provider = KEY_PROVIDERS.find((p) => p.id === input.providerId);
      if (!provider) return false;
      return store.set(provider.env, input.apiKey);
    },

    clearProviderKey(providerId) {
      const provider = KEY_PROVIDERS.find((p) => p.id === providerId);
      if (!provider) return false;
      return store.remove(provider.env);
    },

    /** 返回**拒绝的理由**（一句给用户看的话），`undefined` = 加成功了。 */
    addCustomModel(input) {
      return this.addCustomModels([input]);
    },

    addCustomModels(inputs) {
      if (inputs.length === 0) return '至少填一个模型名称。';
      const policy = readPolicy();
      if (!policy.allowCustomModels) {
        return policy.reason ?? '你所在组织要求使用统一配置的模型，这台电脑上不能自己添加模型。';
      }
      const existingIds = new Set(models.models.map((m) => m.id));
      const batchIds = new Set<string>();
      for (const input of inputs) {
        const refusal = validateCustomModel(input) ?? contextRefusal(input.maxContextTokens);
        if (refusal) return refusal;
        if (existingIds.has(input.id)) {
          return `已经有一个叫「${input.id}」的模型了，换个 id 或先删掉它。`;
        }
        if (batchIds.has(input.id)) {
          return `列表里有重复的模型「${input.id}」。`;
        }
        batchIds.add(input.id);
        if (input.apiKey.trim() === '') return '填上这个 endpoint 的 API 密钥。';
      }
      if (!store.available) return NO_KEYRING_NOTICE;

      const working: CustomModelRecord[] = [...models.models];
      const keys: Record<string, string> = {};
      for (const input of inputs) {
        const keyEnv = assignKeyEnv(working);
        const record: CustomModelRecord = {
          id: input.id,
          displayName: (input.displayName ?? '').trim() || input.id,
          provider: input.provider as ProviderId,
          upstreamModel: input.upstreamModel,
          baseUrl: input.baseUrl,
          keyEnv,
          // 认得出来的型号按能力表，认不出来的才落到保守默认 + 调用方声明
          capabilities: capabilitiesFor(input.provider, input.upstreamModel, {
            ...(input.reasoning !== undefined ? { reasoning: input.reasoning } : {}),
            ...(input.imageInput !== undefined ? { imageInput: input.imageInput } : {}),
            ...(input.parallelToolCalls !== undefined
              ? { parallelToolCalls: input.parallelToolCalls }
              : {}),
            ...(input.promptCache !== undefined ? { promptCache: input.promptCache } : {}),
            ...(input.maxContextTokens !== undefined && input.maxContextTokens > 0
              ? { maxContextTokens: Math.floor(input.maxContextTokens) }
              : {}),
          }),
        };
        working.push(record);
        keys[keyEnv] = input.apiKey.trim();
      }

      try {
        if (!store.setManyWithCommit(keys, () => writeModelsFile(deps.paths.modelsFile, working))) {
          return NO_KEYRING_NOTICE;
        }
      } catch (error) {
        if (error instanceof InvalidPrivateFileLink) return error.message;
        return '保存失败，请检查系统密钥库和配置目录的写入权限后重试。';
      }
      models = { models: working, dropped: 0 };
      return undefined;
    },

    /**
     * 改一条已存在的（设置页每行的铅笔）。
     *
     * **原地覆盖，不是"删了再加"**：后者会换掉 `keyEnv` 槽位，而用户没重填密钥时
     * 那把旧密钥已经跟着 `removeCustomModel` 删了 —— 一次"改地址"会变成"模型没密钥了"。
     * 原地改也让 id 改名保持在一次写盘里：中途失败不会留下零条或两条。
     */
    updateCustomModel(input) {
      const policy = readPolicy();
      if (!policy.allowCustomModels) {
        return policy.reason ?? '你所在组织要求使用统一配置的模型，这台电脑上不能自己添加模型。';
      }
      const index = models.models.findIndex((m) => m.id === input.previousId);
      const target = models.models[index];
      if (index < 0 || !target) return '这条自定义模型已经不在了，刷新一下再试。';
      const refusal = validateCustomModel(input) ?? contextRefusal(input.maxContextTokens);
      if (refusal) return refusal;
      if (input.id !== input.previousId && models.models.some((m) => m.id === input.id)) {
        return `已经有一个叫「${input.id}」的模型了，换个名字或先删掉它。`;
      }
      const apiKey = (input.apiKey ?? '').trim();
      // 密钥缺席 = 沿用已存的那把。但"从来没存上过"时不能就这么放过：
      // 那样存下来的是一条看着正常、发过去 401 的模型（同 addCustomModel 的理由）
      if (
        apiKey === '' &&
        target.provider !== input.provider &&
        (target.provider === 'openai' || input.provider === 'openai')
      ) {
        return '切换供应商后请重新填写 API 密钥。';
      }
      if (apiKey === '' && !store.has(target.keyEnv)) {
        return '填上这个 endpoint 的 API 密钥。';
      }
      const record: CustomModelRecord = {
        ...target,
        id: input.id,
        displayName: (input.displayName ?? '').trim() || input.id,
        provider: input.provider as ProviderId,
        upstreamModel: input.upstreamModel,
        baseUrl: input.baseUrl,
        /*
         * **改了型号就重算能力位**，不能 `...target` 一路带过来。
         * 「把 `deepseek-v4-flash` 改成 `deepseek-flash`」是用户升级型号的常规动作，
         * 而沿用旧能力位的表现是：新型号能读图，界面上却仍然划着「读图」。
         * 反方向更糟 —— 从能读图的型号改到不能读图的，会留下一个标着能读图的模型。
         *
         * 旧能力位**只在型号没变时**当作用户声明沿用（只改地址 / 名字时，保住添加时声明过的值）。
         * 2026-10-05 之前这里无条件传 `target.capabilities`：改到表外型号时，旧型号的
         * 「能读图」和 **1M 上下文**整组被当成声明盖过保守默认 —— 上下文估大了，
         * 内核等不到压缩、厂商先拒。原测试没抓到，是因为它改到的型号恰好在能力表里。
         */
        capabilities: capabilitiesFor(input.provider, input.upstreamModel, {
          ...(input.provider === target.provider && input.upstreamModel === target.upstreamModel
            ? target.capabilities
            : {}),
          // 设置页「上下文大小」那一项（11 §4.4）。认得出的型号 `capabilitiesFor` 会按表覆盖
          ...(input.maxContextTokens !== undefined
            ? { maxContextTokens: Math.floor(input.maxContextTokens) }
            : {}),
        }),
      };
      const next = [...models.models];
      next[index] = record;
      // 切换供应商时配置写入失败，必须同时回滚密钥，避免旧地址拿到新密钥。
      const commit = () => writeModelsFile(deps.paths.modelsFile, next);
      try {
        if (apiKey === '') commit();
        else if (!store.setManyWithCommit({ [target.keyEnv]: apiKey }, commit))
          return NO_KEYRING_NOTICE;
      } catch (error) {
        if (error instanceof InvalidPrivateFileLink) return error.message;
        return '保存失败，请检查系统密钥库和配置目录的写入权限后重试。';
      }
      models = { models: next, dropped: 0 };
      return undefined;
    },

    async testCustomModel(input) {
      if (input.provider === 'openai' && input.baseUrl !== DEFAULT_BASE_URL.openai) {
        return { ok: false, message: '官方 API 只能使用官方地址。' };
      }
      const typed = (input.apiKey ?? '').trim();
      // 编辑态没重填密钥时用那条模型已存的那把 —— 明文只在主进程里出现
      const stored =
        typed === '' && input.modelId !== undefined
          ? (() => {
              const target = models.models.find((m) => m.id === input.modelId);
              // `toEnv()` 是主进程解密密钥的唯一入口（见 secret-store 的头注释）——
              // 不给这个模块加一个 `get(name)`：那正好是"把明文交给 UI"的形状
              if (
                !target ||
                (target.provider !== input.provider &&
                  (target.provider === 'openai' || input.provider === 'openai'))
              )
                return undefined;
              return store.toEnv()[target.keyEnv];
            })()
          : undefined;
      return testUpstreamModels({
        baseUrl: input.baseUrl,
        apiKey: typed !== '' ? typed : (stored ?? ''),
        ...(input.provider !== 'openai' && input.authHeader !== undefined
          ? { authHeader: input.authHeader }
          : {}),
        ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
      });
    },

    removeCustomModel(id) {
      const target = models.models.find((m) => m.id === id);
      if (!target) return false;
      const next = models.models.filter((m) => m.id !== id);
      writeModelsFile(deps.paths.modelsFile, next);
      models = { models: next, dropped: 0 };
      /*
       * **密钥跟着删。** 留着的话它会在 `assignKeyEnv` 复用槽位时变成
       * "新模型静默用了旧模型的密钥"（`assignKeyEnv` 因此不复用槽位，两道防线）。
       */
      store.remove(target.keyEnv);
      return true;
    },

    setPlaintextFallback(accept) {
      deps.writeFlag(PLAINTEXT_FALLBACK_KEY, accept ? '1' : '0');
      // 重建：backend 是建库时算出来的，不重建的话这个选择要等下次启动才生效
      store = buildStore();
      deps.logger?.info('desktop.secrets.fallback_choice', { secretStore: store.backend });
    },
  };
}

function safeRead(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

/**
 * 给用户看的路径：家目录缩成 `~`。
 *
 * 只做这一步替换 —— 设置页那一行的作用是"你加的东西写到哪去了"，
 * 一条 `/Users/someone/.evowork/models.toml` 读起来更像一条日志。
 * 家目录不在前缀里（`EVOWORK_HOME` 被指到别处）时**原样显示**，不硬拗成 `~`。
 */
/**
 * 设置页传来的上下文（11 §4.4）。缺席 = 不改；给了就必须进得了内核的模型目录 ——
 * 比 `MIN_CONTEXT_TOKENS` 小的不进目录，那条模型会回到内核兜底的 272k，等于把用户选的数换成一个大得多的。
 */
function contextRefusal(value: number | undefined): string | undefined {
  if (value === undefined) return undefined;
  return Number.isFinite(value) && Math.floor(value) >= MIN_CONTEXT_TOKENS
    ? undefined
    : `上下文至少填 ${MIN_CONTEXT_TOKENS.toLocaleString('en-US')} token。`;
}

/**
 * 能力表认得出的型号名 → 上下文与出处（`ModelAccessView.knownContexts`）。
 * 表是编译期常量，算一次就够。
 */
const KNOWN_CONTEXTS: readonly KnownContextView[] = knownContextEntries().map((entry) => ({
  provider: entry.provider,
  upstreamModel: entry.name,
  maxContextTokens: entry.maxContextTokens,
  source:
    (entry.measuredAt !== undefined ? `${entry.measuredAt} 实测` : '厂商文档，没实测') +
    (entry.name === entry.upstreamModel ? '' : `，旧名等同 ${entry.upstreamModel}`),
}));

function displayPath(path: string): string {
  const home = homedir();
  return home !== '' && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

function envLast4(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed !== '' ? trimmed.slice(-4) : undefined;
}

/** 账号 refresh 与厂商密钥共用密钥库，但不能进网关子进程环境。 */
function withoutAccountSecrets(env: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !key.startsWith(ACCOUNT_SECRET_PREFIX)),
  );
}

/** 上游 `/models` 名单的硬上限。下拉不能是无界的。 */
const UPSTREAM_MODELS_CAP = 200;

/**
 * 保存之前的「测试连接」（「添加模型」弹窗里 API Key 旁边那个按钮）。
 *
 * **它绕过本机网关直接打上游**，与 `probeModel` 是两条不同的路：网关只认已经进过
 * 它进程环境的模型，而这一刻这条模型还没保存。路径 `{baseUrl}/models` 与网关里
 * 各 provider 的 `DEFAULT_BASE_URL` 拼在一起（官方地址已经带 `/v1` 或 `/v4`）——
 * 拼法不一致的话，这里拉到了名单、真跑起来 404，比不测更糟。
 *
 * 不要求模型名：名单就是这一下要拉回来填进下拉的东西。GET 不消耗补全 token。
 *
 * **不回显上游响应体**：它可能带诊断信息与账号细节（同 `probeModel` 的纪律）。
 * 只把状态码翻成一句能指向下一步的话，外加解析出来的 id 列表。
 */
export async function testUpstreamModels(options: {
  readonly baseUrl: string;
  readonly apiKey: string;
  /** 自定义鉴权头（Q29 保留的配置项）。给了就整条覆盖 Authorization */
  readonly authHeader?: string | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<ModelProbeResult> {
  const endpointRefusal = validateUpstreamEndpoint(options.baseUrl);
  if (endpointRefusal) return { ok: false, message: endpointRefusal };
  if (options.apiKey.trim() === '') return { ok: false, message: '先填上 API Key 再测。' };

  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);
  try {
    const response = await fetchFn(`${options.baseUrl.replace(/\/$/, '')}/models`, {
      method: 'GET',
      ...(options.baseUrl === DEFAULT_BASE_URL.openai ? { redirect: 'error' } : {}),
      headers: {
        ...(options.authHeader
          ? { authorization: options.authHeader }
          : { authorization: `Bearer ${options.apiKey}` }),
        accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: `上游拒绝了这把密钥（${response.status}）。` };
    }
    if (response.status === 404) {
      return {
        ok: false,
        message: '上游没有 /models 列表（404）。请手动填写模型名，或检查 endpoint 地址。',
      };
    }
    if (response.status === 402 || response.status === 429) {
      return {
        ok: false,
        message: `密钥能过，但上游现在不接（${response.status}：余额或限流）。`,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        message: `没通：上游返回 ${response.status}。密钥不对或 endpoint 填错时都是这个结果。`,
      };
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return {
        ok: false,
        message: '密钥能过，但上游返回的不是模型列表。请手动填写模型名。',
      };
    }
    const models = parseOpenAiModelsList(payload);
    if (models === undefined) {
      return {
        ok: false,
        message: '密钥能过，但上游返回的不是模型列表。请手动填写模型名。',
      };
    }
    if (models.length === 0) {
      return { ok: true, message: '通了，但上游没有返回模型名。请手动填写。', models };
    }
    if (models.length >= UPSTREAM_MODELS_CAP) {
      return {
        ok: true,
        message: `通了：上游返回了 ${models.length} 个模型（已截断）。`,
        models,
      };
    }
    return { ok: true, message: `通了：上游返回了 ${models.length} 个模型。`, models };
  } catch {
    return { ok: false, message: '没通：连不上这个 endpoint，或者超时了。' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * OpenAI 兼容的 `{ data: [{ id }] }`。对不上就返回 `undefined`，不猜别的形状 ——
 * 猜错会把一串无关字段填进下拉，比空列表更糟。
 */
export function parseOpenAiModelsList(payload: unknown): string[] | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return undefined;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    const id = modelIdOf(item).trim();
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= UPSTREAM_MODELS_CAP) break;
  }
  return ids;
}

function modelIdOf(item: unknown): string {
  if (typeof item === 'string') return item;
  if (
    typeof item === 'object' &&
    item !== null &&
    typeof (item as { id?: unknown }).id === 'string'
  ) {
    return (item as { id: string }).id;
  }
  return '';
}

function validateUpstreamEndpoint(baseUrl: string): string | undefined {
  const trimmed = baseUrl.trim();
  if (trimmed === '') return '填上这个模型的 endpoint 地址。';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'endpoint 地址不是一个合法的 URL。';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'endpoint 只能是 http 或 https。';
  }
  return undefined;
}

/**
 * 从探针响应的头几帧里读出结论。
 *
 * 判据（与 `services/gateway/src/protocol.ts` 的 `EVENT` 一一对应）：
 *   · `response.failed`  → 没通，**用流里那句话**（它是网关写给用户看的中文）；
 *   · 任何内容事件       → 通了（模型真的开始说话了）；
 *   · `created` / 心跳   → 不算结论，继续读 —— 失败流也是以 `created` 开头的。
 *
 * 读不出结论就按"通了"处理：整条流都没有 `failed` 而请求又是 200，
 * 再苛刻下去就会把网络慢误报成密钥错。真正的上限是外面那个 abort 计时器。
 */
async function readProbeVerdict(response: Response): Promise<ModelProbeResult> {
  const body = response.body;
  if (!body) return { ok: true, message: '通了：这个模型现在可以用。' };
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  // 只读开头一小段：结论一定在前几帧，读多了就是在替用户烧 token
  const MAX_BYTES = 64 * 1024;
  let seen = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || seen > MAX_BYTES) break;
    if (!value) continue;
    seen += value.length;
    buffered += decoder.decode(value, { stream: true });
    let cut = buffered.indexOf('\n');
    while (cut >= 0) {
      const line = buffered.slice(0, cut).trim();
      buffered = buffered.slice(cut + 1);
      cut = buffered.indexOf('\n');
      const verdict = probeVerdictFromLine(line);
      if (verdict) {
        reader.releaseLock();
        return verdict;
      }
    }
  }
  reader.releaseLock();
  return { ok: true, message: '通了：这个模型现在可以用。' };
}

/** 一行 SSE → 结论。不是结论就返回 undefined。**导出是为了逐条测判据**。 */
export function probeVerdictFromLine(line: string): ModelProbeResult | undefined {
  if (!line.startsWith('data:')) return undefined;
  const payload = line.slice(5).trim();
  if (payload === '' || payload === '[DONE]') return undefined;
  let event: { type?: string; response?: { error?: { message?: string } } };
  try {
    event = JSON.parse(payload) as typeof event;
  } catch {
    return undefined;
  }
  if (event.type === 'response.failed') {
    const message = event.response?.error?.message;
    return {
      ok: false,
      message: message && message.trim() !== '' ? message : '没通：模型拒绝了这次调用。',
    };
  }
  // `created` 与心跳都不算数：失败流同样以 created 开头，心跳只说明连接活着
  if (event.type === 'response.created' || event.type === 'response.in_progress') return undefined;
  if (typeof event.type === 'string' && event.type.startsWith('response.')) {
    return { ok: true, message: '通了：这个模型现在可以用。' };
  }
  return undefined;
}

/**
 * 连通性检查（设置页的「检查」按钮）。
 *
 * **它真的发一次请求，而且要说清这一点**：只查"目录里有没有这个 id"证明不了
 * 密钥是对的 —— 而用户按这个按钮想知道的正是"我贴的 key 能不能用"。
 * 所以这里往网关发一个最小请求（一句 ping、一 token 输出上限），
 * 并在 UI 上写明"会消耗极少 token"。
 *
 * 失败**不显示原始响应体**：它可能带上游的诊断信息（11 §4.3 的同一条纪律）。
 */
export async function probeModel(options: {
  readonly baseUrl: string;
  readonly token: string | undefined;
  readonly modelId: string;
  readonly fetchFn?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<ModelProbeResult> {
  if (!options.token) {
    return { ok: false, message: '还没有网关访问令牌，检查不了。' };
  }
  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);
  try {
    const response = await fetchFn(`${options.baseUrl.replace(/\/$/, '')}/responses`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.token}`,
        'content-type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: options.modelId,
        input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'ping' }] }],
        stream: true,
      }),
    });
    if (response.status === 200) {
      /*
       * **200 不等于通了。**
       *
       * 网关把模型层面的失败放在**流里**（`response.failed`），HTTP 仍然是 200：
       * 密钥不对、模型不存在、上游断了，全都长这样。只看状态码的话，
       * 用户会拿到一句"通了"，然后在真实任务里失败 —— 这正是 CLAUDE.md §7
       * 说 `verify-provider.mjs` 时那句"只看状态码会判错"。
       * （网关补了心跳之后还多一种：上游一直不回话时，200 的响应头会先由心跳写出来。）
       *
       * 所以读到**第一帧有结论的事件**为止：`created` 与心跳都不算结论，
       * 因为失败流同样以 `created` 开头。读完就 cancel，不把整个回合烧完。
       */
      const verdict = await readProbeVerdict(response);
      await response.body?.cancel().catch(() => undefined);
      return verdict;
    }
    if (response.status === 401) {
      return { ok: false, message: '网关拒绝了访问令牌（401）。' };
    }
    if (response.status === 403) {
      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      // 403 是"被企业策略停用"，那句话本来就是给用户看的，原样透出
      return { ok: false, message: body.error?.message ?? '这个模型被策略停用了。' };
    }
    return {
      ok: false,
      message: `没通：网关返回 ${response.status}。密钥不对或上游地址填错时都是这个结果。`,
    };
  } catch {
    return { ok: false, message: '没通：连不上网关或上游超时。' };
  } finally {
    clearTimeout(timer);
  }
}
