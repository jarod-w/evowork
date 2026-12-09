/** Run after build with Electron. Both a direct fixture and a PAC-selected proxy are reachable. */
const { app, session } = require('electron');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const profile = mkdtempSync(join(tmpdir(), 'evowork-pac-'));
app.setPath('userData', profile);

async function verify() {
  const { createBrowserDriver } = await import('../plugins/connectors/browser/cdp.mjs');
  const { createBrowserSession } = await import('../plugins/connectors/browser/runtime.mjs');
  const { createBrowserRouteHost } = await import('../apps/desktop/dist/main/browser-route.js');
  const requests = [];
  const servers = [];
  async function listen(handler) {
    const server = createServer(handler);
    servers.push(server);
    await new Promise((resolve, reject) =>
      server.once('error', reject).listen(0, '127.0.0.1', resolve),
    );
    return server.address().port;
  }
  const system = session.fromPartition('pac-verification');
  const resolver = createBrowserRouteHost((url) => system.resolveProxy(url));
  let research;
  try {
    const direct = await listen((_req, res) => {
      requests.push('direct');
      res.end('direct fixture');
    });
    const target = 'http://research.example.test:' + direct + '/article';
    const proxy = await listen((req, res) => {
      if (req.url !== target) {
        res.writeHead(404).end();
        return;
      }
      requests.push('proxy');
      res
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end('<main>经企业代理读取的正文</main>');
    });
    const pac = await listen((_req, res) =>
      res
        .writeHead(200, { 'content-type': 'application/x-ns-proxy-autoconfig' })
        .end(
          'function FindProxyForURL(url, host) { return host === "research.example.test" ? "PROXY 127.0.0.1:' +
            proxy +
            '; DIRECT" : "DIRECT"; }',
        ),
    );
    const pacUrl = 'http://127.0.0.1:' + pac + '/test.pac';
    await system.setProxy({ mode: 'pac_script', pacScript: pacUrl });
    assert.match(await system.resolveProxy(target), /^PROXY /);
    await resolver.ready;
    Object.assign(process.env, resolver.environment);
    const localOrigin = 'http://127.0.0.1:' + direct;
    assert.equal(await (await fetch(localOrigin)).text(), 'direct fixture');
    requests.length = 0;
    let approvals = 0;
    research = createBrowserSession({
      driver: createBrowserDriver({
        launchChrome(binary, args, options) {
          return spawn(
            binary,
            [
              '--proxy-pac-url=' + pacUrl,
              '--host-resolver-rules=MAP research.example.test 127.0.0.1',
              ...args,
            ],
            options,
          );
        },
        async readPublicDocument() {
          await fetch(localOrigin);
          throw new Error('unexpected pinned transport');
        },
      }),
      ask: async (_message, choices) => {
        if (choices.includes('research_task')) return 'research_task';
        assert.deepEqual(requests, []);
        approvals++;
        return 'confirm';
      },
    });
    const result = await research.call('browser_read_page', { url: target });
    assert.match(result.content[0].text, /经企业代理读取的正文/);
    assert.equal(approvals, 1);
    assert.deepEqual(requests, ['proxy']);
    process.stdout.write(
      'PAC selected the proxy; consent preceded the request; the reachable direct origin received zero research requests.\n',
    );
  } finally {
    research?.stop();
    resolver.close();
    await Promise.all(
      servers.map(
        (server) =>
          new Promise((resolve) => {
            server.close(resolve);
            server.closeAllConnections();
          }),
      ),
    );
  }
}
app
  .whenReady()
  .then(verify)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
app.on('quit', () => rmSync(profile, { recursive: true, force: true, maxRetries: 3 }));
