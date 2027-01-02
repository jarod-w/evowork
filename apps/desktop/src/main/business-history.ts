import { readMeta, writeMeta, type Store } from '@evowork/store';
import type { RendererEvent, RenderItemView } from '../shared/ipc.js';
import { ledgerItem, visibleHistory, resultHistoryKey } from '../shared/history-access.js';

// 只保存权限指纹，不复制对话内容。回放时不能拿今天的权限给旧回合补签。
export function createBusinessHistory(
  store: Store,
  initial: string | undefined,
  load: () => Promise<string | undefined>,
) {
  let current = initial;
  const turnKey = (id: string) => 'business.turn.' + id;
  const taskKey = (id: string) => 'business.task.' + id;
  function annotate(task: string, items: readonly RenderItemView[]) {
    let business = !!readMeta(store.db, taskKey(task));
    if (!business && items.some(ledgerItem)) {
      business = true;
      writeMeta(store.db, taskKey(task), '1');
    }
    const keys = new Map<string, string | undefined>();
    for (const item of items) {
      const key = resultHistoryKey(item);
      const id = item._turnId;
      if (key && typeof id === 'string' && readMeta(store.db, turnKey(id)) !== key) {
        writeMeta(store.db, turnKey(id), '');
      }
    }
    return items.map((item) => {
      const id = item._turnId;
      if (typeof id === 'string' && !keys.has(id)) keys.set(id, readMeta(store.db, turnKey(id)));
      return {
        ...item,
        _historyKey: typeof id === 'string' ? keys.get(id) : undefined,
        ...(business ? { _businessHistory: true } : {}),
      };
    });
  }
  function filter(task: string, items: readonly RenderItemView[]) {
    return visibleHistory(annotate(task, items), current);
  }
  function translate(event: RendererEvent): RendererEvent {
    if (event.type === 'turn-started' && readMeta(store.db, turnKey(event.turnId)) === undefined)
      writeMeta(store.db, turnKey(event.turnId), current ?? '');
    if (event.type === 'item') return { ...event, item: annotate(event.taskId, [event.item])[0]! };
    if (event.type === 'task-restored')
      return {
        ...event,
        history: { ...event.history, items: filter(event.taskId, event.history.items) },
      };
    return event;
  }
  return {
    translate,
    filter,
    update(key: string | undefined) {
      current = key;
    },
    async refresh() {
      current = await load().catch(() => undefined);
    },
  };
}
