/**
 * 云端托管模型的 OpenAI Responses API ↔ Chat Completions API 协议适配层。
 *
 * DeepSeek / Moonshot (Kimi) / 智谱 (GLM) 与多数私有 OpenAI 兼容端点仅提供
 * `/chat/completions`，不原生支持 `/v1/responses`。本模块零外部依赖，在云端
 * `identity` 转发托管请求时将 Responses 请求转为 Chat Completions 并实时流式转回
 * Responses SSE 事件，同时与敏感信息 `StreamRestorer` 协作完成实时还原。
 */
import type { ServerResponse } from 'node:http';

import { mapResponsesHttpError, chatToolName, type KernelToolName } from '@evowork/account';
import type { StreamRestorer } from '@evowork/sensitive';

const CHAT_ONLY_HOSTS = new Set(['api.deepseek.com', 'api.moonshot.cn', 'open.bigmodel.cn']);

export interface ChatRelayUsage {
  readonly cached?: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
}

/** 构造 Responses API 目标地址：已有 `/v1` 或 `/v4` 等版本后缀时直接拼 `/responses`。 */
export function responsesTargetUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (/\/responses$/.test(clean)) return clean;
  if (/\/v\d+$/.test(clean)) return `${clean}/responses`;
  return `${clean}/v1/responses`;
}

/** 构造 Chat Completions 目标地址：适配 DeepSeek / Moonshot / 智谱 / 私有 OpenAI 兼容端点。 */
export function chatCompletionsTargetUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(clean)) return clean;
  if (/\/v\d+$/.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

/** 判断上游是否应直接走 Chat Completions（已知仅支持 Chat 的国内厂商或显式 chat 路径）。 */
export function prefersChatCompletions(baseUrl: string, adapter?: string): boolean {
  if (adapter === 'responses') return false;
  if (/\/chat\/completions\/?$/.test(baseUrl)) return true;
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return CHAT_ONLY_HOSTS.has(host);
  } catch {
    return false;
  }
}

interface ChatToolCall {
  readonly id: string;
  readonly type: 'function';
  readonly function: { readonly name: string; readonly arguments: string };
}

type ChatMessage =
  | {
      readonly role: 'system' | 'user';
      readonly content: string | readonly Record<string, unknown>[];
    }
  | {
      readonly role: 'assistant';
      readonly content: string | null;
      readonly tool_calls?: readonly ChatToolCall[];
      readonly reasoning_content?: string;
    }
  | {
      readonly role: 'tool';
      readonly tool_call_id: string;
      readonly content: string;
    };

function convertContent(raw: unknown): string | Record<string, unknown>[] {
  if (typeof raw === 'string') return raw;
  if (!Array.isArray(raw)) return '';
  const parts: Record<string, unknown>[] = [];
  let hasNonText = false;
  const texts: string[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const part = item as Record<string, unknown>;
    const type = typeof part.type === 'string' ? part.type : '';
    if (type === 'input_text' || type === 'output_text' || type === 'text') {
      const text = typeof part.text === 'string' ? part.text : '';
      texts.push(text);
      parts.push({ type: 'text', text });
    } else if (type === 'input_image') {
      const url = typeof part.image_url === 'string' ? part.image_url : '';
      if (url) {
        hasNonText = true;
        parts.push({ type: 'image_url', image_url: { url } });
      }
    }
  }
  return hasNonText ? parts : texts.join('');
}

