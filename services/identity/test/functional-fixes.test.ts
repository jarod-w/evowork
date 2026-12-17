import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { generateEs256KeyPair } from '@evowork/account';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openIdentityDb } from '../src/db.js';
import { prefersChatCompletions } from '../src/chat-adapter.js';
import { createIdentityServer, type IdentityServerOptions } from '../src/http.js';
import { isTokenMail, MailDeliveryError, memoryMailer, type Mailer } from '../src/mailer.js';
import { TEST_ARGON } from '../src/password.js';
import { parseMasterKey } from '../src/secret-box.js';
import { createIdentity } from '../src/service.js';

const MASTER = parseMasterKey('ef'.repeat(32));

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

async function listenServer(server: ReturnType<typeof createServer>): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function startIdentity(opts: {
  mailer?: Mailer;
  shareInternal?: IdentityServerOptions['shareInternal'];
  allowPrivateUpstreams?: boolean;
  maxConcurrentResponsesPerUser?: number;
  maxResponsesBodyBytes?: number;
  maxInflightResponsesBytes?: number;
  errorBodyTimeoutMs?: number;
  now?: () => number;
}) {
  const db = openIdentityDb(':memory:');
  const keys = generateEs256KeyPair();
  const mailer = opts.mailer ?? memoryMailer();
  const identity = createIdentity({
    db,
    keys,
    masterKey: MASTER,
    mailer,
    argon: TEST_ARGON,
    publicOrigin: 'http://127.0.0.1',
    ...(opts.now ? { now: opts.now } : {}),
  });
  identity.bootstrap({
    email: 'admin@example.com',
    password: 'change-me',
    tenantName: 'acme',
  });
  const adminRow = db.prepare(`SELECT id FROM users WHERE email = ?`).get('admin@example.com') as {
    id: string;
  };
  const server = createIdentityServer({
    identity,
    keys,
    internalToken: 'svc-token',
    ...(opts.shareInternal ? { shareInternal: opts.shareInternal } : {}),
    ...(opts.allowPrivateUpstreams ? { allowPrivateUpstreams: true } : {}),
    ...(opts.maxConcurrentResponsesPerUser !== undefined
      ? { maxConcurrentResponsesPerUser: opts.maxConcurrentResponsesPerUser }
      : {}),
    ...(opts.maxResponsesBodyBytes !== undefined
      ? { maxResponsesBodyBytes: opts.maxResponsesBodyBytes }
      : {}),
    ...(opts.maxInflightResponsesBytes !== undefined
      ? { maxInflightResponsesBytes: opts.maxInflightResponsesBytes }
      : {}),
    ...(opts.errorBodyTimeoutMs !== undefined
      ? { errorBodyTimeoutMs: opts.errorBodyTimeoutMs }
      : {}),
  });
  const baseUrl = await listenServer(server);

  const loginRes = await fetch(`${baseUrl}/v1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_admin',
    }),
  });
  const login = (await loginRes.json()) as { accessToken: string };
  await fetch(`${baseUrl}/v1/password`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${login.accessToken}`,
    },
    body: JSON.stringify({ current: 'change-me', next: 'Admin-Pass-1234' }),
  });
  const reloginRes = await fetch(`${baseUrl}/v1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      identifier: 'admin@example.com',
      password: 'Admin-Pass-1234',
      deviceId: 'dev_admin',
    }),
  });
  const relogin = (await reloginRes.json()) as { accessToken: string };
  return { baseUrl, db, identity, mailer, adminId: adminRow.id, adminToken: relogin.accessToken };
}

describe('托管模型代理 · Chat Completions 适配与回退', () => {
  it('官方托管模型固定上游地址，模型不存在时只调用一次 Responses', async () => {
    const { baseUrl, adminToken } = await startIdentity({ allowPrivateUpstreams: true });
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` };
    const save = (url: string) =>
      fetch(`${baseUrl}/v1/admin/models`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          modelId: 'tenant/test',
          displayName: '官方模型',
          provider: 'openai',
          upstreamModel: 'gpt-4.1',
          baseUrl: url,
          apiKey: 'sk-admin-test',
        }),
      });
    expect((await save('https://example.com/v1')).status).toBe(400);
    expect((await save('https://api.openai.com/v1')).status).toBe(200);

    const client = globalThis.fetch;
    const upstream = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json({ error: { code: 'model_not_found', message: '无权访问' } }, { status: 404 }),
      );
    try {
      const result = await client(`${baseUrl}/v1/responses`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: 'tenant/test',
          input: [],
          store: true,
          reasoning: { effort: 'high' },
        }),
      });
      await result.text();
      expect(result.status).toBe(404);
      expect(upstream).toHaveBeenCalledTimes(1);
      const [url, init] = upstream.mock.calls[0]!;
      expect(url).toBe('https://api.openai.com/v1/responses');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer sk-admin-test');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({ model: 'gpt-4.1', stream: true, store: false });
      expect(body).not.toHaveProperty('reasoning');
    } finally {
      upstream.mockRestore();
    }
  });

  it('国内仅支持 Chat 的官方域名直走 /chat/completions，改写 upstreamModel 并转回 Responses SSE 与计费', async () => {
    expect(prefersChatCompletions('https://api.deepseek.com', 'deepseek')).toBe(true);
    expect(prefersChatCompletions('https://api.moonshot.cn/v1', 'moonshot')).toBe(true);
    expect(prefersChatCompletions('https://open.bigmodel.cn/api/paas/v4', 'zhipu')).toBe(true);
    expect(prefersChatCompletions('https://api.openai.com/v1', 'responses')).toBe(false);

    const received: { path: string; body: Record<string, unknown> }[] = [];
    const upstream = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        received.push({ path: req.url ?? '', body });
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        for (const reasoning_content of ['甲', ' 乙']) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content } }] })}\n\n`);
        }
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl_1',
            choices: [
              { index: 0, delta: { role: 'assistant', content: '你好，' }, finish_reason: null },
            ],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl_1',
            choices: [{ index: 0, delta: { content: '世界' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    const upstreamUrl = await listenServer(upstream);
    const { baseUrl, adminToken } = await startIdentity({ allowPrivateUpstreams: true });

    const saveRes = await fetch(`${baseUrl}/v1/admin/models`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        modelId: 'evowork/hosted-flash',
        displayName: 'DeepSeek 托管',
        provider: 'deepseek',
        upstreamModel: 'deepseek-flash',
        adapter: 'deepseek',
        baseUrl: `${upstreamUrl}/v1/chat/completions`,
        apiKey: 'sk-deepseek-test',
      }),
    });
    expect(saveRes.status).toBe(200);

    const resp = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        model: 'evowork/hosted-flash',
        stream: true,
        tools: [{ type: 'function', name: 'lookup' }],
        input: [
          { role: 'user', content: '查询' },
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '查询推理' }] },
          { role: 'assistant', content: '查一下' },
          { type: 'function_call', call_id: 'c1', name: 'lookup', arguments: '{}' },
          { type: 'function_call_output', call_id: 'c1', output: '成功' },
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '收尾推理' }] },
          { role: 'assistant', content: '已完成' },
          { role: 'assistant', content: [] },
          { role: 'user', content: [{ type: 'input_text', text: '打个招呼' }] },
        ],
      }),
    });
    expect(resp.status).toBe(200);
    const sse = await resp.text();
    expect(received).toHaveLength(1);
    expect(received[0]?.path).toBe('/v1/chat/completions');
    expect(received[0]?.body.model).toBe('deepseek-flash');
    expect(received[0]?.body.messages).toEqual([
      { role: 'user', content: '查询' },
      {
        role: 'assistant',
        content: '查一下',
        reasoning_content: '查询推理',
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', content: '成功' },
      { role: 'assistant', content: '已完成', reasoning_content: '收尾推理' },
      { role: 'user', content: '打个招呼' },
    ]);
    const items = sse
      .split('\n')
      .filter((line) => line.startsWith('data: {'))
      .map((line) => JSON.parse(line.slice(6)))
      .filter((event) => event.type === 'response.output_item.done')
      .map((event) => event.item);
    expect(items).toMatchObject([
      { type: 'reasoning', summary: [{ type: 'summary_text', text: '甲 乙' }] },
      { type: 'message', content: [{ type: 'output_text', text: '你好，世界' }] },
    ]);
    expect(sse).toContain('event: response.created');
    expect(sse).toContain('event: response.output_text.delta');
    expect(sse).toContain('你好，');
    expect(sse).toContain('世界');
    expect(sse).toContain('event: response.completed');

    const quotaRes = await fetch(`${baseUrl}/v1/quota`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const quota = (await quotaRes.json()) as { used: number };
    expect(quota.used).toBe(15);
  });

  it('private 协议模型在 /responses 返回 404 时自动回退到 /chat/completions', async () => {
    const paths: string[] = [];
    const upstream = createServer((req, res) => {
      paths.push(req.url ?? '');
      req.resume();
      req.on('end', () => {
        if ((req.url ?? '').endsWith('/responses')) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'not found' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl_fb',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'fallback ok' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 4, completion_tokens: 6, total_tokens: 10 },
          }),
        );
      });
    });
    const upstreamUrl = await listenServer(upstream);
    const { baseUrl, adminToken } = await startIdentity({ allowPrivateUpstreams: true });

    await fetch(`${baseUrl}/v1/admin/models`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        modelId: 'private-qwen',
        displayName: '内网 Qwen',
        provider: 'private',
        upstreamModel: 'qwen-72b',
        adapter: 'private',
        baseUrl: `${upstreamUrl}/v1`,
        apiKey: 'sk-private',
      }),
    });

    const resp = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        model: 'private-qwen',
        stream: true,
        input: 'hello',
      }),
    });
    expect(resp.status).toBe(200);
    const sse = await resp.text();
    expect(sse).toContain('fallback ok');
    expect(sse).toContain('event: response.completed');
    expect(paths).toEqual(['/v1/responses', '/v1/chat/completions']);
  });
});

describe('管理端功能修复 · 移出成员与邀请失败回滚', () => {
  it('移出成员会删除成员关系并吊销其 refresh token；最后一名管理员禁止被移出', async () => {
    const mail = memoryMailer();
    const { baseUrl, identity, adminId, adminToken } = await startIdentity({ mailer: mail });
    const reg = await identity.signupAsync({
      email: 'member@example.com',
      password: 'Member-Pass-1234',
    });
    const verifyMail = mail.sent.find(isTokenMail);
    expect(verifyMail).toBeDefined();
    identity.verifyEmail(verifyMail!.token);
    identity.addMember(adminId, reg.userId);

    const memberLoginRes = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'member@example.com',
        password: 'Member-Pass-1234',
        deviceId: 'dev_member',
      }),
    });
    const memberTokens = (await memberLoginRes.json()) as { refreshToken: string };

    // 不能移出最后一名管理员
    const blockSelf = await fetch(`${baseUrl}/v1/admin/members/remove`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ userId: adminId }),
    });
    expect(blockSelf.status).toBe(403);

    // 移出普通成员
    const removed = await fetch(`${baseUrl}/v1/admin/members/remove`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ userId: reg.userId }),
    });
    expect(removed.status).toBe(200);

    // 成员的 refresh token 已被立刻吊销
    const refreshAfter = await fetch(`${baseUrl}/v1/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: memberTokens.refreshToken,
        device_id: 'dev_member',
      }),
    });
    expect(refreshAfter.status).toBe(401);

    const membersRes = await fetch(`${baseUrl}/v1/admin/members`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const list = (await membersRes.json()) as { members: { id: string }[] };
    expect(list.members.some((m) => m.id === reg.userId)).toBe(false);
  });

  it('邀请邮件发送失败返回 503 并回滚未送达记录，管理员可立即重试而不撞 409', async () => {
    let failFirst = true;
    const flakyMailer: Mailer = {
      async send() {
        if (failFirst) {
          failFirst = false;
          throw new MailDeliveryError();
        }
      },
    };
    const { baseUrl, adminToken } = await startIdentity({ mailer: flakyMailer });

    const first = await fetch(`${baseUrl}/v1/admin/invites`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ email: 'newbie@example.com', role: 'member', quotaClass: 'default' }),
    });
    expect(first.status).toBe(503);

    const second = await fetch(`${baseUrl}/v1/admin/invites`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ email: 'newbie@example.com', role: 'member', quotaClass: 'default' }),
    });
    expect(second.status).toBe(200);
  });

  it('注销账号时通知 share 内部接口批量撤销该用户的云端分享', async () => {
    const shareCalls: { method: string; url: string; token: string | undefined }[] = [];
    const shareStub = createServer((req, res) => {
      shareCalls.push({
        method: req.method ?? '',
        url: req.url ?? '',
        token: req.headers['x-evowork-internal'] as string | undefined,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ removed: 1 }));
    });
    const shareOrigin = await listenServer(shareStub);
    const mail = memoryMailer();
    const { baseUrl, identity } = await startIdentity({
      mailer: mail,
      shareInternal: { origin: shareOrigin, token: 'share-secret' },
    });

    const reg = await identity.signupAsync({
      email: 'bye@example.com',
      password: 'Bye-Password-1234',
    });
    const verifyMail = mail.sent.find(isTokenMail);
    expect(verifyMail).toBeDefined();
    identity.verifyEmail(verifyMail!.token);
    const loginRes = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'bye@example.com',
        password: 'Bye-Password-1234',
        deviceId: 'dev_bye',
      }),
    });
    const login = (await loginRes.json()) as { accessToken: string };

    const delRes = await fetch(`${baseUrl}/v1/account/delete`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${login.accessToken}`,
      },
      body: JSON.stringify({ password: 'Bye-Password-1234' }),
    });
    expect(delRes.status).toBe(200);
    expect(shareCalls).toEqual([
      {
        method: 'DELETE',
        url: `/v1/internal/owner/${encodeURIComponent(reg.userId)}`,
        token: 'share-secret',
      },
    ]);
  });
});

describe('安全边界与运维加固 · 实时权限、按月额度、并发上限、过期清理与班级删除', () => {
  it('被移出租户或被吊销设备后，旧 access JWT 调 /v1/responses 立刻被拒', async () => {
    const mail = memoryMailer();
    const { baseUrl, identity, adminId, adminToken } = await startIdentity({ mailer: mail });
    const reg = await identity.signupAsync({
      email: 'kicked@example.com',
      password: 'Kicked-Pass-1234',
    });
    const verifyMail = mail.sent.find(isTokenMail);
    identity.verifyEmail(verifyMail!.token);
    identity.addMember(adminId, reg.userId);

    const loginRes = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'kicked@example.com',
        password: 'Kicked-Pass-1234',
        deviceId: 'dev_kicked',
      }),
    });
    const memberTokens = (await loginRes.json()) as { accessToken: string };

    // 吊销设备后立刻返回 401
    identity.revokeDevice(reg.userId, 'dev_kicked');
    const afterRevoke = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${memberTokens.accessToken}`,
      },
      body: JSON.stringify({ model: 'any-model', input: 'hi' }),
    });
    expect(afterRevoke.status).toBe(401);

    // 用新设备重新登录后被移出租户，立刻返回 403
    const login2Res = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'kicked@example.com',
        password: 'Kicked-Pass-1234',
        deviceId: 'dev_second',
      }),
    });
    const memberTokens2 = (await login2Res.json()) as { accessToken: string };
    await fetch(`${baseUrl}/v1/admin/members/remove`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ userId: reg.userId }),
    });
    const afterRemove = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${memberTokens2.accessToken}`,
      },
      body: JSON.stringify({ model: 'any-model', input: 'hi' }),
    });
    expect(afterRemove.status).toBe(403);
  });

  it('本月托管额度跨自然月自动滚零，新周期重新计量', async () => {
    let clock = Date.UTC(2026, 11, 15, 10, 0, 0); // 2026-12-15
    const { identity, adminId } = await startIdentity({ now: () => clock });
    identity.setQuota(adminId, adminId, 100);
    identity.addQuotaUsage(adminId, 100);
    expect(identity.checkQuota(adminId).ok).toBe(false);
    expect(identity.quota(adminId)?.used).toBe(100);

    // 进入 2027-01-01，自动滚零
    clock = Date.UTC(2027, 0, 1, 0, 5, 0);
    expect(identity.quota(adminId)?.used).toBe(0);
    expect(identity.checkQuota(adminId).ok).toBe(true);
    identity.addQuotaUsage(adminId, 25);
    expect(identity.quota(adminId)?.used).toBe(25);
  });

  it('sweepExpired 清理过期的会话/令牌/登录尝试，保留有效记录', async () => {
    const clock = Date.UTC(2026, 11, 1, 0, 0, 0);
    const { db, identity, adminId } = await startIdentity({ now: () => clock });
    db.prepare(`INSERT INTO sessions (id, user_id, expires_at) VALUES ('s_old', ?, ?)`).run(
      adminId,
      clock - 1000,
    );
    db.prepare(`INSERT INTO sessions (id, user_id, expires_at) VALUES ('s_live', ?, ?)`).run(
      adminId,
      clock + 60_000,
    );
    db.prepare(
      `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, consumed_at)
       VALUES ('et_old', ?, 'verify', 'h_old', ?, NULL)`,
    ).run(adminId, clock - 1000);
    db.prepare(`INSERT INTO login_attempts (identifier, at, ok) VALUES ('a@b.com', ?, 0)`).run(
      clock - 48 * 3600_000,
    );

    const swept = identity.sweepExpired();
    expect(swept.sessions).toBe(1);
    expect(swept.emailTokens).toBe(1);
    expect(swept.loginAttempts).toBe(1);

    const remainingSessions = db.prepare(`SELECT id FROM sessions`).all() as { id: string }[];
    const remainingIds = remainingSessions.map((r) => r.id);
    expect(remainingIds).toContain('s_live');
    expect(remainingIds).not.toContain('s_old');
  });

  it('单用户 /v1/responses 超过并发上限返回 429，请求结束后释放名额', async () => {
    let releaseFirst: (() => void) | undefined;
    let notifyArrived: () => void = () => undefined;
    const arrived = new Promise<void>((resolve) => {
      notifyArrived = resolve;
    });
    const upstream = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        if (!releaseFirst) {
          releaseFirst = () => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ id: 'r1', usage: { input_tokens: 1, output_tokens: 1 } }));
          };
          notifyArrived();
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ id: 'r2', usage: { input_tokens: 1, output_tokens: 1 } }));
        }
      });
    });
    const upstreamUrl = await listenServer(upstream);

    const { baseUrl, adminToken } = await startIdentity({
      allowPrivateUpstreams: true,
      maxConcurrentResponsesPerUser: 1,
    });
    await fetch(`${baseUrl}/v1/admin/models`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        modelId: 'slow-model',
        displayName: '慢模型',
        provider: 'private',
        upstreamModel: 'slow-model',
        adapter: 'responses',
        baseUrl: `${upstreamUrl}/v1`,
        apiKey: 'sk-slow',
      }),
    });

    const p1 = fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ model: 'slow-model', input: 'one' }),
    });
    await arrived;

    const p2 = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ model: 'slow-model', input: 'two' }),
    });
    expect(p2.status).toBe(429);

    releaseFirst?.();
    const r1 = await p1;
    expect(r1.status).toBe(200);

    const r3 = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ model: 'slow-model', input: 'three' }),
    });
    expect(r3.status).toBe(200);
  });

  it('/v1/responses 超过请求体上限：非 SSE 返回 413，SSE 返回 context_length_exceeded 以便内核压缩', async () => {
    const { baseUrl, adminToken } = await startIdentity({
      maxResponsesBodyBytes: 128,
    });
    const payload = JSON.stringify({ model: 'any-model', input: 'x'.repeat(512) });

    const jsonRes = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: payload,
    });
    expect(jsonRes.status).toBe(413);

    const refused = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminToken}`,
        accept: 'application/json, text/event-stream;Q=0.000',
      },
      body: payload,
    });
    expect(refused.status).toBe(413);
    expect(refused.headers.get('content-type')).toContain('application/json');

    const sseRes = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, Text/Event-Stream;q=0.5',
        authorization: `Bearer ${adminToken}`,
      },
      body: payload,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const body = await sseRes.text();
    expect(body).toContain('"type":"response.failed"');
    expect(body).toContain('"code":"context_length_exceeded"');
    expect(body.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it('/v1/responses 多包大请求体（4MB）超限时稳定返回 413/SSE，不触发写入侧 EPIPE', async () => {
    const { baseUrl, adminToken } = await startIdentity({
      maxResponsesBodyBytes: 64 * 1024,
    });
    const payload = JSON.stringify({ model: 'any-model', input: 'x'.repeat(4 * 1024 * 1024) });

    // 本机网关 forwardHosted 走 Node fetch 且不带 Accept: text/event-stream，必须稳定拿到 413 而不是 EPIPE → 502
    const jsonRes = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: payload,
    });
    expect(jsonRes.status).toBe(413);

    const sseRes = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        authorization: `Bearer ${adminToken}`,
      },
      body: payload,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const body = await sseRes.text();
    expect(body).toContain('"code":"context_length_exceeded"');
    expect(body.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it('在途请求体总量超限时拒绝且不触发压缩；请求结束后名额归还', async () => {
    let releaseFirst: (() => void) | undefined;
    let notifyArrived: () => void = () => undefined;
    const arrived = new Promise<void>((resolve) => {
      notifyArrived = resolve;
    });
    const upstream = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        if (!releaseFirst) {
          releaseFirst = () => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ id: 'r1', usage: { input_tokens: 1, output_tokens: 1 } }));
          };
          notifyArrived();
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ id: 'r2', usage: { input_tokens: 1, output_tokens: 1 } }));
        }
      });
    });
    const upstreamUrl = await listenServer(upstream);
    const payload = JSON.stringify({ model: 'slow-model', input: 'x'.repeat(200) });
    const { baseUrl, adminToken } = await startIdentity({
      allowPrivateUpstreams: true,
      maxInflightResponsesBytes: Buffer.byteLength(payload),
    });
    await fetch(`${baseUrl}/v1/admin/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        modelId: 'slow-model',
        displayName: '慢模型',
        provider: 'private',
        upstreamModel: 'slow-model',
        adapter: 'responses',
        baseUrl: `${upstreamUrl}/v1`,
        apiKey: 'sk-slow',
      }),
    });

    const headers = {
      'content-type': 'application/json',
      authorization: `Bearer ${adminToken}`,
    };
    const first = fetch(`${baseUrl}/v1/responses`, { method: 'POST', headers, body: payload });
    await arrived;

    const blocked = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers,
      body: payload,
    });
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe(
      'responses_inflight_limit',
    );

    const blockedSse = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { ...headers, accept: 'text/event-stream' },
      body: payload,
    });
    expect(blockedSse.status).toBe(200);
    const blockedBody = await blockedSse.text();
    expect(blockedBody).toContain('"code":"invalid_prompt"');
    expect(blockedBody).toContain('请求体已达上限');
    expect(blockedBody).not.toContain('context_length_exceeded');

    releaseFirst?.();
    expect((await first).status).toBe(200);

    const again = await fetch(`${baseUrl}/v1/responses`, {
      method: 'POST',
      headers,
      body: payload,
    });
    expect(again.status).toBe(200);
  });

  it('托管上游 400 超长 / 504 HTML / 200 Chat 流内错误（含无末尾换行）与卡死错误体均能安全收敛', async () => {
    let mode: 'ctx400' | 'html504' | 'chat200err' | 'stalled502' | 'ok' = 'ctx400';
    const stalledSockets: ServerResponse[] = [];
    const upstream = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        if (mode === 'ctx400') {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 'invalid_request_error',
                message: "This model's maximum context length is 128000 tokens.",
              },
            }),
          );
          return;
        }
        if (mode === 'html504') {
          res.writeHead(504, { 'content-type': 'text/html' });
          res.end('<html><head><title>504 Gateway Time-out</title></head></html>');
          return;
        }
        if (mode === 'stalled502') {
          res.writeHead(502, { 'content-type': 'text/plain' });
          res.write('partial');
          stalledSockets.push(res);
          return;
        }
        if (mode === 'ok') {
          res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
          res.end(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
          );
          return;
        }
        // 无末尾换行的流内错误帧，EOF 时也必须刷出而不是误发 response.completed
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        res.end(
          `data: ${JSON.stringify({ error: { code: 'context_length_exceeded', message: 'ctx too long' } })}`,
        );
      });
    });
    const upstreamUrl = await listenServer(upstream);
    const { baseUrl, adminToken } = await startIdentity({
      allowPrivateUpstreams: true,
      maxConcurrentResponsesPerUser: 1,
      errorBodyTimeoutMs: 80,
    });

    await fetch(`${baseUrl}/v1/admin/models`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        modelId: 'chat-err-model',
        displayName: '测试模型',
        provider: 'private',
        upstreamModel: 'chat-err-model',
        adapter: 'chat',
        baseUrl: `${upstreamUrl}/v1/chat/completions`,
        apiKey: 'sk-err',
      }),
    });

    const postSse = () =>
      fetch(`${baseUrl}/v1/responses`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ model: 'chat-err-model', input: 'hi', stream: true }),
      });

    try {
      mode = 'ctx400';
      const r400 = await postSse();
      expect(r400.status).toBe(200);
      const t400 = await r400.text();
      expect(t400).toContain('"code":"context_length_exceeded"');

      mode = 'html504';
      const r504 = await postSse();
      expect(r504.status).toBe(200);
      const t504 = await r504.text();
      expect(t504).toContain('"code":"upstream_disconnected"');
      expect(t504).not.toContain('<html');

      mode = 'chat200err';
      const r200 = await postSse();
      expect(r200.status).toBe(200);
      const t200 = await r200.text();
      expect(t200).toContain('"type":"response.failed"');
      expect(t200).toContain('"code":"context_length_exceeded"');
      expect(t200).not.toContain('"type":"response.completed"');

      // 上游返回 502 头后卡死不关流，必须在 errorBodyTimeoutMs 内超时收尾并释放并发名额
      mode = 'stalled502';
      const rStalled = await postSse();
      expect(rStalled.status).toBe(200);
      const tStalled = await rStalled.text();
      expect(tStalled).toContain('"code":"upstream_disconnected"');

      mode = 'ok';
      const rAfter = await postSse();
      expect(rAfter.status).toBe(200);
      expect(await rAfter.text()).toContain('"type":"response.completed"');
    } finally {
      for (const s of stalledSockets) s.destroy();
    }
  });

  it('配额班级删除保护 default 与被引用班级，空班级可正常删除', async () => {
    const { baseUrl, identity, adminId, adminToken } = await startIdentity({});
    identity.upsertQuotaClass(adminId, 'pro', 5_000_000);
    identity.assignQuotaClass(adminId, adminId, 'pro');

    const delDefault = await fetch(`${baseUrl}/v1/admin/quota-classes/delete`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'default' }),
    });
    expect(delDefault.status).toBe(400);

    const delInUse = await fetch(`${baseUrl}/v1/admin/quota-classes/delete`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'pro' }),
    });
    expect(delInUse.status).toBe(409);

    identity.assignQuotaClass(adminId, adminId, 'default');
    const delFree = await fetch(`${baseUrl}/v1/admin/quota-classes/delete`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'pro' }),
    });
    expect(delFree.status).toBe(200);
    expect(identity.listQuotaClasses(adminId).some((c) => c.name === 'pro')).toBe(false);
  });
});
