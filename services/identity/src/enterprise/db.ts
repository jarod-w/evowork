import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  generateEs256KeyPair,
  generateMlDsa65KeyPair,
  PQC_SIG_ALG,
  type Es256KeyPair,
  type MlDsa65KeyPair,
} from '@evowork/account';
import { encryptSecret, decryptSecret } from '../secret-box.js';
import type { Mailer } from '../mailer.js';
import type { SmsProvider } from './sms-provider.js';
import { SMS_DDL, ACCOUNT_DDL, ENTERPRISE_DDL, GOVERNANCE_DDL } from './schema.js';

export type Db = PoolClient;
export interface Config {
  investigation?: {
    tenants: Set<string>;
    token: string;
    port: number;
    gateway?: { origin: string; token: string };
  };
  pool: Pool;
  sms?: SmsProvider;
  modelFetch?: typeof fetch;
  lookupUsage?: (requestId: string) => Promise<Record<string, number> | undefined>;
  master: Buffer;
  internalToken: string;
  businessHubUrl: string;
  consoleOrigin: string;
  mailer: Mailer;
  operator?: { email: string; password: string; secret: string };
}
export interface Context extends Config {
  request?: {
    session: string;
    ip: string;
    after: (job: () => Promise<void>, background?: boolean) => void;
  };
  keys: Es256KeyPair;
  pqcKeys: MlDsa65KeyPair;
}
export const id = randomUUID;
export const token = () => randomBytes(32).toString('base64url');
export const digest = (v: string) => createHash('sha256').update(v).digest('hex');
export const email = z.email().max(254).toLowerCase();
export const name = z.string().trim().min(1).max(100);
export const amount = z.int().min(0).max(1_000_000_000_000);
export const position = z.enum(['general', 'sales', 'buyer', 'warehouse', 'finance', 'boss']);
export const month = () => new Date().toISOString().slice(0, 7);
export class Problem extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}
export function check(value: unknown, status = 403, message = '无访问权限'): asserts value {
  if (!value) throw new Problem(status, message);
}
export async function transaction<T>(pool: Pool, fn: (db: Db) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const value = await fn(db);
    await db.query('COMMIT');
    return value;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}
