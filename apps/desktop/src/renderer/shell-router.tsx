import { useEffect, useRef, useState } from 'react';
import { App, type EvoworkBridge } from './app.js';
import { EnterpriseShell } from './enterprise-shell/index.js';
import type { ProfileSwitchBusyView, ProfileView } from '../shared/ipc.js';

export function describeSwitchGuard(
  busy: ProfileSwitchBusyView | undefined,
  hasUnsavedDraft: boolean,
): string | null {
  const items: string[] = [];
  if (busy && busy.runningTasks > 0) items.push(`${busy.runningTasks} 个执行中任务`);
  if (busy?.computerUseActive) items.push('电脑操控');
  if (busy?.mobileConnected) items.push('手机连接');
  if (hasUnsavedDraft) items.push('输入框未发送草稿');
  if (items.length === 0) return null;
  return `当前存在${items.join('、')}。切换工作空间会中止执行中的任务并断开当前空间连接，确定切换？`;
}

function hasUnsavedComposerDraft(): boolean {
  if (typeof document === 'undefined') return false;
  for (const el of document.querySelectorAll('textarea')) {
    if (el.value.trim().length > 0) return true;
  }
  return false;
}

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
      if (current === generation.current) {
        setProfile((prev) => {
          if (prev?.kind !== 'enterprise') return prev;
          const next = { ...prev };
          delete next.businessHistoryKey;
          return next;
        });
        setMessage('暂时无法读取工作空间，请重试。');
      }
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (profile?.kind !== 'enterprise' || pending) return;
    let polling = false;
    const update = () => {
      if (!document.hidden && !polling) {
        polling = true;
        void refresh().finally(() => {
          polling = false;
        });
      }
    };
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    const timer = window.setInterval(update, 5000);
    return () => {
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
      window.clearInterval(timer);
    };
  }, [profile?.kind, pending]);
  async function change(target?: 'enterprise' | 'personal') {
    let latest = profile;
    try {
      latest = await bridge.getProfile!();
    } catch {
      /* 沿用最近状态做切换前守卫判断 */
    }
    const warning = describeSwitchGuard(latest?.switchBusy, hasUnsavedComposerDraft());
    if (warning && !window.confirm(warning)) return;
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
