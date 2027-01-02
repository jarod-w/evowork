import type { AgentWorkspaceActions } from '../shared/ipc.js';
import { visibleHistory } from '../shared/history-access.js';
import type { AttachmentTextInput, InstallAttachmentSkillInput } from '../shared/ipc.js';
import type { LibraryActions, LibraryDocumentInput } from '../shared/ipc.js';
import type {
  ImageSettingsView,
  SaveImageSettingsInput,
  UpsertImageModelInput,
  VerifyImageConnectionInput,
  ImageOperationView,
  VideoSettingsView,
  SaveVideoSettingsInput,
  UpsertVideoModelInput,
  VerifyVideoConnectionInput,
  VideoBrandViView,
  SaveVideoBrandViInput,
  VideoOperationView,
  VideoStudioProjectView,
  SaveVideoStudioProjectInput,
  ImportVideoStudioAssetInput,
  VideoStudioAssetView,
  StudioGenerateShotInput,
  StudioSynthesizeVoiceoverInput,
  StudioSynthesizeVoiceoverResult,
  StudioComposeLocalInput,
  StudioOptimizeScriptInput,
  StudioOptimizeScriptResult,
  StudioPlanScriptInput,
  StudioPlanScriptResult,
} from '../shared/ipc.js';
import { VideoStudioView } from './views/video-studio.js';
import { ComputerUsePip } from './components/computer-use-pip.js';
import type { ComputerUseStatusView } from '../shared/ipc.js';
/**
 * 渲染进程的外壳：把首页、任务工作台、侧边栏接到主进程推来的事件上。
 *
 * ## 这一层只认 IPC 频道，不认协议方法名
 *
 * K2 的边界在服务层（`services/kernel-adapter`），但**破它最容易的方式是在前端**：
 * 只要这里出现一个 `thread/start`，边界就没了。所以渲染进程能看到的东西全在
 * `window.evowork` 这个由 preload 暴露的窄接口里，语义化命名，与协议无关。
 * 载荷的形状在 `shared/ipc.ts`，**主进程与这里共用同一份类型** ——
 * 它们此前各写一份，于是各自都能编译、合起来是断的。
 *
 * ## 路由：只有两个页面
 *
 * 首页与任务页。03 §1 说清了首页不创建 Thread —— 发送第一条消息时主进程才建，
 * 建好回一个 id，这里再切过去。所以"当前在哪个页面"就是 `activeTaskId` 是不是 null，
 * 不需要 router。
 */
import { mergeTurnViews } from '../shared/turn-view.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type {
  AgentsMemoView,
  ApprovalView,
  ApplyModelAccessInput,
  AutomationMutationInput,
  AutomationMutationResult,
  CustomModelInput,
  CustomModelTestInput,
  CustomModelUpdateInput,
  AuditDataView,
  AutomationsDataView,
  CatalogDataView,
  CatalogMutationResult,
  SkillDetailContentView,
  HubItemRef,
  ComposerAttachmentView,
  ComposerContextView,
  ComposerReferenceView,
  DirEntryView,
  AccountActionResult,
  MobileCompanionStatusView,
  MobilePairingStartResult,
  DeeplinkDelivery,
  DeeplinkTargetView,
  LibraryDataView,
  ShareCreateInput,
  ShareCreateResult,
  ShareListView,
  SharePlanResult,
  ThreadShareInput,
  FilePreviewView,
  FileAnnotationView,
  ResultOpenAppView,
  RevertTaskFileInput,
  ModelAccessMutationResult,
  ModelAccessView,
  ModelCatalogResult,
  ModelProbeResult,
  ModelOptionView,
  ModelUnavailableReason,
  MemoryMutationResult,
  MemorySettingsInput,
  MemorySettingsView,
  OpenTaskResult,
  SessionTokenUsageView,
  TurnView,
  PickAttachmentsInput,
  ProjectDetailView,
  ProjectMutationResult,
  PreferencesInput,
  PreferencesView,
  WorkingDirectoryView,
  ProjectsDataView,
  QueuedInputView,
  RendererEvent,
  RuntimeInstallResultView,
  RuntimeProgressView,
  RuntimeStatusView,
  UpdateQuitImpactView,
  UpdateStatusView,
  SendInput,
  SendResult,
  StartupInfo,
  TaskSearchHitView,
  TaskSearchOccurrenceView,
  TaskGoalView,
  TaskRowView,
  TaskResultsView,
  TaskFilePreviewInput,
  WriteAgentsMemoResult,
} from '../shared/ipc.js';
import type { ApprovalDecision } from './components/approval-card.js';
import {
  Composer,
  composerModeOptions,
  uploadMentionCandidates,
  type ModeId,
  type SelectOption,
} from './components/composer.js';
import type { ComposerPlugin, MentionCandidate, SlashCommand } from './components/composer.js';
import { Dialog, EmptyState, IconButton, PillButton } from './components/primitives.js';
import { GOAL_STATUS_LABELS, parseGoalCommand } from '../shared/goal-command.js';
import { MemoryImportDialog, type MemoryImportPorts } from './components/memory-import.js';
import { isImportCommand } from '../shared/import-command.js';
import { isMemoriesCommand } from '../shared/memory-command.js';
import { referenceTokenStrings } from '../shared/reference-token.js';
import { skillToken } from '../shared/skill-token.js';
import { unknownLeadingCommand } from '../shared/slash-command.js';
import { MemoriesDialog } from './components/memory-dialog.js';
import { ShareDialog, type SharePhase } from './components/share-dialog.js';
import { transcriptFileName, transcriptToMarkdown } from './views/thread-transcript.js';
import { renderIcon } from './components/icons.js';
import { createMermaidRenderer } from './components/mermaid-renderer.js';
import type { RenderItem } from './components/item-renderers.js';
import {
  ChangesView,
  isBinaryOrLargeDiff,
  type ChangedFile,
  type DiffScope,
} from './components/changes-view.js';
import { FileTree } from './components/file-tree.js';
import { newestActiveTask, summarizeWork } from './attention.js';
import { createWorkQueue } from './work-queue.js';
import { FilePreview } from './components/file-preview.js';
import { ArtifactOpenMenu, type ArtifactOpenActions } from './components/menu.js';
import { SkillInstallDialog } from './components/skill-install-dialog.js';
import {
  shouldAutoDismiss,
  ToastStack,
  TOAST_AUTO_DISMISS_MS,
  type ToastSpec,
} from './components/panels.js';
import { resolveModelChoice } from './model-selection.js';
import {
  gateAttachmentsForModel,
  attachmentInputs,
  modelImageInput,
  routeImageAttachments,
} from './attachment-capability.js';
import { AuditPage, type AuditRow } from './views/audit.js';
import {
  CatalogPage,
  SKILL_CREATOR_PROMPT,
  type CatalogHubActions,
  type CatalogPageProps,
  type CatalogTab,
} from './views/catalog.js';
import type { LibraryRow } from '@evowork/artifacts/library.js';
import {
  AgentWorkspacePage,
  type AgentProjectOption,
  type AgentConversationInput,
} from './views/agent-workspace.js';
import { type AgentWorkspaceItem } from './views/agent-workspace-state.js';
import { AutomationsPage } from './views/automations.js';
import { Home, type Scenario } from './views/home.js';
import { Library, type LibraryNav } from './views/library.js';
import { ProjectDetailPage } from './views/project-detail.js';
import { actionErrorText } from './action-error.js';
export { actionErrorText } from './action-error.js';
import type { SettingsLeaveGuard } from './components/settings-controls.js';
import { SettingsPage, type SettingsSection } from './views/settings.js';
import { CreateProjectDialog, ProjectsPage } from './views/projects.js';
import { ProfileModeBadge } from '@evowork/industrial-ui';
import { Workbench } from './enterprise-shell/workbench.js';
import type { EnterpriseRoute } from './enterprise-shell/index.js';
import { EnterpriseHome, EnterpriseNav, type Space } from './enterprise-shell/index.js';
import { Sidebar, type RowAction } from './views/sidebar.js';
import { TaskSearchPalette } from './views/task-search.js';
import { TaskWorkspace, type ResultPane } from './views/task-workspace.js';
import { useSkillExtraction } from './views/skill-extraction.js';
import { currentDesktopPlatform } from './platform.js';

/** preload 暴露的窄接口。**这就是渲染进程能做的全部事情**。 */
export interface EvoworkBridge
  extends
    Partial<import('../shared/ipc.js').ProfileActions>,
    MemoryImportPorts,
    Partial<AgentWorkspaceActions>,
    Partial<LibraryActions>,
    Partial<import('../shared/skill-extraction.js').SkillExtractionActions>,
    Partial<import('../shared/ipc.js').CommunicationActions>,
    Partial<import('../shared/ipc.js').NextActionActions> {
  getAttachmentText?(
    input: PickAttachmentsInput & { readonly attachmentId: string },
  ): Promise<ComposerAttachmentView>;
  controlAttachmentText?(input: AttachmentTextInput): Promise<ComposerAttachmentView>;
  joinAttachmentLibrary?(
    input: PickAttachmentsInput & { readonly attachmentId: string },
  ): Promise<LibraryDataView>;
  referenceLibraryDocument?(
    input: LibraryDocumentInput & PickAttachmentsInput,
  ): Promise<readonly ComposerAttachmentView[]>;
  verifyImageConnection?(input?: VerifyImageConnectionInput): Promise<string>;
  getImageSettings?(): Promise<ImageSettingsView>;
  saveImageSettings?(input: SaveImageSettingsInput): Promise<ImageSettingsView>;
  upsertImageModel?(input: UpsertImageModelInput): Promise<ImageSettingsView>;
  deleteImageModel?(input: { id: string }): Promise<ImageSettingsView>;
  getImageOperations?(input: { threadId: string }): Promise<ImageOperationView[]>;
  recoverImageFiles?(): Promise<void>;
  acknowledgeImageOutcome?(input: { threadId: string; operationId: string }): Promise<void>;
  revokeImageAuthorization?(input: { threadId: string }): Promise<void>;
  verifyVideoConnection?(input?: VerifyVideoConnectionInput): Promise<string>;
  getVideoSettings?(): Promise<VideoSettingsView>;
  saveVideoSettings?(input: SaveVideoSettingsInput): Promise<VideoSettingsView>;
  upsertVideoModel?(input: UpsertVideoModelInput): Promise<VideoSettingsView>;
  deleteVideoModel?(input: { id: string }): Promise<VideoSettingsView>;
  getVideoBrandVi?(input?: { workspacePath?: string }): Promise<VideoBrandViView>;
  saveVideoBrandVi?(input: SaveVideoBrandViInput): Promise<VideoBrandViView>;
  listVideoStudioProjects?(): Promise<VideoStudioProjectView[]>;
  saveVideoStudioProject?(input: SaveVideoStudioProjectInput): Promise<VideoStudioProjectView>;
  deleteVideoStudioProject?(input: { id: string }): Promise<void>;
  importVideoStudioAsset?(input: ImportVideoStudioAssetInput): Promise<VideoStudioAssetView>;
  studioGenerateShot?(input: StudioGenerateShotInput): Promise<VideoOperationView | null>;
  studioSynthesizeVoiceover?(
    input: StudioSynthesizeVoiceoverInput,
  ): Promise<StudioSynthesizeVoiceoverResult>;
  studioComposeLocal?(input: StudioComposeLocalInput): Promise<VideoOperationView>;
  studioOptimizeScript?(input: StudioOptimizeScriptInput): Promise<StudioOptimizeScriptResult>;
  studioPlanScript?(input: StudioPlanScriptInput): Promise<StudioPlanScriptResult>;
  getVideoOperations?(input: { threadId: string }): Promise<VideoOperationView[]>;
  recoverVideoOperations?(): Promise<void>;
  acknowledgeVideoOutcome?(input: { operationId: string }): Promise<void>;
  revokeVideoAuthorization?(input: { threadId: string }): Promise<void>;
  cancelVideoOperation?(input: { threadId: string; operationId: string }): Promise<void>;
  getComputerUseStatus?(): Promise<ComputerUseStatusView>;
  setComputerUseEnabled?(input: { enabled: boolean }): Promise<ComputerUseStatusView>;
  stopComputerUse?(): Promise<ComputerUseStatusView>;
  revokeComputerUseAccess?(input: { appId?: string }): Promise<ComputerUseStatusView>;
  openComputerUseSettings?(input?: {
    permission: 'accessibility' | 'screenRecording';
  }): Promise<void>;
  onComputerUseStatus?(handler: (status: ComputerUseStatusView) => void): () => void;
  onUiEvent(handler: (event: RendererEvent) => void): () => void;
  onNotice(handler: (notice: { kind: string; text: string }) => void): () => void;
  onPendingApprovals(handler: (approvals: readonly ApprovalView[]) => void): () => void;
  onDegrade(handler: (report: { degradation?: { userVisible: string } }) => void): () => void;
  /** 发送一条需求。没有 threadId 时由主进程新建任务并回 id（03 §1） */
  discardComposerDraft?(input: { draftId: string }): Promise<void>;
  send(input: SendInput): Promise<SendResult>;
  getPendingSend?(): Promise<SendInput | undefined>;
  acknowledgeSend?(input: { submissionId: string }): Promise<void>;
  setTaskMode(input: {
    threadId: string;
    modeId: 'request-approval' | 'approve-for-me' | 'full-access';
  }): Promise<void>;
  setTaskMemoryMode?(input: { threadId: string; enabled: boolean }): Promise<{ ok: boolean }>;
  interrupt(threadId: string): Promise<void>;
  revertTask?(input: { threadId: string; beforeTurnId: string }): Promise<void>;
  decideApproval(input: {
    id: string;
    decision: ApprovalDecision;
    optionId?: string;
    answer?: string;
  }): Promise<void>;
  rowAction(input: { action: RowAction; threadId: string }): Promise<void>;
  /** 04 §3.4 第②步：对可见页做有界的权威字段校正 */
  refreshVisible(ids: readonly string[]): Promise<void>;
  /** 打开已有任务并拉历史。点侧边栏一行就必须调，否则已完成任务是空对话 */
  openTask(input: { threadId: string }): Promise<OpenTaskResult>;
  openWebSource?(input: { taskId: string; sourceId: string }): Promise<void>;
  listSubtasks?(input: { threadId: string }): Promise<readonly TaskRowView[]>;
  searchTasks?(input: { query: string }): Promise<readonly TaskSearchHitView[]>;
  searchTaskOccurrences?(input: {
    threadId: string;
    query: string;
  }): Promise<readonly TaskSearchOccurrenceView[]>;
  renameTask?(input: { threadId: string; name: string }): Promise<boolean>;
  forkTask?(input: {
    threadId: string;
    lastTurnId?: string;
    ephemeral?: boolean;
  }): Promise<{ threadId: string; task?: TaskRowView }>;
  archiveTask?(input: { threadId: string }): Promise<void>;
  deleteTask?(input: { threadId: string }): Promise<void>;
  resumeQueued?(input: { threadId: string }): Promise<void>;
  listQueuedInputs?(input: { threadId: string }): Promise<readonly QueuedInputView[]>;
  updateQueuedInput?(input: {
    threadId: string;
    id: string;
    text: string;
    references?: readonly ComposerReferenceView[];
  }): Promise<boolean>;
  reorderQueuedInputs?(input: { threadId: string; ids: readonly string[] }): Promise<boolean>;
  removeQueuedInput?(input: { threadId: string; id: string }): Promise<boolean>;
  getTaskGoal?(input: { threadId: string }): Promise<TaskGoalView | undefined>;
  setTaskGoal?(input: {
    threadId: string;
    objective?: string;
    status?: TaskGoalView['status'];
    tokenBudget?: number | null;
  }): Promise<TaskGoalView | undefined>;
  clearTaskGoal?(input: { threadId: string }): Promise<void>;
  getTaskResults(input: { threadId: string }): Promise<TaskResultsView>;
  revertTaskFile?(input: RevertTaskFileInput): Promise<void>;
  listResultOpenApps?(input: { artifactId: string }): Promise<readonly ResultOpenAppView[]>;
  openResultFile(input: { artifactId: string; appId?: string | undefined }): Promise<void>;
  revealResultFile?(input: { artifactId: string }): Promise<void>;
  saveResultFileCopy?(input: {
    artifactId: string;
  }): Promise<{ readonly saved: boolean; readonly destinationPath?: string | undefined }>;
  readResultPreview?(input: { artifactId: string }): Promise<FilePreviewView>;
  readTaskFilePreview?(input: TaskFilePreviewInput): Promise<FilePreviewView>;
  readProjectFilePreview?(input: { projectId: string; path: string }): Promise<FilePreviewView>;
  getComposerContext?(input: {
    workspaceId?: string;
    threadId?: string;
    forceReload?: boolean;
  }): Promise<ComposerContextView>;
  searchComposerMentions?(input: {
    workspaceId?: string;
    threadId?: string;
    query: string;
  }): Promise<ComposerContextView['mentions']>;
  pickAttachments?(input: PickAttachmentsInput): Promise<readonly ComposerAttachmentView[]>;
  ingestAttachments?(input: {
    draftId?: string;
    workspaceId?: string;
    threadId?: string;
    files: readonly { name: string; bytes: Uint8Array }[];
  }): Promise<readonly ComposerAttachmentView[]>;
  /** 首页要渲染的一切，一次给全（场景 · 权限档位 · 案例池 · 已有任务） */
  getStartup(): Promise<StartupInfo>;
  /**
   * 模型下拉的数据（03 §4.5「启动时 + 手动刷新」）。
   *
   * 与 `getStartup` 分开：它是一次网络调用（到网关），失败时界面仍然可用 ——
   * 只是发不出新任务。合并会让网关的一次超时把整个首页拖成白屏。
   */
  listModels(): Promise<ModelCatalogResult>;
  applyModelAccess(input: ApplyModelAccessInput): Promise<ModelCatalogResult>;
  /*
   * 设置页（11 §4.4，M10a）。
   *
   * **每个动作都返回一份新视图**：少了它，页面要么自己猜新状态（于是"保存了没有"
   * 靠乐观更新，而钥匙串可能拒绝了这次写入），要么再发一次请求。
   * 密钥只朝一个方向走 —— 返回的视图里只有后四位。
   */
  getModelAccess(): Promise<ModelAccessMutationResult>;
  saveProviderKey(input: {
    providerId: string;
    apiKey: string;
  }): Promise<ModelAccessMutationResult>;
  clearProviderKey(input: { providerId: string }): Promise<ModelAccessMutationResult>;
  addCustomModel(input: CustomModelInput): Promise<ModelAccessMutationResult>;
  addCustomModels?(input: {
    readonly models: readonly CustomModelInput[];
  }): Promise<ModelAccessMutationResult>;
  updateCustomModel(input: CustomModelUpdateInput): Promise<ModelAccessMutationResult>;
  removeCustomModel(input: { id: string }): Promise<ModelAccessMutationResult>;
  /** 保存之前的「测试连接」。不改本机状态，所以**不返回 view** */
  testCustomModel(input: CustomModelTestInput): Promise<ModelProbeResult>;
  openModelsFolder(): Promise<void>;
  openProviderDocs(input: { provider: string }): Promise<{ ok: boolean; refused?: string }>;
  setSecretFallback(input: { accept: boolean }): Promise<ModelAccessMutationResult>;
  probeModel(input: { modelId: string }): Promise<ModelProbeResult>;
  getWorkingDirectory(): Promise<WorkingDirectoryView>;
  setWorkingDirectory(input: { reset?: boolean }): Promise<WorkingDirectoryView>;
  getPreferences(): Promise<PreferencesView>;
  setPreferences(input: PreferencesInput): Promise<PreferencesView>;
  getMemorySettings?(): Promise<MemorySettingsView>;
  setMemorySettings?(input: MemorySettingsInput): Promise<MemoryMutationResult>;
  resetMemories?(): Promise<MemoryMutationResult>;
  startLogin(input?: { readonly signup?: boolean }): Promise<{ ok: boolean; refused?: string }>;
  logout(): Promise<{ ok: boolean; refused?: string }>;
  listDevices(): Promise<readonly import('../shared/ipc.js').DeviceView[]>;
  revokeDevice(input: { deviceId: string }): Promise<{ ok: boolean; refused?: string }>;
  openAccountWeb(input: { path: string }): Promise<{ ok: boolean; refused?: string }>;
  /*
   * 三个目录式页面各自一个动作。**按需拉，不并进 getStartup** ——
   * 它们读的是本机 sqlite，且绝大多数会话里用户根本不会打开资料库。
   */
  getLibrary(): Promise<LibraryDataView>;
  /*
   * 分享（Q10 / 08 §7）。四条分开而不是一条 —— `prepareShare` **什么都不上传**，
   * 合成一条会让"点开看看"与"已经传上去了"在这一层长得一样。
   */
  prepareShare?(input: { artifactId: string }): Promise<SharePlanResult>;
  createShare?(input: ShareCreateInput): Promise<ShareCreateResult>;
  createThreadShare?(input: ThreadShareInput): Promise<ShareCreateResult>;
  /** 领走冷启动时那条深链（02 §8）。挂载后调一次 */
  takeDeeplink?(): Promise<DeeplinkDelivery | null>;
  revokeShare?(input: { shareId: string }): Promise<AccountActionResult>;
  listShares?(): Promise<ShareListView>;
  getAutomations(): Promise<AutomationsDataView>;
  saveAutomation?(input: AutomationMutationInput): Promise<AutomationMutationResult>;
  setAutomationStatus?(input: {
    id: string;
    status: 'ACTIVE' | 'PAUSED';
  }): Promise<AutomationMutationResult>;
  migrateAutomation?(input: { id: string }): Promise<AutomationMutationResult>;
  runAutomation?(input: { id: string; test?: boolean }): Promise<AutomationMutationResult>;
  getAudit(): Promise<AuditDataView>;
  /*
   * 「项目」页（02 §4.3）。与三个目录式页面同一条理由：**按需拉，不并进 getStartup** ——
   * 它读的是本机 sqlite 与磁盘，而绝大多数会话里用户不会打开这一页。
   */
  listProjects(): Promise<ProjectsDataView>;
  createProject(input: { name: string; path: string }): Promise<ProjectMutationResult>;
  importProject(): Promise<ProjectMutationResult>;
  renameProject(input: { id: string; name: string }): Promise<ProjectMutationResult>;
  removeProject(input: { id: string }): Promise<ProjectMutationResult>;
  openProjectFolder(input: { id: string }): Promise<void>;
  readProjectDetail(input: { id: string }): Promise<ProjectDetailView | null>;
  /** 文件树懒加载：展开哪层读哪层（D-P5） */
  listProjectDir(input: {
    id: string;
    path?: string | undefined;
  }): Promise<readonly DirEntryView[]>;
  readAgentsMemo(input: { id: string }): Promise<AgentsMemoView>;
  writeAgentsMemo(input: { id: string; content: string }): Promise<WriteAgentsMemoResult>;
  /*
   * 技能 · 连接器（05）。与三个目录式页面同一条理由：**按需拉，不并进 getStartup**。
   */
  getCatalog(): Promise<CatalogDataView>;
  readSkillDetail?(input: { path: string }): Promise<SkillDetailContentView>;
  revealSkillPath?(input: { path: string }): Promise<void>;
  pickSkillFile?(): Promise<string | undefined>;
  installAttachmentSkill?(input: InstallAttachmentSkillInput): Promise<CatalogMutationResult>;
  installSkill(input: {
    kind: 'file' | 'directory' | 'git';
    path?: string | undefined;
    url?: string | undefined;
    acknowledge?: boolean | undefined;
    confirmName?: string | undefined;
    reviewToken?: string | undefined;
  }): Promise<CatalogMutationResult>;
  uninstallSkill(input: { id: string }): Promise<CatalogMutationResult>;
  setSkillEnabled(input: {
    path: string;
    name: string;
    enabled: boolean;
    allowImplicitInvocation?: boolean;
  }): Promise<CatalogMutationResult>;
  installPluginBundle(input: {
    marketplacePath: string;
    pluginName: string;
    acknowledge?: boolean | undefined;
    confirmName?: string | undefined;
  }): Promise<CatalogMutationResult>;
  uninstallPluginBundle(input: { pluginId: string }): Promise<CatalogMutationResult>;
  refreshHub?(): Promise<CatalogMutationResult>;
  installHubItem?(input: {
    reviewToken?: string;
    kind: HubItemRef['kind'];
    id: string;
    acknowledge?: boolean | undefined;
    confirmName?: string | undefined;
  }): Promise<CatalogMutationResult>;
  uninstallHubItem?(input: HubItemRef): Promise<CatalogMutationResult>;
  rollbackHubItem?(input: HubItemRef): Promise<CatalogMutationResult>;
  setHubFetchWhenSignedOut?(input: { enabled: boolean }): Promise<CatalogMutationResult>;
  addConnector(input: {
    name: string;
    description?: string | undefined;
    transport: 'stdio' | 'sse' | 'http';
    command?: string | undefined;
    args?: string | undefined;
    url?: string | undefined;
  }): Promise<CatalogMutationResult>;
  trustConnector(input: { id: string }): Promise<CatalogMutationResult>;
  authorizeConnector(input: { id: string }): Promise<CatalogMutationResult>;
  setConnectorToolPolicy(input: {
    id: string;
    tool: string;
    policy: 'default' | 'approve' | 'allow';
  }): Promise<CatalogMutationResult>;
  removeConnector(input: { id: string }): Promise<CatalogMutationResult>;
  createExpert(input: {
    name: string;
    description: string;
    category: string;
    sampleTasks: string;
    instructions?: string | undefined;
  }): Promise<CatalogMutationResult>;
  updateExpertInstructions?(input: {
    id: string;
    instructions: string;
  }): Promise<CatalogMutationResult>;
  removeExpert(input: { id: string }): Promise<CatalogMutationResult>;
  /**
   * 打开系统目录选择框（首运行第②步）。**选完会立刻建成一个空间**——只有首运行
   * 该调它，别处（比如「新建空间」对话框）要用下面纯选目录的 `pickProjectDirectory`，
   * 否则选目录 + 按创建会建出两个一模一样的空间（C1）。
   *
   * `{}`（两个字段都没有）= 用户取消，或这个构建没有选择器——**如实无话可说**。
   * `refused` 有值 = 选中的目录被路径闸门拦下了，`path` 不会跟着出现；
   * 这条要害得和取消分得开：都读成"没选成"会把"选了但被拒"悄悄吞掉。
   */
  pickWorkspace(): Promise<{ path?: string; refused?: string }>;
  /**
   * 纯选目录（C1）：只弹选择框、把路径或拒绝理由带回来，**没有任何副作用**——
   * 不建空间、不落库。「新建空间」对话框的「选择目录」按钮走这个，
   * 真正的建空间动作留给用户按下「创建」时的 `createProject`。
   */
  pickProjectDirectory(): Promise<{ path?: string; refused?: string }>;
  completeOnboarding(): Promise<void>;
  /** 办公扩展装了没有（08 §4）。**每次问都真探**，别在渲染层缓存 */
  getRuntimeStatus(): Promise<RuntimeStatusView>;
  /** 装办公扩展。要几分钟，进度走 `onRuntimeProgress` */
  installOfficeRuntime(): Promise<RuntimeInstallResultView>;
  onRuntimeProgress(handler: (progress: RuntimeProgressView) => void): () => void;
  /*
   * 在线升级（在线升级提案 §4 B4 · 总纲 Q46）。可选：没接时设置页如实说「还没接上」。
   * 状态由主进程推（`onUpdateStatus`），渲染层不自己推算。
   */
  getUpdateStatus?(): Promise<UpdateStatusView>;
  checkForUpdate?(): Promise<UpdateStatusView>;
  downloadUpdate?(): Promise<UpdateStatusView>;
  cancelUpdateDownload?(): Promise<UpdateStatusView>;
  setUpdateAutoCheck?(input: { enabled: boolean }): Promise<UpdateStatusView>;
  getUpdateQuitImpact?(): Promise<UpdateQuitImpactView>;
  quitAndOpenInstaller?(): Promise<{ ok: boolean; refused?: string | undefined }>;
  onUpdateStatus?(handler: (status: UpdateStatusView) => void): () => void;
  getMobileCompanionStatus?(): Promise<MobileCompanionStatusView>;
  startMobilePairing?(): Promise<MobilePairingStartResult>;
  confirmMobilePairing?(input: {
    pairingNonce: string;
    accept: boolean;
  }): Promise<{ ok: boolean; status: MobileCompanionStatusView }>;
  revokePairedMobile?(input: {
    deviceId: string;
  }): Promise<{ ok: boolean; status: MobileCompanionStatusView }>;
  onMobileStatus?(handler: (status: MobileCompanionStatusView) => void): () => void;
}

/**
 * 主内容区显示什么。
 *
 * **不引 router**：只有两种形态——任务（首页 / 工作台，由 `activeTaskId` 区分）
 * 与一个目录式页面。侧边栏的 6 个入口就是全部的导航面（02 §1），
 * 它是产品骨架而不是可扩展的路由表。
 */
type MainView =
  | 'task'
  | 'video-studio'
  | 'library'
  | 'automations'
  | 'audit'
  | 'projects'
  | 'catalog'
  | 'agents'
  /** 设置（11 §4.4）。**一页多分区**，分区由 `settingsSection` 决定 —— 不是六个视图 */
  | 'settings'
  | 'more';

/** 侧边栏 id → 主内容区。**没有页面的入口也必须在这里出现**，见 `UnbuiltPage`。 */
const NAV_TO_VIEW: Readonly<Record<string, MainView>> = {
  'new-task': 'task',
  'video-studio': 'video-studio',
  projects: 'projects',
  catalog: 'catalog',
  agents: 'agents',
  automations: 'automations',
  library: 'library',
  more: 'more',
};

/**
 * 主内容区 → 侧边栏选中项（02 §2）。
 *
 * 设置 / 审计从「更多」进入，不点亮任何一级导航；任务工作台点亮列表行而不是入口。
 * 缺这一层的话 Sidebar 会把「没选任务」猜成首页，自动化页看起来就像还停在「新建任务」。
 */
