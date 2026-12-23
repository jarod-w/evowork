/**
 * 移动端脱敏推送多通道分发器（28 篇 §8 / M-Q8 / K5 零第三方依赖）。
 *
 * 仅使用 Node 内置 `node:crypto`、`node:http2` 与全局 `fetch`，满足企业私有部署零额外依赖树要求：
 *   - iOS APNs：ES256 `.p8` JWT（50 分钟缓存）+ HTTP/2 `/3/device/<token>`；
 *   - Android FCM HTTP v1：Service Account RS256 JWT → OAuth2 access token（缓存）→ `messages:send`；
 *   - 国产 Android 厂商通道（huawei / xiaomi / oppo / vivo）：统一脱敏载荷映射与 HTTP 投递；
 *   - 绝不传递任何对话正文、命令原文、文件路径或图片。
 */
import { createPrivateKey, sign as cryptoSign } from 'node:crypto';
import * as http2 from 'node:http2';

import type {
  PushDispatcher,
  PushEventType,
  PushProviderKind,
  RegisteredPushTarget,
  SanitizedPushPayload,
} from './push.js';

const EVENT_LABELS: Readonly<Record<PushEventType, string>> = Object.freeze({
  approval: '需要你确认操作',
  task_completed: '桌面任务已完成',
  task_failed: '桌面任务执行失败',
  automation_paused: '定时任务已自动暂停',
  budget_exhausted: '任务预算已耗尽',
  trigger_skipped: '定时触发已跳过',
});

export function formatSanitizedPushAlert(payload: SanitizedPushPayload): {
  readonly title: string;
  readonly body: string;
} {
  return {
    title: EVENT_LABELS[payload.eventType],
    body: payload.displayTitle,
  };
}

function base64url(input: string | Buffer): string {
  return (typeof input === 'string' ? Buffer.from(input, 'utf8') : input).toString('base64url');
}

export interface ApnsDispatcherConfig {
  readonly teamId: string;
  readonly keyId: string;
  readonly bundleId: string;
  readonly privateKeyPem: string;
  readonly sandbox?: boolean | undefined;
  readonly now?: (() => number) | undefined;
  /** 可注入 HTTP/2 请求实现以便单测 */
  readonly http2Request?:
    | ((input: {
        readonly authority: string;
        readonly path: string;
        readonly headers: Readonly<Record<string, string>>;
        readonly body: string;
      }) => Promise<{ readonly status: number; readonly body: string }>)
    | undefined;
}

