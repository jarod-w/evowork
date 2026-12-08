/**
 * 审批路由与超时策略（10 §3，F14）。
 *
 * ## 为什么这个文件不能被简化成"把请求转给 UI"
 *
 * 审批是 **server→client request**，内核发出后**会一直等**（10 §3.1 原话）。这一条事实
 * 决定了三件必须在这一层解决的事：
 *
 * 1. **必须有超时策略** —— 但两类任务的策略相反（10 §3.6）：
 *    · 交互式任务：**不自动拒绝**（用户回来还能继续，自动拒绝会白白丢掉进度）；
 *    · 定时任务：**超时 10 分钟自动 Decline**，run 记 `FAILED / APPROVAL_TIMEOUT`
 *      （没人看着，挂在审批上会一直占着并发额度）。
 * 2. **必须能在任何页面看到待审批** —— 所以这里维护一个跨任务的待审批队列（10 §3.5）。
 * 3. **Cancel 与 Decline 要分清** —— 前者结束整个动作，后者只拒绝这一次、agent 可换路。
 *    这个区分要透到 UI 的按钮上，所以类型里就分开。
 */
import { SERVER_REQUEST } from '@evowork/protocol';
import type { Logger } from '@evowork/logging';

export type ApprovalKind = 'command' | 'fileChange' | 'permissions' | 'userInput' | 'mcp';

export type ApprovalDecision =
  /** 允许这一次 */
  | 'accept'
  /** 本次任务内都允许（10 §3.3：批量变更时**不提供**这一项） */
  | 'acceptForSession'
  /** 只拒绝这一次，agent 可以换路 */
  | 'decline'
  /** 结束整个动作 */
  | 'cancel';

/**
 * 审批卡要展示的一条文件改动。
 *
 * **不带 diff**：卡片只画路径、动作与「是否在工作空间之外」，
 * 在这个边界就把正文丢掉，文件内容根本不进入审批链路（Q14）。
 */
export interface ApprovalFileChange {
  readonly path: string;
  readonly kind: 'add' | 'delete' | 'update' | undefined;
  /** 10 §3.3：工作空间之外的文件要标注并排在最前 */
  readonly outsideWorkspace: boolean;
  /** 重命名的目标路径 */
  readonly movePath?: string;
}

export interface PendingApproval {
  readonly id: string;
  readonly kind: ApprovalKind;
  readonly threadId: string;
  readonly turnId?: string;
  readonly itemId?: string;
  /** 原始 params，交给 UI 渲染审批卡（10 §3.2–3.4） */
  readonly params: Record<string, unknown>;
  /**
   * 文件改动清单。**内核的审批 RPC 不带它**，由适配层按 `itemId` 反查
   * （见 `FileChangeRequestApprovalParams` 的注释）。
   *
   * `undefined` 是第三种状态：**没查到**，不是"零个文件"。
   * 两者必须分开 —— 以前合并成 `?? []`，卡片就笃定地写着「将改动 0 个文件」。
   */
  readonly fileChanges?: readonly ApprovalFileChange[] | undefined;
  /**
   * 内核 MCP 工具审批（`mcpToolApproval`）对应的那次工具调用。**审批请求不带 item id**
   * （`v2/mcp.rs` 的 `McpServerElicitationRequestParams` 那条 TODO），但内核先发
   * `item/started` 再问（`mcp_tool_call.rs` 的 `notify_mcp_tool_call_started` 早于
   * `maybe_request_mcp_tool_approval`），所以由适配层从 item 流里认回来。
   * `undefined` = 没认出来（不是「没有参数」）。
   */
  readonly mcpToolCall?: McpToolCallRef | undefined;
  readonly receivedAtMs: number;
  /** 是否是无人值守的定时任务（决定超时策略） */
  readonly unattended: boolean;
}

/** 一次 MCP 工具调用：哪个连接器、哪个工具、什么参数（参数原样，只给本机审批卡用） */
export interface McpToolCallRef {
  readonly server: string;
  readonly tool: string;
  readonly arguments: unknown;
}

export interface ApprovalReply {
  readonly decision: ApprovalDecision;
  /** 追问卡（`item/tool/requestUserInput`）的自由文本或选项 id */
  readonly answer?: string;
  readonly optionId?: string;
  /**
   * 追问的**逐题**答案（问题 id → 答案）。内核发的是一组问题、要的是一份按 id 归位的
   * 答案表；只回一个裸 `answer` 的话，第二个问题的答案就凭空消失了，而且不报错。
   */
  readonly answers?: Readonly<Record<string, string>>;
}

