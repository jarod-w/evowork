import type { RenderItemView } from './ipc.js';

export function ledgerItem(item: RenderItemView) {
  return item.type === 'mcpToolCall' && item.server === 'business_ledger';
}

// 成员可能在回合开始与工具返回之间被调岗。以业务服务实际读取时的权限校验整轮。
export function resultHistoryKey(item: RenderItemView) {
  if (!ledgerItem(item)) return;
  const result = item.result as { content?: { text?: unknown }[] } | undefined;
  const text = result?.content?.[0]?.text;
  if (typeof text === 'string') return /^\{"businessHistoryKey":"([a-f0-9]{64})",/.exec(text)?.[1];
  return undefined;
}

// 包括没有再次查账、仅转述上文的回合。缺少授权来源的旧业务历史默认关闭。
export function visibleHistory(
  items: readonly RenderItemView[],
  key: string | undefined,
): readonly RenderItemView[] {
  if (!items.some((item) => ledgerItem(item) || item._businessHistory)) return items;
  const mismatched = new Set<unknown>();
  for (const item of items) {
    const actual = resultHistoryKey(item);
    if (actual && actual !== item._historyKey) mismatched.add(item._turnId);
  }
  const visible = items.filter(
    (item) => key && item._historyKey === key && !mismatched.has(item._turnId),
  );
  if (visible.length === items.length) return items;
  return [
    {
      id: 'business-history-hidden',
      type: 'agentMessage',
      completed: true,
      _businessHistory: true,
      text: key
        ? '当前权限无法查看部分历史消息，相关内容已隐藏。你可以按当前权限重新查询。'
        : '暂时无法核实数据权限，相关历史消息已隐藏。',
    },
    ...visible,
  ];
}
