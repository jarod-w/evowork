import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { localBudgets, meteredBody } from '../src/budget-ref.js';
it('预算编号在进程重启后保留，子任务继承，转发不携带本机会话 ID', () => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  const path = join(dir, 'db');
  try {
    const db = new DatabaseSync(path);
    db.exec(
      "CREATE TABLE thread_projection(thread_id TEXT PRIMARY KEY,parent_thread_id TEXT);INSERT INTO thread_projection VALUES('private-root',NULL),('private-sub','private-root')",
    );
    db.close();
    const a = localBudgets(path);
    const writer = new DatabaseSync(path);
    const set = writer.prepare(
      "insert or replace into local_billing_apps values('private-root',?)",
    );
    set.run('psi.inventory');
    expect(a.appFor('private-sub')).toBe('psi.inventory');
    set.run('psi.purchase');
    expect(a.appFor('private-root')).toBe('psi.purchase');
    expect(a.appFor('another')).toBeUndefined();
    writer.close();
    const ref = a.resolve('private-sub');
    expect(ref).toBe(a.resolve('private-root'));
    expect(ref).not.toBe(a.resolve());
    a.close();
    const b = localBudgets(path);
    expect(b.resolve('private-root')).toBe(ref);
    const outgoing = meteredBody(
      JSON.stringify({
        thread_id: 'private-root',
        prompt_cache_key: 'private-root',
        client_metadata: { id: 'private-root' },
        input: [],
      }),
      ref,
    );
    expect(outgoing).not.toContain('private-root');
    expect(JSON.parse(outgoing).prompt_cache_key).toHaveLength(64);
    b.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
