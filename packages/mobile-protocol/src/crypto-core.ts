/**
 * 运行时无关的 E2EE 会话层（零 `node:*` 依赖，可直接打包进 React Native Hermes 与浏览器）。
 */
import { bytesToHex, bytesToUtf8, fromBase64, toBase64, utf8ToBytes } from './bytes.js';
import {
  MOBILE_PROTOCOL_VERSION,
  type MobileRpcMessage,
  type RelayEnvelopeFrame,
} from './types.js';

export const E2EE_KEY_BYTES = 32;
export const E2EE_GCM_NONCE_BYTES = 12;
export const E2EE_GCM_TAG_BYTES = 16;

export interface X25519KeyPair {
  /** 32 字节原始公钥 */
  readonly publicKey: Uint8Array;
  /** 32 字节原始私钥 */
  readonly privateKey: Uint8Array;
}

export interface AesGcmCiphertext {
  readonly nonce: Uint8Array;
  /** ciphertext || 16-byte GCM auth tag */
  readonly ciphertext: Uint8Array;
}

export interface CryptoProvider {
  generateX25519KeyPair(): X25519KeyPair;
  x25519SharedSecret(privateKey: Uint8Array, peerPublicKey: Uint8Array): Uint8Array;
  hkdfSha256(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array;
  aes256GcmEncrypt(
    key: Uint8Array,
    nonce: Uint8Array,
    plaintext: Uint8Array,
    aad: Uint8Array,
  ): Uint8Array;
  aes256GcmDecrypt(
    key: Uint8Array,
    nonce: Uint8Array,
    ciphertextWithTag: Uint8Array,
    aad: Uint8Array,
  ): Uint8Array;
  sha256(data: Uint8Array): Uint8Array;
  randomBytes(length: number): Uint8Array;
}

export class E2EEError extends Error {
  readonly code: 'AUTH_FAILED' | 'REPLAY_DETECTED' | 'INVALID_KEY' | 'SESSION_MISMATCH';

  constructor(
    code: 'AUTH_FAILED' | 'REPLAY_DETECTED' | 'INVALID_KEY' | 'SESSION_MISMATCH',
    message: string,
  ) {
    super(message);
    this.name = 'E2EEError';
    this.code = code;
  }
}

/**
 * 计算 32 字节公钥的可读十六进制指纹（前 16 字节，按 8 位分组）。
 */
export function computePublicKeyFingerprint(publicKey: Uint8Array, crypto: CryptoProvider): string {
  if (publicKey.length !== E2EE_KEY_BYTES) {
    throw new E2EEError('INVALID_KEY', 'Public key must be 32 bytes');
  }
  const hex = bytesToHex(crypto.sha256(publicKey).subarray(0, 16));
  return `${hex.slice(0, 8)}-${hex.slice(8, 16)}-${hex.slice(16, 24)}-${hex.slice(24, 32)}`;
}

export interface E2EESessionOptions {
  readonly sessionId: string;
  readonly localRole: 'desktop' | 'mobile';
  readonly localDeviceId: string;
  readonly peerDeviceId: string;
  readonly localPrivateKey: Uint8Array;
  readonly peerPublicKey: Uint8Array;
  /** 防重放滑动窗口宽度（允许轻微乱序，拒绝任何重复序号），默认 64 */
  readonly replayWindowSize?: number | undefined;
  readonly crypto: CryptoProvider;
}

function encodeAad(
  sessionId: string,
  fromDeviceId: string,
  toDeviceId: string,
  seq: number,
): Uint8Array {
  return utf8ToBytes(
    `evowork-e2ee:v${MOBILE_PROTOCOL_VERSION}:${sessionId}:${fromDeviceId}:${toDeviceId}:${seq}`,
  );
}

/**
 * 已配对的手机 ↔ 桌面端到端加密会话（纯 JS 状态机，跨 Node / iOS / Android 通用）。
 */
export class E2EESession {
  readonly sessionId: string;
  readonly localDeviceId: string;
  readonly peerDeviceId: string;

  private readonly crypto: CryptoProvider;
  private readonly sendKey: Uint8Array;
  private readonly recvKey: Uint8Array;
  private readonly replayWindowSize: number;
  private sendSeq = 0;
  private highestRecvSeq = 0;
  private readonly seenRecvSeqs = new Set<number>();

