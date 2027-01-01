import { createBrowserRouteHost } from './browser-route.js';
import { createDesktopMobileArtifactService } from './mobile-artifacts.js';
import {
  classifyAutomationNoticeEvent,
  createDesktopNotificationStore,
  createGatewayFormExtractors,
  createImageBboxCropper,
  createLocalOcrRunner,
  createPdfPagePreviewRenderer,
  createSensitiveOcrRedactor,
  createSpreadsheetFormWriter,
  createSpreadsheetTableReader,
  notifyRelayPush,
  notifyRelayRevoke,
} from './mobile-desktop-adapters.js';
import { createDesktopMobileFormEngine } from './mobile-forms.js';
import { createDesktopMobileHost, type DesktopMobileHost } from './mobile-host.js';
import { patchHostMcpServer, skillAllowsImplicit } from '@evowork/catalog';
import { desktopConversationAudit } from './conversation-audit.js';
import type { TrustedHubKey } from '@evowork/hub-protocol';
import { disposeSkillReviews } from './catalog-host.js';
import { migrateSkillMirrors } from './skill-storage.js';
import { AgentWorkspaceRunner } from '@evowork/kernel-adapter';
import { createSkillExtractionHost, patchSkillExtractionConfig } from './skill-extraction-host.js';
import { listMacOpenApps, openFileWithMacApp } from './open-with-apps.js';
import { ownerProjectOf } from '@evowork/projects';
import { inspectOcrBundle, installOcrBundle } from '@evowork/runtime-installer';
import { renderPdfPages } from '@evowork/ingest/pdf-pages.js';
import { verifyOcrRuntime } from '@evowork/ingest';
import { createAttachmentTextHost } from './attachment-text-host.js';
import { isDescendantPath } from './local-paths.js';
import { createLibraryHost, type LibraryHost } from './library-host.js';
import { parse as parseImageRequirements } from 'smol-toml';
import { createImageHost } from './image-host.js';
import { createVideoHost } from './video-host.js';
import { createCommunicationHost, patchCommunicationConfig } from './thread-communication-host.js';
import { createNextActionsHost, patchNextActionsConfig } from './next-actions-host.js';
import { createComputerUsePolicyReader } from './computer-use-policy.js';
import { patchComputerUseConfig } from './computer-use-config.js';
import { createComputerUseHost, type NativeHelper } from './computer-use-host.js';
import { createNativeHelper, readComputerUseRelease } from './computer-use-helper.js';
import { computerUseModelContext } from './computer-use-model.js';
/**
 * 本机服务宿主（09 §1）。
 *
 * Q1=A 之后所有东西都在用户机器上，而进程边界按**崩溃域隔离**划：
 *
 * ```
 * ┌─ evowork-desktop（Electron 主进程）───────────────────────────┐
 * │  · 窗口与渲染进程（UI，L4）                                   │
 * │  · 本机服务宿主（L3，同进程内的模块，**不再拆进程**）           │
 * │      scheduler · ingest · artifacts · policy · index         │
 * └───────┬──────────────────────────────────────────────────────┘
 *         │ stdio JSON-RPC v2
 * ┌───────▼──────────────┐
 * │ codex-app-server     │（内核，L1，常驻 1 个）
 * └──────────────────────┘
 * ```
 *
 * **五个本机服务不拆进程**（09 §1 的决策）：它们加起来的状态就是一个 sqlite 加几个 watcher，
 * 拆进程要多付 IPC、崩溃恢复、双向同步三份复杂度，收益为零。
 *
 * 这个文件本身**不 import electron**：Electron 的 `app` / `BrowserWindow` 由
 * `bootstrap.ts` 注入。这样宿主的接线逻辑能在测试里跑，而不必起一个 Electron ——
 * 否则"启动顺序对不对""崩溃后有没有恢复"这类问题只能靠手点。
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  statSync,
  realpathSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {
  copyFile,
  lstat,
  stat,
  open as openFile,
  readdir,
  readFile,
  realpath,
  writeFile,
} from 'node:fs/promises';
import { cpus, homedir, hostname, totalmem, userInfo } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';

import {
  buildKernelModelCatalog,
  P0_MODELS,
  parseTenantModels,
  TENANT_MODELS_ENV,
  toRegistryEntry,
  type CatalogSource,
} from '@evowork/gateway';
import {
  createAdapter,
  createSpawnLauncher,
  type Adapter,
  type ApprovalReply,
  type PendingApproval,
  type SessionNotice,
} from '@evowork/kernel-adapter';
import { createLogger, jsonLinesSink, type Logger } from '@evowork/logging';
/*
 * 并发上限的公式与"只能往下调"的规则**从 `@evowork/policy` 来**（10 §5.1），
 * 不在这里另写一份：设置页显示的数与闸门实际用的数必须是同一个，
 * 否则用户会看到"上限 3"而第 2 个任务就开始排队。
 */
import {
  applyUserPreference,
  computeConcurrencyLimit,
  KERNEL_PROMPT_RULES,
  classifyPath,
} from '@evowork/policy';
import { createIngest, createOfficeParser, detectKind, type IngestOutcome } from '@evowork/ingest';
import { BRAND } from '@evowork/tokens';
import { createShareFlow, createUploader, shareState } from '@evowork/artifacts';
import {
  createProjectRepo,
  createAuditRepo,
  createShareRepo,
  openStore,
  readMeta,
  writeMeta,
  type Store,
} from '@evowork/store';

import type {
  AccountActionResult,
  CustomModelInput,
  CustomModelTestInput,
  CustomModelUpdateInput,
  ModelAccessMutationResult,
  ModelAccessView,
  ModelCatalogResult,
  ModelProbeResult,
  PolicyPackStatusView,
  PreferencesInput,
  PreferencesView,
  RendererEvent,
  SaveProviderKeyInput,
  ComposerAttachmentView,
  ComposerReferenceView,
  AutomationMutationInput,
  ShareCreateInput,
  DeeplinkDelivery,
  ShareListView,
  ThreadShareInput,
  UpdateQuitImpactView,
} from '../shared/ipc.js';
import { nextFire } from '@evowork/scheduler';
import { businessLedgerHost } from './business-ledger-host.js';
import { applications, industryPack, type Command, type Reply } from '@evowork/industrial-runtime';
import { profileInfo, tenantCall, type Login } from './profile-host.js';
import { createAccountSession, originsFromEnv, REFRESH_SECRET, DEVICE_ID_KEY } from './account.js';
import type { DeeplinkLookup } from './deeplink.js';
import { ensureAuditLog, ingestAuditLog } from './audit-ingest.js';
import {
  GATEWAY_PORT_IN_USE_NOTICE,
  isLocalGateway,
  planLocalGateway,
  portOf,
  reclaimStaleGateway,
  startLocalGateway,
  type GatewayProcess,
  type ReclaimResult,
} from './gateway-process.js';
import {
  createModelAccess,
  probeModel,
  PROVIDER_DOCS_URL,
  type ModelAccess,
} from './model-access.js';
import { EMPTY_POLICY_VIEW, syncEnterprisePolicy, type PolicyPackView } from './policy-pack.js';
import {
  canStoreEnterpriseCredentials,
  NO_KEYRING_NOTICE,
  type SafeStorageLike,
} from './secret-store.js';
import { createLocalServices, type LocalServices } from './local-services.js';
import { createFileHost } from './file-host.js';
import { createMediaHost } from './media-host.js';
import { createTaskEnvironments } from './task-environments.js';
import {
  DEFAULT_GATEWAY_BASE_URL,
  fetchModelCatalog,
  parseGatewayBaseUrl,
  readGatewayBaseUrl,
  removeRetiredDefaultModel,
  rewriteEvoworkBaseUrl,
  waitUntilGatewayReady,
} from './model-catalog.js';
import {
  createEventTranslator,
  createRendererActions,
  fullAccessApprovalReply,
  toApprovalView,
  type RendererActions,
} from './renderer-bridge.js';
import {
  createFsCatalogPorts,
  reconcileCatalogKernelConfig,
  refreshOfficialConnectors,
} from './catalog-host.js';
import {
  createBundleFetch,
  createNodeHubPorts,
  readBundleAllowlist,
  readBundleManifest,
} from '@evowork/hub-client';
import { parseAllowlist } from '@evowork/catalog';
import { createOfficeLayoutPreview } from '@evowork/ingest';
import {
  OFFICIAL_HUB_NAME,
  officialHubDisabled,
  officialHubSource,
  offlineHubSource,
} from './hub-config.js';
import { refreshHub, type HubHostPorts } from './hub-host.js';
import { UPDATE_PUBLIC_KEYS } from './update-keys.js';
import * as updates from './update-check.js';
import { BUILTIN_CASES } from './showcase.js';

/** `~/.evowork/` 的布局（09 §7）。 */
export interface EvoworkPaths {
  readonly home: string;
  readonly db: string;
  readonly config: string;
  readonly requirements: string;
  readonly modes: string;
  readonly scenarios: string;
  readonly logs: string;
  /**
   * 网关访问令牌的**旧**明文文件。
   *
   * M10a 之后令牌也进密钥库（`model-access.ts` 的 `token()`）；这个路径只用于
   * 一次性迁移与"钥匙串不可用"那条回退路径。单独一个文件而不是写进 `config.toml`
   * 的理由仍然成立：那个文件是**内核的**配置，混进去等于让它承载我们的凭据。
   */
  readonly gatewayToken: string;
  /**
   * 厂商密钥的**旧**明文文件（`gateway-env.ts`）。
   *
   * M10a 之后它只被读一次：启动时导入密钥库，然后改名成 `gateway.env.migrated`
   * （见 `migratePlaintextSecrets`）。新装机器上它根本不存在。
   */
  readonly gatewayEnv: string;
  /** 密钥库（密文，`safeStorage`）。Q34=A 的落点 */
  readonly secrets: string;
  /** 明文兜底文件。**只在用户显式选择时才会被创建**（11 §4.3） */
  readonly secretsPlain: string;
  /** EvoWork 自己的配置（`mode` = 默认模型的上游在哪，D11）。**不是内核的 config.toml** */
  readonly appConfig: string;
  /** 自定义模型的元数据（第③层）。**里面没有密钥** */
  readonly modelsFile: string;
  /**
   * hook 写审计记录的 JSONL（10 §6）。
   *
   * 中间隔一个文件而不是让 hook 直接写库 —— 理由在 `audit-ingest.ts` 的头注释里，
   * 一句话是：hook 是内核起的短命子进程，与常驻的桌面进程抢 sqlite 写锁只会
   * 让审计被静默吞掉，而那正是审计最不该发生的失败方式。
   */
  readonly auditLog: string;
  /** 办公技能 `mark_artifact` 写入的 JSONL，由本机产物服务追加消费。 */
  readonly artifactLog: string;
  /**
   * 内核的家目录（`~/.evowork/kernel/`）。
   *
   * 宿主只知道"内核的家在这儿"，**不知道那个环境变量叫什么** ——
   * 那是适配层的知识（见 `createSpawnLauncher` 的头注释：这条边界是被 lint 规则纠正出来的）。
   */
  readonly kernelHome: string;
}

/** 13 §4.4：每小时一次（条件请求，没变化只回一个 304）。 */
const HUB_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
/** 在线升级的自动检查每小时醒一次；真正发不发请求由 `checkForUpdate('auto')` 按 24 小时与开关判 */
const UPDATE_WAKE_INTERVAL_MS = 60 * 60 * 1000;

export function resolvePaths(root = join(homedir(), '.evowork')): EvoworkPaths {
  return {
    home: root,
    db: join(root, 'evowork.db'),
    config: join(root, 'config.toml'),
    requirements: join(root, 'requirements.toml'),
    modes: join(root, 'modes'),
    scenarios: join(root, 'scenarios'),
    logs: join(root, 'logs'),
    gatewayToken: join(root, 'gateway-token'),
    gatewayEnv: join(root, 'gateway.env'),
    secrets: join(root, 'secrets.bin'),
    secretsPlain: join(root, 'secrets.plain.json'),
    appConfig: join(root, 'app.toml'),
    modelsFile: join(root, 'models.toml'),
    auditLog: join(root, 'audit.jsonl'),
    artifactLog: join(root, 'artifacts.jsonl'),
    kernelHome: join(root, 'kernel'),
  };
}

/**
 * 建目录。**必须在开库与起内核之前**。
 *
 * 在此之前仓库里没有任何一处创建 `~/.evowork` —— 开发时它一直存在（是人手工建的），
 * 所以这条只在**干净机器上第一次运行**时表现出来，而那恰恰是用户走的那条路径。
 *
 * 两个依赖它的地方，失败方式都不指向原因：
 *
 *   · sqlite 库在 `~/.evowork/evowork.db`，父目录不存在时 `openStore` 直接抛；
 *   · **内核要求它的家目录已存在，它不会自己建** —— 2026-09-06 在 macOS 上对
 *     release 二进制实测：目录不存在时它往 stderr 打一行然后以退出码 1 结束。
 *     而我们默认丢弃内核 stderr（launcher.ts 里写了为什么），所以现象是
 *     "内核起不来，且什么都没说"。（那个环境变量叫什么是适配层的知识，
 *     这个文件里连提都不该提 —— service-host.test.ts 有一条测试在扫它。）
 *
 * `modes` / `scenarios` 不在这里建：它们是随产品分发的**内容**目录，
 * 读取方用 `existsSync` 兜底，凭空建一个空目录反而会掩盖"内容没装上"。
 */
export function ensurePaths(paths: EvoworkPaths): void {
  for (const dir of [paths.home, paths.logs, paths.kernelHome]) {
    mkdirSync(dir, { recursive: true });
  }
}

/**
 * 首次运行时把随包的配置模板装进**内核的**家目录。
 *
 * ## 为什么这一步不能省
 *
 * `config/config.toml.template` 里的 `[permissions.*]` 四个命名 profile 是
 * `thread/start` 的 `permissions` 参数唯一的解析依据（10 §2.2 / F5）。
 * 没有它，内核对**每一次**新建任务都回
 * `failed to load configuration: default_permissions requires a \`[permissions]\` table` ——
 * 而在 UI 上，那就是"回车之后什么都没发生"。
 *
 * ## 装到哪
 *
 * `paths.kernelHome/config.toml`，即 `~/.evowork/kernel/config.toml` —— 内核只读**它自己的
 * 家目录**下的配置。模板文件的头注释原先写的是 `~/.evowork/config.toml`，那是错的，已订正。
 * （宿主只知道"内核的家在这儿"，不知道那个环境变量叫什么 —— 那是适配层的知识，
 * 见 `EvoworkPaths.kernelHome`；service-host.test.ts 有一条测试在扫这件事。）
 *
 * **只在文件缺失时安装模板**；旧版产生的受管 MCP 重复表会先修复。企业会改这个文件（私有网关地址、锁死的权限档位），
 * 每次启动盖回去等于把他们的部署改回默认值。
 */
export function ensureKernelConfig(
  paths: EvoworkPaths,
  templatePath: string | undefined,
  ports = desktopCatalogPorts(paths),
  logger?: Logger,
): boolean {
  const path = join(paths.kernelHome, 'config.toml');
  const fromTemplate = !existsSync(path);
  const source = fromTemplate ? templatePath : path;
  if (!source || !existsSync(source)) return false;
  const original = readFileSync(source, 'utf8');
  const migrated = migrateKernelConfigText(original);
  const next = reconcileCatalogKernelConfig(ports, migrated.text, fromTemplate);
  if (fromTemplate || next !== original) {
    try {
      ports.writeText(path, next, true);
    } catch (error) {
      // Installing the template or repairing MCP is required before starting the kernel.
      if (fromTemplate || next !== migrated.text || !logger) throw error;
      logger.warn('desktop.kernel_config.migration_failed', { reason: 'IO' });
      return false;
    }
  }
  if (logger) {
    if (migrated.changed.retiredModel) {
      logger.info('desktop.kernel_config.retired_model_removed', {});
    }
    if (migrated.changed.multiAgentV2) {
      logger.info('desktop.kernel_config.multi_agent_v2_migrated', {});
    }
    if (migrated.changed.memories) {
      logger.info('desktop.kernel_config.memories_defaults_migrated', {});
    }
    if (migrated.changed.retries) logger.info('desktop.kernel_config.stream_retries_migrated', {});
    if (migrated.changed.defaultPermissions) {
      logger.info('desktop.kernel_config.default_permissions_added', {});
    }
    if (migrated.changed.bundledSkills) {
      logger.info('desktop.kernel_config.bundled_skills_disabled', {});
    }
    if (migrated.changed.chatgptBaseUrl) {
      logger.info('desktop.kernel_config.chatgpt_backend_disabled', {});
    }
  }
  return fromTemplate;
}

function desktopCatalogPorts(paths: EvoworkPaths, pluginsDir?: string) {
  return createFsCatalogPorts({
    pluginsDir: pluginsDir ?? join(paths.home, 'missing-plugins'),
    userRoot: paths.home,
    kernelHome: paths.kernelHome,
    // 用户机器上没有 node：随包的 browser 连接器用 Electron 自己跑（同 computer-use 的 cua_repl）。
    // 2026-10-02 之前这里没传，默认成了 `node`，信任之后在客户机器上起不来
    nodeCommand: process.execPath,
    nodeEnv: { ELECTRON_RUN_AS_NODE: '1' },
  });
}

/**
 * 给内核写一份模型目录，并把 `model_catalog_json` 指向它。
 *
 * **每次启动重写**，不做"只补缺失项"那一套：这个值是机器相关的绝对路径，
 * 而目录内容会随用户增删模型变化 —— 保留旧值只会让它指向一份过期的表。
 *
 * 为什么必须做这件事：内核不认识我们的任何模型（用户机器上的日志是
 * `Unknown model … This will use fallback model metadata.`），于是**每一个**模型都按
 * 兜底的 `context_window: 272_000` 对待，而压缩是按它的 90% 提前触发的（95% 是硬上限）。
 * 比它小的模型（例如 `models.toml` 里写着 128k 的表外模型）压缩永远等不到，厂商先拒；1M 的则浪费掉七成多。
 * 目录里还带着压缩点上限（`AUTO_COMPACT_TOKEN_CAP`，总纲 D2）。
 *
 * **生成不出来就什么都不写**：没有目录只是回到今天的行为，而一份坏目录会让内核
 * 拒绝加载整份配置 —— 那是所有任务都起不来。
 */
export function ensureKernelModelCatalog(
  paths: EvoworkPaths,
  models: readonly CatalogSource[],
  baseInstructions: string | undefined,
): boolean {
  const configPath = join(paths.kernelHome, 'config.toml');
  if (!existsSync(configPath) || baseInstructions === undefined) return false;
  const catalog = buildKernelModelCatalog(models, baseInstructions);
  if (!catalog) return false;
  const catalogPath = join(paths.kernelHome, 'model-catalog.json');
  writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
  const next = setRootKey(readFileSync(configPath, 'utf8'), 'model_catalog_json', catalogPath);
  writeFileSync(configPath, next, 'utf8');
  return true;
}

/**
 * 把 EvoWork 的 execpolicy 规则写进内核目录的 `rules/evowork.rules`（Q45 修订，10 §2.4）。
 *
 * **每次启动重写**：规则本体在 `services/policy`，升级必须立刻生效 —— 与模式指令
 * 「已存在不覆盖」那一套相反，这里没有企业会想保留的旧版本（企业自己的规则放同目录的别的文件，
 * 内核把 `rules/` 下的 `*.rules` 全部读进来）。同目录的 `default.rules` 是内核自己写的
 * （用户在审批卡上「加入白名单」时），不碰它。
 */
export function ensureKernelExecPolicyRules(paths: EvoworkPaths): string {
  const dir = join(paths.kernelHome, 'rules');
  mkdirSync(dir, { recursive: true });
  const target = join(dir, 'evowork.rules');
  writeFileSync(target, KERNEL_PROMPT_RULES, 'utf8');
  return target;
}

/**
 * 给内核预置一份**空的**精选插件快照（#23，K6 / K7）。
 *
 * 内核启动后会同步 OpenAI 精选插件市场：先 git、再 GitHub HTTP；两条都失败**且本机没有快照**时，
 * 回退到写死的 `chatgpt.com/backend-api/plugins/export/curated`，再按它给的地址去
 * `files.openai.com` 下载（`codex-rs/core-plugins/src/startup_sync.rs` 的
 * `sync_openai_plugins_repo_with_transport_overrides`）。这个地址不受 `chatgpt_base_url` 管，
 * 托管 requirements 只认 `/etc/codex/`，`features.plugins` 一关套件也没了 —— 配置层关不掉它。
 * 新装机器 + GitHub 不通（或各 30 秒超时），就会撞上。
 *
 * 内核判「已有快照」只看两个文件在不在（`has_local_curated_plugins_snapshot`），
 * 所以放一份空市场就能让它跳过那条回退。占位 sha 永远对不上远端，GitHub 通的时候照样整份换掉；
 * 这个市场在 `.tmp/` 下，`services/catalog` 本来就不让它进产品。
 *
 * **只补缺的，不覆盖**：内核同步下来的真快照不能被换回空的。
 */
export function ensureKernelCuratedSnapshot(paths: EvoworkPaths): boolean {
  const manifest = join(
    paths.kernelHome,
    '.tmp',
    'plugins',
    '.agents',
    'plugins',
    'marketplace.json',
  );
  const sha = join(paths.kernelHome, '.tmp', 'plugins.sha');
  let wrote = false;
  if (!existsSync(manifest)) {
    mkdirSync(dirname(manifest), { recursive: true });
    writeFileSync(manifest, `${JSON.stringify({ name: 'openai-curated', plugins: [] })}\n`, 'utf8');
    wrote = true;
  }
  if (!existsSync(sha)) {
    writeFileSync(sha, `${CURATED_SNAPSHOT_PLACEHOLDER_SHA}\n`, 'utf8');
    wrote = true;
  }
  return wrote;
}

/** 不是合法的提交号：内核拿它跟远端比永远不相等，GitHub 一通就会被真快照替换 */
export const CURATED_SNAPSHOT_PLACEHOLDER_SHA = 'evowork-empty-seed';

/** 装进内核的策略 hook：写在哪、每条的命令是什么（适配层据此只信任我们自己写的那几条）。 */
export interface KernelHooks {
  readonly sourcePath: string;
  readonly commands: readonly string[];
}

