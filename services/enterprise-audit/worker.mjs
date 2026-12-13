// Kafka offsets advance only after PostgreSQL commits. Retried transactions never
// recreate expired payloads or silently overwrite an event with a different digest.
import kafkaJs from 'kafkajs';
import pg from 'pg';
import { pathToFileURL } from 'node:url';

import { archiveBatch } from './archive.mjs';
export { archiveBatch };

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
