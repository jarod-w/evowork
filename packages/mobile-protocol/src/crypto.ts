/**
 * Node 22 原生 `node:crypto` 实现的 `CryptoProvider`（供桌面宿主与服务端/测试使用）。
 * React Native 客户端请改从 `@evowork/mobile-protocol/client` 导入，避免引入 `node:crypto`。
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes as nodeRandomBytes,
} from 'node:crypto';

import {
  computePublicKeyFingerprint as coreComputeFingerprint,
  E2EE_GCM_NONCE_BYTES,
  E2EE_GCM_TAG_BYTES,
  E2EE_KEY_BYTES,
  E2EEError,
  E2EESession as CoreE2EESession,
  type CryptoProvider,
  type E2EESessionOptions as CoreE2EESessionOptions,
  type X25519KeyPair,
} from './crypto-core.js';

const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

export const nodeCryptoProvider: CryptoProvider = {
  generateX25519KeyPair(): X25519KeyPair {
    const { publicKey, privateKey } = generateKeyPairSync('x25519');
    const spki = publicKey.export({ type: 'spki', format: 'der' });
    const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' });
    return {
      publicKey: new Uint8Array(spki.subarray(spki.length - E2EE_KEY_BYTES)),
      privateKey: new Uint8Array(pkcs8.subarray(pkcs8.length - E2EE_KEY_BYTES)),
    };
  },

  x25519SharedSecret(privateKey: Uint8Array, peerPublicKey: Uint8Array): Uint8Array {
    if (privateKey.length !== E2EE_KEY_BYTES || peerPublicKey.length !== E2EE_KEY_BYTES) {
      throw new E2EEError('INVALID_KEY', 'X25519 key must be 32 bytes');
    }
    const privObj = createPrivateKey({
      key: Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(privateKey)]),
      format: 'der',
      type: 'pkcs8',
    });
    const pubObj = createPublicKey({
      key: Buffer.concat([X25519_SPKI_PREFIX, Buffer.from(peerPublicKey)]),
      format: 'der',
      type: 'spki',
    });
    return new Uint8Array(diffieHellman({ privateKey: privObj, publicKey: pubObj }));
  },

  hkdfSha256(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array {
    return new Uint8Array(hkdfSync('sha256', ikm, salt, info, length));
  },

  aes256GcmEncrypt(
    key: Uint8Array,
    nonce: Uint8Array,
    plaintext: Uint8Array,
    aad: Uint8Array,
  ): Uint8Array {
    if (key.length !== E2EE_KEY_BYTES) {
      throw new E2EEError('INVALID_KEY', 'AES-256 key must be 32 bytes');
    }
    if (nonce.length !== E2EE_GCM_NONCE_BYTES) {
      throw new E2EEError('INVALID_KEY', 'AES-GCM nonce must be 12 bytes');
    }
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(aad);
    const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return new Uint8Array(Buffer.concat([enc, tag]));
  },

  aes256GcmDecrypt(
    key: Uint8Array,
    nonce: Uint8Array,
    ciphertextWithTag: Uint8Array,
    aad: Uint8Array,
  ): Uint8Array {
    if (key.length !== E2EE_KEY_BYTES) {
      throw new E2EEError('INVALID_KEY', 'AES-256 key must be 32 bytes');
    }
    if (nonce.length !== E2EE_GCM_NONCE_BYTES || ciphertextWithTag.length < E2EE_GCM_TAG_BYTES) {
      throw new E2EEError('AUTH_FAILED', 'Malformed ciphertext or nonce');
    }
    const body = ciphertextWithTag.subarray(0, ciphertextWithTag.length - E2EE_GCM_TAG_BYTES);
    const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - E2EE_GCM_TAG_BYTES);
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, nonce);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const dec = Buffer.concat([decipher.update(body), decipher.final()]);
      return new Uint8Array(dec);
    } catch {
      throw new E2EEError('AUTH_FAILED', 'AEAD authentication failed');
    }
  },

  sha256(data: Uint8Array): Uint8Array {
    return new Uint8Array(createHash('sha256').update(data).digest());
  },

  randomBytes(length: number): Uint8Array {
    return new Uint8Array(nodeRandomBytes(length));
  },
};

export interface E2EESessionOptions extends Omit<CoreE2EESessionOptions, 'crypto'> {
  readonly crypto?: CryptoProvider | undefined;
}

export class E2EESession extends CoreE2EESession {
  constructor(options: E2EESessionOptions) {
    super({ ...options, crypto: options.crypto ?? nodeCryptoProvider });
  }
}

export function computePublicKeyFingerprint(
  publicKey: Uint8Array,
  crypto: CryptoProvider = nodeCryptoProvider,
): string {
  return coreComputeFingerprint(publicKey, crypto);
}

export {
  E2EE_GCM_NONCE_BYTES,
  E2EE_GCM_TAG_BYTES,
  E2EE_KEY_BYTES,
  E2EEError,
  type AesGcmCiphertext,
  type CryptoProvider,
  type X25519KeyPair,
} from './crypto-core.js';
export { bytesToHex, bytesToUtf8, fromBase64, toBase64, utf8ToBytes } from './bytes.js';
