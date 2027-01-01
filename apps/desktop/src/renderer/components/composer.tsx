/**
 * Composer（01 §5.13 结构 + 03 §4 行为）。首页与对话区**共用同一个组件** ——
 * 03 §4.6 要求发送后"输入框留在原地、周围长出了对话"，两处各写一个就做不到。
 *
 * ## 这个组件里有五条不能松的规则
 *
 * 1. **`/` 必须在行首才触发**（03 §4.3）。不加这条，`~/work/a.md` 里的斜杠会弹菜单。
 * 2. **解析中禁止发送**（03 §4.4），且文案要说清"在本机解析" —— 这是 K6/Q3 的对外表达点，
 *    而它必须为真：08 §4 保证没有云端兜底路径。
 * 3. **完全访问必须二次确认**（10 §2.4）。不确认就不改档、也不发送。
 * 4. **`allowed:false` 的档位渲染为禁用并显示原因，不隐藏**（10 §2 / F4）。
 * 5. **模型不可用时不静默降级**（03 §8）：插 danger 提示条 + 禁用发送，而不是换一个模型继续。
 *
 * ## 为什么不用 contentEditable
 *
 * `@` token 在截图里是"不可分割的块"，contentEditable 是最直观的实现。但它带来
 * 选区、输入法、撤销栈三处需要自己重做的行为，而 03 §4.2 真正要的只是
 * "底层同时维护 text + textElements"。所以这里用 `<textarea>` 存文本、
 * 用 `mentions` 数组存结构，渲染时叠一层 token 显示层。
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';

import { renderIcon } from './icons.js';
import { parseGoalCommand } from '../../shared/goal-command.js';
import { isImportCommand } from '../../shared/import-command.js';
import type { ComposerReferenceView } from '../../shared/ipc.js';
import { isMemoriesCommand } from '../../shared/memory-command.js';
import { tokenSpans } from '../../shared/reference-token.js';
import { skillToken } from '../../shared/skill-token.js';
import { unknownLeadingCommand } from '../../shared/slash-command.js';
import { Menu, InlineSelect, ModelSelect, Popover, type ModelOption } from './menu.js';
import { Badge, Banner, Dialog, GhostButton, PillButton } from './primitives.js';

export const COMPOSER_PLACEHOLDER = '输入需求，或描述你想完成的工作';

export type AttachmentKind = 'image' | 'document' | 'code' | 'archive';
export type AttachmentState = 'parsing' | 'ready' | 'failed';

export interface Attachment {
  readonly imageEditIndex?: number | undefined;
  readonly textProcessing?:
    | {
        readonly state: string;
        readonly completed?: number | undefined;
        readonly total?: number | undefined;
        readonly failed?: number | undefined;
      }
    | undefined;
  readonly id: string;
  readonly name: string;
  readonly kind: AttachmentKind;
  readonly sizeLabel: string;
  readonly state: AttachmentState;
  /** 与发送共用当前模型筛选后的引用，原文件引用和 OCR 结果可能与文件类型不同。 */
  readonly references?: readonly ComposerReferenceView[] | undefined;
  /** 0–100，仅 `parsing` 时有意义 */
  readonly progress?: number | undefined;
  readonly error?: string | undefined;
  /**
   * 有值 = 这个失败还能「以原始文件引用」（03 §4.4）：原文件已落盘，agent 可以自己用 shell 读。
   * 被闸门拒掉的（超大、超数量、坏压缩包）和读不到的没有这条路 —— 原文件根本没保存下来，
   * 给它们画这个按钮，点了什么都不会发生。
   */
  readonly rawReference?: unknown;
  /**
   * 附件照常发送、但有一部分没发出去时的说明。
   * 现在只有一种：当前模型读不了图，文档里的插图被留下了（03 §8）。
   */
  readonly notice?: string | undefined;
}

export type MentionCategory = 'file' | 'upload' | 'skill' | 'library';

export interface MentionCandidate {
  readonly id: string;
  readonly label: string;
  /** 技能的协议内部名；非技能候选可省略。 */
  readonly name?: string | undefined;
  readonly category: MentionCategory;
  /** 插入到 `UserInput` 时的形态：技能是 `Skill`，其余是 `Mention`（03 §4.2） */
  readonly insertAs: 'mention' | 'skill';
  readonly path?: string | undefined;
}

/** 当前草稿里已就绪、且有路径的附件。`@` 用来再次引用，不另走一遍文件搜索。 */
export function uploadMentionCandidates(
  attachments: readonly {
    readonly id: string;
    readonly name: string;
    readonly state: string;
    readonly references?: readonly { readonly type: string; readonly path?: string }[] | undefined;
  }[],
): MentionCandidate[] {
  return attachments.flatMap((attachment) => {
    if (attachment.state !== 'ready') return [];
    const reference = attachment.references?.find(
      (item) => (item.type === 'mention' || item.type === 'localImage') && item.path,
    );
    if (!reference?.path) return [];
    return [
      {
        id: `upload:${attachment.id}`,
        label: attachment.name,
        category: 'upload' as const,
        insertAs: 'mention' as const,
        path: reference.path,
      },
    ];
  });
}

const CATEGORY_LABEL: Readonly<Record<MentionCategory, string>> = {
  file: '工作空间文件',
  upload: '已上传附件',
  skill: '技能',
  library: '资料库',
};

export interface SlashCommand {
  readonly insertText?: string | undefined;
  readonly id: string;
  readonly label: string;
  /**
   * `skill` = 插入技能并发给模型；`local` = 前端/服务层直接执行，**不发给模型**。
   * 两类在菜单里必须能区分（03 §4.3），否则用户会以为 `/清空` 被当成提示词发出去了。
   */
  readonly kind: 'skill' | 'local';
}

export interface SelectOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
  /** F4：`permissionProfile/list` 返回的 `allowed`。false 时禁用并给原因，不隐藏 */
  readonly allowed?: boolean | undefined;
  readonly disabledReason?: string | undefined;
  /** 完全访问用危险色，不包装成"更强模式"（10 §2.4） */
  readonly danger?: boolean | undefined;
}

export type ComposerRunState = 'idle' | 'running' | 'over-budget';
export type ModeId = 'request-approval' | 'approve-for-me' | 'full-access';

export const AUTO_REVIEW_UNAVAILABLE_REASON = '安全自动审查还没接通';

/** 10 §2.4 三项。一句话原样显示。 */
export const MODE_OPTIONS: readonly SelectOption[] = [
  {
    id: 'request-approval',
    label: '请求批准',
    description: '编辑工作空间外的文件或使用互联网时询问你',
  },
  {
    id: 'approve-for-me',
    label: '帮我批准',
    description: '仅对检测到的风险操作请求批准',
  },
  {
    id: 'full-access',
    label: '完全访问',
    description: '可以读写这台电脑上的文件并联网',
    danger: true,
  },
];

export const FULL_ACCESS_CONFIRM = {
  title: '开启完全访问？',
  confirmLabel: '仅当前任务使用完全访问',
  writes: '读写这台电脑上的文件（工作空间内外）',
  network: '使用互联网',
  deletes: '执行删除文件的命令前仍会问你一次',
  hardBlock: '系统目录、密钥与凭据、EvoWork 自身配置仍会被拦截，完全访问也不能绕过。',
  scope: '这次确认只对当前任务生效，不会改掉默认档。',
} as const;

/**
 * Composer 审批三档。帮我批准 / 完全访问可按能力置灰，禁用项仍出现在菜单里。
 */
