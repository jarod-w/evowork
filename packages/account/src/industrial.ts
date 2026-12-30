import { isDataScope, isRole, type Role, type DataScope } from './claims.js';
import type { SignedEnvelope } from './envelope.js';

export interface EnterpriseLicensePayload {
  readonly schemaVer: 1;
  readonly licenseId: string;
  readonly licenseSeq: number;
  readonly tenantId: string;
  readonly companyName: string;
  readonly deployMode: 'private';
  readonly seatsLimit: number;
  readonly entitledApps: readonly string[];
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly graceUntil: number;
}
export type EnterpriseLicenseEnvelope = SignedEnvelope;

export interface PolicyPackIndustrialExt {
  readonly roleCode: Role;
  readonly positionCode: string;
  readonly dataScope: DataScope;
  readonly entitledApps: readonly string[];
  readonly grantedApps: readonly { readonly appId: string; readonly level: 'view' | 'operate' }[];
  readonly canViewCost: boolean;
  readonly taskCreditLimit: number;
  readonly dataMatrixVersion: number;
  readonly businessHubUrl: string;
  readonly allowCostToModel: boolean;
  readonly showAllGeneralTools: true;
}
function id(v: unknown): v is string {
  return typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(v);
}
function count(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}
export function parseIndustrialPolicy(raw: unknown): PolicyPackIndustrialExt | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const {
    roleCode,
    positionCode,
    dataScope,
    entitledApps,
    grantedApps,
    canViewCost,
    taskCreditLimit,
    dataMatrixVersion,
    businessHubUrl,
    allowCostToModel,
    showAllGeneralTools,
  } = raw as Record<string, unknown>;
  if (
    typeof roleCode !== 'string' ||
    !isRole(roleCode) ||
    !id(positionCode) ||
    !isDataScope(dataScope) ||
    !Array.isArray(entitledApps) ||
    !entitledApps.every((v) => id(v) && !v.startsWith('pack.')) ||
    !Array.isArray(grantedApps) ||
    typeof canViewCost !== 'boolean' ||
    !count(taskCreditLimit) ||
    !count(dataMatrixVersion) ||
    typeof businessHubUrl !== 'string' ||
    typeof allowCostToModel !== 'boolean' ||
    showAllGeneralTools !== true
  )
    return;
  try {
    const url = new URL(businessHubUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) return;
  } catch {
    return;
  }
  const entitled = new Set<string>(entitledApps);
  if (entitled.size !== entitledApps.length) return;
  const granted = new Set<string>();
  const apps: PolicyPackIndustrialExt['grantedApps'][number][] = [];
  for (const grant of grantedApps as unknown[]) {
    if (!grant || typeof grant !== 'object') return;
    const { appId, level } = grant as Record<string, unknown>;
    if (
      !id(appId) ||
      !entitled.has(appId) ||
      granted.has(appId) ||
      (level !== 'view' && level !== 'operate')
    )
      return;
    granted.add(appId);
    apps.push({ appId, level });
  }
  return {
    roleCode,
    positionCode,
    dataScope,
    entitledApps: [...entitled],
    grantedApps: apps,
    canViewCost,
    taskCreditLimit,
    dataMatrixVersion,
    businessHubUrl,
    allowCostToModel,
    showAllGeneralTools,
  };
}
