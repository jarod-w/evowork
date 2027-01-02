type Request = { input: unknown[]; [key: string]: unknown };
function fields(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

// 核心可能把工具输出包装成 input_text，或在前面加耗时说明。只接受输出中的标记。
function takeStamp(item: Record<string, unknown>): string | undefined {
  let key: string | undefined;
  function strip(part: Record<string, unknown>, field: string) {
    const text = part[field];
    if (typeof text !== 'string') return;
    part[field] = text.replace(
      /\{"businessHistoryKey":"([a-f0-9]{64})","data":/g,
      (_, value: string) => {
        key = key === undefined || key === value ? value : '';
        return '{"data":';
      },
    );
  }
  if (Array.isArray(item.output)) for (const part of item.output) strip(fields(part), 'text');
  else strip(item, 'output');
  return key;
}

export function restrictHistory(raw: Request, key: string, expired: boolean) {
  const calls = new Set<unknown>();
  let lastUser = -1,
    lastUnsafe = -1,
    protectedData = false;
  for (const [index, value] of raw.input.entries()) {
    const item = fields(value);
    if (item.role === 'user') {
      // 本地压缩摘要在 Responses 协议中也可能是 user 消息。
      lastUser = JSON.stringify(item.content ?? '').includes(
        'Another language model started to solve this problem',
      )
        ? -1
        : index;
    }
    if (
      item.type === 'function_call' &&
      /(?:^|__)query_(?:partner|documents|inventory|finance|price_history)$/.test(
        String(item.name),
      ) &&
      (String(item.name).includes('business_ledger') ||
        String(item.namespace).includes('business_ledger'))
    )
      calls.add(item.call_id);
    if (item.type !== 'function_call_output') continue;
    const marker = takeStamp(item);
    if (marker === undefined && !calls.has(item.call_id)) continue;
    protectedData = true;
    if (marker !== key) lastUnsafe = index;
  }
  if (!expired && lastUnsafe < 0) return { protectedData, restricted: false };
  // 工具、思考、引用及摘要都可能复述之前的结果。只允许本轮重新查询。
  // 如果权限在本轮工具返回时已经变化，连本轮调用结果也不能复用。
  const fresh =
    lastUser < 0 ? [] : raw.input.slice(lastUser, lastUnsafe > lastUser ? lastUser + 1 : undefined);
  raw.input = [
    {
      type: 'message',
      role: 'developer',
      content: [
        {
          type: 'input_text',
          text: '数据权限已变更，之前的业务历史已隐藏。若用户要求回顾历史，只回复“当前无权查看相关历史数据，内容已隐藏。如需查看，请联系管理员申请权限。”不得声称原对话不存在，不得要求粘贴、转发或上传旧记录，不要猜测或用本人数据代替。新查询必须按当前权限调用业务工具。',
        },
      ],
    },
    ...fresh,
  ];
  delete raw.previous_response_id;
  delete raw.conversation;
  return { protectedData, restricted: true };
}
