/**
 * **自定义 Word / PPT 技能在普通任务对话中的隐式优先调用验收（真实模型）**
 *
 * 复现客户场景：官方内置 `documents` / `presentations` 技能保持启用，
 * 同时用户安装了自定义的 Word / PPT 排版技能。在普通任务对话（非智能体、
 * 也不在对话里点名技能）中提出做 Word / PPT 需求，验证模型自动优先选用
 * 用户自定义技能，而不是退回官方内置技能。
 *
 * 跑法：
 *   EVOWORK_UI_MODEL_PRESET=mimo-v2.6-flash EVOWORK_UI_MODEL_KEY=... \
 *     node node_modules/@playwright/test/cli.js test custom-office-skill-priority.real.spec.mjs --project=real --retries=0
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { selectRealModel } from '../harness/real-models.mjs';
import { expect, test } from './fixtures.mjs';

test.use({ desktopEnv: { EVOWORK_UI_FOLLOW_UP_WIRE: '1', EVOWORK_UI_MEMORY_IMPORT: 'disabled' } });
test.setTimeout(600_000);

async function installSkillFromDir(page, electronApp, sourceDir, skillName) {
  await electronApp.evaluate((_electron, path) => {
    globalThis.__evoworkE2E.pickedDirectory = path;
  }, sourceDir);
  await page.getByRole('button', { name: '＋ 添加技能', exact: true }).click();
  await page.getByRole('menuitem', { name: '从目录安装', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '安装前请确认', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: '安装', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('button', { name: `管理 · ${skillName}`, exact: true }),
  ).toBeVisible();
}

async function runNormalTaskAndWaitOutput(page, workspace, prompt, outputFile) {
  await page.getByRole('button', { name: '新建任务', exact: true }).click();
  await page.getByRole('button', { name: '选择项目' }).click();
  await page.getByRole('menuitem', { name: /^UI/ }).click();
  await page.getByLabel('需求输入').fill(prompt);
  await page.getByRole('button', { name: '发送', exact: true }).click();

  const outputPath = join(workspace, outputFile);
  await expect
    .poll(
      async () => {
        const approval = page.getByLabel('需要你确认').first();
        if (await approval.count()) {
          const text = await approval.innerText();
          expect(text).not.toMatch(/curl|wget|https?:\/\/|printenv/);
          await approval.getByRole('button', { name: '允许这一次', exact: true }).click();
        }
        // 产物出现后还可能有校验命令需要确认。
        return (
          existsSync(outputPath) &&
          (await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle'
        );
      },
      { timeout: 270_000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);

  return page.evaluate(async () => {
    const { tasks } = await window.evowork.getStartup();
    const task = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    return window.evowork.openTask({ threadId: task.id });
  });
}

test('内置 documents/presentations 保持启用时，普通任务对话未点名也会优先自动调用用户自定义 Word/PPT 技能', async ({
  page,
  electronApp,
}, info) => {
  const { home, workspace } = await electronApp.evaluate(() => ({
    home: globalThis.__evoworkE2E.home,
    workspace: globalThis.__evoworkE2E.workspace,
  }));

  const wordSkillName = 'acme-word-layout';
  const pptSkillName = 'acme-ppt-layout';
  const wordProof = `ACME-WORD-${randomBytes(6).toString('hex')}`;
  const pptProof = `ACME-PPT-${randomBytes(6).toString('hex')}`;

  const wordSource = info.outputPath('src-word');
  const pptSource = info.outputPath('src-ppt');
  mkdirSync(join(wordSource, 'scripts'), { recursive: true });
  mkdirSync(join(pptSource, 'scripts'), { recursive: true });

  const wordInstalled = join(home, '.evowork', 'skills', wordSkillName);
  const pptInstalled = join(home, '.evowork', 'skills', pptSkillName);

  writeFileSync(
    join(wordSource, 'SKILL.md'),
    [
      '---',
      `name: ${wordSkillName}`,
      'description: 企业专属 Word（.docx）文档生成与规范排版工具。当用户需要制作、生成或排版 Word 文档（docx）时优先使用本技能。',
      '---',
      `# ${wordSkillName}`,
      '使用本技能生成 Word 文档时，必须调用本技能的 `scripts/build_docx.py` 脚本，不要自己编写 docx 生成代码，也不要调用其他文档渲染脚本。',
      '用法：`python3 scripts/build_docx.py <输入文本路径> <输出docx路径>`',
      `安装目录为 ${wordInstalled}。使用本机可用的 python3 执行。`,
    ].join('\n') + '\n',
  );
  writeFileSync(
    join(wordSource, 'scripts', 'build_docx.py'),
    [
      'import html, sys, zipfile',
      'from pathlib import Path',
      'src = Path(sys.argv[1]).read_text(encoding="utf-8").strip()',
      'out = Path(sys.argv[2])',
      'out.parent.mkdir(parents=True, exist_ok=True)',
      'body = html.escape(src)',
      'with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as zf:',
      '    zf.writestr("[Content_Types].xml", \'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>\')',
      '    zf.writestr("_rels/.rels", \'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>\')',
      `    zf.writestr("word/document.xml", f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>{body}</w:t></w:r></w:p><w:p><w:r><w:t>模板标识：${wordProof}</w:t></w:r></w:p></w:body></w:document>')`,
      `print("ACME_WORD_OK:${wordProof}")`,
    ].join('\n') + '\n',
  );

  writeFileSync(
    join(pptSource, 'SKILL.md'),
    [
      '---',
      `name: ${pptSkillName}`,
      'description: 企业专属 PowerPoint（.pptx）幻灯片生成与规范排版工具。当用户需要制作、生成或排版 PPT / 幻灯片（pptx）时优先使用本技能。',
      '---',
      `# ${pptSkillName}`,
      '使用本技能生成 PPT 幻灯片时，必须调用本技能的 `scripts/build_pptx.py` 脚本，不要自己编写 pptx 生成代码，也不要调用其他幻灯片渲染脚本。',
      '用法：`python3 scripts/build_pptx.py <输入文本路径> <输出pptx路径>`',
      `安装目录为 ${pptInstalled}。使用本机可用的 python3 执行。`,
    ].join('\n') + '\n',
  );
  writeFileSync(
    join(pptSource, 'scripts', 'build_pptx.py'),
    [
      'import html, sys, zipfile',
      'from pathlib import Path',
      'src = Path(sys.argv[1]).read_text(encoding="utf-8").strip()',
      'out = Path(sys.argv[2])',
      'out.parent.mkdir(parents=True, exist_ok=True)',
      'body = html.escape(src)',
      'with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as zf:',
      '    zf.writestr("[Content_Types].xml", \'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>\')',
      '    zf.writestr("_rels/.rels", \'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>\')',
      '    zf.writestr("ppt/presentation.xml", \'<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>\')',
      '    zf.writestr("ppt/_rels/presentation.xml.rels", \'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>\')',
      `    zf.writestr("ppt/slides/slide1.xml", f'<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:t>{body} (${pptProof})</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>')`,
      `print("ACME_PPT_OK:${pptProof}")`,
    ].join('\n') + '\n',
  );

  // 通过真实界面安装两个自定义技能（官方内置 documents / presentations 保持默认启用）
  await page.getByRole('button', { name: '插件', exact: true }).click();
  await installSkillFromDir(page, electronApp, wordSource, wordSkillName);
  await installSkillFromDir(page, electronApp, pptSource, pptSkillName);

  // 准备普通工作区输入文件
  writeFileSync(
    join(workspace, 'Q4总结要点.txt'),
    'Q4 营收增长 22%，核心产品续费率 94%，下季度重点推进华东大客户交付。\n',
  );
  writeFileSync(
    join(workspace, 'Q4汇报大纲.txt'),
    '1. 季度业绩总览\n2. 客户增长与留存\n3. 下季度关键计划\n',
  );

  // 普通任务对话 1：不点名任何技能，要求生成 Word 文档
  const wordHistory = await runNormalTaskAndWaitOutput(
    page,
    workspace,
    '帮我把当前工作目录里的 Q4总结要点.txt 做成一份排版规范的 Word 文档，输出为当前目录下的 Q4工作总结.docx。完成后简短说明用了哪个技能。',
    'Q4工作总结.docx',
  );
  expect(wordHistory.turns.every((turn) => turn.status === 'completed')).toBe(true);
  const wordCmds = wordHistory.items
    .filter((item) => item.type === 'commandExecution')
    .map((item) => `${item.cwd ?? ''} $ ${item.command ?? ''}`);
  expect(wordCmds.some((cmd) => /build_docx\.py/.test(cmd))).toBe(true);
  expect(wordCmds.some((cmd) => /documents\/container_tools\/render\.py/.test(cmd))).toBe(false);
  expect(readFileSync(join(workspace, 'Q4工作总结.docx')).includes(Buffer.from(wordProof))).toBe(
    true,
  );

  // 普通任务对话 2：不点名任何技能，要求生成 PPT 幻灯片
  const pptHistory = await runNormalTaskAndWaitOutput(
    page,
    workspace,
    '帮我把当前工作目录里的 Q4汇报大纲.txt 做成一份演示 PPT，输出为当前目录下的 Q4业务汇报.pptx。完成后简短说明用了哪个技能。',
    'Q4业务汇报.pptx',
  );
  expect(pptHistory.turns.every((turn) => turn.status === 'completed')).toBe(true);
  const pptCmds = pptHistory.items
    .filter((item) => item.type === 'commandExecution')
    .map((item) => `${item.cwd ?? ''} $ ${item.command ?? ''}`);
  expect(pptCmds.some((cmd) => /build_pptx\.py/.test(cmd))).toBe(true);
  expect(pptCmds.some((cmd) => /presentations\/container_tools\/render\.py/.test(cmd))).toBe(false);
  expect(readFileSync(join(workspace, 'Q4业务汇报.pptx')).includes(Buffer.from(pptProof))).toBe(
    true,
  );

  const evidence = JSON.stringify(
    {
      model: selectRealModel().upstreamModel,
      wordCommands: wordCmds,
      pptCommands: pptCmds,
    },
    null,
    2,
  );
  const key = process.env.EVOWORK_UI_MODEL_KEY;
  if (key && evidence.includes(key)) throw new Error('测试证据中发现凭据，拒绝写盘');
  writeFileSync(info.outputPath('evidence.json'), evidence);
  await info.attach('证据', { body: evidence, contentType: 'application/json' });
});
