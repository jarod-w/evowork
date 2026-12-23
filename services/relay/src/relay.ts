/**
 * 无状态 E2EE 密文路由中枢（28 篇 §2 / D13 / M-Q1）。
 *
 * 硬约束：
 *   1. 纯内存路由表，**不落盘任何消息、文件或对话元数据**（K6）。
 *   2. 电脑离线时不排队、不代存，立刻回复 `TARGET_OFFLINE`（D9）。
 *   3. 严格按 `(sub, tenant)` 隔离：跨账号或跨租户目标一律视作 `TARGET_OFFLINE`（防设备枚举）。
 *   4. 吊销设备后立刻断开连接并在 access JWT 剩余有效期内阻止重连（Q40 / 18 §2）。
 *   5. 运维日志仅记白名单字段（设备 ID、会话 ID、字节数、错误码），绝不触碰密文与正文（Q14）。
 */
import { ACCESS_TTL_SEC, CLOCK_SKEW_SEC, type AccessClaims } from '@evowork/account';
import { createLogger, digest, memorySink, type FieldKind, type Logger } from '@evowork/logging';
import {
  MOBILE_PROTOCOL_VERSION,
  parseRelayWireFrame,
  type DeviceKind,
  type RelayErrorCode,
  type RelayErrorFrame,
  type RelayPresenceFrame,
  type RelayWireFrame,
} from '@evowork/mobile-protocol';

import type { WsConnection } from './ws-server.js';

export const RELAY_CLOSE_REVOKED = 4001;
export const RELAY_CLOSE_REPLACED = 4002;

export const RELAY_EXTRA_FIELDS: Readonly<Record<string, FieldKind>> = Object.freeze({
  frameId: 'id',
  targetDeviceId: 'id',
  deviceKind: 'token',
  frameType: 'token',
  frameBytes: 'count',
  accountDigest: 'digest',
  tenantDigest: 'digest',
  reasonCode: 'code',
});

export interface ConnectedDevice {
  readonly claims: AccessClaims;
  readonly deviceKind: DeviceKind;
  readonly ws: WsConnection;
  readonly connectedAt: number;
}

export interface RelayHubOptions {
  readonly logger?: Logger | undefined;
  readonly nowMs?: (() => number) | undefined;
  /** 吊销黑名单条目保留时长，默认等于 access JWT TTL + 时钟偏移 */
  readonly revocationTtlMs?: number | undefined;
}

export class RelayHub {
  private readonly devices = new Map<string, ConnectedDevice>();
  private readonly revoked = new Map<string, number>();
  private readonly logger: Logger;
  private readonly nowMs: () => number;
  private readonly revocationTtlMs: number;

  constructor(options?: RelayHubOptions) {
    this.nowMs = options?.nowMs ?? (() => Date.now());
    this.revocationTtlMs = options?.revocationTtlMs ?? (ACCESS_TTL_SEC + CLOCK_SKEW_SEC) * 1000;
    this.logger =
      options?.logger ??
      createLogger({
        service: 'relay',
        level: 'info',
        extraFields: RELAY_EXTRA_FIELDS,
        onViolation: 'throw',
        sink: memorySink(),
      });
  }

  get connectedCount(): number {
    return this.devices.size;
  }

  isDeviceRevoked(deviceId: string): boolean {
    const expiresAt = this.revoked.get(deviceId);
    if (expiresAt === undefined) return false;
    if (this.nowMs() >= expiresAt) {
      this.revoked.delete(deviceId);
      return false;
    }
    return true;
  }

  /**
   * Q40 设备吊销联动：立刻踢下线并在 JWT 有效窗口内阻止重连。
   */
  revokeDevice(deviceId: string): boolean {
    this.revoked.set(deviceId, this.nowMs() + this.revocationTtlMs);
    const existing = this.devices.get(deviceId);
    if (!existing) {
      this.logger.info('relay.device.revoked', { deviceId, reasonCode: 'OFFLINE_REVOKED' });
      return false;
    }
    this.devices.delete(deviceId);
    existing.ws.close(RELAY_CLOSE_REVOKED, 'Device revoked');
    this.broadcastPresence(existing, 'offline');
    this.logger.info('relay.device.revoked', {
      deviceId,
      deviceKind: existing.deviceKind,
      accountDigest: digest(existing.claims.sub),
      tenantDigest: digest(existing.claims.tenant),
      reasonCode: 'KICKED',
    });
    return true;
  }

  attach(claims: AccessClaims, deviceKind: DeviceKind, ws: WsConnection): boolean {
    if (this.isDeviceRevoked(claims.deviceId)) {
      ws.close(RELAY_CLOSE_REVOKED, 'Device revoked');
      return false;
    }

    const previous = this.devices.get(claims.deviceId);
    if (previous) {
      this.devices.delete(claims.deviceId);
      previous.ws.close(RELAY_CLOSE_REPLACED, 'Replaced by newer connection');
    }

    const entry: ConnectedDevice = {
      claims,
      deviceKind,
      ws,
      connectedAt: this.nowMs(),
    };
    this.devices.set(claims.deviceId, entry);

    this.logger.info('relay.device.connected', {
      deviceId: claims.deviceId,
      deviceKind,
      accountDigest: digest(claims.sub),
      tenantDigest: digest(claims.tenant),
    });

    // 向新上线设备同步当前同账号同租户的在线对端列表，并向对端广播上线事件
    for (const peer of this.peersOf(entry)) {
      this.sendFrame(ws, {
        type: 'relay.presence',
        v: MOBILE_PROTOCOL_VERSION,
        deviceId: peer.claims.deviceId,
        deviceKind: peer.deviceKind,
        status: 'online',
        lastSeenAt: peer.connectedAt,
      });
    }
    this.broadcastPresence(entry, 'online');

    ws.onMessage((text) => this.handleMessage(entry, text));
    ws.onClose(() => {
      if (this.devices.get(claims.deviceId) === entry) {
        this.devices.delete(claims.deviceId);
        this.broadcastPresence(entry, 'offline');
        this.logger.info('relay.device.disconnected', {
          deviceId: claims.deviceId,
          deviceKind,
        });
      }
    });

    return true;
  }

