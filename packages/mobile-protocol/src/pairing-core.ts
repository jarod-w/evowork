/**
 * 桌面一次性配对二维码载荷编解码（零 `node:*` 依赖，跨 Node 与 React Native 通用）。
 */
import { bytesToHex, fromBase64, toBase64 } from './bytes.js';
import { computePublicKeyFingerprint, type CryptoProvider } from './crypto-core.js';
import { isValidRelayId, MOBILE_PROTOCOL_VERSION } from './types.js';

export const PAIRING_URI_SCHEME = 'evowork-pair://v1';
export const DEFAULT_PAIRING_TTL_MS = 120_000;

export interface PairingQrPayload {
  readonly v: typeof MOBILE_PROTOCOL_VERSION;
  readonly relayUrl: string;
  readonly desktopDeviceId: string;
  readonly desktopName: string;
  readonly desktopPubKeyB64: string;
  readonly desktopFingerprint: string;
  readonly pairingNonce: string;
  /** Unix 毫秒时间戳 */
  readonly expiresAt: number;
}

export interface CreatePairingOptions {
  readonly relayUrl: string;
  readonly desktopDeviceId: string;
  readonly desktopName: string;
  readonly desktopPublicKey: Uint8Array;
  readonly nowMs?: number | undefined;
  readonly ttlMs?: number | undefined;
  readonly crypto: CryptoProvider;
}

export function createPairingPayloadCore(options: CreatePairingOptions): PairingQrPayload {
  const now = options.nowMs ?? Date.now();
  const ttl = options.ttlMs ?? DEFAULT_PAIRING_TTL_MS;
  const desktopPubKeyB64 = toBase64(options.desktopPublicKey);
  const desktopFingerprint = computePublicKeyFingerprint(options.desktopPublicKey, options.crypto);
  const pairingNonce = `pn_${bytesToHex(options.crypto.randomBytes(16))}`;

  return {
    v: MOBILE_PROTOCOL_VERSION,
    relayUrl: options.relayUrl,
    desktopDeviceId: options.desktopDeviceId,
    desktopName: options.desktopName.trim().slice(0, 64) || options.desktopDeviceId,
    desktopPubKeyB64,
    desktopFingerprint,
    pairingNonce,
    expiresAt: now + ttl,
  };
}

export function encodePairingUri(payload: PairingQrPayload): string {
  const params = new URLSearchParams({
    r: payload.relayUrl,
    d: payload.desktopDeviceId,
    n: payload.desktopName,
    k: payload.desktopPubKeyB64,
    f: payload.desktopFingerprint,
    p: payload.pairingNonce,
    e: String(payload.expiresAt),
  });
  return `${PAIRING_URI_SCHEME}?${params.toString()}`;
}

export type ParsePairingResult =
  | { readonly ok: true; readonly payload: PairingQrPayload }
  | {
      readonly ok: false;
      readonly reason: 'INVALID_SCHEME' | 'MALFORMED' | 'FINGERPRINT_MISMATCH' | 'EXPIRED';
    };

export function parsePairingUriCore(
  uri: string,
  options: { readonly nowMs?: number | undefined; readonly crypto: CryptoProvider },
): ParsePairingResult {
  if (!uri.startsWith(`${PAIRING_URI_SCHEME}?`)) {
    return { ok: false, reason: 'INVALID_SCHEME' };
  }
  const params = new URLSearchParams(uri.slice(PAIRING_URI_SCHEME.length + 1));
  const relayUrl = params.get('r') ?? '';
  const desktopDeviceId = params.get('d') ?? '';
  const desktopName = (params.get('n') ?? '').trim();
  const desktopPubKeyB64 = params.get('k') ?? '';
  const desktopFingerprint = params.get('f') ?? '';
  const pairingNonce = params.get('p') ?? '';
  const expiresAt = Number(params.get('e'));

  if (
    !/^wss?:\/\/.+/i.test(relayUrl) ||
    !isValidRelayId(desktopDeviceId) ||
    desktopName.length === 0 ||
    desktopName.length > 64 ||
    desktopPubKeyB64.length === 0 ||
    !isValidRelayId(desktopFingerprint) ||
    !isValidRelayId(pairingNonce) ||
    !Number.isFinite(expiresAt)
  ) {
    return { ok: false, reason: 'MALFORMED' };
  }

  let pubBytes: Uint8Array;
  try {
    pubBytes = fromBase64(desktopPubKeyB64);
    if (pubBytes.length !== 32) return { ok: false, reason: 'MALFORMED' };
  } catch {
    return { ok: false, reason: 'MALFORMED' };
  }

  const expectedFp = computePublicKeyFingerprint(pubBytes, options.crypto);
  if (expectedFp !== desktopFingerprint) {
    return { ok: false, reason: 'FINGERPRINT_MISMATCH' };
  }

  const now = options.nowMs ?? Date.now();
  if (now > expiresAt) {
    return { ok: false, reason: 'EXPIRED' };
  }

  return {
    ok: true,
    payload: {
      v: MOBILE_PROTOCOL_VERSION,
      relayUrl,
      desktopDeviceId,
      desktopName,
      desktopPubKeyB64,
      desktopFingerprint,
      pairingNonce,
      expiresAt,
    },
  };
}
