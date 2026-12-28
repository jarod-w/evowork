import { expect, test } from './fixtures.mjs';
import {
  configureImageGeneration,
  imageGenerationJourney,
  startImageGeneration,
} from './image-generation-journey.mjs';

test.use({
  desktopEnv: { EVOWORK_AUDIT_DESKTOP_TENANT: '' },
  imageGeneration: 'fixture',
  imageInput: true,
  registerModels: true,
});
test('后台任务完成不取消前台图片确认，拒绝后仍然零提交', async ({ page, electronApp }) => {
  const { approval, stats } = await startImageGeneration(
    { page, electronApp },
    'doubao-seedream-5-0-flash-260915',
  );
  const { threadId } = await page.evaluate(() =>
    window.evowork.send({ text: '另一项纯文本任务', modelId: 'e2e-model' }),
  );
  await expect
    .poll(() =>
      page.evaluate(async (id) => {
        const { tasks } = await window.evowork.getStartup();
        return tasks.find((task) => task.id === id)?.status;
      }, threadId),
    )
    .toBe('completed');
  await expect(approval).toBeVisible();
  await approval.getByRole('button', { name: '拒绝', exact: true }).click();
  await expect(page.getByText(/未提交图片请求/)).toBeVisible();
  expect((await stats()).imagePosts).toBe(0);
});

test('大图生成后查看图片：任务成功、预览可见、重载不重复生成', async ({
  page,
  electronApp,
}, testInfo) => {
  await imageGenerationJourney({ page, electronApp }, testInfo, 'doubao-seedream-5-0-flash-260915');
});
test('拒绝图片费用确认：零服务商请求且正常结束', async ({ page, electronApp }, testInfo) => {
  await imageGenerationJourney(
    { page, electronApp },
    testInfo,
    'doubao-seedream-5-0-flash-260915',
    false,
  );
});

test.describe('服务商错误', () => {
  test.use({ imageGeneration: 'unavailable' });
  test('服务商返回 404：明确记录型号不可用，不伪装取消或成功', async ({
    page,
    electronApp,
  }, testInfo) => {
    await imageGenerationJourney(
      { page, electronApp },
      testInfo,
      'doubao-seedream-5-0-flash-260915',
      true,
      'IMAGE_MODEL_UNAVAILABLE',
    );
  });
});

test.describe('连续授权', () => {
  test.use({ imageGeneration: 'batch' });
  test('第 11 次才询问，续授权后直接完成并可撤销', async ({ page, electronApp }, testInfo) => {
    const { approval, stats } = await startImageGeneration(
      { page, electronApp },
      'doubao-seedream-5-0-flash-260915',
    );
    const batch = approval.getByRole('button', { name: '本任务连续授权 10 次' });
    await batch.click();
    await expect(approval).toContainText('连续授权次数已用完', { timeout: 60000 });
    expect((await stats()).imagePosts).toBe(10);
    await testInfo.attach('renewal.png', {
      body: await page.screenshot({ path: testInfo.outputPath('renewal.png') }),
      contentType: 'image/png',
    });
    await batch.click();
    await expect(page.getByText('连续生成完成。', { exact: true })).toBeVisible();
    expect((await stats()).imagePosts).toBe(11);
    await expect(page.getByText(/本任务连续授权剩余 9 次/)).toBeVisible();
    await expect(page.getByRole('button', { name: /增加本任务/ })).toHaveCount(0);
    await page.getByRole('button', { name: '撤销连续授权' }).click();
    await expect(page.getByText(/已撤销连续授权/)).toBeVisible();
    await expect(page.getByRole('button', { name: '撤销连续授权' })).toHaveCount(0);
    expect((await stats()).imagePosts).toBe(11);
  });
});

test('粘贴和拖入后按图号融合，确认前零上传，参考图不进对话', async ({ page, electronApp }) => {
  await configureImageGeneration(page, 'doubao-seedream-5-0-flash-260915');
  const input = page.getByLabel('需求输入');
  const attach = async (eventName, name, width) => {
    await input.evaluate(
      async (box, { eventName, name, width }) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = 32;
        const context = canvas.getContext('2d');
        context.fillStyle = eventName === 'paste' ? 'red' : 'blue';
        context.fillRect(0, 0, width, 32);
        const png = await new Promise((resolve) => canvas.toBlob(resolve));
        const data = new DataTransfer();
        data.items.add(new File([png], name, { type: 'image/png' }));
        box.dispatchEvent(
          eventName === 'paste'
            ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
            : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
        );
      },
      { eventName, name, width },
    );
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  };
  await attach('paste', 'product.png', 32);
  await attach('drop', 'scene.png', 48);
  await input.fill('融合这两张参考图，把图 1 的产品放进图 2 的背景');
  await expect(page.getByText('图 1 · 编辑')).toBeVisible();
  await expect(page.getByText('图 2 · 编辑')).toBeVisible();
  await page.getByRole('button', { name: 'product.png，切换为对话看图' }).click();
  await expect(page.getByRole('button', { name: 'scene.png，切换为对话看图' })).toHaveText(
    '图 1 · 编辑',
  );
  await page.getByRole('button', { name: 'product.png，用于 AI 编辑' }).click();
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const approval = page.getByRole('alertdialog', { name: '需要你确认' });
  await expect(approval).toContainText('图 1 · product.png');
  await expect(approval).toContainText('图 2 · scene.png');
  const stats = () => electronApp.evaluate(() => globalThis.__evoworkE2E.gateway.stats());
  expect((await stats()).imagePosts).toBe(0);
  await approval.getByRole('button', { name: '确认本次上传与费用' }).click();
  await expect(page.getByText('融合操作结束。', { exact: true })).toBeVisible();
  expect(await stats()).toMatchObject({
    imagePosts: 1,
    referenceWidths: [32, 48],
    chatImageCount: 0,
    imageBytesInToolText: false,
  });
  await expect(page.getByRole('button', { name: '继续修改' }).first()).toBeVisible();
});
