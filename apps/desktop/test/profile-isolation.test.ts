/**
 * §9.2 profile-isolation 守卫：验证双 Profile 磁盘根、SQLite/内核目录/密钥路径、
 * 跨空间路径拦截、个人专属能力门禁及切换时内存 JWT 清零。
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { signAccessToken, type PublicJwk } from '@evowork/account';
import { classifyPath } from '@evowork/policy';
import { ACCESS_JWT_ENV } from '@evowork/gateway';
import { createAccountSession, REFRESH_SECRET } from '../src/main/account.js';
import {
  personalOnly,
  ProfileHost,
  profileRoot,
  readProfileState,
  resumeCachedCompany,
  writeProfileState,
} from '../src/main/profile-host.js';
import { createSecretStore, type SafeStorageLike } from '../src/main/secret-store.js';

describe('§9.2 双 Profile 隔离守卫', () => {
  it('个人与企业磁盘根、evowork.db、内核目录与 secrets.bin 零交集且受跨空间路径保护', () => {
    const base = mkdtempSync(join(tmpdir(), 'ew-prof-iso-'));
    try {
      const personal = profileRoot(base, { kind: 'personal' });
      const entA = profileRoot(base, {
        kind: 'enterprise',
        tenantId: 'tenant-a',
        userId: 'user-1',
        company: 'A 公司',
        manager: false,
        entitledApps: [],
        grantedApps: [],
        pauses: [],
      });
      const entB = profileRoot(base, {
        kind: 'enterprise',
        tenantId: 'tenant-b',
        userId: 'user-1',
        company: 'B 公司',
        manager: false,
        entitledApps: [],
        grantedApps: [],
        pauses: [],
      });

      const roots = [personal, entA, entB];
      expect(new Set(roots).size).toBe(3);
      for (const file of ['evowork.db', 'secrets.bin', 'codex']) {
        expect(new Set(roots.map((r) => join(r, file))).size).toBe(3);
      }

      // 在企业 A 空间内访问个人或其他企业空间目录一律 hard-block 拦截
      for (const access of ['read', 'write'] as const) {
        expect(
          classifyPath(
            join(personal, 'evowork.db'),
            { home: base, workspaceRoot: join(entA, 'work'), evoworkDataDir: entA },
            access,
          ).verdict,
        ).toBe('hard-block');
        expect(
          classifyPath(
            join(entB, 'secrets.bin'),
            { home: base, workspaceRoot: join(entA, 'work'), evoworkDataDir: entA },
            access,
          ).verdict,
        ).toBe('hard-block');
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('企业态封禁个人 BYOK、媒体自定义与手机配对动作', () => {
    for (const action of [
      'saveProviderKey',
      'addCustomModel',
      'setSecretFallback',
      'startMobilePairing',
      'saveImageSettings',
      'saveVideoSettings',
    ]) {
      expect(personalOnly.has(action)).toBe(true);
    }
  });

  it('切换 Profile 销毁账号会话后内存 JWT 与托管模型列表彻底清零', async () => {
    const vaultMap = new Map<string, string>([[REFRESH_SECRET, 'rt-keep']]);
    const session = createAccountSession({
      vault: {
        get: (k) => vaultMap.get(k),
        set: (k, v) => {
          vaultMap.set(k, v);
          return true;
        },
        remove: (k) => vaultMap.delete(k),
      },
      readFlag: () => undefined,
      writeFlag: () => undefined,
      openExternal: async () => undefined,
      identityOrigin: 'https://id.example.com',
      webOrigin: 'https://web.example.com',
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/v1/oauth/token')) {
          return new Response(
            JSON.stringify({
              accessToken: 'hdr.eyJyb2xlIjoibWVtYmVyIn0.sig',
              refreshToken: 'rt-next',
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }) as typeof fetch,
    });
    await session.restore();
    expect(session.gatewayInject()[ACCESS_JWT_ENV]).toBe('hdr.eyJyb2xlIjoibWVtYmVyIn0.sig');

    const host = new ProfileHost();
    await host.switch(
      async () => {
        throw new Error('should not login when switching to personal');
      },
      async () => {
        session.dispose();
      },
      async () => undefined,
      'personal',
    );
    expect(session.gatewayInject()).toEqual({});
    expect(session.accessToken()).toBeUndefined();
  });

  it('记住上次模式：读写 profile-state.json 并拦截非法租户标识', () => {
    const base = mkdtempSync(join(tmpdir(), 'ew-prof-state-'));
    try {
      expect(readProfileState(base)).toEqual({ lastMode: 'personal' });
      const saved = {
        lastMode: 'enterprise' as const,
        lastEnterprise: {
          tenantId: 'tenant-1',
          userId: 'user-1',
          company: '明视眼镜',
          deviceId: 'dev-1',
        },
      };
      writeProfileState(base, saved);
      expect(readProfileState(base)).toEqual(saved);

      // 篡改含路径穿越的 tenantId 时回退个人模式
      writeFileSync(
        join(base, 'profile-state.json'),
        JSON.stringify({
          lastMode: 'enterprise',
          lastEnterprise: { tenantId: '../evil', userId: 'u', company: 'X', deviceId: 'd' },
        }),
      );
      expect(readProfileState(base)).toEqual({ lastMode: 'personal' });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('复用已登录企业加密票据静默换票并轮换 refresh，钥匙串不可用时拒绝读取明文', async () => {
    const base = mkdtempSync(join(tmpdir(), 'ew-prof-resume-'));
    const configDir = join(base, 'config');
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, 'account.json'),
      JSON.stringify({
        webOrigin: 'https://account.example.com',
        identityOrigin: 'https://account.example.com',
        company: {
          webOrigin: 'https://auth.example.com',
          identityOrigin: 'https://auth.example.com',
        },
      }),
    );
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const jwk: PublicJwk = {
      ...(publicKey.export({ format: 'jwk' }) as Record<string, string>),
      kid: 'resume-k1',
      alg: 'ES256',
      use: 'sig',
    } as PublicJwk;
    const iat = Math.floor(Date.now() / 1000);
    const accessToken = signAccessToken(
      privatePem,
      {
        sub: 'user-1',
        tenant: 'tenant-1',
        deviceId: 'dev-1',
        role: 'boss',
        position: 'boss',
        data_scope: 'all',
        aud: 'evowork-enterprise',
        quotaClass: 'default',
        scope: 'gateway',
        iat,
        exp: iat + 900,
      },
      'resume-k1',
    );
    const safeStorage: SafeStorageLike = {
      isEncryptionAvailable: () => true,
      encryptString: (text) => Buffer.from('enc:' + text, 'utf8'),
      decryptString: (buf) => buf.toString('utf8').replace(/^enc:/, ''),
    };
    const saved = {
      tenantId: 'tenant-1',
      userId: 'user-1',
      company: '明视眼镜',
      deviceId: 'dev-1',
    };
    try {
      const entDir = profileRoot(base, {
        kind: 'enterprise',
        ...saved,
        manager: true,
        entitledApps: [],
        grantedApps: [],
        pauses: [],
      });
      mkdirSync(entDir, { recursive: true });
      const store = createSecretStore({
        encryptedPath: join(entDir, 'secrets.bin'),
        plaintextPath: join(entDir, 'secrets.plain.json'),
        safeStorage,
        allowPlaintext: false,
        platform: 'darwin',
      });
      expect(store.set(REFRESH_SECRET, 'rt-old')).toBe(true);

      const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === 'https://auth.example.com/v1/oauth/token') {
          expect(JSON.parse(String(init?.body))).toEqual({
            grant_type: 'refresh_token',
            refresh_token: 'rt-old',
          });
          return new Response(JSON.stringify({ accessToken, refreshToken: 'rt-rotated' }), {
            status: 200,
          });
        }
        if (url === 'https://auth.example.com/v1/jwks') {
          return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
        }
        if (url === 'https://auth.example.com/tenant/v1/me') {
          return new Response(
            JSON.stringify({
              tenantId: 'tenant-1',
              userId: 'user-1',
              companyName: '明视眼镜',
              roleCode: 'boss',
              entitledApps: ['psi.sales-quote'],
              grantedApps: [{ appId: 'psi.sales-quote', level: 'operate' }],
              pauses: [],
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch;

      // 无系统钥匙串时拒绝静默复用
      expect(
        await resumeCachedCompany({
          root: base,
          saved,
          configDir,
          safeStorage: undefined,
          platform: 'darwin',
          fetchFn,
        }),
      ).toBeUndefined();

      // 有加密钥匙串时免浏览器完成静默换票并落盘轮换后的 refresh
      const resumed = await resumeCachedCompany({
        root: base,
        saved,
        configDir,
        safeStorage,
        platform: 'darwin',
        fetchFn,
      });
      expect(resumed?.profile.company).toBe('明视眼镜');
      expect(resumed?.refresh).toBe('rt-rotated');
      expect(resumed?.deviceId).toBe('dev-1');
      expect(
        createSecretStore({
          encryptedPath: join(entDir, 'secrets.bin'),
          plaintextPath: join(entDir, 'secrets.plain.json'),
          safeStorage,
          allowPlaintext: false,
          platform: 'darwin',
        }).toEnv()[REFRESH_SECRET],
      ).toBe('rt-rotated');
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
