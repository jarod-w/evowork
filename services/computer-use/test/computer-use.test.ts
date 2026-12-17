import { describe, expect, it } from 'vitest';
import { ComputerUseSession, TOOLS, computeAxDiff, validateToolCall } from '../src/index.js';

const window = {
  app: 'com.apple.TextEdit',
  processId: 12,
  windowId: 'w1',
  x: 0,
  y: 0,
  width: 800,
  height: 600,
  scale: 2,
};
const base = { app: window.app, state_id: 's1' };
const valid: Record<string, Record<string, unknown>> = {
  list_apps: {},
  list_windows: { app: window.app },
  launch_app: { app: window.app },
  get_app_state: { app: window.app },
  click: { ...base, element_index: 0 },
  drag: { ...base, from_x: 0, from_y: 0, to_x: 20, to_y: 20 },
  paste: { ...base, text: 'hello', format: 'plain' },
  perform_secondary_action: { ...base, element_index: 0, action: 'ShowMenu' },
  press_key: { ...base, key: 'Tab' },
  scroll: { ...base, x: 0, y: 0, direction: 'down', pages: 1 },
  select_text: { ...base, element_index: 0, text: 'hello', mode: 'replace' },
  set_value: { ...base, element_index: 0, value: 'hello' },
  type_text: { ...base, text: 'hello' },
};
describe('固定工具协议', () => {
  it('13 个工具只有三个只读；除 launch_app 外所有写操作要求 state_id', () => {
    expect(TOOLS).toHaveLength(13);
    expect(TOOLS.filter((t) => t.annotations.readOnlyHint).map((t) => t.name)).toEqual([
      'list_apps',
      'list_windows',
      'get_app_state',
    ]);
    for (const tool of TOOLS) {
      expect(validateToolCall(tool.name, valid[tool.name])).toEqual(valid[tool.name]);
      if (!tool.annotations.readOnlyHint && tool.name !== 'launch_app') {
        const args = { ...valid[tool.name] };
        delete args.state_id;
        expect(() => validateToolCall(tool.name, args)).toThrow('POLICY_DENIED');
      }
      expect(() =>
        validateToolCall(tool.name, { ...valid[tool.name], session_token: 'secret' }),
      ).toThrow('POLICY_DENIED');
    }
    expect(
      validateToolCall('get_app_state', {
        app: window.app,
        window_id: '42',
        background: true,
        disable_diff: true,
      }),
    ).toEqual({
      app: window.app,
      window_id: '42',
      background: true,
      disable_diff: true,
    });
    expect(validateToolCall('launch_app', { app: window.app, background: true })).toEqual({
      app: window.app,
      background: true,
    });
  });
  it.each([
    ['click', {}],
    ['click', { element_index: 0, x: 0, y: 0 }],
    ['click', { x: 1 }],
    ['click', { x: NaN, y: 1 }],
    ['click', { element_index: -1 }],
    ['click', { element_index: 1.5 }],
    ['click', { element_index: 0, click_count: 4 }],
    ['scroll', { x: 0, y: 0, direction: 'down', pages: 6 }],
    ['press_key', { key: 'Meta+Tab' }],
    ['press_key', { key: 'Meta+Space' }],
    ['drag', { from_x: 0, from_y: 0, to_x: 1, to_y: 1, duration_ms: 2001 }],
    ['type_text', { text: 'x'.repeat(65537) }],
  ])('拒绝越界或歧义参数 %s', (name, args) => {
    expect(() => validateToolCall(name, { ...base, ...args })).toThrow('POLICY_DENIED');
  });
  it('不暴露 eval 且错误不回显正文', () => {
    expect(() => validateToolCall('eval', { text: 'private' })).toThrow(/^POLICY_DENIED$/);
  });
});
describe('给模型看的工具说明', () => {
  /*
   * 没有说明时模型只看得到工具名和 schema。2026-10-05 MiMo flash 把 list_apps 的显示名
   * `TextEdit` 当成 app 传进 get_app_state —— 「app 要填 bundle id」当时只写在 SKILL 里。
   */
  it('每个工具都有说明；带 app 参数的都说清 app 要填 list_apps 返回的 app 字段', () => {
    for (const tool of TOOLS) {
      expect(tool.description, tool.name).not.toBe('');
      if ('app' in tool.inputSchema.properties) {
        expect(tool.description, tool.name).toContain('list_apps 返回的 app 字段');
        expect(tool.description, tool.name).toContain('不是显示名');
      }
    }
  });
  it('窗口内写动作的说明都提醒带最新 state_id、动作后重读', () => {
    for (const tool of TOOLS.filter(
      (t) => !t.annotations.readOnlyHint && t.name !== 'launch_app',
    )) {
      expect(tool.description, tool.name).toContain('state_id');
      expect(tool.description, tool.name).toContain('重新 get_app_state');
    }
    const launch = TOOLS.find((t) => t.name === 'launch_app')!;
    expect(launch.description).toContain('get_app_state');
  });
});

