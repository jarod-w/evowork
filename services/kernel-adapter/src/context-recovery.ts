import { readMeta, writeMeta, type Store } from '@evowork/store';
import type { UiEvent } from './events.js';

// The kernel marks cumulative usage full on overflow, but its pre-turn check uses
// the last usage delta. After several turns that delta can be below the limit.
// Persist only the recovery marker, never the failing request or its error text.
export function createContextRecovery(store: Store) {
  const key = (id: string) => `evowork.contextOverflow.${id}`;
  const pending = new Map<
    string,
    { turnId?: string; compacted: boolean; finish: (success: boolean) => void }
  >();

  function observe(event: UiEvent) {
    if (!('threadId' in event) || !event.threadId) return;
    const id = event.threadId;
    const wait = pending.get(id);
    if (event.type === 'task-removed') {
      wait?.finish(false);
      store.db.prepare('DELETE FROM meta WHERE key = ?').run(key(id));
    } else if (wait) {
      if (event.type === 'turn-started') wait.turnId ??= event.turnId;
      if (
        event.type === 'item-completed' &&
        event.item.type === 'contextCompaction' &&
        event.turnId &&
        event.turnId === wait.turnId
      )
        wait.compacted = true;
      if (event.type === 'turn-completed' && event.turnId === wait.turnId) {
        wait.finish(event.status === 'completed' && wait.compacted);
      }
    }
  }

  return {
    observe,
    mark: (id: string) => writeMeta(store.db, key(id), '1'),
    needed: (id: string) => Boolean(readMeta(store.db, key(id))),
    inProgress: (id: string) => pending.has(id),
    cancelAll() {
      for (const wait of pending.values()) wait.finish(false);
    },
    async beforeSend(id: string, start: () => Promise<unknown>, force = false) {
      if (!force && !readMeta(store.db, key(id))) return;
      if (pending.has(id)) throw new Error('正在压缩这条对话，请稍后再发送。');
      const done = new Promise<boolean>((finish) => {
        pending.set(id, { compacted: false, finish });
      });
      const timer = setTimeout(() => pending.get(id)?.finish(false), 120_000);
      try {
        // The empty RPC reply acknowledges scheduling only. A failed or
        // interrupted compaction must never release the original user input.
        await start();
        if (!(await done))
          throw new Error(
            '对话压缩未完成，本条消息未发送。可稍后重试，或在同一工作目录新建任务，说明进度和剩余要求。',
          );
        store.db.prepare('DELETE FROM meta WHERE key = ?').run(key(id));
      } finally {
        clearTimeout(timer);
        pending.delete(id);
      }
    },
  };
}
