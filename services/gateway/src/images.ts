import type { IncomingMessage, ServerResponse } from 'node:http';

export const IMAGE_MODELS = [
  { id: 'doubao-seedream-5-0-flash-260915', name: 'Seedream 5.0 Flash' },
  { id: 'doubao-seedream-5-0-pro-260628', name: 'Seedream 5.0 Pro' },
] as const;
export const IMAGE_API_BASE = 'https://ark.cn-beijing.volces.com/api/v3/';
export const OPENAI_IMAGE_API_BASE = 'https://api.openai.com/v1/';
export const IMAGE_MAX_INPUTS = 4;
const PNG_PREFIX = 'data:image/png;base64,';
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_INPUT_CHARS = Math.ceil(MAX_INPUT_BYTES / 3) * 4 + PNG_PREFIX.length;
export const IMAGE_MAX_REQUEST_BYTES = IMAGE_MAX_INPUTS * MAX_INPUT_CHARS + 64 * 1024;
export const IMAGE_MAX_BYTES = 32 * 1024 * 1024;
export const IMAGE_CONFIGS_ENV = 'EVOWORK_IMAGE_MODELS';
export const HOSTED_IMAGE_MODELS_ENV = 'EVOWORK_HOSTED_IMAGE_MODELS';
export const IMAGE_KEY_ENV_PREFIX = 'EVOWORK_IMAGE_KEY_';
export const IMAGE_PROVIDERS = ['ark-seedream', 'openai-images'] as const;
export type ImageProviderKind = (typeof IMAGE_PROVIDERS)[number];
const RETIRED_IMAGE_MODELS = new Set(['Doubao-Seedream-5.0-lite', 'doubao-seedream-5-0-260128']);
const MAX_JSON = Math.ceil((IMAGE_MAX_BYTES * 4) / 3) + 1024 * 1024;

export interface HostedImageModelSpec {
  readonly id: string;
  readonly name: string;
  readonly provider: ImageProviderKind;
  readonly upstreamModel: string;
}

export interface ImageModelProfileSpec {
  readonly id: string;
  readonly name: string;
  readonly provider: ImageProviderKind;
  readonly upstreamModel: string;
  readonly baseUrl: string;
  readonly keyEnv: string;
}

export interface ResolvedImageModelProfile extends ImageModelProfileSpec {
  readonly apiKey: string;
}

