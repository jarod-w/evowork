import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { patchDirectory, RELEASE_KERNEL } from '../kernel-patches.mjs';
import { currentPatches } from '../kernel-provenance.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
let temp, script, kernel, dir;
const git = (...args) => execFileSync('git', args, { cwd: kernel, encoding: 'utf8' }).trim();
const run = (...args) =>
  spawnSync(process.execPath, [script, ...args], {
    cwd: temp,
    encoding: 'utf8',
    env: { ...process.env, EVOWORK_KERNEL_DIR: kernel },
  });
const patch = (from, to) =>
  [
    'diff --git a/source b/source',
    '--- a/source',
    '+++ b/source',
    '@@ -1 +1 @@',
    '-' + from,
    '+' + to,
    '',
  ].join('\n');
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'evowork-drift-'));
  kernel = join(temp, 'kernel');
  dir = patchDirectory(temp);
  mkdirSync(kernel);
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(temp, 'scripts'));
  script = join(temp, 'scripts/kernel-drift.mjs');
  for (const name of ['kernel-drift.mjs', 'kernel-patches.mjs'])
    copyFileSync(join(root, 'scripts', name), join(temp, 'scripts', name));
  writeFileSync(
    join(temp, 'scripts/kernel-assertions.json'),
    JSON.stringify({
      baseline: { commit: 'test', verifiedAt: 'test' },
      assertions: [
        {
          id: 'demo',
          summary: 'demo',
          file: 'source',
          needle: 'initial',
          line: 4,
          also: [{ file: 'other', needle: 'related' }],
        },
      ],
    }),
  );
  git('init', '-q', '-b', 'main');
  writeFileSync(join(kernel, 'source'), 'initial\n');
  writeFileSync(join(kernel, 'other'), 'related\n');
  git('add', 'source', 'other');
  commit();
  writeFileSync(join(dir, '01.patch'), patch('initial', 'intermediate'));
  writeFileSync(join(dir, '02.patch'), patch('intermediate', 'final'));
});
function commit() {
  git(
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qam',
    'test',
  );
}
afterEach(() => rmSync(temp, { recursive: true, force: true }));

it('补丁按顺序实际应用，行号漂移只提示，原签出保持不变', () => {
  const r = run('--no-fetch', '--json');
  expect(r.status, r.stderr).toBe(0);
  const report = JSON.parse(r.stdout);
  expect(report.merge.target).toBe(git('rev-parse', 'HEAD'));
  expect(report.merge.patches.map((p) => p.applies)).toEqual([true, true]);
  expect(report.assertions.results[0].status).toBe('LINE-MOVED');
  expect(git('status', '--porcelain')).toBe('');
});

it('fetch 后按上游提交验证关联文件，不让本地旧 HEAD 掩盖漂移', () => {
  const previous = git('rev-parse', 'HEAD');
  writeFileSync(join(kernel, 'other'), 'changed\n');
  commit();
  const upstream = git('rev-parse', 'HEAD');
  git('checkout', '-q', '--detach', previous);
  git('remote', 'add', 'origin', kernel);
  const r = run('--json');
  expect(r.status).toBe(1);
  const report = JSON.parse(r.stdout);
  expect(report.merge.target).toBe(upstream);
  expect(report.assertions.results[0]).toMatchObject({
    status: 'BROKEN',
    detail: expect.stringContaining('other'),
  });
  expect(git('rev-parse', 'HEAD')).toBe(previous);
  expect(run('--no-fetch').status).toBe(0);
});

it('补丁冲突时保留摘要并返回失败', () => {
  writeFileSync(join(dir, '02.patch'), patch('initial', 'not-applicable'));
  const r = run('--no-fetch');
  expect(r.status).toBe(1);
  expect(r.stdout).toContain('❌ `02.patch`');
  expect(git('status', '--porcelain')).toBe('');
});

it('发货补丁仅匹配完整提交号，且两个版本均保留覆盖审批与记忆基线检查', () => {
  const release = currentPatches(root, RELEASE_KERNEL);
  const next = currentPatches(root, RELEASE_KERNEL.slice(0, 12));
  expect(release.map((p) => p.name)).toEqual([
    '0001-exec-overwrite-approval.patch',
    '0002-memory-initial-baseline.patch',
  ]);
  expect(next.map((p) => p.name)).toEqual(release.map((p) => p.name));
  for (const [i, p] of release.entries()) expect(p.sha256).not.toBe(next[i].sha256);
  const workflow = readFileSync(join(root, '.github/workflows/desktop-build.yml'), 'utf8');
  expect(workflow).toContain('CODEX_REV: ' + RELEASE_KERNEL);
});
