import { NOTIFICATION } from '@evowork/protocol';
import { openStore, type Store } from '@evowork/store';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEventRouter, type SideEffect, type UiEvent } from '../src/events.js';
import { makeThread, makeTurn } from './fake-app-server.js';

let store: Store;
let ui: UiEvent[];
let effects: SideEffect[];
let router: ReturnType<typeof createEventRouter>;

beforeEach(() => {
  store = openStore({ path: ':memory:' });
  ui = [];
  effects = [];
  router = createEventRouter({
    store,
    onUiEvent: (e) => ui.push(e),
    onSideEffect: (e) => effects.push(e),
    now: () => 1_757_000_000_000,
  });
});

afterEach(() => {
  store.close();
});

describe('顺序：落库 → UI → 副作用（09 §3.4，"落库优先是刻意的"）', () => {
  it('副作用在落库之后才发生 —— 而且是**结构上**保证的（handler 只能返回副作用）', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    // 落库先发生
    expect(store.threads.get('t1')).toBeDefined();

    const observed: string[] = [];
    const ordered = createEventRouter({
      store,
      onUiEvent: () => observed.push('ui'),
      onSideEffect: () => observed.push('effect'),
    });
    ordered.handle(NOTIFICATION.turnCompleted, {
      threadId: 't1',
      turn: makeTurn({ id: 'turn1', status: 'completed' }),
    });
    // UI 事件全部先于副作用
    expect(observed.indexOf('effect')).toBeGreaterThan(observed.lastIndexOf('ui'));
  });

  it('UI 崩溃后能从投影表恢复 —— 这就是"落库优先"换来的东西', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    router.handle(NOTIFICATION.threadStatusChanged, {
      threadId: 't1',
      status: { type: 'active', activeFlags: ['waitingOnApproval'] },
    });
    // 假设此刻 UI 刷新（丢掉全部内存状态）
    ui = [];
    expect(store.threads.get('t1')?.derived_status).toBe('pending');
  });
});

