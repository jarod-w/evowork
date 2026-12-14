import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { open, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, basename, win32 } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { httpUrl } from './runtime.mjs';
import {
  describeResearchDestination,
  planPublicResearchHop,
  publicDocument,
  researchRoute,
} from './public-document.mjs';
import { researchDocument } from './research.mjs';

function channel(url, onDisconnect) {
  const socket = new WebSocket(url);
  let counter = 0;
  const pending = new Map();
  const listeners = new Map();
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('BROWSER_UNAVAILABLE')), {
      once: true,
    });
  });
  function close() {
    socket.close();
    for (const entry of pending.values()) {
      entry.cleanup();
      entry.reject(new Error('USER_STOPPED'));
    }
    pending.clear();
  }
  socket.addEventListener('close', () => {
    close();
    onDisconnect?.();
  });
  socket.addEventListener('message', (event) => {
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      close();
      return;
    }
    const entry = pending.get(message.id);
    if (entry) {
      entry.cleanup();
      pending.delete(message.id);
      if (message.error) entry.reject(new Error('BROWSER_ACTION_FAILED'));
      else entry.resolve(message.result);
    } else if (message.method) {
      for (const listener of listeners.get(message.method) ?? [])
        Promise.resolve(listener(message.params, message.sessionId)).catch(() => close());
    }
  });
  return {
    close,
    on(method, listener) {
      const list = listeners.get(method) ?? [];
      list.push(listener);
      listeners.set(method, list);
      return () =>
        listeners.set(
          method,
          (listeners.get(method) ?? []).filter((entry) => entry !== listener),
        );
    },
    async send(method, params = {}, sessionId, signal = AbortSignal.timeout(30000)) {
      await ready;
      if (socket.readyState !== WebSocket.OPEN) throw new Error('USER_STOPPED');
      signal.throwIfAborted();
      const id = ++counter;
      return new Promise((resolve, reject) => {
        const abort = () => {
          pending.delete(id);
          reject(signal.reason.name === 'TimeoutError' ? new Error('TIMEOUT') : signal.reason);
        };
        signal.addEventListener('abort', abort, { once: true });
        pending.set(id, {
          resolve,
          reject,
          cleanup: () => signal.removeEventListener('abort', abort),
        });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
  };
}
// Chrome waits at Fetch.requestPaused while the user decides. Both Page.navigate and
// the load event share this active-time budget, including across redirects.
function navigationClock(timeoutMs, lifetime) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, lifetime]);
  let remaining = timeoutMs;
  let started;
  let timer;
  let guards = 0;
  function resume() {
    started = performance.now();
    timer = setTimeout(() => controller.abort(new Error('TIMEOUT')), remaining);
  }
  resume();
  return {
    signal,
    async guard(check, url, options) {
      signal.throwIfAborted();
      if (guards++ === 0) {
        clearTimeout(timer);
        remaining -= performance.now() - started;
      }
      try {
        const grant = await check(url, { ...options, signal });
        signal.throwIfAborted();
        return grant;
      } finally {
        if (--guards === 0 && !signal.aborted) resume();
      }
    },
    finish() {
      clearTimeout(timer);
      controller.abort(new Error('USER_STOPPED'));
    },
  };
}
function chromeBinary(browser, platform, env, binaryExists) {
  if (platform === 'win32') {
    const relative =
      browser === 'edge'
        ? 'Microsoft/Edge/Application/msedge.exe'
        : 'Google/Chrome/Application/chrome.exe';
    // 仅从标准安装目录启动，不从任务目录、PATH 或工具参数解析可执行文件。
    for (const root of [
      env.PROGRAMFILES ?? 'C:\\Program Files',
      env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)',
      env.LOCALAPPDATA,
    ]) {
      if (!root || !win32.isAbsolute(root)) continue;
      const file = win32.join(root, relative);
      if (binaryExists(file)) return file;
    }
    throw new Error(browser === 'edge' ? 'EDGE_UNAVAILABLE' : 'BROWSER_UNAVAILABLE');
  }
  if (browser === 'edge') throw new Error('EDGE_UNAVAILABLE');
  const candidates =
    platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
        ]
      : (env.PATH ?? '')
          .split(':')
          .flatMap((directory) =>
            ['google-chrome', 'chromium', 'chromium-browser'].map((name) => join(directory, name)),
          );
  const binary = candidates.find(binaryExists);
  if (!binary) throw new Error('BROWSER_UNAVAILABLE');
  return binary;
}

