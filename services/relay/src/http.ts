/**
 * `services/relay` HTTP + WebSocket 入口。
 *
 * 端点：
 *   - `GET  /healthz`         健康检查（仅返回在线连接计数，无业务数据）
 *   - `POST /internal/revoke` 内部吊销通知（由 `services/identity` 携带共享密钥调用）
 *   - `GET  /v1/relay`        WebSocket 升级端点（`Authorization: Bearer <access_jwt>`）
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

import { bearer, timingSafeEqual, verifyAccessToken, type VerifyOptions } from '@evowork/account';
import { type Logger } from '@evowork/logging';
import { isValidRelayId, type DeviceKind } from '@evowork/mobile-protocol';

import {
  ALLOWED_PUSH_EVENT_TYPES,
  MobilePushGateway,
  type PushDispatcher,
  type PushEventType,
  type PushPlatform,
  type PushProviderKind,
} from './push.js';
import { RelayHub } from './relay.js';
import { rejectUpgrade, upgradeWebSocket } from './ws-server.js';

export const RELAY_SUBPROTOCOL = 'evowork-relay.v1';

export interface RelayServerOptions {
  readonly jwtVerify: VerifyOptions;
  /** 内部吊销接口的共享密钥；不配时关闭 `/internal/revoke` */
  readonly internalRevokeSecret?: string | undefined;
  readonly maxMessageBytes?: number | undefined;
  readonly logger?: Logger | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly revocationTtlMs?: number | undefined;
  /** Phase 1.5：后台脱敏推送开关（完全断网企业部署设为 false） */
  readonly pushEnabled?: boolean | undefined;
  readonly pushDispatcher?: PushDispatcher | undefined;
}

export interface RelayServerHandle {
  readonly server: Server;
  readonly hub: RelayHub;
  readonly pushGateway: MobilePushGateway;
  readonly url: string;
  readonly wsUrl: string;
  close(): Promise<void>;
}

function writeJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(payload)),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req: IncomingMessage, maxBytes = 8192): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function parseDeviceKind(req: IncomingMessage, url: URL): DeviceKind | undefined {
  const fromHeader = req.headers['x-evowork-device-kind'];
  const raw =
    typeof fromHeader === 'string' ? fromHeader : (url.searchParams.get('kind') ?? undefined);
  return raw === 'desktop' || raw === 'mobile' ? raw : undefined;
}

function extractUpgradeToken(req: IncomingMessage): {
  readonly token?: string | undefined;
  readonly selectedProtocol?: string | undefined;
} {
  const fromHeader = bearer(req.headers.authorization);
  const protoHeader = req.headers['sec-websocket-protocol'];
  const protocols =
    typeof protoHeader === 'string'
      ? protoHeader
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean)
      : [];
  const selectedProtocol = protocols.includes(RELAY_SUBPROTOCOL) ? RELAY_SUBPROTOCOL : undefined;

  if (fromHeader) {
    return { token: fromHeader, selectedProtocol };
  }

  // 允许浏览器或受限 WebSocket 客户端通过 Sec-WebSocket-Protocol 传入 `bearer.<jwt>`
  const bearerProto = protocols.find((p) => p.startsWith('bearer.'));
  if (bearerProto && bearerProto.length > 'bearer.'.length) {
    return { token: bearerProto.slice('bearer.'.length), selectedProtocol };
  }

  return { selectedProtocol };
}

export function createRelayServer(options: RelayServerOptions): {
  readonly server: Server;
  readonly hub: RelayHub;
  readonly pushGateway: MobilePushGateway;
} {
  const hub = new RelayHub({
    logger: options.logger,
    nowMs: options.nowMs,
    revocationTtlMs: options.revocationTtlMs,
  });
  const pushGateway = new MobilePushGateway({
    enabled: options.pushEnabled,
    dispatcher: options.pushDispatcher,
  });

  const server = createServer((req, res) => {
    void handleHttp(req, res, hub, pushGateway, options.jwtVerify, options.internalRevokeSecret);
  });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/v1/relay') {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    const deviceKind = parseDeviceKind(req, url);
    if (!deviceKind) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    const { token, selectedProtocol } = extractUpgradeToken(req);
    if (!token) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }

    const verified = verifyAccessToken(token, options.jwtVerify);
    if (!verified.ok) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }

    if (hub.isDeviceRevoked(verified.claims.deviceId)) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    const ws = upgradeWebSocket(req, socket, head, {
      maxMessageBytes: options.maxMessageBytes,
      selectedProtocol,
    });
    if (!ws) return;

    hub.attach(verified.claims, deviceKind, ws);
  });

  return { server, hub, pushGateway };
}

