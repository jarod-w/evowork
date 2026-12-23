#!/usr/bin/env node
/**
 * 无状态 E2EE 中继服务进程入口（28 篇 §2 / D13）。
 *
 * 环境变量：
 *   - `RELAY_PUBLIC_KEY_PEM`       必选：验证 access JWT 的 ES256 公钥 PEM
 *   - `RELAY_HOST`                 可选：默认 `127.0.0.1`
 *   - `RELAY_PORT`                 可选：默认 `8795`
 *   - `RELAY_INTERNAL_SECRET`      可选：启用 `POST /internal/revoke` 时的共享密钥
 */
import { checkEs256PublicPem } from '@evowork/account';
import { createLogger, jsonLinesSink } from '@evowork/logging';

import { listenRelayServer } from './http.js';
import { createPushDispatcherFromEnv } from './push-dispatchers.js';
import { RELAY_EXTRA_FIELDS } from './relay.js';

const logger = createLogger({
  service: 'relay',
  level: 'info',
  extraFields: RELAY_EXTRA_FIELDS,
  onViolation: 'drop',
  sink: jsonLinesSink((line) => process.stdout.write(`${line}\n`)),
});

async function main(): Promise<void> {
  const pem = process.env.RELAY_PUBLIC_KEY_PEM?.replace(/\\n/g, '\n');
  if (!pem) {
    logger.error('relay.startup.failed', { reasonCode: 'MISSING_PUBLIC_KEY' });
    process.exitCode = 1;
    return;
  }
  const pemCheck = checkEs256PublicPem(pem);
  if (!pemCheck.ok) {
    logger.error('relay.startup.failed', { reasonCode: 'INVALID_PUBLIC_KEY' });
    process.exitCode = 1;
    return;
  }

  const host = process.env.RELAY_HOST ?? '127.0.0.1';
  const port = Number(process.env.RELAY_PORT ?? '8795');
  const pushEnabled =
    process.env.RELAY_PUSH_ENABLED !== '0' && process.env.RELAY_PUSH_ENABLED !== 'false';
  const pushDispatcher = pushEnabled ? createPushDispatcherFromEnv(process.env) : undefined;
  const handle = await listenRelayServer({
    host,
    port,
    jwtVerify: { publicPem: pem },
    internalRevokeSecret: process.env.RELAY_INTERNAL_SECRET,
    pushEnabled,
    ...(pushDispatcher ? { pushDispatcher } : {}),
    logger,
  });

  logger.info('relay.started', { statusCode: 200 });

  const shutdown = (): void => {
    void handle.close();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main();
