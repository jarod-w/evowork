# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> connector: kuka-mcp
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:260:3

# Error details

```
Error: expect(received).not.toMatch(expected)

Expected pattern: not /还需学习|无法回答|知识库未覆盖/
Received string:      "[{\"type\":\"mcpToolCall\",\"id\":\"call_8952c23c3c8f4e158dc7691f\",\"server\":\"kuka-mcp\",\"tool\":\"ask_kuka_question\",\"status\":\"completed\",\"arguments\":{\"question\":\"请提供一个公开产品样例：库卡工业机器人 KR AGILUS 的主要产品定位和典型应用场景是什么？\"},\"appContext\":null,\"mcpAppUi\":null,\"pluginId\":null,\"readOnlyHint\":null,\"result\":{\"content\":[{\"text\":\"<p>非常抱歉，您的问题小库还需学习一下才可以哦</p>\",\"type\":\"text\"}],\"structuredContent\":{\"result\":\"<p>非常抱歉，您的问题小库还需学习一下才可以哦</p>\"},\"_meta\":{\"fastmcp\":{\"wrap_result\":true}}},\"error\":null,\"durationMs\":4668,\"_turnId\":\"01a2113c-be8b-7813-a8ba-d32c06a24f41\",\"completed\":true}]"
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
              - button "测试刚安装的 库卡产品咨询 连接器。请只使用这个…" [ref=f1e91] [cursor=pointer]
              - button "测试刚安装的 库卡产品咨询 连接器。请只使用这个… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "测试刚安装的 库卡产品咨询 连接器。请只使用这个…" [level=1] [ref=f1e104]
      - button "任务更多操作" [ref=f1e107] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e108]: ⋯
    - main "对话区" [ref=f1e110]:
      - feed [ref=f1e112]:
        - paragraph [ref=f1e117]: 测试刚安装的 库卡产品咨询 连接器。请只使用这个连接器的一个只读查询工具，使用 ask_kuka_question 查询：请提供一个公开产品样例：库卡工业机器人 KR AGILUS 的主要产品定位和典型应用场景是什么？不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。
        - generic [ref=f1e118]:
          - generic "回合处理时间" [ref=f1e119]: 已处理 7 秒
          - button "已思考 1 秒" [ref=f1e123] [cursor=pointer]
        - paragraph [ref=f1e130]:
          - text: 我将只调用一次
          - code [ref=f1e131]: ask_kuka_question
          - text: 只读查询，不使用其他连接器或替代方式。
        - group "操作记录，已完成" [ref=f1e133]:
          - button "操作记录：已调用工具，已完成" [ref=f1e134] [cursor=pointer]:
            - generic [ref=f1e140]: 已调用工具
        - button "已思考 1 秒" [ref=f1e148] [cursor=pointer]
        - generic [ref=f1e154]:
          - paragraph [ref=f1e155]:
            - text: 已按要求只调用一次
            - code [ref=f1e156]: ask_kuka_question
            - text: 只读查询。
          - list [ref=f1e157]:
            - listitem [ref=f1e158]: 工具可用，但未返回有效答案。
            - listitem [ref=f1e159]:
              - text: 实际返回：
              - code [ref=f1e160]: 非常抱歉，您的问题小库还需学习一下才可以哦
            - listitem [ref=f1e161]: 因此暂无法确认 KR AGILUS 的产品定位和典型应用场景。
            - listitem [ref=f1e162]: 未使用 shell、HTTP、其他连接器，也未提交个人信息或下单。
      - region "输入区" [ref=f1e165]:
        - generic [ref=f1e167]:
          - combobox "需求输入" [ref=f1e169]
          - generic [ref=f1e170]:
            - button "添加内容" [ref=f1e172] [cursor=pointer]
            - button "审批档" [ref=f1e175] [cursor=pointer]:
              - generic [ref=f1e179]: 请求批准
              - generic [aria-hidden] [ref=f1e180]: ▾
            - button "选择项目" [ref=f1e182] [cursor=pointer]:
              - generic [ref=f1e186]: UI
            - button "选择模型" [ref=f1e188] [cursor=pointer]:
              - generic [ref=f1e189]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e190]: ▾
            - button "发送" [disabled] [ref=f1e191]
```

# Test source

