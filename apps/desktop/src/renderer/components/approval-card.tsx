/**
 * 审批卡（10 §3 的四种子类型）+ 待确认吸顶条（10 §3.5）。
 *
 * ## 六条设计原则里最吃劲的两条（10 §1）
 *
 * 1. **每个审批都要能在 3 秒内判断** —— 所以「为什么需要确认」是必填的，
 *    它来自 `execpolicy` 的判定理由。**没有理由的审批等于让用户瞎点**（10 §3.2 原话）。
 * 2. **说清最坏后果，不说机制名** —— 不写「将使用 `SandboxPolicy::DangerFullAccess`」，
 *    写「可以读写这台电脑上的任何文件」。
 *
 * ## 三个不可放宽的细节
 *
 * · **命令超长时单行截断 + 「查看完整命令」，绝不省略中间部分**（10 §3.2）——
 *   中间省略号是注入攻击的最佳藏身处。
 * · **「本次任务内都允许」对批量变更不提供**（10 §3.3），由适配层的
 *   `allowsAcceptForSession` 判定，前端不自己判断。
 * · **Cancel 与 Decline 要分清**：前者结束整个动作，后者只拒绝这一次、agent 可换路。
 */
import { useEffect, useRef, useState } from 'react';

import { Badge, PillButton } from './primitives.js';

export type ApprovalKind = 'command' | 'fileChange' | 'permissions' | 'userInput' | 'mcp';
export type ApprovalDecision = 'accept' | 'acceptForSession' | 'decline' | 'cancel';

export interface ApprovalViewModel {
  readonly id: string;
  readonly kind: ApprovalKind;
  readonly threadId: string;
  /** 「为什么需要确认」——必填（10 §3.2）。缺它时组件会显式说明缺失，而不是留空 */
  readonly reason?: string | undefined;
  /** 命令的影响范围（删除文件 / 写入文件 / 需要联网 / 提升权限），由主进程的命令判定给出 */
  readonly impact?: string | undefined;
  readonly command?: string | undefined;
  readonly commandKind?: 'command' | 'writeStdin' | undefined;
  readonly questions?:
    | readonly {
        readonly id: string;
        readonly question: string;
        readonly options?: readonly { readonly label: string }[] | undefined;
        readonly isSecret?: boolean | undefined;
      }[]
    | undefined;
  readonly cwd?: string | undefined;
  /** `undefined` = 没查到清单，`[]` = 确实一个文件都不改。两者画法不同 */
  readonly changes?:
    | readonly {
        readonly path: string;
        readonly kind?: 'add' | 'delete' | 'update' | undefined;
        readonly outsideWorkspace?: boolean | undefined;
        readonly movePath?: string | undefined;
      }[]
    | undefined;
  readonly paths?: readonly { readonly path: string; readonly access: string }[] | undefined;
  readonly networkTargets?: readonly string[] | undefined;
  readonly purpose?: string | undefined;
  readonly question?: string | undefined;
  readonly options?: readonly { readonly id: string; readonly label?: string }[] | undefined;
  /** 内核的 MCP 工具审批：「范围」那几行（目标 · 会发送的内容 · 参数）。有它就按确认卡画 */
  readonly toolCall?: { readonly scope: readonly string[] } | undefined;
  /** 由适配层决定是否提供「本次任务内都允许」（10 §3.3） */
  readonly allowAcceptForSession: boolean;
  /** 已等待时长（10 §3.6：30 分钟后在列表里置顶并显示等待时间） */
  readonly waitedMs?: number | undefined;
  /** 无人值守（定时任务）：会在 10 分钟后自动拒绝，卡上要说清楚 */
  readonly unattended?: boolean | undefined;
}

/** 命令超长时的截断长度。**只截尾部，不省略中间**。 */
const COMMAND_PREVIEW_LIMIT = 160;

/**
 * 系统为未绑定文件夹的任务自动分配的默认沙箱目录（`~/.evowork/workspaces/<uuid>`）。
 * 在主卡片上展示这串 UUID 对用户没有决策价值，收进「查看技术详情」即可；
 * 用户绑定的真实目录或非默认路径仍在卡片正文直接展示。
 */
const DEFAULT_SANDBOX_CWD_RE =
  /(?:^|[\\/])\.evowork[\\/]workspaces[\\/][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[\\/]|$)/i;

export function isDefaultSandboxCwd(cwd: string | undefined): boolean {
  if (!cwd) return true;
  return DEFAULT_SANDBOX_CWD_RE.test(cwd.trim());
}

/**
 * 模型写的 `justification` 常在末尾自带一句「是否允许？」，与卡片标题「需要你确认」及底部按钮重复。
 * 仅在前面已有完整说明时剥离末尾冗余反问，保留正文语义。
 */
