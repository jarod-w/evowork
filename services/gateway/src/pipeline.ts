/**
 * 网关保留原生 Responses 事件，Chat 上游经协议翻译。两者共享超时、取消、错误与用量处理。
 *
 * 把它与 HTTP 层分开，是为了能在测试里**不起服务器**就跑完整条链路
 * （给一个假 provider，断言吐出来的事件序列）。R1 说网关工作量最容易被低估，
 * 而低估的部分几乎全在这条链路的语义细节里 —— 那些细节必须能被单独测。
 */
import { purchaseAnswer, checkAmountStream } from './translate/purchase.js';
import { digest, errorFields, type Logger } from '@evowork/logging';

import {
  CAPABILITY_COPY,
  DEGRADE_COPY,
  type CapabilityLookup,
  type DegradeReason,
  type ModelRegistryEntry,
} from './capabilities.js';
import {
  DEFAULT_FIRST_CHUNK_MS,
  DEFAULT_UPSTREAM_IDLE_MS,
  raceIdle,
  stalledMessage,
  STALLED,
  UPSTREAM_DISCONNECTED,
} from './idle.js';
import { EVENT, type ResponsesEvent, type ResponsesRequest } from './protocol.js';
import { DROPS_PRIOR_TURN_REASONING } from './providers/registry.js';
import type { Provider, ProviderConfig, ResponsesProvider } from './providers/types.js';
import { chunksFromCompletion, createTranslator, type ChatChunk } from './translate/from-chat.js';
import {
  COMPLETION_BODY_MAX_BYTES,
  ERROR_BODY_MAX_BYTES,
  readUpstreamBody,
  UpstreamBodyError,
} from './upstream-body.js';
import { toChatRequest, UnsupportedInputError } from './translate/to-chat.js';
import { namespacedToolNames } from './translate/tool-names.js';
import { reasoningEffortNotice } from './reasoning-effort.js';

export interface PipelineDeps {
  readonly models: CapabilityLookup;
  readonly providers: Readonly<Record<string, Provider | ResponsesProvider>>;
  readonly configFor: (model: ModelRegistryEntry) => ProviderConfig;
  readonly logger?: Logger;
  readonly now?: () => number;
  readonly newResponseId?: () => string;
  /**
   * 上游开始生成后，模型输出最多可以停顿多久（默认见 `idle.ts`）。
   *
   * 在这之前网关对"上游不说话"没有任何判断：`for await` 会一直等下去，
   * 而等到最后替我们做判断的是内核 —— 300 秒后它发
   * `stream disconnected before completion: idle timeout waiting for SSE`，
   * 一句英文、没有原因、也不告诉用户能不能重试。现在这个判断挪到网关：
   * 我们知道是上游断了，就说上游断了。
   *
   * `0` = 不看门（只有测试会这么用）。
   */
  readonly upstreamIdleMs?: number;
  /**
   * 拿到响应头之后、模型开始输出之前的等待上限。默认 300 秒。
   *
   * 与上一项分开，是因为它们量级本来就不同：首片要等上游读完整个上下文
   * （长上下文 + 思考模型能到分钟级），而流动起来之后的 120 秒空档只意味着连接死了。
   * 给首片一个更松的预算，是为了不把"本来会成功的慢回合"改成失败 ——
   * 修一个超时缺陷时最容易顺手造出来的正是这种回归。
   */
  readonly upstreamFirstChunkMs?: number;
}

export interface PipelineRequestContext {
  readonly requestId: string;
  readonly signal?: AbortSignal;
}

export class ModelNotConfiguredError extends Error {
  override readonly name = 'ModelNotConfiguredError';
  constructor(readonly modelId: string) {
    super(`未配置的模型：${modelId}`);
  }
}

/**
 * 跑一次请求，产出 Responses 事件序列（async generator）。
 *
 * **不落盘任何正文**（Q14）：这条链路里唯一接触 prompt 的地方是 `toChatRequest`
 * 与 `fetch` 的 body，两者都不写日志。日志里只有 `promptDigest` + 计量 + 错误码。
 */
