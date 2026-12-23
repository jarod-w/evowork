/**
 * EvoWork 手机端 Phase 1 状态机与 6 屏交互控制器（28 篇 §5 / 对应原型）。
 *
 * 覆盖 Phase 1 全部 6 屏：
 *   - `home`    首页 · 新任务（执行设备在线/离线条、项目默认「不使用项目」、权限固定「请求批准」、语音听写）
 *   - `tasks`   任务列表（排序：待你确认 → 执行中 → 最近活动；筛选：全部/执行中/待确认/已完成）
 *   - `task`    任务详情 · 审批（折叠工具摘要、底部审批卡仅「拒绝 / 允许本次」、追问/停止）
 *   - `inbox`   收件箱（未读计数、卡片直达操作）
 *   - `me`      我的 · 设备（已配对电脑在线态、自动化暂停/恢复、本月用量只读）
 *   - `pairing` 扫码配对（核对二维码指纹、等待桌面确认）
 *
 * 硬约束：零 `node:*`、零 `Buffer`，可在 React Native (Hermes) 与 Node 测试环境直接运行。
 */
import type {
  ApprovalRequestedPayload,
  ApprovalResolvedPayload,
  AutomationSummaryView,
  DesktopCapabilitiesPayload,
  InboxItemView,
  MobileApprovalDecision,
  MobileTaskSummaryView,
  TaskDetailView,
  TransportState,
  UsageSummaryView,
} from '@evowork/mobile-protocol/client';

import type { MobileClient, PairedDesktop, PairWithQrResult } from '../client/mobile-client.js';
import type { VoiceDictationAdapter } from '../native/contracts.js';

export type MobileTab = 'home' | 'tasks' | 'inbox' | 'me';
export type Phase1Screen = 'home' | 'tasks' | 'task' | 'inbox' | 'me' | 'pairing';
export type TaskListFilter = 'all' | 'running' | 'waiting_approval' | 'completed';

export const HOME_SUGGESTIONS: readonly string[] = [
  '把今天收到的合同整理成要点清单',
  '对比采购分析里三家供应商的报价',
  '帮我起草明天周会的议程',
];

export interface MobileAppState {
  readonly screen: Phase1Screen;
  readonly activeTab: MobileTab;
  readonly transportState: TransportState;
  readonly pairedDesktops: readonly PairedDesktop[];
  readonly selectedDesktopId: string | null;
  readonly onlineDesktopIds: readonly string[];
  readonly capabilities: DesktopCapabilitiesPayload | null;
  readonly selectedProjectId: string | null;
  readonly composerDraft: string;
  readonly dictating: boolean;
  readonly tasks: readonly MobileTaskSummaryView[];
  readonly taskFilter: TaskListFilter;
  readonly activeTaskDetail: TaskDetailView | null;
  readonly expandedToolIds: readonly string[];
  readonly inbox: readonly InboxItemView[];
  readonly automations: readonly AutomationSummaryView[];
  readonly usage: UsageSummaryView | null;
  readonly lastError: string | null;
}

const SCREEN_TO_TAB: Readonly<Record<Phase1Screen, MobileTab>> = {
  home: 'home',
  tasks: 'tasks',
  task: 'tasks',
  inbox: 'inbox',
  me: 'me',
  pairing: 'me',
};

function taskPriority(status: MobileTaskSummaryView['status']): number {
  if (status === 'waiting_approval') return 0;
  if (status === 'running') return 1;
  return 2;
}

/** 28 篇 §5.1 / 原型排序规则：待你确认最前 → 执行中其次 → 最近活动倒序。 */
export function sortMobileTasks(
  tasks: readonly MobileTaskSummaryView[],
): readonly MobileTaskSummaryView[] {
  return [...tasks].sort((a, b) => {
    const pDiff = taskPriority(a.status) - taskPriority(b.status);
    if (pDiff !== 0) return pDiff;
    return b.updatedAt - a.updatedAt;
  });
}

