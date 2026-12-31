import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { App } from './fixtures/legacy/app.js';
import { writeSession } from '../src/api.js';
import { parseSkill } from '../src/screens/conversation-skill.js';

const session = {
  accessToken: 'token',
  refreshToken: 'refresh',
  role: 'admin' as const,
  mustChangePassword: false,
};
const item = {
  status: 'archived',
  actor: 'u1',
  thread: 'thread-one',
  turn: 'turn-one',
  at: Date.now(),
  id: 'one',
};
const draft = {
  name: 'weekly-review',
  description: '汇总周报',
  body: '先核对本周数据，再按部门汇总。',
};
const delta =
  'data: ' +
  JSON.stringify({ type: 'response.output_text.delta', delta: JSON.stringify(draft) }) +
  '\n\n';
const stream = delta + 'data: {"type":"response.completed"}\n\ndata: [DONE]\n\n';
function setup() {
  writeSession(session);
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = new URL(String(input), 'http://x').pathname;
    const body = JSON.parse(String(init?.body ?? '{}'));
    calls.push({ path, body });
    if (path.endsWith('/search'))
      return Response.json({ items: [item, { ...item, id: 'two', turn: 'other' }], more: false });
    if (path.endsWith('/history'))
      return Response.json({
        items: [
          {
            id: body.before ? '2' : '5',
            purpose: body.before ? 'read' : 'extract',
            reason: body.before ? '较早事由' : '新事由',
            thread: item.thread,
            turn: item.turn,
            at: item.at,
          },
        ],
        more: !body.before,
      });
    if (path.endsWith('/read'))
      return Response.json({
        events: [
          { kind: 'submitted', text: '整理周报 a@example.org', at: item.at },
          { kind: 'model', text: '按部门汇总', state: 'completed', model: 'm', at: item.at },
          { kind: 'model', text: '失败内容', state: 'failed', at: item.at },
          { kind: 'finalized', text: '按部门汇总', at: item.at },
        ],
      });
    if (path.endsWith('/extract'))
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    return Response.json({
      members: [{ id: 'u1', email: 'member@example.org' }],
      models: [{ id: 'm', displayName: '测试模型' }],
      tenantId: 't',
    });
  });
  render(<App initialPath="/admin/conversations" />);
  return calls;
}
it('成员与本地日期过滤，按回合调阅，切换即清除正文和事由', async () => {
  const calls = setup();
  await screen.findByRole('heading', { name: 'member@example.org' });
  expect(calls.filter((c) => c.path.endsWith('/read'))).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('成员'), { target: { value: 'member@example.org' } });
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-12-12' } });
  fireEvent.click(screen.getByText('查询'));
  await screen.findByLabelText('调查事由');
  expect(calls.at(-1)?.body).toEqual({ actor: 'u1', until: new Date(2026, 11, 13).getTime() });
  fireEvent.change(screen.getByLabelText('调查事由'), { target: { value: '  核对  ' } });
  fireEvent.click(screen.getByText('查看这轮对话'));
  expect(await screen.findAllByText('按部门汇总')).toHaveLength(2);
  expect(calls.at(-1)?.body).toEqual({ id: 'one', reason: '核对' });
  fireEvent.click(screen.getByText('回合 · other'));
  expect(screen.queryByText('按部门汇总')).toBeNull();
  expect((screen.getByLabelText('调查事由') as HTMLInputElement).value).toBe('');
});
it('提炼需再次授权，只发送审阅材料，允许编辑和下载草稿', async () => {
  const calls = setup();
  fireEvent.change(await screen.findByLabelText('调查事由'), { target: { value: '周报归纳' } });
  fireEvent.click(screen.getByText('查看这轮对话'));
  fireEvent.click(await screen.findByText('提取 Skill'));
  const input = screen.getByLabelText('提炼材料') as HTMLTextAreaElement;
  expect(input.value).toContain('整理周报 [邮箱]');
  expect(input.value.match(/按部门汇总/g)).toHaveLength(1);
  expect(input.value).not.toContain('失败内容');
  const confirm = screen.getByRole('checkbox');
  fireEvent.click(confirm);
  fireEvent.change(input, { target: { value: '审阅后的内容' } });
  fireEvent.click(screen.getByText('生成草稿'));
  expect(calls.some((c) => c.path.endsWith('/extract'))).toBe(false);
  fireEvent.click(confirm);
  fireEvent.click(screen.getByText('生成草稿'));
  await screen.findByText('Skill 草稿');
  expect(calls.at(-1)?.body).toEqual({
    id: 'one',
    reason: '周报归纳',
    model: 'm',
    material: '审阅后的内容',
    confirmed: true,
  });
  fireEvent.change(screen.getByLabelText('技能名称'), { target: { value: 'new-review' } });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByText('下载 SKILL.md'));
  expect(click).toHaveBeenCalledTimes(1);
  const blob = vi.mocked(URL.createObjectURL).mock.calls[0]?.[0] as Blob;
  const reader = new FileReader();
  reader.readAsText(blob);
  await waitFor(() => expect(reader.result).toContain('name: "new-review"'));
  expect(reader.result).toContain(draft.body);
  click.mockRestore();
});
it('缺少结束事件或生成失败不接受半份技能', () => {
  expect(parseSkill(delta)).toBeUndefined();
  expect(parseSkill(stream + 'data: {"type":"response.failed"}')).toBeUndefined();
  expect(parseSkill(stream)).toEqual(draft);
});
it('普通成员无权查询，管理员未授权时不展示样例', async () => {
  writeSession({ ...session, role: 'member' });
  const first = render(<App initialPath="/admin/conversations" />);
  expect(fetch).not.toHaveBeenCalled();
  first.unmount();
  writeSession(session);
  vi.mocked(fetch).mockImplementation(async () =>
    Response.json({ error: { code: 'audit-disabled', message: '未开启审计' } }, { status: 403 }),
  );
  render(<App initialPath="/admin/conversations" />);
  await screen.findByText('未开启审计');
  expect(screen.queryByText('样例成员甲')).toBeNull();
});

