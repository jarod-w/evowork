/**
 * identity HTTP。零框架，理由与网关相同：企业私有部署包要最少依赖。
 *
 * 密码只出现在这里的请求体与 WEB 表单里，不写日志。
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import {
  acceptsEventStream,
  bearer,
  formatResponsesFailedSse,
  mapResponsesHttpError,
  OPENAI_BASE_URL,
  openAiResponsesBody,
  meteringDayUtc,
  parseMeteringDay,
  parseResponsesErrorBody,
  verifyAccessToken,
  type ResponsesErrorDetail,
} from '@evowork/account';
import { errorFields, type Logger } from '@evowork/logging';
import {
  createMasterKeyProvider,
  createSensitiveStage,
  encodeSensitiveSummaryHeader,
  SENSITIVE_SUMMARY_HEADER,
  type SensitiveStatsIncrement,
  type StreamRestorer,
} from '@evowork/sensitive';

import {
  chatCompletionsTargetUrl,
  prefersChatCompletions,
  relayChatAsResponses,
  responsesTargetUrl,
  responsesToChatRequest,
} from './chat-adapter.js';
import {
  IdentityError,
  inferHostedModelKind,
  type HostedModelKind,
  type Identity,
  type InviteCodeRedeemUndo,
} from './service.js';
import { handleHostedImageHttp, handleHostedVideoHttp } from './media-proxy.js';
import { gatewayHeaders, prepareSkillRequest } from './conversation-skill.js';
import { newId } from './ids.js';
import { MailDeliveryError, withMailDelivery } from './mailer.js';
import { PasswordBusyError } from './password.js';
import { clientIp, createRateLimiter, type RateLimiter, type RateLimitRule } from './rate-limit.js';
import { assertUpstreamSafe, validateUpstreamUrlStatic, type DnsResolver } from './ssrf.js';
import type { Es256KeyPair } from '@evowork/account';
import { toJwks } from '@evowork/account';

export interface IdentityRateLimits {
  readonly auth?: RateLimitRule;
  readonly mail?: RateLimitRule;
  readonly login?: RateLimitRule;
  readonly token?: RateLimitRule;
}

// During an explicit managed-client rollout, ordinary desktops keep the regular route.
// Never downgrade a request with a receipt (including empty or invalid receipts).
export function hasAuditMetadata(raw: Record<string, unknown>): boolean {
  const meta = raw.client_metadata;
  if (!meta || typeof meta !== 'object') return false;
  const turn = (meta as Record<string, unknown>)['x-codex-turn-metadata'];
  if (turn === undefined) return false;
  if (typeof turn !== 'string') return true;
  try {
    const value: unknown = JSON.parse(turn);
    return !value || typeof value !== 'object' || Object.hasOwn(value, 'evowork_audit');
  } catch {
    return true;
  }
}

export interface IdentityServerOptions {
  readonly auditGateway?: {
    origin: string;
    gatewayToken?: string;
    managedClientsOnly?: boolean;
    tenants: ReadonlySet<string>;
    reader?: { port: number; token: string };
  };
  readonly shareInternal?: { origin: string; token: string } | undefined;
  readonly identity: Identity;
  readonly keys: Es256KeyPair;
  readonly logger?: Logger;
  readonly internalToken?: string | undefined;
  readonly webOrigin?: string | undefined;
  readonly rateLimiter?: RateLimiter | false | undefined;
  readonly rateLimits?: IdentityRateLimits | undefined;
  /** 仅限本地调试/单测显式开启；生产默认 false，阻断内网/环回/元数据 SSRF。 */
  readonly allowPrivateUpstreams?: boolean | undefined;
  readonly dnsResolve?: DnsResolver | undefined;
  /** 单用户同时进行中的 /v1/responses 流式请求上限（默认 8；设为 0 关闭）。 */
  readonly maxConcurrentResponsesPerUser?: number | undefined;
  /** /v1/responses 请求体上限字节数（默认 64MB，与本机网关一致）。 */
  readonly maxResponsesBodyBytes?: number | undefined;
  /**
   * 所有用户在途 `/v1/responses` 原始请求体之和的上限（默认 128MB；设为 0 关闭）。
   * 超限按「稍后再试」拒绝，不标成上下文已满。见 #32。
   */
  readonly maxInflightResponsesBytes?: number | undefined;
  /** 读取上游 4xx/5xx 错误体的上限时间（默认 15s，防慢流占死并发槽位）。 */
  readonly errorBodyTimeoutMs?: number | undefined;
}

const IMAGE_PROVIDERS = new Set(['ark-seedream', 'openai-images']);
const VIDEO_PROVIDERS = new Set(['ark-seedance']);

const DEFAULT_MAX_CONCURRENT_RESPONSES = 8;

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

/** 普通 JSON 接口（登录、注册、管理端）的默认请求体上限，防止 OOM DoS。 */
const DEFAULT_JSON_LIMIT = 64 * 1024;
/** 托管模型转发请求体上限（64MB，与本机网关一致，允许较长上下文 / 多模态图文输入）。 */
const RESPONSES_JSON_LIMIT = 64 * 1024 * 1024;
/** Responses 超限时额外允许 O(1) 内存排空的窗口，避免本机网关 `fetch` 转发大包时收到 `write EPIPE`。 */
const RESPONSES_DRAIN_OVERHEAD_BYTES = 64 * 1024 * 1024;
/**
 * 全部在途 `/v1/responses` 原始请求体之和（#32）。默认两个满额请求。
 * 解析副本和发给上游的字符串在回合结束前都还在，所以名额要留到请求结束。
 */
const DEFAULT_MAX_INFLIGHT_RESPONSES_BYTES = 128 * 1024 * 1024;
const INFLIGHT_BODY_LIMIT_MESSAGE = '当前同时处理的请求体已达上限，请稍后再试。';

/** 进程内的在途请求体字节账。`limit <= 0` 关闭，不记账。 */
class InflightResponsesBytes {
  private used = 0;

  constructor(private readonly limit: number) {}

  tryAdd(n: number): boolean {
    if (this.limit <= 0) return true;
    if (n < 0 || this.used + n > this.limit) return false;
    this.used += n;
    return true;
  }

  release(n: number): void {
    if (this.limit <= 0 || n <= 0) return;
    this.used = Math.max(0, this.used - n);
  }
}

const DEFAULT_RATE_LIMITS: Required<IdentityRateLimits> = {
  auth: { limit: 30, windowMs: 15 * 60 * 1000 },
  mail: { limit: 60, windowMs: 15 * 60 * 1000 },
  login: { limit: 60, windowMs: 15 * 60 * 1000 },
  token: { limit: 60, windowMs: 15 * 60 * 1000 },
};

class HttpBodyError extends Error {
  override readonly name = 'HttpBodyError';
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** 等上游响应头的上限。见 `proxyResponses` 里为什么只盖"等头"这一段。 */
const UPSTREAM_HEADERS_TIMEOUT_MS = 300_000;

/** 「测试连接」等上游的上限。拉一份模型清单该是秒级的事。 */
const PROBE_TIMEOUT_MS = 15_000;

/** 非流式响应最多缓冲多少 —— 用量要从里面取，但不能无上限地吃内存。 */
const MAX_BUFFERED_BYTES = 1024 * 1024;
/** 上游 4xx/5xx 错误体读取上限（64KB，避免超大 HTML/错误页撑爆内存）。 */
const MAX_ERROR_BODY_BYTES = 64 * 1024;
/** 上游错误体默认读取总超时（15 秒）。 */
const DEFAULT_ERROR_BODY_TIMEOUT_MS = 15_000;

interface RelayUsage {
  readonly cached?: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
}

/**
 * 把上游的响应**边收边写**给下游，顺便把用量摘出来。
 *
 * 用量在流式响应里只出现在最后那条 `response.completed` 上，所以这里逐帧扫 ——
 * 扫的是**结构**（`data:` 行里的 `response.usage`），正文一个字都不留、也不进日志（Q14）。
 */
export async function relayUpstream(
  upstream: Response,
  res: ServerResponse,
  contentType: string,
  restorer?: StreamRestorer,
): Promise<RelayUsage> {
  const body = upstream.body;
  if (!body) return { tokensIn: 0, tokensOut: 0 };

  if (!contentType.includes('text/event-stream')) {
    // 非流式（多半是错误体）：小、且用量在整份 JSON 里；若有仿真映射则整包还原后写出
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
      const buf = Buffer.from(chunk);
      size += buf.length;
      if (size <= MAX_BUFFERED_BYTES) chunks.push(buf);
      if (!restorer) res.write(buf);
    }
    const rawText = Buffer.concat(chunks).toString('utf8');
    if (restorer) {
      const restored = restorer.restoreText(rawText);
      res.write(Buffer.from(restored, 'utf8'));
      return usageFromJson(restored);
    }
    return usageFromJson(rawText);
  }

