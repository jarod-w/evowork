/**
 * 手机端账号认证与自动续期会话（28 篇 §3 / M-Q3 / Q33=A）。
 *
 * 严格约束：
 *   1. Hermes 安全：零 `node:*`、零 Node `Buffer`；
 *   2. 遵循 Q33=A：手机端与桌面端一致，不触碰账号密码，仅走 OAuth 2.0 PKCE (S256)
 *      和 `refresh_token` 换取/续期；
 *   3. 令牌仅存放在 `SecureKeyStore`（iOS Keychain / Android Keystore），登出时彻底清空。
 */
import {
  bytesToUtf8,
  fromBase64,
  toBase64,
  utf8ToBytes,
  type CryptoProvider,
} from '@evowork/mobile-protocol/client';

import type { SecureVaultAdapter } from '../native/contracts.js';

import { DEFAULT_CLOUD_IDENTITY_ORIGIN } from './identity-origin.js';
const AUTH_SESSION_STORAGE_KEY = 'evowork.mobile.auth.session.v1';
const REFRESH_SKEW_MS = 60_000;

export interface StoredAuthSession {
  readonly enterpriseOrigin?: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAtMs: number;
  readonly deviceId: string;
  readonly sub?: string | undefined;
  readonly tenant?: string | undefined;
}

export interface PkceAuthorizationRequest {
  readonly authorizeUrl: string;
  readonly state: string;
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly redirectUri: string;
}

export interface MobileAuthSessionOptions {
  readonly identityOrigin: string;
  readonly deviceId: string;
  readonly vault: SecureVaultAdapter;
  readonly crypto: CryptoProvider;
  readonly fetchFn?: typeof fetch | undefined;
  readonly now?: (() => number) | undefined;
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(input: string): Uint8Array {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return fromBase64(normalized + '='.repeat(padLen));
}

export function parseJwtClaimsUnsafe(jwt: string): {
  readonly expMs?: number | undefined;
  readonly sub?: string | undefined;
  readonly tenant?: string | undefined;
} {
  const parts = jwt.split('.');
  if (parts.length !== 3 || !parts[1]) return {};
  try {
    const raw = bytesToUtf8(fromBase64Url(parts[1]));
    const parsed = JSON.parse(raw) as { exp?: unknown; sub?: unknown; tenant_id?: unknown };
    return {
      ...(typeof parsed.exp === 'number' && Number.isFinite(parsed.exp)
        ? { expMs: parsed.exp * 1000 }
        : {}),
      ...(typeof parsed.sub === 'string' ? { sub: parsed.sub } : {}),
      ...(typeof parsed.tenant_id === 'string' ? { tenant: parsed.tenant_id } : {}),
    };
  } catch {
    return {};
  }
}

export class MobileAuthSession {
  private identityOrigin: string;
  private readonly deviceId: string;
  private readonly vault: SecureVaultAdapter;
  private readonly crypto: CryptoProvider;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  private session: StoredAuthSession | undefined;
  private pendingPkce:
    | { state: string; codeVerifier: string; redirectUri: string; enterpriseOrigin?: string }
    | undefined;
  private inflightRefresh: Promise<string> | undefined;
  private authEpoch = 0;

  constructor(options: MobileAuthSessionOptions) {
    this.identityOrigin = options.identityOrigin.replace(/\/+$/, '');
    this.deviceId = options.deviceId;
    this.vault = options.vault;
    this.crypto = options.crypto;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
  }

  get currentIdentityOrigin(): string {
    return this.identityOrigin;
  }

  setIdentityOrigin(nextOrigin: string): void {
    this.identityOrigin = nextOrigin.replace(/\/+$/, '');
    this.pendingPkce = undefined;
    this.authEpoch += 1;
  }

  get currentSession(): StoredAuthSession | undefined {
    return this.session;
  }

  get isSignedIn(): boolean {
    return this.session !== undefined;
  }

