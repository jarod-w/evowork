/**
 * 把 App **启动起来**，一句断言都不做。
 *
 * 这是「启动」与「驱动」的分界线。在这之前，两份 E2E 各抄了一份约 40 行的 bootstrap 注入缝
 * （四个 Electron 接缝 + 四条路径 + 宿主环境），抄漏一处的表现不是报错，而是
 * 「窗口起来了但少一条链路」—— 而断言写在别的文件里，不会指向这儿。
 *
 * 驱动方式有两种，共用这个文件：断言型 E2E（`*.e2e.mjs`，经 preload 桥说话，窗口隐藏）
 * 与真交互 UI 测试（`ui/*.spec.mjs`，Playwright 从进程外点 DOM，窗口显示）。
 * 区别只是 `show` 这一个参数 —— 启动链路两边一模一样，这正是拆出这个文件的目的。
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { app, BrowserWindow, ipcMain, Menu, nativeImage, safeStorage, session } from 'electron';

import { bootstrap, createServiceHost } from '../../../dist/main/bootstrap.bundle.js';
import {
  applicationMenuTemplate,
  bindEditContextMenu,
  menuBarName,
} from '../../../dist/main/edit-menu.js';
import { installApprovalWire } from './approval-wire.mjs';
import { publishControls, waitFor } from './runner.mjs';
import { kernelTestEnvironment } from './app-test-path.mjs';
import { createDeliveryRpcFaults } from '../../../../../services/kernel-adapter/test-support/delivery-rpc-faults.mjs';
import { createMemoryRpcFaults } from '../../../../../services/kernel-adapter/test-support/memory-rpc-faults.mjs';
import { inspectHookDiagnostics } from '../../../../../services/kernel-adapter/test-support/hook-diagnostics.mjs';

/**
 * 一次性的 EVOWORK_HOME：产物、本机 sqlite、内核配置全在里面。
 *
 * 用临时目录而不是固定路径，是为了让每次跑都从**真的空**开始 —— 首运行引导、迁移器、
 * 「还没有任何任务」这些分支只在空 home 上走得到，复用一个目录会让它们永远没人验。
 */
export function createE2EHome(prefix, parentDir = tmpdir()) {
  const home = mkdtempSync(join(parentDir, prefix));
  const workspace = join(home, 'workspace');
  const kernelHome = join(home, '.evowork', 'kernel');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(kernelHome, { recursive: true });
  return { home, workspace, kernelHome };
}

/**
 * 内核配置原样落盘。
 *
 * **刻意不做模板拼装**：两份 E2E 的 config.toml 差的不只是几个值（记忆开关、重试上限、
 * 审批档位），而 TOML 里一个键属于哪张表取决于它写在哪个表头之后 —— 拼装器一旦把某行
 * 放进了错误的段落，配置会**静默生效在另一张表上**，既不报错也不生效。
 * 所以由调用方给完整正文，这里只负责写。
 */
export function writeKernelConfig(kernelHome, toml) {
  writeFileSync(join(kernelHome, 'config.toml'), toml);
}

/**
 * 启动桌面 App 的真窗口：真 Electron 进程、真 preload、真渲染层、真 app-server 子进程。
 *
 * 返回的 `evaluate` 在渲染层求值，`killKernel` 在主进程里动手；两者同时挂到
 * `globalThis.__evoworkE2E`（见 runner.mjs 的 `publishControls`）。
 */
