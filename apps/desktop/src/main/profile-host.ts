import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyResourceToken, type PublicJwk } from '@evowork/account';
import type { ProfileView } from '../shared/ipc.js';
import { createAccountSession, originsFromEnv, REFRESH_SECRET, DEVICE_ID_KEY } from './account.js';
import { createSecretStore, type SafeStorageLike } from './secret-store.js';

export type Login = {
  profile: Extract<ProfileView, { kind: 'enterprise' }>;
  refresh: string;
  deviceId: string;
};
export interface SavedEnterpriseRef {
  readonly tenantId: string;
  readonly userId: string;
  readonly company: string;
  readonly deviceId: string;
}
export interface SavedProfileState {
  readonly lastMode: 'personal' | 'enterprise';
  readonly lastEnterprise?: SavedEnterpriseRef | undefined;
}
const SAFE_ID = /^[a-zA-Z0-9_.:-]{1,128}$/;
const STATE_FILE = 'profile-state.json';

export function readProfileState(root: string): SavedProfileState {
  try {
    const raw = JSON.parse(readFileSync(join(root, STATE_FILE), 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object') return { lastMode: 'personal' };
    const rec = raw as Record<string, unknown>;
    const lastMode = rec.lastMode === 'enterprise' ? 'enterprise' : 'personal';
    const ent = rec.lastEnterprise;
    let lastEnterprise: SavedEnterpriseRef | undefined;
    if (ent && typeof ent === 'object') {
      const e = ent as Record<string, unknown>;
      if (
        typeof e.tenantId === 'string' &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(e.tenantId) &&
        typeof e.userId === 'string' &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(e.userId) &&
        typeof e.company === 'string' &&
        e.company.length > 0 &&
        e.company.length <= 200 &&
        typeof e.deviceId === 'string' &&
        SAFE_ID.test(e.deviceId)
      ) {
        lastEnterprise = {
          tenantId: e.tenantId,
          userId: e.userId,
          company: e.company,
          deviceId: e.deviceId,
        };
      }
    }
    return {
      lastMode: lastMode === 'enterprise' && lastEnterprise ? 'enterprise' : 'personal',
      ...(lastEnterprise ? { lastEnterprise } : {}),
    };
  } catch {
    return { lastMode: 'personal' };
  }
}

export function writeProfileState(root: string, state: SavedProfileState): void {
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    writeFileSync(join(root, STATE_FILE), JSON.stringify(state) + '\n', { mode: 0o600 });
  } catch {
    /* 记忆模式状态失败不阻塞正常切换 */
  }
}
export function profileRoot(root: string, profile: ProfileView) {
  if (profile.kind === 'personal') {
    const personal = join(root, 'profiles', 'personal');
    // 旧版资料清单使用绝对路径。升级时原地沿用旧个人库，避免搬动密钥、
    // 工作区和 SQLite 日志。已存在独立个人目录时绝不覆盖或混合两份数据。
    const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false });
    if (
      !entry(personal) &&
      entry(join(root, 'evowork.db'))?.isFile() &&
      entry(join(root, 'app.toml'))?.isFile()
    ) {
      return root;
    }
    return personal;
  }
  for (const v of [profile.tenantId, profile.userId])
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(v)) throw new Error('无效空间');
  return join(root, 'profiles', 'enterprise', profile.tenantId, profile.userId);
}

