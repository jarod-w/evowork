import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';

export const VIDEO_API_BASE = 'https://ark.cn-beijing.volces.com/api/v3/';
export const VIDEO_MAX_BYTES = 256 * 1024 * 1024;
export const VIDEO_ASSET_MAX_BYTES = 10 * 1024 * 1024;
export const VIDEO_ASSET_DEFAULT_TTL_MS = 20 * 60 * 1000;
export const VIDEO_ASSET_MAX_TTL_MS = 60 * 60 * 1000;
export const VIDEO_CONFIGS_ENV = 'EVOWORK_VIDEO_MODELS';
export const HOSTED_VIDEO_MODELS_ENV = 'EVOWORK_HOSTED_VIDEO_MODELS';
export const VIDEO_KEY_ENV_PREFIX = 'EVOWORK_VIDEO_KEY_';
export const VIDEO_PROVIDERS = ['ark-seedance'] as const;
export type VideoProviderKind = (typeof VIDEO_PROVIDERS)[number];
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_PROMPT_CHARS = 8000;
const MAX_REF_IMAGES = 4;

export interface HostedVideoModelSpec {
  readonly id: string;
  readonly name: string;
  readonly provider: VideoProviderKind;
  readonly upstreamModel: string;
}

export interface VideoModelProfileSpec {
  readonly id: string;
  readonly name: string;
  readonly provider: VideoProviderKind;
  readonly upstreamModel: string;
  readonly baseUrl: string;
  readonly keyEnv: string;
}

export interface ResolvedVideoModelProfile extends VideoModelProfileSpec {
  readonly apiKey: string;
}

export interface VideoCapabilities {
  readonly textToVideo: boolean;
  readonly imageToVideo: boolean;
  readonly firstLastFrame: boolean;
  readonly multiReferenceImages: number;
  readonly nativeAudio: boolean;
  readonly supportedResolutions: readonly string[];
  readonly supportedAspectRatios: readonly string[];
  readonly minDurationSec: number;
  readonly maxDurationSec: number;
  readonly referenceImageTransport: 'dataUri' | 'publicUrl' | 'providerAssetUpload';
  readonly supportsCancel: boolean;
  readonly supportsLookup: boolean;
  readonly resultUrlTtlHours: number;
}

export interface VideoModelSpec {
  readonly id: string;
  readonly name: string;
  readonly capabilities: VideoCapabilities;
}

const SEEDANCE_25_CAPABILITIES: VideoCapabilities = {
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
};

const SEEDANCE_26_CAPABILITIES: VideoCapabilities = {
  ...SEEDANCE_25_CAPABILITIES,
  supportedResolutions: ['720p', '1080p'],
};

const SEEDANCE_20_CAPABILITIES: VideoCapabilities = {
  ...SEEDANCE_25_CAPABILITIES,
  maxDurationSec: 12,
};

export const VIDEO_MODELS: readonly VideoModelSpec[] = [
  {
    id: 'doubao-seedance-2-5-260628',
    name: 'Seedance 2.5',
    capabilities: SEEDANCE_25_CAPABILITIES,
  },
  {
    id: 'doubao-seedance-2-6-flash-261215',
    name: 'Seedance 2.6 Flash',
    capabilities: SEEDANCE_26_CAPABILITIES,
  },
  {
    id: 'doubao-seedance-2-6-261215',
    name: 'Seedance 2.6',
    capabilities: SEEDANCE_26_CAPABILITIES,
  },
  {
    id: 'doubao-seedance-2-5-flash-261115',
    name: 'Seedance 2.5 Flash',
    capabilities: SEEDANCE_25_CAPABILITIES,
  },
  {
    id: 'doubao-seedance-2-0-fast-260128',
    name: 'Seedance 2.0 Fast',
    capabilities: SEEDANCE_20_CAPABILITIES,
  },
  {
    id: 'doubao-seedance-2-0-260128',
    name: 'Seedance 2.0',
    capabilities: SEEDANCE_20_CAPABILITIES,
  },
  {
    id: 'doubao-seedance-2-0-mini-260615',
    name: 'Seedance 2.0 Mini',
    capabilities: SEEDANCE_20_CAPABILITIES,
  },
] as const;

export type VideoRemoteStatus =
  'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired';

export interface VideoAssetRecord {
  readonly id: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
  readonly expiresAt: number;
}

export interface VideoAssetStore {
  put(bytes: Buffer, mimeType: string, ttlMs?: number): { id: string; expiresAt: number };
  get(id: string): VideoAssetRecord | undefined;
  delete(id: string): boolean;
  sweep(): number;
}

/**
 * 受控临时素材图床（VID-Q9，修订 D9/K6）。
 *
 * 仅用于视频模型 API 强制要求公网 HTTPS 参考素材 URL 的场景：
 * - 高熵不可枚举随机 ID、无列目录、无 `threadId` / `userId`
 * - 默认 TTL 20 分钟，硬上限 60 分钟，任务受理拉取或终态后主动删除
 * - 独立于 `services/identity`，不构成长期云盘（Q17）
 */
