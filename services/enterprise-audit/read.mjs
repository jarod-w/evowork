// Authorized investigator CLI. DATABASE_URL must identify the individual DB login.
// Output is sensitive; no content is printed before the access record commits.
import { createDecipheriv, hkdfSync } from 'node:crypto';
import pg from 'pg';

const [tenant, thread, reason] = process.argv.slice(2);
if (!tenant || !thread || !reason?.trim() || !process.env.DATABASE_URL)
  throw new Error('Usage: node read.mjs <tenant> <thread> <investigation reason>');
const keys = JSON.parse(process.env.EVOWORK_AUDIT_READ_KEYS ?? '{}');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await db.connect();
  const ticket = await db.query('SELECT audit.start_read($1,$2,$3) AS id', [
    tenant,
    thread,
    reason,
  ]);
  const result = await db.query('SELECT * FROM audit.fetch_read($1)', [ticket.rows[0].id]);
  for (const row of result.rows) {
    const meta = row.metadata;
    let content = null;
    if (row.ciphertext) {
      const key = hkdfSync(
        'sha256',
        Buffer.from(keys[meta.keyVersion], 'base64'),
        tenant,
        'audit-content',
        32,
      );
      const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key), row.nonce);
      decipher.setAuthTag(row.tag);
      decipher.setAAD(
        Buffer.from(
          JSON.stringify([
            Object.entries(meta).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
            row.digest,
          ]),
        ),
      );
      content = JSON.parse(
        Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString(),
      );
    }
    process.stdout.write(JSON.stringify({ ...meta, content }) + '\n');
  }
} catch {
  process.stderr.write('audit_read_failed\n');
  process.exitCode = 1;
} finally {
  await db.end();
}
