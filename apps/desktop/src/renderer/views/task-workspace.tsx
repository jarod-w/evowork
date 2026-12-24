/**
 * 任务工作台（04）—— 三栏，M2 的主体，也是产品使用时长最集中的页面。
 *
 * ```
 * ┌──────────┬────────────────────────────────┬──────────────────┐
 * │ 侧边栏    │ 对话区                          │ 结果区（可折叠）  │
 * │ 275      │ flex · 内容列 768 居中           │ 42% · 420–720     │
 * └──────────┴────────────────────────────────┴──────────────────┘
 * ```
 *
 * 四条来自文档的布局与行为约束：
 *
 * 1. **有结果时默认显示**（`⌘I` 切换），用户手动收起后不再被内容变化抢开；
 *    普通文件变更不会机械地抢开面板（类 ChatGPT UI 方案 C4）。
 * 2. **自动滚动只在用户已在底部时跟随**；用户上滑后停止跟随并显示「↓ 有新内容」（04 §5.1）。
 * 3. **状态不能只读 `ThreadStatus`**（04 §3.2 / F7）—— 状态由适配层的投影表给出，
 *    这里只渲染。
 * 4. **审批卡内联在时间线上**（不是模态），同时顶部有 `z-400` 吸顶条（04 §5.3 / 10 §3.5）。
 */
import { LAYOUT } from '@evowork/tokens';
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import {
  activityIcon,
  activityKinds,
  activityState,
  describeActivity,
} from '../../shared/activity.js';
import type {
  FilePreviewView,
  SessionTokenUsageView,
  TaskGoalView,
  TaskResultsView,
  TurnView,
} from '../../shared/ipc.js';
import { webSourcesByItem, type WebSource } from '../../shared/web-sources.js';

import { GOAL_STATUS_LABELS } from '../../shared/goal-command.js';
import {
  ApprovalCard,
  PendingApprovalBar,
  type ApprovalDecision,
  type ApprovalViewModel,
} from '../components/approval-card.js';
import {
  ItemRenderer,
  type ItemRenderContext,
  type RenderItem,
} from '../components/item-renderers.js';
import { renderIcon } from '../components/icons.js';
import {
  ArtifactOpenMenu,
  Menu,
  Popover,
  type ArtifactOpenActions,
  type MenuItemSpec,
} from '../components/menu.js';
import {
  Badge,
  Banner,
  EmptyState,
  PillButton,
  SegmentedControl,
  StatusDot,
} from '../components/primitives.js';

/** 与 `@evowork/store` 的 `DerivedStatus` 对应（不 import 是为了让渲染层不依赖服务层类型）。 */
export type TaskStatus =
  'running' | 'pending' | 'planning' | 'completed' | 'failed' | 'interrupted' | 'archived' | 'idle';

/** 01 §6.1 的状态视觉规范。「待你确认」用第二人称，因为它要求用户行动。 */
export const STATUS_VIEW: Readonly<
  Record<
    TaskStatus,
    {
      label: string;
      badge: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
      tone: 'accent' | 'info' | 'warning' | 'danger' | 'muted';
      breathing: boolean;
    }
  >
> = Object.freeze({
  running: { label: '进行中', badge: 'success', tone: 'accent', breathing: true },
  planning: { label: '规划中', badge: 'info', tone: 'info', breathing: false },
  pending: { label: '待你确认', badge: 'warning', tone: 'warning', breathing: true },
  completed: { label: '已完成', badge: 'neutral', tone: 'muted', breathing: false },
  failed: { label: '失败', badge: 'danger', tone: 'danger', breathing: false },
  // 04 §2.2：清单没有这一态但用户会遇到 —— 映射到"已完成"会误导，映射到"失败"会让人以为出错
  interrupted: { label: '已中断，可继续', badge: 'neutral', tone: 'muted', breathing: false },
  archived: { label: '已归档', badge: 'neutral', tone: 'muted', breathing: false },
  idle: { label: '还没有开始', badge: 'neutral', tone: 'muted', breathing: false },
});

export type ResultPane = 'artifacts' | 'files' | 'changes' | 'browser' | 'skill';

const RESULT_TABS = [
  { id: 'skill', label: '技能草稿' },
  { id: 'artifacts', label: '产物' },
  { id: 'files', label: '文件' },
  { id: 'changes', label: '变更' },
  { id: 'browser', label: '浏览器' },
] as const;

const ARTIFACT_TYPE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  document: '文档',
  spreadsheet: '表格',
  presentation: '幻灯片',
  pdf: 'PDF',
  chart: '图表',
  image: '图片',
  video: '视频',
  data: '数据',
  archive: '压缩包',
  webpage: '网页',
});

function artifactFormatLabel(artifact: {
  readonly name: string;
  readonly artifactType: string;
}): string {
  const ext = artifact.name.includes('.')
    ? artifact.name.split('.').at(-1)?.toLowerCase()
    : undefined;
  switch (ext) {
    case 'xlsx':
    case 'xls':
      return 'Excel';
    case 'csv':
      return 'CSV';
    case 'docx':
    case 'doc':
      return 'Word';
    case 'pptx':
    case 'ppt':
      return 'PPT';
    case 'pdf':
      return 'PDF';
    case 'mp4':
    case 'm4v':
      return 'MP4';
    case 'webm':
      return 'WebM';
    case 'mov':
      return 'MOV';
    default:
      return ARTIFACT_TYPE_LABEL[artifact.artifactType] ?? artifact.artifactType;
  }
}

function artifactIconName(artifact: {
  readonly name: string;
  readonly artifactType: string;
}): string {
  const ext = artifact.name.includes('.')
    ? artifact.name.split('.').at(-1)?.toLowerCase()
    : undefined;
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv' || artifact.artifactType === 'spreadsheet')
    return 'spreadsheet';
  if (ext === 'pptx' || ext === 'ppt' || artifact.artifactType === 'presentation')
    return 'presentation';
  if (artifact.artifactType === 'image') return 'image';
  if (
    artifact.artifactType === 'video' ||
    ext === 'mp4' ||
    ext === 'm4v' ||
    ext === 'webm' ||
    ext === 'mov'
  )
    return 'video';
  if (artifact.artifactType === 'chart') return 'pie-chart';
  return 'file-text';
}

function isVideoArtifact(artifact: {
  readonly name: string;
  readonly artifactType: string;
}): boolean {
  if (artifact.artifactType === 'video') return true;
  const ext = artifact.name.includes('.')
    ? artifact.name.split('.').at(-1)?.toLowerCase()
    : undefined;
  return ext === 'mp4' || ext === 'm4v' || ext === 'webm' || ext === 'mov';
}

