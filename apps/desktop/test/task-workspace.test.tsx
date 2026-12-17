/**
 * 任务工作台（04）的行为约束。
 *
 * 盯的是文档里带"必须/默认"的四条：有结果时默认显示且可手动收起、
 * 状态文案与 01 §6.1 一致（含"已中断"这一态）、审批卡内联而非模态、
 * 空态给出下一步动作。
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ApprovalViewModel } from '../src/renderer/components/approval-card.js';
import type { RenderItem } from '../src/renderer/components/item-renderers.js';
import {
  formatCompactDuration,
  groupTimelineTurns,
  STATUS_VIEW,
  TaskWorkspace,
  type TaskStatus,
} from '../src/renderer/views/task-workspace.js';

const ITEM_CTX = { reasoningAvailable: true };

describe('来源的分组与分页接线', () => {
  it('来源条目未挂载时仍能引用；展开旧消息后也不能用后来的来源给它背书', () => {
    const source = {
      id: 'web_0123456789abcdef',
      url: 'https://example.test/report',
      title: '官方报告',
      kind: 'page',
      retrievedAt: '2026-10-06T04:00:00.000Z',
      excerpt: '已读正文',
      truncated: false,
    };
    const { container } = renderWorkspace({
      status: 'completed',
      items: [
        { id: 'early', type: 'agentMessage', text: `早期回答[[cite:${source.id}]]` },
        {
          id: 'research',
          type: 'mcpToolCall',
          server: 'browser',
          tool: 'browser_read_page',
          status: 'completed',
          completed: true,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ evoworkWeb: 1, ok: true, kind: 'page', sources: [source] }),
              },
            ],
          },
        },
        ...Array.from({ length: 130 }, (_, index) => ({
          id: `filler-${index}`,
          type: 'userMessage',
          text: `历史消息${index}`,
        })),
        { id: 'late', type: 'agentMessage', text: `后期回答[[cite:${source.id}]]` },
      ],
    });
    expect(container.querySelector('[data-task-item-id="research"]')).toBeNull();
    expect(screen.getAllByRole('link', { name: '[example.test]' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /更早/ }));
    expect(screen.getByText('[来源不可用]')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: '[example.test]' })).toHaveLength(1);
  });
});

function renderWorkspace(over: Partial<Parameters<typeof TaskWorkspace>[0]> = {}) {
  const props = {
    title: '季度汇报 PPT',
    status: 'running' as TaskStatus,
    items: [] as readonly RenderItem[],
    pendingApprovals: [] as readonly ApprovalViewModel[],
    onDecide: vi.fn(),
    itemContext: ITEM_CTX,
    ...over,
  };
  return { ...render(<TaskWorkspace {...props} />), props };
}

describe('状态视觉规范（01 §6.1）', () => {
  it('无预算的长任务也显示目标，实际计划步骤和当前动作可见', () => {
    renderWorkspace({
      goal: {
        threadId: 't1',
        objective: '完成季度报告',
        status: 'active',
        tokenBudget: null,
        tokensUsed: 12,
        timeUsedSeconds: 3,
        createdAt: 1,
        updatedAt: 2,
      },
      items: [
        {
          id: 'plan',
          type: 'plan',
          steps: [
            { step: '收集资料', status: 'completed' },
            { step: '生成报告', status: 'inProgress' },
          ],
        },
      ],
    });
    const progress = screen.getByRole('region', { name: '持续目标' });
    expect(progress.textContent).toContain('完成季度报告');
    expect(progress.textContent).toContain('已完成 1/2 步 · 当前：生成报告');
    expect(progress.textContent).toContain('持续推进中');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('中断提供继续入口；恢复期间禁用，避免再次追加', () => {
    const onContinue = vi.fn();
    const { rerender, props } = renderWorkspace({
      status: 'interrupted',
      onContinue,
      continueDisabled: true,
    });
    const button = screen.getByRole('button', { name: '继续任务' });
    fireEvent.click(button);
    expect(onContinue).not.toHaveBeenCalled();
    rerender(<TaskWorkspace {...props} continueDisabled={false} />);
    fireEvent.click(button);
    expect(onContinue).toHaveBeenCalledOnce();
  });
  it('六态 + 已中断 + idle 都有文案，且「待你确认」用第二人称', () => {
    expect(STATUS_VIEW.pending.label).toBe('待你确认');
    expect(STATUS_VIEW.running.label).toBe('进行中');
    expect(STATUS_VIEW.planning.label).toBe('规划中');
    expect(STATUS_VIEW.completed.label).toBe('已完成');
    expect(STATUS_VIEW.failed.label).toBe('失败');
    expect(STATUS_VIEW.archived.label).toBe('已归档');
    // 04 §2.2：清单没有这一态，但用户会遇到；映射到"已完成"会误导，"失败"会让人以为出错
    expect(STATUS_VIEW.interrupted.label).toBe('已中断，可继续');
  });

  it('进行中与待处理带呼吸，其余不带（01 §6.1）', () => {
    expect(STATUS_VIEW.running.breathing).toBe(true);
    expect(STATUS_VIEW.pending.breathing).toBe(true);
    expect(STATUS_VIEW.completed.breathing).toBe(false);
    expect(STATUS_VIEW.failed.breathing).toBe(false);
  });

  it('渲染时状态点 + 文字 Badge 同时出现（状态不靠颜色单传，01 §8.1）', () => {
    const { container } = renderWorkspace({ status: 'pending' });
    expect(screen.getByText('待你确认')).toBeTruthy();
    const dot = container.querySelector('.ew-status-dot');
    expect(dot).not.toBeNull();
    // 点被定义为**冗余装饰**（6px 撑不到 3:1），所以对屏幕阅读器隐藏
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('结果区（04 §1）', () => {
  it('没有可展示结果时默认不显示', () => {
    const { container } = renderWorkspace();
    expect(container.querySelector('.ew-result-pane')).toBeNull();
    expect(container.querySelector('.ew-task-workspace')?.getAttribute('data-result-open')).toBe(
      'false',
    );
  });

  it('有结果时默认显示，并提供明确的收起入口', () => {
    const { container } = renderWorkspace({ hasResults: true });
    expect(container.querySelector('.ew-result-pane')).not.toBeNull();
    expect(screen.getByRole('button', { name: '关闭结果' })).toBeTruthy();
  });

  it('用户关闭和重新打开结果区，关闭后不被内容变化抢开', () => {
    const { container, rerender, props } = renderWorkspace({ hasResults: true });
    fireEvent.click(screen.getByRole('button', { name: '关闭结果' }));
    expect(container.querySelector('.ew-result-pane')).toBeNull();

    // 又来了一个产物：不该把面板重新弹开（那会打断用户）
    rerender(<TaskWorkspace {...props} hasResults={true} />);
    expect(container.querySelector('.ew-result-pane')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '打开结果' }));
    expect(container.querySelector('.ew-result-pane')).not.toBeNull();
  });

  it('结果区四视图用**浅色**分段控件（01 §5.10：决定已装内容怎么看）', () => {
    const { container } = renderWorkspace({ hasResults: true });
    const segmented = container.querySelector('.ew-segmented');
    expect(segmented?.getAttribute('data-variant')).toBe('light');
    for (const label of ['产物', '文件', '变更', '浏览器']) {
      expect(screen.getByRole('tab', { name: label })).toBeTruthy();
    }
    expect(screen.queryByRole('tab', { name: '验收' })).toBeNull();
  });

  it('按 resultTabs 动态收敛顶栏视图，隐藏无内容的标签', () => {
    renderWorkspace({ hasResults: true, resultTabs: ['artifacts', 'changes'] });
    expect(screen.getByRole('tab', { name: '产物' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '变更' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '文件' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '浏览器' })).toBeNull();
  });

  it('⌘I 切换结果区（02 §6）', () => {
    const { container } = renderWorkspace({ hasResults: true });
    fireEvent.keyDown(window, { key: 'i', metaKey: true });
    expect(container.querySelector('.ew-result-pane')).toBeNull();
    fireEvent.keyDown(window, { key: 'i', metaKey: true });
    expect(container.querySelector('.ew-result-pane')).not.toBeNull();
  });

  it('无产物时的空态解释什么算产物（04 §8）', () => {
    renderWorkspace({ hasResults: true });
    expect(screen.getByText('还没有产物')).toBeTruthy();
    expect(screen.getByText(/文档、表格、幻灯片等交付物/)).toBeTruthy();
  });

  it('没有可展示结果时不显示空面板入口，快捷键也不会打开', () => {
    const { container } = renderWorkspace();
    expect(screen.queryByRole('button', { name: '打开结果' })).toBeNull();
    fireEvent.keyDown(window, { key: 'i', metaKey: true });
    expect(container.querySelector('.ew-result-pane')).toBeNull();
  });

  it('目标、分叉和旁聊收进更多菜单，归档删除仍在侧栏任务菜单', () => {
    const onGoalSave = vi.fn();
    const onFork = vi.fn();
    renderWorkspace({ hasResults: true, title: '季度汇报 PPT', onGoalSave, onFork });
    expect(screen.getByRole('heading', { name: '季度汇报 PPT' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '关闭结果' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重命名' })).toBeNull();
    expect(screen.queryByRole('button', { name: '分叉' })).toBeNull();
    expect(screen.queryByRole('button', { name: '归档' })).toBeNull();
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull();
    expect(screen.queryByText('设置目标')).toBeNull();
    expect(screen.queryByText('旁聊')).toBeNull();

    const more = screen.getByRole('button', { name: '任务更多操作' });
    fireEvent.click(more);
    const goal = screen.getByRole('menuitem', { name: '设置目标' });
    expect(document.activeElement).toBe(goal);
    fireEvent.keyDown(goal, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: '分叉' }));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(screen.getByRole('button', { name: '关闭结果' })).toBeTruthy();

    fireEvent.click(more);
    fireEvent.click(screen.getByRole('menuitem', { name: '设置目标' }));
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: '任务目标' }), {
      target: { value: '完成季度报告' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(onGoalSave).toHaveBeenCalledWith({ objective: '完成季度报告', tokenBudget: null });

    fireEvent.click(more);
    fireEvent.click(screen.getByRole('menuitem', { name: '分叉' }));
    expect(onFork).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(more);
    fireEvent.click(screen.getByRole('menuitem', { name: '旁聊' }));
    expect(onFork).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(more);
    fireEvent.mouseDown(screen.getByRole('heading', { name: '季度汇报 PPT' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('回合过程折叠与展开（04 §5.1「结果优先、过程可查」）', () => {
  it('运行中实时展开思考、说明与工具调用；完成后自动折叠并只露出最终结果，点击原地展开完整轨迹', () => {
    const baseItems: RenderItem[] = [
      {
        id: 'u',
        type: 'userMessage',
        _turnId: 't',
        content: [{ type: 'text', text: '创建入库单' }],
      },
      {
        id: 'r',
        type: 'reasoning',
        _turnId: 't',
        text: '先确认入库单字段规范',
        completed: true,
        durationSeconds: 6,
      },
      {
        id: 'n1',
        type: 'agentMessage',
        _turnId: 't',
        phase: 'commentary',
        completed: true,
        text: '先看字段文档',
      },
      {
        id: 'c1',
        type: 'commandExecution',
        _turnId: 't',
        command: 'cat schema.md',
        completed: false,
      },
    ];
    const { rerender, props, container } = renderWorkspace({
      turns: [{ id: 't', status: 'inProgress', startedAtMs: Date.now() - 8_000 }],
      items: baseItems,
    });

    // 进行中默认展开，过程说明与工具调用立即可见
    const runningBtn = screen.getByRole('button', { name: /执行过程：正在执行/ });
    expect(runningBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('先看字段文档')).toBeTruthy();
    expect(container.querySelector('[data-task-item-id="c1"]')).not.toBeNull();

    // 回合完成并输出最终结果 → 未手动操作过时自动折叠为单行「已完成 2m53s」
    rerender(
      <TaskWorkspace
        {...props}
        status="completed"
        turns={[{ id: 't', status: 'completed', durationMs: 173_000 }]}
        items={[
          baseItems[0]!,
          baseItems[1]!,
          baseItems[2]!,
          {
            id: 'c1',
            type: 'commandExecution',
            _turnId: 't',
            command: 'cat schema.md',
            completed: true,
            exitCode: 0,
            output: 'schema ok',
          },
          {
            id: 'a',
            type: 'agentMessage',
            _turnId: 't',
            phase: 'final_answer',
            completed: true,
            text: '入库单已在本地创建完成',
          },
        ]}
      />,
    );

    const completedBtn = screen.getByRole('button', { name: /执行过程：已完成 · 2m53s/ });
    expect(completedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(completedBtn.textContent).toContain('含思考');
    expect(completedBtn.textContent).toContain('1 步操作');
    // 折叠态只输出最终结果，中间说明、思考与工具调用收纳在状态条内
    expect(screen.getByText('入库单已在本地创建完成')).toBeTruthy();
    expect(screen.queryByText('先看字段文档')).toBeNull();
    expect(container.querySelector('[data-task-item-id="c1"]')).toBeNull();

    // 点击「已完成 2m53s」原地展开完整过程；命令输出仍保持二次折叠
    fireEvent.click(completedBtn);
    expect(completedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('先看字段文档')).toBeTruthy();
    expect(container.querySelector('[data-task-item-id="r"]')).not.toBeNull();
    expect(container.querySelector('[data-task-item-id="c1"]')).not.toBeNull();
    expect(screen.queryByText('schema ok')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /已运行 cat schema\.md/ }));
    expect(screen.getByText('schema ok')).toBeTruthy();
  });

  it('无 phase 标记的国内模型也能按结构拆分中间说明与最终回复，且未知事件保留在外部', () => {
    const blocks = groupTimelineTurns(
      [
        { id: 'r1', type: 'reasoning', _turnId: 'one', text: '思考' },
        { id: 'n1', type: 'agentMessage', _turnId: 'one', text: '我先读文档' },
        { id: 'c1', type: 'commandExecution', _turnId: 'one', completed: true },
        { id: 'n2', type: 'agentMessage', _turnId: 'one', text: '文档已读完，开始生成' },
        { id: 'c2', type: 'webSearch', _turnId: 'one', completed: true },
        { id: 'final', type: 'agentMessage', _turnId: 'one', text: '最终交付结果' },
        { id: 'unknown', type: 'futureEvent', _turnId: 'one' },
      ],
      [{ id: 'one', status: 'completed', durationMs: 42_000 }],
      { reasoningAvailable: true },
    );
    expect(blocks).toHaveLength(1);
    const turn = blocks[0];
    expect(turn?.kind).toBe('turn');
    if (turn?.kind === 'turn') {
      expect(turn.processItems.map((item) => item.id)).toEqual(['r1', 'n1', 'c1', 'n2', 'c2']);
      expect(turn.resultItems.map((item) => item.id)).toEqual(['final', 'unknown']);
    }
  });

  it('纯问答完成回合（无思考、无工具）不渲染空壳「已完成」状态条；无推理能力模型不留空壳', () => {
    const { container } = renderWorkspace({
      status: 'completed',
      itemContext: { reasoningAvailable: false },
      turns: [{ id: 't', status: 'completed', durationMs: 2_000 }],
      items: [
        { id: 'u', type: 'userMessage', _turnId: 't', content: [{ type: 'text', text: '你好' }] },
        { id: 'r', type: 'reasoning', _turnId: 't', text: '内部思考', completed: true },
        {
          id: 'a',
          type: 'agentMessage',
          _turnId: 't',
          text: '你好，有什么可以帮你？',
          completed: true,
        },
      ],
    });
    expect(screen.getByText('你好，有什么可以帮你？')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /执行过程/ })).toBeNull();
    expect(container.querySelector('[data-kind="reasoning"]')).toBeNull();
  });

  it('用户在运行中手动收起时显示当前动作预览，且完成后尊重用户的手动展开/收起选择', () => {
    const command: RenderItem = {
      id: 'c',
      _turnId: 't',
      type: 'commandExecution',
      command: 'python render.py',
      output: 'rendered 12 slides',
      completed: false,
    };
    const { rerender, props, container } = renderWorkspace({
      turns: [{ id: 't', status: 'inProgress', startedAtMs: Date.now() - 3_000 }],
      items: [command],
    });

    // 运行中手动收起 → 显示当前动作预览
    const pill = screen.getByRole('button', { name: /执行过程：正在执行/ });
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(pill);
    expect(pill.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByLabelText('当前动作').textContent).toContain('python render.py');

    // 再次手动点开，然后回合完成 → 保持用户选择的展开态
    fireEvent.click(pill);
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    rerender(
      <TaskWorkspace
        {...props}
        status="completed"
        turns={[{ id: 't', status: 'completed', durationMs: 12_000 }]}
        items={[
          { ...command, completed: true, exitCode: 0 },
          { id: 'a', _turnId: 't', type: 'agentMessage', text: '已渲染完成', completed: true },
        ]}
      />,
    );
    expect(
      screen.getByRole('button', { name: /执行过程：已完成/ }).getAttribute('aria-expanded'),
    ).toBe('true');
    expect(container.querySelector('[data-kind="commandExecution"]')).not.toBeNull();
    expect(screen.queryByText('rendered 12 slides')).toBeNull();
  });

  it('长过程回合保留展开选择并分批挂载；任务内搜索命中折叠项时自动展开对应回合', () => {
    const commands = Array.from({ length: 130 }, (_, index): RenderItem => ({
      id: `c${index}`,
      type: 'commandExecution',
      _turnId: 't',
      completed: true,
      command: `cmd${index}`,
    }));
    const { rerender, props, container } = renderWorkspace({
      status: 'completed',
      turns: [{ id: 't', status: 'completed', durationMs: 90_000 }],
      items: [
        ...commands,
        { id: 'final', _turnId: 't', type: 'agentMessage', text: '全部完成', completed: true },
      ],
    });

    const pill = screen.getByRole('button', { name: /执行过程：已完成/ });
    expect(pill.getAttribute('aria-expanded')).toBe('false');

    // 搜索命中早期折叠项 c2 → 自动展开并加载足够分页
    rerender(<TaskWorkspace {...props} focusItemId="c2" />);
    expect(pill.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[data-task-item-id="c2"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-kind="commandExecution"]')).toHaveLength(128);
    fireEvent.click(screen.getByText(/加载更早操作/));
    expect(container.querySelectorAll('[data-kind="commandExecution"]')).toHaveLength(130);
  });

  it('失败操作在摘要中可见，不把成功回合标成失败；失败与中断回合默认展开过程', () => {
    const { rerender, props } = renderWorkspace({
      status: 'completed',
      turns: [{ id: 't', status: 'completed', durationMs: 15_000 }],
      items: [
        {
          id: 'c',
          _turnId: 't',
          type: 'commandExecution',
          command: 'try first',
          completed: true,
          exitCode: 1,
        },
        { id: 'a', _turnId: 't', type: 'agentMessage', text: '报告已生成', completed: true },
      ],
    });
    const pill = screen.getByRole('button', { name: /执行过程：已完成/ });
    expect(pill.textContent).toContain('1 项操作失败');
    expect(pill.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('报告已生成')).toBeTruthy();

    rerender(
      <TaskWorkspace
        {...props}
        status="failed"
        turns={[{ id: 't', status: 'failed', durationMs: 48_000 }]}
      />,
    );
    const failedPill = screen.getByRole('button', { name: /执行过程：失败 · 48s/ });
    expect(failedPill.getAttribute('aria-expanded')).toBe('true');
  });

  it('推理单独折叠，运行时显示真实片段；无能力时不留空壳', () => {
    const { rerender, props, container } = renderWorkspace({
      turns: [{ id: 't', status: 'inProgress', startedAtMs: Date.now() - 1_000 }],
      items: [{ id: 'r', _turnId: 't', type: 'reasoning', text: '正在核对资料' }],
    });
    expect(screen.getByText('正在核对资料')).toBeTruthy();
    expect(container.querySelector('.ew-reasoning-body')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /思考中/ }));
    expect(container.querySelector('.ew-reasoning-body')?.textContent).toContain('正在核对资料');
    rerender(
      <TaskWorkspace
        {...props}
        itemContext={{ reasoningAvailable: false, hidePolicyPrompts: true }}
      />,
    );
    expect(container.querySelector('[data-kind="reasoning"]')).toBeNull();
  });
});

describe('回合处理时间', () => {
  it('实时计时在终态固定，恢复后使用回合时间而不是工具耗时之和', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    try {
      const { rerender, props } = renderWorkspace({
        turns: [{ id: 't', status: 'inProgress', startedAtMs: 90_000 }],
        items: [
          { id: 'c', type: 'commandExecution', _turnId: 't', command: 'ls', completed: false },
        ],
      });
      expect(screen.getByLabelText('回合处理时间').textContent).toBe('10s');
      act(() => vi.advanceTimersByTime(2_000));
      expect(screen.getByLabelText('回合处理时间').textContent).toBe('12s');
      rerender(
        <TaskWorkspace
          {...props}
          turns={[{ id: 't', status: 'completed', durationMs: 72_000 }]}
          items={[
            { id: 'c', type: 'commandExecution', _turnId: 't', command: 'ls', completed: true },
            { id: 'a', type: 'agentMessage', _turnId: 't', text: '完成', completed: true },
          ]}
        />,
      );
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByLabelText('回合处理时间').textContent).toBe('1m12s');
      expect(formatCompactDuration(3_773_000)).toBe('1h2m53s');
    } finally {
      vi.useRealTimers();
    }
  });

  it('等待首条输出或仅有用户消息的失败回合，也显示计时与真实状态', () => {
    const { container, rerender, props } = renderWorkspace({
      turns: [{ id: 't', status: 'inProgress', startedAtMs: Date.now() - 2_000 }],
      items: [
        {
          id: 'u',
          type: 'userMessage',
          _turnId: 't',
          content: [{ type: 'text', text: '开始工作' }],
        },
      ],
    });
    expect(screen.getByLabelText('回合处理时间').textContent).toContain('正在执行');
    const user = container.querySelector('[data-task-item-id="u"]');
    expect(user?.nextElementSibling?.textContent).toContain('正在执行');
    rerender(
      <TaskWorkspace {...props} turns={[{ id: 't', status: 'failed', durationMs: 2_000 }]} />,
    );
    expect(screen.getByLabelText('回合处理时间').textContent).toBe('失败 2s');
  });

  it('历史回合各有独立时间，缺失时间不编造；停止与断线区分', () => {
    renderWorkspace({
      turns: [
        { id: 'one', status: 'completed', durationMs: 12_000 },
        { id: 'two', status: 'interrupted' },
        { id: 'three', status: 'disconnected', startedAtMs: 10_000, completedAtMs: 20_000 },
      ],
      items: [
        { id: 'c1', type: 'commandExecution', _turnId: 'one', command: 'ls', completed: true },
        { id: 'a', type: 'agentMessage', _turnId: 'one', text: '第一轮', completed: true },
        { id: 'c2', type: 'commandExecution', _turnId: 'two', command: 'ls', interrupted: true },
        { id: 'c3', type: 'commandExecution', _turnId: 'three', command: 'ls', completed: false },
      ],
    });
    expect(screen.getByRole('button', { name: /执行过程：已完成 · 12s/ })).toBeTruthy();
    const stoppedBtn = screen.getByRole('button', { name: /执行过程：已停止/ });
    expect(stoppedBtn.textContent).not.toContain('0s');
    expect(screen.getByRole('button', { name: /执行过程：连接中断 · 10s/ })).toBeTruthy();
  });
});

describe('审批：**内联在时间线上，不是模态**（04 §5.3）', () => {
  const approval: ApprovalViewModel = {
    id: 'apv_1',
    kind: 'command',
    threadId: 't1',
    reason: '会联网安装软件包',
    command: 'pip install openpyxl',
    allowAcceptForSession: true,
  };

  it('审批卡出现在对话区内容列里，且顶部有吸顶条', () => {
    const { container } = renderWorkspace({ pendingApprovals: [approval] });
    const card = container.querySelector('.ew-content-column .ew-approval-card');
    expect(card, '审批卡应在内容列里（内联），不是挂在 body 上的模态').not.toBeNull();
    expect(screen.getByText('有 1 项待你确认')).toBeTruthy();
  });

  it('别的任务上的批准不画进当前对话', () => {
    renderWorkspace({
      taskId: 'here',
      pendingApprovals: [
        { ...approval, threadId: 'here' },
        { ...approval, id: 'apv_other', threadId: 'there', reason: '会删掉别的任务里的文件' },
      ],
    });
    expect(screen.getByText('有 1 项待你确认')).toBeTruthy();
    expect(screen.queryByText('会删掉别的任务里的文件')).toBeNull();
    expect(screen.getByText('会联网安装软件包')).toBeTruthy();
  });

  it('决定沿着 onDecide 往上传（带 approval id）', () => {
    const onDecide = vi.fn();
    renderWorkspace({ pendingApprovals: [approval], onDecide });
    fireEvent.click(screen.getByRole('button', { name: '允许这一次' }));
    expect(onDecide).toHaveBeenCalledWith('apv_1', 'accept');
  });

  it('有待审批时不显示"输入第一个需求"的空态（那会盖住真正要做的事）', () => {
    renderWorkspace({ pendingApprovals: [approval] });
    expect(screen.queryByText('输入你的第一个需求')).toBeNull();
  });
});

describe('顶部提示条（04 §8）', () => {
  it('断连提示用 warning 并带动作', () => {
    const onAction = vi.fn();
    renderWorkspace({
      notices: [
        {
          tone: 'warning',
          text: '与执行内核的连接中断，正在重连…',
          actionLabel: '查看日志',
          onAction,
        },
      ],
    });
    expect(screen.getByText('与执行内核的连接中断，正在重连…')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '查看日志' }));
    expect(onAction).toHaveBeenCalled();
  });

  it('danger 级提示用 role=alert（会打断屏幕阅读器，符合它的紧急程度）', () => {
    const { container } = renderWorkspace({
      notices: [{ tone: 'danger', text: '工作空间路径已失效' }],
    });
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe('长任务控制面', () => {
  const goal = {
    threadId: 't1',
    objective: '完成季度报告',
    status: 'active' as const,
    tokenBudget: 10_000,
    tokensUsed: 8_200,
    timeUsedSeconds: 120,
    createdAt: 1,
    updatedAt: 2,
  };

  it('没有预算也常驻展示目标、中文状态及用量', () => {
    renderWorkspace({
      goal: { ...goal, tokenBudget: null, status: 'blocked' },
      onGoalSave: vi.fn(),
      onGoalStatus: vi.fn(),
      goalPanelRequest: 1,
    });
    expect(screen.getByLabelText('持续目标').textContent).toContain('等待解除阻塞');
    expect(screen.getByLabelText('持续目标').textContent).toContain('完成季度报告');
    expect(screen.queryByLabelText('Token 预算使用比例')).toBeNull();
    expect(screen.getByRole('button', { name: '继续' })).toHaveProperty('disabled', false);
  });

  it('目标预算持续显示进度，超过 80% 使用 warning', () => {
    const { container } = renderWorkspace({ goal, onGoalSave: vi.fn() });
    expect(screen.getByLabelText('Token 预算使用比例').getAttribute('value')).toBe('82');
    expect(container.querySelector('.ew-goal-progress')?.getAttribute('data-tone')).toBe('warning');
  });

  it('预算耗尽先让用户明确新总预算，保存后才恢复；不足以覆盖已用量时不能恢复', () => {
    const onGoalSave = vi.fn();
    const onGoalStatus = vi.fn();
    renderWorkspace({
      goal: { ...goal, status: 'budgetLimited', tokensUsed: 10_000 },
      onGoalSave,
      onGoalStatus,
    });
    fireEvent.click(screen.getByRole('button', { name: '追加预算' }));
    expect(onGoalSave).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Token 预算'), { target: { value: '100000' } });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onGoalSave).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('长任务目标')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '追加预算' }));
    const budget = screen.getByLabelText('Token 预算');
    expect(screen.getByRole('button', { name: '保存预算并继续' })).toHaveProperty('disabled', true);
    fireEvent.change(budget, { target: { value: '10000' } });
    expect(screen.getByRole('button', { name: '保存预算并继续' })).toHaveProperty('disabled', true);
    fireEvent.change(budget, { target: { value: '100000' } });
    fireEvent.click(screen.getByRole('button', { name: '保存预算并继续' }));
    expect(onGoalSave).toHaveBeenCalledWith({
      objective: '完成季度报告',
      tokenBudget: 100_000,
      status: 'active',
    });
    fireEvent.click(screen.getByRole('button', { name: '结束任务' }));
    expect(onGoalStatus).toHaveBeenCalledWith('complete');
  });

  it('子任务从侧滑详情进入对应任务', () => {
    const onOpenSubtask = vi.fn();
    renderWorkspace({
      subtasks: [{ id: 'child-1', title: '整理数据', status: 'running', timeLabel: '刚刚' }],
      onOpenSubtask,
    });
    fireEvent.click(screen.getByRole('button', { name: '子任务 1' }));
    expect(screen.getByRole('complementary', { name: '子任务详情' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /整理数据/ }));
    expect(onOpenSubtask).toHaveBeenCalledWith('child-1');
  });

  it('子代理时间线明确只读，并把继续交代说明为根任务协作路由', () => {
    const onOpenRoot = vi.fn();
    renderWorkspace({
      subagentContext: {
        parentThreadId: 'parent-1',
        rootThreadId: 'root-1',
        rootTitle: '总任务',
        onOpenRoot,
      },
    });
    expect(screen.getByText(/子代理的只读时间线/)).toBeTruthy();
    expect(screen.getByText(/根任务「总任务」/)).toBeTruthy();
    expect(screen.getByText(/上下文不会自动持续共享/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回根任务' }));
    expect(onOpenRoot).toHaveBeenCalledOnce();
  });
});

describe('空态（01 §4.3：文案必须给出下一步动作）', () => {
  it('新任务的空态给出下一步，而不是"暂无数据"', () => {
    const onNewTask = vi.fn();
    renderWorkspace({ onNewTask, status: 'idle' });
    expect(screen.getByText('输入你的第一个需求')).toBeTruthy();
    expect(screen.getByText(/说清你要什么产物/)).toBeTruthy();
    expect(screen.queryByText(/暂无/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    expect(onNewTask).toHaveBeenCalled();
  });

  it('已完成任务在条目到达前不显示「还没有消息」—— 那是刚创建的空态', () => {
    renderWorkspace({ status: 'completed', historyLoading: true });
    expect(screen.queryByText('输入你的第一个需求')).toBeNull();
  });
});

describe('流式区的无障碍（01 §8.1）', () => {
  it('对话内容用 aria-live="polite"（**不用 assertive**，否则每个 token 都打断）', () => {
    const { container } = renderWorkspace();
    const column = container.querySelector('.ew-content-column');
    expect(column?.getAttribute('aria-live')).toBe('polite');
  });
});

describe('流式输出跟随', () => {
  it('同一个 item id 的正文增长时仍滚到底部', () => {
    const first = [{ id: 'a1', type: 'agentMessage', text: '你' }];
    const view = renderWorkspace({ items: first });
    const scroller = view.container.querySelector('.ew-conversation-scroll') as HTMLDivElement;
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 640 });
    scroller.scrollTop = 0;
    view.rerender(
      <TaskWorkspace {...view.props} items={[{ id: 'a1', type: 'agentMessage', text: '你好' }]} />,
    );
    expect(scroller.scrollTop).toBe(640);
  });
});

describe('生成中的 Composer 定位', () => {
  it('输入框在滚动区外独立占位，流式内容增高不会把它上下推动', () => {
    const { container } = renderWorkspace({
      composer: <div data-testid="composer">Composer</div>,
      items: [{ id: 'r1', type: 'reasoning', text: '正在生成报告' }],
    });
    const conversation = container.querySelector('.ew-conversation');
    const scroller = container.querySelector('.ew-conversation-scroll');
    const composer = container.querySelector('.ew-conversation-composer');

    expect(scroller).not.toBeNull();
    expect(conversation?.children).toContain(scroller);
    expect(conversation?.children).toContain(composer);
    expect(scroller?.contains(composer)).toBe(false);
  });
});

describe('2.7.3–2.7.5 补齐项', () => {
  it('操作收成回合过程区，计划、文件变更和产物保持在折叠区外独立可见', () => {
    const { container } = renderWorkspace({
      status: 'completed',
      turns: [{ id: 't', status: 'completed', durationMs: 18_000 }],
      items: [
        { id: 'c', _turnId: 't', type: 'commandExecution', completed: true, command: 'pnpm test' },
        { id: 'f', _turnId: 't', type: 'fileChange', completed: true, changes: [{ path: 'a.ts' }] },
        { id: 'i', _turnId: 't', type: 'imageGeneration', completed: true, prompt: '封面' },
      ],
    });
    expect(
      screen.getByRole('button', { name: /执行过程：已完成/ }).getAttribute('aria-expanded'),
    ).toBe('false');
    expect(container.querySelector('[data-kind="commandExecution"]')).toBeNull();
    expect(container.querySelector('[data-kind="imageGeneration"]')).not.toBeNull();
    expect(screen.getByText('a.ts')).toBeTruthy();
  });

  it('回合失败留在时间线并提供重试和设置入口；停止显示可继续分隔线', () => {
    const onRetry = vi.fn();
    const onOpenSettings = vi.fn();
    renderWorkspace({
      status: 'interrupted',
      turnFailure: { text: '模型暂时不可用', onRetry, onOpenSettings },
    });

    expect(screen.getByText('已停止，可在下方继续')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('模型暂时不可用');

    // 只有人话、没有原文时，不该凭空冒出一个空的「详情」
    expect(screen.queryByText('详情')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    fireEvent.click(screen.getByRole('button', { name: '打开模型设置' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it('重试中是一行状态，不是失败卡 —— 回合还在跑，读屏也不该被打断', () => {
    renderWorkspace({ status: 'running', turnRetry: { attempt: 2, maxAttempts: 5 } });

    const line = screen.getByRole('status');
    expect(line.textContent).toContain('上游断了，正在尝试重新连接');
    // 次数是给用户的"它在推进、而且有尽头"——没有它，五分钟的转圈和死机没区别
    expect(line.textContent).toContain('2/5');
    // **不能**是 alert：那会让读屏打断当前朗读，而且这不是错误
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('解不出次数时只说事，不编数字', () => {
    renderWorkspace({ status: 'running', turnRetry: {} });
    expect(screen.getByRole('status').textContent).toBe('上游断了，正在尝试重新连接');
  });

  it('长时间线先只挂载末尾分段，可按需加载更早内容', () => {
    const items = Array.from({ length: 130 }, (_, index): RenderItem => ({
      id: `m-${index}`,
      _turnId: index === 0 ? 'old' : 'current',
      type: 'agentMessage',
      completed: true,
      text: `消息 ${index}`,
    }));
    renderWorkspace({
      items,
      artifacts: [
        { id: 'first', name: '旧报告.docx', artifactType: 'document', version: 1, turnId: 'old' },
      ],
    });
    expect(screen.queryByText('旧报告.docx')).toBeNull();
    expect(screen.queryByText('消息 0')).toBeNull();
    expect(screen.getByText('消息 129')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /加载更早内容/ }));
    expect(screen.getByText('消息 0')).toBeTruthy();
    expect(screen.getByRole('feed').textContent).toMatch(/消息 0.*旧报告.docx.*消息 1/s);
  });

  it('结果区可用键盘调宽，Esc 关闭后焦点回到入口', () => {
    renderWorkspace({ hasResults: true });
    const trigger = screen.getByRole('button', { name: '关闭结果' });
    const separator = screen.getByRole('separator', { name: '调整结果区宽度' });
    expect(separator.getAttribute('aria-valuenow')).toBe('560');
    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator.getAttribute('aria-valuenow')).toBe('584');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('separator', { name: '调整结果区宽度' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('上轮文件在追问和新操作之前，旧产物按创建时间归位，同一文件只出现一次', () => {
    const doc = { artifactType: 'document', version: 1 };
    const { props, rerender } = renderWorkspace({
      items: [{ id: 'a', _turnId: 'one', type: 'agentMessage', text: '初稿已完成' }],
      turns: [{ id: 'one', status: 'completed', startedAtMs: 1000 }],
      artifacts: [
        { ...doc, id: 'a1', name: '初稿.docx', turnId: 'one', createdAt: 3100 },
        { ...doc, id: 'old', name: '资料.docx', createdAt: 1500 },
      ],
    });
    const turns = [
      ...(props.turns ?? []),
      { id: 'two', status: 'inProgress' as const, startedAtMs: 3000 },
    ];
    rerender(<TaskWorkspace {...props} turns={turns} />);
    const feed = screen.getByRole('feed');
    expect(feed.textContent).toMatch(/初稿已完成.*初稿.docx.*资料.docx.*正在执行/s);
    rerender(
      <TaskWorkspace
        {...props}
        turns={turns}
        items={[
          ...props.items,
          {
            id: 'u',
            _turnId: 'two',
            type: 'userMessage',
            content: [{ type: 'text', text: '再做一份' }],
          },
          {
            id: 'cmd',
            _turnId: 'two',
            type: 'commandExecution',
            command: 'ls',
            status: 'inProgress',
          },
        ]}
        artifacts={[
          { ...doc, id: 'a2', name: '新版.docx', turnId: 'two' },
          ...(props.artifacts ?? []),
        ]}
      />,
    );
    expect(feed.textContent).toMatch(/初稿已完成.*初稿.docx.*资料.docx.*再做一份/s);
    const process = screen.getByRole('group', { name: /^执行过程/ });
    expect(
      process.compareDocumentPosition(screen.getByText('新版.docx')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getAllByRole('group', { name: /^任务产物/ })).toHaveLength(3);
  });

  it('对话流产物卡提供「打开方式」下拉：支持指定本机应用、应用内预览、在 Finder 中显示与下载副本', async () => {
    const onOpenArtifact = vi.fn();
    const onOpenFile = vi.fn();
    const onRevealInFolder = vi.fn();
    const onSaveCopy = vi.fn();
    const onListOpenApps = vi.fn(async () => [
      { id: '/Applications/wpsoffice.app', name: 'WPS Office', isDefault: true },
      { id: '/Applications/LibreOffice.app', name: 'LibreOffice', isDefault: false },
    ]);

    renderWorkspace({
      items: [{ id: 'm1', type: 'agentMessage', completed: true, text: '已生成表格' }],
      artifacts: [
        {
          id: 'art-1',
          name: '信安世纪_2026年9月及10月部门人员费用.xlsx',
          artifactType: 'spreadsheet',
          version: 3,
        },
      ],
      onOpenArtifact,
      artifactOpenActions: {
        onListOpenApps,
        onOpenFile,
        onRevealInFolder,
        onSaveCopy,
      },
    });

    const cardGroup = screen.getByRole('group', {
      name: '任务产物：信安世纪_2026年9月及10月部门人员费用.xlsx',
    });
    expect(cardGroup.textContent).toContain('Excel · 版本 3 · 打开预览');

    const trigger = screen.getByRole('button', { name: '打开方式' });
    fireEvent.click(trigger);

    const wpsItem = await screen.findByRole('menuitem', { name: 'WPS Office（默认）' });
    expect(screen.getByRole('menuitem', { name: 'LibreOffice' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '应用内预览' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '在 Finder 中显示' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '下载副本' })).toBeTruthy();

    fireEvent.click(wpsItem);
    expect(onOpenFile).toHaveBeenCalledWith('art-1', '/Applications/wpsoffice.app');

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: '在 Finder 中显示' }));
    expect(onRevealInFolder).toHaveBeenCalledWith('art-1');

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: '下载副本' }));
    expect(onSaveCopy).toHaveBeenCalledWith('art-1');
  });
});

describe('对话结束后的会话 Token 消耗展示', () => {
  it('默认折叠只显示总 token 数，点击后原地展开输入、缓存命中、缓存率、输出与合计', () => {
    renderWorkspace({
      taskId: 't-usage-1',
      status: 'completed',
      items: [
        {
          id: 'm1',
          type: 'agentMessage',
          completed: true,
          text: 'Hey! What can I help you with today?',
        },
      ],
      turns: [
        {
          id: 'turn-1',
          status: 'completed',
          completedAtMs: new Date(2026, 11, 12, 10, 47).getTime(),
        },
      ],
      tokenUsage: {
        inputTokens: 15188,
        cachedInputTokens: 0,
        outputTokens: 12,
        totalTokens: 15200,
      },
    });

    const toggle = screen.getByRole('button', { name: /15\.2k tokens/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('10:47')).toBeTruthy();
    expect(screen.queryByText('缓存命中')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('输入')).toBeTruthy();
    expect(screen.getByText('15,188')).toBeTruthy();
    expect(screen.getByText('缓存命中')).toBeTruthy();
    expect(screen.getByText('缓存率')).toBeTruthy();
    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.getByText('输出')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('合计')).toBeTruthy();
    expect(screen.getByText('15,200')).toBeTruthy();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('缓存命中')).toBeNull();
  });

  it('多轮会话显示「会话合计」、缓存命中率与推理输出，且切换任务时自动收起', () => {
    const view = renderWorkspace({
      taskId: 't-usage-2',
      status: 'completed',
      items: [{ id: 'm2', type: 'agentMessage', completed: true, text: '已完成修改。' }],
      turns: [
        { id: 'turn-1', status: 'completed' },
        { id: 'turn-2', status: 'completed' },
      ],
      tokenUsage: {
        inputTokens: 42600,
        cachedInputTokens: 33400,
        outputTokens: 5600,
        reasoningOutputTokens: 1800,
        totalTokens: 48200,
      },
    });

    const toggle = screen.getByRole('button', { name: /48\.2k tokens/ });
    fireEvent.click(toggle);
    expect(screen.getByText('78.4%')).toBeTruthy();
    expect(screen.getByText('含推理 1,800')).toBeTruthy();
    expect(screen.getByText('会话合计')).toBeTruthy();
    expect(screen.getByText('48,200')).toBeTruthy();

    view.rerender(<TaskWorkspace {...view.props} taskId="t-usage-3" />);
    expect(
      screen.getByRole('button', { name: /48\.2k tokens/ }).getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('对话进行中不显示会话 Token 消耗栏', () => {
    renderWorkspace({
      taskId: 't-usage-running',
      status: 'running',
      items: [{ id: 'm1', type: 'agentMessage', completed: false, text: '思考中…' }],
      tokenUsage: {
        inputTokens: 1000,
        cachedInputTokens: 500,
        outputTokens: 200,
        totalTokens: 1200,
      },
    });

    expect(screen.queryByLabelText('本次会话 Token 消耗')).toBeNull();
  });

  it('视频产物在对话时间线渲染为内联视频卡片，加载后可直接播放并在失败时降级', async () => {
    const onOpenArtifact = vi.fn();
    const onOpenFile = vi.fn();
    const onLoadArtifactPreview = vi.fn(async () => ({
      name: 'demo.mp4',
      kind: 'video' as const,
      artifactId: 'af_video_1',
      content: 'http://127.0.0.1:43210/media/token_1234567890abcdef',
      mimeType: 'video/mp4',
    }));
    renderWorkspace({
      taskId: 't-video',
      status: 'completed',
      items: [{ id: 'm1', type: 'agentMessage', _turnId: 'turn-1', text: '视频已生成。' }],
      artifacts: [
        {
          id: 'af_video_1',
          name: 'demo.mp4',
          artifactType: 'video',
          version: 1,
          turnId: 'turn-1',
        },
      ],
      onOpenArtifact,
      onLoadArtifactPreview,
      artifactOpenActions: { onOpenFile },
    });

    expect(onLoadArtifactPreview).toHaveBeenCalledWith('af_video_1');
    const player = (await screen.findByLabelText('视频播放：demo.mp4')) as HTMLVideoElement;
    expect(player.tagName).toBe('VIDEO');
    expect(player.getAttribute('src')).toBe('http://127.0.0.1:43210/media/token_1234567890abcdef');

    fireEvent.click(screen.getByRole('button', { name: /demo\.mp4/ }));
    expect(onOpenArtifact).toHaveBeenCalledWith('af_video_1');

    fireEvent.error(player);
    expect(screen.getByRole('alert').textContent).toContain('当前视频编码暂不支持内嵌播放');
    fireEvent.click(screen.getByRole('button', { name: '用系统应用打开' }));
    expect(onOpenFile).toHaveBeenCalledWith('af_video_1');
  });
});
