import type { ApiResult } from '../../web/src/api.js';
export type { AdminSensitivePolicyView, AdminSensitiveStats } from '../../web/src/api.js';
export { formatTime } from '../../web/src/api.js';

const redirect_uri = location.origin + '/callback';
const device_id = sessionStorage.getItem('console-device') ?? 'console-' + crypto.randomUUID();
sessionStorage.setItem('console-device', device_id);
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
const REFRESH_KEY = 'console-refresh';
let access = '',
  refresh = '';
let refreshing: Promise<void> | undefined;
function persistRefresh(token: string) {
  refresh = token;
  try {
    if (token) sessionStorage.setItem(REFRESH_KEY, token);
    else sessionStorage.removeItem(REFRESH_KEY);
  } catch {
    /* 仅内存保持 */
  }
}
export function hasSavedSession() {
  try {
    return Boolean(refresh || sessionStorage.getItem(REFRESH_KEY));
  } catch {
    return Boolean(refresh);
  }
}
export async function signin() {
  const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  );
  const state = crypto.randomUUID();
  sessionStorage.setItem('pkce', JSON.stringify({ verifier, state }));
  const auth = import.meta.env.VITE_AUTH_ORIGIN ?? 'http://127.0.0.1:5174';
  const url = new URL(auth.replace(/\/$/, '') + '/signin');
  url.search = new URLSearchParams({
    redirect_uri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    device_id,
    space: 'company',
    state,
  }).toString();
  location.assign(url);
}
async function exchange(data: unknown) {
  const res = await fetch('/v1/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    access = '';
    persistRefresh('');
    throw new Error('登录失效，请重新登录');
  }
  const tokens = await res.json();
  access = tokens.accessToken;
  persistRefresh(tokens.refreshToken);
}
export async function restoreSession() {
  let saved = refresh;
  try {
    saved = saved || sessionStorage.getItem(REFRESH_KEY) || '';
  } catch {
    /* 仅内存 */
  }
  if (!saved) return false;
  try {
    await exchange({ grant_type: 'refresh_token', refresh_token: saved });
    return true;
  } catch {
    return false;
  }
}
export async function logout() {
  let saved = refresh;
  try {
    saved = saved || sessionStorage.getItem(REFRESH_KEY) || '';
  } catch {
    /* 仅内存 */
  }
  access = '';
  persistRefresh('');
  if (saved) {
    await fetch('/v1/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'revoke', refresh_token: saved }),
    }).catch(() => undefined);
  }
  location.replace('/');
}
export async function callback() {
  const query = new URLSearchParams(location.search);
  const storage = sessionStorage.getItem('pkce');
  history.replaceState(null, '', '/');
  sessionStorage.removeItem('pkce');
  if (!storage) throw new Error('请从管理控制台重新登录');
  const pair = JSON.parse(storage);
  if (query.get('state') !== pair.state) throw new Error('登录校验失败');
  await exchange({
    grant_type: 'authorization_code',
    code: query.get('code'),
    code_verifier: pair.verifier,
    redirect_uri,
    device_id,
  });
}
export async function api<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  try {
    const fetchData = () =>
      fetch(path, {
        ...init,
        headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + access },
      });
    let res = await fetchData();
    if (res.status === 401 && refresh) {
      refreshing ??= exchange({ grant_type: 'refresh_token', refresh_token: refresh }).finally(
        () => {
          refreshing = undefined;
        },
      );
      await refreshing;
      res = await fetchData();
    }
    if (res.ok && res.headers.get('content-type')?.startsWith('text/event-stream'))
      return { ok: true, data: (await res.text()) as T };
    const data = await res.json().catch(() => null);
    return res.ok
      ? { ok: true, data }
      : {
          ok: false,
          error: data?.error ?? { message: `请求失败（HTTP ${res.status}）`, code: 'failed' },
          status: res.status,
        };
  } catch {
    return {
      ok: false,
      error: { message: '请求失败，请检查网络或重新登录', code: 'failed' },
      status: 503,
    };
  }
}
export async function request<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET') {
  const result = await api<T>('/tenant/v1/' + path, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}
