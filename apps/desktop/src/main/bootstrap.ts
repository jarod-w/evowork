/**
 * Electron 主进程的引导（Q23：桌面壳用 Electron）。
 *
 * ## 为什么 electron 是**注入**进来的
 *
 * 这个文件不 `import 'electron'`：它接收一个结构化的 `ElectronApi`。
 * 两个理由，第二个才是主要的：
 *
 *   ① `electron` 包会下载上百 MB 的运行时，而它真正被需要是在 M9（打包与分发）；
 *   ② **窗口的安全参数必须能被测试钉住**。`contextIsolation` 被谁不小心改成 false 这种事，
 *      不会在开发时表现出任何症状 —— 它只在有人往渲染进程注入内容那天表现出来（R5）。
 *      注入之后，"我们到底用什么参数开的窗口"就成了一条可断言的事实。
 *
 * M9 只需要加一个十行的 `electron-entry.ts`：`import { app, BrowserWindow } from 'electron'`
 * 然后把它们传进 `bootstrap()`。
 */
import { join } from 'node:path';
import {
  customerRows,
  statement,
  parties,
  type Party,
  type Command,
} from '@evowork/industrial-runtime';

import { LAYOUT, LIGHT_NEUTRAL } from '@evowork/tokens';

import { RENDERER_ACTIONS } from '../preload/index.js';
import { DEEPLINK_SCHEME, deeplinkFromArgv, resolveDeeplink } from './deeplink.js';
import { createServiceHost, resolvePaths, type ServiceHost, IPC } from './service-host.js';
import {
  ProfileHost,
  profileRoot,
  loginCompany,
  resumeCachedCompany,
  readProfileState,
  writeProfileState,
  personalOnly,
  type Login,
  type SavedProfileState,
} from './profile-host.js';
import { describeStartupFailure } from './startup-failure.js';
import { originsFromEnv } from './account.js';

/** 真窗口 E2E 注入可观察 launcher；生产入口仍直接使用 `bootstrap`。 */
export { createServiceHost } from './service-host.js';

/** 只声明我们真正用到的那部分 Electron API。 */
export interface ElectronWindow {
  readonly webContents: {
    send(channel: string, payload: unknown): void;
    setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' | 'allow' }): void;
    on(
      event: 'will-navigate',
      handler: (event: { preventDefault(): void }, url: string) => void,
    ): void;
  };
  loadURL(url: string): Promise<void>;
  loadFile(path: string): Promise<void>;
  on(event: 'closed', handler: () => void): void;
  /**
   * 深链进来时把窗口叫到前面（02 §8）。
   *
   * 可选：没有它深链照样跳，只是用户得自己去点 Dock 图标 ——
   * 而"点了链接什么都没发生"与"跳了但窗口在后面"在体感上是同一件事。
   */
  show?(): void;
  focus?(): void;
  /** Windows / Linux：彻底收起传统顶层菜单栏（Alt 也不再弹出），保留应用菜单快捷键角色。 */
  setMenuBarVisibility?(visible: boolean): void;
}

export interface TitleBarOverlayOptions {
  readonly color: string;
  readonly symbolColor: string;
  readonly height: number;
}

export interface BrowserWindowOptions {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
  /**
   * 01 §3.2：
   * - macOS 用 `hiddenInset`（交通灯浮在内容上）；
   * - Windows 用 `hidden` + `titleBarOverlay`（去掉双标题栏，仅保留右上角原生 `— □ ✕`）。
   */
  readonly titleBarStyle?: 'hidden' | 'hiddenInset' | undefined;
  readonly titleBarOverlay?: TitleBarOverlayOptions | undefined;
  readonly autoHideMenuBar?: boolean | undefined;
  readonly webPreferences: {
    readonly preload: string;
    readonly contextIsolation: boolean;
    readonly nodeIntegration: boolean;
    readonly sandbox: boolean;
    readonly webviewTag: boolean;
    readonly spellcheck: boolean;
  };
}

