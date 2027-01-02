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
  run,
  busy,
  error,
  clearError,
  done,
  call,
}: {
  submit: (
    fn: (data: Record<string, string>) => Promise<void>,
  ) => React.FormEventHandler<HTMLFormElement>;
  run: (fn: () => Promise<void>) => Promise<void>;
  busy: boolean;
  error: string;
  clearError: () => void;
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
    wait(0);
    show('');
    clearError();
  };
  const sendLoginSms = async (current: Step) => {
    const result = await call('/login/sms', 'POST', { loginId: current.loginId });
    advance({ ...current, challengeId: result.challengeId! });
    wait(result.retryAfter ?? 60);
  };
  return (
    <form
      onSubmit={submit(async (d) => {
        show('');
        try {
          if (bind && step) {
            await call('/login/bind/verify', 'POST', {
              challengeId: step.challengeId,
              code: d.code,
            });
            reset();
            show('绑定成功，请重新登录');
            return;
          }
          if (step && sms && !d.code) {
            await sendLoginSms(step);
            return;
          }
          const params = step
            ? sms
              ? {
                  loginId: step.loginId,
                  factor: 'sms',
                  code: d.code,
                  challengeId: step.challengeId,
                }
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
        } catch (e) {
          if (step && e instanceof Error && e.message.includes('重新登录')) {
            advance(undefined);
            wait(0);
          }
          throw e;
        }
      })}
    >
      <BrandMark label="EvoWork Ops" />
      <h1>平台运营后台</h1>
      {!step && (
        <>
          <div className="c-field">
            <label htmlFor="ops-login-id">运营邮箱或已绑定手机号</label>
            <input
              id="ops-login-id"
              className="c-input"
              name="email"
              autoComplete="username"
              required
            />
          </div>
          <div className="c-field">
            <label htmlFor="ops-login-pwd">密码</label>
            <input
              id="ops-login-pwd"
              className="c-input"
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </div>
          {bind && (
            <div className="c-field">
              <label htmlFor="ops-bind-phone">首次绑定手机号</label>
              <input id="ops-bind-phone" type="tel" className="c-input" name="newPhone" required />
            </div>
          )}
        </>
      )}
      {step && !bind && step.factors.includes('sms') && (
        <div className="c-field">
          <label htmlFor="ops-factor">验证方式</label>
          <select
            id="ops-factor"
            className="c-select"
            value={sms ? 'sms' : 'totp'}
            onChange={(e) => {
              useSms(e.target.value === 'sms');
              clearError();
            }}
          >
            <option value="sms">短信 · {step.mask}</option>
            <option value="totp">身份验证器</option>
          </select>
        </div>
      )}
      {((step && !sms) || (bind && !step)) && (
        <div className="c-field">
          <label htmlFor="ops-totp">身份验证器动态验证码</label>
          <input
            id="ops-totp"
            name="otp"
            className="c-input"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            required
          />
        </div>
      )}
      {step && sms && step.challengeId && (
        <div className="c-field">
          <label htmlFor="ops-sms-code">{bind ? '绑定' : '登录'}短信验证码</label>
          <input
            id="ops-sms-code"
            key={step.challengeId}
            name="code"
            className="c-input"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            required
          />
        </div>
      )}
      {error && (
        <div className="c-banner c-banner-danger" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="c-banner c-banner-success" role="status">
          {message}
        </div>
      )}
      <button
        className="c-btn c-btn-primary"
        disabled={busy || !!(seconds && sms && !step?.challengeId)}
      >
        {bind
          ? step
            ? '确认绑定'
            : '验证并发送绑定短信'
          : step && sms && !step.challengeId
            ? seconds
              ? seconds + ' 秒后重发'
              : '发送登录验证码'
            : '登录'}
      </button>
      {step && sms && step.challengeId && (
        <button
          className="c-btn"
          type="button"
          disabled={!!seconds || busy}
          onClick={() => {
            if (bind) {
              advance(undefined);
              wait(0);
              show('');
              clearError();
            } else {
              void run(async () => {
                try {
                  await sendLoginSms(step);
                } catch (e) {
                  if (e instanceof Error && e.message.includes('重新登录')) {
                    advance(undefined);
                    wait(0);
                  }
                  throw e;
                }
              });
            }
          }}
        >
          {seconds ? seconds + ' 秒后重试' : bind ? '重新绑定' : '重新获取'}
        </button>
      )}
      <button
        className="c-btn"
        type="button"
        onClick={() => {
          if (step || bind) reset();
          else {
            clearError();
            show('');
            binding(true);
          }
        }}
      >
        {step || bind ? '返回登录' : '普通运营 / 客服首次绑定手机'}
      </button>
    </form>
  );
}
