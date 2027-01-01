/**
 * HTTP 层。用 Node 内置 `http`，不引框架。
 *
 * 理由不是"轻量"这种口号，而是 Q14 的**企业私有部署包**：那份包要能在客户的机器上
 * 用最少的依赖跑起来，且每个依赖都要过一遍客户的合规（K5 的 `THIRD_PARTY_NOTICES`）。
 * 一个 40 行的路由换掉一棵依赖树，在这个场景下是划算的。
 *
 * 三个端点：
 *   · `POST /v1/responses`        —— 内核唯一会调的（`{base_url}/responses`）
 *   · `GET  /v1/evowork/models`   —— 桌面 App 读能力声明（D2「降级必须显式」的落点）
 *   · `GET  /healthz` / `/readyz` —— 部署探活
 */
import { meteredBody, billingCallKey } from './budget-ref.js';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import {
  acceptsEventStream,
  formatResponsesFailedSse,
  mapResponsesHttpError,
  parseResponsesErrorBody,
  type ResponsesErrorDetail,
} from '@evowork/account';
import { errorFields, type Logger } from '@evowork/logging';
import {
  encodeSensitiveSummaryHeader,
  parseSensitiveSummaryHeader,
  SENSITIVE_SUMMARY_HEADER,
  type SensitiveHitSummary,
  type SensitiveStage,
  type StreamRestorer,
} from '@evowork/sensitive';

import { randomUUID } from 'node:crypto';
import { auditSegments } from './audit-stream.js';
import { AuditError, type ConversationAudit } from './conversation-audit.js';
import type { CapabilityLookup } from './capabilities.js';
import {
  handleImageHttp,
  IMAGE_MAX_REQUEST_BYTES,
  normalizeArkImageModelAlias,
  type HostedImageModelSpec,
  type ImageProviderConfig,
} from './images.js';
import {
  handleVideoHttp,
  normalizeArkVideoModelAlias,
  type HostedVideoModelSpec,
  type VideoProviderConfig,
} from './videos.js';
import { handleTtsHttp, type TtsProviderConfig } from './tts.js';
import {
  mergeCatalog,
  MODELS_ENDPOINT_PATH,
  parseRemoteCatalog,
  toCatalogEntry,
  type ModelCatalogResponse,
} from './catalog.js';
import {
  forwardHosted,
  hostedImageModelsUrl,
  hostedImageOperationsUrl,
  hostedModelsUrl,
  hostedVideoModelsUrl,
  hostedVideoOperationsUrl,
} from './forward.js';
import type { ResolvedModel } from './layers.js';
import { ModelNotConfiguredError, runPipeline, type PipelineDeps } from './pipeline.js';
import {
  DEFAULT_FIRST_CHUNK_MS,
  DEFAULT_UPSTREAM_IDLE_MS,
  raceIdle,
  stalledMessage,
  STALLED,
} from './idle.js';
import { EVENT, keepAliveEvent, toSseData, type ResponsesRequest } from './protocol.js';
import { restoreResponsesEvents } from './sensitive-stage.js';
import { ERROR_BODY_MAX_BYTES } from './upstream-body.js';

export interface ServerOptions extends PipelineDeps {
  readonly budgetRef?: (thread?: string) => string;
  readonly billingApp?: (thread?: string) => string | undefined;
  readonly requireHostedRoute?: boolean;
  readonly audit?: ConversationAudit | undefined;
  /**
   * 敏感信息保护执行阶段（26 §3.3 / §3.5）。
   * 云端/企业终端网关注入实现；本机网关本期留空（方案 A 预留接口）。
   */
  readonly sensitive?: SensitiveStage | undefined;
  /** 在未启用 `audit` 时从 Authorization 头解析租户与主体供 `sensitive` 使用。 */
  readonly resolveSensitiveActor?:
    | ((
        authorization: string | undefined,
      ) => { readonly tenant: string; readonly sub: string } | undefined)
    | undefined;
  /** 本机网关转发模式收到云端汇总头时的回调（SD-Q11=A：仅类型与计数，经 IPC 交给桌面过程块）。 */
  readonly onSensitiveSummary?:
    | ((info: {
        readonly threadId?: string | undefined;
        readonly summary: SensitiveHitSummary;
      }) => void)
    | undefined;
  readonly imageProvider?: ImageProviderConfig | undefined;
  readonly hostedImageModels?: readonly HostedImageModelSpec[] | undefined;
  readonly imageDenied?: boolean | undefined;
  readonly imageDisabledModelIds?: readonly string[] | undefined;
  readonly videoProvider?: VideoProviderConfig | undefined;
  readonly hostedVideoModels?: readonly HostedVideoModelSpec[] | undefined;
  readonly videoDenied?: boolean | undefined;
  readonly videoDisabledModelIds?: readonly string[] | undefined;
  readonly ttsProvider?: TtsProviderConfig | undefined;
  /**
   * **收窄成合并层的结果**（`layers.ts`）：目录端点必须透出 `credentialSource`
   * 与 `denied`，而基类型里没有它们。`PipelineDeps` 那一侧仍是基类型 ——
   * 管道不需要知道模型来自哪一层，它只发请求。
   */
  readonly models: CapabilityLookup<ResolvedModel>;
  readonly logger?: Logger;
  /** 请求体上限。默认 64MB —— 覆盖多轮图文/PPT 任务，同时保留硬上限防 OOM */
  readonly maxBodyBytes?: number;
  /**
   * 鉴权：校验 `Authorization` 头。
   *
   * 云端托管形态下由 identity 服务签发；私有部署形态下客户自己实现（Q14：客户自持密钥）。
   * 默认**拒绝所有请求** —— 一个默认放行的网关一旦被误部署到公网，代价是别人用我们的额度。
   */
  readonly authenticate?: (authorization: string | undefined) => Promise<boolean> | boolean;
  /**
   * hosted 模型的转发（D11）。本机网关常驻时，内核仍打 loopback；
   * 标了 `credentialSource = hosted` 的请求转到云端，**不走本机厂商 key**。
   */
  readonly hostedForward?:
    | {
        readonly upstreamBaseUrl: string;
        readonly accessJwt: string;
        readonly fetchImpl?: typeof fetch;
      }
    | undefined;
  /**
   * 两帧之间最多允许安静多久，超过就补一帧心跳（`EVENT.inProgress`）。默认 15 秒。
   *
   * 上限由内核定死：它 300 秒收不到任何一帧就判
   * `stream disconnected before completion: idle timeout waiting for SSE`
   * 并让整个回合失败。15 秒留了 20 倍余量，代价是一个几十字节的帧。
   * `0` 关掉心跳（只有测试会这么用）。
   */
  readonly heartbeatMs?: number;
}

