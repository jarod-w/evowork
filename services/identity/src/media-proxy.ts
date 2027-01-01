/**
 * 云端托管生图 / 生视频转发（不落盘、不记正文，仅转运与计量）。
 *
 * 与 `@evowork/gateway` 的 `/v1/evowork/image-*`、`/v1/evowork/video-*`
 * 保持一致的协议与错误码，便于本机网关对 `credentialSource: 'hosted'` 透明转发。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

import { meteringDayUtc } from '@evowork/account';
import { errorFields, type Logger } from '@evowork/logging';

import type { HostedModelConfig, Identity } from './service.js';
import { assertUpstreamSafe, type DnsResolver } from './ssrf.js';

const IMAGE_MAX_BYTES = 32 * 1024 * 1024;
const IMAGE_MAX_JSON = Math.ceil((IMAGE_MAX_BYTES * 4) / 3) + 1024 * 1024;
const IMAGE_MAX_REQUEST_BYTES = 15 * 1024 * 1024;

const VIDEO_MAX_BYTES = 256 * 1024 * 1024;
const VIDEO_MAX_JSON = 2 * 1024 * 1024;
const VIDEO_MAX_REQUEST_BYTES = 16 * 1024 * 1024;
const MAX_PROMPT_CHARS = 8000;
const MAX_REF_IMAGES = 4;

const SEEDANCE_25_CAPABILITIES = {
  textToVideo: true,
  imageToVideo: true,
  firstLastFrame: true,
  multiReferenceImages: 4,
  nativeAudio: true,
  supportedResolutions: ['480p', '720p', '1080p'],
  supportedAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
  minDurationSec: 4,
  maxDurationSec: 15,
  referenceImageTransport: 'dataUri',
  supportsCancel: true,
  supportsLookup: true,
  resultUrlTtlHours: 24,
} as const;

const SEEDANCE_26_CAPABILITIES = {
  ...SEEDANCE_25_CAPABILITIES,
  supportedResolutions: ['720p', '1080p'],
} as const;

const SEEDANCE_20_CAPABILITIES = {
  ...SEEDANCE_25_CAPABILITIES,
  maxDurationSec: 12,
} as const;

function videoCapabilitiesFor(upstreamModel: string) {
  if (upstreamModel.includes('2-6')) return SEEDANCE_26_CAPABILITIES;
  if (upstreamModel.includes('2-0')) return SEEDANCE_20_CAPABILITIES;
  return SEEDANCE_25_CAPABILITIES;
}

class MediaProxyError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly outcomeUnknown = false,
  ) {
    super(code);
    this.name = 'MediaProxyError';
  }
}

export interface MediaProxyContext {
  readonly identity?: Identity;
  readonly enterprise?: {
    models: HostedModelConfig[];
    requestId?: string;
    reserve: (model: string, quantity: number, resolution?: string) => Promise<boolean>;
    imageDone: (count: number) => Promise<void>;
    videoSubmitted: (task: string, seconds: number) => Promise<void>;
    videoFinished: (task: string, status: string, tokens?: number) => Promise<void>;
  };
  readonly actor: { readonly sub: string; readonly tenant: string; readonly deviceId?: string };
  readonly allowPrivateUpstreams: boolean;
  readonly dnsResolve?: DnsResolver | undefined;
  readonly logger?: Logger | undefined;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function ensureSlash(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '') + '/';
}

async function boundedJson(response: Response, maxBytes: number, prefix: 'IMAGE' | 'VIDEO') {
  if (!response.body) throw new MediaProxyError(`${prefix}_EMPTY_RESPONSE`, 502, true);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxBytes) throw new MediaProxyError(`${prefix}_RESPONSE_TOO_LARGE`, 502, true);
      parts.push(next.value);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
  } catch (err) {
    if (err instanceof MediaProxyError) throw err;
    throw new MediaProxyError(`${prefix}_INVALID_RESPONSE`, 502, true);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
  prefix: 'IMAGE' | 'VIDEO',
): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > maxBytes) throw new MediaProxyError(`${prefix}_REQUEST_TOO_LARGE`, 413, false);
    parts.push(buf);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
  } catch {
    throw new MediaProxyError(`${prefix}_REQUEST_INVALID`, 400, false);
  }
}

async function fetchDirectoryIds(
  model: HostedModelConfig,
  ctx: MediaProxyContext,
  prefix: 'IMAGE' | 'VIDEO',
  signal: AbortSignal,
): Promise<Set<unknown>> {
  const target = new URL('models', ensureSlash(model.baseUrl)).href;
  const safe = await assertUpstreamSafe(target, {
    allowPrivate: ctx.allowPrivateUpstreams,
    resolve: ctx.dnsResolve,
  });
  if (!safe.ok) throw new MediaProxyError(`${prefix}_ENDPOINT_INVALID`, 400, false);
  const response = await fetch(safe.url, {
    headers: { authorization: `Bearer ${model.apiKey}` },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new MediaProxyError(
      response.status === 401
        ? `${prefix}_AUTH_FAILED`
        : response.status === 403
          ? `${prefix}_ACCESS_DENIED`
          : `${prefix}_DIRECTORY_UNAVAILABLE`,
      400,
      false,
    );
  }
  const directory = (await boundedJson(
    response,
    prefix === 'IMAGE' ? IMAGE_MAX_JSON : VIDEO_MAX_JSON,
    prefix,
  )) as { data?: { id?: unknown }[] };
  if (!Array.isArray(directory?.data)) {
    throw new MediaProxyError(`${prefix}_DIRECTORY_INVALID`, 400, false);
  }
  return new Set(directory.data.map((m) => m.id));
}

function findMediaModel(
  models: readonly HostedModelConfig[],
  requested?: string | null,
): HostedModelConfig | undefined {
  const key = requested?.trim();
  if (!key) return undefined;
  return models.find((m) => m.modelId === key) ?? models.find((m) => m.upstreamModel === key);
}

function attachAbort(req: IncomingMessage, res: ServerResponse): AbortController {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  req.once('aborted', onAbort);
  res.once('close', onClose);
  return controller;
}

function checkAccess(
  res: ServerResponse,
  ctx: MediaProxyContext,
  prefix: 'IMAGE' | 'VIDEO',
  requireQuota: boolean,
): boolean {
  if (ctx.actor.tenant === 'none') {
    sendJson(res, 403, { error: { code: `${prefix}_NOT_CONFIGURED`, outcomeUnknown: false } });
    return false;
  }
  if (!ctx.identity) return Boolean(ctx.enterprise);
  const access = ctx.identity.checkHostedAccess(
    ctx.actor.sub,
    ctx.actor.tenant,
    ctx.actor.deviceId,
  );
  if (!access.ok) {
    sendJson(res, access.status, {
      error: { code: access.code, message: access.reason, outcomeUnknown: false },
    });
    return false;
  }
  if (requireQuota) {
    const quota = ctx.identity.checkQuota(ctx.actor.sub);
    if (!quota.ok) {
      sendJson(res, 402, {
        error: { code: 'quota_exhausted', message: quota.reason, outcomeUnknown: false },
      });
      return false;
    }
  }
  return true;
}

function parseImageBody(raw: unknown): { model: string; prompt: string; image?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MediaProxyError('IMAGE_REQUEST_INVALID', 400, false);
  }
  const o = raw as Record<string, unknown>;
  if (
    Object.keys(o).some((k) => !['model', 'prompt', 'image'].includes(k)) ||
    typeof o.model !== 'string' ||
    !o.model.trim() ||
    typeof o.prompt !== 'string' ||
    !o.prompt.trim() ||
    o.prompt.length > MAX_PROMPT_CHARS ||
    (o.image !== undefined &&
      (typeof o.image !== 'string' ||
        o.image.length > 14 * 1024 * 1024 ||
        !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(o.image)))
  ) {
    throw new MediaProxyError('IMAGE_REQUEST_INVALID', 400, false);
  }
  return {
    model: o.model.trim(),
    prompt: o.prompt,
    ...(typeof o.image === 'string' ? { image: o.image } : {}),
  };
}

export async function handleHostedImageHttp(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  ctx: MediaProxyContext,
): Promise<void> {
  const isPost = req.method === 'POST' && pathname === '/v1/evowork/image-operations';
  if (!checkAccess(res, ctx, 'IMAGE', isPost)) return;
  const hosted =
    ctx.enterprise?.models ?? ctx.identity!.listHostedModelsByKind(ctx.actor.tenant, 'image');
  if (hosted.length === 0) {
    sendJson(res, 403, { error: { code: 'IMAGE_NOT_CONFIGURED', outcomeUnknown: false } });
    return;
  }
  const controller = attachAbort(req, res);

  try {
    if (req.method === 'GET' && pathname === '/v1/evowork/image-models') {
      const queryModelId = new URL(req.url ?? pathname, 'http://localhost').searchParams
        .get('modelId')
        ?.trim();
      const targets = queryModelId
        ? (() => {
            const hit = findMediaModel(hosted, queryModelId);
            if (!hit) throw new MediaProxyError('IMAGE_MODEL_UNSUPPORTED', 400, false);
            return [hit];
          })()
        : hosted;

      const cache = new Map<string, Set<unknown>>();
      const models = [];
      for (const m of targets) {
        const key = `${m.baseUrl}\u0000${m.apiKey}`;
        let ids = cache.get(key);
        if (!ids) {
          ids = await fetchDirectoryIds(m, ctx, 'IMAGE', controller.signal);
          cache.set(key, ids);
        }
        models.push({
          id: m.modelId,
          name: m.displayName,
          provider: m.provider,
          upstreamModel: m.upstreamModel,
          available: ids.has(m.upstreamModel),
          generate: true,
          edit: true,
          evidence: 'directory',
          transparent: false,
          maxInputImages: 1,
          maxOutputImages: 1,
          credentialSource: 'hosted',
        });
      }
      sendJson(res, 200, { models });
      return;
    }

    if (isPost) {
      const raw = await readJsonBody(req, IMAGE_MAX_REQUEST_BYTES, 'IMAGE');
      const input = parseImageBody(raw);
      const target = findMediaModel(hosted, input.model);
      if (!target) throw new MediaProxyError('IMAGE_MODEL_UNSUPPORTED', 400, false);

      const started = Date.now();
      const endpointPath =
        target.provider === 'openai-images' && input.image ? 'images/edits' : 'images/generations';
      const targetUrl = new URL(endpointPath, ensureSlash(target.baseUrl)).href;
      const safe = await assertUpstreamSafe(targetUrl, {
        allowPrivate: ctx.allowPrivateUpstreams,
        resolve: ctx.dnsResolve,
      });
      if (!safe.ok) throw new MediaProxyError('IMAGE_ENDPOINT_INVALID', 400, false);
      if (ctx.enterprise && !(await ctx.enterprise.reserve(target.modelId, 1))) return;

      let response: Response;
      try {
        if (target.provider === 'openai-images') {
          if (input.image) {
            const b64Payload = input.image.slice('data:image/png;base64,'.length);
            const form = new FormData();
            form.append('model', target.upstreamModel);
            form.append('prompt', input.prompt);
            form.append('n', '1');
            form.append('response_format', 'b64_json');
            form.append(
              'image',
              new Blob([Buffer.from(b64Payload, 'base64')], { type: 'image/png' }),
              'input.png',
            );
            response = await fetch(safe.url, {
              method: 'POST',
              redirect: 'error',
              headers: {
                ...(ctx.enterprise?.requestId
                  ? { 'x-client-request-id': ctx.enterprise.requestId }
                  : {}),
                authorization: `Bearer ${target.apiKey}`,
              },
              body: form,
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]),
            });
          } else {
            response = await fetch(safe.url, {
              method: 'POST',
              redirect: 'error',
              headers: {
                ...(ctx.enterprise?.requestId
                  ? { 'x-client-request-id': ctx.enterprise.requestId }
                  : {}),
                authorization: `Bearer ${target.apiKey}`,
                'content-type': 'application/json',
              },
              body: JSON.stringify({
                model: target.upstreamModel,
                prompt: input.prompt,
                n: 1,
                response_format: 'b64_json',
              }),
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]),
            });
          }
        } else {
          response = await fetch(safe.url, {
            method: 'POST',
            redirect: 'error',
            headers: {
              ...(ctx.enterprise?.requestId
                ? { 'x-client-request-id': ctx.enterprise.requestId }
                : {}),
              authorization: `Bearer ${target.apiKey}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              model: target.upstreamModel,
              prompt: input.prompt,
              ...(input.image ? { image: input.image } : {}),
              size: '2K',
              output_format: 'png',
              response_format: 'b64_json',
              stream: false,
              watermark: true,
            }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]),
          });
        }
      } catch {
        throw new MediaProxyError('IMAGE_OUTCOME_UNKNOWN', 502, true);
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        const codes: Record<number, string> = {
          400: 'IMAGE_PARAMETER_REJECTED',
          401: 'IMAGE_AUTH_FAILED',
          403: 'IMAGE_ACCESS_DENIED',
          404: 'IMAGE_MODEL_UNAVAILABLE',
          422: 'IMAGE_CONTENT_REJECTED',
          429: 'IMAGE_RATE_LIMITED',
        };
        throw new MediaProxyError(
          codes[response.status] ?? 'IMAGE_UPSTREAM_FAILED',
          response.status >= 500 ? 502 : 400,
          response.status >= 500,
        );
      }

      const data = (await boundedJson(response, IMAGE_MAX_JSON, 'IMAGE')) as {
        data?: { b64_json?: unknown }[];
        usage?: { generated_images?: number };
      };
      const b64 = data?.data?.length === 1 ? data.data[0]?.b64_json : undefined;
      if (
        typeof b64 !== 'string' ||
        !b64 ||
        b64.length > IMAGE_MAX_JSON ||
        b64.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)
      ) {
        throw new MediaProxyError('IMAGE_INVALID_RESPONSE', 502, true);
      }
      const bytes = Buffer.from(b64, 'base64');
      if (!bytes.length || bytes.length > IMAGE_MAX_BYTES || bytes.toString('base64') !== b64) {
        throw new MediaProxyError('IMAGE_INVALID_RESPONSE', 502, true);
      }
      const requestId = response.headers.get('x-request-id');
      ctx.identity?.recordMetering({
        day: meteringDayUtc(Date.now()),
        tenant: ctx.actor.tenant,
        model: target.modelId,
        provider: target.provider,
        tokensIn: 0,
        tokensOut: 0,
        tokensCached: 0,
        durationMs: Date.now() - started,
      });
      await ctx.enterprise?.imageDone(Number(data.usage?.generated_images ?? 1));
      sendJson(res, 200, {
        b64,
        model: target.modelId,
        generatedImages: data.usage?.generated_images ?? 1,
        ...(requestId && /^[A-Za-z0-9_-]{1,200}$/.test(requestId) ? { requestId } : {}),
      });
      return;
    }

    sendJson(res, 404, { error: { code: 'IMAGE_ENDPOINT_NOT_FOUND', outcomeUnknown: false } });
  } catch (err) {
    if (controller.signal.aborted || res.destroyed) return;
    if (err instanceof MediaProxyError) {
      sendJson(res, err.status, {
        error: { code: err.code, outcomeUnknown: err.outcomeUnknown },
      });
      return;
    }
    ctx.logger?.error('identity.image_proxy.failed', errorFields(err));
    sendJson(res, 502, { error: { code: 'IMAGE_OUTCOME_UNKNOWN', outcomeUnknown: true } });
  }
}

function validReferenceImage(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 14 * 1024 * 1024) return false;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) return true;
  if (value.startsWith('https://')) {
    try {
      const parsed = new URL(value);
      return !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }
  return false;
}

function parseVideoSubmitBody(raw: unknown): {
  model: string;
  prompt: string;
  resolution: '480p' | '720p' | '1080p';
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:3' | '3:4';
  durationSec: number;
  generateAudio: boolean;
  referenceImages?: readonly string[];
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MediaProxyError('VIDEO_REQUEST_INVALID', 400, false);
  }
  const o = raw as Record<string, unknown>;
  const allowedKeys = new Set([
    'model',
    'prompt',
    'resolution',
    'aspectRatio',
    'durationSec',
    'generateAudio',
    'referenceImages',
  ]);
  if (
    Object.keys(o).some((k) => !allowedKeys.has(k)) ||
    typeof o.model !== 'string' ||
    !o.model.trim() ||
    typeof o.prompt !== 'string' ||
    !o.prompt.trim() ||
    o.prompt.length > MAX_PROMPT_CHARS
  ) {
    throw new MediaProxyError('VIDEO_REQUEST_INVALID', 400, false);
  }
  const resolution = (o.resolution ?? '720p') as '480p' | '720p' | '1080p';
  if (!['480p', '720p', '1080p'].includes(resolution)) {
    throw new MediaProxyError('VIDEO_REQUEST_INVALID', 400, false);
  }
  const aspectRatio = (o.aspectRatio ?? '16:9') as '16:9' | '9:16' | '1:1' | '4:3' | '3:4';
  if (!['16:9', '9:16', '1:1', '4:3', '3:4'].includes(aspectRatio)) {
    throw new MediaProxyError('VIDEO_REQUEST_INVALID', 400, false);
  }
  const durationSec = o.durationSec === undefined ? 5 : Number(o.durationSec);
  if (!Number.isInteger(durationSec) || durationSec < 4 || durationSec > 15) {
    throw new MediaProxyError('VIDEO_REQUEST_INVALID', 400, false);
  }
  const generateAudio = o.generateAudio === undefined ? true : Boolean(o.generateAudio);
  let referenceImages: string[] | undefined;
  if (o.referenceImages !== undefined) {
    if (
      !Array.isArray(o.referenceImages) ||
      o.referenceImages.length > MAX_REF_IMAGES ||
      o.referenceImages.some((item) => !validReferenceImage(item))
    ) {
      throw new MediaProxyError('VIDEO_REQUEST_INVALID', 400, false);
    }
    if (o.referenceImages.length > 0) referenceImages = o.referenceImages as string[];
  }
  return {
    model: o.model.trim(),
    prompt: o.prompt,
    resolution,
    aspectRatio,
    durationSec,
    generateAudio,
    ...(referenceImages ? { referenceImages } : {}),
  };
}

function normalizeVideoStatus(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'queued' || s === 'pending' || s === 'submitted') return 'queued';
  if (s === 'running' || s === 'processing' || s === 'in_progress') return 'running';
  if (s === 'succeeded' || s === 'success' || s === 'completed') return 'succeeded';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'expired') return 'expired';
  if (s === 'failed' || s === 'error') return 'failed';
  throw new MediaProxyError('VIDEO_INVALID_STATUS', 502, true);
}

async function pollUpstreamVideo(
  target: HostedModelConfig,
  taskId: string,
  ctx: MediaProxyContext,
  signal: AbortSignal,
): Promise<{
  providerTaskId: string;
  tokens?: number;
  status: string;
  hasDownload: boolean;
  downloadUrl?: string;
  errorCode?: string;
  requestId?: string;
}> {
  const url = new URL(
    `contents/generations/tasks/${encodeURIComponent(taskId)}`,
    ensureSlash(target.baseUrl),
  ).href;
  const safe = await assertUpstreamSafe(url, {
    allowPrivate: ctx.allowPrivateUpstreams,
    resolve: ctx.dnsResolve,
  });
  if (!safe.ok) throw new MediaProxyError('VIDEO_ENDPOINT_INVALID', 400, false);
  let response: Response;
  try {
    response = await fetch(safe.url, {
      method: 'GET',
      redirect: 'error',
      headers: { authorization: `Bearer ${target.apiKey}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
  } catch {
    throw new MediaProxyError('VIDEO_POLL_FAILED', 502, false);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404) throw new MediaProxyError('VIDEO_TASK_NOT_FOUND', 400, false);
    if (response.status === 401) throw new MediaProxyError('VIDEO_AUTH_FAILED', 400, false);
    if (response.status === 403) throw new MediaProxyError('VIDEO_ACCESS_DENIED', 400, false);
    throw new MediaProxyError('VIDEO_POLL_FAILED', 502, false);
  }
  const body = (await boundedJson(response, VIDEO_MAX_JSON, 'VIDEO')) as {
    status?: unknown;
    usage?: { completion_tokens?: unknown };
    content?: { video_url?: unknown };
    video_url?: unknown;
    error?: { code?: unknown };
    data?: {
      status?: unknown;
      usage?: { completion_tokens?: unknown };
      content?: { video_url?: unknown };
      video_url?: unknown;
      error?: { code?: unknown };
    };
  };
  const tokens = body?.usage?.completion_tokens ?? body?.data?.usage?.completion_tokens;
  const status = normalizeVideoStatus(body?.status ?? body?.data?.status);
  const rawUrl =
    body?.content?.video_url ??
    body?.data?.content?.video_url ??
    body?.data?.video_url ??
    body?.video_url;
  let downloadUrl: string | undefined;
  if (status === 'succeeded' && typeof rawUrl === 'string' && rawUrl) {
    const safeDownload = await assertUpstreamSafe(rawUrl, {
      allowPrivate: ctx.allowPrivateUpstreams,
      resolve: ctx.dnsResolve,
    });
    if (!safeDownload.ok) throw new MediaProxyError('VIDEO_DOWNLOAD_URL_DENIED', 400, false);
    downloadUrl = safeDownload.url.href;
  }
  const errCodeRaw = body?.error?.code ?? body?.data?.error?.code;
  const requestId = response.headers.get('x-request-id');
  return {
    providerTaskId: taskId,
    ...(typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens > 0 ? { tokens } : {}),
    status,
    hasDownload: Boolean(downloadUrl),
    ...(downloadUrl ? { downloadUrl } : {}),
    ...(typeof errCodeRaw === 'string' && errCodeRaw ? { errorCode: errCodeRaw } : {}),
    ...(requestId && /^[A-Za-z0-9_-]{1,200}$/.test(requestId) ? { requestId } : {}),
  };
}

export async function handleHostedVideoHttp(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  ctx: MediaProxyContext,
): Promise<void> {
  const isSubmit = req.method === 'POST' && pathname === '/v1/evowork/video-operations';
  if (!checkAccess(res, ctx, 'VIDEO', isSubmit)) return;
  const hosted =
    ctx.enterprise?.models ?? ctx.identity!.listHostedModelsByKind(ctx.actor.tenant, 'video');
  if (hosted.length === 0) {
    sendJson(res, 403, { error: { code: 'VIDEO_NOT_CONFIGURED', outcomeUnknown: false } });
    return;
  }
  const controller = attachAbort(req, res);
  const searchParams = new URL(req.url ?? pathname, 'http://localhost').searchParams;
  const queryModelId = searchParams.get('modelId')?.trim() || undefined;

  try {
    if (req.method === 'GET' && pathname === '/v1/evowork/video-models') {
      const targets = queryModelId
        ? (() => {
            const hit = findMediaModel(hosted, queryModelId);
            if (!hit) throw new MediaProxyError('VIDEO_MODEL_UNSUPPORTED', 400, false);
            return [hit];
          })()
        : hosted;

      const cache = new Map<string, Set<unknown>>();
      const models = [];
      for (const m of targets) {
        const key = `${m.baseUrl}\u0000${m.apiKey}`;
        let ids = cache.get(key);
        if (!ids) {
          ids = await fetchDirectoryIds(m, ctx, 'VIDEO', controller.signal);
          cache.set(key, ids);
        }
        models.push({
          id: m.modelId,
          name: m.displayName,
          provider: m.provider,
          upstreamModel: m.upstreamModel,
          available: ids.has(m.upstreamModel),
          evidence: 'directory',
          credentialSource: 'hosted',
          capabilities: videoCapabilitiesFor(m.upstreamModel),
        });
      }
      sendJson(res, 200, { models });
      return;
    }

    if (isSubmit) {
      const raw = await readJsonBody(req, VIDEO_MAX_REQUEST_BYTES, 'VIDEO');
      const input = parseVideoSubmitBody(raw);
      const target = findMediaModel(hosted, input.model);
      if (!target) throw new MediaProxyError('VIDEO_MODEL_UNSUPPORTED', 400, false);

      const started = Date.now();
      const targetUrl = new URL('contents/generations/tasks', ensureSlash(target.baseUrl)).href;
      const safe = await assertUpstreamSafe(targetUrl, {
        allowPrivate: ctx.allowPrivateUpstreams,
        resolve: ctx.dnsResolve,
      });
      if (!safe.ok) throw new MediaProxyError('VIDEO_ENDPOINT_INVALID', 400, false);
      if (
        ctx.enterprise &&
        !(await ctx.enterprise.reserve(target.modelId, input.durationSec, input.resolution))
      )
        return;
      const content: Array<Record<string, unknown>> = [{ type: 'text', text: input.prompt }];
      for (const imageUrl of input.referenceImages ?? []) {
        content.push({ type: 'image_url', image_url: { url: imageUrl } });
      }

      let response: Response;
      try {
        response = await fetch(safe.url, {
          method: 'POST',
          redirect: 'error',
          headers: {
            ...(ctx.enterprise?.requestId
              ? { 'x-client-request-id': ctx.enterprise.requestId }
              : {}),
            authorization: `Bearer ${target.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: target.upstreamModel,
            content,
            resolution: input.resolution,
            ...(input.referenceImages?.length ? {} : { ratio: input.aspectRatio }),
            duration: input.durationSec,
            generate_audio: input.generateAudio,
          }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        });
      } catch {
        throw new MediaProxyError('VIDEO_OUTCOME_UNKNOWN', 502, true);
      }

      if (!response.ok) {
        let upstreamCode: string | undefined;
        try {
          const errBody = (await boundedJson(response, VIDEO_MAX_JSON, 'VIDEO')) as {
            error?: { code?: unknown };
          };
          if (typeof errBody?.error?.code === 'string') upstreamCode = errBody.error.code;
        } catch {
          await response.body?.cancel().catch(() => undefined);
        }
        if (upstreamCode === 'ModelNotOpen') {
          throw new MediaProxyError('VIDEO_MODEL_NOT_ACTIVATED', 400, false);
        }
        const codes: Record<number, string> = {
          400: 'VIDEO_PARAMETER_REJECTED',
          401: 'VIDEO_AUTH_FAILED',
          403: 'VIDEO_ACCESS_DENIED',
          404: 'VIDEO_MODEL_UNAVAILABLE',
          422: 'VIDEO_CONTENT_REJECTED',
          429: 'VIDEO_RATE_LIMITED',
        };
        throw new MediaProxyError(
          codes[response.status] ?? 'VIDEO_UPSTREAM_FAILED',
          response.status >= 500 ? 502 : 400,
          response.status >= 500,
        );
      }

      const body = (await boundedJson(response, VIDEO_MAX_JSON, 'VIDEO')) as {
        id?: unknown;
        task_id?: unknown;
        status?: unknown;
        data?: { id?: unknown; task_id?: unknown; status?: unknown };
      };
      const taskIdRaw = body?.id ?? body?.task_id ?? body?.data?.task_id ?? body?.data?.id;
      if (typeof taskIdRaw !== 'string' || !/^[A-Za-z0-9._-]{4,160}$/.test(taskIdRaw)) {
        throw new MediaProxyError('VIDEO_INVALID_RESPONSE', 502, true);
      }
      const statusRaw = body?.status ?? body?.data?.status ?? 'queued';
      const requestId = response.headers.get('x-request-id');
      ctx.identity?.recordMetering({
        day: meteringDayUtc(Date.now()),
        tenant: ctx.actor.tenant,
        model: target.modelId,
        provider: target.provider,
        tokensIn: 0,
        tokensOut: 0,
        tokensCached: 0,
        durationMs: Date.now() - started,
      });
      await ctx.enterprise?.videoSubmitted(taskIdRaw, input.durationSec);
      sendJson(res, 200, {
        providerTaskId: taskIdRaw,
        status: normalizeVideoStatus(statusRaw),
        model: target.modelId,
        ...(requestId && /^[A-Za-z0-9_-]{1,200}$/.test(requestId) ? { requestId } : {}),
      });
      return;
    }

    const routedModel = findMediaModel(hosted, queryModelId) ?? hosted[0];
    if (!routedModel) throw new MediaProxyError('VIDEO_NOT_CONFIGURED', 403, false);

    const opDownload = pathname.match(
      /^\/v1\/evowork\/video-operations\/([A-Za-z0-9._-]{4,160})\/download$/,
    );
    if (req.method === 'GET' && opDownload) {
      const poll = await pollUpstreamVideo(routedModel, opDownload[1]!, ctx, controller.signal);
      await ctx.enterprise?.videoFinished(poll.providerTaskId, poll.status, poll.tokens);
      if (poll.status !== 'succeeded' || !poll.downloadUrl) {
        throw new MediaProxyError('VIDEO_RESULT_NOT_READY', 400, false);
      }
      let dlResponse: Response;
      try {
        dlResponse = await fetch(poll.downloadUrl, {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]),
        });
      } catch {
        throw new MediaProxyError('VIDEO_DOWNLOAD_FAILED', 502, false);
      }
      if (!dlResponse.ok || !dlResponse.body) {
        await dlResponse.body?.cancel().catch(() => undefined);
        throw new MediaProxyError(
          dlResponse.status === 404 || dlResponse.status === 410
            ? 'VIDEO_RESULT_EXPIRED'
            : 'VIDEO_DOWNLOAD_FAILED',
          dlResponse.status === 404 || dlResponse.status === 410 ? 400 : 502,
          false,
        );
      }
      const reader = dlResponse.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          total += next.value.byteLength;
          if (total > VIDEO_MAX_BYTES) {
            throw new MediaProxyError('VIDEO_FILE_TOO_LARGE', 502, false);
          }
          chunks.push(next.value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      const bytes = Buffer.concat(chunks, total);
      res.writeHead(200, {
        'content-type': 'video/mp4',
        'content-length': String(bytes.length),
        'cache-control': 'no-store',
      });
      res.end(bytes);
      return;
    }

    const opMatch = pathname.match(/^\/v1\/evowork\/video-operations\/([A-Za-z0-9._-]{4,160})$/);
    if (req.method === 'GET' && opMatch) {
      const poll = await pollUpstreamVideo(routedModel, opMatch[1]!, ctx, controller.signal);
      await ctx.enterprise?.videoFinished(poll.providerTaskId, poll.status, poll.tokens);
      sendJson(res, 200, {
        providerTaskId: poll.providerTaskId,
        status: poll.status,
        hasDownload: poll.hasDownload,
        ...(poll.errorCode ? { errorCode: poll.errorCode } : {}),
        ...(poll.requestId ? { requestId: poll.requestId } : {}),
      });
      return;
    }

    if (req.method === 'DELETE' && opMatch) {
      const url = new URL(
        `contents/generations/tasks/${encodeURIComponent(opMatch[1]!)}`,
        ensureSlash(routedModel.baseUrl),
      ).href;
      const safe = await assertUpstreamSafe(url, {
        allowPrivate: ctx.allowPrivateUpstreams,
        resolve: ctx.dnsResolve,
      });
      if (!safe.ok) throw new MediaProxyError('VIDEO_ENDPOINT_INVALID', 400, false);
      let cancelRes: Response;
      try {
        cancelRes = await fetch(safe.url, {
          method: 'DELETE',
          redirect: 'error',
          headers: { authorization: `Bearer ${routedModel.apiKey}` },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        });
      } catch {
        throw new MediaProxyError('VIDEO_CANCEL_FAILED', 502, false);
      }
      await cancelRes.body?.cancel().catch(() => undefined);
      if (!cancelRes.ok && cancelRes.status !== 404) {
        throw new MediaProxyError('VIDEO_CANCEL_FAILED', 502, false);
      }
      if (cancelRes.ok) await ctx.enterprise?.videoFinished(opMatch[1]!, 'cancelled');
      sendJson(res, 200, { providerTaskId: opMatch[1], cancelled: cancelRes.ok });
      return;
    }

    sendJson(res, 404, { error: { code: 'VIDEO_ENDPOINT_NOT_FOUND', outcomeUnknown: false } });
  } catch (err) {
    if (controller.signal.aborted || res.destroyed) return;
    if (err instanceof MediaProxyError) {
      sendJson(res, err.status, {
        error: { code: err.code, outcomeUnknown: err.outcomeUnknown },
      });
      return;
    }
    ctx.logger?.error('identity.video_proxy.failed', errorFields(err));
    sendJson(res, 502, { error: { code: 'VIDEO_OUTCOME_UNKNOWN', outcomeUnknown: true } });
  }
}
