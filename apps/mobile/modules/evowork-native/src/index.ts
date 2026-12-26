/**
 * EvoWork 原生模块 TypeScript 桥接（连接 Swift `EvoworkNativeModule` 与 Kotlin `EvoworkNativeModule`）。
 */
import { requireOptionalNativeModule } from 'expo-modules-core';

import type { CapturedPage, ScanMode } from '../../../src/native/contracts.js';

export interface EvoworkNativeBridge {
  getScannerBackend(): 'ios_visionkit' | 'android_offline_non_gms';
  getDeviceManufacturer?(): string;
  getVendorPushToken?(): Promise<string | null>;
  ensureTempIsolation(): Promise<string>;
  scanDocument(
    mode: ScanMode,
    maxPages: number,
  ): Promise<{ readonly cancelled: boolean; readonly pages: readonly CapturedPage[] }>;
  scanQrCode?(): Promise<{ readonly cancelled: boolean; readonly data: string }>;
  startDictation(localeId?: string): Promise<{ readonly started: boolean }>;
  stopDictation(): Promise<string>;
  purgeTempFiles(uris?: readonly string[]): Promise<number>;
  addListener?(
    eventName: 'onDictationPartial' | 'onDictationFinal' | 'onDictationError',
    listener: (payload: { readonly text?: string; readonly message?: string }) => void,
  ): { remove(): void };
}

export function getEvoworkNativeModule(): EvoworkNativeBridge | null {
  return requireOptionalNativeModule<EvoworkNativeBridge>('EvoworkNative');
}