export interface ElectronApi {
  readonly restrictedReader?: import('@evowork/ingest').RestrictedReader | undefined;
  readonly session: {
    readonly defaultSession: {
      setSpellCheckerDictionaryDownloadURL(url: string): void;
      setSpellCheckerEnabled(enabled: boolean): void;
      resolveProxy?(url: string): Promise<string>;
    };
  };
  readonly normalizeImage?: ((bytes: Buffer) => Buffer) | undefined;
  readonly app: {
    whenReady(): Promise<void>;
    on(event: 'window-all-closed' | 'before-quit', handler: () => void): void;
    quit(): void;
    getVersion(): string;
    /** `downloads`：在线升级把安装包下到「下载」文件夹（2026-10-03 定） */
    getPath(name: 'home' | 'downloads'): string;
    /**
     * 注册 `evowork://`（02 §8）。可选注入 —— 没给时深链不工作，
     * 但应用照常起得来，测试也能跑到"没注册"那条路径。
     */
    setAsDefaultProtocolClient?(scheme: string): boolean;
    /** macOS：系统把 URL 交成事件。Windows / Linux 走 `second-instance` 的 argv。 */
    onOpenUrl?(handler: (url: string) => void): void;
    /**
     * 第二个实例被拉起时的 argv。
     *
     * **锁本身不在这个端口上。** 它必须在 `bootstrap()` 之前就抢到：抢不到的那个进程
     * 要在开 sqlite、起网关之前走掉，而跑到这里时早就晚了。所以
     * `requestSingleInstanceLock()` 在 `electron-entry.mjs` 的模块顶层调用，
     * 这里只负责接住**第一个**实例收到的那份 argv。
     *
     * 这条声明此前是 `requestSingleInstanceLock?(): boolean`，配着一段讲「两个进程
     * 抢同一个 sqlite」的注释 —— 而**它从来没有被任何人调用过**。
     * 一段描述没实现行为的注释比没有注释更糟：它让读的人以为这件事已经做了。
     */
    onSecondInstance?(handler: (argv: readonly string[]) => void): void;
  };
  statementPdf?: (rows: string[][]) => Promise<Uint8Array>;
  createWindow(options: BrowserWindowOptions): ElectronWindow;
  readonly ipcMain: {
    handle(channel: string, handler: (event: unknown, payload: unknown) => Promise<unknown>): void;
  };
  /**
   * 选一个目录（首运行第②步的工作空间）。
   *
   * **只有主进程能开系统对话框**，所以它必须从这里注入。没有它的话，
   * 首运行会卡在"选一个工作空间"那一步 —— `blockingReason` 要求至少有一个，
   * 而干净机器上一个都没有：整个应用打不开。2026-09-06 打开引导门禁时实测撞到。
   */
  readonly showOpenDialog?:
    | ((options: {
        properties: readonly (
          'openDirectory' | 'createDirectory' | 'openFile' | 'multiSelections'
        )[];
        filters?: readonly { name: string; extensions: string[] }[];
      }) => Promise<{ canceled: boolean; filePaths: readonly string[] }>)
    | undefined;
  /**
   * 在访达 / 资源管理器里打开一个目录（「项目」页的「打开文件夹」，清单 §4.5）。
   *
   * 同样只有主进程能调 `shell.openPath`，所以走同一条注入路径。没有它时
   * `openProjectFolder` 必须把原因送回渲染层，不能静默成功。
   */
  readonly openPath?: ((path: string) => Promise<string>) | undefined;
  /** 在访达 / 资源管理器中定位并高亮显示文件（`shell.showItemInFolder`） */
  readonly showItemInFolder?: ((path: string) => void | Promise<void>) | undefined;
  /** 弹出系统另存为对话框（`dialog.showSaveDialog`） */
  readonly showSaveDialog?:
    | ((options: {
        defaultPath?: string | undefined;
      }) => Promise<{ canceled: boolean; filePath?: string | undefined }>)
    | undefined;
  /** 系统浏览器。PKCE 登录与「打开管理端」都走这里，渲染进程自己不能出网 */
  readonly openExternal?: ((url: string) => Promise<void>) | undefined;
  /**
   * 系统的错误对话框（`dialog.showErrorBox`），**同步**，用户点掉之前不返回。
   *
   * 只在启动失败、且失败是用户能自己处理的那一类时用（`describeStartupFailure`）。
   * 没有它时那类失败退回原来的样子 —— stderr 一行、进程退出，打包后的应用一闪就没了。
   */
  readonly showErrorBox?: ((title: string, content: string) => void) | undefined;
  /**
   * `safeStorage`（Q34=A / M10a）—— 厂商密钥与令牌的加密。
   *
   * 可选注入：**没给时密钥库不可用**，设置页会显示 11 §4.3 的两个选项而不是崩。
   * 与 `showOpenDialog` 同一条纪律 —— 它是一个只有真 Electron 才有的能力，
   * 而"没有它时会发生什么"必须能在测试里跑到。
   */
  readonly safeStorage?:
    | {
        isEncryptionAvailable(): boolean;
        encryptString(plainText: string): Buffer;
        decryptString(encrypted: Buffer): string;
        getSelectedStorageBackend?(): string;
      }
    | undefined;
}

