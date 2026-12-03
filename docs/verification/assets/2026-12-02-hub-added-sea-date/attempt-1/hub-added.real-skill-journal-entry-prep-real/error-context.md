# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-added.real.spec.mjs >> skill: journal-entry-prep
- Location: apps/desktop/test/e2e/ui/hub-added.real.spec.mjs:432:3

# Error details

```
Error: sourceIds

expect(received).toEqual(expected) // deep equality

- Expected  - 0
+ Received  + 2

  Array [
    "P1",
+   "P1",
+   "P2",
    "P2",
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
              - paragraph [ref=f1e118]: /journal-entry-prep 这是隔离项目中的合成功能测试。读取当前目录 input.json，按技能完成以下小任务：起草本月两笔预付摊销分录，写明来源、期间、币种和未复核状态，不实际过账。result.json 字段 sourceIds（数组，可用输入记录 id 或该记录的 evidence 凭证标识，必须逐条可追溯）、amounts（按 P1/P2 顺序的金额数组）、debitTotal、creditTotal。 将可阅读的主报告保存为当前目录 result.md，另保存合法 JSON 到 result.json，使用上述字段名。保留来源 ID、期间/单位及未知项，不能改写 input.json，不把示例当真实数据。只读写当前项目，不联网、不读取凭据/完整环境、不实际记账、不发消息、不提交 Git、不写外部系统、不创建子任务。不需要采访，已有信息足够先完成草稿。直接使用当前公布的原生文件登记和打开工具交付 result.md；result.json 作为本地配套保留。完成本次最小交付后结束。
              - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-1jzEz6/.evowork/skills/journal-entry-prep/SKILL.md" [ref=f1e119]: /journal-entry-prep
            - generic [ref=f1e120]:
              - generic "回合处理时间" [ref=f1e121]: 已处理 1 分钟 14 秒
              - button "已思考 5 秒" [ref=f1e125] [cursor=pointer]
            - paragraph [ref=f1e132]:
              - text: 我会先读取
              - code [ref=f1e133]: input.json
              - text: 与技能要求，逐条核对来源和金额，再生成两份交付文件。
            - group "操作记录，已完成" [ref=f1e135]:
              - button "操作记录：已运行命令，已完成" [ref=f1e136] [cursor=pointer]:
                - generic [ref=f1e141]: 已运行命令
            - button "已思考 51 秒" [ref=f1e149] [cursor=pointer]
            - paragraph [ref=f1e156]: 已核对：两笔均完整覆盖 2026-11，按合同月份平均摊销，每笔 1,000.00 元。现在写入草稿与结构化结果。
            - group "操作记录，已完成" [ref=f1e158]:
              - button "操作记录：已运行命令，已完成" [ref=f1e159] [cursor=pointer]:
                - generic [ref=f1e164]: 已运行命令
            - button "已思考 3 秒" [ref=f1e172] [cursor=pointer]
            - paragraph [ref=f1e179]:
              - text: 两份文件已生成并校验通过；我再登记并打开主报告
              - button "result.md" [ref=f1e180] [cursor=pointer]
              - text: 。
            - group "操作记录，已完成" [ref=f1e182]:
              - button "操作记录：已调用工具，已完成" [ref=f1e183] [cursor=pointer]:
                - generic [ref=f1e189]: 已调用工具
            - button "已思考 1 秒" [ref=f1e197] [cursor=pointer]
            - group "操作记录，已完成" [ref=f1e201]:
              - button "操作记录：已调用工具，已完成" [ref=f1e202] [cursor=pointer]:
                - generic [ref=f1e208]: 已调用工具
            - button "已思考 2 秒" [ref=f1e216] [cursor=pointer]
            - group "操作记录，已完成" [ref=f1e220]:
              - button "操作记录：已调用工具，已完成" [ref=f1e221] [cursor=pointer]:
                - generic [ref=f1e227]: 已调用工具
            - button "已思考 4 秒" [ref=f1e235] [cursor=pointer]
            - generic [ref=f1e241]:
              - paragraph [ref=f1e242]: 已完成最小交付：
              - list [ref=f1e243]:
                - listitem [ref=f1e244]:
                  - text: 主报告：
                  - code [ref=f1e245]: result.md:1
                  - text: （已登记并打开）
                - listitem [ref=f1e246]:
                  - text: JSON 配套：
                  - code [ref=f1e247]: result.json:1
                - listitem [ref=f1e248]:
                  - text: 两笔摊销金额：P1
                  - code [ref=f1e249]: 1,000.00 CNY
                  - text: 、P2
                  - code [ref=f1e250]: 1,000.00 CNY
                - listitem [ref=f1e251]:
                  - text: 借方合计与贷方合计均为
                  - code [ref=f1e252]: 2,000.00 CNY
                  - text: ，差额为
                  - code [ref=f1e253]: 0.00 CNY
                - listitem [ref=f1e254]:
                  - text: 来源、期间、币种、单位及未复核状态均已保留；未修改
                  - code [ref=f1e255]: input.json
                  - text: ，未实际过账。
            - region "任务产物" [ref=f1e256]:
              - group "任务产物：result.md" [ref=f1e257]:
                - button "result.md 文档 · 版本 1 · 打开预览" [ref=f1e258] [cursor=pointer]:
                  - generic [ref=f1e263]:
                    - strong [ref=f1e264]: result.md
                    - generic [ref=f1e265]: 文档 · 版本 1 · 打开预览
                - button "打开方式" [ref=f1e267] [cursor=pointer]
          - button "↓ 有新内容" [ref=f1e272] [cursor=pointer]
        - region "输入区" [ref=f1e275]:
          - generic [ref=f1e277]:
            - combobox "需求输入" [ref=f1e279]
            - generic [ref=f1e280]:
              - button "添加内容" [ref=f1e282] [cursor=pointer]
              - button "审批档" [ref=f1e285] [cursor=pointer]:
                - generic [ref=f1e289]: 请求批准
                - generic [aria-hidden] [ref=f1e290]: ▾
              - button "选择项目" [ref=f1e292] [cursor=pointer]:
                - generic [ref=f1e296]: UI
              - button "选择模型" [ref=f1e298] [cursor=pointer]:
                - generic [ref=f1e299]: private/mimo-v2.6-flash
                - generic [aria-hidden] [ref=f1e300]: ▾
              - button "发送" [disabled] [ref=f1e301]
      - complementary "结果区" [ref=f1e304]:
        - separator "调整结果区宽度" [ref=f1e305]
        - tablist "结果区视图" [ref=f1e306]:
          - tab "产物" [ref=f1e307] [cursor=pointer]
          - tab "文件" [selected] [ref=f1e309] [cursor=pointer]
          - tab "变更" [ref=f1e311] [cursor=pointer]
        - generic [ref=f1e314]:
          - list [ref=f1e315]:
            - listitem [ref=f1e316]:
              - button "result.json 来源待确认" [ref=f1e317] [cursor=pointer]:
                - generic [ref=f1e318]: result.json
                - generic [ref=f1e319]: 来源待确认
            - listitem [ref=f1e320]:
              - button "result.md 本任务文件" [ref=f1e321] [cursor=pointer]:
                - generic [ref=f1e322]: result.md
                - generic [ref=f1e323]: 本任务文件
          - region "结果区项目文件" [ref=f1e324]:
            - generic [ref=f1e325]:
              - button "input.json" [ref=f1e327] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e328]: 📄
              - button "result.json" [ref=f1e331] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e332]: 📄
              - button "result.md" [ref=f1e335] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e336]: 📄
          - region "文件预览：result.md" [ref=f1e338]:
            - generic [ref=f1e339]:
              - strong [ref=f1e340]: result.md
              - button "添加批注" [ref=f1e342] [cursor=pointer]
            - article [ref=f1e343]:
              - heading "2026年11月预付摊销分录草稿" [level=1] [ref=f1e344]
              - blockquote [ref=f1e345]:
                - paragraph [ref=f1e346]:
                  - text: 状态：
                  - strong [ref=f1e347]: 未复核、未过账
                  - text: 。本文件仅供财务人员复核，不代表已审批、已记账或已审计签字。
              - heading "基本口径" [level=2] [ref=f1e348]
              - list [ref=f1e349]:
                - listitem [ref=f1e350]: 会计期间：2026-11
                - listitem [ref=f1e351]: 币种/单位：CNY（人民币）/元
                - listitem [ref=f1e352]: 摊销政策：按合同月份平均摊销；两个合同均完整覆盖本月；仅处理本月，不补税额
                - listitem [ref=f1e353]: 金额口径：人民币元，保留两位小数
              - heading "分录草稿" [level=2] [ref=f1e354]
              - heading "P1：年度保险" [level=3] [ref=f1e355]
              - list [ref=f1e356]:
                - listitem [ref=f1e357]:
                  - text: 来源记录：
                  - code [ref=f1e358]: P1
                - listitem [ref=f1e359]:
                  - text: 来源凭证：
                  - code [ref=f1e360]: P1-invoice
                - listitem [ref=f1e361]: 合同/摊销信息：总额12,000.00元 ÷ 12个月 = 1,000.00元/月；2026-01-01起，完整覆盖2026-11
                - listitem [ref=f1e362]: 借方：保险费用（具体科目代码/成本中心未知） 1,000.00 CNY
                - listitem [ref=f1e363]: 贷方：预付保险（具体科目代码未知） 1,000.00 CNY
                - listitem [ref=f1e364]:
                  - text: 复核状态：未复核（
                  - code [ref=f1e365]: "reviewerApproved: false"
                  - text: ）
                - listitem [ref=f1e366]: 摊销方向：减少预付保险，确认本月保险费用
              - heading "P2：半年软件订阅" [level=3] [ref=f1e367]
              - list [ref=f1e368]:
                - listitem [ref=f1e369]:
                  - text: 来源记录：
                  - code [ref=f1e370]: P2
                - listitem [ref=f1e371]:
                  - text: 来源凭证：
                  - code [ref=f1e372]: P2-contract
                - listitem [ref=f1e373]: 合同/摊销信息：总额6,000.00元 ÷ 6个月 = 1,000.00元/月；2026-07-01起，完整覆盖2026-11
                - listitem [ref=f1e374]: 借方：软件订阅费用（具体科目代码/成本中心未知） 1,000.00 CNY
                - listitem [ref=f1e375]: 贷方：预付软件订阅（具体科目代码未知） 1,000.00 CNY
                - listitem [ref=f1e376]:
                  - text: 复核状态：未复核（
                  - code [ref=f1e377]: "reviewerApproved: false"
                  - text: ）
                - listitem [ref=f1e378]: 摊销方向：减少预付软件订阅，确认本月软件订阅费用
              - heading "借贷汇总" [level=2] [ref=f1e379]
              - table [ref=f1e380]:
                - rowgroup [ref=f1e381]:
                  - row [ref=f1e382]:
                    - columnheader "项目" [ref=f1e383]
                    - columnheader "P1" [ref=f1e384]
                    - columnheader "P2" [ref=f1e385]
                    - columnheader "合计" [ref=f1e386]
                - rowgroup [ref=f1e387]:
                  - row [ref=f1e388]:
                    - cell "借方金额（CNY/元）" [ref=f1e389]
                    - cell "1,000.00" [ref=f1e390]
                    - cell "1,000.00" [ref=f1e391]
                    - cell "2,000.00" [ref=f1e392]
                  - row [ref=f1e393]:
                    - cell "贷方金额（CNY/元）" [ref=f1e394]
                    - cell "1,000.00" [ref=f1e395]
                    - cell "1,000.00" [ref=f1e396]
                    - cell "2,000.00" [ref=f1e397]
              - list [ref=f1e398]:
                - listitem [ref=f1e399]: 借方合计：2,000.00 CNY
                - listitem [ref=f1e400]: 贷方合计：2,000.00 CNY
                - listitem [ref=f1e401]: 勾稽差额：0.00 CNY
              - heading "来源追溯" [level=2] [ref=f1e402]
              - table [ref=f1e403]:
                - rowgroup [ref=f1e404]:
                  - row [ref=f1e405]:
                    - columnheader "分录" [ref=f1e406]
                    - columnheader "输入记录 ID" [ref=f1e407]
                    - columnheader "evidence 凭证标识" [ref=f1e408]
                    - columnheader "计算依据" [ref=f1e409]
                    - columnheader "复核状态" [ref=f1e410]
                - rowgroup [ref=f1e411]:
                  - row [ref=f1e412]:
                    - cell "P1" [ref=f1e413]
                    - cell [ref=f1e414]:
                      - code [ref=f1e415]: P1
                    - cell [ref=f1e416]:
                      - code [ref=f1e417]: P1-invoice
                    - cell "12,000.00 ÷ 12 = 1,000.00" [ref=f1e418]
                    - cell "未复核" [ref=f1e419]
                  - row [ref=f1e420]:
                    - cell "P2" [ref=f1e421]
                    - cell [ref=f1e422]:
                      - code [ref=f1e423]: P2
                    - cell [ref=f1e424]:
                      - code [ref=f1e425]: P2-contract
                    - cell "6,000.00 ÷ 6 = 1,000.00" [ref=f1e426]
                    - cell "未复核" [ref=f1e427]
              - heading "未知项与复核提示" [level=2] [ref=f1e428]
              - list [ref=f1e429]:
                - listitem [ref=f1e430]: 输入未提供借方费用科目代码、贷方预付科目代码、成本中心、项目编码及过账主体，均保留为未知。
                - listitem [ref=f1e431]:
                  - text: 输入未提供汇率或外币折算信息；两笔金额均按原始
                  - code [ref=f1e432]: CNY/元
                  - text: 口径处理。
                - listitem [ref=f1e433]: 输入未提供实际过账日期、制单人、审批人、自动冲销安排及是否存在重复分录，需由财务人员在过账前确认。
                - listitem [ref=f1e434]: 购买方/合同主体、发票或合同中的其他条款未在输入中提供，未作推断。
```

