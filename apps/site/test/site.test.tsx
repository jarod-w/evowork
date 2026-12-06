import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { App } from '../src/app.js';
import { buildPath, parseRoute } from '../src/router.js';

describe('路由与双语解析', () => {
  it('正确解析中英文路径、渠道合作页与文档 slug', () => {
    expect(parseRoute('/zh/', 'zh')).toEqual({ locale: 'zh', page: 'home' });
    expect(parseRoute('/en/download', 'zh')).toEqual({ locale: 'en', page: 'download' });
    expect(parseRoute('/zh/partners', 'en')).toEqual({ locale: 'zh', page: 'partners' });
    expect(parseRoute('/zh/docs/api-key-setup', 'en')).toEqual({
      locale: 'zh',
      page: 'docs',
      docSlug: 'api-key-setup',
    });
    expect(buildPath({ locale: 'en', page: 'enterprise' })).toBe('/en/enterprise');
    expect(buildPath({ locale: 'zh', page: 'partners' })).toBe('/zh/partners');
  });

  it('支持子路径部署前缀（如 /evwork/）的路由解析与拼装', () => {
    expect(parseRoute('/evwork', 'zh', '/evwork')).toEqual({ locale: 'zh', page: 'home' });
    expect(parseRoute('/evwork/', 'zh', '/evwork/')).toEqual({ locale: 'zh', page: 'home' });
    expect(parseRoute('/evwork/en/partners', 'zh', '/evwork/')).toEqual({
      locale: 'en',
      page: 'partners',
    });
    expect(parseRoute('/evwork/zh/docs/api-key-setup', 'en', '/evwork')).toEqual({
      locale: 'zh',
      page: 'docs',
      docSlug: 'api-key-setup',
    });
    expect(buildPath({ locale: 'zh', page: 'home' }, '/evwork/')).toBe('/evwork/zh/');
    expect(buildPath({ locale: 'en', page: 'enterprise' }, '/evwork')).toBe(
      '/evwork/en/enterprise',
    );
  });
});

