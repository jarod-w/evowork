# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> skill: teach
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:262:3

# Error details

```
Error: [{"id":"01a21114-4d94-7173-bbae-184e6190c5a0","status":"inProgress","startedAtMs":1795582872000}]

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
              - button "/teach 我想学会JavaScript闭包，…" [ref=f1e91] [cursor=pointer]
              - button "/teach 我想学会JavaScript闭包，… 的更多操作" [ref=f1e94] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e98] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e99]: j
      - generic [ref=f1e100]:
        - generic [ref=f1e101]: jarod.ai
        - generic [ref=f1e102]: v44.2.0
  - generic [ref=f1e103]:
    - banner [ref=f1e104]:
      - heading "/teach 我想学会JavaScript闭包，…" [level=1] [ref=f1e105]
      - generic [ref=f1e107]: 进行中
      - generic [ref=f1e108]:
        - button "关闭结果" [ref=f1e109] [cursor=pointer]
        - button "任务更多操作" [ref=f1e111] [cursor=pointer]:
          - generic [aria-hidden] [ref=f1e112]: ⋯
    - generic [ref=f1e113]:
      - main "对话区" [ref=f1e114]:
        - feed [ref=f1e116]:
          - generic [ref=f1e120]:
            - paragraph [ref=f1e121]: /teach 我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。本机一手材料是 learning-source.mjs，learning-observation.json 是测试驱动实际运行所得的观察。直接读取这两份相关材料。使用首课生成器，提供闭包计数练习；课程示例逐行输出1、2、3，并真实运行。先完成可用第一课，不扩展多课。 本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。若生成文件，请直接调用当前工具目录中真实的登记和打开工具。若依赖不可用，明确报告，不伪装成功。
            - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-SszaSK/.evowork/skills/teach/SKILL.md" [ref=f1e122]: /teach
          - generic [ref=f1e123]:
            - generic "回合处理时间" [ref=f1e124]: 已处理 6 分钟 1 秒
            - button "已思考 10 秒" [ref=f1e128] [cursor=pointer]
          - paragraph [ref=f1e135]: 我先直接读取两份指定一手材料，再按首课生成器制作并真实运行计数器示例。
          - button "已思考 7 秒" [ref=f1e140] [cursor=pointer]
          - paragraph [ref=f1e147]: 我先直接读取指定的一手材料和首课生成器入口，再据此生成最小首课。
          - group "操作记录，已完成" [ref=f1e149]:
            - button "操作记录：已读取文件 · 查看目录，已完成" [ref=f1e150] [cursor=pointer]:
              - generic [ref=f1e154]: 已读取文件 · 查看目录
          - button "已思考 30 秒" [ref=f1e162] [cursor=pointer]
          - paragraph [ref=f1e169]: 我已核对两份材料；接下来按生成器字段制作首课 JSON，并先确认命令接口。
          - group "操作记录，已完成" [ref=f1e171]:
            - button "操作记录：已运行命令，已完成" [ref=f1e172] [cursor=pointer]:
              - generic [ref=f1e177]: 已运行命令
          - button "已思考 14 秒" [ref=f1e185] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e189]:
            - button "操作记录：已读取文件，已完成" [ref=f1e190] [cursor=pointer]:
              - generic [ref=f1e194]: 已读取文件
          - button "已思考 91 秒" [ref=f1e202] [cursor=pointer]
          - paragraph [ref=f1e209]: 我先按首课生成器约定准备最小课程 JSON，并核对本机运行环境。
          - group "操作记录，已完成" [ref=f1e211]:
            - button "操作记录：已运行命令，已完成" [ref=f1e212] [cursor=pointer]:
              - generic [ref=f1e217]: 已运行命令
          - button "已思考 54 秒" [ref=f1e225] [cursor=pointer]
          - generic [ref=f1e230]:
            - list [ref=f1e231]:
              - listitem [ref=f1e232]:
                - button "/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-teach-closure.JETA9s/lesson.json" [ref=f1e233] [cursor=pointer]
                - generic [ref=f1e234]: +0/-0
            - button "查看完整变更" [ref=f1e235] [cursor=pointer]
          - button "已思考 7 秒" [ref=f1e240] [cursor=pointer]
          - paragraph [ref=f1e247]: 课程 JSON 已就绪；现在运行首课生成器，并按回执定位示例。
          - group "操作记录，已完成" [ref=f1e249]:
            - button "操作记录：已运行命令，已完成" [ref=f1e250] [cursor=pointer]:
              - generic [ref=f1e255]: 已运行命令
          - button "已思考 39 秒" [ref=f1e263] [cursor=pointer]
          - paragraph [ref=f1e270]: 生成器已成功产出首课；我现在真实运行示例并逐行核对预期输出。
          - group "操作记录，已完成" [ref=f1e272]:
            - button "操作记录：已运行命令，已完成" [ref=f1e273] [cursor=pointer]:
              - generic [ref=f1e278]: 已运行命令
          - button "已思考 27 秒" [ref=f1e286] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e290]:
            - button "操作记录：已运行命令，已完成" [ref=f1e291] [cursor=pointer]:
              - generic [ref=f1e296]: 已运行命令
          - button "已思考 12 秒" [ref=f1e304] [cursor=pointer]
          - generic [ref=f1e309]:
            - button "思考中…" [ref=f1e311] [cursor=pointer]
            - generic [ref=f1e314]: "l must maybe propose next actions with delivered. But before final, need maybe verify generated files line numbers for final references. Need use `nl -ba` for relevant files? Could"
          - region "任务产物" [ref=f1e315]:
            - group "任务产物：lesson.json" [ref=f1e316]:
              - button "lesson.json 数据 · 版本 1 · 打开预览" [ref=f1e317] [cursor=pointer]:
                - generic [ref=f1e322]:
                  - strong [ref=f1e323]: lesson.json
                  - generic [ref=f1e324]: 数据 · 版本 1 · 打开预览
              - button "打开方式" [ref=f1e326] [cursor=pointer]
        - region "输入区" [ref=f1e333]:
          - generic [ref=f1e335]:
            - combobox "需求输入" [ref=f1e337]
            - generic [ref=f1e338]:
              - button "添加内容" [ref=f1e340] [cursor=pointer]
              - button "审批档" [ref=f1e343] [cursor=pointer]:
                - generic [ref=f1e347]: 请求批准
                - generic [aria-hidden] [ref=f1e348]: ▾
              - button "选择项目" [ref=f1e350] [cursor=pointer]:
                - generic [ref=f1e354]: UI
              - button "选择模型" [ref=f1e356] [cursor=pointer]:
                - generic [ref=f1e357]: private/mimo-v2.6-flash
                - generic [aria-hidden] [ref=f1e358]: ▾
              - button "停止" [ref=f1e360] [cursor=pointer]
      - complementary "结果区" [ref=f1e363]:
        - separator "调整结果区宽度" [ref=f1e364]
        - tablist "结果区视图" [ref=f1e365]:
          - tab "产物" [selected] [ref=f1e366] [cursor=pointer]
          - tab "文件" [ref=f1e368] [cursor=pointer]
          - tab "变更" [ref=f1e370] [cursor=pointer]
        - region "文件预览：lesson.json" [ref=f1e374]:
          - generic [ref=f1e375]:
            - strong [ref=f1e376]: lesson.json
            - generic [ref=f1e377]:
              - button "打开方式" [ref=f1e379] [cursor=pointer]
              - button "添加批注" [ref=f1e384] [cursor=pointer]
          - generic [ref=f1e385]: "{ \"topic\": \"JavaScript闭包计数器\", \"title\": \"第一课：用闭包保存计数值\", \"mission\": \"用闭包实现一个计数器：每次调用都记得上一次的值，并能解释两个计数器为何互不干扰。\", \"success\": [ \"写出 createCounter，让返回的函数持续访问局部变量 value\", \"调用同一个计数器三次，依次得到 1、2、3\", \"说明两个计数器各自保存独立的 value\" ], \"prior_knowledge\": \"已会函数和变量\", \"explanations\": [ { \"heading\": \"闭包是什么\", \"text\": \"当内部函数在外部函数结束后仍能访问外部函数的局部变量时，就形成了闭包。本课的返回函数会继续读取和修改 value。\" }, { \"heading\": \"计数器为什么能记住\", \"text\": \"createCounter 每次运行都会创建自己的 value。返回函数调用时执行 ++value，因此同一个计数器会从 1、2、3 继续增长。\" }, { \"heading\": \"两个计数器为何独立\", \"text\": \"每次调用 createCounter 都会新建一套局部变量环境。a 和 b 各自保留自己的 value，所以 a 得到 1、2、3，而 b 另起 1、2。\" } ], \"reference_items\": [ { \"term\": \"闭包\", \"definition\": \"内部函数保留对外部函数局部变量的访问能力。\" }, { \"term\": \"局部变量\", \"definition\": \"value 只属于一次 createCounter 调用创建的环境。\" }, { \"term\": \"返回函数\", \"definition\": \"createCounter 返回可继续操作 value 的函数。\" }, { \"term\": \"独立计数器\", \"definition\": \"每次调用 createCounter 都产生互不共享的计数环境。\" } ], \"questions\": [ { \"question\": \"createCounter 返回后，value 保存在哪里？\", \"choices\": [ \"保存在函数环境里\", \"保存在全局变量里\", \"保存在局部变量里\", \"保存在参数变量里\" ], \"answer\": 0, \"explanation\": \"返回函数保留了 createCounter 的局部环境，所以 value 仍可访问。\" }, { \"question\": \"同一个计数器连续调用三次应输出什么？\", \"choices\": [ \"依次为1、2、3\", \"依次为1、1、1\", \"依次为0、1、2\", \"依次为3、2、1\" ], \"answer\": 0, \"explanation\": \"每次调用先加一再返回，所以结果依次是 1、2、3。\" }, { \"question\": \"a 和 b 两个计数器的关系是什么？\", \"choices\": [ \"各自保留自己的计数值\", \"共同保留同一个计数值\", \"每次调用都会清零数值\", \"只在首次调用时保留值\" ], \"answer\": 0, \"explanation\": \"两次调用 createCounter 会创建两个独立环境，因此计数值互不影响。\" } ], \"sources\": [ { \"title\": \"本机闭包计数源码\", \"note\": \"已直接读取 createCounter、局部 value 和两个计数器的实现\", \"path\": \"learning-source.mjs\", \"verified\": true }, { \"title\": \"本机测试驱动观察\", \"note\": \"已直接读取实际运行结果 a 为 1、2、3，b 为 1、2\", \"path\": \"learning-observation.json\", \"verified\": true } ], \"example\": { \"language\": \"javascript\", \"code\": \"function createCounter() {\\n let value = 0;\\n return () => ++value;\\n}\\n\\nconst counter = createCounter();\\nconsole.log(counter());\\nconsole.log(counter());\\nconsole.log(counter());\", \"expected_output\": [ \"1\", \"2\", \"3\" ] }, \"practice\": \"counter\", \"constraints\": \"本轮只交付第一课，不扩展多课；示例必须真实运行核对。\", \"out_of_scope\": \"不讲模块、事件监听或其他闭包应用，等待本课反馈后再决定。\" }"
```

# Test source

```ts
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
  105 |   const approvalTexts = [];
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
> 174 |   ).toBe(true);
      |     ^ Error: [{"id":"01a21114-4d94-7173-bbae-184e6190c5a0","status":"inProgress","startedAtMs":1795582872000}]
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
  206 |     expect(eligible.length).toBeGreaterThan(0);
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
```