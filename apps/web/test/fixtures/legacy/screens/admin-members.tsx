/**
 * 成员页：邀请 · 行内动作 · 搜索筛选分页。
 *
 * 行内动作收进 ⋯ 菜单，而不是一行并排三个按钮加两个表单 —— 那是原先的样子，
 * 一个 `<td>` 里塞了两个 `<form>`。
 *
 * 「收回管理员」在只剩一名管理员时**禁用并给原因**（01 §6.3），
 * 不是让人点了再吃一个 403。
 */
import { useMemo, useState, type FormEvent } from 'react';

import {
  api,
  formatDay,
  formatQuota,
  quotaPercent,
  who,
  type AdminInvite,
  type AdminMember,
  type AdminUsage,
  type AdminUsageMember,
  type QuotaClassView,
} from '../../../../src/api.js';
import {
  Async,
  Badge,
  Banner,
  Button,
  Dialog,
  EmptyState,
  Field,
  FilterChip,
  ProgressBar,
  RowMenu,
  SearchInput,
  type MenuItem,
} from '../../../../src/components.js';
import { useAction, useAsync } from '../../../../src/use-async.js';

interface MembersData {
  readonly members: readonly AdminMember[];
  readonly invites: readonly AdminInvite[];
  readonly classes: readonly QuotaClassView[];
  readonly usage: AdminUsage;
}

type Filter = 'all' | 'admin' | 'exhausted' | 'pending';

const PAGE_SIZE = 8;