export function filterMobileTasks(
  tasks: readonly MobileTaskSummaryView[],
  filter: TaskListFilter,
): readonly MobileTaskSummaryView[] {
  const sorted = sortMobileTasks(tasks);
  if (filter === 'all') return sorted;
  if (filter === 'running') return sorted.filter((t) => t.status === 'running');
  if (filter === 'waiting_approval') return sorted.filter((t) => t.status === 'waiting_approval');
  return sorted.filter(
    (t) =>
      t.status === 'completed' ||
      t.status === 'failed' ||
      t.status === 'stopped' ||
      t.status === 'paused' ||
      t.status === 'budget_exhausted',
  );
}

export class MobileAppStore {
  private readonly client: MobileClient;
  private readonly voice?: VoiceDictationAdapter | undefined;
  private state: MobileAppState;
  private readonly listeners = new Set<(state: MobileAppState) => void>();
  private readonly unsubs: (() => void)[] = [];

  constructor(options: {
    readonly client: MobileClient;
    readonly voice?: VoiceDictationAdapter | undefined;
  }) {
    this.client = options.client;
    this.voice = options.voice;
    this.state = {
      screen: 'home',
      activeTab: 'home',
      transportState: options.client.transportState,
      pairedDesktops: [],
      selectedDesktopId: null,
      onlineDesktopIds: [],
      capabilities: null,
      selectedProjectId: null,
      composerDraft: '',
      dictating: false,
      tasks: [],
      taskFilter: 'all',
      activeTaskDetail: null,
      expandedToolIds: [],
      inbox: [],
      automations: [],
      usage: null,
      lastError: null,
    };

    this.unsubs.push(
      this.client.onStateChange((transportState) => {
        this.patch({
          transportState,
          ...(transportState === 'disconnected' ? { onlineDesktopIds: [] } : {}),
        });
      }),
    );

    this.unsubs.push(
      this.client.onPresence((frame) => {
        if (frame.deviceKind !== 'desktop') return;
        const set = new Set(this.state.onlineDesktopIds);
        if (frame.status === 'online') set.add(frame.deviceId);
        else set.delete(frame.deviceId);
        this.patch({ onlineDesktopIds: [...set] });
      }),
    );

    this.unsubs.push(
      this.client.onApprovalRequested((approval) => this.handleApprovalRequested(approval)),
    );

    this.unsubs.push(
      this.client.onApprovalResolved((resolved) => this.handleApprovalResolved(resolved)),
    );
  }

  getState(): MobileAppState {
    return this.state;
  }

