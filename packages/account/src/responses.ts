import { MIMEType } from 'node:util';

export const OPENAI_BASE_URL = 'https://api.openai.com/v1';

/** 官方上游只收公开的请求字段。内核的 client_metadata 等内部字段留在网关。 */
export function openAiResponsesBody(request: object, model: string) {
  const allowed = [
    'instructions',
    'input',
    'tools',
    'tool_choice',
    'parallel_tool_calls',
    'reasoning',
    'include',
    'service_tier',
    'prompt_cache_key',
    'text',
    'max_output_tokens',
  ];
  const fields = Object.fromEntries(
    Object.entries(request).filter(([key, value]) => allowed.includes(key) && value != null),
  );
  // 内核也会为不支持推理的型号附带默认推理参数。
  if (/^gpt-4(?:o|\.1)(?:-|$)/u.test(model)) {
    delete fields.reasoning;
    delete fields.include;
  }
  return {
    ...fields,
    model,
    stream: true,
    store: false,
  };
}

/** 内核认不出来的错误码 → `Retryable{message}`：退避重试并在耗尽后展示中文 message。 */
export const RESPONSES_UPSTREAM_DISCONNECTED_CODE = 'upstream_disconnected';

export interface ResponsesErrorDetail {
  readonly code: string;
  readonly message: string;
  readonly type?: string;
  /** 只随 `misalignment_policy_violation` 透传；内核从 `error.misalignment` 读取详情。 */
  readonly misalignment?: Readonly<Record<string, unknown>>;
}

const CONTEXT_OVERFLOW_STATUSES: ReadonlySet<number> = new Set([200, 400, 413, 422]);

const CONTEXT_OVERFLOW_PATTERNS: readonly RegExp[] = [
  /maximum context length is/i,
  /exceeds the context window/i,
];

/** 只认整段上下文超限的精确码；`string_above_max_length` 这类单字段超长不能触发整线程压缩。 */
const CONTEXT_OVERFLOW_CODES: ReadonlySet<string> = new Set([
  'context_length_exceeded',
  'content_too_long',
]);

/**
 * 内核 `codex-api/src/sse/responses.rs` 在 `response.failed` 里已有专门语义的码，原样透传：
 * 额度类不重试、策略类走各自的提示、限流与过载按内核策略处理。改写它们只会丢语义。
 */
const KERNEL_PASSTHROUGH_CODES: ReadonlySet<string> = new Set([
  'insufficient_quota',
  'credit_balance_exhausted',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'usage_not_included',
  'cyber_policy',
  'bio_policy',
  'misalignment_policy_violation',
  'rate_limit_exceeded',
  'slow_down',
  'server_is_overloaded',
]);

/** 内核只在 HTTP 429 路径上把它们当额度耗尽；SSE 里没有对应码，归到 `insufficient_quota` 保持不重试。 */
const QUOTA_ALIAS_CODES: ReadonlySet<string> = new Set([
  'organization_usage_limit_exceeded',
  'usage_limit_reached',
]);

const HTML_BODY_PATTERN = /<(?:!doctype|html|head|body)\b/i;

const RATE_LIMIT_CODE_PATTERN = /(?:^|[_-])rate(?:[_-]|$)|ratelimit|too_many|frequency/;

const AUTH_OR_NOT_FOUND_STATUSES: ReadonlySet<number> = new Set([401, 403, 404]);

