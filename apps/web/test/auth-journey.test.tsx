import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './fixtures/legacy/app.js';
import { readSession, webDeviceId, writeSession } from '../src/api.js';

const query = new URLSearchParams({
  code_challenge: 'a'.repeat(43),
  redirect_uri: 'http://127.0.0.1:4390/callback',
  state: 'original-state',
  device_id: 'desktop-device',
}).toString();
afterEach(() => window.history.replaceState({}, '', '/'));
function fillSignup() {
  fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'new@example.com' } });
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'a-strong-password-123' } });
  fireEvent.change(screen.getByLabelText('确认密码'), {
    target: { value: 'a-strong-password-123' },
  });
}
function submitSignup() {
  fireEvent.submit(screen.getByLabelText('邮箱').closest('form')!);
}
describe('桌面注册和验证的浏览器衔接', () => {
  it.each([
    ['/signin', '登录'],
    ['/signup', '注册'],
    ['/verify', '重新发送验证邮件'],
    ['/reset', '发送重置邮件'],
  ])('限流时 %s 提示等待时间并禁用对应操作', async (path, label) => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json(
        { error: { code: 'rate-limited', message: '请求过于频繁，请稍后再试。' } },
        { status: 429, headers: { 'Retry-After': '75' } },
      ),
    );
    render(<App initialPath={path} />);
    if (path === '/signup') fillSignup();
    if (path === '/verify')
      fireEvent.change(await screen.findByLabelText('注册邮箱'), {
        target: { value: 'mail@example.com' },
      });
    const button = screen.getByRole('button', { name: label }) as HTMLButtonElement;
    fireEvent.submit(button.closest('form')!);
    await screen.findByText(/1 分 15 秒后重试/);
    expect(button.disabled).toBe(true);
  });

  it('从登录切到注册、发信和回登录全程保留同一个授权上下文', async () => {
    const fetchMock = vi
      .mocked(fetch)
      .mockResolvedValue(Response.json({ userId: 'new-user' }, { status: 201 }));
    render(<App initialPath="/signin" initialSearch={`?${query}`} />);
    fireEvent.click(screen.getByRole('button', { name: '用邮箱注册' }));
    expect(new URLSearchParams(window.location.search).get('state')).toBe('original-state');
    fillSignup();
    submitSignup();
    await screen.findByText('请查收验证邮件');
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { continuation: string };
    expect(new URLSearchParams(body.continuation).get('redirect_uri')).toBe(
      'http://127.0.0.1:4390/callback',
    );
    fireEvent.click(screen.getByRole('button', { name: '去登录' }));
    expect(screen.getByText(/正在为/)).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get('device_id')).toBe('desktop-device');
  });

  it('邮件新标签页验证后能继续桌面登录，StrictMode 不重复消费一次性令牌', async () => {
    const fetchMock = vi.mocked(fetch).mockResolvedValue(Response.json({ ok: true }));
    render(
      <StrictMode>
        <App initialPath="/verify" initialSearch={`?token=verification-token&${query}`} />
      </StrictMode>,
    );
    await screen.findByText('邮箱已验证，可以登录了。');
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/v1/verify-email')),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '去登录' }));
    expect(new URLSearchParams(window.location.search).get('state')).toBe('original-state');
    expect(new URLSearchParams(window.location.search).has('token')).toBe(false);
  });

  it('发信失败显示原因和重发入口，不显示成功', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json(
        { error: { message: '邮件服务暂时不可用', code: 'mail-unavailable' } },
        { status: 503 },
      ),
    );
    render(<App initialPath="/signup" initialSearch={`?${query}`} />);
    fillSignup();
    submitSignup();
    await screen.findByText('邮件服务暂时不可用');
    expect(screen.queryByText('请查收验证邮件')).toBeNull();
    expect(screen.getByRole('button', { name: '重新发送验证邮件' })).toBeTruthy();
  });

  it('找回密码邮件也能继续桌面授权', async () => {
    const fetchMock = vi.mocked(fetch).mockResolvedValue(Response.json({ ok: true }));
    render(<App initialPath="/reset" initialSearch={`?${query}`} />);
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'new@example.com' } });
    fireEvent.submit(screen.getByLabelText('邮箱').closest('form')!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { continuation: string };
    expect(new URLSearchParams(body.continuation).get('state')).toBe('original-state');
  });

  it('浏览器登录生成独立 web_* deviceId，退出时调用 /v1/logout 吊销服务端会话', async () => {
    const id1 = webDeviceId();
    const id2 = webDeviceId();
    expect(id1).toMatch(/^web_[0-9a-f]{24}$/);
    expect(id2).toBe(id1);

    writeSession({
      accessToken: 'acc',
      refreshToken: 'ref_123',
      role: 'member',
      mustChangePassword: false,
    });
    const fetchMock = vi
      .mocked(fetch)
      .mockImplementation(async () =>
        Response.json({ used: 0, limit: 0, devices: [], warnOptOut: false, ok: true }),
      );
    render(<App initialPath="/account" />);
    fireEvent.click(await screen.findByRole('button', { name: '退出' }));
    await waitFor(() => {
      const logoutCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/v1/logout'));
      expect(logoutCall).toBeTruthy();
      expect(JSON.parse(String(logoutCall?.[1]?.body))).toEqual({ refreshToken: 'ref_123' });
    });
    expect(readSession()).toBeUndefined();
  });
});

