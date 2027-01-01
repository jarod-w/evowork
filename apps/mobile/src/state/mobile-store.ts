/**
 * EvoWork 手机端全十屏状态机与交互控制器（28 篇 §5–§6 / 完整覆盖 Phase 1 + Phase 2）。
 *
 * 覆盖全部界面：
 *   - Phase 1：`pairing`、`home`、`tasks`、`task`、`inbox`、`me`
 *   - Phase 2：`capture`（扫单连拍）、`album`（受限相册）、`confirm`（确认照片选表单 + 3 路径识别提示）、
 *              `form`（逐项核对 + 原图局部裁剪 + 本地校验 + 写入文件审批）、`artifact`（只读预览 + 链接转发）
 *
 * 硬约束：零 `node:*`、零 `Buffer`，可在 React Native (Hermes) 与 Node 测试环境直接运行。
 */
import {
  validateExtractedForm,
  type ApprovalRequestedPayload,
  type ApprovalResolvedPayload,
  type ArtifactPreviewResult,
  type AutomationSummaryView,
  type DesktopCapabilitiesPayload,
  type ExtractedFormField,
  type FormCropResult,
  type FormExtractResult,
  type FormValidationResult,
  type InboxItemView,
  type MobileApprovalDecision,
  type MobileTaskSummaryView,
  type TaskDetailView,
  type TransportState,
  type UsageSummaryView,
} from '@evowork/mobile-protocol/client';

import type { MobileClient, PairedDesktop, PairWithQrResult } from '../client/mobile-client.js';
import type {
  CapturedPage,
  DocumentScannerAdapter,
  PhotoPickerAdapter,
  ScanMode,
  TempFileJanitor,
  VoiceDictationAdapter,
} from '../native/contracts.js';

export type MobileTab = 'home' | 'tasks' | 'inbox' | 'me';
export type MobileScreen =
  | 'home'
  | 'capture'
  | 'album'
  | 'confirm'
  | 'form'
  | 'tasks'
  | 'task'
  | 'artifact'
  | 'inbox'
  | 'me'
  | 'pairing';
/** 兼容 Phase 1 别名 */
export type Phase1Screen = MobileScreen;
export type TaskListFilter = 'all' | 'running' | 'waiting_approval' | 'completed';
export type FormStage = 'edit' | 'approve' | 'done';

export const MAX_STAGED_PHOTOS = 9;

export const HOME_SUGGESTIONS: readonly string[] = [
  '把今天收到的合同整理成要点清单',
  '对比采购分析里三家供应商的报价',
  '帮我起草明天周会的议程',
];

export interface ActiveFormSession {
  readonly extractionId: string;
  readonly uploadIds: readonly string[];
  readonly autoMatched: boolean;
  readonly template: FormExtractResult['template'];
  readonly recognitionRoute: FormExtractResult['recognitionRoute'];
  readonly routeNotice: string;
  readonly pageCount: number;
  readonly fields: readonly ExtractedFormField[];
  readonly validation: FormValidationResult;
  readonly peekFieldKey: string | null;
  readonly peekCrop: FormCropResult | null;
  readonly stage: FormStage;
  readonly pendingApprovalId: string | null;
  readonly targetSummary: string | null;
}

export interface MobileAppState {
  readonly screen: MobileScreen;
  readonly activeTab: MobileTab;
  readonly transportState: TransportState;
  readonly pairedDesktops: readonly PairedDesktop[];
  readonly selectedDesktopId: string | null;
  readonly enterpriseDesktopId?: string | null;
  readonly onlineDesktopIds: readonly string[];
  readonly capabilities: DesktopCapabilitiesPayload | null;
  readonly selectedProjectId: string | null;
  readonly composerDraft: string;
  readonly composerAttachmentIds: readonly string[];
  readonly dictating: boolean;
  readonly tasks: readonly MobileTaskSummaryView[];
  readonly taskFilter: TaskListFilter;
  readonly activeTaskDetail: TaskDetailView | null;
  readonly expandedToolIds: readonly string[];
  readonly inbox: readonly InboxItemView[];
  readonly automations: readonly AutomationSummaryView[];
  readonly usage: UsageSummaryView | null;
  // Phase 2: 拍照填表与产物只读预览状态（仅驻留内存）
  readonly stagedPages: readonly CapturedPage[];
  readonly selectedFormTemplateId: string;
  readonly addToLibrary: boolean;
  readonly activeForm: ActiveFormSession | null;
  readonly activeArtifactPreview: ArtifactPreviewResult | null;
  readonly lastArtifactShareUrl: string | null;
  readonly lastError: string | null;
}

