import { spawn, execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { promisify } from 'node:util';
import {
  ComputerUseError,
  FrameDecoder,
  encodeFrame,
  type ResultCode,
} from '@evowork/computer-use';
import type { NativeHelper } from './computer-use-host.js';
const exec = promisify(execFile);

export function readComputerUseRelease(
  appPath: string,
  buildVersion: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== 'darwin' && platform !== 'win32') return false;
  try {
    const manifest = JSON.parse(
      readFileSync(
        join(appPath, platform === 'win32' ? 'release.json' : 'Contents/Resources/release.json'),
        'utf8',
      ),
    ) as Record<string, unknown>;
    return (
      manifest.protocolVersion === 1 &&
      manifest.buildVersion === buildVersion &&
      manifest.releaseVerified === true
    );
  } catch {
    return false;
  }
}

async function verifyMac(appPath: string, mainExecutable: string) {
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', appPath]);
  const [helperSignature, mainSignature] = await Promise.all([
    exec('/usr/bin/codesign', ['-dv', '--verbose=4', appPath]),
    exec('/usr/bin/codesign', ['-dv', '--verbose=4', mainExecutable]),
  ]);
  const team = /TeamIdentifier=([A-Z0-9]+)/.exec(helperSignature.stderr)?.[1];
  if (!team || team !== /TeamIdentifier=([A-Z0-9]+)/.exec(mainSignature.stderr)?.[1])
    throw new ComputerUseError('POLICY_DENIED');
}

// 系统 Authenticode 验证先于创建进程。用只共享读取的句柄锁住两个映像，直到原生端完成反向验签。
// 命令为固定文本，路径通过环境参数传递，禁止拼接进 PowerShell 代码。
const verifyScript = String.raw`
$ErrorActionPreference = 'Stop'
$hostFile = [IO.File]::OpenRead($env:EW_MAIN)
$helperFile = [IO.File]::OpenRead($env:EW_HELPER)
try {
  $a = Get-AuthenticodeSignature -LiteralPath $env:EW_MAIN
  $b = Get-AuthenticodeSignature -LiteralPath $env:EW_HELPER
  if ($a.Status -ne 'Valid' -or $b.Status -ne 'Valid' -or !$a.SignerCertificate -or !$b.SignerCertificate) { exit 1 }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $hostDigest = [BitConverter]::ToString($sha.ComputeHash($a.SignerCertificate.RawData)).Replace('-', '')
  $helperDigest = [BitConverter]::ToString($sha.ComputeHash($b.SignerCertificate.RawData)).Replace('-', '')
  [Console]::Write($hostDigest + ':' + $helperDigest)
  [Console]::Out.Flush()
  [void][Console]::ReadLine()
} finally { $helperFile.Dispose(); $hostFile.Dispose() }
`;

// 只有两份签名都有效时验证进程才会写入指纹，宿主独立比较完整的叶证书摘要。
const SIGNER_FRAME_LENGTH = 64 + 1 + 64;
export function sameWindowsSigner(frame: string): boolean {
  return (
    frame.length === SIGNER_FRAME_LENGTH &&
    /^[0-9A-F]{64}:[0-9A-F]{64}$/u.test(frame) &&
    frame.slice(0, 64) === frame.slice(65)
  );
}

