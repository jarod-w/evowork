/**
 * 真 Electron / 内核 / browser MCP。模型响应可控。
 * 公开网页研究不把本机和内网交给浏览器；回环地址确认之后仍然零请求。
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { expect, startTaskInWorkspace, test } from './fixtures.mjs';
import { trustBrowserConnector } from './browser-connector.mjs';

async function scriptRead(electronApp, marker, url, id) {
  await electronApp.evaluate(
    (_electron, { marker, url, id }) => {
      const gateway = globalThis.__evoworkE2E.gateway;
      gateway.scriptWhen(
        `${marker}-read`,
        (view) =>
          view.text.includes(marker) &&
          view.calls.length === 0 &&
          view.tools.some((tool) => tool.endsWith('browser_read_page')),
        {
          tool: (body) => {
            const flatten = (list) =>
              list.flatMap((entry) => (entry.tools ? flatten(entry.tools) : [entry.name]));
            return flatten(JSON.parse(body).tools).find((tool) =>
              tool?.endsWith('browser_read_page'),
            );
          },
          args: { url },
        },
      );
      gateway.scriptWhen(
        `${marker}-reply`,
        (view) => view.text.includes(marker) && view.calls.length === 1,
        { kind: 'text', text: `验收回答 ${marker}。[[cite:${id}]]` },
      );
    },
    { marker, url, id },
  );
}

for (const accepted of [true, false]) {
  test(`公开资料：${accepted ? '确认本机地址后仍拒绝，零请求且引用不可点击' : '拒绝后零请求、编造引用不可点击'}`, async ({
    page,
    electronApp,
  }, testInfo) => {
    let requests = 0;
    const server = createServer((_req, res) => {
      requests++;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<title>本机官方研究报告</title><main><h1>研究报告</h1><p>${'可核对的公开正文。'.repeat(20)}</p></main>`,
      );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/report`;
    const id = `web_${createHash('sha256').update(url).digest('hex').slice(0, 16)}`;
    const marker = `WEB-${accepted ? 'ACCEPT' : 'DENY'}-${Date.now()}`;
    try {
      await trustBrowserConnector(page);
      await page.screenshot({ path: testInfo.outputPath('browser-connector-trusted.png') });
      await page.getByRole('button', { name: '新建任务', exact: true }).first().click();
      await scriptRead(electronApp, marker, url, id);
      await startTaskInWorkspace(page, electronApp, `读取公开资料并给出来源 ${marker}`);
      const first = page.getByLabel('需要你确认');
      await expect(first).toBeVisible({ timeout: 90_000 });
      const native = first.getByRole('button', { name: '允许这一次', exact: true });
      if (await native.count()) await native.click();
      const origin = page.getByRole('alertdialog').filter({ hasText: '允许读取网站' });
      await expect(origin).toBeVisible({ timeout: 90_000 });
      await expect(origin).toContainText(`http://127.0.0.1:${server.address().port}`);
      expect(requests, '授权之前就访问了页面').toBe(0);
      await origin
        .getByRole('button', { name: accepted ? '确认本次动作' : '不允许', exact: true })
        .click();
      if (accepted) {
        const blocked = page.getByRole('alertdialog').filter({ hasText: '目的地是本机或内网' });
        await expect(blocked).toBeVisible({ timeout: 90_000 });
        await expect(blocked).toContainText('127.0.0.1');
        await expect(blocked).toContainText('公开网页研究不会把这个请求交给浏览器');
        expect(requests, '确认公开研究之后仍然不能访问本机').toBe(0);
        await blocked.getByRole('button', { name: '不允许', exact: true }).click();
      }
      await expect(page.getByText(`验收回答 ${marker}。`, { exact: false })).toBeVisible({
        timeout: 90_000,
      });
      await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', 'idle');
      expect(requests).toBe(0);
      await expect(page.locator('.ew-web-citation')).toHaveCount(0);
      await expect(page.getByText('[来源不可用]', { exact: true })).toBeVisible();
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
}
