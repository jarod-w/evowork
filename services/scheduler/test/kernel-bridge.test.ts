/**
 * scheduler ↔ 内核的接线。
 *
 * 盯的是**定时任务与交互式任务的三处不同**：必须先设预算再跑、审批 10 分钟自动取消、
 * 失败要分类（只有任务自身的失败才计连败）。三条都是"没有人在旁边看着"带来的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelBridge,
  type AutomationStore,
  type BridgeOptions,
  type TaskRunner,
} from '../src/kernel-bridge.js';
import { createScheduler, type AutomationDefinition, type RunRecord } from '../src/scheduler.js';

const NOW = Date.parse('2026-09-05T09:00:00Z');

const automation: AutomationDefinition = {
  id: 'a1',
  name: '每日周报',
  prompt: '把本周的进展整理成一份周报',
  deviceId: 'laptop',
  schedule: '0 9 * * *',
  timezone: 'UTC',
  status: 'ACTIVE',
  misfirePolicy: 'FIRE_ONCE_ON_WAKE',
  catchupWindowMs: 86_400_000,
  consecutiveFailures: 0,
  budgetLimit: 50_000,
  workspaces: ['/w/weekly'],
  modelId: 'deepseek/deepseek-flash',
};

function harness(
  over: {
    resolveEnvironment?: BridgeOptions['resolveEnvironment'];
    workspaceExists?: (path: string) => boolean;
    isModelAvailable?: (modelId: string) => Promise<boolean>;
    definition?: AutomationDefinition;
  } = {},
) {
  const calls: string[] = [];
  const runs: (RunRecord & { startedAt: number })[] = [];
  const finished: unknown[] = [];
  const patches: unknown[] = [];
  const notices: string[] = [];
  const current: AutomationDefinition = { ...(over.definition ?? automation) };

  const runner: TaskRunner = {
    createTask: vi.fn(async () => {
      calls.push('createTask');
      return { threadId: 'th_1' };
    }),
    setBudget: vi.fn(async () => {
      calls.push('setBudget');
    }),
    interrupt: vi.fn(async () => {
      calls.push('interrupt');
    }),
  };

  const store: AutomationStore = {
    insertRun: (record) => {
      runs.push(record);
      return true;
    },
    finishRun: (input) => finished.push(input),
    updateAutomation: (_id, patch) => {
      Object.assign(current, patch);
      patches.push(patch);
    },
    listActive: () => [current],
    get: () => current,
  };

  const bridge = createKernelBridge({
    runner,
    store,
    deviceId: 'laptop',
    notify: (text) => notices.push(text),
    now: () => NOW,
    ...(over.resolveEnvironment ? { resolveEnvironment: over.resolveEnvironment } : {}),
    ...(over.workspaceExists ? { workspaceExists: over.workspaceExists } : {}),
    ...(over.isModelAvailable ? { isModelAvailable: over.isModelAvailable } : {}),
  });
  return { bridge, runner, calls, runs, finished, patches, notices };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('起一次定时执行', () => {
  it('无项目自动化显式使用宿主分配目录并传递环境绑定回调', async () => {
    const onCreated = vi.fn();
    const resolveEnvironment = vi.fn(async () => ({ cwd: '/managed/run-1', onCreated }));
    const { bridge, runner } = harness({ resolveEnvironment });
    const unprojected = { ...automation, workspaces: [] };
    await bridge.ports.startRun(unprojected, NOW);
    expect(resolveEnvironment).toHaveBeenCalledWith(unprojected, NOW);
    expect(runner.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        overrides: { cwd: '/managed/run-1', model: automation.modelId },
        onCreated,
      }),
    );
    bridge.dispose();
  });

  it('环境解析失败立即暂停，不创建内核任务', async () => {
    const { bridge, runner, patches, notices } = harness({
      resolveEnvironment: async () => {
        throw new Error('unsafe-root');
      },
    });
    await expect(bridge.ports.startRun(automation, NOW)).rejects.toThrow('workspace-invalid');
    expect(runner.createTask).not.toHaveBeenCalled();
    expect(patches).toContainEqual(expect.objectContaining({ status: 'PAUSED' }));
    expect(notices).toHaveLength(1);
    bridge.dispose();
  });

  it('**先设预算再让它跑** —— 顺序反了就有一段没有预算保护的窗口', async () => {
    const { bridge, calls } = harness();
    await bridge.ports.startRun(automation, NOW);
    expect(calls).toEqual(['createTask', 'setBudget']);
    bridge.dispose();
  });

  it('prompt 作为第一条用户消息，automationId 带上（产物索引要用它归因）', async () => {
    const { bridge, runner } = harness();
    await bridge.ports.startRun(automation, NOW);
    expect(runner.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [{ type: 'text', text: '把本周的进展整理成一份周报' }],
        automationId: 'a1',
        overrides: { cwd: '/w/weekly', model: 'deepseek/deepseek-flash' },
      }),
    );
    bridge.dispose();
  });

  it('预算用的是 automation 上那个硬预算（07 §8-3 强制要求）', async () => {
    const { bridge, runner } = harness();
    await bridge.ports.startRun(automation, NOW);
    expect(runner.setBudget).toHaveBeenCalledWith('th_1', 50_000);
    bridge.dispose();
  });

  it('**工作空间不在时不去起 thread**，直接判 ENVIRONMENT（不计连败）', async () => {
    const { bridge, runner, finished } = harness({ workspaceExists: () => false });
    await expect(bridge.ports.startRun(automation, NOW)).rejects.toThrow();
    expect(runner.createTask).not.toHaveBeenCalled();
    expect(finished[0]).toMatchObject({ status: 'FAILED', failureClass: 'ENVIRONMENT' });
    bridge.dispose();
  });

  it('固定模型已下架时暂停自动化，不静默换模型', async () => {
    const { bridge, runner, finished, patches, notices } = harness({
      isModelAvailable: async () => false,
    });
    await expect(bridge.ports.startRun(automation, NOW)).rejects.toThrow(
      'automation-model-unavailable',
    );
    expect(runner.createTask).not.toHaveBeenCalled();
    expect(patches).toContainEqual({ status: 'PAUSED' });
    expect(finished[0]).toMatchObject({ status: 'FAILED', failureClass: 'MODEL' });
    expect(notices[0]).toContain('重新选择模型');
    bridge.dispose();
  });
});

describe('**无人值守的审批 10 分钟后自动取消**（10 §3.6）', () => {
  it('超时中断 thread 并记 APPROVAL_TIMEOUT', async () => {
    const { bridge, runner, finished } = harness();
    await bridge.ports.startRun(automation, NOW);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(runner.interrupt).toHaveBeenCalledWith('th_1');
    expect(finished[0]).toMatchObject({ failureClass: 'APPROVAL_TIMEOUT' });
    bridge.dispose();
  });

  it('正常结束会**清掉超时定时器**，之后不再触发', async () => {
    const { bridge, runner, finished } = harness();
    await bridge.ports.startRun(automation, NOW);
    bridge.onTurnFinished({ threadId: 'th_1', ok: true, tokenUsage: 1200 });

    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(runner.interrupt).not.toHaveBeenCalled();
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({ status: 'SUCCEEDED', tokenUsage: 1200 });
    bridge.dispose();
  });
});

describe('失败分类：只有任务自身的失败才计连败', () => {
  it('模型错误 → MODEL（计数）', async () => {
    const { bridge, finished, patches } = harness();
    await bridge.ports.startRun(automation, NOW);
    bridge.onTurnFinished({ threadId: 'th_1', ok: false, modelErrorCode: 'rate_limit_exceeded' });
    expect(finished[0]).toMatchObject({ failureClass: 'MODEL' });
    expect(patches).toContainEqual({ consecutiveFailures: 1 });
    bridge.dispose();
  });

  it('连续 3 次任务自身失败后自动暂停并说明怎么恢复', async () => {
    const { bridge, notices, patches } = harness();
    for (let i = 0; i < 3; i += 1) {
      await bridge.ports.startRun(automation, NOW + i);
      bridge.onTurnFinished({ threadId: 'th_1', ok: false, modelErrorCode: 'upstream' });
    }
    expect(patches.at(-1)).toEqual({ consecutiveFailures: 3, status: 'PAUSED' });
    expect(notices.at(-1)).toContain('连续失败 3 次');
    expect(notices.at(-1)).toContain('恢复');
    bridge.dispose();
  });

  it('成功清零连续失败；环境失败不计入也不清零', async () => {
    const { bridge, patches } = harness({
      definition: { ...automation, consecutiveFailures: 2 },
    });
    await bridge.ports.startRun(automation, NOW);
    bridge.onKernelExit();
    expect(patches).toContainEqual({ consecutiveFailures: 2 });
    await bridge.ports.startRun(automation, NOW + 1);
    bridge.onTurnFinished({ threadId: 'th_1', ok: true });
    expect(patches).toContainEqual({ consecutiveFailures: 0 });
    bridge.dispose();
  });

  it('超预算 → QUOTA（不计数）', async () => {
    const { bridge, finished } = harness();
    await bridge.ports.startRun(automation, NOW);
    bridge.onTurnFinished({ threadId: 'th_1', ok: false, budgetExceeded: true });
    expect(finished[0]).toMatchObject({ failureClass: 'QUOTA' });
    bridge.dispose();
  });

  it('**内核崩溃 → ENVIRONMENT** —— 算成任务失败会让一次崩溃 + 两次别的失败就自动暂停', async () => {
    const { bridge, finished } = harness();
    await bridge.ports.startRun(automation, NOW);
    bridge.onKernelExit();
    expect(finished[0]).toMatchObject({ failureClass: 'ENVIRONMENT' });
    bridge.dispose();
  });

  it('不是定时任务的 thread 不管', async () => {
    const { bridge, finished } = harness();
    await bridge.ports.startRun(automation, NOW);
    bridge.onTurnFinished({ threadId: 'th_other', ok: false });
    expect(finished).toHaveLength(0);
    bridge.dispose();
  });
});

describe('并发：SKIP 靠 isRunning，跑完才放行', () => {
  it('在跑的时候再触发 → SKIPPED / CONCURRENCY', async () => {
    const { bridge, runs } = harness();
    const scheduler = createScheduler(bridge.ports);

    await scheduler.fire(automation, NOW);
    expect(bridge.runningCount()).toBe(1);

    await scheduler.fire(automation, NOW + 86_400_000);
    expect(runs.at(-1)).toMatchObject({ status: 'SKIPPED', skipReason: 'CONCURRENCY' });

    bridge.onTurnFinished({ threadId: 'th_1', ok: true });
    expect(bridge.runningCount()).toBe(0);
    bridge.dispose();
  });
});
