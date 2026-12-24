import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStore } from '@evowork/store';
import {
  buildAlignedSubtitles,
  buildFfmpegComposePlan,
  buildVoiceoverConcatArgs,
  createVideoService,
  splitVoiceoverScript,
  type VideoContext,
} from '../src/index.js';

const tempDirs: string[] = [];
function makeCwd(): string {
  const dir = mkdtempSync(join(tmpdir(), 'evowork-vid-tts-'));
  tempDirs.push(dir);
  return dir;
}

const VALID_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);
const FAKE_MP3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10]);

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function ctx(cwd: string, callId = 'c1', threadId = 't1', model = 'video-tts'): VideoContext {
  return {
    threadId,
    turnId: 'turn1',
    callId,
    cwd,
    model,
    baseUrl:
      model === 'local-ffmpeg' ? 'local://ffmpeg' : 'https://openspeech.bytedance.com/api/v1/tts',
  };
}

describe('V2.5 受控商业中文旁白配音 + 句级精准字幕 + BGM 自动闪避（设计 29 · VID-Q8）', () => {
  it('按中英文标点与长度规则切分广告旁白，并按真实毫秒时长生成无漂移对齐字幕', () => {
    const segs = splitVoiceoverScript(
      'EvoPod Air 新品首发！99.2% 智能会议降噪。\n充一次用一周，限时首发价 299 元。',
    );
    expect(segs).toEqual([
      'EvoPod Air 新品首发！',
      '99.2% 智能会议降噪。',
      '充一次用一周，限时首发价 299 元。',
    ]);

    const aligned = buildAlignedSubtitles(
      [
        { text: segs[0]!, durationMs: 1800 },
        { text: segs[1]!, durationMs: 2100 },
        { text: segs[2]!, durationMs: 2400 },
      ],
      { offsetSec: 0.25, pauseMs: 200 },
    );
    expect(aligned.cues).toEqual([
      { startSec: 0.25, endSec: 2.05, text: segs[0] },
      { startSec: 2.25, endSec: 4.35, text: segs[1] },
      { startSec: 4.55, endSec: 6.95, text: segs[2] },
    ]);
    expect(aligned.totalDurationSec).toBe(6.95);
  });

  it('FFmpeg 合成计划在同时有旁白与 BGM 时启用 sidechaincompress 自动闪避与 alimiter 防爆音', () => {
    const cwd = makeCwd();
    const clip = join(cwd, 's1.mp4');
    const vo = join(cwd, 'vo.m4a');
    const bgm = join(cwd, 'bgm.mp3');
    writeFileSync(clip, VALID_MP4);
    writeFileSync(vo, FAKE_MP3);
    writeFileSync(bgm, FAKE_MP3);

    const plan = buildFfmpegComposePlan({
      clips: [{ path: clip, hasAudio: true, durationSec: 5 }],
      aspectRatio: '9:16',
      resolution: '1080p',
      outputPath: join(cwd, 'out.mp4'),
      workDir: join(cwd, 'work'),
      voiceoverPath: vo,
      voiceoverOffsetSec: 0.3,
      clipAudioVolume: 0.3,
      bgmPath: bgm,
      bgmVolume: 0.25,
      bgmDucking: true,
    });

    const fc = plan.args[plan.args.indexOf('-filter_complex') + 1]!;
    expect(fc).toContain('volume=0.30[a_bed]');
    expect(fc).toContain('adelay=300|300');
    expect(fc).toContain('[vo_norm]asplit=2[vo_mix][vo_sc]');
    expect(fc).toContain('[bgm_base][vo_sc]sidechaincompress=threshold=0.02:ratio=6');
    expect(fc).toContain(
      '[a_bed][vo_mix][bgm_ducked]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.95[a_mix]',
    );

    const concatArgs = buildVoiceoverConcatArgs([vo, bgm], join(cwd, 'merged.m4a'), 220);
    expect(concatArgs.join(' ')).toContain('anullsrc=r=48000:cl=stereo');
    expect(concatArgs.join(' ')).toContain('concat=n=3:v=0:a=1[vo_out]');
  });

  it('审批拒绝后零 TTS 出网；批准后逐句合成、落盘对齐 SRT，并在本地合成时自动继承字幕且隔离跨任务引用', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const fakeFfmpeg = join(cwd, 'ffmpeg');
    writeFileSync(fakeFfmpeg, '#!/bin/sh\n');
    const clip = join(cwd, 's1.mp4');
    const bgm = join(cwd, 'bgm.mp3');
    writeFileSync(clip, VALID_MP4);
    writeFileSync(bgm, FAKE_MP3);

    let approve = false;
    let ttsCalls = 0;
    const durations = [1600, 2200];

    const service = createVideoService({
      db: store.db,
      ask: async () => approve,
      submit: async () => ({ providerTaskId: 't', status: 'queued', model: 'm' }),
      poll: async () => ({ providerTaskId: 't', status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
      synthesizeTts: async (req) => {
        const idx = ttsCalls;
        ttsCalls += 1;
        return {
          audioBase64: FAKE_MP3.toString('base64'),
          format: 'mp3',
          durationMs: durations[idx] ?? 1500,
          voice: req.voice ?? 'zh_female_shuangkuaisisi_moon_bigtts',
        };
      },
      valid: () => true,
      ffmpegPath: fakeFfmpeg,
      runFfmpeg: async (_bin, args) => {
        const outPath = args[args.length - 1]!;
        if (outPath.endsWith('.jpg')) {
          writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
        } else if (outPath.endsWith('.m4a')) {
          writeFileSync(outPath, FAKE_MP3);
        } else {
          writeFileSync(outPath, VALID_MP4);
        }
        return { stderr: '' };
      },
    });

    // 1. 拒绝审批 → 零 TTS 出网
    await expect(
      service.synthesizeVoiceover(ctx(cwd, 'vo-deny'), {
        script: '新品首发！限时特惠 299 元。',
      }),
    ).rejects.toThrow('VIDEO_APPROVAL_DENIED');
    expect(ttsCalls).toBe(0);

    // 2. 批准后合成 2 句旁白 → 生成 voiceover_v1.m4a + 对齐 subtitles_v1.srt + voiceoverRef
    approve = true;
    const vo = await service.synthesizeVoiceover(ctx(cwd, 'vo-ok'), {
      script: '新品首发！限时特惠 299 元。',
      voice: 'zh_female_shuangkuaisisi_moon_bigtts',
      offsetSec: 0.25,
      pauseMs: 200,
    });
    expect(ttsCalls).toBe(2);
    expect(vo.segmentCount).toBe(2);
    expect(vo.version).toBe(1);
    expect(existsSync(vo.voiceoverPath)).toBe(true);
    expect(existsSync(vo.srtPath)).toBe(true);
    expect(vo.subtitles).toEqual([
      { startSec: 0.25, endSec: 1.85, text: '新品首发！' },
      { startSec: 2.05, endSec: 4.25, text: '限时特惠 299 元。' },
    ]);

    // 3. composeLocal 仅传 voiceoverRef（不重复传 subtitles）→ 自动继承精准对齐字幕并落盘
    const clipRef = service.registerClip(cwd, clip, 't1');
    const composed = await service.composeLocal(ctx(cwd, 'comp-vo', 't1', 'local-ffmpeg'), {
      clipRefs: [clipRef],
      aspectRatio: '9:16',
      voiceoverRef: vo.voiceoverRef,
      bgmPath: 'bgm.mp3',
    });
    expect(composed.status).toBe('completed');
    const srt = readFileSync(
      join(cwd, 'artifacts', 'videos', 'compositions', 't1', 'subtitles_v1.srt'),
      'utf8',
    );
    expect(srt).toContain('00:00:00,250 --> 00:00:01,850');
    expect(srt).toContain('限时特惠 299 元。');

    // 4. 跨任务引用 voiceoverRef 必须拒绝
    const otherClip = service.registerClip(cwd, clip, 't-other');
    await expect(
      service.composeLocal(ctx(cwd, 'comp-cross', 't-other', 'local-ffmpeg'), {
        clipRefs: [otherClip],
        voiceoverRef: vo.voiceoverRef,
      }),
    ).rejects.toThrow('VIDEO_REFERENCE_CROSS_THREAD');
  });
});
