// Single-tenant, loopback TLS gateway. Acknowledge ciphertext only after local
// PostgreSQL commit. The standard clustered gateway continues to use Kafka.
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import pg from 'pg';
import { createModelRegistryFrom } from '../gateway/src/capabilities.ts';
import { ConversationAudit } from '../gateway/src/conversation-audit.ts';
import { PRIVATE } from '../gateway/src/providers/registry.ts';
import { createRemoteSensitiveStage } from '../gateway/src/sensitive-stage.ts';
import { createGatewayServer } from '../gateway/src/server.ts';
import { parseTenantModels } from '../gateway/src/tenant-models.ts';
import { chatCompletionsTargetUrl } from '../identity/src/chat-adapter.ts';
import { assertUpstreamSafe } from '../identity/src/ssrf.ts';
import { archiveBatch } from './archive.mjs';

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('Missing ' + name);
  return value;
}
const tenant = required('EVOWORK_AUDIT_TENANTS');
const days = Number(required('EVOWORK_AUDIT_RETENTION_DAYS'));
const masterKey = Buffer.from(required('EVOWORK_AUDIT_KEY'), 'base64');
const signingKey = Buffer.from(required('EVOWORK_AUDIT_SIGNING_KEY'), 'base64');
const serviceToken = Buffer.from(required('EVOWORK_AUDIT_GATEWAY_TOKEN'));
const internalToken = required('EVOWORK_IDENTITY_INTERNAL_TOKEN');
const identityOrigin = required('EVOWORK_IDENTITY_ORIGIN');
const upstreamOrigin = required('EVOWORK_AUDIT_UPSTREAM_ORIGIN');
const { specs, dropped } = parseTenantModels(required('EVOWORK_TENANT_MODELS'));
if (
  !/^ten_[a-zA-Z0-9_-]+$/.test(tenant) ||
  !Number.isInteger(days) ||
  days < 1 ||
  days > 3650 ||
  masterKey.length !== 32 ||
  signingKey.length !== 32 ||
  masterKey.equals(signingKey) ||
  serviceToken.length < 32 ||
  internalToken.length < 32 ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(identityOrigin) ||
  new URL(upstreamOrigin).protocol !== 'https:' ||
  new URL(upstreamOrigin).origin !== upstreamOrigin ||
  !specs.length ||
  dropped ||
  specs.some((m) => m.provider !== 'private')
)
  throw new Error('Invalid local audit configuration');

const pool = new pg.Pool({
  connectionString: required('DATABASE_URL'),
  max: 4,
  connectionTimeoutMillis: 2000,
  statement_timeout: 5000,
});
pool.on('error', () => process.stderr.write('audit_storage_connection_failed\n'));
await pool.query('SELECT 1');
const audit = new ConversationAudit({
  publicPem: required('EVOWORK_JWT_PUBLIC_PEM'),
  tenants: new Set([tenant]),
  days,
  masterKey,
  signingKey,
  policy: required('EVOWORK_AUDIT_POLICY_VERSION'),
  keyVersion: required('EVOWORK_AUDIT_KEY_VERSION'),
  async publish(_key, record) {
    const db = await pool.connect();
    try {
      await archiveBatch(db, [{ value: Buffer.from(JSON.stringify(record)) }]);
    } finally {
      db.release();
    }
  },
});

// Fetch the current provider credential from identity only for an authorized
// model call. Do not persist it in the catalog, environment or logs.
const provider = {
  ...PRIVATE,
  async send(request, { modelId }, signal) {
    const url = new URL('/v1/internal/upstream', identityOrigin);
    url.search = new URLSearchParams({ tenant, model: modelId });
    const response = await fetch(url, {
      headers: { 'x-evowork-internal': internalToken },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) throw new Error('Model unavailable');
    const { baseUrl, apiKey } = await response.json();
    const target = chatCompletionsTargetUrl(baseUrl);
    if (
      new URL(target).origin !== upstreamOrigin ||
      !(await assertUpstreamSafe(target, { allowPrivate: false })).ok
    )
      throw new Error('Unapproved model endpoint');
    return PRIVATE.send(
      request,
      {
        baseUrl: target.slice(0, -'/chat/completions'.length),
        apiKey,
        timeoutMs: 300000,
        rejectRedirects: true,
      },
      signal,
    );
  },
};
const gateway = createGatewayServer({
  audit,
  authenticate: (auth) => Boolean(audit.identity(auth)),
  sensitive: createRemoteSensitiveStage({
    identityOrigin,
    internalToken,
    masterKeyHex: required('EVOWORK_SENSITIVE_MASTER_KEY'),
  }),
  models: createModelRegistryFrom(specs),
  providers: { private: provider },
  configFor: (model) => ({ modelId: model.id }),
  maxBodyBytes: 16777216,
});
const tls = createServer(
  {
    cert: readFileSync(required('EVOWORK_AUDIT_TLS_CERT')),
    key: readFileSync(required('EVOWORK_AUDIT_TLS_KEY')),
    minVersion: 'TLSv1.2',
  },
  (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      pool.query('SELECT 1').then(
        () => res.writeHead(200).end(),
        () => res.writeHead(503).end(),
      );
      return;
    }
    const supplied = Buffer.from(req.headers['x-evowork-audit-gateway'] ?? '');
    if (
      req.method !== 'POST' ||
      !['/enterprise/v1/audit/events', '/v1/responses'].includes(req.url) ||
      supplied.length !== serviceToken.length ||
      !timingSafeEqual(supplied, serviceToken)
    )
      return res.writeHead(403).end();
    gateway.emit('request', req, res);
  },
);
tls.listen(Number(process.env.PORT ?? 8795), '127.0.0.1');