/**
 * 窗口的安全参数。
 *
 * 这五项**没有一项可以为了方便而放宽**：
 *   · `contextIsolation: true` + `nodeIntegration: false` —— 渲染进程拿不到 Node，
 *     所以模型生成的内容即使被渲染出来也读不到文件系统（R5）
 *   · `sandbox: true` —— 渲染进程跑在 OS 沙箱里
 *   · `webviewTag: false` —— 04 §6.4 的内置浏览器**不用 webview**，它要的是独立 origin 的
 *     WebContentsView；开着 webviewTag 只会多一个逃逸面
 *   · preload 是渲染进程与主进程之间唯一的通道
 */
export const WINDOW_SECURITY = Object.freeze({
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webviewTag: false,
  spellcheck: false,
});

/** 01 §3.1：480 以下进入单栏紧凑布局，窗口仍可缩到该尺寸。 */
export const WINDOW_SIZE = Object.freeze({
  width: 1280,
  height: 820,
  minWidth: 480,
  minHeight: 600,
});

/**
 * 01 §3.2：**页面级控件放在窗口标题栏行内，没有独立的页面 header**。
 *
 * - macOS：`hiddenInset`（交通灯保留在左上角，系统标题栏消失）；
 * - Windows：`titleBarStyle: 'hidden'` + `titleBarOverlay` + 隐藏菜单栏，消除「原生白标题栏 +
 *   文件/编辑/窗口菜单栏 + 空交通灯占位行 + 重复品牌行」四层堆叠，仅保留右上角原生 `— □ ✕`；
 * - Linux / 其他：隐藏传统菜单栏，保留桌面环境原生标题栏。
 */
export const MACOS_WINDOW_CHROME = Object.freeze({
  titleBarStyle: 'hiddenInset' as const,
});

export const WINDOWS_WINDOW_CHROME = Object.freeze({
  titleBarStyle: 'hidden' as const,
  titleBarOverlay: Object.freeze({
    // 透明底色让左侧灰侧栏与右侧白画布各自无缝通顶，避免固定纯色在左右分栏某一边形成补丁色块
    color: '#ffffff00',
    symbolColor: LIGHT_NEUTRAL['text-primary'],
    height: LAYOUT.windowOverlayHeight,
  }),
  autoHideMenuBar: true,
});

export const OTHER_WINDOW_CHROME = Object.freeze({
  autoHideMenuBar: true,
});

/** 向后兼容常量：指向 macOS `hiddenInset` 配置。跨平台分支请用 `windowChromeForPlatform`。 */
export const WINDOW_CHROME = MACOS_WINDOW_CHROME;

