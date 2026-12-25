import { execFile } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { cpus, setPriority } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { VideoApiError } from '@evowork/gateway';

export interface SubtitleCue {
  readonly startSec: number;
  readonly endSec: number;
  readonly text: string;
}

export interface BrandViConfig {
  readonly brandName?: string | undefined;
  readonly slogan?: string | undefined;
  readonly ctaText?: string | undefined;
  readonly logoPath?: string | undefined;
  readonly qrImagePath?: string | undefined;
  readonly bgColor?: string | undefined;
  readonly accentColor?: string | undefined;
  readonly textColor?: string | undefined;
  readonly fontPath?: string | undefined;
}

export interface OutroSpec {
  readonly brandName?: string | undefined;
  readonly slogan?: string | undefined;
  readonly ctaText?: string | undefined;
  readonly durationSec?: number | undefined;
  readonly logoPath?: string | undefined;
  readonly qrImagePath?: string | undefined;
  readonly bgColor?: string | undefined;
  readonly accentColor?: string | undefined;
  readonly textColor?: string | undefined;
}

export interface ComposeClipInput {
  readonly path: string;
  readonly hasAudio?: boolean | undefined;
  readonly durationSec?: number | undefined;
}

export interface FfmpegComposeRequest {
  readonly clips: readonly ComposeClipInput[];
  readonly aspectRatio: '16:9' | '9:16' | '1:1';
  readonly resolution: '720p' | '1080p';
  readonly outputPath: string;
  readonly workDir: string;
  readonly subtitles?: readonly SubtitleCue[] | undefined;
  readonly outro?: OutroSpec | undefined;
  readonly watermarkLogoPath?: string | undefined;
  readonly bgmPath?: string | undefined;
  readonly bgmVolume?: number | undefined;
  /** 可选：商业旁白配音轨路径（由 TTS 合成或用户指定工作区音频）。 */
  readonly voiceoverPath?: string | undefined;
  /** 旁白起始延迟（秒，默认 0.25s）。 */
  readonly voiceoverOffsetSec?: number | undefined;
  /** 有旁白时保留多少原片环境音效音量（0–1，默认 0.35）。 */
  readonly clipAudioVolume?: number | undefined;
  /** 同时有旁白与 BGM 时启用侧链压缩自动闪避（默认 true）。 */
  readonly bgmDucking?: boolean | undefined;
  readonly fontPath?: string | undefined;
  /** 可选：显式指定编码线程数；未传时自动为系统与界面留出空闲核心。 */
  readonly threads?: number | undefined;
}

export interface FfmpegRunner {
  (bin: string, args: readonly string[], signal: AbortSignal): Promise<{ stderr: string }>;
}

export interface FfmpegDetection {
  readonly available: boolean;
  readonly path: string | null;
  readonly source: 'env' | 'bundled' | 'system' | 'none';
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel);
}

/** 校验工作区内的品牌素材（Logo/二维码/BGM），禁止软链与目录逃逸。 */
export function resolveWorkspaceMediaPath(
  cwd: string,
  relOrAbs: string,
  maxBytes = 25 * 1024 * 1024,
): string {
  const realRoot = realpathSync(cwd);
  const candidate = isAbsolute(relOrAbs) ? resolve(relOrAbs) : resolve(realRoot, relOrAbs);
  if (!existsSync(candidate)) throw new VideoApiError('VIDEO_ASSET_NOT_FOUND');
  const stat = lstatSync(candidate);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size <= 0 || stat.size > maxBytes) {
    throw new VideoApiError('VIDEO_PATH_DENIED');
  }
  const realTarget = realpathSync(candidate);
  if (!inside(realRoot, realTarget)) throw new VideoApiError('VIDEO_PATH_DENIED');
  return realTarget;
}

export function sanitizeHexColor(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (!HEX_COLOR.test(trimmed)) throw new VideoApiError('VIDEO_COMPOSE_INVALID_COLOR');
  return trimmed.toLowerCase();
}

