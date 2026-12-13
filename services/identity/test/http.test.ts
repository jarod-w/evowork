import type { AddressInfo } from 'node:net';

import { createServer } from 'node:http';

import {
  ACCESS_TTL_SEC,
  CLOCK_SKEW_SEC,
  codeChallengeS256,
  generateEs256KeyPair,
} from '@evowork/account';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openIdentityDb } from '../src/db.js';
import { createIdentityServer, hasAuditMetadata, type IdentityServerOptions } from '../src/http.js';
import { memoryMailer, MailDeliveryError, isTokenMail, type Mailer } from '../src/mailer.js';
import { TEST_ARGON } from '../src/password.js';
import { parseMasterKey } from '../src/secret-box.js';
import { createIdentity } from '../src/service.js';

const MASTER = parseMasterKey('cd'.repeat(32));

it('受管灰度仅允许无审计字段的普通回合使用常规路径', () => {
  const turn = (value: unknown) =>
    hasAuditMetadata({ client_metadata: { 'x-codex-turn-metadata': value } });
  expect(hasAuditMetadata({})).toBe(false);
  expect(turn('{"thread_id":"x"}')).toBe(false);
  for (const value of ['{"evowork_audit":"receipt"}', '{"evowork_audit":null}', '{', null, {}])
    expect(turn(value)).toBe(true);
});

let baseUrl = '';
let close: () => Promise<void> = async () => undefined;