/** 默认单次 Responses 请求体上限（64MB），与云端 identity 保持一致。 */
export const DEFAULT_MAX_BODY_BYTES = 64 * 1024 * 1024;
/** Responses 请求超限时额外允许 O(1) 内存排空的字节窗口，避免对端写大包时触发 TCP RST / EPIPE。 */
const RESPONSES_DRAIN_OVERHEAD_BYTES = 64 * 1024 * 1024;
/** 转发层读取云端 4xx/5xx 错误体的上限时间（15 秒）。 */
const FORWARD_ERROR_BODY_TIMEOUT_MS = 15_000;

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  // 关掉代理层缓冲：否则流式会被攒成一整块，用户看到的是"卡很久然后一次全出来"
  'x-accel-buffering': 'no',
} as const;

/** 默认心跳间隔。见 `ServerOptions.heartbeatMs` 里为什么是这个数量级。 */
const DEFAULT_HEARTBEAT_MS = 15_000;

interface SseStream {
  /** 写一帧（或一段原样转发的字节）。顺便把心跳计时器归零 */
  write(chunk: string | Buffer): void;
  /** 记下 response id，让后面的心跳帧带上它 */
  useResponseId(id: string): void;
  /** 停表。回合结束、连接断开、出错都要调 —— 漏掉就是一个永远在跳的定时器 */
  stop(): void;
}

/**
 * 一条 SSE 响应的写出口，**自带心跳**。
 *
 * 心跳的判据是「距上一次往这个连接写东西过去了多久」，而不是「上游多久没来消息」。
 * 这两者在网关里经常不一致，而**不一致的那段时间正是回合会失败的时间**：
 * 上游一个字一个字地吐工具调用参数时，网关每一片都在收，却要等参数攒完整
 * 才发得出 `output_item.done`（`translate/from-chat.ts` 的硬顺序约束）——
 * 对内核来说这段时间和"网关死了"没有区别。
 *
 * `openHead` 给了就表示"响应头还没写"：第一帧或第一次心跳来的时候才写。
 * 这样 `ModelNotConfiguredError` 那条路仍然能回 400 而不是 200 + 空流。
 */
function startSseStream(
  res: ServerResponse,
  heartbeatMs: number,
  openHead?: () => void,
): SseStream {
  let responseId: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let opened = openHead === undefined;

  const open = (): void => {
    if (opened) return;
    opened = true;
    openHead?.();
  };
  const stop = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const arm = (): void => {
    stop();
    if (heartbeatMs <= 0) return;
    timer = setTimeout(beat, heartbeatMs);
    // 心跳不该成为"进程退不掉"的理由
    timer.unref?.();
  };
  const dead = (): boolean => res.writableEnded || res.destroyed;
  const beat = (): void => {
    if (dead()) {
      stop();
      return;
    }
    open();
    res.write(toSseData(keepAliveEvent(responseId)));
    arm();
  };

  /*
   * 连接没了就停表。
   *
   * 用户中断一个回合时，上游那边可能还要一会儿才收到取消 —— 这中间这个定时器
   * 会一直往一个已经销毁的 socket 上写。`res.write()` 在那种情况下会往 `res`
   * 上扔 'error'，而没人听的 'error' 事件在 Node 里是直接把进程带走的。
   */
  res.on('close', stop);
  arm();
  return {
    write(chunk) {
      if (dead()) return;
      open();
      res.write(chunk);
      arm();
    },
    useResponseId(id) {
      responseId = id;
    },
    stop,
  };
}

