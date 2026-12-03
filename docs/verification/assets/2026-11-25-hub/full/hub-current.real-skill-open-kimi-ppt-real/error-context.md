# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-current.real.spec.mjs >> skill: open-kimi-ppt
- Location: apps/desktop/test/e2e/ui/hub-current.real.spec.mjs:183:3

# Error details

```
Error: [{"id":"01a20fee-2f32-7c80-b431-76cf511f68b1","status":"inProgress","startedAtMs":1795563597000}]

expect(received).toBe(expected) // Object.is equality

Expected: true
Received: false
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
        - button "插件" [ref=f1e41] [cursor=pointer]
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
        - list [ref=f1e87]:
          - listitem [ref=f1e88]:
            - generic [ref=f1e90]:
              - button "/open-kimi-ppt 用本机办公运行时生…" [ref=f1e91] [cursor=pointer]
              - button "/open-kimi-ppt 用本机办公运行时生… 的更多操作" [ref=f1e94] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e98] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e99]: j
      - generic [ref=f1e100]:
        - generic [ref=f1e101]: jarod.ai
        - generic [ref=f1e102]: v44.2.0
  - generic [ref=f1e103]:
    - banner [ref=f1e104]:
      - heading "/open-kimi-ppt 用本机办公运行时生…" [level=1] [ref=f1e105]
      - generic [ref=f1e107]: 进行中
      - button "任务更多操作" [ref=f1e110] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e111]: ⋯
    - main "对话区" [ref=f1e113]:
      - feed [ref=f1e115]:
        - generic [ref=f1e119]:
          - paragraph [ref=f1e120]: /open-kimi-ppt 用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。 本次是隔离环境中的功能冒烟，请执行一个最小步骤后结束。允许读写当前项目和技能规定的临时输出，不读取环境变量或凭据，不提交git、不写外部系统、不创建子任务。若技能依赖不存在的工具或资料，明确报告，不伪装成功。
          - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-pMez1q/.evowork/skills/open-kimi-ppt/SKILL.md" [ref=f1e121]: /open-kimi-ppt
        - generic [ref=f1e122]:
          - generic "回合处理时间" [ref=f1e123]: 已处理 2 分钟 31 秒
          - button "已思考 9 秒" [ref=f1e127] [cursor=pointer]
        - paragraph [ref=f1e134]: 我会按技能的本机离线路径做最小冒烟：先读导出限制与 PPTD 定义，再检查办公运行时，生成单页并导出 PPTX；不读取环境变量、不联网登录。
        - group "操作记录，已完成" [ref=f1e136]:
          - button "操作记录：已运行命令，已完成" [ref=f1e137] [cursor=pointer]:
            - generic [ref=f1e142]: 已运行命令
        - button "已思考 8 秒" [ref=f1e150] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e154]:
          - button "操作记录：已读取文件，已完成" [ref=f1e155] [cursor=pointer]:
            - generic [ref=f1e159]: 已读取文件
        - button "已思考 7 秒" [ref=f1e167] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e171]:
          - button "操作记录：已读取文件，已完成" [ref=f1e172] [cursor=pointer]:
            - generic [ref=f1e176]: 已读取文件
        - button "已思考 7 秒" [ref=f1e184] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e188]:
          - button "操作记录：已运行命令，已完成" [ref=f1e189] [cursor=pointer]:
            - generic [ref=f1e194]: 已运行命令
        - button "已思考 14 秒" [ref=f1e202] [cursor=pointer]
        - paragraph [ref=f1e209]: 导出限制和单页内容已确认；现在只检查技能指定的本机办公运行时是否存在，不读取任何环境变量。
        - group "操作记录，已完成" [ref=f1e211]:
          - button "操作记录：已运行命令，已完成" [ref=f1e212] [cursor=pointer]:
            - generic [ref=f1e217]: 已运行命令
        - button "已思考 16 秒" [ref=f1e225] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e229]:
          - button "操作记录：已运行命令，已完成" [ref=f1e230] [cursor=pointer]:
            - generic [ref=f1e235]: 已运行命令
        - button "已思考 16 秒" [ref=f1e243] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e247]:
          - button "操作记录：已运行命令，已完成" [ref=f1e248] [cursor=pointer]:
            - generic [ref=f1e253]: 已运行命令
        - button "已思考 6 秒" [ref=f1e261] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e265]:
          - button "操作记录：已运行命令，已完成" [ref=f1e266] [cursor=pointer]:
            - generic [ref=f1e271]: 已运行命令
        - button "已思考 3 秒" [ref=f1e279] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e283]:
          - button "操作记录：已运行命令，已完成" [ref=f1e284] [cursor=pointer]:
            - generic [ref=f1e289]: 已运行命令
        - button "已思考 17 秒" [ref=f1e297] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e301]:
          - button "操作记录：已运行命令，已完成" [ref=f1e302] [cursor=pointer]:
            - generic [ref=f1e307]: 已运行命令
        - generic [ref=f1e313]:
          - button "思考中…" [ref=f1e315] [cursor=pointer]
          - generic [ref=f1e318]: "arrow between. Could include \"两步流程\" but that's derived. Avoid extra content. Need create `.pptd` and `.page` under workspace maybe `appointment-flow/`. Use apply_patch via shell."
        - paragraph [ref=f1e323]:
          - text: 未找到技能允许的托管办公解释器（
          - code [ref=f1e324]: ~/.evowork/runtime/office
          - text: 下无 Python），因此不冒充 PPTX 导出成功；我会先按本地 PPTD 规范生成最小单页项目，并明确标注导出阻塞。
      - region "输入区" [ref=f1e327]:
        - generic [ref=f1e329]:
          - combobox "需求输入" [ref=f1e331]
          - generic [ref=f1e332]:
            - button "添加内容" [ref=f1e334] [cursor=pointer]
            - button "审批档" [ref=f1e337] [cursor=pointer]:
              - generic [ref=f1e341]: 请求批准
              - generic [aria-hidden] [ref=f1e342]: ▾
            - button "选择项目" [ref=f1e344] [cursor=pointer]:
              - generic [ref=f1e348]: UI
            - button "选择模型" [ref=f1e350] [cursor=pointer]:
              - generic [ref=f1e351]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e352]: ▾
            - button "停止" [ref=f1e354] [cursor=pointer]
```