  subscribe(listener: (state: MobileAppState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get selectedDesktop(): PairedDesktop | undefined {
    if (!this.state.selectedDesktopId) return undefined;
    return this.state.pairedDesktops.find(
      (d) => d.desktopDeviceId === this.state.selectedDesktopId,
    );
  }

  get isSelectedDesktopOnline(): boolean {
    return (
      this.state.transportState === 'connected' &&
      this.state.selectedDesktopId !== null &&
      this.state.onlineDesktopIds.includes(this.state.selectedDesktopId)
    );
  }

  /** 原型规则：执行设备离线时禁用发送，不静默排队。 */
  get canSendNewTask(): boolean {
    return this.isSelectedDesktopOnline && this.state.composerDraft.trim().length > 0;
  }

  get visibleTasks(): readonly MobileTaskSummaryView[] {
    return filterMobileTasks(this.state.tasks, this.state.taskFilter);
  }

  get inboxUnreadCount(): number {
    return this.state.inbox.filter((item) => !item.read).length;
  }

  get usagePercent(): number {
    if (!this.state.usage || this.state.usage.limitTokens <= 0) return 0;
    return Math.min(
      100,
      Math.round((this.state.usage.usedTokens / this.state.usage.limitTokens) * 100),
    );
  }

  async hydrate(): Promise<void> {
    const pairedDesktops = await this.client.listPairedDesktops();
    const selectedDesktopId =
      this.state.selectedDesktopId ?? pairedDesktops[0]?.desktopDeviceId ?? null;
    this.patch({
      pairedDesktops,
      selectedDesktopId,
      screen: pairedDesktops.length === 0 ? 'pairing' : this.state.screen,
      activeTab: pairedDesktops.length === 0 ? 'me' : this.state.activeTab,
    });
    if (selectedDesktopId) {
      await this.selectDesktop(selectedDesktopId);
    }
  }

  navigate(screen: Phase1Screen): void {
    this.patch({ screen, activeTab: SCREEN_TO_TAB[screen], lastError: null });
  }

  setComposerDraft(text: string): void {
    this.patch({ composerDraft: text });
  }

  setSelectedProject(projectId: string | null): void {
    this.patch({ selectedProjectId: projectId });
  }

  setTaskFilter(taskFilter: TaskListFilter): void {
    this.patch({ taskFilter });
  }

  toggleToolExpansion(entryId: string): void {
    const set = new Set(this.state.expandedToolIds);
    if (set.has(entryId)) set.delete(entryId);
    else set.add(entryId);
    this.patch({ expandedToolIds: [...set] });
  }

  async pairWithQr(qrUri: string): Promise<PairWithQrResult> {
    this.patch({ lastError: null });
    const res = await this.client.pairWithQrUri(qrUri);
    if (!res.ok) {
      this.patch({ lastError: `配对失败：${res.reason}` });
      return res;
    }
    const pairedDesktops = await this.client.listPairedDesktops();
    const online = new Set(this.state.onlineDesktopIds);
    online.add(res.desktop.desktopDeviceId);
    this.patch({
      pairedDesktops,
      selectedDesktopId: res.desktop.desktopDeviceId,
      onlineDesktopIds: [...online],
      screen: 'home',
      activeTab: 'home',
    });
    await this.refreshAll();
    return res;
  }

  async selectDesktop(desktopDeviceId: string): Promise<void> {
    this.patch({ selectedDesktopId: desktopDeviceId, lastError: null });
    try {
      await this.client.connectDesktop(desktopDeviceId);
      await this.refreshAll();
    } catch {
      this.patch({ lastError: '暂时无法连接到该电脑，请确认电脑已开机并在线。' });
    }
  }

  async refreshAll(): Promise<void> {
    const [capabilities, tasks, inbox, automations, usage] = await Promise.all([
      this.client.hello(),
      this.client.listTasks(),
      this.client.listInbox(),
      this.client.listAutomations(),
      this.client.readUsage(),
    ]);
    const online = new Set(this.state.onlineDesktopIds);
    if (this.state.selectedDesktopId) online.add(this.state.selectedDesktopId);
    this.patch({
      capabilities,
      tasks: sortMobileTasks(tasks),
      inbox,
      automations,
      usage,
      onlineDesktopIds: [...online],
      lastError: null,
    });
  }

  async submitNewTask(): Promise<string | undefined> {
    const prompt = this.state.composerDraft.trim();
    if (!this.isSelectedDesktopOnline) {
      this.patch({ lastError: '当前执行设备离线，无法发起任务。' });
      return undefined;
    }
    if (prompt.length === 0) return undefined;

    const { taskId } = await this.client.startTask(prompt, {
      ...(this.state.selectedProjectId ? { projectId: this.state.selectedProjectId } : {}),
    });
    this.patch({ composerDraft: '', lastError: null });
    await this.openTask(taskId);
    return taskId;
  }

  async openTask(taskId: string): Promise<void> {
    const detail = await this.client.getTaskDetail(taskId);
    this.patch({
      activeTaskDetail: detail,
      screen: 'task',
      activeTab: 'tasks',
      expandedToolIds: [],
      lastError: null,
    });
  }

  async sendFollowup(prompt: string): Promise<void> {
    const taskId = this.state.activeTaskDetail?.taskId;
    if (!taskId || !prompt.trim()) return;
    await this.client.followupTask(taskId, prompt.trim());
    await this.openTask(taskId);
  }

  async interruptActiveTask(): Promise<void> {
    const detail = this.state.activeTaskDetail;
    if (!detail) return;
    await this.client.interruptTask(detail.taskId);
    this.patch({
      activeTaskDetail: {
        ...detail,
        status: 'stopped',
        pendingApproval: undefined,
      },
      tasks: sortMobileTasks(
        this.state.tasks.map((t) =>
          t.id === detail.taskId ? { ...t, status: 'stopped' as const } : t,
        ),
      ),
    });
  }

  async decideActiveApproval(decision: MobileApprovalDecision): Promise<void> {
    const detail = this.state.activeTaskDetail;
    const approval = detail?.pendingApproval;
    if (!detail || !approval) return;

    await this.client.decideApproval(approval.approvalRequestId, detail.taskId, decision);
    const nextStatus = decision === 'allow_once' ? 'running' : 'paused';
    this.patch({
      activeTaskDetail: {
        ...detail,
        status: nextStatus,
        pendingApproval: undefined,
      },
      tasks: sortMobileTasks(
        this.state.tasks.map((t) => (t.id === detail.taskId ? { ...t, status: nextStatus } : t)),
      ),
      inbox: this.state.inbox.filter((item) => item.id !== `apr:${approval.approvalRequestId}`),
    });
  }

  async actOnInboxItem(item: InboxItemView): Promise<void> {
    if ((item.action === 'open_task' || item.action === 'view_task') && item.taskId) {
      await this.openTask(item.taskId);
      return;
    }
    await this.client.actInbox({
      itemId: item.id,
      action: item.action,
      ...(item.taskId ? { taskId: item.taskId } : {}),
      ...(item.automationId ? { automationId: item.automationId } : {}),
    });
    const [inbox, automations] = await Promise.all([
      this.client.listInbox(),
      this.client.listAutomations(),
    ]);
    this.patch({ inbox, automations });
  }

  async toggleAutomation(automationId: string): Promise<void> {
    const current = this.state.automations.find((a) => a.id === automationId);
    if (!current) return;
    const res = await this.client.toggleAutomation(automationId, !current.enabled);
    this.patch({
      automations: this.state.automations.map((a) =>
        a.id === automationId ? { ...a, enabled: res.enabled, pausedByFailures: false } : a,
      ),
    });
  }

  async startVoiceDictation(): Promise<boolean> {
    if (!this.voice || !(await this.voice.isAvailable())) return false;
    this.patch({ dictating: true });
    await this.voice.start((partial) => {
      this.patch({ composerDraft: partial });
    });
    return true;
  }

  async stopVoiceDictation(): Promise<string> {
    if (!this.voice || !this.state.dictating) return this.state.composerDraft;
    const finalText = await this.voice.stop();
    this.patch({ dictating: false, composerDraft: finalText });
    return finalText;
  }

  dispose(): void {
    for (const off of this.unsubs.splice(0)) off();
    this.listeners.clear();
  }

  private handleApprovalRequested(approval: ApprovalRequestedPayload): void {
    const tasks = sortMobileTasks(
      this.state.tasks.map((t) =>
        t.id === approval.taskId ? { ...t, status: 'waiting_approval' as const } : t,
      ),
    );
    const activeTaskDetail =
      this.state.activeTaskDetail?.taskId === approval.taskId
        ? {
            ...this.state.activeTaskDetail,
            status: 'waiting_approval' as const,
            pendingApproval: approval,
          }
        : this.state.activeTaskDetail;

    const inboxId = `apr:${approval.approvalRequestId}`;
    const inbox: InboxItemView[] = [
      {
        id: inboxId,
        kind: 'approval',
        title:
          this.state.tasks.find((t) => t.id === approval.taskId)?.title ??
          this.state.activeTaskDetail?.title ??
          '待确认任务',
        detail: approval.summary,
        action: 'open_task',
        actionLabel: '去确认',
        taskId: approval.taskId,
        createdAt: Date.now(),
        read: false,
      },
      ...this.state.inbox.filter((i) => i.id !== inboxId),
    ];

    this.patch({ tasks, activeTaskDetail, inbox });
  }

  private handleApprovalResolved(resolved: ApprovalResolvedPayload): void {
    const activeTaskDetail =
      this.state.activeTaskDetail?.taskId === resolved.taskId &&
      this.state.activeTaskDetail.pendingApproval?.approvalRequestId === resolved.approvalRequestId
        ? {
            ...this.state.activeTaskDetail,
            status:
              resolved.outcome === 'allow_once'
                ? ('running' as const)
                : resolved.outcome === 'interrupted'
                  ? ('stopped' as const)
                  : ('paused' as const),
            pendingApproval: undefined,
          }
        : this.state.activeTaskDetail;

    const inbox = this.state.inbox.filter((i) => i.id !== `apr:${resolved.approvalRequestId}`);
    this.patch({ activeTaskDetail, inbox });
  }

  private patch(next: Partial<MobileAppState>): void {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
