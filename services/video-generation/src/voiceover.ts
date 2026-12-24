import { execFile } from 'node:child_process';
import { TTS_MAX_SEGMENT_CHARS, TTS_MAX_TEXT_CHARS, VideoApiError } from '@evowork/gateway';
import type { SubtitleCue } from './compose.js';

export const VOICEOVER_MAX_SEGMENTS = 40;

export interface VoiceoverSegmentTiming {
  readonly text: string;
  readonly durationMs: number;
}

export interface AlignedSubtitlesResult {
  readonly cues: SubtitleCue[];
  readonly totalDurationSec: number;
}

/**
 * 将中英文广告旁白脚本按句末标点与换行拆分为适合逐句配音和字幕对齐的片段。
 * 保留自然阅读节奏，单句过长时在逗号/空格处二次切分。
 */
export function splitVoiceoverScript(script: string): string[] {
  const normalized = script.replace(/\r\n/g, '\n').trim();
  if (!normalized || normalized.length > TTS_MAX_TEXT_CHARS) {
    throw new VideoApiError('VIDEO_VOICEOVER_SCRIPT_INVALID');
  }
  const rawSentences: string[] = [];
  for (const paragraph of normalized.split('\n')) {
    const line = paragraph.trim();
    if (!line) continue;
    const parts = line.match(/[^。！？!?；;]+[。！？!?；;]?/g) ?? [line];
    for (const part of parts) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      if (cleaned.length <= 42) {
        rawSentences.push(cleaned);
      } else {
        // 过长长句在逗号/顿号处切分，避免单条字幕屏幕溢行
        const subParts = cleaned.match(/[^，,、]+[，,、]?/g) ?? [cleaned];
        let buf = '';
        for (const sub of subParts) {
          if (buf && (buf + sub).length > 36) {
            rawSentences.push(buf.trim());
            buf = sub;
          } else {
            buf += sub;
          }
        }
        if (buf.trim()) rawSentences.push(buf.trim());
      }
    }
  }
  const segments = rawSentences
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= TTS_MAX_SEGMENT_CHARS);
  if (segments.length === 0 || segments.length > VOICEOVER_MAX_SEGMENTS) {
    throw new VideoApiError('VIDEO_VOICEOVER_SCRIPT_INVALID');
  }
  return segments;
}

/** 根据各句真实音频时长与句间气口（pauseMs）生成毫秒级精准对齐字幕。 */
export function buildAlignedSubtitles(
  segments: readonly VoiceoverSegmentTiming[],
  options?: { readonly offsetSec?: number | undefined; readonly pauseMs?: number | undefined },
): AlignedSubtitlesResult {
  const offsetMs = Math.max(0, Math.round((options?.offsetSec ?? 0.25) * 1000));
  const pauseMs = Math.max(0, Math.min(2000, Math.round(options?.pauseMs ?? 220)));
  const cues: SubtitleCue[] = [];
  let cursorMs = offsetMs;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const durMs = Math.max(300, Math.round(seg.durationMs));
    const startSec = Math.round(cursorMs) / 1000;
    const endSec = Math.round(cursorMs + durMs) / 1000;
    cues.push({ startSec, endSec, text: seg.text });
    cursorMs += durMs + (i < segments.length - 1 ? pauseMs : 0);
  }
  return {
    cues,
    totalDurationSec: Math.round(cursorMs) / 1000,
  };
}

/** 仅在服务商未返回 duration 且未探测到媒体流时长时使用的保守字数估算（毫秒）。 */
export function estimateSpeechDurationMs(text: string, speed = 1.0): number {
  const safeSpeed = Math.max(0.5, Math.min(2.0, Number.isFinite(speed) ? speed : 1.0));
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const words = (text.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length;
  const punct = (text.match(/[，,、。！？!?；;：:]/g) ?? []).length;
  const rawMs = cjk * 225 + words * 310 + punct * 110 + 200;
  return Math.max(600, Math.round(rawMs / safeSpeed));
}

/** 使用随包 FFmpeg 自身探测音频真实时长（无需额外打包 ffprobe）。 */
export function probeAudioDurationMs(ffmpegBin: string, audioPath: string): Promise<number | null> {
  return new Promise((resolvePromise) => {
    execFile(
      ffmpegBin,
      ['-hide_banner', '-i', audioPath],
      { timeout: 10_000, maxBuffer: 1024 * 1024 },
      (_error, _stdout, stderr) => {
        const text = String(stderr ?? '');
        const match = /Duration:\s*(\d{2}):(\d{2}):(\d{2})\.(\d{2})/.exec(text);
        if (!match) {
          resolvePromise(null);
          return;
        }
        const hours = Number(match[1]);
        const minutes = Number(match[2]);
        const seconds = Number(match[3]);
        const centis = Number(match[4]);
        const ms = (hours * 3600 + minutes * 60 + seconds) * 1000 + centis * 10;
        resolvePromise(Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null);
      },
    );
  });
}

/** 构造将多句配音片段按 pauseMs 气口拼接为单条 48kHz 立体声 AAC (.m4a) 旁白轨的 FFmpeg 命令。 */
export function buildVoiceoverConcatArgs(
  segmentPaths: readonly string[],
  outputPath: string,
  pauseMs = 220,
): readonly string[] {
  if (segmentPaths.length === 0) {
    throw new VideoApiError('VIDEO_VOICEOVER_SCRIPT_INVALID');
  }
  const safePauseSec = Math.max(0, Math.min(2, pauseMs / 1000));
  const inputs: string[] = [];
  const filters: string[] = [];
  const refs: string[] = [];
  let idx = 0;

  for (let i = 0; i < segmentPaths.length; i += 1) {
    const segIdx = idx++;
    inputs.push('-i', segmentPaths[i]!);
    filters.push(`[${segIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo[s${i}]`);
    refs.push(`[s${i}]`);

    if (i < segmentPaths.length - 1 && safePauseSec > 0) {
      const gapIdx = idx++;
      inputs.push('-f', 'lavfi', '-t', safePauseSec.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo');
      filters.push(`[${gapIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo[g${i}]`);
      refs.push(`[g${i}]`);
    }
  }

  const filterComplex =
    refs.length === 1
      ? `${filters.join(';')};${refs[0]}acopy[vo_out]`
      : `${filters.join(';')};${refs.join('')}concat=n=${refs.length}:v=0:a=1[vo_out]`;

  return [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    ...inputs,
    '-filter_complex',
    filterComplex,
    '-map',
    '[vo_out]',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-threads',
    '1',
    outputPath,
  ];
}
