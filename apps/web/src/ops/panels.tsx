import { useState, type FormEvent } from 'react';
import { Audit, type Change } from './audit.js';
export type Ranking = {
  name: string;
  id: string;
  channel: string | null;
  expired: boolean;
  active: boolean;
  arrears: boolean;
  used: string;
  seats: string;
  seats_limit: number;
  status: string;
};
export function Overview({ rows, go }: { rows: Ranking[]; go: (path: string) => void }) {
  const stats = {
    在服公司: rows.filter((r) => ['active', 'trial'].includes(r.status) && !r.expired).length,
    本月活跃: rows.filter((r) => r.active).length,
    已到期: rows.filter((r) => r.expired).length,
    欠费公司: rows.filter((r) => r.arrears).length,
  };
  const [bySeats, sort] = useState(false);
  return (
    <>
      <h1>平台总览</h1>
      <div className="metrics">
        {Object.entries(stats).map(([name, n]) => (
          <div className="metric" key={name}>
            {name}
            <b>{n}</b>
          </div>
        ))}
      </div>
      <section className="card">
        <div className="spread">
          <h2>企业排行</h2>
          <select aria-label="排序" onChange={(e) => sort(e.target.value === 'seats')}>
            <option>本月积分消耗</option>
            <option value="seats">使用席位</option>
          </select>
        </div>
        <p>
          全平台已分配 {rows.reduce((n, r) => n + Number(r.seats), 0)} /{' '}
          {rows.reduce((n, r) => n + r.seats_limit, 0)} 席 · 本月使用{' '}
          {rows.reduce((n, r) => n + BigInt(r.used), 0n).toLocaleString()} 积分
        </p>
        <table>
          <thead>
            <tr>
              <th>排名</th>
              <th>公司</th>
              <th>渠道</th>
              <th>席位</th>
              <th>本月积分</th>
              <th>提醒</th>
            </tr>
          </thead>
          <tbody>
            {(bySeats ? [...rows].sort((a, b) => Number(b.seats) - Number(a.seats)) : rows).map(
              (r, i) => (
                <tr key={r.id}>
                  <td>{i + 1}</td>
                  <td>
                    <button onClick={() => go('/companies/' + r.id)}>{r.name}</button>
                  </td>
                  <td>{r.channel ?? '直营'}</td>
                  <td>
                    {r.seats} / {r.seats_limit}
                  </td>
                  <td>{r.used}</td>
                  <td>
                    {r.expired && '到期 '}
                    {r.arrears && '欠费'}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        <p>活跃按当月有计费记录统计，欠费由运营财务确认。</p>
      </section>
    </>
  );
}
type Channel = { id: string; name: string; region: string; contact: string; enabled: boolean };
export type Data = {
  channels: Channel[];
  clients: { id: string; name: string; channel_partner_id: string | null }[];
  baseline: { block_sharing: boolean; managed_hooks: boolean };
  events: Change[];
};
export function Governance({ data, save }: { data: Data; save: (body: unknown) => void }) {
  const [editing, edit] = useState<Channel>();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    save({ ...values, action: 'channel', id: editing?.id, enabled: !!values.enabled });
  }
  return (
    <>
      <h1>平台治理</h1>
      <section className="card">
        <h2>区域代理商与渠道</h2>
        <form key={editing?.id ?? 'create'} className="row" onSubmit={submit}>
          <input placeholder="渠道名称" name="name" defaultValue={editing?.name} required />
          <input placeholder="区域" name="region" defaultValue={editing?.region} required />
          <input placeholder="联系人" name="contact" defaultValue={editing?.contact} required />
          <label>
            <input type="checkbox" name="enabled" defaultChecked={editing?.enabled ?? true} />
            启用
          </label>
          <button className="primary">{editing ? '保存修改' : '新增渠道'}</button>
          {editing && (
            <button type="button" onClick={() => edit(undefined)}>
              取消
            </button>
          )}
        </form>
        {data.channels.map((r) => (
          <div className="spread" key={r.id}>
            {r.name} · {r.region} · {r.contact} · {r.enabled ? '启用' : '停用'}
            <button onClick={() => edit(r)}>编辑</button>
          </div>
        ))}
      </section>
      <section className="card">
        <h2>客户归属</h2>
        {data.clients.map((r) => (
          <label key={r.id} className="spread">
            {r.name}
            <select
              value={r.channel_partner_id ?? ''}
              onChange={(e) =>
                save({ action: 'assign', company: r.id, channel: e.target.value || null })
              }
            >
              <option value="">直营</option>
              {data.channels.map((c) => (
                <option value={c.id} key={c.id} disabled={!c.enabled}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </section>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget);
          save({ action: 'baseline', managed: v.has('managed'), block: v.has('block') });
        }}
      >
        <h2>平台安全基线</h2>
        <div className="row">
          <label>
            <input type="checkbox" name="block" defaultChecked={data.baseline.block_sharing} />
            禁止对外分享
          </label>
          <label>
            <input type="checkbox" name="managed" defaultChecked={data.baseline.managed_hooks} />
            仅允许托管钩子
          </label>
          <button>保存基线</button>
        </div>
      </form>
      <Audit events={data.events} />
    </>
  );
}
