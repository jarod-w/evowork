/**
 * D2 语义矩阵逐行测。
 *
 * 矩阵有六行（流式事件序列 / 工具调用 / reasoning / prompt cache / 多模态 / token 用量），
 * 每一行"缺一项都会在真实任务里暴露"（D2 原话）。这个文件就是那六行的可执行版本。
 */
import { describe, expect, it } from 'vitest';

import { P0_MODELS, type ModelCapabilities } from '../src/capabilities.js';
import { EVENT } from '../src/protocol.js';
import {
  chunksFromCompletion,
  createTranslator,
  type ChatChunk,
} from '../src/translate/from-chat.js';
import { DROPS_PRIOR_TURN_REASONING } from '../src/providers/registry.js';
import { toChatRequest, UnsupportedInputError } from '../src/translate/to-chat.js';
import { chatToolName, namespacedToolNames } from '../src/translate/tool-names.js';
import { normalizeUsage } from '../src/translate/usage.js';

const FULL: ModelCapabilities = {
  streaming: true,
  toolCalls: true,
  parallelToolCalls: true,
  reasoning: true,
  promptCache: true,
  imageInput: true,
  maxContextTokens: 128_000,
};

const LIGHT: ModelCapabilities = {
  ...FULL,
  parallelToolCalls: false,
  reasoning: false,
  promptCache: false,
  imageInput: false,
};

function run(chunks: readonly ChatChunk[], capabilities = FULL) {
  const t = createTranslator({ responseId: 'resp_1', capabilities });
  const events = chunks.flatMap((c) => t.push(c));
  if (!chunks.some((chunk) => chunk.choices?.some((choice) => choice.finish_reason))) {
    events.push(
      ...t.push({
        choices: [
          {
            delta: {},
            finish_reason: chunks.some((chunk) =>
              chunk.choices?.some((choice) => choice.delta?.tool_calls?.length),
            )
              ? 'tool_calls'
              : 'stop',
          },
        ],
      }),
    );
  }
  return { events: [...events, ...t.finish()], translator: t };
}

// ─────────────────────── 矩阵第 1 行：流式事件序列 ───────────────────────

describe('① 流式事件序列：item_id / output_index 由网关自行编号（D2）', () => {
  it('上游在结束帧前断开，已流出的正文和推理不成为已完成的历史条目', () => {
    const translator = createTranslator({ responseId: 'resp_cutoff', capabilities: FULL });
    const preview = translator.push({
      choices: [{ delta: { content: '正文片段', reasoning_content: '推理片段' } }],
    });
    expect(preview).toContainEqual(expect.objectContaining({ type: EVENT.outputTextDelta }));
    expect(translator.finish()).toEqual([
      expect.objectContaining({
        type: EVENT.failed,
        response: expect.objectContaining({
          error: expect.objectContaining({ code: 'upstream_disconnected' }),
        }),
      }),
    ]);
  });

  it('文本流：created → item_added → 多个 delta → item_done → completed', () => {
    const { events } = run([
      { choices: [{ delta: { content: '好的，' } }] },
      { choices: [{ delta: { content: '我先读表头。' } }] },
      {
        choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      },
    ]);

    expect(events.map((e) => e.type)).toEqual([
      EVENT.created,
      EVENT.outputItemAdded,
      EVENT.outputTextDelta,
      EVENT.outputTextDelta,
      EVENT.outputItemDone,
      EVENT.completed,
    ]);
    // 能力齐全时不发降级事件（发了反而是噪音）
    expect(events.some((e) => e.type === EVENT.evoworkDegraded)).toBe(false);

    // 编号：同一个 item 的 delta 共享 item_id 与 output_index
    const deltas = events.filter((e) => e.type === EVENT.outputTextDelta) as {
      item_id: string;
      output_index: number;
    }[];
    expect(deltas[0]?.item_id).toBe(deltas[1]?.item_id);
    expect(deltas[0]?.output_index).toBe(0);

    // 收尾的 item 带完整文本（内核用它构造消息，delta 只用于 UI 流式）
    const done = events.find((e) => e.type === EVENT.outputItemDone) as unknown as {
      item: { content: { text: string }[] };
    };
    expect(done.item.content[0]?.text).toBe('好的，我先读表头。');
  });

  it('`response.created` 一定先发（内核靠它开始一次响应）', () => {
    const t = createTranslator({ responseId: 'resp_1', capabilities: FULL });
    const first = t.push({ choices: [{ delta: { content: 'x' } }] });
    expect(first[0]?.type).toBe(EVENT.created);
    // 只发一次
    const second = t.push({ choices: [{ delta: { content: 'y' } }] });
    expect(second.map((e) => e.type)).not.toContain(EVENT.created);
  });

  it('非流式上游可被切成事件流（重试路径要用）', () => {
    const chunks = chunksFromCompletion({
      id: 'up_1',
      choices: [{ message: { content: '一次性回复' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
    });
    const { events } = run(chunks);
    const done = events.find((e) => e.type === EVENT.outputItemDone) as unknown as {
      item: { content: { text: string }[] };
    };
    expect(done.item.content[0]?.text).toBe('一次性回复');
  });
});

// ─────────────────────── 矩阵第 2 行：工具调用 ───────────────────────

describe('② 工具调用：增量 arguments 重组 + 并行降级（D2）', () => {
  it('**按 index 累加**而不是按到达顺序拼 —— 一个字符一片也要拼对', () => {
    const { events } = run([
      {
        choices: [
          { delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'shell' } }] } },
        ],
      },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"cmd' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '":"ls' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ]);

    const call = events.find(
      (e) =>
        e.type === EVENT.outputItemDone &&
        (e as { item: { type: string } }).item.type === 'function_call',
    ) as { item: { name: string; arguments: string; call_id: string } };

    expect(call.item.name).toBe('shell');
    // Responses 要求 arguments 是**完整字符串**
    expect(call.item.arguments).toBe('{"cmd":"ls"}');
    expect(call.item.call_id).toBe('call_a');
  });

  it('多个并行 call 各自成 item，且按 output_index 升序发出', () => {
    const { events } = run([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'c0', function: { name: 'read', arguments: '{"p":"a"}' } },
                { index: 1, id: 'c1', function: { name: 'read', arguments: '{"p":"b"}' } },
              ],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ]);

    const calls = events.filter(
      (e) =>
        e.type === EVENT.outputItemDone &&
        (e as { item: { type: string } }).item.type === 'function_call',
    ) as { output_index: number; item: { call_id: string } }[];
    expect(calls.map((c) => c.item.call_id)).toEqual(['c0', 'c1']);
    expect(calls[0]!.output_index).toBeLessThan(calls[1]!.output_index);
  });

  it('上游声明不支持并行却回了多个 call → **全部转发**并记降级（丢一个 agent 就卡住）', () => {
    const { events, translator } = run(
      [
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'c0', function: { name: 'read', arguments: '{}' } },
                  { index: 1, id: 'c1', function: { name: 'read', arguments: '{}' } },
                ],
              },
            },
          ],
        },
      ],
      LIGHT,
    );
    const calls = events.filter(
      (e) =>
        e.type === EVENT.outputItemDone &&
        (e as { item: { type: string } }).item.type === 'function_call',
    );
    expect(calls).toHaveLength(2);
    expect(translator.degradations()).toContain('PARALLEL_TOOLS_SERIALIZED');
  });

  it('**工具调用的 item_done 必须在 completed 之前** —— 否则那次调用会丢', () => {
    const { events } = run([
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, id: 'c0', function: { name: 'x', arguments: '{}' } }],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ]);
    const doneIdx = events.findIndex(
      (e) =>
        e.type === EVENT.outputItemDone &&
        (e as { item: { type: string } }).item.type === 'function_call',
    );
    const completedIdx = events.findIndex((e) => e.type === EVENT.completed);
    expect(doneIdx).toBeGreaterThanOrEqual(0);
    expect(doneIdx).toBeLessThan(completedIdx);
  });

  it('arguments 为空时补 `{}` —— 空字符串会让内核的 JSON 解析失败', () => {
    const { events } = run([
      {
        choices: [
          { delta: { tool_calls: [{ index: 0, id: 'c0', function: { name: 'noargs' } }] } },
        ],
      },
    ]);
    const call = events.find(
      (e) =>
        e.type === EVENT.outputItemDone &&
        (e as { item: { type: string } }).item.type === 'function_call',
    ) as { item: { arguments: string } };
    expect(call.item.arguments).toBe('{}');
  });

  it('`finish_reason: tool_calls` 时 end_turn = false（回合还没结束）', () => {
    const { events } = run([{ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }]);
    const completed = events.find((e) => e.type === EVENT.completed) as unknown as {
      response: { end_turn?: boolean };
    };
    expect(completed.response.end_turn).toBe(false);
  });
});