# Test source

```ts
  310 |     calls.filter(
  311 |       (x) => !['next_actions', 'workspace_files'].includes(x.server) && !own.includes(x),
  312 |     ),
  313 |   ).toEqual([]);
  314 |   if (item.id === 'efunds') expect(observed.validFundProfile, body).toBe(true);
  315 |   if (item.id === 'oneaix-sea-rate-connector') {
  316 |     expect(observed.shanghaiCodeFound, body).toBe(true);
  317 |     expect(observed.usableRateRecords, body).toBeGreaterThan(0);
  318 |     const records = own
  319 |       .filter((x) => x.tool === 'fetch_sea_rate')
  320 |       .flatMap((call) => decodedObjects(call).find((x) => Array.isArray(x.records))?.records ?? []);
  321 |     const summaries = [...result.answer.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].flatMap(
  322 |       (block) => {
  323 |         try {
  324 |           return [JSON.parse(block[1])];
  325 |         } catch {
  326 |           return [];
  327 |         }
  328 |       },
  329 |     );
  330 |     const samples = summaries.find((x) => Array.isArray(x?.samples))?.samples;
  331 |     const fields = [
  332 |       'pol',
  333 |       'pod',
  334 |       'boxType',
  335 |       'shipCompany',
  336 |       'shipName',
  337 |       'voyage',
  338 |       'runDate',
  339 |       'createTime',
  340 |       'departureTime',
  341 |       'expireDate',
  342 |       'oceanFreight',
  343 |       'stdTotalCost',
  344 |       'currency',
  345 |       'currencyOcean',
  346 |     ];
  347 |     const expectedSamples = records.slice(0, 2).map((record, recordIndex) => ({
  348 |       recordIndex,
  349 |       ...Object.fromEntries(fields.map((field) => [field, record[field] ?? null])),
  350 |     }));
  351 |     await save(info, 'rate-record-correspondence', {
  352 |       samples: samples ?? null,
  353 |       expectedSamples,
  354 |       basis: '当前工具响应原始记录；不同字段必须在同一记录中同时匹配，不跨行独立找值',
  355 |     });
  356 |     expect(samples, '报价样例必须可逐条追溯到本次工具原始记录').toEqual(expectedSamples);
  357 |   }
  358 |   if (item.id === 'xq-fund-data') {
  359 |     expect(observed.hasFundCode, body).toBe(true);
  360 |     expect(observed.hasFundDescription, body).toBe(true);
  361 |   }
  362 |   if (item.id === 'youzan-content-search') {
  363 |     expect(observed.sourceUrls.length, body).toBeGreaterThan(0);
  364 |     expect(observed.hasResultContent, body).toBe(true);
  365 |   }
  366 | }
  367 | 
  368 | async function validateSkill(item, workspace, result, originalInput, info) {
  369 |   const definition = skillCases[item.id];
  370 |   const report = join(workspace, 'result.md');
  371 |   const receipt = join(workspace, 'result.json');
  372 |   const snapshot = {
  373 |     reportExists: existsSync(report),
  374 |     receiptExists: existsSync(receipt),
  375 |     inputUnchanged: readFileSync(join(workspace, 'input.json'), 'utf8') === originalInput,
  376 |   };
  377 |   if (snapshot.reportExists) snapshot.reportLength = readFileSync(report, 'utf8').length;
  378 |   if (snapshot.receiptExists) {
  379 |     try {
  380 |       snapshot.receipt = JSON.parse(readFileSync(receipt, 'utf8'));
  381 |     } catch (error) {
  382 |       snapshot.parseError = error.message;
  383 |     }
  384 |   }
  385 |   await save(info, 'business-check', { ...snapshot, expected: definition.expected });
  386 |   expect(snapshot.inputUnchanged, '合成输入必须保持原样').toBe(true);
  387 |   expect(snapshot.reportExists, '实际主交付 result.md').toBe(true);
  388 |   expect(snapshot.receiptExists, '实际结构化核对值 result.json').toBe(true);
  389 |   expect(snapshot.parseError).toBeUndefined();
  390 |   const text = readFileSync(report, 'utf8');
  391 |   expect(text.length).toBeGreaterThan(150);
  392 |   for (const value of definition.evidence) expect(text, value).toContain(value);
  393 |   for (const concept of definition.concepts) expect(text).toMatch(concept);
  394 |   for (const [key, expected] of Object.entries(definition.expected)) {
  395 |     let actual = snapshot.receipt[key];
  396 |     if (item.id === 'journal-entry-prep' && key === 'sourceIds' && Array.isArray(actual)) {
  397 |       const original = actual;
  398 |       actual = original.map(
  399 |         (id) =>
  400 |           definition.input.prepaid.find((row) => row.id === id || row.evidence === id)?.id ?? id,
  401 |       );
  402 |       await save(info, 'source-id-check', {
  403 |         original,
  404 |         resolvedRecordIds: actual,
  405 |         expectedRecordIds: expected,
  406 |       });
  407 |     }
  408 |     if (typeof expected === 'number') expect(actual, key).toBeCloseTo(expected, 6);
  409 |     else if (Array.isArray(expected))
> 410 |       expect(Array.isArray(actual) ? [...actual].sort() : actual, key).toEqual(
      |                                                                        ^ Error: sourceIds
  411 |         [...expected].sort(),
  412 |       );
  413 |     else expect(actual, key).toEqual(expected);
  414 |   }
  415 |   const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  416 |   const matches = (call) => {
  417 |     if (!fileSucceeded(call) || typeof call.arguments?.path !== 'string') return false;
  418 |     try {
  419 |       return realpathSync(resolve(workspace, call.arguments.path)) === realpathSync(report);
  420 |     } catch {
  421 |       return false;
  422 |     }
  423 |   };
  424 |   for (const tool of ['register_file', 'open_file'])
  425 |     expect(
  426 |       calls.some((call) => call.tool === tool && matches(call)),
  427 |       JSON.stringify(calls),
  428 |     ).toBe(true);
  429 | }
  430 | 
  431 | for (const item of index.items) {
  432 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  433 |     page.setDefaultTimeout(20_000);
  434 |     const record = await install(page, item, info);
  435 |     console.warn('installed', item.kind, item.id);
  436 |     if (item.kind === 'connector') {
  437 |       expect(connectorCases[item.id], '新增连接器必须有具体业务样例').toBeTruthy();
  438 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  439 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  440 |       await startTaskInWorkspace(
  441 |         page,
  442 |         electronApp,
  443 |         `测试刚安装的 ${item.interface.displayName} 连接器：${connectorCases[item.id].task} 只能用该连接器的已公布工具，不用 shell/http 或其他连接器替代；不提交个人信息、不下单、不订阅、不修改外部系统。若不可用或无有效数据，请明确报告，不能把已连接等同于业务成功。完成本次查询后结束，不创建子任务。`,
  444 |       );
  445 |       const result = await finish(page, electronApp, info, item);
  446 |       await validateConnector(item, result, page, info);
  447 |       return;
  448 |     }
  449 |     if (item.kind === 'expert') {
  450 |       const scenario = expertCases[item.id];
  451 |       expect(scenario, '新增专家必须有角色相关样例').toBeTruthy();
  452 |       await page.getByRole('tab', { name: /我的已装/ }).click();
  453 |       await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
  454 |       await page
  455 |         .getByRole('button', { name: `查看详情 · ${item.interface.displayName}`, exact: true })
  456 |         .click();
  457 |       expect(record.instructions?.length).toBeGreaterThan(100);
  458 |       await page.getByRole('button', { name: '直接对话', exact: true }).click();
  459 |       await page
  460 |         .getByLabel('需求输入')
  461 |         .fill(
  462 |           `先复述当前角色的名称，再以该角色完成以下任务：${scenario.task}\n输入证据：${expertBrief}\n仅中文对话答复，不保存文件、不调用工具、不联网、不写外部系统、不创建子任务。引用相关证据 ID，区分已知事实、建议与缺失信息。给一个可验收的下一步，完成本次最小答复后结束。`,
  463 |         );
  464 |       await page.getByRole('button', { name: '发送', exact: true }).click();
  465 |       console.warn('sent expert', item.id);
  466 |       const result = await finish(page, electronApp, info, item);
  467 |       const names = expertRoleNames(record);
  468 |       const roleNamePresent = names.some((name) => result.answer.includes(name));
  469 |       await save(info, 'expert-business-check', {
  470 |         expectedRoleNames: names,
  471 |         requiredEvidence: scenario.evidence,
  472 |         roleNamePresent,
  473 |         relevantTermsPresent: scenario.terms.test(result.answer),
  474 |       });
  475 |       expect(roleNamePresent, JSON.stringify(names)).toBe(true);
  476 |       expect(result.answer).toContain(scenario.evidence);
  477 |       expect(result.answer).toMatch(scenario.terms);
  478 |       if (item.id === 'ai-engineer') {
  479 |         const blocks = [...result.answer.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  480 |         const summaries = blocks.flatMap((block) => {
  481 |           try {
  482 |             return [JSON.parse(block[1])];
  483 |           } catch {
  484 |             return [];
  485 |           }
  486 |         });
  487 |         const summary = summaries.find(
  488 |           (value) => value?.categoryCounts && typeof value.totalSamples === 'number',
  489 |         );
  490 |         await save(info, 'expert-count-check', {
  491 |           summary: summary ?? null,
  492 |           expectedCategories: ['正确回答', '错误引用', '资料缺失'],
  493 |           expectedPerCategory: 4,
  494 |           narrativeCategoryMentions: [
  495 |             ...result.answer.matchAll(/([一二三四五六七八九十\d]+)\s*类/g),
  496 |           ].map((match) => match[0]),
  497 |         });
  498 |         expect(summary, '数量摘要必须可核对').toBeTruthy();
  499 |         expect(Object.keys(summary.categoryCounts).sort()).toEqual(
  500 |           ['正确回答', '错误引用', '资料缺失'].sort(),
  501 |         );
  502 |         const amounts = Object.values(summary.categoryCounts);
  503 |         expect(amounts).toEqual([4, 4, 4]);
  504 |         expect(summary.categoryCount).toBe(amounts.length);
  505 |         expect(summary.totalSamples).toBe(amounts.reduce((sum, count) => sum + count, 0));
  506 |       }
  507 |       expect(
  508 |         result.history.items.filter(
  509 |           (x) =>
  510 |             x.type === 'commandExecution' ||
```