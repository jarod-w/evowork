# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> skill: improve-codebase-architecture
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:225:3

# Error details

```
Error: expect(received).toEqual(expected) // deep equality

- Expected  - 1
+ Received  + 0

@@ -1,11 +1,10 @@
  Array [
    "connector:chinaamc-finance-data",
    "connector:fenxiang-ai-shopping",
    "connector:huize-insurance-product-recommendation",
    "connector:kuka-mcp",
-   "connector:mergerinfo",
    "expert:accessibility-auditor",
    "expert:accounts-payable-agent",
    "expert:corporate-training-designer",
    "expert:data-engineer",
    "expert:deal-strategist",
```

# Page snapshot

```yaml
- generic [ref=f1e3]:
  - navigation "侧边栏" [ref=f1e4]:
    - button "折叠侧边栏" [ref=f1e6] [cursor=pointer]
    - generic [ref=f1e9]:
      - generic "EvoWork" [ref=f1e17]
      - generic [ref=f1e18]:
        - button "打开搜索框" [ref=f1e19] [cursor=pointer]
        - button "筛选任务" [ref=f1e24] [cursor=pointer]
    - button "新建任务" [ref=f1e28] [cursor=pointer]
    - generic [ref=f1e33]:
      - generic [ref=f1e34]:
        - button "自动化" [ref=f1e35] [cursor=pointer]
        - button "插件" [active] [ref=f1e41] [cursor=pointer]
        - button "智能体" [ref=f1e48] [cursor=pointer]
        - button "资料库" [ref=f1e54] [cursor=pointer]
      - region "项目" [ref=f1e59]:
        - generic [ref=f1e60]:
          - button "项目" [expanded] [ref=f1e61] [cursor=pointer]
          - generic [ref=f1e66]:
            - generic:
              - generic:
                - button "项目更多操作":
                  - generic [aria-hidden]: ⋯
              - button "创建项目"
        - button "UI" [ref=f1e70] [cursor=pointer]
      - region "最近" [ref=f1e78]:
        - button "最近" [expanded] [ref=f1e80] [cursor=pointer]
        - generic:
          - generic:
            - list
    - button "jarod.ai 菜单" [ref=f1e88] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e89]: j
      - generic [ref=f1e90]:
        - generic [ref=f1e91]: jarod.ai
        - generic [ref=f1e92]: v44.2.0
  - generic [ref=f1e93]:
    - generic [ref=f1e94]:
      - tablist "插件视图" [ref=f1e95]:
        - tab "发现" [ref=f1e96] [cursor=pointer]
        - tab "我的已装 15" [selected] [ref=f1e98] [cursor=pointer]
      - generic [ref=f1e100]:
        - button "精选目录" [ref=f1e102] [cursor=pointer]:
          - generic [aria-hidden] [ref=f1e105]: ▾
        - button "＋ 添加技能" [ref=f1e107] [cursor=pointer]
    - generic [ref=f1e109]:
      - generic [ref=f1e110]:
        - tablist "插件类型" [ref=f1e111]:
          - tab "技能" [selected] [ref=f1e112] [cursor=pointer]:
            - generic [aria-hidden] [ref=f1e114]: "14"
          - tab "连接器" [ref=f1e115] [cursor=pointer]:
            - generic [aria-hidden] [ref=f1e117]: "1"
          - tab "专家" [ref=f1e118] [cursor=pointer]:
            - generic [aria-hidden] [ref=f1e120]: "0"
        - generic [ref=f1e121]:
          - generic [ref=f1e122]:
            - generic [aria-hidden] [ref=f1e123]: ⌕
            - searchbox "搜索技能" [ref=f1e124]
          - button "来源筛选" [ref=f1e126] [cursor=pointer]:
            - generic [ref=f1e127]: 全部来源
            - generic [aria-hidden] [ref=f1e128]: ▾
      - group "分类筛选" [ref=f1e129]:
        - generic [ref=f1e130]:
          - checkbox "全部" [checked] [ref=f1e131] [cursor=pointer]
          - checkbox "办公" [ref=f1e132] [cursor=pointer]
          - checkbox "创作" [ref=f1e133] [cursor=pointer]
          - checkbox "工具" [ref=f1e134] [cursor=pointer]
          - checkbox "开发" [ref=f1e135] [cursor=pointer]
      - generic [ref=f1e136]:
        - generic [ref=f1e137]:
          - generic [ref=f1e138]:
            - generic "批量文件" [ref=f1e139]
            - generic [ref=f1e140]: 已启用
          - paragraph [ref=f1e142]: 在工作区里批量重命名、按扩展名归类、把 docx 转成 PDF，或合并 csv / xlsx。用户要整理一批已经在工作区里的文件时使用。不处理工作区外的路径，也不跟随符号链接。
          - generic [ref=f1e143]:
            - generic "官方内置 · 需注意" [ref=f1e144]
            - button "管理 · 批量文件" [ref=f1e146] [cursor=pointer]:
              - generic [ref=f1e147]: 管理
        - generic [ref=f1e148]:
          - generic [ref=f1e149]:
            - generic "图表" [ref=f1e150]
            - generic [ref=f1e151]: 已启用
          - paragraph [ref=f1e153]: 生成图表（svg / png）。当需要把数据画成柱状图/折线图/饼图/散点图时使用，也用于给 PPT 与文档提供配图。
          - generic [ref=f1e154]:
            - generic "官方内置 · 需注意" [ref=f1e155]
            - button "管理 · 图表" [ref=f1e157] [cursor=pointer]:
              - generic [ref=f1e158]: 管理
        - generic [ref=f1e159]:
          - generic [ref=f1e160]:
            - generic "电脑操控" [ref=f1e161]
            - generic [ref=f1e162]: 已启用
          - paragraph [ref=f1e164]: 操作用户明确允许的 macOS 桌面应用。用于读取当前应用窗口并按可访问元素点击、输入、选择、滚动或拖拽；普通网页优先使用 browser，终端、系统设置、自动化和子任务不可使用。
          - generic [ref=f1e165]:
            - generic "官方内置 · 低风险" [ref=f1e166]
            - button "管理 · 电脑操控" [ref=f1e168] [cursor=pointer]:
              - generic [ref=f1e169]: 管理
        - generic [ref=f1e170]:
          - generic [ref=f1e171]:
            - generic "数据分析" [ref=f1e172]
            - generic [ref=f1e173]: 已启用
          - paragraph [ref=f1e175]: 分析用户给出的表格或数据文件。先写口径、对比、异常和结论，再让 charts 画图、spreadsheets 出可计算的表。用户要分析、对比、找异常或解释一份数据时使用。
          - generic [ref=f1e176]:
            - generic "官方内置 · 需注意" [ref=f1e177]
            - button "管理 · 数据分析" [ref=f1e179] [cursor=pointer]:
              - generic [ref=f1e180]: 管理
        - generic [ref=f1e181]:
          - generic [ref=f1e182]:
            - generic "图示" [ref=f1e183]
            - generic [ref=f1e184]: 已启用
          - paragraph [ref=f1e186]: 画流程图、组织关系或甘特排期，输出 svg。给文档或幻灯片配流程、汇报关系和项目排期时使用。统计图仍用 charts。
          - generic [ref=f1e187]:
            - generic "官方内置 · 需注意" [ref=f1e188]
            - button "管理 · 图示" [ref=f1e190] [cursor=pointer]:
              - generic [ref=f1e191]: 管理
        - generic [ref=f1e192]:
          - generic [ref=f1e193]:
            - generic "文档" [ref=f1e194]
            - generic [ref=f1e195]: 已启用
          - paragraph [ref=f1e197]: 生成或修改 Word 文档（docx）、Markdown 或 PDF。用户要"写一份报告/方案/说明"并要可以直接发出去的文件时使用；会议纪要先用 minutes、周报先用 weekly-report 整理再交给本技能。PDF 由本机 LibreOffice 从 docx 转出。
          - generic [ref=f1e198]:
            - generic "官方内置 · 高风险" [ref=f1e199]
            - button "管理 · 文档" [ref=f1e201] [cursor=pointer]:
              - generic [ref=f1e202]: 管理
        - generic [ref=f1e203]:
          - generic [ref=f1e204]:
            - generic "邮件草稿" [ref=f1e205]
            - generic [ref=f1e206]: 已启用
          - paragraph [ref=f1e208]: 写可以复制的邮件草稿，包含收件人、主题、正文和要对方做的事。只生成草稿，不发送邮件。用户要写信、回复邮件或起草邮件时使用。
          - generic [ref=f1e209]:
            - generic "官方内置 · 需注意" [ref=f1e210]
            - button "管理 · 邮件草稿" [ref=f1e212] [cursor=pointer]:
              - generic [ref=f1e213]: 管理
        - generic [ref=f1e214]:
          - generic [ref=f1e215]:
            - generic "AI 图片" [ref=f1e216]
            - generic [ref=f1e217]: 已启用
          - paragraph [ref=f1e219]: 用户要求真正的 AI 生图、按已有图片改图或连续修改图片时使用。Seedream 单张生成与自然语言编辑，费用和上传由本机确认。
          - generic [ref=f1e220]:
            - generic "官方内置 · 低风险" [ref=f1e221]
            - button "管理 · AI 图片" [ref=f1e223] [cursor=pointer]:
              - generic [ref=f1e224]: 管理
        - generic [ref=f1e225]:
          - generic [ref=f1e226]:
            - generic "会议纪要" [ref=f1e227]
            - generic [ref=f1e228]: 已启用
          - paragraph [ref=f1e230]: 把会议材料整理成纪要。必须写出决议，以及每条待办的事项、负责人和截止日期。用户要纪要、会议记录或行动项时使用。
          - generic [ref=f1e231]:
            - generic "官方内置 · 需注意" [ref=f1e232]
            - button "管理 · 会议纪要" [ref=f1e234] [cursor=pointer]:
              - generic [ref=f1e235]: 管理
        - generic [ref=f1e236]:
          - generic [ref=f1e237]:
            - generic "幻灯片" [ref=f1e238]
            - generic [ref=f1e239]: 已启用
          - paragraph [ref=f1e241]: 生成 PowerPoint 幻灯片（pptx）。当用户要"做一份汇报/PPT/幻灯片/演示"时使用。
          - generic [ref=f1e242]:
            - generic "官方内置 · 需注意" [ref=f1e243]
            - button "管理 · 幻灯片" [ref=f1e245] [cursor=pointer]:
              - generic [ref=f1e246]: 管理
        - generic [ref=f1e247]:
          - generic [ref=f1e248]:
            - generic "扫描入账" [ref=f1e249]
            - generic [ref=f1e250]: 已启用
          - paragraph [ref=f1e252]: 把工作区里已经解析好的文本整理成台账或会议纪要。金额、日期和事项必须能在原文同一行对上，不许补原文没有的行。用户给了识别结果、要入账或要根据扫描件写纪要时使用。
          - generic [ref=f1e253]:
            - generic "官方内置 · 需注意" [ref=f1e254]
            - button "管理 · 扫描入账" [ref=f1e256] [cursor=pointer]:
              - generic [ref=f1e257]: 管理
        - generic [ref=f1e258]:
          - generic [ref=f1e259]:
            - generic "技能创作器" [ref=f1e260]
            - generic [ref=f1e261]: 已启用
          - paragraph [ref=f1e263]: Create or update a reusable EvoWork skill in the current project when the user asks to add a repeatable workflow, domain playbook, or tool-backed capability.
          - generic [ref=f1e264]:
            - generic "官方内置 · 低风险" [ref=f1e265]
            - button "管理 · 技能创作器" [ref=f1e267] [cursor=pointer]:
              - generic [ref=f1e268]: 管理
        - generic [ref=f1e269]:
          - generic [ref=f1e270]:
            - generic "表格" [ref=f1e271]
            - generic [ref=f1e272]: 已启用
          - paragraph [ref=f1e274]: 生成或修改 Excel 表格（xlsx）或 csv。用户要"做个表/统计/预算表/对账"时使用；从识别或扫描出来的文本入账，先用 scan-to-ledger 核对再交给本技能。
          - generic [ref=f1e275]:
            - generic "官方内置 · 需注意" [ref=f1e276]
            - button "管理 · 表格" [ref=f1e278] [cursor=pointer]:
              - generic [ref=f1e279]: 管理
        - generic [ref=f1e280]:
          - generic [ref=f1e281]:
            - generic "周报" [ref=f1e282]
            - generic [ref=f1e283]: 已启用
          - paragraph [ref=f1e285]: 写周报。必须分成本期、风险、下周三节，每节都有内容。用户要周报、周总结或本周进展时使用，不要用在会议纪要上。
          - generic [ref=f1e286]:
            - generic "官方内置 · 需注意" [ref=f1e287]
            - button "管理 · 周报" [ref=f1e289] [cursor=pointer]:
              - generic [ref=f1e290]: 管理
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
> 38  |   expect(catalog.hub.entries.map((x) => `${x.kind}:${x.id}`).sort()).toEqual(
      |                                                                      ^ Error: expect(received).toEqual(expected) // deep equality
  39  |     index.items.map((x) => `${x.kind}:${x.id}`).sort(),
  40  |   );
  41  |   await page.getByRole('tab', { name: '发现', exact: true }).click();
  42  |   await page.getByRole('tab', { name: tabs[item.kind], exact: true }).click();
  43  |   await page
  44  |     .getByRole('searchbox', { name: `搜索${tabs[item.kind]}` })
  45  |     .fill(item.interface.displayName);
  46  |   const card = page
  47  |     .locator('.ew-item-card')
  48  |     .filter({ has: page.getByText(item.interface.displayName, { exact: true }) });
  49  |   await expect(card).toHaveCount(1);
  50  |   if (item.id === 'mergerinfo') {
  51  |     const entry = catalog.hub.entries.find((x) => x.id === item.id);
  52  |     await save(info, 'revocation', entry);
  53  |     expect(entry.state).toBe('revoked');
  54  |     await expect(card.getByText('已吊销', { exact: true })).toBeVisible();
  55  |     await expect(card.getByRole('button', { name: '安装', exact: true })).toHaveCount(0);
  56  |     await page.screenshot({ path: info.outputPath('blocked.png') });
  57  |     return null;
  58  |   }
  59  |   await card.getByRole('button', { name: '安装', exact: true }).click();
  60  |   const dialog = page.getByRole('dialog', { name: '安装前请确认', exact: true });
  61  |   await expect(dialog).toBeVisible();
  62  |   await dialog.getByRole('checkbox').check();
  63  |   await dialog.getByRole('button', { name: '安装', exact: true }).click();
  64  |   await expect(card.getByText('已安装', { exact: true })).toBeVisible({ timeout: 90_000 });
  65  |   const installed = await page.evaluate(() => window.evowork.getCatalog());
  66  |   const list =
  67  |     item.kind === 'skill'
  68  |       ? installed.skills
  69  |       : item.kind === 'expert'
  70  |         ? installed.experts
  71  |         : installed.connectors;
  72  |   expect(list.some((x) => x.id === item.id)).toBe(true);
  73  |   await save(info, 'installed', {
  74  |     item,
  75  |     hub: installed.hub.status,
  76  |     record: list.find((x) => x.id === item.id),
  77  |   });
  78  |   await page.screenshot({ path: info.outputPath('installed.png') });
  79  |   return list.find((x) => x.id === item.id);
  80  | }
  81  | async function finish(page, electronApp, info, item) {
  82  |   await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', /running|pending/, {
  83  |     timeout: 60_000,
  84  |   });
  85  |   const until = Date.now() + executionTimeout;
  86  |   let lastCapture = 0;
  87  |   while (Date.now() < until) {
  88  |     if (Date.now() - lastCapture > 15_000) {
  89  |       lastCapture = Date.now();
  90  |       await page.screenshot({ path: info.outputPath('live.png') });
  91  |       await save(
  92  |         info,
  93  |         'live-state',
  94  |         await page.evaluate(async () => {
  95  |           const s = await window.evowork.getStartup();
  96  |           const task = [...s.tasks]
  97  |             .filter((x) => !x.parentThreadId)
  98  |             .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  99  |           return {
  100 |             task,
  101 |             history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
  102 |           };
  103 |         }),
  104 |       );
  105 |     }
  106 |     const approval = page.getByLabel('需要你确认').first();
  107 |     if (await approval.count()) {
  108 |       const text = await approval.innerText();
  109 |       // Only isolated fixture work and read-only network requests are authorized.
  110 |       if (/printenv|(?:API_KEY|MODEL_KEY)|git\s+(push|commit)|rm\s+-rf/.test(text)) {
  111 |         await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  112 |       } else {
  113 |         await approval
  114 |           .getByRole('button', { name: '允许这一次', exact: true })
  115 |           .click({ timeout: 3000 })
  116 |           .catch(() => {});
  117 |       }
  118 |     }
  119 |     if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
  120 |     await page.waitForTimeout(500);
  121 |   }
  122 |   const startup = await page.evaluate(() => window.evowork.getStartup());
  123 |   const task = [...startup.tasks]
  124 |     .filter((x) => !x.parentThreadId)
  125 |     .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  126 |   const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  127 |   await save(info, 'execution', { item: item.id, task, history });
  128 |   if (item.kind === 'skill') {
  129 |     const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  130 |     const outputs = readdirSync(workspace).filter(
  131 |       (name) =>
  132 |         ![
  133 |           '.git',
  134 |           '.evowork',
  135 |           '.agents',
  136 |           'node_modules',
  137 |           'index.html',
  138 |           'price.mjs',
```