/** 将 OpenAI Responses API 请求体转换为 Chat Completions 请求体。 */
export function responsesToChatRequest(
  raw: Record<string, unknown>,
  upstreamModel: string,
  deepSeek = false,
  names = new Map<string, KernelToolName>(),
): Record<string, unknown> {
  const messages: ChatMessage[] = [];
  if (typeof raw.instructions === 'string' && raw.instructions.trim() !== '') {
    messages.push({ role: 'system', content: raw.instructions });
  }

  const tools: Record<string, unknown>[] = [];
  if (Array.isArray(raw.tools)) {
    for (const t of raw.tools) {
      if (!t || typeof t !== 'object' || Array.isArray(t)) continue;
      const outer = t as Record<string, unknown>;
      const namespace =
        outer.type === 'namespace' && typeof outer.name === 'string' ? outer.name : undefined;
      const group = namespace && Array.isArray(outer.tools) ? outer.tools : [outer];
      for (const rec of group) {
        if (!rec || rec.type !== 'function' || typeof rec.name !== 'string') continue;
        const name = chatToolName(rec.name, namespace);
        if (namespace) names.set(name, { name: rec.name, namespace });
        tools.push({
          type: 'function',
          function: {
            name,
            ...(typeof rec.description === 'string' ? { description: rec.description } : {}),
            ...(rec.parameters !== undefined ? { parameters: rec.parameters } : {}),
          },
        });
      }
    }
  }
  const input = raw.input;
  if (typeof input === 'string') {
    messages.push({ role: 'user', content: input });
  } else if (Array.isArray(input)) {
    // DeepSeek 带工具时，按 Chat 原消息把推理、正文和并行调用一起回传。
    const replayReasoning = deepSeek && tools.length > 0;
    let reasoning = '';
    let text: string | null = null;
    let pendingToolCalls: ChatToolCall[] = [];
    const flushAssistant = () => {
      if (!text && !reasoning && !pendingToolCalls.length) return;
      messages.push({
        role: 'assistant',
        content: text,
        ...(reasoning ? { reasoning_content: reasoning } : {}),
        ...(pendingToolCalls.length ? { tool_calls: pendingToolCalls } : {}),
      });
      text = null;
      reasoning = '';
      pendingToolCalls = [];
    };

    for (const entry of input) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const item = entry as Record<string, unknown>;
      const type = typeof item.type === 'string' ? item.type : 'message';

      if (type === 'reasoning') {
        if (replayReasoning) {
          const readText = (parts: unknown) =>
            Array.isArray(parts)
              ? parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('')
              : '';
          reasoning += readText(item.content) || readText(item.summary);
        }
        continue;
      }

      if (type === 'function_call') {
        const callId = typeof item.call_id === 'string' ? item.call_id : `call_${Date.now()}`;
        const name = typeof item.name === 'string' ? item.name : '';
        const args = typeof item.arguments === 'string' ? item.arguments : '{}';
        if (name) {
          pendingToolCalls.push({
            id: callId,
            type: 'function',
            function: {
              name: chatToolName(
                name,
                typeof item.namespace === 'string' ? item.namespace : undefined,
              ),
              arguments: args,
            },
          });
        }
        continue;
      }

      if (type === 'function_call_output') {
        flushAssistant();
        const callId = typeof item.call_id === 'string' ? item.call_id : '';
        const output =
          typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? '');
        if (callId) {
          messages.push({ role: 'tool', tool_call_id: callId, content: output });
        }
        continue;
      }

      if (type === 'message' || typeof item.role === 'string') {
        const role = item.role === 'developer' ? 'system' : item.role;
        const content = convertContent(item.content);
        if (role === 'system' || role === 'user') {
          flushAssistant();
          messages.push({ role, content });
        } else if (role === 'assistant') {
          const value = typeof content === 'string' ? content : JSON.stringify(content);
          if (!value.trim()) continue;
          if (text || pendingToolCalls.length) flushAssistant();
          text = value;
          if (!replayReasoning) flushAssistant();
        }
      }
    }
    flushAssistant();
  }

  const stream = raw.stream !== false;
  const chatReq: Record<string, unknown> = {
    model: upstreamModel,
    messages,
    ...(tools.length ? { tools } : {}),
    stream,
    ...(stream ? { stream_options: { include_usage: true } } : {}),
  };

  if (raw.tool_choice !== undefined) chatReq.tool_choice = raw.tool_choice;
  if (typeof raw.temperature === 'number') chatReq.temperature = raw.temperature;
  if (typeof raw.top_p === 'number') chatReq.top_p = raw.top_p;
  if (typeof raw.max_output_tokens === 'number') chatReq.max_tokens = raw.max_output_tokens;

  return chatReq;
}

interface ToolAccum {
  id: string;
  itemId: string;
  name: string;
  args: string;
  outputIndex: number;
  announced: boolean;
}

/**
 * 将上游 Chat Completions（SSE 或完整 JSON）实时转译为 Responses API SSE 流写出，
 * 并通过可选 `StreamRestorer` 完成敏感信息还原，返回准确 token 用量。
 */
