#!/usr/bin/env node
import { createLogger, jsonLinesSink } from '@evowork/logging';

import { bootstrapFromEnv } from './config.js';
import { openIdentityDb } from './db.js';
import { createIdentityServer } from './http.js';
import { configuredMailer } from './mailer.js';
import { PROD_ARGON } from './password.js';
import { parseMasterKey } from './secret-box.js';
import { createIdentity } from './service.js';
import { loadOrCreateSigningKeys } from './signing-keys.js';

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

/** 数值型环境变量。读不懂就当没给 —— 见 `port` 处的注释。 */
function numberEnv(name: string): number | undefined {
  const raw = env(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function main(): void {
  const pg = env('EVOWORK_IDENTITY_DATABASE_URL');
  if (pg) {
    void import('./enterprise/server.js')
      .then(({ startEnterprise }) => startEnterprise(pg))
      .catch(() => {
        process.stderr.write('PostgreSQL identity 启动失败，请检查数据库与身份服务配置。\n');
        process.exitCode = 1;
      });
    return;
  }
  const logger = createLogger({
    service: 'identity',
    level: 'info',
    onViolation: 'drop',
    sink: jsonLinesSink((line) => process.stdout.write(`${line}\n`)),
  });
  const masterHex = env('EVOWORK_IDENTITY_MASTER_KEY');
  if (!masterHex) {
    logger.error('identity.boot.no_master_key', { reason: 'NO_MASTER_KEY' });
    process.exitCode = 1;
    return;
  }
  const db = openIdentityDb(env('EVOWORK_IDENTITY_DB') ?? ':memory:');
  const masterKey = parseMasterKey(masterHex);
  const sensitiveMasterHex = env('EVOWORK_SENSITIVE_MASTER_KEY');
  const sensitiveMasterKey = sensitiveMasterHex ? parseMasterKey(sensitiveMasterHex) : undefined;
  const keys = loadOrCreateSigningKeys(db, masterKey);
  const identity = createIdentity({
    db,
    keys,
    masterKey,
    ...(sensitiveMasterKey ? { sensitiveMasterKey } : {}),
    mailer: configuredMailer(process.env, env('EVOWORK_WEB_ORIGIN') ?? 'http://127.0.0.1:5174'),
    argon: PROD_ARGON,
    publicOrigin: env('EVOWORK_PUBLIC_ORIGIN') ?? 'http://127.0.0.1:8788',
  });
  const boot = identity.bootstrap(bootstrapFromEnv(process.env));
  logger.info('identity.boot.ready', {
    tenantId: boot.tenantId,
    reason: boot.created ? 'BOOTSTRAP' : 'EXISTING',
  });
  // NaN 的 PORT 会让 `listen()` 同步抛，日志里什么都不剩（与网关同一条，见那边的注释）
  const port = numberEnv('PORT') ?? 8788;
  const host = env('HOST') ?? '127.0.0.1';
  const auditTenants = env('EVOWORK_AUDIT_TENANTS');
  const auditOrigin = env('EVOWORK_AUDIT_GATEWAY_ORIGIN');
  if (auditTenants && (!auditOrigin || new URL(auditOrigin).protocol !== 'https:'))
    throw new Error('EVOWORK_AUDIT_GATEWAY_ORIGIN must be a trusted HTTPS gateway');
  const readerToken = env('EVOWORK_AUDIT_READER_TOKEN');
  const gatewayToken = env('EVOWORK_AUDIT_GATEWAY_TOKEN');
  if (gatewayToken && gatewayToken.length < 32) throw new Error('Invalid audit gateway token');
  const readerPort = numberEnv('EVOWORK_AUDIT_READER_PORT') ?? 8794;
  if (
    readerToken &&
    (readerToken.length < 32 ||
      !Number.isInteger(readerPort) ||
      readerPort < 1 ||
      readerPort > 65535)
  )
    throw new Error('Invalid audit reader settings');
  const internalToken = env('EVOWORK_IDENTITY_INTERNAL_TOKEN');
  const shareInternalOrigin = env('EVOWORK_SHARE_INTERNAL_ORIGIN');
  const maxConcurrentResponsesPerUser = numberEnv('EVOWORK_MAX_CONCURRENT_RESPONSES_PER_USER');
  const maxResponsesBodyBytes = numberEnv('EVOWORK_MAX_RESPONSES_BODY_BYTES');
  const maxInflightResponsesBytes = numberEnv('EVOWORK_MAX_INFLIGHT_RESPONSES_BYTES');
  const server = createIdentityServer({
    ...(auditTenants && auditOrigin
      ? {
          auditGateway: {
            origin: new URL(auditOrigin).origin,
            ...(gatewayToken ? { gatewayToken } : {}),
            managedClientsOnly: env('EVOWORK_AUDIT_MANAGED_CLIENTS_ONLY') === '1',
            ...(readerToken ? { reader: { port: readerPort, token: readerToken } } : {}),
            tenants: new Set(auditTenants.split(',').map((t) => t.trim())),
          },
        }
      : {}),
    ...(shareInternalOrigin && internalToken
      ? {
          shareInternal: {
            origin: new URL(shareInternalOrigin).origin,
            token: internalToken,
          },
        }
      : {}),
    identity,
    keys,
    logger,
    ...(internalToken ? { internalToken } : {}),
    ...(env('EVOWORK_WEB_ORIGIN') ? { webOrigin: env('EVOWORK_WEB_ORIGIN') } : {}),
    ...(maxConcurrentResponsesPerUser !== undefined ? { maxConcurrentResponsesPerUser } : {}),
    ...(maxResponsesBodyBytes !== undefined && maxResponsesBodyBytes > 0
      ? { maxResponsesBodyBytes }
      : {}),
    ...(maxInflightResponsesBytes !== undefined ? { maxInflightResponsesBytes } : {}),
    allowPrivateUpstreams: env('EVOWORK_ALLOW_PRIVATE_UPSTREAMS') === '1',
  });
  const sweepTimer = setInterval(
    () => {
      const cleaned = identity.sweepExpired();
      const total =
        cleaned.sessions +
        cleaned.emailTokens +
        cleaned.authCodes +
        cleaned.refreshTokens +
        cleaned.loginAttempts;
      if (total > 0) {
        logger.info('identity.sweep.completed', { itemCount: total });
      }
    },
    60 * 60 * 1000,
  );
  sweepTimer.unref?.();
  server.listen(port, host, () => {
    logger.info('identity.boot.listening', { platform: process.platform });
  });
}

if (process.argv[1]?.endsWith('main.ts') || process.argv[1]?.endsWith('main.js')) {
  main();
}
