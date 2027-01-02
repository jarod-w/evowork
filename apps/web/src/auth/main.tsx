import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TOKENS_CSS } from '@evowork/tokens';
import { BrandMark, StatusBadge } from '@evowork/industrial-ui';
import '@evowork/industrial-ui/company.css';
import '../app.css';
import { SmsAuth } from './sms.js';
import { PersonalAccount } from './personal-account.js';

const style = document.createElement('style');
style.textContent = TOKENS_CSS;
document.head.append(style);

const query = new URLSearchParams(location.search);
const base = import.meta.env.BASE_URL;
const invite = new URLSearchParams(location.hash.slice(1)).get('token') ?? query.get('token');
if (invite) history.replaceState(null, '', location.pathname);
const action = '/' + location.pathname.slice(base.length);
const signup = action === '/signup',
  reset = action === '/reset',
  activate = Boolean(invite) && ['/verify', '/reset', '/invite'].includes(action);
const uri = query.get('redirect_uri');
const mode = query.get('space');

type Space = { id: string; name: string; kind: string; role: string };

const roleLabel: Record<string, string> = {
  boss: '企业负责人',
  admin: '企业管理员',
  dept_lead: '部门主管',
  finance: '财务',
  member: '企业成员',
};

function Auth() {
  const [msg, setMsg] = useState(''),
    [isError, setIsError] = useState(false),
    [pending, setPending] = useState(false),
    [spaces, setSpaces] = useState<Space[]>();
  const [sms, choose] = useState<'invite' | 'login' | 'reset' | undefined>(undefined);
  const enterprise = mode !== 'personal' && !signup && !activate;
  const [session, authorize] = useState('');
  const [status, setStatus] = useState({ codes: false, invites: false });
  useEffect(() => {
    if (!enterprise) return;
    void fetch('/auth/v1/sms/status')
      .then(async (response) => {
        if (!response.ok) return;
        const flags = await response.json();
        if (flags.codes === true && action === '/invite') choose('invite');
        setStatus({ codes: flags.codes === true, invites: flags.invites === true });
      })
      .catch(() => {
        /* 能力查询失败时保留密码与邮件入口 */
      });
  }, [enterprise]);

  if (session && spaces && !uri)
    return (
      <PersonalAccount
        session={session}
        spaces={spaces}
        exit={() => location.replace(base + 'signin')}
      />
    );

  const title = activate
    ? action === '/invite'
      ? '接受企业邀请'
      : reset
        ? '重置密码'
        : '验证邮箱'
    : signup
      ? '注册个人账号'
      : reset
        ? '找回密码'
        : spaces
          ? uri
            ? '选择工作空间'
            : '我的账号'
          : '登录 EvoWork';

  const continuation = new URLSearchParams(query);
  continuation.delete('token');

  return (
    <main className="ew-auth-split">
      <section className="ew-auth-brand" aria-hidden="true">
        <BrandMark label="EvoWork" />
        <div className="c-stack">
          <div className="ew-brandline">面向企业与个人的 AI 工作空间</div>
          <p className="ew-lede">
            个人空间与企业空间账号独立隔离，企业账套、权限策略与敏感数据保护由管理员统一管控。
          </p>
        </div>
        <div className="ew-auth-foot">多空间独立隔离 · 企业权限管控 · 全程操作审计</div>
      </section>

      <section className="ew-auth-panel">
        {sms ? (
          <SmsAuth purpose={sms} query={continuation} back={() => choose(undefined)} />
        ) : (
          <form
            className="ew-auth-card"
            onSubmit={async (e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const tenantId = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
              setMsg('');
              setIsError(false);
              setPending(true);
              try {
                const endpoint = activate
                  ? 'activate'
                  : reset
                    ? 'reset'
                    : signup
                      ? 'register'
                      : 'login';
                const res = await fetch('/auth/v1/' + endpoint, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    ...(enterprise && !reset && !String(fields.get('email')).includes('@')
                      ? { phone: fields.get('email') }
                      : { email: fields.get('email') }),
                    ...(mode ? { space: mode } : {}),
                    password: fields.get('password'),
                    ...(!uri && endpoint === 'login' && String(fields.get('email')).includes('@')
                      ? { account: true }
                      : {}),
                    token: invite,
                    ...(tenantId
                      ? {
                          tenantId,
                          redirect_uri: uri,
                          code_challenge: query.get('code_challenge'),
                          device_id: query.get('device_id') ?? 'browser',
                        }
                      : {}),
                  }),
                });
                const data = await res.json().catch(() => null);
                if (!res.ok) throw new Error(data?.error?.message || '请求失败');
                if (data.code && uri) {
                  const target = new URL(uri);
                  target.searchParams.set('code', data.code);
                  target.searchParams.set('state', query.get('state') ?? '');
                  location.replace(target.href);
                } else if (data.spaces) {
                  if (!uri && data.session) authorize(data.session);
                  setSpaces(data.spaces.filter((s: Space) => !mode || mode === s.kind));
                } else if (activate) location.replace(base + 'signin?' + continuation);
                else {
                  setIsError(false);
                  setMsg('请查收邮箱中的确认链接。');
                }
              } catch (error) {
                setIsError(true);
                setMsg(error instanceof Error ? error.message : '请求失败');
              } finally {
                setPending(false);
              }
            }}
          >
            <BrandMark label="EvoWork" />
            <h1 style={{ margin: 0 }}>{title}</h1>
            {enterprise && status.codes && !spaces && (reset || uri || status.invites) && (
              <div className="ew-auth-links">
                {reset ? (
                  <button
                    type="button"
                    className="ew-btn"
                    data-variant="ghost"
                    onClick={() => choose('reset')}
                  >
                    手机号找回密码
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="ew-btn"
                      data-variant="ghost"
                      aria-pressed="true"
                    >
                      密码登录
                    </button>
                    {uri && (
                      <button
                        type="button"
                        className="ew-btn"
                        data-variant="ghost"
                        onClick={() => choose('login')}
                      >
                        验证码登录
                      </button>
                    )}
                    {status.invites && (
                      <button
                        type="button"
                        className="ew-btn"
                        data-variant="ghost"
                        onClick={() => choose('invite')}
                      >
                        接受邀请
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {activate && (
              <p className="c-muted" style={{ margin: 0 }}>
                {action === '/invite' ? '已有账号请使用原密码，新账号请设置密码。' : '请设置密码。'}
                至少 12 位，包含字母和数字。
              </p>
            )}

            {msg && (
              <div
                className={isError ? 'c-banner c-banner-danger' : 'c-banner c-banner-info'}
                role={isError ? 'alert' : 'status'}
              >
                {msg}
              </div>
            )}

            <div className="c-stack" hidden={!!spaces}>
              {!activate && (
                <div className="ew-field">
                  <label className="ew-label" htmlFor="auth-email">
                    {enterprise && !reset ? '手机号或邮箱' : '邮箱'}
                  </label>
                  <input
                    id="auth-email"
                    name="email"
                    className="ew-input"
                    type={enterprise && !reset ? 'text' : 'email'}
                    required
                    autoComplete="username"
                  />
                </div>
              )}
              {(activate || (!signup && !reset)) && (
                <div className="ew-field">
                  <label className="ew-label" htmlFor="auth-password">
                    密码
                  </label>
                  <input
                    id="auth-password"
                    name="password"
                    className="ew-input"
                    type="password"
                    required
                    autoComplete={activate ? 'new-password' : 'current-password'}
                  />
                </div>
              )}
            </div>

            {spaces ? (
              <div className="c-stack">
                {spaces.map((s) =>
                  uri ? (
                    <button className="ew-ws-btn" disabled={pending} key={s.id} value={s.id}>
                      <div>
                        <strong>{s.name}</strong>
                        <div className="c-muted">
                          {s.kind === 'personal' ? '个人空间' : '企业空间'}
                        </div>
                      </div>
                      <StatusBadge tone={s.kind === 'personal' ? 'neutral' : 'brand'}>
                        {s.kind === 'personal' ? '个人' : (roleLabel[s.role] ?? '企业成员')}
                      </StatusBadge>
                    </button>
                  ) : (
                    <div className="ew-ws-btn" key={s.id}>
                      <strong>{s.name}</strong>
                      <StatusBadge tone={s.kind === 'personal' ? 'neutral' : 'brand'}>
                        {s.kind === 'personal' ? '个人空间' : (roleLabel[s.role] ?? '企业成员')}
                      </StatusBadge>
                    </div>
                  ),
                )}
                {!spaces.length && (
                  <p className="c-muted" style={{ margin: 0 }}>
                    没有可用空间，请联系管理员确认邀请与席位。
                  </p>
                )}
                <button
                  className="ew-btn"
                  data-variant="ghost"
                  type="reset"
                  onClick={() => {
                    setSpaces(undefined);
                    setMsg('');
                  }}
                >
                  切换账号
                </button>
              </div>
            ) : (
              <button
                disabled={pending}
                aria-busy={pending || undefined}
                className="ew-btn"
                data-variant="primary"
              >
                {pending ? '请稍候…' : title}
              </button>
            )}

            {signup || reset || activate ? (
              <div className="ew-auth-links">
                <a href={base + 'signin?' + continuation}>返回登录</a>
              </div>
            ) : (
              !spaces && (
                <div className="ew-auth-links">
                  <a href={base + 'signup?' + continuation}>注册个人账号</a>
                  <a href={base + 'reset?' + continuation}>忘记密码</a>
                </div>
              )
            )}
          </form>
        )}
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Auth />);
