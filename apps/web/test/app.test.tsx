/**
 * 账号页有密码框；管理端说明企业审计范围；没有分享页（Q41 跟分享上传同一切片）。
 *
 * 断言写**后果**：改密之后还能进管理端、401 之后按钮还能用、撤销之前必须确认。
 * 这些都是"改掉它就破坏了某条决策"的地方，不是形状快照。
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { App, routeOf } from './fixtures/legacy/app.js';
import {
  api,
  auditToCsv,
  formatQuota,
  isPasswordValid,
  parsePkce,
  passwordStrength,
  readSession,
  writeSession,
} from '../src/api.js';
import { buildDiff } from './fixtures/legacy/screens/admin-policy.js';

const ADMIN_SESSION = {
  accessToken: 't',
  refreshToken: 'r',
  role: 'admin' as const,
  mustChangePassword: false,
};

/** 按路径路由的 fetch 假体。没列到的路径返回空集合，不是 404 —— 免得空态与错误态混淆。 */
function mockApi(routes: Record<string, unknown>, status: Record<string, number> = {}) {
  const fetchMock = vi.mocked(fetch);
  fetchMock.mockImplementation(async (input) => {
    const url = new URL(String(input), 'http://x');
    const path = url.pathname;
    const code = status[path] ?? 200;
    const body = routes[path] ?? EMPTY;
    return new Response(JSON.stringify(body), { status: code });
  });
  return fetchMock;
}

const EMPTY = {
  members: [],
  invites: [],
  models: [],
  classes: [],
  events: [],
  devices: [],
  current: null,
  history: [],
  stale: [],
  total: 0,
  pulled: 0,
  tenantUsed: 0,
  used: 0,
  limit: 0,
  role: 'admin',
  mustChangePassword: false,
  tenantId: 'ten_1',
  warnMember: true,
  warnPercent: 80,
  warnAdmin: true,
  warnOptOut: false,
};

describe('路由', () => {
  it('没有分享页路径（Q41 跟分享上传同一切片）', () => {
    expect(routeOf('/s/abc')).toBe('/s/abc');
    render(<App initialPath="/s/abc" />);
    expect(screen.queryByText(/下载/)).toBeNull();
    expect(screen.getByRole('heading', { name: '登录 EvoWork' })).toBeTruthy();
  });
});

describe('登录表单', () => {
  it('密码框在 WEB 上（Q32=B / Q33=A）', () => {
    render(<App initialPath="/signin" />);
    expect((screen.getByLabelText('密码') as HTMLInputElement).type).toBe('password');
  });

  it('登录页把三条对外承诺摆在门面上，不藏在登录之后', () => {
    render(<App initialPath="/signin" />);
    expect(screen.getByText(/任务和产物在你的电脑上/)).toBeTruthy();
    expect(screen.getByText(/企业对话审计/)).toBeTruthy();
    expect(screen.getByText(/不登录也能用/)).toBeTruthy();
  });

  it('PKCE 回调只接受 loopback redirect_uri', () => {
    expect(
      parsePkce('?code_challenge=abc&redirect_uri=http://evil.example/cb&state=s&device_id=dev'),
    ).toBeUndefined();
    expect(
      parsePkce(
        '?code_challenge=abc&redirect_uri=http://127.0.0.1:4390/callback&state=s&device_id=dev',
      ),
    ).toMatchObject({ deviceId: 'dev', redirectUri: 'http://127.0.0.1:4390/callback' });
  });

  it('PKCE 登录页说清这次登录是为桌面版做的', () => {
    render(
      <App
        initialPath="/signin"
        initialSearch="?code_challenge=abc&redirect_uri=http://127.0.0.1:4390/callback&state=s&device_id=dev"
      />,
    );
    expect(screen.getByText(/EvoWork 桌面版/)).toBeTruthy();
  });
});

describe('access 令牌续期（15 分钟那个缺陷）', () => {
  it('401 先续期再重放原请求，调用方看不到失败', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = vi.mocked(fetch);
    let quotaCalls = 0;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/v1/oauth/token')) {
        return new Response(JSON.stringify({ accessToken: 't2', refreshToken: 'r2' }), {
          status: 200,
        });
      }
      if (url.endsWith('/v1/quota')) {
        quotaCalls += 1;
        if (quotaCalls === 1) {
          return new Response(JSON.stringify({ error: { message: '过期', code: 'expired' } }), {
            status: 401,
          });
        }
        const auth = new Headers(init?.headers).get('authorization');
        return new Response(JSON.stringify({ used: 1, limit: 2, auth }), { status: 200 });
      }
      return new Response(JSON.stringify(EMPTY), { status: 200 });
    });

    const out = await api<{ used: number; auth: string }>('/v1/quota');
    expect(out.ok).toBe(true);
    // 重放那一次带的是**新**令牌；带旧的等于白续
    expect(out.ok && out.data.auth).toBe('Bearer t2');
    expect(readSession()?.accessToken).toBe('t2');
    expect(quotaCalls).toBe(2);
  });

  it('续不上才算真过期：清会话并广播，不是静默的「请求失败」', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({}, { '/v1/quota': 401, '/v1/oauth/token': 401 });
    const out = await api('/v1/quota');
    expect(out.ok).toBe(false);
    expect(!out.ok && out.error.code).toBe('session-expired');
    expect(readSession()).toBeUndefined();
  });

  it('续不上时页面弹「登录已过期」，而不是让每个按钮各自变成失败', async () => {
    writeSession({ ...ADMIN_SESSION, role: 'member' });
    mockApi({}, { '/v1/quota': 401, '/v1/devices': 401, '/v1/oauth/token': 401 });
    render(<App initialPath="/account" />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '登录已过期' })).toBeTruthy();
    });
    expect(screen.getByText('重新登录')).toBeTruthy();
  });
});