export function composerModeOptions(
  input: {
    readonly approvalsReviewerAvailable?: boolean | undefined;
    readonly fullAccessAllowed?: boolean | undefined;
    readonly fullAccessDisabledReason?: string | undefined;
  } = {},
): readonly SelectOption[] {
  const reviewerOk = input.approvalsReviewerAvailable !== false;
  const fullOk = input.fullAccessAllowed !== false;
  return MODE_OPTIONS.map((option) => {
    if (option.id === 'approve-for-me' && !reviewerOk) {
      return { ...option, allowed: false, disabledReason: AUTO_REVIEW_UNAVAILABLE_REASON };
    }
    if (option.id === 'full-access' && !fullOk) {
      return {
        ...option,
        allowed: false,
        disabledReason: input.fullAccessDisabledReason ?? '当前系统的隔离能力有限，已停用完全访问',
      };
    }
    return { ...option, allowed: true };
  });
}

/** 05 §6：选择器只消费已经能用的插件，不负责安装。 */
export interface ComposerPlugin {
  readonly id: string;
  readonly kind: 'skill' | 'connector';
  readonly displayName: string;
  readonly description: string;
  readonly category: string;
  readonly defaultPrompt?: string | undefined;
}

export interface ComposerProps {
  readonly pickScene?: (() => void) | undefined;
  readonly suggestion?: { readonly title: string; readonly prompt: string } | undefined;
  readonly suggestionBusy?: boolean | undefined;
  readonly onAcceptSuggestion?: (() => void) | undefined;
  readonly onDismissSuggestion?: (() => void) | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSend: () => void;

  readonly attachments?: readonly Attachment[] | undefined;
  readonly onToggleImageEdit?: ((id: string, editing: boolean) => void) | undefined;
  readonly onRemoveAttachment?: ((id: string) => void) | undefined;
  readonly onInstallAttachmentSkill?: ((id: string) => void) | undefined;
  readonly skillInstalling?: boolean | undefined;
  readonly onAttachmentTextAction?:
    | ((
        id: string,
        action: 'ocr' | 'continue' | 'stop' | 'partial' | 'join',
        rotation?: 0 | 90 | 180 | 270,
      ) => void)
    | undefined;
  readonly onReferAsRaw?: ((id: string) => void) | undefined;

  readonly mentionCandidates?: readonly MentionCandidate[] | undefined;
  readonly onSearchMentions?: ((query: string) => Promise<readonly MentionCandidate[]>) | undefined;
  readonly slashCommands?: readonly SlashCommand[] | undefined;
  /** 已绑定技能的显示名与内部名。草稿开头的 `/词` 不在其中、也不是本地命令时禁止发送 */
  readonly boundSkillLabels?: readonly string[] | undefined;
  /** 已绑定引用在草稿里的可见文本。退格整块删除，并画底色（03 §4.2） */
  readonly boundTokens?: readonly string[] | undefined;
  readonly onRunLocalCommand?: ((id: string) => void) | undefined;
  readonly onInsertReference?: ((candidate: MentionCandidate) => void) | undefined;
  readonly onRunSkillCommand?: ((id: string) => void) | undefined;

  readonly onPickFolder?: (() => void) | undefined;
  readonly onNewTaskInOtherProject?: (() => void) | undefined;
  readonly workspaceLocked?: boolean | undefined;
  readonly workspaceLabel?: string | undefined;
  readonly environmentBusy?: boolean | undefined;
  /** 启动时核对待确认发送，期间锁定操作，但没有文件正在准备。 */
  readonly sendRecoveryPending?: boolean | undefined;
  readonly workspaces?: readonly SelectOption[] | undefined;
  readonly workspaceId?: string | undefined;
  readonly onWorkspaceChange?: ((id: string) => void) | undefined;

  readonly permissions?: readonly SelectOption[] | undefined;
  readonly permissionId?: string | undefined;
  readonly onPermissionChange?: ((id: string) => void) | undefined;

  readonly mode?: ModeId | undefined;
  readonly onModeChange?: ((mode: ModeId) => void) | undefined;
  /**
   * 审批三档。不传时用 `composerModeOptions()` 的默认三项。
   * 调用方把「帮我批准未接通 / Windows 停用完全访问」编进 `allowed:false`。
   */
  readonly modeOptions?: readonly SelectOption[] | undefined;

  readonly models?: readonly ModelOption[] | undefined;
  readonly modelId?: string | undefined;
  readonly onModelChange?: ((id: string) => void) | undefined;
  /** 哪些控件被用户显式改过（03 §2.5 的圆点） */
  readonly overrides?:
    Readonly<Partial<Record<'model' | 'permission' | 'mode', boolean>>> | undefined;
  readonly onResetOverride?: ((key: 'model' | 'permission' | 'mode') => void) | undefined;

  readonly runState?: ComposerRunState | undefined;
  readonly onInterrupt?: (() => void) | undefined;
  readonly onAddBudget?: (() => void) | undefined;

  /** 模型不可用（网关不通 / 未登录 / 没配模型）。**不静默降级**（03 §8） */
  readonly modelUnavailable?:
    | {
        readonly text: string;
        readonly reason?: string | undefined;
        readonly onFix?: () => void;
        /** 缺省是「检查模型接入」。没配模型时改成「去设置添加模型」 */
        readonly fixLabel?: string | undefined;
      }
    | undefined;
  /** 网关声明模型不支持音频输入时隐藏麦克风，而不是点了报错（03 §4.7） */
  readonly micAvailable?: boolean | undefined;
  readonly onMic?: (() => void) | undefined;

  /** 04 §5.4 排队追问 */
  readonly queued?: readonly { readonly id: string; readonly text: string }[] | undefined;
  readonly onQueueResume?: (() => void) | undefined;
  readonly onQueueRemove?: ((id: string) => void) | undefined;
  readonly onQueueUpdate?: ((id: string, text: string) => void) | undefined;
  readonly onQueueMove?: ((id: string, direction: -1 | 1) => void) | undefined;
  /** 04 §5.5「立即插话」：开启时走 `turn/steer` 而非入队。**默认排队** */
  readonly steer?: boolean | undefined;
  readonly onSteerChange?: ((steer: boolean) => void) | undefined;
  readonly sendFeedback?: string | undefined;

  /** 本机并发已满（Q11：3）→ 发送按钮变「排队中（前面 N 个）」 */
  readonly queuePosition?: number | undefined;
  readonly onAttachImageEdit?: (() => void) | undefined;
  readonly onAttach?: (() => void) | undefined;
  readonly onFilesAdded?: ((files: readonly File[]) => void) | undefined;
  /** `+` 菜单中的已接通入口；未提供的动作不会显示。 */
  readonly onOpenLibrary?: (() => void) | undefined;
  readonly onOpenPlugins?: (() => void) | undefined;
  readonly onManagePlugins?: (() => void) | undefined;
  /**
   * 已安装、可信、当前可用的插件。`undefined` 表示目录还在读；
   * 空数组表示读完了但没有可选项（05 §6）。
   */
  readonly plugins?: readonly ComposerPlugin[] | undefined;
  /** 选中后把精确插件引用与默认提示交给外层，不发送。 */
  readonly onUsePlugin?: ((plugin: ComposerPlugin, prompt: string) => void) | undefined;
  /**
   * 策略包超期只读（R11 / 11 §8）。有值时禁用发送并显示这句话。
   * 与 `modelUnavailable` 分开：那条是「检查模型接入」，这条是连企业网更新策略。
   */
  readonly sendLockedReason?: string | undefined;
  readonly startupPending?: boolean | undefined;
}

/** 触发中的补全菜单：`@` 引用上下文，行首 `/` 本地指令与技能。 */
interface Trigger {
  readonly kind: '@' | '/';
  /** 触发字符在 `value` 中的下标 */
  readonly start: number;
  readonly query: string;
}

