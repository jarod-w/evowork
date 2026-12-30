import { Pool } from 'pg';
import { migrate } from './schema.js';
import { hubServer, identityReader } from './server.js';
const env = process.env;
const uri = env.EVOWORK_BUSINESS_DATABASE_URL;
if (!uri || uri === env.EVOWORK_IDENTITY_DATABASE_URL)
  throw new Error('请配置独立的 PostgreSQL 业务库');
const pool = new Pool({ connectionString: uri, connectionTimeoutMillis: 5000 });
await migrate(pool);
const reader = identityReader(
  env.EVOWORK_IDENTITY_ORIGIN ?? '',
  env.EVOWORK_IDENTITY_INTERNAL_TOKEN ?? '',
);
const server = hubServer(
  pool,
  reader,
  env.EVOWORK_CONSOLE_ORIGIN ? new URL(env.EVOWORK_CONSOLE_ORIGIN).origin : undefined,
);
server.listen(Number(env.EVOWORK_BUSINESS_PORT ?? 8792), '127.0.0.1');
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => server.close(() => void pool.end()));
