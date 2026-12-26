/**
 * 移动端原生推送注册与点击深链桥接（28 篇 §8 / Phase 1 + Phase 1.5）。
 *
 * 严格遵循最小暴露原则：通知点击后仅按 `{ eventType, taskId }` 跳转到对应页面，
 * 再通过 E2EE 长连向电脑实时拉取详情。
 */
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { getEvoworkNativeModule } from '../../modules/evowork-native/src/index.js';
import type { MobileClient } from '../client/mobile-client.js';
import { detectAndroidPushProvider, type AndroidPushProvider } from './push-provider.js';

export { detectAndroidPushProvider, type AndroidPushProvider };

export interface NotificationDeepLinkTarget {
  readonly eventType: string;
  readonly taskId?: string | undefined;
}

export function configureForegroundNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

/**
 * 申请通知权限并向 Relay 注册本机原生推送 Token：
 *   - iOS：使用 APNs 原生 device push token；
 *   - Android：优先读取国产厂商通道 token（华为/小米/OPPO/vivo），若未集成厂商 SDK 则回退 FCM。
 */
export async function registerNativePushWithRelay(options: {
  readonly client: MobileClient;
  readonly relayWsUrl: string;
  readonly androidProvider?: AndroidPushProvider | undefined;
}): Promise<boolean> {
  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  if (status !== 'granted') return false;

  try {
    if (Platform.OS === 'ios') {
      const devicePush = await Notifications.getDevicePushTokenAsync();
      const rawToken = typeof devicePush.data === 'string' ? devicePush.data : '';
      if (rawToken.length < 8) return false;
      return options.client.registerPushToken(options.relayWsUrl, 'apns', rawToken);
    }

    const nativeMod = getEvoworkNativeModule();
    const detected =
      options.androidProvider ??
      detectAndroidPushProvider(nativeMod?.getDeviceManufacturer?.() ?? '');

    if (detected !== 'fcm' && nativeMod?.getVendorPushToken) {
      const vendorToken = await nativeMod.getVendorPushToken();
      if (vendorToken && vendorToken.length >= 8) {
        return options.client.registerPushToken(options.relayWsUrl, detected, vendorToken);
      }
    }

    const devicePush = await Notifications.getDevicePushTokenAsync();
    const rawToken = typeof devicePush.data === 'string' ? devicePush.data : '';
    if (rawToken.length < 8) return false;
    return options.client.registerPushToken(options.relayWsUrl, 'fcm', rawToken);
  } catch {
    return false;
  }
}

/**
 * 监听锁屏/通知栏点击事件，提取脱敏路由目标（`eventType` + `taskId`）。
 */
export function subscribeNotificationDeepLinks(
  onTarget: (target: NotificationDeepLinkTarget) => void,
): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as Record<string, unknown> | undefined;
    if (!data) return;
    const nested =
      data.evowork && typeof data.evowork === 'object'
        ? (data.evowork as Record<string, unknown>)
        : data;
    const eventType = typeof nested.eventType === 'string' ? nested.eventType : '';
    const taskId = typeof nested.taskId === 'string' ? nested.taskId : undefined;
    if (eventType) {
      onTarget({ eventType, ...(taskId ? { taskId } : {}) });
    }
  });
  return () => sub.remove();
}
