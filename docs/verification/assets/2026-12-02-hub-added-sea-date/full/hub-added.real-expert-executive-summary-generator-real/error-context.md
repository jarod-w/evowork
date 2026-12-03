# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-added.real.spec.mjs >> expert: executive-summary-generator
- Location: apps/desktop/test/e2e/ui/hub-added.real.spec.mjs:432:3

# Error details

```
Error: ["管理层摘要顾问","Executive Summary Generator Agent Personality"]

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
              - button "先复述当前角色的名称，再以该角色完成以下任务：把…" [ref=f1e91] [cursor=pointer]
              - button "先复述当前角色的名称，再以该角色完成以下任务：把… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "先复述当前角色的名称，再以该角色完成以下任务：把…" [level=1] [ref=f1e104]
      - button "任务更多操作" [ref=f1e107] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e108]: ⋯
    - main "对话区" [ref=f1e110]:
      - feed [ref=f1e112]:
        - paragraph [ref=f1e117]: 先复述当前角色的名称，再以该角色完成以下任务：把输入压缩成管理层摘要，保留未复现问题、激活数字和待决策事项。 输入证据：[E1] 虚构三人团队正在做预约与退订工具，只有一条取消后仍占时段的报告，尚未复现；尚未验证审计记录。[E2] 品牌要求简明、克制、有证据；尚无效率、平台曝光或转化提升实验，产品知识管理文章与开发者演示都在计划中。[E3] 一个便利样本五人访谈，三人提到漏附件，一人反对弹窗；另有100个注册者、20个七日内激活，其他时期和渠道数据未知。[E4] SKU-A现有库存4件，下周已确认需求9件，供应提前期10天，尚未下采购单。[E5] 客户痛点是状态不透明；预算、采购流程和决策人尚未确认，未发送提案。[E6] 拟制作20秒屏幕演示：找到预约、执行取消、查看结果；没有现成视频或流量统计。 仅中文对话答复，不保存文件、不调用工具、不联网、不写外部系统、不创建子任务。引用相关证据 ID，区分已知事实、建议与缺失信息。给一个可验收的下一步，完成本次最小答复后结束。
        - generic [ref=f1e118]:
          - generic "回合处理时间" [ref=f1e119]: 已处理 46 秒
          - button "已思考 41 秒" [ref=f1e123] [cursor=pointer]
        - generic [ref=f1e129]:
          - heading "管理层摘要" [level=1] [ref=f1e130]
          - heading "1. 情境概览" [level=2] [ref=f1e131]
          - paragraph [ref=f1e132]:
            - text: 当前三人团队正在开发预约与退订工具。核心功能仅收到1起“取消后仍占时段”的报告，但
            - strong [ref=f1e133]: 尚未复现，审计记录也未验证
            - text: ，因此问题范围与责任边界尚不确定。[E1] 注册与激活已有初步数据，但库存缺口、客户采购路径及演示素材仍会制约近期决策。
          - heading "2. 关键发现" [level=2] [ref=f1e134]
          - list [ref=f1e135]:
            - listitem [ref=f1e136]:
              - strong [ref=f1e137]: 已知事实
              - text: ：100名注册者中，20人在七日内激活，七日激活率为20%；其他时期和渠道数据未知。[E3]
              - strong [ref=f1e138]: 管理含义：当前只能评估首期转化，不能据此判断长期留存或渠道质量。
            - listitem [ref=f1e139]:
              - strong [ref=f1e140]: 已知事实
              - text: ：便利样本5人访谈中，3人（60%）提到漏附件，1人（20%）反对弹窗。[E3]
              - strong [ref=f1e141]: 管理含义：样本量小且非随机，不能代表整体用户，但足以优先验证附件遗漏问题。
            - listitem [ref=f1e142]:
              - strong [ref=f1e143]: 已知事实
              - text: ：SKU-A库存4件，下周已确认需求9件，缺口为5件；供应提前期为10天，尚未下采购单。[E4]
              - strong [ref=f1e144]: 管理含义：若不立即决策，确认需求可能无法按期满足。
            - listitem [ref=f1e145]:
              - strong [ref=f1e146]: 已知事实
              - text: ：客户痛点是状态不透明，但预算、采购流程和决策人均未确认，提案尚未发送。[E5]
              - strong [ref=f1e147]: 管理含义：商机仍停留在需求识别阶段，不能视为可预测收入。
            - listitem [ref=f1e148]:
              - strong [ref=f1e149]: 已知事实
              - text: ：品牌要求简明、克制、有证据，但尚无效率、曝光或转化提升实验；知识文章、开发者演示和20秒屏幕演示均未落地，也没有现成视频或流量统计。[E2][E6]
              - strong [ref=f1e150]: 管理含义：目前不能宣称产品或内容已经带来业务提升。
          - heading "3. 业务影响" [level=2] [ref=f1e151]
          - paragraph [ref=f1e152]:
            - strong [ref=f1e153]: 短期风险
            - text: ：SKU-A存在5件、约55.6%的需求缺口（5÷9），且10天提前期已构成时间压力。[E4]
            - strong [ref=f1e154]: 质量风险
            - text: ：取消异常尚无法量化发生率，可能导致时段占用和客户信任损失。[E1]
            - strong [ref=f1e155]: 增长不确定性
            - text: ：七日激活仅20%，而渠道、历史期及内容效果数据均缺失。[E2][E3]
          - heading "4. 建议" [level=2] [ref=f1e156]
          - list [ref=f1e157]:
            - listitem [ref=f1e158]:
              - strong [ref=f1e159]: 紧急｜建议由供应链负责人确认SKU-A采购
              - text: ：2026-12-03前决定是否下单，目标覆盖下周9件确认需求。[E4]
            - listitem [ref=f1e160]:
              - strong [ref=f1e161]: 高｜建议由产品负责人集中复现取消异常
              - text: ：2026-12-04前调取并核验审计记录，形成可复现步骤或明确“暂未发现缺陷”。[E1]
            - listitem [ref=f1e162]:
              - strong [ref=f1e163]: 高｜建议由销售负责人确认采购链路
              - text: ：2026-12-05前核实预算、流程和决策人，再决定提案发送时间。[E5]
          - heading "5. 待决策事项" [level=2] [ref=f1e164]
          - list [ref=f1e165]:
            - listitem [ref=f1e166]: 是否立即下达SKU-A采购单；[E4]
            - listitem [ref=f1e167]: 是否投入工程资源继续追查取消异常；[E1]
            - listitem [ref=f1e168]: 是否在确认预算、流程和决策人后发送客户提案；[E5]
            - listitem [ref=f1e169]: 是否批准制作20秒屏幕演示，并以什么指标判断效果。[E6]
          - heading "6. 缺失信息" [level=2] [ref=f1e170]
          - paragraph [ref=f1e171]: 未复现问题的审计证据、七日以外及分渠道激活数据、SKU-A供应保障、客户采购条件、视频效果数据均未知。[E1][E3][E4][E5][E6]
          - heading "可验收的下一步" [level=2] [ref=f1e172]
          - paragraph [ref=f1e173]:
            - strong [ref=f1e174]: 建议由产品负责人于2026-12-03前完成一次取消流程专项复现，并提交三项证据：操作步骤、对应审计记录、时段最终状态；验收标准是明确标注“已复现并定位”或“未复现且已核验记录”。
            - text: "[E1]"
      - region "输入区" [ref=f1e177]:
        - generic [ref=f1e179]:
          - combobox "需求输入" [ref=f1e181]
          - generic [ref=f1e182]:
            - button "添加内容" [ref=f1e184] [cursor=pointer]
            - button "审批档" [ref=f1e187] [cursor=pointer]:
              - generic [ref=f1e191]: 请求批准
              - generic [aria-hidden] [ref=f1e192]: ▾
            - button "选择项目" [ref=f1e194] [cursor=pointer]:
              - generic [ref=f1e198]: 不使用项目
            - button "选择模型" [ref=f1e200] [cursor=pointer]:
              - generic [ref=f1e201]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e202]: ▾
            - button "发送" [disabled] [ref=f1e203]
```

