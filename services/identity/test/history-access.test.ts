import { expect, it } from 'vitest';
import { restrictHistory } from '../src/enterprise/history-access.js';

const key = 'a'.repeat(64);
const previous = 'b'.repeat(64);
const question = { role: 'user', content: '刚才报价多少？' };
const call = { type: 'function_call', name: 'mcp__business_ledger__query_documents', call_id: '1' };
const output = (stamp?: string) => ({
  type: 'function_call_output',
  call_id: '1',
  output: [
    { type: 'input_text', text: JSON.stringify({ businessHistoryKey: stamp, data: ['旧单号'] }) },
  ],
});
it.each([previous, undefined])(
  '撤权和旧版无标记回放都清除历史、工具、推理及服务端续接',
  (stamp) => {
    const raw = {
      input: [
        { role: 'user', content: '旧客户' },
        call,
        output(stamp),
        { type: 'reasoning', summary: '旧价格' },
        { role: 'assistant', content: '旧数量' },
        question,
      ],
      previous_response_id: 'old',
      conversation: 'old',
    };
    restrictHistory(raw, key, false);
    expect(JSON.stringify(raw)).not.toMatch(/旧客户|旧价格|旧数量|旧单号|old/);
    expect(raw.input).toContainEqual(question);
  },
);
it('绑定已失效时丢弃压缩摘要，但保留本轮重新授权的调用', () => {
  const raw = { input: [{ role: 'assistant', content: '旧摘要' }, question, call, output(key)] };
  restrictHistory(raw, key, true);
  expect(JSON.stringify(raw)).not.toContain('旧摘要');
  expect(raw.input.slice(-3)).toEqual([question, call, output()]);
  expect(JSON.stringify(raw)).not.toContain(key);
});
it('未撤权时保留已授权历史', () => {
  const input = [call, output(key), question];
  const raw = { input };
  restrictHistory(raw, key, false);
  expect(raw.input).toEqual([call, output(), question]);
});
it('回合中途撤权不能把刚刚返回的过期工具数据传给模型', () => {
  const raw = {
    input: [
      question,
      { ...call, name: 'query_partner', namespace: 'mcp__business_ledger' },
      output(previous),
      { role: 'assistant', content: '旧回复' },
    ],
  };
  restrictHistory(raw, key, false);
  expect(raw.input.at(-1)).toEqual(question);
  expect(JSON.stringify(raw)).not.toMatch(/旧单号|旧回复/);
});
it('本地压缩摘要不能作为用户新提问转发', () => {
  const raw = {
    input: [
      question,
      {
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: 'Another language model started to solve this problem ... 旧摘要',
          },
        ],
      },
    ],
  };
  restrictHistory(raw, key, true);
  expect(JSON.stringify(raw)).not.toContain('旧摘要');
});
