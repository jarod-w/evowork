/**
 * iOS & Android 生产级原生能力适配器（实现 `contracts.ts` 的 5 个接口）。
 *
 * 严格遵循 28 篇 §3.2 / M-Q2 / M-R4：
 *   1. `SecureVaultAdapter`：基于 `expo-secure-store`（iOS `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`，不进 iCloud；Android Keystore，禁用云备份）；
 *   2. `DocumentScannerAdapter`：桥接 `EvoworkNative`（iOS `VisionKit` / Android 无 GMS 离线扫描）；
 *   3. `PhotoPickerAdapter`：基于 `expo-image-picker`（iOS `PHPicker` / Android 系统 `Photo Picker`）
 *      + `expo-image-manipulator` 重新编码 JPEG 彻底剥离 GPS EXIF，仅存私有临时目录；
 *   4. `VoiceDictationAdapter`：桥接 `EvoworkNative` 系统原生听写（iOS `SFSpeechRecognizer` / Android `SpeechRecognizer`）；
 *   5. `TempFileJanitor`：上传完成、取消、退后台或登出时立即销毁所有私有临时照片文件。
 */
import { Camera } from 'expo-camera';
import * as ExpoCrypto from 'expo-crypto';
import { File as ExpoFile } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { bytesToHex, type CryptoProvider } from '@evowork/mobile-protocol/client';

import { getEvoworkNativeModule } from '../../modules/evowork-native/src/index.js';
import type {
  CapturedPage,
  DocumentScannerAdapter,
  MobilePlatform,
  PhotoPickerAdapter,
  ScanMode,
  SecureVaultAdapter,
  TempFileJanitor,
  VoiceDictationAdapter,
} from './contracts.js';
import { createHermesCryptoProvider } from './hermes-crypto.js';

export function detectMobilePlatform(): MobilePlatform {
  return Platform.OS === 'ios' ? 'ios' : 'android';
}

export function createExpoCryptoProvider(): CryptoProvider {
  return createHermesCryptoProvider({
    randomBytes: (length) => ExpoCrypto.getRandomBytes(length),
  });
}

/**
 * 1. 安全密钥库：iOS Keychain (ThisDeviceOnly) / Android Keystore (allowBackup=false)。
 */
export function createSecureVaultAdapter(): SecureVaultAdapter {
  const storeOptions: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  };
  return {
    async getItem(key: string): Promise<string | undefined> {
      const value = await SecureStore.getItemAsync(key, storeOptions);
      return value ?? undefined;
    },
    async setItem(key: string, value: string): Promise<void> {
      await SecureStore.setItemAsync(key, value, storeOptions);
    },
    async deleteItem(key: string): Promise<void> {
      await SecureStore.deleteItemAsync(key, storeOptions);
    },
  };
}

/**
 * 2. 双端文档扫单适配器：iOS `VisionKit` / Android 无 GMS 离线扫单。
 */
export function createDocumentScannerAdapter(): DocumentScannerAdapter {
  const isIos = Platform.OS === 'ios';
  return {
    backend: isIos ? 'ios_visionkit' : 'android_offline_non_gms',
    async checkPermission() {
      const perm = await Camera.getCameraPermissionsAsync();
      if (perm.granted) return 'granted';
      return perm.canAskAgain ? 'undetermined' : 'denied';
    },
    async requestPermission() {
      const perm = await Camera.requestCameraPermissionsAsync();
      return perm.granted ? 'granted' : 'denied';
    },
    async capture(options: { readonly mode: ScanMode; readonly maxPages?: number }) {
      const nativeMod = getEvoworkNativeModule();
      if (!nativeMod) {
        throw new Error('EVOWORK_NATIVE_MODULE_UNAVAILABLE');
      }
      await nativeMod.ensureTempIsolation();
      return nativeMod.scanDocument(options.mode, Math.min(options.maxPages ?? 9, 9));
    },
  };
}

/**
 * 3. 双端系统相册选图适配器：iOS `PHPicker` / Android `Photo Picker`，
 *    不申请全量相册权限；选中后通过 `ImageManipulator` 重编码为纯净 JPEG 彻底剥离 GPS EXIF。
 */