export function signApnsJwt(
  config: Pick<ApnsDispatcherConfig, 'teamId' | 'keyId' | 'privateKeyPem'>,
  nowSeconds: number,
): string {
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
  const claims = base64url(JSON.stringify({ iss: config.teamId, iat: nowSeconds }));
  const signingInput = `${header}.${claims}`;
  const key = createPrivateKey(config.privateKeyPem);
  const sig = cryptoSign('sha256', Buffer.from(signingInput, 'utf8'), {
    key,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${base64url(sig)}`;
}

async function defaultHttp2Post(input: {
  readonly authority: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const client = http2.connect(input.authority);
    client.on('error', (err) => {
      client.close();
      reject(err);
    });
    const req = client.request({
      ':method': 'POST',
      ':path': input.path,
      ...input.headers,
    });
    let status = 500;
    const chunks: Buffer[] = [];
    req.setTimeout(10_000, () => {
      req.close(http2.constants.NGHTTP2_CANCEL);
      client.close();
      reject(new Error('APNS_TIMEOUT'));
    });
    req.on('response', (headers) => {
      const code = headers[':status'];
      if (typeof code === 'number') status = code;
    });
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('error', (err) => {
      client.close();
      reject(err);
    });
    req.on('end', () => {
      client.close();
      resolve({ status, body: Buffer.concat(chunks).toString('utf8') });
    });
    req.end(input.body);
  });
}

export function createApnsDispatcher(config: ApnsDispatcherConfig): PushDispatcher {
  const now = config.now ?? (() => Date.now());
  const post = config.http2Request ?? defaultHttp2Post;
  const authority = config.sandbox
    ? 'https://api.sandbox.push.apple.com'
    : 'https://api.push.apple.com';

  let cachedJwt: { token: string; issuedAtSec: number } | undefined;

  const getJwt = (): string => {
    const nowSec = Math.floor(now() / 1000);
    if (!cachedJwt || nowSec - cachedJwt.issuedAtSec >= 50 * 60) {
      cachedJwt = { token: signApnsJwt(config, nowSec), issuedAtSec: nowSec };
    }
    return cachedJwt.token;
  };

  return async (target, payload) => {
    const alert = formatSanitizedPushAlert(payload);
    const body = JSON.stringify({
      aps: {
        alert: { title: alert.title, body: alert.body },
        sound: 'default',
        'mutable-content': 0,
      },
      evowork: {
        eventType: payload.eventType,
        desktopDeviceId: payload.desktopDeviceId,
        ...(payload.taskId ? { taskId: payload.taskId } : {}),
      },
    });
    try {
      const res = await post({
        authority,
        path: `/3/device/${encodeURIComponent(target.pushToken)}`,
        headers: {
          authorization: `bearer ${getJwt()}`,
          'apns-topic': config.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': payload.eventType === 'approval' ? '10' : '5',
          'content-type': 'application/json',
        },
        body,
      });
      if (res.status >= 200 && res.status < 300) {
        return { delivered: true };
      }
      return { delivered: false, errorCode: `APNS_HTTP_${res.status}` };
    } catch {
      return { delivered: false, errorCode: 'APNS_NETWORK_ERROR' };
    }
  };
}

export interface FcmDispatcherConfig {
  readonly projectId: string;
  readonly clientEmail: string;
  readonly privateKeyPem: string;
  readonly tokenUri?: string | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly now?: (() => number) | undefined;
}

export function signGoogleServiceJwt(
  config: Pick<FcmDispatcherConfig, 'clientEmail' | 'privateKeyPem' | 'tokenUri'>,
  nowSeconds: number,
): string {
  const tokenUri = config.tokenUri ?? 'https://oauth2.googleapis.com/token';
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: config.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: tokenUri,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signingInput = `${header}.${claims}`;
  const key = createPrivateKey(config.privateKeyPem);
  const sig = cryptoSign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), key);
  return `${signingInput}.${base64url(sig)}`;
}

export function createFcmDispatcher(config: FcmDispatcherConfig): PushDispatcher {
  const fetchFn = config.fetchFn ?? fetch;
  const now = config.now ?? (() => Date.now());
  const tokenUri = config.tokenUri ?? 'https://oauth2.googleapis.com/token';

  let cachedToken: { value: string; expiresAtMs: number } | undefined;

  const getAccessToken = async (): Promise<string | undefined> => {
    const currentMs = now();
    if (cachedToken && currentMs < cachedToken.expiresAtMs - 60_000) {
      return cachedToken.value;
    }
    const assertion = signGoogleServiceJwt(config, Math.floor(currentMs / 1000));
    const form = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });
    const res = await fetchFn(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return undefined;
    cachedToken = {
      value: json.access_token,
      expiresAtMs: currentMs + (json.expires_in ?? 3600) * 1000,
    };
    return cachedToken.value;
  };

  return async (target, payload) => {
    try {
      const accessToken = await getAccessToken();
      if (!accessToken) return { delivered: false, errorCode: 'FCM_TOKEN_ERROR' };
      const alert = formatSanitizedPushAlert(payload);
      const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`;
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: target.pushToken,
            notification: {
              title: alert.title,
              body: alert.body,
            },
            data: {
              eventType: payload.eventType,
              desktopDeviceId: payload.desktopDeviceId,
              ...(payload.taskId ? { taskId: payload.taskId } : {}),
            },
            android: {
              priority: payload.eventType === 'approval' ? 'HIGH' : 'NORMAL',
            },
          },
        }),
      });
      if (res.ok) return { delivered: true };
      return { delivered: false, errorCode: `FCM_HTTP_${res.status}` };
    } catch {
      return { delivered: false, errorCode: 'FCM_NETWORK_ERROR' };
    }
  };
}

export interface VendorPushEndpointConfig {
  readonly endpoint: string;
  readonly authHeader: string;
  readonly appId?: string | undefined;
}

