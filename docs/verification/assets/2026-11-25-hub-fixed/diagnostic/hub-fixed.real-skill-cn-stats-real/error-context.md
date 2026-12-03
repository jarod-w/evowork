# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> skill: cn-stats
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:230:3

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('dialog', { name: '安装前请确认', exact: true })
Expected: visible
Timeout: 20000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('dialog', { name: '安装前请确认', exact: true }) with timeout 20000ms
  - waiting for getByRole('dialog', { name: '安装前请确认', exact: true })

```

```yaml
- navigation "侧边栏":
  - button "折叠侧边栏"
  - text: EvoWork
  - button "打开搜索框"
  - button "筛选任务"
  - button "新建任务"
  - button "自动化"
  - button "插件"
  - button "智能体"
  - button "资料库"
  - region "项目":
    - button "项目" [expanded]
    - button "项目更多操作"
    - button "创建项目"
    - button "UI"
  - region "最近":
    - button "最近" [expanded]
    - list
  - button "jarod.ai 菜单": jarod.ai v44.2.0
- tablist "插件视图":
  - tab "发现" [selected]
  - tab "我的已装 15"
- button "精选目录"
- button "＋ 添加技能"
- tablist "插件类型":
  - tab "技能" [selected]
  - tab "连接器"
  - tab "专家"
- searchbox "搜索技能": 国家统计局数据
- button "清除搜索": ✕
- group "分类筛选":
  - checkbox "全部" [checked]
  - checkbox "办公"
  - checkbox "工程"
  - checkbox "内容"
  - checkbox "数据"
  - checkbox "效率"
  - checkbox "研究"
- text: 国家统计局数据 新上架
- paragraph: 查询国家统计局公开的经济、价格、人口和房价数据。
- text: EvoWork 精选 · 高风险 · 1.0.0-evowork.3
- button "安装"
- alertdialog "高风险内容":
  - paragraph: 高风险内容
  - paragraph: 高风险。输入名称以确认你知道它能做什么最坏的事。
  - list:
    - listitem: MODIFICATIONS.md 声明了有限网络访问。
    - listitem: SKILL.md 会执行命令或脚本。
    - listitem: references/api.md 会执行命令或脚本。
    - listitem: references/api.md 声明了有限网络访问。
    - listitem: scripts/query_stats.py 提到了工作空间外的敏感路径。
    - listitem: scripts/query_stats.py 会执行命令或脚本。
    - listitem: 会访问 data.stats.gov.cn
    - listitem: 会访问 github.com
  - paragraph: 它可以读到工作空间之外的目录（例如密钥或系统配置）。
  - text: 输入名称「cn-stats」确认
  - textbox "输入名称「cn-stats」确认"
  - button "取消"
  - button "安装" [disabled]