export interface ApprovalTimeoutPolicy {
  /** 提醒一次（发系统通知）。10 §3.6：5 分钟 */
  readonly remindAfterMs: number;
  /** 标记为"已等待很久"并在列表里置顶。10 §3.6：30 分钟 */
  readonly escalateAfterMs: number;
  /** 无人值守时自动拒绝。10 §3.6：定时任务 10 分钟；交互式为 `null`（**不自动拒绝**） */
  readonly autoDeclineAfterMs: number | null;
}

export const INTERACTIVE_POLICY: ApprovalTimeoutPolicy = {
  remindAfterMs: 5 * 60_000,
  escalateAfterMs: 30 * 60_000,
  autoDeclineAfterMs: null,
};

export const UNATTENDED_POLICY: ApprovalTimeoutPolicy = {
  remindAfterMs: 60_000,
  escalateAfterMs: 5 * 60_000,
  autoDeclineAfterMs: 10 * 60_000,
};

export interface ApprovalRouterOptions {
  /** 把审批交给 UI；resolve 即用户的决定。UI 不回复时这个 Promise 就一直悬着（正常） */
  readonly ask: (approval: PendingApproval) => Promise<ApprovalReply>;
  /** 这个 thread 是不是定时任务（无人值守）。默认按交互式处理 —— 更保守 */
  readonly isUnattended?: (threadId: string) => boolean;
  readonly onPendingChanged?: (pending: readonly PendingApproval[]) => void;
  /** 到点提醒 / 升级 / 自动拒绝时回调，供通知中心与 automation_run 落库使用 */
  readonly onTimeoutStage?: (
    approval: PendingApproval,
    stage: 'remind' | 'escalate' | 'auto-decline',
  ) => void;
  /**
   * 按 `itemId` 反查这次审批涉及的文件改动。查不到返回 undefined ——
   * **不要返回空数组**，那等于说"一个文件都不改"。
   */
  readonly lookupFileChanges?: (input: {
    readonly threadId: string;
    readonly turnId?: string;
    readonly itemId?: string;
  }) => readonly ApprovalFileChange[] | undefined;
  /**
   * 认回这次 MCP 工具审批对应的工具调用（同一任务、同一连接器、正在进行的那一次）。
   * 认不准（零个或多个）就返回 undefined —— 卡片宁可说「参数未知」，也不能张冠李戴。
   */
  readonly lookupMcpToolCall?: (input: {
    readonly threadId: string;
    readonly turnId?: string;
    readonly server: string;
  }) => McpToolCallRef | undefined;
  readonly logger?: Logger;
  readonly now?: () => number;
  readonly setTimeoutFn?: typeof setTimeout;
  readonly clearTimeoutFn?: typeof clearTimeout;
}

const KIND_BY_METHOD: Readonly<Record<string, ApprovalKind>> = {
  [SERVER_REQUEST.commandExecutionRequestApproval]: 'command',
  [SERVER_REQUEST.fileChangeRequestApproval]: 'fileChange',
  [SERVER_REQUEST.permissionsRequestApproval]: 'permissions',
  [SERVER_REQUEST.toolRequestUserInput]: 'userInput',
  [SERVER_REQUEST.mcpServerElicitation]: 'mcp',
};

/**
 * 内核对回复的形状要求（`v2/item.rs`）。
 *
 * 审批类回复 `{ decision }`；追问类回复的是答案而不是决定 ——
 * 混用会让内核收到一个它不认识的形状，而那个错误要等到真实运行时才出现。
 */