describe('管理端', () => {
  it('概览说明本机存储与企业对话审计的范围，且没有充值', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({});
    render(<App initialPath="/admin" />);
    await waitFor(() => {
      expect(screen.getByText(/企业对话审计/)).toBeTruthy();
    });
    expect(screen.getByText(/个人任务和产物保存在成员的电脑上/)).toBeTruthy();
    expect(screen.queryByText(/充值/)).toBeNull();
    expect(screen.queryByText(/升级套餐/)).toBeNull();
  });

  it('mustChangePassword 为真时只渲染改密，不渲染任何管理动作（11 §12 第 23 条）', () => {
    writeSession({ ...ADMIN_SESSION, mustChangePassword: true });
    render(<App initialPath="/admin" />);
    expect(screen.getByLabelText('当前密码')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: '管理端导航' })).toBeNull();
    expect(screen.queryByText('邀请成员')).toBeNull();
    expect(screen.queryByText('签发新策略包')).toBeNull();
  });

  it('常驻分区保持原有云端职责，包括企业对话审计入口', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({});
    render(<App initialPath="/admin" />);
    const nav = await screen.findByRole('navigation', { name: '管理端导航' });
    const labels = within(nav)
      .getAllByRole('link')
      .map((node) => node.textContent?.replace(/\d+$/, '').trim());
    expect(labels).toEqual([
      '概览',
      '成员',
      '默认模型',
      '用量与配额',
      '数据保护',
      '策略与审计',
      '对话审计',
    ]);
  });

  it('邀请成员只按邮箱，不要求手粘 userId', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({
      '/v1/admin/members': {
        members: [{ id: 'u1', email: 'a@b.c', role: 'admin', quotaClass: 'default' }],
      },
    });
    render(<App initialPath="/admin/members" />);
    fireEvent.click(await screen.findByText('邀请成员'));
    expect(await screen.findByLabelText('邮箱')).toBeTruthy();
    expect(screen.queryByLabelText('已注册用户 id')).toBeNull();
    expect(screen.queryByLabelText('用户 id')).toBeNull();
    // 被邀请的人不需要先注册 —— 这正是原先卡住企业第一天的那一步
    expect(screen.getByText(/不需要先注册/)).toBeTruthy();
  });

  it('邀请码不要求邮箱，列表里能看到码，并且不会去重发邮件', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://x');
      if (url.pathname === '/v1/admin/invites' && init?.method === 'POST') {
        const sent = JSON.parse(String(init.body)) as {
          channel?: string;
          email?: string;
          maxUses?: number;
        };
        expect(sent.channel).toBe('code');
        expect(sent.email).toBeUndefined();
        expect(sent.maxUses).toBe(1);
        return Response.json({
          invite: {
            id: 'ivc_1',
            channel: 'code',
            code: 'ABCD-2345',
            role: 'member',
            quotaClass: 'default',
            createdAt: 1,
            expiresAt: 1_800_000_000_000,
            maxUses: 1,
            useCount: 0,
          },
        });
      }
      if (url.pathname === '/v1/admin/members') {
        return Response.json({
          members: [{ id: 'u1', email: 'a@b.c', role: 'admin', quotaClass: 'default' }],
        });
      }
      if (url.pathname === '/v1/admin/invites') {
        return Response.json({
          invites: [
            {
              id: 'ivc_0',
              channel: 'code',
              code: 'WXYZ-6789',
              role: 'member',
              quotaClass: 'default',
              createdAt: 1,
              expiresAt: 1_800_000_000_000,
              maxUses: 1,
              useCount: 0,
            },
          ],
        });
      }
      return Response.json(EMPTY);
    });
    render(<App initialPath="/admin/members" />);
    expect(await screen.findByText('WXYZ-6789')).toBeTruthy();
    expect(screen.getByRole('button', { name: '换码' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重发' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: '邀请成员' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: '邀请码' }));
    expect(screen.queryByLabelText('邮箱')).toBeNull();
    expect(screen.getByText(/不证明邮箱是他的/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '生成邀请码' }));
    expect(await screen.findByText('ABCD-2345')).toBeTruthy();
  });

  it('用量页只有当期聚合：没有按天曲线，也没有明细导出（Q43=A / 第 24 条）', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({ '/v1/admin/usage': { tenantUsed: 42, members: [] } });
    render(<App initialPath="/admin/usage" />);
    await waitFor(() => {
      expect(screen.getByText(/本租户当期总量/)).toBeTruthy();
    });
    // 断言的是**没有那个能力**，不是没有那两个字 ——
    // 这一页恰恰要把「不给按天曲线」明说出来，所以不能用字面扫描。
    expect(screen.queryByRole('button', { name: /导出/ })).toBeNull();
    expect(screen.queryByRole('table', { name: /按天|趋势/ })).toBeNull();
    expect(screen.getByText(/没有按人按天的曲线/)).toBeTruthy();
  });

  it('审计可以导出、用量不能 —— 两类数据的分界要写在页面上', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({});
    render(<App initialPath="/admin/policy" />);
    await waitFor(() => {
      expect(screen.getByText('导出 CSV')).toBeTruthy();
    });
    expect(screen.getByText(/用量明细不能导出/)).toBeTruthy();
  });

  it('一段加载失败时说清「空不是因为没有数据」，并给重试', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({}, { '/v1/admin/members': 500 });
    render(<App initialPath="/admin/members" />);
    await waitFor(() => {
      expect(screen.getByText(/不是因为没有数据/)).toBeTruthy();
    });
    expect(screen.getByText('重试')).toBeTruthy();
  });

  it('只剩一名管理员时「收回管理员」禁用并给原因，不是点了再吃 403', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({
      '/v1/admin/members': {
        members: [
          { id: 'u1', email: 'admin@x.com', role: 'admin', quotaClass: 'default' },
          { id: 'u2', email: 'b@x.com', role: 'member', quotaClass: 'default' },
        ],
      },
    });
    render(<App initialPath="/admin/members" />);
    fireEvent.click(await screen.findByLabelText('admin@x.com 的更多操作'));
    const item = await screen.findByRole('menuitem', { name: '收回管理员权限…' });
    expect((item as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/不能收回最后一名管理员/)).toBeTruthy();
  });

  it('撤销策略包要先确认，并说清它回到的是「没有策略」而不是上一份', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({
      '/v1/admin/policy-pack': {
        current: {
          id: 'p1',
          kid: 'k1',
          issuedAt: 1_700_000_000,
          expiresAt: 1_800_000_000,
          disabledModels: [],
          disabledProfiles: [],
          allowCustom: false,
          allowManagedHooksOnly: false,
          disableShare: false,
          disableSlots: false,
          forceAudit: false,
          revoked: false,
        },
        history: [],
      },
      '/v1/admin/policy-pack/reach': { total: 3, pulled: 1, stale: [] },
    });
    render(<App initialPath="/admin/policy" />);
    fireEvent.click(await screen.findByText('撤销…'));
    expect(await screen.findByRole('heading', { name: '撤销当前策略包？' })).toBeTruthy();
    expect(screen.getByText(/不是回到上一份包/)).toBeTruthy();
    // 勾之前不许撤 —— 这个按钮解的是全租户每台设备的锁
    expect((screen.getByText('撤销').closest('button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('策略包生效面把「已签发」和「已生效」分开说', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({
      '/v1/admin/policy-pack': {
        current: {
          id: 'p1',
          kid: 'k1',
          issuedAt: 1_700_000_000,
          expiresAt: 1_800_000_000,
          disabledModels: [],
          disabledProfiles: [],
          allowCustom: true,
          allowManagedHooksOnly: false,
          disableShare: false,
          disableSlots: false,
          forceAudit: false,
          revoked: false,
        },
        history: [],
      },
      '/v1/admin/policy-pack/reach': {
        total: 3,
        pulled: 1,
        stale: [
          { deviceId: 'd2', name: '会议室共用机', platform: 'win', lastSeenAt: 1_700_000_000 },
          { deviceId: 'd3', name: '刘洋的 Air', platform: 'mac', lastSeenAt: 1_700_000_000 },
        ],
      },
    });
    render(<App initialPath="/admin/policy" />);
    await waitFor(() => {
      expect(screen.getByText(/3 台设备中 1 台已拉取/)).toBeTruthy();
    });
    expect(screen.getByText(/拉取，不是推送/)).toBeTruthy();
    expect(screen.getByText('会议室共用机')).toBeTruthy();
  });
});

