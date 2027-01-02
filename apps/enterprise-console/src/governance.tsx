import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  destinations,
  dataKinds,
  restrictions,
  executionLabels,
  type ExecutionPolicy,
} from '@evowork/sensitive';
import { ConfirmDialog, SlideDrawer, StatusBadge } from '@evowork/industrial-ui';
import { Audit, type Change } from '../../web/src/ops/audit.js';
import { request } from './api.js';
import type { Member } from './main.js';

type Governance = {
  settings: ExecutionPolicy;
  version: number;
  budget: { single_task_credit_cap: string | null };
  external: {
    id: string;
    partner_name: string;
    scope: string;
    expires_at: string;
    status: string;
  }[];
  connections: {
    id: string;
    display_name: string;
    endpoint: string | null;
    upstream: string | null;
  }[];
  sources: { id: string; name: string; endpoint: string; enabled: boolean }[];
  devices: { user_id: string; device_id: string; issued_at: string }[];
  backups: { id: string; created_by: string; created_at: string }[];
  pending: { id: string; previous_id: string; next_id: string }[];
};

type Props = {
  tab: string;
  members: Member[];
  save: (path: string, body: unknown) => Promise<void>;
  auditExtraAction?: ReactNode | undefined;
};

type PendingConfirm = {
  title: string;
  message: string;
  confirmLabel: string;
  path: string;
  body: unknown;
};

const time = (v: string) => new Date(v).toLocaleString('zh-CN');

