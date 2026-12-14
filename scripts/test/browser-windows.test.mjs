import { EventEmitter } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createBrowserDriver } from '../../plugins/connectors/browser/cdp.mjs';
import { createBrowserSession } from '../../plugins/connectors/browser/runtime.mjs';

const url = 'https://example.test/login';
const env = {
  PROGRAMFILES: 'C:\\Program Files',
  'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
  LOCALAPPDATA: 'C:\\Users\\用户 A\\AppData\\Local',
  USERPROFILE: 'C:\\Users\\用户 A',
  ELECTRON_RUN_AS_NODE: '1',
  EVOWORK_BROWSER_ROUTE_TOKEN: 'private',
};
const edge = win32.join(env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe');
const chrome = win32.join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe');

function setup(exitCode, installed = [edge, chrome]) {
  const launchChrome = vi.fn(() => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.signalCode = null;
    queueMicrotask(() => {
      child.exitCode = exitCode;
      child.emit('exit', exitCode, null);
    });
    return child;
  });
  const driver = createBrowserDriver({
    platform: 'win32',
    env,
    binaryExists: (path) => installed.includes(path),
    launchChrome,
  });
  const ask = vi.fn(async () => 'confirm');
  const session = createBrowserSession({ driver, ask });
  return { session, ask, launchChrome };
}

it.each([
  ['browser_login', {}, chrome, -2147483645],
  ['browser_navigate', { browser: 'edge' }, edge, 0x80000003],
])(
  '%s 在 Windows 启动时遇到断点异常，保留原因且不换浏览器重试',
  async (tool, args, binary, code) => {
    const { session, ask, launchChrome } = setup(code);
    await expect(session.call(tool, { url, ...args })).rejects.toThrow(
      'BROWSER_WINDOWS_BREAKPOINT',
    );
    expect(ask).toHaveBeenCalledTimes(1);
    expect(launchChrome).toHaveBeenCalledTimes(1);
    const [file, flags, options] = launchChrome.mock.calls[0];
    expect(file).toBe(binary);
    expect(options.cwd).toBe(win32.dirname(binary));
    expect(options.env.USERPROFILE).toBe(env.USERPROFILE);
    expect(options.env).not.toHaveProperty('ELECTRON_RUN_AS_NODE');
    expect(options.env).not.toHaveProperty('EVOWORK_BROWSER_ROUTE_TOKEN');
    expect(flags).toContain('--disable-gpu');
    expect(flags).toContain('about:blank');
    expect(flags).not.toContain(url);
    expect(flags).not.toContain('--no-sandbox');
    const profile = flags.find((flag) => flag.startsWith('--user-data-dir=')).split('=')[1];
    expect(profile).toContain('evowork-browser-');
    await vi.waitFor(() => expect(existsSync(profile)).toBe(false));
  },
);

it('指定 Edge 但未安装时不会改用 Chrome，工具参数不能指定路径', async () => {
  const { session, launchChrome } = setup(1, [chrome]);
  await expect(session.call('browser_navigate', { url, browser: 'C:\\fake.exe' })).rejects.toThrow(
    'POLICY_DENIED',
  );
  await expect(session.call('browser_login', { url, browser: 'edge' })).rejects.toThrow(
    'EDGE_UNAVAILABLE',
  );
  expect(launchChrome).not.toHaveBeenCalled();
});

it('端口先于页面就绪时等待同一进程，交还后继续使用 Edge，拒绝中途换浏览器', async () => {
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send(raw) {
      const { id, method } = JSON.parse(raw);
      const result =
        method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main', url } } } : {};
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id, result }) }));
      if (method === 'Page.navigate')
        this.dispatchEvent(
          new MessageEvent('message', { data: JSON.stringify({ method: 'Page.loadEventFired' }) }),
        );
    }
    close() {}
  }
  vi.stubGlobal('WebSocket', Socket);
  const child = new EventEmitter();
  const launchChrome = vi.fn((_binary, flags) => {
    const profile = flags.find((flag) => flag.startsWith('--user-data-dir=')).split('=')[1];
    writeFileSync(join(profile, 'DevToolsActivePort'), '4321\r\n/devtools/browser/test\r\n');
    return child;
  });
  let attempts = 0;
  const fetchFn = async (input) => {
    if (input.endsWith('/json/version'))
      return Response.json({ webSocketDebuggerUrl: 'ws://127.0.0.1:4321/devtools/browser/test' });
    if (++attempts === 1) return Response.json([]);
    return Response.json([
      {
        type: 'page',
        id: 'blank',
        webSocketDebuggerUrl: 'ws://127.0.0.1:4321/devtools/page/blank',
      },
    ]);
  };
  const driver = createBrowserDriver({
    platform: 'win32',
    env,
    binaryExists: (file) => file === edge,
    launchChrome,
    fetchFn,
  });
  const ask = vi.fn(async (_message, choices) =>
    choices?.includes('resume_browser') ? 'resume_browser' : 'confirm',
  );
  const session = createBrowserSession({ driver, ask });
  try {
    await session.call('browser_navigate', { url, browser: 'edge' });
    await session.call('browser_login', {});
    expect(ask.mock.calls.at(-1)[0]).toContain('Edge');
    await session.call('browser_navigate', { url });
    await expect(session.call('browser_navigate', { url, browser: 'chrome' })).rejects.toThrow(
      'BROWSER_MISMATCH',
    );
    expect(launchChrome).toHaveBeenCalledTimes(1);
    expect(attempts).toBe(2);
  } finally {
    session.stop();
    vi.unstubAllGlobals();
  }
});