describe('改密', () => {
  it('/account/password 有当前密码与新密码（11 §12 第 23 条）', () => {
    writeSession({ ...ADMIN_SESSION, mustChangePassword: true });
    render(<App initialPath="/account/password" />);
    expect(screen.getByRole('heading', { name: '修改密码' })).toBeTruthy();
    expect(screen.getByLabelText('当前密码')).toBeTruthy();
    expect(screen.getByLabelText('新密码')).toBeTruthy();
    expect(screen.getByLabelText('确认新密码')).toBeTruthy();
  });

  it('改密成功后用 /v1/me 翻掉 mustChangePassword，不靠前端自记', async () => {
    writeSession({ ...ADMIN_SESSION, mustChangePassword: true });
    mockApi({ '/v1/me': { role: 'admin', mustChangePassword: false, tenantId: 'ten_1' } });
    render(<App initialPath="/account/password" />);
    fireEvent.change(screen.getByLabelText('当前密码'), { target: { value: 'change-me' } });
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'new-password-1' } });
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'new-password-1' } });
    fireEvent.submit(screen.getByLabelText('当前密码').closest('form')!);
    await waitFor(() => {
      expect(readSession()?.mustChangePassword).toBe(false);
    });
  });

  it('两次密码不一致时按钮禁用并给原因，不让服务端来拒', () => {
    writeSession({ ...ADMIN_SESSION, mustChangePassword: true });
    render(<App initialPath="/account/password" />);
    fireEvent.change(screen.getByLabelText('新密码'), { target: { value: 'aaaaaaaaaaaa' } });
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'bbbbbbbbbbbb' } });
    const button = screen.getByText('更新密码').closest('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('两次输入的密码不一样。')).toBeTruthy();
  });
});

describe('账号页', () => {
  it('声明没有充值或升级入口（Q42）', async () => {
    writeSession({ ...ADMIN_SESSION, role: 'member' });
    mockApi({ '/v1/quota': { used: 10, limit: 100, quotaClass: '标准' } });
    render(<App initialPath="/account" />);
    await waitFor(() => {
      expect(screen.getByText(/没有充值或升级入口/)).toBeTruthy();
    });
  });

  it('吊销其他全部设备要先确认，并说清本机数据不动（Q40）', async () => {
    writeSession({ ...ADMIN_SESSION, role: 'member' });
    mockApi({
      '/v1/quota': { used: 10, limit: 100 },
      '/v1/devices': {
        devices: [
          { id: 'd1', name: '本机', platform: 'mac', lastSeenAt: 1_700_000_000, revoked: false },
        ],
      },
    });
    render(<App initialPath="/account" />);
    fireEvent.click(await screen.findByText('吊销其他全部设备'));
    expect(await screen.findByRole('heading', { name: '吊销其他全部设备？' })).toBeTruthy();
    expect(screen.getByText(/本机数据不受影响/)).toBeTruthy();
  });
});

