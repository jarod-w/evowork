/**
 * 手机端全 11 屏（原型 10 屏 + 扫码配对屏）纯函数 View-Model 构建层（28 篇 §5）。
 *
 * 将 `MobileAppState` 投影为 React Native 页面可直接渲染的文案、徽标、禁用态与操作按钮模型：
 *   - 零 `node:*`、零 `Buffer`、零平台硬编码；
 *   - 作为 iOS 与 Android 共享的单一 UI 文案与交互规则真源，可脱离模拟器全量单测。
 */
import type {
  FormFieldSource,
  MobileTaskStatus,
  RecognitionRoute,
} from '@evowork/mobile-protocol/client';

import {
  filterMobileTasks,
  HOME_SUGGESTIONS,
  type MobileAppState,
  type MobileTab,
} from '../state/mobile-store.js';

export interface TabBarItemModel {
  readonly id: MobileTab;
  readonly label: string;
  readonly active: boolean;
  readonly badgeCount: number;
}

export const FIELD_SOURCE_LABEL: Readonly<Record<FormFieldSource, string>> = Object.freeze({
  extracted: '识别',
  inferred: '推断',
  needs_review: '需核对',
  missing: '需要你填写',
});

export const TASK_STATUS_LABEL: Readonly<Record<MobileTaskStatus, string>> = Object.freeze({
  waiting_approval: '待你确认',
  running: '执行中',
  completed: '已完成',
  failed: '执行失败',
  stopped: '已停止',
  paused: '等待你的指示',
  budget_exhausted: '预算耗尽，已暂停',
});

export const RECOGNITION_ROUTE_NOTICE: Readonly<Record<RecognitionRoute, string>> = Object.freeze({
  vision:
    '照片会原样发送给模型。敏感数据保护不检查图片内容，照片里的身份证号、银行卡号不会被替换。',
  local_ocr_no_vision:
    '当前模型不支持读图，已改用本地 OCR。手写内容和印章可能识别不出，会标为“需核对”。',
  local_ocr_blocked_images:
    '组织的数据保护策略不允许向模型发送图片，已改用本地 OCR。照片留在电脑上，识别出的文字按规则替换敏感信息后再发给模型。',
});

export function buildTabBarModel(state: MobileAppState): readonly TabBarItemModel[] {
  const unreadInbox = state.inbox.filter((i) => !i.read).length;
  const pendingTasks = state.tasks.filter((t) => t.status === 'waiting_approval').length;
  return [
    { id: 'home', label: '首页', active: state.activeTab === 'home', badgeCount: 0 },
    { id: 'tasks', label: '任务', active: state.activeTab === 'tasks', badgeCount: pendingTasks },
    { id: 'inbox', label: '收件箱', active: state.activeTab === 'inbox', badgeCount: unreadInbox },
    { id: 'me', label: '我的', active: state.activeTab === 'me', badgeCount: 0 },
  ];
}

export function buildHomeScreenModel(state: MobileAppState) {
  const desktop = state.pairedDesktops.find((d) => d.desktopDeviceId === state.selectedDesktopId);
  const online =
    state.transportState === 'connected' &&
    state.selectedDesktopId !== null &&
    state.onlineDesktopIds.includes(state.selectedDesktopId);
  const projectLabel =
    state.selectedProjectId && state.capabilities
      ? (state.capabilities.projects.find((p) => p.id === state.selectedProjectId)?.name ??
        '不使用项目')
      : '不使用项目';

  return {
    desktopName: desktop?.desktopName ?? '未绑定电脑',
    desktopOnline: online,
    offlineBanner: !desktop
      ? '尚未绑定执行电脑，请先前往「我的」扫码绑定。'
      : !online && state.enterpriseDesktopId === desktop.desktopDeviceId
        ? '电脑正在使用企业工作台，切回个人模式后将恢复连接。'
        : !online
          ? `${desktop.desktopName} 当前离线，暂时无法发起任务（不排队等待）。`
          : null,
    projectLabel,
    approvalPolicyLabel: '请求批准' as const,
    attachmentCount: state.composerAttachmentIds.length,
    canSend: online && state.composerDraft.trim().length > 0,
    dictating: state.dictating,
    suggestions: HOME_SUGGESTIONS,
    plusSheetActions: [
      { id: 'capture' as const, label: '拍照' },
      { id: 'album' as const, label: '从相册选择' },
      { id: 'file' as const, label: '文件（请在电脑上操作）', disabled: true },
    ],
  };
}

