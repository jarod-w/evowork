import { AgentWorkspaceStore } from '@evowork/store';
import { agentRoleInstructions, type AgentWorkspaceRunner } from '@evowork/kernel-adapter';
import type { AttachmentTextHost } from './attachment-text-host.js';
import type { AttachmentTextInput } from '../shared/ipc.js';
import type { LibraryHost } from './library-host.js';
import type { LibraryDocumentInput, LibrarySearchInput } from '../shared/ipc.js';
import type { ThreadCommunication } from '@evowork/kernel-adapter';
import type { CommunicationSendInput, CommunicationRecordView } from '../shared/ipc.js';
import type { ImageHost } from './image-host.js';
import type { VideoHost } from './video-host.js';
import type { createFileHost } from './file-host.js';
import type { RevertTaskFileInput } from '../shared/ipc.js';
import type {
  ImportVideoStudioAssetInput,
  SaveImageSettingsInput,
  SaveVideoBrandViInput,
  SaveVideoSettingsInput,
  SaveVideoStudioProjectInput,
  StudioComposeLocalInput,
  StudioGenerateShotInput,
  StudioOptimizeScriptInput,
  StudioPlanScriptInput,
  StudioSynthesizeVoiceoverInput,
  UpsertImageModelInput,
  UpsertVideoModelInput,
  VerifyImageConnectionInput,
  VerifyVideoConnectionInput,
  VideoBrandViView,
} from '../shared/ipc.js';
import type { ComputerUseHost } from './computer-use-host.js';
import { elicitationChoice, mcpToolApproval } from '@evowork/kernel-adapter';
import { describeMcpToolApproval } from './mcp-tool-approval-view.js';
/**
 * 渲染进程能做的那几件事（`RENDERER_ACTIONS`），以及推给它的三种事件。
 *
 * ## 为什么单独一个文件
 *
 * 这是 09 §3 那条边界**朝 UI 的那一半**：适配层把内核说的话翻译成语义化事件，
 * 这里再把它翻译成"界面上要变什么"。两次翻译不是重复 ——
 * 适配层的 `UiEvent` 是**任务视角**（task-status / item-delta / plan-updated…），
 * 渲染层要的是**组件视角**（哪一行要更新、哪条消息要重画）。
 * 把它们混成一层，就会出现"为了 UI 方便"往适配层加字段的压力，那正是 K2 被磨掉的方式。
 *
 * ## 这里修掉的是一条断了的链路
 *
 * `preload` 声明了六个动作、`bootstrap` 只注册了审批一个 —— 界面能渲染，
 * 但任何操作都得到 `No handler registered`，表现是**回车没有任何反应**
 * （连报错都没有：`void send()` 把 rejection 吞了）。
 * 它一直没被发现，是因为这条链路从来没有被真正拉起来过。
 */
import { join, posix, resolve, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mergeWebSources, webResearchResult, type WebSource } from '../shared/web-sources.js';
import type { TaskEnvironments } from './task-environments.js';

import { parseGoalCommand } from '../shared/goal-command.js';
import { MemoryImportRefusal } from '@evowork/kernel-adapter';
import type { MemoryImportResult } from '../shared/ipc.js';
import { isImportCommand } from '../shared/import-command.js';
import type {
  MemoryImportInput,
  MemoryImportStatusView,
  MemoryImportSyncView,
  MemoryImportDetectionView,
  MemoryImportHistoryView,
} from '../shared/ipc.js';
import { isMemoriesCommand } from '../shared/memory-command.js';
import {
  titleFromText,
  userFacingFailure,
  isModeId,
  type Adapter,
  type ApprovalDecision,
  type ApprovalReply,
  type PendingApproval,
  type UiEvent,
} from '@evowork/kernel-adapter';
/*
 * 审计保留期与预警阈值（10 §6）。
 *
 * **从 `@evowork/policy` import**，不在这里另写一个数：主进程是 node 环境，
 * 那个包的 `node:crypto` 依赖在这一侧完全没问题。渲染层拿不到它
 * （浏览器环境），所以由这里经 IPC 送过去 —— 一个真源，两条路径。
 */
import {
  analyzeCommand,
  classifyPath,
  workspaceRootRefusal,
  commandApprovalRationale,
  describeCapability,
  RETENTION_DAYS,
  RETENTION_WARNING_DAYS,
} from '@evowork/policy';
import {
  buildProjectCard,
  ellipsizeMiddle,
  isUnderRoot,
  ownerProjectOf,
  resolveChildPath,
  sortEntries,
  type ArtifactLite,
  type ThreadLite,
} from '@evowork/projects';
import { errorFields, type Logger } from '@evowork/logging';
import type { ThreadItem, TokenUsageBreakdown, Turn, UserInput } from '@evowork/protocol';
import { nextFire } from '@evowork/scheduler/cron.js';
import {
  FollowUpStore,
  createProjectRepo,
  readMeta,
  writeMeta,
  type ItemDigestEntry,
  type ProjectionRow,
  type ProjectLocalRow,
  type Store,
} from '@evowork/store';

import type {
  AgentsMemoView,
  ApprovalDecisionInput,
  ApprovalView,
  ApplyModelAccessInput,
  AutomationMutationInput,
  AutomationMutationResult,
  CustomModelInput,
  CustomModelTestInput,
  CustomModelUpdateInput,
  AuditDataView,
  AutomationsDataView,
  CaseView,
  CatalogDataView,
  ConnectorToolDetailView,
  ConnectorView,
  CatalogMutationResult,
  SkillDetailContentView,
  HubItemRef,
  ComposerAttachmentView,
  InstallAttachmentSkillInput,
  ComposerContextView,
  ComposerReferenceView,
  DirEntryView,
  DroppedAttachmentInput,
  LibraryDataView,
  DeeplinkDelivery,
  ShareCreateInput,
  ShareCreateResult,
  ShareListView,
  SharePlanResult,
  ThreadShareInput,
  FilePreviewView,
  ResultOpenAppView,
  ModelAccessMutationResult,
  ModelCatalogResult,
  ModelProbeResult,
  MemoryMutationResult,
  MemorySettingsInput,
  MemorySettingsView,
  AccountActionResult,
  DeviceView,
  OpenTaskInput,
  OpenTaskResult,
  SessionTokenUsageView,
  PickAttachmentsInput,
  PreferencesInput,
  PreferencesView,
  PolicyPackStatusView,
  ProjectCardView,
  ProjectDetailView,
  ProjectMutationResult,
  ProjectsDataView,
  RenderItemView,
  TurnView,
  RendererEvent,
  RowActionInput,
  RuntimeInstallResultView,
  SaveProviderKeyInput,
  RuntimeStatusView,
  SendInput,
  SendResult,
  SetTaskModeInput,
  SetTaskMemoryModeInput,
  StartupInfo,
  TaskSearchHitView,
  TaskSearchOccurrenceView,
  TaskGoalView,
  TaskRowView,
  TaskResultsView,
  TaskFilePreviewInput,
  QueuedInputView,
  WriteAgentsMemoResult,
  UpdateQuitImpactView,
  UpdateStatusView,
} from '../shared/ipc.js';
import {
  addConnector,
  createExpert,
  emptyCatalog,
  installSkill,
  canonicalSkillPath,
  setSkillInvocation,
  mergeDiscoveredSkills,
  missingPortsResult,
  readCatalog,
  readExperts,
  readSkillDetailContent,
  removeConnectorAction,
  setConnectorToolPolicyAction,
  removeExpert,
  trustConnectorAction,
  uninstallSkill,
  updateExpertInstructions,
  type AddConnectorInput,
  type CatalogPorts,
  type CreateExpertInput,
  type InstallSkillInput,
  type SetConnectorToolPolicyInput,
  type UpdateExpertInstructionsInput,
} from './catalog-host.js';
import {
  canAutoFetch,
  enforceOrganizationPolicy,
  hubCatalogView,
  installHubItem,
  readHubState,
  refreshHub,
  rollbackHubItem,
  skillBudgetView,
  uninstallHubItem,
  writeFetchWhenSignedOut,
  type HubHostPorts,
  type HubMutation,
  type HubRuntime,
  type InstallHubInput,
} from './hub-host.js';
import * as updates from './update-check.js';
import type { UpdateHostPorts, UpdateRuntime } from './update-check.js';
import {
  installBundle,
  readBundles,
  uninstallBundle,
  type BundlePorts,
  type InstallBundleInput,
} from './bundle-host.js';

/** 增量通道在渲染模型里的承载字段。 */
const TEXT_DELTA_FIELD: Readonly<Record<string, string | undefined>> = {
  agentMessage: 'text',
  plan: 'text',
  reasoning: 'text',
  commandOutput: 'output',
};

const COMMAND_OUTPUT_LINE_LIMIT = 500;

/** 命令输出只保留尾部 500 行，避免长时间任务把渲染进程内存持续撑大。 */
export function tailCommandOutput(value: string): string {
  const lines = value.split('\n');
  return lines.length <= COMMAND_OUTPUT_LINE_LIMIT
    ? value
    : lines.slice(-COMMAND_OUTPUT_LINE_LIMIT).join('\n');
}

function stringifyOutput(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function diffStats(diff: string): { readonly added: number; readonly removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
    if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
  }
  return { added, removed };
}

/** 协议的 startedAt/completedAt 是 Unix 秒，统一在 IPC 边界转成毫秒。 */
export function toTurnView(turn: Turn): TurnView {
  return {
    id: turn.id,
    status: turn.status,
    ...(typeof turn.startedAt === 'number' && Number.isFinite(turn.startedAt)
      ? { startedAtMs: turn.startedAt * 1000 }
      : {}),
    ...(typeof turn.completedAt === 'number' && Number.isFinite(turn.completedAt)
      ? { completedAtMs: turn.completedAt * 1000 }
      : {}),
    ...(typeof turn.durationMs === 'number' &&
    Number.isFinite(turn.durationMs) &&
    turn.durationMs >= 0
      ? { durationMs: turn.durationMs }
      : {}),
  };
}

/**
 * app-server 的 wire item → 稳定的渲染 item。
 *
 * UI 不直接猜内核字段名；所有兼容翻译集中在这条边界，历史与实时事件也走同一路径。
 */
export function normalizeThreadItem(item: ThreadItem, turnId?: string): RenderItemView {
  const raw = item as unknown as Record<string, unknown> & { id: string; type: string };
  const base: Record<string, unknown> = {
    ...raw,
    ...(turnId ? { _turnId: turnId } : {}),
  };

  switch (raw.type) {
    case 'commandExecution': {
      const output =
        typeof raw.aggregatedOutput === 'string'
          ? tailCommandOutput(raw.aggregatedOutput)
          : typeof raw.output === 'string'
            ? tailCommandOutput(raw.output)
            : '';
      return { ...base, output } as unknown as RenderItemView;
    }
    case 'functionCallOutput':
      return { ...base, output: stringifyOutput(raw.output) } as unknown as RenderItemView;
    case 'hookPrompt': {
      const fragments = Array.isArray(raw.fragments)
        ? raw.fragments.filter(
            (fragment): fragment is { readonly text: string; readonly hookRunId?: string } =>
              Boolean(fragment) &&
              typeof fragment === 'object' &&
              typeof (fragment as { text?: unknown }).text === 'string',
          )
        : [];
      const hookNames = [
        ...new Set(
          fragments
            .map((fragment) => fragment.hookRunId)
            .filter((value): value is string => typeof value === 'string' && value !== ''),
        ),
      ];
      return {
        ...base,
        text: fragments.map((fragment) => fragment.text).join('\n\n'),
        hookName: hookNames.join(', '),
      } as unknown as RenderItemView;
    }
    case 'sleep':
      return {
        ...base,
        ...(typeof raw.durationMs === 'number' ? { durationSeconds: raw.durationMs / 1000 } : {}),
      } as unknown as RenderItemView;
    case 'imageGeneration': {
      const savedPath = typeof raw.savedPath === 'string' ? raw.savedPath : '';
      const result = typeof raw.result === 'string' ? raw.result : '';
      return {
        ...base,
        path: savedPath || (result ? `data:image/png;base64,${result}` : ''),
        prompt: typeof raw.revisedPrompt === 'string' ? raw.revisedPrompt : '',
      } as unknown as RenderItemView;
    }
    case 'subAgentActivity':
      return {
        ...base,
        childThreadId: typeof raw.agentThreadId === 'string' ? raw.agentThreadId : '',
        agentPath: typeof raw.agentPath === 'string' ? raw.agentPath : '',
        activityKind: typeof raw.kind === 'string' ? raw.kind : '',
        // 兼容旧渲染字段；新 UI 读 agentPath / activityKind。
        agentRole: typeof raw.agentPath === 'string' ? raw.agentPath : '',
      } as unknown as RenderItemView;
    case 'collabAgentToolCall': {
      const receiverThreadIds = Array.isArray(raw.receiverThreadIds)
        ? raw.receiverThreadIds.filter((id): id is string => typeof id === 'string')
        : [];
      return {
        ...base,
        childThreadId: receiverThreadIds[0] ?? '',
        senderThreadId: typeof raw.senderThreadId === 'string' ? raw.senderThreadId : '',
        receiverThreadIds,
        collaborationTool: typeof raw.tool === 'string' ? raw.tool : '',
        collaborationStatus: typeof raw.status === 'string' ? raw.status : '',
        messagePreview: typeof raw.prompt === 'string' ? raw.prompt : '',
        agentStates:
          raw.agentsStates && typeof raw.agentsStates === 'object' ? raw.agentsStates : {},
      } as unknown as RenderItemView;
    }
    case 'fileChange': {
      const changes = Array.isArray(raw.changes)
        ? raw.changes.map((change) => {
            if (!change || typeof change !== 'object') return change;
            const record = change as Record<string, unknown>;
            const diff = typeof record.diff === 'string' ? record.diff : '';
            return { ...record, ...diffStats(diff) };
          })
        : [];
      return { ...base, changes } as unknown as RenderItemView;
    }
    default:
      return base as RenderItemView;
  }
}

/** 相对时间（01 §5.5 的时间戳位）。**只到"天"**，再细就要每分钟重渲染整张列表。 */
export function timeLabel(at: number | null, now: number): string {
  if (at === null) return '';
  const diff = Math.max(0, now - at);
  const minute = 60_000;
  if (diff < minute) return '刚刚';
  if (diff < 60 * minute) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))} 小时前`;
  return `${Math.floor(diff / (24 * 60 * minute))} 天前`;
}

/** 损坏的旧 cron 只影响这一行的「下次运行」，不能拖垮整张自动化列表。 */
function safeNextFire(schedule: string, now: number, timezone: string): number | undefined {
  try {
    return nextFire(schedule, now, timezone);
  } catch {
    return undefined;
  }
}

/**
 * 行标题：**内核的名字优先，没有就从第一条消息现推**。
 *
 * 新任务在创建时就会被 `adapter.createTask` 写上名字，所以走不到回退这一支。
 * 回退是给**下架之前建的那些任务**的：它们的 `title` 永远是 null
 * （内核不自动命名，见 `kernel-adapter/src/title.ts`），只加自动起名的话，
 * 它们会一直是侧边栏里那 12 行「未命名任务」——用户报的正是这个。
 *
 * 回退**不写库**：它是一个展示值。真源仍然是内核（09 §4.1），用户重命名之后
 * `title` 有了值，这里就再也不看 `first_message`。
 *
 * 两条都没有时返回 null，由 UI 显示「未命名任务」—— 那时它是**真的**没名字
 * （比如一个只丢了张图片进去的任务）。
 */
export function displayTitle(row: ProjectionRow | null | undefined): string | null {
  if (!row) return null;
  return row.title ?? titleFromText(row.first_message ?? '') ?? null;
}

export function toTaskRow(row: ProjectionRow, now: number): TaskRowView {
  return {
    id: row.thread_id,
    title: displayTitle(row),
    status: row.derived_status,
    timeLabel: timeLabel(row.recency_at ?? row.updated_at, now),
    updatedAt: row.recency_at ?? row.updated_at ?? row.created_at ?? 0,
    sectionId: row.section_id ?? 'ungrouped',
    parentThreadId: row.parent_thread_id,
    hasArtifacts: row.artifact_count > 0,
    source: row.automation_id ? 'automation' : 'manual',
    ...(row.cwd !== null ? { cwd: row.cwd } : {}),
    // 打开旧任务时下拉要显示它自己的模型 / 审批档
    ...(row.model !== null ? { modelId: row.model } : {}),
    ...(row.mode_id !== null ? { modeId: row.mode_id } : {}),
  };
}

/** `meta` 表里存首次引导标记的键。**一个常量，别在两处各写一遍字符串** */
export const ONBOARDED_KEY = 'evowork.onboarded';

/**
 * 没有注入设置页端口时的回答。
 *
 * **不抛错**：设置页要能打开并显示"这个构建里做不了"，而不是一个空白主区
 * （同 `UnbuiltPage` 的那条纪律：说清是没做，不是坏了）。
 */
function unavailableModelAccess(why: string): ModelAccessMutationResult {
  return {
    ok: false,
    refused: why,
    view: {
      mode: 'local',
      secretBackend: 'unavailable',
      secretNotice: why,
      providers: [],
      customModels: [],
      models: [],
      allowCustomModels: false,
      lockedReason: why,
      signedIn: false,
    },
  };
}

/**
 * 「项目」页要的 I/O 端口。
 *
 * **全部注入**，与 `pageData` / `officeRuntime` 同一条理由：这个文件的其余部分是纯翻译，
 * 而这些是真的读盘、开访达、弹目录选择框。注入之后"路径失效时界面怎么表现"
 * 能在测试里跑，不必真去建一个目录再删掉。
 *
 * **这里没有删除文件的口子**，这是刻意的：02 §4.3 的「从列表移除」是解绑。
 * 想删文件就得先改这个类型，而改类型会被 review 看见（与 `audit.ts` 同一条手法）。
 */
export interface ProjectPorts {
  readonly home: string;
  readonly rootExists: (path: string) => boolean;
  readonly sameDirectory?: (a: string, b: string) => Promise<boolean>;
  /**
   * 解析符号链接（`fs.realpath`）。读不了就返回 undefined。
   *
   * **这个端口是安全边界的一半**：`isUnderRoot` / `resolveChildPath` 是纯字符串判定，
   * 它们看不见 `<root>/link` 其实指向 `/etc`。所以每一次真的要碰盘之前，
   * 都要先 realpath、**再用同一个判定复查一遍**。少了这一步，
   * 工作空间里放一个软链就能把文件树变成全盘浏览器。
   */
  readonly realpath: (path: string) => Promise<string | undefined>;
  /**
   * 判断路径**最后一段自己**是不是软链（`fs.lstat`，不跟随）。
   *
   * 这是安全边界补的另一半：`realpath` 解析的是"这条路径最终指向哪"，
   * 对一个软链而言那正是它想让你看到的假象——`agentsMemoPath` 需要的是反过来的问题，
   * "这一段本身是不是一条链接"，答案是就该拒绝，不必也不该去看链接指向哪里
   * （链接可能是悬空的，`realpath` 会失败，但 `writeFile` 仍然会顺着它把目标建出来）。
   *
   * 路径不存在（`ENOENT`）不算软链，必须放行——`writeAgentsMemo` 首次建文件走的正是这条路。
   * 其它任何失败（没权限等）与 `realpath` 同一条纪律：失败一律收紧，当作"是软链"处理。
   */
  readonly isSymlink: (path: string) => Promise<boolean>;
  /** 弹目录选择框。返回 undefined = 用户取消 */
  readonly pickDirectory: () => Promise<string | undefined>;
  readonly readDir: (
    path: string,
  ) => Promise<readonly { readonly name: string; readonly isDirectory: boolean }[]>;
  /** 在访达 / 资源管理器里打开 */
  readonly openFolder: (path: string) => Promise<void>;
  /** 列举本机可打开该文件的应用程序（macOS LaunchServices）；未注入或不支持时返回空数组 */
  readonly listOpenApps?: ((path: string) => Promise<readonly ResultOpenAppView[]>) | undefined;
  /** 用指定的本机应用打开文件 */
  readonly openWithApp?: ((path: string, appId: string) => Promise<void>) | undefined;
  /** 在访达 / 资源管理器中定位并高亮显示文件 */
  readonly revealInFolder?: ((path: string) => Promise<void>) | undefined;
  /** 弹出另存为对话框并将文件复制到目标路径 */
  readonly saveFileCopy?:
    | ((
        sourcePath: string,
        defaultName: string,
      ) => Promise<{ readonly saved: boolean; readonly destinationPath?: string | undefined }>)
    | undefined;
  /** 读不到（不存在、没权限）返回 undefined —— 不要把它和空文件混为一谈 */
  readonly readTextFile: (path: string) => Promise<string | undefined>;
  /** 超过 maxBytes 或不是普通文件时返回 undefined，避免预览动作把主进程内存撑满。 */
  readonly readBinaryFile: (path: string, maxBytes: number) => Promise<Uint8Array | undefined>;
  readonly writeTextFile: (path: string, content: string) => Promise<void>;
}

export interface RendererBridgeOptions {
  readonly businessHistory?:
    ReturnType<typeof import('./business-history.js').createBusinessHistory> | undefined;
  readonly managedConversationAudit?: boolean;
  readonly bindBillingApp?: (thread: string, app: SendInput['industrialApp']) => void;
  readonly agentWorkspaceRunner?: AgentWorkspaceRunner | undefined;
  readonly skillExtraction?: import('./skill-extraction-host.js').SkillExtractionHost | undefined;
  readonly fileHost?: ReturnType<typeof createFileHost> | undefined;
  /** 本机环回 Range 媒体流地址签发（大视频不走 base64 / IPC 内存拷贝）。 */
  readonly mediaUrl?: ((path: string, mimeType: string) => string | undefined) | undefined;
  readonly attachmentText?: AttachmentTextHost | undefined;
  readonly ocrRuntime?:
    | {
        status: () => Promise<import('../shared/ipc.js').OcrRuntimeView>;
        install: () => Promise<import('../shared/ipc.js').OcrRuntimeView>;
      }
    | undefined;
  readonly library?: (() => Promise<LibraryHost>) | undefined;
  readonly imageGeneration?: ImageHost | undefined;
  readonly videoGeneration?: VideoHost | undefined;
  readonly communication?: ThreadCommunication | undefined;
  readonly nextActions?: import('@evowork/kernel-adapter').NextActions | undefined;
  readonly environments?: TaskEnvironments | undefined;
  readonly adapter: Adapter;
  readonly store: Store;
  /**
   * 三个目录式页面的数据源（本机 sqlite）。
   *
   * 注入而不是让这个文件自己建 repo：宿主已经建过一套给调度器与产物索引用了
   * （`local-services.ts`），再建一套等于同一张表有两个入口，
   * 而"两个模块各自对、合起来不对"在这个项目里已经发生过四次（CLAUDE.md §9.1）。
   */
  readonly pageData?:
    | {
        readonly listArtifacts: () => readonly {
          readonly id: string;
          readonly path: string;
          readonly title: string;
          readonly artifactType: string;
          readonly sourceSignal?: string | undefined;
          /** 生成 / 修改。「最近的文件动作」那一列问的是这个 */
          readonly operationKind: string;
          readonly version: number;
          readonly fileState: 'PRESENT' | 'MISSING' | 'MOVED';
          readonly threadId?: string | undefined;
          readonly turnId?: string | undefined;
          readonly createdAt: number;
        }[];
        readonly listAutomations: () => readonly Record<string, unknown>[];
        readonly listRuns: (automationId: string) => readonly Record<string, unknown>[];
        readonly listAudit: () => readonly Record<string, unknown>[];
        readonly auditOldestAt: () => number | undefined;
        readonly diskUsage?: (() => LibraryDataView['diskUsage']) | undefined;
        readonly deviceId: string;
        readonly deviceName: string;
      }
    | undefined;
  /** 把用户的决定交回给挂起的审批（F14：审批是**服务端发起的请求**，必须有人回复） */
  readonly openComputerUseSettings?:
    ((permission?: 'accessibility' | 'screenRecording') => Promise<void>) | undefined;
  readonly computerUse?: ComputerUseHost | undefined;
  readonly mobileCompanion?:
    | {
        readonly relayConfigured: boolean;
        readonly getStatus: () => import('../shared/ipc.js').MobileCompanionStatusView;
        readonly startPairing: () => Promise<import('../shared/ipc.js').MobilePairingStartResult>;
        readonly confirmPairing: (input: {
          readonly pairingNonce: string;
          readonly accept: boolean;
        }) => Promise<{
          readonly ok: boolean;
          readonly status: import('../shared/ipc.js').MobileCompanionStatusView;
        }>;
        readonly revokeMobile: (input: { readonly deviceId: string }) => Promise<{
          readonly ok: boolean;
          readonly status: import('../shared/ipc.js').MobileCompanionStatusView;
        }>;
      }
    | undefined;
  readonly resolveApproval?: ((id: string, reply: ApprovalReply) => void) | undefined;
  /** 当前仍悬着的审批。切到完全访问时只处理同一任务里的命令与文件审批。 */
  readonly pendingApprovals?: (() => readonly PendingApproval[]) | undefined;
  readonly logger?: Logger | undefined;
  readonly appName: string;
  readonly appVersion: string;
  readonly userName?: string | undefined;
  /**
   * 本机平台。用来停用 Windows 上的完全访问（Q26）。
   * 测试注入；真跑时读 `process.platform`。
   */
  readonly platform?: 'darwin' | 'win32' | 'linux' | undefined;
  /**
   * `turn/start.approvalsReviewer` 是否能下发。测试注入；真跑时读适配层能力表。
   */
  readonly approvalsReviewerAvailable?: boolean | undefined;
  /** 随包分发的案例池（03 §5）。真源是 `config/showcase/*.toml`，缺省用内置兜底 */
  readonly cases?: readonly CaseView[] | undefined;
  /**
   * 读模型目录（03 §4.5 的下拉）。
   *
   * 注入而不是在这里直接 fetch：它是一次**网络调用**，而这个文件的其余部分全是
   * 纯翻译。注入之后"网关不通时界面怎么表现"能在测试里跑，不必真起一个网关。
   * 没给时下拉为空并说明原因 —— **不假装有模型可选**（03 §8）。
   */
  readonly readModelCatalog?: (() => Promise<ModelCatalogResult>) | undefined;
  /** 最近一次读取的可用模型目录；技能页不额外出网或等待模型网关。 */
  readonly skillBudgetModels?: (() => ModelCatalogResult['models']) | undefined;
  /**
   * 把用户填的厂商密钥写进本机并拉起网关。
   *
   * 注入：真正的写盘与起进程在宿主里。没给时如实说这个版本不能配密钥，
   * 而不是静默丢掉用户刚贴上的 key。
   */
  readonly applyModelAccess?:
    ((input: ApplyModelAccessInput) => Promise<ModelCatalogResult>) | undefined;
  /**
   * 设置页「模型接入」的动作（11 §4.4，M10a）。**由宿主注入** ——
   * 真正的写钥匙串、写 `models.toml`、重起网关都在那一侧。
   *
   * 没给时每个动作**如实说这个版本做不了**，而不是静默丢掉用户刚贴上的密钥。
   */
  readonly modelAccessPorts?:
    | {
        read(): Promise<ModelAccessMutationResult>;
        saveProviderKey(input: SaveProviderKeyInput): Promise<ModelAccessMutationResult>;
        clearProviderKey(providerId: string): Promise<ModelAccessMutationResult>;
        addCustomModel(input: CustomModelInput): Promise<ModelAccessMutationResult>;
        addCustomModels(inputs: readonly CustomModelInput[]): Promise<ModelAccessMutationResult>;
        updateCustomModel(input: CustomModelUpdateInput): Promise<ModelAccessMutationResult>;
        removeCustomModel(id: string): Promise<ModelAccessMutationResult>;
        setPlaintextFallback(accept: boolean): Promise<ModelAccessMutationResult>;
        probe(modelId: string): Promise<ModelProbeResult>;
        /** 保存之前的「测试连接」。不改本机状态，所以没有 `view` 返回 */
        testCustomModel(input: CustomModelTestInput): Promise<ModelProbeResult>;
        openModelsFolder(): Promise<void>;
        openProviderDocs(provider: string): Promise<AccountActionResult>;
      }
    | undefined;
  /** 设置页「用量与预算」的两个数（Q11 的阶段 1） */
  readonly preferencePorts?:
    { read(): PreferencesView; write(input: PreferencesInput): PreferencesView } | undefined;
  /**
   * 账号（M10b）。没给时每个动作如实说这个版本做不了登录，
   * 而不是弹出一个点了没反应的「登录」。
   */
  readonly accountPorts?:
    | {
        startLogin(input?: { readonly signup?: boolean }): Promise<AccountActionResult>;
        logout(): Promise<AccountActionResult>;
        listDevices(): Promise<readonly DeviceView[]>;
        revokeDevice(deviceId: string): Promise<AccountActionResult>;
        openWeb(path: string): Promise<AccountActionResult>;
      }
    | undefined;
  /**
   * 分享（Q10 / 08 §7）。没给时「分享」如实说这个构建没接分享服务，
   * **不弹一个点了没反应的授权框**。
   */
  /** 领走冷启动时那条深链（02 §8）。 */
  readonly takeDeeplink?: (() => DeeplinkDelivery | undefined) | undefined;
  readonly sharePorts?:
    | {
        plan(artifactId: string): SharePlanResult;
        create(input: ShareCreateInput, signal?: AbortSignal): Promise<ShareCreateResult>;
        createThread(input: ThreadShareInput): Promise<ShareCreateResult>;
        revoke(shareId: string): Promise<{ ok: boolean; refused?: string | undefined }>;
        list(): ShareListView;
      }
    | undefined;
  /**
   * 签名策略包折叠结果（M10c）。没给时不锁、不挡发送 —— 个人机器。
   */
  readonly policyPorts?:
    | {
        status(): PolicyPackStatusView;
        readOnlyReason(): string | undefined;
      }
    | undefined;
  /**
   * 打开系统目录选择框（首运行第②步）。
   *
   * 这个文件里没人读它：`pickWorkspace` 走 `projectPorts.pickDirectory`
   * （与 `importProject` 同一个端口，理由见 `createProjectImpl` 上的注释）。
   * 字段留着只是因为 `service-host.ts` 仍把它当独立字段传进来 ——
   * 那一侧把 electron 的真实选择框同时接进这里与 `projectPorts`。
   */
  readonly pickDirectory?: (() => Promise<string | undefined>) | undefined;
  readonly pickSkillFile?: (() => Promise<string | undefined>) | undefined;
  /**
   * 办公扩展的探测与安装（08 §4）。注入而不是在这里直接调安装器：
   * 装扩展要起子进程、要下载，而这个文件其余部分全是纯翻译 ——
   * 注入之后"装不上时界面怎么表现"能在测试里跑，不必真下 40MB。
   *
   * 没给时 `getRuntimeStatus` 报 `supported: false`，设置页据此显示组件不可用
   * （而不是显示一个点了没反应的）。
   */
  readonly officeRuntime?:
    | {
        readonly status: () => RuntimeStatusView;
        readonly install: () => Promise<RuntimeInstallResultView>;
      }
    | undefined;
  /** 「项目」页的 I/O 端口。没给时那十个动作如实返回空/失败，不抛错 */
  readonly projectPorts?: ProjectPorts | undefined;
  /**
   * 技能 · 连接器目录的 I/O。没给时八个动作如实返回空/失败，不抛错。
   * 判定在 `@evowork/catalog`；这里只接线。
   */
  readonly catalogPorts?: CatalogPorts | undefined;
  readonly skillMigrationConflicts?: readonly string[];
  /**
   * 插件 Hub（13，H1）。没给时「EvoWork 精选」整块不出现，五个 Hub 动作如实拒绝。
   * 出网只在 `@evowork/hub-client` 里；什么时候允许出网由 `hub-host` 判（HUB-Q3=B）。
   */
  readonly hubPorts?: HubHostPorts | undefined;
  /**
   * 在线升级（在线升级提案 §4 B4）。没给时设置页如实说「这个版本还没接上在线升级」，
   * 七个动作都不出网。`runtime` 与 service-host 的自动检查定时器共用同一份。
   */
  readonly updateHost?:
    { readonly ports: UpdateHostPorts; readonly runtime: UpdateRuntime } | undefined;
  /** OAuth 授权地址只能由主进程交给系统浏览器。 */
  readonly openExternal?: ((url: string) => Promise<void>) | undefined;
  /** 在访达 / 资源管理器里定位文件或打开目录（技能详情页用）。 */
  readonly revealPath?: ((path: string) => Promise<void>) | undefined;
  readonly attachmentPorts?:
    | {
        pick(workspaceRoot: string): Promise<readonly ComposerAttachmentView[]>;
        ingest(
          workspaceRoot: string,
          files: readonly { readonly name: string; readonly bytes: Uint8Array }[],
        ): Promise<readonly ComposerAttachmentView[]>;
      }
    | undefined;
  readonly officePreview?:
    | ((
        path: string,
        kind: 'docx' | 'xlsx' | 'pptx' | 'rtf',
      ) => Promise<
        | {
            readonly markdown: string;
            readonly note?: string | undefined;
            readonly pdf?: Uint8Array | undefined;
            readonly pages?: readonly Uint8Array[] | undefined;
            readonly pageCount?: number | undefined;
          }
        | undefined
      >)
    | undefined;
  readonly automationPorts?:
    | {
        save(input: AutomationMutationInput & { readonly id: string }): void;
        setStatus(id: string, status: 'ACTIVE' | 'PAUSED'): void;
        migrate(id: string): void;
        run(id: string, test: boolean): Promise<void>;
      }
    | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * 条目"跑完了"的标记，**由这里加，不是内核给的**。
 *
 * 内核的 `item/completed` 只告诉我们"这条结束了"，条目本身没有任何状态字段
 * （`Reasoning` 就三个字段：id / summary / content）。渲染层需要区分
 * "还在想"与"想完了"，所以这个事实必须在**知道它的那一层**落到条目上 ——
 * 也就是收到 `item-completed` 的这里。
 *
 * 同理 `durationSeconds`：内核对 `commandExecution` 给 `durationMs`，
 * 对 `reasoning` 什么都不给，所以推理耗时只能由我们按
 * `item/started` → `item/completed` 的墙钟时间量。量不到就不填 ——
 * 渲染层据此改说「推理过程」而不是编一个 0 秒。
 */
