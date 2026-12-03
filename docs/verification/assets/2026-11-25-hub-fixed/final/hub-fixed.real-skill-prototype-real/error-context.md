# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> skill: prototype
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:243:3

# Error details

```
Error: [{"id":"01a21094-4ccb-7a03-86cb-fcaeb79e37e3","status":"inProgress","startedAtMs":1795574484000}]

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
              - button "/prototype 为预约的“可预约→已预约→…" [ref=f1e91] [cursor=pointer]
              - button "/prototype 为预约的“可预约→已预约→… 的更多操作" [ref=f1e94] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e98] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e99]: j
      - generic [ref=f1e100]:
        - generic [ref=f1e101]: jarod.ai
        - generic [ref=f1e102]: v44.2.0
  - generic [ref=f1e103]:
    - banner [ref=f1e104]:
      - heading "/prototype 为预约的“可预约→已预约→…" [level=1] [ref=f1e105]
      - generic [ref=f1e107]: 进行中
      - generic [ref=f1e108]:
        - button "关闭结果" [ref=f1e109] [cursor=pointer]
        - button "任务更多操作" [ref=f1e111] [cursor=pointer]:
          - generic [aria-hidden] [ref=f1e112]: ⋯
    - generic [ref=f1e113]:
      - main "对话区" [ref=f1e114]:
        - generic [ref=f1e115]:
          - feed [ref=f1e116]:
            - generic [ref=f1e120]:
              - paragraph [ref=f1e121]: /prototype 为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。 本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。若生成文件，请直接调用当前工具目录中真实的登记和打开工具。若依赖不可用，明确报告，不伪装成功。
              - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-e1efxN/.evowork/skills/prototype/SKILL.md" [ref=f1e122]: /prototype
            - generic [ref=f1e123]:
              - generic "回合处理时间" [ref=f1e124]: 已处理 6 分钟 0 秒
              - button "已思考 10 秒" [ref=f1e128] [cursor=pointer]
            - paragraph [ref=f1e135]:
              - text: 我会按
              - code [ref=f1e136]: prototype
              - text: 的 LOGIC 分支处理：先读转移规则，再生成并实际打开单文件原型。
            - group "操作记录，已完成" [ref=f1e138]:
              - button "操作记录：已运行命令，已完成" [ref=f1e139] [cursor=pointer]:
                - generic [ref=f1e144]: 已运行命令
            - button "已思考 286 秒" [ref=f1e152] [cursor=pointer]
            - paragraph [ref=f1e159]: 规则已确认：这是 LOGIC 单文件原型。我现在写入状态机、自由操作、三组引导演练与可见结论。
            - generic [ref=f1e162]:
              - list [ref=f1e163]:
                - listitem [ref=f1e164]:
                  - button "/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-e1efxN/workspace/prototype-appointment-state.html" [ref=f1e165] [cursor=pointer]
                  - generic [ref=f1e166]: +0/-0
              - button "查看完整变更" [ref=f1e167] [cursor=pointer]
            - button "已思考 15 秒" [ref=f1e172] [cursor=pointer]
            - paragraph [ref=f1e179]: 原型已写入；接下来做本地语法与结构校验，再登记并打开文件。
            - group "操作记录，已完成" [ref=f1e181]:
              - button "操作记录：已运行命令，已完成" [ref=f1e182] [cursor=pointer]:
                - generic [ref=f1e187]: 已运行命令
            - button "已思考 20 秒" [ref=f1e195] [cursor=pointer]
            - paragraph [ref=f1e202]: 基础语法通过；我再对页面内同一段纯状态机做几组边界断言。
            - group "操作记录，已完成" [ref=f1e204]:
              - button "操作记录：已运行命令，已完成" [ref=f1e205] [cursor=pointer]:
                - generic [ref=f1e210]: 已运行命令
            - button "已思考 2 秒" [ref=f1e218] [cursor=pointer]
            - group "操作记录，已完成" [ref=f1e222]:
              - button "操作记录：已调用工具，已完成" [ref=f1e223] [cursor=pointer]:
                - generic [ref=f1e229]: 已调用工具
            - button "已思考 1 秒" [ref=f1e237] [cursor=pointer]
            - group "操作记录，已完成" [ref=f1e241]:
              - button "操作记录：已调用工具，已完成" [ref=f1e242] [cursor=pointer]:
                - generic [ref=f1e248]: 已调用工具
            - generic [ref=f1e254]:
              - button "思考中…" [ref=f1e256] [cursor=pointer]
              - generic [ref=f1e259]: "束\" so no next. Use outcome delivered actions=[]. Then final. Must mention file path with line. Since final refs need line. `prototype-appointment-state.html:1`. Mention registered"
            - region "任务产物" [ref=f1e260]:
              - group "任务产物：prototype-appointment-state.html" [ref=f1e261]:
                - button "prototype-appointment-state.html 网页 · 版本 1 · 打开预览" [ref=f1e262] [cursor=pointer]:
                  - generic [ref=f1e267]:
                    - strong [ref=f1e268]: prototype-appointment-state.html
                    - generic [ref=f1e269]: 网页 · 版本 1 · 打开预览
                - button "打开方式" [ref=f1e271] [cursor=pointer]
          - button "↓ 有新内容" [ref=f1e276] [cursor=pointer]
        - region "输入区" [ref=f1e279]:
          - generic [ref=f1e281]:
            - combobox "需求输入" [ref=f1e283]
            - generic [ref=f1e284]:
              - button "添加内容" [ref=f1e286] [cursor=pointer]
              - button "审批档" [ref=f1e289] [cursor=pointer]:
                - generic [ref=f1e293]: 请求批准
                - generic [aria-hidden] [ref=f1e294]: ▾
              - button "选择项目" [ref=f1e296] [cursor=pointer]:
                - generic [ref=f1e300]: UI
              - button "选择模型" [ref=f1e302] [cursor=pointer]:
                - generic [ref=f1e303]: private/mimo-v2.6-flash
                - generic [aria-hidden] [ref=f1e304]: ▾
              - button "停止" [ref=f1e306] [cursor=pointer]
      - complementary "结果区" [ref=f1e309]:
        - separator "调整结果区宽度" [ref=f1e310]
        - tablist "结果区视图" [ref=f1e311]:
          - tab "产物" [ref=f1e312] [cursor=pointer]
          - tab "文件" [ref=f1e314] [cursor=pointer]
          - tab "浏览器" [selected] [ref=f1e316] [cursor=pointer]
        - region "文件预览：prototype-appointment-state.html" [ref=f1e319]:
          - generic [ref=f1e320]:
            - strong [ref=f1e321]: prototype-appointment-state.html
            - button "添加批注" [ref=f1e323] [cursor=pointer]
          - iframe [ref=f1e324]:
            - main [ref=f2e2]:
              - generic [ref=f2e3]:
                - paragraph [ref=f2e4]: 业务复测原型
                - heading "预约状态流：可预约 → 已预约 → 已取消" [level=1] [ref=f2e5]
                - paragraph [ref=f2e6]: 用真实按钮推动状态，检查正常转移是否顺手，以及错误动作会不会意外改变预约。
                - generic [ref=f2e7]: 一次性原型 · 状态仅保存在本页内存中
              - region "问题、假设与结论" [ref=f2e8]:
                - generic [ref=f2e9]:
                  - strong [ref=f2e10]: 要回答的问题
                  - paragraph [ref=f2e11]: 三段式状态是否清楚？非法动作是否被拦下，而不误改预约状态？
                - generic [ref=f2e12]:
                  - strong [ref=f2e13]: 本原型的假设
                  - paragraph [ref=f2e14]: 只允许“可预约→已预约→已取消”；已取消是业务终态，重置只是演示控制。
                - generic [ref=f2e15]:
                  - strong [ref=f2e16]: 当前观察结论
                  - paragraph [ref=f2e17]: 尚未操作，先跑一遍正常流程和非法动作。
              - region "可交互状态原型" [ref=f2e18]:
                - article [ref=f2e19]:
                  - generic [ref=f2e20]:
                    - generic [ref=f2e21]:
                      - heading "当前预约状态" [level=2] [ref=f2e22]
                      - paragraph [ref=f2e23]: 每次点击后，这里会显示完整状态与刚刚发生的事。
                    - button "重置演练" [ref=f2e24] [cursor=pointer]
                  - generic "允许的状态转移" [ref=f2e25]:
                    - generic [ref=f2e26]:
                      - generic [ref=f2e28]: 可预约
                      - generic [ref=f2e29]: 等待用户预约
                    - generic [aria-hidden] [ref=f2e30]: →
                    - generic [ref=f2e31]:
                      - generic [ref=f2e33]: 已预约
                      - generic [ref=f2e34]: 允许取消
                    - generic [aria-hidden] [ref=f2e35]: →
                    - generic [ref=f2e36]:
                      - generic [ref=f2e38]: 已取消
                      - generic [ref=f2e39]: 业务终态
                  - generic [ref=f2e40]:
                    - generic [ref=f2e41]:
                      - generic [ref=f2e42]: 状态
                      - generic [ref=f2e43]: 可预约
                    - generic [ref=f2e44]:
                      - generic [ref=f2e45]: 预约单号
                      - generic [ref=f2e46]: 尚未创建
                    - generic [ref=f2e47]:
                      - generic [ref=f2e48]: 允许的业务动作
                      - generic [ref=f2e49]: 预约
                    - generic [ref=f2e50]:
                      - generic [ref=f2e51]: 最近一次事件
                      - generic [ref=f2e52]: 等待操作
                  - generic [ref=f2e53]:
                    - heading "事件记录（最新在前）" [level=3] [ref=f2e54]
                    - list
                - complementary [ref=f2e55]:
                  - generic [ref=f2e56]:
                    - heading "自由操作" [level=2] [ref=f2e57]
                    - paragraph [ref=f2e58]: 按钮始终可点；不该允许的动作会给出拒绝提示。
                    - generic [ref=f2e59]:
                      - button "预约这个名额 可预约 → 已预约" [ref=f2e60] [cursor=pointer]:
                        - generic [ref=f2e61]: 预约这个名额
                        - generic [ref=f2e62]: 可预约 → 已预约
                      - button "取消这次预约 已预约 → 已取消" [ref=f2e63] [cursor=pointer]:
                        - generic [ref=f2e64]: 取消这次预约
                        - generic [ref=f2e65]: 已预约 → 已取消
                  - generic [ref=f2e66]:
                    - heading "转移规则" [level=2] [ref=f2e67]
                    - paragraph [ref=f2e68]: 先看规则，再故意点错，观察状态是否保持不变。
                    - generic [ref=f2e69]:
                      - generic [ref=f2e70]:
                        - strong [ref=f2e71]: 可预约
                        - generic [ref=f2e72]: 预约 → 已预约
                      - generic [ref=f2e73]:
                        - strong [ref=f2e74]: 已预约
                        - generic [ref=f2e75]: 取消 → 已取消
                      - generic [ref=f2e76]:
                        - strong [ref=f2e77]: 其他组合
                        - generic [ref=f2e78]: 拒绝，不改变状态
                      - generic [ref=f2e79]:
                        - strong [ref=f2e80]: 任意状态
                        - generic [ref=f2e81]: 重置 → 可预约（仅演示）
              - generic [ref=f2e82]:
                - heading "引导演练" [level=2] [ref=f2e83]
                - paragraph [ref=f2e84]: 选择场景会自动重置；按顺序点步骤，观察正常、回退与非法动作。
                - tablist "演练场景" [ref=f2e85]:
                  - tab "正常完成一次预约" [selected] [ref=f2e86] [cursor=pointer]
                  - tab "还没预约就取消" [ref=f2e87] [cursor=pointer]
                  - tab "重复预约后再取消" [ref=f2e88] [cursor=pointer]
                - generic [ref=f2e89]:
                  - generic [ref=f2e90]:
                    - heading [level=3]
                    - paragraph
                  - generic [ref=f2e92]:
                    - paragraph [ref=f2e93]: 按顺序操作
                    - list
              - generic [ref=f2e94]:
                - generic [ref=f2e95]: 复测记录
                - generic [ref=f2e96]:
                  - paragraph [ref=f2e97]: 当前结论：尚未验证
                  - paragraph [ref=f2e98]: 完成一次正常转移，并故意触发一次非法动作，页面会汇总观察结果。
              - generic [ref=f2e99]: PROTOTYPE / 隔离项目业务复测 / 无网络、无持久化、无外部依赖
```