export function createGatewayServer(options: ServerOptions): Server {
  const logger = options.logger;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const authenticate = options.authenticate ?? (() => false);
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;

  return createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => {
      if (err instanceof AuditError && !res.headersSent) {
        res.writeHead(err.status, JSON_HEADERS);
        res.end(JSON.stringify({ error: { code: err.code } }));
        return;
      }
      logger?.error('gateway.http.unhandled', errorFields(err));
      if (!res.headersSent) {
        res.writeHead(500, JSON_HEADERS);
        res.end(JSON.stringify({ error: { message: '网关内部错误' } }));
      } else {
        res.end();
      }
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const requestId = `req_${randomUUID()}`;

    if (req.method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/readyz')) {
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === 'GET' && url.pathname === MODELS_ENDPOINT_PATH) {
      if (!(await authenticate(req.headers.authorization))) {
        unauthorized(res);
        return;
      }
      /*
       * 能力声明：桌面 App 据此渲染下拉、徽标与拒绝说明（03 §4.5 / §8）。
       *
       * **这里列出的就是"现在真的能选"的模型** —— `main.ts` 的 `availableModels()`
       * 已经把没配密钥的厂商筛掉了。这一点是模型下拉不走内核 `model/list` 的决定性理由
       * （F24，见 `catalog.ts` 的头注释）：内核不知道哪家有密钥。
       *
       * `mode=private` 时本机 registry 可能是空的，真正的目录在客户机房那台网上。
       * 有转发配置就拉一份合进来；上游挂了不把本机目录拖死。
       *
       * 形状由 `catalog.ts` 的具名类型定义，消费侧 import 同一个类型。
       */
      const body: ModelCatalogResponse = { data: await catalogEntries() };
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify(body));
      return;
    }

    if (
      (req.method === 'GET' && url.pathname === '/v1/evowork/image-models') ||
      (req.method === 'POST' && url.pathname === '/v1/evowork/image-operations')
    ) {
      if (!(await authenticate(req.headers.authorization))) {
        unauthorized(res);
        return;
      }
      await routeImageHttp(req, res, url);
      return;
    }

    if (
      url.pathname === '/v1/evowork/video-models' ||
      url.pathname === '/v1/evowork/video-assets' ||
      url.pathname.startsWith('/v1/evowork/video-assets/') ||
      url.pathname === '/v1/evowork/video-operations' ||
      url.pathname.startsWith('/v1/evowork/video-operations/')
    ) {
      const isPublicAssetFetch =
        req.method === 'GET' && url.pathname.startsWith('/v1/evowork/video-assets/');
      if (!isPublicAssetFetch && !(await authenticate(req.headers.authorization))) {
        unauthorized(res);
        return;
      }
      await routeVideoHttp(req, res, url);
      return;
    }

    if (
      url.pathname === '/v1/evowork/tts-voices' ||
      url.pathname === '/v1/evowork/tts-synthesize'
    ) {
      if (!(await authenticate(req.headers.authorization))) {
        unauthorized(res);
        return;
      }
      await handleTtsHttp(req, res, url.pathname, options.ttsProvider);
      return;
    }

    if (options.audit && req.method === 'POST' && url.pathname === '/enterprise/v1/audit/events') {
      if (!(await authenticate(req.headers.authorization))) return unauthorized(res);
      const id = options.audit.identity(req.headers.authorization);
      if (!id) throw new AuditError(403, 'audit_not_enabled');
      let raw: string;
      try {
        raw = await readBody(req, 768 * 1024);
      } catch {
        throw new AuditError(413, 'audit_event_too_large');
      }
      let input: unknown;
      try {
        input = JSON.parse(raw);
      } catch {
        throw new AuditError(400, 'audit_invalid_event');
      }
      const result = await options.audit.desktop(id, input);
      res.writeHead(202, JSON_HEADERS);
      res.end(JSON.stringify(result));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/v1/responses') {
      if (!(await authenticate(req.headers.authorization))) {
        respondResponsesError(req, res, requestId, 401, 'unauthorized', '鉴权失败');
        return;
      }
      await handleResponses(req, res, requestId);
      return;
    }

    res.writeHead(404, JSON_HEADERS);
    res.end(JSON.stringify({ error: { message: `未知端点：${url.pathname}` } }));
  }

  function unauthorized(res: ServerResponse): void {
    res.writeHead(401, JSON_HEADERS);
    res.end(JSON.stringify({ error: { message: '鉴权失败', code: 'unauthorized' } }));
  }

  function forwardReady(): boolean {
    const fwd = options.hostedForward;
    return Boolean(fwd && fwd.accessJwt !== '' && fwd.upstreamBaseUrl !== '');
  }

  function mediaJsonError(
    res: ServerResponse,
    status: number,
    code: string,
    outcomeUnknown = false,
  ): void {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: { code, outcomeUnknown } }));
  }

  function hasAnyLocalImage(): boolean {
    const cfg = options.imageProvider;
    if (!cfg) return false;
    return Boolean(cfg.apiKey) || Boolean(cfg.profiles?.some((p) => p.apiKey.length > 0));
  }

  function hasLocalImageFor(modelId?: string): boolean {
    const cfg = options.imageProvider;
    if (!cfg || !modelId?.trim()) return false;
    const raw = modelId.trim();
    const alias = normalizeArkImageModelAlias(raw);
    if (cfg.profiles?.length) {
      const matched = cfg.profiles.find(
        (p) =>
          p.id === raw ||
          p.id === alias ||
          p.upstreamModel === raw ||
          (p.provider === 'ark-seedream' && p.upstreamModel === alias),
      );
      if (matched) return matched.apiKey.length > 0;
    }
    return Boolean(cfg.apiKey);
  }

  function findHostedImage(modelId?: string): HostedImageModelSpec | undefined {
    const list = options.hostedImageModels;
    if (!list?.length || !modelId?.trim()) return undefined;
    const raw = modelId.trim();
    const alias = normalizeArkImageModelAlias(raw);
    return (
      list.find((m) => m.id === raw || m.id === alias) ??
      list.find((m) => m.upstreamModel === raw || m.upstreamModel === alias)
    );
  }

  function hasAnyLocalVideo(): boolean {
    const cfg = options.videoProvider;
    if (!cfg) return false;
    return Boolean(cfg.apiKey) || Boolean(cfg.profiles?.some((p) => p.apiKey.length > 0));
  }

  function hasLocalVideoFor(modelId?: string): boolean {
    const cfg = options.videoProvider;
    if (!cfg || !modelId?.trim()) return false;
    const raw = modelId.trim();
    const alias = normalizeArkVideoModelAlias(raw);
    if (cfg.profiles?.length) {
      const matched = cfg.profiles.find(
        (p) =>
          p.id === raw || p.id === alias || p.upstreamModel === raw || p.upstreamModel === alias,
      );
      if (matched) return matched.apiKey.length > 0;
    }
    return Boolean(cfg.apiKey);
  }

  function findHostedVideo(modelId?: string): HostedVideoModelSpec | undefined {
    const list = options.hostedVideoModels;
    if (!list?.length || !modelId?.trim()) return undefined;
    const raw = modelId.trim();
    const alias = normalizeArkVideoModelAlias(raw);
    return (
      list.find((m) => m.id === raw || m.id === alias) ??
      list.find((m) => m.upstreamModel === raw || m.upstreamModel === alias)
    );
  }

  function ref(req: IncomingMessage) {
    const thread = req.headers['thread-id'];
    return options.budgetRef?.(
      typeof thread === 'string' && thread.length > 0 ? thread : undefined,
    );
  }
  async function forwardHostedMedia(
    req: IncomingMessage,
    res: ServerResponse,
    targetUrl: string,
    method: 'GET' | 'POST' | 'DELETE',
    prefix: 'IMAGE' | 'VIDEO',
    rawBody?: string,
    outcomeUnknownOnNetwork = false,
  ): Promise<void> {
    const fwd = options.hostedForward;
    if (!fwd || !forwardReady()) {
      mediaJsonError(res, 403, `${prefix}_NOT_CONFIGURED`, false);
      return;
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    req.once('aborted', onAbort);
    res.once('close', onClose);
    try {
      const fetchImpl = fwd.fetchImpl ?? fetch;
      const upstream = await fetchImpl(targetUrl, {
        method,
        redirect: 'error',
        headers: {
          authorization: `Bearer ${fwd.accessJwt}`,
          ...(options.budgetRef && method === 'POST'
            ? {
                'x-evowork-budget-ref': ref(req)!,
                'idempotency-key': billingCallKey(req.headers, ref(req)!, rawBody ?? ''),
              }
            : {}),
          ...(rawBody !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(rawBody !== undefined ? { body: rawBody } : {}),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(310_000)]),
      });
      if (controller.signal.aborted || res.destroyed) {
        await upstream.body?.cancel().catch(() => undefined);
        return;
      }
      const contentType = upstream.headers.get('content-type') ?? 'application/json';
      const contentLength = upstream.headers.get('content-length');
      res.writeHead(upstream.status, {
        'content-type': contentType,
        'cache-control': 'no-store',
        ...(contentLength ? { 'content-length': contentLength } : {}),
      });
      if (upstream.body) {
        const reader = upstream.body.getReader();
        try {
          for (;;) {
            if (controller.signal.aborted || res.destroyed) break;
            const next = await reader.read();
            if (next.done) break;
            if (next.value) res.write(Buffer.from(next.value));
          }
        } finally {
          void reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      }
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (controller.signal.aborted || res.destroyed) return;
      logger?.error('gateway.forward.failed', errorFields(err));
      if (!res.headersSent) {
        mediaJsonError(
          res,
          502,
          outcomeUnknownOnNetwork ? `${prefix}_OUTCOME_UNKNOWN` : `${prefix}_GATEWAY_FAILED`,
          outcomeUnknownOnNetwork,
        );
      } else {
        res.end();
      }
    } finally {
      req.removeListener('aborted', onAbort);
      res.removeListener('close', onClose);
    }
  }

  async function routeImageHttp(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): Promise<void> {
    const hostedList = options.hostedImageModels ?? [];
    const denied = Boolean(options.imageDenied || options.imageProvider?.denied);
    const disabledIds = options.imageDisabledModelIds ?? options.imageProvider?.disabledModelIds;

    if (hostedList.length === 0) {
      await handleImageHttp(req, res, options.imageProvider);
      return;
    }

    if (denied) {
      mediaJsonError(res, 403, 'IMAGE_POLICY_DENIED', false);
      return;
    }

    if (req.method === 'GET') {
      const modelId = url.searchParams.get('modelId')?.trim() || undefined;
      if (modelId) {
        const hosted = findHostedImage(modelId);
        if (hosted && !hasLocalImageFor(modelId)) {
          if (disabledIds?.includes(hosted.id) || disabledIds?.includes(hosted.upstreamModel)) {
            mediaJsonError(res, 403, 'IMAGE_POLICY_DENIED', false);
            return;
          }
          const target = new URL(
            hostedImageModelsUrl(options.hostedForward?.upstreamBaseUrl ?? 'http://invalid'),
          );
          target.searchParams.set('modelId', hosted.id);
          await forwardHostedMedia(req, res, target.href, 'GET', 'IMAGE');
          return;
        }
        await handleImageHttp(req, res, options.imageProvider);
        return;
      }
      if (!hasAnyLocalImage() && forwardReady()) {
        await forwardHostedMedia(
          req,
          res,
          hostedImageModelsUrl(options.hostedForward!.upstreamBaseUrl),
          'GET',
          'IMAGE',
        );
        return;
      }
      await handleImageHttp(req, res, options.imageProvider);
      return;
    }

    // 混合配置需要先读出模型再决定路由。本地融合支持多图，托管转发保留原有上限。
    const hostedLimit = 15 * 1024 * 1024;
    let raw: string;
    try {
      raw = await readBody(req, hasAnyLocalImage() ? IMAGE_MAX_REQUEST_BYTES : hostedLimit);
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        mediaJsonError(res, 400, 'IMAGE_REQUEST_TOO_LARGE', false);
        return;
      }
      if (req.aborted || res.destroyed) return;
      throw err;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      mediaJsonError(res, 400, 'IMAGE_REQUEST_INVALID', false);
      return;
    }
    const requestedModel =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? typeof (parsed as Record<string, unknown>).model === 'string'
          ? String((parsed as Record<string, unknown>).model)
          : undefined
        : undefined;
    const hosted = findHostedImage(requestedModel);
    if (hosted && !hasLocalImageFor(requestedModel)) {
      if (Buffer.byteLength(raw) > hostedLimit) {
        mediaJsonError(res, 400, 'IMAGE_REQUEST_TOO_LARGE', false);
        return;
      }
      if (disabledIds?.includes(hosted.id) || disabledIds?.includes(hosted.upstreamModel)) {
        mediaJsonError(res, 403, 'IMAGE_POLICY_DENIED', false);
        return;
      }
      await forwardHostedMedia(
        req,
        res,
        hostedImageOperationsUrl(options.hostedForward?.upstreamBaseUrl ?? 'http://invalid'),
        'POST',
        'IMAGE',
        raw,
        true,
      );
      return;
    }
    await handleImageHttp(req, res, options.imageProvider, parsed);
  }

  async function routeVideoHttp(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): Promise<void> {
    const hostedList = options.hostedVideoModels ?? [];
    if (hostedList.length === 0 || url.pathname.startsWith('/v1/evowork/video-assets')) {
      await handleVideoHttp(req, res, url.pathname, options.videoProvider);
      return;
    }

    const denied = Boolean(options.videoDenied || options.videoProvider?.denied);
    const disabledIds = options.videoDisabledModelIds ?? options.videoProvider?.disabledModelIds;
    if (denied) {
      mediaJsonError(res, 403, 'VIDEO_POLICY_DENIED', false);
      return;
    }

    const modelId = url.searchParams.get('modelId')?.trim() || undefined;
    const baseUrl = url.searchParams.get('baseUrl')?.trim() || undefined;

    if (req.method === 'GET' && url.pathname === '/v1/evowork/video-models') {
      if (modelId) {
        const hosted = findHostedVideo(modelId);
        if (hosted && (baseUrl === 'hosted' || !hasLocalVideoFor(modelId))) {
          if (disabledIds?.includes(hosted.id) || disabledIds?.includes(hosted.upstreamModel)) {
            mediaJsonError(res, 403, 'VIDEO_POLICY_DENIED', false);
            return;
          }
          const target = new URL(
            hostedVideoModelsUrl(options.hostedForward?.upstreamBaseUrl ?? 'http://invalid'),
          );
          target.searchParams.set('modelId', hosted.id);
          await forwardHostedMedia(req, res, target.href, 'GET', 'VIDEO');
          return;
        }
        await handleVideoHttp(req, res, url.pathname, options.videoProvider);
        return;
      }
      if (!hasAnyLocalVideo() && forwardReady()) {
        await forwardHostedMedia(
          req,
          res,
          hostedVideoModelsUrl(options.hostedForward!.upstreamBaseUrl),
          'GET',
          'VIDEO',
        );
        return;
      }
      await handleVideoHttp(req, res, url.pathname, options.videoProvider);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/v1/evowork/video-operations') {
      let raw: string;
      try {
        raw = await readBody(req, 16 * 1024 * 1024);
      } catch (err) {
        if (err instanceof BodyTooLargeError) {
          mediaJsonError(res, 400, 'VIDEO_REQUEST_TOO_LARGE', false);
          return;
        }
        if (req.aborted || res.destroyed) return;
        throw err;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        mediaJsonError(res, 400, 'VIDEO_REQUEST_INVALID', false);
        return;
      }
      const requestedModel =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? typeof (parsed as Record<string, unknown>).model === 'string'
            ? String((parsed as Record<string, unknown>).model)
            : undefined
          : undefined;
      const hosted = findHostedVideo(requestedModel);
      if (hosted && !hasLocalVideoFor(requestedModel)) {
        if (disabledIds?.includes(hosted.id) || disabledIds?.includes(hosted.upstreamModel)) {
          mediaJsonError(res, 403, 'VIDEO_POLICY_DENIED', false);
          return;
        }
        await forwardHostedMedia(
          req,
          res,
          hostedVideoOperationsUrl(options.hostedForward?.upstreamBaseUrl ?? 'http://invalid'),
          'POST',
          'VIDEO',
          raw,
          true,
        );
        return;
      }
      await handleVideoHttp(req, res, url.pathname, options.videoProvider, parsed);
      return;
    }

    if (url.pathname.startsWith('/v1/evowork/video-operations/')) {
      const hosted = findHostedVideo(modelId);
      const useHosted =
        baseUrl === 'hosted' ||
        (hosted !== undefined && !hasLocalVideoFor(modelId)) ||
        (!hasAnyLocalVideo() && hostedList.length > 0);
      if (useHosted) {
        const suffix = url.pathname.slice('/v1/evowork/video-operations'.length);
        const target = new URL(
          hostedVideoOperationsUrl(
            options.hostedForward?.upstreamBaseUrl ?? 'http://invalid',
            suffix,
          ),
        );
        if (hosted?.id ?? modelId) target.searchParams.set('modelId', hosted?.id ?? modelId!);
        await forwardHostedMedia(
          req,
          res,
          target.href,
          req.method === 'DELETE' ? 'DELETE' : 'GET',
          'VIDEO',
        );
        return;
      }
    }

    await handleVideoHttp(req, res, url.pathname, options.videoProvider);
  }

  async function catalogEntries(): Promise<ModelCatalogResponse['data']> {
    const local = options.models.list().map(toCatalogEntry);
    const fwd = options.hostedForward;
    if (!fwd || !forwardReady()) return local;
    try {
      const fetchImpl = fwd.fetchImpl ?? fetch;
      const res = await fetchImpl(hostedModelsUrl(fwd.upstreamBaseUrl), {
        headers: { authorization: `Bearer ${fwd.accessJwt}` },
      });
      if (!res.ok) return local;
      return mergeCatalog(local, parseRemoteCatalog(await res.json()));
    } catch {
      return local;
    }
  }

  async function pipeForward(
    req: IncomingMessage,
    res: ServerResponse,
    raw: string,
    model: string,
    fwd: NonNullable<ServerOptions['hostedForward']>,
    requestId: string,
  ): Promise<void> {
    const abortFwd = new AbortController();
    const cancelRequest = () => abortFwd.abort();
    const cancelResponse = () => {
      if (!res.writableEnded) abortFwd.abort();
    };
    req.once('aborted', cancelRequest);
    res.once('close', cancelResponse);
    try {
      const budgetRef = ref(req);
      const thread = req.headers['thread-id'];
      const outgoing = budgetRef ? meteredBody(raw, budgetRef) : raw;
      const out = await forwardHosted({
        upstreamBaseUrl: fwd.upstreamBaseUrl,
        accessJwt: fwd.accessJwt,
        body: outgoing,
        budgetRef,
        callKey: budgetRef ? billingCallKey(req.headers, budgetRef, outgoing) : undefined,
        billingApp:
          budgetRef && typeof thread === 'string' ? options.billingApp?.(thread) : undefined,
        signal: abortFwd.signal,
        logger,
        // 等头的那一段没有心跳护着，用与"等首片"同一个预算
        ...(options.upstreamFirstChunkMs !== undefined
          ? { headersTimeoutMs: options.upstreamFirstChunkMs }
          : {}),
        ...(safeToken(model) ? { model: safeToken(model) } : {}),
        ...(fwd.fetchImpl ? { fetchImpl: fwd.fetchImpl } : {}),
      });
      if (out.sensitiveSummary) res.setHeader(SENSITIVE_SUMMARY_HEADER, out.sensitiveSummary);
      if (out.sensitiveSummary && options.onSensitiveSummary) {
        const parsedSummary = parseSensitiveSummaryHeader(out.sensitiveSummary);
        if (parsedSummary) {
          const rawThread = req.headers['x-client-request-id'];
          const threadId =
            typeof rawThread === 'string' && rawThread.trim() !== '' ? rawThread.trim() : undefined;
          options.onSensitiveSummary({ threadId, summary: parsedSummary });
        }
      }
      if (out.status >= 400 && acceptsEventStream(req.headers.accept)) {
        const errorTimeoutMs =
          options.upstreamFirstChunkMs !== undefined
            ? Math.min(options.upstreamFirstChunkMs, FORWARD_ERROR_BODY_TIMEOUT_MS)
            : FORWARD_ERROR_BODY_TIMEOUT_MS;
        const errorText = await readForwardErrorText(
          out.body,
          ERROR_BODY_MAX_BYTES,
          errorTimeoutMs,
          abortFwd.signal,
        );
        if (abortFwd.signal.aborted || res.destroyed) return;
        const mapped = mapResponsesHttpError(out.status, parseResponsesErrorBody(errorText));
        const safeCode = /^[A-Za-z0-9_.:-]{1,64}$/.test(mapped.code) ? mapped.code : undefined;
        logger?.warn(
          out.status === 413 ? 'gateway.forward.body_rejected' : 'gateway.forward.error',
          {
            statusCode: out.status,
            ...(safeCode ? { errorCode: safeCode } : {}),
            credentialSource: 'hosted',
          },
        );
        writeResponsesFailedSse(res, `resp_fwd_${requestId}`, mapped, false);
        return;
      }
      res.writeHead(out.status, {
        'content-type': out.contentType,
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
      });
      /*
       * 转发也要心跳 **和看门狗**，而且两者必须一起上。
       *
       * 云端网关停在半路时，内核看到的症状与本机停在半路一模一样。心跳解决了
       * "内核 300 秒判死"，但也把那个兜底拆掉了 —— 只有心跳没有看门狗的转发路径，
       * 遇到一个不说话的云端就是**永远转圈**。所以这里与 `runPipeline` 用同一套判据。
       *
       * 非 SSE 的响应（错误体）不插帧 —— 那会把一份 JSON 变成解析不了的东西。
       */
      const isSse = out.contentType.includes('text/event-stream');
      const stream = isSse ? startSseStream(res, heartbeatMs) : undefined;
      const idleMs = options.upstreamIdleMs ?? DEFAULT_UPSTREAM_IDLE_MS;
      const firstChunkMs = options.upstreamFirstChunkMs ?? DEFAULT_FIRST_CHUNK_MS;
      try {
        if (out.body) {
          const reader = out.body.getReader();
          let sawChunk = false;
          try {
            for (;;) {
              if (abortFwd.signal.aborted || res.destroyed) break;
              const budget = sawChunk ? idleMs : firstChunkMs;
              // 非 SSE 的响应体没有心跳护着，但同样不该无限等：一份永远读不完的
              // 错误体和一条卡死的流是同一件事
              const step = await raceIdle(reader.read(), budget);
              if (step === STALLED) {
                abortFwd.abort();
                logger?.warn('gateway.forward.stalled', {
                  reason: 'UPSTREAM_IDLE',
                  waitedMs: budget,
                  credentialSource: 'hosted',
                });
                if (stream) {
                  // 头已经写出去了，只能在流里说。`invalid_prompt` 是内核唯一
                  // "终止 + 原样显示 message"的通道（理由见 pipeline.ts 的长注释）
                  stream.write(
                    toSseData({
                      type: EVENT.failed,
                      response: {
                        id: `resp_fwd_${requestId}`,
                        error: {
                          code: 'invalid_prompt',
                          message: stalledMessage('云端网关', budget),
                        },
                      },
                    }),
                  );
                  stream.write('data: [DONE]\n\n');
                }
                break;
              }
              const { done, value } = step;
              if (done) break;
              if (value) {
                sawChunk = true;
                const buf = Buffer.from(value);
                if (stream) stream.write(buf);
                else res.write(buf);
              }
            }
          } finally {
            // A pending read must not keep the forwarded connection alive after stop/timeout.
            void reader.cancel().catch(() => undefined);
            reader.releaseLock();
          }
        }
      } finally {
        stream?.stop();
      }
      res.end();
    } catch (err) {
      if (abortFwd.signal.aborted || res.destroyed) return;
      logger?.error('gateway.forward.failed', errorFields(err));
      if (!res.headersSent) {
        respondResponsesError(
          req,
          res,
          `resp_fwd_${requestId}`,
          502,
          undefined,
          '转发托管模型失败',
          false,
          '转发托管模型失败，重试多次仍未成功。请检查网络连接后重试。',
        );
      } else {
        res.end();
      }
    } finally {
      req.removeListener('aborted', cancelRequest);
      res.removeListener('close', cancelResponse);
    }
  }

  async function handleResponses(
    req: IncomingMessage,
    res: ServerResponse,
    requestId: string,
  ): Promise<void> {
    let raw: string;
    try {
      raw = await readBody(req, maxBodyBytes, maxBodyBytes + RESPONSES_DRAIN_OVERHEAD_BYTES);
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        const sse = acceptsEventStream(req.headers.accept);
        logger?.warn('gateway.http.body_rejected', {
          ...errorFields(err),
          statusCode: 413,
          errorCode: sse ? 'context_length_exceeded' : 'too-large',
          byteSize: err.byteSize,
        });
        if (sse) {
          writeResponsesFailedSse(
            res,
            requestId,
            mapResponsesHttpError(413, undefined, '本轮请求体过大，超出了单次请求上限。'),
            !req.complete,
          );
          return;
        }
        res.writeHead(413, req.complete ? JSON_HEADERS : { ...JSON_HEADERS, connection: 'close' });
        res.end(JSON.stringify({ error: { message: '请求体过大' } }));
        return;
      }
      if (req.aborted || res.destroyed) return;
      throw err;
    }

    let request: ResponsesRequest;
    try {
      request = JSON.parse(raw) as ResponsesRequest;
    } catch {
      respondResponsesError(req, res, requestId, 400, undefined, '请求体不是合法 JSON');
      return;
    }
    if (!request.model || !Array.isArray(request.input)) {
      respondResponsesError(req, res, requestId, 400, undefined, '缺少 model 或 input');
      return;
    }

    /*
     * 被企业策略停用的模型：**目录里列它，请求里拒它**（11 §4.1 / §12 第 6 条）。
     *
     * 两件事必须都做。只从目录里删掉，用户就会在任务失败时收到一句
     * "未配置的模型"——而真实原因是组织停用了它，那是他自己改不了的事；
     * 只在目录里标停用而这里放行，则第②层根本不是禁令（R11 的缓解手段作废）。
     *
     * 拒绝的话用 `denied` 的原文，不改写：它已经是一句能直接显示给用户的话。
     */
    const identity = options.audit?.identity(req.headers.authorization);
    if (req.headers['x-evowork-require-audit'] && !identity)
      throw new AuditError(403, 'audit_not_enabled');
    const resolved = options.models.find(request.model);
    const denied = resolved?.denied;
    if (denied !== undefined) {
      logger?.warn('gateway.request.denied_model', {
        model: safeToken(request.model),
        reason: 'DENIED_BY_POLICY',
      });
      respondResponsesError(req, res, requestId, 403, 'model_denied', denied);
      return;
    }

    if (
      options.requireHostedRoute &&
      (!forwardReady() || (resolved && resolved.credentialSource !== 'hosted'))
    ) {
      throw new AuditError(403, 'managed_model_route_required');
    }
    if (resolved?.credentialSource === 'hosted' || (resolved === undefined && forwardReady())) {
      if (identity) throw new AuditError(403, 'audit_terminating_gateway_required');
      const fwd = options.hostedForward;
      if (!fwd || !forwardReady()) {
        respondResponsesError(
          req,
          res,
          requestId,
          401,
          'not_signed_in',
          '这个模型需要登录后使用。',
        );
        return;
      }
      await pipeForward(req, res, raw, request.model, fwd, requestId);
      return;
    }

    // 客户端断开就取消上游请求：不取消的话被用户中断的任务仍在烧 token（Q11 的预算会失真）
    const abort = new AbortController();
    req.on('aborted', () => abort.abort());
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });

    /**
     * **响应头等到第一帧（或第一次心跳）才写。**
     *
     * `runPipeline` 是 generator，它的同步校验（模型是否配置）要等到第一次 `next()`
     * 才会执行。若先写 200 再迭代，"未配置的模型"会变成**一个 200 + 空 SSE 流** ——
     * 内核那边的表现是任务静默地什么都没发生，而 HTTP 状态码是成功的。
     * 这个 bug 是被 server 测试抓到的，代价（把写头交给 `startSseStream`）
     * 远小于它的排查成本。那个同步校验是在同一个微任务里抛出来的，
     * 心跳（宏任务）抢不到它前面。
     */
    const audit = identity ? await options.audit!.open(identity, request, requestId) : undefined;
    if (res.destroyed || abort.signal.aborted) {
      await audit?.end('cancelled');
      return;
    }

    // SD-Q9=A：先审计（model.started 已落盘），再仿真发给模型厂商；返回流先还原再审计 model.output
    let effectiveRequest: ResponsesRequest = request;
    let restorer: StreamRestorer | undefined;
    let sensitiveHeader: string | undefined;
    if (options.sensitive) {
      const actor = identity ?? options.resolveSensitiveActor?.(req.headers.authorization);
      if (actor) {
        const outcome = await options.sensitive.maskRequest(
          request as unknown as Record<string, unknown>,
          { tenant: actor.tenant, subject: actor.sub },
        );
        if (outcome.blocked) {
          await audit?.end('failed');
          logger?.info('gateway.sensitive.blocked', {
            requestId,
            tenantId: actor.tenant,
            sensitiveAction: outcome.reason,
            sensitiveHits: Object.values(outcome.summary.blocked ?? {}).reduce((a, b) => a + b, 0),
          });
          res.writeHead(200, SSE_HEADERS);
          res.end(
            toSseData({
              type: EVENT.failed,
              response: {
                id: requestId,
                status: 'failed',
                error: {
                  code: outcome.errorCode,
                  type: 'invalid_request_error',
                  message: outcome.message,
                },
              },
            }),
          );
          return;
        }
        effectiveRequest = outcome.request as unknown as ResponsesRequest;
        sensitiveHeader = encodeSensitiveSummaryHeader(outcome.summary);
        if (outcome.reverseMap.size > 0) {
          restorer = options.sensitive.createRestorer(outcome.reverseMap);
        }
      }
    }

    const sseHeaders = sensitiveHeader
      ? { ...SSE_HEADERS, [SENSITIVE_SUMMARY_HEADER]: sensitiveHeader }
      : SSE_HEADERS;
    const stream = startSseStream(res, heartbeatMs, () => res.writeHead(200, sseHeaders));
    try {
      const rawEvents = runPipeline(effectiveRequest, { requestId, signal: abort.signal }, options);
      const events = restorer ? restoreResponsesEvents(rawEvents, restorer) : rawEvents;
      for await (const event of audit ? auditSegments(events, abort) : events) {
        if (res.destroyed || abort.signal.aborted) break;
        if (audit) await audit.before(event);
        if (res.destroyed || abort.signal.aborted) break;
        // 心跳帧带上 response id：内核不看，但一份自相矛盾的流更难排查
        if (event.type === EVENT.created) {
          const id = (event as { response?: { id?: unknown } }).response?.id;
          if (typeof id === 'string') stream.useResponseId(id);
        }
        stream.write(toSseData(event));
      }
      if (abort.signal.aborted || res.destroyed) {
        await audit?.end('cancelled');
        stream.stop();
        return;
      }
      // 内核的 SSE 解析以 `[DONE]` 或流结束为终止条件；两者都发以兼容
      stream.write('data: [DONE]\n\n');
      stream.stop();
      res.end();
    } catch (err) {
      stream.stop();
      abort.abort();
      if (err instanceof AuditError) {
        if (!res.headersSent) throw err;
        res.end(
          toSseData({
            type: EVENT.failed,
            response: {
              id: requestId,
              error: { code: 'audit_unavailable', message: '审计服务未确认，已中断回复。' },
            },
          }),
        );
        return;
      }
      await audit?.end('failed');
      if (err instanceof ModelNotConfiguredError) {
        logger?.warn('gateway.request.unknown_model', { model: safeToken(err.modelId) });
        respondResponsesError(
          req,
          res,
          requestId,
          400,
          'model_not_found',
          `未配置的模型：${err.modelId}。请在设置里选择一个可用模型。`,
        );
        return;
      }
      logger?.error('gateway.request.failed', errorFields(err));
      if (!res.headersSent) {
        respondResponsesError(req, res, requestId, 502, undefined, '网关处理失败');
      } else {
        res.end();
      }
    }
  }
}

