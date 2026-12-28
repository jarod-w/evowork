/** Live Ark conversation. Two one-time image permits, issued only after checking the desktop dialog. */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';
import { selectRealModel } from '../harness/real-models.mjs';

const model = 'doubao-seedream-5-0-flash-260915';
const preset = 'doubao-seed-2-1-pro';
const chat = selectRealModel({ EVOWORK_UI_MODEL_PRESET: preset }).upstreamModel;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const log = (message) => process.stdout.write(message + '\n');
const cases = [
  {
    files: ['red-sail', 'kite', 'duck'],
    text: '请把这三张图融合成一幅横版水彩画。保留图 1 的红帆船、海面、远岛和灯塔，把图 2 的风筝连同尾饰放到右上方天空，把图 3 的小黄鸭放在右下方海面上漂浮。风筝和小鸭各占画面宽度约六分之一，保留各自的颜色、标志和配饰，去掉参考图白底，统一成图 1 的水彩笔触。请直接出一张图，不加文字。',
  },
  {
    files: ['yellow-sail', 'balloon', 'duck', 'kite'],
    text: '再做一幅，只用这次新附的四张图融合，不沿用上一幅成品。这次图 1 的黄帆船海湾是底图，船和灯塔都保留。把图 2 的热气球放在左上方远处天空，图 3 的小黄鸭放到右下方水面，图 4 的风筝放在右上方天空。三件物体各出现一次，互不遮挡，保留原有的配色、图案和配饰，去掉白底，统一成自然的水彩画。请直接给我一张横图，不加文字。',
  },
];

// Distinctive visual attributes are intentionally absent from the natural-language requests.
function fixture(kind) {
  const c = document.createElement('canvas');
  c.width = c.height = 768;
  const g = c.getContext('2d');
  g.fillStyle = 'white';
  g.fillRect(0, 0, 768, 768);
  function oval(x, y, a, b, color) {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x, y, a, b, 0, 0, Math.PI * 2);
    g.fill();
  }
  function path(d, color, stroke, width = 5) {
    const p = new Path2D(d);
    if (color) {
      g.fillStyle = color;
      g.fill(p);
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = width;
      g.stroke(p);
    }
  }
  if (kind === 'duck') {
    const gold = '#ffcc16',
      orange = '#ff8129',
      ink = '#302139',
      blue = '#1653ad';
    path('M132 460 Q130 380 308 376 Q530 461 660 338 Q742 630 401 648 Q126 663 132 460Z', gold);
    oval(278, 300, 150, 157, gold);
    path('M188 327 Q53 277 52 340 Q52 402 189 369Z', orange);
    oval(225, 273, 25, 27, ink);
    oval(217, 264, 8, 9, 'white');
    path('M170 405 Q316 458 401 372 L424 435 Q293 523 158 463 Z', blue);
    path('M390 410 L554 475 L487 491 L515 558 L358 440Z', blue);
    for (const [x, y] of [
      [194, 442],
      [260, 456],
      [328, 446],
      [386, 413],
      [435, 454],
      [472, 497],
    ])
      oval(x, y, 11, 11, 'white');
    path('M332 548 Q360 473 437 519 Q504 563 588 489 Q544 637 360 593Z', '#f3a91e');
    path('M202 171 L177 76 L249 114 L295 37 L340 116 L415 78 L387 171Z', '#db2762', ink, 6);
    for (const [x, y] of [
      [179, 76],
      [295, 37],
      [415, 78],
    ])
      oval(x, y, 14, 14, '#db2762');
  } else {
    path('M297 525 L337 659 M471 525 L431 659', null, '#633628', 10);
    path('M320 622 L448 622 L435 713 L333 713Z', '#a0532b');
    path('M320 644 L443 644', null, '#f6ba64', 13);
    path(
      'M304 555 C248 465 116 399 116 247 C116 -34 652 -34 652 247 C652 399 520 465 464 555 Z',
      '#039b86',
    );
    path(
      'M346 555 C332 436 226 374 226 236 Q226 52 384 37 Q542 52 542 236 C542 374 436 436 422 555Z',
      '#a7ecd1',
    );
    path(
      'M384 396 C363 377 248 297 248 236 C248 159 342 139 384 207 C426 139 520 159 520 236 C520 297 405 377 384 396Z',
      '#e91c60',
      'white',
      13,
    );
    path('M302 550 L466 550', null, '#005c53', 22);
  }
  return c.toDataURL('image/png').split(',')[1];
}

