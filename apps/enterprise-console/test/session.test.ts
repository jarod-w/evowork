import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, hasSavedSession, logout, restoreSession } from '../src/api.js';

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it('刷新页面用 sessionStorage 中的 refresh 换取内存 access，登出撤销服务端会话', async () => {
  sessionStorage.setItem('console-refresh', 'rt-initial');
  const calls: { url: string; body?: string | undefined; auth?: string | null | undefined }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        body: typeof init?.body === 'string' ? init.body : undefined,
        auth: headers.get('authorization'),
      });
      if (String(input) === '/v1/oauth/token') {
        const payload = JSON.parse(String(init?.body ?? '{}'));
        if (payload.grant_type === 'refresh_token') {
          return new Response(
            JSON.stringify({ accessToken: 'jwt-fresh', refreshToken: 'rt-rotated' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );

  expect(hasSavedSession()).toBe(true);
  expect(await restoreSession()).toBe(true);
  // 访问令牌不写入 sessionStorage，仅轮换 refresh
  expect(sessionStorage.getItem('console-refresh')).toBe('rt-rotated');
  expect(JSON.stringify(sessionStorage)).not.toContain('jwt-fresh');

  const res = await api<{ ok: boolean }>('/tenant/v1/overview');
  expect(res.ok).toBe(true);
  expect(calls.find((c) => c.url === '/tenant/v1/overview')?.auth).toBe('Bearer jwt-fresh');

  // 登出向后端发送 revoke 并清空 sessionStorage
  await logout();
  expect(sessionStorage.getItem('console-refresh')).toBeNull();
  expect(
    calls.some(
      (c) =>
        c.url === '/v1/oauth/token' &&
        c.body === JSON.stringify({ grant_type: 'revoke', refresh_token: 'rt-rotated' }),
    ),
  ).toBe(true);
});