export async function* runPipeline(
  request: ResponsesRequest,
  ctx: PipelineRequestContext,
  deps: PipelineDeps,
): AsyncGenerator<ResponsesEvent> {
  const now = deps.now ?? (() => Date.now());
  const startedAt = now();
  const responseId = (deps.newResponseId ?? defaultResponseId)();

  const model = deps.models.find(request.model);
  if (!model) {
    // **不静默回落到别的模型**（03 §8：不静默降级到其他模型）——
    // 用户选了一个模型，得到另一个模型的答案是最坏的一种"贴心"
    throw new ModelNotConfiguredError(request.model);
  }
  const provider = deps.providers[model.provider];
  if (!provider) throw new ModelNotConfiguredError(request.model);

  const log = deps.logger?.child({
    requestId: ctx.requestId,
    provider: model.provider,
    model: model.id,
  });

  const promptDigest = digest(
    // 摘要基于结构而不是正文长度，便于判断"是不是同一条 prompt 又来了一次"
    JSON.stringify({ instructions: request.instructions ?? '', input: request.input }),
  );
  log?.info('gateway.request.started', {
    promptDigest,
    itemCount: request.input.length,
    fileCount: request.tools?.length ?? 0,
  });

  const translator = createTranslator({
    responseId,
    capabilities: model.capabilities,
    toolNames: namespacedToolNames(request.tools),
  });

  const native = 'sendResponses' in provider;
  let nativeId: string | undefined;
  // 上游已开始发原生事件后，失败必须沿用同一个响应 id，不能再插入一帧 created。
  function fail(error: Parameters<typeof translator.fail>[0]): ResponsesEvent[] {
    return nativeId
      ? [{ type: EVENT.failed, response: { id: nativeId, error } }]
      : translator.fail(error);
  }

  let converted;
  try {
    converted = native
      ? undefined
      : toChatRequest(request, model.upstreamModel, model.capabilities, {
          provider: model.provider,
          dropPriorTurnReasoning: DROPS_PRIOR_TURN_REASONING.has(model.provider),
        });
  } catch (err) {
    if (err instanceof UnsupportedInputError) {
      // 能力缺失 → **显式失败**（D2），并把用户能看懂的话放在 message 里
      log?.warn('gateway.request.rejected', { degradeReason: err.reason });
      yield* fail({
        code: 'invalid_prompt',
        type: 'invalid_request_error',
        message: err.userMessage,
      });
      return;
    }
    throw err;
  }

  const degradations = new Set<DegradeReason>(converted?.degradations);
  const streaming = converted?.request.stream ?? true;
  // Seed 通过通用私有适配器接入，只对已验证的采购模型启用单值核算。
  const verifyPurchase =
    model.provider === 'deepseek' ||
    (model.provider === 'private' && model.upstreamModel === 'doubao-seed-2-1-pro-260915');
  const amount =
    verifyPurchase && converted ? purchaseAnswer(converted.request.messages) : undefined;
  const verify = amount !== undefined ? checkAmountStream(amount) : undefined;
  const outgoing = converted?.request;
  // 只附机器算出的数值。保留用户的原消息、工具权限与历史顺序。
  const checkedRequest =
    amount !== undefined && outgoing
      ? {
          ...outgoing,
          messages: [
            ...outgoing.messages.slice(0, -1),
            {
              role: 'user' as const,
              content:
                String(outgoing.messages.at(-1)?.content) +
                '\n[金额与数量核算] 本次精确计算结果为 ' +
                amount +
                '。按要求仅返回该值。',
            },
          ],
        }
      : outgoing;
  const config = deps.configFor(model);

  /*
   * 看门狗要能**真的掐断上游**：只发一条 `response.failed` 而让 socket 挂着，
   * 那条请求仍在上游那边计费、也仍占着本机的连接池（Q11 的预算会失真）。
   * 与客户端的取消合成一个信号，两个方向任意一个都能结束这次上游请求。
   */
  const watchdog = new AbortController();
  const upstreamSignal = ctx.signal
    ? AbortSignal.any([ctx.signal, watchdog.signal])
    : watchdog.signal;

  let upstream;
  try {
    upstream = native
      ? await provider.sendResponses(
          { ...request, model: model.upstreamModel },
          config,
          upstreamSignal,
        )
      : await provider.send(checkedRequest!, config, upstreamSignal);
  } catch (err) {
    log?.error('gateway.upstream.unreachable', errorFields(err));
    yield* fail({
      // 连不上是典型的瞬时故障 → 让内核自动重试（见 `UPSTREAM_DISCONNECTED`）。
      // 这句话只有重试用完才会被显示，所以写的是"试过了"的口气
      code: UPSTREAM_DISCONNECTED,
      message: '连不上模型服务，重试多次仍未成功。检查一下网络，或到设置里换一个模型。',
    });
    return;
  }

  const idleMs = deps.upstreamIdleMs ?? DEFAULT_UPSTREAM_IDLE_MS;
  const firstChunkMs = deps.upstreamFirstChunkMs ?? DEFAULT_FIRST_CHUNK_MS;
  let completion: unknown;
  if (upstream.status >= 400 || !streaming) {
    let body: string;
    try {
      body = await readUpstreamBody(upstream.lines, {
        maxBytes: upstream.status >= 400 ? ERROR_BODY_MAX_BYTES : COMPLETION_BODY_MAX_BYTES,
        totalMs: firstChunkMs,
        idleMs,
        signal: upstreamSignal,
      });
    } catch (error) {
      watchdog.abort();
      const reason = error instanceof UpstreamBodyError ? error.reason : 'disconnected';
      log?.warn('gateway.upstream.body_failed', { reason, statusCode: upstream.status });
      const message =
        reason === 'too-large'
          ? '模型服务返回的响应体过大，未提交本次工具调用，请重试。'
          : reason === 'timeout'
            ? '模型服务响应体读取超时，未提交本次工具调用，请重试。'
            : '模型服务响应体读取中断，未提交本次工具调用，请重试。';
      yield* fail(
        upstream.status >= 400
          ? provider.mapError(upstream.status, { message })
          : { code: UPSTREAM_DISCONNECTED, message },
      );
      return;
    }
    if (upstream.status >= 400) {
      const mapped = provider.mapError(upstream.status, parseErrorBody(body));
      const safeMapped = safeCode(mapped.code);
      log?.warn('gateway.upstream.error', {
        statusCode: upstream.status,
        ...(safeMapped ? { errorCode: safeMapped } : {}),
        durationMs: now() - startedAt,
      });
      yield* fail(mapped);
      return;
    }
    try {
      completion = JSON.parse(body);
      if (
        typeof completion === 'object' &&
        completion !== null &&
        'error' in completion &&
        completion.error
      ) {
        yield* fail(provider.mapError(200, completion));
        return;
      }
      if (
        !completion ||
        typeof completion !== 'object' ||
        !Array.isArray((completion as { choices?: unknown }).choices)
      ) {
        throw new Error('invalid-completion');
      }
    } catch {
      yield* fail({
        code: UPSTREAM_DISCONNECTED,
        message: '模型服务返回的完整响应不是有效的对话 JSON，未提交本次工具调用，请重试。',
      });
      return;
    }
  }

  let firstTokenAt: number | undefined;
  let sawDone = false;
  let completed: ResponsesEvent | undefined;

  // A whole JSON completion enters the same translator and finish validation as SSE.
  const source = streaming
    ? upstream.lines
    : (async function* () {
        for (const chunk of chunksFromCompletion(
          completion as Parameters<typeof chunksFromCompletion>[0],
        )) {
          yield `data: ${JSON.stringify(chunk)}`;
        }
      })();
  const lines = source[Symbol.asyncIterator]();
  // MiMo can keep an SSE connection open with comment frames before or between tokens.
  // Give model progress a deadline, so heartbeats alone cannot keep a child turn running.
  let lastProgressAt = performance.now();
  let budget = firstChunkMs;

  try {
    for (;;) {
      const remaining = budget - (performance.now() - lastProgressAt);
      const pending = budget <= 0 || remaining > 0 ? lines.next() : undefined;
      const step = pending ? await raceIdle(pending, remaining) : STALLED;
      if (step === STALLED) {
        // 放弃这一片，但**必须接住它后面的拒绝**：abort 之后它几乎一定会 reject，
        // 没人接的 promise 拒绝在 Node 里是直接把网关进程带走
        void pending?.catch(() => undefined);
        watchdog.abort();
        log?.warn('gateway.stream.stalled', {
          reason: 'UPSTREAM_IDLE',
          waitedMs: budget,
          durationMs: now() - startedAt,
        });
        /*
         * **可重试**（`UPSTREAM_DISCONNECTED` 那里写了为什么是这个 code）。
         *
         * 2026-09-26 第一版选的是终止（`invalid_prompt`），理由是"重试期间界面一片空白，
         * 用户要对着转圈等十分钟"。那个理由已经不成立：适配层现在会把内核的
         * `error` + `willRetry` 显示成「上游断了，正在尝试重新连接（2/5）」，
         * 而「停止」按钮也在同一天被修好了。剩下的就是一个朴素事实 ——
         * **卡死的连接重来一次经常就好了**，而让用户手点一次没有任何额外信息量。
         *
         * 代价是真的：每次重试都会把整段上下文重发给上游（Q11 的预算），
         * 最坏是 `stream_max_retries` × 这个 budget。config 模板因此把重试次数从 5 降到 2。
         */
        yield* fail({
          code: UPSTREAM_DISCONNECTED,
          message: stalledMessage('模型服务', budget),
        });
        return;
      }
      if (step.done) break;
      const line = step.value;
      const payload = parseSseData(line);
      if (payload === undefined) continue;
      if (payload === '[DONE]') {
        sawDone = true;
        break;
      }

      let frame: unknown;
      try {
        frame = JSON.parse(payload);
      } catch {
        // 上游偶发的坏帧：跳过一帧比让整个回合失败好。
        // 但要记一笔 —— 频繁出现说明上游或我们的行拆分有问题
        log?.warn('gateway.stream.bad_frame', { byteSize: payload.length });
        if (native) throw new Error('invalid-responses-frame');
        continue;
      }

      if (native) {
        const event = frame as ResponsesEvent;
        if (typeof event?.type !== 'string') throw new Error('invalid-responses-event');
        const response = (frame as { response?: { id?: string; error?: unknown } }).response;
        if (event.type === 'error' || event.type === EVENT.failed) {
          yield* fail(provider.mapError(200, response?.error ?? frame));
          return;
        }
        if (event.type === EVENT.created) nativeId = response?.id;
        if (event.type === EVENT.completed) {
          if (!response?.id) throw new Error('missing-response-id');
          completed = event;
          break;
        }
        if (event.type === EVENT.incomplete) {
          yield event;
          return;
        }
        if (event.type !== EVENT.inProgress && event.type !== EVENT.created) {
          firstTokenAt ??= now();
          lastProgressAt = performance.now();
          budget = idleMs;
        }
        yield event;
        continue;
      }

      const chunk = frame as ChatChunk;
      // 上游在流里报错（有些实现不用 HTTP 状态码）
      const inlineError = (chunk as { error?: unknown }).error;
      if (inlineError) {
        const mapped = provider.mapError(200, inlineError);
        const safeInline = safeCode(mapped.code);
        log?.warn('gateway.stream.inline_error', {
          ...(safeInline ? { errorCode: safeInline } : {}),
        });
        yield* fail(mapped);
        return;
      }

      if (
        chunk.usage ||
        chunk.choices?.some(({ delta, finish_reason }) =>
          Boolean(
            finish_reason ||
            delta?.content ||
            delta?.reasoning_content ||
            delta?.tool_calls?.length,
          ),
        )
      ) {
        lastProgressAt = performance.now();
        budget = idleMs;
      }

      const events = translator.push(verify ? verify(chunk) : chunk);
      if (events.length > 0 && firstTokenAt === undefined) {
        firstTokenAt = now();
        log?.debug('gateway.stream.first_token', { ttfbMs: firstTokenAt - startedAt });
      }
      yield* events;
    }
  } catch (err) {
    log?.error('gateway.stream.aborted', errorFields(err));
    yield* fail({
      code: UPSTREAM_DISCONNECTED,
      message:
        '与模型服务的连接中断，重试多次仍未成功。可以再点一次「重试」，或到设置里换一个模型。',
    });
    return;
  } finally {
    /*
     * **关掉上游的迭代器。**
     *
     * 这一条是把 `for await` 换成手写循环之后欠下的：`for await` 在 break / return
     * 时会自动调 `return()`，而那一下正是"取消 ReadableStream、把连接还回去"的地方。
     * 手写循环不会，于是每一次提前离开（`[DONE]`、流内错误、调用方中断）
     * 都会漏一条还开着的上游连接 —— 表现是几十个任务之后网关开始变慢。
     *
     * 拒绝要接住：看门狗那条路刚 abort 过，这一下大概率抛。
     */
    void lines.return?.().catch(() => undefined);
  }

  if (native && !completed) {
    yield* fail({
      code: UPSTREAM_DISCONNECTED,
      message: '模型服务在返回完成事件前断开了连接，请重试。',
    });
    return;
  }
  if (!native && !sawDone && streaming) {
    log?.debug('gateway.stream.missing_done', { durationMs: now() - startedAt });
  }

  const finishEvents = completed ? [completed] : translator.finish();
  for (const reason of translator.degradations()) degradations.add(reason);
  yield* finishEvents;
  if (finishEvents.some((event) => event.type === EVENT.failed)) {
    log?.warn('gateway.stream.incomplete', { durationMs: now() - startedAt });
    return;
  }

  const usageEvent = finishEvents.find((e) => e.type === EVENT.completed) as
    | {
        response?: {
          usage?: {
            input_tokens: number;
            output_tokens: number;
            input_tokens_details?: { cached_tokens: number };
          };
        };
      }
    | undefined;
  const usage = usageEvent?.response?.usage;

  log?.info('gateway.request.completed', {
    statusCode: upstream.status,
    durationMs: now() - startedAt,
    ...(firstTokenAt ? { ttfbMs: firstTokenAt - startedAt } : {}),
    ...(usage
      ? {
          tokensIn: usage.input_tokens,
          tokensOut: usage.output_tokens,
          tokensCached: usage.input_tokens_details?.cached_tokens ?? 0,
          cacheHit: (usage.input_tokens_details?.cached_tokens ?? 0) > 0,
        }
      : {}),
    degraded: degradations.size > 0,
    ...(degradations.size > 0 ? { degradeReason: [...degradations][0] } : {}),
  });
}