export function AdminMembers(props: {
  readonly inviteOpen: boolean;
  readonly onInviteOpen: (open: boolean) => void;
  readonly onToast: (text: string) => void;
}) {
  const action = useAction();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const [quotaFor, setQuotaFor] = useState<AdminMember | undefined>();
  const [classFor, setClassFor] = useState<AdminMember | undefined>();
  const [revokeAdminFor, setRevokeAdminFor] = useState<AdminMember | undefined>();
  const [removingFor, setRemovingFor] = useState<AdminMember | undefined>();
  const [issued, setIssued] = useState<AdminInvite | undefined>();

  const loaded = useAsync<MembersData>(async () => {
    const [members, invites, classes, usage] = await Promise.all([
      api<{ members: AdminMember[] }>('/v1/admin/members'),
      api<{ invites: AdminInvite[] }>('/v1/admin/invites'),
      api<{ classes: QuotaClassView[] }>('/v1/admin/quota-classes'),
      api<AdminUsage>('/v1/admin/usage'),
    ]);
    if (!members.ok) return members;
    return {
      ok: true as const,
      data: {
        members: members.data.members,
        invites: invites.ok ? invites.data.invites : [],
        classes: classes.ok ? classes.data.classes : [],
        usage: usage.ok ? usage.data : { tenantUsed: 0, members: [] },
      },
    };
  }, []);

  /**
   * 对话框渲染在 `Async` 之外。
   *
   * 原先它们写在 children 分支里，于是**空态那条「邀请成员」点了没反应** ——
   * 空态走的是 `empty` 分支，children 根本没渲染。
   * 两个模块各自都对，合起来才是错的（CLAUDE.md §9.1）。
   */
  const classes =
    loaded.state.status === 'ready' ? loaded.state.data.classes : ([] as readonly QuotaClassView[]);

  return (
    <>
      {action.error ? <Banner tone="danger">{action.error}</Banner> : null}
      <Async
        state={loaded.state}
        onRetry={loaded.reload}
        isEmpty={(data) => data.members.length <= 1 && data.invites.length === 0}
        empty={
          <section className="ew-card">
            <EmptyState
              title="这个租户里只有你"
              description="发一封邮件，或生成一个邀请码。对方验证邮箱后就能用你配的默认模型。"
              action={
                <Button variant="primary" icon="plus" onClick={() => props.onInviteOpen(true)}>
                  邀请成员
                </Button>
              }
            />
          </section>
        }
        children={(data) => {
          const adminCount = data.members.filter((m) => m.role === 'admin').length;
          const usageOf = new Map<string, AdminUsageMember>(
            data.usage.members.map((row) => [row.id, row]),
          );
          const exhaustedCount = data.usage.members.filter((m) => m.exhausted).length;

          const matched = data.members.filter((member) => {
            const text = who(member).toLowerCase();
            if (query && !text.includes(query.toLowerCase())) return false;
            if (filter === 'admin') return member.role === 'admin';
            if (filter === 'exhausted') return usageOf.get(member.id)?.exhausted === true;
            if (filter === 'pending') return false;
            return true;
          });
          const pageRows = matched.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
          const showInvites = filter === 'all' || filter === 'pending';

          return (
            <>
              <div className="ew-actions">
                <SearchInput
                  label="搜索成员"
                  placeholder="搜索邮箱或姓名"
                  value={query}
                  onChange={(value) => {
                    setQuery(value);
                    setPage(0);
                  }}
                />
                <FilterChip
                  selected={filter === 'all'}
                  onClick={() => {
                    setFilter('all');
                    setPage(0);
                  }}
                >
                  全部 {data.members.length}
                </FilterChip>
                <FilterChip
                  selected={filter === 'admin'}
                  onClick={() => {
                    setFilter('admin');
                    setPage(0);
                  }}
                >
                  管理员 {adminCount}
                </FilterChip>
                <FilterChip
                  selected={filter === 'exhausted'}
                  onClick={() => {
                    setFilter('exhausted');
                    setPage(0);
                  }}
                >
                  已耗尽 {exhaustedCount}
                </FilterChip>
                <FilterChip
                  selected={filter === 'pending'}
                  onClick={() => {
                    setFilter('pending');
                    setPage(0);
                  }}
                >
                  邀请中 {data.invites.length}
                </FilterChip>
              </div>

              <div
                className="ew-table-wrap"
                role="region"
                aria-label="成员列表滚动区域"
                tabIndex={0}
              >
                <table className="ew-table">
                  <thead>
                    <tr>
                      <th>用户</th>
                      <th>角色</th>
                      <th>配额班级</th>
                      <th>当期用量</th>
                      <th data-align="right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {showInvites
                      ? data.invites.map((invite) => {
                          const isCode = invite.channel === 'code';
                          return (
                            <tr key={invite.id} data-tone="pending">
                              <td>
                                <span className="ew-cell-stack">
                                  {isCode ? (
                                    <span className="ew-mono">{invite.code ?? '邀请码'}</span>
                                  ) : (
                                    <span>{invite.email}</span>
                                  )}
                                  <span className="ew-micro">
                                    {isCode
                                      ? `邀请码 · ${inviteRole(invite.role)} · ${inviteUses(invite)} · `
                                      : ''}
                                    {formatDay(invite.expiresAt)}前有效
                                    {invite.invitedByEmail
                                      ? ` · ${invite.invitedByEmail} 发出`
                                      : ''}
                                  </span>
                                </span>
                              </td>
                              <td>
                                <Badge tone="info">邀请中</Badge>
                              </td>
                              <td className="ew-muted">{invite.quotaClass}</td>
                              <td className="ew-muted">—</td>
                              <td data-align="right">
                                <span className="ew-actions" data-align="end">
                                  {isCode ? (
                                    <>
                                      {invite.code ? (
                                        <Button
                                          size="sm"
                                          onClick={() =>
                                            void copyInviteCode(invite.code!, props.onToast)
                                          }
                                        >
                                          复制
                                        </Button>
                                      ) : null}
                                      <Button
                                        size="sm"
                                        busy={action.busy}
                                        onClick={() =>
                                          void action.run(
                                            () =>
                                              api<{ invite: AdminInvite }>(
                                                '/v1/admin/invites/rotate',
                                                {
                                                  method: 'POST',
                                                  body: JSON.stringify({ inviteId: invite.id }),
                                                },
                                              ),
                                            (data) => {
                                              if (data.invite.code) setIssued(data.invite);
                                              props.onToast('已更换邀请码，旧码立刻失效');
                                              loaded.reload();
                                            },
                                          )
                                        }
                                      >
                                        换码
                                      </Button>
                                    </>
                                  ) : (
                                    <Button
                                      size="sm"
                                      busy={action.busy}
                                      onClick={() =>
                                        void action.run(
                                          () =>
                                            api('/v1/admin/invites/resend', {
                                              method: 'POST',
                                              body: JSON.stringify({ inviteId: invite.id }),
                                            }),
                                          () => {
                                            props.onToast('已重发邀请，旧链接立刻失效');
                                            loaded.reload();
                                          },
                                        )
                                      }
                                    >
                                      重发
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="danger-ghost"
                                    busy={action.busy}
                                    onClick={() =>
                                      void action.run(
                                        () =>
                                          api('/v1/admin/invites/revoke', {
                                            method: 'POST',
                                            body: JSON.stringify({ inviteId: invite.id }),
                                          }),
                                        () => {
                                          props.onToast(isCode ? '已撤回邀请码' : '已撤回邀请');
                                          loaded.reload();
                                        },
                                      )
                                    }
                                  >
                                    撤回
                                  </Button>
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      : null}

                    {pageRows.map((member) => {
                      const usage = usageOf.get(member.id);
                      const lastAdmin = member.role === 'admin' && adminCount <= 1;
                      const items: readonly MenuItem[] = [
                        {
                          label: '设置额度上限…',
                          onClick: () => setQuotaFor(member),
                        },
                        {
                          label: '分配配额班级…',
                          onClick: () => setClassFor(member),
                        },
                        member.role === 'admin'
                          ? {
                              label: '收回管理员权限…',
                              separatorBefore: true,
                              disabled: lastAdmin,
                              disabledReason: '不能收回最后一名管理员，否则没人能进管理端了',
                              onClick: () => setRevokeAdminFor(member),
                            }
                          : {
                              label: '授予管理员权限',
                              separatorBefore: true,
                              onClick: () =>
                                void action.run(
                                  () =>
                                    api('/v1/admin/grant', {
                                      method: 'POST',
                                      body: JSON.stringify({ userId: member.id }),
                                    }),
                                  () => {
                                    props.onToast('已授予管理员');
                                    loaded.reload();
                                  },
                                ),
                            },
                        {
                          label: '移出租户…',
                          tone: 'danger',
                          separatorBefore: true,
                          disabled: lastAdmin,
                          disabledReason: '不能移出最后一名管理员，否则没人能进管理端了',
                          onClick: () => setRemovingFor(member),
                        },
                      ];
                      return (
                        <tr key={member.id}>
                          <td>
                            <span className="ew-cell">
                              <span className="ew-avatar">
                                {who(member).slice(0, 1).toUpperCase()}
                              </span>
                              <span className="ew-cell-stack">
                                <span>{who(member)}</span>
                              </span>
                            </span>
                          </td>
                          <td>
                            {member.role === 'admin' ? (
                              <Badge tone="accent">管理员</Badge>
                            ) : (
                              <span className="ew-muted">成员</span>
                            )}
                          </td>
                          <td className="ew-muted">{member.quotaClass}</td>
                          <td>
                            {usage ? (
                              <span className="ew-cell">
                                <span className="ew-cell-stack">
                                  <span className="ew-muted">
                                    {formatQuota(usage.used, usage.limit)}
                                  </span>
                                  {usage.limit > 0 ? (
                                    <ProgressBar
                                      percent={quotaPercent(usage.used, usage.limit)}
                                      tone={usage.exhausted ? 'danger' : 'accent'}
                                      label={`${who(member)} 的额度`}
                                    />
                                  ) : null}
                                </span>
                                {usage.exhausted ? <Badge tone="danger">已耗尽</Badge> : null}
                              </span>
                            ) : (
                              <span className="ew-muted">—</span>
                            )}
                          </td>
                          <td data-align="right">
                            <RowMenu label={`${who(member)} 的更多操作`} items={items} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="ew-table-foot">
                  <span className="ew-muted">
                    显示 {matched.length === 0 ? 0 : page * PAGE_SIZE + 1}–
                    {Math.min(matched.length, (page + 1) * PAGE_SIZE)}，共 {matched.length} 人
                  </span>
                  <span className="ew-grow" />
                  <Button
                    size="sm"
                    disabled={page === 0}
                    disabledReason="已经是第一页"
                    onClick={() => setPage((n) => n - 1)}
                  >
                    上一页
                  </Button>
                  <Button
                    size="sm"
                    disabled={(page + 1) * PAGE_SIZE >= matched.length}
                    disabledReason="已经是最后一页"
                    onClick={() => setPage((n) => n + 1)}
                  >
                    下一页
                  </Button>
                </div>
              </div>
            </>
          );
        }}
      />

      {props.inviteOpen ? (
        <InviteDialog
          classes={classes}
          busy={action.busy}
          error={action.error}
          onCancel={() => props.onInviteOpen(false)}
          onSubmit={(body) =>
            void action.run(
              () =>
                api<{ invite: AdminInvite }>('/v1/admin/invites', {
                  method: 'POST',
                  body: JSON.stringify(body),
                }),
              (data) => {
                props.onInviteOpen(false);
                loaded.reload();
                if (body.channel === 'code') {
                  if (data.invite.code) setIssued(data.invite);
                  else props.onToast('邀请码已生成');
                  return;
                }
                props.onToast(`邀请已发往 ${body.email}`);
              },
            )
          }
        />
      ) : null}

      {issued?.code ? (
        <Dialog
          title="邀请码已生成"
          confirmLabel="完成"
          cancelLabel="关闭"
          onCancel={() => setIssued(undefined)}
          onConfirm={() => setIssued(undefined)}
        >
          <p className="ew-muted">
            把这串码交给客户。对方在加入页填写自己的邮箱和密码，验证邮件通过后进入租户。
            {formatDay(issued.expiresAt)}前有效
            {issued.maxUses === 0 ? '，次数不限' : `，可用 ${issued.maxUses ?? 1} 次`}。
          </p>
          <p className="ew-mono">{issued.code}</p>
          <Button onClick={() => void copyInviteCode(issued.code!, props.onToast)}>
            复制邀请码
          </Button>
        </Dialog>
      ) : null}

      {quotaFor ? (
        <QuotaDialog
          member={quotaFor}
          busy={action.busy}
          onCancel={() => setQuotaFor(undefined)}
          onSubmit={(limit) =>
            void action.run(
              () =>
                api('/v1/admin/quota', {
                  method: 'POST',
                  body: JSON.stringify({ userId: quotaFor.id, limit }),
                }),
              () => {
                setQuotaFor(undefined);
                props.onToast('已更新额度上限');
                loaded.reload();
              },
            )
          }
        />
      ) : null}

      {classFor ? (
        <ClassDialog
          member={classFor}
          classes={classes}
          busy={action.busy}
          onCancel={() => setClassFor(undefined)}
          onSubmit={(quotaClass) =>
            void action.run(
              () =>
                api('/v1/admin/quota-class', {
                  method: 'POST',
                  body: JSON.stringify({ userId: classFor.id, quotaClass }),
                }),
              () => {
                setClassFor(undefined);
                props.onToast('已分配配额班级');
                loaded.reload();
              },
            )
          }
        />
      ) : null}

      {revokeAdminFor ? (
        <Dialog
          title="收回管理员权限？"
          confirmLabel="收回"
          confirmVariant="danger"
          busy={action.busy}
          onCancel={() => setRevokeAdminFor(undefined)}
          onConfirm={() =>
            void action.run(
              () =>
                api('/v1/admin/revoke', {
                  method: 'POST',
                  body: JSON.stringify({ userId: revokeAdminFor.id }),
                }),
              () => {
                setRevokeAdminFor(undefined);
                props.onToast('已收回管理员');
                loaded.reload();
              },
            )
          }
        >
          <p className="ew-muted">
            {who(revokeAdminFor)} 将变回普通成员，<b>人还在租户里</b>
            ，只是不能再配模型、加成员或签发策略包。撤的是权限，不是账号。
          </p>
        </Dialog>
      ) : null}

      {removingFor ? (
        <Dialog
          title={`移出「${who(removingFor)}」？`}
          confirmLabel="移出租户"
          confirmVariant="danger"
          busy={action.busy}
          onCancel={() => setRemovingFor(undefined)}
          onConfirm={() =>
            void action.run(
              () =>
                api('/v1/admin/members/remove', {
                  method: 'POST',
                  body: JSON.stringify({ userId: removingFor.id }),
                }),
              () => {
                setRemovingFor(undefined);
                props.onToast('已将成员移出租户并作废其云端会话');
                loaded.reload();
              },
            )
          }
        >
          <p className="ew-muted">
            移出后，{who(removingFor)} 的云端会话和托管额度会立刻失效，无法再调用本租户的默认模型。
            <b>其本机任务、产物与自定义模型密钥不受影响</b>。
          </p>
        </Dialog>
      ) : null}
    </>
  );
}

type InviteRequest =
  | { channel: 'email'; email: string; role: string; quotaClass: string }
  | { channel: 'code'; role: string; quotaClass: string; maxUses: number };

function InviteDialog(props: {
  readonly classes: readonly QuotaClassView[];
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly onCancel: () => void;
  readonly onSubmit: (body: InviteRequest) => void;
}) {
  const [mode, setMode] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('member');
  const [maxUses, setMaxUses] = useState('1');
  const defaultClass =
    props.classes.find((c) => c.name === 'default')?.name ?? props.classes[0]?.name ?? 'default';
  const [quotaClass, setQuotaClass] = useState(defaultClass);
  const classOptions: readonly QuotaClassView[] =
    props.classes.length > 0 ? props.classes : [{ name: 'default', tokensLimit: 0 }];
  const emailValid = useMemo(() => /.+@.+\..+/.test(email), [email]);
  const uses = Number(maxUses.trim());
  const usesValid = /^\d+$/.test(maxUses.trim()) && uses <= 10_000;
  const valid = mode === 'email' ? emailValid : usesValid;

  return (
    <Dialog
      title="邀请成员"
      confirmLabel={mode === 'email' ? '发出邀请' : '生成邀请码'}
      busy={props.busy}
      confirmDisabled={!valid}
      confirmDisabledReason={
        mode === 'email' ? '先填一个有效的邮箱' : '可用次数要是 0 到 10000 的整数'
      }
      onCancel={props.onCancel}
      onConfirm={() =>
        props.onSubmit(
          mode === 'email'
            ? { channel: 'email', email, role, quotaClass }
            : { channel: 'code', role, quotaClass, maxUses: uses },
        )
      }
    >
      <div className="ew-actions">
        <FilterChip selected={mode === 'email'} onClick={() => setMode('email')}>
          发邮件
        </FilterChip>
        <FilterChip selected={mode === 'code'} onClick={() => setMode('code')}>
          邀请码
        </FilterChip>
      </div>
      {mode === 'email' ? (
        <p className="ew-muted">
          对方<b>不需要先注册</b>
          ：邮件里的链接能同时建号并加入租户。链接 7 天有效，重发会让旧链接立刻失效。
        </p>
      ) : (
        <p className="ew-muted">
          不用先知道对方邮箱。把码交给客户，对方在加入页填自己的邮箱和密码。邀请码
          <b>不证明邮箱是他的</b>
          ，所以仍要先点验证邮件，通过后才进租户，并带上这里的角色和配额班级。码 7 天有效，填 0
          表示过期前不限次数。撤回或换码后，旧码立刻失效。
        </p>
      )}
      {mode === 'email' ? (
        <Field
          label="邮箱"
          name="email"
          type="email"
          required
          value={email}
          onChange={setEmail}
          placeholder="name@company.com"
        />
      ) : (
        <Field
          label="可用次数"
          name="maxUses"
          value={maxUses}
          onChange={setMaxUses}
          placeholder="1"
          hint="1 表示只能一个人用。0 表示在过期前不限次数。"
        />
      )}
      <div className="ew-field">
        <label className="ew-label" htmlFor="invite-role">
          角色
        </label>
        <select
          id="invite-role"
          className="ew-select"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          <option value="member">成员</option>
          <option value="admin">管理员</option>
        </select>
      </div>
      {mode === 'code' && role === 'admin' ? (
        <p className="ew-muted">拿到这个码的人会成为管理员，在次数用完或撤回之前都能用。</p>
      ) : null}
      <div className="ew-field">
        <label className="ew-label" htmlFor="invite-class">
          配额班级
        </label>
        <select
          id="invite-class"
          className="ew-select"
          value={quotaClass}
          onChange={(e) => setQuotaClass(e.target.value)}
        >
          {classOptions.map((cls) => (
            <option key={cls.name} value={cls.name}>
              {cls.name}
            </option>
          ))}
        </select>
      </div>
      {props.error ? <p className="ew-error ew-muted">{props.error}</p> : null}
    </Dialog>
  );
}

function inviteRole(role: string): string {
  return role === 'admin' ? '管理员' : '成员';
}

function inviteUses(invite: AdminInvite): string {
  const used = invite.useCount ?? 0;
  const max = invite.maxUses ?? 1;
  const pending = invite.pendingCount ?? 0;
  const wait = pending > 0 ? ` · ${pending} 人待验证` : '';
  if (max <= 0) return `已用 ${used} 次 · 不限次数${wait}`;
  return `已用 ${used} / ${max}${wait}`;
}

async function copyInviteCode(code: string, onToast: (text: string) => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(code);
    onToast('已复制邀请码');
  } catch {
    onToast('没能复制，请选中邀请码手动复制');
  }
}

function QuotaDialog(props: {
  readonly member: AdminMember;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onSubmit: (limit: number) => void;
}) {
  const [value, setValue] = useState('');
  const parsed = Number(value.replace(/[,\s]/g, ''));
  const valid = value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) props.onSubmit(parsed);
  }

  return (
    <Dialog
      title={`设置 ${who(props.member)} 的额度上限`}
      confirmLabel="保存上限"
      busy={props.busy}
      confirmDisabled={!valid}
      confirmDisabledReason="填一个不小于 0 的数字"
      onCancel={props.onCancel}
      onConfirm={() => props.onSubmit(parsed)}
    >
      <form onSubmit={submit}>
        <Field
          label="token 上限"
          name="limit"
          value={value}
          onChange={setValue}
          placeholder="5000000"
          hint={
            <>
              填 <b>0 表示不限</b>。这里只配上限，不收款 —— 没有充值、升级或套餐。
            </>
          }
        />
      </form>
    </Dialog>
  );
}

function ClassDialog(props: {
  readonly member: AdminMember;
  readonly classes: readonly QuotaClassView[];
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onSubmit: (quotaClass: string) => void;
}) {
  const [value, setValue] = useState(props.member.quotaClass);
  return (
    <Dialog
      title={`把 ${who(props.member)} 分到哪个班级`}
      confirmLabel="保存班级"
      busy={props.busy}
      onCancel={props.onCancel}
      onConfirm={() => props.onSubmit(value)}
    >
      <div className="ew-field">
        <label className="ew-label" htmlFor="assign-class">
          配额班级
        </label>
        <select
          id="assign-class"
          className="ew-select"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        >
          {props.classes.map((cls) => (
            <option key={cls.name} value={cls.name}>
              {cls.name} · {cls.tokensLimit <= 0 ? '不限' : `${cls.tokensLimit} tokens`}
            </option>
          ))}
        </select>
      </div>
      <p className="ew-muted">班级决定默认上限；单人的上限覆盖优先于班级。</p>
    </Dialog>
  );
}