/** 只有显式接受 SSE 的 Responses 调方才接收流式错误；通配符沿用普通 HTTP 错误。 */
export function acceptsEventStream(accept: string | undefined): boolean {
  // 引号内的逗号属于参数值，不能把它当作下一个媒体类型的开头。
  const ranges = accept?.match(/(?:[^",]|"(?:[^"\\]|\\.)*")+/g) ?? [];
  return ranges.some((range) => {
    try {
      const media = new MIMEType(range.trim());
      const quality = media.params.get('q');
      return (
        media.essence === 'text/event-stream' &&
        (quality === null ||
          (/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(quality) && Number(quality) > 0))
      );
    } catch {
      return false;
    }
  });
}

/** 解析上游 / 网关错误响应文本，JSON 失败时保留原始文本供提取与 HTML 过滤。 */
export function parseResponsesErrorBody(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return '';
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return trimmed;
  }
}

function cleanErrorText(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0 || HTML_BODY_PATTERN.test(trimmed)) return undefined;
  return trimmed.slice(0, 500);
}

/** 从常见错误体形状里提取 message / code / type，自动屏蔽反代 HTML 错误页。 */
export function extractResponsesError(body: unknown): {
  readonly message?: string;
  readonly code?: string;
  readonly type?: string;
  readonly misalignment?: Readonly<Record<string, unknown>>;
} {
  if (typeof body === 'string') {
    const cleaned = cleanErrorText(body);
    return cleaned ? { message: cleaned } : {};
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const record = body as Record<string, unknown>;
  const nested =
    record.error && typeof record.error === 'object' && !Array.isArray(record.error)
      ? (record.error as Record<string, unknown>)
      : record;
  const rawMessage =
    typeof record.error === 'string'
      ? record.error
      : typeof nested.message === 'string'
        ? nested.message
        : typeof record.message === 'string'
          ? record.message
          : undefined;
  const message = rawMessage ? cleanErrorText(rawMessage) : undefined;
  const type =
    typeof nested.type === 'string' && nested.type.trim() ? nested.type.trim() : undefined;
  const code =
    typeof nested.code === 'string' && nested.code.trim()
      ? nested.code.trim()
      : typeof nested.code === 'number' && Number.isInteger(nested.code)
        ? String(nested.code)
        : type;
  const misalignment =
    nested.misalignment &&
    typeof nested.misalignment === 'object' &&
    !Array.isArray(nested.misalignment)
      ? (nested.misalignment as Record<string, unknown>)
      : undefined;
  return {
    ...(message ? { message } : {}),
    ...(code ? { code } : {}),
    ...(type ? { type } : {}),
    ...(misalignment ? { misalignment } : {}),
  };
}

/** 按状态码、错误码与原文综合判定是否属于上下文 / 请求体超限。 */
export function isResponsesContextOverflow(
  status: number,
  message?: string,
  code?: string,
): boolean {
  if (status === 413) return true;
  if (!CONTEXT_OVERFLOW_STATUSES.has(status)) return false;
  if (message && CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(message))) {
    return true;
  }
  return code !== undefined && CONTEXT_OVERFLOW_CODES.has(code.toLowerCase());
}

function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 400:
    case 422:
      return '模型请求参数无效，请检查当前模型配置后重试。';
    case 401:
      return '登录凭据已失效或鉴权失败，请重新登录或检查模型配置。';
    case 402:
      return '当前额度或余额不足，请检查账户额度或切换模型。';
    case 403:
      return '没有权限使用当前模型或服务，请联系管理员或切换模型。';
    case 404:
      return '当前模型不可用或不存在，请在设置里重新选择模型。';
    case 413:
      return '本轮请求体过大，超出了单次请求上限。';
    case 429:
      return '模型服务请求过于频繁，请稍后再试。';
    case 504:
      return '模型服务响应超时，重试多次仍未成功，请稍后再试。';
    default:
      if (status >= 500 && status <= 599) {
        return '模型服务暂时不可用，重试多次仍未成功，请稍后再试。';
      }
      return '模型服务返回了异常错误，请重试或切换模型。';
  }
}

/**
 * 将 HTTP / 流内错误映射为内核认识的 Responses `response.failed` 错误语义：
 * - 413 / 上下文超长（含 400/422/流内 200，只认精确码与原话）→ `context_length_exceeded`（触发下一轮自动压缩）
 * - 内核已认识的额度 / 策略 / 限流 / 过载码 → 原样透传（先于 429 判定，`429 + insufficient_quota` 不重试）
 * - 并发上限（`too_many_concurrent_requests`）与在途请求体总量上限（`responses_inflight_limit`）→ `invalid_prompt`（立即展示中文，不重试、不触发压缩）
 * - 429 / 限流 → `rate_limit_exceeded`（保留退避与可读 message，不走内核 HTTP 429 丢文案路径）
 * - 402 / 额度不足 → `invalid_prompt`（不重试，完整保留中文额度原因，不退回内核写死英文）
 * - 5xx / 网关反代故障（自动屏蔽 HTML）→ `upstream_disconnected`（保留重试并在耗尽后展示中文）
 * - 其余 4xx（400/401/403/404/422）→ `invalid_prompt`（不重试，干净展示原因，不拼 `unexpected status ... url: 127.0.0.1`）
 */
