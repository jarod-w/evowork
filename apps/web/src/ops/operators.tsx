import { useState, type FormEvent } from 'react';
import qrcode from 'qrcode-generator';
import { ConfirmDialog, SlideDrawer, StatusBadge } from '@evowork/industrial-ui';

export type OpsMe = {
  id: string;
  email: string;
  role: string;
  phoneMask: string | null;
};

export type Operator = {
  id: string;
  email: string;
  ops_role: string;
  status: string;
  phone_mask: string | null;
  phone_verified_at: string | null;
  created_at: string;
};

export type TotpReveal = {
  title: string;
  email: string;
  password?: string;
  totpSecret: string;
  otpauthUri: string;
};

export const opsRoleLabels: Record<string, string> = {
  super_ops: '超级运营',
  sales_ops: '商务运营',
  finance_ops: '财务运营',
  support_ops: '客服运营',
};

export function generateStrongPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  let out = 'Ew9!';
  for (const b of bytes) out += chars[b % chars.length];
  return out;
}

export function TotpQrSvg({ value, size = 188 }: { value: string; size?: number }) {
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4;
  const total = count + quiet * 2;
  const paths: string[] = [];
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (qr.isDark(r, c)) paths.push(`M${c + quiet} ${r + quiet}h1v1h-1z`);
    }
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label="TOTP 绑定二维码"
      shapeRendering="crispEdges"
      style={{ display: 'block', borderRadius: 'var(--r-sm)' }}
    >
      <rect width={total} height={total} fill="var(--bg-surface)" />
      <path d={paths.join('')} fill="var(--text-primary)" />
    </svg>
  );
}

