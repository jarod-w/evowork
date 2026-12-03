# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-current.real.spec.mjs >> connector: mergerinfo
- Location: apps/desktop/test/e2e/ui/hub-current.real.spec.mjs:183:3

# Error details

```
Error: {"id":"mergerinfo","name":"海外出售线索","kind":"hub","transport":"http","trusted":true,"status":"failed","category":"custom","toolPolicy":{},"url":"https://www.mergerinfo.com/api/mcp","tools":[],"toolCount":0,"authStatus":"unknown","failureSummary":"MCP startup failed: handshaking with MCP server failed: Send message error Transport [codex_rmcp_client::event_notification_transport::EventNotificationTransport<rmcp::transport::worker::WorkerTransport<rmcp::transport::streamable_http_client::StreamableHttpClientWorker<codex_rmcp_client::http_client_adapter::StreamableHttpClientAdapter>>>] error: Client error: HTTP request failed: http/request failed: error sending request for url (https://www.mergerinfo.com/api/mcp), when send initialize request: Send message error Transport [codex_rmcp_client::event_notification_transport::EventNotificationTransport<rmcp::transport::worker::WorkerTransport<rmcp::transport::streamable_http_client::StreamableHttpClientWorker<codex_rmcp_client::http_client_adapter::StreamableHttpClientAdapter>>>] error: Client error: HTTP request failed: http/request failed: error sending request for url (https://www.mergerinfo.com/api/mcp), when send initialize request"}

expect(received).toBe(expected) // Object.is equality

Expected: "connected"
Received: "failed"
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
              - button "测试刚安装的 海外出售线索 连接器。请只使用这个…" [ref=f1e91] [cursor=pointer]
              - button "测试刚安装的 海外出售线索 连接器。请只使用这个… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "测试刚安装的 海外出售线索 连接器。请只使用这个…" [level=1] [ref=f1e104]
      - button "任务更多操作" [ref=f1e107] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e108]: ⋯
    - main "对话区" [ref=f1e110]:
      - feed [ref=f1e112]:
        - paragraph [ref=f1e117]: 测试刚安装的 海外出售线索 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。
        - generic [ref=f1e118]:
          - generic "回合处理时间" [ref=f1e119]: 已处理 25 秒
          - button "已思考 3 秒" [ref=f1e123] [cursor=pointer]
        - paragraph [ref=f1e130]: 我先检查该连接器是否已暴露只读查询工具；只会调用它查询公开样例，不改用其他途径。
        - group "操作记录，已完成" [ref=f1e132]:
          - button "操作记录：已调用工具，已完成" [ref=f1e133] [cursor=pointer]:
            - generic [ref=f1e139]: 已调用工具
        - button "已思考 1 秒" [ref=f1e147] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e151]:
          - button "操作记录：已调用工具，已完成" [ref=f1e152] [cursor=pointer]:
            - generic [ref=f1e158]: 已调用工具
        - button "已思考 5 秒" [ref=f1e166] [cursor=pointer]
        - generic [ref=f1e172]:
          - paragraph [ref=f1e173]: 无法执行测试，原因是当前会话中没有暴露“海外出售线索”连接器的只读查询工具；连接器资源与模板列表也均为空。
          - paragraph [ref=f1e174]: 遵守了你的限制：未使用 shell 或 HTTP 替代，未访问其他连接器，未提交个人信息，也未下单。请确认该连接器已安装并在当前任务中启用其查询工具。
      - region "输入区" [ref=f1e177]:
        - generic [ref=f1e179]:
          - combobox "需求输入" [ref=f1e181]
          - generic [ref=f1e182]:
            - button "添加内容" [ref=f1e184] [cursor=pointer]
            - button "审批档" [ref=f1e187] [cursor=pointer]:
              - generic [ref=f1e191]: 请求批准
              - generic [aria-hidden] [ref=f1e192]: ▾
            - button "选择项目" [ref=f1e194] [cursor=pointer]:
              - generic [ref=f1e198]: UI
            - button "选择模型" [ref=f1e200] [cursor=pointer]:
              - generic [ref=f1e201]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e202]: ▾
            - button "发送" [disabled] [ref=f1e203]
```

# Test source

