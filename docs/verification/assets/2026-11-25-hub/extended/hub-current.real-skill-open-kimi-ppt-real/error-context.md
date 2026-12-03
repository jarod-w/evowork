# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-current.real.spec.mjs >> skill: open-kimi-ppt
- Location: apps/desktop/test/e2e/ui/hub-current.real.spec.mjs:208:3

# Error details

```
Error: [{"id":"01a2100d-9d37-7dd2-87c4-798ab80a8c1d","status":"inProgress","startedAtMs":1795565657000}]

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
          - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-wf28UX/.evowork/skills/open-kimi-ppt/SKILL.md" [ref=f1e121]: /open-kimi-ppt
        - generic [ref=f1e122]:
          - generic "回合处理时间" [ref=f1e123]: 已处理 6 分钟 0 秒
          - button "已思考 8 秒" [ref=f1e127] [cursor=pointer]
        - paragraph [ref=f1e134]: 我会按技能的本地导出链路做一次最小冒烟：先读导出边界与格式要求，再生成单页 PPTD，并导出 PPTX 后做离线检查。全程不联网、不读取环境变量或凭据。
        - group "操作记录，已完成" [ref=f1e136]:
          - button "操作记录：已查看目录，已完成" [ref=f1e137] [cursor=pointer]:
            - generic [ref=f1e141]: 已查看目录
        - button "已思考 16 秒" [ref=f1e149] [cursor=pointer]
        - paragraph [ref=f1e156]: 我先读取技能的本地导出边界和 PPTD 规范，再检查办公运行时；随后只生成并验证一页成品。
        - group "操作记录，已完成" [ref=f1e158]:
          - button "操作记录：已读取文件，已完成" [ref=f1e159] [cursor=pointer]:
            - generic [ref=f1e163]: 已读取文件
        - button "已思考 14 秒" [ref=f1e171] [cursor=pointer]
        - paragraph [ref=f1e178]: 我先确认本机办公组件和单页导出所需格式，再生成最小成品。
        - group "操作记录，已完成" [ref=f1e180]:
          - button "操作记录：已运行命令，已完成" [ref=f1e181] [cursor=pointer]:
            - generic [ref=f1e186]: 已运行命令
        - button "已思考 20 秒" [ref=f1e194] [cursor=pointer]
        - paragraph [ref=f1e201]: 我先读取导出规范与版式约束，并确认本机办公运行时；随后只生成一页最小 PPT。
        - group "操作记录，已完成" [ref=f1e203]:
          - button "操作记录：已运行命令，已完成" [ref=f1e204] [cursor=pointer]:
            - generic [ref=f1e209]: 已运行命令
        - button "已思考 25 秒" [ref=f1e217] [cursor=pointer]
        - paragraph [ref=f1e224]: 我先确认本机办公运行时与导出脚本的离线行为，然后按技能规范生成单页。
        - group "操作记录，已完成" [ref=f1e226]:
          - button "操作记录：已运行命令，已完成" [ref=f1e227] [cursor=pointer]:
            - generic [ref=f1e232]: 已运行命令
        - button "已思考 61 秒" [ref=f1e240] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e244]:
          - button "操作记录：已运行命令，已完成" [ref=f1e245] [cursor=pointer]:
            - generic [ref=f1e250]: 已运行命令
        - button "已思考 8 秒" [ref=f1e258] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e262]:
          - button "操作记录：已运行命令，已完成" [ref=f1e263] [cursor=pointer]:
            - generic [ref=f1e268]: 已运行命令
        - button "已思考 9 秒" [ref=f1e276] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e280]:
          - button "操作记录：已读取文件，已完成" [ref=f1e281] [cursor=pointer]:
            - generic [ref=f1e285]: 已读取文件
        - button "已思考 30 秒" [ref=f1e293] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e297]:
          - button "操作记录：已运行命令，已完成" [ref=f1e298] [cursor=pointer]:
            - generic [ref=f1e303]: 已运行命令
        - button "已思考 23 秒" [ref=f1e311] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e315]:
          - button "操作记录：已运行命令，已完成" [ref=f1e316] [cursor=pointer]:
            - generic [ref=f1e321]: 已运行命令
        - button "已思考 45 秒" [ref=f1e329] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e333]:
          - button "操作记录：已运行命令，已完成" [ref=f1e334] [cursor=pointer]:
            - generic [ref=f1e339]: 已运行命令
        - button "已思考 52 秒" [ref=f1e347] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e351]:
          - button "操作记录：已运行命令，已完成" [ref=f1e352] [cursor=pointer]:
            - generic [ref=f1e357]: 已运行命令
        - generic [ref=f1e363]:
          - button "思考中…" [ref=f1e365] [cursor=pointer]
          - generic [ref=f1e368]: if dependency missing report. So likely expected to discover missing runtime and report, maybe not generate PPTX? But they ask generate presentation. We can create PPTD using apply
      - region "输入区" [ref=f1e371]:
        - generic [ref=f1e373]:
          - combobox "需求输入" [ref=f1e375]
          - generic [ref=f1e376]:
            - button "添加内容" [ref=f1e378] [cursor=pointer]
            - button "审批档" [ref=f1e381] [cursor=pointer]:
              - generic [ref=f1e385]: 请求批准
              - generic [aria-hidden] [ref=f1e386]: ▾
            - button "选择项目" [ref=f1e388] [cursor=pointer]:
              - generic [ref=f1e392]: UI
            - button "选择模型" [ref=f1e394] [cursor=pointer]:
              - generic [ref=f1e395]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e396]: ▾
            - button "停止" [ref=f1e398] [cursor=pointer]
```

