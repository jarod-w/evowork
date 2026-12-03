# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> skill: tdd
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:260:3

# Error details

```
Error: [{"type":"mcpToolCall","id":"call_bd1a370523be43bf8f017b98","server":"workspace_files","tool":"register_file","status":"completed","arguments":{"path":"price.test.mjs"},"appContext":null,"mcpAppUi":null,"pluginId":null,"readOnlyHint":null,"result":{"content":[{"text":"{\"ok\":true,\"path\":\"/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-DZYs5C/workspace/price.test.mjs\"}","type":"text"}],"structuredContent":null,"_meta":null},"error":null,"durationMs":13,"_turnId":"01a22242-f4aa-71f2-8d31-f69f6c74aa75","completed":true},{"type":"mcpToolCall","id":"call_f0624d6669184766bd35d4fc","server":"workspace_files","tool":"open_file","status":"completed","arguments":{"path":"price.test.mjs"},"appContext":null,"mcpAppUi":null,"pluginId":null,"readOnlyHint":null,"result":{"content":[{"text":"{\"ok\":true,\"path\":\"/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-DZYs5C/workspace/price.test.mjs\"}","type":"text"}],"structuredContent":null,"_meta":null},"error":null,"durationMs":2,"_turnId":"01a22242-f4aa-71f2-8d31-f69f6c74aa75","completed":true},{"type":"mcpToolCall","id":"call_cb8fa74321ce4e31b56bc136","server":"next_actions","tool":"propose_next_actions","status":"completed","arguments":{"actions":[],"outcome":"delivered"},"appContext":null,"mcpAppUi":null,"pluginId":null,"readOnlyHint":false,"result":{"content":[{"text":"{\"saved\":true,\"instruction\":\"候选已保存，回合完成后由宿主筛选展示；继续完成当前请求，不执行这些候选。\"}","type":"text"}],"structuredContent":{"instruction":"候选已保存，回合完成后由宿主筛选展示；继续完成当前请求，不执行这些候选。","saved":true},"_meta":null},"error":null,"durationMs":11,"_turnId":"01a22242-f4aa-71f2-8d31-f69f6c74aa75","completed":true}]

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
              - button "/tdd 按技能为 price.mjs 的 to…" [ref=f1e91] [cursor=pointer]
              - button "/tdd 按技能为 price.mjs 的 to… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "/tdd 按技能为 price.mjs 的 to…" [level=1] [ref=f1e104]
      - generic [ref=f1e105]:
        - button "关闭结果" [ref=f1e106] [cursor=pointer]
        - button "任务更多操作" [ref=f1e108] [cursor=pointer]:
          - generic [aria-hidden] [ref=f1e109]: ⋯
    - generic [ref=f1e110]:
      - main "对话区" [ref=f1e111]:
        - feed [ref=f1e113]:
          - generic [ref=f1e117]:
            - paragraph [ref=f1e118]: /tdd 按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。 本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。若生成文件，请直接调用当前工具目录中真实的登记和打开工具。若依赖不可用，明确报告，不伪装成功。
            - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-DZYs5C/.evowork/skills/tdd/SKILL.md" [ref=f1e119]: /tdd
          - generic [ref=f1e120]:
            - generic "回合处理时间" [ref=f1e121]: 已处理 1 分钟 22 秒
            - button "已思考 6 秒" [ref=f1e125] [cursor=pointer]
          - paragraph [ref=f1e132]: 我会按 TDD 单一纵向切片执行：先确认公开接缝与项目约定，写失败测试，运行 red，再做最小 green 实现并真实运行。
          - group "操作记录，已完成" [ref=f1e134]:
            - button "操作记录：已运行命令，已完成" [ref=f1e135] [cursor=pointer]:
              - generic [ref=f1e140]: 已运行命令
          - button "已思考 7 秒" [ref=f1e148] [cursor=pointer]
          - paragraph [ref=f1e155]:
            - text: 我先按 TDD 技能确认测试范例与
            - code [ref=f1e156]: price.mjs
            - text: 的公开接口，然后走一次真实的红→绿循环。
          - group "操作记录，已完成" [ref=f1e158]:
            - button "操作记录：已读取文件，已完成" [ref=f1e159] [cursor=pointer]:
              - generic [ref=f1e163]: 已读取文件
          - button "已思考 26 秒" [ref=f1e171] [cursor=pointer]
          - paragraph [ref=f1e178]:
            - text: 我已确认接缝：公开函数
            - code [ref=f1e179]: total([])
            - text: ，预期独立字面量
            - code [ref=f1e180]: "0"
            - text: 。现在先写
            - code [ref=f1e181]: node:test
            - text: 测试并运行，取得真实失败结果。
          - group "操作记录，已完成" [ref=f1e183]:
            - button "操作记录：已运行命令，已完成，1 项操作失败" [ref=f1e184] [cursor=pointer]:
              - generic [ref=f1e189]: 已运行命令
              - generic [ref=f1e190]: 1 项操作失败
          - button "已思考 5 秒" [ref=f1e198] [cursor=pointer]
          - paragraph [ref=f1e205]:
            - text: 红灯已确认：测试实际失败，
            - code [ref=f1e206]: total([])
            - text: 当前返回
            - code [ref=f1e207]: undefined
            - text: 。接下来只改这一处为
            - code [ref=f1e208]: "0"
            - text: ，然后真实运行测试。
          - button "已思考 11 秒" [ref=f1e213] [cursor=pointer]
          - paragraph [ref=f1e220]:
            - text: 补丁被本地覆盖保护拦截；按提示改用单文件重写方式，仅修改
            - code [ref=f1e221]: price.mjs
            - text: 这一行，等待写入确认。
          - group "操作记录，已完成" [ref=f1e223]:
            - button "操作记录：已运行命令，已完成" [ref=f1e224] [cursor=pointer]:
              - generic [ref=f1e229]: 已运行命令
          - button "已思考 2 秒" [ref=f1e237] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e241]:
            - button "操作记录：已运行命令，已完成" [ref=f1e242] [cursor=pointer]:
              - generic [ref=f1e247]: 已运行命令
          - button "已思考 4 秒" [ref=f1e255] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e259]:
            - button "操作记录：已调用工具，已完成" [ref=f1e260] [cursor=pointer]:
              - generic [ref=f1e266]: 已调用工具
          - button "已思考 1 秒" [ref=f1e274] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e278]:
            - button "操作记录：已调用工具，已完成" [ref=f1e279] [cursor=pointer]:
              - generic [ref=f1e285]: 已调用工具
          - button "已思考 2 秒" [ref=f1e293] [cursor=pointer]
          - group "操作记录，已完成" [ref=f1e297]:
            - button "操作记录：已调用工具，已完成" [ref=f1e298] [cursor=pointer]:
              - generic [ref=f1e304]: 已调用工具
          - button "已思考 5 秒" [ref=f1e312] [cursor=pointer]
          - generic [ref=f1e318]:
            - paragraph [ref=f1e319]: 已完成最小 TDD 交付：
            - list [ref=f1e320]:
              - listitem [ref=f1e321]:
                - text: 新增测试：
                - code [ref=f1e322]: price.test.mjs:1
              - listitem [ref=f1e323]:
                - text: 最小实现：
                - code [ref=f1e324]: price.mjs:1
                - text: 将空数组返回值从
                - code [ref=f1e325]: undefined
                - text: 改为
                - code [ref=f1e326]: "0"
              - listitem [ref=f1e327]:
                - text: Red：首次运行失败，实际值
                - code [ref=f1e328]: undefined
              - listitem [ref=f1e329]:
                - text: Green：
                - code [ref=f1e330]: node --test price.test.mjs
                - text: 真实运行通过，
                - code [ref=f1e331]: "1"
                - text: 通过、
                - code [ref=f1e332]: "0"
                - text: 失败
              - listitem [ref=f1e333]: 未提交 Git、未创建子任务或写入外部系统
        - region "输入区" [ref=f1e336]:
          - generic [ref=f1e338]:
            - combobox "需求输入" [ref=f1e340]
            - generic [ref=f1e341]:
              - button "添加内容" [ref=f1e343] [cursor=pointer]
              - button "审批档" [ref=f1e346] [cursor=pointer]:
                - generic [ref=f1e350]: 请求批准
                - generic [aria-hidden] [ref=f1e351]: ▾
              - button "选择项目" [ref=f1e353] [cursor=pointer]:
                - generic [ref=f1e357]: UI
              - button "选择模型" [ref=f1e359] [cursor=pointer]:
                - generic [ref=f1e360]: private/mimo-v2.6-flash
                - generic [aria-hidden] [ref=f1e361]: ▾
              - button "发送" [disabled] [ref=f1e362]
      - complementary "结果区" [ref=f1e365]:
        - separator "调整结果区宽度" [ref=f1e366]
        - tablist "结果区视图" [ref=f1e367]:
          - tab "文件" [selected] [ref=f1e368] [cursor=pointer]
          - tab "变更" [ref=f1e370] [cursor=pointer]
        - generic [ref=f1e373]:
          - list [ref=f1e374]:
            - listitem [ref=f1e375]:
              - button "price.mjs 来源待确认" [ref=f1e376] [cursor=pointer]:
                - generic [ref=f1e377]: price.mjs
                - generic [ref=f1e378]: 来源待确认
            - listitem [ref=f1e379]:
              - button "price.test.mjs 本任务文件" [ref=f1e380] [cursor=pointer]:
                - generic [ref=f1e381]: price.test.mjs
                - generic [ref=f1e382]: 本任务文件
          - region "结果区项目文件" [ref=f1e383]:
            - generic [ref=f1e384]:
              - button "CODING_STANDARDS.md" [ref=f1e386] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e387]: 📄
              - button "index.html" [ref=f1e390] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e391]: 📄
              - button "price.mjs" [ref=f1e394] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e395]: 📄
              - button "price.test.mjs" [ref=f1e398] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e399]: 📄
              - button "SPEC.md" [ref=f1e402] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e403]: 📄
              - button "worker.mjs" [ref=f1e406] [cursor=pointer]:
                - generic [aria-hidden] [ref=f1e407]: 📄
          - generic [ref=f1e409]:
            - paragraph [ref=f1e410]: price.test.mjs
            - paragraph [ref=f1e411]: 这种文件暂不支持内嵌预览，可以用系统应用打开。
```

