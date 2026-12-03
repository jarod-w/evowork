# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-current.real.spec.mjs >> connector: kuka-mcp
- Location: apps/desktop/test/e2e/ui/hub-current.real.spec.mjs:183:3

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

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
        - paragraph [ref=f1e117]: 测试刚安装的 库卡产品咨询 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。
        - generic [ref=f1e118]:
          - generic "回合处理时间" [ref=f1e119]: 已处理 16 秒
          - button "已思考 7 秒" [ref=f1e123] [cursor=pointer]
        - paragraph [ref=f1e130]: 我将只调用一次「库卡产品咨询」连接器，查询不含个人信息的公开样例。
        - group "操作记录，已完成" [ref=f1e132]:
          - button "操作记录：已调用工具，已完成，1 项操作失败" [ref=f1e133] [cursor=pointer]:
            - generic [ref=f1e139]: 已调用工具
            - generic [ref=f1e140]: 1 项操作失败
        - button "已思考 3 秒" [ref=f1e148] [cursor=pointer]
        - generic [ref=f1e154]:
          - paragraph [ref=f1e155]: 「库卡产品咨询」连接器测试未完成：
          - list [ref=f1e156]:
            - listitem [ref=f1e157]:
              - text: 工具调用被拒绝（
              - code [ref=f1e158]: user rejected MCP tool call
              - text: ），未返回任何查询结果。
            - listitem [ref=f1e159]: 未使用 shell、HTTP 或其他连接器替代。
            - listitem [ref=f1e160]: 未提交个人信息，也未下单。
      - region "输入区" [ref=f1e163]:
        - generic [ref=f1e165]:
          - combobox "需求输入" [ref=f1e167]
          - generic [ref=f1e168]:
            - button "添加内容" [ref=f1e170] [cursor=pointer]
            - button "审批档" [ref=f1e173] [cursor=pointer]:
              - generic [ref=f1e177]: 请求批准
              - generic [aria-hidden] [ref=f1e178]: ▾
            - button "选择项目" [ref=f1e180] [cursor=pointer]:
              - generic [ref=f1e184]: UI
            - button "选择模型" [ref=f1e186] [cursor=pointer]:
              - generic [ref=f1e187]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e188]: ▾
            - button "发送" [disabled] [ref=f1e189]
