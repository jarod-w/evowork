import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';

import { generateEs256KeyPair } from '@evowork/account';
import { afterEach, describe, expect, it } from 'vitest';

import { migrateIdentityDb, openIdentityDb, type SqliteLike } from '../src/db.js';
import { createIdentityServer, type IdentityRateLimits } from '../src/http.js';
import { isTokenMail, memoryMailer } from '../src/mailer.js';
import {
  hashPassword,
  hashPasswordAsync,
  TEST_ARGON,
  verifyPassword,
  verifyPasswordAsync,
} from '../src/password.js';
import { parseMasterKey } from '../src/secret-box.js';
import { createIdentity } from '../src/service.js';

const MASTER = parseMasterKey('ef'.repeat(32));

let baseUrl = '';
let close: () => Promise<void> = async () => undefined;

async function start(options?: {
  now?: () => number;
  webOrigin?: string;
  rateLimits?: IdentityRateLimits;
}) {
  const db = openIdentityDb(':memory:');
  const keys = generateEs256KeyPair();
  const mail = memoryMailer();
  const identity = createIdentity({
    db,
    keys,
    masterKey: MASTER,
    mailer: mail,
    argon: TEST_ARGON,
    publicOrigin: 'https://account.nucleant.cn',
    ...(options?.now ? { now: options.now } : {}),
  });
  identity.bootstrap({
    email: 'admin@example.com',
    password: 'bootstrap-password-123',
    tenantName: 'default',
  });
  const server = createIdentityServer({
    identity,
    keys,
    ...(options?.webOrigin ? { webOrigin: options.webOrigin } : {}),
    ...(options?.rateLimits ? { rateLimits: options.rateLimits } : {}),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () =>
    new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  return { db, identity, mail };
}

afterEach(async () => {
  const fn = close;
  close = async () => undefined;
  await fn();
});

describe('P0 安全回归 · 多用户设备隔离', () => {
  it('两个用户即使都传 deviceId=web 也互相隔离，吊销不互踢、登录不互相解封', async () => {
    const { identity, mail } = await start();
    identity.signup({ email: 'alice@example.com', password: 'alice-password-123' });
    const aliceToken = mail.sent.find((m) => m.to === 'alice@example.com');
    if (!aliceToken || !isTokenMail(aliceToken)) throw new Error('missing alice verify');
    identity.verifyEmail(aliceToken.token);

    identity.signup({ email: 'bob@example.com', password: 'bob-password-123' });
    const bobToken = mail.sent.find((m) => m.to === 'bob@example.com');
    if (!bobToken || !isTokenMail(bobToken)) throw new Error('missing bob verify');
    identity.verifyEmail(bobToken.token);

    const alice = identity.login({
      identifier: 'alice@example.com',
      password: 'alice-password-123',
      deviceId: 'web',
    });
    const bob = identity.login({
      identifier: 'bob@example.com',
      password: 'bob-password-123',
      deviceId: 'web',
    });

    expect(identity.listDevices(alice.userId).map((d) => d.id)).toEqual(['web']);
    expect(identity.listDevices(bob.userId).map((d) => d.id)).toEqual(['web']);

    // Alice 吊销自己的 web 设备，不能影响 Bob 的 refresh
    identity.revokeDevice(alice.userId, 'web');
    expect(() => identity.refresh(alice.refreshToken)).toThrow(/过期/);
    const bobRefreshed = identity.refresh(bob.refreshToken);
    expect(bobRefreshed.accessToken).toBeTruthy();

    // Bob 再次用 web 登录，不能把 Alice 已吊销的 web 设备重新解封
    identity.login({
      identifier: 'bob@example.com',
      password: 'bob-password-123',
      deviceId: 'web',
    });
    expect(identity.listDevices(alice.userId)[0]?.revoked).toBe(true);
  });

  it('老库 devices(id PRIMARY KEY) 迁移到复合主键 (user_id, id) 后保留旧数据并支持多用户', () => {
    const raw = new DatabaseSync(':memory:');
    const db = raw as unknown as SqliteLike;
    db.exec(`
      CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE memberships (user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, tenant_id));
      CREATE TABLE quota_accounts (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, tokens_limit INTEGER NOT NULL, tokens_used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, user_id));
      CREATE TABLE quota_classes (tenant_id TEXT NOT NULL, name TEXT NOT NULL, tokens_limit INTEGER NOT NULL, PRIMARY KEY (tenant_id, name));
      CREATE TABLE tenant_settings (tenant_id TEXT PRIMARY KEY, warn_member INTEGER NOT NULL DEFAULT 1, warn_percent INTEGER NOT NULL DEFAULT 80, warn_admin INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE identity_audit (id TEXT PRIMARY KEY, at INTEGER NOT NULL, actor_user_id TEXT NOT NULL, action TEXT NOT NULL, target_user_id TEXT);
      CREATE TABLE policy_packs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, payload_json TEXT NOT NULL, signature TEXT NOT NULL, kid TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, actor_user_id TEXT NOT NULL, revoked_at INTEGER);
      CREATE TABLE devices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, last_seen_at INTEGER NOT NULL, revoked_at INTEGER);
    `);
    db.prepare(
      `INSERT INTO devices (id, user_id, name, platform, last_seen_at, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)`,
    ).run('web', 'usr_a', '浏览器', 'web', 100);

    migrateIdentityDb(db);

    db.prepare(
      `INSERT INTO devices (id, user_id, name, platform, last_seen_at, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)`,
    ).run('web', 'usr_b', '浏览器', 'web', 200);

    const rows = db.prepare(`SELECT user_id, id FROM devices ORDER BY user_id`).all() as {
      user_id: string;
      id: string;
    }[];
    expect(rows).toEqual([
      { user_id: 'usr_a', id: 'web' },
      { user_id: 'usr_b', id: 'web' },
    ]);
  });
});

describe('P0 安全回归 · 登出、Session 哈希存储与改密失效旧会话', () => {
  it('sessions 表不落明文 Cookie；POST /v1/logout 清除 Cookie 并作废 session 与 refreshToken', async () => {
    const { db } = await start({ webOrigin: 'https://account.nucleant.cn' });
    const login = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'bootstrap-password-123',
        deviceId: 'web_1',
      }),
    });
    expect(login.status).toBe(200);
    const rawCookie = login.headers.get('set-cookie')?.match(/session=([^;]+)/)?.[1] ?? '';
    expect(rawCookie.length).toBeGreaterThan(10);
    const tokens = (await login.json()) as { accessToken: string; refreshToken: string };

    // 数据库里只存哈希，不存原始 session Cookie 值
    const stored = db.prepare(`SELECT id FROM sessions`).all() as { id: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.id).not.toBe(rawCookie);

    // 登出前 Cookie 可访问 /v1/me
    const before = await fetch(`${baseUrl}/v1/me`, {
      headers: { cookie: `session=${rawCookie}` },
    });
    expect(before.status).toBe(200);

    // POST /v1/logout 同时清 Cookie、删 session、吊销 refreshToken
    const logout = await fetch(`${baseUrl}/v1/logout`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `session=${rawCookie}`,
      },
      body: JSON.stringify({ refreshToken: tokens.refreshToken }),
    });
    expect(logout.status).toBe(200);
    const clearCookie = logout.headers.get('set-cookie') ?? '';
    expect(clearCookie).toContain('session=;');
    expect(clearCookie).toContain('Max-Age=0');
    expect(clearCookie).toContain('Secure');

    // 登出后原 Cookie 与原 refreshToken 全部失效
    const afterCookie = await fetch(`${baseUrl}/v1/me`, {
      headers: { cookie: `session=${rawCookie}` },
    });
    expect(afterCookie.status).toBe(401);

    const afterRefresh = await fetch(`${baseUrl}/v1/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }),
    });
    expect(afterRefresh.status).toBe(401);
  });

  it('POST /v1/password 吊销其他设备的旧 session 与 refreshToken，并为当前端轮换新令牌', async () => {
    await start();
    const loginA = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'bootstrap-password-123',
        deviceId: 'dev_a',
      }),
    });
    const cookieA = loginA.headers.get('set-cookie')?.match(/session=([^;]+)/)?.[1] ?? '';
    const tokensA = (await loginA.json()) as { accessToken: string; refreshToken: string };

    const loginB = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'bootstrap-password-123',
        deviceId: 'dev_b',
      }),
    });
    const cookieB = loginB.headers.get('set-cookie')?.match(/session=([^;]+)/)?.[1] ?? '';
    const tokensB = (await loginB.json()) as { accessToken: string; refreshToken: string };

    const changed = await fetch(`${baseUrl}/v1/password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokensA.accessToken}`,
        cookie: `session=${cookieA}`,
      },
      body: JSON.stringify({ current: 'bootstrap-password-123', next: 'updated-password-456' }),
    });
    expect(changed.status).toBe(200);
    const rotated = (await changed.json()) as { accessToken?: string; refreshToken?: string };
    expect(rotated.accessToken).toBeTruthy();
    expect(rotated.refreshToken).toBeTruthy();

    // 旧设备 B 的 Cookie 与 refreshToken 全部作废
    expect(
      (await fetch(`${baseUrl}/v1/me`, { headers: { cookie: `session=${cookieB}` } })).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/v1/oauth/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'refresh_token',
            refresh_token: tokensB.refreshToken,
          }),
        })
      ).status,
    ).toBe(401);

    // 旧的 refreshTokenA 也已作废，轮换后的新 refreshToken 可用
    expect(
      (
        await fetch(`${baseUrl}/v1/oauth/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'refresh_token',
            refresh_token: tokensA.refreshToken,
          }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/v1/oauth/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'refresh_token',
            refresh_token: rotated.refreshToken,
          }),
        })
      ).status,
    ).toBe(200);
  });
});

