/**
 * 三家 P0 provider、兼容服务与官方 Responses 接口的适配。
 *
 * 每家只有两件事要写：怎么发请求、怎么把错误映射到内核认识的语义。
 * 其余全部共享（`translate/`）—— 见 `types.ts` 的头注释解释为什么这样切。
 *
 * ## 错误映射为什么重要（实测的内核行为）
 *
 * 内核按 `error.code` 分流（`codex-api/src/sse/responses.rs:427-471`，2026-09-05 二次核对）：
 *
 * | `error.code` | 内核的反应 |
 * |---|---|
 * | `context_length_exceeded` | 本回合以「上下文超长」失败，并把用量标成已满；**下一回合先压缩再继续**（`core/src/session/turn.rs:1660` / `:1274`，读码，F47 / F48） |
 * | `insufficient_quota` | 停下来告诉用户（不重试） |
 * | `rate_limit_exceeded` | `RateLimitExceeded`，按 `resets_at` 退避 |
 * | `server_is_overloaded` | `ServerOverloaded` —— **终止（不重试）且丢掉 message**，界面上显示内核写死的"模型满了，换一个吧" |
 * | **`invalid_prompt` / `bio_policy`** | **`InvalidRequest{message}` —— 永久错误，不重试，把 message 给用户** |
 * | `misalignment_policy_violation` | 策略违规，专用文案 |
 * | 其他（认不出来的） | `Retryable{message}` → `CodexErr::Stream` —— **会退避重试，且重试用完后把 message 给用户**。「上游断了」这一类走的就是这条（`idle.ts` 的 `UPSTREAM_DISCONNECTED`） |
 *
 * 倒数第二行是这段代码存在的理由：**映射不上的错误会被内核当成"可重试"**。
 * 于是一个"模型不存在"的永久性错误会被重试到上限，用户看到的是任务卡了很久然后失败。
 *
 * （`invalid_prompt` 这一行是 2026-09-05 补上的：上一版注释里没有它，
 * 于是"映射到 invalid_prompt"看起来像是聊胜于无的兜底，实际上它是**唯一**
 * 能让内核把错误当成永久错误并把消息透给用户的通道。`responses.rs:454`。）
 */
import { OPENAI_BASE_URL, mapResponsesHttpError, openAiResponsesBody } from '@evowork/account';

import type { ProviderId } from '../capabilities.js';
import {
  KERNEL_ERROR,
  isRetryableStatus,
  type Provider,
  type ProviderConfig,
  type ResponsesProvider,
  type UpstreamResponse,
} from './types.js';
import { UPSTREAM_DISCONNECTED } from '../idle.js';
import {
  COMPLETION_BODY_MAX_BYTES,
  ERROR_BODY_MAX_BYTES,
  UpstreamBodyError,
} from '../upstream-body.js';
import type { ChatRequest } from '../translate/to-chat.js';

/** 从上游错误体里挖出 message / code，容忍三家各自的嵌套形状。 */
function extractError(body: unknown): { message: string; code?: string; type?: string } {
  if (typeof body === 'string') return { message: body.slice(0, 500) };
  if (typeof body !== 'object' || body === null) return { message: '上游返回了无法解析的错误' };
  const record = body as Record<string, unknown>;
  const err = (record.error ?? record) as Record<string, unknown>;
  const message =
    typeof err.message === 'string'
      ? err.message
      : typeof record.message === 'string'
        ? record.message
        : '上游返回了错误但没有 message';
  const type = typeof err.type === 'string' ? err.type : undefined;
  /*
   * `code` 缺失时退回 `type`。
   *
   * 2026-09-05 实测 Kimi：未知模型返回 `{error:{message, type:"resource_not_found_error"}}`,
   * **没有 code 字段** —— 语义整个装在 `type` 里。原来的实现只看 code，
   * 于是这个永久错误一路落到"映射不上"，被内核当成可重试。
   * DeepSeek 与 GLM 都给 code，所以只看 code 在那两家上不会暴露。
   */
  const code =
    typeof err.code === 'string'
      ? err.code
      : typeof err.code === 'number' && Number.isInteger(err.code)
        ? String(err.code)
        : type;
  return { message, ...(code ? { code } : {}), ...(type ? { type } : {}) };
}