export function createPhotoPickerAdapter(crypto: CryptoProvider): PhotoPickerAdapter {
  const isIos = Platform.OS === 'ios';
  return {
    backend: isIos ? 'ios_phpicker' : 'android_photo_picker',
    async pick(options?: { readonly maxSelection?: number }) {
      const limit = Math.max(1, Math.min(options?.maxSelection ?? 9, 9));
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: limit,
        orderedSelection: true,
        exif: false,
        quality: 0.9,
      });

      if (result.canceled || result.assets.length === 0) {
        return { cancelled: true, pages: [] };
      }

      const pages: CapturedPage[] = [];
      const capturedAt = new Date().toISOString();

      for (const asset of result.assets.slice(0, limit)) {
        // 强制经 ImageManipulator 重编码以彻底剥离任何残留 GPS EXIF，仅存私有临时目录
        const sanitized = await ImageManipulator.manipulateAsync(
          asset.uri,
          asset.width > 2200 ? [{ resize: { width: 2200 } }] : [],
          { compress: 0.86, format: ImageManipulator.SaveFormat.JPEG },
        );
        const bytes = await readTempUriBytes(sanitized.uri);
        const sha256Hex = bytesToHex(crypto.sha256(bytes));
        pages.push({
          tempUri: sanitized.uri,
          mimeType: 'image/jpeg',
          width: sanitized.width,
          height: sanitized.height,
          byteSize: bytes.byteLength,
          sha256Hex,
          mode: 'photo',
          capturedAt,
          savedToSystemGallery: false,
          gpsExifStripped: true,
        });
      }

      return { cancelled: false, pages };
    },
  };
}

/**
 * 4. 系统原生语音听写适配器（M-Q6）：iOS `SFSpeechRecognizer` / Android `SpeechRecognizer`。
 */
export function createVoiceDictationAdapter(): VoiceDictationAdapter {
  const isIos = Platform.OS === 'ios';
  let subPartial: { remove(): void } | undefined;
  let subFinal: { remove(): void } | undefined;

  const clearListeners = (): void => {
    subPartial?.remove();
    subPartial = undefined;
    subFinal?.remove();
    subFinal = undefined;
  };

  return {
    backend: isIos ? 'ios_speech' : 'android_speech',
    async isAvailable() {
      return getEvoworkNativeModule() !== null;
    },
    async start(onPartialText: (text: string) => void) {
      const nativeMod = getEvoworkNativeModule();
      if (!nativeMod) {
        throw new Error('EVOWORK_NATIVE_DICTATION_UNAVAILABLE');
      }
      clearListeners();
      subPartial = nativeMod.addListener?.('onDictationPartial', (evt) => {
        if (evt.text) onPartialText(evt.text);
      });
      subFinal = nativeMod.addListener?.('onDictationFinal', (evt) => {
        if (evt.text) onPartialText(evt.text);
      });
      await nativeMod.startDictation('zh-CN');
    },
    async stop() {
      const nativeMod = getEvoworkNativeModule();
      clearListeners();
      if (!nativeMod) return '';
      return nativeMod.stopDictation();
    },
    async cancel() {
      const nativeMod = getEvoworkNativeModule();
      clearListeners();
      if (!nativeMod) return;
      await nativeMod.stopDictation();
    },
  };
}

/**
 * 5. 零文件留存清理器：上传结束、取消、退后台或登出时立即清空私有临时扫描文件。
 */
export function createTempFileJanitor(): TempFileJanitor {
  return {
    async purge(uris: readonly string[]) {
      const nativeMod = getEvoworkNativeModule();
      if (nativeMod) {
        await nativeMod.purgeTempFiles(uris);
      }
      for (const uri of uris) {
        try {
          const f = new ExpoFile(uri);
          if (f.exists) f.delete();
        } catch {
          /* 已清理或不存在 */
        }
      }
    },
    async purgeAll() {
      const nativeMod = getEvoworkNativeModule();
      if (nativeMod) {
        await nativeMod.purgeTempFiles();
      }
    },
  };
}

/**
 * 读取私有临时图片文件的原始字节供分片加密上传（不落盘明文缓存）。
 */
export async function readTempUriBytes(uri: string): Promise<Uint8Array> {
  const buf = await new ExpoFile(uri).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Android 无 GMS 纯离线 ZXing 二维码扫描（用于华为/鸿蒙等无 ML Kit 机型扫码配对）。
 */
export async function scanQrCodeOfflineNonGms(): Promise<{
  readonly cancelled: boolean;
  readonly data: string;
}> {
  const nativeMod = getEvoworkNativeModule();
  if (!nativeMod?.scanQrCode) {
    throw new Error('OFFLINE_QR_SCANNER_UNAVAILABLE');
  }
  return nativeMod.scanQrCode();
}
