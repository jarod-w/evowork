import { useEffect, useState, type FormEvent } from 'react';

export function PhoneBinding({
  session,
  onBound,
  exit,
}: {
  session: string;
  onBound: (mask: string) => void;
  exit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!seconds) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!challenge && seconds)) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const step = challenge
      ? { action: 'bind_verify', challengeId: challenge, code: fields.get('code') }
      : { action: 'bind_send', password: fields.get('password') };
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/auth/v1/account', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session, phone, ...step }),
      });
      if (res.status === 401) return exit();
      const data = await res.json();
      if (!res.ok) throw new Error(data.error.message);
      if (challenge) {
        onBound(data.phoneMask);
      } else {
        setChallenge(data.challengeId);
        setSeconds(data.retryAfter);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作未完成，请稍后重试');
    } finally {
      setBusy(false);
    }
  }
  if (!open)
    return (
      <div className="c-spread">
        <span className="c-muted">企业登录手机号 · 未绑定</span>
        <button className="c-btn c-btn-sm" type="button" onClick={() => setOpen(true)}>
          绑定手机号
        </button>
      </div>
    );
  return (
    <form className="c-stack" onSubmit={submit}>
      <h3>绑定手机号</h3>
      <p className="c-muted">
        绑定后可用短信验证码登录已加入的企业，原邮箱和密码仍可使用。请确认号码属于本人，暂不支持自助换号。
      </p>
      <div className="c-field">
        <label htmlFor="bind-phone">中国内地手机号</label>
        <input
          id="bind-phone"
          name="phone"
          className="c-input"
          type="tel"
          autoComplete="tel"
          placeholder="+86"
          required
          maxLength={24}
          value={phone}
          disabled={busy || !!challenge}
          onChange={(e) => {
            setPhone(e.target.value);
            setError('');
          }}
        />
      </div>
      {challenge ? (
        <div key="code" className="c-field">
          <label htmlFor="bind-code">短信验证码</label>
          <input
            id="bind-code"
            className="c-input"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            disabled={busy}
          />
          <span role="status" className="c-muted">
            请输入收到的 6 位验证码，5 分钟内有效。
          </span>
        </div>
      ) : (
        <div key="password" className="c-field">
          <label htmlFor="bind-password">当前密码</label>
          <input
            id="bind-password"
            className="c-input"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            disabled={busy}
          />
        </div>
      )}
      {error && (
        <div role="alert" className="c-banner c-banner-danger">
          {error}
        </div>
      )}
      <div className="c-row">
        <button className="c-btn c-btn-primary" disabled={busy || (!challenge && seconds > 0)}>
          {challenge ? '确认绑定' : seconds ? seconds + ' 秒后重发' : '获取验证码'}
        </button>
        {challenge && (
          <button
            type="button"
            className="c-btn"
            disabled={busy}
            onClick={() => {
              setChallenge('');
              setError('');
            }}
          >
            修改号码或重新获取
          </button>
        )}
        <button
          type="button"
          className="c-btn"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            setChallenge('');
            setError('');
            setPhone('');
          }}
        >
          取消
        </button>
      </div>
    </form>
  );
}
