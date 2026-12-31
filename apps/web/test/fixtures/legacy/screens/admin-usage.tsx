/**
 * 用量与配额。
 *
 * **只有当期聚合**（Q43=A）：没有按人按天的曲线，也没有明细导出 ——
 * 那会在云端拼出一条「谁什么时候在用产品」的时间线，而那正是这个产品承诺不做的事。
 * 这句话画在页面上，不只写在文档里：它是对外承诺的一部分。
 *
 * 额度提醒的开关在这一页：用尽不自动换便宜模型（Q11），所以**必须提前说**，
 * 否则用户的第一感知是任务跑一半停住。
 */
import { useState, type FormEvent } from 'react';

import {
  api,
  formatQuota,
  formatTokens,
  quotaPercent,
  who,
  type AdminUsage,
  type QuotaClassView,
  type TenantSettingsView,
} from '../../../../src/api.js';
import {
  Async,
  Badge,
  Banner,
  Button,
  Checkbox,
  Dialog,
  Field,
  ProgressBar,
} from '../../../../src/components.js';
import { useAction, useAsync } from '../../../../src/use-async.js';

interface UsageData {
  readonly usage: AdminUsage;
  readonly classes: readonly QuotaClassView[];
  readonly settings: TenantSettingsView;
}

export function AdminUsagePage(props: { readonly onToast: (text: string) => void }) {
  const action = useAction();
  const [newClass, setNewClass] = useState(false);
  const [editingClass, setEditingClass] = useState<QuotaClassView | undefined>();
  const [deletingClass, setDeletingClass] = useState<QuotaClassView | undefined>();

  const loaded = useAsync<UsageData>(async () => {
    const [usage, classes, settings] = await Promise.all([
      api<AdminUsage>('/v1/admin/usage'),
      api<{ classes: QuotaClassView[] }>('/v1/admin/quota-classes'),
      api<TenantSettingsView>('/v1/admin/settings'),
    ]);
    if (!usage.ok) return usage;
    return {
      ok: true as const,
      data: {
        usage: usage.data,
        classes: classes.ok ? classes.data.classes : [],
        settings: settings.ok
          ? settings.data
          : { warnMember: true, warnPercent: 80, warnAdmin: true },
      },
    };
  }, []);

  return (
    <>
      {action.error ? <Banner tone="danger">{action.error}</Banner> : null}
      <Async
        state={loaded.state}
        onRetry={loaded.reload}
        children={(data) => {
          const sorted = [...data.usage.members].sort((a, b) => b.used - a.used);
          return (
            <>
              <div className="ew-cols">
                <section className="ew-card ew-col-main">
                  <span className="ew-cell-stack">
                    <span className="ew-muted">本租户当期总量</span>
                    <span className="ew-stat-value">{formatTokens(data.usage.tenantUsed)}</span>
                    <span className="ew-muted">tokens · 按 token 计量，不折算成套餐</span>
                  </span>
                </section>
                <section className="ew-card ew-col-side" data-tone="sunken">
                  <p className="ew-muted">
                    这一页<b>只有当期聚合</b>
                    。没有按人按天的曲线，也没有明细导出 ——
                    那会在云端拼出一条「谁什么时候在用产品」的时间线，而那正是这个产品承诺不做的事。
                  </p>
                </section>
              </div>

              <div className="ew-cols">
                <div className="ew-col-main">
                  <div
                    className="ew-table-wrap"
                    role="region"
                    aria-label="成员用量滚动区域"
                    tabIndex={0}
                  >
                    <table className="ew-table">
                      <thead>
                        <tr>
                          <th>用户</th>
                          <th>当期累计 / 上限</th>
                          <th>班级</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sorted.map((row) => (
                          <tr key={row.id}>
                            <td>{who(row)}</td>
                            <td>
                              <span className="ew-cell">
                                <span className="ew-cell-stack">
                                  <span className="ew-muted">
                                    {formatQuota(row.used, row.limit)}
                                  </span>
                                  {row.limit > 0 ? (
                                    <ProgressBar
                                      percent={quotaPercent(row.used, row.limit)}
                                      tone={row.exhausted ? 'danger' : 'accent'}
                                      label={`${who(row)} 的额度`}
                                    />
                                  ) : null}
                                </span>
                                {row.exhausted ? <Badge tone="danger">已耗尽</Badge> : null}
                              </span>
                            </td>
                            <td className="ew-muted">{row.quotaClass}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="ew-table-foot">
                      <span className="ew-muted">
                        按当期累计排序 · 共 {data.usage.members.length} 人
                      </span>
                    </div>
                  </div>
                </div>

                <aside className="ew-col-side">
                  <section className="ew-card">
                    <span className="ew-card-head">
                      <h2>配额班级</h2>
                      <span className="ew-grow" />
                      <Button variant="quiet" size="sm" onClick={() => setNewClass(true)}>
                        新建班级
                      </Button>
                    </span>
                    {data.classes.map((cls) => (
                      <span className="ew-list-row" key={cls.name}>
                        <span className="ew-grow">{cls.name}</span>
                        <span className="ew-muted">
                          {cls.tokensLimit <= 0
                            ? '不设上限'
                            : `${cls.tokensLimit.toLocaleString('zh-CN')} tokens`}
                        </span>
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => setEditingClass(cls)}
                          aria-label={`编辑班级 ${cls.name}`}
                        >
                          编辑
                        </Button>
                        {cls.name !== 'default' ? (
                          <Button
                            variant="danger-ghost"
                            size="sm"
                            onClick={() => setDeletingClass(cls)}
                            aria-label={`删除班级 ${cls.name}`}
                          >
                            删除
                          </Button>
                        ) : null}
                      </span>
                    ))}
                    <p className="ew-micro">
                      班级只配上限，不收款。单人可以在成员页覆盖。没有充值、升级或套餐。
                    </p>
                  </section>

                  <section className="ew-card">
                    <h2>用尽之前提醒</h2>
                    <Checkbox
                      label={`成员到 ${data.settings.warnPercent}% 时邮件提醒本人`}
                      checked={data.settings.warnMember}
                      onChange={(checked) => {
                        loaded.set({
                          ...data,
                          settings: { ...data.settings, warnMember: checked },
                        });
                        void action.run(() =>
                          api('/v1/admin/settings', {
                            method: 'POST',
                            body: JSON.stringify({ warnMember: checked }),
                          }),
                        );
                      }}
                    />
                    <WarnThresholdForm
                      key={data.settings.warnPercent}
                      value={data.settings.warnPercent}
                      busy={action.busy}
                      onSave={(warnPercent) => {
                        void action.run(
                          () =>
                            api<TenantSettingsView>('/v1/admin/settings', {
                              method: 'POST',
                              body: JSON.stringify({ warnPercent }),
                            }),
                          () => {
                            loaded.set({
                              ...data,
                              settings: { ...data.settings, warnPercent },
                            });
                            props.onToast(`已将提醒阈值更新为 ${warnPercent}%`);
                          },
                        );
                      }}
                    />
                    <Checkbox
                      label="有人耗尽时汇总提醒管理员"
                      checked={data.settings.warnAdmin}
                      onChange={(checked) => {
                        loaded.set({
                          ...data,
                          settings: { ...data.settings, warnAdmin: checked },
                        });
                        void action.run(() =>
                          api('/v1/admin/settings', {
                            method: 'POST',
                            body: JSON.stringify({ warnAdmin: checked }),
                          }),
                        );
                      }}
                    />
                    <p className="ew-micro">
                      用尽不会自动换成便宜的模型，所以必须提前说。提醒只带「用了多少」这一个数字，
                      不带任何任务信息。
                    </p>
                  </section>
                </aside>
              </div>

              {newClass || editingClass ? (
                <ClassDialog
                  key={editingClass?.name ?? '__new__'}
                  editing={editingClass}
                  busy={action.busy}
                  onCancel={() => {
                    setNewClass(false);
                    setEditingClass(undefined);
                  }}
                  onSubmit={(name, tokensLimit) =>
                    void action.run(
                      () =>
                        api('/v1/admin/quota-classes', {
                          method: 'POST',
                          body: JSON.stringify({ name, tokensLimit }),
                        }),
                      () => {
                        const wasEdit = editingClass !== undefined;
                        setNewClass(false);
                        setEditingClass(undefined);
                        props.onToast(wasEdit ? '已更新配额班级上限' : '已保存配额班级');
                        loaded.reload();
                      },
                    )
                  }
                />
              ) : null}

              {deletingClass ? (
                <Dialog
                  title={`删除配额班级「${deletingClass.name}」？`}
                  confirmLabel="删除班级"
                  confirmVariant="danger"
                  busy={action.busy}
                  onCancel={() => setDeletingClass(undefined)}
                  onConfirm={() =>
                    void action.run(
                      () =>
                        api('/v1/admin/quota-classes/delete', {
                          method: 'POST',
                          body: JSON.stringify({ name: deletingClass.name }),
                        }),
                      () => {
                        setDeletingClass(undefined);
                        props.onToast('已删除配额班级');
                        loaded.reload();
                      },
                    )
                  }
                >
                  <p className="ew-muted">
                    如果仍有成员或未接受的邀请使用这个班级，删除会被拦截；请先在成员页调整他们的班级。
                  </p>
                </Dialog>
              ) : null}
            </>
          );
        }}
      />
    </>
  );
}

function WarnThresholdForm(props: {
  readonly value: number;
  readonly busy: boolean;
  readonly onSave: (warnPercent: number) => void;
}) {
  const [raw, setRaw] = useState(String(props.value));
  const parsed = Number(raw.trim());
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 99;
  const changed = valid && parsed !== props.value;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (changed) props.onSave(parsed);
  }

  return (
    <form className="ew-field" onSubmit={submit}>
      <label className="ew-label" htmlFor="warn-percent">
        提醒阈值（%）
      </label>
      <span className="ew-actions">
        <input
          id="warn-percent"
          className="ew-input ew-grow"
          type="number"
          min={1}
          max={99}
          step={1}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
        />
        <Button
          size="sm"
          type="submit"
          busy={props.busy}
          disabled={!changed}
          disabledReason={valid ? '与当前阈值相同' : '填 1–99 之间的整数'}
        >
          保存阈值
        </Button>
      </span>
    </form>
  );
}