/** 读取本机项目级 `.evowork/brand-vi.json`（永不上传云端）。 */
export function loadBrandVi(cwd: string): BrandViConfig {
  const file = join(realpathSync(cwd), '.evowork', 'brand-vi.json');
  if (!existsSync(file)) return {};
  const stat = lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 64 * 1024) {
    throw new VideoApiError('VIDEO_PATH_DENIED');
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    throw new VideoApiError('VIDEO_BRAND_VI_INVALID');
  }
  const str = (key: string, maxLen = 200): string | undefined => {
    const v = parsed[key];
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, maxLen) : undefined;
  };
  const logoRaw = str('logoPath', 512);
  const qrRaw = str('qrImagePath', 512);
  const fontRaw = str('fontPath', 512);
  return {
    ...(str('brandName', 80) ? { brandName: str('brandName', 80) } : {}),
    ...(str('slogan', 160) ? { slogan: str('slogan', 160) } : {}),
    ...(str('ctaText', 100) ? { ctaText: str('ctaText', 100) } : {}),
    ...(logoRaw ? { logoPath: resolveWorkspaceMediaPath(cwd, logoRaw, 10 * 1024 * 1024) } : {}),
    ...(qrRaw ? { qrImagePath: resolveWorkspaceMediaPath(cwd, qrRaw, 10 * 1024 * 1024) } : {}),
    ...(str('bgColor', 16) ? { bgColor: sanitizeHexColor(str('bgColor', 16), '#0f172a') } : {}),
    ...(str('accentColor', 16)
      ? { accentColor: sanitizeHexColor(str('accentColor', 16), '#2fa37a') }
      : {}),
    ...(str('textColor', 16)
      ? { textColor: sanitizeHexColor(str('textColor', 16), '#ffffff') }
      : {}),
    ...(fontRaw ? { fontPath: resolveWorkspaceMediaPath(cwd, fontRaw, 30 * 1024 * 1024) } : {}),
  };
}

/**
 * 读取本机项目级 `.evowork/brand-vi.json` 的原始展示字段（供设置页可视化表单回填）。
 * 路径字段保持工作区相对路径，避免把绝对路径写进配置。
 */
export function readBrandViRaw(cwd: string): BrandViConfig {
  const realRoot = realpathSync(cwd);
  const file = join(realRoot, '.evowork', 'brand-vi.json');
  if (!existsSync(file)) return {};
  const stat = lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 64 * 1024) {
    throw new VideoApiError('VIDEO_PATH_DENIED');
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    throw new VideoApiError('VIDEO_BRAND_VI_INVALID');
  }
  const str = (key: string, maxLen = 200): string | undefined => {
    const v = parsed[key];
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, maxLen) : undefined;
  };
  return {
    ...(str('brandName', 80) ? { brandName: str('brandName', 80) } : {}),
    ...(str('slogan', 160) ? { slogan: str('slogan', 160) } : {}),
    ...(str('ctaText', 100) ? { ctaText: str('ctaText', 100) } : {}),
    ...(str('logoPath', 512) ? { logoPath: str('logoPath', 512) } : {}),
    ...(str('qrImagePath', 512) ? { qrImagePath: str('qrImagePath', 512) } : {}),
    ...(str('bgColor', 16) ? { bgColor: sanitizeHexColor(str('bgColor', 16), '#0f172a') } : {}),
    ...(str('accentColor', 16)
      ? { accentColor: sanitizeHexColor(str('accentColor', 16), '#2fa37a') }
      : {}),
    ...(str('textColor', 16)
      ? { textColor: sanitizeHexColor(str('textColor', 16), '#ffffff') }
      : {}),
    ...(str('fontPath', 512) ? { fontPath: str('fontPath', 512) } : {}),
  };
}

