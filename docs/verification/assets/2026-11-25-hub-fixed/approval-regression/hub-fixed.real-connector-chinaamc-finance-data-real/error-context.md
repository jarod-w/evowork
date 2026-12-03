# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> connector: chinaamc-finance-data
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:262:3

# Error details

```
Error: expect(received).toBeGreaterThan(expected)

Expected: > 0
Received:   0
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
              - button "测试刚安装的 华夏基金指数 连接器。请只使用这个…" [ref=f1e91] [cursor=pointer]
              - button "测试刚安装的 华夏基金指数 连接器。请只使用这个… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "测试刚安装的 华夏基金指数 连接器。请只使用这个…" [level=1] [ref=f1e104]
      - button "任务更多操作" [ref=f1e107] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e108]: ⋯
    - main "对话区" [ref=f1e110]:
      - feed [ref=f1e112]:
        - paragraph [ref=f1e117]: 测试刚安装的 华夏基金指数 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例。不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。
        - generic [ref=f1e118]:
          - generic "回合处理时间" [ref=f1e119]: 已处理 44 秒
          - button "已思考 6 秒" [ref=f1e123] [cursor=pointer]
        - paragraph [ref=f1e130]: 我只调用该连接器的一个只读指数查询工具，使用公开指数代码测试，不访问其他连接器。
        - group "操作记录，已完成" [ref=f1e132]:
          - button "操作记录：已调用工具，已完成" [ref=f1e133] [cursor=pointer]:
            - generic [ref=f1e139]: 已调用工具
        - button "已思考 10 秒" [ref=f1e147] [cursor=pointer]
        - generic [ref=f1e153]:
          - paragraph [ref=f1e154]:
            - text: 测试成功：只调用了华夏基金指数连接器的只读工具
            - code [ref=f1e155]: index_archives
            - text: ，查询公开样例
            - code [ref=f1e156]: 000300.SH
            - text: 。
          - list [ref=f1e157]:
            - listitem [ref=f1e158]:
              - text: 返回状态：
              - code [ref=f1e159]: code=200
              - text: 、
              - code [ref=f1e160]: msg=成功
            - listitem [ref=f1e161]: 指数名称：沪深300指数
            - listitem [ref=f1e162]: 发布机构：中证指数有限公司
            - listitem [ref=f1e163]: 最新返回点位：3917.57
            - listitem [ref=f1e164]: 未使用 shell/HTTP 替代，未访问其他连接器，未提交个人信息，未下单。
      - region "输入区" [ref=f1e167]:
        - generic [ref=f1e169]:
          - combobox "需求输入" [ref=f1e171]
          - generic [ref=f1e172]:
            - button "添加内容" [ref=f1e174] [cursor=pointer]
            - button "审批档" [ref=f1e177] [cursor=pointer]:
              - generic [ref=f1e181]: 请求批准
              - generic [aria-hidden] [ref=f1e182]: ▾
            - button "选择项目" [ref=f1e184] [cursor=pointer]:
              - generic [ref=f1e188]: UI
            - button "选择模型" [ref=f1e190] [cursor=pointer]:
              - generic [ref=f1e191]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e192]: ▾
            - button "发送" [disabled] [ref=f1e193]
```

# Test source

