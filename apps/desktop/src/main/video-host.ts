/** 视频工具只接收不透明引用；真实任务身份来自适配层正在执行的 MCP item（设计 29）。 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, extname, join, relative, sep } from 'node:path';
import {
  createVideoService,
  posterPathForVideo,
  readBrandViRaw,
  saveBrandVi as persistBrandVi,
  type SubtitleCue,
  type VideoClipToolInput,
  type VideoComposeInput,
  type VideoContext,
  type VideoOperationRoute,
  type VideoVoiceoverInput,
} from '@evowork/video-generation';
import {
  encodeVideoModelProfiles,
  normalizeArkVideoModelAlias,
  TTS_VOICES,
  VIDEO_API_BASE,
  VIDEO_CONFIGS_ENV,
  VIDEO_KEY_ENV_PREFIX,
  VIDEO_MODELS,
  VideoApiError,
  ttsBaseUrl,
  ttsProviderMode,
  ttsVoiceId,
  validateVideoModelProfile,
  videoBaseUrl,
  videoModelId,
  type HostedVideoModelSpec,
  type TtsSynthesizeResponse,
  type VideoModelProfileSpec,
  type VideoPollResponse,
  type VideoSubmitResponse,
} from '@evowork/gateway';
import {
  extractResponsesError,
  mapResponsesHttpError,
  parseResponsesErrorBody,
} from '@evowork/account';
import { readMeta, writeMeta, type Store } from '@evowork/store';
import type { Adapter } from '@evowork/kernel-adapter';
import type { AccountVault } from './account.js';
import type {
  ConfiguredVideoModelView,
  ImportVideoStudioAssetInput,
  SaveVideoBrandViInput,
  SaveVideoSettingsInput,
  SaveVideoStudioProjectInput,
  StudioComposeLocalInput,
  StudioGenerateShotInput,
  StudioOptimizeScriptInput,
  StudioOptimizeScriptResult,
  StudioPlanScriptInput,
  StudioPlanScriptResult,
  StudioPlanScriptShotResult,
  StudioSynthesizeVoiceoverInput,
  StudioSynthesizeVoiceoverResult,
  UpsertVideoModelInput,
  VideoBrandViView,
  VideoModelPresetView,
  VideoOperationView,
  VideoSettingsView,
  VideoStudioAssetView,
  VideoStudioEntityView,
  VideoStudioProjectView,
} from '../shared/ipc.js';

const VIDEO_PRESET_MODELS: readonly VideoModelPresetView[] = VIDEO_MODELS.map((m) => ({
  id: m.id,
  name: m.name,
  provider: 'ark-seedance' as const,
  upstreamModel: m.id,
  baseUrl: VIDEO_API_BASE,
}));

interface StoredVideoConfig {
  readonly enabled: boolean;
  readonly defaultModelId: string;
  readonly profiles: readonly VideoModelProfileSpec[];
  readonly ttsEnabled: boolean;
  readonly ttsMode: ReturnType<typeof ttsProviderMode>;
  readonly ttsBaseUrl: string;
  readonly ttsVoice: string;
  readonly ttsAppId: string;
}

function assignVideoKeyEnv(existing: readonly VideoModelProfileSpec[]): string {
  const used = new Set(existing.map((p) => p.keyEnv));
  for (let i = 1; i <= 1000; i += 1) {
    const candidate = `${VIDEO_KEY_ENV_PREFIX}${i}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error('自定义视频模型过多，无法分配新的密钥槽位。');
}

function defaultSeedVideoProfile(modelRaw: string, baseUrlRaw: string): VideoModelProfileSpec {
  const id = videoModelId(modelRaw);
  const baseUrl = videoBaseUrl(baseUrlRaw);
  const preset = VIDEO_MODELS.find((m) => m.id === id);
  return {
    id,
    name: preset?.name ?? id,
    provider: 'ark-seedance',
    upstreamModel: id,
    baseUrl,
    keyEnv: 'ARK_VIDEO_API_KEY',
  };
}

function secretLast4(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length >= 4 ? trimmed.slice(-4) : undefined;
}

function videoRouteQuery(route?: VideoOperationRoute): string {
  if (!route) return '';
  const params = new URLSearchParams();
  if (route.model) params.set('modelId', route.model);
  if (route.baseUrl) params.set('baseUrl', route.baseUrl);
  const qs = params.toString();
  return qs ? '?' + qs : '';
}

export interface VideoHostOptions {
  store: Store;
  adapter: () => Adapter;
  vault: AccountVault;
  secretBackend: string;
  hostedModels?: (() => readonly HostedVideoModelSpec[]) | undefined;
  keySources?: (() => { dedicated: boolean; sharedArk: boolean }) | undefined;
  envValue?: ((name: string) => string | undefined) | undefined;
  gateway: () => { baseUrl: string; token?: string };
  denied: () => boolean;
  configure: (enabled: boolean) => void;
  restartGateway: () => Promise<void>;
  pollIntervalMs?: number | undefined;
  ffmpegPath?: string | undefined;
  bundledFfmpegCandidates?: readonly string[] | undefined;
  bundledFontCandidates?: readonly string[] | undefined;
  registerPoster?: ((path: string) => string | undefined) | undefined;
  registerMedia?: ((path: string, mimeType: string) => string | undefined) | undefined;
  defaultChatModel?: (() => Promise<string | undefined> | string | undefined) | undefined;
  changed?: ((threadId: string) => void) | undefined;
}

const VALID_RESOLUTIONS = new Set(['480p', '720p', '1080p']);
const VALID_RATIOS = new Set(['16:9', '9:16', '1:1', '4:3', '3:4']);

class PlanImageUnsupportedError extends Error {}

// 同时处理 HTTP 拒绝与流内失败。不要把原始响应体或鉴权信息带到脚本页。
function directorPlanError(status: number, body: unknown): Error {
  const { code, message } = mapResponsesHttpError(status, body);
  const detail = extractResponsesError(body);
  const reason = [detail.code, detail.type, message].join(' ');
  if (
    status === 402 ||
    code === 'insufficient_quota' ||
    /insufficient[_ ]balance|余额不足|额度不足/i.test(reason)
  ) {
    return new Error('对话模型余额或可用额度不足，请检查账户额度或切换对话模型。');
  }
  if (status === 401 || status === 403 || /invalid_api_key|api_key_expired/i.test(reason)) {
    return new Error('对话模型鉴权失败或无访问权限，请检查登录状态及模型密钥。');
  }
  if (status === 408 || status === 504 || /timeout|timed out|超时/i.test(reason)) {
    return new Error('对话模型响应超时，请稍后重试。');
  }
  if (code === 'rate_limit_exceeded') return new Error('对话模型请求过于频繁，请稍后重试。');
  if (code === 'context_length_exceeded')
    return new Error('输入超出模型上限，请精简需求或减少参考图。');
  if (
    /image_input_unsupported|不支持.{0,8}(图片|图像|视觉|多模态)|(?:unsupported|not support).{0,25}(?:image|vision)|image.{0,25}not supported/i.test(
      reason,
    )
  ) {
    return new PlanImageUnsupportedError('当前对话模型不支持图片输入。');
  }
  return new Error(message);
}

export function createVideoHost(options: VideoHostOptions) {
  let token = randomBytes(32).toString('base64url');
  const bindings = new Map<string, () => boolean>();
  /** 仅限桌面「视频工作室」由用户点击发起的受控调用上下文。 */
  const studioActiveCalls = new Map<
    string,
    { threadId: string; cwd: string; confirmed: boolean }
  >();

  const readSecretValue = (keyEnv: string): string | undefined => {
    const fromEnv = options.envValue?.(keyEnv)?.trim();
    if (fromEnv) return fromEnv;
    const fromVault = options.vault.get(keyEnv)?.trim();
    return fromVault || undefined;
  };

  const resolveKeySource = (): VideoSettingsView['keySource'] => {
    if (options.keySources) {
      const s = options.keySources();
      if (s.dedicated || Boolean(options.vault.get('ARK_VIDEO_API_KEY')?.trim()))
        return 'dedicated';
      if (s.sharedArk || Boolean(options.vault.get('ARK_API_KEY')?.trim())) return 'shared-ark';
      return 'none';
    }
    if (readSecretValue('ARK_VIDEO_API_KEY')) return 'dedicated';
    if (readSecretValue('ARK_API_KEY')) return 'shared-ark';
    return 'none';
  };

  const HOSTED_BASE_SENTINEL = 'hosted';
  const HOSTED_KEY_ENV = '__EVOWORK_HOSTED__';

  const hostedProfiles = (
    localProfiles: readonly VideoModelProfileSpec[],
  ): VideoModelProfileSpec[] => {
    const localIds = new Set(localProfiles.map((p) => p.id));
    const out: VideoModelProfileSpec[] = [];
    for (const item of options.hostedModels?.() ?? []) {
      if (localIds.has(item.id)) continue;
      out.push({
        id: item.id,
        name: item.name,
        provider: item.provider,
        upstreamModel: item.upstreamModel,
        baseUrl: HOSTED_BASE_SENTINEL,
        keyEnv: HOSTED_KEY_ENV,
      });
    }
    return out;
  };

  const isHostedProfile = (profile: VideoModelProfileSpec): boolean =>
    profile.keyEnv === HOSTED_KEY_ENV;

  const resolveProfileKey = (
    profile: VideoModelProfileSpec,
  ): {
    hasKey: boolean;
    keySource: ConfiguredVideoModelView['keySource'];
    effectiveKeyEnv: string;
    last4?: string | undefined;
  } => {
    if (profile.keyEnv === HOSTED_KEY_ENV) {
      return {
        hasKey: true,
        keySource: 'hosted',
        effectiveKeyEnv: HOSTED_KEY_ENV,
      };
    }
    if (profile.keyEnv === 'ARK_VIDEO_API_KEY') {
      const legacy = resolveKeySource();
      if (legacy === 'dedicated') {
        return {
          hasKey: true,
          keySource: 'dedicated',
          effectiveKeyEnv: 'ARK_VIDEO_API_KEY',
          last4: secretLast4(readSecretValue('ARK_VIDEO_API_KEY')),
        };
      }
      if (legacy === 'shared-ark') {
        return {
          hasKey: true,
          keySource: 'shared-ark',
          effectiveKeyEnv: 'ARK_API_KEY',
          last4: secretLast4(readSecretValue('ARK_API_KEY')),
        };
      }
      return { hasKey: false, keySource: 'none', effectiveKeyEnv: 'ARK_VIDEO_API_KEY' };
    }
    if (profile.keyEnv === 'ARK_API_KEY') {
      const shared = readSecretValue('ARK_API_KEY');
      const sharedPresent = Boolean(shared) || Boolean(options.keySources?.().sharedArk);
      return {
        hasKey: sharedPresent,
        keySource: sharedPresent ? 'shared-ark' : 'none',
        effectiveKeyEnv: 'ARK_API_KEY',
        ...(shared ? { last4: secretLast4(shared) } : {}),
      };
    }
    const dedicated = readSecretValue(profile.keyEnv);
    return {
      hasKey: Boolean(dedicated),
      keySource: dedicated ? 'dedicated' : 'none',
      effectiveKeyEnv: profile.keyEnv,
      ...(dedicated ? { last4: secretLast4(dedicated) } : {}),
    };
  };

  const readConfig = (): StoredVideoConfig => {
    const raw = readMeta(options.store.db, 'video.settings');
    if (!raw) {
      const ttsMode = ttsProviderMode(undefined);
      const hosted = hostedProfiles([]);
      return {
        enabled: hosted.length > 0,
        defaultModelId: hosted[0]?.id ?? '',
        profiles: [],
        ttsEnabled: false,
        ttsMode,
        ttsBaseUrl: ttsBaseUrl(undefined, ttsMode),
        ttsVoice: ttsVoiceId(undefined, ttsMode),
        ttsAppId: '',
      };
    }
    try {
      const saved = JSON.parse(raw) as Record<string, unknown>;
      const ttsMode = ttsProviderMode(
        typeof saved.ttsMode === 'string' ? saved.ttsMode : undefined,
      );
      const profiles: VideoModelProfileSpec[] = [];
      if (Array.isArray(saved.profiles)) {
        const seen = new Set<string>();
        for (const item of saved.profiles) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          try {
            const validProfile = validateVideoModelProfile(item as Record<string, unknown>);
            if (!seen.has(validProfile.id)) {
              seen.add(validProfile.id);
              profiles.push(validProfile);
            }
          } catch {
            /* 忽略单条损坏配置 */
          }
        }
      } else if (typeof saved.model === 'string' && saved.model.trim()) {
        profiles.push(
          defaultSeedVideoProfile(
            saved.model,
            typeof saved.baseUrl === 'string' ? saved.baseUrl : VIDEO_API_BASE,
          ),
        );
      }
      const allProfiles = [...profiles, ...hostedProfiles(profiles)];
      const requestedDefault =
        typeof saved.defaultModelId === 'string'
          ? saved.defaultModelId
          : typeof saved.model === 'string'
            ? normalizeArkVideoModelAlias(saved.model)
            : (allProfiles[0]?.id ?? '');
      const defaultProfile =
        allProfiles.find((p) => p.id === requestedDefault) ??
        allProfiles.find((p) => p.upstreamModel === requestedDefault) ??
        allProfiles[0];
      return {
        enabled: allProfiles.some((p) => resolveProfileKey(p).hasKey),
        defaultModelId: defaultProfile?.id ?? '',
        profiles,
        ttsEnabled: saved.ttsEnabled === true,
        ttsMode,
        ttsBaseUrl: ttsBaseUrl(
          typeof saved.ttsBaseUrl === 'string' ? saved.ttsBaseUrl : undefined,
          ttsMode,
        ),
        ttsVoice: ttsVoiceId(
          typeof saved.ttsVoice === 'string' ? saved.ttsVoice : undefined,
          ttsMode,
        ),
        ttsAppId: typeof saved.ttsAppId === 'string' ? saved.ttsAppId.trim() : '',
      };
    } catch {
      const ttsMode = ttsProviderMode(undefined);
      const hosted = hostedProfiles([]);
      return {
        enabled: hosted.length > 0,
        defaultModelId: hosted[0]?.id ?? '',
        profiles: [],
        ttsEnabled: false,
        ttsMode,
        ttsBaseUrl: ttsBaseUrl(undefined, ttsMode),
        ttsVoice: ttsVoiceId(undefined, ttsMode),
        ttsAppId: '',
      };
    }
  };

  const allProfilesOf = (cfg: StoredVideoConfig): readonly VideoModelProfileSpec[] => [
    ...cfg.profiles,
    ...hostedProfiles(cfg.profiles),
  ];

  const persistConfig = (cfg: StoredVideoConfig): void => {
    const all = allProfilesOf(cfg);
    const active = all.find((p) => p.id === cfg.defaultModelId) ?? all[0];
    const effectiveEnabled = all.some((p) => resolveProfileKey(p).hasKey);
    writeMeta(
      options.store.db,
      'video.settings',
      JSON.stringify({
        enabled: effectiveEnabled,
        defaultModelId: active?.id ?? '',
        profiles: cfg.profiles,
        model: active?.id ?? '',
        baseUrl: active && !isHostedProfile(active) ? active.baseUrl : VIDEO_API_BASE,
        ttsEnabled: cfg.ttsEnabled,
        ttsMode: cfg.ttsMode,
        ttsBaseUrl: cfg.ttsBaseUrl,
        ttsVoice: cfg.ttsVoice,
        ttsAppId: cfg.ttsAppId,
      }),
    );
  };

  const activeProfile = (cfg = readConfig()): VideoModelProfileSpec | undefined => {
    const all = allProfilesOf(cfg);
    return all.find((p) => p.id === cfg.defaultModelId) ?? all[0];
  };

  const findProfile = (modelId?: string, cfg = readConfig()): VideoModelProfileSpec | undefined => {
    if (!modelId?.trim()) return activeProfile(cfg);
    const raw = modelId.trim();
    const alias = normalizeArkVideoModelAlias(raw);
    return allProfilesOf(cfg).find(
      (p) => p.id === raw || p.id === alias || p.upstreamModel === raw || p.upstreamModel === alias,
    );
  };

  const anyConfiguredHasKey = (cfg = readConfig()): boolean =>
    allProfilesOf(cfg).some((p) => resolveProfileKey(p).hasKey);

  const isActive = (cfg = readConfig()): boolean => anyConfiguredHasKey(cfg) && !options.denied();

  const view = (): VideoSettingsView => {
    const cfg = readConfig();
    const active = activeProfile(cfg);
    const activeKey = active
      ? resolveProfileKey(active)
      : { hasKey: false, keySource: 'none' as const };
    const sharedArkVal = readSecretValue('ARK_API_KEY');
    const sharedArkAvailable = Boolean(sharedArkVal) || Boolean(options.keySources?.().sharedArk);
    const sharedArkLast4 = secretLast4(sharedArkVal);
    const ffmpeg = service.ffmpegStatus();
    const ttsDedicatedKey = Boolean(readSecretValue('VIDEO_TTS_API_KEY'));
    const allProfiles = allProfilesOf(cfg);
    const configuredModels: ConfiguredVideoModelView[] = allProfiles.map((p) => {
      if (isHostedProfile(p)) {
        return {
          id: p.id,
          name: p.name,
          provider: p.provider,
          upstreamModel: p.upstreamModel,
          baseUrl: HOSTED_BASE_SENTINEL,
          hasKey: true,
          keySource: 'hosted',
          credentialSource: 'hosted',
        };
      }
      const k = resolveProfileKey(p);
      return {
        id: p.id,
        name: p.name,
        provider: p.provider,
        upstreamModel: p.upstreamModel,
        baseUrl: p.baseUrl,
        hasKey: k.hasKey,
        keySource: k.keySource,
        credentialSource: 'byok',
        ...(k.last4 ? { keyLast4: k.last4 } : {}),
      };
    });
    const mergedModels: { id: string; name: string }[] = VIDEO_MODELS.map((m) => ({
      id: m.id,
      name: m.name,
    }));
    for (const p of allProfiles) {
      if (!mergedModels.some((m) => m.id === p.id)) {
        mergedModels.push({ id: p.id, name: p.name });
      }
    }
    return {
      enabled: isActive(cfg),
      model: active?.id ?? '',
      baseUrl: active?.baseUrl ?? VIDEO_API_BASE,
      hasKey: activeKey.hasKey,
      keySource: activeKey.keySource,
      ffmpegAvailable: ffmpeg.available,
      ffmpegSource: ffmpeg.source,
      ttsEnabled: cfg.ttsEnabled && !options.denied(),
      ttsMode: cfg.ttsMode,
      ttsBaseUrl: cfg.ttsBaseUrl,
      ttsVoice: cfg.ttsVoice,
      ttsAppId: cfg.ttsAppId,
      ttsHasKey: ttsDedicatedKey || cfg.profiles.some((p) => resolveProfileKey(p).hasKey),
      ttsVoices: TTS_VOICES.map((v) => ({ id: v.id, name: v.name, provider: v.provider })),
      models: mergedModels,
      configuredModels,
      presetModels: VIDEO_PRESET_MODELS,
      sharedArkAvailable,
      ...(sharedArkLast4 ? { sharedArkKeyLast4: sharedArkLast4 } : {}),
      secretBackend: options.secretBackend,
    };
  };

  const valid = (context: VideoContext) => {
    const cfg = readConfig();
    const localCompose = context.model === 'local-ffmpeg';
    const voiceoverTts = context.model === 'video-tts' && cfg.ttsEnabled && !options.denied();
    const matchedProfile = allProfilesOf(cfg).some(
      (p) => p.id === context.model && p.baseUrl === context.baseUrl && resolveProfileKey(p).hasKey,
    );

    const studioCall = studioActiveCalls.get(context.callId);
    if (studioCall) {
      return (
        studioCall.threadId === context.threadId &&
        studioCall.cwd === context.cwd &&
        existsSync(context.cwd) &&
        (localCompose || voiceoverTts || (!options.denied() && matchedProfile))
      );
    }

    const row = options.store.threads.get(context.threadId);
    return (
      (localCompose || voiceoverTts || (!options.denied() && matchedProfile)) &&
      !!row &&
      row.cwd === context.cwd &&
      options.adapter().isDesktopInteractiveTurn(context.threadId, context.turnId) &&
      bindings.get(context.callId)?.() === true
    );
  };

  async function gatewayJson<T>(
    path: string,
    init: RequestInit,
    signal: AbortSignal,
    timeoutMs: number,
    unknownOnNetworkError: boolean,
  ): Promise<T> {
    const gateway = options.gateway();
    try {
      const response = await fetch(new URL(path, gateway.baseUrl.replace(/\/?$/, '/')), {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          ...(gateway.token ? { Authorization: 'Bearer ' + gateway.token } : {}),
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        redirect: 'error',
      });
      const body = (await response.json()) as T & {
        error?: { code?: string; outcomeUnknown?: boolean };
      };
      if (!response.ok) {
        throw new VideoApiError(
          body.error?.code ?? 'VIDEO_GATEWAY_FAILED',
          body.error?.outcomeUnknown ?? (unknownOnNetworkError && response.status >= 500),
        );
      }
      return body;
    } catch (e) {
      if (e instanceof VideoApiError) throw e;
      throw new VideoApiError(
        unknownOnNetworkError ? 'VIDEO_OUTCOME_UNKNOWN' : 'VIDEO_GATEWAY_FAILED',
        unknownOnNetworkError,
      );
    }
  }

  const service = createVideoService({
    db: options.store.db,
    valid,
    ...(options.pollIntervalMs !== undefined ? { pollIntervalMs: options.pollIntervalMs } : {}),
    ...(options.ffmpegPath ? { ffmpegPath: options.ffmpegPath } : {}),
    ...(options.bundledFfmpegCandidates
      ? { bundledFfmpegCandidates: options.bundledFfmpegCandidates }
      : {}),
    ...(options.bundledFontCandidates
      ? { bundledFontCandidates: options.bundledFontCandidates }
      : {}),
    ...(options.changed ? { changed: options.changed } : {}),
    indexed: (threadId) => options.store.threads.incrementArtifactCount(threadId),
    ask: async (context, message, signal, batchSize) => {
      const studioCall = studioActiveCalls.get(context.callId);
      if (studioCall) {
        return studioCall.confirmed === true && !signal.aborted;
      }
      const choice = '确认本次上传与费用';
      const batch = batchSize ? `本任务连续授权 ${batchSize} 次` : undefined;
      const reply = await Promise.race([
        options.adapter().requestComputerUseConsent({
          id: 'video_' + randomUUID(),
          kind: 'mcp',
          threadId: context.threadId,
          turnId: context.turnId,
          unattended: false,
          receivedAtMs: Date.now(),
          params: {
            mode: 'form',
            serverName: 'video_generation',
            message,
            requestedSchema: {
              type: 'object',
              properties: { scope: { type: 'string', enum: batch ? [choice, batch] : [choice] } },
              required: ['scope'],
            },
          },
        }),
        new Promise<{ decision: 'cancel' }>((resolve) => {
          if (signal.aborted) resolve({ decision: 'cancel' });
          else
            signal.addEventListener('abort', () => resolve({ decision: 'cancel' }), { once: true });
        }),
      ]);
      if (reply.decision !== 'accept' || !('optionId' in reply)) return false;
      if (batch && reply.optionId === batch) return 'batch';
      return reply.optionId === choice;
    },
    submit: (request, signal, threadId) =>
      gatewayJson<VideoSubmitResponse>(
        'evowork/video-operations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'thread-id': threadId },
          body: JSON.stringify(request),
        },
        signal,
        50_000,
        true,
      ),
    poll: (providerTaskId, signal, route) =>
      gatewayJson<VideoPollResponse>(
        `evowork/video-operations/${encodeURIComponent(providerTaskId)}${videoRouteQuery(route)}`,
        { method: 'GET' },
        signal,
        25_000,
        false,
      ),
    download: async (providerTaskId, signal, route) => {
      const gateway = options.gateway();
      const response = await fetch(
        new URL(
          `evowork/video-operations/${encodeURIComponent(providerTaskId)}/download${videoRouteQuery(route)}`,
          gateway.baseUrl.replace(/\/?$/, '/'),
        ),
        {
          method: 'GET',
          headers: { ...(gateway.token ? { Authorization: 'Bearer ' + gateway.token } : {}) },
          signal: AbortSignal.any([signal, AbortSignal.timeout(190_000)]),
          redirect: 'error',
        },
      );
      if (!response.ok) {
        const err = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        throw new VideoApiError(err?.error?.code ?? 'VIDEO_DOWNLOAD_FAILED');
      }
      return Buffer.from(await response.arrayBuffer());
    },
    cancelRemote: (providerTaskId, signal, route) =>
      gatewayJson<{ cancelled: boolean }>(
        `evowork/video-operations/${encodeURIComponent(providerTaskId)}${videoRouteQuery(route)}`,
        { method: 'DELETE' },
        signal,
        20_000,
        false,
      ),
    synthesizeTts: (request, signal) =>
      gatewayJson<TtsSynthesizeResponse>(
        'evowork/tts-synthesize',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        },
        signal,
        50_000,
        false,
      ),
  });

  function stopApprovals(threadId?: string): void {
    options.adapter().cancelVideoApprovals(threadId);
  }

  function stop(threadId?: string): void {
    stopApprovals(threadId);
    if (!threadId) {
      bindings.clear();
      return;
    }
    for (const op of service.list(threadId)) {
      if (
        ['awaitingApproval', 'submitting', 'queued', 'running', 'downloading'].includes(op.status)
      )
        void service.cancel(threadId, op.id).catch(() => undefined);
    }
  }

  const server = createServer((req, res) => {
    if (
      req.method !== 'POST' ||
      req.url !== '/call' ||
      req.headers.authorization !== 'Bearer ' + token
    ) {
      res.writeHead(403).end();
      return;
    }
    const chunks: Buffer[] = [];
    let length = 0;
    req.on('data', (part: Buffer) => {
      length += part.length;
      if (length > 65536) req.destroy();
      else chunks.push(part);
    });
    req.on('end', () => {
      void (async () => {
        try {
          const call = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            threadId?: unknown;
            sessionId?: unknown;
            name?: unknown;
            arguments?: unknown;
          };
          if (
            typeof call.threadId !== 'string' ||
            typeof call.sessionId !== 'string' ||
            typeof call.name !== 'string'
          )
            throw new VideoApiError('VIDEO_CONTEXT_DENIED');

          if (
            ![
              'video_clip_submit',
              'video_clip_status',
              'video_clip_cancel',
              'video_compose_local',
              'video_voiceover_synthesize',
            ].includes(call.name)
          ) {
            throw new VideoApiError('VIDEO_TOOL_UNKNOWN');
          }

          const bound = options
            .adapter()
            .resolveVideoToolCall(call.threadId, call.name, call.arguments);
          const row = options.store.threads.get(call.threadId);
          if (!bound || !row?.cwd) throw new VideoApiError('VIDEO_CONTEXT_DENIED');

          if (call.name === 'video_clip_status') {
            const args = call.arguments as { operationId?: unknown };
            if (typeof args?.operationId !== 'string')
              throw new VideoApiError('VIDEO_REQUEST_INVALID');
            const op = service.status(call.threadId, args.operationId);
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(
              JSON.stringify({
                operationId: op.id,
                status: op.status,
                providerTaskId: op.provider_task_id,
                artifactId: op.artifact_id,
                errorCode: op.error_code,
              }),
            );
            return;
          }

          if (call.name === 'video_clip_cancel') {
            const args = call.arguments as { operationId?: unknown };
            if (typeof args?.operationId !== 'string')
              throw new VideoApiError('VIDEO_REQUEST_INVALID');
            const op = await service.cancel(call.threadId, args.operationId);
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(
              JSON.stringify({
                operationId: op.id,
                status: op.status,
                errorCode: op.error_code,
              }),
            );
            return;
          }

          if (call.name === 'video_compose_local') {
            const args = call.arguments as Record<string, unknown> | undefined;
            if (
              !args ||
              !Array.isArray(args.clipRefs) ||
              !args.clipRefs.every((x) => typeof x === 'string')
            ) {
              throw new VideoApiError('VIDEO_REQUEST_INVALID');
            }
            const composeInput: VideoComposeInput = {
              clipRefs: args.clipRefs as string[],
              ...(typeof args.aspectRatio === 'string' &&
              ['16:9', '9:16', '1:1'].includes(args.aspectRatio)
                ? { aspectRatio: args.aspectRatio as '16:9' | '9:16' | '1:1' }
                : {}),
              ...(typeof args.resolution === 'string' && ['720p', '1080p'].includes(args.resolution)
                ? { resolution: args.resolution as '720p' | '1080p' }
                : {}),
              ...(typeof args.title === 'string' ? { title: args.title } : {}),
              ...(Array.isArray(args.subtitles)
                ? { subtitles: args.subtitles as SubtitleCue[] }
                : {}),
              ...(args.outro && typeof args.outro === 'object'
                ? { outro: args.outro as VideoComposeInput['outro'] }
                : {}),
              ...(typeof args.watermarkLogoPath === 'string'
                ? { watermarkLogoPath: args.watermarkLogoPath }
                : {}),
              ...(typeof args.bgmPath === 'string' ? { bgmPath: args.bgmPath } : {}),
              ...(typeof args.bgmVolume === 'number' ? { bgmVolume: args.bgmVolume } : {}),
              ...(typeof args.voiceoverRef === 'string' ? { voiceoverRef: args.voiceoverRef } : {}),
              ...(typeof args.voiceoverPath === 'string'
                ? { voiceoverPath: args.voiceoverPath }
                : {}),
              ...(typeof args.voiceoverOffsetSec === 'number'
                ? { voiceoverOffsetSec: args.voiceoverOffsetSec }
                : {}),
              ...(typeof args.clipAudioVolume === 'number'
                ? { clipAudioVolume: args.clipAudioVolume }
                : {}),
              ...(typeof args.bgmDucking === 'boolean' ? { bgmDucking: args.bgmDucking } : {}),
            };
            bindings.set(bound.callId, () => {
              const current = options
                .adapter()
                .resolveVideoToolCall(call.threadId as string, call.name as string, call.arguments);
              return current?.callId === bound.callId && current.generation === bound.generation;
            });
            try {
              const op = await service.composeLocal(
                {
                  threadId: call.threadId,
                  turnId: bound.turnId,
                  callId: bound.callId,
                  cwd: row.cwd,
                  model: 'local-ffmpeg',
                  baseUrl: 'local://ffmpeg',
                },
                composeInput,
              );
              res.writeHead(200, { 'Content-Type': 'application/json' }).end(
                JSON.stringify({
                  operationId: op.id,
                  operationKind: op.operation_kind,
                  status: op.status,
                  artifactId: op.artifact_id,
                  resolution: op.resolution,
                  aspectRatio: op.aspect_ratio,
                  errorCode: op.error_code,
                }),
              );
            } finally {
              bindings.delete(bound.callId);
            }
            return;
          }

          if (call.name === 'video_voiceover_synthesize') {
            const cfg = readConfig();
            if (!cfg.ttsEnabled || options.denied()) {
              throw new VideoApiError('TTS_DISABLED');
            }
            const args = call.arguments as Record<string, unknown> | undefined;
            if (!args) throw new VideoApiError('VIDEO_REQUEST_INVALID');
            const voiceoverInput: VideoVoiceoverInput = {
              ...(typeof args.script === 'string' ? { script: args.script } : {}),
              ...(Array.isArray(args.segments) && args.segments.every((x) => typeof x === 'string')
                ? { segments: args.segments as string[] }
                : {}),
              voice:
                typeof args.voice === 'string' && args.voice.trim() ? args.voice : cfg.ttsVoice,
              ...(typeof args.speed === 'number' ? { speed: args.speed } : {}),
              ...(typeof args.pauseMs === 'number' ? { pauseMs: args.pauseMs } : {}),
              ...(typeof args.offsetSec === 'number' ? { offsetSec: args.offsetSec } : {}),
            };
            bindings.set(bound.callId, () => {
              const current = options
                .adapter()
                .resolveVideoToolCall(call.threadId as string, call.name as string, call.arguments);
              return current?.callId === bound.callId && current.generation === bound.generation;
            });
            try {
              const result = await service.synthesizeVoiceover(
                {
                  threadId: call.threadId,
                  turnId: bound.turnId,
                  callId: bound.callId,
                  cwd: row.cwd,
                  model: 'video-tts',
                  baseUrl: cfg.ttsBaseUrl,
                },
                voiceoverInput,
              );
              res
                .writeHead(200, { 'Content-Type': 'application/json' })
                .end(JSON.stringify(result));
            } finally {
              bindings.delete(bound.callId);
            }
            return;
          }

          const active = activeProfile();
          if (!isActive() || !active || !resolveProfileKey(active).hasKey) {
            throw new VideoApiError('VIDEO_DISABLED');
          }
          const args = call.arguments as Record<string, unknown> | undefined;
          if (!args || typeof args.prompt !== 'string') {
            throw new VideoApiError('VIDEO_REQUEST_INVALID');
          }
          const input: VideoClipToolInput = {
            prompt: args.prompt,
            ...(typeof args.resolution === 'string' && VALID_RESOLUTIONS.has(args.resolution)
              ? { resolution: args.resolution as VideoClipToolInput['resolution'] }
              : {}),
            ...(typeof args.aspectRatio === 'string' && VALID_RATIOS.has(args.aspectRatio)
              ? { aspectRatio: args.aspectRatio as VideoClipToolInput['aspectRatio'] }
              : {}),
            ...(typeof args.durationSec === 'number' ? { durationSec: args.durationSec } : {}),
            ...(typeof args.generateAudio === 'boolean'
              ? { generateAudio: args.generateAudio }
              : {}),
            ...(typeof args.shotId === 'string' ? { shotId: args.shotId } : {}),
            ...(Array.isArray(args.referenceImageRefs) &&
            args.referenceImageRefs.every((x) => typeof x === 'string')
              ? { referenceImageRefs: args.referenceImageRefs as string[] }
              : {}),
          };

          bindings.set(bound.callId, () => {
            const current = options
              .adapter()
              .resolveVideoToolCall(call.threadId as string, call.name as string, call.arguments);
            return current?.callId === bound.callId && current.generation === bound.generation;
          });
          try {
            const op = await service.generate(
              {
                threadId: call.threadId,
                turnId: bound.turnId,
                callId: bound.callId,
                cwd: row.cwd,
                model: active.id,
                baseUrl: active.baseUrl,
                isSubagent: Boolean(row.parent_thread_id),
                isAutomation: Boolean(row.automation_id),
              },
              input,
            );
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(
              JSON.stringify({
                operationId: op.id,
                status: op.status,
                providerTaskId: op.provider_task_id,
                artifactId: op.artifact_id,
                resolution: op.resolution,
                aspectRatio: op.aspect_ratio,
                durationSec: op.duration_sec,
                errorCode: op.error_code,
              }),
            );
          } finally {
            bindings.delete(bound.callId);
          }
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              errorCode: e instanceof VideoApiError ? e.code : 'VIDEO_REQUEST_FAILED',
            }),
          );
        }
      })();
    });
  });

  const ready = new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  ready.catch(() => undefined);

  const endpoint = () => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('VIDEO_HOST_UNAVAILABLE');
    return 'http://127.0.0.1:' + address.port + '/call';
  };

  options.configure(isActive());

  return {
    ready,
    get environment() {
      return { EVOWORK_VIDEO_ENDPOINT: endpoint(), EVOWORK_VIDEO_TOKEN: token };
    },
    env() {
      const cfg = readConfig();
      const active = activeProfile(cfg);
      const localActive = active && !isHostedProfile(active) ? active : cfg.profiles[0];
      const ttsKey = readSecretValue('VIDEO_TTS_API_KEY');
      const envProfiles = cfg.profiles.map((p) => ({
        ...p,
        keyEnv: resolveProfileKey(p).effectiveKeyEnv,
      }));
      return {
        VIDEO_BASE_URL: localActive?.baseUrl ?? VIDEO_API_BASE,
        [VIDEO_CONFIGS_ENV]: encodeVideoModelProfiles(envProfiles),
        EVOWORK_DISABLE_VIDEO_GENERATION: isActive(cfg) ? '0' : '1',
        EVOWORK_ENABLE_VIDEO_TTS: cfg.ttsEnabled && !options.denied() ? '1' : '0',
        VIDEO_TTS_MODE: cfg.ttsMode,
        VIDEO_TTS_BASE_URL: cfg.ttsBaseUrl,
        ...(cfg.ttsAppId ? { VIDEO_TTS_APP_ID: cfg.ttsAppId } : {}),
        ...(ttsKey ? { VIDEO_TTS_API_KEY: ttsKey } : {}),
      };
    },
    syncHosted() {
      options.configure(isActive());
    },
    view,
    async verify(modelId?: string) {
      const cfg = readConfig();
      const target = findProfile(modelId, cfg);
      if (!target) throw new Error('未找到指定的视频模型配置。');
      if (options.denied()) {
        throw new Error('当前组织策略已停用视频生成。');
      }
      if (!resolveProfileKey(target).hasKey) {
        throw new Error('请先为该视频模型保存密钥。');
      }
      const query = new URLSearchParams({ modelId: target.id }).toString();
      const result = await gatewayJson<{
        models?: { id: string; upstreamModel?: string; available: boolean }[];
      }>(
        `evowork/video-models?${query}`,
        { method: 'GET' },
        new AbortController().signal,
        25_000,
        false,
      );
      if (
        !result.models?.some(
          (m) =>
            (m.id === target.id ||
              m.id === target.upstreamModel ||
              m.upstreamModel === target.upstreamModel) &&
            m.available,
        )
      ) {
        throw new Error('服务商目录未列出所选视频型号，请检查账户权限或选择其它型号。');
      }
      return '密钥和视频型号目录验证通过。本次未生成视频。';
    },
    async save(input: SaveVideoSettingsInput) {
      const prev = readConfig();
      const prevActive = activeProfile(prev);
      const ttsMode = ttsProviderMode(input.ttsMode ?? prev.ttsMode);
      const resolvedTtsUrl = ttsBaseUrl(
        input.ttsBaseUrl !== undefined ? input.ttsBaseUrl : prev.ttsBaseUrl,
        ttsMode,
      );
      const resolvedTtsVoice = ttsVoiceId(
        input.ttsVoice !== undefined ? input.ttsVoice : prev.ttsVoice,
        ttsMode,
      );
      const resolvedTtsAppId = input.ttsAppId !== undefined ? input.ttsAppId.trim() : prev.ttsAppId;
      const resolvedTtsEnabled =
        input.ttsEnabled !== undefined ? input.ttsEnabled === true : prev.ttsEnabled;
      const ttsChanged =
        resolvedTtsEnabled !== prev.ttsEnabled ||
        ttsMode !== prev.ttsMode ||
        resolvedTtsUrl !== prev.ttsBaseUrl ||
        resolvedTtsVoice !== prev.ttsVoice ||
        resolvedTtsAppId !== prev.ttsAppId ||
        Boolean(input.ttsApiKey) ||
        Boolean(input.clearTtsKey);

      const matchedExisting = findProfile(input.model, prev);
      const switchingToHosted =
        matchedExisting !== undefined &&
        isHostedProfile(matchedExisting) &&
        !input.apiKey &&
        !input.clearKey;

      if (input.ttsApiKey && !options.vault.set('VIDEO_TTS_API_KEY', input.ttsApiKey.trim())) {
        throw new Error('系统密钥库不可用，配音密钥未保存。');
      }
      if (input.clearTtsKey) options.vault.remove('VIDEO_TTS_API_KEY');

      if (switchingToHosted) {
        persistConfig({
          enabled: anyConfiguredHasKey(prev),
          defaultModelId: matchedExisting.id,
          profiles: prev.profiles,
          ttsEnabled: resolvedTtsEnabled,
          ttsMode,
          ttsBaseUrl: resolvedTtsUrl,
          ttsVoice: resolvedTtsVoice,
          ttsAppId: resolvedTtsAppId,
        });
        options.configure(isActive());
        if (ttsChanged) await options.restartGateway();
        return view();
      }

      const baseUrl = videoBaseUrl(input.baseUrl);
      const switchingOnlyToExisting =
        matchedExisting !== undefined &&
        !isHostedProfile(matchedExisting) &&
        !input.apiKey &&
        !input.clearKey &&
        matchedExisting.baseUrl === baseUrl;

      const ttsOnlyWithEmptyProfiles =
        prev.profiles.length === 0 && !input.model.trim() && !input.apiKey && !input.clearKey;
      if (ttsOnlyWithEmptyProfiles) {
        persistConfig({
          ...prev,
          ttsEnabled: resolvedTtsEnabled,
          ttsMode,
          ttsBaseUrl: resolvedTtsUrl,
          ttsVoice: resolvedTtsVoice,
          ttsAppId: resolvedTtsAppId,
        });
        options.configure(isActive());
        if (ttsChanged) await options.restartGateway();
        return view();
      }

      if (switchingOnlyToExisting) {
        persistConfig({
          enabled: anyConfiguredHasKey(prev),
          defaultModelId: matchedExisting.id,
          profiles: prev.profiles,
          ttsEnabled: resolvedTtsEnabled,
          ttsMode,
          ttsBaseUrl: resolvedTtsUrl,
          ttsVoice: resolvedTtsVoice,
          ttsAppId: resolvedTtsAppId,
        });
        options.configure(isActive());
        if (ttsChanged) await options.restartGateway();
        return view();
      }

      const mutatingActiveModel =
        Boolean(input.apiKey) ||
        Boolean(input.clearKey) ||
        !prevActive ||
        baseUrl !== prevActive.baseUrl ||
        input.model !== prevActive.id;
      if (prevActive && mutatingActiveModel && service.busy(prevActive.id)) {
        throw new Error('该视频模型有正在进行的生成任务，请先等待完成或取消后再修改设置。');
      }

      const normalizedModel = videoModelId(
        input.model,
        prevActive ? [prevActive.id, prevActive.upstreamModel] : [],
      );
      const preset = VIDEO_MODELS.find((m) => m.id === normalizedModel);
      const updatedActive = validateVideoModelProfile({
        id:
          !prevActive || VIDEO_MODELS.some((m) => m.id === prevActive.id)
            ? normalizedModel
            : prevActive.id,
        name: !prevActive || preset ? (preset?.name ?? normalizedModel) : prevActive.name,
        provider: prevActive?.provider ?? 'ark-seedance',
        upstreamModel: normalizedModel,
        baseUrl,
        keyEnv: prevActive?.keyEnv ?? 'ARK_VIDEO_API_KEY',
      });

      if (
        input.apiKey ||
        input.clearKey ||
        !prevActive ||
        updatedActive.id !== prevActive.id ||
        updatedActive.baseUrl !== prevActive.baseUrl
      ) {
        service.revokeAll();
      }
      const keyTarget =
        updatedActive.keyEnv === 'ARK_API_KEY' ? 'ARK_VIDEO_API_KEY' : updatedActive.keyEnv;
      if (input.apiKey && !options.vault.set(keyTarget, input.apiKey.trim())) {
        throw new Error('系统密钥库不可用，密钥未保存。');
      }
      if (input.clearKey) options.vault.remove(keyTarget);

      const nextProfiles = prevActive
        ? prev.profiles.map((p) =>
            p.id === prevActive.id
              ? {
                  ...updatedActive,
                  keyEnv: input.apiKey ? keyTarget : updatedActive.keyEnv,
                }
              : p,
          )
        : [
            {
              ...updatedActive,
              keyEnv: input.apiKey ? keyTarget : updatedActive.keyEnv,
            },
          ];
      persistConfig({
        enabled: nextProfiles.some((p) => resolveProfileKey(p).hasKey),
        defaultModelId: updatedActive.id,
        profiles: nextProfiles,
        ttsEnabled: resolvedTtsEnabled,
        ttsMode,
        ttsBaseUrl: resolvedTtsUrl,
        ttsVoice: resolvedTtsVoice,
        ttsAppId: resolvedTtsAppId,
      });
      options.configure(isActive());
      await options.restartGateway();
      return view();
    },
    async upsertModel(input: UpsertVideoModelInput) {
      const prev = readConfig();
      if (
        input.id &&
        !prev.profiles.some((p) => p.id === input.id) &&
        hostedProfiles(prev.profiles).some((p) => p.id === input.id)
      ) {
        throw new Error('云端托管的视频模型由管理员在账号后台配置，无法在本地编辑。');
      }
      const existing = input.id ? prev.profiles.find((p) => p.id === input.id) : undefined;
      if (existing && service.busy(existing.id)) {
        throw new Error('该视频模型有正在进行的生成任务，请先等待完成或取消后再修改。');
      }
      const normalizedUpstream = normalizeArkVideoModelAlias(input.upstreamModel.trim());
      const candidateId =
        existing?.id ??
        (input.id?.trim() ||
          (prev.profiles.some((p) => p.id === normalizedUpstream)
            ? `vid-${normalizedUpstream}-${randomBytes(2).toString('hex')}`
            : normalizedUpstream));

      let keyEnv: string;
      if (input.reuseSharedArkKey) {
        keyEnv = 'ARK_API_KEY';
      } else if (existing && existing.keyEnv !== 'ARK_API_KEY') {
        keyEnv = existing.keyEnv;
      } else if (!existing && !input.apiKey?.trim()) {
        keyEnv = 'ARK_VIDEO_API_KEY';
      } else if (
        !existing &&
        !prev.profiles.some((p) => p.keyEnv === 'ARK_VIDEO_API_KEY') &&
        !readSecretValue('ARK_VIDEO_API_KEY')
      ) {
        keyEnv = 'ARK_VIDEO_API_KEY';
      } else {
        keyEnv = assignVideoKeyEnv(prev.profiles);
      }

      const profile = validateVideoModelProfile({
        id: candidateId,
        name: input.name?.trim() || normalizedUpstream,
        provider: input.provider,
        upstreamModel: normalizedUpstream,
        baseUrl: input.baseUrl,
        keyEnv,
      });

      if (input.apiKey?.trim() && !options.vault.set(profile.keyEnv, input.apiKey.trim())) {
        throw new Error('系统密钥库不可用，密钥未保存。');
      }
      if (input.clearKey && profile.keyEnv !== 'ARK_API_KEY') {
        options.vault.remove(profile.keyEnv);
      }
      if (
        input.apiKey?.trim() ||
        input.clearKey ||
        (existing &&
          (existing.baseUrl !== profile.baseUrl ||
            existing.upstreamModel !== profile.upstreamModel))
      ) {
        service.revokeAll();
      }

      const nextProfiles = existing
        ? prev.profiles.map((p) => (p.id === existing.id ? profile : p))
        : [...prev.profiles, profile];
      const nextDefault = input.setAsDefault
        ? profile.id
        : !existing
          ? prev.defaultModelId || profile.id
          : prev.defaultModelId === existing.id
            ? profile.id
            : prev.defaultModelId;

      persistConfig({
        ...prev,
        enabled: nextProfiles.some((p) => resolveProfileKey(p).hasKey),
        defaultModelId: nextDefault,
        profiles: nextProfiles,
      });
      options.configure(isActive());
      await options.restartGateway();
      return view();
    },
    async deleteModel(id: string) {
      const prev = readConfig();
      if (
        !prev.profiles.some((p) => p.id === id) &&
        hostedProfiles(prev.profiles).some((p) => p.id === id)
      ) {
        throw new Error('云端托管的视频模型由管理员在账号后台配置，无法在本地删除。');
      }
      const target = prev.profiles.find((p) => p.id === id);
      if (!target) throw new Error('未找到要删除的视频模型配置。');
      if (service.busy(target.id)) {
        throw new Error('该视频模型有正在进行的生成任务，请先等待完成或取消后再删除。');
      }
      const nextProfiles = prev.profiles.filter((p) => p.id !== id);
      if (
        (target.keyEnv.startsWith(VIDEO_KEY_ENV_PREFIX) || target.keyEnv === 'ARK_VIDEO_API_KEY') &&
        !nextProfiles.some((p) => p.keyEnv === target.keyEnv)
      ) {
        options.vault.remove(target.keyEnv);
      }
      const nextDefault =
        prev.defaultModelId === target.id ? (nextProfiles[0]?.id ?? '') : prev.defaultModelId;
      service.revokeAll();
      persistConfig({
        ...prev,
        enabled: nextProfiles.some((p) => resolveProfileKey(p).hasKey),
        defaultModelId: nextDefault,
        profiles: nextProfiles,
      });
      options.configure(isActive());
      await options.restartGateway();
      return view();
    },
    list(threadId: string): VideoOperationView[] {
      const rows = service.list(threadId);
      const latest = rows.find((o) => o.operation_kind !== 'compose_local');
      const remaining = service.remaining(threadId);
      return rows.map((o) => {
        const posterPath = o.output_path ? posterPathForVideo(o.output_path) : null;
        const posterUrl =
          posterPath && existsSync(posterPath) && options.registerPoster
            ? (options.registerPoster(posterPath) ?? null)
            : null;
        return {
          ...(o === latest && remaining !== undefined ? { remainingAuthorized: remaining } : {}),
          ...(o.status === 'outcomeUnknown'
            ? {
                needsRiskAcknowledgement: service.needsRiskAcknowledgement(o),
              }
            : {}),
          id: o.id,
          callId: o.call_id,
          operationKind: o.operation_kind,
          status: o.status,
          model: o.model,
          providerTaskId: o.provider_task_id,
          shotId: o.shot_id,
          resolution: o.resolution,
          aspectRatio: o.aspect_ratio,
          durationSec: o.duration_sec,
          generateAudio: o.generate_audio === 1,
          artifactId: o.artifact_id,
          posterUrl,
          fileSizeBytes: o.file_size_bytes,
          errorCode: o.error_code,
          submitted: o.submitted_at !== null,
          createdAt: o.created_at,
          submittedAt: o.submitted_at,
          completedAt: o.completed_at,
        };
      });
    },
    readBrandVi(cwd: string | null): VideoBrandViView {
      const empty: VideoBrandViView = {
        workspacePath: cwd,
        brandName: '',
        slogan: '',
        ctaText: '',
        logoPath: '',
        qrImagePath: '',
        bgColor: '#0f172a',
        accentColor: '#2fa37a',
        textColor: '#ffffff',
      };
      if (!cwd || !existsSync(cwd)) return empty;
      const vi = readBrandViRaw(cwd);
      return {
        workspacePath: cwd,
        brandName: vi.brandName ?? '',
        slogan: vi.slogan ?? '',
        ctaText: vi.ctaText ?? '',
        logoPath: vi.logoPath ?? '',
        qrImagePath: vi.qrImagePath ?? '',
        bgColor: vi.bgColor ?? '#0f172a',
        accentColor: vi.accentColor ?? '#2fa37a',
        textColor: vi.textColor ?? '#ffffff',
      };
    },
    saveBrandVi(cwd: string, input: SaveVideoBrandViInput): VideoBrandViView {
      const saved = persistBrandVi(cwd, input);
      return {
        workspacePath: cwd,
        brandName: saved.brandName ?? '',
        slogan: saved.slogan ?? '',
        ctaText: saved.ctaText ?? '',
        logoPath: saved.logoPath ?? '',
        qrImagePath: saved.qrImagePath ?? '',
        bgColor: saved.bgColor ?? '#0f172a',
        accentColor: saved.accentColor ?? '#2fa37a',
        textColor: saved.textColor ?? '#ffffff',
      };
    },
    listStudioProjects(): VideoStudioProjectView[] {
      const raw = readMeta(options.store.db, 'video.studio.projects');
      if (!raw) return [];
      try {
        const parsed = JSON.parse(raw) as unknown;
        return Array.isArray(parsed) ? (parsed as VideoStudioProjectView[]) : [];
      } catch {
        return [];
      }
    },
    saveStudioProject(
      input: SaveVideoStudioProjectInput,
      fallbackCwd: string | null,
    ): VideoStudioProjectView {
      const current = this.listStudioProjects();
      const id = input.id?.trim() || `studio_${randomUUID()}`;
      const existing = current.find((p) => p.id === id);
      const next: VideoStudioProjectView = {
        id,
        title: input.title.trim() || '未命名广告视频',
        workspacePath: input.workspacePath ?? existing?.workspacePath ?? fallbackCwd ?? null,
        ...(input.modelId !== undefined
          ? { modelId: input.modelId }
          : existing?.modelId !== undefined
            ? { modelId: existing.modelId }
            : {}),
        lastPlanModelId: input.lastPlanModelId ?? existing?.lastPlanModelId,
        aspectRatio: input.aspectRatio,
        resolution: input.resolution,
        ...(input.brief !== undefined
          ? { brief: input.brief }
          : existing?.brief !== undefined
            ? { brief: existing.brief }
            : {}),
        ...(input.direction !== undefined
          ? { direction: input.direction }
          : existing?.direction !== undefined
            ? { direction: existing.direction }
            : {}),
        ...(input.beauty !== undefined
          ? { beauty: input.beauty }
          : existing?.beauty !== undefined
            ? { beauty: existing.beauty }
            : {}),
        ...(input.bgmMood !== undefined
          ? { bgmMood: input.bgmMood }
          : existing?.bgmMood !== undefined
            ? { bgmMood: existing.bgmMood }
            : {}),
        ...(input.transition !== undefined
          ? { transition: input.transition }
          : existing?.transition !== undefined
            ? { transition: existing.transition }
            : {}),
        ...(input.sceneContinuity !== undefined
          ? { sceneContinuity: input.sceneContinuity }
          : existing?.sceneContinuity !== undefined
            ? { sceneContinuity: existing.sceneContinuity }
            : {}),
        ...(input.entities !== undefined
          ? { entities: input.entities }
          : existing?.entities !== undefined
            ? { entities: existing.entities }
            : {}),
        ...(input.assetMappings !== undefined
          ? { assetMappings: input.assetMappings }
          : existing?.assetMappings !== undefined
            ? { assetMappings: existing.assetMappings }
            : {}),
        scriptText: input.scriptText,
        scriptStyle: input.scriptStyle,
        targetDurationSec: input.targetDurationSec,
        shots: input.shots,
        subtitles: input.subtitles,
        voiceoverRef: input.voiceoverRef ?? null,
        voiceEnabled: input.voiceEnabled ?? existing?.voiceEnabled ?? true,
        subtitlesEnabled: input.subtitlesEnabled ?? existing?.subtitlesEnabled ?? true,
        outroEnabled: input.outroEnabled ?? existing?.outroEnabled ?? true,
        ttsVoice: input.ttsVoice ?? readConfig().ttsVoice,
        ttsSpeed: input.ttsSpeed ?? 1.05,
        bgmPath: input.bgmPath ?? '',
        bgmName: input.bgmName ?? '',
        bgmDucking: input.bgmDucking ?? true,
        watermarkEnabled: input.watermarkEnabled ?? true,
        updatedAt: Date.now(),
      };
      const merged = [next, ...current.filter((p) => p.id !== id)].slice(0, 50);
      writeMeta(options.store.db, 'video.studio.projects', JSON.stringify(merged));
      return next;
    },
    deleteStudioProject(id: string): void {
      service.revoke(id);
      const current = this.listStudioProjects().filter((p) => p.id !== id);
      writeMeta(options.store.db, 'video.studio.projects', JSON.stringify(current));
    },
    importStudioAsset(cwd: string, input: ImportVideoStudioAssetInput): VideoStudioAssetView {
      const realRoot = realpathSync(cwd);
      const rawBytes = Buffer.from(input.dataBase64, 'base64');
      const maxBytes = input.kind === 'image' ? 10 * 1024 * 1024 : 25 * 1024 * 1024;
      if (rawBytes.length === 0 || rawBytes.length > maxBytes) {
        throw new Error(
          input.kind === 'image' ? '图片为空或超过 10 MB 上限。' : '音频为空或超过 25 MB 上限。',
        );
      }
      const ext = extname(input.fileName).toLowerCase();
      let mimeType: string;
      if (input.kind === 'image') {
        const isPng =
          rawBytes.length >= 4 &&
          rawBytes[0] === 0x89 &&
          rawBytes[1] === 0x50 &&
          rawBytes[2] === 0x4e &&
          rawBytes[3] === 0x47;
        const isJpg =
          rawBytes.length >= 3 &&
          rawBytes[0] === 0xff &&
          rawBytes[1] === 0xd8 &&
          rawBytes[2] === 0xff;
        const isWebp =
          rawBytes.length >= 12 &&
          rawBytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
          rawBytes.subarray(8, 12).toString('ascii') === 'WEBP';
        if (!isPng && !isJpg && !isWebp) {
          throw new Error('仅支持 PNG、JPG 或 WebP 图片文件。');
        }
        mimeType = isPng ? 'image/png' : isJpg ? 'image/jpeg' : 'image/webp';
      } else {
        if (!['.mp3', '.m4a', '.wav', '.aac'].includes(ext)) {
          throw new Error('仅支持 MP3、M4A、WAV 或 AAC 音频文件。');
        }
        mimeType = ext === '.wav' ? 'audio/wav' : ext === '.m4a' ? 'audio/mp4' : 'audio/mpeg';
      }

      const safeExt =
        input.kind === 'image'
          ? mimeType === 'image/png'
            ? '.png'
            : mimeType === 'image/jpeg'
              ? '.jpg'
              : '.webp'
          : ext;
      const baseClean =
        basename(input.fileName, extname(input.fileName))
          .replace(/[^A-Za-z0-9\u4e00-\u9fff._-]/g, '_')
          .slice(0, 40) || 'asset';
      const dir = join(realRoot, 'artifacts', 'videos', 'studio-assets');
      mkdirSync(dir, { recursive: true });
      const destPath = join(dir, `${baseClean}-${randomBytes(4).toString('hex')}${safeExt}`);
      writeFileSync(destPath, rawBytes);

      const relativePath = relative(realRoot, destPath).split(sep).join('/');
      const previewUrl = options.registerMedia
        ? (options.registerMedia(destPath, mimeType) ?? null)
        : null;
      const referenceRef =
        input.kind === 'image'
          ? service.registerReference(realRoot, destPath, input.studioId)
          : null;
      return {
        fileName: basename(input.fileName),
        relativePath,
        previewUrl,
        referenceRef,
      };
    },
    async studioGenerateShot(
      cwd: string,
      input: StudioGenerateShotInput,
    ): Promise<VideoOperationView | null> {
      if (input.confirmed !== true && input.authorization !== 'reuse')
        throw new Error('未通过费用与上传确认，已取消本次调用。');
      const cfg = readConfig();
      const targetProfile = input.model ? findProfile(input.model, cfg) : activeProfile(cfg);
      if (!targetProfile) {
        throw new Error('所选视频模型未配置或已被移除，请在视频工作室重新选择模型。');
      }
      if (options.denied() || !resolveProfileKey(targetProfile).hasKey) {
        throw new Error('请先在「设置 → 模型 → 视频模型」中添加并配置所选视频模型的密钥。');
      }
      if (input.confirmed === true && input.baseUrl && input.baseUrl !== targetProfile.baseUrl)
        throw new Error('视频模型配置已变更，请重新打开工作室确认。');
      const realRoot = realpathSync(cwd);
      const callId = `studio_shot_${randomUUID()}`;
      studioActiveCalls.set(callId, {
        threadId: input.studioId,
        cwd: realRoot,
        confirmed: input.confirmed === true,
      });
      try {
        const op = await service.generate(
          {
            threadId: input.studioId,
            turnId: `studio_turn_${Date.now()}`,
            callId,
            cwd: realRoot,
            model: targetProfile.id,
            baseUrl: targetProfile.baseUrl,
          },
          {
            prompt: input.prompt,
            resolution: input.resolution,
            aspectRatio: input.aspectRatio,
            durationSec: input.durationSec,
            generateAudio: input.generateAudio,
            shotId: input.shotId,
            ...(input.referenceImageRefs?.length
              ? { referenceImageRefs: input.referenceImageRefs }
              : {}),
          },
          input.confirmed === true ? (input.authorization === 'batch' ? 'batch' : 'once') : 'reuse',
        );
        if (op.error_code === 'VIDEO_CONFIRMATION_REQUIRED') return null;
        const mapped = this.list(input.studioId).find((o) => o.id === op.id);
        if (!mapped) throw new Error('未能读取生成的视频记录。');
        return mapped;
      } catch (error) {
        if (error instanceof VideoApiError && error.code === 'VIDEO_CONFIRMATION_REQUIRED')
          return null;
        throw error;
      } finally {
        studioActiveCalls.delete(callId);
      }
    },
    async studioSynthesizeVoiceover(
      cwd: string,
      input: StudioSynthesizeVoiceoverInput,
    ): Promise<StudioSynthesizeVoiceoverResult> {
      const cfg = readConfig();
      if (!cfg.ttsEnabled || options.denied()) {
        throw new Error('请先在「设置 → 模型 → AI 视频 → 商业旁白配音（TTS）」中启用配音服务。');
      }
      if (!input.confirmed) {
        throw new Error('未通过商业配音费用确认，已取消本次调用。');
      }
      const realRoot = realpathSync(cwd);
      const callId = `studio_vo_${randomUUID()}`;
      studioActiveCalls.set(callId, { threadId: input.studioId, cwd: realRoot, confirmed: true });
      try {
        const res = await service.synthesizeVoiceover(
          {
            threadId: input.studioId,
            turnId: `studio_turn_${Date.now()}`,
            callId,
            cwd: realRoot,
            model: 'video-tts',
            baseUrl: cfg.ttsBaseUrl,
          },
          {
            ...(input.script ? { script: input.script } : {}),
            ...(input.segments ? { segments: input.segments } : {}),
            voice: input.voice?.trim() || cfg.ttsVoice,
            ...(input.speed !== undefined ? { speed: input.speed } : {}),
            ...(input.pauseMs !== undefined ? { pauseMs: input.pauseMs } : {}),
            ...(input.offsetSec !== undefined ? { offsetSec: input.offsetSec } : {}),
          },
        );
        return {
          voiceoverRef: res.voiceoverRef,
          subtitles: res.subtitles,
          totalDurationSec: res.totalDurationSec,
          voice: res.voice,
          segmentCount: res.segmentCount,
          version: res.version,
        };
      } finally {
        studioActiveCalls.delete(callId);
      }
    },
    async studioComposeLocal(
      cwd: string,
      input: StudioComposeLocalInput,
    ): Promise<VideoOperationView> {
      const realRoot = realpathSync(cwd);
      const callId = `studio_comp_${randomUUID()}`;
      studioActiveCalls.set(callId, { threadId: input.studioId, cwd: realRoot, confirmed: true });
      try {
        const op = await service.composeLocal(
          {
            threadId: input.studioId,
            turnId: `studio_turn_${Date.now()}`,
            callId,
            cwd: realRoot,
            model: 'local-ffmpeg',
            baseUrl: 'local://ffmpeg',
          },
          {
            clipRefs: input.clipRefs,
            aspectRatio: input.aspectRatio,
            resolution: input.resolution,
            ...(input.title ? { title: input.title } : {}),
            ...(input.subtitles ? { subtitles: input.subtitles } : {}),
            ...(input.voiceoverRef ? { voiceoverRef: input.voiceoverRef } : {}),
            ...(input.bgmPath ? { bgmPath: input.bgmPath } : {}),
            ...(input.bgmVolume !== undefined ? { bgmVolume: input.bgmVolume } : {}),
            ...(input.bgmDucking !== undefined ? { bgmDucking: input.bgmDucking } : {}),
            ...(input.watermarkLogoPath ? { watermarkLogoPath: input.watermarkLogoPath } : {}),
            ...(input.outro ? { outro: input.outro } : {}),
          },
        );
        const mapped = this.list(input.studioId).find((o) => o.id === op.id);
        if (!mapped) throw new Error('未能读取本地合成结果。');
        return mapped;
      } finally {
        studioActiveCalls.delete(callId);
      }
    },
    async studioOptimizeScript(
      input: StudioOptimizeScriptInput,
    ): Promise<StudioOptimizeScriptResult> {
      const script = input.script.trim();
      if (!script || script.length > 3000) {
        throw new Error('脚本内容不能为空，且需控制在 3000 字以内。');
      }
      const modelId = input.modelId?.trim() || (await options.defaultChatModel?.());
      if (!modelId) {
        throw new Error('尚未配置可用对话模型，请先到「设置 → 模型」配置后再使用 AI 优化脚本。');
      }
      const goalLabel: Record<StudioOptimizeScriptInput['goal'], string> = {
        hook: '强化前3秒痛点钩子与完播率',
        concise: `精简字数以严格适配 ${input.targetDurationSec} 秒广告节奏`,
        spoken: '改写为自然口语化的商业播音短句（适合 TTS 配音与单行字幕）',
        cta: '强化价格锚点、信任背书与片尾扫码转化号召',
      };
      const styleLabel: Record<StudioOptimizeScriptInput['style'], string> = {
        drama: '剧情与情景短剧自然对话',
        hook: '电商信息流爆款种草',
        tech: '科技新品发布会克制高级感',
        b2b: 'B2B 企业解决方案痛点反转',
      };
      const systemPrompt =
        '你是资深企业广告与产品推广短视频编导。请优化用户的广告口播脚本，严格返回 JSON 对象：' +
        '{"badge":"简短版本标签(8字内)","optimizedScript":"优化后的完整脚本，每行一句，适合直接拆分为3-4个分镜与中文字幕","notes":["优化点1","优化点2","优化点3"]}。' +
        '不要输出 Markdown 代码块标记，不要虚构未提及的参数，只返回合法 JSON。';
      const userPrompt =
        `广告风格：${styleLabel[input.style]}\n` +
        `优化目标：${goalLabel[input.goal]}\n` +
        `目标时长：${input.targetDurationSec} 秒\n` +
        (input.customNote?.trim() ? `补充要求：${input.customNote.trim()}\n` : '') +
        `\n原脚本：\n${script}`;

      const gateway = options.gateway();
      const response = await fetch(new URL('responses', gateway.baseUrl.replace(/\/?$/, '/')), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(gateway.token ? { Authorization: 'Bearer ' + gateway.token } : {}),
        },
        body: JSON.stringify({
          model: modelId,
          instructions: systemPrompt,
          input: [
            { type: 'message', role: 'user', content: [{ type: 'input_text', text: userPrompt }] },
          ],
          stream: true,
        }),
        signal: AbortSignal.timeout(45_000),
        redirect: 'error',
      });
      if (!response.ok) {
        const errBody = (await response.text().catch(() => '')).slice(0, 200);
        throw new Error(
          `对话模型优化脚本失败（HTTP ${response.status}）${errBody ? `：${errBody}` : '，请检查模型配置。'}`,
        );
      }
      const rawSse = await response.text();
      let assembled = '';
      for (const line of rawSse.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const evt = JSON.parse(payload) as {
            type?: string;
            delta?: string;
            text?: string;
          };
          if (evt.type === 'response.output_text.delta' && typeof evt.delta === 'string') {
            assembled += evt.delta;
          } else if (
            evt.type === 'response.output_text.done' &&
            typeof evt.text === 'string' &&
            !assembled
          ) {
            assembled = evt.text;
          }
        } catch {
          // 忽略非 JSON 事件行
        }
      }
      const cleaned = assembled
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      let parsed: { badge?: unknown; optimizedScript?: unknown; notes?: unknown } | null = null;
      try {
        parsed = JSON.parse(cleaned) as {
          badge?: unknown;
          optimizedScript?: unknown;
          notes?: unknown;
        };
      } catch {
        const match = cleaned.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            parsed = JSON.parse(match[0]) as {
              badge?: unknown;
              optimizedScript?: unknown;
              notes?: unknown;
            };
          } catch {
            parsed = null;
          }
        }
      }
      const optimizedScript =
        typeof parsed?.optimizedScript === 'string' && parsed.optimizedScript.trim()
          ? parsed.optimizedScript.trim()
          : cleaned;
      if (!optimizedScript) {
        throw new Error('对话模型未返回有效脚本内容，请重试。');
      }
      const notes =
        Array.isArray(parsed?.notes) && parsed.notes.every((n) => typeof n === 'string')
          ? (parsed.notes as string[]).slice(0, 5)
          : [`已按「${goalLabel[input.goal]}」重写脚本（使用模型 ${modelId}）`];
      const badge =
        typeof parsed?.badge === 'string' && parsed.badge.trim()
          ? parsed.badge.trim().slice(0, 24)
          : 'AI 优化版';
      return { optimizedScript, badge, notes, modelUsed: modelId };
    },
    async studioPlanScript(
      cwd: string | null,
      input: StudioPlanScriptInput,
    ): Promise<StudioPlanScriptResult> {
      const brief = input.brief.trim();
      if (!brief || brief.length > 3000) {
        throw new Error('创作需求不能为空，且需控制在 3000 字以内。');
      }
      const modelId = input.modelId?.trim() || (await options.defaultChatModel?.());
      if (!modelId) {
        throw new Error('尚未配置可用对话模型，请先到「设置 → 模型」配置后再使用 AI 导演策划。');
      }
      const mode = input.mode ?? 'plan';
      const styleLabel: Record<StudioPlanScriptInput['style'], string> = {
        drama: '剧情 · 情景短剧',
        hook: '电商信息流爆款种草',
        tech: '科技新品发布会实拍',
        b2b: 'B2B 企业解决方案故事',
      };

      const imageParts: Array<{ type: 'input_image'; image_url: string }> = [];
      const refSummaries: string[] = [];
      const realRoot = cwd && existsSync(cwd) ? realpathSync(cwd) : null;
      const MAX_PLAN_REF_IMAGES = 9;
      const MAX_VISION_TOTAL_BYTES = 12 * 1024 * 1024;
      let visionTotalBytes = 0;
      for (const ref of (input.referenceImages ?? []).slice(0, MAX_PLAN_REF_IMAGES)) {
        refSummaries.push(`${ref.tag}（文件名：${ref.fileName}）`);
        if (realRoot && ref.relativePath) {
          try {
            const candidate = join(realRoot, ref.relativePath);
            if (existsSync(candidate)) {
              const realFile = realpathSync(candidate);
              const rel = relative(realRoot, realFile);
              if (rel && !rel.startsWith('..') && !rel.startsWith(sep)) {
                const raw = readFileSync(realFile);
                if (
                  raw.length > 0 &&
                  raw.length <= 4 * 1024 * 1024 &&
                  visionTotalBytes + raw.length <= MAX_VISION_TOTAL_BYTES
                ) {
                  visionTotalBytes += raw.length;
                  const ext = extname(realFile).toLowerCase();
                  const mime =
                    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
                  imageParts.push({
                    type: 'input_image',
                    image_url: `data:${mime};base64,${raw.toString('base64')}`,
                  });
                }
              }
            }
          } catch {
            // 忽略单张不可读参考图，不阻塞脚本策划
          }
        }
      }

      const targetShotCount = Math.max(
        3,
        Math.min(8, Math.round((input.targetDurationSec || 20) / 5)),
      );
      const systemPrompt =
        '你是资深影视与商业短视频导演兼分镜师。请根据用户需求（及可能附带的参考图），输出严格合法的 JSON 对象（不要输出 Markdown 代码块，不要输出额外解释）：\n' +
        '{\n' +
        '  "title": "简短项目名(18字内)",\n' +
        '  "direction": "例如 智能匹配（剧情 · 情景短剧） 或 智能匹配（产品 · 科技新品首发）",\n' +
        '  "beauty": "真实 | 商业精修 | 电影胶片 | 自然轻美颜",\n' +
        '  "bgmMood": "建议的背景音乐情绪与乐器",\n' +
        '  "transition": "硬切 | 自然叠化 | 动作承接切",\n' +
        '  "sceneContinuity": "全片场景空间、光线、色彩质感、拍摄风格、画幅与总时长的连续性总描述",\n' +
        '  "assetBindings": [{"tag":"Image1","binding":"人物B · 自动 或 产品主体 · 自动","note":"补充参考图，按文中引用它的要求使用，不采用图中的文字。"}],\n' +
        '  "entities": [{"id":"ent_1","name":"人物A 或 产品主体","appearance":"极其细腻的外貌、发型、服饰、配饰或产品材质/颜色/指示灯锁定描述，用于跨镜头一致性","voice":"音色、性别/年龄感与语气"}],\n' +
        '  "shots": [{"id":"S1","title":"镜头 1","durationSec":4,"shotSize":"特写|近景|中近景|中景|全景","camera":"具体机位与运镜，如正面平视机位/机位稍向人物A倾斜/侧面缓推","prompt":"高密度导演级画面动作、微表情、道具互动、服装细节与环境光线衔接描述（不含台词）","speaker":"说话人名称如人物A/人物B/旁白","narration":"自然简洁的台词或旁白（若纯画面留空）","lipSync":"lip|voiceover|none","refTag":"若本镜需参考上传图片则填 Image1，否则空字符串"}]\n' +
        '}\n' +
        '硬性要求：\n' +
        '1. 若附带参考图（最多支持 Image1~Image9），必须逐一观察图中人物外貌/发型/服饰/帽饰/耳饰、产品细节或场景，精准写入 entities.appearance，并在 assetBindings 中写明每张图绑定对象且强调不采用图中文字；每个分镜的 refTag 精准选择本镜最需要引用的 1 张核心参考图（如需同时引用多张，可在 prompt 中用 [Image1]、[Image2] 标注，单镜不超过 4 张）。\n' +
        '2. 每个分镜 durationSec 为 4-10 的整数，所有分镜时长之和贴近目标时长。\n' +
        '3. 明确区分出镜说话（lipSync="lip"，口型与台词对位）与画外音/旁白（lipSync="voiceover"，不对口型）。\n' +
        '4. 画面描述必须具体到景别、机位、动作、道具、背景与光线衔接，拒绝空洞套话。';

      const existingSummary =
        mode !== 'plan' && input.existingShots?.length
          ? `\n当前已有主体：${JSON.stringify(input.existingEntities ?? [])}\n当前已有分镜：${JSON.stringify(input.existingShots)}\n` +
            (mode === 'enrich-shot' && input.targetShotId
              ? `本次只需重点丰富 id=${input.targetShotId} 这一镜的运镜、动作、表情、道具与光线细节，其他分镜保持原样返回。`
              : '本次请在保持原有故事线与时长的基础上，全面丰富全部镜头的景别、机位、微动作、材质与光线衔接细节。')
          : '';

      const userText =
        `创作需求：${brief}\n` +
        `倾向方向：${input.direction?.trim() || styleLabel[input.style]}\n` +
        `画幅与目标时长：${input.aspectRatio}，约 ${input.targetDurationSec} 秒（建议 ${targetShotCount} 个镜头）\n` +
        (refSummaries.length > 0
          ? `已上传参考图：${refSummaries.join('、')}\n`
          : '未上传参考图。\n') +
        existingSummary;

      const gateway = options.gateway();
      const callGateway = async (withImages: boolean): Promise<string> => {
        const content: Array<Record<string, unknown>> = [{ type: 'input_text', text: userText }];
        if (withImages) {
          for (const img of imageParts) content.push(img);
        }
        const response = await fetch(new URL('responses', gateway.baseUrl.replace(/\/?$/, '/')), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(gateway.token ? { Authorization: 'Bearer ' + gateway.token } : {}),
          },
          body: JSON.stringify({
            model: modelId,
            instructions: systemPrompt,
            input: [{ type: 'message', role: 'user', content }],
            stream: true,
          }),
          signal: AbortSignal.timeout(60_000),
          redirect: 'error',
        });
        const rawSse = await response.text();
        if (!response.ok) {
          throw directorPlanError(response.status, parseResponsesErrorBody(rawSse));
        }
        let assembled = '';
        let failure: Error | undefined;
        for (const line of rawSse.split(/\r?\n/)) {
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const evt = JSON.parse(payload) as {
              type?: string;
              delta?: string;
              text?: string;
              response?: { error?: unknown };
              error?: unknown;
            };
            if (evt.type === 'response.output_text.delta' && typeof evt.delta === 'string') {
              assembled += evt.delta;
            } else if (
              evt.type === 'response.output_text.done' &&
              typeof evt.text === 'string' &&
              !assembled
            ) {
              assembled = evt.text;
            } else if (evt.type === 'response.failed' || evt.type === 'error') {
              failure = directorPlanError(200, evt.response?.error ?? evt.error ?? evt);
            }
          } catch {
            // 忽略非 JSON 行
          }
        }
        if (failure) throw failure;
        return assembled;
      };

      let visionUsed = imageParts.length > 0;
      let rawText: string;
      try {
        rawText = await callGateway(visionUsed).catch((error: unknown) => {
          if (!visionUsed || !(error instanceof PlanImageUnsupportedError)) throw error;
          visionUsed = false;
          return callGateway(false);
        });
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'name' in error &&
          error.name === 'TimeoutError'
        ) {
          throw new Error('对话模型响应超时（60 秒），请稍后重试。');
        }
        if (error instanceof TypeError) throw new Error('无法连接对话模型，请检查网络和模型配置。');
        throw error;
      }

      const cleaned = rawText
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(cleaned) as Record<string, unknown>;
      } catch {
        const match = cleaned.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            parsed = JSON.parse(match[0]) as Record<string, unknown>;
          } catch {
            parsed = null;
          }
        }
      }
      if (!parsed || !Array.isArray(parsed.shots) || parsed.shots.length === 0) {
        throw new Error('对话模型未返回结构化导演分镜，请重试或更换模型。');
      }

      const entities: VideoStudioEntityView[] = Array.isArray(parsed.entities)
        ? parsed.entities
            .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
            .slice(0, 6)
            .map((e, idx) => ({
              id: typeof e.id === 'string' && e.id.trim() ? e.id.trim() : `ent_${idx + 1}`,
              name:
                typeof e.name === 'string' && e.name.trim()
                  ? e.name.trim().slice(0, 24)
                  : `主体 ${idx + 1}`,
              appearance:
                typeof e.appearance === 'string' && e.appearance.trim()
                  ? e.appearance.trim().slice(0, 400)
                  : '智能匹配 · 保持跨镜头外观与服饰细节一致',
              voice:
                typeof e.voice === 'string' && e.voice.trim()
                  ? e.voice.trim().slice(0, 160)
                  : '智能匹配 · 自然清晰人声',
            }))
        : [];

      const assetBindings = (input.referenceImages ?? []).map((ref, idx) => {
        const matched = Array.isArray(parsed?.assetBindings)
          ? (parsed.assetBindings as Record<string, unknown>[]).find(
              (b) => b && typeof b === 'object' && b.tag === ref.tag,
            )
          : undefined;
        return {
          tag: ref.tag,
          binding:
            typeof matched?.binding === 'string' && matched.binding.trim()
              ? matched.binding.trim().slice(0, 32)
              : idx === 0 && entities[0]
                ? `${entities[0].name} · 自动`
                : '参考素材 · 自动',
          note:
            typeof matched?.note === 'string' && matched.note.trim()
              ? matched.note.trim().slice(0, 160)
              : '补充参考图，按文中引用它的要求使用，不采用图中的文字。',
        };
      });

      const validTags = new Set((input.referenceImages ?? []).map((r) => r.tag));
      const shots: StudioPlanScriptShotResult[] = (parsed.shots as unknown[])
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .slice(0, 12)
        .map((s, idx) => {
          const rawDur = Number(s.durationSec);
          const durationSec = Number.isFinite(rawDur)
            ? Math.max(4, Math.min(15, Math.round(rawDur)))
            : 5;
          const rawLip = s.lipSync;
          const lipSync: 'lip' | 'voiceover' | 'none' =
            rawLip === 'lip' || rawLip === 'voiceover' || rawLip === 'none'
              ? rawLip
              : typeof s.narration === 'string' && s.narration.trim()
                ? 'voiceover'
                : 'none';
          const rawTag = typeof s.refTag === 'string' ? s.refTag.trim() : '';
          return {
            id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `S${idx + 1}`,
            title:
              typeof s.title === 'string' && s.title.trim() ? s.title.trim() : `镜头 ${idx + 1}`,
            durationSec,
            shotSize:
              typeof s.shotSize === 'string' && s.shotSize.trim() ? s.shotSize.trim() : '中近景',
            camera:
              typeof s.camera === 'string' && s.camera.trim() ? s.camera.trim() : '正面平视机位',
            prompt:
              typeof s.prompt === 'string' && s.prompt.trim()
                ? s.prompt.trim().slice(0, 1000)
                : `围绕「${brief.slice(0, 18)}」的实拍画面，自然光线，平稳运镜。`,
            speaker:
              typeof s.speaker === 'string' && s.speaker.trim()
                ? s.speaker.trim().slice(0, 24)
                : entities[0]?.name || '旁白',
            narration: typeof s.narration === 'string' ? s.narration.trim().slice(0, 300) : '',
            lipSync,
            ...(rawTag && validTags.has(rawTag) ? { refTag: rawTag } : {}),
          };
        });

      if (!shots.length) throw new Error('对话模型返回的分镜格式无效，请重试或更换模型。');
      const title =
        typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title.trim().slice(0, 28)
          : brief
              .split(/[。！？!?\n]/)[0]
              ?.trim()
              .slice(0, 22) || '新视频脚本';
      const direction =
        typeof parsed.direction === 'string' && parsed.direction.trim()
          ? parsed.direction.trim().slice(0, 40)
          : `智能匹配（${styleLabel[input.style]}）`;
      const beauty =
        typeof parsed.beauty === 'string' && parsed.beauty.trim() ? parsed.beauty.trim() : '真实';
      const bgmMood =
        typeof parsed.bgmMood === 'string' && parsed.bgmMood.trim()
          ? parsed.bgmMood.trim().slice(0, 60)
          : '智能匹配';
      const transition =
        typeof parsed.transition === 'string' && parsed.transition.trim()
          ? parsed.transition.trim().slice(0, 20)
          : '硬切';
      const sceneContinuity =
        typeof parsed.sceneContinuity === 'string' && parsed.sceneContinuity.trim()
          ? parsed.sceneContinuity.trim().slice(0, 600)
          : `${input.aspectRatio === '9:16' ? '9:16竖屏' : '16:9横屏'}真实彩色实拍，自然光线，画面风格前后连贯。`;

      return {
        title,
        direction,
        beauty,
        bgmMood,
        transition,
        sceneContinuity,
        visionUsed,
        modelUsed: modelId,
        assetBindings,
        entities,
        shots,
      };
    },
    recover: () => service.recover(),
    acknowledge(operationId: string) {
      service.acknowledgeUnknown(operationId);
    },
    revoke: service.revoke,
    sharedKeyChanged() {
      if (resolveKeySource() !== 'dedicated') service.revokeAll();
    },
    cancel(threadId: string, operationId: string) {
      return service.cancel(threadId, operationId);
    },
    stop,
    stopApprovals,
    remove(threadId: string) {
      service.deleteThread(threadId);
    },
    rotate() {
      stopApprovals();
      bindings.clear();
      token = randomBytes(32).toString('base64url');
    },
    close() {
      stopApprovals();
      bindings.clear();
      server.closeAllConnections();
      server.close();
    },
  };
}

export type VideoHost = ReturnType<typeof createVideoHost>;
