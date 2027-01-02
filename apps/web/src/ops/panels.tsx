import { useState, type FormEvent } from 'react';
import { ConfirmDialog, SlideDrawer, StatusBadge } from '@evowork/industrial-ui';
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

export type OverviewSummary = {
  totalTopupFen: string;
  monthTopupFen: string;
  monthCompanyUsed: string;
  monthPersonalUsed: string;
  personalUsers: number;
  personalActiveMonth: number;
  totalLossCredits: string;
  totalAvailableCredits: string;
};

export function Overview({
  rows,
  summary,
  go,
}: {
  rows: Ranking[];
  summary?: OverviewSummary | undefined;
  go: (path: string) => void;
}) {
  const activeCount = rows.filter(
    (r) => ['active', 'trial'].includes(r.status) && !r.expired,
  ).length;
  const monthActive = rows.filter((r) => r.active).length;
  const expiredCount = rows.filter((r) => r.expired).length;
  const arrearsCount = rows.filter((r) => r.arrears).length;
  const [bySeats, sort] = useState(false);

  const sorted = bySeats ? [...rows].sort((a, b) => Number(b.seats) - Number(a.seats)) : rows;

  return (
    <>
      {summary && (
        <div className="c-kpi-grid">
          <div className="c-kpi">
            <div className="c-kpi-label">累计实收充值</div>
            <div className="c-kpi-val">
              ¥
              {(Number(summary.totalTopupFen) / 100).toLocaleString('zh-CN', {
                minimumFractionDigits: 2,
              })}
            </div>
            <div className="c-kpi-sub">
              本月实收 ¥
              {(Number(summary.monthTopupFen) / 100).toLocaleString('zh-CN', {
                minimumFractionDigits: 2,
              })}
            </div>
          </div>
          <div className="c-kpi">
            <div className="c-kpi-label">本月企业消耗</div>
            <div className="c-kpi-val">{Number(summary.monthCompanyUsed).toLocaleString()}</div>
            <div className="c-kpi-sub">
              企业可用池 {Number(summary.totalAvailableCredits).toLocaleString()} 积分
            </div>
          </div>
          <div className="c-kpi">
            <div className="c-kpi-label">个人空间用户</div>
            <div className="c-kpi-val">{summary.personalUsers.toLocaleString()}</div>
            <div className="c-kpi-sub">
              本月活跃 {summary.personalActiveMonth} 人 · 补贴消耗{' '}
              {Number(summary.monthPersonalUsed).toLocaleString()} 积分
            </div>
          </div>
          <div className={Number(summary.totalLossCredits) > 0 ? 'c-kpi warn' : 'c-kpi'}>
            <div className="c-kpi-label">平台累计损耗</div>
            <div className="c-kpi-val">{Number(summary.totalLossCredits).toLocaleString()}</div>
            <div className="c-kpi-sub">超额结算由平台承担的积分</div>
          </div>
        </div>
      )}

      <div className="c-kpi-grid">
        <div className="c-kpi">
          <div className="c-kpi-label">在服公司</div>
          <div className="c-kpi-val">{activeCount}</div>
        </div>
        <div className="c-kpi">
          <div className="c-kpi-label">本月活跃</div>
          <div className="c-kpi-val">{monthActive}</div>
        </div>
        <div className="c-kpi">
          <div className="c-kpi-label">已到期</div>
          <div className="c-kpi-val">{expiredCount}</div>
        </div>
        <div className={arrearsCount > 0 ? 'c-kpi warn' : 'c-kpi'}>
          <div className="c-kpi-label">欠费公司</div>
          <div className="c-kpi-val">{arrearsCount}</div>
        </div>
      </div>

      <section className="card">
        <div className="c-card-hd">
          <div>
            <h2>企业排行</h2>
            <p className="c-muted">
              全平台已分配 {rows.reduce((n, r) => n + Number(r.seats), 0)} /{' '}
              {rows.reduce((n, r) => n + r.seats_limit, 0)} 席 · 本月使用{' '}
              {rows.reduce((n, r) => n + BigInt(r.used), 0n).toLocaleString()} 积分
            </p>
          </div>
          <select
            className="c-select c-input-sm c-input-inline"
            aria-label="排序"
            onChange={(e) => sort(e.target.value === 'seats')}
          >
            <option>本月积分消耗</option>
            <option value="seats">使用席位</option>
          </select>
        </div>

        <div className="c-table-wrap">
          <table className="c-table">
            <thead>
              <tr>
                <th>排名</th>
                <th>公司</th>
                <th>渠道</th>
                <th className="c-ta-r">席位</th>
                <th className="c-ta-r">本月积分</th>
                <th className="c-ta-c">提醒</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r, i) => (
                <tr key={r.id}>
                  <td>{i + 1}</td>
                  <td>
                    <button
                      type="button"
                      className="c-btn c-btn-ghost c-btn-sm"
                      onClick={() => go('/companies/' + r.id)}
                    >
                      <strong>{r.name}</strong>
                    </button>
                  </td>
                  <td>{r.channel ?? '直营'}</td>
                  <td className="c-ta-r">
                    {r.seats} / {r.seats_limit}
                  </td>
                  <td className="c-ta-r">{Number(r.used).toLocaleString()}</td>
                  <td className="c-ta-c">
                    <div className="c-row" style={{ justifyContent: 'center' }}>
                      {r.expired && <StatusBadge tone="warning">到期</StatusBadge>}
                      {r.arrears && <StatusBadge tone="danger">欠费</StatusBadge>}
                      {!r.expired && !r.arrears && <span className="c-muted">—</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="c-muted">活跃按当月有计费记录统计，欠费由运营财务确认。</p>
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
  const [channelDrawerOpen, setChannelDrawerOpen] = useState(false);
  const [editing, edit] = useState<Channel>();
  const [assignClient, setAssignClient] = useState<Data['clients'][number] | null>(null);
  const [assignChannel, setAssignChannel] = useState('');

  function submitChannel(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    save({ ...values, action: 'channel', id: editing?.id, enabled: !!values.enabled });
    setChannelDrawerOpen(false);
    edit(undefined);
  }

  return (
    <>
      <section className="card">
        <div className="c-card-hd">
          <h2>区域代理商与渠道</h2>
          <button
            type="button"
            className="c-btn c-btn-primary c-btn-sm"
            onClick={() => {
              edit(undefined);
              setChannelDrawerOpen(true);
            }}
          >
            ＋ 新增渠道
          </button>
        </div>
        {!data.channels.length ? (
          <div className="c-empty">暂无渠道记录</div>
        ) : (
          <div className="c-table-wrap">
            <table className="c-table">
              <thead>
                <tr>
                  <th>渠道名称</th>
                  <th>区域</th>
                  <th>联系人</th>
                  <th className="c-ta-c">状态</th>
                  <th className="c-ta-c">操作</th>
                </tr>
              </thead>
              <tbody>
                {data.channels.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong>
                    </td>
                    <td>{r.region}</td>
                    <td>{r.contact}</td>
                    <td className="c-ta-c">
                      <StatusBadge tone={r.enabled ? 'success' : 'neutral'}>
                        {r.enabled ? '启用' : '停用'}
                      </StatusBadge>
                    </td>
                    <td className="c-ta-c">
                      <button
                        type="button"
                        className="c-btn c-btn-sm"
                        onClick={() => {
                          edit(r);
                          setChannelDrawerOpen(true);
                        }}
                      >
                        编辑
                      </button>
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
          <h2>客户归属</h2>
        </div>
        <div className="c-table-wrap">
          <table className="c-table">
            <thead>
              <tr>
                <th>企业客户</th>
                <th>归属渠道</th>
                <th className="c-ta-c">操作</th>
              </tr>
            </thead>
            <tbody>
              {data.clients.map((r) => {
                const ch = data.channels.find((c) => c.id === r.channel_partner_id);
                return (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong>
                    </td>
                    <td>{ch ? ch.name : '直营'}</td>
                    <td className="c-ta-c">
                      <button
                        type="button"
                        className="c-btn c-btn-sm"
                        onClick={() => {
                          setAssignClient(r);
                          setAssignChannel(r.channel_partner_id ?? '');
                        }}
                      >
                        变更归属…
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget);
          save({ action: 'baseline', managed: v.has('managed'), block: v.has('block') });
        }}
      >
        <div className="c-card-hd">
          <h2>平台安全基线</h2>
        </div>
        <div className="c-row" style={{ gap: 'var(--space-20)' }}>
          <label className="c-check">
            <input type="checkbox" name="block" defaultChecked={data.baseline.block_sharing} />
            <span>禁止对外分享</span>
          </label>
          <label className="c-check">
            <input type="checkbox" name="managed" defaultChecked={data.baseline.managed_hooks} />
            <span>仅允许托管钩子</span>
          </label>
          <button className="c-btn c-btn-primary c-btn-sm">保存基线</button>
        </div>
      </form>

      <Audit events={data.events} />

      <SlideDrawer
        open={channelDrawerOpen}
        title={editing ? `编辑渠道 · ${editing.name}` : '新增区域渠道'}
        onClose={() => {
          setChannelDrawerOpen(false);
          edit(undefined);
        }}
      >
        <form key={editing?.id ?? 'create'} className="c-stack" onSubmit={submitChannel}>
          <div className="c-field">
            <label htmlFor="ch-name">渠道名称</label>
            <input
              id="ch-name"
              className="c-input"
              placeholder="渠道名称"
              name="name"
              defaultValue={editing?.name}
              required
            />
          </div>
          <div className="c-field">
            <label htmlFor="ch-region">区域</label>
            <input
              id="ch-region"
              className="c-input"
              placeholder="区域"
              name="region"
              defaultValue={editing?.region}
              required
            />
          </div>
          <div className="c-field">
            <label htmlFor="ch-contact">联系人</label>
            <input
              id="ch-contact"
              className="c-input"
              placeholder="联系人"
              name="contact"
              defaultValue={editing?.contact}
              required
            />
          </div>
          <label className="c-check">
            <input type="checkbox" name="enabled" defaultChecked={editing?.enabled ?? true} />
            <span>启用</span>
          </label>
          <div className="c-row">
            <button
              type="button"
              className="c-btn"
              onClick={() => {
                setChannelDrawerOpen(false);
                edit(undefined);
              }}
            >
              取消
            </button>
            <button className="c-btn c-btn-primary">{editing ? '保存修改' : '新增渠道'}</button>
          </div>
        </form>
      </SlideDrawer>

      <ConfirmDialog
        open={assignClient !== null}
        title={`变更客户归属 · ${assignClient?.name ?? ''}`}
        confirmLabel="确认保存"
        tone="primary"
        onCancel={() => setAssignClient(null)}
        onConfirm={() => {
          if (!assignClient) return;
          save({
            action: 'assign',
            company: assignClient.id,
            channel: assignChannel || null,
          });
          setAssignClient(null);
        }}
      >
        <div className="c-field">
          <label htmlFor="ca-select">归属渠道</label>
          <select
            id="ca-select"
            className="c-select"
            value={assignChannel}
            onChange={(e) => setAssignChannel(e.target.value)}
          >
            <option value="">直营</option>
            {data.channels.map((c) => (
              <option value={c.id} key={c.id} disabled={!c.enabled}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </ConfirmDialog>
    </>
  );
}
