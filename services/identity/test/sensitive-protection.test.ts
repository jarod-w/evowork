import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { generateEs256KeyPair } from '@evowork/account';
import {
  createDefaultSensitivePolicy,
  parseSensitiveSummaryHeader,
  SENSITIVE_SUMMARY_HEADER,
} from '@evowork/sensitive';
import { afterEach, describe, expect, it } from 'vitest';

import { openIdentityDb } from '../src/db.js';
import { createIdentityServer } from '../src/http.js';
import { memoryMailer } from '../src/mailer.js';
import { TEST_ARGON } from '../src/password.js';
import { parseMasterKey } from '../src/secret-box.js';
import { createIdentity } from '../src/service.js';

const MASTER = parseMasterKey('ab'.repeat(32));

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (closers.length > 0) {
    const fn = closers.pop()!;
    await fn();
  }
});

async function startFixture(upstreamStatus = 200) {
  let lastUpstreamBody = '';
  let capturedSurrogatePhone = '';

  const upstreamServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      lastUpstreamBody = Buffer.concat(chunks).toString('utf8');
      const phoneMatch = /1[3-9]\d{9}/.exec(lastUpstreamBody);
      capturedSurrogatePhone = phoneMatch?.[0] ?? '';

      if (upstreamStatus === 413) {
        res.writeHead(413).end('Payload Too Large');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      const p1 = capturedSurrogatePhone.slice(0, 5);
      const p2 = capturedSurrogatePhone.slice(5);
      const fullText = `已核对远航科技联系人 ${capturedSurrogatePhone}。`;

      const frames = [
        {
          type: 'response.output_text.delta',
          item_id: 'm1',
          content_index: 0,
          delta: `已核对远航`,
        },
        {
          type: 'response.output_text.delta',
          item_id: 'm1',
          content_index: 0,
          delta: `科技联系人 ${p1}`,
        },
        { type: 'response.output_text.delta', item_id: 'm1', content_index: 0, delta: `${p2}。` },
        { type: 'response.output_text.done', item_id: 'm1', content_index: 0, text: fullText },
        {
          type: 'response.output_item.done',
          item: {
            id: 'm1',
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: fullText }],
          },
        },
        {
          type: 'response.completed',
          response: {
            id: 'resp_fake',
            status: 'completed',
            output: [
              {
                id: 'm1',
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: fullText }],
              },
            ],
            usage: { input_tokens: 120, output_tokens: 45 },
          },
        },
      ];

      for (const ev of frames) {
        res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
      }
      res.end('data: [DONE]\n\n');
    });
  });

  await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
  const upstreamPort = (upstreamServer.address() as AddressInfo).port;
  closers.push(() => new Promise<void>((resolve) => upstreamServer.close(() => resolve())));

  const db = openIdentityDb(':memory:');
  const keys = generateEs256KeyPair();
  const identity = createIdentity({
    db,
    keys,
    masterKey: MASTER,
    mailer: memoryMailer(),
    argon: TEST_ARGON,
    publicOrigin: 'http://127.0.0.1',
  });
  const boot = identity.bootstrap({
    email: 'admin@example.com',
    password: 'change-me',
    tenantName: 'acme',
  });

  const server = createIdentityServer({
    identity,
    keys,
    internalToken: 'internal-secret',
    allowPrivateUpstreams: true,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const idPort = (server.address() as AddressInfo).port;
  closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const baseUrl = `http://127.0.0.1:${idPort}`;

  // 管理员登录并改引导密码
  const loginRes = await fetch(`${baseUrl}/v1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: 'admin@example.com', password: 'change-me' }),
  });
  const loginBody = (await loginRes.json()) as { accessToken: string };
  const token = loginBody.accessToken;

  await fetch(`${baseUrl}/v1/password`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ current: 'change-me', next: 'new-strong-password-1' }),
  });

  // 添加一条托管模型指向假上游
  const addModelRes = await fetch(`${baseUrl}/v1/admin/models`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      modelId: 'evowork/deepseek-chat',
      displayName: 'DeepSeek',
      provider: 'deepseek',
      upstreamModel: 'deepseek-chat',
      adapter: 'deepseek',
      baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
      apiKey: 'upstream-key',
    }),
  });
  expect(addModelRes.status).toBe(200);

  return {
    db,
    baseUrl,
    token,
    tenantId: boot.tenantId,
    getLastUpstreamBody: () => lastUpstreamBody,
    getCapturedSurrogatePhone: () => capturedSurrogatePhone,
  };
}

describe('云端敏感信息保护端到端闭环（方案 C · 26 §15）', () => {
  it('管理端保存加密词典、云端发送前仿真、SSE 流还原原值、透出汇总头并写入聚合统计', async () => {
    const fx = await startFixture();

    const policy = {
      ...createDefaultSensitivePolicy(),
      enabled: true,
      custom: [
        {
          id: 'vip',
          label: '重点客户',
          kind: 'dictionary' as const,
          action: 'placeholder' as const,
          terms: ['星辰科技'],
          aliases: { 星辰科技: '远航科技' },
        },
      ],
    };

    const saveRes = await fetch(`${fx.baseUrl}/v1/admin/data-protection`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fx.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(policy),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as { policy: { version: number; enabled: boolean } };
    expect(saved.policy.version).toBe(1);
    expect(saved.policy.enabled).toBe(true);

    // 断言词典在库中为密文，不存明文客户名（SD-Q8=A）
    const rawRow = fx.db
      .prepare(`SELECT config_enc FROM tenant_sensitive_policies WHERE tenant_id = ?`)
      .get(fx.tenantId) as { config_enc: string };
    expect(rawRow.config_enc).not.toContain('星辰科技');
    expect(rawRow.config_enc).not.toContain('远航科技');

    // 断言管理审计不记词条原文
    const auditRes = await fetch(`${fx.baseUrl}/v1/admin/audit`, {
      headers: { authorization: `Bearer ${fx.token}` },
    });
    const auditText = await auditRes.text();
    expect(auditText).toContain('update-sensitive-policy');
    expect(auditText).not.toContain('星辰科技');

    // 发起真实 /v1/responses 请求
    const resp = await fetch(`${fx.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fx.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'evowork/deepseek-chat',
        prompt_cache_key: 'thread-e2e-1',
        input: [
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: '核对星辰科技电话 13812345678' }],
          },
        ],
      }),
    });
    expect(resp.status).toBe(200);

    // 汇总头只含类型与计数，不含原值或仿真值（SD-Q11=A）
    const summaryRaw = resp.headers.get(SENSITIVE_SUMMARY_HEADER) ?? undefined;
    expect(summaryRaw).toBeDefined();
    expect(summaryRaw).not.toContain('13812345678');
    expect(summaryRaw).not.toContain('星辰科技');
    const parsedSummary = parseSensitiveSummaryHeader(summaryRaw);
    expect(parsedSummary?.totalProtected).toBe(2);

    // 上游模型看到的请求中搜不到原值
    const upstreamBody = fx.getLastUpstreamBody();
    expect(upstreamBody).not.toContain('13812345678');
    expect(upstreamBody).not.toContain('星辰科技');
    expect(upstreamBody).toContain('远航科技');
    expect(fx.getCapturedSurrogatePhone()).toMatch(/^138\d{8}$/);
    expect(fx.getCapturedSurrogatePhone()).not.toBe('13812345678');

    // 下游收到的 SSE 流已还原为原值，且 delta 拼接 === done
    const sseText = await resp.text();
    expect(sseText).not.toContain(fx.getCapturedSurrogatePhone());
    expect(sseText).not.toContain('远航科技');
    expect(sseText).toContain('星辰科技');
    expect(sseText).toContain('13812345678');

    const dataEvents = sseText
      .split('\n')
      .filter((l) => l.startsWith('data: ') && l !== 'data: [DONE]')
      .map((l) => JSON.parse(l.slice(6)) as Record<string, unknown>);
    const deltaConcat = dataEvents
      .filter((e) => e.type === 'response.output_text.delta')
      .map((e) => String(e.delta))
      .join('');
    const doneEv = dataEvents.find((e) => e.type === 'response.output_text.done');
    expect(deltaConcat).toBe('已核对星辰科技联系人 13812345678。');
    expect(doneEv?.text).toBe(deltaConcat);

    // 查询周期聚合统计（SD-Q10=A）
    const statsRes = await fetch(`${fx.baseUrl}/v1/admin/data-protection/stats?window=7d`, {
      headers: { authorization: `Bearer ${fx.token}` },
    });
    const stats = (await statsRes.json()) as {
      totalHits: number;
      items: { ruleType: string; action: string; count: number }[];
    };
    expect(stats.totalHits).toBe(2);
    expect(stats.items.map((i) => i.ruleType).sort()).toEqual(['cn_mobile', 'custom_dict']);

    // 内部策略拉取接口需要 internalToken
    const noAuth = await fetch(`${fx.baseUrl}/v1/internal/sensitive-policy?tenant=${fx.tenantId}`);
    expect(noAuth.status).toBe(401);
    const withAuth = await fetch(
      `${fx.baseUrl}/v1/internal/sensitive-policy?tenant=${fx.tenantId}`,
      { headers: { 'x-evowork-internal': 'internal-secret' } },
    );
    expect(withAuth.status).toBe(200);
  });

  it('上游 413 转为 SSE 时仍返回本次请求的数据保护汇总', async () => {
    const fx = await startFixture(413);
    const headers = { authorization: `Bearer ${fx.token}`, 'content-type': 'application/json' };
    const save = await fetch(`${fx.baseUrl}/v1/admin/data-protection`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...createDefaultSensitivePolicy(), enabled: true }),
    });
    expect(save.status).toBe(200);

    const res = await fetch(`${fx.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { ...headers, accept: 'text/event-stream' },
      body: JSON.stringify({
        model: 'evowork/deepseek-chat',
        input: [
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: '电话 13812345678' }],
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('context_length_exceeded');
    expect(res.headers.get(SENSITIVE_SUMMARY_HEADER)).toBe('v1;surrogate=cn_mobile:1');
  });

  it('末条含密钥返回 invalid_prompt 拦截且不调用上游；开启 blockImages 时拦截图片', async () => {
    const fx = await startFixture();

    await fetch(`${fx.baseUrl}/v1/admin/data-protection`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fx.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        ...createDefaultSensitivePolicy(),
        enabled: true,
        blockImages: true,
      }),
    });

    const secret = 'sk-proj-abcdef1234567890ABCDEF1234';
    const r1 = await fetch(`${fx.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fx.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'evowork/deepseek-chat',
        input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: secret }] }],
      }),
    });
    const body1 = await r1.text();
    expect(body1).toContain('invalid_prompt');
    expect(body1).not.toContain(secret);
    expect(fx.getLastUpstreamBody()).toBe('');

    const r2 = await fetch(`${fx.baseUrl}/v1/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fx.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'evowork/deepseek-chat',
        input: [
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_image', image_url: 'data:image/png;base64,AAAA' }],
          },
        ],
      }),
    });
    const body2 = await r2.text();
    expect(body2).toContain('invalid_prompt');
    expect(body2).toContain('图片');
    expect(fx.getLastUpstreamBody()).toBe('');
  });
});