export function createVendorPushDispatcher(
  provider: Exclude<PushProviderKind, 'apns' | 'fcm'>,
  config: VendorPushEndpointConfig,
  fetchFn: typeof fetch = fetch,
): PushDispatcher {
  return async (target, payload) => {
    const alert = formatSanitizedPushAlert(payload);
    try {
      const res = await fetchFn(config.endpoint, {
        method: 'POST',
        headers: {
          authorization: config.authHeader,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          provider,
          ...(config.appId ? { appId: config.appId } : {}),
          token: target.pushToken,
          notification: {
            title: alert.title,
            body: alert.body,
          },
          data: {
            eventType: payload.eventType,
            desktopDeviceId: payload.desktopDeviceId,
            ...(payload.taskId ? { taskId: payload.taskId } : {}),
          },
        }),
      });
      if (res.ok) return { delivered: true };
      return { delivered: false, errorCode: `${provider.toUpperCase()}_HTTP_${res.status}` };
    } catch {
      return { delivered: false, errorCode: `${provider.toUpperCase()}_NETWORK_ERROR` };
    }
  };
}

export function createMultiProviderPushDispatcher(
  providers: Partial<Readonly<Record<PushProviderKind, PushDispatcher>>>,
): PushDispatcher {
  return async (target: RegisteredPushTarget, payload: SanitizedPushPayload) => {
    const dispatcher = providers[target.provider];
    if (!dispatcher) {
      return { delivered: false, errorCode: 'PROVIDER_NOT_CONFIGURED' };
    }
    return dispatcher(target, payload);
  };
}

/**
 * 从环境变量装配多通道推送分发器；未配置的通道不会发起任何出网请求。
 */
export function createPushDispatcherFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  fetchFn: typeof fetch = fetch,
): PushDispatcher | undefined {
  const providers: Partial<Record<PushProviderKind, PushDispatcher>> = {};

  const apnsKey = env.RELAY_APNS_PRIVATE_KEY_PEM?.replace(/\\n/g, '\n');
  if (env.RELAY_APNS_TEAM_ID && env.RELAY_APNS_KEY_ID && env.RELAY_APNS_BUNDLE_ID && apnsKey) {
    providers.apns = createApnsDispatcher({
      teamId: env.RELAY_APNS_TEAM_ID,
      keyId: env.RELAY_APNS_KEY_ID,
      bundleId: env.RELAY_APNS_BUNDLE_ID,
      privateKeyPem: apnsKey,
      sandbox: env.RELAY_APNS_SANDBOX === '1' || env.RELAY_APNS_SANDBOX === 'true',
    });
  }

  const fcmKey = env.RELAY_FCM_PRIVATE_KEY_PEM?.replace(/\\n/g, '\n');
  if (env.RELAY_FCM_PROJECT_ID && env.RELAY_FCM_CLIENT_EMAIL && fcmKey) {
    providers.fcm = createFcmDispatcher({
      projectId: env.RELAY_FCM_PROJECT_ID,
      clientEmail: env.RELAY_FCM_CLIENT_EMAIL,
      privateKeyPem: fcmKey,
      fetchFn,
    });
  }

  const vendorSpecs: readonly {
    readonly kind: Exclude<PushProviderKind, 'apns' | 'fcm'>;
    readonly prefix: string;
  }[] = [
    { kind: 'huawei', prefix: 'RELAY_PUSH_HUAWEI' },
    { kind: 'xiaomi', prefix: 'RELAY_PUSH_XIAOMI' },
    { kind: 'oppo', prefix: 'RELAY_PUSH_OPPO' },
    { kind: 'vivo', prefix: 'RELAY_PUSH_VIVO' },
  ];
  for (const spec of vendorSpecs) {
    const endpoint = env[`${spec.prefix}_ENDPOINT`]?.trim();
    const authHeader = env[`${spec.prefix}_AUTH`]?.trim();
    const appId = env[`${spec.prefix}_APP_ID`]?.trim();
    if (endpoint && authHeader) {
      providers[spec.kind] = createVendorPushDispatcher(
        spec.kind,
        { endpoint, authHeader, ...(appId ? { appId } : {}) },
        fetchFn,
      );
    }
  }

  if (Object.keys(providers).length === 0) return undefined;
  return createMultiProviderPushDispatcher(providers);
}