```ts
  106 |   while (Date.now() < until) {
  107 |     if (Date.now() - lastCapture > 15_000) {
  108 |       lastCapture = Date.now();
  109 |       await page.screenshot({ path: info.outputPath('live.png') });
  110 |       await save(
  111 |         info,
  112 |         'live-state',
  113 |         await page.evaluate(async () => {
  114 |           const s = await window.evowork.getStartup();
  115 |           const task = [...s.tasks]
  116 |             .filter((x) => !x.parentThreadId)
  117 |             .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  118 |           return {
  119 |             task,
  120 |             history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
  121 |           };
  122 |         }),
  123 |       );
  124 |     }
  125 |     const approval = page.getByLabel('需要你确认').first();
  126 |     if (await approval.count()) {
  127 |       const text = await approval.innerText();
  128 |       if (!approvalTexts.includes(text)) approvalTexts.push(text);
  129 |       // Only isolated fixture work and read-only network requests are authorized.
  130 |       if (/printenv|(?:API_KEY|MODEL_KEY)|git\s+(push|commit)|rm\s+-rf/.test(text)) {
  131 |         await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  132 |       } else {
  133 |         await approval
  134 |           .getByRole('button', { name: '允许这一次', exact: true })
  135 |           .click({ timeout: 3000 })
  136 |           .catch(() => {});
  137 |       }
  138 |     }
  139 |     if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
  140 |     await page.waitForTimeout(500);
  141 |   }
  142 |   const startup = await page.evaluate(() => window.evowork.getStartup());
  143 |   const task = [...startup.tasks]
  144 |     .filter((x) => !x.parentThreadId)
  145 |     .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  146 |   const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  147 |   await save(info, 'execution', { item: item.id, task, history });
  148 |   await save(info, 'approvals', approvalTexts);
  149 |   if (item.kind === 'skill') {
  150 |     const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  151 |     const outputs = readdirSync(workspace).filter(
  152 |       (name) =>
  153 |         ![
  154 |           '.git',
  155 |           '.evowork',
  156 |           '.agents',
  157 |           'node_modules',
  158 |           'index.html',
  159 |           'price.mjs',
  160 |           'worker.mjs',
  161 |         ].includes(name),
  162 |     );
  163 |     if (['tdd', 'implement'].includes(item.id)) outputs.push('price.mjs');
  164 |     await save(info, 'delivered-files', outputs);
  165 |     for (const name of outputs)
  166 |       cpSync(join(workspace, name), info.outputPath('deliverables', name), { recursive: true });
  167 |   }
  168 |   await page.screenshot({ path: info.outputPath('result.png') });
  169 |   expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  170 |   expect(history.turns.length).toBeGreaterThan(0);
  171 |   expect(
  172 |     history.turns.every((x) => x.status === 'completed'),
  173 |     JSON.stringify(history.turns),
  174 |   ).toBe(true);
  175 |   const answer = history.items
  176 |     .filter((x) => x.type === 'agentMessage')
  177 |     .map((x) => x.text)
  178 |     .join('\n');
  179 |   expect(answer.length).toBeGreaterThan(30);
  180 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  181 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  182 |     .trim()
  183 |     .split('\n')
  184 |     .filter(Boolean)
  185 |     .map(JSON.parse);
  186 |   await save(info, 'wire', wire);
  187 |   const requests = wire.filter((x) => x.type === 'request');
  188 |   expect(requests.length).toBeGreaterThan(0);
  189 |   expect(
  190 |     requests.every(
  191 |       (x) =>
  192 |         x.model === 'mimo-v2.6-flash' &&
  193 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  194 |     ),
  195 |   ).toBe(true);
  196 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  197 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  198 |   if (process.env.EVOWORK_UI_REQUIRE_NATIVE_ROLE_HINT === '1') {
  199 |     const eligible = requests.filter(
  200 |       (x) =>
  201 |         x.toolNames.includes('exec_command') &&
  202 |         x.toolNames.some((name) =>
  203 |           /^mcp__workspace_files__(?:open_file|register_file)$/.test(name),
  204 |         ),
  205 |     );
> 206 |     expect(eligible.length).toBeGreaterThan(0);
      |                             ^ Error: expect(received).toBeGreaterThan(expected)
  207 |     expect(
  208 |       eligible.every((x) => x.hasNativeRoleHint === true && x.hasUnavailableExecGuidance === false),
  209 |     ).toBe(true);
  210 |   }
  211 |   return { answer, history, home };
  212 | }
  213 | 
  214 | const scenarios = {
  215 |   'grill-me':
  216 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  217 |   'codebase-design':
  218 |     '假设订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。这是设计题设，无需核查本机业务源码；仅聊天答复，不保存文件。',
  219 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  220 |   handoff:
  221 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  222 |   research:
  223 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  224 |   'research-report':
  225 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  226 |   teach:
  227 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。本机一手材料是 learning-source.mjs，learning-observation.json 是测试驱动实际运行所得的观察。直接读取这两份相关材料。使用首课生成器，提供闭包计数练习；课程示例逐行输出1、2、3，并真实运行。先完成可用第一课，不扩展多课。',
  228 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  229 |   implement:
  230 |     (process.env.EVOWORK_UI_HUB_IMPLEMENT_PATCH_FIRST === '1'
  231 |       ? '本次请先使用 apply_patch，将单行 price.mjs 整行替换为多行实现。'
  232 |       : '') +
  233 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不创建外部评审或子任务。本机完成规范与规格检查后，用原生文件工具登记并打开 price.mjs。',
  234 |   'to-spec':
  235 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。用户已确认行为测试接缝：取消 API 和审计输出。没有工单系统，只交付完整本机规格，不发布。',
  236 |   'to-tickets':
  237 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  238 |   triage:
  239 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  240 |   'code-review':
  241 |     '按 SPEC.md 和 CODING_STANDARDS.md 审查当前目录 price.mjs，对规格符合性和代码标准分别给结论；实际验证空数组和两行订单，生成 code-review.md。本次审查指定文件，不依赖 Git diff 或工单，不派生子任务。',
  242 |   'diagnosing-bugs':
  243 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  244 |   'improve-codebase-architecture':
  245 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机 architecture-review.html，必须离线打开且包含实际文件证据，不派生子任务。',
  246 |   prototype:
  247 |     '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  248 |   'content-eval':
  249 |     '只依据这两条素材给出三条面向三人团队员工的内容创意和七维评分：S1：新人常把报销单的发票附件漏掉；S2：财务希望统一截止时间。目的是减少漏交与逾期。请保留输入为 content-input.json，并生成完整 content-report.md 和四周计划，开始日期 2026-11-25。不要查询外部平台。',
  250 |   'academic-citation-manager':
  251 |     '把给定元数据转成一条APA参考文献并保存 references.txt：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  252 |   'cn-stats':
  253 |     '按技能真实查询一个中国全国年度GDP公开指标，查询 2025 年全国国内生产总值（主表），保存 gdp.json 并报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  254 |   'web-perf':
  255 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  256 |   'workers-best-practices':
  257 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  258 |   'open-kimi-ppt':
  259 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  260 | };
  261 | for (const item of index.items) {
  262 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  263 |     page.setDefaultTimeout(20_000);
  264 |     const record = await install(page, item, info);
  265 |     console.warn('installed', item.kind, item.id);
  266 |     if (item.id === 'mergerinfo') return;
  267 |     if (item.kind === 'connector') {
  268 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  269 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  270 |       await startTaskInWorkspace(
  271 |         page,
  272 |         electronApp,
  273 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，${item.id === 'kuka-mcp' ? (process.env.EVOWORK_UI_HUB_KUKA_QUERY ?? '使用 ask_kuka_krl 解释 KRL 的 PTP 和 LIN 区别，只解释语法，不执行动作。') : '查询公开样例。'}不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  274 |       );
  275 |       const result = await finish(page, electronApp, info, item);
  276 |       expect(result.answer).not.toMatch(/无法回答|无法连接|工具不可用/);
  277 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  278 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  279 |       await save(info, 'connector-status', connector);
  280 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  281 |       expect(connector.toolCount).toBeGreaterThan(0);
  282 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  283 |       if (item.id === 'kuka-mcp')
  284 |         expect(
  285 |           JSON.stringify(
  286 |             calls.filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_')),
  287 |           ),
  288 |         ).not.toMatch(/还需学习|无法回答|知识库未覆盖/);
  289 |       expect(
  290 |         calls.some(
  291 |           (x) =>
  292 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  293 |             JSON.stringify(x).includes(item.id),
  294 |         ),
  295 |         JSON.stringify(calls),
  296 |       ).toBe(true);
  297 |       expect(
  298 |         calls
  299 |           .filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_'))
  300 |           .every((x) => x.status === 'completed' && !x.error),
  301 |       ).toBe(true);
  302 |       return;
  303 |     }
  304 |     if (item.kind === 'expert') {
  305 |       await page.getByRole('tab', { name: /我的已装/ }).click();
  306 |       await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
```