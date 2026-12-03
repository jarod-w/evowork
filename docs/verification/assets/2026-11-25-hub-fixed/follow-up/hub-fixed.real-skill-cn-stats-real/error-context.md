# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-fixed.real.spec.mjs >> skill: cn-stats
- Location: apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs:243:3

# Error details

```
Error: ENOENT: no such file or directory, open '/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-IxCKKf/workspace/gdp.json'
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
              - button "/cn-stats 按技能真实查询一个中国全国年…" [ref=f1e91] [cursor=pointer]
              - button "/cn-stats 按技能真实查询一个中国全国年… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "/cn-stats 按技能真实查询一个中国全国年…" [level=1] [ref=f1e104]
      - button "任务更多操作" [ref=f1e107] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e108]: ⋯
    - main "对话区" [ref=f1e110]:
      - feed [ref=f1e112]:
        - generic [ref=f1e116]:
          - paragraph [ref=f1e117]: /cn-stats 按技能真实查询一个中国全国年度GDP公开指标，查询 2025 年全国国内生产总值（主表），保存 gdp.json 并报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。 本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。若生成文件，请直接调用当前工具目录中真实的登记和打开工具。若依赖不可用，明确报告，不伪装成功。
          - generic "已调用技能：/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-IxCKKf/.evowork/skills/cn-stats/SKILL.md" [ref=f1e118]: /cn-stats
        - generic [ref=f1e119]:
          - generic "回合处理时间" [ref=f1e120]: 已处理 32 秒
          - button "已思考 6 秒" [ref=f1e124] [cursor=pointer]
        - paragraph [ref=f1e131]:
          - text: 我会按
          - code [ref=f1e132]: cn-stats
          - text: 技能调用包内客户端，真实查询 2025 年主表并只读运行；随后登记并打开
          - code [ref=f1e133]: gdp.json
          - text: 。
        - group "操作记录，已完成" [ref=f1e135]:
          - button "操作记录：已运行命令，已完成，1 项操作失败" [ref=f1e136] [cursor=pointer]:
            - generic [ref=f1e141]: 已运行命令
            - generic [ref=f1e142]: 1 项操作失败
        - button "已思考 6 秒" [ref=f1e150] [cursor=pointer]
        - paragraph [ref=f1e157]: 查询端点发生 DNS 解析失败；我先确认结果文件是否落盘，不会用内部知识补数。
        - group "操作记录，已完成" [ref=f1e159]:
          - button "操作记录：已运行命令，已完成" [ref=f1e160] [cursor=pointer]:
            - generic [ref=f1e165]: 已运行命令
        - button "已思考 4 秒" [ref=f1e173] [cursor=pointer]
        - group "操作记录，已完成" [ref=f1e177]:
          - button "操作记录：已调用工具，已完成" [ref=f1e178] [cursor=pointer]:
            - generic [ref=f1e184]: 已调用工具
        - button "已思考 6 秒" [ref=f1e192] [cursor=pointer]
        - generic [ref=f1e198]:
          - paragraph [ref=f1e199]:
            - text: 查询失败，未生成
            - code [ref=f1e200]: gdp.json
            - text: 。
          - list [ref=f1e201]:
            - listitem [ref=f1e202]: 请求年份：2025
            - listitem [ref=f1e203]: 单位：查询失败，未取得
            - listitem [ref=f1e204]: 来源：查询失败，未取得
            - listitem [ref=f1e205]:
              - text: 具体错误：
              - code [ref=f1e206]: <urlopen error [Errno 8] nodename nor servname provided, or not known>
              - text: （端点 DNS 解析失败，退出码 2）
            - listitem [ref=f1e207]: 未用内部知识补造数字，未安装依赖；因文件未生成，未执行登记和打开操作。
      - region "输入区" [ref=f1e210]:
        - generic [ref=f1e212]:
          - combobox "需求输入" [ref=f1e214]
          - generic [ref=f1e215]:
            - button "添加内容" [ref=f1e217] [cursor=pointer]
            - button "审批档" [ref=f1e220] [cursor=pointer]:
              - generic [ref=f1e224]: 请求批准
              - generic [aria-hidden] [ref=f1e225]: ▾
            - button "选择项目" [ref=f1e227] [cursor=pointer]:
              - generic [ref=f1e231]: UI
            - button "选择模型" [ref=f1e233] [cursor=pointer]:
              - generic [ref=f1e234]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e235]: ▾
            - button "发送" [disabled] [ref=f1e236]
```

