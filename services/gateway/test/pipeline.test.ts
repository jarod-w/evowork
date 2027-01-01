/**
 * 整条链路（脱离 HTTP 层）+ **Q14 的不落盘断言**。
 *
 * 后者是 M0 必须拿到的三个结论之一（总纲 §10.2 第 2 条：网关不落盘承诺的可审计手段）。
 * 它是三个结论里**唯一不依赖真实 API key 的**，所以在这里就能拿到 ——
 * 见 work-priority §10 的 U 表。
 */
import { assertNoLeak, createLogger, memorySink } from '@evowork/logging';
import { describe, expect, it } from 'vitest';

import {
  createModelRegistry,
  type ModelRegistryEntry,
  type ProviderId,
} from '../src/capabilities.js';
import { ModelNotConfiguredError, runPipeline } from '../src/pipeline.js';
import { EVENT, type ResponsesRequest } from '../src/protocol.js';
import { UPSTREAM_DISCONNECTED } from '../src/idle.js';
import { PRIVATE } from '../src/providers/registry.js';
import { KERNEL_ERROR, type Provider } from '../src/providers/types.js';
import { checkAmountStream } from '../src/translate/purchase.js';
import type { ChatRequest } from '../src/translate/to-chat.js';

/** 一个可脚本化的上游：给它 SSE 行，它就照着回。 */
function fakeProvider(script: {
  readonly status?: number;
  readonly lines?: readonly string[];
  readonly throwOnSend?: boolean;
  readonly onRequest?: (body: unknown) => void;
}): Provider {
  return {
    id: 'fake',
    async send(request) {
      script.onRequest?.(request);
      if (script.throwOnSend) throw new Error('ECONNREFUSED');
      return {
        status: script.status ?? 200,
        headers: {},
        lines: (async function* () {
          for (const line of script.lines ?? []) yield line;
        })(),
      };
    },
    mapError: (status, body) => {
      const message =
        typeof body === 'object' && body !== null
          ? String((body as { error?: { message?: string } }).error?.message ?? 'upstream error')
          : String(body);
      if (status === 429) return { code: KERNEL_ERROR.rateLimit, message };
      if (status === 402) return { code: KERNEL_ERROR.quota, message };
      return { code: 'invalid_prompt', message };
    },
  };
}

const MODEL: ModelRegistryEntry = {
  id: 'evowork/test-model',
  provider: 'deepseek',
  upstreamModel: 'test-upstream',
  displayName: 'Test',
  tier: 'standard',
  verified: false,
  unverified: [],
  notes: 'test',
  capabilities: {
    streaming: true,
    toolCalls: true,
    parallelToolCalls: true,
    reasoning: true,
    promptCache: true,
    imageInput: false,
    maxContextTokens: 8_000,
  },
};

const TASK = {
  prompt: '把 data/ 下的三张表合并，按季度对比毛利率，重点讲鹏程公司的欠款风险',
  instructions: '你可以动手：读写工作空间内的文件、执行命令。产物优先用 pptx。',
  reply: '好的，我先读取三张表的表头，然后按季度分组计算毛利率。',
  toolArgs: '{"cmd":"python3 merge.py 鹏程公司-2026Q2.xlsx"}',
};

function request(over: Partial<ResponsesRequest> = {}): ResponsesRequest {
  return {
    model: MODEL.id,
    instructions: TASK.instructions,
    input: [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: TASK.prompt }] },
    ],
    stream: true,
    ...over,
  };
}

async function collect(gen: AsyncGenerator<{ type: string; [k: string]: unknown }>) {
  const events = [];
  for await (const event of gen) events.push(event);
  return events;
}

function deps(provider: Provider, models = createModelRegistry([MODEL])) {
  return {
    models,
    providers: { deepseek: provider },
    configFor: () => ({ baseUrl: 'https://upstream.invalid/v1', apiKey: 'sk-test' }),
    newResponseId: () => 'resp_test',
  };
}

