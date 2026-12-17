import { describe, expect, it } from 'vitest';

import {
  acceptsEventStream,
  extractResponsesError,
  formatResponsesFailedSse,
  mapResponsesHttpError,
  parseResponsesErrorBody,
  RESPONSES_UPSTREAM_DISCONNECTED_CODE,
} from '../src/responses.js';

describe('acceptsEventStream', () => {
  it('只接受显式且权重 > 0 的 text/event-stream', () => {
    expect(acceptsEventStream('text/event-stream')).toBe(true);
    expect(acceptsEventStream('application/json, Text/Event-Stream;q=0.5')).toBe(true);
    expect(acceptsEventStream(undefined)).toBe(false);
    expect(acceptsEventStream('*/*')).toBe(false);
    expect(acceptsEventStream('text/event-stream;q=0')).toBe(false);
    expect(acceptsEventStream('text/event-stream;Q=0.000')).toBe(false);
    expect(acceptsEventStream('application/json;note="a,text/event-stream,b"')).toBe(false);
  });
});

describe('mapResponsesHttpError', () => {
  it('400/422/413/流内 200 的上下文或请求体超限统一映射为 context_length_exceeded', () => {
    expect(
      mapResponsesHttpError(400, {
        error: {
          code: 'invalid_request_error',
          message:
            "This model's maximum context length is 128000 tokens. However, you requested 140000 tokens.",
        },
      }).code,
    ).toBe('context_length_exceeded');

    expect(
      mapResponsesHttpError(400, {
        error: { code: 'content_too_long', message: 'too long' },
      }).code,
    ).toBe('context_length_exceeded');

    expect(
      mapResponsesHttpError(422, {
        error: { message: 'Your input exceeds the context window of this model.' },
      }).code,
    ).toBe('context_length_exceeded');

    expect(mapResponsesHttpError(413, 'Payload Too Large').code).toBe('context_length_exceeded');

    expect(
      mapResponsesHttpError(200, {
        error: { code: 'context_length_exceeded', message: 'ctx exceeded' },
      }).code,
    ).toBe('context_length_exceeded');
  });

  it('单字段超长不是上下文满：不能触发整线程压缩，按普通请求错误不重试', () => {
    const mapped = mapResponsesHttpError(400, {
      error: {
        code: 'string_above_max_length',
        message: "Invalid 'input[3].content': string too long.",
      },
    });
    expect(mapped.code).not.toBe('context_length_exceeded');
    expect(mapped.code).toBe('invalid_prompt');
  });

  it('429 上的额度耗尽保持内核的不重试语义，不能被当成可退避的限流', () => {
    for (const code of [
      'insufficient_quota',
      'credit_balance_exhausted',
      'organization_spend_limit_exceeded',
      'project_spend_limit_exceeded',
    ]) {
      expect(mapResponsesHttpError(429, { error: { code, message: 'quota' } }).code).toBe(code);
    }
    expect(
      mapResponsesHttpError(429, {
        error: { code: 'organization_usage_limit_exceeded', message: 'limit' },
      }).code,
    ).toBe('insufficient_quota');
    expect(
      mapResponsesHttpError(429, {
        error: { type: 'usage_limit_reached', code: 'rate_limit_exceeded', message: 'limit' },
      }).code,
    ).toBe('insufficient_quota');
  });

  it('内核已有专门处理的策略与过载码原样透传，不被收成普通 invalid_prompt', () => {
    for (const code of [
      'bio_policy',
      'cyber_policy',
      'misalignment_policy_violation',
      'usage_not_included',
    ]) {
      expect(mapResponsesHttpError(400, { error: { code, message: 'blocked' } })).toMatchObject({
        code,
        message: 'blocked',
      });
    }
    expect(
      mapResponsesHttpError(503, { error: { code: 'server_is_overloaded', message: 'busy' } }).code,
    ).toBe('server_is_overloaded');
  });

  it('misalignment_policy_violation 连同详情一起进入 SSE 帧，内核才能展示具体违规内容', () => {
    const misalignment = { category: 'deception', confidence: 0.9 };
    const mapped = mapResponsesHttpError(400, {
      error: { code: 'misalignment_policy_violation', message: 'blocked', misalignment },
    });
    expect(mapped.misalignment).toEqual(misalignment);
    const frame = formatResponsesFailedSse('resp_m', mapped);
    const event = JSON.parse(frame.split('\n')[1]!.slice('data: '.length)) as {
      response: { error: { misalignment?: unknown } };
    };
    expect(event.response.error.misalignment).toEqual(misalignment);

    // 其它码不夹带这个字段，避免把无关的上游对象塞进内核
    expect(
      mapResponsesHttpError(400, { error: { code: 'bio_policy', message: 'x', misalignment } })
        .misalignment,
    ).toBeUndefined();
  });

  it('429 区分并发上限（立即报错保留中文）与上游限流（可退避重试并保留文案）', () => {
    const concurrent = mapResponsesHttpError(429, {
      error: {
        code: 'too_many_concurrent_requests',
        message: '当前并发对话请求过多，请等已有回合完成后再试。',
      },
    });
    expect(concurrent.code).toBe('invalid_prompt');
    expect(concurrent.message).toContain('并发对话请求过多');

    const rateLimited = mapResponsesHttpError(429, {
      error: { code: 'rate_limit_reached', message: 'Rate limit exceeded' },
    });
    expect(rateLimited.code).toBe('rate_limit_exceeded');
    expect(rateLimited.message).toBe('Rate limit exceeded');

    // 在途请求体总量超限不是上下文满，也不是可退避的限流：重试只会把大包再传一遍
    const inflight = mapResponsesHttpError(429, {
      error: {
        code: 'responses_inflight_limit',
        message: '当前同时处理的请求体已达上限，请稍后再试。',
      },
    });
    expect(inflight.code).toBe('invalid_prompt');
    expect(inflight.message).toContain('请求体已达上限');

    // 含 rate 字母组合的普通错误码（如 generate / federated / migrate）不得误判为限流
    expect(
      mapResponsesHttpError(401, {
        error: { code: 'generate_token_failed', message: '令牌签发失败' },
      }).code,
    ).toBe('invalid_prompt');
    expect(
      mapResponsesHttpError(403, {
        error: { code: 'federated_auth_required', message: '需要联合认证' },
      }).code,
    ).toBe('invalid_prompt');
    expect(
      mapResponsesHttpError(400, {
        error: { code: 'migrate_required', message: '需要迁移' },
      }).code,
    ).toBe('invalid_prompt');
  });

  it('402 额度不足映射为 invalid_prompt 以完整保留中文额度说明', () => {
    const quota = mapResponsesHttpError(402, {
      error: { code: 'quota_exhausted', message: '本月额度已用完，请联系管理员。' },
    });
    expect(quota.code).toBe('invalid_prompt');
    expect(quota.message).toContain('本月额度已用完');
  });

  it('模型密钥过期时提示换密钥，拒绝无效密钥时不回显上游返回的凭据', () => {
    const expired = mapResponsesHttpError(401, {
      error: { message: 'Your API key has expired. Create a new API key to continue.' },
    });
    expect(expired.code).toBe('invalid_prompt');
    expect(expired.message).toContain('密钥已过期');
    const invalid = mapResponsesHttpError(401, {
      error: { code: 'invalid_api_key', message: 'Incorrect API key provided: secret-placeholder' },
    });
    expect(invalid.message).toContain('密钥无效');
    expect(invalid.message).not.toContain('secret-placeholder');
  });

  it('401/403/404 永久错误映射为 invalid_prompt 并保留中文原因', () => {
    expect(
      mapResponsesHttpError(401, { error: { code: 'not_signed_in', message: '请先登录。' } }),
    ).toEqual({
      code: 'invalid_prompt',
      type: 'invalid_request_error',
      message: '请先登录。',
    });
    expect(
      mapResponsesHttpError(403, { error: { code: 'model_denied', message: '组织停用了该模型' } })
        .code,
    ).toBe('invalid_prompt');
    expect(
      mapResponsesHttpError(404, { error: { code: 'not-found', message: '没有这个模型' } }).code,
    ).toBe('invalid_prompt');
  });

  it('5xx 反代 HTML 错误页不向用户泄露 HTML 标签，映射到可重试的 upstream_disconnected', () => {
    const html = '<!DOCTYPE html><html><head><title>504 Gateway Time-out</title></head></html>';
    expect(extractResponsesError(parseResponsesErrorBody(html))).toEqual({});

    const mapped504 = mapResponsesHttpError(504, parseResponsesErrorBody(html));
    expect(mapped504.code).toBe(RESPONSES_UPSTREAM_DISCONNECTED_CODE);
    expect(mapped504.message).toContain('响应超时');
    expect(mapped504.message).not.toContain('<html');

    const mapped200InStream503 = mapResponsesHttpError(200, {
      error: { code: 503, message: 'Service Unavailable' },
    });
    expect(mapped200InStream503.code).toBe(RESPONSES_UPSTREAM_DISCONNECTED_CODE);
  });

  it('formatResponsesFailedSse 生成内核可解析的 response.failed 终态帧', () => {
    const frame = formatResponsesFailedSse('resp_1', {
      code: 'context_length_exceeded',
      type: 'invalid_request_error',
      message: '超限',
    });
    expect(frame).toContain('event: response.failed\n');
    expect(frame).toContain('"code":"context_length_exceeded"');
    expect(frame.endsWith('data: [DONE]\n\n')).toBe(true);
  });
});
