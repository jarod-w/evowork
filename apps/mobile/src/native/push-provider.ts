/**
 * Android 推送通道厂商识别（28 篇 §8 / M-Q8 / Phase 1.5）。
 * 纯 TypeScript、零 `node:*`、零 `Buffer`（Hermes 安全且可脱离真机单测）。
 */
export type AndroidPushProvider = 'fcm' | 'huawei' | 'xiaomi' | 'oppo' | 'vivo';

export function detectAndroidPushProvider(manufacturer: string): AndroidPushProvider {
  const m = manufacturer.trim().toLowerCase();
  if (m.includes('huawei') || m.includes('honor')) return 'huawei';
  if (m.includes('xiaomi') || m.includes('redmi') || m.includes('poco')) return 'xiaomi';
  if (m.includes('oppo') || m.includes('oneplus') || m.includes('realme')) return 'oppo';
  if (m.includes('vivo') || m.includes('iqoo')) return 'vivo';
  return 'fcm';
}
