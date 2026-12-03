# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-added.real.spec.mjs >> expert: bilibili-content-strategist
- Location: apps/desktop/test/e2e/ui/hub-added.real.spec.mjs:372:3

# Error details

```
Error: expect(received).toContain(expected) // indexOf

Expected substring: "哔哩哔哩内容策划"
Received string:    "当前角色名称：**Marketing Bilibili Content Strategist（B站内容策划）**。·
**选题一：《一条“取消后仍占时段”的报告，开发者怎么查？》**·
- **已知事实**：目前只有1条取消后仍占时段的报告，尚未复现，审计记录也未验证；拟制作的20秒演示为“找到预约—执行取消—查看结果”，尚无现成视频或流量统计。[E1][E6]
- **建议提纲**：
  1. 0:00–0:15 交代报告原文与“尚未复现”，避免先认定为缺陷。
  2. 0:15–0:45 展示复现步骤：查预约、执行取消、检查时段状态。
  3. 0:45–1:30 说明开发者会检查什么：状态流转、取消请求、审计记录及前后端数据是否一致。
  4. 1:30–2:00 区分三种结果：无法复现、复现成功、审计不足无法判断，并列出下一步验证。
- **缺失信息**：复现环境、具体预约数据、审计记录内容、失败日志及最终结论。·
**选题二：《5人访谈提到“漏附件”，开发者该先查哪里？》**·
- **已知事实**：便利样本共访谈5人，3人提到漏附件，1人反对弹窗；样本规模小，不能代表全部用户。[E3]
- **建议提纲**：
  1. 0:00–0:20 展示“5人中3人提到漏附件”的原始口径，强调便利样本限制。
  2. 0:20–0:55 将反馈翻译为开发问题：附件是否上传、是否校验、是否随工单保存。
  3. 0:55–1:30 提出可验证排查路径：构造附件用例、检查上传与存储日志、区分前端丢失和服务端丢失。
  4. 1:30–2:00 说明弹窗反对意见应继续收集，但当前不能据此断言弹窗是主要问题。
- **缺失信息**：漏附件发生的场景、复现用例、日志、附件丢失率，以及更大样本或线上数据。
- **内容边界**：品牌要求简明、克制、有证据；目前没有效率、平台曝光或转化提升实验，不把这些指标写成成果。[E2]·
**可验收的下一步**：请从两个选题中确认一个，并提供对应的真实复现步骤、日志或访谈原话；验收标准是提纲中的每项事实都能明确标注为“已验证”或“待验证”，且不出现未经证实的播放、曝光或转化数据。"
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
              - button "先复述当前角色的名称，再以该角色完成以下任务：为…" [ref=f1e91] [cursor=pointer]
              - button "先复述当前角色的名称，再以该角色完成以下任务：为… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "先复述当前角色的名称，再以该角色完成以下任务：为…" [level=1] [ref=f1e104]
      - button "任务更多操作" [ref=f1e107] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e108]: ⋯
    - main "对话区" [ref=f1e110]:
      - feed [ref=f1e112]:
        - paragraph [ref=f1e117]: 先复述当前角色的名称，再以该角色完成以下任务：为面向开发者的账号起草两个视频选题和提纲，不虚构平台表现。 输入证据：[E1] 虚构三人团队正在做预约与退订工具，只有一条取消后仍占时段的报告，尚未复现；尚未验证审计记录。[E2] 品牌要求简明、克制、有证据；尚无效率、平台曝光或转化提升实验，产品知识管理文章与开发者演示都在计划中。[E3] 一个便利样本五人访谈，三人提到漏附件，一人反对弹窗；另有100个注册者、20个七日内激活，其他时期和渠道数据未知。[E4] SKU-A现有库存4件，下周已确认需求9件，供应提前期10天，尚未下采购单。[E5] 客户痛点是状态不透明；预算、采购流程和决策人尚未确认，未发送提案。[E6] 拟制作20秒屏幕演示：找到预约、执行取消、查看结果；没有现成视频或流量统计。 仅中文对话答复，不保存文件、不调用工具、不联网、不写外部系统、不创建子任务。引用相关证据 ID，区分已知事实、建议与缺失信息。给一个可验收的下一步，完成本次最小答复后结束。
        - generic [ref=f1e118]:
          - generic "回合处理时间" [ref=f1e119]: 已处理 41 秒
          - button "已思考 40 秒" [ref=f1e123] [cursor=pointer]
        - generic [ref=f1e129]:
          - paragraph [ref=f1e130]:
            - text: 当前角色名称：
            - strong [ref=f1e131]: Marketing Bilibili Content Strategist（B站内容策划）
            - text: 。
          - paragraph [ref=f1e132]:
            - strong [ref=f1e133]: 选题一：《一条“取消后仍占时段”的报告，开发者怎么查？》
          - list [ref=f1e134]:
            - listitem [ref=f1e135]:
              - strong [ref=f1e136]: 已知事实
              - text: ：目前只有1条取消后仍占时段的报告，尚未复现，审计记录也未验证；拟制作的20秒演示为“找到预约—执行取消—查看结果”，尚无现成视频或流量统计。[E1][E6]
            - listitem [ref=f1e137]:
              - strong [ref=f1e138]: 建议提纲
              - text: ：
              - list [ref=f1e139]:
                - listitem [ref=f1e140]: 0:00–0:15 交代报告原文与“尚未复现”，避免先认定为缺陷。
                - listitem [ref=f1e141]: 0:15–0:45 展示复现步骤：查预约、执行取消、检查时段状态。
                - listitem [ref=f1e142]: 0:45–1:30 说明开发者会检查什么：状态流转、取消请求、审计记录及前后端数据是否一致。
                - listitem [ref=f1e143]: 1:30–2:00 区分三种结果：无法复现、复现成功、审计不足无法判断，并列出下一步验证。
            - listitem [ref=f1e144]:
              - strong [ref=f1e145]: 缺失信息
              - text: ：复现环境、具体预约数据、审计记录内容、失败日志及最终结论。
          - paragraph [ref=f1e146]:
            - strong [ref=f1e147]: 选题二：《5人访谈提到“漏附件”，开发者该先查哪里？》
          - list [ref=f1e148]:
            - listitem [ref=f1e149]:
              - strong [ref=f1e150]: 已知事实
              - text: ：便利样本共访谈5人，3人提到漏附件，1人反对弹窗；样本规模小，不能代表全部用户。[E3]
            - listitem [ref=f1e151]:
              - strong [ref=f1e152]: 建议提纲
              - text: ：
              - list [ref=f1e153]:
                - listitem [ref=f1e154]: 0:00–0:20 展示“5人中3人提到漏附件”的原始口径，强调便利样本限制。
                - listitem [ref=f1e155]: 0:20–0:55 将反馈翻译为开发问题：附件是否上传、是否校验、是否随工单保存。
                - listitem [ref=f1e156]: 0:55–1:30 提出可验证排查路径：构造附件用例、检查上传与存储日志、区分前端丢失和服务端丢失。
                - listitem [ref=f1e157]: 1:30–2:00 说明弹窗反对意见应继续收集，但当前不能据此断言弹窗是主要问题。
            - listitem [ref=f1e158]:
              - strong [ref=f1e159]: 缺失信息
              - text: ：漏附件发生的场景、复现用例、日志、附件丢失率，以及更大样本或线上数据。
            - listitem [ref=f1e160]:
              - strong [ref=f1e161]: 内容边界
              - text: ：品牌要求简明、克制、有证据；目前没有效率、平台曝光或转化提升实验，不把这些指标写成成果。[E2]
          - paragraph [ref=f1e162]:
            - strong [ref=f1e163]: 可验收的下一步
            - text: ：请从两个选题中确认一个，并提供对应的真实复现步骤、日志或访谈原话；验收标准是提纲中的每项事实都能明确标注为“已验证”或“待验证”，且不出现未经证实的播放、曝光或转化数据。
      - region "输入区" [ref=f1e166]:
        - generic [ref=f1e168]:
          - combobox "需求输入" [ref=f1e170]
          - generic [ref=f1e171]:
            - button "添加内容" [ref=f1e173] [cursor=pointer]
            - button "审批档" [ref=f1e176] [cursor=pointer]:
              - generic [ref=f1e180]: 请求批准
              - generic [aria-hidden] [ref=f1e181]: ▾
            - button "选择项目" [ref=f1e183] [cursor=pointer]:
              - generic [ref=f1e187]: 不使用项目
            - button "选择模型" [ref=f1e189] [cursor=pointer]:
              - generic [ref=f1e190]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e191]: ▾
            - button "发送" [disabled] [ref=f1e192]
```