export function createEphemeralVideoAssetStore(
  now: () => number = () => Date.now(),
  maxEntries = 128,
): VideoAssetStore {
  const entries = new Map<string, VideoAssetRecord>();

  function sweep(): number {
    const t = now();
    let removed = 0;
    for (const [id, rec] of entries) {
      if (rec.expiresAt <= t) {
        entries.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  function put(bytes: Buffer, mimeType: string, ttlMs = VIDEO_ASSET_DEFAULT_TTL_MS) {
    sweep();
    if (!bytes.length || bytes.length > VIDEO_ASSET_MAX_BYTES) {
      throw new VideoApiError('VIDEO_ASSET_TOO_LARGE');
    }
    if (!['image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'audio/wav'].includes(mimeType)) {
      throw new VideoApiError('VIDEO_ASSET_MIME_UNSUPPORTED');
    }
    if (entries.size >= maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest) entries.delete(oldest);
    }
    const clampedTtl = Math.max(60_000, Math.min(VIDEO_ASSET_MAX_TTL_MS, Math.floor(ttlMs)));
    const id = randomBytes(24).toString('base64url');
    const expiresAt = now() + clampedTtl;
    entries.set(id, { id, mimeType, bytes: Buffer.from(bytes), expiresAt });
    return { id, expiresAt };
  }

  function get(id: string): VideoAssetRecord | undefined {
    const rec = entries.get(id);
    if (!rec) return undefined;
    if (rec.expiresAt <= now()) {
      entries.delete(id);
      return undefined;
    }
    return rec;
  }

  function del(id: string): boolean {
    return entries.delete(id);
  }

  return { put, get, delete: del, sweep };
}

export interface VideoProviderConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly denied?: boolean | undefined;
  readonly disabledModelIds?: readonly string[] | undefined;
  readonly allowedModelIds?: readonly string[] | undefined;
  readonly profiles?: readonly ResolvedVideoModelProfile[] | undefined;
  readonly allowLoopbackDownload?: boolean | undefined;
  readonly assetStore?: VideoAssetStore | undefined;
  readonly publicAssetBaseUrl?: string | undefined;
  readonly disableAssetRelay?: boolean | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface VideoSubmitRequest {
  readonly model: string;
  readonly prompt: string;
  readonly resolution: '480p' | '720p' | '1080p';
  readonly aspectRatio: '16:9' | '9:16' | '1:1' | '4:3' | '3:4';
  readonly durationSec: number;
  readonly generateAudio: boolean;
  readonly referenceImages?: readonly string[] | undefined;
}

export interface VideoSubmitResponse {
  readonly providerTaskId: string;
  readonly status: VideoRemoteStatus;
  readonly model: string;
  readonly requestId?: string | undefined;
}

export interface VideoPollResponse {
  readonly providerTaskId: string;
  readonly status: VideoRemoteStatus;
  readonly hasDownload: boolean;
  readonly downloadUrl?: string | undefined;
  readonly errorCode?: string | undefined;
  readonly requestId?: string | undefined;
}

export class VideoApiError extends Error {
  constructor(
    readonly code: string,
    readonly outcomeUnknown = false,
  ) {
    super(code);
    this.name = 'VideoApiError';
  }
}

export function normalizeArkVideoModelAlias(value: string): string {
  const aliases: Record<string, string> = {
    'Doubao-Seedance-2.6-flash': 'doubao-seedance-2-6-flash-261215',
    'Doubao-Seedance-2.6': 'doubao-seedance-2-6-261215',
    'Doubao-Seedance-2.5-flash': 'doubao-seedance-2-5-flash-261115',
    'Doubao-Seedance-2.5': 'doubao-seedance-2-5-260628',
    'Doubao-Seedance-2.0-fast': 'doubao-seedance-2-0-fast-260128',
    'Doubao-Seedance-2.0': 'doubao-seedance-2-0-260128',
    'Doubao-Seedance-2.0-mini': 'doubao-seedance-2-0-mini-260615',
  };
  return aliases[value] ?? value;
}

export function videoModelId(value: string, allowedModelIds?: readonly string[]): string {
  const id = normalizeArkVideoModelAlias(value);
  const known = VIDEO_MODELS.some((m) => m.id === id);
  const explicitlyAllowed = allowedModelIds?.includes(id) ?? false;
  if (!known && !explicitlyAllowed) throw new VideoApiError('VIDEO_MODEL_UNSUPPORTED');
  return id;
}

export function validateVideoModelProfile(input: {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly provider?: unknown;
  readonly upstreamModel?: unknown;
  readonly baseUrl?: unknown;
  readonly keyEnv?: unknown;
}): VideoModelProfileSpec {
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(id)) {
    throw new VideoApiError('VIDEO_MODEL_INVALID');
  }
  const provider = input.provider;
  if (typeof provider !== 'string' || !VIDEO_PROVIDERS.includes(provider as VideoProviderKind)) {
    throw new VideoApiError('VIDEO_PROVIDER_UNSUPPORTED');
  }
  const rawUpstream = typeof input.upstreamModel === 'string' ? input.upstreamModel.trim() : '';
  if (!rawUpstream || rawUpstream.length > 128) {
    throw new VideoApiError('VIDEO_MODEL_INVALID');
  }
  const upstreamModel = normalizeArkVideoModelAlias(rawUpstream);
  const baseUrl = typeof input.baseUrl === 'string' ? videoBaseUrl(input.baseUrl.trim()) : '';
  if (!baseUrl) throw new VideoApiError('VIDEO_ENDPOINT_INVALID');
  const keyEnv = typeof input.keyEnv === 'string' ? input.keyEnv.trim() : '';
  if (!keyEnv || !/^[A-Z][A-Z0-9_]{1,63}$/.test(keyEnv)) {
    throw new VideoApiError('VIDEO_KEY_ENV_INVALID');
  }
  const name =
    typeof input.name === 'string' && input.name.trim()
      ? input.name.trim().slice(0, 80)
      : upstreamModel;
  return {
    id,
    name,
    provider: provider as VideoProviderKind,
    upstreamModel,
    baseUrl,
    keyEnv,
  };
}

export function encodeHostedVideoModels(specs: readonly HostedVideoModelSpec[]): string {
  return JSON.stringify(specs);
}

export function parseHostedVideoModels(raw: string | undefined): {
  readonly specs: readonly HostedVideoModelSpec[];
  readonly dropped: number;
} {
  if (!raw || !raw.trim()) return { specs: [], dropped: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { specs: [], dropped: 1 };
  }
  if (!Array.isArray(parsed)) return { specs: [], dropped: 1 };
  const specs: HostedVideoModelSpec[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      dropped += 1;
      continue;
    }
    const o = item as Record<string, unknown>;
    const id = typeof o.id === 'string' ? o.id.trim() : '';
    const provider = o.provider;
    const rawUpstream = typeof o.upstreamModel === 'string' ? o.upstreamModel.trim() : '';
    if (
      !id ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(id) ||
      typeof provider !== 'string' ||
      !VIDEO_PROVIDERS.includes(provider as VideoProviderKind) ||
      !rawUpstream ||
      rawUpstream.length > 128 ||
      seen.has(id)
    ) {
      dropped += 1;
      continue;
    }
    const upstreamModel = normalizeArkVideoModelAlias(rawUpstream);
    const name =
      typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : upstreamModel;
    seen.add(id);
    specs.push({ id, name, provider: provider as VideoProviderKind, upstreamModel });
  }
  return { specs, dropped };
}

export function encodeVideoModelProfiles(specs: readonly VideoModelProfileSpec[]): string {
  return JSON.stringify(specs);
}

export function parseVideoModelProfiles(raw: string | undefined): {
  readonly specs: readonly VideoModelProfileSpec[];
  readonly dropped: number;
} {
  if (!raw || !raw.trim()) return { specs: [], dropped: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { specs: [], dropped: 1 };
  }
  if (!Array.isArray(parsed)) return { specs: [], dropped: 1 };
  const specs: VideoModelProfileSpec[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      dropped += 1;
      continue;
    }
    try {
      const valid = validateVideoModelProfile(item as Record<string, unknown>);
      if (seen.has(valid.id)) {
        dropped += 1;
        continue;
      }
      seen.add(valid.id);
      specs.push(valid);
    } catch {
      dropped += 1;
    }
  }
  return { specs, dropped };
}

