# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-added.real.spec.mjs >> connector: efunds
- Location: apps/desktop/test/e2e/ui/hub-added.real.spec.mjs:372:3

# Error details

```
Error: [{"debug_info":{},"errors":[{"message":"HTTP 503","module":"","upstream":"fundImageDetail"},{"message":"HTTP 503","module":"","upstream":"fundBaseinfo"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"}],"fund_code":"005827","fund_url":"https://cdn.efunds.com.cn/eda/h5/itcenter/general/fundImageThree/customer/index.html?fundCode=005827&modules=baseInfo&tstamp=2026112909#/","generated_at":"2026-11-29T09:03:49+08:00","message":"基金 005827 画像已就绪（0 个模块返回数据，页面 URL 见 fund_url）","modules":{}},{},[{"message":"HTTP 503","module":"","upstream":"fundImageDetail"},{"message":"HTTP 503","module":"","upstream":"fundBaseinfo"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"}],{"message":"HTTP 503","module":"","upstream":"fundImageDetail"},{"message":"HTTP 503","module":"","upstream":"fundBaseinfo"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"},{},{"fund_code":"005827","fund_url":"https://cdn.efunds.com.cn/eda/h5/itcenter/general/fundImageThree/customer/index.html?fundCode=005827&modules=baseInfo&tstamp=2026112909#/","generated_at":"2026-11-29T09:03:49+08:00","modules":{},"errors":[{"module":"","upstream":"fundImageDetail","message":"HTTP 503"},{"module":"","upstream":"fundBaseinfo","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"}],"debug_info":{},"message":"基金 005827 画像已就绪（0 个模块返回数据，页面 URL 见 fund_url）"},{},[{"module":"","upstream":"fundImageDetail","message":"HTTP 503"},{"module":"","upstream":"fundBaseinfo","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"}],{"module":"","upstream":"fundImageDetail","message":"HTTP 503"},{"module":"","upstream":"fundBaseinfo","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"},{}]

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
              - button "测试刚安装的 易方达基金数据 连接器：用 fun…" [ref=f1e91] [cursor=pointer]
              - button "测试刚安装的 易方达基金数据 连接器：用 fun… 的更多操作" [ref=f1e93] [cursor=pointer]: ⋯
    - button "jarod.ai 菜单" [ref=f1e97] [cursor=pointer]:
      - generic [aria-hidden] [ref=f1e98]: j
      - generic [ref=f1e99]:
        - generic [ref=f1e100]: jarod.ai
        - generic [ref=f1e101]: v44.2.0
  - generic [ref=f1e102]:
    - banner [ref=f1e103]:
      - heading "测试刚安装的 易方达基金数据 连接器：用 fun…" [level=1] [ref=f1e104]
      - button "任务更多操作" [ref=f1e107] [cursor=pointer]:
        - generic [aria-hidden] [ref=f1e108]: ⋯
    - main "对话区" [ref=f1e110]:
      - feed [ref=f1e112]:
        - paragraph [ref=f1e117]: 测试刚安装的 易方达基金数据 连接器：用 fund_profile_query 查询易方达基金 005827 的 baseInfo 模块，只报告真实返回的名称、代码和数据时间，不询问个人持仓或给出买卖建议。 只能用该连接器的已公布工具，不用 shell/http 或其他连接器替代；不提交个人信息、不下单、不订阅、不修改外部系统。若不可用或无有效数据，请明确报告，不能把已连接等同于业务成功。完成本次查询后结束，不创建子任务。
        - generic [ref=f1e118]:
          - generic "回合处理时间" [ref=f1e119]: 已处理 11 秒
          - button "已思考 2 秒" [ref=f1e123] [cursor=pointer]
        - paragraph [ref=f1e130]:
          - text: 我将只调用已公布的
          - code [ref=f1e131]: fund_profile_query
          - text: ，并仅报告
          - code [ref=f1e132]: baseInfo
          - text: 实际返回字段。
        - group "操作记录，已完成" [ref=f1e134]:
          - button "操作记录：已调用工具，已完成" [ref=f1e135] [cursor=pointer]:
            - generic [ref=f1e141]: 已调用工具
        - button "已思考 7 秒" [ref=f1e149] [cursor=pointer]
        - generic [ref=f1e155]:
          - paragraph [ref=f1e156]:
            - text: 查询已执行，但
            - strong [ref=f1e157]: 业务查询未成功
            - text: ：
          - list [ref=f1e158]:
            - listitem [ref=f1e159]: 基金名称：未返回
            - listitem [ref=f1e160]:
              - text: 基金代码：
              - code [ref=f1e161]: "005827"
            - listitem [ref=f1e162]:
              - text: 数据时间：
              - code [ref=f1e163]: 2026-11-29 09:03:49 +08:00
              - text: （接口生成时间，非基金数据日期）
            - listitem [ref=f1e164]:
              - text: 结果：
              - code [ref=f1e165]: baseInfo
              - text: 返回 0 个有效模块；上游
              - code [ref=f1e166]: fundBaseinfo
              - text: 返回 HTTP 503
            - listitem [ref=f1e167]: 结论：连接器可调用，但本次没有取得有效业务数据，不能视为业务成功。
      - region "输入区" [ref=f1e170]:
        - generic [ref=f1e172]:
          - combobox "需求输入" [ref=f1e174]
          - generic [ref=f1e175]:
            - button "添加内容" [ref=f1e177] [cursor=pointer]
            - button "审批档" [ref=f1e180] [cursor=pointer]:
              - generic [ref=f1e184]: 请求批准
              - generic [aria-hidden] [ref=f1e185]: ▾
            - button "选择项目" [ref=f1e187] [cursor=pointer]:
              - generic [ref=f1e191]: UI
            - button "选择模型" [ref=f1e193] [cursor=pointer]:
              - generic [ref=f1e194]: private/mimo-v2.6-flash
              - generic [aria-hidden] [ref=f1e195]: ▾
            - button "发送" [disabled] [ref=f1e196]
```