```

# Test source

```ts
  1   | import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, cpSync } from 'node:fs';
  2   | import { join } from 'node:path';
  3   | import { chromium } from '@playwright/test';
  4   | import { execFileSync } from 'node:child_process';
  5   | import { pathToFileURL } from 'node:url';
  6   | import { expect, test, startTaskInWorkspace } from './fixtures.mjs';
  7   | 
  8   | // 本地修复源码包；临时测试公钥只从 E2E 启动接缝注入，正式信任根不变。
  9   | const validationDir = process.env.EVOWORK_UI_HUB_VALIDATION_DIR;
  10  | if (!validationDir) throw new Error('EVOWORK_UI_HUB_VALIDATION_DIR is required');
  11  | const index = JSON.parse(
  12  |   JSON.parse(readFileSync(join(validationDir, 'bundle/index.json'), 'utf8')).payloadJson,
  13  | );
  14  | const tabs = { skill: '技能', expert: '专家', connector: '连接器' };
  15  | test.use({
  16  |   desktopEnv: {
  17  |     EVOWORK_UI_MEMORY_IMPORT: 'disabled',
  18  |     EVOWORK_UI_FOLLOW_UP_WIRE: '1',
  19  |     EVOWORK_HUB_BUNDLE: join(validationDir, 'bundle'),
  20  |     EVOWORK_UI_HUB_FIXTURE_KEYFILE: join(validationDir, 'public-keys.json'),
  21  |   },
  22  | });
  23  | const executionTimeout = Number(process.env.EVOWORK_UI_HUB_TIMEOUT_MS ?? 360_000);
  24  | test.setTimeout(executionTimeout + 90_000);
  25  | 
  26  | async function save(info, name, value) {
  27  |   const body = JSON.stringify(value, null, 2);
  28  |   if (process.env.EVOWORK_UI_MODEL_KEY && body.includes(process.env.EVOWORK_UI_MODEL_KEY))
  29  |     throw new Error('Credential detected; evidence discarded');
  30  |   writeFileSync(info.outputPath(name + '.json'), body);
  31  | }
  32  | async function install(page, item, info) {
  33  |   await page.getByRole('button', { name: '插件', exact: true }).click();
  34  |   const refreshed = await page.evaluate(() => window.evowork.refreshHub());
  35  |   expect(refreshed.ok, JSON.stringify(refreshed)).toBe(true);
  36  |   const catalog = await page.evaluate(() => window.evowork.getCatalog());
  37  |   expect(catalog.hub.status.expired).toBe(false);
  38  |   expect(catalog.hub.entries.map((x) => `${x.kind}:${x.id}`).sort()).toEqual(
  39  |     index.items
  40  |       .filter((x) => x.id !== 'mergerinfo')
  41  |       .map((x) => `${x.kind}:${x.id}`)
  42  |       .sort(),
  43  |   );
  44  |   if (item.id === 'mergerinfo') {
  45  |     expect(catalog.hub.entries.some((x) => x.id === item.id)).toBe(false);
  46  |     await save(info, 'revocation', {
  47  |       item,
  48  |       state: 'excluded-from-discovery',
  49  |       reason: index.revoked.find((x) => x.id === item.id).reason,
  50  |       businessStatus: 'upstream-unavailable',
  51  |     });
  52  |     await page.screenshot({ path: info.outputPath('blocked.png') });
  53  |     return null;
  54  |   }
  55  |   await page.getByRole('tab', { name: '发现', exact: true }).click();
  56  |   await page.getByRole('tab', { name: tabs[item.kind], exact: true }).click();
  57  |   await page
  58  |     .getByRole('searchbox', { name: `搜索${tabs[item.kind]}` })
  59  |     .fill(item.interface.displayName);
  60  |   const card = page
  61  |     .locator('.ew-item-card')
  62  |     .filter({ has: page.getByText(item.interface.displayName, { exact: true }) });
  63  |   await expect(card).toHaveCount(1);
  64  |   await card.getByRole('button', { name: '安装', exact: true }).click();
  65  |   const dialog = page.getByRole('dialog', { name: '安装前请确认', exact: true });
> 66  |   await expect(dialog).toBeVisible();
      |                        ^ Error: expect(locator).toBeVisible() failed
  67  |   await dialog.getByRole('checkbox').check();
  68  |   await dialog.getByRole('button', { name: '安装', exact: true }).click();
  69  |   await expect(card.getByText('已安装', { exact: true })).toBeVisible({ timeout: 90_000 });
  70  |   const installed = await page.evaluate(() => window.evowork.getCatalog());
  71  |   const list =
  72  |     item.kind === 'skill'
  73  |       ? installed.skills
  74  |       : item.kind === 'expert'
  75  |         ? installed.experts
  76  |         : installed.connectors;
  77  |   expect(list.some((x) => x.id === item.id)).toBe(true);
  78  |   await save(info, 'installed', {
  79  |     item,
  80  |     hub: installed.hub.status,
  81  |     record: list.find((x) => x.id === item.id),
  82  |   });
  83  |   await page.screenshot({ path: info.outputPath('installed.png') });
  84  |   return list.find((x) => x.id === item.id);
  85  | }
  86  | async function finish(page, electronApp, info, item) {
  87  |   await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', /running|pending/, {
  88  |     timeout: 60_000,
  89  |   });
  90  |   const until = Date.now() + executionTimeout;
  91  |   let lastCapture = 0;
  92  |   while (Date.now() < until) {
  93  |     if (Date.now() - lastCapture > 15_000) {
  94  |       lastCapture = Date.now();
  95  |       await page.screenshot({ path: info.outputPath('live.png') });
  96  |       await save(
  97  |         info,
  98  |         'live-state',
  99  |         await page.evaluate(async () => {
  100 |           const s = await window.evowork.getStartup();
  101 |           const task = [...s.tasks]
  102 |             .filter((x) => !x.parentThreadId)
  103 |             .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  104 |           return {
  105 |             task,
  106 |             history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
  107 |           };
  108 |         }),
  109 |       );
  110 |     }
  111 |     const approval = page.getByLabel('需要你确认').first();
  112 |     if (await approval.count()) {
  113 |       const text = await approval.innerText();
  114 |       // Only isolated fixture work and read-only network requests are authorized.
  115 |       if (/printenv|(?:API_KEY|MODEL_KEY)|git\s+(push|commit)|rm\s+-rf/.test(text)) {
  116 |         await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  117 |       } else {
  118 |         await approval
  119 |           .getByRole('button', { name: '允许这一次', exact: true })
  120 |           .click({ timeout: 3000 })
  121 |           .catch(() => {});
  122 |       }
  123 |     }
  124 |     if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
  125 |     await page.waitForTimeout(500);
  126 |   }
  127 |   const startup = await page.evaluate(() => window.evowork.getStartup());
  128 |   const task = [...startup.tasks]
  129 |     .filter((x) => !x.parentThreadId)
  130 |     .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  131 |   const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  132 |   await save(info, 'execution', { item: item.id, task, history });
  133 |   if (item.kind === 'skill') {
  134 |     const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  135 |     const outputs = readdirSync(workspace).filter(
  136 |       (name) =>
  137 |         ![
  138 |           '.git',
  139 |           '.evowork',
  140 |           '.agents',
  141 |           'node_modules',
  142 |           'index.html',
  143 |           'price.mjs',
  144 |           'worker.mjs',
  145 |         ].includes(name),
  146 |     );
  147 |     if (['tdd', 'implement'].includes(item.id)) outputs.push('price.mjs');
  148 |     await save(info, 'delivered-files', outputs);
  149 |     for (const name of outputs)
  150 |       cpSync(join(workspace, name), info.outputPath('deliverables', name), { recursive: true });
  151 |   }
  152 |   await page.screenshot({ path: info.outputPath('result.png') });
  153 |   expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  154 |   expect(history.turns.length).toBeGreaterThan(0);
  155 |   expect(
  156 |     history.turns.every((x) => x.status === 'completed'),
  157 |     JSON.stringify(history.turns),
  158 |   ).toBe(true);
  159 |   const answer = history.items
  160 |     .filter((x) => x.type === 'agentMessage')
  161 |     .map((x) => x.text)
  162 |     .join('\n');
  163 |   expect(answer.length).toBeGreaterThan(30);
  164 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  165 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  166 |     .trim()
```