  constructor(options: E2EESessionOptions) {
    this.crypto = options.crypto;
    this.sessionId = options.sessionId;
    this.localDeviceId = options.localDeviceId;
    this.peerDeviceId = options.peerDeviceId;
    this.replayWindowSize = options.replayWindowSize ?? 64;

    const shared = this.crypto.x25519SharedSecret(options.localPrivateKey, options.peerPublicKey);
    const desktopId =
      options.localRole === 'desktop' ? options.localDeviceId : options.peerDeviceId;
    const mobileId = options.localRole === 'mobile' ? options.localDeviceId : options.peerDeviceId;
    const salt = utf8ToBytes(`evowork-session:${options.sessionId}`);

    const m2dKey = this.crypto.hkdfSha256(
      shared,
      salt,
      utf8ToBytes(`evowork-e2ee-v1:mobile-to-desktop:${mobileId}:${desktopId}`),
      E2EE_KEY_BYTES,
    );
    const d2mKey = this.crypto.hkdfSha256(
      shared,
      salt,
      utf8ToBytes(`evowork-e2ee-v1:desktop-to-mobile:${desktopId}:${mobileId}`),
      E2EE_KEY_BYTES,
    );

    this.sendKey = options.localRole === 'mobile' ? m2dKey : d2mKey;
    this.recvKey = options.localRole === 'mobile' ? d2mKey : m2dKey;
  }

  sealMessage(message: MobileRpcMessage, frameId?: string): RelayEnvelopeFrame {
    return this.sealBytes(utf8ToBytes(JSON.stringify(message)), frameId);
  }

  sealBytes(plaintext: Uint8Array, frameId?: string): RelayEnvelopeFrame {
    this.sendSeq += 1;
    const seq = this.sendSeq;
    const nonce = this.crypto.randomBytes(E2EE_GCM_NONCE_BYTES);
    const aad = encodeAad(this.sessionId, this.localDeviceId, this.peerDeviceId, seq);
    const ciphertext = this.crypto.aes256GcmEncrypt(this.sendKey, nonce, plaintext, aad);
    const resolvedFrameId = frameId ?? `f_${bytesToHex(this.crypto.randomBytes(8))}`;

    return {
      type: 'relay.envelope',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: resolvedFrameId,
      fromDeviceId: this.localDeviceId,
      toDeviceId: this.peerDeviceId,
      sessionId: this.sessionId,
      seq,
      nonceB64: toBase64(nonce),
      ciphertextB64: toBase64(ciphertext),
    };
  }

  openBytes(frame: RelayEnvelopeFrame): Uint8Array {
    if (
      frame.sessionId !== this.sessionId ||
      frame.fromDeviceId !== this.peerDeviceId ||
      frame.toDeviceId !== this.localDeviceId
    ) {
      throw new E2EEError('SESSION_MISMATCH', 'Envelope routing fields do not match session');
    }

    this.assertNotReplayed(frame.seq);

    const nonce = fromBase64(frame.nonceB64);
    const ciphertext = fromBase64(frame.ciphertextB64);
    const aad = encodeAad(frame.sessionId, frame.fromDeviceId, frame.toDeviceId, frame.seq);
    const plaintext = this.crypto.aes256GcmDecrypt(this.recvKey, nonce, ciphertext, aad);

    this.recordReceivedSeq(frame.seq);
    return plaintext;
  }

  openMessage(frame: RelayEnvelopeFrame): MobileRpcMessage {
    const bytes = this.openBytes(frame);
    return JSON.parse(bytesToUtf8(bytes)) as MobileRpcMessage;
  }

  private assertNotReplayed(seq: number): void {
    if (!Number.isInteger(seq) || seq < 1) {
      throw new E2EEError('REPLAY_DETECTED', 'Invalid sequence number');
    }
    if (this.seenRecvSeqs.has(seq)) {
      throw new E2EEError('REPLAY_DETECTED', `Duplicate sequence number: ${seq}`);
    }
    if (
      this.highestRecvSeq > this.replayWindowSize &&
      seq <= this.highestRecvSeq - this.replayWindowSize
    ) {
      throw new E2EEError('REPLAY_DETECTED', `Sequence number outside replay window: ${seq}`);
    }
  }

  private recordReceivedSeq(seq: number): void {
    this.seenRecvSeqs.add(seq);
    if (seq > this.highestRecvSeq) {
      this.highestRecvSeq = seq;
      const floor = this.highestRecvSeq - this.replayWindowSize;
      for (const s of this.seenRecvSeqs) {
        if (s <= floor) this.seenRecvSeqs.delete(s);
      }
    }
  }
}
