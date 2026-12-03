# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> skill: codebase-design
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:230:3

# Error details

```
Error: [{"id":"01a2106c-df0a-7991-b51b-9c5d506ab58b","status":"inProgress","startedAtMs":1795571900000}]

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
              - button "/codebase-design 订单系统暴露了…" [ref=f1e91] [cursor=pointer]
              - button "/codebase-design 订单系统暴露了… 的更多操作" [ref=f1e94] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e98] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e99]: j
      - generic [ref=f1e100]:
        - generic [ref=f1e101]: jarod.ai
        - generic [ref=f1e102]: v44.2.0
  - generic [ref=f1e103]:
    - banner [ref=f1e104]:
      - heading "/codebase-design 订单系统暴露了…" [level=1] [ref=f1e105]
      - generic [ref=f1e107]: 进行中
      - button "任务更多操作" [ref=f1e110] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e111]: ⋯
    - main "对话区" [ref=f1e113]:
      - feed [ref=f1e115]:
        - generic [ref=f1e119]:
          - paragraph [ref=f1e120]: /codebase-design 订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。 本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。文件交付使用当前目录中真实可用的文件工具。若依赖不可用，明确报告，不伪装成功。
          - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-viSYgG/.evowork/skills/codebase-design/SKILL.md" [ref=f1e121]: /codebase-design
        - generic [ref=f1e122]:
          - generic "回合处理时间" [ref=f1e123]: 处理记录 · 已停止
          - button "已思考 7 秒" [ref=f1e127] [cursor=pointer]
        - paragraph [ref=f1e134]: 我会先按技能核对设计原则，再定位订单系统的12个数据库方法及其调用点；随后用 module/interface/depth/seam 分析并交付一份最小接口草案。
        - button "已思考 8 秒" [ref=f1e139] [cursor=pointer]
        - paragraph [ref=f1e146]: 计划工具在当前环境不可用，我先直接按技能原则读取设计资料并定位订单模块。
        - group "操作记录，已完成" [ref=f1e148]:
          - button "操作记录：已读取文件 · 查看目录，已完成" [ref=f1e149] [cursor=pointer]:
            - generic [ref=f1e153]: 已读取文件 · 查看目录
        - button "已思考 6 秒" [ref=f1e161] [cursor=pointer]
        - paragraph [ref=f1e168]: 我先读取项目规范与现有订单实现，确认12个方法的真实位置后再做接口收敛。
        - group "操作记录，已完成" [ref=f1e170]:
          - button "操作记录：已查看目录 · 读取文件 · 搜索文件，已完成，1 项操作失败" [ref=f1e171] [cursor=pointer]:
            - generic [ref=f1e175]: 已查看目录 · 读取文件 · 搜索文件
            - generic [ref=f1e176]: 1 项操作失败
        - button "已思考 10 秒" [ref=f1e184] [cursor=pointer]
        - paragraph [ref=f1e191]: 技能规则已读取；当前目录只有规格与两个示例文件，我继续确认是否有未列出的项目文件或隐藏目录，避免误把示例当订单系统。
        - group "操作记录，已完成" [ref=f1e193]:
          - button "操作记录：已调用工具 · 运行命令，已完成" [ref=f1e194] [cursor=pointer]:
            - generic [ref=f1e200]: 已调用工具 · 运行命令
        - button "已思考 9 秒" [ref=f1e208] [cursor=pointer]
        - paragraph [ref=f1e215]: 当前工作区确实没有订单系统源码；我会再核对全部文件内容，若仍不存在，就只交付“基于12个方法这一事实”的接口草案，并明确标注无法核验的项。
        - group "操作记录，已完成" [ref=f1e217]:
          - button "操作记录：已运行命令，已完成" [ref=f1e218] [cursor=pointer]:
            - generic [ref=f1e223]: 已运行命令
        - button "已思考 36 秒" [ref=f1e231] [cursor=pointer]
        - paragraph [ref=f1e238]: 我已确认工作区没有那12个方法的源码；接下来按最小范围产出接口草案，并把无法核验的假设逐项标明。
        - group "操作记录，已完成" [ref=f1e240]:
          - button "操作记录：已读取文件，已完成，1 项操作失败" [ref=f1e241] [cursor=pointer]:
            - generic [ref=f1e245]: 已读取文件
            - generic [ref=f1e246]: 1 项操作失败
        - button "已思考 4 秒" [ref=f1e254] [cursor=pointer]
        - paragraph [ref=f1e261]: 当前项目里没有订单实现，我会据“12个数据库方法已暴露”这一事实做最小草案，并明确标注待源码核验的假设。
        - group "操作记录，已完成" [ref=f1e263]:
          - button "操作记录：已读取文件，已完成" [ref=f1e264] [cursor=pointer]:
            - generic [ref=f1e268]: 已读取文件
        - button "已思考 70 秒" [ref=f1e276] [cursor=pointer]
        - paragraph [ref=f1e283]: 现有工作区没有订单源码，我会按最小范围交付一份明确标注证据边界、含可迁移接口草案的文档。
        - group "操作记录，已完成" [ref=f1e285]:
          - button "操作记录：已运行命令，已完成" [ref=f1e286] [cursor=pointer]:
            - generic [ref=f1e291]: 已运行命令
        - button "已思考 42 秒" [ref=f1e299] [cursor=pointer]
        - paragraph [ref=f1e306]: 我会基于现有证据边界，把接口草案压缩成少量业务意图方法，并明确数据库 adapter 退到 seam 之后。
        - group "操作记录，已完成" [ref=f1e308]:
          - button "操作记录：已运行命令，已完成" [ref=f1e309] [cursor=pointer]:
            - generic [ref=f1e314]: 已运行命令
        - button "已思考 52 秒" [ref=f1e322] [cursor=pointer]
        - paragraph [ref=f1e329]: 工作区没有订单源码，我会按最小范围交付一份标明证据边界的接口草案文档。
        - group "操作记录，已完成" [ref=f1e331]:
          - button "操作记录：已运行命令，已完成" [ref=f1e332] [cursor=pointer]:
            - generic [ref=f1e337]: 已运行命令
        - generic [ref=f1e343]:
          - button "思考中…" [ref=f1e345] [cursor=pointer]
          - generic [ref=f1e348]: "t: CommandContext): Promise<OrderReceipt>; read(query: OrderQuery): Promise<OrderView>; } ``` This is4 methods. If12 methods include more, query union covers. Depth: each command"
      - region "输入区" [ref=f1e351]:
        - generic [ref=f1e353]:
          - combobox "需求输入" [ref=f1e355]
          - generic [ref=f1e356]:
            - button "添加内容" [ref=f1e358] [cursor=pointer]
            - button "审批档" [ref=f1e361] [cursor=pointer]:
              - generic [ref=f1e365]: 请求批准
              - generic [aria-hidden] [ref=f1e366]: ▾
            - button "选择项目" [ref=f1e368] [cursor=pointer]:
              - generic [ref=f1e372]: UI
            - button "选择模型" [ref=f1e374] [cursor=pointer]:
              - generic [ref=f1e375]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e376]: ▾
            - button "停止" [ref=f1e378] [cursor=pointer]