export interface ImageProviderConfig {
  baseUrl: string;
  apiKey: string;
  provider?: ImageProviderKind | undefined;
  denied?: boolean | undefined;
  disabledModelIds?: readonly string[] | undefined;
  profiles?: readonly ResolvedImageModelProfile[] | undefined;
  fetchImpl?: typeof fetch | undefined;
}
export interface ImageRequest {
  model: string;
  prompt: string;
  image?: string | string[];
}
export interface ImageResponse {
  b64: string;
  model: string;
  generatedImages: number;
  requestId?: string;
}
export class ImageApiError extends Error {
  constructor(
    readonly code: string,
    readonly outcomeUnknown = false,
  ) {
    super(code);
    this.name = 'ImageApiError';
  }
}
export function normalizeArkImageModelAlias(value: string): string {
  const aliases: Record<string, string> = {
    'Doubao-Seedream-5.0-flash': IMAGE_MODELS[0].id,
    'Doubao-Seedream-5.0-pro': IMAGE_MODELS[1].id,
  };
  return aliases[value] ?? value;
}
export function imageModelId(value: string): string {
  const id = normalizeArkImageModelAlias(value);
  if (!IMAGE_MODELS.some((m) => m.id === id)) throw new ImageApiError('IMAGE_MODEL_UNSUPPORTED');
  return id;
}
export function imageBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ImageApiError('IMAGE_ENDPOINT_INVALID');
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  )
    throw new ImageApiError('IMAGE_ENDPOINT_INVALID');
  return url.href.replace(/\/+$/, '') + '/';
}
export function validateImageModelProfile(input: {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly provider?: unknown;
  readonly upstreamModel?: unknown;
  readonly baseUrl?: unknown;
  readonly keyEnv?: unknown;
}): ImageModelProfileSpec {
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(id)) {
    throw new ImageApiError('IMAGE_MODEL_INVALID');
  }
  const provider = input.provider;
  if (typeof provider !== 'string' || !IMAGE_PROVIDERS.includes(provider as ImageProviderKind)) {
    throw new ImageApiError('IMAGE_PROVIDER_UNSUPPORTED');
  }
  const rawUpstream = typeof input.upstreamModel === 'string' ? input.upstreamModel.trim() : '';
  if (!rawUpstream || rawUpstream.length > 128) {
    throw new ImageApiError('IMAGE_MODEL_INVALID');
  }
  if (provider === 'ark-seedream' && RETIRED_IMAGE_MODELS.has(rawUpstream)) {
    throw new ImageApiError('IMAGE_MODEL_UNSUPPORTED');
  }
  const upstreamModel =
    provider === 'ark-seedream' ? normalizeArkImageModelAlias(rawUpstream) : rawUpstream;
  const baseUrl = typeof input.baseUrl === 'string' ? imageBaseUrl(input.baseUrl.trim()) : '';
  if (!baseUrl) throw new ImageApiError('IMAGE_ENDPOINT_INVALID');
  const keyEnv = typeof input.keyEnv === 'string' ? input.keyEnv.trim() : '';
  if (!keyEnv || !/^[A-Z][A-Z0-9_]{1,63}$/.test(keyEnv)) {
    throw new ImageApiError('IMAGE_KEY_ENV_INVALID');
  }
  const name =
    typeof input.name === 'string' && input.name.trim()
      ? input.name.trim().slice(0, 80)
      : upstreamModel;
  return {
    id,
    name,
    provider: provider as ImageProviderKind,
    upstreamModel,
    baseUrl,
    keyEnv,
  };
}
export function encodeHostedImageModels(specs: readonly HostedImageModelSpec[]): string {
  return JSON.stringify(specs);
}
export function parseHostedImageModels(raw: string | undefined): {
  readonly specs: readonly HostedImageModelSpec[];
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
  const specs: HostedImageModelSpec[] = [];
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
      !IMAGE_PROVIDERS.includes(provider as ImageProviderKind) ||
      !rawUpstream ||
      rawUpstream.length > 128 ||
      seen.has(id)
    ) {
      dropped += 1;
      continue;
    }
    const upstreamModel =
      provider === 'ark-seedream' ? normalizeArkImageModelAlias(rawUpstream) : rawUpstream;
    const name =
      typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : upstreamModel;
    seen.add(id);
    specs.push({ id, name, provider: provider as ImageProviderKind, upstreamModel });
  }
  return { specs, dropped };
}
export function encodeImageModelProfiles(specs: readonly ImageModelProfileSpec[]): string {
  return JSON.stringify(specs);
}
export function parseImageModelProfiles(raw: string | undefined): {
  readonly specs: readonly ImageModelProfileSpec[];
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
  const specs: ImageModelProfileSpec[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      dropped += 1;
      continue;
    }
    try {
      const valid = validateImageModelProfile(item as Record<string, unknown>);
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
export async function boundedImageJson(response: Response): Promise<unknown> {
  if (!response.body) throw new ImageApiError('IMAGE_EMPTY_RESPONSE', true);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_JSON) throw new ImageApiError('IMAGE_RESPONSE_TOO_LARGE', true);
      parts.push(next.value);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
function validInputImage(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_INPUT_CHARS || !value.startsWith(PNG_PREFIX))
    return false;
  const data = value.slice(PNG_PREFIX.length);
  return (
    data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data) &&
    Buffer.byteLength(data, 'base64') <= MAX_INPUT_BYTES
  );
}
function parseImageRequestEnvelope(raw: unknown): ImageRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new ImageApiError('IMAGE_REQUEST_INVALID');
  const o = raw as Record<string, unknown>;
  if (
    Object.keys(o).some((k) => !['model', 'prompt', 'image'].includes(k)) ||
    typeof o.model !== 'string' ||
    !o.model.trim() ||
    typeof o.prompt !== 'string' ||
    !o.prompt.trim() ||
    o.prompt.length > 8000 ||
    (o.image !== undefined &&
      !(
        validInputImage(o.image) ||
        (Array.isArray(o.image) &&
          o.image.length >= 2 &&
          o.image.length <= IMAGE_MAX_INPUTS &&
          o.image.every(validInputImage))
      ))
  )
    throw new ImageApiError('IMAGE_REQUEST_INVALID');
  return {
    model: o.model.trim(),
    prompt: o.prompt,
    ...(o.image !== undefined ? { image: o.image } : {}),
  };
}
export function validateImageRequest(raw: unknown): ImageRequest {
  const envelope = parseImageRequestEnvelope(raw);
  return {
    ...envelope,
    model: imageModelId(envelope.model),
  };
}
function findImageProfile(
  config: ImageProviderConfig,
  requestedModel: string,
): ResolvedImageModelProfile | undefined {
  const profiles = config.profiles;
  if (!profiles?.length) return undefined;
  const byId = profiles.find((p) => p.id === requestedModel);
  if (byId) return byId;
  const normalized = normalizeArkImageModelAlias(requestedModel);
  return profiles.find(
    (p) =>
      p.id === normalized ||
      (p.provider === 'ark-seedream' && p.upstreamModel === normalized) ||
      p.upstreamModel === requestedModel,
  );
}
function hasConfiguredImageProvider(config?: ImageProviderConfig): boolean {
  if (!config) return false;
  if (config.apiKey) return true;
  return Boolean(config.profiles?.some((p) => p.apiKey.length > 0));
}
/** A paid POST is never replayed, redirected, or silently sent to another model. */
export async function generateImage(
  config: ImageProviderConfig,
  raw: unknown,
  signal: AbortSignal,
): Promise<ImageResponse> {
  if (config.denied) throw new ImageApiError('IMAGE_POLICY_DENIED');
  const envelope = parseImageRequestEnvelope(raw);
  const profile = findImageProfile(config, envelope.model);
  let targetProvider: ImageProviderKind;
  let targetBaseUrl: string;
  let targetApiKey: string;
  let targetUpstreamModel: string;
  let logicalModel: string;
  if (profile) {
    if (!profile.apiKey) throw new ImageApiError('IMAGE_NOT_CONFIGURED');
    if (profile.provider === 'ark-seedream' && RETIRED_IMAGE_MODELS.has(profile.upstreamModel)) {
      throw new ImageApiError('IMAGE_MODEL_UNSUPPORTED');
    }
    targetProvider = profile.provider;
    targetBaseUrl = imageBaseUrl(profile.baseUrl);
    targetApiKey = profile.apiKey;
    targetUpstreamModel = profile.upstreamModel;
    logicalModel = profile.id;
    if (
      config.disabledModelIds?.includes(profile.id) ||
      config.disabledModelIds?.includes(profile.upstreamModel)
    ) {
      throw new ImageApiError('IMAGE_POLICY_DENIED');
    }
  } else {
    if (!config.apiKey) throw new ImageApiError('IMAGE_NOT_CONFIGURED');
    const resolvedId = imageModelId(envelope.model);
    if (config.disabledModelIds?.includes(resolvedId))
      throw new ImageApiError('IMAGE_POLICY_DENIED');
    targetProvider = config.provider ?? 'ark-seedream';
    targetBaseUrl = imageBaseUrl(config.baseUrl);
    targetApiKey = config.apiKey;
    targetUpstreamModel = resolvedId;
    logicalModel = resolvedId;
  }

  let response: Response;
  try {
    if (targetProvider === 'openai-images') {
      if (envelope.image) {
        const images = typeof envelope.image === 'string' ? [envelope.image] : envelope.image;
        const form = new FormData();
        form.append('model', targetUpstreamModel);
        form.append('prompt', envelope.prompt);
        form.append('n', '1');
        // GPT Image returns base64 by default and does not accept response_format.
        if (!targetUpstreamModel.startsWith('gpt-image-'))
          form.append('response_format', 'b64_json');
        for (const [index, image] of images.entries()) {
          form.append(
            images.length === 1 ? 'image' : 'image[]',
            new Blob([Buffer.from(image.slice(PNG_PREFIX.length), 'base64')], {
              type: 'image/png',
            }),
            'input-' + (index + 1) + '.png',
          );
        }
        response = await (config.fetchImpl ?? fetch)(new URL('images/edits', targetBaseUrl), {
          method: 'POST',
          redirect: 'error',
          headers: { authorization: `Bearer ${targetApiKey}` },
          body: form,
          signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
        });
      } else {
        response = await (config.fetchImpl ?? fetch)(new URL('images/generations', targetBaseUrl), {
          method: 'POST',
          redirect: 'error',
          headers: {
            authorization: `Bearer ${targetApiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: targetUpstreamModel,
            prompt: envelope.prompt,
            n: 1,
            response_format: 'b64_json',
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
        });
      }
    } else {
      const url = new URL('images/generations', targetBaseUrl);
      response = await (config.fetchImpl ?? fetch)(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          authorization: `Bearer ${targetApiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: targetUpstreamModel,
          prompt: envelope.prompt,
          ...(envelope.image ? { image: envelope.image } : {}),
          size: '2K',
          output_format: 'png',
          response_format: 'b64_json',
          stream: false,
          watermark: true,
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
      });
    }
  } catch {
    throw new ImageApiError('IMAGE_OUTCOME_UNKNOWN', true);
  }
  if (!response.ok) {
    await response.body?.cancel();
    const codes: Record<number, string> = {
      400: 'IMAGE_PARAMETER_REJECTED',
      401: 'IMAGE_AUTH_FAILED',
      403: 'IMAGE_ACCESS_DENIED',
      404: 'IMAGE_MODEL_UNAVAILABLE',
      422: 'IMAGE_CONTENT_REJECTED',
      429: 'IMAGE_RATE_LIMITED',
    };
    throw new ImageApiError(
      codes[response.status] ?? 'IMAGE_UPSTREAM_FAILED',
      response.status >= 500,
    );
  }
  let data: unknown;
  try {
    data = await boundedImageJson(response);
  } catch (e) {
    if (e instanceof ImageApiError) throw e;
    throw new ImageApiError('IMAGE_INVALID_RESPONSE', true);
  }
  const result = data as { data?: { b64_json?: unknown }[]; usage?: { generated_images?: number } };
  const b64 = result?.data?.length === 1 ? result.data[0]?.b64_json : undefined;
  if (
    typeof b64 !== 'string' ||
    !b64 ||
    b64.length > MAX_JSON ||
    b64.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)
  )
    throw new ImageApiError('IMAGE_INVALID_RESPONSE', true);
  const bytes = Buffer.from(b64, 'base64');
  if (!bytes.length || bytes.length > IMAGE_MAX_BYTES || bytes.toString('base64') !== b64)
    throw new ImageApiError('IMAGE_INVALID_RESPONSE', true);
  const requestId = response.headers.get('x-request-id');
  return {
    b64,
    model: logicalModel,
    generatedImages: result.usage?.generated_images ?? 1,
    ...(requestId && /^[A-Za-z0-9_-]{1,200}$/.test(requestId) ? { requestId } : {}),
  };
}
async function fetchImageDirectoryIds(
  baseUrl: string,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<Set<unknown>> {
  const response = await fetchImpl(new URL('models', imageBaseUrl(baseUrl)), {
    headers: { authorization: 'Bearer ' + apiKey },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ImageApiError(
      response.status === 401
        ? 'IMAGE_AUTH_FAILED'
        : response.status === 403
          ? 'IMAGE_ACCESS_DENIED'
          : 'IMAGE_DIRECTORY_UNAVAILABLE',
    );
  }
  const directory = (await boundedImageJson(response)) as { data?: { id?: unknown }[] };
  if (!Array.isArray(directory?.data)) throw new ImageApiError('IMAGE_DIRECTORY_INVALID');
  return new Set(directory.data.map((m) => m.id));
}
export async function handleImageHttp(
  req: IncomingMessage,
  res: ServerResponse,
  config?: ImageProviderConfig,
  preparsedBody?: unknown,
): Promise<void> {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (!hasConfiguredImageProvider(config) || config?.denied) {
    json(403, {
      error: {
        code: config?.denied ? 'IMAGE_POLICY_DENIED' : 'IMAGE_NOT_CONFIGURED',
        outcomeUnknown: false,
      },
    });
    return;
  }
  const activeConfig = config as ImageProviderConfig;
  if (req.method === 'GET') {
    try {
      const fetchImpl = activeConfig.fetchImpl ?? fetch;
      const queryModelId = new URL(
        req.url ?? '/v1/evowork/image-models',
        'http://localhost',
      ).searchParams
        .get('modelId')
        ?.trim();
      if (queryModelId && activeConfig.profiles?.length) {
        const profile = findImageProfile(activeConfig, queryModelId);
        if (!profile) throw new ImageApiError('IMAGE_MODEL_UNSUPPORTED');
        if (!profile.apiKey) throw new ImageApiError('IMAGE_NOT_CONFIGURED');
        const ids = await fetchImageDirectoryIds(profile.baseUrl, profile.apiKey, fetchImpl);
        const disabled =
          Boolean(activeConfig.disabledModelIds?.includes(profile.id)) ||
          Boolean(activeConfig.disabledModelIds?.includes(profile.upstreamModel));
        json(200, {
          models: [
            {
              id: profile.id,
              name: profile.name,
              provider: profile.provider,
              upstreamModel: profile.upstreamModel,
              available: ids.has(profile.upstreamModel) && !disabled,
              generate: true,
              edit: true,
              evidence: 'directory',
              transparent: false,
              maxInputImages: IMAGE_MAX_INPUTS,
              maxOutputImages: 1,
              credentialSource: 'byok',
            },
          ],
        });
        return;
      }

      if (activeConfig.profiles?.length && !activeConfig.apiKey) {
        const cache = new Map<string, Set<unknown>>();
        const models = [];
        for (const profile of activeConfig.profiles) {
          if (!profile.apiKey) {
            models.push({
              id: profile.id,
              name: profile.name,
              provider: profile.provider,
              upstreamModel: profile.upstreamModel,
              available: false,
              generate: true,
              edit: true,
              evidence: 'directory',
              transparent: false,
              maxInputImages: IMAGE_MAX_INPUTS,
              maxOutputImages: 1,
              credentialSource: 'byok',
            });
            continue;
          }
          const cacheKey = `${profile.baseUrl}\u0000${profile.apiKey}`;
          let ids = cache.get(cacheKey);
          if (!ids) {
            ids = await fetchImageDirectoryIds(profile.baseUrl, profile.apiKey, fetchImpl);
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
            generate: true,
            edit: true,
            evidence: 'directory',
            transparent: false,
            maxInputImages: IMAGE_MAX_INPUTS,
            maxOutputImages: 1,
            credentialSource: 'byok',
          });
        }
        json(200, { models });
        return;
      }

      const ids = await fetchImageDirectoryIds(
        activeConfig.baseUrl,
        activeConfig.apiKey,
        fetchImpl,
      );
      json(200, {
        models: IMAGE_MODELS.map((m) => ({
          ...m,
          available: ids.has(m.id) && !activeConfig.disabledModelIds?.includes(m.id),
          generate: true,
          edit: true,
          evidence: 'directory',
          transparent: false,
          maxInputImages: IMAGE_MAX_INPUTS,
          maxOutputImages: 1,
          credentialSource: 'byok',
        })),
      });
    } catch (e) {
      json(400, {
        error: {
          code: e instanceof ImageApiError ? e.code : 'IMAGE_DIRECTORY_UNAVAILABLE',
          outcomeUnknown: false,
        },
      });
    }
    return;
  }
  let size = 0;
  const parts: Buffer[] = [];
  const controller = new AbortController();
  req.on('aborted', () => controller.abort());
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    let body: unknown;
    if (preparsedBody !== undefined) {
      body = preparsedBody;
    } else {
      for await (const part of req) {
        const bytes = part as Buffer;
        size += bytes.length;
        if (size > IMAGE_MAX_REQUEST_BYTES) throw new ImageApiError('IMAGE_REQUEST_TOO_LARGE');
        parts.push(bytes);
      }
      try {
        body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      } catch {
        throw new ImageApiError('IMAGE_REQUEST_INVALID');
      }
    }
    json(200, await generateImage(activeConfig, body, controller.signal));
  } catch (e) {
    const error = e instanceof ImageApiError ? e : new ImageApiError('IMAGE_OUTCOME_UNKNOWN', true);
    if (!res.destroyed)
      json(error.outcomeUnknown ? 502 : 400, {
        error: { code: error.code, outcomeUnknown: error.outcomeUnknown },
      });
  }
}