// ─────────────────────── 矩阵第 3 行：reasoning ───────────────────────

describe('③ reasoning：有就映射，**没有就留空，不得伪造**（D2）', () => {
  it('有思维链 → reasoning item + summary delta', () => {
    const { events } = run([
      { choices: [{ delta: { reasoning_content: '先看表头，' } }] },
      { choices: [{ delta: { reasoning_content: '再分组。' } }] },
      { choices: [{ delta: { content: '好的' }, finish_reason: 'stop' }] },
    ]);

    const summaryDeltas = events.filter((e) => e.type === EVENT.reasoningSummaryTextDelta);
    expect(summaryDeltas).toHaveLength(2);

    const reasoningDone = events.find(
      (e) =>
        e.type === EVENT.outputItemDone &&
        (e as { item: { type: string } }).item.type === 'reasoning',
    ) as unknown as { item: { summary: { text: string }[]; encrypted_content: null } };
    expect(reasoningDone.item.summary[0]?.text).toBe('先看表头，再分组。');
    // **不伪造 encrypted_content**：编一个会让上游在下一轮拒绝整个请求
    expect(reasoningDone.item.encrypted_content).toBeNull();
  });

  it('思维链先发 output_item.added，内核才有 active item 能把增量推到 UI', () => {
    const { events } = run([
      { choices: [{ delta: { reasoning_content: '先看表头，' } }] },
      { choices: [{ delta: { content: '好的' } }] },
    ]);
    const added = events.filter((e) => e.type === EVENT.outputItemAdded) as {
      item: { type: string };
    }[];
    expect(added[0]?.item.type).toBe('reasoning');
    expect(added[1]?.item.type).toBe('message');
    expect(events.findIndex((e) => e.type === EVENT.outputItemAdded)).toBeLessThan(
      events.findIndex((e) => e.type === EVENT.reasoningSummaryTextDelta),
    );
  });

  it('没有思维链 → **一个 reasoning 事件都不发**（不留空壳）', () => {
    const { events } = run(
      [{ choices: [{ delta: { content: '好的' }, finish_reason: 'stop' }] }],
      LIGHT,
    );
    expect(events.some((e) => e.type.startsWith('response.reasoning'))).toBe(false);
    expect(
      events.some(
        (e) =>
          e.type === EVENT.outputItemDone &&
          (e as { item: { type: string } }).item.type === 'reasoning',
      ),
    ).toBe(false);
  });

  it('能力表说没有但上游给了 → 按上游为准不显示，并记一笔让人去修表', () => {
    const { events, translator } = run(
      [{ choices: [{ delta: { reasoning_content: '意外的思维链' }, finish_reason: 'stop' }] }],
      LIGHT,
    );
    expect(events.some((e) => e.type.startsWith('response.reasoning'))).toBe(false);
    expect(translator.degradations()).toContain('NO_REASONING');
  });
});

// ─────────────────────── 矩阵第 4 行 + 第 6 行：cache 与用量 ───────────────────────

