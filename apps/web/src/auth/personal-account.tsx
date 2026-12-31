import { useState, useEffect, useCallback } from 'react';
type Info = {
  email: string;
  alerts: boolean;
  used: string;
  available: string;
  reserved: string;
  devices: { name: string; tenant: string; device: string; issued: string; expires: string }[];
};
export function PersonalAccount({
  session,
  spaces,
  exit,
}: {
  session: string;
  spaces: { id: string; name: string; kind: string }[];
  exit: () => void;
}) {
  const [profile, set] = useState<Info>(),
    [busy, wait] = useState(false),
    [msg, notice] = useState(''),
    [mode, edit] = useState('');
  const send = useCallback(
    async (action: string, fields: Record<string, unknown> = {}) => {
      wait(true);
      notice('');
      try {
        const res = await fetch('/auth/v1/account', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ session, action, ...fields }),
        });
        const data = await res.json();
        if (res.status === 401) {
          exit();
          return;
        }
        if (!res.ok) throw new Error(data.error.message);
        if (data.signedOut || action === 'logout') {
          exit();
          return;
        }
        set(data);
        if (action !== 'read') notice('已更新');
      } catch (e) {
        if (action === 'alerts') set((p) => p && { ...p, alerts: !fields.enabled });
        notice((e as Error).message);
      } finally {
        wait(false);
      }
    },
    [session, exit],
  );
  useEffect(() => {
    void send('read');
  }, [send]);
  const close = mode === 'close';
  return (
    <main className="ew-auth-single">
      <section className="ew-auth-form">
        <strong>EvoWork</strong>
        <div className="ew-card-head">
          <h1>我的账号</h1>
          <button className="ew-btn" disabled={busy} onClick={() => void send('logout')}>
            退出登录
          </button>
        </div>
        {msg && <div role="status">{msg}</div>}
        {!profile && !busy && (
          <button className="ew-btn" onClick={exit}>
            重新登录
          </button>
        )}
        {profile && (
          <>
            <section className="ew-card">
              <h2>{profile.email}</h2>
              {spaces.map((s) => (
                <p key={s.id}>{s.kind === 'personal' ? '个人空间' : s.name + ' · 企业成员'}</p>
              ))}
              <button className="ew-btn" onClick={() => edit('password')}>
                修改密码
              </button>
            </section>
            <section className="ew-card">
              <h2>本月托管额度</h2>
              <p>
                已用 {profile.used} 积分 · 可用 {profile.available} · 预占 {profile.reserved}
              </p>
              <label>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={profile.alerts}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    set({ ...profile, alerts: enabled });
                    void send('alerts', { enabled });
                  }}
                />
                个人额度使用达到 80% 时邮件提醒我
              </label>
            </section>
            <section className="ew-card">
              <h2>已登录的设备</h2>
              {!profile.devices.length && <p>暂无已登录设备</p>}
              {profile.devices.map((r) => (
                <section key={r.tenant + '-' + r.device}>
                  <h3>
                    {r.name} · {r.device}
                  </h3>
                  <p>凭据更新于 {new Date(r.issued).toLocaleString('zh-CN')}</p>
                  <button
                    className="ew-btn"
                    disabled={busy}
                    onClick={() => {
                      if (confirm('确认吊销该设备在此空间的登录？'))
                        void send('revoke', { device: r.device, tenant: r.tenant });
                    }}
                  >
                    吊销
                  </button>
                </section>
              ))}
              <button
                className="ew-btn"
                disabled={busy}
                onClick={() => {
                  if (confirm('将退出其他设备与账号页面，确认继续？')) void send('revoke_all');
                }}
              >
                吊销其他全部设备
              </button>
            </section>
            <button className="ew-btn" onClick={() => edit('close')}>
              注销账号…
            </button>
            {mode && (
              <dialog
                className="ew-card"
                ref={(el) => {
                  if (el && !el.open) el.showModal();
                }}
                onCancel={() => edit('')}
              >
                <form
                  className="ew-auth-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fields = Object.fromEntries(new FormData(e.currentTarget));
                    if (close && !confirm('注销不可撤销，确认继续？')) return;
                    if (!close && fields.next !== fields.repeat) {
                      notice('两次密码不一致');
                      edit('');
                      return;
                    }
                    void send(mode, fields);
                    edit('');
                  }}
                >
                  <h2>{close ? '注销账号' : '修改密码'}</h2>
                  <p>
                    {close
                      ? '注销后将解除登录凭据，停用个人空间，保留去标识的账务记录。本机文件不受影响。仍在企业任职时须先办理交接。'
                      : '至少 12 位，包含字母和数字。修改后所有设备需要重新登录。'}
                  </p>
                  {close && (
                    <label>
                      确认邮箱
                      <input
                        name="email"
                        type="email"
                        autoComplete="email"
                        className="ew-input"
                        required
                      />
                    </label>
                  )}
                  <label>
                    当前密码
                    <input
                      className="ew-input"
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      required
                    />
                  </label>
                  {!close && (
                    <>
                      <label>
                        新密码
                        <input
                          className="ew-input"
                          name="next"
                          type="password"
                          minLength={12}
                          autoComplete="new-password"
                          required
                        />
                      </label>
                      <label>
                        确认新密码
                        <input
                          className="ew-input"
                          name="repeat"
                          type="password"
                          minLength={12}
                          autoComplete="new-password"
                          required
                        />
                      </label>
                    </>
                  )}
                  <button className="ew-btn" disabled={busy} data-variant="primary">
                    {close ? '确认注销' : '保存新密码'}
                  </button>
                  <button className="ew-btn" type="button" onClick={() => edit('')}>
                    取消
                  </button>
                </form>
              </dialog>
            )}
          </>
        )}
      </section>
    </main>
  );
}
