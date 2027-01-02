/**
 * 后量子数字签名：ML-DSA-65（NIST FIPS 204 Level 3）。
 *
 * 使用纯 TypeScript 的 `@noble/post-quantum`，在 Node 22 / Node 24+ / Electron / 浏览器下行为一致，
 * 无原生编译依赖。公钥以 IETF JOSE AKP（Algorithm Key Pair）格式暴露在 `/v1/jwks`。
 */
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

import type { PublicJwk } from './jwt.js';

export const PQC_SIG_ALG = 'ML-DSA-65' as const;
export const PQC_KTY = 'AKP' as const;
export const DEFAULT_PQC_KID = 'evowork-pqc-1';

export interface PqcPublicJwk extends PublicJwk {
  readonly kty: typeof PQC_KTY;
  readonly alg: typeof PQC_SIG_ALG;
  readonly pub: string;
  readonly kid: string;
  readonly use: 'sig';
}

export interface MlDsa65KeyPair {
  readonly kid: string;
  readonly alg: typeof PQC_SIG_ALG;
  readonly publicKeyB64: string;
  readonly secretKeyB64: string;
  readonly jwk: PqcPublicJwk;
}

export interface PqcSignInput {
  readonly secretKeyB64: string;
  readonly kid: string;
}

export function generateMlDsa65KeyPair(kid: string = DEFAULT_PQC_KID): MlDsa65KeyPair {
  const { publicKey, secretKey } = ml_dsa65.keygen();
  const publicKeyB64 = Buffer.from(publicKey).toString('base64url');
  const secretKeyB64 = Buffer.from(secretKey).toString('base64url');
  return {
    kid,
    alg: PQC_SIG_ALG,
    publicKeyB64,
    secretKeyB64,
    jwk: {
      kty: PQC_KTY,
      alg: PQC_SIG_ALG,
      pub: publicKeyB64,
      kid,
      use: 'sig',
    },
  };
}

export function signMlDsa65(secretKeyB64: string, message: Uint8Array | string): string {
  const msg = typeof message === 'string' ? Buffer.from(message, 'utf8') : message;
  const sk = new Uint8Array(Buffer.from(secretKeyB64, 'base64url'));
  const sig = ml_dsa65.sign(msg, sk);
  return Buffer.from(sig).toString('base64url');
}

export function verifyMlDsa65(
  publicKeyB64: string,
  message: Uint8Array | string,
  signatureB64: string,
): boolean {
  try {
    const msg = typeof message === 'string' ? Buffer.from(message, 'utf8') : message;
    const pk = new Uint8Array(Buffer.from(publicKeyB64, 'base64url'));
    const sig = new Uint8Array(Buffer.from(signatureB64, 'base64url'));
    if (pk.length === 0 || sig.length === 0) return false;
    return ml_dsa65.verify(sig, msg, pk);
  } catch {
    return false;
  }
}

export function isPqcPublicJwk(jwk: PublicJwk | undefined): jwk is PqcPublicJwk {
  return (
    jwk !== undefined &&
    jwk.kty === PQC_KTY &&
    jwk.alg === PQC_SIG_ALG &&
    typeof jwk.pub === 'string' &&
    jwk.pub.length > 0 &&
    typeof jwk.kid === 'string' &&
    jwk.kid.length > 0
  );
}