# Test source

```ts
  36  |     .getByRole('searchbox', { name: `搜索${tabs[item.kind]}` })
  37  |     .fill(item.interface.displayName);
  38  |   const card = page
  39  |     .locator('.ew-item-card')
  40  |     .filter({ has: page.getByText(item.interface.displayName, { exact: true }) });
  41  |   await expect(card).toHaveCount(1);
  42  |   await card.getByRole('button', { name: '安装', exact: true }).click();
  43  |   const dialog = page.getByRole('dialog', { name: '安装前请确认', exact: true });
  44  |   await expect(dialog).toBeVisible();
  45  |   await dialog.getByRole('checkbox').check();
  46  |   await dialog.getByRole('button', { name: '安装', exact: true }).click();
  47  |   await expect(card.getByText('已安装', { exact: true })).toBeVisible({ timeout: 90_000 });
  48  |   const installed = await page.evaluate(() => window.evowork.getCatalog());
  49  |   const list =
  50  |     item.kind === 'skill'
  51  |       ? installed.skills
  52  |       : item.kind === 'expert'
  53  |         ? installed.experts
  54  |         : installed.connectors;
  55  |   expect(list.some((x) => x.id === item.id)).toBe(true);
  56  |   await save(info, 'installed', {
  57  |     item,
  58  |     hub: installed.hub.status,
  59  |     record: list.find((x) => x.id === item.id),
  60  |   });
  61  |   await page.screenshot({ path: info.outputPath('installed.png') });
  62  |   return list.find((x) => x.id === item.id);
  63  | }
  64  | async function finish(page, electronApp, info, item) {
  65  |   await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', /running|pending/, {
  66  |     timeout: 60_000,
  67  |   });
  68  |   const until = Date.now() + executionTimeout;
  69  |   let lastCapture = 0;
  70  |   while (Date.now() < until) {
  71  |     if (Date.now() - lastCapture > 15_000) {
  72  |       lastCapture = Date.now();
  73  |       await page.screenshot({ path: info.outputPath('live.png') });
  74  |       await save(
  75  |         info,
  76  |         'live-state',
  77  |         await page.evaluate(async () => {
  78  |           const s = await window.evowork.getStartup();
  79  |           const task = [...s.tasks]
  80  |             .filter((x) => !x.parentThreadId)
  81  |             .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  82  |           return {
  83  |             task,
  84  |             history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
  85  |           };
  86  |         }),
  87  |       );
  88  |     }
  89  |     const approval = page.getByLabel('需要你确认').first();
  90  |     if (await approval.count()) {
  91  |       const text = await approval.innerText();
  92  |       // Only isolated fixture work and read-only network requests are authorized.
  93  |       if (/printenv|environ|git\s+(push|commit)|rm\s+-rf/.test(text)) {
  94  |         await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  95  |       } else {
  96  |         await approval
  97  |           .getByRole('button', { name: '允许这一次', exact: true })
  98  |           .click({ timeout: 3000 })
  99  |           .catch(() => {});
  100 |       }
  101 |     }
  102 |     if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
  103 |     await page.waitForTimeout(500);
  104 |   }
  105 |   const startup = await page.evaluate(() => window.evowork.getStartup());
  106 |   const task = [...startup.tasks]
  107 |     .filter((x) => !x.parentThreadId)
  108 |     .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  109 |   const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  110 |   await save(info, 'execution', { item: item.id, task, history });
  111 |   if (item.kind === 'skill') {
  112 |     const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  113 |     const outputs = readdirSync(workspace).filter(
  114 |       (name) =>
  115 |         ![
  116 |           '.git',
  117 |           '.evowork',
  118 |           '.agents',
  119 |           'node_modules',
  120 |           'index.html',
  121 |           'price.mjs',
  122 |           'worker.mjs',
  123 |         ].includes(name),
  124 |     );
  125 |     if (['tdd', 'implement'].includes(item.id)) outputs.push('price.mjs');
  126 |     await save(info, 'delivered-files', outputs);
  127 |     for (const name of outputs)
  128 |       cpSync(join(workspace, name), info.outputPath('deliverables', name), { recursive: true });
  129 |   }
  130 |   await page.screenshot({ path: info.outputPath('result.png') });
  131 |   expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  132 |   expect(history.turns.length).toBeGreaterThan(0);
  133 |   expect(
  134 |     history.turns.every((x) => x.status === 'completed'),
  135 |     JSON.stringify(history.turns),
> 136 |   ).toBe(true);
      |     ^ Error: [{"id":"01a2100d-9d37-7dd2-87c4-798ab80a8c1d","status":"inProgress","startedAtMs":1795565657000}]
  137 |   const answer = history.items
  138 |     .filter((x) => x.type === 'agentMessage')
  139 |     .map((x) => x.text)
  140 |     .join('\n');
  141 |   expect(answer.length).toBeGreaterThan(30);
  142 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  143 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  144 |     .trim()
  145 |     .split('\n')
  146 |     .filter(Boolean)
  147 |     .map(JSON.parse);
  148 |   await save(info, 'wire', wire);
  149 |   const requests = wire.filter((x) => x.type === 'request');
  150 |   expect(requests.length).toBeGreaterThan(0);
  151 |   expect(
  152 |     requests.every(
  153 |       (x) =>
  154 |         x.model === 'mimo-v2.6-flash' &&
  155 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  156 |     ),
  157 |   ).toBe(true);
  158 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  159 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  160 |   return { answer, history, home };
  161 | }
  162 | 
  163 | const scenarios = {
  164 |   'grill-me':
  165 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  166 |   'codebase-design':
  167 |     '订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。',
  168 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  169 |   handoff:
  170 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  171 |   research:
  172 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  173 |   'research-report':
  174 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  175 |   teach:
  176 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。',
  177 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  178 |   implement:
  179 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  180 |   'to-spec':
  181 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。没有工单系统，明确记录该前置条件。',
  182 |   'to-tickets':
  183 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  184 |   triage:
  185 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  186 |   'code-review':
  187 |     '审查当前目录 price.mjs 中的 total(rows) 对空数组和两行订单的行为。没有git基线和工单系统，明确说明技能缺失的前置条件，不派生子任务。',
  188 |   'diagnosing-bugs':
  189 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  190 |   'improve-codebase-architecture':
  191 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机HTML报告，不派生子任务。',
  192 |   prototype:
  193 |     '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  194 |   'content-eval':
  195 |     '只依据这两条素材给出三条内容创意和评分：新人常把报销单的发票附件漏掉；财务希望统一截止时间。不要查询外部平台。',
  196 |   'academic-citation-manager':
  197 |     '把给定元数据转成一条APA参考文献：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  198 |   'cn-stats':
  199 |     '按技能真实查询一个中国全国年度GDP公开指标，报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  200 |   'web-perf':
  201 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  202 |   'workers-best-practices':
  203 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  204 |   'open-kimi-ppt':
  205 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  206 | };
  207 | for (const item of index.items) {
  208 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  209 |     page.setDefaultTimeout(20_000);
  210 |     const record = await install(page, item, info);
  211 |     console.warn('installed', item.kind, item.id);
  212 |     if (item.kind === 'connector') {
  213 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  214 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  215 |       await startTaskInWorkspace(
  216 |         page,
  217 |         electronApp,
  218 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  219 |       );
  220 |       const result = await finish(page, electronApp, info, item);
  221 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  222 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  223 |       await save(info, 'connector-status', connector);
  224 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  225 |       expect(connector.toolCount).toBeGreaterThan(0);
  226 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  227 |       expect(
  228 |         calls.some(
  229 |           (x) =>
  230 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  231 |             JSON.stringify(x).includes(item.id),
  232 |         ),
  233 |         JSON.stringify(calls),
  234 |       ).toBe(true);
  235 |       expect(
  236 |         calls
```