/**
 * 从光标位置反推当前是否处于一个补全触发里。
 *
 * 导出是为了单独测：`/` 的行首约束（03 §4.3）是这里唯一容易写错的地方，
 * 而通过 UI 测它要先造出正确的光标状态，噪音比信号多。
 */
export function detectTrigger(value: string, caret: number): Trigger | null {
  for (let i = caret - 1; i >= 0; i -= 1) {
    const ch = value[i] as string;
    if (/\s/u.test(ch)) break;
    if (ch === '@') {
      // 紧跟在邮箱用字符后面的是邮箱或账号（`jarod@foo.com`），不是引用
      if (i > 0 && /[A-Za-z0-9._%+-]/u.test(value[i - 1] as string)) break;
      return { kind: ch, start: i, query: value.slice(i + 1, caret) };
    }
    // `/` 必须在行首，否则 `~/work/a.md` 会误触发；不在行首时继续往前找，`@src/app` 才不断
    if (ch === '/' && (i === 0 || value[i - 1] === '\n')) {
      return { kind: ch, start: i, query: value.slice(i + 1, caret) };
    }
  }
  return null;
}

/** 03 §4.4：解析中的附件数量决定发送是否可用与提示文案。 */
/**
 * 失败附件的原因，**同一句话只说一次**。
 *
 * 附件条是定高、不换行的（放不下一句话），所以原因写在列表下面。以前原因哪儿都没画：
 * 界面上只有一个「解析失败」，用户不知道是文件坏了、太大了、还是一次选多了。
 * 按原因合并，是因为一次选 23 个时后 3 个拿到的是同一句「前 20 个照常处理…」。
 */
export function failureReasons(
  attachments: readonly Attachment[],
): readonly { readonly reason: string; readonly names: readonly string[] }[] {
  const byReason = new Map<string, string[]>();
  for (const attachment of attachments) {
    if (attachment.state !== 'failed') continue;
    const reason = attachment.error?.trim() || '这个文件没能添加。';
    byReason.set(reason, [...(byReason.get(reason) ?? []), attachment.name]);
  }
  return [...byReason].map(([reason, names]) => ({ reason, names }));
}

function attachmentSendNote(attachments: readonly Attachment[]): string {
  if (attachments.some((a) => a.state === 'failed')) return UNADDED_ATTACHMENT_BLOCKS_SEND;
  if (attachments.some((a) => a.state === 'parsing')) {
    return attachments.some((a) => a.state === 'parsing' && a.textProcessing)
      ? '正在本机识别文字，完成后才能发送。'
      : '正在本机解析附件，完成后才能发送。';
  }
  // 摘要和路径按文件合计，文档插图按实际发出的张数统计。
  const counts = new Map<string, number>();
  const count = (label: string) => counts.set(label, (counts.get(label) ?? 0) + 1);
  const notices = new Set<string>();
  let hasPaths = false;
  let edits = 0;
  for (const { references = [], kind, textProcessing, notice } of attachments) {
    if (notice) notices.add(notice);
    const hasPath = references.some((ref) => ref.type === 'mention');
    hasPaths ||= hasPath;
    if (references.some((ref) => ref.type === 'text')) {
      const ocr = textProcessing?.state === 'complete' || textProcessing?.state === 'partial';
      const label = ocr ? '份识别文字摘录' : '份文档摘要';
      count(hasPath ? label + '及路径' : label);
    } else if (hasPath) {
      count('个文件的路径');
    }
    for (const ref of references) {
      if (ref.type === 'skill') count('个技能引用');
      if (ref.type !== 'localImage') continue;
      if (ref.purpose === 'imageEdit') {
        edits++;
        count('张待编辑图片的文件名和引用');
      } else {
        count(kind === 'image' ? '张图片' : '张文档插图');
      }
    }
  }
  const parts = [...counts].map(([label, n]) => `${n} ${label}`);
  if (!parts.length) return '此附件没有可发送的内容。';
  if (edits) notices.add('待编辑图片经确认后才上传。');
  if (edits > 1) notices.add('融合时请按图号说明用途，例如「把图 1 的产品放进图 2 的场景」。');
  if (hasPaths) notices.add('后续读取的内容也可能发给模型。');
  return `将向对话模型发送 ${parts.join('、')}。${[...notices].join('')}`;
}

/**
 * 还挂着没添加上的附件时不让发，并说为什么。
 *
 * App 层的 `send()` 本来就拒绝带着失败附件发送，而按钮以前只看「有没有正文」——
 * 有正文时按钮是亮的、点了什么都不发生。用户得先移除它、改用原始文件引用，
 * 或者（图片被模型能力拦下时）换一个能读图的模型。
 */
export const UNADDED_ATTACHMENT_BLOCKS_SEND = '有附件没添加上，先移除它或按提示处理，再发送。';

export function parsingCount(attachments: readonly Attachment[]): number {
  return attachments.filter((a) => a.state === 'parsing').length;
}

/**
 * 焦点不在任何可编辑控件里时，窗口里的 ⌘V 归输入框（03 §4.4）。
 *
 * 发完一条焦点停在「发送」上、点过对话区则落在 body 上 —— 这两处按 ⌘V
 * 以前什么都不发生，而「发完一条、去截图、回来粘贴」正是继续对话最常见的顺序。
 * 别的输入框（搜索、重命名、设置项）和打开着的模态框里的粘贴不能被抢走。
 */
export function pasteBelongsToComposer(target: EventTarget | null): boolean {
  const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  if (target instanceof Element && target.closest(editable)) return false;
  return document.querySelector('[aria-modal="true"]') === null;
}

const MIN_ROWS = 3;
const MAX_ROWS = 12;

