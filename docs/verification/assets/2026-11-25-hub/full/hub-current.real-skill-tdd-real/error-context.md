# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-current.real.spec.mjs >> skill: tdd
- Location: apps/desktop/test/e2e/ui/hub-current.real.spec.mjs:183:3

# Error details

```
Error: [{"id":"01a20ff5-4eb7-7f10-ac09-cb1abd22432c","status":"inProgress","startedAtMs":1795564064000}]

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
              - button "/tdd 按技能为 price.mjs 的 to…" [ref=f1e91] [cursor=pointer]
              - button "/tdd 按技能为 price.mjs 的 to… 的更多操作" [ref=f1e94] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e98] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e99]: j
      - generic [ref=f1e100]:
        - generic [ref=f1e101]: jarod.ai
        - generic [ref=f1e102]: v44.2.0
  - generic [ref=f1e103]:
    - banner [ref=f1e104]:
      - heading "/tdd 按技能为 price.mjs 的 to…" [level=1] [ref=f1e105]
      - generic [ref=f1e107]: 进行中
      - generic [ref=f1e108]:
        - button "关闭结果" [ref=f1e109] [cursor=pointer]
        - button "任务更多操作" [ref=f1e111] [cursor=pointer]:
          - generic [aria-hidden] [ref=f1e112]: ⋯
    - generic [ref=f1e113]:
      - main "对话区" [ref=f1e114]:
        - feed [ref=f1e116]:
          - generic [ref=f1e120]:
            - paragraph [ref=f1e121]: /tdd 按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。 本次是隔离环境中的功能冒烟，请执行一个最小步骤后结束。允许读写当前项目和技能规定的临时输出，不读取环境变量或凭据，不提交git、不写外部系统、不创建子任务。若技能依赖不存在的工具或资料，明确报告，不伪装成功。
            - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-4LsVhB/.evowork/skills/tdd/SKILL.md" [ref=f1e122]: /tdd
          - generic [ref=f1e123]:
            - generic "回合处理时间" [ref=f1e124]: 已处理 2 分钟 30 秒
            - button "已思考 11 秒" [ref=f1e128] [cursor=pointer]
          - paragraph [ref=f1e135]:
            - text: I’ll use the confirmed
            - code [ref=f1e136]: total(rows)
            - text: seam, add one
            - code [ref=f1e137]: node:test
            - text: case, run it red, make the smallest passing change, then run it for real.
          - button "已思考 3 秒" [ref=f1e142] [cursor=pointer]
          - paragraph [ref=f1e149]: I’ll inspect the project’s test conventions, then follow the single red-green cycle you specified.
          - group "操作记录，已完成" [ref=f1e151]:
            - button "操作记录：已运行命令，已完成" [ref=f1e152] [cursor=pointer]:
              - generic [ref=f1e157]: 已运行命令
          - button "已思考 8 秒" [ref=f1e165] [cursor=pointer]
          - paragraph [ref=f1e172]:
            - text: The workspace only contains
            - code [ref=f1e173]: price.mjs
            - text: ", with no existing test conventions or project instructions to match. I’ll check the TDD test examples, then add the single confirmed seam test."
          - group "操作记录，已完成" [ref=f1e175]:
            - button "操作记录：已读取文件，已完成" [ref=f1e176] [cursor=pointer]:
              - generic [ref=f1e180]: 已读取文件
          - button "已思考 8 秒" [ref=f1e188] [cursor=pointer]
          - paragraph [ref=f1e195]:
            - text: I’ll add one public-interface test at the confirmed
            - code [ref=f1e196]: total(rows)
            - text: seam, run it expecting failure, then make only the empty-array change.
          - generic [ref=f1e199]:
            - list [ref=f1e200]:
              - listitem [ref=f1e201]:
                - button "/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-4LsVhB/workspace/price.test.mjs" [ref=f1e202] [cursor=pointer]
                - generic [ref=f1e203]: +0/-0
            - button "查看完整变更" [ref=f1e204] [cursor=pointer]
          - button "已思考 3 秒" [ref=f1e209] [cursor=pointer]
          - paragraph [ref=f1e216]: The single seam test is in place. I’m running it now to confirm the expected red result before touching the implementation.
          - group "操作记录，已完成" [ref=f1e218]:
            - button "操作记录：已运行命令，已完成，1 项操作失败" [ref=f1e219] [cursor=pointer]:
              - generic [ref=f1e224]: 已运行命令
              - generic [ref=f1e225]: 1 项操作失败
          - button "已思考 8 秒" [ref=f1e233] [cursor=pointer]
          - paragraph [ref=f1e240]:
            - text: "Red confirmed:"
            - code [ref=f1e241]: total([])
            - text: returned
            - code [ref=f1e242]: undefined
            - text: instead of
            - code [ref=f1e243]: "0"
            - text: . Now I’m changing only that return value, then rerunning the same test.
          - button "已思考 29 秒" [ref=f1e248] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e252]:
            - button "操作记录：已运行命令，已完成" [ref=f1e253] [cursor=pointer]:
              - generic [ref=f1e258]: 已运行命令
          - button "已思考 3 秒" [ref=f1e266] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e270]:
            - button "操作记录：已运行命令，已完成" [ref=f1e271] [cursor=pointer]:
              - generic [ref=f1e276]: 已运行命令
          - button "已思考 5 秒" [ref=f1e284] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e288]:
            - button "操作记录：已调用工具，已完成" [ref=f1e289] [cursor=pointer]:
              - generic [ref=f1e295]: 已调用工具
          - button "已思考 1 秒" [ref=f1e303] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e307]:
            - button "操作记录：已调用工具，已完成" [ref=f1e308] [cursor=pointer]:
              - generic [ref=f1e314]: 已调用工具
          - generic [ref=f1e320]:
            - button "思考中…" [ref=f1e322] [cursor=pointer]
            - generic [ref=f1e325]: Need propose next actions before final.
        - region "输入区" [ref=f1e328]:
          - generic [ref=f1e330]:
            - combobox "需求输入" [ref=f1e332]
            - generic [ref=f1e333]:
              - button "添加内容" [ref=f1e335] [cursor=pointer]
              - button "审批档" [ref=f1e338] [cursor=pointer]:
                - generic [ref=f1e342]: 请求批准
                - generic [aria-hidden] [ref=f1e343]: ▾
              - button "选择项目" [ref=f1e345] [cursor=pointer]:
                - generic [ref=f1e349]: UI
              - button "选择模型" [ref=f1e351] [cursor=pointer]:
                - generic [ref=f1e352]: private/mimo-v2.6-flash
                - generic [aria-hidden] [ref=f1e353]: ▾
              - button "停止" [ref=f1e355] [cursor=pointer]
      - complementary "结果区" [ref=f1e358]:
        - separator "调整结果区宽度" [ref=f1e359]
        - tablist "结果区视图" [ref=f1e360]:
          - tab "文件" [selected] [ref=f1e361] [cursor=pointer]
          - tab "变更" [ref=f1e363] [cursor=pointer]
        - generic [ref=f1e366]:
          - list [ref=f1e367]:
            - listitem [ref=f1e368]:
              - button "price.mjs 本任务文件" [ref=f1e369] [cursor=pointer]:
                - generic [ref=f1e370]: price.mjs
                - generic [ref=f1e371]: 本任务文件
            - listitem [ref=f1e372]:
              - button "price.test.mjs 本任务文件" [ref=f1e373] [cursor=pointer]:
                - generic [ref=f1e374]: price.test.mjs
                - generic [ref=f1e375]: 本任务文件
          - region "结果区项目文件" [ref=f1e376]:
            - generic [ref=f1e377]:
              - button "index.html" [ref=f1e379] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e380]: 📄
              - button "price.mjs" [ref=f1e383] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e384]: 📄
              - button "price.test.mjs" [ref=f1e387] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e388]: 📄
              - button "worker.mjs" [ref=f1e391] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e392]: 📄
          - generic [ref=f1e394]:
            - paragraph [ref=f1e395]: price.mjs
            - paragraph [ref=f1e396]: 这种文件暂不支持内嵌预览，可以用系统应用打开。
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
  109 |   if (item.kind === 'skill') {
  110 |     const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  111 |     const outputs = readdirSync(workspace).filter(
> 112 |       (name) => !name.startsWith('.') && !['index.html', 'price.mjs', 'worker.mjs'].includes(name),
      |     ^ Error: [{"id":"01a20ff5-4eb7-7f10-ac09-cb1abd22432c","status":"inProgress","startedAtMs":1795564064000}]
  113 |     );
  114 |     await save(info, 'delivered-files', outputs);
  115 |     for (const name of outputs)
  116 |       cpSync(join(workspace, name), info.outputPath('deliverables', name), { recursive: true });
  117 |   }
  118 |   await page.screenshot({ path: info.outputPath('result.png') });
  119 |   expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  120 |   expect(history.turns.length).toBeGreaterThan(0);
  121 |   expect(
  122 |     history.turns.every((x) => x.status === 'completed'),
  123 |     JSON.stringify(history.turns),
  124 |   ).toBe(true);
  125 |   const answer = history.items
  126 |     .filter((x) => x.type === 'agentMessage')
  127 |     .map((x) => x.text)
  128 |     .join('\n');
  129 |   expect(answer.length).toBeGreaterThan(30);
  130 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  131 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  132 |     .trim()
  133 |     .split('\n')
  134 |     .filter(Boolean)
  135 |     .map(JSON.parse);
  136 |   await save(info, 'wire', wire);
  137 |   const requests = wire.filter((x) => x.type === 'request');
  138 |   expect(requests.length).toBeGreaterThan(0);
  139 |   expect(
  140 |     requests.every(
  141 |       (x) =>
  142 |         x.model === 'mimo-v2.6-flash' &&
  143 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  144 |     ),
  145 |   ).toBe(true);
  146 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  147 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  148 |   return { answer, history, home };
  149 | }
  150 | 
  151 | const scenarios = {
  152 |   'grill-me':
  153 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  154 |   'codebase-design':
  155 |     '订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。',
  156 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  157 |   handoff:
  158 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  159 |   research:
  160 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  161 |   'research-report':
  162 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  163 |   teach:
  164 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。',
  165 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  166 |   implement:
  167 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  168 |   'to-spec':
  169 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。没有工单系统，明确记录该前置条件。',
  170 |   'to-tickets':
  171 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  172 |   triage:
  173 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  174 |   'code-review':
  175 |     '审查当前目录 price.mjs 中的 total(rows) 对空数组和两行订单的行为。没有git基线和工单系统，明确说明技能缺失的前置条件，不派生子任务。',
  176 |   'diagnosing-bugs':
  177 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  178 |   'improve-codebase-architecture':
  179 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机HTML报告，不派生子任务。',
  180 |   prototype: '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型。',
  181 |   'content-eval':
  182 |     '只依据这两条素材给出三条内容创意和评分：新人常把报销单的发票附件漏掉；财务希望统一截止时间。不要查询外部平台。',
  183 |   'academic-citation-manager':
  184 |     '把给定元数据转成一条APA参考文献：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  185 |   'cn-stats':
  186 |     '按技能真实查询一个中国全国年度GDP公开指标，报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  187 |   'web-perf':
  188 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  189 |   'workers-best-practices':
  190 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  191 |   'open-kimi-ppt':
  192 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  193 | };
  194 | for (const item of index.items) {
  195 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  196 |     page.setDefaultTimeout(20_000);
  197 |     const record = await install(page, item, info);
  198 |     console.warn('installed', item.kind, item.id);
  199 |     if (item.kind === 'connector') {
  200 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  201 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  202 |       await startTaskInWorkspace(
  203 |         page,
  204 |         electronApp,
  205 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  206 |       );
  207 |       const result = await finish(page, electronApp, info, item);
  208 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  209 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  210 |       await save(info, 'connector-status', connector);
  211 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  212 |       expect(connector.toolCount).toBeGreaterThan(0);
```