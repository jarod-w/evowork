import { ServerResponse, IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { relayChatAsResponses, responsesToChatRequest } from '../src/chat-adapter.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { flashPeak, reservationPrices, videoEstimate } from '../src/enterprise/list-prices.js';
import { receiptUsage, receiptLookup } from '../src/enterprise/receipts.js';
import { calculateCredits } from '@evowork/account';

it('按北京时间、假日和运营自定价冻结单次预占费率', () => {
  const model = {
    provider: 'deepseek',
    id: 'deepseek-flash',
    upstream_model: 'deepseek-flash',
    prices: flashPeak,
  };
  const price = (time: string) =>
    calculateCredits(
      { token_in: 1000000n, token_cached: 1000000n, token_out: 1000000n },
      reservationPrices(model, new Date('2027-01-' + time + '+08:00')),
      'ceil',
    );
  for (const s of ['04T09:00', '04T11:59', '04T14:00', '04T17:59']) expect(price(s)).toBe(1004n);
  for (const s of ['04T08:59', '04T12:00', '04T18:00', '01T10:00', '09T10:00'])
    expect(price(s)).toBe(502n);
  expect(reservationPrices({ ...model, prices: { token_in: '5' } })).toEqual({ token_in: '5' });
});
it('方舟按回执结算图片和视频，视频预估不代替实际 token', () => {
  const requestId = randomUUID();
  expect(videoEstimate(4, '480p')).toEqual({ token_out: 38880 });
  expect(
    receiptUsage(requestId, {
      provider: 'ark-seedance',
      requestId,
      usage: { completion_tokens: 39111 },
    }),
  ).toEqual({ token_out: 39111 });
  expect(
    receiptUsage(requestId, {
      provider: 'ark-seedream',
      requestId,
      usage: { generated_images: 2 },
    }),
  ).toEqual({ image: 2 });
});
it('回执隔离、缓存拆分、错单、缺单和链接拒绝', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ew-bill-'));
  try {
    const lookup = receiptLookup(dir),
      requestId = randomUUID(),
      file = join(dir, requestId + '.json');
    const input = {
      requestId,
      provider: 'deepseek',
      usage: { prompt_tokens: 11, prompt_cache_hit_tokens: 6, completion_tokens: 13 },
    };
    expect(await lookup(requestId)).toBeUndefined();
    await writeFile(file, JSON.stringify(input));
    expect(await lookup(requestId)).toEqual({ token_in: 5, token_cached: 6, token_out: 13 });
    const v8Id = '12345678-1234-8123-a123-1234567890ab';
    await writeFile(join(dir, v8Id + '.json'), JSON.stringify({ ...input, requestId: v8Id }));
    expect(await lookup(v8Id)).toEqual({ token_in: 5, token_cached: 6, token_out: 13 });
    await expect(lookup('../x')).rejects.toThrow();
    const other = randomUUID();
    await symlink(file, join(dir, other + '.json'));
    await expect(lookup(other)).rejects.toThrow();
    expect(() => receiptUsage(other, input)).toThrow();
    input.usage.prompt_tokens = 3;
    expect(() => receiptUsage(requestId, input)).toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('DeepSeek 流式原生缓存字段与兼容字段同时存在时只扣一次', async () => {
  const socket = new Socket();
  try {
    const res = new ServerResponse(new IncomingMessage(socket));
    for (const fields of [
      { prompt_cache_hit_tokens: 7 },
      { prompt_tokens_details: { cached_tokens: 7 } },
      { prompt_cache_hit_tokens: 7, prompt_tokens_details: { cached_tokens: 7 } },
    ]) {
      const chunk = JSON.stringify({
        choices: [],
        usage: { prompt_tokens: 13, completion_tokens: 6, ...fields },
      });
      const response = new Response('data: ' + chunk + '\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      });
      expect(await relayChatAsResponses(response, res, undefined, true)).toEqual({
        tokensIn: 13,
        tokensOut: 6,
        cached: 7,
      });
    }
  } finally {
    socket.destroy();
  }
});

it('企业代理在声明、历史调用和上游流之间保留 MCP 命名空间', async () => {
  const map = new Map(),
    namespace = 'mcp__business_ledger',
    name = 'calc_quote';
  const raw = {
    tools: [
      {
        type: 'namespace',
        name: namespace,
        tools: [{ type: 'function', name, parameters: { type: 'object' } }],
      },
    ],
    input: [{ type: 'function_call', name, namespace, call_id: 'a', arguments: '{}' }],
  };
  const req = responsesToChatRequest(raw, 'deepseek-flash', true, map);
  const flat = namespace + '__' + name;
  expect(req.tools).toMatchObject([{ function: { name: flat } }]);
  expect(req.messages).toMatchObject([{ tool_calls: [{ function: { name: flat } }] }]);
  const socket = new Socket();
  try {
    const res = new ServerResponse(new IncomingMessage(socket));
    const write = vi.spyOn(res, 'write').mockReturnValue(true);
    const delta = {
      tool_calls: [{ index: 0, id: 'a', function: { name: flat, arguments: '{}' } }],
    };
    await relayChatAsResponses(
      new Response('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      }),
      res,
      undefined,
      true,
      map,
    );
    const stream = write.mock.calls.map((c) => String(c[0])).join('');
    expect(stream).toContain('"namespace":"mcp__business_ledger"');
    expect(stream).toContain('"name":"calc_quote"');
  } finally {
    socket.destroy();
  }
});
