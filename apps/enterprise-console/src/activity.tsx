import { Fragment, useEffect, useState } from 'react';
import { StatusBadge, type BadgeTone } from '@evowork/industrial-ui';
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
const stateTone: Record<string, BadgeTone> = {
  pending: 'neutral',
  running: 'info',
  pending_approval: 'warning',
  budget_paused: 'danger',
  waiting_data: 'warning',
  completed: 'success',
  failed: 'danger',
  metered: 'neutral',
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
const dayUtc = (s: string) => new Date(s).toISOString().slice(0, 10);
const dayLocal = (s: string) => {
  const d = new Date(s);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const time = (s: string) => new Date(s).toLocaleString('zh-CN');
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
    dayLocal(new Date(Date.now() - (6 - i) * 86400000).toISOString()),
  );
  const currentMonth = days[6]!.slice(0, 7);
  const month = charges.filter((r) => dayLocal(r.occurred_at).slice(0, 7) === currentMonth);
  const departments = [...group(month, (c) => c.department ?? '未分配')];
  const monthTotal = month.reduce((a, r) => a + Number(r.credits_used), 0) || 1;

  const series = days.map((d) =>
    charges
      .filter((c) => dayLocal(c.occurred_at) === d)
      .reduce((n, r) => n + Number(r.credits_used), 0),
  );
  const max = Math.max(10, ...series) * 1.15;
  const w = 500,
    h = 156,
    padL = 44,
    padR = 16,
    padT = 14,
    padB = 24;
  const coords = series.map((v, i) => ({
    d: days[i]!.slice(5),
    v,
    x: padL + (i / 6) * (w - padL - padR),
    y: padT + (1 - v / max) * (h - padT - padB),
  }));
  const lineD = coords.map((c, i) => (i === 0 ? `M ${c.x} ${c.y}` : `L ${c.x} ${c.y}`)).join(' ');
  const areaD = `${lineD} L ${coords[6]!.x} ${h - padB} L ${coords[0]!.x} ${h - padB} Z`;

  return (
    <div className="c-dual">
      <section className="card">
        <div className="c-card-hd">
          <h2>积分消耗趋势</h2>
          <span className="c-muted">近 7 天（本地时区）</span>
        </div>
        <svg
          className="c-chart-svg"
          viewBox={`0 0 ${w} ${h}`}
          role="img"
          aria-label="近七天积分消耗趋势"
        >
          <defs>
            <linearGradient id="ewTrendArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--company-brand)" stopOpacity="0.2" />
              <stop offset="100%" stopColor="var(--company-brand)" stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((t) => {
            const y = padT + t * (h - padT - padB);
            const val = Math.round(max * (1 - t));
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={w - padR}
                  y2={y}
                  stroke="var(--company-edge)"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="var(--company-muted)"
                  fontSize="10"
                >
                  {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
                </text>
              </g>
            );
          })}
          <path d={areaD} fill="url(#ewTrendArea)" />
          <path d={lineD} fill="none" stroke="var(--company-brand)" strokeWidth="2" />
          {coords.map((c) => (
            <g key={c.d}>
              <circle
                cx={c.x}
                cy={c.y}
                r="3.5"
                fill="var(--bg-surface)"
                stroke="var(--company-brand)"
                strokeWidth="2"
              >
                <title>
                  {c.d}：{c.v.toLocaleString()} 积分
                </title>
              </circle>
              <text x={c.x} y={h - 6} textAnchor="middle" fill="var(--company-muted)" fontSize="10">
                {c.d}
              </text>
            </g>
          ))}
        </svg>
      </section>

      <section className="card">
        <div className="c-card-hd">
          <h2>部门用量</h2>
          <span className="c-muted">本月 · 积分</span>
        </div>
        {!departments.length && <div className="c-empty">本月暂无消耗</div>}
        {departments.map(([k, v]) => {
          const deptSum = v.reduce((a, r) => a + Number(r.credits_used), 0);
          const pct = Math.min(100, Math.round((deptSum / monthTotal) * 100));
          return (
            <div key={k} className="c-stack" style={{ gap: 'var(--space-4)' }}>
              <div className="c-spread">
                <span>{k}</span>
                <strong>{sum(v)}</strong>
              </div>
              <div className="c-prog-track">
                <div className="c-prog-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}

type UsageDim = 'app' | 'member' | 'dept' | 'model';
type WorkSourceChip = 'all' | '员工交办' | '协作任务' | '自动执行' | '异常记录';

export function Activity({
  initialStatus,
  initialSource,
  tab,
  members,
  countWork,
  go,
}: {
  initialStatus?: string | undefined;
  initialSource?: WorkSourceChip | undefined;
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
    [status, filter] = useState(initialStatus ?? ''),
    [usageDim, setUsageDim] = useState<UsageDim>('app'),
    [workChip, setWorkChip] = useState<WorkSourceChip>(
      initialSource ??
        (tab === '员工交办' || tab === '协作任务' || tab === '自动执行' || tab === '异常记录'
          ? tab
          : 'all'),
    );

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
      const month = dayUtc(new Date().toISOString()).slice(0, 7);
      countWork({
        active: new Set(
          [
            ...tasks
              .filter((w) => w.updated_at && dayUtc(w.updated_at).startsWith(month))
              .map((w) => w.owner_user_id),
            ...data.charges
              .filter((c) => dayUtc(c.occurred_at).startsWith(month))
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

  if (!data) return <p className="c-muted">{error || '加载中…'}</p>;

  const name = (id: string) =>
    members.find((m) => m.userId === id)?.member_name ||
    members.find((m) => m.userId === id)?.email ||
    id;

  if (tab === '充值与账单')
    return (
      <section className="card">
        <div className="c-card-hd">
          <h2>充值与账单</h2>
          <StatusBadge tone="neutral">1 元 = 100 积分 · 联系运营充值</StatusBadge>
        </div>
        {!data.ledger.length ? (
          <div className="c-empty">暂无账单记录</div>
        ) : (
          <div className="c-table-wrap">
            <table className="c-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>项目</th>
                  <th>流水号</th>
                  <th className="c-ta-r">支付金额</th>
                  <th className="c-ta-r">到账积分</th>
                </tr>
              </thead>
              <tbody>
                {data.ledger.map((r) => (
                  <tr key={r.id}>
                    <td className="c-mono">{time(r.created_at)}</td>
                    <td>{label(r.entry_type)}</td>
                    <td className="c-mono">{r.ref_no}</td>
                    <td className="c-ta-r">¥{(Number(r.paid_amount_fen) / 100).toFixed(2)}</td>
                    <td className="c-ta-r">
                      <strong>{r.credit_delta}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );

  const detail = tab === '消费明细',
    analysis = tab === '用量分析',
    home = !tab;
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const within = (s: string) => (!from || dayUtc(s) >= from) && (!to || dayUtc(s) <= to);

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
    <div className="c-table-wrap">
      <table className="c-table">
        <thead>
          <tr>
            {columns.map((k, idx) => (
              <th key={k} className={idx >= 7 ? 'c-ta-r' : undefined}>
                {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {xs.map((c) => (
            <tr key={c.id}>
              {row(c).map((v, i) => (
                <td
                  key={i}
                  className={i >= 7 ? 'c-ta-r' : i <= 1 || i === 5 ? 'c-mono' : undefined}
                >
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const activeSourceFilter = home ? 'all' : workChip;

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
        (activeSourceFilter === 'all' ||
          (activeSourceFilter === '异常记录'
            ? ['failed', 'budget_paused', 'waiting_data'].includes(w.status)
            : activeSourceFilter === '员工交办'
              ? w.source === 'manual' || w.source === 'agent'
              : source[w.source] === activeSourceFilter)) &&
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

  const usageGrouper: Record<UsageDim, { title: string; by: (c: Charge) => string }> = {
    app: { title: '应用', by: app },
    member: { title: '成员', by: (c) => name(c.payer_user_id) },
    dept: { title: '部门', by: (c) => c.department ?? '未分配' },
    model: { title: '模型', by: (c) => c.model_id },
  };
  const dimMeta = usageGrouper[usageDim];

  return (
    <>
      {(analysis || home) && <Trends charges={charges} />}
      <section className="card">
        <div className="c-card-hd">
          <h2>{home ? '最近工作' : analysis ? '用量分析' : detail ? '消费明细' : '工作记录'}</h2>
          <div className="c-row">
            {analysis && (
              <div className="c-chips">
                {(['app', 'member', 'dept', 'model'] as UsageDim[]).map((dim) => (
                  <button
                    key={dim}
                    type="button"
                    className="c-chip"
                    aria-pressed={usageDim === dim}
                    onClick={() => setUsageDim(dim)}
                  >
                    按{usageGrouper[dim].title}
                  </button>
                ))}
              </div>
            )}
            {home && (
              <button
                type="button"
                className="c-btn c-btn-ghost c-btn-sm"
                onClick={() => go('工作记录')}
              >
                全部记录 ›
              </button>
            )}
            {!home && !analysis && !detail && (
              <button type="button" className="c-btn c-btn-sm" onClick={exportRecords}>
                导出记录
              </button>
            )}
            {(detail || analysis) && (
              <button
                type="button"
                className="c-btn c-btn-sm"
                onClick={() => csv([columns, ...charges.map(row)])}
              >
                导出明细 CSV
              </button>
            )}
          </div>
        </div>

        {!home && !analysis && !detail && (
          <div className="c-chips">
            {(
              [
                ['all', '全部工作'],
                ['员工交办', '员工交办'],
                ['协作任务', '协作任务'],
                ['自动执行', '自动执行'],
                ['异常记录', '异常记录'],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                className="c-chip"
                aria-pressed={workChip === k}
                onClick={() => setWorkChip(k)}
              >
                {l}
              </button>
            ))}
          </div>
        )}

        {!home && (
          <div className="c-row">
            <input
              className="c-input c-input-sm c-input-inline"
              placeholder="搜索工作、成员或编号"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              className="c-select c-input-sm c-input-inline"
              aria-label="成员"
              value={person}
              onChange={(e) => user(e.target.value)}
            >
              <option value="">全部成员</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.member_name ? `${m.member_name}（${m.email}）` : m.email}
                </option>
              ))}
            </select>
            <select
              className="c-select c-input-sm c-input-inline"
              aria-label="部门"
              value={dept}
              onChange={(e) => department(e.target.value)}
            >
              <option value="">全部部门</option>
              {[
                ...new Set([
                  ...members.map((m) => m.department),
                  ...data.charges.map((c) => c.department),
                ]),
              ].map((d) => d && <option key={d}>{d}</option>)}
            </select>
            {!detail && !analysis && (
              <select
                className="c-select c-input-sm c-input-inline"
                aria-label="状态"
                value={status}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">全部状态</option>
                {Object.entries(state).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            )}
            <input
              className="c-input c-input-sm c-input-inline"
              type="date"
              aria-label="开始日期 UTC"
              value={from}
              onChange={(e) => start(e.target.value)}
            />
            <span className="c-muted">至</span>
            <input
              className="c-input c-input-sm c-input-inline"
              type="date"
              aria-label="结束日期 UTC"
              value={to}
              onChange={(e) => end(e.target.value)}
            />
          </div>
        )}

        {offline && (
          <div className="c-banner c-banner-info">业务中心暂不可用，当前仅展示积分记录。</div>
        )}

        {analysis ? (
          <div className="c-table-wrap">
            <table className="c-table">
              <thead>
                <tr>
                  <th>{dimMeta.title}</th>
                  <th className="c-ta-r">任务数</th>
                  <th className="c-ta-r">Token</th>
                  <th className="c-ta-r">消耗积分</th>
                </tr>
              </thead>
              <tbody>
                {[...group(charges, dimMeta.by)]
                  .sort(
                    (a, b) =>
                      Number(b[1].reduce((n, c) => n + BigInt(c.credits_used), 0n)) -
                      Number(a[1].reduce((n, c) => n + BigInt(c.credits_used), 0n)),
                  )
                  .map(([key, xs]) => (
                    <tr key={key}>
                      <td>
                        <strong>{key}</strong>
                      </td>
                      <td className="c-ta-r">{new Set(xs.map((c) => c.budget_ref)).size}</td>
                      <td className="c-ta-r c-mono">
                        {xs
                          .reduce((n, c) => n + BigInt(c.tokens_in) + BigInt(c.tokens_out), 0n)
                          .toLocaleString()}
                      </td>
                      <td className="c-ta-r">
                        <strong>{sum(xs)}</strong>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : detail ? (
          [...refs].reverse().map(([key, xs]) => (
            <details key={key}>
              <summary>
                {key} · {name(xs.at(-1)!.payer_user_id)} · {sum(xs)} 积分
              </summary>
              <div style={{ marginTop: 'var(--space-12)' }}>{timeline(xs)}</div>
            </details>
          ))
        ) : (
          <div className="c-table-wrap work-scroll">
            <table className="c-table">
              <thead>
                <tr>
                  <th>工作内容</th>
                  <th>来源</th>
                  <th>责任人</th>
                  <th>时间</th>
                  <th className="c-ta-c">状态</th>
                  <th className="c-ta-r">积分</th>
                  <th className="c-ta-c">操作</th>
                </tr>
              </thead>
              <tbody>
                {records.slice(0, home ? 5 : undefined).map((w) => {
                  const shared = w.budget_ref && firstRecord.get(w.budget_ref) !== w.id;
                  const costs = w.budget_ref ? (refs.get(w.budget_ref) ?? []) : [];
                  const all = w.budget_ref ? (full.get(w.budget_ref) ?? []) : [];
                  const isDanger = w.status === 'failed' || w.status === 'budget_paused';
                  return (
                    <Fragment key={w.id}>
                      <tr className={isDanger ? 'row-danger' : undefined}>
                        <td>
                          <strong>{label(w.kind)}</strong>{' '}
                          {w.item_id && <span className="c-muted">{w.item_id}</span>}
                        </td>
                        <td>{source[w.source] ?? w.source}</td>
                        <td>{name(w.owner_user_id)}</td>
                        <td className="c-mono">{w.updated_at ? time(w.updated_at) : '—'}</td>
                        <td className="c-ta-c">
                          <StatusBadge dot tone={stateTone[w.status] ?? 'neutral'}>
                            {state[w.status] ?? w.status}
                          </StatusBadge>
                        </td>
                        <td className="c-ta-r">{shared ? '共用费用' : sum(costs)}</td>
                        <td className="c-ta-c">
                          <button
                            type="button"
                            className="c-btn c-btn-sm"
                            aria-expanded={expanded === w.id}
                            onClick={() => expand(expanded === w.id ? '' : w.id)}
                          >
                            {expanded === w.id ? '收起' : '查看'}
                          </button>
                        </td>
                      </tr>
                      {expanded === w.id && (
                        <tr>
                          <td colSpan={7} style={{ whiteSpace: 'normal' }}>
                            <div className="c-stack">
                              <div className="c-spread">
                                <span>
                                  编号 <span className="c-mono">{w.id}</span> · 发起人{' '}
                                  {name(w.initiator_user_id) || '—'} · 筛选合计 {sum(costs)} 积分 ·
                                  任务合计 {sum(all)} 积分
                                </span>
                                {w.linked_doc_id && (
                                  <button
                                    type="button"
                                    className="c-btn c-btn-sm"
                                    onClick={() => location.assign('evowork://home')}
                                  >
                                    ↗ 在桌面端打开
                                  </button>
                                )}
                              </div>
                              {w.linked_doc_id && (
                                <div className="c-muted">
                                  关联单据 {w.linked_doc_id} {w.item_id} × {w.qty}
                                </div>
                              )}
                              {!!costs.length && timeline(costs)}
                            </div>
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
        {!(detail || analysis ? charges : records).length && (
          <div className="c-empty">暂无符合条件的记录</div>
        )}
      </section>
    </>
  );
}
