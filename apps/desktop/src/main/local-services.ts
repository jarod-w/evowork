/**
 * 把五个本机服务接到一起（09 §1）。
 *
 * `service-host.ts` 负责"起内核、推事件给 UI"；这个文件负责**它们之间的接线**：
 *
 * ```
 * scheduler ──startRun──▶ kernel-adapter ──创建 thread──▶ 内核
 *     ▲                        │
 *     └──onTurnFinished────────┘        （失败分类 → 连败计数 → 自动暂停）
 *
 * 文件变化 ──▶ artifact watcher ──▶ 产物索引 ──▶ 结果区
 * 技能上报 ──┘                          （信号 ① 带类型，扩展名推不出来）
 * ```
 *
 * ## 为什么单独一个文件
 *
 * 这些接线**没有一行是协议**，全是"谁调谁"。混进 `service-host.ts` 会让那个文件
 * 同时承担"起进程"与"编排"两件事，而它们的失败方式完全不同：
 * 起进程失败要中止启动，编排出错只该让某一个功能不可用。
 */
import { createArtifactFileIO } from './artifact-files.js';
import type { TaskEnvironments } from './task-environments.js';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';

import {
  createArtifactWatcher,
  createPollingFileSystem,
  taskTitleFromArtifact,
  type ArtifactRecord,
  type IndexPort,
} from '@evowork/artifacts';
import type { Adapter } from '@evowork/kernel-adapter';
import { fileChangeKind } from '@evowork/protocol';
import type { Logger } from '@evowork/logging';
import { createRuntimeProbe } from '@evowork/ingest';
import { RUNTIME_TIERS } from '@evowork/ingest/runtime.js';
import {
  installOfficeRuntime,
  prebuiltRuntimeProblem,
  verifyOfficeRuntime,
  PHASE_LABEL,
  runtimeStampStatus,
  totalDownloadBytes,
  TRIPLE_BY_PLATFORM,
} from '@evowork/runtime-installer';
import { createKernelBridge, createScheduler, type AutomationDefinition } from '@evowork/scheduler';
import {
  canOverrideTitle,
  createArtifactRepo,
  createAutomationRepo,
  type ArtifactRow,
  type Store,
} from '@evowork/store';

import type {
  RuntimeInstallResultView,
  RuntimeProgressView,
  RuntimeStatusView,
} from '../shared/ipc.js';

export interface LocalServicesOptions {
  readonly environments?: TaskEnvironments | undefined;
  readonly store: Store;
  readonly adapter: Adapter;
  readonly notify: (text: string) => void;
  readonly logger?: Logger | undefined;
  /**
   * 办公扩展安装进度往哪儿推（08 §4）。宿主把它接到 `runtimeProgress` 频道上。
   *
   * 与 `notify` 分开：notice 是一条会消失的提示，而安装进度要在**同一个位置**
   * 连续更新几分钟。混用的话界面上会堆出几十条"正在下载 3%…4%…"。
   */
  readonly onRuntimeProgress?: ((progress: RuntimeProgressView) => void) | undefined;
  /** 产物真正入库后通知宿主刷新该任务的结果区。 */
  readonly onArtifactChanged?: ((threadId: string) => void) | undefined;
  readonly now?: (() => number) | undefined;
  /**
   * 随基础包带的 Noto Sans SC。有这份，安装就不再去 GitHub 拉字体。
   */
  readonly bundledFontPath?: string | undefined;
  /** 构建时已装好依赖的随包办公运行时。 */
  readonly prebuiltRuntimeDir?: string | undefined;
  readonly officeRuntimeRoot?: string | undefined;
  readonly officeCacheDirectory?: string | undefined;
  readonly isModelAvailable?: ((modelId: string) => Promise<boolean>) | undefined;
}

/** 产物索引的 `IndexPort` 由 store 的 repo 实现 —— 两边的形状本来就一样。 */
function toIndexPort(repo: ReturnType<typeof createArtifactRepo>): IndexPort {
  return {
    latestFor: (path) => repo.latestFor(path) as ArtifactRecord | undefined,
    insert: (record) => repo.insert(record as unknown as ArtifactRow),
    update: (record) => repo.update(record as unknown as ArtifactRow),
    listPresent: (root) => repo.listPresent(root) as unknown as readonly ArtifactRecord[],
    setFileState: (id, state, path) => repo.setFileState(id, state, path),
  };
}