export function buildConfirmScreenModel(state: MobileAppState) {
  const route: RecognitionRoute = state.capabilities?.recognitionRoute ?? 'vision';
  const templates = [
    { id: 'auto', label: '自动判断' },
    ...(state.capabilities?.availableForms ?? []).map((f) => ({ id: f.id, label: f.title })),
    { id: 'attachment_only', label: '不填表，作为附件' },
  ];
  const selectedForm = state.capabilities?.availableForms.find(
    (f) => f.id === state.selectedFormTemplateId,
  );
  const templateHint =
    state.selectedFormTemplateId === 'auto'
      ? '模型先判断单据类型并推荐表单，你确认后才开始填写'
      : state.selectedFormTemplateId === 'attachment_only'
        ? '照片放进输入框，和你的问题一起发送'
        : selectedForm
          ? `来自技能“${selectedForm.skillTitle}” · ${selectedForm.fields.length} 个字段，其中 ${selectedForm.fields.filter((x) => x.required).length} 个必填`
          : '';

  return {
    pageCount: state.stagedPages.length,
    templates,
    selectedTemplateId: state.selectedFormTemplateId,
    templateHint,
    recognitionRoute: route,
    routeNotice: RECOGNITION_ROUTE_NOTICE[route],
    addToLibrary: state.addToLibrary,
    primaryButtonLabel:
      state.selectedFormTemplateId === 'attachment_only' ? '添加到输入框' : '开始识别',
  };
}

export function buildFormScreenModel(state: MobileAppState) {
  const form = state.activeForm;
  if (!form) return null;
  const fieldRows = form.template.fields.map((spec) => {
    const actual = form.fields.find((f) => f.key === spec.key);
    const source: FormFieldSource = actual?.source ?? 'missing';
    const warn = source === 'needs_review' || (spec.required && !(actual?.value.trim() ?? ''));
    return {
      key: spec.key,
      label: spec.label,
      required: spec.required,
      monospace: spec.monospace === true,
      value: actual?.value ?? '',
      source,
      sourceLabel: FIELD_SOURCE_LABEL[source],
      warn,
      canPeekOriginal: source !== 'missing',
      peeking: form.peekFieldKey === spec.key,
    };
  });

  const confirmedCount = fieldRows.filter((r) => !r.warn && r.value.trim().length > 0).length;
  const blocking = form.validation.blockingCount;
  const alternativeTemplates = (state.capabilities?.availableForms ?? [])
    .filter((f) => f.id !== form.template.id)
    .map((f) => ({ id: f.id, title: f.title }));

  return {
    title: form.template.title,
    autoMatched: form.autoMatched,
    alternativeTemplates,
    pageCount: form.pageCount,
    confirmedCount,
    totalFields: fieldRows.length,
    fieldRows,
    validationIssues: form.validation.issues,
    canSubmit: form.validation.canSubmit && form.stage === 'edit',
    submitLabel:
      blocking > 0
        ? `还有 ${blocking} 项需要处理`
        : `确认并写入${form.template.target.path ?? form.template.title}`,
    stage: form.stage,
    targetSummary: form.targetSummary,
    peekCrop: form.peekCrop,
  };
}

export function buildTasksScreenModel(state: MobileAppState) {
  const rows = filterMobileTasks(state.tasks, state.taskFilter).map((t) => ({
    ...t,
    statusLabel: `${TASK_STATUS_LABEL[t.status]}${t.isAutomation ? ' · 自动化' : ''}`,
    highlight: t.status === 'waiting_approval' || t.status === 'budget_exhausted',
  }));
  return {
    filter: state.taskFilter,
    filters: [
      { id: 'all' as const, label: '全部' },
      { id: 'running' as const, label: '执行中' },
      { id: 'waiting_approval' as const, label: '待确认' },
      { id: 'completed' as const, label: '已完成' },
    ],
    rows,
  };
}

export function buildMeScreenModel(state: MobileAppState) {
  const devices = state.pairedDesktops.map((d) => ({
    ...d,
    online:
      state.transportState === 'connected' && state.onlineDesktopIds.includes(d.desktopDeviceId),
    selected: d.desktopDeviceId === state.selectedDesktopId,
  }));
  const used = state.usage?.usedTokens ?? 0;
  const limit = state.usage?.limitTokens ?? 0;
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return {
    devices,
    automations: state.automations,
    usage: {
      usedTokens: used,
      limitTokens: limit,
      percent,
    },
  };
}
