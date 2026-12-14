import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { expect, test } from './fixtures.mjs';

test('首次登录从当前任务授权，人工接管并交还后才读取同一窗口', async ({ page, electronApp }) => {
  await verifyLogin(page, electronApp, 'Chrome');
});

if (process.platform === 'win32') {
  test('Windows 指定 Edge 登录，授权后在同一窗口交还操作', async ({ page, electronApp }) => {
    await verifyLogin(page, electronApp, 'Edge');
  });
}

async function verifyLogin(page, electronApp, browser) {
  const marker = randomUUID();
  const inbox = randomUUID();
  const privateText = randomUUID();
  let visits = 0;
  let release = false;
  let arrived = false;
  let frameVisits = 0;
  let frameReady = false;
  const server = createServer((req, res) => {
    visits++;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/login') {
      res.setHeader('Set-Cookie', 'fixture=interactive; HttpOnly; SameSite=Strict');
      res.end(`<iframe src="http://localhost:${server.address().port}/frame"></iframe>
        <script>setInterval(async()=>{if(await (await fetch('/poll')).text()==='yes') location.replace('/inbox')},150)</script>`);
    } else if (req.url === '/frame') {
      frameVisits++;
      res.end(`<p>${privateText}</p><input type="password"><script>fetch('/frame-ready')</script>`);
    } else if (req.url === '/frame-ready') {
      frameReady = true;
      res.end('');
    } else if (req.url === '/poll') res.end(release ? 'yes' : 'no');
    else if (req.url === '/inbox' && req.headers.cookie === 'fixture=interactive') {
      arrived = true;
      res.end(`<title>收件箱</title><p>${inbox}</p>`);
    } else res.end('');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/login';
  try {
    await electronApp.evaluate(
      (_electron, { marker, url, browser }) => {
        const gateway = globalThis.__evoworkE2E.gateway;
        for (const [index, name] of ['browser_login', 'browser_snapshot'].entries()) {
          gateway.scriptWhen(
            name,
            (view) =>
              view.text.includes(marker) &&
              view.calls.length === index &&
              view.tools.some((t) => t.endsWith(name)),
            {
              tool: (body) => {
                const flatten = (list) =>
                  list.flatMap((t) => (t.tools ? flatten(t.tools) : [t.name]));
                return flatten(JSON.parse(body).tools).find((t) => t?.endsWith(name));
              },
              args: index === 0 ? { url, ...(browser === 'Edge' ? { browser: 'edge' } : {}) } : {},
            },
          );
        }
        gateway.scriptWhen(
          'done',
          (view) => view.text.includes(marker) && view.calls.length === 2,
          { kind: 'text', text: '登录验收完成 ' + marker },
        );
      },
      { marker, url, browser },
    );
    const input = page.getByLabel('需求输入');
    const send = page.getByRole('button', { name: '发送', exact: true });
    const request =
      browser === 'Edge' ? '用 Edge 登录邮箱 ' + marker : '用 Chrome login 一下 QQ 邮箱 ' + marker;
    await input.fill(request + ' 密码是example123');
    await send.click();
    await expect(page.getByText(/请从消息中移除密码/)).toBeVisible();
    await input.fill(request);
    await send.click();
    const trust = page.getByRole('alertdialog', { name: '启用浏览器并继续任务？' });
    await trust.getByRole('button', { name: '取消' }).click();
    await expect(input).toHaveValue(request);
    await send.click();
    await trust.getByRole('button', { name: '信任并继续' }).click();
    const origin = page.getByRole('alertdialog').filter({ hasText: '允许读取和操作网站' });
    await expect(origin).toBeVisible({ timeout: 45000 });
    await expect(origin).toContainText(browser);
    expect(visits).toBe(0);
    await origin.getByRole('button', { name: '确认本次动作' }).click();
    const frame = page.getByRole('alertdialog').filter({ hasText: 'http://localhost:' });
    await expect(frame).toBeVisible();
    expect(frameVisits).toBe(0);
    await frame.getByRole('button', { name: '确认本次动作' }).click();
    await expect.poll(() => frameReady).toBe(true);
    const resume = page.getByRole('button', { name: '继续执行', exact: true });
    await expect(resume).toBeVisible();
    expect(visits).toBeGreaterThan(0);
    release = true;
    await expect.poll(() => arrived).toBe(true);
    expect(
      await electronApp.evaluate(() =>
        globalThis.__evoworkE2E.gateway.matchedBody('browser_snapshot'),
      ),
    ).toBeUndefined();
    await resume.click();
    await expect(page.getByText('登录验收完成 ' + marker)).toBeVisible();
    const body = await electronApp.evaluate(() =>
      globalThis.__evoworkE2E.gateway.matchedBody('done'),
    );
    expect(body).toContain(inbox);
    expect(body).not.toContain(privateText);
    expect(body).not.toContain('example123');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
