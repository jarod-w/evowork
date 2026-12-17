/**
 * 「载入中 / 出错 / 有数据」三态的加载钩子。
 *
 * 写成一个钩子而不是每处 `useEffect + setState`，是因为散着写的时候
 * **失败会被静默吞掉**：管理端原先六个请求里有四个 `if (out.ok) setX(...)`，
 * 失败那一支什么也不做，于是表格就是空的 —— 而"空"和"没加载出来"
 * 在界面上长得一模一样，管理员分不出是没人，还是服务挂了。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import type { ApiResult } from './api.js';
import type { AsyncState } from './components.js';

export function useAsync<T>(
  load: () => Promise<ApiResult<T>>,
  deps: readonly unknown[] = [],
): { state: AsyncState<T>; reload: () => void; set: (data: T) => void } {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  const alive = useRef(true);
  // 依赖数组按值展开给 useCallback；load 本身每次渲染都是新函数，不能进依赖
  const ref = useRef(load);
  ref.current = load;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(() => {
    setState({ status: 'loading' });
    void ref.current().then((out) => {
      if (!alive.current) return;
      setState(
        out.ok
          ? { status: 'ready', data: out.data }
          : { status: 'error', message: out.error.message },
      );
    });
    // deps 由调用方给（`useAsync(load, [blocked])`），刻意不做静态依赖校验
  }, deps);

  useEffect(run, [run]);

  const set = useCallback((data: T) => setState({ status: 'ready', data }), []);
  return { state, reload: run, set };
}

export function useRetryMessage(deadline?: number): string | undefined {
  const [, tick] = useState(0);
  const left = deadline ? Math.ceil((deadline - Date.now()) / 1000) : 0;
  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [left > 0, deadline]);
  if (left <= 0) return undefined;
  const minutes = Math.floor(left / 60);
  const duration = minutes ? `${minutes} 分 ${left % 60} 秒` : `${left} 秒`;
  return `请求过于频繁，请在 ${duration}后重试。`;
}

/**
 * 「这个动作正在提交吗」。
 *
 * 每个会写数据的按钮都要用它：不禁用的话点三次就是三次签发，
 * 而签发策略包是不可重复的动作。
 */
export function useAction(retryKey?: string): {
  retryMessage: string | undefined;
  busy: boolean;
  error: string | undefined;
  run: <T>(fn: () => Promise<ApiResult<T>>, onOk?: (data: T) => void) => Promise<boolean>;
  clearError: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  // Keep deadlines in this form only. Switching back to a limited address restores its timer.
  const [deadlines, setDeadlines] = useState(() => new Map<string, number>());
  const retryMessage = useRetryMessage(retryKey ? deadlines.get(retryKey) : undefined);

  const run = useCallback(
    async <T>(fn: () => Promise<ApiResult<T>>, onOk?: (data: T) => void) => {
      if (retryKey && (deadlines.get(retryKey) ?? 0) > Date.now()) return false;
      setBusy(true);
      setError(undefined);
      const out = await fn();
      setBusy(false);
      if (!out.ok) {
        if (retryKey && out.status === 429 && out.error.retryAt) {
          const now = Date.now();
          const retryAt = out.error.retryAt;
          setDeadlines((previous) => {
            const next = new Map([...previous].filter(([, at]) => at > now));
            return next.set(retryKey, retryAt);
          });
        } else setError(out.error.message);
        return false;
      }
      onOk?.(out.data);
      return true;
    },
    [retryKey, deadlines],
  );

  return {
    busy,
    retryMessage,
    error: retryMessage ?? error,
    run,
    clearError: () => setError(undefined),
  };
}
