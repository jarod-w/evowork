/** Opt in explicitly. One live conversation, at most three paid image POSTs. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, startTaskInWorkspace } from './fixtures.mjs';
import { selectRealModel } from '../harness/real-models.mjs';

const imageModel = 'doubao-seedream-5-0-flash-260915';
const preset = 'doubao-seed-2-1-pro';
const chatModel = selectRealModel({ EVOWORK_UI_MODEL_PRESET: preset }).upstreamModel;
const prompts = [
  '请用 AI 图片模型生成一张横版 3:2 儿童绘本水彩画。晴朗的海湾，一艘白色小帆船在蓝绿色海水上，只有一面鲜红的三角帆。远处右边的小岛有一座小白灯塔，左上方天空留白。不要文字。请直接生成一张图给我。',
  '请直接编辑刚才那张图，只把红帆改成明亮的柠檬黄色，其他地方保持不变。',
  '继续改刚才的黄帆版本，在左上方的天空加一个红白竖条纹的热气球，带小吊篮。保留黄帆、灯塔和水彩画风，其他不变。',
];
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

if (process.env.EVOWORK_UI_REAL_IMAGE_DIALOG === '1') {
  test.use({
    realModel: true,
    hostGateway: true,
    registerModels: true,
    desktopEnv: {
      EVOWORK_UI_MODEL_PRESET: preset,
      EVOWORK_UI_KEY_ENV: 'ARK_API_KEY',
    },
  });
  test.describe.configure({ retries: 0, timeout: 1_200_000 });
  test('真实聊天与图片模型通过三轮自然语言对话生成并连续编辑', async ({
    page,
    electronApp,
  }, info) => {
    const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
    const wire = join(home, 'dialog.jsonl');
    const events = () =>
      existsSync(wire)
        ? readFileSync(wire, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
        : [];
    const versions = [];
    let threadId;
    const log = (message) => process.stdout.write(message + '\n');
    const snapshot = () =>
      writeFileSync(
        info.outputPath('verification.json'),
        JSON.stringify(
          {
            chatModel,
            imageModel,
            versions: versions.map(({ path: _, ...v }) => v),
            events: events(),
          },
          null,
          2,
        ),
      );
    const operations = () =>
      page.evaluate((id) => window.evowork.getImageOperations({ threadId: id }), threadId);
    try {
      const config = await page.evaluate(() => window.evowork.getImageSettings());
      expect(config.hasKey).toBe(true);
      await page.evaluate(
        (model) =>
          window.evowork.saveImageSettings({
            enabled: true,
            model,
            baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
          }),
        imageModel,
      );
      await page.reload();
      await page.getByLabel('需求输入').waitFor();
      const approve = page.getByRole('button', { name: '本任务连续授权 10 次', exact: true });
      for (const [i, text] of prompts.entries()) {
        const start = Date.now();
        const prev = versions.at(-1);
        writeFileSync(
          join(home, 'image-allowance.json'),
          JSON.stringify({ model: imageModel, turn: i + 1, source: prev?.sha256 ?? null }),
          { flag: 'wx' },
        );
        log('Sending turn ' + (i + 1));
        if (!i) {
          await startTaskInWorkspace(page, electronApp, text);
          threadId = await page.evaluate(
            async () => (await window.evowork.getStartup()).tasks[0].id,
          );
        } else {
          await page.getByLabel('需求输入').fill(text);
          await page.getByRole('button', { name: '发送', exact: true }).click();
        }
        let approved = false;
        let op;
        let replies;
        const deadline = Date.now() + 375000;
        while (Date.now() < deadline) {
          if (await approve.isVisible()) {
            expect(i).toBe(0);
            expect(approved).toBe(false);
            expect(events().filter((e) => e.type === 'image')).toHaveLength(0);
            await page.screenshot({ path: info.outputPath('approval.png') });
            await approve.click();
            approved = true;
            log('Approved image generation once for the thread');
          }
          const rows = await operations();
          if (rows.length > i && rows[0].status === 'completed' && !op) {
            op = rows[0];
            const results = await page.evaluate(
              (id) => window.evowork.getTaskResults({ threadId: id }),
              threadId,
            );
            const file = results.artifacts.find((a) => a.id === op.artifactId)?.path;
            expect(file).toBeTruthy();
            const name = ['01-original.png', '02-yellow-sail.png', '03-balloon.png'][i];
            writeFileSync(info.outputPath(name), readFileSync(file), { flag: 'wx' });
            const version = {
              name,
              path: file,
              id: op.id,
              artifactId: op.artifactId,
              parentId: op.parentId,
              sha256: digest(file),
              width: op.width,
              height: op.height,
              remaining: op.remainingAuthorized,
              deliveryMs: Date.now() - start,
            };
            log('Delivered ' + name + ' ' + op.width + 'x' + op.height);
            versions.push(version);
            snapshot();
            expect(op).toMatchObject({
              model: imageModel,
              submitted: true,
              parentId: prev?.id ?? null,
              remainingAuthorized: 9 - i,
            });
            expect(new Set(versions.map((v) => v.sha256)).size).toBe(i + 1);
          }
          if (rows.length > i && ['failed', 'cancelled', 'outcomeUnknown'].includes(rows[0].status))
            throw new Error('IMAGE_' + rows[0].status + '_' + rows[0].errorCode);
          const task = await page.evaluate(
            async (id) => (await window.evowork.getStartup()).tasks.find((t) => t.id === id),
            threadId,
          );
          if (task && ['completed', 'failed', 'interrupted'].includes(task.status)) {
            const history = await page.evaluate(
              (id) => window.evowork.openTask({ threadId: id }),
              threadId,
            );
            if (history.turns.length === i + 1 && history.turns.at(-1).status !== 'inProgress') {
              replies = history.items.filter(
                (item) => item.type === 'agentMessage' && item.text?.trim(),
              );
              const calls = history.items.filter(
                (item) => item.type === 'mcpToolCall' && item.server === 'image_generation',
              );
              log(
                'Turn ' +
                  (i + 1) +
                  ' ' +
                  task.status +
                  ' tools ' +
                  calls.map((c) => c.tool).join(','),
              );
              expect(task.status).toBe('completed');
              expect(calls.map((c) => c.tool)).toEqual(
                ['image_generate', 'image_edit', 'image_edit'].slice(0, i + 1),
              );
              if (!op) continue;
              const last = calls.at(-1);
              expect(last.id).toBe(op.callId);
              const args =
                typeof last.arguments === 'string' ? JSON.parse(last.arguments) : last.arguments;
              if (i) expect(args.imageRef).toBe(prev.artifactId);
              const reply = replies.at(-1);
              expect.soft(reply?.text?.trim()).toBeTruthy();
              expect
                .soft(history.items.indexOf(reply))
                .toBeGreaterThan(history.items.indexOf(last));
              Object.assign(versions[i], {
                turnMs: Date.now() - start,
                tool: last.tool,
                prompt: text,
                reply: reply?.text,
              });
              break;
            }
          }
          await page.waitForTimeout(500);
        }
        expect(versions[i]?.tool).toBeTruthy();
        await expect.soft(page.getByLabel('AI 图片操作').last().getByRole('img')).toBeVisible();
        await expect(page.getByText('没能读取下一步建议。')).toHaveCount(0);
        await expect(page.getByText('IMAGE_CANCELLED')).toHaveCount(0);
        await page.screenshot({ path: info.outputPath('turn-' + (i + 1) + '.png') });
        snapshot();
      }
      await page.evaluate(
        (id) => window.evowork.revokeImageAuthorization({ threadId: id }),
        threadId,
      );
      await page.reload();
      const task = await page.evaluate(
        async (id) => (await window.evowork.getStartup()).tasks.find((t) => t.id === id),
        threadId,
      );
      await page
        .getByRole('navigation', { name: '侧边栏' })
        .getByRole('button', { name: task.title, exact: true })
        .click();
      await expect(page.getByLabel('AI 图片操作').getByRole('img')).toHaveCount(3);
      expect(await operations()).toHaveLength(3);
      for (const v of versions) expect(digest(v.path)).toBe(v.sha256);
      // The gateway can still be waiting on concurrent chat requests after the UI is ready.
      await expect
        .poll(
          () => {
            const entries = events();
            const settled = new Set(entries.filter((e) => e.event !== 'request').map((e) => e.id));
            return entries.filter((e) => e.event === 'request' && !settled.has(e.id));
          },
          { timeout: 30_000 },
        )
        .toEqual([]);
      const observed = events();
      const requests = observed.filter((e) => e.event === 'request');
      expect(requests.filter((e) => e.type === 'image').map((e) => e.source)).toEqual([
        null,
        versions[0].sha256,
        versions[1].sha256,
      ]);
      const chat = requests.filter((e) => e.type === 'chat');
      expect(chat.length).toBeGreaterThanOrEqual(6);
      expect(chat.every((e) => e.model === chatModel)).toBe(true);
      expect(observed.filter((e) => e.event === 'transport-error')).toEqual([]);
      const responses = observed.filter((e) => e.event === 'response');
      expect(responses.map((e) => e.id).sort()).toEqual(requests.map((e) => e.id).sort());
      expect(responses.map((e) => e.status)).toEqual(requests.map(() => 200));
      log('Verified ' + chat.length + ' chat POSTs, 3 image POSTs, 3 reloaded versions');
    } finally {
      snapshot();
    }
  });
}
