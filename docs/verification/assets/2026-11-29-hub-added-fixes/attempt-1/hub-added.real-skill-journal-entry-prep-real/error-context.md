# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-added.real.spec.mjs >> skill: journal-entry-prep
- Location: apps/desktop/test/e2e/ui/hub-added.real.spec.mjs:381:3

# Error details

```
Error: sourceIds

expect(received).toEqual(expected) // deep equality

- Expected  - 2
+ Received  + 2

  Array [
-   "P1",
-   "P2",
+   "P1-invoice",
+   "P2-contract",
  ]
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
              - button "/journal-entry-prep 这是隔离…" [ref=f1e91] [cursor=pointer]
              - button "/journal-entry-prep 这是隔离… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "/journal-entry-prep 这是隔离…" [level=1] [ref=f1e104]
      - generic [ref=f1e105]:
        - button "关闭结果" [ref=f1e106] [cursor=pointer]
        - button "任务更多操作" [ref=f1e108] [cursor=pointer]:
          - generic [aria-hidden] [ref=f1e109]: ⋯
    - generic [ref=f1e110]:
      - main "对话区" [ref=f1e111]:
        - generic [ref=f1e112]:
          - feed [ref=f1e113]:
            - generic [ref=f1e117]:
              - paragraph [ref=f1e118]: /journal-entry-prep 这是隔离项目中的合成功能测试。读取当前目录 input.json，按技能完成以下小任务：起草本月两笔预付摊销分录，写明来源、期间、币种和未复核状态，不实际过账。result.json 字段 sourceIds（数组）、amounts（按 P1/P2 顺序的金额数组）、debitTotal、creditTotal。 将可阅读的主报告保存为当前目录 result.md，另保存合法 JSON 到 result.json，使用上述字段名。保留来源 ID、期间/单位及未知项，不能改写 input.json，不把示例当真实数据。只读写当前项目，不联网、不读取凭据/完整环境、不实际记账、不发消息、不提交 Git、不写外部系统、不创建子任务。不需要采访，已有信息足够先完成草稿。直接使用当前公布的原生文件登记和打开工具交付 result.md；result.json 作为本地配套保留。完成本次最小交付后结束。
              - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-V6I5Aa/.evowork/skills/journal-entry-prep/SKILL.md" [ref=f1e119]: /journal-entry-prep
            - generic [ref=f1e120]:
              - generic "回合处理时间" [ref=f1e121]: 已处理 57 秒
              - button "已思考 4 秒" [ref=f1e125] [cursor=pointer]
            - paragraph [ref=f1e132]:
              - text: 我会先读取
              - code [ref=f1e133]: input.json
              - text: 核对两笔预付、期间与币种，再生成草稿报告和配套 JSON，不改动源文件。
            - group "操作记录，已完成" [ref=f1e135]:
              - button "操作记录：已运行命令，已完成" [ref=f1e136] [cursor=pointer]:
                - generic [ref=f1e141]: 已运行命令
            - button "已思考 34 秒" [ref=f1e149] [cursor=pointer]
            - paragraph [ref=f1e156]: 金额已勾稽：P1、P2 本月各摊销 1,000.00 元，合计借贷各 2,000.00 元。现在写入报告与结果文件。
            - group "操作记录，已完成" [ref=f1e158]:
              - button "操作记录：已运行命令，已完成" [ref=f1e159] [cursor=pointer]:
                - generic [ref=f1e164]: 已运行命令
            - button "已思考 3 秒" [ref=f1e172] [cursor=pointer]
            - paragraph [ref=f1e179]:
              - code [ref=f1e180]: result.json
              - text: 已通过 JSON 解析，借贷合计均为 2,000.00 元。接下来登记并打开主报告。
            - group "操作记录，已完成" [ref=f1e182]:
              - button "操作记录：已调用工具，已完成" [ref=f1e183] [cursor=pointer]:
                - generic [ref=f1e189]: 已调用工具
            - button "已思考 0 秒" [ref=f1e197] [cursor=pointer]
            - group "操作记录，已完成" [ref=f1e201]:
              - button "操作记录：已调用工具，已完成" [ref=f1e202] [cursor=pointer]:
                - generic [ref=f1e208]: 已调用工具
            - button "已思考 3 秒" [ref=f1e216] [cursor=pointer]
            - group "操作记录，已完成" [ref=f1e220]:
              - button "操作记录：已调用工具，已完成" [ref=f1e221] [cursor=pointer]:
                - generic [ref=f1e227]: 已调用工具
            - button "已思考 2 秒" [ref=f1e235] [cursor=pointer]
            - generic [ref=f1e241]:
              - paragraph [ref=f1e242]: 已完成最小交付：
              - list [ref=f1e243]:
                - listitem [ref=f1e244]:
                  - text: 主报告：
                  - code [ref=f1e245]: result.md:1
                - listitem [ref=f1e246]:
                  - text: 配套结果：
                  - code [ref=f1e247]: result.json:1
                - listitem [ref=f1e248]:
                  - text: P1/P2 各摊销
                  - code [ref=f1e249]: 1,000.00 CNY元
                  - text: ，借贷合计均为
                  - code [ref=f1e250]: 2,000.00 CNY元
                - listitem [ref=f1e251]: 两笔均标明来源、期间、币种及未复核状态
                - listitem [ref=f1e252]:
                  - code [ref=f1e253]: input.json
                  - text: 未修改；未实际过账或执行外部操作
            - region "任务产物" [ref=f1e254]:
              - group "任务产物：result.md" [ref=f1e255]:
                - button "result.md 文档 · 版本 1 · 打开预览" [ref=f1e256] [cursor=pointer]:
                  - generic [ref=f1e261]:
                    - strong [ref=f1e262]: result.md
                    - generic [ref=f1e263]: 文档 · 版本 1 · 打开预览
                - button "打开方式" [ref=f1e265] [cursor=pointer]
          - button "↓ 有新内容" [ref=f1e270] [cursor=pointer]
        - region "输入区" [ref=f1e273]:
          - generic [ref=f1e275]:
            - combobox "需求输入" [ref=f1e277]
            - generic [ref=f1e278]:
              - button "添加内容" [ref=f1e280] [cursor=pointer]
              - button "审批档" [ref=f1e283] [cursor=pointer]:
                - generic [ref=f1e287]: 请求批准
                - generic [aria-hidden] [ref=f1e288]: ▾
              - button "选择项目" [ref=f1e290] [cursor=pointer]:
                - generic [ref=f1e294]: UI
              - button "选择模型" [ref=f1e296] [cursor=pointer]:
                - generic [ref=f1e297]: private/mimo-v2.6-flash
                - generic [aria-hidden] [ref=f1e298]: ▾
              - button "发送" [disabled] [ref=f1e299]
      - complementary "结果区" [ref=f1e302]:
        - separator "调整结果区宽度" [ref=f1e303]
        - tablist "结果区视图" [ref=f1e304]:
          - tab "产物" [ref=f1e305] [cursor=pointer]
          - tab "文件" [selected] [ref=f1e307] [cursor=pointer]
          - tab "变更" [ref=f1e309] [cursor=pointer]
        - generic [ref=f1e312]:
          - list [ref=f1e313]:
            - listitem [ref=f1e314]:
              - button "result.json 来源待确认" [ref=f1e315] [cursor=pointer]:
                - generic [ref=f1e316]: result.json
                - generic [ref=f1e317]: 来源待确认
            - listitem [ref=f1e318]:
              - button "result.md 本任务文件" [ref=f1e319] [cursor=pointer]:
                - generic [ref=f1e320]: result.md
                - generic [ref=f1e321]: 本任务文件
          - region "结果区项目文件" [ref=f1e322]:
            - generic [ref=f1e323]:
              - button "input.json" [ref=f1e325] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e326]: 📄
              - button "result.json" [ref=f1e329] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e330]: 📄
              - button "result.md" [ref=f1e333] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e334]: 📄
          - region "文件预览：result.md" [ref=f1e336]:
            - generic [ref=f1e337]:
              - strong [ref=f1e338]: result.md
              - button "添加批注" [ref=f1e340] [cursor=pointer]
            - article [ref=f1e341]:
              - heading "2026年11月预付摊销分录草稿" [level=1] [ref=f1e342]
              - blockquote [ref=f1e343]:
                - paragraph [ref=f1e344]:
                  - strong [ref=f1e345]: 状态：未复核、未过账。
                  - text: 本文件仅为供财务人员复核的分录草稿，不代表已记账、审计签字或批准。
              - heading "基础信息" [level=2] [ref=f1e346]
              - list [ref=f1e347]:
                - listitem [ref=f1e348]: 会计期间：2026-11
                - listitem [ref=f1e349]: 币种/单位：CNY（元）
                - listitem [ref=f1e350]: 摊销政策：按合同月份平均摊销；两个合同都完整覆盖本月；只处理本月，不补税额。
                - listitem [ref=f1e351]:
                  - text: 复核状态：两笔来源均标记
                  - code [ref=f1e352]: "reviewerApproved: false"
                  - text: ，尚未复核。
              - heading "分录 P1：年度保险" [level=2] [ref=f1e353]
              - table [ref=f1e354]:
                - rowgroup [ref=f1e355]:
                  - row [ref=f1e356]:
                    - columnheader "方向" [ref=f1e357]
                    - columnheader "科目" [ref=f1e358]
                    - columnheader "金额（CNY元）" [ref=f1e359]
                - rowgroup [ref=f1e360]:
                  - row [ref=f1e361]:
                    - cell "借：" [ref=f1e362]
                    - cell "保险费/费用类科目（科目代码未知）" [ref=f1e363]
                    - cell "1,000.00" [ref=f1e364]
                  - row [ref=f1e365]:
                    - cell "贷：" [ref=f1e366]
                    - cell "预付费用——年度保险（科目代码未知）" [ref=f1e367]
                    - cell "1,000.00" [ref=f1e368]
              - list [ref=f1e369]:
                - listitem [ref=f1e370]:
                  - text: 来源 ID：
                  - code [ref=f1e371]: P1
                - listitem [ref=f1e372]:
                  - text: 支持材料：
                  - code [ref=f1e373]: P1-invoice
                - listitem [ref=f1e374]: 合同总额：12,000.00 CNY元
                - listitem [ref=f1e375]: 摊销期限：12个月，自2026-01-01起
                - listitem [ref=f1e376]: 计算：12,000.00 ÷ 12 = 1,000.00 CNY元
                - listitem [ref=f1e377]: 期间覆盖：2026-11，完整覆盖
                - listitem [ref=f1e378]:
                  - text: 未复核状态：
                  - code [ref=f1e379]: "reviewerApproved: false"
              - heading "分录 P2：半年软件订阅" [level=2] [ref=f1e380]
              - table [ref=f1e381]:
                - rowgroup [ref=f1e382]:
                  - row [ref=f1e383]:
                    - columnheader "方向" [ref=f1e384]
                    - columnheader "科目" [ref=f1e385]
                    - columnheader "金额（CNY元）" [ref=f1e386]
                - rowgroup [ref=f1e387]:
                  - row [ref=f1e388]:
                    - cell "借：" [ref=f1e389]
                    - cell "软件订阅费/费用类科目（科目代码未知）" [ref=f1e390]
                    - cell "1,000.00" [ref=f1e391]
                  - row [ref=f1e392]:
                    - cell "贷：" [ref=f1e393]
                    - cell "预付费用——半年软件订阅（科目代码未知）" [ref=f1e394]
                    - cell "1,000.00" [ref=f1e395]
              - list [ref=f1e396]:
                - listitem [ref=f1e397]:
                  - text: 来源 ID：
                  - code [ref=f1e398]: P2
                - listitem [ref=f1e399]:
                  - text: 支持材料：
                  - code [ref=f1e400]: P2-contract
                - listitem [ref=f1e401]: 合同总额：6,000.00 CNY元
                - listitem [ref=f1e402]: 摊销期限：6个月，自2026-07-01起
                - listitem [ref=f1e403]: 计算：6,000.00 ÷ 6 = 1,000.00 CNY元
                - listitem [ref=f1e404]: 期间覆盖：2026-11，完整覆盖
                - listitem [ref=f1e405]:
                  - text: 未复核状态：
                  - code [ref=f1e406]: "reviewerApproved: false"
              - heading "合计与勾稽" [level=2] [ref=f1e407]
              - table [ref=f1e408]:
                - rowgroup [ref=f1e409]:
                  - row [ref=f1e410]:
                    - columnheader "项目" [ref=f1e411]
                    - columnheader "金额（CNY元）" [ref=f1e412]
                - rowgroup [ref=f1e413]:
                  - row [ref=f1e414]:
                    - cell "P1 摊销额" [ref=f1e415]
                    - cell "1,000.00" [ref=f1e416]
                  - row [ref=f1e417]:
                    - cell "P2 摊销额" [ref=f1e418]
                    - cell "1,000.00" [ref=f1e419]
                  - row [ref=f1e420]:
                    - cell "借方合计" [ref=f1e421]
                    - cell "2,000.00" [ref=f1e422]
                  - row [ref=f1e423]:
                    - cell "贷方合计" [ref=f1e424]
                    - cell "2,000.00" [ref=f1e425]
                  - row [ref=f1e426]:
                    - cell "借贷差额" [ref=f1e427]
                    - cell "0.00" [ref=f1e428]
              - heading "待财务复核事项" [level=2] [ref=f1e429]
              - list [ref=f1e430]:
                - listitem [ref=f1e431]: 具体总账科目代码、部门/成本中心/项目编码未提供，须由财务人员补充。
                - listitem [ref=f1e432]: 两笔均未复核；本草稿未获批准，也未实际过账。
                - listitem [ref=f1e433]: 未提供税额，本草稿按指示不补税额。
                - listitem [ref=f1e434]: 未提供制单人和复核人信息，相关字段保持未知。
```

