import { describe, expect, it } from 'vitest';
import { describeSwitchGuard } from '../src/renderer/shell-router.js';

describe('双 Profile 切换前守卫（空闲免弹窗 / 忙碌精准提示）', () => {
  it('完全空闲且无未发送草稿时返回 null（免弹窗直接切换）', () => {
    expect(describeSwitchGuard(undefined, false)).toBeNull();
    expect(
      describeSwitchGuard(
        { runningTasks: 0, computerUseActive: false, mobileConnected: false },
        false,
      ),
    ).toBeNull();
  });

  it('存在运行中任务、电脑操控、手机连接或未发送草稿时列出具体占用项', () => {
    expect(
      describeSwitchGuard(
        { runningTasks: 2, computerUseActive: false, mobileConnected: false },
        false,
      ),
    ).toContain('2 个执行中任务');
    const all = describeSwitchGuard(
      { runningTasks: 1, computerUseActive: true, mobileConnected: true },
      true,
    );
    expect(all).toContain('1 个执行中任务');
    expect(all).toContain('电脑操控');
    expect(all).toContain('手机连接');
    expect(all).toContain('输入框未发送草稿');
  });
});
