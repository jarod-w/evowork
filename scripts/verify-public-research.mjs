/** 真实 Chrome + 合成公网响应，验证公开研究授权的逐跳边界。 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createBrowserDriver } from '../plugins/connectors/browser/cdp.mjs';
import { publicDocument } from '../plugins/connectors/browser/public-document.mjs';
import { createBrowserSession } from '../plugins/connectors/browser/runtime.mjs';

let blockedRequests = 0;
const blocked = createServer((_req, res) => {
  blockedRequests++;
  res.end();
});
await new Promise((resolve) => blocked.listen(0, '127.0.0.1', resolve));
const blockedUrl = `http://127.0.0.1:${blocked.address().port}`;
try {
  // 用合成公网响应验证真实 Chromium 的逐跳请求拦截，不访问外网。
  const grantPrompts = [];
  const publicSession = createBrowserSession({
    driver: createBrowserDriver({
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
} finally {
  blocked.closeAllConnections();
  await new Promise((resolve) => blocked.close(resolve));
}
console.log('公开研究正文读取、重定向单独确认和拒绝后零请求通过');