function ClassDialog(props: {
  readonly editing?: QuotaClassView | undefined;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onSubmit: (name: string, tokensLimit: number) => void;
}) {
  const [name, setName] = useState(props.editing?.name ?? '');
  const [limit, setLimit] = useState(props.editing ? String(props.editing.tokensLimit) : '');
  const parsed = Number(limit.replace(/[,\s]/g, ''));
  const valid =
    name.trim() !== '' &&
    limit.trim() !== '' &&
    Number.isInteger(parsed) &&
    Number.isFinite(parsed) &&
    parsed >= 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valid) props.onSubmit(name.trim(), parsed);
  }

  return (
    <Dialog
      title={props.editing ? `编辑配额班级「${props.editing.name}」` : '新建配额班级'}
      confirmLabel="保存班级"
      busy={props.busy}
      confirmDisabled={!valid}
      confirmDisabledReason="班级名和 ≥ 0 的整数上限都要填"
      onCancel={props.onCancel}
      onConfirm={() => props.onSubmit(name.trim(), parsed)}
    >
      <form onSubmit={submit}>
        {props.editing ? (
          <p className="ew-muted">
            班级名：<span className="ew-mono">{props.editing.name}</span>
          </p>
        ) : (
          <Field label="班级名" name="name" required value={name} onChange={setName} />
        )}
        <Field
          label="token 上限"
          name="tokensLimit"
          required
          value={limit}
          onChange={setLimit}
          hint={
            <>
              填 <b>0 表示不限</b>。
            </>
          }
        />
      </form>
    </Dialog>
  );
}