describe('④⑥ 用量与 cache：三条会让整条流失败的硬约束', () => {
  it('给了 usage 就必须齐三个总数 + details 必须带各自的必填字段', () => {
    const { usage } = normalizeUsage(
      { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, prompt_cache_hit_tokens: 30 },
      { supportsPromptCache: true, supportsReasoning: true },
    );
    expect(usage).toEqual({
      input_tokens: 100,
      output_tokens: 50,
      total_tokens: 150,
      // 硬约束 1：details 一旦出现必须带 cached_tokens（内核该字段无 serde default）
      input_tokens_details: { cached_tokens: 30 },
      // 硬约束 2：同理
      output_tokens_details: { reasoning_tokens: 0 },
    });
  });

  it('total 缺失时用 input + output 补 —— 但 input/output 缺一个就整体省略', () => {
    expect(
      normalizeUsage(
        { prompt_tokens: 10, completion_tokens: 4 },
        { supportsPromptCache: true, supportsReasoning: false },
      ).usage?.total_tokens,
    ).toBe(14);

    // 半个 usage 会让内核 `failed to parse ResponseCompleted` → 整个回合失败，
    // 比"用量少记一次"严重得多
    const partial = normalizeUsage(
      { prompt_tokens: 10 },
      { supportsPromptCache: true, supportsReasoning: false },
    );
    expect(partial.usage).toBeUndefined();
    expect(partial.degradations).toContain('NO_USAGE_REPORTED');
  });

  it('**不支持 cache 的模型如实报 0**，不猜不估（10 §5.2）', () => {
    const { usage, degradations } = normalizeUsage(
      { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, prompt_cache_hit_tokens: 80 },
      { supportsPromptCache: false, supportsReasoning: false },
    );
    // 即使上游报了 80，能力表说不支持就记 0 —— 口径失真会直接影响向用户结算的配额
    expect(usage?.input_tokens_details?.cached_tokens).toBe(0);
    expect(degradations).toContain('NO_PROMPT_CACHE');
  });

  it('上游完全不报用量 → **省略 usage 而不是编一个**', () => {
    const { usage, degradations } = normalizeUsage(undefined, {
      supportsPromptCache: true,
      supportsReasoning: true,
    });
    expect(usage).toBeUndefined();
    expect(degradations).toEqual(['NO_USAGE_REPORTED']);
  });

  it('嵌套形状（prompt_tokens_details.cached_tokens）也能读', () => {
    const { usage } = normalizeUsage(
      {
        prompt_tokens: 100,
        completion_tokens: 50,
        total_tokens: 150,
        prompt_tokens_details: { cached_tokens: 25 },
        completion_tokens_details: { reasoning_tokens: 12 },
      },
      { supportsPromptCache: true, supportsReasoning: true },
    );
    expect(usage?.input_tokens_details?.cached_tokens).toBe(25);
    expect(usage?.output_tokens_details?.reasoning_tokens).toBe(12);
  });

  it('负数与非数字被当作缺失，不会写进用量', () => {
    const { usage } = normalizeUsage(
      { prompt_tokens: -1, completion_tokens: 5, total_tokens: 5 },
      { supportsPromptCache: true, supportsReasoning: true },
    );
    expect(usage).toBeUndefined();
  });
});

// ─────────────────────── 矩阵第 5 行：多模态 ───────────────────────