export function videoBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new VideoApiError('VIDEO_ENDPOINT_INVALID');
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  ) {
    throw new VideoApiError('VIDEO_ENDPOINT_INVALID');
  }
  return url.href.replace(/\/+$/, '') + '/';
}

function isPrivateOrMetadataHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const ipKind = isIP(host);
  if (ipKind === 4) {
    const octets = host.split('.').map(Number);
    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true; // cloud metadata & link-local
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipKind === 6) {
    return (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80') ||
      host.startsWith('::ffff:127.') ||
      host.startsWith('::ffff:10.') ||
      host.startsWith('::ffff:169.254.')
    );
  }
  return false;
}

export function validateVideoDownloadUrl(raw: string, allowLoopback = false): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new VideoApiError('VIDEO_DOWNLOAD_URL_INVALID');
  }
  if (url.username || url.password) throw new VideoApiError('VIDEO_DOWNLOAD_URL_INVALID');
  const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (allowLoopback && isLoopback && (url.protocol === 'http:' || url.protocol === 'https:')) {
    return url;
  }
  if (url.protocol !== 'https:' || isPrivateOrMetadataHost(url.hostname)) {
    throw new VideoApiError('VIDEO_DOWNLOAD_URL_DENIED');
  }
  return url;
}

export async function boundedVideoJson(response: Response): Promise<unknown> {
  if (!response.body) throw new VideoApiError('VIDEO_EMPTY_RESPONSE', true);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_JSON_BYTES) throw new VideoApiError('VIDEO_RESPONSE_TOO_LARGE', true);
      parts.push(next.value);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function validReferenceImage(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 14 * 1024 * 1024) return false;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) return true;
  if (value.startsWith('https://')) {
    try {
      const parsed = new URL(value);
      return !parsed.username && !parsed.password && !isPrivateOrMetadataHost(parsed.hostname);
    } catch {
      return false;
    }
  }
  return false;
}

