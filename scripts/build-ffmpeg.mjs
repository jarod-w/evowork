#!/usr/bin/env node
/**
 * 随包精简静态 FFmpeg 准备与验收脚本（V2 广告视频本机合成）。
 *
 * 将目标平台/架构的静态 FFmpeg 二进制落盘到 `build/ffmpeg/<os>-<arch>/`，
 * 并在落盘后校验可执行性、核心编码器/滤镜（libx264 / aac / ass / drawtext / concat / overlay）
 * 以及 SHA-256 清单，供 `electron-builder` 随桌面安装包直接分发。
 *
 * 用法：
 *   node scripts/build-ffmpeg.mjs                       # 下载/验证当前平台架构
 *   node scripts/build-ffmpeg.mjs --from /path/ffmpeg   # 使用本地或企业内网预编译二进制
 *   node scripts/build-ffmpeg.mjs --verify-only         # 仅校验已有随包二进制
 *   node scripts/build-ffmpeg.mjs --force               # 强制重新下载覆盖
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const FFMPEG_SOURCES = Object.freeze({
  'mac-arm64': {
    url: 'https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip',
    archive: 'zip',
    binName: 'ffmpeg',
  },
  'mac-x64': {
    url: 'https://ffmpeg.martin-riedl.de/download/macos/amd64/1795212433_9.1/ffmpeg.zip',
    sha256: '35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e',
    archive: 'zip',
    binName: 'ffmpeg',
  },
  'win-x64': {
    url: 'https://github.com/GyanD/codexffmpeg/releases/download/8.1.1/ffmpeg-8.1.1-essentials_build.zip',
    sha256: '6f58ce889f59c311410f7d2b18895b33c03456463486f3b1ebc93d97a0f54541',
    archive: 'zip',
    binName: 'ffmpeg.exe',
  },
  'linux-x64': {
    url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz',
    archive: 'tar.xz',
    binName: 'ffmpeg',
  },
});

const REQUIRED_ENCODERS = ['libx264', 'aac'];
const REQUIRED_FILTERS = ['ass', 'drawtext', 'scale', 'pad', 'concat', 'overlay', 'amix'];

export function osKeyForPlatform(platform = process.platform) {
  return { darwin: 'mac', win32: 'win', linux: 'linux' }[platform];
}

export function bundledFfmpegBinaryPath(root, osKey, arch) {
  const binName = osKey === 'win' ? 'ffmpeg.exe' : 'ffmpeg';
  return join(root, 'build/ffmpeg', `${osKey}-${arch}`, binName);
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function findFileRecursive(dir, targetName) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isFile() && entry.name === targetName) return full;
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetName);
      if (found) return found;
    }
  }
  return null;
}

/**
 * 校验静态 FFmpeg 是否可用且具备 V2 合成必需的编码器与滤镜。
 * 交叉架构打包时可传 `canExecute: false` 跳过执行探测，仅校验存在与非空。
 */