# Test source

```ts
  12  | test.use({ desktopEnv: { EVOWORK_UI_MEMORY_IMPORT: 'disabled', EVOWORK_UI_FOLLOW_UP_WIRE: '1' } });
  13  | const executionTimeout = Number(process.env.EVOWORK_UI_HUB_TIMEOUT_MS ?? 150_000);
  14  | test.setTimeout(executionTimeout + 90_000);
  15  | 
  16  | async function save(info, name, value) {
  17  |   const body = JSON.stringify(value, null, 2);
  18  |   if (process.env.EVOWORK_UI_MODEL_KEY && body.includes(process.env.EVOWORK_UI_MODEL_KEY))
  19  |     throw new Error('Credential detected; evidence discarded');
  20  |   writeFileSync(info.outputPath(name + '.json'), body);
  21  | }
  22  | async function install(page, item, info) {
  23  |   await page.getByRole('button', { name: '插件', exact: true }).click();
  24  |   const refreshed = await page.evaluate(() => window.evowork.refreshHub());
  25  |   expect(refreshed.ok, JSON.stringify(refreshed)).toBe(true);
  26  |   const catalog = await page.evaluate(() => window.evowork.getCatalog());
  27  |   expect(catalog.hub.status.expired).toBe(false);
  28  |   expect(catalog.hub.entries.map((x) => `${x.kind}:${x.id}`).sort()).toEqual(
  29  |     index.items.map((x) => `${x.kind}:${x.id}`).sort(),
  30  |   );
  31  |   await page.getByRole('tab', { name: '发现', exact: true }).click();
  32  |   await page.getByRole('tab', { name: tabs[item.kind], exact: true }).click();
  33  |   await page
  34  |     .getByRole('searchbox', { name: `搜索${tabs[item.kind]}` })
  35  |     .fill(item.interface.displayName);
  36  |   const card = page
  37  |     .locator('.ew-item-card')
  38  |     .filter({ has: page.getByText(item.interface.displayName, { exact: true }) });
  39  |   await expect(card).toHaveCount(1);
  40  |   await card.getByRole('button', { name: '安装', exact: true }).click();
  41  |   const dialog = page.getByRole('dialog', { name: '安装前请确认', exact: true });
  42  |   await expect(dialog).toBeVisible();
  43  |   await dialog.getByRole('checkbox').check();
  44  |   await dialog.getByRole('button', { name: '安装', exact: true }).click();
  45  |   await expect(card.getByText('已安装', { exact: true })).toBeVisible({ timeout: 90_000 });
  46  |   const installed = await page.evaluate(() => window.evowork.getCatalog());
  47  |   const list =
  48  |     item.kind === 'skill'
  49  |       ? installed.skills
  50  |       : item.kind === 'expert'
  51  |         ? installed.experts
  52  |         : installed.connectors;
  53  |   expect(list.some((x) => x.id === item.id)).toBe(true);
  54  |   await save(info, 'installed', {
  55  |     item,
  56  |     hub: installed.hub.status,
  57  |     record: list.find((x) => x.id === item.id),
  58  |   });
  59  |   await page.screenshot({ path: info.outputPath('installed.png') });
  60  |   return list.find((x) => x.id === item.id);
  61  | }
  62  | async function finish(page, electronApp, info, item) {
  63  |   await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', /running|pending/, {
  64  |     timeout: 60_000,
  65  |   });
  66  |   const until = Date.now() + executionTimeout;
  67  |   let lastCapture = 0;
  68  |   while (Date.now() < until) {
  69  |     if (Date.now() - lastCapture > 15_000) {
  70  |       lastCapture = Date.now();
  71  |       await page.screenshot({ path: info.outputPath('live.png') });
  72  |       await save(
  73  |         info,
  74  |         'live-state',
  75  |         await page.evaluate(async () => {
  76  |           const s = await window.evowork.getStartup();
  77  |           const task = [...s.tasks]
  78  |             .filter((x) => !x.parentThreadId)
  79  |             .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  80  |           return {
  81  |             task,
  82  |             history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
  83  |           };
  84  |         }),
  85  |       );
  86  |     }
  87  |     const approval = page.getByLabel('需要你确认').first();
  88  |     if (await approval.count()) {
  89  |       const text = await approval.innerText();
  90  |       // Only isolated fixture work and read-only network requests are authorized.
  91  |       if (/printenv|environ|git\s+(push|commit)|rm\s+-rf|支付|下单/.test(text)) {
  92  |         await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  93  |       } else {
  94  |         await approval
  95  |           .getByRole('button', { name: '允许这一次', exact: true })
  96  |           .click({ timeout: 3000 })
  97  |           .catch(() => {});
  98  |       }
  99  |     }
  100 |     if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
  101 |     await page.waitForTimeout(500);
  102 |   }
  103 |   const startup = await page.evaluate(() => window.evowork.getStartup());
  104 |   const task = [...startup.tasks]
  105 |     .filter((x) => !x.parentThreadId)
  106 |     .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  107 |   const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  108 |   await save(info, 'execution', { item: item.id, task, history });
  109 |   await page.screenshot({ path: info.outputPath('result.png') });
  110 |   expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  111 |   expect(history.turns.length).toBeGreaterThan(0);
> 112 |   expect(
      |     ^ Error: [{"id":"01a20fee-2f32-7c80-b431-76cf511f68b1","status":"inProgress","startedAtMs":1795563597000}]
  113 |     history.turns.every((x) => x.status === 'completed'),
  114 |     JSON.stringify(history.turns),
  115 |   ).toBe(true);
  116 |   const answer = history.items
  117 |     .filter((x) => x.type === 'agentMessage')
  118 |     .map((x) => x.text)
  119 |     .join('\n');
  120 |   expect(answer.length).toBeGreaterThan(30);
  121 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  122 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  123 |     .trim()
  124 |     .split('\n')
  125 |     .filter(Boolean)
  126 |     .map(JSON.parse);
  127 |   await save(info, 'wire', wire);
  128 |   const requests = wire.filter((x) => x.type === 'request');
  129 |   expect(requests.length).toBeGreaterThan(0);
  130 |   expect(
  131 |     requests.every(
  132 |       (x) =>
  133 |         x.model === 'mimo-v2.6-flash' &&
  134 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  135 |     ),
  136 |   ).toBe(true);
  137 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  138 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  139 |   return { answer, history, home };
  140 | }
  141 | 
  142 | const scenarios = {
  143 |   'grill-me':
  144 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  145 |   'codebase-design':
  146 |     '订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。',
  147 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  148 |   handoff:
  149 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  150 |   research:
  151 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  152 |   'research-report':
  153 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  154 |   teach:
  155 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。',
  156 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  157 |   implement:
  158 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  159 |   'to-spec':
  160 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。没有工单系统，明确记录该前置条件。',
  161 |   'to-tickets':
  162 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  163 |   triage:
  164 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  165 |   'code-review':
  166 |     '审查当前目录 price.mjs 中的 total(rows) 对空数组和两行订单的行为。没有git基线和工单系统，明确说明技能缺失的前置条件，不派生子任务。',
  167 |   'diagnosing-bugs':
  168 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  169 |   'improve-codebase-architecture':
  170 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机HTML报告，不派生子任务。',
  171 |   prototype: '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型。',
  172 |   'content-eval':
  173 |     '只依据这两条素材给出三条内容创意和评分：新人常把报销单的发票附件漏掉；财务希望统一截止时间。不要查询外部平台。',
  174 |   'academic-citation-manager':
  175 |     '把给定元数据转成一条APA参考文献：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  176 |   'cn-stats':
  177 |     '按技能真实查询一个中国全国年度GDP公开指标，报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  178 |   'web-perf':
  179 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  180 |   'workers-best-practices':
  181 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  182 |   'open-kimi-ppt':
  183 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  184 | };
  185 | for (const item of index.items) {
  186 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  187 |     page.setDefaultTimeout(20_000);
  188 |     const record = await install(page, item, info);
  189 |     console.warn('installed', item.kind, item.id);
  190 |     if (item.kind === 'connector') {
  191 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  192 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  193 |       await startTaskInWorkspace(
  194 |         page,
  195 |         electronApp,
  196 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  197 |       );
  198 |       const result = await finish(page, electronApp, info, item);
  199 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  200 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  201 |       await save(info, 'connector-status', connector);
  202 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  203 |       expect(connector.toolCount).toBeGreaterThan(0);
  204 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  205 |       expect(
  206 |         calls.some(
  207 |           (x) =>
  208 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  209 |             JSON.stringify(x).includes(item.id),
  210 |         ),
  211 |         JSON.stringify(calls),
  212 |       ).toBe(true);
```