export function mapResponsesHttpError(
  status: number,
  body: unknown,
  fallbackMessage?: string,
): ResponsesErrorDetail {
  const { message, code, type, misalignment } = extractResponsesError(body);
  const effectiveStatus =
    status === 200 && code && /^[45]\d{2}$/u.test(code) ? Number(code) : status;
  const resolvedMessage = message || fallbackMessage || defaultMessageForStatus(effectiveStatus);

  if (isResponsesContextOverflow(effectiveStatus, message, code)) {
    return {
      code: 'context_length_exceeded',
      type: 'invalid_request_error',
      message: message || fallbackMessage || defaultMessageForStatus(413),
    };
  }

  const lowerCode = code?.toLowerCase();
  const lowerType = type?.toLowerCase();
  // 鉴权错误可能在原文中带回部分密钥。只对明确的模型密钥错误给出换密钥指引。
  if (effectiveStatus === 401) {
    const expired =
      lowerCode === 'api_key_expired' || /\bapi key has expired\b/iu.test(message ?? '');
    if (
      expired ||
      lowerCode === 'invalid_api_key' ||
      /^incorrect api key provided\b/iu.test(message ?? '')
    ) {
      return {
        code: 'invalid_prompt',
        type: 'invalid_request_error',
        message: expired
          ? '模型服务的 API 密钥已过期，请在模型设置中更换密钥，或联系管理员更新。'
          : '模型服务的 API 密钥无效，请在模型设置中检查密钥，或联系管理员更新。',
      };
    }
  }
  if (
    (lowerCode !== undefined && QUOTA_ALIAS_CODES.has(lowerCode)) ||
    (lowerType !== undefined && QUOTA_ALIAS_CODES.has(lowerType))
  ) {
    return { code: 'insufficient_quota', message: resolvedMessage };
  }
  if (lowerCode !== undefined && KERNEL_PASSTHROUGH_CODES.has(lowerCode)) {
    return {
      code: lowerCode,
      ...(type ? { type } : {}),
      message: resolvedMessage,
      ...(lowerCode === 'misalignment_policy_violation' && misalignment ? { misalignment } : {}),
    };
  }

  if (lowerCode === 'too_many_concurrent_requests' || lowerCode === 'responses_inflight_limit') {
    return {
      code: 'invalid_prompt',
      type: 'invalid_request_error',
      message: resolvedMessage,
    };
  }

  if (
    effectiveStatus === 429 ||
    (!AUTH_OR_NOT_FOUND_STATUSES.has(effectiveStatus) &&
      lowerCode !== undefined &&
      RATE_LIMIT_CODE_PATTERN.test(lowerCode))
  ) {
    return {
      code: 'rate_limit_exceeded',
      message: resolvedMessage,
    };
  }

  if (
    effectiveStatus === 402 ||
    (lowerCode !== undefined &&
      (lowerCode.includes('quota') ||
        lowerCode.includes('balance') ||
        lowerCode.includes('insufficient')))
  ) {
    return {
      code: 'invalid_prompt',
      type: 'invalid_request_error',
      message: resolvedMessage,
    };
  }

  if (effectiveStatus >= 500 && effectiveStatus <= 599) {
    return {
      code: RESPONSES_UPSTREAM_DISCONNECTED_CODE,
      message: resolvedMessage,
    };
  }

  if (effectiveStatus >= 400 && effectiveStatus <= 499) {
    return {
      code: 'invalid_prompt',
      type: 'invalid_request_error',
      message: resolvedMessage,
    };
  }

  if (type === 'invalid_request_error' || lowerCode === 'invalid_prompt') {
    return {
      code: 'invalid_prompt',
      type: 'invalid_request_error',
      message: resolvedMessage,
    };
  }

  return {
    code: RESPONSES_UPSTREAM_DISCONNECTED_CODE,
    message: resolvedMessage,
  };
}

/** 构造内核可解析的 Responses SSE 终态失败帧（含 `[DONE]` 终止符）。 */
export function formatResponsesFailedSse(responseId: string, error: ResponsesErrorDetail): string {
  const event = {
    type: 'response.failed',
    response: {
      id: responseId,
      status: 'failed',
      error: {
        code: error.code,
        ...(error.type ? { type: error.type } : {}),
        message: error.message,
        ...(error.misalignment ? { misalignment: error.misalignment } : {}),
      },
    },
  };
  return `event: response.failed\ndata: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`;
}