  let usage: RelayUsage = { tokensIn: 0, tokensOut: 0 };
  if (!restorer) {
    // 无命中 / 保护关闭时的零开销字节直通快路径
    let pending = '';
    const decoder = new TextDecoder();
    for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
      res.write(Buffer.from(chunk));
      pending += decoder.decode(chunk, { stream: true });
      let cut = pending.indexOf('\n');
      while (cut >= 0) {
        const line = pending.slice(0, cut).trim();
        pending = pending.slice(cut + 1);
        cut = pending.indexOf('\n');
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '' || payload === '[DONE]') continue;
        const found = usageFromJson(payload);
        // 最后一条带用量的帧说了算（`response.completed`）
        if (found.tokensIn > 0 || found.tokensOut > 0) usage = found;
      }
    }
    return usage;
  }

  // 有仿真映射时：按完整 SSE 帧解析 → 流式还原 → 重序列化写出并提取用量（26 §7.5）
  let pending = '';
  const decoder = new TextDecoder();

  const emitRestoredEvents = (events: readonly Record<string, unknown>[]): void => {
    for (const ev of events) {
      const serialized = JSON.stringify(ev);
      const found = usageFromJson(serialized);
      if (found.tokensIn > 0 || found.tokensOut > 0) usage = found;
      const evType = typeof ev.type === 'string' ? ev.type : undefined;
      if (evType) {
        res.write(`event: ${evType}\ndata: ${serialized}\n\n`);
      } else {
        res.write(`data: ${serialized}\n\n`);
      }
    }
  };

  const processFrame = (frame: string): void => {
    if (frame.trim() === '') return;
    const lines = frame.split(/\r?\n/);
    const dataLines: string[] = [];
    let hasNonComment = false;
    for (const line of lines) {
      if (line.startsWith(':')) continue;
      hasNonComment = true;
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }
    if (!hasNonComment) {
      res.write(`${frame}\n\n`);
      return;
    }
    if (dataLines.length === 0) {
      res.write(`${frame}\n\n`);
      return;
    }
    const payload = dataLines.join('\n').trim();
    if (payload === '' || payload === '[DONE]') {
      res.write(`${frame}\n\n`);
      return;
    }
    try {
      const parsed = JSON.parse(payload) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        emitRestoredEvents(restorer.processEvent(parsed as Record<string, unknown>));
        return;
      }
    } catch {
      // 非 JSON data 帧按文本还原后原样透传
    }
    const restoredPayload = restorer.restoreText(payload);
    res.write(`data: ${restoredPayload}\n\n`);
  };

  const drainFrames = (flushAll: boolean): void => {
    const sepRe = /\r?\n\r?\n/;
    let match = sepRe.exec(pending);
    while (match !== null) {
      const frame = pending.slice(0, match.index);
      pending = pending.slice(match.index + match[0].length);
      processFrame(frame);
      match = sepRe.exec(pending);
    }
    if (flushAll && pending.trim() !== '') {
      const tail = pending;
      pending = '';
      processFrame(tail);
    }
  };

  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(chunk, { stream: true });
    drainFrames(false);
  }
  pending += decoder.decode();
  drainFrames(true);
  emitRestoredEvents(restorer.flush());
  return usage;
}

/** 从一份 JSON（整份响应，或一帧 SSE）里取用量。取不到就是 0。 */
function usageFromJson(text: string): RelayUsage {
  try {
    const decoded = JSON.parse(text) as {
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        input_tokens_details?: { cached_tokens?: number };
      };
      response?: {
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          input_tokens_details?: { cached_tokens?: number };
        };
      };
    };
    const usage = decoded.response?.usage ?? decoded.usage;
    return {
      cached: usage?.input_tokens_details?.cached_tokens ?? 0,
      tokensIn: usage?.input_tokens ?? 0,
      tokensOut: usage?.output_tokens ?? 0,
    };
  } catch {
    return { tokensIn: 0, tokensOut: 0 };
  }
}