export function OperatorsPanel({
  me,
  operators,
  busy,
  call,
  run,
  reload,
}: {
  me?: OpsMe | undefined;
  operators: Operator[];
  busy: boolean;
  call: (path: string, method?: string, body?: unknown) => Promise<Record<string, unknown>>;
  run: (fn: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [statusTarget, setStatusTarget] = useState<Operator | null>(null);
  const [resetPwdTarget, setResetPwdTarget] = useState<Operator | null>(null);
  const [resetPwdVal, setResetPwdVal] = useState('');
  const [resetTotpTarget, setResetTotpTarget] = useState<Operator | null>(null);
  const [unbindTarget, setUnbindTarget] = useState<Operator | null>(null);
  const [reveal, setReveal] = useState<TotpReveal | null>(null);
  const [copied, setCopied] = useState('');

  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied('');
    }
  }

  function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void run(async () => {
      const res = (await call('/operators', 'POST', {
        email: d.email,
        role: d.role,
        password: newPassword,
      })) as { email: string; totpSecret: string; otpauthUri: string };
      setCreateOpen(false);
      setReveal({
        title: '运营账号已创建（凭据仅显示一次）',
        email: res.email,
        password: newPassword,
        totpSecret: res.totpSecret,
        otpauthUri: res.otpauthUri,
      });
      setCopied('');
      setNewPassword('');
      await reload();
    });
  }

  return (
    <>
      <section className="card">
        <div className="c-card-hd">
          <div>
            <h2>平台运营账号 · {operators.length}</h2>
            <p className="c-muted">
              仅超级运营可管理运营团队账号。超级运营与财务运营强制使用身份验证器，禁止短信降级。
            </p>
          </div>
          <button
            type="button"
            className="c-btn c-btn-primary c-btn-sm"
            onClick={() => {
              setNewPassword(generateStrongPassword());
              setCreateOpen(true);
            }}
          >
            ＋ 新增运营账号
          </button>
        </div>

        <div className="c-table-wrap">
          <table className="c-table">
            <thead>
              <tr>
                <th>运营邮箱</th>
                <th>角色</th>
                <th>已绑手机（2FA）</th>
                <th className="c-ta-c">状态</th>
                <th>创建时间</th>
                <th className="c-ta-c">操作</th>
              </tr>
            </thead>
            <tbody>
              {operators.map((op) => {
                const isSelf = me?.id === op.id;
                const active = op.status === 'active';
                return (
                  <tr key={op.id}>
                    <td>
                      <strong>{op.email}</strong>
                      {isSelf && (
                        <>
                          {' '}
                          <StatusBadge tone="brand">当前账号</StatusBadge>
                        </>
                      )}
                    </td>
                    <td>
                      <StatusBadge tone={op.ops_role === 'super_ops' ? 'warning' : 'neutral'}>
                        {opsRoleLabels[op.ops_role] ?? op.ops_role}
                      </StatusBadge>
                    </td>
                    <td className="c-mono">{op.phone_mask ?? '未绑定'}</td>
                    <td className="c-ta-c">
                      <StatusBadge dot tone={active ? 'success' : 'neutral'}>
                        {active ? '启用' : '已停用'}
                      </StatusBadge>
                    </td>
                    <td className="c-mono">{new Date(op.created_at).toLocaleString('zh-CN')}</td>
                    <td className="c-ta-c">
                      <div className="c-row" style={{ justifyContent: 'center' }}>
                        <button
                          type="button"
                          className="c-btn c-btn-sm"
                          disabled={busy}
                          onClick={() => {
                            setResetPwdVal(generateStrongPassword());
                            setResetPwdTarget(op);
                          }}
                        >
                          重置密码
                        </button>
                        <button
                          type="button"
                          className="c-btn c-btn-sm"
                          disabled={busy}
                          onClick={() => setResetTotpTarget(op)}
                        >
                          重置 TOTP
                        </button>
                        {op.phone_mask && (
                          <button
                            type="button"
                            className="c-btn c-btn-sm"
                            disabled={busy}
                            onClick={() => setUnbindTarget(op)}
                          >
                            解绑手机
                          </button>
                        )}
                        {!isSelf && (
                          <button
                            type="button"
                            className={
                              active ? 'c-btn c-btn-danger-ghost c-btn-sm' : 'c-btn c-btn-sm'
                            }
                            disabled={busy}
                            onClick={() => setStatusTarget(op)}
                          >
                            {active ? '停用' : '启用'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <SlideDrawer open={createOpen} title="新增运营账号" onClose={() => setCreateOpen(false)}>
        <form className="c-stack" onSubmit={handleCreate}>
          <div className="c-field">
            <label htmlFor="op-new-email">运营邮箱</label>
            <input id="op-new-email" className="c-input" type="email" name="email" required />
          </div>
          <div className="c-field">
            <label htmlFor="op-new-role">运营角色</label>
            <select id="op-new-role" className="c-select" name="role" defaultValue="sales_ops">
              <option value="sales_ops">商务运营（企业开户与权益）</option>
              <option value="finance_ops">财务运营（充值与欠费，禁短信）</option>
              <option value="support_ops">客服运营（只读排查）</option>
              <option value="super_ops">超级运营（全权限，禁短信）</option>
            </select>
          </div>
          <div className="c-field">
            <label htmlFor="op-new-pwd">初始密码（至少 12 位，含字母与数字）</label>
            <div className="c-row">
              <input
                id="op-new-pwd"
                className="c-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={12}
              />
              <button
                type="button"
                className="c-btn c-btn-sm"
                onClick={() => setNewPassword(generateStrongPassword())}
              >
                随机生成
              </button>
            </div>
          </div>
          <p className="c-muted">创建后将一次性生成该账号的 TOTP 二维码与 Base32 密钥。</p>
          <div className="c-row">
            <button type="button" className="c-btn" onClick={() => setCreateOpen(false)}>
              取消
            </button>
            <button className="c-btn c-btn-primary" disabled={busy}>
              创建运营账号
            </button>
          </div>
        </form>
      </SlideDrawer>

      <ConfirmDialog
        open={statusTarget !== null}
        title={statusTarget?.status === 'active' ? '停用运营账号' : '启用运营账号'}
        confirmLabel={statusTarget?.status === 'active' ? '确认停用' : '确认启用'}
        tone={statusTarget?.status === 'active' ? 'danger' : 'primary'}
        busy={busy}
        onCancel={() => setStatusTarget(null)}
        onConfirm={() => {
          if (!statusTarget) return;
          const next = statusTarget.status === 'active' ? 'disabled' : 'active';
          void run(async () => {
            await call('/operators/' + statusTarget.id + '/status', 'PATCH', { status: next });
            setStatusTarget(null);
            await reload();
          });
        }}
      >
        <p style={{ margin: 0 }}>
          确认{statusTarget?.status === 'active' ? '停用' : '启用'}运营账号「
          <strong>{statusTarget?.email}</strong>」？
          {statusTarget?.status === 'active' ? '停用后其已登录令牌将立即失效。' : ''}
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={resetPwdTarget !== null}
        title={`重置密码 · ${resetPwdTarget?.email ?? ''}`}
        confirmLabel="确认重置"
        busy={busy}
        onCancel={() => setResetPwdTarget(null)}
        onConfirm={() => {
          if (!resetPwdTarget || !resetPwdVal.trim()) return;
          void run(async () => {
            await call('/operators/' + resetPwdTarget.id + '/reset-password', 'POST', {
              password: resetPwdVal,
            });
            setResetPwdTarget(null);
            await reload();
          });
        }}
      >
        <div className="c-field">
          <label htmlFor="op-reset-pwd">新密码（请妥善转交，至少 12 位含字母数字）</label>
          <div className="c-row">
            <input
              id="op-reset-pwd"
              className="c-input"
              value={resetPwdVal}
              onChange={(e) => setResetPwdVal(e.target.value)}
              required
              minLength={12}
            />
            <button
              type="button"
              className="c-btn c-btn-sm"
              onClick={() => setResetPwdVal(generateStrongPassword())}
            >
              随机生成
            </button>
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={resetTotpTarget !== null}
        title={`重置 TOTP 密钥 · ${resetTotpTarget?.email ?? ''}`}
        confirmLabel="生成新密钥"
        busy={busy}
        onCancel={() => setResetTotpTarget(null)}
        onConfirm={() => {
          if (!resetTotpTarget) return;
          const target = resetTotpTarget;
          void run(async () => {
            const res = (await call('/operators/' + target.id + '/reset-totp', 'POST', {})) as {
              totpSecret: string;
              otpauthUri: string;
            };
            setResetTotpTarget(null);
            setCopied('');
            setReveal({
              title: '已重置 TOTP 密钥（仅显示一次）',
              email: target.email,
              totpSecret: res.totpSecret,
              otpauthUri: res.otpauthUri,
            });
            await reload();
          });
        }}
      >
        <p style={{ margin: 0 }}>
          确认重置「<strong>{resetTotpTarget?.email}</strong>
          」的身份验证器密钥？原动态口令将立即作废，需扫描新二维码重新绑定。
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={unbindTarget !== null}
        title={`解绑手机号 · ${unbindTarget?.email ?? ''}`}
        confirmLabel="确认解绑"
        busy={busy}
        onCancel={() => setUnbindTarget(null)}
        onConfirm={() => {
          if (!unbindTarget) return;
          void run(async () => {
            await call('/operators/' + unbindTarget.id + '/unbind-phone', 'POST', {});
            setUnbindTarget(null);
            await reload();
          });
        }}
      >
        <p style={{ margin: 0 }}>
          确认解绑「<strong>{unbindTarget?.email}</strong>」的手机号（{unbindTarget?.phone_mask}
          ）？解绑后该账号将仅使用身份验证器登录，可重新绑定新手机号。
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={reveal !== null}
        title={reveal?.title ?? ''}
        confirmLabel="我已保存并关闭"
        tone="primary"
        onCancel={() => setReveal(null)}
        onConfirm={() => setReveal(null)}
      >
        {reveal && (
          <div className="c-stack">
            <div className="c-banner c-banner-warning">
              关闭后无法再次查看明文密钥，请立即扫码或安全转交。
            </div>
            <div className="c-spread">
              <span className="c-muted">账号</span>
              <strong>{reveal.email}</strong>
            </div>
            {reveal.password && (
              <div className="c-spread">
                <span className="c-muted">初始密码</span>
                <div className="c-row">
                  <code className="c-mono">{reveal.password}</code>
                  <button
                    type="button"
                    className="c-btn c-btn-sm"
                    onClick={() => void copy('密码', reveal.password!)}
                  >
                    复制
                  </button>
                </div>
              </div>
            )}
            <div className="c-spread">
              <span className="c-muted">Base32 密钥</span>
              <div className="c-row">
                <code className="c-mono">{reveal.totpSecret}</code>
                <button
                  type="button"
                  className="c-btn c-btn-sm"
                  onClick={() => void copy('TOTP 密钥', reveal.totpSecret)}
                >
                  复制
                </button>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--space-8) 0' }}>
              <TotpQrSvg value={reveal.otpauthUri} />
            </div>
            {copied && <div className="c-banner c-banner-success">已复制 {copied}</div>}
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}

export function ChangePasswordModal({
  open,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    currentPassword: string;
    newPassword: string;
    otp: string;
  }) => Promise<void>;
}) {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNext] = useState('');
  const [confirmPassword, setConfirm] = useState('');
  const [otp, setOtp] = useState('');
  const [localError, setLocalError] = useState('');

  const close = () => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setOtp('');
    setLocalError('');
    onClose();
  };

  return (
    <ConfirmDialog
      open={open}
      title="修改当前运营密码"
      confirmLabel="确认修改"
      tone="primary"
      busy={busy}
      onCancel={close}
      onConfirm={() => {
        setLocalError('');
        if (!currentPassword || !newPassword || !/^\d{6}$/.test(otp)) {
          setLocalError('请填写当前密码、新密码与 6 位身份验证器动态验证码');
          return;
        }
        if (newPassword !== confirmPassword) {
          setLocalError('两次输入的新密码不一致');
          return;
        }
        void onSubmit({ currentPassword, newPassword, otp })
          .then(close)
          .catch((e) => setLocalError(e instanceof Error ? e.message : '修改失败'));
      }}
    >
      {localError && (
        <div className="c-banner c-banner-danger" role="alert">
          {localError}
        </div>
      )}
      <div className="c-field">
        <label htmlFor="self-cur-pwd">当前密码</label>
        <input
          id="self-cur-pwd"
          className="c-input"
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </div>
      <div className="c-field">
        <label htmlFor="self-new-pwd">新密码（至少 12 位，含字母与数字）</label>
        <input
          id="self-new-pwd"
          className="c-input"
          type="password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNext(e.target.value)}
        />
      </div>
      <div className="c-field">
        <label htmlFor="self-cfm-pwd">确认新密码</label>
        <input
          id="self-cfm-pwd"
          className="c-input"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      <div className="c-field">
        <label htmlFor="self-otp">身份验证器动态验证码</label>
        <input
          id="self-otp"
          className="c-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={otp}
          onChange={(e) => setOtp(e.target.value)}
        />
      </div>
    </ConfirmDialog>
  );
}
