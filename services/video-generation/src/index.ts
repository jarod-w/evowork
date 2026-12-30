import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  VideoApiError,
  VIDEO_MAX_BYTES,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResponse,
  type VideoPollResponse,
  type VideoSubmitRequest,
  type VideoSubmitResponse,
} from '@evowork/gateway';
import { createArtifactRepo, readMeta, writeMeta, type SqliteLike } from '@evowork/store';
import { inspectMp4 } from './mp4.js';
import {
  buildAlignedSubtitles,
  buildVoiceoverConcatArgs,
  estimateSpeechDurationMs,
  probeAudioDurationMs,
  splitVoiceoverScript,
} from './voiceover.js';
import {
  buildFfmpegComposePlan,
  buildPosterExtractArgs,
  buildSrtContent,
  defaultFfmpegRunner,
  detectFfmpeg,
  findCjkFont,
  isValidJpegHeader,
  loadBrandVi,
  posterPathForVideo,
  resolveWorkspaceMediaPath,
  type BrandViConfig,
  type FfmpegDetection,
  type FfmpegRunner,
  type OutroSpec,
  type SubtitleCue,
} from './compose.js';

export { inspectMp4, type Mp4Info } from './mp4.js';
export {
  VOICEOVER_MAX_SEGMENTS,
  buildAlignedSubtitles,
  buildVoiceoverConcatArgs,
  estimateSpeechDurationMs,
  probeAudioDurationMs,
  splitVoiceoverScript,
  type AlignedSubtitlesResult,
  type VoiceoverSegmentTiming,
} from './voiceover.js';
export {
  buildAssContent,
  buildFfmpegComposePlan,
  buildPosterExtractArgs,
  buildSrtContent,
  detectFfmpeg,
  escapeFilterPath,
  findCjkFont,
  isValidJpegHeader,
  loadBrandVi,
  normalizeSubtitles,
  posterPathForVideo,
  readBrandViRaw,
  recommendedFfmpegThreads,
  resolveTargetSize,
  resolveWorkspaceMediaPath,
  sanitizeHexColor,
  saveBrandVi,
  type BrandViConfig,
  type ComposeClipInput,
  type ComposePlan,
  type FfmpegComposeRequest,
  type FfmpegDetection,
  type FfmpegRunner,
  type OutroSpec,
  type SubtitleCue,
} from './compose.js';

export type VideoState =
  | 'awaitingApproval'
  | 'submitting'
  | 'queued'
  | 'running'
  | 'downloading'
  | 'composing'
  | 'saving'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'outcomeUnknown';

export interface VideoOperation {
  readonly id: string;
  readonly cwd: string;
  readonly thread_id: string;
  readonly turn_id: string;
  readonly call_id: string;
  readonly model: string;
  readonly provider_endpoint: string;
  readonly operation_kind: 't2v' | 'i2v' | 'compose_local';
  readonly request_hash: string;
  readonly status: VideoState;
  readonly provider_task_id: string | null;
  readonly shot_id: string | null;
  readonly resolution: string;
  readonly aspect_ratio: string;
  readonly duration_sec: number;
  readonly generate_audio: number;
  readonly output_path: string | null;
  readonly output_hash: string | null;
  readonly artifact_id: string | null;
  readonly parent_id: string | null;
  readonly file_size_bytes: number | null;
  readonly error_code: string | null;
  readonly submitted_at: number | null;
  readonly last_polled_at: number | null;
  readonly completed_at: number | null;
  readonly created_at: number;
  readonly cancelled: number;
}

export interface VideoContext {
  readonly threadId: string;
  readonly turnId: string;
  readonly callId: string;
  readonly cwd: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly isSubagent?: boolean | undefined;
  readonly isAutomation?: boolean | undefined;
}

export interface VideoClipToolInput {
  readonly prompt: string;
  readonly resolution?: '480p' | '720p' | '1080p' | undefined;
  readonly aspectRatio?: '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | undefined;
  readonly durationSec?: number | undefined;
  readonly generateAudio?: boolean | undefined;
  readonly shotId?: string | undefined;
  readonly referenceImageRefs?: readonly string[] | undefined;
}

export interface VideoComposeInput {
  readonly clipRefs: readonly string[];
  readonly aspectRatio?: '16:9' | '9:16' | '1:1' | undefined;
  readonly resolution?: '720p' | '1080p' | undefined;
  readonly title?: string | undefined;
  readonly subtitles?: readonly SubtitleCue[] | undefined;
  readonly outro?:
    | {
        readonly enabled?: boolean | undefined;
        readonly brandName?: string | undefined;
        readonly slogan?: string | undefined;
        readonly ctaText?: string | undefined;
        readonly durationSec?: number | undefined;
        readonly logoPath?: string | undefined;
        readonly qrImagePath?: string | undefined;
        readonly bgColor?: string | undefined;
        readonly accentColor?: string | undefined;
        readonly textColor?: string | undefined;
      }
    | undefined;
  readonly watermarkLogoPath?: string | undefined;
  readonly bgmPath?: string | undefined;
  readonly bgmVolume?: number | undefined;
  readonly voiceoverRef?: string | undefined;
  readonly voiceoverPath?: string | undefined;
  readonly voiceoverOffsetSec?: number | undefined;
  readonly clipAudioVolume?: number | undefined;
  readonly bgmDucking?: boolean | undefined;
}

export interface VideoVoiceoverInput {
  readonly script?: string | undefined;
  readonly segments?: readonly string[] | undefined;
  readonly voice?: string | undefined;
  readonly speed?: number | undefined;
  readonly pauseMs?: number | undefined;
  readonly offsetSec?: number | undefined;
}

export interface VideoVoiceoverResult {
  readonly voiceoverRef: string;
  readonly voiceoverPath: string;
  readonly srtPath: string;
  readonly subtitles: readonly SubtitleCue[];
  readonly totalDurationSec: number;
  readonly voice: string;
  readonly segmentCount: number;
  readonly version: number;
}

export interface VideoOperationRoute {
  readonly model: string;
  readonly baseUrl: string;
}

export interface VideoServiceOptions {
  readonly db: SqliteLike;
  readonly ask: (
    context: VideoContext,
    message: string,
    signal: AbortSignal,
    batchSize?: number,
  ) => Promise<boolean | 'batch'>;
  readonly submit: (
    request: VideoSubmitRequest,
    signal: AbortSignal,
    threadId: string,
  ) => Promise<VideoSubmitResponse>;
  readonly poll: (
    providerTaskId: string,
    signal: AbortSignal,
    route?: VideoOperationRoute,
  ) => Promise<VideoPollResponse>;
  readonly download: (
    providerTaskId: string,
    signal: AbortSignal,
    route?: VideoOperationRoute,
  ) => Promise<Buffer>;
  readonly cancelRemote?:
    | ((
        providerTaskId: string,
        signal: AbortSignal,
        route?: VideoOperationRoute,
      ) => Promise<{ cancelled: boolean }>)
    | undefined;
  readonly synthesizeTts?:
    | ((request: TtsSynthesizeRequest, signal: AbortSignal) => Promise<TtsSynthesizeResponse>)
    | undefined;
  readonly probeAudioDuration?:
    ((ffmpegBin: string, audioPath: string) => Promise<number | null>) | undefined;
  readonly valid: (context: VideoContext) => boolean;
  readonly changed?: ((threadId: string) => void) | undefined;
  readonly indexed?: ((threadId: string) => void) | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly maxPollAttempts?: number | undefined;
  readonly maxInFlight?: number | undefined;
  readonly ffmpegPath?: string | undefined;
  readonly bundledFfmpegCandidates?: readonly string[] | undefined;
  readonly bundledFontCandidates?: readonly string[] | undefined;
  readonly runFfmpeg?: FfmpegRunner | undefined;
  readonly now?: (() => number) | undefined;
}

