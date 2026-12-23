/**
 * @evowork/relay —— 手机端 ↔ 桌面端无状态 E2EE WebSocket 中继服务（28 篇 / D13）。
 */
export {
  createRelayServer,
  listenRelayServer,
  RELAY_SUBPROTOCOL,
  type RelayServerHandle,
  type RelayServerOptions,
} from './http.js';
export {
  ALLOWED_PUSH_EVENT_TYPES,
  MobilePushGateway,
  sanitizePushTitle,
  type PushDispatcher,
  type PushEventType,
  type PushPlatform,
  type PushProviderKind,
  type RegisteredPushTarget,
  type SanitizedPushPayload,
} from './push.js';
export {
  createApnsDispatcher,
  createFcmDispatcher,
  createMultiProviderPushDispatcher,
  createPushDispatcherFromEnv,
  createVendorPushDispatcher,
  formatSanitizedPushAlert,
  signApnsJwt,
  signGoogleServiceJwt,
  type ApnsDispatcherConfig,
  type FcmDispatcherConfig,
  type VendorPushEndpointConfig,
} from './push-dispatchers.js';
export {
  RELAY_CLOSE_REPLACED,
  RELAY_CLOSE_REVOKED,
  RELAY_EXTRA_FIELDS,
  RelayHub,
  type ConnectedDevice,
  type RelayHubOptions,
} from './relay.js';
export {
  rejectUpgrade,
  upgradeWebSocket,
  WsConnection,
  type WsConnectionOptions,
} from './ws-server.js';