describe('⑤ 多模态：不支持时**明确报错**，不静默丢图（D2）', () => {
  const imageRequest = {
    model: 'evowork/glm-flash',
    input: [
      {
        type: 'message' as const,
        role: 'user',
        content: [
          { type: 'input_text' as const, text: '看看这张图' },
          { type: 'input_image' as const, image_url: 'data:image/png;base64,AAA' },
        ],
      },
    ],
  };

  it('不支持图片 → 抛 UnsupportedInputError，带用户能看懂的话', () => {
    let thrown: unknown;
    try {
      toChatRequest(imageRequest, 'glm-5.3-flash', LIGHT);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(UnsupportedInputError);
    expect((thrown as UnsupportedInputError).reason).toBe('IMAGE_INPUT_UNSUPPORTED');
    expect((thrown as UnsupportedInputError).userMessage).toContain('不支持图片输入');
    // 错误 message 里不带图片数据（Q14）
    expect((thrown as UnsupportedInputError).message).not.toContain('base64');
  });

  it('支持图片 → 转成 Chat 的 image_url 结构', () => {
    const { request } = toChatRequest(imageRequest, 'kimi-vl', FULL);
    const content = request.messages[0]?.content;
    expect(Array.isArray(content)).toBe(true);
    expect((content as unknown as { type: string }[]).map((p) => p.type)).toEqual([
      'text',
      'image_url',
    ]);
  });
});

// ─────────────────────── Responses → Chat 的三个坑 ───────────────────────

describe('Responses → Chat：instructions / 工具结果 / 未知条目', () => {
  it('查看图片的工具结果按视觉输入传递，Base64 不进入文字上下文', () => {
    const image = 'data:image/png;base64,' + 'A'.repeat(2_000_000);
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'function_call', name: 'view_image', arguments: '{}', call_id: 'view_1' },
          {
            type: 'function_call_output',
            call_id: 'view_1',
            output: [
              { type: 'input_text', text: '生成的天空图片' },
              { type: 'input_image', image_url: image },
            ],
          },
        ],
      },
      'upstream',
      FULL,
    );
    expect(request.messages[1]).toEqual({
      role: 'tool',
      tool_call_id: 'view_1',
      content: '生成的天空图片',
    });
    expect(request.messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: '工具 view_1 返回的图片：' },
        { type: 'image_url', image_url: { url: image } },
      ],
    });
    expect(
      request.messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join(''),
    ).not.toContain(image);
  });

  it('不支持图片的模型拒绝工具图片结果，错误不含图片正文', () => {
    expect(() =>
      toChatRequest(
        {
          model: 'm',
          input: [
            {
              type: 'function_call_output',
              call_id: 'v',
              output: [{ type: 'input_image', image_url: 'data:image/png;base64,SECRET' }],
            },
          ],
        },
        'upstream',
        LIGHT,
      ),
    ).toThrow(UnsupportedInputError);
  });

  it('并行工具的全部结果先配对，再发送图片，后续思维链仍属于后续 assistant', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'function_call', name: 'view_image', arguments: '{}', call_id: 'v' },
          { type: 'function_call', name: 'shell', arguments: '{}', call_id: 's' },
          {
            type: 'function_call_output',
            call_id: 'v',
            output: [{ type: 'input_image', image_url: 'data:image/png;base64,AAA' }],
          },
          { type: 'function_call_output', call_id: 's', output: 'file.png' },
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '确认天空颜色' }] },
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: '图片已生成' }],
          },
        ],
      },
      'upstream',
      FULL,
    );
    expect(request.messages.map((m) => m.role)).toEqual([
      'assistant',
      'tool',
      'tool',
      'user',
      'assistant',
    ]);
    expect(request.messages[1]).toEqual({ role: 'tool', tool_call_id: 'v', content: '' });
    expect(request.messages[2]).toEqual({ role: 'tool', tool_call_id: 's', content: 'file.png' });
    expect(request.messages[4]?.reasoning_content).toBe('确认天空颜色');
  });

  it('结构化工具文本保留换行，普通 JSON 对象与字符串保留既有语义', () => {
    const outputs = [
      [
        { type: 'input_text', text: '第一行' },
        { type: 'input_text', text: '第二行' },
      ],
      { artifactId: 'img_1' },
      '[{"type":"input_image","image_url":"literal"}]',
      [null, 1, { artifactId: 'img_2' }],
    ];
    const { request } = toChatRequest(
      {
        model: 'm',
        input: outputs.map((output, i) => ({
          type: 'function_call_output',
          call_id: String(i),
          output,
        })),
      },
      'upstream',
      FULL,
    );
    expect(request.messages.map((m) => m.content)).toEqual([
      '第一行\n第二行',
      '{"artifactId":"img_1"}',
      outputs[2],
      '[null,1,{"artifactId":"img_2"}]',
    ]);
  });

  it('instructions 变成 system 且排在最前（丢了它 Ask 模式就失效，D8）', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        instructions: '只回答与解释，不要修改任何文件。',
        input: [
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: '这个项目怎么组织的' }],
          },
        ],
      },
      'upstream',
      FULL,
    );
    expect(request.messages[0]).toEqual({
      role: 'system',
      content: '只回答与解释，不要修改任何文件。',
    });
  });

  it('function_call + function_call_output → assistant(tool_calls) + tool(tool_call_id)', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '列目录' }] },
          { type: 'function_call', name: 'shell', arguments: '{"cmd":"ls"}', call_id: 'call_1' },
          { type: 'function_call_output', call_id: 'call_1', output: 'a.txt\nb.txt' },
        ],
      },
      'upstream',
      FULL,
    );

    expect(request.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(request.messages[1]?.tool_calls?.[0]?.id).toBe('call_1');
    // tool_call_id 必须对得上 —— 对不上模型会重复调用同一个工具（表现为 agent 卡在循环里）
    expect(request.messages[2]?.tool_call_id).toBe('call_1');
  });

  it('连续多个 function_call 合并到同一条 assistant 消息（Chat 的要求）', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'function_call', name: 'a', arguments: '{}', call_id: 'c1' },
          { type: 'function_call', name: 'b', arguments: '{}', call_id: 'c2' },
          { type: 'function_call_output', call_id: 'c1', output: 'x' },
        ],
      },
      'upstream',
      FULL,
    );
    expect(request.messages[0]?.tool_calls).toHaveLength(2);
    expect(request.messages[1]?.role).toBe('tool');
  });

  it('thinking 模式：历史 reasoning 挂回下一轮 assistant 的 reasoning_content（丢了 DeepSeek 会 400）', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '你能做什么' }] },
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '内部思考' }] },
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: '我能写代码' }],
          },
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: '写 hello world' }],
          },
        ],
      },
      'upstream',
      FULL,
    );

    expect(request.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(request.messages[1]).toEqual({
      role: 'assistant',
      content: '我能写代码',
      reasoning_content: '内部思考',
    });
    // 不得塞进 content：否则模型会把思维链当成自己说过的话
    expect(request.messages[1]?.content).toBe('我能写代码');
  });

  it('thinking + 工具调用：reasoning_content 挂在带 tool_calls 的那条 assistant 上', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '列目录' }] },
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '先 ls 再看' }] },
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: '我先看工作区' }],
          },
          { type: 'function_call', name: 'shell', arguments: '{"cmd":"ls"}', call_id: 'call_1' },
          { type: 'function_call_output', call_id: 'call_1', output: 'a.txt' },
        ],
      },
      'upstream',
      FULL,
    );

    expect(request.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(request.messages[1]).toEqual({
      role: 'assistant',
      content: '我先看工作区',
      reasoning_content: '先 ls 再看',
      tool_calls: [
        { id: 'call_1', type: 'function', function: { name: 'shell', arguments: '{"cmd":"ls"}' } },
      ],
    });
  });

  it('只有思维链没有正文时，仍要发出带 reasoning_content 的 assistant（下一轮 user 不能直接接在后面）', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '内部思考' }] },
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '继续' }] },
        ],
      },
      'upstream',
      FULL,
    );
    expect(request.messages).toEqual([
      { role: 'assistant', content: null, reasoning_content: '内部思考' },
      { role: 'user', content: '继续' },
    ]);
  });

  it('reasoning 出现在 assistant 之后，也要挂回那条 assistant（内核历史顺序不保证）', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: '我能写代码' }],
          },
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '内部思考' }] },
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '继续' }] },
        ],
      },
      'upstream',
      FULL,
    );
    expect(request.messages[0]).toEqual({
      role: 'assistant',
      content: '我能写代码',
      reasoning_content: '内部思考',
    });
  });

  it('清理旧回合推理后不发送空 assistant，保留无正文的工具调用和对应结果', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '开始' }] },
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '旧回合推理' }] },
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '继续' }] },
          { type: 'message', role: 'assistant', content: [] },
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '  ' }] },
          { type: 'function_call', name: 'calc', arguments: '{}', call_id: 'c1' },
          { type: 'function_call_output', call_id: 'c1', output: '391' },
          { type: 'message', role: 'assistant', content: [] },
        ],
      },
      'deepseek-flash',
      FULL,
      { provider: 'deepseek', dropPriorTurnReasoning: true },
    );
    expect(request.messages).toEqual([
      { role: 'user', content: '开始' },
      { role: 'user', content: '继续' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'calc', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', content: '391' },
    ]);
  });

  it('DeepSeek 只有命名空间工具也保留纯推理历史，空白消息不重复推理', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        tools: [{ type: 'namespace', name: 'math', tools: [{ type: 'function', name: 'calc' }] }],
        input: [
          {
            type: 'reasoning',
            summary: [
              { type: 'summary_text', text: '第一段' },
              { type: 'summary_text', text: ' 第二段' },
            ],
          },
          { type: 'message', role: 'assistant', content: [] },
          { type: 'message', role: 'assistant', content: [] },
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '继续' }] },
        ],
      },
      'deepseek-flash',
      FULL,
      { provider: 'deepseek', dropPriorTurnReasoning: true },
    );
    expect(request.messages).toEqual([
      { role: 'assistant', content: null, reasoning_content: '第一段 第二段' },
      { role: 'user', content: '继续' },
    ]);
  });

  describe('按厂商省略之前回合的思维链（dropPriorTurnReasoning）', () => {
    /** 两个用户回合：第一回合调过工具并收尾，第二回合正在调工具，中间还插了一张工具返回的图 */
    const twoTurns = {
      model: 'm',
      input: [
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: '算 17×23' }] },
        { type: 'reasoning', summary: [{ type: 'summary_text', text: '上一回合：要调计算器' }] },
        { type: 'function_call', name: 'calc', arguments: '{}', call_id: 'c1' },
        { type: 'function_call_output', call_id: 'c1', output: '391' },
        { type: 'reasoning', summary: [{ type: 'summary_text', text: '上一回合：收尾' }] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '391' }] },
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: '画个图' }] },
        { type: 'reasoning', summary: [{ type: 'summary_text', text: '本回合：先出图' }] },
        { type: 'function_call', name: 'plot', arguments: '{}', call_id: 'c2' },
        {
          type: 'function_call_output',
          call_id: 'c2',
          output: [{ type: 'input_image', image_url: 'data:image/png;base64,AAAA' }],
        },
        { type: 'reasoning', summary: [{ type: 'summary_text', text: '本回合：再看图' }] },
        { type: 'function_call', name: 'view', arguments: '{}', call_id: 'c3' },
      ],
    } as const;

    it('之前回合的 assistant 不带思维链；当前回合的照旧挂回（同一回合内厂商要它，坑 4）', () => {
      const { request } = toChatRequest(twoTurns as never, 'upstream', FULL, {
        dropPriorTurnReasoning: true,
      });
      const text = JSON.stringify(request.messages);
      expect(text).not.toContain('上一回合');
      expect(text).toContain('本回合：先出图');
      // 工具图片以 user 身份插在回合中间，但它不是新回合：它后面的思维链也要留着
      expect(text).toContain('本回合：再看图');
    });

    it('不开时一字不动 —— 没实测过的厂商（如 private 通用接口）照原样回传', () => {
      const { request } = toChatRequest(twoTurns as never, 'upstream', FULL);
      expect(JSON.stringify(request.messages)).toContain('上一回合：要调计算器');
    });

    it('仅 Kimi 和 GLM 无条件开启跨回合精简', () => {
      expect([...DROPS_PRIOR_TURN_REASONING].sort()).toEqual(['moonshot', 'zhipu']);
      expect(DROPS_PRIOR_TURN_REASONING.has('private')).toBe(false);
    });
  });

  it('非推理模型：历史 reasoning 仍丢掉，且不进 content', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'reasoning', summary: [{ type: 'summary_text', text: '内部思考' }] },
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: '我能写代码' }],
          },
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '继续' }] },
        ],
      },
      'upstream',
      LIGHT,
    );
    expect(request.messages.map((m) => m.role)).toEqual(['assistant', 'user']);
    expect(request.messages[0]?.content).toBe('我能写代码');
    expect(request.messages[0]?.reasoning_content).toBeUndefined();
    expect(JSON.stringify(request)).not.toContain('内部思考');
  });

  it('未知条目类型被跳过而不是抛错（R2：上游会不断新增条目类型）', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'some_future_item', id: 'x', payload: {} },
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '继续' }] },
        ],
      },
      'upstream',
      FULL,
    );
    expect(request.messages).toHaveLength(1);
  });

  it('Windows 后台整理只提示实际工具边界，不改普通消息或提升角色', () => {
    const prompt =
      '## Memory Writing Agent: Phase 2 (Consolidation)\r\nFolder structure (under C:\\test\\memories/):';
    const translate = (text: string, names: string[]) =>
      toChatRequest(
        {
          model: 'm',
          input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }],
          tools: names.map((name) => ({ type: 'function' as const, name })),
        },
        'upstream',
        FULL,
      ).request.messages;
    expect(translate(prompt, ['exec_command'])).toEqual([
      { role: 'user', content: expect.stringContaining('PowerShell') },
    ]);
    expect(translate(prompt, ['exec_command', 'apply_patch'])).toEqual([
      { role: 'user', content: prompt },
    ]);
    const quoted = `解释这份模板：${prompt}`;
    expect(translate(quoted, ['exec_command'])).toEqual([{ role: 'user', content: quoted }]);
  });

  it('不支持并行时**显式传 false**，而不是不传', () => {
    const { request, degradations } = toChatRequest(
      {
        model: 'm',
        input: [],
        parallel_tool_calls: true,
        tools: [{ type: 'function', name: 'x' }],
      },
      'upstream',
      LIGHT,
    );
    expect(request.parallel_tool_calls).toBe(false);
    expect(degradations).toContain('PARALLEL_TOOLS_SERIALIZED');
  });

  it('要求流式用量（stream_options.include_usage）—— 否则流式响应里没有 usage', () => {
    const { request } = toChatRequest({ model: 'm', input: [] }, 'upstream', FULL);
    expect(request.stream).toBe(true);
    expect(request.stream_options).toEqual({ include_usage: true });
  });
});

