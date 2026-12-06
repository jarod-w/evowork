import type { AddressInfo } from 'node:net';

import { codeChallengeS256, generateEs256KeyPair } from '@evowork/account';
import { afterEach, describe, expect, it } from 'vitest';

import { openIdentityDb } from '../src/db.js';
import { createIdentityServer } from '../src/http.js';
import { isTokenMail, memoryMailer } from '../src/mailer.js';
import { TEST_ARGON } from '../src/password.js';
import { parseMasterKey } from '../src/secret-box.js';
import { createIdentity, IdentityError } from '../src/service.js';
import { isPrivateIp, type DnsResolver } from '../src/ssrf.js';

const MASTER = parseMasterKey('9a'.repeat(32));

let baseUrl = '';
let close: () => Promise<void> = async () => undefined;

async function start(options?: { webOrigin?: string; dnsResolve?: DnsResolver }) {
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
  });
  const boot = identity.bootstrap({
    email: 'admin@example.com',
    password: 'bootstrap-password-123',
    tenantName: 'acme',
  });
  const server = createIdentityServer({
    identity,
    keys,
    internalToken: 'internal-secret-token',
    ...(options?.webOrigin ? { webOrigin: options.webOrigin } : {}),
    ...(options?.dnsResolve ? { dnsResolve: options.dnsResolve } : {}),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () =>
    new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  return { identity, mail, tenantId: boot.tenantId };
}

afterEach(async () => {
  const fn = close;
  close = async () => undefined;
  await fn();
});

describe('P1 安全回归 · 密码强度强制校验', () => {
  it('注册、改密、重置、邀请接受均拒绝弱密码（不足 12 位、缺字母或数字、超长）', async () => {
    const { identity, mail } = await start();
    const weak = ['1', 'short123', 'onlylettersonly', '123456789012', `${'a'.repeat(256)}1`];
    for (const password of weak) {
      expect(() => identity.signup({ email: 'weak@example.com', password })).toThrow(IdentityError);
    }

    // 合格密码通过
    identity.signup({ email: 'good@example.com', password: 'valid-password-123' });
    const verify = mail.sent.find((m) => m.to === 'good@example.com');
    if (!verify || !isTokenMail(verify)) throw new Error('missing verify');
    identity.verifyEmail(verify.token);

    // 改密拒绝弱密码
    const login = identity.login({
      identifier: 'good@example.com',
      password: 'valid-password-123',
      deviceId: 'dev_1',
    });
    expect(() => identity.changePassword(login.userId, 'valid-password-123', 'weak1')).toThrow(
      IdentityError,
    );

    // 重置密码拒绝弱密码
    identity.requestPasswordReset('good@example.com');
    const reset = mail.sent.at(-1);
    if (!reset || !isTokenMail(reset)) throw new Error('missing reset');
    expect(() => identity.resetPassword(reset.token, 'weak1')).toThrow(IdentityError);

    // 邀请建号拒绝弱密码
    const adminLogin = identity.login({
      identifier: 'admin@example.com',
      password: 'bootstrap-password-123',
      deviceId: 'dev_admin',
    });
    identity.createInvite(adminLogin.userId, { email: 'invitee@example.com' });
    const inv = mail.sent.at(-1);
    if (!inv || !isTokenMail(inv)) throw new Error('missing invite');
    expect(() => identity.acceptInvite(inv.token, 'too-short1')).toThrow(IdentityError);
  });
});

describe('P1 安全回归 · CSRF 防护与 GET /v1/oauth/authorize', () => {
  it('Cookie 鉴权的写操作必须携带 application/json 且 Origin 匹配 webOrigin', async () => {
    await start({ webOrigin: 'https://account.nucleant.cn' });
    const login = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'bootstrap-password-123',
        deviceId: 'web_csrf',
      }),
    });
    const cookie = login.headers.get('set-cookie')?.match(/session=([^;]+)/)?.[1] ?? '';

    // 1. text/plain 表单 CSRF 被拒绝
    const textPlain = await fetch(`${baseUrl}/v1/alerts`, {
      method: 'POST',
      headers: {
        cookie: `session=${cookie}`,
        'content-type': 'text/plain',
        origin: 'https://account.nucleant.cn',
      },
      body: JSON.stringify({ warnOptOut: true }),
    });
    expect(textPlain.status).toBe(403);

    // 2. 同站子域或其他来源 Origin 被拒绝
    const badOrigin = await fetch(`${baseUrl}/v1/alerts`, {
      method: 'POST',
      headers: {
        cookie: `session=${cookie}`,
        'content-type': 'application/json',
        origin: 'https://evil.nucleant.cn',
      },
      body: JSON.stringify({ warnOptOut: true }),
    });
    expect(badOrigin.status).toBe(403);

    // 3. 合法同源 + application/json 通过
    const ok = await fetch(`${baseUrl}/v1/alerts`, {
      method: 'POST',
      headers: {
        cookie: `session=${cookie}`,
        'content-type': 'application/json',
        origin: 'https://account.nucleant.cn',
      },
      body: JSON.stringify({ warnOptOut: true }),
    });
    expect(ok.status).toBe(200);
  });

  it('GET /v1/oauth/authorize 拒绝仅带 Cookie 的顶级 GET 静默签码，只接受 Bearer', async () => {
    await start({ webOrigin: 'https://account.nucleant.cn' });
    const login = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'bootstrap-password-123',
        deviceId: 'web_auth',
      }),
    });
    const cookie = login.headers.get('set-cookie')?.match(/session=([^;]+)/)?.[1] ?? '';
    const tokens = (await login.json()) as { accessToken: string };
    const qs = new URLSearchParams({
      code_challenge: codeChallengeS256('v'.repeat(43)),
      redirect_uri: 'http://127.0.0.1:4390/callback',
      device_id: 'desktop_1',
      state: 'st1',
    }).toString();

    const byCookie = await fetch(`${baseUrl}/v1/oauth/authorize?${qs}`, {
      redirect: 'manual',
      headers: { cookie: `session=${cookie}` },
    });
    expect(byCookie.status).toBe(401);

    const byBearer = await fetch(`${baseUrl}/v1/oauth/authorize?${qs}`, {
      redirect: 'manual',
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(byBearer.status).toBe(302);
    expect(byBearer.headers.get('location')).toContain('http://127.0.0.1:4390/callback?code=');
  });
});

