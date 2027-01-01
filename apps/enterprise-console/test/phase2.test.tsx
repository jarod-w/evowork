import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { initialPolicy } from '@evowork/sensitive';
import { Activity } from '../src/activity.js';
import { GovernancePanel } from '../src/governance.js';
import { request, api } from '../src/api.js';
vi.mock('../src/api.js', () => ({ request: vi.fn(), api: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('完整 5 × 3 数据矩阵按原版本提交，不重置其它策略', async () => {
  vi.mocked(request).mockResolvedValue({ settings: initialPolicy, version: 5, budget: {} });
  const save = vi.fn();
  render(<GovernancePanel tab="数据策略" members={[]} save={save} />);
  const select = await screen.findAllByRole('combobox');
  expect(select).toHaveLength(15);
  fireEvent.change(screen.getByLabelText('公开产品资料 · 云端模型'), { target: { value: '2' } });
  fireEvent.click(screen.getByText('保存执行策略'));
  expect(save).toHaveBeenCalledWith('policy', {
    version: 5,
    settings: { ...initialPolicy, matrix: [[2, 0, 1], ...initialPolicy.matrix.slice(1)] },
  });
});
it('按随机编号汇总消费，保留分阶段部门归属', async () => {
  const charge = {
    budget_ref: '随机编号',
    tokens_in: '8',
    tokens_out: '4',
    model_id: 'M',
    payer_user_id: 'p',
    occurred_at: new Date().toISOString(),
  };
  vi.mocked(api).mockResolvedValue({ ok: true, data: { work: [] } });
  vi.mocked(request).mockResolvedValue({
    paused: [],
    charges: [
      { ...charge, id: '1', step_label: 'initial', department: '业务部', credits_used: '3' },
      {
        ...charge,
        id: '2',
        step_label: 'handover_resume',
        payer_user_id: 'q',
        department: '财务部',
        credits_used: '4',
      },
    ],
  });
  render(<Activity members={[]} tab="消费明细" go={vi.fn()} countWork={vi.fn()} />);
  fireEvent.click(await screen.findByText(/随机编号 · q · 7 积分/));
  expect(screen.getByText('交接续办')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('部门'), { target: { value: '业务部' } });
  expect(screen.getByText(/随机编号 · p · 3 积分/)).toBeTruthy();
  expect(screen.queryByText('交接续办')).toBeNull();
});
it('充值只读，显示到账积分与人民币实付金额', async () => {
  vi.mocked(request).mockResolvedValue({
    ledger: [
      {
        id: 'one',
        entry_type: 'topup',
        created_at: new Date().toISOString(),
        credit_delta: '500',
        paid_amount_fen: '500',
      },
    ],
  });
  render(<Activity members={[]} tab="充值与账单" go={vi.fn()} countWork={vi.fn()} />);
  expect(await screen.findByText('¥5.00')).toBeTruthy();
  expect(screen.getByText('500')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('工作记录按消费当时的部门、付款人及日期筛选，跨期显示全程总额', async () => {
  const common = {
    budget_ref: 'task-1',
    tokens_in: '8',
    tokens_out: '4',
    model_id: 'M',
    step_label: 'initial',
    payer_user_id: 'p',
  };
  vi.mocked(api).mockResolvedValue({
    ok: true,
    data: {
      work: [
        {
          id: 'doc',
          kind: 'quote',
          owner_user_id: 'q',
          budget_ref: 'task-1',
          updated_at: '2026-02-15',
          source: 'agent',
          status: 'completed',
        },
      ],
    },
  });
  vi.mocked(request).mockResolvedValue({
    paused: [],
    charges: [
      {
        ...common,
        id: 'x',
        department: '业务部',
        credits_used: '3',
        occurred_at: '2026-01-01T00:00:00Z',
      },
      {
        ...common,
        id: 'y',
        payer_user_id: 'q',
        department: '财务部',
        credits_used: '4',
        occurred_at: '2026-02-01T00:00:00Z',
      },
    ],
  });
  render(<Activity members={[]} tab="全部工作" go={vi.fn()} countWork={vi.fn()} />);
  fireEvent.click(await screen.findByText('查看'));
  fireEvent.change(screen.getByLabelText('结束日期 UTC'), { target: { value: '2026-01-31' } });
  expect(screen.getByText(/筛选合计 3 积分 · 任务合计 7 积分/)).toBeTruthy();
  expect(screen.getByText('导出记录')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('部门'), { target: { value: '财务部' } });
  expect(screen.getByText('暂无符合条件的记录')).toBeTruthy();
});