export function createIdentityServer(options: IdentityServerOptions): Server {
  const { identity, keys, logger } = options;
  const limiter =
    options.rateLimiter === false ? undefined : (options.rateLimiter ?? createRateLimiter());
  const rateRules: Required<IdentityRateLimits> = {
    auth: options.rateLimits?.auth ?? DEFAULT_RATE_LIMITS.auth,
    mail: options.rateLimits?.mail ?? DEFAULT_RATE_LIMITS.mail,
    login: options.rateLimits?.login ?? options.rateLimits?.auth ?? DEFAULT_RATE_LIMITS.login,
    token: options.rateLimits?.token ?? DEFAULT_RATE_LIMITS.token,
  };
  const cookieSecure = options.webOrigin?.startsWith('https://') ? '; Secure' : '';
  const allowPrivateUpstreams = options.allowPrivateUpstreams === true;
  const maxConcurrentResponses =
    options.maxConcurrentResponsesPerUser ?? DEFAULT_MAX_CONCURRENT_RESPONSES;
  const responsesJsonLimit = options.maxResponsesBodyBytes ?? RESPONSES_JSON_LIMIT;
  const inflightBodyBytes = new InflightResponsesBytes(
    options.maxInflightResponsesBytes ?? DEFAULT_MAX_INFLIGHT_RESPONSES_BYTES,
  );
  const errorBodyTimeoutMs = options.errorBodyTimeoutMs ?? DEFAULT_ERROR_BODY_TIMEOUT_MS;
  const activeResponses = new Map<string, number>();
  const expectedWebOrigin = (() => {
    if (!options.webOrigin) return undefined;
    try {
      return new URL(options.webOrigin).origin;
    } catch {
      return undefined;
    }
  })();

  function checkInternalToken(req: IncomingMessage): boolean {
    if (!options.internalToken) return false;
    const raw = req.headers['x-evowork-internal'];
    const provided = Array.isArray(raw) ? raw[0] : raw;
    if (!provided) return false;
    const left = createHash('sha256').update(provided).digest();
    const right = createHash('sha256').update(options.internalToken).digest();
    return timingSafeEqual(left, right);
  }

  /**
   * 仅对走 Cookie 会话认证的写操作做 CSRF 防护（Bearer JWT 不由浏览器自动附带，天然免疫 CSRF）。
   * 要求 `Content-Type: application/json`，并在配置了 `webOrigin` 时严格校验 `Origin` / `Referer` 源。
   */
  function checkCookieCsrf(req: IncomingMessage, res: ServerResponse): boolean {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      json(res, 403, { error: { message: '跨源或非 JSON 请求被拒绝', code: 'csrf-rejected' } });
      return false;
    }
    if (expectedWebOrigin) {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      let callerOrigin = origin;
      if (!callerOrigin && typeof req.headers.referer === 'string') {
        try {
          callerOrigin = new URL(req.headers.referer).origin;
        } catch {
          callerOrigin = undefined;
        }
      }
      if (callerOrigin !== expectedWebOrigin) {
        json(res, 403, { error: { message: '跨源请求被拒绝', code: 'csrf-rejected' } });
        return false;
      }
    }
    return true;
  }

  function sessionCookieValue(value: string, maxAge?: number): string {
    const age = maxAge !== undefined ? `; Max-Age=${maxAge}` : '';
    return `session=${value}; Path=/${age}; HttpOnly; SameSite=Lax${cookieSecure}`;
  }

  function rawSessionCookie(req: IncomingMessage): string | undefined {
    const cookie = req.headers.cookie ?? '';
    const match = /(?:^|; )session=([^;]+)/.exec(cookie);
    return match?.[1];
  }

  function enforceRateLimit(
    req: IncomingMessage,
    res: ServerResponse,
    bucket: string,
    rule: RateLimitRule,
    mailbox?: string,
  ): boolean {
    if (!limiter) return true;
    const ip = clientIp(req);
    // Match requireMailbox normalization without storing plaintext email in limiter keys.
    const key = mailbox
      ? ip + ':' + createHash('sha256').update(mailbox.trim().toLowerCase()).digest('hex')
      : ip;
    const result = limiter.hit(bucket, key, rule);
    if (result.ok) return true;
    res.setHeader('retry-after', String(result.retryAfterSec));
    json(res, 429, { error: { message: '请求过于频繁，请稍后再试。', code: 'rate-limited' } });
    return false;
  }

  const sensitiveStage = createSensitiveStage({
    policyProvider: {
      getPolicy: (tenant) => identity.internalSensitivePolicy(tenant),
    },
    keyProvider: createMasterKeyProvider(identity.sensitiveMasterKey()),
    onStats: (tenant, increments) => {
      identity.recordSensitiveStats(tenant, increments);
    },
    onError: ({ tenant, failMode, error }) => {
      logger?.warn('identity.sensitive.error', {
        tenantId: tenant,
        sensitiveAction: failMode === 'open' ? 'fail_open' : 'fail_closed',
        ...errorFields(error),
      });
    },
  });

  return createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => {
      if (req.aborted || res.destroyed) return;
      logger?.error('identity.http.unhandled', errorFields(err));
      if (!res.headersSent) {
        res.writeHead(500, JSON_HEADERS);
        res.end(JSON.stringify({ error: { message: '内部错误', code: 'internal' } }));
      } else {
        res.end();
      }
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    cors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/readyz')) {
      json(res, 200, { ok: true });
      return;
    }
    if (
      req.method === 'GET' &&
      (url.pathname === '/v1/jwks' || url.pathname === '/.well-known/jwks.json')
    ) {
      json(res, 200, toJwks(keys));
      return;
    }

    try {
      await route(req, res, url);
    } catch (err) {
      if (err instanceof HttpBodyError) {
        if (!req.complete) res.setHeader('connection', 'close');
        json(res, err.status, { error: { message: err.message, code: err.code } });
        return;
      }
      if (err instanceof PasswordBusyError) {
        res.setHeader('retry-after', '2');
        json(res, 503, { error: { message: err.message, code: 'busy' } });
        return;
      }
      if (err instanceof MailDeliveryError) {
        json(res, 503, { error: { message: err.message, code: 'mail-unavailable' } });
        return;
      }
      if (err instanceof IdentityError) {
        json(res, statusOf(err.code), { error: { message: err.message, code: err.code } });
        return;
      }
      throw err;
    }
  }

  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const path = url.pathname;

    if (req.method === 'POST' && path === '/v1/signup') {
      if (!enforceRateLimit(req, res, 'signup', rateRules.mail)) return;
      const body = await readJson(req);
      const email = str(body.email);
      const password = str(body.password);
      if (!email || !password) {
        json(res, 400, { error: { message: '需要邮箱和密码', code: 'bad-request' } });
        return;
      }
      const continuation = str(body.continuation);
      const out = await withMailDelivery(() =>
        identity.signupAsync({ email, password, ...(continuation ? { continuation } : {}) }),
      );
      json(res, 201, { userId: out.userId });
      return;
    }

    if (req.method === 'POST' && path === '/v1/resend-verification') {
      if (!enforceRateLimit(req, res, 'resend-verification', rateRules.mail)) return;
      const body = await readJson(req);
      await withMailDelivery(() =>
        identity.resendVerification(str(body.email) ?? '', str(body.continuation)),
      );
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/verify-email') {
      if (!enforceRateLimit(req, res, 'verify-email', rateRules.auth)) return;
      const token = str((await readJson(req)).token);
      if (!token) {
        json(res, 400, { error: { message: '需要 token', code: 'bad-request' } });
        return;
      }
      identity.verifyEmail(token);
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/login') {
      if (!enforceRateLimit(req, res, 'login', rateRules.login)) return;
      const body = await readJson(req);
      const identifier = str(body.identifier) ?? str(body.email);
      const password = str(body.password);
      const deviceId = str(body.deviceId) ?? newId('web');
      if (!identifier || !password) {
        json(res, 400, { error: { message: '需要账号和密码', code: 'bad-request' } });
        return;
      }
      const deviceName = str(body.deviceName);
      const platform = str(body.platform);
      const out = await identity.loginAsync({
        identifier,
        password,
        deviceId,
        ...(deviceName ? { deviceName } : {}),
        ...(platform ? { platform } : {}),
      });
      const session = identity.createSession(out.userId);
      res.setHeader('set-cookie', sessionCookieValue(session));
      json(res, 200, {
        accessToken: out.accessToken,
        refreshToken: out.refreshToken,
        mustChangePassword: out.mustChangePassword,
        role: out.role,
        tenantId: out.tenantId,
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/logout') {
      const sessionId = rawSessionCookie(req);
      if (sessionId) identity.revokeSession(sessionId);
      const body = await readJson(req);
      const refreshToken = str(body.refreshToken) ?? str(body.refresh_token);
      if (refreshToken) identity.revokeRefreshToken(refreshToken);
      res.setHeader('set-cookie', sessionCookieValue('', 0));
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/forgot-password') {
      if (!enforceRateLimit(req, res, 'forgot-password', rateRules.mail)) return;
      const body = await readJson(req);
      const email = str(body.email);
      if (email)
        await withMailDelivery(() => identity.requestPasswordReset(email, str(body.continuation)));
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/reset-password') {
      if (!enforceRateLimit(req, res, 'reset-password', rateRules.auth)) return;
      const body = await readJson(req);
      const token = str(body.token);
      const password = str(body.password);
      if (!token || !password) {
        json(res, 400, { error: { message: '需要 token 和新密码', code: 'bad-request' } });
        return;
      }
      await identity.resetPasswordAsync(token, password);
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/oauth/token') {
      if (!enforceRateLimit(req, res, 'oauth-token', rateRules.token)) return;
      const body = await readJson(req);
      const grant = str(body.grant_type);
      if (grant === 'authorization_code') {
        const code = str(body.code);
        const verifier = str(body.code_verifier);
        const redirectUri = str(body.redirect_uri);
        const deviceId = str(body.device_id);
        if (!code || !verifier || !redirectUri || !deviceId) {
          json(res, 400, { error: { message: '缺少 PKCE 字段', code: 'bad-request' } });
          return;
        }
        json(res, 200, identity.exchangeCode({ code, verifier, redirectUri, deviceId }));
        return;
      }
      if (grant === 'refresh_token') {
        const refresh = str(body.refresh_token);
        if (!refresh) {
          json(res, 400, { error: { message: '缺少 refresh_token', code: 'bad-request' } });
          return;
        }
        json(res, 200, identity.refresh(refresh));
        return;
      }
      json(res, 400, { error: { message: '不支持的 grant_type', code: 'bad-request' } });
      return;
    }

    if (req.method === 'GET' && path === '/v1/oauth/authorize') {
      // 拒绝仅靠 SameSite=Lax Cookie 的顶级 GET 静默签发授权码，防止跨站登录 CSRF
      const auth = actorFrom(req);
      if (!auth || auth.authKind !== 'bearer') {
        json(res, 401, { error: { message: '请先登录', code: 'unauthorized' } });
        return;
      }
      const challenge = url.searchParams.get('code_challenge') ?? '';
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      const deviceId = url.searchParams.get('device_id') ?? '';
      const state = url.searchParams.get('state') ?? '';
      const { code } = identity.startAuthorize({
        userId: auth.sub,
        deviceId,
        challenge,
        redirectUri,
      });
      const next = new URL(redirectUri);
      next.searchParams.set('code', code);
      if (state) next.searchParams.set('state', state);
      res.writeHead(302, { location: next.toString() });
      res.end();
      return;
    }

    if (req.method === 'POST' && path === '/v1/oauth/authorize') {
      const auth = actorFrom(req);
      if (!auth) {
        json(res, 401, { error: { message: '请先登录', code: 'unauthorized' } });
        return;
      }
      if (auth.authKind === 'cookie' && !checkCookieCsrf(req, res)) return;
      const body = await readJson(req);
      const challenge = str(body.code_challenge);
      const redirectUri = str(body.redirect_uri);
      const deviceId = str(body.device_id);
      if (!challenge || !redirectUri || !deviceId) {
        json(res, 400, { error: { message: '缺少 PKCE 字段', code: 'bad-request' } });
        return;
      }
      json(
        res,
        200,
        identity.startAuthorize({ userId: auth.sub, deviceId, challenge, redirectUri }),
      );
      return;
    }

    if (req.method === 'GET' && path === '/v1/internal/upstream') {
      if (!checkInternalToken(req)) {
        json(res, 401, { error: { message: '鉴权失败', code: 'unauthorized' } });
        return;
      }
      const tenant = url.searchParams.get('tenant') ?? '';
      const model = url.searchParams.get('model') ?? '';
      const up = identity.internalUpstream(tenant, model);
      if (!up) {
        json(res, 404, { error: { message: '没有这个模型', code: 'not-found' } });
        return;
      }
      json(res, 200, up);
      return;
    }

    if (req.method === 'GET' && path === '/v1/internal/sensitive-policy') {
      if (!checkInternalToken(req)) {
        json(res, 401, { error: { message: '鉴权失败', code: 'unauthorized' } });
        return;
      }
      const tenant = url.searchParams.get('tenant') ?? '';
      if (!tenant) {
        json(res, 400, { error: { message: '需要 tenant', code: 'bad-request' } });
        return;
      }
      const policy = identity.internalSensitivePolicy(tenant) ?? null;
      json(res, 200, { policy });
      return;
    }

    if (req.method === 'POST' && path === '/v1/internal/sensitive-stats') {
      if (!checkInternalToken(req)) {
        json(res, 401, { error: { message: '鉴权失败', code: 'unauthorized' } });
        return;
      }
      const body = await readJson(req);
      const tenant = str(body.tenant);
      const rawItems = Array.isArray(body.increments) ? body.increments : undefined;
      if (!tenant || !rawItems) {
        json(res, 400, { error: { message: '需要 tenant 与 increments', code: 'bad-request' } });
        return;
      }
      const increments: SensitiveStatsIncrement[] = [];
      for (const item of rawItems) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const r = item as Record<string, unknown>;
        if (
          typeof r.policyVersion === 'number' &&
          typeof r.category === 'string' &&
          typeof r.action === 'string' &&
          typeof r.count === 'number'
        ) {
          increments.push({
            policyVersion: r.policyVersion,
            category: r.category,
            action: r.action as SensitiveStatsIncrement['action'],
            count: r.count,
          });
        }
      }
      identity.recordSensitiveStats(tenant, increments);
      json(res, 200, { ok: true });
      return;
    }

    // 邀请页在收件人登录之前就要渲染，所以这两条**不鉴权**，只认 token。
    // 它们不读 session、不带 authorization —— 和分享页同一条理由（11 §13.10 C 第 1 条）。
    if (req.method === 'GET' && path === '/v1/invite') {
      const token = url.searchParams.get('token') ?? '';
      if (!token) {
        json(res, 400, { error: { message: '需要 token', code: 'bad-request' } });
        return;
      }
      json(res, 200, identity.inviteInfo(token));
      return;
    }

    if (req.method === 'POST' && path === '/v1/invite/accept') {
      if (!enforceRateLimit(req, res, 'invite-accept', rateRules.auth)) return;
      const body = await readJson(req);
      const token = str(body.token);
      const password = str(body.password);
      if (!token) {
        json(res, 400, { error: { message: '需要 token', code: 'bad-request' } });
        return;
      }
      await identity.acceptInviteAsync(token, password);
      json(res, 200, { ok: true });
      return;
    }

    // 邀请码同样在客户登录前使用，不读 session。码放在请求体里，不进 URL。
    if (req.method === 'POST' && path === '/v1/invite-code/preview') {
      if (!enforceRateLimit(req, res, 'invite-code-preview', rateRules.auth)) return;
      const code = str((await readJson(req)).code);
      if (!code) {
        json(res, 400, { error: { message: '需要邀请码', code: 'bad-request' } });
        return;
      }
      json(res, 200, identity.inviteCodeInfo(code));
      return;
    }

    if (req.method === 'POST' && path === '/v1/invite-code/redeem') {
      const body = await readJson(req);
      const code = str(body.code);
      const email = str(body.email);
      if (!enforceRateLimit(req, res, 'invite-code-redeem', rateRules.mail, email)) return;
      const password = str(body.password);
      if (!code || !email) {
        json(res, 400, { error: { message: '需要邀请码和邮箱', code: 'bad-request' } });
        return;
      }
      const continuation = str(body.continuation);
      let undo: InviteCodeRedeemUndo | undefined;
      try {
        const out = await withMailDelivery(async () => {
          const result = await identity.redeemInviteCodeAsync({
            code,
            email,
            ...(continuation ? { continuation } : {}),
            ...(password ? { password } : {}),
          });
          undo = result.undo;
          return result;
        });
        json(res, 200, { status: out.status });
      } catch (err) {
        if (err instanceof MailDeliveryError && undo) identity.rollbackCodeRedeem(undo);
        throw err;
      }
      return;
    }

    const actor = actorFrom(req);
    if (!actor) {
      if (req.method === 'POST' && path === '/v1/responses') {
        writeResponsesError(req, res, 401, 'unauthorized', '登录凭据已失效，请重新登录后再试。');
        return;
      }
      json(res, 401, { error: { message: '鉴权失败', code: 'unauthorized' } });
      return;
    }
    if (actor.authKind === 'cookie' && !checkCookieCsrf(req, res)) return;

    if (req.method === 'GET' && path === '/v1/me') {
      json(res, 200, identity.me(actor.sub));
      return;
    }

    if (req.method === 'POST' && path === '/v1/password') {
      if (!enforceRateLimit(req, res, 'password', rateRules.auth)) return;
      const body = await readJson(req);
      const current = str(body.current);
      const next = str(body.next);
      if (!current || !next) {
        json(res, 400, { error: { message: '需要当前密码和新密码', code: 'bad-request' } });
        return;
      }
      const hadCookie = rawSessionCookie(req) !== undefined;
      await identity.changePasswordAsync(actor.sub, current, next);
      if (hadCookie) {
        const rotatedSession = identity.createSession(actor.sub);
        res.setHeader('set-cookie', sessionCookieValue(rotatedSession));
      }
      const rotated = actor.deviceId
        ? identity.rotateSessionTokens(actor.sub, actor.deviceId)
        : undefined;
      json(res, 200, { ok: true, ...(rotated ?? {}) });
      return;
    }

    if (req.method === 'GET' && path === '/v1/devices') {
      json(res, 200, { devices: identity.listDevices(actor.sub) });
      return;
    }

    if (req.method === 'POST' && path === '/v1/devices/revoke') {
      const deviceId = str((await readJson(req)).deviceId);
      if (!deviceId) {
        json(res, 400, { error: { message: '需要 deviceId', code: 'bad-request' } });
        return;
      }
      identity.revokeDevice(actor.sub, deviceId);
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && path === '/v1/devices/revoke-others') {
      const keep = str((await readJson(req)).keepDeviceId) ?? actor.deviceId;
      json(res, 200, identity.revokeOtherDevices(actor.sub, keep));
      return;
    }

    if (req.method === 'GET' && path === '/v1/alerts') {
      json(res, 200, { warnOptOut: identity.warnOptOut(actor.sub) });
      return;
    }

    if (req.method === 'POST' && path === '/v1/alerts') {
      const optOut = (await readJson(req)).warnOptOut === true;
      identity.setWarnOptOut(actor.sub, optOut);
      json(res, 200, { warnOptOut: optOut });
      return;
    }

    if (req.method === 'POST' && path === '/v1/account/delete') {
      if (!enforceRateLimit(req, res, 'account-delete', rateRules.auth)) return;
      const password = str((await readJson(req)).password);
      if (!password) {
        json(res, 400, { error: { message: '注销需要再输入一次密码', code: 'bad-request' } });
        return;
      }
      await identity.deleteAccountAsync(actor.sub, password);
      if (options.shareInternal) {
        try {
          await fetch(
            new URL(
              `/v1/internal/owner/${encodeURIComponent(actor.sub)}`,
              options.shareInternal.origin,
            ),
            {
              method: 'DELETE',
              redirect: 'error',
              signal: AbortSignal.timeout(10_000),
              headers: { 'x-evowork-internal': options.shareInternal.token },
            },
          );
        } catch (err) {
          logger?.warn('identity.account_delete.share_cleanup_failed', errorFields(err));
        }
      }
      res.setHeader('set-cookie', sessionCookieValue('', 0));
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && path === '/v1/catalog') {
      if (actor.tenant === 'none') {
        json(res, 200, { data: [] });
        return;
      }
      const sensitiveProtection = identity.sensitiveSummary(actor.tenant);
      json(res, 200, {
        data: identity.publicCatalog(actor.tenant),
        ...(sensitiveProtection ? { sensitiveProtection } : {}),
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/metering') {
      const parsed = parseMeteringDay(await readJson(req));
      if (!parsed) {
        json(res, 400, { error: { message: '计量载荷不合法', code: 'bad-request' } });
        return;
      }
      if (actor.tenant === 'none' || parsed.tenant !== actor.tenant) {
        json(res, 403, { error: { message: '不能上报其他租户的计量数据', code: 'forbidden' } });
        return;
      }
      identity.recordMetering(parsed);
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && path === '/v1/quota') {
      json(res, 200, identity.quota(actor.sub) ?? { used: 0, limit: 0, quotaClass: 'default' });
      return;
    }

    if (req.method === 'GET' && path === '/v1/policy-pack') {
      if (actor.tenant === 'none') {
        json(res, 200, { pack: null });
        return;
      }
      const pack = identity.currentPolicyPack(actor.tenant) ?? null;
      // 生效面（11 §13.10 B'）：下发是拉取不是推送，所以只有这一刻知道它到了哪台机器。
      if (actor.deviceId) {
        identity.markPolicyPulled(
          actor.deviceId,
          identity.currentPolicyPackId(actor.tenant),
          actor.sub,
        );
      }
      json(res, 200, { pack });
      return;
    }

    if (req.method === 'POST' && path === '/enterprise/v1/audit/events') {
      const audit = options.auditGateway;
      if (
        !audit?.tenants.has(actor.tenant) ||
        !bearer(req.headers.authorization) ||
        !identity.checkHostedAccess(actor.sub, actor.tenant, actor.deviceId).ok
      ) {
        json(res, 403, { error: { code: 'audit_not_enabled' } });
        return;
      }
      const upstream = await fetch(new URL(path, audit.origin), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          authorization: req.headers.authorization!,
          'content-type': 'application/json',
          ...gatewayHeaders(audit.gatewayToken),
        },
        body: JSON.stringify(await readJson(req, 768 * 1024)),
      });
      res.writeHead(upstream.status, JSON_HEADERS);
      res.end(await upstream.text());
      return;
    }

    if (req.method === 'POST' && path === '/v1/responses') {
      await proxyResponses(req, res, actor);
      return;
    }

    if (
      (req.method === 'GET' && path === '/v1/evowork/image-models') ||
      (req.method === 'POST' && path === '/v1/evowork/image-operations')
    ) {
      await handleHostedImageHttp(req, res, path, {
        identity,
        actor,
        allowPrivateUpstreams,
        dnsResolve: options.dnsResolve,
        logger,
      });
      return;
    }

    if (
      path === '/v1/evowork/video-models' ||
      path === '/v1/evowork/video-operations' ||
      path.startsWith('/v1/evowork/video-operations/')
    ) {
      await handleHostedVideoHttp(req, res, path, {
        identity,
        actor,
        allowPrivateUpstreams,
        dnsResolve: options.dnsResolve,
        logger,
      });
      return;
    }

    if (path.startsWith('/v1/admin/')) {
      const me = identity.me(actor.sub);
      if (me.role !== 'admin') {
        json(res, 403, { error: { message: '需要管理员', code: 'forbidden' } });
        return;
      }
      if (me.mustChangePassword) {
        json(res, 403, {
          error: { message: '请先修改引导密码。', code: 'must-change-password' },
        });
        return;
      }
      const operation = /^\/v1\/admin\/conversations\/(search|read|extract|history)$/.exec(
        path,
      )?.[1];
      if (req.method === 'POST' && operation) {
        res.setHeader('cache-control', 'no-store');
        if (
          actor.authKind !== 'bearer' ||
          me.tenantId !== actor.tenant ||
          !identity.checkHostedAccess(actor.sub, actor.tenant, actor.deviceId).ok
        ) {
          json(res, 403, {
            error: { code: 'forbidden', message: '请使用当前租户的有效管理员账号重新登录。' },
          });
          return;
        }
        const audit = options.auditGateway;
        if (!audit?.reader || !audit.tenants.has(actor.tenant)) {
          json(res, 403, {
            error: {
              code: 'audit-disabled',
              message: '本租户未开启企业对话审计或调阅服务。开启前的对话无法补查。',
            },
          });
          return;
        }
        const extract = operation === 'extract';
        const query = await readJson(req, extract ? 128 * 1024 : 8192);
        const model = str(query.model) ?? '';
        const material = str(query.material) ?? '';
        const extractModel = model ? identity.hostedModelConfig(actor.tenant, model) : undefined;
        if (
          extract &&
          (query.confirmed !== true ||
            !material.trim() ||
            material.length > 30000 ||
            !model ||
            !extractModel ||
            extractModel.kind !== 'text')
        ) {
          json(res, 400, {
            error: { code: 'invalid-material', message: '请确认提炼授权、材料长度和可用模型。' },
          });
          return;
        }
        try {
          const upstream = await fetch(`http://127.0.0.1:${audit.reader.port}/${operation}`, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(20000),
            headers: { 'content-type': 'application/json', 'x-audit-token': audit.reader.token },
            body: JSON.stringify({
              tenant: actor.tenant,
              who: actor.sub,
              query: extract ? { id: query.id, reason: query.reason } : query,
            }),
          });
          const result = await upstream.text();
          if (
            !upstream.headers.get('content-type')?.startsWith('application/json') ||
            result === '{}'
          )
            throw new Error();
          if (!extract || !upstream.ok) {
            res.writeHead(upstream.status, JSON_HEADERS);
            res.end(result);
            return;
          }
          if ((JSON.parse(result) as { authorized?: boolean }).authorized !== true) {
            json(res, 403, {
              error: { code: 'expired', message: '请先调阅该轮对话，并确认输入仍在留存期内。' },
            });
            return;
          }
        } catch {
          json(res, 503, {
            error: { code: 'audit-unavailable', message: '无法连接对话调阅服务，请检查服务配置。' },
          });
          return;
        }
        await proxyResponses(req, res, actor, { model, material });
        return;
      }
      await adminRoute(req, res, path, actor.sub);
      return;
    }

    json(res, 404, { error: { message: `未知端点：${path}`, code: 'not-found' } });
  }

  async function proxyResponses(
    req: IncomingMessage,
    res: ServerResponse,
    actor: { sub: string; tenant: string; deviceId?: string },
    skill?: { model: string; material: string },
  ): Promise<void> {
    const access = identity.checkHostedAccess(actor.sub, actor.tenant, actor.deviceId);
    if (!access.ok) {
      writeResponsesError(req, res, access.status, access.code, access.reason);
      return;
    }
    const quota = identity.checkQuota(actor.sub);
    if (!quota.ok) {
      writeResponsesError(req, res, 402, 'quota_exhausted', quota.reason);
      return;
    }
    const inflight = activeResponses.get(actor.sub) ?? 0;
    if (maxConcurrentResponses > 0 && inflight >= maxConcurrentResponses) {
      writeResponsesError(
        req,
        res,
        429,
        'too_many_concurrent_requests',
        '当前并发对话请求过多，请等已有回合完成后再试。',
      );
      return;
    }
    activeResponses.set(actor.sub, inflight + 1);
    try {
      await runProxyResponses(req, res, actor, skill);
    } finally {
      const remaining = (activeResponses.get(actor.sub) ?? 1) - 1;
      if (remaining <= 0) activeResponses.delete(actor.sub);
      else activeResponses.set(actor.sub, remaining);
    }
  }

  async function runProxyResponses(
    req: IncomingMessage,
    res: ServerResponse,
    actor: { sub: string; tenant: string },
    skill?: { model: string; material: string },
  ): Promise<void> {
    let raw: Record<string, unknown>;
    let reserved = 0;
    if (skill) {
      const audit = options.auditGateway;
      if (!audit?.tenants.has(actor.tenant)) {
        json(res, 403, { error: { code: 'audit-disabled', message: '企业对话审计未开启。' } });
        return;
      }
      try {
        raw = await prepareSkillRequest(
          audit.origin,
          req.headers.authorization!,
          skill,
          audit.gatewayToken,
        );
      } catch {
        json(res, 503, {
          error: { code: 'audit-failed', message: '提炼请求未获审计确认，未调用模型。' },
        });
        return;
      }
    } else {
      try {
        const held = await readResponsesJson(
          req,
          responsesJsonLimit,
          responsesJsonLimit + RESPONSES_DRAIN_OVERHEAD_BYTES,
          inflightBodyBytes,
        );
        reserved = held.reserved;
        raw = held.value;
      } catch (err) {
        if (err instanceof HttpBodyError && acceptsEventStream(req.headers.accept)) {
          writeResponsesError(req, res, err.status, err.code, err.message, !req.complete);
          return;
        }
        throw err;
      }
    }
    try {
      const model = str(raw.model);
      if (!model) {
        writeResponsesError(req, res, 400, 'bad-request', '需要 model');
        return;
      }
      if (actor.tenant === 'none') {
        writeResponsesError(req, res, 404, 'not-found', '没有这个模型');
        return;
      }
      const up = identity.hostedModelConfig(actor.tenant, model);
      if (!up) {
        writeResponsesError(req, res, 404, 'not-found', '没有这个模型');
        return;
      }
      if (up.kind !== 'text') {
        writeResponsesError(
          req,
          res,
          400,
          'bad-request',
          '该模型不是文本对话模型，不能用于对话请求。',
        );
        return;
      }
      const provider = up.provider || 'private';
      const audit =
        options.auditGateway?.tenants.has(actor.tenant) &&
        (!options.auditGateway.managedClientsOnly || skill || hasAuditMetadata(raw))
          ? options.auditGateway
          : undefined;
      if (audit && !bearer(req.headers.authorization)) {
        writeResponsesError(req, res, 401, 'audit_identity_required', '审计模式需要登录令牌');
        return;
      }
      const official = provider === 'openai' && up.baseUrl === OPENAI_BASE_URL;
      const useChatFirst = !audit && prefersChatCompletions(up.baseUrl, up.adapter);
      const target = audit
        ? new URL('/v1/responses', audit.origin).href
        : useChatFirst
          ? chatCompletionsTargetUrl(up.baseUrl)
          : responsesTargetUrl(up.baseUrl);

      if (!audit) {
        const safeTarget = await assertUpstreamSafe(target, {
          allowPrivate: allowPrivateUpstreams,
          resolve: options.dnsResolve,
        });
        if (!safeTarget.ok) {
          writeResponsesError(req, res, 400, 'bad-request', safeTarget.message);
          return;
        }
      }

      // 方案 C（26 §3.3 / SD-Q9=A）：
      // 若租户启用了企业审计网关，由 auditGateway 单一执行「先审计再仿真、先还原再审计」；
      // 否则由 identity 在发往上游前完成仿真并在响应流中还原。
      let outboundPayload: Record<string, unknown> = raw;
      let restorer: StreamRestorer | undefined;
      let summaryHeader: string | undefined;

      if (!audit) {
        const outcome = await sensitiveStage.maskRequest(raw, {
          tenant: actor.tenant,
          subject: actor.sub,
        });
        if (outcome.blocked) {
          logger?.info('identity.sensitive.blocked', {
            tenantId: actor.tenant,
            sensitiveAction: outcome.reason,
            sensitiveHits: Object.values(outcome.summary.blocked ?? {}).reduce((a, b) => a + b, 0),
          });
          const failEvent = {
            type: 'response.failed',
            response: {
              id: `resp_sensitive_${Date.now()}`,
              status: 'failed',
              error: {
                code: outcome.errorCode,
                type: 'invalid_request_error',
                message: outcome.message,
              },
            },
          };
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            'x-accel-buffering': 'no',
          });
          res.end(`event: response.failed\ndata: ${JSON.stringify(failEvent)}\n\n`);
          return;
        }
        outboundPayload = outcome.request;
        summaryHeader = encodeSensitiveSummaryHeader(outcome.summary);
        if (outcome.reverseMap.size > 0) {
          restorer = sensitiveStage.createRestorer(outcome.reverseMap);
        }
        if (outcome.summary.totalProtected > 0 || Object.keys(outcome.summary.logged).length > 0) {
          logger?.info('identity.sensitive.applied', {
            tenantId: actor.tenant,
            sensitiveHits: outcome.summary.totalProtected,
            sensitiveSessionEphemeral: outcome.sessionEphemeral,
          });
        }
      }

      const started = Date.now();
      // 客户端断开时立即取消上游请求，避免已取消的回合继续消耗上游 token
      const clientAbort = new AbortController();
      const onAbort = () => clientAbort.abort();
      const onClose = () => {
        if (!res.writableEnded) clientAbort.abort();
      };
      req.once('aborted', onAbort);
      res.once('close', onClose);

      const fetchWithHeadersTimeout = async (url: string, payload: unknown): Promise<Response> => {
        const headersAbort = new AbortController();
        const headersTimer = setTimeout(() => headersAbort.abort(), UPSTREAM_HEADERS_TIMEOUT_MS);
        headersTimer.unref?.();
        try {
          return await fetch(url, {
            method: 'POST',
            redirect: 'error',
            headers: {
              authorization: audit ? req.headers.authorization! : `Bearer ${up.apiKey}`,
              ...(audit
                ? { 'x-evowork-require-audit': '1', ...gatewayHeaders(audit.gatewayToken) }
                : {}),
              'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.any([clientAbort.signal, headersAbort.signal]),
          });
        } finally {
          clearTimeout(headersTimer);
        }
      };

      try {
        const deepSeek =
          provider === 'deepseek' ||
          up.adapter === 'deepseek' ||
          new URL(up.baseUrl).hostname === 'api.deepseek.com';
        const toolNames = new Map<string, import('@evowork/account').KernelToolName>();
        let usingChat = useChatFirst;
        const firstBody = audit
          ? outboundPayload
          : usingChat
            ? responsesToChatRequest(outboundPayload, up.upstreamModel, deepSeek, toolNames)
            : official
              ? openAiResponsesBody(outboundPayload, up.upstreamModel)
              : { ...outboundPayload, model: up.upstreamModel };
        let upstream = await fetchWithHeadersTimeout(target, firstBody);

        // 通用私有部署端点若不支持 /v1/responses（返回 404/405），自动回退到 /chat/completions
        if (
          !audit &&
          !official &&
          !usingChat &&
          (upstream.status === 404 || upstream.status === 405)
        ) {
          await upstream.body?.cancel().catch(() => undefined);
          const chatUrl = chatCompletionsTargetUrl(up.baseUrl);
          const safeChat = await assertUpstreamSafe(chatUrl, {
            allowPrivate: allowPrivateUpstreams,
            resolve: options.dnsResolve,
          });
          if (safeChat.ok) {
            usingChat = true;
            upstream = await fetchWithHeadersTimeout(
              chatUrl,
              responsesToChatRequest(outboundPayload, up.upstreamModel, deepSeek, toolNames),
            );
          }
        }

        if (clientAbort.signal.aborted || res.destroyed) {
          await upstream.body?.cancel().catch(() => undefined);
          return;
        }

        const upstreamSummary = upstream.headers.get(SENSITIVE_SUMMARY_HEADER) ?? undefined;
        const effectiveSummary = summaryHeader ?? upstreamSummary;
        if (effectiveSummary) res.setHeader(SENSITIVE_SUMMARY_HEADER, effectiveSummary);

        if (upstream.status >= 400 && acceptsEventStream(req.headers.accept)) {
          const errorText = await readBoundedResponseText(
            upstream.body,
            MAX_ERROR_BODY_BYTES,
            errorBodyTimeoutMs,
            clientAbort.signal,
          );
          if (clientAbort.signal.aborted || res.destroyed) return;
          const mapped = mapResponsesHttpError(upstream.status, parseResponsesErrorBody(errorText));
          writeResponsesFailedSse(res, mapped, false);
          return;
        }

        const contentType = upstream.headers.get('content-type') ?? 'application/json';

        let usage: RelayUsage;
        if (usingChat && upstream.ok) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            'x-accel-buffering': 'no',
          });
          usage = await relayChatAsResponses(upstream, res, restorer, deepSeek, toolNames);
        } else {
          res.writeHead(upstream.status, {
            'content-type': contentType,
            'cache-control': 'no-cache, no-transform',
            'x-accel-buffering': 'no',
          });
          usage = await relayUpstream(upstream, res, contentType, restorer);
        }

        identity.recordMetering({
          day: meteringDayUtc(Date.now()),
          tenant: actor.tenant,
          model,
          provider,
          tokensIn: usage.tokensIn,
          tokensOut: usage.tokensOut,
          tokensCached: 0,
          durationMs: Date.now() - started,
        });
        identity.addQuotaUsage(actor.sub, usage.tokensIn + usage.tokensOut);
        if (!res.writableEnded) res.end();
      } catch (err) {
        if (clientAbort.signal.aborted || res.destroyed) return;
        logger?.error('identity.responses.upstream_failed', errorFields(err));
        if (!res.headersSent) {
          writeResponsesError(
            req,
            res,
            502,
            'upstream_disconnected',
            '连不上上游模型服务，重试多次仍未成功，请稍后再试。',
          );
        } else {
          res.end();
        }
      } finally {
        req.removeListener('aborted', onAbort);
        res.removeListener('close', onClose);
      }
    } finally {
      // 解析副本和上游请求体都随这次调用结束才释放，名额留到这里（#32）。
      inflightBodyBytes.release(reserved);
    }
  }

  async function adminRoute(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    actorId: string,
  ): Promise<void> {
    if (req.method === 'GET' && path === '/v1/admin/members') {
      json(res, 200, { members: identity.listMembers(actorId) });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/members') {
      const body = await readJson(req);
      const email = str(body.email);
      const targetUserId = str(body.userId);
      if (email) {
        identity.addMemberByEmail(actorId, email);
        json(res, 200, { ok: true });
        return;
      }
      if (!targetUserId) {
        json(res, 400, { error: { message: '需要已注册用户的邮箱', code: 'bad-request' } });
        return;
      }
      identity.addMember(actorId, targetUserId);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/members/remove') {
      const targetUserId = str((await readJson(req)).userId);
      if (!targetUserId) {
        json(res, 400, { error: { message: '需要 userId', code: 'bad-request' } });
        return;
      }
      identity.removeMember(actorId, targetUserId);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/grant') {
      const targetUserId = str((await readJson(req)).userId);
      if (!targetUserId) {
        json(res, 400, { error: { message: '需要 userId', code: 'bad-request' } });
        return;
      }
      identity.grantAdmin(actorId, targetUserId);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/revoke') {
      const targetUserId = str((await readJson(req)).userId);
      if (!targetUserId) {
        json(res, 400, { error: { message: '需要 userId', code: 'bad-request' } });
        return;
      }
      identity.revokeAdmin(actorId, targetUserId);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/invites') {
      json(res, 200, { invites: identity.listInvites(actorId) });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/invites') {
      const body = await readJson(req);
      if (str(body.channel) === 'code') {
        const role = str(body.role) === 'admin' ? 'admin' : 'member';
        const quotaClass = str(body.quotaClass);
        const maxUses = typeof body.maxUses === 'number' ? body.maxUses : undefined;
        json(res, 200, {
          invite: identity.createInviteCode(actorId, {
            role,
            ...(quotaClass ? { quotaClass } : {}),
            ...(maxUses !== undefined ? { maxUses } : {}),
          }),
        });
        return;
      }
      const email = str(body.email);
      if (!email) {
        json(res, 400, { error: { message: '邀请需要一个邮箱', code: 'bad-request' } });
        return;
      }
      const role = str(body.role) === 'admin' ? 'admin' : 'member';
      const quotaClass = str(body.quotaClass);
      let createdId: string | undefined;
      try {
        const invite = await withMailDelivery(() => {
          const out = identity.createInvite(actorId, {
            email,
            role,
            ...(quotaClass ? { quotaClass } : {}),
          });
          createdId = out.id;
          return out;
        });
        json(res, 200, { invite });
      } catch (err) {
        if (err instanceof MailDeliveryError && createdId) {
          identity.rollbackUnsentInvite(createdId);
        }
        throw err;
      }
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/invites/revoke') {
      const inviteId = str((await readJson(req)).inviteId);
      if (!inviteId) {
        json(res, 400, { error: { message: '需要 inviteId', code: 'bad-request' } });
        return;
      }
      identity.revokeInvite(actorId, inviteId);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/invites/rotate') {
      const inviteId = str((await readJson(req)).inviteId);
      if (!inviteId) {
        json(res, 400, { error: { message: '需要 inviteId', code: 'bad-request' } });
        return;
      }
      json(res, 200, { invite: identity.rotateInviteCode(actorId, inviteId) });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/invites/resend') {
      const inviteId = str((await readJson(req)).inviteId);
      if (!inviteId) {
        json(res, 400, { error: { message: '需要 inviteId', code: 'bad-request' } });
        return;
      }
      json(res, 200, {
        invite: await withMailDelivery(() => identity.resendInvite(actorId, inviteId)),
      });
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/policy-pack/reach') {
      json(res, 200, identity.policyReach(actorId));
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/settings') {
      json(res, 200, identity.tenantSettings(actorId));
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/settings') {
      const body = await readJson(req);
      const patch: {
        warnMember?: boolean;
        warnPercent?: number;
        warnAdmin?: boolean;
      } = {};
      if (typeof body.warnMember === 'boolean') patch.warnMember = body.warnMember;
      if (typeof body.warnAdmin === 'boolean') patch.warnAdmin = body.warnAdmin;
      if (typeof body.warnPercent === 'number') patch.warnPercent = body.warnPercent;
      json(res, 200, identity.setTenantSettings(actorId, patch));
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/models') {
      const me = identity.me(actorId);
      json(res, 200, { models: me.tenantId ? identity.publicCatalog(me.tenantId) : [] });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/models') {
      const body = await readJson(req);
      const modelId = str(body.modelId);
      const displayName = str(body.displayName);
      const provider = str(body.provider);
      const upstreamModel = str(body.upstreamModel);
      const adapter = str(body.adapter) ?? provider;
      const baseUrl = str(body.baseUrl);
      const apiKey = str(body.apiKey);
      const rawKind = str(body.kind);
      if (rawKind && rawKind !== 'text' && rawKind !== 'image' && rawKind !== 'video') {
        json(res, 400, { error: { message: '不支持的模型类型。', code: 'bad-request' } });
        return;
      }
      if (
        !modelId ||
        !displayName ||
        !provider ||
        !upstreamModel ||
        !adapter ||
        !baseUrl ||
        !apiKey
      ) {
        json(res, 400, { error: { message: '默认模型字段不完整', code: 'bad-request' } });
        return;
      }
      const kind: HostedModelKind =
        rawKind === 'text' || rawKind === 'image' || rawKind === 'video'
          ? rawKind
          : inferHostedModelKind(provider);
      if (kind === 'image' && !IMAGE_PROVIDERS.has(provider)) {
        json(res, 400, {
          error: {
            message: '生图模型暂仅支持 ark-seedream 或 openai-images 协议。',
            code: 'bad-request',
          },
        });
        return;
      }
      if (kind === 'video' && !VIDEO_PROVIDERS.has(provider)) {
        json(res, 400, {
          error: { message: '生视频模型暂仅支持 ark-seedance 协议。', code: 'bad-request' },
        });
        return;
      }
      if (kind === 'text' && (IMAGE_PROVIDERS.has(provider) || VIDEO_PROVIDERS.has(provider))) {
        json(res, 400, {
          error: {
            message: '该协议仅适用于生图或生视频模型，请切换模型类型。',
            code: 'bad-request',
          },
        });
        return;
      }
      if (provider === 'openai' && baseUrl !== OPENAI_BASE_URL) {
        json(res, 400, { error: { message: '官方 API 只能使用官方地址。', code: 'bad-request' } });
        return;
      }
      const checkedBase = validateUpstreamUrlStatic(baseUrl, allowPrivateUpstreams);
      if (!checkedBase.ok) {
        json(res, 400, { error: { message: checkedBase.message, code: 'bad-request' } });
        return;
      }
      json(
        res,
        200,
        identity.upsertHostedModel(actorId, {
          createOnly: body.createOnly === true,
          modelId,
          displayName,
          provider,
          upstreamModel,
          adapter,
          kind,
          baseUrl,
          apiKey,
        }),
      );
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/models/probe') {
      /*
       * 「测试连接」的服务端探针。
       *
       * **不能让浏览器直连上游**：管理端跑在我们的域上，`fetch('https://api.deepseek.com/models')`
       * 是一次跨源请求，厂商不会给我们的域发 CORS 头，于是那个按钮在真浏览器里永远失败 ——
       * 而在 jsdom 里它会"成功"，因为测试里的 fetch 是假的。桌面端没这个问题（主进程发的请求），
       * 照抄过来就会踩坑。
       *
       * 顺带一条好处：密钥本来就要交给 identity 保管，从这里探测不会让它多走一段浏览器到厂商的链路。
       */
      const body = await readJson(req);
      const baseUrl = str(body.baseUrl);
      const apiKey = str(body.apiKey);
      if (!baseUrl || !apiKey) {
        json(res, 400, { error: { message: '需要 base_url 与密钥', code: 'bad-request' } });
        return;
      }
      const safeProbe = await assertUpstreamSafe(`${baseUrl.replace(/\/$/, '')}/models`, {
        allowPrivate: allowPrivateUpstreams,
        resolve: options.dnsResolve,
      });
      if (!safeProbe.ok) {
        json(res, 400, { error: { message: safeProbe.message, code: 'bad-request' } });
        return;
      }
      try {
        const upstream = await fetch(safeProbe.url, {
          redirect: 'error',
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        if (!upstream.ok) {
          json(res, 200, {
            ok: false,
            message: `上游返回 ${upstream.status}，检查 base_url 与密钥。`,
          });
          return;
        }
        const payload = (await upstream.json()) as { data?: { id?: string }[] };
        const models = (payload.data ?? [])
          .map((row) => row.id)
          .filter((id): id is string => typeof id === 'string');
        json(res, 200, { ok: true, models });
      } catch {
        // 失败原因不回显上游错误体：那里可能带着我们不该转述的内容
        json(res, 200, { ok: false, message: '连不上这个 base_url。' });
      }
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/models/delete') {
      const modelId = str((await readJson(req)).modelId);
      if (!modelId) {
        json(res, 400, { error: { message: '需要 modelId', code: 'bad-request' } });
        return;
      }
      identity.deleteHostedModel(actorId, modelId);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/quota') {
      const body = await readJson(req);
      const userId = str(body.userId);
      const limit = body.limit;
      if (!userId || typeof limit !== 'number') {
        json(res, 400, { error: { message: '需要 userId 与 limit', code: 'bad-request' } });
        return;
      }
      identity.setQuota(actorId, userId, limit);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/quota-classes') {
      json(res, 200, { classes: identity.listQuotaClasses(actorId) });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/quota-classes') {
      const body = await readJson(req);
      const name = str(body.name);
      const tokensLimit = body.tokensLimit;
      if (!name || typeof tokensLimit !== 'number') {
        json(res, 400, { error: { message: '需要 name 与 tokensLimit', code: 'bad-request' } });
        return;
      }
      identity.upsertQuotaClass(actorId, name, tokensLimit);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/quota-classes/delete') {
      const name = str((await readJson(req)).name);
      if (!name) {
        json(res, 400, { error: { message: '需要 name', code: 'bad-request' } });
        return;
      }
      identity.deleteQuotaClass(actorId, name);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/quota-class') {
      const body = await readJson(req);
      const userId = str(body.userId);
      const quotaClass = str(body.quotaClass);
      if (!userId || !quotaClass) {
        json(res, 400, { error: { message: '需要 userId 与 quotaClass', code: 'bad-request' } });
        return;
      }
      identity.assignQuotaClass(actorId, userId, quotaClass);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/audit') {
      json(res, 200, { events: identity.listAudit(actorId) });
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/usage') {
      json(res, 200, identity.adminUsage(actorId));
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/data-protection') {
      json(res, 200, identity.getSensitivePolicy(actorId));
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/data-protection') {
      const body = await readJson(req, 2 * 1024 * 1024);
      json(res, 200, identity.saveSensitivePolicy(actorId, body));
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/data-protection/stats') {
      const windowParam = new URL(req.url ?? '/', 'http://localhost').searchParams.get('window');
      const win = windowParam === '7d' ? '7d' : '30d';
      json(res, 200, identity.getSensitiveStats(actorId, win));
      return;
    }
    if (req.method === 'GET' && path === '/v1/admin/policy-pack') {
      json(res, 200, identity.listPolicyPacks(actorId));
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/policy-pack/revoke') {
      identity.revokePolicyPack(actorId);
      json(res, 200, { ok: true });
      return;
    }
    if (req.method === 'POST' && path === '/v1/admin/policy-pack') {
      const body = await readJson(req);
      const expiresInDays = body.expiresInDays;
      if (typeof expiresInDays !== 'number') {
        json(res, 400, { error: { message: '需要 expiresInDays', code: 'bad-request' } });
        return;
      }
      const graceInDays = body.graceInDays;
      const disabledModels = strList(body.disabledModels);
      const disabledProfiles = strList(body.disabledProfiles);
      const reason = str(body.reason);
      json(
        res,
        200,
        identity.issuePolicyPack(actorId, {
          expiresInDays,
          ...(typeof graceInDays === 'number' ? { graceInDays } : {}),
          ...(disabledModels ? { disabledModels } : {}),
          ...(typeof body.allowCustom === 'boolean' ? { allowCustom: body.allowCustom } : {}),
          ...(reason ? { reason } : {}),
          ...(typeof body.allowManagedHooksOnly === 'boolean'
            ? { allowManagedHooksOnly: body.allowManagedHooksOnly }
            : {}),
          ...(typeof body.disableShare === 'boolean' ? { disableShare: body.disableShare } : {}),
          ...(typeof body.disableSlots === 'boolean' ? { disableSlots: body.disableSlots } : {}),
          ...(typeof body.forceAudit === 'boolean' ? { forceAudit: body.forceAudit } : {}),
          ...(disabledProfiles ? { disabledProfiles } : {}),
          ...(typeof body.disableOfficialHub === 'boolean'
            ? { disableOfficialHub: body.disableOfficialHub }
            : {}),
        }),
      );
      return;
    }
    json(res, 404, { error: { message: `未知端点：${path}`, code: 'not-found' } });
  }

  function actorFrom(req: IncomingMessage):
    | {
        sub: string;
        tenant: string;
        role: string;
        deviceId?: string;
        authKind: 'bearer' | 'cookie';
      }
    | undefined {
    // 标签页独立保存令牌，Cookie 却由整个浏览器共享。显式凭据失效时应返回
    // 401，让原标签页续期，不能切换到另一个标签页最后登录的账号。
    if (req.headers.authorization !== undefined) {
      const token = bearer(req.headers.authorization);
      if (!token) return undefined;
      const result = verifyAccessToken(token, { publicPem: keys.publicPem });
      if (!result.ok) return undefined;
      return {
        sub: result.claims.sub,
        tenant: result.claims.tenant,
        role: result.claims.role,
        ...(result.claims.deviceId ? { deviceId: result.claims.deviceId } : {}),
        authKind: 'bearer',
      };
    }
    const sessionId = rawSessionCookie(req);
    if (!sessionId) return undefined;
    const userId = identity.userIdFromSession(sessionId);
    if (!userId) return undefined;
    try {
      const me = identity.me(userId);
      return { sub: userId, tenant: me.tenantId ?? 'none', role: me.role, authKind: 'cookie' };
    } catch {
      return undefined;
    }
  }

  function cors(req: IncomingMessage, res: ServerResponse): void {
    const origin = options.webOrigin;
    if (!origin) return;
    if (req.headers.origin === origin) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-credentials', 'true');
      res.setHeader('access-control-allow-headers', 'authorization, content-type');
      res.setHeader('access-control-expose-headers', 'Retry-After');
      res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
    }
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, JSON_HEADERS);
  res.end(JSON.stringify(body));
}

