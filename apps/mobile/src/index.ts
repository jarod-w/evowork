/**
 * @evowork/mobile —— EvoWork 手机端核心模块（iOS & Android · React Native + Expo Prebuild）。
 */
export {
  MobileClient,
  type MobileClientOptions,
  type PairedDesktop,
  type PairWithQrResult,
} from './client/mobile-client.js';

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
