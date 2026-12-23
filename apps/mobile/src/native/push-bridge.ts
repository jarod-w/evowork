/**
 * 移动端原生推送注册与点击深链桥接（28 篇 §8 / Phase 1 + Phase 1.5）。
 *
 * 严格遵循最小暴露原则：通知点击后仅按 `{ eventType, taskId }` 跳转到对应页面，
 * 再通过 E2EE 长连向电脑实时拉取详情。
 */
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import type { MobileClient } from '../client/mobile-client.js';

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
 * 申请通知权限并向 Relay 注册本机原生推送 Token（iOS APNs / Android FCM 或厂商通道）。
 */
export async function registerNativePushWithRelay(options: {
  readonly client: MobileClient;
  readonly relayWsUrl: string;
  readonly androidProvider?: 'fcm' | 'huawei' | 'xiaomi' | 'oppo' | 'vivo' | undefined;
}): Promise<boolean> {
  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  if (status !== 'granted') return false;

  try {
    const devicePush = await Notifications.getDevicePushTokenAsync();
    const rawToken = typeof devicePush.data === 'string' ? devicePush.data : '';
    if (rawToken.length < 8) return false;
    const provider = Platform.OS === 'ios' ? 'apns' : (options.androidProvider ?? 'fcm');
    return options.client.registerPushToken(options.relayWsUrl, provider, rawToken);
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