function writeResponsesFailedSse(
  res: ServerResponse,
  error: ResponsesErrorDetail,
  closeConnection: boolean,
): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
    ...(closeConnection ? { connection: 'close' } : {}),
  });
  res.end(formatResponsesFailedSse(`resp_err_${Date.now()}`, error));
}

function writeResponsesError(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  closeConnection = false,
): void {
  if (acceptsEventStream(req.headers.accept)) {
    const mapped = mapResponsesHttpError(status, { error: { code, message } });
    writeResponsesFailedSse(res, mapped, closeConnection);
    return;
  }
  if (closeConnection) res.setHeader('connection', 'close');
  json(res, status, { error: { message, code } });
}

async function readBoundedResponseText(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<string> {
  if (!body || signal.aborted) {
    await body?.cancel().catch(() => undefined);
    return '';
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  let stopped = false;
  let onStop: (() => void) | undefined;
  const stopPromise = new Promise<'stop'>((resolve) => {
    onStop = () => {
      stopped = true;
      resolve('stop');
    };
  });
  const onAbort = () => onStop?.();
  signal.addEventListener('abort', onAbort, { once: true });
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          onStop?.();
        }, timeoutMs)
      : undefined;
  timer?.unref?.();
  try {
    for (;;) {
      if (stopped || signal.aborted) break;
      const step = await Promise.race([reader.read(), stopPromise]);
      if (step === 'stop' || step.done) break;
      if (!step.value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) break;
      const slice =
        step.value.byteLength > remaining ? step.value.subarray(0, remaining) : step.value;
      chunks.push(Buffer.from(slice));
      total += slice.byteLength;
      if (total >= maxBytes) break;
    }
  } catch {
    // 读取错误体失败时退回状态码默认文案
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function strList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim() !== '') out.push(item.trim());
  }
  return out;
}

