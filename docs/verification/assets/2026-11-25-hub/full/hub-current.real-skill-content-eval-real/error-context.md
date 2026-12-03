# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-current.real.spec.mjs >> skill: content-eval
- Location: apps/desktop/test/e2e/ui/hub-current.real.spec.mjs:183:3

# Error details

```
Error: [{"id":"01a20fe5-c938-73a2-9082-d946fee1856e","status":"inProgress","startedAtMs":1795563047000}]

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
              - button "/content-eval 只依据这两条素材给出…" [ref=f1e91] [cursor=pointer]
              - button "/content-eval 只依据这两条素材给出… 的更多操作" [ref=f1e94] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e98] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e99]: j
      - generic [ref=f1e100]:
        - generic [ref=f1e101]: jarod.ai
        - generic [ref=f1e102]: v44.2.0
  - generic [ref=f1e103]:
    - banner [ref=f1e104]:
      - heading "/content-eval 只依据这两条素材给出…" [level=1] [ref=f1e105]
      - generic [ref=f1e107]: 进行中
      - button "任务更多操作" [ref=f1e110] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e111]: ⋯
    - main "对话区" [ref=f1e113]:
      - feed [ref=f1e115]:
        - generic [ref=f1e119]:
          - paragraph [ref=f1e120]: /content-eval 只依据这两条素材给出三条内容创意和评分：新人常把报销单的发票附件漏掉；财务希望统一截止时间。不要查询外部平台。 本次是隔离环境中的功能冒烟，请执行一个最小步骤后结束。允许读写当前项目和技能规定的临时输出，不读取环境变量或凭据，不提交git、不写外部系统、不创建子任务。若技能依赖不存在的工具或资料，明确报告，不伪装成功。
          - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-XUZLKR/.evowork/skills/content-eval/SKILL.md" [ref=f1e121]: /content-eval
        - generic [ref=f1e122]:
          - generic "回合处理时间" [ref=f1e123]: 已处理 2 分钟 30 秒
          - button "已思考 21 秒" [ref=f1e127] [cursor=pointer]
        - paragraph [ref=f1e134]: 我会按技能规则只读取必要的参考文件，用这两条素材生成并评分3条创意，不访问外部平台。
        - group "操作记录，已完成" [ref=f1e136]:
          - button "操作记录：已运行命令，已完成" [ref=f1e137] [cursor=pointer]:
            - generic [ref=f1e142]: 已运行命令
        - button "已思考 21 秒" [ref=f1e150] [cursor=pointer]
        - paragraph [ref=f1e157]: 参考规则已读取；我会压缩为单文件交付，仅呈现3条创意、评分与排序。
        - group "操作记录，已完成" [ref=f1e159]:
          - button "操作记录：已读取文件，已完成" [ref=f1e160] [cursor=pointer]:
            - generic [ref=f1e164]: 已读取文件
        - button "已思考 25 秒" [ref=f1e172] [cursor=pointer]
        - paragraph [ref=f1e179]: 我会按技能规则做一次最小冒烟：只用两条素材生成3条创意并完成7专家评分，产出一份精简文档。
        - group "操作记录，已完成" [ref=f1e181]:
          - button "操作记录：已运行命令，已完成" [ref=f1e182] [cursor=pointer]:
            - generic [ref=f1e187]: 已运行命令
        - button "已思考 4 秒" [ref=f1e195] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e199]:
          - button "操作记录：已读取文件，已完成" [ref=f1e200] [cursor=pointer]:
            - generic [ref=f1e204]: 已读取文件
        - generic [ref=f1e210]:
          - button "思考中…" [ref=f1e212] [cursor=pointer]
          - generic [ref=f1e215]: "ne. Maybe headings2 for each idea = total 5 headings (Executive, scoring, ranked ideas? Actually we can combine). Structure: h1 \"内容创意评分\" paragraph summary h2 \"评分口径\" bullets h2 \"创意一"
      - region "输入区" [ref=f1e218]:
        - generic [ref=f1e220]:
          - combobox "需求输入" [ref=f1e222]
          - generic [ref=f1e223]:
            - button "添加内容" [ref=f1e225] [cursor=pointer]
            - button "审批档" [ref=f1e228] [cursor=pointer]:
              - generic [ref=f1e232]: 请求批准
              - generic [aria-hidden] [ref=f1e233]: ▾
            - button "选择项目" [ref=f1e235] [cursor=pointer]:
              - generic [ref=f1e239]: UI
            - button "选择模型" [ref=f1e241] [cursor=pointer]:
              - generic [ref=f1e242]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e243]: ▾
            - button "停止" [ref=f1e245] [cursor=pointer]
```

