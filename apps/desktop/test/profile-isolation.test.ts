/**
 * §9.2 profile-isolation 守卫：验证双 Profile 磁盘根、SQLite/内核目录/密钥路径、
 * 跨空间路径拦截、个人专属能力门禁及切换时内存 JWT 清零。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyPath } from '@evowork/policy';
import { ACCESS_JWT_ENV } from '@evowork/gateway';
import { createAccountSession, REFRESH_SECRET } from '../src/main/account.js';
import { personalOnly, ProfileHost, profileRoot } from '../src/main/profile-host.js';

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
});