// ─────────────────────── 能力声明的诚实性 ───────────────────────

/*
 * 下面这组的形状不是想出来的，是 2026-09-05 用 `scripts/verify-provider.mjs`
 * 对着 api.deepseek.com 实测抄回来的（只抄形状，不抄正文 —— Q14）。
 *
 * 它们的价值在于：这些地方**与 OpenAI 的形状不一样**，而不一样的地方正是
 * "照着 OpenAI 文档写的翻译层"会静默出错的地方。
 */
describe('真实上游形状（DeepSeek，2026-09-05 实测）', () => {
  it('**usage 帧同时带 choices 与 finish_reason** —— OpenAI 那里 choices 是空数组', () => {
    // 实测：65 帧的流里，最后一帧既有 usage，也有 delta.content 与 finish_reason。
    // 先取 usage 再遍历 choices（而不是"看到 usage 就 continue"）才不会丢最后一段文本
    const { events } = run([
      { choices: [{ index: 0, delta: { content: '你' } }] },
      {
        choices: [{ index: 0, delta: { content: '好' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 9, completion_tokens: 2, total_tokens: 11 },
      },
    ]);
    const text = events
      .filter((e) => e.type === EVENT.outputTextDelta)
      .map((e) => (e as { delta: string }).delta)
      .join('');
    expect(text, '最后一帧的文本不能因为它带了 usage 就被跳过').toBe('你好');

    const completed = events.at(-1) as { response?: { usage?: { input_tokens: number } } };
    expect(completed.response?.usage?.input_tokens).toBe(9);
  });

  /*
   * 2026-09-26 复测订正了这条断言的**名字**（三条路并非一家一条）：
   * DeepSeek 与 Kimi 命中时**同时**给顶层与嵌套两种写法。断言本身没变 ——
   * 它守的是"三条路都认"，而那在两种形状并存之后仍然是对的。
   */
  it('**cache 有三种写法，三条路都得认**，少认一种的表现是"这家永远 0 命中"', () => {
    const cases = [
      {
        name: 'DeepSeek',
        usage: {
          prompt_tokens: 100,
          completion_tokens: 5,
          total_tokens: 105,
          prompt_cache_hit_tokens: 64,
        },
      },
      {
        name: 'GLM',
        usage: {
          prompt_tokens: 100,
          completion_tokens: 5,
          total_tokens: 105,
          prompt_tokens_details: { cached_tokens: 64 },
        },
      },
      {
        name: 'Kimi',
        usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105, cached_tokens: 64 },
      },
    ];
    for (const { name, usage } of cases) {
      const { events } = run([
        { choices: [{ index: 0, delta: { content: 'x' }, finish_reason: 'stop' }], usage },
      ]);
      const completed = events.at(-1) as {
        response?: { usage?: { input_tokens_details?: { cached_tokens: number } } };
      };
      // 0 是"不支持 cache"的合法取值，所以漏读一种写法不会有人发现
      expect(completed.response?.usage?.input_tokens_details?.cached_tokens, name).toBe(64);
    }
  });

  it('**`cache_write_tokens` 不是命中**：写入缓存不等于命中缓存（2026-09-26 实测 Kimi 未命中时给的就是它）', () => {
    const { events } = run([
      {
        choices: [{ index: 0, delta: { content: 'x' }, finish_reason: 'stop' }],
        // Kimi 首次调用的真实形状：只有 cache_write_tokens，没有 cached_tokens
        usage: {
          prompt_tokens: 1_024,
          completion_tokens: 5,
          total_tokens: 1_029,
          prompt_tokens_details: { cache_write_tokens: 1_024 },
        },
      },
    ]);
    const completed = events.at(-1) as {
      response?: { usage?: { input_tokens_details?: { cached_tokens: number } } };
    };
    // 读成命中的话，用户在**第一次**调用就会看到满额命中，而那是最贵的那一次
    expect(completed.response?.usage?.input_tokens_details?.cached_tokens).toBe(0);
  });

  it('cache 口径走 prompt_cache_hit_tokens / prompt_cache_miss_tokens（不是 OpenAI 的 details）', () => {
    const { events } = run([
      {
        choices: [{ index: 0, delta: { content: 'x' }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 5,
          total_tokens: 105,
          prompt_cache_hit_tokens: 64,
          prompt_cache_miss_tokens: 36,
        },
      },
    ]);
    const completed = events.at(-1) as {
      response?: { usage?: { input_tokens_details?: { cached_tokens: number } } };
    };
    expect(completed.response?.usage?.input_tokens_details?.cached_tokens).toBe(64);
  });

  it('工具调用：**首帧带 id 与 name，后续帧只带 arguments 片段**（实测如此）', () => {
    const { events } = run([
      {
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'get_weather', arguments: '' },
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          { index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"city":' } }] } },
        ],
      },
      {
        choices: [
          { index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"北京"}' } }] } },
        ],
      },
      { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
    ]);
    const done = events.find(
      (e) => (e as { item?: { type?: string } }).item?.type === 'function_call',
    ) as { item: { name: string; arguments: string } } | undefined;
    expect(done?.item.name).toBe('get_weather');
    expect(done?.item.arguments).toBe('{"city":"北京"}');
  });

  it('并行工具调用按 index 分开累积（实测 index 0/1 两个函数）', () => {
    const { events } = run([
      {
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                { index: 0, id: 'c1', function: { name: 'get_weather', arguments: '{}' } },
                { index: 1, id: 'c2', function: { name: 'get_time', arguments: '{}' } },
              ],
            },
          },
        ],
      },
      { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
    ]);
    const names = events
      .map((e) => (e as { item?: { type?: string; name?: string } }).item)
      .filter((item) => item?.type === 'function_call')
      .map((item) => item?.name);
    expect(names).toEqual(['get_weather', 'get_time']);
  });
});