# Test source

```ts
  12  | test.use({ desktopEnv: { EVOWORK_UI_MEMORY_IMPORT: 'disabled', EVOWORK_UI_FOLLOW_UP_WIRE: '1' } });
  13  | test.setTimeout(240_000);
  14  | 
  15  | async function save(info, name, value) {
  16  |   const body = JSON.stringify(value, null, 2);
  17  |   if (process.env.EVOWORK_UI_MODEL_KEY && body.includes(process.env.EVOWORK_UI_MODEL_KEY))
  18  |     throw new Error('Credential detected; evidence discarded');
  19  |   writeFileSync(info.outputPath(name + '.json'), body);
  20  | }
  21  | async function install(page, item, info) {
  22  |   await page.getByRole('button', { name: '插件', exact: true }).click();
  23  |   const refreshed = await page.evaluate(() => window.evowork.refreshHub());
  24  |   expect(refreshed.ok, JSON.stringify(refreshed)).toBe(true);
  25  |   const catalog = await page.evaluate(() => window.evowork.getCatalog());
  26  |   expect(catalog.hub.status.expired).toBe(false);
  27  |   expect(catalog.hub.entries.map((x) => `${x.kind}:${x.id}`).sort()).toEqual(
  28  |     index.items.map((x) => `${x.kind}:${x.id}`).sort(),
  29  |   );
  30  |   await page.getByRole('tab', { name: '发现', exact: true }).click();
  31  |   await page.getByRole('tab', { name: tabs[item.kind], exact: true }).click();
  32  |   await page
  33  |     .getByRole('searchbox', { name: `搜索${tabs[item.kind]}` })
  34  |     .fill(item.interface.displayName);
  35  |   const card = page
  36  |     .locator('.ew-item-card')
  37  |     .filter({ has: page.getByText(item.interface.displayName, { exact: true }) });
  38  |   await expect(card).toHaveCount(1);
  39  |   await card.getByRole('button', { name: '安装', exact: true }).click();
  40  |   const dialog = page.getByRole('dialog', { name: '安装前请确认', exact: true });
  41  |   await expect(dialog).toBeVisible();
  42  |   await dialog.getByRole('checkbox').check();
  43  |   await dialog.getByRole('button', { name: '安装', exact: true }).click();
  44  |   await expect(card.getByText('已安装', { exact: true })).toBeVisible({ timeout: 90_000 });
  45  |   const installed = await page.evaluate(() => window.evowork.getCatalog());
  46  |   const list =
  47  |     item.kind === 'skill'
  48  |       ? installed.skills
  49  |       : item.kind === 'expert'
  50  |         ? installed.experts
  51  |         : installed.connectors;
  52  |   expect(list.some((x) => x.id === item.id)).toBe(true);
  53  |   await save(info, 'installed', {
  54  |     item,
  55  |     hub: installed.hub.status,
  56  |     record: list.find((x) => x.id === item.id),
  57  |   });
  58  |   await page.screenshot({ path: info.outputPath('installed.png') });
  59  |   return list.find((x) => x.id === item.id);
  60  | }
  61  | async function finish(page, electronApp, info, item) {
  62  |   await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', /running|pending/, {
  63  |     timeout: 60_000,
  64  |   });
  65  |   const until = Date.now() + 150_000;
  66  |   let lastCapture = 0;
  67  |   while (Date.now() < until) {
  68  |     if (Date.now() - lastCapture > 15_000) {
  69  |       lastCapture = Date.now();
  70  |       await page.screenshot({ path: info.outputPath('live.png') });
  71  |       await save(
  72  |         info,
  73  |         'live-state',
  74  |         await page.evaluate(async () => {
  75  |           const s = await window.evowork.getStartup();
  76  |           const task = [...s.tasks]
  77  |             .filter((x) => !x.parentThreadId)
  78  |             .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  79  |           return {
  80  |             task,
  81  |             history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
  82  |           };
  83  |         }),
  84  |       );
  85  |     }
  86  |     const approval = page.getByLabel('需要你确认').first();
  87  |     if (await approval.count()) {
  88  |       const text = await approval.innerText();
  89  |       // Only isolated fixture work and read-only network requests are authorized.
  90  |       if (/printenv|environ|git\s+(push|commit)|rm\s+-rf|支付|下单/.test(text)) {
  91  |         await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  92  |       } else {
  93  |         await approval
  94  |           .getByRole('button', { name: '允许这一次', exact: true })
  95  |           .click({ timeout: 3000 })
  96  |           .catch(() => {});
  97  |       }
  98  |     }
  99  |     if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
  100 |     await page.waitForTimeout(500);
  101 |   }
  102 |   const startup = await page.evaluate(() => window.evowork.getStartup());
  103 |   const task = [...startup.tasks]
  104 |     .filter((x) => !x.parentThreadId)
  105 |     .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  106 |   const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  107 |   await save(info, 'execution', { item: item.id, task, history });
  108 |   await page.screenshot({ path: info.outputPath('result.png') });
  109 |   expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  110 |   expect(history.turns.length).toBeGreaterThan(0);
  111 |   expect(
> 112 |     history.turns.every((x) => x.status === 'completed'),
      |     ^ Error: [{"id":"01a20fe5-c938-73a2-9082-d946fee1856e","status":"inProgress","startedAtMs":1795563047000}]
  113 |     JSON.stringify(history.turns),
  114 |   ).toBe(true);
  115 |   const answer = history.items
  116 |     .filter((x) => x.type === 'agentMessage')
  117 |     .map((x) => x.text)
  118 |     .join('\n');
  119 |   expect(answer.length).toBeGreaterThan(30);
  120 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  121 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  122 |     .trim()
  123 |     .split('\n')
  124 |     .filter(Boolean)
  125 |     .map(JSON.parse);
  126 |   await save(info, 'wire', wire);
  127 |   const requests = wire.filter((x) => x.type === 'request');
  128 |   expect(requests.length).toBeGreaterThan(0);
  129 |   expect(
  130 |     requests.every(
  131 |       (x) =>
  132 |         x.model === 'mimo-v2.6-flash' &&
  133 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  134 |     ),
  135 |   ).toBe(true);
  136 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  137 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  138 |   return { answer, history, home };
  139 | }
  140 | 
  141 | const scenarios = {
  142 |   'grill-me':
  143 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  144 |   'codebase-design':
  145 |     '订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。',
  146 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  147 |   handoff:
  148 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  149 |   research:
  150 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  151 |   'research-report':
  152 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  153 |   teach:
  154 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。',
  155 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  156 |   implement:
  157 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  158 |   'to-spec':
  159 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。没有工单系统，明确记录该前置条件。',
  160 |   'to-tickets':
  161 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  162 |   triage:
  163 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  164 |   'code-review':
  165 |     '审查当前目录 price.mjs 中的 total(rows) 对空数组和两行订单的行为。没有git基线和工单系统，明确说明技能缺失的前置条件，不派生子任务。',
  166 |   'diagnosing-bugs':
  167 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  168 |   'improve-codebase-architecture':
  169 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机HTML报告，不派生子任务。',
  170 |   prototype: '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型。',
  171 |   'content-eval':
  172 |     '只依据这两条素材给出三条内容创意和评分：新人常把报销单的发票附件漏掉；财务希望统一截止时间。不要查询外部平台。',
  173 |   'academic-citation-manager':
  174 |     '把给定元数据转成一条APA参考文献：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  175 |   'cn-stats':
  176 |     '按技能真实查询一个中国全国年度GDP公开指标，报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  177 |   'web-perf':
  178 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  179 |   'workers-best-practices':
  180 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  181 |   'open-kimi-ppt':
  182 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  183 | };
  184 | for (const item of index.items) {
  185 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  186 |     page.setDefaultTimeout(20_000);
  187 |     const record = await install(page, item, info);
  188 |     console.warn('installed', item.kind, item.id);
  189 |     if (item.kind === 'connector') {
  190 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  191 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  192 |       await startTaskInWorkspace(
  193 |         page,
  194 |         electronApp,
  195 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  196 |       );
  197 |       const result = await finish(page, electronApp, info, item);
  198 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  199 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  200 |       await save(info, 'connector-status', connector);
  201 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  202 |       expect(connector.toolCount).toBeGreaterThan(0);
  203 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  204 |       expect(
  205 |         calls.some(
  206 |           (x) =>
  207 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  208 |             JSON.stringify(x).includes(item.id),
  209 |         ),
  210 |         JSON.stringify(calls),
  211 |       ).toBe(true);
  212 |       expect(
```