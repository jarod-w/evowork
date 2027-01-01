import { useEffect, useRef, useState } from 'react';
import { App, type EvoworkBridge } from './app.js';
import { EnterpriseShell } from './enterprise-shell/index.js';
import type { ProfileView } from '../shared/ipc.js';
export function ShellRouter({ bridge }: { bridge: EvoworkBridge }) {
  const [profile, setProfile] = useState<ProfileView>(),
    [pending, setPending] = useState(false),
    [message, setMessage] = useState('');
  const [epoch, setEpoch] = useState(0);
  const generation = useRef(0);
  async function refresh() {
    const current = ++generation.current;
    try {
      const next = await bridge.getProfile!();
      if (current === generation.current)
        setProfile((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    } catch {
      if (current === generation.current) setMessage('暂时无法读取工作空间，请重试。');
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (profile?.kind !== 'enterprise' || pending) return;
    const update = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener('focus', update);
    const timer = window.setInterval(update, 30000);
    return () => {
      window.removeEventListener('focus', update);
      window.clearInterval(timer);
    };
  }, [profile?.kind, pending]);
  async function change(target?: 'enterprise' | 'personal') {
    if (
      !window.confirm(
        '切换后会结束正在执行的任务、关闭电脑操控并断开手机连接。请先保存编辑，确定切换？',
      )
    )
      return;
    generation.current++;
    setPending(true);
    setMessage('');
    try {
      setProfile(await bridge.switchProfile!(target));
    } catch (e) {
      await refresh();
      setMessage(e instanceof Error ? e.message : '切换失败，请重新登录');
    } finally {
      setEpoch((v) => v + 1);
      setPending(false);
    }
  }
  async function act(request: () => Promise<unknown>) {
    try {
      await request();
      await refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '操作失败');
    }
  }
  return (
    <>
      {message && (
        <div className="ew-space-error" role="alert">
          {message}
          <button
            onClick={() => {
              setMessage('');
              void refresh();
            }}
          >
            重新读取
          </button>
        </div>
      )}
      {profile &&
        (profile.kind === 'enterprise' ? (
          <EnterpriseShell
            key={epoch + '.' + profile.tenantId + '.' + profile.userId}
            bridge={bridge}
            space={{ profile, pending, change, refresh, act }}
          />
        ) : (
          <App key={epoch} bridge={bridge} space={{ profile, pending, change, refresh, act }} />
        ))}
    </>
  );
}
