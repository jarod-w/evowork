/** 独立验收。默认本地夹具，显式 --real 才允许一次生成和两次编辑，任何一步失败都不重试。 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, nativeImage } from 'electron';
import { bootApp, createE2EHome, writeKernelConfig } from './harness/boot.mjs';
import { createFakeGateway } from './harness/fake-gateway.mjs';
import { waitFor, removeE2EHome } from './harness/runner.mjs';
import { handleImageHttp, IMAGE_API_BASE } from '../../../../services/gateway/dist/images.js';
import { kernelProvenanceProblem } from '../../../../scripts/kernel-provenance.mjs';

const log = (...values) => process.stdout.write(values.join(' ') + '\n');
const real = process.argv.includes('--real');
const apiKey = real ? process.env.EVOWORK_UI_IMAGE_KEY : 'fixture';
delete process.env.EVOWORK_UI_IMAGE_KEY;
const repoRoot = resolve(import.meta.dirname, '../../../..');
const platform = { darwin: 'mac', win32: 'win', linux: 'linux' }[process.platform];
const appServerPath =
  process.env.EVOWORK_APP_SERVER ??
  join(
    repoRoot,
    'build/kernel',
    platform + '-' + process.arch,
    process.platform === 'win32' ? 'codex-app-server.exe' : 'codex-app-server',
  );
const model = 'doubao-seedream-5-0-flash-260915';
const prompts = [
  '横幅 3:2，清新的儿童绘本水彩画。晴朗的海湾，近景中央一艘白色小帆船，只有一面醒目的纯红色三角帆。远处右边小岛上一座小小的白色灯塔，蓝绿色海水，天空左上方留白。构图简洁，纸张纹理，明亮自然，无文字。',
  '只把小帆船的红色三角帆改成明亮的柠檬黄色。保持原图中的船体、灯塔、海水、天空、构图、画幅和水彩笔触不变。',
  '只在左上方空白的天空中添加一个清晰的红白竖条纹热气球，下面有小吊篮。保留现有的黄色船帆、白色船体、灯塔、海水、画幅与水彩风格，其他内容不变。',
];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const versions = [];
let sent = 0;
let booted;
const gateway = createFakeGateway({
  turnMarker: 'unused-hold',
  imageOperation: (req, res) =>
    handleImageHttp(req, res, {
      apiKey,
      baseUrl: IMAGE_API_BASE,
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        const prev = versions.at(-1);
        const source = prev
          ? 'data:image/png;base64,' + readFileSync(prev.file).toString('base64')
          : undefined;
        if (
          sent !== versions.length ||
          sent >= 3 ||
          body.model !== model ||
          body.prompt !== prompts[sent] ||
          body.image !== source ||
          String(url) !== IMAGE_API_BASE + 'images/generations' ||
          (prev && hash(readFileSync(prev.file)) !== prev.sha256)
        )
          throw new Error('CHAIN_MISMATCH');
        sent++;
        log(
          'IMAGE_POST',
          sent,
          real ? 'real' : 'fixture',
          prev ? 'verified previous PNG' : 'no input',
        );
        if (!real) {
          const pixels = Buffer.alloc(16 * 16 * 4, 255);
          for (let i = 0; i < pixels.length; i += 4) pixels[i] = sent * 50;
          const png = nativeImage.createFromBitmap(pixels, { width: 16, height: 16 }).toPNG();
          return Response.json({ data: [{ b64_json: png.toString('base64') }] });
        }
        const response = await fetch(url, init);
        log('ARK_HTTP', sent, response.status);
        return response;
      },
    }),
});
async function run() {
  if (!apiKey) throw new Error('EVOWORK_UI_IMAGE_KEY_REQUIRED');
  if (kernelProvenanceProblem(appServerPath, repoRoot)) throw new Error('KERNEL_MISMATCH');
  const created = createE2EHome('evowork-image-chain-');
  const home = realpathSync(created.home),
    workspace = realpathSync(created.workspace);
  const output = join(
    repoRoot,
    'test-results',
    'image-chain-' + (real ? 'real-' : 'fixture-') + Date.now(),
  );
  mkdirSync(output, { recursive: true });
  log('OUTPUT', output);
  const base = await gateway.listen();
  writeKernelConfig(
    created.kernelHome,
    [
      'model_provider = "evowork"',
      'default_permissions = "evowork-workspace"',
      'approval_policy = "never"',
      '[model_providers.evowork]',
      'name = "E2E Gateway"',
      'base_url = "' + base + '"',
      'wire_api = "responses"',
      'env_key = "EVOWORK_GATEWAY_TOKEN"',
      '[permissions.evowork-workspace]',
      'extends = ":workspace"',
      '',
    ].join('\n'),
  );
  booted = await bootApp({
    repoRoot,
    appServerPath,
    home,
    captureKernelProcess: true,
    hostEnv: {
      EVOWORK_GATEWAY_TOKEN: 'e2e-only-token',
      ARK_API_KEY: 'image-placeholder',
      EVOWORK_AUDIT_DESKTOP_TENANT: '',
    },
  });
  const { evaluate } = booted;
  const call = (method, input) =>
    evaluate('window.evowork.' + method + '(' + JSON.stringify(input) + ')');
  await call('saveImageSettings', { enabled: true, model, baseUrl: IMAGE_API_BASE });
  const project = await call('createProject', { name: 'Image chain', path: workspace });
  if (!project.ok) throw new Error('PROJECT_NOT_CREATED');
  const workspaceId = project.projectId ?? project.projects[0].id;
  await evaluate(
    'window.approvals=[];window.ends=[];window.evowork.onPendingApprovals(a=>window.approvals=a);window.evowork.onUiEvent(e=>{if(e.type==="turn-completed")window.ends.push(e)});true',
  );
  let threadId;
  for (const [i, prompt] of prompts.entries()) {
    const previous = versions.at(-1);
    const tool = i ? 'image_edit' : 'image_generate';
    const marker = 'CHAIN_TURN_' + i;
    const args = previous ? { prompt, imageRef: previous.artifactId } : { prompt };
    gateway.scriptWhen(marker, (v) => v.text.includes(marker), {
      tool: (body) => {
        const names = (list) => list.flatMap((e) => (e.tools ? names(e.tools) : [e.name]));
        return names(JSON.parse(body).tools).find((name) => name?.endsWith(tool));
      },
      args,
    });
    await evaluate('window.ends=[];true');
    const started = Date.now();
    const task = await call('send', {
      workspaceId,
      threadId,
      modelId: 'e2e-model',
      text: marker + ' ' + prompt + (previous ? ' imageRef: ' + previous.artifactId : ''),
    });
    threadId ??= task.threadId;
    if (threadId !== task.threadId) throw new Error('THREAD_CHANGED');
    if (!i) {
      const optionId = '本任务连续授权 10 次';
      const card = await waitFor(
        () =>
          evaluate(
            'window.approvals.find(a=>a.threadId===' +
              JSON.stringify(threadId) +
              '&&a.options?.some(o=>o.id===' +
              JSON.stringify(optionId) +
              '))',
          ),
        'NO_APPROVAL',
        30000,
      );
      if (sent) throw new Error('PREMATURE_REQUEST');
      await call('decideApproval', { id: card.id, decision: 'accept', optionId });
    }
    const end = await waitFor(
      () => evaluate('window.ends.find(e=>e.taskId===' + JSON.stringify(threadId) + ')'),
      'TURN_TIMEOUT',
      335000,
      250,
    );
    const rows = await call('getImageOperations', { threadId });
    const op = rows[0];
    if (
      end.status !== 'completed' ||
      rows.length !== i + 1 ||
      op?.status !== 'completed' ||
      op.model !== model ||
      !op.submitted ||
      op.parentId !== (previous?.id ?? null) ||
      op.remainingAuthorized !== 9 - i ||
      sent !== i + 1
    ) {
      log('STATUS', end.status, op?.status, op?.errorCode, rows.length);
      throw new Error('IMAGE_CHAIN_FAILED');
    }
    const { artifacts } = await call('getTaskResults', { threadId });
    const file = artifacts.find((a) => a.id === op.artifactId)?.path;
    if (!file) throw new Error('MISSING_ARTIFACT');
    const bytes = readFileSync(file),
      sha256 = hash(bytes);
    const preview = await call('readResultPreview', { artifactId: op.artifactId });
    if (
      preview.kind !== 'image' ||
      !preview.content?.startsWith('data:image/') ||
      nativeImage.createFromBuffer(bytes).isEmpty() ||
      versions.some(
        (v) => v.file === file || v.sha256 === sha256 || hash(readFileSync(v.file)) !== v.sha256,
      )
    )
      throw new Error('OUTPUT_INVALID');
    const name = ['01-original', '02-yellow-sail', '03-balloon'][i] + '.png';
    writeFileSync(join(output, name), bytes, { flag: 'wx' });
    const info = {
      name,
      id: op.id,
      artifactId: op.artifactId,
      parentId: op.parentId,
      sha256,
      bytes: bytes.length,
      width: op.width,
      height: op.height,
      remaining: op.remainingAuthorized,
      ms: Date.now() - started,
    };
    versions.push({ ...info, file });
    log('DELIVERED', JSON.stringify(info));
  }
  await call('revokeImageAuthorization', { threadId });
  await booted.window.webContents.reload();
  await waitFor(() => evaluate('Boolean(window.evowork)'), 'RELOAD_FAILED');
  await call('openTask', { threadId });
  const rows = await call('getImageOperations', { threadId });
  if (
    rows.length !== 3 ||
    sent !== 3 ||
    rows.some((row) => row.remainingAuthorized !== undefined || row.status !== 'completed')
  )
    throw new Error('REPLAY_OR_LOSS');
  for (const v of versions) {
    const preview = await call('readResultPreview', { artifactId: v.artifactId });
    if (preview.kind !== 'image' || hash(readFileSync(v.file)) !== v.sha256)
      throw new Error('RELOAD_PREVIEW_FAILED');
  }
  writeFileSync(
    join(output, 'verification.json'),
    JSON.stringify(
      { real, model, sent, reload: true, versions: versions.map(({ file: _, ...v }) => v) },
      null,
      2,
    ),
  );
  await booted.host.stop();
  gateway.close();
  removeE2EHome(home);
  log('CHAIN_OK', sent);
  app.exit(0);
}
run().catch(async (e) => {
  console.error('CHAIN_STOPPED', /^[A-Z_]+$/.test(e.message) ? e.message : e.name, 'posts', sent);
  await booted?.host.stop();
  gateway.close();
  app.exit(1);
});
