import { useState, useEffect, type FormEvent, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { TOKENS_CSS } from '@evowork/tokens';
import {
  BrandMark,
  ConfirmDialog,
  GrantPreviewDiffTable,
  SlideDrawer,
  StatusBadge,
} from '@evowork/industrial-ui';
import { Icon, type IconName } from '../../web/src/components.js';
import '../../web/src/app.css';
import './records.css';
import '@evowork/industrial-ui/style.css';
import '@evowork/industrial-ui/company.css';
import { api, callback, hasSavedSession, logout, request, restoreSession, signin } from './api.js';
import { AdminConversations } from '../../web/src/screens/admin-conversations.js';
import {
  ConversationContext,
  type ConversationSource,
} from '../../web/src/screens/conversation-source.js';
import { Costing } from './costing.js';
import { AdminDataProtection } from './screens/admin-data-protection.js';
import { Activity } from './activity.js';
import {
  Recheck,
  Invitation,
  InvitationFields,
  previewRows,
  sendRows,
  type Invite,
} from './invitations.js';
import { GovernancePanel } from './governance.js';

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

const groups: Record<string, string[]> = {
  管理概览: [],
  组织与成员: ['成员管理', '组织架构', '席位管理'],
  权限管理: ['应用授权', '岗位权限汇总', 'AI 执行授权', '外部授权'],
  订阅与费用: ['订阅与积分', '用量分析', '消费明细', '额度控制', '充值与账单'],
  工作记录: [],
  系统与安全: ['企业设置', '模型与连接', '数据策略', '登录与设备', '操作日志', '备份与恢复'],
};
const groupIcons: Record<string, IconName> = {
  管理概览: 'overview',
  组织与成员: 'members',
  权限管理: 'shield',
  订阅与费用: 'usage',
  工作记录: 'audit',
  系统与安全: 'policy',
};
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
  invitation?: Invite;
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
  const map = new Map<string, { cells: string[]; count: number }>();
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
    map.set(key, { cells, count: (map.get(key)?.count ?? 0) + 1 });
  }
  return [...map.values()];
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
  canSmsRecheck?: boolean;
  smsInvites?: boolean;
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

