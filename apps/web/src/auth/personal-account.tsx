import { useState, useEffect, useCallback } from 'react';
import { BrandMark, ConfirmDialog, StatusBadge } from '@evowork/industrial-ui';

import { PhoneBinding } from './phone-binding.js';
type Info = {
  canBindPhone: boolean;
  phoneMask: string | null;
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
    [msgError, setMsgError] = useState(false),
    [mode, edit] = useState<'password' | 'close' | ''>(''),
    [modalError, setModalError] = useState(''),
    [confirmDevice, setConfirmDevice] = useState<{ device: string; tenant: string } | null>(null),
    [confirmRevokeAll, setConfirmRevokeAll] = useState(false);

  // Controlled password / close inputs so mismatch errors never discard user input
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [repPwd, setRepPwd] = useState('');
  const [closeEmail, setCloseEmail] = useState('');

  const send = useCallback(
    async (action: string, fields: Record<string, unknown> = {}) => {
      wait(true);
      notice('');
      setMsgError(false);
      try {
        const res = await fetch('/auth/v1/account', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ session, action, ...fields }),
        });
        const data = await res.json();
        if (res.status === 401) {
          exit();
          return false;
        }
        if (!res.ok) throw new Error(data.error.message);
        if (data.signedOut || action === 'logout') {
          exit();
          return true;
        }
        set(data);
        if (action !== 'read') notice('已更新');
        return true;
      } catch (e) {
        if (action === 'alerts') set((p) => p && { ...p, alerts: !fields.enabled });
        setMsgError(true);
        notice((e as Error).message);
        return false;
      } finally {
        wait(false);
      }
    },
    [session, exit],
  );

  useEffect(() => {
    void send('read');
  }, [send]);

  function openModalMode(next: 'password' | 'close') {
    setCurPwd('');
    setNewPwd('');
    setRepPwd('');
    setCloseEmail('');
    setModalError('');
    edit(next);
  }

  async function submitModal() {
    setModalError('');
    if (mode === 'password') {
      if (!curPwd) {
        setModalError('请输入当前密码。');
        return;
      }
      if (newPwd.length < 12) {
        setModalError('新密码至少 12 位，包含字母和数字。');
        return;
      }
      if (newPwd !== repPwd) {
        setModalError('两次输入的新密码不一致，请重新核对。');
        return;
      }
      const ok = await send('password', { password: curPwd, next: newPwd, repeat: repPwd });
      if (ok) edit('');
    } else if (mode === 'close') {
      if (!closeEmail.trim() || !curPwd) {
        setModalError('请输入确认邮箱与当前密码。');
        return;
      }
      const ok = await send('close', { email: closeEmail.trim(), password: curPwd });
      if (ok) edit('');
    }
  }

  const usedNum = Number(profile?.used ?? 0);
  const availNum = Number(profile?.available ?? 0);
  const totalQuota = usedNum + availNum;
  const usedPct = totalQuota > 0 ? Math.min(100, Math.round((usedNum / totalQuota) * 100)) : 0;

  return (
    <div className="ew-page">
      <header className="ew-topbar">
        <BrandMark label="EvoWork" />
        <span className="ew-grow" />
        <button
          type="button"
          className="c-btn c-btn-sm"
          disabled={busy}
          onClick={() => void send('logout')}
        >
          退出登录
        </button>
      </header>

      <main className="ew-content">
        <div className="c-spread">
          <h1 style={{ margin: 0 }}>我的账号</h1>
        </div>

        {msg && (
          <div
            className={msgError ? 'c-banner c-banner-danger' : 'c-banner c-banner-success'}
            role={msgError ? 'alert' : 'status'}
          >
            {msg}
          </div>
        )}

        {!profile && !busy && (
          <section className="ew-card">
            <div className="c-spread">
              <span>登录状态已失效，请重新登录。</span>
              <button type="button" className="c-btn c-btn-primary c-btn-sm" onClick={exit}>
                重新登录
              </button>
            </div>
          </section>
        )}

        {profile && (
          <>
            <section className="ew-card">
              <div className="c-card-hd">
                <h2 style={{ margin: 0 }}>{profile.email}</h2>
                <button
                  type="button"
                  className="c-btn c-btn-sm"
                  onClick={() => openModalMode('password')}
                >
                  修改密码
                </button>
              </div>
              <div className="c-row">
                {spaces.map((s) => (
                  <StatusBadge key={s.id} tone={s.kind === 'personal' ? 'neutral' : 'brand'}>
                    {s.kind === 'personal' ? '个人空间' : s.name + ' · 企业成员'}
                  </StatusBadge>
                ))}
              </div>
              {profile.phoneMask ? (
                <p className="c-muted">企业登录手机号 · {profile.phoneMask}</p>
              ) : (
                profile.canBindPhone && (
                  <PhoneBinding
                    session={session}
                    exit={exit}
                    onBound={(phoneMask) => {
                      set({ ...profile, phoneMask, canBindPhone: false });
                      setMsgError(false);
                      notice('手机号绑定成功，可从客户端发起短信登录。');
                    }}
                  />
                )
              )}
            </section>

            <section className="ew-card">
              <div className="c-card-hd">
                <h2 style={{ margin: 0 }}>本月托管额度</h2>
                <span className="c-muted">{usedPct}%</span>
              </div>
              <div className="c-spread">
                <span>
                  已用 <strong>{usedNum.toLocaleString()}</strong> 积分 · 可用{' '}
                  <strong>{availNum.toLocaleString()}</strong> · 预占{' '}
                  <strong>{Number(profile.reserved).toLocaleString()}</strong>
                </span>
              </div>
              <div className="c-prog-track">
                <div
                  className={usedPct >= 80 ? 'c-prog-fill warn' : 'c-prog-fill'}
                  style={{ width: `${usedPct}%` }}
                />
              </div>
              <label className="c-check">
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
                <span>个人额度使用达到 80% 时邮件提醒我</span>
              </label>
            </section>

            <section className="ew-card">
              <div className="c-card-hd">
                <h2 style={{ margin: 0 }}>已登录的设备</h2>
                {profile.devices.length > 0 && (
                  <button
                    type="button"
                    className="c-btn c-btn-danger-ghost c-btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmRevokeAll(true)}
                  >
                    吊销其他全部设备
                  </button>
                )}
              </div>
              {!profile.devices.length ? (
                <div className="c-empty">暂无已登录设备</div>
              ) : (
                <div className="c-table-wrap">
                  <table className="c-table">
                    <thead>
                      <tr>
                        <th>所属空间</th>
                        <th>设备</th>
                        <th>凭据更新时间</th>
                        <th className="c-ta-c">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profile.devices.map((r) => (
                        <tr key={r.tenant + '-' + r.device}>
                          <td>
                            <strong>{r.name}</strong>
                          </td>
                          <td className="c-mono">{r.device}</td>
                          <td className="c-mono">{new Date(r.issued).toLocaleString('zh-CN')}</td>
                          <td className="c-ta-c">
                            <button
                              type="button"
                              className="c-btn c-btn-danger-ghost c-btn-sm"
                              disabled={busy}
                              onClick={() =>
                                setConfirmDevice({ device: r.device, tenant: r.tenant })
                              }
                            >
                              吊销
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="ew-card">
              <div className="c-spread">
                <div>
                  <strong style={{ color: 'var(--danger-text)' }}>注销账号</strong>
                  <div className="c-muted">
                    注销后将解除登录凭据并停用个人空间；仍在企业任职时须先办理交接。
                  </div>
                </div>
                <button
                  type="button"
                  className="c-btn c-btn-danger-ghost c-btn-sm"
                  onClick={() => openModalMode('close')}
                >
                  注销账号…
                </button>
              </div>
            </section>
          </>
        )}
      </main>

      <ConfirmDialog
        open={confirmDevice !== null}
        title="吊销设备登录"
        confirmLabel="确认吊销"
        busy={busy}
        onCancel={() => setConfirmDevice(null)}
        onConfirm={() => {
          if (!confirmDevice) return;
          const target = confirmDevice;
          setConfirmDevice(null);
          void send('revoke', target);
        }}
      >
        <p style={{ margin: 0 }}>
          确认吊销设备 <span className="c-mono">{confirmDevice?.device}</span> 在该空间的登录？
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmRevokeAll}
        title="吊销其他全部设备"
        confirmLabel="确认吊销"
        busy={busy}
        onCancel={() => setConfirmRevokeAll(false)}
        onConfirm={() => {
          setConfirmRevokeAll(false);
          void send('revoke_all');
        }}
      >
        <p style={{ margin: 0 }}>将退出其他设备与当前账号页面以外的全部会话，确认继续？</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={mode !== ''}
        title={mode === 'close' ? '注销账号' : '修改密码'}
        confirmLabel={mode === 'close' ? '确认注销' : '保存新密码'}
        tone={mode === 'close' ? 'danger' : 'primary'}
        busy={busy}
        onCancel={() => edit('')}
        onConfirm={() => void submitModal()}
      >
        {modalError && (
          <div className="c-banner c-banner-danger" role="alert">
            {modalError}
          </div>
        )}
        <p className="c-muted" style={{ margin: 0 }}>
          {mode === 'close'
            ? '注销不可撤销。将解除登录凭据，停用个人空间，保留去标识的账务记录。本机文件不受影响。仍在企业任职时须先办理交接。'
            : '至少 12 位，包含字母和数字。修改后所有设备需要重新登录。'}
        </p>
        {mode === 'close' && (
          <div className="c-field">
            <label htmlFor="acc-close-email">确认邮箱</label>
            <input
              id="acc-close-email"
              className="c-input"
              type="email"
              autoComplete="email"
              value={closeEmail}
              onChange={(e) => setCloseEmail(e.target.value)}
            />
          </div>
        )}
        <div className="c-field">
          <label htmlFor="acc-cur-pwd">当前密码</label>
          <input
            id="acc-cur-pwd"
            className="c-input"
            type="password"
            autoComplete="current-password"
            value={curPwd}
            onChange={(e) => setCurPwd(e.target.value)}
          />
        </div>
        {mode === 'password' && (
          <>
            <div className="c-field">
              <label htmlFor="acc-new-pwd">新密码</label>
              <input
                id="acc-new-pwd"
                className="c-input"
                type="password"
                autoComplete="new-password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
              />
            </div>
            <div className="c-field">
              <label htmlFor="acc-rep-pwd">确认新密码</label>
              <input
                id="acc-rep-pwd"
                className="c-input"
                type="password"
                autoComplete="new-password"
                value={repPwd}
                onChange={(e) => setRepPwd(e.target.value)}
              />
            </div>
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