export function validateVideoSubmitRequest(
  raw: unknown,
  allowedModelIds?: readonly string[],
): VideoSubmitRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new VideoApiError('VIDEO_REQUEST_INVALID');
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
  if (Object.keys(o).some((k) => !allowedKeys.has(k))) {
    throw new VideoApiError('VIDEO_REQUEST_INVALID');
  }
  if (
    typeof o.model !== 'string' ||
    typeof o.prompt !== 'string' ||
    !o.prompt.trim() ||
    o.prompt.length > MAX_PROMPT_CHARS
  ) {
    throw new VideoApiError('VIDEO_REQUEST_INVALID');
  }
  const resolution = (o.resolution ?? '720p') as VideoSubmitRequest['resolution'];
  if (!['480p', '720p', '1080p'].includes(resolution)) {
    throw new VideoApiError('VIDEO_REQUEST_INVALID');
  }
  const aspectRatio = (o.aspectRatio ?? '16:9') as VideoSubmitRequest['aspectRatio'];
  if (!['16:9', '9:16', '1:1', '4:3', '3:4'].includes(aspectRatio)) {
    throw new VideoApiError('VIDEO_REQUEST_INVALID');
  }
  const durationSec = o.durationSec === undefined ? 5 : Number(o.durationSec);
  if (!Number.isInteger(durationSec) || durationSec < 4 || durationSec > 15) {
    throw new VideoApiError('VIDEO_REQUEST_INVALID');
  }
  const generateAudio = o.generateAudio === undefined ? true : Boolean(o.generateAudio);
  let referenceImages: string[] | undefined;
  if (o.referenceImages !== undefined) {
    if (
      !Array.isArray(o.referenceImages) ||
      o.referenceImages.length > MAX_REF_IMAGES ||
      o.referenceImages.some((item) => !validReferenceImage(item))
    ) {
      throw new VideoApiError('VIDEO_REQUEST_INVALID');
    }
    if (o.referenceImages.length > 0) referenceImages = o.referenceImages as string[];
  }
  return {
    model: videoModelId(o.model, allowedModelIds),
    prompt: o.prompt,
    resolution,
    aspectRatio,
    durationSec,
    generateAudio,
    ...(referenceImages ? { referenceImages } : {}),
  };
}

export function normalizeVideoRemoteStatus(raw: unknown): VideoRemoteStatus {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'queued' || s === 'pending' || s === 'submitted') return 'queued';
  if (s === 'running' || s === 'processing' || s === 'in_progress') return 'running';
  if (s === 'succeeded' || s === 'success' || s === 'completed') return 'succeeded';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'expired') return 'expired';
  if (s === 'failed' || s === 'error') return 'failed';
  throw new VideoApiError('VIDEO_INVALID_STATUS', true);
}

function validTaskId(taskId: string): string {
  if (!/^[A-Za-z0-9._-]{4,160}$/.test(taskId)) {
    throw new VideoApiError('VIDEO_TASK_ID_INVALID');
  }
  return taskId;
}

function findVideoProfile(
  config: VideoProviderConfig,
  requestedModel?: string | null,
  requestedBaseUrl?: string | null,
): ResolvedVideoModelProfile | undefined {
  const profiles = config.profiles;
  if (!profiles?.length) return undefined;
  const normBase = requestedBaseUrl?.trim()
    ? requestedBaseUrl.trim().replace(/\/+$/, '') + '/'
    : '';
  if (requestedModel?.trim()) {
    const raw = requestedModel.trim();
    const alias = normalizeArkVideoModelAlias(raw);
    if (normBase) {
      const exact = profiles.find(
        (p) =>
          p.baseUrl === normBase &&
          (p.id === raw || p.id === alias || p.upstreamModel === raw || p.upstreamModel === alias),
      );
      if (exact) return exact;
    }
    const byId = profiles.find((p) => p.id === raw || p.id === alias);
    if (byId) return byId;
    const byUpstream = profiles.find((p) => p.upstreamModel === raw || p.upstreamModel === alias);
    if (byUpstream) return byUpstream;
  }
  if (normBase) {
    const byBase = profiles.find((p) => p.baseUrl === normBase && p.apiKey.length > 0);
    if (byBase) return byBase;
  }
  return undefined;
}

function hasConfiguredVideoProvider(config?: VideoProviderConfig): boolean {
  if (!config) return false;
  if (config.apiKey) return true;
  return Boolean(config.profiles?.some((p) => p.apiKey.length > 0));
}

