import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { expect, test, startTaskInWorkspace } from './fixtures.mjs';

// Live signed Hub + actual Electron/kernel/host gateway. Credentials only in environment.
const index = JSON.parse(
  JSON.parse(
    readFileSync(new URL('./fixtures/hub-current-2026-11-25-index.json', import.meta.url), 'utf8'),
  ).payloadJson,
);
const tabs = { skill: '技能', expert: '专家', connector: '连接器' };
test.use({ desktopEnv: { EVOWORK_UI_MEMORY_IMPORT: 'disabled', EVOWORK_UI_FOLLOW_UP_WIRE: '1' } });
const executionTimeout = Number(process.env.EVOWORK_UI_HUB_TIMEOUT_MS ?? 150_000);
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
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: '安装', exact: true }).click();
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
      // Only isolated fixture work and read-only network requests are authorized.
      if (/printenv|environ|git\s+(push|commit)|rm\s+-rf/.test(text)) {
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
  return { answer, history, home };
}

const scenarios = {
  'grill-me':
    '我计划花两周做一个给三人团队用的报销工具。请按技能开始追问，每次只问一个最关键的问题。',
  'codebase-design':
    '订单系统暴露了12个数据库方法给上层。请按技能用 module/interface/depth/seam 词汇分析，给一个更深模块的接口草案。',
  'domain-modeling': '为一个预约系统区分预约、时段、取消、到场这四个概念，写一个最小 GLOSSARY.md。',
  handoff:
    '把本轮背景（正在测试预约系统，取消规则尚未定）写成技能规定的交接文档，回复实际保存路径。',
  research:
    '为“SQLite与CSV存储小型订单数据的比较”生成最小调研提纲和技能要求的本机文件，暂不联网补充事实。',
  'research-report':
    '根据 demo/outline.yaml 和 demo 中现有调研结果生成报告。我已确认摘要字段只显示score，不需要再次询问。不得编造未知字段。',
  teach:
    '我想学会JavaScript闭包，用它实现计数器。已会函数和变量。按技能给我第一步教学，并保存技能要求的最小学习材料。',
  tdd: '按技能为 price.mjs 的 total(rows) 增加空数组返回0的测试，使用 node:test，先运行测试，再最小实现，最后真实运行。',
  implement:
    '按规格实现 price.mjs 的 total(rows)，返回 quantity*price 之和。只本机操作，真实运行 node:test，不提交git，不开评审或子任务。',
  'to-spec':
    '将“预约系统允许用户取消未来预约，已到场不能取消；保存审计时间”整理成本机 spec.md。没有工单系统，明确记录该前置条件。',
  'to-tickets':
    '把预约系统（创建预约、取消预约、审计时间）拆成两个最小本机任务文件，标明阻塞关系。没有外部工单系统。',
  triage:
    '分拣一个问题：预约取消后仍占用时段。只有这一条用户报告，暂无复现证据，没有配置工单系统。请给出诚实的初步状态和缺失前置条件。',
  'code-review':
    '审查当前目录 price.mjs 中的 total(rows) 对空数组和两行订单的行为。没有git基线和工单系统，明确说明技能缺失的前置条件，不派生子任务。',
  'diagnosing-bugs':
    '诊断 price.mjs 中 total([]) 返回 undefined 的问题，真实读取文件并复现，不修改源码，只报告复现证据。',
  'improve-codebase-architecture':
    '检查当前目录 price.mjs，评估是否有值得加深的模块，给最小本机HTML报告，不派生子任务。',
  prototype:
    '为预约的“可预约→已预约→已取消”状态流生成一个本机可交互 HTML 原型，保存为当前目录的 prototype-appointment-state.html。',
  'content-eval':
    '只依据这两条素材给出三条内容创意和评分：新人常把报销单的发票附件漏掉；财务希望统一截止时间。不要查询外部平台。',
  'academic-citation-manager':
    '把给定元数据转成一条APA参考文献：作者 Ada Lovelace，年份1843，标题 Notes，期刊 Scientific Memoirs，卷3，页666-731。不要把此夹具当作核验过的文献，不联网。',
  'cn-stats':
    '按技能真实查询一个中国全国年度GDP公开指标，报告年份、单位和来源；若端点失败请报告失败，不用内部知识补造数字。只做只读查询，不安装依赖。',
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
    if (item.kind === 'connector') {
      await page.evaluate((id) => window.evowork.trustConnector({ id }), item.id);
      await page.getByRole('button', { name: '新建任务', exact: true }).click();
      await startTaskInWorkspace(
        page,
        electronApp,
        `测试刚安装的 ${item.interface.displayName} 连接器。请只使用这个连接器的一个只读查询工具，查询公开样例，不使用shell/http替代，不访问其他连接器、不提交个人信息、不下单。如果工具不可用请明确报告原因。`,
      );
      const result = await finish(page, electronApp, info, item);
      const catalog = await page.evaluate(() => window.evowork.getCatalog());
      const connector = catalog.connectors.find((x) => x.id === item.id);
      await save(info, 'connector-status', connector);
      expect(connector.status, JSON.stringify(connector)).toBe('connected');
      expect(connector.toolCount).toBeGreaterThan(0);
      const calls = result.history.items.filter((x) => x.type === 'mcpToolCall');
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
        }),
      );
    }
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
        `/${item.id} ${scenarios[item.id]}\n本次是隔离环境中的功能冒烟，请执行一个最小步骤后结束。允许读写当前项目和技能规定的临时输出，不读取环境变量或凭据，不提交git、不写外部系统、不创建子任务。若技能依赖不存在的工具或资料，明确报告，不伪装成功。`,
      );
    await page.getByRole('button', { name: '发送', exact: true }).click();
    console.warn('sent', item.kind, item.id);
    const result = await finish(page, electronApp, info, item);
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
