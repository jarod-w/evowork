import { FollowUpStore, type FollowUpResult } from '@evowork/store';
import { commandRunsBundledScript } from './hook-command.js';
import { createMemoryImporter } from './memory-import.js';
import {
  createMemoryTextImporter,
  type MemoryTextInput,
  type MemoryTextRecord,
} from './memory-text-import.js';
import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { workspaceRootRefusal } from '@evowork/policy';
/**
 * 适配层的语义化 API（09 §3.1）。
 *
 * 前端只调这里，不调 app-server —— 这是 K2 的执行方式。四条职责逐条落在下面的方法上：
 * 收敛实验方法、展开 EvoWork 概念、合并数据源、降级与兜底。
 *
 * ## 一处对文档的修订：筛选的第 ② 步（04 §3.4）
 *
 * 04 §3.4 的实现要点写「先在 sqlite 里按条件查出 thread_id 列表，再用 `thread/list` 拉取
 * 这批的权威元数据」。**`thread/list` 没有"按 id 过滤"的参数**（F8 的参数清单里没有），
 * 所以这一步做不到。实际可行的两条路：
 *
 *   ① 对**当前可见页**（≤30 条）逐个 `thread/read` 拉权威字段 —— 有界，且只在筛选生效时发生；
 *   ② 依赖定期对账（启动 + 每 10 分钟一次 `thread/list?useStateDbOnly`）把 title/cwd 刷新。
 *
 * 这里两条都做：列表先用投影表**立刻**渲染（04 §9 的 <300ms），再对可见页做 ① 校正。
 * 已按 CLAUDE.md §9 回写 04 §3.4。
 */
import {
  ERROR_CODE,
  EXPERIMENTAL_METHOD,
  JsonRpcCallError,
  TransportClosedError,
  METHOD,
  fileChangeKind,
  fileChangeMovePath,
  type FileUpdateChange,
  type ExperimentalFeature,
  type FuzzyFileSearchResponse,
  type McpServerOauthLoginResponse,
  type McpServerStatusListResponse,
  type PermissionProfileSummary,
  type PluginListResponse,
  type ProjectCreateParams,
  type ProjectDeleteParams,
  type ProjectUpdateParams,
  type SkillsListResponse,
  type Thread,
  type ThreadGoal,
  type ThreadGoalStatus,
  type ThreadItem,
  type ThreadItemEntry,
  type ThreadItemsListResponse,
  type ThreadListResponse,
  type ThreadReadResponse,
  type ThreadResumeResponse,
  type ThreadSearchOccurrence,
  type ThreadStartResponse,
  type Turn,
  type TurnStartResponse,
  type UserInput,
} from '@evowork/protocol';
import { errorFields, type Logger } from '@evowork/logging';
import {
  readMeta,
  writeMeta,
  type ProjectionRow,
  type Store,
  type ThreadFilter,
  type TitleSource,
} from '@evowork/store';

import {
  assertDegradationCoverage,
  CapabilityRegistry,
  type CapabilityReport,
} from './capabilities.js';
import { createEventRouter, isContextOverflow, type SideEffect, type UiEvent } from './events.js';
import { createContextRecovery } from './context-recovery.js';
import {
  createApprovalRouter,
  type ApprovalFileChange,
  type ApprovalReply,
  type McpToolCallRef,
  type PendingApproval,
} from './approvals.js';
import { KernelSession, type KernelSessionOptions, type SessionNotice } from './session.js';
import {
  BUILTIN_SCENARIOS,
  expandTurnStart,
  resolveModeId,
  assertModeSendable,
  MODES,
  type ComposerOverrides,
  type ModeId,
  type Scenario,
} from './scenario.js';
import { deriveTaskTitle } from './title.js';
import { DISABLE_SYSTEM_SKILLS_CONFIG } from './identity.js';

/**
 * 工作空间（第 5 节的映射表：EvoWork 的「空间」= 内核的 Project + cwd）。
 *
 * 只留 UI 真正要的三项。内核的 `Project` 还有 metadata / position / 两个时间戳，
 * 全量转发等于把一个实验方法的形状钉在 Composer 上（K2 的收敛职责）。
 */
export interface Workspace {
  readonly id: string;
  readonly name: string;
  /** 第一个 root 的绝对路径。任务在这个目录里跑（`turn/start` 的 cwd） */
  readonly path: string | null;
}

/** `project/list` 的响应形状里我们真正读的那部分（`v2/project.rs:22-35`）。 */
interface RawProject {
  readonly id: string;
  readonly name: string;
  readonly roots?: readonly { readonly path?: string }[];
}

/**
 * `Project` → `Workspace`。
 *
 * **只取第一个 root**：内核允许一个 project 有多个根，而 `turn/start` 只收一个 cwd。
 * 多根时取第一个是唯一不会静默出错的选择 —— 其余的根在 UI 上没有表达方式，
 * 猜一个"最合适的"会让任务跑在用户没预期的目录里。
 */
function toWorkspace(project: RawProject): Workspace {
  return {
    id: project.id,
    name: project.name,
    path: project.roots?.[0]?.path ?? null,
  };
}

export interface Catalog {
  readonly permissionProfiles: readonly PermissionProfileSummary[];
  readonly experimentalFeatures: readonly ExperimentalFeature[];
  readonly scenarios: readonly Scenario[];
  readonly modes: readonly (typeof MODES)[ModeId][];
  /**
   * 可选的工作空间。**`project/list` 不可用时是空数组，不是缺字段** ——
   * 前端据此渲染"还没有工作空间"的说明，而不是一个空白下拉
   * （2026-09-06 用户报的「点选择工作空间不能正常显示」正是空下拉）。
   */
  readonly workspaces: readonly Workspace[];
}

export interface TaskListItem {
  readonly threadId: string;
  readonly title: string | null;
  readonly status: ProjectionRow['derived_status'];
  readonly cwd: string | null;
  readonly updatedAt: number | null;
  readonly artifactCount: number;
  readonly fromAutomation: boolean;
}

export interface TaskSearchResult {
  readonly threadId: string;
  readonly snippet: string;
}

export interface QueuedInput {
  readonly id: string;
  readonly input: readonly UserInput[];
}

/** 设置页消费的记忆状态。内容本身仍由内核管理，不越过 K2 读取生成文件。 */
export interface MemorySettings {
  readonly enabled: boolean;
  readonly version: 'v1' | 'v2';
  readonly useMemories: boolean;
  readonly generateMemories: boolean;
  readonly disableOnExternalContext: boolean;
  readonly extractModel?: string | undefined;
  readonly consolidationModel?: string | undefined;
  readonly statusSupported: boolean;
  readonly resetSupported: boolean;
  readonly taskModeSupported: boolean;
  readonly consolidatedThreads: number;
  readonly ready: boolean;
}

export type { ThreadGoal, ThreadGoalStatus, ThreadSearchOccurrence };

export interface AdapterOptions {
  readonly bindAuditTurn?: (thread: string, kernelTurn: Promise<string>, receipt: string) => void;
  readonly auditSubmission?: (thread: string, turn: string, text: string) => Promise<string>;
  readonly deliveryTimeoutMs?: number;
  readonly validateCwd?: (cwd: string) => Promise<string>;
  readonly store: Store;
  /** 由宿主提供的只读技能根；握手后注册，内核重启时自动重放。 */
  readonly skillRoots?: readonly string[];
  /**
   * 解析当前工作目录下用户已启用且允许自动调用的自定义/项目技能名。
   * 注入为普通任务的偏好技能，避免被同类的随包内置技能抢单。
   */
  readonly resolvePreferredSkills?: (cwd: string) => Promise<readonly string[]>;
  /**
   * 宿主写进 `$CODEX_HOME/hooks.json` 的策略 hook。给了才会在握手后信任它们
   * （配置层的 hook 不被信任就不会跑）—— 见 `trustBundledHooks`。
   * `sourcePaths` 给同一个文件的几种写法（原路径 + realpath）：macOS 的临时目录在
   * `/var`，内核那边可能是 `/private/var`。
   */
  readonly bundledHooks?: {
    readonly sourcePaths: readonly string[];
    readonly commands: readonly string[];
  };
  /**
   * 会话参数。**适配层自己建 session**，不接受外部传入一个建好的。
   *
   * 这是被测试逼出来的设计：早先版本允许两条构造路径（传 session 或传 sessionOptions），
   * 而 `onNotice`、未识别通知记录、崩溃恢复钩子这三样只在"适配层自己建"的那条路上接线。
   * 于是外部传入 session 时，R2 雷达与"内核已重启"提示会**静默失效** ——
   * 两条路径里有一条缺功能，比只有一条能力弱的路径危险得多。
   */
  readonly sessionOptions: Omit<
    KernelSessionOptions,
    'recover' | 'onNotice' | 'onUnhandledNotification'
  >;
  readonly logger?: Logger;
  readonly onUiEvent?: (event: UiEvent) => void;
  readonly onSideEffect?: (effect: SideEffect) => void;
  readonly onNotice?: (notice: SessionNotice) => void;
  readonly onDegrade?: (report: CapabilityReport) => void;
  readonly onPendingApprovalsChanged?: (pending: readonly PendingApproval[]) => void;
  /** 审批交给谁（UI）。不提供时一律 decline —— 没人能确认时选择不做 */
  readonly askApproval?: (approval: PendingApproval) => Promise<ApprovalReply>;
  readonly scenarios?: readonly Scenario[];
  readonly readInstructions?: (file: string) => string | undefined;
  /**
   * 产品身份底稿，原样传给 `thread/start.baseInstructions`（F25）。
   *
   * 缺它时内核自带的「Codex CLI」底稿原样漏出来，而这条路径上不会报错。
   * 宿主从 `config/prompts/base-instructions.md` 读；测试传一句短的即可。
   */
  readonly baseInstructions?: string;
  readonly now?: () => number;
  /** 每页拉多少条权威元数据（第 ② 步的上界） */
  readonly authoritativePageSize?: number;
}

export const NO_AVAILABLE_MODEL_MESSAGE =
  '没有可用模型。请先在「设置 → 模型」添加或启用一个模型，再开始任务。';

function requireResolvedModel(model: string | undefined): string {
  const resolved = model?.trim();
  if (!resolved) throw new Error(NO_AVAILABLE_MODEL_MESSAGE);
  return resolved;
}

/**
 * 这个路径在不在任务的工作空间里（10 §3.3：外面的要标注并排最前）。
 *
 * 路径比较只看前缀，不解析符号链接：审批卡是**提示**不是闸门，
 * 真正的拦截在 `services/policy` 的三级路径策略里。宁可多标一个「工作空间之外」，
 * 也不能因为解析失败就当它在里面。
 */
function isOutsideWorkspace(path: string, cwd: string | undefined): boolean {
  if (!cwd) return false; // 不知道工作空间在哪就不作论断
  const root = cwd.endsWith('/') ? cwd : `${cwd}/`;
  return path !== cwd && !path.startsWith(root);
}

/**
 * 回合在我们发出中断请求的路上自己结束了。
 *
 * 内核把这一种和「参数不合法」一起归进 -32600（`turn_processor.rs:1619`），
 * 只能靠 message 区分；那句文案是内核里写死的常量，不含正文。
 * 认不出来时**宁可报错**：把真实故障当成"已经停了"，表现就是点停止没反应。
 */
function isTurnAlreadyOver(err: unknown): boolean {
  return (
    err instanceof JsonRpcCallError &&
    err.code === ERROR_CODE.invalidRequest &&
    err.rpcMessage.includes('no active turn to interrupt')
  );
}