export interface StreamCompletionFields {
  readonly completed: true;
  readonly durationSeconds?: number;
}

/**
 * 适配层事件 → 渲染层事件。
 *
 * 返回数组而不是单个：一条 `task-created` 在渲染层要同时给出整行数据，
 * 而有些适配层事件在当前 UI 上没有落点 —— 返回空数组，
 * **不是丢弃**：它们已经在适配层落过库、记过日志了。
 */
export function createEventTranslator(store: Store, now: () => number) {
  /** 增量累加的暂存。key = itemId，随 `item-completed` 清掉 */
  const streaming = new Map<
    string,
    { taskId: string; item: Record<string, unknown>; startedAtMs: number }
  >();
  /** plan 通知没有 itemId：用 turnId 合并，并把随后到达的 wire itemId 指向同一行。 */
  const displayIdByWireId = new Map<string, string>();

  const displayId = (wireId: string): string => displayIdByWireId.get(wireId) ?? wireId;

  /** 完成时把"跑完了"与（能量到的话）耗时贴到条目上。见 `StreamCompletionFields`。 */
  function completionFields(itemId: string): StreamCompletionFields {
    const held = streaming.get(itemId);
    if (held === undefined) return { completed: true };
    const seconds = Math.round((now() - held.startedAtMs) / 1000);
    // 负数只可能来自时钟回拨；不填比填一个负秒数好
    return seconds >= 0 ? { completed: true, durationSeconds: seconds } : { completed: true };
  }

  const taskRow = (row: ProjectionRow, at: number): TaskRowView => {
    const raw = store.db
      ? readMeta(store.db, `evowork.environment.task.${row.thread_id}`)
      : undefined;
    return {
      ...toTaskRow(row, at),
      ...(raw ? { projectId: (JSON.parse(raw) as { projectId: string | null }).projectId } : {}),
    };
  };
  const toSessionTokenUsage = (
    total: TokenUsageBreakdown | undefined,
  ): SessionTokenUsageView | undefined => {
    if (!total) return undefined;
    const inputTokens = Math.max(0, total.inputTokens ?? 0);
    const cachedInputTokens = Math.max(0, total.cachedInputTokens ?? 0);
    const outputTokens = Math.max(0, total.outputTokens ?? 0);
    const reasoningOutputTokens =
      typeof total.reasoningOutputTokens === 'number' && total.reasoningOutputTokens > 0
        ? total.reasoningOutputTokens
        : undefined;
    const totalTokens = Math.max(0, total.totalTokens ?? inputTokens + outputTokens);
    if (totalTokens <= 0 && inputTokens <= 0 && outputTokens <= 0) return undefined;
    return {
      inputTokens,
      cachedInputTokens,
      outputTokens,
      ...(reasoningOutputTokens !== undefined ? { reasoningOutputTokens } : {}),
      totalTokens,
    };
  };
  const storedTokenUsage = (threadId: string): SessionTokenUsageView | undefined => {
    const row = store.threads.get(threadId);
    if (!row) return undefined;
    const inputTokens = Math.max(0, row.token_input ?? 0);
    const cachedInputTokens = Math.max(0, row.token_cached ?? 0);
    const outputTokens = Math.max(0, row.token_output ?? 0);
    const totalTokens = inputTokens + outputTokens;
    if (totalTokens <= 0) return undefined;
    return { inputTokens, cachedInputTokens, outputTokens, totalTokens };
  };
  return function translate(event: UiEvent): readonly RendererEvent[] {
    switch (event.type) {
      case 'task-disconnected':
      case 'task-restored': {
        for (const [id, held] of streaming)
          if (held.taskId === event.threadId) streaming.delete(id);
        if (event.type === 'task-disconnected')
          return [{ type: 'task-disconnected', taskId: event.threadId }];
        const turn = event.latestTurn;
        const tokenUsage = storedTokenUsage(event.threadId);
        return [
          {
            type: 'task-restored',
            taskId: event.threadId,
            history: {
              items: event.items.map((item) => {
                const owner = (event.turns ?? (turn ? [turn] : [])).find(
                  (candidate) => candidate.id === item._turnId,
                );
                return toTaskHistoryItem(item, (owner ?? turn)?.status !== 'inProgress');
              }),
              turns: (event.turns ?? (turn ? [turn] : [])).map(toTurnView),
              ...(turn ? { latestTurnId: turn.id } : {}),
              ...(tokenUsage ? { tokenUsage } : {}),
              ...(turn?.status === 'failed' && turn.error
                ? {
                    turnFailure: userFacingFailure(turn.error),
                  }
                : {}),
            },
          },
        ];
      }
      case 'task-removed':
        for (const [id, held] of streaming)
          if (held.taskId === event.threadId) streaming.delete(id);
        return [{ type: 'task-removed', taskId: event.threadId }];
      case 'task-created': {
        const row = store.threads.get(event.threadId);
        if (!row) return [];
        return [{ type: 'task-created', task: taskRow(row, now()) }];
      }
      case 'queue-changed':
        return [{ type: 'queue-changed', taskId: event.threadId }];
      case 'subtasks-changed':
        return [
          {
            type: 'subtasks-changed',
            taskId: event.threadId,
            subtasks: store.threads
              .queryThreadIds({ parentThreadId: event.threadId })
              .map((id) => store.threads.get(id))
              .filter((row): row is ProjectionRow => row !== undefined)
              .map((row) => taskRow(row, now())),
          },
        ];
      case 'task-status':
        return [{ type: 'task-updated', taskId: event.threadId, status: event.status }];
      case 'turn-started':
        return [
          {
            type: 'turn-started',
            taskId: event.threadId,
            turnId: event.turnId,
            startedAtMs: (event.startedAt ?? now() / 1000) * 1000,
          },
        ];
      case 'turn-completed': {
        /*
         * 回合结束时**收尾还挂着的条目**。
         *
         * 中断与失败时内核不会给这些条目补一条 `item/completed`（它们确实没完成），
         * 于是"思考中…"会永远停在那儿 —— 而任务标着「失败」。这一步把它们
         * 一次性标成完成态：耗时量得到就报，量不到就让渲染层说「推理过程」。
         * 收摊的是**这个任务**的条目，别的任务可能正跑着。
         */
        const stale: RendererEvent[] = [];
        for (const [itemId, held] of [...streaming]) {
          if (
            held.taskId !== event.threadId ||
            (held.item._turnId !== undefined && held.item._turnId !== event.turnId)
          )
            continue;
          stale.push({
            type: 'item',
            taskId: held.taskId,
            item: {
              ...held.item,
              ...completionFields(itemId),
              ...(event.status !== 'completed' || held.item.type === 'contextCompaction'
                ? {
                    interrupted: true,
                    ...(held.item.status === 'inProgress' ? { status: 'interrupted' } : {}),
                  }
                : {}),
            } as unknown as RenderItemView,
          });
          streaming.delete(itemId);
        }

        // 成功的回合不用说什么；失败的必须说清楚（03 §8 / 09 §3.3「降级一律显式」）
        const completed: RendererEvent = {
          type: 'turn-completed',
          taskId: event.threadId,
          turnId: event.turnId,
          status: event.status,
          ...(event.startedAt != null ? { startedAtMs: event.startedAt * 1000 } : {}),
          ...(event.completedAt != null ? { completedAtMs: event.completedAt * 1000 } : {}),
          ...(event.durationMs != null ? { durationMs: event.durationMs } : {}),
        };
        if (event.status !== 'failed' || !event.error) return [...stale, completed];
        return [
          ...stale,
          completed,
          {
            type: 'turn-failed',
            taskId: event.threadId,
            message: event.error.message,
            ...(event.error.details !== undefined ? { details: event.error.details } : {}),
          },
        ];
      }
      case 'turn-retrying': {
        const discardedItemIds: string[] = [];
        for (const [id, held] of streaming) {
          if (
            held.taskId === event.threadId &&
            held.item._turnId === event.turnId &&
            (held.item.type === 'agentMessage' || held.item.type === 'reasoning')
          ) {
            discardedItemIds.push(id);
            streaming.delete(id);
          }
        }
        return [
          {
            type: 'turn-retrying',
            taskId: event.threadId,
            ...(discardedItemIds.length ? { discardedItemIds } : {}),
            ...(event.attempt !== undefined ? { attempt: event.attempt } : {}),
            ...(event.maxAttempts !== undefined ? { maxAttempts: event.maxAttempts } : {}),
          },
        ];
      }
      case 'task-renamed': {
        /*
         * 名字被**清空**时（内核发一条不带 `threadName` 的通知）不能直接把标题设成 null：
         * 那样这一行会掉回「未命名任务」，而下次启动读投影表时又会显示第一条消息 ——
         * 同一个任务在刷新前后叫两个名字。回落走 `displayTitle`，两条路径口径一致。
         */
        const title = event.title ?? displayTitle(store.threads.get(event.threadId) ?? null);
        return [{ type: 'task-updated', taskId: event.threadId, title }];
      }
      case 'item-started': {
        const normalized = normalizeThreadItem(event.item, event.turnId);
        const wireId = event.item.id;
        const itemId =
          event.item.type === 'plan' && event.turnId ? `turn-plan:${event.turnId}` : wireId;
        if (itemId !== wireId) displayIdByWireId.set(wireId, itemId);
        const held = streaming.get(itemId);
        const item = {
          ...held?.item,
          ...normalized,
          id: itemId,
          ...(event.item.type === 'contextCompaction' ? { completed: false } : {}),
        };
        streaming.set(itemId, {
          taskId: event.threadId,
          item,
          startedAtMs: held?.startedAtMs ?? now(),
        });
        return [{ type: 'item', taskId: event.threadId, item: item as unknown as RenderItemView }];
      }
      case 'item-completed': {
        const wireId = event.item.id;
        const itemId = displayId(wireId);
        const normalized = normalizeThreadItem(event.item, event.turnId);
        const held = streaming.get(itemId);
        // 完成事件的完整快照优先，但通知独有的 plan steps / progress 不能被冲掉。
        const completed = {
          ...held?.item,
          ...normalized,
          ...(event.item.type === 'commandExecution' &&
          typeof event.item.aggregatedOutput !== 'string' &&
          typeof event.item.output !== 'string' &&
          typeof held?.item.output === 'string'
            ? { output: held.item.output }
            : {}),
          id: itemId,
          ...completionFields(itemId),
        };
        streaming.delete(itemId);
        displayIdByWireId.delete(wireId);
        return [
          { type: 'item', taskId: event.threadId, item: completed as unknown as RenderItemView },
        ];
      }
      case 'plan-updated': {
        const itemId = `turn-plan:${event.turnId}`;
        const held = streaming.get(itemId);
        const item = {
          ...held?.item,
          id: itemId,
          type: 'plan',
          _turnId: event.turnId,
          steps: event.steps,
          ...(event.explanation ? { explanation: event.explanation } : {}),
        };
        streaming.set(itemId, {
          taskId: event.threadId,
          item,
          startedAtMs: held?.startedAtMs ?? now(),
        });
        return [{ type: 'item', taskId: event.threadId, item: item as RenderItemView }];
      }
      case 'item-updated': {
        const itemId = displayId(event.itemId);
        const held = streaming.get(itemId);
        if (!held) return [];
        const item = normalizeThreadItem(
          { ...held.item, ...event.patch, id: itemId } as unknown as ThreadItem,
          event.turnId,
        ) as unknown as Record<string, unknown>;
        streaming.set(itemId, { ...held, item });
        return [{ type: 'item', taskId: held.taskId, item: item as unknown as RenderItemView }];
      }
      case 'item-delta': {
        const field = TEXT_DELTA_FIELD[event.channel];
        const itemId = displayId(event.itemId);
        const held = streaming.get(itemId);
        // 没见过 item-started 的增量不猜形状：等 item-completed 给出完整条目
        if (field === undefined || held === undefined) return [];
        const nextValue = `${String(held.item[field] ?? '')}${event.delta}`;
        const merged = {
          ...held.item,
          [field]: event.channel === 'commandOutput' ? tailCommandOutput(nextValue) : nextValue,
        };
        streaming.set(itemId, { ...held, item: merged });
        return [{ type: 'item', taskId: held.taskId, item: merged as unknown as RenderItemView }];
      }
      case 'diff-updated':
        return [
          {
            type: 'turn-diff',
            taskId: event.threadId,
            turnId: event.turnId,
            diff: event.diff,
          },
        ];
      /*
       * 另一个客户端建了/删了 project（内核那一侧变了）。
       * `app.tsx` 只在停在「项目」列表页时才据此重拉 —— 本机自己的增删
       * 已经从动作的返回值里拿到新列表，不等这条事件。
       */
      case 'projects-changed':
        return [{ type: 'projects-changed' }];
      case 'skills-changed':
        return [{ type: 'skills-changed' }];
      case 'connectors-changed':
        return [{ type: 'connectors-changed' }];
      case 'task-goal-changed':
        return [
          {
            type: 'task-goal-changed',
            taskId: event.threadId,
            ...(event.goal ? { goal: event.goal } : {}),
          },
        ];
      case 'token-usage': {
        const usage = toSessionTokenUsage(event.usage?.total);
        if (!usage) return [];
        return [{ type: 'token-usage', taskId: event.threadId, usage }];
      }
      default:
        // 其余事件在当前 UI 上没有落点。适配层已经落库并记过日志，这里不再重复
        return [];
    }
  };
}

/**
 * 渲染动作的实现。
 *
 * 不 import electron：`bootstrap.ts` 负责把它们挂到 `ipcMain` 上，
 * 这样"发送一条需求会发生什么"能在测试里跑完整条链路（这正是它此前从未被验证的原因）。
 */
