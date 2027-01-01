import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { TOKENS_CSS } from '@evowork/tokens';
import '@evowork/industrial-ui/company.css';
import { Overview, Governance, type Ranking, type Data } from './panels.js';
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
const types: Record<string, string> = { topup: '线下充值', grant: '赠分', adjust: '调减' };
const units: Record<string, string[]> = {
  text: ['token_in', 'token_cached', 'token_out'],
  image: ['image'],
  video: ['video_second'],
  tts: ['tts_char'],
};
const OPS_SESSION_KEY = 'ops-session';
const validOpsRoute = (p: string) =>
  /^\/(?:overview|governance|models|companies(?:\/(?:new|[a-f0-9-]{36}))?)$/.test(p);
const labels: Record<string, string> = {
  token_in: '输入 Token',
  token_cached: '缓存 Token',
  token_out: '输出 Token',
  image: '每张图片',
  video_second: '视频每秒',
  tts_char: '语音每字',
};
function Ops() {
  const [ranking, rank] = useState<Ranking[]>([]),
    [gov, manage] = useState<Data>(),
    [defaultModel, choose] = useState('');
  const [jwt, setJwt] = useState(''),
    [page, setPage] = useState('/companies'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]),
    [detail, setDetail] = useState<Company>(),
    [ledger, setLedger] = useState<Entry[]>([]);
  const [models, setModels] = useState<Model[]>([]),
    [free, setFree] = useState(''),
    [kind, setKind] = useState('text'),
    [editing, setEditing] = useState<Model>();
  const pricingUnits =
    kind === 'video' && editing?.prices.token_out !== undefined ? ['token_out'] : units[kind]!;
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState(''),
    [payment, setPayment] = useState('topup');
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
    const data = await res.json();
    if (!res.ok) throw new Error(data.error.message);
    return data;
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }
  async function load(path: string, auth = jwt) {
    if (path !== '/companies/new') {
      const data = await call(path, 'GET', undefined, auth);
      if (data.ranking) rank(data.ranking);
      if (data.channels) manage(data);
      if (data.companies) setCompanies(data.companies);
      if (data.company) {
        setDetail(data.company);
        setLedger(data.ledger);
      }
      if (data.models) {
        setModels(data.models);
        setFree(data.personalFree);
        choose(data.defaultModel ?? '');
        setEditing(undefined);
        setKind('text');
      }
    }
    setPage(path);
    history.replaceState(null, '', path);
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
      <main className="company login">
        <form
          onSubmit={submit(async (d) => {
            const { accessToken } = await call('/login', 'POST', d);
            try {
              sessionStorage.setItem(OPS_SESSION_KEY, accessToken);
            } catch {
              /* 仅内存 */
            }
            setJwt(accessToken);
            const target = validOpsRoute(location.pathname) ? location.pathname : '/companies';
            await load(target, accessToken);
          })}
        >
          <b className="brand">EvoWork</b>
          <h1>运营平台</h1>
          <label>
            运营邮箱
            <input type="email" name="email" required />
          </label>
          <label>
            密码
            <input type="password" name="password" required />
          </label>
          <label>
            动态验证码
            <input name="otp" autoComplete="one-time-code" pattern="[0-9]{6}" required />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            登录
          </button>
        </form>
      </main>
    );
  const c = detail,
    newCompany = page === '/companies/new',
    pool = page === '/models';
  const license = (
    <>
      <label>
        总席位
        <input
          type="number"
          min="1"
          required
          name="seats"
          defaultValue={newCompany ? '' : c?.seats_limit}
        />
      </label>
      <label>
        到期日
        <input
          type="date"
          name="expiresAt"
          defaultValue={newCompany ? '' : (c?.expires_at ?? '')}
        />
      </label>
      <label>
        <input type="checkbox" name="psi" defaultChecked={newCompany || c?.psi} />
        进销存与财务套件
      </label>
    </>
  );
  return (
    <div className="company">
      <aside>
        <b className="brand">EvoWork</b>
        <small>运营平台</small>
        <button aria-current={page === '/overview'} onClick={() => go('/overview')}>
          平台总览
        </button>
        <button aria-current={page.startsWith('/companies')} onClick={() => go('/companies')}>
          企业客户
        </button>
        <button aria-current={pool} onClick={() => go('/models')}>
          平台模型
        </button>
        <button aria-current={page === '/governance'} onClick={() => go('/governance')}>
          平台治理
        </button>
      </aside>
      <main>
        <header>
          <b>运营平台</b>
          <button
            onClick={() => {
              try {
                sessionStorage.removeItem(OPS_SESSION_KEY);
              } catch {
                /* 仅内存 */
              }
              setJwt('');
              location.replace('/');
            }}
          >
            退出登录
          </button>
        </header>
        <div className="content" key={page}>
          {error && <p role="alert">{error}</p>}
          {page === '/overview' ? (
            <Overview rows={ranking} go={go} />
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
            <>
              <div className="spread">
                <h1>企业客户</h1>
                <button className="primary" onClick={() => go('/companies/new')}>
                  ＋ 新建公司
                </button>
              </div>
              <section className="card">
                <div className="row">
                  <input
                    type="search"
                    placeholder="搜索公司名称"
                    onChange={(e) => setSearch(e.target.value)}
                    value={search}
                  />
                  <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                    <option value="">全部状态</option>
                    {Object.entries(statuses).map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <table>
                  <thead>
                    <tr>
                      {['公司', '行业', '状态', '已分配席位', '可用积分', '到期日', '操作'].map(
                        (v) => (
                          <th key={v}>{v}</th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {companies
                      .filter((r) => r.name.includes(search) && (!filter || r.status === filter))
                      .map((r) => (
                        <tr key={r.id}>
                          <td>{r.name}</td>
                          <td>{r.industry_code.endsWith('mfg') ? '眼镜制造' : '通用贸易'}</td>
                          <td>{statuses[r.status]}</td>
                          <td>
                            {r.seats_used} / {r.seats_limit}
                          </td>
                          <td>
                            {r.available}
                            {Number(r.loss_credits) > 0 && (
                              <strong role="alert"> · 平台损耗 {r.loss_credits} 积分</strong>
                            )}
                          </td>
                          <td>{r.expires_at ?? '长期'}</td>
                          <td>
                            <button onClick={() => go('/companies/' + r.id)}>管理</button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                {!companies.length && <p>尚未开通企业客户</p>}
              </section>
            </>
          ) : pool ? (
            <>
              <h1>平台模型</h1>
              <form
                className="card"
                onSubmit={submit(async (d) => {
                  await call(page, 'PUT', { defaultModel: d.model || null });
                  await load(page);
                })}
              >
                <label>
                  平台默认模型
                  <select key={defaultModel} name="model" defaultValue={defaultModel}>
                    <option value="">按目录顺序</option>
                    {models
                      .filter((m) => m.enabled && m.kind === 'text')
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.display_name}
                        </option>
                      ))}
                  </select>
                </label>
                <button>保存默认模型</button>
              </form>
              <form
                className="card"
                onSubmit={submit(async (d) => {
                  await call(page, 'PUT', { personalFree: Number(d.free) });
                  await load(page);
                })}
              >
                <label>
                  个人空间每月补至（积分）
                  <input required type="number" min="0" name="free" defaultValue={free} />
                </label>
                <button disabled={busy}>保存额度</button>
              </form>
              <section className="card">
                <h2>托管模型池</h2>
                {models.map((m) => (
                  <div className="spread" key={m.id}>
                    {m.display_name} · {m.enabled ? '已启用' : '停用'}
                    <button
                      onClick={() => {
                        setEditing(m);
                        setKind(m.kind);
                      }}
                    >
                      编辑
                    </button>
                  </div>
                ))}
              </section>
              <form
                key={editing?.id ?? 'new'}
                className="card"
                onSubmit={submit(async (d) => {
                  await call(page, 'PUT', {
                    ...d,
                    kind,
                    enabled: !!d.enabled,
                    prices: Object.fromEntries(pricingUnits.map((k) => [k, d[k]])),
                  });
                  await load(page);
                })}
              >
                <h2>{editing ? '编辑模型' : '新增模型'}</h2>
                <div className="fields">
                  <label>
                    模型标识
                    <input name="id" defaultValue={editing?.id} required readOnly={!!editing} />
                  </label>
                  <label>
                    名称
                    <input name="displayName" defaultValue={editing?.display_name} required />
                  </label>
                  <label>
                    类型
                    <select
                      value={kind}
                      onChange={(e) => setKind(e.target.value)}
                      disabled={!!editing}
                    >
                      {Object.keys(units).map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    服务商协议
                    <select key={kind} name="provider" defaultValue={editing?.provider} required>
                      {(kind === 'text'
                        ? ['deepseek', 'moonshot', 'zhipu', 'openai', 'private']
                        : kind === 'video'
                          ? ['ark-seedance']
                          : ['ark-seedream', 'openai-images']
                      ).map((provider) => (
                        <option key={provider}>{provider}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    上游模型
                    <input name="upstreamModel" defaultValue={editing?.upstream_model} required />
                  </label>
                  <label>
                    服务地址
                    <input name="baseUrl" type="url" defaultValue={editing?.base_url} required />
                  </label>
                  <label>
                    API Key
                    <input
                      type="password"
                      name="apiKey"
                      required={!editing}
                      autoComplete="new-password"
                    />
                  </label>
                  <label>
                    每次结算取整
                    <select required name="rounding" defaultValue={editing?.rounding ?? ''}>
                      <option value="">请选择</option>
                      <option value="ceil">向上取整</option>
                      <option value="floor">向下取整</option>
                      <option value="half_up">四舍五入</option>
                    </select>
                  </label>
                  {pricingUnits.map((k) => (
                    <label key={k}>
                      {labels[k]}（积分）
                      <input
                        name={k}
                        type="number"
                        min="0"
                        step="0.00000001"
                        defaultValue={editing?.prices[k]}
                        required
                      />
                    </label>
                  ))}
                  <label>
                    <input
                      type="checkbox"
                      name="enabled"
                      defaultChecked={editing?.enabled ?? true}
                    />
                    启用
                  </label>
                </div>
                <button className="primary" disabled={busy}>
                  保存模型
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="spread">
                <h1>{newCompany ? '新建公司' : c?.name}</h1>
                <button onClick={() => go('/companies')}>返回公司列表</button>
              </div>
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
                    const data = await call('/companies', 'POST', p);
                    await load('/companies/' + data.id);
                  } else {
                    await call(page + '/entitlements', 'PUT', p);
                    await load(page);
                  }
                })}
              >
                <h2>公司与订阅权益</h2>
                <div className="fields">
                  {newCompany && (
                    <>
                      <label>
                        公司名称
                        <input name="name" required />
                      </label>
                      <label>
                        行业
                        <select name="industry">
                          <option value="industry.eyewear-mfg">眼镜制造</option>
                          <option value="industry.general-psi">通用贸易</option>
                        </select>
                      </label>
                      <label>
                        首位管理员邮箱
                        <input type="email" name="email" required />
                      </label>
                      <label>
                        初始赠分
                        <input type="number" name="initialCredits" min="0" />
                      </label>
                    </>
                  )}
                  {license}
                </div>
                <button className="primary" disabled={busy}>
                  {newCompany ? '开户并发送邀请' : '保存权益'}
                </button>
              </form>
              {!newCompany && c && (
                <>
                  <div className="card">
                    <div className="spread">
                      {Number(c.loss_credits) > 0 && (
                        <p role="alert">
                          超额结算预警 · 平台累计承担 {c.loss_credits} 积分，请核对用量与预占配置。
                        </p>
                      )}
                      已分配席位 {c.seats_used} / {c.seats_limit} · 可用积分 {c.available} · 预占{' '}
                      {c.reserved}
                      <button
                        type="button"
                        onClick={() => {
                          if (confirm(c.arrears ? '确认欠费已结清？' : '确认该企业存在欠费？'))
                            void run(async () => {
                              await call(page + '/arrears', 'PATCH', { arrears: !c.arrears });
                              await load(page);
                            });
                        }}
                      >
                        {c.arrears ? '确认结清' : '标记欠费'}
                      </button>
                      <select
                        value={c.status}
                        onChange={(e) => {
                          const status = e.target.value;
                          void run(async () => {
                            await call(page + '/status', 'PATCH', { status });
                            await load(page);
                          });
                        }}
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
                  </div>
                  <form
                    className="card"
                    key={ledger.length}
                    onSubmit={submit(async (d) => {
                      await call(page + '/credits', 'POST', {
                        type: payment,
                        refNo: d.refNo,
                        amount: Number(d.amount),
                      });
                      await load(page);
                    })}
                  >
                    <h2>积分账户</h2>
                    <div className="fields">
                      <label>
                        操作
                        <select value={payment} onChange={(e) => setPayment(e.target.value)}>
                          {Object.entries(types).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {payment === 'topup' ? '收款金额（人民币分）' : '积分数量'}
                        <input type="number" name="amount" min="1" required />
                      </label>
                      <label>
                        单号
                        <input name="refNo" required />
                      </label>
                      <button className="primary" disabled={busy}>
                        确认入账
                      </button>
                    </div>
                    <small>人民币 1 元兑换 100 积分，100 元请填写 10000 分。</small>
                    <table>
                      <thead>
                        <tr>
                          <th>时间</th>
                          <th>类型</th>
                          <th>单号</th>
                          <th>收款（分）</th>
                          <th>积分变动</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledger.map((l) => (
                          <tr key={l.ref_no}>
                            <td>{new Date(l.created_at).toLocaleString()}</td>
                            <td>{types[l.entry_type]}</td>
                            <td>{l.ref_no}</td>
                            <td>{l.paid_amount_fen}</td>
                            <td>{l.credit_delta}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </form>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Ops />);