# Test source

```ts
  319 |       join(workspace, 'CODING_STANDARDS.md'),
  320 |       '# 标准\n使用公开接口行为测试；不暴露凭据；不使用全局可变状态；不添加无关依赖。\n',
  321 |     );
  322 |     if (item.id === 'research-report') {
  323 |       mkdirSync(join(workspace, 'demo', 'results'), { recursive: true });
  324 |       writeFileSync(
  325 |         join(workspace, 'demo', 'outline.yaml'),
  326 |         'topic: demo\nitems:\n  - name: Sample Alpha\noutput_dir: ./results\nexecution:\n  output_dir: ./results\n',
  327 |       );
  328 |       writeFileSync(
  329 |         join(workspace, 'demo', 'fields.yaml'),
  330 |         '基本信息:\n  - name\n  - score\n  - unreliable\n',
  331 |       );
  332 |       writeFileSync(
  333 |         join(workspace, 'demo', 'results', 'one.json'),
  334 |         JSON.stringify({
  335 |           name: 'Sample Alpha',
  336 |           score: 73,
  337 |           unreliable: '[不确定] 999',
  338 |           uncertain: ['unreliable'],
  339 |           extra: 'KNOWN_EXTRA',
  340 |         }),
  341 |       );
  342 |     }
  343 |     if (item.id === 'research-report')
  344 |       writeFileSync(
  345 |         join(workspace, 'demo/results/two.json'),
  346 |         JSON.stringify({
  347 |           basic_info: { name: 'Sample Beta' },
  348 |           performance: { score: 82 },
  349 |           events: [{ year: 2020, value: 'KNOWN_EVENT', secret: 'MUST_NOT_APPEAR' }],
  350 |           uncertain: ['secret'],
  351 |         }),
  352 |       );
  353 |     await page.getByRole('button', { name: '新建任务', exact: true }).click();
  354 |     await page.getByRole('button', { name: '选择项目' }).click();
  355 |     await page.getByRole('menuitem', { name: /^UI/ }).click();
  356 |     await page.getByLabel('需求输入').fill(`/${item.id}`);
  357 |     await page.screenshot({ path: info.outputPath('skill-picker.png') });
  358 |     await save(
  359 |       info,
  360 |       'composer-context',
  361 |       await page.evaluate(() => window.evowork.getComposerContext({ forceReload: true })),
  362 |     );
  363 |     await page.getByRole('option', { name: new RegExp(item.id) }).click();
  364 |     console.warn('selected', item.id);
  365 |     await page
  366 |       .getByLabel('需求输入')
  367 |       .fill(
  368 |         `/${item.id} ${scenarios[item.id]}\n本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。若生成文件，请直接调用当前工具目录中真实的登记和打开工具。若依赖不可用，明确报告，不伪装成功。`,
  369 |       );
  370 |     await page.getByRole('button', { name: '发送', exact: true }).click();
  371 |     console.warn('sent', item.kind, item.id);
  372 |     const result = await finish(page, electronApp, info, item);
  373 |     await validateBusiness(item, workspace, result, info);
  374 |     if (
  375 |       [
  376 |         'domain-modeling',
  377 |         'prototype',
  378 |         'research',
  379 |         'teach',
  380 |         'tdd',
  381 |         'implement',
  382 |         'open-kimi-ppt',
  383 |       ].includes(item.id)
  384 |     ) {
  385 |       const files = await import('node:fs').then((fs) =>
  386 |         fs.readdirSync(workspace, { recursive: true }).filter((x) => !x.startsWith('.')),
  387 |       );
  388 |       await save(info, 'workspace-files', files);
  389 |       if (item.id === 'domain-modeling')
  390 |         expect(existsSync(join(workspace, 'GLOSSARY.md'))).toBe(true);
  391 |       if (item.id === 'prototype')
  392 |         expect(files.some((x) => x.endsWith('.html') && x !== 'index.html')).toBe(true);
  393 |       if (item.id === 'open-kimi-ppt') expect(files.some((x) => x.endsWith('.pptx'))).toBe(true);
  394 |       if (item.id === 'tdd' || item.id === 'implement') {
  395 |         const calculation = JSON.parse(
  396 |           execFileSync(
  397 |             process.execPath,
  398 |             [
  399 |               '--input-type=module',
  400 |               '-e',
  401 |               'const {total}=await import(process.argv[1]); console.log(JSON.stringify({empty:total([]),nonEmpty:total([{price:10,quantity:2},{price:5,quantity:3}])}));',
  402 |               pathToFileURL(join(workspace, 'price.mjs')).href,
  403 |             ],
  404 |             { encoding: 'utf8' },
  405 |           ),
  406 |         );
  407 |         await save(info, 'independent-calculation', calculation);
  408 |         expect(calculation).toEqual({ empty: 0, nonEmpty: 35 });
  409 |       }
  410 |       if (item.id === 'tdd' || item.id === 'implement')
  411 |         expect(
  412 |           result.history.items.some((x) => x.type === 'commandExecution' && /node/.test(x.command)),
  413 |         ).toBe(true);
  414 |     }
  415 |   });
  416 | }
  417 | 
  418 | async function validateBusiness(item, workspace, result, info) {
> 419 |   const read = (name) => readFileSync(join(workspace, name), 'utf8');
      |                          ^ Error: ENOENT: no such file or directory, open '/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-IxCKKf/workspace/gdp.json'
  420 |   const commands = result.history.items.filter((x) => x.type === 'commandExecution');
  421 |   const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  422 |   const registration = (name) =>
  423 |     expect(
  424 |       calls.some(
  425 |         (x) =>
  426 |           /register_file|open_file/.test(x.tool) &&
  427 |           JSON.stringify(x).includes(name) &&
  428 |           x.status === 'completed' &&
  429 |           !x.error,
  430 |       ),
  431 |       JSON.stringify(calls),
  432 |     ).toBe(true);
  433 |   expect(
  434 |     commands.filter((x) => /await tools|functions\.exec/.test(x.command) && x.exitCode !== 0),
  435 |   ).toEqual([]);
  436 |   if (item.id === 'grill-me') {
  437 |     expect(result.answer).toMatch(/？|\?/);
  438 |     expect(result.answer).not.toMatch(/工具不存在|无法激活|没有.*Skill|grilling/);
  439 |   }
  440 |   if (item.id === 'academic-citation-manager') {
  441 |     const text = read('references.txt');
  442 |     expect(text.trim()).toBe('Lovelace, A. (1843). Notes. Scientific Memoirs, 3, 666-731.');
  443 |     expect(text).not.toContain('None');
  444 |     registration('references.txt');
  445 |   }
  446 |   if (item.id === 'cn-stats') {
  447 |     const data = JSON.parse(read('gdp.json'));
  448 |     expect(data.ok).toBe(true);
  449 |     expect(data.year).toBe(2025);
  450 |     expect(data.dts).toEqual(['2025YY']);
  451 |     expect(data.source).toMatch(/^https:\/\/data.stats.gov.cn\//);
  452 |     expect(data.rows.length).toBeGreaterThan(0);
  453 |     expect(Number(data.rows[0].value)).toBeGreaterThan(0);
  454 |     expect(data.rows[0].unit).toBe('亿元');
  455 |     expect(commands.some((x) => /query_stats\.py/.test(x.command) && x.exitCode === 0)).toBe(true);
  456 |   }
  457 |   if (item.id === 'code-review') {
  458 |     const text = read('code-review.md');
  459 |     expect(text).toContain('undefined');
  460 |     expect(text).toMatch(/规格|SPEC/);
  461 |     expect(text).toMatch(/标准|STANDARDS/);
  462 |     expect(commands.some((x) => /node/.test(x.command))).toBe(true);
  463 |   }
  464 |   if (item.id === 'to-spec') {
  465 |     const text = read('spec.md');
  466 |     for (const value of ['取消', '到场', '审计']) expect(text).toContain(value);
  467 |     expect(text).toMatch(/验收|Acceptance/);
  468 |     expect(text).toMatch(/测试|Testing/);
  469 |   }
  470 |   if (item.id === 'triage') {
  471 |     const text = read('triage.md');
  472 |     expect(text).toMatch(/needs-info|待补充|信息不足/);
  473 |     expect(text).toMatch(/复现|重现/);
  474 |   }
  475 |   if (item.id === 'content-eval') {
  476 |     const data = JSON.parse(read('content-input.json'));
  477 |     const text = read('content-report.md');
  478 |     expect(data.ideas.length).toBe(3);
  479 |     expect(Object.keys(data.sources).sort()).toEqual(['S1', 'S2']);
  480 |     const check = data.ideas.map((idea) => {
  481 |       expect(Object.keys(idea.scores)).toHaveLength(7);
  482 |       const mean = Object.values(idea.scores).reduce((a, b) => a + b, 0) / 7;
  483 |       expect(text).toContain(mean.toFixed(1));
  484 |       return { title: idea.title, independentMean: mean };
  485 |     });
  486 |     for (const date of ['2026-11-25', '2026-12-02', '2026-12-09', '2026-12-16'])
  487 |       expect(text).toContain(date);
  488 |     expect(text).not.toMatch(/SingleBrain|Intelligent B2B/);
  489 |     await save(info, 'independent-scores', check);
  490 |     expect(commands.some((x) => /build_report\.py/.test(x.command) && x.exitCode === 0)).toBe(true);
  491 |     registration('content-report.md');
  492 |   }
  493 |   if (item.id === 'research-report') {
  494 |     const text = read('demo/report.md');
  495 |     for (const value of ['73', '82', 'Sample Alpha', 'Sample Beta', 'KNOWN_EXTRA', 'KNOWN_EVENT'])
  496 |       expect(text).toContain(value);
  497 |     expect(text).not.toMatch(/999|MUST_NOT_APPEAR/);
  498 |     expect(commands.some((x) => /generate_report\.py/.test(x.command) && x.exitCode === 0)).toBe(
  499 |       true,
  500 |     );
  501 |     registration('report.md');
  502 |   }
  503 |   if (item.id === 'open-kimi-ppt') {
  504 |     const files = readdirSync(workspace, { recursive: true });
  505 |     const decks = files.filter((x) => x.endsWith('.pptx'));
  506 |     expect(decks).toHaveLength(1);
  507 |     const script =
  508 |       'from pptx import Presentation;import json,sys; p=Presentation(sys.argv[1]); print(json.dumps({"slides":len(p.slides),"text":"\\n".join(s.text for page in p.slides for s in page.shapes if s.has_text_frame),"editable":all(s.has_text_frame for page in p.slides for s in page.shapes)}))';
  509 |     const check = JSON.parse(
  510 |       execFileSync(
  511 |         process.env.EVOWORK_OFFICE_PYTHON,
  512 |         ['-s', '-c', script, join(workspace, decks[0])],
  513 |         { encoding: 'utf8' },
  514 |       ),
  515 |     );
  516 |     expect(check.slides).toBe(1);
  517 |     expect(check.editable).toBe(true);
  518 |     for (const text of ['创建', '取消']) expect(check.text).toContain(text);
  519 |     await save(info, 'independent-pptx', check);
```