function toWireReply(
  kind: ApprovalKind,
  reply: ApprovalReply,
  params: Record<string, unknown>,
): Record<string, unknown> {
  if (kind === 'mcp') {
    const tool = mcpToolApproval(params);
    if (tool) {
      /*
       * 内核的 MCP 工具审批：同意 = `accept` + 空 content（`parse_mcp_tool_approval_elicitation_response`
       * 把「没有答案」读成 Approved）；「本次任务内都允许」= `_meta.persist = "session"`，
       * 只在内核自己给了这个选项时才回（给了也会被 writes / prompt 档降回「这一次」，
       * `normalize_approval_decision_for_mode`）。
       */
      const accepted = reply.decision === 'accept' || reply.decision === 'acceptForSession';
      return {
        action: reply.decision === 'cancel' ? 'cancel' : accepted ? 'accept' : 'decline',
        content: null,
        _meta:
          reply.decision === 'acceptForSession' && tool.persist.includes('session')
            ? { persist: 'session' }
            : null,
      };
    }
    const form = elicitationChoice(params);
    const action =
      reply.decision === 'cancel'
        ? 'cancel'
        : reply.decision === 'accept' &&
            form &&
            reply.optionId &&
            form.options.includes(reply.optionId)
          ? 'accept'
          : 'decline';
    return {
      action,
      content: action === 'accept' && form ? { [form.field]: reply.optionId } : null,
      _meta: null,
    };
  }
  if (kind === 'userInput') {
    /*
     * 内核要的是**按问题 id 归位的答案**：
     * `ToolRequestUserInputResponse { answers: { [id]: { answers: [...] } } }`
     * （`v2/item.rs:1744-1753` 的 `questions` 与它对称）。
     *
     * 回一个裸 `answer` / `optionId` 不会报错 —— 内核 `unwrap_or_else` 兜一个空 map
     * （`bespoke_event_handling.rs:1676-1681`），于是用户填了什么，工具都收不到，
     * 而两边都不出声。这正是"写错了不报错"最贵的那一种。
     *
     * 只答第一个问题：审批卡当前也只画一个（`approval-card.tsx` 的 `question`/`options`）。
     * 多问题要一起答，得先让那张卡支持，不能在这里假装答全了。
     */
    if (reply.decision === 'cancel') return { answers: {} };
    const questions = Array.isArray(params.questions)
      ? (params.questions as readonly Record<string, unknown>[])
      : [];
    const ids = new Set(
      questions.map((q) => q.id).filter((id): id is string => typeof id === 'string' && id !== ''),
    );
    const wire: Record<string, { answers: string[] }> = {};
    // 逐题答案（卡片现在把每道题都画出来了）
    for (const [id, value] of Object.entries(reply.answers ?? {})) {
      if (ids.has(id) && value !== '') wire[id] = { answers: [value] };
    }
    // 兼容只给了一个答案的调用方（如自动拒绝路径）：落到第一道题上
    if (Object.keys(wire).length === 0) {
      const first = [...ids][0];
      const value = reply.optionId ?? reply.answer;
      if (first && value) wire[first] = { answers: [value] };
    }
    return { answers: wire };
  }
  if (kind === 'permissions') {
    /*
     * 内核要的是**授予了什么**，不是"同不同意"：
     * `PermissionsRequestApprovalResponse { permissions, scope, strictAutoReview? }`
     * （`v2/permissions.rs:799-807`）。
     *
     * 回 `{ decision }` 同样不报错 —— 兜底是一个空 profile
     * （`bespoke_event_handling.rs:1874-1882`），于是「允许」和「拒绝」给出的东西一样多：
     * 都是零。用户点了允许，智能体还是被挡住，而界面上看不出任何异常。
     *
     * 同意 = 把请求里的 profile 原样回授。**这里不做裁剪**：内核随后会拿它与
     * 环境的策略上下文求交（同文件 `granted_permissions` 那几行），
     * 我们再削一刀只会得到一个谁也说不清的结果。
     */
    const requested = (params.permissions ?? {}) as Record<string, unknown>;
    const accepted = reply.decision === 'accept' || reply.decision === 'acceptForSession';
    return {
      permissions: accepted
        ? {
            ...(requested.network ? { network: requested.network } : {}),
            ...(requested.fileSystem ? { fileSystem: requested.fileSystem } : {}),
          }
        : {},
      scope: reply.decision === 'acceptForSession' ? 'session' : 'turn',
    };
  }
  return { decision: reply.decision };
}