describe('邀请页', () => {
  it('不读会话、不带 authorization —— 收件人还没登录（与分享页同一条理由）', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = mockApi({
      '/v1/invite': {
        email: 'new@x.com',
        tenantName: '示例科技',
        registered: false,
        expiresAt: 1_800_000_000,
      },
    });
    render(<App initialPath="/invite" initialSearch="?token=abc" />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '加入「示例科技」' })).toBeTruthy();
    });
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/v1/invite'));
    const headers = new Headers(call?.[1]?.headers);
    expect(headers.get('authorization')).toBeNull();
  });

  it('没注册过的人要设密码，注册过的人不碰密码', async () => {
    mockApi({
      '/v1/invite': {
        email: 'old@x.com',
        tenantName: '示例科技',
        registered: true,
        expiresAt: 1_800_000_000,
      },
    });
    render(<App initialPath="/invite" initialSearch="?token=abc" />);
    await waitFor(() => {
      expect(screen.getByText(/不会改你的密码/)).toBeTruthy();
    });
    expect(screen.queryByLabelText('设置密码')).toBeNull();
  });

  it('没有链接令牌时改走邀请码，并且不带 authorization', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = mockApi({
      '/v1/invite-code/preview': {
        tenantName: '示例科技',
        role: 'member',
        quotaClass: 'default',
        expiresAt: 1_800_000_000,
      },
    });
    render(<App initialPath="/invite" />);
    fireEvent.change(screen.getByLabelText('邀请码'), { target: { value: 'ABCD-2345' } });
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '加入「示例科技」' })).toBeTruthy();
    });
    const call = fetchMock.mock.calls.find((item) =>
      String(item[0]).includes('/v1/invite-code/preview'),
    );
    expect(new Headers(call?.[1]?.headers).get('authorization')).toBeNull();
    expect(screen.getByLabelText('邮箱')).toBeTruthy();
    expect(screen.getByText(/不会改掉已有密码/)).toBeTruthy();
  });
});

describe('展示口径', () => {
  it('limit <= 0 是「不限」，不是「/ 0」—— 两处显示过口径不一致', () => {
    expect(formatQuota(1240500, 0)).toContain('不设上限');
    expect(formatQuota(1240500, 0)).not.toContain('/ 0');
    expect(formatQuota(10, 100)).toBe('10 / 100 tokens');
  });

  it('密码强度规则只有一份，三处表单共用，并拦截弱密码', () => {
    expect(passwordStrength('').score).toBe(0);
    expect(passwordStrength('short').hint).toContain('太短');
    expect(passwordStrength('correct-horse-1').score).toBeGreaterThanOrEqual(3);
    expect(isPasswordValid('short1')).toBe(false);
    expect(isPasswordValid('onlylettersonly')).toBe(false);
    expect(isPasswordValid('123456789012')).toBe(false);
    expect(isPasswordValid('correct-horse-1')).toBe(true);
  });

  it('审计导出是身份面的事：CSV 里没有任务 / 产物 / prompt，且防公式注入', () => {
    const csv = auditToCsv([
      {
        at: 1_700_000_000,
        action: 'invite-member',
        actorEmail: 'a@x.com',
        targetRef: '=CMD|" /C calc"!A0',
      },
    ]);
    expect(csv).toContain('邀请成员');
    expect(csv).not.toMatch(/thread|artifact|prompt|cwd/i);
    expect(csv).toContain('"\'=CMD|"" /C calc""!A0"');
  });

  it('diff 把「移除一条限制」显式画出来 —— 那是管理员最容易漏看的一条', () => {
    const rows = buildDiff(
      {
        id: 'p',
        kid: 'k',
        issuedAt: 0,
        expiresAt: 0,
        disabledModels: ['glm'],
        disabledProfiles: ['evowork-full'],
        allowCustom: false,
        allowManagedHooksOnly: false,
        disableShare: false,
        disableSlots: false,
        forceAudit: false,
        disableOfficialHub: false,
        revoked: false,
      },
      {
        disabledModels: [],
        disabledProfiles: ['evowork-full'],
        allowCustom: false,
        allowManagedHooksOnly: false,
        disableShare: false,
        forceAudit: false,
        disableOfficialHub: true,
        expiresInDays: 30,
        graceInDays: '',
        reason: 'x',
      },
    );
    const removed = rows.find((row) => row.kind === 'remove');
    expect(removed?.text).toContain('glm');
    expect(removed?.note).toContain('设备将恢复');
    // 13 §4.7 ①：关掉官方源也要出现在 diff 里，管理员看得见自己改了它
    expect(rows.some((row) => row.text.includes('禁用 EvoWork 精选源'))).toBe(true);
  });
});