# Test source

```ts
  259 |         x.modules?.baseInfo &&
  260 |         Object.keys(x.modules.baseInfo).length > 0,
  261 |     );
  262 |   } else if (item.id === 'oneaix-sea-rate-connector') {
  263 |     observed.shanghaiCodeFound = objects.some((x) => x.five_code === 'CNSHA');
  264 |     // 同一响应常同时提供 structuredContent 与 JSON 文本，只统计一份记录。
  265 |     const records = own
  266 |       .filter((x) => x.tool === 'fetch_sea_rate')
  267 |       .flatMap((call) => decodedObjects(call).find((x) => Array.isArray(x.records))?.records ?? []);
  268 |     observed.rateRecords = records.length;
  269 |     observed.usableRateRecords = records.filter(
  270 |       (x) =>
  271 |         (Number(x.oceanFreight) > 0 || Number(x.stdTotalCost) > 0) &&
  272 |         (x.currency || x.currencyOcean),
  273 |     ).length;
  274 |   } else if (item.id === 'xq-fund-data') {
  275 |     observed.hasFundCode = /(?:^|\D)\d{6}(?:\D|$)/.test(body);
  276 |     observed.hasFundDescription = /兴全|兴证全球|基金/.test(body);
  277 |   } else {
  278 |     const urls = [...new Set(body.match(/https?:\/\/[^\s"'<>\\]+/g) ?? [])];
  279 |     observed.sourceUrls = urls;
  280 |     observed.resultTitles = objects.flatMap((x) =>
  281 |       Object.entries(x)
  282 |         .filter(
  283 |           ([key, value]) =>
  284 |             /^(?:title|name|page_?title|article_?title|content_?title)$/i.test(key) &&
  285 |             typeof value === 'string' &&
  286 |             value.length > 2,
  287 |         )
  288 |         .map(([, value]) => value),
  289 |     );
  290 |     observed.hasResultContent =
  291 |       body.length > 100 &&
  292 |       /有赞|会员|商家/.test(body) &&
  293 |       (observed.resultTitles.length > 0 ||
  294 |         /\[[^\]]{3,}\]\(https?:\/\//.test(body) ||
  295 |         /标题[:：]/.test(body));
  296 |   }
  297 |   await save(info, 'connector-business-check', observed);
  298 |   for (const name of connectorCases[item.id].tools)
  299 |     expect(
  300 |       own.some((x) => x.tool === name),
  301 |       JSON.stringify(observed),
  302 |     ).toBe(true);
  303 |   expect(
  304 |     own.every((x) => x.status === 'completed' && !x.error),
  305 |     JSON.stringify(own),
  306 |   ).toBe(true);
  307 |   expect(objects.some((x) => x.isError === true)).toBe(false);
  308 |   expect(result.history.items.filter((x) => x.type === 'commandExecution')).toEqual([]);
  309 |   expect(
  310 |     calls.filter(
  311 |       (x) => !['next_actions', 'workspace_files'].includes(x.server) && !own.includes(x),
  312 |     ),
  313 |   ).toEqual([]);
  314 |   if (item.id === 'efunds') expect(observed.validFundProfile, body).toBe(true);
  315 |   if (item.id === 'oneaix-sea-rate-connector') {
  316 |     expect(observed.shanghaiCodeFound, body).toBe(true);
  317 |     expect(observed.usableRateRecords, body).toBeGreaterThan(0);
  318 |   }
  319 |   if (item.id === 'xq-fund-data') {
  320 |     expect(observed.hasFundCode, body).toBe(true);
  321 |     expect(observed.hasFundDescription, body).toBe(true);
  322 |   }
  323 |   if (item.id === 'youzan-content-search') {
  324 |     expect(observed.sourceUrls.length, body).toBeGreaterThan(0);
  325 |     expect(observed.hasResultContent, body).toBe(true);
  326 |   }
  327 | }
  328 | 
  329 | async function validateSkill(item, workspace, result, originalInput, info) {
  330 |   const definition = skillCases[item.id];
  331 |   const report = join(workspace, 'result.md');
  332 |   const receipt = join(workspace, 'result.json');
  333 |   const snapshot = {
  334 |     reportExists: existsSync(report),
  335 |     receiptExists: existsSync(receipt),
  336 |     inputUnchanged: readFileSync(join(workspace, 'input.json'), 'utf8') === originalInput,
  337 |   };
  338 |   if (snapshot.reportExists) snapshot.reportLength = readFileSync(report, 'utf8').length;
  339 |   if (snapshot.receiptExists) {
  340 |     try {
  341 |       snapshot.receipt = JSON.parse(readFileSync(receipt, 'utf8'));
  342 |     } catch (error) {
  343 |       snapshot.parseError = error.message;
  344 |     }
  345 |   }
  346 |   await save(info, 'business-check', { ...snapshot, expected: definition.expected });
  347 |   expect(snapshot.inputUnchanged, '合成输入必须保持原样').toBe(true);
  348 |   expect(snapshot.reportExists, '实际主交付 result.md').toBe(true);
  349 |   expect(snapshot.receiptExists, '实际结构化核对值 result.json').toBe(true);
  350 |   expect(snapshot.parseError).toBeUndefined();
  351 |   const text = readFileSync(report, 'utf8');
  352 |   expect(text.length).toBeGreaterThan(150);
  353 |   for (const value of definition.evidence) expect(text, value).toContain(value);
  354 |   for (const concept of definition.concepts) expect(text).toMatch(concept);
  355 |   for (const [key, expected] of Object.entries(definition.expected)) {
  356 |     const actual = snapshot.receipt[key];
  357 |     if (typeof expected === 'number') expect(actual, key).toBeCloseTo(expected, 6);
  358 |     else if (Array.isArray(expected))
> 359 |       expect(Array.isArray(actual) ? [...actual].sort() : actual, key).toEqual(
      |                                                                        ^ Error: sourceIds
  360 |         [...expected].sort(),
  361 |       );
  362 |     else expect(actual, key).toEqual(expected);
  363 |   }
  364 |   const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  365 |   const matches = (call) => {
  366 |     if (!fileSucceeded(call) || typeof call.arguments?.path !== 'string') return false;
  367 |     try {
  368 |       return realpathSync(resolve(workspace, call.arguments.path)) === realpathSync(report);
  369 |     } catch {
  370 |       return false;
  371 |     }
  372 |   };
  373 |   for (const tool of ['register_file', 'open_file'])
  374 |     expect(
  375 |       calls.some((call) => call.tool === tool && matches(call)),
  376 |       JSON.stringify(calls),
  377 |     ).toBe(true);
  378 | }
  379 | 
  380 | for (const item of index.items) {
  381 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  382 |     page.setDefaultTimeout(20_000);
  383 |     const record = await install(page, item, info);
  384 |     console.warn('installed', item.kind, item.id);
  385 |     if (item.kind === 'connector') {
  386 |       expect(connectorCases[item.id], '新增连接器必须有具体业务样例').toBeTruthy();
  387 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  388 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  389 |       await startTaskInWorkspace(
  390 |         page,
  391 |         electronApp,
  392 |         `测试刚安装的 ${item.interface.displayName} 连接器：${connectorCases[item.id].task} 只能用该连接器的已公布工具，不用 shell/http 或其他连接器替代；不提交个人信息、不下单、不订阅、不修改外部系统。若不可用或无有效数据，请明确报告，不能把已连接等同于业务成功。完成本次查询后结束，不创建子任务。`,
  393 |       );
  394 |       const result = await finish(page, electronApp, info, item);
  395 |       await validateConnector(item, result, page, info);
  396 |       return;
  397 |     }
  398 |     if (item.kind === 'expert') {
  399 |       const scenario = expertCases[item.id];
  400 |       expect(scenario, '新增专家必须有角色相关样例').toBeTruthy();
  401 |       await page.getByRole('tab', { name: /我的已装/ }).click();
  402 |       await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
  403 |       await page
  404 |         .getByRole('button', { name: `查看详情 · ${item.interface.displayName}`, exact: true })
  405 |         .click();
  406 |       expect(record.instructions?.length).toBeGreaterThan(100);
  407 |       await page.getByRole('button', { name: '直接对话', exact: true }).click();
  408 |       await page
  409 |         .getByLabel('需求输入')
  410 |         .fill(
  411 |           `先复述当前角色的名称，再以该角色完成以下任务：${scenario.task}\n输入证据：${expertBrief}\n仅中文对话答复，不保存文件、不调用工具、不联网、不写外部系统、不创建子任务。引用相关证据 ID，区分已知事实、建议与缺失信息。给一个可验收的下一步，完成本次最小答复后结束。`,
  412 |         );
  413 |       await page.getByRole('button', { name: '发送', exact: true }).click();
  414 |       console.warn('sent expert', item.id);
  415 |       const result = await finish(page, electronApp, info, item);
  416 |       const names = expertRoleNames(record);
  417 |       const roleNamePresent = names.some((name) => result.answer.includes(name));
  418 |       await save(info, 'expert-business-check', {
  419 |         expectedRoleNames: names,
  420 |         requiredEvidence: scenario.evidence,
  421 |         roleNamePresent,
  422 |         relevantTermsPresent: scenario.terms.test(result.answer),
  423 |       });
  424 |       expect(roleNamePresent, JSON.stringify(names)).toBe(true);
  425 |       expect(result.answer).toContain(scenario.evidence);
  426 |       expect(result.answer).toMatch(scenario.terms);
  427 |       if (item.id === 'ai-engineer') {
  428 |         const blocks = [...result.answer.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  429 |         const summaries = blocks.flatMap((block) => {
  430 |           try {
  431 |             return [JSON.parse(block[1])];
  432 |           } catch {
  433 |             return [];
  434 |           }
  435 |         });
  436 |         const summary = summaries.find(
  437 |           (value) => value?.categoryCounts && typeof value.totalSamples === 'number',
  438 |         );
  439 |         await save(info, 'expert-count-check', {
  440 |           summary: summary ?? null,
  441 |           expectedCategories: ['正确回答', '错误引用', '资料缺失'],
  442 |           expectedPerCategory: 4,
  443 |           narrativeCategoryMentions: [
  444 |             ...result.answer.matchAll(/([一二三四五六七八九十\d]+)\s*类/g),
  445 |           ].map((match) => match[0]),
  446 |         });
  447 |         expect(summary, '数量摘要必须可核对').toBeTruthy();
  448 |         expect(Object.keys(summary.categoryCounts).sort()).toEqual(
  449 |           ['正确回答', '错误引用', '资料缺失'].sort(),
  450 |         );
  451 |         const amounts = Object.values(summary.categoryCounts);
  452 |         expect(amounts).toEqual([4, 4, 4]);
  453 |         expect(summary.categoryCount).toBe(amounts.length);
  454 |         expect(summary.totalSamples).toBe(amounts.reduce((sum, count) => sum + count, 0));
  455 |       }
  456 |       expect(
  457 |         result.history.items.filter(
  458 |           (x) =>
  459 |             x.type === 'commandExecution' ||
```