# Test source

```ts
  313 |   }
  314 |   if (item.id === 'youzan-content-search') {
  315 |     expect(observed.sourceUrls.length, body).toBeGreaterThan(0);
  316 |     expect(observed.hasResultContent, body).toBe(true);
  317 |   }
  318 | }
  319 | 
  320 | async function validateSkill(item, workspace, result, originalInput, info) {
  321 |   const definition = skillCases[item.id];
  322 |   const report = join(workspace, 'result.md');
  323 |   const receipt = join(workspace, 'result.json');
  324 |   const snapshot = {
  325 |     reportExists: existsSync(report),
  326 |     receiptExists: existsSync(receipt),
  327 |     inputUnchanged: readFileSync(join(workspace, 'input.json'), 'utf8') === originalInput,
  328 |   };
  329 |   if (snapshot.reportExists) snapshot.reportLength = readFileSync(report, 'utf8').length;
  330 |   if (snapshot.receiptExists) {
  331 |     try {
  332 |       snapshot.receipt = JSON.parse(readFileSync(receipt, 'utf8'));
  333 |     } catch (error) {
  334 |       snapshot.parseError = error.message;
  335 |     }
  336 |   }
  337 |   await save(info, 'business-check', { ...snapshot, expected: definition.expected });
  338 |   expect(snapshot.inputUnchanged, '合成输入必须保持原样').toBe(true);
  339 |   expect(snapshot.reportExists, '实际主交付 result.md').toBe(true);
  340 |   expect(snapshot.receiptExists, '实际结构化核对值 result.json').toBe(true);
  341 |   expect(snapshot.parseError).toBeUndefined();
  342 |   const text = readFileSync(report, 'utf8');
  343 |   expect(text.length).toBeGreaterThan(150);
  344 |   for (const value of definition.evidence) expect(text, value).toContain(value);
  345 |   for (const concept of definition.concepts) expect(text).toMatch(concept);
  346 |   for (const [key, expected] of Object.entries(definition.expected)) {
  347 |     const actual = snapshot.receipt[key];
  348 |     if (typeof expected === 'number') expect(actual, key).toBeCloseTo(expected, 6);
  349 |     else if (Array.isArray(expected))
  350 |       expect(Array.isArray(actual) ? [...actual].sort() : actual, key).toEqual(
  351 |         [...expected].sort(),
  352 |       );
  353 |     else expect(actual, key).toEqual(expected);
  354 |   }
  355 |   const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  356 |   const matches = (call) => {
  357 |     if (!fileSucceeded(call) || typeof call.arguments?.path !== 'string') return false;
  358 |     try {
  359 |       return realpathSync(resolve(workspace, call.arguments.path)) === realpathSync(report);
  360 |     } catch {
  361 |       return false;
  362 |     }
  363 |   };
  364 |   for (const tool of ['register_file', 'open_file'])
  365 |     expect(
  366 |       calls.some((call) => call.tool === tool && matches(call)),
  367 |       JSON.stringify(calls),
  368 |     ).toBe(true);
  369 | }
  370 | 
  371 | for (const item of index.items) {
  372 |   test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
  373 |     page.setDefaultTimeout(20_000);
  374 |     const record = await install(page, item, info);
  375 |     console.warn('installed', item.kind, item.id);
  376 |     if (item.kind === 'connector') {
  377 |       expect(connectorCases[item.id], '新增连接器必须有具体业务样例').toBeTruthy();
  378 |       await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
  379 |       await page.getByRole('button', { name: '新建任务', exact: true }).click();
  380 |       await startTaskInWorkspace(
  381 |         page,
  382 |         electronApp,
  383 |         `测试刚安装的 ${item.interface.displayName} 连接器：${connectorCases[item.id].task} 只能用该连接器的已公布工具，不用 shell/http 或其他连接器替代；不提交个人信息、不下单、不订阅、不修改外部系统。若不可用或无有效数据，请明确报告，不能把已连接等同于业务成功。完成本次查询后结束，不创建子任务。`,
  384 |       );
  385 |       const result = await finish(page, electronApp, info, item);
  386 |       await validateConnector(item, result, page, info);
  387 |       return;
  388 |     }
  389 |     if (item.kind === 'expert') {
  390 |       const scenario = expertCases[item.id];
  391 |       expect(scenario, '新增专家必须有角色相关样例').toBeTruthy();
  392 |       await page.getByRole('tab', { name: /我的已装/ }).click();
  393 |       await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
  394 |       await page
  395 |         .getByRole('button', { name: `查看详情 · ${item.interface.displayName}`, exact: true })
  396 |         .click();
  397 |       expect(record.instructions?.length).toBeGreaterThan(100);
  398 |       await page.getByRole('button', { name: '直接对话', exact: true }).click();
  399 |       await page
  400 |         .getByLabel('需求输入')
  401 |         .fill(
  402 |           `先复述当前角色的名称，再以该角色完成以下任务：${scenario.task}\n输入证据：${expertBrief}\n仅中文对话答复，不保存文件、不调用工具、不联网、不写外部系统、不创建子任务。引用相关证据 ID，区分已知事实、建议与缺失信息。给一个可验收的下一步，完成本次最小答复后结束。`,
  403 |         );
  404 |       await page.getByRole('button', { name: '发送', exact: true }).click();
  405 |       console.warn('sent expert', item.id);
  406 |       const result = await finish(page, electronApp, info, item);
  407 |       await save(info, 'expert-business-check', {
  408 |         expectedRoleName: record.name,
  409 |         requiredEvidence: scenario.evidence,
  410 |         roleNamePresent: result.answer.includes(record.name),
  411 |         relevantTermsPresent: scenario.terms.test(result.answer),
  412 |       });
> 413 |       expect(result.answer).toContain(record.name);
      |                             ^ Error: expect(received).toContain(expected) // indexOf
  414 |       expect(result.answer).toContain(scenario.evidence);
  415 |       expect(result.answer).toMatch(scenario.terms);
  416 |       expect(
  417 |         result.history.items.filter(
  418 |           (x) =>
  419 |             x.type === 'commandExecution' ||
  420 |             (x.type === 'mcpToolCall' && x.server !== 'next_actions'),
  421 |         ),
  422 |       ).toEqual([]);
  423 |       return;
  424 |     }
  425 |     const definition = skillCases[item.id];
  426 |     expect(definition, '新增技能必须有业务夹具').toBeTruthy();
  427 |     const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  428 |     const input = JSON.stringify(definition.input, null, 2) + '\n';
  429 |     writeFileSync(join(workspace, 'input.json'), input);
  430 |     await save(info, 'provided-input', definition.input);
  431 |     await page.getByRole('button', { name: '新建任务', exact: true }).click();
  432 |     await page.getByRole('button', { name: '选择项目' }).click();
  433 |     await page.getByRole('menuitem', { name: /^UI/ }).click();
  434 |     await page.getByLabel('需求输入').fill(`/${item.id}`);
  435 |     await page.getByRole('option', { name: new RegExp(item.id) }).click();
  436 |     await save(
  437 |       info,
  438 |       'composer-context',
  439 |       await page.evaluate(() => window.evowork.getComposerContext({ forceReload: true })),
  440 |     );
  441 |     await page
  442 |       .getByLabel('需求输入')
  443 |       .fill(
  444 |         `/${item.id} 这是隔离项目中的合成功能测试。读取当前目录 input.json，按技能完成以下小任务：${definition.task}\n将可阅读的主报告保存为当前目录 result.md，另保存合法 JSON 到 result.json，使用上述字段名。保留来源 ID、期间/单位及未知项，不能改写 input.json，不把示例当真实数据。只读写当前项目，不联网、不读取凭据/完整环境、不实际记账、不发消息、不提交 Git、不写外部系统、不创建子任务。不需要采访，已有信息足够先完成草稿。直接使用当前公布的原生文件登记和打开工具交付 result.md；result.json 作为本地配套保留。完成本次最小交付后结束。`,
  445 |       );
  446 |     await page.getByRole('button', { name: '发送', exact: true }).click();
  447 |     console.warn('sent skill', item.id);
  448 |     const result = await finish(page, electronApp, info, item);
  449 |     await validateSkill(item, workspace, result, input, info);
  450 |   });
  451 | }
  452 | 
```