import { PersonalAccount } from './personal-account.js';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TOKENS_CSS } from '@evowork/tokens';
import '../app.css';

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
function Auth() {
  const [msg, setMsg] = useState(''),
    [pending, setPending] = useState(false),
    [spaces, setSpaces] = useState<Space[]>();
  const [session, authorize] = useState('');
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
    <main className="ew-auth-single">
      <form
        className="ew-auth-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          const tenantId = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
          setMsg('');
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
                email: fields.get('email'),
                password: fields.get('password'),
                ...(!uri && endpoint === 'login' ? { account: true } : {}),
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
            const data = await res.json();
            if (!res.ok) throw new Error(data.error.message);
            if (data.code && uri) {
              const target = new URL(uri);
              target.searchParams.set('code', data.code);
              target.searchParams.set('state', query.get('state') ?? '');
              location.replace(target.href);
            } else if (data.spaces) {
              if (!uri && data.session) authorize(data.session);
              setSpaces(data.spaces.filter((s: Space) => !mode || mode === s.kind));
            } else if (activate) location.replace(base + 'signin?' + continuation);
            else setMsg('请查收邮箱中的确认链接。');
          } catch (error) {
            setMsg(error instanceof Error ? error.message : '请求失败');
          } finally {
            setPending(false);
          }
        }}
      >
        <strong>EvoWork</strong>
        <h1>{title}</h1>
        {activate && (
          <p>
            {action === '/invite' ? '已有账号请使用原密码，新账号请设置密码。' : '请设置密码。'}至少
            12 位，包含字母和数字。
          </p>
        )}
        <div hidden={!!spaces}>
          {!activate && (
            <label className="ew-label">
              邮箱
              <input
                name="email"
                className="ew-input"
                type="email"
                required
                autoComplete="username"
              />
            </label>
          )}
          {(activate || (!signup && !reset)) && (
            <label className="ew-label">
              密码
              <input
                name="password"
                className="ew-input"
                type="password"
                required
                autoComplete={activate ? 'new-password' : 'current-password'}
              />
            </label>
          )}
        </div>
        {spaces ? (
          <>
            {spaces.map((s) =>
              uri ? (
                <button className="ew-btn" disabled={pending} key={s.id} value={s.id}>
                  {s.name}
                </button>
              ) : (
                <p key={s.id}>
                  {s.name} · {s.kind === 'personal' ? '个人空间' : '企业成员'}
                </p>
              ),
            )}
            {!spaces.length && <p>没有可用空间，请联系管理员确认邀请与席位。</p>}
            <button className="ew-btn" type="reset" onClick={() => setSpaces(undefined)}>
              切换账号
            </button>
          </>
        ) : (
          <button disabled={pending} className="ew-btn" data-variant="primary">
            {pending ? '请稍候…' : title}
          </button>
        )}
        <div role="status">{msg}</div>
        {signup || reset || activate ? (
          <a href={base + 'signin?' + continuation}>返回登录</a>
        ) : (
          !spaces && (
            <>
              <a href={base + 'signup?' + continuation}>注册个人账号</a>
              <a href={base + 'reset'}>忘记密码</a>
            </>
          )
        )}
      </form>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Auth />);