export function createLocalServices(options: LocalServicesOptions) {
  const now = options.now ?? (() => Date.now());
  const automations = createAutomationRepo(options.store.db);
  const artifacts = createArtifactRepo(options.store.db);
  const officeModules = RUNTIME_TIERS.office.probeModules;
  const bundled =
    options.prebuiltRuntimeDir !== undefined && !process.env.EVOWORK_OFFICE_PYTHON?.trim();
  const runtimeRoot = bundled ? options.prebuiltRuntimeDir : options.officeRuntimeRoot;
  const probe = createRuntimeProbe({ runtimeRoot, cachedModules: officeModules });

  /* ── scheduler ↔ 内核 ───────────────────────────────────────── */

  const bridge = createKernelBridge({
    runner: options.adapter,
    ...(options.environments
      ? {
          resolveEnvironment: async (automation: AutomationDefinition, fireTime: number) => {
            const environment = automation.workspaces[0]
              ? {
                  cwd: await options.environments!.validate(automation.workspaces[0]),
                  projectId: null,
                  managed: false,
                }
              : await options.environments!.prepare(`automation-${automation.id}-${fireTime}`);
            return {
              cwd: environment.cwd,
              onCreated: (threadId: string) => options.environments!.bind(threadId, environment),
            };
          },
        }
      : {}),
    store: {
      insertRun: (record) => automations.insertRun(record),
      finishRun: (input) => automations.finishRun(input),
      updateAutomation: (id, patch) => automations.updateAutomation(id, patch),
      listActive: (deviceId) => automations.listActive(deviceId) as readonly AutomationDefinition[],
      get: (id) => automations.get(id) as AutomationDefinition | undefined,
    },
    deviceId: options.store.deviceId,
    notify: options.notify,
    now,
    workspaceExists: (path) => existsSync(path),
    ...(options.isModelAvailable ? { isModelAvailable: options.isModelAvailable } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
  });

  const scheduler = createScheduler(bridge.ports);
  let tick: ReturnType<typeof setInterval> | undefined;

  /* ── 文件变化 ↔ 产物索引 ─────────────────────────────────────── */

  const index = toIndexPort(artifacts);
  const artifactFiles = createArtifactFileIO();
  const hashFile = artifactFiles.stat;
  const fs = createPollingFileSystem({
    ...artifactFiles,
    onError: () =>
      options.logger?.warn('artifacts.scan.failed', { reason: 'FILESYSTEM_UNAVAILABLE' }),
  });

  const watchers = new Map<string, ReturnType<typeof createArtifactWatcher>>();
  let artifactSeq = 0;
  let artifactReportLog: string | undefined;
  let artifactReportOffset = 0;
  let artifactReportTimer: ReturnType<typeof setInterval> | undefined;
  const pendingReports = new Map<string, Parameters<typeof reportArtifact>[0]>();

  function canonicalPath(path: string): string {
    return normalize(resolve(path));
  }

  function watchWorkspace(root: string): void {
    const canonicalRoot = canonicalPath(root);
    if (watchers.has(canonicalRoot)) return;
    const watcher = createArtifactWatcher({
      fs,
      index,
      now,
      newId: () => `af_${now()}_${(artifactSeq += 1)}`,
    });
    watcher.start(canonicalRoot);
    watchers.set(canonicalRoot, watcher);
    options.logger?.info('artifacts.watch.started', { pathKind: 'workspace' });
  }

  function isInside(root: string, path: string): boolean {
    const rel = relative(root, path);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  }

  /**
   * 给一份绝对路径找到（或建）对应 watcher。产物经常写到 cwd 之外
   * （用户指定的桌面目录），不能因为「不在当前工作空间里」就丢掉。
   */
  function watcherFor(path: string): ReturnType<typeof createArtifactWatcher> | undefined {
    const artifactPath = canonicalPath(path);
    const existingRoot = [...watchers.keys()].find((root) => isInside(root, artifactPath));
    if (existingRoot) {
      return watchers.get(existingRoot);
    }
    const parent = canonicalPath(dirname(artifactPath));
    watchWorkspace(parent);
    return watchers.get(parent);
  }

  /**
   * 产物给任务起名（`taskTitleFromArtifact`）。
   *
   * **不 await**：这是一次装饰性的改名，产物索引不该为它多等一次 JSON-RPC 往返。
   * `setTaskName` 自己吞掉失败并留日志，所以这里只兜住 promise 本身。
   *
   * 覆盖判断在 `canOverrideTitle` 里（用户改过名字就不再动）——
   * 读的是**当前**的 `title_source`，不是上报时的，所以并发的两条上报里
   * 第二条会看到第一条写下的 `'artifact'` 而放弃。
   */
  function renameTaskAfter(record: ArtifactRecord | undefined): void {
    if (!record) return;
    const candidate = taskTitleFromArtifact(record);
    if (!candidate) return;
    if (!canOverrideTitle(options.store.threads.titleSourceOf(candidate.threadId), 'artifact')) {
      return;
    }
    void options.adapter
      .setTaskName(candidate.threadId, candidate.title, 'artifact')
      .then((ok) => {
        if (ok) options.logger?.info('artifacts.task_renamed', { threadId: candidate.threadId });
      })
      .catch(() => {
        /* setTaskName 内部已经记过日志；这里只是不让 promise 裸奔 */
      });
  }

  function announceArtifact(record: ArtifactRecord | undefined): void {
    if (record?.threadId) options.onArtifactChanged?.(record.threadId);
  }

  function reportArtifact(report: {
    readonly skill: string;
    readonly path: string;
    readonly outputFormat: string;
    readonly operationKind: 'create' | 'edit';
    readonly title?: string | undefined;
    readonly threadId?: string | undefined;
    readonly turnId?: string | undefined;
  }): void {
    const artifactPath = canonicalPath(report.path);
    const thread = report.threadId ? options.store.threads.get(report.threadId) : undefined;
    // 技能可能先声明再落盘。首次接收时记住回合，延迟入库时不能改挂到追问上。
    let normalizedReport = {
      ...report,
      path: artifactPath,
      turnId: report.turnId ?? thread?.last_turn_id ?? undefined,
    };
    const pending = pendingReports.get(artifactPath);
    if (pending && pending.threadId !== report.threadId) {
      // 两个并发任务都只声明了同一输出路径，尚不能证明最终文件由谁写入。
      normalizedReport = { ...normalizedReport, threadId: undefined, turnId: undefined };
    }
    if (!hashFile(artifactPath)) {
      pendingReports.set(artifactPath, normalizedReport);
      return;
    }
    const { threadId, turnId } = normalizedReport;
    // A skill can mark an edit before writing. Keep its explicit provenance for subsequent
    // hashes until this turn ends; otherwise the polling update would become unowned.
    if (
      threadId &&
      thread?.last_turn_status === 'inProgress' &&
      (thread.last_turn_id ?? undefined) === turnId
    )
      pendingReports.set(artifactPath, normalizedReport);
    else pendingReports.delete(artifactPath);
    const watcher = watcherFor(artifactPath);
    const record = watcher?.ingestSkillReport(normalizedReport, { threadId, turnId });
    renameTaskAfter(record);
    announceArtifact(record);
  }

  /**
   * 技能上报是 JSONL。按字节偏移量只消费完整行，避免刚好在写入中间读到
   * 半个 UTF-8 字符或半条 JSON。损坏行只记分类，不把路径/标题写进日志。
   */
  function flushArtifactReports(): number {
    for (const [path, report] of pendingReports) {
      if (hashFile(path)) reportArtifact(report);
    }
    const path = artifactReportLog;
    if (!path || !existsSync(path)) return 0;
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch {
      return 0;
    }
    if (bytes.length < artifactReportOffset) artifactReportOffset = 0;
    const pending = bytes.subarray(artifactReportOffset);
    const lastNewline = pending.lastIndexOf(10);
    if (lastNewline < 0) return 0;
    const chunk = pending.subarray(0, lastNewline + 1).toString('utf8');
    artifactReportOffset += lastNewline + 1;

    let accepted = 0;
    for (const line of chunk.split('\n')) {
      if (!line.trim()) continue;
      try {
        const raw = JSON.parse(line) as Record<string, unknown>;
        if (
          raw.kind !== 'artifact.mark' ||
          typeof raw.skill !== 'string' ||
          typeof raw.path !== 'string' ||
          typeof raw.outputFormat !== 'string' ||
          (raw.threadId !== undefined &&
            (typeof raw.threadId !== 'string' || !raw.threadId.trim())) ||
          (raw.operationKind !== 'create' && raw.operationKind !== 'edit')
        ) {
          options.logger?.warn('artifacts.report.invalid', { reason: 'INVALID_RECORD' });
          continue;
        }
        reportArtifact({
          skill: raw.skill,
          path: raw.path,
          outputFormat: raw.outputFormat,
          operationKind: raw.operationKind,
          ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
          // 缺少身份的旧上报不猜归属：另一个任务可能正在同一目录或桌面输出。
          ...(typeof raw.threadId === 'string' ? { threadId: raw.threadId.trim() } : {}),
        });
        accepted += 1;
      } catch {
        options.logger?.warn('artifacts.report.invalid', { reason: 'INVALID_JSON' });
      }
    }
    return accepted;
  }

  /* ── 办公扩展：探测 + 安装（08 §4）───────────────────────────── */

  // 验证与安装各自共享一个在途 Promise；查询状态始终只读缓存。
  let runtimeError: string | undefined;
  let runtimeInstalling = false;
  let runtimeInstall: Promise<RuntimeInstallResultView> | undefined;
  let runtimeVerification: Promise<void> | undefined;
  let runtimeVerified = false;
  let stopped = false;
  const runtimeAbort = new AbortController();
  const officeRuntime = {
    installing: (): boolean => runtimeInstalling,
    initialize: (): Promise<void> => {
      if (runtimeVerification) return runtimeVerification;
      if (runtimeVerified || stopped) return Promise.resolve();
      runtimeError = undefined;
      options.onRuntimeProgress?.({ phase: 'verify', label: '正在验证办公组件', percent: 0 });
      runtimeVerification = (async () => {
        if (bundled) {
          const root = options.prebuiltRuntimeDir!;
          const problem = await prebuiltRuntimeProblem(root, `${process.arch}-${process.platform}`);
          if (problem) throw new Error(problem);
          if (runtimeAbort.signal.aborted) return;
          const result = await verifyOfficeRuntime(
            root,
            undefined,
            undefined,
            runtimeAbort.signal,
            options.officeCacheDirectory,
          );
          if (!result.ok)
            throw new Error('随包办公组件未能通过验证。可重新验证；仍失败请重新安装 EvoWork。');
          probe.setModules(officeModules, true);
        } else {
          await probe.refresh(officeModules, runtimeAbort.signal);
        }
      })()
        .catch((error: unknown) => {
          probe.setModules(officeModules, false);
          runtimeError = error instanceof Error ? error.message : '办公组件验证失败，请重试。';
        })
        .finally(() => {
          runtimeVerified = true;
          runtimeVerification = undefined;
          if (!stopped)
            options.onRuntimeProgress?.({
              phase: 'done',
              label: runtimeError ? '办公组件验证失败' : '办公组件检查完成',
              percent: 100,
            });
        });
      return runtimeVerification;
    },
    status: (): RuntimeStatusView => {
      const missing = RUNTIME_TIERS.office.probeModules.filter((m) => !probe.hasModule(m));
      const triple = TRIPLE_BY_PLATFORM[`${process.arch}-${process.platform}`];
      const fontBundled =
        options.bundledFontPath !== undefined && existsSync(options.bundledFontPath);
      // 版本戳只管我们自己装的那份；企业指定了解释器时，装的是什么由他们负责
      const outdated =
        missing.length === 0 &&
        !process.env.EVOWORK_OFFICE_PYTHON &&
        runtimeStampStatus(undefined, runtimeRoot) !== 'current';
      return {
        installed: missing.length === 0,
        checking: !runtimeVerified || runtimeVerification !== undefined,
        ...(bundled ? { bundled: true } : {}),
        ...(runtimeError !== undefined ? { error: runtimeError } : {}),
        missing,
        supported: triple !== undefined,
        ...(outdated ? { outdated: true } : {}),
        ...(options.prebuiltRuntimeDir !== undefined
          ? { downloadSize: '随应用提供，无需下载' }
          : triple !== undefined
            ? {
                downloadSize: `约 ${Math.round(totalDownloadBytes(triple, { includeFont: !fontBundled }) / 1_000_000)} MB`,
              }
            : {}),
      };
    },

    install: (): Promise<RuntimeInstallResultView> => {
      if (runtimeInstall) return runtimeInstall;
      if (bundled || process.env.EVOWORK_OFFICE_PYTHON?.trim()) {
        runtimeVerified = false;
        return officeRuntime.initialize().then(() =>
          runtimeError || !officeRuntime.status().installed
            ? {
                ok: false,
                failure: 'VERIFY',
                message: runtimeError ?? '指定的办公解释器无法加载所需组件，请联系管理员。',
              }
            : { ok: true },
        );
      }
      runtimeInstalling = true;
      runtimeError = undefined;
      runtimeInstall = (async () => {
        const result = await installOfficeRuntime({
          ...(options.officeRuntimeRoot !== undefined
            ? { runtimeRoot: options.officeRuntimeRoot }
            : {}),
          ...(options.prebuiltRuntimeDir !== undefined
            ? { prebuiltRuntimeDir: options.prebuiltRuntimeDir }
            : {}),
          ...(options.logger ? { logger: options.logger } : {}),
          ...(process.env.EVOWORK_OFFICE_BUNDLE
            ? { bundleDir: process.env.EVOWORK_OFFICE_BUNDLE }
            : {}),
          ...(options.bundledFontPath !== undefined
            ? { bundledFontPath: options.bundledFontPath }
            : {}),
          onProgress: (p) =>
            options.onRuntimeProgress?.({
              phase: p.phase,
              label: PHASE_LABEL[p.phase],
              percent: p.percent,
              ...(p.detail !== undefined ? { detail: p.detail } : {}),
            }),
        });
        runtimeError = result.ok ? undefined : result.message;
        probe.invalidate();
        await probe.refresh(officeModules, runtimeAbort.signal);
        runtimeVerified = true;
        return result.ok
          ? { ok: true }
          : { ok: false, failure: result.failure, message: result.message };
      })()
        .catch((error: unknown) => {
          runtimeError = `办公组件初始化失败：${error instanceof Error ? error.message : String(error)}`;
          throw error;
        })
        .finally(() => {
          runtimeInstalling = false;
          runtimeInstall = undefined;
        });
      return runtimeInstall;
    },
  };

  return {
    automations,
    artifacts,
    bridge,
    scheduler,
    probe,
    officeRuntime,

    /**
     * 启动调度：先做一次 misfire 扫描（**先写 MISSED 再补跑**），再按分钟对表。
     *
     * 分钟粒度就够：cron 的最小单位就是分钟，而更细的 tick 只会在笔记本上白耗电。
     */
    async startScheduler(intervalMs = 60_000): Promise<void> {
      /** 补偿一个 automation 错过的触发（先写 MISSED 再补跑，顺序在 scheduler 里定死）。 */
      const catchUp = async (definition: AutomationDefinition): Promise<void> => {
        const plan = scheduler.scanOnStart(definition);
        await scheduler.applyMisfirePlan(definition, plan).catch((err: unknown) => {
          options.logger?.warn('scheduler.catchup.failed', {
            errorClass: err instanceof Error ? err.name : 'UnknownError',
          });
        });
      };

      for (const automation of automations.listActive(options.store.deviceId)) {
        await catchUp(automation as unknown as AutomationDefinition);
      }

      let lastTickAt = now();
      tick = setInterval(() => {
        void (async () => {
          const at = now();
          /*
           * **合盖睡一觉要当成一次"重新开机"。**
           *
           * `setInterval` 在系统睡眠期间不跑，也不会醒来后把错过的那些补上 ——
           * Node 只会触发一次。而下面那段只看"下一次触发是不是落在这一分钟里"，
           * 于是睡过去的那次**既没有 MISSED 记录、也没有补跑，就这么没了**：
           * misfire 的全套逻辑此前只在 `startScheduler` 开头跑过一次，
           * 也就是**只有重启 App 才补得上**。合盖两小时比关机一夜常见得多。
           *
           * 判据是"两拍之间隔得太久"，不是"系统报告了唤醒" —— 后者要平台事件，
           * 而时钟自己就说明了问题（同一条判据也覆盖改系统时间、虚拟机挂起）。
           */
          const jumped = at - lastTickAt > intervalMs * 1.5;
          lastTickAt = at;
          for (const automation of automations.listActive(options.store.deviceId)) {
            const definition = automation as unknown as AutomationDefinition;
            if (jumped) {
              // 补偿这一段空窗；`planMisfire` 算到 now 为止，所以不用再走下面那条
              await catchUp(definition);
              continue;
            }
            const next = scheduler.nextWakeup(definition);
            // 到点了才触发：`nextWakeup` 给的是"下一次"，落在这一分钟里就跑
            if (next !== undefined && next <= at + intervalMs && next > at - intervalMs) {
              await scheduler.fire(definition, next).catch(() => undefined);
            }
          }
        })();
      }, intervalMs);
      if (typeof tick.unref === 'function') tick.unref();
    },

    /** 打开任务时开始盯它的工作空间；关掉任务不停 —— 产物可能在后台继续生成。 */
    watchWorkspace,

    /**
     * 内核 FileChange item 是“这个任务改了哪些文件”的权威信号。
     *
     * 必须逐条喂给识别器，不能只拿它当成“开始全盘扫描”的提示；后者会把工作区里原有的
     * README/package.json 等全部算成当前任务的产物。
     */
    /*
     * `change.kind` 是 **`PatchChangeKind`**，一个带 tag 的对象 `{ type: 'delete' }`，
     * 不是字符串。以前这里拿它跟 `'delete'` / `'add'` 比，永远不相等，
     * 于是**删除被记成了「修改」** —— 产物索引里那条记录不会被标 MISSING（08 §8），
     * 资料库里就留着一个指向已删文件的条目。走 `fileChangeKind()` 解。
     */
    ingestFileChanges(
      root: string,
      threadId: string,
      changes: readonly { readonly path: string; readonly kind?: unknown }[],
      turnId = options.store.threads.get(threadId)?.last_turn_id ?? undefined,
    ): void {
      const canonicalRoot = canonicalPath(root);
      watchWorkspace(canonicalRoot);
      for (const change of changes) {
        const path = canonicalPath(
          isAbsolute(change.path) ? change.path : join(canonicalRoot, change.path),
        );
        const watcher = watcherFor(path);
        if (!watcher) continue;
        const decoded = fileChangeKind(change.kind);
        const kind = decoded === 'delete' ? 'delete' : decoded === 'add' ? 'add' : 'modify';
        announceArtifact(watcher.ingestPath(path, kind, { threadId, turnId }));
      }
    },

    /** 技能上报（信号 ①）。宿主从 `EVOWORK_ARTIFACT_LOG` 或 socket 收到后调这里。 */
    reportArtifact,

    /**
     * 把技能的 `mark_artifact` 上报文件接入产物服务。启动时跳过历史行：
     * 它们已入库，重放只会把旧任务错绑到当前回合。
     */
    startArtifactReports(path: string, intervalMs = 250): void {
      artifactReportLog = path;
      artifactReportOffset = existsSync(path) ? statSync(path).size : 0;
      if (artifactReportTimer) clearInterval(artifactReportTimer);
      artifactReportTimer = setInterval(() => flushArtifactReports(), intervalMs);
      if (typeof artifactReportTimer.unref === 'function') artifactReportTimer.unref();
    },

    /** 回合结束前同步冲掉已写完的上报，确保 UI 随后重读时已经看得到。 */
    flushArtifactReports,

    /** 内核退出：在跑的定时任务全判 ENVIRONMENT（不计连败）。 */
    onKernelExit(): void {
      bridge.onKernelExit();
    },

    onTurnFinished(input: Parameters<typeof bridge.onTurnFinished>[0]): void {
      bridge.onTurnFinished(input);
    },

    stop(): void {
      stopped = true;
      runtimeAbort.abort();
      if (tick) clearInterval(tick);
      tick = undefined;
      for (const watcher of watchers.values()) watcher.stop();
      watchers.clear();
      if (artifactReportTimer) clearInterval(artifactReportTimer);
      artifactReportTimer = undefined;
      pendingReports.clear();
      bridge.dispose();
    },
  };
}

export type LocalServices = ReturnType<typeof createLocalServices>;

/** 相对工作空间的展示路径（UI 用）。放这里是因为它与 watcher 的路径口径必须一致。 */
export function displayPath(root: string, absolute: string): string {
  const rel = relative(root, absolute);
  return rel.startsWith('..') ? absolute : rel;
}
