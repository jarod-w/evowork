import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';

export const TTS_VOLCENGINE_V1_URL = 'https://openspeech.bytedance.com/api/v1/tts';
export const TTS_VOLCENGINE_V3_URL = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional';
export const TTS_MAX_TEXT_CHARS = 3000;
export const TTS_MAX_SEGMENT_CHARS = 500;
export const TTS_MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_JSON_BYTES = 256 * 1024;

export type TtsProviderMode = 'volcengine-v1' | 'volcengine-v3' | 'openai-compat';

export interface TtsVoiceSpec {
  readonly id: string;
  readonly name: string;
  readonly provider: 'volcengine' | 'openai-compat';
}

export const TTS_VOICES: readonly TtsVoiceSpec[] = [
  {
    id: 'zh_female_shuangkuaisisi_moon_bigtts',
    name: '爽快思思（活力电商女声）',
    provider: 'volcengine',
  },
  {
    id: 'zh_male_wennuanahu_moon_bigtts',
    name: '温暖阿虎（科技宣传男声）',
    provider: 'volcengine',
  },
  {
    id: 'zh_female_cancan_mars_bigtts',
    name: '灿灿（清亮广告女声）',
    provider: 'volcengine',
  },
  {
    id: 'zh_male_shaonianzixin_moon_bigtts',
    name: '少年梓辛（年轻产品男声）',
    provider: 'volcengine',
  },
  {
    id: 'alloy',
    name: 'Alloy（兼容接口通用）',
    provider: 'openai-compat',
  },
  {
    id: 'nova',
    name: 'Nova（兼容接口女声）',
    provider: 'openai-compat',
  },
];

export interface TtsProviderConfig {
  readonly mode: TtsProviderMode;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly appId?: string | undefined;
  readonly cluster?: string | undefined;
  readonly resourceId?: string | undefined;
  readonly model?: string | undefined;
  readonly denied?: boolean | undefined;
  readonly fetchFn?: typeof fetch | undefined;
}

export interface TtsSynthesizeRequest {
  readonly text: string;
  readonly voice?: string | undefined;
  readonly speed?: number | undefined;
  readonly model?: string | undefined;
}

export interface TtsSynthesizeResponse {
  readonly audioBase64: string;
  readonly format: 'mp3' | 'wav';
  readonly durationMs: number | null;
  readonly voice: string;
}

export class TtsApiError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
    readonly outcomeUnknown = false,
  ) {
    super(code);
    this.name = 'TtsApiError';
  }
}

function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (isIP(h) === 4) {
    const [a = 0, b = 0] = h.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (isIP(h) === 6) {
    return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80');
  }
  return false;
}

export function ttsProviderMode(raw: string | undefined): TtsProviderMode {
  if (raw === 'volcengine-v3' || raw === 'openai-compat') return raw;
  return 'volcengine-v1';
}

export function ttsBaseUrl(
  raw: string | undefined,
  mode: TtsProviderMode = 'volcengine-v1',
): string {
  const fallback =
    mode === 'volcengine-v3'
      ? TTS_VOLCENGINE_V3_URL
      : mode === 'openai-compat'
        ? 'https://api.openai.com/v1/audio/speech'
        : TTS_VOLCENGINE_V1_URL;
  const trimmed = raw?.trim() || fallback;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new TtsApiError('TTS_URL_INVALID', 400);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new TtsApiError('TTS_URL_INVALID', 400);
  }
  if (isPrivateHost(parsed.hostname)) {
    throw new TtsApiError('TTS_URL_PRIVATE_HOST', 400);
  }
  return parsed.toString();
}

export function ttsVoiceId(raw: string | undefined, mode: TtsProviderMode): string {
  const trimmed = raw?.trim();
  if (trimmed && /^[A-Za-z0-9._-]{1,80}$/.test(trimmed)) return trimmed;
  return mode === 'openai-compat' ? 'alloy' : TTS_VOICES[0]!.id;
}

function clampSpeed(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) return 1.0;
  return Math.max(0.5, Math.min(2.0, Math.round(raw * 100) / 100));
}