function windowsLaunchOptions(binary, env) {
  // 保留真实的用户和系统目录。浏览器不需要继承连接器凭据或 Electron 启动设置。
  const browserEnv = Object.fromEntries(
    Object.entries(env).filter(
      ([key]) => !/^(EVOWORK_|ELECTRON_|CHROME_CRASHPAD_|NODE_OPTIONS$)/i.test(key),
    ),
  );
  return { cwd: win32.dirname(binary), env: browserEnv };
}

// DevToolsActivePort 写出时，浏览器的 HTTP 服务或首个页面可能还没有就绪。
// 只轮询本次临时目录的回环端口，不重启浏览器、不重复导航。
async function waitForDevTools(profile, fetchFn, lifetime, timeoutMs) {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(timeoutMs)]);
  while (!signal.aborted) {
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
      if (/^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535) {
        const endpoint = `http://127.0.0.1:${port}/json`;
        const options = { signal, redirect: 'error' };
        const version = await (await fetchFn(`${endpoint}/version`, options)).json();
        const targets = await (await fetchFn(`${endpoint}/list`, options)).json();
        const target = targets.find((entry) => entry.type === 'page');
        if (!signal.aborted && target?.webSocketDebuggerUrl && version.webSocketDebuggerUrl)
          return { version, target };
      }
    } catch {
      // 文件尚未写完、端口拒绝连接时仍受同一启动期限约束。
    }
    if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(lifetime.aborted ? 'BROWSER_UNAVAILABLE' : 'BROWSER_START_TIMEOUT');
}

export function createBrowserDriver(options = {}) {
  const interactive = chromeDriver(options);
  let current = interactive;
  let originGuard;
  let closed = false;
  return {
    setOriginGuard(guard) {
      originGuard = guard;
      interactive.setOriginGuard(guard);
    },
    async navigate(url, settings = {}) {
      if (closed) throw new Error('USER_STOPPED');
      if (current !== interactive) current.close();
      // Each research navigation gets an empty profile, even after a same-origin interactive login.
      current = settings.research ? chromeDriver(options, true) : interactive;
      current.setOriginGuard(originGuard);
      await current.navigate(url, settings);
    },
    focusLogin() {
      if (current !== interactive) throw new Error('POLICY_DENIED');
      return interactive.focusLogin();
    },
    get interactiveBrowser() {
      return interactive.browserName;
    },
    currentOrigin: () => interactive.currentOrigin(),
    snapshot: () => current.snapshot(),
    screenshot: () => current.screenshot(),
    research: (...args) => current.research(...args),
    action: (...args) => current.action(...args),
    download: (...args) => interactive.download(...args),
    close() {
      closed = true;
      if (current !== interactive) current.close();
      interactive.close();
    },
  };
}

