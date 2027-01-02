import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { buildCsvContent, csvCell } from '../src/ops/csv.js';
import { Audit } from '../src/ops/audit.js';
import { Overview } from '../src/ops/panels.js';
import { ChangePasswordModal, OperatorsPanel } from '../src/ops/operators.js';
import { OpsModelDrawer, parseManualModelList, sanitizeModelId } from '../src/ops/model-drawer.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Ops CSV 导出与公式注入防护', () => {
  it('中和前导公式字符并保留 UTF-8 BOM 与 RFC4180 转义', () => {
    expect(csvCell('=CMD()')).toBe("'=CMD()");
    expect(csvCell('+1+1')).toBe("'+1+1");
    expect(csvCell('-100')).toBe("'-100");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('含,逗号与"引号"')).toBe('"含,逗号与""引号"""');
    const csv = buildCsvContent(['单号', '备注'], [['REF-1', '=1+1']]);
    expect(csv.startsWith('\uFEFF单号,备注\r\n')).toBe(true);
    expect(csv).toContain("REF-1,'=1+1");
  });
});

describe('Ops 审计筛选、经营总盘与运营账号面板', () => {
  it('Audit 支持关键词与日期筛选', () => {
    render(
      <Audit
        events={[
          {
            id: '1',
            created_at: '2027-01-01T10:00:00Z',
            action: 'companies/credits',
            actor: 'finance@example.org',
            before_values: {},
            after_values: { amount: 500 },
          },
          {
            id: '2',
            created_at: '2027-01-03T10:00:00Z',
            action: 'operators/create',
            actor: 'root@example.org',
            before_values: {},
            after_values: { role: 'sales_ops' },
          },
        ]}
      />,
    );
    expect(screen.getByText('操作日志 · 2')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('搜索操作日志'), { target: { value: 'operators' } });
    expect(screen.getByText('操作日志 · 1')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('搜索操作日志'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2027-01-02' } });
    expect(screen.getByText('操作日志 · 1')).toBeTruthy();
    expect(screen.getByText('导出 CSV')).toBeTruthy();
  });

  it('Overview 展示平台营收、企业消耗、个人空间与超额损耗总盘', () => {
    render(
      <Overview
        rows={[]}
        summary={{
          totalTopupFen: '125000',
          monthTopupFen: '50000',
          monthCompanyUsed: '8800',
          monthPersonalUsed: '320',
          personalUsers: 42,
          personalActiveMonth: 15,
          totalLossCredits: '12',
          totalAvailableCredits: '90000',
        }}
        go={vi.fn()}
      />,
    );
    expect(screen.getByText('累计实收充值')).toBeTruthy();
    expect(screen.getByText('¥1,250.00')).toBeTruthy();
    expect(screen.getByText('个人空间用户')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('平台累计损耗')).toBeTruthy();
  });

  it('OperatorsPanel 创建运营账号后一次性展示 Base32 密钥与 SVG 二维码', async () => {
    const call = vi.fn().mockResolvedValue({
      id: 'op-2',
      email: 'sales2@example.org',
      role: 'sales_ops',
      totpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      otpauthUri:
        'otpauth://totp/EvoWork%20Ops:sales2%40example.org?issuer=EvoWork%20Ops&secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    });
    const run = vi.fn(async (fn: () => Promise<void>) => {
      await fn();
    });
    const reload = vi.fn().mockResolvedValue(undefined);
    render(
      <OperatorsPanel
        me={{ id: 'op-1', email: 'root@example.org', role: 'super_ops', phoneMask: null }}
        operators={[
          {
            id: 'op-1',
            email: 'root@example.org',
            ops_role: 'super_ops',
            status: 'active',
            phone_mask: null,
            phone_verified_at: null,
            created_at: '2027-01-01T00:00:00Z',
          },
        ]}
        busy={false}
        call={call}
        run={run}
        reload={reload}
      />,
    );
    fireEvent.click(screen.getByText('＋ 新增运营账号'));
    fireEvent.change(screen.getByLabelText('运营邮箱'), {
      target: { value: 'sales2@example.org' },
    });
    fireEvent.click(screen.getByText('创建运营账号'));

    await waitFor(() => expect(screen.getByLabelText('TOTP 绑定二维码')).toBeTruthy());
    expect(screen.getByText('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')).toBeTruthy();
  });

  it('ChangePasswordModal 校验两次新密码一致', () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ChangePasswordModal open={true} busy={false} onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('当前密码'), { target: { value: 'OldPass123456' } });
    fireEvent.change(screen.getByLabelText('新密码（至少 12 位，含字母与数字）'), {
      target: { value: 'NewPass123456' },
    });
    fireEvent.change(screen.getByLabelText('确认新密码'), { target: { value: 'Different1234' } });
    fireEvent.change(screen.getByLabelText('身份验证器动态验证码'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByText('确认修改'));
    expect(screen.getByRole('alert').textContent).toContain('不一致');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('OpsModelDrawer 支持默认 URL、测试连接后多选模型并批量提交', async () => {
    expect(sanitizeModelId('deepseek/v3.2 chat')).toBe('deepseek-v3.2-chat');
    expect(parseManualModelList('a, b\na\nc')).toEqual(['a', 'b', 'c']);

    const call = vi.fn(async (path: string) => {
      if (path === '/models/probe') {
        return { ok: true, latencyMs: 42, models: ['deepseek-chat', 'deepseek-reasoner'] };
      }
      return { ok: true };
    });
    const onSaved = vi.fn().mockResolvedValue(undefined);
    render(
      <OpsModelDrawer
        open={true}
        existingModels={[]}
        busy={false}
        onClose={vi.fn()}
        call={call}
        onSaved={onSaved}
      />,
    );

    expect((screen.getByLabelText('上游 base_url') as HTMLInputElement).value).toBe(
      'https://api.deepseek.com/v1',
    );
    fireEvent.change(screen.getByLabelText(/API Key/), { target: { value: 'sk-test-123' } });
    fireEvent.click(screen.getByText('测试连接'));

    await waitFor(() => expect(screen.getByText(/连接成功/)).toBeTruthy());
    fireEvent.click(screen.getByText('全选'));
    fireEvent.click(screen.getByText('批量添加 2 个模型'));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('已批量添加 2 个托管模型'));
    const putCalls = call.mock.calls.filter((c) => c[0] === '/models');
    expect(putCalls).toHaveLength(2);
  });
});