describe('注册页选填邀请码', () => {
  const info = {
    tenantName: '示例科技',
    role: 'admin',
    quotaClass: 'default',
    expiresAt: 1_800_000_000,
  };
  function enterCode(value: string) {
    fireEvent.change(screen.getByLabelText('邀请码（选填）'), { target: { value } });
  }

  it.each(['/invite', '/signup'])('邀请码限流倒计时按邮箱生效并自动恢复 %s', async (path) => {
    const requests = vi
      .mocked(fetch)
      .mockResolvedValueOnce(Response.json(info))
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: 'rate-limited', message: '请求过于频繁，请稍后再试。' } },
          { status: 429, headers: { 'Retry-After': '61' } },
        ),
      );
    render(<App initialPath={path} />);
    if (path === '/signup') {
      fillSignup();
      enterCode('ABCD-2345');
      await screen.findByText(/示例科技.*管理员/);
    } else {
      fireEvent.change(screen.getByLabelText('邀请码'), { target: { value: 'ABCD-2345' } });
      fireEvent.click(screen.getByRole('button', { name: '继续' }));
      await screen.findByLabelText('邮箱');
      for (const field of ['密码', '再输入一次密码'])
        fireEvent.change(screen.getByLabelText(field), {
          target: { value: 'a-strong-password-123' },
        });
    }
    const address = (value: string) =>
      fireEvent.change(screen.getByLabelText('邮箱'), { target: { value } });
    address('new@example.com');
    const button = screen.getByRole('button', {
      name: path === '/signup' ? '注册' : '加入',
    }) as HTMLButtonElement;
    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByText(/1 分 1 秒后重试/)).toBeTruthy();
      expect(button.disabled).toBe(true);
      address('other@example.com');
      expect(button.disabled).toBe(false);
      address('NEW@EXAMPLE.COM');
      expect(button.disabled).toBe(true);
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.getByText(/请在 1 秒后重试/)).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(button.disabled).toBe(false);
      expect(screen.queryByText(/请求过于频繁/)).toBeNull();
      expect(requests).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('有效码只预览组织和角色，提交后才兑换，验证和重发保留桌面登录参数', async () => {
    const requests = vi
      .mocked(fetch)
      .mockResolvedValueOnce(Response.json(info))
      .mockResolvedValueOnce(Response.json({ status: 'verify-email' }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    render(<App initialPath="/signup" initialSearch={`?${query}`} />);
    expect(screen.queryByRole('link', { name: /用邀请码加入/ })).toBeNull();
    fillSignup();
    enterCode('abcd-2345');
    submitSignup();
    await screen.findByText(/示例科技.*管理员/);
    expect(requests).toHaveBeenCalledTimes(1);
    const [url, init] = requests.mock.calls[0]!;
    expect(String(url)).toMatch(/\/v1\/invite-code\/preview$/);
    expect(JSON.parse(String(init?.body))).toEqual({ code: 'abcd-2345' });
    fireEvent.click(screen.getByRole('button', { name: '注册' }));
    await screen.findByText('请查收验证邮件');
    expect(screen.getByText(/示例科技.*管理员/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新发送验证邮件' }));
    await waitFor(() => expect(requests).toHaveBeenCalledTimes(3));
    expect(String(requests.mock.calls[1]![0])).toMatch(/\/v1\/invite-code\/redeem$/);
    expect(JSON.parse(String(requests.mock.calls[1]![1]?.body))).toMatchObject({
      code: 'abcd-2345',
      email: 'new@example.com',
      password: 'a-strong-password-123',
      continuation: expect.stringContaining('original-state'),
    });
    expect(String(requests.mock.calls[2]![0])).toMatch(/\/v1\/resend-verification$/);
    expect(JSON.parse(String(requests.mock.calls[2]![1]?.body))).toEqual({
      email: 'new@example.com',
      continuation: expect.stringContaining('original-state'),
    });
  });

  it('半截码和无效码不能提交，清空后用原邮箱与密码普通注册', async () => {
    const requests = vi
      .mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({ error: { code: 'expired', message: '邀请码已过期' } }, { status: 400 }),
      )
      .mockResolvedValueOnce(Response.json({ userId: 'new' }, { status: 201 }));
    render(<App initialPath="/signup" />);
    fillSignup();
    enterCode('ABCD');
    submitSignup();
    expect(requests).not.toHaveBeenCalled();
    enterCode('ABCD-2345');
    await screen.findByText('邀请码已过期');
    submitSignup();
    expect(requests).toHaveBeenCalledTimes(1);
    enterCode('');
    expect(screen.queryByText('邀请码已过期')).toBeNull();
    submitSignup();
    await screen.findByText('请查收验证邮件');
    expect(String(requests.mock.calls[1]![0])).toMatch(/\/v1\/signup$/);
    expect(JSON.parse(String(requests.mock.calls[1]![1]?.body))).toEqual({
      email: 'new@example.com',
      password: 'a-strong-password-123',
      continuation: '',
    });
  });

  it('换码后忽略旧预览，已验证账号直接显示加入结果', async () => {
    let resolveOld!: (r: Response) => void;
    const old = new Promise<Response>((resolve) => {
      resolveOld = resolve;
    });
    const requests = vi
      .mocked(fetch)
      .mockReturnValueOnce(old)
      .mockResolvedValueOnce(Response.json(info))
      .mockResolvedValueOnce(Response.json({ status: 'joined' }));
    render(<App initialPath="/signup" />);
    fillSignup();
    enterCode('WXYZ-6789');
    await waitFor(() => expect(requests).toHaveBeenCalledTimes(1));
    enterCode('ABCD-2345');
    await screen.findByText(/示例科技.*管理员/);
    resolveOld(Response.json({ ...info, tenantName: '旧组织' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText(/旧组织/)).toBeNull();
    submitSignup();
    await screen.findByText('已加入');
    expect(screen.getByText(/示例科技.*管理员/)).toBeTruthy();
    expect(screen.queryByText('重新发送验证邮件')).toBeNull();
  });
});
