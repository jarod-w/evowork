import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { VideoApiError } from '@evowork/gateway';
import { createArtifactRepo, openStore } from '@evowork/store';
import {
  buildAssContent,
  buildFfmpegComposePlan,
  buildSrtContent,
  createVideoService,
  loadBrandVi,
  posterPathForVideo,
  readBrandViRaw,
  recommendedFfmpegThreads,
  resolveTargetSize,
  saveBrandVi,
  type VideoContext,
} from '../src/index.js';

const tempDirs: string[] = [];
function makeCwd(): string {
  const dir = mkdtempSync(join(tmpdir(), 'evowork-vid-v2-'));
  tempDirs.push(dir);
  return dir;
}

const VALID_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);

const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function ctx(cwd: string, callId = 'c1', threadId = 't1'): VideoContext {
  return {
    threadId,
    turnId: 'turn1',
    callId,
    cwd,
    model: 'local-ffmpeg',
    baseUrl: 'local://ffmpeg',
  };
}

describe('V2 本机轻量 FFmpeg 多镜拼接 + 精准中文字幕 + 企业品牌尾板（设计 29）', () => {
  it('生成标准 SRT 与带 9:16 竖屏安全区抬高的 ASS 中文字幕', () => {
    const cues = [
      { startSec: 0, endSec: 3.5, text: 'EvoPod Air 99.2% 智能降噪' },
      { startSec: 3.5, endSec: 7.25, text: '充一次用一周\n离线实时会议纪要' },
    ];
    const srt = buildSrtContent(cues);
    expect(srt).toContain('00:00:00,000 --> 00:00:03,500');
    expect(srt).toContain('00:00:03,500 --> 00:00:07,250');

    const size169 = resolveTargetSize('16:9', '1080p');
    const size916 = resolveTargetSize('9:16', '1080p');
    expect(size169).toEqual({ width: 1920, height: 1080 });
    expect(size916).toEqual({ width: 1080, height: 1920 });

    const ass169 = buildAssContent(cues, size169, '16:9');
    const ass916 = buildAssContent(cues, size916, '9:16');
    expect(ass169).toContain('PlayResX: 1920');
    expect(ass916).toContain('PlayResY: 1920');
    // 9:16 竖屏底部安全区 MarginV (307) 必须显著高于 16:9 (70)
    expect(ass916).toContain(',307,1');
    expect(ass169).toContain(',70,1');
    expect(ass916).toContain('充一次用一周\\N离线实时会议纪要');
  });

  it('品牌 VI 读取严格校验路径边界与颜色格式，防止目录逃逸与滤镜注入', () => {
    const cwd = makeCwd();
    mkdirSync(join(cwd, '.evowork'), { recursive: true });
    writeFileSync(
      join(cwd, '.evowork', 'brand-vi.json'),
      JSON.stringify({ logoPath: '../../etc/passwd' }),
    );
    expect(() => loadBrandVi(cwd)).toThrow(VideoApiError);

    writeFileSync(
      join(cwd, '.evowork', 'brand-vi.json'),
      JSON.stringify({ bgColor: '#000000;system(id)' }),
    );
    expect(() => loadBrandVi(cwd)).toThrow('VIDEO_COMPOSE_INVALID_COLOR');

    writeFileSync(join(cwd, 'logo.png'), VALID_PNG);
    writeFileSync(
      join(cwd, '.evowork', 'brand-vi.json'),
      JSON.stringify({
        brandName: 'EvoWork',
        slogan: '让每一次会议都清晰高效',
        ctaText: '企业新品首发 ¥1,299',
        logoPath: 'logo.png',
        bgColor: '#0f172a',
        accentColor: '#2fa37a',
      }),
    );
    const vi = loadBrandVi(cwd);
    expect(vi.brandName).toBe('EvoWork');
    expect(vi.logoPath?.endsWith('logo.png')).toBe(true);
  });

  it('构造多镜拼接 + 品牌尾板 + 水印 + 中文字幕 + BGM 完整 FFmpeg 滤镜计划', () => {
    const cwd = makeCwd();
    const c1 = join(cwd, 's1.mp4');
    const c2 = join(cwd, 's2.mp4');
    const logo = join(cwd, 'logo.png');
    const bgm = join(cwd, 'bgm.mp3');
    writeFileSync(c1, VALID_MP4);
    writeFileSync(c2, VALID_MP4);
    writeFileSync(logo, VALID_PNG);
    writeFileSync(bgm, Buffer.from('fake-mp3'));

    const workDir = join(cwd, 'work');
    const plan = buildFfmpegComposePlan({
      clips: [
        { path: c1, hasAudio: true },
        { path: c2, hasAudio: false },
      ],
      aspectRatio: '9:16',
      resolution: '1080p',
      outputPath: join(cwd, 'out.mp4'),
      workDir,
      subtitles: [{ startSec: 0, endSec: 4, text: '黄金三秒开场：拒绝杂音' }],
      outro: {
        brandName: 'EvoPod Air',
        slogan: 'AI 降噪会议麦克风',
        ctaText: '立即体验 ¥1,299',
        durationSec: 3,
        logoPath: logo,
      },
      watermarkLogoPath: logo,
      bgmPath: bgm,
      bgmVolume: 0.2,
    });

    const fcIdx = plan.args.indexOf('-filter_complex');
    expect(fcIdx).toBeGreaterThan(-1);
    const fc = plan.args[fcIdx + 1]!;
    expect(fc).toContain('scale=1080:1920:force_original_aspect_ratio=decrease');
    // 正片先拼接并叠加角落水印，再与品牌尾板拼接，避免尾板出现重复 Logo
    expect(fc).toContain('concat=n=2:v=1:a=1[v_main][a_main]');
    expect(fc).toContain('[v_main][wm]overlay=');
    expect(fc).toContain('[v_wm][a_main][v_outro][a_outro]concat=n=2:v=1:a=1[v_cat][a_cat]');
    expect(fc).toContain('drawtext=');
    expect(fc).toContain("ass='");
    expect(fc).toContain('amix=inputs=2:duration=first');
    // 低配办公机友好参数：veryfast + crf 21 + 线程上限
    expect(plan.args).toContain('veryfast');
    expect(plan.args).toContain('21');
    expect(plan.args).toContain('-threads');
    expect(recommendedFfmpegThreads(2)).toBe(1);
    expect(recommendedFfmpegThreads(4)).toBe(3);
    expect(recommendedFfmpegThreads(16)).toBe(4);
    expect(existsSync(join(workDir, 'outro-brand.txt'))).toBe(true);
    expect(readFileSync(join(workDir, 'outro-cta.txt'), 'utf8')).toBe('立即体验 ¥1,299');
  });

  it('saveBrandVi 原子写入 .evowork/brand-vi.json 并规范化工作区相对路径', () => {
    const cwd = makeCwd();
    mkdirSync(join(cwd, 'assets'), { recursive: true });
    const logo = join(cwd, 'assets', 'logo.png');
    writeFileSync(logo, VALID_PNG);

    const saved = saveBrandVi(cwd, {
      brandName: 'EvoWork 智造',
      slogan: '企业视频工作台',
      ctaText: '扫码预约',
      logoPath: logo,
      bgColor: '#0F172A',
      accentColor: '#2FA37A',
    });
    expect(saved.logoPath).toBe('assets/logo.png');
    expect(saved.bgColor).toBe('#0f172a');
    expect(readBrandViRaw(cwd).brandName).toBe('EvoWork 智造');
    expect(loadBrandVi(cwd).logoPath?.endsWith('assets/logo.png')).toBe(true);
  });

  it('默认工作区目录尚未创建时，保存品牌 VI 会先建目录再写入', () => {
    const cwd = join(makeCwd(), 'workspaces');
    expect(existsSync(cwd)).toBe(false);
    const saved = saveBrandVi(cwd, { brandName: '默认目录品牌' });
    expect(saved.brandName).toBe('默认目录品牌');
    expect(readBrandViRaw(cwd).brandName).toBe('默认目录品牌');
  });

  it('未检测到 FFmpeg 时如实报 VIDEO_FFMPEG_UNAVAILABLE，不伪造成片', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const clip = join(cwd, 'clip.mp4');
    writeFileSync(clip, VALID_MP4);

    const service = createVideoService({
      db: store.db,
      ask: async () => true,
      submit: async () => ({ providerTaskId: 't', status: 'queued', model: 'm' }),
      poll: async () => ({ providerTaskId: 't', status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
      valid: () => true,
      ffmpegPath: join(cwd, 'nonexistent-ffmpeg'),
    });

    const ref = service.registerClip(cwd, clip, 't1');
    await expect(
      service.composeLocal(ctx(cwd), { clipRefs: [ref], aspectRatio: '16:9' }),
    ).rejects.toThrow('VIDEO_FFMPEG_UNAVAILABLE');
  });

  it('端到端本地多镜合成递增版本（render_v1/v2 永不覆写）、留存 SRT/分镜快照且不耗云端额度', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const fakeFfmpeg = join(cwd, 'ffmpeg');
    writeFileSync(fakeFfmpeg, '#!/bin/sh\n');
    const c1 = join(cwd, 's1.mp4');
    const c2 = join(cwd, 's2.mp4');
    writeFileSync(c1, VALID_MP4);
    writeFileSync(c2, VALID_MP4);

    let cloudAskCalls = 0;
    let cloudSubmitCalls = 0;
    const executedArgs: (readonly string[])[] = [];

    const service = createVideoService({
      db: store.db,
      ask: async () => {
        cloudAskCalls += 1;
        return true;
      },
      submit: async () => {
        cloudSubmitCalls += 1;
        return { providerTaskId: 't', status: 'queued', model: 'm' };
      },
      poll: async () => ({ providerTaskId: 't', status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
      valid: () => true,
      ffmpegPath: fakeFfmpeg,
      runFfmpeg: async (_bin, args) => {
        executedArgs.push(args);
        const outPath = args[args.length - 1]!;
        if (outPath.endsWith('.jpg')) {
          writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
        } else {
          writeFileSync(outPath, VALID_MP4);
        }
        return { stderr: '' };
      },
    });

    const ref1 = service.registerClip(cwd, c1, 't1');
    const ref2 = service.registerClip(cwd, c2, 't1');

    // v1: 16:9 横屏成片
    const v1 = await service.composeLocal(ctx(cwd, 'c-v1'), {
      clipRefs: [ref1, ref2],
      aspectRatio: '16:9',
      resolution: '1080p',
      subtitles: [{ startSec: 0, endSec: 5, text: '新品首发，清晰降噪' }],
      outro: { brandName: 'EvoPod Air', slogan: '让每一次会议都清晰高效', ctaText: '¥1,299' },
    });
    expect(v1.status).toBe('completed');
    expect(v1.operation_kind).toBe('compose_local');
    expect(v1.output_path?.endsWith('render_v1.mp4')).toBe(true);
    const composeOutputs = executedArgs
      .map((args) => args[args.length - 1]!)
      .filter((path) => path.includes('render_v'));
    expect(composeOutputs.length).toBeGreaterThan(0);
    expect(composeOutputs.every((path) => path.endsWith('.mp4'))).toBe(true);
    expect(cloudAskCalls).toBe(0);
    expect(cloudSubmitCalls).toBe(0);

    // v2: 改片尾价格并切 9:16 竖屏重渲（¥0、保留 v1 不覆写）
    const v2 = await service.composeLocal(ctx(cwd, 'c-v2'), {
      clipRefs: [ref1, ref2],
      aspectRatio: '9:16',
      resolution: '1080p',
      subtitles: [{ startSec: 0, endSec: 5, text: '新品首发，清晰降噪' }],
      outro: { brandName: 'EvoPod Air', slogan: '限时企业团购', ctaText: '¥1,099' },
    });
    expect(v2.status).toBe('completed');
    expect(v2.parent_id).toBe(v1.id);
    expect(v2.output_path?.endsWith('render_v2.mp4')).toBe(true);
    expect(v1.output_path && existsSync(v1.output_path)).toBe(true);
    expect(v2.output_path && existsSync(v2.output_path)).toBe(true);
    expect(
      existsSync(join(cwd, 'artifacts', 'videos', 'compositions', 't1', 'subtitles_v2.srt')),
    ).toBe(true);
    expect(
      existsSync(join(cwd, 'artifacts', 'videos', 'compositions', 't1', 'storyboard_v2.json')),
    ).toBe(true);
    // 自动抽取封面图 poster_v1.jpg / poster_v2.jpg
    expect(v1.output_path && existsSync(posterPathForVideo(v1.output_path))).toBe(true);
    expect(v2.output_path && existsSync(posterPathForVideo(v2.output_path))).toBe(true);
    expect(executedArgs.filter((a) => !a[a.length - 1]!.endsWith('.jpg'))).toHaveLength(2);

    const artifacts = createArtifactRepo(store.db).listForThread('t1');
    expect(artifacts.filter((a) => a.artifactType === 'video')).toHaveLength(2);

    // 跨任务引用 clipRef 必须拒绝
    await expect(
      service.composeLocal(ctx(cwd, 'c-cross', 't-other'), { clipRefs: [ref1] }),
    ).rejects.toThrow('VIDEO_REFERENCE_CROSS_THREAD');
  });

  it('本机合成全局串行队列（并发上限 1），防止低配电脑多路同时压片卡顿', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const fakeFfmpeg = join(cwd, 'ffmpeg');
    writeFileSync(fakeFfmpeg, '#!/bin/sh\n');
    const c1 = join(cwd, 's1.mp4');
    writeFileSync(c1, VALID_MP4);

    let activeEncodes = 0;
    let peakEncodes = 0;
    const service = createVideoService({
      db: store.db,
      ask: async () => true,
      submit: async () => ({ providerTaskId: 't', status: 'queued', model: 'm' }),
      poll: async () => ({ providerTaskId: 't', status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
      valid: () => true,
      ffmpegPath: fakeFfmpeg,
      runFfmpeg: async (_bin, args) => {
        const outPath = args[args.length - 1]!;
        if (outPath.endsWith('.jpg')) {
          writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
          return { stderr: '' };
        }
        activeEncodes += 1;
        peakEncodes = Math.max(peakEncodes, activeEncodes);
        await new Promise((r) => setTimeout(r, 30));
        writeFileSync(outPath, VALID_MP4);
        activeEncodes -= 1;
        return { stderr: '' };
      },
    });

    const ref1 = service.registerClip(cwd, c1, 't1');
    const [a, b] = await Promise.all([
      service.composeLocal(ctx(cwd, 'c-par-1'), { clipRefs: [ref1], aspectRatio: '16:9' }),
      service.composeLocal(ctx(cwd, 'c-par-2'), { clipRefs: [ref1], aspectRatio: '9:16' }),
    ]);
    expect(a.status).toBe('completed');
    expect(b.status).toBe('completed');
    expect(peakEncodes).toBe(1);
  });

  it('随包 FFmpeg 能完成本机合成，输出路径必须能被识别为 MP4', async () => {
    const ffmpeg = join(
      import.meta.dirname,
      '../../../build/ffmpeg',
      process.platform === 'darwin'
        ? `mac-${process.arch}`
        : process.platform === 'win32'
          ? `win-${process.arch}`
          : `linux-${process.arch}`,
      process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
    );
    if (!existsSync(ffmpeg)) {
      throw new Error(`缺少随包 FFmpeg：${ffmpeg}`);
    }
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const clip = join(cwd, 'clip.mp4');
    execFileSync(
      ffmpeg,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=320x240:d=1',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=stereo',
        '-shortest',
        '-pix_fmt',
        'yuv420p',
        '-c:v',
        'libx264',
        '-c:a',
        'aac',
        clip,
      ],
      { stdio: 'pipe' },
    );

    const service = createVideoService({
      db: store.db,
      ask: async () => true,
      submit: async () => ({ providerTaskId: 't', status: 'queued', model: 'm' }),
      poll: async () => ({ providerTaskId: 't', status: 'succeeded', hasDownload: true }),
      download: async () => readFileSync(clip),
      valid: () => true,
      ffmpegPath: ffmpeg,
    });
    const ref = service.registerClip(cwd, clip, 't1');
    const composed = await service.composeLocal(ctx(cwd, 'c-real-ffmpeg'), {
      clipRefs: [ref],
      aspectRatio: '16:9',
      resolution: '720p',
    });
    expect(composed.status).toBe('completed');
    expect(composed.error_code).toBeNull();
    expect(composed.output_path?.endsWith('render_v1.mp4')).toBe(true);
    expect(composed.output_path && existsSync(composed.output_path)).toBe(true);
  });
});