describe('P1 安全回归 · 计量租户隔离与配额越权防护', () => {
  it('POST /v1/metering 拒绝无租户或跨租户计量注入，仅允许本租户上报', async () => {
    const { identity, mail, tenantId } = await start();
    identity.signup({ email: 'solo@example.com', password: 'solo-password-123' });
    const v = mail.sent.find((m) => m.to === 'solo@example.com');
    if (!v || !isTokenMail(v)) throw new Error('missing verify');
    identity.verifyEmail(v.token);

    const solo = identity.login({
      identifier: 'solo@example.com',
      password: 'solo-password-123',
      deviceId: 'dev_solo',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'bootstrap-password-123',
      deviceId: 'dev_admin',
    });

    const payload = {
      day: '2026-12-05',
      tenant: tenantId,
      model: 'deepseek-chat',
      provider: 'deepseek',
      tokensIn: 10,
      tokensOut: 20,
      tokensCached: 0,
      durationMs: 100,
    };

    // 验证通过的人已经是本租户成员，只能给自己的租户上报
    const ownBySolo = await fetch(`${baseUrl}/v1/metering`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${solo.accessToken}`,
      },
      body: JSON.stringify(payload),
    });
    expect(ownBySolo.status).toBe(200);
    const forgedBySolo = await fetch(`${baseUrl}/v1/metering`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${solo.accessToken}`,
      },
      body: JSON.stringify({ ...payload, tenant: 'ten_other' }),
    });
    expect(forgedBySolo.status).toBe(403);

    identity.removeMember(admin.userId, solo.userId);
    const kicked = identity.login({
      identifier: 'solo@example.com',
      password: 'solo-password-123',
      deviceId: 'dev_solo_2',
    });
    const forgedAfterRemoval = await fetch(`${baseUrl}/v1/metering`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${kicked.accessToken}`,
      },
      body: JSON.stringify(payload),
    });
    expect(forgedAfterRemoval.status).toBe(403);

    // 租户成员也不能给其他租户注水
    const forgedCrossTenant = await fetch(`${baseUrl}/v1/metering`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${admin.accessToken}`,
      },
      body: JSON.stringify({ ...payload, tenant: 'ten_other' }),
    });
    expect(forgedCrossTenant.status).toBe(403);

    // 本租户允许
    const ownTenant = await fetch(`${baseUrl}/v1/metering`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${admin.accessToken}`,
      },
      body: JSON.stringify(payload),
    });
    expect(ownTenant.status).toBe(200);
  });

  it('setQuota 拒绝给非本租户成员设配额，且拒绝负数或小数', async () => {
    const { identity, mail } = await start();
    identity.signup({ email: 'outsider@example.com', password: 'outsider-pass-123' });
    const v = mail.sent.find((m) => m.to === 'outsider@example.com');
    if (!v || !isTokenMail(v)) throw new Error('missing verify');
    identity.verifyEmail(v.token);
    const outsider = identity.login({
      identifier: 'outsider@example.com',
      password: 'outsider-pass-123',
      deviceId: 'dev_out',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'bootstrap-password-123',
      deviceId: 'dev_admin',
    });

    expect(identity.me(outsider.userId).tenantId).toBeTruthy();
    identity.removeMember(admin.userId, outsider.userId);
    expect(() => identity.setQuota(admin.userId, outsider.userId, 1000)).toThrow(/不是本租户成员/);
    expect(() => identity.setQuota(admin.userId, admin.userId, -1)).toThrow(/整数/);
    expect(() => identity.setQuota(admin.userId, admin.userId, 1.5)).toThrow(/整数/);
  });
});

describe('P1 安全回归 · SSRF 防护', () => {
  it('isPrivateIp 识别私网、环回、云元数据与 IPv4-mapped IPv6 地址', () => {
    for (const bad of [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
    ]) {
      expect(isPrivateIp(bad), `${bad} 应被判定为内网/保留地址`).toBe(true);
    }
    expect(isPrivateIp('1.1.1.1')).toBe(false);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('2606:4700:4700::1111')).toBe(false);
  });

  it('保存模型和模型探针均拦截回环、内网、云元数据与 DNS 解析到私网的域名', async () => {
    await start({
      dnsResolve: async (host) => {
        if (host === 'rebind.example.com') return [{ address: '127.0.0.1' }];
        return [{ address: '93.184.216.34' }];
      },
    });
    const login = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'bootstrap-password-123',
        deviceId: 'dev_ssrf',
      }),
    });
    const tokens = (await login.json()) as { accessToken: string };
    const auth = {
      authorization: `Bearer ${tokens.accessToken}`,
      'content-type': 'application/json',
    };
    await fetch(`${baseUrl}/v1/password`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ current: 'bootstrap-password-123', next: 'admin-new-pass-123' }),
    });

    const blockedUrls = [
      'http://127.0.0.1:9000',
      'http://localhost:8788',
      'http://169.254.169.254/latest',
      'https://169.254.169.254',
      'https://[::1]/v1',
      'https://[::ffff:127.0.0.1]/v1',
      'https://user:pass@api.deepseek.com',
    ];
    for (const url of blockedUrls) {
      const saveRes = await fetch(`${baseUrl}/v1/admin/models`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          modelId: 'm1',
          displayName: 'M1',
          provider: 'deepseek',
          upstreamModel: 'deepseek-chat',
          adapter: 'deepseek',
          baseUrl: url,
          apiKey: 'sk-test',
        }),
      });
      expect(saveRes.status, `保存 ${url} 应被拒绝`).toBe(400);

      const probeRes = await fetch(`${baseUrl}/v1/admin/models/probe`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ baseUrl: url, apiKey: 'sk-test' }),
      });
      expect(probeRes.status, `探测 ${url} 应被拒绝`).toBe(400);
    }

    // DNS 解析到私网 IP 的域名在探针阶段被拦截
    const rebindProbe = await fetch(`${baseUrl}/v1/admin/models/probe`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ baseUrl: 'https://rebind.example.com', apiKey: 'sk-test' }),
    });
    expect(rebindProbe.status).toBe(400);
  });
});
