# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> connector: kuka-mcp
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
        - paragraph [ref=f1e117]: 测试刚安装的 库卡产品咨询 连接器。请只使用这个连接器的一个只读查询工具，使用 ask_kuka_krl 解释 KRL 的 PTP 和 LIN 区别，只解释语法，不执行动作。不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。
        - generic [ref=f1e118]:
          - generic "回合处理时间" [ref=f1e119]: 已处理 48 秒
          - button "已思考 5 秒" [ref=f1e123] [cursor=pointer]
        - paragraph [ref=f1e130]:
          - text: 我将只调用
          - code [ref=f1e131]: ask_kuka_krl
          - text: ，仅查询 PTP 与 LIN 的语法区别，不执行其他操作。
        - group "操作记录，已完成" [ref=f1e133]:
          - button "操作记录：已调用工具，已完成" [ref=f1e134] [cursor=pointer]:
            - generic [ref=f1e140]: 已调用工具
        - button "已思考 26 秒" [ref=f1e148] [cursor=pointer]
        - generic [ref=f1e154]:
          - paragraph [ref=f1e155]:
            - text: 连接器可用，已仅调用一次
            - code [ref=f1e156]: ask_kuka_krl
            - text: 。以下为原样转发的完整回答：
          - paragraph [ref=f1e157]: 好的，小库来为您解析KRL中PTP与LIN指令在语法层面的区别。我们只谈语法结构，不涉及运行效果。
          - heading "1. 基本语法结构" [level=3] [ref=f1e158]
          - paragraph [ref=f1e159]: 两者在KRL中的基本声明格式一致，均遵循“指令名称 + 括号 + 参数”的结构：
          - list [ref=f1e160]:
            - listitem [ref=f1e161]:
              - paragraph [ref=f1e162]:
                - strong [ref=f1e163]: PTP
                - text: （点到点运动）：
              - code [ref=f1e165]: "PTP {目标点} {选项}"
              - paragraph [ref=f1e166]:
                - text: 示例：
                - code [ref=f1e167]: PTP P1
            - listitem [ref=f1e168]:
              - paragraph [ref=f1e169]:
                - strong [ref=f1e170]: LIN
                - text: （线性运动）：
              - code [ref=f1e172]: "LIN {目标点} {选项}"
              - paragraph [ref=f1e173]:
                - text: 示例：
                - code [ref=f1e174]: LIN P1
          - paragraph [ref=f1e175]:
            - strong [ref=f1e176]: 语法层面差异
            - text: ：两者在基础语法上完全对称，均以目标点位姿变量（如
            - code [ref=f1e177]: P1
            - text: ）作为核心参数。区别仅在于指令名称本身，PTP用于关节插补，LIN用于笛卡尔空间线性插补，但语法结构不体现此差异。
          - heading "2. 运动参数/选项写法" [level=3] [ref=f1e178]
          - paragraph [ref=f1e179]:
            - text: 在KRL中，运动选项（如速度、逼近距离等）通过
            - strong [ref=f1e180]: 后缀选项
            - text: 附加在指令末尾，写法规则相同，但
            - strong [ref=f1e181]: 可用的选项类型
            - text: 存在差异。
          - table [ref=f1e182]:
            - rowgroup [ref=f1e183]:
              - row [ref=f1e184]:
                - columnheader "选项类别" [ref=f1e185]
                - columnheader "PTP 语法示例" [ref=f1e186]
                - columnheader "LIN 语法示例" [ref=f1e187]
                - columnheader "语法差异说明" [ref=f1e188]
            - rowgroup [ref=f1e189]:
              - row [ref=f1e190]:
                - cell [ref=f1e191]:
                  - strong [ref=f1e192]: 速度控制
                - cell [ref=f1e193]:
                  - code [ref=f1e194]: PTP P1 C_PTP
                - cell [ref=f1e195]:
                  - code [ref=f1e196]: LIN P1 C_LIN
                - cell [ref=f1e197]:
                  - text: 速度选项名称不同：PTP使用
                  - code [ref=f1e198]: C_PTP
                  - text: （点位速度），LIN使用
                  - code [ref=f1e199]: C_LIN
                  - text: （笛卡尔速度）。
              - row [ref=f1e200]:
                - cell [ref=f1e201]:
                  - strong [ref=f1e202]: 逼近/过渡
                - cell [ref=f1e203]:
                  - code [ref=f1e204]: PTP P1 C_PTP, C_DIS
                - cell [ref=f1e205]:
                  - code [ref=f1e206]: LIN P1 C_LIN, C_DIS
                - cell [ref=f1e207]:
                  - text: 逼近选项
                  - code [ref=f1e208]: C_DIS
                  - text: （距离）通用，但必须与各自速度选项组合使用。
              - row [ref=f1e209]:
                - cell [ref=f1e210]:
                  - strong [ref=f1e211]: 附加运动
                - cell [ref=f1e212]:
                  - code [ref=f1e213]: PTP P1 C_PTP, C_ORI
                - cell [ref=f1e214]:
                  - code [ref=f1e215]: LIN P1 C_LIN, C_ORI
                - cell [ref=f1e216]:
                  - text: 姿态控制选项
                  - code [ref=f1e217]: C_ORI
                  - text: 通用，但需与对应速度选项搭配。
          - paragraph [ref=f1e218]:
            - strong [ref=f1e219]: 语法规则
            - text: ：
          - list [ref=f1e220]:
            - listitem [ref=f1e221]: 选项必须写在目标点之后，用逗号分隔；
            - listitem [ref=f1e222]: 选项顺序固定：先速度选项，再其他选项；
            - listitem [ref=f1e223]: 若省略选项，则使用默认速度与姿态参数。
          - heading "3. 语法层面的核心差异总结" [level=3] [ref=f1e224]
          - table [ref=f1e225]:
            - rowgroup [ref=f1e226]:
              - row [ref=f1e227]:
                - columnheader "对比维度" [ref=f1e228]
                - columnheader "PTP" [ref=f1e229]
                - columnheader "LIN" [ref=f1e230]
                - columnheader "语法差异说明" [ref=f1e231]
            - rowgroup [ref=f1e232]:
              - row [ref=f1e233]:
                - cell [ref=f1e234]:
                  - strong [ref=f1e235]: 指令关键字
                - cell [ref=f1e236]:
                  - code [ref=f1e237]: PTP
                - cell [ref=f1e238]:
                  - code [ref=f1e239]: LIN
                - cell "唯一必须不同的部分。" [ref=f1e240]
              - row [ref=f1e241]:
                - cell [ref=f1e242]:
                  - strong [ref=f1e243]: 速度选项关键字
                - cell [ref=f1e244]:
                  - code [ref=f1e245]: C_PTP
                - cell [ref=f1e246]:
                  - code [ref=f1e247]: C_LIN
                - cell "速度选项名称不同，不可互换。" [ref=f1e248]
              - row [ref=f1e249]:
                - cell [ref=f1e250]:
                  - strong [ref=f1e251]: 目标点类型
                - cell [ref=f1e252]:
                  - text: 均为
                  - code [ref=f1e253]: E6POS
                  - text: 或
                  - code [ref=f1e254]: E6AXIS
                - cell [ref=f1e255]:
                  - text: 均为
                  - code [ref=f1e256]: E6POS
                  - text: 或
                  - code [ref=f1e257]: E6AXIS
                - cell "无语法差异。" [ref=f1e258]
              - row [ref=f1e259]:
                - cell [ref=f1e260]:
                  - strong [ref=f1e261]: 选项组合规则
                - cell [ref=f1e262]:
                  - text: 必须包含
                  - code [ref=f1e263]: C_PTP
                - cell [ref=f1e264]:
                  - text: 必须包含
                  - code [ref=f1e265]: C_LIN
                - cell "若使用选项，则速度选项为必填项。" [ref=f1e266]
              - row [ref=f1e267]:
                - cell [ref=f1e268]:
                  - strong [ref=f1e269]: 默认行为
                - cell "省略选项时使用默认速度" [ref=f1e270]
                - cell "省略选项时使用默认速度" [ref=f1e271]
                - cell "语法上无差异。" [ref=f1e272]
          - heading "4. 关键语法注意事项" [level=3] [ref=f1e273]
          - list [ref=f1e274]:
            - listitem [ref=f1e275]:
              - strong [ref=f1e276]: 选项顺序不可颠倒
              - text: ：例如
              - code [ref=f1e277]: PTP P1 C_DIS, C_PTP
              - text: 是错误语法，必须先写速度选项。
            - listitem [ref=f1e278]:
              - strong [ref=f1e279]: 逗号分隔
              - text: ：目标点与选项之间、选项与选项之间均需使用英文逗号。
            - listitem [ref=f1e280]:
              - strong [ref=f1e281]: 选项名称大小写
              - text: ：KRL区分大小写，
              - code [ref=f1e282]: C_PTP
              - text: 不能写成
              - code [ref=f1e283]: c_ptp
              - text: 。
          - separator [ref=f1e284]
          - paragraph [ref=f1e285]: 以上即为PTP与LIN在KRL语法层面的全部差异，不涉及任何运行效果或路径规划内容。若您需要进一步了解某个选项的具体参数写法，小库可以继续为您解析。
      - region "输入区" [ref=f1e288]:
        - generic [ref=f1e290]:
          - combobox "需求输入" [ref=f1e292]
          - generic [ref=f1e293]:
            - button "添加内容" [ref=f1e295] [cursor=pointer]
            - button "审批档" [ref=f1e298] [cursor=pointer]:
              - generic [ref=f1e302]: 请求批准
              - generic [aria-hidden] [ref=f1e303]: ▾
            - button "选择项目" [ref=f1e305] [cursor=pointer]:
              - generic [ref=f1e309]: UI
            - button "选择模型" [ref=f1e311] [cursor=pointer]:
              - generic [ref=f1e312]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e313]: ▾
            - button "发送" [disabled] [ref=f1e314]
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