/** 模型 id 是我们自己配的枚举值，但请求里可以是任意字符串 —— 入日志前要过一遍形状。 */
function safeToken(value: string): string | undefined {
  return /^[A-Za-z][A-Za-z0-9_./:-]{0,63}$/.test(value) ? value : undefined;
}

/**
 * 内核调 `/v1/responses` 时恒带 `Accept: text/event-stream`（`codex-api/src/endpoint/responses.rs`）。
 * 直接回非 2xx HTTP 状态时，内核无法触发压缩（400/413/422）、会丢弃 429 文案，或拼出
 * `unexpected status xxx ... url: http://127.0.0.1:8787/v1/responses` 技术报错。
 * 面向 SSE 调方统一映射为 `response.failed` 事件；非 SSE 调方继续保持标准 HTTP 状态码。
 */
function writeResponsesFailedSse(
  res: ServerResponse,
  responseId: string,
  error: ResponsesErrorDetail,
  closeConnection: boolean,
): void {
  res.writeHead(200, closeConnection ? { ...SSE_HEADERS, connection: 'close' } : SSE_HEADERS);
  res.end(formatResponsesFailedSse(responseId, error));
}

function respondResponsesError(
  req: IncomingMessage,
  res: ServerResponse,
  responseId: string,
  status: number,
  code: string | undefined,
  message: string,
  closeConnection = false,
  sseFallbackMessage?: string,
): void {
  if (acceptsEventStream(req.headers.accept)) {
    const mapped = mapResponsesHttpError(
      status,
      { error: { ...(code ? { code } : {}), message: sseFallbackMessage ?? message } },
      sseFallbackMessage ?? message,
    );
    writeResponsesFailedSse(res, responseId, mapped, closeConnection);
    return;
  }
  res.writeHead(status, closeConnection ? { ...JSON_HEADERS, connection: 'close' } : JSON_HEADERS);
  res.end(JSON.stringify({ error: { message, ...(code ? { code } : {}) } }));
}