export function createApprovalRouter(options: ApprovalRouterOptions) {
  const now = options.now ?? (() => Date.now());
  const setTimeoutFn = options.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;

  const pending = new Map<string, PendingApproval>();
  const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
  let counter = 0;
  const cancellations = new Map<string, (reply: ApprovalReply) => void>();

  function emitPending(): void {
    // 按到达顺序（10 §3.5：多个待审批按到达顺序逐个处理，**不做"全部允许"**）
    const list = [...pending.values()].sort((a, b) => a.receivedAtMs - b.receivedAtMs);
    options.onPendingChanged?.(list);
  }

  function clearTimers(id: string): void {
    for (const timer of timers.get(id) ?? []) clearTimeoutFn(timer);
    timers.delete(id);
  }

  async function handle(method: string, rawParams: unknown): Promise<Record<string, unknown>> {
    const kind = KIND_BY_METHOD[method];
    if (!kind) {
      throw new Error(`未支持的服务端请求：${method}`);
    }
    const params = (rawParams ?? {}) as Record<string, unknown>;
    const threadId = typeof params.threadId === 'string' ? params.threadId : '';
    const unattended = threadId ? (options.isUnattended?.(threadId) ?? false) : false;
    // CU 必须绑定活动回合，自动化不允许触发任何准入提示。
    if (
      kind === 'mcp' &&
      params.serverName === 'cua_repl' &&
      (unattended || !threadId || typeof params.turnId !== 'string')
    ) {
      return toWireReply(kind, { decision: 'decline' }, params);
    }
    const toolApproval = kind === 'mcp' ? mcpToolApproval(params) : undefined;
    const id = `apv_${++counter}`;

    const turnId = typeof params.turnId === 'string' ? params.turnId : undefined;
    const itemId = typeof params.itemId === 'string' ? params.itemId : undefined;
    const fileChanges =
      kind === 'fileChange'
        ? options.lookupFileChanges?.({
            threadId,
            ...(turnId ? { turnId } : {}),
            ...(itemId ? { itemId } : {}),
          })
        : undefined;

    const mcpToolCall =
      toolApproval && typeof params.serverName === 'string'
        ? options.lookupMcpToolCall?.({
            threadId,
            ...(turnId ? { turnId } : {}),
            server: params.serverName,
          })
        : undefined;

    const approval: PendingApproval = {
      id,
      kind,
      threadId,
      ...(turnId ? { turnId } : {}),
      ...(itemId ? { itemId } : {}),
      params,
      ...(fileChanges ? { fileChanges } : {}),
      ...(mcpToolCall ? { mcpToolCall } : {}),
      receivedAtMs: now(),
      unattended,
    };
    pending.set(id, approval);
    emitPending();

    options.logger?.info('adapter.approval.received', {
      threadId: threadId || undefined,
      reason: kind.toUpperCase(),
      // **不记 command / diff / question 正文**（10 §6 的"不记什么"）
    });

    const policy = unattended ? UNATTENDED_POLICY : INTERACTIVE_POLICY;
    const stageTimers: ReturnType<typeof setTimeout>[] = [];
    let autoDeclined = false;

    const decided = new Promise<ApprovalReply>((resolve) => {
      cancellations.set(id, resolve);
      stageTimers.push(
        setTimeoutFn(() => options.onTimeoutStage?.(approval, 'remind'), policy.remindAfterMs),
      );
      stageTimers.push(
        setTimeoutFn(() => options.onTimeoutStage?.(approval, 'escalate'), policy.escalateAfterMs),
      );
      if (policy.autoDeclineAfterMs !== null) {
        stageTimers.push(
          setTimeoutFn(() => {
            autoDeclined = true;
            options.onTimeoutStage?.(approval, 'auto-decline');
            options.logger?.warn('adapter.approval.auto_declined', {
              threadId: threadId || undefined,
              failureClass: 'APPROVAL_TIMEOUT',
              waitedMs: policy.autoDeclineAfterMs ?? 0,
            });
            resolve({ decision: 'decline' });
          }, policy.autoDeclineAfterMs),
        );
      }
      timers.set(id, stageTimers);
    });

    try {
      const reply = await Promise.race([options.ask(approval), decided]);
      return toWireReply(kind, reply, params);
    } catch (err) {
      // UI 侧出错（比如窗口被关掉）——**必须回复**，否则内核永远等下去。
      // 回 decline 而不是 accept：出错时选择不做，而不是选择做。
      options.logger?.error('adapter.approval.ask_failed', {
        threadId: threadId || undefined,
        errorClass: err instanceof Error ? err.name : 'UnknownError',
      });
      return toWireReply(kind, { decision: 'decline' }, params);
    } finally {
      clearTimers(id);
      pending.delete(id);
      cancellations.delete(id);
      emitPending();
      if (autoDeclined) {
        options.logger?.info('adapter.approval.resolved', {
          threadId: threadId || undefined,
          approved: false,
          reason: 'APPROVAL_TIMEOUT',
        });
      }
    }
  }

  return {
    /** 注册到 session 的服务端请求处理器上（每个方法一个） */
    methods(): string[] {
      return Object.keys(KIND_BY_METHOD);
    },
    handle,
    cancel(predicate: (approval: PendingApproval) => boolean): void {
      for (const approval of pending.values())
        if (predicate(approval)) cancellations.get(approval.id)?.({ decision: 'cancel' });
    },
    pendingList(): readonly PendingApproval[] {
      return [...pending.values()].sort((a, b) => a.receivedAtMs - b.receivedAtMs);
    },
    /**
     * 「本次任务内都允许」对批量变更**默认不提供**（10 §3.3）——
     * 一次点击放开整个会话的写权限风险过高。这个判断放在这里而不是 UI，
     * 是为了让"哪些情况能给这个按钮"只有一个定义处。
     */
    allowsAcceptForSession(approval: PendingApproval): boolean {
      // MCP 工具：内核说它会记住才给。会被内核降回「这一次」的话，这个按钮就是一句假话
      if (approval.kind === 'mcp') {
        return mcpToolApproval(approval.params)?.persist.includes('session') ?? false;
      }
      // 权限提升（10 §3.4）：协议支持 scope = 'session'，交互式任务提供「本次任务内都允许」
      if (approval.kind === 'permissions') {
        return !approval.unattended;
      }
      if (approval.kind !== 'fileChange') return approval.kind === 'command';
      /*
       * 用反查来的清单，不是 `params.changes` —— 内核从不发那个字段，
       * 于是这里曾经**恒为 false**：文件改动的「本次会话都允许」一次都没出现过。
       * 查不到时仍然返回 false：不知道改了什么，就不能一键放开。
       */
      const changes = approval.fileChanges;
      if (!changes || changes.length !== 1) return false;
      // 删除操作不给（10 §3.3：删除单独着色且不折叠，更不该被一键放开）
      return changes[0]?.kind !== 'delete';
    },
  };
}

