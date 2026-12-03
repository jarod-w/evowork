# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-current.real.spec.mjs >> skill: codebase-design
- Location: apps/desktop/test/e2e/ui/hub-current.real.spec.mjs:105:3

# Error details

```
TimeoutError: locator.click: Timeout 20000ms exceeded.
Call log:
  - waiting for getByRole('option', { name: /模块设计/ })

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
        - generic:
          - generic:
            - list
    - button "jarod.ai 菜单" [ref=f1e88] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e89]: j
      - generic [ref=f1e90]:
        - generic [ref=f1e91]: jarod.ai
        - generic [ref=f1e92]: v44.2.0
  - generic [ref=f1e96]:
    - heading "有什么可以帮忙的？" [level=1] [ref=f1e97]
    - region "输入区" [ref=f1e98]:
      - generic [ref=f1e100]:
        - generic [ref=f1e101]:
          - generic [aria-hidden]: /模块设计
          - combobox "需求输入" [active] [ref=f1e102]: /模块设计 /模块设计
        - generic [ref=f1e103]:
          - button "添加内容" [ref=f1e105] [cursor=pointer]
          - button "审批档" [ref=f1e108] [cursor=pointer]:
            - generic [ref=f1e112]: 请求批准
            - generic [aria-hidden] [ref=f1e113]: ▾
          - button "选择项目" [ref=f1e115] [cursor=pointer]:
            - generic [ref=f1e119]: UI
            - generic [aria-hidden] [ref=f1e120]: ▾
          - button "选择模型" [ref=f1e122] [cursor=pointer]:
            - generic [ref=f1e123]: private/mimo-v2.6-flash
            - generic [aria-hidden] [ref=f1e124]: ▾
          - button "发送" [disabled] [ref=f1e125]
      - status "未识别的指令" [ref=f1e128]: 没有「/模块设计」这条指令，不会发给模型。指令和技能请从 / 菜单里选；要当普通文字发送，在开头多写一个 /。
```

# Test source