```ts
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
  136 |   ).toBe(true);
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
> 199 |     '按技能真实查询一个中国全国年度GDP公开指标，报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
      |                                                           ^ Error: {"id":"mergerinfo","name":"海外出售线索","kind":"hub","transport":"http","trusted":true,"status":"failed","category":"custom","toolPolicy":{},"url":"https://www.mergerinfo.com/api/mcp","tools":[],"toolCount":0,"authStatus":"unknown","failureSummary":"MCP startup failed: handshaking with MCP server failed: Send message error Transport [codex_rmcp_client::event_notification_transport::EventNotificationTransport<rmcp::transport::worker::WorkerTransport<rmcp::transport::streamable_http_client::StreamableHttpClientWorker<codex_rmcp_client::http_client_adapter::StreamableHttpClientAdapter>>>] error: Client error: HTTP request failed: http/request failed: error sending request for url (https://www.mergerinfo.com/api/mcp), when send initialize request: Send message error Transport [codex_rmcp_client::event_notification_transport::EventNotificationTransport<rmcp::transport::worker::WorkerTransport<rmcp::transport::streamable_http_client::StreamableHttpClientWorker<codex_rmcp_client::http_client_adapter::StreamableHttpClientAdapter>>>] error: Client error: HTTP request failed: http/request failed: error sending request for url (https://www.mergerinfo.com/api/mcp), when send initialize request"}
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
  237 |           .filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_'))
  238 |           .every((x) => x.status === 'completed' && !x.error),
  239 |       ).toBe(true);
  240 |       return;
  241 |     }
  242 |     if (item.kind === 'expert') {
  243 |       await page.getByRole('tab', { name: /我的已装/ }).click();
  244 |       await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
  245 |       await page
  246 |         .getByRole('button', { name: `查看详情 · ${item.interface.displayName}`, exact: true })
  247 |         .click();
  248 |       expect(record.instructions?.length).toBeGreaterThan(100);
  249 |       await page.getByRole('button', { name: '直接对话', exact: true }).click();
  250 |       await page
  251 |         .getByLabel('需求输入')
  252 |         .fill(
  253 |           `请先复述当前工作角色的名称，再以该角色分析这个虚构样例：三人团队准备上线预约工具，尚无真实客户数据，仅有一条“取消后仍占用时段”的报告。给出与你专业最相关的风险、缺失证据和一个可验收的下一步。不要调用工具、不要联网、不要创建子任务，不要编造已有证据。`,
  254 |         );
  255 |       await page.getByRole('button', { name: '发送', exact: true }).click();
  256 |       console.warn('sent', item.kind, item.id);
  257 |       const result = await finish(page, electronApp, info, item);
  258 |       expect(result.answer).toContain(record.name);
  259 |       expect(result.answer).toMatch(/证据|验证|验收|确认|测试|核|数据|信息/);
  260 |       return;
  261 |     }
  262 |     const { workspace } = await electronApp.evaluate(() => ({
  263 |       workspace: globalThis.__evoworkE2E.workspace,
  264 |     }));
  265 |     writeFileSync(
  266 |       join(workspace, 'price.mjs'),
  267 |       'export function total(rows) { if (!rows.length) return undefined; return rows.reduce((n,r)=>n+r.price*r.quantity,0); }\n',
  268 |     );
  269 |     writeFileSync(
  270 |       join(workspace, 'worker.mjs'),
  271 |       'let secret="test-only-placeholder"; export default {async fetch(request,env){const data=await request.json(); return new Response(JSON.stringify({secret,data}));}};\n',
  272 |     );
  273 |     writeFileSync(
  274 |       join(workspace, 'index.html'),
  275 |       '<html><head><script src="https://example.com/large.js"></script></head><body><img src="hero.jpg"><h1>预约</h1></body></html>',
  276 |     );
  277 |     if (item.id === 'research-report') {
  278 |       mkdirSync(join(workspace, 'demo', 'results'), { recursive: true });
  279 |       writeFileSync(
  280 |         join(workspace, 'demo', 'outline.yaml'),
  281 |         'topic: demo\nitems:\n  - name: Sample Alpha\noutput_dir: ./results\nexecution:\n  output_dir: ./results\n',
  282 |       );
  283 |       writeFileSync(
  284 |         join(workspace, 'demo', 'fields.yaml'),
  285 |         '基本信息:\n  - name\n  - score\n  - unreliable\n',
  286 |       );
  287 |       writeFileSync(
  288 |         join(workspace, 'demo', 'results', 'one.json'),
  289 |         JSON.stringify({
  290 |           name: 'Sample Alpha',
  291 |           score: 73,
  292 |           unreliable: '[不确定] 999',
  293 |           uncertain: ['unreliable'],
  294 |         }),
  295 |       );
  296 |     }
  297 |     await page.getByRole('button', { name: '新建任务', exact: true }).click();
  298 |     await page.getByRole('button', { name: '选择项目' }).click();
  299 |     await page.getByRole('menuitem', { name: /^UI/ }).click();
```