describe('添加模型', () => {
  it('官方接口用固定地址测试与保存，不沿用上一家的密钥', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = mockApi({
      '/v1/admin/models/probe': { ok: true, models: ['gpt-5.4'] },
    });
    render(<App initialPath="/admin/models" />);
    fireEvent.click(await screen.findByText('添加模型'));
    const key = screen.getByLabelText('上游 API 密钥') as HTMLInputElement;
    fireEvent.change(key, { target: { value: 'previous' } });
    fireEvent.change(screen.getByLabelText('协议适配类型'), { target: { value: 'openai' } });
    expect(key.value).toBe('');
    fireEvent.change(key, { target: { value: 'sk-test' } });
    fireEvent.click(screen.getByText('测试连接'));
    await screen.findByText(/拉到 1 个模型/);
    fireEvent.click(screen.getByRole('button', { name: '保存模型' }));
    const connection = { baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' };
    await waitFor(() =>
      expect(
        fetchMock.mock.calls
          .filter(([, init]) => init?.method === 'POST')
          .map(([, init]) => JSON.parse(String(init?.body))),
      ).toEqual([
        connection,
        expect.objectContaining({ ...connection, provider: 'openai', upstreamModel: 'gpt-5.4' }),
      ]),
    );
  });

  it('「测试连接」走服务端探针，不从浏览器直连上游（那会被 CORS 挡死）', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = mockApi({
      '/v1/admin/models/probe': { ok: true, models: ['deepseek-v4', 'deepseek-r2'] },
    });
    render(<App initialPath="/admin/models" />);
    fireEvent.click(await screen.findByText('添加模型'));
    fireEvent.change(await screen.findByLabelText('上游 base_url'), {
      target: { value: 'https://api.deepseek.com' },
    });
    fireEvent.change(screen.getByLabelText('上游 API 密钥'), { target: { value: 'sk-x' } });
    fireEvent.click(screen.getByText('测试连接'));

    await waitFor(() => {
      expect(screen.getByText(/拉到 2 个模型/)).toBeTruthy();
    });
    // 请求打在我们自己的 identity 上；厂商域名不该出现在浏览器发起的任何一次调用里
    const hosts = fetchMock.mock.calls.map((call) => new URL(String(call[0]), 'http://x').hostname);
    expect(hosts).not.toContain('api.deepseek.com');
  });

  it('测试连接拉回多个模型后支持多选勾选并逐条保存（留空显示名用各自模型名，填了作前缀）', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = mockApi({
      '/v1/admin/models/probe': {
        ok: true,
        models: ['deepseek/v4-flash', 'openai/gpt-5', 'anthropic/claude-4'],
      },
      '/v1/admin/models': { id: 'mdl_1', models: [] },
    });
    render(<App initialPath="/admin/models" />);
    fireEvent.click(await screen.findByText('添加模型'));
    fireEvent.change(await screen.findByLabelText('上游 base_url'), {
      target: { value: 'https://api.lyrouter.com' },
    });
    fireEvent.change(screen.getByLabelText('上游 API 密钥'), { target: { value: 'sk-multi' } });
    fireEvent.click(screen.getByText('测试连接'));

    await waitFor(() => {
      expect(screen.getByText(/拉到 3 个模型/)).toBeTruthy();
    });

    // 多选之前保存按钮禁用，勾选两个模型后可保存
    const saveBefore = screen.getByRole('button', { name: '保存模型' }) as HTMLButtonElement;
    expect(saveBefore.disabled).toBe(true);

    fireEvent.click(screen.getByLabelText('deepseek/v4-flash'));
    fireEvent.click(screen.getByLabelText('openai/gpt-5'));

    const saveMulti = screen.getByRole('button', { name: '保存 2 个模型' }) as HTMLButtonElement;
    expect(saveMulti.disabled).toBe(false);
    fireEvent.click(saveMulti);

    await waitFor(() => {
      const postBodies = fetchMock.mock.calls
        .filter(
          ([url, init]) => String(url).endsWith('/v1/admin/models') && init?.method === 'POST',
        )
        .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
      expect(postBodies).toHaveLength(2);
      expect(postBodies[0]).toMatchObject({
        modelId: 'deepseek/v4-flash',
        displayName: 'deepseek/v4-flash',
        upstreamModel: 'deepseek/v4-flash',
      });
      expect(postBodies[1]).toMatchObject({
        modelId: 'openai/gpt-5',
        displayName: 'openai/gpt-5',
        upstreamModel: 'openai/gpt-5',
      });
    });
  });

  it('多选时填写显示名作为前缀，且列表超过 6 个模型时提供搜索筛选与全选匹配', async () => {
    writeSession(ADMIN_SESSION);
    const models = [
      'deepseek/v4-flash',
      'deepseek/r1',
      'openai/gpt-5',
      'openai/o3',
      'anthropic/claude-4',
      'zhipu/glm-5',
      'moonshot/kimi-k3',
    ];
    const fetchMock = mockApi({
      '/v1/admin/models/probe': { ok: true, models },
      '/v1/admin/models': { id: 'mdl_1', models: [] },
    });
    render(<App initialPath="/admin/models" />);
    fireEvent.click(await screen.findByText('添加模型'));
    fireEvent.change(await screen.findByLabelText('显示名'), { target: { value: 'LyRouter' } });
    fireEvent.change(screen.getByLabelText('上游 base_url'), {
      target: { value: 'https://api.lyrouter.com' },
    });
    fireEvent.change(screen.getByLabelText('上游 API 密钥'), { target: { value: 'sk-multi' } });
    fireEvent.click(screen.getByText('测试连接'));

    await waitFor(() => {
      expect(screen.getByLabelText('筛选模型名称')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('筛选模型名称'), { target: { value: 'deepseek' } });
    fireEvent.click(screen.getByRole('button', { name: '全选匹配' }));
    fireEvent.click(screen.getByRole('button', { name: '保存 2 个模型' }));

    await waitFor(() => {
      const postBodies = fetchMock.mock.calls
        .filter(
          ([url, init]) => String(url).endsWith('/v1/admin/models') && init?.method === 'POST',
        )
        .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
      expect(postBodies).toHaveLength(2);
      expect(postBodies.map((b) => b.displayName)).toEqual([
        'LyRouter · deepseek/v4-flash',
        'LyRouter · deepseek/r1',
      ]);
    });
  });

  async function openAddDialog() {
    render(<App initialPath="/admin/models" />);
    fireEvent.click(await screen.findByText('添加模型'));
    fireEvent.change(screen.getByLabelText('上游 base_url'), {
      target: { value: 'https://one.example/v1' },
    });
    fireEvent.change(screen.getByLabelText('上游 API 密钥'), { target: { value: 'test-key' } });
  }

  function postedModels() {
    return vi
      .mocked(fetch)
      .mock.calls.filter(
        ([url, init]) => String(url).endsWith('/v1/admin/models') && init?.method === 'POST',
      )
      .map(([, init]) => JSON.parse(String(init?.body)) as ModelPost);
  }

  interface ModelPost {
    displayName: string;
    modelId: string;
    createOnly: boolean;
    baseUrl: string;
  }

  it('全选只创建未配置的模型', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({
      '/v1/admin/models': {
        models: [
          { id: 'shared', displayName: '原模型', upstreamModel: 'shared', provider: 'private' },
        ],
      },
      '/v1/admin/models/probe': { ok: true, models: ['shared', 'fresh'] },
    });
    await openAddDialog();
    fireEvent.click(screen.getByText('测试连接'));
    expect(
      ((await screen.findByRole('checkbox', { name: /shared/ })) as HTMLInputElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '全选' }));
    fireEvent.click(screen.getByRole('button', { name: '保存模型' }));
    await waitFor(() =>
      expect(postedModels()).toEqual([
        expect.objectContaining({ modelId: 'fresh', createOnly: true }),
      ]),
    );
  });

  it('多行手工录入会分别创建模型，重复名称只提交一次', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({ '/v1/admin/models': { models: [] } });
    await openAddDialog();
    fireEvent.change(screen.getByLabelText('模型名称'), {
      target: { value: 'alpha\nbeta，alpha' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存 2 个模型' }));
    await waitFor(() =>
      expect(postedModels().map((model) => model.modelId)).toEqual(['alpha', 'beta']),
    );
  });

  async function prepareTwoModels() {
    writeSession(ADMIN_SESSION);
    const requests = mockApi({});
    await openAddDialog();
    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: 'model-a,model-b' } });
    return requests;
  }

  function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status });
  }

  it('保存期间取消和 Esc 都不能关闭弹窗，完成后可以重新填表', async () => {
    const requests = await prepareTwoModels();
    let finish!: (response: Response) => void;
    requests.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.click(screen.getByRole('button', { name: '保存 2 个模型' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(postedModels().map((model) => model.modelId)).toEqual(['model-a']);
    await act(async () => finish(jsonResponse({ id: 'model-a' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(postedModels().map((model) => model.modelId)).toEqual(['model-a', 'model-b']);
    fireEvent.click(screen.getAllByText('添加模型')[0]!);
    expect((screen.getByLabelText('模型名称') as HTMLTextAreaElement).value).toBe('');
  });

  it('保存响应中途断开后允许关闭弹窗', async () => {
    const requests = await prepareTwoModels();
    requests.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('connection reset'));
          },
        }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: '保存 2 个模型' }));
    await screen.findAllByText('连不上账号服务');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(postedModels().map((model) => model.modelId)).toEqual(['model-a']);
  });

  it('首项创建冲突后刷新目录，重试从未保存的模型继续', async () => {
    const requests = await prepareTwoModels();
    requests
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: '模型已存在', code: 'conflict' } }, 409),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          models: [
            {
              id: 'model-a',
              displayName: '其他管理员的模型',
              provider: 'private',
              upstreamModel: 'model-a',
            },
          ],
        }),
      );
    fireEvent.click(screen.getByRole('button', { name: '保存 2 个模型' }));
    await screen.findByText('其他管理员的模型');
    fireEvent.click(screen.getByRole('button', { name: '保存模型' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(postedModels().map((model) => model.modelId)).toEqual(['model-a', 'model-b']);
  });

  it('部分成功后即使只剩一个模型也沿用批次显示名前缀', async () => {
    const requests = await prepareTwoModels();
    fireEvent.change(screen.getByLabelText('显示名'), { target: { value: 'Team' } });
    requests
      .mockResolvedValueOnce(jsonResponse({ id: 'model-a' }))
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: '请重试', code: 'unavailable' } }, 503),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          models: [
            {
              id: 'model-a',
              displayName: 'Team · model-a',
              provider: 'private',
              upstreamModel: 'model-a',
            },
          ],
        }),
      );
    fireEvent.click(screen.getByRole('button', { name: '保存 2 个模型' }));
    await screen.findByText('Team · model-a');
    fireEvent.click(screen.getByRole('button', { name: '保存模型' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(postedModels().map((model) => model.displayName)).toEqual([
      'Team · model-a',
      'Team · model-b',
      'Team · model-b',
    ]);
  });

  it('旧地址的探测最后返回时仍使用新地址的模型', async () => {
    writeSession(ADMIN_SESSION);
    const f = mockApi({ '/v1/admin/models': { models: [] } });
    await openAddDialog();
    let finishFirst!: (response: Response) => void;
    f.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishFirst = resolve;
        }),
    );
    fireEvent.click(screen.getByText('测试连接'));
    fireEvent.change(screen.getByLabelText('上游 base_url'), {
      target: { value: 'https://two.example/v1' },
    });
    f.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, models: ['current'] })));
    fireEvent.click(screen.getByText('测试连接'));
    await screen.findByRole('checkbox', { name: 'current' });
    await act(async () =>
      finishFirst(new Response(JSON.stringify({ ok: true, models: ['obsolete'] }))),
    );
    fireEvent.click(screen.getByRole('button', { name: '保存模型' }));
    await waitFor(() =>
      expect(postedModels()).toEqual([
        expect.objectContaining({ modelId: 'current', baseUrl: 'https://two.example/v1' }),
      ]),
    );
  });

  it('「替换密钥…」会回填既有模型名与上游模型，保存时沿用原 modelId', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({
      '/v1/admin/models': {
        models: [
          {
            id: 'evowork/hosted-flash',
            displayName: 'DeepSeek 托管',
            provider: 'deepseek',
            upstreamModel: 'deepseek-chat',
            adapter: 'deepseek',
            credentialSource: 'hosted',
          },
        ],
      },
    });
    render(<App initialPath="/admin/models" />);
    fireEvent.click(await screen.findByLabelText('DeepSeek 托管 的更多操作'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '替换密钥…' }));
    expect(await screen.findByRole('heading', { name: '替换「DeepSeek 托管」密钥' })).toBeTruthy();
    expect((screen.getByLabelText('显示名') as HTMLInputElement).value).toBe('DeepSeek 托管');
    expect((screen.getByLabelText('模型名称') as HTMLInputElement).value).toBe('deepseek-chat');
    fireEvent.change(screen.getByLabelText('上游 base_url'), {
      target: { value: 'https://two.example/v1' },
    });
    fireEvent.change(screen.getByLabelText('上游 API 密钥'), { target: { value: 'replacement' } });
    fireEvent.click(screen.getByRole('button', { name: '保存并替换密钥' }));
    await waitFor(() =>
      expect(postedModels()).toEqual([
        expect.objectContaining({ modelId: 'evowork/hosted-flash', createOnly: false }),
      ]),
    );
  });
});