describe('09 §3.4 的分发表逐行', () => {
  it('thread/started → 建行 + 侧边栏插入', () => {
    router.handle(NOTIFICATION.threadStarted, {
      thread: makeThread({ id: 't1', name: '季度汇报' }),
    });
    expect(store.threads.get('t1')?.title).toBe('季度汇报');
    expect(ui).toEqual([
      { type: 'task-created', threadId: 't1', title: '季度汇报' },
      { type: 'task-status', threadId: 't1', status: 'idle' },
    ]);
  });

  it('ephemeral 旁聊只推实时状态，不写持久投影或摘要', () => {
    router.handle(NOTIFICATION.threadStarted, {
      thread: makeThread({ id: 'side-chat', ephemeral: true }),
    });
    router.handle(NOTIFICATION.itemCompleted, {
      threadId: 'side-chat',
      turnId: 'turn-side',
      item: { id: 'answer-side', type: 'agentMessage', text: '临时回答' },
    });

    expect(store.threads.get('side-chat')).toBeUndefined();
    expect(store.readItemDigest('side-chat')).toEqual([]);
    expect(ui).toContainEqual({ type: 'task-status', threadId: 'side-chat', status: 'idle' });
    expect(ui.some((event) => event.type === 'task-created')).toBe(false);
    expect(ui).toContainEqual(
      expect.objectContaining({ type: 'item-completed', threadId: 'side-chat' }),
    );
  });

  it('thread/started 的快照没有名字时，沿用投影表里已经起好的标题', () => {
    router.handle(NOTIFICATION.threadStarted, {
      thread: makeThread({ id: 't1', name: '你认为学播音的去英国读怎么样' }),
    });
    ui = [];
    router.handle(NOTIFICATION.threadStarted, {
      thread: makeThread({ id: 't1', name: null, preview: '' }),
    });
    expect(store.threads.get('t1')?.title).toBe('你认为学播音的去英国读怎么样');
    expect(ui[0]).toEqual({
      type: 'task-created',
      threadId: 't1',
      title: '你认为学播音的去英国读怎么样',
    });
  });

  it('thread/status/changed → 更新状态，待处理时**发通知**（用户可能在别的页面）', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    effects = [];
    router.handle(NOTIFICATION.threadStatusChanged, {
      threadId: 't1',
      status: { type: 'active', activeFlags: ['waitingOnUserInput'] },
    });
    expect(store.threads.get('t1')?.derived_status).toBe('pending');
    expect(effects).toEqual([{ kind: 'notify', reason: 'PENDING_APPROVAL' }]);

    // 进行中不发通知（否则通知会泛滥）
    effects = [];
    router.handle(NOTIFICATION.threadStatusChanged, {
      threadId: 't1',
      status: { type: 'active', activeFlags: [] },
    });
    expect(effects).toEqual([]);
  });

  it('turn/started 先把投影标成运行中，保证紧随其后的输入会入队', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    ui = [];
    router.handle(NOTIFICATION.turnStarted, {
      threadId: 't1',
      turn: makeTurn({ id: 'turn-live', status: 'inProgress' }),
    });
    expect(store.threads.get('t1')).toMatchObject({
      derived_status: 'running',
      last_turn_status: 'inProgress',
      last_turn_id: 'turn-live',
    });
    expect(ui).toEqual([
      { type: 'task-status', threadId: 't1', status: 'running' },
      { type: 'turn-started', threadId: 't1', turnId: 'turn-live', startedAt: 1757000000 },
    ]);
  });

  it('thread/name/updated → 更新标题 + 触发全文索引更新', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    effects = [];
    router.handle(NOTIFICATION.threadNameUpdated, { threadId: 't1', threadName: '新名字' });
    expect(store.threads.get('t1')?.title).toBe('新名字');
    expect(effects).toEqual([{ kind: 'index-title', threadId: 't1' }]);
  });

  /*
   * **字段名读错不会报错，只会把标题静默抹成 null。**
   *
   * 内核发的是 `threadName`（`v2/thread.rs:1982-1988` 的
   * `ThreadNameUpdatedNotification { thread_id, thread_name }` + camelCase），
   * 而 `thread_name` 是 `Option` 且 `skip_serializing_if = "Option::is_none"` ——
   * **字段缺席 = 名字被清空**，所以"读不到就置 null"这个行为本身是对的。
   *
   * 危险的是这两件事叠在一起：读错字段名的实现，与"清空"这个合法语义，
   * 拼出来的效果是"每收到一条重命名就把标题变回未命名"，而没有任何一层报错。
   * 上面那条断言曾经是绿的，因为它自己也写的 `name`：**测试与实现犯了同一个错**。
   *
   * 所以这里两条一起断：读对字段能拿到名字，字段缺席才清空。
   */
  it('只有 threadName 能设标题；字段缺席才是"名字被清空"', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });

    router.handle(NOTIFICATION.threadNameUpdated, { threadId: 't1', threadName: '真名字' });
    expect(store.threads.get('t1')?.title).toBe('真名字');

    // 内核清空名字时就是这个形状（Option::is_none → 字段不出现）
    router.handle(NOTIFICATION.threadNameUpdated, { threadId: 't1' });
    expect(store.threads.get('t1')?.title).toBe(null);
  });

  it('turn/started 与 turn/completed 一对一地加减并发计数（Q11 的闸门数据源）', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    effects = [];
    router.handle(NOTIFICATION.turnStarted, { threadId: 't1', turn: makeTurn({ id: 'turn1' }) });
    expect(effects).toEqual([{ kind: 'concurrency', delta: 1 }]);

    effects = [];
    router.handle(NOTIFICATION.turnCompleted, {
      threadId: 't1',
      turn: makeTurn({ id: 'turn1', status: 'completed' }),
    });
    expect(effects).toEqual([
      { kind: 'concurrency', delta: -1 },
      { kind: 'notify', reason: 'TURN_DONE' },
    ]);
  });

  it('turn/completed 记 last_turn_status —— 三个终态唯一的来源（F7）', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    router.handle(NOTIFICATION.turnCompleted, {
      threadId: 't1',
      turn: makeTurn({ id: 'turn1', status: 'interrupted' }),
    });
    expect(store.threads.get('t1')?.derived_status).toBe('interrupted');
    expect(ui.at(-1)).toEqual({ type: 'task-status', threadId: 't1', status: 'interrupted' });
  });

  /**
   * 内核只在 `status = failed` 时填 `Turn.error`（`v2/thread_data.rs:390-391`）。
   * 丢掉它的表现是任务标着「失败」、对话里一个字都没有 —— 用户能做的只有再试一次，
   * 而再试一次也会失败。2026-09-06 用户第一次真发消息时撞上的就是这个。
   */
  it('失败的回合把 Turn.error 往上传，成功的回合不带它', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });

    router.handle(NOTIFICATION.turnCompleted, {
      threadId: 't1',
      turn: {
        ...makeTurn({ id: 'turn1', status: 'failed' }),
        error: { message: '连不上模型网关', additionalDetails: 'ECONNREFUSED' },
      },
    });
    expect(ui.find((e) => e.type === 'turn-completed')).toEqual(
      expect.objectContaining({
        status: 'failed',
        error: { message: '连不上模型网关', details: 'ECONNREFUSED' },
      }),
    );

    ui.length = 0;
    router.handle(NOTIFICATION.turnCompleted, {
      threadId: 't1',
      turn: makeTurn({ id: 'turn2', status: 'completed' }),
    });
    expect(ui.find((e) => e.type === 'turn-completed')).not.toHaveProperty('error');
  });

  it('来自定时任务的回合额外产生 automation-run-finished（09 §3.4 第 7 行）', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    store.db
      .prepare(`UPDATE thread_projection SET automation_id = 'a1' WHERE thread_id = 't1'`)
      .run();
    effects = [];
    router.handle(NOTIFICATION.turnCompleted, {
      threadId: 't1',
      turn: makeTurn({ id: 'turn1', status: 'failed' }),
    });
    expect(effects).toEqual([
      { kind: 'concurrency', delta: -1 },
      { kind: 'notify', reason: 'TURN_FAILED' },
      { kind: 'automation-run-finished', threadId: 't1', status: 'failed' },
    ]);
  });

  it('turn/plan/updated → 存快照并派生「规划中」', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    store.threads.setTaskSettings('t1', { modeId: 'request-approval' });
    router.handle(NOTIFICATION.turnPlanUpdated, {
      threadId: 't1',
      turnId: 'turn1',
      explanation: '先确认结构',
      plan: [{ step: '读表头', status: 'pending' }],
    });
    expect(store.threads.get('t1')?.derived_status).toBe('planning');
    expect(ui.map((e) => e.type)).toContain('plan-updated');
  });

  it('turn/diff/updated **不落库**（聚合 diff 可能很大，随时可再拿）', () => {
    router.handle(NOTIFICATION.turnDiffUpdated, {
      threadId: 't1',
      turnId: 'turn1',
      diff: 'x'.repeat(1000),
    });
    expect(ui).toEqual([
      { type: 'diff-updated', threadId: 't1', turnId: 'turn1', diff: 'x'.repeat(1000) },
    ]);
    // 库里没有任何 diff 的痕迹
    const dump = JSON.stringify(store.db.prepare('SELECT * FROM item_digest').all());
    expect(dump).not.toContain('xxxx');
  });

  it('item/completed 存一行摘要（不存完整内容），FileChange 触发产物识别', () => {
    effects = [];
    router.handle(NOTIFICATION.itemCompleted, {
      threadId: 't1',
      turnId: 'turn1',
      completedAtMs: 1_757_000_000_000,
      item: { id: 'i1', type: 'fileChange', changes: [{ path: '/w/report.docx', kind: 'add' }] },
    });
    const digest = store.readItemDigest('t1');
    expect(digest).toHaveLength(1);
    expect(digest[0]?.summary).toBe('改动 1 个文件');
    // 路径不进摘要（文件名可能含客户名）
    expect(JSON.stringify(digest)).not.toContain('report.docx');
    expect(effects[0]).toMatchObject({ kind: 'artifact-scan', turnId: 'turn1' });
  });

  it('agentMessage 摘要被截断 —— 投影表不是正文仓库', () => {
    const long = '这是一段很长的回复。'.repeat(30);
    router.handle(NOTIFICATION.itemCompleted, {
      threadId: 't1',
      turnId: 'turn1',
      item: { id: 'i1', type: 'agentMessage', text: long },
    });
    const summary = store.readItemDigest('t1')[0]?.summary ?? '';
    expect(summary.length).toBeLessThanOrEqual(80);
  });

  it('userMessage 摘要读取真实 content，而不是不存在的 text 字段', () => {
    router.handle(NOTIFICATION.itemCompleted, {
      threadId: 't1',
      turnId: 'turn1',
      item: { id: 'u1', type: 'userMessage', content: [{ type: 'text', text: '合并三张表' }] },
    });
    expect(store.readItemDigest('t1')[0]?.summary).toBe('合并三张表');
  });

  it('文件 patch 与 MCP 进度作为 item 更新上送，不等 completed 才显示', () => {
    router.handle(NOTIFICATION.itemFileChangePatchUpdated, {
      threadId: 't1',
      turnId: 'turn1',
      itemId: 'f1',
      changes: [{ path: 'report.md', kind: 'update', diff: '+ok' }],
    });
    router.handle(NOTIFICATION.itemMcpToolCallProgress, {
      threadId: 't1',
      turnId: 'turn1',
      itemId: 'm1',
      message: '正在读取',
    });
    expect(ui).toEqual([
      expect.objectContaining({
        type: 'item-updated',
        itemId: 'f1',
        patch: { changes: expect.any(Array) },
      }),
      expect.objectContaining({
        type: 'item-updated',
        itemId: 'm1',
        patch: { progress: '正在读取' },
      }),
    ]);
  });

  it('流式增量**不落库**，只发 UI（04 §5.1：按 item id 合并）', () => {
    router.handle(NOTIFICATION.itemAgentMessageDelta, {
      threadId: 't1',
      itemId: 'i1',
      delta: '好的，',
    });
    router.handle(NOTIFICATION.itemReasoningTextDelta, {
      threadId: 't1',
      itemId: 'i2',
      delta: '先看表头',
    });
    expect(ui).toEqual([
      {
        type: 'item-delta',
        threadId: 't1',
        itemId: 'i1',
        channel: 'agentMessage',
        delta: '好的，',
      },
      { type: 'item-delta', threadId: 't1', itemId: 'i2', channel: 'reasoning', delta: '先看表头' },
    ]);
    expect(store.readItemDigest('t1')).toHaveLength(0);
  });

  it('tokenUsage → 累加用量并触发预算闸门检查（Q11）', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    effects = [];
    router.handle(NOTIFICATION.threadTokenUsageUpdated, {
      threadId: 't1',
      turnId: 'turn1',
      tokenUsage: { total: { inputTokens: 100, outputTokens: 50 }, last: {} },
    });
    expect(store.threads.get('t1')?.token_input).toBe(100);
    expect(effects).toEqual([{ kind: 'budget-check', threadId: 't1' }]);
  });

  it('Goal 更新/清除同步预算投影并通知 UI', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    ui = [];
    effects = [];
    const goal = {
      threadId: 't1',
      objective: '完成发布',
      status: 'active' as const,
      tokenBudget: 12_000,
      tokensUsed: 800,
      timeUsedSeconds: 30,
      createdAt: 1,
      updatedAt: 2,
    };
    router.handle(NOTIFICATION.threadGoalUpdated, { threadId: 't1', goal });
    expect(store.threads.get('t1')?.budget_limit).toBe(12_000);
    expect(ui).toEqual([{ type: 'task-goal-changed', threadId: 't1', goal }]);
    expect(effects).toEqual([{ kind: 'budget-check', threadId: 't1' }]);

    router.handle(NOTIFICATION.threadGoalCleared, { threadId: 't1' });
    expect(store.threads.get('t1')?.budget_limit).toBeNull();
    expect(ui.at(-1)).toEqual({ type: 'task-goal-changed', threadId: 't1' });
  });

  it('归档 / 取消归档 / 删除', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    router.handle(NOTIFICATION.threadArchived, { threadId: 't1' });
    expect(store.threads.get('t1')?.derived_status).toBe('archived');
    router.handle(NOTIFICATION.threadUnarchived, { threadId: 't1' });
    expect(store.threads.get('t1')?.derived_status).toBe('idle');
    router.handle(NOTIFICATION.threadDeleted, { threadId: 't1' });
    expect(store.threads.get('t1')).toBeUndefined();
    expect(ui.at(-1)).toEqual({ type: 'task-removed', threadId: 't1' });
  });

  it('上下文超限：换成中文、告诉用户再发一条会先压缩，且不把 **Codex** 端给用户（K5）', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    router.handle(NOTIFICATION.turnCompleted, {
      threadId: 't1',
      turn: {
        id: 'turn-1',
        status: 'failed',
        error: {
          // 内核自己生成的原文（`protocol/src/error.rs`），我们在网关侧改不掉
          message:
            "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.",
          codexErrorInfo: 'contextWindowExceeded',
        },
      },
    });
    const failed = ui.find((e) => e.type === 'turn-completed' && e.status === 'failed') as {
      error?: { message: string };
    };
    // 告诉用户能在原任务里接着做：内核下一轮会先压缩（2026-10-06 真内核实测，见 events.ts）
    expect(failed.error?.message).toContain('会先压缩早期对话');
    expect(failed.error?.message).not.toContain('新建');
    expect(failed.error?.message).not.toContain('Codex');
  });

  it('认不出来的失败码原样透出 —— 编一句盖掉真实原因更糟（03 §8）', () => {
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't1' }) });
    router.handle(NOTIFICATION.turnCompleted, {
      threadId: 't1',
      turn: {
        id: 'turn-1',
        status: 'failed',
        error: { message: '上游返回了 402：余额不足', codexErrorInfo: 'somethingNewUpstream' },
      },
    });
    const failed = ui.find((e) => e.type === 'turn-completed' && e.status === 'failed') as {
      error?: { message: string };
    };
    expect(failed.error?.message).toBe('上游返回了 402：余额不足');
  });

  it('内核在重试 → 说出来。**不说的后果是十分钟空白**，而不是报错', () => {
    router.handle(NOTIFICATION.error, {
      threadId: 't1',
      turnId: 'turn-1',
      willRetry: true,
      error: { message: 'Reconnecting... 2/5' },
    });
    expect(ui).toEqual([
      { type: 'turn-retrying', threadId: 't1', turnId: 'turn-1', attempt: 2, maxAttempts: 5 },
    ]);
  });

  it('解不出次数就不显示次数 —— 编一个错的"2/5"比没有更糟', () => {
    // 内核的另一条分支发的是这句（`responses_retry.rs:84`），里面没有数字
    router.handle(NOTIFICATION.error, {
      threadId: 't1',
      turnId: 'turn-1',
      willRetry: true,
      error: { message: 'Reconnecting... waiting for network' },
    });
    expect(ui).toEqual([{ type: 'turn-retrying', threadId: 't1', turnId: 'turn-1' }]);
  });

  it('willRetry=false 不报 —— 回合的最终失败走 turn/completed，报两遍是两种说法', () => {
    router.handle(NOTIFICATION.error, {
      threadId: 't1',
      turnId: 'turn-1',
      willRetry: false,
      error: { message: '与模型服务的连接中断，重试多次仍未成功。' },
    });
    expect(ui).toEqual([]);
    // 也不该被当成"未识别通知"记进漂移表：它是我们认识且刻意不转发的
    expect(store.db.prepare('SELECT method FROM unknown_event').all()).toEqual([]);
  });

  it('内核 warning 要显示给用户 —— 「不落盘」不等于「不显示」', () => {
    router.handle(NOTIFICATION.warning, { message: '工作空间里有软链接指向外部目录' });
    expect(ui).toEqual([{ type: 'kernel-warning', text: '工作空间里有软链接指向外部目录' }]);
  });
});

