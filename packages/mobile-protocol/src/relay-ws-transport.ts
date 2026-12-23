/**
 * 标准 WebSocket 传输实现（28 篇 §2.3 / M-Q1）。
 *
 * 仅依赖标准 `WebSocket` API（Node 22+、React Native、浏览器均原生内置），
 * 支持：
 *   - `relay.ping` / `relay.pong` 应用层心跳保活与死连接探测；
 *   - 指数退避自动重连（吊销码 `4001` 与替换码 `4002` 永不重连）；
 *   - 异步 `getAccessToken()` 钩子，重连时自动获取刷新后的 access JWT。
 */
import type { MobileTransport, TransportState } from './transport.js';
import {
  MOBILE_PROTOCOL_VERSION,
  parseRelayWireFrame,
  type DeviceKind,
  type RelayWireFrame,
} from './types.js';

export const RELAY_WS_SUBPROTOCOL = 'evowork-relay.v1';
export const RELAY_CLOSE_REVOKED_CODE = 4001;
export const RELAY_CLOSE_REPLACED_CODE = 4002;

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open', listener: () => void, options?: { once?: boolean }): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(
    type: 'close',
    listener: (event: { code: number; reason?: string }) => void,
  ): void;
  addEventListener(type: 'error', listener: () => void, options?: { once?: boolean }): void;
}

export type WebSocketFactory = (url: string, protocols: string[]) => WebSocketLike;

export interface RelayWebSocketTransportOptions {
  readonly relayUrl: string;
  readonly deviceKind: DeviceKind;
  readonly getAccessToken: () => string | undefined | Promise<string | undefined>;
  readonly createWebSocket?: WebSocketFactory | undefined;
  /** 开启断线指数退避自动重连，默认 false（生产端显式开启） */
  readonly autoReconnect?: boolean | undefined;
  readonly reconnectBaseMs?: number | undefined;
  readonly reconnectMaxMs?: number | undefined;
  /** 应用层 `relay.ping` 心跳间隔（ms）；<= 0 时关闭，默认 0 */
  readonly heartbeatIntervalMs?: number | undefined;
  readonly heartbeatTimeoutMs?: number | undefined;
  readonly stopReconnectCodes?: readonly number[] | undefined;
}

const WS_OPEN = 1;

export class RelayWebSocketTransport implements MobileTransport {
  readonly kind = 'relay_ws' as const;

  private readonly relayUrl: string;
  private readonly deviceKind: DeviceKind;
  private readonly getAccessToken: () => string | undefined | Promise<string | undefined>;
  private readonly createWebSocket: WebSocketFactory;
  private readonly autoReconnect: boolean;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly stopReconnectCodes: ReadonlySet<number>;

  private ws: WebSocketLike | null = null;
  private currentState: TransportState = 'disconnected';
  private manualDisconnect = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly frameListeners = new Set<(frame: RelayWireFrame) => void>();
  private readonly stateListeners = new Set<(state: TransportState) => void>();

  constructor(options: RelayWebSocketTransportOptions) {
    this.relayUrl = options.relayUrl;
    this.deviceKind = options.deviceKind;
    this.getAccessToken = options.getAccessToken;
    this.createWebSocket =
      options.createWebSocket ??
      ((url, protocols) => new WebSocket(url, protocols) as unknown as WebSocketLike);
    this.autoReconnect = options.autoReconnect === true;
    this.reconnectBaseMs = options.reconnectBaseMs ?? 1_000;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30_000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 0;
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 10_000;
    this.stopReconnectCodes = new Set(
      options.stopReconnectCodes ?? [1000, RELAY_CLOSE_REVOKED_CODE, RELAY_CLOSE_REPLACED_CODE],
    );
  }

  get state(): TransportState {
    return this.currentState;
  }

  async connect(): Promise<void> {
    if (this.currentState === 'connected' && this.ws?.readyState === WS_OPEN) return;
    this.manualDisconnect = false;
    this.clearReconnectTimer();
    await this.openSocket();
  }

  async disconnect(code = 1000, reason = 'Client closed'): Promise<void> {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    const socket = this.ws;
    this.ws = null;
    this.setState('disconnected');
    if (socket && socket.readyState === WS_OPEN) {
      socket.close(code, reason);
    }
  }

  send(frame: RelayWireFrame): void {
    if (!this.ws || this.ws.readyState !== WS_OPEN) {
      throw new Error('MOBILE_RELAY_NOT_CONNECTED');
    }
    this.ws.send(JSON.stringify(frame));
  }

  onFrame(listener: (frame: RelayWireFrame) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  onStateChange(listener: (state: TransportState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  private async openSocket(): Promise<void> {
    const token = await this.getAccessToken();
    if (!token) {
      throw new Error('MOBILE_RELAY_MISSING_TOKEN');
    }

    this.setState(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
    const sep = this.relayUrl.includes('?') ? '&' : '?';
    const fullUrl = `${this.relayUrl}${sep}kind=${this.deviceKind}`;
    const socket = this.createWebSocket(fullUrl, [RELAY_WS_SUBPROTOCOL, `bearer.${token}`]);
    this.ws = socket;

    socket.addEventListener('message', (event) => {
      let raw: unknown;
      try {
        raw = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const frame = parseRelayWireFrame(raw);
      if (!frame) return;
      if (frame.type === 'relay.pong') {
        this.clearPongTimer();
      }
      for (const listener of this.frameListeners) {
        listener(frame);
      }
    });

    socket.addEventListener('close', (ev) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopHeartbeat();
      if (!this.manualDisconnect && this.autoReconnect && !this.stopReconnectCodes.has(ev.code)) {
        this.scheduleReconnect();
      } else {
        this.setState('disconnected');
      }
    });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      socket.addEventListener(
        'open',
        () => {
          if (settled) return;
          settled = true;
          this.reconnectAttempt = 0;
          this.setState('connected');
          this.startHeartbeat();
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        'error',
        () => {
          if (settled) return;
          settled = true;
          if (this.ws === socket) {
            this.ws = null;
            this.stopHeartbeat();
            this.setState('disconnected');
          }
          reject(new Error('MOBILE_RELAY_CONNECT_FAILED'));
        },
        { once: true },
      );
    });
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.setState('reconnecting');
    const delay = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * Math.pow(2, this.reconnectAttempt),
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect) return;
      void this.openSocket().catch(() => {
        if (!this.manualDisconnect && this.autoReconnect) {
          this.scheduleReconnect();
        }
      });
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    if (this.heartbeatIntervalMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WS_OPEN) return;
      try {
        this.send({ type: 'relay.ping', v: MOBILE_PROTOCOL_VERSION, ts: Date.now() });
      } catch {
        return;
      }
      this.clearPongTimer();
      this.pongTimer = setTimeout(() => {
        const stale = this.ws;
        if (stale && stale.readyState === WS_OPEN) {
          stale.close(4000, 'Heartbeat timeout');
        }
      }, this.heartbeatTimeoutMs);
    }, this.heartbeatIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.clearPongTimer();
  }

  private clearPongTimer(): void {
    if (this.pongTimer !== null) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setState(next: TransportState): void {
    if (this.currentState === next) return;
    this.currentState = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }
}