/**
 * 入日志前把上游的错误码过一遍形状。
 *
 * 纵深防御：`mapCommonError` 的兜底分支会**原样转发上游的 code**（转发给内核是对的，
 * 内核要靠它判断该不该重试），但那个值是上游控制的字符串 ——
 * 直接写进日志字段等于给上游一个往我们日志里写东西的口子。
 * `@evowork/logging` 的字段注册表也会拦（这个函数是它的第二道），
 * 但在这里显式过一遍能让"为什么日志里有时没有 errorCode"变得可解释。
 */
function safeCode(code: string | undefined): string | undefined {
  return code && /^[A-Za-z0-9_.:-]{1,64}$/.test(code) ? code : undefined;
}

function defaultResponseId(): string {
  return `resp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** 取 SSE 行的 data 载荷。非 data 行（注释、event:、空行）返回 undefined。 */
export function parseSseData(line: string): string | undefined {
  if (!line.startsWith('data:')) return undefined;
  const payload = line.slice(5).trim();
  return payload.length > 0 ? payload : undefined;
}

function parseErrorBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A non-2xx response can still contain an SSE error envelope (MiMo 503).
    for (const line of text.split('\n')) {
      const payload = parseSseData(line);
      if (!payload || payload === '[DONE]') continue;
      try {
        const frame: unknown = JSON.parse(payload);
        if (typeof frame === 'object' && frame !== null && 'error' in frame) return frame;
      } catch {
        // Keep the original bounded provider-error fallback for non-JSON error bodies.
      }
    }
    return text;
  }
}

/** 供 UI 用的能力文案（03 §4.5 的徽标 + 03 §8 的拒绝说明）。 */
export function capabilityNotices(
  model: Pick<ModelRegistryEntry, 'provider' | 'upstreamModel' | 'capabilities'>,
): string[] {
  const notices: string[] = [];
  for (const [key, copy] of Object.entries(CAPABILITY_COPY)) {
    if (!copy) continue;
    const enabled = model.capabilities[key as keyof typeof model.capabilities];
    if (enabled === false) notices.push(copy);
  }
  if (model.capabilities.reasoning && model.provider !== 'openai')
    notices.push(reasoningEffortNotice(model.provider, model.upstreamModel));
  return notices;
}

export function degradeNotices(reasons: readonly DegradeReason[]): string[] {
  return reasons.map((r) => DEGRADE_COPY[r]);
}