export async function migrate(config: Config): Promise<Context> {
  const keys = await transaction(config.pool, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(746112003)');
    await db.query('CREATE TABLE IF NOT EXISTS identity_migrations (version INT PRIMARY KEY)');
    if (
      (await db.query('INSERT INTO identity_migrations VALUES(1) ON CONFLICT DO NOTHING')).rowCount
    ) {
      await db.query(ENTERPRISE_DDL);
      const key = generateEs256KeyPair();
      await db.query('INSERT INTO signing_keys VALUES ($1,$2)', [
        key.kid,
        encryptSecret(config.master, JSON.stringify(key)),
      ]);
    }
    if (
      (await db.query('INSERT INTO identity_migrations VALUES(2) ON CONFLICT DO NOTHING')).rowCount
    )
      await db.query(GOVERNANCE_DDL);
    if (
      (await db.query('INSERT INTO identity_migrations VALUES(3) ON CONFLICT DO NOTHING')).rowCount
    )
      await db.query(ACCOUNT_DDL);
    if (
      (await db.query('INSERT INTO identity_migrations VALUES(4) ON CONFLICT DO NOTHING')).rowCount
    )
      await db.query(`ALTER TABLE memberships ADD COLUMN member_name varchar(60);
 ALTER TABLE credit_reservations ADD COLUMN lookup_after timestamptz;
 CREATE INDEX unresolved_credits ON credit_reservations (lookup_after,expires_at) WHERE status='unknown'`);
    if (
      (await db.query('INSERT INTO identity_migrations VALUES(5) ON CONFLICT DO NOTHING')).rowCount
    )
      await db.query(`ALTER TABLE credit_reservations ADD COLUMN app_id text;
    ALTER TABLE credit_pauses ADD COLUMN paused_at timestamptz NOT NULL DEFAULT '-infinity';
    ALTER TABLE credit_pauses ALTER COLUMN paused_at SET DEFAULT now();
    DROP INDEX pending_budget;
    CREATE UNIQUE INDEX pending_budget ON budget_topup_requests(tenant_id,requested_by,budget_ref,period_month) WHERE status='pending';`);
    if (
      (await db.query('INSERT INTO identity_migrations VALUES(6) ON CONFLICT DO NOTHING')).rowCount
    )
      await db.query(`ALTER TABLE credit_task_totals ADD COLUMN business_history_key text;
      UPDATE credit_task_totals t SET business_history_key='' WHERE EXISTS (
        SELECT 1 FROM credit_charge_records r WHERE r.tenant_id=t.tenant_id AND r.budget_ref=t.budget_ref AND r.app_id LIKE 'psi.%'
      )`);
    if (
      (await db.query('INSERT INTO identity_migrations VALUES(7) ON CONFLICT DO NOTHING')).rowCount
    )
      await db.query(SMS_DDL);
    const readKeys = async () => {
      const result = await db.query<{ key_enc: string }>('SELECT key_enc FROM signing_keys');
      const decoded = result.rows.map((r) => JSON.parse(decryptSecret(config.master, r.key_enc)));
      const es256 = decoded.find((k) => typeof k?.privatePem === 'string') as
        Es256KeyPair | undefined;
      const pqc = decoded.find((k) => k?.alg === PQC_SIG_ALG) as MlDsa65KeyPair | undefined;
      return { es256, pqc };
    };
    let loaded = await readKeys();
    if (!loaded.pqc) {
      const pqcKey = generateMlDsa65KeyPair();
      await db.query('INSERT INTO signing_keys VALUES ($1,$2) ON CONFLICT DO NOTHING', [
        pqcKey.kid,
        encryptSecret(config.master, JSON.stringify(pqcKey)),
      ]);
      loaded = await readKeys();
    }
    return { keys: loaded.es256!, pqcKeys: loaded.pqc! };
  });
  return { ...config, ...keys };
}
export async function lockCompany(db: Db, t: string) {
  const row = (
    await db.query("SELECT * FROM tenants WHERE id=$1 AND kind='company' FOR UPDATE", [t])
  ).rows[0];
  check(row, 404, '未找到公司');
  return row;
}
export async function bump(db: Db, t: string) {
  await db.query('UPDATE tenants SET authz_version=authz_version+1 WHERE id=$1', [t]);
  await db.query("SELECT pg_notify('identity_authz',$1)", [t]);
}
export async function checkSeats(db: Db, t: string) {
  const counts = (
    await db.query(
      `SELECT seats_limit,(SELECT count(*) FROM memberships WHERE tenant_id=$1 AND seat_assigned) used FROM tenants WHERE id=$1`,
      [t],
    )
  ).rows[0];
  check(Number(counts.used) <= counts.seats_limit, 409, '席位不足，请联系运营增购');
}
export async function invite(db: Db, ctx: Context, address: string) {
  const user = (
    await db.query(
      'INSERT INTO users(id,email) VALUES($1,$2) ON CONFLICT(email) DO UPDATE SET email=excluded.email RETURNING id,password_hash',
      [id(), address],
    )
  ).rows[0];
  if (user.password_hash) return;
  const raw = token();
  await db.query('DELETE FROM invitations WHERE user_id=$1 AND tenant_id IS NULL AND NOT reset', [
    user.id,
  ]);
  await db.query(
    "INSERT INTO invitations(digest,user_id,expires_at) VALUES($1,$2,now()+interval '48 hours')",
    [digest(raw), user.id],
  );
  return {
    userId: String(user.id),
    send: async () => ctx.mailer.send({ to: address, template: 'verify', token: raw }),
  };
}