export async function relayChatAsResponses(
  upstream: Response,
  res: ServerResponse,
  restorer?: StreamRestorer,
  deepSeek = false,
  names: ReadonlyMap<string, KernelToolName> = new Map(),
): Promise<ChatRelayUsage> {
  const responseId = `resp_${Date.now().toString(36)}`;
  const msgItemId = `msg_${Date.now().toString(36)}`;
  let nextOutputIndex = 0;
  let msgOutputIndex: number | undefined;
  let fullText = '';
  const reasoningId = `rs_${Date.now().toString(36)}`;
  let reasoningIndex: number | undefined;
  let reasoningText = '';
  let failed = false;
  const tools = new Map<number, ToolAccum>();
  let cached = 0;
  let tokensIn = 0;
  let tokensOut = 0;

  const emitEvent = (ev: Record<string, unknown>) => {
    const events = restorer ? restorer.processEvent(ev) : [ev];
    for (const out of events) {
      const evType = typeof out.type === 'string' ? out.type : undefined;
      const line = JSON.stringify(out);
      if (evType) res.write(`event: ${evType}\ndata: ${line}\n\n`);
      else res.write(`data: ${line}\n\n`);
    }
  };

  emitEvent({
    type: 'response.created',
    response: { id: responseId, status: 'in_progress' },
  });

  const ensureMessageItem = () => {
    if (msgOutputIndex !== undefined) return;
    msgOutputIndex = nextOutputIndex;
    nextOutputIndex += 1;
    emitEvent({
      type: 'response.output_item.added',
      output_index: msgOutputIndex,
      item: {
        id: msgItemId,
        type: 'message',
        role: 'assistant',
        status: 'in_progress',
        content: [],
      },
    });
  };

  const handleChunk = (chunk: Record<string, unknown>) => {
    if (failed) return;
    if ('error' in chunk && chunk.error) {
      failed = true;
      const mapped = mapResponsesHttpError(200, chunk);
      emitEvent({
        type: 'response.failed',
        response: {
          id: responseId,
          status: 'failed',
          error: {
            code: mapped.code,
            ...(mapped.type ? { type: mapped.type } : {}),
            message: mapped.message,
            ...(mapped.misalignment ? { misalignment: mapped.misalignment } : {}),
          },
        },
      });
      return;
    }
    const u = chunk.usage as
      | {
          prompt_tokens?: number;
          completion_tokens?: number;
          prompt_cache_hit_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
        }
      | undefined;
    if (u) {
      if (typeof u.prompt_tokens === 'number') tokensIn = u.prompt_tokens;
      const hit =
        (deepSeek ? u.prompt_cache_hit_tokens : undefined) ??
        u.prompt_tokens_details?.cached_tokens;
      if (typeof hit === 'number') cached = hit;
      if (typeof u.completion_tokens === 'number') tokensOut = u.completion_tokens;
    }
    const choices = Array.isArray(chunk.choices)
      ? (chunk.choices as Record<string, unknown>[])
      : [];
    const first = choices[0];
    if (!first) return;
    const delta = (first.delta ?? first.message) as Record<string, unknown> | undefined;
    if (!delta) return;

    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
      if (deepSeek) {
        if (reasoningIndex === undefined) {
          reasoningIndex = nextOutputIndex++;
          emitEvent({
            type: 'response.output_item.added',
            output_index: reasoningIndex,
            item: { type: 'reasoning', id: reasoningId, summary: [], encrypted_content: null },
          });
          emitEvent({
            type: 'response.reasoning_summary_part.added',
            item_id: reasoningId,
            summary_index: 0,
          });
        }
        reasoningText += delta.reasoning_content;
      }
      emitEvent({
        type: 'response.reasoning_summary_text.delta',
        ...(deepSeek ? { item_id: reasoningId, summary_index: 0 } : {}),
        delta: delta.reasoning_content,
      });
    }

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      ensureMessageItem();
      fullText += delta.content;
      emitEvent({
        type: 'response.output_text.delta',
        item_id: msgItemId,
        output_index: msgOutputIndex,
        content_index: 0,
        delta: delta.content,
      });
    }

    const toolCalls = Array.isArray(delta.tool_calls)
      ? (delta.tool_calls as Record<string, unknown>[])
      : [];
    for (let i = 0; i < toolCalls.length; i += 1) {
      const tc = toolCalls[i]!;
      const idx = typeof tc.index === 'number' ? tc.index : i;
      const fn = (tc.function ?? {}) as Record<string, unknown>;
      let acc = tools.get(idx);
      if (!acc) {
        const outputIndex = nextOutputIndex;
        nextOutputIndex += 1;
        acc = {
          id: typeof tc.id === 'string' && tc.id ? tc.id : `call_${idx}_${Date.now()}`,
          itemId: `fc_${idx}_${Date.now()}`,
          name: typeof fn.name === 'string' ? fn.name : '',
          args: '',
          outputIndex,
          announced: false,
        };
        tools.set(idx, acc);
      } else {
        if (typeof tc.id === 'string' && tc.id) acc.id = tc.id;
        if (typeof fn.name === 'string' && fn.name) acc.name = fn.name;
      }
      if (!acc.announced && acc.name) {
        acc.announced = true;
        emitEvent({
          type: 'response.output_item.added',
          output_index: acc.outputIndex,
          item: {
            id: acc.itemId,
            type: 'function_call',
            call_id: acc.id,
            ...(names.get(acc.name) ?? { name: acc.name }),
            arguments: '',
            status: 'in_progress',
          },
        });
      }
      if (typeof fn.arguments === 'string' && fn.arguments.length > 0) {
        acc.args += fn.arguments;
        emitEvent({
          type: 'response.function_call_arguments.delta',
          item_id: acc.itemId,
          output_index: acc.outputIndex,
          delta: fn.arguments,
        });
      }
    }
  };

  const contentType = upstream.headers.get('content-type') ?? '';
  if (upstream.body && contentType.includes('text/event-stream')) {
    let pending = '';
    const decoder = new TextDecoder();
    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      try {
        const parsed = JSON.parse(payload) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          handleChunk(parsed as Record<string, unknown>);
        }
      } catch {
        // 跳过偶发坏帧
      }
    };
    for await (const rawChunk of upstream.body as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(rawChunk, { stream: true });
      let nl = pending.indexOf('\n');
      while (nl >= 0) {
        const line = pending.slice(0, nl);
        pending = pending.slice(nl + 1);
        nl = pending.indexOf('\n');
        processLine(line);
        if (failed) break;
      }
      if (failed) break;
    }
    if (!failed) {
      pending += decoder.decode();
      if (pending.trim()) processLine(pending);
    }
  } else if (upstream.body) {
    const text = await upstream.text();
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        handleChunk(parsed as Record<string, unknown>);
      }
    } catch {
      // ignore
    }
  }

  if (failed) {
    if (restorer) {
      for (const out of restorer.flush()) {
        const evType = typeof out.type === 'string' ? out.type : undefined;
        const line = JSON.stringify(out);
        if (evType) res.write(`event: ${evType}\ndata: ${line}\n\n`);
        else res.write(`data: ${line}\n\n`);
      }
    }
    res.write('data: [DONE]\n\n');
    return { tokensIn, tokensOut, ...(cached ? { cached } : {}) };
  }

  const outputItems: Record<string, unknown>[] = [];
  if (reasoningIndex !== undefined) {
    emitEvent({
      type: 'response.reasoning_summary_text.done',
      item_id: reasoningId,
      summary_index: 0,
      text: reasoningText,
    });
    const item = {
      type: 'reasoning',
      id: reasoningId,
      summary: [{ type: 'summary_text', text: reasoningText }],
      encrypted_content: null,
    };
    emitEvent({ type: 'response.output_item.done', output_index: reasoningIndex, item });
    outputItems.push(item);
  }
  if (msgOutputIndex !== undefined) {
    emitEvent({
      type: 'response.output_text.done',
      item_id: msgItemId,
      output_index: msgOutputIndex,
      content_index: 0,
      text: fullText,
    });
    const item = {
      id: msgItemId,
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: fullText }],
    };
    emitEvent({ type: 'response.output_item.done', output_index: msgOutputIndex, item });
    outputItems.push(item);
  }
  for (const acc of tools.values()) {
    const item = {
      id: acc.itemId,
      type: 'function_call',
      call_id: acc.id,
      ...(names.get(acc.name) ?? { name: acc.name }),
      arguments: acc.args,
      status: 'completed',
    };
    emitEvent({ type: 'response.output_item.done', output_index: acc.outputIndex, item });
    outputItems.push(item);
  }

  emitEvent({
    type: 'response.completed',
    response: {
      id: responseId,
      status: 'completed',
      output: outputItems,
      usage: {
        input_tokens: tokensIn,
        output_tokens: tokensOut,
        total_tokens: tokensIn + tokensOut,
      },
    },
  });

  if (restorer) {
    for (const out of restorer.flush()) {
      const evType = typeof out.type === 'string' ? out.type : undefined;
      const line = JSON.stringify(out);
      if (evType) res.write(`event: ${evType}\ndata: ${line}\n\n`);
      else res.write(`data: ${line}\n\n`);
    }
  }
  res.write('data: [DONE]\n\n');
  return { tokensIn, tokensOut, ...(cached ? { cached } : {}) };
}
