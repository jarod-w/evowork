import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  createDefaultSensitivePolicy,
  createMasterKeyProvider,
  createSensitiveStage,
  hexToBytes,
  SENSITIVE_SUMMARY_HEADER,
  type SensitiveHitSummary,
} from '@evowork/sensitive';
import { afterEach, describe, expect, it } from 'vitest';

import { createModelRegistryFrom, P0_MODELS } from '../src/capabilities.js';
import type { ResolvedModel } from '../src/layers.js';
import type { Provider } from '../src/providers/types.js';
import { createGatewayServer } from '../src/server.js';

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (closers.length > 0) {
    const fn = closers.pop()!;
    await fn();
  }
});

function terminatingModels(): ResolvedModel[] {
  return P0_MODELS.map((m) => ({
    ...m,
    credentialSource: 'byok',
    layer: 'builtin',
  }));
}

function hostedModels(): ResolvedModel[] {
  return P0_MODELS.map((m) => ({
    ...m,
    credentialSource: 'hosted',
    layer: 'tenant',
  }));
}

describe('网关 SensitiveStage 挂载与本机汇总头透传（26 §3.3 / SD-Q9 / SD-Q11）', () => {
  it('云端/企业网关挂载 SensitiveStage：上游只见仿真值，下游 SSE 还原原值并带汇总头', async () => {
    let seenByProvider = '';
    const fakeProvider: Provider = {
      id: 'deepseek',
      async send(chatReq) {
        seenByProvider = JSON.stringify(chatReq);
        const match = /1[3-9]\d{9}/.exec(seenByProvider);
        const surPhone = match?.[0] ?? '';
        async function* lines() {
          yield `data: ${JSON.stringify({
            id: 'chatcmpl_1',
            choices: [
              { index: 0, delta: { role: 'assistant', content: `请拨打 ${surPhone.slice(0, 6)}` } },
            ],
          })}`;
          yield `data: ${JSON.stringify({
            id: 'chatcmpl_1',
            choices: [{ index: 0, delta: { content: `${surPhone.slice(6)}` } }],
          })}`;
          yield `data: ${JSON.stringify({
            id: 'chatcmpl_1',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 8 },
          })}`;
          yield 'data: [DONE]';
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          lines: lines(),
        };
      },
      mapError(_status, body) {
        return { message: String(body) };
      },
    };

    const models = terminatingModels();
    const targetModelId = models.find((m) => m.provider === 'deepseek')!.id;
    const policy = { ...createDefaultSensitivePolicy(), version: 1, enabled: true };
    const stage = createSensitiveStage({
      policyProvider: { getPolicy: () => policy },
      keyProvider: createMasterKeyProvider(
        hexToBytes('2222222222222222222222222222222222222222222222222222222222222222'),
      ),
    });

    const server = createGatewayServer({
      models: createModelRegistryFrom(models),
      providers: { deepseek: fakeProvider },
      configFor: () => ({ baseUrl: 'http://fake', apiKey: 'k', timeoutMs: 5_000 }),
      authenticate: () => true,
      sensitive: stage,
      resolveSensitiveActor: () => ({ tenant: 't1', sub: 'u1' }),
      heartbeatMs: 0,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));

    const res = await fetch(`http://127.0.0.1:${port}/v1/responses`, {
      method: 'POST',
      headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: targetModelId,
        prompt_cache_key: 'thread-gw-1',
        input: [
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: '客户手机 13812345678' }],
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get(SENSITIVE_SUMMARY_HEADER)).toBe('v1;surrogate=cn_mobile:1');
    expect(seenByProvider).not.toContain('13812345678');

    const sse = await res.text();
    expect(sse).toContain('请拨打 ');
    expect(sse).toContain('13812345678');
  });

  it.each([200, 413])('本机网关向 SSE 客户端透传云端 %i 的汇总头并通知对应线程', async (status) => {
    const cloudMock = createServer((_req, res) => {
      res.writeHead(status, {
        'content-type': status === 413 ? 'text/plain' : 'text/event-stream; charset=utf-8',
        [SENSITIVE_SUMMARY_HEADER]: 'v1;surrogate=cn_mobile:2',
      });
      res.end(status === 413 ? 'Payload Too Large' : 'data: [DONE]\n\n');
    });
    await new Promise<void>((resolve) => cloudMock.listen(0, '127.0.0.1', resolve));
    const cloudPort = (cloudMock.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => cloudMock.close(() => resolve())));

    const models = hostedModels();
    const targetModelId = models[0]!.id;
    const received: { threadId?: string | undefined; summary: SensitiveHitSummary }[] = [];
    const localGw = createGatewayServer({
      models: createModelRegistryFrom(models),
      providers: {},
      configFor: () => ({ baseUrl: 'http://unused', apiKey: '', timeoutMs: 5_000 }),
      authenticate: () => true,
      hostedForward: {
        upstreamBaseUrl: `http://127.0.0.1:${cloudPort}`,
        accessJwt: 'jwt-1',
      },
      onSensitiveSummary: (info) => received.push(info),
      heartbeatMs: 0,
    });
    await new Promise<void>((resolve) => localGw.listen(0, '127.0.0.1', resolve));
    const localPort = (localGw.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => localGw.close(() => resolve())));

    const res = await fetch(`http://127.0.0.1:${localPort}/v1/responses`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer local',
        'content-type': 'application/json',
        'x-client-request-id': 'thread-local-77',
        accept: 'text/event-stream',
      },
      body: JSON.stringify({ model: targetModelId, input: [] }),
    });
    expect(res.status).toBe(200);
    const body = await res.text();
    if (status === 413) expect(body).toContain('context_length_exceeded');
    else expect(body).toBe('data: [DONE]\n\n');
    expect(res.headers.get(SENSITIVE_SUMMARY_HEADER)).toBe('v1;surrogate=cn_mobile:2');

    expect(received).toHaveLength(1);
    expect(received[0]?.threadId).toBe('thread-local-77');
    expect(received[0]?.summary.surrogate.cn_mobile).toBe(2);
    expect(received[0]?.summary.totalProtected).toBe(2);
  });
});
