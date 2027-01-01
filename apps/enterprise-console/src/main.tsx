import { useState, useEffect, type FormEvent, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { TOKENS_CSS } from '@evowork/tokens';
import { GrantPreviewDiffTable } from '@evowork/industrial-ui';
import { Icon, type IconName } from '../../web/src/components.js';
import '../../web/src/app.css';
import './records.css';
import '@evowork/industrial-ui/style.css';
import '@evowork/industrial-ui/company.css';
import { callback, hasSavedSession, logout, request, restoreSession, signin } from './api.js';
import { api } from './api.js';
import { AdminConversations } from '../../web/src/screens/admin-conversations.js';
import {
  ConversationContext,
  type ConversationSource,
} from '../../web/src/screens/conversation-source.js';
import { Costing } from './costing.js';
import { AdminDataProtection } from './screens/admin-data-protection.js';

const investigation: ConversationSource = {
  transport: (path, init) => api(path.replace('/v1/admin/', '/tenant/v1/'), init),
  search: (q) =>
    api('/tenant/v1/conversations/search', { method: 'POST', body: JSON.stringify(q) }),
  read: (id, reason) =>
    api('/tenant/v1/conversations/read', { method: 'POST', body: JSON.stringify({ id, reason }) }),
  extract: (q, signal) =>
    api('/tenant/v1/conversations/extract', { method: 'POST', signal, body: JSON.stringify(q) }),
};
const style = document.createElement('style');
style.textContent = TOKENS_CSS;
document.head.append(style);
import { Activity } from './activity.js';
import { GovernancePanel } from './governance.js';
const groups: Record<string, string[]> = {
  管理概览: [],
  组织与成员: ['成员管理', '组织架构', '席位管理'],
  权限管理: ['应用授权', '角色与数据', 'AI 执行授权', '外部授权'],
  订阅与费用: ['订阅权益', '积分账户', '用量分析', '消费明细', '额度控制', '充值与账单'],
  工作记录: ['全部工作', '员工交办', '协作任务', '自动执行', '异常记录'],
  系统与安全: ['企业设置', '模型与连接', '数据策略', '登录与设备', '操作日志', '备份与恢复'],
};
const icons: IconName[] = ['overview', 'members', 'shield', 'usage', 'models', 'policy'];
const roles: Record<string, string> = {
  member: '员工',
  admin: '企业管理员',
  boss: '企业负责人',
  finance: '财务',
  dept_lead: '部门主管',
};
const positions: Record<string, string> = {
  general: '通用',
  sales: '业务员',
  buyer: '采购员',
  warehouse: '仓管',
  finance: '财务',
  boss: '负责人',
};
const levels: Record<string, string> = { none: '无权限', view: '查看', operate: '操作' };
const scopes: Record<string, string> = {
  self: '本人',
  org: '本部门及下级',
  workshop: '本车间',
  all: '全部',
};
const applications: Record<string, string> = {
  'psi.sales-quote': '销售报价',
  'psi.inventory': '库存管理',
  'psi.purchase': '采购管理',
  'psi.finance': '财务管理',
};
export interface Member {
  member_name?: string | null;
  userId: string;
  email: string;
  department: string;
  department_id: string;
  position_code: string;
  role: string;
  seat_assigned: boolean;
  activated: boolean;
  status: string;
  can_view_cost: boolean;
  month_used: string;
  monthly_credit_cap: string | null;
  data_scope: string;
  apps: { appId: string; level: string }[];
}
function roleSummary(members: Member[]) {
  const groups = new Map<string, { cells: string[]; count: number }>();
  for (const m of members) {
    if (m.status !== 'active') continue;
    const enabled = m.apps.filter((a) => a.level !== 'none');
    const approvals =
      m.role === 'boss'
        ? enabled
            .filter((a) => a.level === 'operate' && a.appId !== 'psi.finance')
            .map((a) => applications[a.appId])
        : m.role === 'dept_lead'
          ? enabled
              .filter((a) => a.level === 'operate' && a.appId !== 'psi.finance')
              .map((a) => '本部门 · ' + applications[a.appId])
          : m.role === 'finance' &&
              enabled.some((a) => a.appId === 'psi.finance' && a.level === 'operate')
            ? ['财务红线审批']
            : [];
    if (m.role === 'boss' || m.role === 'admin') approvals.push('应用申请', '额度申请');
    const cells = [
      positions[m.position_code] ?? m.position_code,
      enabled.map((a) => (applications[a.appId] ?? a.appId) + ' · ' + levels[a.level]).join('、') ||
        '无权限',
      (scopes[m.data_scope] ?? m.data_scope) + (m.can_view_cost ? ' · 可看成本' : ' · 隐藏成本'),
      approvals.join('、') || '无',
    ];
    const key = JSON.stringify(cells);
    groups.set(key, { cells, count: (groups.get(key)?.count ?? 0) + 1 });
  }
  return [...groups.values()];
}
interface Department {
  id: string;
  name: string;
  parent_id: string | null;
  dept_type: string;
  lead_user_id: string | null;
}
interface Review {
  id: string;
  user_id?: string;
  requested_by?: string;
  app_id?: string;
  requested_level?: string;
  requested_credits?: string;
  pause_reason?: string;
}
interface Summary {
  userId: string;
  company: {
    name: string;
    status: string;
    seats_limit: number;
    available: string;
    reserved: string;
    month_used: string;
    industry_code: string;
    authz_version: number;
    license_expires_at: string | null;
    default_model: string | null;
    monthly_credit_budget: string | null;
    single_task_credit_cap: string | null;
    low_balance_warn_line: string | null;
    allow_cost_to_model: boolean;
    redlines: Record<string, number>;
  };
  members: Member[];
  departments: Department[];
  entitledApps: string[];
  models: { id: string; display_name: string; recipient: string; provider: string }[];
  accessRequests: Review[];
  budgetRequests: Review[];
}
type Preview = {
  revision: string;
  changes: ComponentProps<typeof GrantPreviewDiffTable>['changes'];
  body: Record<string, unknown>;
};
const options = (map: Record<string, string>) =>
  Object.entries(map).map(([k, v]) => (
    <option key={k} value={k}>
      {v}
    </option>
  ));
const num = (v?: string) => (v ? Number(v) : null);
function Console() {
  const [info, setInfo] = useState<Summary>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const [page, setPage] = useState('管理概览'),
    [tab, setTab] = useState(''),
    [scope, setScope] = useState('position'),
    [target, setTarget] = useState(''),
    [preview, setPreview] = useState<Preview>();
  const [initialStatus, setInitialStatus] = useState('');
  const [summary, setSummary] = useState<{
    orders: number;
    approvals: number;
    warnings: number;
    exceptions: number;
  } | null>();
  useEffect(() => {
    if (!info || page !== '管理概览') return;
    let active = true;
    setSummary(undefined);
    void api<NonNullable<typeof summary>>('/biz/v1/work/summary', { method: 'GET' })
      .then((r) => {
        if (active) setSummary(r.ok && typeof r.data?.orders === 'number' ? r.data : null);
      })
      .catch(() => {
        if (active) setSummary(null);
      });
    return () => {
      active = false;
    };
  }, [info, page]);
  const [workCount, countWork] = useState<{ total: number; exceptions: number; active: number }>(),
    [keyword, search] = useState(''),
    [unit, filterDept] = useState('');
  const [leaver, transfer] = useState<Member>();
  const [member, setMember] = useState<Member | null>(),
    [dept, setDept] = useState<Department | null>();
  const [revision, reload] = useState(0);
  const load = async () => {
    setInfo(await request<Summary>('overview'));
    reload((n) => n + 1);
  };
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '请求失败');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (location.pathname === '/callback')
      void run(async () => {
        await callback();
        await load();
      });
    else if (hasSavedSession())
      void run(async () => {
        if (await restoreSession()) await load();
      });
  }, []);
  function go(group: string, child = groups[group]?.[0] ?? '') {
    setInitialStatus('');
    search('');
    filterDept('');
    transfer(undefined);
    setPage(group);
    setTab(child);
    setMember(undefined);
    setDept(undefined);
    setPreview(undefined);
    setError('');
    setNotice('');
  }
  function save(path: string, body: unknown, method = 'POST') {
    return run(async () => {
      try {
        await request(path, body, method);
      } catch (e) {
        if (path.endsWith('/handover')) {
          transfer(undefined);
          await load();
        }
        throw e;
      }
      await load();
      go(page, tab);
      setNotice('已保存');
    });
  }
  function form(action: (v: Record<string, string>) => void) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      action(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>);
    };
  }
  if (!info)
    return (
      <main className="company login">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(signin);
          }}
        >
          <b className="brand">EvoWork</b>
          <h1>管理控制台</h1>
          <p>使用企业负责人或管理员账号登录</p>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            {busy ? '正在验证…' : '登录企业账号'}
          </button>
        </form>
      </main>
    );
  const { company: c, members, departments, accessRequests, budgetRequests } = info;
  const seats = members.filter((m) => m.seat_assigned).length;
  const find = (id?: string) => members.find((m) => m.userId === id);
  const user = find(info.userId)!;
  const tree = (parent: string | null = null, prefix = ''): Department[] =>
    departments
      .filter((d) => d.parent_id === parent)
      .flatMap((d) => [{ ...d, name: prefix + d.name }, ...tree(d.id, prefix + '　')]);
  const deptOpts = tree().map((d) => (
    <option key={d.id} value={d.id}>
      {d.name}
    </option>
  ));
  const people = members.map((m) => (
    <option value={m.userId} key={m.userId}>
      {m.email}
    </option>
  ));
  const queue = (list: Review[], title: string) => (
    <section className="card">
      <h2>
        {title} <span className="tag">{list.length}</span>
        {page === '管理概览' && (
          <button onClick={() => go('工作记录', '异常记录')}>异常记录 ›</button>
        )}
      </h2>
      {!list.length ? (
        <small>暂无待处理申请</small>
      ) : (
        list.map((r) => {
          const path = (r.app_id ? 'access-requests/' : 'budget/requests/') + r.id;
          return (
            <div className="spread" key={r.id}>
              <div>
                <b>
                  {r.app_id
                    ? applications[r.app_id] + ' · 申请' + levels[r.requested_level!]
                    : (r.pause_reason === 'task_cap' ? '单任务' : '个人月额度') +
                      ' · 追加 ' +
                      r.requested_credits +
                      ' 积分'}
                </b>
                <br />
                <small>{find(r.user_id ?? r.requested_by)?.email}</small>
              </div>
              <div className="row">
                <button disabled={busy} onClick={() => save(path + '/reject', {})}>
                  驳回
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => save(path + '/approve', {})}
                >
                  批准
                </button>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
  const fees = (
    <div className="metrics">
      {[
        [
          '已分配席位',
          seats + ' / ' + c.seats_limit,
          '本月活跃 ' + (workCount?.active ?? '—') + ' 人',
        ],
        ['可用积分', Number(c.available).toLocaleString(), '企业共享 · 预占 ' + c.reserved],
        ['本月消耗', Number(c.month_used).toLocaleString(), '积分'],
        page === '管理概览'
          ? ['工作记录', workCount?.total ?? '—', '查看全部记录']
          : [
              '待处理申请',
              accessRequests.length + budgetRequests.length,
              '应用 ' + accessRequests.length + ' · 额度 ' + budgetRequests.length,
            ],
      ].map(([label, value, desc], i) => (
        <button
          type="button"
          className="metric"
          key={label}
          onClick={() => {
            if (i === 0) go('组织与成员', '席位管理');
            else if (i === 1) go('订阅与费用', '积分账户');
            else if (i === 2) go('订阅与费用', '消费明细');
            else go(page === '管理概览' ? '工作记录' : '管理概览');
          }}
        >
          {label}
          <Icon name={icons[i + 1]!} />
          <b>{value}</b>
          <small>{desc}</small>
        </button>
      ))}
    </div>
  );
  const config = tab === '企业设置';
  return (
    <div className="company">
      <aside>
        <b className="brand">EvoWork</b>
        <strong>{c.name}</strong>
        <small>管理控制台</small>
        {Object.keys(groups).map((g, i) => (
          <button key={g} aria-current={page === g} onClick={() => go(g)}>
            <Icon name={icons[i]!} />
            {g}
          </button>
        ))}
        <footer>
          {user.email}
          <br />
          <small>{roles[user.role]}</small>
        </footer>
      </aside>
      <main>
        <header>
          <b>管理控制台</b>
          <span className="tag">{c.name}</span>
          <button onClick={() => location.assign('evowork://home')}>↗ 返回工作空间</button>
          <button onClick={() => void logout()}>退出登录</button>
        </header>
        <div className="content" key={tab + c.authz_version + '-' + revision}>
          <div className="spread">
            <h1>{page}</h1>
            <button onClick={() => void run(load)} disabled={busy}>
              刷新
            </button>
          </div>
          {!!groups[page]?.length && (
            <nav className="tabs">
              {groups[page]?.map((k) => (
                <button key={k} aria-current={k === tab} onClick={() => go(page, k)}>
                  {k}
                </button>
              ))}
            </nav>
          )}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {page === '管理概览' && (
            <>
              <section className="card">
                <h2>业务运行</h2>
                {summary === null ? (
                  <p role="status">业务摘要暂时不可用，请刷新。</p>
                ) : (
                  <div className="metrics">
                    <button className="metric" onClick={() => go('工作记录', '全部工作')}>
                      经营订单<b>{summary?.orders ?? '—'}</b>
                    </button>
                    <button
                      className="metric"
                      onClick={() => {
                        go('工作记录', '全部工作');
                        setInitialStatus('pending_approval');
                      }}
                    >
                      待审批<b>{summary?.approvals ?? '—'}</b>
                    </button>
                    <div className="metric">
                      库存预警<b>{summary?.warnings ?? '—'}</b>
                      <small>低于安全库存的档案</small>
                    </div>
                    <button className="metric" onClick={() => go('工作记录', '异常记录')}>
                      待处理异常<b>{workCount?.exceptions ?? '—'}</b>
                    </button>
                  </div>
                )}
                {!members.some(
                  (m) =>
                    m.role === 'boss' && m.activated && m.status === 'active' && m.seat_assigned,
                ) && (
                  <p>
                    尚无在职企业负责人。请在组织与成员中指定负责人并检查审批所需的应用和数据权限。
                  </p>
                )}
              </section>
              {fees}
              {queue([...accessRequests, ...budgetRequests], '待处理')}
              {c.low_balance_warn_line !== null &&
                BigInt(c.available) <= BigInt(c.low_balance_warn_line) && (
                  <div className="card spread">
                    积分余额预警
                    <button onClick={() => go('订阅与费用', '充值与账单')}>联系运营充值</button>
                  </div>
                )}
            </>
          )}
          {tab === '席位管理' && (
            <section className="card">
              <div className="spread">
                <h2>软件席位</h2>
                <button onClick={() => go('组织与成员')}>分配与回收席位</button>
              </div>
              <div className="fields">
                <span>
                  授权有效期{' '}
                  {c.license_expires_at
                    ? new Date(Date.parse(c.license_expires_at) - 1).toLocaleDateString()
                    : '长期'}
                </span>
                <span>
                  已分配 {seats} / {c.seats_limit}
                </span>
                <span>可分配 {c.seats_limit - seats}</span>
                <span>已停用账号 {members.filter((m) => m.status === 'disabled').length}</span>
              </div>
              <p>重新分配席位不重复赠分。增购席位请联系运营。</p>
            </section>
          )}
          {tab === '角色与数据' && (
            <section className="card">
              <h2>岗位权限汇总</h2>
              <p>按成员配置汇总。同一岗位有不同权限时分行显示，生效还需账号激活并分配席位。</p>
              <table aria-label="岗位权限汇总">
                <thead>
                  <tr>
                    {['岗位', '应用范围', '数据范围', '审批范围', '成员数'].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {roleSummary(members).map(({ cells, count }) => (
                    <tr key={JSON.stringify(cells)}>
                      {cells.map((value, i) => (
                        <td key={i}>{value}</td>
                      ))}
                      <td>{count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {['成员管理', '角色与数据'].includes(tab) && (
            <>
              <section className="card">
                <div className="spread">
                  <h2>
                    {tab === '成员管理' ? '全部成员' : '岗位与数据范围'} · {members.length}
                  </h2>
                  <button
                    className="primary"
                    onClick={() => {
                      transfer(undefined);
                      setMember(null);
                    }}
                  >
                    ＋ 邀请成员
                  </button>
                </div>
                <div className="row">
                  <input
                    type="search"
                    placeholder="搜索姓名、部门或角色"
                    value={keyword}
                    onChange={(e) => search(e.target.value)}
                  />
                  <select value={unit} onChange={(e) => filterDept(e.target.value)}>
                    <option value="">全部部门</option>
                    {deptOpts}
                  </select>
                </div>
                <table>
                  <thead>
                    <tr>
                      {[
                        '成员',
                        '部门',
                        '角色 / 岗位',
                        '席位',
                        '本月积分 / 限额',
                        '状态',
                        '操作',
                      ].map((v) => (
                        <th key={v}>{v}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {members
                      .filter(
                        (m) =>
                          (!unit || m.department_id === unit) &&
                          [
                            m.member_name,
                            m.email,
                            m.department,
                            positions[m.position_code],
                            roles[m.role],
                          ]
                            .join(' ')
                            .toLowerCase()
                            .includes(keyword.trim().toLowerCase()),
                      )
                      .map((m) => (
                        <tr key={m.userId}>
                          <td>
                            {m.member_name && (
                              <strong>
                                {m.member_name}
                                <br />
                              </strong>
                            )}
                            {m.email}
                          </td>
                          <td>{m.department ?? '未分配'}</td>
                          <td>
                            <strong>{roles[m.role]}</strong>
                            <small className="member-role">
                              {positions[m.position_code]} · {scopes[m.data_scope]}
                            </small>
                          </td>
                          <td>{m.seat_assigned ? '已分配' : '未分配'}</td>
                          <td>
                            {m.month_used} / {m.monthly_credit_cap ?? '—'}
                          </td>
                          <td>
                            <span
                              className="work-state"
                              data-active={m.status !== 'disabled' && m.activated}
                            >
                              {m.status === 'disabled'
                                ? '已停用'
                                : m.activated
                                  ? '已激活'
                                  : '待接受'}
                            </span>
                          </td>
                          <td>
                            {m === user ? (
                              '本人'
                            ) : (
                              <>
                                <button
                                  onClick={() => {
                                    transfer(undefined);
                                    setMember(m);
                                  }}
                                >
                                  编辑
                                </button>
                                {tab === '成员管理' &&
                                  m.status === 'active' &&
                                  m.seat_assigned &&
                                  m.activated && (
                                    <button
                                      onClick={() => {
                                        setMember(undefined);
                                        transfer(m);
                                      }}
                                    >
                                      离职交接
                                    </button>
                                  )}
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </section>
              {leaver && (
                <form
                  className="card"
                  onSubmit={form((v) => {
                    if (window.confirm('确认停用该账号、收回席位和设备，并转交未完成单据？'))
                      void save('members/' + leaver.userId + '/handover', v);
                  })}
                >
                  <h2>离职交接 · {leaver.email}</h2>
                  <p>回收 1 席，转移未归档台账事项和部门负责权。历史成果保留原作者。</p>
                  <div className="fields">
                    <label>
                      交接原因
                      <input name="reason" defaultValue="员工离职" required />
                    </label>
                    <label>
                      交接给
                      <select name="next" required>
                        <option value="">选择接收人</option>
                        {members
                          .filter(
                            (r) =>
                              r !== leaver &&
                              r.activated &&
                              r.seat_assigned &&
                              r.status === 'active',
                          )
                          .map((r) => (
                            <option key={r.userId} value={r.userId}>
                              {r.email}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                  <button className="primary" disabled={busy}>
                    确认交接
                  </button>
                  <button type="button" onClick={() => transfer(undefined)}>
                    取消
                  </button>
                </form>
              )}
              {member !== undefined && (
                <form
                  key={member?.userId ?? 'new'}
                  className="card"
                  onSubmit={form(
                    (v) =>
                      void save(
                        member ? 'members/' + member.userId : 'members',
                        {
                          ...v,
                          seat: !!v.seat,
                          monthlyCap: num(v.monthlyCap),
                          departmentId: v.departmentId || null,
                        },
                        member ? 'PUT' : 'POST',
                      ),
                  )}
                >
                  <label>
                    姓名
                    <input
                      name="memberName"
                      maxLength={60}
                      defaultValue={member?.member_name ?? ''}
                      placeholder="未填写时使用邮箱前缀"
                    />
                  </label>
                  <h2>{member?.email ?? '邀请成员'}</h2>
                  <div className="fields">
                    {!member && (
                      <label>
                        邮箱
                        <input type="email" name="email" required />
                      </label>
                    )}
                    <label>
                      部门
                      <select name="departmentId" defaultValue={member?.department_id ?? ''}>
                        <option value="">未分配</option>
                        {deptOpts}
                      </select>
                    </label>
                    <label>
                      岗位
                      <select name="position" defaultValue={member?.position_code}>
                        {options(positions)}
                      </select>
                    </label>
                    <label>
                      角色
                      <select name="role" defaultValue={member?.role}>
                        {options(roles)}
                      </select>
                    </label>
                    <label>
                      数据范围
                      <select name="dataScope" defaultValue={member?.data_scope}>
                        {options(scopes)}
                      </select>
                    </label>
                    <label>
                      个人月上限
                      <input
                        type="number"
                        name="monthlyCap"
                        min="0"
                        placeholder="不限制"
                        defaultValue={member?.monthly_credit_cap ?? ''}
                      />
                    </label>
                    <label>
                      状态
                      <select name="status" defaultValue={member?.status}>
                        <option value="active">启用</option>
                        {member && <option value="disabled">停用</option>}
                      </select>
                    </label>
                    <label>
                      <input
                        name="seat"
                        type="checkbox"
                        defaultChecked={member?.seat_assigned ?? true}
                      />
                      分配席位
                    </label>
                  </div>
                  <p>
                    业务审批需要企业负责人角色和应用操作权。财务需要成本可见和全部数据范围，仓管请按实际交接范围授权。
                  </p>
                  <div className="row">
                    <button className="primary" disabled={busy}>
                      {member ? '保存成员' : '发送邀请'}
                    </button>
                    <button type="button" onClick={() => setMember(undefined)}>
                      取消
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
          {tab === '组织架构' && (
            <>
              <section className="card">
                <div className="spread">
                  <h2>部门树</h2>
                  <button onClick={() => setDept(null)}>＋ 新建部门</button>
                </div>
                {tree().map((d) => (
                  <div className="spread" key={d.id}>
                    <span>
                      {d.name} · {members.filter((m) => m.department_id === d.id).length} 人 ·{' '}
                      {find(d.lead_user_id ?? '')?.email ?? '未设负责人'}
                    </span>
                    <div className="row">
                      <button
                        onClick={() => {
                          go('组织与成员', '成员管理');
                          filterDept(d.id);
                        }}
                      >
                        查看成员
                      </button>
                      <button onClick={() => setDept(departments.find((r) => r.id === d.id))}>
                        编辑
                      </button>
                      <button
                        onClick={() => {
                          if (confirm('确定删除该部门？'))
                            void save('departments/' + d.id, undefined, 'DELETE');
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ))}
              </section>
              {dept !== undefined && (
                <form
                  className="card"
                  key={dept?.id ?? 'new'}
                  onSubmit={form(
                    (v) =>
                      void save(
                        dept ? 'departments/' + dept.id : 'departments',
                        { ...v, parentId: v.parentId || null, leadUserId: v.leadUserId || null },
                        dept ? 'PUT' : 'POST',
                      ),
                  )}
                >
                  <div className="fields">
                    <label>
                      名称
                      <input name="name" required defaultValue={dept?.name} />
                    </label>
                    <label>
                      上级部门
                      <select name="parentId" defaultValue={dept?.parent_id ?? ''}>
                        <option value="">公司直属</option>
                        {deptOpts}
                      </select>
                    </label>
                    <label>
                      类型
                      <select name="type" defaultValue={dept?.dept_type}>
                        <option value="dept">部门</option>
                        <option value="workshop">车间</option>
                      </select>
                    </label>
                    <label>
                      负责人
                      <select name="leadUserId" defaultValue={dept?.lead_user_id ?? ''}>
                        <option value="">未设置</option>
                        {people}
                      </select>
                    </label>
                  </div>
                  <button disabled={busy}>保存部门</button>
                </form>
              )}
            </>
          )}
          {tab === '应用授权' && (
            <>
              <form
                className="card"
                onChange={() => setPreview(undefined)}
                onSubmit={form(
                  (v) =>
                    void run(async () => {
                      const [appId, ...additional] = info.entitledApps.filter(
                        (k) => v['include.' + k],
                      );
                      if (!appId) throw new Error('请至少勾选一个要调整的应用');
                      const body = {
                        scope: v.scope,
                        target: v.target,
                        level: v.level,
                        appId,
                        additional,
                        ...(scope === 'user' ? { canViewCost: !!v.canViewCost } : {}),
                      };
                      setPreview({ ...(await request<Preview>('grants/preview', body)), body });
                    }),
                )}
              >
                <h2>应用授权</h2>
                <div className="fields">
                  <label>
                    授权方式
                    <select
                      name="scope"
                      value={scope}
                      onChange={(e) => {
                        setScope(e.target.value);
                        setTarget('');
                      }}
                    >
                      <option value="position">岗位模板</option>
                      <option value="department">部门批量</option>
                      <option value="user">个人例外</option>
                    </select>
                  </label>
                  <label>
                    授权对象
                    <select
                      name="target"
                      required
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                    >
                      <option value="">请选择</option>
                      {scope === 'position'
                        ? options(positions)
                        : scope === 'department'
                          ? deptOpts
                          : people}
                    </select>
                  </label>

                  <label>
                    级别
                    <select name="level">
                      <option value="view">查看</option>
                      <option value="operate">操作</option>
                      <option value="deny">无权限</option>
                      {scope !== 'position' && <option value="inherit">恢复继承</option>}
                    </select>
                  </label>
                  <fieldset className="grant-apps" key={scope + ':' + target}>
                    <legend>选择应用（仅调整勾选项）</legend>
                    {info.entitledApps.map((k) => (
                      <label key={k}>
                        <input type="checkbox" name={'include.' + k} />
                        {applications[k]}
                      </label>
                    ))}
                  </fieldset>
                  {scope === 'user' && (
                    <label>
                      <input
                        key={target}
                        type="checkbox"
                        name="canViewCost"
                        defaultChecked={find(target)?.can_view_cost}
                      />
                      可看成本
                    </label>
                  )}
                </div>
                <button disabled={busy || !info.entitledApps.length}>
                  {info.entitledApps.length ? '预览变更' : '请联系运营开通权益'}
                </button>
              </form>
              {preview && (
                <section className="card">
                  <GrantPreviewDiffTable changes={preview.changes} />
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void save('grants', { ...preview.body, revision: preview.revision })
                    }
                  >
                    确认授权
                  </button>
                </section>
              )}
              {queue(accessRequests, '应用使用申请')}
              <section className="card">
                <h2>当前生效权限</h2>
                <table>
                  <thead>
                    <tr>
                      <th>成员</th>
                      {Object.values(applications).map((a) => (
                        <th key={a}>{a}</th>
                      ))}
                      <th>成本</th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => (
                      <tr key={m.userId}>
                        <td>{m.email}</td>
                        {Object.keys(applications).map((id) => {
                          const entry = m.apps.find((a) => a.appId === id);
                          return <td key={id}>{levels[entry?.level ?? 'none']}</td>;
                        })}
                        <td>{m.can_view_cost ? '可见' : '隐藏'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </>
          )}
          {page === '订阅与费用' && fees}
          {tab === '订阅权益' && (
            <section className="card">
              <div className="spread">
                <h2>{c.name} · 商业订阅权益</h2>
                <span className="tag">
                  {c.license_expires_at
                    ? new Date(Date.parse(c.license_expires_at) - 1).toLocaleDateString() + ' 到期'
                    : '长期有效'}
                </span>
              </div>
              <p>
                {info.entitledApps.length ? '进销存与财务套件' : '尚未开通套件'} · 已分配席位{' '}
                {seats} / {c.seats_limit} 席
              </p>
              <table>
                <thead>
                  <tr>
                    <th>功能应用</th>
                    <th>应用标识</th>
                    <th>开通状态</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(applications).map(([id, label]) => {
                    const entitled = info.entitledApps.includes(id);
                    return (
                      <tr key={id}>
                        <td>{label}</td>
                        <td>{id}</td>
                        <td>{entitled ? '已开通' : '未开通（联系运营增购）'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
          {tab === '积分账户' && (
            <section className="card">
              <div className="spread">
                <h2>积分账户</h2>
                <span className="tag">1 元 = 100 积分 · 联系运营充值</span>
              </div>
              <table>
                <tbody>
                  <tr>
                    <th>可用积分</th>
                    <td>{Number(c.available).toLocaleString()}</td>
                    <th>当前预占</th>
                    <td>{Number(c.reserved).toLocaleString()}</td>
                  </tr>
                  <tr>
                    <th>本月消耗</th>
                    <td>{Number(c.month_used).toLocaleString()}</td>
                    <th>公司月度预算</th>
                    <td>
                      {c.monthly_credit_budget !== null
                        ? Number(c.monthly_credit_budget).toLocaleString()
                        : '未设置（仅按余额拦截）'}
                    </td>
                  </tr>
                  <tr>
                    <th>单任务上限</th>
                    <td>
                      {c.single_task_credit_cap !== null
                        ? Number(c.single_task_credit_cap).toLocaleString()
                        : '未设置'}
                    </td>
                    <th>低余额预警线</th>
                    <td>
                      {c.low_balance_warn_line !== null
                        ? Number(c.low_balance_warn_line).toLocaleString() +
                          (Number(c.available) <= Number(c.low_balance_warn_line)
                            ? '（已触发预警）'
                            : '（正常）')
                        : '未设置'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </section>
          )}
          {tab === '额度控制' && (
            <>
              <form
                className="card"
                onSubmit={form(
                  (v) =>
                    void save(
                      'budget',
                      { monthly: num(v.monthly), task: num(v.task), warning: num(v.warning) },
                      'PUT',
                    ),
                )}
              >
                <div className="fields">
                  {[
                    ['monthly', '公司月度预算', c.monthly_credit_budget],
                    ['task', '单任务积分上限', c.single_task_credit_cap],
                    ['warning', '余额预警线', c.low_balance_warn_line],
                  ].map(([k, label, val]) => (
                    <label key={k}>
                      {label}
                      <input
                        type="number"
                        min="0"
                        name={k!}
                        defaultValue={val ?? ''}
                        placeholder="未设置"
                      />
                    </label>
                  ))}
                </div>
                <button disabled={busy}>保存额度</button>
              </form>
              {queue(budgetRequests, '追加额度申请')}
            </>
          )}
          {(page === '工作记录' || ['', '消费明细', '用量分析', '充值与账单'].includes(tab)) && (
            <Activity key={tab + revision} {...{ tab, members, countWork, go, initialStatus }} />
          )}
          {[
            '成员管理',
            'AI 执行授权',
            '外部授权',
            '模型与连接',
            '数据策略',
            '登录与设备',
            '操作日志',
            '备份与恢复',
          ].includes(tab) && <GovernancePanel {...{ tab, members, save }} />}
          {tab === '模型与连接' && (
            <section className="card">
              <h2>云端模型</h2>
              {info.models.map((m) => (
                <div className="spread" key={m.id}>
                  {m.display_name}
                  {m.id === c.default_model && <span className="tag">默认</span>}
                </div>
              ))}
            </section>
          )}
          {config && info.entitledApps.includes('psi.finance') && <Costing />}
          {config && (
            <form
              className="card"
              onSubmit={form(
                (v) =>
                  void save(
                    'settings',
                    {
                      name: v.name,
                      defaultModel: v.model || null,
                      allowCost: !!v.cost,
                      redlines: Object.fromEntries(
                        ['margin', 'increase', 'loss'].map((k) => [k, num(v[k])]),
                      ),
                    },
                    'PUT',
                  ),
              )}
            >
              <div className="fields">
                <>
                  <label>
                    企业名称
                    <input name="name" required defaultValue={c.name} />
                  </label>
                  <label>
                    默认模型
                    <select name="model" defaultValue={c.default_model ?? ''}>
                      <option value="">平台目录</option>
                      {info.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.display_name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input type="checkbox" name="cost" defaultChecked={c.allow_cost_to_model} />
                    允许成本数据进入模型
                    <small>
                      启用后，成本与毛利可能发送至所选模型的服务商。
                      {info.models.map((m) => (
                        <span key={m.id}>
                          <br />
                          {m.display_name} · {m.provider}（{m.recipient}）
                        </span>
                      ))}
                      {!info.models.length && '尚未配置文本模型'}
                    </small>
                  </label>
                </>
                <h2>业务红线</h2>
                {Object.entries({
                  margin: '差额率审批线',
                  increase: '采购涨幅预警线',
                  ...(c.industry_code === 'industry.eyewear-mfg' ? { loss: '损耗率' } : {}),
                }).map(([k, v]) => (
                  <label key={k}>
                    {v}（%）
                    <input
                      name={k}
                      type="number"
                      step="any"
                      min="0"
                      max="100"
                      defaultValue={c.redlines[k] ?? ''}
                    />
                  </label>
                ))}
              </div>
              <button disabled={busy}>保存设置</button>
              <small>当前策略版本 {c.authz_version} · 按成员签发</small>
            </form>
          )}
          {tab === '操作日志' && (
            <details className="card">
              <summary>对话审计</summary>
              <p>仅供独立授权的调阅人员使用。调阅和提炼将记录事由。</p>
              <ConversationContext.Provider value={investigation}>
                <AdminConversations
                  members={members.map((m) => ({
                    id: m.userId,
                    email: m.email,
                    role: m.role === 'admin' || m.role === 'boss' ? 'admin' : 'member',
                    quotaClass: '',
                  }))}
                  models={info.models.map((m) => ({
                    id: m.id,
                    displayName: m.display_name,
                    kind: 'text',
                    provider: '',
                    adapter: '',
                    upstreamModel: m.id,
                    credentialSource: 'hosted',
                  }))}
                />
              </ConversationContext.Provider>
            </details>
          )}
          {tab === '数据策略' && (
            <AdminDataProtection onGo={() => go('系统与安全')} onToast={setNotice} />
          )}
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Console />);
