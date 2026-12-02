// Kafka offsets advance only after PostgreSQL commits. Retried transactions never
// recreate expired payloads or silently overwrite an event with a different digest.
import kafkaJs from 'kafkajs';
import pg from 'pg';
import { pathToFileURL } from 'node:url';

export async function archiveBatch(db, messages) {
  await db.query('BEGIN');
  try {
    for (const message of messages) {
      const record = JSON.parse(message.value.toString('utf8'));
      const { digest, nonce, tag, ciphertext, ...meta } = record;
      if (
        meta.version !== 1 ||
        !meta.tenant ||
        !meta.event ||
        !digest ||
        !Number.isSafeInteger(meta.timestamp) ||
        !Number.isSafeInteger(meta.expires)
      )
        throw new Error('Invalid audit envelope');
      await db.query("SELECT set_config('audit.tenant',$1,true)", [meta.tenant]);
      const keys = [meta.tenant, meta.event];
      const inserted = await db.query(
        `INSERT INTO audit.event (tenant,event,actor,thread,turn_ref,request_id,kind,seq,occurred_at,expires_at,metadata,digest)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,to_timestamp($9::float8/1000),to_timestamp($10::float8/1000),$11,$12)
         ON CONFLICT (tenant,event) DO NOTHING RETURNING event`,
        [
          ...keys,
          meta.actor,
          meta.thread,
          meta.turn,
          meta.request,
          meta.type,
          meta.seq,
          meta.timestamp,
          meta.expires,
          meta,
          digest,
        ],
      );
      if (!inserted.rowCount) {
        const old = await db.query(
          'SELECT digest FROM audit.event WHERE tenant=$1 AND event=$2',
          keys,
        );
        if (old.rows[0]?.digest !== digest) {
          await db.query(
            'INSERT INTO audit.conflict(tenant,event,digest) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
            [...keys, digest],
          );
          process.stderr.write('audit_event_conflict\n');
        }
        continue;
      }
      await db.query(
        `INSERT INTO audit.payload (tenant,event,nonce,tag,ciphertext,expires_at)
         SELECT $1,$2,$3,$4,$5,to_timestamp($6::float8/1000) WHERE to_timestamp($6::float8/1000)>now()`,
        [
          ...keys,
          Buffer.from(nonce, 'base64'),
          Buffer.from(tag, 'base64'),
          Buffer.from(ciphertext, 'base64'),
          meta.expires,
        ],
      );
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function run() {
  function setting(name) {
    const value = process.env[name];
    if (!value) throw new Error('Missing ' + name);
    return value;
  }
  const topic = setting('EVOWORK_AUDIT_TOPIC');
  const pool = new pg.Pool({
    connectionString: setting('DATABASE_URL'),
    max: 2,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  pool.on('error', () => process.stderr.write('audit_archive_connection_failed\n'));
  const kafka = new kafkaJs.Kafka({
    clientId: 'evowork-audit-archive',
    brokers: setting('EVOWORK_AUDIT_BROKERS').split(','),
    ssl: true,
    logLevel: kafkaJs.logLevel.NOTHING,
    ...(process.env.EVOWORK_AUDIT_SASL_USER
      ? {
          sasl: {
            mechanism: 'scram-sha-512',
            username: process.env.EVOWORK_AUDIT_SASL_USER,
            password: setting('EVOWORK_AUDIT_SASL_PASSWORD'),
          },
        }
      : {}),
  });
  const consumer = kafka.consumer({
    groupId: 'evowork-audit-archive-v1',
    allowAutoTopicCreation: false,
  });
  await consumer.connect();
  await consumer.subscribe({ topic, fromBeginning: true });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    await consumer.disconnect();
    await pool.end();
  }
  process.once('SIGTERM', () => void stop());
  process.once('SIGINT', () => void stop());
  await consumer.run({
    autoCommit: false,
    eachBatchAutoResolve: false,
    async eachBatch({ batch, resolveOffset, heartbeat, isRunning, isStale }) {
      for (let i = 0; i < batch.messages.length && isRunning() && !isStale(); i += 32) {
        const slice = batch.messages.slice(i, i + 32);
        for (;;) {
          if (!isRunning() || isStale()) return;
          let db;
          try {
            db = await pool.connect();
            await archiveBatch(db, slice);
            break;
          } catch {
            // Avoid logging SQL parameters, broker payloads or database error details.
            process.stderr.write('audit_archive_batch_failed\n');
          } finally {
            db?.release();
          }
          await heartbeat();
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        await heartbeat();
        if (isStale() || !isRunning()) return;
        const offset = slice.at(-1).offset;
        await consumer.commitOffsets([
          { topic, partition: batch.partition, offset: (BigInt(offset) + 1n).toString() },
        ]);
        resolveOffset(offset);
      }
    },
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run().catch(() => {
    console.error('audit_archive_start_failed');
    process.exitCode = 1;
  });
