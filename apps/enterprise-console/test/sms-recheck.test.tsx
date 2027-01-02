import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Invitation, Recheck } from '../src/invitations.js';
import { request } from '../src/api.js';

vi.mock('../src/api.js', () => ({ request: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('Recheck 在 allowSms 变为 false（切到批量导入）时自动退回管理员密码输入', () => {
  const { rerender } = render(<Recheck action="members" allowSms={true} />);
  fireEvent.click(screen.getByText('改用短信验证'));
  expect(screen.getByText('发送权限变更验证码')).toBeTruthy();

  rerender(<Recheck action="members" allowSms={false} />);
  expect(screen.getByLabelText('当前管理员密码')).toBeTruthy();
  expect(screen.queryByText('发送权限变更验证码')).toBeNull();
});

it('Recheck 短信验证码输入框按回车触发 sms/verify，不误提交外层表单', async () => {
  vi.mocked(request)
    .mockResolvedValueOnce({ challengeId: 'ch-1', retryAfter: 60 })
    .mockResolvedValueOnce({ proof: 'proof-token-123' });
  const outerSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
  render(
    <form onSubmit={outerSubmit}>
      <Recheck action="members" allowSms={true} />
    </form>,
  );
  fireEvent.click(screen.getByText('改用短信验证'));
  fireEvent.click(screen.getByText('发送权限变更验证码'));
  const otp = await screen.findByLabelText('短信验证码');
  fireEvent.change(otp, { target: { value: '123456' } });
  fireEvent.keyDown(otp, { key: 'Enter' });

  await waitFor(() => expect(screen.getByText('已验证，请在 5 分钟内提交')).toBeTruthy());
  expect(outerSubmit).not.toHaveBeenCalled();
  expect(vi.mocked(request)).toHaveBeenCalledWith('sms/verify', {
    challengeId: 'ch-1',
    code: '123456',
  });
});

it('Invitation 将操作类型传递给调用方并响应 busy 禁用状态', () => {
  const act = vi.fn();
  const { rerender } = render(
    <Invitation
      smsInvites={false}
      item={{ id: 'inv-1', channel: 'sms', state: 'pending', delivery: 'accepted', first: false }}
      busy={false}
      act={act}
    />,
  );
  expect(screen.queryByText('重发')).toBeNull();
  expect(screen.getByText('查询回执')).toBeTruthy();
  fireEvent.click(screen.getByText('撤销'));
  expect(act).toHaveBeenCalledWith('invitations/inv-1/revoke', 'revoke');

  rerender(
    <Invitation
      smsInvites
      item={{ id: 'inv-1', channel: 'sms', state: 'pending', delivery: 'accepted', first: false }}
      busy={true}
      act={act}
    />,
  );
  expect(screen.getByText('重发')).toBeTruthy();
  expect((screen.getByText('撤销') as HTMLButtonElement).disabled).toBe(true);
});