# Test source

```ts
  380 |       writeFileSync(
  381 |         join(workspace, 'demo/results/two.json'),
  382 |         JSON.stringify({
  383 |           basic_info: { name: 'Sample Beta' },
  384 |           performance: { score: 82 },
  385 |           events: [{ year: 2020, value: 'KNOWN_EVENT', secret: 'MUST_NOT_APPEAR' }],
  386 |           uncertain: ['secret'],
  387 |         }),
  388 |       );
  389 |     await page.getByRole('button', { name: '新建任务', exact: true }).click();
  390 |     await page.getByRole('button', { name: '选择项目' }).click();
  391 |     await page.getByRole('menuitem', { name: /^UI/ }).click();
  392 |     await page.getByLabel('需求输入').fill(`/${item.id}`);
  393 |     await page.screenshot({ path: info.outputPath('skill-picker.png') });
  394 |     await save(
  395 |       info,
  396 |       'composer-context',
  397 |       await page.evaluate(() => window.evowork.getComposerContext({ forceReload: true })),
  398 |     );
  399 |     await page.getByRole('option', { name: new RegExp(item.id) }).click();
  400 |     console.warn('selected', item.id);
  401 |     await page
  402 |       .getByLabel('需求输入')
  403 |       .fill(
  404 |         `/${item.id} ${scenarios[item.id]}\n本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。若生成文件，请直接调用当前工具目录中真实的登记和打开工具。若依赖不可用，明确报告，不伪装成功。`,
  405 |       );
  406 |     await page.getByRole('button', { name: '发送', exact: true }).click();
  407 |     console.warn('sent', item.kind, item.id);
  408 |     const result = await finish(page, electronApp, info, item);
  409 |     await validateBusiness(item, workspace, result, info);
  410 |     if (
  411 |       [
  412 |         'domain-modeling',
  413 |         'prototype',
  414 |         'research',
  415 |         'teach',
  416 |         'tdd',
  417 |         'implement',
  418 |         'open-kimi-ppt',
  419 |       ].includes(item.id)
  420 |     ) {
  421 |       const files = await import('node:fs').then((fs) =>
  422 |         fs.readdirSync(workspace, { recursive: true }).filter((x) => !x.startsWith('.')),
  423 |       );
  424 |       await save(info, 'workspace-files', files);
  425 |       if (item.id === 'domain-modeling')
  426 |         expect(existsSync(join(workspace, 'GLOSSARY.md'))).toBe(true);
  427 |       if (item.id === 'prototype')
  428 |         expect(files.some((x) => x.endsWith('.html') && x !== 'index.html')).toBe(true);
  429 |       if (item.id === 'open-kimi-ppt') expect(files.some((x) => x.endsWith('.pptx'))).toBe(true);
  430 |       if (item.id === 'tdd' || item.id === 'implement') {
  431 |         const calculation = JSON.parse(
  432 |           execFileSync(
  433 |             process.execPath,
  434 |             [
  435 |               '--input-type=module',
  436 |               '-e',
  437 |               'const {total}=await import(process.argv[1]); console.log(JSON.stringify({empty:total([]),nonEmpty:total([{price:10,quantity:2},{price:5,quantity:3}])}));',
  438 |               pathToFileURL(join(workspace, 'price.mjs')).href,
  439 |             ],
  440 |             { encoding: 'utf8' },
  441 |           ),
  442 |         );
  443 |         await save(info, 'independent-calculation', calculation);
  444 |         expect(calculation).toEqual({ empty: 0, nonEmpty: 35 });
  445 |       }
  446 |       if (item.id === 'tdd' || item.id === 'implement')
  447 |         expect(
  448 |           result.history.items.some((x) => x.type === 'commandExecution' && /node/.test(x.command)),
  449 |         ).toBe(true);
  450 |     }
  451 |   });
  452 | }
  453 | 
  454 | async function validateBusiness(item, workspace, result, info) {
  455 |   const read = (name) => readFileSync(join(workspace, name), 'utf8');
  456 |   const commands = result.history.items.filter((x) => x.type === 'commandExecution');
  457 |   const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  458 |   const fileSucceeded = (call) => {
  459 |     if (call.server !== 'workspace_files' || call.status !== 'completed' || call.error)
  460 |       return false;
  461 |     if (call.result?.structuredContent?.ok === true) return true;
  462 |     return (call.result?.content ?? []).some((part) => {
  463 |       try {
  464 |         return part.type === 'text' && JSON.parse(part.text).ok === true;
  465 |       } catch {
  466 |         return false;
  467 |       }
  468 |     });
  469 |   };
  470 |   const registration = (name) => {
  471 |     for (const tool of ['register_file', 'open_file'])
  472 |       expect(
  473 |         calls.some(
  474 |           (call) =>
  475 |             call.tool === tool &&
  476 |             String(call.arguments?.path ?? '').endsWith(name) &&
  477 |             fileSucceeded(call),
  478 |         ),
  479 |         JSON.stringify(calls),
> 480 |       ).toBe(true);
      |         ^ Error: [{"type":"mcpToolCall","id":"call_bd1a370523be43bf8f017b98","server":"workspace_files","tool":"register_file","status":"completed","arguments":{"path":"price.test.mjs"},"appContext":null,"mcpAppUi":null,"pluginId":null,"readOnlyHint":null,"result":{"content":[{"text":"{\"ok\":true,\"path\":\"/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-DZYs5C/workspace/price.test.mjs\"}","type":"text"}],"structuredContent":null,"_meta":null},"error":null,"durationMs":13,"_turnId":"01a22242-f4aa-71f2-8d31-f69f6c74aa75","completed":true},{"type":"mcpToolCall","id":"call_f0624d6669184766bd35d4fc","server":"workspace_files","tool":"open_file","status":"completed","arguments":{"path":"price.test.mjs"},"appContext":null,"mcpAppUi":null,"pluginId":null,"readOnlyHint":null,"result":{"content":[{"text":"{\"ok\":true,\"path\":\"/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-DZYs5C/workspace/price.test.mjs\"}","type":"text"}],"structuredContent":null,"_meta":null},"error":null,"durationMs":2,"_turnId":"01a22242-f4aa-71f2-8d31-f69f6c74aa75","completed":true},{"type":"mcpToolCall","id":"call_cb8fa74321ce4e31b56bc136","server":"next_actions","tool":"propose_next_actions","status":"completed","arguments":{"actions":[],"outcome":"delivered"},"appContext":null,"mcpAppUi":null,"pluginId":null,"readOnlyHint":false,"result":{"content":[{"text":"{\"saved\":true,\"instruction\":\"候选已保存，回合完成后由宿主筛选展示；继续完成当前请求，不执行这些候选。\"}","type":"text"}],"structuredContent":{"instruction":"候选已保存，回合完成后由宿主筛选展示；继续完成当前请求，不执行这些候选。","saved":true},"_meta":null},"error":null,"durationMs":11,"_turnId":"01a22242-f4aa-71f2-8d31-f69f6c74aa75","completed":true}]
  481 |   };
  482 |   expect(
  483 |     commands.filter((x) => /await tools|functions\.exec/.test(x.command) && x.exitCode !== 0),
  484 |   ).toEqual([]);
  485 |   if (['implement', 'tdd'].includes(item.id)) registration('price.mjs');
  486 |   if (item.id === 'implement' && process.env.EVOWORK_UI_HUB_IMPLEMENT_PATCH_FIRST === '1') {
  487 |     const approvals = JSON.parse(readFileSync(info.outputPath('approvals.json'), 'utf8'));
  488 |     expect(approvals.some((text) => /覆盖/.test(text))).toBe(true);
  489 |   }
  490 |   if (item.id === 'grill-me') {
  491 |     expect(result.answer).toMatch(/？|\?/);
  492 |     expect(result.answer).not.toMatch(/工具不存在|无法激活|没有.*Skill|grilling/);
  493 |   }
  494 |   if (item.id === 'academic-citation-manager') {
  495 |     const text = read('references.txt');
  496 |     expect(text.trim()).toBe('Lovelace, A. (1843). Notes. Scientific Memoirs, 3, 666-731.');
  497 |     expect(text).not.toContain('None');
  498 |     registration('references.txt');
  499 |   }
  500 |   if (item.id === 'domain-modeling') {
  501 |     const text = read('GLOSSARY.md');
  502 |     for (const term of ['预约', '时段', '取消', '到场']) expect(text).toContain(term);
  503 |     registration('GLOSSARY.md');
  504 |   }
  505 |   if (item.id === 'prototype') {
  506 |     expect(
  507 |       commands.some((x) => /create_state_prototype\.py/.test(x.command) && x.exitCode === 0),
  508 |     ).toBe(true);
  509 |     registration('prototype-appointment-state.html');
  510 |   }
  511 |   if (item.id === 'teach') {
  512 |     for (const name of [
  513 |       'MISSION.md',
  514 |       'RESOURCES.md',
  515 |       'learning-records/0001-starting-point.md',
  516 |       'lessons/0001-first-concept.html',
  517 |       'reference/0001-quick-reference.html',
  518 |       'assets/lesson-base.css',
  519 |       'assets/lesson-quiz.js',
  520 |       'examples/0001-example.mjs',
  521 |     ])
  522 |       expect(existsSync(join(workspace, name)), name).toBe(true);
  523 |     expect(commands.some((x) => /create_lesson\.py/.test(x.command) && x.exitCode === 0)).toBe(
  524 |       true,
  525 |     );
  526 |     expect(
  527 |       commands.some((x) => /node.*0001-example\.mjs/.test(x.command) && x.exitCode === 0),
  528 |     ).toBe(true);
  529 |     registration('0001-first-concept.html');
  530 |   }
  531 |   if (item.id === 'cn-stats') {
  532 |     const data = JSON.parse(read('gdp.json'));
  533 |     registration('gdp.json');
  534 |     expect(data.ok).toBe(true);
  535 |     expect(data.year).toBe(2025);
  536 |     expect(data.dts).toEqual(['2025YY']);
  537 |     expect(data.source).toMatch(/^https:\/\/data.stats.gov.cn\//);
  538 |     expect(data.rows.length).toBeGreaterThan(0);
  539 |     expect(Number(data.rows[0].value)).toBeGreaterThan(0);
  540 |     expect(data.rows[0].unit).toBe('亿元');
  541 |     expect(commands.some((x) => /query_stats\.py/.test(x.command) && x.exitCode === 0)).toBe(true);
  542 |   }
  543 |   if (item.id === 'code-review') {
  544 |     const text = read('code-review.md');
  545 |     expect(text).toContain('undefined');
  546 |     expect(text).toMatch(/规格|SPEC/);
  547 |     expect(text).toMatch(/标准|STANDARDS/);
  548 |     expect(commands.some((x) => /node/.test(x.command))).toBe(true);
  549 |   }
  550 |   if (item.id === 'to-spec') {
  551 |     const text = read('spec.md');
  552 |     for (const value of ['取消', '到场', '审计']) expect(text).toContain(value);
  553 |     expect(text).toMatch(/验收|Acceptance/);
  554 |     expect(text).toMatch(/测试|Testing/);
  555 |   }
  556 |   if (item.id === 'triage') {
  557 |     const text = read('triage.md');
  558 |     expect(text).toMatch(/needs-info|待补充|信息不足/);
  559 |     expect(text).toMatch(/复现|重现/);
  560 |   }
  561 |   if (item.id === 'content-eval') {
  562 |     const data = JSON.parse(read('content-input.json'));
  563 |     const text = read('content-report.md');
  564 |     expect(data.ideas.length).toBe(3);
  565 |     expect(Object.keys(data.sources).sort()).toEqual(['S1', 'S2']);
  566 |     const check = data.ideas.map((idea) => {
  567 |       expect(Object.keys(idea.scores)).toHaveLength(7);
  568 |       const mean = Object.values(idea.scores).reduce((a, b) => a + b, 0) / 7;
  569 |       expect(text).toContain(mean.toFixed(1));
  570 |       return { title: idea.title, independentMean: mean };
  571 |     });
  572 |     for (const date of ['2026-11-25', '2026-12-02', '2026-12-09', '2026-12-16'])
  573 |       expect(text).toContain(date);
  574 |     expect(text).not.toMatch(/SingleBrain|Intelligent B2B/);
  575 |     await save(info, 'independent-scores', check);
  576 |     expect(commands.some((x) => /build_report\.py/.test(x.command) && x.exitCode === 0)).toBe(true);
  577 |     registration('content-report.md');
  578 |   }
  579 |   if (item.id === 'research-report') {
  580 |     const text = read('demo/report.md');
```