const VIEW_TO_NAV: Readonly<Partial<Record<MainView, string>>> = {
  task: 'new-task',
  'video-studio': 'video-studio',
  projects: 'projects',
  catalog: 'catalog',
  agents: 'agents',
  automations: 'automations',
  library: 'library',
  more: 'more',
};

const RESUME_TASK_REQUEST =
  '继续完成这个任务。先核对已有对话、计划、工具结果和工作目录中的产物，只执行剩余步骤。不要重复已确认完成的写入、发送、提交等操作。若操作已完成而只缺总结，直接汇报已有结果。操作结果不明确时，先核实；仍无法确认时，先向我确认再尝试执行。';

/**
 * 从「按任务 id 存的表」里去掉一个任务，返回 setState 的 updater。
 *
 * **没这个任务时原样返回上一个对象**：它会被挂在每一条流式增量上，
 * 每次都造一个新对象等于每来一个字就让整棵树重渲染一次。
 */
function dropTask<T>(taskId: string) {
  return (previous: Readonly<Record<string, T>>): Readonly<Record<string, T>> => {
    if (!(taskId in previous)) return previous;
    const next = { ...previous };
    delete next[taskId];
    return next;
  };
}

function navIdForView(view: MainView, activeTaskId: string | null): string | undefined {
  if (view === 'task' && activeTaskId !== null) return undefined;
  return VIEW_TO_NAV[view];
}

/** UI 操作（停止、队列、附件、设置）始终归根任务；子代理时间线只负责查看。 */
export function rootTaskFor(
  tasks: readonly TaskRowView[],
  taskId: string | null,
): TaskRowView | undefined {
  let current = tasks.find((task) => task.id === taskId);
  const seen = new Set<string>();
  while (current?.parentThreadId) {
    if (seen.has(current.id)) return undefined;
    seen.add(current.id);
    const parent = tasks.find((task) => task.id === current?.parentThreadId);
    if (!parent) return undefined;
    current = parent;
  }
  return current;
}

declare global {
  interface Window {
    readonly evowork?: EvoworkBridge;
  }
}

/** 模块级单例：mermaid 的初始化只该做一次，而它自己也缓存了动态 import。 */
const MERMAID = createMermaidRenderer();

/** 权限档位的中文名（10 §2）。未登记的 profile **显示 id 本身，不隐藏**。 */
const PERMISSION_LABEL: Readonly<Record<string, string>> = {
  'evowork-workspace': '工作空间内可写',
  ':read-only': '只读',
  ':danger-full-access': '完全访问',
};

type PendingSend = { fingerprint: string; id: string; input?: SendInput; unconfirmed?: boolean };
function clearPendingSend(id: string, PENDING_SEND_KEY: string): void {
  const raw = localStorage.getItem(PENDING_SEND_KEY);
  if (raw && (JSON.parse(raw) as { submission?: PendingSend }).submission?.id === id)
    localStorage.removeItem(PENDING_SEND_KEY);
}
function savedComposerDraft(
  COMPOSER_DRAFT_KEY: string,
  PENDING_SEND_KEY: string,
  usePendingCache = true,
): {
  id: string;
  text: string;
  expertId?: string;
  workspaceId?: string;
  taskId?: string;
  pending?: PendingSend;
  attachments: readonly ComposerAttachmentView[];
  references: readonly ComposerReferenceView[];
} {
  try {
    const pendingRaw = localStorage.getItem(PENDING_SEND_KEY);
    if (pendingRaw && usePendingCache) {
      const value = JSON.parse(pendingRaw) as {
        submission: PendingSend;
        attachments: readonly ComposerAttachmentView[];
        references: readonly ComposerReferenceView[];
        workspaceId?: string;
      };
      const input = value.submission?.input;
      if (
        input &&
        typeof input.draftId === 'string' &&
        typeof input.text === 'string' &&
        typeof value.submission.id === 'string' &&
        Array.isArray(value.attachments) &&
        Array.isArray(value.references)
      )
        return {
          id: input.draftId,
          text: input.text,
          ...(input.expertId ? { expertId: input.expertId } : {}),
          ...(input.threadId ? { taskId: input.threadId } : {}),
          pending: { ...value.submission, unconfirmed: true },
          attachments: value.attachments,
          references: value.references,
          ...(value.workspaceId ? { workspaceId: value.workspaceId } : {}),
        };
    }
    const raw = localStorage.getItem(COMPOSER_DRAFT_KEY);
    if (raw) {
      const value = JSON.parse(raw) as ReturnType<typeof savedComposerDraft>;
      if (
        typeof value.id === 'string' &&
        typeof value.text === 'string' &&
        Array.isArray(value.attachments) &&
        Array.isArray(value.references)
      )
        return value;
    }
  } catch {
    /* 不可用的本地缓存不能阻止新任务。 */
  }
  return { id: crypto.randomUUID(), text: '', attachments: [], references: [] };
}

