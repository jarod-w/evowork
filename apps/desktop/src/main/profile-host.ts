import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { verifyResourceToken, type PublicJwk } from '@evowork/account';
import type { ProfileView } from '../shared/ipc.js';
import { createAccountSession, originsFromEnv, REFRESH_SECRET, DEVICE_ID_KEY } from './account.js';

export type Login = {
  profile: Extract<ProfileView, { kind: 'enterprise' }>;
  refresh: string;
  deviceId: string;
};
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
) {
  if (!origin || !jwt) throw new Error('请重新登录企业账号');
  const result = await fetch(origin + '/tenant/v1/' + path, {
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
): Promise<Login['profile']> {
  const data = (await tenantCall(origin, jwt, 'me')) as {
    tenantId: string;
    userId: string;
    industryCode?: string;
    companyName: string;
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
  const origins = originsFromEnv(process.env, configDir);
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