describe('AX 增量 Diff', () => {
  const baseline = [
    '[1] depth=0 AXWindow 主窗口 value=',
    '[2] depth=1 AXToolbar 工具栏 value=',
    '[3] depth=1 AXTextField 单号 value=SO-001',
    '[4] depth=1 AXButton 查询 value=',
    '[5] depth=1 AXStaticText 状态 value=待查询',
  ].join('\n');

  it('无基线、切窗口或显式关闭 diff 时返回全量快照', () => {
    expect(computeAxDiff({ currentText: baseline })).toEqual({
      full: true,
      reason: 'NO_BASELINE',
      text: baseline,
    });
    expect(
      computeAxDiff({
        previousText: baseline,
        currentText: baseline,
        baseStateId: 's1',
        windowChanged: true,
      }),
    ).toEqual({ full: true, reason: 'WINDOW_CHANGED', text: baseline });
    expect(
      computeAxDiff({
        previousText: baseline,
        currentText: baseline,
        baseStateId: 's1',
        disableDiff: true,
      }),
    ).toEqual({ full: true, reason: 'DIFF_DISABLED', text: baseline });
  });

  it('画面无变化返回紧凑 UNCHANGED，局部变化仅返回增量差异行', () => {
    expect(
      computeAxDiff({ previousText: baseline, currentText: baseline, baseStateId: 's1' }),
    ).toEqual({
      full: false,
      unchanged: true,
      base_state_id: 's1',
      reason: 'UNCHANGED',
      text: '(画面元素未变化)',
    });
    const updated = baseline.replace('value=待查询', 'value=已完成');
    const diff = computeAxDiff({
      previousText: baseline,
      currentText: updated,
      baseStateId: 's1',
    });
    expect(diff.full).toBe(false);
    expect(diff.reason).toBe('DIFF');
    expect(diff.base_state_id).toBe('s1');
    expect(diff.text).toContain('- [5] depth=1 AXStaticText 状态 value=待查询');
    expect(diff.text).toContain('+ [5] depth=1 AXStaticText 状态 value=已完成');
    expect(diff.text).not.toContain('AXToolbar');
  });

  it('差异过大时自动回退全量快照', () => {
    const totallyDifferent = '[1] depth=0 AXWindow 全新页面 value=完全不同';
    const diff = computeAxDiff({
      previousText: baseline,
      currentText: totallyDifferent,
      baseStateId: 's1',
    });
    expect(diff).toEqual({
      full: true,
      reason: 'DIFF_TOO_LARGE',
      text: totallyDifferent,
    });
  });
});

