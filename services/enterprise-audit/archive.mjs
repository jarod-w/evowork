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
