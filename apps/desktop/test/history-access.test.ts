/** @vitest-environment node */
import { it, expect } from 'vitest';
import { openStore } from '@evowork/store';
import { createBusinessHistory } from '../src/main/business-history.js';
import { visibleHistory } from '../src/shared/history-access.js';
const old = {
  id: '1',
  type: 'mcpToolCall',
  server: 'business_ledger',
  _historyKey: 'org',
  _turnId: 'a',
  result: '旧报价',
};
const reply = { id: '2', type: 'agentMessage', text: '旧客户', _turnId: 'b', _historyKey: 'org' };
const fresh = {
  id: '3',
  type: 'agentMessage',
  text: '无权查询',
  _turnId: 'c',
  _historyKey: 'self',
};
it('撤权后同时隐藏工具、回复和后续转述，保留新回合', () => {
  const items = [old, reply, fresh];
  expect(visibleHistory([old, reply], 'org')).toEqual([old, reply]);
  const filtered = visibleHistory(items, 'self');
  expect(JSON.stringify(filtered)).not.toContain('旧');
  expect(filtered.at(-1)).toEqual(fresh);
  expect(JSON.stringify(filtered)).toContain('已隐藏');
});
it('旧版无标记和权限读取失败时关闭业务历史，不影响普通对话', () => {
  expect(
    JSON.stringify(visibleHistory([{ ...old, _historyKey: undefined }, reply], undefined)),
  ).not.toContain('旧');
  expect(visibleHistory([reply], 'self')).toEqual([reply]);
});
it('回合中途变更权限时隐藏整轮，重开后没有原始工具项也不能复述', () => {
  const store = openStore({ path: ':memory:' });
  try {
    const key = 'a'.repeat(64);
    const access = createBusinessHistory(store, key, async () => key);
    access.translate({ type: 'turn-started', taskId: 'task', turnId: 'a' });
    const result = {
      content: [{ text: JSON.stringify({ businessHistoryKey: 'b'.repeat(64), data: ['旧报价'] }) }],
    };
    const changed = { ...old, _historyKey: key, result };
    const summary = { ...reply, _turnId: 'a', _historyKey: key };
    expect(JSON.stringify(visibleHistory([changed, summary], key))).not.toContain('旧');
    access.translate({ type: 'item', taskId: 'task', item: changed });
    const restored = createBusinessHistory(store, key, async () => key);
    restored.translate({ type: 'turn-started', taskId: 'task', turnId: 'a' });
    expect(JSON.stringify(restored.filter('task', [summary]))).not.toContain('旧');
  } finally {
    store.close();
  }
});