function parseHashRoute(): { page: string; tab: string } {
  const raw = location.hash.replace(/^#\/?/, '');
  if (!raw) return { page: '管理概览', tab: '' };
  const [p, t] = raw.split('/').map((s) => decodeURIComponent(s));
  if (p && p in groups) {
    const allowed = groups[p]!;
    return { page: p, tab: t && allowed.includes(t) ? t : (allowed[0] ?? '') };
  }
  return { page: '管理概览', tab: '' };
}

function Console() {
  const initialRoute = parseHashRoute();
  const [info, setInfo] = useState<Summary>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const [page, setPage] = useState(initialRoute.page),
    [tab, setTab] = useState(initialRoute.tab),
    [scope, setScope] = useState('position'),
    [target, setTarget] = useState(''),
    [preview, setPreview] = useState<Preview>();
  const [initialStatus, setInitialStatus] = useState('');
  const [initialWorkSource, setInitialWorkSource] = useState<
    'all' | '员工交办' | '协作任务' | '自动执行' | '异常记录' | undefined
  >();
  const [summary, setSummary] = useState<{
    orders: number;
    approvals: number;
    warnings: number;
    exceptions: number;
  } | null>();
  const [workCount, countWork] = useState<{ total: number; exceptions: number; active: number }>(),
    [keyword, search] = useState(''),
    [unit, filterDept] = useState(''),
    [memberPage, setMemberPage] = useState(1);
  const [leaver, transfer] = useState<Member>();
  const [handoverNext, setHandoverNext] = useState('');
  const [handoverReason, setHandoverReason] = useState('员工离职');
  const [handoverCred, setHandoverCred] = useState<{ password?: string; proof?: string }>({});
  const [revokingInvite, setRevokingInvite] = useState<{ member: Member; path: string } | null>(
    null,
  );
  const [channel, pickChannel] = useState('sms'),
    [batch, setBatch] = useState(''),
    [results, setResults] = useState<string[]>([]),
    [requestKey, setRequestKey] = useState(''),
    [batchFieldsStamp, setBatchFieldsStamp] = useState('');
  const [member, setMember] = useState<Member | null>(),
    [dept, setDept] = useState<Department | null>(),
    [deletingDept, setDeletingDept] = useState<Department | null>(null),
    [convoAuditOpen, setConvoAuditOpen] = useState(false);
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

  useEffect(() => {
    const onHash = () => {
      const next = parseHashRoute();
      setPage(next.page);
      setTab(next.tab);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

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

  function go(
    group: string,
    child = groups[group]?.[0] ?? '',
    opts?: {
      preserveFilters?: boolean;
      workSource?: typeof initialWorkSource;
      workStatus?: string;
    },
  ) {
    setInitialStatus(opts?.workStatus ?? '');
    setInitialWorkSource(opts?.workSource);
    if (!opts?.preserveFilters) {
      search('');
      filterDept('');
      setMemberPage(1);
    }
    transfer(undefined);
    setPage(group);
    setTab(child);
    setMember(undefined);
    setDept(undefined);
    setDeletingDept(null);
    setRevokingInvite(null);
    setHandoverCred({});
    setPreview(undefined);
    setError('');
    setNotice('');
    const hash = child
      ? `#/${encodeURIComponent(group)}/${encodeURIComponent(child)}`
      : `#/${encodeURIComponent(group)}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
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
      // Preserve member search & department filters after saving member/dept edits!
      go(page, tab, { preserveFilters: true });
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
          <BrandMark label="EvoWork" />
          <h1>管理控制台</h1>
          <p className="c-muted">使用企业负责人或管理员账号登录</p>
          {error && (
            <div className="c-banner c-banner-danger" role="alert">
              {error}
            </div>
          )}
          <button className="c-btn c-btn-primary" disabled={busy} aria-busy={busy || undefined}>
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
  const deptOpts = (excludeId?: string) =>
    tree()
      .filter((d) => d.id !== excludeId)
      .map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}
        </option>
      ));
  const people = members.map((m) => (
    <option value={m.userId} key={m.userId}>
      {m.member_name ? `${m.member_name}（${m.email}）` : m.email}
    </option>
  ));

  const lowBalance =
    c.low_balance_warn_line !== null && BigInt(c.available) <= BigInt(c.low_balance_warn_line);
  const hasActiveBoss = members.some(
    (m) => m.role === 'boss' && m.activated && m.status === 'active' && m.seat_assigned,
  );
  const pendingReqs = [...accessRequests, ...budgetRequests];

  const queue = (list: Review[], title: string) => (
    <section className="card">
      <div className="c-card-hd">
        <div className="c-row">
          <h2>{title}</h2>
          <StatusBadge tone="brand">{list.length}</StatusBadge>
        </div>
        {page === '管理概览' && (
          <button
            type="button"
            className="c-btn c-btn-ghost c-btn-sm"
            onClick={() => go('权限管理', '应用授权')}
          >
            权限与额度记录 ›
          </button>
        )}
      </div>
      {!list.length ? (
        <div className="c-empty">暂无待处理申请</div>
      ) : (
        <div className="c-table-wrap">
          <table className="c-table">
            <thead>
              <tr>
                <th>申请类型</th>
                <th>申请内容</th>
                <th>申请人</th>
                <th className="c-ta-c">操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const path = (r.app_id ? 'access-requests/' : 'budget/requests/') + r.id;
                const applicant = find(r.user_id ?? r.requested_by);
                return (
                  <tr key={r.id}>
                    <td>
                      <StatusBadge tone={r.app_id ? 'info' : 'warning'}>
                        {r.app_id ? '应用申请' : '额度申请'}
                      </StatusBadge>
                    </td>
                    <td>
                      <strong>
                        {r.app_id
                          ? applications[r.app_id] + ' · 申请' + levels[r.requested_level!]
                          : (r.pause_reason === 'task_cap' ? '单任务' : '个人月额度') +
                            ' · 追加 ' +
                            r.requested_credits +
                            ' 积分'}
                      </strong>
                    </td>
                    <td>
                      {applicant
                        ? applicant.member_name
                          ? `${applicant.member_name}（${applicant.email}）`
                          : applicant.email
                        : '—'}
                    </td>
                    <td className="c-ta-c">
                      <div className="c-row" style={{ justifyContent: 'center' }}>
                        <button
                          type="button"
                          className="c-btn c-btn-sm"
                          disabled={busy}
                          onClick={() => void save(path + '/reject', {})}
                        >
                          驳回
                        </button>
                        <button
                          type="button"
                          className="c-btn c-btn-primary c-btn-sm"
                          disabled={busy}
                          onClick={() => void save(path + '/approve', {})}
                        >
                          批准
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  // Member table filtering + pagination
  const filteredMembers = members.filter(
    (m) =>
      (!unit || m.department_id === unit) &&
      [m.member_name, m.email, m.department, positions[m.position_code], roles[m.role]]
        .join(' ')
        .toLowerCase()
        .includes(keyword.trim().toLowerCase()),
  );
  const pageSize = 20;
  const totalMemberPages = Math.max(1, Math.ceil(filteredMembers.length / pageSize));
  const curMemberPage = Math.min(memberPage, totalMemberPages);
  const memberSlice = filteredMembers.slice(
    (curMemberPage - 1) * pageSize,
    curMemberPage * pageSize,
  );

  const monthBudgetNum = c.monthly_credit_budget ? Number(c.monthly_credit_budget) : 0;
  const monthUsedNum = Number(c.month_used);
  const budgetPct =
    monthBudgetNum > 0 ? Math.min(100, Math.round((monthUsedNum / monthBudgetNum) * 100)) : 0;

  return (
    <div className="company">
      <aside>
        <BrandMark label="EvoWork" />
        <div className="aside-org">
          <div className="aside-org-name" title={c.name}>
            {c.name}
          </div>
          <div className="aside-org-sub">管理控制台</div>
        </div>
        {Object.keys(groups).map((g) => (
          <button key={g} aria-current={page === g} onClick={() => go(g)}>
            <Icon name={groupIcons[g]!} />
            <span>{g}</span>
          </button>
        ))}
        <footer>
          <strong>{user.member_name || user.email}</strong>
          <span>{roles[user.role]}</span>
        </footer>
      </aside>

      <main>
        <header>
          <div className="c-row">
            <strong>{page}</strong>
            <StatusBadge tone="brand">{c.name}</StatusBadge>
          </div>
          <div className="c-row">
            <button
              type="button"
              className="c-btn c-btn-sm"
              onClick={() => void run(load)}
              disabled={busy}
              aria-busy={busy || undefined}
            >
              刷新
            </button>
            <button
              type="button"
              className="c-btn c-btn-sm"
              onClick={() => location.assign('evowork://home')}
            >
              返回工作空间
            </button>
            <button
              type="button"
              className="c-btn c-btn-ghost c-btn-sm"
              onClick={() => void logout()}
            >
              退出登录
            </button>
          </div>
        </header>

        {!!groups[page]?.length && (
          <nav className="tabs-bar" aria-label="二级导航">
            {groups[page]?.map((k) => (
              <button
                key={k}
                type="button"
                className="tab-btn"
                aria-current={k === tab}
                onClick={() => go(page, k)}
              >
                {k}
              </button>
            ))}
          </nav>
        )}

        <div className="content" key={page + ':' + tab + ':' + c.authz_version + '-' + revision}>
          {error && (
            <div className="c-banner c-banner-danger" role="alert">
              {error}
            </div>
          )}
          {notice && (
            <div className="c-banner c-banner-success" role="status">
              {notice}
            </div>
          )}

          {/* ─────────── 管理概览 ─────────── */}
          {page === '管理概览' && (
            <>
              {(lowBalance || !hasActiveBoss) && (
                <div className="c-banner c-banner-warning">
                  <div>
                    {lowBalance && (
                      <span>
                        <strong>积分余额预警</strong>：当前可用积分{' '}
                        {Number(c.available).toLocaleString()}，已触发预警线{' '}
                        {Number(c.low_balance_warn_line).toLocaleString()}。
                      </span>
                    )}
                    {!hasActiveBoss && (
                      <span>
                        {lowBalance ? ' ' : ''}
                        <strong>尚无在职企业负责人</strong>
                        ：请在组织与成员中指定负责人并核对审批权限。
                      </span>
                    )}
                  </div>
                  <div className="c-row">
                    {lowBalance && (
                      <button
                        type="button"
                        className="c-btn c-btn-sm"
                        onClick={() => go('订阅与费用', '充值与账单')}
                      >
                        充值与账单
                      </button>
                    )}
                    {!hasActiveBoss && (
                      <button
                        type="button"
                        className="c-btn c-btn-sm"
                        onClick={() => go('组织与成员', '成员管理')}
                      >
                        设置负责人
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="c-kpi-grid">
                <button
                  type="button"
                  className="c-kpi"
                  onClick={() => go('组织与成员', '席位管理')}
                >
                  <div className="c-kpi-label">
                    <span>已分配席位</span>
                    <StatusBadge tone="success">正常</StatusBadge>
                  </div>
                  <div className="c-kpi-val">
                    {seats} / {c.seats_limit}
                  </div>
                  <div className="c-kpi-sub">本月活跃 {workCount?.active ?? '—'} 人</div>
                </button>

                <button
                  type="button"
                  className={lowBalance ? 'c-kpi warn' : 'c-kpi'}
                  onClick={() => go('订阅与费用', '订阅与积分')}
                >
                  <div className="c-kpi-label">
                    <span>可用积分</span>
                    {lowBalance && <StatusBadge tone="warning">低于预警线</StatusBadge>}
                  </div>
                  <div className="c-kpi-val">{Number(c.available).toLocaleString()}</div>
                  <div className="c-kpi-sub">
                    预占 {Number(c.reserved).toLocaleString()} · 本月消耗{' '}
                    {Number(c.month_used).toLocaleString()}
                  </div>
                </button>

                <button
                  type="button"
                  className="c-kpi"
                  onClick={() =>
                    go('工作记录', '', {
                      workSource: 'all',
                      workStatus: summary?.approvals ? 'pending_approval' : '',
                    })
                  }
                >
                  <div className="c-kpi-label">
                    <span>经营订单 / 待审批</span>
                  </div>
                  <div className="c-kpi-val">
                    {summary === null
                      ? '—'
                      : `${summary?.orders ?? '—'} / ${summary?.approvals ?? '—'}`}
                  </div>
                  <div className="c-kpi-sub">待处理异常 {workCount?.exceptions ?? '—'} 项</div>
                </button>

                <div className="c-kpi">
                  <div className="c-kpi-label">
                    <span>库存预警</span>
                    {summary && summary.warnings > 0 && (
                      <StatusBadge tone="danger">{summary.warnings} 项</StatusBadge>
                    )}
                  </div>
                  <div className="c-kpi-val">
                    {summary === null ? '—' : (summary?.warnings ?? '—')}
                  </div>
                  <div className="c-kpi-sub">低于安全库存的物料档案</div>
                </div>
              </div>

              {queue(pendingReqs, '待处理申请')}
            </>
          )}

          {/* ─────────── 组织与成员：席位管理 ─────────── */}
          {tab === '席位管理' && (
            <section className="card">
              <div className="c-card-hd">
                <h2>软件席位</h2>
                <button
                  type="button"
                  className="c-btn c-btn-sm"
                  onClick={() => go('组织与成员', '成员管理')}
                >
                  分配与回收席位
                </button>
              </div>
              <div className="c-kpi-grid">
                <div className="c-kpi">
                  <div className="c-kpi-label">授权有效期</div>
                  <div className="c-kpi-val">
                    {c.license_expires_at
                      ? new Date(Date.parse(c.license_expires_at) - 1).toLocaleDateString('zh-CN')
                      : '长期'}
                  </div>
                  <div className="c-kpi-sub">到期前请联系运营续费</div>
                </div>
                <div className="c-kpi">
                  <div className="c-kpi-label">已分配席位</div>
                  <div className="c-kpi-val">
                    {seats} / {c.seats_limit}
                  </div>
                  <div className="c-kpi-sub">重新分配席位不重复赠分</div>
                </div>
                <div className="c-kpi">
                  <div className="c-kpi-label">可分配席位</div>
                  <div className="c-kpi-val">{Math.max(0, c.seats_limit - seats)}</div>
                  <div className="c-kpi-sub">增购席位请联系运营</div>
                </div>
                <div className="c-kpi">
                  <div className="c-kpi-label">已停用账号</div>
                  <div className="c-kpi-val">
                    {members.filter((m) => m.status === 'disabled').length}
                  </div>
                  <div className="c-kpi-sub">停用后自动释放席位</div>
                </div>
              </div>
            </section>
          )}

          {/* ─────────── 组织与成员：成员管理 ─────────── */}
          {tab === '成员管理' && (
            <section className="card">
              <div className="c-card-hd">
                <h2>全部成员 · {filteredMembers.length}</h2>
                <button
                  type="button"
                  className="c-btn c-btn-primary c-btn-sm"
                  onClick={() => {
                    transfer(undefined);
                    setError('');
                    pickChannel(info.smsInvites ? 'sms' : 'email');
                    setBatch('');
                    setResults([]);
                    setRequestKey(crypto.randomUUID());
                    setBatchFieldsStamp('');
                    setMember(null);
                  }}
                >
                  ＋ 邀请成员
                </button>
              </div>
              <div className="c-row">
                <input
                  className="c-input c-input-sm c-input-inline"
                  type="search"
                  placeholder="搜索姓名、邮箱、部门或角色"
                  value={keyword}
                  onChange={(e) => {
                    search(e.target.value);
                    setMemberPage(1);
                  }}
                />
                <select
                  className="c-select c-input-sm c-input-inline"
                  value={unit}
                  onChange={(e) => {
                    filterDept(e.target.value);
                    setMemberPage(1);
                  }}
                >
                  <option value="">全部部门</option>
                  {deptOpts()}
                </select>
              </div>
              {!memberSlice.length ? (
                <div className="c-empty">暂无符合条件的成员</div>
              ) : (
                <>
                  <div className="c-table-wrap">
                    <table className="c-table">
                      <thead>
                        <tr>
                          <th>成员</th>
                          <th>部门</th>
                          <th>角色 / 岗位 / 数据范围</th>
                          <th>席位</th>
                          <th className="c-ta-r">本月积分 / 限额</th>
                          <th className="c-ta-c">状态</th>
                          <th className="c-ta-c">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {memberSlice.map((m) => {
                          const tone =
                            m.status === 'disabled'
                              ? 'neutral'
                              : m.activated
                                ? 'success'
                                : 'warning';
                          const statusLabel =
                            m.status === 'disabled' ? '已停用' : m.activated ? '已激活' : '待接受';
                          return (
                            <tr key={m.userId}>
                              <td>
                                <strong>{m.member_name || m.email}</strong>
                                {m.member_name && <div className="c-muted">{m.email}</div>}
                              </td>
                              <td>{m.department || '未分配'}</td>
                              <td>
                                <strong>{roles[m.role]}</strong>
                                <span className="member-role">
                                  {positions[m.position_code]} · {scopes[m.data_scope]}
                                  {m.can_view_cost ? ' · 可看成本' : ''}
                                </span>
                              </td>
                              <td>{m.seat_assigned ? '已分配' : '未分配'}</td>
                              <td className="c-ta-r">
                                {Number(m.month_used).toLocaleString()} /{' '}
                                {m.monthly_credit_cap !== null
                                  ? Number(m.monthly_credit_cap).toLocaleString()
                                  : '不限制'}
                              </td>
                              <td className="c-ta-c">
                                {m.status === 'active' && !m.activated && m.invitation ? (
                                  <Invitation
                                    smsInvites={!!info.smsInvites}
                                    item={m.invitation}
                                    busy={busy}
                                    act={(path, action) =>
                                      action === 'revoke'
                                        ? setRevokingInvite({ member: m, path })
                                        : void save(path, {})
                                    }
                                  />
                                ) : (
                                  <StatusBadge dot tone={tone}>
                                    {statusLabel}
                                  </StatusBadge>
                                )}
                              </td>
                              <td className="c-ta-c">
                                {m === user ? (
                                  <span className="c-muted">本人</span>
                                ) : (
                                  <div className="c-row" style={{ justifyContent: 'center' }}>
                                    <button
                                      type="button"
                                      className="c-btn c-btn-sm"
                                      onClick={() => {
                                        transfer(undefined);
                                        setMember(m);
                                      }}
                                    >
                                      编辑
                                    </button>
                                    {m.status === 'active' && m.seat_assigned && m.activated && (
                                      <button
                                        type="button"
                                        className="c-btn c-btn-danger-ghost c-btn-sm"
                                        onClick={() => {
                                          setMember(undefined);
                                          setError('');
                                          setHandoverReason('员工离职');
                                          setHandoverNext('');
                                          setHandoverCred({});
                                          transfer(m);
                                        }}
                                      >
                                        离职交接
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {totalMemberPages > 1 && (
                    <div className="c-pager">
                      <span>
                        第 {curMemberPage} / {totalMemberPages} 页 · 共 {filteredMembers.length} 条
                      </span>
                      <div className="c-row">
                        <button
                          type="button"
                          className="c-btn c-btn-sm"
                          disabled={curMemberPage <= 1}
                          onClick={() => setMemberPage((p) => Math.max(1, p - 1))}
                        >
                          上一页
                        </button>
                        <button
                          type="button"
                          className="c-btn c-btn-sm"
                          disabled={curMemberPage >= totalMemberPages}
                          onClick={() => setMemberPage((p) => Math.min(totalMemberPages, p + 1))}
                        >
                          下一页
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {/* ─────────── 组织与成员：组织架构 ─────────── */}
          {tab === '组织架构' && (
            <section className="card">
              <div className="c-card-hd">
                <h2>部门树</h2>
                <button
                  type="button"
                  className="c-btn c-btn-primary c-btn-sm"
                  onClick={() => setDept(null)}
                >
                  ＋ 新建部门
                </button>
              </div>
              {!departments.length ? (
                <div className="c-empty">尚未建立部门</div>
              ) : (
                <div className="c-table-wrap">
                  <table className="c-table">
                    <thead>
                      <tr>
                        <th>部门 / 车间</th>
                        <th>类型</th>
                        <th>负责人</th>
                        <th className="c-ta-r">成员数</th>
                        <th className="c-ta-c">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tree().map((d) => {
                        const lead = find(d.lead_user_id ?? '');
                        const cnt = members.filter((m) => m.department_id === d.id).length;
                        return (
                          <tr key={d.id}>
                            <td>
                              <strong>{d.name}</strong>
                            </td>
                            <td>
                              <StatusBadge tone="neutral">
                                {d.dept_type === 'workshop' ? '车间' : '部门'}
                              </StatusBadge>
                            </td>
                            <td>
                              {lead
                                ? lead.member_name
                                  ? `${lead.member_name}（${lead.email}）`
                                  : lead.email
                                : '未设置'}
                            </td>
                            <td className="c-ta-r">{cnt}</td>
                            <td className="c-ta-c">
                              <div className="c-row" style={{ justifyContent: 'center' }}>
                                <button
                                  type="button"
                                  className="c-btn c-btn-ghost c-btn-sm"
                                  onClick={() => {
                                    filterDept(d.id);
                                    go('组织与成员', '成员管理', { preserveFilters: true });
                                  }}
                                >
                                  查看成员
                                </button>
                                <button
                                  type="button"
                                  className="c-btn c-btn-sm"
                                  onClick={() => setDept(departments.find((r) => r.id === d.id))}
                                >
                                  编辑
                                </button>
                                <button
                                  type="button"
                                  className="c-btn c-btn-danger-ghost c-btn-sm"
                                  onClick={() =>
                                    setDeletingDept(departments.find((r) => r.id === d.id) ?? null)
                                  }
                                >
                                  删除
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* ─────────── 权限管理：岗位权限汇总 ─────────── */}
          {tab === '岗位权限汇总' && (
            <section className="card">
              <div className="c-card-hd">
                <h2>岗位权限汇总</h2>
                <button
                  type="button"
                  className="c-btn c-btn-sm"
                  onClick={() => go('组织与成员', '成员管理')}
                >
                  前往成员管理调整
                </button>
              </div>
              <p className="c-muted">
                按在职成员配置汇总。同一岗位有不同权限时分行显示，生效还需账号激活并分配席位。
              </p>
              <div className="c-table-wrap">
                <table className="c-table" aria-label="岗位权限汇总">
                  <thead>
                    <tr>
                      <th>岗位</th>
                      <th>应用范围</th>
                      <th>数据范围与成本</th>
                      <th>审批范围</th>
                      <th className="c-ta-r">成员数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roleSummary(members).map(({ cells, count }) => (
                      <tr key={JSON.stringify(cells)}>
                        {cells.map((value, i) => (
                          <td key={i}>{i === 0 ? <strong>{value}</strong> : value}</td>
                        ))}
                        <td className="c-ta-r">{count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ─────────── 权限管理：应用授权 ─────────── */}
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
                <div className="c-card-hd">
                  <h2>应用授权</h2>
                </div>
                <div className="c-grid-3">
                  <div className="c-field">
                    <label htmlFor="grant-scope">授权方式</label>
                    <select
                      id="grant-scope"
                      className="c-select"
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
                  </div>
                  <div className="c-field">
                    <label htmlFor="grant-target">授权对象</label>
                    <select
                      id="grant-target"
                      className="c-select"
                      name="target"
                      required
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                    >
                      <option value="">请选择</option>
                      {scope === 'position'
                        ? options(positions)
                        : scope === 'department'
                          ? deptOpts()
                          : people}
                    </select>
                  </div>
                  <div className="c-field">
                    <label htmlFor="grant-level">权限级别</label>
                    <select id="grant-level" className="c-select" name="level">
                      <option value="view">查看</option>
                      <option value="operate">操作</option>
                      <option value="deny">无权限</option>
                      {scope !== 'position' && <option value="inherit">恢复继承</option>}
                    </select>
                  </div>
                </div>
                <fieldset className="grant-apps" key={scope + ':' + target}>
                  <legend>选择应用（仅调整勾选项）</legend>
                  {info.entitledApps.map((k) => (
                    <label key={k} className="c-check">
                      <input type="checkbox" name={'include.' + k} />
                      <span>{applications[k]}</span>
                    </label>
                  ))}
                  {scope === 'user' && (
                    <label className="c-check">
                      <input
                        key={target}
                        type="checkbox"
                        name="canViewCost"
                        defaultChecked={find(target)?.can_view_cost}
                      />
                      <strong>可看成本</strong>
                    </label>
                  )}
                </fieldset>
                <div className="c-row">
                  <button className="c-btn c-btn-sm" disabled={busy || !info.entitledApps.length}>
                    {info.entitledApps.length ? '预览变更' : '请联系运营开通权益'}
                  </button>
                </div>
              </form>

              {preview && (
                <section className="card">
                  <GrantPreviewDiffTable changes={preview.changes} />
                  <div className="c-row">
                    <button
                      type="button"
                      className="c-btn c-btn-primary c-btn-sm"
                      disabled={busy}
                      onClick={() =>
                        void save('grants', { ...preview.body, revision: preview.revision })
                      }
                    >
                      确认授权
                    </button>
                  </div>
                </section>
              )}

              {queue(accessRequests, '应用使用申请')}

              <section className="card">
                <div className="c-card-hd">
                  <h2>当前生效权限</h2>
                </div>
                <div className="c-table-wrap">
                  <table className="c-table">
                    <thead>
                      <tr>
                        <th>成员</th>
                        {Object.values(applications).map((a) => (
                          <th key={a} className="c-ta-c">
                            {a}
                          </th>
                        ))}
                        <th className="c-ta-c">成本</th>
                      </tr>
                    </thead>
                    <tbody>
                      {members.map((m) => (
                        <tr key={m.userId}>
                          <td>
                            <strong>{m.member_name || m.email}</strong>
                            {m.member_name && <div className="c-muted">{m.email}</div>}
                          </td>
                          {Object.keys(applications).map((id) => {
                            const entry = m.apps.find((a) => a.appId === id);
                            return (
                              <td key={id} className="c-ta-c">
                                {levels[entry?.level ?? 'none']}
                              </td>
                            );
                          })}
                          <td className="c-ta-c">
                            <StatusBadge tone={m.can_view_cost ? 'brand' : 'neutral'}>
                              {m.can_view_cost ? '可见' : '隐藏'}
                            </StatusBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {/* ─────────── 订阅与费用：订阅与积分 ─────────── */}
          {tab === '订阅与积分' && (
            <div className="c-dual">
              <section className="card">
                <div className="c-card-hd">
                  <h2>商业订阅权益</h2>
                  <StatusBadge tone="brand">
                    {c.license_expires_at
                      ? new Date(Date.parse(c.license_expires_at) - 1).toLocaleDateString('zh-CN') +
                        ' 到期'
                      : '长期有效'}
                  </StatusBadge>
                </div>
                <p className="c-muted">
                  {info.entitledApps.length ? '进销存与财务套件' : '尚未开通套件'} · 已分配席位{' '}
                  {seats} / {c.seats_limit} 席
                </p>
                <div className="c-table-wrap">
                  <table className="c-table">
                    <thead>
                      <tr>
                        <th>功能应用</th>
                        <th>应用标识</th>
                        <th className="c-ta-c">开通状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(applications).map(([id, labelText]) => {
                        const entitled = info.entitledApps.includes(id);
                        return (
                          <tr key={id}>
                            <td>
                              <strong>{labelText}</strong>
                            </td>
                            <td className="c-mono">{id}</td>
                            <td className="c-ta-c">
                              <StatusBadge tone={entitled ? 'success' : 'neutral'}>
                                {entitled ? '已开通' : '未开通'}
                              </StatusBadge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="card">
                <div className="c-card-hd">
                  <h2>积分账户</h2>
                  <StatusBadge tone="neutral">1 元 = 100 积分 · 联系运营充值</StatusBadge>
                </div>
                {monthBudgetNum > 0 && (
                  <div className="c-stack" style={{ gap: 'var(--space-6)' }}>
                    <div className="c-spread">
                      <span>
                        本月消耗 <strong>{monthUsedNum.toLocaleString()}</strong> / 月度预算{' '}
                        {monthBudgetNum.toLocaleString()}
                      </span>
                      <span className="c-muted">{budgetPct}%</span>
                    </div>
                    <div className="c-prog-track">
                      <div
                        className={
                          budgetPct >= 90
                            ? 'c-prog-fill danger'
                            : budgetPct >= 75
                              ? 'c-prog-fill warn'
                              : 'c-prog-fill'
                        }
                        style={{ width: `${budgetPct}%` }}
                      />
                    </div>
                  </div>
                )}
                <div className="c-table-wrap">
                  <table className="c-table">
                    <tbody>
                      <tr>
                        <td className="c-muted">可用积分</td>
                        <td className="c-ta-r">
                          <strong>{Number(c.available).toLocaleString()}</strong>
                        </td>
                        <td className="c-muted">当前预占</td>
                        <td className="c-ta-r">{Number(c.reserved).toLocaleString()}</td>
                      </tr>
                      <tr>
                        <td className="c-muted">单任务上限</td>
                        <td className="c-ta-r">
                          {c.single_task_credit_cap !== null
                            ? Number(c.single_task_credit_cap).toLocaleString()
                            : '未设置'}
                        </td>
                        <td className="c-muted">低余额预警线</td>
                        <td className="c-ta-r">
                          {c.low_balance_warn_line !== null
                            ? `${Number(c.low_balance_warn_line).toLocaleString()}${lowBalance ? '（已触发）' : ''}`
                            : '未设置'}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="c-row">
                  <button
                    type="button"
                    className="c-btn c-btn-sm"
                    onClick={() => go('订阅与费用', '额度控制')}
                  >
                    调整额度与预警线
                  </button>
                </div>
              </section>
            </div>
          )}

          {/* ─────────── 订阅与费用：额度控制 ─────────── */}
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
                <div className="c-card-hd">
                  <h2>企业额度控制</h2>
                </div>
                <div className="c-grid-3">
                  {[
                    ['monthly', '公司月度预算（积分）', c.monthly_credit_budget],
                    ['task', '单任务积分上限', c.single_task_credit_cap],
                    ['warning', '余额预警线', c.low_balance_warn_line],
                  ].map(([k, lbl, val]) => (
                    <div className="c-field" key={k}>
                      <label htmlFor={`budget-${k}`}>{lbl}</label>
                      <input
                        id={`budget-${k}`}
                        className="c-input"
                        type="number"
                        min="0"
                        name={k!}
                        defaultValue={val ?? ''}
                        placeholder="未设置"
                      />
                    </div>
                  ))}
                </div>
                <div className="c-row">
                  <button className="c-btn c-btn-primary c-btn-sm" disabled={busy}>
                    保存额度
                  </button>
                </div>
              </form>
              {queue(budgetRequests, '追加额度申请')}
            </>
          )}

          {/* ─────────── Activity（概览趋势 / 工作记录 / 用量分析 / 消费明细 / 充值账单）─────────── */}
          {(page === '管理概览' ||
            page === '工作记录' ||
            ['消费明细', '用量分析', '充值与账单'].includes(tab)) && (
            <Activity
              key={page + ':' + tab + ':' + revision}
              tab={page === '工作记录' ? '全部工作' : tab}
              members={members}
              countWork={countWork}
              go={go}
              initialStatus={initialStatus}
              initialSource={initialWorkSource}
            />
          )}

          {/* ─────────── GovernancePanel ─────────── */}
          {[
            '成员管理',
            'AI 执行授权',
            '外部授权',
            '模型与连接',
            '数据策略',
            '登录与设备',
            '操作日志',
            '备份与恢复',
          ].includes(tab) && (
            <GovernancePanel
              tab={tab}
              members={members}
              save={save}
              auditExtraAction={
                tab === '操作日志' ? (
                  <button
                    type="button"
                    className="c-btn c-btn-sm"
                    onClick={() => setConvoAuditOpen(true)}
                  >
                    对话审计
                  </button>
                ) : undefined
              }
            />
          )}

          {/* ─────────── 系统与安全：模型与连接（云端目录）─────────── */}
          {tab === '模型与连接' && (
            <section className="card">
              <div className="c-card-hd">
                <h2>云端模型目录</h2>
              </div>
              <div className="c-table-wrap">
                <table className="c-table">
                  <thead>
                    <tr>
                      <th>模型名称</th>
                      <th>服务商</th>
                      <th>数据处理主体</th>
                      <th className="c-ta-c">状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.models.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <strong>{m.display_name}</strong>
                        </td>
                        <td>{m.provider}</td>
                        <td>{m.recipient}</td>
                        <td className="c-ta-c">
                          {m.id === c.default_model ? (
                            <StatusBadge tone="brand">默认</StatusBadge>
                          ) : (
                            <StatusBadge tone="neutral">可用</StatusBadge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ─────────── 系统与安全：企业设置 ─────────── */}
          {tab === '企业设置' && info.entitledApps.includes('psi.finance') && <Costing />}
          {tab === '企业设置' && (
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
              <div className="c-card-hd">
                <h2>基础信息与业务红线</h2>
                <span className="c-muted">当前策略版本 {c.authz_version}</span>
              </div>
              <div className="c-grid-2">
                <div className="c-field">
                  <label htmlFor="ent-name">企业名称</label>
                  <input
                    id="ent-name"
                    className="c-input"
                    name="name"
                    required
                    defaultValue={c.name}
                  />
                </div>
                <div className="c-field">
                  <label htmlFor="ent-model">默认模型</label>
                  <select
                    id="ent-model"
                    className="c-select"
                    name="model"
                    defaultValue={c.default_model ?? ''}
                  >
                    <option value="">平台目录</option>
                    {info.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <label className="c-check c-check-card">
                <input type="checkbox" name="cost" defaultChecked={c.allow_cost_to_model} />
                <div>
                  <strong>允许成本数据进入模型</strong>
                  <div className="c-muted">
                    启用后，成本与毛利可能发送至所选模型的服务商：
                    {info.models.length
                      ? info.models
                          .map((m) => `${m.display_name} · ${m.provider}（${m.recipient}）`)
                          .join('；')
                      : '尚未配置文本模型'}
                  </div>
                </div>
              </label>
              <div className="c-grid-3">
                {Object.entries({
                  margin: '差额率审批线',
                  increase: '采购涨幅预警线',
                  ...(c.industry_code === 'industry.eyewear-mfg' ? { loss: '损耗率' } : {}),
                }).map(([k, v]) => (
                  <div className="c-field" key={k}>
                    <label htmlFor={`redline-${k}`}>{v}（%）</label>
                    <input
                      id={`redline-${k}`}
                      className="c-input"
                      name={k}
                      type="number"
                      step="any"
                      min="0"
                      max="100"
                      defaultValue={c.redlines[k] ?? ''}
                    />
                  </div>
                ))}
              </div>
              <div className="c-row">
                <button className="c-btn c-btn-primary c-btn-sm" disabled={busy}>
                  保存设置
                </button>
              </div>
            </form>
          )}

          {/* ─────────── 系统与安全：数据策略（DLP）─────────── */}
          {tab === '数据策略' && (
            <AdminDataProtection
              onGo={(targetTab) => go('系统与安全', targetTab)}
              onToast={setNotice}
            />
          )}
        </div>
      </main>

      {/* ─────────── SlideDrawer：邀请 / 编辑成员 ─────────── */}
      <SlideDrawer
        open={member !== undefined}
        title={member ? `编辑成员 · ${member.member_name || member.email}` : '邀请成员'}
        onClose={() => {
          setError('');
          setMember(undefined);
        }}
      >
        {member !== undefined && (
          <form
            key={member?.userId ?? 'new'}
            className="c-stack"
            onSubmit={form((v) => {
              const fields = {
                ...v,
                seat: !!v.seat,
                monthlyCap: num(v.monthlyCap),
                departmentId: v.departmentId || null,
                email: v.email || undefined,
                password: v.password || undefined,
                proof: v.proof || undefined,
              };
              if (!member && channel === 'batch')
                return void run(async () => {
                  const rows = previewRows(batch).filter((r) => !r.issue);
                  if (!rows.length) throw new Error('请先填写有效的姓名与手机号');
                  const { password: _pwd, proof: _prf, ...shared } = fields;
                  const stamp = JSON.stringify(shared);
                  let activeKey = requestKey;
                  if (batchFieldsStamp && batchFieldsStamp !== stamp) {
                    activeKey = crypto.randomUUID();
                    setRequestKey(activeKey);
                    setResults([]);
                  }
                  setBatchFieldsStamp(stamp);
                  if (
                    v.seat &&
                    rows.length > c.seats_limit - seats &&
                    (!results.length || (batchFieldsStamp && batchFieldsStamp !== stamp))
                  )
                    throw new Error('可用席位不足，请减少人数或联系运营增购');
                  await sendRows(batch, activeKey, fields, setResults);
                  await load();
                });
              void save(
                member ? 'members/' + member.userId : 'members',
                member ? fields : { ...fields, channel, requestKey },
                member ? 'PUT' : 'POST',
              );
            })}
          >
            {error && (
              <div className="c-banner c-banner-danger" role="alert">
                {error}
              </div>
            )}
            <div className="c-grid-2">
              {(member || channel !== 'batch') && (
                <div className="c-field">
                  <label htmlFor="dm-name">姓名</label>
                  <input
                    id="dm-name"
                    className="c-input"
                    name="memberName"
                    maxLength={60}
                    defaultValue={member?.member_name ?? ''}
                    required={!member && channel === 'sms'}
                    placeholder="成员姓名"
                  />
                </div>
              )}
              {member ? (
                <div className="c-field">
                  <label htmlFor="dm-contact">联系方式</label>
                  <input id="dm-contact" className="c-input" value={member.email} disabled />
                </div>
              ) : (
                <InvitationFields
                  smsInvites={!!info.smsInvites}
                  available={Math.max(0, c.seats_limit - seats)}
                  channel={channel}
                  busy={busy}
                  pick={(nextChannel) => {
                    pickChannel(nextChannel);
                    setResults([]);
                    setRequestKey(crypto.randomUUID());
                    setBatchFieldsStamp('');
                  }}
                  batch={batch}
                  change={(s) => {
                    setBatch(s);
                    setResults([]);
                    setRequestKey(crypto.randomUUID());
                    setBatchFieldsStamp('');
                  }}
                  results={results}
                />
              )}
              <div className="c-field">
                <label htmlFor="dm-dept">部门</label>
                <select
                  id="dm-dept"
                  className="c-select"
                  name="departmentId"
                  defaultValue={member?.department_id ?? ''}
                >
                  <option value="">未分配</option>
                  {deptOpts()}
                </select>
              </div>
              <div className="c-field">
                <label htmlFor="dm-pos">岗位</label>
                <select
                  id="dm-pos"
                  className="c-select"
                  name="position"
                  defaultValue={member?.position_code}
                >
                  {options(positions)}
                </select>
              </div>
              <div className="c-field">
                <label htmlFor="dm-role">角色</label>
                <select id="dm-role" className="c-select" name="role" defaultValue={member?.role}>
                  {options(roles)}
                </select>
              </div>
              <div className="c-field">
                <label htmlFor="dm-scope">数据范围</label>
                <select
                  id="dm-scope"
                  className="c-select"
                  name="dataScope"
                  defaultValue={member?.data_scope}
                >
                  {options(scopes)}
                </select>
              </div>
              <div className="c-field">
                <label htmlFor="dm-cap">个人月上限（积分）</label>
                <input
                  id="dm-cap"
                  className="c-input"
                  type="number"
                  name="monthlyCap"
                  min="0"
                  placeholder="不限制"
                  defaultValue={member?.monthly_credit_cap ?? ''}
                />
              </div>
              <div className="c-field">
                <label htmlFor="dm-status">状态</label>
                <select
                  id="dm-status"
                  className="c-select"
                  name="status"
                  defaultValue={member?.status}
                >
                  <option value="active">启用</option>
                  {member && <option value="disabled">停用</option>}
                </select>
              </div>
            </div>
            <Recheck
              action={member ? 'members/' + member.userId : 'members'}
              allowSms={Boolean(info.canSmsRecheck) && (!!member || channel !== 'batch')}
            />
            <label className="c-check">
              <input name="seat" type="checkbox" defaultChecked={member?.seat_assigned ?? true} />
              <span>分配席位</span>
            </label>
            <p className="c-muted">
              业务审批需要企业负责人或部门主管角色及应用操作权。财务需要成本可见和全部数据范围（可在「应用授权」配置个人例外）。
            </p>
            <div className="c-row">
              <button type="button" className="c-btn" onClick={() => setMember(undefined)}>
                取消
              </button>
              <button className="c-btn c-btn-primary" disabled={busy}>
                {member ? '保存成员' : '发送邀请'}
              </button>
            </div>
          </form>
        )}
      </SlideDrawer>

      {/* ─────────── SlideDrawer：新建 / 编辑部门 ─────────── */}
      <SlideDrawer
        open={dept !== undefined}
        title={dept ? `编辑部门 · ${dept.name}` : '新建部门'}
        onClose={() => {
          setError('');
          setDept(undefined);
        }}
      >
        {dept !== undefined && (
          <form
            key={dept?.id ?? 'new'}
            className="c-stack"
            onSubmit={form(
              (v) =>
                void save(
                  dept ? 'departments/' + dept.id : 'departments',
                  { ...v, parentId: v.parentId || null, leadUserId: v.leadUserId || null },
                  dept ? 'PUT' : 'POST',
                ),
            )}
          >
            {error && (
              <div className="c-banner c-banner-danger" role="alert">
                {error}
              </div>
            )}
            <div className="c-field">
              <label htmlFor="dd-name">名称</label>
              <input
                id="dd-name"
                className="c-input"
                name="name"
                required
                defaultValue={dept?.name}
              />
            </div>
            <div className="c-field">
              <label htmlFor="dd-parent">上级部门</label>
              <select
                id="dd-parent"
                className="c-select"
                name="parentId"
                defaultValue={dept?.parent_id ?? ''}
              >
                <option value="">公司直属</option>
                {deptOpts(dept?.id)}
              </select>
            </div>
            <div className="c-field">
              <label htmlFor="dd-type">类型</label>
              <select
                id="dd-type"
                className="c-select"
                name="type"
                defaultValue={dept?.dept_type ?? 'dept'}
              >
                <option value="dept">部门</option>
                <option value="workshop">车间</option>
              </select>
            </div>
            <div className="c-field">
              <label htmlFor="dd-lead">负责人</label>
              <select
                id="dd-lead"
                className="c-select"
                name="leadUserId"
                defaultValue={dept?.lead_user_id ?? ''}
              >
                <option value="">未设置</option>
                {people}
              </select>
            </div>
            <div className="c-row">
              <button type="button" className="c-btn" onClick={() => setDept(undefined)}>
                取消
              </button>
              <button className="c-btn c-btn-primary" disabled={busy}>
                保存部门
              </button>
            </div>
          </form>
        )}
      </SlideDrawer>

      {/* ─────────── ConfirmDialog：离职交接 ─────────── */}
      <ConfirmDialog
        open={leaver !== undefined}
        title={`离职交接 · ${leaver?.member_name || leaver?.email || ''}`}
        confirmLabel="确认交接"
        busy={busy}
        onCancel={() => {
          setError('');
          setHandoverCred({});
          transfer(undefined);
        }}
        onConfirm={() => {
          if (!leaver || !handoverNext) {
            setError('请选择业务交接接收人');
            return;
          }
          const needRecheck = leaver.role === 'admin' || leaver.role === 'boss';
          if (needRecheck && !handoverCred.password && !handoverCred.proof) {
            setError('交接管理员或负责人需先完成本人验证');
            return;
          }
          void save('members/' + leaver.userId + '/handover', {
            next: handoverNext,
            reason: handoverReason || '员工离职',
            ...(needRecheck ? handoverCred : {}),
          });
        }}
      >
        {error && (
          <div className="c-banner c-banner-danger" role="alert">
            {error}
          </div>
        )}
        <div className="c-banner c-banner-danger">
          确认后将停用该账号、收回 1
          席并吊销其设备会话，同时转交未归档台账事项和部门负责权。历史成果保留原作者。
        </div>
        <div className="c-field">
          <label htmlFor="ho-reason">交接原因</label>
          <input
            id="ho-reason"
            className="c-input"
            value={handoverReason}
            onChange={(e) => setHandoverReason(e.target.value)}
            required
          />
        </div>
        <div className="c-field">
          <label htmlFor="ho-next">交接给</label>
          <select
            id="ho-next"
            className="c-select"
            value={handoverNext}
            onChange={(e) => setHandoverNext(e.target.value)}
            required
          >
            <option value="">选择接收人</option>
            {members
              .filter(
                (r) => r !== leaver && r.activated && r.seat_assigned && r.status === 'active',
              )
              .map((r) => (
                <option key={r.userId} value={r.userId}>
                  {r.member_name ? `${r.member_name}（${r.email}）` : r.email}
                </option>
              ))}
          </select>
        </div>
        {leaver && (leaver.role === 'admin' || leaver.role === 'boss') && (
          <Recheck
            action={'members/' + leaver.userId}
            allowSms={Boolean(info.canSmsRecheck)}
            onCredential={setHandoverCred}
          />
        )}
      </ConfirmDialog>

      {/* ─────────── ConfirmDialog：撤销邀请 ─────────── */}
      <ConfirmDialog
        open={revokingInvite !== null}
        title="撤销成员邀请"
        confirmLabel="确认撤销"
        busy={busy}
        onCancel={() => setRevokingInvite(null)}
        onConfirm={() => {
          if (!revokingInvite) return;
          const targetPath = revokingInvite.path;
          setRevokingInvite(null);
          void save(targetPath, {});
        }}
      >
        <p style={{ margin: 0 }}>
          确认撤销「
          <strong>{revokingInvite?.member.member_name || revokingInvite?.member.email}</strong>
          」的待激活邀请？撤销后将立即释放其预占席位，原短信或邮件邀请将失效。
        </p>
      </ConfirmDialog>

      {/* ─────────── ConfirmDialog：删除部门 ─────────── */}
      <ConfirmDialog
        open={deletingDept !== null}
        title="删除部门"
        confirmLabel="确认删除"
        busy={busy}
        onCancel={() => setDeletingDept(null)}
        onConfirm={() => {
          if (!deletingDept) return;
          void save('departments/' + deletingDept.id, undefined, 'DELETE');
        }}
      >
        <p style={{ margin: 0 }}>
          确认删除部门「<strong>{deletingDept?.name}</strong>」？删除后原部门成员将变为未分配。
        </p>
      </ConfirmDialog>

      {/* ─────────── SlideDrawer：对话审计 ─────────── */}
      <SlideDrawer open={convoAuditOpen} title="对话审计" onClose={() => setConvoAuditOpen(false)}>
        <p className="c-muted">仅供独立授权的调阅人员使用。调阅和提炼将记录事由。</p>
        <ConversationContext.Provider value={investigation}>
          <AdminConversations
            members={members.map((m) => ({
              id: m.userId,
              ...(m.member_name ? { name: m.member_name } : {}),
              ...(m.email.includes('@') ? { email: m.email } : { phone: m.email }),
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
      </SlideDrawer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Console />);
