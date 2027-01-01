import { Results, TaskCenter, RecentResults } from './activity.js';
import { BusinessManageView } from './business-manage-view.js';
import { applications, type Application, type Reply } from '@evowork/industrial-runtime';
import { useEffect, useState, type ReactNode } from 'react';
import type { ProfileView, TaskRowView } from '../../shared/ipc.js';
import { Workspace, type EvoworkBridge } from '../app.js';
import type { Scenario } from '../views/home.js';
import { renderIcon } from '../components/icons.js';
import '@evowork/industrial-ui/style.css';
import './shell.css';

export interface Space {
  profile: ProfileView;
  pending: boolean;
  change: (target?: 'enterprise' | 'personal') => void;
  refresh: () => void;
  act: (request: () => Promise<unknown>) => void;
}

export type EnterpriseRoute = {
  panel: Panel;
  setPanel: (v: Panel) => void;
  business: Application | undefined;
  setBusiness: (v: Application | undefined) => void;
  ledgerReply: Reply | undefined;
  setLedgerReply: (v: Reply | undefined) => void;
  studioProject: string | undefined;
  setStudioProject: (id: string | undefined) => void;
};
export function EnterpriseShell({ bridge, space }: { bridge: EvoworkBridge; space: CompanySpace }) {
  const [panel, setPanel] = useState<Panel>('今日工作');
  const [business, setBusiness] = useState<Application>();
  const [ledgerReply, setLedgerReply] = useState<Reply>();
  const [studioProject, setStudioProject] = useState<string>();
  return (
    <Workspace
      bridge={bridge}
      space={space}
      route={{
        panel,
        setPanel,
        business,
        setBusiness,
        ledgerReply,
        setLedgerReply,
        studioProject,
        setStudioProject,
      }}
    />
  );
}
const names: Record<string, string> = {
  'psi.sales-quote': '销售报价',
  'psi.inventory': '库存管理',
  'psi.purchase': '采购管理',
  'psi.finance': '财务管理',
};
const reasons: Record<string, string> = {
  balance: '公司余额不足，请联系运营充值',
  company_monthly: '公司月预算不足，请联系管理员调整',
  member_monthly: '个人月上限不足',
  task_cap: '单任务额度不足',
};
export type CompanySpace = Space & { profile: Extract<ProfileView, { kind: 'enterprise' }> };
type Panel = '今日工作' | '业务场景' | '任务中心' | '工作成果' | '企业管理';
const positions: Record<string, string> = {
  boss: '负责人',
  sales: '业务员',
  buyer: '采购员',
  warehouse: '仓管',
  finance: '财务',
  general: '员工',
};
export function EnterpriseNav({
  settings,
  space,
  home,
  active,
  panel,
  select,
  search,
}: {
  space: CompanySpace;
  bridge: EvoworkBridge;
  settings: () => void;
  home: () => void;
  search: () => void;
  active: string;
  panel: Panel;
  select: (v: Panel) => void;
}) {
  const p = space.profile;
  return (
    <nav className="ew-business-nav" aria-label="企业工作台">
      <div className="ew-business-brand">
        EvoWork
        <button onClick={search} aria-label="搜索">
          {renderIcon('search')}
        </button>
      </div>
      <details className="ew-space-list">
        <summary>
          {renderIcon('project')} {p.company} ⌄
        </summary>
        <button disabled={space.pending} onClick={() => void space.change('enterprise')}>
          切换企业…
        </button>
        <button disabled={space.pending} onClick={() => void space.change('personal')}>
          切换到个人模式
        </button>
      </details>
      <button className="ew-business-new" onClick={home}>
        ＋ 新建任务
      </button>
      <button
        aria-current={active === 'task' && panel === '今日工作'}
        onClick={() => select('今日工作')}
      >
        {renderIcon('new-task')}今日工作
      </button>
      <button
        aria-current={active === 'task' && panel === '业务场景'}
        onClick={() => select('业务场景')}
      >
        {renderIcon('catalog')}业务场景
      </button>
      <button
        aria-current={active === 'library' || (active === 'task' && panel === '工作成果')}
        onClick={() => select('工作成果')}
      >
        {renderIcon('file-text')}工作成果
      </button>
      {p.manager && (
        <button
          aria-current={active === 'task' && panel === '企业管理'}
          onClick={() => select('企业管理')}
        >
          {renderIcon('settings')}企业管理
        </button>
      )}
      <hr />
      <button
        aria-current={active === 'task' && panel === '任务中心'}
        onClick={() => select('任务中心')}
      >
        {renderIcon('automation')}任务中心
      </button>

      <footer>
        <div className="ew-person">
          <b>{p.memberName?.slice(0, 1) || '我'}</b>
          <span>
            {p.memberName ?? '企业成员'}
            <small>
              {p.departmentName} · {positions[p.positionCode ?? ''] ?? '员工'}
            </small>
          </span>
          <button onClick={settings} aria-label="设置">
            {renderIcon('settings')}
          </button>
        </div>
      </footer>
    </nav>
  );
}
export function EnterpriseHome({
  openSearch,
  showScenes,
  showTasks,
  video,
  image,
  space,
  bridge,
  tasks,
  scenarios,
  industrial,
  composer,
  panel,
  open,
  resume,
  choose,
  catalog,
  results,
  showResults,
  newTask,
}: {
  space: CompanySpace;
  bridge: EvoworkBridge;
  tasks: readonly TaskRowView[];
  scenarios: readonly Scenario[];
  openSearch: () => void;
  showScenes: () => void;
  showTasks: () => void;
  video: () => void;
  image: () => void;
  industrial: (app: Application, recordId?: string) => void;
  composer: ReactNode;
  panel: Panel;
  open: (id: string) => void;
  resume: (id: string) => Promise<void>;
  choose: (s: Scenario) => void;
  catalog: (tab?: 'skills' | 'experts') => void;
  results: () => void;
  showResults: () => void;
  newTask: () => void;
}) {
  const p = space.profile;

  const [revision, reload] = useState(0);
  const [queue, setQueue] = useState<Reply['queue']>([]);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let current = true;
    setQueue([]);
    setOffline(false);
    if (bridge.ledgerCall && p.grantedApps.some((g) => applications.some((x) => x.id === g.appId)))
      void bridge
        .ledgerCall({ op: 'queue', input: {} })
        .then((res) => {
          if (current) {
            setQueue(res.queue);
            setOffline(false);
          }
        })
        .catch(() => {
          if (current) {
            setQueue([]);
            setOffline(true);
          }
        });
    return () => {
      current = false;
    };
  }, [bridge, p, panel, revision]);
  const [filter, setFilter] = useState('待我确认');
  const [keyword, search] = useState(''),
    [section, setSection] = useState('返回场景');
  const only = section === '我的收藏';
  const term = keyword.trim().toLowerCase();
  const hits =
    term && section === '返回场景'
      ? tasks.filter((t) => [t.id, t.title].join(' ').toLowerCase().includes(term))
      : [];
  const key = 'evowork.favorites.' + p.tenantId + '.' + p.userId;
  const [saved, save] = useState<string[] | null>(() => {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      return Array.isArray(value) && value.every((x) => typeof x === 'string') ? value : null;
    } catch {
      return null;
    }
  });
  type Tile = {
    id: string;
    name: string;
    icon: string;
    group: string;
    click: (() => void) | undefined;
    hint?: string;
  };
  const office: Tile[] = scenarios.map((s) => ({
    id: 'office.' + s.id,
    name: s.name,
    icon: /会议/.test(s.name)
      ? 'message-circle'
      : /表格/.test(s.name)
        ? 'catalog'
        : /岗位/.test(s.name)
          ? 'team'
          : /合同/.test(s.name)
            ? 'book'
            : /分析/.test(s.name)
              ? 'pie-chart'
              : /比价/.test(s.name)
                ? 'search'
                : (s.icon ?? 'file-text'),
    group: '通用办公',
    click: () => choose(s),
  }));
  const favorites = saved ?? office.slice(0, 6).map((s) => s.id);
  function star(id: string) {
    const next = favorites.includes(id) ? favorites.filter((x) => x !== id) : [id, ...favorites];
    save(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* 本次会话保留 */
    }
  }
  const creative: Tile[] = [
    { id: 'studio.image', name: '图片生成', icon: 'image', group: '图片与视频', click: image },
    { id: 'studio.video', name: '视频工作室', icon: 'video', group: '图片与视频', click: video },
  ];
  const industrialCards: Tile[] = applications.map((a, i) => {
    const id = a.id,
      grant = p.grantedApps.find((g) => g.appId === id),
      licensed = p.entitledApps.includes(id),
      decision = p.accessRequests?.find((r) => r.app_id === id)?.status,
      pending = decision === 'pending';
    return {
      id,
      group: ['报价与成交', '库存与组装', '采购与履约', '财务与经营'][i]!,
      icon: ['file-text', 'catalog', 'project', 'pie-chart'][i]!,
      name: names[id]!,
      hint: !licensed
        ? '未开通 · 请联系管理员'
        : grant
          ? grant.level === 'view'
            ? '查看'
            : '操作'
          : pending
            ? '已申请'
            : decision === 'rejected'
              ? '已驳回 · 重新申请'
              : '申请使用',
      click: !licensed
        ? undefined
        : grant
          ? () => industrial(id)
          : pending
            ? undefined
            : () =>
                space.act(async () => {
                  await bridge.requestApp!({ appId: id, level: 'operate' });
                }),
    };
  });
  const aliases: Record<string, string> = {
    'psi.sales-quote': '智能报价 AI报价 眼镜报价 询价 16 18 19 65',
    'psi.inventory': '智能进销存 备料 仓储与库存 收货核验 31 36 37 38 39 40 46',
    'psi.purchase': '采购比价 询价 供应商报价 降本试算 31 32 33 34 35 43',
    'psi.finance': '收付款 核对客户回执 往来对账 应收 应付 45 51 53 64',
  };
  const query = term.replace(/\s/g, '').replace(/^(?:场景|#)?0*(\d+)$/, '$1');
  const cards = [...industrialCards, ...office, ...creative];
  const matches = (r: Tile) =>
    (!only || favorites.includes(r.id)) &&
    (/^[0-9]+$/.test(query) && aliases[r.id]
      ? aliases[r.id]!.split(' ').includes(query)
      : [r.name, r.id, r.group, aliases[r.id]]
          .join(' ')
          .toLowerCase()
          .replace(/\s/g, '')
          .includes(query));
  const tile = (r: Tile) => (
    <div className="ew-scene-tile" key={r.id}>
      <button onClick={r.click} disabled={!r.click}>
        {renderIcon(r.icon)}
        <span>
          {r.name}
          {r.hint && <small>{r.hint}</small>}
        </span>
      </button>
      <button
        aria-pressed={favorites.includes(r.id)}
        aria-label={'收藏' + r.name}
        onClick={() => star(r.id)}
      >
        {favorites.includes(r.id) ? '★' : '☆'}
      </button>
    </div>
  );
  const pausedIds = new Set(p.pauses.map((r) => r.localTaskId));
  const statuses = {
    running: '执行中',
    pending: '待我确认',
    completed: '已完成',
    failed: '失败',
    planning: '规划中',
    interrupted: '已中断',
    archived: '已归档',
    idle: '未开始',
  };
  const localMatch = (t: TaskRowView, v: string) =>
    v === '全部' ||
    (v === '已完成'
      ? t.status === 'completed'
      : v === '待我确认'
        ? t.status === 'pending' || pausedIds.has(t.id)
        : t.status === 'running' && !pausedIds.has(t.id));
  const count = (v: string) =>
    tasks.filter((t) => localMatch(t, v)).length +
    (queue ?? []).filter(
      (r) =>
        v === '全部' ||
        (v === '待我确认' ? r.action === '待我审批' : v === '协作中' && r.action !== '待我审批'),
    ).length;
  const today = new Date();
  const list = (items: readonly TaskRowView[]) =>
    items.length ? (
      items.slice(0, panel === '今日工作' ? 5 : items.length).map((t) => (
        <button className="ew-business-row" key={t.id} onClick={() => open(t.id)}>
          {renderIcon('file-text')}
          <span>
            {t.title || '未命名任务'}
            <small>
              {t.source === 'automation' ? '自动执行' : t.source === 'cli' ? '命令行' : '我发起'} ·{' '}
              {p.memberName ?? '我'} · {t.timeLabel}
            </small>
          </span>
          <small className="queue-status">
            {pausedIds.has(t.id) ? '预算暂停' : statuses[t.status]}
          </small>
        </button>
      ))
    ) : (
      <p hidden={count(filter) > 0}>暂无符合条件的任务</p>
    );
  const activity = { bridge, tasks, industrial, open, profile: p, newTask };
  if (panel === '工作成果') return <Results {...activity} library={results} />;
  if (panel === '企业管理' && p.manager)
    return (
      <BusinessManageView
        space={space}
        bridge={bridge}
        industrial={industrial}
        queue={queue ?? []}
      />
    );
  return (
    <main className="ew-business">
      <header>
        <b>{panel}</b>
        <span>
          {today.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}
        </span>
        <div className="ew-business-tools">
          <button onClick={openSearch} aria-label="搜索任务" aria-keyshortcuts="Meta+K Control+K">
            {renderIcon('search')} 搜索{' '}
            <kbd>{document.documentElement.dataset.platform === 'macos' ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          <span title={p.company}>● 企业模式</span>
          <button
            onClick={() => {
              space.refresh();
              reload((n) => n + 1);
            }}
          >
            刷新
          </button>
        </div>
      </header>
      <div className="ew-business-body">
        {panel === '任务中心' && (
          <div className="ew-business-title">
            <div>
              <h1>任务中心</h1>
              <p>跟进当前工作、等待原因和验收记录。</p>
            </div>
            <button className="ew-business-enter" onClick={newTask}>
              ＋ 新建任务
            </button>
          </div>
        )}
        {panel === '今日工作' && (
          <section className="ew-business-hero">
            <h1>今天有什么工作交给我？</h1>
            {composer}
          </section>
        )}
        {p.pauses.map((r) => (
          <section className="ew-business-card" key={r.budget_ref}>
            <b>预算暂停 · {reasons[r.reason]}</b>
            {r.localTaskId && (
              <p>
                {tasks.find((t) => t.id === r.localTaskId)?.title ?? '本机任务或视频项目'}{' '}
                {(!['member_monthly', 'task_cap'].includes(r.reason) ||
                  r.decision === 'approved') && (
                  <button onClick={() => space.act(() => resume(r.localTaskId!))}>继续执行</button>
                )}
              </p>
            )}
            <p>本次调用需要预占 {r.required_credits} 积分</p>
            {r.decision && (
              <p role="status">
                {
                  {
                    pending: '追加申请待审批',
                    approved: '追加已批准，可继续执行',
                    rejected: '追加已驳回，可重新申请',
                  }[r.decision]
                }
              </p>
            )}
            {['member_monthly', 'task_cap'].includes(r.reason) &&
              r.decision !== 'approved' &&
              r.decision !== 'pending' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const credits = Number(new FormData(e.currentTarget).get('credits'));
                    space.act(async () => {
                      await bridge.requestCredits!({ budgetRef: r.budget_ref, credits });
                    });
                  }}
                >
                  <label>
                    追加积分 <input type="number" min="1" name="credits" required />
                  </label>
                  <button>申请追加</button>
                </form>
              )}
          </section>
        ))}
        {panel !== '任务中心' && (
          <>
            {panel === '业务场景' ? (
              <>
                <div className="ew-scene-head">
                  <h1>业务场景</h1>
                  <input
                    type="search"
                    value={keyword}
                    onChange={(e) => search(e.target.value)}
                    placeholder="搜索场景编号、应用或任务…"
                    aria-label="搜索场景"
                  />
                  <button
                    className="ew-star-switch"
                    aria-pressed={only}
                    onClick={() => {
                      setSection(only ? '返回场景' : '我的收藏');
                      search('');
                    }}
                  >
                    {only ? '收起常用' : '我的常用'}
                  </button>
                </div>
                <details className="ew-scene-more">
                  <summary>更多入口</summary>
                  <div className="ew-business-tabs">
                    {['返回场景', '行业工作台', '应用目录', '我的收藏', '专业技能', '产品包'].map(
                      (item) => (
                        <button
                          key={item}
                          aria-pressed={section === item}
                          onClick={() => {
                            if (item === '专业技能' || item === '应用目录') {
                              catalog(item === '专业技能' ? 'skills' : 'experts');
                              return;
                            }
                            setSection(item);
                            search('');
                          }}
                        >
                          {item}
                        </button>
                      ),
                    )}
                  </div>
                </details>
                {hits.length > 0 && (
                  <section className="ew-scene-tasks">
                    <h2>任务 · {hits.length}</h2>
                    {list(hits)}
                  </section>
                )}
                {section === '产品包' && (
                  <section className="ew-business-card">
                    <h2>进销存与财务套件</h2>
                    <p>
                      已开通 {industrialCards.filter((r) => p.entitledApps.includes(r.id)).length} /{' '}
                      {industrialCards.length} 项 · {p.company}
                    </p>
                  </section>
                )}
                <h2>
                  {section === '行业工作台'
                    ? p.industryCode === 'industry.eyewear-mfg'
                      ? '眼镜制造'
                      : '通用贸易'
                    : only
                      ? '我的收藏'
                      : '业务应用'}
                </h2>
                <div className="ew-scene-grid ew-industrial-grid">
                  {industrialCards.filter(matches).map((row) => (
                    <section key={row.id}>
                      <h3>{row.group}</h3>
                      {tile(row)}
                    </section>
                  ))}
                </div>
                {(section === '返回场景' || only) && (
                  <>
                    <h2>
                      通用办公 <button onClick={() => catalog('experts')}>应用目录 〉</button>
                    </h2>
                    <div className="ew-scene-grid">{office.filter(matches).map(tile)}</div>
                    <h2>图片与视频</h2>
                    <div className="ew-scene-grid">{creative.filter(matches).map(tile)}</div>
                  </>
                )}
                {!hits.length &&
                  !(section === '返回场景' || only ? cards : industrialCards).some(matches) && (
                    <p>暂无匹配场景，试试其他关键词或查看全部场景。</p>
                  )}
              </>
            ) : (
              <>
                <h2>
                  我的常用 <button onClick={showScenes}>全部场景 〉</button>
                </h2>
                <div className="ew-business-quick">
                  {favorites
                    .map((id) => cards.find((r) => r.id === id))
                    .filter(Boolean)
                    .slice(0, 6)
                    .map(
                      (r) =>
                        r && (
                          <button key={r.id} disabled={!r.click} onClick={r.click}>
                            {renderIcon(r.icon)}
                            {r.name}
                          </button>
                        ),
                    )}
                </div>
                <div className="ew-business-apps">
                  {industrialCards.map((row) => (
                    <div key={row.id}>
                      <button disabled={!row.click} onClick={row.click}>
                        {row.name} 〉
                      </button>{' '}
                      <small>{row.hint}</small>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
        {panel === '任务中心' ? (
          <TaskCenter revision={revision} {...activity} queue={queue ?? []} />
        ) : (
          panel !== '业务场景' && (
            <div className="ew-business-grid">
              <section className="ew-business-card">
                <h2>
                  工作队列<button onClick={showTasks}>查看全部 〉</button>
                </h2>
                <div className="ew-business-tabs">
                  {['待我确认', '协作中', '已完成'].map((v) => (
                    <button key={v} aria-current={v === filter} onClick={() => setFilter(v)}>
                      {v} <small>{count(v)}</small>
                    </button>
                  ))}
                </div>
                {offline && <p>暂时无法读取企业单据，请刷新或核对授权。</p>}
                {filter !== '已完成' &&
                  queue
                    ?.filter(
                      (r) =>
                        filter === '全部' ||
                        (filter === '待我确认' ? r.action === '待我审批' : r.action !== '待我审批'),
                    )
                    .slice(0, panel === '今日工作' ? 5 : undefined)
                    .map((r) => (
                      <button
                        className="ew-business-row"
                        key={r.id}
                        onClick={() => industrial(r.app, r.id)}
                      >
                        {renderIcon('file-text')}
                        <span>
                          {r.itemId}
                          {!r.id.includes(':') && ' · ' + r.id.slice(0, 8)}
                          <small>{names[r.app]} · 由我处理</small>
                        </span>
                        <small className="queue-status">{r.action}</small>
                      </button>
                    ))}
                {list(tasks.filter((t) => localMatch(t, filter)))}
              </section>
              <section className="ew-business-card ew-manage">
                <h2>
                  最近成果 <button onClick={showResults}>查看全部 〉</button>
                </h2>
                <RecentResults {...activity} revision={revision} />
              </section>
            </div>
          )
        )}
      </div>
    </main>
  );
}
