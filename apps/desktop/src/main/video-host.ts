/** 视频工具只接收不透明引用；真实任务身份来自适配层正在执行的 MCP item（设计 29）。 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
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
  type VideoVoiceoverInput,
} from '@evowork/video-generation';
import {
  TTS_VOICES,
  VIDEO_API_BASE,
  VIDEO_MODELS,
  VideoApiError,
  ttsBaseUrl,
  ttsProviderMode,
  ttsVoiceId,
  videoBaseUrl,
  videoModelId,
  type TtsSynthesizeResponse,
  type VideoPollResponse,
  type VideoSubmitResponse,
} from '@evowork/gateway';
import { readMeta, writeMeta, type Store } from '@evowork/store';
import type { Adapter } from '@evowork/kernel-adapter';
import type { AccountVault } from './account.js';
import type {
  ImportVideoStudioAssetInput,
  SaveVideoBrandViInput,
  SaveVideoSettingsInput,
  SaveVideoStudioProjectInput,
  StudioComposeLocalInput,
  StudioGenerateShotInput,
  StudioOptimizeScriptInput,
  StudioOptimizeScriptResult,
  StudioSynthesizeVoiceoverInput,
  StudioSynthesizeVoiceoverResult,
  VideoBrandViView,
  VideoOperationView,
  VideoSettingsView,
  VideoStudioAssetView,
  VideoStudioProjectView,
} from '../shared/ipc.js';

export interface VideoHostOptions {
  store: Store;
  adapter: () => Adapter;
  vault: AccountVault;
  secretBackend: string;
  keySources?: (() => { dedicated: boolean; sharedArk: boolean }) | undefined;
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

export function createVideoHost(options: VideoHostOptions) {
  let token = randomBytes(32).toString('base64url');
  const bindings = new Map<string, () => boolean>();
  /** 仅限桌面「视频工作室」显式用户点击并经 K6 弹窗确认的单次受控调用上下文。 */
  const studioActiveCalls = new Map<
    string,
    { threadId: string; cwd: string; confirmed: boolean }
  >();

  const readConfig = () => {
    const raw = readMeta(options.store.db, 'video.settings');
    try {
      const saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const ttsMode = ttsProviderMode(
        typeof saved.ttsMode === 'string' ? saved.ttsMode : undefined,
      );
      return {
        enabled: saved.enabled === true,
        model: videoModelId(typeof saved.model === 'string' ? saved.model : VIDEO_MODELS[0]!.id),
        baseUrl: videoBaseUrl(typeof saved.baseUrl === 'string' ? saved.baseUrl : VIDEO_API_BASE),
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
      return {
        enabled: false,
        model: VIDEO_MODELS[0]!.id,
        baseUrl: VIDEO_API_BASE,
        ttsEnabled: false,
        ttsMode,
        ttsBaseUrl: ttsBaseUrl(undefined, ttsMode),
        ttsVoice: ttsVoiceId(undefined, ttsMode),
        ttsAppId: '',
      };
    }
  };

  const resolveKeySource = (): VideoSettingsView['keySource'] => {
    if (options.keySources) {
      const s = options.keySources();
      if (s.dedicated) return 'dedicated';
      if (s.sharedArk) return 'shared-ark';
      return 'none';
    }
    if (options.vault.get('ARK_VIDEO_API_KEY')) return 'dedicated';
    if (options.vault.get('ARK_API_KEY')) return 'shared-ark';
    return 'none';
  };

  const view = (): VideoSettingsView => {
    const cfg = readConfig();
    const keySource = resolveKeySource();
    const ffmpeg = service.ffmpegStatus();
    const ttsDedicatedKey = Boolean(options.vault.get('VIDEO_TTS_API_KEY'));
    return {
      enabled: cfg.enabled && !options.denied(),
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      hasKey: keySource !== 'none',
      keySource,
      ffmpegAvailable: ffmpeg.available,
      ffmpegSource: ffmpeg.source,
      ttsEnabled: cfg.ttsEnabled && !options.denied(),
      ttsMode: cfg.ttsMode,
      ttsBaseUrl: cfg.ttsBaseUrl,
      ttsVoice: cfg.ttsVoice,
      ttsAppId: cfg.ttsAppId,
      ttsHasKey: ttsDedicatedKey || keySource !== 'none',
      ttsVoices: TTS_VOICES.map((v) => ({ id: v.id, name: v.name, provider: v.provider })),
      models: VIDEO_MODELS.map((m) => ({ id: m.id, name: m.name })),
      secretBackend: options.secretBackend,
    };
  };

  const valid = (context: VideoContext) => {
    const cfg = readConfig();
    const localCompose = context.model === 'local-ffmpeg';
    const voiceoverTts = context.model === 'video-tts' && cfg.ttsEnabled && !options.denied();

    const studioCall = studioActiveCalls.get(context.callId);
    if (studioCall) {
      return (
        studioCall.threadId === context.threadId &&
        studioCall.cwd === context.cwd &&
        existsSync(context.cwd) &&
        (localCompose ||
          voiceoverTts ||
          (cfg.enabled &&
            !options.denied() &&
            cfg.model === context.model &&
            cfg.baseUrl === context.baseUrl))
      );
    }

    const row = options.store.threads.get(context.threadId);
    return (
      (localCompose ||
        voiceoverTts ||
        (cfg.enabled &&
          !options.denied() &&
          cfg.model === context.model &&
          cfg.baseUrl === context.baseUrl)) &&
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
    ask: async (context, message, signal) => {
      const studioCall = studioActiveCalls.get(context.callId);
      if (studioCall) {
        return studioCall.confirmed === true && !signal.aborted;
      }
      const choice = '确认本次上传与费用';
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
              properties: { scope: { type: 'string', enum: [choice, '取消'] } },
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
      return reply.decision === 'accept' && 'optionId' in reply && reply.optionId === choice;
    },
    submit: (request, signal) =>
      gatewayJson<VideoSubmitResponse>(
        'evowork/video-operations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        },
        signal,
        50_000,
        true,
      ),
    poll: (providerTaskId, signal) =>
      gatewayJson<VideoPollResponse>(
        `evowork/video-operations/${encodeURIComponent(providerTaskId)}`,
        { method: 'GET' },
        signal,
        25_000,
        false,
      ),
    download: async (providerTaskId, signal) => {
      const gateway = options.gateway();
      const response = await fetch(
        new URL(
          `evowork/video-operations/${encodeURIComponent(providerTaskId)}/download`,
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
    cancelRemote: (providerTaskId, signal) =>
      gatewayJson<{ cancelled: boolean }>(
        `evowork/video-operations/${encodeURIComponent(providerTaskId)}`,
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

  function stopApprovals(): void {
    options.adapter().cancelVideoApprovals();
  }

  function stop(threadId?: string): void {
    stopApprovals();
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

          if (!readConfig().enabled || options.denied() || !view().hasKey) {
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
                model: readConfig().model,
                baseUrl: readConfig().baseUrl,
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

  options.configure(view().enabled && view().hasKey);

  return {
    ready,
    get environment() {
      return { EVOWORK_VIDEO_ENDPOINT: endpoint(), EVOWORK_VIDEO_TOKEN: token };
    },
    env() {
      const cfg = readConfig();
      const ttsKey = options.vault.get('VIDEO_TTS_API_KEY');
      return {
        VIDEO_BASE_URL: cfg.baseUrl,
        EVOWORK_DISABLE_VIDEO_GENERATION: view().enabled ? '0' : '1',
        EVOWORK_ENABLE_VIDEO_TTS: cfg.ttsEnabled && !options.denied() ? '1' : '0',
        VIDEO_TTS_MODE: cfg.ttsMode,
        VIDEO_TTS_BASE_URL: cfg.ttsBaseUrl,
        ...(cfg.ttsAppId ? { VIDEO_TTS_APP_ID: cfg.ttsAppId } : {}),
        ...(ttsKey ? { VIDEO_TTS_API_KEY: ttsKey } : {}),
      };
    },
    view,
    async verify() {
      if (!view().enabled || !view().hasKey) throw new Error('请先保存密钥并启用 AI 视频。');
      const result = await gatewayJson<{
        models?: { id: string; available: boolean }[];
      }>('evowork/video-models', { method: 'GET' }, new AbortController().signal, 25_000, false);
      if (!result.models?.some((m) => m.id === view().model && m.available)) {
        throw new Error('服务商目录未列出所选视频型号，请检查账户权限或选择其它型号。');
      }
      return '密钥和视频型号目录验证通过；本次未生成视频，实际生成仍需逐次费用确认。';
    },
    async save(input: SaveVideoSettingsInput) {
      const prev = readConfig();
      const model = videoModelId(input.model);
      const baseUrl = videoBaseUrl(input.baseUrl);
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

      if (input.apiKey && !options.vault.set('ARK_VIDEO_API_KEY', input.apiKey.trim())) {
        throw new Error('系统密钥库不可用，密钥未保存。');
      }
      if (input.clearKey) options.vault.remove('ARK_VIDEO_API_KEY');
      if (input.ttsApiKey && !options.vault.set('VIDEO_TTS_API_KEY', input.ttsApiKey.trim())) {
        throw new Error('系统密钥库不可用，配音密钥未保存。');
      }
      if (input.clearTtsKey) options.vault.remove('VIDEO_TTS_API_KEY');

      writeMeta(
        options.store.db,
        'video.settings',
        JSON.stringify({
          enabled: input.enabled === true,
          model,
          baseUrl,
          ttsEnabled: resolvedTtsEnabled,
          ttsMode,
          ttsBaseUrl: resolvedTtsUrl,
          ttsVoice: resolvedTtsVoice,
          ttsAppId: resolvedTtsAppId,
        }),
      );
      options.configure(view().enabled && view().hasKey);
      await options.restartGateway();
      return view();
    },
    list(threadId: string): VideoOperationView[] {
      return service.list(threadId).map((o) => {
        const posterPath = o.output_path ? posterPathForVideo(o.output_path) : null;
        const posterUrl =
          posterPath && existsSync(posterPath) && options.registerPoster
            ? (options.registerPoster(posterPath) ?? null)
            : null;
        return {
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
        aspectRatio: input.aspectRatio,
        resolution: input.resolution,
        scriptText: input.scriptText,
        scriptStyle: input.scriptStyle,
        targetDurationSec: input.targetDurationSec,
        shots: input.shots,
        subtitles: input.subtitles,
        voiceoverRef: input.voiceoverRef ?? null,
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
    ): Promise<VideoOperationView> {
      const cfg = readConfig();
      if (!cfg.enabled || options.denied() || !view().hasKey) {
        throw new Error('请先在「设置 → 模型 → AI 视频」中启用并配置火山方舟密钥。');
      }
      if (!input.confirmed) {
        throw new Error('未通过费用与上传确认，已取消本次调用。');
      }
      const realRoot = realpathSync(cwd);
      const callId = `studio_shot_${randomUUID()}`;
      studioActiveCalls.set(callId, { threadId: input.studioId, cwd: realRoot, confirmed: true });
      try {
        const op = await service.generate(
          {
            threadId: input.studioId,
            turnId: `studio_turn_${Date.now()}`,
            callId,
            cwd: realRoot,
            model: cfg.model,
            baseUrl: cfg.baseUrl,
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
        );
        const mapped = this.list(input.studioId).find((o) => o.id === op.id);
        if (!mapped) throw new Error('未能读取生成的视频记录。');
        return mapped;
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
          input: [{ role: 'user', content: [{ type: 'input_text', text: userPrompt }] }],
          stream: true,
        }),
        signal: AbortSignal.timeout(45_000),
        redirect: 'error',
      });
      if (!response.ok) {
        throw new Error(`对话模型优化脚本失败（HTTP ${response.status}），请检查模型配置。`);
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
    recover: () => service.recover(),
    acknowledge(operationId: string) {
      service.acknowledgeUnknown(operationId);
    },
    extendBudget(threadId: string) {
      service.allowMore(threadId, 4);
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