export function createAdapter(options: AdapterOptions) {
  const checkedCwd = async (cwd: string | null | undefined): Promise<string> => {
    if (!cwd || !isAbsolute(cwd)) throw new Error('任务必须指定有效的绝对工作目录。');
    const refusal = workspaceRootRefusal(cwd, homedir());
    if (refusal?.kind === 'too-broad') throw new Error(refusal.reason);
    return options.validateCwd ? options.validateCwd(cwd) : cwd;
  };
  const taskCwd = async (threadId: string, override?: string): Promise<string> => {
    const cwd = store.threads.get(threadId)?.cwd ?? ephemeralThreads.get(threadId)?.cwd;
    if (override && cwd && override !== cwd)
      throw new Error('任务工作目录已固定，换项目请新建任务。');
    return checkedCwd(cwd);
  };

  // 启动即检查「每个实验方法都有降级路径」——缺一条就等于给未来留一次白屏
  assertDegradationCoverage();

  const { store, logger } = options;
  const now = options.now ?? (() => Date.now());
  const scenarios = options.scenarios ?? BUILTIN_SCENARIOS;
  const capabilities = new CapabilityRegistry((report) => options.onDegrade?.(report));
  /**
   * 「旁聊」对应的 ephemeral fork 只存在于当前内核进程，不能走持久任务的
   * read/delete/list 协议。缓存 fork 响应既让打开动作有明确分流，也避免它混进投影表。
   */
  const ephemeralThreads = new Map<string, Thread>();
  const ephemeralThreadIds = new Set<string>();
  /**
   * 每个任务当前在跑的回合 id。中断必须带它（见 `interrupt`），而协议里唯一会说出
   * 这个 id 的地方就是 `turn/started` 通知 —— 不在这里接住，点「停止」时就无从谈起。
   */
  const activeTurns = new Map<string, string>();
  const threadRevisions = new Map<string, number>();
  // 仅受信桌面入口本次 turn/start 的来源；不持久化、不继承到内核自动续跑。
  const desktopTurns = new Map<string, string>();
  async function auditMetadata(thread: string, id: string | undefined, text: string | undefined) {
    if (!options.auditSubmission || text === undefined) return {};
    const receipt = await options.auditSubmission(thread, id ?? randomUUID(), text);
    return { responsesapiClientMetadata: { evowork_audit: receipt } };
  }

  async function startDesktopTurn(
    threadId: string,
    params: unknown,
    interactive = false,
    timeoutMs?: number,
  ): Promise<TurnStartResponse> {
    await goalStopTasks.get(threadId);
    if (session.phase !== 'ready')
      throw new TransportClosedError('执行内核尚未恢复，请稍后继续任务');
    try {
      const started = session.peer.request<TurnStartResponse>(METHOD.turnStart, params, timeoutMs);
      const receipt = (params as { responsesapiClientMetadata?: { evowork_audit?: string } })
        .responsesapiClientMetadata?.evowork_audit;
      if (receipt)
        options.bindAuditTurn?.(
          threadId,
          started.then((result) => result.turn.id),
          receipt,
        );
      const response = await started;
      if (interactive && response.turn.status === 'inProgress')
        desktopTurns.set(threadId, response.turn.id);
      return response;
    } catch (error) {
      desktopTurns.delete(threadId);
      throw error;
    }
  }
  /**
   * `fileChange` item 的改动清单，按 itemId 记着，给文件改动审批卡反查用。
   *
   * 内核的审批 RPC **只给 id 不给清单**，要求客户端自己从 item 流里找回来
   * （`tui/src/app/file_change_approvals.rs:1-5` 把这件事写成了注释）。
   * item 先到、审批后到，所以这里只需要记住最近的那些。
   *
   * **只留 path / kind / 是否在工作空间外，`diff` 在入口就丢掉** ——
   * 卡片不画正文，而丢掉它意味着文件内容根本不进审批链路（Q14），
   * 缓存也从"几 MB 的 diff"变成"每条几十字节"。
   */
  const fileChangeItems = new Map<
    string,
    { readonly threadId: string; readonly turnId?: string; readonly changes: ApprovalFileChange[] }
  >();
  /**
   * 正在进行的 `mcpToolCall`（itemId → 哪个任务、哪个连接器、调的什么），给内核的 MCP 工具审批卡认回
   * 「要批的是哪一次调用」。内核先发 `item/started`、后发审批（见 `PendingApproval.mcpToolCall`），
   * 调用结束（`item/completed`）或回合结束就扔掉。参数原样留着：审批卡要说清会发送哪些数据（12 §7.4）。
   */
  const inFlightMcpCalls = new Map<
    string,
    {
      readonly threadId: string;
      readonly turnId?: string;
      readonly server: string;
      readonly tool: string;
      readonly arguments: unknown;
    }
  >();
  /** 上限只为兜底：正常路径上 `turn-completed` 就清了。超了按插入序扔最老的。 */
  const FILE_CHANGE_CACHE_CAP = 512;

  function rememberFileChanges(event: {
    readonly threadId: string;
    readonly turnId?: string;
    readonly item: ThreadItem;
  }): void {
    if (event.item.type !== 'fileChange') return;
    const raw = (event.item as { changes?: readonly FileUpdateChange[] }).changes;
    if (!Array.isArray(raw)) return;
    const cwd = store.threads.get(event.threadId)?.cwd ?? undefined;
    const changes = raw
      .filter((change) => typeof change?.path === 'string' && change.path !== '')
      .map((change) => {
        const movePath = fileChangeMovePath(change.kind);
        return {
          path: change.path,
          kind: fileChangeKind(change.kind),
          outsideWorkspace: isOutsideWorkspace(change.path, cwd),
          ...(movePath ? { movePath } : {}),
        };
      });
    if (fileChangeItems.size >= FILE_CHANGE_CACHE_CAP) {
      const oldest = fileChangeItems.keys().next();
      if (!oldest.done) fileChangeItems.delete(oldest.value);
    }
    fileChangeItems.set(event.item.id, {
      threadId: event.threadId,
      ...(event.turnId ? { turnId: event.turnId } : {}),
      changes,
    });
  }

  /**
   * 反查审批涉及的文件改动。**查不到返回 undefined**（= 没查到），
   * 绝不退成空数组（= 一个文件都不改）。
   *
   * `turnId` 只作过滤：内核对启动期请求会给空串，那时按内核 TUI 的做法当通配
   * （`thread_events.rs:533-535`）。
   */
  function forgetMcpCalls(threadId: string): void {
    for (const [itemId, entry] of inFlightMcpCalls) {
      if (entry.threadId === threadId) inFlightMcpCalls.delete(itemId);
    }
  }

  function forgetFileChanges(
    match: (entry: { readonly threadId: string; readonly turnId?: string }) => boolean,
  ): void {
    for (const [itemId, entry] of fileChangeItems) {
      if (match(entry)) fileChangeItems.delete(itemId);
    }
  }

  function rememberMcpCall(event: {
    readonly type: 'item-started' | 'item-completed';
    readonly threadId: string;
    readonly turnId?: string;
    readonly item: ThreadItem;
  }): void {
    if (event.item.type !== 'mcpToolCall') return;
    if (event.type === 'item-completed') {
      inFlightMcpCalls.delete(event.item.id);
      return;
    }
    const { server, tool } = event.item as { server?: unknown; tool?: unknown };
    if (typeof server !== 'string' || typeof tool !== 'string') return;
    inFlightMcpCalls.set(event.item.id, {
      threadId: event.threadId,
      ...(event.turnId ? { turnId: event.turnId } : {}),
      server,
      tool,
      arguments: (event.item as { arguments?: unknown }).arguments,
    });
  }

  /** 同一任务、同一连接器、正在进行的**恰好一次**调用；零次或多次都认不准，返回 undefined */
  function lookupMcpToolCall(input: {
    readonly threadId: string;
    readonly turnId?: string;
    readonly server: string;
  }): McpToolCallRef | undefined {
    const matches = [...inFlightMcpCalls.values()].filter(
      (entry) =>
        entry.threadId === input.threadId &&
        entry.server === input.server &&
        (!input.turnId || !entry.turnId || entry.turnId === input.turnId),
    );
    if (matches.length !== 1) return undefined;
    const [only] = matches;
    return only ? { server: only.server, tool: only.tool, arguments: only.arguments } : undefined;
  }

  function lookupFileChanges(input: {
    readonly threadId: string;
    readonly turnId?: string;
    readonly itemId?: string;
  }): readonly ApprovalFileChange[] | undefined {
    if (!input.itemId) return undefined;
    const entry = fileChangeItems.get(input.itemId);
    if (!entry || entry.threadId !== input.threadId) return undefined;
    if (input.turnId && entry.turnId && entry.turnId !== input.turnId) return undefined;
    return entry.changes;
  }

  /**
   * 进程重启后内存里的活动回合就没了，而投影表还记得 —— 关掉 App 再打开、回合仍在跑
   * 的那条路径上，它是唯一的来源。拿不到就返回 undefined，由调用方退到启动期中断。
   */
  function activeTurnId(threadId: string): string | undefined {
    const live = activeTurns.get(threadId);
    if (live) return live;
    const row = store.threads.get(threadId);
    if (row?.last_turn_status !== 'inProgress') return undefined;
    return row.last_turn_id ?? undefined;
  }

  const pausedGoals = new Set<string>();
  const budgetLimitedThreads = new Set<string>();
  const budgetStops = new Map<string, string>();
  const goalStopTasks = new Map<string, Promise<void>>();

  // 内核的预算提示依赖模型主动收尾（KeepActive），不能代替宿主的停止闸门。
  // 只使用权威目标状态，不按累计 token 猜测，也不伪造 turn/completed。
  function stopBudgetLimitedTurn(threadId: string): void {
    pausedQueues.add(threadId);
    const turnId = activeTurnId(threadId);
    const stopKey = turnId ?? '';
    if (budgetStops.get(threadId) === stopKey) return;
    budgetStops.set(threadId, stopKey);
    const pending = stopGoalExecution(threadId);
    void pending.catch((error: unknown) => {
      if (budgetStops.get(threadId) === stopKey) budgetStops.delete(threadId);
      logger?.warn('adapter.goal.stop_failed', {
        threadId,
        ...(turnId ? { turnId } : {}),
        ...errorFields(error),
      });
      options.onUiEvent?.({
        type: 'kernel-warning',
        text: '目标预算已耗尽，但停止执行未确认，请检查任务并点击停止。',
      });
    });
  }

  /** 用户暂停和预算停止共用串行清理；beforeStop 先持久化暂停，禁止内核续跑。 */
  function stopGoalExecution(
    threadId: string,
    beforeStop?: () => Promise<void>,
    afterStop?: () => Promise<void>,
  ): Promise<void> {
    pausedQueues.add(threadId);
    const generation = session.generation;
    const previousStop = goalStopTasks.get(threadId);
    const pending = (async () => {
      await previousStop?.catch(() => undefined);
      if (session.generation !== generation)
        throw new TransportClosedError('执行内核已重启，停止执行未确认。');
      await beforeStop?.();
      const turnId = activeTurnId(threadId);
      if (turnId) await interruptTask(threadId, turnId);
      else await protectStoppedQueue(threadId);
      if (session.generation !== generation)
        throw new TransportClosedError('执行内核已重启，停止执行未确认。');
      await terminateTaskCommands(threadId);
      await afterStop?.();
    })();
    goalStopTasks.set(threadId, pending);
    const clear = () => {
      if (goalStopTasks.get(threadId) === pending) goalStopTasks.delete(threadId);
    };
    void pending.then(clear, clear);
    return pending;
  }

  const contextRecovery = createContextRecovery(store);
  const events = createEventRouter({
    store,
    ephemeralThreadIds,
    onContextOverflow: contextRecovery.mark,
    onUiEvent: (event) => {
      contextRecovery.observe(event);
      if (
        'threadId' in event &&
        (event.type === 'turn-started' ||
          event.type === 'turn-completed' ||
          event.type === 'task-removed' ||
          event.type.startsWith('item-'))
      )
        threadRevisions.set(event.threadId, (threadRevisions.get(event.threadId) ?? 0) + 1);
      if (event.type === 'task-removed') {
        session.openThreads.delete(event.threadId);
        localQueues.delete(event.threadId);
        activeTurns.delete(event.threadId);
        pausedGoals.delete(event.threadId);
        budgetLimitedThreads.delete(event.threadId);
        budgetStops.delete(event.threadId);
        desktopTurns.delete(event.threadId);
        forgetFileChanges((entry) => entry.threadId === event.threadId);
        forgetMcpCalls(event.threadId);
        approvals.cancel((a) => a.threadId === event.threadId);
      }
      if (event.type === 'turn-started') {
        if (!ephemeralThreadIds.has(event.threadId)) session.openThreads.add(event.threadId);
        activeTurns.set(event.threadId, event.turnId);
        if (budgetLimitedThreads.has(event.threadId)) stopBudgetLimitedTurn(event.threadId);
        else if (pausedGoals.has(event.threadId)) {
          void stopGoalExecution(event.threadId).catch((error: unknown) => {
            logger?.warn('adapter.goal.pause_failed', {
              threadId: event.threadId,
              ...errorFields(error),
            });
            options.onUiEvent?.({
              type: 'kernel-warning',
              text: '目标已暂停，但停止执行未确认，请检查任务并点击停止。',
            });
          });
        }
        if (desktopTurns.get(event.threadId) !== event.turnId) desktopTurns.delete(event.threadId);
      }
      // 审批只发生在回合进行中，所以回合结束就可以把这一份清单扔掉
      if (event.type === 'turn-completed') {
        activeTurns.delete(event.threadId);
        desktopTurns.delete(event.threadId);
        forgetFileChanges(
          (entry) =>
            entry.threadId === event.threadId &&
            (entry.turnId === undefined || entry.turnId === event.turnId),
        );
        forgetMcpCalls(event.threadId);
        approvals.cancel((a) => a.kind === 'mcp' && a.threadId === event.threadId);
      }
      if (event.type === 'item-started' || event.type === 'item-completed') {
        rememberFileChanges(event);
        rememberMcpCall(event);
      }
      if (event.type === 'task-goal-changed') {
        if (event.goal?.status === 'budgetLimited') {
          budgetLimitedThreads.add(event.threadId);
          stopBudgetLimitedTurn(event.threadId);
        } else {
          budgetLimitedThreads.delete(event.threadId);
          budgetStops.delete(event.threadId);
        }
      }
      options.onUiEvent?.(event);
    },
    onSideEffect: (effect) => {
      if (effect.kind === 'project-subagent') {
        void projectSubagent(effect.threadId);
        return;
      }
      options.onSideEffect?.(effect);
    },
    ...(logger ? { logger } : {}),
    now,
  });

  /**
   * 子代理进投影表（`project-subagent`）。不补这一步，子代理**永远**不在投影表里：
   * 子任务抽屉是空的（`listSubtasks` 按 `parent_thread_id` 查），子视图里的追加要求也认不出
   * 它的根任务，会被当成一个普通任务直接发给子代理 —— 04 §5.6 要的是经根代理转交。
   * 读到的 Thread 自带 `parentThreadId`（内核只给子代理填它），`upsertFromThread` 原样落库。
   */
  async function projectSubagent(threadId: string): Promise<void> {
    if (store.threads.get(threadId)) return;
    try {
      const response = await session.peer.request<{ thread?: Thread }>(METHOD.threadRead, {
        threadId,
      });
      if (response?.thread && !store.threads.get(threadId)) {
        store.threads.upsertFromThread(response.thread);
        const parentThreadId = response.thread.parentThreadId;
        if (parentThreadId)
          options.onUiEvent?.({ type: 'subtasks-changed', threadId: parentThreadId });
      }
    } catch (err) {
      logger?.warn('adapter.subagent.project_failed', { threadId, ...errorFields(err) });
    }
  }

  const approvals = createApprovalRouter({
    ask: options.askApproval ?? (async () => ({ decision: 'decline' as const })),
    isUnattended: (threadId) => Boolean(store.threads.get(threadId)?.automation_id),
    lookupFileChanges,
    lookupMcpToolCall,
    ...(options.onPendingApprovalsChanged
      ? { onPendingChanged: options.onPendingApprovalsChanged }
      : {}),
    ...(logger ? { logger } : {}),
    now,
  });

  const session = new KernelSession({
    ...options.sessionOptions,
    recover: async () => {
      await protectAllStoppedQueues();
      await registerSkillRoots();
      return recoverOpenThreads();
    },
    onNotice: (notice) => {
      desktopTurns.clear();
      if (notice.kind === 'kernel-lost') {
        contextRecovery.cancelAll();
        memoryImporter.invalidate();
        memoryTextImporter.invalidate();
        activeTurns.clear();
        budgetLimitedThreads.clear();
        budgetStops.clear();
        goalStopTasks.clear();
        approvals.cancel(() => true);
        forgetFileChanges(() => true);
        inFlightMcpCalls.clear();
        for (const id of session.openThreads) localQueues.pause(id);
        // 只校正执行状态，不发完成事件；完成事件会触发队列和自动化副作用。
        for (const threadId of store.threads.queryThreadIds({
          statuses: ['running', 'pending', 'planning'],
          limit: -1,
        })) {
          const row = store.threads.get(threadId);
          if (row?.last_turn_status !== 'inProgress' || !row.last_turn_id) continue;
          session.openThreads.add(threadId);
          threadRevisions.set(threadId, (threadRevisions.get(threadId) ?? 0) + 1);
          store.threads.applyTurnCompleted(
            threadId,
            { id: row.last_turn_id, status: 'interrupted' },
            now(),
          );
          options.onUiEvent?.({ type: 'task-disconnected', threadId });
          options.onUiEvent?.({ type: 'task-status', threadId, status: 'interrupted' });
        }
      }
      options.onNotice?.(notice);
    },
    // R2 雷达：未识别的通知记形状（不记正文）。接在这里而不是让调用方自己接 ——
    // 它是"上游改了什么"的唯一线索，不该取决于谁构造了 session。
    // 通知不是 ThreadItem：这里只留诊断记录，不能把协议噪声塞进对话时间线。
    onUnhandledNotification: (method, params) => {
      store.recordUnknownEvent(method, params, now());
    },
  });

  const memoryImporter = createMemoryImporter(
    () => session.peer,
    {
      read() {
        const raw = readMeta(store.db, 'evowork.memory.importSync');
        if (!raw) return undefined;
        try {
          return JSON.parse(raw);
        } catch {
          return undefined;
        }
      },
      write(value) {
        writeMeta(store.db, 'evowork.memory.importSync', JSON.stringify(value));
      },
    },
    () => memoryTextImporter.isBusy(),
  );

  const memoryTextImporter = createMemoryTextImporter({
    peer: () => session.peer,
    ready: () => session.phase === 'ready',
    hookSources: options.bundledHooks?.sourcePaths ?? [],
    async hooksAvailable() {
      if (!options.bundledHooks) return [];
      const listed = await session.peer.request<{
        data: readonly {
          hooks: readonly {
            eventName: string;
            command?: string;
            sourcePath: string;
            enabled: boolean;
            async: boolean;
            trustStatus: string;
            displayOrder: number;
          }[];
        }[];
      }>(METHOD.hooksList, {});
      return listed.data.flatMap((d) =>
        d.hooks
          .filter(
            (h) =>
              h.eventName === 'postToolUse' &&
              h.enabled &&
              !h.async &&
              ['trusted', 'managed'].includes(h.trustStatus) &&
              options.bundledHooks!.sourcePaths.includes(h.sourcePath) &&
              options.bundledHooks!.commands.includes(h.command ?? '') &&
              commandRunsBundledScript(h.command ?? '', 'post-tool-use.mjs'),
          )
          .map((h) => ({ sourcePath: h.sourcePath, displayOrder: h.displayOrder })),
      );
    },
    read() {
      try {
        return JSON.parse(
          readMeta(store.db, 'evowork.memory.workbuddy') ?? '[]',
        ) as MemoryTextRecord[];
      } catch {
        return [];
      }
    },
    write(records) {
      writeMeta(store.db, 'evowork.memory.workbuddy', JSON.stringify(records));
    },
  });

  let catalog: Catalog | undefined;
  /** 真正被内核信任、会跑的策略 hook 条数。`undefined` = 宿主没给策略包 */
  let bundledHooksActive: number | undefined;
  /** 实验队列不可用时的本机兜底。内容作为待发权威状态保存在本机，不冒充任务历史。 */
  const localQueues = new FollowUpStore(store);
  const pausedQueues = {
    has: (id: string) => localQueues.has(id),
    add: (id: string) => localQueues.pause(id),
    delete: (id: string) => localQueues.resume(id),
  };
  const startingQueues = new Set<string>();
  type DeliveryResult = FollowUpResult;
  const deliveries = new Map<
    string,
    {
      fingerprint: string;
      route?: 'queue' | 'steer' | 'start';
      pending?: Promise<DeliveryResult>;
      result?: DeliveryResult;
    }
  >();
  const deliveryTimeout = options.deliveryTimeoutMs ?? 15_000;
  function recoverContext(threadId: string, force = false) {
    return contextRecovery.beforeSend(
      threadId,
      () => session.peer.request(METHOD.threadCompactStart, { threadId }, deliveryTimeout),
      force,
    );
  }

  // 升级前的旧任务或离线时错过的失败通知没有本机标记。只看最新回合，
  // 且调用方须先排除读取期间到达的实时事件，避免重复压缩已恢复的任务。
  function restoreContextOverflow(threadId: string, turn: Turn | undefined) {
    if (turn?.status === 'failed' && isContextOverflow(turn.error)) contextRecovery.mark(threadId);
  }
  let queueSequence = 0;

  /**
   * 重命名任务（04 §3.3 的行操作，也是新任务自动起名的落点）。
   *
   * **写内核而不是写投影表**：09 §4.1 规定 `title` 的真源是内核，投影表只是缓存。
   * 内核会回一条 `thread/name/updated`，由事件路由更新投影表并推给 UI ——
   * 所以这里不碰 sqlite，少一个"两处不一致"的机会。
   *
   * 空名字**在这里就挡掉**：内核对空名回 `invalid_request`
   * （`thread_processor.rs:1788` 的 `normalize_thread_name`），送过去只是换一种方式失败。
   *
   * ## `source` 为什么必填
   *
   * 内核只有一个 `Thread.name`，它分不出这个名字是截出来的、产物给的、还是用户改的。
   * 三者的优先级不同（`canOverrideTitle`），所以**谁写谁报**，记在投影表的
   * `title_source` 上。写内核成功之后才记 —— 先记会在失败时留下一条谎。
   *
   * 覆盖判断**不在这里**：这个函数是"把名字写下去"，由调用方决定该不该写。
   * 放进来的话，用户改名也要先过一遍优先级，而那正是唯一不该被拦的一条。
   */
  async function setTaskName(
    threadId: string,
    name: string,
    source: TitleSource,
  ): Promise<boolean> {
    if (name.trim() === '') return false;
    try {
      await session.peer.request(METHOD.threadSetName, { threadId, name });
      /*
       * 投影行还不存在时这一步写不进去（`UPDATE` 影响 0 行、不报错）。
       * 名字**已经写进内核了**，所以这次改名是成功的 —— 但来源丢了，
       * 下一个产物会再改一次名。不留痕的话没人能解释那次多余的改名。
       */
      if (!store.threads.applyTitle(threadId, name, source)) {
        logger?.warn('adapter.title_source.no_row', { threadId });
      }
      options.onUiEvent?.({ type: 'task-renamed', threadId, title: name });
      return true;
    } catch (err: unknown) {
      // 起名失败不影响任务本身，但**要留痕**：否则"为什么还是未命名"没有任何线索
      logger?.warn('adapter.set_task_name.failed', { threadId, ...errorFields(err) });
      return false;
    }
  }

  async function protectStoppedQueue(threadId: string): Promise<void> {
    if (!localQueues.has(threadId)) return;
    for (;;) {
      let response: {
        data: { id: string; input: readonly UserInput[]; clientUserMessageId: string }[];
      };
      try {
        response = await session.peer.request(
          EXPERIMENTAL_METHOD.threadQueueList,
          { threadId, limit: 100 },
          deliveryTimeout,
        );
      } catch (error) {
        if (
          error instanceof JsonRpcCallError &&
          (error.isMethodNotFound ||
            (error.code === ERROR_CODE.invalidRequest &&
              /^(thread not found:|session .+ is archived\.)/.test(error.rpcMessage)))
        )
          return;
        throw error;
      }
      if (!response.data.length) return;
      for (const entry of response.data) {
        const current = localQueues.get(threadId) ?? [];
        if (!current.some((item) => item.nativeId === entry.id))
          localQueues.set(threadId, [
            ...current,
            {
              id: `native-${entry.id}`,
              nativeId: entry.id,
              clientId: entry.clientUserMessageId,
              input: entry.input,
            },
          ]);
        // 先持久保存副本，再移除原生项；崩溃后用 nativeId 幂等接管。
        await session.peer.request(
          EXPERIMENTAL_METHOD.threadQueueDelete,
          { threadId, queuedSubmissionId: entry.id },
          deliveryTimeout,
        );
      }
    }
  }
  async function interruptTask(
    threadId: string,
    turnId = activeTurnId(threadId) ?? '',
  ): Promise<void> {
    pausedQueues.add(threadId);
    try {
      await session.peer.request(METHOD.turnInterrupt, { threadId, turnId });
      await protectStoppedQueue(threadId);
    } catch (err) {
      // 回合在请求路上自己结束了 —— 用户要的「停下」已经达成，再报一次错
      // 只会让人以为没停住，然后再点一次，凑出一串重复的报错。
      // 空串是合法的中断参数，却不是合法的 id 字段值 —— 直接记会被字段表判成畸形，
      // 在 throw 档位上让日志本身成为第二个故障。
      const turnField = turnId ? { turnId } : {};
      if (isTurnAlreadyOver(err)) {
        activeTurns.delete(threadId);
        await protectStoppedQueue(threadId);
        logger?.info('adapter.interrupt.already_stopped', { threadId, ...turnField });
        return;
      }
      logger?.warn('adapter.interrupt.failed', {
        threadId,
        ...turnField,
        ...errorFields(err),
        ...(err instanceof JsonRpcCallError ? { reason: `rpc_${err.code}` } : {}),
      });
      throw err;
    }
  }

  async function terminateTaskCommands(
    threadId: string,
    commandItemIds?: readonly string[],
  ): Promise<void> {
    type Terminals = {
      data: readonly { processId: string; itemId?: string }[];
      nextCursor?: string | null;
    };
    const owned = commandItemIds ? new Set(commandItemIds) : undefined;
    let cursor: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const listed = await callExperimental<Terminals | undefined>(
        EXPERIMENTAL_METHOD.threadBackgroundTerminalsList,
        { threadId, limit: 100, ...(cursor ? { cursor } : {}) },
        () => undefined,
      );
      if (!listed || !Array.isArray(listed.data))
        throw new Error('后台命令枚举不可用，停止未确认。');
      if (owned && listed.data.some((entry) => !entry.itemId))
        throw new Error('后台命令所属回合未知，停止未确认。');
      const entries = owned ? listed.data.filter((entry) => owned.has(entry.itemId!)) : listed.data;
      if (!entries.length) {
        if (!listed.nextCursor) return;
        cursor = listed.nextCursor;
        continue;
      }
      cursor = undefined;
      for (const entry of entries) {
        if (typeof entry.processId !== 'string' || !entry.processId)
          throw new Error('后台命令标识无效，停止未确认。');
        const result = await callExperimental<{ terminated: boolean } | undefined>(
          EXPERIMENTAL_METHOD.threadBackgroundTerminalsTerminate,
          { threadId, processId: entry.processId },
          () => undefined,
        );
        if (!result || typeof result.terminated !== 'boolean')
          throw new Error('后台命令终止不可用，停止未确认。');
        // false 也可能是进程刚自然退出；下一次枚举确认是否仍在，而不是猜测成功。
      }
    }
    throw new Error('后台命令仍未清空，停止未确认。');
  }

  async function protectAllStoppedQueues(): Promise<void> {
    for (const threadId of localQueues.paused()) await protectStoppedQueue(threadId);
  }

  /** 重启后补齐：恢复 thread 后重新读取历史（09 §1 / §5）。 */
  async function recoverOpenThreads(): Promise<number> {
    const generation = session.generation;
    let recovered = 0;
    const failed: string[] = [];
    for (const threadId of session.openThreads) {
      if (session.generation !== generation) return recovered;
      if (ephemeralThreadIds.has(threadId)) continue;
      const revision = threadRevisions.get(threadId);
      try {
        await taskCwd(threadId);
        const resumed = await session.peer.request<ThreadResumeResponse>(METHOD.threadResume, {
          threadId,
          config: await memoryThreadConfig({ model: store.threads.get(threadId)?.model, threadId }),
        });
        // 拉全量 item 后由前端按 item_id 去重合并（09 §5 第三行：事件丢失的兜底）。
        // 某些存储后端尚未实现分页接口，要走 thread/read 的兼容路径。
        const items = await listAllThreadItemsWithFallback(
          (method, params) => session.peer.request(method, params),
          threadId,
          resumed.thread.turns,
        );
        if (session.generation !== generation) return recovered;
        if (threadRevisions.get(threadId) === revision) {
          restoreContextOverflow(threadId, resumed.thread.turns.at(-1));
          const status = store.threads.upsertFromThread(resumed.thread);
          options.onUiEvent?.({ type: 'task-status', threadId, status });
          options.onUiEvent?.({
            type: 'task-restored',
            threadId,
            items,
            latestTurn: resumed.thread.turns.at(-1),
            turns: resumed.thread.turns,
          });
        }
        recovered += 1;
      } catch (err) {
        failed.push(threadId);
        logger?.warn('adapter.recover.failed', { threadId, ...errorFields(err) });
      }
    }
    if (failed.length > 0)
      options.onUiEvent?.({
        type: 'kernel-warning',
        text: `${failed.length} 个任务的历史恢复失败，请重新打开任务检查；未自动重做。`,
      });
    return recovered;
  }

  async function registerSkillRoots(roots = options.skillRoots, refresh = false): Promise<void> {
    const extraRoots = [...new Set((roots ?? []).filter((root) => root.trim() !== ''))];
    if (!refresh && extraRoots.length === 0) return;
    await session.peer.request(METHOD.skillsExtraRootsSet, { extraRoots });
  }

  async function preferredSkillsFor(cwd: string | undefined): Promise<readonly string[]> {
    if (!options.resolvePreferredSkills || !cwd) return [];
    try {
      const names = await options.resolvePreferredSkills(cwd);
      return [...new Set(names.map((name) => name.trim()).filter((name) => name !== ''))];
    } catch {
      return [];
    }
  }

  /**
   * 信任宿主写的策略 hook（2026-09-28：策略包此前从没被内核加载过，见 service-host 的 ensureKernelHooks）。
   *
   * 内核对用户配置层的 hook 要求 `hooks.state."<key>".trusted_hash` 等于它自己算的哈希
   * （`hooks/src/engine/discovery.rs` 的 trust 判定），不等就**不跑、也不报错**。哈希由内核算
   * （`hooks/list` 的 `currentHash`），我们不复刻它的算法 —— 那是换个上游版本就会悄悄对不上的东西。
   *
   * **只信任来源是那个文件、且命令逐字等于宿主写的条目**：信任是在替用户签字，
   * 别人塞进同一个文件的命令不在我们能担保的范围里。
   *
   * 数不够（文件没被读到、被判解析失败、某条没对上）时记一条 warn：策略包不生效是个
   * 安全后果（硬拦截与审计都不在），必须看得见。返回生效的条数（`bundledHooksActive()` 读它）。
   * 这个数是"信任写下去了"，不是"真的跑过"——后者只有真内核 E2E 证明得了（policy-hooks.spec.mjs）。
   */
  async function trustBundledHooks(): Promise<number | undefined> {
    const expected = options.bundledHooks;
    if (!expected) return undefined;
    const listed = await session.peer.request<{
      data?: readonly {
        hooks?: readonly {
          key: string;
          handlerType?: string;
          command?: string;
          sourcePath?: string;
          currentHash?: string;
          trustStatus?: string;
          enabled?: boolean;
        }[];
      }[];
    }>(METHOD.hooksList, {});
    const byKey = new Map<
      string,
      NonNullable<NonNullable<typeof listed.data>[number]['hooks']>[number]
    >();
    for (const entry of listed.data ?? []) {
      for (const hook of entry.hooks ?? []) {
        if (
          hook.handlerType === 'command' &&
          hook.sourcePath !== undefined &&
          expected.sourcePaths.includes(hook.sourcePath) &&
          hook.command !== undefined &&
          expected.commands.includes(hook.command)
        ) {
          byKey.set(hook.key, hook);
        }
      }
    }
    const ours = [...byKey.values()];
    const untrusted = ours.filter(
      (hook) =>
        hook.currentHash !== undefined &&
        hook.trustStatus !== 'trusted' &&
        hook.trustStatus !== 'managed',
    );
    if (untrusted.length > 0) {
      await session.peer.request(METHOD.configBatchWrite, {
        edits: untrusted.map((hook) => ({
          keyPath: `hooks.state."${hook.key.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}".trusted_hash`,
          value: hook.currentHash,
          mergeStrategy: 'replace',
        })),
        filePath: null,
        expectedVersion: null,
        // 让已加载的配置立刻看到新的信任状态（内核自己信任插件 hook 时也这么写）
        reloadUserConfig: true,
      });
    }
    const active = ours.filter((hook) => hook.enabled !== false).length;
    if (active < expected.commands.length) {
      logger?.warn('adapter.hooks.bundled_incomplete', {
        itemCount: active,
        reason: `EXPECTED_${expected.commands.length}`,
      });
    }
    return active;
  }

  /** 带降级的实验方法调用：失败即定性并走兜底（09 §3.3）。 */
  async function callExperimental<T>(
    method: string,
    params: unknown,
    fallback: () => T,
    timeoutMs?: number,
  ): Promise<T> {
    if (!capabilities.isUsable(method)) return fallback();
    try {
      const result = await session.peer.request<T>(method, params, timeoutMs);
      capabilities.markAvailable(method);
      return result;
    } catch (err) {
      const classified = capabilities.classifyFailure(method, err);
      if (classified.degraded) {
        /*
         * 只在**第一次**判定降级时走到这里：`isUsable` 之后的调用会在上面短路，
         * 不会再发请求、也不会再走到这一行 —— 所以不会刷屏。
         * 只记方法名 + 错误码，不带 params（Q14；params 里可能是路径 / 项目名这类正文）。
         */
        logger?.warn('adapter.experimental_call.degraded', {
          method,
          ...errorFields(err),
          errorCode: classified.report?.reason ?? 'METHOD_NOT_FOUND',
        });
        return fallback();
      }
      throw err;
    }
  }

  async function readMemorySettings(): Promise<MemorySettings> {
    const response = await session.peer.request<{
      readonly config?: Readonly<Record<string, unknown>>;
    }>(METHOD.configRead, { includeLayers: false, cwd: null });
    const config = record(response.config);
    const features = record(config.features);
    const memories = record(config.memories);
    const enabled = features.memories === true;
    // 上游缺省仍是 V1；`memory/status` 只统计 V2，不能把它当成通用准备状态。
    const version = memories.version === 'v2' ? 'v2' : 'v1';
    const status =
      enabled && version === 'v2'
        ? await callExperimental<{
            readonly v2ConsolidatedThreads: number;
            readonly v2Ready: boolean;
            readonly supported?: boolean;
          }>(EXPERIMENTAL_METHOD.memoryStatus, {}, () => ({
            v2ConsolidatedThreads: 0,
            v2Ready: false,
            supported: false,
          }))
        : { v2ConsolidatedThreads: 0, v2Ready: false, supported: version === 'v2' };
    return {
      enabled,
      version,
      useMemories: memories.use_memories !== false,
      generateMemories: memories.generate_memories !== false,
      disableOnExternalContext: memories.disable_on_external_context === true,
      extractModel: typeof memories.extract_model === 'string' ? memories.extract_model : undefined,
      consolidationModel:
        typeof memories.consolidation_model === 'string' ? memories.consolidation_model : undefined,
      statusSupported: status.supported !== false,
      resetSupported: capabilities.isUsable(EXPERIMENTAL_METHOD.memoryReset),
      taskModeSupported: capabilities.isUsable(EXPERIMENTAL_METHOD.threadMemoryModeSet),
      consolidatedThreads: status.v2ConsolidatedThreads,
      ready: status.v2Ready,
    };
  }

  const historyThreadLoads = new Map<
    string,
    { readonly generation: number; readonly request: Promise<ThreadReadResponse> }
  >();

  /** Reading a loaded thread must not replay pending approvals via thread/resume. */
  function readHistoryThread(threadId: string): Promise<ThreadReadResponse> {
    const generation = session.generation;
    const pending = historyThreadLoads.get(threadId);
    if (pending?.generation === generation) return pending.request;
    const request = (async () => {
      let current: ThreadReadResponse | undefined;
      try {
        current = await session.peer.request<ThreadReadResponse>(METHOD.threadRead, {
          threadId,
          includeTurns: true,
        });
      } catch (error) {
        if (session.generation !== generation || session.phase !== 'ready') throw error;
        // A transient read error is not evidence that a live thread needs resuming.
        if (!(error instanceof JsonRpcCallError) || !error.isMethodNotFound) throw error;
      }
      if (current && (current.thread.status.type !== 'notLoaded' || activeTurns.has(threadId)))
        return current;
      if (session.generation !== generation || session.phase !== 'ready')
        throw new TransportClosedError('执行内核连接已变化，请重新打开任务');
      return session.peer.request<ThreadResumeResponse>(METHOD.threadResume, {
        threadId,
        config: await memoryThreadConfig({ model: store.threads.get(threadId)?.model, threadId }),
      });
    })();
    historyThreadLoads.set(threadId, { generation, request });
    void request
      .finally(() => {
        if (historyThreadLoads.get(threadId)?.request === request)
          historyThreadLoads.delete(threadId);
      })
      .catch(() => undefined);
    return request;
  }

  // These are thread/start and cold thread/resume overrides, never global writes.
  // A loaded thread ignores arbitrary resume config; its initial choice cannot be changed here.
  async function memoryThreadConfig({
    model,
    threadId,
    useMemories,
    cwd,
  }: {
    readonly model?: string | null | undefined;
    readonly threadId?: string;
    readonly useMemories?: boolean;
    readonly cwd?: string;
  }) {
    const response = await session.peer.request<{
      readonly config?: Readonly<Record<string, unknown>>;
    }>(METHOD.configRead, {
      includeLayers: false,
      cwd: cwd ?? (threadId ? store.threads.get(threadId)?.cwd : null) ?? null,
    });
    const config = record(response.config);
    const memories = record(config.memories);
    const selectedModel = model ?? (typeof config.model === 'string' ? config.model : undefined);
    const saved = threadId ? readMeta(store.db, `evowork.memory.use.${threadId}`) : undefined;
    const use =
      useMemories ??
      (saved === 'true' ? true : saved === 'false' ? false : memories.use_memories !== false);
    // 整理任务继承线程的 Windows 沙箱，且不能向用户请求批准。没有后端时内核
    // 会拒绝其工作区内的命令。仅为启用记忆的线程补上受限令牌，保留显式配置。
    const features = record(config.features);
    const needsMemorySandbox =
      process.platform === 'win32' &&
      features.memories === true &&
      features.elevated_windows_sandbox !== true &&
      record(config.windows).sandbox == null;
    return {
      ...DISABLE_SYSTEM_SKILLS_CONFIG,
      ...(needsMemorySandbox ? { 'windows.sandbox': 'unelevated' } : {}),
      ...(selectedModel
        ? {
            'memories.extract_model':
              typeof memories.extract_model === 'string' && memories.extract_model.trim()
                ? memories.extract_model
                : selectedModel,
            'memories.consolidation_model':
              typeof memories.consolidation_model === 'string' &&
              memories.consolidation_model.trim()
                ? memories.consolidation_model
                : selectedModel,
          }
        : {}),
      'memories.use_memories': use,
    };
  }

  return {
    session,
    capabilities,
    events,
    approvals,

    /**
     * 启动序列（09 §3.2）。
     *
     * 与文档的一处差异已回写：第 5 步不再是「用 `experimentalFeature/list` 决定 UI 降级」——
     * 那个方法返回的是内核功能开关而不是协议方法可用性（F18）。改为「探测 + 失败即降级」。
     */
    async start(): Promise<Catalog> {
      // 审批处理器必须在 start 之前就位：内核可能在握手后立刻发出请求（F14）
      for (const method of approvals.methods()) {
        session.onRequest(method, (params, m) => approvals.handle(m, params));
      }
      for (const method of events.methods()) {
        session.onNotification(method, (params, m) => {
          const p = params as
            | {
                threadId?: string;
                thread?: { id?: string; ephemeral?: boolean; threadSource?: string };
              }
            | undefined;
          if (p?.thread && memoryTextImporter.observeThread(p.thread)) return;
          const threadId = p?.threadId ?? p?.thread?.id;
          // Import conversations are implementation work, not user tasks or queue targets.
          if (threadId && memoryTextImporter.ownsThread(threadId)) return;
          events.handle(m, params);
        });
      }

      await session.start();
      await protectAllStoppedQueues();
      await registerSkillRoots();
      // 失败不挡启动（一个策略组件装错了不该让 App 起不来），但要留下痕迹
      bundledHooksActive = await trustBundledHooks().catch((err: unknown) => {
        logger?.warn('adapter.hooks.trust_failed', errorFields(err));
        return 0;
      });

      const [profiles, features] = await Promise.all([
        session.peer.request<{ data: PermissionProfileSummary[] }>(
          METHOD.permissionProfileList,
          {},
        ),
        session.peer
          .request<{ data: ExperimentalFeature[] }>(METHOD.experimentalFeatureList, {})
          .catch(() => ({ data: [] as ExperimentalFeature[] })),
      ]);

      await capabilities.probeStartup(async (method) => {
        await session.peer.request(method, {});
      });

      /*
       * 工作空间列表。`project/list` 是实验方法，所以走 `callExperimental`：
       * 不可用时拿到空数组并已由能力表记过一条降级（09 §3.3），
       * **不会让启动失败** —— 一个下拉的内容不该决定 App 能不能用。
       */
      const projects = await callExperimental<{ data?: readonly RawProject[] }>(
        EXPERIMENTAL_METHOD.projectList,
        {},
        () => ({ data: [] }),
      );

      catalog = {
        permissionProfiles: profiles.data ?? [],
        experimentalFeatures: features.data ?? [],
        scenarios,
        modes: Object.values(MODES),
        workspaces: (projects.data ?? []).map(toWorkspace),
      };
      memoryImporter.start();
      return catalog;
    },

    async stop(): Promise<void> {
      contextRecovery.cancelAll();
      memoryImporter.stop();
      memoryTextImporter.invalidate();
      desktopTurns.clear();
      deliveries.clear();
      approvals.cancel(() => true);
      ephemeralThreads.clear();
      ephemeralThreadIds.clear();
      await session.stop();
    },

    isDesktopInteractiveTurn(threadId: string, turnId: string): boolean {
      const row = store.threads.get(threadId);
      return Boolean(
        row &&
        row.derived_status === 'running' &&
        row.last_turn_id === turnId &&
        desktopTurns.get(threadId) === turnId &&
        !row.automation_id &&
        !row.parent_thread_id,
      );
    },
    communicationReady(): boolean {
      return session.phase === 'ready';
    },
    async communicationHistory(threadId: string): Promise<readonly Turn[]> {
      const response = await session.peer.request<ThreadReadResponse>(METHOD.threadRead, {
        threadId,
        includeTurns: true,
      });
      store.threads.upsertFromThread(response.thread);
      return response.thread.turns ?? [];
    },
    async deliverCommunication(threadId: string, text: string): Promise<string> {
      const response = await session.peer.request<ThreadResumeResponse>(METHOD.threadResume, {
        threadId,
        config: await memoryThreadConfig({ model: store.threads.get(threadId)?.model, threadId }),
      });
      store.threads.upsertFromThread(response.thread);
      const row = store.threads.get(threadId);
      if (
        !row ||
        row.archived ||
        row.parent_thread_id ||
        row.automation_id ||
        response.thread.turns?.at(-1)?.status === 'inProgress'
      )
        throw new Error('目标会话不能启动通信回合。');
      const scenario =
        scenarios.find((s) => s.id === row.scenario_id) ??
        scenarios.find((s) => s.default) ??
        scenarios[0];
      if (!scenario) throw new Error('没有可用的场景包');
      const agentInstructions = readMeta(store.db, `evowork.agent.instructions.${threadId}`);
      const cwd = await taskCwd(threadId);
      const preferredSkills = await preferredSkillsFor(cwd);
      const expanded = expandTurnStart({
        threadId,
        input: [{ type: 'text', text }],
        scenario,
        overrides: {
          ...(agentInstructions ? { agentInstructions } : {}),
          model: requireResolvedModel(row.model ?? scenario.model),
          modeId: resolveModeId(row.mode_id ?? 'craft'),
          cwd,
          ...(row.permission_id ? { permissions: row.permission_id } : {}),
        },
        readInstructions: options.readInstructions ?? (() => undefined),
        ...(preferredSkills.length > 0 ? { runtime: { preferredSkills } } : {}),
        collaborationModeAvailable: capabilities.isUsable('turn/start.collaborationMode'),
        permissionsFieldAvailable: capabilities.isUsable('turn/start.permissions'),
        approvalsReviewerAvailable: capabilities.isUsable('turn/start.approvalsReviewer'),
      });
      session.openThreads.add(threadId);
      await recoverContext(threadId);
      return (await startDesktopTurn(threadId, expanded.params)).turn.id;
    },
    resolveCommunicationToolCall(threadId: string, tool: string, args: unknown) {
      return this.resolveLocalToolCall(threadId, 'thread_communication', tool, args);
    },
    resolveLocalToolCall(threadId: string, server: string, tool: string, args: unknown) {
      const row = store.threads.get(threadId);
      if (
        !row ||
        row.archived ||
        row.parent_thread_id ||
        row.automation_id ||
        row.last_turn_status !== 'inProgress'
      )
        return undefined;
      const normalize = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(normalize);
        if (value && typeof value === 'object')
          return Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, entry]) => [key, normalize(entry)]),
          );
        return value;
      };
      const canonical = (value: unknown): string => JSON.stringify(normalize(value));
      const matches = [...inFlightMcpCalls.entries()].filter(
        ([, entry]) =>
          entry.threadId === threadId &&
          entry.server === server &&
          entry.tool === tool &&
          entry.turnId === row.last_turn_id &&
          canonical(entry.arguments) === canonical(args),
      );
      if (matches.length !== 1) return undefined;
      return { callId: matches[0]![0], turnId: row.last_turn_id!, generation: session.generation };
    },
    async requestCommunicationConsent(approval: PendingApproval): Promise<ApprovalReply> {
      const row = store.threads.get(approval.threadId);
      if (
        !row ||
        row.archived ||
        row.parent_thread_id ||
        row.automation_id ||
        row.last_turn_status !== 'inProgress' ||
        row.last_turn_id !== approval.turnId
      )
        return { decision: 'decline' };
      const result = await approvals.handle('mcpServer/elicitation/request', {
        ...approval.params,
        threadId: approval.threadId,
        turnId: approval.turnId,
      });
      const content = result.content as Record<string, unknown> | null;
      return {
        decision: result.action === 'accept' ? 'accept' : 'decline',
        ...(typeof content?.scope === 'string' ? { optionId: content.scope } : {}),
      };
    },
    resolveWorkspaceFileToolCall(threadId: string, tool: string, args: unknown) {
      const row = store.threads.get(threadId);
      if (!row || row.archived || row.last_turn_status !== 'inProgress') return undefined;
      const canonical = (value: unknown): string =>
        JSON.stringify(value, Object.keys((value ?? {}) as object).sort());
      const matches = [...inFlightMcpCalls.entries()].filter(
        ([, entry]) =>
          entry.threadId === threadId &&
          entry.server === 'workspace_files' &&
          entry.tool === tool &&
          entry.turnId === row.last_turn_id &&
          canonical(entry.arguments) === canonical(args),
      );
      if (matches.length !== 1) return undefined;
      return { callId: matches[0]![0], turnId: row.last_turn_id!, generation: session.generation };
    },
    resolveImageToolCall(threadId: string, tool: string, args: unknown) {
      const canonical = (value: unknown): string =>
        JSON.stringify(value, Object.keys((value ?? {}) as object).sort());
      const matches = [...inFlightMcpCalls.entries()].filter(
        ([, entry]) =>
          entry.threadId === threadId &&
          entry.server === 'image_generation' &&
          entry.tool === tool &&
          entry.turnId &&
          this.isDesktopInteractiveTurn(threadId, entry.turnId) &&
          canonical(entry.arguments) === canonical(args),
      );
      if (matches.length !== 1) return undefined;
      const [callId, entry] = matches[0]!;
      return { callId, turnId: entry.turnId!, generation: session.generation };
    },
    cancelImageApprovals(threadId?: string): void {
      approvals.cancel(
        (a) =>
          a.kind === 'mcp' &&
          a.params.serverName === 'image_generation' &&
          (threadId === undefined || a.threadId === threadId),
      );
    },
    resolveVideoToolCall(threadId: string, tool: string, args: unknown) {
      const canonical = (value: unknown): string =>
        JSON.stringify(value, Object.keys((value ?? {}) as object).sort());
      const matches = [...inFlightMcpCalls.entries()].filter(
        ([, entry]) =>
          entry.threadId === threadId &&
          entry.server === 'video_generation' &&
          entry.tool === tool &&
          entry.turnId &&
          this.isDesktopInteractiveTurn(threadId, entry.turnId) &&
          canonical(entry.arguments) === canonical(args),
      );
      if (matches.length !== 1) return undefined;
      const [callId, entry] = matches[0]!;
      return { callId, turnId: entry.turnId!, generation: session.generation };
    },
    cancelVideoApprovals(threadId?: string): void {
      approvals.cancel(
        (a) =>
          a.kind === 'mcp' &&
          a.params.serverName === 'video_generation' &&
          (threadId === undefined || a.threadId === threadId),
      );
    },
    async readComputerUseRequirements(): Promise<unknown> {
      const response = await session.peer.request<{ requirements: unknown }>(
        METHOD.configRequirementsRead,
        undefined,
      );
      if (!Object.hasOwn(response, 'requirements')) throw new Error('INVALID_REQUIREMENTS');
      return response.requirements;
    },
    async requestComputerUseConsent(approval: PendingApproval): Promise<ApprovalReply> {
      const row = store.threads.get(approval.threadId);
      if (
        !row ||
        row.automation_id ||
        row.parent_thread_id ||
        desktopTurns.get(approval.threadId) !== approval.turnId ||
        row.last_turn_id !== approval.turnId ||
        row.derived_status !== 'running'
      )
        return { decision: 'decline' };
      const result = await approvals.handle('mcpServer/elicitation/request', {
        ...approval.params,
        threadId: approval.threadId,
        turnId: approval.turnId,
      });
      const latest = store.threads.get(approval.threadId);
      if (!latest || latest.last_turn_id !== approval.turnId || latest.derived_status !== 'running')
        return { decision: 'cancel' };
      const content = result.content as Record<string, unknown> | null;
      return {
        decision:
          result.action === 'accept' ? 'accept' : result.action === 'cancel' ? 'cancel' : 'decline',
        ...(typeof content?.scope === 'string' ? { optionId: content.scope } : {}),
      };
    },
    cancelComputerUseApprovals(): void {
      approvals.cancel((a) => a.kind === 'mcp' && a.params.serverName === 'cua_repl');
    },

    catalog(): Catalog | undefined {
      return catalog;
    },

    /** 策略 hook 生效了几条（设置页的策略包状态与诊断用）。见 `trustBundledHooks` */
    bundledHooksActive(): number | undefined {
      return bundledHooksActive;
    },

    getMemoryImportStatus: () => memoryImporter.status(),
    async getMemoryTextImportStatus() {
      return {
        supported: await memoryTextImporter.supported(),
        history: memoryTextImporter.history(),
      };
    },
    importMemoryText: (
      input: MemoryTextInput,
      environment: { readonly cwd: string; readonly scope: string },
    ) =>
      memoryImporter.exclusive(async () => {
        await checkedCwd(environment.cwd);
        return memoryTextImporter.import(input, environment);
      }),
    setMemoryImportSync: (enabled: boolean) => memoryImporter.setSync(enabled),
    detectMemoryImport: () => memoryImporter.detect(),
    getMemoryImportHistory: () => memoryImporter.history(),
    importMemories: (input: {
      readonly selectionId: string;
      readonly projectKeys: readonly string[];
    }) => memoryImporter.import(input),

    async enableMemoryReading(): Promise<MemorySettings> {
      await session.peer.request(METHOD.configBatchWrite, {
        edits: [
          { keyPath: 'features.memories', value: true, mergeStrategy: 'replace' },
          { keyPath: 'memories.use_memories', value: true, mergeStrategy: 'replace' },
        ],
        filePath: null,
        expectedVersion: null,
        reloadUserConfig: true,
      });
      return readMemorySettings();
    },

    async getMemorySettings(): Promise<MemorySettings> {
      return readMemorySettings();
    },

    taskMemoryUse(threadId: string): boolean | undefined {
      const saved = readMeta(store.db, `evowork.memory.use.${threadId}`);
      return saved === 'true' ? true : saved === 'false' ? false : undefined;
    },

    /** 全局默认与当前任务选择分开保存。 */
    async updateMemorySettings(input: {
      readonly enabled: boolean;
      readonly useMemories: boolean;
      readonly generateMemories: boolean;
      readonly disableOnExternalContext?: boolean | undefined;
      readonly extractModel?: string | null | undefined;
      readonly consolidationModel?: string | null | undefined;
      readonly currentThreadId?: string | undefined;
    }): Promise<MemorySettings> {
      await session.peer.request(METHOD.configBatchWrite, {
        edits: [
          { keyPath: 'features.memories', value: input.enabled, mergeStrategy: 'replace' },
          {
            keyPath: 'memories.use_memories',
            value: input.useMemories,
            mergeStrategy: 'replace',
          },
          {
            keyPath: 'memories.generate_memories',
            value: input.generateMemories,
            mergeStrategy: 'replace',
          },
          ...(input.disableOnExternalContext === undefined
            ? []
            : [
                {
                  keyPath: 'memories.disable_on_external_context',
                  value: input.disableOnExternalContext,
                  mergeStrategy: 'replace',
                },
              ]),
          ...(['extractModel', 'consolidationModel'] as const).flatMap((key) =>
            input[key] === undefined
              ? []
              : [
                  {
                    keyPath:
                      key === 'extractModel'
                        ? 'memories.extract_model'
                        : 'memories.consolidation_model',
                    value: input[key],
                    mergeStrategy: 'replace',
                  },
                ],
          ),
        ],
        filePath: null,
        expectedVersion: null,
        reloadUserConfig: true,
      });
      return readMemorySettings();
    },

    async setThreadMemoryMode(threadId: string, enabled: boolean): Promise<boolean> {
      return callExperimental(
        EXPERIMENTAL_METHOD.threadMemoryModeSet,
        { threadId, mode: enabled ? 'enabled' : 'disabled' },
        () => false,
      ).then((result) => result !== false);
    },

    async resetMemories(): Promise<boolean> {
      return memoryImporter.reset(async () => {
        const result = await callExperimental(
          EXPERIMENTAL_METHOD.memoryReset,
          undefined,
          () => false,
        );
        if (result !== false) memoryTextImporter.clear();
        return result !== false;
      });
    },

    /** 以 app-server 的发现结果为唯一事实源，避免 UI 自己猜技能名和路径。 */
    async refreshSkillRoots(roots: readonly string[]) {
      await registerSkillRoots(roots, true);
    },
    async listSkills(
      cwds: readonly string[] = [],
      forceReload = false,
    ): Promise<SkillsListResponse> {
      return session.peer.request<SkillsListResponse>(METHOD.skillsList, {
        ...(cwds.length > 0 ? { cwds: [...cwds] } : {}),
        ...(forceReload ? { forceReload: true } : {}),
      });
    },

    /** 文件补全由内核的并行索引完成；同一 token 的前一请求会被取消。 */
    async searchFiles(
      query: string,
      roots: readonly string[],
      cancellationToken?: string,
    ): Promise<FuzzyFileSearchResponse> {
      if (!query.trim() || roots.length === 0) return { files: [] };
      return session.peer.request<FuzzyFileSearchResponse>(METHOD.fuzzyFileSearch, {
        query,
        roots: [...roots],
        cancellationToken: cancellationToken ?? null,
      });
    },

    async setSkillEnabled(input: {
      readonly path?: string;
      readonly name?: string;
      readonly enabled: boolean;
    }): Promise<boolean> {
      if (!input.path && !input.name?.trim()) throw new Error('启停技能需要 path 或 name');
      const response = await session.peer.request<{ readonly effectiveEnabled: boolean }>(
        METHOD.skillsConfigWrite,
        {
          path: input.path ?? null,
          // 原生接口要求选择器互斥；路径能精确区分同名的不同作用域技能。
          name: input.path ? null : (input.name ?? null),
          enabled: input.enabled,
        },
      );
      return response.effectiveEnabled;
    },

    /**
     * 套件目录只读本机市场（13 §9，HUB-Q8=B）。`local` 带上 `cwds` 就会发现工作区里的
     * `.agents/plugins/marketplace.json`（`plugins.rs` 的 `load_marketplace_context(roots)`）。
     *
     * **不传 `workspace-directory`**：那是 ChatGPT 的远端目录，没有 ChatGPT 登录时整个请求报错
     * （F39 / HF4），有登录时又会把远端目录带进产品。`local` 里仍然混着内核自己同步的
     * curated 市场（F40 / HF5），由 `@evowork/catalog` 的 `listBundles` 按路径滤掉。
     */
    async listPluginBundles(cwds: readonly string[] = []): Promise<PluginListResponse> {
      return session.peer.request<PluginListResponse>(METHOD.pluginList, {
        cwds: cwds.length > 0 ? [...cwds] : null,
        marketplaceKinds: ['local'],
        forceRefetch: false,
      });
    },

    /**
     * 写插件启停（`core-plugins/src/toggles.rs` 认 `plugins` 整表的形状）。
     *
     * 用整表 + upsert 而不是 `plugins.<id>.enabled` 这条 keyPath：内核按 `.` 切 keyPath，
     * 插件 id 里带点就会被切错，而且**切错不报错**。
     */
    async setPluginEnabled(pluginId: string, enabled: boolean): Promise<void> {
      await session.peer.request(METHOD.configBatchWrite, {
        edits: [
          { keyPath: 'plugins', value: { [pluginId]: { enabled } }, mergeStrategy: 'upsert' },
        ],
        filePath: null,
        expectedVersion: null,
        reloadUserConfig: true,
      });
    },

    async installPluginBundle(input: {
      readonly marketplacePath: string;
      readonly pluginName: string;
    }): Promise<void> {
      await session.peer.request(METHOD.pluginInstall, {
        marketplacePath: input.marketplacePath,
        remoteMarketplaceName: null,
        installAttemptId: null,
        pluginName: input.pluginName,
      });
    },

    async uninstallPluginBundle(pluginId: string): Promise<void> {
      await session.peer.request(METHOD.pluginUninstall, { pluginId });
    },

    async listMcpServerStatuses(threadId?: string): Promise<McpServerStatusListResponse> {
      return session.peer.request<McpServerStatusListResponse>(METHOD.mcpServerStatusList, {
        detail: 'toolsAndAuthOnly',
        ...(threadId ? { threadId } : {}),
      });
    },

    async startMcpServerOauthLogin(
      name: string,
      threadId?: string,
    ): Promise<McpServerOauthLoginResponse> {
      return session.peer.request<McpServerOauthLoginResponse>(METHOD.mcpServerOauthLogin, {
        name,
        ...(threadId ? { threadId } : {}),
      });
    },

    async reloadMcpServers(): Promise<void> {
      await session.peer.request(METHOD.mcpServerReload, undefined);
    },

    /**
     * 任务列表（04 §3.4）。
     *
     * 两阶段：投影表**立刻**给出可渲染的列表（含状态与日期筛选，内核给不了）；
     * 调用方随后可用 `refreshAuthoritative()` 校正当前可见页的 title/cwd。
     */
    listTasks(filter: ThreadFilter = {}): TaskListItem[] {
      const ids = store.threads.queryThreadIds({ topLevelOnly: true, ...filter });
      return ids
        .map((id) => store.threads.get(id))
        .filter((row): row is ProjectionRow => row !== undefined)
        .map((row) => ({
          threadId: row.thread_id,
          title: row.title,
          status: row.derived_status,
          cwd: row.cwd,
          updatedAt: row.updated_at,
          artifactCount: row.artifact_count,
          fromAutomation: Boolean(row.automation_id),
        }));
    },

    /** 第 ② 步：对当前可见页拉权威元数据。有界（默认 30 条）。 */
    async refreshAuthoritative(threadIds: readonly string[]): Promise<number> {
      const pageSize = options.authoritativePageSize ?? 30;
      const page = threadIds
        .filter((threadId) => !ephemeralThreadIds.has(threadId))
        .slice(0, pageSize);
      const revisions = new Map(page.map((id) => [id, threadRevisions.get(id)]));
      const results = await Promise.allSettled(
        page.map((threadId) =>
          session.peer.request<{ thread: Thread }>(METHOD.threadRead, { threadId }),
        ),
      );
      let refreshed = 0;
      for (const result of results) {
        if (result.status !== 'fulfilled' || !result.value?.thread) continue;
        if (threadRevisions.get(result.value.thread.id) !== revisions.get(result.value.thread.id))
          continue;
        store.threads.upsertFromThread(result.value.thread);
        refreshed += 1;
      }
      return refreshed;
    },

    /**
     * 一致性校正（09 §4.1）：启动时与每 10 分钟一次。
     * 用 `useStateDbOnly` 避免全量扫 rollout（文档明写）。
     */
    async reconcile(): Promise<{ upserted: number; removed: number }> {
      const revisions = new Map(threadRevisions);
      const threads: Thread[] = [];
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const response = await session.peer.request<ThreadListResponse>(METHOD.threadList, {
          limit: 200,
          sortKey: 'recency_at',
          useStateDbOnly: true,
          ...(cursor ? { cursor } : {}),
        });
        threads.push(...(response.data ?? []));
        cursor = response.nextCursor ?? undefined;
        if (cursor && cursors.has(cursor)) throw new Error('任务列表分页游标重复，未删除本机投影');
        if (cursor) cursors.add(cursor);
      } while (cursor);
      for (const thread of threads) {
        if (threadRevisions.get(thread.id) === revisions.get(thread.id))
          store.threads.upsertFromThread(thread);
      }
      const stale = store.threads.idsNotIn(threads.map((t) => t.id));
      for (const id of stale) {
        if (threadRevisions.get(id) === revisions.get(id)) store.threads.remove(id);
      }
      logger?.info('adapter.reconcile.done', { itemCount: threads.length });
      return { upserted: threads.length, removed: stale.length };
    },

    /**
     * 新建任务（03 §4.6）：`thread/start` → `turn/start` → 路由到 `/tasks/:id`。
     * 首页不创建 thread，所以**从首页离开不产生空任务**（03 §1）。
     */
    async createTask(args: {
      readonly input: readonly UserInput[];
      readonly scenarioId?: string;
      readonly overrides?: ComposerOverrides;
      readonly automationId?: string;
      readonly desktopInteractive?: boolean;
      readonly auditText?: string;
      readonly submissionId?: string;
      readonly onCreated?: (threadId: string) => void;
      readonly goalObjective?: string;
      readonly useMemories?: boolean;
    }): Promise<{ threadId: string; turn: Turn; degradations: readonly string[] }> {
      if (session.phase !== 'ready')
        throw new TransportClosedError('执行内核尚未恢复，请稍后创建任务');
      const scenario =
        scenarios.find((s) => s.id === args.scenarioId) ??
        scenarios.find((s) => s.default) ??
        scenarios[0];
      if (!scenario) throw new Error('没有可用的场景包');
      const budget = args.overrides?.budgetLimit ?? scenario.budgetLimit;
      if (budget !== undefined && (!Number.isSafeInteger(budget) || budget < 0))
        throw new Error('任务预算必须是非负安全整数。');
      const model = requireResolvedModel(args.overrides?.model ?? scenario.model);

      const reviewerAvailable = capabilities.isUsable('turn/start.approvalsReviewer');
      const modeId = resolveModeId(args.overrides?.modeId ?? scenario.mode);
      assertModeSendable(modeId, reviewerAvailable);
      const mode = MODES[modeId];

      const cwd = await checkedCwd(args.overrides?.cwd);
      const memoryConfig = await memoryThreadConfig({
        model,
        cwd,
        ...(args.useMemories === undefined ? {} : { useMemories: args.useMemories }),
      });
      const started = await session.peer.request<ThreadStartResponse>(METHOD.threadStart, {
        cwd,
        model,
        // F5：permissions 与 sandbox 互斥，只传一个
        permissions: mode.kernelPermissions,
        approvalPolicy: mode.approvalPolicy,
        approvalsReviewer: mode.approvalsReviewer,
        // F25：整段替换内核底稿。developer_instructions 盖不住「你是谁」
        ...(options.baseInstructions ? { baseInstructions: options.baseInstructions } : {}),
        config: memoryConfig,
      });
      const threadId = started.thread.id;
      if (args.overrides?.agentInstructions)
        writeMeta(
          store.db,
          `evowork.agent.instructions.${threadId}`,
          args.overrides.agentInstructions,
        );
      writeMeta(
        store.db,
        `evowork.memory.use.${threadId}`,
        String(memoryConfig['memories.use_memories']),
      );
      options.store.threads.upsertFromThread(started.thread, {
        firstMessage: args.input
          .filter((part): part is Extract<UserInput, { type: 'text' }> => part.type === 'text')
          .map((part) => part.text)
          .join('\n'),
      });
      args.onCreated?.(threadId);
      session.openThreads.add(threadId);

      const preferredSkills = await preferredSkillsFor(cwd);
      const expanded = expandTurnStart({
        threadId,
        input: args.input,
        scenario,
        overrides: { ...args.overrides, model, cwd },
        readInstructions: options.readInstructions ?? (() => undefined),
        ...(preferredSkills.length > 0 ? { runtime: { preferredSkills } } : {}),
        collaborationModeAvailable: capabilities.isUsable('turn/start.collaborationMode'),
        permissionsFieldAvailable: capabilities.isUsable('turn/start.permissions'),
        approvalsReviewerAvailable: reviewerAvailable,
      });

      const title = deriveTaskTitle(args.input);
      const firstMessage = args.input
        .filter((part): part is Extract<UserInput, { type: 'text' }> => part.type === 'text')
        .map((part) => part.text)
        .join('\n')
        .trim();

      store.threads.upsertFromThread(started.thread, {
        ...expanded.origin,
        ...(args.automationId ? { automationId: args.automationId } : {}),
        ...(firstMessage !== '' ? { firstMessage } : {}),
      });
      // 侧边栏不必等 `thread/started`：那条通知的 name 是 null，而且可能晚于命名。
      options.onUiEvent?.({ type: 'task-created', threadId, title: title ?? null });

      // 保存后再启动正常回合，自动续跑不会抢先绕过模式指令与桌面来源设置。
      const hasGoal = args.goalObjective !== undefined || (budget !== undefined && budget > 0);
      if (hasGoal) {
        await session.peer.request(METHOD.threadGoalSet, {
          threadId,
          objective: args.goalObjective ?? (firstMessage || '完成当前任务并验证交付'),
          status: 'paused',
          tokenBudget: budget && budget > 0 ? budget : null,
        });
        store.threads.setTaskSettings(threadId, {
          budgetLimit: budget && budget > 0 ? budget : null,
        });
      }
      const auditFields = await auditMetadata(threadId, args.submissionId, args.auditText);
      const firstFingerprint = createHash('sha256')
        .update(JSON.stringify([threadId, args.input]))
        .digest('hex');
      if (args.submissionId)
        localQueues.saveReceipt(args.submissionId, threadId, {
          fingerprint: firstFingerprint,
          route: 'start',
        });
      let turnResponse: TurnStartResponse;
      try {
        turnResponse = await startDesktopTurn(
          threadId,
          {
            ...expanded.params,
            ...auditFields,
            ...(args.submissionId ? { clientUserMessageId: args.submissionId } : {}),
          },
          args.desktopInteractive === true && !args.automationId,
          args.submissionId ? deliveryTimeout : undefined,
        );
      } catch (error) {
        if (
          args.submissionId &&
          error instanceof JsonRpcCallError &&
          [ERROR_CODE.invalidParams, ERROR_CODE.invalidRequest, ERROR_CODE.methodNotFound].some(
            (code) => code === error.code,
          )
        )
          localQueues.removeReceipt(args.submissionId);
        throw error;
      }
      if (args.submissionId)
        localQueues.saveReceipt(args.submissionId, threadId, {
          fingerprint: firstFingerprint,
          route: 'start',
          result: { queued: false, degradations: expanded.degradations },
        });

      if (hasGoal) await session.peer.request(METHOD.threadGoalSet, { threadId, status: 'active' });

      /*
       * 起名放在 `turn/start` **之后**：它对这一回合毫无影响，排在前面只会
       * 让第一个字慢一次往返。失败也不抛 —— 一个装饰性字段没写上，
       * 不该把一个已经跑起来的任务变成"创建失败"（见 `setTaskName`）。
       */
      if (title !== undefined) await setTaskName(threadId, title, 'derived');

      return { threadId, turn: turnResponse.turn, degradations: expanded.degradations };
    },

    setTaskName,

    /** 搜索摘要没有回合标识。只读核验原任务，不能为了搜索而恢复任务。 */
    async readTaskItems(threadId: string): Promise<readonly ThreadItem[]> {
      const { thread } = await session.peer.request<ThreadReadResponse>(METHOD.threadRead, {
        threadId,
        includeTurns: true,
      });
      return itemsFromTurns(thread.turns);
    },

    async searchTasks(searchTerm: string): Promise<readonly TaskSearchResult[]> {
      const term = searchTerm.trim();
      if (!term) return [];
      const response = await callExperimental<{
        readonly data?: readonly { readonly thread?: Thread; readonly snippet?: string }[];
      }>(
        EXPERIMENTAL_METHOD.threadSearch,
        { searchTerm: term, limit: 100, sortKey: 'recency_at', sortDirection: 'desc' },
        () => ({ data: [] }),
      );
      const hits: TaskSearchResult[] = [];
      for (const hit of response.data ?? []) {
        if (!hit.thread) continue;
        store.threads.upsertFromThread(hit.thread);
        hits.push({ threadId: hit.thread.id, snippet: hit.snippet ?? hit.thread.name ?? '' });
      }
      // 实验搜索不可用时，标题搜索仍然可用；不把摘要缓存伪装成正文命中。
      if (hits.length === 0) {
        const lower = term.toLocaleLowerCase();
        for (const id of store.threads.queryThreadIds({ topLevelOnly: true })) {
          const row = store.threads.get(id);
          if ((row?.title ?? '').toLocaleLowerCase().includes(lower)) {
            hits.push({ threadId: id, snippet: row?.title ?? '' });
          }
        }
      }
      return hits;
    },

    async searchTaskOccurrences(
      threadId: string,
      searchTerm: string,
    ): Promise<readonly ThreadSearchOccurrence[]> {
      const term = searchTerm.trim();
      if (!term) return [];
      const response = await callExperimental<{
        readonly data?: readonly ThreadSearchOccurrence[];
      }>(
        EXPERIMENTAL_METHOD.threadSearchOccurrences,
        { threadId, searchTerm: term, limit: 100 },
        () => ({ data: [] }),
      );
      return response.data ?? [];
    },

    async forkTask(threadId: string, lastTurnId?: string, ephemeral = false): Promise<string> {
      await taskCwd(threadId);
      const memoryConfig = await memoryThreadConfig({
        model: store.threads.get(threadId)?.model,
        threadId,
      });
      const response = await session.peer.request<{ readonly thread: Thread }>(METHOD.threadFork, {
        threadId,
        config: memoryConfig,
        ...(lastTurnId ? { lastTurnId } : {}),
        excludeTurns: true,
        ...(ephemeral ? { ephemeral: true } : {}),
      });
      if (response.thread.ephemeral) {
        ephemeralThreads.set(response.thread.id, response.thread);
        ephemeralThreadIds.add(response.thread.id);
      } else {
        store.threads.upsertFromThread(response.thread);
        writeMeta(
          store.db,
          `evowork.memory.use.${response.thread.id}`,
          String(memoryConfig['memories.use_memories']),
        );
      }
      session.openThreads.add(response.thread.id);
      return response.thread.id;
    },

    async archiveTask(threadId: string): Promise<void> {
      if (ephemeralThreads.delete(threadId)) {
        ephemeralThreadIds.delete(threadId);
        session.openThreads.delete(threadId);
        localQueues.delete(threadId);
        options.onUiEvent?.({ type: 'task-removed', threadId });
        return;
      }
      await session.peer.request(METHOD.threadArchive, { threadId });
      store.threads.setArchived(threadId, true, now());
      session.openThreads.delete(threadId);
    },

    async deleteTask(threadId: string): Promise<void> {
      approvals.cancel((a) => a.threadId === threadId);
      if (ephemeralThreads.delete(threadId)) {
        ephemeralThreadIds.delete(threadId);
        session.openThreads.delete(threadId);
        localQueues.delete(threadId);
        options.onUiEvent?.({ type: 'task-removed', threadId });
        return;
      }
      await session.peer.request(METHOD.threadDelete, { threadId });
      store.db.prepare('DELETE FROM meta WHERE key = ?').run(`evowork.memory.use.${threadId}`);
      store.threads.remove(threadId);
      session.openThreads.delete(threadId);
      localQueues.delete(threadId);
      options.onUiEvent?.({ type: 'task-removed', threadId });
    },

    /**
     * 在已有任务里发消息。
     *
     * 执行中的输入**入队而不是报错**（04 §5.4）。`thread/queue/*` 是实验方法，
     * 不可用时退回本机队列（09 §3.3）—— 队列内容留在投影表之外由前端持有，
     * 因为它是"还没发生的输入"，不属于任务历史。
     */
    async sendMessage(args: {
      readonly threadId: string;
      readonly input: readonly UserInput[];
      readonly overrides?: ComposerOverrides;
      readonly scenarioId?: string;
      /** 「立即插话」= steer；默认排队（04 §5.5：默认排队） */
      readonly steer?: boolean;
      /** 手动压缩，空输入表示仅压缩。 */
      readonly compactFirst?: boolean;
      readonly submissionId?: string;
      readonly desktopInteractive?: boolean;
      readonly auditText?: string;
    }): Promise<DeliveryResult> {
      const key = args.submissionId;
      const fingerprint = createHash('sha256')
        .update(
          JSON.stringify(
            args.compactFirst
              ? [args.threadId, args.input, 'compact']
              : [args.threadId, args.input],
          ),
        )
        .digest('hex');
      const persisted = key ? localQueues.receipt(key) : undefined;
      const existing = key
        ? (deliveries.get(key) ??
          (persisted
            ? {
                ...persisted,
                result: persisted.result ?? { queued: false, unconfirmed: true, degradations: [] },
              }
            : undefined))
        : undefined;
      if (existing && existing.fingerprint !== fingerprint)
        throw new Error('发送身份与内容不一致，请重新输入。');
      const receipt = existing ?? ({ fingerprint } as NonNullable<typeof existing>);
      const reconcile = async (): Promise<DeliveryResult> => {
        try {
          if (receipt.route === 'queue') {
            if (
              (localQueues.get(args.threadId) ?? []).some(
                (entry) => entry.id === key || entry.clientId === key,
              )
            )
              return { queued: true, degradations: ['回执丢失，已核对排队记录。'] };
            const queue = await session.peer.request<{ data: { clientUserMessageId?: string }[] }>(
              EXPERIMENTAL_METHOD.threadQueueList,
              { threadId: args.threadId, limit: 100 },
              deliveryTimeout,
            );
            if (queue.data.some((entry) => entry.clientUserMessageId === key))
              return { queued: true, degradations: ['回执丢失，已核对排队记录。'] };
          }
          const items = await listAllThreadItemsWithFallback(
            (method, params) => session.peer.request(method, params, deliveryTimeout),
            args.threadId,
          );
          if (items.some((item) => item.type === 'userMessage' && item.clientId === key))
            return {
              queued: false,
              ...(receipt.route === 'steer' ? { steered: true } : {}),
              degradations: ['回执丢失，已核对历史记录。'],
            };
        } catch {
          /* 核对失败不能推断未接受，更不能盲目重发。 */
        }
        return {
          queued: false,
          unconfirmed: true,
          degradations: ['发送结果尚未确认，草稿已保留；再次发送将核对原请求，不会重复投递。'],
        };
      };
      if (receipt.pending) return receipt.pending;
      if (receipt.result && !receipt.result.unconfirmed) return receipt.result;
      if (key) {
        deliveries.set(key, receipt);
        localQueues.saveReceipt(key, args.threadId, {
          fingerprint,
          ...(receipt.route ? { route: receipt.route } : {}),
          ...(receipt.result ? { result: receipt.result } : {}),
        });
      }
      const route = (value: 'queue' | 'steer' | 'start') => {
        receipt.route = value;
        if (key) localQueues.saveReceipt(key, args.threadId, { fingerprint, route: value });
      };
      const execute = async (): Promise<DeliveryResult> => {
        if (existing?.result?.unconfirmed) return reconcile();
        if (session.phase !== 'ready')
          throw new TransportClosedError('执行内核尚未恢复，请稍后继续任务');
        const cwd = await taskCwd(args.threadId, args.overrides?.cwd);
        const row = store.threads.get(args.threadId);
        const running = row?.derived_status === 'running' || row?.derived_status === 'pending';
        if (contextRecovery.inProgress(args.threadId))
          throw new Error('正在压缩这条对话，请稍后再发送。');
        if (args.compactFirst && (running || activeTurns.has(args.threadId)))
          throw new Error('请等当前回合结束后再压缩对话。');
        if (args.compactFirst && !args.input.length) {
          await recoverContext(args.threadId, true);
          return { queued: false, degradations: [] };
        }

        if (running) {
          /*
           * 「立即插话」必须带 `expectedTurnId` —— 它是内核的活动回合前置条件
           * （`v2/turn.rs:312-314`），而且**不接受空串**（`turn_processor.rs:1038`）：
           * 与 `turn/interrupt` 的启动期中断不同，这里没有"不知道就先发"的退路。
           * 漏掉它的表现和当初的中断一模一样 —— 勾了插话就永远发不出去（-32600）。
           */
          const steerTurnId = args.steer ? activeTurnId(args.threadId) : undefined;
          let turnEnded = false;
          if (args.steer && steerTurnId) {
            const auditFields = await auditMetadata(args.threadId, key, args.auditText);
            route('steer');
            try {
              await session.peer.request(
                METHOD.turnSteer,
                {
                  threadId: args.threadId,
                  input: args.input,
                  expectedTurnId: steerTurnId,
                  ...auditFields,
                  ...(key ? { clientUserMessageId: key } : {}),
                },
                deliveryTimeout,
              );
              if (auditFields.responsesapiClientMetadata)
                options.bindAuditTurn?.(
                  args.threadId,
                  Promise.resolve(steerTurnId),
                  auditFields.responsesapiClientMetadata.evowork_audit,
                );
              return { queued: false, steered: true, degradations: [] };
            } catch (error) {
              if (
                !(error instanceof JsonRpcCallError) ||
                error.code !== ERROR_CODE.invalidRequest ||
                !/^(no active turn to steer|expected active turn id `)/.test(error.rpcMessage)
              )
                throw error;
              turnEnded = true;
            }
          }

          route('queue');
          const id = key ?? `q-${now().toString(36)}-${(queueSequence += 1).toString(36)}`;
          const queued =
            options.auditSubmission || pausedQueues.has(args.threadId)
              ? false
              : await callExperimental<
                  { readonly queuedSubmission?: { readonly id?: string } } | false
                >(
                  EXPERIMENTAL_METHOD.threadQueueAdd,
                  { threadId: args.threadId, input: args.input, clientUserMessageId: id },
                  () => false,
                  deliveryTimeout,
                );
          let localStarted = false;
          if (queued === false) {
            const current = localQueues.get(args.threadId) ?? [];
            localQueues.set(args.threadId, [
              ...current,
              {
                id,
                input: args.input,
                ...(options.auditSubmission && args.auditText !== undefined
                  ? { auditText: args.auditText }
                  : {}),
              },
            ]);
            const latest = store.threads.get(args.threadId)?.derived_status;
            if (latest !== 'running' && latest !== 'pending' && !pausedQueues.has(args.threadId)) {
              await this.startNextQueued(args.threadId);
              localStarted = !(localQueues.get(args.threadId) ?? []).some(
                (entry) => entry.id === id,
              );
            }
          }
          /*
           * 想插话但没有可插的回合（任务是 active 的，回合却还没起来）：内核那边
           * `turn/steer` 也只会回 "no active turn to steer"。**改为排队而不是丢掉**，
           * 并把这次改道说出来 —— 用户勾了插话却被排队，不说就是静默降级。
           */
          return {
            queued: !localStarted,
            degradations: localStarted
              ? ['原回合已结束，这条输入已开始执行。']
              : turnEnded
                ? ['原回合已结束或已切换，这条输入已改为排队。']
                : args.steer && !steerTurnId
                  ? ['当前没有可插话的回合，这条输入已改为排队。']
                  : [],
          };
        }

        const scenario =
          scenarios.find((s) => s.id === (args.scenarioId ?? row?.scenario_id)) ??
          scenarios.find((s) => s.default) ??
          scenarios[0];
        if (!scenario) throw new Error('没有可用的场景包');

        const agentInstructions = readMeta(store.db, `evowork.agent.instructions.${args.threadId}`);
        const overrides: ComposerOverrides = {
          ...(agentInstructions ? { agentInstructions } : {}),
          ...(row?.mode_id ? { modeId: resolveModeId(row.mode_id) } : {}),
          ...(row?.permission_id ? { permissions: row.permission_id } : {}),
          ...(row?.model ? { model: row.model } : {}),
          ...args.overrides,
          cwd,
        };
        requireResolvedModel(overrides.model ?? scenario.model);

        const preferredSkills = await preferredSkillsFor(cwd);
        const expanded = expandTurnStart({
          threadId: args.threadId,
          input: args.input,
          scenario,
          overrides,
          readInstructions: options.readInstructions ?? (() => undefined),
          ...(preferredSkills.length > 0 ? { runtime: { preferredSkills } } : {}),
          collaborationModeAvailable: capabilities.isUsable('turn/start.collaborationMode'),
          permissionsFieldAvailable: capabilities.isUsable('turn/start.permissions'),
          approvalsReviewerAvailable: capabilities.isUsable('turn/start.approvalsReviewer'),
        });

        await recoverContext(args.threadId, args.compactFirst);
        const auditFields = await auditMetadata(args.threadId, key, args.auditText);
        route('start');
        session.openThreads.add(args.threadId);
        await startDesktopTurn(
          args.threadId,
          { ...expanded.params, ...auditFields, ...(key ? { clientUserMessageId: key } : {}) },
          args.desktopInteractive === true && !row?.automation_id && !row?.parent_thread_id,
          deliveryTimeout,
        );
        return { queued: false, degradations: expanded.degradations };
      };
      const operation = execute().catch(async (error: unknown) => {
        if (
          key &&
          receipt.route &&
          !(
            error instanceof JsonRpcCallError &&
            [ERROR_CODE.invalidParams, ERROR_CODE.invalidRequest, ERROR_CODE.methodNotFound].some(
              (code) => code === error.code,
            )
          )
        )
          return reconcile();
        if (key) {
          deliveries.delete(key);
          localQueues.removeReceipt(key);
        }
        throw error;
      });
      receipt.pending = operation;
      try {
        const result = await operation;
        receipt.result = result;
        if (key)
          localQueues.saveReceipt(key, args.threadId, {
            fingerprint,
            ...(receipt.route ? { route: receipt.route } : {}),
            result,
          });
        return result;
      } finally {
        delete receipt.pending;
      }
    },

    async listQueuedInputs(threadId: string): Promise<readonly QueuedInput[]> {
      // Ephemeral conversations cannot have native queued submissions.
      if (ephemeralThreadIds.has(threadId)) return [];
      let response: {
        readonly data?: readonly { readonly id?: string; readonly input?: readonly UserInput[] }[];
      };
      try {
        response = await callExperimental(
          EXPERIMENTAL_METHOD.threadQueueList,
          { threadId, limit: 100 },
          () => ({ data: [] }),
        );
      } catch (error) {
        /*
         * 记忆整理、审批复核这类内部线程没有队列。内核回 invalid_request，
         * 不是用户的排队坏了。刷新时把它当成空队列，别再弹「没能刷新排队消息」。
         * 存储故障这类真实错误仍交给调用方。
         */
        if (queueListingRefused(error)) return localQueues.get(threadId) ?? [];
        throw error;
      }
      const remote = (response.data ?? [])
        .filter((entry): entry is { readonly id: string; readonly input?: readonly UserInput[] } =>
          Boolean(entry.id),
        )
        .map((entry) => ({ id: entry.id, input: entry.input ?? [] }));
      const local = localQueues.get(threadId) ?? [];
      return [
        ...remote.filter((entry) => !local.some((item) => item.nativeId === entry.id)),
        ...local,
      ];
    },

    async removeQueuedInput(threadId: string, id: string): Promise<boolean> {
      const local = localQueues.get(threadId) ?? [];
      if (local.some((entry) => entry.id === id && entry.dispatchId))
        throw new Error('这条输入正在核对派发结果，请先继续队列核对。');
      if (local.some((entry) => entry.id === id)) {
        localQueues.set(
          threadId,
          local.filter((entry) => entry.id !== id),
        );
        return true;
      }
      const response = await callExperimental<{ readonly deleted?: boolean }>(
        EXPERIMENTAL_METHOD.threadQueueDelete,
        { threadId, queuedSubmissionId: id },
        () => ({ deleted: false }),
      );
      return response.deleted === true;
    },

    async updateQueuedInput(
      threadId: string,
      id: string,
      text: string,
      references: readonly UserInput[] = [],
    ): Promise<boolean> {
      const input: readonly UserInput[] = [
        ...(text.trim() ? [{ type: 'text' as const, text }] : []),
        ...references.filter((part) => part.type !== 'text'),
      ];
      const local = localQueues.get(threadId) ?? [];
      const localIndex = local.findIndex((entry) => entry.id === id);
      if (local[localIndex]?.dispatchId)
        throw new Error('这条输入正在核对派发结果，请先继续队列核对。');
      if (localIndex >= 0) {
        localQueues.set(
          threadId,
          local.map((entry, index) =>
            index === localIndex
              ? { ...entry, input, ...(options.auditSubmission ? { auditText: text } : {}) }
              : entry,
          ),
        );
        return true;
      }
      const response = await callExperimental<{ readonly queuedSubmission?: unknown } | false>(
        EXPERIMENTAL_METHOD.threadQueueUpdate,
        { threadId, queuedSubmissionId: id, input },
        () => false,
      );
      return response !== false;
    },

    async reorderQueuedInputs(threadId: string, ids: readonly string[]): Promise<boolean> {
      const local = localQueues.get(threadId) ?? [];
      const localById = new Map(local.map((entry) => [entry.id, entry]));
      const localIds = ids.filter((id) => localById.has(id));
      if (localIds.length > 0) {
        const mentioned = new Set(localIds);
        localQueues.set(threadId, [
          ...localIds.map((id) => localById.get(id)!).filter(Boolean),
          ...local.filter((entry) => !mentioned.has(entry.id)),
        ]);
      }

      const remoteIds = ids.filter((id) => !localById.has(id));
      if (remoteIds.length === 0) return true;
      const response = await callExperimental<{ readonly reordered?: boolean } | false>(
        EXPERIMENTAL_METHOD.threadQueueReorder,
        { threadId, queuedSubmissionIds: remoteIds },
        () => false,
      );
      return response !== false && response.reordered !== false;
    },

    /**
     * 当前回合结束后启动下一条**本机降级队列**输入。
     *
     * 当前 app-server 的持久队列由 queue extension 在 thread idle 生命周期中自动
     * 出队。这里若同时调用 `thread/queue/start`，会与内核的自动出队竞争：通知先到、
     * idle 状态稍后落定时请求会报“仍有 active turn”，并产生一次假失败。
     * `thread/queue/add` 降级时才由 EvoWork 自己持有输入，因此只消费 `localQueues`。
     */
    async resumeQueued(threadId: string): Promise<void> {
      await protectStoppedQueue(threadId);
      pausedQueues.delete(threadId);
      if ((localQueues.get(threadId) ?? []).length) return this.startNextQueued(threadId);
      await callExperimental(EXPERIMENTAL_METHOD.threadQueueStart, { threadId }, () => {
        throw new Error('当前版本无法继续队列。');
      });
    },

    async startNextQueued(threadId: string): Promise<void> {
      // 压缩也有独立的 turn/completed，不能让它把排队消息派到本轮追问之前。
      if (
        pausedQueues.has(threadId) ||
        startingQueues.has(threadId) ||
        contextRecovery.inProgress(threadId)
      )
        return;
      startingQueues.add(threadId);
      try {
        for (;;) {
          const queued = localQueues.get(threadId) ?? [];
          const next = queued[0];
          if (!next) return;
          const row = store.threads.get(threadId);
          const cwd = await taskCwd(threadId);
          const scenario =
            scenarios.find((candidate) => candidate.id === row?.scenario_id) ??
            scenarios.find((candidate) => candidate.default) ??
            scenarios[0];
          if (!scenario) return;
          const agentInstructions = readMeta(store.db, `evowork.agent.instructions.${threadId}`);
          const overrides: ComposerOverrides = {
            ...(agentInstructions ? { agentInstructions } : {}),
            ...(row?.mode_id ? { modeId: resolveModeId(row.mode_id) } : {}),
            ...(row?.permission_id ? { permissions: row.permission_id } : {}),
            ...(row?.model ? { model: row.model } : {}),
            cwd,
          };
          requireResolvedModel(overrides.model ?? scenario.model);
          const preferredSkills = await preferredSkillsFor(cwd);
          const expanded = expandTurnStart({
            threadId,
            input: next.input,
            scenario,
            overrides,
            readInstructions: options.readInstructions ?? (() => undefined),
            ...(preferredSkills.length > 0 ? { runtime: { preferredSkills } } : {}),
            collaborationModeAvailable: capabilities.isUsable('turn/start.collaborationMode'),
            permissionsFieldAvailable: capabilities.isUsable('turn/start.permissions'),
            approvalsReviewerAvailable: capabilities.isUsable('turn/start.approvalsReviewer'),
          });
          session.openThreads.add(threadId);
          const dispatchId = next.dispatchId ?? `dispatch-${next.id}`;
          const previous = localQueues.receipt(dispatchId);
          if (previous) {
            if (!previous.result || previous.result.unconfirmed) {
              const items = await listAllThreadItemsWithFallback(
                (method, params) => session.peer.request(method, params, deliveryTimeout),
                threadId,
              );
              if (
                !items.some((item) => item.type === 'userMessage' && item.clientId === dispatchId)
              ) {
                localQueues.pause(threadId);
                throw new Error(
                  '这条排队输入的派发结果尚未确认，队列已暂停；再次继续只核对，不会重复投递。',
                );
              }
              localQueues.saveReceipt(dispatchId, threadId, {
                ...previous,
                result: { queued: false, degradations: [] },
              });
            }
          } else {
            if (contextRecovery.needed(threadId)) {
              await recoverContext(threadId);
              if (pausedQueues.has(threadId)) return;
              // 用户在压缩期间仍然可以编辑或移除排队项，重新取队首。
              continue;
            }
            localQueues.set(
              threadId,
              queued.map((entry) => (entry.id === next.id ? { ...entry, dispatchId } : entry)),
            );
            const fingerprint = createHash('sha256')
              .update(JSON.stringify([threadId, next.input]))
              .digest('hex');
            const auditFields = await auditMetadata(threadId, dispatchId, next.auditText);
            localQueues.saveReceipt(dispatchId, threadId, { fingerprint, route: 'start' });
            try {
              await startDesktopTurn(
                threadId,
                { ...expanded.params, ...auditFields, clientUserMessageId: dispatchId },
                false,
                deliveryTimeout,
              );
              localQueues.saveReceipt(dispatchId, threadId, {
                fingerprint,
                route: 'start',
                result: { queued: false, degradations: [] },
              });
            } catch (error) {
              localQueues.pause(threadId);
              if (
                error instanceof JsonRpcCallError &&
                [
                  ERROR_CODE.invalidParams,
                  ERROR_CODE.invalidRequest,
                  ERROR_CODE.methodNotFound,
                ].some((code) => code === error.code)
              ) {
                localQueues.removeReceipt(dispatchId);
                localQueues.set(
                  threadId,
                  (localQueues.get(threadId) ?? []).map((entry) => {
                    const { dispatchId: _id, ...rest } = entry;
                    return entry.id === next.id ? rest : entry;
                  }),
                );
              }
              throw error;
            }
          }
          const acceptedId = next.clientId ?? next.id;
          const originalReceipt = localQueues.receipt(acceptedId);
          if (originalReceipt)
            localQueues.saveReceipt(acceptedId, threadId, {
              ...originalReceipt,
              result: { queued: false, degradations: ['这条输入已接受，未重复投递。'] },
            });
          // 请求成功后再移除；失败时保留，避免一次暂时故障把用户排队的输入吞掉。
          localQueues.set(
            threadId,
            (localQueues.get(threadId) ?? []).filter((entry) => entry.id !== next.id),
          );
          options.onUiEvent?.({ type: 'queue-changed', threadId });
          const latest = store.threads.get(threadId)?.derived_status;
          if (!previous || latest === 'running' || latest === 'pending') return;
        }
      } finally {
        startingQueues.delete(threadId);
      }
    },

    /**
     * 中断（04 §5.5）。
     *
     * **`turnId` 是必填的**：内核的 `TurnInterruptParams` 两个字段都没有 `Option`
     * （`app-server-protocol/src/protocol/v2/turn.rs:327-330`），少一个就在反序列化阶段
     * 被打回 -32600 `Invalid request: missing field \`turnId\``。表现是**「停止」永远点不动**，
     * 而 Q14 让 `rpcMessage` 不进 `Error.message`，用户只看得到一个裸错误码 ——
     * 所以失败时至少要把 JSON-RPC code 记下来，否则下次还是只能靠猜。
     *
     * 空串是内核定义的「启动期中断」：跳过活动回合校验、提交同一个 `Op::Interrupt`
     * 后立刻应答（`turn_processor.rs:1599`、`1635`）。回合还没开始（`turn/started` 没到）
     * 时只能用它。带真实 `turnId` 时内核**等到 `TurnAborted` 才应答**，
     * 因此那条路径上 Promise resolve 意味着真的停住了。
     */
    async interrupt(threadId: string, expectedTurnId?: string): Promise<void> {
      const current = activeTurnId(threadId);
      if (expectedTurnId && current && current !== expectedTurnId) return;
      await interruptTask(threadId, expectedTurnId);
    },

    /** 回合停止不等于统一执行的后台进程退出。只操作这个任务的官方 processId。 */
    terminateTaskCommands,

    /** 把持久化对话截到某回合之前；内核明确保证它不改工作区文件。 */
    async revertTask(threadId: string, beforeTurnId: string): Promise<void> {
      await session.peer.request(METHOD.threadRevert, { threadId, beforeTurnId });
    },

    /**
     * 打开任务（04 §9：< 300ms 出内容）。
     *
     * 先返回投影表缓存的摘要让 UI 立刻渲染，再用分页历史校正 ——
     * 摘要**不是权威副本**（09 §4.2），所以调用方必须用第二个返回值覆盖第一个。
     *
     * 内核默认一页 25 条、上限 100（`THREAD_ITEMS_DEFAULT_LIMIT` /
     * `THREAD_ITEMS_MAX_LIMIT`），条目形状是 `{ turnId, item }` 不是裸 `ThreadItem`。
     * 这里按页拉完并解开，否则长对话只看到第一页，或整页都因没有顶层 `type` 画不出来。
     */
    async openTask(threadId: string): Promise<{
      readonly cached: ReturnType<Store['readItemDigest']>;
      readonly items: Promise<readonly ThreadItem[]>;
      readonly latestTurn: Promise<Turn | undefined>;
      readonly turns: Promise<readonly Turn[]>;
    }> {
      if (session.phase !== 'ready')
        throw new TransportClosedError('执行内核尚未恢复，请稍后创建任务');
      await taskCwd(threadId);
      session.openThreads.add(threadId);
      const ephemeral = ephemeralThreads.get(threadId);
      if (ephemeral) {
        const turns = ephemeral.turns ?? [];
        return {
          cached: [],
          items: Promise.resolve(itemsFromTurns(turns)),
          latestTurn: Promise.resolve(turns.at(-1)),
          turns: Promise.resolve(turns),
        };
      }
      const cached = store.readItemDigest(threadId);
      const revision = threadRevisions.get(threadId);
      await protectStoppedQueue(threadId);
      const resumed = readHistoryThread(threadId).catch(() => undefined);
      const items = (async () => {
        const response = await resumed;
        return listAllThreadItemsWithFallback(
          (method, params) => session.peer.request(method, params),
          threadId,
          response?.thread.turns,
        );
      })();
      // 回合分页可能比正文失败慢；立即登记拒绝处理，保留原 promise 给调用方报告失败。
      void items.catch(() => undefined);
      const turns = (async () => {
        try {
          const listed: Turn[] = [];
          let cursor: string | undefined;
          for (let page = 0; page < ITEM_LIST_PAGE_CAP; page += 1) {
            const response = await session.peer.request<{
              readonly data?: readonly Turn[];
              readonly nextCursor?: string | null;
            }>(METHOD.threadTurnsList, {
              threadId,
              limit: ITEM_LIST_PAGE_SIZE,
              sortDirection: 'desc',
              itemsView: 'summary',
              ...(cursor ? { cursor } : {}),
            });
            listed.push(...(response.data ?? []));
            if (!response.nextCursor) break;
            cursor = response.nextCursor;
          }
          return listed.length > 0 ? listed.reverse() : ((await resumed)?.thread.turns ?? []);
        } catch {
          // 老内核没有回合分页时，resume 返回的回合仍是协议提供的时间真源。
          return (await resumed)?.thread.turns ?? [];
        }
      })().then((history) => {
        // A live turn/started notification remains authoritative while paged
        // history temporarily reconstructs the same turn as interrupted.
        const live = activeTurns.get(threadId);
        if (!live) return history;
        const current = history.map((turn) =>
          turn.id === live && turn.status === 'interrupted'
            ? { ...turn, status: 'inProgress' as const }
            : turn,
        );
        return current.some((turn) => turn.id === live)
          ? current
          : [
              ...current,
              {
                id: live,
                status: 'inProgress' as const,
                items: [],
                itemsView: 'notLoaded' as const,
              },
            ];
      });
      const latestTurn = turns.then(async (history) => {
        const turn = history.at(-1);
        const thread = (await resumed)?.thread;
        if (threadRevisions.get(threadId) === revision) restoreContextOverflow(threadId, turn);
        if (thread && threadRevisions.get(threadId) === revision) {
          const status = store.threads.upsertFromThread({ ...thread, turns: turn ? [turn] : [] });
          options.onUiEvent?.({ type: 'task-status', threadId, status });
        }
        return turn;
      });
      return { cached, items, latestTurn, turns };
    },

    closeTask(threadId: string): void {
      session.openThreads.delete(threadId);
    },

    /** 任务级设置（04 §4）：下一次 `turn/start` 生效，**不追溯已发生的回合**。 */
    setTaskSettings(
      threadId: string,
      settings: {
        readonly modeId?: ModeId;
        readonly permissions?: string;
        readonly model?: string;
        readonly budgetLimit?: number | null;
      },
    ): void {
      store.threads.setTaskSettings(threadId, {
        ...(settings.modeId ? { modeId: settings.modeId } : {}),
        ...(settings.permissions ? { permissionId: settings.permissions } : {}),
        ...(settings.model ? { model: settings.model } : {}),
        ...(settings.budgetLimit !== undefined ? { budgetLimit: settings.budgetLimit } : {}),
      });
    },

    async getGoal(threadId: string): Promise<ThreadGoal | undefined> {
      const response = await session.peer.request<{ readonly goal?: ThreadGoal | null }>(
        METHOD.threadGoalGet,
        { threadId },
      );
      return response.goal ?? undefined;
    },

    async setGoal(
      threadId: string,
      changes: {
        readonly objective?: string;
        readonly status?: ThreadGoalStatus;
        readonly tokenBudget?: number | null;
      },
    ): Promise<ThreadGoal | undefined> {
      if (changes.status === 'active') await goalStopTasks.get(threadId);
      if (changes.status === 'active' && !session.openThreads.has(threadId)) {
        const resumed = await session.peer.request<ThreadResumeResponse>(METHOD.threadResume, {
          threadId,
          config: await memoryThreadConfig({ model: store.threads.get(threadId)?.model, threadId }),
        });
        store.threads.upsertFromThread(resumed.thread);
        session.openThreads.add(threadId);
      }
      const wasPaused = pausedGoals.has(threadId);
      if (changes.status === 'active') pausedGoals.delete(threadId);
      const response = await session.peer
        .request<{ readonly goal?: ThreadGoal }>(METHOD.threadGoalSet, { threadId, ...changes })
        .catch((error: unknown) => {
          if (wasPaused) pausedGoals.add(threadId);
          throw error;
        });
      if (response.goal)
        store.threads.setTaskSettings(threadId, { budgetLimit: response.goal.tokenBudget });
      return response.goal;
    },

    /** 用户暂停：持久化目标后确认回合与后台命令均停止。内部准备目标仍使用 setGoal。 */
    async pauseGoal(
      threadId: string,
      changes: { readonly objective?: string; readonly tokenBudget?: number | null } = {},
    ): Promise<ThreadGoal | undefined> {
      pausedGoals.add(threadId);
      let goal: ThreadGoal | undefined;
      try {
        await stopGoalExecution(
          threadId,
          async () => {
            goal = await this.setGoal(threadId, { ...changes, status: 'paused' });
          },
          async () => {
            const latest = await this.getGoal(threadId);
            // 在途 update_goal 可能与暂停写入竞态；停止后校正仍属于暂停操作，恢复须等待。
            goal =
              latest && latest.status !== 'paused'
                ? await this.setGoal(threadId, { status: 'paused' })
                : (latest ?? goal);
          },
        );
        await goalStopTasks.get(threadId);
        return goal;
      } catch (error) {
        throw new Error('暂停目标未能确认停止执行，请检查任务并重试暂停或点击停止。', {
          cause: error,
        });
      }
    },

    async clearGoal(threadId: string): Promise<void> {
      await session.peer.request(METHOD.threadGoalClear, { threadId });
      pausedGoals.delete(threadId);
      store.threads.setTaskSettings(threadId, { budgetLimit: null });
    },

    /** 设定预算（Q11：用内核的 `ThreadGoal.tokenBudget`，不自建）。 */
    async setBudget(threadId: string, budget: number): Promise<void> {
      const currentResponse = await session.peer.request<{ readonly goal?: ThreadGoal | null }>(
        METHOD.threadGoalGet,
        { threadId },
      );
      await session.peer.request(METHOD.threadGoalSet, {
        threadId,
        ...(!currentResponse.goal
          ? {
              objective: store.threads.get(threadId)?.first_message?.trim() || '完成当前任务',
              status: 'active' as const,
            }
          : {}),
        tokenBudget: budget,
      });
      store.threads.setTaskSettings(threadId, { budgetLimit: budget });
    },

    /** 当前不可用的能力，供设置页「本机能力」列出（09 §3.3：降级一律显式）。 */
    /**
     * 「本次任务内都允许」能不能给（10 §3.3）。
     *
     * 转发审批路由的判断而不是让 UI 自己算：那条规则（批量变更与删除不给）
     * 只该有一个定义处 —— 复制到前端去，两边迟早会不一致，而不一致的那一侧
     * 是"多给了一个一键放开写权限的按钮"。
     */
    allowsAcceptForSession(approval: PendingApproval): boolean {
      return approvals.allowsAcceptForSession(approval);
    },

    degradations(): CapabilityReport[] {
      return capabilities.unavailable();
    },

    /*
     * ── 内核镜像（spec §2.3）────────────────────────────────────────────
     *
     * 本机 `project_local` 是真源，这三个方法是**尽力而为**的同步。
     * 全部走 `callExperimental`：不可用或调用失败时走 fallback，**不抛错** ——
     * 用户点「新建空间」看到的应该是空间建好了，而不是一个他无法处理的错误。
     * 失败进结构化日志（方法名 + 错误码，无路径正文，见 `callExperimental`）。
     *
     * 但只吞**降级**：`callExperimental` 只在 `classifyFailure().degraded` 为 true
     * （目前只有 -32601 method not found）时才走 fallback，其余错误原样抛出 ——
     * 内核进程崩了不是"镜像没同步"，那是 App 出事了。
     */

    /** 成功返回内核 project id；不可用或失败返回 undefined。 */
    async mirrorProjectCreate(input: {
      readonly name: string;
      readonly rootPath: string;
      readonly idempotencyKey: string;
    }): Promise<string | undefined> {
      const params: ProjectCreateParams = {
        name: input.name,
        roots: [{ path: input.rootPath }],
        // 必填字段（`v2/project.rs:92` 是 String 不是 Option）：漏了它是参数解析错误，
        // 而镜像调用失败是静默的，于是"内核那边永远建不出空间"会没有任何征兆
        idempotencyKey: input.idempotencyKey,
      };
      const result = await callExperimental<{ project?: { id?: string } } | undefined>(
        EXPERIMENTAL_METHOD.projectCreate,
        params,
        () => undefined,
      );
      return result?.project?.id;
    },

    async mirrorProjectUpdate(input: {
      readonly kernelId: string;
      readonly name: string;
    }): Promise<void> {
      const params: ProjectUpdateParams = { projectId: input.kernelId, name: input.name };
      await callExperimental<unknown>(EXPERIMENTAL_METHOD.projectUpdate, params, () => undefined);
    },

    async mirrorProjectDelete(kernelId: string): Promise<void> {
      const params: ProjectDeleteParams = { projectId: kernelId };
      await callExperimental<unknown>(EXPERIMENTAL_METHOD.projectDelete, params, () => undefined);
    },
  };
}

export type Adapter = ReturnType<typeof createAdapter>;

function record(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** 内核 `THREAD_ITEMS_MAX_LIMIT`（app-server `thread_processor.rs`）。 */
const ITEM_LIST_PAGE_SIZE = 100;
/** 防止 `nextCursor` 永远非空时死循环。50 页 × 100 = 5000 条，远超当前对话长度。 */
const ITEM_LIST_PAGE_CAP = 50;

/** 内核明确表示这条线程没有可列出的队列，刷新应得到空列表而不是失败。 */
function queueListingRefused(error: unknown): boolean {
  return (
    error instanceof JsonRpcCallError &&
    error.code === ERROR_CODE.invalidRequest &&
    /^(ephemeral thread does not support queued submissions|thread not found:|session .+ is archived\.|direct app-server input is not allowed)/.test(
      error.rpcMessage,
    )
  );
}

/**
 * `thread/items/list` 的 `data[]` 是 `{ turnId, item }`（`ThreadItemEntry`）。
 *
 * 解开 `.item`。顺带接受测试夹具里直接塞 `ThreadItem` 的旧形状 —— 两种都没有
 * 顶层 `type` 时返回 undefined，让调用方跳过，而不是把包装对象当成一条消息。
 */
function itemFromListEntry(entry: ThreadItemEntry | ThreadItem | unknown): ThreadItem | undefined {
  if (!entry || typeof entry !== 'object') return undefined;
  const rec = entry as Record<string, unknown>;
  const nested = rec.item;
  if (nested && typeof nested === 'object') {
    const item = nested as ThreadItem;
    if (typeof item.id === 'string' && typeof item.type === 'string') {
      return typeof rec.turnId === 'string'
        ? ({ ...item, _turnId: rec.turnId } as unknown as ThreadItem)
        : item;
    }
  }
  if (typeof rec.id === 'string' && typeof rec.type === 'string' && rec.item === undefined) {
    return rec as ThreadItem;
  }
  return undefined;
}

async function listAllThreadItems(
  request: <T>(method: string, params?: unknown) => Promise<T>,
  threadId: string,
): Promise<readonly ThreadItem[]> {
  const items: ThreadItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < ITEM_LIST_PAGE_CAP; page += 1) {
    const response = await request<ThreadItemsListResponse>(METHOD.threadItemsList, {
      threadId,
      limit: ITEM_LIST_PAGE_SIZE,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    for (const entry of response.data ?? []) {
      const item = itemFromListEntry(entry);
      if (item) items.push(item);
    }
    const next = response.nextCursor;
    if (next === undefined || next === null || next === '') return items;
    cursor = next;
  }
  throw new Error('任务历史超出分页读取上限，未能取得完整记录。');
}

/**
 * `thread/items/list` 已进入协议，但内核会在当前 ThreadStore 不支持分页时回 -32601。
 * 这不是“任务没有历史”，而是该后端仍要求用兼容的 `thread/read(includeTurns)` 一次性读取。
 * 只对 method-not-found 回退；连接中断、损坏响应等真实故障仍原样交给 UI。
 */
async function listAllThreadItemsWithFallback(
  request: <T>(method: string, params?: unknown) => Promise<T>,
  threadId: string,
  resumedTurns?: readonly Turn[],
): Promise<readonly ThreadItem[]> {
  try {
    return await listAllThreadItems(request, threadId);
  } catch (err: unknown) {
    if (!(err instanceof JsonRpcCallError) || !err.isMethodNotFound) throw err;
    if (resumedTurns && resumedTurns.length > 0) return itemsFromTurns(resumedTurns);
    const response = await request<ThreadReadResponse>(METHOD.threadRead, {
      threadId,
      includeTurns: true,
    });
    return itemsFromTurns(response.thread.turns);
  }
}

/** 保留每个 item 的回合归属：过程分组、单回合 diff 与回滚都依赖它。 */
function itemsFromTurns(turns: readonly Turn[]): readonly ThreadItem[] {
  return turns.flatMap((turn) =>
    turn.items.map((item) => ({ ...item, _turnId: turn.id }) as unknown as ThreadItem),
  );
}