function TimelineVideoCard({
  artifact,
  onOpenArtifact,
  onLoadArtifactPreview,
  artifactOpenActions,
}: {
  readonly artifact: TimelineArtifact;
  readonly onOpenArtifact?: ((id: string) => void) | undefined;
  readonly onLoadArtifactPreview?: ((id: string) => Promise<FilePreviewView>) | undefined;
  readonly artifactOpenActions?: ArtifactOpenActions | undefined;
}) {
  const [mediaUrl, setMediaUrl] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(Boolean(onLoadArtifactPreview));
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!onLoadArtifactPreview) {
      setMediaUrl(undefined);
      setLoading(false);
      setErrorMessage(undefined);
      return;
    }
    let active = true;
    setLoading(true);
    setErrorMessage(undefined);
    void onLoadArtifactPreview(artifact.id)
      .then((preview) => {
        if (!active) return;
        if (preview.kind === 'video' && preview.content) {
          setMediaUrl(preview.content);
          setErrorMessage(undefined);
        } else {
          setMediaUrl(undefined);
          setErrorMessage(preview.message ?? '暂不支持内嵌播放，可在结果区或系统应用中打开。');
        }
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setMediaUrl(undefined);
        setErrorMessage('视频预览加载失败，可在结果区或系统应用中打开。');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [artifact.id, artifact.version, onLoadArtifactPreview]);

  return (
    <div
      className="ew-timeline-artifact ew-timeline-video-card"
      role="group"
      aria-label={`任务产物：${artifact.name}`}
    >
      <div className="ew-timeline-video-head">
        <button
          type="button"
          className="ew-timeline-artifact-main"
          onClick={() => onOpenArtifact?.(artifact.id)}
        >
          <span
            className="ew-timeline-artifact-badge"
            data-artifact-type="video"
            aria-hidden="true"
          >
            {renderIcon('video')}
          </span>
          <span className="ew-timeline-artifact-info">
            <strong>{artifact.name}</strong>
            <span className="ew-timeline-artifact-kind">
              {artifactFormatLabel(artifact)} · 版本 {artifact.version} · 在结果区打开
            </span>
          </span>
        </button>
        <ArtifactOpenMenu
          artifactId={artifact.id}
          artifactName={artifact.name}
          actions={{
            ...artifactOpenActions,
            onOpenPreview: onOpenArtifact,
            onOpenFile:
              artifactOpenActions?.onOpenFile ??
              (onOpenArtifact ? (id) => onOpenArtifact(id) : undefined),
          }}
        />
      </div>
      {mediaUrl && !errorMessage ? (
        <div className="ew-timeline-video-body">
          <video
            className="ew-timeline-video-player"
            src={mediaUrl}
            controls
            preload="metadata"
            playsInline
            aria-label={`视频播放：${artifact.name}`}
            onError={() => setErrorMessage('当前视频编码暂不支持内嵌播放，可以用系统应用打开。')}
          />
        </div>
      ) : loading ? (
        <p className="ew-timeline-video-status" role="status">
          正在加载视频预览…
        </p>
      ) : errorMessage ? (
        <div className="ew-timeline-video-status" role="alert">
          <span>{errorMessage}</span>
          {artifactOpenActions?.onOpenFile ? (
            <button
              type="button"
              className="ew-pill-button"
              onClick={() => artifactOpenActions.onOpenFile?.(artifact.id)}
            >
              用系统应用打开
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 会被收进回合过程区的协议条目。未知类型故意不在这里：上游新增 item
 * 时仍要直接露出「新类型事件」这一行，否则 R2 的防线会被外层折叠悄悄吃掉。
 */
export const PROCESS_ITEM_TYPES = Object.freeze(
  new Set([
    'commandExecution',
    'mcpToolCall',
    'dynamicToolCall',
    'functionCallOutput',
    'webSearch',
    'imageView',
    'sleep',
    'subAgentActivity',
    'collabAgentToolCall',
  ]),
);

type TimelineArtifact = Omit<TaskResultsView['artifacts'][number], 'path'> & {
  readonly path?: string | undefined;
};

/** 卡片跟随生成回合的最后一条消息。先在完整历史定位，再分页，避免旧卡片跳到新回合。 */
function artifactsByLastItem(
  items: readonly RenderItem[],
  turns: readonly TurnView[],
  artifacts: readonly TimelineArtifact[],
) {
  const groups = new Map<string, TimelineArtifact[]>();
  const last = items.at(-1);
  if (!last || !artifacts.length) return groups;
  const lastByTurn = new Map<string, string>();
  for (const item of items) {
    if (typeof item._turnId === 'string') lastByTurn.set(item._turnId, item.id);
  }
  for (const artifact of artifacts) {
    // 旧索引没有回合编号，按产物创建时已经开始的最近一个回合定位。
    const { createdAt } = artifact;
    const turnId =
      artifact.turnId ??
      (createdAt === undefined
        ? undefined
        : turns.findLast((turn) => turn.startedAtMs !== undefined && turn.startedAtMs <= createdAt)
            ?.id);
    const anchor = (turnId && lastByTurn.get(turnId)) || last.id;
    const group = groups.get(anchor);
    if (group) group.push(artifact);
    else groups.set(anchor, [artifact]);
  }
  return groups;
}

export interface TurnGroupingOptions {
  readonly reasoningAvailable: boolean;
  readonly hidePolicyPrompts?: boolean | undefined;
}

export type TimelineBlock =
  | { readonly kind: 'item'; readonly item: RenderItem }
  | {
      readonly kind: 'turn';
      readonly key: string;
      readonly turnId?: string | undefined;
      readonly turn?: TurnView | undefined;
      readonly status: TurnView['status'];
      /** 排在过程区之前的独立条目（如未知事件或前置分隔线）。 */
      readonly leadingItems: readonly RenderItem[];
      /** 收纳进回合状态条的完整过程轨迹（深度思考 + 中间说明 + 工具调用，保持到达顺序）。 */
      readonly processItems: readonly RenderItem[];
      /** 折叠态下直接可见的最终回复与结论性卡片（文件变更、生成图片、计划、未知事件等）。 */
      readonly resultItems: readonly RenderItem[];
    };

function isProcessToolItem(item: RenderItem): boolean {
  if (
    item.type === 'mcpToolCall' &&
    (item.server === 'image_generation' || item.server === 'video_generation')
  )
    return false;
  return PROCESS_ITEM_TYPES.has(item.type);
}

function isCoreProcessItem(item: RenderItem, options: TurnGroupingOptions): boolean {
  if (isProcessToolItem(item)) return true;
  if (item.type === 'reasoning') return options.reasoningAvailable;
  if (item.type === 'hookPrompt') return !options.hidePolicyPrompts;
  return false;
}

function isHiddenItem(item: RenderItem, options: TurnGroupingOptions): boolean {
  if (item.type === 'reasoning' && !options.reasoningAvailable) return true;
  if (item.type === 'hookPrompt' && options.hidePolicyPrompts) return true;
  return false;
}

function inferTurnStatus(items: readonly RenderItem[], turn?: TurnView): TurnView['status'] {
  if (turn) return turn.status;
  if (
    items.some(
      (item) =>
        (isProcessToolItem(item) &&
          (activityState(item) === 'running' || activityState(item) === 'pending')) ||
        ((item.type === 'reasoning' || item.type === 'agentMessage') && item.completed === false),
    )
  )
    return 'inProgress';
  if (items.some((item) => item.interrupted === true || item.status === 'interrupted'))
    return 'interrupted';
  return 'completed';
}

/**
 * 将单个回合的助手侧条目划分为「前置条目 / 可折叠过程轨迹 / 最终结果与结论性卡片」。
 *
 * - 显式 `phase === 'commentary'` 进过程区，`phase === 'final_answer'` 留最终结果；
 * - 无 `phase` 时（国内 Chat Completions 网关常态），排在最后一个过程项之前的说明进过程区，
 *   其后的尾部 `agentMessage` 留作最终结果；无过程项的纯问答全部直接展示。
 * - `fileChange`、`imageGeneration`、图片 MCP 卡、`plan`、分隔线与未知事件绝不收进过程区。
 */
export function partitionTurnItems(
  items: readonly RenderItem[],
  options: TurnGroupingOptions,
  status: TurnView['status'] = 'completed',
): {
  readonly leadingItems: readonly RenderItem[];
  readonly processItems: readonly RenderItem[];
  readonly resultItems: readonly RenderItem[];
} {
  const visible = items.filter((item) => !isHiddenItem(item, options));
  const isProcessBoundary = (item: RenderItem): boolean =>
    isCoreProcessItem(item, options) ||
    (item.type === 'agentMessage' && item.phase === 'commentary');

  const firstProcessIndex = visible.findIndex(isProcessBoundary);
  if (firstProcessIndex === -1) {
    return { leadingItems: [], processItems: [], resultItems: visible };
  }
  let lastProcessIndex = firstProcessIndex;
  for (let index = visible.length - 1; index > firstProcessIndex; index -= 1) {
    const candidate = visible[index];
    if (candidate && isProcessBoundary(candidate)) {
      lastProcessIndex = index;
      break;
    }
  }

  const hasFinalAnswer = visible.some(
    (item, index) =>
      item.type === 'agentMessage' &&
      (item.phase === 'final_answer' || (item.phase !== 'commentary' && index > lastProcessIndex)),
  );

  const leadingItems: RenderItem[] = [];
  const processItems: RenderItem[] = [];
  const resultItems: RenderItem[] = [];

  for (let index = 0; index < visible.length; index += 1) {
    const item = visible[index];
    if (!item) continue;
    if (isCoreProcessItem(item, options)) {
      processItems.push(item);
      continue;
    }
    if (item.type === 'agentMessage') {
      if (item.phase === 'final_answer') {
        resultItems.push(item);
      } else if (item.phase === 'commentary') {
        processItems.push(item);
      } else if (index < lastProcessIndex) {
        // 无 phase 标记时，仅当存在后续最终回复或回合仍在运行/异常时才收入过程区；
        // 若已完成回合只有这一条前置正文，保留在外部避免完成态一片空白。
        if (hasFinalAnswer || status !== 'completed') {
          processItems.push(item);
        } else if (index < firstProcessIndex) {
          leadingItems.push(item);
        } else {
          resultItems.push(item);
        }
      } else {
        resultItems.push(item);
      }
      continue;
    }
    // 结论性卡片与未知事件保持在折叠区外可见（R2 防线）。
    if (index < firstProcessIndex) leadingItems.push(item);
    else resultItems.push(item);
  }

  return { leadingItems, processItems, resultItems };
}

/**
 * 按回合组织时间线（04 §5.1「结果优先、过程可查」）：
 * 用户消息独立成行；同回合内的助手过程项收纳进回合状态条，结论性卡片与最终回复留在外面。
 */
export function groupTimelineTurns(
  items: readonly RenderItem[],
  turns: readonly TurnView[] = [],
  options: TurnGroupingOptions = { reasoningAvailable: true },
): readonly TimelineBlock[] {
  const turnsById = new Map(turns.map((turn) => [turn.id, turn]));
  const blocks: TimelineBlock[] = [];
  let bucket: { turnId?: string | undefined; items: RenderItem[] } | undefined;

  const flushBucket = (): void => {
    if (!bucket || bucket.items.length === 0) {
      bucket = undefined;
      return;
    }
    const { turnId, items: bucketItems } = bucket;
    const turn = turnId ? turnsById.get(turnId) : undefined;
    const status = inferTurnStatus(bucketItems, turn);
    const partitioned = partitionTurnItems(bucketItems, options, status);
    blocks.push({
      kind: 'turn',
      key: turnId ? `turn:${turnId}` : `anon:${bucketItems[0]?.id ?? blocks.length}`,
      turnId,
      turn,
      status,
      ...partitioned,
    });
    bucket = undefined;
  };

  for (const item of items) {
    if (item.type === 'userMessage') {
      flushBucket();
      blocks.push({ kind: 'item', item });
      const turnId = typeof item._turnId === 'string' ? item._turnId : undefined;
      if (
        turnId &&
        !items.some(
          (candidate) => candidate._turnId === turnId && candidate.type !== 'userMessage',
        ) &&
        items.findLast((candidate) => candidate._turnId === turnId)?.id === item.id
      ) {
        const turn = turnsById.get(turnId);
        if (turn) {
          blocks.push({
            kind: 'turn',
            key: `turn:${turnId}`,
            turnId,
            turn,
            status: turn.status,
            leadingItems: [],
            processItems: [],
            resultItems: [],
          });
        }
      }
      continue;
    }

    const turnId = typeof item._turnId === 'string' ? item._turnId : undefined;
    if (bucket && bucket.turnId === turnId) {
      bucket.items.push(item);
    } else {
      flushBucket();
      bucket = { turnId, items: [item] };
    }
  }
  flushBucket();
  return blocks;
}

export interface ProcessSummary {
  readonly label: string;
  readonly status: '进行中' | '已完成' | '失败' | '已中断' | '需要你处理';
  readonly detail?: string | undefined;
}

export function summarizeProcess(items: readonly RenderItem[]): ProcessSummary {
  const states = items.map(activityState);
  const status = states.includes('pending')
    ? '需要你处理'
    : states.includes('running')
      ? '进行中'
      : states.includes('interrupted')
        ? '已中断'
        : '已完成';
  const failed = states.filter((state) => state === 'failed').length;
  const kinds = [...new Set(items.flatMap(activityKinds))];
  return {
    label: `${status === '进行中' ? '正在' : status === '需要你处理' ? '待确认：' : status === '已中断' ? '已中断：' : '已'}${kinds.join(' · ')}`,
    status,
    ...(failed > 0 ? { detail: `${failed} 项操作失败` } : {}),
  };
}

export function formatTurnDuration(durationMs: number): string {
  const seconds = Math.max(0, Math.floor(durationMs / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0
    ? `${hours} 小时 ${minutes % 60} 分钟 ${seconds % 60} 秒`
    : minutes > 0
      ? `${minutes} 分钟 ${seconds % 60} 秒`
      : `${seconds} 秒`;
}

/** 紧凑时长格式，用于「已完成 2m53s」状态条。 */
export function formatCompactDuration(durationMs: number): string {
  const seconds = Math.max(0, Math.floor(durationMs / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours > 0) return `${hours}h${minutes % 60}m${seconds % 60}s`;
  if (minutes > 0) return `${minutes}m${seconds % 60}s`;
  return `${seconds}s`;
}

function useTurnDurationMs(status: TurnView['status'], turn?: TurnView): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status !== 'inProgress' || turn?.startedAtMs === undefined) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [turn?.id, status, turn?.startedAtMs]);
  const end = status === 'inProgress' ? now : turn?.completedAtMs;
  if (status !== 'inProgress' && turn?.durationMs !== undefined) return turn.durationMs;
  if (turn?.startedAtMs !== undefined && end !== undefined) {
    return Math.max(0, end - turn.startedAtMs);
  }
  return undefined;
}

const TURN_STATUS_LABEL: Readonly<Record<TurnView['status'], string>> = Object.freeze({
  inProgress: '正在执行',
  completed: '已完成',
  failed: '失败',
  interrupted: '已停止',
  disconnected: '连接中断',
});

function TurnStatusIcon({ status }: { readonly status: TurnView['status'] }) {
  if (status === 'inProgress') return <StatusDot tone="accent" breathing />;
  if (status === 'failed') return <StatusDot tone="danger" />;
  if (status === 'disconnected') return <StatusDot tone="warning" />;
  if (status === 'interrupted') {
    return (
      <span className="ew-turn-status-icon" aria-hidden="true">
        {renderIcon('stop')}
      </span>
    );
  }
  return (
    <span className="ew-turn-status-icon" aria-hidden="true">
      {renderIcon('check')}
    </span>
  );
}

/**
 * 回合级过程折叠条（04 §5.1「结果优先、过程可查」）：
 * - 进行中 / 失败 / 已停止 / 连接中断默认展开；正常完成后自动折叠（若用户手动切换过则尊重选择）。
 * - 展开后按原顺序呈现深度思考、中间说明与工具调用，内部单条仍二次折叠。
 * - 无过程项的纯问答完成回合不渲染空壳状态条；等待首条输出或异常无过程时仅展示状态条。
 */
function TurnProcessGroup({
  turn,
  status,
  processItems,
  context,
  focusItemId,
  sourceContexts,
}: {
  readonly turn?: TurnView | undefined;
  readonly status: TurnView['status'];
  readonly processItems: readonly RenderItem[];
  readonly context: ItemRenderContext;
  readonly focusItemId?: string | undefined;
  readonly sourceContexts?: ReadonlyMap<string, readonly WebSource[]> | undefined;
}) {
  const [userExpanded, setUserExpanded] = useState<boolean | undefined>(undefined);
  const [visibleCount, setVisibleCount] = useState(120);
  const durationMs = useTurnDurationMs(status, turn);

  const hasFocusedItem =
    focusItemId !== undefined && processItems.some((item) => item.id === focusItemId);
  useEffect(() => {
    const index = processItems.findIndex((item) => item.id === focusItemId);
    if (index >= 0) setVisibleCount((count) => Math.max(count, processItems.length - index));
  }, [processItems, focusItemId]);

  const statusLabel = TURN_STATUS_LABEL[status];
  const durationLabel = durationMs !== undefined ? formatCompactDuration(durationMs) : undefined;

  if (processItems.length === 0) {
    if (status === 'completed') return null;
    return (
      <div className="ew-turn-process" data-status={status}>
        <div
          className="ew-turn-status-pill ew-turn-status-static"
          data-status={status}
          aria-label="回合处理时间"
        >
          <TurnStatusIcon status={status} />
          <span className="ew-turn-status-label">{statusLabel}</span>
          {durationLabel ? (
            <>
              {' '}
              <span className="ew-turn-status-duration">{durationLabel}</span>
            </>
          ) : null}
        </div>
      </div>
    );
  }

  const defaultExpanded = status !== 'completed';
  const expanded = hasFocusedItem || (userExpanded ?? defaultExpanded);

  const hasReasoning = processItems.some((item) => item.type === 'reasoning');
  const actionItems = processItems.filter(isProcessToolItem);
  const failedCount = actionItems.filter((item) => activityState(item) === 'failed').length;
  const metaParts: string[] = [];
  if (!expanded) {
    if (hasReasoning) metaParts.push('含思考');
    if (actionItems.length > 0) metaParts.push(`${actionItems.length} 步操作`);
  }
  if (failedCount > 0) metaParts.push(`${failedCount} 项操作失败`);

  const currentActivity = [...actionItems]
    .reverse()
    .find((item) => activityState(item) === 'running' || activityState(item) === 'pending');

  const buttonLabel = [statusLabel, durationLabel, ...metaParts].filter(Boolean).join(' · ');

  return (
    <div
      className={actionItems.length > 0 ? 'ew-turn-process ew-process-group' : 'ew-turn-process'}
      data-status={status}
      data-expanded={expanded ? 'true' : 'false'}
      role="group"
      aria-label={`执行过程，${statusLabel}`}
    >
      <button
        type="button"
        className="ew-turn-status-pill"
        data-status={status}
        aria-expanded={expanded}
        aria-label={`执行过程：${buttonLabel}`}
        onClick={() => setUserExpanded(!expanded)}
      >
        <TurnStatusIcon status={status} />
        <span className="ew-turn-status-label">{statusLabel}</span>
        {durationLabel ? (
          <>
            {' '}
            <span className="ew-turn-status-duration" aria-label="回合处理时间">
              {durationLabel}
            </span>
          </>
        ) : null}
        {metaParts.length > 0 ? (
          <span className="ew-turn-status-meta">· {metaParts.join(' · ')}</span>
        ) : null}
        <span className="ew-turn-status-chevron" aria-hidden="true">
          {renderIcon(expanded ? 'chevron-down' : 'chevron-right')}
        </span>
      </button>

      {!expanded && currentActivity ? (
        <div
          className="ew-current-activity ew-turn-live-preview"
          aria-label="当前动作"
          title={describeActivity(currentActivity)}
        >
          {renderIcon(activityIcon(currentActivity))}
          <span>{describeActivity(currentActivity)}</span>
        </div>
      ) : null}

      {expanded ? (
        <div className="ew-turn-trace ew-process-body">
          {processItems.length > visibleCount ? (
            <PillButton onClick={() => setVisibleCount((count) => count + 120)}>
              加载更早操作（还有 {processItems.length - visibleCount} 项）
            </PillButton>
          ) : null}
          {processItems.slice(-visibleCount).map((item) => (
            <div
              key={item.id}
              className="ew-turn-trace-item"
              data-task-item-id={item.id}
              data-trace-kind={item.type}
            >
              <ItemRenderer
                item={item}
                context={{ ...context, webSources: sourceContexts?.get(item.id) }}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function formatCompactTokenCount(tokens: number): string {
  const safe = Math.max(0, tokens);
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1)}M`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1)}k`;
  return String(Math.round(safe));
}

export function formatCacheHitRate(cachedInputTokens: number, inputTokens: number): string {
  if (inputTokens <= 0 || cachedInputTokens <= 0) return '0%';
  return `${Math.min(100, (cachedInputTokens / inputTokens) * 100).toFixed(1)}%`;
}

function formatClockTime(timestampMs: number): string {
  const date = new Date(timestampMs);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * 会话结束后的极简 Token 消耗栏：默认只显示总 token 数，点击原地展开细分割线与明细。
 */
function SessionTokenUsage({
  taskId,
  usage,
  completedAtMs,
  turnCount,
}: {
  readonly taskId?: string | undefined;
  readonly usage: SessionTokenUsageView;
  readonly completedAtMs?: number | undefined;
  readonly turnCount?: number | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setExpanded(false);
  }, [taskId]);
  const cacheRate = formatCacheHitRate(usage.cachedInputTokens, usage.inputTokens);
  const cacheGood = usage.inputTokens > 0 && usage.cachedInputTokens / usage.inputTokens >= 0.5;
  return (
    <section className="ew-session-usage" aria-label="本次会话 Token 消耗">
      <div className="ew-session-usage-bar">
        <button
          type="button"
          className="ew-session-usage-toggle"
          aria-expanded={expanded}
          title={expanded ? '收起 Token 明细' : '展开查看本次会话 Token 明细'}
          onClick={() => setExpanded((open) => !open)}
        >
          <span className="ew-session-usage-total">
            {formatCompactTokenCount(usage.totalTokens)} tokens
          </span>
          <span className="ew-session-usage-chevron" aria-hidden="true">
            {expanded ? '▴' : '▾'}
          </span>
        </button>
        {completedAtMs !== undefined ? (
          <span className="ew-session-usage-time">{formatClockTime(completedAtMs)}</span>
        ) : null}
      </div>
      {expanded ? (
        <dl className="ew-session-usage-details">
          <div className="ew-session-usage-metric">
            <dt>输入</dt>
            <dd>{usage.inputTokens.toLocaleString('en-US')}</dd>
          </div>
          <div className="ew-session-usage-metric">
            <dt>缓存命中</dt>
            <dd>{usage.cachedInputTokens.toLocaleString('en-US')}</dd>
          </div>
          <div className="ew-session-usage-metric">
            <dt>缓存率</dt>
            <dd data-tone={cacheGood ? 'good' : undefined}>{cacheRate}</dd>
          </div>
          <div className="ew-session-usage-metric">
            <dt>输出</dt>
            <dd>
              <span>{usage.outputTokens.toLocaleString('en-US')}</span>
              {usage.reasoningOutputTokens ? (
                <small>含推理 {usage.reasoningOutputTokens.toLocaleString('en-US')}</small>
              ) : null}
            </dd>
          </div>
          <div className="ew-session-usage-metric" data-emphasis="total">
            <dt>{(turnCount ?? 0) > 1 ? '会话合计' : '合计'}</dt>
            <dd>{usage.totalTokens.toLocaleString('en-US')}</dd>
          </div>
        </dl>
      ) : null}
    </section>
  );
}

export interface TaskWorkspaceProps {
  readonly onExtractSkill?: (() => void) | undefined;
  readonly contextBar?: React.ReactNode | undefined;
  readonly taskId?: string | undefined;
  readonly title: string | null;
  readonly status: TaskStatus;
  /** 子代理 thread 的时间线只读；继续交代会经根代理的 V2 协作通道转发。 */
  readonly subagentContext?:
    | {
        readonly parentThreadId: string;
        readonly parentTitle?: string | undefined;
        readonly rootThreadId?: string | undefined;
        readonly rootTitle?: string | undefined;
        readonly onOpenRoot?: (() => void) | undefined;
      }
    | undefined;
  readonly items: readonly RenderItem[];
  readonly turns?: readonly TurnView[] | undefined;
  /** 本次会话累计 Token 消耗；仅在对话结束后以可折叠行内条展示。 */
  readonly tokenUsage?: SessionTokenUsageView | undefined;
  readonly pendingApprovals: readonly ApprovalViewModel[];
  readonly onDecide: (id: string, decision: ApprovalDecision) => void;
  readonly onAnswer?: (
    id: string,
    answer: { optionId?: string; text?: string; answers?: Readonly<Record<string, string>> },
  ) => void | undefined;
  readonly itemContext: ItemRenderContext;
  /** 有可展示结果时才显示「打开结果」入口。 */
  readonly hasResults?: boolean | undefined;
  /** 顶部提示（04 §8：断连 / 上下文将满 / 预算耗尽 / 路径失效） */
  readonly notices?: readonly {
    readonly tone: 'info' | 'warning' | 'danger';
    readonly text: string;
    readonly actionLabel?: string | undefined;
    readonly onAction?: (() => void) | undefined;
  }[];
  readonly resultPanel?: React.ReactNode | undefined;
  readonly resultPanels?: Readonly<Partial<Record<ResultPane, React.ReactNode>>> | undefined;
  readonly resultTabs?: readonly ResultPane[] | undefined;
  readonly resultOpen?: boolean | undefined;
  readonly resultTab?: ResultPane | undefined;
  readonly onResultOpenChange?: ((open: boolean) => void) | undefined;
  readonly onResultTabChange?: ((tab: ResultPane) => void) | undefined;
  /**
   * 对话区底部的 Composer。
   *
   * 03 §4.6 要的是"输入框留在原地、周围长出了对话" —— 所以任务页与首页用的是
   * **同一个组件**，由外面传进来而不是这里再造一个。这里只负责它的位置：
   * 贴在对话区底部、随内容列 768 居中。
   */
  readonly composer?: React.ReactNode | undefined;
  readonly onNewTask?: (() => void) | undefined;
  readonly goal?: TaskGoalView | undefined;
  readonly goalPanelRequest?: number | undefined;
  readonly onContinue?: (() => void) | undefined;
  readonly continueDisabled?: boolean | undefined;
  readonly onGoalSave?:
    | ((input: {
        objective: string;
        tokenBudget?: number | null;
        status?: TaskGoalView['status'];
      }) => void)
    | undefined;
  readonly onGoalStatus?: ((status: TaskGoalView['status']) => void) | undefined;
  readonly onGoalClear?: (() => void) | undefined;
  readonly onFork?: ((ephemeral: boolean) => void) | undefined;
  readonly subtasks?: readonly {
    readonly id: string;
    readonly title: string | null;
    readonly status: TaskStatus;
    readonly timeLabel: string;
  }[];
  readonly onOpenSubtask?: ((threadId: string) => void) | undefined;
  readonly focusItemId?: string | undefined;
  readonly artifacts?: readonly TimelineArtifact[] | undefined;
  readonly onOpenArtifact?: ((id: string) => void) | undefined;
  readonly onLoadArtifactPreview?: ((id: string) => Promise<FilePreviewView>) | undefined;
  readonly artifactOpenActions?: ArtifactOpenActions | undefined;
  /**
   * 正在拉历史。为 true 时不显示「还没有消息」—— 那是刚创建的空态（04 §8），
   * 已完成任务加载中画那句等于撒谎。
   */
  readonly historyLoading?: boolean | undefined;
  /**
   * 内核正在为这个回合重试上游请求。**在失败卡之前**显示，两者不会同时出现：
   * 重试成功就被下一条内容顶掉，重试用完才变成失败卡。
   */
  readonly turnRetry?:
    | { readonly attempt?: number | undefined; readonly maxAttempts?: number | undefined }
    | undefined;
  /** 本轮云端敏感信息保护的非内容汇总提示（SD-Q11=A，无豁免按钮）。 */
  readonly sensitiveNotice?: string | undefined;
  /** 回合失败要落在对应时间线位置，而不是只出现在全局提示条。 */
  readonly turnFailure?:
    | {
        /** 给人看的那一行 */
        readonly text: string;
        /** 内核给的原文。**一个字都不丢**，只是折起来（03 §8 / 2026-09-27） */
        readonly detail?: string | undefined;
        readonly onRetry?: (() => void) | undefined;
        readonly onOpenSettings?: (() => void) | undefined;
      }
    | undefined;
}

const TIMELINE_PAGE_SIZE = 120;
const BOTTOM_THRESHOLD = 64;

export function TaskWorkspace(props: TaskWorkspaceProps) {
  const view = STATUS_VIEW[props.status];
  /** undefined = 尚未表达偏好，跟随“有结果就默认显示”；boolean = 尊重用户选择。 */
  const [localResultOpen, setLocalResultOpen] = useState<boolean | undefined>(undefined);
  const [localResultTab, setLocalResultTab] = useState<ResultPane>('artifacts');
  const resultOpen =
    props.resultOpen ?? localResultOpen ?? Boolean(props.hasResults || props.resultPanel);
  const visibleResultTabs = useMemo(() => {
    if (!props.resultTabs || props.resultTabs.length === 0)
      return RESULT_TABS.filter((tab) => tab.id !== 'skill');
    const allowed = new Set(props.resultTabs);
    const filtered = RESULT_TABS.filter((t) => allowed.has(t.id));
    return filtered.length > 0 ? filtered : RESULT_TABS;
  }, [props.resultTabs]);
  const requestedResultTab = props.resultTab ?? localResultTab;
  const resultTab = visibleResultTabs.some((t) => t.id === requestedResultTab)
    ? requestedResultTab
    : (visibleResultTabs[0]?.id ?? 'artifacts');
  const [visibleCount, setVisibleCount] = useState(TIMELINE_PAGE_SIZE);
  const [hasNewContent, setHasNewContent] = useState(false);
  const [resultWidth, setResultWidth] = useState<number | undefined>(undefined);
  const [goalOpen, setGoalOpen] = useState(false);
  useEffect(() => {
    if (props.goalPanelRequest) setGoalOpen(true);
  }, [props.goalPanelRequest]);
  const [taskMenuOpen, setTaskMenuOpen] = useState(false);
  const taskMenuId = useId();
  const taskMenuRef = useRef<HTMLSpanElement | null>(null);
  const taskMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const closeTaskMenu = useCallback(() => {
    setTaskMenuOpen(false);
    taskMenuTriggerRef.current?.focus();
  }, []);
  const taskMenuItems: MenuItemSpec[] = [
    ...(props.onExtractSkill ? [{ id: 'extract-skill', label: '提炼为技能' }] : []),
    ...(props.onGoalSave ? [{ id: 'goal', label: props.goal ? '目标与预算' : '设置目标' }] : []),
    ...(props.onFork
      ? [
          { id: 'fork', label: '分叉' },
          { id: 'side-chat', label: '旁聊' },
        ]
      : []),
  ];
  const [subtasksOpen, setSubtasksOpen] = useState(false);
  const [goalObjective, setGoalObjective] = useState(props.goal?.objective ?? '');
  const [goalBudget, setGoalBudget] = useState(
    props.goal?.tokenBudget == null ? '' : String(props.goal.tokenBudget),
  );
  const goalBudgetRef = useRef<HTMLInputElement | null>(null);
  const goalExhausted = props.goal?.status === 'budgetLimited';
  const parsedGoalBudget = goalBudget === '' ? null : Number(goalBudget);
  const goalCanSave =
    goalObjective.trim() !== '' &&
    (parsedGoalBudget === null ||
      (Number.isSafeInteger(parsedGoalBudget) && parsedGoalBudget > 0)) &&
    (!goalExhausted ||
      parsedGoalBudget === null ||
      parsedGoalBudget > (props.goal?.tokensUsed ?? 0));
  const goalProgress =
    props.goal?.tokenBudget == null || props.goal.tokenBudget <= 0
      ? undefined
      : Math.min(100, (props.goal.tokensUsed / props.goal.tokenBudget) * 100);
  useEffect(() => {
    if (goalOpen && goalExhausted) goalBudgetRef.current?.focus();
  }, [goalOpen, goalExhausted]);
  const latestPlan = [...props.items]
    .reverse()
    .find((item) => item.type === 'plan' && Array.isArray(item.steps));
  const steps = (latestPlan?.steps ?? []) as readonly { step?: string; status?: string }[];
  const completedSteps = steps.filter((step) => step.status === 'completed').length;
  const currentStep = steps.find(
    (step) => step.status === 'inProgress' || step.status === 'in_progress',
  );
  const conversationRef = useRef<HTMLDivElement | null>(null);
  const followOutputRef = useRef(true);
  const resultTriggerRef = useRef<HTMLButtonElement | null>(null);
  const setResultOpen = (open: boolean): void => {
    setLocalResultOpen(open);
    props.onResultOpenChange?.(open);
  };
  const setResultTab = (tab: ResultPane): void => {
    setLocalResultTab(tab);
    props.onResultTabChange?.(tab);
  };

  // ⌘I 切换结果区（02 §6）
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'i') {
        event.preventDefault();
        if (!props.hasResults && !props.resultPanel) return;
        setResultOpen(!resultOpen);
      }
      if (event.key === 'Escape' && resultOpen) {
        event.preventDefault();
        setResultOpen(false);
        resultTriggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.hasResults, props.resultPanel, resultOpen]);

  useEffect(() => {
    if (taskMenuOpen)
      taskMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [taskMenuOpen]);

  useEffect(() => {
    setVisibleCount(TIMELINE_PAGE_SIZE);
    followOutputRef.current = true;
    setHasNewContent(false);
    setLocalResultOpen(undefined);
    setSubtasksOpen(false);
    setTaskMenuOpen(false);
  }, [props.taskId]);

  useEffect(() => {
    setGoalObjective(props.goal?.objective ?? '');
    setGoalBudget(props.goal?.tokenBudget == null ? '' : String(props.goal.tokenBudget));
  }, [props.taskId, props.goal?.objective, props.goal?.tokenBudget]);

  useEffect(() => {
    for (const node of document.querySelectorAll<HTMLElement>('[data-search-focus]')) {
      node.removeAttribute('data-search-focus');
    }
    if (!props.focusItemId) return;
    const index = props.items.findIndex((item) => item.id === props.focusItemId);
    if (index >= 0) setVisibleCount(Math.max(TIMELINE_PAGE_SIZE, props.items.length - index));
    window.setTimeout(() => {
      const target = [...document.querySelectorAll<HTMLElement>('[data-task-item-id]')].find(
        (node) => node.dataset.taskItemId === props.focusItemId,
      );
      target?.scrollIntoView({ block: 'center' });
      target?.setAttribute('data-search-focus', 'true');
    }, 0);
  }, [props.focusItemId, props.items]);

  const failureSummary = props.turnFailure?.text;
  const visibleApprovals = useMemo(
    () =>
      props.taskId === undefined
        ? props.pendingApprovals
        : props.pendingApprovals.filter((approval) => approval.threadId === props.taskId),
    [props.pendingApprovals, props.taskId],
  );
  const [approvalInView, setApprovalInView] = useState(false);
  useEffect(() => {
    const root = conversationRef.current;
    if (!root || visibleApprovals.length === 0 || typeof IntersectionObserver === 'undefined') {
      setApprovalInView(false);
      return;
    }
    const cards = [...root.querySelectorAll('.ew-approval-card')];
    if (cards.length === 0) {
      setApprovalInView(false);
      return;
    }
    const seen = new Map<Element, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          seen.set(entry.target, entry.isIntersecting);
        }
        setApprovalInView(cards.every((card) => seen.get(card) === true));
      },
      { root, threshold: 0.1 },
    );
    for (const card of cards) observer.observe(card);
    return () => observer.disconnect();
  }, [visibleApprovals]);
  useEffect(() => {
    const node = conversationRef.current;
    if (!node) return;
    if (followOutputRef.current) {
      node.scrollTop = node.scrollHeight;
      setHasNewContent(false);
    } else {
      setHasNewContent(true);
    }
  }, [props.items, visibleApprovals.length, failureSummary]);

  const approvalsById = useMemo(
    () => new Map(visibleApprovals.map((a) => [a.id, a])),
    [visibleApprovals],
  );
  const mountedItems = useMemo(() => {
    let start = Math.max(0, props.items.length - visibleCount);
    // 分页不能从同一个回合的过程段中间切开，否则追加新事件会截断回合过程或丢失展开选择。
    while (start > 0) {
      const current = props.items[start];
      const previous = props.items[start - 1];
      if (
        !current ||
        !previous ||
        previous.type === 'userMessage' ||
        current.type === 'userMessage' ||
        current._turnId !== previous._turnId
      )
        break;
      const touchesProcess =
        isCoreProcessItem(current, props.itemContext) ||
        isCoreProcessItem(previous, props.itemContext);
      if (!touchesProcess) break;
      start -= 1;
    }
    return props.items.slice(start);
  }, [props.items, visibleCount, props.itemContext]);
  const hiddenItemCount = props.items.length - mountedItems.length;
  const artifactsByItem = useMemo(
    () => artifactsByLastItem(props.items, props.turns ?? [], props.artifacts ?? []),
    [props.items, props.turns, props.artifacts],
  );
  const timeline = useMemo(() => {
    const blocks = groupTimelineTurns(mountedItems, props.turns ?? [], props.itemContext);
    return blocks.map((block) => {
      if (block.kind === 'item') {
        return { block, artifacts: artifactsByItem.get(block.item.id) };
      }
      const allTurnItems = [...block.leadingItems, ...block.processItems, ...block.resultItems];
      const turnArtifacts = allTurnItems.flatMap((item) => artifactsByItem.get(item.id) ?? []);
      return {
        block,
        artifacts: turnArtifacts.length > 0 ? turnArtifacts : undefined,
      };
    });
  }, [mountedItems, props.turns, props.itemContext, artifactsByItem]);
  const sourceContexts = useMemo(() => webSourcesByItem(props.items), [props.items]);

  const resizeResult = (clientX: number): void => {
    const body = conversationRef.current?.parentElement;
    if (!body) return;
    const width = body.getBoundingClientRect().right - clientX;
    setResultWidth(Math.max(LAYOUT.resultPaneMin, Math.min(LAYOUT.resultPaneMax, width)));
  };

  const beginResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const move = (next: PointerEvent): void => resizeResult(next.clientX);
    const stop = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };

  return (
    <div className="ew-task-workspace" data-result-open={resultOpen ? 'true' : 'false'}>
      <header className="ew-title-bar">
        <h1 className="ew-task-title">{props.title ?? '未命名任务'}</h1>
        {props.status === 'running' ||
        props.status === 'planning' ||
        props.status === 'pending' ||
        props.status === 'failed' ||
        props.status === 'interrupted' ? (
          <>
            <StatusDot tone={view.tone} breathing={view.breathing} />
            <Badge variant={view.badge}>{view.label}</Badge>
          </>
        ) : null}
        <div className="ew-title-bar-actions">
          {(props.subtasks ?? []).length > 0 ? (
            <button
              type="button"
              className="ew-pill-button"
              onClick={() => setSubtasksOpen((value) => !value)}
            >
              子任务 {props.subtasks?.length}
            </button>
          ) : null}
          {props.hasResults || props.resultPanel ? (
            <button
              ref={resultTriggerRef}
              type="button"
              className="ew-pill-button"
              data-variant="ghost"
              onClick={() => setResultOpen(!resultOpen)}
            >
              {resultOpen ? '关闭结果' : '打开结果'}
            </button>
          ) : null}
          {taskMenuItems.length > 0 ? (
            <span
              ref={taskMenuRef}
              className="ew-task-menu-anchor"
              onKeyDown={(event) => {
                if (event.key === 'Escape' && taskMenuOpen) {
                  event.preventDefault();
                  event.stopPropagation();
                  closeTaskMenu();
                  return;
                }
                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                if (!taskMenuOpen) {
                  setTaskMenuOpen(true);
                  return;
                }
                const items = [
                  ...(taskMenuRef.current?.querySelectorAll<HTMLButtonElement>(
                    '[role="menuitem"]',
                  ) ?? []),
                ];
                const current = items.indexOf(document.activeElement as HTMLButtonElement);
                const next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? items.length - 1
                      : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) %
                        items.length;
                items[next]?.focus();
              }}
            >
              <button
                ref={taskMenuTriggerRef}
                type="button"
                className="ew-icon-button"
                aria-label="任务更多操作"
                title="更多操作"
                aria-haspopup="menu"
                aria-expanded={taskMenuOpen}
                aria-controls={taskMenuOpen ? taskMenuId : undefined}
                data-selected={taskMenuOpen ? 'true' : undefined}
                onClick={() => setTaskMenuOpen((open) => !open)}
              >
                <span aria-hidden="true">⋯</span>
              </button>
              <Popover open={taskMenuOpen} onClose={closeTaskMenu} align="end">
                <Menu
                  id={taskMenuId}
                  ariaLabel="任务操作"
                  items={taskMenuItems}
                  onSelect={(id) => {
                    closeTaskMenu();
                    if (id === 'extract-skill') props.onExtractSkill?.();
                    if (id === 'goal') setGoalOpen((open) => !open);
                    if (id === 'fork') props.onFork?.(false);
                    if (id === 'side-chat') props.onFork?.(true);
                  }}
                />
              </Popover>
            </span>
          ) : null}
        </div>
      </header>

      {props.contextBar}

      {props.goal ||
      ((props.status === 'running' || props.status === 'pending') && steps.length > 0) ? (
        <section
          className="ew-goal-progress"
          data-tone={goalProgress !== undefined && goalProgress >= 80 ? 'warning' : 'accent'}
          aria-label={props.goal ? '持续目标' : '任务执行进度'}
        >
          <div className="ew-goal-progress-copy">
            <span title={props.goal?.objective}>{props.goal?.objective ?? '任务计划'}</span>
            <span>
              {props.goal
                ? props.goal.status === 'active' &&
                  (props.status === 'failed' || props.status === 'interrupted')
                  ? '等待继续'
                  : GOAL_STATUS_LABELS[props.goal.status]
                : view.label}
            </span>
          </div>
          {steps.length > 0 ? (
            <div className="ew-goal-progress-copy" role="status">
              <span>
                已完成 {completedSteps}/{steps.length} 步
                {currentStep?.step ? ` · 当前：${currentStep.step}` : ''}
              </span>
            </div>
          ) : null}
          {props.goal ? (
            <span>
              {props.goal.tokensUsed.toLocaleString()}
              {props.goal.tokenBudget != null
                ? ` / ${props.goal.tokenBudget.toLocaleString()}`
                : ''}
              {' tokens'} · {props.goal.timeUsedSeconds}s
            </span>
          ) : null}
          {goalProgress !== undefined ? (
            <progress max={100} value={goalProgress} aria-label="Token 预算使用比例" />
          ) : null}
          {goalExhausted ? (
            <div className="ew-goal-exhausted" role="alert">
              <span>预算已耗尽，任务已暂停。</span>
              <PillButton variant="accent" onClick={() => setGoalOpen(true)}>
                追加预算
              </PillButton>
              <PillButton onClick={() => props.onGoalStatus?.('complete')}>结束任务</PillButton>
            </div>
          ) : null}
        </section>
      ) : null}

      {goalOpen ? (
        <section className="ew-task-goal" aria-label="长任务目标">
          <input
            aria-label="任务目标"
            value={goalObjective}
            placeholder="这个长任务最终要完成什么？"
            onChange={(event) => setGoalObjective(event.target.value)}
          />
          <input
            aria-label="Token 预算"
            ref={goalBudgetRef}
            type="number"
            min={1}
            value={goalBudget}
            placeholder="Token 预算（可选）"
            onChange={(event) => setGoalBudget(event.target.value)}
          />
          <PillButton
            variant="accent"
            disabled={!goalCanSave}
            onClick={() =>
              props.onGoalSave?.({
                objective: goalObjective.trim(),
                tokenBudget: parsedGoalBudget,
                ...(goalExhausted ? { status: 'active' } : {}),
              })
            }
          >
            {goalExhausted ? '保存预算并继续' : '保存'}
          </PillButton>
          {goalExhausted ? (
            <>
              <PillButton
                onClick={() => {
                  setGoalObjective(props.goal?.objective ?? '');
                  setGoalBudget(
                    props.goal?.tokenBudget == null ? '' : String(props.goal.tokenBudget),
                  );
                  setGoalOpen(false);
                }}
              >
                取消
              </PillButton>
              <span>填写高于已用量的新总预算，留空表示不限。保存前任务保持暂停。</span>
            </>
          ) : null}
          {props.goal ? (
            <>
              <span>
                {props.goal.tokensUsed.toLocaleString()} tokens · {props.goal.timeUsedSeconds}s ·{' '}
                {GOAL_STATUS_LABELS[props.goal.status]}
              </span>
              <PillButton
                disabled={props.goal.status === 'complete' || props.goal.status === 'budgetLimited'}
                onClick={() =>
                  props.onGoalStatus?.(props.goal?.status === 'active' ? 'paused' : 'active')
                }
              >
                {props.goal.status === 'active' ? '暂停' : '继续'}
              </PillButton>
              <PillButton onClick={props.onGoalClear}>清除目标</PillButton>
            </>
          ) : null}
        </section>
      ) : null}

      {subtasksOpen ? (
        <aside className="ew-subtask-drawer" aria-label="子任务详情">
          <header>
            <div>
              <strong>子任务</strong>
              <span>{props.subtasks?.length ?? 0} 个</span>
            </div>
            <button
              type="button"
              className="ew-pill-button"
              aria-label="关闭子任务详情"
              onClick={() => setSubtasksOpen(false)}
            >
              关闭
            </button>
          </header>
          <ul>
            {(props.subtasks ?? []).map((subtask) => {
              const subtaskStatus = STATUS_VIEW[subtask.status];
              return (
                <li key={subtask.id}>
                  <button type="button" onClick={() => props.onOpenSubtask?.(subtask.id)}>
                    <span>
                      <StatusDot tone={subtaskStatus.tone} breathing={subtaskStatus.breathing} />
                      <strong>{subtask.title ?? '未命名子任务'}</strong>
                    </span>
                    <small>
                      {subtaskStatus.label} · {subtask.timeLabel}
                    </small>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>
      ) : null}

      <div className="ew-workspace-body">
        <main className="ew-conversation" aria-label="对话区">
          <div
            ref={conversationRef}
            className="ew-conversation-scroll"
            onScroll={(event) => {
              const node = event.currentTarget;
              followOutputRef.current =
                node.scrollHeight - node.scrollTop - node.clientHeight <= BOTTOM_THRESHOLD;
              if (followOutputRef.current) setHasNewContent(false);
            }}
          >
            {/* z-400 吸顶条（10 §3.5）：用户可能在别的页面或滚走了，回来时要能立刻看到有待确认；卡片已在当前视口时自动收起 */}
            <PendingApprovalBar
              count={visibleApprovals.length}
              inView={approvalInView}
              onJump={() => {
                document.querySelector('.ew-approval-card')?.scrollIntoView({ block: 'center' });
              }}
            />

            {props.subagentContext ? (
              <Banner
                tone="info"
                action={
                  props.subagentContext.onOpenRoot ? (
                    <PillButton onClick={props.subagentContext.onOpenRoot}>返回根任务</PillButton>
                  ) : undefined
                }
              >
                这是子代理的只读时间线。下方追加的要求会先发送到
                {props.subagentContext.rootTitle
                  ? `根任务「${props.subagentContext.rootTitle}」`
                  : '根任务'}
                ，再由它通过协作通道转给当前子代理；上下文不会自动持续共享。
              </Banner>
            ) : null}

            {(props.notices ?? []).map((notice, index) => (
              <Banner
                key={index}
                tone={notice.tone}
                action={
                  notice.actionLabel ? (
                    <PillButton onClick={notice.onAction}>{notice.actionLabel}</PillButton>
                  ) : undefined
                }
              >
                {notice.text}
              </Banner>
            ))}

            {/* 内容列 768 居中（01 §3.1） */}
            <div
              className="ew-content-column"
              role="feed"
              aria-live="polite"
              aria-busy={props.status === 'running' || props.status === 'planning'}
            >
              {hiddenItemCount > 0 ? (
                <PillButton onClick={() => setVisibleCount((count) => count + TIMELINE_PAGE_SIZE)}>
                  加载更早内容（还有 {hiddenItemCount} 项）
                </PillButton>
              ) : null}
              {props.items.length === 0 &&
              visibleApprovals.length === 0 &&
              !props.historyLoading &&
              props.status === 'idle' ? (
                <EmptyState
                  title="输入你的第一个需求"
                  hint="这个任务还没有消息。说清你要什么产物，我直接做出来。"
                  action={
                    props.onNewTask ? (
                      <PillButton onClick={props.onNewTask}>新建任务</PillButton>
                    ) : undefined
                  }
                />
              ) : null}

              {timeline.map(({ block, artifacts }) => (
                <Fragment key={block.kind === 'item' ? block.item.id : block.key}>
                  {block.kind === 'item' ? (
                    <div data-task-item-id={block.item.id}>
                      <ItemRenderer
                        item={block.item}
                        context={{
                          ...props.itemContext,
                          webSources: sourceContexts.get(block.item.id),
                        }}
                      />
                    </div>
                  ) : (
                    <div className="ew-turn-block" data-turn-status={block.status}>
                      {block.leadingItems.map((item) => (
                        <div key={item.id} data-task-item-id={item.id}>
                          <ItemRenderer
                            item={item}
                            context={{
                              ...props.itemContext,
                              webSources: sourceContexts.get(item.id),
                            }}
                          />
                        </div>
                      ))}
                      <TurnProcessGroup
                        key={`${props.taskId ?? 'current'}:${block.key}`}
                        turn={block.turn}
                        status={block.status}
                        processItems={block.processItems}
                        context={props.itemContext}
                        sourceContexts={sourceContexts}
                        focusItemId={props.focusItemId}
                      />
                      {block.resultItems.map((item) => (
                        <div key={item.id} data-task-item-id={item.id}>
                          <ItemRenderer
                            item={item}
                            context={{
                              ...props.itemContext,
                              webSources: sourceContexts.get(item.id),
                            }}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  {artifacts ? (
                    <section className="ew-timeline-artifacts" aria-label="任务产物">
                      {artifacts.map((artifact) =>
                        isVideoArtifact(artifact) ? (
                          <TimelineVideoCard
                            key={artifact.id}
                            artifact={artifact}
                            onOpenArtifact={props.onOpenArtifact}
                            onLoadArtifactPreview={props.onLoadArtifactPreview}
                            artifactOpenActions={props.artifactOpenActions}
                          />
                        ) : (
                          <div
                            key={artifact.id}
                            className="ew-timeline-artifact"
                            role="group"
                            aria-label={`任务产物：${artifact.name}`}
                          >
                            <button
                              type="button"
                              className="ew-timeline-artifact-main"
                              onClick={() => props.onOpenArtifact?.(artifact.id)}
                            >
                              <span
                                className="ew-timeline-artifact-badge"
                                data-artifact-type={artifact.artifactType}
                                aria-hidden="true"
                              >
                                {renderIcon(artifactIconName(artifact))}
                              </span>
                              <span className="ew-timeline-artifact-info">
                                <strong>{artifact.name}</strong>
                                <span className="ew-timeline-artifact-kind">
                                  {artifactFormatLabel(artifact)} · 版本 {artifact.version} ·
                                  打开预览
                                </span>
                              </span>
                            </button>
                            <ArtifactOpenMenu
                              artifactId={artifact.id}
                              artifactName={artifact.name}
                              actions={{
                                ...props.artifactOpenActions,
                                onOpenPreview: props.onOpenArtifact,
                                onOpenFile:
                                  props.artifactOpenActions?.onOpenFile ??
                                  (props.onOpenArtifact
                                    ? (id) => props.onOpenArtifact?.(id)
                                    : undefined),
                              }}
                            />
                          </div>
                        ),
                      )}
                    </section>
                  ) : null}
                </Fragment>
              ))}
              {(props.turns ?? [])
                .filter(
                  (turn) =>
                    turn.status === 'inProgress' &&
                    !mountedItems.some((item) => item._turnId === turn.id),
                )
                .map((turn) => (
                  <TurnProcessGroup
                    key={`${props.taskId ?? 'current'}:pending:${turn.id}`}
                    turn={turn}
                    status={turn.status}
                    processItems={[]}
                    context={props.itemContext}
                  />
                ))}

              {props.tokenUsage &&
              props.tokenUsage.totalTokens > 0 &&
              props.items.length > 0 &&
              props.status !== 'running' &&
              props.status !== 'planning' &&
              props.status !== 'pending' &&
              !(props.turns ?? []).some((turn) => turn.status === 'inProgress') ? (
                <SessionTokenUsage
                  taskId={props.taskId}
                  usage={props.tokenUsage}
                  completedAtMs={
                    [...(props.turns ?? [])]
                      .reverse()
                      .find((turn) => turn.completedAtMs !== undefined)?.completedAtMs
                  }
                  turnCount={props.turns?.length}
                />
              ) : null}

              {props.status === 'interrupted' ? (
                <div className="ew-item ew-item-divider" role="separator">
                  <span>已停止，可在下方继续</span>
                </div>
              ) : null}

              {(props.status === 'interrupted' || props.status === 'failed') && props.onContinue ? (
                <section className="ew-turn-failure" aria-label="任务恢复">
                  <p>已有历史和产物保留在本机。继续时会先检查进度，再完成剩余步骤。</p>
                  <PillButton
                    variant="accent"
                    disabled={props.continueDisabled}
                    onClick={props.onContinue}
                  >
                    继续任务
                  </PillButton>
                </section>
              ) : null}

              {props.sensitiveNotice ? (
                <div className="ew-item ew-item-divider" role="status">
                  <span>{props.sensitiveNotice}</span>
                </div>
              ) : null}

              {props.turnRetry ? (
                /*
                 * 用和「已停止，可在下方继续」同一种分隔行，而不是新做一个组件：
                 * 它要表达的东西是一样的 —— 一行会被下一个动静顶掉的状态。
                 * `role="status"` 而不是 `alert`：这不是错误，读屏也不该打断当前朗读。
                 */
                <div className="ew-item ew-item-divider" role="status">
                  <span>
                    上游断了，正在尝试重新连接
                    {props.turnRetry.attempt !== undefined &&
                    props.turnRetry.maxAttempts !== undefined
                      ? `（${props.turnRetry.attempt}/${props.turnRetry.maxAttempts}）`
                      : ''}
                  </span>
                </div>
              ) : null}

              {props.turnFailure ? (
                <section className="ew-turn-failure" role="alert" aria-label="回合失败">
                  <strong>这一回合失败了</strong>
                  <p>{props.turnFailure.text}</p>
                  {/*
                   * 原文折在这里。**默认收起**：它是英文技术信息，摊开会把上面那句
                   * 人话和两个动作按钮挤下去 —— 而用户第一眼要的是"我现在能做什么"。
                   */}
                  {props.turnFailure.detail ? (
                    <details className="ew-turn-failure-detail">
                      <summary>详情</summary>
                      <pre>{props.turnFailure.detail}</pre>
                    </details>
                  ) : null}
                  <div className="ew-turn-failure-actions">
                    {props.turnFailure.onRetry ? (
                      <PillButton
                        variant="accent"
                        disabled={props.continueDisabled}
                        onClick={props.turnFailure.onRetry}
                      >
                        重试
                      </PillButton>
                    ) : null}
                    {props.turnFailure.onOpenSettings ? (
                      <PillButton onClick={props.turnFailure.onOpenSettings}>
                        打开模型设置
                      </PillButton>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {/* 审批卡内联在时间线上（04 §5.3），不是模态 */}
              {[...approvalsById.values()].map((approval) => (
                <ApprovalCard
                  key={approval.id}
                  approval={approval}
                  autoFocus={approval.id === visibleApprovals[0]?.id}
                  onDecide={(decision) => props.onDecide(approval.id, decision)}
                  {...(props.onAnswer
                    ? { onAnswer: (answer) => props.onAnswer?.(approval.id, answer) }
                    : {})}
                />
              ))}
            </div>

            {hasNewContent ? (
              <button
                type="button"
                className="ew-new-content"
                onClick={() => {
                  const node = conversationRef.current;
                  if (node) node.scrollTop = node.scrollHeight;
                  followOutputRef.current = true;
                  setHasNewContent(false);
                }}
              >
                ↓ 有新内容
              </button>
            ) : null}
          </div>

          {props.composer ? (
            <div className="ew-conversation-composer">
              <div className="ew-content-column">{props.composer}</div>
            </div>
          ) : null}
        </main>

        {resultOpen ? (
          <aside
            className="ew-result-pane"
            data-current-pane={resultTab}
            aria-label="结果区"
            style={resultWidth === undefined ? undefined : { width: resultWidth }}
          >
            <div
              className="ew-result-resizer"
              role="separator"
              aria-label="调整结果区宽度"
              aria-orientation="vertical"
              aria-valuemin={LAYOUT.resultPaneMin}
              aria-valuemax={LAYOUT.resultPaneMax}
              aria-valuenow={resultWidth ?? LAYOUT.resultPaneDefault}
              tabIndex={0}
              onPointerDown={beginResize}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const direction = event.key === 'ArrowLeft' ? 1 : -1;
                const current = resultWidth ?? LAYOUT.resultPaneDefault;
                setResultWidth(
                  Math.max(
                    LAYOUT.resultPaneMin,
                    Math.min(LAYOUT.resultPaneMax, current + direction * LAYOUT.resultPaneStep),
                  ),
                );
              }}
            />
            {/* 浅色分段控件：**决定已装内容怎么看**（01 §5.10 的硬规则） */}
            <SegmentedControl
              variant="light"
              ariaLabel="结果区视图"
              items={visibleResultTabs.map((t) => ({ id: t.id, label: t.label }))}
              value={resultTab}
              onChange={(id) => setResultTab(id as ResultPane)}
            />
            <div className="ew-result-body" data-pane={resultTab}>
              {props.resultPanels?.[resultTab] ?? props.resultPanel ?? (
                <EmptyState
                  title="还没有产物"
                  hint="文档、表格、幻灯片等交付物生成后会自动收集到这里。"
                />
              )}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
