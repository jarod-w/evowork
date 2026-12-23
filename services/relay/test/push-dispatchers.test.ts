import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import {
  createApnsDispatcher,
  createFcmDispatcher,
  createMultiProviderPushDispatcher,
  createPushDispatcherFromEnv,
  createVendorPushDispatcher,
  type RegisteredPushTarget,
  type SanitizedPushPayload,
} from '../src/index.js';

const samplePayload: SanitizedPushPayload = {
  targetMobileDeviceId: 'dev_mobile_1',
  desktopDeviceId: 'dev_desktop_1',
  eventType: 'approval',
  displayTitle: '整理 Q4 报价表',
  taskId: 'task_42',
};

describe('relay push dispatchers', () => {
  it('signs ES256 APNs JWT, caches token, and posts sanitized alert over HTTP/2', async () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const privateKeyPem = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    const calls: {
      authority: string;
      path: string;
      headers: Record<string, string>;
      body: string;
    }[] = [];
    let clock = 1_700_000_000_000;
    const apns = createApnsDispatcher({
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      bundleId: 'cn.evowork.mobile',
      privateKeyPem,
      sandbox: true,
      now: () => clock,
      http2Request: async (req) => {
        calls.push({ ...req, headers: { ...req.headers } });
        return { status: 200, body: '' };
      },
    });

    const target: RegisteredPushTarget = {
      sub: 'user_1',
      tenant: 'tenant_1',
      mobileDeviceId: 'dev_mobile_1',
      platform: 'ios',
      provider: 'apns',
      pushToken: 'apns_token_abcdef0123456789',
      updatedAt: clock,
    };

    expect(await apns(target, samplePayload)).toEqual({ delivered: true });
    clock += 10_000;
    expect(await apns(target, samplePayload)).toEqual({ delivered: true });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.authority).toBe('https://api.sandbox.push.apple.com');
    expect(calls[0]?.path).toBe('/3/device/apns_token_abcdef0123456789');
    expect(calls[0]?.headers['apns-topic']).toBe('cn.evowork.mobile');
    expect(calls[0]?.headers['apns-priority']).toBe('10');
    // 同一 50 分钟窗口内复用缓存 JWT
    expect(calls[0]?.headers.authorization).toBe(calls[1]?.headers.authorization);
    const parsed = JSON.parse(calls[0]!.body) as {
      aps: { alert: { title: string; body: string } };
      evowork: { eventType: string; taskId: string };
    };
    expect(parsed.aps.alert.title).toBe('需要你确认操作');
    expect(parsed.aps.alert.body).toBe('整理 Q4 报价表');
    expect(parsed.evowork.taskId).toBe('task_42');
  });

  it('exchanges RS256 service account JWT for FCM OAuth2 token and delivers sanitized message', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privateKeyPem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('oauth2.googleapis.com')) {
        return new Response(JSON.stringify({ access_token: 'ya29.mock', expires_in: 3600 }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ name: 'projects/evo/messages/1' }), { status: 200 });
    });

    const fcm = createFcmDispatcher({
      projectId: 'evo-mobile',
      clientEmail: 'push@evo-mobile.iam.gserviceaccount.com',
      privateKeyPem,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const target: RegisteredPushTarget = {
      sub: 'user_1',
      tenant: 'tenant_1',
      mobileDeviceId: 'dev_mobile_2',
      platform: 'android',
      provider: 'fcm',
      pushToken: 'fcm_token_abcdef0123456789',
      updatedAt: Date.now(),
    };

    expect(await fcm(target, samplePayload)).toEqual({ delivered: true });
    expect(await fcm(target, samplePayload)).toEqual({ delivered: true });
    // OAuth2 令牌被缓存：1 次换 token + 2 次发送 = 3 次请求
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('routes domestic vendor push and builds composite dispatcher from env without unconfigured calls', async () => {
    const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const huawei = createVendorPushDispatcher(
      'huawei',
      {
        endpoint: 'https://push-api.cloud.huawei.com/v1/demo/messages:send',
        authHeader: 'Bearer hms_secret',
        appId: 'hw_app_1',
      },
      fetchMock as unknown as typeof fetch,
    );
    const multi = createMultiProviderPushDispatcher({ huawei });

    const hwTarget: RegisteredPushTarget = {
      sub: 'user_1',
      tenant: 'tenant_1',
      mobileDeviceId: 'dev_hw_1',
      platform: 'android',
      provider: 'huawei',
      pushToken: 'hw_token_1234567890',
      updatedAt: Date.now(),
    };
    const xmTarget: RegisteredPushTarget = {
      ...hwTarget,
      mobileDeviceId: 'dev_xm_1',
      provider: 'xiaomi',
    };

    expect(await multi(hwTarget, samplePayload)).toEqual({ delivered: true });
    expect(await multi(xmTarget, samplePayload)).toEqual({
      delivered: false,
      errorCode: 'PROVIDER_NOT_CONFIGURED',
    });

    expect(createPushDispatcherFromEnv({})).toBeUndefined();
    const envDispatcher = createPushDispatcherFromEnv(
      {
        RELAY_PUSH_HUAWEI_ENDPOINT: 'https://push-api.cloud.huawei.com/v1/demo/messages:send',
        RELAY_PUSH_HUAWEI_AUTH: 'Bearer hms_secret',
      },
      fetchMock as unknown as typeof fetch,
    );
    expect(envDispatcher).toBeDefined();
    expect(await envDispatcher!(hwTarget, samplePayload)).toEqual({ delivered: true });
  });
});