describe('EvoWork 官网核心旅程（企业 AI 智慧中台定位）', () => {
  it('首页完整呈现企业 AI 大脑定位、因果对照、FDE 定制差异化、数据安全、6 个案例且不含旧员工工具/版本/GitHub 文案', () => {
    const { container } = render(
      <App initialRoute={{ locale: 'zh', page: 'home' }} platformOverride="macos" />,
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      '为企业量身定制、不断成长的 AI 大脑',
    );

    const bodyText = container.textContent ?? '';
    expect(bodyText).not.toContain('MIT');
    expect(bodyText).not.toContain('GitHub');
    expect(bodyText).not.toContain('账号登录');
    expect(bodyText).not.toContain('0.6.5');
    expect(bodyText).not.toContain('下载上手');
    expect(bodyText).not.toContain('企业级通用桌面智能体');
    expect(bodyText).not.toContain('渠道合作');
    expect(screen.getAllByRole('link', { name: '下载' }).length).toBeGreaterThanOrEqual(2);

    // 因果对照核心信息
    expect(bodyText).toContain('人走带不走客户');
    expect(bodyText).toContain('新人随时能接手');
    expect(bodyText).toContain('AI 智慧中台');

    // FDE 工程服务主打卖点 & 结论句
    expect(bodyText).toContain('为企业量身定制一套面向未来的 AI 解决方案，而不是通用产品。');
    expect(bodyText).toContain('FDE');

    // 本地化小模型作为不突出的可选增强项并如实说明
    expect(bodyText).toContain('可选增强方案');
    expect(bodyText).toContain('本地化小模型');

    // 6 个脱敏案例均呈现
    expect(bodyText).toContain('某世界 500 强德国工业企业');
    expect(bodyText).toContain('某机电技术服务企业');
    expect(bodyText).toContain('某大型白酒上市集团');
    expect(bodyText).toContain('某跨境高端医疗服务机构');
    expect(bodyText).toContain('某 985 高校（一）');
    expect(bodyText).toContain('某 985 高校（二）');

    // 企业主体与专线电话（且不包含额外创始人团队介绍）
    expect(bodyText).toContain('核蚁（北京）智能科技有限公司');
    expect(bodyText).toContain('158-1025-7089');
    expect(bodyText).not.toContain('姚瑞军');
    expect(bodyText).not.toContain('王力');

    // 一个基座两个端 + 任务边界与交办十问
    expect(bodyText).toContain('一个基座，两个端');
    expect(bodyText).toContain('差旅报销预审分流');
    expect(bodyText).toContain('交办十问');

    // 企业经营三本账实时测算（默认 117 / 720 / 144，修改人数后即时联动）
    expect(screen.getByTestId('ledger-cost').textContent).toBe('117');
    expect(screen.getByTestId('ledger-rev').textContent).toBe('720');
    expect(screen.getByTestId('ledger-gp').textContent).toBe('144');
    fireEvent.change(screen.getByLabelText(/管理与办公人员/), { target: { value: '200' } });
    expect(screen.getByTestId('ledger-cost').textContent).toBe('234');

    // 切换 Hero 交互视角
    fireEvent.click(screen.getByRole('tab', { name: '五大部门 · 标准化业务交付' }));
    expect(screen.getByText('逐条技术响应表、偏离表')).toBeTruthy();

    // 切换英文
    fireEvent.click(screen.getByRole('button', { name: /Switch language to EN/i }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'An enterprise AI Brain tailored to your business',
    );
    expect(document.documentElement.lang).toBe('en');
  });

  it('渠道合作页默认隐藏（直接访问回落首页），开启开关后完整呈现并支持申请提交', async () => {
    const hidden = render(<App initialRoute={{ locale: 'zh', page: 'partners' }} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      '为企业量身定制、不断成长的 AI 大脑',
    );
    expect(hidden.container.textContent).not.toContain('渠道合作');
    hidden.unmount();

    render(
      <App
        initialRoute={{ locale: 'zh', page: 'partners' }}
        showPartnersPage={true}
        leadEndpoint=""
      />,
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('定制化 AI 智慧中台');
    expect(screen.getByText('原厂 FDE 配合拿脱敏资料做现场演示')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/联系人姓名/), { target: { value: '陈经理' } });
    fireEvent.change(screen.getByLabelText(/工作邮箱/), { target: { value: 'chen@wzpartner.cn' } });
    fireEvent.change(screen.getByLabelText(/公司 \/ 渠道名称/), {
      target: { value: '温州某某科技' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '提交渠道合作申请' }));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('渠道合作申请已收到');
    });
  });

  it('下载页支持可配置开关隐藏 macOS 未签名引导卡，且不含版本号与更新记录', () => {
    const { rerender, container } = render(
      <App
        initialRoute={{ locale: 'zh', page: 'download' }}
        platformOverride="macos"
        showMacUnsignedGuide={true}
      />,
    );

    expect(screen.getByTestId('mac-unsigned-guide')).toBeTruthy();
    expect(screen.getByText('xattr -cr /Applications/EvoWork.app')).toBeTruthy();
    expect(container.textContent).not.toContain('近期版本更新记录');
    expect(container.textContent).not.toContain('GitHub');
    expect(container.textContent).not.toContain('0.6.5');

    rerender(
      <App
        initialRoute={{ locale: 'zh', page: 'download' }}
        platformOverride="macos"
        showMacUnsignedGuide={false}
      />,
    );
    expect(screen.queryByTestId('mac-unsigned-guide')).toBeNull();
  });

  it('文档中心支持搜索与切换文档章节', () => {
    render(<App initialRoute={{ locale: 'zh', page: 'docs' }} platformOverride="windows" />);

    expect(
      screen.getByRole('heading', { level: 2, name: '企业三步试点与客户端安装' }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '数据安全架构、脱敏审计与本地模型说明' }));
    expect(
      screen.getByRole('heading', { level: 2, name: '数据安全架构、脱敏审计与本地模型说明' }),
    ).toBeTruthy();

    const searchInput = screen.getByRole('searchbox');
    fireEvent.change(searchInput, { target: { value: '脱敏' } });
    expect(
      screen.getByRole('button', { name: '数据安全架构、脱敏审计与本地模型说明' }),
    ).toBeTruthy();
  });

  it('企业方案页呈现 FDE 定制、全量审计与仿真脱敏核心能力，并支持表单校验与端点提交', async () => {
    const first = render(
      <App initialRoute={{ locale: 'zh', page: 'enterprise' }} leadEndpoint="" />,
    );

    expect(first.container.textContent).not.toContain('下一企业版本');
    expect(
      screen.getByRole('heading', { level: 3, name: '全量操作日志与企业合规审计' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 3, name: '敏感信息检测与数据仿真脱敏还原' }),
    ).toBeTruthy();

    // 空表单拦截
    fireEvent.click(screen.getByRole('button', { name: '提交预约申请' }));
    expect(screen.getByRole('alert').textContent).toContain('请填写你的姓名');

    // 填写有效信息并在预览模式下提交
    fireEvent.change(screen.getByLabelText(/你的姓名/), { target: { value: '林明' } });
    fireEvent.change(screen.getByLabelText(/工作邮箱/), { target: { value: 'lin@example.com' } });
    fireEvent.change(screen.getByLabelText(/企业名称/), { target: { value: '星河制造' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '提交预约申请' }));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('预约信息已收到');
    });
    first.unmount();

    // 验证配置在线端点时真实 POST
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <App
        initialRoute={{ locale: 'en', page: 'enterprise' }}
        leadEndpoint="https://hooks.example.com/lead"
      />,
    );
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Alex' } });
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: 'alex@acme.io' } });
    fireEvent.change(screen.getByLabelText(/Company name/), { target: { value: 'Acme Corp' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Request Executive Demo' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        'https://hooks.example.com/lead',
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });
});