export function windowChromeForPlatform(
  platform: NodeJS.Platform = process.platform,
): Pick<BrowserWindowOptions, 'titleBarStyle' | 'titleBarOverlay' | 'autoHideMenuBar'> {
  if (platform === 'darwin') return MACOS_WINDOW_CHROME;
  if (platform === 'win32') return WINDOWS_WINDOW_CHROME;
  return OTHER_WINDOW_CHROME;
}

export interface BootstrapOptions {
  readonly electron: ElectronApi;
  /** 测试注入目标平台；生产缺省读 `process.platform`。 */
  readonly platform?: NodeJS.Platform | undefined;
  /** app-server 可执行文件（M9 打包时随内核二进制分发） */
  readonly appServerPath: string;
  /** 网关单文件产物。只在 `base_url` 指向本机时才被执行（见 `gateway-process.ts`） */
  readonly gatewayEntryPath?: string | undefined;
  readonly preloadPath: string;
  /** 开发时指向 vite dev server；生产为 undefined，走 loadFile */
  readonly devServerUrl?: string | undefined;
  readonly rendererHtmlPath: string;
  /** 随包的 `config/` 目录。首次运行时内核配置从这里装（见 `ensureKernelConfig`） */
  readonly configDir?: string | undefined;
  /** 随包 `plugins/`。开发时是仓库根下那份，打包后在 Resources/plugins */
  readonly pluginsDir?: string | undefined;
  /** 随基础包带的 Noto Sans SC。打包后在 Resources/office/ */
  readonly bundledFontPath?: string | undefined;
  /** 随基础包带的精简静态 FFmpeg（打包后在 Resources/ffmpeg/）。 */
  readonly bundledFfmpegPath?: string | undefined;
  /** 构建时已装好依赖的随包办公运行时。 */
  readonly prebuiltRuntimeDir?: string | undefined;
  /** 注入以便测试；默认用真的宿主 */
  readonly createHost?:
    ((options: Parameters<typeof createServiceHost>[0]) => ServiceHost) | undefined;
}

export interface BootstrapResult {
  readonly window: ElectronWindow;
  readonly host: ServiceHost;
}