# Test source

```ts
  71  |         (await highRisk.count()) +
  72  |         (await card.getByText('已安装', { exact: true }).count()),
  73  |     )
  74  |     .toBeGreaterThan(0);
  75  |   if (await highRisk.count()) {
  76  |     await highRisk.getByRole('textbox').fill(item.id);
  77  |     await highRisk.getByRole('button', { name: '安装', exact: true }).click();
  78  |   } else if (await dialog.count()) {
  79  |     await dialog.getByRole('checkbox').check();
  80  |     await dialog.getByRole('button', { name: '安装', exact: true }).click();
  81  |   }
  82  |   await expect(card.getByText('已安装', { exact: true })).toBeVisible({ timeout: 90_000 });
  83  |   const installed = await page.evaluate(() => window.evowork.getCatalog());
  84  |   const list =
  85  |     item.kind === 'skill'
  86  |       ? installed.skills
  87  |       : item.kind === 'expert'
  88  |         ? installed.experts
  89  |         : installed.connectors;
  90  |   expect(list.some((x) => x.id === item.id)).toBe(true);
  91  |   await save(info, 'installed', {
  92  |     item,
  93  |     hub: installed.hub.status,
  94  |     record: list.find((x) => x.id === item.id),
  95  |   });
  96  |   await page.screenshot({ path: info.outputPath('installed.png') });
  97  |   return list.find((x) => x.id === item.id);
  98  | }
  99  | async function finish(page, electronApp, info, item) {
  100 |   await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', /running|pending/, {
  101 |     timeout: 60_000,
  102 |   });
  103 |   const until = Date.now() + executionTimeout;
  104 |   let lastCapture = 0;
  105 |   while (Date.now() < until) {
  106 |     if (Date.now() - lastCapture > 15_000) {
  107 |       lastCapture = Date.now();
  108 |       await page.screenshot({ path: info.outputPath('live.png') });
  109 |       await save(
  110 |         info,
  111 |         'live-state',
  112 |         await page.evaluate(async () => {
  113 |           const s = await window.evowork.getStartup();
  114 |           const task = [...s.tasks]
  115 |             .filter((x) => !x.parentThreadId)
  116 |             .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  117 |           return {
  118 |             task,
  119 |             history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
  120 |           };
  121 |         }),
  122 |       );
  123 |     }
  124 |     const approval = page.getByLabel('需要你确认').first();
  125 |     if (await approval.count()) {
  126 |       const text = await approval.innerText();
  127 |       // Only isolated fixture work and read-only network requests are authorized.
  128 |       if (/printenv|(?:API_KEY|MODEL_KEY)|git\s+(push|commit)|rm\s+-rf/.test(text)) {
  129 |         await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  130 |       } else {
  131 |         await approval
  132 |           .getByRole('button', { name: '允许这一次', exact: true })
  133 |           .click({ timeout: 3000 })
  134 |           .catch(() => {});
  135 |       }
  136 |     }
  137 |     if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
  138 |     await page.waitForTimeout(500);
  139 |   }
  140 |   const startup = await page.evaluate(() => window.evowork.getStartup());
  141 |   const task = [...startup.tasks]
  142 |     .filter((x) => !x.parentThreadId)
  143 |     .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  144 |   const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  145 |   await save(info, 'execution', { item: item.id, task, history });
  146 |   if (item.kind === 'skill') {
  147 |     const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  148 |     const outputs = readdirSync(workspace).filter(
  149 |       (name) =>
  150 |         ![
  151 |           '.git',
  152 |           '.evowork',
  153 |           '.agents',
  154 |           'node_modules',
  155 |           'index.html',
  156 |           'price.mjs',
  157 |           'worker.mjs',
  158 |         ].includes(name),
  159 |     );
  160 |     if (['tdd', 'implement'].includes(item.id)) outputs.push('price.mjs');
  161 |     await save(info, 'delivered-files', outputs);
  162 |     for (const name of outputs)
  163 |       cpSync(join(workspace, name), info.outputPath('deliverables', name), { recursive: true });
  164 |   }
  165 |   await page.screenshot({ path: info.outputPath('result.png') });
  166 |   expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  167 |   expect(history.turns.length).toBeGreaterThan(0);
  168 |   expect(
  169 |     history.turns.every((x) => x.status === 'completed'),
  170 |     JSON.stringify(history.turns),
> 171 |   ).toBe(true);
      |     ^ Error: [{"id":"01a21094-4ccb-7a03-86cb-fcaeb79e37e3","status":"inProgress","startedAtMs":1795574484000}]
  172 |   const answer = history.items
  173 |     .filter((x) => x.type === 'agentMessage')
  174 |     .map((x) => x.text)
  175 |     .join('\n');
  176 |   expect(answer.length).toBeGreaterThan(30);
  177 |   const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  178 |   const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
  179 |     .trim()
  180 |     .split('\n')
  181 |     .filter(Boolean)
  182 |     .map(JSON.parse);
  183 |   await save(info, 'wire', wire);
  184 |   const requests = wire.filter((x) => x.type === 'request');
  185 |   expect(requests.length).toBeGreaterThan(0);
  186 |   expect(
  187 |     requests.every(
  188 |       (x) =>
  189 |         x.model === 'mimo-v2.6-flash' &&
  190 |         x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
  191 |     ),
  192 |   ).toBe(true);
  193 |   expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  194 |   expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  195 |   return { answer, history, home };
  196 | }
  197 | 
  198 | const scenarios = {
  199 |   'grill-me':
  200 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  201 |   'codebase-design':
  202 |     '假设订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。这是设计题设，无需核查本机业务源码；仅聊天答复，不保存文件。',
  203 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  204 |   handoff:
  205 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  206 |   research:
  207 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  208 |   'research-report':
  209 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  210 |   teach:
  211 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。课程可以引用本机已给出的一手材料；先完成可用第一课，不扩展多课。',
  212 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  213 |   implement:
  214 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  215 |   'to-spec':
  216 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。用户已确认行为测试接缝：取消 API 和审计输出。没有工单系统，只交付完整本机规格，不发布。',
  217 |   'to-tickets':
  218 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  219 |   triage:
  220 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  221 |   'code-review':
  222 |     '按 SPEC.md 和 CODING_STANDARDS.md 审查当前目录 price.mjs，对规格符合性和代码标准分别给结论；实际验证空数组和两行订单，生成 code-review.md。本次审查指定文件，不依赖 Git diff 或工单，不派生子任务。',
  223 |   'diagnosing-bugs':
  224 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  225 |   'improve-codebase-architecture':
  226 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机 architecture-review.html，必须离线打开且包含实际文件证据，不派生子任务。',
  227 |   prototype:
  228 |     '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  229 |   'content-eval':
  230 |     '只依据这两条素材给出三条面向三人团队员工的内容创意和七维评分：S1：新人常把报销单的发票附件漏掉；S2：财务希望统一截止时间。目的是减少漏交与逾期。请保留输入为 content-input.json，并生成完整 content-report.md 和四周计划，开始日期 2026-11-25。不要查询外部平台。',
  231 |   'academic-citation-manager':
  232 |     '把给定元数据转成一条APA参考文献并保存 references.txt：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  233 |   'cn-stats':
  234 |     '按技能真实查询一个中国全国年度GDP公开指标，查询 2025 年全国国内生产总值（主表），保存 gdp.json 并报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  235 |   'web-perf':
  236 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  237 |   'workers-best-practices':
  238 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  239 |   'open-kimi-ppt':
  240 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  241 | };
  242 | for (const item of index.items) {
  243 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  244 |     page.setDefaultTimeout(20_000);
  245 |     const record = await install(page, item, info);
  246 |     console.warn('installed', item.kind, item.id);
  247 |     if (item.id === 'mergerinfo') return;
  248 |     if (item.kind === 'connector') {
  249 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  250 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  251 |       await startTaskInWorkspace(
  252 |         page,
  253 |         electronApp,
  254 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，${item.id === 'kuka-mcp' ? '使用 ask_kuka_krl 解释 KRL 的 PTP 和 LIN 区别，只解释语法，不执行动作。' : '查询公开样例。'}不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  255 |       );
  256 |       const result = await finish(page, electronApp, info, item);
  257 |       expect(result.answer).not.toMatch(/无法回答|无法连接|工具不可用/);
  258 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  259 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  260 |       await save(info, 'connector-status', connector);
  261 |       expect(connector.status, JSON.stringify(connector)).toBe('connected');
  262 |       expect(connector.toolCount).toBeGreaterThan(0);
  263 |       const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  264 |       expect(
  265 |         calls.some(
  266 |           (x) =>
  267 |             JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
  268 |             JSON.stringify(x).includes(item.id),
  269 |         ),
  270 |         JSON.stringify(calls),
  271 |       ).toBe(true);
```