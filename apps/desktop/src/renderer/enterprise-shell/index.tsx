import { Results, TaskCenter } from './activity.js';
import { BusinessManageView } from './business-manage-view.js';
import { applications, type Application, type Reply } from '@evowork/industrial-runtime';
import { useEffect, useState, type ReactNode } from 'react';
import type { ProfileView, TaskRowView } from '../../shared/ipc.js';
import { App, type EvoworkBridge } from '../app.js';
import type { Scenario } from '../views/home.js';
import { renderIcon } from '../components/icons.js';
import '@evowork/industrial-ui/style.css';
import './shell.css';

export interface Space {
  profile: ProfileView;
  pending: boolean;
  change: () => void;
  refresh: () => void;
  act: (request: () => Promise<unknown>) => void;
}
export function ShellRouter({ bridge }: { bridge: EvoworkBridge }) {
  const [profile, setProfile] = useState<ProfileView>(),
    [pending, setPending] = useState(false),
    [message, setMessage] = useState('');
  const [epoch, setEpoch] = useState(0);
  async function refresh() {
    try {
      setProfile(await bridge.getProfile!());
    } catch {
      setMessage('暂时无法读取工作空间，请重试。');
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function change() {
    if (
      !window.confirm(
        '切换后会结束正在执行的任务、关闭电脑操控并断开手机连接。请先保存编辑，确定切换？',
      )
    )
      return;
    setPending(true);
    setMessage('');
    try {
      setProfile(await bridge.switchProfile!());
    } catch (e) {
      await refresh();
      setMessage(e instanceof Error ? e.message : '切换失败，请重新登录');
    } finally {
      setEpoch((v) => v + 1);
      setPending(false);
    }
  }
  async function act(request: () => Promise<unknown>) {
    try {
      await request();
      await refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '操作失败');
    }
  }
  return (
    <>
      {message && (
        <div className="ew-space-error" role="alert">
          {message}
          <button
            onClick={() => {
              setMessage('');
              void refresh();
            }}
          >
            重新读取
          </button>
        </div>
      )}
      {profile && (
        <App key={epoch} bridge={bridge} space={{ profile, pending, change, refresh, act }} />
      )}
    </>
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
export function EnterpriseNav({
  space,
  home,
  studio,
  active,
  panel,
  select,
  search,
}: {
  space: CompanySpace;
  bridge: EvoworkBridge;
  home: () => void;
  studio: () => void;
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
      <button
        className="ew-business-space"
        onClick={space.change}
        disabled={space.pending}
        title="切换到个人模式"
      >
        {renderIcon('project')}
        {p.company} ⌄
      </button>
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
      <button aria-current={active === 'video-studio'} onClick={studio}>
        {renderIcon('catalog')}视频工作室
      </button>
      <footer>
        <small>企业工作台</small>
        <button disabled={space.pending} onClick={space.change}>
          {space.pending ? '切换中…' : '切换到个人模式'}
        </button>
      </footer>
    </nav>
  );
}
export function EnterpriseHome({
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
  industrial: (app: Application, recordId?: string) => void;
  composer: ReactNode;
  panel: Panel;
  open: (id: string) => void;
  resume: (id: string) => Promise<void>;
  choose: (s: Scenario) => void;
  catalog: () => void;
  results: () => void;
  showResults: () => void;
  newTask: () => void;
}) {
  const p = space.profile;
  const [sent, setSent] = useState<string[]>([]);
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
  }, [bridge, p, panel]);
  const [filter, setFilter] = useState('全部');
  const today = new Date();
  const list = (items: readonly TaskRowView[]) =>
    items.length ? (
      items.slice(0, panel === '今日工作' ? 5 : items.length).map((t) => (
        <button className="ew-business-row" key={t.id} onClick={() => open(t.id)}>
          {renderIcon('file-text')}
          {t.title || '未命名任务'}
          <small>{t.timeLabel}</small>
        </button>
      ))
    ) : (
      <p>暂无本机任务</p>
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
          {panel === '任务中心'
            ? '跟进当前工作、等待原因和验收记录。'
            : today.toLocaleDateString('zh-CN', {
                month: 'long',
                day: 'numeric',
                weekday: 'short',
              })}
        </span>
        <button onClick={space.refresh}>刷新</button>
        {panel === '任务中心' && (
          <button className="ew-business-enter" onClick={newTask}>
            ＋ 新建任务
          </button>
        )}
      </header>
      <div className="ew-business-body">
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
                {tasks.find((t) => t.id === r.localTaskId)?.title ?? '本机任务'}{' '}
                <button onClick={() => space.act(() => resume(r.localTaskId!))}>继续执行</button>
              </p>
            )}
            <p>本次调用需要预占 {r.required_credits} 积分</p>
            {['member_monthly', 'task_cap'].includes(r.reason) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const credits = Number(new FormData(e.currentTarget).get('credits'));
                  space.act(async () => {
                    await bridge.requestCredits!({ budgetRef: r.budget_ref, credits });
                    setSent((prev) => [...prev, r.budget_ref]);
                  });
                }}
              >
                <label>
                  追加积分 <input type="number" min="1" name="credits" required />
                </label>
                <button disabled={sent.includes(r.budget_ref)}>
                  {sent.includes(r.budget_ref) ? '已申请' : '申请追加'}
                </button>
              </form>
            )}
          </section>
        ))}
        {panel !== '任务中心' && (
          <>
            <h2>
              我的常用 <button onClick={catalog}>全部场景 〉</button>
            </h2>
            <div className="ew-business-quick">
              {scenarios.slice(0, panel === '今日工作' ? 6 : scenarios.length).map((s) => (
                <button key={s.id} onClick={() => choose(s)}>
                  {renderIcon(s.icon ?? 'file-text')}
                  {s.name}
                </button>
              ))}
            </div>
            <div className="ew-business-apps">
              {[...new Set([...applications.map((a) => a.id), ...p.entitledApps])].map((appId) => {
                const app = applications.find((a) => a.id === appId);
                const grant = p.grantedApps.find((g) => g.appId === appId);
                return (
                  <div key={appId}>
                    {app && grant ? (
                      <button className="ew-business-enter" onClick={() => industrial(app.id)}>
                        <b>{names[appId]} 〉</b>
                      </button>
                    ) : (
                      <b>{names[appId]}</b>
                    )}{' '}
                    {!p.entitledApps.includes(appId) ? (
                      <small>未开通 · 请联系管理员</small>
                    ) : grant ? (
                      <small>{grant.level === 'view' ? '查看' : '操作'}</small>
                    ) : (
                      <button
                        disabled={sent.includes(appId)}
                        onClick={() =>
                          space.act(async () => {
                            await bridge.requestApp!({ appId, level: 'operate' });
                            setSent((v) => [...v, appId]);
                          })
                        }
                      >
                        {sent.includes(appId) ? '已申请' : '申请使用'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {panel === '任务中心' ? (
          <TaskCenter {...activity} queue={queue ?? []} />
        ) : (
          panel !== '业务场景' && (
            <div className="ew-business-grid">
              <section className="ew-business-card">
                <h2>工作队列</h2>
                <div className="ew-business-tabs">
                  {['全部', '待我确认', '协作中', '已完成'].map((v) => (
                    <button key={v} aria-current={v === filter} onClick={() => setFilter(v)}>
                      {v}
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
                        {r.itemId}
                        {!r.id.includes(':') && ' · ' + r.id.slice(0, 8)}
                        <small>{r.action}</small>
                      </button>
                    ))}
                {list(
                  tasks.filter(
                    (t) =>
                      filter === '全部' ||
                      (filter === '已完成'
                        ? t.status === 'completed'
                        : filter === '待我确认'
                          ? t.status === 'pending'
                          : t.status === 'running'),
                  ),
                )}
              </section>
              <section className="ew-business-card">
                <h2>
                  最近成果 <button onClick={showResults}>查看全部 〉</button>
                </h2>
                {list(tasks.filter((t) => t.hasArtifacts))}
              </section>
            </div>
          )
        )}
      </div>
    </main>
  );
}