export async function bootstrap(options: BootstrapOptions): Promise<BootstrapResult> {
  const { electron } = options;
  await electron.app.whenReady();
  // Disabling a window's spellchecker alone still downloads dictionaries on
  // Windows/Linux. Block that undeclared CDN route before creating any window.
  electron.session.defaultSession.setSpellCheckerDictionaryDownloadURL(
    'evowork-disabled://spellcheck-dictionaries/',
  );
  electron.session.defaultSession.setSpellCheckerEnabled(false);

  /*
   * 数据根目录。默认 `~/.evowork`，**`EVOWORK_HOME` 可以把它整个挪走**。
   *
   * 这个覆盖不是新主意：`shared/ipc.ts:762` 与 `model-access.ts:613` 的注释早就
   * 按"它可以被覆盖（企业部署、测试）"在写了 —— 只是实现一直不在。
   *
   * 2026-09-26 补上它，因为**没有它就没法安全地验打包产物**：
   * 应用的家目录跟着 `$HOME` 走，于是冒烟测试要么跑在用户的真实数据上，
   * 要么改 `$HOME` —— 而改 `$HOME` 会让 macOS 找不到登录钥匙串，
   * 弹一个模态框把应用整个卡住（实测撞到）。
   */
  const root = process.env.EVOWORK_HOME ?? join(electron.app.getPath('home'), '.evowork');
  const profiles = new ProfileHost();
  let savedState: SavedProfileState = readProfileState(root);
  const runtimePlatform = options.platform ?? process.platform;
  const window = electron.createWindow({
    ...WINDOW_SIZE,
    ...windowChromeForPlatform(runtimePlatform),
    webPreferences: { preload: options.preloadPath, ...WINDOW_SECURITY },
  });
  if (runtimePlatform !== 'darwin') {
    window.setMenuBarVisibility?.(false);
  }

  let rendererAvailable = true;
  window.on('closed', () => {
    rendererAvailable = false;
  });

  // 外链一律不在应用窗口里打开：应用窗口有 preload，等于把桥暴露给任意页面
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  const create = options.createHost ?? createServiceHost;
  /*
   * 建宿主（开库、跑迁移都在这里）与 `host.start()` 两处的失败要先**让用户看见**再往外抛。
   * 往外抛之后真入口会 `app.exit(1)`：在那之前不弹，用户看到的就只是应用一闪而过。
   */
  const reportStartupFailure = (error: unknown): void => {
    const notice = describeStartupFailure(error, electron.app.getVersion());
    if (notice) electron.showErrorBox?.(notice.title, notice.body);
  };
  let host: ServiceHost;
  const buildHost = (login?: Login) => {
    const generation = profiles.generation;
    return create({
      paths: resolvePaths(profileRoot(root, login?.profile ?? { kind: 'personal' })),
      ...(login ? { enterpriseLogin: login } : { personalProfile: true }),
      appServerPath: options.appServerPath,
      restrictedReader: electron.restrictedReader,
      ...(options.gatewayEntryPath !== undefined
        ? { gatewayEntryPath: options.gatewayEntryPath }
        : {}),
      appVersion: electron.app.getVersion(),
      downloadsDir: electron.app.getPath('downloads'),
      resolveBrowserProxy: (url) =>
        electron.session.defaultSession.resolveProxy?.(url) ?? Promise.resolve(''),
      // 在线升级「退出并打开安装包」：先打开安装包、再走这里退出
      quit: () => electron.app.quit(),
      ...(options.configDir !== undefined ? { configDir: options.configDir } : {}),
      ...(options.pluginsDir !== undefined ? { pluginsDir: options.pluginsDir } : {}),
      ...(options.prebuiltRuntimeDir !== undefined
        ? { prebuiltRuntimeDir: options.prebuiltRuntimeDir }
        : {}),
      ...(options.bundledFontPath !== undefined
        ? { bundledFontPath: options.bundledFontPath }
        : {}),
      ...(options.bundledFfmpegPath !== undefined
        ? { bundledFfmpegPath: options.bundledFfmpegPath }
        : {}),
      /*
       * 目录选择框。`showOpenDialog` 是可选注入，缺了就**没有这个能力**（返回 undefined），
       * 而不是崩 —— 测试里不需要真开一个系统对话框。
       */
      ...(electron.showOpenDialog
        ? {
            pickDirectory: async (): Promise<string | undefined> => {
              const r = await electron.showOpenDialog?.({
                properties: ['openDirectory', 'createDirectory'],
              });
              return r && !r.canceled ? r.filePaths[0] : undefined;
            },
            pickFiles: async (): Promise<readonly string[]> => {
              const r = await electron.showOpenDialog?.({
                properties: ['openFile', 'multiSelections'],
              });
              return r && !r.canceled ? r.filePaths : [];
            },
            pickSkillFile: async (): Promise<string | undefined> => {
              const r = await electron.showOpenDialog?.({
                properties: ['openFile'],
                filters: [{ name: 'SKILL.md', extensions: ['md', 'MD'] }],
              });
              return r && !r.canceled ? r.filePaths[0] : undefined;
            },
          }
        : {}),
      ...(electron.normalizeImage ? { normalizeImage: electron.normalizeImage } : {}),
      ...(electron.safeStorage ? { safeStorage: electron.safeStorage } : {}),
      ...(electron.openPath
        ? {
            openPath: async (path: string): Promise<void> => {
              /*
               * `shell.openPath` 失败时**不抛**，而是 resolve 成一句错误。
               * 丢掉这句话，访达打不开时上层全是成功路径，表现又是「点了没反应」。
               */
              const error = await electron.openPath?.(path);
              if (error) throw new Error(error);
            },
          }
        : {}),
      ...(electron.showItemInFolder
        ? {
            showItemInFolder: async (path: string): Promise<void> => {
              await electron.showItemInFolder?.(path);
            },
          }
        : {}),
      ...(electron.showSaveDialog
        ? {
            pickSavePath: async (defaultName: string): Promise<string | undefined> => {
              const r = await electron.showSaveDialog?.({
                defaultPath: join(electron.app.getPath('downloads'), defaultName),
              });
              return r && !r.canceled && r.filePath ? r.filePath : undefined;
            },
          }
        : {}),
      ...(electron.openExternal ? { openExternal: electron.openExternal } : {}),
      emitToRenderer: (channel, payload) => {
        if (rendererAvailable && profiles.generation === generation)
          window.webContents.send(channel, payload);
      },
    });
  };
  let initialLogin: Login | undefined;
  if (savedState.lastMode === 'enterprise' && savedState.lastEnterprise) {
    initialLogin = await resumeCachedCompany({
      root,
      saved: savedState.lastEnterprise,
      configDir: options.configDir,
      safeStorage: electron.safeStorage,
      platform: runtimePlatform,
    });
    if (initialLogin) {
      profiles.profile = initialLogin.profile;
    } else {
      savedState = { ...savedState, lastMode: 'personal' };
      writeProfileState(root, savedState);
    }
  }
  try {
    host = buildHost(initialLogin);
  } catch (error) {
    if (initialLogin) {
      initialLogin = undefined;
      profiles.profile = { kind: 'personal' };
      savedState = { ...savedState, lastMode: 'personal' };
      writeProfileState(root, savedState);
      host = buildHost();
    } else {
      reportStartupFailure(error);
      throw error;
    }
  }

  /*
   * 六个渲染动作。
   *
   * **在此之前这里只注册了审批一个** —— 于是界面能画出来，但回车、中断、行操作、
   * 场景列表全都得到 `No handler registered for 'evowork:send'`，
   * 而渲染层用 `void send()` 发起调用，rejection 无人接管：**表现就是"点了没反应"**。
   *
   * 循环遍历 `RENDERER_ACTIONS` 而不是逐个手写，是为了让"preload 声明了什么"
   * 与"主进程实现了什么"没有分叉的余地 —— 少一个就是编译期的类型错误，
   * 而不是运行期一句没人看见的报错（bootstrap.test.ts 有一条断言在扫它）。
   */
  let resolveReady: () => void = () => undefined;
  let rejectReady: (error: unknown) => void = () => undefined;
  const hostReady = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // 没有 IPC 请求时也接住失败；启动错误仍由 bootstrap 向入口报告。
  void hostReady.catch(() => undefined);
  for (const action of RENDERER_ACTIONS) {
    electron.ipcMain.handle(`evowork:${action}`, async (_event, payload) => {
      await hostReady;
      if (profiles.switching || quitting) throw new Error('正在切换或关闭工作空间');
      if (action === 'switchProfile') {
        if (!electron.openExternal) throw new Error('无法打开系统浏览器');
        const canReuseCached =
          profiles.profile.kind === 'personal' && savedState.lastEnterprise !== undefined;
        let nextLogin: Login | undefined;
        const result = await profiles.switch(
          async () => {
            if (canReuseCached && savedState.lastEnterprise) {
              const cached = await resumeCachedCompany({
                root,
                saved: savedState.lastEnterprise,
                configDir: options.configDir,
                safeStorage: electron.safeStorage,
                platform: runtimePlatform,
              });
              if (cached) {
                nextLogin = cached;
                return cached;
              }
            }
            nextLogin = await loginCompany(options.configDir, electron.openExternal!);
            return nextLogin;
          },
          () => host.stop(profiles.profile.kind === 'personal'),
          async (next) => {
            if (quitting) throw new Error('应用正在退出');
            host = buildHost(next);
            await host.start();
          },
          payload === 'enterprise' ? 'enterprise' : payload === 'personal' ? 'personal' : undefined,
        );
        if (result.kind === 'enterprise' && nextLogin) {
          savedState = {
            lastMode: 'enterprise',
            lastEnterprise: {
              tenantId: nextLogin.profile.tenantId,
              userId: nextLogin.profile.userId,
              company: nextLogin.profile.company,
              deviceId: nextLogin.deviceId,
            },
          };
        } else {
          savedState = {
            lastMode: 'personal',
            ...(savedState.lastEnterprise ? { lastEnterprise: savedState.lastEnterprise } : {}),
          };
        }
        writeProfileState(root, savedState);
        return result;
      }
      if (action === 'ledgerCall') {
        if (!host.enterprise) throw new Error('请切换到企业工作台');
        const generation = profiles.generation;
        const cmd = payload as Command;
        if (cmd.op === 'quote_pdf') {
          const { customer } = await host.enterprise.ledger({ op: 'export', input: cmd.input });
          if (!customer || !electron.statementPdf || generation !== profiles.generation)
            throw new Error('无法生成该客户报价单');
          const pdf = await electron.statementPdf(customerRows(customer));
          if (generation !== profiles.generation) throw new Error('原工作空间已关闭');
          return { pdf };
        }
        const exporting = cmd.op === 'statement_pdf';
        const result = await host.enterprise.ledger(
          exporting ? { op: 'books', input: { period: cmd.input.period } } : cmd,
        );
        if (exporting) {
          const { kind, partner } = cmd.input;
          if (
            !electron.statementPdf ||
            !result.books ||
            result.books.exportCost === false ||
            typeof partner !== 'string' ||
            typeof kind !== 'string' ||
            !Object.hasOwn(parties, kind) ||
            !result.books.entries.some((e) => e.kind === kind && e.partner === partner)
          )
            throw new Error('无法生成该单位的对账单');
          const pdf = await electron.statementPdf(statement(result.books, kind as Party, partner));
          if (generation !== profiles.generation) throw new Error('原工作空间已关闭');
          return { pdf };
        }
        if (generation !== profiles.generation) throw new Error('原工作空间已关闭');
        return result;
      }
      if (action === 'getProfile') {
        const base = host.enterprise ? await host.enterprise.profile() : profiles.profile;
        const switchBusy = host.switchGuard?.();
        return switchBusy ? { ...base, switchBusy } : base;
      }
      if (
        action === 'requestApp' ||
        action === 'requestCredits' ||
        action === 'openEnterpriseConsole'
      ) {
        if (!host.enterprise) throw new Error('请切换到企业工作台');
        if (action === 'openEnterpriseConsole') {
          if (!(await host.enterprise.profile()).manager) throw new Error('仅企业管理者可访问');
          const origin = originsFromEnv(process.env, options.configDir, 'company').consoleOrigin;
          if (!origin || !electron.openExternal) throw new Error('尚未配置管理控制台');
          const url = new URL(origin);
          if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1')
            throw new Error('请配置安全的控制台地址');
          return electron.openExternal(url.origin);
        }
        await host.enterprise.request(
          action === 'requestApp' ? 'access-requests' : 'budget/requests',
          payload,
        );
        return;
      }
      if (host.enterprise && personalOnly.has(action))
        throw new Error('企业工作台只使用公司模型和账号');
      const generation = profiles.generation;
      const result = await (host.actions[action] as (arg: never) => Promise<unknown>)(
        payload as never,
      );
      if (generation !== profiles.generation) throw new Error('原工作空间已关闭');
      return result;
    });
  }

  /*
   * `evowork://`（02 §8）。
   *
   * 三件事缺一不可，缺任何一件的表现都不是"深链不工作"而是更糟：
   *   · **不注册协议** → 系统不知道谁该处理这条链接，点了什么都不发生
   *   · **不要单实例锁** → 点链接会再开一个应用，两个进程抢同一个 sqlite
   *   · **不解析就跳** → 一条外部链接能指向任意 id，而"找不到"要如实说（规则 3）
   *
   * 解析与查找在 `deeplink.ts`（不 import electron，所以能单测）；
   * 这里只负责把系统递过来的 URL 接住、把结果送进渲染层。
   */
  electron.app.setAsDefaultProtocolClient?.(DEEPLINK_SCHEME);

  function handleDeeplink(raw: string | undefined): void {
    if (!raw) return;
    const resolved = resolveDeeplink(raw, host.deeplinkLookup);
    const delivery = resolved.ok ? { target: resolved.target } : { refused: resolved.reason };
    /*
     * **推还是存，由渲染层订阅没订阅决定 —— 不由「是不是冷启动」决定。**
     *
     * 这两件事此前被当成一回事：只有 argv 那条路标了 `cold`，`open-url` 一律直接推。
     * 而 macOS 上系统的 `open-url` **会在 `whenReady` 之前就来**（用户在应用没开着的
     * 时候点一条分享链接），那一刻 React 还没挂载、还没订阅，推过去就丢 ——
     * 表现正是这条特性要防的「点了链接什么都没发生」。
     */
    if (!host.rendererSubscribed()) {
      host.queueDeeplink(delivery);
      return;
    }
    window.show?.();
    window.focus?.();
    /*
     * **频道名走常量，不写字面量。** 这里原本硬编码的是 `'evowork:event'` ——
     * 而渲染层监听的是 `'evowork:ui-event'`（`preload` 的 `RENDERER_CHANNELS.uiEvent`）。
     * 少了 `ui-` 三个字符，于是**热路径上的每一条深链都被发进了一个没有监听者的频道**：
     * 不报错、不打日志，`send` 照常返回。冷启动那条走的是拉（队列），所以它一直是好的，
     * 掩盖了这件事 —— 2026-09-27 在真 `.app` 上用探针打出「解析成功、订阅=true、
     * 推送完成」而窗口毫无反应，才找到这里。
     */
    window.webContents.send(IPC.uiEvent, { type: 'deeplink', ...delivery });
  }

  electron.app.onOpenUrl?.((url) => handleDeeplink(url));
  electron.app.onSecondInstance?.((argv) => handleDeeplink(deeplinkFromArgv(argv)));

  // macOS 首发（Q26），但"关掉最后一个窗口就退出"在三个平台上都是对的：
  // 这是一个本机服务宿主，留一个没有窗口的后台进程只会让人以为它挂了
  electron.app.on('window-all-closed', () => electron.app.quit());
  /*
   * 这里不等 `host.stop()`。Electron 收到 before-quit 之后就会继续退出，
   * 所以 `stop()` 必须在它的第一个 await 之前把网关杀掉，否则子进程变成孤儿，
   * 下次启动 bind 失败，界面就是「本机网关启动后立刻退出了」。
   */
  let quitting = false;
  electron.app.on('before-quit', () => {
    rendererAvailable = false;
    quitting = true;
    rejectReady(new Error('应用正在退出。'));
    void host.stop();
  });

  // 先让 React 画出主界面；握手与后台验证不再挡住窗口内容。
  if (options.devServerUrl) await window.loadURL(options.devServerUrl);
  else await window.loadFile(options.rendererHtmlPath);
  if (quitting) return { window, host };
  handleDeeplink(deeplinkFromArgv(process.argv));
  try {
    await host.start();
    resolveReady();
  } catch (error) {
    if (initialLogin && !quitting) {
      await host.stop().catch(() => undefined);
      initialLogin = undefined;
      profiles.profile = { kind: 'personal' };
      savedState = { ...savedState, lastMode: 'personal' };
      writeProfileState(root, savedState);
      try {
        host = buildHost();
        await host.start();
        resolveReady();
        return { window, host };
      } catch (fallbackError) {
        rejectReady(fallbackError);
        reportStartupFailure(fallbackError);
        throw fallbackError;
      }
    }
    rejectReady(error);
    if (quitting) return { window, host };
    reportStartupFailure(error);
    throw error;
  }

  return { window, host };
}