/** POSIX shell 的单引号转义：内核用 `$SHELL -lc` 跑 hook 命令，路径里有空格很常见 */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * 把随包的策略 hook（`plugins/hooks/evowork-policy`）装进内核目录的 `hooks.json`。
 *
 * ## 为什么需要它（2026-09-28 发现）
 *
 * 策略包写好、测好、随包打进去了，但**从没被内核加载过**：内核只从托管 requirements、
 * 配置层（内核目录的 `hooks.json` 或 `config.toml [hooks]`）与已安装插件里找 hook，
 * 而这三处都没有它。本机 `audit_log` 一行都没有，10 §2.3 的硬拦截（~/.ssh 等）也从没生效过 ——
 * 完全访问的确认框却一直写着「完全访问也不能绕过」。
 *
 * 托管 requirements 在 `/etc/codex/`（要管理员权限，且与机器上的 Codex CLI 共用），
 * 所以走用户配置层。那一层的 hook 要**被信任**才会跑：适配层启动时用 `hooks/list`
 * 找到这个文件里的条目并写入 trusted_hash（`trustBundledHooks`）。
 *
 * ## 两个"写错了不报错"
 *
 * - 文件是内核的 `HooksFile`：事件**必须包在 `hooks` 里**。放在顶层会被解析成空集并被静默丢掉。
 * - 配置层 hook 没有 `CLAUDE_PLUGIN_ROOT`（那只给插件），命令里要写绝对路径。
 *
 * 用 Electron 自己充当 node（`ELECTRON_RUN_AS_NODE=1`）：**用户机器上没有 node**。
 * 每次启动重写 —— App 挪了位置或升级之后，旧路径就指向不存在的文件。
 * Windows 通过系统 PowerShell 包装 UTF-8 管道与真实退出码；这不改变 U5 隔离结论。
 */
