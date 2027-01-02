/**
 * 签名信封：`{ payloadJson, signature, kid, pqAlg?, pqSignature?, pqKid? }`。
 *
 * 采用 ES256 + ML-DSA-65 混合双签策略：
 * - 始终保留经典 ES256 `signature`（保证老客户端与存量验签逻辑向后兼容）；
 * - 提供后量子密钥时，对同一段 `payloadJson` 原文附加 NIST FIPS 204 `ML-DSA-65` 签名；
 * - 支持后量子验签的客户端同时校验两把签名，任意一把不通过即拒绝。
 *
 * **无网络、无存储。** 这里只管「这段原文是不是这把钥匙签的」，不管 payload 长什么样。
 */
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';

import type { PublicJwk } from './jwt.js';
import {
  isPqcPublicJwk,
  PQC_SIG_ALG,
  signMlDsa65,
  verifyMlDsa65,
  type PqcSignInput,
} from './pqc.js';

export interface SignedEnvelope {
  readonly payloadJson: string;
  readonly signature: string;
  readonly kid: string;
  readonly pqAlg?: typeof PQC_SIG_ALG | undefined;
  readonly pqSignature?: string | undefined;
  readonly pqKid?: string | undefined;
}

export type EnvelopeFailure = 'malformed' | 'bad-sig' | 'bad-kid';

export interface VerifyEnvelopeOptions {
  readonly publicPem?: string | undefined;
  readonly jwk?: PublicJwk | undefined;
  readonly jwks?: readonly PublicJwk[] | undefined;
  readonly pqcJwk?: PublicJwk | undefined;
  readonly pqcPublicKeyB64?: string | undefined;
  readonly requirePqc?: boolean | undefined;
}

export function signEnvelope(
  privatePem: string,
  payloadJson: string,
  kid: string,
  pqc?: PqcSignInput,
): SignedEnvelope {
  const signature = sign('sha256', Buffer.from(payloadJson, 'utf8'), {
    key: createPrivateKey(privatePem),
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  if (!pqc) return { payloadJson, signature, kid };
  const pqSignature = signMlDsa65(pqc.secretKeyB64, payloadJson);
  return {
    payloadJson,
    signature,
    kid,
    pqAlg: PQC_SIG_ALG,
    pqSignature,
    pqKid: pqc.kid,
  };
}

/**
 * 验签。`jwk.kid` 有值时必须与信封的 `kid` 相同。
 * 当信封携带后量子签名且调用方提供了后量子公钥（`pqcPublicKeyB64` / `pqcJwk` / `jwks`）时，
 * 必须同时通过经典 ES256 与 ML-DSA-65 双重验签；若 `requirePqc: true`，缺少后量子签名直接失败。
 */
export function verifyEnvelopeSignature(
  envelope: SignedEnvelope,
  options: VerifyEnvelopeOptions,
): { readonly ok: true } | { readonly ok: false; readonly reason: EnvelopeFailure } {
  if (
    typeof envelope.payloadJson !== 'string' ||
    typeof envelope.signature !== 'string' ||
    typeof envelope.kid !== 'string' ||
    envelope.payloadJson.length === 0 ||
    envelope.signature.length === 0
  ) {
    return { ok: false, reason: 'malformed' };
  }

  const hasAnyPqField =
    envelope.pqAlg !== undefined ||
    envelope.pqSignature !== undefined ||
    envelope.pqKid !== undefined;
  if (hasAnyPqField) {
    if (
      envelope.pqAlg !== PQC_SIG_ALG ||
      typeof envelope.pqSignature !== 'string' ||
      envelope.pqSignature.length === 0 ||
      typeof envelope.pqKid !== 'string' ||
      envelope.pqKid.length === 0
    ) {
      return { ok: false, reason: 'malformed' };
    }
  }

  const classicalJwk =
    options.jwk ??
    options.jwks?.find((k) => !isPqcPublicJwk(k) && k.kid === envelope.kid) ??
    options.jwks?.find((k) => !isPqcPublicJwk(k));

  if (classicalJwk?.kid !== undefined && classicalJwk.kid !== envelope.kid) {
    return { ok: false, reason: 'bad-kid' };
  }

  let key: KeyObject | undefined;
  try {
    key = options.publicPem
      ? createPublicKey(options.publicPem)
      : classicalJwk
        ? createPublicKey({ key: classicalJwk, format: 'jwk' } as Parameters<
            typeof createPublicKey
          >[0])
        : undefined;
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (!key) return { ok: false, reason: 'malformed' };

  try {
    const ok = verify(
      'sha256',
      Buffer.from(envelope.payloadJson, 'utf8'),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(envelope.signature, 'base64url'),
    );
    if (!ok) return { ok: false, reason: 'bad-sig' };
  } catch {
    return { ok: false, reason: 'bad-sig' };
  }

  // 后量子混合验签（ML-DSA-65）
  if (options.requirePqc && !hasAnyPqField) {
    return { ok: false, reason: 'bad-sig' };
  }

  const resolvedPqcJwk = isPqcPublicJwk(options.pqcJwk)
    ? options.pqcJwk
    : (options.jwks?.find((k) => isPqcPublicJwk(k) && k.kid === envelope.pqKid) ??
      options.jwks?.find((k) => isPqcPublicJwk(k)));

  const pqPub =
    options.pqcPublicKeyB64 ?? (isPqcPublicJwk(resolvedPqcJwk) ? resolvedPqcJwk.pub : undefined);

  if (hasAnyPqField) {
    if (options.pqcJwk !== undefined && !isPqcPublicJwk(options.pqcJwk)) {
      return { ok: false, reason: 'malformed' };
    }
    if (isPqcPublicJwk(resolvedPqcJwk) && resolvedPqcJwk.kid !== envelope.pqKid) {
      return { ok: false, reason: 'bad-kid' };
    }
    if (pqPub !== undefined) {
      if (!verifyMlDsa65(pqPub, envelope.payloadJson, envelope.pqSignature!)) {
        return { ok: false, reason: 'bad-sig' };
      }
    } else if (options.requirePqc) {
      return { ok: false, reason: 'bad-kid' };
    }
  }

  return { ok: true };
}

export function parseSignedEnvelope(input: unknown): SignedEnvelope | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const rec = input as Record<string, unknown>;
  const payloadJson = typeof rec.payloadJson === 'string' ? rec.payloadJson : undefined;
  const signature = typeof rec.signature === 'string' ? rec.signature : undefined;
  const kid = typeof rec.kid === 'string' ? rec.kid : undefined;
  if (!payloadJson || !signature || !kid) return undefined;

  const hasAnyPq =
    rec.pqAlg !== undefined || rec.pqSignature !== undefined || rec.pqKid !== undefined;
  if (!hasAnyPq) return { payloadJson, signature, kid };

  if (
    rec.pqAlg !== PQC_SIG_ALG ||
    typeof rec.pqSignature !== 'string' ||
    rec.pqSignature.length === 0 ||
    typeof rec.pqKid !== 'string' ||
    rec.pqKid.length === 0
  ) {
    return undefined;
  }
  return {
    payloadJson,
    signature,
    kid,
    pqAlg: PQC_SIG_ALG,
    pqSignature: rec.pqSignature,
    pqKid: rec.pqKid,
  };
}