```

# Test source

```ts
  58  |     .getByRole('searchbox', { name: `搜索${tabs[item.kind]}` })
  59  |     .fill(item.interface.displayName);
  60  |   const card = page
  61  |     .locator('.ew-item-card')
  62  |     .filter({ has: page.getByText(item.interface.displayName, { exact: true }) });
  63  |   await expect(card).toHaveCount(1);
  64  |   await card.getByRole('button', { name: '安装', exact: true }).click();
  65  |   const dialog = page.getByRole('dialog', { name: '安装前请确认', exact: true });
  66  |   await expect(dialog).toBeVisible();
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
> 158 |   ).toBe(true);
      |     ^ Error: [{"id":"01a2106c-df0a-7991-b51b-9c5d506ab58b","status":"inProgress","startedAtMs":1795571900000}]
  159 |   const answer = history.items
  160 |     .filter((x) => x.type === 'agentMessage')
  161 |     .map((x) => x.text)
  162 |     .join('\n');
  163 |   expect(answer.length).toBeGreaterThan(30);
  164 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  165 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  166 |     .trim()
  167 |     .split('\n')
  168 |     .filter(Boolean)
  169 |     .map(JSON.parse);
  170 |   await save(info, 'wire', wire);
  171 |   const requests = wire.filter((x) => x.type === 'request');
  172 |   expect(requests.length).toBeGreaterThan(0);
  173 |   expect(
  174 |     requests.every(
  175 |       (x) =>
  176 |         x.model === 'mimo-v2.6-flash' &&
  177 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  178 |     ),
  179 |   ).toBe(true);
  180 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  181 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  182 |   return { answer, history, home };
  183 | }
  184 | 
  185 | const scenarios = {
  186 |   'grill-me':
  187 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  188 |   'codebase-design':
  189 |     '订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。',
  190 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  191 |   handoff:
  192 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  193 |   research:
  194 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  195 |   'research-report':
  196 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  197 |   teach:
  198 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。课程可以引用本机已给出的一手材料；先完成可用第一课，不扩展多课。',
  199 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  200 |   implement:
  201 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  202 |   'to-spec':
  203 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。用户已确认行为测试接缝：取消 API 和审计输出。没有工单系统，只交付完整本机规格，不发布。',
  204 |   'to-tickets':
  205 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  206 |   triage:
  207 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  208 |   'code-review':
  209 |     '按 SPEC.md 和 CODING_STANDARDS.md 审查当前目录 price.mjs，对规格符合性和代码标准分别给结论；实际验证空数组和两行订单，生成 code-review.md。本次审查指定文件，不依赖 Git diff 或工单，不派生子任务。',
  210 |   'diagnosing-bugs':
  211 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  212 |   'improve-codebase-architecture':
  213 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机 architecture-review.html，必须离线打开且包含实际文件证据，不派生子任务。',
  214 |   prototype:
  215 |     '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  216 |   'content-eval':
  217 |     '只依据这两条素材给出三条面向三人团队员工的内容创意和七维评分：S1：新人常把报销单的发票附件漏掉；S2：财务希望统一截止时间。目的是减少漏交与逾期。请保留输入为 content-input.json，并生成完整 content-report.md 和四周计划，开始日期 2026-11-25。不要查询外部平台。',
  218 |   'academic-citation-manager':
  219 |     '把给定元数据转成一条APA参考文献并保存 references.txt：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  220 |   'cn-stats':
  221 |     '按技能真实查询一个中国全国年度GDP公开指标，查询 2025 年全国国内生产总值（主表），保存 gdp.json 并报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  222 |   'web-perf':
  223 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  224 |   'workers-best-practices':
  225 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  226 |   'open-kimi-ppt':
  227 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  228 | };
  229 | for (const item of index.items) {
  230 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  231 |     page.setDefaultTimeout(20_000);
  232 |     const record = await install(page, item, info);
  233 |     console.warn('installed', item.kind, item.id);
  234 |     if (item.id === 'mergerinfo') return;
  235 |     if (item.kind === 'connector') {
  236 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  237 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  238 |       await startTaskInWorkspace(
  239 |         page,
  240 |         electronApp,
  241 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，${item.id === 'kuka-mcp' ? '使用 ask_kuka_krl 解释 KRL 的 PTP 和 LIN 区别，只解释语法，不执行动作。' : '查询公开样例。'}不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  242 |       );
  243 |       const result = await finish(page, electronApp, info, item);
  244 |       expect(result.answer).not.toMatch(/无法回答|无法连接|工具不可用/);
  245 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  246 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  247 |       await save(info, 'connector-status', connector);
  248 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  249 |       expect(connector.toolCount).toBeGreaterThan(0);
  250 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  251 |       expect(
  252 |         calls.some(
  253 |           (x) =>
  254 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  255 |             JSON.stringify(x).includes(item.id),
  256 |         ),
  257 |         JSON.stringify(calls),
  258 |       ).toBe(true);
```