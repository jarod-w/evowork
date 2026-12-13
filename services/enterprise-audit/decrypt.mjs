import { createDecipheriv, hkdfSync } from 'node:crypto';

export function decrypt(row, tenant, keys) {
  const meta = row.metadata;
  let content = null;
  if (meta.tenant !== tenant) throw new Error('Invalid tenant');
  if (row.ciphertext && meta.expires > Date.now()) {
    if (
      !Object.hasOwn(keys, meta.keyVersion) ||
      Buffer.from(keys[meta.keyVersion], 'base64').length !== 32
    )
      throw new Error('Unknown audit key');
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
  return content;
}