function effectiveVideoConfigForRoute(
  config: VideoProviderConfig,
  modelId?: string | null,
  baseUrl?: string | null,
): VideoProviderConfig {
  const profile = findVideoProfile(config, modelId, baseUrl);
  if (profile) {
    return {
      ...config,
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
    };
  }
  if (!config.apiKey) {
    const fallback = config.profiles?.find((p) => p.apiKey.length > 0);
    if (fallback) {
      return {
        ...config,
        baseUrl: fallback.baseUrl,
        apiKey: fallback.apiKey,
      };
    }
  }
  return config;
}

/** 付费异步创建：永不自动重试、永不重定向、永不静默换模型。 */
export async function submitVideoOperation(
  config: VideoProviderConfig,
  raw: unknown,
  signal: AbortSignal,
): Promise<VideoSubmitResponse> {
  if (config.denied) throw new VideoApiError('VIDEO_POLICY_DENIED');
  const rawModel =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>).model
      : undefined;
  const profile = typeof rawModel === 'string' ? findVideoProfile(config, rawModel) : undefined;
  const allowedIds = [
    ...(config.allowedModelIds ?? []),
    ...(profile ? [profile.id, profile.upstreamModel] : []),
  ];
  const input = validateVideoSubmitRequest(raw, allowedIds);
  const targetBaseUrl = profile ? profile.baseUrl : config.baseUrl;
  const targetApiKey = profile ? profile.apiKey : config.apiKey;
  const targetUpstreamModel = profile ? profile.upstreamModel : input.model;
  const logicalModel = profile ? profile.id : input.model;
  if (!targetApiKey) throw new VideoApiError('VIDEO_NOT_CONFIGURED');
  if (
    config.disabledModelIds?.includes(logicalModel) ||
    config.disabledModelIds?.includes(targetUpstreamModel)
  ) {
    throw new VideoApiError('VIDEO_POLICY_DENIED');
  }

  const content: Array<Record<string, unknown>> = [{ type: 'text', text: input.prompt }];
  for (const imageUrl of input.referenceImages ?? []) {
    content.push({ type: 'image_url', image_url: { url: imageUrl } });
  }

  const url = new URL('contents/generations/tasks', videoBaseUrl(targetBaseUrl));
  let response: Response;
  try {
    response = await (config.fetchImpl ?? fetch)(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${targetApiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: targetUpstreamModel,
        content,
        resolution: input.resolution,
        // 火山方舟首帧/首尾帧图生视频的画幅跟随首帧图片，传入 ratio 会返回 TaskTypeConstraint 400
        ...(input.referenceImages?.length ? {} : { ratio: input.aspectRatio }),
        duration: input.durationSec,
        generate_audio: input.generateAudio,
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    });
  } catch {
    throw new VideoApiError('VIDEO_OUTCOME_UNKNOWN', true);
  }

  if (!response.ok) {
    let upstreamCode: string | undefined;
    try {
      const errBody = (await boundedVideoJson(response)) as { error?: { code?: unknown } };
      if (typeof errBody?.error?.code === 'string') upstreamCode = errBody.error.code;
    } catch {
      await response.body?.cancel().catch(() => undefined);
    }
    if (upstreamCode === 'ModelNotOpen') {
      throw new VideoApiError('VIDEO_MODEL_NOT_ACTIVATED', false);
    }
    const codes: Record<number, string> = {
      400: 'VIDEO_PARAMETER_REJECTED',
      401: 'VIDEO_AUTH_FAILED',
      403: 'VIDEO_ACCESS_DENIED',
      404: 'VIDEO_MODEL_UNAVAILABLE',
      422: 'VIDEO_CONTENT_REJECTED',
      429: 'VIDEO_RATE_LIMITED',
    };
    throw new VideoApiError(
      codes[response.status] ?? 'VIDEO_UPSTREAM_FAILED',
      response.status >= 500,
    );
  }

  let data: unknown;
  try {
    data = await boundedVideoJson(response);
  } catch (e) {
    if (e instanceof VideoApiError) throw e;
    throw new VideoApiError('VIDEO_INVALID_RESPONSE', true);
  }

  const body = data as {
    id?: unknown;
    task_id?: unknown;
    status?: unknown;
    data?: { id?: unknown; task_id?: unknown; status?: unknown };
  };
  const taskIdRaw = body?.id ?? body?.task_id ?? body?.data?.task_id ?? body?.data?.id;
  if (typeof taskIdRaw !== 'string' || !/^[A-Za-z0-9._-]{4,160}$/.test(taskIdRaw)) {
    throw new VideoApiError('VIDEO_INVALID_RESPONSE', true);
  }
  const statusRaw = body?.status ?? body?.data?.status ?? 'queued';
  const requestId = response.headers.get('x-request-id');
  return {
    providerTaskId: taskIdRaw,
    status: normalizeVideoRemoteStatus(statusRaw),
    model: logicalModel,
    ...(requestId && /^[A-Za-z0-9_-]{1,200}$/.test(requestId) ? { requestId } : {}),
  };
}