/** 原子保存本机项目级 `.evowork/brand-vi.json`（严格校验工作区素材边界与色值）。 */
export function saveBrandVi(cwd: string, input: BrandViConfig): BrandViConfig {
  if (!existsSync(cwd)) mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const realRoot = realpathSync(cwd);
  const cleanText = (v: string | undefined, maxLen: number): string | undefined => {
    const t = v?.trim();
    return t ? t.slice(0, maxLen) : undefined;
  };
  const normalizeAssetRel = (raw: string | undefined, maxBytes: number): string | undefined => {
    const t = raw?.trim();
    if (!t) return undefined;
    const resolved = resolveWorkspaceMediaPath(realRoot, t, maxBytes);
    return relative(realRoot, resolved).split(sep).join('/');
  };

  const payload: BrandViConfig = {
    ...(cleanText(input.brandName, 80) ? { brandName: cleanText(input.brandName, 80) } : {}),
    ...(cleanText(input.slogan, 160) ? { slogan: cleanText(input.slogan, 160) } : {}),
    ...(cleanText(input.ctaText, 100) ? { ctaText: cleanText(input.ctaText, 100) } : {}),
    ...(normalizeAssetRel(input.logoPath, 10 * 1024 * 1024)
      ? { logoPath: normalizeAssetRel(input.logoPath, 10 * 1024 * 1024) }
      : {}),
    ...(normalizeAssetRel(input.qrImagePath, 10 * 1024 * 1024)
      ? { qrImagePath: normalizeAssetRel(input.qrImagePath, 10 * 1024 * 1024) }
      : {}),
    ...(input.bgColor?.trim() ? { bgColor: sanitizeHexColor(input.bgColor, '#0f172a') } : {}),
    ...(input.accentColor?.trim()
      ? { accentColor: sanitizeHexColor(input.accentColor, '#2fa37a') }
      : {}),
    ...(input.textColor?.trim() ? { textColor: sanitizeHexColor(input.textColor, '#ffffff') } : {}),
    ...(normalizeAssetRel(input.fontPath, 30 * 1024 * 1024)
      ? { fontPath: normalizeAssetRel(input.fontPath, 30 * 1024 * 1024) }
      : {}),
  };

  const dir = join(realRoot, '.evowork');
  mkdirSync(dir, { recursive: true });
  const target = join(dir, 'brand-vi.json');
  const tmp = join(dir, `.brand-vi.${Date.now()}.tmp`);
  writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  renameSync(tmp, target);
  return payload;
}

/** 计算面向低配办公电脑的推荐编码线程数（保留至少 1 个核心给系统与 EvoWork 界面）。 */
export function recommendedFfmpegThreads(cpuCount = cpus().length): number {
  if (!Number.isFinite(cpuCount) || cpuCount <= 2) return 1;
  return Math.max(1, Math.min(4, Math.floor(cpuCount) - 1));
}

/** 根据最终 MP4 路径推导同目录封面图路径（`render_v1.mp4` → `poster_v1.jpg`）。 */
export function posterPathForVideo(videoPath: string): string {
  const dir = dirname(videoPath);
  const name = basename(videoPath);
  const m = /^render_v(\d+)\.mp4$/i.exec(name);
  if (m) return join(dir, `poster_v${m[1]}.jpg`);
  return join(dir, `${name.replace(/\.[^.]+$/, '')}.poster.jpg`);
}

/** 构造轻量抽帧命令（单线程、宽度上限 640px，供资料库与任务卡片展示视频封面）。 */
export function buildPosterExtractArgs(
  videoPath: string,
  posterPath: string,
  seekSec = 0.5,
): readonly string[] {
  const safeSeek = Math.max(0, Math.min(30, Number.isFinite(seekSec) ? seekSec : 0.5));
  return [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    safeSeek.toFixed(2),
    '-i',
    videoPath,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    '-vf',
    'scale=640:-2',
    '-threads',
    '1',
    posterPath,
  ];
}