type WorkspaceProps = { readonly bridge: EvoworkBridge; readonly space?: Space | undefined };
export function App(props: WorkspaceProps) {
  return <Workspace {...props} />;
}
const noop = () => {};
export function Workspace({
  bridge,
  space,
  route,
}: WorkspaceProps & { readonly route?: EnterpriseRoute }) {
  const enterprise =
    route && space?.profile.kind === 'enterprise'
      ? { ...space, profile: space.profile }
      : undefined;
  const {
    panel = '今日工作',
    setPanel = noop,
    business,
    setBusiness = noop,
    ledgerReply,
    setLedgerReply = noop,
    studioProject,
    setStudioProject = noop,
  } = route ?? {};
  function closeLedger() {
    setBusiness(undefined);
    setLedgerReply(undefined);
  }
  const suffix = enterprise
    ? '.' + enterprise.profile.tenantId + '.' + enterprise.profile.userId
    : '';
  const COMPOSER_DRAFT_KEY = 'evowork.composer.draft' + suffix;
  const PENDING_SEND_KEY = 'evowork.composer.pending-send' + suffix;

  const savedDraft = useRef(
    savedComposerDraft(COMPOSER_DRAFT_KEY, PENDING_SEND_KEY, !bridge.getPendingSend),
  );
  const deletedTaskIds = useRef(new Set<string>());
  const refreshSkillExtraction = useRef<() => void>(() => undefined);
  const [tasks, setTasks] = useState<readonly TaskRowView[]>([]);
  const [rawItemsByTask, setItemsByTask] = useState<
    Readonly<Record<string, readonly RenderItem[]>>
  >({});
  const historyKey = enterprise?.profile.businessHistoryKey;
  const itemsByTask = useMemo(
    () =>
      suffix
        ? Object.fromEntries(
            Object.entries(rawItemsByTask).map(([id, items]) => [
              id,
              visibleHistory(items, historyKey),
            ]),
          )
        : rawItemsByTask,
    [rawItemsByTask, historyKey, suffix],
  );
  const [activeTaskId, setActiveTaskId] = useState<string | null>(
    savedDraft.current.taskId ?? null,
  );
  const [approvals, setApprovals] = useState<readonly ApprovalView[]>([]);
  const [notices, setNotices] = useState<
    readonly {
      tone: 'info' | 'warning' | 'danger';
      text: string;
      /** 只属于当前任务；进入新任务时不应把旧任务的故障继续挂在首页。 */
      scope?: 'task';
      kind?: 'kernel-runtime';
    }[]
  >([]);
  const [turnFailures, setTurnFailures] = useState<
    Readonly<Record<string, { readonly text: string; readonly detail?: string }>>
  >({});
  const [kernelUnavailable, setKernelUnavailable] = useState(false);
  const [continuingTaskId, setContinuingTaskId] = useState<string | null>(null);
  const continuingTasks = useRef(new Set<string>());
  const historyEpochByTask = useRef(new Map<string, number>());
  const turnRevisionByTask = useRef(new Map<string, number>());
  /**
   * 正在重试的回合。**不是失败**，所以不能塞进 `turnFailures` ——
   * 它是一行会被下一个动静顶掉的状态：内核重试成功就继续吐字，用完了才变成失败卡。
   */
  const [turnRetries, setTurnRetries] = useState<
    Readonly<Record<string, { readonly attempt?: number; readonly maxAttempts?: number }>>
  >({});
  const [sensitiveNotices, setSensitiveNotices] = useState<Readonly<Record<string, string>>>({});
  const [toasts, setToasts] = useState<readonly ToastSpec[]>([]);
  const toastCounter = useRef(0);
  const toastTimers = useRef(new Map<string, number>());
  const [startup, setStartup] = useState<StartupInfo | null>(null);
  const [scenarioId, setScenarioId] = useState('office');
  const [permissionId, setPermissionId] = useState<string | undefined>(undefined);
  const [mode, setMode] = useState<ModeId>('request-approval');
  const [draft, setDraft] = useState(savedDraft.current.text);
  const [draftExpertId, setDraftExpertId] = useState(savedDraft.current.expertId);
  const draftIdentity = useRef(savedDraft.current.id);
  const [browserConsent, setBrowserConsent] = useState<{
    command: string;
    decide: (choice: 'enable' | 'skip' | 'cancel') => void;
  } | null>(null);
  const [environmentBusy, setEnvironmentBusy] = useState(false);
  const [sendRecoveryPending, setSendRecoveryPending] = useState(Boolean(bridge.getPendingSend));

  const pendingEnvironment = useRef(Boolean(bridge.getPendingSend));
  /*
   * 发送确认、选文件夹、添加附件共用这把锁。锁被占着时再粘贴或再选文件，
   * 以前直接 return，附件就没了。现在排上，等这次操作放开后再加入当前草稿。
   * 发送本身不排队，避免同一条发出去两次。
   */
  const attachmentQueue =
    useRef(
      createWorkQueue<(id: string) => Promise<readonly ComposerAttachmentView[] | undefined>>(),
    );
  const addAttachmentsRef = useRef<
    (
      action: (id: string) => Promise<readonly ComposerAttachmentView[] | undefined>,
    ) => Promise<void>
  >(async () => undefined);
  const releaseEnvironmentRef = useRef<() => void>(() => undefined);
  releaseEnvironmentRef.current = () => {
    pendingEnvironment.current = false;
    setEnvironmentBusy(false);
    attachmentQueue.current.release(
      () => pendingEnvironment.current,
      (action) => {
        void addAttachmentsRef.current(action);
      },
    );
  };
  const pendingSubmission = useRef<PendingSend | undefined>(savedDraft.current.pending);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [models, setModels] = useState<readonly ModelOptionView[]>([]);
  const [modelId, setModelId] = useState<string | undefined>(undefined);
  /** 用户是否**显式**改过模型（03 §2.5 的圆点）。切场景时保留他的选择，不悄悄改回去 */
  const [modelOverridden, setModelOverridden] = useState(false);
  const [modelUnavailable, setModelUnavailable] = useState<string | undefined>(undefined);
  const [modelUnavailableReason, setModelUnavailableReason] = useState<
    ModelUnavailableReason | undefined
  >(undefined);
  /** 选中的工作空间（EvoWork 的「空间」= 内核的 Project + cwd）。主进程负责翻成 cwd */
  const [workspaceId, setWorkspaceId] = useState<string | undefined>(
    savedDraft.current.workspaceId,
  );
  const [view, setViewDirect] = useState<MainView>('task');
  const currentView = useRef(view);
  currentView.current = view;
  const [agentWorkspaceItems, setAgentWorkspaceItems] = useState<readonly AgentWorkspaceItem[]>([]);
  const settingsLeaveGuard = useRef<SettingsLeaveGuard | null>(null);
  const registerSettingsGuard = useCallback((guard: SettingsLeaveGuard | null) => {
    settingsLeaveGuard.current = guard;
  }, []);
  const afterSettingsGuard = useCallback((action: () => void) => {
    const guard = settingsLeaveGuard.current;
    if (guard)
      void guard().then((allowed) => {
        if (allowed) action();
      });
    else action();
  }, []);
  const setView = useCallback((next: MainView) => {
    const guard = settingsLeaveGuard.current;
    if (guard && next !== currentView.current)
      void guard().then((allowed) => {
        if (allowed) setViewDirect(next);
      });
    else setViewDirect(next);
  }, []);
  /** 设置页的当前分区（11 §4.4）。「更多」菜单直接说要去哪个分区 */
  const [settingsSection, setSettingsSectionDirect] = useState<SettingsSection>('models');
  const setSettingsSection = useCallback((next: SettingsSection) => {
    const guard = settingsLeaveGuard.current;
    if (guard)
      void guard().then((allowed) => {
        if (allowed) setSettingsSectionDirect(next);
      });
    else setSettingsSectionDirect(next);
  }, []);
  const [modelAccess, setModelAccess] = useState<ModelAccessView | null>(null);
  const [computerUse, setComputerUse] = useState<ComputerUseStatusView | null>(null);
  useEffect(() => bridge.onComputerUseStatus?.(setComputerUse), [bridge]);
  const [workingDirectory, setWorkingDirectory] = useState<WorkingDirectoryView | null>(null);
  const [workingDirectoryBusy, setWorkingDirectoryBusy] = useState(false);
  const [preferences, setPreferences] = useState<PreferencesView | null>(null);
  const [memoryImportOpen, setMemoryImportOpen] = useState(false);
  const [memoryImportRevision, setMemoryImportRevision] = useState(0);
  const openMemoryImport = useCallback(() => setMemoryImportOpen(true), []);
  const [memorySettings, setMemorySettingsView] = useState<MemorySettingsView | null>(null);
  const [taskMemoryModes, setTaskMemoryModes] = useState<Readonly<Record<string, boolean>>>({});
  const [memoryDialogTarget, setMemoryDialogTarget] = useState<{
    readonly draftId: string;
    readonly threadId?: string;
  } | null>(null);
  const [draftMemoryUse, setDraftMemoryUse] = useState<'default' | 'enabled' | 'disabled'>(
    'default',
  );
  /** 上一次设置页动作被拒绝的原话，以及连通性检查的结论。**都要显示出来** */
  const [settingsRefusal, setSettingsRefusal] = useState<string | undefined>(undefined);
  const [probeResult, setProbeResult] = useState<string | undefined>(undefined);
  const [library, setLibrary] = useState<LibraryDataView | null>(null);
  const [automations, setAutomations] = useState<AutomationsDataView | null>(null);
  const [audit, setAudit] = useState<AuditDataView | null>(null);
  /**
   * 办公扩展的状态与安装（08 §4）。
   *
   * 三份 state 而不是一份：**"没装"、"正在装"、"装失败了"是三种不同的界面**，
   * 合成一个字段的话，安装失败后进度条会停在最后一个百分比上不动 ——
   * 看起来像还在装，而实际上已经结束了。
   */
  const [runtime, setRuntime] = useState<RuntimeStatusView | null>(null);
  const [runtimeProgress, setRuntimeProgress] = useState<RuntimeProgressView | undefined>(
    undefined,
  );
  const [runtimeError, setRuntimeError] = useState<string | undefined>(undefined);
  /** 在线升级的状态。主进程推完整视图过来，这里只存 */
  const [update, setUpdate] = useState<UpdateStatusView | null>(null);
  const [mobileStatus, setMobileStatus] = useState<MobileCompanionStatusView | null>(null);
  /**
   * 正在拉当前任务的历史。点开已完成任务到条目到达之前，不能显示
   * 「这个任务还没有消息」—— 那是刚创建的空态，不是加载中。
   */
  const [historyLoading, setHistoryLoading] = useState(false);

  /*
   * 「项目」有两个视图（列表与详情），但**不引 router**（`MainView` 的注释）：
   * 一个 `activeProjectId` 就够了 —— null = 列表，有值 = 详情。
   */
  const [projects, setProjects] = useState<ProjectsDataView | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projectDetail, setProjectDetail] = useState<ProjectDetailView | null>(null);
  const [projectTree, setProjectTree] = useState<readonly DirEntryView[]>([]);
  const [projectTreeChildren, setProjectTreeChildren] = useState<
    Readonly<Record<string, readonly DirEntryView[]>>
  >({});
  const [projectMemo, setProjectMemo] = useState<AgentsMemoView>({ exists: false, content: '' });
  /** 上一次动作被拒绝的原话。**显示出来**，不吞掉 */
  const [projectRefusal, setProjectRefusal] = useState<string | undefined>(undefined);
  const [catalog, setCatalog] = useState<CatalogDataView | null>(null);
  const [catalogTab, setCatalogTab] = useState<CatalogTab>('skills');
  const [catalogRefusal, setCatalogRefusal] = useState<string | undefined>(undefined);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [libraryInitialNav, setLibraryInitialNav] = useState<LibraryNav>('recent');
  const [shares, setShares] = useState<ShareListView>({ rows: [] });
  /**
   * 分享模态的相位。
   *
   * `null` = 没打开。**打开着与没打开是两个显然不同的状态**，不是一个藏在组件里的布尔 ——
   * 与 `Dialog` 自己那条注释同一条理由。
   */
  const [sharePhase, setSharePhase] = useState<SharePhase | null>(null);
  useLayoutEffect(() => {
    setSharePhase(null);
    setSearchOpen(false);
  }, [historyKey]);
  const shareAbort = useRef<AbortController | null>(null);

  /**
   * `evowork://` 进来了（02 §8）。
   *
   * 两条规则落在这里：
   *   · **`prefill` 只写进 Composer，不发送**（规则 2）—— 一条外部链接不该能触发执行
   *   · **找不到时给明确错误**（规则 3）—— 主进程已经判好了，这里只负责说出来，
   *     绝不静默跳到空白页
   */
  function handleDeeplink(event: {
    readonly target?: DeeplinkTargetView | undefined;
    readonly refused?: string | undefined;
  }) {
    if (event.refused !== undefined || !event.target) {
      pushToast({ tone: 'danger', text: event.refused ?? '这条链接打不开。' });
      return;
    }
    const target = event.target;
    switch (target.kind) {
      case 'task':
        setActiveTaskId(target.threadId);
        setView('task');
        return;
      case 'automation':
        setView('automations');
        return;
      case 'library':
        setLibraryInitialNav('artifacts');
        setView('library');
        return;
      case 'share':
        // 本机确实有这份产物才会走到这里（主进程查过了），所以直接打开它
        setLibraryInitialNav('recent');
        setView('library');
        pushToast({ tone: 'success', text: '这份产物在本机，已经打开资料库。' });
        return;
      case 'home':
        if (enterprise) {
          closeLedger();
          setPanel('今日工作');
        }
        // 首页不是独立视图：它是 `task` 视图在没有选中任务时的样子（NAV_TO_VIEW 的 new-task）
        setActiveTaskId(null);
        setView('task');
        if (target.scenario) setScenarioId(target.scenario);
        if (target.prefill) {
          // 只写入，**不发送**（规则 2）
          if (currentDraftTask.current !== null) {
            composerNavigation.current++;
            parkedDrafts.current.delete(null);
            currentDraftTask.current = null;
            draftIdentity.current = crypto.randomUUID();
            pendingSubmission.current = undefined;
            setAttachments([]);
            setReferences([]);
            setWorkspaceId(undefined);
          }
          setDraft(target.prefill);
          pushToast({ tone: 'info', text: '已把内容填进输入框，确认之后再发送。' });
        }
        return;
    }
  }

  /**
   * 分享第 ① 步：叫出授权模态。
   *
   * **这一步不上传任何东西**。用户点「取消」时什么都没发生过 ——
   * 这正是 Q10 规则 1「逐次授权」要的效果：每次都要重新看一遍要传什么。
   */
  async function openShare(artifactId: string) {
    if (!bridge.prepareShare) {
      pushToast({ tone: 'danger', text: '这个构建没有接分享服务。' });
      return;
    }
    const out = await bridge.prepareShare({ artifactId });
    if (!out.ok) {
      // 企业策略停用、文件不在磁盘上 —— 都如实说原因，不弹一个空模态（01 §6.3）
      pushToast({ tone: 'danger', text: out.refused });
      return;
    }
    setSharePhase({ kind: 'authorize', plan: out.plan });
  }

  /**
   * 分享任务（08 §7.2 规则 5）：同一个模态，但多一句警告和一份预览。
   *
   * **预览的字符串与上传的字符串是同一个值** —— 这里生成一次，
   * 既传给模态显示、又传给主进程上传。分两处生成的话，某天一处改了另一处没改，
   * 预览就开始撒谎，而那正是"不许盲传"要防的事。
   */
  function openThreadShare(threadId: string) {
    const task = tasks.find((row) => row.id === threadId);
    const title = task?.title ?? '未命名任务';
    const markdown = transcriptToMarkdown(title, itemsByTask[threadId] ?? []);
    const bytes = new TextEncoder().encode(markdown).byteLength;
    setSharePhase({
      kind: 'authorize-thread',
      markdown,
      plan: {
        artifactId: threadId,
        fileName: transcriptFileName(title),
        sizeBytes: bytes,
        artifactTypeLabel: '任务记录',
        summary: [
          `将要上传：${transcriptFileName(title)}（任务记录，${(bytes / 1024).toFixed(1)} KB）`,
          '文件会上传到 EvoWork 云。**任何拿到链接的人都能访问它。**',
          '链接在 24 小时后失效，之后云端副本会被自动删除。',
        ],
        ttl: '24h',
        ttlOptions: [
          { id: '24h', label: '24 小时' },
          { id: '7d', label: '7 天' },
          { id: '30d', label: '30 天' },
        ],
      },
    });
  }

  async function confirmShare(input: {
    readonly ttl: ShareCreateInput['ttl'];
    readonly accessCode: string | undefined;
    readonly confirmed: boolean;
    readonly previewed: boolean;
  }) {
    const phase = sharePhase;
    if (!phase || phase.kind === 'done') return;
    setSharePhase({ kind: 'uploading', plan: phase.plan });
    shareAbort.current = new AbortController();
    const out =
      phase.kind === 'authorize-thread'
        ? await (bridge.createThreadShare?.({
            threadId: phase.plan.artifactId,
            fileName: phase.plan.fileName,
            // 与模态里显示的是同一个值
            markdown: phase.markdown,
            ttl: input.ttl,
            ...(input.accessCode ? { accessCode: input.accessCode } : {}),
            confirmed: input.confirmed,
            previewed: input.previewed,
          }) ?? { ok: false as const, refused: '这个构建没有接分享服务。' })
        : await (bridge.createShare?.({
            artifactId: phase.plan.artifactId,
            ttl: input.ttl,
            ...(input.accessCode ? { accessCode: input.accessCode } : {}),
            confirmed: input.confirmed,
          }) ?? { ok: false as const, refused: '这个构建没有接分享服务。' });
    shareAbort.current = null;
    if (!out.ok) {
      // 回到授权那一屏并带上原因：重试不必从头填一遍
      setSharePhase({ kind: 'failed', plan: phase.plan, refused: out.refused });
      return;
    }
    setSharePhase({ kind: 'done', url: out.url, expiresAt: out.expiresAt });
    void bridge.listShares?.().then((next) => setShares(next ?? { rows: [] }));
  }

  function closeShare() {
    // 取消要**真的中止请求**，不只是把模态关掉（08 §7.1）
    shareAbort.current?.abort();
    shareAbort.current = null;
    setSharePhase(null);
  }

  async function revokeShare(shareId: string) {
    if (!bridge.revokeShare) return;
    const out = await bridge.revokeShare({ shareId });
    pushToast({
      tone: out.ok ? 'success' : 'danger',
      text: out.ok ? '已撤销，链接立刻失效。' : (out.refused ?? '撤销失败。'),
    });
    void bridge.listShares?.().then((next) => setShares(next ?? { rows: [] }));
  }

  function copyShareLink(url: string) {
    void navigator.clipboard?.writeText(url);
    pushToast({ tone: 'success', text: '链接已复制。' });
  }
  const [projectCreateOpen, setProjectCreateOpen] = useState(false);
  const [taskResults, setTaskResults] = useState<Readonly<Record<string, TaskResultsView>>>({});
  const [taskFiles, setTaskFiles] = useState<Readonly<Record<string, readonly DirEntryView[]>>>({});
  const [resultUi, setResultUi] = useState<
    Readonly<Record<string, { readonly open: boolean; readonly tab: ResultPane }>>
  >({});
  const [diffScope, setDiffScope] = useState<DiffScope>('thread');
  const [turnsByTask, setTurnsByTask] = useState<Readonly<Record<string, readonly TurnView[]>>>({});
  const [tokenUsageByTask, setTokenUsageByTask] = useState<
    Readonly<Record<string, SessionTokenUsageView>>
  >({});
  const [latestTurnByTask, setLatestTurnByTask] = useState<Readonly<Record<string, string>>>({});
  const [turnDiffByTask, setTurnDiffByTask] = useState<
    Readonly<Record<string, { readonly turnId: string; readonly diff: string }>>
  >({});
  const [attachments, setAttachments] = useState<readonly ComposerAttachmentView[]>(
    savedDraft.current.attachments,
  );
  const [references, setReferences] = useState<readonly ComposerReferenceView[]>(
    savedDraft.current.references,
  );
  const [composerContext, setComposerContext] = useState<ComposerContextView>({
    mentions: [],
    commands: [],
  });
  const composerContextRequest = useRef(0);
  const [queuedByTask, setQueuedByTask] = useState<
    Readonly<Record<string, readonly QueuedInputView[]>>
  >({});
  const [goalsByTask, setGoalsByTask] = useState<
    Readonly<Record<string, TaskGoalView | undefined>>
  >({});
  const [goalReplacement, setGoalReplacement] = useState<{
    threadId: string;
    draft: string;
    objective: string;
  } | null>(null);
  const [goalPanelRequest, setGoalPanelRequest] = useState({ threadId: '', sequence: 0 });
  const goalRevisions = useRef(new Map<string, number>());
  const [subtasksByTask, setSubtasksByTask] = useState<
    Readonly<Record<string, readonly TaskRowView[]>>
  >({});
  const subtaskRevisions = useRef(new Map<string, number>());
  const [focusItemId, setFocusItemId] = useState<string | undefined>(undefined);
  const [steer, setSteer] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<string | undefined>(undefined);
  const [sendReason, setSendReason] = useState<string | undefined>(undefined);
  const [previewByTask, setPreviewByTask] = useState<Readonly<Record<string, FilePreviewView>>>({});
  const [selectedChangeByTask, setSelectedChangeByTask] = useState<
    Readonly<Record<string, string>>
  >({});
  const [resultDismissed, setResultDismissed] = useState<Readonly<Record<string, boolean>>>({});
  const resultDismissedRef = useRef(resultDismissed);
  resultDismissedRef.current = resultDismissed;
  const fileOpenRequests = useRef(new Map<string, string | symbol>());
  const autoPreviewedArtifact = useRef(new Map<string, string>());

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const pushToast = useCallback((toast: Omit<ToastSpec, 'id'>): void => {
    toastCounter.current += 1;
    const withId: ToastSpec = { ...toast, id: `toast-${toastCounter.current}` };
    setToasts((previous) => [withId, ...previous]);
    if (shouldAutoDismiss(withId)) {
      const timer = window.setTimeout(() => {
        toastTimers.current.delete(withId.id);
        setToasts((previous) => previous.filter((item) => item.id !== withId.id));
      }, TOAST_AUTO_DISMISS_MS);
      toastTimers.current.set(withId.id, timer);
    }
  }, []);
  const reportFailure = useCallback(
    (error: unknown, fallback: string): void => {
      pushToast({ tone: 'danger', text: actionErrorText(error, fallback) });
    },
    [pushToast],
  );

  const refreshComposerContext = useCallback(
    async (forceReload = false) => {
      const request = ++composerContextRequest.current;
      if (!bridge.getComposerContext) return;
      try {
        const context = await bridge.getComposerContext({
          ...(activeTaskId !== null
            ? { threadId: activeTaskId }
            : workspaceId
              ? { workspaceId }
              : {}),
          ...(forceReload ? { forceReload: true } : {}),
        });
        if (request !== composerContextRequest.current) return;
        setComposerContext(context);
        const skillErrors = context.skillErrors;
        if (skillErrors?.length) {
          setNotices((previous) => [
            ...previous,
            {
              tone: 'warning',
              text: `有 ${skillErrors.length} 个技能无法加载：${skillErrors[0]?.message ?? '格式无效'}`,
            },
          ]);
        }
      } catch (error) {
        if (request !== composerContextRequest.current) return;
        setComposerContext({ mentions: [], commands: [] });
        reportFailure(error, '没能刷新技能列表。');
      }
    },
    [activeTaskId, bridge, reportFailure, workspaceId],
  );
  const latestComposerRefresh = useRef(refreshComposerContext);
  latestComposerRefresh.current = refreshComposerContext;

  useEffect(() => {
    setComposerContext({ mentions: [], commands: [] });
    void refreshComposerContext();
    return () => {
      composerContextRequest.current += 1;
    };
  }, [refreshComposerContext]);

  /**
   * 进入真正的「新任务」状态。
   *
   * 旧任务的历史读取错误、发送错误和任务级模型选择都不能泄漏到新任务首页；
   * 全局故障（例如网关降级、启动失败）仍然保留，因为换任务并不能解决它们。
   */
  useEffect(() => {
    if (activeTaskId !== null) return;
    try {
      localStorage.setItem(
        COMPOSER_DRAFT_KEY,
        JSON.stringify({
          id: draftIdentity.current,
          text: draft,
          expertId: draftExpertId,
          workspaceId,
          attachments,
          references,
        }),
      );
    } catch {
      /* 沙箱禁用持久存储时保留内存草稿。 */
    }
  }, [activeTaskId, draft, draftExpertId, workspaceId, attachments, references]);
  const currentDraftTask = useRef(activeTaskId);
  const composerNavigation = useRef(0);
  // 导航只切换草稿。首发成功、恢复待确认发送时已经显式绑定了目标任务。
  const parkedDrafts = useRef(
    new Map<
      string | null,
      {
        id: string;
        text: string;
        expertId: typeof draftExpertId;
        project: typeof workspaceId;
        memory: typeof draftMemoryUse;
        attachments: typeof attachments;
        references: typeof references;
        pending: PendingSend | undefined;
      }
    >(),
  );
  useLayoutEffect(() => {
    const previous = currentDraftTask.current;
    if (previous === activeTaskId) return;
    composerNavigation.current++;
    if (
      (previous === null || !deletedTaskIds.current.has(previous)) &&
      (draft ||
        attachments.length ||
        references.length ||
        draftExpertId ||
        pendingSubmission.current)
    ) {
      parkedDrafts.current.set(previous, {
        id: draftIdentity.current,
        text: draft,
        expertId: draftExpertId,
        project: workspaceId,
        memory: draftMemoryUse,
        attachments,
        references,
        pending: pendingSubmission.current,
      });
    }
    const next = parkedDrafts.current.get(activeTaskId);
    parkedDrafts.current.delete(activeTaskId);
    currentDraftTask.current = activeTaskId;
    draftIdentity.current = next?.id ?? crypto.randomUUID();
    pendingSubmission.current = next?.pending;
    setDraft(next?.text ?? '');
    setDraftExpertId(next?.expertId);
    setDraftMemoryUse(next?.memory ?? 'default');
    if (!activeTaskId) setWorkspaceId(next?.project);
    setAttachments(next?.attachments ?? []);
    setReferences(next?.references ?? []);
  }, [activeTaskId, draft, draftExpertId, draftMemoryUse, workspaceId, attachments, references]);
  useEffect(() => {
    if (!bridge.getPendingSend) return;
    let cancelled = false;
    let restored = false;
    void bridge
      .getPendingSend()
      .then((payload) => {
        restored = true;
        try {
          localStorage.removeItem(PENDING_SEND_KEY);
        } catch {
          /* 宿主是恢复真源。 */
        }
        if (cancelled || !payload?.submissionId || !payload.draftId) return;
        const recovery = payload.recovery;
        const fingerprint =
          recovery?.fingerprint ??
          JSON.stringify([payload.draftId, payload.text, payload.references ?? []]);
        draftIdentity.current = payload.draftId;
        currentDraftTask.current = payload.threadId ?? null;
        pendingSubmission.current = {
          id: payload.submissionId,
          fingerprint,
          input: payload,
          unconfirmed: true,
        };
        setActiveTaskId(payload.threadId ?? null);
        setDraft(payload.text);
        setDraftExpertId(payload.expertId);
        if (payload.modeId) setMode(payload.modeId);
        if (payload.modelId) {
          setModelId(payload.modelId);
          setModelOverridden(true);
        }
        setAttachments(recovery?.attachments ?? []);
        setReferences(recovery?.references ?? payload.references ?? []);
        if (recovery?.workspaceId) setWorkspaceId(recovery.workspaceId);
      })
      .catch(() =>
        setNotices((previous) => [
          ...previous,
          { tone: 'danger', text: '没能恢复待确认发送，发送已暂停；请重新打开应用后核对。' },
        ]),
      )
      .finally(() => {
        if (!cancelled && restored) {
          setSendRecoveryPending(false);
          releaseEnvironmentRef.current();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, reportFailure]);

  const startDraft = useCallback(
    (text = '', expertId?: string, resumeHome = false) =>
      afterSettingsGuard(() => {
        const returning =
          resumeHome && (currentDraftTask.current !== null || currentView.current !== 'task');
        if (!returning) {
          composerNavigation.current++;
          currentDraftTask.current = null;
          pendingSubmission.current = undefined;
          parkedDrafts.current.delete(null);
          if (!pendingEnvironment.current)
            void bridge
              .discardComposerDraft?.({ draftId: draftIdentity.current })
              .catch((error) => reportFailure(error, '没能清理草稿附件。'));
          draftIdentity.current = crypto.randomUUID();
          setWorkspaceId(undefined);
          setDraftMemoryUse('default');
          setDraft(text);
          setDraftExpertId(expertId);
          setReferences([]);
          setAttachments([]);
          setPendingAttachmentSkill(null);
        }
        setActiveTaskId(null);
        setModelOverridden(false);
        setNotices((previous) => previous.filter((notice) => notice.scope !== 'task'));
        setFocusItemId(undefined);
        setSearchOpen(false);
        setView('task');
      }),
    [bridge, reportFailure, afterSettingsGuard],
  );
  const beginNewTask = useCallback(() => startDraft(), [startDraft]);
  const openHomeDraft = useCallback(() => startDraft('', undefined, true), [startDraft]);

  /*
   * 冷启动那条深链走**拉**不走推：推的时候 React 还没订阅事件，会丢
   * （02 §8 / `service-host.ts` 的 `pendingDeeplink`）。
   * 主进程那边领一次就清掉，所以这里只跑一次。
   */
  useEffect(() => {
    void bridge.takeDeeplink?.().then((pending) => {
      if (pending) handleDeeplink(pending);
    });
    // 只跑一次：主进程那边领一次就清掉了
  }, []);

  useEffect(() => {
    // 一帧内同 id 的完整快照只更新一次，首条位置仍按到达顺序保留。
    let frame: number | undefined;
    const queuedItems = new Map<string, Map<string, RenderItem>>();
    const flushItems = (): void => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = undefined;
      if (queuedItems.size === 0) return;
      const batch = [...queuedItems];
      queuedItems.clear();
      setItemsByTask((previous) => {
        const next = { ...previous };
        for (const [taskId, items] of batch) {
          if (deletedTaskIds.current.has(taskId)) continue;
          let merged = next[taskId] ?? [];
          for (const item of items.values()) merged = mergeItem(merged, item);
          next[taskId] = merged;
        }
        return next;
      });
    };
    const offs = [
      bridge.onUiEvent((event) => {
        if (event.type === 'ledger-changed') {
          setLedgerReply(event.reply);
          if (event.reply.app) setBusiness(event.reply.app);
          return;
        }
        if (event.type === 'automations-changed') {
          void bridge
            .getAutomations()
            .then(setAutomations)
            .catch(() => undefined);
          return;
        }
        if (
          (event.type === 'skill-extraction-changed' &&
            [event.taskId, event.sourceTaskId].includes(activeTaskId ?? '')) ||
          (event.type === 'turn-completed' && event.taskId === activeTaskId) ||
          event.type === 'task-removed'
        )
          refreshSkillExtraction.current();
        if (
          'taskId' in event &&
          event.taskId === activeTaskId &&
          [
            'next-actions-changed',
            'turn-started',
            'task-disconnected',
            'task-restored',
            'task-removed',
          ].includes(event.type)
        ) {
          // A metadata refresh may arrive while a valid suggestion is being
          // adopted. Keep it until the host returns; new turns still invalidate
          // immediately, and adoption revalidates eligibility in the host.
          if (event.type !== 'next-actions-changed') setNextAction(undefined);
          setNextActionsRefresh((previous) => previous + 1);
        }
        if (event.type !== 'item') flushItems();
        if ('taskId' in event && deletedTaskIds.current.has(event.taskId)) return;
        if (event.type === 'task-disconnected' || event.type === 'task-restored')
          historyEpochByTask.current.set(
            event.taskId,
            (historyEpochByTask.current.get(event.taskId) ?? 0) + 1,
          );
        if (event.type === 'task-disconnected') {
          setTurnsByTask((previous) => ({
            ...previous,
            [event.taskId]: (previous[event.taskId] ?? []).map((turn) =>
              turn.status === 'inProgress'
                ? { ...turn, status: 'disconnected', completedAtMs: Date.now() }
                : turn,
            ),
          }));
          setTurnRetries(dropTask(event.taskId));
          setItemsByTask((previous) => ({
            ...previous,
            [event.taskId]: (previous[event.taskId] ?? []).map((item) => ({
              ...item,
              completed: true,
              ...(item.completed !== true
                ? {
                    interrupted: true,
                    ...(item.status === 'inProgress' ? { status: 'interrupted' } : {}),
                  }
                : {}),
            })),
          }));
          return;
        }
        if (event.type === 'task-restored') {
          setTurnsByTask((previous) => ({
            ...previous,
            [event.taskId]: event.history.turns ?? [],
          }));
          if (event.history.tokenUsage) {
            const usage = event.history.tokenUsage;
            setTokenUsageByTask((previous) => ({
              ...previous,
              [event.taskId]: usage,
            }));
          }
          setTurnRetries(dropTask(event.taskId));
          setItemsByTask((previous) => ({
            ...previous,
            [event.taskId]: event.history.items as readonly RenderItem[],
          }));
          if (event.history.latestTurnId)
            setLatestTurnByTask((previous) => ({
              ...previous,
              [event.taskId]: event.history.latestTurnId!,
            }));
          setTurnFailures((previous) => {
            const next = { ...previous };
            const failure = event.history.turnFailure;
            if (failure) next[event.taskId] = turnFailureCopy(failure.message, failure.details);
            else delete next[event.taskId];
            return next;
          });
          return;
        }
        if (event.type === 'deeplink') {
          handleDeeplink(event);
          return;
        }
        if (event.type === 'task-goal-changed') {
          goalRevisions.current.set(
            event.taskId,
            (goalRevisions.current.get(event.taskId) ?? 0) + 1,
          );
          setGoalsByTask((previous) => ({ ...previous, [event.taskId]: event.goal }));
          return;
        }
        if (event.type === 'task-removed') {
          deletedTaskIds.current.add(event.taskId);
          parkedDrafts.current.delete(event.taskId);
          setTasks((previous) => previous.filter((task) => task.id !== event.taskId));
          subtaskRevisions.current.delete(event.taskId);
          setSubtasksByTask((previous) =>
            Object.fromEntries(
              Object.entries(previous)
                .filter(([id]) => id !== event.taskId)
                .map(([id, subtasks]) => [id, subtasks.filter((task) => task.id !== event.taskId)]),
            ),
          );
          setActiveTaskId((previous) => (previous === event.taskId ? null : previous));
          const remove = <T,>(previous: Readonly<Record<string, T>>) => {
            const next = { ...previous };
            delete next[event.taskId];
            return next;
          };
          setItemsByTask(remove);
          setTaskResults(remove);
          setTaskFiles(remove);
          setQueuedByTask(remove);
          setPreviewByTask(remove);
          setResultUi(remove);
          setResultDismissed(remove);
          setTurnFailures(remove);
          setLatestTurnByTask(remove);
          setTurnsByTask(remove);
          setTokenUsageByTask(remove);
          setTurnDiffByTask(remove);
          setApprovals((previous) =>
            previous.filter((approval) => approval.threadId !== event.taskId),
          );
          return;
        }
        if (event.type === 'task-created') {
          if (deletedTaskIds.current.has(event.task.id)) return;
          setTasks((prev) => {
            const existing = prev.find((task) => task.id === event.task.id);
            const task =
              existing?.title && !event.task.title
                ? { ...event.task, title: existing.title }
                : event.task;
            return [task, ...prev.filter((t) => t.id !== task.id)];
          });
          return;
        }
        if (event.type === 'turn-failed') {
          /*
           * 03 §8：模型不可用**不静默降级**。原因一个字都不丢 ——
           * `connection refused` 与 `401` 对用户是完全不同的两件事，
           * 归成一句"模型调用失败"就等于把唯一的线索删掉。
           *
           * 2026-09-27 改成两层：原文进「详情」，上面那行换成人话。
           * 起因是用户截图里那句 `stream disconnected before completion:
           * idle timeout waiting for SSE` —— 线索是保住了，可面对中文用户
           * 它等于什么都没说。两层同时满足这两件事。
           */
          setTurnFailures((previous) => ({
            ...previous,
            [event.taskId]: turnFailureCopy(event.message, event.details),
          }));
          return;
        }
        if (event.type === 'turn-retrying') {
          if (event.discardedItemIds?.length) {
            const discarded = new Set(event.discardedItemIds);
            setItemsByTask((previous) => ({
              ...previous,
              [event.taskId]: (previous[event.taskId] ?? []).filter(
                (item) => !discarded.has(item.id),
              ),
            }));
          }
          setTurnRetries((previous) => ({
            ...previous,
            [event.taskId]: {
              ...(event.attempt !== undefined ? { attempt: event.attempt } : {}),
              ...(event.maxAttempts !== undefined ? { maxAttempts: event.maxAttempts } : {}),
            },
          }));
          return;
        }
        if (event.type === 'turn-started' || event.type === 'turn-completed') {
          if (event.type === 'turn-completed' && event.taskId === activeTaskId) {
            void refreshComposerContext(true);
          }
          turnRevisionByTask.current.set(
            event.taskId,
            (turnRevisionByTask.current.get(event.taskId) ?? 0) + 1,
          );
          const taskId = event.taskId;
          const turn: TurnView =
            event.type === 'turn-started'
              ? { id: event.turnId, status: 'inProgress', startedAtMs: event.startedAtMs }
              : {
                  id: event.turnId,
                  status: event.status,
                  startedAtMs: event.startedAtMs,
                  completedAtMs: event.completedAtMs,
                  durationMs: event.durationMs,
                };
          setTurnsByTask((previous) => ({
            ...previous,
            [taskId]: mergeTurnViews([turn], previous[taskId] ?? []),
          }));
          setLatestTurnByTask((previous) => ({
            ...previous,
            [event.taskId]: event.turnId,
          }));
          // 重试成功也好、彻底失败也好，这一行都该消失：它只描述"正在重连"
          setTurnRetries(dropTask(event.taskId));
          if (event.type === 'turn-started') {
            setSensitiveNotices(dropTask(event.taskId));
          }
          return;
        }
        if (event.type === 'sensitive-protection-summary') {
          setSensitiveNotices((previous) => ({
            ...previous,
            [event.taskId]: event.message,
          }));
          return;
        }
        if (event.type === 'turn-diff') {
          setTurnDiffByTask((previous) => ({
            ...previous,
            [event.taskId]: { turnId: event.turnId, diff: event.diff },
          }));
          return;
        }
        if (event.type === 'subtasks-changed') {
          if (deletedTaskIds.current.has(event.taskId)) return;
          subtaskRevisions.current.set(
            event.taskId,
            (subtaskRevisions.current.get(event.taskId) ?? 0) + 1,
          );
          const subtasks = event.subtasks.filter((task) => !deletedTaskIds.current.has(task.id));
          setSubtasksByTask((previous) => ({ ...previous, [event.taskId]: subtasks }));
          setTasks((previous) => {
            const incoming = new Map(subtasks.map((task) => [task.id, task]));
            return [
              ...previous.map((task) => incoming.get(task.id) ?? task),
              ...subtasks.filter((task) => !previous.some((old) => old.id === task.id)),
            ];
          });
          return;
        }
        if (event.type === 'queue-changed') {
          void bridge
            .listQueuedInputs?.({ threadId: event.taskId })
            .then((queued) => {
              setQueuedByTask((previous) =>
                deletedTaskIds.current.has(event.taskId)
                  ? previous
                  : { ...previous, [event.taskId]: queued },
              );
            })
            .catch((error: unknown) => reportFailure(error, '没能刷新排队消息。'));
          return;
        }
        if (event.type === 'task-updated') {
          const updateTask = (task: TaskRowView): TaskRowView =>
            task.id === event.taskId
              ? {
                  ...task,
                  ...(event.status ? { status: event.status } : {}),
                  ...(event.title !== undefined ? { title: event.title } : {}),
                }
              : task;
          setTasks((previous) => previous.map(updateTask));
          setSubtasksByTask((previous) =>
            Object.fromEntries(
              Object.entries(previous).map(([id, subtasks]) => [id, subtasks.map(updateTask)]),
            ),
          );
          if (event.status === 'running') {
            setTurnFailures((previous) => {
              const next = { ...previous };
              delete next[event.taskId];
              return next;
            });
          }
          return;
        }
        if (event.type === 'file-open-requested') {
          const { taskId, requestId, path } = event;
          fileOpenRequests.current.set(taskId, requestId);
          if (!bridge.readTaskFilePreview) {
            reportFailure(new Error('当前构建没有文件预览能力。'), '无法打开文件。');
            return;
          }
          void bridge
            .readTaskFilePreview({ threadId: taskId, path })
            .then((preview) => {
              if (
                deletedTaskIds.current.has(taskId) ||
                fileOpenRequests.current.get(taskId) !== requestId
              )
                return;
              setPreviewByTask((previous) => ({ ...previous, [taskId]: preview }));
              setResultDismissed((previous) => ({ ...previous, [taskId]: false }));
              setResultUi((previous) => ({
                ...previous,
                [taskId]: { open: true, tab: preview.kind === 'html' ? 'browser' : 'files' },
              }));
            })
            .catch((error: unknown) => reportFailure(error, '无法打开文件。'));
          return;
        }
        if (event.type === 'task-results-updated') {
          /*
           * 产物 watcher 在回合进行中写表，而旧逻辑只在“切换任务”时读一次。
           * 结果是文件已经在磁盘上，右侧仍显示“还没有产物”，直到用户切走再切回。
           * 这里重读该任务的权威索引；后台任务也可以更新自己的缓存，不会抢当前页。
           */
          void bridge
            .getTaskResults({ threadId: event.taskId })
            .then((result) => {
              if (!deletedTaskIds.current.has(event.taskId))
                setTaskResults((previous) => ({ ...previous, [event.taskId]: result }));
            })
            .catch(() => undefined);
          return;
        }
        if (event.type === 'projects-changed') {
          /*
           * 内核那一侧变了（另一个客户端建了 project）。**只在这一页时才拉** ——
           * 本机的增删由动作本身返回新列表，不等这个事件。
           */
          if (view === 'projects') {
            void bridge
              .listProjects()
              .then(setProjects)
              .catch(() => undefined);
          }
          return;
        }
        if (event.type === 'skills-changed') {
          void refreshComposerContext(true);
          return;
        }
        if (event.type === 'connectors-changed') {
          if (view === 'catalog') {
            void bridge
              .getCatalog()
              .then(setCatalog)
              .catch(() => undefined);
          }
          return;
        }
        if (event.type === 'token-usage') {
          setTokenUsageByTask((previous) => ({
            ...previous,
            [event.taskId]: event.usage,
          }));
          return;
        }
        // Other consumers handle metadata-only events, including communication receipts.
        if (event.type !== 'item') return;
        // 又有内容进来了 = 那次重连成功了，提示该撤掉（内核不会专门说"我重连好了"）
        setTurnRetries(dropTask(event.taskId));
        let items = queuedItems.get(event.taskId);
        if (!items) {
          items = new Map();
          queuedItems.set(event.taskId, items);
        }
        items.set(event.item.id, event.item as RenderItem);
        frame ??= window.requestAnimationFrame(flushItems);
      }),
      bridge.onPendingApprovals(setApprovals),
      bridge.onNotice((notice) => {
        if (notice.kind === 'kernel-lost' || notice.kind === 'kernel-failed')
          setKernelUnavailable(true);
        if (notice.kind === 'kernel-restarted') setKernelUnavailable(false);
        const isKernelNotice = ['kernel-lost', 'kernel-failed', 'kernel-restarted'].includes(
          notice.kind,
        );
        setNotices((prev) => [
          ...(isKernelNotice ? prev.filter((entry) => entry.kind !== 'kernel-runtime') : prev),
          {
            tone: 'warning',
            text: notice.text,
            ...(isKernelNotice ? { kind: 'kernel-runtime' as const } : {}),
          },
        ]);
      }),
      // 09 §3.3：降级显式告诉用户，不假装正常
      bridge.onDegrade((report) => {
        const text = report.degradation?.userVisible;
        if (text) setNotices((prev) => [...prev, { tone: 'info', text }]);
      }),
    ];
    return () => {
      flushItems();
      offs.forEach((off) => off());
    };
    // `view` 进依赖：`onUiEvent` 的 handler 闭包里读它判断 projects-changed 要不要重拉，
    // 不进依赖的话闭包会永远拿着订阅那一刻的旧 view，切页后事件处理逻辑就是过期的
  }, [activeTaskId, bridge, refreshComposerContext, reportFailure, view]);

  useEffect(() => {
    void bridge
      .getStartup()
      .then((info) => {
        setStartup(info);
        setTasks(info.tasks);
        const preferred = info.scenarios.find((s) => s.id === 'office') ?? info.scenarios[0];
        if (preferred) {
          setScenarioId(preferred.id);
          setPermissionId(preferred.defaults.permissionId);
          if (preferred.defaults.mode) setMode(preferred.defaults.mode);
        }
      })
      .catch((err: unknown) => {
        /*
         * 03 §8：起不来就**说出来**，不留一个看起来正常的空界面。
         * 这条正是上一版缺的：`listScenarios` 没有 handler，rejection 被 `void` 吞掉，
         * 于是首页画出一个没有场景、没有 chips 的壳子，看着像"功能还没做"。
         */
        setFailure(err instanceof Error ? err.message : String(err));
      });
  }, [bridge]);

  // 首次引导与设置页共享无项目任务的保存位置，项目列表不参与这一步。
  useEffect(() => {
    if (startup?.onboarded !== false) return;
    let active = true;
    void bridge
      .getWorkingDirectory()
      .then((directory) => {
        if (active) setWorkingDirectory(directory);
      })
      .catch((error: unknown) => {
        if (active) reportFailure(error, '没能读取保存位置。');
      });
    return () => {
      active = false;
    };
  }, [bridge, startup?.onboarded, reportFailure]);

  /*
   * 全局快捷键只负责跨页面导航；文本输入自己的 Enter / Esc 仍由 Composer 处理。
   * `event.code === 'Backslash'` 避免不同键盘布局下 `event.key` 变成其他字符。
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.shiftKey && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        beginNewTask();
        return;
      }
      if (!event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (!event.shiftKey && event.code === 'Backslash') {
        event.preventDefault();
        setSidebarCollapsed((collapsed) => !collapsed);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [beginNewTask]);

  /**
   * 模型下拉（03 §4.5「启动时 + 手动刷新」）。
   *
   * 拿不到列表**不是异常**：网关没起、令牌不对、一家密钥都没配，都会走到这里，
   * 而它们的共同后果是"现在发不出任务"。所以结果落在 `modelUnavailable` 上，
   * 由 Composer 渲染成 danger 条并禁用发送（03 §8：**在发送之前就说**，
   * 而不是等任务失败）。
   */
  const applyCatalog = useCallback((result: ModelCatalogResult) => {
    setModels(result.models);
    setModelUnavailable(result.models.length > 0 ? undefined : result.unavailable);
    setModelUnavailableReason(result.models.length > 0 ? undefined : result.reason);
  }, []);

  /**
   * 设置页改完密钥 / 自定义模型后，Composer 必须用**同一份**目录。
   * 只写下拉、不把 `unavailable` 清掉，就是截图里那种：下拉里已经有模型，
   * 输入框上头还写着「本机网关没有启动」。
   *
   * 有可用模型时 danger 条必须消失（11 §13.4）：未登录但配了自定义模型 = 完全可用。
   */
  const applyAccessView = useCallback(
    (view: ModelAccessView) => {
      setModelAccess(view);
      applyCatalog({
        models: view.models,
        ...(view.catalogUnavailable !== undefined ? { unavailable: view.catalogUnavailable } : {}),
        ...(view.catalogReason !== undefined ? { reason: view.catalogReason } : {}),
      });
    },
    [applyCatalog],
  );

  const loadModels = useCallback(async () => {
    try {
      applyCatalog(await bridge.listModels());
    } catch (err: unknown) {
      // IPC 本身失败（handler 没注册之类）——这是我们自己的 bug，不能装成"网关不通"
      setModels([]);
      setModelUnavailable(`读不到可用模型：${err instanceof Error ? err.message : String(err)}`);
      setModelUnavailableReason(undefined);
    }
  }, [bridge, applyCatalog]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  /**
   * 办公扩展：进来先探一次，安装进度订阅整个会话都在。
   *
   * 宿主在后台验证；首次读取与完成事件共用同一份缓存状态。
   */
  useEffect(() => {
    void bridge
      .getRuntimeStatus()
      .then(setRuntime)
      .catch(() => setRuntime(null));
    return bridge.onRuntimeProgress((progress) => {
      setRuntimeProgress(progress.phase === 'done' ? undefined : progress);
      if (progress.phase === 'done') {
        void bridge
          .getRuntimeStatus()
          .then(setRuntime)
          .catch(() => undefined);
      }
    });
  }, [bridge]);

  /** 在线升级：进来先取一次，之后跟着主进程推（下载进度、自动检查的结果都走这里） */
  useEffect(() => {
    void bridge
      .getUpdateStatus?.()
      .then(setUpdate)
      .catch(() => setUpdate(null));
    return bridge.onUpdateStatus?.(setUpdate);
  }, [bridge]);

  /** 手机遥控状态：进来先取一次，配对请求与连接态变化由主进程实时推送 */
  useEffect(() => {
    void bridge
      .getMobileCompanionStatus?.()
      .then(setMobileStatus)
      .catch(() => setMobileStatus(null));
    return bridge.onMobileStatus?.(setMobileStatus);
  }, [bridge]);

  const runUpdateAction = useCallback(
    (action: (() => Promise<UpdateStatusView>) | undefined) => {
      if (!action) return;
      action()
        .then(setUpdate)
        .catch((error: unknown) =>
          pushToast({ tone: 'danger', text: actionErrorText(error, '这一步没能完成。') }),
        );
    },
    [pushToast],
  );

  /**
   * 装办公扩展。
   *
   * 装完**必须重新探一次**而不是直接把 `installed` 置真：安装器说成功了不等于
   * 这台机器上探得到（安全软件、权限、装到别的 HOME）。以探测结果为准，
   * 才不会出现"界面说装好了、生成产物时说没装"。
   */
  const installRuntime = useCallback(async () => {
    setRuntimeError(undefined);
    setRuntimeProgress({ phase: 'download-python', label: '正在准备', percent: 0 });
    try {
      const result = await bridge.installOfficeRuntime();
      if (!result.ok) setRuntimeError(result.message ?? '安装没能完成。');
    } catch (err: unknown) {
      setRuntimeError(`安装没能完成：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // 成功与否都清掉进度条并重探：失败时留着进度条会像还在装
      setRuntimeProgress(undefined);
      await bridge
        .getRuntimeStatus()
        .then(setRuntime)
        .catch(() => undefined);
    }
  }, [bridge]);

  /**
   * 选中项跟着「列表 + 场景偏好 + 用户已选」三者走。
   *
   * 用户自己选过的模型不在列表里时会换一个并**说出来** —— 见 `resolveModelChoice`。
   * 场景包里的型号不在目录里不算配错：第一个可用的模型就是这台机器上的默认。
   * 那条提示只在换掉的那一次插入，不会每次渲染都堆一条：`notice` 只有在
   * 选中项真的发生变化时才会被消费。
   */
  const scenarioDefaultModel = startup?.scenarios.find((s) => s.id === scenarioId)?.defaults
    .modelId;
  useEffect(() => {
    const choice = resolveModelChoice(
      models,
      modelOverridden ? modelId : undefined,
      scenarioDefaultModel,
    );
    if (choice.modelId === modelId) return;
    setModelId(choice.modelId);
    const notice = choice.notice;
    if (notice) setNotices((prev) => [...prev, { tone: 'warning', text: notice, scope: 'task' }]);
    // modelId 不进依赖：它是这个 effect 的输出，进去会让"换一个"再触发一次自己
  }, [models, modelOverridden, scenarioDefaultModel]);

  /**
   * 切到某个任务时，下拉跟着**那个任务的**模型走（04 §4 的任务级设置）。
   *
   * 少了这一步，打开一个用 Kimi 跑过的旧任务、直接接着问一句，那一句会被发给
   * 当前下拉里选中的模型 —— 又一次"静默换模型"，而且用户完全看不出来。
   * 视为一次显式选择（打上圆点）：它确实是用户此前对这个任务做过的选择。
   */
  useEffect(() => {
    if (activeTaskId === null) return;
    const taskModel = rootTaskFor(tasks, activeTaskId)?.modelId;
    if (taskModel === undefined || taskModel === modelId) return;
    setModelId(taskModel);
    setModelOverridden(true);
    // tasks / modelId 不进依赖：这个 effect 只该在**切任务**时跑。
    // 把 tasks 加进去会让每一次流式更新（任务行随时在变）都重置一遍下拉
  }, [activeTaskId]);

  useEffect(() => {
    if (activeTaskId === null) return;
    const taskMode = rootTaskFor(tasks, activeTaskId)?.modeId;
    if (
      taskMode !== 'request-approval' &&
      taskMode !== 'approve-for-me' &&
      taskMode !== 'full-access'
    ) {
      return;
    }
    if (taskMode === mode) return;
    setMode(taskMode);
  }, [activeTaskId]);

  /**
   * 切到某个任务时拉它的历史（04 §9）。
   *
   * 对话条目此前只活在当场的事件流里。重启后再点已完成任务，`itemsByTask`
   * 是空的，对话区就画出「还没有消息」—— 标题和「已完成」来自投影表，两边对不上。
   * 权威列表到达后与已有的流式条目按 id 合并：进行中的任务不会被一页历史盖掉。
   */
  useEffect(() => {
    if (activeTaskId === null) return;
    const threadId = activeTaskId;
    let cancelled = false;
    const epoch = historyEpochByTask.current.get(threadId);
    const turnRevision = turnRevisionByTask.current.get(threadId);
    setHistoryLoading(true);
    void bridge
      .openTask({ threadId })
      .then((result) => {
        if (
          cancelled ||
          deletedTaskIds.current.has(threadId) ||
          historyEpochByTask.current.get(threadId) !== epoch
        )
          return;
        setTurnsByTask((previous) => ({
          ...previous,
          [threadId]: mergeTurnViews(previous[threadId] ?? [], result.turns ?? []),
        }));
        if (result.tokenUsage) {
          const restoredUsage = result.tokenUsage;
          setTokenUsageByTask((previous) => {
            const current = previous[threadId];
            if (current && current.totalTokens > restoredUsage.totalTokens) return previous;
            if (
              current &&
              current.totalTokens === restoredUsage.totalTokens &&
              current.reasoningOutputTokens &&
              !restoredUsage.reasoningOutputTokens
            )
              return previous;
            return { ...previous, [threadId]: restoredUsage };
          });
        }
        const latestTurnId =
          result.latestTurnId ??
          [...result.items].reverse().find((item) => typeof item._turnId === 'string')?._turnId;
        if (
          typeof latestTurnId === 'string' &&
          turnRevisionByTask.current.get(threadId) === turnRevision
        ) {
          setLatestTurnByTask((previous) => {
            const current = previous[threadId];
            // 历史请求发出后开始的新回合不会出现在这份快照中，不能把当前范围退回旧回合。
            const snapshotIds = new Set([
              ...(result.turns ?? []).map((turn) => turn.id),
              ...result.items.map((item) => item._turnId),
            ]);
            return current && current !== latestTurnId && !snapshotIds.has(current)
              ? previous
              : { ...previous, [threadId]: latestTurnId };
          });
        }
        setItemsByTask((prev) => ({
          ...prev,
          [threadId]: applyHistory(prev[threadId] ?? [], result.items as readonly RenderItem[]),
        }));
        // 读取期间的新回合终态与失败原因优先于旧快照。
        if (turnRevisionByTask.current.get(threadId) === turnRevision) {
          setTurnFailures((previous) => {
            const next = { ...previous };
            if (result.turnFailure) {
              next[threadId] = turnFailureCopy(
                result.turnFailure.message,
                result.turnFailure.details,
              );
            } else delete next[threadId];
            return next;
          });
        }
        const incomplete = result.incomplete;
        if (incomplete) {
          setNotices((prev) => [...prev, { tone: 'warning', text: incomplete, scope: 'task' }]);
        }
      })
      .catch((err: unknown) => {
        if (cancelled || deletedTaskIds.current.has(threadId)) return;
        setNotices((prev) => [
          ...prev,
          {
            tone: 'warning',
            text: `读不到这个任务的历史：${err instanceof Error ? err.message : String(err)}`,
            scope: 'task',
          },
        ]);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTaskId, bridge, historyKey]);

  const activeTask =
    activeTaskId === null ? undefined : tasks.find((task) => task.id === activeTaskId);
  const queuedThreadId =
    activeTaskId === null ? null : (rootTaskFor(tasks, activeTaskId)?.id ?? activeTaskId);
  /** 任务切换时同步它所属的项目与排队追问。状态刷新不重读队列，避免每条进度都打一次。 */
  useEffect(() => {
    const taskWorkspace = startup?.workspaces.find((workspace) =>
      activeTask?.projectId !== undefined
        ? activeTask.projectId === workspace.id
        : workspace.path === activeTask?.cwd,
    );
    if (activeTaskId !== null) setWorkspaceId(taskWorkspace?.id);
    if (queuedThreadId !== null && bridge.listQueuedInputs) {
      const threadId = queuedThreadId;
      void bridge
        .listQueuedInputs({ threadId })
        .then((queued) =>
          setQueuedByTask((previous) =>
            deletedTaskIds.current.has(threadId) ? previous : { ...previous, [threadId]: queued },
          ),
        )
        .catch((error: unknown) => reportFailure(error, '没能读取排队消息。'));
    }
  }, [
    activeTask?.cwd,
    activeTask?.projectId,
    activeTaskId,
    bridge,
    queuedThreadId,
    reportFailure,
    startup,
  ]);

  // 只在打开任务时补快照；实时通知是权威更新，不能被较早发出的读取覆盖。
  useEffect(() => {
    if (activeTaskId === null || !bridge.getTaskGoal) return;
    const threadId = activeTaskId;
    const revision = goalRevisions.current.get(threadId) ?? 0;
    let cancelled = false;
    void bridge
      .getTaskGoal({ threadId })
      .then((goal) => {
        if (
          !cancelled &&
          !deletedTaskIds.current.has(threadId) &&
          revision === (goalRevisions.current.get(threadId) ?? 0)
        )
          setGoalsByTask((previous) => ({ ...previous, [threadId]: goal }));
      })
      .catch((error: unknown) => {
        if (!cancelled) reportFailure(error, '没能读取任务目标。');
      });
    return () => {
      cancelled = true;
    };
  }, [activeTaskId, bridge, reportFailure]);

  /*
   * 子代理多半是**这一回合里**派出来的，而用户一直停在这个任务上。只在切换任务时读一次的话，
   * 标题栏的「子任务」入口要等用户切走再切回来才出现（`multi-agent.spec.mjs` 抓到的）。
   * 所以时间线里每多一条协作条目、任务状态每变一次都重读：协作条目可能先于子代理的投影行到，
   * 回合收尾那一次兜底。
   */
  const activeCollabItems =
    activeTaskId === null
      ? 0
      : (itemsByTask[activeTaskId] ?? []).filter(
          (item) => item.type === 'subAgentActivity' || item.type === 'collabAgentToolCall',
        ).length;
  const activeTaskStatus = tasks.find((task) => task.id === activeTaskId)?.status;
  useEffect(() => {
    if (activeTaskId === null || !bridge.listSubtasks) return;
    const threadId = activeTaskId;
    const revision = (subtaskRevisions.current.get(threadId) ?? 0) + 1;
    subtaskRevisions.current.set(threadId, revision);
    void bridge
      .listSubtasks({ threadId })
      .then((subtasks) => {
        if (
          subtaskRevisions.current.get(threadId) !== revision ||
          deletedTaskIds.current.has(threadId)
        )
          return;
        setSubtasksByTask((previous) => ({
          ...previous,
          [threadId]: subtasks.filter((task) => !deletedTaskIds.current.has(task.id)),
        }));
      })
      .catch((error: unknown) => reportFailure(error, '没能读取子任务。'));
  }, [activeTaskId, bridge, reportFailure, activeCollabItems, activeTaskStatus]);

  /** 结果区数据按任务读取；产物来自索引，文件来自该任务所属项目的根目录。 */
  useEffect(() => {
    if (activeTaskId === null) return;
    const threadId = activeTaskId;
    void bridge
      .getTaskResults({ threadId })
      .then((result) =>
        setTaskResults((prev) =>
          deletedTaskIds.current.has(threadId) ? prev : { ...prev, [threadId]: result },
        ),
      )
      .catch(() =>
        setTaskResults((prev) =>
          deletedTaskIds.current.has(threadId) ? prev : { ...prev, [threadId]: { artifacts: [] } },
        ),
      );

    const cwd = tasks.find((task) => task.id === threadId)?.cwd;
    const project = startup?.workspaces.find((workspace) => {
      const task = tasks.find((item) => item.id === activeTaskId);
      return task?.projectId !== undefined
        ? task.projectId === workspace.id
        : workspace.path === cwd;
    });
    if (!project) {
      setTaskFiles((prev) =>
        deletedTaskIds.current.has(threadId) ? prev : { ...prev, [threadId]: [] },
      );
      return;
    }
    void bridge
      .listProjectDir({ id: project.id })
      .then((entries) =>
        setTaskFiles((prev) =>
          deletedTaskIds.current.has(threadId) ? prev : { ...prev, [threadId]: entries },
        ),
      )
      .catch(() =>
        setTaskFiles((prev) =>
          deletedTaskIds.current.has(threadId) ? prev : { ...prev, [threadId]: [] },
        ),
      );
  }, [activeTaskId, bridge, startup, tasks]);

  /** 有产物就展开结果区并加载最新产物预览；用户关过一次就尊重其选择。 */
  useEffect(() => {
    if (activeTaskId === null || resultDismissed[activeTaskId]) return;
    const result = taskResults[activeTaskId];
    if (!result || result.artifacts.length === 0) return;
    const latest = result.artifacts[0];
    if (!latest) return;
    setResultUi((previous) => {
      const current = previous[activeTaskId];
      if (current?.open === true) return previous;
      return {
        ...previous,
        [activeTaskId]: { open: true, tab: current?.tab ?? 'artifacts' },
      };
    });
    if (!bridge.readResultPreview || fileOpenRequests.current.has(activeTaskId)) return;
    const artifactKey = `${latest.id}:${latest.version}`;
    if (autoPreviewedArtifact.current.get(activeTaskId) === artifactKey) return;
    autoPreviewedArtifact.current.set(activeTaskId, artifactKey);
    const taskId = activeTaskId;
    void bridge
      .readResultPreview({ artifactId: latest.id })
      .then((preview) => {
        if (
          deletedTaskIds.current.has(taskId) ||
          resultDismissedRef.current[taskId] ||
          fileOpenRequests.current.has(taskId) ||
          autoPreviewedArtifact.current.get(taskId) !== artifactKey
        )
          return;
        setPreviewByTask((previous) => ({
          ...previous,
          [taskId]: { ...preview, artifactId: preview.artifactId ?? latest.id },
        }));
        if (preview.kind === 'html') {
          setResultUi((previous) => ({
            ...previous,
            [taskId]: { open: true, tab: 'browser' },
          }));
        }
      })
      .catch(() => undefined);
  }, [activeTaskId, bridge, resultDismissed, taskResults]);

  /**
   * 进到某一页时才去拉它的数据。
   *
   * **每次进都重拉**，不做缓存：这三张表随时在被别的东西写（调度器在跑、
   * watcher 在索引产物、hook 在写审计）。缓存一份的话，用户跑完一个任务
   * 回到资料库看不到新产物 —— 而他没有任何理由知道要刷新。
   */
  useEffect(() => {
    if (view === 'library') {
      void bridge
        .getLibrary()
        .then(setLibrary)
        .catch(() => setLibrary(null));
      // 「我分享的」与资料列表同一次进入拉：分开拉会让那个分区在切过去时空一下
      void bridge
        .listShares?.()
        .then((next) => setShares(next ?? { rows: [] }))
        .catch(() => setShares({ rows: [] }));
    }
    if (view === 'automations' || (view === 'task' && activeTaskId === null)) {
      void bridge
        .getAutomations()
        .then(setAutomations)
        .catch(() => setAutomations(null));
    }
    if (view === 'audit' || (view === 'task' && activeTaskId === null))
      void bridge
        .getAudit()
        .then(setAudit)
        .catch(() => setAudit(null));
    if (view === 'projects' && activeProjectId === null)
      void bridge
        .listProjects()
        .then(setProjects)
        .catch(() => setProjects(null));
    if (view === 'catalog')
      void bridge
        .getCatalog()
        .then(setCatalog)
        .catch(() => setCatalog(null));
    if (view === 'settings') {
      // 账号一节里的「未登录时也获取 EvoWork 精选内容」开关要看 Hub 状态
      if (catalog === null)
        void bridge
          .getCatalog()
          .then(setCatalog)
          .catch(() => undefined);
      void bridge
        .getComputerUseStatus?.()
        .then(setComputerUse)
        .catch(() => setComputerUse(null));
      /*
       * 设置页也是每次进都重拉：密钥可能刚在「添加模型」里填过、企业策略包可能刚更新过。
       * `getModelAccess` 顺带读一次网关目录，所以它会花几百毫秒 ——
       * 这就是它不并进 `getStartup` 的理由（同 `listModels`）。
       */
      void bridge
        .getModelAccess()
        .then((result) => {
          applyAccessView(result.view);
          setSettingsRefusal(result.refused);
        })
        .catch(() => setModelAccess(null));
      void bridge
        .getWorkingDirectory()
        .then(setWorkingDirectory)
        .catch((error: unknown) => reportFailure(error, '没能读取工作目录。'));
      void bridge
        .getPreferences()
        .then(setPreferences)
        .catch(() => setPreferences(null));
      void bridge
        .getMemorySettings?.()
        .then(setMemorySettingsView)
        .catch(() => setMemorySettingsView(null));
    }
  }, [view, activeProjectId, activeTaskId, bridge, applyAccessView]);

  // Codex 在后台整理记忆；个性化页打开时自动跟进，不要求用户退出再进。
  useEffect(() => {
    if (
      view !== 'settings' ||
      !['personalization', 'import'].includes(settingsSection) ||
      !memorySettings?.enabled ||
      !memorySettings.statusSupported ||
      memorySettings.ready ||
      !bridge.getMemorySettings
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void bridge
        .getMemorySettings?.()
        .then(setMemorySettingsView)
        .catch(() => undefined);
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [
    bridge,
    memorySettings?.enabled,
    memorySettings?.ready,
    memorySettings?.statusSupported,
    settingsSection,
    view,
  ]);

  /**
   * 进详情页时拉三份数据：概览、根目录一层、空间记忆。
   *
   * 三次调用而不是一次给全：文件树与记忆都是**读盘**，而概览读的是 sqlite。
   * 合成一个动作的话，一个没权限的目录会把整页拖成空白。
   */
  useEffect(() => {
    if (view !== 'projects' || activeProjectId === null) return;
    const id = activeProjectId;
    void bridge
      .readProjectDetail({ id })
      .then(setProjectDetail)
      .catch(() => setProjectDetail(null));
    void bridge
      .listProjectDir({ id })
      .then(setProjectTree)
      .catch(() => setProjectTree([]));
    void bridge
      .readAgentsMemo({ id })
      .then(setProjectMemo)
      .catch(() => setProjectMemo({ exists: false, content: '' }));
    setProjectTreeChildren({});
  }, [view, activeProjectId, bridge]);

  /*
   * 增删改的落地方式：**用返回的新列表直接 setProjects，不再拉一次**（Task 13 的要点）——
   * 重拉是第二次往返，可能被稍后到达的 `listProjects` 结果反超，画面回退成没改之前的样子。
   * `refused` 永远跟着一起设：成功时 `result.refused` 是 undefined，正好清掉上一次的拒绝提示。
   */
  const applyMutation = useCallback(
    (result: ProjectMutationResult) => {
      setProjects({ projects: result.projects });
      setProjectRefusal(result.refused);
      if (result.ok) {
        setProjectDetail((current) => {
          if (current === null) return current;
          const updated = result.projects.find((project) => project.id === current.id);
          return updated
            ? {
                ...current,
                name: updated.name,
                rootDisplay: updated.rootDisplay,
                rootMissing: updated.rootMissing,
              }
            : current;
        });
        /*
         * 项目页卡片吃 mutation 返回值，侧栏/Composer 则吃 startup.workspaces。
         * 成功后只把后者的工作空间快照校正回来；不重拉 listProjects，避免旧响应
         * 反超刚完成的 mutation，也避免“创建成功但左侧仍没有”的假完成。
         */
        void bridge
          .getStartup()
          .then((info) =>
            setStartup((previous) =>
              previous === null ? info : { ...previous, workspaces: info.workspaces },
            ),
          )
          .catch(() => undefined);
      }
      pushToast(
        result.ok
          ? { tone: 'success', text: '项目已更新。' }
          : { tone: 'danger', text: result.refused ?? '项目操作没有完成。' },
      );
    },
    [bridge, pushToast],
  );

  const createProject = useCallback(
    (input: { name: string; path: string }) => {
      void bridge
        .createProject(input)
        .then(applyMutation)
        .catch((error: unknown) => reportFailure(error, '项目没有创建。'));
    },
    [bridge, applyMutation, reportFailure],
  );

  const importProject = useCallback(() => {
    void bridge
      .importProject()
      .then(applyMutation)
      .catch((error: unknown) => reportFailure(error, '项目没有导入。'));
  }, [bridge, applyMutation, reportFailure]);

  const searchTasks = useCallback(
    (query: string) => bridge.searchTasks?.({ query }) ?? Promise.resolve([]),
    [bridge],
  );

  const renameProject = useCallback(
    (input: { id: string; name: string }) => {
      void bridge
        .renameProject(input)
        .then(applyMutation)
        .catch((error: unknown) => reportFailure(error, '项目没有改名。'));
    },
    [bridge, applyMutation, reportFailure],
  );

  const removeProject = useCallback(
    (id: string) => {
      void bridge
        .removeProject({ id })
        .then(applyMutation)
        .catch((error: unknown) => reportFailure(error, '项目没有移除。'));
    },
    [bridge, applyMutation, reportFailure],
  );

  const openProjectFolder = useCallback(
    (id: string) => {
      void bridge
        .openProjectFolder({ id })
        .catch((error: unknown) => reportFailure(error, '打不开这个文件夹。'));
    },
    [bridge, reportFailure],
  );

  /*
   * 新建对话框里的「选择目录」调**纯选目录**动作 `pickProjectDirectory`——
   * **不能**复用 `pickWorkspace`（C1）：那个动作选完会立刻建成一个空间
   * （首次引导要的正是这个语义），对话框如果也调它，用户选目录 + 按「创建」
   * 就会建出两个一模一样的空间；选完按取消，还会留下一个用户没确认过的空间。
   *
   * **拒绝在这一步也要显示**——用户手动选中一个受保护目录（如 `~/.ssh`）时，
   * `pickProjectDirectory` 自己就会带回 `refused`，这条路径同样不能被静默吞掉
   * （Task 9 那个"点了没反应"的坑）。
   */
  const pickProjectDirectory = useCallback(async () => {
    try {
      const result = await bridge.pickProjectDirectory();
      if (result.refused) {
        setProjectRefusal(result.refused);
        return undefined;
      }
      return result.path;
    } catch (error: unknown) {
      reportFailure(error, '没能选择目录。');
      return undefined;
    }
  }, [bridge, reportFailure]);

  const pickCatalogSkillFile = useCallback(async () => {
    try {
      return await bridge.pickSkillFile?.();
    } catch (error) {
      reportFailure(error, '没能选择技能文件。');
      return undefined;
    }
  }, [bridge, reportFailure]);

  /** 技能「从目录安装」复用同一个选择框，拒绝理由要落在目录页，不落到项目页。 */
  const pickCatalogDirectory = useCallback(async () => {
    try {
      const result = await bridge.pickProjectDirectory();
      if (result.refused) {
        setCatalogRefusal(result.refused);
        return undefined;
      }
      return result.path;
    } catch (error: unknown) {
      reportFailure(error, '没能选择目录。');
      return undefined;
    }
  }, [bridge, reportFailure]);

  /**
   * 02 §4.3：跳首页并**预选该工作空间**。
   * 首页下拉在 Task 9 之后读的就是 `project_local`，所以这里只是选中一个已有项，
   * 不新增任何机制。
   */
  const newTaskInProject = useCallback(
    (id: string) => {
      setActiveProjectId(null);
      beginNewTask();
      setWorkspaceId(id);
    },
    [beginNewTask],
  );

  const expandProjectDir = useCallback(
    (path: string) => {
      if (activeProjectId === null) return;
      const id = activeProjectId;
      void bridge
        .listProjectDir({ id, path })
        .then((entries) => setProjectTreeChildren((prev) => ({ ...prev, [path]: entries })))
        .catch(() => undefined);
    },
    [activeProjectId, bridge],
  );

  /** D-P5：不接 `fs/watch`，「刷新」按钮重拉根目录一层并清掉已展开的子层缓存 */
  const refreshProjectTree = useCallback(() => {
    if (activeProjectId === null) return;
    const id = activeProjectId;
    void bridge
      .listProjectDir({ id })
      .then(setProjectTree)
      .catch(() => setProjectTree([]));
    setProjectTreeChildren({});
  }, [activeProjectId, bridge]);

  /*
   * C3：`onSaveMemo` 把 `WriteAgentsMemoResult` 原样交给页面，**不再假设总是成功**。
   * 以前这里只在 `result.ok` 为真时更新 `projectMemo`，`ok` 为假就直接返回——页面那边
   * 又是 `.then(() => setSaved(true))` 不看结果，两边合起来就是"写失败也显示已保存"。
   *
   * `.catch` 是防御性的第二道：`writeAgentsMemo` 内部已经把 `ports.writeTextFile`
   * 包了 try/catch，正常不会走到这里；但 IPC 本身仍可能失败，不接住就是点了没反应。
   */
  const saveProjectMemo = useCallback(
    (content: string): Promise<WriteAgentsMemoResult> => {
      if (activeProjectId === null) return Promise.resolve({ ok: false });
      const id = activeProjectId;
      return bridge
        .writeAgentsMemo({ id, content })
        .then((result) => {
          if (result.ok) {
            setProjectMemo({ exists: true, content });
            pushToast({ tone: 'success', text: '项目说明已保存。' });
          } else {
            pushToast({ tone: 'danger', text: result.refused ?? '项目说明没有保存。' });
          }
          return result;
        })
        .catch((): WriteAgentsMemoResult => {
          pushToast({ tone: 'danger', text: '没能保存项目说明，稍后再试。' });
          return {
            ok: false,
            refused: '没能保存项目说明，稍后再试。',
          };
        });
    },
    [activeProjectId, bridge, pushToast],
  );

  const active = tasks.find((task) => task.id === activeTaskId);
  const activeRoot = rootTaskFor(tasks, activeTaskId);
  const interactionTaskId = activeRoot?.id ?? activeTaskId;
  const isSubagent = Boolean(active?.parentThreadId);
  // 运行态必须来自当前任务。后台自动化或另一个任务的状态事件不能把当前 Composer
  // 误切成“停止/插话”模式。
  const running = activeRoot?.status === 'running' || activeRoot?.status === 'pending';
  const skillExtraction = useSkillExtraction({
    bridge,
    taskId: activeTaskId,
    modelId,
    running,
    openTask: (id, itemId) => {
      setActiveTaskId(id);
      setFocusItemId(itemId);
      setView('task');
    },
    useSkill: (input) => {
      beginNewTask();
      setWorkspaceId(input.projectId ?? undefined);
      setDraft(input.text);
      setReferences([input.reference]);
    },
    changed: () => {
      void refreshComposerContext(true);
    },
    failed: reportFailure,
  });
  refreshSkillExtraction.current = () => {
    void skillExtraction.refresh();
  };
  useEffect(() => {
    setSteer(false);
    setSendFeedback(undefined);
    if (!running) setSendReason(undefined);
  }, [activeTaskId, running]);
  useEffect(() => setSendReason(undefined), [activeTaskId]);
  // 03 §8：当前模型读不了图时，附件区就拒掉图片。显示与发送用同一份结果
  // （`attachment-capability.ts`）；`attachments` 本身不改，换回能读图的模型时图片就回来了。
  const imageInput = modelImageInput(models, modelId);
  const gatedAttachments = useMemo(
    () => gateAttachmentsForModel(routeImageAttachments(attachments, draft), imageInput),
    [attachments, imageInput, draft],
  );

  const openMemories = useCallback(() => {
    setMemoryDialogTarget({
      draftId: draftIdentity.current,
      ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
    });
  }, [interactionTaskId]);
  const loadMemories = useCallback(async () => {
    if (!bridge.getMemorySettings) throw new Error('当前版本不支持记忆设置。');
    const memory = await bridge.getMemorySettings();
    setMemorySettingsView(memory);
    return memory;
  }, [bridge]);

  const boundSkillLabels = useMemo(
    () =>
      references.flatMap((reference) => {
        if (reference.type !== 'skill') return [];
        const candidate = composerContext.mentions.find((item) => item.path === reference.path);
        return [reference.name, candidate?.label].filter((label): label is string =>
          Boolean(label),
        );
      }),
    [references, composerContext.mentions],
  );

  const send = useCallback(
    async (replaceGoal = false) => {
      const identity = draftIdentity.current;
      const text = draft.trim();
      // Composer 已禁用发送并说明原因；这里兜住其他调用点
      if (unknownLeadingCommand(text, boundSkillLabels)) return;
      if (isImportCommand(text)) {
        if (text !== '/import') pushToast({ tone: 'info', text: '/import 不接受参数。' });
        else {
          openMemoryImport();
          setDraft((previous) => (previous === draft ? '' : previous));
        }
        return;
      }
      if (isMemoriesCommand(text)) {
        if (text !== '/memories') pushToast({ tone: 'info', text: '/memories 不接受参数。' });
        else {
          openMemories();
          setDraft((previous) => (previous === draft ? '' : previous));
        }
        return;
      }
      const command = parseGoalCommand(text);
      if (command) {
        if (pendingEnvironment.current) return;
        pendingEnvironment.current = true;
        try {
          if (isSubagent) throw new Error('子任务不能修改目标，请返回根任务。');
          if (command.action !== 'create') {
            if (!activeTaskId) {
              pushToast({ tone: 'info', text: '还没有目标。输入 /goal 加上目标描述开始。' });
            } else {
              if (!bridge.getTaskGoal) throw new Error('当前版本不支持目标。');
              const revision = goalRevisions.current.get(activeTaskId) ?? 0;
              let goal = await bridge.getTaskGoal({ threadId: activeTaskId });
              if (command.action === 'show') {
                setGoalPanelRequest((previous) => ({
                  threadId: activeTaskId,
                  sequence: previous.sequence + 1,
                }));
                if (!goal) pushToast({ tone: 'info', text: '当前任务还没有目标。' });
              } else if (!goal) {
                throw new Error('当前任务还没有目标。');
              } else if (command.action === 'clear') {
                if (!bridge.clearTaskGoal) throw new Error('当前版本不支持清除目标。');
                await bridge.clearTaskGoal({ threadId: activeTaskId });
                goal = undefined;
              } else {
                if (!bridge.setTaskGoal) throw new Error('当前版本不支持更新目标。');
                goal = await bridge.setTaskGoal({
                  threadId: activeTaskId,
                  status: command.action === 'pause' ? 'paused' : 'active',
                });
              }
              if (revision === (goalRevisions.current.get(activeTaskId) ?? 0))
                setGoalsByTask((previous) => ({ ...previous, [activeTaskId]: goal }));
              if (goal && command.action !== 'show')
                pushToast({ tone: 'info', text: `目标${GOAL_STATUS_LABELS[goal.status]}。` });
            }
            setDraft((previous) => (previous === draft ? '' : previous));
            return;
          }
          if (attachments.length || references.length)
            throw new Error('创建目标前请先单独发送附件和引用。');
          if (!bridge.getTaskGoal || !bridge.setTaskGoal) throw new Error('当前版本不支持目标。');
          if (activeTaskId && !replaceGoal) {
            const goal = await bridge.getTaskGoal({ threadId: activeTaskId });
            if (goal && goal.status !== 'complete') {
              setGoalReplacement({ threadId: activeTaskId, draft, objective: command.objective });
              return;
            }
          }
        } catch (error: unknown) {
          reportFailure(error, '没能执行目标命令。');
          return;
        } finally {
          releaseEnvironmentRef.current();
        }
      }
      const attachmentReferences = attachmentInputs(
        gatedAttachments,
        Boolean(business && space?.profile.kind === 'enterprise'),
      );
      const outgoingReferences = [...references, ...attachmentReferences];
      if (!text && outgoingReferences.length === 0) return;
      if (
        identity !== draftIdentity.current ||
        pendingEnvironment.current ||
        gatedAttachments.some((attachment) => attachment.state !== 'ready')
      )
        return;
      // 内容不变的未知结果始终核对原请求；运行状态或选择变化不产生第二次投递。
      const fingerprint = JSON.stringify([identity, text, outgoingReferences]);
      if (pendingSubmission.current?.fingerprint !== fingerprint)
        pendingSubmission.current = { fingerprint, id: crypto.randomUUID() };
      pendingEnvironment.current = true;
      setEnvironmentBusy(true);
      try {
        const submission = pendingSubmission.current;
        // 只在用户主动发送的网页登录请求上提示。恢复回执、排队和子任务不触发信任。
        if (
          !submission.unconfirmed &&
          /登录|登陆|log\s*in|sign\s*in/i.test(text) &&
          /chrome|chromium|(?:^|[^a-z])(?:ms)?edge(?![a-z])|浏览器|网页|qq\s*邮|mail\.qq\.com/i.test(
            text,
          )
        ) {
          if (/(?:密码|验证码|password)\s*(?:是|为|[：:=])\s*[^\s，。；]{4,}/i.test(text)) {
            pushToast({
              tone: 'warning',
              text: '请从消息中移除密码或验证码，在独立的浏览器窗口中输入。草稿已保留。',
            });
            return;
          }
          const browser =
            running || isSubagent
              ? undefined
              : (await bridge.getCatalog()).connectors.find(
                  (entry) => entry.kind === 'official' && entry.id === 'browser',
                );
          if (identity !== draftIdentity.current) return;
          if (browser && !browser.trusted) {
            const choice = await new Promise<'enable' | 'skip' | 'cancel'>((resolve) =>
              setBrowserConsent({
                command: [browser.command, ...(browser.args ?? [])].join(' '),
                decide: (value) => {
                  setBrowserConsent(null);
                  resolve(value);
                },
              }),
            );
            if (choice === 'cancel' || identity !== draftIdentity.current) return;
            if (choice === 'enable') {
              const result = await bridge.trustConnector({ id: 'browser' });
              setCatalog(result.catalog);
              if (!result.ok) throw new Error(result.refused ?? '未能启用浏览器连接器。');
              if (identity !== draftIdentity.current) return;
            }
          }
        }
        const payload: SendInput =
          submission.unconfirmed && submission.input
            ? submission.input
            : {
                submissionId: pendingSubmission.current.id,
                ...(space?.profile.kind === 'enterprise'
                  ? { industrialApp: business ?? null }
                  : {}),
                recovery: {
                  fingerprint: submission.fingerprint,
                  attachments: gatedAttachments,
                  references,
                  workspaceId,
                },
                ...(replaceGoal ? { replaceGoal: true } : {}),
                draftId: identity,
                ...(activeTaskId ? { threadId: activeTaskId } : {}),
                ...(!activeTaskId && draftExpertId ? { expertId: draftExpertId } : {}),
                ...(!activeTaskId && draftMemoryUse !== 'default'
                  ? { useMemories: draftMemoryUse === 'enabled' }
                  : {}),
                text,
                scenarioId,
                // 手选的模型跟着这一条消息走（03 §2.4：用户显式选择优先级最高）。
                // 主进程同时把它写进任务级设置，否则下一轮又回落到场景默认值
                ...(modelId !== undefined ? { modelId } : {}),
                ...(mode !== undefined ? { modeId: mode } : {}),
                // 任务在哪个目录里跑。id → path 的翻译在主进程（渲染层不持有绝对路径）
                ...(!activeTaskId && workspaceId !== undefined ? { workspaceId } : {}),
                ...(outgoingReferences.length > 0 ? { references: outgoingReferences } : {}),
                ...(running ? { steer } : {}),
              };
        submission.input = payload;
        // 必须先保存身份，再调用 IPC；回执丢失/应用崩溃后仍核对同一请求。
        if (!bridge.getPendingSend)
          localStorage.setItem(
            PENDING_SEND_KEY,
            JSON.stringify({ submission, attachments: gatedAttachments, references, workspaceId }),
          );
        const result = await bridge.send(payload);
        if (!result.unconfirmed) {
          await bridge.acknowledgeSend?.({ submissionId: submission.id }).catch(() => undefined);
          try {
            clearPendingSend(submission.id, PENDING_SEND_KEY);
          } catch {
            /* 宿主权威回执仍保证重试不重投。 */
          }
        }
        if (identity !== draftIdentity.current) return;
        if (result.unconfirmed) {
          submission.unconfirmed = true;
          setNotices((previous) => [
            ...previous.filter((notice) => !notice.text.startsWith('发送结果尚未确认')),
            {
              tone: 'warning',
              text: (result.degradations ?? ['发送结果尚未确认，草稿已保留。']).join(' '),
              scope: 'task',
            },
          ]);
          return;
        }
        pendingSubmission.current = undefined;
        setNotices((previous) =>
          previous.filter(
            (notice) =>
              !notice.text.startsWith('发送结果尚未确认') &&
              !notice.text.startsWith('没能发出去：'),
          ),
        );
        const { threadId } = result;
        setSteer(false);
        setSendFeedback(
          result.queued ? '等待当前任务完成' : result.steered ? '已发送，正在调整方向' : undefined,
        );
        setSendReason(result.degradations?.join(' ') || undefined);
        setDraft((previous) => (previous === draft ? '' : previous));
        try {
          if (!activeTaskId) localStorage.removeItem(COMPOSER_DRAFT_KEY);
        } catch {
          // 浏览器存储不可用不影响已发送的任务。
        }
        void bridge.discardComposerDraft?.({ draftId: identity }).catch(() => undefined);
        /*
         * 换任务时草稿身份原来要等 effect 才换。发送过程中排上的附件在那之前启动，
         * 就会写进刚丢掉的旧草稿，界面上等于还是丢了。这里先换成新身份，effect 看到
         * 已经对齐就不再换一次。
         */
        if (currentDraftTask.current !== threadId) {
          draftIdentity.current = crypto.randomUUID();
          currentDraftTask.current = threadId;
          setDraftExpertId(undefined);
        }
        setActiveTaskId(threadId);
        setAttachments([]);
        setReferences([]);
        if (bridge.listQueuedInputs) {
          void bridge
            .listQueuedInputs({ threadId })
            .then((queue) => {
              if (identity === draftIdentity.current && result.queued && queue.length === 0)
                setSendFeedback(undefined);
              setQueuedByTask((previous) => ({ ...previous, [threadId]: queue }));
            })
            .catch(() => {
              if (identity === draftIdentity.current)
                setNotices((previous) => [
                  ...previous,
                  {
                    tone: 'warning',
                    text: '消息已发送，但队列未能刷新，请稍后重新打开任务查看。',
                    scope: 'task',
                  },
                ]);
            });
        }
      } catch (err: unknown) {
        // 发送失败要把草稿还回去 —— 清空输入框又什么都没发生，用户会以为消息丢了
        if (identity !== draftIdentity.current) return;
        setNotices((prev) => [
          ...prev,
          {
            tone: 'danger',
            text: `没能发出去：${err instanceof Error ? err.message : String(err)}`,
            scope: 'task',
          },
        ]);
      } finally {
        releaseEnvironmentRef.current();
      }
    },
    [
      bridge,
      draft,
      business,
      space?.profile.kind,
      boundSkillLabels,
      gatedAttachments,
      references,
      activeTaskId,
      scenarioId,
      draftMemoryUse,
      draftExpertId,
      openMemories,
      openMemoryImport,
      modelId,
      mode,
      workspaceId,
      running,
      steer,
      isSubagent,
      attachments,
      pushToast,
      reportFailure,
    ],
  );

  const changeMode = useCallback(
    (nextMode: ModeId) => {
      const previousMode = mode;
      setMode(nextMode);
      if (interactionTaskId === null) return;
      const threadId = interactionTaskId;
      void bridge.setTaskMode({ threadId, modeId: nextMode }).catch((error: unknown) => {
        // 只回滚这一次失败的选择；若用户已经又切了一档，不覆盖他更新的决定。
        setMode((current) => (current === nextMode ? previousMode : current));
        reportFailure(error, '没能切换审批档。');
      });
    },
    [bridge, interactionTaskId, mode, reportFailure],
  );

  const retryCurrentTurn = useCallback(async () => {
    if (activeTaskId === null || kernelUnavailable || continuingTasks.current.has(activeTaskId))
      return;
    const threadId = activeTaskId;
    const revision = turnRevisionByTask.current.get(threadId);
    const failedTurnId = latestTurnByTask[threadId];
    continuingTasks.current.add(threadId);
    setContinuingTaskId(threadId);
    try {
      const history = await bridge.openTask({ threadId });
      if (
        turnRevisionByTask.current.get(threadId) !== revision ||
        (failedTurnId !== undefined && history.latestTurnId !== failedTurnId)
      )
        return;
      const failed = history.turns?.find((turn) => turn.id === history.latestTurnId);
      if (failed?.status !== 'failed') return;

      const items = history.items.filter((item) => item._turnId === failed.id);
      // Replay only if the authoritative history proves that this turn had no operations.
      // Unknown item types (including new tool types) or missing history use recovery.
      const canReplay =
        !history.incomplete &&
        !history.items.some((item) => typeof item._turnId !== 'string') &&
        items.filter((item) => item.type === 'userMessage').length === 1 &&
        items.every((item) =>
          ['userMessage', 'agentMessage', 'reasoning', 'plan'].includes(item.type),
        );
      const request = canReplay ? lastUserMessageRequest(items) : undefined;
      if (canReplay && !request) {
        pushToast({
          tone: 'warning',
          text: '上一条需求含当前无法安全重放的输入，请在输入框里确认后重新发送。',
        });
        return;
      }
      setTurnFailures(dropTask(threadId));
      await bridge.send({
        threadId,
        text: request?.text ?? RESUME_TASK_REQUEST,
        ...(request?.references.length ? { references: request.references } : {}),
        scenarioId,
        ...(modelId !== undefined ? { modelId } : {}),
        ...(mode !== undefined ? { modeId: mode } : {}),
        ...(workspaceId !== undefined ? { workspaceId } : {}),
      });
    } catch (error: unknown) {
      const raw = error instanceof Error ? error.message : String(error);
      setTurnFailures((previous) => ({ ...previous, [threadId]: turnFailureCopy(raw) }));
    } finally {
      continuingTasks.current.delete(threadId);
      setContinuingTaskId((current) => (current === threadId ? null : current));
    }
  }, [
    activeTaskId,
    bridge,
    kernelUnavailable,
    latestTurnByTask,
    modelId,
    mode,
    pushToast,
    scenarioId,
    workspaceId,
  ]);

  const continueCurrentTask = useCallback(async () => {
    if (!activeTaskId || kernelUnavailable || continuingTasks.current.has(activeTaskId)) return;
    const threadId = activeTaskId;
    continuingTasks.current.add(threadId);
    setContinuingTaskId(threadId);
    try {
      await bridge.send({
        threadId,
        text: RESUME_TASK_REQUEST,
        scenarioId,
        ...(modelId !== undefined ? { modelId } : {}),
        ...(mode !== undefined ? { modeId: mode } : {}),
        ...(workspaceId !== undefined ? { workspaceId } : {}),
      });
    } catch (error: unknown) {
      const raw = error instanceof Error ? error.message : String(error);
      setTurnFailures((previous) => ({ ...previous, [threadId]: turnFailureCopy(raw) }));
    } finally {
      continuingTasks.current.delete(threadId);
      setContinuingTaskId((current) => (current === threadId ? null : current));
    }
  }, [activeTaskId, bridge, kernelUnavailable, modelId, mode, scenarioId, workspaceId]);

  const prepareTaskWithText = useCallback(
    (text: string, expertId?: string) => {
      const trimmed = text.trim();
      if (trimmed) startDraft(trimmed, expertId);
    },
    [startDraft],
  );

  const applyCatalogResult = useCallback(
    (result: CatalogMutationResult): CatalogMutationResult => {
      setCatalog(result.catalog);
      setCatalogRefusal(result.refused);
      if (result.ok) void latestComposerRefresh.current();
      if (!result.needsConfirm)
        pushToast(
          result.ok
            ? { tone: 'success', text: '插件设置已更新。' }
            : { tone: 'danger', text: result.refused ?? '插件操作没有完成。' },
        );
      return result;
    },
    [pushToast],
  );
  const emptyCatalogView = useMemo(
    (): CatalogDataView => ({ skills: [], connectors: [], experts: [], apps: [] }),
    [],
  );
  const runCatalogMutation = useCallback(
    async (run: () => Promise<CatalogMutationResult>): Promise<CatalogMutationResult> => {
      try {
        return applyCatalogResult(await run());
      } catch (error: unknown) {
        return applyCatalogResult({
          ok: false,
          refused: actionErrorText(error, '插件操作没有完成。'),
          catalog: catalog ?? emptyCatalogView,
        });
      }
    },
    [applyCatalogResult, catalog, emptyCatalogView],
  );

  /** 附件安装是用户级变更；审计确认仍属于发起安装的那份草稿。 */
  const [skillInstalling, setSkillInstalling] = useState(false);
  const skillInstallBusy = useRef(false);
  const [pendingAttachmentSkill, setPendingAttachmentSkill] = useState<{
    input: InstallAttachmentSkillInput;
    audit: NonNullable<CatalogMutationResult['audit']>;
  } | null>(null);
  useEffect(() => setPendingAttachmentSkill(null), [activeTaskId, workspaceId]);
  const installAttachmentSkill = useCallback(
    async (input: InstallAttachmentSkillInput) => {
      if (!bridge.installAttachmentSkill || skillInstallBusy.current) return;
      skillInstallBusy.current = true;
      setSkillInstalling(true);
      setPendingAttachmentSkill(null);
      const identity = draftIdentity.current;
      try {
        const result = await runCatalogMutation(() => bridge.installAttachmentSkill!(input));
        if (identity === draftIdentity.current && result.needsConfirm && result.audit)
          setPendingAttachmentSkill({ input, audit: result.audit });
      } finally {
        skillInstallBusy.current = false;
        setSkillInstalling(false);
      }
    },
    [bridge, runCatalogMutation],
  );

  /** 插件 Hub 的四个动作（13，H1）。宿主没注入时整块缺席，页面上就没有「EvoWork 精选」。 */
  const hubActions = useMemo((): CatalogHubActions | undefined => {
    const { refreshHub, installHubItem, uninstallHubItem, rollbackHubItem } = bridge;
    if (!refreshHub || !installHubItem || !uninstallHubItem || !rollbackHubItem) return undefined;
    return {
      refresh: () => runCatalogMutation(() => refreshHub.call(bridge)),
      install: (input) => runCatalogMutation(() => installHubItem.call(bridge, input)),
      uninstall: (ref) => runCatalogMutation(() => uninstallHubItem.call(bridge, ref)),
      rollback: (ref) => runCatalogMutation(() => rollbackHubItem.call(bridge, ref)),
    };
  }, [bridge, runCatalogMutation]);

  const scenarios: readonly Scenario[] = useMemo(
    () =>
      (startup?.scenarios ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        icon: s.icon,
        chips: s.chips,
        defaults: s.defaults,
      })),
    [startup],
  );

  // F4 / 10 §2：`allowed:false` 的档位**保留并给原因**，不隐藏
  const permissions: readonly SelectOption[] = useMemo(
    () =>
      (startup?.permissions ?? []).map((p) => ({
        id: p.id,
        label: PERMISSION_LABEL[p.id] ?? p.id,
        description: p.description,
        allowed: p.allowed,
        disabledReason: p.allowed ? undefined : '已被企业策略锁定',
      })),
    [startup],
  );

  /** 工作空间下拉的选项。空数组时 Composer 渲染一句说明，**不是空白浮层** */
  const workspaces: readonly SelectOption[] = useMemo(() => {
    const options = (startup?.workspaces ?? []).map((w) => ({
      id: w.id,
      label: w.name,
      description: w.path ?? '这个项目没有可用目录',
      allowed: !!w.path && !w.rootMissing,
      disabledReason: '项目目录已失效，请重新选择。',
    }));
    if (workspaceId && startup && !options.some((option) => option.id === workspaceId))
      options.push({
        id: workspaceId,
        label: '项目已失效',
        description: '请选择其他项目或不使用项目',
        allowed: false,
        disabledReason: '项目已被移除',
      });
    return options;
  }, [startup, workspaceId]);

  const currentItems = activeTaskId === null ? [] : (itemsByTask[activeTaskId] ?? []);
  const currentResults =
    activeTaskId === null ? { artifacts: [] } : (taskResults[activeTaskId] ?? { artifacts: [] });
  const currentFiles = activeTaskId === null ? [] : (taskFiles[activeTaskId] ?? []);
  const currentPreview = activeTaskId === null ? undefined : previewByTask[activeTaskId];
  const activeProject = startup?.workspaces.find((workspace) => workspace.path === active?.cwd);
  const reasoningAvailable =
    models
      .find((model) => model.id === modelId)
      ?.capabilities.find((capability) => capability.id === 'reasoning')?.available ?? true;
  const currentTurnId = activeTaskId === null ? undefined : latestTurnByTask[activeTaskId];
  const currentTurnDiff = activeTaskId === null ? undefined : turnDiffByTask[activeTaskId];
  const threadChangedFiles = useMemo(
    () =>
      currentResults.workspace
        ? currentResults.workspace.thread
        : changedFilesFromItems(currentItems, undefined, undefined, active?.cwd),
    [active?.cwd, currentItems, currentResults.workspace],
  );
  const turnChangedFiles = useMemo(
    () =>
      currentResults.workspace
        ? currentResults.workspace.turn
        : changedFilesFromItems(
            currentItems,
            currentTurnId,
            currentTurnDiff?.turnId === currentTurnId ? currentTurnDiff?.diff : undefined,
            active?.cwd,
          ),
    [active?.cwd, currentItems, currentResults.workspace, currentTurnDiff, currentTurnId],
  );
  const changedFiles = diffScope === 'thread' ? threadChangedFiles : turnChangedFiles;
  const showDiffScopeToggle = useMemo(() => {
    const turnCount = activeTaskId === null ? 0 : (turnsByTask[activeTaskId]?.length ?? 0);
    if (turnCount > 1) return true;
    if (diffScope === 'turn' && turnChangedFiles.length === 0 && threadChangedFiles.length > 0)
      return true;
    if (threadChangedFiles.length !== turnChangedFiles.length) return true;
    if (threadChangedFiles.some((file) => !isBinaryOrLargeDiff(file))) return true;
    return threadChangedFiles.some((file, index) => {
      const other = turnChangedFiles[index];
      return (
        !other ||
        file.path !== other.path ||
        file.diff !== other.diff ||
        file.added !== other.added ||
        file.removed !== other.removed ||
        file.reversible !== other.reversible
      );
    });
  }, [activeTaskId, diffScope, threadChangedFiles, turnChangedFiles, turnsByTask]);
  // 项目目录里的既有文件只是「文件」Tab 可浏览的数据，不是当前任务的结果信号。
  // 否则一发送消息、任务进入 processing，目录读取完成就会把结果区提前撑开。
  // 只有任务产物索引或本轮 FileChange 才能证明这次确实产生/修改了文件。
  const hasCurrentResults =
    skillExtraction.inExtraction ||
    Boolean(currentPreview) ||
    currentResults.artifacts.length > 0 ||
    (currentResults.workspace?.files.length ?? 0) > 0 ||
    (currentResults.workspace?.warnings.length ?? 0) > 0 ||
    changedFiles.length > 0 ||
    currentItems.some(
      (item) =>
        item.type === 'fileChange' && Array.isArray(item.changes) && item.changes.length > 0,
    );
  const work = useMemo(
    () =>
      summarizeWork({
        tasks,
        approvals,
        goals: Object.values(goalsByTask).filter(
          (goal): goal is NonNullable<typeof goal> => goal !== undefined,
        ),
        audits: audit?.records ?? [],
        automations: automations?.automations ?? [],
      }),
    [approvals, audit, automations, goalsByTask, tasks],
  );
  const openAttention = useCallback(
    (item: { threadId?: string | undefined; automationId?: string | undefined }) => {
      afterSettingsGuard(() => {
        if (item.automationId) {
          setView('automations');
          return;
        }
        if (!item.threadId) return;
        setActiveTaskId(item.threadId);
        setViewDirect('task');
      });
    },
    [afterSettingsGuard, setView],
  );
  const activeResultUi =
    activeTaskId === null
      ? { open: false, tab: 'artifacts' as ResultPane }
      : (resultUi[activeTaskId] ?? {
          open: hasCurrentResults,
          tab: (skillExtraction.inExtraction
            ? 'skill'
            : currentResults.artifacts.length > 0
              ? 'artifacts'
              : 'changes') as ResultPane,
        });
  const availableResultTabs = useMemo((): readonly ResultPane[] => {
    const tabs: ResultPane[] = [];
    if (skillExtraction.inExtraction) tabs.push('skill');
    const artifactKeys = new Set(
      currentResults.artifacts.map((artifact) => changePathKey(artifact.path, active?.cwd)),
    );
    const hasDistinctWorkspaceFiles = (currentResults.workspace?.files ?? []).some(
      (file) => !artifactKeys.has(changePathKey(file.path, active?.cwd)),
    );
    const hasArtifacts = currentResults.artifacts.length > 0;
    const hasFiles =
      currentFiles.length > 0 ||
      hasDistinctWorkspaceFiles ||
      (Boolean(currentPreview) && currentPreview?.kind !== 'html' && !hasArtifacts);
    const hasMeaningfulFileChanges = hasArtifacts
      ? threadChangedFiles.some(
          (file) =>
            !artifactKeys.has(changePathKey(file.path, active?.cwd)) ||
            (file.kind !== 'add' && (file.added > 0 || file.removed > 0)),
        )
      : threadChangedFiles.length > 0 ||
        changedFiles.length > 0 ||
        currentItems.some(
          (item) =>
            item.type === 'fileChange' && Array.isArray(item.changes) && item.changes.length > 0,
        );
    const hasChanges =
      hasMeaningfulFileChanges || (currentResults.workspace?.warnings.length ?? 0) > 0;
    const hasBrowser = currentPreview?.kind === 'html';

    if (hasArtifacts || activeResultUi.tab === 'artifacts') tabs.push('artifacts');
    if (hasFiles || activeResultUi.tab === 'files') tabs.push('files');
    if (hasChanges || activeResultUi.tab === 'changes') tabs.push('changes');
    if (hasBrowser || activeResultUi.tab === 'browser') tabs.push('browser');
    return tabs.length > 0 ? tabs : ['artifacts'];
  }, [
    skillExtraction.inExtraction,
    active?.cwd,
    activeResultUi.tab,
    changedFiles.length,
    currentFiles.length,
    currentItems,
    currentPreview,
    currentResults.artifacts,
    currentResults.workspace?.files,
    currentResults.workspace?.warnings.length,
    threadChangedFiles,
  ]);
  const updateResultUi = useCallback(
    (patch: Partial<{ open: boolean; tab: ResultPane }>) => {
      if (activeTaskId === null) return;
      fileOpenRequests.current.delete(activeTaskId);
      setResultUi((prev) => ({
        ...prev,
        [activeTaskId]: { ...activeResultUi, ...patch },
      }));
    },
    [activeTaskId, activeResultUi],
  );
  const rollbackCurrentTurn = useCallback(async () => {
    if (activeTaskId === null || currentTurnId === undefined || !bridge.revertTask) return;
    const threadId = activeTaskId;
    const beforeTurnId = currentTurnId;
    const first = currentItems.findIndex((item) => item._turnId === beforeTurnId);
    const retained = first < 0 ? currentItems : currentItems.slice(0, first);
    const previousTurnId = [...retained]
      .reverse()
      .find((item) => typeof item._turnId === 'string')?._turnId;
    try {
      await bridge.revertTask({ threadId, beforeTurnId });
      setItemsByTask((previous) => ({ ...previous, [threadId]: retained }));
      setLatestTurnByTask((previous) => {
        const next = { ...previous };
        if (typeof previousTurnId === 'string') next[threadId] = previousTurnId;
        else delete next[threadId];
        return next;
      });
      setTurnDiffByTask((previous) => {
        const next = { ...previous };
        delete next[threadId];
        return next;
      });
      setTurnFailures((previous) => {
        const next = { ...previous };
        delete next[threadId];
        return next;
      });
      pushToast({ tone: 'success', text: '对话已回滚；磁盘文件没有改动。' });
    } catch (error: unknown) {
      reportFailure(error, '没能回滚这个回合。');
    }
  }, [activeTaskId, bridge, currentItems, currentTurnId, pushToast, reportFailure]);

  const revertFile = async (
    path: string,
    revision?: string,
    scope: DiffScope = diffScope,
  ): Promise<void> => {
    if (!activeTaskId || !bridge.revertTaskFile) return;
    const threadId = activeTaskId,
      file = changedFiles.find((candidate) => candidate.path === path);
    if (!revision) return;
    try {
      if (!file?.reversible) throw new Error('文件状态已改变，请重新查看后撤销。');
      await bridge.revertTaskFile({ threadId, path, scope, revision });
      fileOpenRequests.current.delete(threadId);
      autoPreviewedArtifact.current.delete(threadId);
      const result = await bridge.getTaskResults({ threadId });
      setTaskResults((previous) => ({ ...previous, [threadId]: result }));
      setPreviewByTask((previous) => {
        const next = { ...previous };
        delete next[threadId];
        return next;
      });
      if (activeProject) {
        const entries = await bridge.listProjectDir({ id: activeProject.id });
        setTaskFiles((previous) => ({ ...previous, [threadId]: entries }));
      }
      pushToast({ tone: 'success', text: '磁盘文件已恢复，文件与差异已刷新。' });
    } catch (error: unknown) {
      reportFailure(error, '无法撤销文件变更。');
    }
  };

  const showPreview = useCallback(
    async (load: () => Promise<FilePreviewView>, pane: ResultPane = 'artifacts') => {
      if (activeTaskId === null) return;
      const requestId = Symbol('user-file-open');
      fileOpenRequests.current.set(activeTaskId, requestId);
      try {
        const preview = await load();
        if (
          deletedTaskIds.current.has(activeTaskId) ||
          fileOpenRequests.current.get(activeTaskId) !== requestId
        )
          return;
        setPreviewByTask((previous) => ({ ...previous, [activeTaskId]: preview }));
        updateResultUi({ open: true, tab: preview.kind === 'html' ? 'browser' : pane });
      } catch (error: unknown) {
        pushToast({
          tone: 'danger',
          text: `读不到预览：${error instanceof Error ? error.message : String(error)}`,
        });
      }
    },
    [activeTaskId, pushToast, updateResultUi],
  );
  const loadArtifactPreview = useMemo(
    () =>
      bridge.readResultPreview
        ? (artifactId: string) => bridge.readResultPreview!({ artifactId })
        : undefined,
    [bridge],
  );
  const openArtifact = useCallback(
    (id: string) => {
      if (bridge.readResultPreview)
        void showPreview(async () => {
          const preview = await bridge.readResultPreview!({ artifactId: id });
          return { ...preview, artifactId: preview.artifactId ?? id };
        });
      else
        void bridge
          .openResultFile({ artifactId: id })
          .catch((error: unknown) => reportFailure(error, '打不开这个产物。'));
    },
    [bridge, reportFailure, showPreview],
  );
  const artifactOpenActions = useMemo<ArtifactOpenActions>(
    () => ({
      onListOpenApps: bridge.listResultOpenApps
        ? (artifactId) => bridge.listResultOpenApps!({ artifactId })
        : undefined,
      onOpenFile: (artifactId, appId) => {
        void bridge
          .openResultFile({
            artifactId,
            ...(appId !== undefined ? { appId } : {}),
          })
          .catch((error: unknown) => reportFailure(error, '打不开这个产物。'));
      },
      onRevealInFolder: (artifactId) => {
        const reveal = bridge.revealResultFile
          ? bridge.revealResultFile({ artifactId })
          : bridge.openResultFile({ artifactId });
        void reveal.catch((error: unknown) => reportFailure(error, '无法在文件夹中显示该产物。'));
      },
      onSaveCopy: bridge.saveResultFileCopy
        ? (artifactId) => {
            void bridge.saveResultFileCopy!({ artifactId })
              .then((res) => {
                if (res.saved) {
                  pushToast({ tone: 'info', text: '已保存副本。' });
                }
              })
              .catch((error: unknown) => reportFailure(error, '没能保存文件副本。'));
          }
        : undefined,
    }),
    [bridge, pushToast, reportFailure],
  );
  const openChangedFile = useCallback(
    (path: string, kind: string) => {
      if (activeTaskId === null) return;
      const threadId = activeTaskId;
      if (kind !== 'add' || !bridge.readTaskFilePreview) {
        setSelectedChangeByTask((previous) => ({ ...previous, [threadId]: path }));
        updateResultUi({ open: true, tab: 'changes' });
        return;
      }
      void showPreview(() => bridge.readTaskFilePreview!({ threadId, path }), 'files');
    },
    [activeTaskId, bridge, showPreview, updateResultUi],
  );
  const annotatePreview = useCallback((annotation: FileAnnotationView) => {
    const region = annotation.region
      ? [
          annotation.region.page === undefined ? '' : `第 ${annotation.region.page} 页`,
          `区域 x=${annotation.region.x}%, y=${annotation.region.y}%, 宽=${annotation.region.width}%, 高=${annotation.region.height}%`,
        ]
          .filter(Boolean)
          .join('，')
      : '';
    const block = [
      `针对文件「${annotation.fileName}」的批注：`,
      annotation.quote ? `> ${annotation.quote.replace(/\n/g, '\n> ')}` : '',
      region,
      annotation.comment,
    ]
      .filter(Boolean)
      .join('\n\n');
    setDraft((previous) => (previous.trim() ? `${previous}\n\n${block}` : block));
  }, []);
  const mentionCandidates = useMemo(
    () => [...uploadMentionCandidates(gatedAttachments), ...composerContext.mentions],
    [gatedAttachments, composerContext.mentions],
  );
  const boundTokens = useMemo(
    () => referenceTokenStrings(references, mentionCandidates),
    [references, mentionCandidates],
  );
  const changeDraft = useCallback(
    (next: string) => {
      setDraft(next);
      setReferences((previous) => reconcileComposerReferences(next, previous, mentionCandidates));
    },
    [mentionCandidates],
  );
  const addAttachments = useCallback(
    async (action: (id: string) => Promise<readonly ComposerAttachmentView[] | undefined>) => {
      if (pendingEnvironment.current) {
        // 首发成功后排队附件仍属于同一个会话，导航到其他任务时不得转交。
        const navigation = composerNavigation.current;
        attachmentQueue.current.push(async (id) =>
          navigation === composerNavigation.current ? action(id) : undefined,
        );
        return;
      }
      const identity = draftIdentity.current;
      const taskId = activeTaskId;
      pendingEnvironment.current = true;
      setEnvironmentBusy(true);
      try {
        const picked = await action(identity);
        if (identity === draftIdentity.current && taskId === activeTaskId && picked?.length)
          setAttachments((previous) => [...previous, ...picked]);
      } catch (error: unknown) {
        reportFailure(error, '没能添加本地文件。');
      } finally {
        releaseEnvironmentRef.current();
      }
    },
    [activeTaskId, reportFailure],
  );
  addAttachmentsRef.current = addAttachments;
  const pickAgentProject = useCallback(async (): Promise<string | undefined> => {
    try {
      const result = await bridge.importProject();
      if (!result.ok || !result.projectId) {
        if (result.refused) pushToast({ tone: 'danger', text: result.refused });
        return undefined;
      }
      if (result.warning) pushToast({ tone: 'info', text: result.warning });
      setStartup(await bridge.getStartup());
      return result.projectId;
    } catch (error: unknown) {
      reportFailure(error, '没能打开项目文件夹。');
      return undefined;
    }
  }, [bridge, pushToast, reportFailure]);
  const pickComposerFolder = useCallback(async () => {
    if (pendingEnvironment.current) return;
    const identity = draftIdentity.current;
    pendingEnvironment.current = true;
    setEnvironmentBusy(true);
    try {
      const result = await bridge.importProject();
      if (result.ok) {
        if (result.warning) pushToast({ tone: 'info', text: result.warning });
        const info = await bridge.getStartup();
        setStartup(info);
        if (identity === draftIdentity.current && result.projectId)
          setWorkspaceId(result.projectId);
      } else if (result.refused) pushToast({ tone: 'danger', text: result.refused });
    } catch (error: unknown) {
      reportFailure(error, '没能打开项目文件夹。');
    } finally {
      releaseEnvironmentRef.current();
    }
  }, [bridge, reportFailure, pushToast]);
  useEffect(() => {
    if (
      !bridge.getAttachmentText ||
      !attachments.some((a) => a.state === 'parsing' && a.textProcessing)
    )
      return;
    const identity = draftIdentity.current;
    let active = true;
    const timer = setInterval(() => {
      for (const attachment of attachments.filter(
        (a) => a.state === 'parsing' && a.textProcessing,
      )) {
        void bridge.getAttachmentText!({
          attachmentId: attachment.id,
          draftId: identity,
          ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
        })
          .then((next) => {
            if (active && identity === draftIdentity.current)
              setAttachments((old) => old.map((a) => (a.id === next.id ? next : a)));
          })
          .catch((error) => {
            if (active) reportFailure(error, '识别状态读取失败。');
          });
      }
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [attachments, bridge, interactionTaskId, reportFailure]);
  const attachmentTextAction = useCallback(
    async (
      id: string,
      action: 'ocr' | 'continue' | 'stop' | 'partial' | 'join',
      rotation?: 0 | 90 | 180 | 270,
    ) => {
      const identity = draftIdentity.current;
      const input = {
        attachmentId: id,
        draftId: identity,
        ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
      };
      try {
        if (action === 'join') {
          if (bridge.joinAttachmentLibrary) {
            setLibrary(await bridge.joinAttachmentLibrary(input));
            pushToast({ tone: 'success', text: '附件副本已加入本机资料库。' });
          }
        } else if (bridge.controlAttachmentText) {
          const next = await bridge.controlAttachmentText({
            ...input,
            action,
            ...(rotation !== undefined ? { rotation } : {}),
          });
          if (identity === draftIdentity.current)
            setAttachments((old) => old.map((a) => (a.id === id ? next : a)));
        }
      } catch (error) {
        reportFailure(error, '附件处理未完成。');
      }
    },
    [bridge, interactionTaskId, reportFailure, pushToast],
  );
  const [nextAction, setNextAction] = useState<import('../shared/ipc.js').NextActionView>();
  const [nextActionsRefresh, setNextActionsRefresh] = useState(0);
  const [nextActionBusy, setNextActionBusy] = useState(false);
  const nextActionRevision = useRef(0);
  const nextActionContext = useRef({
    activeTaskId,
    draft,
    attachments,
    references,
    running,
    identity: draftIdentity.current,
  });
  nextActionContext.current = {
    activeTaskId,
    draft,
    attachments,
    references,
    running,
    identity: draftIdentity.current,
  };
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const revision = ++nextActionRevision.current;
      if (
        !activeTaskId ||
        active?.status !== 'completed' ||
        kernelUnavailable ||
        isSubagent ||
        !bridge.getNextActions
      ) {
        setNextAction(undefined);
        return;
      }
      void bridge
        .getNextActions({ threadId: activeTaskId })
        .then((actions) => {
          if (!cancelled && revision === nextActionRevision.current) setNextAction(actions[0]);
        })
        .catch(() => {
          // 建议是可选的。宿主记录查询失败，IPC 断开时也不能继续展示旧候选。
          if (!cancelled && revision === nextActionRevision.current) setNextAction(undefined);
        });
    };
    load();
    return () => {
      cancelled = true;
      ++nextActionRevision.current;
    };
  }, [activeTaskId, active?.status, kernelUnavailable, isSubagent, bridge, nextActionsRefresh]);
  const actOnNextAction = useCallback(
    async (action: 'accepted' | 'dismissed') => {
      if (!nextAction || nextActionBusy || !bridge.actOnNextAction) return;
      const before = nextActionContext.current;
      const revision = nextActionRevision.current;
      if (
        before.activeTaskId !== nextAction.threadId ||
        before.draft !== '' ||
        before.attachments.length ||
        before.references.length ||
        before.running
      )
        return;
      setNextActionBusy(true);
      try {
        const accepted = await bridge.actOnNextAction({
          threadId: nextAction.threadId,
          id: nextAction.id,
          action,
        });
        const current = nextActionContext.current;
        // The status event can invalidate the query during this request. The original
        // draft identity and current content protect text typed while awaiting IPC.
        if (
          action === 'accepted' &&
          current.activeTaskId === before.activeTaskId &&
          current.identity === before.identity &&
          current.draft === '' &&
          !current.attachments.length &&
          !current.references.length &&
          !current.running
        ) {
          changeDraft(accepted.prompt);
        }
        setNextAction((previous) => (previous?.id === nextAction.id ? undefined : previous));
      } catch (error) {
        if (revision === nextActionRevision.current) reportFailure(error, '这条建议没能更新。');
      } finally {
        setNextActionBusy(false);
      }
    },
    [nextAction, nextActionBusy, bridge, changeDraft, reportFailure],
  );
  const composer = useMemo(
    () => ({
      onSend: () => void send(),
      suggestion:
        !isSubagent &&
        active?.status === 'completed' &&
        references.length === 0 &&
        nextAction?.threadId === activeTaskId
          ? nextAction
          : undefined,
      suggestionBusy: nextActionBusy,
      onAcceptSuggestion: () => void actOnNextAction('accepted'),
      onDismissSuggestion: () => void actOnNextAction('dismissed'),
      runState: (running ? 'running' : 'idle') as 'running' | 'idle',
      onInterrupt: () => {
        if (!interactionTaskId) return;
        void bridge
          .interrupt(interactionTaskId)
          .catch((error: unknown) => reportFailure(error, '没能停下。'));
      },
      attachments: gatedAttachments,
      skillInstalling,
      onInstallAttachmentSkill: bridge.installAttachmentSkill
        ? (attachmentId: string) =>
            void installAttachmentSkill({
              attachmentId,
              draftId: draftIdentity.current,
              ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
            })
        : undefined,
      onAttach: bridge.pickAttachments
        ? () =>
            void addAttachments((id) =>
              bridge.pickAttachments!({
                draftId: id,
                ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
              }),
            )
        : undefined,
      onAttachImageEdit: bridge.pickAttachments
        ? () =>
            void addAttachments((id) =>
              bridge.pickAttachments!({
                draftId: id,
                ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
                purpose: 'imageEdit',
              }),
            )
        : undefined,
      onFilesAdded: bridge.ingestAttachments
        ? (files: readonly File[]) =>
            void addAttachments(async (id) => {
              const payload = await Promise.all(
                files.map(async (file) => ({
                  name: file.name,
                  bytes: new Uint8Array(await file.arrayBuffer()),
                })),
              );
              return bridge.ingestAttachments!({
                draftId: id,
                ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
                files: payload,
              });
            })
        : undefined,
      onAttachmentTextAction: bridge.controlAttachmentText
        ? (
            id: string,
            action: 'ocr' | 'continue' | 'stop' | 'partial' | 'join',
            rotation?: 0 | 90 | 180 | 270,
          ) => void attachmentTextAction(id, action, rotation)
        : undefined,
      onToggleImageEdit: (id: string, editing: boolean) => {
        setAttachments((previous) =>
          previous.map((attachment) =>
            attachment.id !== id
              ? attachment
              : {
                  ...attachment,
                  references: attachment.references.map((ref) =>
                    ref.type === 'localImage'
                      ? { ...ref, purpose: editing ? ('imageEdit' as const) : ('chat' as const) }
                      : ref,
                  ),
                },
          ),
        );
      },
      onRemoveAttachment: (id: string) => {
        if (attachments.find((a) => a.id === id)?.textProcessing && bridge.controlAttachmentText)
          void bridge
            .controlAttachmentText({
              attachmentId: id,
              action: 'remove',
              draftId: draftIdentity.current,
              ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
            })
            .catch((error) => reportFailure(error, '未能停止附件识别。'));
        setAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
      },
      onReferAsRaw: (id: string) => {
        // 出路取自显示出来的那一份：被模型能力拦下的图片，它的原始引用只在那里有
        const rawReference = gatedAttachments.find(
          (attachment) => attachment.id === id,
        )?.rawReference;
        if (!rawReference) return;
        setAttachments((previous) =>
          previous.map((attachment) =>
            attachment.id === id
              ? {
                  ...attachment,
                  state: 'ready',
                  sizeLabel: '已引用原文件',
                  error: undefined,
                  rawReference: undefined,
                  references: [rawReference],
                }
              : attachment,
          ),
        );
      },
      mentionCandidates,
      onSearchMentions: bridge.searchComposerMentions
        ? (query: string) =>
            bridge.searchComposerMentions!({
              query,
              ...(interactionTaskId
                ? { threadId: interactionTaskId }
                : workspaceId
                  ? { workspaceId }
                  : {}),
            }) as Promise<readonly MentionCandidate[]>
        : undefined,
      slashCommands: composerContext.commands as readonly SlashCommand[],
      boundSkillLabels,
      boundTokens,
      onInsertReference: (candidate: MentionCandidate) => {
        if (!candidate.path) return;
        const reference: ComposerReferenceView =
          candidate.insertAs === 'skill'
            ? { type: 'skill', name: candidate.name ?? candidate.label, path: candidate.path }
            : { type: 'mention', name: candidate.label, path: candidate.path };
        setReferences((previous) => [
          ...previous.filter(
            (existing) => !('path' in existing) || existing.path !== candidate.path,
          ),
          reference,
        ]);
      },
      onRunSkillCommand: (id: string) => {
        const candidate = composerContext.mentions.find(
          (mention) => mention.insertAs === 'skill' && mention.id === id,
        );
        if (candidate)
          setReferences((previous) => [
            ...previous,
            { type: 'skill', name: candidate.name ?? candidate.label, path: candidate.path },
          ]);
      },
      onRunLocalCommand: (id: string) => {
        if (id === 'import') openMemoryImport();
        if (id === 'memories') openMemories();
        if (id === 'clear') {
          setDraft('');
          setReferences([]);
        }
        if (id === 'new-task') beginNewTask();
      },
      queued: interactionTaskId ? (queuedByTask[interactionTaskId] ?? []) : [],
      onQueueResume:
        bridge.resumeQueued && interactionTaskId
          ? () => {
              void bridge.resumeQueued!({ threadId: interactionTaskId }).catch((error: unknown) =>
                reportFailure(error, '没能继续队列。'),
              );
            }
          : undefined,
      onQueueRemove: (id: string) => {
        if (!interactionTaskId || !bridge.removeQueuedInput) return;
        void bridge
          .removeQueuedInput({ threadId: interactionTaskId, id })
          .then((removed) => {
            if (removed)
              setQueuedByTask((previous) => ({
                ...previous,
                [interactionTaskId]: (previous[interactionTaskId] ?? []).filter(
                  (item) => item.id !== id,
                ),
              }));
          })
          .catch((error: unknown) => reportFailure(error, '没能从队列里移除。'));
      },
      onQueueUpdate: bridge.updateQueuedInput
        ? (id: string, text: string) => {
            if (!interactionTaskId) return;
            const threadId = interactionTaskId;
            const queuedReferences = (queuedByTask[threadId] ?? []).find(
              (item) => item.id === id,
            )?.references;
            void bridge
              .updateQueuedInput?.({
                threadId,
                id,
                text,
                ...(queuedReferences ? { references: queuedReferences } : {}),
              })
              .then((updated) => {
                if (updated)
                  setQueuedByTask((previous) => ({
                    ...previous,
                    [threadId]: (previous[threadId] ?? []).map((item) =>
                      item.id === id ? { ...item, text } : item,
                    ),
                  }));
              })
              .catch((error: unknown) => reportFailure(error, '没能更新排队项。'));
          }
        : undefined,
      onQueueMove: bridge.reorderQueuedInputs
        ? (id: string, direction: -1 | 1) => {
            if (!interactionTaskId) return;
            const threadId = interactionTaskId;
            const queue = [...(queuedByTask[threadId] ?? [])];
            const from = queue.findIndex((item) => item.id === id);
            const to = from + direction;
            if (from < 0 || to < 0 || to >= queue.length) return;
            const [moved] = queue.splice(from, 1);
            if (!moved) return;
            queue.splice(to, 0, moved);
            void bridge
              .reorderQueuedInputs?.({ threadId, ids: queue.map((item) => item.id) })
              .then((reordered) => {
                if (reordered) setQueuedByTask((previous) => ({ ...previous, [threadId]: queue }));
              })
              .catch((error: unknown) => reportFailure(error, '没能调整队列顺序。'));
          }
        : undefined,
      steer,
      onSteerChange: setSteer,
      sendFeedback:
        [running ? sendFeedback : undefined, sendReason].filter(Boolean).join(' ') || undefined,
      workspaces,
      workspaceId,
      onWorkspaceChange: (id: string) => setWorkspaceId(id === 'no-project' ? undefined : id),
      workspaceLocked: activeTaskId !== null,
      workspaceLabel: activeTaskId
        ? (startup?.workspaces.find((w) => w.id === workspaceId)?.name ?? '不使用项目')
        : undefined,
      environmentBusy,
      sendRecoveryPending,
      onPickFolder: () => void pickComposerFolder(),
      onNewTaskInOtherProject: beginNewTask,
      permissions,
      permissionId,
      onPermissionChange: setPermissionId,
      mode,
      onModeChange: changeMode,
      modeOptions: composerModeOptions({
        approvalsReviewerAvailable: startup?.approvalsReviewerAvailable,
        fullAccessAllowed: startup?.fullAccessAllowed,
        fullAccessDisabledReason: startup?.fullAccessDisabledReason,
      }),
      models,
      modelId,
      onModelChange: (id: string) => {
        setModelId(id);
        // 03 §2.5：显式改过的控件带一个圆点，切场景时不再被默认值改回去
        setModelOverridden(true);
      },
      overrides: { model: modelOverridden },
      onResetOverride: (key: 'model' | 'permission' | 'mode') => {
        if (key === 'model') setModelOverridden(false);
      },
      onOpenLibrary: () => setView('library'),
      plugins: catalog?.apps,
      onUsePlugin: (plugin: ComposerPlugin, prompt: string) => {
        if (plugin.kind === 'skill') {
          const internalName = plugin.id.replace(/^skill:/, '');
          const candidate = composerContext.mentions.find(
            (mention) => mention.category === 'skill' && mention.name === internalName,
          );
          if (!candidate) {
            pushToast({
              tone: 'danger',
              text: `技能「${plugin.displayName}」尚未被内核加载，请检查技能格式。`,
            });
            return;
          }
          beginNewTask();
          setDraft(`${skillToken(candidate.label)} ${prompt}`.trim());
          setReferences([
            {
              type: 'skill',
              name: candidate.name ?? internalName,
              path: candidate.path,
            },
          ]);
          return;
        }
        const connectorId = plugin.id.replace(/^connector:/, '');
        beginNewTask();
        setDraft(`@${plugin.displayName} ${prompt}`.trim());
        setReferences([
          { type: 'mention', name: plugin.displayName, path: `mcp://${connectorId}` },
        ]);
      },
      onOpenPlugins: () => {
        void bridge
          .getCatalog()
          .then(setCatalog)
          .catch(() => setCatalog((current) => current ?? emptyCatalogView));
      },
      onManagePlugins: () => {
        setCatalogTab('skills');
        setView('catalog');
      },
      ...(!startup
        ? {
            startupPending: !failure,
            sendLockedReason: failure ? '本机服务启动失败，请重新启动应用。' : '正在准备本机服务…',
          }
        : modelAccess?.policyPack?.status === 'expired' && modelAccess.policyPack.message
          ? { sendLockedReason: modelAccess.policyPack.message }
          : {}),
      /*
       * 03 §8：模型不可用 → danger 条 + 禁用发送，**不换一个模型继续**。
       * 没配模型：下一动作是去设置页添加，再 fetch 一次解决不了。
       * 网关暂时没起来：下一动作是「检查模型接入」重新拉列表。
       */
      ...(modelUnavailable !== undefined
        ? {
            modelUnavailable: {
              text: modelUnavailable,
              ...(modelUnavailableReason !== undefined ? { reason: modelUnavailableReason } : {}),
              ...(modelUnavailableReason === 'no-keys'
                ? {
                    onFix: (): void => {
                      setSettingsSection('models');
                      setView('settings');
                    },
                    fixLabel: '去设置添加模型',
                  }
                : {
                    onFix: (): void => {
                      void loadModels();
                    },
                  }),
            },
          }
        : {}),
    }),
    [
      send,
      nextAction,
      nextActionBusy,
      actOnNextAction,
      isSubagent,
      active?.status,
      references.length,
      boundSkillLabels,
      running,
      activeTaskId,
      interactionTaskId,
      bridge,
      workspaces,
      workspaceId,
      permissions,
      permissionId,
      mode,
      models,
      modelId,
      modelOverridden,
      modelUnavailable,
      loadModels,
      modelUnavailableReason,
      modelAccess,
      gatedAttachments,
      attachments,
      attachmentTextAction,
      installAttachmentSkill,
      skillInstalling,
      environmentBusy,
      sendRecoveryPending,
      activeTaskId,
      pickComposerFolder,
      addAttachments,
      composerContext,
      mentionCandidates,
      boundTokens,
      queuedByTask,
      steer,
      sendFeedback,
      sendReason,
      failure,
      workspaceId,
      reportFailure,
      startup,
      changeMode,
      catalog,
      prepareTaskWithText,
      emptyCatalogView,
      openMemories,
      openMemoryImport,
    ],
  );

  const frame = (children: import('react').ReactNode) =>
    enterprise && business ? (
      <Workbench
        taskId={activeTaskId}
        active={activeTaskId !== null}
        space={enterprise}
        bridge={bridge}
        app={business}
        select={setBusiness}
        exit={closeLedger}
        reply={ledgerReply}
        suggest={changeDraft}
      >
        {children}
      </Workbench>
    ) : (
      children
    );
  const platform = currentDesktopPlatform();
  const showWindowTopbar =
    platform === 'windows' &&
    (view !== 'task' || activeTaskId === null || computerUse?.state === 'active');

  return (
    <div
      className="ew-app"
      data-sidebar-collapsed={sidebarCollapsed ? 'true' : 'false'}
      data-window-topbar={
        platform === 'windows' ? (showWindowTopbar ? 'standalone' : 'inline') : undefined
      }
    >
      {enterprise ? (
        <EnterpriseNav
          settings={() => {
            setSettingsSection('general');
            setView('settings');
          }}
          space={enterprise}
          bridge={bridge}
          home={() => {
            closeLedger();
            openHomeDraft();
            setPanel('今日工作');
          }}
          active={view}
          panel={panel}
          select={(next) => {
            closeLedger();
            setActiveTaskId(null);
            setView('task');
            setPanel(next);
          }}
          search={() => setSearchOpen(true)}
        />
      ) : sidebarCollapsed ? (
        <div className="ew-sidebar-restore">
          {platform === 'windows' ? (
            <span className="ew-brand-logo" aria-hidden="true">
              {renderIcon('brand-logo')}
            </span>
          ) : null}
          <IconButton
            label="展开侧边栏"
            icon={renderIcon('panel-left')}
            onClick={() => setSidebarCollapsed(false)}
          />
          {platform === 'windows' ? (
            <IconButton label="新建任务" icon={renderIcon('new-task')} onClick={openHomeDraft} />
          ) : null}
        </div>
      ) : (
        <Sidebar
          profileSwitch={
            space ? (
              <ProfileModeBadge
                profile={space.profile}
                pending={space.pending}
                onSwitch={() => space.change('enterprise')}
              />
            ) : null
          }
          platform={platform}
          tasks={tasks}
          attention={work.items}
          onOpenAttention={openAttention}
          sections={[]}
          selectedId={view === 'task' ? (activeTaskId ?? undefined) : undefined}
          activeNavId={navIdForView(view, activeTaskId)}
          onSelect={(id) =>
            afterSettingsGuard(() => {
              setActiveTaskId(id);
              setViewDirect('task');
            })
          }
          onNewTask={openHomeDraft}
          projects={(startup?.workspaces ?? []).map((project) => ({
            id: project.id,
            name: project.name,
            path: project.path,
            rootMissing: project.rootMissing,
          }))}
          selectedProjectId={view === 'projects' ? (activeProjectId ?? undefined) : undefined}
          onProjectSelect={(id) =>
            afterSettingsGuard(() => {
              setActiveProjectId(id);
              setViewDirect('projects');
            })
          }
          onProjectCreate={() => setProjectCreateOpen(true)}
          onProjectImport={importProject}
          onProjectRename={(id, name) => renameProject({ id, name })}
          onNavSelect={(id) =>
            afterSettingsGuard(() => {
              if (id === 'library') setLibraryInitialNav('recent');
              setViewDirect(NAV_TO_VIEW[id] ?? 'task');
            })
          }
          /*
           * 「更多」是一个菜单（02 §4.7），它的项直接落到设置页的某个分区 ——
           * `settings:models` 这种形式让菜单自己说出要去哪儿，少一处 id → 分区的映射。
           */
          onMoreSelect={(id) => {
            if (id === 'library') {
              setLibraryInitialNav('recent');
              setView('library');
              return;
            }
            if (id === 'audit') {
              setView('audit');
              return;
            }
            const [page, section] = id.split(':');
            if (page === 'settings') {
              setSettingsSection((section ?? 'models') as SettingsSection);
              setView('settings');
            }
          }}
          onRowAction={(action, id) => {
            /*
             * 「分享」**不走 rowAction**：那条路做完会把任务从列表里拿掉
             * （归档 / 删除都是这个形状），而分享什么都不改。
             * 走同一条的话，分享完任务会从侧边栏消失。
             */
            if (action === 'share') {
              openThreadShare(id);
              return;
            }
            void bridge
              .rowAction({ action, threadId: id })
              .then(() => {
                setTasks((previous) => previous.filter((task) => task.id !== id));
                if (activeTaskId === id) setActiveTaskId(null);
              })
              .catch((error: unknown) =>
                reportFailure(
                  error,
                  action === 'delete' ? '没能删除这个任务。' : '没能归档这个任务。',
                ),
              );
          }}
          /*
           * 改名先落到本地列表再发请求：内核会回一条 `thread/name/updated`，
           * 但那要一次往返。等它的话用户会看到自己刚改的名字"没反应"。
           * 请求失败时下一次 `thread/list` 校正会把它改回去（04 §3.4 第②步）。
           */
          onRenameTask={(id, name) => {
            setTasks((previous) =>
              previous.map((task) => (task.id === id ? { ...task, title: name } : task)),
            );
            void bridge
              .renameTask?.({ threadId: id, name })
              .catch((error: unknown) => reportFailure(error, '没能改名。'));
          }}
          onVisibleChange={(ids) => void bridge.refreshVisible(ids)}
          onToggleCollapse={() => setSidebarCollapsed(true)}
          searchOpen={false}
          onSearchOpenChange={(open) => {
            if (open) setSearchOpen(true);
          }}
          brandName={startup?.appName}
          {...(startup
            ? { user: { name: startup.userName, version: `v${startup.appVersion}` } }
            : {})}
        />
      )}

      {showWindowTopbar ? <div className="ew-window-topbar" aria-hidden="true" /> : null}

      {computerUse?.state === 'active' ? (
        <>
          <div className="ew-approval-bar" role="status">
            <span>
              {computerUse.message} · 已尝试 {computerUse.actionCount ?? 0} / 100 次动作
            </span>
            <button
              type="button"
              onClick={() => {
                void bridge.stopComputerUse?.().then(setComputerUse);
              }}
            >
              停止控制
            </button>
          </div>
          <ComputerUsePip
            status={computerUse}
            onStop={() => {
              void bridge.stopComputerUse?.().then(setComputerUse);
            }}
          />
        </>
      ) : null}
      {view !== 'task' ? (
        <MainPage
          view={view}
          agentWorkspaceActions={bridge}
          agentWorkspaceModels={models}
          agentWorkspaceModelId={modelId}
          agentWorkspaceProjectId={workspaceId}
          agentProjects={workspaces.map((project): AgentProjectOption => ({
            id: project.id,
            label: project.label,
            ...(project.description ? { description: project.description } : {}),
            ...(project.allowed === false ? { disabled: true } : {}),
            ...(project.allowed === false && project.disabledReason
              ? { disabledReason: project.disabledReason }
              : {}),
          }))}
          onAgentPickProject={pickAgentProject}
          onAgentConversation={async (input) => {
            const result = await bridge.send(input);
            if (result.unconfirmed)
              throw new Error('发送结果尚未确认，请保留原需求重试以核对任务。');
            await bridge
              .acknowledgeSend?.({ submissionId: input.submissionId })
              .catch(() => undefined);
            void bridge.discardComposerDraft?.({ draftId: input.draftId }).catch(() => undefined);
            // 新任务侧栏行可能晚于发送回执，首条追问也要沿用刚选的模型。
            if (input.modelId !== modelId) {
              setModelId(input.modelId);
              setModelOverridden(true);
            }
            setActiveTaskId(result.threadId);
            setView('task');
          }}
          agentWorkspaceItems={agentWorkspaceItems}
          onAgentWorkspaceItemsChange={setAgentWorkspaceItems}
          onRegisterLeaveGuard={registerSettingsGuard}
          onOpenLibrary={() => {
            setLibraryInitialNav('recent');
            setView('library');
          }}
          onOpenAudit={() => setView('audit')}
          enterpriseMode={Boolean(enterprise)}
          settingsSection={settingsSection}
          onSettingsSection={setSettingsSection}
          modelAccess={modelAccess}
          computerUse={computerUse}
          onComputerUseEnabled={async (enabled) => {
            if (!bridge.setComputerUseEnabled) throw new Error('当前版本不支持更改电脑操控。');
            setComputerUse(await bridge.setComputerUseEnabled({ enabled }));
          }}
          onComputerUseStop={() => {
            void bridge
              .stopComputerUse?.()
              .then(setComputerUse)
              .catch((error: unknown) => reportFailure(error, '没能停止电脑操控。'));
          }}
          onComputerUseRevoke={async (appId) => {
            if (!bridge.revokeComputerUseAccess) throw new Error('当前版本不支持撤销应用授权。');
            setComputerUse(await bridge.revokeComputerUseAccess(appId ? { appId } : {}));
          }}
          onComputerUseRefresh={async () => {
            if (!bridge.getComputerUseStatus) throw new Error('当前版本不支持检查电脑操控。');
            setComputerUse(await bridge.getComputerUseStatus());
          }}
          onComputerUseSettings={(permission) => {
            void bridge
              .openComputerUseSettings?.({ permission: permission ?? 'accessibility' })
              .catch((error: unknown) => reportFailure(error, '没能打开系统设置。'));
          }}
          imagePorts={bridge}
          studioProject={studioProject}
          videoPorts={bridge}
          onOpenVideoSettings={() => {
            setSettingsSection('models');
            setView('settings');
          }}
          workingDirectory={workingDirectory}
          workingDirectoryBusy={workingDirectoryBusy}
          onWorkingDirectory={async (reset) => {
            if (workingDirectoryBusy) throw new Error('正在更改工作目录，请稍候。');
            setWorkingDirectoryBusy(true);
            try {
              setWorkingDirectory(await bridge.setWorkingDirectory({ reset }));
              setSettingsRefusal(undefined);
            } finally {
              setWorkingDirectoryBusy(false);
            }
          }}
          preferences={preferences}
          memory={memorySettings}
          appName={startup?.appName ?? 'EvoWork'}
          appVersion={startup?.appVersion ?? ''}
          {...(settingsRefusal !== undefined ? { settingsRefusal } : {})}
          {...(probeResult !== undefined ? { probeResult } : {})}
          onModelAccessAction={async (run) => {
            const result = await run(bridge);
            applyAccessView(result.view);
            setSettingsRefusal(result.refused);
            if (!result.ok) throw new Error(result.refused ?? '设置没有保存。');
          }}
          onTestCustomModel={(input) => bridge.testCustomModel(input)}
          onOpenModelsFolder={() =>
            void bridge
              .openModelsFolder()
              .catch((error: unknown) => reportFailure(error, '打不开模型配置目录。'))
          }
          onOpenProviderDocs={(provider) => {
            void bridge
              .openProviderDocs({ provider })
              .then((result) => {
                // 打不开就把原因显示出来，不做成一个点了没反应的链接
                if (!result.ok) setSettingsRefusal(result.refused);
              })
              .catch((error: unknown) => reportFailure(error, '打不开外部文档。'));
          }}
          onProbe={(modelId) => {
            setProbeResult('正在检查…（会向上游发一次极小的请求）');
            void bridge
              .probeModel({ modelId })
              .then((r) => setProbeResult(r.message))
              .catch(() => setProbeResult('检查没跑起来。'));
          }}
          onPreferences={async (input) => {
            setPreferences(await bridge.setPreferences(input));
          }}
          memoryImportRevision={memoryImportRevision}
          memoryImportPorts={bridge}
          onImportMemories={openMemoryImport}
          onMemorySettings={async (input) => {
            if (!bridge.setMemorySettings) throw new Error('当前版本不支持更改记忆设置。');
            const result = await bridge.setMemorySettings(input);
            setMemorySettingsView(result.view);
            setSettingsRefusal(result.refused);
            if (!result.ok) throw new Error(result.refused ?? '记忆设置没有保存。');
          }}
          onResetMemories={async () => {
            if (!bridge.resetMemories) throw new Error('当前版本不支持清空记忆。');
            const result = await bridge.resetMemories();
            setMemorySettingsView(result.view);
            if (!result.ok) throw new Error(result.refused ?? '本地记忆没有清空。');
            setMemoryImportRevision((value) => value + 1);
          }}
          onLogin={(signup) => {
            void bridge
              .startLogin({ signup: signup === true })
              .then((result) => {
                if (!result.ok) setSettingsRefusal(result.refused);
                else setSettingsRefusal(undefined);
                void bridge
                  .getModelAccess()
                  .then((r) => {
                    applyAccessView(r.view);
                  })
                  .catch((error: unknown) => reportFailure(error, '没能刷新账号状态。'));
              })
              .catch((error: unknown) => reportFailure(error, '没能开始登录。'));
          }}
          onLogout={() => {
            void bridge
              .logout()
              .then(() =>
                bridge.getModelAccess().then((r) => {
                  applyAccessView(r.view);
                }),
              )
              .catch((error: unknown) => reportFailure(error, '没能退出登录。'));
          }}
          onRevokeDevice={(deviceId) => {
            void bridge
              .revokeDevice({ deviceId })
              .then(() =>
                bridge
                  .listDevices()
                  .then(() => bridge.getModelAccess().then((r) => setModelAccess(r.view))),
              )
              .catch((error: unknown) => reportFailure(error, '没能吊销这台设备。'));
          }}
          onOpenAccountWeb={(path) => {
            void bridge
              .openAccountWeb({ path })
              .then((result) => {
                if (!result.ok)
                  pushToast({
                    tone: 'danger',
                    text: result.refused ?? '打不开账号页。',
                  });
              })
              .catch((error: unknown) => reportFailure(error, '打不开账号页。'));
          }}
          mobileCompanionStatus={mobileStatus}
          onStartMobilePairing={
            bridge.startMobilePairing ? () => bridge.startMobilePairing!() : undefined
          }
          onConfirmMobilePairing={
            bridge.confirmMobilePairing
              ? async (pairingNonce, accept) => {
                  const res = await bridge.confirmMobilePairing!({ pairingNonce, accept });
                  setMobileStatus(res.status);
                }
              : undefined
          }
          onRevokePairedMobile={
            bridge.revokePairedMobile
              ? async (deviceId) => {
                  const res = await bridge.revokePairedMobile!({ deviceId });
                  setMobileStatus(res.status);
                }
              : undefined
          }
          library={library}
          libraryInitialNav={libraryInitialNav}
          shares={shares}
          onShareArtifact={(id) => void openShare(id)}
          onRevokeShare={(id) => void revokeShare(id)}
          onCopyShareLink={copyShareLink}
          automations={automations}
          automationWorkspaces={(startup?.workspaces ?? [])
            .filter((workspace) => Boolean(workspace.path))
            .map((workspace) => ({ id: workspace.path as string, label: workspace.name }))}
          automationModels={models.map((model) => ({ id: model.id, label: model.label }))}
          onSaveAutomation={async (input) => {
            if (!bridge.saveAutomation) return false;
            try {
              const result = await bridge.saveAutomation(input);
              setAutomations(result.data);
              pushToast({
                tone: result.ok && !result.refused ? 'success' : 'danger',
                text: result.refused ?? (result.ok ? '自动化已保存。' : '自动化没有保存。'),
              });
              return result.ok;
            } catch (error: unknown) {
              reportFailure(error, '自动化没有保存。');
              return false;
            }
          }}
          onAutomationStatus={async (id, status) => {
            if (!bridge.setAutomationStatus) return;
            try {
              const result = await bridge.setAutomationStatus({ id, status });
              setAutomations(result.data);
              if (!result.ok)
                pushToast({
                  tone: 'danger',
                  text: result.refused ?? '自动化状态没有更新。',
                });
            } catch (error: unknown) {
              reportFailure(error, '自动化状态没有更新。');
            }
          }}
          onMigrateAutomation={async (id) => {
            if (!bridge.migrateAutomation) return;
            try {
              const result = await bridge.migrateAutomation({ id });
              setAutomations(result.data);
              pushToast({
                tone: result.ok ? 'success' : 'danger',
                text: result.ok ? '已迁移到本机。' : (result.refused ?? '没能迁移。'),
              });
            } catch (error: unknown) {
              reportFailure(error, '没能迁移。');
            }
          }}
          onRunAutomation={async (id, test) => {
            if (!bridge.runAutomation) return;
            try {
              const result = await bridge.runAutomation({ id, test });
              setAutomations(result.data);
              pushToast({
                tone: result.ok ? 'success' : 'danger',
                text: result.ok
                  ? test
                    ? '试跑已开始。'
                    : '已立即运行。'
                  : (result.refused ?? '没能启动。'),
              });
            } catch (error: unknown) {
              reportFailure(error, '没能启动。');
            }
          }}
          audit={audit}
          projects={projects}
          activeProjectId={activeProjectId}
          projectDetail={projectDetail}
          projectTree={projectTree}
          projectTreeChildren={projectTreeChildren}
          projectMemo={projectMemo}
          projectRefusal={projectRefusal}
          onOpenTask={(id) => {
            setActiveTaskId(id);
            setView('task');
          }}
          libraryActions={bridge.enableLibrarySearch ? (bridge as LibraryActions) : undefined}
          onReferenceLibrary={(input) => {
            if (!bridge.referenceLibraryDocument) return;
            void addAttachments((id) =>
              bridge.referenceLibraryDocument!({
                ...input,
                draftId: id,
                ...(interactionTaskId ? { threadId: interactionTaskId } : {}),
              }),
            ).then(() => setView('task'));
          }}
          onOpenLibraryRow={(id) => {
            void bridge.openResultFile({ artifactId: id }).catch((error: unknown) =>
              pushToast({
                tone: 'danger',
                text: `打不开资料：${error instanceof Error ? error.message : String(error)}`,
              }),
            );
          }}
          onCloseProject={() => setActiveProjectId(null)}
          onOpenProject={(id) => setActiveProjectId(id)}
          onExpandDir={expandProjectDir}
          onRefreshTree={refreshProjectTree}
          onOpenProjectFolder={() => {
            if (activeProjectId !== null) openProjectFolder(activeProjectId);
          }}
          onOpenProjectFolderById={openProjectFolder}
          onNewTaskInProject={() => {
            if (activeProjectId !== null) newTaskInProject(activeProjectId);
          }}
          onNewTaskInProjectById={newTaskInProject}
          onSaveMemo={saveProjectMemo}
          /*
           * 没有可路由到的自动化详情（「不引 router」），所以这里只切到自动化页 ——
           * 该页自己管理选中项（默认第一行），不接受外部指定某一条
           */
          onOpenAutomation={() => setView('automations')}
          onCreateProject={createProject}
          onImportProject={importProject}
          onRenameProject={renameProject}
          onRemoveProject={removeProject}
          onPickDirectory={view === 'catalog' ? pickCatalogDirectory : pickProjectDirectory}
          catalog={catalog}
          catalogTab={catalogTab}
          onCatalogTab={setCatalogTab}
          onOpenHubSettings={() => {
            setSettingsSection('general');
            setView('settings');
          }}
          {...(catalogRefusal !== undefined ? { catalogRefusal } : {})}
          onInstallSkill={async (input) => runCatalogMutation(() => bridge.installSkill(input))}
          onPickSkillFile={bridge.pickSkillFile ? pickCatalogSkillFile : undefined}
          onUninstallSkill={async (id) => runCatalogMutation(() => bridge.uninstallSkill({ id }))}
          onSetSkillEnabled={async (input) =>
            runCatalogMutation(() => bridge.setSkillEnabled(input))
          }
          onAddConnector={async (input) => runCatalogMutation(() => bridge.addConnector(input))}
          onTrustConnector={async (id) => runCatalogMutation(() => bridge.trustConnector({ id }))}
          onAuthorizeConnector={async (id) =>
            runCatalogMutation(() => bridge.authorizeConnector({ id }))
          }
          onSetConnectorToolPolicy={async (input) =>
            runCatalogMutation(() => bridge.setConnectorToolPolicy(input))
          }
          onRemoveConnector={async (id) => runCatalogMutation(() => bridge.removeConnector({ id }))}
          onCreateExpert={async (input) => runCatalogMutation(() => bridge.createExpert(input))}
          onUpdateExpertInstructions={
            bridge.updateExpertInstructions
              ? async (input) => runCatalogMutation(() => bridge.updateExpertInstructions!(input))
              : undefined
          }
          onReadSkillDetail={
            bridge.readSkillDetail ? (path) => bridge.readSkillDetail!({ path }) : undefined
          }
          onRevealSkillPath={
            bridge.revealSkillPath ? (path) => bridge.revealSkillPath!({ path }) : undefined
          }
          onRemoveExpert={async (id) => runCatalogMutation(() => bridge.removeExpert({ id }))}
          hubActions={hubActions}
          onHubFetchWhenSignedOut={
            bridge.setHubFetchWhenSignedOut
              ? async (enabled) => {
                  const result = await runCatalogMutation(() =>
                    bridge.setHubFetchWhenSignedOut!({ enabled }),
                  );
                  if (!result.ok) throw new Error(result.refused ?? '精选内容设置没有保存。');
                }
              : undefined
          }
          update={update}
          onCheckUpdate={() =>
            runUpdateAction(bridge.checkForUpdate && (() => bridge.checkForUpdate!()))
          }
          onDownloadUpdate={() =>
            runUpdateAction(bridge.downloadUpdate && (() => bridge.downloadUpdate!()))
          }
          onCancelUpdateDownload={() =>
            runUpdateAction(bridge.cancelUpdateDownload && (() => bridge.cancelUpdateDownload!()))
          }
          onUpdateAutoCheck={async (enabled) => {
            if (!bridge.setUpdateAutoCheck) throw new Error('当前版本不支持自动检查更新。');
            setUpdate(await bridge.setUpdateAutoCheck({ enabled }));
          }}
          onGetUpdateQuitImpact={async () =>
            (await bridge.getUpdateQuitImpact?.()) ?? {
              runningTasks: [],
              upcoming: [],
              runtimeInstalling: false,
            }
          }
          onQuitAndInstall={() => {
            void bridge
              .quitAndOpenInstaller?.()
              .then((result) => {
                if (!result.ok)
                  pushToast({ tone: 'danger', text: result.refused ?? '没能打开安装包。' });
              })
              .catch((error: unknown) =>
                pushToast({ tone: 'danger', text: actionErrorText(error, '没能打开安装包。') }),
              );
          }}
          runtime={runtime}
          runtimeProgress={runtimeProgress}
          runtimeError={runtimeError ?? runtime?.error}
          onInstallRuntime={() => void installRuntime()}
          onUsePrompt={prepareTaskWithText}
          onWriteSkill={() => {
            const creator = composerContext.mentions.find(
              (mention) => mention.category === 'skill' && mention.name === 'skill-creator',
            );
            if (!creator) {
              pushToast({ tone: 'danger', text: '技能创作器尚未被内核加载，请查看技能错误。' });
              return;
            }
            beginNewTask();
            setDraft(`$${creator.label} ${SKILL_CREATOR_PROMPT}`);
            setReferences([{ type: 'skill', name: 'skill-creator', path: creator.path }]);
          }}
        />
      ) : activeTaskId === null && enterprise && business ? (
        frame(<Composer {...composer} value={draft} onChange={changeDraft} />)
      ) : activeTaskId === null && enterprise ? (
        <EnterpriseHome
          openSearch={() => setSearchOpen(true)}
          showScenes={() => setPanel('业务场景')}
          showTasks={() => setPanel('任务中心')}
          video={() => {
            setStudioProject(undefined);
            setView('video-studio');
          }}
          image={() => {
            openHomeDraft();
            setPanel('今日工作');
            changeDraft('请生成一张图片，画面内容为');
          }}
          industrial={(app, recordId) => {
            setBusiness(app);
            setLedgerReply(recordId ? { recordId } : undefined);
          }}
          resume={async (threadId) => {
            if (continuingTasks.current.has(threadId)) return;
            continuingTasks.current.add(threadId);
            try {
              const task = tasks.find((t) => t.id === threadId);
              if (!task) {
                const project = (await bridge.listVideoStudioProjects?.())?.find(
                  (p) => p.id === threadId,
                );
                if (!project) throw new Error('找不到对应的本机任务或视频项目');
                closeLedger();
                setStudioProject(project.id);
                setView('video-studio');
                return;
              }
              await bridge.openTask({ threadId });
              setActiveTaskId(threadId);
              await bridge.send({
                threadId,
                text: RESUME_TASK_REQUEST,
                scenarioId,
                ...(task.modelId ? { modelId: task.modelId } : {}),
              });
            } finally {
              continuingTasks.current.delete(threadId);
            }
          }}
          space={enterprise}
          bridge={bridge}
          tasks={tasks}
          scenarios={scenarios}
          panel={panel}
          open={(id) => {
            setActiveTaskId(id);
            setView('task');
          }}
          choose={(s) => {
            setScenarioId(s.id);
            setPanel('今日工作');
            if (s.chips[0]) changeDraft(s.chips[0].prompt);
          }}
          catalog={(tab) => {
            if (tab) setCatalogTab(tab);
            setView('catalog');
          }}
          newTask={() => {
            openHomeDraft();
            setPanel('今日工作');
          }}
          showResults={() => setPanel('工作成果')}
          results={() => {
            setLibraryInitialNav('artifacts');
            setView('library');
          }}
          composer={
            <Composer
              {...composer}
              pickScene={() => setPanel('业务场景')}
              value={draft}
              onChange={changeDraft}
            />
          }
        />
      ) : activeTaskId === null ? (
        <Home
          heroLine="有什么可以帮忙的？"
          scenarios={scenarios}
          scenarioId={scenarioId}
          onScenarioChange={setScenarioId}
          cases={startup?.cases}
          notices={notices}
          pulse={work.pulse}
          attention={work.items}
          onOpenAttention={openAttention}
          onOpenRunning={() => {
            const task = newestActiveTask(tasks);
            if (task) openAttention({ threadId: task.id });
          }}
          onOpenAutomations={() => setView('automations')}
          composer={composer}
          value={draft}
          onChange={changeDraft}
          {...(modelAccess?.policyPack?.disableSlots
            ? {
                slots: {
                  titlebarPromo: false,
                  activityPopover: false,
                  sidebarPromo: false,
                  showcase: false,
                },
              }
            : {})}
          {...(failure !== undefined
            ? { configNotice: `没有连上本机服务：${failure}。重启 EvoWork 再试。` }
            : {})}
        />
      ) : (
        frame(
          <TaskWorkspace
            onExtractSkill={!isSubagent ? skillExtraction.begin : undefined}
            contextBar={skillExtraction.contextBar}
            taskId={activeTaskId}
            turns={turnsByTask[activeTaskId] ?? []}
            tokenUsage={tokenUsageByTask[activeTaskId]}
            title={active?.title ?? null}
            status={active?.status ?? 'idle'}
            {...(isSubagent && active?.parentThreadId
              ? {
                  subagentContext: {
                    parentThreadId: active.parentThreadId,
                    parentTitle:
                      tasks.find((task) => task.id === active.parentThreadId)?.title ?? undefined,
                    rootThreadId: activeRoot?.id,
                    rootTitle: activeRoot?.title ?? undefined,
                    onOpenRoot: activeRoot
                      ? () => {
                          setActiveTaskId(activeRoot.id);
                          setView('task');
                        }
                      : undefined,
                  },
                }
              : {})}
            goal={goalsByTask[activeTaskId]}
            goalPanelRequest={
              goalPanelRequest.threadId === activeTaskId ? goalPanelRequest.sequence : 0
            }
            onContinue={!isSubagent ? () => void continueCurrentTask() : undefined}
            continueDisabled={
              kernelUnavailable || historyLoading || continuingTaskId === activeTaskId
            }
            focusItemId={focusItemId}
            onGoalSave={
              !isSubagent && bridge.setTaskGoal
                ? (input) => {
                    const threadId = activeTaskId;
                    const revision = goalRevisions.current.get(threadId) ?? 0;
                    void bridge
                      .setTaskGoal?.({
                        threadId,
                        ...input,
                        status: input.status ?? goalsByTask[threadId]?.status ?? 'active',
                      })
                      .then((goal) => {
                        if (revision === (goalRevisions.current.get(threadId) ?? 0))
                          setGoalsByTask((previous) => ({ ...previous, [threadId]: goal }));
                      })
                      .catch((error: unknown) => reportFailure(error, '没能保存任务目标。'));
                  }
                : undefined
            }
            onGoalStatus={
              !isSubagent && bridge.setTaskGoal
                ? (status) => {
                    const threadId = activeTaskId;
                    const revision = goalRevisions.current.get(threadId) ?? 0;
                    void bridge
                      .setTaskGoal?.({ threadId, status })
                      .then((goal) => {
                        if (revision === (goalRevisions.current.get(threadId) ?? 0))
                          setGoalsByTask((previous) => ({ ...previous, [threadId]: goal }));
                      })
                      .catch((error: unknown) => reportFailure(error, '没能更新任务状态。'));
                  }
                : undefined
            }
            onGoalClear={
              !isSubagent && bridge.clearTaskGoal
                ? () => {
                    const threadId = activeTaskId;
                    void bridge
                      .clearTaskGoal?.({ threadId })
                      .then(() =>
                        setGoalsByTask((previous) => ({ ...previous, [threadId]: undefined })),
                      )
                      .catch((error: unknown) => reportFailure(error, '没能清除任务目标。'));
                  }
                : undefined
            }
            onFork={
              !isSubagent && bridge.forkTask
                ? (ephemeral) => {
                    void bridge
                      .forkTask?.({
                        threadId: activeTaskId,
                        ...(latestTurnByTask[activeTaskId]
                          ? { lastTurnId: latestTurnByTask[activeTaskId] }
                          : {}),
                        ...(ephemeral ? { ephemeral: true } : {}),
                      })
                      .then((result) => {
                        if (!result) return;
                        if (ephemeral) {
                          const transientTask = result.task;
                          if (transientTask) {
                            setTasks((previous) => [
                              transientTask,
                              ...previous.filter((task) => task.id !== result.threadId),
                            ]);
                          }
                          // 分页历史模式下 ephemeral fork 必须 `excludeTurns:true`，响应里不会
                          // 带复制出的 turns。旁聊的可见上下文直接继承当前已加载时间线；内核
                          // 自己仍持有完整上下文，后续实时事件会继续追加到这份副本。
                          setItemsByTask((previous) => ({
                            ...previous,
                            [result.threadId]: currentItems,
                          }));
                        }
                        setActiveTaskId(result.threadId);
                        setView('task');
                      })
                      .catch((error: unknown) => reportFailure(error, '没能分叉这个任务。'));
                  }
                : undefined
            }
            subtasks={
              subtasksByTask[activeTaskId] ??
              tasks.filter((task) => task.parentThreadId === activeTaskId)
            }
            onOpenSubtask={(threadId) => {
              const subtask = (subtasksByTask[activeTaskId] ?? []).find(
                (task) => task.id === threadId,
              );
              if (subtask)
                setTasks((previous) => [
                  subtask,
                  ...previous.filter((task) => task.id !== threadId),
                ]);
              setActiveTaskId(threadId);
              setView('task');
            }}
            items={currentItems}
            pendingApprovals={approvals}
            onDecide={(id, decision) =>
              void bridge
                .decideApproval({ id, decision })
                .catch((error: unknown) => reportFailure(error, '没能提交这项审批。'))
            }
            onAnswer={(id, answer) =>
              void bridge
                .decideApproval({
                  id,
                  decision: 'accept',
                  ...(answer.optionId ? { optionId: answer.optionId } : {}),
                  ...(answer.text ? { answer: answer.text } : {}),
                  ...(answer.answers ? { answers: answer.answers } : {}),
                })
                .catch((error: unknown) => reportFailure(error, '没能提交这项审批。'))
            }
            itemContext={{
              reasoningAvailable,
              // Visualizer 的真实 mermaid 渲染器。动态 import，第一次真要画图时才加载
              mermaid: MERMAID,
              onOpenResult: (tab) => updateResultUi({ open: true, tab }),
              artifacts: currentResults.artifacts,
              onOpenArtifact: openArtifact,
              imagePorts: bridge,
              videoPorts: bridge,
              imageThreadId: interactionTaskId,
              onEditImage: (imageRef: string) => {
                setDraft('请编辑这张图片（imageRef: ' + imageRef + '）：');
              },
              onOpenWebSource: (sourceId) => {
                if (!bridge.openWebSource) {
                  reportFailure(new Error('当前版本不能打开网页来源。'), '无法打开来源。');
                  return;
                }
                void bridge
                  .openWebSource({ taskId: activeTaskId, sourceId })
                  .catch((error: unknown) => reportFailure(error, '无法打开来源。'));
              },
              onOpenChangedFile: openChangedFile,
              onOpenSubAgent: (threadId) => {
                const subtask = Object.values(subtasksByTask)
                  .flat()
                  .find((task) => task.id === threadId);
                if (subtask)
                  setTasks((previous) => [
                    subtask,
                    ...previous.filter((task) => task.id !== threadId),
                  ]);
                setActiveTaskId(threadId);
                setView('task');
              },
            }}
            artifacts={currentResults.artifacts}
            onOpenArtifact={openArtifact}
            onLoadArtifactPreview={loadArtifactPreview}
            artifactOpenActions={artifactOpenActions}
            hasResults={hasCurrentResults}
            resultTabs={availableResultTabs}
            resultOpen={activeResultUi.open}
            resultTab={activeResultUi.tab}
            onResultOpenChange={(open) => {
              resultDismissedRef.current = { ...resultDismissedRef.current, [activeTaskId]: !open };
              setResultDismissed((previous) => ({ ...previous, [activeTaskId]: !open }));
              updateResultUi({ open });
            }}
            onResultTabChange={(tab) => updateResultUi({ tab })}
            resultPanels={{
              skill: skillExtraction.panel,
              artifacts:
                currentResults.artifacts.length > 0 ? (
                  <div className="ew-result-preview-stack">
                    {currentResults.artifacts.length > 1 ||
                    !currentPreview ||
                    currentPreview.kind === 'html' ? (
                      <ul className="ew-result-artifacts">
                        {currentResults.artifacts.map((artifact) => (
                          <li key={artifact.id} className="ew-result-artifact-item">
                            <button
                              type="button"
                              className="ew-result-artifact"
                              onClick={() => openArtifact(artifact.id)}
                            >
                              <span>{artifact.name}</span>
                              <span>版本 {artifact.version}</span>
                            </button>
                            <ArtifactOpenMenu
                              artifactId={artifact.id}
                              artifactName={artifact.name}
                              actions={{
                                ...artifactOpenActions,
                                onOpenPreview: openArtifact,
                              }}
                            />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {currentPreview && currentPreview.kind !== 'html' ? (
                      <FilePreview
                        preview={currentPreview}
                        onAnnotate={annotatePreview}
                        artifactOpenActions={artifactOpenActions}
                      />
                    ) : null}
                  </div>
                ) : (
                  <EmptyState title="还没有产物" hint="任务生成的交付文件会出现在这里。" />
                ),
              files:
                currentFiles.length > 0 ||
                (currentResults.workspace?.files.length ?? 0) > 0 ||
                (currentPreview && currentPreview.kind !== 'html') ? (
                  <div className="ew-result-preview-stack">
                    {currentResults.workspace?.files.length ? (
                      <ul className="ew-result-artifacts">
                        {currentResults.workspace.files.map((file) => (
                          <li key={file.path}>
                            <button
                              type="button"
                              className="ew-result-artifact"
                              onClick={() => {
                                if (bridge.readTaskFilePreview)
                                  void showPreview(
                                    () =>
                                      bridge.readTaskFilePreview!({
                                        threadId: activeTaskId,
                                        path: file.path,
                                      }),
                                    'files',
                                  );
                              }}
                            >
                              <span>{file.path.split(/[\\/]/).at(-1)}</span>
                              <span>{file.source === 'task' ? '本任务文件' : '来源待确认'}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {currentFiles.length > 0 ? (
                      <FileTree
                        entries={currentFiles}
                        ariaLabel="结果区项目文件"
                        onFileOpen={(entry) => {
                          if (activeProject && bridge.readProjectFilePreview)
                            void showPreview(
                              () =>
                                bridge.readProjectFilePreview!({
                                  projectId: activeProject.id,
                                  path: entry.path,
                                }),
                              'files',
                            );
                        }}
                      />
                    ) : null}
                    {currentPreview && currentPreview.kind !== 'html' ? (
                      <FilePreview preview={currentPreview} onAnnotate={annotatePreview} />
                    ) : null}
                  </div>
                ) : (
                  <EmptyState title="没有项目文件" hint="把任务放进项目后可在这里浏览根目录。" />
                ),
              changes: (
                <div>
                  {currentResults.workspace?.warnings.map((warning) => (
                    <p key={warning} role="status">
                      {warning}
                    </p>
                  ))}
                  <ChangesView
                    files={changedFiles}
                    scope={diffScope}
                    showScopeToggle={showDiffScopeToggle}
                    onScopeChange={setDiffScope}
                    selectedPath={selectedChangeByTask[activeTaskId]}
                    onOpenFile={(path: string) => {
                      const matchedArtifact = currentResults.artifacts.find(
                        (artifact) =>
                          changePathKey(artifact.path, active?.cwd) ===
                          changePathKey(path, active?.cwd),
                      );
                      if (matchedArtifact) {
                        openArtifact(matchedArtifact.id);
                        return;
                      }
                      if (bridge.readTaskFilePreview) {
                        void showPreview(
                          () => bridge.readTaskFilePreview!({ threadId: activeTaskId, path }),
                          'files',
                        );
                      }
                    }}
                    {...(bridge.revertTaskFile
                      ? {
                          onRevert: (path: string, revision?: string, scope?: DiffScope) =>
                            void revertFile(path, revision, scope),
                        }
                      : {})}
                    {...(currentTurnId !== undefined && bridge.revertTask
                      ? { onRollback: () => void rollbackCurrentTurn() }
                      : {})}
                  />
                </div>
              ),
              browser:
                currentPreview?.kind === 'html' ? (
                  <FilePreview preview={currentPreview} onAnnotate={annotatePreview} />
                ) : (
                  <EmptyState
                    title="没有浏览器预览"
                    hint="任务产生本地网页或 HTML 预览后才会在这里显示。"
                  />
                ),
            }}
            notices={notices}
            {...(sensitiveNotices[activeTaskId]
              ? { sensitiveNotice: sensitiveNotices[activeTaskId] }
              : {})}
            {...(turnRetries[activeTaskId] ? { turnRetry: turnRetries[activeTaskId] } : {})}
            {...(turnFailures[activeTaskId]
              ? {
                  turnFailure: {
                    text: turnFailures[activeTaskId].text,
                    ...(turnFailures[activeTaskId].detail
                      ? { detail: turnFailures[activeTaskId].detail }
                      : {}),
                    onRetry: () => void retryCurrentTurn(),
                    onOpenSettings: () => {
                      setSettingsSection('models');
                      setView('settings');
                    },
                  },
                }
              : {})}
            historyLoading={historyLoading}
            onNewTask={beginNewTask}
            composer={<Composer {...composer} value={draft} onChange={changeDraft} />}
          />,
        )
      )}
      {searchOpen ? (
        <TaskSearchPalette
          tasks={tasks}
          workspaces={startup?.workspaces ?? []}
          onSearch={searchTasks}
          onClose={() => setSearchOpen(false)}
          onOpenTask={(id, query) => {
            setActiveTaskId(id);
            setView('task');
            setFocusItemId(undefined);
            if (query && bridge.searchTaskOccurrences) {
              void bridge
                .searchTaskOccurrences({ threadId: id, query })
                .then((occurrences) => setFocusItemId(occurrences[0]?.itemId));
            }
          }}
          onNewChat={beginNewTask}
          onOpenFolder={importProject}
          onSearchFiles={() => {
            setLibraryInitialNav('search');
            setView('library');
          }}
        />
      ) : null}
      {projectCreateOpen ? (
        <CreateProjectDialog
          onCreate={createProject}
          onPickDirectory={pickProjectDirectory}
          onCancel={() => setProjectCreateOpen(false)}
        />
      ) : null}
      {memoryImportOpen ? (
        <MemoryImportDialog
          ports={bridge}
          onClose={() => {
            setMemoryImportOpen(false);
            setMemoryImportRevision((value) => value + 1);
          }}
          onNewTask={() => {
            setMemoryImportOpen(false);
            beginNewTask();
          }}
          onReadingEnabled={setMemorySettingsView}
        />
      ) : null}
      {memoryDialogTarget ? (
        <MemoriesDialog
          readChoice={draftMemoryUse}
          {...(memoryDialogTarget.threadId
            ? { task: { generateMemories: taskMemoryModes[memoryDialogTarget.threadId] } }
            : {})}
          load={loadMemories}
          onClose={() => setMemoryDialogTarget(null)}
          onImportMemories={() => {
            setMemoryDialogTarget(null);
            openMemoryImport();
          }}
          onGlobalSettings={() => {
            setMemoryDialogTarget(null);
            setSettingsSection('personalization');
            setView('settings');
          }}
          onSave={async (changes) => {
            if (
              memoryDialogTarget.draftId !== draftIdentity.current ||
              memoryDialogTarget.threadId !== (interactionTaskId ?? undefined)
            )
              throw new Error('任务已改变，请重新打开记忆设置。');
            if (memoryDialogTarget.threadId) {
              if (changes.generateMemories !== undefined) {
                if (!bridge.setTaskMemoryMode) throw new Error('当前版本不支持任务级记忆控制。');
                const result = await bridge.setTaskMemoryMode({
                  threadId: memoryDialogTarget.threadId,
                  enabled: changes.generateMemories,
                });
                if (!result.ok) throw new Error('当前内核不支持任务级记忆控制。');
                setTaskMemoryModes((current) => ({
                  ...current,
                  [memoryDialogTarget.threadId!]: changes.generateMemories!,
                }));
              }
            } else setDraftMemoryUse(changes.readChoice);
          }}
        />
      ) : null}
      {browserConsent ? (
        <Dialog
          title="启用浏览器并继续任务？"
          variant="danger"
          confirmLabel="信任并继续"
          onCancel={() => browserConsent.decide('cancel')}
          onConfirm={() => browserConsent.decide('enable')}
        >
          <p>
            启用后，官方浏览器连接器会在本机启动独立的浏览器窗口。请在窗口中登录，再回到任务点击「继续执行」。
          </p>
          <p>信任会保留到你在「插件 → 连接器」取消为止。访问新网站和敏感操作仍需确认。</p>
          <p>
            <code>{browserConsent.command}</code>
          </p>
          <PillButton variant="ghost" onClick={() => browserConsent.decide('skip')}>
            仅发送消息，不启用浏览器
          </PillButton>
        </Dialog>
      ) : null}
      {goalReplacement ? (
        <Dialog
          title="替换当前目标？"
          confirmLabel="替换并开始"
          onCancel={() => setGoalReplacement(null)}
          onConfirm={() => {
            const pending = goalReplacement;
            setGoalReplacement(null);
            if (activeTaskId === pending.threadId && draft === pending.draft) void send(true);
            else pushToast({ tone: 'info', text: '任务或输入已改变，请重新发送目标。' });
          }}
        >
          <p>新目标：{goalReplacement.objective}</p>
          <p>替换后重新计量用量，原目标的预算不会沿用。</p>
        </Dialog>
      ) : null}
      <p className="ew-window-size-hint" role="status">
        窗口较窄，建议放大窗口获得完整布局
      </p>
      {skillExtraction.dialogs}
      {pendingAttachmentSkill ? (
        <SkillInstallDialog
          key={pendingAttachmentSkill.input.attachmentId}
          audit={pendingAttachmentSkill.audit}
          onCancel={() => setPendingAttachmentSkill(null)}
          onConfirm={() =>
            void installAttachmentSkill({
              ...pendingAttachmentSkill.input,
              ...(pendingAttachmentSkill.audit.reviewToken
                ? { reviewToken: pendingAttachmentSkill.audit.reviewToken }
                : {}),
              acknowledge: true,
              ...(pendingAttachmentSkill.audit.level === 'p2'
                ? { confirmName: pendingAttachmentSkill.audit.skillId }
                : {}),
            })
          }
        />
      ) : null}
      {/* 分享授权挂在最外层，任务时间线和资料库共用这一个 Q10 入口。 */}
      {sharePhase ? (
        <ShareDialog
          phase={sharePhase}
          onConfirm={(input) => void confirmShare(input)}
          onCancel={closeShare}
          onCopy={copyShareLink}
        />
      ) : null}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

/**
 * 目录式页面的分发。
 *
 * 02 §1 的 6 个入口是产品骨架。「更多」现在还没有本体页，给一个如实说明的空页。
 */
function MainPage(props: {
  readonly agentWorkspaceActions: Partial<AgentWorkspaceActions>;
  readonly agentWorkspaceModels: readonly ModelOptionView[];
  readonly agentWorkspaceModelId?: string | undefined;
  readonly agentWorkspaceProjectId?: string | undefined;
  readonly agentProjects: readonly AgentProjectOption[];
  readonly onAgentPickProject: () => Promise<string | undefined>;
  readonly onAgentConversation: (input: AgentConversationInput) => Promise<void>;
  readonly agentWorkspaceItems: readonly AgentWorkspaceItem[];
  readonly onAgentWorkspaceItemsChange: (items: readonly AgentWorkspaceItem[]) => void;
  readonly onRegisterLeaveGuard: (guard: SettingsLeaveGuard | null) => void;
  readonly onOpenLibrary: () => void;
  readonly onOpenAudit: () => void;
  readonly imagePorts?: EvoworkBridge | undefined;
  readonly studioProject?: string | undefined;
  readonly videoPorts?: EvoworkBridge | undefined;
  readonly onOpenVideoSettings?: (() => void) | undefined;
  readonly computerUse?: ComputerUseStatusView | null | undefined;
  readonly onComputerUseEnabled?: ((enabled: boolean) => void | Promise<void>) | undefined;
  readonly onComputerUseStop?: (() => void) | undefined;
  readonly onComputerUseRevoke?: ((appId?: string) => void | Promise<void>) | undefined;
  readonly onComputerUseSettings?:
    ((permission?: 'accessibility' | 'screenRecording') => void) | undefined;
  readonly onComputerUseRefresh?: (() => void | Promise<void>) | undefined;

  readonly view: MainView;
  readonly enterpriseMode?: boolean | undefined;
  readonly settingsSection: SettingsSection;
  readonly onSettingsSection: (section: SettingsSection) => void;
  readonly modelAccess: ModelAccessView | null;
  readonly workingDirectory?: WorkingDirectoryView | null | undefined;
  readonly workingDirectoryBusy?: boolean | undefined;
  readonly onWorkingDirectory?: ((reset: boolean) => void | Promise<void>) | undefined;
  readonly preferences: PreferencesView | null;
  readonly memory: MemorySettingsView | null;
  readonly appName: string;
  readonly appVersion: string;
  readonly settingsRefusal?: string | undefined;
  readonly probeResult?: string | undefined;
  /**
   * 设置页的所有改动走这**一个**回调，由它统一处理"改完之后怎么更新界面"。
   *
   * 六个动作各自接一条 setState 的话，"改了密钥之后下拉要不要跟着变"这件事
   * 就会在六处各答一次 —— 而它们必须答得一样（设置页与 Composer 用的是同一份目录）。
   */
  readonly onModelAccessAction: (
    run: (bridge: EvoworkBridge) => Promise<ModelAccessMutationResult>,
  ) => Promise<void>;
  readonly onProbe: (modelId: string) => void;
  /**
   * 「测试连接」走**自己的一条路**而不是 `onModelAccessAction`：它不改本机状态，
   * 结果要回到弹窗里那一行（页顶横幅在模态后面，用户看不见）。
   */
  readonly onTestCustomModel: (input: CustomModelTestInput) => Promise<ModelProbeResult>;
  readonly onOpenModelsFolder: () => void;
  readonly onOpenProviderDocs: (provider: string) => void;
  readonly onPreferences: (input: PreferencesInput) => Promise<void>;
  readonly memoryImportRevision: number;
  readonly memoryImportPorts: MemoryImportPorts;
  readonly onImportMemories: () => void;
  readonly onMemorySettings: (input: MemorySettingsInput) => Promise<void>;
  readonly onResetMemories: () => Promise<void>;
  readonly onLogin: (signup?: boolean) => void;
  readonly onLogout: () => void;
  readonly onRevokeDevice: (deviceId: string) => void;
  readonly onOpenAccountWeb: (path: string) => void;
  readonly mobileCompanionStatus?: MobileCompanionStatusView | null | undefined;
  readonly onStartMobilePairing?: (() => Promise<MobilePairingStartResult>) | undefined;
  readonly onConfirmMobilePairing?:
    ((pairingNonce: string, accept: boolean) => Promise<void>) | undefined;
  readonly onRevokePairedMobile?: ((deviceId: string) => Promise<void>) | undefined;
  readonly library: LibraryDataView | null;
  readonly libraryActions?: LibraryActions | undefined;
  readonly onReferenceLibrary: (input: LibraryDocumentInput) => void;
  readonly libraryInitialNav: LibraryNav;
  readonly shares: ShareListView;
  readonly onShareArtifact: (artifactId: string) => void;
  readonly onRevokeShare: (shareId: string) => void;
  readonly onCopyShareLink: (url: string) => void;
  readonly automations: AutomationsDataView | null;
  readonly automationWorkspaces: readonly { readonly id: string; readonly label: string }[];
  readonly automationModels: readonly { readonly id: string; readonly label: string }[];
  readonly onSaveAutomation: (input: AutomationMutationInput) => Promise<boolean>;
  readonly onAutomationStatus: (id: string, status: 'ACTIVE' | 'PAUSED') => Promise<void>;
  readonly onMigrateAutomation: (id: string) => Promise<void>;
  readonly onRunAutomation: (id: string, test: boolean) => Promise<void>;
  readonly audit: AuditDataView | null;
  readonly projects: ProjectsDataView | null;
  readonly activeProjectId: string | null;
  readonly projectDetail: ProjectDetailView | null;
  readonly projectTree: readonly DirEntryView[];
  readonly projectTreeChildren: Readonly<Record<string, readonly DirEntryView[]>>;
  readonly projectMemo: AgentsMemoView;
  readonly projectRefusal: string | undefined;
  readonly onOpenTask: (threadId: string) => void;
  readonly onOpenLibraryRow: (artifactId: string) => void;
  readonly onCloseProject: () => void;
  readonly onOpenProject: (id: string) => void;
  readonly onExpandDir: (path: string) => void;
  readonly onRefreshTree: () => void;
  readonly onOpenProjectFolder: () => void;
  readonly onOpenProjectFolderById: (id: string) => void;
  readonly onNewTaskInProject: () => void;
  readonly onNewTaskInProjectById: (id: string) => void;
  readonly onSaveMemo: (content: string) => Promise<WriteAgentsMemoResult>;
  readonly onOpenAutomation: (id: string) => void;
  readonly onCreateProject: (input: { name: string; path: string }) => void;
  readonly onImportProject: () => void;
  readonly onRenameProject: (input: { id: string; name: string }) => void;
  readonly onRemoveProject: (id: string) => void;
  readonly onPickDirectory: () => Promise<string | undefined>;
  readonly catalog: CatalogDataView | null;
  readonly catalogTab: CatalogTab;
  readonly onCatalogTab: (tab: CatalogTab) => void;
  readonly onOpenHubSettings: () => void;
  readonly catalogRefusal?: string | undefined;
  readonly onInstallSkill: CatalogPageProps['onInstallSkill'];
  readonly onPickSkillFile?: CatalogPageProps['onPickSkillFile'];
  readonly onUninstallSkill: CatalogPageProps['onUninstallSkill'];
  readonly onSetSkillEnabled: CatalogPageProps['onSetSkillEnabled'];
  readonly onAddConnector: CatalogPageProps['onAddConnector'];
  readonly onTrustConnector: CatalogPageProps['onTrustConnector'];
  readonly onAuthorizeConnector: CatalogPageProps['onAuthorizeConnector'];
  readonly onSetConnectorToolPolicy: CatalogPageProps['onSetConnectorToolPolicy'];
  readonly onRemoveConnector: CatalogPageProps['onRemoveConnector'];
  readonly onCreateExpert: CatalogPageProps['onCreateExpert'];
  readonly onUpdateExpertInstructions?: CatalogPageProps['onUpdateExpertInstructions'];
  readonly onReadSkillDetail?: CatalogPageProps['onReadSkillDetail'];
  readonly onRevealSkillPath?: CatalogPageProps['onRevealSkillPath'];
  readonly onRemoveExpert: CatalogPageProps['onRemoveExpert'];
  readonly hubActions?: CatalogHubActions | undefined;
  readonly onHubFetchWhenSignedOut?: ((enabled: boolean) => void | Promise<void>) | undefined;
  /* 在线升级与办公扩展（设置 → 关于与更新） */
  readonly update: UpdateStatusView | null;
  readonly onCheckUpdate: () => void;
  readonly onDownloadUpdate: () => void;
  readonly onCancelUpdateDownload: () => void;
  readonly onUpdateAutoCheck: (enabled: boolean) => Promise<void>;
  readonly onGetUpdateQuitImpact: () => Promise<UpdateQuitImpactView>;
  readonly onQuitAndInstall: () => void;
  readonly runtime: RuntimeStatusView | null;
  readonly runtimeProgress?: RuntimeProgressView | undefined;
  readonly runtimeError?: string | undefined;
  readonly onInstallRuntime: () => void;
  readonly onUsePrompt: (prompt: string, expertId?: string) => void;
  readonly onWriteSkill: () => void;
}) {
  switch (props.view) {
    /*
     * 两处 `as` 是**跨 IPC 的类型收窄**，不是绕过检查。
     *
     * `shared/ipc.ts` 里这些字段是 `string`：那一层是序列化边界，把服务层的字面量
     * 联合重新声明一遍，等于同一组取值在三处各写一份，加一个取值要改三处。
     * 值本身确实来自那些联合（它们从 sqlite 的 TEXT 列原样回来），
     * 而两个页面对**认不出来的取值**都有兜底：资料库的类型筛选不匹配它，
     * 审计页显示原值而不是空白。
     */
    case 'video-studio':
      return (
        <VideoStudioView
          resumeProject={props.studioProject}
          ports={props.videoPorts ?? {}}
          workspacePath={props.workingDirectory?.path ?? null}
          defaultChatModelId={props.agentWorkspaceModelId}
          chatModels={props.agentWorkspaceModels}
          onOpenSettings={props.onOpenVideoSettings}
          onOpenArtifact={(artifactId) => {
            props.onOpenLibraryRow(artifactId);
          }}
        />
      );

    case 'library':
      return (
        <Library
          key={props.libraryInitialNav}
          initialNav={props.libraryInitialNav}
          data={props.library ?? undefined}
          actions={props.libraryActions}
          onReference={props.onReferenceLibrary}
          rows={(props.library?.rows ?? []) as readonly LibraryRow[]}
          {...(props.library?.diskUsage ? { diskUsage: props.library.diskUsage } : {})}
          onOpen={(row) => props.onOpenLibraryRow(row.id)}
          shares={props.shares.rows.map((row) => ({
            id: row.id,
            name: row.name,
            url: row.url,
            expiresLabel: expiresLabelOf(row),
            expiringSoon: row.state === 'expiring-soon',
            accessCount: row.visitCount,
            state: row.state,
            hasPassword: row.hasPassword,
          }))}
          onShare={(row) => props.onShareArtifact(row.id)}
          onRevokeShare={props.onRevokeShare}
          onCopyShareLink={props.onCopyShareLink}
        />
      );

    case 'automations':
      return (
        <AutomationsPage
          rows={props.automations?.automations ?? []}
          runs={props.automations?.runs ?? {}}
          deviceName={props.automations?.deviceName ?? '这台电脑'}
          workspaceOptions={props.automationWorkspaces}
          modelOptions={props.automationModels}
          onOpenTask={props.onOpenTask}
          onSave={(draft, id) => props.onSaveAutomation({ ...draft, ...(id ? { id } : {}) })}
          onStatus={props.onAutomationStatus}
          onMigrate={props.onMigrateAutomation}
          onRun={props.onRunAutomation}
        />
      );

    case 'audit':
      return (
        <AuditPage
          records={(props.audit?.records ?? []) as readonly AuditRow[]}
          retentionDays={props.audit?.retentionDays ?? 90}
          retentionWarningDays={props.audit?.retentionWarningDays ?? 7}
          {...(props.audit?.oldestAt !== undefined ? { oldestAt: props.audit.oldestAt } : {})}
        />
      );

    case 'settings':
      return (
        <SettingsPage
          enterpriseMode={props.enterpriseMode}
          onRegisterLeaveGuard={props.onRegisterLeaveGuard}
          onOpenLibrary={props.onOpenLibrary}
          onOpenAudit={props.onOpenAudit}
          section={props.settingsSection}
          onSection={props.onSettingsSection}
          access={props.modelAccess}
          computerUse={props.computerUse}
          onComputerUseEnabled={props.onComputerUseEnabled}
          onComputerUseStop={props.onComputerUseStop}
          onComputerUseRevoke={props.onComputerUseRevoke}
          onComputerUseSettings={props.onComputerUseSettings}
          onComputerUseRefresh={props.onComputerUseRefresh}
          imagePorts={props.imagePorts}
          videoPorts={props.videoPorts}
          workingDirectory={props.workingDirectory}
          workingDirectoryBusy={props.workingDirectoryBusy}
          onWorkingDirectory={props.onWorkingDirectory}
          preferences={props.preferences}
          memory={props.memory}
          appName={props.appName}
          appVersion={props.appVersion}
          {...(props.settingsRefusal !== undefined ? { refusal: props.settingsRefusal } : {})}
          {...(props.probeResult !== undefined ? { probeResult: props.probeResult } : {})}
          onAddCustomModel={(input) => props.onModelAccessAction((b) => b.addCustomModel(input))}
          onAddCustomModels={(inputs) =>
            props.onModelAccessAction(async (b) => {
              if (b.addCustomModels) return b.addCustomModels({ models: inputs });
              let last: ModelAccessMutationResult | undefined;
              for (const item of inputs) {
                last = await b.addCustomModel(item);
                if (!last.ok) return last;
              }
              return last ?? (await b.getModelAccess());
            })
          }
          onUpdateCustomModel={(input) =>
            props.onModelAccessAction((b) => b.updateCustomModel(input))
          }
          onRemoveCustomModel={(id) =>
            props.onModelAccessAction((b) => b.removeCustomModel({ id }))
          }
          onTestCustomModel={props.onTestCustomModel}
          onOpenModelsFolder={props.onOpenModelsFolder}
          onOpenProviderDocs={props.onOpenProviderDocs}
          onSecretFallback={(accept) =>
            props.onModelAccessAction((b) => b.setSecretFallback({ accept }))
          }
          onProbe={props.onProbe}
          onPreferences={props.onPreferences}
          memoryImportRevision={props.memoryImportRevision}
          memoryImportPorts={props.memoryImportPorts}
          onImportMemories={props.onImportMemories}
          onMemorySettings={props.onMemorySettings}
          onResetMemories={props.onResetMemories}
          onLogin={props.onLogin}
          onLogout={props.onLogout}
          onRevokeDevice={props.onRevokeDevice}
          onOpenAccountWeb={props.onOpenAccountWeb}
          mobileCompanionStatus={props.mobileCompanionStatus}
          onStartMobilePairing={props.onStartMobilePairing}
          onConfirmMobilePairing={props.onConfirmMobilePairing}
          onRevokePairedMobile={props.onRevokePairedMobile}
          hubStatus={props.catalog?.hub?.status}
          onHubFetchWhenSignedOut={props.onHubFetchWhenSignedOut}
          update={props.update}
          onCheckUpdate={props.onCheckUpdate}
          onDownloadUpdate={props.onDownloadUpdate}
          onCancelUpdateDownload={props.onCancelUpdateDownload}
          onUpdateAutoCheck={props.onUpdateAutoCheck}
          onGetUpdateQuitImpact={props.onGetUpdateQuitImpact}
          onQuitAndInstall={props.onQuitAndInstall}
          runtime={props.runtime}
          runtimeProgress={props.runtimeProgress}
          runtimeError={props.runtimeError}
          onInstallRuntime={props.onInstallRuntime}
        />
      );

    case 'projects':
      return props.activeProjectId !== null && props.projectDetail !== null ? (
        <ProjectDetailPage
          detail={props.projectDetail}
          rootEntries={props.projectTree}
          childrenOf={props.projectTreeChildren}
          memo={props.projectMemo}
          onBack={props.onCloseProject}
          onExpand={props.onExpandDir}
          onRefreshTree={props.onRefreshTree}
          onOpenTask={props.onOpenTask}
          onOpenFolder={props.onOpenProjectFolder}
          onNewTaskHere={props.onNewTaskInProject}
          onSaveMemo={props.onSaveMemo}
          onOpenAutomation={props.onOpenAutomation}
        />
      ) : (
        <ProjectsPage
          projects={props.projects?.projects ?? []}
          onCreate={props.onCreateProject}
          onImport={props.onImportProject}
          onRename={props.onRenameProject}
          onRemove={props.onRemoveProject}
          onOpenFolder={(id) => props.onOpenProjectFolderById(id)}
          onNewTaskIn={props.onNewTaskInProjectById}
          onOpenDetail={props.onOpenProject}
          onPickDirectory={props.onPickDirectory}
          {...(props.projectRefusal !== undefined ? { refusal: props.projectRefusal } : {})}
        />
      );

    case 'agents':
      return (
        <AgentWorkspacePage
          actions={props.agentWorkspaceActions}
          models={props.agentWorkspaceModels}
          modelId={props.agentWorkspaceModelId}
          workspaceId={props.agentWorkspaceProjectId}
          projects={props.agentProjects}
          onPickProject={props.onAgentPickProject}
          onConversation={props.onAgentConversation}
          onOpenTask={props.onOpenTask}
          items={props.agentWorkspaceItems}
          onItemsChange={props.onAgentWorkspaceItemsChange}
          onRegisterLeaveGuard={props.onRegisterLeaveGuard}
        />
      );

    case 'catalog':
      return (
        <CatalogPage
          data={props.catalog}
          tab={props.catalogTab}
          onTab={props.onCatalogTab}
          onOpenHubSettings={props.onOpenHubSettings}
          {...(props.catalogRefusal !== undefined ? { refusal: props.catalogRefusal } : {})}
          onInstallSkill={props.onInstallSkill}
          onPickSkillFile={props.onPickSkillFile}
          onUninstallSkill={props.onUninstallSkill}
          onSetSkillEnabled={props.onSetSkillEnabled}
          onAddConnector={props.onAddConnector}
          onTrustConnector={props.onTrustConnector}
          onAuthorizeConnector={props.onAuthorizeConnector}
          onSetConnectorToolPolicy={props.onSetConnectorToolPolicy}
          onRemoveConnector={props.onRemoveConnector}
          onCreateExpert={props.onCreateExpert}
          onUpdateExpertInstructions={props.onUpdateExpertInstructions}
          onReadSkillDetail={props.onReadSkillDetail}
          onRevealSkillPath={props.onRevealSkillPath}
          onRemoveExpert={props.onRemoveExpert}
          hubActions={props.hubActions}
          onPickDirectory={props.onPickDirectory}
          onUsePrompt={props.onUsePrompt}
          onWriteSkill={props.onWriteSkill}
        />
      );

    default:
      return <UnbuiltPage view={props.view} />;
  }
}

/** 02 §1 里已有入口、但页面还没做的那几个。**说清是没做**，不留一个空白主区。 */
const UNBUILT_COPY: Readonly<Record<string, { title: string; hint: string }>> = {
  more: { title: '这里还没有内容', hint: '设置、通知与灵感会陆续放到这里。' },
};

function UnbuiltPage({ view }: { readonly view: MainView }) {
  const copy = UNBUILT_COPY[view] ?? { title: '这个页面还没做好', hint: '' };
  return (
    <div className="ew-page">
      <div className="ew-content-column">
        <EmptyState title={copy.title} hint={copy.hint} />
      </div>
    </div>
  );
}

/**
 * 用户点了之后 IPC 失败时要说出来的那句话。
 * 空 message 或非 Error 时用 fallback，避免 Toast 里出现空白或 `[object Object]`。
 */
/**
 * 回合失败卡上的两层文案：上面一行人话，原文折进「详情」。
 *
 * 起因是 2026-09-27 用户截图里的
 * `stream disconnected before completion: idle timeout waiting for SSE` ——
 * 03 §8 要求不改写、不归类（`connection refused` 与 `401` 是不同的两件事），
 * 于是内核给的原因被原样显示，而面对中文用户它等于什么都没说。
 *
 * 两层同时满足这两件事：**原文一个字都不丢**，只是不再占着那句要给人看的话。
 *
 * **刻意不做翻译表**：把已知英文原因映射成中文读起来更好，但内核的错误文案随上游
 * 一起漂（R2），而一条**翻错的**中文比英文原文更糟 —— 它看起来可信。
 * 判据因此只有一条：原文里有没有中文。我们自己写给用户的（网关那句
 * 「与模型服务的连接中断，重试多次仍未成功。」）是中文，内核与传输层的不是。
 */
export function turnFailureCopy(
  message: string,
  details?: string,
): { readonly text: string; readonly detail?: string } {
  const raw = details ? `${message}（${details}）` : message;
  if (/[\u4e00-\u9fa5]/.test(message)) return { text: raw };
  return {
    text: '这次失败的原因只有技术信息，已折进下面的「详情」。可以先重试；反复出现就换一个模型。',
    detail: raw,
  };
}

/** 流式增量按 id 合并（04 §5.1）。导出是为了单独测"同 id 覆盖、新 id 追加"。 */
export function mergeItem(
  items: readonly RenderItem[],
  incoming: RenderItem,
): readonly RenderItem[] {
  const index = items.findIndex((i) => i.id === incoming.id);
  if (index < 0) return [...items, incoming];
  const next = [...items];
  next[index] = incoming;
  return next;
}

function basename(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
}

/** 重试必须保留原需求的结构化引用；遇到不能无损重建的输入时明确拒绝自动重放。 */
export function lastUserMessageRequest(
  items: readonly RenderItem[],
): { readonly text: string; readonly references: readonly ComposerReferenceView[] } | undefined {
  for (const item of [...items].reverse()) {
    if (item.type !== 'userMessage' || !Array.isArray(item.content)) continue;
    const texts: string[] = [];
    const references: ComposerReferenceView[] = [];
    let unsupported = false;
    for (const raw of item.content as readonly Record<string, unknown>[]) {
      if (raw.type === 'text' && typeof raw.text === 'string') texts.push(raw.text);
      else if (
        raw.type === 'mention' &&
        typeof raw.name === 'string' &&
        typeof raw.path === 'string'
      )
        references.push({ type: 'mention', name: raw.name, path: raw.path });
      else if (raw.type === 'skill' && typeof raw.name === 'string' && typeof raw.path === 'string')
        references.push({ type: 'skill', name: raw.name, path: raw.path });
      else if (raw.type === 'localImage' && typeof raw.path === 'string')
        references.push({ type: 'localImage', name: basename(raw.path), path: raw.path });
      else unsupported = true;
    }
    const text = texts.join('\n').trim();
    if (!unsupported && (text || references.length > 0)) return { text, references };
    if (unsupported) return undefined;
  }
  return undefined;
}

/** 兼容只需要摘要文本的调用点；真正的重试走 `lastUserMessageRequest`。 */
export function lastUserMessageText(items: readonly RenderItem[]): string | undefined {
  return lastUserMessageRequest(items)?.text || undefined;
}

/**
 * 文本里的可见 token 是结构化引用的删除手柄：用户删掉 `@文件` / `/技能` 后，
 * 对应引用也必须消失，不能继续在后台悄悄发送。
 */
export function reconcileComposerReferences(
  value: string,
  references: readonly ComposerReferenceView[],
  candidates: readonly { readonly path?: string | undefined; readonly label: string }[],
): readonly ComposerReferenceView[] {
  return references.filter((reference) => {
    if (reference.type !== 'mention' && reference.type !== 'skill') return true;
    const candidate = candidates.find((item) => item.path === reference.path);
    const labels = new Set([reference.name, candidate?.label].filter(Boolean) as string[]);
    return [...labels].some((label) =>
      reference.type === 'skill'
        ? hasVisibleReferenceToken(value, skillToken(label)) ||
          hasVisibleReferenceToken(value, `$${label}`)
        : hasVisibleReferenceToken(value, `@${label}`),
    );
  });
}

function hasVisibleReferenceToken(value: string, token: string): boolean {
  let offset = value.indexOf(token);
  while (offset >= 0) {
    const next = value[offset + token.length];
    if (next === undefined || /\s|[.,!?;:，。！？；：、）)\]}]/u.test(next)) return true;
    offset = value.indexOf(token, offset + token.length);
  }
  return false;
}

/**
 * 打开任务时：权威历史是顺序真源，当场的流式条目叠上去。
 *
 * 只替换会丢掉 list 发出之后才到的增量；只追加会让历史永远出不来。
 * 历史里没有、live 里有的（刚发出去的那一句）接到末尾。
 */
export function applyHistory(
  live: readonly RenderItem[],
  history: readonly RenderItem[],
): readonly RenderItem[] {
  const liveById = new Map(live.map((item) => [item.id, item]));
  const historyIds = new Set(history.map((item) => item.id));
  const merged = history.map((item) => {
    const fromLive = liveById.get(item.id);
    return fromLive === undefined ? item : (mergeItem([item], fromLive)[0] ?? fromLive);
  });
  return [...merged, ...live.filter((item) => !historyIds.has(item.id))];
}

function changedFilesFromUnifiedDiff(diff: string): readonly ChangedFile[] {
  if (!diff) return [];
  const sections = diff.split(/(?=^diff --git )/m).filter(Boolean);
  return sections.flatMap((section) => {
    const gitHeader = section.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    const plusHeader = section.match(/^\+\+\+ (?:b\/)?(.+)$/m);
    const path = gitHeader?.[2] ?? plusHeader?.[1];
    if (!path || path === '/dev/null') return [];
    let added = 0;
    let removed = 0;
    for (const line of section.split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
      if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
    }
    return [{ path, added, removed, diff: section }];
  });
}

/** 仅作展示分组：读文件的真实路径与权限仍由宿主核验。 */
function changePathKey(path: string, cwd?: string): string {
  const slashPath = path.replaceAll('\\', '/');
  const absolute = /^(?:\/|[A-Za-z]:\/)/.test(slashPath);
  const joined = !absolute && cwd ? `${cwd.replaceAll('\\', '/')}/${slashPath}` : slashPath;
  const prefix = joined.startsWith('//') ? '//' : joined.startsWith('/') ? '/' : '';
  const segments: string[] = [];
  for (const segment of joined.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      const last = segments.at(-1);
      if (last && last !== '..' && !/^[A-Za-z]:$/.test(last)) segments.pop();
      else if (!prefix && !/^[A-Za-z]:/.test(joined)) segments.push(segment);
    } else segments.push(segment);
  }
  return prefix + segments.join('/');
}

/**
 * 把时间线里的 FileChange 投影成完整变更视图。
 * 指定 turnId 时只看该回合，优先展示内核聚合的净差异。
 * 没有聚合快照时按发生顺序保留各次补丁，累计编辑量不冒充净增删行数。
 */
export function changedFilesFromItems(
  items: readonly RenderItem[],
  turnId?: string,
  aggregateDiff?: string,
  cwd?: string,
): readonly ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  const diffs = new Map<string, string[]>();
  for (const item of items) {
    if (item.type !== 'fileChange' || !Array.isArray(item.changes)) continue;
    if (turnId !== undefined && item._turnId !== turnId) continue;
    const itemDiff = typeof item.diff === 'string' ? item.diff : '';
    for (const raw of item.changes as readonly Record<string, unknown>[]) {
      if (typeof raw.path !== 'string' || raw.path === '') continue;
      const key = changePathKey(raw.path, cwd);
      const previous = files.get(key);
      const diff = typeof raw.diff === 'string' ? raw.diff : itemDiff;
      const history = diffs.get(key) ?? [];
      if (diff) history.push(diff);
      diffs.set(key, history);
      files.set(key, {
        ...previous,
        path: previous?.path ?? raw.path,
        added: (previous?.added ?? 0) + (typeof raw.added === 'number' ? raw.added : 0),
        removed: (previous?.removed ?? 0) + (typeof raw.removed === 'number' ? raw.removed : 0),
        diff:
          history.length > 1
            ? history.map((patch, index) => `第 ${index + 1} 次变更\n${patch}`).join('\n\n')
            : (history[0] ?? ''),
        diffMode: 'history',
        ...(typeof raw.kind === 'string' ? { kind: raw.kind } : {}),
        ...(raw.outsideWorkspace === true ? { outsideWorkspace: true } : {}),
      });
    }
  }
  if (aggregateDiff !== undefined) {
    // 聚合快照是完整净差异；不能把已恢复原文的文件从局部历史里补回来。
    return changedFilesFromUnifiedDiff(aggregateDiff).map((file) => {
      const existing = files.get(changePathKey(file.path, cwd));
      return { ...existing, ...file, path: existing?.path ?? file.path, diffMode: 'net' };
    });
  }
  return [...files.values()];
}

/**
 * 「我分享的」那一列的文案。
 *
 * 已撤销 / 已过期说的是**结果**而不是剩余时间 —— 一条已经失效的链接旁边写着
 * "还有 3 小时"是这一页最容易出的错。
 */
function expiresLabelOf(row: ShareListView['rows'][number]): string {
  if (row.state === 'revoked') return '已撤销';
  if (row.state === 'expired') return '已过期';
  const left = row.expiresAt - Date.now();
  const hours = Math.floor(left / 3_600_000);
  if (hours >= 24) return `还有 ${Math.floor(hours / 24)} 天`;
  if (hours >= 1) return `还有 ${hours} 小时`;
  return `不到 1 小时`;
}
