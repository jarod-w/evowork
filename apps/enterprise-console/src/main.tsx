import { useState, useEffect, type FormEvent, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { TOKENS_CSS } from '@evowork/tokens';
import { GrantPreviewDiffTable } from '@evowork/industrial-ui';
import { Icon, type IconName } from '../../web/src/components.js';
import '../../web/src/app.css';
import '@evowork/industrial-ui/style.css';
import '@evowork/industrial-ui/company.css';
import { callback, request, signin } from './api.js';
import { Costing } from './costing.js';
import { AdminDataProtection } from './screens/admin-data-protection.js';

const style = document.createElement('style');
style.textContent = TOKENS_CSS;
document.head.append(style);
const groups: Record<string, string[]> = {
  管理概览: [],
  组织与成员: ['成员管理', '组织架构', '席位管理'],
  权限管理: ['应用授权', '角色与数据'],
  订阅与费用: ['订阅权益', '积分账户', '额度控制'],
  工作记录: ['全部工作', '异常记录'],
  系统与安全: ['企业设置', '业务红线', '敏感信息保护'],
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
interface Member {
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
  monthly_credit_cap: string | null;
  data_scope: string;
  apps: { appId: string; level: string }[];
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
  models: { id: string; display_name: string }[];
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
  const [member, setMember] = useState<Member | null>(),
    [dept, setDept] = useState<Department | null>();
  const load = async () => {
    setInfo(await request<Summary>('overview'));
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
  }, []);
  function go(group: string, child = groups[group]?.[0] ?? '') {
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
      await request(path, body, method);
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
          '已激活 ' + members.filter((m) => m.activated && m.seat_assigned).length + ' 人',
        ],
        ['可用积分', Number(c.available).toLocaleString(), '企业共享 · 预占 ' + c.reserved],
        ['本月消耗', Number(c.month_used).toLocaleString(), '积分'],
        [
          '待处理申请',
          accessRequests.length + budgetRequests.length,
          '应用 ' + accessRequests.length + ' · 额度 ' + budgetRequests.length,
        ],
      ].map(([label, value, desc], i) => (
        <div className="metric" key={label}>
          {label}
          <Icon name={icons[i + 1]!} />
          <b>{value}</b>
          <small>{desc}</small>
        </div>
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
          <button onClick={() => location.replace('/')}>退出登录</button>
        </header>
        <div className="content" key={tab + c.authz_version}>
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
              {fees}
              {queue([...accessRequests, ...budgetRequests], '待处理')}
              <div className="card">
                <h2>企业应用</h2>
                <div className="row">
                  {info.entitledApps.map((k) => (
                    <span className="tag" key={k}>
                      {applications[k]}
                    </span>
                  ))}
                  {!info.entitledApps.length && '尚未开通进销存套件'}
                </div>
              </div>
            </>
          )}
          {tab === '席位管理' && fees}
          {['成员管理', '席位管理', '角色与数据'].includes(tab) && (
            <>
              <section className="card">
                <div className="spread">
                  <h2>企业成员 · {members.length}</h2>
                  <button className="primary" onClick={() => setMember(null)}>
                    ＋ 邀请成员
                  </button>
                </div>
                <table>
                  <thead>
                    <tr>
                      {['成员', '部门', '岗位', '角色', '数据范围', '席位', '状态', '操作'].map(
                        (v) => (
                          <th key={v}>{v}</th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => (
                      <tr key={m.userId}>
                        <td>{m.email}</td>
                        <td>{m.department ?? '未分配'}</td>
                        <td>{positions[m.position_code]}</td>
                        <td>{roles[m.role]}</td>
                        <td>{scopes[m.data_scope]}</td>
                        <td>{m.seat_assigned ? '已分配' : '未分配'}</td>
                        <td>
                          {m.status === 'disabled' ? '已停用' : m.activated ? '已激活' : '待接受'}
                        </td>
                        <td>
                          {m === user ? '本人' : <button onClick={() => setMember(m)}>编辑</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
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
                    {d.name} · {find(d.lead_user_id ?? '')?.email ?? '未设负责人'}
                    <div className="row">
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
                      const body = {
                        ...v,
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
                    应用
                    <select required name="appId">
                      {info.entitledApps.map((k) => (
                        <option key={k} value={k}>
                          {applications[k]}
                        </option>
                      ))}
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
                        {m.apps.map((a) => (
                          <td key={a.appId}>{levels[a.level]}</td>
                        ))}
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
              <h2>{c.name}</h2>
              <p>
                {info.entitledApps.length ? '进销存与财务套件' : '尚未开通套件'} · {c.seats_limit}{' '}
                席 ·{' '}
                {c.license_expires_at
                  ? new Date(Date.parse(c.license_expires_at) - 1).toLocaleDateString() + ' 到期'
                  : '长期有效'}
              </p>
            </section>
          )}
          {tab === '积分账户' && (
            <section className="card">
              <h2>积分账户</h2>
              <p>
                {c.low_balance_warn_line !== null &&
                Number(c.available) <= Number(c.low_balance_warn_line)
                  ? '余额预警 · '
                  : ''}
                请联系运营充值
              </p>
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
          {page === '工作记录' && (
            <section className="card">
              <h2>{tab}</h2>
              <p>业务中心尚未接入，当前无法查询工作记录。</p>
            </section>
          )}
          {config && info.entitledApps.includes('psi.finance') && <Costing />}
          {(config || tab === '业务红线') && (
            <form
              className="card"
              onSubmit={form(
                (v) =>
                  void save(
                    'settings',
                    {
                      name: config ? v.name : c.name,
                      defaultModel: config ? v.model || null : c.default_model,
                      allowCost: config ? !!v.cost : c.allow_cost_to_model,
                      redlines: Object.fromEntries(
                        ['margin', 'increase', 'loss'].map((k) => [
                          k,
                          config ? (c.redlines[k] ?? null) : num(v[k]),
                        ]),
                      ),
                    },
                    'PUT',
                  ),
              )}
            >
              <div className="fields">
                {config ? (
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
                    </label>
                  </>
                ) : (
                  Object.entries({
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
                  ))
                )}
              </div>
              <button disabled={busy}>保存设置</button>
              <small>当前策略版本 {c.authz_version} · 按成员签发</small>
            </form>
          )}
          {tab === '敏感信息保护' && (
            <AdminDataProtection onGo={() => go('系统与安全')} onToast={setNotice} />
          )}
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Console />);