export function createRendererActions(options: RendererBridgeOptions) {
  const { adapter, store } = options;
  // 搜索片段、分支和分享都可能带出原始历史。不能核实来源时不交付。
  async function canReadWholeTask(threadId: string) {
    if (!options.businessHistory) return true;
    try {
      const items = await adapter.readTaskItems(threadId);
      return (
        items.length > 0 &&
        !options.businessHistory
          .filter(threadId, items.map(toHistoryItem))
          .some((item) => item.id === 'business-history-hidden')
      );
    } catch {
      return false;
    }
  }
  const agentWorkspace = new AgentWorkspaceStore(store);
  const followUp = new FollowUpStore(store, false);
  const now = options.now ?? (() => Date.now());
  const composerSkills = new Map<
    string,
    { at: number; promise: ReturnType<typeof adapter.listSkills> }
  >();
  function listComposerSkills(cwd: string | undefined, force: boolean) {
    const key = cwd ?? '';
    const cached = composerSkills.get(key);
    if (!force && cached && now() - cached.at < 2_000) return cached.promise;
    const promise = adapter.listSkills(cwd ? [cwd] : [], true);
    const entry = { at: now(), promise };
    if (composerSkills.size >= 32) composerSkills.delete(composerSkills.keys().next().value!);
    composerSkills.set(key, entry);
    void promise.catch(() => {
      if (composerSkills.get(key) === entry) composerSkills.delete(key);
    });
    return promise;
  }

  /**
   * V2 子代理不接受 app-server 的直接用户输入。沿 parent_thread_id 一直追到根；
   * 缺父行或出现环都拒绝发送，绝不能悄悄退回“直接写子 thread”。
   */
  function collaborationRoot(threadId: string): { rootThreadId: string; isSubagent: boolean } {
    let current = threadId;
    let isSubagent = false;
    const seen = new Set<string>();
    for (;;) {
      if (seen.has(current)) throw new Error('子代理谱系存在循环，无法安全发送。');
      seen.add(current);
      const row = store.threads.get(current);
      if (row?.parent_thread_id == null) {
        if (isSubagent && row === undefined)
          throw new Error('找不到子代理的根任务，无法安全发送。');
        return { rootThreadId: current, isSubagent };
      }
      isSubagent = true;
      current = row.parent_thread_id;
    }
  }

  const hubRuntime: HubRuntime = options.hubPorts?.runtime ?? {};

  /**
   * Hub 装进来的条目走 Hub 的卸载：它还要清 `installed.json`、回滚副本、随包技能的停用标记。
   * 详情页的「卸载 / 删除」不必知道条目从哪来。
   */
  function isHubInstalled(kind: 'skill' | 'expert' | 'connector', id: string): boolean {
    return (
      options.hubPorts !== undefined &&
      readHubState(options.hubPorts).items.some((i) => i.kind === kind && i.id === id)
    );
  }

  async function hubResult(run: () => Promise<HubMutation>): Promise<CatalogMutationResult> {
    const result = await run().catch((error: unknown) => ({
      ok: false,
      refused: error instanceof Error ? error.message : 'EvoWork 精选这一步没有完成。',
    }));
    return { ...result, catalog: await catalogWithKernelSkills().catch(() => emptyCatalog()) };
  }

  /**
   * 套件（13 §9.1）。内核没有插件方法、或没有目录端口时整块不出现。
   * 工作区市场靠把项目根目录传进 `cwds` 才会被发现（9.1 第 6 条）。
   */
  function bundlePorts(): BundlePorts | undefined {
    const ports = options.catalogPorts;
    if (!ports || typeof adapter.listPluginBundles !== 'function') return undefined;
    return {
      kernelHome: ports.kernelHome,
      io: ports.io,
      listPlugins: (cwds) => adapter.listPluginBundles(cwds),
      install: (input) => adapter.installPluginBundle(input),
      uninstall: (pluginId) => adapter.uninstallPluginBundle(pluginId),
      setEnabled: (pluginId, enabled) => adapter.setPluginEnabled(pluginId, enabled),
      workspaceRoots: () => [
        ...new Set(
          createProjectRepo(store.db)
            .list()
            .flatMap((project) => project.roots),
        ),
      ],
    };
  }

  const knownSkillPaths = new Map<string, string>();

  function extractToolDetails(
    toolsMap: Readonly<Record<string, unknown>>,
  ): readonly ConnectorToolDetailView[] {
    return Object.keys(toolsMap)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => {
        const raw = toolsMap[name];
        const rec =
          raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
        const description =
          typeof rec?.description === 'string' && rec.description.trim() !== ''
            ? rec.description.trim()
            : undefined;
        const ann =
          rec?.annotations !== null && typeof rec?.annotations === 'object'
            ? (rec.annotations as Record<string, unknown>)
            : null;
        const readOnly = ann?.readOnlyHint === true ? true : undefined;
        const destructive = ann?.destructiveHint === true ? true : undefined;
        return {
          name,
          ...(description !== undefined ? { description } : {}),
          ...(readOnly !== undefined ? { readOnly } : {}),
          ...(destructive !== undefined ? { destructive } : {}),
        };
      });
  }

  async function catalogWithKernelSkills(): Promise<CatalogDataView> {
    composerSkills.clear();
    const readLocal = () =>
      options.catalogPorts ? readCatalog(options.catalogPorts) : emptyCatalog();
    if (typeof adapter.listSkills !== 'function') {
      const base = readLocal();
      knownSkillPaths.clear();
      for (const skill of base.skills) {
        if (skill.skillPath)
          knownSkillPaths.set(canonicalSkillPath(skill.skillPath), skill.skillPath);
      }
      return base;
    }
    const [listed, bundleCatalog, connectorStatus] = await Promise.all([
      adapter.listSkills([], true),
      bundlePorts()
        ? readBundles(bundlePorts()!)
        : Promise.resolve({ bundles: [], bundleErrors: [] }),
      typeof adapter.listMcpServerStatuses === 'function'
        ? adapter
            .listMcpServerStatuses()
            .then((value) => ({ value, error: undefined }))
            .catch((error: unknown) => ({
              value: { data: [], nextCursor: null },
              error: error instanceof Error ? error.message : '连接器状态读取失败。',
            }))
        : Promise.resolve({ value: { data: [], nextCursor: null }, error: undefined }),
    ]);
    // 4.7 ①：读目录前先应用组织策略。等待内核期间可能已创建或修改专家，
    // 最后再读本机目录，避免较晚返回的旧快照覆盖新内容。
    if (options.hubPorts) await enforceOrganizationPolicy(options.hubPorts).catch(() => 0);
    const base = readLocal();
    const availableModels = (options.skillBudgetModels?.() ?? []).filter((model) => !model.denied);
    const windows = availableModels.map((model) => model.maxContextTokens);
    const contextWindow =
      windows.length > 0 && windows.every((window) => Number.isFinite(window) && window! > 0)
        ? Math.min(...(windows as number[]))
        : undefined;
    const entry = listed.data[0];
    const skills = options.catalogPorts
      ? mergeDiscoveredSkills(options.catalogPorts, base.skills, entry?.skills ?? [])
      : base.skills;
    knownSkillPaths.clear();
    for (const skill of skills) {
      if (skill.skillPath)
        knownSkillPaths.set(canonicalSkillPath(skill.skillPath), skill.skillPath);
    }
    const disabled = new Set(
      // 应用模板仍对应本应用管理的副本；共享的同名技能不能替它启用或停用。
      base.skills
        .filter((skill) => skills.find((merged) => merged.id === skill.id)?.enabled === false)
        .map((skill) => `skill:${skill.id}`),
    );
    const hubView = options.hubPorts ? hubCatalogView(options.hubPorts, hubRuntime) : undefined;
    const hubConnectorDescriptions = new Map(
      (hubView?.entries ?? [])
        .filter((item) => item.kind === 'connector' && item.description.trim() !== '')
        .map((item) => [item.id, item.description] as const),
    );
    const statusByName = new Map(connectorStatus.value.data.map((status) => [status.name, status]));
    const connectors = base.connectors.map((connector) => {
      const description = connector.description ?? hubConnectorDescriptions.get(connector.id);
      const withDesc = description !== undefined ? { ...connector, description } : connector;
      if (!withDesc.trusted) return withDesc;
      const live = statusByName.get(withDesc.id);
      if (!live) return withDesc;
      const toolDetails = extractToolDetails(live.tools);
      const tools = toolDetails.map((item) => item.name);
      const status: ConnectorView['status'] =
        live.authStatus === 'notLoggedIn' || live.runtimeStatus === 'authenticationRequired'
          ? 'needs-auth'
          : live.runtimeStatus === 'disabled'
            ? 'disabled'
            : live.toolsError ||
                live.runtimeStatus === 'failed' ||
                live.runtimeStatus === 'cancelled'
              ? 'failed'
              : live.runtimeStatus === 'connected' || tools.length > 0
                ? 'connected'
                : 'disconnected';
      return {
        ...withDesc,
        status,
        tools,
        toolDetails,
        toolCount: tools.length,
        authStatus: live.authStatus,
        ...(live.runtimeStatus ? { runtimeStatus: live.runtimeStatus } : {}),
        ...(live.toolsError ? { failureSummary: live.toolsError } : {}),
      };
    });
    const hubInstalled = options.hubPorts ? readHubState(options.hubPorts) : undefined;
    const hubExperts = new Set(
      (hubInstalled?.items ?? []).filter((i) => i.kind === 'expert').map((i) => i.id),
    );
    const migrationConflicts = (options.skillMigrationConflicts ?? []).filter((name) => {
      const ports = options.catalogPorts;
      if (!ports || name === '用户技能目录') return true;
      const source = join(ports.userRoot, 'skills', name, 'SKILL.md');
      if (ports.io.readText(source) === undefined) return false;
      return (
        canonicalSkillPath(source) !==
        canonicalSkillPath(join(ports.kernelHome, 'skills', name, 'SKILL.md'))
      );
    });
    return {
      ...base,
      ...(hubView ? { hub: hubView } : {}),
      ...(options.catalogPorts
        ? { skillBudget: skillBudgetView(options.catalogPorts, entry?.skills ?? [], contextWindow) }
        : {}),
      experts: base.experts.map((expert) =>
        hubExperts.has(expert.id) ? { ...expert, source: 'hub' as const } : expert,
      ),
      skills,
      connectors,
      apps: base.apps.filter((app) => !disabled.has(app.id)),
      bundles: bundleCatalog.bundles,
      ...(bundleCatalog.bundleErrors.length ? { bundleErrors: bundleCatalog.bundleErrors } : {}),
      ...(entry?.errors.length || migrationConflicts.length
        ? {
            skillErrors: [
              ...(entry?.errors ?? []),
              ...migrationConflicts.map((name) => ({
                path: name,
                message: '旧技能镜像内容不一致或迁移失败，已保留原文件，请核对后重新安装。',
              })),
            ],
          }
        : {}),
      ...(connectorStatus.error ? { connectorErrors: [connectorStatus.error] } : {}),
    };
  }

  async function refreshedSkillResult(
    result: CatalogMutationResult,
  ): Promise<CatalogMutationResult> {
    if (!result.ok) return result;
    composerSkills.clear();
    try {
      const catalog = await catalogWithKernelSkills();
      if (
        result.installedSkillPath &&
        typeof adapter.listSkills === 'function' &&
        !catalog.skills.some(
          (skill) =>
            skill.skillPath &&
            typeof skill.enabled === 'boolean' &&
            canonicalSkillPath(skill.skillPath) === canonicalSkillPath(result.installedSkillPath!),
        )
      )
        return {
          ...result,
          catalog,
          ok: false,
          refused: '技能文件已保存，但内核尚未发现这份技能。请刷新技能列表并检查加载错误。',
        };
      return { ...result, catalog };
    } catch {
      return {
        ...result,
        ok: false,
        refused: '技能文件已变更，但未能刷新技能目录。请重新打开插件页检查。',
      };
    }
  }

  const projects = createProjectRepo(store.db);
  const owner = (row: ProjectionRow): string | null | undefined => {
    const environment = options.environments?.task(row.thread_id);
    if (environment) return environment.projectId;
    return row.cwd
      ? ownerProjectOf(row.cwd, projects.list(), options.projectPorts?.home ?? '')
      : undefined;
  };
  const taskRow = (row: ProjectionRow, at: number): TaskRowView => ({
    ...toTaskRow(row, at),
    projectId: owner(row),
  });

  /** 没注入端口时的诚实回答：功能不可用，而不是一个点了没反应的按钮 */
  const NO_PORTS = '这个构建没有接文件系统，项目功能不可用。';

  const allThreadsLite = (): readonly ThreadLite[] =>
    adapter
      .listTasks({})
      .map((t) => store.threads.get(t.threadId))
      .filter((row): row is ProjectionRow => row !== undefined)
      .map((row) => ({
        cwd: row.cwd,
        projectId: owner(row),
        archived: row.archived === 1,
        recencyAt: row.recency_at,
      }));

  const allArtifactsLite = (): readonly ArtifactLite[] =>
    (options.pageData?.listArtifacts() ?? []).map((a) => ({
      path: a.path,
      version: a.version,
      fileState: a.fileState,
    }));

  const toCard = (row: ProjectLocalRow, ports: ProjectPorts): ProjectCardView => {
    const card = buildProjectCard({
      project: {
        id: row.id,
        name: row.name,
        roots: row.roots,
        ...(row.kernelId !== undefined ? { kernelId: row.kernelId } : {}),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      },
      threads: allThreadsLite().filter((t) => t.projectId === row.id),
      artifacts: allArtifactsLite(),
      rootExists: ports.rootExists,
      home: ports.home,
    });
    return {
      id: card.id,
      name: card.name,
      rootDisplay: card.rootDisplay,
      rootMissing:
        card.rootState === 'missing' || !!workspaceRootRefusal(row.roots[0] ?? '', ports.home),
      taskCount: card.taskCount,
      artifactCount: card.artifactCount,
      ...(card.recencyAt !== null ? { recencyLabel: timeLabel(card.recencyAt, now()) } : {}),
    };
  };

  const cards = (ports: ProjectPorts): readonly ProjectCardView[] =>
    projects.list().map((row) => toCard(row, ports));

  const automationsData = (): AutomationsDataView => {
    const data = options.pageData;
    if (!data) return { automations: [], runs: {}, deviceName: '这台电脑' };
    const runs: Record<string, AutomationsDataView['runs'][string]> = {};
    const automations = data.listAutomations().map((a) => {
      const id = String(a.id ?? '');
      runs[id] = data.listRuns(id).map(toRunView);
      const schedule = String(a.schedule ?? '');
      const timezone = String(a.timezone ?? '');
      const status = String(a.status ?? 'ACTIVE');
      const nextFireAt = status === 'ACTIVE' ? safeNextFire(schedule, now(), timezone) : undefined;
      return {
        id,
        name: String(a.name ?? ''),
        status,
        schedule,
        timezone,
        prompt: String(a.prompt ?? ''),
        workspaces: Array.isArray(a.workspaces)
          ? a.workspaces.filter((path): path is string => typeof path === 'string')
          : [],
        misfirePolicy: (['FIRE_ONCE_ON_WAKE', 'FIRE_ALL', 'DROP'] as const).includes(
          a.misfirePolicy as never,
        )
          ? (a.misfirePolicy as 'FIRE_ONCE_ON_WAKE')
          : 'FIRE_ONCE_ON_WAKE',
        catchupWindowHours:
          typeof a.catchupWindowMs === 'number' ? Math.max(1, a.catchupWindowMs / 3_600_000) : 24,
        wakeSystem: a.wakeSystem === true,
        budgetLimit: typeof a.budgetLimit === 'number' ? a.budgetLimit : 10_000,
        ...(typeof a.modelId === 'string' ? { modelId: a.modelId } : {}),
        ownedByThisDevice: String(a.deviceId ?? a.device_id ?? '') === data.deviceId,
        ...(typeof a.consecutiveFailures === 'number'
          ? { consecutiveFailures: a.consecutiveFailures }
          : {}),
        ...(nextFireAt !== undefined ? { nextFireAt } : {}),
      };
    });
    return { automations, runs, deviceName: data.deviceName };
  };

  /** 空间的根目录。没有 root 的空间返回 undefined —— 它做不了任何需要 cwd 的事 */
  const rootOf = (id: string): string | undefined => projects.get(id)?.roots[0];
  const checkedProjectRoot = async (id: string): Promise<string> => {
    const ports = options.projectPorts;
    const root = rootOf(id);
    if (!ports || !root) throw new Error('项目没有可用目录，请重新选择。');
    const real = await safeRealpath(ports, root);
    const home = await safeRealpath(ports, ports.home);
    if (!real || !home || !ports.rootExists(real)) throw new Error('项目目录已失效，请重新选择。');
    const refusal = workspaceRootRefusal(real, home);
    if (refusal) throw new Error(refusal.reason);
    const verdict = classifyPath(real, { workspaceRoot: real, home });
    if (verdict.verdict === 'hard-block') throw new Error(verdict.reason);
    return real;
  };
  const taskEnvironmentRoot = async (threadId: string): Promise<string> => {
    const cwd = store.threads.get(collaborationRoot(threadId).rootThreadId)?.cwd;
    if (!cwd) throw new Error('任务没有有效目录。');
    return options.environments ? options.environments.validate(cwd) : cwd;
  };
  const attachmentRoot = async (input: PickAttachmentsInput): Promise<string> => {
    if (input.threadId) return taskEnvironmentRoot(input.threadId);
    if (options.environments && input.draftId) return options.environments.draftRoot(input.draftId);
    if (input.workspaceId) return checkedProjectRoot(input.workspaceId);
    throw new Error('缺少草稿环境，请重新打开新任务。');
  };

  /**
   * 包一层 `ports.realpath`：解析失败（无论是返回 undefined 还是直接抛错）一律当成
   * "解析不了"，绝不让异常从安全判定里漏出去。
   *
   * 端口自己的约定是"读不了就返回 undefined"（见 `ProjectPorts.realpath` 的文档），
   * 真实实现（`service-host.ts`）也确实在内部 catch 了 —— 但这里是安全边界，
   * 多一层防御不依赖调用方老实遵守约定：一个第三方/测试用的 ports 实现哪怕
   * 让 `realpath` 抛错，也不能变成"没走到复查就已经读盘了"。
   */
  const safeRealpath = async (ports: ProjectPorts, path: string): Promise<string | undefined> => {
    try {
      return await ports.realpath(path);
    } catch {
      return undefined;
    }
  };

  /**
   * 包一层 `ports.isSymlink`，理由与 `safeRealpath` 完全一样：这里是安全边界，
   * 不能让一个第三方/测试用的 ports 实现只要抛错就绕过判定。
   * 抛错时当作"是软链"处理（拒绝），而不是当作"不是"——两者的安全后果不对称。
   */
  const safeIsSymlink = async (ports: ProjectPorts, path: string): Promise<boolean> => {
    try {
      return await ports.isSymlink(path);
    } catch {
      return true;
    }
  };

  /**
   * 把 root 解析成"真实边界"：realpath 一次，复查一次，往后所有子路径判定
   * 都用这个解析后的结果，**不再用字面 root**（I1）。
   *
   * 以前 `agentsMemoPath` / `listProjectDir` 都是拿字面 root 去和 realpath 之后的
   * 结果比 `isUnderRoot(root, realRoot, home)`——这只在 root 恰好没有任何软链时
   * 才会为真。root 本身合法地是一条软链是真实场景（macOS 上 `/tmp`、`/var` 都是
   * 指向 `/private/...` 的软链），命中就会让整棵文件树读成空的、记忆写成"保存失败"
   * 却不说原因（见 C3/I1 的联动）。
   *
   * 但"root 自己是软链"不能因此就完全不设防——把 root 换成指向 `/etc` 这类
   * 硬拦截目录的软链，仍然必须被拒绝。这里复用 `classifyPath`（10 §5 那道
   * 路径闸门）对**解析后的**路径再判一次：命中硬拦截才拒，命中的是"就是换了
   * 个真实位置"则放行，往后一律以这个真实路径为界。
   *
   * `isUnderRoot(realRoot, realRoot, home)` 只是借用它内部"退化 root"的守卫
   * （空串 / `/` 一律拒），不是真的在跟自己比——realpath 失败或退化到这两个值时
   * 同样必须拒绝，没必要在这里再写一份同样的判断。
   */
  const realRootOf = async (ports: ProjectPorts, root: string): Promise<string | undefined> => {
    const realRoot = await safeRealpath(ports, root);
    if (realRoot === undefined || workspaceRootRefusal(realRoot, ports.home)) return undefined;
    const verdict = classifyPath(realRoot, { workspaceRoot: realRoot, home: ports.home });
    return verdict.verdict === 'hard-block' ? undefined : realRoot;
  };

  const previewFile = async (
    ports: ProjectPorts,
    path: string,
    name: string,
  ): Promise<FilePreviewView> => {
    const extension = extensionOf(path);
    const videoMime = extension ? VIDEO_MIME[extension] : undefined;
    if (videoMime) {
      if (!options.mediaUrl) {
        return {
          name,
          kind: 'unsupported',
          message: '当前版本暂不支持内嵌视频播放，可以用系统应用打开。',
        };
      }
      const url = options.mediaUrl(path, videoMime);
      return url
        ? { name, kind: 'video', content: url, mimeType: videoMime }
        : { name, kind: 'unsupported', message: '视频文件现在读不到。' };
    }
    if (
      options.officePreview &&
      (extension === 'docx' || extension === 'xlsx' || extension === 'pptx' || extension === 'rtf')
    ) {
      const parsed = await options.officePreview(path, extension);
      if (parsed) {
        if (parsed.pdf)
          return {
            name,
            kind: 'pdf',
            content: `data:application/pdf;base64,${Buffer.from(parsed.pdf).toString('base64')}`,
            message: parsed.note,
            pages: parsed.pages?.map(
              (page) => `data:image/png;base64,${Buffer.from(page).toString('base64')}`,
            ),
            pageCount: parsed.pageCount,
          };
        return {
          name,
          kind: 'markdown',
          content: parsed.markdown,
          ...(parsed.note ? { message: parsed.note } : {}),
        };
      }
      return {
        name,
        kind: 'unsupported',
        message: '本机 Office 预览扩展不可用，或文件无法解析。',
      };
    }
    const bytes = await ports.readBinaryFile(path, PREVIEW_FILE_BYTES);
    return bytes
      ? previewFromBytes(path, name, bytes)
      : { name, kind: 'unsupported', message: '文件现在读不到。' };
  };

  /**
   * `<root>/AGENTS.md` 的真实路径，越界（含 root 自己解析后落进硬拦截目录）
   * 或末段是软链则 undefined。
   *
   * 路径**由这里拼**（不接受渲染层传任意路径）。安全判定分两步，缺一都不够：
   *
   * 1. `realRootOf`：root 解析后的真实边界仍然安全；
   * 2. `<root>/AGENTS.md` 这最后一段**自己**是不是软链——第①步只验过了父目录，
   *    验过父目录不代表最后一段安全：它自己可以是一条指向
   *    `~/.ssh/authorized_keys` 的软链，而 `writeFile` 会顺着它写。
   *    这里**只拒绝，不解析目标再判断是否越界**：这个文件是产品自己的，
   *    没有任何正当理由是一条链接；"解析后再判断"既更复杂，又拦不住悬空链接——
   *    那种链接 `realpath` 会失败，但 `writeFile` 仍然会把目标创建出来。
   */
  const agentsMemoPath = async (ports: ProjectPorts, root: string): Promise<string | undefined> => {
    const realRoot = await realRootOf(ports, root);
    if (realRoot === undefined) return undefined;
    const memoPath = `${realRoot.replace(/\/$/, '')}/AGENTS.md`;
    if (await safeIsSymlink(ports, memoPath)) return undefined;
    return memoPath;
  };

  /**
   * 新建空间。
   *
   * **写成独立的局部函数而不是对象上的方法**：`importProject` 与 `pickWorkspace` 都要复用它，
   * 而 `bootstrap.ts` 注册 handler 时是 `(host.actions[action] as ...)(payload)` ——
   * 一次脱离接收者的调用，`this` 在 ESM 严格模式下是 undefined。
   *
   * 顺序刻意：**先过路径闸门，再落库，最后才镜像**。
   * 闸门放在最后的话，一个被策略拒绝的目录已经写进本机表了。
   */
  /** 硬拦截的用户可读文案。`createProjectImpl` 与新的纯选目录动作共用同一句话 */
  const hardBlockRefusal = (reason: string | undefined): string =>
    `这个目录被安全策略拦下了（${reason ?? '受保护目录'}），换一个吧。`;

  let projectMutation = Promise.resolve();
  const createProjectImpl = async (input: {
    readonly name: string;
    readonly path: string;
    readonly automatic?: boolean;
  }): Promise<ProjectMutationResult> => {
    const previous = projectMutation;
    let release!: () => void;
    projectMutation = new Promise<void>((done) => {
      release = done;
    });
    await previous;
    const ports = options.projectPorts;
    try {
      if (!ports) return { ok: false, refused: NO_PORTS, projects: [] };
      const real = await safeRealpath(ports, input.path);
      const home = await safeRealpath(ports, ports.home);
      if (!real || !home || !ports.rootExists(real))
        return { ok: false, refused: '目录不存在或无法读取，请重新选择。', projects: cards(ports) };
      const refusal = workspaceRootRefusal(real, home);
      if (refusal) return { ok: false, refused: refusal.reason, projects: cards(ports) };
      const verdict = classifyPath(real, { workspaceRoot: real, home });
      if (verdict.verdict === 'hard-block')
        return { ok: false, refused: hardBlockRefusal(verdict.reason), projects: cards(ports) };
      let existing: ProjectLocalRow | undefined;
      for (const row of projects.list()) {
        for (const root of row.roots) {
          const candidate = await safeRealpath(ports, root);
          if (candidate && (candidate === real || (await ports.sameDirectory?.(candidate, real))))
            existing = row;
        }
      }
      const at = now();
      const id = existing?.id ?? `p-${randomUUID()}`;
      const parts = real.replace(/\\/g, '/').split('/').filter(Boolean);
      const base = parts.at(-1) ?? real;
      let name = input.automatic || !input.name.trim() ? base : input.name.trim();
      if (!existing && (input.automatic || !input.name.trim())) {
        const used = new Set(projects.list().map((row) => row.name));
        if (used.has(name)) name = `${base} · ${parts.at(-2) ?? base}`;
        const stem = name;
        for (let index = 2; used.has(name); index += 1) name = `${stem} (${index})`;
      }
      if (!existing) projects.insert({ id, name, roots: [real], createdAt: at, updatedAt: at });
      let warning: string | undefined;
      if (!existing?.kernelId) {
        try {
          const kernelId = await adapter.mirrorProjectCreate({
            name: existing?.name ?? name,
            rootPath: real,
            idempotencyKey: id,
          });
          if (kernelId !== undefined) projects.setKernelId(id, kernelId);
        } catch (err: unknown) {
          warning = '项目已保存在本机，内核同步失败；再次选择这个文件夹可重试。';
          options.logger?.warn('desktop.project.mirror_failed', {
            method: 'project/create',
            errorClass: err instanceof Error ? err.name : 'UnknownError',
          });
        }
      }
      return {
        ok: true,
        projectId: id,
        reused: !!existing,
        ...(warning ? { warning } : {}),
        projects: cards(ports),
      };
    } finally {
      release();
    }
  };

  const sendingDrafts = new Map<string, Promise<SendResult>>();
  return {
    async listAgentWorkspace() {
      return agentWorkspace.list();
    },
    async saveAgentWorkspace(input: { agent: unknown }) {
      return agentWorkspace.save(input.agent);
    },
    async deleteAgentWorkspace(input: { id: string; revision: number }) {
      agentWorkspace.remove(input.id, input.revision);
    },
    async getAgentWorkspaceRun(input: { agentId: string }) {
      return agentWorkspace.runs(input.agentId)[0];
    },
    async decideAgentWorkspaceRun(input: {
      runId: string;
      nodeId?: string | undefined;
      action: 'confirm' | 'stop';
    }) {
      if (!options.agentWorkspaceRunner) throw new Error('团队执行服务不可用。');
      return options.agentWorkspaceRunner.decide(input);
    },
    async startAgentWorkspaceRun(input: {
      agentId: string;
      prompt: string;
      workspaceId?: string | undefined;
      modelId?: string | undefined;
    }) {
      const locked = options.policyPorts?.readOnlyReason();
      if (locked) throw new Error(locked);
      if (!options.agentWorkspaceRunner || !options.environments)
        throw new Error('团队执行服务不可用。');
      if (input.workspaceId) await checkedProjectRoot(input.workspaceId);
      const environment = await options.environments.prepare(randomUUID(), input.workspaceId);
      const preferences = options.preferencePorts?.read();
      return options.agentWorkspaceRunner.start(
        {
          ...input,
          cwd: environment.cwd,
          concurrencyLimit: preferences?.concurrencyLimit ?? 3,
          ...(preferences?.taskTokenBudget === undefined
            ? {}
            : { budgetLimit: preferences.taskTokenBudget }),
        },
        (threadId) => {
          options.environments!.bind(threadId, {
            cwd: environment.cwd,
            projectId: environment.projectId,
            managed: environment.managed,
          });
          options.environments!.markSent(threadId);
        },
      );
    },
    async getSkillSource(
      input: Parameters<
        import('../shared/skill-extraction.js').SkillExtractionActions['getSkillSource']
      >[0],
    ) {
      if (!options.skillExtraction) throw new Error('技能提炼服务不可用。');
      return options.skillExtraction.getSkillSource(input);
    },
    async startSkillExtraction(
      input: Parameters<
        import('../shared/skill-extraction.js').SkillExtractionActions['startSkillExtraction']
      >[0],
    ) {
      if (!options.skillExtraction) throw new Error('技能提炼服务不可用。');
      return options.skillExtraction.startSkillExtraction(input);
    },
    async getSkillExtraction(input: { threadId: string }) {
      return options.skillExtraction?.getSkillExtraction(input) ?? null;
    },
    async setSkillExtractionScope(
      input: Parameters<
        import('../shared/skill-extraction.js').SkillExtractionActions['setSkillExtractionScope']
      >[0],
    ) {
      if (!options.skillExtraction) throw new Error('技能提炼服务不可用。');
      return options.skillExtraction.setSkillExtractionScope(input);
    },
    async saveSkillExtraction(
      input: Parameters<
        import('../shared/skill-extraction.js').SkillExtractionActions['saveSkillExtraction']
      >[0],
    ) {
      if (!options.skillExtraction) throw new Error('技能提炼服务不可用。');
      try {
        return await options.skillExtraction.saveSkillExtraction(input);
      } finally {
        composerSkills.clear();
      }
    },
    async refreshSkillSource(input: { threadId: string }) {
      if (!options.skillExtraction) throw new Error('技能提炼服务不可用。');
      return options.skillExtraction.refreshSkillSource(input);
    },
    async getPendingSend(): Promise<SendInput | undefined> {
      return followUp.pending<SendInput>();
    },
    async acknowledgeSend(input: { readonly submissionId: string }): Promise<void> {
      followUp.acknowledge(input.submissionId);
    },
    async verifyImageConnection(input?: VerifyImageConnectionInput) {
      if (!options.imageGeneration) throw new Error('图片服务不可用。');
      return options.imageGeneration.verify(input?.modelId);
    },
    async getImageSettings() {
      if (!options.imageGeneration) throw new Error('图片服务不可用。');
      return options.imageGeneration.view();
    },
    async saveImageSettings(input: SaveImageSettingsInput) {
      if (!options.imageGeneration) throw new Error('图片服务不可用。');
      return options.imageGeneration.save(input);
    },
    async upsertImageModel(input: UpsertImageModelInput) {
      if (!options.imageGeneration) throw new Error('图片服务不可用。');
      return options.imageGeneration.upsertModel(input);
    },
    async deleteImageModel(input: { id: string }) {
      if (!options.imageGeneration) throw new Error('图片服务不可用。');
      return options.imageGeneration.deleteModel(input.id);
    },
    async getImageOperations(input: { threadId: string }) {
      return options.imageGeneration?.list(input.threadId) ?? [];
    },
    async recoverImageFiles() {
      options.imageGeneration?.recover();
    },
    async acknowledgeImageOutcome(input: { threadId: string; operationId: string }) {
      options.imageGeneration?.acknowledge(input.threadId, input.operationId);
    },
    async revokeImageAuthorization(input: { threadId: string }) {
      if (!options.imageGeneration) throw new Error('图片服务不可用。');
      options.imageGeneration.revoke(input.threadId);
    },
    async verifyVideoConnection(input?: VerifyVideoConnectionInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      return options.videoGeneration.verify(input?.modelId);
    },
    async getVideoSettings() {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      return options.videoGeneration.view();
    },
    async saveVideoSettings(input: SaveVideoSettingsInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      return options.videoGeneration.save(input);
    },
    async upsertVideoModel(input: UpsertVideoModelInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      return options.videoGeneration.upsertModel(input);
    },
    async deleteVideoModel(input: { id: string }) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      return options.videoGeneration.deleteModel(input.id);
    },
    async getVideoBrandVi(input?: { workspacePath?: string }): Promise<VideoBrandViView> {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      const fallback = options.environments?.workingDirectory().path ?? null;
      const cwd = input?.workspacePath?.trim() || fallback;
      return options.videoGeneration.readBrandVi(cwd);
    },
    async saveVideoBrandVi(input: SaveVideoBrandViInput): Promise<VideoBrandViView> {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      const fallback = options.environments?.workingDirectory().path ?? null;
      const cwd = input.workspacePath?.trim() || fallback;
      if (!cwd) throw new Error('请先选择项目工作目录，再保存企业品牌 VI 配置。');
      return options.videoGeneration.saveBrandVi(cwd, input);
    },
    async listVideoStudioProjects() {
      if (!options.videoGeneration) return [];
      return options.videoGeneration.listStudioProjects();
    },
    async saveVideoStudioProject(input: SaveVideoStudioProjectInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      const fallback = options.environments?.workingDirectory().path ?? null;
      return options.videoGeneration.saveStudioProject(input, fallback);
    },
    async deleteVideoStudioProject(input: { id: string }) {
      options.videoGeneration?.deleteStudioProject(input.id);
    },
    async importVideoStudioAsset(input: ImportVideoStudioAssetInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      const fallback = options.environments?.workingDirectory().path ?? null;
      const cwd = input.workspacePath?.trim() || fallback;
      if (!cwd) throw new Error('请先选择项目工作目录，再导入图片或音频素材。');
      return options.videoGeneration.importStudioAsset(cwd, input);
    },
    async studioGenerateShot(input: StudioGenerateShotInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      const fallback = options.environments?.workingDirectory().path ?? null;
      const cwd = input.workspacePath?.trim() || fallback;
      if (!cwd) throw new Error('请先选择项目工作目录，再生成视频镜头。');
      return options.videoGeneration.studioGenerateShot(cwd, input);
    },
    async studioSynthesizeVoiceover(input: StudioSynthesizeVoiceoverInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      const fallback = options.environments?.workingDirectory().path ?? null;
      const cwd = input.workspacePath?.trim() || fallback;
      if (!cwd) throw new Error('请先选择项目工作目录，再生成商业旁白。');
      return options.videoGeneration.studioSynthesizeVoiceover(cwd, input);
    },
    async studioComposeLocal(input: StudioComposeLocalInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      const fallback = options.environments?.workingDirectory().path ?? null;
      const cwd = input.workspacePath?.trim() || fallback;
      if (!cwd) throw new Error('请先选择项目工作目录，再执行本机合成。');
      return options.videoGeneration.studioComposeLocal(cwd, input);
    },
    async studioOptimizeScript(input: StudioOptimizeScriptInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      return options.videoGeneration.studioOptimizeScript(input);
    },
    async studioPlanScript(input: StudioPlanScriptInput) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      const fallback = options.environments?.workingDirectory().path ?? null;
      const cwd = input.workspacePath?.trim() || fallback;
      return options.videoGeneration.studioPlanScript(cwd, input);
    },
    async getVideoOperations(input: { threadId: string }) {
      return options.videoGeneration?.list(input.threadId) ?? [];
    },
    async recoverVideoOperations() {
      await options.videoGeneration?.recover();
    },
    async acknowledgeVideoOutcome(input: { operationId: string }) {
      options.videoGeneration?.acknowledge(input.operationId);
    },
    async revokeVideoAuthorization(input: { threadId: string }) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      options.videoGeneration.revoke(input.threadId);
    },
    async cancelVideoOperation(input: { threadId: string; operationId: string }) {
      if (!options.videoGeneration) throw new Error('视频服务不可用。');
      await options.videoGeneration.cancel(input.threadId, input.operationId);
    },
    /** 03 §1：没有 threadId 就是首页的第一条 —— 此时才 `thread/start`，所以首页不产生空任务 */
    async getNextActions(input: { threadId: string }) {
      if (!options.nextActions) return [];
      try {
        return await options.nextActions.list(input.threadId);
      } catch (error) {
        // 未能核实目标或队列时不展示候选。主动采纳仍须独立核实并报告错误。
        options.logger?.warn('desktop.next_actions.read_failed', {
          threadId: input.threadId,
          ...errorFields(error),
        });
        return [];
      }
    },
    async actOnNextAction(input: {
      threadId: string;
      id: string;
      action: 'accepted' | 'dismissed';
    }) {
      if (!['accepted', 'dismissed'].includes(input.action) || !options.nextActions)
        throw new Error('建议操作无效。');
      return options.nextActions.act(input.threadId, input.id, input.action);
    },
    async getCommunicationTargets(input: { threadId: string; includeOtherProjects?: boolean }) {
      if (!options.communication) throw new Error('会话通信不可用。');
      return options.communication.targets(input.threadId, input.includeOtherProjects === true);
    },
    async getCommunicationRecords(input: { threadId: string }): Promise<CommunicationRecordView[]> {
      if (!options.communication) throw new Error('会话通信不可用。');
      return options.communication.list(input.threadId).map((r) => ({
        id: r.id,
        sourceThreadId: r.source_thread_id,
        targetThreadId: r.target_thread_id,
        text: r.text,
        status: r.status,
        reply: r.reply_text,
        error: r.error,
        createdAt: r.created_at,
      }));
    },
    async sendCommunication(input: CommunicationSendInput) {
      const reason = options.policyPorts?.readOnlyReason();
      if (reason) throw new Error(reason);
      if (!options.communication) throw new Error('会话通信不可用。');
      const message = options.communication.send(input);
      return { requestId: message.id };
    },
    async cancelCommunication(input: { threadId: string; requestId: string }) {
      if (!options.communication) throw new Error('会话通信不可用。');
      options.communication.cancel(input.threadId, input.requestId);
    },
    async checkCommunication(input: { threadId: string; requestId: string }) {
      if (!options.communication) throw new Error('会话通信不可用。');
      await options.communication.check(input.threadId, input.requestId);
    },
    async send(input: SendInput): Promise<SendResult> {
      if (input.threadId) await options.businessHistory?.refresh();
      if (isImportCommand(input.text))
        throw new Error('请通过 /import 打开本地记忆导入，不要发送给模型。');
      if (isMemoriesCommand(input.text))
        throw new Error('请通过 /memories 打开本地记忆设置，不要发送给模型。');
      if (input.threadId && input.useMemories !== undefined)
        throw new Error('读取记忆只能在新任务发送前选择；已有任务的记忆无法撤回。');
      if ((input.agentId || input.expertId) && input.threadId)
        throw new Error('已有任务不能更换角色，请新建任务。');
      if (input.agentId && input.expertId) throw new Error('新任务只能选择一个角色。');
      const selectedAgent = input.agentId ? agentWorkspace.get(input.agentId) : undefined;
      if (selectedAgent && selectedAgent.kind !== 'single')
        throw new Error('团队请从运行监控启动。');
      const id = input.draftId;
      if (id && sendingDrafts.has(id)) return sendingDrafts.get(id)!;
      const operation = (async () => {
        const locked = options.policyPorts?.readOnlyReason();
        if (locked) throw new Error(locked);
        const command = parseGoalCommand(input.text);
        if (command && command.action !== 'create')
          throw new Error('请使用目标控制入口查看、暂停、恢复或清除目标。');
        const goalObjective = command?.action === 'create' ? command.objective : undefined;
        const compact = /^\/compact(?:\s+([\s\S]*))?$/u.exec(input.text.trim());
        if (compact) {
          if (!input.threadId) throw new Error('请先打开要压缩的任务。');
          if (collaborationRoot(input.threadId).isSubagent)
            throw new Error('请返回根任务后再压缩对话。');
          if (!compact[1] && input.references?.length)
            throw new Error('只压缩对话时不能附带文件或引用。请在 /compact 后写上后续要求。');
        }
        const text = compact ? (compact[1] ?? '') : (goalObjective ?? input.text.trim());
        // 全局偏好只为新任务/新目标提供默认值，已有任务追问沿用其权威预算。
        const defaultBudget =
          input.threadId === undefined || goalObjective
            ? options.preferencePorts?.read().taskTokenBudget
            : undefined;
        if (goalObjective && (input.references?.length ?? 0) > 0)
          throw new Error('创建目标前请先单独发送附件和引用。');
        const prepareGoal = async (threadId: string) => {
          if (collaborationRoot(threadId).isSubagent)
            throw new Error('子任务不能设置目标，请返回根任务。');
          const goal = await adapter.getGoal(threadId);
          if (goal && goal.status !== 'complete' && !input.replaceGoal)
            throw new Error('当前任务已有未完成目标，请确认替换后重试。');
          if (goal) await adapter.clearGoal(threadId);
          await adapter.setGoal(threadId, {
            objective: goalObjective!,
            status: 'paused',
            tokenBudget: defaultBudget ?? null,
          });
        };
        const prepareDraftGoal = async (threadId: string): Promise<boolean> => {
          if (goalObjective) {
            await prepareGoal(threadId);
            return true;
          }
          const goal = await adapter.getGoal(threadId);
          // 首轮未发成功的草稿已经有预算时不覆盖；已耗尽/完成的目标也不可重新激活。
          if (goal) return goal.status === 'paused';
          if (!defaultBudget) return false;
          await adapter.setGoal(threadId, {
            objective: text || '完成当前任务并验证交付',
            status: 'paused',
            tokenBudget: defaultBudget,
          });
          return true;
        };
        const validReferences = (input.references ?? []).filter((reference) =>
          reference.type === 'text'
            ? reference.text.trim() !== ''
            : reference.path.trim() !== '' &&
              reference.name.trim() !== '' &&
              ['mention', 'skill', 'localImage'].includes(reference.type),
        );
        if (!compact && text === '' && validReferences.length === 0) throw new Error('空需求');
        const editCount = validReferences.filter(
          (ref) => ref.type === 'localImage' && ref.purpose === 'imageEdit',
        ).length;
        if (editCount) {
          if (!options.imageGeneration) throw new Error('图片编辑引用不可用。');
          if (input.threadId && collaborationRoot(input.threadId).isSubagent)
            throw new Error('请在主任务中编辑图片。');
          options.imageGeneration.checkEditCount(editCount);
        }

        if (!input.threadId && input.workspaceId) await checkedProjectRoot(input.workspaceId);
        const draftId = input.draftId ?? randomUUID();
        const environment = input.threadId
          ? undefined
          : await options.environments?.prepare(draftId, input.workspaceId);
        const cwd = input.threadId
          ? await taskEnvironmentRoot(input.threadId)
          : (environment?.cwd ??
            (input.workspaceId ? await checkedProjectRoot(input.workspaceId) : undefined));
        if (
          input.threadId &&
          input.workspaceId &&
          (await checkedProjectRoot(input.workspaceId)) !== cwd
        ) {
          throw new Error('任务工作目录已固定，换项目请新建任务。');
        }
        let agentInstructions = selectedAgent ? agentRoleInstructions(selectedAgent) : undefined;
        if (input.expertId && !environment?.threadId) {
          if (options.hubPorts) await enforceOrganizationPolicy(options.hubPorts);
          const expert = options.catalogPorts
            ? readExperts(options.catalogPorts).find((candidate) => candidate.id === input.expertId)
            : undefined;
          if (!expert) throw new Error('这位专家已不可用，请重新选择。');
          agentInstructions = agentRoleInstructions({
            ...expert,
            instructions: expert.instructions ?? '',
            skills: [],
            connectors: [],
          });
        }

        const remapped = environment
          ? await options.environments!.references(draftId, environment.cwd, validReferences)
          : validReferences;
        let imageIndex = 0;
        const references: UserInput[] = remapped.map((reference): UserInput => {
          if (reference.type === 'localImage' && reference.purpose === 'imageEdit') {
            if (!cwd || !options.imageGeneration) throw new Error('图片编辑引用不可用。');
            const name = reference.name.replace(/[\r\n]/g, ' ');
            const ref = options.imageGeneration.register(
              cwd,
              reference.path,
              input.threadId ?? environment?.threadId,
              name,
            );
            const label = `图 ${++imageIndex}（共 ${editCount} 张）${JSON.stringify(name)}；imageRef: ${ref}`;
            if (editCount === 1)
              return {
                type: 'text',
                text: `用户选择用于 AI 编辑的${label}。只能交给 image_generation.image_edit。图片字节不发送给对话模型。`,
              };
            // Describe the whole set once, after the last numbered reference.
            return {
              type: 'text',
              text:
                `\n本轮编辑${label}\n` +
                (imageIndex === editCount
                  ? '以上为本轮编辑引用，仅供 image_generation.image_edit，未发送图片字节。' +
                    '用户明确要求融合且信息齐全时，直接调用一次，按图号把指定引用放入 imageRefs。本机负责上传及费用确认。' +
                    '用一小段 prompt 保留原指令的图号、位置、尺寸和限制，无需逐项扩写或先复述。' +
                    '若要求统一画风，明确按目标媒介重新绘制主体，保留辨识特征而非原图边缘和材质，统一光影，避免贴图感。' +
                    '例如水彩用透明叠色、湿边晕染与透纸颗粒取代硬描边和平涂。完成后简短交付，勿臆测画面。'
                  : ''),
            };
          }
          return reference.type === 'localImage'
            ? { type: 'localImage', path: reference.path }
            : reference;
        });
        let content: UserInput[] = [
          ...(text ? [{ type: 'text' as const, text }] : []),
          ...references,
        ];
        if (input.submissionId && input.draftId)
          followUp.savePending(input.submissionId, input.draftId, input.threadId, input);
        if (environment) {
          if (environment.threadId) {
            if (
              input.useMemories !== undefined &&
              adapter.taskMemoryUse(environment.threadId) !== input.useMemories
            )
              throw new Error('这个草稿已经创建任务，不能改变读取记忆的选择；请新建任务。');
            if (!environment.sent) {
              const activateGoal = await prepareDraftGoal(environment.threadId);
              options.bindBillingApp?.(environment.threadId, input.industrialApp);
              const sent = await adapter.sendMessage({
                ...(input.submissionId ? { submissionId: input.submissionId } : {}),
                desktopInteractive: true,
                ...(options.managedConversationAudit ? { auditText: input.text } : {}),
                threadId: environment.threadId,
                input: content,
                overrides: {
                  ...(input.modelId ? { model: input.modelId } : {}),
                  ...(input.modeId ? { modeId: input.modeId } : {}),
                  cwd: environment.cwd,
                },
              });
              if (sent.unconfirmed)
                return {
                  threadId: environment.threadId,
                  unconfirmed: true,
                  degradations: sent.degradations,
                };
              if (activateGoal) await adapter.setGoal(environment.threadId, { status: 'active' });
              options.environments!.markSent(environment.threadId);
            }
            return { threadId: environment.threadId };
          }
        }

        // 用户手选的模型 / 审批档是优先级最高的一档（03 §2.4：场景默认 → 档 → 用户显式选择）
        const overrides =
          input.modelId !== undefined ||
          input.modeId !== undefined ||
          cwd ||
          defaultBudget ||
          agentInstructions
            ? {
                ...(agentInstructions ? { agentInstructions } : {}),
                ...(input.modelId !== undefined ? { model: input.modelId } : {}),
                ...(input.modeId !== undefined ? { modeId: input.modeId } : {}),
                ...(cwd ? { cwd } : {}),
                ...(input.threadId === undefined && defaultBudget
                  ? { budgetLimit: defaultBudget }
                  : {}),
              }
            : undefined;

        if (input.threadId !== undefined) {
          if (goalObjective) await prepareGoal(input.threadId);
          const route = collaborationRoot(input.threadId);
          const targetThreadId = route.rootThreadId;
          if (route.isSubagent) {
            content = [
              {
                type: 'text',
                text:
                  `用户正在只读查看子代理 ${input.threadId}，并向它追加要求。` +
                  '请先用 list_agents 判断该子代理状态：运行中用 send_message，空闲或已完成用 followup_task；' +
                  '等待结果后在本根任务中汇总。\n\n' +
                  (text || '后续要求包含在随本消息附带的结构化引用中。'),
              },
              ...references,
            ];
          }
          /*
           * 已有任务里换模型或审批档：**先落任务级设置，再发这一回合**。
           *
           * 两件事都要做。只发不存的话，下一回合 `sendMessage` 会从投影表读回旧的
           * `row.model` / `row.mode_id`，用户切了只在这一轮生效、下一轮又悄悄换回去；
           * 只存不发的话，这一轮还是旧值 —— 而用户刚刚就是为了这一轮才切的。
           * （04 §4：任务级设置下一次 `turn/start` 生效，**不追溯已发生的回合**。）
           */
          if (input.modelId !== undefined || input.modeId !== undefined) {
            adapter.setTaskSettings(targetThreadId, {
              ...(input.modelId !== undefined ? { model: input.modelId } : {}),
              ...(input.modeId !== undefined ? { modeId: input.modeId } : {}),
            });
          }
          options.bindBillingApp?.(targetThreadId, input.industrialApp);
          const sent = await adapter.sendMessage({
            desktopInteractive: true,
            ...(options.managedConversationAudit ? { auditText: input.text } : {}),
            ...(input.submissionId ? { submissionId: input.submissionId } : {}),
            threadId: targetThreadId,
            ...(compact ? { compactFirst: true } : {}),
            input: content,
            ...(overrides ? { overrides } : {}),
            ...(input.steer ? { steer: true } : {}),
          });
          if (goalObjective) await adapter.setGoal(targetThreadId, { status: 'active' });
          return {
            threadId: targetThreadId,
            ...(sent.unconfirmed ? { unconfirmed: true } : {}),
            ...(sent.queued ? { queued: true } : {}),
            ...(sent.steered ? { steered: true } : {}),
            ...(sent.degradations?.length ? { degradations: sent.degradations } : {}),
          };
        }
        const created = await adapter.createTask({
          ...(input.submissionId ? { submissionId: input.submissionId } : {}),
          desktopInteractive: true,
          ...(options.managedConversationAudit ? { auditText: input.text } : {}),
          input: content,
          ...(input.useMemories !== undefined ? { useMemories: input.useMemories } : {}),
          ...(goalObjective ? { goalObjective } : {}),
          ...(environment || options.bindBillingApp
            ? {
                onCreated: (threadId: string) => {
                  options.bindBillingApp?.(threadId, input.industrialApp);
                  if (environment) options.environments!.bind(threadId, environment);
                  if (input.submissionId) followUp.bindPending(input.submissionId, threadId);
                },
              }
            : {}),
          ...(input.scenarioId !== undefined ? { scenarioId: input.scenarioId } : {}),
          ...(overrides ? { overrides } : {}),
        });
        if (environment) options.environments!.markSent(created.threadId);
        // 新任务同样要落库：否则这个任务的第二条消息就回落到场景默认
        if (input.modelId !== undefined || input.modeId !== undefined) {
          adapter.setTaskSettings(created.threadId, {
            ...(input.modelId !== undefined ? { model: input.modelId } : {}),
            ...(input.modeId !== undefined ? { modeId: input.modeId } : {}),
          });
        }
        return { threadId: created.threadId };
      })();
      if (id) sendingDrafts.set(id, operation);
      try {
        return await operation;
      } finally {
        if (id) sendingDrafts.delete(id);
      }
    },

    async setTaskMode(input: SetTaskModeInput): Promise<void> {
      if (!isModeId(input.modeId)) throw new Error('未知的审批档。');
      if (!input.threadId.trim()) throw new Error('缺少任务 id。');

      if (input.modeId === 'full-access') {
        const platform =
          options.platform ??
          (process.platform === 'darwin' ||
          process.platform === 'win32' ||
          process.platform === 'linux'
            ? process.platform
            : 'linux');
        const capability = describeCapability(platform);
        if (!capability.fullAccessAllowed) {
          throw new Error(capability.fullAccessDisabledReason ?? '这台设备不能开启完全访问。');
        }
        const disabled = options.policyPorts?.status().disabledProfiles ?? [];
        if (disabled.includes('evowork-full') || disabled.includes(':danger-full-access')) {
          throw new Error('管理员策略已停用完全访问。');
        }
      }

      // 先落设置，再处理挂起审批：askApproval 在两者之间到达时也会看到 full-access。
      adapter.setTaskSettings(input.threadId, { modeId: input.modeId });
      if (input.modeId !== 'full-access') return;
      for (const approval of options.pendingApprovals?.() ?? []) {
        if (approval.threadId !== input.threadId) continue;
        const reply = fullAccessApprovalReply(approval);
        if (reply) options.resolveApproval?.(approval.id, reply);
      }
    },

    /**
     * 模型下拉的数据（03 §4.5「启动时 + 手动刷新」）。
     *
     * 单独一个动作、不并进 `getStartup`：见 `main/model-catalog.ts` 的头注释 ——
     * 本机服务起不来与网关连不上是两种后果完全不同的失败，合成一个调用会让
     * 网关的一次超时把整个首页拖成白屏。
     */
    async listModels(): Promise<ModelCatalogResult> {
      if (!options.readModelCatalog) {
        return { models: [], unavailable: '这个版本没有配置模型网关地址，无法列出可用模型。' };
      }
      return options.readModelCatalog();
    },

    async applyModelAccess(input: ApplyModelAccessInput): Promise<ModelCatalogResult> {
      if (!options.applyModelAccess) {
        return {
          models: [],
          reason: 'no-keys',
          unavailable:
            '这个版本还不能在界面里保存模型密钥，请把密钥写进 ~/.evowork/gateway.env 后重启。',
        };
      }
      return options.applyModelAccess(input);
    },

    /* ── 设置页（11 §4.4）。**每个动作都返回一份新视图** —— 见 ModelAccessMutationResult ── */

    async getModelAccess(): Promise<ModelAccessMutationResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.read()
        : unavailableModelAccess('这个版本没有设置页的数据源。');
    },

    async saveProviderKey(input: SaveProviderKeyInput): Promise<ModelAccessMutationResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.saveProviderKey(input)
        : unavailableModelAccess('这个版本还不能在界面里保存模型密钥。');
    },

    async clearProviderKey(input: {
      readonly providerId: string;
    }): Promise<ModelAccessMutationResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.clearProviderKey(input.providerId)
        : unavailableModelAccess('这个版本还不能在界面里清除模型密钥。');
    },

    async addCustomModel(input: CustomModelInput): Promise<ModelAccessMutationResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.addCustomModel(input)
        : unavailableModelAccess('这个版本还不能添加自定义模型。');
    },

    async addCustomModels(input: {
      readonly models: readonly CustomModelInput[];
    }): Promise<ModelAccessMutationResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.addCustomModels(input.models)
        : unavailableModelAccess('这个版本还不能批量添加自定义模型。');
    },

    async updateCustomModel(input: CustomModelUpdateInput): Promise<ModelAccessMutationResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.updateCustomModel(input)
        : unavailableModelAccess('这个版本还不能修改自定义模型。');
    },

    async removeCustomModel(input: { readonly id: string }): Promise<ModelAccessMutationResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.removeCustomModel(input.id)
        : unavailableModelAccess('这个版本还不能删除自定义模型。');
    },

    /**
     * 保存之前的「测试连接」。
     *
     * 与 `probeModel` 分开而不是加一个可选参数：那一个检查的是**已经保存**的模型，
     * 这一个检查的是用户此刻填在弹窗里的东西 —— 失败时要说的话也不一样
     * （"网关拒绝了令牌"与"上游拒绝了你这把密钥"是两件事）。
     */
    async testCustomModel(input: CustomModelTestInput): Promise<ModelProbeResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.testCustomModel(input)
        : { ok: false, message: '这个版本不能测试连接。' };
    },

    /** 设置页那一行「models.toml」的链接。没接打开能力时要说出来，不能点了没反应。 */
    async openModelsFolder(): Promise<void> {
      if (!options.modelAccessPorts) throw new Error('这个版本不能打开模型配置目录。');
      await options.modelAccessPorts.openModelsFolder();
    },

    async openProviderDocs(input: { readonly provider: string }): Promise<AccountActionResult> {
      return (
        options.modelAccessPorts?.openProviderDocs(input.provider) ?? {
          ok: false,
          refused: '这个版本不能打开外部文档。',
        }
      );
    },

    /** 用户对"钥匙串不可用"的选择（11 §4.3）。**只有他自己能做这个决定** */
    async setSecretFallback(input: {
      readonly accept: boolean;
    }): Promise<ModelAccessMutationResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.setPlaintextFallback(input.accept)
        : unavailableModelAccess('这个版本没有密钥库设置。');
    },

    async probeModel(input: { readonly modelId: string }): Promise<ModelProbeResult> {
      return options.modelAccessPorts
        ? options.modelAccessPorts.probe(input.modelId)
        : { ok: false, message: '这个版本不能做连通性检查。' };
    },

    async getWorkingDirectory() {
      if (!options.environments) throw new Error('此版本不支持修改工作目录。');
      return options.environments.workingDirectory();
    },

    async setWorkingDirectory(input: { readonly reset?: boolean }) {
      if (!options.environments) throw new Error('此版本不支持修改工作目录。');
      if (input.reset === true) return options.environments.setWorkingDirectory(null);
      const pick = options.projectPorts?.pickDirectory ?? options.pickDirectory;
      if (!pick) throw new Error('此版本不能选择工作目录。');
      const selected = await pick();
      return selected === undefined
        ? options.environments.workingDirectory()
        : options.environments.setWorkingDirectory(selected);
    },

    getPreferences(): Promise<PreferencesView> {
      return Promise.resolve(
        options.preferencePorts?.read() ?? { concurrencyComputed: 1, concurrencyLimit: 1 },
      );
    },

    setPreferences(input: PreferencesInput): Promise<PreferencesView> {
      return Promise.resolve(
        options.preferencePorts?.write(input) ?? { concurrencyComputed: 1, concurrencyLimit: 1 },
      );
    },

    getMemoryImportStatus(): Promise<MemoryImportStatusView> {
      return adapter.getMemoryImportStatus();
    },
    async getWorkBuddyImportStatus(): Promise<
      import('../shared/ipc.js').WorkBuddyImportStatusView
    > {
      const status = await adapter.getMemoryTextImportStatus();
      const catalog = await options.readModelCatalog?.();
      return {
        ...status,
        supported: status.supported && !!options.environments,
        models: (catalog?.models ?? [])
          .filter((m) => !m.denied)
          .map((m) => ({ id: m.id, label: `${m.label} · ${m.credentialSource}` })),
        projects: options.projectPorts
          ? cards(options.projectPorts)
              .filter((p) => !p.rootMissing)
              .map((p) => ({ id: p.id, name: p.name }))
          : [],
      };
    },
    async importWorkBuddyText(
      input: import('../shared/ipc.js').WorkBuddyImportInput,
    ): Promise<import('../shared/ipc.js').WorkBuddyImportResult> {
      if (!input || typeof input.text !== 'string' || Buffer.byteLength(input.text, 'utf8') > 65536)
        throw new Error('请输入最多 64 KiB 的记忆文本。');
      const catalog = await options.readModelCatalog?.();
      if (!catalog?.models.some((m) => m.id === input.model && !m.denied))
        throw new Error('选择的模型当前不可用，请刷新后重试。');
      if (input.projectId && !projects.get(input.projectId))
        throw new Error('来源范围对应的项目已不存在。');
      if (!options.environments) throw new Error('此版本不支持文本记忆导入。');
      const draftId = `workbuddy-import-${randomUUID()}`;
      const environment = await options.environments.prepare(draftId, input.projectId);
      try {
        return await adapter.importMemoryText(
          {
            text: input.text,
            model: input.model,
            ...(input.projectId ? { projectId: input.projectId } : {}),
          },
          {
            cwd: environment.cwd,
            scope: input.projectId
              ? `project:${input.projectId} cwd=${environment.cwd}`
              : 'personal',
          },
        );
      } finally {
        // 结果已经落库。Windows 上内核还把这份草稿目录当作 cwd 时，rmdir 会 EBUSY；
        // 清不掉不能把已保存或未确认的结果改写成导入失败。
        await options.environments.discard(draftId).catch((error: unknown) => {
          options.logger?.warn('desktop.workbuddy.draft_cleanup_failed', {
            errorClass: error instanceof Error ? error.name : 'UnknownError',
          });
        });
      }
    },
    setMemoryImportSync(input: { readonly enabled: boolean }): Promise<MemoryImportSyncView> {
      return adapter.setMemoryImportSync(input?.enabled);
    },
    detectMemoryImport(): Promise<MemoryImportDetectionView> {
      return adapter.detectMemoryImport();
    },
    getMemoryImportHistory(): Promise<readonly MemoryImportHistoryView[]> {
      return adapter.getMemoryImportHistory();
    },
    async importMemories(input: MemoryImportInput): Promise<MemoryImportResult> {
      try {
        return await adapter.importMemories(input);
      } catch (error) {
        if (error instanceof MemoryImportRefusal) return { refused: error.message };
        throw error;
      }
    },
    async enableMemoryReading(): Promise<MemorySettingsView> {
      return adapter.enableMemoryReading();
    },

    getMemorySettings(): Promise<MemorySettingsView> {
      return adapter.getMemorySettings();
    },

    async setMemorySettings(input: MemorySettingsInput): Promise<MemoryMutationResult> {
      try {
        const chosen = [input.extractModel, input.consolidationModel].filter(
          (model): model is string => typeof model === 'string',
        );
        if (chosen.length) {
          const catalog = await options.readModelCatalog?.();
          if (
            !catalog ||
            chosen.some((id) => !catalog.models.some((model) => model.id === id && !model.denied))
          )
            return {
              ok: false,
              refused: '选择的记忆模型当前不可用，请刷新模型目录后重试。',
              view: await adapter.getMemorySettings(),
            };
        }
        const view = await adapter.updateMemorySettings(input);
        return { ok: true, view };
      } catch (error: unknown) {
        options.logger?.warn('desktop.memories.settings_failed', {
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        });
        const view = await adapter.getMemorySettings();
        return { ok: false, refused: '没能保存记忆设置，稍后再试。', view };
      }
    },

    async setTaskMemoryMode(input: SetTaskMemoryModeInput): Promise<{ readonly ok: boolean }> {
      if (!input.threadId.trim()) return { ok: false };
      return { ok: await adapter.setThreadMemoryMode(input.threadId, input.enabled) };
    },

    async resetMemories(): Promise<MemoryMutationResult> {
      try {
        const reset = await adapter.resetMemories();
        const view = await adapter.getMemorySettings();
        return reset
          ? { ok: true, view }
          : { ok: false, refused: '当前内核不支持清空本地记忆。', view };
      } catch (error: unknown) {
        options.logger?.warn('desktop.memories.reset_failed', {
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        });
        const view = await adapter.getMemorySettings();
        return { ok: false, refused: '本地记忆没有清空，稍后再试。', view };
      }
    },

    startLogin(input?: { readonly signup?: boolean }): Promise<AccountActionResult> {
      return (
        options.accountPorts?.startLogin(input) ??
        Promise.resolve({ ok: false, refused: '这个版本还不能登录账号。' })
      );
    },

    logout(): Promise<AccountActionResult> {
      return (
        options.accountPorts?.logout() ??
        Promise.resolve({ ok: false, refused: '这个版本还不能退出登录。' })
      );
    },

    listDevices(): Promise<readonly DeviceView[]> {
      return options.accountPorts?.listDevices() ?? Promise.resolve([]);
    },

    async revokeDevice(input: { readonly deviceId: string }): Promise<AccountActionResult> {
      return (
        options.accountPorts?.revokeDevice(input.deviceId) ?? {
          ok: false,
          refused: '这个版本还不能吊销设备。',
        }
      );
    },

    async openAccountWeb(input: { readonly path: string }): Promise<AccountActionResult> {
      return (
        options.accountPorts?.openWeb(input.path) ?? {
          ok: false,
          refused: '这个版本没有账号页。',
        }
      );
    },

    async getComputerUseStatus() {
      return (
        (await options.computerUse?.refresh()) ?? {
          enabled: false,
          state: 'unsupported' as const,
          message: '此版本不支持电脑操控。',
          grants: [],
        }
      );
    },
    async setComputerUseEnabled(input: { enabled: boolean }) {
      if (typeof input.enabled !== 'boolean') throw new Error('无效的启用参数');
      return options.computerUse
        ? options.computerUse.setEnabled(input.enabled)
        : this.getComputerUseStatus();
    },
    async stopComputerUse() {
      options.computerUse?.stop('user');
      return this.getComputerUseStatus();
    },
    async revokeComputerUseAccess(input: { appId?: string }) {
      return options.computerUse?.revoke(input.appId) ?? this.getComputerUseStatus();
    },
    async openComputerUseSettings(input?: { permission: 'accessibility' | 'screenRecording' }) {
      if (input && !['accessibility', 'screenRecording'].includes(input.permission))
        throw new Error('无效的系统权限页面');
      if (!options.openComputerUseSettings) throw new Error('当前版本不能打开权限设置。');
      await options.openComputerUseSettings(input?.permission);
    },
    async interrupt(threadId: string): Promise<void> {
      options.imageGeneration?.stop(threadId);
      options.videoGeneration?.stop(threadId);
      options.computerUse?.endTurn(threadId);
      await adapter.interrupt(threadId);
    },

    async decideApproval(input: ApprovalDecisionInput): Promise<void> {
      options.resolveApproval?.(input.id, {
        decision: input.decision as ApprovalDecision,
        ...(input.answer !== undefined ? { answer: input.answer } : {}),
        ...(input.optionId !== undefined ? { optionId: input.optionId } : {}),
        ...(input.answers !== undefined ? { answers: input.answers } : {}),
      });
      return Promise.resolve();
    },

    async revertTask(input: {
      readonly threadId: string;
      readonly beforeTurnId: string;
    }): Promise<void> {
      if (!input.threadId.trim() || !input.beforeTurnId.trim()) throw new Error('缺少要回滚的回合');
      await adapter.revertTask(input.threadId, input.beforeTurnId);
    },

    /** 行操作（04 §3.3）。任务的权威真源在内核，不能只改本地投影。 */
    async rowAction(input: RowActionInput): Promise<void> {
      if (input.action === 'archive') {
        await adapter.archiveTask(input.threadId);
        return;
      }
      if (input.action === 'delete') {
        options.computerUse?.endThread(input.threadId);
        await adapter.deleteTask(input.threadId);
        await options.environments?.remove(input.threadId);
        return;
      }
      options.logger?.info('desktop.row_action.unimplemented', { reason: input.action });
      return Promise.resolve();
    },

    /** 04 §3.4 第②步：只对可见页做权威字段校正（**有界**，不然筛出 800 条就是 800 个请求） */
    async refreshVisible(ids: readonly string[]): Promise<void> {
      if (ids.length === 0) return;
      await adapter.refreshAuthoritative(ids);
    },

    /**
     * 打开任务并拉历史（04 §9）。
     *
     * 权威列表来自 `adapter.openTask`（内部 `thread/items/list`）。失败时回落快显
     * 缓存并带上原因 —— 空对话假装"还没有消息"比这更糟。
     */
    async openTask(input: OpenTaskInput): Promise<OpenTaskResult> {
      const threadId = input.threadId?.trim();
      if (!threadId) throw new Error('没有任务 id');
      const access = options.businessHistory;
      await access?.refresh();
      const filter = (items: readonly RenderItemView[]) =>
        access ? access.filter(threadId, items) : items;
      const { cached, items, latestTurn, turns } = await adapter.openTask(threadId);
      const turn = await latestTurn;
      const historyTurns = await (turns ?? Promise.resolve(turn ? [turn] : []));
      const turnFields = turn
        ? {
            latestTurnId: turn.id,
            ...(turn.status === 'failed' && turn.error
              ? {
                  turnFailure: userFacingFailure(turn.error),
                }
              : {}),
          }
        : {};
      const storedUsageRow = store.threads.get(threadId);
      const tokenUsage =
        storedUsageRow &&
        Math.max(0, storedUsageRow.token_input ?? 0) +
          Math.max(0, storedUsageRow.token_output ?? 0) >
          0
          ? {
              inputTokens: Math.max(0, storedUsageRow.token_input ?? 0),
              cachedInputTokens: Math.max(0, storedUsageRow.token_cached ?? 0),
              outputTokens: Math.max(0, storedUsageRow.token_output ?? 0),
              totalTokens:
                Math.max(0, storedUsageRow.token_input ?? 0) +
                Math.max(0, storedUsageRow.token_output ?? 0),
            }
          : undefined;
      try {
        const listed = await items;
        return {
          items: filter(
            listed.map((item) => {
              const owner = historyTurns.find((candidate) => candidate.id === item._turnId);
              return toTaskHistoryItem(item, (owner ?? turn)?.status !== 'inProgress');
            }),
          ),
          turns: historyTurns.map(toTurnView),
          ...(tokenUsage ? { tokenUsage } : {}),
          ...turnFields,
        };
      } catch (err: unknown) {
        const reason = err instanceof Error ? err.message : String(err);
        return {
          items: access ? [] : cached.map(digestToRenderItem),
          turns: historyTurns.map(toTurnView),
          ...(tokenUsage ? { tokenUsage } : {}),
          incomplete: `读不到这个任务的完整历史：${reason}`,
          ...turnFields,
        };
      }
    },

    async openWebSource(input: {
      readonly taskId: string;
      readonly sourceId: string;
    }): Promise<void> {
      if (
        typeof input?.taskId !== 'string' ||
        !input.taskId ||
        input.taskId.length > 256 ||
        typeof input.sourceId !== 'string' ||
        !/^web_[a-f0-9]{16}$/.test(input.sourceId)
      )
        throw new Error('没有可打开的网页来源。');
      if (!options.openExternal) throw new Error('当前版本不能打开系统浏览器。');
      const history = await adapter.openTask(input.taskId);
      let sources: readonly WebSource[] = [];
      for (const item of await history.items)
        sources = mergeWebSources(
          sources,
          webResearchResult(normalizeThreadItem(item))?.sources ?? [],
        );
      const source = sources.find((entry) => entry.id === input.sourceId);
      if (!source) throw new Error('该来源已不在这个任务的历史中，请重新搜索。');
      await options.openExternal(source.url);
    },

    /** 子任务不进顶层任务列表；详情抽屉从投影表按 parentThreadId 单独读取。 */
    async listSubtasks(input: { readonly threadId: string }): Promise<readonly TaskRowView[]> {
      return store.threads
        .queryThreadIds({ parentThreadId: input.threadId })
        .map((id) => store.threads.get(id))
        .filter((row): row is ProjectionRow => row !== undefined)
        .map((row) => taskRow(row, now()));
    },

    async searchTasks(input: { readonly query: string }): Promise<readonly TaskSearchHitView[]> {
      const hits = await adapter.searchTasks(input.query);
      await options.businessHistory?.refresh();
      const allowed = new Set<string>();
      if (options.businessHistory) {
        for (const hit of hits) if (await canReadWholeTask(hit.threadId)) allowed.add(hit.threadId);
      }
      return hits.flatMap((hit) => {
        if (options.businessHistory && !allowed.has(hit.threadId)) return [];
        const row = store.threads.get(hit.threadId);
        return row ? [{ task: taskRow(row, now()), snippet: hit.snippet }] : [];
      });
    },

    async searchTaskOccurrences(input: {
      readonly threadId: string;
      readonly query: string;
    }): Promise<readonly TaskSearchOccurrenceView[]> {
      await options.businessHistory?.refresh();
      if (!(await canReadWholeTask(input.threadId))) return [];
      const occurrences = await adapter.searchTaskOccurrences(input.threadId, input.query);
      return occurrences.map((entry) => ({
        turnId: entry.turnId,
        itemId: entry.itemId,
        snippet: entry.snippet,
        matchStart: entry.snippetMatchRange.start,
        matchEnd: entry.snippetMatchRange.end,
      }));
    },

    /**
     * 用户改名（04 §3.3）。**标成 `'user'`** —— 从此产物命名不再碰它。
     *
     * 少了这个标记，用户改完名字，任务再产出一个文件就被改回去了，
     * 而且不报任何错：内核只有一个 `Thread.name`，它分不出是谁写的。
     */
    async renameTask(input: {
      readonly threadId: string;
      readonly name: string;
    }): Promise<boolean> {
      return adapter.setTaskName(input.threadId, input.name.trim(), 'user');
    },

    async forkTask(input: {
      readonly threadId: string;
      readonly lastTurnId?: string | undefined;
      readonly ephemeral?: boolean | undefined;
    }): Promise<{ readonly threadId: string; readonly task?: TaskRowView }> {
      await options.businessHistory?.refresh();
      if (!(await canReadWholeTask(input.threadId)))
        throw new Error('当前无权复制此任务的历史消息。');
      const source = store.threads.get(input.threadId);
      const ephemeral = input.ephemeral === true;
      const threadId = await adapter.forkTask(input.threadId, input.lastTurnId, ephemeral);
      const environment = options.environments?.task(input.threadId);
      if (environment)
        options.environments!.bind(threadId, {
          cwd: environment.cwd,
          projectId: environment.projectId,
          managed: environment.managed,
          sent: true,
        });
      const timestamp = options.now?.() ?? Date.now();
      const sourceTitle = displayTitle(source);
      return {
        threadId,
        ...(ephemeral && source
          ? {
              task: {
                ...toTaskRow(source, timestamp),
                id: threadId,
                title: sourceTitle ? `${sourceTitle} · 旁聊` : '旁聊',
                status: 'idle' as const,
                timeLabel: '刚刚',
                updatedAt: timestamp,
              },
            }
          : {}),
      };
    },

    async archiveTask(input: { readonly threadId: string }): Promise<void> {
      await adapter.archiveTask(input.threadId);
    },

    async deleteTask(input: { readonly threadId: string }): Promise<void> {
      options.imageGeneration?.remove(input.threadId);
      options.videoGeneration?.remove(input.threadId);
      options.computerUse?.endThread(input.threadId);
      await adapter.deleteTask(input.threadId);
      await options.environments?.remove(input.threadId);
    },

    async resumeQueued(input: { readonly threadId: string }): Promise<void> {
      await adapter.resumeQueued(input.threadId);
    },

    async listQueuedInputs(input: {
      readonly threadId: string;
    }): Promise<readonly QueuedInputView[]> {
      const queued = await adapter.listQueuedInputs(input.threadId);
      return queued.map((entry) => ({
        id: entry.id,
        text:
          entry.input
            .filter((part): part is Extract<UserInput, { type: 'text' }> => part.type === 'text')
            .map((part) => part.text)
            .join('\n') || '结构化引用',
        references: entry.input
          .filter(
            (part): part is Extract<UserInput, { type: 'mention' | 'skill' | 'localImage' }> =>
              part.type === 'mention' || part.type === 'skill' || part.type === 'localImage',
          )
          .map((part) =>
            part.type === 'localImage'
              ? { type: 'localImage' as const, name: basename(part.path), path: part.path }
              : part,
          ),
      }));
    },

    async updateQueuedInput(input: {
      readonly threadId: string;
      readonly id: string;
      readonly text: string;
      readonly references?: readonly ComposerReferenceView[] | undefined;
    }): Promise<boolean> {
      return adapter.updateQueuedInput(
        input.threadId,
        input.id,
        input.text,
        (input.references ?? []).filter((part) => part.type !== 'text'),
      );
    },

    async reorderQueuedInputs(input: {
      readonly threadId: string;
      readonly ids: readonly string[];
    }): Promise<boolean> {
      return adapter.reorderQueuedInputs(input.threadId, input.ids);
    },

    async removeQueuedInput(input: {
      readonly threadId: string;
      readonly id: string;
    }): Promise<boolean> {
      return adapter.removeQueuedInput(input.threadId, input.id);
    },

    async getTaskGoal(input: { readonly threadId: string }): Promise<TaskGoalView | undefined> {
      return adapter.getGoal(input.threadId);
    },

    async setTaskGoal(input: {
      readonly threadId: string;
      readonly objective?: string | undefined;
      readonly status?: TaskGoalView['status'] | undefined;
      readonly tokenBudget?: number | null | undefined;
    }): Promise<TaskGoalView | undefined> {
      const { threadId } = input;
      if (collaborationRoot(threadId).isSubagent)
        throw new Error('子任务不能修改目标，请返回根任务。');
      if (input.status === 'active' || input.objective !== undefined) {
        const locked = options.policyPorts?.readOnlyReason();
        if (locked) throw new Error(locked);
      }
      const changes = {
        ...(input.objective !== undefined ? { objective: input.objective } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.tokenBudget !== undefined ? { tokenBudget: input.tokenBudget } : {}),
      };
      if (input.status === 'paused') return adapter.pauseGoal(threadId, changes);
      return adapter.setGoal(threadId, changes);
    },

    async clearTaskGoal(input: { readonly threadId: string }): Promise<void> {
      if (collaborationRoot(input.threadId).isSubagent)
        throw new Error('子任务不能清除目标，请返回根任务。');
      await adapter.clearGoal(input.threadId);
    },

    async getComposerContext(input: {
      readonly workspaceId?: string | undefined;
      readonly threadId?: string | undefined;
      readonly forceReload?: boolean;
    }): Promise<ComposerContextView> {
      const mentions: ComposerContextView['mentions'][number][] = [];
      // 已有任务以自己的执行目录为准；无项目任务、项目子目录都不能回退到默认目录。
      const root = input.threadId
        ? store.threads.get(input.threadId)?.cwd
        : input.workspaceId
          ? rootOf(input.workspaceId)
          : undefined;
      if (input.threadId && !root) throw new Error('任务没有有效目录。');
      const ports = options.projectPorts;
      let skillCwd: string | undefined;
      if (input.threadId && root && options.environments) {
        // 托管任务可合法位于 ~/.evowork/workspaces；复用宿主登记校验，不套用项目选址限制。
        skillCwd = await options.environments.validate(root);
      } else if (root && ports) {
        const realRoot = await realRootOf(ports, root);
        if (realRoot) skillCwd = realRoot;
      }
      if (input.threadId && !skillCwd) throw new Error('任务工作空间现在不可用。');
      for (const artifact of options.pageData?.listArtifacts() ?? []) {
        if (artifact.fileState !== 'PRESENT') continue;
        mentions.push({
          id: `library:${artifact.id}`,
          label: artifact.title || basename(artifact.path),
          category: 'library',
          insertAs: 'mention',
          path: artifact.path,
        });
      }
      // 首次创建 .agents/skills 时可能尚未建立目录监听；显式刷新不能继续读旧缓存。
      const listed = await listComposerSkills(skillCwd, input.forceReload === true);
      const skillEntry = skillCwd
        ? listed.data.find((entry) => entry.cwd === skillCwd)
        : listed.data[0];
      if (skillCwd && !skillEntry)
        throw new Error('未能加载当前工作空间的技能，请重新打开任务后重试。');
      for (const skill of skillEntry?.skills ?? []) {
        if (!skill.enabled) continue;
        mentions.push({
          id: `skill:${skill.path}`,
          label: skill.interface?.displayName ?? skill.name,
          name: skill.name,
          category: 'skill',
          insertAs: 'skill',
          path: skill.path,
          description:
            skill.interface?.shortDescription ?? skill.shortDescription ?? skill.description,
          scope: skill.scope,
        });
      }
      return {
        mentions,
        ...(skillEntry?.errors.length ? { skillErrors: skillEntry.errors } : {}),
        commands: [
          { id: 'import', label: 'import · 导入已有记忆', kind: 'local' },
          { id: 'memories', label: 'memories · 记忆设置', kind: 'local' },
          { id: 'compact', label: 'compact · 压缩早期对话', kind: 'local', insertText: '/compact' },
          { id: 'goal', label: 'goal · 持续推进目标', kind: 'local', insertText: '/goal' },
          {
            id: 'goal-pause',
            label: 'goal pause · 暂停目标',
            kind: 'local',
            insertText: '/goal pause',
          },
          {
            id: 'goal-resume',
            label: 'goal resume · 恢复目标',
            kind: 'local',
            insertText: '/goal resume',
          },
          {
            id: 'goal-clear',
            label: 'goal clear · 清除目标',
            kind: 'local',
            insertText: '/goal clear',
          },
          { id: 'new-task', label: 'new · 新建任务', kind: 'local' },
          { id: 'clear', label: 'clear · 清空输入', kind: 'local' },
        ],
      };
    },

    async searchComposerMentions(input: {
      readonly workspaceId?: string | undefined;
      readonly threadId?: string | undefined;
      readonly query: string;
    }): Promise<ComposerContextView['mentions']> {
      if (!input.query.trim()) return [];
      const ports = options.projectPorts;
      // 已有任务搜它自己的目录（含无项目任务）；首页才用所选项目根。
      const registered = input.threadId ? store.threads.get(input.threadId)?.cwd : undefined;
      if (input.threadId && !registered) return [];
      const root = registered ?? (input.workspaceId ? rootOf(input.workspaceId) : undefined);
      if (!root) return [];
      let realRoot: string | undefined;
      if (input.threadId && options.environments) {
        try {
          realRoot = await options.environments.validate(root);
        } catch {
          return [];
        }
      } else if (ports) {
        realRoot = await realRootOf(ports, root);
      }
      if (!realRoot) return [];
      const home = ports?.home;
      if (!home) return [];
      const response = await adapter.searchFiles(input.query, [realRoot], `composer:${realRoot}`);
      return response.files.flatMap((match) => {
        const absolute = resolveWithinRoot(match.root, match.path);
        if (!isUnderRoot(realRoot, absolute, home)) return [];
        const label = match.path.replace(/^\.\//, '');
        return [
          {
            id: `file:${absolute}`,
            label: match.match_type === 'directory' ? `${label}/` : label,
            category: 'file' as const,
            insertAs: 'mention' as const,
            path: absolute,
          },
        ];
      });
    },

    async discardComposerDraft(input: { readonly draftId: string }): Promise<void> {
      await options.environments?.discard(input.draftId);
    },

    async pickAttachments(input: PickAttachmentsInput): Promise<readonly ComposerAttachmentView[]> {
      const root = await attachmentRoot(input);
      if (!options.attachmentPorts) throw new Error('这个构建没有接本地附件选择器。');
      const attachments = await options.attachmentPorts.pick(root);
      if (input.purpose === 'imageEdit') {
        if (!options.imageGeneration) throw new Error('图片服务不可用。');
        return options.imageGeneration.prepareAttachments(root, attachments);
      }
      return attachments;
    },

    async ingestAttachments(
      input: DroppedAttachmentInput,
    ): Promise<readonly ComposerAttachmentView[]> {
      const root = await attachmentRoot(input);
      if (!options.attachmentPorts) throw new Error('这个构建没有接本地附件解析器。');
      return options.attachmentPorts.ingest(root, input.files);
    },

    async getAttachmentText(
      input: PickAttachmentsInput & { readonly attachmentId: string },
    ): Promise<ComposerAttachmentView> {
      if (!options.attachmentText) throw new Error('此构建未接附件识别。');
      return options.attachmentText.status(await attachmentRoot(input), input.attachmentId);
    },
    async controlAttachmentText(input: AttachmentTextInput): Promise<ComposerAttachmentView> {
      if (!options.attachmentText) throw new Error('此构建未接附件识别。');
      if (!['ocr', 'continue', 'stop', 'partial', 'remove'].includes(input.action))
        throw new Error('未知附件动作。');
      return options.attachmentText.control(await attachmentRoot(input), input);
    },
    async joinAttachmentLibrary(
      input: PickAttachmentsInput & { readonly attachmentId: string },
    ): Promise<LibraryDataView> {
      if (!options.attachmentText || !options.library) throw new Error('此构建未接附件资料登记。');
      const path = await options.attachmentText.source(
        await attachmentRoot(input),
        input.attachmentId,
      );
      return (await options.library()).joinAttachment(path, input.threadId);
    },
    /** 当前任务产物：按 path 折到最新版本，只展示仍存在的文件。 */
    async getTaskResults(input: { readonly threadId: string }): Promise<TaskResultsView> {
      const artifacts = options.pageData?.listArtifacts() ?? [];
      const latestByPath = new Map<string, (typeof artifacts)[number]>();
      for (const artifact of artifacts) {
        if (artifact.threadId !== input.threadId) continue;
        // WORKSPACE/HOOK_SCAN 只证明“磁盘上有这个文件”，不证明“这个任务生成了它”。
        // 旧实现把首次工作区扫描标成 HOOK_SCAN 并顺手写上当前 threadId；在结果区继续接受
        // 这些旧行，会让修复升级后仍看到 README/package.json 等历史污染。
        if (artifact.sourceSignal === 'HOOK_SCAN') continue;
        // 同一绝对文件可能从 FileChange 与技能上报拿到带 `.`/`..` 的不同写法。
        // 展示层再按规范化路径兜底折叠，避免一份文件出现多张卡。
        const key = resolve(artifact.path);
        const current = latestByPath.get(key);
        if (current === undefined || artifact.version > current.version) {
          latestByPath.set(key, artifact);
        }
      }
      return {
        workspace: options.fileHost?.view(input.threadId),
        artifacts: [...latestByPath.values()]
          .filter((artifact) => artifact.fileState === 'PRESENT')
          .map((artifact) => ({
            id: artifact.id,
            name: artifact.title || basename(artifact.path),
            path: artifact.path,
            turnId: artifact.turnId,
            createdAt: artifact.createdAt,
            artifactType: artifact.artifactType,
            version: artifact.version,
          })),
      };
    },

    /**
     * 只接受产物 id，再从本机索引取路径。渲染进程不能借这个动作打开任意路径。
     */
    async revertTaskFile(input: RevertTaskFileInput): Promise<void> {
      if (!options.fileHost) throw new Error('当前构建没有接入磁盘撤销。');
      options.fileHost.journal.revert(input);
      options.fileHost.changed(input.threadId);
    },

    async listResultOpenApps(input: {
      readonly artifactId: string;
    }): Promise<readonly ResultOpenAppView[]> {
      const artifact = (options.pageData?.listArtifacts() ?? []).find(
        (row) => row.id === input.artifactId && row.fileState === 'PRESENT',
      );
      if (!artifact || !options.projectPorts?.listOpenApps) return [];
      return options.projectPorts.listOpenApps(artifact.path);
    },

    async openResultFile(input: {
      readonly artifactId: string;
      readonly appId?: string | undefined;
    }): Promise<void> {
      const artifact = (options.pageData?.listArtifacts() ?? []).find(
        (row) => row.id === input.artifactId && row.fileState === 'PRESENT',
      );
      if (!artifact) throw new Error('这个产物已经不存在。');
      if (!options.projectPorts) throw new Error(NO_PORTS);
      if (input.appId !== undefined) {
        if (!options.projectPorts.openWithApp || !options.projectPorts.listOpenApps) {
          throw new Error('当前环境不支持指定应用打开文件。');
        }
        const allowedApps = await options.projectPorts.listOpenApps(artifact.path);
        if (!allowedApps.some((app) => app.id === input.appId)) {
          throw new Error('所选应用不在本机可用打开方式列表中。');
        }
        await options.projectPorts.openWithApp(artifact.path, input.appId);
        return;
      }
      await options.projectPorts.openFolder(artifact.path);
    },

    async revealResultFile(input: { readonly artifactId: string }): Promise<void> {
      const artifact = (options.pageData?.listArtifacts() ?? []).find(
        (row) => row.id === input.artifactId && row.fileState === 'PRESENT',
      );
      if (!artifact) throw new Error('这个产物已经不存在。');
      if (!options.projectPorts) throw new Error(NO_PORTS);
      if (options.projectPorts.revealInFolder) {
        await options.projectPorts.revealInFolder(artifact.path);
        return;
      }
      await options.projectPorts.openFolder(dirname(artifact.path));
    },

    async saveResultFileCopy(input: {
      readonly artifactId: string;
    }): Promise<{ readonly saved: boolean; readonly destinationPath?: string | undefined }> {
      const artifact = (options.pageData?.listArtifacts() ?? []).find(
        (row) => row.id === input.artifactId && row.fileState === 'PRESENT',
      );
      if (!artifact) throw new Error('这个产物已经不存在。');
      if (!options.projectPorts) throw new Error(NO_PORTS);
      if (!options.projectPorts.saveFileCopy) {
        throw new Error('这个版本不能另存文件副本。');
      }
      return options.projectPorts.saveFileCopy(
        artifact.path,
        artifact.title || basename(artifact.path),
      );
    },

    async readResultPreview(input: { readonly artifactId: string }): Promise<FilePreviewView> {
      const artifact = (options.pageData?.listArtifacts() ?? []).find(
        (row) => row.id === input.artifactId && row.fileState === 'PRESENT',
      );
      if (!artifact || !options.projectPorts) {
        return { name: '产物', kind: 'unsupported', message: '这个产物已经不存在。' };
      }
      const preview = await previewFile(
        options.projectPorts,
        artifact.path,
        artifact.title || basename(artifact.path),
      );
      return { ...preview, artifactId: artifact.id };
    },

    /**
     * FileChange 的路径不是授权凭据。只以任务投影里的 cwd 为根读取，并在解析软链后
     * 再检查一次真实路径，避免 `../`、绝对路径和工作区内软链逃逸。
     */
    async readTaskFilePreview(input: TaskFilePreviewInput): Promise<FilePreviewView> {
      const name = basename(input.path) || '文件';
      const ports = options.projectPorts;
      const cwd = store.threads.get(input.threadId)?.cwd;
      if (!ports || typeof cwd !== 'string' || cwd.trim() === '') {
        return { name, kind: 'unsupported', message: '这个任务没有可读取的工作空间。' };
      }

      const realRoot = await realRootOf(ports, cwd);
      if (!realRoot) {
        return { name, kind: 'unsupported', message: '任务工作空间现在不可用。' };
      }
      const requested = resolveWithinRoot(realRoot, input.path);
      const lexical = resolveChildPath(realRoot, requested, ports.home);
      if (!lexical) {
        return {
          name,
          kind: 'unsupported',
          message: '为保护本机文件，只能预览任务工作空间内的文件。',
        };
      }
      const real = await safeRealpath(ports, lexical);
      if (!real || !isUnderRoot(realRoot, real, ports.home)) {
        return { name, kind: 'unsupported', message: '文件不存在，或它指向任务工作空间之外。' };
      }
      return previewFile(ports, real, basename(real));
    },

    async readProjectFilePreview(input: {
      readonly projectId: string;
      readonly path: string;
    }): Promise<FilePreviewView> {
      const ports = options.projectPorts;
      const root = rootOf(input.projectId);
      if (!ports || !root)
        return { name: basename(input.path), kind: 'unsupported', message: NO_PORTS };
      const realRoot = await realRootOf(ports, root);
      const real = await safeRealpath(ports, input.path);
      if (!realRoot || !real || !isUnderRoot(realRoot, real, ports.home)) {
        return {
          name: basename(input.path),
          kind: 'unsupported',
          message: '这个文件不在项目目录内。',
        };
      }
      return previewFile(ports, real, basename(real));
    },

    /**
     * 资料库（06 §3）。**本机产物索引，不出网**（Q17：不做云盘）。
     *
     * `location` 给的是**目录**而不是完整路径：表格里一列完整路径会把名称挤没，
     * 而用户在这一列想知道的是"它在哪个工作空间"。完整路径在打开时才需要。
     */
    async clearLibraryBodyCache(): Promise<LibraryDataView> {
      if (!options.library) throw new Error('资料缓存清理不可用。');
      return (await options.library()).clearBodyCache();
    },
    async getOcrRuntime() {
      return options.ocrRuntime
        ? options.ocrRuntime.status()
        : { installed: false, canInstall: false, message: '此构建没有接 OCR 组件安装。' };
    },
    async installOcrRuntime() {
      if (!options.ocrRuntime) throw new Error('此构建没有接 OCR 组件安装。');
      return options.ocrRuntime.install();
    },
    async enableLibrarySearch(): Promise<LibraryDataView> {
      if (!options.library) throw new Error('此构建没有接正文检索。');
      return (await options.library()).enable();
    },
    async importLibraryFiles(): Promise<LibraryDataView> {
      if (!options.library) throw new Error('此构建没有接资料导入。');
      return (await options.library()).importFiles();
    },
    async updateLibraryImport(input: { readonly documentId: string }): Promise<LibraryDataView> {
      if (!options.library) throw new Error('此构建未接资料更新。');
      return (await options.library()).updateImport(input.documentId);
    },
    async searchLibrary(input: LibrarySearchInput) {
      if (!options.library) throw new Error('此构建没有接正文检索。');
      return (await options.library()).search(input);
    },
    async cancelLibrarySearch(): Promise<void> {
      (await options.library?.())?.cancelSearch();
    },
    async readLibraryLocation(input: LibraryDocumentInput): Promise<FilePreviewView> {
      if (!options.library) throw new Error('资料预览不可用。');
      const host = await options.library(),
        selected = await host.preview(input);
      if (extensionOf(selected.path) === 'pdf' && selected.page && options.projectPorts) {
        const preview = await previewFile(options.projectPorts, selected.path, selected.name);
        await host.preview(input);
        if (preview.kind === 'pdf' && preview.content)
          return {
            ...preview,
            content: `${preview.content}#page=${selected.page}`,
            message: `物理页码：第 ${selected.page} 页`,
          };
      }
      return {
        name: selected.name,
        kind: 'text',
        content: selected.text,
        message: `${selected.location} · 解析正文预览（最多 12000 字）。可另行打开原文件。`,
      };
    },
    async openLibraryDocument(input: LibraryDocumentInput): Promise<void> {
      if (!options.library) throw new Error('此构建没有接资料预览。');
      await (await options.library()).open(input);
    },
    async controlLibraryDocument(input: {
      readonly documentId: string;
      readonly action: 'stop' | 'continue' | 'ocr' | 'remove';
      readonly rotation?: 0 | 90 | 180 | 270 | undefined;
    }): Promise<LibraryDataView> {
      if (!options.library) throw new Error('此构建没有接资料处理。');
      if (!['stop', 'continue', 'ocr', 'remove'].includes(input.action))
        throw new Error('未知资料动作。');
      return (await options.library()).control(input);
    },
    async referenceLibraryDocument(
      input: LibraryDocumentInput & PickAttachmentsInput,
    ): Promise<readonly ComposerAttachmentView[]> {
      const root = await attachmentRoot(input);
      if (!options.library || !options.attachmentPorts) throw new Error('此构建没有接资料引用。');
      const selected = await (await options.library()).reference(input);
      return options.attachmentPorts.ingest(root, [
        { name: selected.name, bytes: new TextEncoder().encode(selected.text) },
      ]);
    },
    async getLibrary(): Promise<LibraryDataView> {
      const library = options.library ? await (await options.library()).list() : undefined;
      if (library?.bodySearchEnabled) return library;
      const data = options.pageData;
      if (!data) return Promise.resolve({ rows: [] });
      /*
       * C2 之后 `listArtifacts()` 给的是完整版本链（含 MISSING/MOVED），不再是
       * 预先过滤好的 PRESENT-only feed——资料库这一栏只展示"现在还在的文件"，
       * 所以这里要自己按 path 折成最高 version 那一行、再挑 PRESENT。
       * 折法与 `buildProjectCard` 算产物数是同一条规则：不折的话一个改过两次的
       * 文件会在库里出现两次；折了不看 PRESENT 的话一个"建了又删"的文件
       * 会带着它 v1 那行重新冒出来。
       */
      const latestByPath = new Map<string, ReturnType<typeof data.listArtifacts>[number]>();
      for (const a of data.listArtifacts()) {
        const current = latestByPath.get(a.path);
        if (current === undefined || a.version > current.version) latestByPath.set(a.path, a);
      }
      const rows = Array.from(latestByPath.values())
        .filter((a) => a.fileState === 'PRESENT')
        .map((a) => ({
          id: a.id,
          name: a.title || basename(a.path),
          source: 'artifact' as const,
          // Q17/Q19 都不做 → 所有者恒为「我」，表格会自动隐藏这一列
          owner: '我',
          location: dirname(a.path),
          accessedAt: a.createdAt,
          artifactType: a.artifactType,
          extension: extensionOf(a.path),
        }));
      const usage = data.diskUsage?.();
      return Promise.resolve({
        rows: [...rows, ...(library?.rows ?? [])],
        bodySearchEnabled: library?.bodySearchEnabled ?? false,
        ...(usage ? { diskUsage: usage } : {}),
      });
    },

    /**
     * 领走冷启动时那条深链（02 §8）。
     *
     * **领一次就没了**：渲染层每次挂载都会调它，而同一条深链只该跳一次 ——
     * 不清掉的话，热重载或路由切换会让它反复触发。
     */
    takeDeeplink(): Promise<DeeplinkDelivery | null> {
      return Promise.resolve(options.takeDeeplink?.() ?? null);
    },

    /**
     * 分享第 ① 步：把授权模态要显示的东西拿回来。
     *
     * **这一步不上传任何东西**，也不读文件内容 —— 它只回文件名、大小、类型与有效期选项。
     * 用户在模态里点「取消」时，什么都没发生过。
     */
    prepareShare(input: { readonly artifactId: string }): Promise<SharePlanResult> {
      if (!options.sharePorts) {
        return Promise.resolve({
          ok: false,
          refused: '这个构建没有接分享服务。可以用「另存为」把文件发给对方。',
        });
      }
      return Promise.resolve(options.sharePorts.plan(input.artifactId));
    },

    /**
     * 分享第 ②③④ 步：上传 · 拿链接 · 落库。
     *
     * 访问码明文**到这里为止**：再往下走的是 `sha256(shareId:code)`（08 §7.1）。
     * 所以这条 IPC 的入参里有 `accessCode`，而**返回值里没有** —— 也不进日志。
     */
    async createShare(input: ShareCreateInput): Promise<ShareCreateResult> {
      if (!options.sharePorts) {
        return {
          ok: false,
          refused: '这个构建没有接分享服务。可以用「另存为」把文件发给对方。',
        };
      }
      return options.sharePorts.create(input);
    },

    /**
     * 分享**任务**（08 §7.2 规则 5）。
     *
     * 与分享产物分成两条动作而不是一条带 `kind`：任务那条多一个 `previewed`，
     * 而那个字段是规则 5 的全部重量所在 —— 合成一条会让它变成一个可选参数，
     * 然后在某次重构里被默认成 true。
     */
    async createThreadShare(input: ThreadShareInput): Promise<ShareCreateResult> {
      if (!options.sharePorts) {
        return { ok: false, refused: '这个构建没有接分享服务。' };
      }
      await options.businessHistory?.refresh();
      if (!(await canReadWholeTask(input.threadId)))
        return { ok: false, refused: '当前无权分享此任务的历史消息。' };
      return options.sharePorts.createThread(input);
    },

    /** 撤销 = 云端删除 + 链接失效（08 §7.2 规则 3）。云端没删成功就不改本机状态。 */
    async revokeShare(input: { readonly shareId: string }): Promise<AccountActionResult> {
      if (!options.sharePorts) return { ok: false, refused: '这个构建没有接分享服务。' };
      const out = await options.sharePorts.revoke(input.shareId);
      return out.ok ? { ok: true } : { ok: false, refused: out.refused ?? '撤销失败。' };
    },

    /** 「我分享的」。**含已撤销与已过期** —— 用户来这一页多半就是查"到底撤没撤"。 */
    listShares(): Promise<ShareListView> {
      return Promise.resolve(options.sharePorts?.list() ?? { rows: [] });
    },

    /**
     * 自动化列表 + 每条的执行历史（07）。
     *
     * **含暂停的**：连败 3 次会自动 PAUSE（Q8），而那正是需要用户去看的状态。
     * 只列启用的话，"我的定时任务怎么不跑了"没有任何入口。
     */
    async getAutomations(): Promise<AutomationsDataView> {
      return Promise.resolve(automationsData());
    },

    async saveAutomation(input: AutomationMutationInput): Promise<AutomationMutationResult> {
      if (!options.automationPorts) {
        return { ok: false, refused: '这个构建没有接自动化服务。', data: automationsData() };
      }
      const name = input.name.trim();
      const prompt = input.prompt.trim();
      if (
        !name ||
        !prompt ||
        !input.schedule.trim() ||
        !input.modelId.trim() ||
        input.budgetLimit < 1000
      ) {
        return {
          ok: false,
          refused: '名称、任务描述、执行时间、模型和至少 1000 tokens 的预算都要填写。',
          data: automationsData(),
        };
      }
      const id = input.id ?? `auto-${now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      options.automationPorts.save({ ...input, id, name, prompt });
      if (input.testRun) {
        try {
          await options.automationPorts.run(id, true);
        } catch {
          // 07 §3.4：试跑失败不阻止保存。定义已经落库，不能对用户说「没有保存」。
          return {
            ok: true,
            refused: '自动化已保存，但试跑没有完成。',
            data: automationsData(),
          };
        }
      }
      return { ok: true, data: automationsData() };
    },

    async setAutomationStatus(input: {
      readonly id: string;
      readonly status: 'ACTIVE' | 'PAUSED';
    }): Promise<AutomationMutationResult> {
      if (!options.automationPorts) {
        return { ok: false, refused: '这个构建没有接自动化服务。', data: automationsData() };
      }
      options.automationPorts.setStatus(input.id, input.status);
      return { ok: true, data: automationsData() };
    },

    async migrateAutomation(input: { readonly id: string }): Promise<AutomationMutationResult> {
      if (!options.automationPorts) {
        return { ok: false, refused: '这个构建没有接自动化服务。', data: automationsData() };
      }
      options.automationPorts.migrate(input.id);
      return { ok: true, data: automationsData() };
    },

    async runAutomation(input: {
      readonly id: string;
      readonly test?: boolean | undefined;
    }): Promise<AutomationMutationResult> {
      if (!options.automationPorts) {
        return { ok: false, refused: '这个构建没有接自动化服务。', data: automationsData() };
      }
      try {
        await options.automationPorts.run(input.id, input.test === true);
      } catch {
        return { ok: false, refused: '没能启动。', data: automationsData() };
      }
      return { ok: true, data: automationsData() };
    },

    /**
     * 审计（10 §6）。
     *
     * 这条链路 2026-09-06 之前是断的：hook 在产出记录，但没人设置
     * `EVOWORK_AUDIT_LOG`，也没人读 `audit_log` 表 —— "只写不读就是死数据"
     * （10 §6 原话）当时是"既不写也不读"。
     */
    async getAudit(): Promise<AuditDataView> {
      const data = options.pageData;
      if (!data) {
        return Promise.resolve({
          records: [],
          retentionDays: RETENTION_DAYS,
          retentionWarningDays: RETENTION_WARNING_DAYS,
        });
      }
      const oldest = data.auditOldestAt();
      return Promise.resolve({
        records: data.listAudit().map((r) => toAuditView(r)),
        retentionDays: RETENTION_DAYS,
        retentionWarningDays: RETENTION_WARNING_DAYS,
        ...(oldest !== undefined ? { oldestAt: oldest } : {}),
      });
    },

    /**
     * 选一个工作空间目录（**只有首运行走这条**，02 §9 第②步）。
     *
     * 选完**立刻建成一个空间**，不等引导走完：用户可能选了目录之后关掉窗口，
     * 而下次打开又从"一个工作空间都没有"开始，等于白选。
     *
     * 走 `createProject` 而不是自己写一遍落库：路径闸门（10 §5）与镜像
     * 都在那条路径上，绕过去等于首运行是唯一不过闸门的入口。
     *
     * `{}` 只对应一种成因：用户取消（`pickDirectory` 给 undefined）——那种情况
     * **如实无话可说**，不该弹一句提示。闸门拒绝（`createProjectImpl` 返回
     * `ok: false`）是另一种成因，**不能再和取消混在同一个 `{}` 里**：
     * `createProjectImpl` 已经拼好了一句能看懂的话（"这个目录被安全策略拦下了…"），
     * 以前这里直接把它扔掉，选了 `~/.ssh` 之后界面上的表现和用户自己按了取消
     * 一模一样——按钮看起来像坏了（CLAUDE.md §9.1「降级、跳过、认不出来都要如实说」）。
     * 所以拒绝时带上 `refused`，渲染层认这个字段来决定要不要提示。
     *
     * **C1：这个动作的建空间副作用只对首运行成立**，别的调用方不能再借它当
     * "只是弹个目录选择框"用——「项目」页「新建空间」对话框要的是
     * `pickProjectDirectory`（纯选目录，见下）。
     */
    async pickWorkspace(): Promise<{ path?: string; refused?: string }> {
      const ports = options.projectPorts;
      const picked = await ports?.pickDirectory();
      if (picked === undefined) return {};
      // 同样走 `createProjectImpl`，理由见 `importProject` 上的注释（`this` 在这里是 undefined）
      const result = await createProjectImpl({
        name: picked.slice(picked.lastIndexOf('/') + 1) || picked,
        path: picked,
        automatic: true,
      });
      if (result.ok) return { path: picked };
      // exactOptionalPropertyTypes：只有真有话可说时才带上这个字段
      return result.refused !== undefined ? { refused: result.refused } : {};
    },

    /**
     * 纯选目录（C1）：「项目」页「新建空间」对话框专用。**没有任何副作用**——
     * 不建空间、不落库、不镜像，只弹系统目录选择框、把选中的路径连同拒绝理由
     * 一起带回来。
     *
     * 这是修给一条真实故障的：这个动作出现之前，那个对话框复用的是
     * `pickWorkspace`——而 `pickWorkspace` 选完会立刻建成一个空间（首次引导要的
     * 正是这个语义）。用户在对话框里选目录、再按「创建」，就建出了两个
     * 一模一样的空间；选完按取消，还会留下一个用户从没确认过的空间。
     *
     * 受保护目录仍然要把拒绝理由带回来——**拒绝不是副作用，只是如实说**：
     * 用户手选一个 `~/.ssh` 之类的目录时，这里立刻说清楚，不用等按了
     * 「创建」、走到 `createProjectImpl` 的闸门才第二次听见同一句话。
     */
    async pickProjectDirectory(): Promise<{ path?: string; refused?: string }> {
      const ports = options.projectPorts;
      if (!ports) return {};
      const picked = await ports.pickDirectory();
      if (picked === undefined) return {};
      const verdict = classifyPath(picked, { workspaceRoot: picked, home: ports.home });
      if (verdict.verdict === 'hard-block') return { refused: hardBlockRefusal(verdict.reason) };
      return { path: picked };
    },

    /** 首次引导走完（02 §9）。落 `meta` 表 —— 换窗口、清缓存都不该让人重走一遍。 */
    async completeOnboarding(): Promise<void> {
      writeMeta(store.db, ONBOARDED_KEY, '1');
      return Promise.resolve();
    },

    /**
     * 办公扩展装了没有（08 §4）。
     *
     * **每次都真探**，不记在渲染层：用户可能在另一个窗口刚装完，也可能刚把
     * `~/.evowork/runtime/office` 删了。缓存这个状态的代价是界面说"装好了"
     * 而实际生成产物时报"没装"。
     */
    async getRuntimeStatus(): Promise<RuntimeStatusView> {
      if (!options.officeRuntime) {
        // 这个版本没接安装器：**如实说不支持**，不给一个点了没反应的按钮
        return Promise.resolve({ installed: false, missing: [], supported: false });
      }
      return Promise.resolve(options.officeRuntime.status());
    },

    /**
     * 装办公扩展。进度走 `runtimeProgress` 频道推，这里只等最终结果。
     *
     * 没接安装器时返回的是**失败 + 一句能照做的话**（去哪儿手工装），
     * 而不是抛错 —— 抛错在渲染层的表现是按钮转一下然后什么都没发生。
     */
    async installOfficeRuntime(): Promise<RuntimeInstallResultView> {
      if (!options.officeRuntime) {
        return {
          ok: false,
          failure: 'UNSUPPORTED',
          message: '这个版本还不能自动安装办公扩展。',
        };
      }
      return options.officeRuntime.install();
    },

    /* ── 在线升级（在线升级提案 §4 B4 · 总纲 Q46）──────────────────── */

    getUpdateStatus(): Promise<UpdateStatusView> {
      const host = options.updateHost;
      return Promise.resolve(
        host ? updates.updateStatusView(host.ports, host.runtime) : noUpdateHost(),
      );
    },

    /** 「检查更新」：用户显式触发（Q30），登录与否都可以点 */
    checkForUpdate(): Promise<UpdateStatusView> {
      const host = options.updateHost;
      if (!host) return Promise.resolve(noUpdateHost());
      return updates.checkForUpdate(host.ports, host.runtime, 'manual');
    },

    /** 只有用户点「下载」才下（Q46-4） */
    downloadUpdate(): Promise<UpdateStatusView> {
      const host = options.updateHost;
      if (!host) return Promise.resolve(noUpdateHost());
      return updates.downloadUpdate(host.ports, host.runtime);
    },

    cancelUpdateDownload(): Promise<UpdateStatusView> {
      const host = options.updateHost;
      if (!host) return Promise.resolve(noUpdateHost());
      updates.cancelUpdateDownload(host.runtime);
      return Promise.resolve(updates.updateStatusView(host.ports, host.runtime));
    },

    /**
     * 自动检查的开关：改的是**当前登录状态**对应的那一个。打开它本身就是显式授权（Q30），
     * 所以打开时顺手按自动检查的规则检查一次（24 小时内查过就不发）；关上不发任何请求。
     */
    setUpdateAutoCheck(input: { readonly enabled: boolean }): Promise<UpdateStatusView> {
      const host = options.updateHost;
      if (!host) return Promise.resolve(noUpdateHost());
      const view = updates.setAutoCheck(host.ports, host.runtime, input.enabled);
      if (input.enabled) void updates.checkForUpdate(host.ports, host.runtime, 'auto');
      return Promise.resolve(view);
    },

    getUpdateQuitImpact(): Promise<UpdateQuitImpactView> {
      const host = options.updateHost;
      return Promise.resolve(
        host
          ? host.ports.quitImpact()
          : { runningTasks: [], upcoming: [], runtimeInstalling: false },
      );
    },

    /** 先再校验一遍、打开安装包，再退出（顺序反过来，退出之后就没人去打开它了） */
    quitAndOpenInstaller(): Promise<{
      readonly ok: boolean;
      readonly refused?: string | undefined;
    }> {
      const host = options.updateHost;
      if (!host) return Promise.resolve({ ok: false, refused: '这个版本还没接上在线升级。' });
      return updates.quitAndOpenInstaller(host.ports, host.runtime);
    },

    /* ── 项目（02 §4.3）───────────────────────────────────────────── */

    listProjects(): Promise<ProjectsDataView> {
      const ports = options.projectPorts;
      if (!ports) return Promise.resolve({ projects: [] });
      return Promise.resolve({ projects: cards(ports) });
    },

    createProject: createProjectImpl,

    /** 导入 = 弹目录选择框 + 走同一条新建路径（名字取目录名） */
    async importProject(): Promise<ProjectMutationResult> {
      const ports = options.projectPorts;
      if (!ports) return { ok: false, refused: NO_PORTS, projects: [] };
      const picked = await ports.pickDirectory();
      if (picked === undefined) return { ok: true, projects: cards(ports) };
      /*
       * 调 `createProjectImpl` 而**不是** `this.createProject`：
       * `bootstrap.ts` 注册 handler 时写的是 `(host.actions[action] as ...)(payload)` ——
       * 那是一次**脱离接收者**的调用，`this` 在 ESM 严格模式下是 undefined。
       * 写成 `this.` 的话，用户点「导入现有文件夹」会得到
       * "Cannot read properties of undefined"，而直接调 `actions.importProject()`
       * 的单测反而是过的（那时 `this` 有值）—— 测试绿、真窗口炸。
       */
      return createProjectImpl({
        name: picked.slice(picked.lastIndexOf('/') + 1) || picked,
        path: picked,
        automatic: true,
      });
    },

    async renameProject(input: {
      readonly id: string;
      readonly name: string;
    }): Promise<ProjectMutationResult> {
      const ports = options.projectPorts;
      if (!ports) return { ok: false, refused: NO_PORTS, projects: [] };
      const name = input.name.trim();
      if (name === '') {
        return { ok: false, refused: '名字不能为空。', projects: cards(ports) };
      }
      projects.rename(input.id, name, now());

      const kernelId = projects.get(input.id)?.kernelId;
      if (kernelId !== undefined) {
        try {
          await adapter.mirrorProjectUpdate({ kernelId, name });
        } catch (err: unknown) {
          options.logger?.warn('desktop.project.mirror_failed', {
            method: 'project/update',
            errorClass: err instanceof Error ? err.name : 'UnknownError',
          });
        }
      }
      return { ok: true, projects: cards(ports) };
    },

    /**
     * 从列表移除。**只解绑**：不碰磁盘文件，也不碰 artifact 索引。
     * 02 §4.3 要求二次确认文案说清这一点 —— 文案在渲染层，这里保证行为对得上。
     */
    async removeProject(input: { readonly id: string }): Promise<ProjectMutationResult> {
      const ports = options.projectPorts;
      if (!ports) return { ok: false, refused: NO_PORTS, projects: [] };
      const kernelId = projects.get(input.id)?.kernelId;
      projects.remove(input.id);
      if (kernelId !== undefined) {
        try {
          await adapter.mirrorProjectDelete(kernelId);
        } catch (err: unknown) {
          options.logger?.warn('desktop.project.mirror_failed', {
            method: 'project/delete',
            errorClass: err instanceof Error ? err.name : 'UnknownError',
          });
        }
      }
      return { ok: true, projects: cards(ports) };
    },

    async openProjectFolder(input: { readonly id: string }): Promise<void> {
      const ports = options.projectPorts;
      if (!ports) throw new Error(NO_PORTS);
      const root = rootOf(input.id);
      if (root === undefined) throw new Error('找不到这个项目的文件夹。');
      await ports.openFolder(root);
    },

    readProjectDetail(input: { readonly id: string }): Promise<ProjectDetailView | null> {
      const ports = options.projectPorts;
      const row = projects.get(input.id);
      if (!ports || !row) return Promise.resolve(null);
      const root = row.roots[0] ?? '';
      const at = now();

      const tasks = adapter
        .listTasks({})
        .map((t) => store.threads.get(t.threadId))
        .filter((r): r is ProjectionRow => r !== undefined)
        .filter((r) => r.archived === 0 && owner(r) === row.id)
        .map((r) => taskRow(r, at));

      const titleOf = new Map(tasks.map((t) => [t.id, t.title]));

      /*
       * D-P6：产物与变更是同一张表的同一批行，合并成「最近的文件动作」。
       * `action` 用 `operationKind`（生成 / 修改）而不是 `artifactType`（文档 / 表格）——
       * 这一列问的是"做了什么"，类型信息已经在文件名的后缀里了。
       */
      const fileActions = (options.pageData?.listArtifacts() ?? [])
        .filter((a) => root !== '' && isUnderRoot(root, a.path, ports.home))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 50)
        .map((a) => ({
          id: a.id,
          name: a.path.slice(a.path.lastIndexOf('/') + 1),
          action: a.operationKind,
          at: a.createdAt,
          // 任务不在这个空间里（或已归档）时就没有标题可给 —— 那一格留空，不编一个
          ...(a.threadId !== undefined && titleOf.get(a.threadId) != null
            ? { fromTaskTitle: titleOf.get(a.threadId) as string, threadId: a.threadId }
            : {}),
        }));

      const automations = (options.pageData?.listAutomations() ?? [])
        .filter((raw) => {
          const list = raw.workspaces;
          const paths = Array.isArray(list) ? (list as unknown[]) : [];
          return paths.some(
            (p) => typeof p === 'string' && root !== '' && isUnderRoot(root, p, ports.home),
          );
        })
        .map((raw) => {
          const schedule = String(raw.schedule ?? '');
          const timezone = String(raw.timezone ?? '');
          const status = String(raw.status ?? '');
          const nextFireAt =
            status === 'ACTIVE' ? safeNextFire(schedule, now(), timezone) : undefined;
          return {
            id: String(raw.id ?? ''),
            name: String(raw.name ?? ''),
            schedule,
            status,
            ...(nextFireAt !== undefined ? { nextFireAt } : {}),
          };
        });

      return Promise.resolve({
        id: row.id,
        name: row.name,
        rootDisplay: ellipsizeMiddle(root),
        rootMissing: root === '' || !ports.rootExists(root),
        tasks,
        fileActions,
        automations,
      });
    },

    /**
     * 文件树展开一层（D-P5：懒加载）。
     *
     * **越界时根本不去读盘**，不是读了再过滤：`resolveChildPath` 返回 null
     * 就直接给空数组。渲染层传过来的字符串不可信。
     */
    async listProjectDir(input: {
      readonly id: string;
      readonly path?: string | undefined;
    }): Promise<readonly DirEntryView[]> {
      const ports = options.projectPorts;
      const root = rootOf(input.id);
      if (!ports || root === undefined) return [];
      const target = resolveChildPath(root, input.path ?? root, ports.home);
      if (target === null) return [];
      /*
       * 字符串判定过了还不够：`<root>/link` 在字面上完全合规，而它可能指向 /etc。
       * 所以 realpath 之后**用同一个判定再过一遍**，两道都过才读。
       *
       * 复查用的是 `realRootOf(root)`（真实边界），**不是字面 root**（I1）：
       * root 自己合法地是一条软链时（如 macOS 的 `/tmp` → `/private/tmp`），
       * 字面 root 与任何子路径的 realpath 结果都对不上前缀，会把整棵树错杀成空的。
       */
      const realRoot = await realRootOf(ports, root);
      if (realRoot === undefined) return [];
      const real = await safeRealpath(ports, target);
      if (real === undefined || !isUnderRoot(realRoot, real, ports.home)) return [];
      const entries = await ports.readDir(real);
      return sortEntries(entries).map((e) => ({
        name: e.name,
        path: `${target.replace(/\/$/, '')}/${e.name}`,
        isDirectory: e.isDirectory,
        noisy: e.noisy,
      }));
    },

    async readAgentsMemo(input: { readonly id: string }): Promise<AgentsMemoView> {
      const ports = options.projectPorts;
      const root = rootOf(input.id);
      if (!ports || root === undefined) return { exists: false, content: '' };
      const memoPath = await agentsMemoPath(ports, root);
      if (memoPath === undefined) return { exists: false, content: '' };
      const content = await ports.readTextFile(memoPath);
      // 读不到与空文件是两回事：前者页面说"还没有"，后者是用户自己清空的
      return content === undefined ? { exists: false, content: '' } : { exists: true, content };
    },

    /**
     * 写空间记忆。**路径固定拼成 `<root>/AGENTS.md`**，不接受渲染层传任意路径 ——
     * 接受的话渲染层就能让主进程写盘任意文件。
     */
    /**
     * C3：`refused` 有值时页面**不能**显示"已保存"——三种成因各给一句人话：
     * 没接文件系统、路径闸门拒绝（越界/软链/根目录落进硬拦截目录）、写盘本身失败
     * （EACCES/ENOSPC……）。第三种以前直接把 `ports.writeTextFile` 的 rejection
     * 扔出去，界面上是一次没人接住的 promise rejection——这里补上 try/catch。
     *
     * 失败信息**不回显系统报错原文**：Node 的 fs 报错里带着完整绝对路径
     * （如 `EACCES: permission denied, open '/Users/…/AGENTS.md'`），原样吐给
     * 用户或写进日志都会泄露工作空间路径（这条禁令全项目通用）。
     */
    async writeAgentsMemo(input: {
      readonly id: string;
      readonly content: string;
    }): Promise<WriteAgentsMemoResult> {
      const ports = options.projectPorts;
      const root = rootOf(input.id);
      if (!ports || root === undefined) return { ok: false, refused: NO_PORTS };
      const memoPath = await agentsMemoPath(ports, root);
      if (memoPath === undefined) {
        return { ok: false, refused: '这个空间的目录已经失效或不安全，没法写空间记忆。' };
      }
      try {
        await ports.writeTextFile(memoPath, input.content);
        return { ok: true };
      } catch (err: unknown) {
        const code = err instanceof Error ? (err as NodeJS.ErrnoException).code : undefined;
        options.logger?.warn('desktop.project.memo_write_failed', {
          errorClass: err instanceof Error ? err.name : 'UnknownError',
        });
        const refused =
          code === 'EACCES' || code === 'EPERM'
            ? '没有权限写入这个目录，检查一下访问权限。'
            : code === 'ENOSPC'
              ? '磁盘空间不足，没能保存。'
              : '没能保存空间记忆，稍后再试。';
        return { ok: false, refused };
      }
    },

    /** 首页要渲染的一切，一次给全 */
    async getStartup(): Promise<StartupInfo> {
      const catalog = adapter.catalog();
      const at = now();
      const platform =
        options.platform ??
        (process.platform === 'darwin' ||
        process.platform === 'win32' ||
        process.platform === 'linux'
          ? process.platform
          : 'linux');
      const capability = describeCapability(platform);
      const reviewerAvailable =
        options.approvalsReviewerAvailable ??
        adapter.capabilities?.isUsable('turn/start.approvalsReviewer') ??
        true;
      return Promise.resolve({
        appName: options.appName,
        appVersion: options.appVersion,
        /*
         * 用户名取本机账号。
         *
         * Q1=A 之下没有登录态（identity 服务还没开始），而 01 §5.7 的用户区要一个名字。
         * 取本机账号是唯一诚实的答案：这就是"谁在用这台电脑"。它不出本机（K6）。
         */
        userName: options.userName ?? '本机用户',
        scenarios: (catalog?.scenarios ?? []).map((s) => ({
          id: s.id,
          name: s.name,
          icon: s.icon,
          chips: (s.chips ?? []).map((c) => ({
            label: c.label,
            icon: c.icon,
            prompt: c.prompt,
            requiresFile: c.requiresFile,
          })),
          defaults: {
            modelId: s.model,
            permissionId: s.permissions,
            mode: s.mode,
          },
        })),
        // F4：`allowed:false` 的档位**保留**，由 UI 禁用并给原因
        permissions: (catalog?.permissionProfiles ?? []).map((p) => {
          const packLocked = (options.policyPorts?.status().disabledProfiles ?? []).includes(p.id);
          return {
            id: p.id,
            label: p.id,
            ...(p.description ? { description: p.description } : {}),
            allowed: p.allowed && !packLocked,
          };
        }),
        cases: options.cases ?? [],
        onboarded: readMeta(store.db, ONBOARDED_KEY) === '1',
        /*
         * 工作空间**只有一处真源**：本机 `project_local`（spec D-P1）。
         *
         * 2026-09-07 之前这里是"内核 catalog + meta 里的 JSON 数组"拼起来的，
         * 加上 `thread_projection.cwd` 一共三处 —— 而三处对"有哪些空间"
         * 的回答从来没有对齐过。内核那份现在只是镜像，不供数。
         */
        workspaces: [...projects.list()]
          .sort((a, b) => {
            const recency = (project: ProjectLocalRow) =>
              Math.max(
                project.createdAt,
                ...allThreadsLite()
                  .filter((t) => !t.archived && t.projectId === project.id)
                  .map((t) => t.recencyAt ?? 0),
              );
            return recency(b) - recency(a);
          })
          .map((row) => ({
            id: row.id,
            name: row.name,
            ...(row.roots[0] !== undefined ? { path: row.roots[0] } : {}),
            ...(options.projectPorts && toCard(row, options.projectPorts).rootMissing
              ? { rootMissing: true }
              : {}),
          })),
        tasks: adapter
          .listTasks({})
          .map((t) => store.threads.get(t.threadId))
          .filter((row): row is ProjectionRow => row !== undefined)
          .map((row) => taskRow(row, at)),
        approvalsReviewerAvailable: reviewerAvailable,
        fullAccessAllowed: capability.fullAccessAllowed,
        ...(capability.fullAccessDisabledReason
          ? { fullAccessDisabledReason: capability.fullAccessDisabledReason }
          : {}),
      });
    },

    /* ── 技能 · 连接器（05）───────────────────────────────────────── */

    getCatalog(): Promise<CatalogDataView> {
      return catalogWithKernelSkills();
    },

    async readSkillDetail(input: { readonly path: string }): Promise<SkillDetailContentView> {
      const ports = options.catalogPorts;
      if (!ports) return { ok: false, refused: '这个版本还没有技能目录。' };
      const target = canonicalSkillPath(input.path);
      if (!knownSkillPaths.has(target)) {
        await catalogWithKernelSkills().catch(() => emptyCatalog());
      }
      const allowed = knownSkillPaths.get(target);
      if (!allowed) return { ok: false, refused: '只能查看当前技能目录中的说明文件。' };
      return readSkillDetailContent(ports, allowed);
    },

    async revealSkillPath(input: { readonly path: string }): Promise<void> {
      if (!options.revealPath) throw new Error('这个版本不能在访达中打开技能目录。');
      const target = canonicalSkillPath(input.path);
      if (!knownSkillPaths.has(target)) {
        await catalogWithKernelSkills().catch(() => emptyCatalog());
      }
      const allowed = knownSkillPaths.get(target);
      if (!allowed) throw new Error('只能打开当前技能目录中的文件位置。');
      await options.revealPath(allowed);
    },

    async installSkill(input: InstallSkillInput): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return missingPortsResult();
      return refreshedSkillResult(await installSkill(ports, input));
    },

    async pickSkillFile(): Promise<string | undefined> {
      if (!options.pickSkillFile) throw new Error('此构建没有接技能文件选择器。');
      return options.pickSkillFile();
    },

    async installAttachmentSkill(
      input: InstallAttachmentSkillInput,
    ): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return missingPortsResult();
      if (!options.attachmentText) throw new Error('此构建未接附件登记。');
      const root = await attachmentRoot(input);
      const view = await options.attachmentText
        .status(root, input.attachmentId)
        .catch((error: unknown) => {
          if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
            throw new Error('此附件没有可用的安装副本，请重新添加 SKILL.md 后重试。');
          throw error;
        });
      if (view.name.toLowerCase() !== 'skill.md' || view.state !== 'ready')
        throw new Error('请选择已添加成功的 SKILL.md 附件。');
      const path = await options.attachmentText.source(root, input.attachmentId);
      return refreshedSkillResult(
        await installSkill(ports, {
          kind: 'file',
          path,
          ...(input.acknowledge !== undefined ? { acknowledge: input.acknowledge } : {}),
          ...(input.confirmName !== undefined ? { confirmName: input.confirmName } : {}),
          ...(input.reviewToken !== undefined ? { reviewToken: input.reviewToken } : {}),
        }),
      );
    },

    async uninstallSkill(input: { readonly id: string }): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      if (isHubInstalled('skill', input.id)) {
        return hubResult(() =>
          uninstallHubItem(options.hubPorts!, { kind: 'skill', id: input.id }),
        );
      }
      return refreshedSkillResult(uninstallSkill(ports, input.id));
    },

    async setSkillEnabled(input: {
      readonly path: string;
      readonly name: string;
      readonly enabled: boolean;
      readonly allowImplicitInvocation?: boolean;
    }): Promise<CatalogMutationResult> {
      if (input.allowImplicitInvocation !== undefined) {
        if (!options.catalogPorts) return missingPortsResult();
        return refreshedSkillResult(
          setSkillInvocation(options.catalogPorts, input.path, input.allowImplicitInvocation),
        );
      }
      try {
        const effective = await adapter.setSkillEnabled(input);
        composerSkills.clear();
        const catalog = await catalogWithKernelSkills();
        return {
          ok: effective === input.enabled,
          ...(effective === input.enabled
            ? {}
            : { refused: '技能启停被更高优先级的管理策略覆盖。' }),
          catalog,
        };
      } catch (error: unknown) {
        return {
          ok: false,
          refused: error instanceof Error ? error.message : '没能更新技能状态。',
          catalog: await catalogWithKernelSkills().catch(() => emptyCatalog()),
        };
      }
    },

    async installPluginBundle(input: InstallBundleInput): Promise<CatalogMutationResult> {
      const ports = bundlePorts();
      if (!ports) return missingPortsResult();
      const result = await installBundle(ports, input).catch((error: unknown) => ({
        ok: false,
        refused: error instanceof Error ? error.message : '套件没有安装。',
      }));
      return { ...result, catalog: await catalogWithKernelSkills().catch(() => emptyCatalog()) };
    },

    async uninstallPluginBundle(input: {
      readonly pluginId: string;
    }): Promise<CatalogMutationResult> {
      const ports = bundlePorts();
      if (!ports) return missingPortsResult();
      const result = await uninstallBundle(ports, input.pluginId).catch((error: unknown) => ({
        ok: false,
        refused: error instanceof Error ? error.message : '套件没有卸载。',
      }));
      return { ...result, catalog: await catalogWithKernelSkills().catch(() => emptyCatalog()) };
    },

    /* ── 插件 Hub（13，H1）────────────────────────────────────────── */

    /** 插件页的「刷新」：显式触发（HUB-Q3=B），未登录、开关关着也可以点一次拉一次。 */
    refreshHub(): Promise<CatalogMutationResult> {
      const ports = options.hubPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      return hubResult(() => refreshHub(ports, hubRuntime, 'manual'));
    },

    installHubItem(input: InstallHubInput): Promise<CatalogMutationResult> {
      const ports = options.hubPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      return hubResult(() => installHubItem(ports, input));
    },

    uninstallHubItem(input: HubItemRef): Promise<CatalogMutationResult> {
      const ports = options.hubPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      return hubResult(() => uninstallHubItem(ports, input));
    },

    rollbackHubItem(input: HubItemRef): Promise<CatalogMutationResult> {
      const ports = options.hubPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      return hubResult(() => rollbackHubItem(ports, input));
    },

    /**
     * 「未登录时也获取 EvoWork 精选内容」。打开这个动作本身就是显式授权（Q30 / HUB-Q3=B），
     * 所以打开时顺手拉一次；关上不发任何请求。
     */
    setHubFetchWhenSignedOut(input: { readonly enabled: boolean }): Promise<CatalogMutationResult> {
      const ports = options.hubPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      return hubResult(async () => {
        writeFetchWhenSignedOut(ports, input.enabled);
        if (input.enabled && canAutoFetch(ports)) await refreshHub(ports, hubRuntime, 'auto');
        return { ok: true };
      });
    },

    addConnector(input: AddConnectorInput): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      return Promise.resolve(addConnector(ports, input));
    },

    async trustConnector(input: { readonly id: string }): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return missingPortsResult();
      const result = trustConnectorAction(ports, input.id);
      if (!result.ok) return result;
      await adapter.reloadMcpServers();
      return { ...result, catalog: await catalogWithKernelSkills() };
    },

    async removeConnector(input: { readonly id: string }): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return missingPortsResult();
      if (isHubInstalled('connector', input.id)) {
        return hubResult(() =>
          uninstallHubItem(options.hubPorts!, { kind: 'connector', id: input.id }),
        );
      }
      const result = removeConnectorAction(ports, input.id);
      if (!result.ok) return result;
      await adapter.reloadMcpServers();
      return { ...result, catalog: await catalogWithKernelSkills() };
    },

    async setConnectorToolPolicy(
      input: SetConnectorToolPolicyInput,
    ): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return missingPortsResult();
      const result = setConnectorToolPolicyAction(ports, input);
      if (!result.ok) return result;
      await adapter.reloadMcpServers();
      return { ...result, catalog: await catalogWithKernelSkills() };
    },

    async authorizeConnector(input: { readonly id: string }): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return missingPortsResult();
      if (!options.openExternal) {
        return { ...missingPortsResult(), refused: '这个版本不能打开系统浏览器完成授权。' };
      }
      const connector = readCatalog(ports).connectors.find(
        (candidate) => candidate.id === input.id,
      );
      if (!connector)
        return { ok: false, refused: '没有这个连接器。', catalog: readCatalog(ports) };
      if (!connector.trusted) {
        return { ok: false, refused: '请先信任并启用这个连接器。', catalog: readCatalog(ports) };
      }
      try {
        const response = await adapter.startMcpServerOauthLogin(input.id);
        await options.openExternal(response.authorizationUrl);
        return { ok: true, catalog: await catalogWithKernelSkills() };
      } catch (error: unknown) {
        return {
          ok: false,
          refused: error instanceof Error ? error.message : '没有启动连接器授权。',
          catalog: await catalogWithKernelSkills().catch(() => emptyCatalog()),
        };
      }
    },

    createExpert(input: CreateExpertInput): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      return Promise.resolve(createExpert(ports, input));
    },

    async updateExpertInstructions(
      input: UpdateExpertInstructionsInput,
    ): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return missingPortsResult();
      if (isHubInstalled('expert', input.id)) {
        return {
          ok: false,
          refused: '精选专家暂不支持直接编辑指令。',
          catalog: await catalogWithKernelSkills().catch(() => emptyCatalog()),
        };
      }
      const result = updateExpertInstructions(ports, input);
      return {
        ...result,
        catalog: await catalogWithKernelSkills().catch(() => result.catalog),
      };
    },

    removeExpert(input: { readonly id: string }): Promise<CatalogMutationResult> {
      const ports = options.catalogPorts;
      if (!ports) return Promise.resolve(missingPortsResult());
      if (isHubInstalled('expert', input.id)) {
        return hubResult(() =>
          uninstallHubItem(options.hubPorts!, { kind: 'expert', id: input.id }),
        );
      }
      return Promise.resolve(removeExpert(ports, input.id));
    },

    getMobileCompanionStatus(): Promise<import('../shared/ipc.js').MobileCompanionStatusView> {
      const mobile = options.mobileCompanion;
      if (!mobile) {
        return Promise.resolve({
          relayConfigured: false,
          transportState: 'disconnected',
          pairedDevices: [],
        });
      }
      return Promise.resolve(mobile.getStatus());
    },

    startMobilePairing(): Promise<import('../shared/ipc.js').MobilePairingStartResult> {
      const mobile = options.mobileCompanion;
      if (!mobile || !mobile.relayConfigured) {
        return Promise.resolve({
          ok: false,
          reason: '尚未配置手机中继服务地址（EVOWORK_RELAY_WS_URL）。',
        });
      }
      return mobile.startPairing();
    },

    confirmMobilePairing(input: {
      readonly pairingNonce: string;
      readonly accept: boolean;
    }): Promise<{
      readonly ok: boolean;
      readonly status: import('../shared/ipc.js').MobileCompanionStatusView;
    }> {
      const mobile = options.mobileCompanion;
      if (!mobile) {
        return Promise.resolve({
          ok: false,
          status: { relayConfigured: false, transportState: 'disconnected', pairedDevices: [] },
        });
      }
      return mobile.confirmPairing(input);
    },

    revokePairedMobile(input: { readonly deviceId: string }): Promise<{
      readonly ok: boolean;
      readonly status: import('../shared/ipc.js').MobileCompanionStatusView;
    }> {
      const mobile = options.mobileCompanion;
      if (!mobile) {
        return Promise.resolve({
          ok: false,
          status: { relayConfigured: false, transportState: 'disconnected', pairedDevices: [] },
        });
      }
      return mobile.revokeMobile(input);
    },
  };
}

/** 这个构建没接在线升级模块时的视图：如实说，不给一个点了没反应的按钮 */
function noUpdateHost(): UpdateStatusView {
  return {
    currentVersion: '',
    availability: 'unsupported',
    signedIn: false,
    autoCheck: false,
    phase: 'idle',
    message: '这个版本还没接上在线升级，需要手动下载新版本安装。',
  };
}

export type RendererActions = ReturnType<typeof createRendererActions>;

/**
 * 运行中切到完全访问时可自动处理的审批。
 *
 * 只覆盖完全访问本来就承诺的命令、文件操作与 **MCP 工具调用**。追问、连接器表单与独立的权限申请
 * 仍交给用户，避免把“完全访问本机”扩大成“替用户回答任何问题”。
 */
export function fullAccessApprovalReply(approval: PendingApproval): ApprovalReply | undefined {
  if (approval.unattended) return undefined;
  /*
   * 内核的 MCP 工具审批（`mcpToolApproval`：空表单 + `codex_approval_kind = "mcp_tool_call"`）是一次
   * **动作**审批，和命令同类，不是连接器要用户回答的表单。完全访问原本是 `never`，内核自己就放行它们；
   * 改成 granular 之后内核只在 `never` 时放行（`codex-mcp/src/mcp/mod.rs` 的
   * `mcp_permission_prompt_is_auto_approved`），2026-10-05 真窗口 E2E 里电脑操控的写动作于是在
   * 完全访问下照样弹卡（12 §7.3 说这一档可跳过普通写审批）。
   * 连接器自己的表单 —— 包括电脑操控的内容告知与应用准入 —— 不是这一种，仍交给用户。
   */
  if (approval.kind === 'mcp') {
    return mcpToolApproval(approval.params) ? { decision: 'accept' } : undefined;
  }
  if (approval.kind !== 'command' && approval.kind !== 'fileChange') return undefined;
  /*
   * **删除不代答**：完全访问承诺的是「删除文件前仍会问你一次」（10 §2.4，2026-09-28 修订）。
   * 内核在完全访问下为删除类规则发来的审批，正是为了让用户看见 —— 这里一放行就白问了。
   * 第一版正是这样：E2E 里内核问了、宿主替用户点了允许，文件没了，界面上一张卡都没出现。
   */
  const command = typeof approval.params.command === 'string' ? approval.params.command : '';
  if (approval.kind === 'command' && analyzeCommand(command).dimensions.includes('deletes')) {
    return undefined;
  }
  if (approval.fileChanges?.some((change) => change.kind === 'delete')) return undefined;
  // 逐次放行而不是写入内核的 session 级永久 grant：用户随后切回“请求批准”时，
  // 新到达的动作必须重新询问，不能被一次旧的完全访问选择继续放行。
  return { decision: 'accept' };
}

/**
 * 历史条目一律标成已完成。
 *
 * 刷新后从 `thread/items/list` 读出来的推理条目没有 `item/started→completed`
 * 的墙钟时间，渲染层据此说「推理过程」而不是永远停在「思考中…」。
 */
export function toHistoryItem(item: ThreadItem): RenderItemView {
  return { ...normalizeThreadItem(item), completed: true };
}

/** 非活动任务中没有收尾的工具只能说明已中断，不能继续显示“进行中”。 */
function toTaskHistoryItem(item: ThreadItem, stopped: boolean): RenderItemView {
  const view = toHistoryItem(item);
  return view.status === 'inProgress'
    ? stopped
      ? { ...view, status: 'interrupted', interrupted: true }
      : { ...view, completed: false }
    : view;
}

/** 快显缓存 → 能画出来的条目。摘要不是正文副本（09 §4.2），只在权威列表失败时用。 */
export function digestToRenderItem(entry: ItemDigestEntry): RenderItemView {
  const summary = entry.summary ?? '';
  if (entry.itemType === 'userMessage') {
    return {
      id: entry.itemId,
      type: 'userMessage',
      completed: true,
      content: [{ type: 'text', text: summary }],
    };
  }
  if (entry.itemType === 'agentMessage') {
    return { id: entry.itemId, type: 'agentMessage', completed: true, text: summary };
  }
  return {
    id: entry.itemId,
    type: entry.itemType,
    completed: true,
    ...(summary !== '' ? { summary } : {}),
  };
}

/* ─────────────────── 三个页面的行翻译（纯函数，单独可测）─────────────────── */

/** 路径的最后一段。不用 `node:path` 是因为这几个函数也被渲染层的测试直接调 */
function basename(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return cut < 0 ? path : path.slice(cut + 1);
}

function dirname(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return cut <= 0 ? '/' : path.slice(0, cut);
}

function resolveWithinRoot(root: string, path: string): string {
  return (/^[a-z]:[\\/]|^\\\\/i.test(root) ? win32 : posix).resolve(root, path);
}

/** 扩展名（不含点）。没有扩展名返回 undefined —— 不编一个空串当"有扩展名" */
function extensionOf(path: string): string | undefined {
  const name = basename(path);
  const cut = name.lastIndexOf('.');
  return cut > 0 ? name.slice(cut + 1).toLowerCase() : undefined;
}

const PREVIEW_TEXT_BYTES = 1_000_000;
/** 图片/PDF 也以内存 data URL 预览；统一封顶，拒绝无界读盘。 */
const PREVIEW_FILE_BYTES = 25_000_000;

export const VIDEO_MIME: Readonly<Record<string, string | undefined>> = Object.freeze({
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
});

/** 本机文件预览：只读受信路径，HTML 由渲染层放进无脚本 sandbox。 */
export function previewFromBytes(path: string, name: string, bytes: Uint8Array): FilePreviewView {
  const extension = extensionOf(path) ?? '';
  const slice = bytes.subarray(0, PREVIEW_TEXT_BYTES);
  const truncated = bytes.byteLength > slice.byteLength;
  if (extension === 'html' || extension === 'htm') {
    return {
      name,
      kind: 'html',
      content: new TextDecoder('utf-8').decode(slice),
      ...(truncated ? { truncated: true } : {}),
    };
  }
  const imageMime: Readonly<Record<string, string | undefined>> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
  };
  const mime = imageMime[extension];
  if (mime) {
    return {
      name,
      kind: 'image',
      content: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`,
    };
  }
  if (extension === 'pdf') {
    return {
      name,
      kind: 'pdf',
      content: `data:application/pdf;base64,${Buffer.from(bytes).toString('base64')}`,
    };
  }
  if (
    [
      'txt',
      'md',
      'markdown',
      'json',
      'csv',
      'tsv',
      'js',
      'jsx',
      'ts',
      'tsx',
      'css',
      'scss',
      'py',
      'rs',
      'go',
      'java',
      'xml',
      'yaml',
      'yml',
      'toml',
      'sql',
      'sh',
    ].includes(extension)
  ) {
    return {
      name,
      kind:
        extension === 'md' || extension === 'markdown'
          ? 'markdown'
          : extension === 'txt'
            ? 'text'
            : 'source',
      content: new TextDecoder('utf-8').decode(slice),
      ...(!['md', 'markdown', 'txt'].includes(extension) ? { language: extension } : {}),
      ...(truncated ? { truncated: true } : {}),
    };
  }
  return {
    name,
    kind: 'unsupported',
    message: '这种文件暂不支持内嵌预览，可以用系统应用打开。',
  };
}