describe('未识别通知（R2 漂移雷达）', () => {
  it('记形状（不记正文），但不把协议通知伪装成对话条目', () => {
    router.handle('item/brandNewKind', { threadId: 't1', text: '帮我分析鹏程公司的账款' });

    const rows = store.db.prepare('SELECT method, shape FROM unknown_event').all() as {
      method: string;
      shape: string;
    }[];
    expect(rows[0]?.method).toBe('item/brandNewKind');
    expect(rows[0]?.shape).toBe('text:string|threadId:string');
    expect(JSON.stringify(rows)).not.toContain('鹏程');
    expect(ui).toEqual([]);
  });

  it('thread/settings/updated 是已知状态通知，不进时间线也不记成协议漂移', () => {
    router.handle(NOTIFICATION.threadSettingsUpdated, {
      threadId: 't1',
      threadSettings: { model: 'test/model', approvalPolicy: 'on-request' },
    });

    const rows = store.db.prepare('SELECT method FROM unknown_event').all();
    expect(rows).toEqual([]);
    expect(ui).toEqual([]);
  });

  it('一条坏通知不该让整个事件流停下来', () => {
    // 缺 thread 字段
    expect(() => router.handle(NOTIFICATION.threadStarted, {})).not.toThrow();
    // params 不是对象
    expect(() => router.handle(NOTIFICATION.threadStatusChanged, null)).not.toThrow();
    // 之后仍能正常处理
    router.handle(NOTIFICATION.threadStarted, { thread: makeThread({ id: 't9' }) });
    expect(store.threads.get('t9')).toBeDefined();
  });

  it('订阅面覆盖 09 §3.4 表里的关键行', () => {
    const methods = router.methods();
    for (const required of [
      NOTIFICATION.threadStarted,
      NOTIFICATION.threadStatusChanged,
      NOTIFICATION.threadNameUpdated,
      NOTIFICATION.turnStarted,
      NOTIFICATION.turnCompleted,
      NOTIFICATION.turnPlanUpdated,
      NOTIFICATION.turnDiffUpdated,
      NOTIFICATION.itemStarted,
      NOTIFICATION.itemCompleted,
      NOTIFICATION.itemAgentMessageDelta,
      NOTIFICATION.threadQueueChanged,
      NOTIFICATION.threadGoalUpdated,
      NOTIFICATION.threadGoalCleared,
      NOTIFICATION.threadSettingsUpdated,
      NOTIFICATION.threadTokenUsageUpdated,
      NOTIFICATION.skillsChanged,
      NOTIFICATION.mcpServerStartupStatusUpdated,
      NOTIFICATION.projectChanged,
      NOTIFICATION.accountRateLimitsUpdated,
    ]) {
      expect(methods, `缺少订阅：${required}`).toContain(required);
    }
  });
});