export async function tenantCall(
  origin: string | undefined,
  jwt: string | undefined,
  path: string,
  body?: unknown,
  fetchFn: typeof fetch = (...args) => fetch(...args),
) {
  if (!origin || !jwt) throw new Error('请重新登录企业账号');
  const result = await fetchFn(origin + '/tenant/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!result.ok) throw new Error('企业请求失败，请检查权限或是否已有待处理申请');
  return result.json() as Promise<unknown>;
}
export async function profileInfo(
  origin: string | undefined,
  jwt: string | undefined,
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<Login['profile']> {
  const data = (await tenantCall(origin, jwt, 'me', undefined, fetchFn)) as {
    tenantId: string;
    userId: string;
    industryCode?: string;
    companyName: string;
    businessHistoryKey?: string;
    memberName?: string;
    departmentName?: string;
    positionCode?: string;
    memberNames?: Record<string, string>;
    roleCode: string;
    entitledApps: string[];
    grantedApps: Login['profile']['grantedApps'];
    accessRequests?: Login['profile']['accessRequests'];
    pauses: Login['profile']['pauses'];
  };
  return {
    kind: 'enterprise',
    tenantId: data.tenantId,
    userId: data.userId,
    company: data.companyName,
    ...(data.businessHistoryKey ? { businessHistoryKey: data.businessHistoryKey } : {}),
    roleCode: data.roleCode,
    ...(data.memberName ? { memberName: data.memberName } : {}),
    ...(data.departmentName ? { departmentName: data.departmentName } : {}),
    ...(data.positionCode ? { positionCode: data.positionCode } : {}),
    ...(data.memberNames ? { memberNames: data.memberNames } : {}),
    ...(data.industryCode ? { industryCode: data.industryCode } : {}),
    manager: ['boss', 'admin'].includes(data.roleCode),
    entitledApps: data.entitledApps,
    grantedApps: data.grantedApps,
    accessRequests: data.accessRequests ?? [],
    pauses: data.pauses,
  };
}

// 登录阶段不写个人凭据。验证企业受众与公司后，才允许创建目标目录。
export async function loginCompany(
  configDir: string | undefined,
  openExternal: (url: string) => Promise<void>,
): Promise<Login> {
  const origins = originsFromEnv(process.env, configDir, 'company');
  const temp = new Map<string, string>();
  const session = createAccountSession({
    ...origins,
    space: 'company',
    openExternal,
    readFlag: (k) => temp.get(k),
    writeFlag: (k, v) => temp.set(k, v),
    vault: {
      get: (k) => temp.get(k),
      set: (k, v) => {
        temp.set(k, v);
        return true;
      },
      remove: (k) => temp.delete(k),
    },
  });
  try {
    const result = await session.startLogin();
    const jwt = session.accessToken();
    const refresh = temp.get(REFRESH_SECRET);
    if (!result.ok || !jwt || !refresh) throw new Error(result.refused ?? '企业登录失败');
    const origin = origins.identityOrigin;
    const jwks = (await fetch(origin + '/v1/jwks', {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    }).then((r) => r.json())) as { keys: PublicJwk[] };
    const profile = await profileInfo(origin, jwt);
    if (
      !jwks.keys.some((jwk) => {
        const checked = verifyResourceToken(jwt, { jwk, expectedKid: jwk.kid }, 'tenant');
        return (
          checked.ok &&
          checked.claims.aud === 'evowork-enterprise' &&
          checked.claims.tenant === profile.tenantId &&
          checked.claims.sub === profile.userId
        );
      })
    )
      throw new Error('企业账号校验失败');
    return { profile, refresh, deviceId: temp.get(DEVICE_ID_KEY)! };
  } finally {
    session.dispose();
    temp.clear();
  }
}

// 复用该企业目录加密钥匙串中已保存的 refresh token 静默换票；仅允许系统加密后端，绝不读明文。
export async function resumeCachedCompany(options: {
  readonly root: string;
  readonly saved: SavedEnterpriseRef;
  readonly configDir?: string | undefined;
  readonly safeStorage?: SafeStorageLike | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly fetchFn?: typeof fetch | undefined;
}): Promise<Login | undefined> {
  const fetchFn = options.fetchFn ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const origin = originsFromEnv(process.env, options.configDir, 'company').identityOrigin;
  if (!origin) return undefined;
  const dir = profileRoot(options.root, {
    kind: 'enterprise',
    tenantId: options.saved.tenantId,
    userId: options.saved.userId,
    company: options.saved.company,
    manager: false,
    entitledApps: [],
    grantedApps: [],
    pauses: [],
  });
  const secrets = createSecretStore({
    encryptedPath: join(dir, 'secrets.bin'),
    plaintextPath: join(dir, 'secrets.plain.json'),
    safeStorage: options.safeStorage,
    allowPlaintext: false,
    platform: options.platform,
  });
  if (!['keychain', 'dpapi', 'libsecret'].includes(secrets.backend)) return undefined;
  const cachedRefresh = secrets.toEnv()[REFRESH_SECRET];
  if (!cachedRefresh) return undefined;
  try {
    const tokenRes = await fetchFn(origin + '/v1/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: cachedRefresh }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!tokenRes.ok) return undefined;
    const tokens = (await tokenRes.json()) as { accessToken?: string; refreshToken?: string };
    if (!tokens.accessToken || !tokens.refreshToken) return undefined;
    // 立刻落盘轮换后的 refresh，避免后续网络抖动丢失新票据。
    if (!secrets.set(REFRESH_SECRET, tokens.refreshToken)) return undefined;
    const jwksRes = await fetchFn(origin + '/v1/jwks', {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!jwksRes.ok) return undefined;
    const jwks = (await jwksRes.json()) as { keys: PublicJwk[] };
    const profile = await profileInfo(origin, tokens.accessToken, fetchFn);
    if (
      profile.tenantId !== options.saved.tenantId ||
      profile.userId !== options.saved.userId ||
      !jwks.keys.some((jwk) => {
        const checked = verifyResourceToken(
          tokens.accessToken!,
          { jwk, expectedKid: jwk.kid },
          'tenant',
        );
        return (
          checked.ok &&
          checked.claims.aud === 'evowork-enterprise' &&
          checked.claims.tenant === profile.tenantId &&
          checked.claims.sub === profile.userId
        );
      })
    )
      return undefined;
    return { profile, refresh: tokens.refreshToken, deviceId: options.saved.deviceId };
  } catch {
    return undefined;
  }
}

export const personalOnly = new Set([
  'startLogin',
  'logout',
  'saveProviderKey',
  'clearProviderKey',
  'addCustomModel',
  'addCustomModels',
  'updateCustomModel',
  'removeCustomModel',
  'testCustomModel',
  'openModelsFolder',
  'setSecretFallback',
  'saveImageSettings',
  'upsertImageModel',
  'deleteImageModel',
  'saveVideoSettings',
  'upsertVideoModel',
  'deleteVideoModel',
  'startMobilePairing',
  'confirmMobilePairing',
  'revokePairedMobile',
]);
export class ProfileHost {
  profile: ProfileView = { kind: 'personal' };
  generation = 0;
  switching = false;
  async switch(
    login: () => Promise<Login>,
    stop: () => Promise<void>,
    start: (next: Login | undefined) => Promise<void>,
    target?: 'enterprise' | 'personal',
  ) {
    if (this.switching) throw new Error('正在切换工作空间');
    this.switching = true;
    try {
      const next =
        target === 'enterprise' || (!target && this.profile.kind === 'personal')
          ? await login()
          : undefined;
      this.generation++;
      await stop();
      try {
        await start(next);
        this.profile = next?.profile ?? { kind: 'personal' };
      } catch (err) {
        this.generation++;
        await stop();
        await start(undefined);
        this.profile = { kind: 'personal' };
        throw err;
      }
      return this.profile;
    } finally {
      this.switching = false;
    }
  }
}