/**
 * 上游说的是不是「上下文超长」—— 按报错**原文**里的几句完整说法认。
 *
 * ## 为什么不能只看 code
 *
 * DeepSeek 超长时回 400 + `code=invalid_request_error`，**与"模型不存在"是同一个码**
 * （2026-10-05 实测）；vLLM 一类自部署服务的 `code` 是数字 400，等于没给。只按 code 映射，
 * 两者都落成 `invalid_prompt`：内核不知道是超长，用量不标满、下一回合不压缩，原样重发再失败 ——
 * 任务就卡在那儿了（status.md 2026-10-05 ①c）。
 *
 * ## 为什么只收完整的说法
 *
 * 判错的代价不小：映射成 `context_length_exceeded`，内核会把用量标成已满、下一回合先压缩。
 * 如果其实是别的错，压缩白做一次，原因还被说成"超长"。所以不收单个词（"length"、"context"
 * 在别的报错里也常见），只收整句；认不出来的退回原来的映射，不比改之前差。
 * 每条注明出处 —— 实测还是推断。其余几家的说法等补测（status.md 2026-10-06 第 3 步）。
 *
 * 原文只在内存里比对，日志里照旧只有映射后的 code（Q14）。
 */
const CONTEXT_OVERFLOW_PATTERNS: readonly RegExp[] = [
  /*
   * DeepSeek 原话（2026-10-05 实测，新旧两个名字一样）："This model's maximum context length is
   * 1048576 tokens. However, you requested 1150031 tokens ..."。OpenAI 旧版接口与 vLLM 的
   * OpenAI 兼容服务是同一句（**vLLM 未实测**，按它沿用 OpenAI 措辞推断）。
   */
  /maximum context length is/i,
  // OpenAI Responses 的说法（内核自己的用例里那句，`codex-api/src/sse/responses.rs` 的测试）
  /exceeds the context window/i,
];

/** 只在这几种状态上判超长：400 / 413 / 422，以及流里夹带的报错（调用方按 200 传进来）。 */
const CONTEXT_OVERFLOW_STATUSES: ReadonlySet<number> = new Set([200, 400, 413, 422]);

/** 导出给测试与探针用：给一条报错原文，看我们认不认它是超长。 */
export function isContextOverflow(status: number, message: string): boolean {
  return (
    CONTEXT_OVERFLOW_STATUSES.has(status) &&
    CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(message))
  );
}

/**
 * 共享的错误映射。三家的具体 code 各异，但**状态码语义是一致的**，
 * 所以先按 code 精确匹配，再按状态码兜底 —— 兜底比"落到内核的 Retryable"好得多。
 */
function mapCommonError(
  status: number,
  body: unknown,
  vendorCodes: Readonly<Record<string, string>>,
): { type?: string; code?: string; message: string } {
  const { message, code, type } = extractError(body);
  // Some compatible services report HTTP errors inside a successful SSE stream.
  // Keep vendor codes (e.g. 1113) intact; only exact HTTP error numbers supply status semantics.
  if (status === 200 && code && /^[45]\d{2}$/u.test(code)) status = Number(code);

  // 先于码表：DeepSeek 的超长与"模型不存在"共用一个码，码表会把它判成永久错误
  if (status === 413 || isContextOverflow(status, message)) {
    return { code: KERNEL_ERROR.contextWindow, message };
  }

  const mapped = code ? vendorCodes[code] : undefined;
  if (mapped) return { code: mapped, message, ...(type ? { type } : {}) };

  // 按 code 里的关键字兜底：三家的 code 命名不同但词根往往一致
  if (code) {
    const lower = code.toLowerCase();
    if (lower.includes('context') || lower.includes('too_long') || lower.includes('length')) {
      return { code: KERNEL_ERROR.contextWindow, message };
    }
    if (lower.includes('quota') || lower.includes('balance') || lower.includes('insufficient')) {
      return { code: KERNEL_ERROR.quota, message };
    }
    if (lower.includes('rate') || lower.includes('too_many') || lower.includes('frequency')) {
      return { code: KERNEL_ERROR.rateLimit, message };
    }
  }

  if (status === 429) return { code: KERNEL_ERROR.rateLimit, message };
  if (status === 402) return { code: KERNEL_ERROR.quota, message };
  if (PERMANENT_STATUSES.has(status)) {
    // 永久性错误：**必须显式映射**，否则内核会一路重试到上限（见头注释）。
    // 401/403 落到 invalid_prompt 语义上不完全贴切，但它是唯一能让内核
    // ①不重试 ②把 message 原样给用户 的通道 —— 而"密钥无效"这条消息用户必须看到
    return { code: 'invalid_prompt', message };
  }
  if (isRetryableStatus(status)) {
    /*
     * 5xx 是**最该重试**的一类，而 `server_is_overloaded` 在内核里恰恰是**终止**的
     * （`protocol/src/error.rs:402` 落在 `retry_delay → None`），还会把 message 换成
     * "Selected model is at capacity. Please try a different model."。
     * 一个厂商侧的 500 因此既不重试、显示的原因也是错的。换成内核认不出来的 code →
     * `Retryable{message}`：自动退避重试，用完了再把上游这句原话给用户。
     */
    return { code: UPSTREAM_DISCONNECTED, message };
  }
  return { message, ...(code ? { code } : {}), ...(type ? { type } : {}) };
}