describe('功能修复回归', () => {
  it('验证链接失效后可直接重发验证邮件，不再引导重新注册', async () => {
    const fetchMock = mockApi(
      { '/v1/verify-email': { error: { message: '链接已过期', code: 'expired' } } },
      { '/v1/verify-email': 401 },
    );
    render(<App initialPath="/verify" initialSearch="?token=bad" />);
    await screen.findByText('链接已过期');
    fireEvent.change(screen.getByLabelText('注册邮箱'), { target: { value: 'user@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: '重新发送验证邮件' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).endsWith('/v1/resend-verification')),
      ).toBe(true);
    });
  });

  it('成员管理支持移出租户，并禁止移出最后一名管理员', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = mockApi({
      '/v1/admin/members': {
        members: [
          { id: 'u1', email: 'admin@x.com', role: 'admin', quotaClass: 'default' },
          { id: 'u2', email: 'b@x.com', role: 'member', quotaClass: 'default' },
        ],
      },
    });
    render(<App initialPath="/admin/members" />);
    fireEvent.click(await screen.findByLabelText('admin@x.com 的更多操作'));
    const disabledRemove = await screen.findByRole('menuitem', { name: '移出租户…' });
    expect((disabledRemove as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(screen.getByLabelText('b@x.com 的更多操作'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '移出租户…' }));
    expect(await screen.findByRole('heading', { name: '移出「b@x.com」？' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '移出租户' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).endsWith('/v1/admin/members/remove')),
      ).toBe(true);
    });
  });

  it('用量与配额页支持编辑/删除配额班级，并可在界面调整提醒阈值', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = mockApi({
      '/v1/admin/usage': { tenantUsed: 100, members: [] },
      '/v1/admin/quota-classes': {
        classes: [
          { name: 'default', tokensLimit: 0 },
          { name: 'pro', tokensLimit: 5_000_000 },
        ],
      },
      '/v1/admin/settings': { warnMember: true, warnPercent: 80, warnAdmin: true },
    });
    render(<App initialPath="/admin/usage" />);

    expect(await screen.findByLabelText('编辑班级 default')).toBeTruthy();
    expect(screen.queryByLabelText('删除班级 default')).toBeNull();

    // 编辑 pro 班级上限
    fireEvent.click(screen.getByLabelText('编辑班级 pro'));
    expect(await screen.findByRole('heading', { name: '编辑配额班级「pro」' })).toBeTruthy();
    expect((screen.getByLabelText('token 上限') as HTMLInputElement).value).toBe('5000000');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    // 删除 pro 班级
    fireEvent.click(screen.getByLabelText('删除班级 pro'));
    expect(await screen.findByRole('heading', { name: '删除配额班级「pro」？' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '删除班级' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith('/v1/admin/quota-classes/delete'),
        ),
      ).toBe(true);
    });

    // 调整提醒阈值到 90%
    fireEvent.change(screen.getByLabelText('提醒阈值（%）'), { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: '保存阈值' }));
    await waitFor(() => {
      const settingsCall = fetchMock.mock.calls.find(
        ([url, init]) => String(url).endsWith('/v1/admin/settings') && init?.method === 'POST',
      );
      expect(settingsCall).toBeTruthy();
      expect(JSON.parse(String(settingsCall?.[1]?.body))).toEqual({ warnPercent: 90 });
    });
  });
});