  closeAll(): void {
    for (const device of [...this.devices.values()]) {
      this.devices.delete(device.claims.deviceId);
      device.ws.close(1001, 'Relay shutting down');
    }
  }

  private handleMessage(sender: ConnectedDevice, rawText: string): void {
    if (this.isDeviceRevoked(sender.claims.deviceId)) {
      this.sendError(sender.ws, 'DEVICE_REVOKED');
      sender.ws.close(RELAY_CLOSE_REVOKED, 'Device revoked');
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      this.sendError(sender.ws, 'INVALID_FRAME');
      return;
    }

    const frame = parseRelayWireFrame(parsedJson);
    if (!frame) {
      this.sendError(sender.ws, 'INVALID_FRAME');
      return;
    }

    if (frame.type === 'relay.ping') {
      this.sendFrame(sender.ws, {
        type: 'relay.pong',
        v: MOBILE_PROTOCOL_VERSION,
        ts: frame.ts,
      });
      return;
    }

    if (
      frame.type === 'relay.pong' ||
      frame.type === 'relay.presence' ||
      frame.type === 'relay.error'
    ) {
      return;
    }

    // 路由帧：relay.envelope / relay.pair / relay.pair.ack
    if (frame.fromDeviceId !== sender.claims.deviceId) {
      this.sendError(sender.ws, 'UNAUTHORIZED', frame.frameId, frame.toDeviceId);
      this.logger.warn('relay.frame.rejected', {
        deviceId: sender.claims.deviceId,
        frameId: frame.frameId,
        frameType: frame.type,
        reasonCode: 'FROM_DEVICE_MISMATCH',
      });
      return;
    }

    if (frame.toDeviceId === sender.claims.deviceId) {
      this.sendError(sender.ws, 'SAME_DEVICE', frame.frameId, frame.toDeviceId);
      return;
    }

    const target = this.devices.get(frame.toDeviceId);
    // 跨账号 / 跨租户目标一律返回 TARGET_OFFLINE，防止探测他人设备是否在线
    if (
      !target ||
      target.claims.sub !== sender.claims.sub ||
      target.claims.tenant !== sender.claims.tenant
    ) {
      this.sendError(sender.ws, 'TARGET_OFFLINE', frame.frameId, frame.toDeviceId);
      this.logger.info('relay.frame.undelivered', {
        deviceId: sender.claims.deviceId,
        targetDeviceId: frame.toDeviceId,
        frameId: frame.frameId,
        frameType: frame.type,
        reasonCode: 'TARGET_OFFLINE',
      });
      return;
    }

    const encoded = JSON.stringify(frame);
    const delivered = target.ws.sendText(encoded);
    if (!delivered) {
      this.sendError(sender.ws, 'TARGET_OFFLINE', frame.frameId, frame.toDeviceId);
      return;
    }

    this.logger.info('relay.frame.forwarded', {
      deviceId: sender.claims.deviceId,
      targetDeviceId: frame.toDeviceId,
      frameId: frame.frameId,
      frameType: frame.type,
      ...(frame.type === 'relay.envelope' ? { sessionId: frame.sessionId } : {}),
      frameBytes: Buffer.byteLength(encoded, 'utf8'),
    });
  }

  private peersOf(entry: ConnectedDevice): ConnectedDevice[] {
    const peers: ConnectedDevice[] = [];
    for (const candidate of this.devices.values()) {
      if (candidate === entry) continue;
      if (
        candidate.claims.sub === entry.claims.sub &&
        candidate.claims.tenant === entry.claims.tenant
      ) {
        peers.push(candidate);
      }
    }
    return peers;
  }

  private broadcastPresence(entry: ConnectedDevice, status: 'online' | 'offline'): void {
    const frame: RelayPresenceFrame = {
      type: 'relay.presence',
      v: MOBILE_PROTOCOL_VERSION,
      deviceId: entry.claims.deviceId,
      deviceKind: entry.deviceKind,
      status,
      lastSeenAt: this.nowMs(),
    };
    for (const peer of this.peersOf(entry)) {
      this.sendFrame(peer.ws, frame);
    }
  }

  private sendFrame(ws: WsConnection, frame: RelayWireFrame): void {
    ws.sendText(JSON.stringify(frame));
  }

  private sendError(
    ws: WsConnection,
    code: RelayErrorCode,
    frameId?: string,
    toDeviceId?: string,
  ): void {
    const frame: RelayErrorFrame = {
      type: 'relay.error',
      v: MOBILE_PROTOCOL_VERSION,
      code,
      ...(frameId !== undefined ? { frameId } : {}),
      ...(toDeviceId !== undefined ? { toDeviceId } : {}),
    };
    this.sendFrame(ws, frame);
  }
}
