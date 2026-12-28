import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { beforeAll, describe, expect, it, vi } from 'vitest';

import {
  buildOfficeRuntime,
  prepareOfficeRuntimeForPackage,
  relocatePythonLaunchers,
  verifyPrebuiltRuntime,
} from '../build-office-runtime.mjs';

describe('完整办公运行时构建', () => {
  let posixShell;
  beforeAll(() => {
    if (process.platform !== 'win32') return;
    // Discover and initialize the foreign shell as fixture setup. The test's
    // original 5 s budget covers relocation and execution, not Git discovery.
    posixShell = resolve(
      execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
      '../../../bin/bash.exe',
    );
    execFileSync(posixShell, ['--noprofile', '--norc', '-c', ':']);
  });
  it('拒绝用本机架构构造未经执行验证的另一架构成品', async () => {
    await expect(
      buildOfficeRuntime({ arch: process.arch === 'arm64' ? 'x64' : 'arm64' }),
    ).rejects.toThrow('目标架构');
  });

  it('单独验收缺失的成品时只报错，不下载依赖', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'evowork-missing-office-'));
    try {
      await expect(verifyPrebuiltRuntime(join(scratch, 'absent'))).rejects.toThrow('重新安装');
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it('搬迁后 console script 仍使用同目录解释器，路径有空格也可用', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'evowork-launcher-'));
    try {
      const old = join(scratch, 'build staging');
      await mkdir(join(old, 'bin'), { recursive: true });
      const interpreter = join(old, 'bin/python3');
      await writeFile(interpreter, '#!/bin/sh\nprintf "%s\\n" "$0"\n');
      await chmod(interpreter, 0o755);
      const script = join(old, 'bin/fonttools');
      await writeFile(script, '#!/gone/build-machine/python3\nprint("hello")\n');
      await chmod(script, 0o755);
      await relocatePythonLaunchers(old);
      const moved = join(scratch, 'app resources');
      await rename(old, moved);
      const launcher = join(moved, 'bin/fonttools');
      // This tests the shipped POSIX launcher. Windows cannot execute a shebang;
      // use the Bash distributed with Git, which the repository checks require.
      const output =
        process.platform === 'win32'
          ? execFileSync(posixShell, ['--noprofile', '--norc', launcher.replaceAll('\\', '/')], {
              encoding: 'utf8',
            })
          : execFileSync(launcher, { encoding: 'utf8' });
      expect(output.trim().replaceAll('\\', '/')).toBe(
        join(moved, 'bin/python3').replaceAll('\\', '/'),
      );
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
});

describe.each([
  ['win32', 'win'],
  ['darwin', 'mac'],
])('%s 打包准备办公运行时', (platform, osKey) => {
  const arch = process.arch;
  const target = { platform, arch, dryRun: false };

  it('已有成品通过目标平台验收时不构建', async () => {
    const verify = vi.fn().mockResolvedValue(undefined);
    const build = vi.fn();
    const dir = await prepareOfficeRuntimeForPackage(target, { verify, build });
    expect(dir.endsWith(join('build', 'office', osKey + '-' + arch, 'runtime'))).toBe(true);
    expect(verify).toHaveBeenCalledWith(dir, arch + '-' + platform);
    expect(build).not.toHaveBeenCalled();
  });

  it.each(['缺少运行时', '清单版本不符', '缺少 xlrd'])(
    '%s 时自动构建一次并等待成品验收',
    async (reason) => {
      const verify = vi.fn().mockRejectedValue(new Error(reason));
      const build = vi.fn().mockResolvedValue('verified-runtime');
      const result = await prepareOfficeRuntimeForPackage(target, { verify, build });
      expect(build).toHaveBeenCalledExactlyOnceWith({ arch, bundleDir: undefined });
      expect(result).toBe('verified-runtime');
    },
  );

  it('指定离线包时传递路径，构建失败则阻止出包', async () => {
    const verify = vi.fn().mockRejectedValue(new Error('旧清单'));
    const build = vi.fn().mockRejectedValue(new Error('离线包缺少 wheel'));
    const bundleDir = join(tmpdir(), 'offline office');
    await expect(
      prepareOfficeRuntimeForPackage({ ...target, bundleDir }, { verify, build }),
    ).rejects.toThrow('离线包缺少 wheel');
    expect(build).toHaveBeenCalledExactlyOnceWith({ arch, bundleDir });
  });

  it.each([{ dryRun: true }, { arch: arch === 'x64' ? 'arm64' : 'x64' }])(
    '只检查或跨架构不自动下载 %j',
    async (options) => {
      const verify = vi.fn().mockRejectedValue(new Error('运行时不可用'));
      const build = vi.fn();
      await expect(
        prepareOfficeRuntimeForPackage({ ...target, ...options }, { verify, build }),
      ).rejects.toThrow('运行时不可用');
      expect(build).not.toHaveBeenCalled();
    },
  );
});

it('Linux 继续要求提前构建，缺失时不自动下载', async () => {
  const verify = vi.fn().mockRejectedValue(new Error('缺少运行时'));
  const build = vi.fn();
  await expect(
    prepareOfficeRuntimeForPackage({ platform: 'linux', dryRun: false }, { verify, build }),
  ).rejects.toThrow('build-office-runtime.mjs');
  expect(build).not.toHaveBeenCalled();
});