if (process.env.EVOWORK_UI_FUSION_INPUT) {
  test.use({
    realModel: true,
    hostGateway: true,
    registerModels: true,
    desktopEnv: {
      EVOWORK_UI_MODEL_PRESET: preset,
      EVOWORK_UI_KEY_ENV: 'ARK_API_KEY',
      EVOWORK_UI_REAL_IMAGE_DIALOG: '1',
      EVOWORK_AUDIT_DESKTOP_TENANT: '',
    },
  });
  test.describe.configure({ retries: 0, timeout: 900000 });
  test('natural language selects three and four references in a live conversation', async ({
    page,
    electronApp,
  }, info) => {
    const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
    const wire = join(home, 'dialog.jsonl');
    const events = () =>
      existsSync(wire)
        ? readFileSync(wire, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
        : [];
    const report = { model, chat, inputs: {}, turns: [] };
    const snapshot = () =>
      writeFileSync(
        info.outputPath('verification.json'),
        JSON.stringify({ ...report, events: events() }, null, 2),
      );
    const dir = process.env.EVOWORK_UI_FUSION_INPUT;
    const inputs = {
      'red-sail': readFileSync(join(dir, '01-original.png')),
      'yellow-sail': readFileSync(join(dir, '02-edit.png')),
      kite: readFileSync(join(dir, '03-kite.png')),
      duck: Buffer.from(await page.evaluate(fixture, 'duck'), 'base64'),
      balloon: Buffer.from(await page.evaluate(fixture, 'balloon'), 'base64'),
    };
    for (const [name, bytes] of Object.entries(inputs)) {
      const file = info.outputPath(name + '.png');
      writeFileSync(file, bytes);
      const normalized = await electronApp.evaluate(
        ({ nativeImage }, file) => nativeImage.createFromPath(file).toPNG().toString('base64'),
        file,
      );
      report.inputs[name] = {
        file: hash(bytes),
        normalized: hash(Buffer.from(normalized, 'base64')),
      };
    }
    snapshot();
    await page.evaluate(
      (model) =>
        window.evowork.saveImageSettings({
          enabled: true,
          model,
          baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
        }),
      model,
    );
    await page.reload();
    const box = page.getByLabel('需求输入');
    await box.waitFor();
    const approval = page.getByRole('alertdialog', { name: '需要你确认' });
    const accept = approval.getByRole('button', { name: '确认本次上传与费用', exact: true });
    const imageRequests = () => events().filter((e) => e.type === 'image' && e.event === 'request');
    let threadId;
    const ops = () =>
      page.evaluate((threadId) => window.evowork.getImageOperations({ threadId }), threadId);
    try {
      for (const [i, { files, text }] of cases.entries()) {
        const row = { files, text };
        report.turns.push(row);
        log('ATTACH ' + files.join(', '));
        for (const [index, name] of files.entries()) {
          await box.evaluate(
            (box, { name, b64, index }) => {
              const data = new DataTransfer();
              data.items.add(
                new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name + '.png', {
                  type: 'image/png',
                }),
              );
              box.dispatchEvent(
                index === 0
                  ? new ClipboardEvent('paste', {
                      clipboardData: data,
                      bubbles: true,
                      cancelable: true,
                    })
                  : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
              );
            },
            { name, b64: inputs[name].toString('base64'), index },
          );
          await expect(page.locator('.ew-attachment')).toHaveCount(index + 1);
        }
        await box.fill(text);
        await expect(page.locator('.ew-image-purpose[aria-pressed="true"]')).toHaveText(
          files.map((_, j) => '图 ' + (j + 1) + ' · 编辑'),
        );
        await page.screenshot({ path: info.outputPath('draft-' + files.length + '.png') });
        const start = Date.now();
        await page.getByRole('button', { name: '发送', exact: true }).click();
        await expect
          .poll(() => page.evaluate(async () => (await window.evowork.getStartup()).tasks.length))
          .toBeGreaterThan(0);
        const id = await page.evaluate(async () => (await window.evowork.getStartup()).tasks[0].id);
        threadId ??= id;
        expect(id).toBe(threadId);
        const deadline = start + 405000;
        let approved = false;
        while (Date.now() < deadline) {
          if (await accept.isVisible()) {
            expect(approved).toBe(false);
            expect(imageRequests()).toHaveLength(i);
            await page.screenshot({ path: info.outputPath('approval-' + files.length + '.png') });
            await expect(approval).toContainText('融合 ' + files.length + ' 张参考图');
            await expect(approval).toContainText(model);
            for (const [j, name] of files.entries())
              await expect(approval).toContainText('图 ' + (j + 1) + ' · ' + name + '.png');
            const source = files.map((name) => report.inputs[name].normalized);
            writeFileSync(
              join(home, 'image-allowance.json'),
              JSON.stringify({ model, turn: i + 1, source }),
              { flag: 'wx' },
            );
            row.dispatchMs = Date.now() - start;
            row.beforeApprovalRequests = events().filter(
              (e) => e.type === 'chat' && e.event === 'request' && e.at >= start,
            ).length;
            await accept.click();
            approved = true;
            log('APPROVED ' + files.length + ' references after ' + row.dispatchMs + 'ms');
            await accept.waitFor({ state: 'hidden', timeout: 10000 });
          }
          const rows = await ops();
          const op = rows.length > i ? rows[0] : null;
          if (op?.status === 'completed' && !row.output) {
            const results = await page.evaluate(
              (id) => window.evowork.getTaskResults({ threadId: id }),
              threadId,
            );
            const file = results.artifacts.find((a) => a.id === op.artifactId)?.path;
            const bytes = readFileSync(file);
            row.output = 'fusion-' + files.length + '.png';
            writeFileSync(info.outputPath(row.output), bytes, { flag: 'wx' });
            Object.assign(row, {
              sha256: hash(bytes),
              width: op.width,
              height: op.height,
              deliveryMs: Date.now() - start,
              artifactId: op.artifactId,
            });
            log(
              'DELIVERED ' +
                row.output +
                ' ' +
                row.width +
                'x' +
                row.height +
                ' in ' +
                row.deliveryMs +
                'ms',
            );
            snapshot();
            expect(op.model).toBe(model);
            expect(imageRequests()[i]?.source).toEqual(
              files.map((name) => report.inputs[name].normalized),
            );
          }
          if (op && ['failed', 'cancelled', 'outcomeUnknown'].includes(op.status))
            throw new Error(op.status + ' ' + op.errorCode);
          const task = await page.evaluate(
            async (id) => (await window.evowork.getStartup()).tasks.find((t) => t.id === id),
            threadId,
          );
          if (['completed', 'failed', 'interrupted'].includes(task?.status)) {
            const history = await page.evaluate(
              (id) => window.evowork.openTask({ threadId: id }),
              threadId,
            );
            if (history.turns.length === i + 1 && history.turns.at(-1).status !== 'inProgress') {
              const calls = history.items.filter(
                (item) => item.type === 'mcpToolCall' && item.server === 'image_generation',
              );
              const last = calls.at(-1);
              const args =
                typeof last?.arguments === 'string' ? JSON.parse(last.arguments) : last?.arguments;
              const reply = history.items
                .filter((item) => item.type === 'agentMessage' && item.text?.trim())
                .at(-1);
              Object.assign(row, {
                turnMs: Date.now() - start,
                taskStatus: task.status,
                tool: last?.tool,
                referenceCount: args?.imageRefs?.length,
                modelPrompt: args?.prompt,
                reply: reply?.text,
              });
              snapshot();
              await page.screenshot({ path: info.outputPath('result-' + files.length + '.png') });
              expect(row.output).toBeTruthy();
              expect(calls).toHaveLength(i + 1);
              expect(last.tool).toBe('image_edit');
              expect(last.id).toBe(op.callId);
              expect(imageRequests()[i].promptHash).toBe(hash(args.prompt));
              expect(args.imageRefs).toHaveLength(files.length);
              expect(new Set(args.imageRefs).size).toBe(files.length);
              expect(task.status).toBe('completed');
              expect
                .soft(history.items.indexOf(reply))
                .toBeGreaterThan(history.items.indexOf(last));
              log(
                'TURN ' +
                  (i + 1) +
                  ' complete, tool ' +
                  last.tool +
                  ' count ' +
                  args.imageRefs.length,
              );
              break;
            }
          }
          await page.waitForTimeout(500);
        }
        expect(row.tool).toBe('image_edit');
        expect(imageRequests()).toHaveLength(i + 1);
      }
      await page.reload();
      await box.waitFor();
      const rows = await ops();
      expect(rows).toHaveLength(2);
      for (const result of report.turns) {
        const preview = await page.evaluate(
          (artifactId) => window.evowork.readResultPreview({ artifactId }),
          result.artifactId,
        );
        expect(preview.kind).toBe('image');
      }
      report.reload = true;
      const entries = events();
      const chats = entries.filter((e) => e.type === 'chat' && e.event === 'request');
      expect(chats.length).toBeGreaterThanOrEqual(4);
      expect(chats.every((e) => e.model === chat)).toBe(true);
      expect(chats.every((e) => e.userImages === 0)).toBe(true);
      expect(imageRequests()).toHaveLength(2);
      expect(
        entries.filter((e) => e.type === 'image' && e.event === 'response').map((e) => e.status),
      ).toEqual([200, 200]);
      log('RELOADED, chat requests ' + chats.length + ', image requests ' + imageRequests().length);
    } finally {
      snapshot();
    }
  });
}
