/**
 * `@evowork/mobile-protocol/client` —— React Native (Hermes) / 浏览器安全入口。
 *
 * 硬约束：本入口及其全部传递依赖**不含任何 `node:*` 内置模块或 Node `Buffer`**，
 * 可直接由 Metro 打包进 iOS / Android 应用。
 */
export {
  isBase64,
  isValidRelayId,
  MOBILE_PROTOCOL_VERSION,
  parseRelayWireFrame,
  type ApprovalDecidePayload,
  type ApprovalRequestedPayload,
  type ApprovalResolvedPayload,
  type ArtifactPreviewBody,
  type ArtifactPreviewPayload,
  type ArtifactPreviewResult,
  type ArtifactShareResult,
  type AutomationSummaryView,
  type DesktopCapabilitiesPayload,
  type DeviceKind,
  type DevicePresenceStatus,
  type ExtractedFormField,
  type FormCropPayload,
  type FormCropResult,
  type FormExtractPayload,
  type FormExtractResult,
  type FormFieldSource,
  type FormFieldSpec,
  type FormFieldType,
  type FormSubmitPayload,
  type FormSubmitResult,
  type FormTargetSpec,
  type FormValidationIssue,
  type FormValidationRule,
  type InboxActionKind,
  type InboxActPayload,
  type InboxEventKind,
  type InboxItemView,
  type MobileApprovalDecision,
  type MobileApprovalPolicy,
  type MobileHelloPayload,
  type MobileRpcEvent,
  type MobileRpcMessage,
  type MobileRpcMethod,
  type MobileRpcRequest,
  type MobileRpcResponse,
  type MobileTaskStatus,
  type MobileTaskSummaryView,
  type NormalizedBBox,
  type RecognitionRoute,
  type RelayEnvelopeFrame,
  type RelayErrorCode,
  type RelayErrorFrame,
  type RelayPairAckFrame,
  type RelayPairFrame,
  type RelayPingFrame,
  type RelayPongFrame,
  type RelayPresenceFrame,
  type RelayWireFrame,
  type SkillFormTemplate,
  type TaskDetailEntry,
  type TaskDetailView,
  type TaskStartPayload,
  type UploadChunkPayload,
  type UploadChunkResult,
  type UploadInitPayload,
  type UploadInitResult,
  type UsageSummaryView,
} from './types.js';

export { bytesToHex, bytesToUtf8, fromBase64, toBase64, utf8ToBytes } from './bytes.js';

export {
  computePublicKeyFingerprint,
  E2EE_GCM_NONCE_BYTES,
  E2EE_GCM_TAG_BYTES,
  E2EE_KEY_BYTES,
  E2EEError,
  E2EESession,
  type AesGcmCiphertext,
  type CryptoProvider,
  type E2EESessionOptions,
  type X25519KeyPair,
} from './crypto-core.js';

export {
  createPairingPayloadCore,
  DEFAULT_PAIRING_TTL_MS,
  encodePairingUri,
  PAIRING_URI_SCHEME,
  parsePairingUriCore,
  type CreatePairingOptions,
  type PairingQrPayload,
  type ParsePairingResult,
} from './pairing-core.js';

export { type MobileTransport, type TransportState } from './transport.js';

export {
  RELAY_WS_SUBPROTOCOL,
  RelayWebSocketTransport,
  type RelayWebSocketTransportOptions,
  type WebSocketFactory,
  type WebSocketLike,
} from './relay-ws-transport.js';

export { validateExtractedForm, type FormValidationResult } from './form-validator.js';

export {
  BUILTIN_SAMPLE_FORMS,
  parseSkillFormTemplate,
  SAMPLE_SUPPLIER_CARD_FORM,
  SAMPLE_TRAVEL_EXPENSE_FORM,
} from './sample-forms.js';
