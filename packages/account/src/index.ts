/**
 * @evowork/account —— 账号协议（11 §5.3）。
 *
 * **无网络、无存储、无 Electron。** 签发在 identity，验签在 gateway，PKCE 在桌面主进程。
 */
export {
  ACCESS_CLAIM_KEYS,
  DATA_SCOPES,
  OPS_ROLES,
  type DataScope,
  type OpsClaims,
  ACCESS_TTL_SEC,
  CLOCK_SKEW_SEC,
  isRole,
  parseAccessClaims,
  QUOTA_CLASSES,
  REFRESH_TTL_SEC,
  ROLES,
  type AccessClaimKey,
  type AccessClaims,
  type QuotaClass,
  type Role,
} from './claims.js';
export {
  checkEs256PublicPem,
  DEFAULT_KID,
  generateEs256KeyPair,
  JWT_ALG,
  JWT_TYP,
  signAccessToken,
  signOpsToken,
  verifyResourceToken,
  type AccessResource,
  toJwks,
  verifyAccessToken,
  type Es256KeyPair,
  type Es256PemCheck,
  type Es256PemProblem,
  type Jwks,
  type JwtHeader,
  type PublicJwk,
  type VerifyFailure,
  type VerifyOptions,
  type VerifyResult,
} from './jwt.js';
export {
  codeChallengeS256,
  generateCodeVerifier,
  timingSafeEqual,
  verifyCodeChallenge,
} from './pkce.js';
export {
  METERING_KEYS,
  meteringDayUtc,
  parseMeteringDay,
  type MeteringDay,
  type MeteringKey,
} from './metering.js';
export { bearer, jwtAuth, type Authenticate, type JwtAuthOptions } from './auth.js';
export {
  parseSignedEnvelope,
  signEnvelope,
  verifyEnvelopeSignature,
  type EnvelopeFailure,
  type SignedEnvelope,
  type VerifyEnvelopeOptions,
} from './envelope.js';
export {
  DEFAULT_PQC_KID,
  generateMlDsa65KeyPair,
  isPqcPublicJwk,
  PQC_KTY,
  PQC_SIG_ALG,
  signMlDsa65,
  verifyMlDsa65,
  type MlDsa65KeyPair,
  type PqcPublicJwk,
  type PqcSignInput,
} from './pqc.js';
export {
  encodePolicyPackPayload,
  evaluatePolicyPack,
  parsePolicyPackEnvelope,
  parsePolicyPackPayload,
  POLICY_EXPIRED_COPY,
  POLICY_EXPIRING_COPY,
  POLICY_PACK_ALG,
  POLICY_PACK_SCHEMA_VER,
  policyPackToRequirementsToml,
  signPolicyPack,
  verifyPolicyPack,
  type PolicyPackEnvelope,
  type PolicyPackModels,
  type PolicyPackPayload,
  type PolicyPackSensitive,
  type PolicyPackStatusKind,
  type VerifyPackFailure,
  type VerifyPackResult,
} from './policy-pack.js';
export {
  acceptsEventStream,
  extractResponsesError,
  formatResponsesFailedSse,
  isResponsesContextOverflow,
  mapResponsesHttpError,
  OPENAI_BASE_URL,
  openAiResponsesBody,
  parseResponsesErrorBody,
  RESPONSES_UPSTREAM_DISCONNECTED_CODE,
  type ResponsesErrorDetail,
} from './responses.js';
export type {
  EnterpriseLicensePayload,
  EnterpriseLicenseEnvelope,
  PolicyPackIndustrialExt,
} from './industrial.js';
export * from './credits.js';

export { chatToolName, type KernelToolName } from './hosted-tools.js';
