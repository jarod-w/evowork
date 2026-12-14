#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { TOOLS, createBrowserSession } from './runtime.mjs';
import { createBrowserDriver } from './cdp.mjs';
import { RESEARCH_ERRORS } from './research.mjs';
import { assessComputerUseAction } from './vendor/policy.mjs';

const errors = {
  ...RESEARCH_ERRORS,
  LOGIN_ORIGIN_CHANGED: '登录后网站已改变，未读取页面。请确认新的网址后在新任务中重试。',
  BROWSER_UNAVAILABLE: '未能启动独立浏览器，请检查 Chrome 或 Chromium 安装。',
  BROWSER_START_TIMEOUT: '独立浏览器启动超时。请检查是否有启动弹窗或组织策略限制本地调试。',
  EDGE_UNAVAILABLE: '未找到 Windows 版 Microsoft Edge，未切换浏览器。请检查安装。',
  BROWSER_MISMATCH: '当前交互窗口使用另一款浏览器。如需更换，请新建任务。',
  BROWSER_WINDOWS_BREAKPOINT:
    'Windows 浏览器启动时异常退出（0x80000003）。请记录浏览器版本和 Windows 事件查看器中的故障模块。不要改用命令行或其它浏览器自动重试。',
  APP_DENIED: '用户未同意或等待超时，操作已停止。不要改用其他工具重试。',
  USER_STOPPED: '浏览器已关闭或操作已停止。请勿自动重试。',
};
const pending = new Map();
let session,
  threadId,
  running,
  initialized = false;
function send(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}
function ask(message, choices = ['confirm', 'deny'], signal) {
  signal?.throwIfAborted();
  const id = `browser_${randomUUID()}`;
  return new Promise((resolve) => {
    const cancel = () => {
      send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } });
      finish();
    };
    const timer = setTimeout(cancel, choices.includes('resume_browser') ? 300000 : 120000);
    function finish(reply) {
      if (!pending.has(id)) return;
      pending.delete(id);
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      const scope = reply?.content?.scope;
      if (reply?.action === 'accept' && typeof scope === 'string' && choices.includes(scope)) {
        resolve(scope === 'deny' ? 'deny' : scope);
        return;
      }
      // 拒绝会记住这个来源。超时、取消和缺回复可以重试。
      resolve(reply?.action === 'decline' ? 'deny' : 'cancel');
    }
    pending.set(id, { finish, cancel });
    signal?.addEventListener('abort', cancel, { once: true });
    send({
      jsonrpc: '2.0',
      id,
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message,
        requestedSchema: {
          type: 'object',
          properties: { scope: { type: 'string', enum: choices } },
          required: ['scope'],
        },
      },
    });
  });
}
function stop() {
  session?.stop();
  for (const request of pending.values()) request.cancel();
}
async function handle(message) {
  if (message.jsonrpc !== '2.0') return;
  if (message.method === undefined) {
    // A reply may arrive after its approval was cancelled. JSON-RPC replies get no reply.
    pending.get(message.id)?.finish(message.result);
    return;
  }
  if (message.method === 'notifications/cancelled') {
    if (message.params?.requestId === running) stop();
    return;
  }
  if (message.id === undefined) return;
  const result = (value) => send({ jsonrpc: '2.0', id: message.id, result: value });
  if (message.method === 'initialize') {
    initialized = true;
    result({
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'evowork-browser', version: '1.0.0' },
    });
    return;
  }
  if (!initialized) {
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32002, message: 'Not initialized' } });
    return;
  }
  if (message.method === 'tools/list') {
    result({ tools: TOOLS });
    return;
  }
  if (message.method === 'ping') {
    result({});
    return;
  }
  if (message.method !== 'tools/call') {
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
    return;
  }
  try {
    const meta = message.params?._meta;
    if (
      !meta ||
      typeof meta.threadId !== 'string' ||
      !meta.threadId ||
      typeof meta.sessionId !== 'string' ||
      !meta.sessionId ||
      running !== undefined
    )
      throw new Error('POLICY_DENIED');
    running = message.id;
    if (threadId !== meta.threadId) {
      stop();
      threadId = meta.threadId;
      session = createBrowserSession({
        driver: createBrowserDriver(),
        ask,
        assessAction: assessComputerUseAction,
      });
    }
    result(await session.call(message.params.name, message.params.arguments ?? {}));
  } catch (error) {
    // 不把 HTTP 正文、页面 JS 异常、cookies 或模型输入复制进错误日志。
    const code = /^[A-Z_]+$/.test(error.message) ? error.message : 'INTERNAL';
    result({
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: false,
            code,
            ...(errors[code] ? { message: errors[code] } : {}),
            requires_refresh: code === 'STALE_STATE',
          }),
        },
      ],
    });
  } finally {
    if (running === message.id) running = undefined;
  }
}
const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  try {
    void handle(JSON.parse(line));
  } catch {
    /* 畸形帧不回显正文。 */
  }
});
lines.on('close', stop);
process.on('SIGTERM', () => {
  stop();
  process.exit(0);
});
process.on('exit', stop);