async function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  hub: RelayHub,
  pushGateway: MobilePushGateway,
  jwtVerify: VerifyOptions,
  internalRevokeSecret: string | undefined,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');

  if (req.method === 'GET' && url.pathname === '/healthz') {
    writeJson(res, 200, { ok: true, connectedDevices: hub.connectedCount });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/v1/push/register') {
    const token = bearer(req.headers.authorization);
    if (!token) {
      writeJson(res, 401, { error: 'UNAUTHORIZED' });
      return;
    }
    const verified = verifyAccessToken(token, jwtVerify);
    if (!verified.ok || hub.isDeviceRevoked(verified.claims.deviceId)) {
      writeJson(res, 401, { error: 'UNAUTHORIZED' });
      return;
    }
    try {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const platform: PushPlatform | undefined =
        body.platform === 'ios' || body.platform === 'android' ? body.platform : undefined;
      const providers: readonly PushProviderKind[] = [
        'apns',
        'fcm',
        'huawei',
        'xiaomi',
        'oppo',
        'vivo',
      ];
      const provider = providers.includes(body.provider as PushProviderKind)
        ? (body.provider as PushProviderKind)
        : undefined;
      const pushToken = typeof body.pushToken === 'string' ? body.pushToken : '';
      if (
        !platform ||
        !provider ||
        !pushGateway.register(verified.claims, { platform, provider, pushToken })
      ) {
        writeJson(res, 400, { error: 'INVALID_PUSH_REGISTRATION' });
        return;
      }
      writeJson(res, 200, { ok: true });
    } catch {
      writeJson(res, 400, { error: 'INVALID_BODY' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/v1/push/notify') {
    const token = bearer(req.headers.authorization);
    if (!token) {
      writeJson(res, 401, { error: 'UNAUTHORIZED' });
      return;
    }
    const verified = verifyAccessToken(token, jwtVerify);
    if (!verified.ok || hub.isDeviceRevoked(verified.claims.deviceId)) {
      writeJson(res, 401, { error: 'UNAUTHORIZED' });
      return;
    }
    try {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      const targetMobileDeviceId =
        typeof body.targetMobileDeviceId === 'string' ? body.targetMobileDeviceId : '';
      const eventType = (ALLOWED_PUSH_EVENT_TYPES as readonly string[]).includes(
        String(body.eventType),
      )
        ? (body.eventType as PushEventType)
        : undefined;
      const displayTitle = typeof body.displayTitle === 'string' ? body.displayTitle : '';
      const taskId = typeof body.taskId === 'string' ? body.taskId : undefined;
      if (!eventType || !isValidRelayId(targetMobileDeviceId)) {
        writeJson(res, 400, { error: 'INVALID_PUSH_NOTIFY' });
        return;
      }
      const result = await pushGateway.notify(verified.claims, {
        targetMobileDeviceId,
        eventType,
        displayTitle,
        ...(taskId ? { taskId } : {}),
      });
      writeJson(res, result.ok ? 200 : 400, result);
    } catch {
      writeJson(res, 400, { error: 'INVALID_BODY' });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/internal/revoke') {
    if (!internalRevokeSecret) {
      writeJson(res, 404, { error: 'NOT_ENABLED' });
      return;
    }
    const provided = bearer(req.headers.authorization);
    if (!provided || !timingSafeEqual(provided, internalRevokeSecret)) {
      writeJson(res, 401, { error: 'UNAUTHORIZED' });
      return;
    }
    try {
      const body = (await readJsonBody(req)) as Record<string, unknown>;
      if (!body || typeof body !== 'object' || !isValidRelayId(body.deviceId)) {
        writeJson(res, 400, { error: 'INVALID_DEVICE_ID' });
        return;
      }
      const kicked = hub.revokeDevice(body.deviceId);
      pushGateway.unregisterDevice(body.deviceId);
      writeJson(res, 200, { ok: true, kicked });
    } catch {
      writeJson(res, 400, { error: 'INVALID_BODY' });
    }
    return;
  }

  writeJson(res, 404, { error: 'NOT_FOUND' });
}

export async function listenRelayServer(
  options: RelayServerOptions & { readonly host?: string; readonly port?: number },
): Promise<RelayServerHandle> {
  const { server, hub, pushGateway } = createRelayServer(options);
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 0;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const url = `http://${host}:${addr.port}`;
  const wsUrl = `ws://${host}:${addr.port}/v1/relay`;

  return {
    server,
    hub,
    pushGateway,
    url,
    wsUrl,
    async close(): Promise<void> {
      hub.closeAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