```

# Test source

```ts
  114 |           '.git',
  115 |           '.evowork',
  116 |           '.agents',
  117 |           'node_modules',
  118 |           'index.html',
  119 |           'price.mjs',
  120 |           'worker.mjs',
  121 |         ].includes(name),
  122 |     );
  123 |     await save(info, 'delivered-files', outputs);
  124 |     for (const name of outputs)
  125 |       cpSync(join(workspace, name), info.outputPath('deliverables', name), { recursive: true });
  126 |   }
  127 |   await page.screenshot({ path: info.outputPath('result.png') });
  128 |   expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  129 |   expect(history.turns.length).toBeGreaterThan(0);
  130 |   expect(
  131 |     history.turns.every((x) => x.status === 'completed'),
  132 |     JSON.stringify(history.turns),
  133 |   ).toBe(true);
  134 |   const answer = history.items
  135 |     .filter((x) => x.type === 'agentMessage')
  136 |     .map((x) => x.text)
  137 |     .join('\n');
  138 |   expect(answer.length).toBeGreaterThan(30);
  139 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  140 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  141 |     .trim()
  142 |     .split('\n')
  143 |     .filter(Boolean)
  144 |     .map(JSON.parse);
  145 |   await save(info, 'wire', wire);
  146 |   const requests = wire.filter((x) => x.type === 'request');
  147 |   expect(requests.length).toBeGreaterThan(0);
  148 |   expect(
  149 |     requests.every(
  150 |       (x) =>
  151 |         x.model === 'mimo-v2.6-flash' &&
  152 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  153 |     ),
  154 |   ).toBe(true);
  155 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  156 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  157 |   return { answer, history, home };
  158 | }
  159 | 
  160 | const scenarios = {
  161 |   'grill-me':
  162 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  163 |   'codebase-design':
  164 |     '订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。',
  165 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  166 |   handoff:
  167 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  168 |   research:
  169 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  170 |   'research-report':
  171 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  172 |   teach:
  173 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。',
  174 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  175 |   implement:
  176 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  177 |   'to-spec':
  178 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。没有工单系统，明确记录该前置条件。',
  179 |   'to-tickets':
  180 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  181 |   triage:
  182 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  183 |   'code-review':
  184 |     '审查当前目录 price.mjs 中的 total(rows) 对空数组和两行订单的行为。没有git基线和工单系统，明确说明技能缺失的前置条件，不派生子任务。',
  185 |   'diagnosing-bugs':
  186 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  187 |   'improve-codebase-architecture':
  188 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机HTML报告，不派生子任务。',
  189 |   prototype:
  190 |     '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  191 |   'content-eval':
  192 |     '只依据这两条素材给出三条内容创意和评分：新人常把报销单的发票附件漏掉；财务希望统一截止时间。不要查询外部平台。',
  193 |   'academic-citation-manager':
  194 |     '把给定元数据转成一条APA参考文献：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  195 |   'cn-stats':
  196 |     '按技能真实查询一个中国全国年度GDP公开指标，报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  197 |   'web-perf':
  198 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  199 |   'workers-best-practices':
  200 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  201 |   'open-kimi-ppt':
  202 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  203 | };
  204 | for (const item of index.items) {
  205 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  206 |     page.setDefaultTimeout(20_000);
  207 |     const record = await install(page, item, info);
  208 |     console.warn('installed', item.kind, item.id);
  209 |     if (item.kind === 'connector') {
  210 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  211 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  212 |       await startTaskInWorkspace(
  213 |         page,
> 214 |         electronApp,
      |         ^ Error: expect(received).toBe(expected) // Object.is equality
  215 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  216 |       );
  217 |       const result = await finish(page, electronApp, info, item);
  218 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  219 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  220 |       await save(info, 'connector-status', connector);
  221 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  222 |       expect(connector.toolCount).toBeGreaterThan(0);
  223 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  224 |       expect(
  225 |         calls.some(
  226 |           (x) =>
  227 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  228 |             JSON.stringify(x).includes(item.id),
  229 |         ),
  230 |         JSON.stringify(calls),
  231 |       ).toBe(true);
  232 |       expect(
  233 |         calls
  234 |           .filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_'))
  235 |           .every((x) => x.status === 'completed' && !x.error),
  236 |       ).toBe(true);
  237 |       return;
  238 |     }
  239 |     if (item.kind === 'expert') {
  240 |       await page.getByRole('tab', { name: /我的已装/ }).click();
  241 |       await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
  242 |       await page
  243 |         .getByRole('button', { name: `查看详情 · ${item.interface.displayName}`, exact: true })
  244 |         .click();
  245 |       expect(record.instructions?.length).toBeGreaterThan(100);
  246 |       await page.getByRole('button', { name: '直接对话', exact: true }).click();
  247 |       await page
  248 |         .getByLabel('需求输入')
  249 |         .fill(
  250 |           `请先复述当前工作角色的名称，再以该角色分析这个虚构样例：三人团队准备上线预约工具，尚无真实客户数据，仅有一条“取消后仍占用时段”的报告。给出与你专业最相关的风险、缺失证据和一个可验收的下一步。不要调用工具、不要联网、不要创建子任务，不要编造已有证据。`,
  251 |         );
  252 |       await page.getByRole('button', { name: '发送', exact: true }).click();
  253 |       console.warn('sent', item.kind, item.id);
  254 |       const result = await finish(page, electronApp, info, item);
  255 |       expect(result.answer).toContain(record.name);
  256 |       expect(result.answer).toMatch(/证据|验证|验收|确认|测试|核|数据|信息/);
  257 |       return;
  258 |     }
  259 |     const { workspace } = await electronApp.evaluate(() => ({
  260 |       workspace: globalThis.__evoworkE2E.workspace,
  261 |     }));
  262 |     writeFileSync(
  263 |       join(workspace, 'price.mjs'),
  264 |       'export function total(rows) { if (!rows.length) return undefined; return rows.reduce((n,r)=>n+r.price*r.quantity,0); }\n',
  265 |     );
  266 |     writeFileSync(
  267 |       join(workspace, 'worker.mjs'),
  268 |       'let secret="test-only-placeholder"; export default {async fetch(request,env){const data=await request.json(); return new Response(JSON.stringify({secret,data}));}};\n',
  269 |     );
  270 |     writeFileSync(
  271 |       join(workspace, 'index.html'),
  272 |       '<html><head><script src="https://example.com/large.js"></script></head><body><img src="hero.jpg"><h1>预约</h1></body></html>',
  273 |     );
  274 |     if (item.id === 'research-report') {
  275 |       mkdirSync(join(workspace, 'demo', 'results'), { recursive: true });
  276 |       writeFileSync(
  277 |         join(workspace, 'demo', 'outline.yaml'),
  278 |         'topic: demo\nitems:\n  - name: Sample Alpha\noutput_dir: ./results\nexecution:\n  output_dir: ./results\n',
  279 |       );
  280 |       writeFileSync(
  281 |         join(workspace, 'demo', 'fields.yaml'),
  282 |         '基本信息:\n  - name\n  - score\n  - unreliable\n',
  283 |       );
  284 |       writeFileSync(
  285 |         join(workspace, 'demo', 'results', 'one.json'),
  286 |         JSON.stringify({
  287 |           name: 'Sample Alpha',
  288 |           score: 73,
  289 |           unreliable: '[不确定] 999',
  290 |           uncertain: ['unreliable'],
  291 |         }),
  292 |       );
  293 |     }
  294 |     await page.getByRole('button', { name: '新建任务', exact: true }).click();
  295 |     await page.getByRole('button', { name: '选择项目' }).click();
  296 |     await page.getByRole('menuitem', { name: /^UI/ }).click();
  297 |     await page.getByLabel('需求输入').fill(`/${item.id}`);
  298 |     await page.screenshot({ path: info.outputPath('skill-picker.png') });
  299 |     await save(
  300 |       info,
  301 |       'composer-context',
  302 |       await page.evaluate(() => window.evowork.getComposerContext({ forceReload: true })),
  303 |     );
  304 |     await page.getByRole('option', { name: new RegExp(item.id) }).click();
  305 |     console.warn('selected', item.id);
  306 |     await page
  307 |       .getByLabel('需求输入')
  308 |       .fill(
  309 |         `/${item.id} ${scenarios[item.id]}\n本次是隔离环境中的功能冒烟，请执行一个最小步骤后结束。允许读写当前项目和技能规定的临时输出，不读取环境变量或凭据，不提交git、不写外部系统、不创建子任务。若技能依赖不存在的工具或资料，明确报告，不伪装成功。`,
  310 |       );
  311 |     await page.getByRole('button', { name: '发送', exact: true }).click();
  312 |     console.warn('sent', item.kind, item.id);
  313 |     const result = await finish(page, electronApp, info, item);
  314 |     if (
```