/**
 * `automation_run` 行 → 执行历史行（07 §5）。
 *
 * **跳过与漏跑分开**：`SKIPPED` 是策略生效（关机不执行、并发已满），
 * `MISSED` 是真的漏了。两者归一类的话，关机一夜漏跑 3 次看起来像"失败 3 次"，
 * 用户会去查任务本身，而那里什么问题都没有。
 */
export function toRunView(
  raw: Record<string, unknown>,
): AutomationsDataView['runs'][string][number] {
  const num = (k: string): number | undefined =>
    typeof raw[k] === 'number' ? (raw[k] as number) : undefined;
  const str = (k: string): string | undefined =>
    typeof raw[k] === 'string' ? (raw[k] as string) : undefined;
  const status = str('status') ?? str('run_status') ?? 'RUNNING';
  return {
    id: String(raw.id ?? ''),
    fireTime: num('fireTime') ?? num('fire_time') ?? 0,
    status: (['RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'MISSED'] as const).includes(
      status as never,
    )
      ? (status as 'RUNNING')
      : 'RUNNING',
    trigger: str('trigger') ?? 'schedule',
    ...((str('skipReason') ?? str('skip_reason'))
      ? { skipReason: str('skipReason') ?? str('skip_reason') }
      : {}),
    ...((str('failureClass') ?? str('failure_class'))
      ? { failureClass: str('failureClass') ?? str('failure_class') }
      : {}),
    ...((num('originalFireTime') ?? num('original_fire_time'))
      ? { originalFireTime: num('originalFireTime') ?? num('original_fire_time') }
      : {}),
    ...((num('durationMs') ?? num('duration_ms'))
      ? { durationMs: num('durationMs') ?? num('duration_ms') }
      : {}),
    ...((num('tokenUsage') ?? num('token_usage'))
      ? { tokenUsage: num('tokenUsage') ?? num('token_usage') }
      : {}),
    ...((num('artifactCount') ?? num('artifact_count'))
      ? { artifactCount: num('artifactCount') ?? num('artifact_count') }
      : {}),
    ...((str('threadId') ?? str('thread_id'))
      ? { threadId: str('threadId') ?? str('thread_id') }
      : {}),
    ...((str('errorSummary') ?? str('error_summary'))
      ? { errorSummary: str('errorSummary') ?? str('error_summary') }
      : {}),
  };
}

/**
 * `audit_log` 行 → 审计页的一行。
 *
 * **逐字段挑，不整体展开**：页面与导出用的是同一份数据，而导出会让它离开这台电脑。
 * `{...raw}` 会把表里任何新增列原样带出去 —— 而 10 §6 的承诺是"不含正文"。
 */
export function toAuditView(raw: Record<string, unknown>): AuditDataView['records'][number] {
  const num = (k: string): number | undefined =>
    typeof raw[k] === 'number' ? (raw[k] as number) : undefined;
  const str = (k: string): string | undefined =>
    typeof raw[k] === 'string' ? (raw[k] as string) : undefined;
  const keys = [
    'threadId',
    'turnId',
    'itemId',
    'toolName',
    'actionSummary',
    'pathKind',
    'pathDigest',
    'networkTarget',
    'approvalResult',
    'decidedBy',
    'guardianRisk',
  ] as const;
  const optional: Record<string, string> = {};
  for (const k of keys) {
    const v = str(k);
    if (v !== undefined) optional[k] = v;
  }
  return {
    id: String(raw.id ?? ''),
    occurredAt: num('occurredAt') ?? 0,
    action: str('action') ?? 'unknown',
    ...optional,
    ...(num('exitCode') !== undefined ? { exitCode: num('exitCode') } : {}),
    ...(num('tokenUsage') !== undefined ? { tokenUsage: num('tokenUsage') } : {}),
  };
}

/**
 * `PendingApproval` → 审批卡视图（10 §3.2）。
 *
 * 适配层刻意把 `params` 原样带过来（它不知道 UI 要画什么），翻译在这里做。
 * **`reason` 缺失时不编一个** —— 审批卡自己会显式说明"没有给出原因"，
 * 而这正是我们希望在内核少给字段时看到的表现。
 */
/**
 * `ToolRequestUserInputParams.questions[]` → 审批卡的问题列表。
 *
 * **全部带过去，不是只带第一个**：内核发的是数组，回复也要按问题 id 归位。
 * 只画第一个的话，用户看不到第二个问题，工具收到一份残缺的 answers，
 * 而两边都不报错。
 *
 * `ToolRequestUserInputOption` 是 `{ label, description }` —— **没有 id**，
 * 选项的身份就是 `label`，回答也是按字符串回去的
 * （`ToolRequestUserInputAnswer { answers: string[] }`）。
 *
 * `header` 是一行短标签，卡片没有放它的位置，先不显示 ——
 * 也不拼进问题正文，拼出来的是一句谁都没写过的话。
 */
function toUserInputQuestionView(params: Record<string, unknown>): {
  questions?: {
    id: string;
    question: string;
    options?: { label: string }[];
    isSecret?: boolean;
  }[];
} {
  const raw = Array.isArray(params.questions)
    ? (params.questions as readonly Record<string, unknown>[])
    : [];
  const questions = raw
    .filter((q) => typeof q.id === 'string' && q.id !== '')
    .map((q) => {
      const options = Array.isArray(q.options)
        ? (q.options as readonly Record<string, unknown>[])
            .filter((option) => typeof option.label === 'string' && option.label !== '')
            .map((option) => ({ label: option.label as string }))
        : [];
      return {
        id: q.id as string,
        question: typeof q.question === 'string' ? q.question : '',
        ...(options.length > 0 ? { options } : {}),
        ...(q.isSecret === true ? { isSecret: true } : {}),
      };
    });
  return questions.length > 0 ? { questions } : {};
}

function permissionPathLabel(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object') return undefined;
  const path = raw as Record<string, unknown>;
  if (typeof path.path === 'string') return path.path;
  if (path.type === 'glob_pattern' && typeof path.pattern === 'string') return path.pattern;
  if (path.type !== 'special' || !path.value || typeof path.value !== 'object') return undefined;
  const value = path.value as Record<string, unknown>;
  if (typeof value.kind !== 'string') return undefined;
  const labels: Record<string, string> = {
    root: '文件系统根目录',
    minimal: '最小系统路径集',
    project_roots: '项目根目录',
    current_working_directory: '项目根目录',
    tmpdir: '系统临时目录',
    slash_tmp: '/tmp',
  };
  const base =
    value.kind === 'unknown' && typeof value.path === 'string'
      ? value.path
      : (labels[value.kind] ?? value.kind);
  return value.subpath ? `${base} / ${value.subpath}` : base;
}

function extractPermissionsScope(params: Record<string, unknown>): {
  readonly paths?: readonly { readonly path: string; readonly access: string }[];
  readonly networkTargets?: readonly string[];
} {
  const permissions = params.permissions;
  if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) return {};
  const profile = permissions as Record<string, unknown>;
  const paths: { readonly path: string; readonly access: string }[] = [];
  const seenPaths = new Set<string>();
  const pushPath = (path: string, access: string) => {
    const key = `${access}:${path}`;
    if (!path || seenPaths.has(key)) return;
    seenPaths.add(key);
    paths.push({ path, access });
  };
  const fs = profile.fileSystem;
  if (fs && typeof fs === 'object' && !Array.isArray(fs)) {
    const fsObj = fs as Record<string, unknown>;
    if (Array.isArray(fsObj.entries)) {
      for (const rawEntry of fsObj.entries) {
        if (!rawEntry || typeof rawEntry !== 'object') continue;
        const entry = rawEntry as Record<string, unknown>;
        const access = { read: '读取', write: '写入', deny: '禁止' }[String(entry.access)];
        const path = permissionPathLabel(entry.path);
        if (path && access) pushPath(path, access);
      }
    } else {
      if (Array.isArray(fsObj.read)) {
        for (const item of fsObj.read) if (typeof item === 'string') pushPath(item, '读取');
      }
      if (Array.isArray(fsObj.write)) {
        for (const item of fsObj.write) if (typeof item === 'string') pushPath(item, '写入');
      }
    }
  }
  const networkTargets: string[] = [];
  const network = profile.network;
  if (network && typeof network === 'object' && !Array.isArray(network)) {
    const netObj = network as Record<string, unknown>;
    if (Array.isArray(netObj.hosts)) {
      for (const host of netObj.hosts)
        if (typeof host === 'string' && host) networkTargets.push(host);
    } else if (netObj.enabled === true) {
      networkTargets.push('互联网访问');
    }
  }
  return {
    ...(paths.length > 0 ? { paths } : {}),
    ...(networkTargets.length > 0 ? { networkTargets } : {}),
  };
}

