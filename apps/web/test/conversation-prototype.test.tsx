import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './fixtures/legacy/app.js';
import { AdminConversationsDemo } from '../src/screens/admin-conversations-demo.js';

describe('对话审计原型', () => {
  it('本地开发访客可以核对样例和生成草稿，始终不请求账号或模型', async () => {
    render(<App initialPath="/admin/conversations" />);
    expect(await screen.findByRole('heading', { name: '对话审计' })).toBeTruthy();
    expect(screen.getByText('样例，无需登录')).toBeTruthy();
    expect(screen.queryByText('订单什么时候送达？')).toBeNull();
    fireEvent.click(await screen.findByText('提炼团队技能'));
    fireEvent.click(screen.getByText('查看这轮对话'));
    await screen.findByText('订单什么时候送达？');
    expect(screen.getByText(/事由「提炼团队技能」/)).toBeTruthy();
    fireEvent.click(screen.getByText('提取 Skill'));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText('生成草稿'));
    expect(await screen.findByDisplayValue('delivery-status')).toBeTruthy();
    fireEvent.click(screen.getByText('操作记录（2）'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByText('关闭'));
    fireEvent.click(screen.getByText('重置演示'));
    await screen.findByText('操作记录（0）');
    expect(screen.queryByText('订单什么时候送达？')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('模拟分页、过期、条件筛选和清空', async () => {
    render(<AdminConversationsDemo />);
    fireEvent.click(await screen.findByText('下一页'));
    fireEvent.click(await screen.findByText('输入已过期'));
    fireEvent.click(screen.getByText('核对客户反馈'));
    fireEvent.click(screen.getByText('查看这轮对话'));
    await screen.findByText(/有可用的用户输入和完整答复/);
    expect(screen.queryByText('提取 Skill')).toBeNull();
    fireEvent.change(screen.getByLabelText('会话号'), { target: { value: 'PM-2186' } });
    fireEvent.click(screen.getByText('查询'));
    await screen.findByRole('heading', { name: '整理项目周报' });
    expect(screen.queryByText('下一页')).toBeNull();
    fireEvent.click(screen.getByText('清空筛选'));
    expect(await screen.findByText('下一页')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