/** 用 fetch 发请求并把响应体切成行（SSE 与非 SSE 都走这条）。 */
async function postStream(
  url: string,
  request: ChatRequest | ReturnType<typeof openAiResponsesBody>,
  config: ProviderConfig,
  signal?: AbortSignal,
): Promise<UpstreamResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? 300_000);
  const composite = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      ...(config.rejectRedirects ? { redirect: 'error' as const } : {}),
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
        accept: request.stream ? 'text/event-stream' : 'application/json',
        ...config.extraHeaders,
      },
      body: JSON.stringify(request),
      signal: composite,
    });
  } finally {
    clearTimeout(timeout);
  }

  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    // 只留少数诊断头。**不透传上游的其他头** —— 有些上游会在头里回显请求信息
    if (['retry-after', 'x-request-id', 'content-type'].includes(key.toLowerCase())) {
      headers[key.toLowerCase()] = value;
    }
  });

  const maxBytes =
    response.status >= 400
      ? ERROR_BODY_MAX_BYTES
      : !request.stream
        ? COMPLETION_BODY_MAX_BYTES
        : undefined;
  return { status: response.status, headers, lines: iterateLines(response, maxBytes) };
}

/** 把 Response body 切成行。SSE 的 `data:` 前缀由调用方处理。 */
async function* iterateLines(response: Response, maxBytes?: number): AsyncIterable<string> {
  const body = response.body;
  if (!body) return;
  const decoder = new TextDecoder();
  let buffer = '';
  let bytes = 0;
  // Node 的 ReadableStream 实现了 async iterator（web 标准里还没有），
  // 所以这里显式转型而不是依赖 DOM 类型
  const stream = body as unknown as AsyncIterable<Uint8Array>;
  for await (const chunk of stream) {
    bytes += chunk.byteLength;
    if (maxBytes !== undefined && bytes > maxBytes) throw new UpstreamBodyError('too-large');
    buffer += decoder.decode(chunk, { stream: true });
    let idx = buffer.indexOf('\n');
    while (idx >= 0) {
      yield buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      idx = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  if (buffer.length > 0) yield buffer;
}

const DEEPSEEK_CODES: Readonly<Record<string, string>> = {
  // DeepSeek 的余额不足是 402 + 无 code，主要靠状态码兜底；这里放已知的几个
  invalid_request_error: 'invalid_prompt',
  rate_limit_reached: KERNEL_ERROR.rateLimit,
};

/**
 * 重试没有意义的状态码。
 *
 * 400/422 一开始就在这里；401/403/404 是 2026-09-05 实测 Kimi 时补的 ——
 * 未知模型返回 **404**，而 404 原先落到最后那个"原样返回"的分支，
 * 也就是被内核当成可重试：一个永远不会成功的请求会被重试到上限。
 */
const PERMANENT_STATUSES = new Set([400, 401, 403, 404, 422]);

const MOONSHOT_CODES: Readonly<Record<string, string>> = {
  // 实测：未知模型 404 + type=resource_not_found_error（无 code 字段）
  resource_not_found_error: 'invalid_prompt',
  exceeded_current_quota_error: KERNEL_ERROR.quota,
  rate_limit_reached_error: KERNEL_ERROR.rateLimit,
  invalid_request_error: 'invalid_prompt',
  // Kimi 对超长上下文的报法：内容长度超限
  content_too_long: KERNEL_ERROR.contextWindow,
};

const ZHIPU_CODES: Readonly<Record<string, string>> = {
  '1113': KERNEL_ERROR.quota,
  '1301': 'invalid_prompt',
  '1302': KERNEL_ERROR.rateLimit,
  '1303': KERNEL_ERROR.rateLimit,
  '1305': KERNEL_ERROR.rateLimit,
};

export const OPENAI: ResponsesProvider = {
  id: 'openai',
  sendResponses: (request, config, signal) =>
    postStream(
      `${OPENAI_BASE_URL}/responses`,
      openAiResponsesBody(request, request.model),
      { ...config, rejectRedirects: true },
      signal,
    ),
  mapError: mapResponsesHttpError,
};

export const DEEPSEEK: Provider = {
  id: 'deepseek',
  send: (request, config, signal) =>
    postStream(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, request, config, signal),
  mapError: (status, body) => mapCommonError(status, body, DEEPSEEK_CODES),
};

export const MOONSHOT: Provider = {
  id: 'moonshot',
  send: (request, config, signal) =>
    postStream(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, request, config, signal),
  mapError: (status, body) => mapCommonError(status, body, MOONSHOT_CODES),
};

export const ZHIPU: Provider = {
  id: 'zhipu',
  send: (request, config, signal) =>
    postStream(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, request, config, signal),
  mapError: (status, body) => mapCommonError(status, body, ZHIPU_CODES),
};

/**
 * 私有 endpoint（Q29：按"无自建推理服务"处理，但**保留配置项**，成本≈0）。
 * 它与三家的唯一区别是鉴权头可自定义。
 */
export const PRIVATE: Provider = {
  id: 'private',
  send: (request, config, signal) =>
    postStream(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, request, config, signal),
  mapError: (status, body) => mapCommonError(status, body, {}),
};

/**
 * 之前回合的思维链可以不回传的厂商（`translate/to-chat.ts` 的 `dropPriorTurnReasoning`）。
 *
 * **只收实测过的**，依据是 `scripts/verify-provider.mjs --reasoning true` 的 ⑦：按真实 agent 的形状
 * 搭两个用户回合（回合里调工具），第二回合去掉第一回合的 `reasoning_content` 后照常 200、回复有效、
 * 输入变少；第二回合的工具循环里「保留本回合、去掉上回合」—— 网关真实发出的形状 —— 也能收尾。
 * 2026-10-22：`glm-5.3-flash` 3/3、`kimi-k3` 3/3。DeepSeek 带 tools 时需要全量回传，
 * 无工具的例外在 toChatRequest 按实际请求处理。通用兼容接口照原样回传。
 */
export const DROPS_PRIOR_TURN_REASONING: ReadonlySet<string> = new Set(['moonshot', 'zhipu']);

export const PROVIDERS: Readonly<Record<ProviderId, Provider | ResponsesProvider>> = Object.freeze({
  openai: OPENAI,
  deepseek: DEEPSEEK,
  moonshot: MOONSHOT,
  zhipu: ZHIPU,
  private: PRIVATE,
});

/** 默认 base url。内置三家支持环境变量覆盖，官方 Responses 地址固定。 */
export const DEFAULT_BASE_URL: Readonly<Record<ProviderId, string>> = Object.freeze({
  openai: OPENAI_BASE_URL,
  deepseek: 'https://api.deepseek.com/v1',
  moonshot: 'https://api.moonshot.cn/v1',
  zhipu: 'https://open.bigmodel.cn/api/paas/v4',
  private: '',
});

export { extractError, mapCommonError };