describe('能力声明（当前内置型号）', () => {
  it('已下架的 DeepSeek 型号不再出现在运行时目录', () => {
    expect(P0_MODELS.map((model) => model.id)).not.toContain('evowork/deepseek-v4-flash');
    /*
     * 断言落在**型号**上，不落在厂商上。
     *
     * 2026-09-27 之前这里写的是「厂商只有 moonshot / zhipu」—— 那句话当时碰巧成立
     * （DeepSeek 整家都不在目录里），但它表达的不是这条测试的意图。
     * `deepseek-flash` 进目录之后它立刻红了，而红的原因与"已下架的型号回来了"无关。
     * 厂商齐不齐是另一条测试的事（`known-models.test.ts` 的 Q16 三家）。
     */
    expect(P0_MODELS.filter((m) => m.provider === 'deepseek').map((m) => m.id)).toEqual([
      'evowork/deepseek-flash',
    ]);
  });

  /**
   * 2026-09-05 拿到 DeepSeek key 后，这条从"全部必须是 false"改成了
   * "**验过的要说清验了什么，没验的一项都不许标 true**"。
   *
   * 前一版的写法有个隐患：它把"还没拿到 key"这个临时状态钉成了不变量。
   * key 到了之后，唯一能让测试变绿的改法是把断言删掉 —— 而删掉之后就没人守这件事了。
   */
  it('没验过的模型 verified 必须是 false，且 unverified 列全六项', () => {
    for (const model of P0_MODELS.filter((m) => !m.verified)) {
      expect(model.verifiedAt, `${model.id} 没验过就不该有 verifiedAt`).toBeUndefined();
      expect(
        model.unverified.length,
        `${model.id} 一项都没验就该整组列出来`,
      ).toBeGreaterThanOrEqual(7);
      expect(model.notes.length).toBeGreaterThan(0);
    }
  });

  it('当前内置型号全部实测过', () => {
    const providers = new Set(P0_MODELS.filter((m) => m.verified).map((m) => m.provider));
    // Q16 的三家 P0，每家在目录里的那一条都实测过
    expect([...providers].sort()).toEqual(['deepseek', 'moonshot', 'zhipu']);
  });

  it('验过的模型必须给日期，并如实列出仍未实测的能力键', () => {
    const verified = P0_MODELS.filter((m) => m.verified);
    expect(verified.length, 'DeepSeek Flash + Kimi + GLM').toBe(3);
    for (const model of verified) {
      expect(model.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // 上下文长度探针不测：没另外实测过的必须还在未验证列表里，实测过的 notes 要写出上限
      if (!model.unverified.includes('maxContextTokens')) {
        expect(model.notes, `${model.id}`).toContain('上下文上限实测为');
      }
      expect(model.notes).toContain('实测');
    }
  });

  /*
   * 2026-09-06 下架 `deepseek-chat` / `deepseek-reasoner` 之后，这条断言换了守法。
   *
   * 原断言（reasoner 的 parallelToolCalls 是 true）守的是"探针订正过一次能力表"这件事。
   * 型号没了，那条断言只能删 —— 但**不能连着"能力位必须来自实测"一起删掉**：
   * 那才是它真正在守的东西。所以改成对整张表断言：
   * 每一条 verified 的 notes 里都得有实测证据（帧数 / 具体行为 / 订正）。
   */
  it('每条 verified 的 notes 都得带实测证据，而不只是一句"支持"', () => {
    for (const model of P0_MODELS.filter((m) => m.verified)) {
      expect(model.notes, `${model.id} 的 notes 要写清实测看到了什么`).toMatch(
        /帧|实测|返回|答"|订正/,
      );
    }
  });

  it('所有已下架的 DeepSeek 型号都不再出现在目录里', () => {
    const ids = P0_MODELS.map((m) => m.id);
    expect(ids).not.toContain('evowork/deepseek-chat');
    expect(ids).not.toContain('evowork/deepseek-reasoner');
    expect(ids).not.toContain('evowork/deepseek-v4-flash');
  });

  it('GLM-5.3-flash 标为 light 档，且 notes 里写清它为什么在 P0 名单里（R4）', () => {
    const glm = P0_MODELS.find((m) => m.id === 'evowork/glm-flash');
    expect(glm?.tier).toBe('light');
    expect(glm?.notes).toContain('下限');
    // 协议语义验过了**不等于**产物质量验过了 —— U1 还开着
    expect(glm?.notes).toContain('产物质量本身仍未评估');
  });

  it('当前内置型号都是推理模型（以实测为准）', () => {
    for (const id of ['evowork/kimi-k3', 'evowork/glm-flash']) {
      const model = P0_MODELS.find((m) => m.id === id);
      expect(model?.capabilities.reasoning, `${id} 实测吐 reasoning_content`).toBe(true);
    }
  });

  it('当前内置型号都支持图片输入', () => {
    expect(P0_MODELS.find((m) => m.id === 'evowork/kimi-k3')?.capabilities.imageInput).toBe(true);
    expect(P0_MODELS.find((m) => m.id === 'evowork/glm-flash')?.capabilities.imageInput).toBe(true);
  });
});

/*
 * 命名空间工具（`{ type: "namespace", name, tools }`）。多代理的六个协作动作就挂在 `collaboration` 下，
 * 而 Chat Completions 只有一层函数名。2026-10-05 之前这里把整个命名空间当成**一个没有参数的工具**
 * 发给上游 —— 经网关的模型一个子代理都派不出来，也不报错（多代理 UI 测试抓到的）。
 */
describe('命名空间工具：去程摊平、回程还原', () => {
  const COLLABORATION = {
    type: 'namespace',
    name: 'collaboration',
    description: 'Tools in the collaboration namespace.',
    tools: [
      {
        type: 'function',
        name: 'spawn_agent',
        description: 'Spawns an agent',
        parameters: { type: 'object', properties: { task_name: { type: 'string' } } },
      },
      { type: 'function', name: 'wait_agent', parameters: { type: 'object', properties: {} } },
    ],
  };

  it('命名空间里的每个工具都成为一个扁平函数，参数原样带过去；命名空间本身不是工具', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: '派一个子代理' }],
          },
        ],
        tools: [{ type: 'function', name: 'shell', parameters: { type: 'object' } }, COLLABORATION],
      },
      'upstream',
      FULL,
    );

    const names = request.tools?.map((tool) => tool.function.name);
    expect(names).toEqual(['shell', 'collaboration__spawn_agent', 'collaboration__wait_agent']);
    expect(names, '只发一个叫 collaboration 的工具，模型就看不到 spawn_agent').not.toContain(
      'collaboration',
    );
    expect(request.tools?.[1]?.function.parameters).toEqual(COLLABORATION.tools[0]?.parameters);
  });

  it('模型调用摊平后的名字 → 还原成内核认得的 { name, namespace }；扁平工具原样', () => {
    const t = createTranslator({
      responseId: 'resp_1',
      capabilities: FULL,
      toolNames: namespacedToolNames([COLLABORATION]),
    });
    const events = [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_a',
                  function: { name: 'collaboration__spawn_agent', arguments: '{"task_name":"a"}' },
                },
                // MCP 工具的扁平名里本来就有 `__`：不在表里就不能拆
                {
                  index: 1,
                  id: 'call_b',
                  function: { name: 'mcp__browser__open', arguments: '{}' },
                },
              ],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ].flatMap((chunk) => t.push(chunk as ChatChunk));
    const calls = [...events, ...t.finish()]
      .filter((e) => e.type === EVENT.outputItemDone)
      .map((e) => (e as { item: Record<string, unknown> }).item)
      .filter((item) => item.type === 'function_call');

    // 内核对没带命名空间的 spawn_agent 回「unsupported call: spawn_agent」
    expect(calls[0]).toMatchObject({ name: 'spawn_agent', namespace: 'collaboration' });
    expect(calls[1]).toMatchObject({ name: 'mcp__browser__open' });
    expect(calls[1]).not.toHaveProperty('namespace');
  });

  it('历史里带命名空间的调用用同一个 Chat 名 —— 否则模型看到的是一个没声明过的工具', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          {
            type: 'function_call',
            name: 'spawn_agent',
            namespace: 'collaboration',
            arguments: '{}',
            call_id: 'call_1',
          },
          { type: 'function_call_output', call_id: 'call_1', output: '{"task_name":"/root/a"}' },
        ],
        tools: [COLLABORATION],
      },
      'upstream',
      FULL,
    );

    expect(request.messages[0]?.tool_calls?.[0]?.function.name).toBe('collaboration__spawn_agent');
  });

  it('拼出来超过 64 个字符就截断加尾巴：仍合法，且两个不同的工具不会撞成一个名字', () => {
    const long = 'x'.repeat(40);
    const a = chatToolName(`${long}_alpha`, `ns_${long}`);
    const b = chatToolName(`${long}_beta`, `ns_${long}`);
    expect(a).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(b).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(a).not.toBe(b);
    expect(
      namespacedToolNames([
        {
          type: 'namespace',
          name: `ns_${long}`,
          tools: [{ type: 'function', name: `${long}_alpha` }],
        },
      ]).get(a),
    ).toEqual({
      name: `${long}_alpha`,
      namespace: `ns_${long}`,
    });
  });
});

