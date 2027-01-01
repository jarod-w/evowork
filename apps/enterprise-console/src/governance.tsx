import { useEffect, useState, type FormEvent } from 'react';
import {
  destinations,
  dataKinds,
  restrictions,
  executionLabels,
  type ExecutionPolicy,
} from '@evowork/sensitive';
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
};
const time = (v: string) => new Date(v).toLocaleString();
export function GovernancePanel({ tab, members, save }: Props) {
  const [g, update] = useState<Governance>(),
    [events, set] = useState<Change[]>(),
    [error, fail] = useState(''),
    [keyword, setKeyword] = useState('');
  const name = (id: string) => members.find((m) => m.userId === id)?.email ?? id;
  useEffect(() => {
    let active = true;
    setKeyword('');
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
  if (error) return <p role="alert">{error}</p>;
  if (events) {
    const q = keyword.trim().toLowerCase();
    const visible = q ? events.filter((e) => JSON.stringify(e).toLowerCase().includes(q)) : events;
    return (
      <>
        <section className="card">
          <div className="row">
            <input
              type="search"
              placeholder="搜索操作类型、对象或变更内容"
              aria-label="搜索操作日志"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
        </section>
        <Audit events={visible} />
      </>
    );
  }
  if (!g) return <p>加载中…</p>;
  const form = (fn: (v: Record<string, string>) => void) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    fn(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>);
  };
  function confirmSave(label: string, path: string, body: unknown) {
    if (window.confirm('确认' + label + '？')) void save(path, body);
  }
  const settings = g.settings;
  switch (tab) {
    case '成员管理':
      return (
        <>
          {g.pending.map((h) => (
            <div key={h.id} className="card spread">
              <span>
                {name(h.previous_id)} → {name(h.next_id)} · 业务交接待完成
              </span>
              <button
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
          <h2>AI 执行边界</h2>
          <p>
            执行身份为当前被授权的业务负责人。单项任务上限{' '}
            {g.budget?.single_task_credit_cap ?? '未设置'}，含子任务及重试。
          </p>
          <div className="fields">
            {Object.entries(executionLabels).map(([k, label]) => (
              <label key={k}>
                <input
                  type="checkbox"
                  name={k}
                  defaultChecked={settings.switches[k as keyof typeof executionLabels]}
                />
                {label}
              </label>
            ))}
          </div>
          <p className="muted">
            执行授权与数据策略同时生效，按更严格的限制执行。未接入的本地模型、外发和 ERP
            通道不会因此开通。
          </p>
          <button className="primary">保存执行授权</button>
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
          <h2>数据策略（5 × 3 分级矩阵）</h2>
          <p>控制不同密级业务资料发往云端模型、本地模型与外部协作通道的限制策略。</p>
          <table>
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
                  <td>{k}</td>
                  {destinations.map((d, j) => (
                    <td key={d}>
                      <select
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
          <p className="muted">
            数据分级策略与 AI 执行授权同时生效，按更严格的限制执行。未接入的本地模型、外发和 ERP
            通道不会因此开通。
          </p>
          <button className="primary">保存执行策略</button>
        </form>
      );
    case '外部授权':
      return (
        <section className="card">
          <h2>服务商临时授权</h2>
          <form
            className="row"
            onSubmit={form(
              (v) => void save('external', { ...v, expires: new Date(v.expires!).toISOString() }),
            )}
          >
            <input name="partner" placeholder="服务商名称" required />
            <input name="scope" placeholder="授权范围" required />
            <label>
              到期时间
              <input name="expires" type="datetime-local" required />
            </label>
            <button className="primary">新增授权</button>
          </form>
          <p>仅登记授权范围和有效期，不会自动创建企业登录账号。</p>
          {g.external.map((r) => (
            <div key={r.id} className="spread">
              <b>{r.partner_name}</b>
              <span>{r.scope}</span>
              <small>{time(r.expires_at)} 到期</small>
              {r.status === '有效' ? (
                <button onClick={() => confirmSave('收回授权', 'external/revoke', { id: r.id })}>
                  收回授权
                </button>
              ) : (
                <span className="tag">{r.status}</span>
              )}
            </div>
          ))}
        </section>
      );
    case '登录与设备': {
      const q = keyword.trim().toLowerCase();
      const visibleDevices = q
        ? g.devices.filter((d) =>
            [name(d.user_id), d.user_id, d.device_id].join(' ').toLowerCase().includes(q),
          )
        : g.devices;
      return (
        <section className="card">
          <div className="spread">
            <h2>登录设备</h2>
            <input
              type="search"
              placeholder="搜索成员或设备编号"
              aria-label="搜索登录设备"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
          {visibleDevices.map((d) => (
            <div className="spread" key={d.user_id + d.device_id}>
              <span>
                {name(d.user_id)}
                <br />
                <small>{d.device_id}</small>
              </span>
              {time(d.issued_at)}
              {sessionStorage.getItem('console-device') === d.device_id ? (
                <span className="tag">当前设备</span>
              ) : (
                <button
                  onClick={() =>
                    confirmSave('结束该设备会话', 'devices/revoke', {
                      user: d.user_id,
                      device: d.device_id,
                    })
                  }
                >
                  结束会话
                </button>
              )}
            </div>
          ))}
          {!visibleDevices.length && <p>暂无匹配的登录设备</p>}
        </section>
      );
    }
    case '备份与恢复':
      return (
        <section className="card">
          <div className="spread">
            <h2>控制台配置备份</h2>
            <button className="primary" onClick={() => void save('backup', {})}>
              备份当前配置
            </button>
          </div>
          <p>包含额度、预警线与 AI 执行策略，业务资料与账单不在备份范围内。</p>
          {!g.backups.length && <p>暂无备份</p>}
          {g.backups.map((b) => (
            <div className="spread" key={b.id}>
              {time(b.created_at)}
              <span>{name(b.created_by)}</span>
              <button
                onClick={() =>
                  confirmSave('用此备份覆盖当前额度、预警线与 AI 执行策略', 'restore', { id: b.id })
                }
              >
                恢复配置
              </button>
            </div>
          ))}
        </section>
      );
    case '模型与连接':
      return (
        <section className="card">
          <h2>模型与系统连接</h2>
          <h3>企业自带模型</h3>
          <p>仅替换本企业的文本模型连接，服务商协议与积分倍率沿用所选平台模型。</p>
          {g.connections.map((m) => (
            <details key={m.id}>
              <summary>
                {m.display_name} · {m.endpoint ? '企业连接' : '平台托管'}
              </summary>
              <form onSubmit={form((v) => void save('models/connect', { ...v, model: m.id }))}>
                <div className="fields">
                  <input
                    name="endpoint"
                    type="url"
                    placeholder="HTTPS 地址"
                    defaultValue={m.endpoint ?? ''}
                    required
                  />
                  <input
                    name="upstream"
                    defaultValue={m.upstream ?? ''}
                    placeholder="上游模型名称"
                    required
                  />
                  <input
                    name="apiKey"
                    type="password"
                    autoComplete="new-password"
                    placeholder="API Key"
                    required
                  />
                </div>
                <button>保存连接</button>
              </form>
              {m.endpoint && (
                <button
                  onClick={() => confirmSave('恢复平台托管', 'models/disconnect', { model: m.id })}
                >
                  恢复平台托管
                </button>
              )}
            </details>
          ))}
          {!g.connections.length && <p>平台暂无可用文本模型</p>}
          <h3>企业私有源</h3>
          <form onSubmit={form((v) => void save('sources', v))}>
            <div className="fields">
              <input name="name" placeholder="名称" required />
              <input type="url" name="endpoint" placeholder="HTTPS 地址" required />
              <textarea name="key" placeholder="签名验证公钥（PEM）" required />
            </div>
            <button className="primary">注册私有源</button>
          </form>
          {g.sources.map((s) => (
            <div className="spread" key={s.id}>
              <b>{s.name}</b>
              {s.endpoint}
              {s.enabled ? (
                <button onClick={() => confirmSave('停用私有源', 'sources/revoke', { id: s.id })}>
                  停用
                </button>
              ) : (
                '已停用'
              )}
            </div>
          ))}
        </section>
      );
  }
}