const ACTIVE_STATES: ReadonlySet<VideoState> = new Set([
  'submitting',
  'queued',
  'running',
  'downloading',
  'composing',
  'saving',
]);
const BATCH_SIZE = 10;
interface VideoGrant {
  studio: boolean;
  cwd: string;
  model: string;
  baseUrl: string;
  durationSec: number;
  resolution: number;
  generateAudio: boolean;
  referenceHashes: Set<string>;
  remaining: number;
}

const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel);
}

function secureReadFile(root: string, target: string, maxBytes: number): Buffer {
  const realRoot = realpathSync(root);
  const abs = resolve(target);
  const stat = lstatSync(abs);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size === 0 || stat.size > maxBytes) {
    throw new VideoApiError('VIDEO_PATH_DENIED');
  }
  const realTarget = realpathSync(abs);
  if (!inside(realRoot, realTarget)) {
    throw new VideoApiError('VIDEO_PATH_DENIED');
  }
  return readFileSync(realTarget);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolvePromise, reject) => {
    if (signal.aborted) {
      reject(new VideoApiError('VIDEO_CANCELLED'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolvePromise();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new VideoApiError('VIDEO_CANCELLED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function detectImageMime(bytes: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  throw new VideoApiError('VIDEO_REFERENCE_IMAGE_INVALID');
}

export function createVideoService(options: VideoServiceOptions) {
  const db = options.db;
  const now = options.now ?? (() => Date.now());
  const pollIntervalMs = options.pollIntervalMs ?? 10_000;
  const maxPollAttempts = options.maxPollAttempts ?? 120;
  // A stored quota or a recovered operation is never consent to spend again.
  const grants = new Map<string, VideoGrant>();
  const approvals = new Map<string, Promise<void>>();
  let settingsVersion = 0;
  const maxInFlight = options.maxInFlight ?? 2;

  const running = new Map<
    string,
    { threadId: string; abort: AbortController; promise: Promise<VideoOperation> }
  >();
  const deletedThreads = new Set<string>();
  /** 本机 FFmpeg 全局串行锁：同一时间最多运行 1 个压片子进程，保护低配办公电脑不卡顿。 */
  let composeTail: Promise<unknown> = Promise.resolve();
  function enqueueCompose<T>(task: () => Promise<T>): Promise<T> {
    const next = composeTail.then(task, task);
    composeTail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** 尽力抽取视频首帧封面（poster_vN.jpg）；失败不影响主视频交付。 */
  async function extractPosterBestEffort(
    videoPath: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const ffmpeg = ffmpegStatus();
    if (!ffmpeg.available || !ffmpeg.path || !existsSync(videoPath)) return null;
    const posterPath = posterPathForVideo(videoPath);
    const partialPoster = `${posterPath}.partial.jpg`;
    try {
      const runner = options.runFfmpeg ?? defaultFfmpegRunner;
      const timeout = AbortSignal.timeout(15_000);
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
      await runner(ffmpeg.path, buildPosterExtractArgs(videoPath, partialPoster, 0.5), combined);
      if (!existsSync(partialPoster)) return null;
      const bytes = readFileSync(partialPoster);
      if (!isValidJpegHeader(bytes)) {
        rmSync(partialPoster, { force: true });
        return null;
      }
      renameSync(partialPoster, posterPath);
      return posterPath;
    } catch {
      if (existsSync(partialPoster)) rmSync(partialPoster, { force: true });
      return null;
    }
  }

  const get = (id: string): VideoOperation | undefined =>
    db.prepare('SELECT * FROM video_operation WHERE id = ?').get(id) as VideoOperation | undefined;

  const list = (threadId: string): VideoOperation[] =>
    db
      .prepare('SELECT * FROM video_operation WHERE thread_id = ? ORDER BY created_at DESC')
      .all(threadId) as VideoOperation[];

  function isThreadDeleted(threadId: string): boolean {
    return deletedThreads.has(threadId) || readMeta(db, `video.deleted.${threadId}`) === '1';
  }

  function update(id: string, patch: Partial<VideoOperation>): VideoOperation | undefined {
    const keys = Object.keys(patch) as (keyof VideoOperation)[];
    if (keys.length === 0) return get(id);
    db.prepare(
      `UPDATE video_operation SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
    ).run(...keys.map((k) => patch[k]), id);
    const updated = get(id);
    if (updated) options.changed?.(updated.thread_id);
    return updated;
  }

  function revoke(threadId: string) {
    grants.delete(threadId);
    options.changed?.(threadId);
  }

  function revokeAll() {
    settingsVersion++;
    grants.clear();
  }

  function acknowledgeUnknown(id: string): VideoOperation {
    const op = get(id);
    if (!op) throw new VideoApiError('VIDEO_OPERATION_NOT_FOUND');
    if (op.status !== 'outcomeUnknown') return op;
    writeMeta(db, `video.unknown.ack.${id}`, '1');
    options.changed?.(op.thread_id);
    return op;
  }

  function needsRiskAcknowledgement(op: VideoOperation): boolean {
    return op.status === 'outcomeUnknown' && readMeta(db, `video.unknown.ack.${op.id}`) !== '1';
  }

  function hasUnacknowledgedUnknown(threadId: string): boolean {
    return list(threadId).some(needsRiskAcknowledgement);
  }

  /** 登记本机受控参考图，仅允许同工作区真实文件成为视频生成参考输入。 */
  function registerReference(cwd: string, path: string, threadId?: string): string {
    const bytes = secureReadFile(cwd, path, 10 * 1024 * 1024);
    detectImageMime(bytes);
    const ref = `vimg_${randomUUID()}`;
    writeMeta(
      db,
      `video.ref.${ref}`,
      JSON.stringify({
        cwd: realpathSync(cwd),
        path: realpathSync(path),
        hash: sha256(bytes),
        threadId: threadId ?? null,
      }),
    );
    return ref;
  }

  function resolveReferenceImages(
    context: VideoContext,
    refs: readonly string[] | undefined,
  ): Array<{ ref: string; path: string; hash: string; dataUri: string }> {
    if (!refs || refs.length === 0) return [];
    if (refs.length > 4) throw new VideoApiError('VIDEO_REQUEST_INVALID');
    const result: Array<{ ref: string; path: string; hash: string; dataUri: string }> = [];
    for (const ref of refs) {
      let info: { cwd: string; path: string; hash: string; threadId: string | null } | undefined;
      const saved = readMeta(db, `video.ref.${ref}`) ?? readMeta(db, `image.ref.${ref}`);
      if (saved) {
        info = JSON.parse(saved) as {
          cwd: string;
          path: string;
          hash: string;
          threadId: string | null;
        };
      } else {
        const artifact = createArtifactRepo(db)
          .listForThread(context.threadId)
          .find((a) => a.id === ref && a.artifactType === 'image');
        if (artifact && artifact.contentHash) {
          info = {
            cwd: realpathSync(context.cwd),
            path: artifact.path,
            hash: artifact.contentHash,
            threadId: context.threadId,
          };
        }
      }
      if (!info) throw new VideoApiError('VIDEO_REFERENCE_NOT_FOUND');
      if (info.threadId && info.threadId !== context.threadId) {
        throw new VideoApiError('VIDEO_REFERENCE_CROSS_THREAD');
      }
      if (info.cwd !== realpathSync(context.cwd)) {
        throw new VideoApiError('VIDEO_PATH_DENIED');
      }
      const bytes = secureReadFile(context.cwd, info.path, 10 * 1024 * 1024);
      const currentHash = sha256(bytes);
      if (currentHash !== info.hash) throw new VideoApiError('VIDEO_REFERENCE_CHANGED');
      const mime = detectImageMime(bytes);
      result.push({
        ref,
        path: info.path,
        hash: currentHash,
        dataUri: `data:${mime};base64,${bytes.toString('base64')}`,
      });
    }
    return result;
  }

  function commitFileAndIndex(op: VideoOperation, bytes: Buffer): VideoOperation {
    inspectMp4(bytes);
    if (isThreadDeleted(op.thread_id) || get(op.id)?.cancelled === 1) {
      return update(op.id, { status: 'cancelled', error_code: 'VIDEO_CANCELLED' }) ?? op;
    }
    const realRoot = realpathSync(op.cwd);
    const dir = join(realRoot, 'artifacts', 'videos', op.id);
    mkdirSync(dir, { recursive: true });
    const finalPath = join(dir, 'render_v1.mp4');
    const partialPath = join(dir, 'render_v1.mp4.partial');
    if (!inside(realRoot, finalPath)) throw new VideoApiError('VIDEO_PATH_DENIED');

    writeFileSync(partialPath, bytes);
    const fd = openSync(partialPath, 'r+');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(partialPath, finalPath);

    const outputHash = sha256(bytes);
    update(op.id, {
      status: 'saving',
      output_path: finalPath,
      output_hash: outputHash,
      file_size_bytes: bytes.length,
    });
    const completed = indexDeliveredFile(get(op.id)!);
    // 云端成片落盘后顺手抽一张低开销封面图（异步尽力执行，不阻塞交付）
    void extractPosterBestEffort(finalPath).then((poster) => {
      if (poster && !isThreadDeleted(op.thread_id)) options.changed?.(op.thread_id);
    });
    return completed;
  }

  function indexDeliveredFile(op: VideoOperation): VideoOperation {
    if (!op.output_path || !op.output_hash) throw new VideoApiError('VIDEO_FILE_MISSING');
    const bytes = secureReadFile(op.cwd, op.output_path, VIDEO_MAX_BYTES);
    inspectMp4(bytes);
    if (sha256(bytes) !== op.output_hash) throw new VideoApiError('VIDEO_FILE_CHANGED');
    const repo = createArtifactRepo(db);
    const artifactId = op.artifact_id ?? op.id;
    if (!repo.latestFor(op.output_path)) {
      repo.insert({
        id: artifactId,
        threadId: op.thread_id,
        turnId: op.turn_id,
        path: op.output_path,
        artifactType: 'video',
        outputFormat: 'mp4',
        title: op.shot_id ? `AI 视频 · ${op.shot_id}` : 'AI 视频',
        operationKind: 'create',
        sizeBytes: bytes.length,
        contentHash: op.output_hash,
        version: 1,
        sourceSignal: 'SKILL_REPORT',
        fileState: 'PRESENT',
        createdAt: op.created_at,
      });
      options.indexed?.(op.thread_id);
    }
    return (
      update(op.id, {
        status: 'completed',
        artifact_id: artifactId,
        completed_at: now(),
        error_code: null,
      }) ?? op
    );
  }

  async function pollUntilDone(opId: string, signal: AbortSignal): Promise<VideoOperation> {
    let op = get(opId);
    if (!op || !op.provider_task_id) throw new VideoApiError('VIDEO_OPERATION_NOT_FOUND');

    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      op = get(opId);
      if (!op || isThreadDeleted(op.thread_id) || op.cancelled === 1 || signal.aborted) {
        return update(opId, { status: 'cancelled', error_code: 'VIDEO_CANCELLED' }) ?? op!;
      }
      if (attempt > 0) {
        await sleep(pollIntervalMs, signal);
      }
      const route: VideoOperationRoute = {
        model: op.model,
        baseUrl: op.provider_endpoint,
      };
      const polled = await options.poll(op.provider_task_id!, signal, route);
      update(opId, { last_polled_at: now() });

      if (polled.status === 'queued' || polled.status === 'running') {
        if (op.status !== polled.status) update(opId, { status: polled.status });
        continue;
      }
      if (polled.status === 'cancelled') {
        return update(opId, { status: 'cancelled', error_code: 'VIDEO_CANCELLED' })!;
      }
      if (polled.status === 'expired') {
        return update(opId, { status: 'expired', error_code: 'VIDEO_RESULT_EXPIRED' })!;
      }
      if (polled.status === 'failed') {
        return update(opId, {
          status: 'failed',
          error_code: polled.errorCode ?? 'VIDEO_UPSTREAM_FAILED',
        })!;
      }
      if (polled.status === 'succeeded') {
        if (!polled.hasDownload) {
          return update(opId, { status: 'failed', error_code: 'VIDEO_RESULT_MISSING' })!;
        }
        update(opId, { status: 'downloading' });
        try {
          const bytes = await options.download(op.provider_task_id!, signal, route);
          return commitFileAndIndex(get(opId)!, bytes);
        } catch (err) {
          const code = err instanceof VideoApiError ? err.code : 'VIDEO_DOWNLOAD_FAILED';
          const nextStatus: VideoState = code === 'VIDEO_RESULT_EXPIRED' ? 'expired' : 'failed';
          return update(opId, { status: nextStatus, error_code: code })!;
        }
      }
    }
    return update(opId, { status: 'outcomeUnknown', error_code: 'VIDEO_POLL_TIMEOUT' })!;
  }

  /** 提交并跟踪一次视频生成操作（遵循费用授权、去重、并发上限与断线不重放铁律）。 */
  async function generate(
    context: VideoContext,
    input: VideoClipToolInput,
    studioApproval?: 'once' | 'batch' | 'reuse',
  ): Promise<VideoOperation> {
    if (context.isSubagent || context.isAutomation) {
      throw new VideoApiError('VIDEO_INTERACTIVE_ROOT_ONLY');
    }
    if (!options.valid(context) || isThreadDeleted(context.threadId)) {
      throw new VideoApiError('VIDEO_CONTEXT_DENIED');
    }
    const prompt = input.prompt.trim();
    if (!prompt || prompt.length > 8000) throw new VideoApiError('VIDEO_REQUEST_INVALID');

    const resolution = input.resolution ?? '720p';
    const aspectRatio = input.aspectRatio ?? '16:9';
    const durationSec = input.durationSec ?? 5;
    const generateAudio = input.generateAudio ?? true;
    if (
      !Number.isInteger(durationSec) ||
      durationSec < 4 ||
      durationSec > 15 ||
      !['480p', '720p', '1080p'].includes(resolution) ||
      typeof generateAudio !== 'boolean'
    )
      throw new VideoApiError('VIDEO_REQUEST_INVALID');
    const refs = resolveReferenceImages(context, input.referenceImageRefs);
    const kind: 't2v' | 'i2v' = refs.length > 0 ? 'i2v' : 't2v';

    const requestHash = sha256(
      JSON.stringify({
        model: context.model,
        baseUrl: context.baseUrl,
        prompt,
        resolution,
        aspectRatio,
        durationSec,
        generateAudio,
        refHashes: refs.map((r) => r.hash),
      }),
    );

    // 同 call 去重；同 call 变更请求内容直接拒绝
    const existing = db
      .prepare('SELECT * FROM video_operation WHERE thread_id = ? AND turn_id = ? AND call_id = ?')
      .get(context.threadId, context.turnId, context.callId) as VideoOperation | undefined;
    if (existing) {
      if (existing.request_hash !== requestHash) {
        throw new VideoApiError('VIDEO_CALL_CONFLICT');
      }
      const inFlight = running.get(existing.id);
      if (inFlight) return inFlight.promise;
      return existing;
    }

    if (hasUnacknowledgedUnknown(context.threadId)) {
      throw new VideoApiError('VIDEO_UNKNOWN_PENDING');
    }

    const { threadId, model, baseUrl } = context;
    const cwd = realpathSync(context.cwd);
    const version = settingsVersion;
    const studio = studioApproval !== undefined;
    const height = Number.parseInt(resolution, 10);
    const covered = (grant: VideoGrant | undefined) =>
      grant &&
      grant.remaining > 0 &&
      grant.studio === studio &&
      grant.cwd === cwd &&
      grant.model === model &&
      grant.baseUrl === baseUrl &&
      height <= grant.resolution &&
      durationSec <= grant.durationSec &&
      (!generateAudio || grant.generateAudio) &&
      refs.every((ref) => grant.referenceHashes.has(ref.hash));
    // Studio clicks without a fresh confirmation must match an existing grant on the host.
    if (studioApproval === 'reuse' && !covered(grants.get(threadId)))
      throw new VideoApiError('VIDEO_CONFIRMATION_REQUIRED');

    const globalActive = db
      .prepare(
        `SELECT COUNT(*) AS c FROM video_operation WHERE operation_kind != 'compose_local' AND status IN ('submitting','queued','running','downloading','saving')`,
      )
      .get() as { c: number };
    if (globalActive.c >= maxInFlight) {
      throw new VideoApiError('VIDEO_CONCURRENCY_LIMIT');
    }

    const id = `vid_${randomUUID()}`;
    const createdAt = now();
    db.prepare(
      `INSERT INTO video_operation (
        id, cwd, thread_id, turn_id, call_id, model, provider_endpoint, operation_kind,
        request_hash, status, shot_id, resolution, aspect_ratio, duration_sec, generate_audio,
        created_at, cancelled
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    ).run(
      id,
      realpathSync(context.cwd),
      context.threadId,
      context.turnId,
      context.callId,
      context.model,
      context.baseUrl,
      kind,
      requestHash,
      'awaitingApproval',
      input.shotId ?? null,
      resolution,
      aspectRatio,
      durationSec,
      generateAudio ? 1 : 0,
      createdAt,
    );
    options.changed?.(context.threadId);

    const abort = new AbortController();
    // Serialize the authorization decision per task, not the provider polling.
    const previous = approvals.get(threadId);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    approvals.set(threadId, gate);
    const finishApproval = () => {
      if (approvals.get(threadId) === gate) approvals.delete(threadId);
      release();
    };
    const runPromise = (async (): Promise<VideoOperation> => {
      try {
        await previous;
        if (
          abort.signal.aborted ||
          version !== settingsVersion ||
          !options.valid(context) ||
          isThreadDeleted(threadId)
        )
          return update(id, { status: 'cancelled', error_code: 'VIDEO_CONTEXT_DENIED' })!;
        const grant = grants.get(threadId);
        const reuse = covered(grant);
        if (studioApproval === 'reuse' && !reuse)
          return update(id, { status: 'cancelled', error_code: 'VIDEO_CONFIRMATION_REQUIRED' })!;
        let decision: boolean | 'batch' = true;
        if (!reuse && !studio) {
          const approvalText = [
            grant?.remaining === 0
              ? '本任务的连续授权次数已用完。'
              : grant
                ? '本次镜头超出原授权范围。单次确认占用一次，连续授权将替换原授权。'
                : '',
            `生成视频 · ${resolution} · ${aspectRatio} · ${durationSec} 秒 · ${generateAudio ? '含原生音效' : '无声'}`,
            '模型：' + model,
            '服务地址：' + (baseUrl === 'hosted' ? '组织云端托管网关' : baseUrl),
            refs.length
              ? '将上传参考图：' + refs.map((r) => basename(r.path)).join('、')
              : '本次不上传参考图。',
            '服务商按规格及时长计费，金额未知。每次提交均计次，结果未知不会自动重发。',
            '连续授权含本次，允许发送后续提示词并复用所选参考图。提高分辨率、延长时长、从无声改为有声或新增参考图需另行确认。可随时撤销，退出应用后失效。',
            '最终提示词：' + prompt,
          ]
            .filter(Boolean)
            .join('\n');
          decision = await options.ask(context, approvalText, abort.signal, BATCH_SIZE);
        } else if (studioApproval === 'batch') decision = 'batch';
        if (
          (decision !== true && decision !== 'batch') ||
          abort.signal.aborted ||
          version !== settingsVersion ||
          !options.valid(context) ||
          isThreadDeleted(threadId)
        ) {
          return update(id, { status: 'cancelled', error_code: 'VIDEO_APPROVAL_DENIED' })!;
        }
        if (hasUnacknowledgedUnknown(threadId))
          return update(id, { status: 'cancelled', error_code: 'VIDEO_UNKNOWN_PENDING' })!;

        // 审批后再次校验上下文，防止并发挤占
        const currentActive = db
          .prepare(
            `SELECT COUNT(*) AS c FROM video_operation WHERE operation_kind != 'compose_local' AND status IN ('submitting','queued','running','downloading','saving')`,
          )
          .get() as { c: number };
        if (currentActive.c >= maxInFlight) {
          return update(id, { status: 'failed', error_code: 'VIDEO_CONCURRENCY_LIMIT' })!;
        }

        if (decision === 'batch') {
          grants.set(threadId, {
            studio,
            model,
            baseUrl,
            cwd,
            durationSec,
            generateAudio,
            resolution: height,
            referenceHashes: new Set(refs.map((r) => r.hash)),
            remaining: BATCH_SIZE - 1,
          });
        } else if (grant && grant.remaining > 0) grant.remaining--;
        else if (grant?.remaining === 0) grants.delete(threadId);
        update(id, { status: 'submitting', submitted_at: now() });
        finishApproval();
        let submitted: VideoSubmitResponse;
        try {
          submitted = await options.submit(
            {
              model: context.model,
              prompt,
              resolution,
              aspectRatio,
              durationSec,
              generateAudio,
              ...(refs.length > 0 ? { referenceImages: refs.map((r) => r.dataUri) } : {}),
            },
            abort.signal,
            context.threadId,
          );
        } catch (err) {
          const unknown = err instanceof VideoApiError ? err.outcomeUnknown : true;
          const code = err instanceof VideoApiError ? err.code : 'VIDEO_OUTCOME_UNKNOWN';
          return update(id, {
            status: unknown ? 'outcomeUnknown' : 'failed',
            error_code: code,
          })!;
        }

        update(id, {
          provider_task_id: submitted.providerTaskId,
          status:
            submitted.status === 'running' || submitted.status === 'queued'
              ? submitted.status
              : 'queued',
          last_polled_at: now(),
        });

        return await pollUntilDone(id, abort.signal);
      } catch (err) {
        const op = get(id);
        if (!op) throw err;
        if (abort.signal.aborted || op.cancelled === 1) {
          return update(id, { status: 'cancelled', error_code: 'VIDEO_CANCELLED' })!;
        }
        if (op.submitted_at === null)
          return update(id, { status: 'failed', error_code: 'VIDEO_APPROVAL_FAILED' })!;
        const code = err instanceof VideoApiError ? err.code : 'VIDEO_POLL_FAILED';
        return update(id, { status: 'outcomeUnknown', error_code: code })!;
      } finally {
        finishApproval();
        running.delete(id);
      }
    })();

    running.set(id, { threadId: context.threadId, abort, promise: runPromise });
    return runPromise;
  }

  /** 只读状态查询，不触发新计费。 */
  function status(threadId: string, operationId: string): VideoOperation {
    const op = get(operationId);
    if (!op || op.thread_id !== threadId) throw new VideoApiError('VIDEO_OPERATION_NOT_FOUND');
    return op;
  }

  /** 取消在途任务：终止本机轮询并尽力通知远端取消（不承诺退款）。 */
  async function cancel(threadId: string, operationId: string): Promise<VideoOperation> {
    const op = get(operationId);
    if (!op || op.thread_id !== threadId) throw new VideoApiError('VIDEO_OPERATION_NOT_FOUND');
    if (!ACTIVE_STATES.has(op.status) && op.status !== 'awaitingApproval') return op;

    update(operationId, { cancelled: 1, status: 'cancelled', error_code: 'VIDEO_CANCELLED' });
    const entry = running.get(operationId);
    if (entry) entry.abort.abort();

    if (op.provider_task_id && options.cancelRemote) {
      await options
        .cancelRemote(op.provider_task_id, AbortSignal.timeout(10_000), {
          model: op.model,
          baseUrl: op.provider_endpoint,
        })
        .catch(() => undefined);
    }
    return get(operationId)!;
  }

  /**
   * 启动恢复（断线/崩溃重开）：
   * - `awaitingApproval` → 取消（未出网）
   * - `submitting`（无 provider_task_id）→ 标 `outcomeUnknown`，**绝不重发付费 POST**
   * - `queued` / `running` / `downloading`（已有 provider_task_id）→ 恢复只读轮询与下载
   * - `saving` → 仅完成本机文件校验与产物入索引
   */
  async function recover(): Promise<{
    resumed: string[];
    markedUnknown: string[];
    indexed: string[];
  }> {
    const rows = db
      .prepare(
        `SELECT * FROM video_operation WHERE status IN ('awaitingApproval','submitting','queued','running','downloading','composing','saving')`,
      )
      .all() as VideoOperation[];
    const resumed: string[] = [];
    const markedUnknown: string[] = [];
    const indexed: string[] = [];

    for (const op of rows) {
      if (isThreadDeleted(op.thread_id) || op.cancelled === 1) {
        update(op.id, { status: 'cancelled', error_code: 'VIDEO_CANCELLED' });
        continue;
      }
      if (op.status === 'composing') {
        update(op.id, { status: 'failed', error_code: 'VIDEO_COMPOSE_INTERRUPTED' });
        continue;
      }
      if (op.status === 'awaitingApproval') {
        update(op.id, { status: 'cancelled', error_code: 'VIDEO_APPROVAL_INTERRUPTED' });
        continue;
      }
      if (op.status === 'saving') {
        try {
          indexDeliveredFile(op);
          indexed.push(op.id);
        } catch (err) {
          const code = err instanceof VideoApiError ? err.code : 'VIDEO_SAVE_RECOVERY_FAILED';
          update(op.id, { status: 'failed', error_code: code });
        }
        continue;
      }
      if (!op.provider_task_id) {
        update(op.id, { status: 'outcomeUnknown', error_code: 'VIDEO_SUBMIT_INTERRUPTED' });
        markedUnknown.push(op.id);
        continue;
      }
      if (!running.has(op.id)) {
        resumed.push(op.id);
        const abort = new AbortController();
        const p = pollUntilDone(op.id, abort.signal).finally(() => running.delete(op.id));
        running.set(op.id, { threadId: op.thread_id, abort, promise: p });
        await p;
      }
    }
    return { resumed, markedUnknown, indexed };
  }

  /** 删除任务时隔离迟到结果并清理孤立 .partial 暂存，保留用户已交付文件。 */
  function deleteThread(threadId: string): void {
    grants.delete(threadId);
    deletedThreads.add(threadId);
    writeMeta(db, `video.deleted.${threadId}`, '1');
    for (const op of list(threadId)) {
      const entry = running.get(op.id);
      if (entry) entry.abort.abort();
      if (ACTIVE_STATES.has(op.status) || op.status === 'awaitingApproval') {
        update(op.id, { cancelled: 1, status: 'cancelled', error_code: 'VIDEO_THREAD_DELETED' });
      }
      const partial = join(op.cwd, 'artifacts', 'videos', op.id, 'render_v1.mp4.partial');
      if (existsSync(partial)) rmSync(partial, { force: true });
    }
  }

  /** 探测本机 FFmpeg 可用性（供设置页与 composeLocal 校验）。 */
  function ffmpegStatus(): FfmpegDetection {
    return detectFfmpeg({
      explicitPath: options.ffmpegPath,
      bundledCandidates: options.bundledFfmpegCandidates,
    });
  }

  /** 登记本机受控视频片段，仅允许同工作区真实 MP4 文件参与本地合成。 */
  function registerClip(cwd: string, path: string, threadId?: string): string {
    const bytes = secureReadFile(cwd, path, VIDEO_MAX_BYTES);
    inspectMp4(bytes);
    const ref = `vclip_${randomUUID()}`;
    writeMeta(
      db,
      `video.clip.${ref}`,
      JSON.stringify({
        cwd: realpathSync(cwd),
        path: realpathSync(path),
        hash: sha256(bytes),
        threadId: threadId ?? null,
      }),
    );
    return ref;
  }

  function resolveComposeClips(
    context: VideoContext,
    clipRefs: readonly string[],
  ): Array<{ ref: string; path: string; hasAudio: boolean; durationSec: number }> {
    if (!clipRefs.length || clipRefs.length > 16) {
      throw new VideoApiError('VIDEO_COMPOSE_CLIPS_INVALID');
    }
    const threadOps = list(context.threadId);
    const threadArtifacts = createArtifactRepo(db).listForThread(context.threadId);
    const realRoot = realpathSync(context.cwd);
    const resolved: Array<{ ref: string; path: string; hasAudio: boolean; durationSec: number }> =
      [];

    for (const ref of clipRefs) {
      const saved = readMeta(db, `video.clip.${ref}`);
      if (saved) {
        const info = JSON.parse(saved) as {
          cwd: string;
          path: string;
          hash: string;
          threadId: string | null;
        };
        if (info.threadId && info.threadId !== context.threadId) {
          throw new VideoApiError('VIDEO_REFERENCE_CROSS_THREAD');
        }
        if (info.cwd !== realRoot) throw new VideoApiError('VIDEO_PATH_DENIED');
        const bytes = secureReadFile(context.cwd, info.path, VIDEO_MAX_BYTES);
        inspectMp4(bytes);
        resolved.push({ ref, path: info.path, hasAudio: true, durationSec: 5 });
        continue;
      }

      const op = threadOps.find(
        (o) => (o.id === ref || o.artifact_id === ref) && o.status === 'completed' && o.output_path,
      );
      if (op && op.output_path) {
        const bytes = secureReadFile(context.cwd, op.output_path, VIDEO_MAX_BYTES);
        inspectMp4(bytes);
        resolved.push({
          ref,
          path: op.output_path,
          hasAudio: op.generate_audio === 1,
          durationSec: op.duration_sec > 0 ? op.duration_sec : 5,
        });
        continue;
      }

      const art = threadArtifacts.find((a) => a.id === ref && a.artifactType === 'video');
      if (art) {
        const bytes = secureReadFile(context.cwd, art.path, VIDEO_MAX_BYTES);
        inspectMp4(bytes);
        resolved.push({ ref, path: art.path, hasAudio: true, durationSec: 5 });
        continue;
      }

      throw new VideoApiError('VIDEO_CLIP_NOT_FOUND');
    }
    return resolved;
  }

  /**
   * 本机轻量 FFmpeg 多镜拼接 + 精准中文字幕 + 企业品牌尾板包装（V2，零云端费用、零出网）。
   * 递增版本落盘（render_v1/v2/...），永不覆写旧版成片（VID-Q10）。
   */
  async function composeLocal(
    context: VideoContext,
    input: VideoComposeInput,
  ): Promise<VideoOperation> {
    if (!options.valid(context) || isThreadDeleted(context.threadId)) {
      throw new VideoApiError('VIDEO_CONTEXT_DENIED');
    }
    const ffmpeg = ffmpegStatus();
    if (!ffmpeg.available || !ffmpeg.path) {
      throw new VideoApiError('VIDEO_FFMPEG_UNAVAILABLE');
    }

    const clips = resolveComposeClips(context, input.clipRefs);
    const aspectRatio = input.aspectRatio ?? '16:9';
    const resolution = input.resolution ?? '1080p';
    const brandVi: BrandViConfig = loadBrandVi(context.cwd);

    let outro: OutroSpec | undefined;
    const outroEnabled =
      input.outro?.enabled ??
      Boolean(input.outro || brandVi.brandName || brandVi.slogan || brandVi.ctaText);
    if (outroEnabled) {
      const logoPath = input.outro?.logoPath
        ? resolveWorkspaceMediaPath(context.cwd, input.outro.logoPath, 10 * 1024 * 1024)
        : brandVi.logoPath;
      const qrImagePath = input.outro?.qrImagePath
        ? resolveWorkspaceMediaPath(context.cwd, input.outro.qrImagePath, 10 * 1024 * 1024)
        : brandVi.qrImagePath;
      const merged: OutroSpec = {
        ...((input.outro?.brandName ?? brandVi.brandName)
          ? { brandName: input.outro?.brandName ?? brandVi.brandName }
          : {}),
        ...((input.outro?.slogan ?? brandVi.slogan)
          ? { slogan: input.outro?.slogan ?? brandVi.slogan }
          : {}),
        ...((input.outro?.ctaText ?? brandVi.ctaText)
          ? { ctaText: input.outro?.ctaText ?? brandVi.ctaText }
          : {}),
        ...(input.outro?.durationSec !== undefined ? { durationSec: input.outro.durationSec } : {}),
        ...(logoPath ? { logoPath } : {}),
        ...(qrImagePath ? { qrImagePath } : {}),
        ...((input.outro?.bgColor ?? brandVi.bgColor)
          ? { bgColor: input.outro?.bgColor ?? brandVi.bgColor }
          : {}),
        ...((input.outro?.accentColor ?? brandVi.accentColor)
          ? { accentColor: input.outro?.accentColor ?? brandVi.accentColor }
          : {}),
        ...((input.outro?.textColor ?? brandVi.textColor)
          ? { textColor: input.outro?.textColor ?? brandVi.textColor }
          : {}),
      };
      if (merged.brandName || merged.slogan || merged.ctaText || merged.logoPath) {
        outro = merged;
      }
    }

    const watermarkLogoPath = input.watermarkLogoPath
      ? resolveWorkspaceMediaPath(context.cwd, input.watermarkLogoPath, 10 * 1024 * 1024)
      : undefined;
    const bgmPath = input.bgmPath
      ? resolveWorkspaceMediaPath(context.cwd, input.bgmPath, 25 * 1024 * 1024)
      : undefined;

    let voiceoverPath: string | undefined;
    let voiceoverOffsetSec = input.voiceoverOffsetSec;
    let resolvedSubtitles = input.subtitles;
    if (input.voiceoverRef) {
      const savedVo = readMeta(db, `video.voiceover.${input.voiceoverRef}`);
      if (!savedVo) throw new VideoApiError('VIDEO_VOICEOVER_NOT_FOUND');
      const info = JSON.parse(savedVo) as {
        cwd: string;
        path: string;
        threadId: string;
        offsetSec?: number;
        subtitles?: SubtitleCue[];
      };
      if (info.threadId !== context.threadId) {
        throw new VideoApiError('VIDEO_REFERENCE_CROSS_THREAD');
      }
      if (info.cwd !== realpathSync(context.cwd)) throw new VideoApiError('VIDEO_PATH_DENIED');
      voiceoverPath = resolveWorkspaceMediaPath(context.cwd, info.path, 25 * 1024 * 1024);
      if (voiceoverOffsetSec === undefined && typeof info.offsetSec === 'number') {
        voiceoverOffsetSec = info.offsetSec;
      }
      if ((!resolvedSubtitles || resolvedSubtitles.length === 0) && info.subtitles?.length) {
        resolvedSubtitles = info.subtitles;
      }
    } else if (input.voiceoverPath) {
      voiceoverPath = resolveWorkspaceMediaPath(context.cwd, input.voiceoverPath, 25 * 1024 * 1024);
    }

    const requestHash = sha256(
      JSON.stringify({
        kind: 'compose_local',
        clips: clips.map((c) => c.path),
        aspectRatio,
        resolution,
        subtitles: resolvedSubtitles ?? [],
        outro: outro ?? null,
        watermarkLogoPath: watermarkLogoPath ?? null,
        bgmPath: bgmPath ?? null,
        bgmVolume: input.bgmVolume ?? null,
        voiceoverPath: voiceoverPath ?? null,
        voiceoverOffsetSec: voiceoverOffsetSec ?? null,
        clipAudioVolume: input.clipAudioVolume ?? null,
        bgmDucking: input.bgmDucking ?? true,
      }),
    );

    const existing = db
      .prepare('SELECT * FROM video_operation WHERE thread_id = ? AND turn_id = ? AND call_id = ?')
      .get(context.threadId, context.turnId, context.callId) as VideoOperation | undefined;
    if (existing) {
      if (existing.request_hash !== requestHash) throw new VideoApiError('VIDEO_CALL_CONFLICT');
      return existing;
    }

    const prevCompositions = list(context.threadId).filter(
      (o) => o.operation_kind === 'compose_local' && o.status === 'completed',
    );
    const nextVersion = prevCompositions.length + 1;
    const parentId = prevCompositions[0]?.id ?? null;

    const id = `vidc_${randomUUID()}`;
    const createdAt = now();
    const realRoot = realpathSync(context.cwd);
    const composeDir = join(realRoot, 'artifacts', 'videos', 'compositions', context.threadId);
    const workDir = join(composeDir, `.work-${id}`);
    mkdirSync(workDir, { recursive: true });

    const finalPath = join(composeDir, `render_v${nextVersion}.mp4`);
    const partialPath = join(composeDir, `render_v${nextVersion}.partial.mp4`);
    if (!inside(realRoot, finalPath)) throw new VideoApiError('VIDEO_PATH_DENIED');

    db.prepare(
      `INSERT INTO video_operation (
        id, cwd, thread_id, turn_id, call_id, model, provider_endpoint, operation_kind,
        request_hash, status, shot_id, resolution, aspect_ratio, duration_sec, generate_audio,
        parent_id, created_at, cancelled
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'compose_local', ?, 'composing', ?, ?, ?, ?, 1, ?, ?, 0)`,
    ).run(
      id,
      realRoot,
      context.threadId,
      context.turnId,
      context.callId,
      'local-ffmpeg',
      'local://ffmpeg',
      requestHash,
      `v${nextVersion}`,
      resolution,
      aspectRatio,
      (outro?.durationSec ?? 0) + clips.length * 5,
      parentId,
      createdAt,
    );
    options.changed?.(context.threadId);

    const abort = new AbortController();
    try {
      const fontPath = brandVi.fontPath ?? findCjkFont(options.bundledFontCandidates);
      const plan = buildFfmpegComposePlan({
        clips: clips.map((c) => ({
          path: c.path,
          hasAudio: c.hasAudio,
          durationSec: c.durationSec,
        })),
        aspectRatio,
        resolution,
        outputPath: partialPath,
        workDir,
        ...(resolvedSubtitles ? { subtitles: resolvedSubtitles } : {}),
        ...(outro ? { outro } : {}),
        ...(watermarkLogoPath ? { watermarkLogoPath } : {}),
        ...(bgmPath ? { bgmPath } : {}),
        ...(input.bgmVolume !== undefined ? { bgmVolume: input.bgmVolume } : {}),
        ...(voiceoverPath ? { voiceoverPath } : {}),
        ...(voiceoverOffsetSec !== undefined ? { voiceoverOffsetSec } : {}),
        ...(input.clipAudioVolume !== undefined ? { clipAudioVolume: input.clipAudioVolume } : {}),
        ...(input.bgmDucking !== undefined ? { bgmDucking: input.bgmDucking } : {}),
        ...(fontPath ? { fontPath } : {}),
      });

      const runner = options.runFfmpeg ?? defaultFfmpegRunner;
      await enqueueCompose(async () => {
        if (isThreadDeleted(context.threadId) || get(id)?.cancelled === 1 || abort.signal.aborted) {
          return;
        }
        await runner(
          ffmpeg.path!,
          plan.args,
          AbortSignal.any([abort.signal, AbortSignal.timeout(300_000)]),
        );
      });

      if (isThreadDeleted(context.threadId) || get(id)?.cancelled === 1) {
        if (existsSync(partialPath)) rmSync(partialPath, { force: true });
        return update(id, { status: 'cancelled', error_code: 'VIDEO_CANCELLED' })!;
      }

      const bytes = secureReadFile(context.cwd, partialPath, VIDEO_MAX_BYTES);
      inspectMp4(bytes);
      const fd = openSync(partialPath, 'r+');
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(partialPath, finalPath);
      await extractPosterBestEffort(finalPath, abort.signal);

      if (plan.srtPath && existsSync(plan.srtPath)) {
        renameSync(plan.srtPath, join(composeDir, `subtitles_v${nextVersion}.srt`));
      }
      writeFileSync(
        join(composeDir, `storyboard_v${nextVersion}.json`),
        JSON.stringify(
          {
            version: nextVersion,
            aspectRatio,
            resolution,
            width: plan.width,
            height: plan.height,
            clipRefs: input.clipRefs,
            subtitles: resolvedSubtitles ?? [],
            voiceoverRef: input.voiceoverRef ?? null,
            bgmDucking: input.bgmDucking ?? true,
            outro: outro ?? null,
            createdAt,
          },
          null,
          2,
        ),
        'utf8',
      );

      const outputHash = sha256(bytes);
      const artifactId = id;
      createArtifactRepo(db).insert({
        id: artifactId,
        threadId: context.threadId,
        turnId: context.turnId,
        path: finalPath,
        artifactType: 'video',
        outputFormat: 'mp4',
        title: input.title?.trim() || `广告成片 v${nextVersion} (${aspectRatio})`,
        operationKind: nextVersion > 1 ? 'edit' : 'create',
        sizeBytes: bytes.length,
        contentHash: outputHash,
        version: nextVersion,
        sourceSignal: 'SKILL_REPORT',
        fileState: 'PRESENT',
        createdAt,
      });
      options.indexed?.(context.threadId);

      return update(id, {
        status: 'completed',
        output_path: finalPath,
        output_hash: outputHash,
        artifact_id: artifactId,
        file_size_bytes: bytes.length,
        completed_at: now(),
        error_code: null,
      })!;
    } catch (err) {
      if (existsSync(partialPath)) rmSync(partialPath, { force: true });
      const code = err instanceof VideoApiError ? err.code : 'VIDEO_COMPOSE_FAILED';
      return update(id, { status: 'failed', error_code: code })!;
    } finally {
      if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
    }
  }

  /**
   * V2.5 受控中文商业旁白配音（TTS）+ 句级毫秒精准字幕对齐（VID-Q8）。
   * 仅上传本次待播报旁白文案，调用前逐次确认；改旁白时仅重跑配音 + ¥0 本地重渲，不动昂贵视频镜头。
   */
  async function synthesizeVoiceover(
    context: VideoContext,
    input: VideoVoiceoverInput,
  ): Promise<VideoVoiceoverResult> {
    if (!options.valid(context) || isThreadDeleted(context.threadId)) {
      throw new VideoApiError('VIDEO_CONTEXT_DENIED');
    }
    if (!options.synthesizeTts) {
      throw new VideoApiError('TTS_DISABLED');
    }
    const rawSegments =
      input.segments && input.segments.length > 0
        ? input.segments.map((s) => s.trim()).filter(Boolean)
        : input.script
          ? splitVoiceoverScript(input.script)
          : [];
    if (rawSegments.length === 0 || rawSegments.length > 40) {
      throw new VideoApiError('VIDEO_VOICEOVER_SCRIPT_INVALID');
    }
    const totalChars = rawSegments.reduce((sum, s) => sum + s.length, 0);
    if (totalChars > 3000) {
      throw new VideoApiError('VIDEO_VOICEOVER_SCRIPT_INVALID');
    }

    const abort = new AbortController();
    const voiceLabel = input.voice?.trim() || '默认商业配音音色';
    const approvalText =
      `确认调用云端商业旁白配音 TTS（音色 ${voiceLabel} · 共 ${rawSegments.length} 句 / ${totalChars} 字）？` +
      ` 服务商将按字数计费；仅本次旁白文案出网，不上传本地文档或视频片段。`;
    const approved = await options.ask(context, approvalText, abort.signal);
    if (approved !== true || abort.signal.aborted || isThreadDeleted(context.threadId)) {
      throw new VideoApiError('VIDEO_APPROVAL_DENIED');
    }

    const realRoot = realpathSync(context.cwd);
    const voDir = join(realRoot, 'artifacts', 'videos', 'voiceovers', context.threadId);
    mkdirSync(voDir, { recursive: true });
    const countKey = `video.voiceover.version.${context.threadId}`;
    const nextVersion = Number(readMeta(db, countKey) ?? '0') + 1;
    const workDir = join(voDir, `.work-v${nextVersion}-${randomUUID()}`);
    mkdirSync(workDir, { recursive: true });

    const ffmpeg = ffmpegStatus();
    const runner = options.runFfmpeg ?? defaultFfmpegRunner;
    const probe = options.probeAudioDuration ?? probeAudioDurationMs;
    const pauseMs = Math.max(0, Math.min(2000, Math.round(input.pauseMs ?? 220)));
    const offsetSec = Math.max(0, Math.min(30, input.offsetSec ?? 0.25));

    try {
      const segFiles: string[] = [];
      const timings: { text: string; durationMs: number }[] = [];
      let resolvedVoice = voiceLabel;

      for (let i = 0; i < rawSegments.length; i += 1) {
        if (isThreadDeleted(context.threadId) || abort.signal.aborted) {
          throw new VideoApiError('VIDEO_CANCELLED');
        }
        const text = rawSegments[i]!;
        const synth = await options.synthesizeTts(
          {
            text,
            ...(input.voice ? { voice: input.voice } : {}),
            ...(input.speed !== undefined ? { speed: input.speed } : {}),
          },
          AbortSignal.any([abort.signal, AbortSignal.timeout(45_000)]),
        );
        resolvedVoice = synth.voice || resolvedVoice;
        const audioBytes = Buffer.from(synth.audioBase64, 'base64');
        if (audioBytes.length === 0) throw new VideoApiError('TTS_AUDIO_INVALID');
        const ext = synth.format === 'wav' ? 'wav' : 'mp3';
        const segPath = join(workDir, `seg_${String(i).padStart(3, '0')}.${ext}`);
        writeFileSync(segPath, audioBytes);
        segFiles.push(segPath);

        let durationMs = synth.durationMs;
        if (!durationMs && ffmpeg.available && ffmpeg.path) {
          durationMs = await probe(ffmpeg.path, segPath);
        }
        if (!durationMs) {
          durationMs = estimateSpeechDurationMs(text, input.speed);
        }
        timings.push({ text, durationMs });
      }

      const aligned = buildAlignedSubtitles(timings, { offsetSec, pauseMs });
      let finalVoiceoverPath: string;
      if (ffmpeg.available && ffmpeg.path) {
        finalVoiceoverPath = join(voDir, `voiceover_v${nextVersion}.m4a`);
        const partialVo = `${finalVoiceoverPath}.partial.m4a`;
        const concatArgs = buildVoiceoverConcatArgs(segFiles, partialVo, pauseMs);
        await enqueueCompose(() =>
          runner(
            ffmpeg.path!,
            concatArgs,
            AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)]),
          ),
        );
        renameSync(partialVo, finalVoiceoverPath);
      } else if (segFiles.length === 1) {
        finalVoiceoverPath = join(voDir, `voiceover_v${nextVersion}.mp3`);
        renameSync(segFiles[0]!, finalVoiceoverPath);
      } else {
        throw new VideoApiError('VIDEO_FFMPEG_UNAVAILABLE');
      }

      const srtPath = join(voDir, `subtitles_v${nextVersion}.srt`);
      writeFileSync(srtPath, buildSrtContent(aligned.cues), 'utf8');
      writeFileSync(
        join(voDir, `voiceover_v${nextVersion}.json`),
        JSON.stringify(
          {
            version: nextVersion,
            voice: resolvedVoice,
            offsetSec,
            pauseMs,
            totalDurationSec: aligned.totalDurationSec,
            subtitles: aligned.cues,
            createdAt: now(),
          },
          null,
          2,
        ),
        'utf8',
      );
      writeMeta(db, countKey, String(nextVersion));

      const voiceoverRef = `vvo_${randomUUID()}`;
      writeMeta(
        db,
        `video.voiceover.${voiceoverRef}`,
        JSON.stringify({
          cwd: realRoot,
          path: finalVoiceoverPath,
          threadId: context.threadId,
          offsetSec,
          subtitles: aligned.cues,
        }),
      );

      return {
        voiceoverRef,
        voiceoverPath: finalVoiceoverPath,
        srtPath,
        subtitles: aligned.cues,
        totalDurationSec: aligned.totalDurationSec,
        voice: resolvedVoice,
        segmentCount: rawSegments.length,
        version: nextVersion,
      };
    } finally {
      if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
    }
  }

  function busy(modelId?: string): boolean {
    if (running.size === 0) return false;
    if (!modelId) return true;
    for (const opId of running.keys()) {
      const op = get(opId);
      if (op && op.model === modelId) return true;
    }
    return false;
  }

  return {
    generate,
    composeLocal,
    synthesizeVoiceover,
    ffmpegStatus,
    busy,
    get,
    list,
    status,
    cancel,
    recover,
    registerReference,
    registerClip,
    remaining: (threadId: string) => grants.get(threadId)?.remaining,
    revoke,
    revokeAll,
    needsRiskAcknowledgement,
    acknowledgeUnknown,
    deleteThread,
  };
}
