/**
 * 标准 WebSocket 传输实现（28 篇 §2.3 / M-Q1）。
 *
 * 仅依赖标准 `WebSocket` API（Node 22+、React Native、浏览器均原生内置），
 * 因此桌面宿主（`apps/desktop`）与手机端（`apps/mobile`）共享同一份传输层实现。
 */
import type { MobileTransport, TransportState } from './transport.js';
import { parseRelayWireFrame, type DeviceKind, type RelayWireFrame } from './types.js';

export const RELAY_WS_SUBPROTOCOL = 'evowork-relay.v1';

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
  readonly getAccessToken: () => string | undefined;
  readonly createWebSocket?: WebSocketFactory | undefined;
}

const WS_OPEN = 1;

export class RelayWebSocketTransport implements MobileTransport {
  readonly kind = 'relay_ws' as const;

  private readonly relayUrl: string;
  private readonly deviceKind: DeviceKind;
  private readonly getAccessToken: () => string | undefined;
  private readonly createWebSocket: WebSocketFactory;

  private ws: WebSocketLike | null = null;
  private currentState: TransportState = 'disconnected';
  private readonly frameListeners = new Set<(frame: RelayWireFrame) => void>();
  private readonly stateListeners = new Set<(state: TransportState) => void>();

  constructor(options: RelayWebSocketTransportOptions) {
    this.relayUrl = options.relayUrl;
    this.deviceKind = options.deviceKind;
    this.getAccessToken = options.getAccessToken;
    this.createWebSocket =
      options.createWebSocket ??
      ((url, protocols) => new WebSocket(url, protocols) as unknown as WebSocketLike);
  }

  get state(): TransportState {
    return this.currentState;
  }

  async connect(): Promise<void> {
    if (this.currentState === 'connected' && this.ws?.readyState === WS_OPEN) return;

    const token = this.getAccessToken();
    if (!token) {
      throw new Error('MOBILE_RELAY_MISSING_TOKEN');
    }

    this.setState('connecting');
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
      for (const listener of this.frameListeners) {
        listener(frame);
      }
    });

    socket.addEventListener('close', () => {
      if (this.ws === socket) {
        this.ws = null;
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
          this.setState('connected');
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
            this.setState('disconnected');
          }
          reject(new Error('MOBILE_RELAY_CONNECT_FAILED'));
        },
        { once: true },
      );
    });
  }

  async disconnect(code = 1000, reason = 'Client closed'): Promise<void> {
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

  private setState(next: TransportState): void {
    if (this.currentState === next) return;
    this.currentState = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }
}
