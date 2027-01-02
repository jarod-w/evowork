import { describe, expect, it, vi } from 'vitest';

import { generateEs256KeyPair, signAccessToken, type AccessClaims } from '@evowork/account';
import {
  computePublicKeyFingerprint,
  E2EESession,
  nodeCryptoProvider,
} from '@evowork/mobile-protocol';

import {
  DEFAULT_CLOUD_IDENTITY_ORIGIN,
  detectAndroidPushProvider,
  hermesCryptoProvider,
  MobileAuthSession,
  normalizeIdentityOrigin,
  resolveInitialIdentityOrigin,
  type SecureVaultAdapter,
} from '../src/index.js';

function createMemoryVault(): SecureVaultAdapter {
  const map = new Map<string, string>();
  return {
    async getItem(key) {
      return map.get(key);
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async deleteItem(key) {
      map.delete(key);
    },
  };
}

function makeJwt(privatePem: string, expSec: number, sub = 'user_1'): string {
  const claims: AccessClaims = {
    sub,
    tenant: 'tenant_acme',
    deviceId: 'dev_ios_1',
    aud: 'evowork-enterprise',
    position: 'general',
    data_scope: 'self',
    scope: 'gateway',
    quotaClass: 'default',
    role: 'member',
    iat: expSec - 900,
    exp: expSec,
  };
  return signAccessToken(privatePem, claims);
}

describe('MobileAuthSession (OAuth PKCE S256 + single-flight refresh + offline logout)', () => {
  it('completes PKCE authorization, persists tokens, refreshes once under concurrency, and wipes on logout', async () => {
    const keys = generateEs256KeyPair();
    const vault = createMemoryVault();
    let clockMs = 1_700_000_000_000;
    const token1 = makeJwt(keys.privatePem, Math.floor(clockMs / 1000) + 300);
    const token2 = makeJwt(keys.privatePem, Math.floor(clockMs / 1000) + 1800);

    let refreshCount = 0;
    let logoutCalled = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
      if (url.endsWith('/v1/oauth/token') && body.grant_type === 'authorization_code') {
        expect(body.code).toBe('auth_code_123');
        expect(body.code_verifier?.length).toBeGreaterThanOrEqual(40);
        return new Response(
          JSON.stringify({
            access_token: token1,
            refresh_token: 'rt_initial',
            expires_in: 300,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/oauth/token') && body.grant_type === 'refresh_token') {
        refreshCount += 1;
        expect(body.refresh_token).toBe('rt_initial');
        return new Response(
          JSON.stringify({
            access_token: token2,
            refresh_token: 'rt_rotated',
            expires_in: 1800,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/logout')) {
        logoutCalled = true;
        expect(body.refreshToken).toBe('rt_rotated');
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const auth = new MobileAuthSession({
      identityOrigin: 'https://id.evowork.cn',
      deviceId: 'dev_ios_1',
      vault,
      crypto: nodeCryptoProvider,
      fetchFn: fetchMock as unknown as typeof fetch,
      now: () => clockMs,
    });

    // 1. 生成 PKCE S256 授权 URL
    const req = auth.beginPkceAuthorization('evowork-mobile://oauth/callback');
    expect(new URL(req.authorizeUrl).pathname).toBe('/signin');
    expect(new URL(req.authorizeUrl).searchParams.get('space')).toBe('personal');
    expect(req.authorizeUrl).toContain('code_challenge_method=S256');
    expect(req.authorizeUrl).toContain('device_id=dev_ios_1');

    // 拒绝错误 state
    await expect(
      auth.completePkceCallback({ code: 'auth_code_123', state: 'wrong_state' }),
    ).rejects.toThrow('PKCE_STATE_MISMATCH');

    // 2. 完成换取并持久化
    const stored = await auth.completePkceCallback({ code: 'auth_code_123', state: req.state });
    expect(stored.accessToken).toBe(token1);
    expect(stored.sub).toBe('user_1');
    expect(stored.tenant).toBe('tenant_acme');

    // 新实例可从 SecureVaultAdapter 恢复会话
    const restored = new MobileAuthSession({
      identityOrigin: 'https://id.evowork.cn',
      deviceId: 'dev_ios_1',
      vault,
      crypto: nodeCryptoProvider,
      fetchFn: fetchMock as unknown as typeof fetch,
      now: () => clockMs,
    });
    expect((await restored.load())?.accessToken).toBe(token1);
    expect(await restored.getAccessToken()).toBe(token1);
    expect(refreshCount).toBe(0);

    // 3. 临近过期（剩余 30s < 60s skew）时并发请求共享同一次单飞刷新
    clockMs += 270_000;
    const [tA, tB, tC] = await Promise.all([
      restored.getAccessToken(),
      restored.getAccessToken(),
      restored.getAccessToken(),
    ]);
    expect(tA).toBe(token2);
    expect(tB).toBe(token2);
    expect(tC).toBe(token2);
    expect(refreshCount).toBe(1);

    // 4. 登出清空本地令牌并通知 /v1/logout
    await restored.logout();
    expect(logoutCalled).toBe(true);
    expect(restored.isSignedIn).toBe(false);
    expect(await restored.load()).toBeUndefined();
    await expect(restored.getAccessToken()).rejects.toThrow('MOBILE_AUTH_REQUIRED');
  });

  it('interoperates byte-for-byte between hermesCryptoProvider (mobile) and nodeCryptoProvider (desktop)', () => {
    const mobileKp = hermesCryptoProvider.generateX25519KeyPair();
    const desktopKp = nodeCryptoProvider.generateX25519KeyPair();

    expect(computePublicKeyFingerprint(mobileKp.publicKey, hermesCryptoProvider)).toBe(
      computePublicKeyFingerprint(mobileKp.publicKey, nodeCryptoProvider),
    );
    expect(computePublicKeyFingerprint(desktopKp.publicKey, hermesCryptoProvider)).toBe(
      computePublicKeyFingerprint(desktopKp.publicKey, nodeCryptoProvider),
    );

    const mobileSession = new E2EESession({
      sessionId: 'sess_interop',
      localRole: 'mobile',
      localDeviceId: 'dev_ios_1',
      peerDeviceId: 'dev_mac_1',
      localPrivateKey: mobileKp.privateKey,
      peerPublicKey: desktopKp.publicKey,
      crypto: hermesCryptoProvider,
    });
    const desktopSession = new E2EESession({
      sessionId: 'sess_interop',
      localRole: 'desktop',
      localDeviceId: 'dev_mac_1',
      peerDeviceId: 'dev_ios_1',
      localPrivateKey: desktopKp.privateKey,
      peerPublicKey: mobileKp.publicKey,
      crypto: nodeCryptoProvider,
    });

    const envFromMobile = mobileSession.sealMessage({
      kind: 'request',
      id: 'req_1',
      method: 'tasks.list',
      params: {},
    });
    const decOnDesktop = desktopSession.openMessage(envFromMobile);
    expect(decOnDesktop).toEqual({
      kind: 'request',
      id: 'req_1',
      method: 'tasks.list',
      params: {},
    });

    const envFromDesktop = desktopSession.sealMessage({
      kind: 'response',
      id: 'req_1',
      ok: true,
      result: { tasks: [] },
    });
    expect(mobileSession.openMessage(envFromDesktop)).toEqual({
      kind: 'response',
      id: 'req_1',
      ok: true,
      result: { tasks: [] },
    });
  });

  it('normalizes enterprise custom identity origins and enforces HTTPS on public hosts', () => {
    expect(normalizeIdentityOrigin('id.corp.example.com/v1/login')).toEqual({
      ok: true,
      origin: 'https://id.corp.example.com',
    });
    expect(normalizeIdentityOrigin('http://192.168.10.20:8788/foo')).toEqual({
      ok: true,
      origin: 'http://192.168.10.20:8788',
    });
    expect(normalizeIdentityOrigin('http://id.public.example.com').ok).toBe(false);
    expect(normalizeIdentityOrigin('https://user:pass@id.corp.example.com').ok).toBe(false);

    expect(
      resolveInitialIdentityOrigin({
        persisted: 'https://private.corp.local:8443/',
        envOrigin: 'https://env.example.com',
        configOrigin: 'https://cfg.example.com',
      }),
    ).toBe('https://private.corp.local:8443');
    expect(
      resolveInitialIdentityOrigin({
        envOrigin: 'https://env.example.com',
        configOrigin: 'https://cfg.example.com',
      }),
    ).toBe('https://env.example.com');
    expect(resolveInitialIdentityOrigin({})).toBe(DEFAULT_CLOUD_IDENTITY_ORIGIN);
  });

  it('detects domestic Android vendor push providers and falls back to FCM', () => {
    expect(detectAndroidPushProvider('HUAWEI')).toBe('huawei');
    expect(detectAndroidPushProvider('HONOR')).toBe('huawei');
    expect(detectAndroidPushProvider('Xiaomi')).toBe('xiaomi');
    expect(detectAndroidPushProvider('Redmi')).toBe('xiaomi');
    expect(detectAndroidPushProvider('OPPO')).toBe('oppo');
    expect(detectAndroidPushProvider('OnePlus')).toBe('oppo');
    expect(detectAndroidPushProvider('vivo')).toBe('vivo');
    expect(detectAndroidPushProvider('iQOO')).toBe('vivo');
    expect(detectAndroidPushProvider('Google')).toBe('fcm');
    expect(detectAndroidPushProvider('')).toBe('fcm');
  });
});

it('企业浏览器授权独立选择认证域，取消或换票失败保留个人会话', async () => {
  const vault = createMemoryVault();
  let failed = false;
  const auth = new MobileAuthSession({
    identityOrigin: DEFAULT_CLOUD_IDENTITY_ORIGIN,
    deviceId: 'mob_0123456789abcdef',
    vault,
    crypto: nodeCryptoProvider,
    fetchFn: async (url) => {
      if (failed) {
        expect(String(url)).toBe('https://auth.nucleant.cn/v1/oauth/token');
        return new Response('', { status: 403 });
      }
      return Response.json({ accessToken: 'old-access', refreshToken: 'old-refresh' });
    },
  });
  const uri = 'evowork-mobile://oauth/callback';
  const personal = auth.beginPkceAuthorization(uri);
  await auth.completePkceCallback({ state: personal.state, code: 'personal' });
  const enterprise = auth.beginPkceAuthorization(uri, 'company');
  expect(new URL(enterprise.authorizeUrl).searchParams.get('space')).toBe('company');
  expect(auth.currentSession?.accessToken).toBe('old-access');
  failed = true;
  await expect(
    auth.completePkceCallback({ code: 'failed', state: enterprise.state }),
  ).rejects.toThrow('403');
  expect(auth.currentSession?.accessToken).toBe('old-access');
});

it('logout() racing with an in-flight token refresh never resurrects the cleared session', async () => {
  const keys = generateEs256KeyPair();
  const vault = createMemoryVault();
  let clockMs = 1_700_000_000_000;
  const token1 = makeJwt(keys.privatePem, Math.floor(clockMs / 1000) + 300);
  const token2 = makeJwt(keys.privatePem, Math.floor(clockMs / 1000) + 1800);

  let resolveRefresh!: (res: Response) => void;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    if (url.endsWith('/v1/oauth/token') && body.grant_type === 'authorization_code') {
      return Response.json({ access_token: token1, refresh_token: 'rt_1', expires_in: 300 });
    }
    if (url.endsWith('/v1/oauth/token') && body.grant_type === 'refresh_token') {
      return new Promise<Response>((resolve) => {
        resolveRefresh = resolve;
      });
    }
    return Response.json({ ok: true });
  });

  const auth = new MobileAuthSession({
    identityOrigin: 'https://id.evowork.cn',
    deviceId: 'dev_ios_race',
    vault,
    crypto: nodeCryptoProvider,
    fetchFn: fetchMock as unknown as typeof fetch,
    now: () => clockMs,
  });

  const req = auth.beginPkceAuthorization('evowork-mobile://oauth/callback');
  await auth.completePkceCallback({ code: 'code_1', state: req.state });

  // Advance close to expiry so getAccessToken starts an in-flight refresh.
  clockMs += 270_000;
  const refreshPromise = auth.getAccessToken();

  // Logout happens BEFORE the refresh HTTP request resolves.
  await auth.logout();
  resolveRefresh(Response.json({ access_token: token2, refresh_token: 'rt_2', expires_in: 1800 }));

  await expect(refreshPromise).rejects.toThrow('MOBILE_AUTH_REQUIRED');
  expect(auth.isSignedIn).toBe(false);
  expect(await auth.load()).toBeUndefined();
});
