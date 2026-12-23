/**
 * @evowork/mobile-protocol —— 手机端 ↔ 桌面端 E2EE 通信与表单校验共享库（28 篇）。
 */
export {
  isBase64,
  isValidRelayId,
  MOBILE_PROTOCOL_VERSION,
  parseRelayWireFrame,
  type ApprovalDecidePayload,
  type ApprovalRequestedPayload,
  type ApprovalResolvedPayload,
  type AutomationSummaryView,
  type DesktopCapabilitiesPayload,
  type DeviceKind,
  type DevicePresenceStatus,
  type ExtractedFormField,
  type FormFieldSource,
  type FormFieldSpec,
  type FormFieldType,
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
  type UploadInitPayload,
  type UsageSummaryView,
} from './types.js';

export {
  computePublicKeyFingerprint,
  E2EEError,
  E2EESession,
  fromBase64,
  nodeCryptoProvider,
  toBase64,
  type AesGcmCiphertext,
  type CryptoProvider,
  type E2EESessionOptions,
  type X25519KeyPair,
} from './crypto.js';

export {
  createPairingPayload,
  DEFAULT_PAIRING_TTL_MS,
  encodePairingUri,
  PAIRING_URI_SCHEME,
  parsePairingUri,
  type CreatePairingOptions,
  type PairingQrPayload,
  type ParsePairingResult,
} from './pairing.js';

export { type MobileTransport, type TransportState } from './transport.js';

export {
  RELAY_WS_SUBPROTOCOL,
  RelayWebSocketTransport,
  type RelayWebSocketTransportOptions,
  type WebSocketFactory,
  type WebSocketLike,
} from './relay-ws-transport.js';

export { validateExtractedForm, type FormValidationResult } from './form-validator.js';