function readJsonBody(
  req: IncomingMessage,
  maxBytes = MAX_JSON_BYTES,
): Promise<Record<string, unknown>> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new TtsApiError('TTS_PAYLOAD_TOO_LARGE', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new TtsApiError('TTS_REQUEST_INVALID', 400));
          return;
        }
        resolvePromise(parsed as Record<string, unknown>);
      } catch {
        reject(new TtsApiError('TTS_REQUEST_INVALID', 400));
      }
    });
    req.on('error', () => reject(new TtsApiError('TTS_REQUEST_INVALID', 400)));
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

/**
 * 估算音频时长（毫秒）：仅在服务商未返回 `duration` 时按 MP3 字节率或 WAV 头回退计算。
 * 若上游返回精准毫秒数（如火山豆包 v1 `addition.duration`）则直接采信。
 */
export function detectAudioDurationMs(bytes: Buffer, format: 'mp3' | 'wav'): number | null {
  if (format === 'wav' && bytes.length >= 44 && bytes.subarray(0, 4).toString('ascii') === 'RIFF') {
    const byteRate = bytes.readUInt32LE(28);
    if (byteRate > 0) {
      const dataBytes = Math.max(0, bytes.length - 44);
      return Math.round((dataBytes / byteRate) * 1000);
    }
  }
  return null;
}