describe('P0 安全回归 · 防暴力破解、冷却、请求体上限、限流与异步 Argon2id', () => {
  it('切换邮箱大小写无法绕过 5 次失败锁定', async () => {
    const { identity } = await start();
    const variants = [
      'admin@example.com',
      'Admin@example.com',
      'ADMIN@EXAMPLE.COM',
      'aDmIn@Example.com',
      ' admin@example.com ',
    ];
    for (const identifier of variants) {
      expect(() =>
        identity.login({ identifier, password: 'wrong-password', deviceId: 'dev_1' }),
      ).toThrow(/不对/);
    }
    expect(() =>
      identity.login({
        identifier: 'AdMiN@eXaMpLe.CoM',
        password: 'bootstrap-password-123',
        deviceId: 'dev_1',
      }),
    ).toThrow(/尝试次数过多/);
  });

  it('找回密码 60 秒内重复触发不重复发信（防 SMTP 轰炸），冷却后恢复', async () => {
    let clock = 1_700_000_000_000;
    const { identity, mail } = await start({ now: () => clock });
    identity.requestPasswordReset('admin@example.com');
    identity.requestPasswordReset('ADMIN@example.com');
    expect(mail.sent).toHaveLength(1);
    clock += 61_000;
    identity.requestPasswordReset('admin@example.com');
    expect(mail.sent).toHaveLength(2);
  });

  it('超大 JSON 请求体返回 413，非法 JSON 返回 400（不触发 500/OOM）', async () => {
    await start();
    const oversized = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'a@b.c', password: 'x'.repeat(80 * 1024) }),
    });
    expect(oversized.status).toBe(413);

    const malformed = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-json',
    });
    expect(malformed.status).toBe(400);
  });

  it('邀请码兑换按来源 IP 和规范化邮箱计数，换邀请码不重置额度', async () => {
    await start();
    const redeem = (ip: string, email: string, code = 'invalid') =>
      fetch(baseUrl + '/v1/invite-code/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({ code, email }),
      });
    const ip = '203.0.113.9';
    for (let i = 0; i < 60; i++) {
      expect((await redeem(ip, ' Foo@Example.com ')).status).toBe(400);
    }
    const blocked = await redeem('198.51.100.1, ' + ip, 'foo@example.com', 'bad');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(890);
    expect(Number(blocked.headers.get('retry-after'))).toBeLessThanOrEqual(900);
    expect(await blocked.text()).not.toContain('foo@example.com');
    expect((await redeem(ip, 'other@example.com')).status).toBe(400);
    expect((await redeem('203.0.113.8', 'foo@example.com')).status).toBe(400);
  });

  it('登录、注册、重发验证和找回密码各自允许每个 IP 每 15 分钟 60 次', async () => {
    await start({ webOrigin: 'https://account.nucleant.cn' });
    for (const path of ['login', 'signup', 'resend-verification', 'forgot-password']) {
      const request = () =>
        fetch(baseUrl + '/v1/' + path, {
          method: 'POST',
          headers: { origin: 'https://account.nucleant.cn', 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'limit@example.com' }),
        });
      for (let i = 0; i < 60; i++) {
        const response = await request();
        expect(response.status).toBe(['login', 'signup'].includes(path) ? 400 : 200);
        await response.text();
      }
      const blocked = await request();
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('access-control-expose-headers')).toBe('Retry-After');
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(890);
      expect(Number(blocked.headers.get('retry-after'))).toBeLessThanOrEqual(900);
    }
  });

  it('超过单 IP 限流阈值返回 429 与 Retry-After，且忽略客户端伪造的 X-Forwarded-For 前缀', async () => {
    await start({
      rateLimits: {
        auth: { limit: 2, windowMs: 60_000 },
        mail: { limit: 2, windowMs: 60_000 },
        token: { limit: 2, windowMs: 60_000 },
      },
    });
    // 伪造不同前缀 IP，但最后一段（反代追加的真实客户端 IP）相同
    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(`${baseUrl}/v1/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': `198.51.100.${i + 1}, 203.0.113.9`,
        },
        body: JSON.stringify({ identifier: `u${i}@example.com`, password: 'bad' }),
      });
      expect(res.status).toBe(401);
    }
    const blocked = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.99, 203.0.113.9',
      },
      body: JSON.stringify({ identifier: 'u3@example.com', password: 'bad' }),
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
  });

  it('异步 Argon2id 与同步 Argon2id PHC 格式完全互通', async () => {
    const syncHash = hashPassword('shared-secret-123', TEST_ARGON);
    const asyncHash = await hashPasswordAsync('shared-secret-123', TEST_ARGON);
    expect(asyncHash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPasswordAsync('shared-secret-123', syncHash)).toBe(true);
    expect(verifyPassword('shared-secret-123', asyncHash)).toBe(true);
    expect(await verifyPasswordAsync('wrong', asyncHash)).toBe(false);
  });
});
