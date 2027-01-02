import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { TOKENS_CSS } from '@evowork/tokens';
import {
  BrandMark,
  ConfirmDialog,
  SlideDrawer,
  StatusBadge,
  type BadgeTone,
} from '@evowork/industrial-ui';
import '@evowork/industrial-ui/company.css';
import { Icon } from '../components.js';
import { Factors } from './factors.js';
import { exportCsvFile } from './csv.js';
import {
  ChangePasswordModal,
  OperatorsPanel,
  opsRoleLabels,
  type Operator,
  type OpsMe,
} from './operators.js';
import { Overview, Governance, type Ranking, type Data, type OverviewSummary } from './panels.js';

const style = document.createElement('style');
style.textContent = TOKENS_CSS + 'body{margin:0}';
document.head.append(style);

type Company = {
  id: string;
  name: string;
  arrears: boolean;
  status: string;
  seats_used: string;
  seats_limit: number;
  industry_code: string;
  expires_at: string | null;
  available: string;
  loss_credits: string;
  reserved: string;
  psi: boolean;
};
type Model = {
  id: string;
  display_name: string;
  base_url: string;
  provider: string;
  kind: string;
  upstream_model: string;
  enabled: boolean;
  prices: Record<string, string>;
  rounding: string;
};
type Entry = {
  entry_type: string;
  credit_delta: string;
  paid_amount_fen: string;
  ref_no: string;
  created_at: string;
};

const statuses: Record<string, string> = {
  active: '正常',
  suspended: '停用',
  readonly: '只读',
  trial: '试用',
};
const statusTone: Record<string, BadgeTone> = {
  active: 'success',
  suspended: 'danger',
  readonly: 'warning',
  trial: 'info',
};
const types: Record<string, string> = { topup: '线下充值', grant: '赠分', adjust: '调减' };
const units: Record<string, string[]> = {
  text: ['token_in', 'token_cached', 'token_out'],
  image: ['image'],
  video: ['video_second'],
  tts: ['tts_char'],
};
const OPS_SESSION_KEY = 'ops-session';
const validOpsRoute = (p: string) =>
  /^\/(?:overview|governance|models|operators|companies(?:\/(?:new|[a-f0-9-]{36}))?)$/.test(p);
const labels: Record<string, string> = {
  token_in: '输入 Token',
  token_cached: '缓存 Token',
  token_out: '输出 Token',
  image: '每张图片',
  video_second: '视频每秒',
  tts_char: '语音每字',
};