export function isValidJpegHeader(bytes: Buffer): boolean {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** 解析目标输出画布像素尺寸（保证偶数以适配 H.264 yuv420p）。 */
export function resolveTargetSize(
  aspectRatio: '16:9' | '9:16' | '1:1',
  resolution: '720p' | '1080p',
): { width: number; height: number } {
  const base = resolution === '1080p' ? 1080 : 720;
  if (aspectRatio === '16:9') return { width: base === 1080 ? 1920 : 1280, height: base };
  if (aspectRatio === '9:16') return { width: base, height: base === 1080 ? 1920 : 1280 };
  return { width: base, height: base };
}

/** 自动探测本机 FFmpeg（不静默降级，找不到时如实返回 available=false）。 */
export function detectFfmpeg(options?: {
  readonly explicitPath?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly bundledCandidates?: readonly string[] | undefined;
}): FfmpegDetection {
  const env = options?.env ?? process.env;
  const envBin = options?.explicitPath?.trim() || env.EVOWORK_FFMPEG_BIN?.trim();
  if (envBin) {
    return existsSync(envBin)
      ? { available: true, path: envBin, source: 'env' }
      : { available: false, path: null, source: 'none' };
  }
  for (const candidate of options?.bundledCandidates ?? []) {
    if (candidate && existsSync(candidate)) {
      return { available: true, path: candidate, source: 'bundled' };
    }
  }
  const sysCandidates =
    process.platform === 'win32'
      ? ['C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe']
      : ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'];
  for (const candidate of sysCandidates) {
    if (existsSync(candidate)) return { available: true, path: candidate, source: 'system' };
  }
  return { available: false, path: null, source: 'none' };
}

/** 查找本机可用的中文字体（优先随包 NotoSansSC，回退系统 CJK 字体）。 */
export function findCjkFont(candidates: readonly string[] = []): string | undefined {
  const defaults =
    process.platform === 'darwin'
      ? [
          '/System/Library/Fonts/Hiragino Sans GB.ttc',
          '/System/Library/Fonts/STHeiti Medium.ttc',
          '/System/Library/Fonts/PingFang.ttc',
        ]
      : process.platform === 'win32'
        ? ['C:\\Windows\\Fonts\\msyh.ttc', 'C:\\Windows\\Fonts\\simhei.ttf']
        : [
            '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
            '/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf',
          ];
  for (const p of [...candidates, ...defaults]) {
    if (p && existsSync(p)) return p;
  }
  return undefined;
}

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const msTotal = Math.round(clamped * 1000);
  const hours = Math.floor(msTotal / 3_600_000);
  const minutes = Math.floor((msTotal % 3_600_000) / 60_000);
  const seconds = Math.floor((msTotal % 60_000) / 1000);
  const ms = msTotal % 1000;
  return (
    String(hours).padStart(2, '0') +
    ':' +
    String(minutes).padStart(2, '0') +
    ':' +
    String(seconds).padStart(2, '0') +
    ',' +
    String(ms).padStart(3, '0')
  );
}

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const csTotal = Math.round(clamped * 100);
  const hours = Math.floor(csTotal / 360_000);
  const minutes = Math.floor((csTotal % 360_000) / 6_000);
  const seconds = Math.floor((csTotal % 6_000) / 100);
  const cs = csTotal % 100;
  return (
    String(hours) +
    ':' +
    String(minutes).padStart(2, '0') +
    ':' +
    String(seconds).padStart(2, '0') +
    '.' +
    String(cs).padStart(2, '0')
  );
}

export function normalizeSubtitles(raw: readonly SubtitleCue[] | undefined): SubtitleCue[] {
  if (!raw || raw.length === 0) return [];
  if (raw.length > 200) throw new VideoApiError('VIDEO_SUBTITLES_INVALID');
  return raw
    .map((cue) => {
      const text = cue.text.replace(/\r\n/g, '\n').trim();
      if (
        !text ||
        text.length > 200 ||
        !Number.isFinite(cue.startSec) ||
        !Number.isFinite(cue.endSec) ||
        cue.startSec < 0 ||
        cue.endSec <= cue.startSec
      ) {
        throw new VideoApiError('VIDEO_SUBTITLES_INVALID');
      }
      return { startSec: cue.startSec, endSec: cue.endSec, text };
    })
    .sort((a, b) => a.startSec - b.startSec);
}