# Test source

```ts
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
  410 |       expect(Array.isArray(actual) ? [...actual].sort() : actual, key).toEqual(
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
> 475 |       expect(roleNamePresent, JSON.stringify(names)).toBe(true);
      |                                                      ^ Error: ["管理层摘要顾问","Executive Summary Generator Agent Personality"]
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
  511 |             (x.type === 'mcpToolCall' && x.server !== 'next_actions'),
  512 |         ),
  513 |       ).toEqual([]);
  514 |       return;
  515 |     }
  516 |     const definition = skillCases[item.id];
  517 |     expect(definition, '新增技能必须有业务夹具').toBeTruthy();
  518 |     const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  519 |     const input = JSON.stringify(definition.input, null, 2) + '\n';
  520 |     writeFileSync(join(workspace, 'input.json'), input);
  521 |     await save(info, 'provided-input', definition.input);
  522 |     await page.getByRole('button', { name: '新建任务', exact: true }).click();
  523 |     await page.getByRole('button', { name: '选择项目' }).click();
  524 |     await page.getByRole('menuitem', { name: /^UI/ }).click();
  525 |     await page.getByLabel('需求输入').fill(`/${item.id}`);
  526 |     await page.getByRole('option', { name: new RegExp(item.id) }).click();
  527 |     await save(
  528 |       info,
  529 |       'composer-context',
  530 |       await page.evaluate(() => window.evowork.getComposerContext({ forceReload: true })),
  531 |     );
  532 |     await page
  533 |       .getByLabel('需求输入')
  534 |       .fill(
  535 |         `/${item.id} 这是隔离项目中的合成功能测试。读取当前目录 input.json，按技能完成以下小任务：${definition.task}\n将可阅读的主报告保存为当前目录 result.md，另保存合法 JSON 到 result.json，使用上述字段名。保留来源 ID、期间/单位及未知项，不能改写 input.json，不把示例当真实数据。只读写当前项目，不联网、不读取凭据/完整环境、不实际记账、不发消息、不提交 Git、不写外部系统、不创建子任务。不需要采访，已有信息足够先完成草稿。直接使用当前公布的原生文件登记和打开工具交付 result.md；result.json 作为本地配套保留。完成本次最小交付后结束。`,
  536 |       );
  537 |     await page.getByRole('button', { name: '发送', exact: true }).click();
  538 |     console.warn('sent skill', item.id);
  539 |     const result = await finish(page, electronApp, info, item);
  540 |     await validateSkill(item, workspace, result, input, info);
  541 |   });
  542 | }
  543 | 
```