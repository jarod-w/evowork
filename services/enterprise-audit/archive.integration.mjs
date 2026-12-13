// Run against a disposable PostgreSQL database after applying schema.sql.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { archiveBatch } from './archive.mjs';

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
  const submission = {
    ...record,
    type: 'user.submitted',
    request: null,
    seq: 0,
    device: 'a',
    event: 'submit',
  };
  await archiveBatch(db, [
    message(submission),
    message({ ...submission, event: 'other', actor: 'elsewhere' }),
    message({ ...submission, event: 'different', device: 'b' }),
    message({ ...submission, event: 'expired-input', expires: now - 1, turn: 'old' }),
  ]);
  const search = (who, t = tenant) =>
    db.query('SELECT * FROM audit.web_page($1,$2,$3,$4,NULL,NULL,NULL,NULL)', [
      t,
      who,
      'user',
      'thread',
    ]);
  const begin = (purpose, reason = 'verify', event = 'submit') =>
    db.query('SELECT audit.web_start($1,$2,$3,$4,$5) AS id', [
      tenant,
      'admin',
      event,
      reason,
      purpose,
    ]);
  const fetchTurn = (id) =>
    db.query('SELECT * FROM audit.web_fetch($1,$2,$3)', [tenant, 'admin', id]);
  const history = (actor, before = null, t = tenant) =>
    db.query('SELECT * FROM audit.web_history($1,$2,$3)', [t, actor, before]);
  await assert.rejects(history('admin'));
  await assert.rejects(search('admin'));
  await db.query('INSERT INTO audit.web_investigator VALUES (session_user,$1,$2)', [
    tenant,
    'admin',
  ]);
  await assert.rejects(search('other'));
  await assert.rejects(search('admin', tenant + '-other'));
  await assert.rejects(begin('read', ' '));
  const initial = await search('admin');
  assert.equal(initial.rowCount, 3);
  assert.equal(initial.rows.find((row) => row.id === 'expired-input').status, 'expired');
  assert.equal(initial.rows.find((row) => row.id === 'submit').status, 'archiving');
  assert.equal((await begin('extract')).rows[0].id, null);
  await assert.rejects(history('other'));
  await assert.rejects(history('admin', null, tenant + '-other'));
  assert.equal((await history('admin')).rowCount, 0);
  await db.query('BEGIN');
  const webTicket = (await begin('read')).rows[0].id;
  assert.equal((await fetchTurn(webTicket)).rowCount, 0);
  await db.query('COMMIT');
  const result = await fetchTurn(webTicket);
  assert.deepEqual(
    result.rows.map((row) => row.metadata.event),
    ['submit'],
  );
  assert.equal((await fetchTurn((await begin('extract')).rows[0].id)).rowCount, 0);
  assert.equal((await begin('extract', 'test', 'expired-input')).rows[0].id, null);
  assert.equal(
    (await fetchTurn((await begin('read', 'test', 'expired-input')).rows[0].id)).rows[0].ciphertext,
    null,
  );
  const entries = (await history('admin')).rows;
  assert.deepEqual(
    entries.map((row) => row.purpose),
    ['read', 'extract', 'read'],
  );
  assert.equal(entries.at(-1).id, String(webTicket));
  assert.equal((await history('admin', entries[1].id)).rowCount, 1);
  await db.query('INSERT INTO audit.web_investigator VALUES(session_user,$1,$2)', [
    tenant,
    'other',
  ]);
  assert.equal((await history('other')).rowCount, 0);
  const segment = (event, kind, seq) =>
    message({ ...record, device: 'a', event, type: kind, seq, request: 'second-model' });
  await archiveBatch(db, [segment('start', 'model.started', 0), segment('end', 'model.ended', 2)]);
  const status = async (id) => (await search('admin')).rows.find((row) => row.id === id).status;
  assert.equal(await status('submit'), 'archiving');
  await archiveBatch(db, [segment('middle', 'model.output', 1)]);
  assert.equal(await status('submit'), 'archived');
  assert.equal(await status('different'), 'archiving');
  await archiveBatch(db, [
    message({ ...submission, turn: 'unresolved', event: 'stale', timestamp: now - 360000 }),
  ]);
  assert.equal(await status('stale'), 'unknown');
  await db.query('DELETE FROM audit.web_investigator WHERE tenant=$1', [tenant]);
  assert.equal((await fetchTurn(webTicket)).rowCount, 0);
  await assert.rejects(history('admin'));
  process.stdout.write(
    'PostgreSQL transaction, replay, conflict, expiry and investigation checks passed\n',
  );
} finally {
  await db.end();
}