/** 生成标准 UTF-8 SRT 字幕文件（供用户二次导入剪辑软件）。 */
export function buildSrtContent(cues: readonly SubtitleCue[]): string {
  return cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${cue.text}\n`,
    )
    .join('\n');
}

/**
 * 生成精准中文 ASS 字幕文件：
 * - 9:16 竖屏自动抬高 MarginV 避开抖音/视频号底部交互栏安全区；
 * - 使用半透明深底框（BorderStyle=3）确保任何明亮广告画面下中文清晰可读。
 */
export function buildAssContent(
  cues: readonly SubtitleCue[],
  size: { width: number; height: number },
  aspectRatio: '16:9' | '9:16' | '1:1',
  fontName = 'Noto Sans SC',
): string {
  const fontSize = Math.round(
    Math.min(size.width, size.height) * (aspectRatio === '9:16' ? 0.044 : 0.042),
  );
  const marginV =
    aspectRatio === '9:16' ? Math.round(size.height * 0.16) : Math.round(size.height * 0.065);
  const marginH = Math.round(size.width * 0.06);
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${size.width}`,
    `PlayResY: ${size.height}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${fontName},${fontSize},&H00FFFFFF,&H000000FF,&H80000000,&H80000000,0,0,0,0,100,100,1,0,3,12,0,2,${marginH},${marginH},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const lines = cues.map((cue) => {
    const escaped = cue.text
      .replace(/\\/g, '\\\\')
      .replace(/\{/g, '\\{')
      .replace(/\}/g, '\\}')
      .replace(/\n/g, '\\N');
    return `Dialogue: 0,${formatAssTime(cue.startSec)},${formatAssTime(cue.endSec)},Default,,0,0,0,,${escaped}`;
  });
  return [...header, ...lines, ''].join('\n');
}

/** FFmpeg filter 参数路径转义（用于 textfile= / fontfile= / ass=）。 */
export function escapeFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

export interface ComposePlan {
  readonly args: readonly string[];
  readonly srtPath?: string | undefined;
  readonly assPath?: string | undefined;
  readonly width: number;
  readonly height: number;
}

/**
 * 构造确定性的 FFmpeg 多镜拼接 + 精准中文字幕 + 企业品牌尾板命令行计划。
 * 所有中文文案均先写入 UTF-8 临时文件再以 `textfile=` 引用，杜绝命令/滤镜注入与转义乱码。
 */
export function buildFfmpegComposePlan(req: FfmpegComposeRequest): ComposePlan {
  if (!req.clips.length || req.clips.length > 16) {
    throw new VideoApiError('VIDEO_COMPOSE_CLIPS_INVALID');
  }
  mkdirSync(req.workDir, { recursive: true });
  const size = resolveTargetSize(req.aspectRatio, req.resolution);
  const cues = normalizeSubtitles(req.subtitles);
  const font = req.fontPath ?? findCjkFont();

  const inputs: string[] = [];
  const filters: string[] = [];
  let nextInputIdx = 0;

  // 1. 添加所有源镜头输入（无音轨时自动补静音流，防止 concat 报错）
  const clipConcatRefs: string[] = [];
  for (let i = 0; i < req.clips.length; i += 1) {
    const clip = req.clips[i]!;
    const vIdx = nextInputIdx;
    inputs.push('-i', clip.path);
    nextInputIdx += 1;

    filters.push(
      `[${vIdx}:v]scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease,pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,format=yuv420p[v${i}]`,
    );

    if (clip.hasAudio !== false) {
      filters.push(
        `[${vIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,aresample=async=1[a${i}]`,
      );
      clipConcatRefs.push(`[v${i}][a${i}]`);
    } else {
      const aIdx = nextInputIdx;
      const clipDur = Math.max(0.5, Math.min(60, clip.durationSec ?? 5));
      inputs.push('-f', 'lavfi', '-t', clipDur.toFixed(2), '-i', 'anullsrc=r=48000:cl=stereo');
      nextInputIdx += 1;
      filters.push(`[${aIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`);
      clipConcatRefs.push(`[v${i}][a${i}]`);
    }
  }

  // 先拼接正片镜头并按需叠加右上角品牌水印（避免片尾品牌尾板重复出现两个 Logo）
  let mainVideo = '[v0]';
  let mainAudio = '[a0]';
  if (req.clips.length > 1) {
    filters.push(`${clipConcatRefs.join('')}concat=n=${req.clips.length}:v=1:a=1[v_main][a_main]`);
    mainVideo = '[v_main]';
    mainAudio = '[a_main]';
  }
  if (req.watermarkLogoPath) {
    const wmIdx = nextInputIdx;
    inputs.push('-i', req.watermarkLogoPath);
    nextInputIdx += 1;
    const wmW = Math.round(Math.min(size.width, size.height) * 0.11);
    const pad = Math.round(Math.min(size.width, size.height) * 0.035);
    filters.push(`[${wmIdx}:v]scale=${wmW}:-1,format=rgba,colorchannelmixer=aa=0.85[wm]`);
    filters.push(`${mainVideo}[wm]overlay=W-w-${pad}:${pad},format=yuv420p[v_wm]`);
    mainVideo = '[v_wm]';
  }

  // 2. 企业品牌尾板（Brand Outro Card）
  let hasOutro = false;
  if (
    req.outro &&
    (req.outro.brandName || req.outro.slogan || req.outro.ctaText || req.outro.logoPath)
  ) {
    hasOutro = true;
    const outroDur = Math.max(2, Math.min(8, Math.round(req.outro.durationSec ?? 3)));
    const bgHex = sanitizeHexColor(req.outro.bgColor, '#0f172a').replace('#', '0x');
    const accentHex = sanitizeHexColor(req.outro.accentColor, '#2fa37a').replace('#', '0x');
    const textHex = sanitizeHexColor(req.outro.textColor, '#ffffff').replace('#', '0x');

    const bgIdx = nextInputIdx;
    inputs.push(
      '-f',
      'lavfi',
      '-i',
      `color=c=${bgHex}:s=${size.width}x${size.height}:r=30:d=${outroDur}`,
    );
    nextInputIdx += 1;

    const silentIdx = nextInputIdx;
    inputs.push('-f', 'lavfi', '-t', String(outroDur), '-i', 'anullsrc=r=48000:cl=stereo');
    nextInputIdx += 1;

    let currentVideo = `[${bgIdx}:v]`;
    let stage = 0;

    if (req.outro.logoPath) {
      const logoIdx = nextInputIdx;
      inputs.push('-i', req.outro.logoPath);
      nextInputIdx += 1;
      const logoW = Math.round(Math.min(size.width, size.height) * 0.18);
      filters.push(`[${logoIdx}:v]scale=${logoW}:-1[outro_logo]`);
      const next = `[outro_s${++stage}]`;
      filters.push(`${currentVideo}[outro_logo]overlay=(W-w)/2:H*0.20${next}`);
      currentVideo = next;
    }

    const fontClause = font ? `fontfile='${escapeFilterPath(font)}':` : '';
    const titleSize = Math.round(Math.min(size.width, size.height) * 0.068);
    const sloganSize = Math.round(Math.min(size.width, size.height) * 0.04);
    const ctaSize = Math.round(Math.min(size.width, size.height) * 0.036);

    if (req.outro.brandName) {
      const tf = join(req.workDir, 'outro-brand.txt');
      writeFileSync(tf, req.outro.brandName, 'utf8');
      const next = `[outro_s${++stage}]`;
      filters.push(
        `${currentVideo}drawtext=${fontClause}textfile='${escapeFilterPath(tf)}':fontcolor=${textHex}:fontsize=${titleSize}:x=(w-text_w)/2:y=h*0.42${next}`,
      );
      currentVideo = next;
    }

    if (req.outro.slogan) {
      const tf = join(req.workDir, 'outro-slogan.txt');
      writeFileSync(tf, req.outro.slogan, 'utf8');
      const next = `[outro_s${++stage}]`;
      filters.push(
        `${currentVideo}drawtext=${fontClause}textfile='${escapeFilterPath(tf)}':fontcolor=${textHex}@0.88:fontsize=${sloganSize}:x=(w-text_w)/2:y=h*0.54${next}`,
      );
      currentVideo = next;
    }

    if (req.outro.ctaText) {
      const tf = join(req.workDir, 'outro-cta.txt');
      writeFileSync(tf, req.outro.ctaText, 'utf8');
      const next = `[outro_s${++stage}]`;
      filters.push(
        `${currentVideo}drawtext=${fontClause}textfile='${escapeFilterPath(tf)}':fontcolor=${textHex}:fontsize=${ctaSize}:box=1:boxcolor=${accentHex}@0.95:boxborderw=18:x=(w-text_w)/2:y=h*0.66${next}`,
      );
      currentVideo = next;
    }

    if (req.outro.qrImagePath) {
      const qrIdx = nextInputIdx;
      inputs.push('-i', req.outro.qrImagePath);
      nextInputIdx += 1;
      const qrSize = Math.round(Math.min(size.width, size.height) * 0.16);
      filters.push(`[${qrIdx}:v]scale=${qrSize}:${qrSize}[outro_qr]`);
      const next = `[outro_s${++stage}]`;
      filters.push(`${currentVideo}[outro_qr]overlay=(W-w)/2:H*0.76${next}`);
      currentVideo = next;
    }

    filters.push(`${currentVideo}format=yuv420p[v_outro]`);
    filters.push(`[${silentIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo[a_outro]`);
  }

  // 3. 正片与品牌尾板拼接
  let finalVideo = mainVideo;
  let finalAudio = mainAudio;
  if (hasOutro) {
    filters.push(`${mainVideo}${mainAudio}[v_outro][a_outro]concat=n=2:v=1:a=1[v_cat][a_cat]`);
    finalVideo = '[v_cat]';
    finalAudio = '[a_cat]';
  }

  // 5. 精准中文字幕（ASS 烧录 + SRT 同步留存；附带 fontsdir 确保随包中文字体生效）
  let srtPath: string | undefined;
  let assPath: string | undefined;
  if (cues.length > 0) {
    srtPath = join(req.workDir, 'subtitles.srt');
    assPath = join(req.workDir, 'subtitles.ass');
    const assFontName = font?.toLowerCase().includes('notosanssc')
      ? 'Noto Sans SC'
      : font?.toLowerCase().includes('hiragino')
        ? 'Hiragino Sans GB'
        : font?.toLowerCase().includes('msyh')
          ? 'Microsoft YaHei'
          : 'Noto Sans SC';
    writeFileSync(srtPath, buildSrtContent(cues), 'utf8');
    writeFileSync(assPath, buildAssContent(cues, size, req.aspectRatio, assFontName), 'utf8');
    const fontsDirClause = font ? `:fontsdir='${escapeFilterPath(dirname(font))}'` : '';
    filters.push(`${finalVideo}ass='${escapeFilterPath(assPath)}'${fontsDirClause}[v_sub]`);
    finalVideo = '[v_sub]';
  }

  // 6. 商业旁白配音 + BGM 自动闪避（sidechaincompress ducking）+ 原片环境音混音
  if (req.voiceoverPath) {
    const voIdx = nextInputIdx;
    inputs.push('-i', req.voiceoverPath);
    nextInputIdx += 1;
    const offsetMs = Math.max(
      0,
      Math.min(30_000, Math.round((req.voiceoverOffsetSec ?? 0.25) * 1000)),
    );
    const clipVol = Math.max(0, Math.min(1, req.clipAudioVolume ?? 0.35));
    const delayClause = offsetMs > 0 ? `,adelay=${offsetMs}|${offsetMs}` : '';
    filters.push(`${finalAudio}volume=${clipVol.toFixed(2)}[a_bed]`);
    filters.push(
      `[${voIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo${delayClause}[vo_norm]`,
    );

    if (req.bgmPath) {
      const bgmIdx = nextInputIdx;
      inputs.push('-stream_loop', '-1', '-i', req.bgmPath);
      nextInputIdx += 1;
      const vol = Math.max(0.05, Math.min(0.6, req.bgmVolume ?? 0.24));
      filters.push(
        `[${bgmIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${vol.toFixed(2)}[bgm_base]`,
      );
      if (req.bgmDucking !== false) {
        filters.push('[vo_norm]asplit=2[vo_mix][vo_sc]');
        filters.push(
          '[bgm_base][vo_sc]sidechaincompress=threshold=0.02:ratio=6:attack=80:release=450:makeup=1[bgm_ducked]',
        );
        filters.push(
          '[a_bed][vo_mix][bgm_ducked]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.95[a_mix]',
        );
      } else {
        filters.push(
          '[a_bed][vo_norm][bgm_base]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.95[a_mix]',
        );
      }
      finalAudio = '[a_mix]';
    } else {
      filters.push(
        '[a_bed][vo_norm]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a_mix]',
      );
      finalAudio = '[a_mix]';
    }
  } else if (req.bgmPath) {
    const bgmIdx = nextInputIdx;
    inputs.push('-stream_loop', '-1', '-i', req.bgmPath);
    nextInputIdx += 1;
    const vol = Math.max(0.05, Math.min(0.6, req.bgmVolume ?? 0.18));
    filters.push(`[${bgmIdx}:a]volume=${vol.toFixed(2)}[bgm]`);
    filters.push(`${finalAudio}[bgm]amix=inputs=2:duration=first:dropout_transition=2[a_mix]`);
    finalAudio = '[a_mix]';
  }

  const threads =
    req.threads !== undefined && Number.isFinite(req.threads)
      ? Math.max(1, Math.min(8, Math.round(req.threads)))
      : recommendedFfmpegThreads();

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    ...inputs,
    '-filter_complex',
    filters.join(';'),
    '-map',
    finalVideo,
    '-map',
    finalAudio,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '21',
    '-threads',
    String(threads),
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    '-f',
    'mp4',
    req.outputPath,
  ];

  return {
    args,
    ...(srtPath ? { srtPath } : {}),
    ...(assPath ? { assPath } : {}),
    width: size.width,
    height: size.height,
  };
}

export const defaultFfmpegRunner: FfmpegRunner = (bin, args, signal) =>
  new Promise((resolvePromise, reject) => {
    const child = execFile(
      bin,
      [...args],
      { maxBuffer: 8 * 1024 * 1024, signal },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new VideoApiError(signal.aborted ? 'VIDEO_CANCELLED' : 'VIDEO_FFMPEG_FAILED'));
          return;
        }
        resolvePromise({ stderr: String(stderr ?? '') });
      },
    );
    // 低配办公机友好：降低子进程调度优先级，避免压片期间卡住桌面与会议应用
    if (child.pid) {
      try {
        setPriority(child.pid, 10);
      } catch {
        // 平台或受限环境不支持调整优先级时静默继续
      }
    }
    child.on('error', () => {
      reject(new VideoApiError('VIDEO_FFMPEG_UNAVAILABLE'));
    });
  });