/** 只读状态轮询：不创建新计费。 */
export async function pollVideoOperation(
  config: VideoProviderConfig,
  rawTaskId: string,
  signal: AbortSignal,
): Promise<VideoPollResponse> {
  if (config.denied) throw new VideoApiError('VIDEO_POLICY_DENIED');
  if (!config.apiKey) throw new VideoApiError('VIDEO_NOT_CONFIGURED');
  const taskId = validTaskId(rawTaskId);
  const url = new URL(
    `contents/generations/tasks/${encodeURIComponent(taskId)}`,
    videoBaseUrl(config.baseUrl),
  );
  let response: Response;
  try {
    response = await (config.fetchImpl ?? fetch)(url, {
      method: 'GET',
      redirect: 'error',
      headers: { authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
  } catch {
    throw new VideoApiError('VIDEO_POLL_FAILED', false);
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) throw new VideoApiError('VIDEO_TASK_NOT_FOUND');
    if (response.status === 401) throw new VideoApiError('VIDEO_AUTH_FAILED');
    if (response.status === 403) throw new VideoApiError('VIDEO_ACCESS_DENIED');
    throw new VideoApiError('VIDEO_POLL_FAILED');
  }
  let data: unknown;
  try {
    data = await boundedVideoJson(response);
  } catch (e) {
    if (e instanceof VideoApiError) throw e;
    throw new VideoApiError('VIDEO_INVALID_RESPONSE');
  }
  const body = data as {
    status?: unknown;
    content?: { video_url?: unknown };
    video_url?: unknown;
    error?: { code?: unknown };
    data?: {
      status?: unknown;
      content?: { video_url?: unknown };
      video_url?: unknown;
      error?: { code?: unknown };
    };
  };
  const status = normalizeVideoRemoteStatus(body?.status ?? body?.data?.status);
  const rawUrl =
    body?.content?.video_url ??
    body?.data?.content?.video_url ??
    body?.data?.video_url ??
    body?.video_url;
  let downloadUrl: string | undefined;
  if (status === 'succeeded' && typeof rawUrl === 'string' && rawUrl) {
    downloadUrl = validateVideoDownloadUrl(rawUrl, config.allowLoopbackDownload).href;
  }
  const errCodeRaw = body?.error?.code ?? body?.data?.error?.code;
  const requestId = response.headers.get('x-request-id');
  return {
    providerTaskId: taskId,
    status,
    hasDownload: Boolean(downloadUrl),
    ...(downloadUrl ? { downloadUrl } : {}),
    ...(typeof errCodeRaw === 'string' && errCodeRaw ? { errorCode: errCodeRaw } : {}),
    ...(requestId && /^[A-Za-z0-9_-]{1,200}$/.test(requestId) ? { requestId } : {}),
  };
}

/** 尽力取消上游异步任务（不承诺退款）。 */
export async function cancelVideoOperation(
  config: VideoProviderConfig,
  rawTaskId: string,
  signal: AbortSignal,
): Promise<{ providerTaskId: string; cancelled: boolean }> {
  if (config.denied) throw new VideoApiError('VIDEO_POLICY_DENIED');
  if (!config.apiKey) throw new VideoApiError('VIDEO_NOT_CONFIGURED');
  const taskId = validTaskId(rawTaskId);
  const url = new URL(
    `contents/generations/tasks/${encodeURIComponent(taskId)}`,
    videoBaseUrl(config.baseUrl),
  );
  let response: Response;
  try {
    response = await (config.fetchImpl ?? fetch)(url, {
      method: 'DELETE',
      redirect: 'error',
      headers: { authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
  } catch {
    throw new VideoApiError('VIDEO_CANCEL_FAILED');
  }
  await response.body?.cancel().catch(() => undefined);
  if (!response.ok && response.status !== 404) {
    throw new VideoApiError('VIDEO_CANCEL_FAILED');
  }
  return { providerTaskId: taskId, cancelled: response.ok };
}

/** 流式下载校验后的视频内容（不向结果域发送 API Key/Cookie，限制 256 MiB）。 */
export async function downloadVideoBytes(
  config: VideoProviderConfig,
  rawDownloadUrl: string,
  signal: AbortSignal,
): Promise<Buffer> {
  const url = validateVideoDownloadUrl(rawDownloadUrl, config.allowLoopbackDownload);
  let response: Response;
  try {
    response = await (config.fetchImpl ?? fetch)(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
    });
  } catch {
    throw new VideoApiError('VIDEO_DOWNLOAD_FAILED');
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw new VideoApiError(
      response.status === 404 || response.status === 410
        ? 'VIDEO_RESULT_EXPIRED'
        : 'VIDEO_DOWNLOAD_FAILED',
    );
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > VIDEO_MAX_BYTES) throw new VideoApiError('VIDEO_FILE_TOO_LARGE');
      chunks.push(next.value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  let size = 0;
  const parts: Buffer[] = [];
  for await (const part of req) {
    const bytes = part as Buffer;
    size += bytes.length;
    if (size > maxBytes) throw new VideoApiError('VIDEO_REQUEST_TOO_LARGE');
    parts.push(bytes);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
  } catch {
    throw new VideoApiError('VIDEO_REQUEST_INVALID');
  }
}

export async function handleVideoHttp(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  config?: VideoProviderConfig,
  preparsedBody?: unknown,
): Promise<void> {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  // 短时效受控临时素材下载（仅凭高熵 token，供厂商拉取；须显式启用且不禁用）
  const assetMatch = pathname.match(/^\/v1\/evowork\/video-assets\/([A-Za-z0-9_-]{16,128})$/);
  if (req.method === 'GET' && assetMatch) {
    if (config?.disableAssetRelay || !config?.assetStore) {
      json(404, { error: { code: 'VIDEO_ASSET_NOT_FOUND', outcomeUnknown: false } });
      return;
    }
    const rec = config.assetStore.get(assetMatch[1]!);
    if (!rec) {
      json(404, { error: { code: 'VIDEO_ASSET_EXPIRED', outcomeUnknown: false } });
      return;
    }
    res.writeHead(200, {
      'content-type': rec.mimeType,
      'content-length': String(rec.bytes.length),
      'cache-control': 'no-store',
    });
    res.end(rec.bytes);
    return;
  }

  if (!hasConfiguredVideoProvider(config) || config?.denied) {
    json(403, {
      error: {
        code: config?.denied ? 'VIDEO_POLICY_DENIED' : 'VIDEO_NOT_CONFIGURED',
        outcomeUnknown: false,
      },
    });
    return;
  }
  const activeConfig = config as VideoProviderConfig;

  const controller = new AbortController();
  req.on('aborted', () => controller.abort());
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const searchParams = new URL(req.url ?? pathname, 'http://localhost').searchParams;
  const queryModelId = searchParams.get('modelId')?.trim() || undefined;
  const queryBaseUrl = searchParams.get('baseUrl')?.trim() || undefined;

  async function fetchVideoDirectoryIds(baseUrl: string, apiKey: string): Promise<Set<unknown>> {
    const response = await (activeConfig.fetchImpl ?? fetch)(
      new URL('models', videoBaseUrl(baseUrl)),
      {
        headers: { authorization: 'Bearer ' + apiKey },
        redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new VideoApiError(
        response.status === 401
          ? 'VIDEO_AUTH_FAILED'
          : response.status === 403
            ? 'VIDEO_ACCESS_DENIED'
            : 'VIDEO_DIRECTORY_UNAVAILABLE',
      );
    }
    const directory = (await boundedVideoJson(response)) as { data?: { id?: unknown }[] };
    if (!Array.isArray(directory?.data)) throw new VideoApiError('VIDEO_DIRECTORY_INVALID');
    return new Set(directory.data.map((m) => m.id));
  }

  try {
    // 1. 只读模型目录（不收费）
    if (req.method === 'GET' && pathname === '/v1/evowork/video-models') {
      if (queryModelId && activeConfig.profiles?.length) {
        const profile = findVideoProfile(activeConfig, queryModelId, queryBaseUrl);
        if (!profile) throw new VideoApiError('VIDEO_MODEL_UNSUPPORTED');
        if (!profile.apiKey) throw new VideoApiError('VIDEO_NOT_CONFIGURED');
        const ids = await fetchVideoDirectoryIds(profile.baseUrl, profile.apiKey);
        const disabled =
          Boolean(activeConfig.disabledModelIds?.includes(profile.id)) ||
          Boolean(activeConfig.disabledModelIds?.includes(profile.upstreamModel));
        const spec = VIDEO_MODELS.find((m) => m.id === profile.upstreamModel);
        json(200, {
          models: [
            {
              id: profile.id,
              name: profile.name,
              provider: profile.provider,
              upstreamModel: profile.upstreamModel,
              available: ids.has(profile.upstreamModel) && !disabled,
              evidence: 'directory',
              credentialSource: 'byok',
              capabilities: spec?.capabilities ?? SEEDANCE_25_CAPABILITIES,
            },
          ],
        });
        return;
      }

      if (activeConfig.profiles?.length && !activeConfig.apiKey) {
        const cache = new Map<string, Set<unknown>>();
        const models = [];
        for (const profile of activeConfig.profiles) {
          const spec = VIDEO_MODELS.find((m) => m.id === profile.upstreamModel);
          if (!profile.apiKey) {
            models.push({
              id: profile.id,
              name: profile.name,
              provider: profile.provider,
              upstreamModel: profile.upstreamModel,
              available: false,
              evidence: 'directory',
              credentialSource: 'byok',
              capabilities: spec?.capabilities ?? SEEDANCE_25_CAPABILITIES,
            });
            continue;
          }
          const cacheKey = `${profile.baseUrl}\u0000${profile.apiKey}`;
          let ids = cache.get(cacheKey);
          if (!ids) {
            ids = await fetchVideoDirectoryIds(profile.baseUrl, profile.apiKey);
            cache.set(cacheKey, ids);
          }
          const disabled =
            Boolean(activeConfig.disabledModelIds?.includes(profile.id)) ||
            Boolean(activeConfig.disabledModelIds?.includes(profile.upstreamModel));
          models.push({
            id: profile.id,
            name: profile.name,
            provider: profile.provider,
            upstreamModel: profile.upstreamModel,
            available: ids.has(profile.upstreamModel) && !disabled,
            evidence: 'directory',
            credentialSource: 'byok',
            capabilities: spec?.capabilities ?? SEEDANCE_25_CAPABILITIES,
          });
        }
        json(200, { models });
        return;
      }

      const ids = await fetchVideoDirectoryIds(activeConfig.baseUrl, activeConfig.apiKey);
      json(200, {
        models: VIDEO_MODELS.map((m) => ({
          id: m.id,
          name: m.name,
          available: ids.has(m.id) && !activeConfig.disabledModelIds?.includes(m.id),
          evidence: 'directory',
          credentialSource: 'byok',
          capabilities: m.capabilities,
        })),
      });
      return;
    }

    // 2. 受控临时素材图床上传 / 主动删除（VID-Q9）
    if (req.method === 'POST' && pathname === '/v1/evowork/video-assets') {
      if (activeConfig.disableAssetRelay || !activeConfig.assetStore) {
        throw new VideoApiError('VIDEO_ASSET_RELAY_DISABLED');
      }
      const body = (await readJsonBody(req, 15 * 1024 * 1024)) as {
        dataUri?: unknown;
        ttlMs?: unknown;
      };
      if (typeof body?.dataUri !== 'string') throw new VideoApiError('VIDEO_REQUEST_INVALID');
      const match = body.dataUri.match(
        /^data:(image\/png|image\/jpeg|image\/webp|audio\/mpeg|audio\/wav);base64,([A-Za-z0-9+/]+=*)$/,
      );
      if (!match) throw new VideoApiError('VIDEO_ASSET_MIME_UNSUPPORTED');
      const bytes = Buffer.from(match[2]!, 'base64');
      const ttl = typeof body.ttlMs === 'number' ? body.ttlMs : VIDEO_ASSET_DEFAULT_TTL_MS;
      const saved = activeConfig.assetStore.put(bytes, match[1]!, ttl);
      const base = activeConfig.publicAssetBaseUrl
        ? activeConfig.publicAssetBaseUrl.replace(/\/+$/, '')
        : '';
      json(201, {
        assetId: saved.id,
        expiresAt: saved.expiresAt,
        ...(base ? { url: `${base}/v1/evowork/video-assets/${saved.id}` } : {}),
      });
      return;
    }
    if (req.method === 'DELETE' && assetMatch) {
      const deleted = activeConfig.assetStore?.delete(assetMatch[1]!) ?? false;
      json(200, { assetId: assetMatch[1], deleted });
      return;
    }

    // 3. 创建异步视频任务
    if (req.method === 'POST' && pathname === '/v1/evowork/video-operations') {
      const body =
        preparsedBody !== undefined ? preparsedBody : await readJsonBody(req, 16 * 1024 * 1024);
      json(200, await submitVideoOperation(activeConfig, body, controller.signal));
      return;
    }

    // 4. 查询 / 取消 / 流式下载异步视频任务（按原任务 modelId / baseUrl 路由，避免改配置后打错上游）
    const routedConfig = effectiveVideoConfigForRoute(activeConfig, queryModelId, queryBaseUrl);
    const opDownload = pathname.match(
      /^\/v1\/evowork\/video-operations\/([A-Za-z0-9._-]{4,160})\/download$/,
    );
    if (req.method === 'GET' && opDownload) {
      const poll = await pollVideoOperation(routedConfig, opDownload[1]!, controller.signal);
      if (poll.status !== 'succeeded' || !poll.downloadUrl) {
        throw new VideoApiError('VIDEO_RESULT_NOT_READY');
      }
      const bytes = await downloadVideoBytes(routedConfig, poll.downloadUrl, controller.signal);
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
      const poll = await pollVideoOperation(routedConfig, opMatch[1]!, controller.signal);
      // 不向客户端渲染层直接泄露厂商签名 URL，客户端统一走受控 /download 端点
      json(200, {
        providerTaskId: poll.providerTaskId,
        status: poll.status,
        hasDownload: poll.hasDownload,
        ...(poll.errorCode ? { errorCode: poll.errorCode } : {}),
        ...(poll.requestId ? { requestId: poll.requestId } : {}),
      });
      return;
    }

    if (req.method === 'DELETE' && opMatch) {
      json(200, await cancelVideoOperation(routedConfig, opMatch[1]!, controller.signal));
      return;
    }

    json(404, { error: { code: 'VIDEO_ENDPOINT_NOT_FOUND', outcomeUnknown: false } });
  } catch (e) {
    const error = e instanceof VideoApiError ? e : new VideoApiError('VIDEO_OUTCOME_UNKNOWN', true);
    if (!res.destroyed) {
      json(error.outcomeUnknown ? 502 : 400, {
        error: { code: error.code, outcomeUnknown: error.outcomeUnknown },
      });
    }
  }
}
