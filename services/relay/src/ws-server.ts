/**
 * 零外部依赖的 RFC 6455 WebSocket 服务端实现。
 *
 * 仅服务于 `services/relay` 的密文帧转发：
 *   - 强制校验客户端掩码位（RFC 6455 §5.1）
 *   - 支持分片帧重组、Ping/Pong 保活、Close 握手与单消息最大字节硬上限（1009）
 *   - 兼容 Node 22 原生 WebSocket、浏览器、iOS/Android 原生与 React Native WebSocket 客户端
 */
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const OPCODE_CONT = 0x0;
const OPCODE_TEXT = 0x1;
const OPCODE_BINARY = 0x2;
const OPCODE_CLOSE = 0x8;
const OPCODE_PING = 0x9;
const OPCODE_PONG = 0xa;

export interface WsConnectionOptions {
  readonly maxMessageBytes?: number | undefined;
}

export class WsConnection {
  private readonly socket: Duplex;
  private readonly maxMessageBytes: number;
  private buffer: Buffer = Buffer.alloc(0);
  private fragmentedOpcode: number | null = null;
  private fragmentedChunks: Buffer[] = [];
  private fragmentedSize = 0;
  private closed = false;

  private readonly messageListeners = new Set<(text: string) => void>();
  private readonly closeListeners = new Set<(code: number, reason: string) => void>();

  constructor(socket: Duplex, head: Buffer, options?: WsConnectionOptions) {
    this.socket = socket;
    this.maxMessageBytes = options?.maxMessageBytes ?? 512 * 1024;

    socket.on('data', (chunk: Buffer) => this.onData(chunk));
    socket.on('close', () => this.emitClose(1006, ''));
    socket.on('error', () => this.emitClose(1006, ''));

    if (head.length > 0) {
      this.onData(head);
    }
  }

  get isOpen(): boolean {
    return !this.closed && !this.socket.destroyed;
  }

  onMessage(listener: (text: string) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onClose(listener: (code: number, reason: string) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  sendText(text: string): boolean {
    if (!this.isOpen) return false;
    const payload = Buffer.from(text, 'utf8');
    this.writeFrame(OPCODE_TEXT, payload);
    return true;
  }

  ping(payload: Buffer = Buffer.alloc(0)): boolean {
    if (!this.isOpen) return false;
    this.writeFrame(OPCODE_PING, payload);
    return true;
  }

  close(code = 1000, reason = ''): void {
    if (this.closed) return;
    const reasonBuf = Buffer.from(reason, 'utf8').subarray(0, 123);
    const body = Buffer.allocUnsafe(2 + reasonBuf.length);
    body.writeUInt16BE(code, 0);
    reasonBuf.copy(body, 2);
    if (!this.socket.destroyed) {
      try {
        this.writeFrame(OPCODE_CLOSE, body);
      } catch {
        // 连接已半关闭时忽略写错误
      }
      this.socket.end();
    }
    this.emitClose(code, reason);
  }

  private writeFrame(opcode: number, payload: Buffer): void {
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  private onData(chunk: Buffer): void {
    if (this.closed) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2 && !this.closed) {
      const b0 = this.buffer[0]!;
      const b1 = this.buffer[1]!;
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0) {
        this.close(1002, 'Unsupported RSV bits');
        return;
      }
      if (!masked) {
        this.close(1002, 'Client frames must be masked');
        return;
      }

      if (payloadLen === 126) {
        if (this.buffer.length < offset + 2) return;
        payloadLen = this.buffer.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (this.buffer.length < offset + 8) return;
        const bigLen = this.buffer.readBigUInt64BE(offset);
        if (bigLen > BigInt(this.maxMessageBytes)) {
          this.close(1009, 'Message too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset += 8;
      }

      if (payloadLen > this.maxMessageBytes) {
        this.close(1009, 'Message too large');
        return;
      }

      const frameSize = offset + 4 + payloadLen;
      if (this.buffer.length < frameSize) return;

      const mask = this.buffer.subarray(offset, offset + 4);
      const maskedPayload = this.buffer.subarray(offset + 4, frameSize);
      this.buffer = this.buffer.subarray(frameSize);

      const payload = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i += 1) {
        payload[i] = maskedPayload[i]! ^ mask[i & 3]!;
      }

      this.handleFrame(fin, opcode, payload);
    }
  }

  private handleFrame(fin: boolean, opcode: number, payload: Buffer): void {
    // 控制帧（高比特为 1）不可分片且长度 <= 125
    if ((opcode & 0x08) !== 0) {
      if (!fin || payload.length > 125) {
        this.close(1002, 'Invalid control frame');
        return;
      }
      if (opcode === OPCODE_PING) {
        if (this.isOpen) this.writeFrame(OPCODE_PONG, payload);
        return;
      }
      if (opcode === OPCODE_PONG) return;
      if (opcode === OPCODE_CLOSE) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
        this.close(code, reason);
        return;
      }
      this.close(1002, 'Unknown control opcode');
      return;
    }

    if (opcode === OPCODE_TEXT || opcode === OPCODE_BINARY) {
      if (this.fragmentedOpcode !== null) {
        this.close(1002, 'Unexpected new data frame during fragmentation');
        return;
      }
      if (fin) {
        if (opcode === OPCODE_TEXT) this.deliverText(payload);
        else this.close(1003, 'Only UTF-8 text frames are supported');
        return;
      }
      if (opcode !== OPCODE_TEXT) {
        this.close(1003, 'Only UTF-8 text frames are supported');
        return;
      }
      this.fragmentedOpcode = opcode;
      this.fragmentedChunks = [payload];
      this.fragmentedSize = payload.length;
      return;
    }

    if (opcode === OPCODE_CONT) {
      if (this.fragmentedOpcode === null) {
        this.close(1002, 'Unexpected continuation frame');
        return;
      }
      this.fragmentedSize += payload.length;
      if (this.fragmentedSize > this.maxMessageBytes) {
        this.close(1009, 'Message too large');
        return;
      }
      this.fragmentedChunks.push(payload);
      if (fin) {
        const full = Buffer.concat(this.fragmentedChunks, this.fragmentedSize);
        this.fragmentedOpcode = null;
        this.fragmentedChunks = [];
        this.fragmentedSize = 0;
        this.deliverText(full);
      }
      return;
    }

    this.close(1002, 'Unsupported opcode');
  }

  private deliverText(payload: Buffer): void {
    const text = payload.toString('utf8');
    for (const listener of this.messageListeners) {
      listener(text);
    }
  }

  private emitClose(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.closeListeners) {
      listener(code, reason);
    }
    this.messageListeners.clear();
    this.closeListeners.clear();
  }
}

export function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  if (socket.destroyed) return;
  socket.write(
    `HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
  socket.destroy();
}

export function upgradeWebSocket(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  options?: WsConnectionOptions & { readonly selectedProtocol?: string | undefined },
): WsConnection | undefined {
  const upgrade = (req.headers.upgrade ?? '').toLowerCase();
  const version = req.headers['sec-websocket-version'];
  const key = req.headers['sec-websocket-key'];

  if (upgrade !== 'websocket' || version !== '13' || typeof key !== 'string' || key.length === 0) {
    rejectUpgrade(socket, 400, 'Bad Request');
    return undefined;
  }

  const accept = createHash('sha1')
    .update(key + WS_GUID)
    .digest('base64');

  const lines = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
  ];
  if (options?.selectedProtocol) {
    lines.push(`Sec-WebSocket-Protocol: ${options.selectedProtocol}`);
  }
  lines.push('', '');
  socket.write(lines.join('\r\n'));

  return new WsConnection(socket, head, options);
}