/** 网关内受控语音合成：仅发本次待播报文本与音色参数，密钥与路由封装在网关内（K4/K6）。 */
export async function synthesizeTtsUpstream(
  provider: TtsProviderConfig,
  input: TtsSynthesizeRequest,
  signal?: AbortSignal,
): Promise<TtsSynthesizeResponse> {
  if (provider.denied || !provider.apiKey.trim()) {
    throw new TtsApiError('TTS_DISABLED', 403);
  }
  const text = input.text.trim();
  if (!text || text.length > TTS_MAX_SEGMENT_CHARS) {
    throw new TtsApiError('TTS_TEXT_INVALID', 400);
  }
  const mode = provider.mode;
  const voice = ttsVoiceId(input.voice, mode);
  const speed = clampSpeed(input.speed);
  const fetchFn = provider.fetchFn ?? fetch;
  const endpoint = ttsBaseUrl(provider.baseUrl, mode);
  const effectiveSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    : AbortSignal.timeout(45_000);

  if (mode === 'volcengine-v1') {
    const appId = provider.appId?.trim();
    if (!appId) throw new TtsApiError('TTS_APP_ID_MISSING', 400);
    const body = {
      app: {
        appid: appId,
        token: provider.apiKey,
        cluster: provider.cluster?.trim() || 'volcano_tts',
      },
      user: { uid: 'evowork-local' },
      audio: {
        voice_type: voice,
        encoding: 'mp3',
        speed_ratio: speed,
        volume_ratio: 1.0,
        pitch_ratio: 1.0,
        rate: 24000,
      },
      request: {
        reqid: randomUUID(),
        text,
        text_type: 'plain',
        operation: 'query',
      },
    };
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer;${provider.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: effectiveSignal,
      redirect: 'error',
    });
    if (!res.ok) {
      throw new TtsApiError(
        res.status === 401 || res.status === 403 ? 'TTS_AUTH_FAILED' : 'TTS_UPSTREAM_FAILED',
        res.status >= 500 ? 502 : 400,
      );
    }
    const json = (await res.json()) as {
      code?: number;
      message?: string;
      data?: string;
      addition?: { duration?: number | string };
    };
    if (json.code !== 3000 || typeof json.data !== 'string' || !json.data) {
      throw new TtsApiError('TTS_UPSTREAM_REJECTED', 502);
    }
    const audioBuf = Buffer.from(json.data, 'base64');
    if (audioBuf.length === 0 || audioBuf.length > TTS_MAX_AUDIO_BYTES) {
      throw new TtsApiError('TTS_AUDIO_INVALID', 502);
    }
    const rawDur = Number(json.addition?.duration);
    const durationMs = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : null;
    return {
      audioBase64: audioBuf.toString('base64'),
      format: 'mp3',
      durationMs,
      voice,
    };
  }

  if (mode === 'volcengine-v3') {
    const body = {
      user: { uid: 'evowork-local' },
      req_params: {
        text,
        speaker: voice,
        audio_params: {
          format: 'mp3',
          sample_rate: 24000,
          speech_rate: Math.round((speed - 1) * 100),
        },
      },
    };
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-api-resource-id': provider.resourceId?.trim() || 'seed-tts-2.0',
    };
    if (provider.appId?.trim()) {
      headers['x-api-app-id'] = provider.appId.trim();
      headers['x-api-access-key'] = provider.apiKey;
    } else {
      headers['x-api-key'] = provider.apiKey;
    }
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: effectiveSignal,
      redirect: 'error',
    });
    if (!res.ok) {
      throw new TtsApiError(
        res.status === 401 || res.status === 403 ? 'TTS_AUTH_FAILED' : 'TTS_UPSTREAM_FAILED',
        res.status >= 500 ? 502 : 400,
      );
    }
    // v3 unidirectional 可能返回分块 JSON 行或单条 JSON
    const rawText = await res.text();
    const audioChunks: Buffer[] = [];
    for (const line of rawText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const frame = JSON.parse(trimmed) as { code?: number; data?: string };
      if (typeof frame.data === 'string' && frame.data.length > 0) {
        audioChunks.push(Buffer.from(frame.data, 'base64'));
      }
    }
    const audioBuf = Buffer.concat(audioChunks);
    if (audioBuf.length === 0 || audioBuf.length > TTS_MAX_AUDIO_BYTES) {
      throw new TtsApiError('TTS_AUDIO_INVALID', 502);
    }
    return {
      audioBase64: audioBuf.toString('base64'),
      format: 'mp3',
      durationMs: null,
      voice,
    };
  }

  // openai-compat: POST <baseUrl>（或 <baseUrl>/audio/speech）
  const speechUrl = endpoint.endsWith('/audio/speech')
    ? endpoint
    : `${endpoint.replace(/\/$/, '')}/audio/speech`;
  const res = await fetchFn(speechUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${provider.apiKey}`,
    },
    body: JSON.stringify({
      model: input.model?.trim() || provider.model?.trim() || 'tts-1',
      voice,
      input: text,
      speed,
      response_format: 'mp3',
    }),
    signal: effectiveSignal,
    redirect: 'error',
  });
  if (!res.ok) {
    throw new TtsApiError(
      res.status === 401 || res.status === 403 ? 'TTS_AUTH_FAILED' : 'TTS_UPSTREAM_FAILED',
      res.status >= 500 ? 502 : 400,
    );
  }
  const audioBuf = Buffer.from(await res.arrayBuffer());
  if (audioBuf.length === 0 || audioBuf.length > TTS_MAX_AUDIO_BYTES) {
    throw new TtsApiError('TTS_AUDIO_INVALID', 502);
  }
  return {
    audioBase64: audioBuf.toString('base64'),
    format: 'mp3',
    durationMs: detectAudioDurationMs(audioBuf, 'mp3'),
    voice,
  };
}

export async function handleTtsHttp(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  provider?: TtsProviderConfig,
): Promise<void> {
  if (req.method === 'GET' && pathname === '/v1/evowork/tts-voices') {
    const mode = provider?.mode ?? 'volcengine-v1';
    const voices = TTS_VOICES.filter((v) =>
      mode === 'openai-compat' ? v.provider === 'openai-compat' : v.provider === 'volcengine',
    );
    sendJson(res, 200, {
      enabled: Boolean(provider && !provider.denied && provider.apiKey.trim()),
      mode,
      voices,
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/v1/evowork/tts-synthesize') {
    if (!provider || provider.denied || !provider.apiKey.trim()) {
      sendJson(res, 403, { error: { code: 'TTS_DISABLED' } });
      return;
    }
    try {
      const body = await readJsonBody(req);
      if (typeof body.text !== 'string') {
        throw new TtsApiError('TTS_TEXT_INVALID', 400);
      }
      const result = await synthesizeTtsUpstream(provider, {
        text: body.text,
        ...(typeof body.voice === 'string' ? { voice: body.voice } : {}),
        ...(typeof body.speed === 'number' ? { speed: body.speed } : {}),
        ...(typeof body.model === 'string' ? { model: body.model } : {}),
      });
      sendJson(res, 200, result);
    } catch (error) {
      if (error instanceof TtsApiError) {
        sendJson(res, error.status, {
          error: { code: error.code, outcomeUnknown: error.outcomeUnknown },
        });
        return;
      }
      sendJson(res, 502, { error: { code: 'TTS_UPSTREAM_FAILED' } });
    }
    return;
  }

  sendJson(res, 404, { error: { code: 'NOT_FOUND' } });
}