function chromeDriver(
  {
    downloadsDirectory = join(homedir(), 'Downloads'),
    fetchFn = fetch,
    launchChrome = spawn,
    platform = process.platform,
    env = process.env,
    binaryExists = existsSync,
    readPublicDocument = publicDocument,
    resolveResearchRoute = researchRoute,
    describeDestination = describeResearchDestination,
    navigationTimeoutMs = 30000,
  } = {},
  researchProfile = false,
) {
  let child, page, browser, profile, starting, selectedBrowser;
  let originGuard;
  let closed = false;
  let navigationError, navigation;
  let researchMode = false;
  let mainFrameId;
  let mainResponse;
  const downloads = new Set();
  const lifetime = new AbortController();
  function close() {
    const firstClose = !closed;
    closed = true;
    lifetime.abort(new Error('USER_STOPPED'));
    for (const controller of downloads) controller.abort();
    // 先终止专用进程树再断开调试连接。断开 CDP 会释放 waitingForDebugger，
    // 若先断连接、再向 Chrome 发 SIGTERM，暂停的 worker 可能短暂恢复并发出请求。
    if (
      firstClose &&
      child?.pid &&
      (process.platform !== 'win32' || (child.exitCode === null && child.signalCode === null))
    ) {
      try {
        if (process.platform === 'win32') {
          const killed = spawnSync(
            join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
            ['/pid', String(child.pid), '/T', '/F'],
            { stdio: 'ignore', windowsHide: true, timeout: 5000 },
          );
          if (killed.status !== 0) child.kill('SIGKILL');
        } else process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
    page?.close();
    browser?.close();
    // Chrome 退出前还会写 profile，退出事件之后再清理，避免 ENOTEMPTY 竞态。
    if (profile && (!child || child.exitCode !== null || child.signalCode !== null)) {
      // Windows 上子进程释放 LevelDB 文件锁可能晚于主进程退出。
      // 先交出目录所有权，避免多次断开通知并发清理同一目录。
      const retired = profile;
      profile = undefined;
      void rm(retired, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(
        (error) => console.warn('Chrome 临时目录清理失败：', error.code),
      );
    }
  }
  async function start(browserName = selectedBrowser ?? 'chrome') {
    if (closed) throw new Error('USER_STOPPED');
    if (selectedBrowser && selectedBrowser !== browserName) throw new Error('BROWSER_MISMATCH');
    if (page) return;
    if (starting) return starting;
    starting = (async () => {
      const binary = chromeBinary(browserName, platform, env, binaryExists);
      selectedBrowser = browserName;
      const windows = platform === 'win32';
      profile = mkdtempSync(join(tmpdir(), 'evowork-browser-'));
      if (researchProfile) {
        // Redirect responses must not establish a cookie for the next hop of this read.
        const directory = join(profile, 'Default');
        mkdirSync(directory);
        writeFileSync(
          join(directory, 'Preferences'),
          JSON.stringify({ profile: { default_content_setting_values: { cookies: 2 } } }),
        );
      }
      child = launchChrome(
        binary,
        [
          '--remote-debugging-port=0',
          ...(researchProfile ? ['--headless=new'] : ['--no-default-browser-check']),
          // 专用临时 profile 不使用用户登录钥匙串；隔离 HOME 时真实钥匙串会阻塞网络服务。
          ...(platform === 'darwin' ? ['--use-mock-keychain'] : []),
          // 仅专用窗口走软件渲染，减少 Windows 图形驱动初始化对启动的影响。
          ...(windows ? ['--disable-gpu', '--noerrdialogs'] : []),
          '--no-first-run',
          '--disable-background-networking',
          '--disable-extensions',
          '--disable-component-extensions-with-background-pages',
          `--user-data-dir=${profile}`,
          'about:blank',
        ],
        {
          stdio: 'ignore',
          detached: !windows,
          ...(windows ? windowsLaunchOptions(binary, env) : {}),
        },
      );
      child.on('error', close);
      child.on('exit', close);
      const { version, target } = await waitForDevTools(
        profile,
        fetchFn,
        lifetime.signal,
        windows ? 20000 : 8000,
      );
      browser = channel(version.webSocketDebuggerUrl, close);
      page = channel(target.webSocketDebuggerUrl, close);
      // 只允许一个顶层页面。独立子框架在页面会话下递归安装同一来源守卫。
      browser.on('Target.attachedToTarget', async ({ sessionId, targetInfo }) => {
        if (targetInfo.targetId !== target.id) {
          close();
          return;
        }
        // 保留主页面的监控会话。提前 detach 会释放其相关目标的调试暂停。
        await browser.send('Runtime.runIfWaitingForDebugger', {}, sessionId);
      });
      await browser.send('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: true,
        flatten: true,
        filter: [
          { type: 'tab', exclude: true },
          { type: 'browser', exclude: true },
          { type: 'browser_ui', exclude: true },
          {},
        ],
      });
      await browser.send('Browser.setDownloadBehavior', { behavior: 'deny' });
      page.on('Page.windowOpen', close);
      await page.send('Page.enable');
      mainFrameId = (await page.send('Page.getFrameTree')).frameTree.frame.id;
      page.on('Network.responseReceived', ({ type, frameId, response }) => {
        if (researchMode && type === 'Document' && frameId === mainFrameId) mainResponse = response;
      });
      await page.send('Network.enable');
      async function routeRequest({ requestId, request, resourceType, frameId }, sessionId) {
        // Fetch 请求 ID 属于发出事件的会话，不能跨框架回复。
        const respond = (method, params) => page.send(method, params, sessionId);
        // 研究只读取主文档；子资源不发送，不向用户索取一串广告/跟踪域授权。
        if (researchMode && (sessionId || resourceType !== 'Document' || frameId !== mainFrameId)) {
          await respond('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
          return;
        }
        // The navigation clock is cleared before the page is read. A document request that
        // arrives afterwards must not prompt or continue outside that read.
        if (researchMode && !navigation) {
          await respond('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(
            () => {},
          );
          return;
        }
        const current = navigation;
        const guard = (options) =>
          current
            ? current.guard(originGuard, request.url, options)
            : originGuard(request.url, { ...options, signal: lifetime.signal });
        try {
          if (researchMode && request.method !== 'GET') throw new Error('POLICY_DENIED');
          const grant = await guard({ research: researchMode });
          const signal = current?.signal ?? lifetime.signal;
          if (grant === 'proxy') {
            const target = httpUrl(request.url);
            const destination = await describeDestination(target, signal);
            signal.throwIfAborted();
            const plan = planPublicResearchHop(destination, 'proxy');
            if (plan.action === 'block') {
              await guard({
                research: true,
                block: { reason: plan.reason, addresses: plan.addresses },
              });
              throw new Error('POLICY_DENIED');
            }
            await respond('Fetch.continueRequest', { requestId });
            return;
          }
          if (grant === 'public-only') {
            const target = httpUrl(request.url);
            const destination = await describeDestination(target, signal);
            signal.throwIfAborted();
            const route =
              destination.kind === 'private' || destination.kind === 'local-name'
                ? 'direct'
                : await resolveResearchRoute(target, signal);
            signal.throwIfAborted();
            const document =
              destination.kind === 'public' && route === 'direct'
                ? await readPublicDocument(target, request.headers, signal)
                : undefined;
            signal.throwIfAborted();
            const plan = planPublicResearchHop(destination, route, document);
            if (plan.action === 'fulfill') {
              await respond('Fetch.fulfillRequest', { requestId, ...document });
              return;
            }
            if (plan.action === 'proxy') {
              const consent = await guard({ research: true, requireExplicit: 'proxy' });
              if (consent !== 'proxy') throw new Error('POLICY_DENIED');
              await respond('Fetch.continueRequest', { requestId });
              return;
            }
            await guard({
              research: true,
              block: { reason: plan.reason, addresses: plan.addresses },
            });
            throw new Error('POLICY_DENIED');
          }
          if (researchMode) throw new Error('POLICY_DENIED');
          await respond('Fetch.continueRequest', { requestId });
        } catch (error) {
          if (current?.signal.aborted) {
            // A stopped navigation may already have discarded this intercepted request.
            await respond('Fetch.failRequest', {
              requestId,
              errorReason: 'BlockedByClient',
            }).catch(() => {});
            return;
          }
          if (error.message === 'APP_DENIED') navigationError = new Error('POLICY_DENIED');
          else if (['POLICY_DENIED', 'PAGE_UNSUPPORTED', 'USER_STOPPED'].includes(error.message))
            navigationError = error;
          else navigationError = new Error('NAVIGATION_FAILED');
          await respond('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
        }
      }
      page.on('Fetch.requestPaused', routeRequest);
      await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      const attach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
      page.on('Target.attachedToTarget', async ({ sessionId, targetInfo, waitingForDebugger }) => {
        // 跨站登录框会拥有独立进程。子框架未暂停、无法装守卫、worker 或弹窗均关闭。
        if (targetInfo.type !== 'iframe' || !waitingForDebugger) return close();
        try {
          await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
          await page.send('Target.setAutoAttach', attach, sessionId);
          if (researchProfile)
            await page.send('Emulation.setScriptExecutionDisabled', { value: true }, sessionId);
          await page.send('Runtime.runIfWaitingForDebugger', {}, sessionId);
        } catch {
          close();
        }
      });
      await page.send('Target.setAutoAttach', attach);
    })();
    try {
      await starting;
    } catch (error) {
      close();
      // Windows 退出码可能按有符号的 32 位整数返回。只上报已知异常，不转发原始日志。
      if (platform === 'win32' && child?.exitCode >>> 0 === 0x80000003)
        throw new Error('BROWSER_WINDOWS_BREAKPOINT');
      throw error;
    } finally {
      starting = undefined;
    }
  }
  async function evaluate(expression) {
    const result = await page.send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error('BROWSER_ACTION_FAILED');
    return result.result.value;
  }
  async function currentOrigin() {
    if (!page || closed || researchProfile) throw new Error('USER_STOPPED');
    const { frameTree } = await page.send('Page.getFrameTree');
    return httpUrl(frameTree.frame.url).origin;
  }
  return {
    close,
    get browserName() {
      return selectedBrowser;
    },
    currentOrigin,
    async focusLogin() {
      const origin = await currentOrigin();
      await page.send('Page.bringToFront');
      return { origin, signal: lifetime.signal };
    },
    setOriginGuard(guard) {
      originGuard = guard;
    },
    async navigate(url, { research = false, browser: browserName } = {}) {
      await start(browserName);
      researchMode = research;
      mainResponse = undefined;
      await page.send('Network.setCacheDisabled', { cacheDisabled: research });
      await page.send('Network.setBypassServiceWorker', { bypass: research });
      await page.send('Emulation.setScriptExecutionDisabled', { value: research });
      navigationError = undefined;
      const current = navigationClock(navigationTimeoutMs, lifetime.signal);
      navigation = current;
      let unsubscribe, onAbort;
      const loaded = new Promise((resolve, reject) => {
        unsubscribe = page.on('Page.loadEventFired', resolve);
        onAbort = () => reject(current.signal.reason);
        current.signal.addEventListener('abort', onAbort, { once: true });
      });
      loaded.catch(() => {});
      try {
        const result = await page.send('Page.navigate', { url }, undefined, current.signal);
        if (navigationError) throw navigationError;
        if (result.errorText) throw new Error(research ? 'NAVIGATION_FAILED' : 'POLICY_DENIED');
        await loaded;
        if (navigationError) throw navigationError;
      } finally {
        unsubscribe();
        current.signal.removeEventListener('abort', onAbort);
        const timedOut = current.signal.reason?.message === 'TIMEOUT';
        current.finish();
        try {
          if (timedOut) await page.send('Page.stopLoading');
        } finally {
          navigation = undefined;
        }
      }
    },
    async research(kind, engine) {
      await start();
      if (navigationError) throw navigationError;
      if (!mainResponse || mainResponse.status >= 400) throw new Error('PAGE_HTTP_ERROR');
      if (!['text/html', 'application/xhtml+xml', 'text/plain'].includes(mainResponse.mimeType))
        throw new Error('PAGE_UNSUPPORTED');
      const { executionContextId } = await page.send('Page.createIsolatedWorld', {
        frameId: mainFrameId,
        worldName: 'evowork-research',
      });
      const result = await page.send('Runtime.evaluate', {
        expression: `(${researchDocument.toString()})(${JSON.stringify(kind)},${JSON.stringify(engine)})`,
        contextId: executionContextId,
        returnByValue: true,
      });
      if (result.exceptionDetails) throw new Error('BROWSER_ACTION_FAILED');
      return result.result.value;
    },
    async snapshot() {
      await start();
      if (navigationError) throw navigationError;
      const info = await evaluate(
        '({url: location.href, title: document.title, text: (document.body?.innerText ?? "").slice(0, 65536), scrollX: window.scrollX, scrollY: window.scrollY, oversizedField: [...document.querySelectorAll("input,textarea,[contenteditable]")].some(e => !["password", "file"].includes(e.type) && String(e.value ?? e.textContent ?? "").length > 65536), integrityText: JSON.stringify([(document.body?.innerText ?? ""), [...document.querySelectorAll("input,textarea,[contenteditable]")].filter(e => !["password", "file"].includes(e.type)).map(e => [e.name,e.value ?? e.textContent])])})',
      );
      if (info.oversizedField || Buffer.byteLength(info.integrityText) > 1024 * 1024)
        throw new Error('POLICY_DENIED');
      info.integrity = createHash('sha256').update(info.integrityText).digest('hex');
      delete info.integrityText;
      delete info.oversizedField;
      const root = await page.send('DOM.getDocument', { depth: -1, pierce: true });
      const elements = [];
      async function visit(node) {
        const attributes = Object.fromEntries(
          Array.from({ length: (node.attributes?.length ?? 0) / 2 }, (_, index) => [
            node.attributes[index * 2],
            node.attributes[index * 2 + 1],
          ]),
        );
        if (
          ['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT'].includes(node.nodeName) ||
          attributes.role === 'button' ||
          attributes.contenteditable === 'true'
        ) {
          if (elements.length >= 500) return;
          try {
            const { model } = await page.send('DOM.getBoxModel', { nodeId: node.nodeId });
            if (model.width > 0 && model.height > 0) {
              const object = await page.send('DOM.resolveNode', { nodeId: node.nodeId });
              const state = await page.send('Runtime.callFunctionOn', {
                objectId: object.object.objectId,
                functionDeclaration:
                  'function(){ return {text:(this.innerText || this.textContent || "").slice(0,1024), value:this.type === "password" ? "" : (this.value || "").slice(0,65536)} }',
                returnByValue: true,
              });
              elements.push({
                element_index: elements.length + 1,
                backendNodeId: node.backendNodeId,
                role: attributes.role ?? node.nodeName.toLowerCase(),
                label:
                  attributes['aria-label'] ??
                  attributes.title ??
                  attributes.placeholder ??
                  state.result.value.text,
                type: (attributes.type ?? '').toLowerCase(),
                editable:
                  ['INPUT', 'TEXTAREA'].includes(node.nodeName) ||
                  attributes.contenteditable === 'true',
                enabled:
                  !Object.hasOwn(attributes, 'disabled') && attributes['aria-disabled'] !== 'true',
                value: state.result.value.value,
                bounds: model.border,
              });
              await page.send('Runtime.releaseObject', { objectId: object.object.objectId });
            }
          } catch {
            /* 不可见/消失的元素不进入可操作清单。 */
          }
        }
        for (const child of [
          ...(node.children ?? []),
          ...(node.shadowRoots ?? []),
          ...(node.contentDocument ? [node.contentDocument] : []),
        ])
          await visit(child);
      }
      await visit(root.root);
      return { ...info, elements };
    },
    async screenshot() {
      await start();
      return (await page.send('Page.captureScreenshot', { format: 'png' })).data;
    },
    async action(name, element, args) {
      await start();
      if (navigationError) throw navigationError;
      if (name === 'browser_scroll') {
        const vertical = ['up', 'down'].includes(args.direction);
        const sign = ['down', 'right'].includes(args.direction) ? 1 : -1;
        await evaluate(
          `window.scrollBy(${vertical ? 0 : sign * args.pages * 500},${vertical ? sign * args.pages * 500 : 0})`,
        );
      } else if (name === 'browser_click') {
        const box = (await page.send('DOM.getBoxModel', { backendNodeId: element.backendNodeId }))
          .model.border;
        const x = (box[0] + box[4]) / 2,
          y = (box[1] + box[5]) / 2;
        const hit = await page.send('DOM.getNodeForLocation', {
          x: Math.floor(x),
          y: Math.floor(y),
        });
        const targetNode = await page.send('DOM.resolveNode', {
          backendNodeId: element.backendNodeId,
        });
        const hitNode = await page.send('DOM.resolveNode', { backendNodeId: hit.backendNodeId });
        try {
          const check = await page.send('Runtime.callFunctionOn', {
            objectId: targetNode.object.objectId,
            functionDeclaration: 'function(hit){return this === hit || this.contains(hit)}',
            arguments: [{ objectId: hitNode.object.objectId }],
            returnByValue: true,
          });
          if (check.result.value !== true) throw new Error('STALE_STATE');
        } finally {
          await page.send('Runtime.releaseObject', { objectId: targetNode.object.objectId });
          await page.send('Runtime.releaseObject', { objectId: hitNode.object.objectId });
        }
        await page.send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button: 'left',
          clickCount: 1,
        });
        await page.send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x,
          y,
          button: 'left',
          clickCount: 1,
        });
      } else {
        await page.send('DOM.focus', { backendNodeId: element.backendNodeId });
        if (name === 'browser_fill') {
          if (!element.editable) throw new Error('POLICY_DENIED');
          const resolved = await page.send('DOM.resolveNode', {
            backendNodeId: element.backendNodeId,
          });
          const changed = await page.send('Runtime.callFunctionOn', {
            objectId: resolved.object.objectId,
            functionDeclaration:
              'function(value){ if(this.tagName === "INPUT" || this.tagName === "TEXTAREA") { const proto = this.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype; Object.getOwnPropertyDescriptor(proto,"value").set.call(this,value); } else if(this.isContentEditable) this.textContent=value; else throw new Error(); this.dispatchEvent(new Event("input",{bubbles:true})); this.dispatchEvent(new Event("change",{bubbles:true})); }',
            arguments: [{ value: args.text }],
            returnByValue: true,
          });
          await page.send('Runtime.releaseObject', { objectId: resolved.object.objectId });
          if (changed.exceptionDetails) throw new Error('BROWSER_ACTION_FAILED');
        } else {
          const codes = {
            Enter: 13,
            Tab: 9,
            Escape: 27,
            Backspace: 8,
            Delete: 46,
            ArrowLeft: 37,
            ArrowUp: 38,
            ArrowRight: 39,
            ArrowDown: 40,
          };
          await page.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: args.key,
            windowsVirtualKeyCode: codes[args.key],
            ...(args.key === 'Enter' ? { text: '\r' } : {}),
          });
          await page.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: args.key,
            windowsVirtualKeyCode: codes[args.key],
          });
        }
      }
    },
    async download(input, filename, guard) {
      await start();
      let url = httpUrl(input),
        response;
      const controller = new AbortController();
      downloads.add(controller);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
      try {
        for (let hop = 0; hop < 6; hop++) {
          await guard(url.href);
          const cookies = (await page.send('Network.getCookies', { urls: [url.href] })).cookies;
          response = await fetchFn(url.href, {
            redirect: 'manual',
            signal,
            headers: cookies.length
              ? { Cookie: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ') }
              : {},
          });
          if ([301, 302, 303, 307, 308].includes(response.status)) {
            await response.body?.cancel();
            const location = response.headers.get('location');
            if (!location) throw new Error('DOWNLOAD_FAILED');
            url = httpUrl(new URL(location, url).href);
            continue;
          }
          break;
        }
        if (!response?.ok || !response.body) throw new Error('DOWNLOAD_FAILED');
        const limit = 50 * 1024 * 1024;
        if (Number(response.headers.get('content-length')) > limit) {
          await response.body.cancel();
          throw new Error('DOWNLOAD_TOO_LARGE');
        }
        const suggested =
          filename ??
          /filename="([^"\r\n]+)"/i.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
          basename(url.pathname) ??
          'download';
        const safe = basename(suggested)
          // eslint-disable-next-line no-control-regex -- 下载文件名的控制字符不能进入文件系统。
          .replace(/[\\/\x00-\x1f:*?"<>|]/g, '_')
          .slice(0, 180);
        if (!safe || safe === '.' || safe === '..') throw new Error('POLICY_DENIED');
        mkdirSync(downloadsDirectory, { recursive: true });
        const path = join(downloadsDirectory, `${randomUUID().slice(0, 8)}-${safe}`);
        if (closed) throw new Error('USER_STOPPED');
        const file = await open(path, 'wx', 0o600);
        let size = 0;
        try {
          for await (const chunk of response.body) {
            if (closed) throw new Error('USER_STOPPED');
            size += chunk.length;
            if (size > limit) throw new Error('DOWNLOAD_TOO_LARGE');
            await file.writeFile(chunk);
          }
          await file.close();
          return { path, bytes: size };
        } catch (error) {
          await file.close();
          await unlink(path);
          throw error;
        }
      } finally {
        downloads.delete(controller);
      }
    },
  };
}