const SCREEN_TO_TAB: Readonly<Record<MobileScreen, MobileTab>> = {
  home: 'home',
  capture: 'home',
  album: 'home',
  confirm: 'home',
  form: 'home',
  tasks: 'tasks',
  task: 'tasks',
  artifact: 'tasks',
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

export interface MobileAppStoreOptions {
  readonly client: MobileClient;
  readonly voice?: VoiceDictationAdapter | undefined;
  readonly scanner?: DocumentScannerAdapter | undefined;
  readonly photoPicker?: PhotoPickerAdapter | undefined;
  readonly janitor?: TempFileJanitor | undefined;
  readonly readTempFileBytes?: ((tempUri: string) => Promise<Uint8Array>) | undefined;
  readonly nowDate?: (() => Date) | undefined;
}

export class MobileAppStore {
  private readonly client: MobileClient;
  private readonly voice?: VoiceDictationAdapter | undefined;
  private readonly scanner?: DocumentScannerAdapter | undefined;
  private readonly photoPicker?: PhotoPickerAdapter | undefined;
  private readonly janitor?: TempFileJanitor | undefined;
  private readonly readTempFileBytes?: ((tempUri: string) => Promise<Uint8Array>) | undefined;
  private readonly nowDate: () => Date;
  private state: MobileAppState;
  private readonly listeners = new Set<(state: MobileAppState) => void>();
  private readonly unsubs: (() => void)[] = [];

  constructor(options: MobileAppStoreOptions) {
    this.client = options.client;
    this.voice = options.voice;
    this.scanner = options.scanner;
    this.photoPicker = options.photoPicker;
    this.janitor = options.janitor;
    this.readTempFileBytes = options.readTempFileBytes;
    this.nowDate = options.nowDate ?? (() => new Date());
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
      composerAttachmentIds: [],
      dictating: false,
      tasks: [],
      taskFilter: 'all',
      activeTaskDetail: null,
      expandedToolIds: [],
      inbox: [],
      automations: [],
      usage: null,
      stagedPages: [],
      selectedFormTemplateId: 'auto',
      addToLibrary: false,
      activeForm: null,
      activeArtifactPreview: null,
      lastArtifactShareUrl: null,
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

    if (this.client.onEnterprise)
      this.unsubs.push(
        this.client.onEnterprise((id) =>
          this.patch({
            enterpriseDesktopId: id,
            onlineDesktopIds: this.state.onlineDesktopIds.filter((v) => v !== id),
          }),
        ),
      );
    this.unsubs.push(
      this.client.onPresence((frame) => {
        if (frame.deviceKind !== 'desktop') return;
        const set = new Set(this.state.onlineDesktopIds);
        if (frame.status === 'online') set.add(frame.deviceId);
        else set.delete(frame.deviceId);
        this.patch({
          onlineDesktopIds: [...set],
          ...(frame.status === 'online' && this.state.enterpriseDesktopId === frame.deviceId
            ? { enterpriseDesktopId: null }
            : {}),
        });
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

  get canSubmitActiveForm(): boolean {
    return (
      this.isSelectedDesktopOnline &&
      this.state.activeForm !== null &&
      this.state.activeForm.stage === 'edit' &&
      this.state.activeForm.validation.canSubmit
    );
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

  navigate(screen: MobileScreen): void {
    // 离开产物只读预览页时立即释放内存中的预览内容（28 §5.2 零留存）
    const clearPreview = this.state.screen === 'artifact' && screen !== 'artifact';
    this.patch({
      screen,
      activeTab: SCREEN_TO_TAB[screen],
      lastError: null,
      ...(clearPreview ? { activeArtifactPreview: null, lastArtifactShareUrl: null } : {}),
    });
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

    let taskId: string;
    try {
      ({ taskId } = await this.client.startTask(prompt, {
        ...(this.state.selectedProjectId ? { projectId: this.state.selectedProjectId } : {}),
        ...(this.state.composerAttachmentIds.length > 0
          ? { attachmentIds: this.state.composerAttachmentIds }
          : {}),
      }));
    } catch {
      this.patch({
        lastError: '未确认任务是否已发起。请先查看电脑端任务列表、模型设置和连接状态。',
      });
      return undefined;
    }
    this.patch({ composerDraft: '', composerAttachmentIds: [], lastError: null });
    try {
      await this.openTask(taskId);
    } catch {
      this.patch({ lastError: '电脑已接收任务，暂时无法打开详情。请稍后刷新任务列表。' });
    }
    return taskId;
  }

  async openTask(taskId: string): Promise<void> {
    const detail = await this.client.getTaskDetail(taskId);
    this.patch({
      activeTaskDetail: detail,
      activeArtifactPreview: null,
      lastArtifactShareUrl: null,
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

  // ==================== Phase 2：拍照 / 选图 / 确认 / 填表 ====================

  async captureWithScanner(mode: ScanMode = 'receipt'): Promise<boolean> {
    if (!this.scanner) {
      this.patch({ lastError: '当前环境未挂载扫单相机模块。' });
      return false;
    }
    const remaining = MAX_STAGED_PHOTOS - this.state.stagedPages.length;
    if (remaining <= 0) {
      this.patch({ lastError: `最多连续选择 ${MAX_STAGED_PHOTOS} 张照片。` });
      return false;
    }
    const perm = await this.scanner.checkPermission();
    if (perm === 'denied') {
      this.patch({ lastError: '相机权限已被拒绝，请前往系统设置开启。' });
      return false;
    }
    if (perm === 'undetermined' && (await this.scanner.requestPermission()) !== 'granted') {
      this.patch({ lastError: '未获得相机权限，无法拍摄单据。' });
      return false;
    }

    const res = await this.scanner.capture({ mode, maxPages: remaining });
    if (res.cancelled || res.pages.length === 0) return false;
    this.stageCapturedPages(res.pages);
    return true;
  }

  async pickFromAlbum(): Promise<boolean> {
    if (!this.photoPicker) {
      this.patch({ lastError: '当前环境未挂载系统受限相册选择器。' });
      return false;
    }
    const remaining = MAX_STAGED_PHOTOS - this.state.stagedPages.length;
    if (remaining <= 0) {
      this.patch({ lastError: `最多连续选择 ${MAX_STAGED_PHOTOS} 张照片。` });
      return false;
    }
    const res = await this.photoPicker.pick({ maxSelection: remaining });
    if (res.cancelled || res.pages.length === 0) return false;
    this.stageCapturedPages(res.pages);
    return true;
  }

  reorderStagedPage(fromIndex: number, toIndex: number): void {
    const list = [...this.state.stagedPages];
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= list.length ||
      toIndex >= list.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const [moved] = list.splice(fromIndex, 1);
    if (moved) list.splice(toIndex, 0, moved);
    this.patch({ stagedPages: list });
  }

  async removeStagedPage(index: number): Promise<void> {
    const target = this.state.stagedPages[index];
    if (!target) return;
    const next = this.state.stagedPages.filter((_, i) => i !== index);
    this.patch({ stagedPages: next });
    await this.janitor?.purge([target.tempUri]);
  }

  async discardStagedPages(): Promise<void> {
    const uris = this.state.stagedPages.map((p) => p.tempUri);
    this.patch({ stagedPages: [], addToLibrary: false, selectedFormTemplateId: 'auto' });
    if (uris.length > 0) await this.janitor?.purge(uris);
  }

  selectFormTemplate(templateId: string): void {
    this.patch({ selectedFormTemplateId: templateId });
  }

  setAddToLibrary(enabled: boolean): void {
    this.patch({ addToLibrary: enabled });
  }

  /**
   * 确认照片并上传至执行电脑：
   *   - 无论成功失败都在 `finally` 中调用 `TempFileJanitor.purge()` 销毁手机临时照片（零文件留存）；
   *   - 选「不填表，作为附件」时回到首页附带到输入框；否则触发 `form.extract` 进入核对填表页。
   */
  async confirmAndRecognize(): Promise<boolean> {
    if (!this.isSelectedDesktopOnline) {
      this.patch({ lastError: '当前执行设备离线，无法上传照片。' });
      return false;
    }
    if (this.state.stagedPages.length === 0) return false;
    if (!this.readTempFileBytes) {
      this.patch({ lastError: '缺少临时文件读取适配器。' });
      return false;
    }

    const pages = [...this.state.stagedPages];
    const uris = pages.map((p) => p.tempUri);
    const uploadIds: string[] = [];

    try {
      for (let i = 0; i < pages.length; i += 1) {
        const page = pages[i]!;
        const bytes = await this.readTempFileBytes(page.tempUri);
        const uploaded = await this.client.uploadPhoto(bytes, {
          mimeType: page.mimeType,
          addToLibrary: this.state.addToLibrary,
          captureOrder: i,
          ...(page.capturedAt ? { capturedAt: page.capturedAt } : {}),
        });
        uploadIds.push(uploaded.uploadId);
      }

      if (this.state.selectedFormTemplateId === 'attachment_only') {
        this.patch({
          composerAttachmentIds: [...this.state.composerAttachmentIds, ...uploadIds],
          stagedPages: [],
          addToLibrary: false,
          screen: 'home',
          activeTab: 'home',
          lastError: null,
        });
        return true;
      }

      const wasAuto = this.state.selectedFormTemplateId === 'auto';
      const extracted = await this.client.extractForm({
        uploadIds,
        templateId: this.state.selectedFormTemplateId,
        addToLibrary: this.state.addToLibrary,
      });

      this.patch({
        stagedPages: [],
        addToLibrary: false,
        activeForm: {
          extractionId: extracted.extractionId,
          uploadIds,
          autoMatched: wasAuto,
          template: extracted.template,
          recognitionRoute: extracted.recognitionRoute,
          routeNotice: extracted.routeNotice,
          pageCount: extracted.pageCount,
          fields: extracted.fields,
          validation: extracted.validation,
          peekFieldKey: null,
          peekCrop: null,
          stage: 'edit',
          pendingApprovalId: null,
          targetSummary: null,
        },
        screen: 'form',
        activeTab: 'home',
        lastError: null,
      });
      return true;
    } finally {
      await this.janitor?.purge(uris);
    }
  }

  /**
   * 当「自动判断」匹配的表单不是用户想要的模板时，复用已上传到电脑的 `uploadIds` 一键切换模板重抽。
   */
  async switchActiveFormTemplate(templateId: string): Promise<boolean> {
    const form = this.state.activeForm;
    if (!form || form.uploadIds.length === 0 || templateId === form.template.id) return false;
    const extracted = await this.client.extractForm({
      uploadIds: form.uploadIds,
      templateId,
      addToLibrary: false,
    });
    this.patch({
      activeForm: {
        extractionId: extracted.extractionId,
        uploadIds: form.uploadIds,
        autoMatched: false,
        template: extracted.template,
        recognitionRoute: extracted.recognitionRoute,
        routeNotice: extracted.routeNotice,
        pageCount: extracted.pageCount,
        fields: extracted.fields,
        validation: extracted.validation,
        peekFieldKey: null,
        peekCrop: null,
        stage: 'edit',
        pendingApprovalId: null,
        targetSummary: null,
      },
      lastError: null,
    });
    return true;
  }

  updateFormField(key: string, value: string): void {
    const form = this.state.activeForm;
    if (!form) return;
    const fields: ExtractedFormField[] = form.fields.map((f) =>
      f.key === key
        ? {
            ...f,
            value,
            source: value.trim().length > 0 ? 'extracted' : 'missing',
          }
        : f,
    );
    const validation = validateExtractedForm(form.template, fields, this.nowDate());
    this.patch({
      activeForm: {
        ...form,
        fields,
        validation,
        ...(form.peekFieldKey === key ? { peekFieldKey: null, peekCrop: null } : {}),
      },
    });
  }

  async peekFieldOriginal(fieldKey: string): Promise<FormCropResult | null> {
    const form = this.state.activeForm;
    if (!form) return null;
    if (form.peekFieldKey === fieldKey) {
      this.patch({ activeForm: { ...form, peekFieldKey: null, peekCrop: null } });
      return null;
    }
    const crop = await this.client.fetchFieldCrop(form.extractionId, fieldKey);
    this.patch({ activeForm: { ...form, peekFieldKey: fieldKey, peekCrop: crop } });
    return crop;
  }

  async submitActiveForm(): Promise<boolean> {
    const form = this.state.activeForm;
    if (!form || !form.validation.canSubmit) return false;

    const res = await this.client.submitForm({
      extractionId: form.extractionId,
      templateId: form.template.id,
      fields: form.fields,
    });

    if (res.status === 'blocked') {
      this.patch({
        activeForm: {
          ...form,
          validation: {
            canSubmit: false,
            blockingCount: res.blockingIssues?.length ?? 1,
            issues: res.blockingIssues ?? [],
          },
        },
      });
      return false;
    }

    if (res.status === 'pending_approval') {
      this.patch({
        activeForm: {
          ...form,
          stage: 'approve',
          pendingApprovalId: res.approvalRequestId ?? null,
          targetSummary: res.targetSummary ?? null,
        },
      });
      return true;
    }

    this.patch({
      activeForm: {
        ...form,
        stage: 'done',
        pendingApprovalId: null,
        targetSummary: res.targetSummary ?? null,
      },
    });
    return true;
  }

  async confirmFormWriteApproval(decision: MobileApprovalDecision): Promise<void> {
    const form = this.state.activeForm;
    if (!form || form.stage !== 'approve' || !form.pendingApprovalId) return;

    await this.client.decideApproval(form.pendingApprovalId, `form:${form.template.id}`, decision);
    this.patch({
      activeForm: {
        ...form,
        stage: decision === 'allow_once' ? 'done' : 'edit',
        pendingApprovalId: null,
      },
    });
  }

  // ==================== Phase 2：产物只读预览与分享 ====================

  async openArtifactPreview(
    artifactId: string,
    options?: { readonly page?: number; readonly maxRows?: number },
  ): Promise<void> {
    const preview = await this.client.previewArtifact(artifactId, options);
    this.patch({
      activeArtifactPreview: preview,
      lastArtifactShareUrl: null,
      screen: 'artifact',
      activeTab: 'tasks',
      lastError: null,
    });
  }

  async shareActiveArtifact(): Promise<string | null> {
    const preview = this.state.activeArtifactPreview;
    if (!preview) return null;
    const res = await this.client.shareArtifact(preview.artifactId);
    if (!res.ok || !res.shareUrl) {
      this.patch({ lastError: res.reason ?? '暂时无法生成分享链接。' });
      return null;
    }
    this.patch({ lastArtifactShareUrl: res.shareUrl, lastError: null });
    return res.shareUrl;
  }

  async openActiveArtifactOnDesktop(): Promise<boolean> {
    const preview = this.state.activeArtifactPreview;
    if (!preview) return false;
    const res = await this.client.openArtifactOnDesktop(preview.artifactId);
    return res.ok;
  }

  async requestArtifactModification(instruction: string): Promise<void> {
    const taskId = this.state.activeTaskDetail?.taskId;
    if (!taskId || !instruction.trim()) return;
    await this.sendFollowup(instruction.trim());
  }

  // ==================== 收件箱 / 自动化 / 语音 ====================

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

  private stageCapturedPages(pages: readonly CapturedPage[]): void {
    // 强校验零相册留存与去 GPS EXIF 契约
    const safePages = pages.filter((p) => !p.savedToSystemGallery && p.gpsExifStripped);
    const merged = [...this.state.stagedPages, ...safePages].slice(0, MAX_STAGED_PHOTOS);
    this.patch({
      stagedPages: merged,
      screen: 'confirm',
      activeTab: 'home',
      lastError: null,
    });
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