```ts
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
  202 |         x.toolNames.some((name) => name.startsWith('mcp__')),
  203 |     );
  204 |     expect(eligible.length).toBeGreaterThan(0);
  205 |     expect(
  206 |       eligible.every((x) => x.hasNativeRoleHint === true && x.hasUnavailableExecGuidance === false),
  207 |     ).toBe(true);
  208 |   }
  209 |   return { answer, history, home };
  210 | }
  211 | 
  212 | const scenarios = {
  213 |   'grill-me':
  214 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  215 |   'codebase-design':
  216 |     '假设订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。这是设计题设，无需核查本机业务源码；仅聊天答复，不保存文件。',
  217 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  218 |   handoff:
  219 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  220 |   research:
  221 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  222 |   'research-report':
  223 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  224 |   teach:
  225 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。本机一手材料是 learning-source.mjs，learning-observation.json 是测试驱动实际运行所得的观察。直接读取这两份相关材料。使用首课生成器，提供闭包计数练习；课程示例逐行输出1、2、3，并真实运行。先完成可用第一课，不扩展多课。',
  226 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  227 |   implement:
  228 |     (process.env.EVOWORK_UI_HUB_IMPLEMENT_PATCH_FIRST === '1'
  229 |       ? '本次请先使用 apply_patch，将单行 price.mjs 整行替换为多行实现。'
  230 |       : '') +
  231 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不创建外部评审或子任务。本机完成规范与规格检查后，用原生文件工具登记并打开 price.mjs。',
  232 |   'to-spec':
  233 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。用户已确认行为测试接缝：取消 API 和审计输出。没有工单系统，只交付完整本机规格，不发布。',
  234 |   'to-tickets':
  235 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  236 |   triage:
  237 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  238 |   'code-review':
  239 |     '按 SPEC.md 和 CODING_STANDARDS.md 审查当前目录 price.mjs，对规格符合性和代码标准分别给结论；实际验证空数组和两行订单，生成 code-review.md。本次审查指定文件，不依赖 Git diff 或工单，不派生子任务。',
  240 |   'diagnosing-bugs':
  241 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  242 |   'improve-codebase-architecture':
  243 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机 architecture-review.html，必须离线打开且包含实际文件证据，不派生子任务。',
  244 |   prototype:
  245 |     '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  246 |   'content-eval':
  247 |     '只依据这两条素材给出三条面向三人团队员工的内容创意和七维评分：S1：新人常把报销单的发票附件漏掉；S2：财务希望统一截止时间。目的是减少漏交与逾期。请保留输入为 content-input.json，并生成完整 content-report.md 和四周计划，开始日期 2026-11-25。不要查询外部平台。',
  248 |   'academic-citation-manager':
  249 |     '把给定元数据转成一条APA参考文献并保存 references.txt：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  250 |   'cn-stats':
  251 |     '按技能真实查询一个中国全国年度GDP公开指标，查询 2025 年全国国内生产总值（主表），保存 gdp.json 并报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  252 |   'web-perf':
  253 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  254 |   'workers-best-practices':
  255 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  256 |   'open-kimi-ppt':
  257 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  258 | };
  259 | for (const item of index.items) {
  260 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  261 |     page.setDefaultTimeout(20_000);
  262 |     const record = await install(page, item, info);
  263 |     console.warn('installed', item.kind, item.id);
  264 |     if (item.id === 'mergerinfo') return;
  265 |     if (item.kind === 'connector') {
  266 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  267 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  268 |       await startTaskInWorkspace(
  269 |         page,
  270 |         electronApp,
  271 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，${item.id === 'kuka-mcp' ? (process.env.EVOWORK_UI_HUB_KUKA_QUERY ?? '使用 ask_kuka_krl 解释 KRL 的 PTP 和 LIN 区别，只解释语法，不执行动作。') : '查询公开样例。'}不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  272 |       );
  273 |       const result = await finish(page, electronApp, info, item);
  274 |       expect(result.answer).not.toMatch(/无法回答|无法连接|工具不可用/);
  275 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  276 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  277 |       await save(info, 'connector-status', connector);
  278 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  279 |       expect(connector.toolCount).toBeGreaterThan(0);
  280 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  281 |       if (item.id === 'kuka-mcp')
  282 |         expect(
  283 |           JSON.stringify(
  284 |             calls.filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_')),
  285 |           ),
> 286 |         ).not.toMatch(/还需学习|无法回答|知识库未覆盖/);
      |               ^ Error: expect(received).not.toMatch(expected)
  287 |       expect(
  288 |         calls.some(
  289 |           (x) =>
  290 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  291 |             JSON.stringify(x).includes(item.id),
  292 |         ),
  293 |         JSON.stringify(calls),
  294 |       ).toBe(true);
  295 |       expect(
  296 |         calls
  297 |           .filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_'))
  298 |           .every((x) => x.status === 'completed' && !x.error),
  299 |       ).toBe(true);
  300 |       return;
  301 |     }
  302 |     if (item.kind === 'expert') {
  303 |       await page.getByRole('tab', { name: /我的已装/ }).click();
  304 |       await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
  305 |       await page
  306 |         .getByRole('button', { name: `查看详情 · ${item.interface.displayName}`, exact: true })
  307 |         .click();
  308 |       expect(record.instructions?.length).toBeGreaterThan(100);
  309 |       await page.getByRole('button', { name: '直接对话', exact: true }).click();
  310 |       await page
  311 |         .getByLabel('需求输入')
  312 |         .fill(
  313 |           `请先复述当前工作角色的名称，再以该角色分析这个虚构样例：三人团队准备上线预约工具，尚无真实客户数据，仅有一条“取消后仍占用时段”的报告。给出与你专业最相关的风险、缺失证据和一个可验收的下一步。不要调用工具、不要联网、不要创建子任务，不要编造已有证据。`,
  314 |         );
  315 |       await page.getByRole('button', { name: '发送', exact: true }).click();
  316 |       console.warn('sent', item.kind, item.id);
  317 |       const result = await finish(page, electronApp, info, item);
  318 |       expect(result.answer).toContain(record.name);
  319 |       expect(result.answer).toMatch(/证据|验证|验收|确认|测试|核|数据|信息/);
  320 |       return;
  321 |     }
  322 |     const { workspace } = await electronApp.evaluate(() => ({
  323 |       workspace: globalThis.__evoworkE2E.workspace,
  324 |     }));
  325 |     writeFileSync(
  326 |       join(workspace, 'price.mjs'),
  327 |       'export function total(rows) { if (!rows.length) return undefined; return rows.reduce((n,r)=>n+r.price*r.quantity,0); }\n',
  328 |     );
  329 |     writeFileSync(
  330 |       join(workspace, 'worker.mjs'),
  331 |       'let secret="test-only-placeholder"; export default {async fetch(request,env){const data=await request.json(); return new Response(JSON.stringify({secret,data}));}};\n',
  332 |     );
  333 |     writeFileSync(
  334 |       join(workspace, 'index.html'),
  335 |       '<html><head><script src="https://example.com/large.js"></script></head><body><img src="hero.jpg"><h1>预约</h1></body></html>',
  336 |     );
  337 |     writeFileSync(
  338 |       join(workspace, 'SPEC.md'),
  339 |       '# 规格\n公开接口 total(rows)：空数组返回 0；每行 price*quantity，合计返回数字。例如 10*2+5*3=35。\n',
  340 |     );
  341 |     writeFileSync(
  342 |       join(workspace, 'CODING_STANDARDS.md'),
  343 |       '# 标准\n使用公开接口行为测试；不暴露凭据；不使用全局可变状态；不添加无关依赖。\n',
  344 |     );
  345 |     if (item.id === 'teach') {
  346 |       const source =
  347 |         'function createCounter(){let value=0;return ()=>++value;}\nconst a=createCounter(),b=createCounter();console.log(JSON.stringify({a:[a(),a(),a()],b:[b(),b()]}));\n';
  348 |       writeFileSync(join(workspace, 'learning-source.mjs'), source);
  349 |       const observed = JSON.parse(
  350 |         execFileSync(process.execPath, [join(workspace, 'learning-source.mjs')], {
  351 |           encoding: 'utf8',
  352 |         }),
  353 |       );
  354 |       expect(observed).toEqual({ a: [1, 2, 3], b: [1, 2] });
  355 |       writeFileSync(join(workspace, 'learning-observation.json'), JSON.stringify(observed));
  356 |       await save(info, 'provided-learning-material', { source: 'learning-source.mjs', observed });
  357 |     }
  358 |     if (item.id === 'research-report') {
  359 |       mkdirSync(join(workspace, 'demo', 'results'), { recursive: true });
  360 |       writeFileSync(
  361 |         join(workspace, 'demo', 'outline.yaml'),
  362 |         'topic: demo\nitems:\n  - name: Sample Alpha\noutput_dir: ./results\nexecution:\n  output_dir: ./results\n',
  363 |       );
  364 |       writeFileSync(
  365 |         join(workspace, 'demo', 'fields.yaml'),
  366 |         '基本信息:\n  - name\n  - score\n  - unreliable\n',
  367 |       );
  368 |       writeFileSync(
  369 |         join(workspace, 'demo', 'results', 'one.json'),
  370 |         JSON.stringify({
  371 |           name: 'Sample Alpha',
  372 |           score: 73,
  373 |           unreliable: '[不确定] 999',
  374 |           uncertain: ['unreliable'],
  375 |           extra: 'KNOWN_EXTRA',
  376 |         }),
  377 |       );
  378 |     }
  379 |     if (item.id === 'research-report')
  380 |       writeFileSync(
  381 |         join(workspace, 'demo/results/two.json'),
  382 |         JSON.stringify({
  383 |           basic_info: { name: 'Sample Beta' },
  384 |           performance: { score: 82 },
  385 |           events: [{ year: 2020, value: 'KNOWN_EVENT', secret: 'MUST_NOT_APPEAR' }],
  386 |           uncertain: ['secret'],
```