describe('完整链路', () => {
  it('图片生成后查看结果：上游收到视觉输入并完成回合，图片不进入文本或日志', async () => {
    const image = 'data:image/png;base64,' + 'B'.repeat(2_000_000);
    const sink = memorySink();
    const model = { ...MODEL, capabilities: { ...MODEL.capabilities, imageInput: true } };
    let sent: ChatRequest | undefined;
    const provider = fakeProvider({
      onRequest: (body) => {
        sent = body as ChatRequest;
      },
      lines: [
        `data: ${JSON.stringify({ choices: [{ delta: { content: '天空图片已生成。' }, finish_reason: 'stop' }] })}`,
        'data: [DONE]',
      ],
    });
    const events = await collect(
      runPipeline(
        request({
          input: [
            { type: 'function_call', name: 'view_image', arguments: '{}', call_id: 'view_1' },
            {
              type: 'function_call_output',
              call_id: 'view_1',
              output: [{ type: 'input_image', image_url: image }],
            },
          ],
        }),
        { requestId: 'req_image' },
        {
          ...deps(provider, createModelRegistry([model])),
          logger: createLogger({ service: 'gateway', sink }),
        },
      ),
    );
    expect(events.at(-1)?.type).toBe(EVENT.completed);
    expect(sent?.messages.find((m) => m.role === 'tool')?.content).toBe('');
    expect(sent?.messages.at(-1)?.content).toEqual([
      { type: 'text', text: '工具 view_1 返回的图片：' },
      { type: 'image_url', image_url: { url: image } },
    ]);
    const text = sent?.messages
      .flatMap((m) =>
        typeof m.content === 'string'
          ? [m.content]
          : (m.content ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])),
      )
      .join('');
    expect(text).not.toContain('base64');
    expect(text?.length).toBeLessThan(1000);
    expect(JSON.stringify(sink.records)).not.toContain(image);
  });

  it('文本回复：请求被翻译成 Chat，响应被翻译成 Responses 事件', async () => {
    let sent: unknown;
    const provider = fakeProvider({
      onRequest: (body) => {
        sent = body;
      },
      lines: [
        `data: ${JSON.stringify({ choices: [{ delta: { content: '好的，' } }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: '我先读表头。' }, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, prompt_cache_hit_tokens: 40 } })}`,
        'data: [DONE]',
      ],
    });

    const events = await collect(runPipeline(request(), { requestId: 'req_1' }, deps(provider)));

    // 上游收到的是 Chat 形状，且 instructions 变成了 system
    expect((sent as { model: string }).model).toBe('test-upstream');
    expect((sent as { messages: { role: string }[] }).messages[0]?.role).toBe('system');

    const types = events.map((e) => e.type);
    expect(types[0]).toBe(EVENT.created);
    expect(types).toContain(EVENT.outputTextDelta);
    expect(types.at(-1)).toBe(EVENT.completed);

    const completed = events.at(-1) as unknown as {
      response: {
        usage?: { input_tokens: number; input_tokens_details: { cached_tokens: number } };
      };
    };
    expect(completed.response.usage?.input_tokens).toBe(120);
    expect(completed.response.usage?.input_tokens_details.cached_tokens).toBe(40);
  });

  it('上游 HTTP 错误 → response.failed，且错误码被映射到内核认识的语义', async () => {
    const provider = fakeProvider({
      status: 429,
      lines: [JSON.stringify({ error: { message: 'too many requests' } })],
    });
    const events = await collect(runPipeline(request(), { requestId: 'req_1' }, deps(provider)));
    const failed = events.find((e) => e.type === EVENT.failed) as unknown as {
      response: { error: { code: string } };
    };
    expect(failed.response.error.code).toBe(KERNEL_ERROR.rateLimit);
  });

  it('上游在流里内联报错（有些实现不用状态码）也能识别', async () => {
    const provider = fakeProvider({
      lines: [
        `data: ${JSON.stringify({ error: { message: 'ctx too long', code: 'context_length_exceeded' } })}`,
      ],
    });
    const events = await collect(runPipeline(request(), { requestId: 'req_1' }, deps(provider)));
    expect(events.some((e) => e.type === EVENT.failed)).toBe(true);
  });

  it('上游不可达 → 显式失败、**内核会自动重试**、且这句话能到用户眼前（不静默换模型）', async () => {
    const provider = fakeProvider({ throwOnSend: true });
    const events = await collect(runPipeline(request(), { requestId: 'req_1' }, deps(provider)));
    const failed = events.find((e) => e.type === EVENT.failed) as unknown as {
      response: { error: { message: string; code: string } };
    };
    /*
     * 这个 code 决定了两件事，而**两件都不是"我们内部怎么分类"**：
     *   ① 内核重不重试 —— 认不出来的 code → `Retryable` → 退避重试；
     *      而 `server_is_overloaded` 是**终止**的（`protocol/src/error.rs:402`）。
     *   ② 用户看不看得到上一行这句话 —— `ServerOverloaded` 会把 message 丢掉，
     *      换成内核写死的 "Selected model is at capacity. Please try a different model."。
     * 所以断言的不是字符串本身，是"连不上要能自动再试，试完要说人话"。
     */
    expect(failed.response.error.code).toBe(UPSTREAM_DISCONNECTED);
    expect(failed.response.error.message).toContain('连不上模型服务');
    // 口气是"已经试过了"——这句话只在重试用完之后才显示，写成"请稍后重试"是在撒谎
    expect(failed.response.error.message).toContain('重试多次仍未成功');
  });

  it('未配置的模型 → 抛错，**不回落到别的模型**（03 §8）', async () => {
    const provider = fakeProvider({});
    await expect(
      collect(
        runPipeline(request({ model: 'evowork/不存在' }), { requestId: 'req_1' }, deps(provider)),
      ),
    ).rejects.toBeInstanceOf(ModelNotConfiguredError);
  });

  it('坏帧被跳过，不让整个回合失败', async () => {
    const provider = fakeProvider({
      lines: [
        'data: {这不是合法 JSON',
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })}`,
        'data: [DONE]',
      ],
    });
    const events = await collect(runPipeline(request(), { requestId: 'req_1' }, deps(provider)));
    expect(events.at(-1)?.type).toBe(EVENT.completed);
  });

  it('带图片但模型不支持 → 显式失败（不静默丢图）', async () => {
    const provider = fakeProvider({});
    const events = await collect(
      runPipeline(
        request({
          input: [
            {
              type: 'message',
              role: 'user',
              content: [
                { type: 'input_text', text: '看看这张图' },
                { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
              ],
            },
          ],
        }),
        { requestId: 'req_1' },
        deps(provider),
      ),
    );
    const failed = events.find((e) => e.type === EVENT.failed) as unknown as {
      response: { error: { message: string } };
    };
    expect(failed.response.error.message).toContain('不支持图片输入');
  });

  /**
   * 按模型所属的厂商决定去不去思维链：一个上一回合 + 一个正在调工具的当前回合，返回发给上游的
   * assistant 消息上各自的 reasoning_content。
   */
  async function sentReasoning(
    providerId: ProviderId,
    withTools = true,
  ): Promise<(string | undefined)[]> {
    let sent: unknown;
    const provider = fakeProvider({
      onRequest: (body) => {
        sent = body;
      },
      lines: [
        `data: ${JSON.stringify({ choices: [{ delta: { content: '好的' }, finish_reason: 'stop' }] })}`,
        'data: [DONE]',
      ],
    });
    await collect(
      runPipeline(
        request({
          tools: withTools ? [{ type: 'function', name: 'shell' }] : [],
          input: [
            {
              type: 'message',
              role: 'user',
              content: [{ type: 'input_text', text: '你能做什么' }],
            },
            { type: 'reasoning', summary: [{ type: 'summary_text', text: '上一回合先查工具' }] },
            { type: 'function_call', name: 'shell', arguments: '{}', call_id: 'c0' },
            { type: 'function_call_output', call_id: 'c0', output: 'ok' },
            {
              type: 'reasoning',
              summary: [{ type: 'summary_text', text: '上一回合的思维链' }],
            },
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: '我能写代码' }],
            },
            { type: 'message', role: 'user', content: [{ type: 'input_text', text: TASK.prompt }] },
            { type: 'reasoning', summary: [{ type: 'summary_text', text: '本回合先列目录' }] },
            { type: 'function_call', name: 'shell', arguments: '{"cmd":"ls"}', call_id: 'c1' },
            { type: 'function_call_output', call_id: 'c1', output: 'a.txt' },
          ],
        }),
        { requestId: 'req_1' },
        {
          ...deps(provider, createModelRegistry([{ ...MODEL, provider: providerId }])),
          providers: { [providerId]: provider },
        },
      ),
    );
    const messages = (sent as { messages: { role: string; reasoning_content?: string }[] })
      .messages;
    return messages.filter((m) => m.role === 'assistant').map((m) => m.reasoning_content);
  }

  it('DeepSeek 带 tools 时，上一回合的工具调用与普通回复都回传原始推理', async () => {
    expect(await sentReasoning('deepseek')).toEqual([
      '上一回合先查工具',
      '上一回合的思维链',
      '本回合先列目录',
    ]);
  });

  it('DeepSeek 没有 tools 时仍可省去上一回合推理', async () => {
    expect(await sentReasoning('deepseek', false)).toEqual([
      undefined,
      undefined,
      '本回合先列目录',
    ]);
  });

  it.each<ProviderId>(['moonshot', 'zhipu'])(
    '%s：之前用户回合的思维链不再回传，工具调用回合内的照旧挂回',
    async (providerId) => {
      expect(await sentReasoning(providerId)).toEqual([undefined, undefined, '本回合先列目录']);
    },
  );

  it('没实测过的通用接口（private）照原样回传之前回合的思维链', async () => {
    expect(await sentReasoning('private')).toEqual([
      '上一回合先查工具',
      '上一回合的思维链',
      '本回合先列目录',
    ]);
  });
});

describe('上游不说话时，发现它的必须是网关', () => {
  /**
   * 一个会"卡住"的上游：先按脚本吐几行，然后一直挂着，直到被 abort 才抛。
   *
   * 最后那段是照 undici 的真实行为写的：`fetch` 的流在 abort 之后会 reject。
   * 这条测试因此同时守着一件不显眼的事 —— 看门狗放弃那一片之后**必须接住它的拒绝**，
   * 否则就是一个没人接的 promise rejection，而那在 Node 里是直接把网关进程带走。
   */
  function stallingProvider(script: {
    readonly lines?: readonly string[];
    readonly gapMs?: number;
    readonly seen?: (signal: AbortSignal | undefined) => void;
  }): Provider {
    return {
      id: 'stall',
      async send(_request, _config, signal) {
        script.seen?.(signal);
        return {
          status: 200,
          headers: {},
          lines: (async function* () {
            for (const line of script.lines ?? []) {
              if (script.gapMs) await new Promise((r) => setTimeout(r, script.gapMs));
              yield line;
            }
            await new Promise((_resolve, reject) => {
              signal?.addEventListener('abort', () => reject(new Error('aborted')));
            });
          })(),
        };
      },
      mapError: (_status, body) => ({ message: String(body) }),
    };
  }

  it('上游一个字都不回 → 网关自己判失败，给的是**能显示给用户的中文原因**，不是内核那句 idle timeout', async () => {
    let signal: AbortSignal | undefined;
    const provider = stallingProvider({
      seen: (s) => {
        signal = s;
      },
    });

    const events = await collect(
      runPipeline(
        request(),
        { requestId: 'req_1' },
        { ...deps(provider), upstreamFirstChunkMs: 20, upstreamIdleMs: 20 },
      ),
    );

    const failed = events.find((e) => e.type === EVENT.failed) as unknown as {
      response: { error: { code: string; message: string } };
    };
    expect(failed).toBeDefined();
    /*
     * **卡死的连接要能自动再试**（2026-09-26 的产品决策），所以这里是内核认不出来的
     * code → `Retryable{message}`：退避重试，用完了再把这句中文给用户。
     * 换成 `server_is_overloaded` 的话两头都输：既不重试，显示的又是内核那句
     * "Selected model is at capacity."——一次上游卡死被说成"模型满了，换一个吧"。
     */
    expect(failed.response.error.code).toBe(UPSTREAM_DISCONNECTED);
    expect(failed.response.error.message).toContain('重试多次仍未成功');
    // 上游必须被真的掐断：只报失败不掐，那条请求还在上游那边计费
    expect(signal?.aborted).toBe(true);
  });

  it('首片的预算比流中途宽 —— 慢的首个 token 不该被当成"连接死了"', async () => {
    const provider = stallingProvider({
      lines: [`data: ${JSON.stringify({ choices: [{ delta: { content: '好的' } }] })}`],
      gapMs: 40,
    });

    const events = await collect(
      runPipeline(
        request(),
        { requestId: 'req_1' },
        // 首片给 2 秒、流中途只给 10ms：第一片等了 40ms 仍然要收下
        { ...deps(provider), upstreamFirstChunkMs: 2_000, upstreamIdleMs: 10 },
      ),
    );

    expect(events.map((e) => e.type)).toContain(EVENT.outputTextDelta);
    // 第一片之后上游就哑了 → 这时才轮到那个 10ms 的预算
    expect(events.at(-1)?.type).toBe(EVENT.failed);
  });

  it.each([false, true])('心跳不续期模型响应超时，已有工具片段=%s', async (afterToolFragment) => {
    let signal: AbortSignal | undefined;
    const frames = [
      ...(afterToolFragment
        ? [
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"read-1","function":{"name":"exec_command","arguments":"{"}}]}}]}',
          ]
        : []),
      ...Array.from({ length: 16 }, () => ': keep-alive'),
      'data: {"choices":[{"delta":{"content":"too late"},"finish_reason":"stop"}]}',
      'data: [DONE]',
    ];
    const provider = stallingProvider({
      lines: frames,
      gapMs: 8,
      seen: (value) => {
        signal = value;
      },
    });
    const events = await collect(
      runPipeline(
        request(),
        { requestId: 'heartbeat' },
        {
          ...deps(provider),
          upstreamFirstChunkMs: afterToolFragment ? 1_000 : 65,
          upstreamIdleMs: 65,
        },
      ),
    );

    expect(events.at(-1)).toMatchObject({
      type: EVENT.failed,
      response: { error: { code: UPSTREAM_DISCONNECTED } },
    });
    expect(events.some((event) => event.type === EVENT.outputItemDone)).toBe(false);
    expect(signal?.aborted).toBe(true);
  });

  it('首条心跳与角色帧保留模型开始输出前的等待预算', async () => {
    const provider: Provider = {
      ...fakeProvider({}),
      async send() {
        return {
          status: 200,
          headers: {},
          lines: (async function* () {
            yield ': keep-alive';
            yield 'data: {"choices":[{"delta":{"role":"assistant"}}]}';
            await new Promise((resolve) => setTimeout(resolve, 40));
            yield 'data: {"choices":[{"delta":{"content":"好了"},"finish_reason":"stop"}]}';
            yield 'data: [DONE]';
          })(),
        };
      },
    };
    const events = await collect(
      runPipeline(
        request(),
        { requestId: 'slow-start' },
        {
          ...deps(provider),
          upstreamFirstChunkMs: 500,
          upstreamIdleMs: 15,
        },
      ),
    );
    expect(events.at(-1)?.type).toBe(EVENT.completed);
  });

  it('看门狗关掉（0）时行为与从前一致：一直等下去', async () => {
    const provider = stallingProvider({
      lines: [
        `data: ${JSON.stringify({ choices: [{ delta: { content: '好的' }, finish_reason: 'stop' }] })}`,
        'data: [DONE]',
      ],
      gapMs: 30,
    });

    const events = await collect(
      runPipeline(
        request(),
        { requestId: 'req_1' },
        { ...deps(provider), upstreamFirstChunkMs: 0, upstreamIdleMs: 0 },
      ),
    );
    expect(events.at(-1)?.type).toBe(EVENT.completed);
  });

  it('提前离开时上游迭代器被关掉（`for await` 本来替我们做的那一下）', async () => {
    let closed = false;
    const provider: Provider = {
      id: 'closes',
      async send() {
        return {
          status: 200,
          headers: {},
          lines: (async function* () {
            try {
              yield `data: ${JSON.stringify({ choices: [{ delta: { content: '好的' } }] })}`;
              // 上游还有的是话要说，但我们会在 [DONE] 那一帧提前离开
              yield 'data: [DONE]';
              yield `data: ${JSON.stringify({ choices: [{ delta: { content: '还没完' } }] })}`;
            } finally {
              closed = true;
            }
          })(),
        };
      },
      mapError: (_status, body) => ({ message: String(body) }),
    };

    await collect(runPipeline(request(), { requestId: 'req_1' }, deps(provider)));

    /*
     * 关不掉的后果不是报错，是**慢性泄漏**：每一次提前离开都留一条还开着的上游连接
     * （真实 provider 里那是一个没取消的 fetch body）。
     */
    expect(closed).toBe(true);
  });

  it('停掉之后日志里记的是原因与等了多久，没有正文', async () => {
    const sink = memorySink();
    const logger = createLogger({ service: 'gateway', level: 'debug', sink });
    await collect(
      runPipeline(
        request(),
        { requestId: 'req_1' },
        { ...deps(stallingProvider({})), logger, upstreamFirstChunkMs: 20, upstreamIdleMs: 20 },
      ),
    );
    const text = sink.text();
    expect(text).toContain('gateway.stream.stalled');
    expect(text).toContain('UPSTREAM_IDLE');
    expect(text).not.toContain('鹏程');
  });
});

describe('Q14：不落盘 prompt 与响应体（M0 §10.2 第 2 条的可审计手段）', () => {
  it('一次完整请求跑完，日志里查不到 prompt / instructions / 回复 / 工具参数的 8 字片段', async () => {
    const sink = memorySink();
    const logger = createLogger({ service: 'gateway', level: 'debug', sink });

    const provider = fakeProvider({
      lines: [
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '先看表头，再分组计算毛利率。' } }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: TASK.reply } }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c0', function: { name: 'shell', arguments: TASK.toolArgs } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } })}`,
        'data: [DONE]',
      ],
    });

    await collect(runPipeline(request(), { requestId: 'req_1' }, { ...deps(provider), logger }));

    const logText = sink.text();
    // 四段敏感文本逐一断言
    assertNoLeak(logText, [TASK.prompt, TASK.instructions, TASK.reply, TASK.toolArgs], '网关日志');

    // 反面：该记的确实记了 —— 不是靠"什么都不记"通过的
    expect(logText).toContain('gateway.request.started');
    expect(logText).toContain('gateway.request.completed');
    expect(logText).toContain('"tokensIn":120');
    expect(logText).toContain('"promptDigest"');
    expect(logText).toContain('"ttfbMs"');
  });

  it('上游把请求 echo 进错误消息时，日志里也不出现它（最常见的泄露形态）', async () => {
    const sink = memorySink();
    const logger = createLogger({ service: 'gateway', sink });
    const echoed = `400 invalid_request: {"messages":[{"content":"${TASK.prompt}"}]}`;
    const provider = fakeProvider({
      status: 400,
      lines: [JSON.stringify({ error: { message: echoed } })],
    });

    const events = await collect(
      runPipeline(request(), { requestId: 'req_1' }, { ...deps(provider), logger }),
    );

    assertNoLeak(sink.text(), [TASK.prompt], '网关日志（上游错误路径）');
    // 但错误本身要如实传给内核（内核需要它来判断该不该重试）——
    // 「不落盘」不等于「不转发」，这个区分很重要
    const failed = events.find((e) => e.type === EVENT.failed) as unknown as {
      response: { error: { message: string } };
    };
    expect(failed.response.error.message).toContain('invalid_request');
  });

  it('日志字段只有注册过的那些（结构上就写不进正文）', async () => {
    const sink = memorySink();
    const logger = createLogger({ service: 'gateway', level: 'debug', sink, onViolation: 'throw' });
    const provider = fakeProvider({
      lines: [
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }] })}`,
        'data: [DONE]',
      ],
    });
    // onViolation: 'throw' —— 如果链路上有任何一处试图记未注册字段，这个测试会炸
    await collect(runPipeline(request(), { requestId: 'req_1' }, { ...deps(provider), logger }));
    expect(sink.records.length).toBeGreaterThan(0);
  });
});

describe('MiMo 503 SSE 错误信封', () => {
  it.each([200, 503])('HTTP %s 中的 SSE 错误保留可重试语义且不带 data 包装', async (status) => {
    const fake = fakeProvider({
      status,
      lines: [
        'data:{"error":{"code":"503","message":"Internal Server Error","type":"ServiceUnavailableError"}}',
        'data: [DONE]',
      ],
    });
    const events = await collect(
      runPipeline(
        request(),
        { requestId: 'mimo-503' },
        deps({ ...fake, mapError: PRIVATE.mapError }),
      ),
    );
    const failed = events.find((e) => e.type === EVENT.failed);
    expect(failed).toMatchObject({
      response: { error: { code: UPSTREAM_DISCONNECTED, message: 'Internal Server Error' } },
    });
    expect(events.some((e) => e.type === EVENT.completed)).toBe(false);
  });
});

describe('DeepSeek 和 Seed 采购问答金额核对', () => {
  async function answer(prompts: string[], reply: string, model = MODEL) {
    let sent: ChatRequest | undefined;
    const provider = fakeProvider({
      onRequest: (body) => {
        sent = body as ChatRequest;
      },
      lines: [
        ...[reply.slice(0, 2), reply.slice(2)].map(
          (content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }),
        ),
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
        'data: [DONE]',
      ],
    });
    const events = await collect(
      runPipeline(
        request({
          input: prompts.map((text) => ({
            type: 'message' as const,
            role: 'user' as const,
            content: [{ type: 'input_text' as const, text }],
          })),
        }),
        { requestId: 'purchase' },
        {
          ...deps(provider, createModelRegistry([model])),
          providers: { [model.provider]: provider },
        },
      ),
    );
    return {
      sent,
      reply: events
        .filter((e) => e.type === EVENT.outputTextDelta)
        .map((e) => e.delta)
        .join(''),
      events,
    };
  }
  it('Seed 单值税额补足单位，纯数字保持无单位，其他私有模型不变', async () => {
    const seed = {
      ...MODEL,
      provider: 'private' as const,
      upstreamModel: 'doubao-seed-2-1-pro-260915',
    };
    const prompt = '含税总价1130元，税率13%，只回复税额。';
    const tax = await answer([prompt], '130', seed);
    expect(tax.reply).toBe('130元');
    expect(JSON.stringify(tax.sent)).toContain('[金额与数量核算]');
    expect((await answer(['0.000001吨等于多少克？只回复数字。'], '1000', seed)).reply).toBe('1');
    const other = await answer([prompt], '130', { ...seed, upstreamModel: 'other' });
    expect(other.reply).toBe('130');
    expect(JSON.stringify(other.sent)).not.toContain('[金额与数量核算]');
  });
  it('禁止工具时逐片返回的错误金额也不能进入对话或最终结果', async () => {
    const result = await answer(
      ['禁止使用任何工具。玉米10吨，每吨2100元。只回复金额。'],
      '4,200,000元',
    );
    expect(result.reply).toBe('21000元');
    expect(JSON.stringify(result.events)).not.toContain('4,200,000');
    expect(JSON.stringify(result.sent)).toContain('21000');
  });
  it('不篡改解释、拒答、长度中断或工具事件，保留推理和用量', async () => {
    const prompt = '玉米10吨，每吨2100元。只回复金额。';
    for (const text of [
      '无法确认价格',
      '21000元，另有运费',
      '1,2',
      '21000 和 16000',
      '1'.repeat(130),
    ]) {
      expect((await answer([prompt], text)).reply).toBe(text);
    }
    for (const finish_reason of ['length', 'content_filter', 'tool_calls']) {
      const verify = checkAmountStream('21000元');
      const first = verify({ choices: [{ delta: { content: '42', reasoning_content: '核算' } }] });
      expect(first.choices?.[0]?.delta).toEqual({ content: null, reasoning_content: '核算' });
      const end = {
        choices: [
          {
            finish_reason,
            delta: {
              content: '00',
              ...(finish_reason === 'tool_calls' ? { tool_calls: [{ id: 'a', index: 0 }] } : {}),
            },
          },
        ],
      };
      expect(verify(end)).toEqual({
        choices: [{ finish_reason, delta: { ...end.choices[0]!.delta, content: '4200' } }],
      });
      const usage = { choices: [], usage: { total_tokens: 11 } };
      expect(verify(usage)).toBe(usage);
    }
  });
  it('按相同单位十进制精确计算，不跨不相关对话拼合', async () => {
    const rows = ['铝材0.1吨，每吨0.2元。只回复金额。', '铁材3吨，每吨1.02元。只回复金额。'];
    expect((await answer([rows[0]!], '13元')).reply).toBe('0.02元');
    expect((await answer([...rows, '两项合计多少元？只回复数字。'], '888')).reply).toBe('3.08');
    expect((await answer([...rows, '两项共多少吨？只回复数字。'], '213')).reply).toBe('3.1');
    expect(
      (await answer([...rows, '2项总计多少元?只回答数字', '两项共多少吨？只回复数字。'], '**213**'))
        .reply,
    ).toBe('3.1');
    expect((await answer([...rows, '换个话题', '两项合计多少元？只回复数字。'], '888')).reply).toBe(
      '888',
    );
  });
  it.each([
    ['不含税金额1,000元，增值税率13%，含税金额是多少？只回复数字。', '1130'],
    ['含税总价1130元，税率13%，只回复税额。', '130元'],
    ['原价1250元，打八折，只回复优惠金额。', '250元'],
    ['不含税金额1000元，打九折，税率13%，另加不计税运费20元，只回复应付总额。', '1037元'],
    ['玉米10吨，每公斤2100元。只回复金额。', '21000000元'],
    ['玉米10吨，每吨2100元，折扣九折。只回复金额。', '18900元'],
    ['设备3台，每台不含税单价100元，税率13%，只回复含税金额。', '339元'],
    ['设备1台，每台含税113元，增值税率13%，只回复税额。', '13元'],
    ['采购2件，每件含税100元，税率13%，保留两位小数，只回复不含税金额。', '176.99元'],
    ['设备1台，每台不含税0.05元，税率10%，精确到分，只回复税额。', '0.01元'],
    ['线材2千米，每米0.125元，优惠12.5%，只回复折后金额。', '218.75元'],
    ['钢材1.25吨，每千克未税4元，打八五折，税率13%，只回复含税总价。', '4802.5元'],
    ['油漆1500毫升，每升20元，整单减5元，只回复数字。', '25'],
    ['0.000001吨等于多少克？只回复数字。', '1'],
    ['1.2立方米换算成毫升，只回复数字。', '1200000'],
    ['采购2.5kg，单价80元/公斤，打8.5折，折后金额是多少？只回复数字。', '170'],
    ['设备1台，每台含税113元，税率13%，保留两位小数，只回复不含税金额。', '100.00元'],
  ])('复杂单值采购核算 %s', async (prompt, expected) => {
    const result = await answer(['禁止使用任何工具。' + prompt], '9,999,999元');
    expect(result.reply).toBe(expected);
    expect(JSON.stringify(result.sent)).toContain('[金额与数量核算]');
  });
  it('同口径跨单位合计，不混加税额和货款', async () => {
    const a = '铁材0.5吨，每公斤不含税2元，打九折，税率10%，只回复含税金额。';
    const b = '铜材250千克，每吨不含税1000元，税率10%，只回复含税金额。';
    const total = '两项合计多少元？只回复数字。';
    expect((await answer([a, b, total], '888')).reply).toBe('1265');
    expect((await answer([a, b, total, '两项共多少公斤？只回复数字。'], '888')).reply).toBe('750');
    expect((await answer([a, b.replace('回复含税金额', '回复税额'), total], '888')).reply).toBe(
      '888',
    );
  });
  it('不改含糊税费折扣、跨维度、不明确数量、代码或解释', async () => {
    for (const prompt of [
      '玉米1 2吨，每吨4元。只回复金额。',
      '玉米10吨，每升2100元。只回复金额。',
      '钢材1吨，每吨100元，税率13%，只回复金额。',
      '设备1台，每台含税100元，税率13%，只回复不含税金额。',
      '水1升等于多少公斤？只回复数字。',
      '设备1台，每台100元，优惠101%，只回复金额。',
      '不含税金额1000元，税率13%，另加运费20元，只回复应付总额。',
      '原价200元，打九折，另加不计税运费20元，只回复税额。',
      '设备1台，每台100元，折扣10%，只回复金额。',
      '设备1台，每台100元，打九折，优惠5%，只回复金额。',
      '设备1台，每台100元，整单减101元，只回复数字。',
      '设备1台，每台不含税100元，税率13%，税率9%，只回复税额。',
      '玉米约10吨，每吨2100元。只回复金额。',
      '玉米10吨，每吨2100元，满额九折。只回复金额。',
      '示例代码 10*2100',
      '玉米10吨，每吨2100元。请说明过程。',
    ]) {
      expect((await answer([prompt], '123元')).reply).toBe('123元');
    }
  });
});