export function GovernancePanel({ tab, members, save, auditExtraAction }: Props) {
  const [g, update] = useState<Governance>(),
    [events, set] = useState<Change[]>(),
    [error, fail] = useState(''),
    [keyword, setKeyword] = useState(''),
    [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null),
    [externalDrawer, setExternalDrawer] = useState(false),
    [modelDrawer, setModelDrawer] = useState<Governance['connections'][number] | null>(null),
    [sourceDrawer, setSourceDrawer] = useState(false),
    [busy, setBusy] = useState(false);

  const memberLabel = (id: string) => {
    const m = members.find((x) => x.userId === id);
    if (!m) return id;
    return m.member_name ? `${m.member_name}（${m.email}）` : m.email;
  };
  const emailOf = (id: string) => members.find((m) => m.userId === id)?.email ?? id;

  useEffect(() => {
    let active = true;
    setKeyword('');
    set(undefined);
    update(undefined);
    fail('');
    if (tab === '操作日志')
      void request<{ events: Change[] }>('audit').then(
        (r) => {
          if (active) set(r.events);
        },
        (e) => fail(e.message),
      );
    else
      void request<Governance>('governance').then(
        (r) => {
          if (active) update(r);
        },
        (e) => fail(e.message),
      );
    return () => {
      active = false;
    };
  }, [tab]);

  const form = (fn: (v: Record<string, string>) => void) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    fn(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>);
  };

  async function executeConfirm() {
    if (!pendingConfirm) return;
    setBusy(true);
    try {
      await save(pendingConfirm.path, pendingConfirm.body);
      setPendingConfirm(null);
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="c-banner c-banner-danger" role="alert">
        {error}
      </div>
    );
  }

  if (events) {
    const q = keyword.trim().toLowerCase();
    const visible = q ? events.filter((e) => JSON.stringify(e).toLowerCase().includes(q)) : events;
    return (
      <Audit
        events={visible}
        toolbar={
          <div className="c-row">
            <input
              className="c-input c-input-sm c-input-inline"
              type="search"
              placeholder="搜索操作类型、对象或变更内容"
              aria-label="搜索操作日志"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            {auditExtraAction}
          </div>
        }
      />
    );
  }

  if (!g) return <p className="c-muted">加载中…</p>;

  const settings = g.settings;

  const confirmModal = (
    <ConfirmDialog
      open={pendingConfirm !== null}
      title={pendingConfirm?.title ?? ''}
      confirmLabel={pendingConfirm?.confirmLabel ?? '确认'}
      busy={busy}
      onCancel={() => setPendingConfirm(null)}
      onConfirm={() => void executeConfirm()}
    >
      <p style={{ margin: 0 }}>{pendingConfirm?.message}</p>
    </ConfirmDialog>
  );

  switch (tab) {
    case '成员管理':
      return (
        <>
          {g.pending.map((h) => (
            <div key={h.id} className="c-banner c-banner-warning">
              <span>
                <strong>交接待完成</strong>：{emailOf(h.previous_id)} → {emailOf(h.next_id)}
              </span>
              <button
                type="button"
                className="c-btn c-btn-sm"
                onClick={() =>
                  void save('members/' + h.previous_id + '/handover', {
                    next: h.next_id,
                    reason: '继续交接',
                  })
                }
              >
                重试交接
              </button>
            </div>
          ))}
        </>
      );

    case 'AI 执行授权':
      return (
        <form
          className="card"
          onSubmit={form((v) => {
            const switches = { ...settings.switches };
            for (const key of Object.keys(executionLabels) as (keyof typeof switches)[])
              switches[key] = !!v[key];
            void save('policy', {
              settings: { switches, matrix: settings.matrix },
              version: g.version,
            });
          })}
        >
          <div className="c-card-hd">
            <h2>AI 执行边界</h2>
            <StatusBadge tone="neutral">
              单任务上限：{g.budget?.single_task_credit_cap ?? '未设置'}
            </StatusBadge>
          </div>
          <p className="c-muted">执行身份为当前被授权的业务负责人。单项任务上限含子任务及重试。</p>
          <div className="c-stack">
            {Object.entries(executionLabels).map(([k, label]) => (
              <label key={k} className="c-check c-check-card">
                <input
                  type="checkbox"
                  name={k}
                  defaultChecked={settings.switches[k as keyof typeof executionLabels]}
                />
                <span>
                  <strong>{label}</strong>
                </span>
              </label>
            ))}
          </div>
          <div className="c-spread">
            <span className="c-muted">
              执行授权与数据策略同时生效，按更严格的限制执行。未接入的本地模型、外发和 ERP
              通道不会因此开通。
            </span>
            <button className="c-btn c-btn-primary c-btn-sm">保存执行授权</button>
          </div>
        </form>
      );

    case '数据策略':
      return (
        <form
          className="card"
          onSubmit={form((v) => {
            const matrix = dataKinds.map((_, i) =>
              destinations.map((_, j) => Number(v[i + '-' + j])),
            );
            void save('policy', {
              settings: { switches: settings.switches, matrix },
              version: g.version,
            });
          })}
        >
          <div className="c-card-hd">
            <h2>数据分级策略（5 × 3 矩阵）</h2>
            <button className="c-btn c-btn-primary c-btn-sm">保存执行策略</button>
          </div>
          <p className="c-muted">
            控制不同密级业务资料发往云端模型、本地模型与外部协作通道的限制策略。
          </p>
          <div className="c-table-wrap">
            <table className="c-table">
              <thead>
                <tr>
                  <th>资料类型</th>
                  {destinations.map((d) => (
                    <th key={d}>{d}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dataKinds.map((k, i) => (
                  <tr key={k}>
                    <td>
                      <strong>{k}</strong>
                    </td>
                    {destinations.map((d, j) => (
                      <td key={d}>
                        <select
                          className="c-select c-input-sm"
                          name={i + '-' + j}
                          aria-label={k + ' · ' + d}
                          defaultValue={settings.matrix[i]?.[j]}
                        >
                          {restrictions.map((l, n) => (
                            <option key={l} value={n}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="c-muted">
            数据分级策略与 AI 执行授权同时生效，按更严格的限制执行。未接入的本地模型、外发和 ERP
            通道不会因此开通。
          </p>
        </form>
      );

    case '外部授权':
      return (
        <>
          <section className="card">
            <div className="c-card-hd">
              <h2>服务商临时授权</h2>
              <button
                type="button"
                className="c-btn c-btn-primary c-btn-sm"
                onClick={() => setExternalDrawer(true)}
              >
                ＋ 新增授权
              </button>
            </div>
            <p className="c-muted">仅登记授权范围和有效期，不会自动创建企业登录账号。</p>
            {!g.external.length ? (
              <div className="c-empty">暂无外部授权记录</div>
            ) : (
              <div className="c-table-wrap">
                <table className="c-table">
                  <thead>
                    <tr>
                      <th>服务商名称</th>
                      <th>授权范围</th>
                      <th>到期时间</th>
                      <th className="c-ta-c">状态</th>
                      <th className="c-ta-c">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.external.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <strong>{r.partner_name}</strong>
                        </td>
                        <td>{r.scope}</td>
                        <td className="c-mono">{time(r.expires_at)}</td>
                        <td className="c-ta-c">
                          <StatusBadge tone={r.status === '有效' ? 'success' : 'neutral'}>
                            {r.status}
                          </StatusBadge>
                        </td>
                        <td className="c-ta-c">
                          {r.status === '有效' ? (
                            <button
                              type="button"
                              className="c-btn c-btn-danger-ghost c-btn-sm"
                              onClick={() =>
                                setPendingConfirm({
                                  title: '收回外部授权',
                                  message: `确认立即收回「${r.partner_name}」的临时授权？`,
                                  confirmLabel: '确认收回',
                                  path: 'external/revoke',
                                  body: { id: r.id },
                                })
                              }
                            >
                              收回授权
                            </button>
                          ) : (
                            <span className="c-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <SlideDrawer
            open={externalDrawer}
            title="新增服务商临时授权"
            onClose={() => setExternalDrawer(false)}
          >
            <form
              className="c-stack"
              onSubmit={form((v) => {
                void save('external', { ...v, expires: new Date(v.expires!).toISOString() }).then(
                  () => setExternalDrawer(false),
                );
              })}
            >
              <div className="c-field">
                <label htmlFor="ext-partner">服务商名称</label>
                <input
                  id="ext-partner"
                  className="c-input"
                  name="partner"
                  placeholder="输入服务商名称"
                  required
                />
              </div>
              <div className="c-field">
                <label htmlFor="ext-scope">授权范围</label>
                <input
                  id="ext-scope"
                  className="c-input"
                  name="scope"
                  placeholder="如：对账单只读查看"
                  required
                />
              </div>
              <div className="c-field">
                <label htmlFor="ext-expires">到期时间</label>
                <input
                  id="ext-expires"
                  className="c-input"
                  name="expires"
                  type="datetime-local"
                  required
                />
              </div>
              <div className="c-row">
                <button type="button" className="c-btn" onClick={() => setExternalDrawer(false)}>
                  取消
                </button>
                <button className="c-btn c-btn-primary">保存授权</button>
              </div>
            </form>
          </SlideDrawer>
          {confirmModal}
        </>
      );

    case '登录与设备': {
      const q = keyword.trim().toLowerCase();
      const visibleDevices = q
        ? g.devices.filter((d) =>
            [memberLabel(d.user_id), d.user_id, d.device_id].join(' ').toLowerCase().includes(q),
          )
        : g.devices;
      return (
        <>
          <section className="card">
            <div className="c-card-hd">
              <h2>登录设备</h2>
              <input
                className="c-input c-input-sm c-input-inline"
                type="search"
                placeholder="搜索成员或设备编号"
                aria-label="搜索登录设备"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
            {!visibleDevices.length ? (
              <div className="c-empty">暂无匹配的登录设备</div>
            ) : (
              <div className="c-table-wrap">
                <table className="c-table">
                  <thead>
                    <tr>
                      <th>成员</th>
                      <th>设备编号</th>
                      <th>签发时间</th>
                      <th className="c-ta-c">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleDevices.map((d) => (
                      <tr key={d.user_id + d.device_id}>
                        <td>{memberLabel(d.user_id)}</td>
                        <td className="c-mono">{d.device_id}</td>
                        <td className="c-mono">{time(d.issued_at)}</td>
                        <td className="c-ta-c">
                          {sessionStorage.getItem('console-device') === d.device_id ? (
                            <StatusBadge tone="brand">当前设备</StatusBadge>
                          ) : (
                            <button
                              type="button"
                              className="c-btn c-btn-danger-ghost c-btn-sm"
                              onClick={() =>
                                setPendingConfirm({
                                  title: '结束设备会话',
                                  message: `确认结束设备 ${d.device_id} 的登录会话？该设备将需要重新登录。`,
                                  confirmLabel: '结束会话',
                                  path: 'devices/revoke',
                                  body: { user: d.user_id, device: d.device_id },
                                })
                              }
                            >
                              结束会话
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {confirmModal}
        </>
      );
    }

    case '备份与恢复':
      return (
        <>
          <section className="card">
            <div className="c-card-hd">
              <h2>控制台配置备份</h2>
              <button
                type="button"
                className="c-btn c-btn-primary c-btn-sm"
                onClick={() => void save('backup', {})}
              >
                备份当前配置
              </button>
            </div>
            <p className="c-muted">
              包含额度、预警线与 AI 执行策略，业务资料与账单不在备份范围内。
            </p>
            {!g.backups.length ? (
              <div className="c-empty">暂无配置备份</div>
            ) : (
              <div className="c-table-wrap">
                <table className="c-table">
                  <thead>
                    <tr>
                      <th>备份时间</th>
                      <th>创建人</th>
                      <th className="c-ta-c">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.backups.map((b) => (
                      <tr key={b.id}>
                        <td className="c-mono">{time(b.created_at)}</td>
                        <td>{memberLabel(b.created_by)}</td>
                        <td className="c-ta-c">
                          <button
                            type="button"
                            className="c-btn c-btn-danger-ghost c-btn-sm"
                            onClick={() =>
                              setPendingConfirm({
                                title: '恢复控制台配置',
                                message:
                                  '将使用该备份覆盖当前企业额度、预警线与 AI 执行策略，业务资料与账单不受影响。确认继续？',
                                confirmLabel: '确认恢复',
                                path: 'restore',
                                body: { id: b.id },
                              })
                            }
                          >
                            恢复配置
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {confirmModal}
        </>
      );

    case '模型与连接':
      return (
        <>
          <section className="card">
            <div className="c-card-hd">
              <h2>企业自带模型</h2>
            </div>
            <p className="c-muted">
              仅替换本企业的文本模型连接，服务商协议与积分倍率沿用所选平台模型。
            </p>
            {!g.connections.length ? (
              <div className="c-empty">平台暂无可用文本模型</div>
            ) : (
              <div className="c-table-wrap">
                <table className="c-table">
                  <thead>
                    <tr>
                      <th>模型名称</th>
                      <th>连接方式</th>
                      <th>上游模型</th>
                      <th className="c-ta-c">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.connections.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <strong>{m.display_name}</strong>
                        </td>
                        <td>
                          <StatusBadge tone={m.endpoint ? 'brand' : 'neutral'}>
                            {m.endpoint ? '企业连接' : '平台托管'}
                          </StatusBadge>
                        </td>
                        <td className="c-mono">{m.upstream ?? '—'}</td>
                        <td className="c-ta-c">
                          <div className="c-row" style={{ justifyContent: 'center' }}>
                            <button
                              type="button"
                              className="c-btn c-btn-sm"
                              onClick={() => setModelDrawer(m)}
                            >
                              配置连接
                            </button>
                            {m.endpoint && (
                              <button
                                type="button"
                                className="c-btn c-btn-danger-ghost c-btn-sm"
                                onClick={() =>
                                  setPendingConfirm({
                                    title: '恢复平台托管',
                                    message: `确认断开「${m.display_name}」的企业自带连接并恢复平台托管？`,
                                    confirmLabel: '恢复平台托管',
                                    path: 'models/disconnect',
                                    body: { model: m.id },
                                  })
                                }
                              >
                                恢复托管
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <div className="c-card-hd">
              <h2>企业私有源</h2>
              <button
                type="button"
                className="c-btn c-btn-primary c-btn-sm"
                onClick={() => setSourceDrawer(true)}
              >
                ＋ 注册私有源
              </button>
            </div>
            {!g.sources.length ? (
              <div className="c-empty">尚未注册企业私有源</div>
            ) : (
              <div className="c-table-wrap">
                <table className="c-table">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>地址</th>
                      <th className="c-ta-c">状态</th>
                      <th className="c-ta-c">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.sources.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <strong>{s.name}</strong>
                        </td>
                        <td className="c-mono">{s.endpoint}</td>
                        <td className="c-ta-c">
                          <StatusBadge tone={s.enabled ? 'success' : 'neutral'}>
                            {s.enabled ? '启用' : '已停用'}
                          </StatusBadge>
                        </td>
                        <td className="c-ta-c">
                          {s.enabled ? (
                            <button
                              type="button"
                              className="c-btn c-btn-danger-ghost c-btn-sm"
                              onClick={() =>
                                setPendingConfirm({
                                  title: '停用企业私有源',
                                  message: `确认停用私有源「${s.name}」？`,
                                  confirmLabel: '确认停用',
                                  path: 'sources/revoke',
                                  body: { id: s.id },
                                })
                              }
                            >
                              停用
                            </button>
                          ) : (
                            <span className="c-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <SlideDrawer
            open={modelDrawer !== null}
            title={`企业自带模型连接 · ${modelDrawer?.display_name ?? ''}`}
            onClose={() => setModelDrawer(null)}
          >
            {modelDrawer && (
              <form
                key={modelDrawer.id}
                className="c-stack"
                onSubmit={form((v) => {
                  void save('models/connect', { ...v, model: modelDrawer.id }).then(() =>
                    setModelDrawer(null),
                  );
                })}
              >
                <div className="c-field">
                  <label htmlFor="mc-endpoint">HTTPS 地址</label>
                  <input
                    id="mc-endpoint"
                    className="c-input"
                    name="endpoint"
                    type="url"
                    placeholder="https://..."
                    defaultValue={modelDrawer.endpoint ?? ''}
                    required
                  />
                </div>
                <div className="c-field">
                  <label htmlFor="mc-upstream">上游模型名称</label>
                  <input
                    id="mc-upstream"
                    className="c-input"
                    name="upstream"
                    defaultValue={modelDrawer.upstream ?? ''}
                    placeholder="上游模型名称"
                    required
                  />
                </div>
                <div className="c-field">
                  <label htmlFor="mc-key">API Key</label>
                  <input
                    id="mc-key"
                    className="c-input"
                    name="apiKey"
                    type="password"
                    autoComplete="new-password"
                    placeholder="API Key"
                    required
                  />
                </div>
                <div className="c-row">
                  <button type="button" className="c-btn" onClick={() => setModelDrawer(null)}>
                    取消
                  </button>
                  <button className="c-btn c-btn-primary">保存连接</button>
                </div>
              </form>
            )}
          </SlideDrawer>

          <SlideDrawer
            open={sourceDrawer}
            title="注册企业私有源"
            onClose={() => setSourceDrawer(false)}
          >
            <form
              className="c-stack"
              onSubmit={form((v) => {
                void save('sources', v).then(() => setSourceDrawer(false));
              })}
            >
              <div className="c-field">
                <label htmlFor="ps-name">名称</label>
                <input id="ps-name" className="c-input" name="name" placeholder="名称" required />
              </div>
              <div className="c-field">
                <label htmlFor="ps-url">HTTPS 地址</label>
                <input
                  id="ps-url"
                  className="c-input"
                  type="url"
                  name="endpoint"
                  placeholder="https://..."
                  required
                />
              </div>
              <div className="c-field">
                <label htmlFor="ps-key">签名验证公钥（PEM）</label>
                <textarea
                  id="ps-key"
                  className="c-textarea"
                  rows={4}
                  name="key"
                  placeholder="-----BEGIN PUBLIC KEY-----"
                  required
                />
              </div>
              <div className="c-row">
                <button type="button" className="c-btn" onClick={() => setSourceDrawer(false)}>
                  取消
                </button>
                <button className="c-btn c-btn-primary">注册私有源</button>
              </div>
            </form>
          </SlideDrawer>
          {confirmModal}
        </>
      );
  }
}