export type ApprovalRouter = ReturnType<typeof createApprovalRouter>;

/** UI 与回复校验共用。仅支持一个必填 string enum，复杂表单不能被误接受。 */
export function elicitationChoice(
  params: Record<string, unknown>,
): { field: string; options: string[] } | undefined {
  if (params.mode !== 'form') return undefined;
  const schema = params.requestedSchema;
  if (!schema || typeof schema !== 'object') return undefined;
  const s = schema as Record<string, unknown>;
  if (s.type !== 'object' || !s.properties || typeof s.properties !== 'object') return undefined;
  const entries = Object.entries(s.properties);
  if (entries.length !== 1) return undefined;
  const [field, raw] = entries[0]!;
  if (field === '__proto__' || field === 'constructor' || !raw || typeof raw !== 'object')
    return undefined;
  const p = raw as Record<string, unknown>;
  if (
    p.type !== 'string' ||
    !Array.isArray(p.enum) ||
    p.enum.length < 1 ||
    p.enum.length > 8 ||
    !p.enum.every((value): value is string => typeof value === 'string' && value.length <= 100) ||
    !Array.isArray(s.required) ||
    s.required.length !== 1 ||
    s.required[0] !== field
  )
    return undefined;
  return { field, options: p.enum };
}

/**
 * 内核自己发起的 MCP 工具审批（不是 MCP server 的 elicitation）：
 * 空表单 + `_meta.codex_approval_kind = "mcp_tool_call"`
 * （内核 `core/src/mcp_tool_call.rs` 的 `build_mcp_tool_approval_elicitation_request`；
 * 键名在 `protocol/src/mcp_approval_meta.rs`）。
 *
 * 认不出它的后果是 2026-10-05 真窗口 E2E 跑出来的：`elicitationChoice` 只认单个枚举字段，
 * 卡片画成「此授权表单暂不支持，无法批准」，accept 也被改写成 decline —— **任何要审批的
 * MCP 写工具（包括电脑操控的九个写动作）在「请求批准」档都批不了**。
 */
export function mcpToolApproval(
  params: Record<string, unknown>,
): { persist: readonly ('session' | 'always')[] } | undefined {
  if (params.mode !== 'form') return undefined;
  const meta = params._meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return undefined;
  const m = meta as Record<string, unknown>;
  if (m.codex_approval_kind !== 'mcp_tool_call') return undefined;
  const schema = params.requestedSchema as Record<string, unknown> | undefined;
  // 带字段的表单要用户填东西，不是一次「同意 / 拒绝」—— 不能当成审批一键放行
  if (
    !schema ||
    typeof schema !== 'object' ||
    !schema.properties ||
    typeof schema.properties !== 'object' ||
    Object.keys(schema.properties).length > 0
  )
    return undefined;
  const raw = Array.isArray(m.persist) ? m.persist : [m.persist];
  return {
    persist: raw.filter(
      (value): value is 'session' | 'always' => value === 'session' || value === 'always',
    ),
  };
}
