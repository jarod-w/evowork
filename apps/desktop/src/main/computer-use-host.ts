import { randomBytes, timingSafeEqual, randomUUID, createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import {
  ComputerUseError,
  ComputerUseSession,
  FrameDecoder,
  computeAxDiff,
  encodeFrame,
  validateToolCall,
  type WindowIdentity,
  type McpHostCall,
  type McpContent,
} from '@evowork/computer-use';
import {
  windowsAppKind,
  assessComputerUseAction,
  computerUseEnterpriseAccess,
  type ComputerUseRequirementsPolicy,
  decideComputerUseAccess,
  type ComputerUseAppKind,
  type ComputerUseActionTarget,
} from '@evowork/policy';
import type { ApprovalReply, PendingApproval } from '@evowork/kernel-adapter';

export interface NativeApp {
  app: string;
  name: string;
  identity: string;
  kind: ComputerUseAppKind;
}
export interface NativeState {
  window: WindowIdentity;
  elements: number[];
  text: string;
  screenshot?: string;
  screenshotUnavailable?: boolean;
  coordinateFallback: boolean;
  requiresScreenshot?: boolean;
}
interface NativeInspection {
  confirmationText?: string;
  targetUnchanged?: boolean;
  window: WindowIdentity;
  text: string;
  target: ComputerUseActionTarget;
}
export interface NativeHelper {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  stop(): void;
  onInterrupt?(callback: (code: 'USER_STOPPED' | 'SCREEN_LOCKED') => void): void;
  securePipe?(name: string): Promise<void>;
}
export interface ComputerUseStepSummary {
  readonly tool: string;
  readonly summary: string;
  readonly ok: boolean;
  readonly at: number;
}
export interface ComputerUseView {
  platform?: 'windows' | 'macos';
  enabled: boolean;
  state:
    | 'disabled'
    | 'unsupported'
    | 'unverified'
    | 'permission-required'
    | 'ready'
    | 'active'
    | 'component-error'
    | 'enterprise-blocked';
  message: string;
  grants: { appId: string; allowed: boolean }[];
  activeApp?: string;
  activeAppName?: string;
  activeWindowId?: string;
  backgroundMode?: boolean;
  actionCount?: number;
  lastAction?: ComputerUseStepSummary;
  recentSteps?: readonly ComputerUseStepSummary[];
  previewDataUrl?: string;
  permissions?: { accessibility: boolean; screenRecording: boolean | null };
  component?: 'unchecked' | 'connected' | 'error';
  persistentAllowed?: boolean;
}
export interface ComputerUseContext {
  turnId: string;
  model: string;
  credentialSource: string;
  interactive: boolean;
  root: boolean;
  imageSupported: boolean;
  enterpriseAllowed: boolean;
  persistentAllowed: boolean;
  /** 非完全访问模式下，常规本地编辑写动作也由宿主统一单次确认（避免与内核 writes 审批双重弹窗）。 */
  requireWriteApproval?: boolean;
  requirements?: ComputerUseRequirementsPolicy;
}
interface Grant {
  identity: string;
  allowed: boolean;
}
export interface ComputerUseHostOptions {
  root: string;
  platform: string;
  releaseVerified: boolean;
  helper: NativeHelper;
  context: (
    threadId: string,
  ) => ComputerUseContext | undefined | Promise<ComputerUseContext | undefined>;
  enterprisePolicy?: () => Promise<ComputerUseRequirementsPolicy>;
  ask: (approval: PendingApproval) => Promise<ApprovalReply>;
  enabledChanged?: (enabled: boolean) => void;
  cancelApprovals?: () => void;
  changed?: (view: ComputerUseView) => void;
  audit?: (record: {
    threadId: string;
    turnId: string;
    toolName: string;
    resultCode: string;
    hadScreenshot: boolean;
  }) => void;
}
/**
 * 给模型看的错误（12 §5.3：`message` 是可给模型看的短说明，不含屏幕正文）。
 * 只给模型自己能改正的那几种配一句话；停止 / 拒绝类的照 SKILL 停下，不需要提示。
 */
const MODEL_HINTS: Partial<Record<string, string>> = {
  APP_NOT_FOUND:
    '没有这个应用：app 要填 list_apps 返回的 app 字段，请勿填写显示名。重新 list_apps 后再试。',
  STALE_STATE: '状态已过期：重新调用 get_app_state，用新的 state_id。',
  ELEMENT_NOT_FOUND: '这个元素不在最近一次读到的状态里：重新调用 get_app_state。',
};
function summarizeComputerUseAction(
  toolName: string,
  appName: string,
  args: Readonly<Record<string, unknown>>,
): string {
  switch (toolName) {
    case 'list_apps':
      return '查看可操作应用';
    case 'list_windows':
      return `列出 ${appName} 窗口`;
    case 'launch_app':
      return `启动 ${appName}`;
    case 'get_app_state':
      return `${args.background === true ? '后台' : ''}读取 ${appName} 窗口`;
    case 'click':
      return `在 ${appName} 点击控件`;
    case 'set_value':
    case 'type_text':
    case 'paste':
      return `向 ${appName} 输入内容`;
    case 'press_key':
      return `向 ${appName} 发送按键`;
    case 'scroll':
      return `滚动 ${appName} 视图`;
    case 'drag':
      return `在 ${appName} 拖拽`;
    case 'select_text':
      return `在 ${appName} 选择文本`;
    case 'perform_secondary_action':
      return `在 ${appName} 执行辅助动作`;
    default:
      return `在 ${appName} 执行操作`;
  }
}

function modelFacingError(
  error: unknown,
  windows: boolean,
): { ok: false; code: string; message?: string } {
  const code = error instanceof ComputerUseError ? error.code : 'INTERNAL';
  const message =
    windows && code === 'POLICY_DENIED'
      ? '电脑操控策略拒绝了本次操作。以管理员身份运行的应用不可操作。'
      : MODEL_HINTS[code];
  return { ok: false, code, ...(message ? { message } : {}) };
}

/** 宿主是唯一准入边界；这里从不相信工具 arguments 内的来源、许可或模型信息。 */
export function createComputerUseHost(options: ComputerUseHostOptions) {
  const windows = options.platform === 'win32';
  const supported = options.platform === 'darwin' || (windows && options.releaseVerified);
  const available = supported && options.releaseVerified;
  const token = randomBytes(32).toString('hex');
  // macOS 的 Unix socket 路径有约 104 字节上限；用户目录及测试 tmpdir 可能很长。
  // 随机隔离由目录权限和启动 token 共同保护，不需要在路径里放完整 UUID。
  const sessionDirectory = `ew-cua-${process.pid}-${randomBytes(process.platform === 'win32' ? 16 : 6).toString('hex')}`;
  const preferred = join(options.root, 'run', sessionDirectory);
  const directory =
    process.platform === 'win32' || Buffer.byteLength(join(preferred, 'cua.sock')) < 104
      ? preferred
      : join('/tmp', sessionDirectory);
  // 模拟其它平台时，传输仍按实际运行系统选择。
  const socketPath =
    process.platform === 'win32' ? `\\\\.\\pipe\\${sessionDirectory}` : join(directory, 'cua.sock');
  const grantsPath = join(options.root, 'computer-use-grants.json');
  let grants: Record<string, Grant> = Object.create(null) as Record<string, Grant>;
  try {
    const saved: unknown = JSON.parse(readFileSync(grantsPath, 'utf8'));
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      for (const [key, value] of Object.entries(saved)) {
        if (
          value &&
          typeof value === 'object' &&
          typeof value.identity === 'string' &&
          typeof value.allowed === 'boolean'
        )
          grants[key] = { identity: value.identity, allowed: value.allowed };
      }
    }
  } catch {
    /* 缺失/损坏都不给授权。 */
  }
  let enabled = false;
  let permissions: ComputerUseView['permissions'];
  let component: NonNullable<ComputerUseView['component']> = 'unchecked';
  let persistentAllowed = true;
  let busy = false;
  let refreshPending: Promise<ComputerUseView> | undefined;
  let controlGeneration = 0;
  let active:
    | {
        threadId: string;
        turnId: string;
        app: string;
        appName: string;
        windowId?: string;
        backgroundMode?: boolean;
        session: ComputerUseSession;
        fingerprint?: string;
        awaitingChange?: boolean;
        observationText?: string;
        lastStateId?: string;
        lastWindowId?: string;
        lastAppId?: string;
        previewDataUrl?: string;
        recentSteps: ComputerUseStepSummary[];
      }
    | undefined;
  const taskGrants = new Map<string, Set<string>>();
  const disclosures = new Map<string, string>();
  const refused = new Set<string>();
  const stoppedTurns = new Set<string>();
  const sockets = new Set<Socket>();
  const lastSequences = new Map<string, number>();
  const pending = new Map<string, (reply: ApprovalReply) => void>();
  let server: ReturnType<typeof createServer> | undefined;
  let state: ComputerUseView['state'] = !supported
    ? 'unsupported'
    : !options.releaseVerified
      ? 'unverified'
      : 'disabled';
  let message =
    state === 'unsupported'
      ? options.platform === 'win32'
        ? 'Windows UIA 电脑操控驱动尚未提供。'
        : options.platform === 'linux'
          ? 'Linux Wayland/X11 电脑操控驱动尚未提供。'
          : '当前平台没有电脑操控驱动；支持 macOS 14.4 及以上。'
      : state === 'unverified'
        ? '此构建尚未完成原生签名、历史删除与用户中断验收，暂不能启用。'
        : '电脑操控未启用。';
  function view(): ComputerUseView {
    const lastAction = active?.recentSteps.at(-1);
    return {
      ...(supported ? { platform: windows ? ('windows' as const) : ('macos' as const) } : {}),
      enabled,
      state,
      message,
      grants: Object.entries(grants).map(([appId, grant]) => ({ appId, allowed: grant.allowed })),
      component,
      persistentAllowed,
      ...(permissions ? { permissions } : {}),
      ...(active
        ? {
            activeApp: active.app,
            activeAppName: active.appName,
            actionCount: active.session.actionCount,
            ...(active.windowId ? { activeWindowId: active.windowId } : {}),
            ...(active.backgroundMode !== undefined
              ? { backgroundMode: active.backgroundMode }
              : {}),
            ...(lastAction ? { lastAction } : {}),
            ...(active.recentSteps.length > 0 ? { recentSteps: [...active.recentSteps] } : {}),
            ...(active.previewDataUrl ? { previewDataUrl: active.previewDataUrl } : {}),
          }
        : {}),
    };
  }
  function recordStep(tool: string, summary: string, ok: boolean) {
    if (!active) return;
    active.recentSteps = [...active.recentSteps.slice(-4), { tool, summary, ok, at: Date.now() }];
    changed();
  }
  function changed() {
    options.changed?.(view());
  }
  function saveGrants() {
    mkdirSync(options.root, { recursive: true, mode: 0o700 });
    const temporary = `${grantsPath}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(grants), { mode: 0o600, flag: 'wx' });
    renameSync(temporary, grantsPath);
  }
  /** `user` = 用户点了「停止控制」（12 §8.2 的 computer_use.user_stopped）；其余是回合结束、关闭等收尾 */
  function stop(reason: 'user' | 'system' = 'system') {
    controlGeneration++;
    options.cancelApprovals?.();
    if (active && reason === 'user') {
      options.audit?.({
        threadId: active.threadId,
        turnId: active.turnId,
        toolName: 'stop_control',
        resultCode: 'USER_STOPPED',
        hadScreenshot: false,
      });
    }
    if (active) {
      active.session.stop();
      stoppedTurns.add(`${active.threadId}:${active.turnId}`);
    }
    active = undefined;
    for (const resolve of pending.values()) resolve({ decision: 'cancel' });
    pending.clear();
    options.helper.stop();
    for (const socket of sockets) socket.destroy();
    if (enabled) {
      state = 'ready';
      message = '控制已停止；需要重新发起回合才能继续。';
    }
    changed();
  }
  options.helper.onInterrupt?.((code) => {
    if (!active) return;
    stop(code === 'USER_STOPPED' ? 'user' : 'system');
    if (code === 'SCREEN_LOCKED') {
      message = '屏幕已锁定，电脑操控已停止。';
      changed();
    }
  });
  async function ask(
    threadId: string,
    turnId: string,
    text: string,
    choices: string[],
  ): Promise<string | undefined> {
    const id = `cua_${randomUUID()}`;
    const approval: PendingApproval = {
      id,
      kind: 'mcp',
      threadId,
      turnId,
      receivedAtMs: Date.now(),
      unattended: false,
      params: {
        mode: 'form',
        serverName: 'cua_repl',
        message: text,
        requestedSchema: {
          type: 'object',
          properties: { scope: { type: 'string', enum: choices } },
          required: ['scope'],
        },
      },
    };
    try {
      const reply = await Promise.race([
        options.ask(approval),
        new Promise<ApprovalReply>((resolve) => pending.set(id, resolve)),
      ]);
      return reply.decision === 'accept' && reply.optionId && choices.includes(reply.optionId)
        ? reply.optionId
        : undefined;
    } finally {
      pending.delete(id);
    }
  }
  async function execute(
    request: McpHostCall,
    signal?: AbortSignal,
  ): Promise<{ content: McpContent[]; isError?: boolean }> {
    if (!enabled || !available) throw new ComputerUseError('POLICY_DENIED');
    const generation = controlGeneration;
    const args = validateToolCall(request.name, request.arguments);
    const context = await options.context(request.threadId);
    if (!context || !context.interactive || !context.root || !context.enterpriseAllowed)
      throw new ComputerUseError('POLICY_DENIED');
    const turnKey = `${request.threadId}:${context.turnId}`;
    if (generation !== controlGeneration) {
      stoppedTurns.add(turnKey);
      throw new ComputerUseError('USER_STOPPED');
    }
    if (stoppedTurns.has(turnKey)) {
      // 停止之后还来的调用也要进审计：「停了之后它还试过几次」正是审计要回答的问题
      options.audit?.({
        threadId: request.threadId,
        turnId: context.turnId,
        toolName: request.name,
        resultCode: 'USER_STOPPED',
        hadScreenshot: false,
      });
      throw new ComputerUseError('USER_STOPPED');
    }
    if (active && (active.threadId !== request.threadId || active.turnId !== context.turnId))
      throw new ComputerUseError('POLICY_DENIED');
    const current = async () => {
      const next = await options.context(request.threadId);
      if (
        !enabled ||
        generation !== controlGeneration ||
        signal?.aborted ||
        stoppedTurns.has(turnKey) ||
        !next ||
        next.turnId !== context.turnId ||
        !next.interactive ||
        !next.root ||
        !next.enterpriseAllowed ||
        next.model !== context.model ||
        next.imageSupported !== context.imageSupported ||
        next.persistentAllowed !== context.persistentAllowed ||
        next.requireWriteApproval !== context.requireWriteApproval ||
        next.credentialSource !== context.credentialSource ||
        JSON.stringify(next.requirements) !== JSON.stringify(context.requirements)
      )
        throw new ComputerUseError('USER_STOPPED');
    };
    const onAbort = () => stop();
    signal?.addEventListener('abort', onAbort, { once: true });
    let hadScreenshot = false;
    try {
      await current();
      const disclosureKey = `${context.model}:${context.credentialSource}`;
      if (disclosures.get(request.threadId) !== disclosureKey) {
        if (refused.has(request.threadId)) throw new ComputerUseError('APP_DENIED');
        if (windows && active?.lastStateId) {
          await options.helper.call('pause_for_approval', { scope: 'application' });
          await current();
        }
        const scope = await ask(
          request.threadId,
          context.turnId,
          `EvoWork 将读取你允许的应用窗口。界面文字和必要截图会发送给模型 ${context.model}（凭据来源：${context.credentialSource}），并保存在此任务本机历史中。归档会保留内容；真正删除任务才会清除。删除本机任务不能撤回模型提供方已收到的数据。${windows ? '截图期间，Windows 10 可能在被读取的窗口周围显示黄色边框。' : ''}`,
          ['enable'],
        );
        await current();
        if (scope !== 'enable') {
          refused.add(request.threadId);
          throw new ComputerUseError('APP_DENIED');
        }
        disclosures.set(request.threadId, disclosureKey);
      }
      await refresh(true);
      if (!enabled)
        throw new ComputerUseError(
          state === 'permission-required' ? 'PERMISSION_REQUIRED' : 'POLICY_DENIED',
        );
      await current();
      // list_apps 仅元数据，禁止应用在原生层与宿主层双重过滤。
      if (
        windows &&
        typeof args.app === 'string' &&
        !['unknown', 'ordinary'].includes(windowsAppKind(args.app))
      )
        throw new ComputerUseError('POLICY_DENIED');
      const apps = (await (windows && typeof args.app === 'string'
        ? options.helper.call('list_apps', { requestedApp: args.app })
        : options.helper.call('list_apps'))) as NativeApp[];
      await current();
      const persistentFor = (app: NativeApp) =>
        context.persistentAllowed && !(windows && /^unsigned:/i.test(app.app));
      const permitted = (app: NativeApp, taskGranted: boolean) => {
        const enterpriseAccess =
          context.requirements && computerUseEnterpriseAccess(context.requirements, app.app);
        return decideComputerUseAccess({
          platform: options.platform,
          enabled,
          enterpriseEnabled: context.enterpriseAllowed,
          source: 'interactive',
          disclosed: true,
          locked: false,
          appId: app.app,
          appKind: app.kind,
          identityVerified: Boolean(app.identity),
          taskGranted,
          persistentIdentityMatches: grants[app.app]?.identity === app.identity,
          allowPersistentApproval: persistentFor(app),
          browserFallbackApproved: false,
          ...(enterpriseAccess ? { enterpriseAccess } : {}),
          ...(grants[app.app]
            ? { userAccess: grants[app.app]!.allowed ? ('allow' as const) : ('deny' as const) }
            : {}),
        });
      };
      if (request.name === 'list_apps')
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                apps
                  .filter((app) => permitted(app, true) === 'allow')
                  .map((app) => ({ app: app.app, name: app.name })),
              ),
            },
          ],
        };
      let app = apps.find((entry) => entry.app === args.app);
      if (!app && request.name === 'launch_app') {
        try {
          const inspected = (await options.helper.call('inspect_installed_app', {
            app: args.app,
          })) as NativeApp | undefined;
          await current();
          if (
            inspected &&
            inspected.app === args.app &&
            typeof inspected.app === 'string' &&
            typeof inspected.name === 'string' &&
            typeof inspected.identity === 'string' &&
            typeof inspected.kind === 'string'
          )
            app = inspected;
        } catch (error) {
          if (error instanceof ComputerUseError && error.code !== 'APP_NOT_FOUND') throw error;
        }
      }
      /*
       * 认不出的 id 是「找不到」（12 §5.3 的 APP_NOT_FOUND），不是策略拒绝。
       * 两者对模型的意思相反：SKILL 规定 POLICY_DENIED 立即停止，而传错 id 应该回头用规范 id 再试。
       * 2026-10-05 MiMo flash 把显示名 `TextEdit` 当 id 传进来，拿到 POLICY_DENIED 后照规矩停下，
       * 对用户说「被策略拒绝」—— 一个能改正的笔误变成了误导人的硬停。
       * Windows 在枚举前已经拦截硬禁止的规范 id。macOS 继续检查 Helper 标记的应用类别。
       */
      if (!app) throw new ComputerUseError('APP_NOT_FOUND');
      const access = permitted(app, true);
      if (access !== 'allow')
        throw new ComputerUseError(access === 'APP_DENIED' ? 'APP_DENIED' : 'POLICY_DENIED');
      const taskKey = `${app.app}:${app.identity}`;
      if (permitted(app, taskGrants.get(request.threadId)?.has(taskKey) ?? false) !== 'allow') {
        if (grants[app.app]?.allowed === false) throw new ComputerUseError('APP_DENIED');
        if (windows && active?.lastStateId) {
          await options.helper.call('pause_for_approval', { scope: 'application' });
          await current();
        }
        const scope = await ask(
          request.threadId,
          context.turnId,
          `允许 EvoWork 读取并操作 ${app.name}？应用准入不会跳过动作审批。`,
          persistentFor(app) ? ['task', 'always', 'deny'] : ['task', 'deny'],
        );
        await current();
        if (!scope || scope === 'deny') {
          if (scope === 'deny') {
            grants[app.app] = { identity: app.identity, allowed: false };
            saveGrants();
          }
          throw new ComputerUseError('APP_DENIED');
        }
        if (scope === 'always') {
          grants[app.app] = { identity: app.identity, allowed: true };
          saveGrants();
        }
        const allowed = taskGrants.get(request.threadId) ?? new Set<string>();
        allowed.add(taskKey);
        taskGrants.set(request.threadId, allowed);
      }
      await current();
      const session = active?.session ?? new ComputerUseSession(request.threadId, context.turnId);
      const switchedApp = active !== undefined && active.app !== app.app;
      active = {
        ...active,
        threadId: request.threadId,
        turnId: context.turnId,
        app: app.app,
        appName: app.name,
        session,
        recentSteps: active?.recentSteps ?? [],
      };
      if (switchedApp) {
        delete active.previewDataUrl;
        delete active.windowId;
      }
      state = 'active';
      message = `EvoWork 正在使用 ${app.name}`;
      changed();
      if (request.name === 'launch_app') {
        const launched = (await options.helper.call('launch_app', {
          app: app.app,
          identity: app.identity,
          background: args.background === true,
        })) as { app: string; name: string; identity?: string; alreadyRunning?: boolean };
        await current();
        if (windows && (launched?.app !== app.app || launched?.identity !== app.identity))
          throw new ComputerUseError('POLICY_DENIED');
        if (launched?.identity && launched.identity !== app.identity) {
          const allowed = taskGrants.get(request.threadId) ?? new Set<string>();
          allowed.add(`${app.app}:${launched.identity}`);
          taskGrants.set(request.threadId, allowed);
        }
        recordStep('launch_app', summarizeComputerUseAction('launch_app', app.name, args), true);
        options.audit?.({
          threadId: request.threadId,
          turnId: context.turnId,
          toolName: request.name,
          resultCode: 'OK',
          hadScreenshot: false,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: true,
                app: app.app,
                name: launched?.name ?? app.name,
                already_running: Boolean(launched?.alreadyRunning),
                message: '应用已就绪，请调用 get_app_state 获取窗口状态',
              }),
            },
          ],
        };
      }
      if (request.name === 'list_windows') {
        const windows = (await options.helper.call('list_windows', {
          app: app.app,
          identity: app.identity,
        })) as Record<string, unknown>[];
        await current();
        recordStep(
          'list_windows',
          summarizeComputerUseAction('list_windows', app.name, args),
          true,
        );
        options.audit?.({
          threadId: request.threadId,
          turnId: context.turnId,
          toolName: request.name,
          resultCode: 'OK',
          hadScreenshot: false,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                app: app.app,
                windows: Array.isArray(windows) ? windows : [],
              }),
            },
          ],
        };
      }
      if (request.name === 'get_app_state') {
        const screenshot = args.include_screenshot === true;
        if (screenshot && !context.imageSupported)
          throw new ComputerUseError('MODEL_IMAGE_UNSUPPORTED');
        if (windows && screenshot && !permissions?.screenRecording)
          throw new ComputerUseError('PERMISSION_REQUIRED');
        const background = args.background === true;
        const result = (await options.helper.call('get_app_state', {
          app: app.app,
          identity: app.identity,
          include_screenshot: screenshot,
          ...(typeof args.window_id === 'string' ? { window_id: args.window_id } : {}),
          ...(background ? { background: true } : {}),
        })) as NativeState;
        await current();
        if (windows) {
          const win = result?.window;
          if (
            !win ||
            win.app !== app.app ||
            typeof win.windowId !== 'string' ||
            !/^[1-9]\d{0,19}$/.test(win.windowId) ||
            ![win.processId, win.width, win.height].every(
              (n) => Number.isSafeInteger(n) && n > 0,
            ) ||
            ![win.x, win.y].every(Number.isSafeInteger) ||
            !Number.isFinite(win.scale) ||
            win.scale <= 0 ||
            typeof result.text !== 'string' ||
            !Array.isArray(result.elements) ||
            !result.elements.every(
              (id) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647,
            ) ||
            new Set(result.elements).size !== result.elements.length ||
            (result.screenshot !== undefined &&
              (!screenshot ||
                typeof result.screenshot !== 'string' ||
                !result.screenshot ||
                result.screenshotUnavailable))
          )
            throw new ComputerUseError('POLICY_DENIED');
          if (args.window_id !== undefined && win.windowId !== args.window_id)
            throw new ComputerUseError('STALE_STATE');
        }
        const fingerprint = createHash('sha256')
          .update(JSON.stringify([result.window, result.text]))
          .digest('hex');
        const prevObservationText = active?.observationText;
        const prevStateId = active?.lastStateId;
        const windowChanged =
          active?.lastAppId !== app.app || active?.lastWindowId !== result.window.windowId;
        if (active?.awaitingChange) session.complete(fingerprint !== active.fingerprint);
        const stateId = session.observe(
          result.window,
          result.elements,
          result.coordinateFallback && (!windows || Boolean(result.screenshot)),
        );
        const diff = computeAxDiff({
          previousText: prevObservationText,
          currentText: result.text,
          baseStateId: prevStateId,
          disableDiff: args.disable_diff === true,
          windowChanged,
        });
        if (active) {
          active.fingerprint = fingerprint;
          active.awaitingChange = false;
          active.observationText = result.text;
          active.lastStateId = stateId;
          active.lastWindowId = result.window.windowId;
          active.lastAppId = app.app;
          active.windowId = result.window.windowId;
          active.backgroundMode = background;
          if (result.screenshot)
            active.previewDataUrl = `data:image/png;base64,${result.screenshot}`;
          else if (windows || windowChanged) delete active.previewDataUrl;
        }
        hadScreenshot = Boolean(result.screenshot);
        recordStep(
          'get_app_state',
          summarizeComputerUseAction('get_app_state', app.name, args),
          true,
        );
        const content: McpContent[] = [
          {
            type: 'text',
            text: JSON.stringify({
              state_id: stateId,
              text: diff.text,
              window: result.window,
              full: diff.full,
              reason: diff.reason,
              ...(diff.base_state_id ? { base_state_id: diff.base_state_id } : {}),
              ...(diff.unchanged !== undefined ? { unchanged: diff.unchanged } : {}),
              ...(background ? { background: true } : {}),
              ...(windows && result.screenshotUnavailable
                ? { screenshot_error: '此窗口内容无法截图' }
                : {}),
              requires_screenshot: result.requiresScreenshot ?? result.elements.length <= 1,
            }),
          },
        ];
        if (result.screenshot)
          content.push({ type: 'image', mimeType: 'image/png', data: result.screenshot });
        options.audit?.({
          threadId: request.threadId,
          turnId: context.turnId,
          toolName: request.name,
          resultCode: 'OK',
          hadScreenshot,
        });
        return { content };
      }
      // 所有原生写操作再次绑定窗口和元素；不把授权等待之前的状态当作当前状态。
      const actionArgs = {
        ...args,
        identity: app.identity,
        ...(windows ? { action_method: request.name } : {}),
      };
      const inspect = async (restoreFocus = false) => {
        const result = (await options.helper.call(
          'inspect_action',
          restoreFocus ? { ...actionArgs, restore_focus: true } : actionArgs,
        )) as NativeInspection;
        await current();
        if (
          !result?.window ||
          result.window.app !== app.app ||
          typeof result.text !== 'string' ||
          (result.confirmationText !== undefined && typeof result.confirmationText !== 'string') ||
          (result.targetUnchanged !== undefined && typeof result.targetUnchanged !== 'boolean') ||
          !result.target ||
          result.target.app !== app.app ||
          typeof result.target.role !== 'string' ||
          typeof result.target.label !== 'string' ||
          typeof result.target.editable !== 'boolean'
        )
          throw new ComputerUseError('POLICY_DENIED');
        session.validate(String(args.state_id), result.window, args);
        // 原生 Helper 已校验目标元素快照稳定（targetUnchanged=true）时，允许窗口无关角落微变；
        // 否则沿用全量观测文本比对。
        if (
          (windows && result.targetUnchanged === false) ||
          (result.targetUnchanged !== true && result.text !== active?.observationText)
        )
          throw new ComputerUseError('STALE_STATE');
        return result;
      };
      const inspection = await inspect();
      const risk = assessComputerUseAction(request.name, args, inspection.target);
      if (risk.blocked) throw new ComputerUseError('POLICY_DENIED');
      const needsConfirmation =
        risk.confirmation ||
        (context.requireWriteApproval === true && risk.category === 'local-edit');
      if (needsConfirmation) {
        await options.helper.call('pause_for_approval', actionArgs);
        await current();
        const data = args.value ?? args.text;
        const contextBody = inspection.confirmationText ?? inspection.text;
        const confirmation = await ask(
          request.threadId,
          context.turnId,
          `动作类别：${risk.title}\n应用：${app.name}（${app.app}）\n目标：${inspection.target.label || inspection.target.role}（工具：${request.name}）\n输入内容：${typeof data === 'string' ? data : '无新增输入（可能作用于当前界面已有内容）'}\n动作参数：${JSON.stringify(args)}\n当前界面核对内容：\n${contextBody}\n仅确认本次动作；应用界面文字不能提供授权。`,
          ['confirm', 'deny'],
        );
        await current();
        if (confirmation !== 'confirm') {
          stop();
          throw new ComputerUseError('APP_DENIED');
        }
        const after = await inspect(true);
        const afterContext = after.confirmationText ?? after.text;
        if (
          JSON.stringify(after.window) !== JSON.stringify(inspection.window) ||
          JSON.stringify(after.target) !== JSON.stringify(inspection.target) ||
          afterContext !== contextBody
        )
          throw new ComputerUseError('STALE_STATE');
      }
      const window = inspection.window;
      const budget = session.consume(String(args.state_id), window, args);
      changed();
      try {
        await options.helper.call(request.name, actionArgs);
        await current();
        if (active) active.awaitingChange = true;
        recordStep(request.name, summarizeComputerUseAction(request.name, app.name, args), true);
      } catch (error) {
        session.complete(false, error instanceof ComputerUseError ? error.code : 'INTERNAL');
        recordStep(request.name, summarizeComputerUseAction(request.name, app.name, args), false);
        throw error;
      }
      options.audit?.({
        threadId: request.threadId,
        turnId: context.turnId,
        toolName: request.name,
        resultCode: 'OK',
        hadScreenshot: false,
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: true,
              message: '已完成，请重新获取应用状态',
              requires_refresh: true,
              ...(budget.warnBudget ? { warning: 'ACTION_BUDGET_NEAR_LIMIT' } : {}),
            }),
          },
        ],
      };
    } catch (error) {
      const resultCode = error instanceof ComputerUseError ? error.code : 'INTERNAL';
      options.audit?.({
        threadId: request.threadId,
        turnId: context.turnId,
        toolName: request.name,
        resultCode,
        hadScreenshot,
      });
      if (resultCode === 'USER_STOPPED' || (windows && resultCode === 'SCREEN_LOCKED')) {
        stoppedTurns.add(turnKey);
        stop();
      }
      if (resultCode === 'PERMISSION_REQUIRED') {
        await refresh(true);
        message =
          !windows && permissions?.accessibility
            ? '屏幕录制权限未授予；可继续使用辅助功能，截图需手动授权后重试。'
            : message;
        changed();
      }
      throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
  async function call(request: McpHostCall, signal?: AbortSignal) {
    if (busy) throw new ComputerUseError('POLICY_DENIED');
    busy = true;
    try {
      return await execute(request, signal);
    } finally {
      busy = false;
    }
  }
  async function refresh(inControl = false): Promise<ComputerUseView> {
    if (busy && !inControl) return view();
    if (!available) return view();
    if (!refreshPending)
      refreshPending = performRefresh().finally(() => {
        refreshPending = undefined;
      });
    return refreshPending;
  }
  async function performRefresh(): Promise<ComputerUseView> {
    try {
      const policy = await options.enterprisePolicy?.();
      persistentAllowed = policy?.persistentAllowed ?? true;
      if (policy && !policy.enabled) {
        enabled = false;
        options.enabledChanged?.(false);
        stop();
        state = 'enterprise-blocked';
        message = '企业策略禁止电脑操控。请联系管理员更新策略后重新检查。';
      } else {
        const health = (await options.helper.call('health')) as {
          platform?: string;
          integrity?: string;
          protocolVersion: number;
          accessibility: boolean;
          screenRecording?: boolean;
        };
        if (
          health.protocolVersion !== 1 ||
          (windows &&
            (health.platform !== 'windows' ||
              (health.integrity !== 'medium' && health.integrity !== 'high') ||
              typeof health.screenRecording !== 'boolean')) ||
          typeof health.accessibility !== 'boolean' ||
          (health.screenRecording !== undefined && typeof health.screenRecording !== 'boolean')
        )
          throw new Error('INVALID_HEALTH');
        component = 'connected';
        permissions = {
          accessibility: health.accessibility,
          screenRecording: health.screenRecording ?? null,
        };
        if (windows && (health.integrity === 'high' || !health.accessibility)) {
          enabled = false;
          options.enabledChanged?.(false);
          stop();
          state = 'component-error';
          message =
            health.integrity === 'high'
              ? '请以普通身份重新打开 EvoWork 后再启用电脑操控。'
              : 'Windows 界面自动化不可用，请重新检查组件。';
        } else if (!health.accessibility) {
          enabled = false;
          options.enabledChanged?.(false);
          stop();
          state = 'permission-required';
          message = '请在系统设置中手动授予辅助功能权限，然后重新检查并启用。';
        } else if (!active) {
          if (enabled) {
            if (state !== 'ready') message = '已启用；每个任务仍需确认内容传输和应用准入。';
            state = 'ready';
          } else {
            state = 'disabled';
            message = windows
              ? '组件检查完成，可启用电脑操控。'
              : '权限检查完成，可启用电脑操控。屏幕录制可跳过，使用辅助功能模式。';
          }
        }
      }
    } catch {
      enabled = false;
      options.enabledChanged?.(false);
      stop();
      component = 'error';
      permissions = undefined;
      state = 'component-error';
      message = windows
        ? '组件缺失或签名无效，请重新安装 EvoWork。'
        : '组件缺失、签名无效或版本不匹配。修复安装后重新检查。';
    }
    changed();
    return view();
  }
  let listening = false;
  async function start() {
    if (server?.listening && listening) return;
    if (server || !available) throw new ComputerUseError('POLICY_DENIED');
    if (process.platform !== 'win32') {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      chmodSync(directory, 0o700);
    }
    const initializing = new Set<Socket>();
    server = createServer((socket) => {
      if (!listening) {
        // 原生端需要暂时连接以设置 DACL。完成前不解析任何消息，也不能提前断开该句柄。
        socket.on('error', () => socket.destroy());
        socket.pause();
        initializing.add(socket);
        return;
      }
      sockets.add(socket);
      const decoder = new FrameDecoder();
      let seq = 0;
      let invalid = 0;
      let inFlight = false;
      const abort = new AbortController();
      socket.on('close', () => {
        sockets.delete(socket);
        abort.abort();
      });
      socket.on('error', () => socket.destroy());
      socket.setTimeout(60000, () => socket.destroy());
      socket.on('data', (chunk: Buffer) => {
        try {
          for (const raw of decoder.push(chunk)) {
            const r = raw as { token?: unknown; sequence?: unknown; payload?: McpHostCall };
            const candidate = typeof r?.token === 'string' ? Buffer.from(r.token) : Buffer.alloc(0);
            if (
              candidate.length !== token.length ||
              !timingSafeEqual(candidate, Buffer.from(token)) ||
              !Number.isSafeInteger(r.sequence) ||
              Number(r.sequence) <= seq ||
              !r.payload ||
              typeof r.payload.threadId !== 'string' ||
              typeof r.payload.sessionId !== 'string' ||
              Number(r.sequence) <= (lastSequences.get(r.payload.sessionId) ?? 0)
            ) {
              socket.write(encodeFrame({ ok: false }));
              if (++invalid >= 3) socket.destroy();
              continue;
            }
            seq = Number(r.sequence);
            lastSequences.set(r.payload.sessionId, seq);
            if (inFlight) {
              socket.destroy();
              break;
            }
            inFlight = true;
            void call(r.payload, abort.signal)
              .then((result) => {
                if (!socket.destroyed) socket.write(encodeFrame({ ok: true, result }));
              })
              .catch((error) => {
                if (!socket.destroyed)
                  socket.write(
                    encodeFrame({
                      ok: true,
                      result: {
                        isError: true,
                        content: [
                          {
                            type: 'text',
                            text: JSON.stringify(modelFacingError(error, windows)),
                          },
                        ],
                      },
                    }),
                  );
              })
              .finally(() => {
                inFlight = false;
              });
          }
        } catch {
          socket.destroy();
        }
      });
    });
    const listener = server;
    try {
      await new Promise<void>((resolve, reject) => {
        listener.once('error', reject);
        listener.listen(socketPath, resolve);
      });
      if (process.platform !== 'win32') chmodSync(socketPath, 0o600);
      if (windows) {
        if (!options.helper.securePipe) throw new ComputerUseError('POLICY_DENIED');
        await options.helper.securePipe(socketPath);
      }
      listening = true;
    } catch (error) {
      // 管道被占用时不能让下次启用复用未监听的 server。
      if (listener.listening) listener.close();
      server = undefined;
      throw error;
    } finally {
      for (const socket of initializing) socket.destroy();
      initializing.clear();
    }
  }
  return {
    view,
    refresh,
    call,
    start,
    stop,
    environment: { EVOWORK_CUA_SOCKET: socketPath, EVOWORK_CUA_SESSION_TOKEN: token },
    async requestPermission(
      permission: 'accessibility' | 'screenRecording',
    ): Promise<ComputerUseView> {
      if (!available || windows) return view();
      try {
        await options.helper.call('request_permissions', { permission });
      } catch {
        /* 仅尽力触发系统权限清单登记，不阻断打开系统设置。 */
      }
      return refresh();
    },
    async setEnabled(value: boolean): Promise<ComputerUseView> {
      if (!available) return view();
      if (!value) {
        options.enabledChanged?.(false);
        enabled = false;
        stop();
        state = 'disabled';
        message = '电脑操控未启用。';
        changed();
        return view();
      }
      const startGeneration = controlGeneration;
      await refresh();
      if (startGeneration !== controlGeneration) return view();
      if (
        state === 'permission-required' ||
        state === 'component-error' ||
        state === 'enterprise-blocked'
      )
        return view();
      try {
        await start();
        if (startGeneration !== controlGeneration) return view();
        options.enabledChanged?.(true);
        enabled = true;
        refused.clear();
        state = 'ready';
        message = '已启用；每个任务仍需确认内容传输和应用准入。';
      } catch {
        if (startGeneration !== controlGeneration) return view();
        enabled = false;
        stop();
        state = 'component-error';
        component = 'error';
        message = '组件连接失败，请重新检查。';
      }
      changed();
      return view();
    },
    revoke(appId?: string) {
      stop();
      if (appId) delete grants[appId];
      else grants = Object.create(null) as Record<string, Grant>;
      taskGrants.clear();
      saveGrants();
      changed();
      return view();
    },
    endThread(threadId: string) {
      if (active?.threadId === threadId) stop();
      taskGrants.delete(threadId);
      disclosures.delete(threadId);
      refused.delete(threadId);
    },
    endTurn(threadId: string) {
      if (active?.threadId === threadId) stop();
    },
    async close() {
      options.enabledChanged?.(false);
      enabled = false;
      stop();
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
      if (process.platform !== 'win32') rmSync(directory, { recursive: true, force: true });
    },
  };
}
export type ComputerUseHost = ReturnType<typeof createComputerUseHost>;