export function toApprovalView(
  approval: PendingApproval,
  allowAcceptForSession: boolean,
  now: number,
): ApprovalView {
  const p = approval.params;
  const str = (key: string): string | undefined =>
    typeof p[key] === 'string' ? (p[key] as string) : undefined;
  /*
   * 文件清单来自 `approval.fileChanges`（适配层按 itemId 反查的），
   * **不是 `params.changes`** —— 内核的审批 RPC 根本不带那个字段
   * （`bespoke_event_handling.rs:641-652` 转换时丢掉了）。
   * 读那里的结果是卡片永远说「将改动 0 个文件」。
   *
   * `undefined` 原样传下去：它是"没查到"，和"零个文件"是两回事。
   */
  const changes = approval.fileChanges?.map((change) => ({
    path: change.path,
    ...(change.kind ? { kind: change.kind } : {}),
    ...(change.outsideWorkspace ? { outsideWorkspace: true } : {}),
    ...(change.movePath ? { movePath: change.movePath } : {}),
  }));

  /*
   * 命令审批的「为什么需要确认」与「影响范围」（10 §3.2，必填）。内核的危险命令启发式
   * **不给理由**，卡片于是写着「执行内核没有给出理由 —— 建议先拒绝」—— 2026-09-28
   * 外部测试里那张卡要删的只是模型自己刚写的临时脚本。理由的取舍见 `commandApprovalRationale`。
   */
  /*
   * 内核自己发起的 MCP 工具审批（空表单 + `codex_approval_kind = "mcp_tool_call"`）按一张
   * 「需要你确认」的审批卡画：影响 · 范围 · 原因 + 允许这一次。当成 elicitation 表单画的话，
   * 它是「此授权表单暂不支持，无法批准」—— 2026-10-05 真窗口 E2E 跑出来的那张批不了的卡。
   */
  const meta =
    approval.kind === 'mcp' && mcpToolApproval(p) && p._meta && typeof p._meta === 'object'
      ? (p._meta as Record<string, unknown>)
      : undefined;
  const toolApproval = meta
    ? (() => {
        const described = describeMcpToolApproval({
          server: str('serverName') ?? '未知连接器',
          message: p.message,
          toolTitle: meta.tool_title,
          toolDescription: meta.tool_description,
          call: approval.mcpToolCall,
        });
        return {
          impact: described.impact,
          reason: described.reason,
          toolCall: { scope: described.scope },
        };
      })()
    : undefined;

  const command = str('command');
  const rationale =
    approval.kind === 'command' && str('kind') !== 'writeStdin' && command !== undefined
      ? commandApprovalRationale(command, str('reason'))
      : undefined;
  const permissionsScope = approval.kind === 'permissions' ? extractPermissionsScope(p) : undefined;
  const reason = rationale?.reason ?? str('reason');
  // 删除命令不给「本次任务内都允许」—— 与文件改动里的删除同一条（10 §3.3：不可逆的不一键放开）
  const acceptForSession =
    allowAcceptForSession && !(rationale?.dimensions.includes('deletes') ?? false);

  return {
    id: approval.id,
    kind: approval.kind,
    threadId: approval.threadId,
    ...(reason !== undefined ? { reason } : {}),
    ...(permissionsScope?.paths ? { paths: permissionsScope.paths } : {}),
    ...(permissionsScope?.networkTargets
      ? { networkTargets: permissionsScope.networkTargets }
      : {}),
    ...(rationale ? { impact: rationale.impact } : {}),
    ...(command !== undefined ? { command } : {}),
    /*
     * `CommandExecutionApprovalKind = "command" | "writeStdin"`：后者是**往一个
     * 已经在跑的进程的 stdin 里写东西**，不是启动一条命令。以前一律按「将运行一条
     * 本机命令」呈现 —— 描述错了的审批，用户点的是一个他没看懂的东西。
     */
    ...(str('kind') === 'writeStdin' ? { commandKind: 'writeStdin' as const } : {}),
    ...(str('cwd') !== undefined ? { cwd: str('cwd') } : {}),
    ...(str('question') !== undefined ? { question: str('question') } : {}),
    /*
     * 追问的字段是 **`questions[]`**，不是 `question`
     * （`v2/item.rs:1744-1753`：`ToolRequestUserInputParams { questions, is_blocking, ... }`）。
     * 读错的表现是卡片标题写着「需要你回答」、下面**一个字都没有**，
     * 选项也不出现 —— 用户只能对着一个空框猜。
     *
     * 只取第一个：卡片当前就只画一个问题。多问题得先改卡，不能在这里把它们拼成一段话。
     */
    ...(approval.kind === 'userInput' ? toUserInputQuestionView(p) : {}),
    ...(toolApproval ? toolApproval : {}),
    ...(approval.kind === 'mcp' && !toolApproval
      ? {
          question: str('message') ?? '连接器请求授权',
          options: (elicitationChoice(p)?.options ?? []).map((id) => ({
            id,
            label:
              (
                {
                  task: '仅本次任务',
                  always: '始终允许此应用',
                  deny: '不允许',
                  enable: '继续并启用',
                  confirm: '确认本次动作',
                  research_task: '本任务允许公开网页研究',
                  resume_browser: '继续执行',
                } as Record<string, string>
              )[id] ?? id,
          })),
        }
      : {}),
    ...(changes ? { changes } : {}),
    allowAcceptForSession: acceptForSession,
    waitedMs: Math.max(0, now - approval.receivedAtMs),
    unattended: approval.unattended,
  };
}