export function cleanApprovalReason(raw: string): string {
  const trimmed = raw.trim();
  const stripped = trimmed.replace(
    /([。！？.!?]|[，,；;\s]+)(?:请确认)?(?:是否允许|允许吗|是否同意|要允许吗)[？?。!！]*$/u,
    (_match, lead: string, offset: number) => {
      if (offset === 0) return _match;
      return /^[。！？.!?]$/.test(lead) ? lead : '。';
    },
  );
  return stripped.trim();
}

function CommandBody({ approval }: { readonly approval: ApprovalViewModel }) {
  const [full, setFull] = useState(false);
  const command = approval.command ?? '';
  const tooLong = command.length > COMMAND_PREVIEW_LIMIT;
  // 只截尾部：中间省略号是注入攻击的最佳藏身处（10 §3.2）
  const shown = full || !tooLong ? command : `${command.slice(0, COMMAND_PREVIEW_LIMIT)}…`;
  return (
    <>
      <pre className="ew-approval-command">$ {shown}</pre>
      {approval.cwd ? <p className="ew-approval-cwd">在 {approval.cwd}</p> : null}
      {tooLong ? (
        <button type="button" className="ew-item-action" onClick={() => setFull((v) => !v)}>
          {full ? '收起' : '查看完整命令'}
        </button>
      ) : null}
    </>
  );
}

function FileChangeBody({ approval }: { readonly approval: ApprovalViewModel }) {
  /*
   * 拿不到清单是**第三种状态**，不是"零个文件"。
   * 内核的审批 RPC 只给 itemId，清单要从 item 流里反查；反查不到时
   * 说实话比编一个「0 个文件」强得多 —— 后者会让用户以为这次审批无关紧要。
   */
  if (!approval.changes) {
    return <p className="ew-approval-changes-unknown">拿不到这次的改动清单，请谨慎确认。</p>;
  }
  // 工作空间外的文件用 --warning 标注并**排在最前**（10 §3.3）
  const changes = [...approval.changes].sort(
    (a, b) => Number(b.outsideWorkspace ?? false) - Number(a.outsideWorkspace ?? false),
  );
  return (
    <ul className="ew-approval-changes">
      {changes.map((change, index) => (
        <li
          key={index}
          data-outside={change.outsideWorkspace ? 'true' : undefined}
          data-kind={change.kind}
        >
          <span className="ew-change-path">{change.path}</span>
          {change.movePath ? <span className="ew-change-path">→ {change.movePath}</span> : null}
          {change.kind === 'delete' ? <Badge variant="danger">删除</Badge> : null}
          {change.outsideWorkspace ? <Badge variant="warning">工作空间之外</Badge> : null}
        </li>
      ))}
    </ul>
  );
}