export function verifyBundledFfmpeg(binPath, options = {}) {
  if (!existsSync(binPath)) {
    throw new Error(`缺少随包 FFmpeg 二进制：${binPath}`);
  }
  const stat = statSync(binPath);
  if (!stat.isFile() || stat.size < 1024 * 1024) {
    throw new Error(`随包 FFmpeg 体积异常（${stat.size} 字节）：${binPath}`);
  }
  if (process.platform !== 'win32' && !(stat.mode & 0o111)) {
    throw new Error(`随包 FFmpeg 缺少执行权限：${binPath}`);
  }

  const canExecute = options.canExecute ?? true;
  if (!canExecute) {
    return {
      binPath,
      sizeBytes: stat.size,
      sha256: sha256File(binPath),
      version: 'cross-arch-unexecuted',
    };
  }

  const versionOut = execFileSync(binPath, ['-version'], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  const firstLine = versionOut.split('\n')[0]?.trim() ?? '';
  if (!firstLine.toLowerCase().startsWith('ffmpeg version')) {
    throw new Error(`随包 FFmpeg 版本输出异常：${firstLine}`);
  }

  const encodersOut = execFileSync(binPath, ['-hide_banner', '-encoders'], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  const missingEncoders = REQUIRED_ENCODERS.filter(
    (name) => !new RegExp(`\\b${name}\\b`).test(encodersOut),
  );
  if (missingEncoders.length > 0) {
    throw new Error(`随包 FFmpeg 缺少必需编码器：${missingEncoders.join('、')}`);
  }

  const filtersOut = execFileSync(binPath, ['-hide_banner', '-filters'], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  const missingFilters = REQUIRED_FILTERS.filter(
    (name) => !new RegExp(`\\b${name}\\b`).test(filtersOut),
  );
  if (missingFilters.length > 0) {
    throw new Error(
      `随包 FFmpeg 缺少必需滤镜（需启用 libass / libfreetype）：${missingFilters.join('、')}`,
    );
  }

  return {
    binPath,
    sizeBytes: stat.size,
    sha256: sha256File(binPath),
    version: firstLine,
  };
}

async function downloadFile(url, destPath) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`下载 FFmpeg 失败（HTTP ${response.status}）：${url}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  writeFileSync(destPath, bytes);
  return bytes.length;
}

function extractBinary(archivePath, archiveType, binName, extractDir) {
  if (archiveType === 'zip') {
    if (process.platform === 'win32') {
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${extractDir}' -Force`,
        ],
        { stdio: 'inherit' },
      );
    } else {
      execFileSync('unzip', ['-q', '-o', archivePath, '-d', extractDir], { stdio: 'inherit' });
    }
  } else {
    execFileSync('tar', ['-xf', archivePath, '-C', extractDir], { stdio: 'inherit' });
  }
  const found = findFileRecursive(extractDir, binName);
  if (!found) {
    throw new Error(`解压包内未找到 ${binName}`);
  }
  return found;
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const idx = argv.indexOf(name);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };
  const osKey = flag('--os') ?? osKeyForPlatform();
  const arch = flag('--arch') ?? process.arch;
  const fromPath = flag('--from') ?? process.env.EVOWORK_FFMPEG_SOURCE_BIN;
  const customUrl = flag('--url') ?? process.env.EVOWORK_FFMPEG_SOURCE_URL;
  const verifyOnly = argv.includes('--verify-only');
  const force = argv.includes('--force');

  const key = `${osKey}-${arch}`;
  const spec = FFMPEG_SOURCES[key];
  if (!spec && !fromPath && !customUrl) {
    throw new Error(`暂无平台 ${key} 的默认静态 FFmpeg 下载源，请通过 --from 指定本地二进制。`);
  }

  const binName = osKey === 'win' ? 'ffmpeg.exe' : 'ffmpeg';
  const outDir = join(ROOT, 'build/ffmpeg', key);
  const outBin = join(outDir, binName);
  const canExecute = osKey === osKeyForPlatform() && arch === process.arch;

  if (verifyOnly) {
    const info = verifyBundledFfmpeg(outBin, { canExecute });
    console.log(
      `✅ 随包 FFmpeg 校验通过：${info.version}（${(info.sizeBytes / 1024 / 1024).toFixed(1)} MB）`,
    );
    return;
  }

  if (existsSync(outBin) && !force) {
    const info = verifyBundledFfmpeg(outBin, { canExecute });
    console.log(
      `✅ 已存在有效随包 FFmpeg：${outBin}（${info.version}，${(info.sizeBytes / 1024 / 1024).toFixed(1)} MB）`,
    );
    return;
  }

  mkdirSync(outDir, { recursive: true });
  let sourceLabel = '';

  if (fromPath) {
    const absFrom = resolve(fromPath);
    if (!existsSync(absFrom)) throw new Error(`找不到本地 FFmpeg 文件：${absFrom}`);
    copyFileSync(absFrom, outBin);
    sourceLabel = `local:${absFrom}`;
  } else {
    const url = customUrl ?? spec.url;
    const archiveType = spec?.archive ?? (url.endsWith('.tar.xz') ? 'tar.xz' : 'zip');
    const stage = mkdtempSync(join(tmpdir(), 'evowork-ffmpeg-stage-'));
    try {
      const archivePath = join(stage, archiveType === 'zip' ? 'ffmpeg.zip' : 'ffmpeg.tar.xz');
      console.log(`正在下载 ${key} 静态 FFmpeg：${url}`);
      const dlBytes = await downloadFile(url, archivePath);
      if (url === spec?.url && spec.sha256 && sha256File(archivePath) !== spec.sha256) {
        throw new Error(`FFmpeg 压缩包 SHA-256 校验失败：${url}`);
      }
      console.log(`下载完成（${(dlBytes / 1024 / 1024).toFixed(1)} MB），正在解压…`);
      const extractDir = join(stage, 'extracted');
      mkdirSync(extractDir, { recursive: true });
      const extractedBin = extractBinary(archivePath, archiveType, binName, extractDir);
      copyFileSync(extractedBin, outBin);
      sourceLabel = url;
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }

  if (osKey !== 'win') {
    chmodSync(outBin, 0o755);
  }
  if (process.platform === 'darwin') {
    try {
      execFileSync('xattr', ['-dr', 'com.apple.quarantine', outBin], { stdio: 'ignore' });
    } catch {
      // 无隔离标记时忽略
    }
  }

  const info = verifyBundledFfmpeg(outBin, { canExecute });
  writeFileSync(
    join(outDir, 'manifest.json'),
    JSON.stringify(
      {
        platform: osKey,
        arch,
        version: info.version,
        sizeBytes: info.sizeBytes,
        sha256: info.sha256,
        encoders: REQUIRED_ENCODERS,
        filters: REQUIRED_FILTERS,
        source: sourceLabel,
        verifiedAt: new Date().toISOString(),
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  console.log(
    `✅ 随包静态 FFmpeg 已就绪：${outBin}\n` +
      `   版本：${info.version}\n` +
      `   体积：${(info.sizeBytes / 1024 / 1024).toFixed(1)} MB\n` +
      `   SHA-256：${info.sha256}`,
  );
}

const isEntry =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  main().catch((err) => {
    console.error('❌ 准备随包 FFmpeg 失败：', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