function declaredContentLength(req: IncomingMessage): number {
  const raw = req.headers['content-length'];
  if (typeof raw !== 'string') return 0;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

interface RawBody {
  readonly buf: Buffer;
  /** 仍记在全局账上的字节。调用方用完解析副本后归还；没有预算时为 0。 */
  readonly reserved: number;
}

function readRawBody(
  req: IncomingMessage,
  limit: number,
  maxDrainBytes: number,
  budget?: InflightResponsesBytes,
): Promise<RawBody> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let reserved = 0;
    let tooLarge = false;
    let overBudget = false;
    let settled = false;
    const declared = declaredContentLength(req);

    // 有 Content-Length 时先占整段名额：放不下就一个字节都不缓冲。
    if (budget && declared > 0 && declared <= limit && !budget.tryAdd(declared)) {
      overBudget = true;
    } else if (budget && declared > 0 && declared <= limit) {
      reserved = declared;
    }

    const releaseHeld = () => {
      if (reserved > 0) {
        budget?.release(reserved);
        reserved = 0;
      }
    };

    const rejectOver = () => {
      releaseHeld();
      reject(
        overBudget
          ? new HttpBodyError(429, 'responses_inflight_limit', INFLIGHT_BODY_LIMIT_MESSAGE)
          : new HttpBodyError(413, 'too-large', '请求体过大'),
      );
    };

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
      req.off('close', onClose);
    };

    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const onData = (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      bytes += buf.length;
      if (overBudget || bytes > limit) {
        if (!tooLarge && !overBudget) releaseHeld();
        tooLarge = true;
        chunks.length = 0;
        if (bytes > maxDrainBytes) {
          req.pause();
          done(rejectOver);
        }
        return;
      }
      // 没有 Content-Length 时按片占名额；这一片放不下就丢掉已占的并拒绝。
      if (budget && declared === 0 && !budget.tryAdd(buf.length)) {
        overBudget = true;
        tooLarge = true;
        chunks.length = 0;
        releaseHeld();
        if (bytes > maxDrainBytes) done(rejectOver);
        return;
      }
      if (declared === 0) reserved += buf.length;
      chunks.push(buf);
    };

    const onEnd = () => {
      if (overBudget || tooLarge) {
        done(rejectOver);
        return;
      }
      if (reserved > bytes) {
        budget?.release(reserved - bytes);
        reserved = bytes;
      }
      done(() =>
        resolve({
          buf: chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks),
          reserved,
        }),
      );
    };

    const onError = (err: Error) => {
      releaseHeld();
      done(() => reject(err));
    };

    const onAborted = () => {
      releaseHeld();
      done(() => reject(new Error('request_aborted')));
    };

    const onClose = () => {
      if (!req.complete) {
        releaseHeld();
        done(() => reject(new Error('request_aborted')));
      }
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
    req.on('close', onClose);
  });
}

