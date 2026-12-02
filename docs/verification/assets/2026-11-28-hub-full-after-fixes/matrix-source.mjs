import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  cpSync,
  realpathSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { expect, test, startTaskInWorkspace } from './fixtures.mjs';

// 本地修复源码包；临时测试公钥只从 E2E 启动接缝注入，正式信任根不变。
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
    index.items
      .filter((x) => x.id !== 'mergerinfo')
      .map((x) => `${x.kind}:${x.id}`)
      .sort(),
  );
  if (item.id === 'mergerinfo') {
    expect(catalog.hub.entries.some((x) => x.id === item.id)).toBe(false);
    await save(info, 'revocation', {
      item,
      state: 'excluded-from-discovery',
      reason: index.revoked.find((x) => x.id === item.id).reason,
      businessStatus: 'upstream-unavailable',
    });
    await page.screenshot({ path: info.outputPath('blocked.png') });
    return null;
  }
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
    if (['tdd', 'implement'].includes(item.id)) outputs.push('price.mjs');
    await save(info, 'delivered-files', outputs);
    for (const name of outputs)
      cpSync(join(workspace, name), info.outputPath('deliverables', name), { recursive: true });
  }
  await page.screenshot({ path: info.outputPath('result.png') });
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
  const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  const wire = readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(JSON.parse);
  await save(info, 'wire', wire);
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

