/**
 * 传输层抽象接口（28 篇 §2.3 / M-Q1）。
 *
 * Phase 1 实现 `RelayWebSocketTransport`（云端/企业自托管 E2EE 中继）；
 * 后续给 Q30=A 或同网加速增加 `LanWebSocketTransport` 时，上层 E2EE 会话与业务代码零改动。
 */
import type { RelayWireFrame } from './types.js';

export type TransportState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface MobileTransport {
  readonly kind: 'relay_ws' | 'lan_ws';
  readonly state: TransportState;
  connect(): Promise<void>;
  disconnect(code?: number, reason?: string): Promise<void>;
  send(frame: RelayWireFrame): void;
  onFrame(listener: (frame: RelayWireFrame) => void): () => void;
  onStateChange(listener: (state: TransportState) => void): () => void;
}