export function ensureKernelHooks(
  paths: EvoworkPaths,
  input: { readonly pluginsDir: string; readonly execPath: string },
): KernelHooks | undefined {
  const target = join(paths.kernelHome, 'hooks.json');
  const pluginRoot = join(input.pluginsDir, 'hooks', 'evowork-policy');
  const manifestPath = join(pluginRoot, 'hooks.json');
  if (!existsSync(manifestPath)) return undefined;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    readonly hooks?: Record<
      string,
      readonly {
        readonly matcher?: string;
        readonly hooks: readonly { readonly command: string }[];
      }[]
    >;
  };
  const commands: string[] = [];
  const hooks = Object.fromEntries(
    Object.entries(manifest.hooks ?? {}).map(([event, groups]) => [
      event,
      groups.map((group) => ({
        ...(group.matcher !== undefined ? { matcher: group.matcher } : {}),
        hooks: group.hooks.map((hook) => {
          const script = hook.command.replace(/^node \$\{CLAUDE_PLUGIN_ROOT\}\//, '');
          const scriptPath = join(pluginRoot, script);
          const psQuote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
          const windowsScript = [
            "$ErrorActionPreference='Stop'",
            "$ProgressPreference='SilentlyContinue'",
            '$OutputEncoding = [Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
            "$env:ELECTRON_RUN_AS_NODE='1'",
            '[Console]::In.ReadToEnd() | & ' + psQuote(input.execPath) + ' ' + psQuote(scriptPath),
            'exit $LASTEXITCODE',
          ].join('\n');
          const windowsShell = join(
            process.env.SystemRoot ?? 'C:\\Windows',
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe',
          );
          // The native runner may use PowerShell or CMD. A bound absolute system
          // path needs no shell-specific invocation operator on either one.
          if (
            process.platform === 'win32' &&
            !/^[a-zA-Z]:[\\/][a-zA-Z0-9_./\\-]+$/.test(windowsShell)
          )
            throw new Error('Windows 策略 hook 的系统解释器路径不受支持。');
          const command =
            process.platform === 'win32'
              ? windowsShell +
                ' -NoLogo -NoProfile -NonInteractive -EncodedCommand ' +
                Buffer.from(windowsScript, 'utf16le').toString('base64')
              : `ELECTRON_RUN_AS_NODE=1 ${shellQuote(input.execPath)} ${shellQuote(scriptPath)}`;
          commands.push(command);
          return { type: 'command', command };
        }),
      })),
    ]),
  );
  if (commands.length === 0) return undefined;
  writeFileSync(
    target,
    `${JSON.stringify(
      {
        description:
          '由 EvoWork 生成，每次启动重写 —— 改这里不会留下来。来源：plugins/hooks/evowork-policy/hooks.json',
        hooks,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  return { sourcePath: target, commands };
}

/**
 * 设置一个 TOML **根键**。
 *
 * 根键必须出现在第一个 `[table]` 之前 —— TOML 进了表之后不能靠空行回到根，
 * 而写错的后果不是这一个键失效，是**内核判整份配置无效并回退默认值**
 * （`default_permissions` 就这么踩过一次，见 config.toml.template 的头注释）。
 */
function setRootKey(text: string, key: string, value: string): string {
  const lines = text.split(/\r?\n/);
  const kept = lines.filter((line) => !new RegExp(`^\\s*${key}\\s*=`).test(line));
  const firstTable = kept.findIndex((line) => /^\s*\[/.test(line));
  // TOML 的基本字符串与 JSON 同一套转义，Windows 路径里的反斜杠也能这么写
  const entry = `${key} = ${JSON.stringify(value)}`;
  if (firstTable < 0) kept.push(entry);
  else kept.splice(firstTable, 0, entry, '');
  return kept.join('\n');
}

// 原生可配置角色指引，避免默认协作提示宣称存在未提供的编排工具。
const MULTI_AGENT_V2_ROLE_HINTS = [
  [
    'root_agent_usage_hint_text',
    '<evowork_multi_agent_root>\n你负责当前主任务的协调、验证与用户交付。遵循当前多代理模式、用户授权和任务范围决定是否委派；子代理结果仍需核对。协作工具按当前工具目录中实际提供的名称直接调用；终端仅执行本机程序。各代理共享同一个工作目录和文件系统，修改立即互相可见，保留其他代理的改动。活动代理预算为4个（包含主代理）。等待协作结果时避免高频轮询，并保持必要的用户进度更新。完整历史派生继承父代理的模型与推理强度；只有用户或当前有效指令明确指定覆盖时才设置这些参数，并使用 fork_turns="none"。\n</evowork_multi_agent_root>',
  ],
  [
    'subagent_usage_hint_text',
    '<evowork_multi_agent_subagent>\n你负责父代理明确分配的子任务，围绕收到的目标和范围工作，完成后向父代理回报结果、证据和未解决项。遵循当前多代理模式与用户授权，不自行扩大范围。协作工具按当前工具目录中实际提供的名称直接调用；终端仅执行本机程序。各代理共享同一个工作目录和文件系统，修改立即互相可见，保留其他代理的改动。活动代理预算为4个（包含主代理）。等待协作结果时避免高频轮询，并保持必要的用户进度更新。完整历史派生继承父代理的模型与推理强度；只有用户或当前有效指令明确指定覆盖时才设置这些参数，并使用 fork_turns="none"。\n</evowork_multi_agent_subagent>',
  ],
] as const;

const MULTI_AGENT_V2_SETTINGS = [
  ['enabled', 'true'],
  ['max_concurrent_threads_per_session', '4'],
  ['wait_agent_enabled', 'true'],
  ['non_code_mode_only', 'false'],
] as const;

/**
 * 启动时对**已存在的**内核 `config.toml` 跑的整串迁移（`ensureKernelConfig` 不覆盖已有文件，
 * 所以老用户的配置只能靠这一串往前走）。
 *
 * 单独成一个函数，是为了让升级兼容测试（`test/upgrade-compat.test.ts`）跑的就是宿主跑的
 * 这一串，而不是测试里抄的一份 —— 抄的那份会在下一次有人往这里加一步时悄悄过期。
 */
export function migrateKernelConfigText(text: string): {
  readonly text: string;
  readonly changed: {
    readonly retiredModel: boolean;
    readonly multiAgentV2: boolean;
    readonly memories: boolean;
    readonly retries: boolean;
    readonly defaultPermissions: boolean;
    readonly bundledSkills: boolean;
    readonly chatgptBaseUrl: boolean;
  };
} {
  const retiredModel = removeRetiredDefaultModel(text);
  const multiAgentV2 = migrateMultiAgentV2Config(retiredModel.text);
  const memories = migrateMemoriesConfig(multiAgentV2.text);
  const retries = migrateStreamRetryBudget(memories.text);
  // 放在 multiAgentV2 之后：那一步先把「写错位置」的 default_permissions 挪回根，这里只补「根本没有」
  const defaultPermissions = migrateDefaultPermissions(retries.text);
  const bundledSkills = migrateBundledSkillsConfig(defaultPermissions.text);
  const chatgptBaseUrl = migrateChatgptBaseUrl(bundledSkills.text);
  return {
    text: chatgptBaseUrl.text,
    changed: {
      retiredModel: retiredModel.changed,
      multiAgentV2: multiAgentV2.changed,
      memories: memories.changed,
      retries: retries.changed,
      defaultPermissions: defaultPermissions.changed,
      bundledSkills: bundledSkills.changed,
      chatgptBaseUrl: chatgptBaseUrl.changed,
    },
  };
}

/** 模板里同一个值；理由写在模板与总纲「K6 登记：内核连 ChatGPT 后端」。 */
export const DISABLED_CHATGPT_BASE_URL = 'evowork-disabled://chatgpt-backend/';

/**
 * 给已有安装断掉内核连 ChatGPT 后端的请求（2026-10-22，K6 / K7）。
 *
 * 10-22 用发货内核与真实用户的配置复现：启动后调 `plugin/list`，内核向
 * `chatgpt.com/backend-api/plugins/featured` 发请求（401，已到达对方）。只改模板没用 ——
 * `ensureKernelConfig` 不覆盖已有文件，而这类请求在每台老机器上每次启动都会发。
 *
 * **文件里任何位置已经写了 `chatgpt_base_url` 就不动**：那是有人有意设的，我们不替他改；
 * 写在表里的那种也不挪（挪了就是改写一个我们不了解的值）。
 */
export function migrateChatgptBaseUrl(text: string): { text: string; changed: boolean } {
  if (text.split(/\r?\n/).some((line) => /^\s*chatgpt_base_url\s*=/.test(line))) {
    return { text, changed: false };
  }
  return { text: setRootKey(text, 'chatgpt_base_url', DISABLED_CHATGPT_BASE_URL), changed: true };
}

const BUNDLED_SKILLS_DEFAULTS = [['skills.bundled', 'enabled', 'false']] as const;

/**
 * 给已有安装关掉内核随带的系统技能（`skills/.system/`，2026-10-22，模板里有同一段的理由）。
 *
 * `$` 引用列表走 `skills/list`，看不到 `thread/start` 传的回合级覆盖 —— 只靠适配层那份，
 * 老用户的列表里会一直挂着 imagegen / skill-installer。
 *
 * **配置里已经以任何写法提到 `bundled` 就不动**：`[skills] bundled = { … }` 或
 * `skills.bundled.enabled = …` 之后再追加一个 `[skills.bundled]` 表是重复定义，
 * 内核会拒绝整份配置 —— 那是所有任务都起不来。企业显式写的值因此也不动
 * （回合里仍由适配层的 `DISABLE_SYSTEM_SKILLS_CONFIG` 关掉，K5）。
 */
export function migrateBundledSkillsConfig(text: string): { text: string; changed: boolean } {
  if (text.split(/\r?\n/).some((line) => /^\s*[^#]*\bbundled\b/.test(line))) {
    return { text, changed: false };
  }
  return ensureSectionDefaults(text, BUNDLED_SKILLS_DEFAULTS, { createMissingSection: true });
}

/**
 * 给 0.0.1 / 0.0.2 装出来的配置补上根键 `default_permissions`。
 *
 * 那两版的模板定义了 `[permissions.*]` 档位，却没有这个根键；而 `ensureKernelConfig`
 * 不覆盖已有文件，所以从那两版升上来的用户一直缺着它。现在的内核遇到这种配置
 * **不是回退默认值**：2026-10-02 拿真内核（`build/kernel/mac-arm64`）对迁移后的 0.0.2 配置实测，
 * `config/read`、`plugin/list`、`experimentalFeature/list`、`mcpServerStatus/list` 全部回
 * -32603 `config defines [permissions] profiles but does not set default_permissions`；
 * 不带 `permissions` 的 `thread/start` 回 -32600。建任务之所以还能用，只是因为适配层每次都显式传了
 * `permissions` —— 插件页因此是空的，而桥接层把错误吞成了空列表，谁也没看见。
 *
 * **只在我们自己的档位在时补**：`[permissions.evowork-workspace]` 是模板的默认档。企业改成了
 * 自己的档位、又没设根键的，我们不替他们选（那会把默认权限改成一个他们没写的档）。
 */
export function migrateDefaultPermissions(text: string): { text: string; changed: boolean } {
  const lines = text.split(/\r?\n/);
  const firstTable = lines.findIndex((line) => /^\s*\[/.test(line));
  const root = firstTable < 0 ? lines : lines.slice(0, firstTable);
  if (root.some((line) => /^\s*default_permissions\s*=/.test(line))) {
    return { text, changed: false };
  }
  if (!lines.some((line) => /^\s*\[permissions\.evowork-workspace\]\s*(?:#.*)?$/.test(line))) {
    return { text, changed: false };
  }
  return { text: setRootKey(text, 'default_permissions', 'evowork-workspace'), changed: true };
}

/**
 * 把已有安装定向迁移到内核 V2 协作协议。
 *
 * 不能靠更新模板：`ensureKernelConfig` 刻意不覆盖已有配置。这里仅修改
 * `features.multi_agent_v2`，保留企业网关、权限、hooks 与所有无关注释；旧版
 * `[features] multi_agent_v2 = false` 必须先移除，否则 TOML 里同名值与子表冲突。
 */
/** Mask multiline values while locating TOML tables; restore their original bytes afterwards. */
function protectMultilineToml(text: string): { text: string; restore: (value: string) => string } {
  const values: { marker: string; value: string }[] = [];
  let offset = 0;
  let copied = 0;
  let masked = '';
  while (offset < text.length) {
    const quote = text[offset];
    if (quote === '#') {
      const next = text.indexOf('\n', offset);
      offset = next < 0 ? text.length : next + 1;
      continue;
    }
    if (quote !== '"' && quote !== "'") {
      offset += 1;
      continue;
    }
    const multiline = text.startsWith(quote.repeat(3), offset);
    const delimiter = multiline ? quote.repeat(3) : quote;
    let end = offset + delimiter.length;
    let closed = false;
    while (end < text.length) {
      if (quote === '"' && text[end] === '\\') {
        end += 2;
        continue;
      }
      if (text.startsWith(delimiter, end)) {
        end += delimiter.length;
        if (multiline) for (let extra = 0; extra < 2 && text[end] === quote; extra += 1) end += 1;
        closed = true;
        break;
      }
      end += 1;
    }
    if (multiline && closed) {
      let marker = `__evowork_multiline_${values.length}__`;
      while (text.includes(marker)) marker += '_';
      values.push({ marker: JSON.stringify(marker), value: text.slice(offset, end) });
      masked += text.slice(copied, offset) + JSON.stringify(marker);
      copied = end;
    }
    offset = end;
  }
  masked += text.slice(copied);
  return {
    text: masked,
    restore: (value) =>
      values.reduce((result, item) => result.replace(item.marker, () => item.value), value),
  };
}

export function migrateMultiAgentV2Config(text: string): { text: string; changed: boolean } {
  const hadTrailingNewline = text.endsWith('\n');
  const protectedText = protectMultilineToml(text);
  const lines = protectedText.text.split(/\r?\n/);
  if (hadTrailingNewline) lines.pop();

  let currentSection = '';
  const withoutLegacy: string[] = [];
  const misplacedRootSettings: string[] = [];
  for (const line of lines) {
    const section = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (section !== null) currentSection = section[1]?.trim() ?? '';
    if (
      currentSection === 'features' &&
      /^\s*multi_agent_v2\s*=\s*(?:true|false)\s*(?:#.*)?$/.test(line)
    ) {
      continue;
    }
    if (currentSection !== '' && /^\s*(?:default_permissions|approval_policy)\s*=/.test(line)) {
      // 早期模板误以为空行会退出 TOML table；把这两个已存在的值原样移回根。
      misplacedRootSettings.push(line.trim());
      continue;
    }
    withoutLegacy.push(line);
  }

  if (misplacedRootSettings.length > 0) {
    const firstSection = withoutLegacy.findIndex((line) => /^\s*\[[^\]]+\]/.test(line));
    const insertion = firstSection < 0 ? withoutLegacy.length : firstSection;
    const rootKeys = new Set(
      withoutLegacy
        .slice(0, insertion)
        .flatMap((line) => /^\s*([a-z_]+)\s*=/.exec(line)?.[1] ?? []),
    );
    const settings = misplacedRootSettings.filter((line) => {
      const key = /^([a-z_]+)\s*=/.exec(line)?.[1];
      return key !== undefined && !rootKeys.has(key);
    });
    if (settings.length > 0) withoutLegacy.splice(insertion, 0, ...settings, '');
  }

  const sectionStart = withoutLegacy.findIndex((line) =>
    /^\s*\[features\.multi_agent_v2\]\s*(?:#.*)?$/.test(line),
  );
  if (sectionStart < 0) {
    while (withoutLegacy.at(-1)?.trim() === '') withoutLegacy.pop();
    if (withoutLegacy.length > 0) withoutLegacy.push('');
    withoutLegacy.push('[features.multi_agent_v2]');
    for (const [key, value] of MULTI_AGENT_V2_SETTINGS) withoutLegacy.push(`${key} = ${value}`);
    for (const [key, value] of MULTI_AGENT_V2_ROLE_HINTS)
      withoutLegacy.push(`${key} = ${JSON.stringify(value)}`);
  } else {
    let sectionEnd = withoutLegacy.length;
    for (let index = sectionStart + 1; index < withoutLegacy.length; index += 1) {
      if (/^\s*\[[^\]]+\]/.test(withoutLegacy[index] ?? '')) {
        sectionEnd = index;
        break;
      }
    }
    for (const [key, value] of MULTI_AGENT_V2_SETTINGS) {
      const keyPattern = new RegExp(`^\\s*${key}\\s*=`);
      const index = withoutLegacy.findIndex(
        (line, lineIndex) =>
          lineIndex > sectionStart && lineIndex < sectionEnd && keyPattern.test(line),
      );
      if (index >= 0) {
        withoutLegacy[index] = `${key} = ${value}`;
      } else {
        withoutLegacy.splice(sectionEnd, 0, `${key} = ${value}`);
        sectionEnd += 1;
      }
    }
  }

  // 角色文本只补缺省，显式定制（包括空字符串）保留。
  if (sectionStart >= 0) {
    let end = withoutLegacy.findIndex(
      (line, index) => index > sectionStart && /^\s*\[[^\]]+\]/.test(line),
    );
    if (end < 0) end = withoutLegacy.length;
    for (const [key, value] of MULTI_AGENT_V2_ROLE_HINTS) {
      if (
        !withoutLegacy
          .slice(sectionStart + 1, end)
          .some((line) => new RegExp(`^\\s*${key}\\s*=`).test(line))
      ) {
        withoutLegacy.splice(end++, 0, `${key} = ${JSON.stringify(value)}`);
      }
    }
  }

  const migrated = protectedText.restore(`${withoutLegacy.join('\n')}\n`);
  return { text: migrated, changed: migrated !== text };
}

const MEMORY_DEFAULTS = [
  ['features', 'memories', 'true'],
  ['features', 'external_agent_memory_import', 'true'],
  ['memories', 'use_memories', 'true'],
  ['memories', 'generate_memories', 'true'],
  ['memories', 'disable_on_external_context', 'true'],
] as const;

/**
 * 重试预算（2026-09-26）。**上游断了要自动重试，但不能试到天荒地老。**
 *
 * 内核默认重试 5 次（`model-provider-info/src/lib.rs:64`），而我们这条链路上
 * 一次重试的代价不是"再发一个 HTTP 请求"：**整段上下文会重新发给上游**，
 * 而"上游卡死"这一种还要先等满网关的看门狗（120 秒）才判定。
 * 5 次 × 120 秒 ≈ 十分钟 + 五倍 token；2 次是"抖一下能救回来"与
 * "别把用户和预算都耗光"之间的取舍（Q11）。
 */
const STREAM_RETRY_DEFAULTS = [['model_providers.evowork', 'stream_max_retries', '2']] as const;

/**
 * 给已有安装补上本地记忆默认值。
 *
 * 这里只补缺失项，用户或企业已经明确写下的 `false` 一律保留。`[features]` 必须
 * 插在 `[features.*]` 子表之前；把父表追加到子表之后会生成非法 TOML。
 */
export function migrateMemoriesConfig(text: string): { text: string; changed: boolean } {
  return ensureSectionDefaults(text, MEMORY_DEFAULTS, { createMissingSection: true });
}

/**
 * 给已有安装补上重试预算。
 *
 * **段不在就不补**（与记忆那条的区别）：没有 `[model_providers.evowork]` 说明这台机器
 * 指向的根本不是我们的网关（企业私有部署会改名），给它凭空造一个只有一个键的
 * provider 段，是往一份我们并不了解的配置里塞东西。
 *
 * 光改模板不行：`ensureKernelConfig` 刻意不覆盖已有配置，所以**已装的用户永远读不到新模板**
 * —— 这正是 F26 那次（`multi_agent_v2` 只改模板没修升级用户）的教训。
 */
export function migrateStreamRetryBudget(text: string): { text: string; changed: boolean } {
  return ensureSectionDefaults(text, STREAM_RETRY_DEFAULTS, { createMissingSection: false });
}

/**
 * 往 TOML 里补缺失的配置项。**只补缺失的，用户或企业显式写过的值一律不动。**
 *
 * 两条迁移共用它：抄第二份的代价不是多几十行，而是两份会慢慢长歪 ——
 * 比如一份修了"键已存在就跳过"，另一份没修，于是某台机器上企业的设置每次启动被改回默认。
 */
function ensureSectionDefaults(
  text: string,
  defaults: readonly (readonly [string, string, string])[],
  options: { readonly createMissingSection: boolean },
): { text: string; changed: boolean } {
  const hadTrailingNewline = text.endsWith('\n');
  const lines = text.split(/\r?\n/);
  if (hadTrailingNewline) lines.pop();
  let changed = false;

  for (const [sectionName, key, value] of defaults) {
    const sectionStart = lines.findIndex((line) => {
      const section = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
      return section?.[1]?.trim() === sectionName;
    });
    if (sectionStart < 0) {
      if (!options.createMissingSection) continue;
      const firstChild = lines.findIndex((line) =>
        new RegExp(`^\\s*\\[${sectionName.replace('.', '\\.')}\\.`).test(line),
      );
      const insertion = firstChild < 0 ? lines.length : firstChild;
      const block = [`[${sectionName}]`, `${key} = ${value}`, ''];
      if (insertion === lines.length && lines.at(-1)?.trim() !== '') block.unshift('');
      lines.splice(insertion, 0, ...block);
      changed = true;
      continue;
    }

    let sectionEnd = lines.length;
    for (let index = sectionStart + 1; index < lines.length; index += 1) {
      if (/^\s*\[[^\]]+\]/.test(lines[index] ?? '')) {
        sectionEnd = index;
        break;
      }
    }
    const keyPattern = new RegExp(`^\\s*${key}\\s*=`);
    if (lines.slice(sectionStart + 1, sectionEnd).some((line) => keyPattern.test(line))) continue;
    lines.splice(sectionEnd, 0, `${key} = ${value}`);
    changed = true;
  }

  let output = lines.join('\n');
  if (hadTrailingNewline) output += '\n';
  return { text: output, changed };
}

/**
 * 首次运行时把随包的**模式指令**装进 `~/.evowork/modes/`。
 *
 * ## 少了它会发生什么（K5 的实际破口）
 *
 * `config/modes/*.md` 描述的是 **Craft / Plan / Ask 怎么干活**，不是产品名。
 * 它们没被安装时 `developer_instructions` 为空 —— Craft 约束（先产物再解释、
 * 办公技能不要自己拼）不会进上下文。产品身份是另一层：`thread/start.baseInstructions`
 * （F25，见 `readBaseInstructions`）。2026-09-06 把两层当成一层修过，
 * 2026-09-07 证实只叠加 developer 指令盖不住系统底稿里的 Codex CLI。
 *
 * 逐个文件比对：企业可能只覆盖其中一份（比如 `ask.md`），整目录判断会让
 * 新增的模式文件永远装不进去。
 *
 * ## 升级：**没被改过的旧版换成新版，改过的保留**（2026-09-28）
 *
 * 以前是「已存在的不覆盖」，于是**模式指令的任何修订都到不了已装用户** —— 2026-09-28
 * 为外部测试 C3 / D3-3 改 `craft.md` 时才发现：改完只对新装机器生效。
 * 现在已装的文件若**逐字节等于我们发过的某一版**（`config/modes/shipped.json`），
 * 就说明没人动过它，换成新版；不等就是用户或企业改过，保留原样。
 */
export function ensureModeInstructions(paths: EvoworkPaths, configDir: string): number {
  const from = join(configDir, 'modes');
  if (!existsSync(from)) return 0;
  mkdirSync(paths.modes, { recursive: true });
  const shipped = readShippedModeVersions(from);
  let installed = 0;
  for (const name of readdirSync(from)) {
    if (!name.endsWith('.md')) continue;
    const source = join(from, name);
    const target = join(paths.modes, name);
    if (existsSync(target)) {
      const current = sha256Hex(readFileSync(target));
      const untouched = shipped[name]?.includes(current) ?? false;
      if (!untouched || current === sha256Hex(readFileSync(source))) continue;
    }
    copyFileSync(source, target);
    installed += 1;
  }
  return installed;
}

function sha256Hex(data: Buffer): string {
  // 已发布的模式以 LF 登记；Windows 检出或旧安装的 CRLF 不代表用户修改过内容。
  return createHash('sha256').update(data.toString('utf8').replaceAll('\r\n', '\n')).digest('hex');
}

/** 读不到或读坏了就当作「没有任何已知版本」：宁可不升级，也不覆盖一份可能被改过的文件 */
function readShippedModeVersions(modesDir: string): Readonly<Record<string, readonly string[]>> {
  try {
    const parsed = JSON.parse(readFileSync(join(modesDir, 'shipped.json'), 'utf8')) as {
      versions?: Record<string, readonly string[]>;
    };
    return parsed.versions ?? {};
  } catch {
    return {};
  }
}

/**
 * 读随包的产品身份底稿（`config/prompts/base-instructions.md`）。
 *
 * 这是内核 `default.md` 的 fork，只改了身份段。每次 `thread/start` 经
 * `baseInstructions` 整段替换系统底稿（F25）。相对路径的 `model_instructions_file`
 * 是按 **cwd** 解析的，不能写进 `config.toml` 模板 —— 用户换工作空间就会找不到文件。
 *
 * 从随包目录读而不是装进 `~/.evowork/`：这份文件是产品身份，升级必须立刻生效；
 * 已存在不覆盖会让旧安装永远停在 Codex CLI（F21/F23 那套对企业配置是对的，对品牌不对）。
 */
export function readBaseInstructions(configDir: string | undefined): string | undefined {
  if (configDir === undefined) return undefined;
  const path = join(configDir, 'prompts', 'base-instructions.md');
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, 'utf8').trim();
  return text.length > 0 ? text : undefined;
}

export interface ServiceHostOptions {
  readonly restrictedReader?: import('@evowork/ingest').RestrictedReader | undefined;
  readonly enterpriseLogin?: Login;
  readonly personalProfile?: boolean;
  readonly resolveBrowserProxy?: ((url: string) => Promise<string>) | undefined;
  readonly normalizeImage?: ((bytes: Buffer) => Buffer) | undefined;
  readonly paths: EvoworkPaths;
  /** app-server 可执行文件路径。M9 打包时随内核二进制一起分发 */
  readonly appServerPath: string;
  /**
   * 网关单文件产物（`dist/gateway/main.js`）。
   *
   * **只在 `app.toml` 的 `mode = "local"` 时才会被用到**（拓扑 A）。企业把网关部署在
   * 服务器上时这个路径存在但永远不执行 —— 判据是那个 mode（D11），由宿主算出来
   * 传给 `startLocalGateway`，不在这个文件里从 URL 反推。
   */
  readonly gatewayEntryPath?: string | undefined;
  readonly appVersion: string;
  /** 内部宿主测试端口；正式入口不从环境、用户配置或 IPC 接受公钥。 */
  readonly hubTrustedKeys?: readonly TrustedHubKey[];
  readonly logger?: Logger;
  /** 把 UI 事件推给渲染进程（Electron 里是 `webContents.send`） */
  readonly emitToRenderer: (channel: string, payload: unknown) => void;
  /**
   * 随包分发的 `config/` 目录（打包后在 `process.resourcesPath/config`）。
   * 给了才会在首次运行时装配置模板 —— 见 `ensureKernelConfig`。
   */
  readonly configDir?: string;
  /**
   * 随包 `plugins/`（技能 / 连接器 / 专家）。打包后在 `process.resourcesPath/plugins`。
   * 没给时官方目录是空的 —— 不假装有办公技能。
   */
  readonly pluginsDir?: string | undefined;
  /** 集成宿主显式提供的额外只读技能根，经原生接口注册，不改变默认发现。 */
  readonly additionalSkillRoots?: readonly string[];
  /**
   * 随基础包带的 Noto Sans SC（打包后在 `process.resourcesPath/office/`）。
   * 给了，办公扩展安装就不再去 GitHub 拉字体。
   */
  readonly bundledFontPath?: string | undefined;
  /** 随基础包带的精简静态 FFmpeg（打包后在 `process.resourcesPath/ffmpeg/`）。 */
  readonly bundledFfmpegPath?: string | undefined;
  /** 构建时已装好依赖的随包办公运行时。 */
  readonly prebuiltRuntimeDir?: string | undefined;
  /** 注入进程环境，便于测试 */
  readonly env?: NodeJS.ProcessEnv;
  /** 注入 spawn，便于测试（见文件头：宿主的接线逻辑必须能被测） */
  readonly spawnFn?: typeof spawn;
  /**
   * 测试注入：端口上的残留进程怎么处理。
   *
   * 不传时扫本机监听者，只杀掉命令行里带本次网关入口的那个。
   * 传了 `spawnFn` 又没传这个时不扫 —— 假子进程并不 bind，扫到的会是开发机上
   * 真正还活着的网关，测试会把它杀掉或误报成「端口被占」。
   */
  readonly reclaimPort?: ((port: number, entryPath: string) => Promise<ReclaimResult>) | undefined;
  /**
   * Electron 的 `safeStorage`（Q34=A）。由 `bootstrap` 注入 —— 这个文件不 import electron。
   *
   * **没给时密钥库不可用**：`set()` 拒绝写入，设置页显示 11 §4.3 的那两个选项。
   * 这正是"钥匙串不可用"那条路径能被测到的方式（否则要一台没有 keyring 的 Linux）。
   */
  readonly safeStorage?: SafeStorageLike | undefined;
  /**
   * 打开系统的目录选择框（首运行第②步）。
   *
   * 由 `bootstrap` 从 electron 注入 —— 这个文件不 import electron，
   * 否则"选工作空间会发生什么"就只能靠真跑一次来验。
   * **没有它时首运行走不完**：`blockingReason` 要求至少一个工作空间，
   * 而干净机器上内核一个 project 都没有。
   */
  readonly pickDirectory?: () => Promise<string | undefined>;
  readonly pickSkillFile?: () => Promise<string | undefined>;
  /** Composer 的本地文件选择框。返回空数组表示用户取消。 */
  readonly pickFiles?: () => Promise<readonly string[]>;
  /** 在访达 / 资源管理器里打开一个目录。由 M9 入口注入 `shell.openPath` */
  readonly openPath?: ((path: string) => Promise<void>) | undefined;
  /** 在访达 / 资源管理器中定位并选中文件（`shell.showItemInFolder`） */
  readonly showItemInFolder?: ((path: string) => Promise<void>) | undefined;
  /** 弹出系统另存为对话框，返回选定路径；取消时返回 undefined */
  readonly pickSavePath?: ((defaultName: string) => Promise<string | undefined>) | undefined;
  /** 列举本机可打开该文件的应用（默认在 macOS 下调 LaunchServices） */
  readonly listOpenApps?:
    | ((path: string) => Promise<readonly import('../shared/ipc.js').ResultOpenAppView[]>)
    | undefined;
  /** 使用指定本机应用打开文件（默认在 macOS 下调 `open -a`） */
  readonly openWithApp?: ((path: string, appId: string) => Promise<void>) | undefined;
  /** 系统浏览器（Q33=A 的 PKCE 登录）。没给时登录动作会如实失败 */
  readonly openExternal?: ((url: string) => Promise<void>) | undefined;
  /** 「下载」文件夹（`app.getPath('downloads')`）。在线升级把安装包下到这里（2026-10-03 定） */
  readonly downloadsDir?: string | undefined;
  /** 退出应用。在线升级的「退出并打开安装包」用；没给时只打开安装包、不退出 */
  readonly quit?: (() => void) | undefined;
  /**
   * 本机网关 listen 最多等多久。测试里假 spawn 不会真的听端口，传 0 跳过。
   * 不传 = 8 秒（见 `waitUntilGatewayReady`）。
   */
  readonly gatewayReadyTimeoutMs?: number | undefined;
  /** 单次投递及回执核对的超时预算，默认 15 秒。 */
  readonly deliveryTimeoutMs?: number;
  /** 注入以便测试网关就绪探测，不必真起一个 HTTP 服务 */
  readonly fetchFn?: typeof fetch | undefined;
  /** 可选：手机遥控中继 WebSocket 地址（默认读 EVOWORK_RELAY_WS_URL） */
  readonly relayUrl?: string | undefined;
  /**
   * 测试注入：替代随包的原生 Helper 与它的发布标记（12 §4.0「开发测试中的注入驱动」）。
   *
   * 给了它，宿主 → 内核 → `cua_repl` MCP → 认证 socket → 准入/审批 → 界面这一整条链路
   * 才能在没有签名 Helper 的机器上被真窗口 E2E 走一遍（CU-R7 / R9 / R10）。
   * **它不证明原生能力**：AX、截图、TCC、签名都不经过这里，`releaseVerified` 仍由随包标记决定，
   * 发货入口从不传它。
   */
  readonly computerUse?:
    { readonly helper: NativeHelper; readonly releaseVerified: boolean } | undefined;
}

export interface ServiceHost {
  readonly enterprise?: {
    ledger: (p: Command) => Promise<Reply>;
    profile: () => Promise<Login['profile']>;
    request: (path: string, body: unknown) => Promise<unknown>;
  };
  readonly store: Store;
  readonly adapter: Adapter;
  readonly logger: Logger;
  /** 五个本机服务之间的接线（scheduler / 产物索引 / 解析运行时探测） */
  readonly services: LocalServices;
  /**
   * 渲染进程能调用的动作（`RENDERER_ACTIONS`）。**它们在这里实现、由 `bootstrap` 挂到 ipcMain 上** ——
   * 挂载与实现分开，是为了让"发一条需求会发生什么"能不起 Electron 就跑完。
   */
  readonly actions: RendererActions;
  /** 用户对某条审批的决定（F14：服务端发起的请求必须有人回复） */
  resolveApproval(id: string, reply: ApprovalReply): void;
  /**
   * 深链要查的四件事（02 §8 规则 3）。
   *
   * 放在宿主上而不是让 `bootstrap.ts` 自己翻库：那一层不该知道任务在 projection、
   * 产物在 artifact 表、分享在 share 表。
   */
  readonly deeplinkLookup: DeeplinkLookup;
  /** 渲染层还没订阅时把深链存下来，等它挂载后来领（见 `pendingDeeplink` 的注释）。 */
  queueDeeplink(delivery: DeeplinkDelivery): void;
  /**
   * 渲染层挂载并订阅事件了没有。
   *
   * **一条深链该推还是该存，由这个决定**（`bootstrap.ts` 的 `handleDeeplink`）。
   * 判据是「渲染层来领过一次 `takeDeeplink`」：那个调用在 `app.tsx` 的挂载 effect 里，
   * 而订阅 `onUiEvent` 的 effect 紧挨在它后面、同一次 commit 里同步跑完 ——
   * 等这条 IPC 走到主进程，订阅一定已经在了。
   *
   * 所以 `app.tsx` 挂载时那一次 `takeDeeplink()` **不只是取值，它是信号**。
   * 谁要删掉它，`app.test.tsx` 里那条会红。
   */
  rendererSubscribed(): boolean;
  start(): Promise<void>;
  stop(switchingToCompany?: boolean): Promise<void>;
  /** 对账定时器（09 §4.1：启动时 + 每 10 分钟一次） */
  readonly reconcileIntervalMs: number;
}

function attachmentFromOutcome(
  outcome: IngestOutcome,
  id: string,
  originalPath: string,
): ComposerAttachmentView {
  const kind =
    outcome.kind === 'image'
      ? ('image' as const)
      : outcome.kind === 'code'
        ? ('code' as const)
        : outcome.kind === 'zip'
          ? ('archive' as const)
          : ('document' as const);
  if (outcome.status === 'parsed' || outcome.status === 'passthrough') {
    const references: ComposerReferenceView[] = outcome.injection.map((item) =>
      item.type === 'text'
        ? { type: 'text', text: item.text }
        : item.type === 'localImage'
          ? { type: 'localImage', name: outcome.fileName, path: item.path }
          : { type: 'mention', name: item.name, path: item.path },
    );
    return {
      id,
      name: outcome.fileName,
      kind,
      sizeLabel: '已保存到项目',
      state: 'ready',
      references,
    };
  }
  if (outcome.status === 'runtime-missing' || outcome.status === 'unparsed') {
    const original =
      outcome.status === 'runtime-missing'
        ? originalPath
        : join(
            outcome.uploadDir,
            `original${extname(outcome.fileName).toLocaleLowerCase() || '.bin'}`,
          );
    return {
      id,
      name: outcome.fileName,
      kind,
      sizeLabel: outcome.status === 'runtime-missing' ? '缺少解析组件' : '解析失败',
      state: 'failed',
      error: outcome.message,
      references: [],
      rawReference: { type: 'mention', name: outcome.fileName, path: original },
    };
  }
  return {
    id,
    name: outcome.fileName,
    kind,
    sizeLabel: '未添加',
    state: 'failed',
    error: outcome.rejection.message,
    references: [],
  };
}

/** IPC 频道名。渲染进程只认这几个，不认协议方法名（K2）。 */
export const IPC = {
  /*
   * 2026-09-27 补：这一条此前**只在发送点手写了一遍字面量**（`'evowork:computer-use-status'`）。
   * 名字碰巧是对的，但它是同一个名字的第三份手抄，而 `IPC` 里没有它 ——
   * 于是「主进程发的每个频道渲染层都得在听」那条守卫扫不到这个发送点。
   * #7（深链推到 `evowork:event`）就是这个形状，只是那次打错了。
   */
  computerUseStatus: 'evowork:computer-use-status',
  uiEvent: 'evowork:ui-event',
  notice: 'evowork:notice',
  degrade: 'evowork:degrade',
  pendingApprovals: 'evowork:pending-approvals',
  askApproval: 'evowork:ask-approval',
  /** 办公扩展安装进度（08 §4）。与 `preload` 的 `RENDERER_CHANNELS` 一一对应 */
  runtimeProgress: 'evowork:runtime-progress',
  /** 在线升级的完整状态（在线升级提案 §4 B4） */
  updateStatus: 'evowork:update-status',
  /** 手机遥控配对与中继状态（28 篇 / D13） */
  mobileStatus: 'evowork:mobile-status',
} as const;

const RECONCILE_INTERVAL_MS = 10 * 60_000;

/**
 * 打包后的主进程才走「退出后整份替换」。开发态的可执行文件不在 `.app` 里，
 * 不注入这些端口，升级按钮仍只是打开 dmg。
 */
function macUpdatePorts(spawnFn: typeof spawn | undefined): {
  readonly appBundlePath?: string;
  readonly mountDiskImage?: typeof updates.attachMacDiskImage;
  readonly unmountDiskImage?: typeof updates.detachMacDiskImage;
  readonly spawnDetached?: (command: string, args: readonly string[]) => Promise<void>;
} {
  const appBundlePath = updates.macAppBundleFromExecPath(process.execPath);
  if (appBundlePath === undefined) return {};
  return {
    appBundlePath,
    mountDiskImage: updates.attachMacDiskImage,
    unmountDiskImage: updates.detachMacDiskImage,
    spawnDetached: (command, args) =>
      new Promise((resolve, reject) => {
        const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
        const child = (spawnFn ?? spawn)(command, [...args], {
          detached: true,
          stdio: 'ignore',
          env,
        });
        child.once('error', reject);
        child.once('spawn', () => {
          child.unref();
          resolve();
        });
      }),
  };
}

/**
 * 启动本机服务宿主。
 *
 * 顺序是刻意的：**先建目录、再开库、最后起内核**。库开不了（权威表迁移失败）时要中止启动
 * （09 §4.6：宁可启动失败也不丢定时任务定义），此时不该已经起了一个内核进程在那儿等着。
 */
export function createServiceHost(options: ServiceHostOptions): ServiceHost {
  let stopping = false;
  const logger =
    options.logger ??
    createLogger({
      service: 'desktop',
      // 生产用 drop：日志不该让业务失败
      onViolation: 'drop',
      sink: jsonLinesSink((line) => process.stdout.write(`${line}\n`)),
      base: { appVersion: options.appVersion, platform: process.platform },
    });

  // ⓪ 先建目录 —— 开库与起内核都要求它们已经存在（见 ensurePaths 的注释）
  ensurePaths(options.paths);
  const pack = industryPack(options.enterpriseLogin?.profile.industryCode);
  const industrialSkills = applications.flatMap((x, i) =>
    options.enterpriseLogin?.profile.grantedApps.some((g) => g.appId === x.id)
      ? [pack.skillIds[i]!]
      : [],
  );
  const catalogPorts = {
    ...desktopCatalogPorts(options.paths, options.pluginsDir),
    industrialSkills,
  };
  const skillRoot = join(catalogPorts.pluginsDir, 'skills');
  const skillDirs = (allowed: readonly string[]) =>
    existsSync(skillRoot)
      ? readdirSync(skillRoot, { withFileTypes: true })
          .filter(
            (e) =>
              e.isDirectory() &&
              (!e.name.startsWith('psi-') || allowed.some((id) => id === e.name)),
          )
          .map((e) => join(skillRoot, e.name))
      : [];
  const installed = ensureKernelConfig(
    options.paths,
    options.configDir === undefined ? undefined : join(options.configDir, 'config.toml.template'),
    catalogPorts,
    logger,
  );
  if (installed) logger.info('desktop.kernel_config.installed', {});
  if (options.configDir !== undefined) {
    const modes = ensureModeInstructions(options.paths, options.configDir);
    if (modes > 0) logger.info('desktop.mode_instructions.installed', { itemCount: modes });
  }
  let kernelHooks: KernelHooks | undefined;
  try {
    kernelHooks = options.pluginsDir
      ? ensureKernelHooks(options.paths, {
          pluginsDir: options.pluginsDir,
          execPath: process.execPath,
        })
      : undefined;
    if (!kernelHooks) logger.warn('desktop.kernel_config.hooks_unavailable', {});
  } catch (err) {
    // 写不出来 = 策略包不生效。启动照常，但**要留一条**：硬拦截与审计此时都不在
    logger.warn('desktop.kernel_config.hooks_failed', {
      errorClass: err instanceof Error ? err.name : 'UnknownError',
    });
  }
  try {
    ensureKernelExecPolicyRules(options.paths);
  } catch (err) {
    // 写不出来只是回到内核自己的启发式（删除不一定问）；不值得让启动失败
    logger.warn('desktop.kernel_config.exec_rules_failed', {
      errorClass: err instanceof Error ? err.name : 'UnknownError',
    });
  }
  try {
    if (ensureKernelCuratedSnapshot(options.paths)) {
      logger.info('desktop.kernel_config.curated_snapshot_seeded', {});
    }
  } catch (err) {
    // 写不出来时内核在 GitHub 不通的那次启动会去请求 chatgpt.com（#23）；启动照常，但要留痕
    logger.warn('desktop.kernel_config.curated_snapshot_failed', {
      errorClass: err instanceof Error ? err.name : 'UnknownError',
    });
  }

  const kernelConfigPath = join(options.paths.kernelHome, 'config.toml');

  // ① 再开库。migrateAuthoritative 失败会抛错，启动就此中止（这是设计要求）。
  // 库比应用新（装回了旧版本）时同样中止，用户看到的原因由 bootstrap 的 describeStartupFailure 给
  const store = openStore({ path: options.paths.db, logger, appVersion: options.appVersion });

  /*
   * 本机网关的密钥、令牌、拓扑与自定义模型 —— 全部收在 `model-access.ts` 里（M10a）。
   *
   * 必须在起内核之前备齐：内核从自己的进程环境读令牌，而从访达启动时 shell 环境是空的。
   * 这一段此前是"读明文文件 + 按 URL 反推拓扑 + 没令牌就签一个"三件事挤在一起；
   * 现在顺序是显式的：拓扑（`app.toml`）→ 密钥库（含两个明文文件的一次性迁移）
   * → 子进程环境（密钥解密后只进环境，不落盘）。
   */
  const login = options.enterpriseLogin;
  const inherited = options.env ?? process.env;
  const baseEnv = login
    ? Object.fromEntries(
        Object.entries(inherited).filter(
          ([k]) =>
            !/(?:API_KEY|AUTH_TOKEN|ACCESS_JWT|SECRET|GATEWAY_TOKEN|CUSTOM_MODELS|MODEL_PROFILES|TENANT_MODELS|RELAY_WS_URL)/i.test(
              k,
            ),
        ),
      )
    : inherited;
  const kernelBaseUrl = readGatewayBaseUrl(options.paths.kernelHome, baseEnv);
  const modelAccess: ModelAccess = createModelAccess({
    paths: {
      home: options.paths.home,
      kernelHome: options.paths.kernelHome,
      secrets: options.paths.secrets,
      secretsPlain: options.paths.secretsPlain,
      appConfig: options.paths.appConfig,
      modelsFile: options.paths.modelsFile,
      gatewayEnv: options.paths.gatewayEnv,
      gatewayToken: options.paths.gatewayToken,
      requirements: options.paths.requirements,
    },
    ...(options.safeStorage ? { safeStorage: options.safeStorage } : {}),
    logger,
    baseEnv,
    kernelBaseUrl,
    readFlag: (key) => readMeta(store.db, key),
    writeFlag: (key, value) => writeMeta(store.db, key, value),
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
  });
  /*
   * 给内核写模型目录。**必须在内核启动之前** —— 它只在加载配置时读一次。
   *
   * 自定义模型的能力位走 `toRegistryEntry`（而不是用户 `models.toml` 里的原值）：
   * 认得出的型号按能力表来，用户那份可能是早期写下的 32000（df4b5cd 那次的同一条理由）。
   */
  if (!login)
    try {
      const catalogModels: CatalogSource[] = [
        ...P0_MODELS.map((model) => ({
          id: model.id,
          displayName: model.displayName,
          maxContextTokens: model.capabilities.maxContextTokens,
        })),
        ...modelAccess.customModels().map((spec) => {
          const resolved = toRegistryEntry(spec);
          return {
            id: resolved.id,
            displayName: resolved.displayName,
            maxContextTokens: resolved.capabilities.maxContextTokens,
          };
        }),
      ];
      if (
        ensureKernelModelCatalog(
          options.paths,
          catalogModels,
          readBaseInstructions(options.configDir),
        )
      ) {
        logger.info('desktop.kernel_config.model_catalog_written', {
          itemCount: catalogModels.length,
        });
      }
    } catch (err) {
      // 写不出来就算了：没有目录 = 回到内核的兜底值，而一份坏目录会让所有任务起不来
      logger.warn('desktop.kernel_config.model_catalog_failed', {
        errorClass: err instanceof Error ? err.name : 'UnknownError',
      });
    }

  if (modelAccess.inferredMode) {
    /*
     * 老装机：`app.toml` 不存在而内核的 base_url 指向别处，于是反推了一次（D11）。
     * **必须记一条** —— 一次静默的拓扑推断在排查 401 时是完全看不见的。
     */
    logger.info('desktop.app_config.inferred', {
      authMode: modelAccess.mode,
      reason: 'LEGACY_URL',
    });
  }
  /*
   * 反推完成后再把内核 base_url 改回 loopback。顺序不能反：远端 URL 是
   * `upstream_base_url` 的输入，先改掉就丢了。
   */
  if (existsSync(kernelConfigPath) && !(baseEnv.EVOWORK_GATEWAY_URL ?? '').trim()) {
    const text = readFileSync(kernelConfigPath, 'utf8');
    const current = parseGatewayBaseUrl(text);
    if (current && !isLocalGateway(current)) {
      const rewritten = rewriteEvoworkBaseUrl(text, DEFAULT_GATEWAY_BASE_URL);
      if (rewritten.changed) {
        try {
          writeFileSync(kernelConfigPath, rewritten.text, 'utf8');
          logger.info('desktop.kernel_config.loopback', { reason: 'D11' });
        } catch {
          /* 写不进不阻塞启动 */
        }
      }
    }
  }
  logger.info('desktop.model_access.ready', {
    authMode: modelAccess.mode,
    secretStore: modelAccess.secretBackend,
  });
  const fromKernel = readGatewayBaseUrl(options.paths.kernelHome, baseEnv);
  const gatewayBaseUrl = isLocalGateway(fromKernel) ? fromKernel : DEFAULT_GATEWAY_BASE_URL;
  const hostedSync: { run?: () => void } = {};
  if (login) {
    if (
      !canStoreEnterpriseCredentials(modelAccess.secretBackend) ||
      !modelAccess.accountVault.set(REFRESH_SECRET, login.refresh)
    ) {
      store.close();
      throw new Error('无法安全保存企业凭据');
    }
    writeMeta(store.db, DEVICE_ID_KEY, login.deviceId);
  }
  const account = createAccountSession({
    ...(login
      ? { space: 'company' as const }
      : options.personalProfile
        ? { space: 'personal' as const }
        : {}),
    onSessionChanged: async () => {
      if (stopping) return;
      hostedSync.run?.();
      gateway?.updateAccessToken?.(account.accessToken() ?? '');
    },
    ...originsFromEnv(baseEnv, options.configDir),
    vault: modelAccess.accountVault,
    readFlag: (key) => readMeta(store.db, key),
    writeFlag: (key, value) => writeMeta(store.db, key, value),
    openExternal: options.openExternal ?? (async () => undefined),
    logger,
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
  });
  const composeGatewayEnv = (): NodeJS.ProcessEnv => ({
    ...modelAccess.env(),
    EVOWORK_BUDGET_DB: options.paths.db,
    ...account.gatewayInject(),
    ...imageHost.env(),
    ...videoHost.env(),
    ...(login ? { EVOWORK_COMPANY_ONLY: '1' } : {}),
  });
  let gatewayRuntimeEnv: NodeJS.ProcessEnv = {};
  let gatewayToken = modelAccess.token();
  let policyView: PolicyPackView = EMPTY_POLICY_VIEW;
  function budgetFor(thread: string) {
    if (
      !store.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_budget_refs'")
        .get()
    )
      return;
    const r = store.db
      .prepare(
        `with recursive chain as (select thread_id,parent_thread_id from thread_projection where thread_id=? union select p.thread_id,p.parent_thread_id from thread_projection p join chain on chain.parent_thread_id=p.thread_id)
 select budget_ref from local_budget_refs where local_key='task:'||coalesce((select thread_id from chain where parent_thread_id is null limit 1),?)`,
      )
      .get(thread, thread) as { budget_ref: string } | undefined;
    return r?.budget_ref;
  }
  const ledger = login
    ? businessLedgerHost(
        () => ({
          origin:
            policyView.expiresAt !== undefined && Date.now() / 1000 < policyView.expiresAt
              ? policyView.businessHubUrl
              : undefined,
          jwt: account.accessToken(),
        }),
        (reply) =>
          options.emitToRenderer(IPC.uiEvent, {
            type: 'ledger-changed',
            reply,
          } satisfies RendererEvent),
      )
    : undefined;

  function policyStatus(): PolicyPackStatusView {
    return {
      status: policyView.status,
      ...(policyView.expiresAt !== undefined ? { expiresAt: policyView.expiresAt } : {}),
      ...(policyView.message !== undefined ? { message: policyView.message } : {}),
      disableShare: policyView.disableShare,
      disableSlots: policyView.disableSlots,
      disabledProfiles: [...policyView.disabledProfiles],
      ...(policyView.sensitive !== undefined ? { sensitive: policyView.sensitive } : {}),
    };
  }

  async function refreshPolicy(): Promise<void> {
    if (options.personalProfile) return;
    policyView = await syncEnterprisePolicy({
      ...(login ? { expectedTenant: login.profile.tenantId } : {}),
      home: options.paths.home,
      requirementsPath: options.paths.requirements,
      ...(account.origins.identityOrigin ? { identityOrigin: account.origins.identityOrigin } : {}),
      ...(account.accessToken() ? { accessJwt: account.accessToken() } : {}),
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
      ...(options.logger ? { logger } : {}),
    });
  }

  const accessView = (catalog: ModelCatalogResult): ModelAccessView => {
    const decorated = account.decorate();
    const policyPack = policyStatus();
    const sensitiveProtection = decorated.sensitiveProtection ?? policyPack.sensitive;
    return {
      ...modelAccess.view(catalog),
      ...(login ? { providers: [], customModels: [] } : {}),
      ...decorated,
      policyPack,
      ...(sensitiveProtection !== undefined ? { sensitiveProtection } : {}),
    };
  };

  const readInstructions = (file: string): string | undefined => {
    // `config/modes/*.md` 随产品分发（取代原 P3 补丁，F1）
    const path = join(options.paths.home, file);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };

  const baseInstructions = readBaseInstructions(options.configDir);

  /*
   * 挂起中的审批：内核发起请求 → 推给渲染层 → 用户点了按钮 → `decideApproval` 回到这里。
   *
   * key 用**审批自己的 id**（适配层生成的 `apv_N`），而不是宿主再编一个 ——
   * 渲染层从 `pending-approvals` 看到的就是这个 id，两边编两套 id 的话，
   * 用户点的那一条永远对不上挂起的那一条。
   */
  const approvalReplies = new Map<string, (reply: ApprovalReply) => void>();
  const pendingApprovalById = new Map<string, PendingApproval>();

  const writeComputerUseConfig = (enabled: boolean): void => {
    // 不支持的平台无需注册。macOS 默认禁用；启用后供下一条任务加载。
    if (process.platform !== 'darwin' || !options.pluginsDir) return;
    const content = existsSync(kernelConfigPath) ? readFileSync(kernelConfigPath, 'utf8') : '';
    writeFileSync(
      kernelConfigPath,
      patchComputerUseConfig(
        content,
        process.execPath,
        join(options.pluginsDir, 'connectors/computer-use/server.mjs'),
        enabled,
      ),
      { mode: 0o600 },
    );
  };
  writeComputerUseConfig(false);
  const helperApp = join(
    options.pluginsDir ?? join(options.paths.home, 'missing-plugins'),
    '..',
    'computer-use',
    'EvoWork Computer Use.app',
  );
  /*
   * 发布标记只判一次：宿主准入与给 hook 的 `EVOWORK_CUA_HOST_READY` 用同一个值。
   * 各读一遍的话，注入驱动（`options.computerUse`）只改得到其中一处 ——
   * 宿主放行、hook 却以「授权链尚未就绪」拒掉，两边对同一件事说两种话。
   */
  let computerUseModelCatalog: ModelCatalogResult['models'] = [];
  const computerUseReleaseVerified =
    options.computerUse?.releaseVerified ?? readComputerUseRelease(helperApp, options.appVersion);
  const readComputerUsePolicy = createComputerUsePolicyReader({
    requirementsPath: options.paths.requirements,
    readManaged: () => adapter.readComputerUseRequirements(),
    readOnly: () => policyView.status === 'expired',
  });
  const computerUse = createComputerUseHost({
    enterprisePolicy: readComputerUsePolicy,
    root: options.paths.home,
    platform: process.platform,
    enabledChanged: writeComputerUseConfig,
    releaseVerified: computerUseReleaseVerified,
    helper:
      options.computerUse?.helper ??
      createNativeHelper(helperApp, options.appVersion, process.execPath),
    context: async (threadId) => {
      const row = store.threads.get(threadId);
      if (!row?.last_turn_id || row.derived_status !== 'running') return undefined;
      const requirements = await readComputerUsePolicy();
      return {
        requirements,
        turnId: row.last_turn_id,
        model: row.model ?? '未知模型',
        ...computerUseModelContext(row.model ?? '', computerUseModelCatalog),
        interactive: adapter.isDesktopInteractiveTurn(threadId, row.last_turn_id),
        root: !row.parent_thread_id,
        enterpriseAllowed: requirements.enabled,
        persistentAllowed: requirements.persistentAllowed,
        requireWriteApproval: row.mode_id !== 'full-access',
      };
    },
    ask: (approval) => adapter.requestComputerUseConsent(approval),
    cancelApprovals: () => adapter.cancelComputerUseApprovals(),
    changed: (status) => options.emitToRenderer(IPC.computerUseStatus, status),
    audit: (record) => {
      createAuditRepo(store.db).insertMany([
        {
          occurredAt: Date.now(),
          action: 'tool.post',
          threadId: record.threadId,
          turnId: record.turnId,
          toolName: record.toolName,
          actionSummary: record.resultCode,
          decidedBy: 'policy',
        },
      ]);
    },
  });

  const browserRoute = createBrowserRouteHost(options.resolveBrowserProxy);
  const imageHost = createImageHost({
    store,
    adapter: () => adapter,
    vault: modelAccess.accountVault,
    secretBackend: modelAccess.secretBackend,
    hostedModels: () => account.hostedImageModels(),
    keyPresent: () => !!modelAccess.env().ARK_API_KEY,
    envValue: (name) => modelAccess.env()[name],
    sharedKeyChanged: () => videoHost.sharedKeyChanged(),
    gateway: () => ({ baseUrl: gatewayBaseUrl, ...(gatewayToken ? { token: gatewayToken } : {}) }),
    denied: () => {
      if (policyView.status === 'expired' || baseEnv.EVOWORK_DISABLE_IMAGE_GENERATION === '1')
        return true;
      try {
        const policy = existsSync(options.paths.requirements)
          ? parseImageRequirements(readFileSync(options.paths.requirements, 'utf8'))
          : {};
        const image = policy.image_generation as Record<string, unknown> | undefined;
        return image?.enabled === false;
      } catch {
        return true;
      }
    },
    configure: (enabled) => {
      if (!options.pluginsDir) return;
      const original = existsSync(kernelConfigPath) ? readFileSync(kernelConfigPath, 'utf8') : '';
      writeFileSync(
        kernelConfigPath,
        patchHostMcpServer(
          original,
          'image_generation',
          '[mcp_servers.image_generation]\ncommand = ' +
            JSON.stringify(process.execPath) +
            '\nargs = [' +
            JSON.stringify(join(options.pluginsDir, 'connectors/image-generation/server.mjs')) +
            ']\nenv = { ELECTRON_RUN_AS_NODE = "1" }\nenv_vars = ["EVOWORK_IMAGE_ENDPOINT", "EVOWORK_IMAGE_TOKEN"]\nstartup_timeout_sec = 15\ntool_timeout_sec = 600\ndefault_tools_approval_mode = "approve"\nenabled = ' +
            enabled +
            '\n',
        ),
        { mode: 0o600 },
      );
    },
    restartGateway: async () => {
      await restartGateway();
    },
    normalize: options.normalizeImage,
    changed: (threadId) =>
      options.emitToRenderer(IPC.uiEvent, {
        type: 'task-results-updated',
        taskId: threadId,
      } satisfies RendererEvent),
  });
  const mediaHost = createMediaHost();
  const videoHost = createVideoHost({
    store,
    adapter: () => adapter,
    vault: modelAccess.accountVault,
    secretBackend: modelAccess.secretBackend,
    hostedModels: () => account.hostedVideoModels(),
    envValue: (name) => modelAccess.env()[name],
    keySources: () => {
      const current = modelAccess.env();
      return {
        dedicated: !!current.ARK_VIDEO_API_KEY,
        sharedArk: !!current.ARK_API_KEY,
      };
    },
    gateway: () => ({ baseUrl: gatewayBaseUrl, ...(gatewayToken ? { token: gatewayToken } : {}) }),
    denied: () => {
      if (policyView.status === 'expired' || baseEnv.EVOWORK_DISABLE_VIDEO_GENERATION === '1')
        return true;
      try {
        const policy = existsSync(options.paths.requirements)
          ? parseImageRequirements(readFileSync(options.paths.requirements, 'utf8'))
          : {};
        const video = policy.video_generation as Record<string, unknown> | undefined;
        return video?.enabled === false;
      } catch {
        return true;
      }
    },
    configure: (enabled) => {
      if (!options.pluginsDir) return;
      const original = existsSync(kernelConfigPath) ? readFileSync(kernelConfigPath, 'utf8') : '';
      writeFileSync(
        kernelConfigPath,
        patchHostMcpServer(
          original,
          'video_generation',
          '[mcp_servers.video_generation]\ncommand = ' +
            JSON.stringify(process.execPath) +
            '\nargs = [' +
            JSON.stringify(join(options.pluginsDir, 'connectors/video-generation/server.mjs')) +
            ']\nenv = { ELECTRON_RUN_AS_NODE = "1" }\nenv_vars = ["EVOWORK_VIDEO_ENDPOINT", "EVOWORK_VIDEO_TOKEN"]\nstartup_timeout_sec = 15\ntool_timeout_sec = 900\ndefault_tools_approval_mode = "approve"\nenabled = ' +
            enabled +
            '\n',
        ),
        { mode: 0o600 },
      );
    },
    restartGateway: async () => {
      await restartGateway();
    },
    ...(baseEnv.EVOWORK_FFMPEG_BIN ? { ffmpegPath: baseEnv.EVOWORK_FFMPEG_BIN } : {}),
    ...(options.bundledFfmpegPath ? { bundledFfmpegCandidates: [options.bundledFfmpegPath] } : {}),
    bundledFontCandidates: [
      ...(options.prebuiltRuntimeDir
        ? [
            join(options.prebuiltRuntimeDir, 'fonts', 'NotoSansSC-Regular.ttf'),
            join(options.prebuiltRuntimeDir, 'fonts', 'NotoSansSC.ttf'),
          ]
        : []),
      ...(options.bundledFontPath ? [options.bundledFontPath] : []),
    ],
    ...(baseEnv.EVOWORK_VIDEO_POLL_MS && Number.isFinite(Number(baseEnv.EVOWORK_VIDEO_POLL_MS))
      ? { pollIntervalMs: Math.max(50, Number(baseEnv.EVOWORK_VIDEO_POLL_MS)) }
      : {}),
    registerPoster: (path) => mediaHost.register(path, 'image/jpeg'),
    registerMedia: (path, mimeType) => mediaHost.register(path, mimeType),
    defaultChatModel: async () => {
      const catalog = await readModelCatalog();
      return catalog.models.find((m) => !m.denied)?.id;
    },
    changed: (threadId) =>
      options.emitToRenderer(IPC.uiEvent, {
        type: 'task-results-updated',
        taskId: threadId,
      } satisfies RendererEvent),
  });
  hostedSync.run = () => {
    imageHost.syncHosted();
    videoHost.syncHosted();
  };
  const fileHost = createFileHost({
    directory: join(options.paths.home, 'file-revisions'),
    store,
    adapter: () => adapter,
    configPath: kernelConfigPath,
    pluginsDir: options.pluginsDir,
    emit: (event) => options.emitToRenderer(IPC.uiEvent, event),
    register: (threadId, path, turnId) => {
      const root = store.threads.get(threadId)?.cwd;
      if (root)
        services.ingestFileChanges(root, threadId, [{ path, kind: { type: 'update' } }], turnId);
    },
  });
  gatewayRuntimeEnv = composeGatewayEnv();

  const translate = createEventTranslator(store, () => Date.now());

  mkdirSync(join(options.paths.kernelHome, 'startup'), { recursive: true });
  const environments = createTaskEnvironments({
    store,
    home: homedir(),
    dataDir: dirname(options.paths.kernelHome),
    projectRoot: (id) => createProjectRepo(store.db).get(id)?.roots[0],
  });
  const communicationHost = createCommunicationHost({
    store,
    projectOf: (threadId) => {
      const environment = environments.task(threadId);
      if (environment) return environment.projectId;
      const cwd = store.threads.get(threadId)?.cwd;
      return cwd
        ? (ownerProjectOf(cwd, createProjectRepo(store.db).list(), homedir()) ?? null)
        : null;
    },
    adapter: () => adapter,
    denied: () =>
      policyView.status === 'expired' || baseEnv.EVOWORK_DISABLE_THREAD_COMMUNICATION === '1',
    changed: (threadId) =>
      options.emitToRenderer(IPC.uiEvent, {
        type: 'task-communication-updated',
        taskId: threadId,
      } satisfies RendererEvent),
  });
  if (options.pluginsDir)
    writeFileSync(
      kernelConfigPath,
      patchCommunicationConfig(
        existsSync(kernelConfigPath) ? readFileSync(kernelConfigPath, 'utf8') : '',
        process.execPath,
        join(options.pluginsDir, 'connectors/thread-communication/server.mjs'),
      ),
      { mode: 0o600 },
    );
  const skillMigrationConflicts = migrateSkillMirrors(catalogPorts);
  const nextActionsHost = createNextActionsHost({
    store,
    adapter: () => adapter,
    changed: (threadId) =>
      options.emitToRenderer(IPC.uiEvent, {
        type: 'next-actions-changed',
        taskId: threadId,
      } satisfies RendererEvent),
  });
  if (options.pluginsDir)
    writeFileSync(
      kernelConfigPath,
      patchNextActionsConfig(
        readFileSync(kernelConfigPath, 'utf8'),
        process.execPath,
        join(options.pluginsDir, 'connectors/next-actions/server.mjs'),
      ),
      { mode: 0o600 },
    );
  const skillExtractionHost = createSkillExtractionHost({
    store,
    adapter: () => adapter,
    environments,
    catalog: catalogPorts,
    dataDir: options.paths.home,
    budget: () => readPreferences().taskTokenBudget ?? undefined,
    denied: () =>
      policyView.status === 'expired' ? (policyView.message ?? '当前策略不允许执行。') : undefined,
    changed: (event) => options.emitToRenderer(IPC.uiEvent, event),
  });
  if (options.pluginsDir)
    writeFileSync(
      kernelConfigPath,
      patchSkillExtractionConfig(
        readFileSync(kernelConfigPath, 'utf8'),
        process.execPath,
        join(options.pluginsDir, 'connectors/skill-drafts/server.mjs'),
      ),
      { mode: 0o600 },
    );
  const conversationAudit = desktopConversationAudit(
    baseEnv.EVOWORK_AUDIT_DESKTOP_TENANT,
    account,
    options.fetchFn,
  );
  const failedAuditTurns = new Set<string>();
  const pendingDisplay = new Map<string, Promise<void>>();
  const liveRoots = [...skillDirs(industrialSkills), ...(options.additionalSkillRoots ?? [])];
  const adapter = createAdapter({
    ...(conversationAudit
      ? { auditSubmission: conversationAudit.submit, bindAuditTurn: conversationAudit.bind }
      : {}),
    ...(options.deliveryTimeoutMs !== undefined
      ? { deliveryTimeoutMs: options.deliveryTimeoutMs }
      : {}),
    validateCwd: environments.validate,
    store,
    logger,
    skillRoots: liveRoots,
    resolvePreferredSkills: async (cwd) => {
      const officialRoot = options.pluginsDir
        ? (() => {
            const dir = join(options.pluginsDir, 'skills');
            try {
              return realpathSync(dir);
            } catch {
              return dir;
            }
          })()
        : undefined;
      const listed = await adapter.listSkills([cwd]);
      const names: string[] = [];
      for (const entry of listed.data) {
        for (const skill of entry.skills) {
          if (!skill.enabled || skill.scope === 'system') continue;
          const resolvedPath = (() => {
            try {
              return realpathSync(skill.path);
            } catch {
              return skill.path;
            }
          })();
          if (officialRoot && isDescendantPath(officialRoot, resolvedPath)) continue;
          const policyText = catalogPorts.io.readText(
            join(dirname(skill.path), 'agents', 'openai.yaml'),
          );
          if (!skillAllowsImplicit(policyText)) continue;
          names.push(skill.name);
        }
      }
      return names;
    },
    ...(kernelHooks
      ? {
          bundledHooks: {
            sourcePaths: [
              ...new Set([kernelHooks.sourcePath, realpathSync(kernelHooks.sourcePath)]),
            ],
            commands: kernelHooks.commands,
          },
        }
      : {}),
    readInstructions,
    ...(baseInstructions ? { baseInstructions } : {}),
    sessionOptions: {
      clientInfo: { name: 'evowork-desktop', version: options.appVersion },
      logger,
      // 具体怎么起内核（可执行文件、环境变量、stdio 帧）全在适配层里 ——
      // 宿主只传路径。下一个需要起内核的地方（EvoWork CLI，Q13）复用同一个 launcher
      launcher: createSpawnLauncher({
        appServerPath: options.appServerPath,
        kernelHome: options.paths.kernelHome,
        logger,
        /*
         * 内核的进程环境。hook 是**内核起的子进程**，环境从这里继承 ——
         * 所以 `EVOWORK_AUDIT_LOG` 必须在这一层给，而不是给我们自己的进程。
         * 在此之前没有任何地方设置它，于是 hook 每次都跳过审计写入，
         * `audit_log` 表一条记录都没有（10 §6 的"用户可见"从没成立过）。
         *
         * 令牌走进程环境（config.toml 的 env_key），**不落进内核的配置文件**。
         */
        extraEnvProvider: () => ({
          ...imageHost.environment,
          ...videoHost.environment,
          ...communicationHost.environment,
          ...ledger?.environment,
          ...nextActionsHost.environment,
          ...skillExtractionHost.environment,
          ...fileHost.environment,
          ...browserRoute.environment,
          MPLCONFIGDIR: join(options.paths.home, 'cache', 'matplotlib'),
          PYTHONDONTWRITEBYTECODE: '1',
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          ...(options.prebuiltRuntimeDir !== undefined && !process.env.EVOWORK_OFFICE_PYTHON?.trim()
            ? {
                EVOWORK_OFFICE_PYTHON:
                  officeInterpreter() ??
                  join(
                    options.prebuiltRuntimeDir!,
                    process.platform === 'win32' ? 'python.exe' : 'bin/python3',
                  ),
              }
            : {}),
        }),
        extraEnv: {
          ...computerUse.environment,
          EVOWORK_CUA_HOST_READY:
            process.platform === 'darwin' && computerUseReleaseVerified ? '1' : '0',
          EVOWORK_AUDIT_LOG: options.paths.auditLog,
          EVOWORK_POLICY_DATA_DIR: options.paths.home,
          EVOWORK_ARTIFACT_LOG: options.paths.artifactLog,
          ...(gatewayToken ? { EVOWORK_GATEWAY_TOKEN: gatewayToken } : {}),
        },
        ...(options.spawnFn ? { spawnFn: options.spawnFn } : {}),
      }),
    },
    // 适配层的事件是**任务视角**，渲染层要的是**组件视角**，翻译在 renderer-bridge 里
    onUiEvent: (event) => {
      communicationHost.service.onEvent(event);
      nextActionsHost.service.onEvent(event);
      fileHost.onEvent(event);
      if (
        ledger &&
        event.type === 'item-completed' &&
        event.item.type === 'mcpToolCall' &&
        event.item.server === 'business_ledger'
      ) {
        const ref = budgetFor(event.threadId);
        if (ref)
          void ledger.attachTask(event.item.result, ref).catch(() =>
            options.emitToRenderer(IPC.uiEvent, {
              type: 'ledger-changed',
              reply: { budgetWarning: true },
            } satisfies RendererEvent),
          );
      }
      if (event.type === 'turn-started') {
        const cwd = store.threads.get(event.threadId)?.cwd;
        if (cwd) services.watchWorkspace(cwd);
      }
      if (event.type === 'task-removed') {
        skillExtractionHost.removed(event.threadId);
        computerUse.endThread(event.threadId);
        imageHost.remove(event.threadId);
        videoHost.remove(event.threadId);
      }
      if (event.type === 'turn-completed') {
        computerUse.endTurn(event.threadId);
        imageHost.stop(event.threadId);
        videoHost.stopApprovals(event.threadId);
        // `mark_artifact` 在命令结束前已同步追加完整 JSON 行。先入库再通知 UI，
        // 否则 UI 立刻重读时会撞上“文件已生成，产物表还是空的”窗口。
        services.flushArtifactReports();
      }
      const display = () => {
        const visible =
          event.type === 'turn-completed' &&
          (failedAuditTurns.delete(JSON.stringify([event.threadId, event.turnId])) ||
            failedAuditTurns.delete(JSON.stringify([event.threadId, ''])))
            ? {
                ...event,
                status: 'failed' as const,
                error: { message: '最终答复未获企业审计确认。' },
              }
            : event;
        for (const mapped of translate(visible)) options.emitToRenderer(IPC.uiEvent, mapped);
      };
      if (conversationAudit && 'threadId' in event) {
        const thread = event.threadId;
        const previous = pendingDisplay.get(thread);
        const final =
          event.type === 'item-completed' &&
          event.item.type === 'agentMessage' &&
          event.item.phase !== 'commentary' &&
          typeof event.item.text === 'string'
            ? { turn: event.turnId ?? '', item: event.item.id, text: event.item.text }
            : undefined;
        if (previous || final) {
          const work = (async () => {
            await previous;
            if (final) await conversationAudit.final(thread, final.turn, final.item, final.text);
            display();
          })()
            .catch(() => {
              if (final) failedAuditTurns.add(JSON.stringify([thread, final.turn]));
              options.emitToRenderer(IPC.uiEvent, {
                type: 'turn-failed',
                taskId: thread,
                message: '最终答复未获企业审计确认。',
              });
            })
            .finally(() => {
              if (event.type === 'turn-completed') conversationAudit.forget(thread, event.turnId);
              if (pendingDisplay.get(thread) === work) pendingDisplay.delete(thread);
            });
          pendingDisplay.set(thread, work);
        } else {
          display();
          if (event.type === 'turn-completed') conversationAudit.forget(thread, event.turnId);
        }
      } else display();
      if (event.type === 'turn-completed') {
        if (event.status === 'completed' || event.status === 'failed') {
          const title = store.threads.get(event.threadId)?.title ?? '桌面任务';
          pushToPairedMobiles(
            event.status === 'completed' ? 'task_completed' : 'task_failed',
            title,
            event.threadId,
          );
        }
      }
      if (event.type === 'turn-completed' && event.status === 'completed') {
        void adapter.startNextQueued(event.threadId).catch((error: unknown) => {
          logger.warn('desktop.queue.start_failed', {
            errorClass: error instanceof Error ? error.name : 'UnknownError',
          });
        });
      }
    },
    onNotice: (notice: SessionNotice) => {
      computerUse.stop();
      imageHost.rotate();
      videoHost.rotate();
      fileHost.rotate();
      nextActionsHost.rotate();
      skillExtractionHost.rotate();
      if (notice.kind === 'kernel-lost' || notice.kind === 'kernel-failed')
        communicationHost.rotate();
      if (notice.kind === 'kernel-restarted') void communicationHost.service.start();
      if (notice.kind === 'kernel-lost') services.onKernelExit();
      if (notice.kind === 'kernel-lost' || notice.kind === 'kernel-failed') {
        for (const resolve of approvalReplies.values()) resolve({ decision: 'cancel' });
        approvalReplies.clear();
        pendingApprovalById.clear();
      }
      options.emitToRenderer(IPC.notice, notice);
    },
    // 降级一律显式（09 §3.3）：推给 UI，让它在设置里列出"当前不可用的能力"
    onDegrade: (report) => options.emitToRenderer(IPC.degrade, report),
    onPendingApprovalsChanged: (pending: readonly PendingApproval[]) =>
      options.emitToRenderer(
        IPC.pendingApprovals,
        pending.map((a) => toApprovalView(a, adapter.allowsAcceptForSession(a), Date.now())),
      ),
    // 审批最终落在用户身上（F14）。渲染进程不回复时这个 Promise 就一直悬着 ——
    // 那是正确的：交互式任务**不自动拒绝**（10 §3.6），超时策略在适配层里
    askApproval: (approval) => {
      // 档位可能在回合启动后才切成完全访问。`turn/start` 的旧策略不会追溯更新，
      // 因此在客户端审批边界补齐当前回合；硬拦截在策略层更早发生，不会走到这里。
      if (store.threads.get(approval.threadId)?.mode_id === 'full-access') {
        const reply = fullAccessApprovalReply(approval);
        if (reply) return Promise.resolve(reply);
      }
      return new Promise((resolve) => {
        approvalReplies.set(approval.id, resolve);
        pendingApprovalById.set(approval.id, approval);
        const view = toApprovalView(approval, adapter.allowsAcceptForSession(approval), Date.now());
        options.emitToRenderer(IPC.askApproval, view);
        mobileHost?.notifyApprovalRequested({
          approvalRequestId: approval.id,
          taskId: approval.threadId,
          kind:
            view.kind === 'command'
              ? 'command'
              : view.kind === 'fileChange'
                ? 'file_write'
                : view.kind === 'userInput'
                  ? 'user_input'
                  : 'permission',
          summary: view.impact ?? view.reason ?? '需要你确认操作',
          detail: view.command ?? view.question ?? view.reason ?? '请查看桌面任务详情',
          ...(view.cwd ? { cwdDisplay: view.cwd } : {}),
        });
        const title = store.threads.get(approval.threadId)?.title ?? '待你确认的任务';
        pushToPairedMobiles('approval', title, approval.threadId);
      });
    },
    onSideEffect: (effect) => {
      // 副作用的落点：通知中心、并发计数、预算闸门、产物识别、automation_run。
      logger.debug('desktop.side_effect', { reason: effect.kind.toUpperCase().replace(/-/g, '_') });
      routeSideEffect(effect);
    },
  });

  /**
   * 事件流的副作用 → 本机服务。
   *
   * 适配层刻意把副作用做成**数据**（`SideEffect[]`）而不是回调，这样"先落库、再推 UI、
   * 最后做副作用"的顺序是结构性的（09 §3.4）。这里是那些副作用真正被执行的地方。
   */
  function routeSideEffect(effect: {
    readonly kind: string;
    readonly threadId?: string;
    readonly status?: string;
    readonly turnId?: string;
    readonly item?: unknown;
  }): void {
    if (effect.kind === 'automation-run-finished' && effect.threadId) {
      // 定时任务的回合结束了 → 失败分类 → 连败计数 → 可能自动暂停（Q8 / 07 §8-2）
      const thread = store.threads.get(effect.threadId);
      const used = (thread?.token_input ?? 0) + (thread?.token_output ?? 0);
      services.onTurnFinished({
        threadId: effect.threadId,
        ok: effect.status === 'completed',
        ...(used > 0 ? { tokenUsage: used } : {}),
      });
      // 人还停在这一页时，历史必须从「执行中」变成终态，不能等他切走再切回来。
      options.emitToRenderer(IPC.uiEvent, {
        type: 'automations-changed',
      } satisfies RendererEvent);
      return;
    }
    if (effect.kind === 'artifact-scan' && effect.threadId) {
      // 信号 ②：`FileChange` item。逐条传递路径与动作，不能把“这个任务改了文件”退化成
      // “扫描整个工作区”——那会把任务开始前就存在的配置文件也认领为产物。
      const cwd = store.threads.get(effect.threadId)?.cwd;
      const item = effect.item as
        | {
            readonly type?: string;
            // kind 是 `PatchChangeKind`（带 tag 的对象），解码在 ingestFileChanges 里
            readonly changes?: readonly { readonly path: string; readonly kind?: unknown }[];
          }
        | undefined;
      if (cwd && item?.type === 'fileChange') {
        services.ingestFileChanges(cwd, effect.threadId, item.changes ?? [], effect.turnId);
      }
    }
  }

  const automationCatalog: { read?: () => Promise<ModelCatalogResult> } = {};
  const services = createLocalServices({
    environments,
    store,
    adapter,
    notify: (text) => {
      options.emitToRenderer(IPC.notice, { kind: 'automation', text });
      pushToPairedMobiles(classifyAutomationNoticeEvent(text), text);
    },
    // 安装进度单独一个频道：它要在同一个位置连续更新几分钟，
    // 走 notice 的话界面上会堆出几十条"正在下载 3%…4%…"
    onRuntimeProgress: (progress) => options.emitToRenderer(IPC.runtimeProgress, progress),
    onArtifactChanged: (threadId) => {
      for (const artifact of services.artifacts.listAllForProjects()) {
        if (artifact.threadId === threadId && artifact.fileState === 'PRESENT') {
          try {
            fileHost.journal.claim(threadId, artifact.path);
          } catch {
            /* cwd 外仍由产物索引展示 */
          }
        }
      }
      options.emitToRenderer(IPC.uiEvent, {
        type: 'task-results-updated',
        taskId: threadId,
      } satisfies RendererEvent);
    },
    ...(options.prebuiltRuntimeDir !== undefined
      ? {
          prebuiltRuntimeDir: options.prebuiltRuntimeDir,
          officeRuntimeRoot: join(options.paths.home, 'runtime', 'office'),
          officeCacheDirectory: join(options.paths.home, 'cache', 'matplotlib'),
        }
      : {}),
    ...(options.bundledFontPath !== undefined ? { bundledFontPath: options.bundledFontPath } : {}),
    isModelAvailable: async (modelId) => {
      const catalog = await automationCatalog.read?.();
      return catalog?.models.some((model) => model.id === modelId) ?? false;
    },
    logger,
  });
  services.startArtifactReports(options.paths.artifactLog);
  // 即使随包文件缺失也保留所选路径，让调用明确失败，不能暗中退回旧用户环境。
  const officeInterpreter = (): string | undefined =>
    services.probe.interpreter() ??
    (options.prebuiltRuntimeDir !== undefined && !process.env.EVOWORK_OFFICE_PYTHON?.trim()
      ? join(
          options.prebuiltRuntimeDir,
          process.platform === 'win32' ? 'python.exe' : 'bin/python3',
        )
      : undefined);

  let reconcileTimer: ReturnType<typeof setInterval> | undefined;
  let hubTimer: ReturnType<typeof setInterval> | undefined;
  let updateTimer: ReturnType<typeof setInterval> | undefined;
  /** 本机网关子进程（拓扑 A）。网关在服务器上时它一直是 undefined */
  let gateway: GatewayProcess | undefined;

  let mobileHost: DesktopMobileHost | undefined;
  const mobileNotifications = createDesktopNotificationStore(store.db);

  function pushToPairedMobiles(
    eventType:
      | 'approval'
      | 'task_completed'
      | 'task_failed'
      | 'automation_paused'
      | 'budget_exhausted'
      | 'trigger_skipped',
    displayTitle: string,
    taskId?: string,
  ): void {
    if (eventType !== 'approval') {
      try {
        mobileNotifications.record({
          kind: eventType,
          title: displayTitle,
          ...(taskId ? { threadId: taskId } : {}),
        });
      } catch {
        /* 通知落盘失败不阻断主流程 */
      }
    }
    const pushToken = account.accessToken();
    if (!relayUrl || !pushToken || !mobileHost) return;
    for (const dev of mobileHost.listPairedDevices()) {
      void notifyRelayPush({
        relayUrl,
        accessToken: pushToken,
        targetMobileDeviceId: dev.deviceId,
        eventType,
        displayTitle,
        ...(taskId ? { taskId } : {}),
        fetchFn: options.fetchFn,
      });
    }
  }

  const resolveApproval = (id: string, reply: ApprovalReply): void => {
    const pending = approvalReplies.get(id);
    if (!pending) {
      // 已经超时自动处理过了。**记一条**：静默丢弃会让"我明明点了允许"变成无从查起
      logger.warn('desktop.approval.stale_decision', { reason: 'ALREADY_RESOLVED' });
      return;
    }
    const approvalMeta = pendingApprovalById.get(id);
    approvalReplies.delete(id);
    pendingApprovalById.delete(id);
    pending(reply);
    if (approvalMeta) {
      mobileHost?.notifyApprovalResolved({
        approvalRequestId: id,
        taskId: approvalMeta.threadId,
        outcome:
          reply.decision === 'accept' || reply.decision === 'acceptForSession'
            ? 'allow_once'
            : reply.decision === 'decline'
              ? 'deny'
              : 'interrupted',
      });
    }
  };

  /*
   * 三个目录式页面的数据源。
   *
   * **复用 `services` 已经建好的那两个 repo**，不再建一套：同一张表两个入口
   * 是"两个模块各自对、合起来不对"最常见的起点（CLAUDE.md §9.1，这个项目里发生过四次）。
   * 审计的 repo 是新的 —— 那张表此前没有任何读写方。
   */
  const auditRepo = createAuditRepo(store.db);
  const shareRepo = createShareRepo(store.db);

  /**
   * 冷启动时收到的那条深链，等渲染层来领（02 §8）。
   *
   * **不能直接 `webContents.send`**：渲染层还没挂载、还没订阅事件时推过去就丢了 ——
   * 表现正是这条特性要防的「点了链接什么都没发生」。所以那一刻走**拉**：
   * 主进程存一条，渲染层挂载后来取一次。
   *
   * **判据是"订阅了没有"，不是"是不是冷启动"。** 这两件事此前被当成一回事，
   * 而在 macOS 上它们不是：用户在应用没开着的时候点一条分享链接，系统的 `open-url`
   * 会在 `whenReady` **之前**就来 —— 那是一次冷启动，但它走的不是 argv 那条路，
   * 而当时的代码把 `open-url` 一律当热路径推出去（2026-09-27 订正）。
   */
  let pendingDeeplink: DeeplinkDelivery | undefined;
  let subscribed = false;

  /**
   * 分享（Q10 / 08 §7）的装配。
   *
   * 端点与令牌**都从会话里现取**：未登录时 `uploader()` 回 undefined，流程会如实说
   * 「要先登录」而不是弹一个点了没反应的框（"不静默降级"在这个项目里的第 N 次落点）。
   *
   * 分享服务是**第三个云端进程**（`services/share`），与 identity 分开 ——
   * 后者的库不许存内容。所以端点单独配，不复用 `EVOWORK_IDENTITY_ORIGIN`。
   */
  function shareEndpoint(): string | undefined {
    const raw = process.env.EVOWORK_SHARE_ORIGIN?.trim() || account.origins.shareOrigin?.trim();
    return raw ? raw.replace(/\/$/, '') : undefined;
  }

  function shareFlowPorts() {
    const flow = createShareFlow({
      policy: () => ({
        // 企业策略可全局禁用分享（R11 / 08 §7.2 规则 6）
        enabled: !policyView.disableShare,
        ...(policyView.disableShare
          ? { reason: policyView.message ?? '你所在的组织已停用分享功能。' }
          : {}),
      }),
      findTarget: (artifactId) => {
        const row = services.artifacts
          .listAllForProjects()
          .find((a) => a.id === artifactId && a.fileState === 'PRESENT');
        if (!row) return undefined;
        return {
          artifactId: row.id,
          path: row.path,
          fileName: basename(row.path),
          sizeBytes: row.sizeBytes ?? 0,
          artifactTypeLabel: row.artifactType,
        };
      },
      fileExists: (path) => existsSync(path),
      readFile: async (path) => new Uint8Array(await readFile(path)),
      uploader: () => {
        const endpoint = shareEndpoint();
        const token = account.accessToken();
        if (!endpoint || !token) return undefined;
        return createUploader({ endpoint, token }, { fetch, now: () => Date.now(), logger });
      },
      persist: (row) =>
        shareRepo.insert({
          id: row.id,
          ...(row.artifactId ? { artifactId: row.artifactId } : {}),
          ...(row.threadId ? { threadId: row.threadId } : {}),
          url: row.url,
          expiresAt: row.expiresAt,
          hasPassword: row.hasPassword,
          visitCount: 0,
          createdAt: row.createdAt,
        }),
      attachShare: (artifactId, shareId) => services.artifacts.attachShare(artifactId, shareId),
      markRevoked: (shareId, at) => shareRepo.revoke(shareId, at),
      findShare: (shareId) => shareRepo.get(shareId),
      now: () => Date.now(),
      newId: () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      logger,
    });

    return {
      plan: (artifactId: string) => {
        const out = flow.plan(artifactId);
        return 'summary' in out
          ? ({ ok: true, plan: out } as const)
          : ({ ok: false, refused: out.refused } as const);
      },
      create: async (input: ShareCreateInput) => {
        const out = await flow.perform({
          artifactId: input.artifactId,
          ttl: input.ttl,
          ...(input.accessCode ? { accessCode: input.accessCode } : {}),
          confirmed: input.confirmed,
        });
        return out.ok
          ? ({ ok: true, shareId: out.shareId, url: out.url, expiresAt: out.expiresAt } as const)
          : ({ ok: false, refused: out.refused } as const);
      },
      createThread: async (input: ThreadShareInput) => {
        const out = await flow.performThread({
          threadId: input.threadId,
          fileName: input.fileName,
          markdown: input.markdown,
          ttl: input.ttl,
          ...(input.accessCode ? { accessCode: input.accessCode } : {}),
          confirmed: input.confirmed,
          previewed: input.previewed,
        });
        return out.ok
          ? ({ ok: true, shareId: out.shareId, url: out.url, expiresAt: out.expiresAt } as const)
          : ({ ok: false, refused: out.refused } as const);
      },
      revoke: (shareId: string) => flow.revokeShare(shareId),
      list: (): ShareListView => {
        const names = new Map(
          services.artifacts.listAllForProjects().map((a) => [a.id, basename(a.path)]),
        );
        return {
          rows: shareRepo.list().map((row) => ({
            id: row.id,
            name: row.artifactId ? (names.get(row.artifactId) ?? '（产物已删除）') : '（任务）',
            url: row.url,
            expiresAt: row.expiresAt,
            state: shareState(
              {
                id: row.id,
                artifactId: row.artifactId ?? '',
                createdAt: row.createdAt,
                expiresAt: row.expiresAt,
                hasPassword: row.hasPassword,
                ...(row.revokedAt !== undefined ? { revokedAt: row.revokedAt } : {}),
                accessCount: row.visitCount,
              },
              Date.now(),
            ),
            hasPassword: row.hasPassword,
            visitCount: row.visitCount,
          })),
        };
      },
    };
  }

  ensureAuditLog(options.paths.auditLog);

  /** 搬一次 hook 写的审计记录。**读之前先搬**，否则页面永远慢一拍 */
  const ingestAudit = (): void => {
    ingestAuditLog({
      path: options.paths.auditLog,
      insert: (records) => auditRepo.insertMany(records),
      logger,
    });
  };

  const catalogFetchOptions = () => ({
    baseUrl: gatewayBaseUrl,
    ...(gatewayToken ? { token: gatewayToken } : {}),
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
  });

  /**
   * 网关没起时**不要再 fetch 一次**。
   *
   * NO_KEYS 时 8787 上没人听，fetch 的 catch 会把原因改写成「连不上模型网关」。
   * 用户下一步该填密钥，不是去查网关进程 —— 两个模块各自都对，合起来把归因弄反了。
   */
  const readModelCatalog = async (): Promise<ModelCatalogResult> => {
    if (gateway && !gateway.result.started && gateway.result.reason !== 'REMOTE') {
      const reason =
        gateway.result.reason === 'NO_KEYS'
          ? ('no-keys' as const)
          : gateway.result.reason === 'NO_ENTRY'
            ? ('broken-install' as const)
            : ('unreachable' as const);
      computerUseModelCatalog = [];
      return { models: [], unavailable: gateway.result.notice, reason };
    }
    const result = await fetchModelCatalog(catalogFetchOptions());
    computerUseModelCatalog = result.models;
    return result;
  };
  automationCatalog.read = readModelCatalog;

  const gatewayProcessOptions = () => ({
    baseUrl: gatewayBaseUrl,
    // D11：本机网关常驻。`runsLocalGateway` 恒为 true。
    runsLocally: modelAccess.runsLocalGateway,
    entryPath: options.gatewayEntryPath ?? '',
    ...(gatewayToken ? { token: gatewayToken } : {}),
    env: gatewayRuntimeEnv,
    ...(options.spawnFn ? { spawnFn: options.spawnFn } : {}),
    logger,
  });

  const launchLocalGateway = async (): Promise<void> => {
    if (!options.gatewayEntryPath) return;
    const planned = gatewayProcessOptions();
    const plan = planLocalGateway(planned);
    if (plan.kind === 'skip') {
      gateway = plan.process;
      return;
    }
    /*
     * 先回收，再 spawn。顺序反了的话，新进程 bind 失败立刻退出，
     * 界面就是「本机网关启动后立刻退出了」——端口上其实还是上一只没退出的网关。
     */
    const reclaim = options.reclaimPort
      ? await options.reclaimPort(portOf(planned.baseUrl), planned.entryPath)
      : await reclaimStaleGateway({
          port: portOf(planned.baseUrl),
          entryPath: planned.entryPath,
          ...(options.spawnFn ? { listListeners: () => [] } : {}),
        });
    if (reclaim.status === 'blocked') {
      logger.warn('gateway.child.skipped', { reason: 'PORT_IN_USE' });
      gateway = {
        result: { started: false, reason: 'SPAWN_FAILED', notice: GATEWAY_PORT_IN_USE_NOTICE },
        exited: Promise.resolve(),
        stop() {},
      };
      return;
    }
    if (reclaim.status === 'reclaimed') {
      logger.info('gateway.child.reclaimed', { reason: 'STALE_PROCESS' });
    }
    gateway = startLocalGateway({
      ...planned,
      onSensitiveSummary: ({ threadId, summary }) => {
        if (!threadId || summary.totalProtected <= 0) return;
        const downgradedCount = Object.values(summary.downgraded ?? {}).reduce((a, b) => a + b, 0);
        const surrogateCount = summary.totalProtected - downgradedCount;
        const parts: string[] = [];
        if (surrogateCount > 0) parts.push(`已对 ${surrogateCount} 处敏感信息仿真后发送`);
        if (downgradedCount > 0) parts.push(`另有 ${downgradedCount} 处历史凭据已打码`);
        if (parts.length === 0) return;
        options.emitToRenderer(IPC.uiEvent, {
          type: 'sensitive-protection-summary',
          taskId: threadId,
          totalProtected: summary.totalProtected,
          downgradedCount,
          message: parts.join('，'),
        } satisfies RendererEvent);
      },
    });
  };

  const awaitGatewayReady = async (): Promise<boolean> => {
    const budget = options.gatewayReadyTimeoutMs ?? 8_000;
    if (!gateway?.result.started || budget <= 0) return true;
    return waitUntilGatewayReady({
      ...catalogFetchOptions(),
      readyTimeoutMs: budget,
    });
  };

  /**
   * 改完密钥 / 自定义模型之后重起网关，并把新的目录拉回来。
   *
   * **必须重起，不能只重拉目录**：模型表在网关进程的内存里（`main.ts` 启动时
   * 从进程环境算一次）。2026-09-06 为此付过一次代价：模型目录改了、代码与 dmg 都是新的，
   * 而界面上还是旧列表 —— 因为那个进程是几小时前起的。
   *
   * 重起之前**重新算一遍环境**：密钥刚从库里解密出来，自定义模型刚写进文件。
   */
  const restartGateway = async (): Promise<ModelCatalogResult> => {
    gatewayRuntimeEnv = composeGatewayEnv();
    gatewayToken = modelAccess.token();
    const previous = gateway;
    previous?.stop();
    gateway = undefined;
    /*
     * SIGKILL 发出去不等于端口已经让出来。不等的话，紧接着的 spawn 会因为
     * EADDRINUSE 立刻退出，设置页保存密钥就变成「网关启动后立刻退出了」。
     */
    await Promise.race([
      previous?.exited ?? Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, 2_000)),
    ]);
    await launchLocalGateway();
    const ready = await awaitGatewayReady();
    if (!ready) {
      return {
        models: [],
        reason: 'unreachable' as const,
        unavailable: '本机网关启动了但还没开始接受请求。等几秒再点「检查模型接入」。',
      };
    }
    return readModelCatalog();
  };

  /*
   * 设置页「用量与预算」的两个数（阶段 1；托管额度随 M10b）。
   *
   * 落在 `meta` 表而不是一个新文件：它们是**本机偏好**，与 `onboarded` 同一档。
   * 并发上限存的是**用户的意愿值**，生效值每次按当前机器重算 ——
   * 换了机器（或插了外接显示器把内存吃掉）之后，一个存下来的 3 不该继续生效
   * （10 §5.1：机器就是资源上限）。
   */
  const BUDGET_KEY = 'evowork.prefs.task_token_budget';
  const CONCURRENCY_KEY = 'evowork.prefs.concurrency';

  const readPreferences = (): PreferencesView => {
    const computed = computeConcurrencyLimit({
      totalMemoryBytes: totalmem(),
      cpuCount: cpus().length,
    });
    const rawBudget = Number(readMeta(store.db, BUDGET_KEY) ?? '');
    const rawConcurrency = Number(readMeta(store.db, CONCURRENCY_KEY) ?? '');
    return {
      ...(Number.isFinite(rawBudget) && rawBudget > 0 ? { taskTokenBudget: rawBudget } : {}),
      concurrencyComputed: computed,
      concurrencyLimit: applyUserPreference(
        computed,
        Number.isFinite(rawConcurrency) && rawConcurrency > 0 ? rawConcurrency : undefined,
      ),
    };
  };

  const writePreferences = (input: PreferencesInput): PreferencesView => {
    if (input.taskTokenBudget !== undefined) {
      // 0 / 负数 = 不限（用户清空了输入框）。**不报错** —— 那是一个合法的选择
      const value = Math.floor(input.taskTokenBudget);
      writeMeta(store.db, BUDGET_KEY, value > 0 ? String(value) : '');
    }
    if (input.concurrencyLimit !== undefined) {
      writeMeta(store.db, CONCURRENCY_KEY, String(Math.max(1, Math.floor(input.concurrencyLimit))));
    }
    return readPreferences();
  };

  const attachmentText = createAttachmentTextHost({
    home: options.paths.home,
    interpreter: officeInterpreter,
    ready: services.officeRuntime.initialize,
    runtimeRoot:
      (options.env ?? process.env).EVOWORK_OCR_RUNTIME ??
      join(options.paths.home, 'runtime', 'ocr'),
  });
  let uploadSequence = 0;
  const ingestAttachments = async (
    workspaceRoot: string,
    files: readonly { readonly name: string; readonly bytes: Uint8Array; readonly path?: string }[],
  ): Promise<readonly ComposerAttachmentView[]> => {
    if (
      files.some((file) =>
        ['docx', 'xlsx', 'pptx', 'rtf', 'pdf', 'zip'].includes(
          detectKind({ fileName: file.name, head: file.bytes.subarray(0, 512) }),
        ),
      )
    ) {
      await services.officeRuntime.initialize();
    }
    const ingest = createIngest({
      probe: services.probe,
      externalParser: createOfficeParser({ interpreter: officeInterpreter() }),
      store: {
        createUploadDir: (slug, at) => {
          uploadSequence += 1;
          const pad = (value: number): string => String(value).padStart(2, '0');
          const stamp =
            `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-` +
            `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
          const dir = join(workspaceRoot, 'uploads', `${stamp}-${slug}-${uploadSequence}`);
          mkdirSync(dir, { recursive: true });
          return `${dir}/`;
        },
        writeFile: (dir, relativePath, bytes) => writeFileSync(join(dir, relativePath), bytes),
        writeText: (dir, relativePath, text) =>
          writeFileSync(join(dir, relativePath), text, 'utf8'),
      },
    });
    const attachments: ComposerAttachmentView[] = [];
    // 整批一次交给管道：数量闸门（08 §3.4）只在那里判。逐个调的话它每次只看到 1 个，永远不拦
    const groups = await ingest.ingestEach(
      files.map((file) => ({ fileName: file.name, bytes: file.bytes })),
    );
    for (const [index, outcomes] of groups.entries()) {
      const file = files[index];
      if (!file) continue;
      for (const outcome of outcomes) {
        let originalPath = file.path;
        if (outcome.status === 'runtime-missing') {
          uploadSequence += 1;
          const dir = join(workspaceRoot, 'uploads', `dropped-${Date.now()}-${uploadSequence}`);
          mkdirSync(dir, { recursive: true });
          originalPath = join(dir, `original${extname(file.name).toLocaleLowerCase() || '.bin'}`);
          writeFileSync(originalPath, file.bytes);
        }
        const view = attachmentFromOutcome(
          outcome,
          `attachment-${randomUUID()}`,
          originalPath ?? file.name,
        );
        const savedOriginal =
          'uploadDir' in outcome
            ? join(outcome.uploadDir, `original${extname(file.name).toLowerCase() || '.bin'}`)
            : originalPath;
        attachments.push(
          outcome.status !== 'rejected' && savedOriginal
            ? await attachmentText.register(workspaceRoot, savedOriginal, view)
            : view,
        );
      }
    }
    return attachments;
  };
  const attachmentPorts = {
    pick: async (workspaceRoot: string): Promise<readonly ComposerAttachmentView[]> => {
      const paths = (await options.pickFiles?.()) ?? [];
      if (paths.length === 0) return [];
      const files: { name: string; bytes: Uint8Array; path: string }[] = [];
      const failures: ComposerAttachmentView[] = [];
      for (const path of paths) {
        try {
          const limit = ['.png', '.jpg', '.jpeg', '.webp'].includes(extname(path).toLowerCase())
            ? 20
            : 200;
          if (statSync(path).size > limit * 1024 * 1024) throw new Error('附件超过大小上限。');
          files.push({ name: basename(path), bytes: readFileSync(path), path });
        } catch {
          failures.push({
            id: `attachment-${randomUUID()}`,
            name: basename(path),
            kind: 'document',
            sizeLabel: '未添加',
            state: 'failed',
            error: '文件现在读不到，可能已被移动或没有读取权限。',
            references: [],
          });
        }
      }
      return [...failures, ...(await ingestAttachments(workspaceRoot, files))];
    },
    ingest: (
      workspaceRoot: string,
      files: readonly { readonly name: string; readonly bytes: Uint8Array }[],
    ) => ingestAttachments(workspaceRoot, files),
  };
  const officePreviewParser = createOfficeParser({
    assetOutput: 'temporary',
    interpreter: officeInterpreter,
  });
  const officeLayoutPreview = createOfficeLayoutPreview({
    ...(options.prebuiltRuntimeDir !== undefined && !process.env.EVOWORK_OFFICE_PYTHON?.trim()
      ? { fontDirectory: join(options.prebuiltRuntimeDir!, 'fonts') }
      : {}),
    render: (directory) =>
      renderPdfPages(
        directory,
        officeInterpreter() ??
          join(
            options.prebuiltRuntimeDir ?? join(options.paths.home, 'runtime/office'),
            process.platform === 'win32' ? 'python.exe' : 'bin/python3',
          ),
      ),
  });

  const automationPorts = {
    save: (input: AutomationMutationInput & { readonly id: string }): void => {
      const existing = services.automations.get(input.id);
      services.automations.save({
        id: input.id,
        name: input.name,
        prompt: input.prompt,
        deviceId: store.deviceId,
        schedule: input.schedule,
        timezone: input.timezone,
        // 编辑暂停中的规则不能顺带恢复；状态只由明确的暂停/恢复动作修改。
        status: existing?.status ?? 'ACTIVE',
        misfirePolicy: input.misfirePolicy,
        catchupWindowMs: input.catchupWindowHours * 3_600_000,
        wakeSystem: input.wakeSystem,
        budgetLimit: input.budgetLimit,
        workspaces: input.workspaces,
        modelId: input.modelId,
      });
    },
    setStatus: (id: string, status: 'ACTIVE' | 'PAUSED'): void => {
      services.automations.updateAutomation(id, {
        status,
        ...(status === 'ACTIVE' ? { consecutiveFailures: 0 } : {}),
      });
    },
    migrate: (id: string): void => {
      services.automations.updateAutomation(id, { deviceId: store.deviceId });
    },
    run: async (id: string, test: boolean): Promise<void> => {
      const automation = services.automations.get(id);
      if (!automation) throw new Error('找不到这条自动化。');
      await services.scheduler.fire(automation, Date.now(), test ? 'MANUAL_TEST' : 'MANUAL');
    },
  };

  /*
   * 插件 Hub（13，H1）。出网只在 hub-client；什么时候能出网由 hub-host 判：
   * 登录了才自动拉，未登录要用户在设置里打开（HUB-Q3=B）。官方源的地址由部署给，
   * 公钥钉死在 hub-config.ts —— H2 之前公钥是空的，Hub 如实显示「还没有接入」、一个请求都不发。
   */
  // 4.7 ③：有离线包就只读离线包（不出网），否则走在线的官方源
  const hubOffline = offlineHubSource(process.env, options.hubTrustedKeys);
  const hubPorts: HubHostPorts = {
    catalog: catalogPorts,
    client: createNodeHubPorts({
      cacheRoot: join(options.paths.home, 'hub', hubOffline ? 'offline-cache' : 'cache'),
      ...(hubOffline ? { fetch: createBundleFetch(hubOffline.dir) } : {}),
    }),
    source: hubOffline?.source ?? officialHubSource(process.env, options.hubTrustedKeys),
    ...(hubOffline
      ? {
          offline: {
            builtAt: readBundleManifest(hubOffline.dir)?.builtAt,
            allowlist: parseAllowlist(readBundleAllowlist(hubOffline.dir)),
          },
        }
      : {}),
    sourceName: OFFICIAL_HUB_NAME,
    appVersion: options.appVersion,
    officialOff: officialHubDisabled(process.env),
    orgDisabled: () => policyView.disableOfficialHub,
    signedIn: () => account.signedIn(),
    // 用户机器上没有 node：stdio 连接器的 JS 用 Electron 自己跑（HUB-Q6a=A，同 browser / cua）
    nodeRuntime: { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } },
    pythonCommand: officeInterpreter,
    officeRuntime: services.officeRuntime,
    setSkillEnabledByPath: async (path, enabled) => {
      await adapter.setSkillEnabled({ path, enabled });
    },
    reloadMcp: () => adapter.reloadMcpServers(),
    now: () => Math.floor(Date.now() / 1000),
    runtime: {},
  };

  /*
   * 在线升级（在线升级提案 §4 B4）。出网只在 update-check.ts；请求不带令牌、设备 id、版本号（Q46）。
   * runtime 与上面的自动检查定时器共用，所以设置页看到的永远是同一份状态。
   */
  const updateHost = {
    runtime: updates.createUpdateRuntime(),
    ports: {
      appVersion: options.appVersion,
      platform: process.platform,
      arch: process.arch,
      feed: updates.updateFeedFrom(process.env),
      keys: UPDATE_PUBLIC_KEYS,
      signedIn: () => account.signedIn(),
      prefsPath: join(options.paths.home, 'update.json'),
      downloadsDir: () => options.downloadsDir ?? join(homedir(), 'Downloads'),
      fetch: (url, init) => fetch(url, { signal: init.signal, headers: init.headers }),
      now: () => Date.now(),
      openPath: async (path) => {
        if (!options.openPath) throw new Error('这个构建打不开文件：没有注入 openPath');
        await options.openPath(path);
      },
      spawnInstaller: (path, args) =>
        new Promise<void>((resolve, reject) => {
          const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
          const spawnInstallerProcess = options.spawnFn ?? spawn;
          const child = spawnInstallerProcess(path, [...args], {
            detached: true,
            stdio: 'ignore',
            env,
          });
          child.once('error', reject);
          child.once('spawn', () => {
            child.unref();
            resolve();
          });
        }),
      ...macUpdatePorts(options.spawnFn),
      quit: () => options.quit?.(),
      emit: (view) => options.emitToRenderer(IPC.updateStatus, view),
      quitImpact: () => updateQuitImpact(),
      logger,
    } satisfies updates.UpdateHostPorts,
  };

  /** 「退出并打开安装包」之前要告诉用户的：哪些事会被打断（原型确认过的那个确认框） */
  const updateQuitImpact = (): UpdateQuitImpactView => {
    const runningTasks = store.threads
      .queryThreadIds({ statuses: ['running', 'planning'] })
      .map((id) => store.threads.get(id)?.title ?? '未命名的任务');
    const now = Date.now();
    const upcoming = services.automations
      .listActive(store.deviceId)
      .map((a) => ({ automation: a, at: nextFire(a.schedule, now, a.timezone) }))
      .filter(
        (x): x is { automation: (typeof x)['automation']; at: number } =>
          x.at !== undefined && x.at - now <= 24 * 60 * 60 * 1000,
      )
      .sort((x, y) => x.at - y.at)
      .slice(0, 3)
      .map(({ automation, at }) => ({
        name: automation.name,
        at,
        whenMissed: whenMissedCopy(automation),
      }));
    return { runningTasks, upcoming, runtimeInstalling: services.officeRuntime.installing() };
  };

  const ocrRoot =
    (options.env ?? process.env).EVOWORK_OCR_RUNTIME ?? join(options.paths.home, 'runtime', 'ocr');
  const ocrBundle = (options.env ?? process.env).EVOWORK_OCR_BUNDLE;
  const ocrBundleDigest = (options.env ?? process.env).EVOWORK_OCR_BUNDLE_DIGEST;
  const ocrRuntimeStatus = async () => {
    let installed = false;
    try {
      verifyOcrRuntime(ocrRoot);
      installed = true;
    } catch {
      /* Missing or damaged is observable. */
    }
    if (installed)
      return {
        installed: true,
        canInstall: false,
        message: '本地 OCR 引擎可用；PDF 渲染另需办公扩展。',
      };
    if (ocrBundle && ocrBundleDigest) {
      try {
        const bundle = await inspectOcrBundle(ocrBundle, ocrBundleDigest);
        return {
          installed: false,
          canInstall: true,
          bytes: bundle.bytes,
          message: '可从已配置的离线包安装本地 OCR 组件。',
        };
      } catch {
        return {
          installed: false,
          canInstall: false,
          message: 'OCR 离线包校验失败，请检查部署包。',
        };
      }
    }
    return {
      installed: false,
      canInstall: false,
      message:
        '此版本尚未配置可验证的 OCR 发行包。可由管理员配置离线包；不会下载或执行未校验的程序。',
    };
  };
  let library: LibraryHost | undefined;
  let libraryReady: Promise<LibraryHost> | undefined;
  const getLibraryHost = (): Promise<LibraryHost> => {
    libraryReady ??= createLibraryHost({
      restrictedReader: options.restrictedReader,
      home: options.paths.home,
      interpreter: officeInterpreter,
      ready: services.officeRuntime.initialize,
      db: store.db,
      databasePath: options.paths.db,
      artifacts: () => services.artifacts.listAllForProjects(),
      projects: () => createProjectRepo(store.db).list(),
      projectOfThread: (id) => {
        const environment = environments.task(id);
        if (environment) return environment.projectId ?? undefined;
        const cwd = store.threads.get(id)?.cwd;
        return cwd ? ownerProjectOf(cwd, createProjectRepo(store.db).list(), homedir()) : undefined;
      },
      approveArtifact: async (artifact) => {
        if (!artifact.threadId) return false;
        const cwd = store.threads.get(artifact.threadId)?.cwd;
        if (!cwd) return false;
        try {
          const root = await environments.validate(cwd),
            path = await realpath(artifact.path);
          if (classifyPath(path, { home: homedir(), workspaceRoot: root }).verdict !== 'allow')
            return false;
          return isDescendantPath(root, path) && path === artifact.path;
        } catch {
          return false;
        }
      },
      pickFiles: async () => (await options.pickFiles?.()) ?? [],
      openPath: async (path) => {
        if (!options.openPath) throw new Error('此构建不能打开本机文件。');
        await options.openPath(path);
      },
      ...((options.env ?? process.env).EVOWORK_OCR_RUNTIME
        ? { runtimeRoot: (options.env ?? process.env).EVOWORK_OCR_RUNTIME }
        : {}),
    }).then((host) => {
      library = host;
      return host;
    });
    return libraryReady;
  };

  const agentWorkspaceRunner = new AgentWorkspaceRunner(store, adapter, async (cwd) => {
    if (policyView.status === 'expired') throw new Error('执行策略已过期。');
    await environments.validate(cwd);
  });
  const relayUrl = login
    ? undefined
    : options.relayUrl?.trim() || baseEnv.EVOWORK_RELAY_WS_URL?.trim() || undefined;
  const mobileStatusView = () => {
    const snap = mobileHost?.getStatus();
    return {
      relayConfigured: Boolean(relayUrl),
      transportState: snap?.transportState ?? ('disconnected' as const),
      pairedDevices: snap?.pairedDevices ?? [],
      ...(snap?.pendingPairing ? { pendingPairing: snap.pendingPairing } : {}),
    };
  };
  const emitMobileStatus = (): void => {
    options.emitToRenderer(IPC.mobileStatus, mobileStatusView());
  };

  if (relayUrl) {
    const pendingFormWriteCommits = new Map<string, () => Promise<void>>();
    const redactOcrText = createSensitiveOcrRedactor();
    const gatewayExtractors = createGatewayFormExtractors({
      resolveGateway: async () => {
        if (!gatewayBaseUrl) return undefined;
        const catalog = await readModelCatalog();
        const availableModels = catalog.models.filter((m) => !m.denied);
        const visionEntry = availableModels.find((m) =>
          m.capabilities.some((c) => c.id === 'image-input' && c.available),
        );
        const defaultEntry = availableModels[0];
        return {
          baseUrl: gatewayBaseUrl,
          ...(gatewayToken ? { token: gatewayToken } : {}),
          ...(visionEntry ? { visionModel: visionEntry.id } : {}),
          ...(defaultEntry ? { textModel: defaultEntry.id } : {}),
        };
      },
      fetchFn: options.fetchFn,
    });
    const runLocalOcr = createLocalOcrRunner({
      runtimeRoot: join(options.paths.home, 'runtime', 'ocr'),
      cacheRoot: join(options.paths.home, 'cache', 'mobile-ocr'),
      interpreter: officeInterpreter,
    });
    const mobileForms = createDesktopMobileFormEngine({
      attachmentsDir: join(options.paths.home, 'mobile-attachments'),
      skillDirs: options.pluginsDir ? [skillRoot] : [],
      getRecognitionPolicy: async () => {
        const sensitive = policyView.sensitive as
          (typeof policyView.sensitive & { readonly blockImages?: boolean }) | undefined;
        const blockImages = sensitive?.enabled === true && sensitive.blockImages === true;
        const catalog = await readModelCatalog();
        const visionSupported = catalog.models.some(
          (m) => !m.denied && m.capabilities.some((c) => c.id === 'image-input' && c.available),
        );
        return { visionSupported, blockImages };
      },
      extractWithVisionModel: gatewayExtractors.extractWithVisionModel,
      runLocalOcr,
      redactOcrText,
      extractFromOcrText: gatewayExtractors.extractFromOcrText,
      cropImageRegion: createImageBboxCropper(officeInterpreter),
      writeFormTarget: createSpreadsheetFormWriter({ interpreter: officeInterpreter }),
      onAddToLibrary: async (attachments) => {
        const lib = await getLibraryHost();
        for (const att of attachments) {
          await lib.joinAttachment(att.filePath);
        }
      },
      requestWriteApproval: async ({ template, targetSummary, commitWrite }) => {
        const approvalRequestId = `form_write_${randomUUID()}`;
        pendingFormWriteCommits.set(approvalRequestId, commitWrite);
        mobileHost?.notifyApprovalRequested({
          approvalRequestId,
          taskId: `form:${template.id}`,
          kind: 'file_write',
          summary: '需要你确认：写入文件',
          detail: targetSummary,
        });
        pushToPairedMobiles('approval', `写入「${template.title}」待确认`, `form:${template.id}`);
        return { approvalRequestId };
      },
    });

    const mobileArtifacts = createDesktopMobileArtifactService({
      desktopName: hostname(),
      findArtifact: (artifactId) => {
        const found = services.artifacts
          .listAllForProjects()
          .find((item) => item.id === artifactId);
        if (!found) return undefined;
        return {
          id: found.id,
          title: found.title,
          path: found.path,
          artifactType: found.artifactType,
        };
      },
      readSpreadsheetTable: createSpreadsheetTableReader(officeInterpreter),
      renderPageImage: createPdfPagePreviewRenderer(officeInterpreter),
      createShareLink: async (artifactId) => {
        const out = await shareFlowPorts().create({
          artifactId,
          ttl: '7d',
          confirmed: true,
        });
        if (!out.ok) {
          return { ok: false, reason: out.refused };
        }
        return { ok: true, shareUrl: out.url };
      },
      ...(options.openPath ? { openPathOnDesktop: options.openPath } : {}),
    });

    mobileHost = createDesktopMobileHost({
      desktopDeviceId: store.deviceId,
      desktopName: hostname(),
      relayUrl,
      vault: modelAccess.accountVault,
      getAccessToken: () => account.accessToken(),
      autoReconnect: true,
      heartbeatIntervalMs: 25_000,
      logger,
      onStateChange: () => emitMobileStatus(),
      onPairingRequest: () => emitMobileStatus(),
      bridge: {
        getCapabilities: async () => {
          const sensitive = policyView.sensitive as
            (typeof policyView.sensitive & { readonly blockImages?: boolean }) | undefined;
          const blockImages = sensitive?.enabled === true && sensitive.blockImages === true;
          const catalog = await readModelCatalog();
          const visionSupported = catalog.models.some((m) =>
            m.capabilities.some((c) => c.id === 'image-input' && c.available),
          );
          const recognitionRoute = blockImages
            ? 'local_ocr_blocked_images'
            : visionSupported
              ? 'vision'
              : 'local_ocr_no_vision';
          const projects = createProjectRepo(store.db)
            .list()
            .map((p) => ({ id: p.id, name: p.name }));
          const availableForms = mobileForms.listTemplates().map((t) => ({
            id: t.id,
            title: t.title,
            skillId: t.skillId,
            skillTitle: t.skillTitle,
            fields: t.fields,
            target: t.target,
          }));
          return {
            visionSupported,
            blockImages,
            recognitionRoute,
            availableForms,
            projects,
          };
        },
        listTasks: async () => {
          const ids = store.threads.queryThreadIds({}).slice(0, 50);
          const projectsById = new Map(
            createProjectRepo(store.db)
              .list()
              .map((p) => [p.id, p.name]),
          );
          return ids
            .map((id) => store.threads.get(id))
            .filter((row): row is NonNullable<typeof row> => row !== undefined)
            .map((row) => {
              const hasPending = [...pendingApprovalById.values()].some(
                (a) => a.threadId === row.thread_id,
              );
              const mappedStatus = hasPending
                ? ('waiting_approval' as const)
                : row.derived_status === 'running' || row.derived_status === 'planning'
                  ? ('running' as const)
                  : row.derived_status === 'failed'
                    ? ('failed' as const)
                    : row.derived_status === 'interrupted'
                      ? ('stopped' as const)
                      : row.derived_status === 'pending'
                        ? ('waiting_approval' as const)
                        : ('completed' as const);
              const projectName = row.project_id ? projectsById.get(row.project_id) : undefined;
              return {
                id: row.thread_id,
                title: row.title || '未命名的任务',
                status: mappedStatus,
                ...(projectName ? { projectName } : {}),
                isAutomation: row.automation_id !== null,
                updatedAt: row.updated_at ?? Date.now(),
              };
            });
        },
        getTaskDetail: async (taskId) => {
          const row = store.threads.get(taskId);
          if (!row) return undefined;
          const opened = await actions.openTask({ threadId: taskId });
          const updatedAt = row.updated_at ?? Date.now();
          const entries: import('@evowork/mobile-protocol').TaskDetailEntry[] = [];
          const toolLines: string[] = [];
          const flushTools = (key: string): void => {
            if (toolLines.length === 0) return;
            entries.push({
              kind: 'tool_summary',
              id: `tools:${key}`,
              summary: `执行了 ${toolLines.length} 项操作`,
              details: [...toolLines],
            });
            toolLines.length = 0;
          };

          for (const item of opened.items) {
            const text = typeof item.text === 'string' ? item.text : undefined;
            if (item.type === 'userMessage' && text) {
              flushTools(item.id);
              entries.push({ kind: 'user', id: item.id, text, createdAt: updatedAt });
            } else if (item.type === 'agentMessage' && text) {
              flushTools(item.id);
              entries.push({ kind: 'assistant', id: item.id, text, createdAt: updatedAt });
            } else if (
              item.type === 'commandExecution' ||
              item.type === 'fileChange' ||
              item.type === 'mcpToolCall' ||
              item.type === 'webSearch'
            ) {
              const label =
                typeof item.command === 'string'
                  ? item.command
                  : typeof item.tool === 'string'
                    ? item.tool
                    : typeof item.label === 'string'
                      ? item.label
                      : item.type;
              toolLines.push(label);
            }
          }
          flushTools('tail');

          for (const art of services.artifacts.listForThread(taskId)) {
            entries.push({
              kind: 'artifact',
              id: art.id,
              artifactId: art.id,
              name: art.title,
              pathDisplay: art.path,
              action: art.operationKind === 'CREATED' ? 'created' : 'updated',
            });
          }
          const pending = [...pendingApprovalById.values()].find((a) => a.threadId === taskId);
          const pendingView = pending
            ? toApprovalView(pending, adapter.allowsAcceptForSession(pending), Date.now())
            : undefined;
          return {
            taskId,
            title: row.title || '未命名的任务',
            status: pending
              ? 'waiting_approval'
              : row.derived_status === 'running' || row.derived_status === 'planning'
                ? 'running'
                : row.derived_status === 'failed'
                  ? 'failed'
                  : row.derived_status === 'interrupted'
                    ? 'stopped'
                    : 'completed',
            updatedAt,
            entries,
            ...(pending && pendingView
              ? {
                  pendingApproval: {
                    approvalRequestId: pending.id,
                    taskId,
                    kind:
                      pendingView.kind === 'command'
                        ? 'command'
                        : pendingView.kind === 'fileChange'
                          ? 'file_write'
                          : pendingView.kind === 'userInput'
                            ? 'user_input'
                            : 'permission',
                    summary: pendingView.impact ?? pendingView.reason ?? '需要你确认操作',
                    detail:
                      pendingView.command ??
                      pendingView.question ??
                      pendingView.reason ??
                      '请查看桌面任务详情',
                    ...(pendingView.cwd ? { cwdDisplay: pendingView.cwd } : {}),
                  },
                }
              : {}),
          };
        },
        startTask: async (payload) => {
          const res = await actions.send({
            text: payload.prompt,
            modeId: 'request-approval',
            ...(payload.projectId ? { projectId: payload.projectId } : {}),
          });
          if (!res.threadId) throw new Error('TASK_START_FAILED');
          return { taskId: res.threadId };
        },
        followupTask: async ({ taskId, prompt }) => {
          await actions.send({ threadId: taskId, text: prompt, modeId: 'request-approval' });
        },
        interruptTask: async ({ taskId }) => {
          await actions.interrupt(taskId);
        },
        decideApproval: async (payload) => {
          const pendingFormCommit = pendingFormWriteCommits.get(payload.approvalRequestId);
          if (pendingFormCommit) {
            pendingFormWriteCommits.delete(payload.approvalRequestId);
            if (payload.decision === 'allow_once') {
              await pendingFormCommit();
            }
            mobileHost?.notifyApprovalResolved({
              approvalRequestId: payload.approvalRequestId,
              taskId: payload.taskId,
              outcome: payload.decision,
            });
            return { outcome: payload.decision };
          }
          const exists = pendingApprovalById.has(payload.approvalRequestId);
          if (!exists) return { outcome: 'resolved_on_desktop' };
          resolveApproval(payload.approvalRequestId, {
            decision: payload.decision === 'allow_once' ? 'accept' : 'decline',
          });
          return { outcome: payload.decision };
        },
        listInbox: async () => {
          const items: import('@evowork/mobile-protocol').InboxItemView[] = [];
          for (const approval of pendingApprovalById.values()) {
            const thread = store.threads.get(approval.threadId);
            const view = toApprovalView(approval, false, Date.now());
            items.push({
              id: `apr:${approval.id}`,
              kind: 'approval',
              title: thread?.title || '待确认任务',
              detail: view.impact ?? view.command ?? '需要你确认操作',
              action: 'open_task',
              actionLabel: '去确认',
              taskId: approval.threadId,
              createdAt: Date.now(),
              read: false,
            });
          }
          for (const auto of services.automations.listAll(store.deviceId)) {
            if (auto.status === 'PAUSED' && auto.consecutiveFailures >= 3) {
              items.push({
                id: `auto:${auto.id}`,
                kind: 'automation_paused',
                title: auto.name,
                detail: `连续失败 ${auto.consecutiveFailures} 次，已自动暂停`,
                action: 'resume_automation',
                actionLabel: '恢复',
                automationId: auto.id,
                createdAt: auto.lastFireTime ?? Date.now(),
                read: false,
              });
            } else if (auto.status === 'PAUSED' && auto.budgetLimit > 0) {
              const latestRun = services.automations.listRuns(auto.id, 1)[0];
              const usedTokens =
                typeof latestRun?.token_usage === 'number' ? latestRun.token_usage : 0;
              const failureClass =
                typeof latestRun?.failure_class === 'string' ? latestRun.failure_class : '';
              if (usedTokens >= auto.budgetLimit || failureClass.toUpperCase().includes('BUDGET')) {
                items.push({
                  id: `budget:${auto.id}`,
                  kind: 'budget_exhausted',
                  title: auto.name,
                  detail: `已达预算上限（${auto.budgetLimit.toLocaleString()} tokens），已暂停`,
                  action: 'extend_budget',
                  actionLabel: '追加预算并恢复',
                  automationId: auto.id,
                  createdAt: auto.lastFireTime ?? Date.now(),
                  read: false,
                });
              }
            }
          }
          try {
            const persisted = mobileNotifications.list(40);
            for (const entry of persisted) {
              items.push(entry);
            }
          } catch {
            /* 容错：无 notification 表时退回实时事件 */
          }
          return items;
        },
        actInbox: async (payload) => {
          if (payload.itemId.startsWith('nt:')) {
            try {
              mobileNotifications.markRead(payload.itemId);
            } catch {
              /* 忽略已读落盘失败 */
            }
          }
          if (payload.action === 'resume_automation' && payload.automationId) {
            services.automations.updateAutomation(payload.automationId, {
              status: 'ACTIVE',
              consecutiveFailures: 0,
            });
            return { ok: true };
          }
          if (payload.action === 'extend_budget') {
            if (payload.automationId) {
              const auto = services.automations.get(payload.automationId);
              if (auto) {
                const currentLimit = auto.budgetLimit;
                const nextLimit = Math.max(currentLimit + 50_000, Math.round(currentLimit * 1.5));
                services.automations.save({
                  ...auto,
                  budgetLimit: nextLimit,
                  status: 'ACTIVE',
                  consecutiveFailures: 0,
                });
                options.emitToRenderer(IPC.uiEvent, {
                  type: 'automations-changed',
                } satisfies RendererEvent);
              }
            } else {
              const current = readPreferences().taskTokenBudget ?? 0;
              const nextBudget = Math.max(current + 100_000, Math.round(current * 1.5));
              writePreferences({ taskTokenBudget: nextBudget });
            }
            return { ok: true };
          }
          return { ok: true };
        },
        listAutomations: async () =>
          services.automations.listAll(store.deviceId).map((a) => ({
            id: a.id,
            name: a.name,
            enabled: a.status === 'ACTIVE',
            pausedByFailures: a.status === 'PAUSED' && a.consecutiveFailures >= 3,
          })),
        toggleAutomation: async ({ automationId, enabled }) => {
          services.automations.updateAutomation(automationId, {
            status: enabled ? 'ACTIVE' : 'PAUSED',
            ...(enabled ? { consecutiveFailures: 0 } : {}),
          });
          return { enabled };
        },
        readUsage: async () => {
          const dec = account.decorate();
          return {
            usedTokens: dec.quotaUsed ?? 0,
            limitTokens: dec.quotaLimit ?? 0,
          };
        },
        initUpload: (payload) => mobileForms.initUpload(payload),
        appendUploadChunk: (payload) => mobileForms.appendUploadChunk(payload),
        extractForm: (payload) => mobileForms.extractForm(payload),
        getFieldCrop: (payload) => mobileForms.getFieldCrop(payload),
        submitForm: (payload) => mobileForms.submitForm(payload),
        previewArtifact: (payload) => mobileArtifacts.previewArtifact(payload),
        shareArtifact: (artifactId) => mobileArtifacts.shareArtifact(artifactId),
        openArtifactOnDesktop: (artifactId) => mobileArtifacts.openOnDesktop(artifactId),
      },
    });
  }

  const actions = createRendererActions({
    mobileCompanion: {
      relayConfigured: Boolean(relayUrl),
      getStatus: () => mobileStatusView(),
      startPairing: async () => {
        if (!mobileHost) {
          return { ok: false, reason: '尚未配置手机中继服务地址（EVOWORK_RELAY_WS_URL）。' };
        }
        const started = await mobileHost.startPairing();
        emitMobileStatus();
        if (!started.ok) {
          const reasonMap = {
            KEYRING_UNAVAILABLE: '当前电脑没有可用的系统密钥库，无法安全保存配对密钥。',
            NOT_SIGNED_IN: '请先登录 EvoWork 账号后再绑定手机。',
            CONNECT_FAILED: '无法连接到手机中继服务，请检查网络或中继地址。',
          } as const;
          return { ok: false, reason: reasonMap[started.reason] };
        }
        return {
          ok: true,
          qrUri: started.qrUri,
          desktopFingerprint: started.payload.desktopFingerprint,
          expiresAt: started.payload.expiresAt,
        };
      },
      confirmPairing: async ({ pairingNonce, accept }) => {
        const ok = mobileHost ? await mobileHost.confirmPairing(pairingNonce, accept) : false;
        emitMobileStatus();
        return { ok, status: mobileStatusView() };
      },
      revokeMobile: async ({ deviceId }) => {
        const ok = mobileHost ? await mobileHost.revokePairedMobile(deviceId) : false;
        const internalSecret = baseEnv.EVOWORK_RELAY_INTERNAL_SECRET?.trim();
        if (ok && relayUrl && internalSecret) {
          void notifyRelayRevoke({
            relayUrl,
            internalSecret,
            deviceId,
            fetchFn: options.fetchFn,
          });
        }
        emitMobileStatus();
        return { ok, status: mobileStatusView() };
      },
    },
    managedConversationAudit: Boolean(conversationAudit),
    ...(login
      ? {
          bindBillingApp(thread: string, app?: string | null) {
            if (app === undefined) return;
            if (app && !applications.some((a) => a.id === app)) throw new Error('无效的业务应用');
            store.db.exec(
              'CREATE TABLE IF NOT EXISTS local_billing_apps(thread_key TEXT PRIMARY KEY,app_id TEXT NOT NULL)',
            );
            if (app)
              store.db
                .prepare('INSERT OR REPLACE INTO local_billing_apps VALUES(?,?)')
                .run(thread, app);
            else store.db.prepare('DELETE FROM local_billing_apps WHERE thread_key=?').run(thread);
          },
        }
      : {}),
    agentWorkspaceRunner,
    fileHost,
    mediaUrl: (path, mimeType) => mediaHost.register(path, mimeType),
    library: getLibraryHost,
    ocrRuntime: {
      status: ocrRuntimeStatus,
      install: async () => {
        if (!ocrBundle || !ocrBundleDigest) throw new Error('尚未配置可验证的 OCR 离线包。');
        await installOcrBundle({
          bundle: ocrBundle,
          digest: ocrBundleDigest,
          destination: ocrRoot,
        });
        return ocrRuntimeStatus();
      },
    },
    updateHost,
    ...(options.openExternal ? { openExternal: options.openExternal } : {}),
    ...(options.showItemInFolder || options.openPath
      ? {
          revealPath: async (target: string) => {
            if (options.showItemInFolder) return options.showItemInFolder(target);
            if (options.openPath) return options.openPath(dirname(target));
          },
        }
      : {}),
    adapter,
    store,
    logger,
    resolveApproval,
    pendingApprovals: () => [...pendingApprovalById.values()],
    computerUse,
    imageGeneration: imageHost,
    videoGeneration: videoHost,
    communication: communicationHost.service,
    nextActions: nextActionsHost.service,
    skillExtraction: skillExtractionHost,
    openComputerUseSettings: async (permission = 'accessibility') => {
      if (process.platform !== 'darwin' || !options.openExternal)
        throw new Error('当前平台不能打开此权限设置。');
      // 先主动触发一次系统 TCC 清单登记，避免用户在系统设置列表中找不到 EvoWork Computer Use。
      await computerUse.requestPermission(permission);
      await options.openExternal(
        permission === 'screenRecording'
          ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
          : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
      );
    },
    /*
     * 选工作空间。**没注入选择器时返回 undefined**，由渲染层显示"选不了"，
     * 而不是抛一个"没有 handler"——后者在界面上就是点了没反应。
     */
    ...(options.pickDirectory ? { pickDirectory: options.pickDirectory } : {}),
    ...(options.pickSkillFile ? { pickSkillFile: options.pickSkillFile } : {}),
    // 办公扩展的探测与安装（08 §4）。本机服务里已经有一份带缓存的探针，
    // 安装成功后由它自己 invalidate —— 这里只是把入口交给渲染层
    officeRuntime: services.officeRuntime,
    officePreview: async (path, kind) => {
      const layout = await officeLayoutPreview(path);
      if (layout.pdf)
        return {
          markdown: '',
          pdf: layout.pdf,
          pages: layout.pages,
          pageCount: layout.pageCount,
          note: layout.note,
        };
      const parsed = await officePreviewParser.parse({
        kind,
        absolutePath: path,
        timeoutMs: 20_000,
      });
      return parsed
        ? {
            markdown: parsed.markdown,
            note: [layout.note, parsed.meta.note].filter(Boolean).join(' '),
          }
        : { markdown: '', note: layout.note + ' 正文预览也不可用，请使用系统应用打开原文件。' };
    },
    attachmentPorts,
    attachmentText,
    environments,
    automationPorts,
    /*
     * 「项目」页的 I/O。真正读盘的只有这几行 —— 判定全在 `@evowork/projects` 里，
     * 所以"越界了怎么办"是可单测的，而不是埋在这段 fs 调用中间。
     */
    projectPorts: {
      home: homedir(),
      rootExists: (path) => {
        try {
          return statSync(path).isDirectory();
        } catch {
          return false;
        }
      },
      sameDirectory: async (a, b) => {
        const first = await stat(a);
        const second = await stat(b);
        return first.dev === second.dev && first.ino === second.ino;
      },
      realpath: async (path) => {
        try {
          return await realpath(path);
        } catch {
          // 解析不了（不存在、断链、没权限）就是不给读 —— 失败一律收紧，不放行
          return undefined;
        }
      },
      isSymlink: async (path) => {
        try {
          return (await lstat(path)).isSymbolicLink();
        } catch (err: unknown) {
          // 不存在就不是软链——`writeAgentsMemo` 首次建文件走的正是这条路，不能拦
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
          // 其它失败（没权限等）与 realpath 同一条纪律：失败一律收紧，当作"是"处理
          return true;
        }
      },
      pickDirectory: async () => options.pickDirectory?.() ?? undefined,
      readDir: async (path) => {
        try {
          const entries = await readdir(path, { withFileTypes: true });
          return entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory() }));
        } catch {
          // 读不了（没权限、刚被删）就是空的。抛错在树上的表现是节点卡在转圈
          return [];
        }
      },
      openFolder: async (path) => {
        if (!options.openPath) throw new Error('这个版本不能打开文件夹。');
        await options.openPath(path);
      },
      listOpenApps: async (path) => {
        if (options.listOpenApps) return options.listOpenApps(path);
        return process.platform === 'darwin' ? listMacOpenApps(path) : [];
      },
      openWithApp: async (path, appId) => {
        if (options.openWithApp) {
          await options.openWithApp(path, appId);
          return;
        }
        if (process.platform !== 'darwin') {
          throw new Error('当前系统不支持指定应用打开文件。');
        }
        await openFileWithMacApp(path, appId);
      },
      revealInFolder: async (path) => {
        if (options.showItemInFolder) {
          await options.showItemInFolder(path);
          return;
        }
        if (!options.openPath) throw new Error('这个版本不能打开文件夹。');
        await options.openPath(dirname(path));
      },
      saveFileCopy: async (sourcePath, defaultName) => {
        if (!options.pickSavePath) throw new Error('这个版本不能另存文件副本。');
        const destinationPath = await options.pickSavePath(defaultName);
        if (!destinationPath) return { saved: false };
        await copyFile(sourcePath, destinationPath);
        return { saved: true, destinationPath };
      },
      readTextFile: async (path) => {
        try {
          return await readFile(path, 'utf8');
        } catch {
          return undefined;
        }
      },
      readBinaryFile: async (path, maxBytes) => {
        let file: Awaited<ReturnType<typeof openFile>> | undefined;
        try {
          file = await openFile(path, 'r');
          const info = await file.stat();
          if (!info.isFile() || info.size > maxBytes) return undefined;
          const bytes = Buffer.alloc(info.size);
          let offset = 0;
          while (offset < bytes.byteLength) {
            const chunk = await file.read(bytes, offset, bytes.byteLength - offset, offset);
            if (chunk.bytesRead === 0) break;
            offset += chunk.bytesRead;
          }
          return bytes.subarray(0, offset);
        } catch {
          return undefined;
        } finally {
          await file?.close().catch(() => undefined);
        }
      },
      writeTextFile: async (path, content) => {
        await writeFile(path, content, 'utf8');
      },
    },
    catalogPorts,
    hubPorts,
    pageData: {
      /*
       * C2：不能喂 `listAllPresent()`——那个 feed 只挑 `PRESENT`、按 200 条封顶，
       * 折算产物数（`buildProjectCard`）与「最近的文件动作」都要看到完整版本链，
       * 理由见 `listAllForProjects` 的头注释。
       */
      listArtifacts: () => services.artifacts.listAllForProjects(),
      listAutomations: () =>
        services.automations.listAll(store.deviceId) as unknown as readonly Record<
          string,
          unknown
        >[],
      listRuns: (automationId) => services.automations.listRuns(automationId),
      listAudit: () => {
        ingestAudit();
        return auditRepo.list() as unknown as readonly Record<string, unknown>[];
      },
      auditOldestAt: () => auditRepo.oldestAt(),
      deviceId: store.deviceId,
      deviceName: hostname(),
    },
    appName: BRAND.appName,
    appVersion: options.appVersion,
    userName: userInfo().username,
    cases: BUILTIN_CASES,
    readModelCatalog,
    skillBudgetModels: () => computerUseModelCatalog,
    skillMigrationConflicts,
    /*
     * 一次收下三家内置厂商密钥并拉起网关。界面不再调用这条（引导不收密钥，
     * 设置页走「添加模型」）；测试与兼容路径仍走这里。
     *
     * **M10a 之后它写的是密钥库，不再写 `gateway.env`** —— 明文文件那条路已经退役
     * （Q34=A）。密钥库不可用时**不静默写明文**：如实返回那段说明，让用户去设置页
     * 做选择（11 §4.3）。
     */
    applyModelAccess: async (input) => {
      const pairs: readonly { readonly id: string; readonly key: string | undefined }[] = [
        { id: 'deepseek', key: input.deepseekApiKey },
        { id: 'moonshot', key: input.moonshotApiKey },
        { id: 'zhipu', key: input.zhipuApiKey },
      ];
      let saved = 0;
      let rejected = false;
      for (const pair of pairs) {
        if (!pair.key?.trim()) continue;
        if (modelAccess.saveProviderKey({ providerId: pair.id, apiKey: pair.key })) saved += 1;
        else rejected = true;
      }
      if (saved > 0) logger.info('desktop.provider_keys.saved', { itemCount: saved });
      if (rejected && saved === 0) {
        return {
          models: [],
          reason: 'no-keys' as const,
          unavailable: NO_KEYRING_NOTICE,
        };
      }
      return restartGateway();
    },

    /** 设置页「模型接入」的六个动作（11 §4.4）。都在这里落地，渲染层只拿视图 */
    modelAccessPorts: {
      read: async (): Promise<ModelAccessMutationResult> => {
        if (account.signedIn()) await account.listDevices();
        return { ok: true, view: accessView(await readModelCatalog()) };
      },
      saveProviderKey: async (input: SaveProviderKeyInput): Promise<ModelAccessMutationResult> => {
        const ok = modelAccess.saveProviderKey(input);
        if (!ok) {
          return {
            ok: false,
            // 保存不了只有两个原因：密钥库不可用，或这个厂商 id 不认识
            refused:
              modelAccess.secretBackend === 'unavailable'
                ? NO_KEYRING_NOTICE
                : '这个厂商不在内置名单里。',
            view: accessView(await readModelCatalog()),
          };
        }
        logger.info('desktop.provider_keys.saved', { itemCount: 1 });
        return { ok: true, view: accessView(await restartGateway()) };
      },
      clearProviderKey: async (providerId: string): Promise<ModelAccessMutationResult> => {
        const ok = modelAccess.clearProviderKey(providerId);
        return {
          ok,
          ...(ok ? {} : { refused: '这把密钥本来就没有保存。' }),
          view: accessView(await restartGateway()),
        };
      },
      addCustomModel: async (input: CustomModelInput): Promise<ModelAccessMutationResult> => {
        const refused = modelAccess.addCustomModel(input);
        if (refused !== undefined) {
          // `refused` 是一句要显示给用户的话，不是错误码（同 ProjectMutationResult）
          return { ok: false, refused, view: accessView(await readModelCatalog()) };
        }
        return { ok: true, view: accessView(await restartGateway()) };
      },
      addCustomModels: async (
        inputs: readonly CustomModelInput[],
      ): Promise<ModelAccessMutationResult> => {
        const refused = modelAccess.addCustomModels(inputs);
        if (refused !== undefined) {
          return { ok: false, refused, view: accessView(await readModelCatalog()) };
        }
        return { ok: true, view: accessView(await restartGateway()) };
      },
      updateCustomModel: async (
        input: CustomModelUpdateInput,
      ): Promise<ModelAccessMutationResult> => {
        const refused = modelAccess.updateCustomModel(input);
        if (refused !== undefined) {
          return { ok: false, refused, view: accessView(await readModelCatalog()) };
        }
        return { ok: true, view: accessView(await restartGateway()) };
      },
      removeCustomModel: async (id: string): Promise<ModelAccessMutationResult> => {
        const ok = modelAccess.removeCustomModel(id);
        return {
          ok,
          ...(ok ? {} : { refused: '没有这个自定义模型。' }),
          view: accessView(await restartGateway()),
        };
      },
      /**
       * 保存之前的「测试连接」。**不重起网关、不改任何本机状态** ——
       * 它只是替用户发一次请求，所以失败不该留下痕迹。
       */
      testCustomModel: (input: CustomModelTestInput): Promise<ModelProbeResult> =>
        modelAccess.testCustomModel(input),
      /** 在访达 / 资源管理器里打开 `models.toml` 所在的目录（设置页那一行的链接） */
      openModelsFolder: async (): Promise<void> => {
        if (!options.openPath) throw new Error('这个版本不能打开模型配置目录。');
        await options.openPath(dirname(options.paths.modelsFile));
      },
      /** 「查看文档」。URL 白名单在 `model-access.ts`，渲染层只说 provider id */
      openProviderDocs: async (provider: string): Promise<AccountActionResult> => {
        const url = PROVIDER_DOCS_URL[provider];
        if (!url) {
          return { ok: false, refused: '这一项没有可跳转的官方文档。' };
        }
        await options.openExternal?.(url);
        return { ok: true };
      },
      setPlaintextFallback: async (accept: boolean): Promise<ModelAccessMutationResult> => {
        const hadToken = gatewayToken !== undefined;
        modelAccess.setPlaintextFallback(accept);
        const catalog = await restartGateway();
        /*
         * **内核拿不到刚签出来的令牌** —— 它的进程环境是启动时定下的（`extraEnv`），
         * 而这一刻内核已经在跑了。网关重起就够，内核不行。
         *
         * 如实说要重启，而不是让用户发一句话、拿到
         * `Missing environment variable: EVOWORK_GATEWAY_TOKEN`，然后去猜自己哪儿做错了。
         * （M10b 之后令牌会变成短期 JWT，那时这条路径要改成"通知内核换令牌"。）
         */
        if (!hadToken && gatewayToken !== undefined) {
          options.emitToRenderer(IPC.notice, {
            kind: 'model',
            text: '密钥保存方式已改。**重启 EvoWork 之后**才能发出新任务 —— 当前的内核进程还没有拿到网关令牌。',
          });
        }
        return { ok: true, view: accessView(catalog) };
      },
      probe: async (modelId: string): Promise<ModelProbeResult> =>
        probeModel({
          baseUrl: gatewayBaseUrl,
          token: gatewayToken,
          modelId,
          ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
        }),
    },

    /** 设置页「用量与预算」的阶段 1（Q11：单任务预算 + 并发上限，只能往下调） */
    preferencePorts: {
      read: (): PreferencesView => readPreferences(),
      write: (input: PreferencesInput): PreferencesView => writePreferences(input),
    },
    takeDeeplink: () => {
      // 领这一次，同时也是「渲染层已经订阅了事件」的信号（见接口上 rendererSubscribed 的注释）
      subscribed = true;
      const pending = pendingDeeplink;
      pendingDeeplink = undefined;
      return pending;
    },
    sharePorts: shareFlowPorts(),
    accountPorts: {
      startLogin: async (input) => {
        const result = await account.startLogin(input?.signup === true ? 'signup' : 'signin');
        if (result.ok) {
          imageHost.syncHosted();
          videoHost.syncHosted();
          await refreshPolicy();
          await restartGateway();
        }
        return result;
      },
      logout: async () => {
        await account.logout();
        imageHost.syncHosted();
        videoHost.syncHosted();
        await restartGateway();
        return { ok: true };
      },
      listDevices: () => account.listDevices(),
      revokeDevice: (deviceId: string) => account.revokeDevice(deviceId),
      openWeb: (path: string) => account.openWeb(path),
    },
    policyPorts: {
      status: () => policyStatus(),
      readOnlyReason: () =>
        policyView.status === 'expired' ? (policyView.message ?? undefined) : undefined,
    },
  });

  return {
    ...(login
      ? {
          enterprise: {
            ledger: async (p: Command) => {
              if (p.op === 'rules') {
                await tenantCall(
                  account.origins.identityOrigin,
                  account.accessToken(),
                  'redlines',
                  p.input,
                );
                return {};
              }
              if (!ledger) throw new Error('请切换到企业工作台');
              const { taskId, op, input, key } = p;
              const budget = taskId && budgetFor(taskId);
              return ledger.call({
                op,
                input,
                ...(key ? { key } : {}),
                ...(budget ? { budgetRef: budget } : {}),
              });
            },
            profile: async () => {
              const data = await profileInfo(account.origins.identityOrigin, account.accessToken());
              const next = applications.flatMap((x, i) =>
                data.grantedApps.some((g) => g.appId === x.id) ? [pack.skillIds[i]!] : [],
              );
              if (next.join() !== industrialSkills.join()) {
                const roots = [...skillDirs(next), ...(options.additionalSkillRoots ?? [])];
                await adapter.refreshSkillRoots(roots);
                liveRoots.splice(0, liveRoots.length, ...roots);
                industrialSkills.splice(0, industrialSkills.length, ...next);
                await adapter.listSkills([], true);
              }
              if (
                !store.db
                  .prepare(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_budget_refs'",
                  )
                  .get()
              )
                return data;
              const find = store.db.prepare(
                'SELECT local_key FROM local_budget_refs WHERE budget_ref=?',
              );
              return {
                ...data,
                pauses: data.pauses.map((p) => {
                  const row = find.get(p.budget_ref) as { local_key: string } | undefined;
                  return row?.local_key.startsWith('task:')
                    ? { ...p, localTaskId: row.local_key.slice(5) }
                    : p;
                }),
              };
            },
            request: (path: string, body: unknown) =>
              tenantCall(account.origins.identityOrigin, account.accessToken(), path, body),
          },
        }
      : {}),
    store,
    adapter,
    logger,
    services,
    actions,
    resolveApproval,
    reconcileIntervalMs: RECONCILE_INTERVAL_MS,

    /**
     * 深链要查的四件事（02 §8 规则 3：未知 ID 给明确错误，不是空白页）。
     *
     * 放在宿主上而不是让 `bootstrap.ts` 自己去翻库：那一层不该知道
     * 任务在 projection 里、产物在 artifact 表里、分享在 share 表里。
     */
    queueDeeplink(delivery: DeeplinkDelivery) {
      pendingDeeplink = delivery;
    },
    rendererSubscribed: () => subscribed,

    deeplinkLookup: {
      hasTask: (threadId: string) => store.threads.get(threadId) !== undefined,
      hasAutomation: (automationId: string) => services.automations.get(automationId) !== undefined,
      hasArtifact: (nodeId: string) =>
        services.artifacts.listAllForProjects().some((a) => a.id === nodeId),
      hasShare: (shareId: string) => shareRepo.get(shareId) !== undefined,
    },

    async start() {
      if (stopping) return;
      // 只在后台验证；文本功能与内核握手不等待 Python。
      void services.officeRuntime.initialize();
      await imageHost.ready;
      if (stopping) return;
      await videoHost.ready;
      if (stopping) return;
      await communicationHost.ready;
      if (stopping) return;
      await nextActionsHost.ready;
      await skillExtractionHost.ready;
      if (stopping) return;
      await Promise.all([fileHost.ready, mediaHost.ready, browserRoute.ready]);
      if (stopping) return;
      /*
       * 已登录才 restore（会打 identity）。未登录时 vault 里没有 refresh，
       * restore 立刻返回，**零出网**（11 §12 第 14 条）。
       */
      await account.restore();
      if (login) {
        const profile = await profileInfo(account.origins.identityOrigin, account.accessToken());
        if (profile.tenantId !== login.profile.tenantId || profile.userId !== login.profile.userId)
          throw new Error('企业空间不匹配');
        const catalog = parseTenantModels(account.gatewayInject()[TENANT_MODELS_ENV]);
        ensureKernelModelCatalog(
          options.paths,
          catalog.specs.map((model) => ({
            id: model.id,
            displayName: model.displayName,
            maxContextTokens: model.capabilities.maxContextTokens,
          })),
          readBaseInstructions(options.configDir),
        );
      }
      if (stopping) return;
      imageHost.syncHosted();
      videoHost.syncHosted();
      await refreshPolicy();
      if (
        login &&
        (!['valid', 'expiring'].includes(policyView.status) || policyView.allowCustomModels)
      )
        throw new Error('企业策略未通过验证');
      if (stopping) return;
      if (ledger && options.pluginsDir) {
        await ledger.start();
        const entry = join(options.pluginsDir, 'connectors/business-ledger-mcp/server.mjs');
        const block = [
          '[mcp_servers.business_ledger]',
          'command = ' + JSON.stringify(process.execPath),
          'args = [' + JSON.stringify(entry) + ']',
          'env = { ELECTRON_RUN_AS_NODE = "1" }',
          'env_vars = ["EVOWORK_LEDGER_ENDPOINT", "EVOWORK_LEDGER_TOKEN"]',
          'enabled = true',
        ].join('\n');
        writeFileSync(
          kernelConfigPath,
          patchHostMcpServer(readFileSync(kernelConfigPath, 'utf8'), 'business_ledger', block),
          { mode: 0o600 },
        );
      }
      gatewayRuntimeEnv = composeGatewayEnv();
      /*
       * 网关**在内核之前起**：内核握手之后随时可能发第一个请求，
       * 而网关起来要几百毫秒。反过来的话第一次发消息有概率打在还没监听的端口上，
       * 表现是一次莫名其妙的 ECONNREFUSED，重试一下又好了 —— 最难查的那种。
       *
       * 网关在别处（拓扑 B）时这里什么都不做，见 `startLocalGateway`。
       */
      if (options.gatewayEntryPath) {
        await launchLocalGateway();
        if (stopping) return;
        /*
         * 没启动的原因已经在模型目录的 `unavailable` 里（`readModelCatalog`）。
         * Composer 用它画输入区告警，并带上下一步按钮。再推一条页面通知，
         * 首页顶部会把同一句话再画一遍，而且这条加上之后不会随模型配好而撤掉。
         * `REMOTE` 本来也没有 notice：网关在服务器上是正常部署。
         */
        const ready = await awaitGatewayReady();
        if (stopping) return;
        if (!ready) {
          logger.warn('gateway.child.not_ready', { reason: 'TIMEOUT' });
          options.emitToRenderer(IPC.notice, {
            kind: 'model',
            text: '本机网关启动了但还没开始接受请求。等几秒再点「检查模型接入」。',
          });
        }
      }

      // Apply official launch and approval settings before the kernel opens its first MCP session.
      refreshOfficialConnectors(catalogPorts);
      const catalog = await adapter.start();
      if (stopping) return;
      await agentWorkspaceRunner.recover();
      void videoHost.recover().catch((err: unknown) => {
        logger.warn('desktop.video.recover_failed', {
          errorClass: err instanceof Error ? err.name : 'UnknownError',
        });
      });
      await communicationHost.service.start();
      if (stopping) return;
      logger.info('desktop.host.started', {
        itemCount: catalog.permissionProfiles.length,
        concurrency: catalog.scenarios.length,
      });

      /*
       * 03 §8：模型不可用要**在发送之前**就说，而不是等用户发了一句话、
       * 任务标成"失败"才知道。这里只判"有没有令牌" —— 网关通不通要发请求才知道，
       * 那条由回合失败的原因负责（`turn-failed`）。
       */
      if (!gatewayToken) {
        logger.warn('desktop.gateway_token.missing', { reason: 'NO_GATEWAY_TOKEN' });
        options.emitToRenderer(IPC.notice, {
          kind: 'model',
          text:
            '还没有配置模型网关的访问令牌，任务发出去会失败。' +
            '把令牌写进 ~/.evowork/gateway-token（一行），或用 EVOWORK_GATEWAY_TOKEN 启动。',
        });
      }

      if (!baseInstructions) {
        logger.warn('desktop.base_instructions.missing', { reason: 'NOT_INSTALLED' });
        options.emitToRenderer(IPC.notice, {
          kind: 'identity',
          text:
            '产品身份底稿没有随包装上，智能体可能自称错误的产品名。' +
            '这是安装问题，不是模型问题。',
        });
      }

      // 09 §4.1 的一致性校正：启动时一次 + 每 10 分钟一次
      await adapter.reconcile().catch((err: unknown) => {
        // 对账失败不该阻塞启动：投影表可以晚一点补齐（它是投影类，真源在内核）
        logger.warn('desktop.reconcile.failed', {
          errorClass: err instanceof Error ? err.name : 'UnknownError',
        });
      });
      if (stopping) return;
      // 13 §4.4：启动一次 + 每小时一次。不满足 canAutoFetch（未登录且没打开开关）时一个请求都不发
      const autoRefreshHub = () => {
        void refreshHub(hubPorts, hubPorts.runtime, 'auto').catch((err: unknown) => {
          logger.warn('desktop.hub.refresh_failed', {
            errorClass: err instanceof Error ? err.name : 'UnknownError',
          });
        });
      };
      autoRefreshHub();
      hubTimer = setInterval(autoRefreshHub, HUB_REFRESH_INTERVAL_MS);
      hubTimer.unref?.();
      // Q46-1 / Q46-2：每天最多一次，而且当前登录状态下的开关开着才发请求（判断在 checkForUpdate 里）
      const autoCheckUpdate = () => {
        void updates
          .checkForUpdate(updateHost.ports, updateHost.runtime, 'auto')
          .catch((err: unknown) => {
            logger.warn('desktop.update.check_failed', {
              errorClass: err instanceof Error ? err.name : 'UnknownError',
            });
          });
      };
      autoCheckUpdate();
      updateTimer = setInterval(autoCheckUpdate, UPDATE_WAKE_INTERVAL_MS);
      updateTimer.unref?.();

      reconcileTimer = setInterval(() => {
        /*
         * 以前这里是 `.catch(() => undefined)`。对账失败确实不该打断别的事，
         * 但**完全不吭声**意味着它每十分钟失败一次也没人知道 ——
         * `sortKey` 写错枚举值那个缺陷就是这么藏了下来。
         */
        void adapter.reconcile().catch((err: unknown) => {
          logger.warn('desktop.reconcile.failed', {
            errorClass: err instanceof Error ? err.name : 'UnknownError',
          });
        });
        /*
         * 顺带搬一次审计。
         *
         * 只在打开审计页时搬的话，从没打开过那一页的用户会攒一个越来越大的
         * JSONL —— 而它是**未压缩的明文**（虽然不含正文）。跟着对账的节奏走，
         * 不新开一个定时器：两者都是"把本机状态收拢一次"。
         */
        ingestAudit();
      }, RECONCILE_INTERVAL_MS);

      /*
       * 定时调度最后启动，且**不阻塞 start()**。
       *
       * 它启动时会做一次 misfire 扫描并可能立刻补跑几个任务（D5）——
       * 那件事可能很慢（要起 thread、调模型），而用户此刻正等着窗口出来。
       * 补跑失败也不该让应用起不来：那是任务的问题，不是应用的问题。
       */
      void services.startScheduler().catch((err: unknown) => {
        logger.warn('desktop.scheduler.start_failed', {
          errorClass: err instanceof Error ? err.name : 'UnknownError',
        });
      });

      // K6：仅在已有绑定手机且已登录时建立中继长连；未绑定时零出网
      void mobileHost?.connectIfPaired().catch((err: unknown) => {
        logger.warn('desktop.mobile.connect_failed', {
          errorClass: err instanceof Error ? err.name : 'UnknownError',
        });
      });
    },

    async stop(switchingToCompany = false) {
      if (stopping) return;
      stopping = true;
      const mobileStopped = mobileHost?.dispose(switchingToCompany);
      ledger?.close();
      account.dispose();
      agentWorkspaceRunner.close();
      /*
       * 网关必须在第一个 await 之前停。
       *
       * `before-quit` 是 `void host.stop()`，Electron 不等这个 Promise。
       * 一旦停在 `computerUse.close()` 上，进程可能已经退了，而 `gateway.stop()`
       * 还没跑到 —— 子进程被 launchd 收养，继续占着端口，下次启动就是
       * 「本机网关启动后立刻退出了」。
       */
      const runningGateway = gateway;
      runningGateway?.stop();
      gateway = undefined;
      for (const resolve of approvalReplies.values()) resolve({ decision: 'cancel' });
      approvalReplies.clear();
      pendingApprovalById.clear();
      services.stop();
      attachmentText.stop();
      library?.dispose();
      imageHost.close();
      videoHost.close();
      fileHost.close();
      mediaHost.close();
      browserRoute.close();
      communicationHost.close();
      nextActionsHost.close();
      skillExtractionHost.close();
      disposeSkillReviews(catalogPorts);
      await mobileStopped;
      await computerUse.close();
      if (reconcileTimer) clearInterval(reconcileTimer);
      if (hubTimer) clearInterval(hubTimer);
      if (updateTimer) clearInterval(updateTimer);
      // 退出时还在下的安装包：停掉并删半截文件，不留一个看起来像安装包的 .part
      updates.cancelUpdateDownload(updateHost.runtime);
      await adapter.stop();
      store.close();
      logger.info('desktop.host.stopped', {});
    },
  };
}

/**
 * 定时任务错过一次之后会怎样 —— 按它**自己的**错过补偿策略说（07 §4.3），不一概说「跳过」。
 * 原型里写过一句「这一次会跳过，不会补跑」，对 `FIRE_ONCE_ON_WAKE`（默认）和 `FIRE_ALL` 都不对。
 */
export function whenMissedCopy(automation: {
  readonly misfirePolicy: 'FIRE_ONCE_ON_WAKE' | 'FIRE_ALL' | 'DROP';
  readonly catchupWindowMs: number;
}): string {
  const hours = Math.max(1, Math.round(automation.catchupWindowMs / 3_600_000));
  if (automation.misfirePolicy === 'DROP')
    return '那时 EvoWork 没开着的话，这一次会跳过，不会补跑。';
  if (automation.misfirePolicy === 'FIRE_ALL') {
    return `那时 EvoWork 没开着的话，${String(hours)} 小时内重新打开会把错过的都补跑。`;
  }
  return `那时 EvoWork 没开着的话，${String(hours)} 小时内重新打开会补跑一次。`;
}