describe('生图与生视频模型管理', () => {
  it('支持切换模型类型为生图模型与生视频模型，自动预填地址、推荐型号并提交 kind', async () => {
    writeSession(ADMIN_SESSION);
    const fetchMock = mockApi({
      '/v1/admin/models': { id: 'mdl_media', models: [] },
      '/v1/admin/models/probe': {
        ok: true,
        models: ['doubao-1-5-pro', 'doubao-seedream-5-0-flash-260915'],
      },
    });
    render(<App initialPath="/admin/models" />);
    fireEvent.click(await screen.findByText('添加模型'));

    // 切到生图模型：默认选中 ark-seedream 并预填火山方舟地址
    fireEvent.change(screen.getByLabelText('模型类型'), { target: { value: 'image' } });
    expect((screen.getByLabelText('协议适配类型') as HTMLSelectElement).value).toBe('ark-seedream');
    expect((screen.getByLabelText('上游 base_url') as HTMLInputElement).value).toBe(
      'https://ark.cn-beijing.volces.com/api/v3',
    );

    // 切到 openai-images 时自动切到 OpenAI 地址
    fireEvent.change(screen.getByLabelText('协议适配类型'), {
      target: { value: 'openai-images' },
    });
    expect((screen.getByLabelText('上游 base_url') as HTMLInputElement).value).toBe(
      'https://api.openai.com/v1',
    );

    // 切回 ark-seedream，点测试连接并勾选生图模型保存
    fireEvent.change(screen.getByLabelText('协议适配类型'), {
      target: { value: 'ark-seedream' },
    });
    fireEvent.change(screen.getByLabelText('上游 API 密钥'), { target: { value: 'ark-key-1' } });
    fireEvent.click(screen.getByText('测试连接'));
    await screen.findByText(/拉到 2 个模型/);

    // 生图模型应排在清单最前
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes[0]?.closest('label')?.textContent).toContain(
      'doubao-seedream-5-0-flash-260915',
    );
    fireEvent.click(screen.getByLabelText('doubao-seedream-5-0-flash-260915'));
    fireEvent.click(screen.getByRole('button', { name: '保存模型' }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, init]) => String(url).endsWith('/v1/admin/models') && init?.method === 'POST',
      );
      expect(post).toBeTruthy();
      expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
        modelId: 'doubao-seedream-5-0-flash-260915',
        provider: 'ark-seedream',
        adapter: 'ark-seedream',
        kind: 'image',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      });
    });

    // 再添加一个生视频模型（点击推荐型号快速填入）
    fireEvent.click(screen.getAllByRole('button', { name: '添加模型' })[0]!);
    fireEvent.change(screen.getByLabelText('模型类型'), { target: { value: 'video' } });
    expect((screen.getByLabelText('协议适配类型') as HTMLSelectElement).value).toBe('ark-seedance');
    fireEvent.change(screen.getByLabelText('上游 API 密钥'), { target: { value: 'ark-key-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Seedance 2.5' }));
    fireEvent.click(screen.getByRole('button', { name: '保存模型' }));

    await waitFor(() => {
      const posts = fetchMock.mock.calls
        .filter(
          ([url, init]) => String(url).endsWith('/v1/admin/models') && init?.method === 'POST',
        )
        .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
      expect(posts[1]).toMatchObject({
        modelId: 'doubao-seedance-2-5-260628',
        provider: 'ark-seedance',
        adapter: 'ark-seedance',
        kind: 'video',
      });
    });
  });

  it('列表页支持按文本对话 / 生图模型 / 生视频模型分类筛选并展示类型徽标', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({
      '/v1/admin/models': {
        models: [
          {
            id: 'deepseek-chat',
            displayName: 'DeepSeek 对话',
            provider: 'deepseek',
            upstreamModel: 'deepseek-chat',
            adapter: 'deepseek',
            kind: 'text',
            credentialSource: 'hosted',
          },
          {
            id: 'doubao-seedream-5-0-flash-260915',
            displayName: 'Seedream 生图',
            provider: 'ark-seedream',
            upstreamModel: 'doubao-seedream-5-0-flash-260915',
            adapter: 'ark-seedream',
            kind: 'image',
            credentialSource: 'hosted',
          },
          {
            id: 'doubao-seedance-2-5-260628',
            displayName: 'Seedance 视频',
            provider: 'ark-seedance',
            upstreamModel: 'doubao-seedance-2-5-260628',
            adapter: 'ark-seedance',
            kind: 'video',
            credentialSource: 'hosted',
          },
        ],
      },
    });
    render(<App initialPath="/admin/models" />);

    expect(await screen.findByText('DeepSeek 对话')).toBeTruthy();
    expect(screen.getByText('Seedream 生图')).toBeTruthy();
    expect(screen.getByText('Seedance 视频')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '生图模型（1）' }));
    expect(screen.getByText('Seedream 生图')).toBeTruthy();
    expect(screen.queryByText('DeepSeek 对话')).toBeNull();
    expect(screen.queryByText('Seedance 视频')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '生视频模型（1）' }));
    expect(screen.getByText('Seedance 视频')).toBeTruthy();
    expect(screen.queryByText('Seedream 生图')).toBeNull();
  });

  it('策略签发向导对生图/生视频模型标注类型，方便管理员区分停用范围', async () => {
    writeSession(ADMIN_SESSION);
    mockApi({
      '/v1/admin/policy-pack': { current: null, history: [] },
      '/v1/admin/policy-pack/reach': { total: 1, pulled: 1, stale: [] },
      '/v1/admin/audit': { events: [] },
      '/v1/admin/models': {
        models: [
          {
            id: 'deepseek-chat',
            displayName: 'DeepSeek 对话',
            provider: 'deepseek',
            upstreamModel: 'deepseek-chat',
            adapter: 'deepseek',
            kind: 'text',
            credentialSource: 'hosted',
          },
          {
            id: 'seedream-5',
            displayName: 'Seedream 5.0',
            provider: 'ark-seedream',
            upstreamModel: 'doubao-seedream-5-0-flash-260915',
            adapter: 'ark-seedream',
            kind: 'image',
            credentialSource: 'hosted',
          },
          {
            id: 'seedance-2-5',
            displayName: 'Seedance 2.5',
            provider: 'ark-seedance',
            upstreamModel: 'doubao-seedance-2-5-260628',
            adapter: 'ark-seedance',
            kind: 'video',
            credentialSource: 'hosted',
          },
        ],
      },
    });
    render(<App initialPath="/admin/policy" />);
    fireEvent.click(await screen.findByRole('button', { name: '签发策略包' }));
    expect(await screen.findByLabelText('DeepSeek 对话')).toBeTruthy();
    expect(screen.getByLabelText('Seedream 5.0（生图模型）')).toBeTruthy();
    expect(screen.getByLabelText('Seedance 2.5（生视频模型）')).toBeTruthy();
  });
});
