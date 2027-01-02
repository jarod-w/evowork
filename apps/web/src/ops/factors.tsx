import { useEffect, useState } from 'react';
import { BrandMark } from '@evowork/industrial-ui';
type Step = {
  loginId: string;
  factors: string[];
  mask?: string;
  challengeId?: string;
  retryAfter?: number;
  accessToken?: string;
};
export function Factors({
  submit,
  busy,
  error,
  done,
  call,
}: {
  submit: (
    fn: (data: Record<string, string>) => Promise<void>,
  ) => React.FormEventHandler<HTMLFormElement>;
  busy: boolean;
  error: string;
  done: (token: string) => Promise<void>;
  call: (path: string, method: string, body: unknown) => Promise<Step>;
}) {
  const [step, advance] = useState<Step>(),
    [sms, useSms] = useState(false),
    [bind, binding] = useState(false),
    [seconds, wait] = useState(0),
    [message, show] = useState('');
  useEffect(() => {
    if (seconds) {
      const timer = setTimeout(() => wait(seconds - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [seconds]);
  const reset = () => {
    advance(undefined);
    useSms(false);
    binding(false);
  };
  return (
    <form
      onSubmit={submit(async (d) => {
        show('');
        if (bind && step) {
          await call('/login/bind/verify', 'POST', { challengeId: step.challengeId, code: d.code });
          reset();
          show('绑定成功，请重新登录');
          return;
        }
        if (step && sms && !d.code) {
          const result = await call('/login/sms', 'POST', { loginId: step.loginId });
          advance({ ...step, challengeId: result.challengeId! });
          wait(result.retryAfter ?? 60);
          return;
        }
        const params = step
          ? sms
            ? { loginId: step.loginId, factor: 'sms', code: d.code, challengeId: step.challengeId }
            : { loginId: step.loginId, otp: d.otp }
          : d.email?.includes('@')
            ? d
            : { ...d, email: undefined, phone: d.email };
        const result = await call(bind ? '/login/bind' : '/login', 'POST', params);
        if (result.accessToken) await done(result.accessToken);
        else {
          advance(result);
          useSms(bind || result.factors.includes('sms'));
          if (bind) wait(result.retryAfter ?? 60);
        }
      })}
    >
      <BrandMark label="EvoWork Ops" />
      <h1>平台运营后台</h1>
      {!step && (
        <>
          <label className="c-field">
            运营邮箱或已绑定手机号
            <input className="c-input" name="email" autoComplete="username" required />
          </label>
          <label className="c-field">
            密码
            <input
              className="c-input"
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </label>
          {bind && (
            <label className="c-field">
              首次绑定手机号
              <input type="tel" className="c-input" name="newPhone" required />
            </label>
          )}
        </>
      )}
      {step && !bind && step.factors.includes('sms') && (
        <label className="c-field">
          验证方式
          <select
            className="c-select"
            value={sms ? 'sms' : 'totp'}
            onChange={(e) => useSms(e.target.value === 'sms')}
          >
            <option value="sms">短信 · {step.mask}</option>
            <option value="totp">身份验证器</option>
          </select>
        </label>
      )}
      {((step && !sms) || (bind && !step)) && (
        <label className="c-field">
          身份验证器动态验证码
          <input
            name="otp"
            className="c-input"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            required
          />
        </label>
      )}
      {step && sms && step.challengeId && (
        <label className="c-field">
          {bind ? '绑定' : '登录'}短信验证码
          <input
            key={step.challengeId}
            name="code"
            className="c-input"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            required
          />
        </label>
      )}
      {error && (
        <div className="c-banner c-banner-danger" role="alert">
          {error}
        </div>
      )}
      {message && <p role="status">{message}</p>}
      <button
        className="c-btn c-btn-primary"
        disabled={busy || !!(seconds && sms && !step?.challengeId)}
      >
        {bind
          ? step
            ? '确认绑定'
            : '验证并发送绑定短信'
          : step && sms && !step.challengeId
            ? '发送登录验证码'
            : '登录'}
      </button>
      {step && sms && step.challengeId && (
        <button
          className="c-btn"
          type="button"
          disabled={!!seconds || busy}
          onClick={() =>
            bind
              ? reset()
              : advance({
                  loginId: step.loginId,
                  factors: step.factors,
                  ...(step.mask ? { mask: step.mask } : {}),
                })
          }
        >
          {seconds ? seconds + ' 秒后重试' : bind ? '重新绑定' : '重新获取'}
        </button>
      )}
      <button
        className="c-btn"
        type="button"
        onClick={() => (step || bind ? reset() : binding(true))}
      >
        {step || bind ? '返回登录' : '普通运营 / 客服首次绑定手机'}
      </button>
    </form>
  );
}
