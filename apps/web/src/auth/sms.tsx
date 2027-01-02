import { useEffect, useState } from 'react';
import { BrandMark } from '@evowork/industrial-ui';
type Purpose = 'invite' | 'login' | 'reset';
const label = { invite: '接受邀请', login: '验证码登录', reset: '找回密码' };
type Choice = { id: string; name: string; role?: string; tenantId?: string };
async function post(path: string, params: Record<string, unknown>) {
  const response = await fetch('/auth/v1/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message || '请稍后重试');
  return data;
}
export function SmsAuth({
  purpose,
  query,
  back,
}: {
  purpose: Purpose;
  query: URLSearchParams;
  back: () => void;
}) {
  const [phone, change] = useState(''),
    [challengeId, challenge] = useState(''),
    [seconds, wait] = useState(0);
  const [proof, grant] = useState(''),
    [choices, show] = useState<Choice[]>(),
    [selected, select] = useState<Choice>();
  const [error, warn] = useState(''),
    [busy, work] = useState(false);
  const uri = query.get('redirect_uri');
  const loginMissingClient = purpose === 'login' && !uri;
  useEffect(() => {
    if (seconds) {
      const timer = setTimeout(() => wait(seconds - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [seconds]);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    work(true);
    warn('');
    try {
      await fn();
    } catch (e) {
      warn(e instanceof Error ? e.message : '暂不可用，请稍后重试');
    } finally {
      work(false);
    }
  }
  function send() {
    return run(async () => {
      if (loginMissingClient) throw new Error('请从客户端或管理控制台重新发起登录');
      const result = await post('sms/send', { phone, purpose });
      challenge(result.challengeId);
      wait(result.retryAfter);
    });
  }
  async function authorize(item: Choice, password?: string) {
    if (!uri || !query.get('state') || query.get('code_challenge_method') !== 'S256')
      throw new Error('请从客户端重新发起登录');
    const data = await post('login', {
      proof,
      password,
      tenantId: item.id,
      space: 'company',
      redirect_uri: uri,
      device_id: query.get('device_id') ?? 'browser',
      code_challenge: query.get('code_challenge'),
    });
    const dest = new URL(uri);
    dest.searchParams.set('code', data.code);
    dest.searchParams.set('state', query.get('state')!);
    location.replace(dest.href);
  }
  async function next(fields: FormData) {
    if (!proof) {
      const data = await post('sms/verify', { purpose, challengeId, code: fields.get('code') });
      grant(data.proof);
      show(data.invitations ?? data.spaces);
      return;
    }
    const password = String(fields.get('password') ?? '');
    if (purpose === 'reset' && password !== String(fields.get('confirmPassword') ?? '')) {
      throw new Error('两次输入的新密码不一致');
    }
    if (selected && purpose === 'login') return authorize(selected, password);
    await post(purpose === 'reset' ? 'reset' : 'activate', {
      proof,
      password,
      invitationId: selected?.id,
      tenantId: selected?.tenantId,
    });
    location.replace(import.meta.env.BASE_URL + 'signin?' + query);
  }
  const passwordStep = proof && (purpose === 'reset' || selected);
  return (
    <form
      className="ew-auth-card"
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        void run(() => next(fields));
      }}
    >
      <BrandMark label="EvoWork" />
      <h1>{label[purpose]}</h1>
      {error && (
        <div role="alert" className="c-banner c-banner-danger">
          {error}
        </div>
      )}
      {!proof ? (
        <>
          <p className="c-muted">
            短信仅用于{label[purpose]}，验证码 5 分钟内有效。
            {purpose === 'reset' ? '管理员或异常号码请通过已验证邮箱或联系人工核验。' : ''}
          </p>
          {purpose === 'login' && (
            <p className="c-muted">
              已有邮箱账号？请先用邮箱和密码登录
              <a
                href={import.meta.env.BASE_URL + 'account'}
                target="_blank"
                rel="noopener noreferrer"
              >
                我的账号
              </a>
              绑定手机号，再返回此页登录。
            </p>
          )}
          {loginMissingClient && (
            <div role="status" className="c-banner c-banner-warning">
              请从 EvoWork 客户端或企业管理控制台发起短信登录。
            </div>
          )}
          <div className="ew-field">
            <label className="ew-label" htmlFor="sms-phone">
              中国内地手机号
            </label>
            <input
              id="sms-phone"
              className="ew-input"
              type="tel"
              autoComplete="tel"
              placeholder="+86"
              required
              disabled={loginMissingClient}
              value={phone}
              onChange={(e) => {
                change(e.target.value);
                challenge('');
                wait(0);
                warn('');
              }}
            />
          </div>
          <button
            type="button"
            className="ew-btn"
            data-variant="ghost"
            disabled={busy || !!seconds || !phone || loginMissingClient}
            onClick={() => void send()}
          >
            {seconds ? seconds + ' 秒后重发' : '获取验证码'}
          </button>
          {challengeId && (
            <>
              <p role="status" className="c-muted">
                符合条件的号码将收到短信。未收到请稍后重试或改用密码。
              </p>
              <div className="ew-field">
                <label className="ew-label" htmlFor="sms-code">
                  短信验证码
                </label>
                <input
                  id="sms-code"
                  key={challengeId}
                  className="ew-input"
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  required
                />
              </div>
              <button className="ew-btn" data-variant="primary" disabled={busy}>
                验证手机号
              </button>
            </>
          )}
        </>
      ) : passwordStep ? (
        <>
          <p>
            {selected?.name}{' '}
            {purpose === 'invite'
              ? '已有账号请输入原密码，新账号请设置至少 12 位、含字母和数字的密码。'
              : purpose === 'login'
                ? '进入此企业需要补验密码。'
                : '请设置至少 12 位、含字母和数字的新密码。'}
          </p>
          <div className="ew-field">
            <label className="ew-label" htmlFor="sms-pwd">
              {purpose === 'reset' ? '新密码' : '密码'}
            </label>
            <input
              id="sms-pwd"
              className="ew-input"
              name="password"
              type="password"
              required
              autoComplete={purpose === 'reset' ? 'new-password' : 'current-password'}
            />
          </div>
          {purpose === 'reset' && (
            <div className="ew-field">
              <label className="ew-label" htmlFor="sms-pwd-confirm">
                确认新密码
              </label>
              <input
                id="sms-pwd-confirm"
                className="ew-input"
                name="confirmPassword"
                type="password"
                required
                autoComplete="new-password"
              />
            </div>
          )}
          <button className="ew-btn" data-variant="primary" disabled={busy}>
            {purpose === 'reset' ? '重置密码' : purpose === 'invite' ? '确认加入' : '验证并登录'}
          </button>
          {purpose === 'login' && selected && (choices?.length ?? 0) > 1 && (
            <button
              className="ew-btn"
              data-variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => {
                select(undefined);
                warn('');
              }}
            >
              重新选择企业
            </button>
          )}
        </>
      ) : (
        <>
          <p>
            {choices?.length
              ? purpose === 'invite'
                ? '请选择要加入的企业'
                : uri
                  ? '选择工作空间'
                  : '请从客户端发起登录'
              : '暂无可用的企业或邀请，请联系管理员。'}
          </p>
          {choices?.map((item) => (
            <button
              className="ew-ws-btn"
              key={item.id}
              type="button"
              disabled={busy || (!uri && purpose === 'login')}
              onClick={() =>
                void run(async () => {
                  if (purpose === 'invite') {
                    const data = await post('sms/verify', {
                      purpose,
                      proof,
                      invitationId: item.id,
                    });
                    grant(data.proof);
                    select(item);
                  } else if (['admin', 'boss'].includes(item.role ?? '')) select(item);
                  else await authorize(item);
                })
              }
            >
              {item.name}
            </button>
          ))}
        </>
      )}
      <button className="ew-btn" data-variant="ghost" type="button" onClick={back}>
        返回密码登录
      </button>
    </form>
  );
}
