import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures.mjs';

// 安装检查不发送任务、无需模型凭据；业务执行另见 hub-fixed.real.spec.mjs。
const validationDir = process.env.EVOWORK_UI_HUB_VALIDATION_DIR;
test.skip(!validationDir, '需要本机签名验证包 EVOWORK_UI_HUB_VALIDATION_DIR');
test.use({
  desktopEnv: validationDir
    ? {
        EVOWORK_UI_MEMORY_IMPORT: 'disabled',
        EVOWORK_HUB_BUNDLE: join(validationDir, 'bundle'),
        EVOWORK_UI_HUB_FIXTURE_KEYFILE: join(validationDir, 'public-keys.json'),
      }
    : {},
});

test('修复后 Hub 全部有效包通过真实界面安装，吊销包不可发现', async ({ page }, info) => {
  test.setTimeout(240_000);
  const signed = JSON.parse(readFileSync(join(validationDir, 'bundle/index.json'), 'utf8'));
  const index = JSON.parse(signed.payloadJson);
  const expected = index.items.filter((x) => x.id !== 'mergerinfo');
  const tabs = { skill: '技能', expert: '专家', connector: '连接器' };
  const rows = [];
  const persist = () =>
    writeFileSync(
      info.outputPath('installations.json'),
      JSON.stringify({ scope: 'installation-only-no-model-call', rows }, null, 2),
    );

  await page.getByRole('button', { name: '插件', exact: true }).click();
  expect((await page.evaluate(() => window.evowork.refreshHub())).ok).toBe(true);
  const catalog = await page.evaluate(() => window.evowork.getCatalog());
  expect(catalog.hub.status.expired).toBe(false);
  expect(catalog.hub.entries.map((x) => `${x.kind}:${x.id}`).sort()).toEqual(
    expected.map((x) => `${x.kind}:${x.id}`).sort(),
  );
  expect(index.revoked.some((x) => x.id === 'mergerinfo')).toBe(true);
  expect(catalog.hub.entries.some((x) => x.id === 'mergerinfo')).toBe(false);

  for (const item of expected) {
    await page.getByRole('tab', { name: '发现', exact: true }).click();
    await page.getByRole('tab', { name: tabs[item.kind], exact: true }).click();
    await page
      .getByRole('searchbox', { name: `搜索${tabs[item.kind]}` })
      .fill(item.interface.displayName);
    const card = page
      .locator('.ew-item-card')
      .filter({ has: page.getByText(item.interface.displayName, { exact: true }) });
    await expect(card).toHaveCount(1);
    await card.getByRole('button', { name: '安装', exact: true }).click();
    const ordinary = page.getByRole('dialog', { name: '安装前请确认', exact: true });
    const highRisk = page.getByRole('alertdialog', { name: '高风险内容', exact: true });
    await expect
      .poll(async () => (await ordinary.count()) + (await highRisk.count()))
      .toBeGreaterThan(0);
    if (await highRisk.count()) {
      await highRisk.getByRole('textbox').fill(item.id);
      await highRisk.getByRole('button', { name: '安装', exact: true }).click();
    } else {
      await ordinary.getByRole('checkbox').check();
      await ordinary.getByRole('button', { name: '安装', exact: true }).click();
    }
    await expect(card.getByText('已安装', { exact: true })).toBeVisible({ timeout: 90_000 });
    const installed = await page.evaluate(() => window.evowork.getCatalog());
    const list =
      item.kind === 'skill'
        ? installed.skills
        : item.kind === 'expert'
          ? installed.experts
          : installed.connectors;
    const record = list.find((x) => x.id === item.id);
    expect(record, `${item.kind}:${item.id}`).toBeTruthy();
    rows.push({
      kind: item.kind,
      id: item.id,
      version: item.version,
      packageSha256: item.package.sha256,
      installed: true,
      source: record.source,
    });
    persist();
  }
  expect(rows).toHaveLength(37);
  const startup = await page.evaluate(() => window.evowork.getStartup());
  expect(startup.tasks).toHaveLength(0);
  await page.screenshot({ path: info.outputPath('all-installed.png') });
});
