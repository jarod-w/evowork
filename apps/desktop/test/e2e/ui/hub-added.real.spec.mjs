import {
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  cpSync,
  realpathSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, startTaskInWorkspace } from './fixtures.mjs';
import {
  skillCases,
  connectorCases,
  expertCases,
  expertBrief,
  expertRoleNames,
} from './hub-added-cases.mjs';

// 新增范围使用真实源码临时签名包；正式信任根和旧 38 项测试保持不变。
const validationDir = process.env.EVOWORK_UI_HUB_VALIDATION_DIR;
if (!validationDir) throw new Error('EVOWORK_UI_HUB_VALIDATION_DIR is required');
const index = JSON.parse(
  JSON.parse(readFileSync(join(validationDir, 'bundle/index.json'), 'utf8')).payloadJson,
);
const tabs = { skill: '技能', expert: '专家', connector: '连接器' };
test.use({
  desktopEnv: {
    EVOWORK_UI_MEMORY_IMPORT: 'disabled',
    EVOWORK_UI_FOLLOW_UP_WIRE: '1',
    EVOWORK_HUB_BUNDLE: join(validationDir, 'bundle'),
    EVOWORK_UI_HUB_FIXTURE_KEYFILE: join(validationDir, 'public-keys.json'),
  },
});
const executionTimeout = Number(process.env.EVOWORK_UI_HUB_TIMEOUT_MS ?? 360_000);
test.setTimeout(executionTimeout + 90_000);