  async load(): Promise<StoredAuthSession | undefined> {
    const raw = await this.vault.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw) {
      this.session = undefined;
      return undefined;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredAuthSession>;
      if (
        typeof parsed.accessToken === 'string' &&
        typeof parsed.refreshToken === 'string' &&
        typeof parsed.expiresAtMs === 'number' &&
        typeof parsed.deviceId === 'string'
      ) {
        this.session = {
          ...(parsed.enterpriseOrigin ? { enterpriseOrigin: parsed.enterpriseOrigin } : {}),
          accessToken: parsed.accessToken,
          refreshToken: parsed.refreshToken,
          expiresAtMs: parsed.expiresAtMs,
          deviceId: parsed.deviceId,
          ...(typeof parsed.sub === 'string' ? { sub: parsed.sub } : {}),
          ...(typeof parsed.tenant === 'string' ? { tenant: parsed.tenant } : {}),
        };
        return this.session;
      }
    } catch {
      /* 损坏的持久化条目直接丢弃 */
    }
    await this.vault.deleteItem(AUTH_SESSION_STORAGE_KEY);
    this.session = undefined;
    return undefined;
  }

  /**
   * 构造系统浏览器 OAuth 2.0 PKCE (S256) 授权 URL。
   */
  beginPkceAuthorization(
    redirectUri: string,
    space: 'personal' | 'company' = 'personal',
  ): PkceAuthorizationRequest {
    const codeVerifier = toBase64Url(this.crypto.randomBytes(32));
    const codeChallenge = toBase64Url(this.crypto.sha256(utf8ToBytes(codeVerifier)));
    const state = toBase64Url(this.crypto.randomBytes(16));
    const origin =
      space === 'company' &&
      [DEFAULT_CLOUD_IDENTITY_ORIGIN, 'https://account.nucleant.cn'].includes(this.identityOrigin)
        ? 'https://auth.nucleant.cn'
        : this.identityOrigin;
    this.pendingPkce = {
      state,
      codeVerifier,
      redirectUri,
      ...(space === 'company' ? { enterpriseOrigin: origin } : {}),
    };

    const query = [
      `response_type=code`,
      `redirect_uri=${encodeURIComponent(redirectUri)}`,
      `code_challenge=${encodeURIComponent(codeChallenge)}`,
      `code_challenge_method=S256`,
      `state=${encodeURIComponent(state)}`,
      `device_id=${encodeURIComponent(this.deviceId)}`,
    ].join('&');

    return {
      authorizeUrl: `${origin}/signin?space=${space}&${query}`,
      state,
      codeVerifier,
      codeChallenge,
      redirectUri,
    };
  }