export function Composer(props: ComposerProps) {
  const [moreOptions, toggleOptions] = useState(false);
  const attachments = props.attachments ?? [];
  const runState = props.runState ?? 'idle';
  const mode = props.mode ?? 'request-approval';
  const modeOptions = props.modeOptions ?? composerModeOptions();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const completionListId = useId();
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [textRotation, setTextRotation] = useState('auto');
  const [confirmTextAction, setConfirmTextAction] = useState<{
    id: string;
    action: 'ocr' | 'join';
  } | null>(null);
  const [confirmFullAccess, setConfirmFullAccess] = useState(false);
  /*
   * 正在编辑的排队项。**不能用 `window.prompt`** —— Electron 直接抛
   * 「prompt() is not supported.」，于是点 ✎ 之后什么都不会发生，而界面上没有任何提示。
   * 2026-09-26 由真窗口测试点出来；组件测试不点它，断言型 E2E 走的是
   * `updateQueuedInput` 这条桥，两边都碰不到这颗按钮。
   * 用 Dialog 与任务重命名保持同一套做法（sidebar.tsx 的「名称」）。
   */
  const [editingQueued, setEditingQueued] = useState<{ id: string; text: string } | null>(null);
  const [searchedMentions, setSearchedMentions] = useState<readonly MentionCandidate[]>([]);

  useEffect(() => {
    setTrigger((current) =>
      current &&
      props.value.slice(current.start, current.start + current.query.length + 1) !==
        `${current.kind}${current.query}`
        ? null
        : current,
    );
  }, [props.value]);

  useEffect(() => {
    if (trigger?.kind !== '@' || trigger.query.trim() === '' || !props.onSearchMentions) {
      setSearchedMentions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void props
        .onSearchMentions?.(trigger.query)
        .then((items) => {
          if (!cancelled) setSearchedMentions(items);
        })
        .catch(() => {
          if (!cancelled) setSearchedMentions([]);
        });
    }, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [props.onSearchMentions, trigger]);

  const interactionBusy = props.environmentBusy === true || props.sendRecoveryPending === true;
  const suggestion =
    props.value === '' &&
    attachments.length === 0 &&
    (props.queued ?? []).length === 0 &&
    runState === 'idle' &&
    !trigger &&
    !interactionBusy &&
    !props.sendLockedReason &&
    !props.modelUnavailable
      ? props.suggestion
      : undefined;
  const parsing = parsingCount(attachments);
  // 解析失败的附件还没有可发送内容；用户选择「以原始文件引用」后才会变成 ready。
  // 否则按钮看似可用，App 层却会因为没有文本或结构化引用而什么都不做。
  const empty =
    props.value.trim() === '' && !attachments.some((attachment) => attachment.state === 'ready');
  const goalCommand = parseGoalCommand(props.value);
  const localGoalControl = goalCommand !== undefined && goalCommand.action !== 'create';
  const memoryCommand = isMemoriesCommand(props.value) || isImportCommand(props.value);
  const localControl = localGoalControl || memoryCommand;
  const stoppingGoalControl = localGoalControl && goalCommand.action !== 'resume';
  const blockedByModel = props.modelUnavailable !== undefined && !localControl;
  const unadded = attachments.some((attachment) => attachment.state === 'failed');
  const unknownCommand = unknownLeadingCommand(props.value, props.boundSkillLabels ?? []);
  const unknownCommandHint = unknownCommand
    ? `没有「${unknownCommand}」这条指令，不会发给模型。指令和技能请从 / 菜单里选；要当普通文字发送，在开头多写一个 /。`
    : undefined;
  const sendDisabled =
    empty ||
    unknownCommand !== undefined ||
    (!localControl && parsing > 0) ||
    (!localControl && unadded) ||
    blockedByModel ||
    interactionBusy ||
    (props.sendLockedReason !== undefined && !stoppingGoalControl && !memoryCommand) ||
    (!memoryCommand && confirmFullAccess);

  const candidates = useMemo(() => {
    if (!trigger) return [];
    const q = trigger.query.toLowerCase();
    if (trigger.kind === '@') {
      const byId = new Map(
        [...(props.mentionCandidates ?? []), ...searchedMentions].map((candidate) => [
          candidate.id,
          candidate,
        ]),
      );
      return [...byId.values()]
        .filter((c) => c.category !== 'skill' && c.label.toLowerCase().includes(q))
        .map((candidate, order) => ({
          candidate,
          order,
          prefix: candidate.label.toLowerCase().startsWith(q),
        }))
        .sort(
          (left, right) => Number(right.prefix) - Number(left.prefix) || left.order - right.order,
        )
        .map(({ candidate }) => candidate)
        .slice(0, 8);
    }
    const skills = (props.mentionCandidates ?? [])
      .filter(
        (c) =>
          c.category === 'skill' &&
          (c.label.toLowerCase().includes(q) || c.name?.toLowerCase().includes(q)),
      )
      .slice(0, 8);
    const commands = (props.slashCommands ?? [])
      .filter((c) => c.kind === 'local' && c.label.toLowerCase().includes(q))
      // `/goal` 才展开暂停/恢复/清除，避免四条目标指令占满第一屏
      .filter((c) => q === 'goal' || !/^goal-(?:pause|resume|clear)$/u.test(c.id))
      .slice(0, 8);
    return [...commands, ...skills];
  }, [trigger, props.mentionCandidates, props.slashCommands, searchedMentions]);

  useEffect(() => {
    setActiveIndex((index) => (index < candidates.length ? index : 0));
  }, [candidates.length]);

  useEffect(() => {
    document
      .getElementById(`${completionListId}-option-${activeIndex}`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, candidates, completionListId]);

  const syncTrigger = useCallback((value: string, caret: number) => {
    setTrigger(detectTrigger(value, caret));
    setActiveIndex(0);
  }, []);

  const insertCompletion = useCallback(
    (label: string, prefix?: '@' | '/') => {
      if (!trigger) return;
      const before = props.value.slice(0, trigger.start);
      const after = props.value.slice(trigger.start + 1 + trigger.query.length);
      props.onChange(`${before}${prefix ?? trigger.kind}${label} ${after}`);
      setTrigger(null);
    },
    [trigger, props],
  );

  const tokenPieces = useMemo(() => {
    const spans = tokenSpans(props.value, props.boundTokens ?? []);
    const pieces: { key: string; text: string; token: boolean }[] = [];
    let cursor = 0;
    for (const span of spans) {
      if (span.start > cursor)
        pieces.push({
          key: `t${cursor}`,
          text: props.value.slice(cursor, span.start),
          token: false,
        });
      pieces.push({
        key: `k${span.start}`,
        text: props.value.slice(span.start, span.end),
        token: true,
      });
      cursor = span.end;
    }
    if (cursor < props.value.length)
      pieces.push({ key: `t${cursor}`, text: props.value.slice(cursor), token: false });
    return pieces;
  }, [props.boundTokens, props.value]);

  useEffect(() => {
    const caret = pendingCaret.current;
    const box = textareaRef.current;
    if (caret === null || !box) return;
    pendingCaret.current = null;
    box.setSelectionRange(caret, caret);
  }, [props.value]);

  const pasteSink = useRef({
    value: props.value,
    onChange: props.onChange,
    onFilesAdded: props.onFilesAdded,
  });
  pasteSink.current = {
    value: props.value,
    onChange: props.onChange,
    onFilesAdded: props.onFilesAdded,
  };
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const box = textareaRef.current;
      if (event.defaultPrevented || !box || !pasteBelongsToComposer(event.target)) return;
      const files = [...(event.clipboardData?.files ?? [])];
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (files.length > 0 && !pasteSink.current.onFilesAdded) return;
      if (files.length === 0 && text === '') return;
      event.preventDefault();
      box.focus();
      if (files.length > 0) {
        pasteSink.current.onFilesAdded?.(files);
        return;
      }
      const next = `${pasteSink.current.value}${text}`;
      pendingCaret.current = next.length;
      pasteSink.current.onChange(next);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  const rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, props.value.split('\n').length));

  function removeTokenAtCaret(key: 'Backspace' | 'Delete'): boolean {
    const box = textareaRef.current;
    if (!box) return false;
    const start = box.selectionStart ?? 0;
    const end = box.selectionEnd ?? start;
    const spans = tokenSpans(props.value, props.boundTokens ?? []);
    const collapsed =
      start === end
        ? spans.find((span) =>
            key === 'Backspace'
              ? start > span.start && start <= span.end
              : start >= span.start && start < span.end,
          )
        : undefined;
    const covering =
      start === end ? [] : spans.filter((span) => span.start < end && span.end > start);
    const range =
      collapsed ??
      (covering.length === 0
        ? undefined
        : {
            start: Math.min(start, ...covering.map((span) => span.start)),
            end: Math.max(end, ...covering.map((span) => span.end)),
          });
    if (!range || (start !== end && range.start === start && range.end === end)) return false;
    pendingCaret.current = range.start;
    const next = `${props.value.slice(0, range.start)}${props.value.slice(range.end)}`;
    props.onChange(next);
    syncTrigger(next, range.start);
    return true;
  }

  return (
    <section
      className="ew-composer"
      aria-label="输入区"
      data-run-state={runState}
      aria-busy={interactionBusy}
    >
      {props.environmentBusy ? <Banner tone="info">正在准备文件和工作目录…</Banner> : null}
      {/* 03 §8：模型不可用 → danger 条 + 禁用发送。**不换一个模型继续** */}
      {props.sendLockedReason ? (
        <Banner tone={props.startupPending ? 'info' : 'danger'}>{props.sendLockedReason}</Banner>
      ) : props.modelUnavailable ? (
        <Banner
          tone="danger"
          action={
            props.modelUnavailable.onFix ? (
              <PillButton onClick={props.modelUnavailable.onFix}>
                {props.modelUnavailable.fixLabel ?? '检查模型接入'}
              </PillButton>
            ) : undefined
          }
        >
          {props.modelUnavailable.text}
        </Banner>
      ) : null}

      {/* 04 §5.4 排队区 */}
      {(props.queued ?? []).length > 0 ? (
        <div className="ew-queue" aria-label="排队中的追问">
          <p className="ew-queue-title">排队中 ({(props.queued ?? []).length})</p>
          {runState !== 'running' && props.onQueueResume ? (
            <button type="button" className="ew-queue-remove" onClick={props.onQueueResume}>
              继续队列
            </button>
          ) : null}
          <ul className="ew-queue-list">
            {(props.queued ?? []).map((q, index, queued) => (
              <li key={q.id}>
                <span className="ew-queue-text">{q.text}</span>
                {props.onQueueMove ? (
                  <>
                    <button
                      type="button"
                      className="ew-queue-remove"
                      aria-label={`上移排队项：${q.text}`}
                      disabled={index === 0}
                      onClick={() => props.onQueueMove?.(q.id, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="ew-queue-remove"
                      aria-label={`下移排队项：${q.text}`}
                      disabled={index === queued.length - 1}
                      onClick={() => props.onQueueMove?.(q.id, 1)}
                    >
                      ↓
                    </button>
                  </>
                ) : null}
                {props.onQueueUpdate ? (
                  <button
                    type="button"
                    className="ew-queue-remove"
                    aria-label={`编辑排队项：${q.text}`}
                    onClick={() => setEditingQueued({ id: q.id, text: q.text })}
                  >
                    ✎
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ew-queue-remove"
                  aria-label={`删除排队项：${q.text}`}
                  onClick={() => props.onQueueRemove?.(q.id)}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div
        className="ew-composer-shell"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          const files = [...event.dataTransfer.files];
          if (files.length === 0) return;
          event.preventDefault();
          props.onFilesAdded?.(files);
        }}
      >
        <div className="ew-composer-input-card">
          {attachments.length > 0 ? (
            <>
              <ul className="ew-attachments">
                {attachments.map((a) => (
                  <li key={a.id} className="ew-attachment" data-state={a.state} data-kind={a.kind}>
                    <span className="ew-attachment-name">{a.name}</span>
                    {a.imageEditIndex !== undefined && props.onToggleImageEdit ? (
                      <button
                        type="button"
                        className="ew-attachment-fallback ew-image-purpose"
                        aria-pressed={a.imageEditIndex > 0}
                        aria-label={
                          a.name + (a.imageEditIndex ? '，切换为对话看图' : '，用于 AI 编辑')
                        }
                        title={a.imageEditIndex ? '切换为对话看图' : '仅将图片交给图片模型编辑'}
                        onClick={() => props.onToggleImageEdit?.(a.id, !a.imageEditIndex)}
                      >
                        {a.imageEditIndex ? '图 ' + a.imageEditIndex + ' · 编辑' : '用于 AI 编辑'}
                      </button>
                    ) : (
                      <span className="ew-attachment-size">{a.sizeLabel}</span>
                    )}
                    {a.name.toLowerCase() === 'skill.md' &&
                    a.state === 'ready' &&
                    props.onInstallAttachmentSkill ? (
                      <PillButton
                        variant="ghost"
                        disabled={props.skillInstalling}
                        onClick={() => props.onInstallAttachmentSkill?.(a.id)}
                      >
                        安装为全局技能
                      </PillButton>
                    ) : null}
                    {a.textProcessing && props.onAttachmentTextAction ? (
                      <>
                        {a.textProcessing.total ? (
                          <span>
                            已处理 {a.textProcessing.completed ?? 0}/{a.textProcessing.total} 页
                            {a.textProcessing.failed ? `，${a.textProcessing.failed} 页失败` : ''}
                          </span>
                        ) : null}
                        {a.state === 'parsing' ? (
                          <PillButton
                            variant="ghost"
                            onClick={() => props.onAttachmentTextAction?.(a.id, 'stop')}
                          >
                            停止识别
                          </PillButton>
                        ) : (
                          <>
                            <PillButton
                              variant="ghost"
                              onClick={() => setConfirmTextAction({ id: a.id, action: 'ocr' })}
                            >
                              {a.textProcessing.state === 'stopped' ||
                              a.textProcessing.state === 'partial'
                                ? '继续识别'
                                : '识别文字'}
                            </PillButton>
                            {['partial', 'stopped'].includes(a.textProcessing.state) &&
                            a.state !== 'ready' ? (
                              <PillButton
                                variant="ghost"
                                onClick={() => props.onAttachmentTextAction?.(a.id, 'partial')}
                              >
                                使用已完成部分
                              </PillButton>
                            ) : null}
                            <PillButton
                              variant="ghost"
                              onClick={() => setConfirmTextAction({ id: a.id, action: 'join' })}
                            >
                              加入资料库
                            </PillButton>
                          </>
                        )}
                      </>
                    ) : null}
                    {a.state === 'parsing' && !a.textProcessing ? (
                      <span className="ew-attachment-progress">解析中 {a.progress ?? 0}%</span>
                    ) : null}
                    {a.state === 'failed' ? (
                      <>
                        <Badge variant="danger">未添加</Badge>
                        {/* 失败不是死路：让 agent 自己用 shell 试（03 §4.4） */}
                        {a.rawReference ? (
                          <button
                            type="button"
                            className="ew-attachment-fallback"
                            onClick={() => props.onReferAsRaw?.(a.id)}
                          >
                            以原始文件引用
                          </button>
                        ) : null}
                      </>
                    ) : null}
                    <button
                      type="button"
                      className="ew-attachment-remove"
                      aria-label={`移除附件：${a.name}`}
                      onClick={() => props.onRemoveAttachment?.(a.id)}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
              {failureReasons(attachments).map(({ reason, names }) => (
                <p key={reason} className="ew-attachment-error" role="alert">
                  {names.map((name) => `《${name}》`).join('')}
                  {reason}
                </p>
              ))}
              <p className="ew-privacy-note" aria-live="polite">
                {attachmentSendNote(attachments)}
              </p>
            </>
          ) : null}

          <div className="ew-composer-field">
            <div ref={highlightRef} className="ew-composer-highlight" aria-hidden="true">
              {tokenPieces.map((piece) =>
                piece.token ? (
                  <span key={piece.key} className="ew-composer-token">
                    {piece.text}
                  </span>
                ) : (
                  <span key={piece.key}>{piece.text}</span>
                ),
              )}
            </div>
            <textarea
              ref={textareaRef}
              className="ew-composer-textarea"
              aria-label="需求输入"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={Boolean(trigger && candidates.length > 0)}
              aria-controls={trigger && candidates.length > 0 ? completionListId : undefined}
              aria-activedescendant={
                trigger && candidates[activeIndex]
                  ? `${completionListId}-option-${activeIndex}`
                  : undefined
              }
              placeholder={suggestion?.prompt ?? COMPOSER_PLACEHOLDER}
              rows={rows}
              value={props.value}
              onChange={(event) => {
                props.onChange(event.target.value);
                syncTrigger(
                  event.target.value,
                  event.target.selectionStart ?? event.target.value.length,
                );
              }}
              onPaste={(event) => {
                const files = [...event.clipboardData.files];
                if (files.length === 0) return;
                event.preventDefault();
                props.onFilesAdded?.(files);
              }}
              onScroll={(event) => {
                if (highlightRef.current)
                  highlightRef.current.scrollTop = event.currentTarget.scrollTop;
              }}
              onKeyDown={(event) => {
                // 组字时的回车、方向键、Esc 属于输入法：不选补全、不发送、不中断（03 §4.3）
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (
                  (event.key === 'Backspace' || event.key === 'Delete') &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.altKey &&
                  removeTokenAtCaret(event.key)
                ) {
                  event.preventDefault();
                  return;
                }
                if (
                  suggestion &&
                  !props.suggestionBusy &&
                  !event.shiftKey &&
                  !event.altKey &&
                  !event.ctrlKey &&
                  !event.metaKey
                ) {
                  if (
                    (event.key === 'Tab' || event.key === 'ArrowRight') &&
                    props.onAcceptSuggestion
                  ) {
                    event.preventDefault();
                    props.onAcceptSuggestion();
                    return;
                  }
                  if (event.key === 'Escape' && props.onDismissSuggestion) {
                    event.preventDefault();
                    props.onDismissSuggestion();
                    return;
                  }
                }
                if (trigger && candidates.length > 0) {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setActiveIndex((i) => (i + 1) % candidates.length);
                    return;
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setActiveIndex((i) => (i - 1 + candidates.length) % candidates.length);
                    return;
                  }
                  if (event.key === 'Enter' || event.key === 'Tab') {
                    event.preventDefault();
                    const chosen = candidates[activeIndex];
                    if (chosen) applyCandidate(chosen);
                    return;
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setTrigger(null);
                    return;
                  }
                }
                // ⏎ 发送，⇧⏎ 换行（截图与常规一致）
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  if (!sendDisabled) props.onSend();
                }
                // 04 §5.5：空草稿时 Esc 中断；有草稿时 Esc 留给输入，中断用 ⌘. 或停止按钮
                if (
                  runState === 'running' &&
                  ((event.metaKey && event.key === '.') ||
                    (event.key === 'Escape' && props.value.length === 0))
                ) {
                  event.preventDefault();
                  props.onInterrupt?.();
                }
              }}
            />
          </div>

          {trigger && candidates.length > 0 ? (
            <div className="ew-completion" data-kind={trigger.kind === '@' ? 'mention' : 'command'}>
              <Menu
                id={completionListId}
                semanticRole="listbox"
                itemId={(_item, index) => `${completionListId}-option-${index}`}
                ariaLabel={trigger.kind === '@' ? '引用候选' : '指令与技能候选'}
                activeId={candidates[activeIndex]?.id}
                items={candidates.map((c) =>
                  'category' in c
                    ? {
                        id: c.id,
                        label: c.label,
                        group: CATEGORY_LABEL[c.category],
                        description: CATEGORY_LABEL[c.category],
                      }
                    : {
                        id: c.id,
                        label: c.label,
                        group: c.kind,
                        // 本地指令必须与技能可区分：不加这个标注，用户会以为 `/清空` 发给了模型
                        description:
                          c.kind === 'local'
                            ? c.insertText
                              ? '本地指令 · 发送时执行，不发送给模型'
                              : '本地指令 · 选中即执行，不发送给模型'
                            : '技能',
                      },
                )}
                onSelect={(id) => {
                  const chosen = candidates.find((c) => c.id === id);
                  if (chosen) applyCandidate(chosen);
                }}
              />
            </div>
          ) : null}

          <div className="ew-composer-tool-row">
            <span className="ew-composer-add-anchor">
              <button
                type="button"
                className="ew-composer-attach"
                aria-label="添加内容"
                aria-expanded={addOpen || pluginsOpen}
                onClick={() => {
                  setPluginsOpen(false);
                  setAddOpen((value) => !value);
                }}
              >
                {renderIcon('plus')}
                {props.pickScene && '添加资料'}
              </button>
              <Popover open={addOpen} onClose={() => setAddOpen(false)}>
                {/*
                 * 「更多选项 / 权限」暂不进菜单：`bridge.send` 还不传
                 * permissionId，选了也不会进 turn/start。接上后再加回来。
                 */}
                <Menu
                  ariaLabel="添加内容"
                  items={[
                    ...(props.onAttachImageEdit
                      ? [
                          {
                            id: 'image-edit',
                            label: '添加图片用于 AI 编辑',
                            description: '上传与费用将在实际编辑前确认',
                            group: 'content',
                          },
                        ]
                      : []),
                    ...(props.onAttach
                      ? [
                          {
                            id: 'attach',
                            label: '添加本地文件',
                            description: '文件在本机处理，图片或文字可能随消息发给模型',
                            group: 'content',
                          },
                        ]
                      : []),
                    ...(props.onOpenLibrary
                      ? [
                          {
                            id: 'library',
                            label: '打开资料库',
                            description: '查找本机资料与产物',
                            group: 'content',
                          },
                        ]
                      : []),
                    ...(props.onOpenPlugins
                      ? [
                          {
                            id: 'use-plugins',
                            label: '使用插件',
                            description: '选择已安装的技能、连接器或专家',
                            group: 'plugins',
                          },
                        ]
                      : []),
                    ...(props.onManagePlugins
                      ? [
                          {
                            id: 'manage-plugins',
                            label: '管理插件',
                            group: 'plugins',
                          },
                        ]
                      : []),
                  ]}
                  onSelect={(id) => {
                    setAddOpen(false);
                    if (id === 'attach') props.onAttach?.();
                    if (id === 'image-edit') props.onAttachImageEdit?.();
                    if (id === 'library') props.onOpenLibrary?.();
                    if (id === 'use-plugins') {
                      setPluginsOpen(true);
                      props.onOpenPlugins?.();
                    }
                    if (id === 'manage-plugins') props.onManagePlugins?.();
                  }}
                />
              </Popover>
              {/*
               * 05 §6：锚在「+」上的轻量选择器。以前是贴着固定侧栏宽度的整屏抽屉，
               * 里面又套了三列项目卡，卡片会被抽屉裁掉，下面还空出一整列白。
               */}
              <Popover open={pluginsOpen} onClose={() => setPluginsOpen(false)}>
                <PluginPicker
                  plugins={props.plugins}
                  onClose={() => setPluginsOpen(false)}
                  onUse={(plugin, prompt) => {
                    setPluginsOpen(false);
                    props.onUsePlugin?.(plugin, prompt);
                  }}
                  onManage={
                    props.onManagePlugins
                      ? () => {
                          setPluginsOpen(false);
                          props.onManagePlugins?.();
                        }
                      : undefined
                  }
                />
              </Popover>
            </span>

            {props.pickScene && (
              <button
                className="ew-pick-scene"
                type="button"
                aria-expanded={moreOptions}
                onClick={() => toggleOptions((v) => !v)}
              >
                {renderIcon('settings')}
                {mode === 'full-access' ? '完全访问' : '设置'}
              </button>
            )}
            {(!props.pickScene || moreOptions) && (
              <>
                <InlineSelect
                  ariaLabel="审批档"

                  icon={renderIcon('sparkle')}
                  placeholder="请求批准"
                  value={mode}
                  options={modeOptions.map((option) => ({
                    id: option.id,
                    label: option.label,
                    description: option.description,
                    disabled: option.allowed === false,
                    disabledReason: option.disabledReason,
                    danger: option.danger,
                  }))}
                  overridden={props.overrides?.mode}
                  onResetOverride={() => props.onResetOverride?.('mode')}
                  onChange={(id) => {
                    if (id === 'full-access') {
                      setConfirmFullAccess(true);
                      return;
                    }
                    props.onModeChange?.(id as ModeId);
                  }}
                />

                <InlineSelect
                  ariaLabel="选择项目"
                  icon={renderIcon('folder')}
                  placeholder={props.workspaceLabel ?? '不使用项目'}
                  hideChevron={props.workspaceLocked}
                  value={props.workspaceLocked ? undefined : (props.workspaceId ?? 'no-project')}
                  options={
                    props.workspaceLocked
                      ? []
                      : [
                          {
                            id: 'no-project',
                            label: '不使用项目',
                            description: '附件和产物保存在这个任务的独立目录',
                          },
                          ...(props.workspaces ?? []).map((option) => ({
                            ...option,
                            disabled: option.allowed === false,
                            disabledReason: option.disabledReason,
                          })),
                        ]
                  }
                  disabled={interactionBusy}
                  disabledReason={
                    props.sendRecoveryPending ? '正在核对上次发送…' : '正在准备文件和工作目录…'
                  }
                  actions={
                    props.workspaceLocked
                      ? props.onNewTaskInOtherProject
                        ? [
                            {
                              id: 'new-in-project',
                              label: '在其他项目新建任务…',
                              onSelect: props.onNewTaskInOtherProject,
                            },
                          ]
                        : []
                      : props.onPickFolder
                        ? [
                            {
                              id: 'pick-folder',
                              label: '选择文件夹…',
                              onSelect: props.onPickFolder,
                            },
                          ]
                        : []
                  }
                  onChange={(id) => props.onWorkspaceChange?.(id)}
                />
              </>
            )}
            {props.pickScene && (
              <button type="button" className="ew-pick-scene" onClick={props.pickScene}>
                {renderIcon('catalog')}选场景
              </button>
            )}
            <span className="ew-composer-tool-spacer" />

            {props.models && (!props.pickScene || moreOptions) ? (
              <ModelSelect
                models={props.models}
                value={props.modelId}
                onChange={(id) => props.onModelChange?.(id)}
                overridden={props.overrides?.model}
                onResetOverride={() => props.onResetOverride?.('model')}
              />
            ) : null}

            {/* 03 §4.7：provider 不支持音频时**隐藏**麦克风，而不是点了报错 */}
            {props.micAvailable ? (
              <button
                type="button"
                className="ew-composer-mic"
                aria-label="语音输入"
                onClick={props.onMic}
              >
                {renderIcon('mic')}
              </button>
            ) : null}

            <SendButton
              runState={
                runState === 'running' ? runState : goalCommand || memoryCommand ? 'idle' : runState
              }
              hasDraft={props.value.trim() !== '' || attachments.length > 0}
              disabled={sendDisabled}
              parsing={localControl ? 0 : parsing}
              blockedReason={
                unknownCommandHint ??
                (!localControl && unadded ? UNADDED_ATTACHMENT_BLOCKS_SEND : undefined)
              }
              queuePosition={props.queuePosition}
              steer={props.steer}
              onSteerChange={props.onSteerChange}
              modeDisabled={interactionBusy}
              localCommand={Boolean(goalCommand || memoryCommand)}
              onSend={props.onSend}
              onInterrupt={props.onInterrupt}
              onAddBudget={props.onAddBudget}
            />
          </div>
        </div>
      </div>

      {unknownCommandHint && !(trigger && candidates.length > 0) ? (
        <p className="ew-send-feedback" role="status" aria-label="未识别的指令">
          {unknownCommandHint}
        </p>
      ) : null}
      {props.sendFeedback ? (
        <p className="ew-send-feedback" role="status" aria-label="发送状态">
          {props.sendFeedback}
        </p>
      ) : null}

      {editingQueued ? (
        <Dialog
          title="编辑排队中的输入"
          confirmLabel="保存"
          confirmDisabled={editingQueued.text.trim() === ''}
          onCancel={() => setEditingQueued(null)}
          onConfirm={() => {
            props.onQueueUpdate?.(editingQueued.id, editingQueued.text.trim());
            setEditingQueued(null);
          }}
        >
          <label className="ew-dialog-field">
            内容
            <input
              aria-label="排队项内容"
              value={editingQueued.text}
              onChange={(event) =>
                setEditingQueued((current) =>
                  current ? { ...current, text: event.target.value } : current,
                )
              }
            />
          </label>
        </Dialog>
      ) : null}

      {confirmTextAction ? (
        <Dialog
          title={confirmTextAction.action === 'join' ? '加入资料库' : '本机识别文字'}
          confirmLabel={confirmTextAction.action === 'join' ? '加入资料库' : '开始识别'}
          onCancel={() => setConfirmTextAction(null)}
          onConfirm={() => {
            const previous = attachments.find((a) => a.id === confirmTextAction.id)?.textProcessing
              ?.state;
            const action =
              confirmTextAction.action === 'ocr' &&
              ['partial', 'stopped'].includes(previous ?? '') &&
              textRotation === 'auto'
                ? 'continue'
                : confirmTextAction.action;
            props.onAttachmentTextAction?.(
              confirmTextAction.id,
              action,
              textRotation !== 'auto' ? (Number(textRotation) as 0 | 90 | 180 | 270) : undefined,
            );
            setConfirmTextAction(null);
          }}
        >
          <p>
            {confirmTextAction.action === 'join'
              ? '将此附件复制到本机资料目录，供以后跨任务检索。只处理你选择的文件。'
              : '在本机识别简体中文和英文印刷体，原文件保留。识别结果可能有误，请核对金额和编号。可以停止并继续，部分结果须单独选择后才引用。'}
          </p>
          {confirmTextAction.action === 'ocr' ? (
            <InlineSelect
              ariaLabel="识别方向"
              placeholder="自动判断"
              value={textRotation}
              options={[
                { id: 'auto', label: '自动判断' },
                ...['0', '90', '180', '270'].map((id) => ({ id, label: `旋转 ${id}°` })),
              ]}
              onChange={setTextRotation}
            />
          ) : null}
        </Dialog>
      ) : null}
      {confirmFullAccess ? (
        <Dialog
          title={FULL_ACCESS_CONFIRM.title}
          variant="danger"
          confirmLabel={FULL_ACCESS_CONFIRM.confirmLabel}
          onCancel={() => setConfirmFullAccess(false)}
          onConfirm={() => {
            setConfirmFullAccess(false);
            props.onModeChange?.('full-access');
          }}
        >
          <p className="ew-danger-confirm-scope">{FULL_ACCESS_CONFIRM.scope}</p>
          <ul className="ew-danger-confirm-list">
            <li>{FULL_ACCESS_CONFIRM.writes}</li>
            <li>{FULL_ACCESS_CONFIRM.network}</li>
            <li>{FULL_ACCESS_CONFIRM.deletes}</li>
          </ul>
          <p className="ew-danger-confirm-scope">{FULL_ACCESS_CONFIRM.hardBlock}</p>
        </Dialog>
      ) : null}
    </section>
  );

  function applyCandidate(chosen: MentionCandidate | SlashCommand): void {
    if ('kind' in chosen && chosen.insertText) {
      insertCompletion(chosen.insertText.replace(/^\//u, ''), '/');
      return;
    }
    if ('kind' in chosen && chosen.kind === 'local') {
      // 本地指令不进输入框，直接执行（03 §4.3）
      if (trigger) {
        const before = props.value.slice(0, trigger.start);
        const after = props.value.slice(trigger.start + 1 + trigger.query.length);
        props.onChange(`${before}${after}`);
      }
      setTrigger(null);
      props.onRunLocalCommand?.(chosen.id);
      return;
    }
    if ('category' in chosen) props.onInsertReference?.(chosen);
    else props.onRunSkillCommand?.(chosen.id);
    if ('category' in chosen && chosen.category === 'skill')
      insertCompletion(skillToken(chosen.label).slice(1), '/');
    else insertCompletion(chosen.label);
  }
}

function SendButton({
  runState,
  hasDraft,
  disabled,
  parsing,
  blockedReason,
  queuePosition,
  steer,
  onSteerChange,
  modeDisabled,
  localCommand,
  onSend,
  onInterrupt,
  onAddBudget,
}: {
  readonly runState: ComposerRunState;
  readonly hasDraft: boolean;
  readonly disabled: boolean;
  readonly parsing: number;
  readonly blockedReason?: string | undefined;
  readonly queuePosition?: number | undefined;
  readonly steer?: boolean | undefined;
  readonly onSteerChange?: ((steer: boolean) => void) | undefined;
  readonly modeDisabled?: boolean | undefined;
  readonly localCommand?: boolean | undefined;
  readonly onSend: () => void;
  readonly onInterrupt?: (() => void) | undefined;
  readonly onAddBudget?: (() => void) | undefined;
}): ReactNode {
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (runState !== 'running' || !hasDraft || localCommand || modeDisabled) {
      setMenuOpen(false);
    }
  }, [runState, hasDraft, localCommand, modeDisabled]);

  if (runState === 'running') {
    // 状态 1：运行中且未输入任何内容/附件时，只显示纯图标「停止」按钮（32×32），不展示灰掉的发送按钮
    if (!hasDraft) {
      return (
        <div className="ew-composer-run-actions">
          <button
            type="button"
            className="ew-stop-button"
            aria-label="停止"
            onClick={onInterrupt}
            title="停止当前任务（Esc / ⌘.）"
          >
            {renderIcon('stop')}
          </button>
        </div>
      );
    }
    // 状态 2 & 3：运行中开始打字或添加附件后，右侧滑出纯图标组合按钮（排队 [↑ | ▾] / 插话 [⚡ | ▾]）
    return (
      <div className="ew-composer-run-actions">
        <button
          type="button"
          className="ew-stop-button"
          aria-label="停止"
          onClick={onInterrupt}
          title="停止当前任务（Esc / ⌘.）"
        >
          {renderIcon('stop')}
        </button>
        {localCommand ? (
          <button
            type="button"
            className="ew-send-button"
            data-state={disabled ? 'disabled' : 'ready'}
            aria-label="发送"
            disabled={disabled}
            title={parsing > 0 ? `正在本地解析 ${parsing} 个文件…` : (blockedReason ?? '发送')}
            onClick={onSend}
          >
            {renderIcon('arrow-up')}
          </button>
        ) : (
          <span
            className="ew-send-split"
            data-state={disabled ? 'disabled' : 'ready'}
            data-send-mode={steer ? 'steer' : 'queue'}
          >
            <button
              type="button"
              className="ew-send-button ew-send-split-main"
              data-state={disabled ? 'disabled' : 'ready'}
              data-send-mode={steer ? 'steer' : 'queue'}
              aria-label={steer ? '立即插话' : '排队发送'}
              disabled={disabled}
              title={
                parsing > 0
                  ? `正在本地解析 ${parsing} 个文件…`
                  : (blockedReason ??
                    (steer
                      ? '立即插话：仅本次发送，发送后恢复排队'
                      : '排队发送：等待当前任务完成后处理'))
              }
              onClick={() => {
                setMenuOpen(false);
                onSend();
              }}
            >
              {renderIcon(steer ? 'bolt' : 'arrow-up')}
            </button>
            <button
              type="button"
              className="ew-send-split-trigger"
              aria-label="本次发送方式"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              data-state={disabled ? 'disabled' : 'ready'}
              data-send-mode={steer ? 'steer' : 'queue'}
              disabled={modeDisabled}
              title={
                steer
                  ? '本次发送方式：立即插话（仅本次发送，发送后恢复排队）'
                  : '本次发送方式：排队发送（等待当前任务完成后处理）'
              }
              onClick={() => setMenuOpen((value) => !value)}
            >
              <span aria-hidden="true">▾</span>
            </button>
            <Popover open={menuOpen} onClose={() => setMenuOpen(false)} align="end">
              <Menu
                ariaLabel="本次发送方式"
                items={[
                  {
                    id: 'queue',
                    label: '排队发送',
                    icon: renderIcon('arrow-up'),
                    checked: !steer,
                    description: '等当前回合完成后处理',
                  },
                  {
                    id: 'steer',
                    label: '立即插话',
                    icon: renderIcon('bolt'),
                    checked: Boolean(steer),
                    description: '仅本次发送，发送后恢复排队',
                  },
                ]}
                onSelect={(id) => {
                  setMenuOpen(false);
                  onSteerChange?.(id === 'steer');
                }}
              />
            </Popover>
          </span>
        )}
      </div>
    );
  }
  if (runState === 'over-budget') {
    return (
      <button
        type="button"
        className="ew-send-button"
        data-state="over-budget"
        aria-label="追加预算继续"
        onClick={onAddBudget}
      >
        追加预算继续
      </button>
    );
  }
  if (queuePosition !== undefined && queuePosition > 0) {
    // Q11：本机并发满了不阻塞输入，按钮告诉用户排在第几个
    return (
      <button
        type="button"
        className="ew-send-button"
        data-state="queued"
        aria-label={`排队中（前面 ${queuePosition} 个）`}
        onClick={onSend}
      >
        排队中（前面 {queuePosition} 个）
      </button>
    );
  }
  return (
    <button
      type="button"
      className="ew-send-button"
      data-state={disabled ? 'disabled' : 'ready'}
      aria-label={parsing > 0 ? `正在本地解析 ${parsing} 个文件…` : '发送'}
      title={parsing > 0 ? `正在本地解析 ${parsing} 个文件…` : blockedReason}
      disabled={disabled}
      onClick={onSend}
    >
      {parsing > 0 ? `正在本地解析 ${parsing} 个文件…` : renderIcon('arrow-up')}
    </button>
  );
}

const PLUGIN_PICKER_EMPTY = '还没有可用的插件。安装技能、信任连接器或创建专家后，就能从这里使用。';

function pluginPrompt(plugin: ComposerPlugin): string {
  return plugin.defaultPrompt ?? `使用「${plugin.displayName}」协助接下来的任务。`;
}

/** 05 §6：列出可直接使用的插件。定位由外层 Popover 负责，这里只画内容。 */
function PluginPicker(props: {
  readonly plugins: readonly ComposerPlugin[] | undefined;
  readonly onClose: () => void;
  readonly onUse: (plugin: ComposerPlugin, prompt: string) => void;
  readonly onManage?: (() => void) | undefined;
}) {
  return (
    <div className="ew-plugin-picker" role="dialog" aria-label="使用插件">
      <div className="ew-plugin-picker-bar">
        <p className="ew-plugin-picker-title">使用插件</p>
        <GhostButton label="关闭" onClick={props.onClose} />
      </div>
      {props.plugins === undefined ? (
        <p className="ew-menu-empty">正在读取…</p>
      ) : (
        <Menu
          ariaLabel="可用插件"
          emptyHint={PLUGIN_PICKER_EMPTY}
          items={props.plugins.map((plugin) => ({
            id: plugin.id,
            label: plugin.displayName,
            description: `${plugin.category} · ${plugin.description}`,
          }))}
          onSelect={(id) => {
            const plugin = props.plugins?.find((item) => item.id === id);
            if (plugin) props.onUse(plugin, pluginPrompt(plugin));
          }}
        />
      )}
      {props.onManage ? (
        <button type="button" className="ew-plugin-picker-manage" onClick={props.onManage}>
          管理插件 →
        </button>
      ) : null}
    </div>
  );
}