async function start(
  mailer: Mailer = memoryMailer(),
  webOrigin?: string,
  auditGateway?: IdentityServerOptions['auditGateway'],
  allowPrivateUpstreams = false,
) {
  const db = openIdentityDb(':memory:');
  const keys = generateEs256KeyPair();
  const identity = createIdentity({
    db,
    keys,
    masterKey: MASTER,
    mailer,
    argon: TEST_ARGON,
    publicOrigin: 'http://127.0.0.1',
  });
  identity.bootstrap({
    email: 'admin@example.com',
    password: 'change-me',
    tenantName: 'default',
  });
  const server = createIdentityServer({
    identity,
    keys,
    internalToken: 'svc-token',
    ...(auditGateway ? { auditGateway } : {}),
    ...(webOrigin ? { webOrigin } : {}),
    ...(allowPrivateUpstreams ? { allowPrivateUpstreams: true } : {}),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  close = () =>
    new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  return { identity, keys };
}

afterEach(async () => {
  await close();
});

describe('identity HTTP', () => {
  it('管理员令牌过期后只允许续期原账号，不使用另一标签页的成员 Cookie', async () => {
    const mail = memoryMailer();
    const { identity } = await start(mail);
    const adminLogin = (password: string) =>
      identity.login({ identifier: 'admin@example.com', password, deviceId: 'admin-tab' });
    identity.changePassword(adminLogin('change-me').userId, 'change-me', 'new-pass-1234');
    const admin = adminLogin('new-pass-1234');
    const member = identity.signup({ email: 'member@example.com', password: 'member-pass-123' });
    const verification = mail.sent[0];
    if (!verification || !isTokenMail(verification)) throw new Error('missing verification');
    identity.verifyEmail(verification.token);
    const cookie = 'session=' + identity.createSession(member.userId);
    const get = (path: string, token?: string) =>
      fetch(baseUrl + path, {
        headers: { cookie, ...(token ? { authorization: 'Bearer ' + token } : {}) },
      });
    expect((await get('/v1/admin/members', admin.accessToken)).status).toBe(200);
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.now() + (ACCESS_TTL_SEC + CLOCK_SKEW_SEC + 1) * 1000);
    try {
      expect((await get('/v1/me', admin.accessToken)).status).toBe(401);
      expect((await get('/v1/admin/members', admin.accessToken)).status).toBe(401);
      const renewal = await fetch(baseUrl + '/v1/oauth/token', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: admin.refreshToken }),
      });
      expect(renewal.status).toBe(200);
      const renewed = (await renewal.json()) as { accessToken: string };
      expect(await (await get('/v1/me', renewed.accessToken)).json()).toMatchObject({
        role: 'admin',
        email: 'admin@example.com',
      });
      expect((await get('/v1/admin/members', renewed.accessToken)).status).toBe(200);
      expect(await (await get('/v1/me')).json()).toMatchObject({
        role: 'member',
        email: 'member@example.com',
      });
      expect((await get('/v1/admin/members')).status).toBe(403);
    } finally {
      clock.mockRestore();
    }
  });

  it('显式无效的 Authorization 不借用浏览器的管理员 Cookie', async () => {
    const { identity } = await start();
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'admin',
    });
    const cookie = 'session=' + identity.createSession(admin.userId);
    for (const authorization of ['Bearer invalid', 'Bearer', 'Basic invalid', '']) {
      const response = await fetch(baseUrl + '/v1/me', { headers: { authorization, cookie } });
      expect(response.status).toBe(401);
    }
  });

  it('企业调阅绑定真实登录身份和租户，按授权提炼并等待网关回执', async () => {
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    let authorized = false;
    let receipt = '';
    const local = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const path = req.url!;
      calls.push({ path, body: JSON.parse(Buffer.concat(chunks).toString()) });
      if (path === '/v1/responses') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: {"type":"response.completed"}\n\n');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          path === '/extract'
            ? { authorized }
            : path === '/search' || path === '/history'
              ? { items: [], more: false }
              : { receipt },
        ),
      );
    });
    await new Promise<void>((resolve) => local.listen(0, '127.0.0.1', resolve));
    try {
      const port = (local.address() as AddressInfo).port;
      const tenants = new Set<string>();
      const { identity } = await start(memoryMailer(), undefined, {
        origin: 'http://127.0.0.1:' + port,
        tenants,
        reader: { port, token: 't'.repeat(32) },
      });
      const login = (password: string) =>
        identity.login({ identifier: 'admin@example.com', password, deviceId: 'audit-test' });
      let actor = login('change-me');
      const post = (path: string, body: unknown) =>
        fetch(baseUrl + '/v1/admin/conversations/' + path, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + actor.accessToken },
          body: JSON.stringify(body),
        });
      expect((await post('search', {})).status).toBe(403);
      identity.changePassword(actor.userId, 'change-me', 'new-pass-1234');
      actor = login('new-pass-1234');
      expect((await post('search', {})).status).toBe(403);
      expect(calls).toHaveLength(0);
      tenants.add(actor.tenantId!);
      const query = { tenant: 'fake', who: 'other' };
      const response = await post('search', query);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(calls[0]?.body).toEqual({ tenant: actor.tenantId, who: actor.userId, query });
      const history = await post('history', query);
      expect(history.headers.get('cache-control')).toBe('no-store');
      expect(await history.json()).toEqual({ items: [], more: false });
      expect(calls.at(-1)).toEqual({
        path: '/history',
        body: { tenant: actor.tenantId, who: actor.userId, query },
      });
      identity.upsertHostedModel(actor.userId, {
        modelId: 'evowork/test',
        displayName: '测试',
        provider: 'private',
        upstreamModel: 'test',
        adapter: 'private',
        baseUrl: 'https://model.invalid',
        apiKey: 'fake',
      });
      const extract = {
        id: 'submission',
        reason: 'check',
        material: 'reviewed',
        model: 'evowork/test',
        confirmed: true,
      };
      expect((await post('extract', { ...extract, confirmed: false })).status).toBe(400);
      expect((await post('extract', extract)).status).toBe(403);
      authorized = true;
      expect((await post('extract', extract)).status).toBe(503);
      expect(calls.some((c) => c.path === '/v1/responses')).toBe(false);
      receipt = 'test-receipt';
      const generated = await post('extract', extract);
      expect(await generated.text()).toContain('response.completed');
      expect(calls.at(-3)?.body.query).toEqual({ id: 'submission', reason: 'check' });
      expect(calls.at(-2)?.body.text).toContain('reviewed');
      expect(calls.at(-1)?.body).toMatchObject({ tools: [], store: false, model: 'evowork/test' });
      expect(JSON.stringify(calls.at(-1)?.body.client_metadata)).toContain('test-receipt');
    } finally {
      local.close();
    }
  });

  it('登录后目录没有 apiKey；内部端点才返回上游', async () => {
    await start();
    const login = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'change-me',
        deviceId: 'dev_http',
      }),
    });
    expect(login.status).toBe(200);
    const tokens = (await login.json()) as { accessToken: string; userId?: string };
    await fetch(`${baseUrl}/v1/password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokens.accessToken}`,
      },
      body: JSON.stringify({ current: 'change-me', next: 'new-pass-1234' }),
    });
    // 改密之后旧 access 仍有效直到过期；管理动作看服务端当时角色
    const model = {
      modelId: 'evowork/hosted-flash',
      displayName: '托管',
      provider: 'deepseek',
      upstreamModel: 'deepseek-v4-flash',
      adapter: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-http-secret',
    };
    const saveModel = (body: typeof model & { createOnly: boolean }) =>
      fetch(`${baseUrl}/v1/admin/models`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${tokens.accessToken}`,
        },
        body: JSON.stringify(body),
      });
    expect((await saveModel({ ...model, createOnly: true })).status).toBe(200);
    expect(
      (
        await saveModel({
          ...model,
          baseUrl: 'https://another.example',
          apiKey: 'different',
          createOnly: true,
        })
      ).status,
    ).toBe(409);

    const catalog = await fetch(`${baseUrl}/v1/catalog`, {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    const body = (await catalog.json()) as { data: Record<string, unknown>[] };
    expect(body.data[0]).not.toHaveProperty('apiKey');
    expect(body.data[0]).not.toHaveProperty('baseUrl');

    const inner = await fetch(
      `${baseUrl}/v1/internal/upstream?tenant=${encodeURIComponent(
        (
          (await (
            await fetch(`${baseUrl}/v1/me`, {
              headers: { authorization: `Bearer ${tokens.accessToken}` },
            })
          ).json()) as { tenantId: string }
        ).tenantId,
      )}&model=evowork/hosted-flash`,
      { headers: { 'x-evowork-internal': 'svc-token' } },
    );
    expect(inner.status).toBe(200);
    expect(await inner.json()).toEqual({
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-http-secret',
    });
    expect((await saveModel({ ...model, apiKey: 'replacement', createOnly: false })).status).toBe(
      200,
    );
  });

  it('JWKS 无需登录', async () => {
    await start();
    const res = await fetch(`${baseUrl}/v1/jwks`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { keys: unknown[] };
    expect(body.keys.length).toBe(1);
  });

  it('签发策略包后成员 GET 拿到信封，响应里没有 apiKey', async () => {
    await start();
    const login = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'change-me',
        deviceId: 'dev_pack',
      }),
    });
    const tokens = (await login.json()) as { accessToken: string };
    await fetch(`${baseUrl}/v1/password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokens.accessToken}`,
      },
      body: JSON.stringify({ current: 'change-me', next: 'new-pass-1234' }),
    });
    const issued = await fetch(`${baseUrl}/v1/admin/policy-pack`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokens.accessToken}`,
      },
      body: JSON.stringify({
        expiresInDays: 30,
        allowCustom: false,
        disabledModels: ['openai/gpt-5'],
      }),
    });
    expect(issued.status).toBe(200);
    const envelope = (await issued.json()) as Record<string, unknown>;
    expect(envelope).not.toHaveProperty('apiKey');
    expect(typeof envelope.payloadJson).toBe('string');
    expect(JSON.stringify(envelope)).not.toMatch(/apiKey/);

    const got = await fetch(`${baseUrl}/v1/policy-pack`, {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(got.status).toBe(200);
    const body = (await got.json()) as { pack: Record<string, unknown> | null };
    expect(body.pack?.payloadJson).toBe(envelope.payloadJson);
    expect(JSON.stringify(body)).not.toMatch(/apiKey/);
  });

  it('改密前管理端 403；改密后能进（11 §12 第 23 条）', async () => {
    await start();
    const login = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'change-me',
        deviceId: 'dev_gate',
      }),
    });
    const tokens = (await login.json()) as { accessToken: string; mustChangePassword: boolean };
    expect(tokens.mustChangePassword).toBe(true);
    const blocked = await fetch(`${baseUrl}/v1/admin/members`, {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe(
      'must-change-password',
    );
    await fetch(`${baseUrl}/v1/password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokens.accessToken}`,
      },
      body: JSON.stringify({ current: 'change-me', next: 'new-pass-1234' }),
    });
    const me = await fetch(`${baseUrl}/v1/me`, {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(((await me.json()) as { mustChangePassword: boolean }).mustChangePassword).toBe(false);
    const allowed = await fetch(`${baseUrl}/v1/admin/members`, {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(allowed.status).toBe(200);
  });

  it('管理端用量即使带 groupBy=day 也不返回按天序列（Q43=A）', async () => {
    await start();
    const login = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'admin@example.com',
        password: 'change-me',
        deviceId: 'dev_usage',
      }),
    });
    const tokens = (await login.json()) as { accessToken: string };
    await fetch(`${baseUrl}/v1/password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokens.accessToken}`,
      },
      body: JSON.stringify({ current: 'change-me', next: 'new-pass-1234' }),
    });
    const res = await fetch(`${baseUrl}/v1/admin/usage?groupBy=day`, {
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toHaveProperty('tenantUsed');
    expect(body).toHaveProperty('members');
    expect(body).not.toHaveProperty('days');
    expect(body).not.toHaveProperty('series');
    expect(JSON.stringify(body)).not.toMatch(/byDay/);
  });

  /**
   * 托管模型这一跳**必须是边收边转**。
   *
   * 原先这里是 `await upstream.arrayBuffer()`：整条响应读完才写回第一个字节。
   * 那对用户来说等于完全没有流式，而下游内核 300 秒收不到帧就判整个回合失败 ——
   * 于是"答案越长越容易失败"。这条测试卡的就是那一点：**上游还没说完，
   * 下游必须已经拿到字节了**。
   */
  it.each([
    { enabled: false, mixed: false, receipt: false, managed: false },
    { enabled: true, mixed: false, receipt: false, managed: true },
    { enabled: true, mixed: true, receipt: false, managed: false },
    { enabled: true, mixed: true, receipt: true, managed: true },
  ])(
    '托管请求按租户选择网关并实时转发、累计用量（审计 $enabled 混合 $mixed 回执 $receipt）',
    async ({ enabled, mixed, receipt, managed }) => {
      let releaseUpstream = () => undefined;
      const calls: {
        path: string | undefined;
        auth: string | undefined;
        audit: unknown;
        gateway: unknown;
      }[] = [];
      const upstreamServer = createServer((req, res) => {
        calls.push({
          path: req.url,
          auth: req.headers.authorization,
          audit: req.headers['x-evowork-require-audit'],
          gateway: req.headers['x-evowork-audit-gateway'],
        });
        if (req.url === '/enterprise/v1/audit/events') {
          res.writeHead(202, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ receipt: 'synthetic-receipt' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        res.write(`data: ${JSON.stringify({ type: 'response.created' })}\n\n`);
        // 先吐一帧就停住 —— 模拟"模型还在写"
        releaseUpstream = () => {
          res.write(
            `data: ${JSON.stringify({
              type: 'response.completed',
              response: { id: 'r1', usage: { input_tokens: 40, output_tokens: 60 } },
            })}\n\n`,
          );
          res.end('data: [DONE]\n\n');
        };
      });
      await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
      const upstreamPort = (upstreamServer.address() as AddressInfo).port;

      const tenants = new Set<string>();
      await start(
        memoryMailer(),
        undefined,
        enabled
          ? {
              origin: `http://127.0.0.1:${upstreamPort}`,
              tenants,
              managedClientsOnly: mixed,
              gatewayToken: 'test-service-token',
            }
          : undefined,
        true,
      );
      const login = await fetch(`${baseUrl}/v1/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          identifier: 'admin@example.com',
          password: 'change-me',
          deviceId: 'dev_stream',
        }),
      });
      const tokens = (await login.json()) as { accessToken: string };
      const auth = { authorization: `Bearer ${tokens.accessToken}` };
      const { tenantId } = (await (await fetch(baseUrl + '/v1/me', { headers: auth })).json()) as {
        tenantId: string;
      };
      tenants.add(tenantId);
      const audit = await fetch(baseUrl + '/enterprise/v1/audit/events', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ type: 'user.submitted', text: 'synthetic' }),
      });
      expect(audit.status).toBe(enabled ? 202 : 403);
      if (enabled) {
        expect(await audit.json()).toEqual({ receipt: 'synthetic-receipt' });
        expect(calls[0]?.auth).toBe(auth.authorization);
        expect(calls[0]?.gateway).toBe('test-service-token');
      }
      // 引导密码没改之前，管理端一律 403（与本文件其它用例同一条前置）
      await fetch(`${baseUrl}/v1/password`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...auth },
        body: JSON.stringify({ current: 'change-me', next: 'new-pass-1234' }),
      });
      const registered = await fetch(`${baseUrl}/v1/admin/models`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...auth },
        body: JSON.stringify({
          modelId: 'evowork/hosted-flash',
          displayName: '托管',
          provider: 'deepseek',
          upstreamModel: 'deepseek-v4-flash',
          adapter: 'deepseek',
          baseUrl: managed ? 'https://vendor.invalid' : `http://127.0.0.1:${upstreamPort}`,
          apiKey: 'sk-stream-secret',
        }),
      });
      expect(registered.status).toBe(200);

      const relayed = await fetch(`${baseUrl}/v1/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...auth },
        body: JSON.stringify({
          model: 'evowork/hosted-flash',
          input: [],
          stream: true,
          client_metadata: {
            'x-codex-turn-metadata': JSON.stringify({
              thread_id: 'example',
              evowork_audit: receipt ? 'synthetic-receipt' : undefined,
            }),
          },
        }),
      });
      expect(relayed.status).toBe(200);
      expect(calls.at(-1)).toEqual({
        path: '/v1/responses',
        auth: managed ? auth.authorization : 'Bearer sk-stream-secret',
        audit: managed ? '1' : undefined,
        gateway: managed ? 'test-service-token' : undefined,
      });

      const reader = relayed.body!.getReader();
      const firstChunk = await reader.read();
      // **上游此刻还没说完**：读完再转的实现会卡在这一行直到超时
      expect(new TextDecoder().decode(firstChunk.value)).toContain('response.created');

      releaseUpstream();
      let rest = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        rest += new TextDecoder().decode(value);
      }
      expect(rest).toContain('[DONE]');

      // 用量原先从整份 JSON 里取；改成流式之后要从 `response.completed` 那帧取，口径不能丢
      const quota = await fetch(`${baseUrl}/v1/quota`, { headers: auth });
      expect(((await quota.json()) as { used: number }).used).toBe(100);

      await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
    },
  );
});

describe('账号注册完整 HTTP 流程', () => {
  it('邀请码注册的验证邮件只携带有效的桌面授权参数，验证后获得邀请角色', async () => {
    const mail = memoryMailer();
    const { identity } = await start(mail);
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'admin',
    });
    const { code } = identity.createInviteCode(admin.userId, { role: 'admin' });
    const continuation = new URLSearchParams({
      code_challenge: codeChallengeS256('v'.repeat(43)),
      redirect_uri: 'http://127.0.0.1:4390/callback',
      state: 'desktop-state',
      device_id: 'desktop',
      ignored: 'drop-me',
    }).toString();
    const email = 'invited@example.com';
    const response = await fetch(baseUrl + '/v1/invite-code/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, email, password: 'original-password-123', continuation }),
    });
    expect(await response.json()).toEqual({ status: 'verify-email' });
    const verification = mail.sent[0];
    if (!verification || !isTokenMail(verification)) throw new Error('missing verification');
    expect(verification.continuation).toContain('desktop-state');
    expect(verification.continuation).not.toContain('drop-me');
    identity.verifyEmail(verification.token);
    expect(identity.listMembers(admin.userId).find((m) => m.email === email)?.role).toBe('admin');
  });

  it('注册→验证→登录→PKCE换票→续期→重置密码吊销旧会话', async () => {
    const mail = memoryMailer();
    const { identity } = await start(mail);
    const post = async (path: string, body: unknown, token?: string) =>
      fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
    const continuation = new URLSearchParams({
      code_challenge: codeChallengeS256('v'.repeat(43)),
      redirect_uri: 'http://127.0.0.1:4390/callback',
      state: 'desktop-state',
      device_id: 'desktop',
    }).toString();
    expect(
      (
        await post('/v1/signup', {
          email: 'journey@example.com',
          password: 'original-password-123',
          continuation,
        })
      ).status,
    ).toBe(201);
    const loginBody = {
      identifier: 'journey@example.com',
      password: 'original-password-123',
      deviceId: 'desktop',
    };
    expect((await post('/v1/login', loginBody)).status).toBe(401);
    const verification = mail.sent[0];
    if (!verification || !isTokenMail(verification)) throw new Error('missing verification');
    expect(verification.continuation).toContain('desktop-state');
    expect((await post('/v1/verify-email', { token: verification.token })).status).toBe(200);
    const login = await post('/v1/login', loginBody);
    expect(login.status).toBe(200);
    const browser = (await login.json()) as { accessToken: string; refreshToken: string };
    const auth = await post(
      '/v1/oauth/authorize',
      {
        code_challenge: codeChallengeS256('v'.repeat(43)),
        redirect_uri: 'http://127.0.0.1:4390/callback',
        device_id: 'desktop',
      },
      browser.accessToken,
    );
    expect(auth.status).toBe(200);
    const { code } = (await auth.json()) as { code: string };
    const exchangeBody = {
      grant_type: 'authorization_code',
      code,
      code_verifier: 'v'.repeat(43),
      redirect_uri: 'http://127.0.0.1:4390/callback',
      device_id: 'desktop',
    };
    const exchanged = await post('/v1/oauth/token', exchangeBody);
    expect(exchanged.status).toBe(200);
    const desktop = (await exchanged.json()) as { accessToken: string; refreshToken: string };
    expect((await post('/v1/oauth/token', exchangeBody)).status).toBe(404);
    const renewal = await post('/v1/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: desktop.refreshToken,
    });
    expect(renewal.status).toBe(200);
    const renewed = (await renewal.json()) as { refreshToken: string };
    expect(
      (
        await post('/v1/oauth/token', {
          grant_type: 'refresh_token',
          refresh_token: desktop.refreshToken,
        })
      ).status,
    ).toBe(401);
    const browserSession = login.headers.get('set-cookie')?.match(/session=([^;]+)/)?.[1];
    expect(browserSession && identity.userIdFromSession(browserSession)).toBeTruthy();
    expect(
      (await post('/v1/forgot-password', { email: 'journey@example.com', continuation })).status,
    ).toBe(200);
    const reset = mail.sent.at(-1);
    if (!reset || !isTokenMail(reset)) throw new Error('missing reset');
    expect(
      (await post('/v1/reset-password', { token: reset.token, password: 'changed-password-456' }))
        .status,
    ).toBe(200);
    expect(
      (
        await post('/v1/oauth/token', {
          grant_type: 'refresh_token',
          refresh_token: renewed.refreshToken,
        })
      ).status,
    ).toBe(401);
    expect(browserSession && identity.userIdFromSession(browserSession)).toBeUndefined();
    expect((await post('/v1/login', loginBody)).status).toBe(401);
    expect(
      (await post('/v1/login', { ...loginBody, password: 'changed-password-456' })).status,
    ).toBe(200);
  });

  it('发信失败明确返回503，不能返回注册成功', async () => {
    await start({
      async send() {
        throw new MailDeliveryError();
      },
    });
    const response = await fetch(`${baseUrl}/v1/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'failed@example.com', password: 'strong-password-123' }),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'mail-unavailable' } });
  });
});

it.each([
  ['https://account.nucleant.cn', true],
  ['http://127.0.0.1:8000', false],
])('账号页 %s 的 Cookie Secure 与传输匹配', async (webOrigin, secure) => {
  await start(memoryMailer(), String(webOrigin));
  const response = await fetch(`${baseUrl}/v1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'cookie-test',
    }),
  });
  expect(response.status).toBe(200);
  const cookie = response.headers.get('set-cookie') ?? '';
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('SameSite=Lax');
  expect(cookie.includes('; Secure')).toBe(secure);
});
