import { createDefaultSensitivePolicy } from '@evowork/sensitive';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { writeSession } from '../src/api.js';
import { App } from './fixtures/legacy/app.js';

const ADMIN_SESSION = {
  accessToken: 't',
  refreshToken: 'r',
  role: 'admin' as const,
  mustChangePassword: false,
};

describe('管理端 · 数据保护页（26 §10 / §15）', () => {
  it('启用保护且允许 BYOK 时展示强提示与跳转入口，试跑样例零上传、仿真后可还原', async () => {
    writeSession(ADMIN_SESSION);
    const defaultPolicy = {
      ...createDefaultSensitivePolicy(),
      version: 2,
      enabled: true,
      custom: [
        {
          id: 'c1',
          label: '重点客户',
          kind: 'dictionary' as const,
          action: 'placeholder' as const,
          terms: ['星辰科技'],
          aliases: { 星辰科技: '远航科技' },
        },
      ],
    };

    const requests: { path: string; body: string }[] = [];
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://x');
      requests.push({ path: url.pathname, body: typeof init?.body === 'string' ? init.body : '' });
      if (url.pathname === '/v1/me') {
        return new Response(
          JSON.stringify({ email: 'admin@acme.cn', role: 'admin', tenantName: 'Acme' }),
          { status: 200 },
        );
      }
      if (url.pathname === '/v1/admin/members') {
        return new Response(JSON.stringify({ members: [] }), { status: 200 });
      }
      if (url.pathname === '/v1/admin/models') {
        return new Response(JSON.stringify({ models: [] }), { status: 200 });
      }
      if (
        url.pathname === '/v1/admin/data-protection' &&
        (!init?.method || init.method === 'GET')
      ) {
        return new Response(
          JSON.stringify({
            policy: defaultPolicy,
            allowCustomModels: true,
            updatedAt: Date.now(),
            updatedByEmail: 'admin@acme.cn',
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/v1/admin/data-protection' && init?.method === 'POST') {
        const posted = JSON.parse(String(init.body)) as typeof defaultPolicy;
        return new Response(
          JSON.stringify({
            policy: { ...posted, version: 3 },
            allowCustomModels: true,
            updatedAt: Date.now(),
            updatedByEmail: 'admin@acme.cn',
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/v1/admin/data-protection/stats') {
        return new Response(
          JSON.stringify({
            window: '7d',
            totalHits: 12,
            items: [{ policyVersion: 2, ruleType: 'cn_mobile', action: 'surrogate', count: 12 }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(<App initialPath="/admin/data-protection" />);

    // BYOK 强提示 banner 出现
    expect(await screen.findByText('当前策略包仍允许员工使用自定义模型（BYOK）')).toBeTruthy();

    // 周期聚合统计展示
    expect((await screen.findAllByText('12')).length).toBeGreaterThanOrEqual(2);

    // 浏览器内试跑：输入一段私有测试文本，验证不发往任何网络端点且完成仿真→还原
    const playgroundInput = screen.getByLabelText('测试样例文本');
    fireEvent.change(playgroundInput, {
      target: { value: '绝密测试：星辰科技老板电话 13899998888' },
    });

    const maskedBox = screen.getByTestId('playground-masked');
    expect(maskedBox.textContent).not.toContain('13899998888');
    expect(maskedBox.textContent).not.toContain('星辰科技');
    expect(maskedBox.textContent).toContain('远航科技');

    const restoredBox = screen.getByTestId('playground-restored');
    expect(restoredBox.textContent).toContain('星辰科技');
    expect(restoredBox.textContent).toContain('13899998888');

    // 断言所有发出的网络请求体中都没有试跑样例文本
    expect(requests.some((r) => r.body.includes('绝密测试'))).toBe(false);
    expect(requests.some((r) => r.body.includes('13899998888'))).toBe(false);

    // 恶意正则在输入时即时被拦截
    const regexInput = screen.getByPlaceholderText('HT-\\d{4}-\\d{6}');
    fireEvent.change(regexInput, { target: { value: '(a+)+' } });
    expect(screen.getByText(/不允许嵌套量词/)).toBeTruthy();

    // 保存并立即生效
    fireEvent.click(screen.getByRole('button', { name: '保存并立即生效' }));
    await waitFor(() => {
      expect(requests.some((r) => r.path === '/v1/admin/data-protection' && r.body !== '')).toBe(
        true,
      );
    });
  });
});