function parseJsonObject(buf: Buffer): Record<string, unknown> {
  if (buf.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new HttpBodyError(400, 'bad-request', '请求体不是合法 JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed as Record<string, unknown>;
}

async function readJson(
  req: IncomingMessage,
  limit = DEFAULT_JSON_LIMIT,
  maxDrainBytes = Math.max(limit * 4, 256 * 1024),
): Promise<Record<string, unknown>> {
  const { buf } = await readRawBody(req, limit, maxDrainBytes);
  return parseJsonObject(buf);
}

async function readResponsesJson(
  req: IncomingMessage,
  limit: number,
  maxDrainBytes: number,
  budget: InflightResponsesBytes,
): Promise<{ readonly value: Record<string, unknown>; readonly reserved: number }> {
  const { buf, reserved } = await readRawBody(req, limit, maxDrainBytes, budget);
  try {
    return { value: parseJsonObject(buf), reserved };
  } catch (err) {
    budget.release(reserved);
    throw err;
  }
}

function statusOf(code: IdentityError['code']): number {
  switch (code) {
    case 'invalid-credentials':
    case 'unverified':
    case 'bad-challenge':
      return 401;
    case 'locked':
    case 'must-change-password':
    case 'forbidden':
    case 'last-admin':
    case 'other-tenant':
      return 403;
    case 'not-found':
    case 'not-registered':
      return 404;
    case 'conflict':
      return 409;
    case 'expired':
      return 401;
    case 'invalid-redirect':
    case 'no-sms':
    case 'invalid':
    case 'needs-password':
      return 400;
    default:
      return 400;
  }
}
