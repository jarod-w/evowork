// Same-host investigation service. Only the authenticated identity proxy supplies tenant and who.
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { decrypt } from './decrypt.mjs';

class InvalidQuery extends Error {}
function identifier(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value))
    throw new InvalidQuery();
  return value;
}

function date(value) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || Math.abs(value) > 8640000000000000) throw new InvalidQuery();
  return new Date(value).toISOString();
}

// Reassemble each request independently. Never join text over a missing segment.
export function transcript(rows, tenant, keys) {
  const events = [];
  const requests = new Map();
  for (const row of rows) {
    const { type, seq, request, timestamp } = row.metadata;
    const content = decrypt(row, tenant, keys);
    if (type === 'user.submitted' || type === 'reply.finalized') {
      events.push({
        kind: type === 'user.submitted' ? 'submitted' : 'finalized',
        at: timestamp,
        text: content?.text ?? null,
      });
    } else if (request) {
      if (!requests.has(request)) requests.set(request, []);
      requests.get(request).push({ type, seq, timestamp, content });
    }
  }
  for (const [request, parts] of requests) {
    parts.sort((a, b) => a.seq - b.seq);
    const start = parts[0];
    const last = parts.at(-1);
    const ended = last.type === 'model.ended' ? last.content : null;
    const usage = ended?.usage;
    const missing = parts.some((part, i) => part.seq !== i || !part.content);
    const output = parts.filter((p) => p.type === 'model.output');
    events.push({
      kind: 'model',
      at: start.timestamp,
      request,
      model: start.content?.model,
      state: ended?.state ?? 'unknown',
      input: usage?.input_tokens,
      output: usage?.output_tokens,
      tools: output.flatMap((p) => (p.content?.tool ? [p.content.tool] : [])),
      incomplete: missing || !ended || start.type !== 'model.started',
      text: output
        .map(
          (p, i) =>
            (p.seq !== (output[i - 1]?.seq ?? 0) + 1 ? '〔缺少分段〕' : '') +
            (p.content ? (p.content.text ?? '') : '〔正文不可用〕'),
        )
        .join(''),
    });
  }
  const order = { submitted: 0, model: 1, finalized: 2 };
  return events.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
}

function page(rows) {
  return {
    items: rows.slice(0, 20).map((row) => ({ ...row, at: new Date(row.at).getTime() })),
    more: rows.length > 20,
  };
}

export async function investigate(db, keys, path, { tenant, who, query }) {
  if (!identifier(tenant) || !identifier(who) || !query || typeof query !== 'object')
    throw new InvalidQuery();
  if (path === '/history') {
    const before = query.before ?? null;
    if (
      before !== null &&
      (typeof before !== 'string' ||
        !/^[1-9][0-9]{0,18}$/.test(before) ||
        BigInt(before) > 9223372036854775807n)
    )
      throw new InvalidQuery();
    const result = await db.query('SELECT * FROM audit.web_history($1,$2,$3)', [
      tenant,
      who,
      before,
    ]);
    return page(result.rows);
  }
  if (path === '/search') {
    const { actor, thread, from, until, cursor } = query;
    if (from != null && until != null && from >= until) throw new InvalidQuery();
    const result = await db.query('SELECT * FROM audit.web_page($1,$2,$3,$4,$5,$6,$7,$8)', [
      tenant,
      who,
      identifier(actor),
      identifier(thread),
      date(from),
      date(until),
      date(cursor?.at),
      identifier(cursor?.id),
    ]);
    return page(result.rows);
  }
  const id = identifier(query.id);
  const reason = typeof query.reason === 'string' ? query.reason.trim() : '';
  if (
    !['/read', '/extract'].includes(path) ||
    !id ||
    !reason ||
    reason.length > 500 ||
    reason.includes('\0')
  )
    throw new InvalidQuery();
  // Separate auto-committed statements. web_fetch refuses uncommitted tickets.
  const ticket = (
    await db.query('SELECT audit.web_start($1,$2,$3,$4,$5) AS id', [
      tenant,
      who,
      id,
      reason,
      path.slice(1),
    ])
  ).rows[0].id;
  if (path === '/extract') return { authorized: Boolean(ticket) };
  if (!ticket) return { events: [] };
  const result = await db.query('SELECT * FROM audit.web_fetch($1,$2,$3)', [tenant, who, ticket]);
  if (result.rows.length > 10000) throw new RangeError();
  return { events: transcript(result.rows, tenant, keys) };
}

export function createReader(db, keys, token) {
  const expected = Buffer.from(token);
  if (expected.length < 32) throw new Error('Missing or short EVOWORK_AUDIT_READER_TOKEN');
  return createServer(async (req, res) => {
    function reply(status, body) {
      res.writeHead(status, {
        'cache-control': 'no-store',
        'content-type': 'application/json; charset=utf-8',
      });
      res.end(JSON.stringify(body));
    }
    const supplied = Buffer.from(req.headers['x-audit-token'] ?? '');
    if (
      req.method !== 'POST' ||
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    )
      return reply(403, {});
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) throw new InvalidQuery();
        chunks.push(chunk);
      }
      let data;
      try {
        data = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        throw new InvalidQuery();
      }
      reply(200, await investigate(db, keys, req.url, data));
    } catch (error) {
      if (error.code === '42501')
        return reply(403, {
          error: { code: 'investigator-required', message: '需要本租户的对话调查授权。' },
        });
      if (error instanceof InvalidQuery)
        return reply(400, {
          error: { code: 'invalid-query', message: '请检查查询条件或调查事由。' },
        });
      if (error instanceof RangeError)
        return reply(413, {
          error: { code: 'too-large', message: '这一轮记录过多，请使用企业调查工具调阅。' },
        });
      reply(503, {
        error: { code: 'read-failed', message: '无法读取对话，请检查归档服务和密钥配置。' },
      });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
  const db = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 4,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  db.on('error', () => process.stderr.write('audit_reader_connection_failed\n'));
  const server = createReader(
    db,
    JSON.parse(process.env.EVOWORK_AUDIT_READ_KEYS),
    process.env.EVOWORK_AUDIT_READER_TOKEN ?? '',
  );
  server.listen(Number(process.env.EVOWORK_AUDIT_READER_PORT ?? 8794), '127.0.0.1');
}
