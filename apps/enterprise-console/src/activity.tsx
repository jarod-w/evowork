import { Fragment, useEffect, useState } from 'react';
import { api, request } from './api.js';
import type { Member } from './main.js';
type Charge = {
  id: string;
  budget_ref: string;
  app_id: string | null;
  step_label: string;
  payer_user_id: string;
  department: string | null;
  model_id: string;
  tokens_in: string;
  tokens_out: string;
  credits_used: string;
  occurred_at: string;
};
type Bill = {
  id: string;
  created_at: string;
  ref_no: string;
  entry_type: string;
  credit_delta: string;
  paid_amount_fen: string;
};
type Billing = {
  charges: Charge[];
  ledger: Bill[];
  paused: { budget_ref: string; user_id: string; reason: string }[];
};
type Work = {
  id: string;
  app_id: string;
  kind: string;
  owner_user_id: string;
  initiator_user_id: string;
  status: string;
  source: string;
  budget_ref: string | null;
  item_id: string;
  qty: string;
  updated_at: string;
  linked_doc_id: string | null;
};
const source: Record<string, string> = {
  agent: 'AI 草稿',
  manual: '员工交办',
  collab: '协作任务',
  auto: '自动执行',
};
const state: Record<string, string> = {
  pending: '待处理',
  running: '执行中',
  pending_approval: '待审批',
  budget_paused: '预算暂停',
  waiting_data: '等待资料',
  completed: '已完成',
  failed: '异常',
  metered: '已计费',
};
const names: Record<string, string> = {
  expense: '费用单',
  quote: '报价单',
  sale: '销售订单',
  purchase: '采购订单',
  stocktake: '盘点单',
  topup: '线下充值',
  grant: '赠分',
  adjust: '调减',
  refund: '退款',
  initial: '首次执行',
  handover_resume: '交接续办',
  topup_resume: '追加后继续',
  'psi.sales-quote': '销售报价',
  'psi.inventory': '库存管理',
  'psi.purchase': '采购管理',
  'psi.finance': '财务管理',
};
const label = (k: string) => names[k] ?? k;
const day = (s: string) => new Date(s).toISOString().slice(0, 10);
const time = (s: string) => new Date(s).toLocaleString();
const sum = (xs: Charge[]) => xs.reduce((n, c) => n + BigInt(c.credits_used), 0n).toLocaleString();
function group(xs: Charge[], by: (r: Charge) => string) {
  const map = new Map<string, Charge[]>();
  for (const x of xs) {
    const k = by(x);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(x);
  }
  return map;
}
function csv(rows: string[][], filename = '消费明细.csv') {
  const value = rows
    .map((r) =>
      r
        .map((s) => '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"')
        .join(','),
    )
    .join('\r\n');
  const link = document.createElement('a');
  link.download = filename;
  link.href = URL.createObjectURL(new Blob(['\uFEFF' + value], { type: 'text/csv;charset=utf-8' }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
function Trends({ charges }: { charges: Charge[] }) {
  const days = Array.from({ length: 7 }, (_, i) =>
    day(new Date(Date.now() - (6 - i) * 86400000).toISOString()),
  );
  const month = charges.filter((r) => day(r.occurred_at).slice(0, 7) === days[6]!.slice(0, 7));
  const departments = [...group(month, (c) => c.department ?? '未分配')];
  const series = days.map((d) =>
    charges.filter((c) => day(c.occurred_at) === d).reduce((n, r) => n + Number(r.credits_used), 0),
  );
  const max = Math.max(1, ...series);
  return (
    <div className="dual">
      <section className="card">
        <div className="spread">
          <h2>积分消耗趋势</h2>
          <small>近 7 天</small>
        </div>
        <svg viewBox="0 0 490 160" role="img" aria-label="近七天积分消耗趋势">
          <polyline
            fill="none"
            stroke="var(--company-brand)"
            strokeWidth="3"
            points={series.map((n, i) => [35 + 70 * i, 125 - (94 * n) / max].join(',')).join(' ')}
          />
          {series.map((n, i) => (
            <g
              key={i}
              transform={'translate(' + (35 + 70 * i) + ' 0)'}
              fill="var(--company-muted)"
              textAnchor="middle"
            >
              <circle cy={125 - (94 * n) / max} r={4} fill="var(--company-brand)" />
              <text y={112 - (94 * n) / max}>{n}</text>
              <text y={152}>{days[i]?.slice(5)}</text>
            </g>
          ))}
        </svg>
      </section>
      <section className="card">
        <div className="spread">
          <h2>部门用量</h2>
          <small>本月 · 积分</small>
        </div>
        {!departments.length && <p>本月暂无消耗</p>}
        {departments.map(([k, v]) => (
          <div key={k} className="spread">
            {k}
            <progress
              value={v.reduce((a, r) => a + Number(r.credits_used), 0)}
              max={month.reduce((a, r) => a + Number(r.credits_used), 0) || 1}
            />
            <b>{sum(v)}</b>
          </div>
        ))}
      </section>
    </div>
  );
}
export function Activity({
  initialStatus,
  tab,
  members,
  countWork,
  go,
}: {
  initialStatus?: string;
  tab: string;
  members: Member[];
  countWork: (n: { total: number; exceptions: number; active: number }) => void;
  go: (page: string, tab?: string) => void;
}) {
  const [expanded, expand] = useState('');
  const [data, set] = useState<Billing>(),
    [tasks, work] = useState<Work[]>([]),
    [error, fail] = useState(''),
    [offline, disconnect] = useState(false);
  const [query, search] = useState(''),
    [person, user] = useState(''),
    [dept, department] = useState(''),
    [from, start] = useState(''),
    [to, end] = useState(''),
    [status, filter] = useState(initialStatus ?? '');
  useEffect(() => {
    let active = true;
    void request<Billing>('billing/detail').then(
      (r) => {
        if (active) set(r);
      },
      (e) => fail(e.message),
    );
    if (tab !== '充值与账单')
      void api<{ work: Work[] }>('/biz/v1/work', {
        method: 'POST',
        body: JSON.stringify({ op: 'work', input: {}, source: 'ui' }),
      }).then((r) => {
        if (active) {
          if (r.ok) work(r.data.work);
          else disconnect(true);
        }
      });
    return () => {
      active = false;
    };
  }, [tab]);
  useEffect(() => {
    if (data && tab !== '充值与账单') {
      const linked = new Set(tasks.map((w) => w.budget_ref));
      const paused = new Set(data.paused.map((p) => p.budget_ref));
      const month = day(new Date().toISOString()).slice(0, 7);
      countWork({
        active: new Set(
          [
            ...tasks
              .filter((w) => w.updated_at && day(w.updated_at).startsWith(month))
              .map((w) => w.owner_user_id),
            ...data.charges
              .filter((c) => day(c.occurred_at).startsWith(month))
              .map((c) => c.payer_user_id),
          ].filter(Boolean),
        ).size,
        exceptions:
          tasks.filter(
            (w) =>
              (w.budget_ref && paused.has(w.budget_ref)) ||
              ['failed', 'waiting_data', 'budget_paused'].includes(w.status),
          ).length + [...paused].filter((k) => !linked.has(k)).length,
        total:
          tasks.length +
          [...new Set([...data.charges, ...data.paused].map((c) => c.budget_ref))].filter(
            (k) => !linked.has(k),
          ).length,
      });
    }
  }, [data, tab, tasks, countWork]);
  if (!data) return <p>{error || '加载中…'}</p>;
  const name = (id: string) =>
    members.find((m) => m.userId === id)?.member_name ||
    members.find((m) => m.userId === id)?.email ||
    id;
  if (tab === '充值与账单')
    return (
      <section className="card">
        <div className="spread">
          <h2>充值与账单</h2>
          <span className="tag">联系运营充值</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>项目</th>
              <th>流水号</th>
              <th>支付金额</th>
              <th>到账积分</th>
            </tr>
          </thead>
          <tbody>
            {data.ledger.map((r) => (
              <tr key={r.id}>
                <td>{time(r.created_at)}</td>
                <td>{label(r.entry_type)}</td>
                <td>{r.ref_no}</td>
                <td>¥{(Number(r.paid_amount_fen) / 100).toFixed(2)}</td>
                <td>{r.credit_delta}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.ledger.length && <p>暂无账单</p>}
      </section>
    );
  const detail = tab === '消费明细',
    analysis = tab === '用量分析',
    home = !tab;
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const within = (s: string) => (!from || day(s) >= from) && (!to || day(s) <= to);
  const codes = new Map<string, string>();
  for (const w of tasks) {
    if (!w.budget_ref) continue;
    const old = codes.get(w.budget_ref);
    codes.set(w.budget_ref, old && old !== w.app_id ? '跨应用 · 未标记' : w.app_id);
  }
  const app = (c: Charge) => label(c.app_id ?? codes.get(c.budget_ref) ?? '通用办公');
  const periods = data.charges.filter(
    (c) =>
      (!person || person === c.payer_user_id) &&
      (!dept || dept === c.department) &&
      within(c.occurred_at),
  );
  const charges = periods.filter((c) =>
    matches([name(c.payer_user_id), c.model_id, c.budget_ref, app(c)].join(' ')),
  );
  const refs = group(detail || analysis ? charges : periods, (c) => c.budget_ref);
  const full = group(data.charges, (c) => c.budget_ref);

  const pauses = new Map(data.paused.map((p) => [p.budget_ref, p]));
  const columns = ['时间', '任务编号', '成员', '部门', '应用', '模型', '阶段', 'Token', '积分'];
  const row = (c: Charge) => [
    time(c.occurred_at),
    c.budget_ref,
    name(c.payer_user_id),
    c.department ?? '未分配',
    app(c),
    c.model_id,
    label(c.step_label),
    String(BigInt(c.tokens_in) + BigInt(c.tokens_out)),
    c.credits_used,
  ];
  const timeline = (xs: Charge[]) => (
    <table>
      <thead>
        <tr>
          {columns.map((k) => (
            <th key={k}>{k}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {xs.map((c) => (
          <tr key={c.id}>
            {row(c).map((v, i) => (
              <td key={i}>{v}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
  const records = [
    ...tasks,
    ...[...new Set([...refs.keys(), ...pauses.keys()])]
      .filter((k) => !codes.has(k))
      .map((k) => {
        const c = refs.get(k)?.at(-1);
        return {
          id: k,
          app_id: c ? app(c) : '通用办公',
          kind: c ? app(c) : '通用办公',
          status: 'metered',
          owner_user_id: c?.payer_user_id ?? pauses.get(k)!.user_id,
          budget_ref: k,
          updated_at: c?.occurred_at ?? '',
          source: 'manual',
          item_id: '',
          qty: '',
          linked_doc_id: null,
          initiator_user_id: refs.get(k)?.[0]?.payer_user_id ?? '',
        };
      }),
  ]
    .map((w) => (w.budget_ref && pauses.has(w.budget_ref) ? { ...w, status: 'budget_paused' } : w))
    .filter(
      (w) =>
        (home ||
          tab === '全部工作' ||
          (tab === '异常记录'
            ? ['failed', 'budget_paused', 'waiting_data'].includes(w.status)
            : tab === '员工交办'
              ? w.source === 'manual' || w.source === 'agent'
              : source[w.source] === tab)) &&
        (!status || status === w.status) &&
        (w.budget_ref && full.has(w.budget_ref)
          ? refs.has(w.budget_ref)
          : (!person || person === w.owner_user_id) &&
            (!dept || members.find((m) => m.userId === w.owner_user_id)?.department === dept) &&
            ((!from && !to) || (!!w.updated_at && within(w.updated_at)))) &&
        matches([w.id, w.budget_ref, label(w.kind), name(w.owner_user_id), w.item_id].join(' ')),
    )
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const firstRecord = new Map<string, string>();
  for (const w of records)
    if (w.budget_ref && !firstRecord.has(w.budget_ref)) firstRecord.set(w.budget_ref, w.id);
  function exportRecords() {
    const rows = records.flatMap((w) => {
      const prefix = [
        label(w.kind),
        source[w.source] ?? w.source,
        name(w.owner_user_id),
        state[w.status] ?? w.status,
        w.id,
        w.linked_doc_id ?? '',
        w.updated_at ? time(w.updated_at) : '',
      ];
      const lines =
        w.budget_ref && firstRecord.get(w.budget_ref) === w.id ? refs.get(w.budget_ref) : undefined;
      return lines?.length
        ? lines.map((c) => [...prefix, ...row(c)])
        : [[...prefix, '', w.budget_ref ?? '', '', '', '', '', '', '', '']];
    });
    csv(
      [
        ['工作内容', '来源', '责任人', '状态', '工作编号', '关联单据', '更新时间', ...columns],
        ...rows,
      ],
      '工作记录.csv',
    );
  }
  return (
    <>
      {(analysis || home) && <Trends charges={charges} />}
      <section className="card">
        <div className="spread">
          <h2>{home ? '最近工作' : analysis ? '应用用量' : tab}</h2>
          {home && <button onClick={() => go('工作记录')}>全部记录 ›</button>}
          {!home && !analysis && !detail && <button onClick={exportRecords}>导出记录</button>}
          {(detail || analysis) && (
            <button onClick={() => csv([columns, ...charges.map(row)])}>导出明细 CSV</button>
          )}
        </div>
        {!home && (
          <div className="row">
            <input
              placeholder="搜索工作、成员或编号"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select aria-label="成员" value={person} onChange={(e) => user(e.target.value)}>
              <option value="">全部成员</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.email}
                </option>
              ))}
            </select>
            <select aria-label="部门" value={dept} onChange={(e) => department(e.target.value)}>
              <option value="">全部部门</option>
              {[
                ...new Set([
                  ...members.map((m) => m.department),
                  ...data.charges.map((c) => c.department),
                ]),
              ].map((d) => d && <option key={d}>{d}</option>)}
            </select>
            {!detail && !analysis && (
              <select aria-label="状态" value={status} onChange={(e) => filter(e.target.value)}>
                <option value="">全部状态</option>
                {Object.entries(state).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            )}
            <input
              type="date"
              aria-label="开始日期 UTC"
              value={from}
              onChange={(e) => start(e.target.value)}
            />
            至
            <input
              type="date"
              aria-label="结束日期 UTC"
              value={to}
              onChange={(e) => end(e.target.value)}
            />
          </div>
        )}
        {offline && <p>业务中心暂不可用，当前仅展示积分记录。</p>}
        {analysis ? (
          <table>
            <thead>
              <tr>
                <th>应用</th>
                <th>任务数</th>
                <th>Token</th>
                <th>积分</th>
              </tr>
            </thead>
            <tbody>
              {[...group(charges, app)].map(([key, xs]) => (
                <tr key={key}>
                  <td>{key}</td>
                  <td>{new Set(xs.map((c) => c.budget_ref)).size}</td>
                  <td>
                    {xs
                      .reduce((n, c) => n + BigInt(c.tokens_in) + BigInt(c.tokens_out), 0n)
                      .toLocaleString()}
                  </td>
                  <td>{sum(xs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : detail ? (
          [...refs].reverse().map(([key, xs]) => (
            <details key={key}>
              <summary>
                {key} · {name(xs.at(-1)!.payer_user_id)} · {sum(xs)} 积分
              </summary>
              {timeline(xs)}
            </details>
          ))
        ) : (
          <div className="work-scroll">
            <table>
              <thead>
                <tr>
                  {['工作内容', '来源', '责任人', '时间', '状态', '积分', '操作'].map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {records.slice(0, home ? 5 : undefined).map((w) => {
                  const shared = w.budget_ref && firstRecord.get(w.budget_ref) !== w.id;
                  const costs = w.budget_ref ? (refs.get(w.budget_ref) ?? []) : [];
                  const all = w.budget_ref ? (full.get(w.budget_ref) ?? []) : [];
                  return (
                    <Fragment key={w.id}>
                      <tr>
                        <td>
                          <strong>{label(w.kind)}</strong> {w.item_id}
                        </td>
                        <td>{source[w.source] ?? w.source}</td>
                        <td>{name(w.owner_user_id)}</td>
                        <td>{w.updated_at ? time(w.updated_at) : '—'}</td>
                        <td>
                          <span className="work-state">{state[w.status] ?? w.status}</span>
                        </td>
                        <td>{shared ? '共用费用' : sum(costs)}</td>
                        <td>
                          <button
                            aria-expanded={expanded === w.id}
                            onClick={() => expand(expanded === w.id ? '' : w.id)}
                          >
                            {expanded === w.id ? '收起' : '查看'}
                          </button>
                        </td>
                      </tr>
                      {expanded === w.id && (
                        <tr>
                          <td colSpan={7}>
                            <p>
                              编号 {w.id} · 发起人 {name(w.initiator_user_id) || '—'} · 筛选合计{' '}
                              {sum(costs)} 积分 · 任务合计 {sum(all)} 积分
                            </p>
                            {w.linked_doc_id && (
                              <p>
                                关联单据 {w.linked_doc_id} {w.item_id} × {w.qty}{' '}
                                <button
                                  type="button"
                                  onClick={() => location.assign('evowork://home')}
                                >
                                  ↗ 在桌面端打开
                                </button>
                              </p>
                            )}
                            {!!costs.length && timeline(costs)}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!(detail || analysis ? charges : records).length && <p>暂无符合条件的记录</p>}
      </section>
    </>
  );
}