const deliveryLabels: Record<string, string> = {
  pending: '待发送',
  accepted: '已受理',
  delivered: '已送达',
  failed: '失败',
  unknown: '未知',
};
const invitationLabels: Record<string, string> = {
  pending: '待接受',
  activated: '已激活',
  revoked: '已撤销',
  expired: '已过期',
};
function Ops() {
  const [smsInvites, setSmsInvites] = useState(false);
  const [channel, pick] = useState('email'),
    [key, newKey] = useState(() => crypto.randomUUID());
  const [invitation, updateInvite] = useState<{
    id: string;
    state: string;
    delivery: string;
    channel: string;
  }>();
  const [hasActivatedAdmin, setHasActivatedAdmin] = useState(true);
  const [revokeInviteOpen, setRevokeInviteOpen] = useState(false);
  const [reissueDrawerOpen, setReissueDrawerOpen] = useState(false);
  const [reissueChannel, setReissueChannel] = useState('sms');
  const [reissueKey, setReissueKey] = useState(() => crypto.randomUUID());
  const [ranking, rank] = useState<Ranking[]>([]),
    [overviewSummary, setOverviewSummary] = useState<OverviewSummary>(),
    [gov, manage] = useState<Data>(),
    [me, setMe] = useState<OpsMe>(),
    [operators, setOperators] = useState<Operator[]>([]),
    [changePwdOpen, setChangePwdOpen] = useState(false),
    [notice, setNotice] = useState(''),
    [defaultModel, choose] = useState('');
  const [jwt, setJwt] = useState(''),
    [page, setPage] = useState('/companies'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]),
    [detail, setDetail] = useState<Company>(),
    [ledger, setLedger] = useState<Entry[]>([]),
    [ledgerType, setLedgerType] = useState(''),
    [ledgerSearch, setLedgerSearch] = useState(''),
    [ledgerFrom, setLedgerFrom] = useState(''),
    [ledgerTo, setLedgerTo] = useState('');
  const [models, setModels] = useState<Model[]>([]),
    [free, setFree] = useState(''),
    [kind, setKind] = useState('text'),
    [modelDrawerOpen, setModelDrawerOpen] = useState(false),
    [editing, setEditing] = useState<Model>(),
    [deletingModel, setDeletingModel] = useState<Model | null>(null),
    [modelBaseUrl, setModelBaseUrl] = useState(''),
    [modelApiKey, setModelApiKey] = useState(''),
    [modelUpstream, setModelUpstream] = useState(''),
    [probeBusy, setProbeBusy] = useState(false),
    [probeState, setProbeState] = useState<{
      ok: boolean;
      message?: string;
      latencyMs?: number;
      models?: string[];
    } | null>(null);
  const pricingUnits =
    kind === 'video' && editing?.prices.token_out !== undefined ? ['token_out'] : units[kind]!;
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('');

  // High-risk confirmation modals
  const [creditModalOpen, setCreditModalOpen] = useState(false),
    [payment, setPayment] = useState('topup'),
    [creditAmountInput, setCreditAmountInput] = useState('100'),
    [creditRefNo, setCreditRefNo] = useState(''),
    [arrearsModalOpen, setArrearsModalOpen] = useState(false),
    [statusModalOpen, setStatusModalOpen] = useState(false),
    [nextStatus, setNextStatus] = useState('active');

  async function call(path: string, method = 'GET', body?: unknown, auth = jwt) {
    const res = await fetch('/ops/v1' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { authorization: 'Bearer ' + auth } : {}),
      },
      body: JSON.stringify(body),
    });
    if (res.status === 401) {
      setJwt('');
      try {
        sessionStorage.removeItem(OPS_SESSION_KEY);
      } catch {
        /* 仅内存 */
      }
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error?.message || `操作失败（HTTP ${res.status}）`);
    return data;
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  async function load(path: string, auth = jwt) {
    if (!me || auth !== jwt) {
      const profile = await call('/me', 'GET', undefined, auth).catch(() => undefined);
      if (profile) setMe(profile);
    }
    if (path === '/companies/new') {
      const enabled = (await call('/companies', 'GET', undefined, auth)).smsInvites === true;
      setSmsInvites(enabled);
      pick(enabled ? 'sms' : 'email');
      newKey(crypto.randomUUID());
    }
    if (path !== '/companies/new') {
      const data = await call(path, 'GET', undefined, auth);
      if (data.ranking) {
        rank(data.ranking);
        setOverviewSummary(data.summary);
      }
      if (data.channels) manage(data);
      if (data.operators) setOperators(data.operators);
      if (data.companies) setCompanies(data.companies);
      if (data.company) {
        setSmsInvites(data.smsInvites === true);
        updateInvite(data.invitation);
        setHasActivatedAdmin(Boolean(data.hasActivatedAdmin));
        setDetail(data.company);
        setLedger(data.ledger);
        setLedgerType('');
        setLedgerSearch('');
        setLedgerFrom('');
        setLedgerTo('');
      }
      if (data.models) {
        setModels(data.models);
        setFree(data.personalFree);
        choose(data.defaultModel ?? '');
        setEditing(undefined);
        setModelDrawerOpen(false);
        setKind('text');
      }
    }
    setPage(path);
    history.replaceState(null, '', path);
  }

  function openModelDrawer(m?: Model) {
    setEditing(m);
    setKind(m?.kind ?? 'text');
    setModelBaseUrl(m?.base_url ?? '');
    setModelApiKey('');
    setModelUpstream(m?.upstream_model ?? '');
    setProbeState(null);
    setModelDrawerOpen(true);
  }

  async function probeUpstream() {
    if (!modelBaseUrl.trim()) {
      setProbeState({ ok: false, message: '请先填写上游 HTTPS 服务地址' });
      return;
    }
    setProbeBusy(true);
    setProbeState(null);
    try {
      const res = await call('/models/probe', 'POST', {
        baseUrl: modelBaseUrl.trim(),
        ...(modelApiKey.trim() ? { apiKey: modelApiKey.trim() } : {}),
        ...(editing ? { modelId: editing.id } : {}),
      });
      setProbeState(res);
    } catch (e) {
      setProbeState({ ok: false, message: e instanceof Error ? e.message : '探测失败' });
    } finally {
      setProbeBusy(false);
    }
  }

  const go = (path: string) => void run(() => load(path));

  useEffect(() => {
    let saved = '';
    try {
      saved = sessionStorage.getItem(OPS_SESSION_KEY) ?? '';
    } catch {
      /* 仅内存 */
    }
    if (!saved) return;
    setJwt(saved);
    const target = validOpsRoute(location.pathname) ? location.pathname : '/companies';
    void run(() => load(target, saved));
  }, []);

  const submit =
    (fn: (data: Record<string, string>) => Promise<void>) => (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
      void run(() => fn(d));
    };

  if (!jwt)
    return (
      <main className="company ops-theme login">
        <Factors
          submit={submit}
          run={run}
          busy={busy}
          error={error}
          clearError={() => setError('')}
          call={call}
          done={async (accessToken) => {
            try {
              sessionStorage.setItem(OPS_SESSION_KEY, accessToken);
            } catch {
              /* 仅内存 */
            }
            setJwt(accessToken);
            const target = validOpsRoute(location.pathname) ? location.pathname : '/companies';
            await load(target, accessToken);
          }}
        />
      </main>
    );

  const c = detail,
    newCompany = page === '/companies/new',
    pool = page === '/models';

  const parsedCreditVal = Math.max(0, Number(creditAmountInput) || 0);
  const topupFen = Math.round(parsedCreditVal * 100);

  const license = (
    <>
      <div className="c-field">
        <label htmlFor="ops-seats">总席位</label>
        <input
          id="ops-seats"
          className="c-input"
          type="number"
          min="1"
          required
          name="seats"
          defaultValue={newCompany ? '' : c?.seats_limit}
        />
      </div>
      <div className="c-field">
        <label htmlFor="ops-exp">到期日</label>
        <input
          id="ops-exp"
          className="c-input"
          type="date"
          name="expiresAt"
          defaultValue={newCompany ? '' : (c?.expires_at ?? '')}
        />
      </div>
      <div className="c-field" style={{ justifyContent: 'flex-end' }}>
        <label className="c-check">
          <input type="checkbox" name="psi" defaultChecked={newCompany || c?.psi} />
          <span>进销存与财务套件</span>
        </label>
      </div>
    </>
  );

  const headerTitle =
    page === '/overview'
      ? '平台总览'
      : pool
        ? '平台模型'
        : page === '/governance'
          ? '平台治理'
          : page === '/operators'
            ? '运营账号'
            : '企业客户';

  const visibleLedger = ledger.filter((l) => {
    if (ledgerType && l.entry_type !== ledgerType) return false;
    if (ledgerSearch.trim() && !l.ref_no.toLowerCase().includes(ledgerSearch.trim().toLowerCase()))
      return false;
    const day = l.created_at.slice(0, 10);
    if (ledgerFrom && day < ledgerFrom) return false;
    if (ledgerTo && day > ledgerTo) return false;
    return true;
  });

  return (
    <div className="company ops-theme">
      <aside>
        <BrandMark label="EvoWork Ops" />
        <div className="aside-org">
          <div className="aside-org-name">
            {me ? (opsRoleLabels[me.role] ?? me.role) : 'INTERNAL OPS'}
          </div>
          <div className="aside-org-sub">{me?.email ?? '平台内部运营后台'}</div>
        </div>
        <button aria-current={page === '/overview'} onClick={() => go('/overview')}>
          <Icon name="overview" />
          <span>平台总览</span>
        </button>
        <button aria-current={page.startsWith('/companies')} onClick={() => go('/companies')}>
          <Icon name="members" />
          <span>企业客户</span>
        </button>
        {me?.role === 'super_ops' && (
          <>
            <button aria-current={pool} onClick={() => go('/models')}>
              <Icon name="models" />
              <span>平台模型</span>
            </button>
            <button aria-current={page === '/governance'} onClick={() => go('/governance')}>
              <Icon name="shield" />
              <span>平台治理</span>
            </button>
            <button aria-current={page === '/operators'} onClick={() => go('/operators')}>
              <Icon name="members" />
              <span>运营账号</span>
            </button>
          </>
        )}
      </aside>

      <main>
        <div className="ops-strip">
          <span>内部运营环境 · 所有入账、欠费、状态停用、模型与运营账号变更均记录审计日志</span>
          <span>INTERNAL OPS</span>
        </div>
        <header>
          <strong>{headerTitle}</strong>
          <div className="c-row">
            {page === '/companies' && (
              <button
                type="button"
                className="c-btn c-btn-primary c-btn-sm"
                onClick={() => go('/companies/new')}
              >
                ＋ 新建公司
              </button>
            )}
            <button
              type="button"
              className="c-btn c-btn-ghost c-btn-sm"
              onClick={() => setChangePwdOpen(true)}
            >
              修改密码
            </button>
            <button
              type="button"
              className="c-btn c-btn-ghost c-btn-sm"
              onClick={() => {
                try {
                  sessionStorage.removeItem(OPS_SESSION_KEY);
                } catch {
                  /* 仅内存 */
                }
                setJwt('');
                setMe(undefined);
                location.replace('/');
              }}
            >
              退出登录
            </button>
          </div>
        </header>

        <div className="content" key={page}>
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

          {page === '/overview' ? (
            <Overview rows={ranking} summary={overviewSummary} go={go} />
          ) : page === '/operators' ? (
            <OperatorsPanel
              me={me}
              operators={operators}
              busy={busy}
              call={call}
              run={run}
              reload={() => load('/operators')}
            />
          ) : page === '/governance' ? (
            gov && (
              <Governance
                key={gov.events[0]?.id}
                data={gov}
                save={(body) =>
                  void run(async () => {
                    await call(page, 'PUT', body);
                    await load(page);
                  })
                }
              />
            )
          ) : page === '/companies' ? (
            <section className="card">
              <div className="c-row">
                <input
                  className="c-input c-input-sm c-input-inline"
                  type="search"
                  placeholder="搜索公司名称"
                  onChange={(e) => setSearch(e.target.value)}
                  value={search}
                />
                <select
                  className="c-select c-input-sm c-input-inline"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="">全部状态</option>
                  {Object.entries(statuses).map(([k, v]) => (
                    <option value={k} key={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              {!companies.length ? (
                <div className="c-empty">尚未开通企业客户</div>
              ) : (
                <div className="c-table-wrap">
                  <table className="c-table">
                    <thead>
                      <tr>
                        <th>公司</th>
                        <th>行业</th>
                        <th className="c-ta-c">状态</th>
                        <th className="c-ta-r">已分配席位</th>
                        <th className="c-ta-r">可用积分</th>
                        <th>到期日</th>
                        <th className="c-ta-c">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {companies
                        .filter(
                          (r) =>
                            r.name.toLowerCase().includes(search.trim().toLowerCase()) &&
                            (!filter || r.status === filter),
                        )
                        .map((r) => (
                          <tr key={r.id}>
                            <td>
                              <strong>{r.name}</strong>
                            </td>
                            <td>{r.industry_code.endsWith('mfg') ? '眼镜制造' : '通用贸易'}</td>
                            <td className="c-ta-c">
                              <StatusBadge dot tone={statusTone[r.status] ?? 'neutral'}>
                                {statuses[r.status] ?? r.status}
                              </StatusBadge>
                            </td>
                            <td className="c-ta-r">
                              {r.seats_used} / {r.seats_limit}
                            </td>
                            <td className="c-ta-r">
                              {Number(r.available).toLocaleString()}{' '}
                              {Number(r.loss_credits) > 0 && (
                                <StatusBadge tone="danger">
                                  损耗 {Number(r.loss_credits).toLocaleString()}
                                </StatusBadge>
                              )}
                            </td>
                            <td className="c-mono">{r.expires_at ?? '长期'}</td>
                            <td className="c-ta-c">
                              <button
                                type="button"
                                className="c-btn c-btn-sm"
                                onClick={() => go('/companies/' + r.id)}
                              >
                                管理
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : pool ? (
            <div className="c-dual">
              <div className="c-stack">
                <form
                  className="card"
                  onSubmit={submit(async (d) => {
                    await call(page, 'PUT', { defaultModel: d.model || null });
                    await load(page);
                  })}
                >
                  <div className="c-card-hd">
                    <h2>平台默认模型</h2>
                  </div>
                  <div className="c-field">
                    <label htmlFor="ops-def-model">默认文本模型</label>
                    <select
                      id="ops-def-model"
                      className="c-select"
                      key={defaultModel}
                      name="model"
                      defaultValue={defaultModel}
                    >
                      <option value="">按目录顺序</option>
                      {models
                        .filter((m) => m.enabled && m.kind === 'text')
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.display_name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="c-row">
                    <button className="c-btn c-btn-primary c-btn-sm" disabled={busy}>
                      保存默认模型
                    </button>
                  </div>
                </form>

                <form
                  className="card"
                  onSubmit={submit(async (d) => {
                    await call(page, 'PUT', { personalFree: Number(d.free) });
                    await load(page);
                  })}
                >
                  <div className="c-card-hd">
                    <h2>个人空间免费额度</h2>
                  </div>
                  <div className="c-field">
                    <label htmlFor="ops-free">个人空间每月补至（积分）</label>
                    <input
                      id="ops-free"
                      className="c-input"
                      required
                      type="number"
                      min="0"
                      name="free"
                      defaultValue={free}
                    />
                  </div>
                  <div className="c-row">
                    <button className="c-btn c-btn-primary c-btn-sm" disabled={busy}>
                      保存额度
                    </button>
                  </div>
                </form>
              </div>

              <section className="card">
                <div className="c-card-hd">
                  <h2>托管模型池</h2>
                  <button
                    type="button"
                    className="c-btn c-btn-primary c-btn-sm"
                    onClick={() => openModelDrawer(undefined)}
                  >
                    ＋ 新增模型
                  </button>
                </div>
                <div className="c-table-wrap">
                  <table className="c-table">
                    <thead>
                      <tr>
                        <th>模型</th>
                        <th>协议</th>
                        <th className="c-ta-c">状态</th>
                        <th className="c-ta-c">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {models.map((m) => (
                        <tr key={m.id}>
                          <td>
                            <strong>{m.display_name}</strong>
                            <div className="c-muted c-mono">{m.id}</div>
                          </td>
                          <td>{m.provider}</td>
                          <td className="c-ta-c">
                            <StatusBadge tone={m.enabled ? 'success' : 'neutral'}>
                              {m.enabled ? '已启用' : '停用'}
                            </StatusBadge>
                          </td>
                          <td className="c-ta-c">
                            <div className="c-row" style={{ justifyContent: 'center' }}>
                              <button
                                type="button"
                                className="c-btn c-btn-sm"
                                onClick={() => openModelDrawer(m)}
                              >
                                编辑
                              </button>
                              <button
                                type="button"
                                className="c-btn c-btn-danger-ghost c-btn-sm"
                                disabled={busy}
                                onClick={() => setDeletingModel(m)}
                              >
                                删除
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          ) : (
            <>
              <div className="c-spread">
                <div className="c-row">
                  <h1>{newCompany ? '新建公司' : c?.name}</h1>
                  {!newCompany && c && (
                    <>
                      <StatusBadge dot tone={statusTone[c.status] ?? 'neutral'}>
                        {statuses[c.status] ?? c.status}
                      </StatusBadge>
                      {c.arrears && <StatusBadge tone="danger">欠费</StatusBadge>}
                    </>
                  )}
                </div>
                <button type="button" className="c-btn c-btn-sm" onClick={() => go('/companies')}>
                  返回公司列表
                </button>
              </div>

              {!newCompany && c && Number(c.loss_credits) > 0 && (
                <div className="c-banner c-banner-danger" role="alert">
                  <strong>超额结算预警</strong>：平台累计承担{' '}
                  {Number(c.loss_credits).toLocaleString()} 积分，请核对用量与预占配置。
                </div>
              )}

              {!newCompany && c && (
                <section className="card">
                  <div className="c-spread">
                    <div>
                      已分配席位{' '}
                      <strong>
                        {c.seats_used} / {c.seats_limit}
                      </strong>{' '}
                      · 可用积分 <strong>{Number(c.available).toLocaleString()}</strong> · 预占{' '}
                      <strong>{Number(c.reserved).toLocaleString()}</strong>
                    </div>
                    <div className="c-row">
                      <button
                        type="button"
                        className="c-btn c-btn-primary c-btn-sm"
                        onClick={() => {
                          setPayment('topup');
                          setCreditAmountInput('100');
                          setCreditRefNo('');
                          setCreditModalOpen(true);
                        }}
                      >
                        积分入账 / 充值
                      </button>
                      <button
                        type="button"
                        className="c-btn c-btn-sm"
                        onClick={() => setArrearsModalOpen(true)}
                      >
                        {c.arrears ? '确认结清' : '标记欠费'}
                      </button>
                      <button
                        type="button"
                        className="c-btn c-btn-danger-ghost c-btn-sm"
                        onClick={() => {
                          setNextStatus(c.status === 'trial' ? 'active' : c.status);
                          setStatusModalOpen(true);
                        }}
                      >
                        变更状态…
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {!newCompany && c && (invitation || !hasActivatedAdmin) && (
                <section className="card">
                  <div className="c-card-hd">
                    <h2>首位管理员邀请</h2>
                    {!hasActivatedAdmin &&
                      (!invitation ||
                        invitation.state === 'expired' ||
                        invitation.state === 'revoked') && (
                        <button
                          type="button"
                          className="c-btn c-btn-primary c-btn-sm"
                          disabled={busy}
                          onClick={() => {
                            setError('');
                            setReissueChannel(smsInvites ? 'sms' : 'email');
                            setReissueKey(crypto.randomUUID());
                            setReissueDrawerOpen(true);
                          }}
                        >
                          重新签发首位管理员邀请
                        </button>
                      )}
                  </div>
                  <div className="c-row">
                    <span>
                      {invitation ? (
                        <>
                          {invitationLabels[invitation.state]} ·{' '}
                          {invitation.channel === 'sms' ? '手机短信' : '邮箱'}
                          {invitation.delivery ? ' · ' + deliveryLabels[invitation.delivery] : ''}
                        </>
                      ) : (
                        '尚无有效首发管理员邀请'
                      )}
                    </span>
                    {invitation?.state === 'pending' &&
                      [
                        ...(invitation.channel === 'sms' && !smsInvites ? [] : ['resend']),
                        'revoke',
                        ...(invitation.channel === 'sms' && invitation.delivery === 'accepted'
                          ? ['query']
                          : []),
                      ].map((action) => (
                        <button
                          type="button"
                          key={action}
                          className={
                            action === 'revoke'
                              ? 'c-btn c-btn-danger-ghost c-btn-sm'
                              : 'c-btn c-btn-sm'
                          }
                          disabled={busy}
                          onClick={() => {
                            if (action === 'revoke') {
                              setRevokeInviteOpen(true);
                              return;
                            }
                            void run(async () => {
                              await call(
                                page + '/invitations/' + invitation.id + '/' + action,
                                'POST',
                                {},
                              );
                              await load(page);
                            });
                          }}
                        >
                          {action === 'resend'
                            ? '重发邀请'
                            : action === 'revoke'
                              ? '撤销邀请'
                              : '查询回执'}
                        </button>
                      ))}
                  </div>
                </section>
              )}
              <form
                className="card"
                onSubmit={submit(async (d) => {
                  const p = {
                    ...d,
                    seats: Number(d.seats),
                    psi: !!d.psi,
                    expiresAt: d.expiresAt || null,
                    initialCredits: Number(d.initialCredits || 0),
                  };
                  if (newCompany) {
                    const data = await call('/companies', 'POST', {
                      ...p,
                      channel,
                      requestKey: key,
                      email: d.email || undefined,
                    });
                    await load('/companies/' + data.id);
                  } else {
                    await call(page + '/entitlements', 'PUT', p);
                    await load(page);
                  }
                })}
              >
                <div className="c-card-hd">
                  <h2>公司与订阅权益</h2>
                </div>
                <div className="c-grid-3">
                  {newCompany && (
                    <>
                      <div className="c-field">
                        <label htmlFor="nc-name">公司名称</label>
                        <input id="nc-name" className="c-input" name="name" required />
                      </div>
                      <div className="c-field">
                        <label htmlFor="nc-ind">行业</label>
                        <select id="nc-ind" className="c-select" name="industry">
                          <option value="industry.eyewear-mfg">眼镜制造</option>
                          <option value="industry.general-psi">通用贸易</option>
                        </select>
                      </div>
                      <div className="c-field">
                        <label htmlFor="nc-channel">邀请渠道</label>
                        <select
                          id="nc-channel"
                          className="c-select"
                          value={channel}
                          onChange={(e) => pick(e.target.value)}
                        >
                          {smsInvites && <option value="sms">手机短信</option>}
                          <option value="email">邮箱</option>
                        </select>
                      </div>
                      <div className="c-field">
                        <label htmlFor="nc-admin-name">首位管理员姓名</label>
                        <input
                          id="nc-admin-name"
                          name="memberName"
                          className="c-input"
                          required
                          maxLength={60}
                        />
                      </div>
                      {channel === 'sms' && (
                        <div className="c-field">
                          <label htmlFor="nc-admin-phone">首位管理员手机号</label>
                          <input
                            id="nc-admin-phone"
                            name="phone"
                            type="tel"
                            className="c-input"
                            placeholder="中国内地 +86"
                            required
                          />
                        </div>
                      )}
                      <div className="c-field">
                        <label htmlFor="nc-email">
                          首位管理员邮箱{channel === 'sms' ? '（选填，仅作联系）' : ''}
                        </label>
                        <input
                          id="nc-email"
                          className="c-input"
                          type="email"
                          name="email"
                          required={channel === 'email'}
                        />
                      </div>
                      <div className="c-field">
                        <label htmlFor="nc-credits">初始赠分</label>
                        <input
                          id="nc-credits"
                          className="c-input"
                          type="number"
                          name="initialCredits"
                          min="0"
                        />
                      </div>
                    </>
                  )}
                  {license}
                </div>
                <div className="c-row">
                  <button
                    className="c-btn c-btn-primary c-btn-sm"
                    disabled={busy}
                    aria-busy={busy || undefined}
                  >
                    {newCompany ? '开户并发送邀请' : '保存权益'}
                  </button>
                </div>
              </form>

              {!newCompany && c && (
                <section className="card">
                  <div className="c-card-hd">
                    <div>
                      <h2>积分流水 · {visibleLedger.length}</h2>
                      <span className="c-muted">1 元 = 100 积分</span>
                    </div>
                    <div className="c-row">
                      <select
                        className="c-select c-input-sm c-input-inline"
                        aria-label="流水类型"
                        value={ledgerType}
                        onChange={(e) => setLedgerType(e.target.value)}
                      >
                        <option value="">全部类型</option>
                        <option value="topup">线下充值</option>
                        <option value="grant">赠分</option>
                        <option value="adjust">调减</option>
                      </select>
                      <input
                        className="c-input c-input-sm c-input-inline"
                        type="search"
                        placeholder="搜索单号"
                        aria-label="搜索单号"
                        value={ledgerSearch}
                        onChange={(e) => setLedgerSearch(e.target.value)}
                      />
                      <input
                        className="c-input c-input-sm c-input-inline"
                        type="date"
                        aria-label="开始日期"
                        value={ledgerFrom}
                        onChange={(e) => setLedgerFrom(e.target.value)}
                      />
                      <input
                        className="c-input c-input-sm c-input-inline"
                        type="date"
                        aria-label="结束日期"
                        value={ledgerTo}
                        onChange={(e) => setLedgerTo(e.target.value)}
                      />
                      <button
                        type="button"
                        className="c-btn c-btn-sm"
                        disabled={!visibleLedger.length}
                        onClick={() =>
                          exportCsvFile(
                            `ledger-${c.name}.csv`,
                            ['时间', '类型', '单号', '收款金额（元）', '积分变动'],
                            visibleLedger.map((l) => [
                              new Date(l.created_at).toISOString(),
                              types[l.entry_type] ?? l.entry_type,
                              l.ref_no,
                              (Number(l.paid_amount_fen) / 100).toFixed(2),
                              l.credit_delta,
                            ]),
                          )
                        }
                      >
                        导出 CSV
                      </button>
                    </div>
                  </div>
                  {!visibleLedger.length ? (
                    <div className="c-empty">暂无匹配的积分流水</div>
                  ) : (
                    <div className="c-table-wrap">
                      <table className="c-table">
                        <thead>
                          <tr>
                            <th>时间</th>
                            <th>类型</th>
                            <th>单号</th>
                            <th className="c-ta-r">收款金额</th>
                            <th className="c-ta-r">积分变动</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleLedger.map((l) => (
                            <tr key={l.ref_no}>
                              <td className="c-mono">
                                {new Date(l.created_at).toLocaleString('zh-CN')}
                              </td>
                              <td>{types[l.entry_type] ?? l.entry_type}</td>
                              <td className="c-mono">{l.ref_no}</td>
                              <td className="c-ta-r">
                                ¥{(Number(l.paid_amount_fen) / 100).toFixed(2)}
                              </td>
                              <td className="c-ta-r">
                                <strong>{Number(l.credit_delta).toLocaleString()}</strong>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </main>

      {/* ─────────── SlideDrawer：新增 / 编辑托管模型 ─────────── */}
      <SlideDrawer
        open={modelDrawerOpen}
        title={editing ? `编辑模型 · ${editing.display_name}` : '新增托管模型'}
        onClose={() => {
          setModelDrawerOpen(false);
          setEditing(undefined);
        }}
      >
        <form
          key={editing?.id ?? 'new'}
          className="c-stack"
          onSubmit={submit(async (d) => {
            await call('/models', 'PUT', {
              ...d,
              kind,
              enabled: !!d.enabled,
              prices: Object.fromEntries(pricingUnits.map((k) => [k, d[k]])),
            });
            await load('/models');
          })}
        >
          <div className="c-grid-2">
            <div className="c-field">
              <label htmlFor="om-id">模型标识</label>
              <input
                id="om-id"
                className="c-input"
                name="id"
                defaultValue={editing?.id}
                required
                readOnly={!!editing}
              />
            </div>
            <div className="c-field">
              <label htmlFor="om-name">名称</label>
              <input
                id="om-name"
                className="c-input"
                name="displayName"
                defaultValue={editing?.display_name}
                required
              />
            </div>
            <div className="c-field">
              <label htmlFor="om-kind">类型</label>
              <select
                id="om-kind"
                className="c-select"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                disabled={!!editing}
              >
                {Object.keys(units).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </div>
            <div className="c-field">
              <label htmlFor="om-provider">服务商协议</label>
              <select
                id="om-provider"
                className="c-select"
                key={kind}
                name="provider"
                defaultValue={editing?.provider}
                required
              >
                {(kind === 'text'
                  ? ['deepseek', 'moonshot', 'zhipu', 'openai', 'private']
                  : kind === 'video'
                    ? ['ark-seedance']
                    : ['ark-seedream', 'openai-images']
                ).map((provider) => (
                  <option key={provider}>{provider}</option>
                ))}
              </select>
            </div>
            <div className="c-field">
              <label htmlFor="om-up">上游模型</label>
              <input
                id="om-up"
                className="c-input"
                name="upstreamModel"
                value={modelUpstream}
                onChange={(e) => setModelUpstream(e.target.value)}
                required
              />
            </div>
            <div className="c-field">
              <label htmlFor="om-round">每次结算取整</label>
              <select
                id="om-round"
                className="c-select"
                required
                name="rounding"
                defaultValue={editing?.rounding ?? ''}
              >
                <option value="">请选择</option>
                <option value="ceil">向上取整</option>
                <option value="floor">向下取整</option>
                <option value="half_up">四舍五入</option>
              </select>
            </div>
          </div>
          <div className="c-field">
            <label htmlFor="om-url">服务地址</label>
            <input
              id="om-url"
              className="c-input"
              name="baseUrl"
              type="url"
              value={modelBaseUrl}
              onChange={(e) => {
                setModelBaseUrl(e.target.value);
                setProbeState(null);
              }}
              required
            />
          </div>
          <div className="c-field">
            <label htmlFor="om-key">API Key</label>
            <input
              id="om-key"
              className="c-input"
              type="password"
              name="apiKey"
              value={modelApiKey}
              onChange={(e) => {
                setModelApiKey(e.target.value);
                setProbeState(null);
              }}
              required={!editing}
              placeholder={editing ? '留空表示不修改' : '必填'}
              autoComplete="new-password"
            />
          </div>
          <div className="c-stack">
            <div className="c-row">
              <button
                type="button"
                className="c-btn c-btn-sm"
                disabled={probeBusy || busy || !modelBaseUrl.trim()}
                onClick={() => void probeUpstream()}
              >
                {probeBusy ? '探测中…' : '测试连接并拉取模型'}
              </button>
              {probeState?.ok && (
                <span className="c-muted">
                  连接成功 · {probeState.latencyMs ?? 0}ms · 拉取到 {probeState.models?.length ?? 0}{' '}
                  个上游模型
                </span>
              )}
            </div>
            {probeState && !probeState.ok && (
              <div className="c-banner c-banner-danger" role="alert">
                {probeState.message}
              </div>
            )}
            {probeState?.ok && !!probeState.models?.length && (
              <div className="c-field">
                <label htmlFor="om-probed-pick">从上游返回的模型中快选</label>
                <select
                  id="om-probed-pick"
                  className="c-select"
                  value={probeState.models.includes(modelUpstream) ? modelUpstream : ''}
                  onChange={(e) => {
                    if (e.target.value) setModelUpstream(e.target.value);
                  }}
                >
                  <option value="">选择以填入上游模型名称…</option>
                  {probeState.models.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div className="c-grid-2">
            {pricingUnits.map((k) => (
              <div className="c-field" key={k}>
                <label htmlFor={`om-p-${k}`}>{labels[k]}（积分）</label>
                <input
                  id={`om-p-${k}`}
                  className="c-input"
                  name={k}
                  type="number"
                  min="0"
                  step="0.00000001"
                  defaultValue={editing?.prices[k]}
                  required
                />
              </div>
            ))}
          </div>
          <label className="c-check">
            <input type="checkbox" name="enabled" defaultChecked={editing?.enabled ?? true} />
            <span>启用该模型</span>
          </label>
          <div className="c-row">
            <button
              type="button"
              className="c-btn"
              onClick={() => {
                setModelDrawerOpen(false);
                setEditing(undefined);
              }}
            >
              取消
            </button>
            <button className="c-btn c-btn-primary" disabled={busy}>
              保存模型
            </button>
          </div>
        </form>
      </SlideDrawer>

      {/* ─────────── ConfirmDialog：删除托管模型 ─────────── */}
      <ConfirmDialog
        open={deletingModel !== null}
        title={`删除模型 · ${deletingModel?.display_name ?? ''}`}
        confirmLabel="确认删除"
        busy={busy}
        onCancel={() => setDeletingModel(null)}
        onConfirm={() => {
          if (!deletingModel) return;
          void run(async () => {
            await call('/models/delete', 'POST', { id: deletingModel.id });
            setDeletingModel(null);
            await load('/models');
          });
        }}
      >
        <p style={{ margin: 0 }}>
          确认删除托管模型「<strong>{deletingModel?.display_name}</strong>」（
          <code className="c-mono">{deletingModel?.id}</code>
          ）？若已被默认配置、企业连接或计费记录引用将阻止删除，可改为停用。
        </p>
      </ConfirmDialog>

      <ChangePasswordModal
        open={changePwdOpen}
        busy={busy}
        onClose={() => setChangePwdOpen(false)}
        onSubmit={async (payload) => {
          await call('/me/password', 'POST', payload);
          setNotice('运营密码已更新');
        }}
      />

      {/* ─────────── ConfirmDialog：积分充值（按元输入 + 实时预览）─────────── */}
      <ConfirmDialog
        open={creditModalOpen && !!c}
        title={`积分入账 · ${c?.name ?? ''}`}
        confirmLabel="二次确认入账"
        tone="primary"
        busy={busy}
        onCancel={() => setCreditModalOpen(false)}
        onConfirm={() => {
          if (!creditRefNo.trim() || parsedCreditVal <= 0) {
            setError('请填写有效金额/数量和单号');
            return;
          }
          const amount = payment === 'topup' ? topupFen : Math.round(parsedCreditVal);
          void run(async () => {
            await call(page + '/credits', 'POST', {
              type: payment,
              refNo: creditRefNo.trim(),
              amount,
            });
            setCreditModalOpen(false);
            await load(page);
          });
        }}
      >
        <div className="c-field">
          <label htmlFor="oc-type">操作类型</label>
          <select
            id="oc-type"
            className="c-select"
            value={payment}
            onChange={(e) => setPayment(e.target.value)}
          >
            <option value="topup">线下充值（人民币元）</option>
            <option value="grant">赠分（积分）</option>
            <option value="adjust">调减（积分）</option>
          </select>
        </div>
        <div className="c-field">
          <label htmlFor="oc-amt">
            {payment === 'topup' ? '收款金额（人民币元）' : '积分数量'}
          </label>
          <input
            id="oc-amt"
            className="c-input"
            type="number"
            min="0.01"
            step={payment === 'topup' ? '0.01' : '1'}
            value={creditAmountInput}
            onChange={(e) => setCreditAmountInput(e.target.value)}
          />
        </div>
        <div className="c-ops-preview">
          <span className="c-muted">入账换算预览（1 元 = 100 积分）</span>
          <strong>
            {payment === 'topup'
              ? `¥${parsedCreditVal.toFixed(2)}（${topupFen.toLocaleString()} 分）→ +${topupFen.toLocaleString()} 积分`
              : `${payment === 'adjust' ? '-' : '+'}${Math.round(parsedCreditVal).toLocaleString()} 积分`}
          </strong>
        </div>
        <div className="c-field">
          <label htmlFor="oc-ref">单号（必填）</label>
          <input
            id="oc-ref"
            className="c-input"
            value={creditRefNo}
            onChange={(e) => setCreditRefNo(e.target.value)}
            placeholder="例如：PAY-20270102-01"
            required
          />
        </div>
      </ConfirmDialog>

      {/* ─────────── ConfirmDialog：欠费状态 ─────────── */}
      <ConfirmDialog
        open={arrearsModalOpen && !!c}
        title={c?.arrears ? '确认欠费结清' : '标记企业欠费'}
        confirmLabel="确认"
        busy={busy}
        onCancel={() => setArrearsModalOpen(false)}
        onConfirm={() => {
          if (!c) return;
          void run(async () => {
            await call(page + '/arrears', 'PATCH', { arrears: !c.arrears });
            setArrearsModalOpen(false);
            await load(page);
          });
        }}
      >
        <p style={{ margin: 0 }}>
          确认将「<strong>{c?.name}</strong>」标记为{c?.arrears ? '已结清' : '欠费状态'}？
        </p>
      </ConfirmDialog>

      {/* ─────────── ConfirmDialog：撤销首位管理员邀请 ─────────── */}
      <ConfirmDialog
        open={revokeInviteOpen && !!invitation}
        title="撤销首位管理员邀请"
        confirmLabel="确认撤销"
        busy={busy}
        onCancel={() => setRevokeInviteOpen(false)}
        onConfirm={() => {
          if (!invitation) return;
          void run(async () => {
            await call(page + '/invitations/' + invitation.id + '/revoke', 'POST', {});
            setRevokeInviteOpen(false);
            await load(page);
          });
        }}
      >
        <p style={{ margin: 0 }}>
          确认撤销「<strong>{c?.name}</strong>
          」的首位管理员待激活邀请？撤销后将立即释放其预占席位，可在企业详情页重新签发邀请。
        </p>
      </ConfirmDialog>

      {/* ─────────── SlideDrawer：重新签发首位管理员邀请 ─────────── */}
      <SlideDrawer
        open={reissueDrawerOpen && !!c}
        title={`重新签发首位管理员邀请 · ${c?.name ?? ''}`}
        onClose={() => {
          setError('');
          setReissueDrawerOpen(false);
        }}
      >
        <form
          className="c-stack"
          onSubmit={submit(async (d) => {
            await call(page + '/invitations', 'POST', {
              channel: reissueChannel,
              requestKey: reissueKey,
              memberName: d.memberName || undefined,
              phone: reissueChannel === 'sms' ? d.phone : undefined,
              email: d.email || undefined,
            });
            setReissueDrawerOpen(false);
            await load(page);
          })}
        >
          {error && (
            <div className="c-banner c-banner-danger" role="alert">
              {error}
            </div>
          )}
          <div className="c-field">
            <label htmlFor="ri-channel">邀请渠道</label>
            <select
              id="ri-channel"
              className="c-select"
              value={reissueChannel}
              onChange={(e) => {
                setReissueChannel(e.target.value);
                setReissueKey(crypto.randomUUID());
              }}
            >
              {smsInvites && <option value="sms">手机短信</option>}
              <option value="email">邮箱</option>
            </select>
          </div>
          <div className="c-field">
            <label htmlFor="ri-name">首位管理员姓名</label>
            <input id="ri-name" name="memberName" className="c-input" required maxLength={60} />
          </div>
          {reissueChannel === 'sms' && (
            <div className="c-field">
              <label htmlFor="ri-phone">首位管理员手机号</label>
              <input
                id="ri-phone"
                name="phone"
                type="tel"
                className="c-input"
                placeholder="中国内地 +86"
                required
              />
            </div>
          )}
          <div className="c-field">
            <label htmlFor="ri-email">
              首位管理员邮箱{reissueChannel === 'sms' ? '（选填，仅作联系）' : ''}
            </label>
            <input
              id="ri-email"
              name="email"
              type="email"
              className="c-input"
              required={reissueChannel === 'email'}
            />
          </div>
          <div className="c-row">
            <button
              type="button"
              className="c-btn"
              onClick={() => {
                setError('');
                setReissueDrawerOpen(false);
              }}
            >
              取消
            </button>
            <button className="c-btn c-btn-primary" disabled={busy}>
              签发并发送邀请
            </button>
          </div>
        </form>
      </SlideDrawer>

      {/* ─────────── ConfirmDialog：变更企业运行状态 ─────────── */}
      <ConfirmDialog
        open={statusModalOpen && !!c}
        title={`变更企业状态 · ${c?.name ?? ''}`}
        confirmLabel="确认变更"
        busy={busy}
        onCancel={() => setStatusModalOpen(false)}
        onConfirm={() => {
          void run(async () => {
            await call(page + '/status', 'PATCH', { status: nextStatus });
            setStatusModalOpen(false);
            await load(page);
          });
        }}
      >
        <div className="c-banner c-banner-danger">
          切换为「只读」或「停用」将立即影响该企业全部成员的在线会话与业务写入。
        </div>
        <div className="c-field">
          <label htmlFor="os-next">目标状态</label>
          <select
            id="os-next"
            className="c-select"
            value={nextStatus}
            onChange={(e) => setNextStatus(e.target.value)}
          >
            {Object.entries(statuses)
              .filter(([k]) => k !== 'trial')
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
        </div>
      </ConfirmDialog>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Ops />);