describe('一次观测只允许一次动作', () => {
  it('先读后写，成功或失败的动作均不可重用', () => {
    const session = new ComputerUseSession('t', 'turn');
    expect(() => session.consume('missing', window)).toThrow('STALE_STATE');
    const id = session.observe(window, [1]);
    session.consume(id, window, { element_index: 1 });
    expect(() => session.consume(id, window)).toThrow('STALE_STATE');
    const next = session.observe(window, [1]);
    expect(() => session.consume(next, window, { element_index: 2 })).toThrow('ELEMENT_NOT_FOUND');
    expect(() => session.consume(next, window)).toThrow('STALE_STATE');
  });
  it('30 秒、窗口、进程、应用、缩放变化都使状态失效', () => {
    let now = 0;
    const session = new ComputerUseSession('t', 'turn', () => now);
    const id = session.observe(window, []);
    now = 30000;
    expect(() => session.consume(id, window)).toThrow('STALE_STATE');
    for (const change of [
      { app: 'other' },
      { processId: 13 },
      { windowId: 'w2' },
      { x: 1 },
      { width: 900 },
      { scale: 1 },
    ]) {
      const state = session.observe(window, []);
      expect(() => session.consume(state, { ...window, ...change })).toThrow('STALE_STATE');
    }
  });
  it('坐标必须明确允许回退且在窗口内', () => {
    const session = new ComputerUseSession('t', 'turn');
    expect(() => session.consume(session.observe(window, []), window, { x: 1, y: 1 })).toThrow(
      'POLICY_DENIED',
    );
    for (const target of [{ x: 800, y: 1 }, { x: -1, y: 0 }, { x: NaN, y: 1 }, { x: 1 }]) {
      expect(() => session.consume(session.observe(window, [], true), window, target)).toThrow(
        'POLICY_DENIED',
      );
    }
    session.consume(session.observe(window, [], true), window, { x: 799, y: 599 });
  });
  it('第 80 次提醒，第 101 次拒绝；停止后不能再次观察', () => {
    const session = new ComputerUseSession('t', 'turn');
    for (let i = 1; i <= 100; i++) {
      expect(session.consume(session.observe(window, []), window).warnBudget).toBe(i >= 80);
    }
    expect(() => session.consume(session.observe(window, []), window)).toThrow('POLICY_DENIED');
    expect(() => session.observe(window, [])).toThrow('USER_STOPPED');
  });
  it.each([
    [10, undefined],
    [5, 'ELEMENT_NOT_FOUND'],
  ] as const)('连续无变化/相同失败停止 %s', (count, failure) => {
    const session = new ComputerUseSession('t', 'turn');
    for (let i = 0; i < count; i++) session.complete(false, failure);
    expect(() => session.observe(window, [])).toThrow('USER_STOPPED');
  });
  it('不同回合不能复用状态；停止撤销已有状态', () => {
    const a = new ComputerUseSession('t', 'a');
    const b = new ComputerUseSession('t', 'b');
    const id = a.observe(window, []);
    expect(() => b.consume(id, window)).toThrow('STALE_STATE');
    a.stop();
    expect(() => a.consume(id, window)).toThrow('USER_STOPPED');
  });
});

describe('截图坐标拖拽与输入预算', () => {
  it('拖拽两个端点都需要截图、窗口内坐标和有限距离', () => {
    const session = new ComputerUseSession('t', 'turn');
    const path = { from_x: 0, from_y: 0, to_x: 799, to_y: 599 };
    expect(() => session.consume(session.observe(window, []), window, path)).toThrow(
      'POLICY_DENIED',
    );
    for (const invalid of [
      { ...path, to_x: 800 },
      { ...path, from_y: -1 },
      { ...path, to_y: NaN },
      { from_x: 0, from_y: 0, to_x: 5 },
    ]) {
      expect(() => session.consume(session.observe(window, [], true), window, invalid)).toThrow(
        'POLICY_DENIED',
      );
    }
    session.consume(session.observe(window, [], true), window, path);
  });
  it('逐字输入超过原生 4096 UTF-16 上限时在工具边界拒绝，长文本仍可纯文本粘贴', () => {
    expect(() => validateToolCall('type_text', { ...base, text: 'x'.repeat(4097) })).toThrow(
      'POLICY_DENIED',
    );
    expect(
      validateToolCall('paste', { ...base, text: 'x'.repeat(4097), format: 'plain' }),
    ).toBeTruthy();
  });
});
