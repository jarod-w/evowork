/**
 * React Native (Hermes) 原生 E2EE 密码原语实现（28 篇 §2 / M-Q2）。
 *
 * 硬约束：零 `node:*`、零 Node `Buffer`，与桌面端 `nodeCryptoProvider`
 * 在 X25519、HKDF-SHA256、AES-256-GCM、SHA-256 上 100% 字节级互通。
 */
import { gcm } from '@noble/ciphers/aes';
import { x25519 } from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2';

import type { CryptoProvider, X25519KeyPair } from '@evowork/mobile-protocol/client';

export interface HermesCryptoOptions {
  /** 在 React Native / Expo 环境可注入 `expo-crypto` 的 `getRandomBytes` */
  readonly randomBytes?: ((length: number) => Uint8Array) | undefined;
}

function defaultRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(out);
    return out;
  }
  throw new Error('SECURE_RANDOM_UNAVAILABLE');
}

export function createHermesCryptoProvider(options?: HermesCryptoOptions): CryptoProvider {
  const randomBytes = options?.randomBytes ?? defaultRandomBytes;

  return {
    generateX25519KeyPair(): X25519KeyPair {
      const privateKey = randomBytes(32);
      const publicKey = x25519.getPublicKey(privateKey);
      return { publicKey, privateKey };
    },

    x25519SharedSecret(privateKey: Uint8Array, peerPublicKey: Uint8Array): Uint8Array {
      return x25519.getSharedSecret(privateKey, peerPublicKey);
    },

    hkdfSha256(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array {
      return hkdf(nobleSha256, ikm, salt, info, length);
    },

    aes256GcmEncrypt(
      key: Uint8Array,
      nonce: Uint8Array,
      plaintext: Uint8Array,
      aad: Uint8Array,
    ): Uint8Array {
      return gcm(key, nonce, aad).encrypt(plaintext);
    },

    aes256GcmDecrypt(
      key: Uint8Array,
      nonce: Uint8Array,
      ciphertextWithTag: Uint8Array,
      aad: Uint8Array,
    ): Uint8Array {
      return gcm(key, nonce, aad).decrypt(ciphertextWithTag);
    },

    sha256(data: Uint8Array): Uint8Array {
      return nobleSha256(data);
    },

    randomBytes,
  };
}

export const hermesCryptoProvider: CryptoProvider = createHermesCryptoProvider();
