/** 真实 Chrome + 合成公网响应，验证公开研究授权的逐跳边界。 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { createBrowserDriver } from '../plugins/connectors/browser/cdp.mjs';
import {
  describeResearchDestination,
  publicDocument,
} from '../plugins/connectors/browser/public-document.mjs';
import { createBrowserSession } from '../plugins/connectors/browser/runtime.mjs';

let blockedRequests = 0;
const cookies = [];

const blocked = createServer((req, res) => {
  blockedRequests++;
  if (req.url === '/slow') return;
  if (req.url.startsWith('/cookie/')) {
    cookies.push([req.url, req.headers.cookie ?? '']);
    if (req.url === '/cookie/start') res.setHeader('Set-Cookie', 'fixture=interactive; Path=/');
    if (req.url === '/cookie/report') {
      res
        .writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        .end(req.headers.cookie === 'fixture=interactive' ? '中文报表' : 'English report');
      return;
    }
    if (req.url === '/cookie/read') {
      res
        .writeHead(302, { location: '/cookie/article', 'set-cookie': 'redirect=research; Path=/' })
        .end();
      return;
    }
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<title>测试网页</title><main>经单次确认读取的正文</main>');
});
await new Promise((resolve) => blocked.listen(0, '127.0.0.1', resolve));
const blockedUrl = `http://127.0.0.1:${blocked.address().port}`;
try {
  // 用合成公网响应验证真实 Chromium 的逐跳请求拦截，不访问外网。
  const grantPrompts = [];
  const publicSession = createBrowserSession({
    driver: createBrowserDriver({
      resolveResearchRoute: async () => 'direct',
      describeDestination: (target, signal) =>
        target.hostname === 'public.example.test'
          ? { kind: 'public', addresses: ['1.1.1.1'] }
          : describeResearchDestination(target, signal),
      readPublicDocument: async (target, headers, signal) => {
        if (target.hostname !== 'public.example.test')
          return publicDocument(target, headers, signal);
        if (target.pathname === '/redirect')
          return {
            responseCode: 302,
            responseHeaders: [{ name: 'location', value: blockedUrl }],
            body: '',
          };
        return {
          responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }],
          body: Buffer.from('<title>公开资料</title><main>已核实的正文</main>').toString('base64'),
        };
      },
    }),
    ask: async (message, choices) => {
      grantPrompts.push(message);
      return choices.includes('research_task') ? 'research_task' : false;
    },
  });
  try {
    const page = await publicSession.call('browser_read_page', {
      url: 'https://public.example.test/doc',
    });
    assert.match(page.content[0].text, /已核实的正文/);
    await assert.rejects(
      publicSession.call('browser_read_page', { url: 'https://public.example.test/redirect' }),
    );
    assert.equal(grantPrompts.length, 2);
    assert.ok(grantPrompts[1].includes(blockedUrl));
    assert.equal(blockedRequests, 0);
  } finally {
    publicSession.stop();
  }
  // A pinned public address refused the connection. Confirming must not hand it to Chrome.
  const refused = createBrowserSession({
    driver: createBrowserDriver({
      resolveResearchRoute: async () => 'direct',
      describeDestination: async () => ({ kind: 'public', addresses: ['1.1.1.1'] }),
      readPublicDocument: (_target, headers, signal) =>
        publicDocument(new URL('https://1.1.1.1/'), headers, signal, {
          resolve: async () => [{ address: '1.1.1.1', family: 4 }],
          interfaces: () => ({}),
          get() {
            const request = new EventEmitter();
            queueMicrotask(() =>
              request.emit('error', Object.assign(new Error(), { code: 'ECONNREFUSED' })),
            );
            return request;
          },
        }),
    }),
    ask: async (message, choices) => {
      if (choices.includes('research_task')) return 'research_task';
      assert.match(message, /1\.1\.1\.1/);
      assert.match(message, /不会改走浏览器/);
      return 'confirm';
    },
  });
  try {
    await assert.rejects(
      refused.call('browser_read_page', { url: 'https://public.example.test/doc' }),
      /POLICY_DENIED/,
    );
    assert.equal(blockedRequests, 0);
  } finally {
    refused.stop();
  }
  // The system route is an explicit proxy. The fixture is loopback, so the test classifies it
  // as unresolved; real private addresses are refused above. Approval waits longer than the
  // navigation budget, and only then does Chrome connect.
  const proxyDestination = async () => ({ kind: 'unresolved', addresses: [] });
  let confirmations = 0;
  const proxy = createBrowserSession({
    driver: createBrowserDriver({
      resolveResearchRoute: async () => 'proxy',
      describeDestination: proxyDestination,
    }),
    ask: async (message, choices) => {
      if (choices?.includes('research_task')) return 'research_task';
      assert.match(message, /系统代理/);
      if (++confirmations !== 1) return 'deny';
      const before = blockedRequests;
      await new Promise((resolve) => setTimeout(resolve, 31000));
      assert.equal(blockedRequests, before);
      return 'confirm';
    },
  });
  try {
    const doc = await proxy.call('browser_read_page', { url: blockedUrl });
    assert.match(doc.content[0].text, /经单次确认读取的正文/);
    assert.equal(blockedRequests, 1);
    await assert.rejects(proxy.call('browser_read_page', { url: blockedUrl }), /POLICY_DENIED/);
    assert.equal(confirmations, 2);
    assert.equal(blockedRequests, 1);
  } finally {
    proxy.stop();
  }
  // Both routes are reachable. The route is an explicit proxy: no pinned direct request is allowed.
  let directRequests = 0;
  let explicit = 0;
  const downloadsDirectory = mkdtempSync(join(tmpdir(), 'evowork-research-download-'));
  const isolated = createBrowserSession({
    driver: createBrowserDriver({
      downloadsDirectory,
      resolveResearchRoute: async () => 'proxy',
      describeDestination: proxyDestination,
      readPublicDocument: async () => {
        directRequests++;
        throw new Error('unexpected direct request');
      },
    }),
    ask: async (message, choices) => {
      if (choices?.includes('research_task')) return 'research_task';
      if (message.includes('系统代理')) {
        explicit++;
        assert.equal(
          cookies.some(([path]) => path === '/cookie/read'),
          false,
        );
      }
      return 'confirm';
    },
  });
  try {
    await isolated.call('browser_navigate', { url: blockedUrl + '/cookie/start' });
    await isolated.call('browser_navigate', { url: blockedUrl + '/cookie/before' });
    const result = await isolated.call('browser_read_page', {
      url: blockedUrl + '/cookie/read',
    });
    assert.match(result.content[0].text, /经单次确认读取的正文/);
    const download = await isolated.call('browser_download', {
      url: blockedUrl + '/cookie/report',
    });
    assert.equal(readFileSync(JSON.parse(download.content[0].text).path, 'utf8'), '中文报表');
    await isolated.call('browser_navigate', { url: blockedUrl + '/cookie/after' });
    assert.equal(directRequests, 0);
    assert.equal(explicit, 1);
    assert.deepEqual(cookies, [
      ['/cookie/start', ''],
      ['/cookie/before', 'fixture=interactive'],
      ['/cookie/read', ''],
      ['/cookie/article', ''],
      ['/cookie/report', 'fixture=interactive'],
      ['/cookie/after', 'fixture=interactive'],
    ]);
  } finally {
    isolated.stop();
    rmSync(downloadsDirectory, { recursive: true, force: true });
  }

  const slow = createBrowserSession({
    driver: createBrowserDriver({
      navigationTimeoutMs: 1000,
      resolveResearchRoute: async () => 'proxy',
      describeDestination: proxyDestination,
    }),
    ask: async () => 'confirm',
  });
  try {
    await assert.rejects(slow.call('browser_read_page', { url: blockedUrl + '/slow' }), /TIMEOUT/);
    const next = await slow.call('browser_read_page', { url: blockedUrl });
    assert.match(next.content[0].text, /经单次确认读取的正文/);
  } finally {
    slow.stop();
  }
} finally {
  blocked.closeAllConnections();
  await new Promise((resolve) => blocked.close(resolve));
}
console.log('公开正文、内网拒绝、代理慢审批与直连失败拒绝均通过');
