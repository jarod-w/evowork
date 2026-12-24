import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { arch, platform } from 'node:os';
import { resolve } from 'node:path';

import { kernelProvenanceProblem } from './kernel-provenance.mjs';

const root = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const platformKey =
  platform() === 'darwin'
    ? `mac-${arch()}`
    : platform() === 'win32'
      ? `win-${arch()}`
      : `linux-${arch()}`;
const kernel =
  process.env.EVOWORK_APP_SERVER ??
  resolve(
    root,
    'build/kernel',
    platformKey,
    platform() === 'win32' ? 'codex-app-server.exe' : 'codex-app-server',
  );
if (!existsSync(kernel)) {
  throw new Error(`找不到真实 app-server：${kernel}。先构建或设置 EVOWORK_APP_SERVER。`);
}
const kernelProblem = kernelProvenanceProblem(kernel, root);
if (kernelProblem) throw new Error(kernelProblem);

const electron = require('electron');
const entry = resolve(root, 'apps/desktop/test/e2e/video-generation.e2e.mjs');
const {
  ELECTRON_RUN_AS_NODE: _runAsNode,
  EVOWORK_AUDIT_DESKTOP_TENANT: _auditTenant,
  ...parentEnv
} = process.env;

const child = spawn(electron, [entry], {
  cwd: root,
  env: {
    ...parentEnv,
    EVOWORK_E2E_REPO_ROOT: root,
    EVOWORK_APP_SERVER: kernel,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stdout = '';
let stderr = '';
child.stdout.on('data', (chunk) => {
  const text = chunk.toString();
  stdout += text;
  process.stdout.write(text);
});
child.stderr.on('data', (chunk) => {
  const text = chunk.toString();
  stderr += text;
  process.stderr.write(text);
});

const timeout = setTimeout(() => child.kill('SIGKILL'), 90_000);
const code = await new Promise((resolveExit) => child.on('close', resolveExit));
clearTimeout(timeout);
if (code !== 0) throw new Error(`桌面视频 E2E 失败（退出码 ${String(code)}）\n${stderr}`);
const marker = stdout.split(/\r?\n/).findLast((line) => line.startsWith('__EVOWORK_VIDEO_E2E__'));
if (!marker) throw new Error('桌面视频 E2E 没有返回验收结果。');
const result = JSON.parse(marker.slice('__EVOWORK_VIDEO_E2E__'.length));
if (result.ok !== true) throw new Error(`桌面视频 E2E 未通过：${JSON.stringify(result)}`);
console.log('✅ 真实 app-server + Electron 视频生成异步闭环 E2E 通过');