async function readForwardErrorText(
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
  let stop: (() => void) | undefined;
  const stopPromise = new Promise<'stop'>((resolve) => {
    stop = () => resolve('stop');
  });
  const onAbort = () => stop?.();
  signal.addEventListener('abort', onAbort, { once: true });
  // 总时长上限：按片计空闲的话，慢速滴流的上游可以一直拖到读满上限。
  const deadline = timeoutMs > 0 ? setTimeout(() => stop?.(), timeoutMs) : undefined;
  deadline?.unref?.();
  try {
    for (;;) {
      if (signal.aborted) break;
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
    if (deadline !== undefined) clearTimeout(deadline);
    signal.removeEventListener('abort', onAbort);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

class BodyTooLargeError extends Error {
  override readonly name = 'BodyTooLargeError';
  constructor(
    readonly maxBytes: number,
    readonly byteSize: number,
  ) {
    super(`请求体超过 ${maxBytes} 字节`);
  }
}

/**
 * 读取 HTTP 请求体：超限时立刻释放已缓冲分片（O(1) 内存），并在有界窗口 `maxDrainBytes` 内
 * 排空剩余字节再报错，避免 `for await` 中途退出销毁 socket 导致对端（`fetch` / `reqwest`）
 * 写入多包大请求体时触发 `write EPIPE` / TCP RST 而收不到响应。
 */
function readBody(
  req: IncomingMessage,
  maxBytes: number,
  maxDrainBytes = Math.max(maxBytes * 4, 256 * 1024),
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;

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
      size += buf.length;
      if (size > maxBytes) {
        if (!tooLarge) {
          tooLarge = true;
          chunks.length = 0;
        }
        if (size > maxDrainBytes) {
          req.pause();
          done(() => reject(new BodyTooLargeError(maxBytes, size)));
        }
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (tooLarge) {
        done(() => reject(new BodyTooLargeError(maxBytes, size)));
        return;
      }
      done(() => resolve(Buffer.concat(chunks).toString('utf8')));
    };

    const onError = (err: Error) => {
      done(() => reject(err));
    };

    const onAborted = () => {
      done(() => reject(new Error('request_aborted')));
    };

    const onClose = () => {
      if (!req.complete) {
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
