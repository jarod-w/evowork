// Run against a disposable PostgreSQL database after applying schema.sql.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { archiveBatch } from './worker.mjs';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to a test database');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const tenant = 'integration-' + randomUUID();
const now = Date.now();
const record = {
  version: 1,
  tenant,
  event: 'evt',
  actor: 'user',
  thread: 'thread',
  turn: 'turn',
  request: 'request',
  type: 'model.output',
  seq: 1,
  timestamp: now,
  expires: now + 60000,
  digest: 'digest',
  nonce: 'AA==',
  tag: 'AA==',
  ciphertext: 'AQ==',
};
const message = (record) => ({ value: Buffer.from(JSON.stringify(record)) });
try {
  await db.connect();
  await archiveBatch(db, [message(record)]);
  await archiveBatch(db, [message(record), message({ ...record, digest: 'conflicting' })]);
  const count = async (table) =>
    Number(
      (await db.query('SELECT count(*) FROM audit.' + table + ' WHERE tenant=$1', [tenant])).rows[0]
        .count,
    );
  assert.equal(await count('event'), 1);
  assert.equal(await count('payload'), 1);
  assert.equal(await count('conflict'), 1);
  await assert.rejects(
    archiveBatch(db, [message({ ...record, event: 'second', seq: 2 }), message({ version: -1 })]),
  );
  assert.equal(await count('event'), 1);
  await archiveBatch(db, [message({ ...record, event: 'expired', seq: 2, expires: now - 1 })]);
  assert.equal(await count('event'), 2);
  assert.equal(await count('payload'), 1);
  await assert.rejects(db.query('SELECT audit.start_read($1,$2,$3)', [tenant, 'thread', 'test']));
  await db.query('INSERT INTO audit.investigator VALUES (session_user,$1)', [tenant]);
  const ticket = (
    await db.query('SELECT audit.start_read($1,$2,$3) AS id', [tenant, 'thread', 'test'])
  ).rows[0].id;
  assert.equal((await db.query('SELECT * FROM audit.fetch_read($1)', [ticket])).rowCount, 2);
  assert.equal(await count('access'), 1);
  process.stdout.write(
    'PostgreSQL transaction, replay, conflict, expiry and investigation checks passed\n',
  );
} finally {
  await db.end();
}