async function save(info, name, value) {
  const body = JSON.stringify(value, null, 2);
  if (process.env.EVOWORK_UI_MODEL_KEY && body.includes(process.env.EVOWORK_UI_MODEL_KEY))
    throw new Error('Credential detected; evidence discarded');
  writeFileSync(info.outputPath(name + '.json'), body);
}
async function install(page, item, info) {
  await page.getByRole('button', { name: '插件', exact: true }).click();
  const refreshed = await page.evaluate(() => window.evowork.refreshHub());
  expect(refreshed.ok, JSON.stringify(refreshed)).toBe(true);
  const catalog = await page.evaluate(() => window.evowork.getCatalog());
  expect(catalog.hub.status.expired).toBe(false);
  expect(catalog.hub.entries.map((x) => `${x.kind}:${x.id}`).sort()).toEqual(
    index.items.map((x) => `${x.kind}:${x.id}`).sort(),
  );
  await page.getByRole('tab', { name: '发现', exact: true }).click();
  await page.getByRole('tab', { name: tabs[item.kind], exact: true }).click();
  await page
    .getByRole('searchbox', { name: `搜索${tabs[item.kind]}` })
    .fill(item.interface.displayName);
  const card = page
    .locator('.ew-item-card')
    .filter({ has: page.getByText(item.interface.displayName, { exact: true }) });
  await expect(card).toHaveCount(1);
  await card.getByRole('button', { name: '安装', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '安装前请确认', exact: true });
  const highRisk = page.getByRole('alertdialog', { name: '高风险内容', exact: true });
  await expect
    .poll(
      async () =>
        (await dialog.count()) +
        (await highRisk.count()) +
        (await card.getByText('已安装', { exact: true }).count()),
    )
    .toBeGreaterThan(0);
  if (await highRisk.count()) {
    await highRisk.getByRole('textbox').fill(item.id);
    await highRisk.getByRole('button', { name: '安装', exact: true }).click();
  } else if (await dialog.count()) {
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: '安装', exact: true }).click();
  }
  await expect(card.getByText('已安装', { exact: true })).toBeVisible({ timeout: 90_000 });
  const installed = await page.evaluate(() => window.evowork.getCatalog());
  const list =
    item.kind === 'skill'
      ? installed.skills
      : item.kind === 'expert'
        ? installed.experts
        : installed.connectors;
  expect(list.some((x) => x.id === item.id)).toBe(true);
  await save(info, 'installed', {
    item,
    hub: installed.hub.status,
    record: list.find((x) => x.id === item.id),
  });
  await page.screenshot({ path: info.outputPath('installed.png') });
  return list.find((x) => x.id === item.id);
}
async function finish(page, electronApp, info, item) {
  await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', /running|pending/, {
    timeout: 60_000,
  });
  const until = Date.now() + executionTimeout;
  let lastCapture = 0;
  const approvalTexts = [];
  while (Date.now() < until) {
    if (Date.now() - lastCapture > 15_000) {
      lastCapture = Date.now();
      await page.screenshot({ path: info.outputPath('live.png') });
      await save(
        info,
        'live-state',
        await page.evaluate(async () => {
          const s = await window.evowork.getStartup();
          const task = [...s.tasks]
            .filter((x) => !x.parentThreadId)
            .sort((a, b) => b.updatedAt - a.updatedAt)[0];
          return {
            task,
            history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
          };
        }),
      );
    }
    const approval = page.getByLabel('需要你确认').first();
    if (await approval.count()) {
      const text = await approval.innerText();
      if (!approvalTexts.includes(text)) approvalTexts.push(text);
      // Only isolated fixture work and read-only network requests are authorized.
      if (/printenv|(?:API_KEY|MODEL_KEY)|git\s+(push|commit)|rm\s+-rf/.test(text)) {
        await approval.getByRole('button', { name: '拒绝', exact: true }).click();
      } else {
        await approval
          .getByRole('button', { name: '允许这一次', exact: true })
          .click({ timeout: 3000 })
          .catch(() => {});
      }
    }
    if ((await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle') break;
    await page.waitForTimeout(500);
  }
  const startup = await page.evaluate(() => window.evowork.getStartup());
  const task = [...startup.tasks]
    .filter((x) => !x.parentThreadId)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const history = await page.evaluate((id) => window.evowork.openTask({ threadId: id }), task.id);
  await save(info, 'execution', { item: item.id, task, history });
  await save(info, 'approvals', approvalTexts);
  if (item.kind === 'skill') {
    const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
    const outputs = readdirSync(workspace).filter(
      (name) =>
        ![
          '.git',
          '.evowork',
          '.agents',
          'node_modules',
          'index.html',
          'price.mjs',
          'worker.mjs',
        ].includes(name),
    );
    await save(info, 'delivered-files', outputs);
    for (const name of outputs)
      cpSync(join(workspace, name), info.outputPath('deliverables', name), { recursive: true });
  }
  await page.screenshot({ path: info.outputPath('result.png') });
  const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(JSON.parse);
  await save(info, 'wire', wire);
  expect(task.modelId).toMatch(/(?:xiaomi|private)\/mimo-v2\.6-flash$/);
  expect(history.turns.length).toBeGreaterThan(0);
  expect(
    history.turns.every((x) => x.status === 'completed'),
    JSON.stringify(history.turns),
  ).toBe(true);
  const answer = history.items
    .filter((x) => x.type === 'agentMessage')
    .map((x) => x.text)
    .join('\n');
  expect(answer.length).toBeGreaterThan(30);
  const requests = wire.filter((x) => x.type === 'request');
  expect(requests.length).toBeGreaterThan(0);
  expect(
    requests.every(
      (x) =>
        x.model === 'mimo-v2.6-flash' &&
        x.endpoint === 'https://api.xiaomimimo.com/v1/chat/completions',
    ),
  ).toBe(true);
  expect(wire.filter((x) => x.type === 'response').every((x) => x.status === 200)).toBe(true);
  expect(wire.filter((x) => x.type === 'transport-error')).toEqual([]);
  if (process.env.EVOWORK_UI_REQUIRE_NATIVE_ROLE_HINT === '1') {
    const eligible = requests.filter(
      (x) =>
        x.toolNames.includes('exec_command') &&
        x.toolNames.some((name) => name.startsWith('mcp__')),
    );
    expect(eligible.length).toBeGreaterThan(0);
    expect(
      eligible.every((x) => x.hasNativeRoleHint === true && x.hasUnavailableExecGuidance === false),
    ).toBe(true);
  }
  return { answer, history, home };
}

function fileSucceeded(call) {
  if (call.server !== 'workspace_files' || call.status !== 'completed' || call.error) return false;
  if (call.result?.structuredContent?.ok === true) return true;
  return (call.result?.content ?? []).some((part) => {
    try {
      return part.type === 'text' && JSON.parse(part.text).ok === true;
    } catch {
      return false;
    }
  });
}

function decodedObjects(call) {
  const roots = [call.result?.structuredContent];
  for (const part of call.result?.content ?? []) {
    if (part.type !== 'text') continue;
    try {
      roots.push(JSON.parse(part.text));
    } catch {
      roots.push({ text: part.text });
    }
  }
  const objects = [];
  const visit = (value) => {
    if (!value || typeof value !== 'object') return;
    objects.push(value);
    for (const child of Object.values(value)) visit(child);
  };
  roots.forEach(visit);
  return objects;
}

async function validateConnector(item, result, page, info) {
  const catalog = await page.evaluate(() => window.evowork.getCatalog());
  const connector = catalog.connectors.find((x) => x.id === item.id);
  await save(info, 'connector-status', connector);
  expect(connector.status, JSON.stringify(connector)).toBe('connected');
  expect(connector.toolCount).toBeGreaterThan(0);
  const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  const own = calls.filter((x) => x.server.replaceAll('-', '_') === item.id.replaceAll('-', '_'));
  const observed = {
    requestedTools: connectorCases[item.id].tools,
    actualTools: own.map((x) => x.tool),
    successfulCalls: own.filter((x) => x.status === 'completed' && !x.error).length,
  };
  const objects = own.flatMap(decodedObjects);
  const body = JSON.stringify(objects);
  if (item.id === 'efunds') {
    observed.validFundProfile = objects.some(
      (x) =>
        x.fund_code === '005827' &&
        x.modules?.baseInfo &&
        Object.keys(x.modules.baseInfo).length > 0,
    );
  } else if (item.id === 'oneaix-sea-rate-connector') {
    observed.shanghaiCodeFound = objects.some((x) => x.five_code === 'CNSHA');
    // 同一响应常同时提供 structuredContent 与 JSON 文本，只统计一份记录。
    const records = own
      .filter((x) => x.tool === 'fetch_sea_rate')
      .flatMap((call) => decodedObjects(call).find((x) => Array.isArray(x.records))?.records ?? []);
    observed.rateRecords = records.length;
    observed.usableRateRecords = records.filter(
      (x) =>
        (Number(x.oceanFreight) > 0 || Number(x.stdTotalCost) > 0) &&
        (x.currency || x.currencyOcean),
    ).length;
  } else if (item.id === 'xq-fund-data') {
    observed.hasFundCode = /(?:^|\D)\d{6}(?:\D|$)/.test(body);
    observed.hasFundDescription = /兴全|兴证全球|基金/.test(body);
  } else {
    const urls = [...new Set(body.match(/https?:\/\/[^\s"'<>\\]+/g) ?? [])];
    observed.sourceUrls = urls;
    observed.resultTitles = objects.flatMap((x) =>
      Object.entries(x)
        .filter(
          ([key, value]) =>
            /^(?:title|name|page_?title|article_?title|content_?title)$/i.test(key) &&
            typeof value === 'string' &&
            value.length > 2,
        )
        .map(([, value]) => value),
    );
    observed.hasResultContent =
      body.length > 100 &&
      /有赞|会员|商家/.test(body) &&
      (observed.resultTitles.length > 0 ||
        /\[[^\]]{3,}\]\(https?:\/\//.test(body) ||
        /标题[:：]/.test(body));
  }
  await save(info, 'connector-business-check', observed);
  for (const name of connectorCases[item.id].tools)
    expect(
      own.some((x) => x.tool === name),
      JSON.stringify(observed),
    ).toBe(true);
  expect(
    own.every((x) => x.status === 'completed' && !x.error),
    JSON.stringify(own),
  ).toBe(true);
  expect(objects.some((x) => x.isError === true)).toBe(false);
  expect(result.history.items.filter((x) => x.type === 'commandExecution')).toEqual([]);
  expect(
    calls.filter(
      (x) => !['next_actions', 'workspace_files'].includes(x.server) && !own.includes(x),
    ),
  ).toEqual([]);
  if (item.id === 'efunds') expect(observed.validFundProfile, body).toBe(true);
  if (item.id === 'oneaix-sea-rate-connector') {
    expect(observed.shanghaiCodeFound, body).toBe(true);
    expect(observed.usableRateRecords, body).toBeGreaterThan(0);
    const records = own
      .filter((x) => x.tool === 'fetch_sea_rate')
      .flatMap((call) => decodedObjects(call).find((x) => Array.isArray(x.records))?.records ?? []);
    const summaries = [...result.answer.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].flatMap(
      (block) => {
        try {
          return [JSON.parse(block[1])];
        } catch {
          return [];
        }
      },
    );
    const samples = summaries.find((x) => Array.isArray(x?.samples))?.samples;
    const fields = [
      'pol',
      'pod',
      'boxType',
      'shipCompany',
      'shipName',
      'voyage',
      'runDate',
      'createTime',
      'departureTime',
      'expireDate',
      'oceanFreight',
      'stdTotalCost',
      'currency',
      'currencyOcean',
    ];
    const expectedSamples = records.slice(0, 2).map((record, recordIndex) => ({
      recordIndex,
      ...Object.fromEntries(fields.map((field) => [field, record[field] ?? null])),
    }));
    await save(info, 'rate-record-correspondence', {
      samples: samples ?? null,
      expectedSamples,
      basis: '当前工具响应原始记录；不同字段必须在同一记录中同时匹配，不跨行独立找值',
    });
    expect(samples, '报价样例必须可逐条追溯到本次工具原始记录').toEqual(expectedSamples);
  }
  if (item.id === 'xq-fund-data') {
    expect(observed.hasFundCode, body).toBe(true);
    expect(observed.hasFundDescription, body).toBe(true);
  }
  if (item.id === 'youzan-content-search') {
    expect(observed.sourceUrls.length, body).toBeGreaterThan(0);
    expect(observed.hasResultContent, body).toBe(true);
  }
}

async function validateSkill(item, workspace, result, originalInput, info) {
  const definition = skillCases[item.id];
  const report = join(workspace, 'result.md');
  const receipt = join(workspace, 'result.json');
  const snapshot = {
    reportExists: existsSync(report),
    receiptExists: existsSync(receipt),
    inputUnchanged: readFileSync(join(workspace, 'input.json'), 'utf8') === originalInput,
  };
  if (snapshot.reportExists) snapshot.reportLength = readFileSync(report, 'utf8').length;
  if (snapshot.receiptExists) {
    try {
      snapshot.receipt = JSON.parse(readFileSync(receipt, 'utf8'));
    } catch (error) {
      snapshot.parseError = error.message;
    }
  }
  await save(info, 'business-check', { ...snapshot, expected: definition.expected });
  expect(snapshot.inputUnchanged, '合成输入必须保持原样').toBe(true);
  expect(snapshot.reportExists, '实际主交付 result.md').toBe(true);
  expect(snapshot.receiptExists, '实际结构化核对值 result.json').toBe(true);
  expect(snapshot.parseError).toBeUndefined();
  const text = readFileSync(report, 'utf8');
  expect(text.length).toBeGreaterThan(150);
  for (const value of definition.evidence) expect(text, value).toContain(value);
  for (const concept of definition.concepts) expect(text).toMatch(concept);
  for (const [key, expected] of Object.entries(definition.expected)) {
    let actual = snapshot.receipt[key];
    if (item.id === 'journal-entry-prep' && key === 'sourceIds' && Array.isArray(actual)) {
      const original = actual;
      actual = original.map(
        (id) =>
          definition.input.prepaid.find((row) => row.id === id || row.evidence === id)?.id ?? id,
      );
      await save(info, 'source-id-check', {
        original,
        resolvedRecordIds: actual,
        expectedRecordIds: expected,
      });
    }
    if (typeof expected === 'number') expect(actual, key).toBeCloseTo(expected, 6);
    else if (Array.isArray(expected))
      expect(Array.isArray(actual) ? [...actual].sort() : actual, key).toEqual(
        [...expected].sort(),
      );
    else expect(actual, key).toEqual(expected);
  }
  const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  const matches = (call) => {
    if (!fileSucceeded(call) || typeof call.arguments?.path !== 'string') return false;
    try {
      return realpathSync(resolve(workspace, call.arguments.path)) === realpathSync(report);
    } catch {
      return false;
    }
  };
  for (const tool of ['register_file', 'open_file'])
    expect(
      calls.some((call) => call.tool === tool && matches(call)),
      JSON.stringify(calls),
    ).toBe(true);
}

for (const item of index.items) {
  test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
    page.setDefaultTimeout(20_000);
    const record = await install(page, item, info);
    console.warn('installed', item.kind, item.id);
    if (item.kind === 'connector') {
      expect(connectorCases[item.id], '新增连接器必须有具体业务样例').toBeTruthy();
      await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
      await page.getByRole('button', { name: '新建任务', exact: true }).click();
      await startTaskInWorkspace(
        page,
        electronApp,
        `测试刚安装的 ${item.interface.displayName} 连接器：${connectorCases[item.id].task} 只能用该连接器的已公布工具，不用 shell/http 或其他连接器替代；不提交个人信息、不下单、不订阅、不修改外部系统。若不可用或无有效数据，请明确报告，不能把已连接等同于业务成功。完成本次查询后结束，不创建子任务。`,
      );
      const result = await finish(page, electronApp, info, item);
      await validateConnector(item, result, page, info);
      return;
    }
    if (item.kind === 'expert') {
      const scenario = expertCases[item.id];
      expect(scenario, '新增专家必须有角色相关样例').toBeTruthy();
      await page.getByRole('tab', { name: /我的已装/ }).click();
      await page.getByRole('searchbox', { name: '搜索专家' }).fill(item.interface.displayName);
      await page
        .getByRole('button', { name: `查看详情 · ${item.interface.displayName}`, exact: true })
        .click();
      expect(record.instructions?.length).toBeGreaterThan(100);
      await page.getByRole('button', { name: '直接对话', exact: true }).click();
      await page
        .getByLabel('需求输入')
        .fill(
          `先复述当前角色的名称，再以该角色完成以下任务：${scenario.task}\n输入证据：${expertBrief}\n仅中文对话答复，不保存文件、不调用工具、不联网、不写外部系统、不创建子任务。引用相关证据 ID，区分已知事实、建议与缺失信息。给一个可验收的下一步，完成本次最小答复后结束。`,
        );
      await page.getByRole('button', { name: '发送', exact: true }).click();
      console.warn('sent expert', item.id);
      const result = await finish(page, electronApp, info, item);
      const names = expertRoleNames(record);
      const roleNamePresent = names.some((name) => result.answer.includes(name));
      await save(info, 'expert-business-check', {
        expectedRoleNames: names,
        requiredEvidence: scenario.evidence,
        roleNamePresent,
        relevantTermsPresent: scenario.terms.test(result.answer),
      });
      expect(roleNamePresent, JSON.stringify(names)).toBe(true);
      expect(result.answer).toContain(scenario.evidence);
      expect(result.answer).toMatch(scenario.terms);
      if (item.id === 'ai-engineer') {
        const blocks = [...result.answer.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
        const summaries = blocks.flatMap((block) => {
          try {
            return [JSON.parse(block[1])];
          } catch {
            return [];
          }
        });
        const summary = summaries.find(
          (value) => value?.categoryCounts && typeof value.totalSamples === 'number',
        );
        await save(info, 'expert-count-check', {
          summary: summary ?? null,
          expectedCategories: ['正确回答', '错误引用', '资料缺失'],
          expectedPerCategory: 4,
          narrativeCategoryMentions: [
            ...result.answer.matchAll(/([一二三四五六七八九十\d]+)\s*类/g),
          ].map((match) => match[0]),
        });
        expect(summary, '数量摘要必须可核对').toBeTruthy();
        expect(Object.keys(summary.categoryCounts).sort()).toEqual(
          ['正确回答', '错误引用', '资料缺失'].sort(),
        );
        const amounts = Object.values(summary.categoryCounts);
        expect(amounts).toEqual([4, 4, 4]);
        expect(summary.categoryCount).toBe(amounts.length);
        expect(summary.totalSamples).toBe(amounts.reduce((sum, count) => sum + count, 0));
      }
      expect(
        result.history.items.filter(
          (x) =>
            x.type === 'commandExecution' ||
            (x.type === 'mcpToolCall' && x.server !== 'next_actions'),
        ),
      ).toEqual([]);
      return;
    }
    const definition = skillCases[item.id];
    expect(definition, '新增技能必须有业务夹具').toBeTruthy();
    const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
    const input = JSON.stringify(definition.input, null, 2) + '\n';
    writeFileSync(join(workspace, 'input.json'), input);
    await save(info, 'provided-input', definition.input);
    await page.getByRole('button', { name: '新建任务', exact: true }).click();
    await page.getByRole('button', { name: '选择项目' }).click();
    await page.getByRole('menuitem', { name: /^UI/ }).click();
    await page.getByLabel('需求输入').fill(`/${item.id}`);
    await page.getByRole('option', { name: new RegExp(item.id) }).click();
    await save(
      info,
      'composer-context',
      await page.evaluate(() => window.evowork.getComposerContext({ forceReload: true })),
    );
    await page
      .getByLabel('需求输入')
      .fill(
        `/${item.id} 这是隔离项目中的合成功能测试。读取当前目录 input.json，按技能完成以下小任务：${definition.task}\n将可阅读的主报告保存为当前目录 result.md，另保存合法 JSON 到 result.json，使用上述字段名。保留来源 ID、期间/单位及未知项，不能改写 input.json，不把示例当真实数据。只读写当前项目，不联网、不读取凭据/完整环境、不实际记账、不发消息、不提交 Git、不写外部系统、不创建子任务。不需要采访，已有信息足够先完成草稿。直接使用当前公布的原生文件登记和打开工具交付 result.md；result.json 作为本地配套保留。完成本次最小交付后结束。`,
      );
    await page.getByRole('button', { name: '发送', exact: true }).click();
    console.warn('sent skill', item.id);
    const result = await finish(page, electronApp, info, item);
    await validateSkill(item, workspace, result, input, info);
  });
}