```ts
  53  |     hub: installed.hub.status,
  54  |     record: list.find((x) => x.id === item.id),
  55  |   });
  56  |   await page.screenshot({ path: info.outputPath('installed.png') });
  57  |   return list.find((x) => x.id === item.id);
  58  | }
  59  | async function finish(page, electronApp, info, item) {
  60  |   await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', /running|pending/, {
  61  |     timeout: 60_000,
  62  |   });
  63  |   const until = Date.now() + 150_000;
  64  |   while (Date.now() < until) {
  65  |     const approval = page.getByLabel('需要你确认').first();
  66  |     if (await approval.count()) {
  67  |       const text = await approval.innerText();
  68  |       // Only isolated fixture work and read-only network requests are authorized.
  69  |       if (/printenv|environ|git\s+(push|commit)|rm\s+-rf|支付|下单/.test(text)) {
  70  |         await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  71  |       } else {
  72  |         await approval
  73  |           .getByRole('button', { name: '允许这一次', exact: true })
  74  |           .click({ timeout: 3000 })
  75  |           .catch(() => {});
  76  |       }
  77  |     }
  78  |     if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
  79  |     await page.waitForTimeout(500);
  80  |   }
  81  |   const startup = await page.evaluate(() => window.evowork.getStartup());
  82  |   const task = [...startup.tasks]
  83  |     .filter((x) => !x.parentThreadId)
  84  |     .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  85  |   const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  86  |   await save(info, 'execution', { item: item.id, task, history });
  87  |   await page.screenshot({ path: info.outputPath('result.png') });
  88  |   expect(task.modelId).toBe('xiaomi/mimo-v2.6-flash');
  89  |   expect(history.turns.length).toBeGreaterThan(0);
  90  |   expect(
  91  |     history.turns.every((x) => x.status === 'completed'),
  92  |     JSON.stringify(history.turns),
  93  |   ).toBe(true);
  94  |   const answer = history.items
  95  |     .filter((x) => x.type === 'agentMessage')
  96  |     .map((x) => x.text)
  97  |     .join('\n');
  98  |   expect(answer.length).toBeGreaterThan(30);
  99  |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  100 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  101 |     .trim()
  102 |     .split('\n')
  103 |     .filter(Boolean)
  104 |     .map(JSON.parse);
  105 |   await save(info, 'wire', wire);
  106 |   const requests = wire.filter((x) => x.type === 'request');
  107 |   expect(requests.length).toBeGreaterThan(0);
  108 |   expect(
  109 |     requests.every(
  110 |       (x) =>
  111 |         x.model === 'mimo-v2.6-flash' &&
  112 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  113 |     ),
  114 |   ).toBe(true);
  115 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  116 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  117 |   return { answer, history, home };
  118 | }
  119 | 
  120 | const scenarios = {
  121 |   'grill-me':
  122 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  123 |   'codebase-design':
  124 |     '订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。',
  125 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  126 |   handoff:
  127 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  128 |   research:
  129 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  130 |   'research-report':
  131 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  132 |   teach:
  133 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。',
  134 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  135 |   implement:
  136 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  137 |   'to-spec':
  138 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。没有工单系统，明确记录该前置条件。',
  139 |   'to-tickets':
  140 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  141 |   triage:
  142 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  143 |   'code-review':
  144 |     '审查当前目录 price.mjs 中的 total(rows) 对空数组和两行订单的行为。没有git基线和工单系统，明确说明技能缺失的前置条件，不派生子任务。',
  145 |   'diagnosing-bugs':
  146 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  147 |   'improve-codebase-architecture':
  148 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机HTML报告，不派生子任务。',
  149 |   prototype: '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型。',
  150 |   'content-eval':
  151 |     '只依据这两条素材给出三条内容创意和评分：新人常把报销单的发票附件漏掉；财务希望统一截止时间。不要查询外部平台。',
  152 |   'academic-citation-manager':
> 153 |     '把给定元数据转成一条APA参考文献：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
      |                                                                                  ^ TimeoutError: locator.click: Timeout 20000ms exceeded.
  154 |   'cn-stats':
  155 |     '按技能真实查询一个中国全国年度GDP公开指标，报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  156 |   'web-perf':
  157 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  158 |   'workers-best-practices':
  159 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  160 |   'open-kimi-ppt':
  161 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  162 | };
  163 | for (const item of index.items) {
  164 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  165 |     page.setDefaultTimeout(20_000);
  166 |     const record = await install(page, item, info);
  167 |     console.log('installed', item.kind, item.id);
  168 |     if (item.kind === 'connector') {
  169 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  170 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  171 |       await startTaskInWorkspace(
  172 |         page,
  173 |         electronApp,
  174 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  175 |       );
  176 |       const result = await finish(page, electronApp, info, item);
  177 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  178 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  179 |       await save(info, 'connector-status', connector);
  180 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  181 |       expect(connector.toolCount).toBeGreaterThan(0);
  182 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  183 |       expect(
  184 |         calls.some(
  185 |           (x) =>
  186 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  187 |             JSON.stringify(x).includes(item.id),
  188 |         ),
  189 |         JSON.stringify(calls),
  190 |       ).toBe(true);
  191 |       expect(
  192 |         calls
  193 |           .filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_'))
  194 |           .every((x) => x.status === 'completed' && !x.error),
  195 |       ).toBe(true);
  196 |       return;
  197 |     }
  198 |     if (item.kind === 'expert') {
  199 |       await page.getByRole('tab', { name: /我的已装/ }).click();
  200 |       await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
  201 |       await page
  202 |         .getByRole('button', { name: `查看详情 · ${item.interface.displayName}`, exact: true })
  203 |         .click();
  204 |       expect(record.instructions?.length).toBeGreaterThan(100);
  205 |       await page.getByRole('button', { name: '直接对话', exact: true }).click();
  206 |       await page
  207 |         .getByLabel('需求输入')
  208 |         .fill(
  209 |           `请以当前专家角色分析这个虚构样例：三人团队准备上线预约工具，尚无真实客户数据，仅有一条“取消后仍占用时段”的报告。给出与你专业最相关的风险、缺失证据和一个可验收的下一步。不要调用工具、不要联网、不要创建子任务，不要编造已有证据。`,
  210 |         );
  211 |       await page.getByRole('button', { name: '发送', exact: true }).click();
  212 |       console.log('sent', item.kind, item.id);
  213 |       const result = await finish(page, electronApp, info, item);
  214 |       expect(result.answer).toMatch(/证据|验证|验收|确认|测试|核|数据|信息/);
  215 |       return;
  216 |     }
  217 |     const { workspace } = await electronApp.evaluate(() => ({
  218 |       workspace: globalThis.__evoworkE2E.workspace,
  219 |     }));
  220 |     writeFileSync(
  221 |       join(workspace, 'price.mjs'),
  222 |       'export function total(rows) { if (!rows.length) return undefined; return rows.reduce((n,r)=>n+r.price*r.quantity,0); }\n',
  223 |     );
  224 |     writeFileSync(
  225 |       join(workspace, 'worker.mjs'),
  226 |       'let secret="test-only-placeholder"; export default {async fetch(request,env){const data=await request.json(); return new Response(JSON.stringify({secret,data}));}};\n',
  227 |     );
  228 |     writeFileSync(
  229 |       join(workspace, 'index.html'),
  230 |       '<html><head><script src="https://example.com/large.js"></script></head><body><img src="hero.jpg"><h1>预约</h1></body></html>',
  231 |     );
  232 |     if (item.id === 'research-report') {
  233 |       mkdirSync(join(workspace, 'demo', 'results'), { recursive: true });
  234 |       writeFileSync(join(workspace, 'demo', 'outline.yaml'), 'topic: demo\noutput_dir: results\n');
  235 |       writeFileSync(
  236 |         join(workspace, 'demo', 'fields.yaml'),
  237 |         '基本信息:\n  - name\n  - score\n  - unreliable\n',
  238 |       );
  239 |       writeFileSync(
  240 |         join(workspace, 'demo', 'results', 'one.json'),
  241 |         JSON.stringify({
  242 |           name: 'Sample Alpha',
  243 |           score: 73,
  244 |           unreliable: '[不确定] 999',
  245 |           uncertain: ['unreliable'],
  246 |         }),
  247 |       );
  248 |     }
  249 |     await page.getByRole('button', { name: '新建任务', exact: true }).click();
  250 |     await page.getByRole('button', { name: '选择项目' }).click();
  251 |     await page.getByRole('menuitem', { name: /^UI/ }).click();
  252 |     await page.getByLabel('需求输入').fill(`/${item.interface.displayName}`);
  253 |     await page.screenshot({ path: info.outputPath('skill-picker.png') });
```