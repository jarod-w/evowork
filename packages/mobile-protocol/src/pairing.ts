/**
 * Node 默认配对二维码助手（自动绑定 `nodeCryptoProvider`）。
 */
import { nodeCryptoProvider, type CryptoProvider } from './crypto.js';
import {
  createPairingPayloadCore,
  DEFAULT_PAIRING_TTL_MS,
  encodePairingUri,
  PAIRING_URI_SCHEME,
  parsePairingUriCore,
  type CreatePairingOptions as CoreCreatePairingOptions,
  type PairingQrPayload,
  type ParsePairingResult,
} from './pairing-core.js';

export interface CreatePairingOptions extends Omit<CoreCreatePairingOptions, 'crypto'> {
  readonly crypto?: CryptoProvider | undefined;
}

export function createPairingPayload(options: CreatePairingOptions): PairingQrPayload {
  return createPairingPayloadCore({ ...options, crypto: options.crypto ?? nodeCryptoProvider });
}

export function parsePairingUri(
  uri: string,
  options?: { readonly nowMs?: number | undefined; readonly crypto?: CryptoProvider | undefined },
): ParsePairingResult {
  return parsePairingUriCore(uri, {
    nowMs: options?.nowMs,
    crypto: options?.crypto ?? nodeCryptoProvider,
  });
}

export {
  DEFAULT_PAIRING_TTL_MS,
  encodePairingUri,
  PAIRING_URI_SCHEME,
  type PairingQrPayload,
  type ParsePairingResult,
};