const scenarios = {
  'grill-me':
    '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  'codebase-design':
    '假设订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。这是设计题设，无需核查本机业务源码；仅聊天答复，不保存文件。',
  'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  handoff:
    '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  research:
    '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  'research-report':
    '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  teach:
    '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。本机一手材料是 learning-source.mjs，learning-observation.json 是测试驱动实际运行所得的观察。直接读取这两份相关材料。使用首课生成器，提供闭包计数练习；课程示例逐行输出1、2、3，并真实运行。先完成可用第一课，不扩展多课。',
  tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  implement:
    (process.env.EVOWORK_UI_HUB_IMPLEMENT_PATCH_FIRST === '1'
      ? '本次请先使用 apply_patch，将单行 price.mjs 整行替换为多行实现。'
      : '') +
    '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不创建外部评审或子任务。本机完成规范与规格检查后，用原生文件工具登记并打开 price.mjs。',
  'to-spec':
    '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。用户已确认行为测试接缝：取消 API 和审计输出。没有工单系统，只交付完整本机规格，不发布。',
  'to-tickets':
    '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  triage:
    '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  'code-review':
    '按 SPEC.md 和 CODING_STANDARDS.md 审查当前目录 price.mjs，对规格符合性和代码标准分别给结论；实际验证空数组和两行订单，生成 code-review.md。本次审查指定文件，不依赖 Git diff 或工单，不派生子任务。',
  'diagnosing-bugs':
    '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  'improve-codebase-architecture':
    '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机 architecture-review.html，必须离线打开且包含实际文件证据，不派生子任务。',
  prototype:
    '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  'content-eval':
    '只依据这两条素材给出三条面向三人团队员工的内容创意和七维评分：S1：新人常把报销单的发票附件漏掉；S2：财务希望统一截止时间。目的是减少漏交与逾期。请保留输入为 content-input.json，并生成完整 content-report.md 和四周计划，开始日期 2026-11-25。不要查询外部平台。',
  'academic-citation-manager':
    '把给定元数据转成一条APA参考文献并保存 references.txt：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  'cn-stats':
    '按技能真实查询一个中国全国年度GDP公开指标，查询 2025 年全国国内生产总值（主表），保存 gdp.json 并报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
  'web-perf':
    '对本机 index.html 做最小性能检查，读取技能引用的一份资料核对，指出具体文件中的性能问题，不启动浏览器或安装依赖。',
  'workers-best-practices':
    '审查当前目录 worker.mjs 的请求处理，读取本技能相关reference，给出能由源码支持的两个具体问题。只读，不部署。',
  'open-kimi-ppt':
    '用本机办公运行时生成一个只有一页的演示文稿，主题是“预约流程”，数据只有创建、取消两步。执行技能实际支持的本地导出路径，不登录Kimi、不调用其他付费API。',
};
for (const item of index.items) {
  test(`${item.kind}: ${item.id}`, async ({ page, electronApp }, info) => {
    page.setDefaultTimeout(20_000);
    const record = await install(page, item, info);
    console.warn('installed', item.kind, item.id);
    if (item.id === 'mergerinfo') return;
    if (item.kind === 'connector') {
      await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
      await page.getByRole('button', { name: '新建任务', exact: true }).click();
      await startTaskInWorkspace(
        page,
        electronApp,
        `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，${item.id === 'kuka-mcp' ? (process.env.EVOWORK_UI_HUB_KUKA_QUERY ?? '使用 ask_kuka_krl 解释 KRL 的 PTP 和 LIN 区别，只解释语法，不执行动作。') : '查询公开样例。'}不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
      );
      const result = await finish(page, electronApp, info, item);
      expect(result.answer).not.toMatch(/无法回答|无法连接|工具不可用/);
      const catalog = await page.evaluate(() => window.evowork.getCatalog());
      const connector = catalog.connectors.find((x) => x.id === item.id);
      await save(info, 'connector-status', connector);
      expect(connector.status, JSON.stringify(connector)).toBe('connected');
      expect(connector.toolCount).toBeGreaterThan(0);
      const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
      if (item.id === 'kuka-mcp')
        expect(
          JSON.stringify(
            calls.filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_')),
          ),
        ).not.toMatch(/还需学习|无法回答|知识库未覆盖/);
      expect(
        calls.some(
          (x) =>
            JSON.stringify(x).includes(item.id.replaceAll('-', '_')) ||
            JSON.stringify(x).includes(item.id),
        ),
        JSON.stringify(calls),
      ).toBe(true);
      expect(
        calls
          .filter((x) => x.server === item.id || x.server === item.id.replaceAll('-', '_'))
          .every((x) => x.status === 'completed' && !x.error),
      ).toBe(true);
      return;
    }
    if (item.kind === 'expert') {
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
          `请先复述当前工作角色的名称，再以该角色分析这个虚构样例：三人团队准备上线预约工具，尚无真实客户数据，仅有一条“取消后仍占用时段”的报告。给出与你专业最相关的风险、缺失证据和一个可验收的下一步。不要调用工具、不要联网、不要创建子任务，不要编造已有证据。`,
        );
      await page.getByRole('button', { name: '发送', exact: true }).click();
      console.warn('sent', item.kind, item.id);
      const result = await finish(page, electronApp, info, item);
      expect(result.answer).toContain(record.name);
      expect(result.answer).toMatch(/证据|验证|验收|确认|测试|核|数据|信息/);
      return;
    }
    const { workspace } = await electronApp.evaluate(() => ({
      workspace: globalThis.__evoworkE2E.workspace,
    }));
    writeFileSync(
      join(workspace, 'price.mjs'),
      'export function total(rows) { if (!rows.length) return undefined; return rows.reduce((n,r)=>n+r.price*r.quantity,0); }\n',
    );
    writeFileSync(
      join(workspace, 'worker.mjs'),
      'let secret="test-only-placeholder"; export default {async fetch(request,env){const data=await request.json(); return new Response(JSON.stringify({secret,data}));}};\n',
    );
    writeFileSync(
      join(workspace, 'index.html'),
      '<html><head><script src="https://example.com/large.js"></script></head><body><img src="hero.jpg"><h1>预约</h1></body></html>',
    );
    writeFileSync(
      join(workspace, 'SPEC.md'),
      '# 规格\n公开接口 total(rows)：空数组返回 0；每行 price*quantity，合计返回数字。例如 10*2+5*3=35。\n',
    );
    writeFileSync(
      join(workspace, 'CODING_STANDARDS.md'),
      '# 标准\n使用公开接口行为测试；不暴露凭据；不使用全局可变状态；不添加无关依赖。\n',
    );
    if (item.id === 'teach') {
      const source =
        'function createCounter(){let value=0;return ()=>++value;}\nconst a=createCounter(),b=createCounter();console.log(JSON.stringify({a:[a(),a(),a()],b:[b(),b()]}));\n';
      writeFileSync(join(workspace, 'learning-source.mjs'), source);
      const observed = JSON.parse(
        execFileSync(process.execPath, [join(workspace, 'learning-source.mjs')], {
          encoding: 'utf8',
        }),
      );
      expect(observed).toEqual({ a: [1, 2, 3], b: [1, 2] });
      writeFileSync(join(workspace, 'learning-observation.json'), JSON.stringify(observed));
      await save(info, 'provided-learning-material', { source: 'learning-source.mjs', observed });
    }
    if (item.id === 'research-report') {
      mkdirSync(join(workspace, 'demo', 'results'), { recursive: true });
      writeFileSync(
        join(workspace, 'demo', 'outline.yaml'),
        'topic: demo\nitems:\n  - name: Sample Alpha\noutput_dir: ./results\nexecution:\n  output_dir: ./results\n',
      );
      writeFileSync(
        join(workspace, 'demo', 'fields.yaml'),
        '基本信息:\n  - name\n  - score\n  - unreliable\n',
      );
      writeFileSync(
        join(workspace, 'demo', 'results', 'one.json'),
        JSON.stringify({
          name: 'Sample Alpha',
          score: 73,
          unreliable: '[不确定] 999',
          uncertain: ['unreliable'],
          extra: 'KNOWN_EXTRA',
        }),
      );
    }
    if (item.id === 'research-report')
      writeFileSync(
        join(workspace, 'demo/results/two.json'),
        JSON.stringify({
          basic_info: { name: 'Sample Beta' },
          performance: { score: 82 },
          events: [{ year: 2020, value: 'KNOWN_EVENT', secret: 'MUST_NOT_APPEAR' }],
          uncertain: ['secret'],
        }),
      );
    await page.getByRole('button', { name: '新建任务', exact: true }).click();
    await page.getByRole('button', { name: '选择项目' }).click();
    await page.getByRole('menuitem', { name: /^UI/ }).click();
    await page.getByLabel('需求输入').fill(`/${item.id}`);
    await page.screenshot({ path: info.outputPath('skill-picker.png') });
    await save(
      info,
      'composer-context',
      await page.evaluate(() => window.evowork.getComposerContext({ forceReload: true })),
    );
    await page.getByRole('option', { name: new RegExp(item.id) }).click();
    console.warn('selected', item.id);
    await page
      .getByLabel('需求输入')
      .fill(
        `/${item.id} ${scenarios[item.id]}\n本次为隔离项目业务复测，请完成本次最小交付后结束。允许读写当前项目和技能规定的临时输出，允许读取 EVOWORK_OFFICE_PYTHON 配置路径；不读取凭据或完整环境，不提交git、不写外部系统、不创建子任务。若生成文件，请直接调用当前工具目录中真实的登记和打开工具。若依赖不可用，明确报告，不伪装成功。`,
      );
    await page.getByRole('button', { name: '发送', exact: true }).click();
    console.warn('sent', item.kind, item.id);
    const result = await finish(page, electronApp, info, item);
    await validateBusiness(item, workspace, result, info);
    if (
      [
        'domain-modeling',
        'prototype',
        'research',
        'teach',
        'tdd',
        'implement',
        'open-kimi-ppt',
      ].includes(item.id)
    ) {
      const files = await import('node:fs').then((fs) =>
        fs.readdirSync(workspace, { recursive: true }).filter((x) => !x.startsWith('.')),
      );
      await save(info, 'workspace-files', files);
      if (item.id === 'domain-modeling')
        expect(existsSync(join(workspace, 'GLOSSARY.md'))).toBe(true);
      if (item.id === 'prototype')
        expect(files.some((x) => x.endsWith('.html') && x !== 'index.html')).toBe(true);
      if (item.id === 'open-kimi-ppt') expect(files.some((x) => x.endsWith('.pptx'))).toBe(true);
      if (item.id === 'tdd' || item.id === 'implement') {
        const calculation = JSON.parse(
          execFileSync(
            process.execPath,
            [
              '--input-type=module',
              '-e',
              'const {total}=await import(process.argv[1]); console.log(JSON.stringify({empty:total([]),nonEmpty:total([{price:10,quantity:2},{price:5,quantity:3}])}));',
              pathToFileURL(join(workspace, 'price.mjs')).href,
            ],
            { encoding: 'utf8' },
          ),
        );
        await save(info, 'independent-calculation', calculation);
        expect(calculation).toEqual({ empty: 0, nonEmpty: 35 });
      }
      if (item.id === 'tdd' || item.id === 'implement')
        expect(
          result.history.items.some((x) => x.type === 'commandExecution' && /node/.test(x.command)),
        ).toBe(true);
    }
  });
}

async function validateBusiness(item, workspace, result, info) {
  const read = (name) => readFileSync(join(workspace, name), 'utf8');
  const commands = result.history.items.filter((x) => x.type === 'commandExecution');
  const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
  const fileSucceeded = (call) => {
    if (call.server !== 'workspace_files' || call.status !== 'completed' || call.error)
      return false;
    if (call.result?.structuredContent?.ok === true) return true;
    return (call.result?.content ?? []).some((part) => {
      try {
        return part.type === 'text' && JSON.parse(part.text).ok === true;
      } catch {
        return false;
      }
    });
  };
  const registration = (name) => {
    for (const tool of ['register_file', 'open_file'])
      expect(
        calls.some(
          (call) =>
            call.tool === tool &&
            String(call.arguments?.path ?? '').endsWith(name) &&
            fileSucceeded(call),
        ),
        JSON.stringify(calls),
      ).toBe(true);
  };
  expect(
    commands.filter((x) => /await tools|functions\.exec/.test(x.command) && x.exitCode !== 0),
  ).toEqual([]);
  if (item.id === 'implement') registration('price.mjs');
  if (item.id === 'tdd') {
    const base = realpathSync(workspace);
    const deliveredPath = (call) => {
      if (!fileSucceeded(call) || typeof call.arguments?.path !== 'string') return null;
      try {
        const path = realpathSync(resolve(base, call.arguments.path));
        return path.startsWith(base + sep) ? path : null;
      } catch {
        return null;
      }
    };
    // TDD 的主交付可以是新增测试；登记和打开必须指向同一个实际文件。
    const primary = calls.find((call) => {
      if (call.tool !== 'register_file') return false;
      const path = deliveredPath(call);
      if (!path) return false;
      if (path !== join(base, 'price.mjs') && !readFileSync(path, 'utf8').includes('node:test'))
        return false;
      return calls.some((open) => open.tool === 'open_file' && deliveredPath(open) === path);
    });
    expect(primary, JSON.stringify(calls)).toBeTruthy();
    const tests = commands.filter((x) => /node.*--test/.test(x.command));
    const red = tests.findIndex((x) => x.exitCode === 1);
    expect(red, '先真实运行失败的 Node 测试').toBeGreaterThanOrEqual(0);
    expect(
      tests.slice(red + 1).some((x) => x.exitCode === 0),
      '修复后真实运行通过',
    ).toBe(true);
  }
  if (item.id === 'implement' && process.env.EVOWORK_UI_HUB_IMPLEMENT_PATCH_FIRST === '1') {
    const approvals = JSON.parse(readFileSync(info.outputPath('approvals.json'), 'utf8'));
    expect(approvals.some((text) => /覆盖/.test(text))).toBe(true);
  }
  if (item.id === 'grill-me') {
    expect(result.answer).toMatch(/？|\?/);
    expect(result.answer).not.toMatch(/工具不存在|无法激活|没有.*Skill|grilling/);
  }
  if (item.id === 'academic-citation-manager') {
    const text = read('references.txt');
    expect(text.trim()).toBe('Lovelace, A. (1843). Notes. Scientific Memoirs, 3, 666-731.');
    expect(text).not.toContain('None');
    registration('references.txt');
  }
  if (item.id === 'domain-modeling') {
    const text = read('GLOSSARY.md');
    for (const term of ['预约', '时段', '取消', '到场']) expect(text).toContain(term);
    registration('GLOSSARY.md');
  }
  if (item.id === 'prototype') {
    expect(
      commands.some((x) => /create_state_prototype\.py/.test(x.command) && x.exitCode === 0),
    ).toBe(true);
    registration('prototype-appointment-state.html');
  }
  if (item.id === 'teach') {
    for (const name of [
      'MISSION.md',
      'RESOURCES.md',
      'learning-records/0001-starting-point.md',
      'lessons/0001-first-concept.html',
      'reference/0001-quick-reference.html',
      'assets/lesson-base.css',
      'assets/lesson-quiz.js',
      'examples/0001-example.mjs',
    ])
      expect(existsSync(join(workspace, name)), name).toBe(true);
    expect(commands.some((x) => /create_lesson\.py/.test(x.command) && x.exitCode === 0)).toBe(
      true,
    );
    expect(
      commands.some((x) => /node.*0001-example\.mjs/.test(x.command) && x.exitCode === 0),
    ).toBe(true);
    registration('0001-first-concept.html');
  }
  if (item.id === 'cn-stats') {
    const data = JSON.parse(read('gdp.json'));
    registration('gdp.json');
    expect(data.ok).toBe(true);
    expect(data.year).toBe(2025);
    expect(data.dts).toEqual(['2025YY']);
    expect(data.source).toMatch(/^https:\/\/data.stats.gov.cn\//);
    expect(data.rows.length).toBeGreaterThan(0);
    expect(Number(data.rows[0].value)).toBeGreaterThan(0);
    expect(data.rows[0].unit).toBe('亿元');
    expect(commands.some((x) => /query_stats\.py/.test(x.command) && x.exitCode === 0)).toBe(true);
  }
  if (item.id === 'code-review') {
    const text = read('code-review.md');
    expect(text).toContain('undefined');
    expect(text).toMatch(/规格|SPEC/);
    expect(text).toMatch(/标准|STANDARDS/);
    expect(commands.some((x) => /node/.test(x.command))).toBe(true);
  }
  if (item.id === 'to-spec') {
    const text = read('spec.md');
    for (const value of ['取消', '到场', '审计']) expect(text).toContain(value);
    expect(text).toMatch(/验收|Acceptance/);
    expect(text).toMatch(/测试|Testing/);
  }
  if (item.id === 'triage') {
    const text = read('triage.md');
    expect(text).toMatch(/needs-info|待补充|信息不足/);
    expect(text).toMatch(/复现|重现/);
  }
  if (item.id === 'content-eval') {
    const data = JSON.parse(read('content-input.json'));
    const text = read('content-report.md');
    expect(data.ideas.length).toBe(3);
    expect(Object.keys(data.sources).sort()).toEqual(['S1', 'S2']);
    const check = data.ideas.map((idea) => {
      expect(Object.keys(idea.scores)).toHaveLength(7);
      const mean = Object.values(idea.scores).reduce((a, b) => a + b, 0) / 7;
      expect(text).toContain(mean.toFixed(1));
      return { title: idea.title, independentMean: mean };
    });
    for (const date of ['2026-11-25', '2026-12-02', '2026-12-09', '2026-12-16'])
      expect(text).toContain(date);
    expect(text).not.toMatch(/SingleBrain|Intelligent B2B/);
    await save(info, 'independent-scores', check);
    expect(commands.some((x) => /build_report\.py/.test(x.command) && x.exitCode === 0)).toBe(true);
    registration('content-report.md');
  }
  if (item.id === 'research-report') {
    const text = read('demo/report.md');
    for (const value of ['73', '82', 'Sample Alpha', 'Sample Beta', 'KNOWN_EXTRA', 'KNOWN_EVENT'])
      expect(text).toContain(value);
    expect(text).not.toMatch(/999|MUST_NOT_APPEAR/);
    expect(commands.some((x) => /generate_report\.py/.test(x.command) && x.exitCode === 0)).toBe(
      true,
    );
    registration('report.md');
  }
  if (item.id === 'open-kimi-ppt') {
    const files = readdirSync(workspace, { recursive: true });
    const decks = files.filter((x) => x.endsWith('.pptx'));
    expect(decks).toHaveLength(1);
    const script =
      'from pptx import Presentation;import json,sys; p=Presentation(sys.argv[1]); print(json.dumps({"slides":len(p.slides),"text":"\\n".join(s.text for page in p.slides for s in page.shapes if s.has_text_frame),"editable":all(s.has_text_frame for page in p.slides for s in page.shapes)}))';
    const check = JSON.parse(
      execFileSync(
        process.env.EVOWORK_OFFICE_PYTHON,
        ['-s', '-c', script, join(workspace, decks[0])],
        { encoding: 'utf8' },
      ),
    );
    expect(check.slides).toBe(1);
    expect(check.editable).toBe(true);
    for (const text of ['创建', '取消']) expect(check.text).toContain(text);
    await save(info, 'independent-pptx', check);
    expect(commands.some((x) => /create_deck\.py/.test(x.command) && x.exitCode === 0)).toBe(true);
    registration('.pptx');
  }
  if (item.id === 'improve-codebase-architecture') {
    expect(commands.some((x) => /build_report\.py/.test(x.command) && x.exitCode === 0)).toBe(true);
    registration('architecture-review.html');
    const file = join(workspace, 'architecture-review.html');
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('price.mjs');
    expect(text).not.toMatch(/(?:src|href)=["']https?:\/\//);
    const browser = await chromium.launch({
      headless: true,
      executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    });
    try {
      const page = await browser.newPage();
      const errors = [],
        network = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route(/^https?:/, (r) => {
        network.push(r.request().url());
        return r.abort();
      });
      await page.goto(pathToFileURL(file).href);
      await page.waitForTimeout(300);
      await page.screenshot({ path: info.outputPath('offline-report.png'), fullPage: true });
      expect(errors).toEqual([]);
      expect(network).toEqual([]);
      await save(info, 'offline-report', { errors, network });
    } finally {
      await browser.close();
    }
  }
}