  /**
   * 收到 OAuth 回调后，校验 `state` 并用 `code` + `code_verifier` 换取令牌并写入 Keychain/Keystore。
   */
  async completePkceCallback(input: {
    readonly code: string;
    readonly state: string;
  }): Promise<StoredAuthSession> {
    if (!this.pendingPkce || this.pendingPkce.state !== input.state) {
      throw new Error('PKCE_STATE_MISMATCH');
    }
    const { codeVerifier, redirectUri, enterpriseOrigin } = this.pendingPkce;
    this.pendingPkce = undefined;

    const res = await this.fetchFn(`${enterpriseOrigin ?? this.identityOrigin}/v1/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: input.code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
        device_id: this.deviceId,
      }),
    });
    if (!res.ok) {
      throw new Error(`OAUTH_EXCHANGE_HTTP_${res.status}`);
    }
    const body = (await res.json()) as {
      access_token?: string;
      accessToken?: string;
      refresh_token?: string;
      refreshToken?: string;
      expires_in?: number;
    };
    this.authEpoch += 1;
    return this.storeTokens(body, enterpriseOrigin, this.authEpoch);
  }

  /**
   * 获取有效的 access JWT；距过期不足 60 秒时自动单飞刷新（concurrent callers 复用同一请求）。
   */
  async getAccessToken(): Promise<string> {
    if (!this.session) {
      await this.load();
    }
    const current = this.session;
    if (!current) {
      throw new Error('MOBILE_AUTH_REQUIRED');
    }
    if (this.now() < current.expiresAtMs - REFRESH_SKEW_MS) {
      return current.accessToken;
    }
    if (!this.inflightRefresh) {
      this.inflightRefresh = this.performRefresh(current.refreshToken).finally(() => {
        this.inflightRefresh = undefined;
      });
    }
    return this.inflightRefresh;
  }

  /**
   * 登出并清空本机 Keychain/Keystore 令牌（断网也必须确保本地凭据彻底清除）。
   */
  async logout(): Promise<void> {
    const enterpriseOrigin = this.session?.enterpriseOrigin;
    const refreshToken = this.session?.refreshToken;
    this.authEpoch += 1;
    this.inflightRefresh = undefined;
    this.session = undefined;
    this.pendingPkce = undefined;
    await this.vault.deleteItem(AUTH_SESSION_STORAGE_KEY);

    if (!refreshToken) return;
    try {
      await this.fetchFn(
        enterpriseOrigin
          ? `${enterpriseOrigin}/v1/oauth/token`
          : `${this.identityOrigin}/v1/logout`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(
            enterpriseOrigin
              ? { grant_type: 'revoke', refresh_token: refreshToken }
              : { refreshToken },
          ),
        },
      );
    } catch {
      /* 离线登出不阻断本地清理 */
    }
  }

  private async performRefresh(refreshToken: string): Promise<string> {
    const epoch = this.authEpoch;
    const enterpriseOrigin = this.session?.enterpriseOrigin;
    const res = await this.fetchFn(`${enterpriseOrigin ?? this.identityOrigin}/v1/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    });
    if (this.authEpoch !== epoch) {
      throw new Error('MOBILE_AUTH_REQUIRED');
    }
    if (res.status === 401 || res.status === 403) {
      this.session = undefined;
      await this.vault.deleteItem(AUTH_SESSION_STORAGE_KEY);
      throw new Error('MOBILE_AUTH_REQUIRED');
    }
    if (!res.ok) {
      throw new Error(`OAUTH_REFRESH_HTTP_${res.status}`);
    }
    const body = (await res.json()) as {
      access_token?: string;
      accessToken?: string;
      refresh_token?: string;
      refreshToken?: string;
      expires_in?: number;
    };
    if (this.authEpoch !== epoch) {
      throw new Error('MOBILE_AUTH_REQUIRED');
    }
    const next = await this.storeTokens(
      {
        ...body,
        refresh_token: body.refresh_token ?? body.refreshToken ?? refreshToken,
      },
      enterpriseOrigin,
      epoch,
    );
    return next.accessToken;
  }

  private async storeTokens(
    body: {
      readonly access_token?: string | undefined;
      readonly accessToken?: string | undefined;
      readonly refresh_token?: string | undefined;
      readonly refreshToken?: string | undefined;
      readonly expires_in?: number | undefined;
    },
    enterpriseOrigin?: string,
    expectedEpoch?: number,
  ): Promise<StoredAuthSession> {
    const accessToken = body.access_token ?? body.accessToken;
    const refreshToken = body.refresh_token ?? body.refreshToken;
    if (!accessToken || !refreshToken) {
      throw new Error('OAUTH_INVALID_TOKEN_RESPONSE');
    }
    const claims = parseJwtClaimsUnsafe(accessToken);
    const expiresAtMs = claims.expMs ?? this.now() + Math.max(60, body.expires_in ?? 900) * 1000;
    const next: StoredAuthSession = {
      ...(enterpriseOrigin ? { enterpriseOrigin } : {}),
      accessToken,
      refreshToken,
      expiresAtMs,
      deviceId: this.deviceId,
      ...(claims.sub ? { sub: claims.sub } : {}),
      ...(claims.tenant ? { tenant: claims.tenant } : {}),
    };
    if (expectedEpoch !== undefined && this.authEpoch !== expectedEpoch) {
      throw new Error('MOBILE_AUTH_REQUIRED');
    }
    await this.vault.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(next));
    if (expectedEpoch !== undefined && this.authEpoch !== expectedEpoch) {
      await this.vault.deleteItem(AUTH_SESSION_STORAGE_KEY);
      throw new Error('MOBILE_AUTH_REQUIRED');
    }
    this.session = next;
    return next;
  }
}
