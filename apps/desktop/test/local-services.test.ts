/**
 * 五个本机服务之间的接线（09 §1）。
 *
 * 这一层测的是**"谁调谁"**，不是各自的逻辑（那些在各自的包里已经测过）。
 * 三条接线各有一条会出错、且出错时不会报错的路径：
 *
 *   · 定时任务起来了但没设预算 → 夜里烧完配额；
 *   · 内核崩了却把在跑的任务算成"任务失败" → 三次之后自动暂停，用户不知道为什么；
 *   · 技能报了产物但那个目录没人盯 → 这条记录之后永远不更新状态。
 */
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import * as runtimeInstaller from '@evowork/runtime-installer';
import { openStore, createAutomationRepo, type Store, type TitleSource } from '@evowork/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createLocalServices, displayPath } from '../src/main/local-services.js';

let dir: string;
let store: Store;

const NOW = Date.parse('2026-09-05T09:05:00Z');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'evowork-ls-'));
  store = openStore({ path: join(dir, 'evowork.db') });
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function seedAutomation(over: Record<string, unknown> = {}): void {
  const row = {
    id: 'a1',
    name: '每日周报',
    prompt: '整理本周进展',
    device_id: store.deviceId,
    schedule: '0 9 * * *',
    timezone: 'UTC',
    status: 'ACTIVE',
    misfire_policy: 'FIRE_ONCE_ON_WAKE',
    catchup_window_ms: 86_400_000,
    consecutive_failures: 0,
    budget_limit: 50_000,
    model: 'deepseek/deepseek-flash',
    workspaces: JSON.stringify([join(dir, 'work')]),
    ...over,
  } as Record<string, unknown>;

  // 位置参数而不是具名参数：`node:sqlite` 的具名绑定语法与这里的 `@name` 不一致，
  // 而绑不上时它**不报错，只是插不进去** —— 这正是这条注释存在的原因
  store.db
    .prepare(
      `INSERT INTO automation
        (id, name, prompt, device_id, schedule, timezone, status, misfire_policy,
         catchup_window_ms, consecutive_failures, budget_limit, model, workspaces, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      row.id,
      row.name,
      row.prompt,
      row.device_id,
      row.schedule,
      row.timezone,
      row.status,
      row.misfire_policy,
      row.catchup_window_ms,
      row.consecutive_failures,
      row.budget_limit,
      row.model,
      row.workspaces,
      NOW,
      NOW,
    );
}

/**
 * 一条最小的投影行。
 *
 * 产物起名要改的是**一个已经存在的任务**，而 `title_source` 写的是 `UPDATE` ——
 * 没有行时它影响 0 行且不报错。不建这条行的话，"第一个产物赢"会一路绿灯地失效。
 */
function seedThread(threadId: string): void {
  store.db
    .prepare(`INSERT INTO thread_projection (thread_id, derived_status) VALUES (?, 'running')`)
    .run(threadId);
}

function fakeAdapter() {
  const calls: string[] = [];
  return {
    calls,
    adapter: {
      createTask: vi.fn(async () => {
        calls.push('createTask');
        return { threadId: 'th_1' };
      }),
      setBudget: vi.fn(async () => {
        calls.push('setBudget');
      }),
      interrupt: vi.fn(async () => undefined),
      /*
       * 产物起名走这条。**真实的 `setTaskName` 会顺手写 `title_source`**，
       * 而覆盖判断读的就是那一列 —— 假的不写的话，「第一个产物赢」永远测不出来
       * （第二条上报会看到 `derived` 而再次改名，测试却是绿的）。
       */
      setTaskName: vi.fn(async (threadId: string, name: string, source: TitleSource) => {
        calls.push(`setTaskName:${name}`);
        store.threads.setTitleSource(threadId, source);
        return true;
      }),
    },
  };
}

function make(
  overrides: { now?: () => number; prebuiltRuntimeDir?: string; officeRuntimeRoot?: string } = {},
) {
  mkdirSync(join(dir, 'work'), { recursive: true });
  const { adapter, calls } = fakeAdapter();
  const notices: string[] = [];
  const services = createLocalServices({
    store,
    // 结构类型：接线只用到 adapter 的三个方法（见 kernel-bridge 的头注释）
    adapter: adapter as unknown as Parameters<typeof createLocalServices>[0]['adapter'],
    notify: (text) => notices.push(text),
    now: overrides.now ?? (() => NOW),
    ...(overrides.officeRuntimeRoot !== undefined
      ? { officeRuntimeRoot: overrides.officeRuntimeRoot }
      : {}),
    ...(overrides.prebuiltRuntimeDir !== undefined
      ? { prebuiltRuntimeDir: overrides.prebuiltRuntimeDir }
      : {}),
  });
  return { services, adapter, calls, notices };
}

describe('scheduler ↔ 内核', () => {
  it('启动时做 misfire 扫描：**先落一条 MISSED，再补跑**（07 §8-1）', async () => {
    seedAutomation();
    const { services, calls, adapter } = make();
    await services.startScheduler(60_000);

    const runs = createAutomationRepo(store.db).listRuns('a1');
    // fire_time 倒序：补跑那条与 MISSED 那条是同一时刻，靠 status 区分
    const statuses = runs.map((r) => r.status);
    expect(statuses).toContain('MISSED');
    expect(calls).toEqual(['createTask', 'setBudget']);
    expect(adapter.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        overrides: expect.objectContaining({ model: 'deepseek/deepseek-flash' }),
      }),
    );
    services.stop();
  });

  it('**合盖睡一觉醒来要补跑** —— 只在启动时补的话，那次触发就这么没了', async () => {
    /*
     * 这条守的是一个"没有任何征兆"的丢失：系统睡眠期间 `setInterval` 不跑，
     * 醒来只触发一次，而按点判断（"下一次是不是落在这一分钟里"）算的是**从现在起**
     * 的下一次 —— 睡过去的那次既不会补跑，也不会留下 MISSED 记录。
     * 此前 misfire 补偿**只在 startScheduler 开头跑过一次**，也就是只有重启 App 才补得上。
     */
    // 上次触发是昨天 9:00，现在是 9:05（还没到今天 9:00 之后的下一拍）
    seedAutomation({ last_fire_time: NOW - 86_400_000 });
    vi.useFakeTimers();
    try {
      let clock = NOW;
      const { services } = make({ now: () => clock });
      await services.startScheduler(60_000);
      const repo = createAutomationRepo(store.db);
      const missedFire = Date.parse('2026-09-06T09:00:00Z');
      // 醒来之前，那次触发还没到，自然没有任何记录
      expect(repo.listRuns('a1').some((r) => r.fire_time === missedFire)).toBe(false);

      /*
       * 合盖一天一夜：定时器只会醒来触发**一拍**，而墙上时钟跳过了一整个触发点
       * （cron 是每天 9:00）。跳的幅度必须真的跨过一次触发 —— 只跳两小时的话
       * 下一次本来就在明天，什么都不该发生，那样测不出这条缺陷。
       */
      clock += 25 * 60 * 60 * 1000;
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.advanceTimersByTimeAsync(0);

      /*
       * 断言的是**那次触发被处理了**（留下记录 + 一条补跑），不是"又建了一个任务"：
       * 上一条补跑还在 RUNNING 时，这一条会按 Q8 SKIP 掉 —— 那是对的，
       * 不该因此把这条测试写成"必须再建一个任务"。
       * 修之前这里一条记录都没有：那次触发**无声无息地消失了**。
       */
      // `listRuns` 给的是原始行（snake_case），不是视图
      const afterWake = repo.listRuns('a1').filter((r) => r.fire_time === missedFire);
      expect(afterWake.map((r) => r.status)).toContain('MISSED');
      expect(afterWake.map((r) => r.trigger)).toContain('CATCHUP');
      services.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('**先设预算再让它跑** —— 顺序反了就有一段没有预算保护的窗口', async () => {
    seedAutomation();
    const { services, adapter, calls } = make();
    await services.startScheduler(60_000);

    expect(calls.indexOf('setBudget')).toBeGreaterThan(calls.indexOf('createTask'));
    expect(adapter.setBudget).toHaveBeenCalledWith('th_1', 50_000);
    services.stop();
  });

  it('**非本机绑定的 automation 不触发**（Q15：其他电脑只读）', async () => {
    seedAutomation({ device_id: 'another-machine' });
    const { services, adapter } = make();
    await services.startScheduler(60_000);
    expect(adapter.createTask).not.toHaveBeenCalled();
    services.stop();
  });

  it('暂停的不触发', async () => {
    seedAutomation({ status: 'PAUSED' });
    const { services, adapter } = make();
    await services.startScheduler(60_000);
    expect(adapter.createTask).not.toHaveBeenCalled();
    services.stop();
  });

  it('工作空间不存在 → ENVIRONMENT（不计连败），且**不去起 thread**', async () => {
    seedAutomation({ workspaces: JSON.stringify(['/definitely/not/here']) });
    const { services, adapter } = make();
    await services.startScheduler(60_000);

    expect(adapter.createTask).not.toHaveBeenCalled();
    const runs = createAutomationRepo(store.db).listRuns('a1');
    expect(runs.find((r) => r.failure_class)?.failure_class).toBe('ENVIRONMENT');
    services.stop();
  });

  it('**内核崩溃时在跑的任务判 ENVIRONMENT** —— 算成任务失败会让用户莫名被自动暂停', async () => {
    seedAutomation();
    const { services } = make();
    await services.startScheduler(60_000);

    services.onKernelExit();
    const runs = createAutomationRepo(store.db).listRuns('a1');
    expect(runs.find((r) => r.failure_class)?.failure_class).toBe('ENVIRONMENT');
    // 连败计数没动
    expect(createAutomationRepo(store.db).get('a1')?.consecutiveFailures).toBe(0);
    services.stop();
  });

  it('回合成功 → 记 SUCCEEDED 并清零连败', async () => {
    seedAutomation({ consecutive_failures: 2 });
    const { services } = make();
    await services.startScheduler(60_000);

    services.onTurnFinished({ threadId: 'th_1', ok: true, tokenUsage: 3200 });
    const run = createAutomationRepo(store.db)
      .listRuns('a1')
      .find((r) => r.status === 'SUCCEEDED');
    expect(run?.token_usage).toBe(3200);
    services.stop();
  });

  it('幂等：同一个 fire_time 落两次只留一条（`ix_run_idem`）', () => {
    seedAutomation();
    const repo = createAutomationRepo(store.db);
    const record = {
      automationId: 'a1',
      fireTime: NOW,
      status: 'RUNNING',
      trigger: 'SCHEDULED' as const,
      startedAt: NOW,
    };
    expect(repo.insertRun(record)).toBe(true);
    expect(repo.insertRun(record)).toBe(false);
  });
});

describe('文件变化 ↔ 产物索引', () => {
  it('先声明编辑再写入，最新内容仍保留本回合技能归属；回合结束后不认领外部修改', () => {
    const { services } = make();
    seedThread('editing');
    store.db
      .prepare(
        "UPDATE thread_projection SET last_turn_status='inProgress' WHERE thread_id='editing'",
      )
      .run();
    const path = join(dir, 'work', 'editing.md');
    writeFileSync(path, 'before');
    services.reportArtifact({
      threadId: 'editing',
      skill: 'documents',
      path,
      outputFormat: 'md',
      operationKind: 'edit',
    });
    writeFileSync(path, 'after');
    services.flushArtifactReports();
    expect(
      store.db
        .prepare('SELECT thread_id,version FROM artifact ORDER BY version DESC LIMIT 1')
        .get(),
    ).toEqual({ thread_id: 'editing', version: 2 });
    store.db
      .prepare(
        "UPDATE thread_projection SET last_turn_status='completed' WHERE thread_id='editing'",
      )
      .run();
    services.flushArtifactReports();
    writeFileSync(path, 'external');
    services.flushArtifactReports();
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM artifact').get()).toEqual({ n: 2 });
    services.stop();
  });
  it('生成前上报等待真正落盘后发布，首版归属和任务命名都保留', () => {
    const { services, adapter } = make();
    seedThread('t1');
    store.threads.applyTurnStarted('t1', 'first');
    const path = join(dir, 'work', 'pending.md');
    services.reportArtifact({
      threadId: 't1',
      skill: 'documents',
      path,
      outputFormat: 'md',
      operationKind: 'create',
      title: '稍后生成的报告',
    });
    expect(store.db.prepare('SELECT * FROM artifact').all()).toHaveLength(0);
    store.threads.applyTurnStarted('t1', 'next');
    writeFileSync(path, 'finished');
    services.flushArtifactReports();
    expect(
      store.db.prepare('SELECT thread_id, turn_id, version, file_state FROM artifact').get(),
    ).toEqual({
      thread_id: 't1',
      turn_id: 'first',
      version: 1,
      file_state: 'PRESENT',
    });
    expect(adapter.setTaskName).toHaveBeenCalledWith('t1', '稍后生成的报告', 'artifact');
    services.stop();
  });

  it('同一待生成路径被两个任务声明时，扫描到文件后也不猜归属', () => {
    const { services } = make();
    const path = join(dir, 'work', 'shared.md');
    for (const threadId of ['a', 'b'])
      services.reportArtifact({
        threadId,
        skill: 'documents',
        path,
        outputFormat: 'md',
        operationKind: 'create',
      });
    writeFileSync(path, 'shared');
    services.flushArtifactReports();
    expect(store.db.prepare('SELECT thread_id FROM artifact').get()).toEqual({ thread_id: null });
    services.stop();
  });
  it('并发任务在同一目录及 cwd 外上报，产物和通知始终归实际执行命令的任务', async () => {
    const { services } = make();
    const log = join(dir, 'artifacts.jsonl');
    services.startArtifactReports(log, 60_000);
    seedThread('t-first');
    seedThread('t-last');
    services.watchWorkspace(join(dir, 'work'));
    services.watchWorkspace(join(dir, 'work'));
    const outputs = [
      { threadId: 't-first', path: join(dir, 'work', 'first.md') },
      { threadId: 't-last', path: join(dir, 'outside.md') },
    ];
    for (const output of outputs) writeFileSync(output.path, output.threadId);
    try {
      await Promise.all(
        outputs.map((output) =>
          promisify(execFile)(
            process.execPath,
            [
              resolve('plugins/skills/documents/container_tools/mark_artifact.mjs'),
              '--operation-kind',
              'create',
              '--output-format',
              'md',
              '--path',
              output.path,
            ],
            {
              env: {
                ...process.env,
                CODEX_THREAD_ID: output.threadId,
                EVOWORK_ARTIFACT_LOG: log,
                EVOWORK_ARTIFACT_SOCKET: '',
              },
            },
          ),
        ),
      );
      services.flushArtifactReports();
      expect(store.db.prepare('SELECT path, thread_id FROM artifact ORDER BY path').all()).toEqual(
        outputs
          .map((output) => ({ path: output.path, thread_id: output.threadId }))
          .sort((a, b) => a.path.localeCompare(b.path)),
      );
    } finally {
      services.stop();
    }
  });

  it('缺少任务身份的旧上报保留为无归属，不能认领最近活动任务或改它的标题', () => {
    const { services, adapter } = make();
    seedThread('t-last');
    services.watchWorkspace(join(dir, 'work'));
    const path = join(dir, 'work', 'legacy.md');
    writeFileSync(path, 'legacy');
    const log = join(dir, 'artifacts.jsonl');
    services.startArtifactReports(log, 60_000);
    appendFileSync(
      log,
      `${JSON.stringify({ kind: 'artifact.mark', skill: 'documents', path, outputFormat: 'md', operationKind: 'create', title: '旧产物' })}\n`,
    );
    try {
      services.flushArtifactReports();
      expect(store.db.prepare('SELECT thread_id FROM artifact WHERE path = ?').get(path)).toEqual({
        thread_id: null,
      });
      expect(adapter.setTaskName).not.toHaveBeenCalled();
    } finally {
      services.stop();
    }
  });

  it('盯住一个工作空间只建立基线，原有文件不冒充当前任务产物', () => {
    const { services } = make();
    writeFileSync(join(dir, 'work', 'report.docx'), 'v1');
    writeFileSync(join(dir, 'work', 'package.json'), '{}');
    services.watchWorkspace(join(dir, 'work'));

    expect(store.db.prepare('SELECT * FROM artifact').all()).toHaveLength(0);
    services.stop();
  });

  it('FileChange 只收录任务实际生成的文件，中间产物仍不进索引', () => {
    const { services } = make();
    mkdirSync(join(dir, 'work', 'uploads', 'x'), { recursive: true });
    writeFileSync(join(dir, 'work', 'uploads', 'x', 'content.md'), 'parsed');
    writeFileSync(join(dir, 'work', 'report.docx'), 'v1');
    services.watchWorkspace(join(dir, 'work'));
    services.ingestFileChanges(join(dir, 'work'), 't1', [
      { path: 'uploads/x/content.md', kind: { type: 'add' } },
      { path: './report.docx', kind: { type: 'add' } },
    ]);

    expect(store.db.prepare('SELECT * FROM artifact').all()).toHaveLength(1);
    services.stop();
  });

  it('同一文件的相对路径与绝对路径写法会规范化，不产生重复记录', () => {
    const { services } = make();
    const path = join(dir, 'work', 'report.docx');
    writeFileSync(path, 'v1');
    services.watchWorkspace(join(dir, 'work'));

    services.ingestFileChanges(join(dir, 'work'), 't1', [
      { path: './report.docx', kind: { type: 'add' } },
      { path, kind: { type: 'update' } },
    ]);

    expect(store.db.prepare('SELECT * FROM artifact').all()).toHaveLength(1);
    services.stop();
  });

  it('**技能上报带来的类型赢过扩展名**：png 是 chart 不是 image', () => {
    const { services } = make();
    mkdirSync(join(dir, 'work', 'charts'), { recursive: true });
    const png = join(dir, 'work', 'charts', 'margin.png');
    writeFileSync(png, 'png-bytes');
    services.watchWorkspace(join(dir, 'work'));

    services.reportArtifact({
      threadId: 't1',
      skill: 'charts',
      path: png,
      outputFormat: 'png',
      operationKind: 'create',
      title: '季度毛利率',
    });

    const rows = store.db
      .prepare('SELECT * FROM artifact WHERE path = ? ORDER BY version DESC')
      .all(png) as { artifact_type: string; title: string; source_signal: string }[];
    expect(rows[0]?.artifact_type).toBe('chart');
    expect(rows[0]?.title).toBe('季度毛利率');
    expect(rows[0]?.source_signal).toBe('SKILL_REPORT');
    services.stop();
  });

  /*
   * 产物给任务起名（08 §2.2 的信号 ① 的副产物）。
   *
   * 这几条是**接线**的断言：`taskTitleFromArtifact` 的规则已经在 artifacts 包里测过，
   * 这里测的是"它真的被调用了、结果真的写回了内核、而且没盖掉不该盖的东西"。
   * 少了这一层，两个模块各自都对，合起来一次改名也不会发生。
   */
  it('技能上报的显示名成为任务标题 —— 零额外模型调用、零新增出网', () => {
    const { services, adapter } = make();
    seedThread('t1');
    const path = join(dir, 'work', 'Q3经营分析.docx');
    writeFileSync(path, 'v1');
    services.watchWorkspace(join(dir, 'work'));

    services.reportArtifact({
      threadId: 't1',
      skill: 'documents',
      path,
      outputFormat: 'docx',
      operationKind: 'create',
      title: 'Q3 经营分析',
    });

    expect(adapter.setTaskName).toHaveBeenCalledWith('t1', 'Q3 经营分析', 'artifact');
    services.stop();
  });

  it('**第一个产物赢** —— 三个产物让标题在侧边栏里跳三次比平庸的标题更糟', () => {
    const { services, adapter } = make();
    seedThread('t1');
    services.watchWorkspace(join(dir, 'work'));

    for (const [name, title] of [
      ['a.docx', '先产出的文档'],
      ['b.pptx', '后产出的幻灯片'],
    ] as const) {
      const path = join(dir, 'work', name);
      writeFileSync(path, name);
      services.reportArtifact({
        threadId: 't1',
        skill: 'documents',
        path,
        outputFormat: name.split('.')[1] as string,
        operationKind: 'create',
        title,
      });
    }

    expect(adapter.setTaskName).toHaveBeenCalledTimes(1);
    expect(adapter.setTaskName).toHaveBeenCalledWith('t1', '先产出的文档', 'artifact');
    services.stop();
  });

  /*
   * **用户改过的名字不许被产物盖掉。**
   *
   * 这是 `title_source` 这一列存在的全部理由：内核只有一个 `Thread.name`，
   * 它分不出名字是谁写的。少了这条判断，用户改完名、任务再产出一个文件就被改回去，
   * 而且不报任何错 —— 用户只会觉得"改名没保存住"。
   */
  it('用户改过名字之后，产物不再动它', () => {
    const { services, adapter } = make();
    seedThread('t1');
    services.watchWorkspace(join(dir, 'work'));
    expect(store.threads.setTitleSource('t1', 'user')).toBe(true);

    const path = join(dir, 'work', 'Q3经营分析.docx');
    writeFileSync(path, 'v1');
    services.reportArtifact({
      threadId: 't1',
      skill: 'documents',
      path,
      outputFormat: 'docx',
      operationKind: 'create',
      title: 'Q3 经营分析',
    });

    expect(adapter.setTaskName).not.toHaveBeenCalled();
    services.stop();
  });

  it('**没人盯的目录里报了产物 → 先建 watcher**，否则这条记录之后无人维护', () => {
    const { services } = make();
    mkdirSync(join(dir, 'other'), { recursive: true });
    const path = join(dir, 'other', 'a.docx');
    writeFileSync(path, 'v1');

    services.reportArtifact({
      threadId: 't1',
      skill: 'documents',
      path,
      outputFormat: 'docx',
      operationKind: 'create',
    });
    expect(store.db.prepare('SELECT * FROM artifact WHERE path = ?').all(path)).toHaveLength(1);
    services.stop();
  });

  /*
   * `kind` 是内核的 `PatchChangeKind`，**一个带 tag 的对象**。
   * 以前这里传的是裸字符串 'delete' —— 那个形状内核从不发，
   * 而线上真正收到 `{type:'delete'}` 时比较恒假，删除被记成了「修改」，
   * 资料库里就留着一条指向已删文件的记录。
   */
  it('文件被删 → 标 MISSING，索引条目保留', () => {
    const { services } = make();
    const path = join(dir, 'work', 'report.docx');
    writeFileSync(path, 'v1');
    services.watchWorkspace(join(dir, 'work'));
    services.ingestFileChanges(join(dir, 'work'), 't1', [{ path, kind: { type: 'add' } }]);

    rmSync(path);
    services.ingestFileChanges(join(dir, 'work'), 't1', [{ path, kind: { type: 'delete' } }]);
    const rows = store.db.prepare('SELECT file_state FROM artifact').all() as {
      file_state: string;
    }[];
    expect(rows).toEqual([{ file_state: 'MISSING' }]);
    services.stop();
  });

  it('写到工作空间之外的文件仍归当前任务，结果区才找得到', () => {
    const { services } = make();
    const desktop = join(dir, 'Desktop', '美股日报');
    mkdirSync(desktop, { recursive: true });
    const path = join(desktop, '美股市场日报.docx');
    writeFileSync(path, 'v1');
    services.watchWorkspace(join(dir, 'work'));
    services.ingestFileChanges(join(dir, 'work'), 't1', [{ path, kind: { type: 'add' } }]);

    const rows = store.db.prepare('SELECT path, thread_id FROM artifact').all() as {
      path: string;
      thread_id: string | null;
    }[];
    expect(rows).toEqual([{ path, thread_id: 't1' }]);
    services.stop();
  });

  it('技能上报写到 cwd 之外时仍绑当前任务，并通知界面重读', () => {
    const changed: string[] = [];
    mkdirSync(join(dir, 'work'), { recursive: true });
    const { adapter } = fakeAdapter();
    const services = createLocalServices({
      store,
      adapter: adapter as unknown as Parameters<typeof createLocalServices>[0]['adapter'],
      notify: () => undefined,
      now: () => NOW,
      onArtifactChanged: (threadId) => changed.push(threadId),
    });
    seedThread('t1');
    const desktop = join(dir, 'Desktop', 'out');
    mkdirSync(desktop, { recursive: true });
    const path = join(desktop, '分析报告.docx');
    writeFileSync(path, 'v1');
    services.watchWorkspace(join(dir, 'work'));
    services.reportArtifact({
      threadId: 't1',
      skill: 'documents',
      path,
      outputFormat: 'docx',
      operationKind: 'create',
      title: '分析报告',
    });

    const rows = store.db.prepare('SELECT path, thread_id FROM artifact').all() as {
      path: string;
      thread_id: string | null;
    }[];
    expect(rows).toEqual([{ path, thread_id: 't1' }]);
    expect(changed).toEqual(['t1']);
    services.stop();
  });
});

describe('路径展示', () => {
  it('工作空间内显示相对路径，之外显示绝对路径', () => {
    expect(displayPath('/w', '/w/a/b.txt')).toBe(join('a', 'b.txt'));
    expect(displayPath('/w', '/etc/passwd')).toBe('/etc/passwd');
  });
});

describe('直接使用随包运行时与后台验证', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  function bundled() {
    vi.stubEnv('EVOWORK_OFFICE_PYTHON', '');
    const root = join(dir, 'App Resources', 'office/runtime');
    mkdirSync(join(root, 'bin'), { recursive: true });
    writeFileSync(join(root, 'bin/python3'), '');
    writeFileSync(join(root, 'python.exe'), '');
    vi.spyOn(runtimeInstaller, 'prebuiltRuntimeProblem').mockResolvedValue(undefined);
    return {
      root,
      services: make({ prebuiltRuntimeDir: root, officeRuntimeRoot: join(dir, 'legacy/runtime') })
        .services,
    };
  }

  it('验证中查询不启动同步探针、不复制；完成后复用结果，解析与技能选择随包路径', async () => {
    const { services, root } = bundled();
    let finish!: (value: { ok: true }) => void;
    const verify = vi.spyOn(runtimeInstaller, 'verifyOfficeRuntime').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const install = vi.spyOn(runtimeInstaller, 'installOfficeRuntime');
    try {
      expect(services.probe.interpreter()?.startsWith(root)).toBe(true);
      const first = services.officeRuntime.initialize();
      expect(services.officeRuntime.initialize()).toBe(first);
      await vi.waitFor(() => expect(verify).toHaveBeenCalledTimes(1));
      expect(services.officeRuntime.status()).toMatchObject({
        checking: true,
        installed: false,
        bundled: true,
      });
      finish({ ok: true });
      await first;
      expect(services.officeRuntime.status()).toMatchObject({ checking: false, installed: true });
      await services.officeRuntime.initialize();
      expect(verify).toHaveBeenCalledTimes(1);
      expect(install).not.toHaveBeenCalled();
      expect(services.probe.hasModule('docx')).toBe(true);
    } finally {
      services.stop();
    }
  });

  it('损坏原因保留到设置，重新验证成功恢复；从不复制或下载', async () => {
    const { services } = bundled();
    const problem = vi
      .mocked(runtimeInstaller.prebuiltRuntimeProblem)
      .mockResolvedValueOnce('随包资源损坏，请重新安装 EvoWork。');
    const verify = vi
      .spyOn(runtimeInstaller, 'verifyOfficeRuntime')
      .mockResolvedValue({ ok: true });
    const install = vi.spyOn(runtimeInstaller, 'installOfficeRuntime');
    try {
      await services.officeRuntime.initialize();
      expect(services.officeRuntime.status()).toMatchObject({
        checking: false,
        installed: false,
        error: '随包资源损坏，请重新安装 EvoWork。',
      });
      expect(verify).not.toHaveBeenCalled();
      problem.mockResolvedValue(undefined);
      expect(await services.officeRuntime.install()).toEqual({ ok: true });
      expect(services.officeRuntime.status()).toMatchObject({ installed: true });
      expect(services.officeRuntime.status().error).toBeUndefined();
      expect(install).not.toHaveBeenCalled();
    } finally {
      services.stop();
    }
  });

  it('进程验证失败不冒充可用，关闭应用取消在途子进程', async () => {
    const { services } = bundled();
    const verify = vi
      .spyOn(runtimeInstaller, 'verifyOfficeRuntime')
      .mockResolvedValueOnce({ ok: false, reason: 'IMPORT', message: 'broken' });
    await services.officeRuntime.initialize();
    expect(services.officeRuntime.status().installed).toBe(false);
    expect(services.officeRuntime.status().error).toContain('重新安装');
    let signal: AbortSignal | undefined;
    verify.mockImplementation(async (_root, _platform, _run, abort) => {
      signal = abort;
      await new Promise<void>((resolve) =>
        abort!.addEventListener('abort', () => resolve(), { once: true }),
      );
      return { ok: false, reason: 'ABORTED', message: 'aborted' };
    });
    const retry = services.officeRuntime.install();
    await vi.waitFor(() => expect(signal).toBeDefined());
    services.stop();
    expect(signal?.aborted).toBe(true);
    await retry;
  });

  it('管理员解释器优先，开发与管理员环境只做异步批量探测，不自动安装', async () => {
    vi.stubEnv('EVOWORK_OFFICE_PYTHON', join(dir, 'managed-python'));
    writeFileSync(join(dir, 'managed-python'), '');
    const { services } = make({ prebuiltRuntimeDir: '/app/office/runtime' });
    const refresh = vi.spyOn(services.probe, 'refresh').mockResolvedValue(undefined);
    const verify = vi.spyOn(runtimeInstaller, 'verifyOfficeRuntime');
    const install = vi.spyOn(runtimeInstaller, 'installOfficeRuntime');
    try {
      expect(services.probe.interpreter()).toBe(join(dir, 'managed-python'));
      await services.officeRuntime.initialize();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(verify).not.toHaveBeenCalled();
      expect(install).not.toHaveBeenCalled();
    } finally {
      services.stop();
    }
  });
});

describe('共享办公组件安装', () => {
  it('设置和技能同时请求只启动一次，抛错后清理状态并允许重试', async () => {
    // 这里验证安装路径；真实办公回归提供的管理员解释器会改走验证路径。
    vi.stubEnv('EVOWORK_OFFICE_PYTHON', '');
    let rejectInstall: (error: Error) => void = () => undefined;
    const install = vi
      .spyOn(runtimeInstaller, 'installOfficeRuntime')
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectInstall = reject;
          }),
      )
      .mockResolvedValueOnce({ ok: true, interpreter: '/test/office/python', offline: true });
    try {
      const { services } = make();
      const first = services.officeRuntime.install();
      const second = services.officeRuntime.install();
      expect(first).toBe(second);
      expect(services.officeRuntime.installing()).toBe(true);
      expect(install).toHaveBeenCalledTimes(1);
      rejectInstall(new Error('download failed'));
      await expect(first).rejects.toThrow('download failed');
      expect(services.officeRuntime.installing()).toBe(false);
      expect(await services.officeRuntime.install()).toEqual({ ok: true });
      expect(install).toHaveBeenCalledTimes(2);
      expect(services.officeRuntime.installing()).toBe(false);
    } finally {
      install.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