export function ApprovalCard({
  approval,
  onDecide,
  onAnswer,
  autoFocus = true,
}: {
  readonly approval: ApprovalViewModel;
  readonly onDecide: (decision: ApprovalDecision) => void;
  readonly onAnswer?: (answer: {
    readonly optionId?: string;
    readonly text?: string;
    /** 追问的逐题答案（问题 id → 答案） */
    readonly answers?: Readonly<Record<string, string>>;
  }) => void | undefined;
  readonly autoFocus?: boolean | undefined;
}) {
  const [draft, setDraft] = useState('');
  /** 追问的逐题草稿。密钥题的值只活在这里，不回显、不外传 */
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [technicalOpen, setTechnicalOpen] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);
  /*
   * `mcp` 有两种：MCP server 自己的表单（要你回答），和内核的工具审批（要你确认一次动作，
   * 带 `toolCall`）。后者画成表单的话就是「此授权表单暂不支持，无法批准」—— 批不了。
   */
  const isQuestion =
    approval.kind === 'userInput' || (approval.kind === 'mcp' && !approval.toolCall);
  const confirmationForm =
    approval.kind === 'mcp' &&
    approval.options?.some(
      (option) => option.id === 'confirm' || option.id === '确认本次上传与费用',
    );
  const dangerous =
    (approval.changes ?? []).some((c) => c.kind === 'delete') ||
    (approval.impact?.includes('删除') ?? false);
  // 清单没查到时按"不知道改了什么"说，不说"0 个文件"
  const fileImpact = approval.changes
    ? `将改动 ${approval.changes.length} 个文件`
    : '将改动文件（清单未知）';

  useEffect(() => {
    if (autoFocus) cardRef.current?.focus();
  }, [autoFocus]);

  const impactBadges: {
    readonly label: string;
    readonly variant: 'neutral' | 'warning' | 'danger';
  }[] =
    approval.kind === 'command'
      ? [
          // writeStdin 是往**已经在跑的进程**写输入，说成"运行命令"是错的
          approval.commandKind === 'writeStdin'
            ? { label: '向运行中程序输入', variant: 'warning' as const }
            : { label: '本机命令', variant: 'neutral' as const },
          ...(approval.impact
            ? approval.impact
                .split(/[、·]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .map((label) => ({
                  label,
                  variant: (label.includes('删除') ? 'danger' : 'warning') as 'warning' | 'danger',
                }))
            : []),
        ]
      : approval.kind === 'fileChange'
        ? [{ label: fileImpact, variant: dangerous ? 'danger' : 'warning' }]
        : approval.kind === 'permissions'
          ? [{ label: '扩大访问范围', variant: 'warning' }]
          : approval.kind === 'mcp' && approval.toolCall
            ? [{ label: approval.impact ?? '将让连接器执行一个操作', variant: 'warning' }]
            : [];

  const rawReason =
    (approval.kind === 'permissions' ? (approval.purpose ?? approval.reason) : approval.reason) ??
    approval.purpose ??
    '执行内核没有给出理由 —— 这本身值得警惕，建议先拒绝。';
  const displayReason = cleanApprovalReason(rawReason);
  const showCommandCwd = approval.kind === 'command' && !isDefaultSandboxCwd(approval.cwd);
  const hasScope =
    showCommandCwd ||
    approval.kind === 'fileChange' ||
    (approval.kind === 'mcp' && Boolean(approval.toolCall)) ||
    approval.kind === 'permissions';

  return (
    <section
      ref={cardRef}
      className="ew-approval-card"
      // 10 §8.1：审批卡用 role="alertdialog" 且焦点自动落到卡上
      role="alertdialog"
      aria-label={isQuestion && !confirmationForm ? '需要你回答' : '需要你确认'}
      tabIndex={-1}
      data-kind={approval.kind}
      data-tone={dangerous ? 'danger' : 'warning'}
    >
      <header className="ew-approval-header">
        <div className="ew-approval-header-main">
          <strong>{isQuestion && !confirmationForm ? '需要你回答' : '需要你确认'}</strong>
          {approval.unattended ? (
            // 定时任务的审批超时 10 分钟自动拒绝（10 §3.6）——必须在卡上说清楚
            <Badge variant="warning">无人值守 · 10 分钟后自动取消</Badge>
          ) : null}
          {approval.waitedMs !== undefined && approval.waitedMs >= 30 * 60_000 ? (
            <Badge variant="neutral">已等待 {Math.floor(approval.waitedMs / 60_000)} 分钟</Badge>
          ) : null}
        </div>
        {!isQuestion && impactBadges.length > 0 ? (
          <div className="ew-approval-impact">
            {impactBadges.map((badge, index) => (
              <Badge key={`${badge.label}-${index}`} variant={badge.variant}>
                {badge.label}
              </Badge>
            ))}
          </div>
        ) : null}
      </header>

      {isQuestion ? (
        <div className="ew-approval-question">
          {/*
            内核的追问是**一组**问题，逐题作答后一起提交（回复要按问题 id 归位）。
            `mcp` 是另一套协议（elicitation），仍走单问题 + 选项按钮那条路。
          */}
          {(approval.questions ?? []).length > 0 ? (
            <>
              {(approval.questions ?? []).map((item) => (
                <div key={item.id} className="ew-approval-one-question">
                  <p>{item.question}</p>
                  {(item.options ?? []).length > 0 ? (
                    <div className="ew-approval-options">
                      {(item.options ?? []).map((option) => (
                        <PillButton
                          key={option.label}
                          data-selected={answers[item.id] === option.label ? 'true' : undefined}
                          onClick={() =>
                            setAnswers((previous) => ({ ...previous, [item.id]: option.label }))
                          }
                        >
                          {option.label}
                        </PillButton>
                      ))}
                    </div>
                  ) : item.isSecret ? (
                    /*
                      答案是密钥：用 password 输入框，**没有小眼睛**（与 SecretInput 同一条
                      纪律）。明文 textarea 会让它出现在截图、录屏与肩后视线里。
                    */
                    <input
                      type="password"
                      className="ew-approval-answer"
                      aria-label={item.question || '回答'}
                      autoComplete="off"
                      value={answers[item.id] ?? ''}
                      onChange={(event) =>
                        setAnswers((previous) => ({ ...previous, [item.id]: event.target.value }))
                      }
                    />
                  ) : (
                    <textarea
                      className="ew-approval-answer"
                      aria-label={item.question || '回答'}
                      value={answers[item.id] ?? ''}
                      onChange={(event) =>
                        setAnswers((previous) => ({ ...previous, [item.id]: event.target.value }))
                      }
                    />
                  )}
                </div>
              ))}
              <PillButton variant="accent" onClick={() => onAnswer?.({ answers })}>
                回答
              </PillButton>
            </>
          ) : (
            <>
              <p>{approval.question}</p>
              {(approval.options ?? []).length > 0 ? (
                <div className="ew-approval-options">
                  {(approval.options ?? []).map((option) => (
                    <PillButton key={option.id} onClick={() => onAnswer?.({ optionId: option.id })}>
                      {option.label ?? option.id}
                    </PillButton>
                  ))}
                </div>
              ) : approval.kind === 'mcp' ? (
                <p>此授权表单暂不支持，无法批准。</p>
              ) : (
                <>
                  <textarea
                    className="ew-approval-answer"
                    aria-label="回答"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                  />
                  <PillButton variant="accent" onClick={() => onAnswer?.({ text: draft })}>
                    回答
                  </PillButton>
                </>
              )}
            </>
          )}
          {approval.kind === 'mcp' ? (
            <div className="ew-approval-actions">
              <PillButton onClick={() => onDecide('decline')}>拒绝</PillButton>
              <PillButton variant="ghost" onClick={() => onDecide('cancel')}>
                取消
              </PillButton>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          {/* 「为什么需要确认」是必填的（10 §3.2），直接作为正文主文案呈现。缺失时**显式说明缺失** ——
              留空会让用户以为这次审批没有理由，那正是"让用户瞎点"的开始 */}
          <p className="ew-approval-reason">{displayReason}</p>
          {hasScope ? (
            <div className="ew-approval-scope">
              {showCommandCwd ? <p className="ew-approval-cwd">目录：{approval.cwd}</p> : null}
              {approval.kind === 'fileChange' ? <FileChangeBody approval={approval} /> : null}
              {approval.kind === 'mcp' && approval.toolCall ? (
                <ul>
                  {approval.toolCall.scope.map((line, index) => (
                    <li key={`s${index}`}>{line}</li>
                  ))}
                </ul>
              ) : null}
              {approval.kind === 'permissions' ? (
                <ul>
                  {(approval.paths ?? []).map((entry, index) => (
                    <li key={`p${index}`}>
                      {entry.path} · {entry.access}
                    </li>
                  ))}
                  {(approval.networkTargets ?? []).map((target, index) => (
                    <li key={`n${index}`}>
                      {target === '互联网访问' ? target : `${target} · HTTPS`}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          <footer className="ew-approval-actions">
            <div className="ew-approval-actions-primary">
              {/* 范围最小化：默认按钮是"允许这一次"（10 §3.4） */}
              <PillButton variant="accent" onClick={() => onDecide('accept')}>
                允许这一次
              </PillButton>
              {approval.allowAcceptForSession ? (
                <PillButton onClick={() => onDecide('acceptForSession')}>
                  本次任务内都允许
                </PillButton>
              ) : null}
              <PillButton onClick={() => onDecide('decline')}>拒绝</PillButton>
              {/* Cancel 与 Decline 要分清：前者结束整个动作（10 §3.1） */}
              <PillButton variant="ghost" onClick={() => onDecide('cancel')}>
                结束这个动作
              </PillButton>
            </div>
            {approval.kind === 'command' ? (
              <button
                type="button"
                className="ew-item-action ew-approval-tech-toggle"
                aria-expanded={technicalOpen}
                onClick={() => setTechnicalOpen((value) => !value)}
              >
                {technicalOpen ? '收起技术详情' : '查看技术详情'}
              </button>
            ) : null}
          </footer>
          {approval.kind === 'command' && technicalOpen ? (
            <div className="ew-approval-technical">
              <CommandBody approval={approval} />
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * 待确认吸顶条（10 §3.5）。
 *
 * 审批卡内联在时间线上，但用户可能在别的页面或滚走了 —— 所以对话区顶部要有 `z-400` 的吸顶条；
 * 当待确认卡本身已经在当前可视区内时自动收起，避免屏幕上同时出现两处「需要你确认」。
 * **多个待审批按到达顺序逐个处理，不做"全部允许"**（10 §3.5 最后一句）。
 */
export function PendingApprovalBar({
  count,
  inView = false,
  onJump,
}: {
  readonly count: number;
  readonly inView?: boolean | undefined;
  readonly onJump: () => void;
}) {
  if (count === 0 || inView) return null;
  return (
    <div className="ew-approval-bar" role="status">
      <span>有 {count} 项待你确认</span>
      <PillButton onClick={onJump}>跳到第一项 ↓</PillButton>
      {/* 这里刻意没有"全部允许" —— 10 §3.5 明确不做 */}
    </div>
  );
}
