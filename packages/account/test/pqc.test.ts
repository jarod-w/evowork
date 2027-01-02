import { describe, expect, it } from 'vitest';

import {
  generateEs256KeyPair,
  generateMlDsa65KeyPair,
  isPqcPublicJwk,
  parsePolicyPackEnvelope,
  POLICY_PACK_SCHEMA_VER,
  PQC_KTY,
  PQC_SIG_ALG,
  signMlDsa65,
  signPolicyPack,
  toJwks,
  verifyMlDsa65,
  verifyPolicyPack,
  type PolicyPackPayload,
} from '../src/index.js';

function samplePack(): PolicyPackPayload {
  return {
    schemaVer: POLICY_PACK_SCHEMA_VER,
    tenant: 'tenant-pqc',
    industrial: null,
    issuedAt: 1_760_000_000,
    expiresAt: 1_760_003_600,
    graceUntil: 1_760_086_400,
    models: { disabled: [], allowCustom: false },
    allowManagedHooksOnly: true,
    disableShare: false,
    disableSlots: false,
    forceAudit: false,
    disabledProfiles: [],
  };
}

describe('后量子 ML-DSA-65 与 ES256 混合签名', () => {
  it('ML-DSA-65 密钥生成、签名、验签及篡改检测', () => {
    const pqc = generateMlDsa65KeyPair('pqc-test-1');
    expect(pqc.alg).toBe(PQC_SIG_ALG);
    expect(isPqcPublicJwk(pqc.jwk)).toBe(true);
    expect(pqc.jwk.kty).toBe(PQC_KTY);

    const sig = signMlDsa65(pqc.secretKeyB64, 'evowork-policy-payload');
    expect(verifyMlDsa65(pqc.publicKeyB64, 'evowork-policy-payload', sig)).toBe(true);
    expect(verifyMlDsa65(pqc.publicKeyB64, 'evowork-policy-tampered', sig)).toBe(false);
    expect(verifyMlDsa65(pqc.publicKeyB64, 'evowork-policy-payload', 'invalid')).toBe(false);
  });

  it('toJwks 保持 ES256 在 keys[0] 向后兼容，并在 keys[1] 暴露 ML-DSA-65 公钥', () => {
    const es = generateEs256KeyPair('es-1');
    const pqc = generateMlDsa65KeyPair('pqc-1');
    const jwks = toJwks(es, pqc);
    expect(jwks.keys).toHaveLength(2);
    expect(jwks.keys[0]?.alg).toBe('ES256');
    expect(jwks.keys[0]?.kid).toBe('es-1');
    expect(isPqcPublicJwk(jwks.keys[1])).toBe(true);
    expect(jwks.keys[1]?.kid).toBe('pqc-1');
  });

  it('混合双签策略包：双签通过、篡改任意一把签名失败、老客户端单验 ES256 仍兼容', () => {
    const es = generateEs256KeyPair('es-1');
    const pqc = generateMlDsa65KeyPair('pqc-1');
    const otherPqc = generateMlDsa65KeyPair('pqc-1');
    const jwks = toJwks(es, pqc);

    const envelope = signPolicyPack(es.privatePem, samplePack(), es.kid, {
      secretKeyB64: pqc.secretKeyB64,
      kid: pqc.kid,
    });
    expect(envelope.pqAlg).toBe('ML-DSA-65');
    expect(envelope.pqKid).toBe('pqc-1');
    expect(envelope.pqSignature).toBeTruthy();

    // 往返解析保留 PQC 字段
    const parsed = parsePolicyPackEnvelope(JSON.parse(JSON.stringify(envelope)));
    expect(parsed).toEqual(envelope);

    // 新客户端传入完整 jwks + requirePqc：双重验签通过
    expect(verifyPolicyPack(envelope, { jwks: jwks.keys, requirePqc: true }).ok).toBe(true);

    // 篡改后量子签名 → 必须拒签
    const badPq = { ...envelope, pqSignature: envelope.pqSignature!.slice(0, -4) + 'AAAA' };
    expect(verifyPolicyPack(badPq, { jwks: jwks.keys })).toEqual({ ok: false, reason: 'bad-sig' });

    // 后量子公钥不匹配 → 必须拒签
    expect(verifyPolicyPack(envelope, { jwk: es.jwk, pqcJwk: otherPqc.jwk })).toEqual({
      ok: false,
      reason: 'bad-sig',
    });

    // 经典 ES256 签名被篡改（即使 ML-DSA-65 合法）→ 必须拒签
    const badEs = { ...envelope, signature: envelope.signature.slice(0, -4) + 'AAAA' };
    expect(verifyPolicyPack(badEs, { jwks: jwks.keys })).toEqual({ ok: false, reason: 'bad-sig' });

    // 老客户端仅持有 ES256 公钥 → 向后兼容通过
    expect(verifyPolicyPack(envelope, { jwk: es.jwk }).ok).toBe(true);

    // 强制后量子模式拒绝纯经典 ES256 信封
    const classicalOnly = signPolicyPack(es.privatePem, samplePack(), es.kid);
    expect(verifyPolicyPack(classicalOnly, { jwks: jwks.keys, requirePqc: true })).toEqual({
      ok: false,
      reason: 'bad-sig',
    });
  });
});
