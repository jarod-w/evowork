/**
 * @evowork/mobile —— EvoWork 手机端核心模块（iOS & Android · React Native + Expo Prebuild）。
 */
export {
  DEFAULT_CLOUD_IDENTITY_ORIGIN,
  IDENTITY_ORIGIN_STORAGE_KEY,
  normalizeIdentityOrigin,
  resolveInitialIdentityOrigin,
  type NormalizeOriginResult,
} from './auth/identity-origin.js';

export {
  fromBase64Url,
  MobileAuthSession,
  parseJwtClaimsUnsafe,
  toBase64Url,
  type MobileAuthSessionOptions,
  type PkceAuthorizationRequest,
  type StoredAuthSession,
} from './auth/mobile-auth.js';

export {
  MobileClient,
  type MobileClientOptions,
  type PairedDesktop,
  type PairWithQrResult,
} from './client/mobile-client.js';

export {
  filterMobileTasks,
  HOME_SUGGESTIONS,
  MAX_STAGED_PHOTOS,
  MobileAppStore,
  sortMobileTasks,
  type ActiveFormSession,
  type FormStage,
  type MobileAppState,
  type MobileAppStoreOptions,
  type MobileScreen,
  type MobileTab,
  type Phase1Screen,
  type TaskListFilter,
} from './state/mobile-store.js';

export { MOBILE_DARK_THEME, MOBILE_LIGHT_THEME, type MobileTheme } from './ui/theme.js';

export {
  buildConfirmScreenModel,
  buildFormScreenModel,
  buildHomeScreenModel,
  buildMeScreenModel,
  buildTabBarModel,
  buildTasksScreenModel,
  FIELD_SOURCE_LABEL,
  RECOGNITION_ROUTE_NOTICE,
  TASK_STATUS_LABEL,
  type TabBarItemModel,
} from './ui/screen-models.js';

export { detectAndroidPushProvider, type AndroidPushProvider } from './native/push-provider.js';

export {
  createHermesCryptoProvider,
  hermesCryptoProvider,
  type HermesCryptoOptions,
} from './native/hermes-crypto.js';

export type {
  CapturedPage,
  DocumentScannerAdapter,
  MobilePlatform,
  PhotoPickerAdapter,
  ScanMode,
  SecureVaultAdapter,
  TempFileJanitor,
  VoiceDictationAdapter,
} from './native/contracts.js';