it('归档状态和快捷事由不自动调阅，操作记录按需读取且只能翻阅', async () => {
  const calls = setup();
  await screen.findByLabelText('调查事由');
  expect(screen.getAllByText('已归档')).toHaveLength(3);
  fireEvent.click(screen.getByText('提炼团队技能'));
  expect((screen.getByLabelText('调查事由') as HTMLInputElement).value).toBe('提炼团队技能');
  expect(calls.some((c) => /\/(read|history)$/.test(c.path))).toBe(false);
  fireEvent.click(screen.getByText('操作记录'));
  await screen.findByText('事由「新事由」');
  expect(within(screen.getByRole('dialog')).queryByText(/清空/)).toBeNull();
  expect(calls.at(-1)?.body).toEqual({});
  fireEvent.click(screen.getByText('更早记录'));
  await screen.findByText('事由「较早事由」');
  expect(calls.at(-1)?.body).toEqual({ before: '5' });
  fireEvent.click(within(screen.getByRole('dialog')).getByText('上一页'));
  await screen.findByText('事由「新事由」');
  fireEvent.click(screen.getByText('关闭'));
  expect(screen.queryByText('事由「新事由」')).toBeNull();
});

it('仅返回完整答复时可读草稿，终态异常时拒绝下载', () => {
  const text = JSON.stringify(draft);
  const complete = (status: string) =>
    'data: ' +
    JSON.stringify({
      type: 'response.completed',
      response: { status, output: [{ type: 'message', content: [{ type: 'output_text', text }] }] },
    });
  expect(parseSkill(complete('completed'))).toEqual(draft);
  expect(parseSkill(delta + complete('incomplete'))).toBeUndefined();
  const done = 'data: ' + JSON.stringify({ type: 'response.output_text.done', text }) + '\n';
  expect(parseSkill(done + complete('completed'))).toEqual(draft);
  expect(parseSkill(done)).toBeUndefined();
});
