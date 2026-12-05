import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { generateEs256KeyPair } from '@evowork/account';
import { afterEach, describe, expect, it } from 'vitest';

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
  });
  identity.bootstrap({
    email: 'admin@example.com',
    password: 'change-me',
    tenantName: 'acme',
  });
  const adminRow = db
    .prepare(`SELECT id FROM users WHERE email = ?`)
    .get('admin@example.com') as { id: string };
  const server = createIdentityServer({
    identity,
    keys,
    internalToken: 'svc-token',
    ...(opts.shareInternal ? { shareInternal: opts.shareInternal } : {}),
    ...(opts.allowPrivateUpstreams ? { allowPrivateUpstreams: true } : {}),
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
  return { baseUrl, identity, mailer, adminId: adminRow.id, adminToken: relogin.accessToken };
}

describe('托管模型代理 · Chat Completions 适配与回退', () => {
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
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl_1',
            choices: [{ index: 0, delta: { role: 'assistant', content: '你好，' }, finish_reason: null }],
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
        upstreamModel: 'deepseek-chat',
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
        input: [{ role: 'user', content: [{ type: 'input_text', text: '打个招呼' }] }],
      }),
    });
    expect(resp.status).toBe(200);
    const sse = await resp.text();
    expect(received).toHaveLength(1);
    expect(received[0]?.path).toBe('/v1/chat/completions');
    expect(received[0]?.body.model).toBe('deepseek-chat');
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
            choices: [{ index: 0, message: { role: 'assistant', content: 'fallback ok' }, finish_reason: 'stop' }],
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
          throw new MailDeliveryError('smtp down');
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
