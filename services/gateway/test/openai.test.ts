import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createModelRegistryFrom,
  customModelConfig,
  encodeTenantModels,
  parseCustomModels,
  parseRemoteCatalog,
  parseTenantModels,
  PROVIDERS,
  runPipeline,
  toRegistryEntry,
  type ResponsesEvent,
} from '../src/index.js';

const spec = {
  id: 'openai/gpt-5.4-mini',
  displayName: '我的模型',
  provider: 'openai',
  upstreamModel: 'gpt-5.4-mini',
  baseUrl: 'https://api.openai.com/v1',
  keyEnv: 'EVOWORK_CUSTOM_KEY_1',
  capabilities: {},
};
const request = {
  model: spec.id,
  instructions: '请使用工具',
  input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: '你好' }] }],
  tools: [{ type: 'function', name: 'read', parameters: { type: 'object' } }],
  reasoning: { effort: 'low' },
  include: ['reasoning.encrypted_content'],
  client_metadata: { internal: 'internal-only' },
  store: true,
};

const created = { type: 'response.created', response: { id: 'resp_1' } };
async function run(frames: unknown[], status = 200) {
  const { specs } = parseCustomModels(JSON.stringify([spec]));
  const saved = specs[0]!;
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(
        status === 200
          ? frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('')
          : JSON.stringify(frames[0]),
        { status },
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  const events: ResponsesEvent[] = [];
  for await (const event of runPipeline(
    request,
    { requestId: 'test' },
    {
      models: createModelRegistryFrom([toRegistryEntry(saved)]),
      providers: PROVIDERS,
      configFor: () => customModelConfig(saved, { [spec.keyEnv]: 'sk-probe' }, 1000),
    },
  ))
    events.push(event);
  return { events, fetchMock };
}

afterEach(() => vi.unstubAllGlobals());

describe('官方 Responses API', () => {
  it('原生发送工具和推理参数，保留流式文本、工具调用和用量', async () => {
    const frames = [
      created,
      {
        type: 'response.output_text.delta',
        delta: '好的',
        output_index: 0,
        content_index: 0,
        item_id: 'msg_1',
      },
      {
        type: 'response.output_item.done',
        output_index: 1,
        item: { type: 'function_call', name: 'read', call_id: 'call_a', arguments: '{}' },
      },
      {
        type: 'response.completed',
        response: { id: 'resp_1', usage: { input_tokens: 15, output_tokens: 4, total_tokens: 19 } },
      },
    ];
    const { events, fetchMock } = await run(frames);
    expect(events).toEqual(frames);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { authorization: 'Bearer sk-probe' },
    });
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: spec.upstreamModel,
      stream: true,
      store: false,
      input: request.input,
      tools: request.tools,
      reasoning: request.reasoning,
      include: request.include,
    });
    expect(body).not.toHaveProperty('client_metadata');
    expect(body).not.toHaveProperty('messages');
  });

  it('断流不能伪造完成事件，也不重复发送 created', async () => {
    const { events } = await run([created]);
    expect(events).toEqual([
      created,
      expect.objectContaining({
        type: 'response.failed',
        response: {
          id: 'resp_1',
          error: expect.objectContaining({ code: 'upstream_disconnected' }),
        },
      }),
    ]);
  });

  it('流内错误与未完成事件都终止请求，不追加完成事件', async () => {
    const incomplete = {
      type: 'response.incomplete',
      response: { id: 'resp_1', incomplete_details: { reason: 'max_output_tokens' } },
    };
    expect((await run([created, incomplete])).events).toEqual([created, incomplete]);
    const error = { code: 'context_length_exceeded', message: '上下文超限' };
    for (const frame of [
      { type: 'error', ...error },
      { type: 'response.failed', response: { id: 'resp_1', error } },
    ]) {
      const { events } = await run([created, frame]);
      expect(events).toHaveLength(2);
      expect(events[1]).toMatchObject({
        type: 'response.failed',
        response: { id: 'resp_1', error },
      });
    }
  });

  it('额度耗尽与无权访问不重试，也不回退到 Chat', async () => {
    for (const [status, code, expected] of [
      [429, 'insufficient_quota', 'insufficient_quota'],
      [404, 'model_not_found', 'invalid_prompt'],
    ] as const) {
      const { events, fetchMock } = await run([{ error: { code, message: '拒绝' } }], status);
      expect(events.at(-1)).toMatchObject({
        type: 'response.failed',
        response: { error: { code: expected } },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('租户目录和远端目录保留官方型号，不附带密钥或地址', () => {
    const model = toRegistryEntry(parseCustomModels(JSON.stringify([spec])).specs[0]!);
    const tenant = parseTenantModels(encodeTenantModels([model])).specs;
    expect(tenant[0]).toMatchObject({
      provider: 'openai',
      verified: false,
      capabilities: { imageInput: true, maxContextTokens: 400_000 },
    });
    expect(parseRemoteCatalog({ data: tenant })[0]).toMatchObject({
      provider: 'openai',
      credentialSource: 'hosted',
    });
  });
});