export async function bootApp({
  repoRoot,
  appServerPath,
  home,
  hostEnv = {},
  preloadTimeoutMs = 15_000,
  captureKernelProcess = false,
  show = false,
  showOpenDialog,
  gatewayEntryPath,
  computerUse,
}) {
  /*
   * 拿到内核子进程才杀得掉它（`skill-reference` 靠 SIGKILL 验「崩了会自己起来」）。
   *
   * **默认不包这一层**：给宿主传 `spawnFn` 有一个隐藏后果 —— 回收端口上残留网关时
   * 会被换成「不扫描」（service-host.ts:1124 的 `listListeners: () => []`）。
   * 假网关那条 E2E 本来就传，不受影响；真网关那条现在没传，这次拆分不动它。
   */
  const deliveryFaults =
    process.env.EVOWORK_UI_DELIVERY_RPC_FAULT === '1' ? createDeliveryRpcFaults() : undefined;
  let kernelChild;
  let gatewayChild;
  const kernelLifecycle = [];
  const expectedKernelExits = new WeakSet();
  const memoryImportFaults =
    process.env.EVOWORK_UI_MEMORY_RPC_FAULT === '1' ? createMemoryRpcFaults() : undefined;
  const openedExternalUrls = [];
  const spawnSeam = captureKernelProcess
    ? {
        spawnFn: (command, args, spawnOptions) => {
          // The launcher inherits the real process environment, independently of hostEnv.
          // Set the shell HOME without claiming to redirect Windows Known Folders.
          const child = spawn(
            command,
            args,
            command === appServerPath
              ? {
                  ...spawnOptions,
                  env: kernelTestEnvironment(
                    spawnOptions.env,
                    home,
                    process.env.EVOWORK_UI_MODEL_KEY,
                  ),
                }
              : spawnOptions,
          );
          if (gatewayEntryPath && args.includes(gatewayEntryPath)) gatewayChild = child;
          if (command === appServerPath) {
            kernelChild = child;
            kernelLifecycle.push({ kind: 'started', pid: child.pid, at: Date.now() });
            child.once('exit', (code, signal) => {
              kernelLifecycle.push({
                kind: 'exited',
                pid: child.pid,
                code,
                signal,
                intentional: expectedKernelExits.has(child),
                at: Date.now(),
              });
            });
            memoryImportFaults?.attach(child);
            deliveryFaults?.attach(child);
          }
          return child;
        },
      }
    : {};

  const lifecycle = (event, extra = {}) => {
    if (process.env.EVOWORK_UI_LIFECYCLE_LOG)
      appendFileSync(
        process.env.EVOWORK_UI_LIFECYCLE_LOG,
        JSON.stringify({ at: Date.now(), pid: process.pid, event, ...extra }) + '\n',
      );
  };
  app.on('before-quit', () => lifecycle('before-quit'));
  app.on('window-all-closed', () => lifecycle('window-all-closed'));
  process.on('exit', (code) => lifecycle('process-exit', { code }));
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      applicationMenuTemplate({
        appName: menuBarName(app.getName()),
        platform: process.platform,
      }),
    ),
  );
  const result = await bootstrap({
    electron: {
      app: {
        whenReady: () => app.whenReady(),
        on: (event, handler) => app.on(event, handler),
        quit: () => app.quit(),
        getVersion: () => app.getVersion(),
        getPath: () => home,
      },
      /*
       * 断言型 E2E 用隐藏窗口就够（它只经 preload 桥说话）；**真交互必须显示出来** ——
       * 焦点、hover、滚动进视野这些动作在隐藏窗口上语义不同，Playwright 的
       * actionability 检查会一直等不到「可点击」。
       */
      createWindow: (options) => {
        const window = new BrowserWindow({ ...options, show });
        bindEditContextMenu(window.webContents, (template) => {
          const labels = template.flatMap((item) => ('label' in item ? [item.label] : []));
          globalThis.__evoworkE2E = { ...globalThis.__evoworkE2E, lastContextMenu: labels };
          Menu.buildFromTemplate(template).popup({ window });
        });
        window.on('close', () => lifecycle('window-close'));
        window.on('closed', () => lifecycle('window-closed'));
        window.on('unresponsive', () => lifecycle('window-unresponsive'));
        window.webContents.on('render-process-gone', (_event, details) =>
          lifecycle('renderer-gone', {
            reason: details.reason,
            exitCode: details.exitCode,
          }),
        );
        return window;
      },
      session: session,
      ...(process.env.EVOWORK_UI_SAFE_STORAGE === '1' ? { safeStorage } : {}),
      normalizeImage: (bytes) => {
        const image = nativeImage.createFromBuffer(bytes),
          size = image.getSize();
        if (image.isEmpty() || size.width * size.height > 16_000_000)
          throw new Error('IMAGE_INPUT_UNSUPPORTED');
        return image.toPNG();
      },
      ipcMain: { handle: (channel, handler) => ipcMain.handle(channel, handler) },
      openExternal: async (url) => {
        openedExternalUrls.push(url);
      },
      /*
       * 目录选择框。**只有主进程能开系统对话框**，所以它必须从这里注入 ——
       * 不注入的后果不是"少个功能"：首运行会卡在「选一个项目」那一步
       * （`blockingReason` 要求至少有一个工作空间，干净机器上一个都没有），
       * 整个应用打不开（bootstrap.ts:70-74，2026-09-06 实测撞到）。
       * 断言型 E2E 用不到它，因为它们从不经过引导。
       */
      ...(showOpenDialog ? { showOpenDialog } : {}),
    },
    appServerPath,
    /*
     * 给了它，宿主就像发货的 App 一样**自己拉起本机网关**（D11，`service-host.ts` 的
     * `launchLocalGateway`）。默认不给：两种 E2E 各自起网关，宿主只当它是外面的服务。
     */
    ...(gatewayEntryPath ? { gatewayEntryPath } : {}),
    configDir: join(repoRoot, 'config'),
    pluginsDir: join(repoRoot, 'plugins'),
    preloadPath: join(repoRoot, 'apps/desktop/dist/preload/index.bundle.cjs'),
    rendererHtmlPath: join(repoRoot, 'apps/desktop/dist/renderer/index.html'),
    createHost: (options) =>
      createServiceHost({
        ...options,
        env: { ...process.env, HOME: home, ...hostEnv },
        ...spawnSeam,
        ...(process.env.EVOWORK_UI_HUB_FIXTURE_KEYFILE
          ? {
              hubTrustedKeys: JSON.parse(
                readFileSync(process.env.EVOWORK_UI_HUB_FIXTURE_KEYFILE, 'utf8'),
              ),
            }
          : {}),
        ...(process.env.EVOWORK_UI_EXTERNAL_SKILL_ROOT === '1'
          ? { additionalSkillRoots: [join(home, '.agents', 'skills')] }
          : {}),
        ...(deliveryFaults && process.env.EVOWORK_UI_DELIVERY_NORMAL_TIMEOUT !== '1'
          ? { deliveryTimeoutMs: 1500 }
          : {}),
        /*
         * 电脑操控的注入驱动（`fake-computer-use.mjs`）：顶替随包的原生 Helper 与它的发布标记。
         * 默认不给 —— 宿主按发货的样子读随包标记，那条「未验收不能启用」的闸门也要有人走。
         */
        ...(computerUse ? { computerUse } : {}),
      }),
  });

  if (process.env.EVOWORK_UI_REAL_MODEL === '1')
    installApprovalWire(result.host.adapter.approvals, join(home, 'approval-wire.jsonl'));
  const window = result.window;
  const evaluate = (source) => window.webContents.executeJavaScript(source, true);
  /*
   * 等 preload 桥挂上，而不是等窗口 `did-finish-load`：这条 E2E 的每一个动作都经
   * `window.evowork.*`，桥没挂上时后面每一条断言都会以一句没用的 `undefined` 失败。
   */
  await waitFor(
    () => evaluate('Boolean(window.evowork)'),
    'preload bridge 没有加载',
    preloadTimeoutMs,
  );

  const booted = {
    host: result.host,
    inspectHooks: () => inspectHookDiagnostics(result.host.adapter),
    window,
    evaluate,
    openedExternalUrls,
    memoryImportFaults,
    deliveryFaults,
    ...(gatewayChild?.pid ? { gatewayPid: gatewayChild.pid } : {}),
    /** 当前内核子进程的 pid。重启后会换一个，所以每次都重新读，不要缓存 */
    kernelPid: () => kernelChild?.pid,
    kernelLifecycle: () => kernelLifecycle.map((event) => ({ ...event })),
    killKernel: () => {
      if (!kernelChild)
        throw new Error('没有捕获内核子进程（bootApp 要传 captureKernelProcess）。');
      expectedKernelExits.add(kernelChild);
      kernelLifecycle.push({ kind: 'intentional-kill', pid: kernelChild.pid, at: Date.now() });
      kernelChild.kill('SIGKILL');
    },
  };
  publishControls({ home, ...booted });
  return booted;
}