# Test source

```ts
  205 |   return (call.result?.content ?? []).some((part) => {
  206 |     try {
  207 |       return part.type === 'text' && JSON.parse(part.text).ok === true;
  208 |     } catch {
  209 |       return false;
  210 |     }
  211 |   });
  212 | }
  213 | 
  214 | function decodedObjects(call) {
  215 |   const roots = [call.result?.structuredContent];
  216 |   for (const part of call.result?.content ?? []) {
  217 |     if (part.type !== 'text') continue;
  218 |     try {
  219 |       roots.push(JSON.parse(part.text));
  220 |     } catch {
  221 |       roots.push({ text: part.text });
  222 |     }
  223 |   }
  224 |   const objects = [];
  225 |   const visit = (value) => {
  226 |     if (!value || typeof value !== 'object') return;
  227 |     objects.push(value);
  228 |     for (const child of Object.values(value)) visit(child);
  229 |   };
  230 |   roots.forEach(visit);
  231 |   return objects;
  232 | }
  233 | 
  234 | async function validateConnector(item, result, page, info) {
  235 |   const catalog = await page.evaluate(() => window.evowork.getCatalog());
  236 |   const connector = catalog.connectors.find((x) => x.id === item.id);
  237 |   await save(info, 'connector-status', connector);
  238 |   expect(connector.status, JSON.stringify(connector)).toBe('connected');
  239 |   expect(connector.toolCount).toBeGreaterThan(0);
  240 |   const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  241 |   const own = calls.filter((x) => x.server.replaceAll('-', '_') === item.id.replaceAll('-', '_'));
  242 |   const observed = {
  243 |     requestedTools: connectorCases[item.id].tools,
  244 |     actualTools: own.map((x) => x.tool),
  245 |     successfulCalls: own.filter((x) => x.status === 'completed' && !x.error).length,
  246 |   };
  247 |   const objects = own.flatMap(decodedObjects);
  248 |   const body = JSON.stringify(objects);
  249 |   if (item.id === 'efunds') {
  250 |     observed.validFundProfile = objects.some(
  251 |       (x) =>
  252 |         x.fund_code === '005827' &&
  253 |         x.modules?.baseInfo &&
  254 |         Object.keys(x.modules.baseInfo).length > 0,
  255 |     );
  256 |   } else if (item.id === 'oneaix-sea-rate-connector') {
  257 |     observed.shanghaiCodeFound = objects.some((x) => x.five_code === 'CNSHA');
  258 |     const records = objects.flatMap((x) => (Array.isArray(x.records) ? x.records : []));
  259 |     observed.rateRecords = records.length;
  260 |     observed.usableRateRecords = records.filter(
  261 |       (x) =>
  262 |         (Number(x.oceanFreight) > 0 || Number(x.stdTotalCost) > 0) &&
  263 |         (x.currency || x.currencyOcean),
  264 |     ).length;
  265 |   } else if (item.id === 'xq-fund-data') {
  266 |     observed.hasFundCode = /(?:^|\D)\d{6}(?:\D|$)/.test(body);
  267 |     observed.hasFundDescription = /兴全|兴证全球|基金/.test(body);
  268 |   } else {
  269 |     const urls = [...new Set(body.match(/https?:\/\/[^\s"'<>\\]+/g) ?? [])];
  270 |     observed.sourceUrls = urls;
  271 |     observed.resultTitles = objects.flatMap((x) =>
  272 |       Object.entries(x)
  273 |         .filter(
  274 |           ([key, value]) =>
  275 |             /^(?:title|name|page_?title|article_?title|content_?title)$/i.test(key) &&
  276 |             typeof value === 'string' &&
  277 |             value.length > 2,
  278 |         )
  279 |         .map(([, value]) => value),
  280 |     );
  281 |     observed.hasResultContent =
  282 |       body.length > 100 &&
  283 |       /有赞|会员|商家/.test(body) &&
  284 |       (observed.resultTitles.length > 0 ||
  285 |         /\[[^\]]{3,}\]\(https?:\/\//.test(body) ||
  286 |         /标题[:：]/.test(body));
  287 |   }
  288 |   await save(info, 'connector-business-check', observed);
  289 |   for (const name of connectorCases[item.id].tools)
  290 |     expect(
  291 |       own.some((x) => x.tool === name),
  292 |       JSON.stringify(observed),
  293 |     ).toBe(true);
  294 |   expect(
  295 |     own.every((x) => x.status === 'completed' && !x.error),
  296 |     JSON.stringify(own),
  297 |   ).toBe(true);
  298 |   expect(objects.some((x) => x.isError === true)).toBe(false);
  299 |   expect(result.history.items.filter((x) => x.type === 'commandExecution')).toEqual([]);
  300 |   expect(
  301 |     calls.filter(
  302 |       (x) => !['next_actions', 'workspace_files'].includes(x.server) && !own.includes(x),
  303 |     ),
  304 |   ).toEqual([]);
> 305 |   if (item.id === 'efunds') expect(observed.validFundProfile, body).toBe(true);
      |                                                                     ^ Error: [{"debug_info":{},"errors":[{"message":"HTTP 503","module":"","upstream":"fundImageDetail"},{"message":"HTTP 503","module":"","upstream":"fundBaseinfo"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"}],"fund_code":"005827","fund_url":"https://cdn.efunds.com.cn/eda/h5/itcenter/general/fundImageThree/customer/index.html?fundCode=005827&modules=baseInfo&tstamp=2026112909#/","generated_at":"2026-11-29T09:03:49+08:00","message":"基金 005827 画像已就绪（0 个模块返回数据，页面 URL 见 fund_url）","modules":{}},{},[{"message":"HTTP 503","module":"","upstream":"fundImageDetail"},{"message":"HTTP 503","module":"","upstream":"fundBaseinfo"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"}],{"message":"HTTP 503","module":"","upstream":"fundImageDetail"},{"message":"HTTP 503","module":"","upstream":"fundBaseinfo"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"},{"message":"HTTP 503","module":"","upstream":"performanceComparison"},{},{"fund_code":"005827","fund_url":"https://cdn.efunds.com.cn/eda/h5/itcenter/general/fundImageThree/customer/index.html?fundCode=005827&modules=baseInfo&tstamp=2026112909#/","generated_at":"2026-11-29T09:03:49+08:00","modules":{},"errors":[{"module":"","upstream":"fundImageDetail","message":"HTTP 503"},{"module":"","upstream":"fundBaseinfo","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"}],"debug_info":{},"message":"基金 005827 画像已就绪（0 个模块返回数据，页面 URL 见 fund_url）"},{},[{"module":"","upstream":"fundImageDetail","message":"HTTP 503"},{"module":"","upstream":"fundBaseinfo","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"}],{"module":"","upstream":"fundImageDetail","message":"HTTP 503"},{"module":"","upstream":"fundBaseinfo","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"},{"module":"","upstream":"performanceComparison","message":"HTTP 503"},{}]
  306 |   if (item.id === 'oneaix-sea-rate-connector') {
  307 |     expect(observed.shanghaiCodeFound, body).toBe(true);
  308 |     expect(observed.usableRateRecords, body).toBeGreaterThan(0);
  309 |   }
  310 |   if (item.id === 'xq-fund-data') {
  311 |     expect(observed.hasFundCode, body).toBe(true);
  312 |     expect(observed.hasFundDescription, body).toBe(true);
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
```