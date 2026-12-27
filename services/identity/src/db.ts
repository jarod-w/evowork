import { DatabaseSync } from 'node:sqlite';

import { IDENTITY_DDL } from './schema.js';

export interface SqliteLike {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
}

export function openIdentityDb(path: string): SqliteLike {
  const raw = new DatabaseSync(path);
  const db = raw as unknown as SqliteLike;
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(IDENTITY_DDL);
  migrateIdentityDb(db);
  return db;
}

/**
 * `CREATE TABLE IF NOT EXISTS` 不会给已有表加列。文件库要从 M10b 升上来。
 */
export function migrateIdentityDb(db: SqliteLike): void {
  if (!hasColumn(db, 'memberships', 'quota_class')) {
    db.exec(`ALTER TABLE memberships ADD COLUMN quota_class TEXT NOT NULL DEFAULT 'default'`);
  }
  if (!hasColumn(db, 'quota_accounts', 'quota_override')) {
    db.exec(`ALTER TABLE quota_accounts ADD COLUMN quota_override INTEGER NOT NULL DEFAULT 0`);
    // 已有行都是 setQuota 写的每人上限，不是班级默认。
    db.exec(`UPDATE quota_accounts SET quota_override = 1`);
  }
  if (!hasColumn(db, 'quota_accounts', 'period_month')) {
    db.exec(`ALTER TABLE quota_accounts ADD COLUMN period_month TEXT`);
  }
  if (!hasColumn(db, 'memberships', 'warn_opt_out')) {
    db.exec(`ALTER TABLE memberships ADD COLUMN warn_opt_out INTEGER NOT NULL DEFAULT 0`);
  }
  if (!hasColumn(db, 'identity_audit', 'target_ref')) {
    db.exec(`ALTER TABLE identity_audit ADD COLUMN target_ref TEXT`);
  }
  // 策略包生效面（11 §13.10 B'）。老库里的设备一律算"还没拉过"，
  // 这比假装它们已经拿到新包安全：管理端宁可多提示两台，也不能漏报。
  if (!hasColumn(db, 'devices', 'policy_pack_id')) {
    db.exec(`ALTER TABLE devices ADD COLUMN policy_pack_id TEXT`);
    db.exec(`ALTER TABLE devices ADD COLUMN policy_pulled_at INTEGER`);
  }
  if (hasTable(db, 'hosted_models') && !hasColumn(db, 'hosted_models', 'kind')) {
    db.exec(`ALTER TABLE hosted_models ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'`);
  }
  migrateDevicesCompositePk(db);
  migratePolicyPacks(db);
  db.exec(
    `INSERT OR IGNORE INTO quota_classes (tenant_id, name, tokens_limit)
     SELECT id, 'default', 0 FROM tenants`,
  );
  db.exec(
    `INSERT OR IGNORE INTO tenant_settings (tenant_id, warn_member, warn_percent, warn_admin)
     SELECT id, 1, 80, 1 FROM tenants`,
  );
}

function migrateDevicesCompositePk(db: SqliteLike): void {
  const cols = db.prepare(`PRAGMA table_info(devices)`).all() as { name: string; pk: number }[];
  const pkCols = cols.filter((col) => Number(col.pk) > 0);
  if (pkCols.length >= 2) return;
  db.exec(`CREATE TABLE devices_v2 (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    last_seen_at INTEGER NOT NULL,
    revoked_at INTEGER,
    policy_pack_id TEXT,
    policy_pulled_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`);
  db.exec(`INSERT OR IGNORE INTO devices_v2
    (id, user_id, name, platform, last_seen_at, revoked_at, policy_pack_id, policy_pulled_at)
    SELECT id, user_id, name, platform, last_seen_at, revoked_at, policy_pack_id, policy_pulled_at
    FROM devices`);
  db.exec(`DROP TABLE devices`);
  db.exec(`ALTER TABLE devices_v2 RENAME TO devices`);
}

function migratePolicyPacks(db: SqliteLike): void {
  if (!hasColumn(db, 'policy_packs', 'id')) {
    db.exec(`CREATE TABLE policy_packs_v2 (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      signature TEXT NOT NULL,
      kid TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      actor_user_id TEXT NOT NULL,
      revoked_at INTEGER
    )`);
    db.exec(`INSERT INTO policy_packs_v2
      (id, tenant_id, payload_json, signature, kid, issued_at, expires_at, actor_user_id, revoked_at)
      SELECT 'ppk_' || tenant_id, tenant_id, payload_json, signature, kid, issued_at, expires_at, actor_user_id, NULL
      FROM policy_packs`);
    db.exec(`DROP TABLE policy_packs`);
    db.exec(`ALTER TABLE policy_packs_v2 RENAME TO policy_packs`);
    return;
  }
  if (!hasColumn(db, 'policy_packs', 'revoked_at')) {
    db.exec(`ALTER TABLE policy_packs ADD COLUMN revoked_at INTEGER`);
  }
}

function hasTable(db: SqliteLike, table: string): boolean {
  const row = db
    .prepare(`SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { hit: number } | undefined;
  return row !== undefined;
}

function hasColumn(db: SqliteLike, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.some((col) => col.name === column);
}
