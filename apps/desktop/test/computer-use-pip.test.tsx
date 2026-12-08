import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ComputerUsePip } from '../src/renderer/components/computer-use-pip.js';

describe('电脑操控侧边画中画（PiP）小窗', () => {
  it('展示实时应用、后台并行标识、预览图、脱敏步骤并支持收起展开与一键停止', () => {
    const onStop = vi.fn();
    render(
      <ComputerUsePip
        status={{
          enabled: true,
          state: 'active',
          message: 'EvoWork 正在使用 企业 ERP',
          grants: [],
          activeApp: 'com.example.EnterpriseERP',
          activeAppName: '企业 ERP',
          backgroundMode: true,
          actionCount: 3,
          previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          recentSteps: [
            { tool: 'get_app_state', summary: '后台读取 企业 ERP 窗口', ok: true, at: 1 },
            { tool: 'set_value', summary: '向 企业 ERP 输入内容', ok: true, at: 2 },
          ],
        }}
        onStop={onStop}
      />,
    );

    expect(screen.getByLabelText('电脑操控画中画')).toBeTruthy();
    expect(screen.getByText('企业 ERP')).toBeTruthy();
    expect(screen.getByText('后台并行')).toBeTruthy();
    expect(screen.getByText('3 / 100')).toBeTruthy();
    expect(screen.getByAltText('企业 ERP 实时窗口预览')).toBeTruthy();
    expect(screen.getByText('后台读取 企业 ERP 窗口')).toBeTruthy();
    expect(screen.getByText('向 企业 ERP 输入内容')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '收起画中画' }));
    expect(screen.queryByAltText('企业 ERP 实时窗口预览')).toBeNull();
    expect(screen.getByRole('button', { name: '展开画中画' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '展开画中画' }));
    expect(screen.getByAltText('企业 ERP 实时窗口预览')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '停止电脑操控' }));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('AX-only 无截图模式展示清晰监控占位说明', () => {
    render(
      <ComputerUsePip
        status={{
          enabled: true,
          state: 'active',
          message: 'EvoWork 正在使用 TextEdit',
          grants: [],
          activeApp: 'com.apple.TextEdit',
          activeAppName: 'TextEdit',
          backgroundMode: false,
          actionCount: 1,
        }}
        onStop={vi.fn()}
      />,
    );

    expect(screen.getByText('前台控制')).toBeTruthy();
    expect(screen.getByText('辅助功能实时监控中')).toBeTruthy();
  });
});