async function verifyWindows(
  exe: string,
  main: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  const root = env.SystemRoot;
  if (
    !root ||
    ![root, main, exe].every((path) => /^[a-z]:\\/iu.test(path) && win32.isAbsolute(path))
  )
    throw new ComputerUseError('POLICY_DENIED');
  const directory = win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0');
  const verifier = spawn(
    win32.join(directory, 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', verifyScript],
    {
      cwd: directory,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      signal,
      env: {
        ...env,
        PSModulePath: win32.join(directory, 'Modules'),
        EW_MAIN: main,
        EW_HELPER: exe,
      },
    },
  );
  verifier.stdin.on('error', () => verifier.kill());
  verifier.stdout.on('error', () => verifier.kill());
  let holding = false;
  await new Promise<void>((resolve, reject) => {
    const fail = () => {
      holding = false;
      clearTimeout(timer);
      reject(new ComputerUseError('POLICY_DENIED'));
    };
    const timer = setTimeout(() => {
      fail();
      verifier.kill();
    }, 15000);
    verifier.on('error', fail);
    verifier.on('exit', fail);
    let status = '';
    verifier.stdout.on('data', (chunk: Buffer) => {
      status += chunk.toString('latin1');
      if (status.length < SIGNER_FRAME_LENGTH) return;
      if (!sameWindowsSigner(status)) {
        fail();
        verifier.kill();
      } else {
        holding = true;
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return {
    check() {
      if (!holding || signal.aborted) throw new ComputerUseError('POLICY_DENIED');
    },
    release() {
      verifier.stdin.end();
    },
  };
}
export function validateWindowsHelper(raw: unknown, version: string) {
  const health = raw as Record<string, unknown> | undefined;
  if (
    health?.platform !== 'windows' ||
    health.protocolVersion !== 1 ||
    health.buildVersion !== version ||
    health.sameSigner !== true ||
    health.trustedHost !== true ||
    (health.integrity !== 'medium' && health.integrity !== 'high') ||
    typeof health.accessibility !== 'boolean' ||
    typeof health.screenRecording !== 'boolean'
  )
    throw new ComputerUseError('POLICY_DENIED');
}

export function createNativeHelper(
  appPath: string,
  buildVersion: string,
  mainExecutable: string,
): NativeHelper {
  const windows = process.platform === 'win32';
  let child: ReturnType<typeof spawn> | undefined;
  let pending:
    | {
        resolve: (value: unknown) => void;
        reject: (error: Error) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  let busy = false;
  let generation = 0;
  let verifying: AbortController | undefined;
  let interrupt: ((code: 'USER_STOPPED' | 'SCREEN_LOCKED') => void) | undefined;
  function stop() {
    generation++;
    verifying?.abort();
    const previous = child;
    child = undefined;
    if (previous && windows) {
      previous.stdin?.end();
      const force = setTimeout(() => previous.kill(), 750);
      force.unref();
      previous.once('exit', () => clearTimeout(force));
    } else previous?.kill();
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new ComputerUseError('USER_STOPPED'));
      pending = undefined;
    }
  }
  function exchange(method: string, params: Record<string, unknown>) {
    const frame = encodeFrame({ method, params });
    return new Promise<unknown>((resolve, reject) => {
      if (!child?.stdin?.writable) {
        reject(new ComputerUseError('USER_STOPPED'));
        return;
      }
      const timer = setTimeout(() => {
        reject(new ComputerUseError('TIMEOUT'));
        stop();
      }, 30000);
      pending = { resolve, reject, timer };
      child.stdin.write(frame);
    });
  }
  async function launch() {
    if (child) return;
    const startedAt = generation;
    const exe = join(
      appPath,
      windows ? 'EvoWorkComputerUse.exe' : 'Contents/MacOS/EvoWorkComputerUse',
    );
    let lock: Awaited<ReturnType<typeof verifyWindows>> | undefined;
    const env: NodeJS.ProcessEnv = windows
      ? {
          SystemRoot: process.env.SystemRoot,
          windir: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          USERPROFILE: process.env.USERPROFILE,
          LOCALAPPDATA: process.env.LOCALAPPDATA,
          APPDATA: process.env.APPDATA,
        }
      : { EVOWORK_CUA_BUILD_VERSION: buildVersion };
    try {
      if (windows) {
        if (!readComputerUseRelease(appPath, buildVersion))
          throw new ComputerUseError('POLICY_DENIED');
        verifying = new AbortController();
        lock = await verifyWindows(exe, mainExecutable, env, verifying.signal);
        lock.check();
      } else await verifyMac(appPath, mainExecutable);
      if (generation !== startedAt) throw new ComputerUseError('USER_STOPPED');
      const decoder = new FrameDecoder();
      const helper = spawn(exe, windows ? ['--broker'] : [], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        env,
      });
      child = helper;
      const closed = (code?: number | null) => {
        if (child !== helper) return;
        stop();
        if (windows) interrupt?.(code === 24 ? 'SCREEN_LOCKED' : 'USER_STOPPED');
      };
      helper.on('error', () => closed());
      helper.stdin.on('error', () => closed());
      helper.stdout.on('error', () => closed());
      helper.on('close', closed);
      helper.stdout.on('data', (data: Buffer) => {
        if (child !== helper) return;
        try {
          for (const raw of decoder.push(data)) {
            const result = raw as { ok?: boolean; value?: unknown; code?: ResultCode };
            const request = pending;
            if (!request || typeof result?.ok !== 'boolean') {
              closed();
              return;
            }
            pending = undefined;
            clearTimeout(request.timer);
            if (result.ok) request.resolve(result.value);
            else request.reject(new ComputerUseError(result.code ?? 'INTERNAL'));
          }
        } catch {
          closed();
        }
      });
      if (windows) {
        const health = await exchange('health', {});
        lock?.check();
        validateWindowsHelper(health, buildVersion);
        return health;
      }
    } catch (error) {
      if (generation === startedAt) stop();
      throw error;
    } finally {
      lock?.release();
      verifying = undefined;
    }
  }
  return {
    stop,
    async securePipe(name) {
      if (!windows || (await this.call('secure_pipe', { name })) !== true)
        throw new ComputerUseError('POLICY_DENIED');
    },
    onInterrupt(callback) {
      interrupt = callback;
    },
    async call(method, params = {}) {
      if (busy) throw new ComputerUseError('POLICY_DENIED');
      busy = true;
      try {
        const first = await launch();
        if (first && method === 'health') return first;
        return await exchange(method, params);
      } finally {
        busy = false;
      }
    },
  };
}
