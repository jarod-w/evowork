/** Electron desktop → app-server → MCP → image service → real gateway adapter.
 * Scripted text model. --real permits exactly one edit and one fusion, no retries.
 * Pass a non-sensitive red sailboat PNG as the first argument. Output directory must not exist.
 */
/* global document, DataTransfer, DragEvent, ClipboardEvent, HTMLTextAreaElement */
import { app, nativeImage } from 'electron';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { bootApp, createE2EHome, writeKernelConfig } from './harness/boot.mjs';
import { createFakeGateway } from './harness/fake-gateway.mjs';
import { waitFor, removeE2EHome } from './harness/runner.mjs';
import { handleImageHttp, IMAGE_API_BASE } from '../../../../services/gateway/dist/images.js';
import { kernelProvenanceProblem } from '../../../../scripts/kernel-provenance.mjs';

const log = (...args) => process.stdout.write(args.join(' ') + '\n');
const repoRoot = resolve(import.meta.dirname, '../../../..');
const appServerPath =
  process.env.EVOWORK_APP_SERVER ??
  join(repoRoot, 'build/kernel', 'mac-' + process.arch, 'codex-app-server');
const [source, output, mode] = process.argv.slice(2);
const real = mode === '--real';
const model = 'doubao-seedream-5-0-flash-260915';
let key = real ? process.env.EVOWORK_UI_IMAGE_KEY : 'local';
function requestTestKey() {
  try {
    return execFileSync(
      '/usr/bin/osascript',
      [
        '-e',
        'display dialog "请输入火山方舟 API Key。仅用于本次 Seedream Flash 验收，最多两次付费图片请求（单图编辑、多图融合各一次），不保存密钥。" default answer "" with hidden answer buttons {"取消", "开始测试"} default button "开始测试" cancel button "取消" with title "EvoWork · Seedream 测试"',
        '-e',
        'return text returned of result',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  } catch {
    throw new Error('KEY_ENTRY_CANCELLED');
  }
}
delete process.env.EVOWORK_UI_IMAGE_KEY;
delete process.env.ARK_API_KEY;
const digest = (data) => createHash('sha256').update(data).digest('hex');
const check = (value, message) => {
  if (!value) throw new Error(message);
};
const prompts = [
  '请编辑图片，只把小帆船的两片红帆都改成明亮的柠檬黄色。保留画幅与水彩风格，船体、桅杆、海水、天空、远处小岛和灯塔的位置与造型不变，不增加其他元素或文字。',
  '请融合这两张参考图。以图 1 的海湾水彩画为底图，把图 2 的一只风筝连同尾饰完整移入图 1 右上方的蓝天，风筝宽约占整幅画的六分之一。请忠实保留图 2 风筝独特的配色、中心图案、外形和尾饰，去掉图 2 的白色背景，用与图 1 一致的水彩笔触表现。保留图 1 的黄色帆船、灯塔、海水和构图，无遮挡，不要文字。',
];
const ledger = { real, model, chat: 'scripted', requests: [], outputs: [] };
let desktop,
  home,
  permit,
  begun = false;
const save = () =>
  writeFileSync(join(output, 'verification.json'), JSON.stringify(ledger, null, 2));
const gateway = createFakeGateway({
  turnMarker: 'unused-hold',
  imageOperation: (req, res) =>
    handleImageHttp(req, res, {
      apiKey: key,
      baseUrl: IMAGE_API_BASE,
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        const i = ledger.requests.length;
        check(
          i < 2 &&
            permit?.index === i &&
            String(url) === IMAGE_API_BASE + 'images/generations' &&
            init.method === 'POST' &&
            init.redirect === 'error' &&
            body.model === model &&
            body.prompt === prompts[i],
          'INVALID_SCOPE',
        );
        check(i === 0 ? typeof body.image === 'string' : Array.isArray(body.image), 'BAD_PAYLOAD');
        const images = [body.image]
          .flat()
          .map((data) => digest(Buffer.from(data.split(',')[1], 'base64')));
        check(JSON.stringify(images) === JSON.stringify(permit.hashes), 'REFERENCE_MISMATCH');
        permit = undefined;
        const request = { step: i + 1, images, prompt: body.prompt, at: new Date().toISOString() };
        ledger.requests.push(request);
        save();
        log('IMAGE_POST', real ? 'SEEDREAM' : 'DRY_RUN', i + 1, 'inputs', images.length);
        const start = Date.now();
        const response = real
          ? await fetch(url, init)
          : Response.json({
              data: [
                {
                  b64_json: nativeImage
                    .createFromBuffer(Buffer.from([body.image].flat()[0].split(',')[1], 'base64'))
                    .resize({ width: i === 0 ? 960 : 768 })
                    .toPNG()
                    .toString('base64'),
                },
              ],
            });
        request.http = response.status;
        request.msToHeaders = Date.now() - start;
        save();
        log('HTTP', response.status);
        return response;
      },
    }),
});

async function run() {
  check(
    source && output && ['--real', '--dry-run'].includes(mode),
    'EXPECTED_SOURCE_OUTPUT_AND_MODE',
  );
  if (real && process.argv.includes('--prompt-key')) key = requestTestKey();
  check(key, 'EVOWORK_UI_IMAGE_KEY_REQUIRED');
  check(!kernelProvenanceProblem(appServerPath, repoRoot), 'KERNEL_MISMATCH');
  mkdirSync(output, { mode: 0o700 });
  begun = true;
  const original = readFileSync(source);
  const sourceHash = digest(original);
  ledger.sourceHash = sourceHash;
  writeFileSync(join(output, '01-original.png'), original);
  const created = createE2EHome('evowork-seedream-fusion-');
  home = realpathSync(created.home);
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
      'stream_max_retries = 0',
      '[permissions.evowork-workspace]',
      'extends = ":workspace"',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(home, '.evowork', 'models.toml'),
    [
      '[[models]]',
      'id = "e2e-model"',
      'display_name = "E2E Model"',
      'provider = "private"',
      'upstream_model = "e2e-model"',
      'base_url = "' + base + '"',
      'key_env = "EVOWORK_UI_FAKE_KEY"',
      'reasoning = false',
      'image_input = false',
      'parallel_tool_calls = true',
      'prompt_cache = false',
      'max_context_tokens = 32000',
      '',
    ].join('\n'),
  );
  desktop = await bootApp({
    repoRoot,
    appServerPath,
    home,
    show: true,
    captureKernelProcess: true,
    hostEnv: {
      EVOWORK_GATEWAY_TOKEN: 'local-only',
      EVOWORK_GATEWAY_URL: base,
      ARK_API_KEY: 'local-only',
      EVOWORK_AUDIT_DESKTOP_TENANT: '',
    },
  });
  const { evaluate, window } = desktop;
  const call = (method, input) =>
    evaluate('window.evowork.' + method + '(' + JSON.stringify(input) + ')');
  const screenshot = async (name) =>
    writeFileSync(join(output, name + '.png'), (await window.webContents.capturePage()).toPNG());
  await call('saveImageSettings', { enabled: true, model, baseUrl: IMAGE_API_BASE });
  const project = await call('createProject', {
    name: 'Seedream',
    path: realpathSync(created.workspace),
  });
  check(project.ok, 'PROJECT_CREATION_FAILED');
  window.webContents.reload();
  const ui = async (fn, ...args) =>
    evaluate('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
  const ready = () =>
    waitFor(
      () => ui(() => !!document.querySelector('textarea[aria-label="需求输入"]')),
      'NO_INPUT',
      15000,
    );
  await ready();
  await evaluate(
    'window.cards=[];window.ends=[];window.evowork.onPendingApprovals(a=>window.cards=a);window.evowork.onUiEvent(e=>{if(e.type==="turn-completed")window.ends.push(e)});true',
  );
  // Synthetic test key: the prompt deliberately omits the palette and symbol.
  const kite = Buffer.from(
    await ui(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 1024;
      const g = c.getContext('2d');
      g.fillStyle = 'white';
      g.fillRect(0, 0, 1024, 1024);
      const polygon = (points, color) => {
        g.beginPath();
        points.forEach(([x, y]) => g.lineTo(x, y));
        g.closePath();
        g.fillStyle = color;
        g.fill();
      };
      const top = [490, 42],
        left = [140, 279],
        right = [840, 279],
        center = [490, 279],
        bottom = [490, 720];
      const a = '#632aa6',
        b = '#ff9325';
      polygon([top, left, center], a);
      polygon([top, right, center], b);
      polygon([bottom, right, center], a);
      polygon([bottom, left, center], b);
      polygon(
        Array.from({ length: 10 }, (_, i) => {
          const r = i % 2 ? 54 : 117,
            t = (i * Math.PI) / 5;
          return [490 + r * Math.sin(t), 288 - r * Math.cos(t)];
        }),
        'white',
      );
      g.strokeStyle = a;
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(...bottom);
      g.bezierCurveTo(480, 845, 260, 805, 280, 976);
      g.stroke();
      for (const [x, y, color] of [
        [450, 777, b],
        [338, 835, a],
        [282, 918, b],
      ]) {
        g.save();
        g.translate(x, y);
        g.rotate(0.6);
        polygon(
          [
            [-54, -28],
            [54, 28],
            [54, -28],
            [-54, 28],
          ],
          color,
        );
        g.restore();
      }
      return c.toDataURL('image/png').split(',')[1];
    }),
    'base64',
  );
  ledger.kiteHash = digest(kite);
  writeFileSync(join(output, '03-kite.png'), kite);
  let threadId;
  const versions = [];
  for (const [i, prompt] of prompts.entries()) {
    const inputs = i ? [versions[0].bytes, kite] : [original];
    const hashes = inputs.map((bytes) => digest(nativeImage.createFromBuffer(bytes).toPNG()));
    const names = i ? ['yellow-sail.png', 'kite.png'] : ['red-sail.png'];
    log('PREPARE', i + 1);
    for (const [j, bytes] of inputs.entries()) {
      await ui(
        (name, data, drop) => {
          const box = document.querySelector('textarea[aria-label="需求输入"]');
          const transfer = new DataTransfer();
          transfer.items.add(
            new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, {
              type: 'image/png',
            }),
          );
          box.dispatchEvent(
            drop
              ? new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
              : new ClipboardEvent('paste', {
                  clipboardData: transfer,
                  bubbles: true,
                  cancelable: true,
                }),
          );
        },
        names[j],
        bytes.toString('base64'),
        j > 0,
      );
      await waitFor(
        () => ui((n) => document.querySelectorAll('.ew-attachment').length === n, j + 1),
        'ATTACHMENT_MISSING',
        10000,
      );
    }
    await ui((value) => {
      const box = document.querySelector('textarea[aria-label="需求输入"]');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, value);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }, prompt);
    await waitFor(
      () =>
        ui(
          (n) =>
            document.querySelectorAll('.ew-image-purpose[aria-pressed="true"]').length === n &&
            !!document.querySelector('button[aria-label="发送"]:enabled'),
          inputs.length,
        ),
      'ROUTING_FAILED',
      10000,
    );
    gateway.scriptWhen('edit-' + i, (v) => v.text.includes(prompt), {
      tool: (body) => {
        const names = (list) => list.flatMap((e) => (e.tools ? names(e.tools) : [e.name]));
        return names(JSON.parse(body).tools).find((n) => n?.endsWith('image_edit'));
      },
      args: (body) => {
        const refs = Array.from(body.matchAll(/imageRef: (img_[a-f0-9-]+)/g), (m) => m[1]).slice(
          -inputs.length,
        );
        return i ? { prompt, imageRefs: refs } : { prompt, imageRef: refs[0] };
      },
    });
    await screenshot('turn-' + (i + 1) + '-draft');
    await ui(() => {
      window.ends = [];
      document.querySelector('button[aria-label="发送"]').click();
    });
    const optionId = '确认本次上传与费用';
    const card = await waitFor(
      () =>
        ui((label) => window.cards.find((c) => c.options?.some((o) => o.id === label)), optionId),
      'NO_COST_APPROVAL',
      25000,
    );
    threadId ??= card.threadId;
    const content = JSON.stringify(card);
    check(
      card.threadId === threadId &&
        ledger.requests.length === i &&
        names.every((n) => content.includes(n)) &&
        content.includes(model) &&
        content.includes(prompt),
      'APPROVAL_MISMATCH',
    );
    await screenshot('turn-' + (i + 1) + '-approval');
    permit = { hashes, index: i };
    const start = Date.now();
    await call('decideApproval', { id: card.id, decision: 'accept', optionId });
    const end = await waitFor(
      () => ui((id) => window.ends.find((e) => e.taskId === id), threadId),
      'TIMEOUT',
      335000,
      200,
    );
    const rows = await call('getImageOperations', { threadId });
    const op = rows[0];
    log('RESULT', i + 1, op?.status, op?.errorCode);
    check(
      end.status === 'completed' &&
        rows.length === i + 1 &&
        op?.status === 'completed' &&
        op.model === model &&
        op.submitted &&
        ledger.requests.length === i + 1 &&
        !permit,
      'EDIT_FAILED',
    );
    const { artifacts } = await call('getTaskResults', { threadId });
    const file = artifacts.find((a) => a.id === op.artifactId)?.path;
    check(file, 'NOT_INDEXED');
    const bytes = readFileSync(file);
    const preview = await call('readResultPreview', { artifactId: op.artifactId });
    check(
      preview.kind === 'image' &&
        !nativeImage.createFromBuffer(bytes).isEmpty() &&
        !inputs.some((b) => digest(b) === digest(bytes)),
      'INVALID_IMAGE',
    );
    const name = i ? '04-fusion.png' : '02-edit.png';
    writeFileSync(join(output, name), bytes);
    versions.push({ bytes, file });
    ledger.outputs.push({
      name,
      ms: Date.now() - start,
      sha256: digest(bytes),
      width: op.width,
      height: op.height,
      bytes: bytes.length,
      artifactId: op.artifactId,
    });
    save();
    await waitFor(
      () => ui((n) => document.querySelectorAll('.ew-image-operation img').length >= n, i + 1),
      'NO_PREVIEW',
      12000,
    );
    await screenshot('turn-' + (i + 1) + '-result');
  }
  check(
    !gateway.requestBodies.some((b) => b.includes('data:image/') || b.includes('"input_image"')),
    'REFERENCE_BYTES_IN_CHAT',
  );
  ledger.noChatImages = true;
  window.webContents.reload();
  await waitFor(() => evaluate('Boolean(window.evowork)'), 'RELOAD_FAILED');
  await call('openTask', { threadId });
  const rows = await call('getImageOperations', { threadId });
  check(
    rows.length === 2 &&
      rows.every((r) => r.status === 'completed') &&
      ledger.requests.length === 2 &&
      digest(readFileSync(source)) === sourceHash &&
      versions.every((v) => digest(readFileSync(v.file)) === digest(v.bytes)),
    'RELOAD_FAILED',
  );
  for (const row of rows) {
    const preview = await call('readResultPreview', { artifactId: row.artifactId });
    check(
      preview.kind === 'image' && preview.content?.startsWith('data:image/'),
      'RELOAD_PREVIEW_FAILED',
    );
  }
  await ready();
  ledger.reloaded = true;
  ledger.originalUnchanged = true;
  save();
}
run()
  .then(() => {
    log('PASS', real ? 'LIVE' : 'LOCAL');
    return 0;
  })
  .catch(async (e) => {
    log('STOP', /^[A-Z_]+$/.test(e.message) ? e.message : e.name, 'posts', ledger.requests.length);
    if (begun && desktop)
      await desktop.window.webContents
        .capturePage()
        .then((img) => writeFileSync(join(output, 'failure.png'), img.toPNG()))
        .catch(() => {});
    return 1;
  })
  .then(async (code) => {
    await desktop?.host.stop();
    gateway.close();
    if (home) removeE2EHome(home);
    app.exit(code);
  });
