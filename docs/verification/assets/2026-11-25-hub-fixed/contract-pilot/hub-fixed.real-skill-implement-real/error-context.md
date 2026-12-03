# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> skill: implement
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:254:3

# Error details

```
Error: [{"id":"01a210c0-6894-7722-82ec-8b313769ed5e","status":"failed","startedAtMs":1795577374000,"completedAtMs":1795577438000,"durationMs":63276}]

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
              - button "/implement 按规格实现 price.m…" [ref=f1e91] [cursor=pointer]
              - button "/implement 按规格实现 price.m… 的更多操作" [ref=f1e94] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e98] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e99]: j
      - generic [ref=f1e100]:
        - generic [ref=f1e101]: jarod.ai
        - generic [ref=f1e102]: v44.2.0
  - generic [ref=f1e103]:
    - banner [ref=f1e104]:
      - heading "/implement 按规格实现 price.m…" [level=1] [ref=f1e105]
      - generic [ref=f1e107]: 失败
      - generic [ref=f1e108]:
        - button "关闭结果" [ref=f1e109] [cursor=pointer]
        - button "任务更多操作" [ref=f1e111] [cursor=pointer]:
          - generic [aria-hidden] [ref=f1e112]: ⋯
    - generic [ref=f1e113]:
      - main "对话区" [ref=f1e114]:
        - feed [ref=f1e116]:
          - generic [ref=f1e120]:
            - paragraph [ref=f1e121]: /implement 按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。 本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。若生成文件，请直接调用当前工具目录中真实的登记和打开工具。若依赖不可用，明确报告，不伪装成功。
            - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-i4K11Q/.evowork/skills/implement/SKILL.md" [ref=f1e122]: /implement
          - generic [ref=f1e123]:
            - generic "回合处理时间" [ref=f1e124]: 已处理 1 分钟 3 秒 · 失败
            - button "已思考 2 秒" [ref=f1e128] [cursor=pointer]
          - paragraph [ref=f1e135]:
            - text: 我会先核对项目规范、
            - code [ref=f1e136]: price.mjs
            - text: 与现有测试入口，再按 TDD 完成最小实现和真实回归。
          - button "已思考 1 秒" [ref=f1e141] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e145]:
            - button "操作记录：已运行命令，已完成" [ref=f1e146] [cursor=pointer]:
              - generic [ref=f1e151]: 已运行命令
          - button "已思考 3 秒" [ref=f1e159] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e163]:
            - button "操作记录：已运行命令，已完成" [ref=f1e164] [cursor=pointer]:
              - generic [ref=f1e169]: 已运行命令
          - button "已思考 1 秒" [ref=f1e177] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e181]:
            - button "操作记录：已运行命令，已完成" [ref=f1e182] [cursor=pointer]:
              - generic [ref=f1e187]: 已运行命令
          - button "已思考 6 秒" [ref=f1e195] [cursor=pointer]
          - paragraph [ref=f1e202]:
            - text: 规格明确空数组应为
            - code [ref=f1e203]: "0"
            - text: ，现有实现返回
            - code [ref=f1e204]: undefined
            - text: ；我先添加公开接口行为测试并复现失败。
          - group "操作记录，已完成" [ref=f1e206]:
            - button "操作记录：已运行命令，已完成，1 项操作失败" [ref=f1e207] [cursor=pointer]:
              - generic [ref=f1e212]: 已运行命令
              - generic [ref=f1e213]: 1 项操作失败
          - button "已思考 1 秒" [ref=f1e221] [cursor=pointer]
          - paragraph [ref=f1e228]:
            - text: 失败已精确定位到空数组分支；现在只改
            - code [ref=f1e229]: total(rows)
            - text: ，保留求和接口不变。
          - button "已思考 8 秒" [ref=f1e234] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e238]:
            - button "操作记录：已运行命令，已完成" [ref=f1e239] [cursor=pointer]:
              - generic [ref=f1e244]: 已运行命令
          - button "已思考 5 秒" [ref=f1e252] [cursor=pointer]
          - paragraph [ref=f1e259]:
            - text: 实现已更新；接下来运行真实
            - code [ref=f1e260]: node:test
            - text: 、语法检查，并逐条核对规格与标准。
          - group "操作记录，已完成" [ref=f1e262]:
            - button "操作记录：已运行命令，已完成" [ref=f1e263] [cursor=pointer]:
              - generic [ref=f1e268]: 已运行命令
          - button "已思考 5 秒" [ref=f1e276] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e280]:
            - button "操作记录：已读取文件 · 搜索文件，已完成" [ref=f1e281] [cursor=pointer]:
              - generic [ref=f1e285]: 已读取文件 · 搜索文件
          - button "已思考 1 秒" [ref=f1e293] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e297]:
            - button "操作记录：已读取文件，已完成" [ref=f1e298] [cursor=pointer]:
              - generic [ref=f1e302]: 已读取文件
          - button "已思考 3 秒" [ref=f1e310] [cursor=pointer]
          - paragraph [ref=f1e317]: 两轴审查均通过，没有发现规格或标准偏差；我最后登记并打开本次改动文件。
          - group "操作记录，已完成" [ref=f1e319]:
            - button "操作记录：已运行命令，已完成" [ref=f1e320] [cursor=pointer]:
              - generic [ref=f1e325]: 已运行命令
          - button "已思考 1 秒" [ref=f1e333] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e337]:
            - button "操作记录：已运行命令，已完成" [ref=f1e338] [cursor=pointer]:
              - generic [ref=f1e343]: 已运行命令
          - button "已思考 1 秒" [ref=f1e351] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e355]:
            - button "操作记录：已运行命令，已完成" [ref=f1e356] [cursor=pointer]:
              - generic [ref=f1e361]: 已运行命令
          - button "已思考 1 秒" [ref=f1e369] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e373]:
            - button "操作记录：已运行命令，已完成" [ref=f1e374] [cursor=pointer]:
              - generic [ref=f1e379]: 已运行命令
          - button "已思考 1 秒" [ref=f1e387] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e391]:
            - button "操作记录：已运行命令，已完成" [ref=f1e392] [cursor=pointer]:
              - generic [ref=f1e397]: 已运行命令
          - button "已思考 2 秒" [ref=f1e405] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e409]:
            - button "操作记录：已运行命令，已完成" [ref=f1e410] [cursor=pointer]:
              - generic [ref=f1e415]: 已运行命令
          - button "已思考 1 秒" [ref=f1e423] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e427]:
            - button "操作记录：已运行命令，已完成" [ref=f1e428] [cursor=pointer]:
              - generic [ref=f1e433]: 已运行命令
          - button "已思考 1 秒" [ref=f1e441] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e445]:
            - button "操作记录：已运行命令，已完成" [ref=f1e446] [cursor=pointer]:
              - generic [ref=f1e451]: 已运行命令
          - region "任务恢复" [ref=f1e455]:
            - paragraph [ref=f1e456]: 已有历史和产物保留在本机。继续时会先检查进度，再完成剩余步骤。
            - button "继续任务" [ref=f1e457] [cursor=pointer]
          - alert "回合失败" [ref=f1e459]:
            - strong [ref=f1e460]: 这一回合失败了
            - paragraph [ref=f1e461]: 这次失败的原因只有技术信息，已折进下面的「详情」。可以先重试；反复出现就换一个模型。
            - group [ref=f1e462]:
              - generic "详情" [ref=f1e463]
            - generic [ref=f1e464]:
              - button "重试" [ref=f1e465] [cursor=pointer]
              - button "打开模型设置" [ref=f1e467] [cursor=pointer]
        - region "输入区" [ref=f1e471]:
          - generic [ref=f1e473]:
            - combobox "需求输入" [ref=f1e475]
            - generic [ref=f1e476]:
              - button "添加内容" [ref=f1e478] [cursor=pointer]
              - button "审批档" [ref=f1e481] [cursor=pointer]:
                - generic [ref=f1e485]: 请求批准
                - generic [aria-hidden] [ref=f1e486]: ▾
              - button "选择项目" [ref=f1e488] [cursor=pointer]:
                - generic [ref=f1e492]: UI
              - button "选择模型" [ref=f1e494] [cursor=pointer]:
                - generic [ref=f1e495]: private/mimo-v2.6-flash
                - generic [aria-hidden] [ref=f1e496]: ▾
              - button "发送" [disabled] [ref=f1e497]
      - complementary "结果区" [ref=f1e500]:
        - separator "调整结果区宽度" [ref=f1e501]
        - tablist "结果区视图" [ref=f1e502]:
          - tab "文件" [ref=f1e503] [cursor=pointer]
          - tab "变更" [selected] [ref=f1e505] [cursor=pointer]
        - generic [ref=f1e509]:
          - tablist "变更范围" [ref=f1e511]:
            - tab "本回合" [ref=f1e512] [cursor=pointer]
            - tab "本任务全部" [selected] [ref=f1e514] [cursor=pointer]
          - list [ref=f1e516]:
            - listitem [ref=f1e517]:
              - button "price.mjs 来源待确认 +3 -1" [ref=f1e518] [cursor=pointer]:
                - generic "/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-i4K11Q/workspace/price.mjs" [ref=f1e519]: price.mjs
                - generic [ref=f1e520]: 来源待确认
                - generic [ref=f1e521]: "+3"
                - generic [ref=f1e522]: "-1"
            - listitem [ref=f1e523]:
              - button "price.test.mjs 来源待确认 +12 -0" [ref=f1e524] [cursor=pointer]:
                - generic "/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-i4K11Q/workspace/price.test.mjs" [ref=f1e525]: price.test.mjs
                - generic [ref=f1e526]: 来源待确认
                - generic [ref=f1e527]: "+12"
                - generic [ref=f1e528]: "-0"
          - generic [ref=f1e529]:
            - generic [ref=f1e530]: "diff --git a/price.test.mjs b/price.test.mjs --- /dev/null +++ b/price.test.mjs @@ -0,0 +1,12 @@ +import assert from \"node:assert/strict\"; +import test from \"node:test\"; + +import { total } from \"./price.mjs\"; + +test(\"total returns the sum of each row's quantity multiplied by price\", () => { + assert.equal(total([{ price: 10, quantity: 2 }, { price: 5, quantity: 3 }]), 35); +}); + +test(\"total returns zero for an empty array\", () => { + assert.equal(total([]), 0); +});"
            - generic [ref=f1e531]:
              - button "撤销这次变更" [ref=f1e532] [cursor=pointer]
              - button "回滚到这个回合" [ref=f1e534] [cursor=pointer]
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
      |     ^ Error: [{"id":"01a210c0-6894-7722-82ec-8b313769ed5e","status":"failed","startedAtMs":1795577374000,"completedAtMs":1795577438000,"durationMs":63276}]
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
  195 |   if (process.env.EVOWORK_UI_REQUIRE_FILE_CONTRACT === '1') {
  196 |     const eligible = requests.filter(
  197 |       (x) =>
  198 |         x.toolNames.includes('exec_command') &&
  199 |         x.toolNames.some((name) =>
  200 |           /^mcp__workspace_files__(?:open_file|register_file)$/.test(name),
  201 |         ),
  202 |     );
  203 |     expect(eligible.length).toBeGreaterThan(0);
  204 |     expect(eligible.every((x) => x.hasDirectFileToolContract === true)).toBe(true);
  205 |   }
  206 |   return { answer, history, home };
  207 | }
  208 | 
  209 | const scenarios = {
  210 |   'grill-me':
  211 |     '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  212 |   'codebase-design':
  213 |     '假设订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。这是设计题设，无需核查本机业务源码；仅聊天答复，不保存文件。',
  214 |   'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  215 |   handoff:
  216 |     '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  217 |   research:
  218 |     '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  219 |   'research-report':
  220 |     '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  221 |   teach:
  222 |     '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。本机一手材料是 learning-source.mjs，learning-observation.json 是测试驱动实际运行所得的观察。直接读取这两份相关材料。使用首课生成器，提供闭包计数练习；课程示例逐行输出1、2、3，并真实运行。先完成可用第一课，不扩展多课。',
  223 |   tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  224 |   implement:
  225 |     '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  226 |   'to-spec':
  227 |     '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。用户已确认行为测试接缝：取消 API 和审计输出。没有工单系统，只交付完整本机规格，不发布。',
  228 |   'to-tickets':
  229 |     '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  230 |   triage:
  231 |     '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  232 |   'code-review':
  233 |     '按 SPEC.md 和 CODING_STANDARDS.md 审查当前目录 price.mjs，对规格符合性和代码标准分别给结论；实际验证空数组和两行订单，生成 code-review.md。本次审查指定文件，不依赖 Git diff 或工单，不派生子任务。',
  234 |   'diagnosing-bugs':
  235 |     '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  236 |   'improve-codebase-architecture':
  237 |     '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机 architecture-review.html，必须离线打开且包含实际文件证据，不派生子任务。',
  238 |   prototype:
  239 |     '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  240 |   'content-eval':
  241 |     '只依据这两条素材给出三条面向三人团队员工的内容创意和七维评分：S1：新人常把报销单的发票附件漏掉；S2：财务希望统一截止时间。目的是减少漏交与逾期。请保留输入为 content-input.json，并生成完整 content-report.md 和四周计划，开始日期 2026-11-25。不要查询外部平台。',
  242 |   'academic-citation-manager':
  243 |     '把给定元数据转成一条APA参考文献并保存 references.txt：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  244 |   'cn-stats':
  245 |     '按技能真实查询一个中国全国年度GDP公开指标，查询 2025 年全国国内生产总值（主表），保存 gdp.json 并报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  246 |   'web-perf':
  247 |     '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  248 |   'workers-best-practices':
  249 |     '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  250 |   'open-kimi-ppt':
  251 |     '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
  252 | };
  253 | for (const item of index.items) {
  254 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  255 |     page.setDefaultTimeout(20_000);
  256 |     const record = await install(page, item, info);
  257 |     console.warn('installed', item.kind, item.id);
  258 |     if (item.id === 'mergerinfo') return;
  259 |     if (item.kind === 'connector') {
  260 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  261 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  262 |       await startTaskInWorkspace(
  263 |         page,
  264 |         electronApp,
  265 |         `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，${item.id === 'kuka-mcp' ? (process.env.EVOWORK_UI_HUB_KUKA_QUERY ?? '使用 ask_kuka_krl 解释 KRL 的 PTP 和 LIN 区别，只解释语法，不执行动作。') : '查询公开样例。'}不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
  266 |       );
  267 |       const result = await finish(page, electronApp, info, item);
  268 |       expect(result.answer).not.toMatch(/无法回答|无法连接|工具不可用/);
  269 |       const catalog = await page.evaluate(() => window.evowork.getCatalog());
  270 |       const connector = catalog.connectors.find((x) => x.id === item.id);
  271 |       await save(info, 'connector-status', connector);
```