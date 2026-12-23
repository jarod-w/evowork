/**
 * iOS & Android 原生能力抽象契约（28 篇 §3.2 / M-D2）。
 *
 * 每个接口在 iOS 与 Android 分别由原生模块实现：
 *   - `SecureVaultAdapter`：iOS Keychain（ThisDeviceOnly，不进 iCloud）/ Android Keystore（禁止云备份）
 *   - `DocumentScannerAdapter`：iOS `VisionKit` / Android **无 GMS 离线边缘检测与透视矫正**
 *   - `PhotoPickerAdapter`：iOS `PHPickerViewController` / Android 系统 `Photo Picker`（不申请全量相册权限）
 *   - `VoiceDictationAdapter`：iOS `SFSpeechRecognizer` / Android `SpeechRecognizer`（M-Q6）
 *   - `TempFileJanitor`：零文件留存守护，上传完成/取消/退后台即清除私有临时目录
 */

export type MobilePlatform = 'ios' | 'android';
export type ScanMode = 'document' | 'receipt' | 'card' | 'photo';

export interface SecureVaultAdapter {
  getItem(key: string): Promise<string | undefined>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

export interface CapturedPage {
  /** 仅指向 App 私有临时目录（iOS NSTemporaryDirectory 排除备份 / Android cacheDir） */
  readonly tempUri: string;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly width: number;
  readonly height: number;
  readonly byteSize: number;
  readonly sha256Hex: string;
  readonly mode: ScanMode;
  /** 已剥离 GPS 等敏感 EXIF，仅保留拍摄时间（ISO 8601） */
  readonly capturedAt?: string | undefined;
  /** 硬保证：从未写入系统相册 */
  readonly savedToSystemGallery: false;
  /** 硬保证：已移除 GPS 定位元数据 */
  readonly gpsExifStripped: true;
}

export interface DocumentScannerAdapter {
  readonly backend: 'ios_visionkit' | 'android_offline_non_gms';
  checkPermission(): Promise<'granted' | 'denied' | 'undetermined'>;
  requestPermission(): Promise<'granted' | 'denied'>;
  /** 调起扫单相机，支持连拍多页（上限 9 页），绝不写入系统相册 */
  capture(options: { readonly mode: ScanMode; readonly maxPages?: number }): Promise<{
    readonly cancelled: boolean;
    readonly pages: readonly CapturedPage[];
  }>;
}

export interface PhotoPickerAdapter {
  readonly backend: 'ios_phpicker' | 'android_photo_picker';
  /** 仅获取用户显式选中的照片（最多 9 张），按选中顺序返回并自动剥离 GPS EXIF */
  pick(options?: { readonly maxSelection?: number }): Promise<{
    readonly cancelled: boolean;
    readonly pages: readonly CapturedPage[];
  }>;
}

export interface VoiceDictationAdapter {
  readonly backend: 'ios_speech' | 'android_speech';
  isAvailable(): Promise<boolean>;
  start(onPartialText: (text: string) => void): Promise<void>;
  stop(): Promise<string>;
  cancel(): Promise<void>;
}

export interface TempFileJanitor {
  /** 立即销毁指定临时文件（上传完成、用户取消或任务提交后调用） */
  purge(uris: readonly string[]): Promise<void>;
  /** App 退后台超期或登出时清空整个私有临时扫描目录 */
  purgeAll(): Promise<void>;
}
