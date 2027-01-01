import { randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// 仅在桌面本机网关启用。父子任务共用随机编号，后台系统任务按自然月归集。
export function localBudgets(path: string) {
  const db = new DatabaseSync(path);
  db.exec(
    'PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS local_budget_refs(local_key TEXT PRIMARY KEY, budget_ref TEXT NOT NULL UNIQUE)',
  );
  db.exec(
    'CREATE TABLE IF NOT EXISTS local_billing_apps(thread_key TEXT PRIMARY KEY,app_id TEXT NOT NULL)',
  );
  const readApp = db.prepare('SELECT app_id FROM local_billing_apps WHERE thread_key=?');
  const root = db.prepare(`WITH RECURSIVE ancestors AS (
 SELECT thread_id,parent_thread_id FROM thread_projection WHERE thread_id=?
 UNION SELECT t.thread_id,t.parent_thread_id FROM thread_projection t JOIN ancestors a ON a.parent_thread_id=t.thread_id)
 SELECT thread_id FROM ancestors WHERE parent_thread_id IS NULL LIMIT 1`);
  const add = db.prepare('INSERT OR IGNORE INTO local_budget_refs VALUES(?,?)');
  const find = db.prepare('SELECT budget_ref FROM local_budget_refs WHERE local_key=?');
  return {
    close: () => db.close(),
    appFor: (thread?: string) => {
      if (!thread) return;
      const app = readApp.get(String(root.get(thread)?.thread_id ?? thread))?.app_id;
      return typeof app === 'string' ? app : undefined;
    },
    resolve: (thread?: string) => {
      const key = thread
        ? 'task:' + String(root.get(thread)?.thread_id ?? thread)
        : 'system:' + new Date().toISOString().slice(0, 7);
      add.run(key, randomUUID());
      return String(find.get(key)!.budget_ref);
    },
  };
}
// 内核的 x-client-request-id 可能是会话 ID。仅在本机派生单次调用键。
export function billingCallKey(
  headers: import('node:http').IncomingHttpHeaders,
  ref: string,
  raw: string,
) {
  const token = headers['idempotency-key'];
  const meta = headers['x-codex-turn-metadata'];
  let turn: unknown;
  if (typeof meta === 'string') {
    try {
      turn = JSON.parse(meta)?.turn_id;
    } catch {
      /* 缺省按独立请求计 */
    }
  }
  const client = headers['x-client-request-id'];
  const call =
    typeof token === 'string' && token
      ? ['explicit', token]
      : typeof turn === 'string' && turn
        ? ['turn', turn, raw]
        : typeof client === 'string' && client && client !== headers['thread-id']
          ? ['client', client, raw]
          : undefined;
  return call
    ? createHash('sha256')
        .update(JSON.stringify([ref, ...call]))
        .digest('hex')
    : randomUUID();
}
export function meteredBody(raw: string, budgetRef: string) {
  const body = JSON.parse(raw) as Record<string, unknown>;
  delete body.client_metadata;
  delete body.thread_id;
  delete body.threadId;
  body.prompt_cache_key = createHash('sha256').update(budgetRef).digest('hex');
  return JSON.stringify(body);
}