describe('代理之间的消息（agent_message）', () => {
  it('派给子代理的任务原样进上游：头部 + encrypted_content 里的正文，作为一条 user 消息', () => {
    /*
     * 形状抄自 2026-10-05 一次真实运行的 rollout（只换了正文）。跳过这一条，子代理只看得到
     * 继承来的用户原话、看不到分给自己的活，MiMo 的子代理原话是「I don't see a NEW_TASK payload」。
     */
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: '原始需求' }] },
          {
            type: 'agent_message',
            author: '/root',
            recipient: '/root/agent_b',
            content: [
              {
                type: 'input_text',
                text: 'Message Type: NEW_TASK\nTask name: /root/agent_b\nSender: /root\nPayload:\n',
              },
              { type: 'encrypted_content', encrypted_content: '读取 inputs/south.txt 并回报编号' },
            ],
          },
        ],
      },
      'upstream',
      FULL,
    );

    const last = request.messages.at(-1);
    expect(last?.role).toBe('user');
    expect(last?.content).toContain('Message Type: NEW_TASK');
    expect(last?.content, '正文在 encrypted_content 里，丢了它子代理就没有任务').toContain(
      '读取 inputs/south.txt 并回报编号',
    );
  });

  it('夹在工具调用之后也不打乱 tool_call_id 的配对', () => {
    const { request } = toChatRequest(
      {
        model: 'm',
        input: [
          { type: 'function_call', name: 'wait_agent', arguments: '{}', call_id: 'call_1' },
          { type: 'function_call_output', call_id: 'call_1', output: '{"timed_out":false}' },
          {
            type: 'agent_message',
            content: [{ type: 'encrypted_content', encrypted_content: '数量是 42' }],
          },
        ],
      },
      'upstream',
      FULL,
    );
    expect(request.messages.map((m) => m.role)).toEqual(['assistant', 'tool', 'user']);
    expect(request.messages[1]?.tool_call_id).toBe('call_1');
  });
});

describe('产品 developer 指令保持高于用户正文的角色', () => {
  it('兼容 Chat 提供方时将 developer 映射到 system，普通用户原文仍保持 user', () => {
    const { request: result } = toChatRequest(
      {
        model: 'test-model',
        instructions: '产品身份底稿',
        input: [
          {
            type: 'message',
            role: 'developer',
            content: [{ type: 'input_text', text: '本机界面元数据登记规则' }],
          },
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: '请只交付计划正文' }],
          },
        ],
      },
      'test-model',
      FULL,
    );
    expect(
      result.messages.map((message) => ({ role: message.role, content: message.content })),
    ).toEqual([
      { role: 'system', content: '产品身份底稿' },
      { role: 'system', content: '本机界面元数据登记规则' },
      { role: 'user', content: '请只交付计划正文' },
    ]);
  });
});
