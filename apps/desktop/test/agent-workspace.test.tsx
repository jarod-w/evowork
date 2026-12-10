import { useState } from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AgentWorkspacePage } from '../src/renderer/views/agent-workspace.js';
import {
  newSingleAgent,
  type AgentWorkspaceItem,
} from '../src/renderer/views/agent-workspace-state.js';
import type { AgentWorkspaceActions } from '../src/shared/ipc.js';

function fixture() {
  let saved: AgentWorkspaceItem[] = [];
  const actions: Partial<AgentWorkspaceActions> = {
    listAgentWorkspace: vi.fn(async () => saved),
    saveAgentWorkspace: vi.fn(async ({ agent }) => {
      const result = { ...agent, revision: 1 };
      saved = [result];
      return result;
    }),
    deleteAgentWorkspace: vi.fn(async () => {
      saved = [];
    }),
  };
  const conversation = vi.fn(async () => {});
  function Workspace() {
    const [items, setItems] = useState<readonly AgentWorkspaceItem[]>([]);
    return (
      <AgentWorkspacePage
        items={items}
        onItemsChange={setItems}
        actions={actions}
        onConversation={conversation}
      />
    );
  }
  return { Workspace, actions, conversation };
}
function lastSaved(actions: Partial<AgentWorkspaceActions>): AgentWorkspaceItem {
  const save = actions.saveAgentWorkspace;
  if (!save) throw new Error('缺少保存动作');
  const calls = (save as unknown as { mock: { calls: [{ agent: AgentWorkspaceItem }][] } }).mock
    .calls;
  const agent = calls.at(-1)?.[0].agent;
  if (!agent) throw new Error('还没有保存');
  return agent;
}
async function fillSingle(name: string) {
  fireEvent.click(screen.getByRole('button', { name: '新建智能体' }));
  fireEvent.change(await screen.findByLabelText(/智能体名称/), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(/角色说明/), { target: { value: '核对材料' } });
  fireEvent.change(screen.getByLabelText(/^工作指令/), { target: { value: '引用依据' } });
}
describe('智能体真实后台界面', () => {
  it('等待后台保存成功后才关闭编辑器，开始对话提交真实配置 id 和需求', async () => {
    const { Workspace, actions, conversation } = fixture();
    render(<Workspace />);
    await fillSingle('周报助手');
    fireEvent.click(screen.getByRole('checkbox', { name: /文档处理/ }));
    fireEvent.click(screen.getByRole('button', { name: '保存智能体' }));
    const card = await screen.findByRole('article', { name: '周报助手' });
    expect(actions.saveAgentWorkspace).toHaveBeenCalledWith({
      agent: expect.objectContaining({ skills: ['documents'] }),
    });
    expect(screen.getByRole('status').textContent).toContain('已保存到本机');
    fireEvent.click(within(card).getByRole('button', { name: '开始对话' }));
    const dialog = screen.getByRole('dialog', { name: '与周报助手对话' });
    fireEvent.change(within(dialog).getByLabelText('任务需求'), { target: { value: '整理周报' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '开始任务' }));
    await waitFor(() =>
      expect(conversation).toHaveBeenCalledWith(expect.any(String), '整理周报', undefined),
    );
  });
  it('创建单个智能体和协作团队时可以选择项目，开始对话使用这次选择', async () => {
    const { actions, conversation } = fixture();
    const pick = vi.fn(async () => 'p-2');
    function Page() {
      const [items, setItems] = useState<readonly AgentWorkspaceItem[]>([]);
      return (
        <AgentWorkspacePage
          items={items}
          onItemsChange={setItems}
          actions={actions}
          workspaceId="p-1"
          projects={[
            { id: 'p-1', label: '经营分析', description: '/work/biz' },
            { id: 'p-2', label: '研发', description: '/work/dev' },
            {
              id: 'p-gone',
              label: '旧目录',
              disabled: true,
              disabledReason: '项目目录已失效，请重新选择。',
            },
          ]}
          onPickProject={pick}
          onConversation={conversation}
        />
      );
    }
    render(<Page />);
    await fillSingle('项目助手');
    const project = screen.getByLabelText('选择项目') as HTMLSelectElement;
    expect(project.value).toBe('p-1');
    expect(screen.getByRole('option', { name: '旧目录（目录已失效）' })).toHaveProperty(
      'disabled',
      true,
    );
    fireEvent.change(project, { target: { value: 'p-2' } });
    fireEvent.click(screen.getByRole('button', { name: '保存智能体' }));
    await screen.findByRole('article', { name: '项目助手' });
    expect(actions.saveAgentWorkspace).toHaveBeenCalledWith({
      agent: expect.objectContaining({ name: '项目助手', workspaceId: 'p-2' }),
    });
    expect(screen.getByRole('article', { name: '项目助手' }).textContent).toContain('研发');
    fireEvent.click(screen.getByRole('button', { name: '开始对话' }));
    const dialog = screen.getByRole('dialog', { name: '与项目助手对话' });
    expect((within(dialog).getByLabelText('选择项目') as HTMLSelectElement).value).toBe('p-2');
    fireEvent.change(within(dialog).getByLabelText('选择项目'), {
      target: { value: 'no-project' },
    });
    fireEvent.change(within(dialog).getByLabelText('任务需求'), { target: { value: '只看这次' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '开始任务' }));
    await waitFor(() =>
      expect(conversation).toHaveBeenCalledWith(expect.any(String), '只看这次', undefined),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    actions.startAgentWorkspaceRun = vi.fn(async () => {
      const saved = lastSaved(actions);
      if (saved.kind !== 'team') throw new Error('需要已保存的团队');
      return {
        id: 'run-1',
        agent: saved,
        prompt: '汇总本周进展',
        cwd: '/work/dev',
        status: 'running' as const,
        batch: 0,
        nodes: saved.nodes.map((node) => ({
          nodeId: node.id,
          status: 'pending' as const,
          output: '',
          confirmed: false,
        })),
        logs: [],
        createdAt: 1,
      };
    });
    fireEvent.click(screen.getByRole('button', { name: /创建多智能体协作/ }));
    const teamProject = (await screen.findByLabelText('选择项目')) as HTMLSelectElement;
    expect(teamProject.value).toBe('p-1');
    fireEvent.click(screen.getByRole('button', { name: '选择文件夹…' }));
    await waitFor(() => expect(pick).toHaveBeenCalled());
    expect((screen.getByLabelText('选择项目') as HTMLSelectElement).value).toBe('p-2');
    fireEvent.change(screen.getByLabelText(/^团队名称/), { target: { value: '经营团队' } });
    fireEvent.click(screen.getByRole('button', { name: '保存团队' }));
    await waitFor(() =>
      expect(actions.saveAgentWorkspace).toHaveBeenCalledWith({
        agent: expect.objectContaining({ kind: 'team', name: '经营团队', workspaceId: 'p-2' }),
      }),
    );
    fireEvent.click(screen.getByRole('tab', { name: '③ 运行监控' }));
    fireEvent.change(screen.getByLabelText('团队任务需求'), { target: { value: '汇总本周进展' } });
    fireEvent.click(screen.getByRole('button', { name: '开始运行' }));
    await waitFor(() =>
      expect(actions.startAgentWorkspaceRun).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: '汇总本周进展', workspaceId: 'p-2' }),
      ),
    );
  });
  it('后台拒绝保存时保留编辑内容，不显示虚假成功', async () => {
    const { Workspace, actions } = fixture();
    actions.saveAgentWorkspace = vi.fn(async () => {
      throw new Error('配置已改变，请重新打开');
    });
    render(<Workspace />);
    await fillSingle('保留草稿');
    fireEvent.click(screen.getByRole('button', { name: '保存智能体' }));
    expect((await screen.findByRole('status')).textContent).toContain('配置已改变');
    expect((screen.getByLabelText(/智能体名称/) as HTMLInputElement).value).toBe('保留草稿');
    expect(screen.queryByRole('article', { name: '保留草稿' })).toBeNull();
  });
  it('删除需确认且后台成功才移除配置，未接入连接器不可选', async () => {
    const { Workspace, actions } = fixture();
    actions.listAgentWorkspace = vi.fn(async () => [
      { ...newSingleAgent(), id: 'saved', revision: 1, name: '现有助手' },
    ]);
    render(<Workspace />);
    await screen.findByRole('article', { name: '现有助手' });
    fireEvent.click(screen.getByRole('button', { name: '管理现有助手' }));
    fireEvent.click(screen.getByRole('button', { name: '删除配置' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(actions.deleteAgentWorkspace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '管理现有助手' }));
    fireEvent.click(screen.getByRole('button', { name: '删除配置' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(screen.queryByRole('article', { name: '现有助手' })).toBeNull());
    await fillSingle('新助手');
    expect(screen.queryByRole('checkbox', { name: /飞书|企业微信/ })).toBeNull();
  });
  it('没有已保存的单个智能体时，填好团队名称就能保存协作团队', async () => {
    const { Workspace, actions } = fixture();
    render(<Workspace />);
    fireEvent.click(screen.getByRole('button', { name: /创建多智能体协作/ }));
    fireEvent.change(await screen.findByLabelText(/^团队名称/), {
      target: { value: '经营分析协作团队' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存团队' }));
    expect((await screen.findByRole('status')).textContent).toContain('已保存到本机');
    expect(actions.saveAgentWorkspace).toHaveBeenCalledWith({
      agent: expect.objectContaining({
        kind: 'team',
        name: '经营分析协作团队',
        members: expect.arrayContaining([
          expect.objectContaining({ lead: true, name: '主控智能体' }),
          expect.objectContaining({ lead: false }),
        ]),
      }),
    });
    const saved = lastSaved(actions);
    if (saved.kind !== 'team') throw new Error('需要团队');
    expect(saved.members.filter((member) => !member.lead)).toHaveLength(1);
    const professional = saved.members.find((member) => !member.lead);
    expect(saved.nodes.some((node) => node.memberId === professional?.id)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '新建专业成员' }));
    fireEvent.click(screen.getByRole('button', { name: '保存团队' }));
    await waitFor(() => expect(actions.saveAgentWorkspace).toHaveBeenCalledTimes(2));
    const again = lastSaved(actions);
    if (again.kind !== 'team') throw new Error('需要团队');
    expect(again.members.filter((member) => !member.lead)).toHaveLength(2);
    expect(again.revision).toBe(1);
  });
  it('未保存配置离开时可以继续编辑或明确放弃', async () => {
    const { Workspace } = fixture();
    render(<Workspace />);
    await fillSingle('未保存');
    fireEvent.click(screen.getByRole('button', { name: '返回智能体' }));
    const dialog = await screen.findByRole('dialog', { name: '离开当前配置？' });
    fireEvent.click(within(dialog).getByRole('button', { name: '继续编辑' }));
    expect((screen.getByLabelText(/智能体名称/) as HTMLInputElement).value).toBe('未保存');
  });
});
