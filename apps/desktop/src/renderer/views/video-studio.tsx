import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  FilePreviewView,
  ImportVideoStudioAssetInput,
  ModelOptionView,
  SaveVideoBrandViInput,
  SaveVideoStudioProjectInput,
  StudioComposeLocalInput,
  StudioGenerateShotInput,
  StudioOptimizeScriptInput,
  StudioOptimizeScriptResult,
  StudioPlanScriptInput,
  StudioPlanScriptResult,
  StudioSynthesizeVoiceoverInput,
  StudioSynthesizeVoiceoverResult,
  VideoBrandViView,
  VideoOperationView,
  VideoSettingsView,
  VideoStudioAssetMappingView,
  VideoStudioAssetView,
  VideoStudioEntityView,
  VideoStudioProjectView,
  VideoStudioShotView,
  VideoStudioSubtitleCue,
} from '../../shared/ipc.js';
import { actionErrorText } from '../action-error.js';
import { renderIcon } from '../components/icons.js';
import { Dialog } from '../components/primitives.js';

export interface VideoStudioPorts {
  getVideoSettings?(): Promise<VideoSettingsView>;
  getVideoBrandVi?(input?: { workspacePath?: string }): Promise<VideoBrandViView>;
  saveVideoBrandVi?(input: SaveVideoBrandViInput): Promise<VideoBrandViView>;
  revokeVideoAuthorization?(input: { threadId: string }): Promise<void>;
  acknowledgeVideoOutcome?(input: { operationId: string }): Promise<void>;
  getVideoOperations?(input: { threadId: string }): Promise<VideoOperationView[]>;
  cancelVideoOperation?(input: { threadId: string; operationId: string }): Promise<void>;
  readResultPreview?(input: { artifactId: string }): Promise<FilePreviewView>;
  saveResultFileCopy?(input: { artifactId: string }): Promise<unknown>;
  listVideoStudioProjects?(): Promise<VideoStudioProjectView[]>;
  saveVideoStudioProject?(input: SaveVideoStudioProjectInput): Promise<VideoStudioProjectView>;
  deleteVideoStudioProject?(input: { id: string }): Promise<void>;
  importVideoStudioAsset?(input: ImportVideoStudioAssetInput): Promise<VideoStudioAssetView>;
  studioGenerateShot?(input: StudioGenerateShotInput): Promise<VideoOperationView | null>;
  studioSynthesizeVoiceover?(
    input: StudioSynthesizeVoiceoverInput,
  ): Promise<StudioSynthesizeVoiceoverResult>;
  studioComposeLocal?(input: StudioComposeLocalInput): Promise<VideoOperationView>;
  studioOptimizeScript?(input: StudioOptimizeScriptInput): Promise<StudioOptimizeScriptResult>;
  studioPlanScript?(input: StudioPlanScriptInput): Promise<StudioPlanScriptResult>;
}

type StudioViewMode = 'home' | 'script' | 'shots' | 'final';
type OptGoal = StudioOptimizeScriptInput['goal'];
type Resolution = '480p' | '720p' | '1080p';
type AspectRatio = '16:9' | '9:16';

interface ModelOption {
  readonly id: string;
  readonly name: string;
  readonly upstreamModel: string;
  readonly baseUrl: string;
  readonly hasKey: boolean;
  readonly keySource: 'dedicated' | 'shared-ark' | 'hosted' | 'none';
  readonly keyLast4?: string | undefined;
  readonly supportedResolutions: readonly Resolution[];
}

interface HomeDraftImage {
  readonly id: string;
  readonly file: File;
  readonly name: string;
  readonly previewUrl: string;
}

interface ToastState {
  readonly text: string;
  readonly undo?: (() => void) | undefined;
}

const MAX_PROJECT_REF_IMAGES = 9;
const MAX_SHOT_REF_IMAGES = 4;
const MAX_CONCURRENT_SHOTS = 2;
const TARGET_DURATIONS = [10, 15, 20, 30, 45, 60] as const;
const SHOT_SECONDS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;
const ALL_RESOLUTIONS = ['480p', '720p', '1080p', '4K'] as const;

const SAMPLE_BRIEF =
  'EvoPod Air 新品首发。99.2% 智能会议降噪，充一次用一周，首发价 ¥299。给经常在开放工位开会的企业用户看，最后引导扫码预约演示。';

const SAMPLE_DRAMA_BRIEF = '帮我生成一个母子出行的视频';

const SHOT_SIZES = ['大远景', '远景', '全景', '中景', '中近景', '近景', '特写'] as const;
const BEAUTY_OPTIONS = ['真实', '自然轻修', '质感柔光', '电影胶片'] as const;
const TRANSITION_OPTIONS = ['硬切', '动作承接切', '叠化', '淡入淡出', '匹配剪辑'] as const;
const LIP_SYNC_OPTIONS: readonly {
  readonly value: 'lip' | 'voiceover' | 'none';
  readonly label: string;
  readonly short: string;
}[] = [
  { value: 'lip', label: '口型与台词对位', short: '口型对位' },
  { value: 'voiceover', label: '画外音，不对口型', short: '画外音' },
  { value: 'none', label: '纯画面无台词', short: '纯画面' },
];

function styleDirectionLabel(style: VideoStudioProjectView['scriptStyle']): string {
  if (style === 'drama') return '智能匹配（剧情 · 情景短剧）';
  if (style === 'tech') return '新品发布 · 质感实拍';
  if (style === 'b2b') return '企业解决方案 · 场景叙事';
  return '种草带货 · 快节奏吸睛';
}

function computeShotTimeline(shots: readonly VideoStudioShotView[]): {
  readonly ranges: readonly string[];
  readonly cuts: readonly number[];
  readonly totalSec: number;
} {
  let cursor = 0;
  const ranges: string[] = [];
  const cuts: number[] = [];
  for (let i = 0; i < shots.length; i++) {
    const dur = Math.max(1, Math.round(shots[i]?.durationSec || 5));
    const end = cursor + dur;
    ranges.push(`${cursor}-${end}秒`);
    if (i < shots.length - 1) cuts.push(end);
    cursor = end;
  }
  return { ranges, cuts, totalSec: cursor };
}

function hasDirectorMetadata(project: VideoStudioProjectView): boolean {
  if (project.entities && project.entities.length > 0) return true;
  if (project.sceneContinuity && project.sceneContinuity.trim().length > 0) return true;
  return project.shots.some(
    (s) =>
      Boolean(s.shotSize?.trim()) ||
      Boolean(s.camera?.trim()) ||
      Boolean(s.speaker?.trim()) ||
      Boolean(s.lipSync),
  );
}

function buildMasterContinuityText(project: VideoStudioProjectView): string {
  const timeline = computeShotTimeline(project.shots);
  const parts: string[] = ['严格按下面的分镜生成。'];
  const entities = project.entities ?? [];
  const mappings = project.assetMappings ?? [];
  if (entities.length > 0) {
    const entityParts = entities.map((e) => {
      const boundAsset = mappings.find(
        (m) => m.binding === e.name || (m.binding === '自动' && mappings.length === 1),
      );
      const refClause = boundAsset ? `，形象与[${boundAsset.tag}]中的主体一致` : '';
      const cleanAppearance = e.appearance.trim().replace(/[。.;；]+$/, '');
      return `${e.name}为${cleanAppearance}${refClause}`;
    });
    parts.push(`画面中共${entities.length}个核心主体：${entityParts.join('；')}。`);
  }
  if (project.sceneContinuity?.trim()) {
    const scene = project.sceneContinuity.trim().replace(/[。.]$/, '');
    parts.push(`${scene}。`);
  }
  const beautyPart = project.beauty ? `质感${project.beauty}，` : '';
  const dirPart = project.direction?.trim() || styleDirectionLabel(project.scriptStyle);
  parts.push(`${beautyPart}${project.aspectRatio}画幅，共${timeline.totalSec}秒，${dirPart}。`);
  return parts.join('');
}

function compileDirectorShotPrompt(
  project: VideoStudioProjectView,
  shot: VideoStudioShotView,
  index: number,
): string {
  const basePrompt = shot.prompt.trim();
  if (!hasDirectorMetadata(project)) return basePrompt;
  const timeline = computeShotTimeline(project.shots);
  const range = timeline.ranges[index] ?? `${index * 5}-${(index + 1) * 5}秒`;
  const master = buildMasterContinuityText(project);
  const framing = [shot.shotSize?.trim(), shot.camera?.trim()].filter(Boolean).join('，');
  const refNote = shot.refTag ? `，参考[${shot.refTag}]` : '';
  const dialogue = (shot.narration ?? '').trim();
  let dialogueClause = '';
  if (dialogue && shot.lipSync !== 'none') {
    if (shot.lipSync === 'voiceover') {
      dialogueClause = `${shot.speaker?.trim() || '旁白'}画外音「${dialogue}」，人物不在画面里说话，不对口型。`;
    } else {
      dialogueClause = `${shot.speaker?.trim() || '主角'}说「${dialogue}」，口型与台词对位。`;
    }
  }
  const shotPart = [
    `[镜头${index + 1} ${range}]`,
    framing ? `${framing}${refNote}。` : refNote ? `${refNote.slice(1)}。` : '',
    basePrompt.endsWith('。') || !basePrompt ? basePrompt : `${basePrompt}。`,
    dialogueClause,
  ]
    .filter(Boolean)
    .join(' ');
  const combined = `${master}\n${shotPart}`;
  return combined.length > 7600 ? combined.slice(0, 7600) : combined;
}

const SAMPLE_LINES: readonly (readonly [string, string])[] = [
  [
    'EvoPod Air 新品首发，99.2% 智能会议降噪，让嘈杂办公室瞬间安静。',
    '产品放在简洁桌面上，侧面打光，镜头慢慢推近，看清材质细节。',
  ],
  [
    '开放工位随时开会，背景人声键盘声一键过滤，每句重点清晰直达客户。',
    '明亮的开放办公区，主角从容开会，身后同事柔和虚化。',
  ],
  [
    '轻巧机身充一次用一周，企业新品限时首发价 ¥299，扫码立即预约演示。',
    '近景特写，产品被轻松放进西装口袋，自然光暖色调。',
  ],
];

const EXTRA_LINES: readonly (readonly [string, string])[] = [
  ['即开即用，常用的会议软件都能直接接入。', '桌面近景，产品旁边的电脑正在开视频会议。'],
  ['戴一整天也不压耳朵，连着开会照样轻松。', '主角侧脸近景，边听边记笔记，自然柔光。'],
  ['打开盒盖自动连接，走进会议室就能开口。', '手部特写，打开充电盒，指示灯柔和亮起。'],
  ['电脑和手机自由切换，来电也不会漏接。', '主角从电脑前起身，拿起手机继续通话。'],
  ['走廊里、出租车上，对方听到的还是你的声音。', '主角边走边说，背景人流柔和虚化。'],
  ['充电十分钟，够你开完整个下午的会。', '充电盒放在桌角，光影平稳推移。'],
  ['团队统一采购，设备由管理员集中管理。', '会议桌上整齐摆放多套产品，企业商务质感。'],
  ['日常防汗防泼溅，通勤出差都放心。', '细雨中的街头，主角撑伞自然通话。'],
  ['一年质保，有问题直接换新。', '包装盒正面特写，柔和顶光缓慢拉近。'],
];

const DEFAULT_TTS_VOICES: readonly { id: string; name: string }[] = [
  { id: 'zh_female_shuangkuaisisi_moon_bigtts', name: '爽快思思，活力女声' },
  { id: 'zh_male_wennuanahu_moon_bigtts', name: '温暖阿虎，科技男声' },
  { id: 'zh_female_cancan_mars_bigtts', name: '灿灿，清亮女声' },
];

function supportedResolutionsForModel(id: string, upstream: string): readonly Resolution[] {
  const combined = `${id} ${upstream}`.toLowerCase();
  if (combined.includes('2-6') || combined.includes('2.6')) {
    return ['720p', '1080p'];
  }
  return ['480p', '720p', '1080p'];
}

function fitResolution(supported: readonly Resolution[], wanted: Resolution): Resolution {
  if (supported.includes(wanted)) return wanted;
  return supported[supported.length - 1] ?? '1080p';
}

function ratioLabel(r: string): string {
  return r === '9:16' ? '竖屏 9:16' : '横屏 16:9';
}

function workspaceName(path: string | null | undefined): string {
  if (!path) return '默认工作区';
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function keySourceLabel(source: ModelOption['keySource'], last4?: string): string {
  const suffix = last4 ? ` (****${last4})` : '';
  if (source === 'hosted') return '组织云端托管（无需本地密钥）';
  if (source === 'shared-ark') return `复用共享火山方舟密钥${suffix}`;
  if (source === 'dedicated') return `本机钥匙串 BYOK${suffix}`;
  return '未配置密钥';
}

function formatHost(url: string): string {
  if (url === 'hosted') return '组织云端托管网关';
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function formatElapsed(startMs: number | null | undefined, nowMs: number): string {
  if (!startMs) return '准备中';
  const sec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return min > 0 ? `已用 ${min} 分 ${rem} 秒` : `已用 ${rem} 秒`;
}

function formatTimeStamp(ts: number | null | undefined): string {
  if (!ts) return '刚刚';
  const d = new Date(ts);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `今天 ${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('未能读取所选本地文件。'));
    reader.readAsDataURL(file);
  });
}

function readFileAsBase64(file: File): Promise<string> {
  return readFileAsDataUrl(file).then((res) => {
    const idx = res.indexOf(',');
    return idx >= 0 ? res.slice(idx + 1) : res;
  });
}

function buildSubtitlesFromShots(shots: readonly VideoStudioShotView[]): VideoStudioSubtitleCue[] {
  let cursor = 0.2;
  const cues: VideoStudioSubtitleCue[] = [];
  for (const s of shots) {
    if (!s.included) continue;
    const text = (s.narration ?? '').trim();
    const dur = Math.max(2, s.durationSec);
    if (text) {
      cues.push({
        startSec: Number(cursor.toFixed(2)),
        endSec: Number((cursor + dur - 0.35).toFixed(2)),
        text,
      });
    }
    cursor += dur;
  }
  return cues;
}

function normalizeStudioProject(p: VideoStudioProjectView): VideoStudioProjectView {
  const scriptLines = (p.scriptText ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const shots = Array.isArray(p.shots)
    ? p.shots.map((s, idx) => ({
        ...s,
        id: s.id || `S${idx + 1}`,
        title: s.title || `镜头 ${idx + 1}`,
        narration: s.narration !== undefined ? s.narration : (scriptLines[idx] ?? ''),
        prompt: s.prompt ?? '',
        ...(s.shotSize !== undefined ? { shotSize: s.shotSize } : {}),
        ...(s.camera !== undefined ? { camera: s.camera } : {}),
        ...(s.speaker !== undefined ? { speaker: s.speaker } : {}),
        ...(s.lipSync !== undefined ? { lipSync: s.lipSync } : {}),
        ...(s.refTag !== undefined ? { refTag: s.refTag } : {}),
        resolution: (['480p', '720p', '1080p'].includes(s.resolution)
          ? s.resolution
          : '1080p') as Resolution,
        durationSec: typeof s.durationSec === 'number' ? s.durationSec : 5,
        generateAudio: s.generateAudio !== false,
        included: s.included !== false,
        stale: Boolean(s.stale),
        referenceImageRefs: Array.isArray(s.referenceImageRefs) ? s.referenceImageRefs : [],
        referenceImageNames: Array.isArray(s.referenceImageNames) ? s.referenceImageNames : [],
        referencePreviewUrls: Array.isArray(s.referencePreviewUrls) ? s.referencePreviewUrls : [],
      }))
    : [];
  return {
    ...p,
    aspectRatio: p.aspectRatio === '9:16' ? '9:16' : '16:9',
    resolution: (['480p', '720p', '1080p'].includes(p.resolution)
      ? p.resolution
      : '1080p') as Resolution,
    voiceEnabled: p.voiceEnabled !== false,
    subtitlesEnabled: p.subtitlesEnabled !== false,
    outroEnabled: p.outroEnabled !== false,
    ...(p.entities ? { entities: p.entities } : {}),
    ...(p.assetMappings ? { assetMappings: p.assetMappings } : {}),
    shots,
    subtitles: Array.isArray(p.subtitles) ? p.subtitles : buildSubtitlesFromShots(shots),
  };
}

function buildShotsFromLines(
  lines: readonly string[],
  resolution: Resolution,
  defaultPrompts?: readonly string[],
): VideoStudioShotView[] {
  return lines.map((line, idx) => ({
    id: `S${idx + 1}`,
    title: `镜头 ${idx + 1}`,
    narration: line,
    prompt:
      defaultPrompts?.[idx] ??
      `围绕「${line.slice(0, 18)}」的实拍广告画面，自然光，平稳运镜，突出产品主体与细节。`,
    resolution,
    durationSec: 5,
    generateAudio: true,
    included: true,
    stale: false,
    referenceImageRefs: [],
    referenceImageNames: [],
    referencePreviewUrls: [],
    operationId: null,
  }));
}

interface DraftedDirectorScript {
  readonly title: string;
  readonly brief: string;
  readonly direction?: string;
  readonly beauty?: string;
  readonly bgmMood?: string;
  readonly transition?: string;
  readonly sceneContinuity?: string;
  readonly entities?: readonly VideoStudioEntityView[];
  readonly shots: VideoStudioShotView[];
}

function draftShotsForBrief(
  brief: string,
  durSec: number,
  resolution: Resolution,
  style: VideoStudioProjectView['scriptStyle'],
  refTag: string | undefined,
  directImport: boolean,
): DraftedDirectorScript {
  const trimmed = brief.trim();
  const explicitLines = trimmed
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const titleCandidate = (explicitLines[0] ?? trimmed)
    .split(/[。！？!?.，,\n]/)[0]
    ?.trim()
    .slice(0, 24);
  const title = titleCandidate || '新广告视频';

  // 多行初稿先按行保留原文，除非用户选择直接导入，否则还会提交完整需求策划。
  if (directImport || explicitLines.length >= 2) {
    return {
      title,
      brief: trimmed,
      direction: styleDirectionLabel(style),
      beauty: '真实',
      bgmMood: '智能匹配',
      transition: '硬切',
      shots: buildShotsFromLines(explicitLines, resolution),
    };
  }

  // 内置母子出行情景短剧导演模板
  if (trimmed.includes('母子出行')) {
    const firstTag = refTag || undefined;
    const dramaShots: readonly {
      dur: number;
      size: string;
      cam: string;
      prompt: string;
      speaker: string;
      say: string;
      lip: 'lip' | 'voiceover' | 'none';
      tag?: string | undefined;
    }[] = [
      {
        dur: 4,
        size: '中近景',
        cam: '正面平视机位',
        prompt:
          '机场候机厅蓝色座椅上，人物A与人物B紧挨坐着看向镜头，人物A右耳戴着白色无线耳机，两人都戴着红色圣诞帽，背景玻璃落地窗透入柔和日光',
        speaker: '人物B',
        say: '你看，我们这帽子还挺有气氛吧？',
        lip: 'lip',
        tag: firstTag,
      },
      {
        dur: 4,
        size: '近景',
        cam: '机位稍向人物A倾斜',
        prompt:
          '人物A转头看向身旁的人物B，嘴角带一点浅笑，背后是候机厅玻璃护栏与高挑窗格，自然日光勾勒轮廓',
        speaker: '人物A',
        say: '是挺显眼，全大厅就我们最有节日感。',
        lip: 'lip',
        tag: firstTag,
      },
      {
        dur: 5,
        size: '近景',
        cam: '切到人物B正面',
        prompt:
          '人物B抬手轻扶帽侧冬青红果装饰，笑着看向人物A，深藏青色针织开衫与珍珠耳钉在自然光下细节清晰',
        speaker: '人物B',
        say: '出门嘛，就得有一点小仪式感。',
        lip: 'lip',
        tag: firstTag,
      },
      {
        dur: 4,
        size: '中景',
        cam: '侧面机位沿座椅排面拍摄',
        prompt: '人物A把右耳白色无线耳机往耳内轻轻按稳，转头看向候机厅远处通道与航班显示屏',
        speaker: '人物A',
        say: '好好好，等会儿登机我也不摘。',
        lip: 'lip',
        tag: firstTag,
      },
      {
        dur: 5,
        size: '特写',
        cam: '低角度平视',
        prompt:
          '人物A的手从身侧提起一只深色随身包放到膝上，指尖搭在包带处，圣诞帽白绒边入画，动作自然生活化',
        speaker: '人物B',
        say: '证件和登机牌都在我这儿，你别乱跑。',
        lip: 'voiceover',
      },
      {
        dur: 8,
        size: '中近景',
        cam: '正面略低机位',
        prompt:
          '人物A坐直身体朝人物B比出一个OK手势，人物B侧头笑着看他，两人帽尖自然垂向一侧，候机大厅明亮通透',
        speaker: '人物A',
        say: '知道啦，我就去旁边看看航班屏，马上回来。',
        lip: 'lip',
        tag: firstTag,
      },
    ];
    return {
      title: '母子出行 · 候机短剧',
      brief: trimmed,
      direction: '智能匹配（剧情 · 情景短剧）',
      beauty: '真实',
      bgmMood: '智能匹配（轻快温暖原声）',
      transition: '硬切',
      sceneContinuity:
        '场景依次为机场候机大厅，成排深蓝色联排座椅、玻璃护栏与高挑落地窗，白天自然天光透过窗户洒入，空间明亮通透，手持实拍纪实风格',
      entities: [
        {
          id: 'E1',
          name: '人物A',
          appearance:
            '年轻男性，中国人，黑色短发带齐刘海，身穿浅灰色拉链连帽卫衣，右耳佩戴白色无线耳机，头戴白绒边红色丝绒圣诞帽',
          voice: '男性，少年感偏青年音色，语气轻松随性',
        },
        {
          id: 'E2',
          name: '人物B',
          appearance:
            '中年女性，中国人，深色长发，身穿深藏青色针织开衫、内搭黑色上衣，佩戴珍珠耳钉与银珠项链，头戴饰有绿色冬青与两颗红果的白绒边红色圣诞帽',
          voice: '女性，中年音色，温柔亲切，语气明亮',
        },
      ],
      shots: dramaShots.map((d, idx) => ({
        id: `S${idx + 1}`,
        title: `镜头 ${idx + 1}`,
        narration: d.say,
        prompt: d.prompt,
        shotSize: d.size,
        camera: d.cam,
        speaker: d.speaker,
        lipSync: d.lip,
        ...(d.tag ? { refTag: d.tag } : {}),
        resolution,
        durationSec: d.dur,
        generateAudio: true,
        included: true,
        stale: false,
        referenceImageRefs: [],
        referenceImageNames: [],
        referencePreviewUrls: [],
        operationId: null,
      })),
    };
  }

  // 若是内置示例需求，按时长给出结构化示例段落 + 导演设定
  if (trimmed.includes('EvoPod Air')) {
    const count = Math.max(2, Math.round(durSec / 5));
    const mid =
      count < 3 ? [] : [SAMPLE_LINES[1]!, ...EXTRA_LINES.slice(0, Math.max(0, count - 3))];
    const picked = [SAMPLE_LINES[0]!, ...mid, SAMPLE_LINES[2]!];
    const framings: readonly (readonly [string, string])[] = [
      ['特写', '缓慢推镜'],
      ['中近景', '侧面平视跟拍'],
      ['近景', '自然光微仰拍'],
    ];
    return {
      title: 'EvoPod Air 新品首发',
      brief: trimmed,
      direction: styleDirectionLabel(style),
      beauty: '质感柔光',
      bgmMood: '现代轻科技节奏',
      transition: '硬切',
      sceneContinuity:
        '现代开放式办公空间与极简深灰会议桌面，自然窗光搭配柔和侧逆光，商业广告实拍电影质感',
      entities: [
        {
          id: 'E1',
          name: '主体A',
          appearance:
            '磨砂钛灰极简入耳式商务降噪耳机与鹅卵石造型充电盒，机身带细微金属高光与柔和呼吸指示灯',
          voice: '清脆科技感女声旁白，利落有说服力',
        },
        {
          id: 'E2',
          name: '人物A',
          appearance: '30岁左右都市职场人，身穿深色剪裁合体西装外套配简约白内搭，神态从容专注',
          voice: '沉稳自然商务音色',
        },
      ],
      shots: picked.map(([say, see], idx) => {
        const [size, cam] = framings[idx % framings.length]!;
        return {
          id: `S${idx + 1}`,
          title: `镜头 ${idx + 1}`,
          narration: say,
          prompt: see,
          shotSize: size,
          camera: cam,
          speaker: '旁白',
          lipSync: 'voiceover',
          ...(idx === 0 && refTag ? { refTag } : {}),
          resolution,
          durationSec: 5,
          generateAudio: true,
          included: true,
          stale: false,
          referenceImageRefs: [],
          referenceImageNames: [],
          referencePreviewUrls: [],
          operationId: null,
        };
      }),
    };
  }

  // 普通一句话需求：按句号拆分，生成带景别与机位的结构化分镜初稿
  const sentences = trimmed
    .split(/[。！？!?.；;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const targetCount = Math.max(2, Math.min(12, Math.round(durSec / 5)));
  const lines: string[] = [];
  for (let i = 0; i < targetCount; i++) {
    if (sentences[i]) {
      lines.push(`${sentences[i]}。`);
    } else if (i === 0) {
      lines.push(`${title}，核心亮点一目了然。`);
    } else if (i === targetCount - 1) {
      lines.push(`立即体验 ${title}，欢迎了解更多详情。`);
    } else {
      lines.push(`深入展示 ${title} 的真实使用场景与细节质感。`);
    }
  }
  const framings: readonly (readonly [string, string])[] = [
    ['中近景', '正面平视机位'],
    ['近景', '缓慢推镜'],
    ['特写', '细节微距跟拍'],
    ['中景', '侧面平移跟拍'],
  ];
  return {
    title,
    brief: trimmed,
    direction: styleDirectionLabel(style),
    beauty: '真实',
    bgmMood: '智能匹配',
    transition: '硬切',
    sceneContinuity: `围绕「${title}」的统一实拍主场景，自然光线与一致色调，画面干净通透`,
    entities: [
      {
        id: 'E1',
        name: style === 'drama' ? '人物A' : '主体A',
        appearance: `与需求「${title}」一致的核心人物或产品外观，服饰、材质与色调全片保持统一`,
        voice: style === 'drama' ? '自然生活化口语，语气真挚' : '清晰明快中文旁白，节奏利落',
      },
    ],
    shots: lines.map((line, idx) => {
      const [size, cam] = framings[idx % framings.length]!;
      return {
        id: `S${idx + 1}`,
        title: `镜头 ${idx + 1}`,
        narration: line,
        prompt: `围绕「${line.slice(0, 22)}」的实拍画面，光线自然，主体表情与动作细节清晰`,
        shotSize: size,
        camera: cam,
        speaker: style === 'drama' ? '人物A' : '旁白',
        lipSync: style === 'drama' ? 'lip' : 'voiceover',
        ...(idx === 0 && refTag ? { refTag } : {}),
        resolution,
        durationSec: 5,
        generateAudio: true,
        included: true,
        stale: false,
        referenceImageRefs: [],
        referenceImageNames: [],
        referencePreviewUrls: [],
        operationId: null,
      };
    }),
  };
}

function latestShotOperation(
  operations: readonly VideoOperationView[],
  shot: VideoStudioShotView,
): VideoOperationView | undefined {
  if (shot.operationId) {
    const exact = operations.find((o) => o.id === shot.operationId);
    if (exact) return exact;
  }
  return operations.find((o) => o.operationKind !== 'compose_local' && o.shotId === shot.id);
}

function summarizeProjectCard(
  project: VideoStudioProjectView,
  ops: readonly VideoOperationView[],
): { statusText: string; coverUrl: string | null; targetView: StudioViewMode } {
  const composed = ops.filter(
    (o) => o.operationKind === 'compose_local' && o.status === 'completed',
  );
  const latestComposed = composed[0];
  const shotOps = project.shots.map((s) => latestShotOperation(ops, s));
  const unknownCount = shotOps.filter((o) => o?.status === 'outcomeUnknown').length;
  const failedCount = shotOps.filter((o) => o?.status === 'failed').length;
  const busyCount = shotOps.filter(
    (o) => o?.status === 'queued' || o?.status === 'running' || o?.status === 'submitting',
  ).length;
  const doneCount = shotOps.filter((o) => o?.status === 'completed').length;

  const shotPosterUrl =
    shotOps.find((o) => o?.status === 'completed' && o.posterUrl)?.posterUrl ?? null;
  const coverUrl =
    (latestComposed?.aspectRatio === '9:16' && shotPosterUrl ? shotPosterUrl : null) ??
    latestComposed?.posterUrl ??
    shotPosterUrl ??
    project.shots.find((s) => s.referencePreviewUrls[0])?.referencePreviewUrls[0] ??
    null;

  if (unknownCount > 0) {
    return {
      statusText: `${unknownCount} 个镜头状态未知，需先检查`,
      coverUrl,
      targetView: 'shots',
    };
  }
  if (busyCount > 0) {
    return {
      statusText: `正在生成镜头（已完成 ${doneCount}/${project.shots.length}）`,
      coverUrl,
      targetView: 'shots',
    };
  }
  if (failedCount > 0) {
    return {
      statusText: `${failedCount} 个镜头生成失败，需要处理`,
      coverUrl,
      targetView: 'shots',
    };
  }
  if (latestComposed) {
    return {
      statusText: `已出片 · ${ratioLabel(latestComposed.aspectRatio)} · ${latestComposed.durationSec} 秒`,
      coverUrl,
      targetView: 'final',
    };
  }
  if (doneCount > 0 && doneCount >= project.shots.length) {
    return {
      statusText: '下一步：合成成片',
      coverUrl,
      targetView: 'final',
    };
  }
  if (doneCount > 0) {
    return {
      statusText: `已完成 ${doneCount}/${project.shots.length} 个镜头`,
      coverUrl,
      targetView: 'shots',
    };
  }
  return {
    statusText: `下一步：生成 ${project.shots.length} 个镜头`,
    coverUrl,
    targetView: project.shots.length > 0 ? 'shots' : 'script',
  };
}

export function VideoStudioView({
  resumeProject,
  ports,
  workspacePath,
  defaultChatModelId,
  chatModels,
  onOpenSettings,
  onOpenArtifact,
}: {
  readonly resumeProject?: string | undefined;
  readonly ports: VideoStudioPorts;
  readonly workspacePath?: string | null | undefined;
  readonly defaultChatModelId?: string | undefined;
  readonly chatModels?: readonly ModelOptionView[] | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onOpenArtifact?: ((artifactId: string) => void) | undefined;
}) {
  // 核心状态
  const [settings, setSettings] = useState<VideoSettingsView | null>(null);
  const [projects, setProjects] = useState<VideoStudioProjectView[]>([]);
  const [opsByProject, setOpsByProject] = useState<Record<string, VideoOperationView[]>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<StudioViewMode>('home');
  const [brandVi, setBrandVi] = useState<VideoBrandViView | null>(null);
  const [brandPreviewUrls, setBrandPreviewUrls] = useState<{ logo?: string; qr?: string }>({});
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  // 首页输入草稿
  const [homeBrief, setHomeBrief] = useState('');
  const [homeRatio, setHomeRatio] = useState<AspectRatio>('16:9');
  const [homeDur, setHomeDur] = useState<number>(15);
  const [homeStyle, setHomeStyle] = useState<VideoStudioProjectView['scriptStyle']>('hook');
  const [homeModelId, setHomeModelId] = useState<string>('');
  const [homeRes, setHomeRes] = useState<Resolution>('1080p');
  const [homeDraftImages, setHomeDraftImages] = useState<HomeDraftImage[]>([]);
  const [homeTip, setHomeTip] = useState('');
  const [creatingScript, setCreatingScript] = useState<'plan' | 'import' | null>(null);

  // 第 1 步：脚本 AI 改写与导演策划状态
  const [rewriteMenuOpen, setRewriteMenuOpen] = useState(false);
  const [customRewriteNote, setCustomRewriteNote] = useState('');
  const [rewriting, setRewriting] = useState(false);
  const [rewritePreview, setRewritePreview] = useState<{
    label: string;
    lines: readonly string[];
  } | null>(null);
  const [prevNarrations, setPrevNarrations] = useState<readonly string[] | null>(null);
  const [planningStage, setPlanningStage] = useState<'ready' | 'assets' | 'storyboard'>('ready');
  const [planningVisionUsed, setPlanningVisionUsed] = useState(false);
  const [planFailure, setPlanFailure] = useState<{ projectId: string; message: string } | null>(
    null,
  );
  const [enrichingShotId, setEnrichingShotId] = useState<string | null>(null);
  const [editingShotId, setEditingShotId] = useState<string | null>(null);
  const [showCompiledPrompt, setShowCompiledPrompt] = useState(false);
  const directorAssetInputRef = useRef<HTMLInputElement>(null);

  // 第 2 步：镜头抽屉、单镜播放、客户端队列与状态未知确认
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [drawerAutoPlay, setDrawerAutoPlay] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [shotTip, setShotTip] = useState('');
  const [queuedShotIds, setQueuedShotIds] = useState<readonly string[]>([]);
  const [runningShotIds, setRunningShotIds] = useState<readonly string[]>([]);
  const [ackUnknownShotId, setAckUnknownShotId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // 唯一弹窗：云端镜头生成 K6 确认
  const [confirmBatchShots, setConfirmBatchShots] = useState<readonly VideoStudioShotView[] | null>(
    null,
  );
  const [confirmReason, setConfirmReason] = useState<string | null>(null);
  const [batchAuthChecked, setBatchAuthChecked] = useState(true);

  // 第 3 步：成片预览、历史版本回放、TTS 内联确认
  const [activeSegIndex, setActiveSegIndex] = useState(0);
  const [viewingVersionId, setViewingVersionId] = useState<string | null>(null);
  const [openSettingKey, setOpenSettingKey] = useState<string | null>(null);
  const [composeDirty, setComposeDirty] = useState(true);
  const [composing, setComposing] = useState(false);
  const [ttsConfirmOpen, setTtsConfirmOpen] = useState(false);
  const [ttsRememberChecked, setTtsRememberChecked] = useState(true);
  const [ttsSessionAuth, setTtsSessionAuth] = useState(false);

  // 媒体预览 URL 缓存（按 artifactId 缓存，避免轮询重挂播放器）
  const [videoUrls, setVideoUrls] = useState<Record<string, string>>({});
  const videoUrlInFlight = useRef<Set<string>>(new Set());

  // 轻量底部提示条（替代保存/删除/取消等无必要弹窗）
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelQueueRef = useRef<Set<string>>(new Set());
  const homeFileInputRef = useRef<HTMLInputElement>(null);
  const shotFileInputRef = useRef<HTMLInputElement>(null);
  const bgmFileInputRef = useRef<HTMLInputElement>(null);
  const logoFileInputRef = useRef<HTMLInputElement>(null);
  const qrFileInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((text: string, undo?: () => void) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, undo });
    toastTimerRef.current = setTimeout(
      () => {
        setToast(null);
      },
      undo ? 6000 : 3500,
    );
  }, []);

  // 可用视频模型目录
  const availableModels = useMemo<readonly ModelOption[]>(() => {
    if (settings?.configuredModels?.length) {
      return settings.configuredModels.map((m) => ({
        id: m.id,
        name: m.name,
        upstreamModel: m.upstreamModel,
        baseUrl: m.baseUrl,
        hasKey: m.hasKey,
        keySource: m.keySource,
        keyLast4: m.keyLast4,
        supportedResolutions: supportedResolutionsForModel(m.id, m.upstreamModel),
      }));
    }
    if (!settings) return [];
    const list = settings.models.length
      ? settings.models
      : settings.model
        ? [{ id: settings.model, name: settings.model }]
        : [];
    return list.map((m) => ({
      id: m.id,
      name: m.name,
      upstreamModel: m.id,
      baseUrl: settings.baseUrl,
      hasKey: settings.hasKey,
      keySource: settings.keySource,
      supportedResolutions: supportedResolutionsForModel(m.id, m.id),
    }));
  }, [settings]);

  const hasConfiguredModel = useMemo(
    () => availableModels.some((m) => m.hasKey) || Boolean(settings?.enabled && settings?.hasKey),
    [availableModels, settings],
  );

  const project = useMemo(
    () => projects.find((p) => p.id === activeId) ?? null,
    [projects, activeId],
  );

  const operations = useMemo(
    () => (project ? (opsByProject[project.id] ?? []) : []),
    [opsByProject, project],
  );

  const chatLabel = (id: string) => chatModels?.find((m) => m.id === id)?.label || id;
  const planModelLabel = defaultChatModelId ? chatLabel(defaultChatModelId) : '默认对话模型';

  const effectiveWorkspace = project?.workspacePath ?? workspacePath ?? null;

  const findModel = useCallback(
    (modelId?: string | null): ModelOption | null => {
      if (modelId) {
        const hit = availableModels.find((m) => m.id === modelId);
        if (hit) return hit;
      }
      return availableModels.find((m) => m.id === settings?.model) ?? availableModels[0] ?? null;
    },
    [availableModels, settings?.model],
  );

  const projectModel = useMemo(() => findModel(project?.modelId), [findModel, project?.modelId]);

  const homeModel = useMemo(
    () => findModel(homeModelId || settings?.model),
    [findModel, homeModelId, settings?.model],
  );

  const shotModelOf = useCallback(
    (shot: VideoStudioShotView): ModelOption | null => findModel(shot.modelId ?? project?.modelId),
    [findModel, project?.modelId],
  );

  const remainingAuthorizedRaw = useMemo(
    () => operations.find((o) => o.remainingAuthorized !== undefined)?.remainingAuthorized,
    [operations],
  );
  const remainingAuthorized = remainingAuthorizedRaw ?? 0;

  const composedOps = useMemo(
    () => operations.filter((o) => o.operationKind === 'compose_local' && o.status === 'completed'),
    [operations],
  );

  const shotOpsMap = useMemo(() => {
    const map = new Map<string, VideoOperationView>();
    if (!project) return map;
    for (const s of project.shots) {
      const op = latestShotOperation(operations, s);
      if (op) map.set(s.id, op);
    }
    return map;
  }, [operations, project]);

  const selectedShot = useMemo(
    () => project?.shots.find((s) => s.id === selectedShotId) ?? null,
    [project, selectedShotId],
  );

  const selectedShotIndex = useMemo(
    () =>
      project && selectedShotId ? project.shots.findIndex((s) => s.id === selectedShotId) : -1,
    [project, selectedShotId],
  );

  // 持久化项目（防抖或立即）
  const persistProject = useCallback(
    (next: VideoStudioProjectView, immediate = false) => {
      const normalized = normalizeStudioProject(next);
      setProjects((prev) => {
        const exists = prev.some((p) => p.id === normalized.id);
        return exists
          ? prev.map((p) => (p.id === normalized.id ? normalized : p))
          : [normalized, ...prev];
      });
      if (!ports.saveVideoStudioProject) return;
      setSaveState('saving');
      const runSave = () => {
        void ports
          .saveVideoStudioProject?.({
            id: normalized.id,
            title: normalized.title,
            workspacePath: normalized.workspacePath,
            ...(normalized.modelId !== undefined ? { modelId: normalized.modelId } : {}),
            lastPlanModelId: normalized.lastPlanModelId,
            aspectRatio: normalized.aspectRatio,
            resolution: normalized.resolution,
            scriptText: normalized.shots.map((s) => (s.narration ?? '').trim()).join('\n'),
            scriptStyle: normalized.scriptStyle,
            targetDurationSec: normalized.targetDurationSec,
            ...(normalized.brief !== undefined ? { brief: normalized.brief } : {}),
            ...(normalized.direction !== undefined ? { direction: normalized.direction } : {}),
            ...(normalized.beauty !== undefined ? { beauty: normalized.beauty } : {}),
            ...(normalized.bgmMood !== undefined ? { bgmMood: normalized.bgmMood } : {}),
            ...(normalized.transition !== undefined ? { transition: normalized.transition } : {}),
            ...(normalized.sceneContinuity !== undefined
              ? { sceneContinuity: normalized.sceneContinuity }
              : {}),
            ...(normalized.entities !== undefined ? { entities: normalized.entities } : {}),
            ...(normalized.assetMappings !== undefined
              ? { assetMappings: normalized.assetMappings }
              : {}),
            shots: normalized.shots,
            subtitles: normalized.subtitles,
            voiceoverRef: normalized.voiceoverRef,
            voiceEnabled: normalized.voiceEnabled,
            subtitlesEnabled: normalized.subtitlesEnabled,
            outroEnabled: normalized.outroEnabled,
            ttsVoice: normalized.ttsVoice,
            ttsSpeed: normalized.ttsSpeed,
            bgmPath: normalized.bgmPath,
            bgmName: normalized.bgmName,
            bgmDucking: normalized.bgmDucking,
            watermarkEnabled: normalized.watermarkEnabled,
          })
          .then(() => {
            setSaveState('saved');
          })
          .catch(() => {
            setSaveState('saved');
          });
      };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (immediate) runSave();
      else saveTimerRef.current = setTimeout(runSave, 350);
    },
    [ports],
  );

  const refreshProjectOps = useCallback(
    async (projectId: string): Promise<VideoOperationView[]> => {
      if (!ports.getVideoOperations) return [];
      try {
        const rows = await ports.getVideoOperations({ threadId: projectId });
        setOpsByProject((prev) => ({ ...prev, [projectId]: rows }));
        return rows;
      } catch {
        return [];
      }
    },
    [ports],
  );

  const ensureVideoUrl = useCallback(
    (artifactId: string | null | undefined) => {
      if (!artifactId || !ports.readResultPreview) return;
      if (videoUrls[artifactId] || videoUrlInFlight.current.has(artifactId)) return;
      videoUrlInFlight.current.add(artifactId);
      void ports
        .readResultPreview({ artifactId })
        .then((preview) => {
          const url = preview.content;
          if (preview.kind === 'video' && url) {
            setVideoUrls((prev) =>
              prev[artifactId] === url ? prev : { ...prev, [artifactId]: url },
            );
          }
        })
        .catch(() => {
          // 预览加载失败时回退封面
        })
        .finally(() => {
          videoUrlInFlight.current.delete(artifactId);
        });
    },
    [ports, videoUrls],
  );

  // 首次挂载加载配置、项目列表、品牌 VI 以及每个项目的最新状态
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [cfg, list, vi] = await Promise.all([
          ports.getVideoSettings?.() ?? Promise.resolve(null),
          ports.listVideoStudioProjects?.() ?? Promise.resolve([]),
          ports.getVideoBrandVi?.(workspacePath ? { workspacePath } : undefined) ??
            Promise.resolve(null),
        ]);
        if (!alive) return;
        setSettings(cfg);
        setBrandVi(vi);
        if (cfg?.model) {
          setHomeModelId(cfg.model);
          const supported = supportedResolutionsForModel(cfg.model, cfg.model);
          setHomeRes((prev) => fitResolution(supported, prev));
        }
        const normalized = list.map(normalizeStudioProject);
        setProjects(normalized);
        if (resumeProject) {
          const project = normalized.find((p) => p.id === resumeProject);
          if (!project) {
            showToast('视频项目已不存在');
            return;
          }
          const ops = (await ports.getVideoOperations?.({ threadId: project.id })) ?? [];
          if (!alive) return;
          setActiveId(project.id);
          setOpsByProject((prev) => ({ ...prev, [project.id]: ops }));
          setView(summarizeProjectCard(project, ops).targetView);
          setComposeDirty(
            !ops.some((o) => o.operationKind === 'compose_local' && o.status === 'completed'),
          );
          showToast('已恢复原项目。请核对已完成和生成中的镜头，再继续生成。');
        }
        if (ports.getVideoOperations && normalized.length > 0) {
          const pairs = await Promise.all(
            normalized.slice(0, 12).map(async (p) => {
              try {
                const rows = await ports.getVideoOperations!({ threadId: p.id });
                return [p.id, rows] as const;
              } catch {
                return [p.id, [] as VideoOperationView[]] as const;
              }
            }),
          );
          if (!alive) return;
          setOpsByProject((prev) => {
            const next = { ...prev };
            for (const [id, rows] of pairs) next[id] = rows;
            return next;
          });
        }
      } catch {
        if (alive) showToast('未能加载视频工作室数据，请重试');
      }
    })();
    return () => {
      alive = false;
    };
  }, [ports, showToast, workspacePath, resumeProject]);

  // 活动项目轮询操作状态
  useEffect(() => {
    if (!project || view === 'home') return;
    void refreshProjectOps(project.id);
    const hasBusy =
      runningShotIds.length > 0 ||
      queuedShotIds.length > 0 ||
      operations.some((o) =>
        [
          'awaitingApproval',
          'submitting',
          'queued',
          'running',
          'downloading',
          'composing',
        ].includes(o.status),
      );
    if (!hasBusy) return;
    const id = setInterval(() => {
      void refreshProjectOps(project.id);
    }, 4000);
    return () => clearInterval(id);
  }, [operations, project, queuedShotIds.length, refreshProjectOps, runningShotIds.length, view]);

  // 运行中镜头秒级计时器
  const anyShotBusy = useMemo(() => {
    if (!project) return false;
    if (runningShotIds.length > 0 || queuedShotIds.length > 0) return true;
    return project.shots.some((s) => {
      const st = shotOpsMap.get(s.id)?.status;
      return st === 'submitting' || st === 'queued' || st === 'running' || st === 'downloading';
    });
  }, [project, queuedShotIds.length, runningShotIds.length, shotOpsMap]);

  useEffect(() => {
    if (!anyShotBusy) return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [anyShotBusy]);

  // 预拉取需要播放的视频 URL（选中镜头 & 成片历史版本）
  useEffect(() => {
    if (selectedShot) {
      const op = shotOpsMap.get(selectedShot.id);
      if (op?.status === 'completed' && op.artifactId) ensureVideoUrl(op.artifactId);
    }
  }, [ensureVideoUrl, selectedShot, shotOpsMap]);

  useEffect(() => {
    if (view !== 'final') return;
    const targetOp = viewingVersionId
      ? composedOps.find((o) => o.id === viewingVersionId)
      : composedOps[0];
    if (targetOp?.artifactId) ensureVideoUrl(targetOp.artifactId);
    if (project) {
      for (const s of project.shots) {
        const op = shotOpsMap.get(s.id);
        if (op?.status === 'completed' && op.artifactId) ensureVideoUrl(op.artifactId);
      }
    }
  }, [composedOps, ensureVideoUrl, project, shotOpsMap, view, viewingVersionId]);

  // Esc 关闭改写菜单 / 内联确认 / 抽屉
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || confirmBatchShots) return;
      if (rewriteMenuOpen) setRewriteMenuOpen(false);
      else if (ttsConfirmOpen) setTtsConfirmOpen(false);
      else if (selectedShotId) {
        setSelectedShotId(null);
        setDrawerAutoPlay(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmBatchShots, rewriteMenuOpen, selectedShotId, ttsConfirmOpen]);

  // 卸载清理定时器与本地 blob URL
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  /* -------------------- 首页操作 -------------------- */

  async function handlePickHomeImages(fileList: FileList | readonly File[] | null) {
    if (!fileList?.length) return;
    const files = Array.from(fileList).filter(
      (f) => !f.type || f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name),
    );
    if (files.length === 0) return;
    const room = MAX_PROJECT_REF_IMAGES - homeDraftImages.length;
    if (room <= 0) {
      setHomeTip(`最多上传 ${MAX_PROJECT_REF_IMAGES} 张项目参考图。`);
      return;
    }
    const chosen = files.slice(0, room);
    const accepted: HomeDraftImage[] = [];
    for (let i = 0; i < chosen.length; i++) {
      const file = chosen[i]!;
      try {
        const previewUrl = await readFileAsDataUrl(file);
        accepted.push({
          id: `${Date.now()}_${i}_${file.name}`,
          file,
          name: file.name,
          previewUrl,
        });
      } catch {
        // 忽略无法读取的文件
      }
    }
    if (accepted.length > 0) {
      setHomeDraftImages((prev) => [...prev, ...accepted]);
    }
    setHomeTip(
      files.length > room
        ? `项目最多 ${MAX_PROJECT_REF_IMAGES} 张参考图，多选的 ${files.length - room} 张没有添加。`
        : '',
    );
  }

  function handleRemoveHomeImage(id: string) {
    setHomeDraftImages((prev) => prev.filter((item) => item.id !== id));
    setHomeTip('');
  }

  function applyDirectorPlanToProject(
    base: VideoStudioProjectView,
    plan: StudioPlanScriptResult,
  ): VideoStudioProjectView {
    const mappingsByTag = new Map<string, VideoStudioAssetMappingView>();
    const existingMappings = base.assetMappings ?? [];
    for (const m of existingMappings) {
      mappingsByTag.set(m.tag, m);
    }
    const nextMappings: VideoStudioAssetMappingView[] = existingMappings.map((m) => {
      const bound = plan.assetBindings?.find((b) => b.tag === m.tag);
      return bound
        ? {
            ...m,
            binding: bound.binding || m.binding,
            note: bound.note || m.note,
          }
        : m;
    });
    for (const m of nextMappings) mappingsByTag.set(m.tag, m);

    const existingById = new Map(base.shots.map((s) => [s.id, s]));
    const mappedShots: VideoStudioShotView[] = plan.shots.map((s, idx) => {
      const prev = existingById.get(`S${idx + 1}`) ?? base.shots[idx];
      // 按本镜 refTag 与画面描述中引用的 [ImageN] 精准匹配素材（单镜严格不超过 MAX_SHOT_REF_IMAGES）
      const mentionedTags: string[] = [];
      if (s.refTag && mappingsByTag.has(s.refTag)) mentionedTags.push(s.refTag);
      for (const m of s.prompt.matchAll(/\[(Image\d+)\]/g)) {
        const tag = m[1];
        if (tag && mappingsByTag.has(tag) && !mentionedTags.includes(tag)) {
          mentionedTags.push(tag);
        }
      }
      const targetedAssets = mentionedTags
        .map((t) => mappingsByTag.get(t))
        .filter((a): a is VideoStudioAssetMappingView => Boolean(a && a.referenceRef))
        .slice(0, MAX_SHOT_REF_IMAGES);

      let refRefs: string[];
      let refNames: string[];
      let refUrls: string[];
      if (targetedAssets.length > 0) {
        refRefs = targetedAssets.map((a) => a.referenceRef!);
        refNames = targetedAssets.map((a) => a.fileName);
        refUrls = targetedAssets.map((a) => a.previewUrl ?? '');
      } else if (prev?.referenceImageRefs?.length) {
        refRefs = prev.referenceImageRefs.slice(0, MAX_SHOT_REF_IMAGES);
        refNames = prev.referenceImageNames.slice(0, MAX_SHOT_REF_IMAGES);
        refUrls = prev.referencePreviewUrls.slice(0, MAX_SHOT_REF_IMAGES);
      } else if (idx === 0 && nextMappings[0]?.referenceRef) {
        refRefs = [nextMappings[0].referenceRef];
        refNames = [nextMappings[0].fileName];
        refUrls = [nextMappings[0].previewUrl ?? ''];
      } else {
        refRefs = [];
        refNames = [];
        refUrls = [];
      }
      return {
        id: prev?.id || `S${idx + 1}`,
        title: `镜头 ${idx + 1}`,
        narration: s.narration,
        prompt: s.prompt,
        shotSize: s.shotSize,
        camera: s.camera,
        speaker: s.speaker,
        lipSync: s.lipSync,
        ...(s.refTag ? { refTag: s.refTag } : {}),
        resolution: prev?.resolution ?? base.resolution,
        durationSec: s.durationSec,
        generateAudio: prev?.generateAudio ?? true,
        included: prev?.included ?? true,
        stale: prev?.operationId ? true : false,
        referenceImageRefs: refRefs,
        referenceImageNames: refNames,
        referencePreviewUrls: refUrls,
        operationId: prev?.operationId ?? null,
      };
    });

    return normalizeStudioProject({
      ...base,
      title: plan.title || base.title,
      lastPlanModelId: plan.modelUsed,
      direction: plan.direction || base.direction,
      beauty: plan.beauty || base.beauty,
      bgmMood: plan.bgmMood || base.bgmMood,
      transition: plan.transition || base.transition,
      sceneContinuity: plan.sceneContinuity || base.sceneContinuity,
      entities: plan.entities.length > 0 ? plan.entities : base.entities,
      assetMappings: nextMappings,
      shots: mappedShots,
      scriptText: mappedShots.map((s) => (s.narration ?? '').trim()).join('\n'),
      subtitles: buildSubtitlesFromShots(mappedShots),
    });
  }

  function reportPlanFailure(projectId: string, error: unknown) {
    const message = actionErrorText(error, '请检查对话模型配置和网络连接。').replace(
      /^Error:\s*/,
      '',
    );
    setPlanFailure({ projectId, message });
  }

  async function handleStartFromHome(mode: 'plan' | 'import') {
    const brief = homeBrief.trim();
    if (!brief || creatingScript) return;
    setCreatingScript(mode);
    setPlanFailure(null);
    setPlanningVisionUsed(false);
    try {
      const firstRefTag = homeDraftImages.length > 0 ? 'Image1' : undefined;
      const drafted = draftShotsForBrief(
        brief,
        homeDur,
        homeRes,
        homeStyle,
        firstRefTag,
        mode === 'import',
      );
      let fallbackError: unknown;
      let fallbackModelId: string | undefined;
      let shots = drafted.shots;

      // 旧版仅有旁白优化接口时保留兼容路径，直接导入不调用任何模型。
      if (mode === 'plan' && !ports.studioPlanScript && ports.studioOptimizeScript) {
        try {
          const opt = await ports.studioOptimizeScript({
            script: brief,
            goal: 'hook',
            style: homeStyle,
            targetDurationSec: homeDur,
            customNote: `请写成 ${Math.max(2, Math.round(homeDur / 5))} 行分镜旁白，每行 1 句对应 1 个镜头。`,
            ...(defaultChatModelId ? { modelId: defaultChatModelId } : {}),
          });
          const aiLines = opt.optimizedScript
            .split(/\r?\n+/)
            .map((l) => l.trim())
            .filter(Boolean);
          if (aiLines.length < 2) throw new Error('对话模型未返回有效的分镜脚本。');
          shots = buildShotsFromLines(aiLines, homeRes);
          fallbackModelId = opt.modelUsed;
        } catch (error) {
          fallbackError = error;
        }
      } else if (mode === 'plan' && !ports.studioPlanScript) {
        fallbackError = new Error('当前环境未接通 AI 分镜策划服务。');
      }

      const defaultVoice = settings?.ttsVoice ?? DEFAULT_TTS_VOICES[0]!.id;
      const modelId = homeModel?.id;
      const input: SaveVideoStudioProjectInput = {
        title: drafted.title,
        lastPlanModelId: fallbackModelId,
        workspacePath: workspacePath ?? null,
        ...(modelId ? { modelId } : {}),
        aspectRatio: homeRatio,
        resolution: homeRes,
        scriptText: shots.map((s) => s.narration ?? '').join('\n'),
        scriptStyle: homeStyle,
        targetDurationSec: homeDur,
        brief: drafted.brief,
        ...(drafted.direction ? { direction: drafted.direction } : {}),
        ...(drafted.beauty ? { beauty: drafted.beauty } : {}),
        ...(drafted.bgmMood ? { bgmMood: drafted.bgmMood } : {}),
        ...(drafted.transition ? { transition: drafted.transition } : {}),
        ...(drafted.sceneContinuity ? { sceneContinuity: drafted.sceneContinuity } : {}),
        ...(drafted.entities ? { entities: drafted.entities } : {}),
        shots,
        subtitles: buildSubtitlesFromShots(shots),
        voiceoverRef: null,
        voiceEnabled: settings?.ttsEnabled !== false,
        subtitlesEnabled: true,
        outroEnabled: true,
        ttsVoice: defaultVoice,
        ttsSpeed: 1.05,
        bgmPath: '',
        bgmName: '',
        bgmDucking: true,
        watermarkEnabled: true,
      };

      let saved: VideoStudioProjectView;
      if (ports.saveVideoStudioProject) {
        saved = normalizeStudioProject(await ports.saveVideoStudioProject(input));
      } else {
        saved = normalizeStudioProject({
          ...input,
          id: `studio_${Date.now()}`,
          workspacePath: workspacePath ?? null,
          voiceoverRef: null,
          ttsVoice: defaultVoice,
          ttsSpeed: 1.05,
          bgmPath: '',
          bgmName: '',
          bgmDucking: true,
          watermarkEnabled: true,
          updatedAt: Date.now(),
        });
      }

      // 如果首页挂了参考图，批量导入并生成 [Image1..] 映射
      const uploadedAssets: VideoStudioAssetMappingView[] = [];
      if (homeDraftImages.length > 0 && ports.importVideoStudioAsset) {
        setPlanningStage('assets');
        for (const item of homeDraftImages) {
          try {
            const base64 = await readFileAsBase64(item.file);
            const asset = await ports.importVideoStudioAsset({
              studioId: saved.id,
              ...(saved.workspacePath ? { workspacePath: saved.workspacePath } : {}),
              kind: 'image',
              fileName: item.name,
              dataBase64: base64,
            });
            const tag = `Image${uploadedAssets.length + 1}`;
            uploadedAssets.push({
              tag,
              fileName: asset.fileName,
              relativePath: asset.relativePath,
              ...(asset.previewUrl ? { previewUrl: asset.previewUrl } : {}),
              ...(asset.referenceRef ? { referenceRef: asset.referenceRef } : {}),
              binding: '自动',
              note: '补充参考图，按文中引用它的要求使用，不采用图中的文字。',
            });
          } catch {
            // 单张失败不阻断建项目
          }
        }
        if (uploadedAssets.length > 0) {
          // 全部图片进入项目素材池（最多 9 张），单个初始镜头最多默认挂载前 4 张，等待导演策划精准分配
          const defaultShotAssets = uploadedAssets
            .filter((a): a is VideoStudioAssetMappingView & { referenceRef: string } =>
              Boolean(a.referenceRef),
            )
            .slice(0, MAX_SHOT_REF_IMAGES);
          const refIds = defaultShotAssets.map((a) => a.referenceRef);
          const refNames = defaultShotAssets.map((a) => a.fileName);
          const refUrls = defaultShotAssets.map((a) => a.previewUrl ?? '');
          saved = normalizeStudioProject({
            ...saved,
            assetMappings: uploadedAssets,
            shots: saved.shots.map((s) => ({
              ...s,
              referenceImageRefs: refIds,
              referenceImageNames: refNames,
              referencePreviewUrls: refUrls,
            })),
          });
          persistProject(saved, true);
        }
      }

      setHomeDraftImages([]);
      setHomeBrief('');
      setHomeTip('');
      setProjects((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
      setActiveId(saved.id);
      setSelectedShotId(null);
      setEditingShotId(null);
      setRewritePreview(null);
      setPrevNarrations(null);
      setViewingVersionId(null);
      setComposeDirty(true);
      setTtsConfirmOpen(false);
      setView('script');

      if (fallbackError) reportPlanFailure(saved.id, fallbackError);
      if (mode === 'plan' && ports.studioPlanScript) {
        setPlanningStage('storyboard');
        try {
          const plan = await ports.studioPlanScript({
            ...(saved.workspacePath ? { workspacePath: saved.workspacePath } : {}),
            brief,
            style: homeStyle,
            targetDurationSec: homeDur,
            aspectRatio: homeRatio,
            mode: 'plan',
            ...(uploadedAssets.length > 0
              ? {
                  referenceImages: uploadedAssets.map((a) => ({
                    tag: a.tag,
                    fileName: a.fileName,
                    relativePath: a.relativePath,
                  })),
                }
              : {}),
            ...(defaultChatModelId ? { modelId: defaultChatModelId } : {}),
          });
          setPlanningVisionUsed(Boolean(plan.visionUsed));
          const enriched = applyDirectorPlanToProject(saved, plan);
          persistProject(enriched, true);
        } catch (error) {
          reportPlanFailure(saved.id, error);
        } finally {
          setPlanningStage('ready');
        }
      } else {
        setPlanningStage('ready');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '创建脚本失败，请重试');
      setPlanningStage('ready');
    } finally {
      setCreatingScript(null);
    }
  }

  function handleOpenProject(p: VideoStudioProjectView) {
    const ops = opsByProject[p.id] ?? [];
    const summary = summarizeProjectCard(p, ops);
    setActiveId(p.id);
    setPlanningVisionUsed(false);
    setSelectedShotId(null);
    setDrawerAutoPlay(false);
    setRewritePreview(null);
    setPrevNarrations(null);
    setViewingVersionId(null);
    setTtsConfirmOpen(false);
    setComposeDirty(
      !ops.some((o) => o.operationKind === 'compose_local' && o.status === 'completed'),
    );
    setView(summary.targetView);
    void refreshProjectOps(p.id);
  }

  function handleDeleteProject(p: VideoStudioProjectView) {
    const snapshot = p;
    const prevIdx = projects.findIndex((item) => item.id === p.id);
    setProjects((prev) => prev.filter((item) => item.id !== p.id));
    void ports.deleteVideoStudioProject?.({ id: p.id });
    showToast(`已删除「${p.title}」`, () => {
      setProjects((prev) => {
        const next = prev.filter((item) => item.id !== snapshot.id);
        next.splice(Math.max(0, Math.min(prevIdx, next.length)), 0, snapshot);
        return next;
      });
      persistProject(snapshot, true);
    });
  }

  /* -------------------- 第 1 步：脚本操作 -------------------- */

  function updateProjectShots(
    updater: (shots: readonly VideoStudioShotView[]) => VideoStudioShotView[],
    options?: { resetVoice?: boolean; markComposeDirty?: boolean },
  ) {
    if (!project) return;
    const nextShots = updater(project.shots);
    const next: VideoStudioProjectView = {
      ...project,
      shots: nextShots,
      scriptText: nextShots.map((s) => (s.narration ?? '').trim()).join('\n'),
      subtitles: buildSubtitlesFromShots(nextShots),
      ...(options?.resetVoice ? { voiceoverRef: null } : {}),
    };
    if (options?.markComposeDirty !== false) {
      setComposeDirty(true);
      setViewingVersionId(null);
    }
    persistProject(next);
  }

  function updateShot(
    shotId: string,
    patch: Partial<VideoStudioShotView>,
    options?: { markStaleIfDone?: boolean; resetVoice?: boolean },
  ) {
    if (!project) return;
    const op = shotOpsMap.get(shotId);
    const shouldStale = Boolean(options?.markStaleIfDone && op?.status === 'completed');
    updateProjectShots(
      (shots) =>
        shots.map((s) =>
          s.id === shotId ? { ...s, ...patch, ...(shouldStale ? { stale: true } : {}) } : s,
        ),
      { resetVoice: Boolean(options?.resetVoice) },
    );
  }

  function moveShot(index: number, delta: -1 | 1) {
    if (!project) return;
    const target = index + delta;
    if (target < 0 || target >= project.shots.length) return;
    updateProjectShots(
      (shots) => {
        const copy = [...shots];
        const [moved] = copy.splice(index, 1);
        if (moved) copy.splice(target, 0, moved);
        return copy;
      },
      { resetVoice: true },
    );
  }

  function deleteShotRow(index: number) {
    if (!project || project.shots.length <= 1) return;
    setRewritePreview(null);
    updateProjectShots((shots) => shots.filter((_, i) => i !== index), { resetVoice: true });
  }

  function addShotRow() {
    if (!project) return;
    const maxNum = project.shots.reduce((acc, s) => {
      const m = /^S(\d+)$/.exec(s.id);
      return m ? Math.max(acc, Number(m[1])) : acc;
    }, project.shots.length);
    const newShot: VideoStudioShotView = {
      id: `S${maxNum + 1}`,
      title: `镜头 ${project.shots.length + 1}`,
      narration: '',
      prompt: '',
      shotSize: '中近景',
      camera: '正面平视机位',
      speaker: project.entities?.[0]?.name ?? '旁白',
      lipSync: project.scriptStyle === 'drama' ? 'lip' : 'voiceover',
      resolution: project.resolution,
      durationSec: 5,
      generateAudio: true,
      included: true,
      stale: false,
      referenceImageRefs: [],
      referenceImageNames: [],
      referencePreviewUrls: [],
      operationId: null,
    };
    updateProjectShots((shots) => [...shots, newShot], { resetVoice: true });
    setEditingShotId(newShot.id);
  }

  function updateProjectMeta(patch: Partial<VideoStudioProjectView>) {
    if (!project) return;
    persistProject({ ...project, ...patch });
  }

  function updateEntity(entityId: string, patch: Partial<VideoStudioEntityView>) {
    if (!project) return;
    const nextEntities = (project.entities ?? []).map((e) =>
      e.id === entityId ? { ...e, ...patch } : e,
    );
    persistProject({ ...project, entities: nextEntities });
  }

  function addEntity() {
    if (!project) return;
    const current = project.entities ?? [];
    const letter = String.fromCharCode(65 + (current.length % 26));
    const nextEntity: VideoStudioEntityView = {
      id: `E${Date.now()}`,
      name: project.scriptStyle === 'drama' ? `人物${letter}` : `主体${letter}`,
      appearance: '请描述外貌、服饰、材质或颜色特征，全片保持一致',
      voice: '自然清晰中文音色',
    };
    persistProject({ ...project, entities: [...current, nextEntity] });
  }

  function removeEntity(entityId: string) {
    if (!project) return;
    const current = project.entities ?? [];
    if (current.length <= 1) return;
    persistProject({
      ...project,
      entities: current.filter((e) => e.id !== entityId),
    });
  }

  function updateAssetMappingBinding(tag: string, binding: string) {
    if (!project) return;
    const nextMappings = (project.assetMappings ?? []).map((m) =>
      m.tag === tag ? { ...m, binding } : m,
    );
    persistProject({ ...project, assetMappings: nextMappings });
  }

  function removeAssetMapping(tag: string) {
    if (!project) return;
    const removed = (project.assetMappings ?? []).find((m) => m.tag === tag);
    const nextMappings = (project.assetMappings ?? []).filter((m) => m.tag !== tag);
    const nextShots = project.shots.map((s) => {
      const refIdx = removed?.referenceRef
        ? s.referenceImageRefs.indexOf(removed.referenceRef)
        : -1;
      return {
        ...s,
        ...(s.refTag === tag ? { refTag: undefined } : {}),
        ...(refIdx >= 0
          ? {
              referenceImageRefs: s.referenceImageRefs.filter((_, i) => i !== refIdx),
              referenceImageNames: s.referenceImageNames.filter((_, i) => i !== refIdx),
              referencePreviewUrls: s.referencePreviewUrls.filter((_, i) => i !== refIdx),
            }
          : {}),
      };
    });
    persistProject({
      ...project,
      assetMappings: nextMappings,
      shots: nextShots,
    });
  }

  async function handleUploadDirectorAsset(fileList: FileList | null) {
    if (!project || !fileList?.length || !ports.importVideoStudioAsset) return;
    const current = project.assetMappings ?? [];
    const room = MAX_PROJECT_REF_IMAGES - current.length;
    if (room <= 0) {
      showToast(`项目素材池最多上传 ${MAX_PROJECT_REF_IMAGES} 张参考图`);
      return;
    }
    const added: VideoStudioAssetMappingView[] = [];
    const usedTags = new Set(current.map((m) => m.tag));
    for (const file of Array.from(fileList).slice(0, room)) {
      try {
        const base64 = await readFileAsBase64(file);
        const asset = await ports.importVideoStudioAsset({
          studioId: project.id,
          ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
          kind: 'image',
          fileName: file.name,
          dataBase64: base64,
        });
        let n = 1;
        while (usedTags.has(`Image${n}`)) n += 1;
        const tag = `Image${n}`;
        usedTags.add(tag);
        added.push({
          tag,
          fileName: asset.fileName,
          relativePath: asset.relativePath,
          ...(asset.previewUrl ? { previewUrl: asset.previewUrl } : {}),
          ...(asset.referenceRef ? { referenceRef: asset.referenceRef } : {}),
          binding: '自动',
          note: '补充参考图，按文中引用它的要求使用，不采用图中的文字。',
        });
      } catch (error) {
        showToast(error instanceof Error ? error.message : `导入 ${file.name} 失败`);
      }
    }
    if (added.length > 0) {
      const nextMappings = [...current, ...added];
      persistProject({ ...project, assetMappings: nextMappings }, true);
      showToast(`已绑定参考素材 ${added.map((a) => `[${a.tag}]`).join('、')}`);
    }
  }

  async function handleRunDirectorPlan(
    mode: 'plan' | 'enrich-all' | 'enrich-shot',
    shotId?: string,
  ) {
    if (!project) return;
    if (!ports.studioPlanScript) {
      // 无后端策划接口时，做确定性细节增强兜底
      if (mode === 'enrich-shot' && shotId) {
        const shot = project.shots.find((s) => s.id === shotId);
        if (shot) {
          updateShot(
            shotId,
            {
              prompt: `${shot.prompt.replace(/[。.]$/, '')}，自然光线细腻勾勒主体材质与表情微动作，背景柔和景深过渡。`,
              shotSize: shot.shotSize || '中近景',
              camera: shot.camera || '正面平视微推',
            },
            { markStaleIfDone: true },
          );
          showToast('已补充该镜头的景别、机位与画面细节');
        }
        return;
      }
      showToast('当前环境未接通对话模型，可直接行内编辑分镜细节');
      return;
    }

    const shotIdx = shotId ? project.shots.findIndex((s) => s.id === shotId) : -1;
    if (mode === 'enrich-shot' && shotId) {
      setEnrichingShotId(shotId);
    } else {
      setPlanningStage('storyboard');
    }
    try {
      const mappings = project.assetMappings ?? [];
      const res = await ports.studioPlanScript({
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        brief: (project.brief ?? project.title).trim(),
        style: project.scriptStyle,
        targetDurationSec: project.targetDurationSec,
        aspectRatio: project.aspectRatio,
        ...(project.direction ? { direction: project.direction } : {}),
        mode,
        ...(shotId ? { targetShotId: shotId } : {}),
        ...(project.entities?.length ? { existingEntities: project.entities } : {}),
        ...(project.shots.length > 0
          ? {
              existingShots: project.shots.map((s) => ({
                id: s.id,
                durationSec: s.durationSec,
                shotSize: s.shotSize,
                camera: s.camera,
                prompt: s.prompt,
                speaker: s.speaker,
                narration: s.narration,
                lipSync: s.lipSync,
                refTag: s.refTag,
              })),
            }
          : {}),
        ...(mappings.length > 0
          ? {
              referenceImages: mappings.map((m) => ({
                tag: m.tag,
                fileName: m.fileName,
                relativePath: m.relativePath,
              })),
            }
          : {}),
        ...(defaultChatModelId ? { modelId: defaultChatModelId } : {}),
      });
      setPlanningVisionUsed(Boolean(res.visionUsed));
      if (mode !== 'enrich-shot') setPlanFailure(null);
      const targetProjectId = project.id;
      if (mode === 'enrich-shot' && shotId) {
        const updatedShot =
          res.shots.find((s) => s.id === shotId) ??
          (shotIdx >= 0 ? res.shots[shotIdx] : undefined) ??
          res.shots[0];
        if (updatedShot) {
          setProjects((prev) =>
            prev.map((p) => {
              if (p.id !== targetProjectId) return p;
              if (!p.shots.some((s) => s.id === shotId)) return p;
              const nextShots = p.shots.map((s) =>
                s.id === shotId
                  ? {
                      ...s,
                      durationSec: updatedShot.durationSec,
                      shotSize: updatedShot.shotSize,
                      camera: updatedShot.camera,
                      prompt: updatedShot.prompt,
                      speaker: updatedShot.speaker,
                      narration: updatedShot.narration,
                      lipSync: updatedShot.lipSync,
                      ...(updatedShot.refTag ? { refTag: updatedShot.refTag } : {}),
                      ...(s.operationId ? { stale: true } : {}),
                    }
                  : s,
              );
              const merged = normalizeStudioProject({
                ...p,
                shots: nextShots,
                scriptText: nextShots.map((s) => (s.narration ?? '').trim()).join('\n'),
                subtitles: buildSubtitlesFromShots(nextShots),
                voiceoverRef: null,
              });
              persistProject(merged, true);
              return merged;
            }),
          );
          setComposeDirty(true);
          showToast(`已丰富镜头 ${shotIdx >= 0 ? shotIdx + 1 : 1} 的画面与机位细节`);
        }
      } else {
        setProjects((prev) =>
          prev.map((p) => {
            if (p.id !== targetProjectId) return p;
            const enriched = applyDirectorPlanToProject(p, res);
            persistProject(enriched, true);
            return enriched;
          }),
        );
        setComposeDirty(true);
        showToast(
          mode === 'enrich-all'
            ? '已为全部镜头补充景别、动作与细节描述'
            : res.visionUsed
              ? '已结合参考图视觉识别重新生成导演分镜'
              : '已重新策划结构化导演分镜',
        );
      }
    } catch (error) {
      if (mode === 'enrich-shot')
        showToast(actionErrorText(error, '丰富镜头失败，请检查对话模型配置'));
      else reportPlanFailure(project.id, error);
    } finally {
      setEnrichingShotId(null);
      setPlanningStage('ready');
    }
  }

  async function handleAiRewrite(goal: OptGoal, customNote?: string) {
    if (!project || !ports.studioOptimizeScript) {
      showToast('当前环境未接通对话模型，暂无法 AI 改写');
      return;
    }
    const scriptBody = project.shots
      .map((s) => (s.narration ?? '').trim())
      .filter(Boolean)
      .join('\n');
    if (!scriptBody) {
      showToast('先写下旁白内容，再让 AI 改写');
      return;
    }
    setRewriteMenuOpen(false);
    setRewriting(true);
    try {
      const res = await ports.studioOptimizeScript({
        script: scriptBody,
        goal,
        style: project.scriptStyle,
        targetDurationSec: project.targetDurationSec,
        ...(customNote?.trim()
          ? { customNote: customNote.trim() }
          : { customNote: `请保持 ${project.shots.length} 行，每行对应一个镜头旁白。` }),
        ...(defaultChatModelId ? { modelId: defaultChatModelId } : {}),
      });
      const lines = res.optimizedScript
        .split(/\r?\n+/)
        .map((l) => l.trim())
        .filter(Boolean);
      const goalNames: Record<OptGoal, string> = {
        hook: '开头更抓人',
        concise: `缩短到 ${project.targetDurationSec} 秒内`,
        spoken: '更口语',
        cta: '突出价格',
      };
      setRewritePreview({
        label: customNote?.trim() || res.badge || goalNames[goal],
        lines: project.shots.map((s, i) => lines[i] ?? s.narration ?? ''),
      });
      setCustomRewriteNote('');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'AI 改写失败，请检查对话模型配置');
    } finally {
      setRewriting(false);
    }
  }

  function handleAcceptRewrite() {
    if (!project || !rewritePreview) return;
    setPrevNarrations(project.shots.map((s) => s.narration ?? ''));
    updateProjectShots(
      (shots) =>
        shots.map((s, i) => ({
          ...s,
          narration: rewritePreview.lines[i] ?? s.narration ?? '',
        })),
      { resetVoice: true },
    );
    setRewritePreview(null);
    showToast('已应用 AI 改写，可随时点击上方“撤销上次改写”');
  }

  function handleUndoRewrite() {
    if (!project || !prevNarrations) return;
    updateProjectShots(
      (shots) =>
        shots.map((s, i) => ({
          ...s,
          narration: prevNarrations[i] !== undefined ? prevNarrations[i]! : (s.narration ?? ''),
        })),
      { resetVoice: true },
    );
    setPrevNarrations(null);
    showToast('已恢复改写前的旁白');
  }

  /* -------------------- 第 2 步：镜头与生成操作 -------------------- */

  async function handleUploadShotImages(fileList: FileList | null) {
    if (!project || !selectedShot || !fileList?.length || !ports.importVideoStudioAsset) return;
    const files = Array.from(fileList);
    const room = MAX_SHOT_REF_IMAGES - selectedShot.referenceImageRefs.length;
    if (room <= 0) {
      setShotTip(`每个镜头最多引用 ${MAX_SHOT_REF_IMAGES} 张参考图片。`);
      return;
    }
    const nextRefs = [...selectedShot.referenceImageRefs];
    const nextNames = [...selectedShot.referenceImageNames];
    const nextUrls = [...selectedShot.referencePreviewUrls];
    let uploadedCount = 0;
    for (const file of files.slice(0, room)) {
      try {
        const base64 = await readFileAsBase64(file);
        const asset = await ports.importVideoStudioAsset({
          studioId: project.id,
          ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
          kind: 'image',
          fileName: file.name,
          dataBase64: base64,
        });
        if (asset.referenceRef) {
          nextRefs.push(asset.referenceRef);
          nextNames.push(asset.fileName);
          nextUrls.push(asset.previewUrl ?? '');
          uploadedCount += 1;
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : `上传 ${file.name} 失败`);
      }
    }
    if (uploadedCount > 0) {
      updateShot(
        selectedShot.id,
        {
          referenceImageRefs: nextRefs,
          referenceImageNames: nextNames,
          referencePreviewUrls: nextUrls,
        },
        { markStaleIfDone: true },
      );
      setShotTip(
        files.length > room
          ? `单镜最多 ${MAX_SHOT_REF_IMAGES} 张图片，多选的 ${files.length - room} 张没有添加。`
          : '',
      );
    }
  }

  function handleToggleShotPoolAsset(asset: VideoStudioAssetMappingView) {
    if (!selectedShot || !asset.referenceRef) return;
    const existingIdx = selectedShot.referenceImageRefs.indexOf(asset.referenceRef);
    if (existingIdx >= 0) {
      handleRemoveShotRef(existingIdx);
      return;
    }
    if (selectedShot.referenceImageRefs.length >= MAX_SHOT_REF_IMAGES) {
      setShotTip(`单镜最多引用 ${MAX_SHOT_REF_IMAGES} 张参考图，请先移除一张后再切换。`);
      return;
    }
    updateShot(
      selectedShot.id,
      {
        referenceImageRefs: [...selectedShot.referenceImageRefs, asset.referenceRef],
        referenceImageNames: [...selectedShot.referenceImageNames, asset.fileName],
        referencePreviewUrls: [...selectedShot.referencePreviewUrls, asset.previewUrl ?? ''],
        ...(selectedShot.refTag ? {} : { refTag: asset.tag }),
      },
      { markStaleIfDone: true },
    );
    setShotTip('');
  }

  function handleRemoveShotRef(refIdx: number) {
    if (!selectedShot) return;
    updateShot(
      selectedShot.id,
      {
        referenceImageRefs: selectedShot.referenceImageRefs.filter((_, i) => i !== refIdx),
        referenceImageNames: selectedShot.referenceImageNames.filter((_, i) => i !== refIdx),
        referencePreviewUrls: selectedShot.referencePreviewUrls.filter((_, i) => i !== refIdx),
      },
      { markStaleIfDone: true },
    );
    setShotTip('');
  }

  async function runShotsWithQueue(
    targetProject: VideoStudioProjectView,
    shotsToRun: readonly VideoStudioShotView[],
    mode: { confirmed: boolean; useBatchFirst: boolean; tryReuseOnly: boolean },
  ): Promise<VideoStudioShotView[]> {
    if (!ports.studioGenerateShot || shotsToRun.length === 0) return [];
    const queue = [...shotsToRun];
    const needConfirm: VideoStudioShotView[] = [];
    let grantCreated = false;
    setQueuedShotIds((prev) => [
      ...prev.filter((id) => !queue.some((s) => s.id === id)),
      ...queue.map((s) => s.id),
    ]);
    for (const s of queue) cancelQueueRef.current.delete(s.id);

    const runOne = async (shot: VideoStudioShotView, isFirst: boolean) => {
      if (cancelQueueRef.current.has(shot.id)) {
        cancelQueueRef.current.delete(shot.id);
        setQueuedShotIds((prev) => prev.filter((id) => id !== shot.id));
        return;
      }
      setQueuedShotIds((prev) => prev.filter((id) => id !== shot.id));
      setRunningShotIds((prev) => (prev.includes(shot.id) ? prev : [...prev, shot.id]));
      const model = shotModelOf(shot);
      const res = model
        ? fitResolution(model.supportedResolutions, shot.resolution)
        : shot.resolution;
      try {
        const shotIndex = targetProject.shots.findIndex((s) => s.id === shot.id);
        const compiledPrompt = compileDirectorShotPrompt(
          targetProject,
          shot,
          shotIndex >= 0 ? shotIndex : 0,
        );
        const op = await ports.studioGenerateShot!({
          studioId: targetProject.id,
          ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
          shotId: shot.id,
          prompt: compiledPrompt,
          resolution: res,
          aspectRatio: targetProject.aspectRatio,
          durationSec: shot.durationSec,
          generateAudio: shot.generateAudio,
          ...(shot.referenceImageRefs.length
            ? { referenceImageRefs: shot.referenceImageRefs }
            : {}),
          ...(model ? { model: model.id, baseUrl: model.baseUrl } : {}),
          confirmed: mode.confirmed,
          authorization: mode.tryReuseOnly
            ? 'reuse'
            : isFirst && mode.useBatchFirst && !grantCreated
              ? 'batch'
              : undefined,
        });
        if (op === null) {
          needConfirm.push(shot);
          return;
        }
        if (isFirst && mode.useBatchFirst) grantCreated = true;
        // 同步 operationId 并清除 stale
        setProjects((prev) =>
          prev.map((p) => {
            if (p.id !== targetProject.id) return p;
            const updated: VideoStudioProjectView = {
              ...p,
              shots: p.shots.map((s) =>
                s.id === shot.id ? { ...s, operationId: op.id, stale: false } : s,
              ),
            };
            persistProject(updated, true);
            return updated;
          }),
        );
        setComposeDirty(true);
        await refreshProjectOps(targetProject.id);
      } catch (error) {
        showToast(error instanceof Error ? error.message : `镜头 ${shot.id} 生成失败`);
        await refreshProjectOps(targetProject.id);
      } finally {
        setRunningShotIds((prev) => prev.filter((id) => id !== shot.id));
      }
    };

    // 若需要建立 batch 连续授权，先把第 1 个提交，其余并发最多 2 路
    let nextIdx = 0;
    if (mode.confirmed && mode.useBatchFirst && queue.length > 1) {
      const first = queue.shift()!;
      const workers: Promise<void>[] = [runOne(first, true)];
      const spawnNext = async () => {
        while (nextIdx < queue.length) {
          const item = queue[nextIdx++]!;
          await runOne(item, false);
        }
      };
      workers.push(spawnNext());
      await Promise.all(workers);
    } else {
      const workerCount = Math.min(MAX_CONCURRENT_SHOTS, queue.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (nextIdx < queue.length) {
          const idx = nextIdx++;
          const item = queue[idx]!;
          await runOne(item, idx === 0);
        }
      });
      await Promise.all(workers);
    }
    return needConfirm;
  }

  async function requestGenerateShots(
    targetShots: readonly VideoStudioShotView[],
    bypassUnknownCheck = false,
  ) {
    if (!project || targetShots.length === 0) return;
    if (!hasConfiguredModel) {
      showToast('请先在设置中连接视频模型');
      onOpenSettings?.();
      return;
    }
    const valid = targetShots.filter((s) => s.prompt.trim().length > 0);
    if (valid.length === 0) {
      showToast('请先填写画面描述');
      return;
    }
    const unknownPending = operations.some(
      (o) => o.status === 'outcomeUnknown' && o.needsRiskAcknowledgement,
    );
    if (!bypassUnknownCheck && unknownPending) {
      showToast('存在状态未知镜头，请先检查状态或确认风险后再生成');
      return;
    }

    // 若后端存在连续授权余额，优先零弹窗尝试复用授权
    if (remainingAuthorized >= valid.length) {
      showToast(`已使用连续授权开始生成 ${valid.length} 个镜头`);
      const unapproved = await runShotsWithQueue(project, valid, {
        confirmed: false,
        useBatchFirst: false,
        tryReuseOnly: true,
      });
      if (unapproved.length > 0) {
        setBatchAuthChecked(true);
        setConfirmReason('本次镜头超出原授权范围，需重新确认（勾选连续授权将替换为新范围）。');
        setConfirmBatchShots(unapproved);
      }
      return;
    }

    setBatchAuthChecked(true);
    setConfirmReason(
      remainingAuthorizedRaw === 0 ? '本视频的连续授权次数已用完，本次将重新确认。' : null,
    );
    setConfirmBatchShots(valid);
  }

  async function handleConfirmBatchGenerate() {
    if (!project || !confirmBatchShots?.length) return;
    const list = confirmBatchShots;
    const useBatch = batchAuthChecked;
    setConfirmBatchShots(null);
    setConfirmReason(null);
    await runShotsWithQueue(project, list, {
      confirmed: true,
      useBatchFirst: useBatch,
      tryReuseOnly: false,
    });
  }

  async function handleCancelShot(shot: VideoStudioShotView) {
    if (!project) return;
    if (queuedShotIds.includes(shot.id)) {
      cancelQueueRef.current.add(shot.id);
      setQueuedShotIds((prev) => prev.filter((id) => id !== shot.id));
      showToast(`已取消排队中的 ${shot.title}`);
      return;
    }
    const op = shotOpsMap.get(shot.id);
    if (op && ports.cancelVideoOperation) {
      try {
        await ports.cancelVideoOperation({ threadId: project.id, operationId: op.id });
        await refreshProjectOps(project.id);
      } catch (error) {
        showToast(error instanceof Error ? error.message : '取消失败');
        return;
      }
    }
    showToast(`已请求取消 ${shot.title}（不能保证服务商免除已产生费用）`);
  }

  async function handleCancelAllBusy() {
    if (!project) return;
    for (const qid of queuedShotIds) cancelQueueRef.current.add(qid);
    setQueuedShotIds([]);
    const activeOps = operations.filter((o) =>
      ['submitting', 'queued', 'running', 'downloading'].includes(o.status),
    );
    if (ports.cancelVideoOperation) {
      await Promise.all(
        activeOps.map((o) =>
          ports.cancelVideoOperation!({ threadId: project.id, operationId: o.id }).catch(() => {}),
        ),
      );
      await refreshProjectOps(project.id);
    }
    showToast('已请求取消在途任务（不能保证服务商免除已产生费用）');
  }

  async function handleCheckUnknownStatus() {
    if (!project) return;
    const rows = await refreshProjectOps(project.id);
    const stillUnknown = rows.some((o) => o.status === 'outcomeUnknown');
    showToast(
      stillUnknown
        ? '已刷新状态：仍未能确认结果，请核对服务商账单或稍后再查（零费用）'
        : '已查回原任务状态（未重复扣费）',
    );
  }

  async function handleForceResendUnknown(shot: VideoStudioShotView) {
    const op = shotOpsMap.get(shot.id);
    setAckUnknownShotId(null);
    if (op && ports.acknowledgeVideoOutcome) {
      await ports.acknowledgeVideoOutcome({ operationId: op.id });
      if (project) await refreshProjectOps(project.id);
    }
    await requestGenerateShots([shot], true);
  }

  async function handleRevokeBatchAuth() {
    if (!project || !ports.revokeVideoAuthorization) return;
    await ports.revokeVideoAuthorization({ threadId: project.id });
    await refreshProjectOps(project.id);
    showToast('已撤销本视频连续授权');
  }

  /* -------------------- 第 3 步：配音、品牌尾板与合成 -------------------- */

  async function handleUploadBgm(file: File | undefined) {
    if (!file || !project || !ports.importVideoStudioAsset) return;
    try {
      const base64 = await readFileAsBase64(file);
      const asset = await ports.importVideoStudioAsset({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        kind: 'audio',
        fileName: file.name,
        dataBase64: base64,
      });
      setComposeDirty(true);
      setViewingVersionId(null);
      persistProject({ ...project, bgmPath: asset.relativePath, bgmName: asset.fileName }, true);
      showToast(`已添加背景音乐「${asset.fileName}」（本地混音，不上传云端）`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '导入背景音乐失败');
    }
  }

  async function handleUploadBrandImage(file: File | undefined, target: 'logo' | 'qr') {
    if (!file || !project || !ports.importVideoStudioAsset) return;
    try {
      const base64 = await readFileAsBase64(file);
      const asset = await ports.importVideoStudioAsset({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        kind: 'image',
        fileName: file.name,
        dataBase64: base64,
      });
      const currentVi: VideoBrandViView = brandVi ?? {
        workspacePath: effectiveWorkspace,
        brandName: 'EvoWork',
        slogan: '让每次会议都听得清',
        ctaText: '扫码预约演示',
        logoPath: '',
        qrImagePath: '',
        bgColor: '',
        accentColor: '',
        textColor: '',
      };
      const updatedVi: VideoBrandViView =
        target === 'logo'
          ? { ...currentVi, logoPath: asset.relativePath }
          : { ...currentVi, qrImagePath: asset.relativePath };
      setBrandVi(updatedVi);
      if (asset.previewUrl) {
        setBrandPreviewUrls((prev) => ({ ...prev, [target]: asset.previewUrl! }));
      }
      setComposeDirty(true);
      setViewingVersionId(null);
      if (ports.saveVideoBrandVi) {
        const savedVi = await ports.saveVideoBrandVi({
          ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
          brandName: updatedVi.brandName,
          slogan: updatedVi.slogan,
          ctaText: updatedVi.ctaText,
          logoPath: updatedVi.logoPath,
          qrImagePath: updatedVi.qrImagePath,
        });
        setBrandVi(savedVi);
      }
      showToast(target === 'logo' ? '已更新品牌标志' : '已更新片尾二维码');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '上传品牌素材失败');
    }
  }

  async function persistBrandViFields(nextVi: VideoBrandViView) {
    setBrandVi(nextVi);
    setComposeDirty(true);
    setViewingVersionId(null);
    if (!ports.saveVideoBrandVi) return;
    try {
      const saved = await ports.saveVideoBrandVi({
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        brandName: nextVi.brandName,
        slogan: nextVi.slogan,
        ctaText: nextVi.ctaText,
        logoPath: nextVi.logoPath,
        qrImagePath: nextVi.qrImagePath,
      });
      setBrandVi(saved);
    } catch {
      // 保留本地表单状态
    }
  }

  async function executeCompose(withVoiceSynthesis: boolean) {
    if (!project || !ports.studioComposeLocal) return;
    const includedCompletedOps = project.shots
      .filter((s) => s.included)
      .map((s) => shotOpsMap.get(s.id))
      .filter((o): o is VideoOperationView => Boolean(o && o.status === 'completed'));

    if (includedCompletedOps.length === 0) {
      showToast('至少需要 1 个已完成且参与合成的镜头');
      return;
    }

    setComposing(true);
    setTtsConfirmOpen(false);
    try {
      let voiceoverRef = project.voiceEnabled !== false ? project.voiceoverRef : null;
      let subtitles = project.subtitlesEnabled !== false ? project.subtitles : [];

      if (withVoiceSynthesis && ports.studioSynthesizeVoiceover) {
        const segments = project.shots
          .filter((s) => s.included)
          .map((s) => (s.narration ?? '').trim())
          .filter(Boolean);
        if (segments.length > 0) {
          const vo = await ports.studioSynthesizeVoiceover({
            studioId: project.id,
            ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
            segments,
            voice: project.ttsVoice,
            speed: project.ttsSpeed,
            confirmed: true,
          });
          voiceoverRef = vo.voiceoverRef;
          subtitles = vo.subtitles;
          persistProject({ ...project, voiceoverRef, subtitles }, true);
        }
      }

      if (brandVi && ports.saveVideoBrandVi) {
        await ports.saveVideoBrandVi({
          ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
          brandName: brandVi.brandName,
          slogan: brandVi.slogan,
          ctaText: brandVi.ctaText,
          logoPath: brandVi.logoPath,
          qrImagePath: brandVi.qrImagePath,
        });
      }

      const composeResolution: '720p' | '1080p' =
        project.resolution === '720p' || project.resolution === '480p' ? '720p' : '1080p';

      const composed = await ports.studioComposeLocal({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        clipRefs: includedCompletedOps.map((o) => o.id),
        aspectRatio: project.aspectRatio,
        resolution: composeResolution,
        title: project.title,
        ...(project.subtitlesEnabled !== false ? { subtitles } : { subtitles: [] }),
        ...(voiceoverRef ? { voiceoverRef } : {}),
        ...(project.bgmPath ? { bgmPath: project.bgmPath, bgmDucking: project.bgmDucking } : {}),
        ...(project.watermarkEnabled && brandVi?.logoPath
          ? { watermarkLogoPath: brandVi.logoPath }
          : {}),
        outro: {
          enabled: project.outroEnabled !== false,
          ...(brandVi?.brandName ? { brandName: brandVi.brandName } : {}),
          ...(brandVi?.slogan ? { slogan: brandVi.slogan } : {}),
          ...(brandVi?.ctaText ? { ctaText: brandVi.ctaText } : {}),
          ...(brandVi?.logoPath ? { logoPath: brandVi.logoPath } : {}),
          ...(brandVi?.qrImagePath ? { qrImagePath: brandVi.qrImagePath } : {}),
        },
      });

      await refreshProjectOps(project.id);
      if (composed.artifactId) ensureVideoUrl(composed.artifactId);
      setComposeDirty(false);
      setViewingVersionId(null);
      setOpenSettingKey(null);
      showToast('已在本机合成新版本（不收费）');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '本机合成失败，请检查 FFmpeg 与素材');
    } finally {
      setComposing(false);
    }
  }

  function handleClickCompose() {
    if (!project || composing) return;
    const needsTts =
      project.voiceEnabled !== false &&
      Boolean(settings?.ttsEnabled) &&
      !project.voiceoverRef &&
      Boolean(ports.studioSynthesizeVoiceover);

    if (needsTts && !ttsSessionAuth) {
      setTtsConfirmOpen(true);
      return;
    }
    void executeCompose(needsTts);
  }

  async function handleSaveAs(artifactId: string | null | undefined, versionLabel: string) {
    if (!artifactId) {
      showToast('该版本尚未生成可导出的视频文件');
      return;
    }
    if (ports.saveResultFileCopy) {
      try {
        await ports.saveResultFileCopy({ artifactId });
        showToast(`已打开保存窗口 · ${versionLabel}`);
        return;
      } catch (error) {
        showToast(error instanceof Error ? error.message : '保存失败');
        return;
      }
    }
    if (onOpenArtifact) {
      onOpenArtifact(artifactId);
      return;
    }
    showToast(`已准备好导出 ${versionLabel}`);
  }

  /* -------------------- 衍生视图数据 -------------------- */

  const includedDoneShots = useMemo(
    () =>
      project
        ? project.shots.filter((s) => s.included && shotOpsMap.get(s.id)?.status === 'completed')
        : [],
    [project, shotOpsMap],
  );

  const doneAllShots = useMemo(
    () =>
      project ? project.shots.filter((s) => shotOpsMap.get(s.id)?.status === 'completed') : [],
    [project, shotOpsMap],
  );

  const staleShots = useMemo(
    () =>
      project
        ? project.shots.filter(
            (s) => Boolean(s.stale) && shotOpsMap.get(s.id)?.status === 'completed',
          )
        : [],
    [project, shotOpsMap],
  );

  const hasUnknownShot = useMemo(
    () =>
      project
        ? project.shots.some((s) => shotOpsMap.get(s.id)?.status === 'outcomeUnknown')
        : false,
    [project, shotOpsMap],
  );

  const estimatedReadSec = useMemo(() => {
    if (!project) return 0;
    const totalChars = project.shots
      .map((s) => (s.narration ?? '').replace(/\s/g, ''))
      .join('').length;
    return Math.round((totalChars * 0.21) / (project.ttsSpeed || 1.05));
  }, [project]);

  const includedNarrationChars = useMemo(() => {
    if (!project) return 0;
    return project.shots
      .filter((s) => s.included)
      .map((s) => (s.narration ?? '').replace(/\s/g, ''))
      .join('').length;
  }, [project]);

  const previewSegments = useMemo(() => {
    if (!project) return [];
    const list: { kind: 'shot' | 'end'; shot?: VideoStudioShotView; sec: number; label: string }[] =
      includedDoneShots.map((s) => {
        const idx = project.shots.findIndex((x) => x.id === s.id);
        return { kind: 'shot', shot: s, sec: s.durationSec, label: `镜头 ${idx + 1}` };
      });
    if (project.outroEnabled !== false) {
      list.push({ kind: 'end', sec: 3, label: '片尾' });
    }
    return list;
  }, [includedDoneShots, project]);

  const totalPreviewSec = useMemo(
    () => previewSegments.reduce((acc, g) => acc + g.sec, 0),
    [previewSegments],
  );

  const ttsVoiceOptions = useMemo(() => {
    if (settings?.ttsVoices?.length) {
      return settings.ttsVoices.map((v) => ({ id: v.id, name: v.name }));
    }
    return DEFAULT_TTS_VOICES;
  }, [settings?.ttsVoices]);

  const currentVoiceLabel = useMemo(() => {
    if (!project || project.voiceEnabled === false) return '不配音';
    if (settings && !settings.ttsEnabled) return '未启用（需在设置开启）';
    return (
      ttsVoiceOptions.find((v) => v.id === project.ttsVoice)?.name ?? project.ttsVoice ?? '默认女声'
    );
  }, [project, settings, ttsVoiceOptions]);

  const brandName = brandVi?.brandName?.trim() || 'EvoWork';
  const brandSlogan = brandVi?.slogan?.trim() || '让每次会议都听得清';
  const brandCta = brandVi?.ctaText?.trim() || '扫码预约演示';

  /* -------------------- 渲染：首页 -------------------- */

  const renderHome = () => {
    const supportedHomeRes =
      homeModel?.supportedResolutions ?? (['480p', '720p', '1080p'] as const);

    return (
      <div className="ew-vs-scroll">
        <section className="ew-vs-home">
          <h1>想做一条什么视频？</h1>
          <div
            className="ew-vs-composer"
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer?.files?.length) {
                void handlePickHomeImages(e.dataTransfer.files);
              }
            }}
          >
            <textarea
              aria-label="视频需求"
              placeholder="写下视频需求，支持多行描述。已有分镜可按每行一镜粘贴后直接导入。"
              value={homeBrief}
              onChange={(e) => setHomeBrief(e.target.value)}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.files ?? []).filter((f) =>
                  f.type.startsWith('image/'),
                );
                if (items.length > 0) {
                  e.preventDefault();
                  void handlePickHomeImages(items);
                }
              }}
            />
            {homeDraftImages.length > 0 && (
              <div className="ew-vs-tray">
                <div className="ew-vs-files">
                  {homeDraftImages.map((img, idx) => (
                    <div key={img.id} className="ew-vs-file">
                      <div className="ew-vs-file-th">
                        <img src={img.previewUrl} alt="" />
                      </div>
                      <span className="ew-vs-file-tag ew-vs-num">Image{idx + 1}</span>
                      <span className="ew-vs-file-nm" title={img.name}>
                        {img.name}
                      </span>
                      <button
                        type="button"
                        className="ew-vs-iconbtn"
                        aria-label={`移除 ${img.name}`}
                        onClick={() => handleRemoveHomeImage(img.id)}
                      >
                        {renderIcon('close')}
                      </button>
                    </div>
                  ))}
                  {homeDraftImages.length < MAX_PROJECT_REF_IMAGES && (
                    <button
                      type="button"
                      className="ew-vs-tray-add"
                      aria-label="继续添加参考图"
                      title={`继续添加参考图（最多 ${MAX_PROJECT_REF_IMAGES} 张）`}
                      onClick={() => homeFileInputRef.current?.click()}
                    >
                      {renderIcon('plus')}
                    </button>
                  )}
                </div>
                <p className="ew-vs-tray-meta ew-vs-num">
                  已选 {homeDraftImages.length} / {MAX_PROJECT_REF_IMAGES}{' '}
                  张素材（按分镜自动分配，单镜最多引用 {MAX_SHOT_REF_IMAGES} 张）
                </p>
              </div>
            )}
            <div className="ew-vs-tools">
              <input
                ref={homeFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                aria-label="首页添加参考图片"
                onChange={(e) => {
                  void handlePickHomeImages(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="ew-vs-tool ew-vs-tool-plus"
                aria-label="添加参考图片"
                disabled={homeDraftImages.length >= MAX_PROJECT_REF_IMAGES}
                title={
                  homeDraftImages.length >= MAX_PROJECT_REF_IMAGES
                    ? `最多上传 ${MAX_PROJECT_REF_IMAGES} 张参考图`
                    : `添加参考图片（最多 ${MAX_PROJECT_REF_IMAGES} 张，支持拖拽或粘贴）`
                }
                onClick={() => homeFileInputRef.current?.click()}
              >
                {renderIcon('plus')}
                {homeDraftImages.length > 0 && (
                  <span className="ew-vs-tool-badge ew-vs-num">{homeDraftImages.length}</span>
                )}
              </button>

              <select
                className="ew-vs-pick"
                aria-label="画幅"
                value={homeRatio}
                onChange={(e) => setHomeRatio(e.target.value as AspectRatio)}
              >
                <option value="16:9">横屏</option>
                <option value="9:16">竖屏</option>
              </select>

              <select
                className="ew-vs-pick"
                aria-label="时长"
                value={String(homeDur)}
                onChange={(e) => setHomeDur(Number(e.target.value))}
              >
                {TARGET_DURATIONS.map((d) => (
                  <option key={d} value={d}>
                    {d} 秒
                  </option>
                ))}
              </select>

              <select
                className="ew-vs-pick"
                aria-label="风格"
                value={homeStyle}
                onChange={(e) =>
                  setHomeStyle(e.target.value as VideoStudioProjectView['scriptStyle'])
                }
              >
                <option value="hook">种草带货</option>
                <option value="drama">情景短剧</option>
                <option value="tech">新品发布</option>
                <option value="b2b">解决方案</option>
              </select>

              {availableModels.length > 0 && (
                <select
                  className="ew-vs-pick"
                  aria-label="视频模型"
                  value={homeModel?.id ?? ''}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const nextModel = findModel(nextId);
                    setHomeModelId(nextId);
                    if (nextModel) {
                      const fitted = fitResolution(nextModel.supportedResolutions, homeRes);
                      setHomeTip(
                        fitted === homeRes
                          ? ''
                          : `${nextModel.name} 不支持 ${homeRes}，已改为 ${fitted}。`,
                      );
                      setHomeRes(fitted);
                    }
                  }}
                >
                  {availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}

              <select
                className="ew-vs-pick"
                aria-label="分辨率"
                value={homeRes}
                onChange={(e) => {
                  setHomeRes(e.target.value as Resolution);
                  setHomeTip('');
                }}
              >
                {ALL_RESOLUTIONS.map((r) => {
                  const ok = (supportedHomeRes as readonly string[]).includes(r);
                  return (
                    <option key={r} value={r} disabled={!ok}>
                      {ok ? r : `${r}（不支持）`}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="ew-vs-script-actions">
              <span className="ew-vs-plan-model" title={defaultChatModelId}>
                分镜模型 · {planModelLabel}
              </span>
              <button
                type="button"
                className="ew-vs-btn"
                title="每个非空行导入为一个镜头，跳过 AI 策划"
                disabled={!homeBrief.trim() || Boolean(creatingScript)}
                onClick={() => void handleStartFromHome('import')}
              >
                {creatingScript === 'import' ? '正在导入…' : '直接导入已有分镜'}
              </button>
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-primary"
                disabled={!homeBrief.trim() || Boolean(creatingScript)}
                onClick={() => void handleStartFromHome('plan')}
              >
                {renderIcon('sparkle')}
                {creatingScript === 'plan' ? '正在写脚本' : '写脚本'}
              </button>
            </div>
            {homeTip && (
              <p className="ew-vs-tip" role="status">
                {homeTip}
              </p>
            )}
          </div>

          {homeRatio === '9:16' && homeDraftImages.length > 0 && (
            <p className="ew-vs-home-note">
              提示：已选竖屏 9:16
              且添加了图片，图生视频时画幅会跟随首帧图片；需要竖屏满屏请上传竖图。
            </p>
          )}

          {!homeBrief && (
            <div className="ew-vs-sugs">
              <span>没想好？</span>
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm"
                onClick={() => setHomeBrief(SAMPLE_BRIEF)}
              >
                用示例试一遍
              </button>
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm"
                onClick={() => {
                  setHomeBrief(SAMPLE_DRAMA_BRIEF);
                  setHomeStyle('drama');
                  setHomeDur(30);
                }}
              >
                母子出行短剧示例
              </button>
            </div>
          )}
        </section>

        {projects.length > 0 && (
          <section className="ew-vs-mine">
            <h2>我的视频</h2>
            <div className="ew-vs-vids">
              {projects.map((p) => {
                const summary = summarizeProjectCard(p, opsByProject[p.id] ?? []);
                return (
                  <article key={p.id} className="ew-vs-vid">
                    <button
                      type="button"
                      className="ew-vs-vid-open"
                      onClick={() => handleOpenProject(p)}
                    >
                      <div className="ew-vs-vid-cover">
                        {summary.coverUrl ? (
                          <img src={summary.coverUrl} alt="" />
                        ) : (
                          <span>还没有画面</span>
                        )}
                      </div>
                      <strong>{p.title}</strong>
                      <p>{summary.statusText}</p>
                    </button>
                    <button
                      type="button"
                      className="ew-vs-iconbtn ew-vs-vid-del"
                      aria-label={`删除 ${p.title}`}
                      title="删除"
                      onClick={() => handleDeleteProject(p)}
                    >
                      {renderIcon('trash')}
                    </button>
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </div>
    );
  };

  /* -------------------- 渲染：第 1 步 导演脚本工作室 -------------------- */

  const renderInlineAssetChip = (tag: string, keyPrefix: string) => {
    const asset = (project?.assetMappings ?? []).find((m) => m.tag === tag);
    return (
      <span key={`${keyPrefix}_${tag}`} className="ew-vs-img-chip" title={asset?.fileName ?? tag}>
        {asset?.previewUrl ? (
          <img src={asset.previewUrl} alt="" className="ew-vs-img-chip-th" />
        ) : (
          <span className="ew-vs-img-chip-ic">{renderIcon('image')}</span>
        )}
        <span>{tag}</span>
      </span>
    );
  };

  const renderMasterTextWithChips = (text: string) => {
    const tokens = text.split(/(\[Image\d+\])/g);
    return tokens.map((token, idx) => {
      const m = /^\[(Image\d+)\]$/.exec(token);
      if (m) return renderInlineAssetChip(m[1]!, `master_${idx}`);
      return <span key={`master_t_${idx}`}>{token}</span>;
    });
  };

  const renderScriptStep = () => {
    if (!project) return null;
    const timeline = computeShotTimeline(project.shots);
    const entities = project.entities ?? [];
    const assetMappings = project.assetMappings ?? [];
    const isPlanning = planningStage !== 'ready';
    const failure = planFailure?.projectId === project.id && !isPlanning ? planFailure : null;
    const masterText = buildMasterContinuityText(project);
    const sampleCompiled = project.shots[0]
      ? compileDirectorShotPrompt(project, project.shots[0], 0)
      : masterText;
    const transitionLabel = project.transition?.trim() || '硬切';

    return (
      <div className="ew-vs-scroll">
        <div className="ew-vs-page ew-vs-page-wide">
          <div className="ew-vs-head">
            <div>
              <h1>确认脚本</h1>
              <p>
                左侧锁定主体形象、音色与参考图，右侧按时间线编辑景别、机位与台词；生成镜头时自动拼装总纲。
              </p>
            </div>
            <div className="ew-vs-head-acts">
              <span className="ew-vs-plan-model" title={defaultChatModelId}>
                分镜模型 · {planModelLabel}
              </span>
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm"
                disabled={isPlanning || Boolean(enrichingShotId)}
                onClick={() => void handleRunDirectorPlan('plan')}
              >
                {renderIcon('refresh')}
                <span>{isPlanning ? '策划中…' : '重新策划'}</span>
              </button>
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm"
                disabled={isPlanning || Boolean(enrichingShotId)}
                onClick={() => void handleRunDirectorPlan('enrich-all')}
              >
                {renderIcon('sparkle')}
                <span>丰富画面细节</span>
              </button>
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm"
                onClick={() => setShowCompiledPrompt((v) => !v)}
              >
                {showCompiledPrompt ? '隐藏编译 Prompt' : '查看编译 Prompt'}
              </button>
              {prevNarrations && !rewritePreview && (
                <button
                  type="button"
                  className="ew-vs-btn ew-vs-btn-sm"
                  onClick={handleUndoRewrite}
                >
                  撤销上次改写
                </button>
              )}
              <div className="ew-vs-menuwrap">
                <button
                  type="button"
                  className="ew-vs-btn ew-vs-btn-sm"
                  aria-haspopup="menu"
                  aria-expanded={rewriteMenuOpen}
                  disabled={Boolean(rewritePreview) || rewriting}
                  onClick={() => setRewriteMenuOpen((v) => !v)}
                >
                  {rewriting ? 'AI 改写中…' : '让 AI 改旁白'}
                </button>
                {rewriteMenuOpen && (
                  <div className="ew-vs-menu" role="menu">
                    <button
                      type="button"
                      className="ew-vs-mitem"
                      role="menuitem"
                      onClick={() => void handleAiRewrite('hook')}
                    >
                      开头更抓人
                    </button>
                    <button
                      type="button"
                      className="ew-vs-mitem"
                      role="menuitem"
                      onClick={() => void handleAiRewrite('concise')}
                    >
                      缩短到 {project.targetDurationSec} 秒内
                    </button>
                    <button
                      type="button"
                      className="ew-vs-mitem"
                      role="menuitem"
                      onClick={() => void handleAiRewrite('spoken')}
                    >
                      更口语
                    </button>
                    <button
                      type="button"
                      className="ew-vs-mitem"
                      role="menuitem"
                      onClick={() => void handleAiRewrite('cta')}
                    >
                      突出价格
                    </button>
                    <div className="ew-vs-mcustom">
                      <input
                        type="text"
                        aria-label="自定义改写要求"
                        placeholder="自定义要求，如强调质保"
                        value={customRewriteNote}
                        onChange={(e) => setCustomRewriteNote(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && customRewriteNote.trim()) {
                            e.preventDefault();
                            void handleAiRewrite('hook', customRewriteNote);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="ew-vs-btn ew-vs-btn-sm"
                        disabled={!customRewriteNote.trim()}
                        onClick={() => void handleAiRewrite('hook', customRewriteNote)}
                      >
                        改
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {failure && (
            <div className="ew-vs-risk-box ew-vs-plan-failure" role="alert">
              <strong>AI 分镜策划失败</strong>
              <span>{failure.message}</span>
              <span>已保留当前脚本，可继续编辑或点击「重新策划」重试。</span>
            </div>
          )}

          {rewritePreview && (
            <div className="ew-vs-compare" role="status">
              <span>AI 按「{rewritePreview.label}」改好了，先对照一下。</span>
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm"
                onClick={() => setRewritePreview(null)}
              >
                保留原来的
              </button>
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm"
                onClick={handleAcceptRewrite}
              >
                用新版本
              </button>
            </div>
          )}

          <div className="ew-vs-director-grid">
            {/* 左栏：创作信息 + 创作进度 */}
            <aside className="ew-vs-d-left" aria-label="创作信息与进度">
              <section className="ew-vs-d-panel">
                <h2 className="ew-vs-d-panel-title">创作信息</h2>

                <div className="ew-vs-d-meta-row">
                  <span className="ew-vs-d-meta-k">素材</span>
                  <div className="ew-vs-d-meta-v">
                    <input
                      ref={directorAssetInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      hidden
                      aria-label="脚本页添加参考图"
                      onChange={(e) => {
                        void handleUploadDirectorAsset(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    {assetMappings.length > 0 && (
                      <div className="ew-vs-d-asset-list">
                        {assetMappings.map((asset) => (
                          <div key={asset.tag} className="ew-vs-d-asset-card">
                            <div className="ew-vs-file-th">
                              {asset.previewUrl ? (
                                <img src={asset.previewUrl} alt="" />
                              ) : (
                                renderIcon('image')
                              )}
                            </div>
                            <div className="ew-vs-d-asset-info">
                              <span className="ew-vs-d-asset-name" title={asset.fileName}>
                                {asset.fileName}
                              </span>
                              <div className="ew-vs-d-asset-sub">
                                <span className="ew-vs-tag">{asset.tag}</span>
                                <select
                                  className="ew-vs-d-mini-select"
                                  aria-label={`${asset.tag} 绑定角色`}
                                  value={asset.binding}
                                  onChange={(e) =>
                                    updateAssetMappingBinding(asset.tag, e.target.value)
                                  }
                                >
                                  <option value="自动">自动绑定</option>
                                  {entities.map((ent) => (
                                    <option key={ent.id} value={ent.name}>
                                      {ent.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                            <button
                              type="button"
                              className="ew-vs-iconbtn"
                              aria-label={`移除素材 ${asset.tag}`}
                              onClick={() => removeAssetMapping(asset.tag)}
                            >
                              {renderIcon('close')}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      className="ew-vs-btn ew-vs-btn-sm"
                      disabled={
                        assetMappings.length >= MAX_PROJECT_REF_IMAGES ||
                        !ports.importVideoStudioAsset
                      }
                      onClick={() => directorAssetInputRef.current?.click()}
                    >
                      {renderIcon('image')}
                      <span>
                        添加参考图
                        {assetMappings.length > 0
                          ? ` (${assetMappings.length}/${MAX_PROJECT_REF_IMAGES})`
                          : ''}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="ew-vs-d-meta-row">
                  <span className="ew-vs-d-meta-k">要求</span>
                  <div className="ew-vs-d-meta-v">
                    <input
                      type="text"
                      className="ew-vs-d-input"
                      aria-label="创作要求"
                      value={project.brief ?? project.title}
                      onChange={(e) => updateProjectMeta({ brief: e.target.value })}
                    />
                  </div>
                </div>

                <div className="ew-vs-d-meta-row">
                  <span className="ew-vs-d-meta-k">方向</span>
                  <div className="ew-vs-d-meta-v">
                    <input
                      type="text"
                      className="ew-vs-d-input"
                      aria-label="创作方向"
                      value={project.direction ?? styleDirectionLabel(project.scriptStyle)}
                      onChange={(e) => updateProjectMeta({ direction: e.target.value })}
                    />
                  </div>
                </div>

                <div className="ew-vs-d-entities">
                  <div className="ew-vs-d-entities-head">
                    <span className="ew-vs-d-meta-k">锁定主体</span>
                    <button type="button" className="ew-vs-link" onClick={addEntity}>
                      + 添加主体
                    </button>
                  </div>
                  {entities.length === 0 ? (
                    <p className="ew-vs-note">
                      尚未锁定主体。点击「+
                      添加主体」或「重新策划」即可在多镜头间锁定人物/产品外观。
                    </p>
                  ) : (
                    entities.map((ent, entIdx) => {
                      const boundTag = assetMappings.find(
                        (m) =>
                          m.binding === ent.name ||
                          (m.binding === '自动' && assetMappings.length === 1),
                      )?.tag;
                      return (
                        <div key={ent.id} className="ew-vs-d-entity">
                          <div className="ew-vs-d-entity-head">
                            <input
                              type="text"
                              className="ew-vs-d-entity-label"
                              aria-label={`主体 ${entIdx + 1} 名称`}
                              value={ent.name}
                              onChange={(e) => updateEntity(ent.id, { name: e.target.value })}
                            />
                            {boundTag && renderInlineAssetChip(boundTag, `ent_${ent.id}`)}
                            {entities.length > 1 && (
                              <button
                                type="button"
                                className="ew-vs-iconbtn"
                                aria-label={`删除 ${ent.name}`}
                                onClick={() => removeEntity(ent.id)}
                              >
                                {renderIcon('trash')}
                              </button>
                            )}
                          </div>
                          <div className="ew-vs-d-entity-row">
                            <span className="ew-vs-d-sub-k">形象</span>
                            <textarea
                              className="ew-vs-d-textarea"
                              rows={3}
                              aria-label={`${ent.name} 形象`}
                              value={ent.appearance}
                              onChange={(e) => updateEntity(ent.id, { appearance: e.target.value })}
                            />
                          </div>
                          <div className="ew-vs-d-entity-row">
                            <span className="ew-vs-d-sub-k">音色</span>
                            <input
                              type="text"
                              className="ew-vs-d-input"
                              aria-label={`${ent.name} 音色`}
                              value={ent.voice}
                              onChange={(e) => updateEntity(ent.id, { voice: e.target.value })}
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="ew-vs-d-meta-row">
                  <span className="ew-vs-d-meta-k">质感美颜</span>
                  <div className="ew-vs-d-meta-v">
                    <select
                      className="ew-vs-d-input"
                      aria-label="人物美颜与质感"
                      value={project.beauty ?? '真实'}
                      onChange={(e) => updateProjectMeta({ beauty: e.target.value })}
                    >
                      {BEAUTY_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="ew-vs-d-meta-row">
                  <span className="ew-vs-d-meta-k">背景音乐</span>
                  <div className="ew-vs-d-meta-v">
                    <input
                      type="text"
                      className="ew-vs-d-input"
                      aria-label="背景音乐风格"
                      value={project.bgmMood ?? '智能匹配'}
                      onChange={(e) => updateProjectMeta({ bgmMood: e.target.value })}
                    />
                  </div>
                </div>

                <div className="ew-vs-d-meta-row">
                  <span className="ew-vs-d-meta-k">输出规格</span>
                  <div className="ew-vs-d-meta-v ew-vs-num">
                    {timeline.totalSec}秒 · {project.aspectRatio} · {project.resolution}
                  </div>
                </div>

                {project.lastPlanModelId && (
                  <div className="ew-vs-d-meta-row">
                    <span className="ew-vs-d-meta-k">上次策划</span>
                    <div className="ew-vs-d-meta-v" title={project.lastPlanModelId}>
                      {chatLabel(project.lastPlanModelId)}
                    </div>
                  </div>
                )}
                <div className="ew-vs-d-meta-row">
                  <span className="ew-vs-d-meta-k">视频模型</span>
                  <div className="ew-vs-d-meta-v ew-vs-d-model-v">
                    <span>{projectModel?.name || settings?.model || '未连接视频模型'}</span>
                    {projectModel?.keySource === 'hosted' && (
                      <span className="ew-vs-tag ew-vs-tag-ok">云端托管</span>
                    )}
                  </div>
                </div>
              </section>

              <section className="ew-vs-d-panel">
                <h2 className="ew-vs-d-panel-title">创作进度</h2>
                <ol className="ew-vs-d-prog">
                  <li
                    className={`ew-vs-d-prog-item ${
                      planningStage === 'assets' ? 'ew-vs-d-prog-active' : 'ew-vs-d-prog-done'
                    }`}
                  >
                    <span className="ew-vs-d-prog-dot">
                      {planningStage === 'assets' ? '…' : renderIcon('check')}
                    </span>
                    <span className="ew-vs-d-prog-name">理解素材</span>
                    {planningVisionUsed && <span className="ew-vs-d-prog-hint">视觉识别</span>}
                  </li>
                  <li
                    className={`ew-vs-d-prog-item ${
                      planningStage === 'storyboard'
                        ? 'ew-vs-d-prog-active'
                        : failure
                          ? 'ew-vs-d-prog-wait'
                          : planningStage === 'ready'
                            ? 'ew-vs-d-prog-done'
                            : ''
                    }`}
                  >
                    <span className="ew-vs-d-prog-dot">
                      {failure ? '!' : planningStage === 'ready' ? renderIcon('check') : '2'}
                    </span>
                    <span className="ew-vs-d-prog-name">分镜设计</span>
                    {failure && <span className="ew-vs-d-prog-badge">策划失败</span>}
                    {planningStage === 'storyboard' && (
                      <span className="ew-vs-d-prog-hint">生成中…</span>
                    )}
                  </li>
                  <li
                    className={`ew-vs-d-prog-item ${
                      planningStage === 'ready' ? 'ew-vs-d-prog-wait' : ''
                    }`}
                  >
                    <span className="ew-vs-d-prog-dot">3</span>
                    <span className="ew-vs-d-prog-name">脚本确认</span>
                    {planningStage === 'ready' && (
                      <span className="ew-vs-d-prog-badge">等待您确认</span>
                    )}
                  </li>
                  <li
                    className={`ew-vs-d-prog-item ${
                      doneAllShots.length > 0 ? 'ew-vs-d-prog-done' : ''
                    }`}
                  >
                    <span className="ew-vs-d-prog-dot">
                      {doneAllShots.length === project.shots.length && project.shots.length > 0
                        ? renderIcon('check')
                        : '4'}
                    </span>
                    <span className="ew-vs-d-prog-name">模型生成</span>
                    {doneAllShots.length > 0 && (
                      <span className="ew-vs-d-prog-hint ew-vs-num">
                        {doneAllShots.length}/{project.shots.length}
                      </span>
                    )}
                  </li>
                </ol>
              </section>
            </aside>

            {/* 右栏：素材映射 + 生成目标 + 时间线继承 */}
            <div className="ew-vs-d-card">
              <div className="ew-vs-d-section">
                <div className="ew-vs-d-sec-label">素材映射</div>
                <div className="ew-vs-d-sec-body">
                  {assetMappings.length > 0 ? (
                    <div className="ew-vs-d-map-list">
                      {assetMappings.map((asset) => (
                        <div key={asset.tag} className="ew-vs-d-map-line">
                          {renderInlineAssetChip(asset.tag, 'map')}
                          <span>
                            ：
                            {asset.note || '补充参考图，按文中引用它的要求使用，不采用图中的文字。'}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="ew-vs-note">
                      尚未上传参考图。在左侧点击「添加参考图」后，系统会自动分配 Image1
                      并在总纲与镜头中保持主体外观一致。
                    </p>
                  )}
                </div>
              </div>

              <div className="ew-vs-d-section">
                <div className="ew-vs-d-sec-label">生成目标</div>
                <div className="ew-vs-d-sec-body">
                  <div className="ew-vs-master-box" aria-label="生成目标总纲">
                    {renderMasterTextWithChips(masterText)}
                  </div>
                  <div className="ew-vs-d-scene-edit">
                    <span className="ew-vs-d-sub-k">场景连贯</span>
                    <input
                      type="text"
                      className="ew-vs-d-input"
                      aria-label="场景连贯性描述"
                      placeholder="描述贯穿全片的环境、光线与拍摄风格"
                      value={project.sceneContinuity ?? ''}
                      onChange={(e) => updateProjectMeta({ sceneContinuity: e.target.value })}
                    />
                  </div>
                  <div className="ew-vs-d-tags">
                    <span className="ew-vs-tag">主体外观锁定</span>
                    <span className="ew-vs-tag">景别机位连贯</span>
                    <span className="ew-vs-tag">切点{transitionLabel}控制</span>
                    <span className="ew-vs-tag">口型 / 画外音标注</span>
                  </div>
                  {showCompiledPrompt && (
                    <div className="ew-vs-compiled-box">
                      <div className="ew-vs-compiled-head">
                        <strong>镜头 1 实际提交给视频模型的编译 Prompt</strong>
                        <span className="ew-vs-note ew-vs-num">{sampleCompiled.length} 字</span>
                      </div>
                      <pre className="ew-vs-compiled-pre">{sampleCompiled}</pre>
                    </div>
                  )}
                </div>
              </div>

              <div className="ew-vs-d-section">
                <div className="ew-vs-d-sec-label">时间线继承</div>
                <div className="ew-vs-d-sec-body">
                  <div className="ew-vs-tl-head">
                    <strong className="ew-vs-num">
                      镜头切换时点：
                      {timeline.cuts.length > 0 ? `${timeline.cuts.join(',')}秒` : '单镜连续'}（
                      {transitionLabel}）
                    </strong>
                    <select
                      className="ew-vs-d-mini-select"
                      aria-label="镜头切换方式"
                      value={transitionLabel}
                      onChange={(e) => updateProjectMeta({ transition: e.target.value })}
                    >
                      {!(TRANSITION_OPTIONS as readonly string[]).includes(transitionLabel) && (
                        <option value={transitionLabel}>{transitionLabel}</option>
                      )}
                      {TRANSITION_OPTIONS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="ew-vs-tl-list">
                    {project.shots.map((shot, idx) => {
                      const candidate = rewritePreview?.lines[idx];
                      const isEditing = editingShotId === shot.id;
                      const isEnriching = enrichingShotId === shot.id;
                      const range = timeline.ranges[idx] ?? `${idx * 5}-${(idx + 1) * 5}秒`;
                      const lipMode = shot.lipSync ?? 'lip';
                      const lipInfo =
                        LIP_SYNC_OPTIONS.find((o) => o.value === lipMode) ?? LIP_SYNC_OPTIONS[0]!;
                      const dialogue = (shot.narration ?? '').trim();

                      return (
                        <article
                          key={shot.id}
                          className={`ew-vs-tl-row ${isEditing ? 'ew-vs-tl-row-edit' : ''}`}
                        >
                          <div className="ew-vs-tl-time ew-vs-num">{range}</div>
                          <div className="ew-vs-tl-body">
                            <div className="ew-vs-tl-bar">
                              <div className="ew-vs-tl-pills">
                                {shot.shotSize && (
                                  <span className="ew-vs-tag">{shot.shotSize}</span>
                                )}
                                {shot.camera && <span className="ew-vs-tag">{shot.camera}</span>}
                                {shot.refTag && renderInlineAssetChip(shot.refTag, `s_${shot.id}`)}
                                <span
                                  className={`ew-vs-tag ${lipMode === 'lip' ? 'ew-vs-tag-ok' : ''}`}
                                >
                                  {lipInfo.short}
                                </span>
                              </div>
                              <div className="ew-vs-tl-acts">
                                <button
                                  type="button"
                                  className="ew-vs-link"
                                  disabled={isPlanning || isEnriching}
                                  onClick={() => void handleRunDirectorPlan('enrich-shot', shot.id)}
                                >
                                  {isEnriching ? '丰富中…' : '✨ 丰富'}
                                </button>
                                <button
                                  type="button"
                                  className="ew-vs-link"
                                  onClick={() => setEditingShotId(isEditing ? null : shot.id)}
                                >
                                  {isEditing ? '收起' : '编辑细节'}
                                </button>
                                <button
                                  type="button"
                                  className="ew-vs-iconbtn"
                                  disabled={idx === 0}
                                  aria-label={`第 ${idx + 1} 段上移`}
                                  title="上移"
                                  onClick={() => moveShot(idx, -1)}
                                >
                                  {renderIcon('arrow-up')}
                                </button>
                                <button
                                  type="button"
                                  className="ew-vs-iconbtn"
                                  disabled={idx === project.shots.length - 1}
                                  aria-label={`第 ${idx + 1} 段下移`}
                                  title="下移"
                                  onClick={() => moveShot(idx, 1)}
                                >
                                  {renderIcon('arrow-down')}
                                </button>
                                <button
                                  type="button"
                                  className="ew-vs-iconbtn"
                                  disabled={project.shots.length <= 1}
                                  aria-label={`删除第 ${idx + 1} 段`}
                                  title="删除"
                                  onClick={() => deleteShotRow(idx)}
                                >
                                  {renderIcon('trash')}
                                </button>
                              </div>
                            </div>

                            <p className="ew-vs-tl-prose">
                              {shot.shotSize ? `${shot.shotSize}，` : ''}
                              {shot.camera ? `${shot.camera}，` : ''}
                              {(shot.prompt || '请补充该镜头的画面与动作细节')
                                .trim()
                                .replace(/[。.]$/, '')}
                              {dialogue && lipMode !== 'none' ? (
                                <>
                                  。{shot.speaker || (lipMode === 'voiceover' ? '旁白' : '主角')}
                                  {lipMode === 'voiceover' ? '画外音' : '说'}
                                  <span className="ew-vs-dlg-hi">{`{${dialogue}}`}</span>，
                                  {lipMode === 'voiceover'
                                    ? '人物不在画面里说话，不对口型。'
                                    : '口型与台词对位。'}
                                </>
                              ) : (
                                '。'
                              )}
                            </p>

                            <div className="ew-vs-tl-narration">
                              {candidate !== undefined ? (
                                <>
                                  <p className="ew-vs-old">{shot.narration ?? ''}</p>
                                  <p className="ew-vs-new">{candidate}</p>
                                </>
                              ) : (
                                <textarea
                                  className="ew-vs-tl-dlg-input"
                                  rows={1}
                                  aria-label={`第 ${idx + 1} 段旁白`}
                                  placeholder="输入该镜头台词或旁白（用于配音和字幕）"
                                  value={shot.narration ?? ''}
                                  onChange={(e) =>
                                    updateShot(
                                      shot.id,
                                      { narration: e.target.value },
                                      { resetVoice: true },
                                    )
                                  }
                                />
                              )}
                            </div>

                            {isEditing && (
                              <div className="ew-vs-tl-editor">
                                <div className="ew-vs-tl-editor-grid">
                                  <label className="ew-vs-d-field">
                                    <span>时长</span>
                                    <select
                                      className="ew-vs-d-input"
                                      aria-label={`第 ${idx + 1} 段时长`}
                                      value={String(shot.durationSec)}
                                      onChange={(e) =>
                                        updateShot(
                                          shot.id,
                                          { durationSec: Number(e.target.value) },
                                          { markStaleIfDone: true },
                                        )
                                      }
                                    >
                                      {SHOT_SECONDS.map((sec) => (
                                        <option key={sec} value={sec}>
                                          {sec} 秒
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="ew-vs-d-field">
                                    <span>景别</span>
                                    <select
                                      className="ew-vs-d-input"
                                      aria-label={`第 ${idx + 1} 段景别`}
                                      value={shot.shotSize ?? '中近景'}
                                      onChange={(e) =>
                                        updateShot(
                                          shot.id,
                                          { shotSize: e.target.value },
                                          { markStaleIfDone: true },
                                        )
                                      }
                                    >
                                      {SHOT_SIZES.map((sz) => (
                                        <option key={sz} value={sz}>
                                          {sz}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="ew-vs-d-field">
                                    <span>机位 / 运镜</span>
                                    <input
                                      type="text"
                                      className="ew-vs-d-input"
                                      aria-label={`第 ${idx + 1} 段机位`}
                                      value={shot.camera ?? ''}
                                      placeholder="如 正面平视机位"
                                      onChange={(e) =>
                                        updateShot(
                                          shot.id,
                                          { camera: e.target.value },
                                          { markStaleIfDone: true },
                                        )
                                      }
                                    />
                                  </label>
                                  <label className="ew-vs-d-field">
                                    <span>台词方式</span>
                                    <select
                                      className="ew-vs-d-input"
                                      aria-label={`第 ${idx + 1} 段台词方式`}
                                      value={lipMode}
                                      onChange={(e) =>
                                        updateShot(
                                          shot.id,
                                          {
                                            lipSync: e.target.value as 'lip' | 'voiceover' | 'none',
                                          },
                                          { markStaleIfDone: true },
                                        )
                                      }
                                    >
                                      {LIP_SYNC_OPTIONS.map((o) => (
                                        <option key={o.value} value={o.value}>
                                          {o.label}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="ew-vs-d-field">
                                    <span>说话人</span>
                                    <input
                                      type="text"
                                      className="ew-vs-d-input"
                                      aria-label={`第 ${idx + 1} 段说话人`}
                                      value={shot.speaker ?? ''}
                                      placeholder="如 人物A / 旁白"
                                      onChange={(e) =>
                                        updateShot(
                                          shot.id,
                                          { speaker: e.target.value },
                                          { markStaleIfDone: true },
                                        )
                                      }
                                    />
                                  </label>
                                  <label className="ew-vs-d-field">
                                    <span>引用素材</span>
                                    <select
                                      className="ew-vs-d-input"
                                      aria-label={`第 ${idx + 1} 段引用素材`}
                                      value={shot.refTag ?? ''}
                                      onChange={(e) => {
                                        const nextTag = e.target.value || undefined;
                                        const chosenAsset = nextTag
                                          ? assetMappings.find((a) => a.tag === nextTag)
                                          : undefined;
                                        const patch: Partial<VideoStudioShotView> = {
                                          refTag: nextTag,
                                        };
                                        if (
                                          chosenAsset?.referenceRef &&
                                          !shot.referenceImageRefs.includes(
                                            chosenAsset.referenceRef,
                                          )
                                        ) {
                                          patch.referenceImageRefs = [
                                            chosenAsset.referenceRef,
                                            ...shot.referenceImageRefs,
                                          ].slice(0, MAX_SHOT_REF_IMAGES);
                                          patch.referenceImageNames = [
                                            chosenAsset.fileName,
                                            ...shot.referenceImageNames,
                                          ].slice(0, MAX_SHOT_REF_IMAGES);
                                          patch.referencePreviewUrls = [
                                            chosenAsset.previewUrl ?? '',
                                            ...shot.referencePreviewUrls,
                                          ].slice(0, MAX_SHOT_REF_IMAGES);
                                        }
                                        updateShot(shot.id, patch, { markStaleIfDone: true });
                                      }}
                                    >
                                      <option value="">不指定</option>
                                      {assetMappings.map((a) => (
                                        <option key={a.tag} value={a.tag}>
                                          {a.tag}（{a.fileName}）
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                </div>
                                <label className="ew-vs-d-field">
                                  <span>画面与动作描述</span>
                                  <textarea
                                    className="ew-vs-area"
                                    aria-label={`第 ${idx + 1} 段画面`}
                                    placeholder="详细描写人物动作、表情、环境前景与光线细节"
                                    value={shot.prompt}
                                    onChange={(e) =>
                                      updateShot(
                                        shot.id,
                                        { prompt: e.target.value },
                                        { markStaleIfDone: true },
                                      )
                                    }
                                  />
                                </label>
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    className="ew-vs-btn ew-vs-btn-sm ew-vs-addrow"
                    onClick={addShotRow}
                  >
                    {renderIcon('plus')}
                    <span>添加一段</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  /* -------------------- 渲染：第 2 步 镜头 -------------------- */

  const renderShotsStep = () => {
    if (!project) return null;
    const supportedProjectRes =
      projectModel?.supportedResolutions ?? (['480p', '720p', '1080p'] as const);
    const hasFailed = project.shots.some((s) => shotOpsMap.get(s.id)?.status === 'failed');
    const subtitle = hasUnknownShot
      ? '有镜头提交状态未知，已暂停新发付费任务。请先检查状态，避免重复扣费。'
      : hasFailed
        ? '有镜头没有成功。可以重试，或取消勾选“参与最终合成”先用已完成的继续。'
        : doneAllShots.length === project.shots.length && project.shots.length > 0
          ? '点播放按钮可立即预览单个镜头，点镜头卡片可单独微调，不影响其他镜头。'
          : anyShotBusy
            ? '每次最多同时生成 2 个，其余的会自动排队。不需要的可以随时取消。'
            : '先看看画面描述，没问题就一起生成。点镜头可单独调整图片、时长和模型。';

    const selectedOp = selectedShot ? shotOpsMap.get(selectedShot.id) : undefined;
    const selectedBusy =
      selectedShot !== null &&
      (queuedShotIds.includes(selectedShot.id) ||
        runningShotIds.includes(selectedShot.id) ||
        ['submitting', 'queued', 'running', 'downloading'].includes(selectedOp?.status ?? ''));
    const selectedModel = selectedShot ? shotModelOf(selectedShot) : null;
    const selectedSupportedRes =
      selectedModel?.supportedResolutions ?? (['480p', '720p', '1080p'] as const);
    const selectedVideoUrl =
      selectedOp?.status === 'completed' && selectedOp.artifactId
        ? videoUrls[selectedOp.artifactId]
        : undefined;

    return (
      <div className={`ew-vs-split ${selectedShot ? 'ew-vs-split-open' : ''}`}>
        <div className="ew-vs-scroll">
          <div className="ew-vs-page">
            <div className="ew-vs-head">
              <div>
                <h1>生成镜头</h1>
                <p>{subtitle}</p>
              </div>
              {hasConfiguredModel && availableModels.length > 0 && (
                <div className="ew-vs-head-acts">
                  <select
                    className="ew-vs-pick"
                    aria-label="项目默认视频模型"
                    value={projectModel?.id ?? ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const nextModel = findModel(nextId);
                      const fittedRes = nextModel
                        ? fitResolution(nextModel.supportedResolutions, project.resolution)
                        : project.resolution;
                      persistProject({ ...project, modelId: nextId, resolution: fittedRes }, true);
                      if (remainingAuthorized > 0) {
                        void ports.revokeVideoAuthorization?.({ threadId: project.id });
                        showToast('已切换项目默认模型，下次生成需重新确认');
                      }
                    }}
                  >
                    {availableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>

                  <select
                    className="ew-vs-pick"
                    aria-label="项目默认分辨率"
                    value={project.resolution}
                    onChange={(e) => {
                      const nextRes = e.target.value as Resolution;
                      persistProject(
                        {
                          ...project,
                          resolution: nextRes,
                          shots: project.shots.map((s) =>
                            s.modelId ? s : { ...s, resolution: nextRes },
                          ),
                        },
                        true,
                      );
                    }}
                  >
                    {ALL_RESOLUTIONS.map((r) => {
                      const ok = (supportedProjectRes as readonly string[]).includes(r);
                      return (
                        <option key={r} value={r} disabled={!ok}>
                          {ok ? r : `${r}（不支持）`}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
            </div>

            {!hasConfiguredModel && (
              <div className="ew-vs-banner">
                <div>生成镜头需要先连接视频模型。脚本已经保存，配置完回来继续。</div>
                {onOpenSettings && (
                  <button type="button" className="ew-vs-btn ew-vs-btn-sm" onClick={onOpenSettings}>
                    去连接视频模型
                  </button>
                )}
              </div>
            )}

            {hasUnknownShot && (
              <div className="ew-vs-banner">
                <div>
                  <strong>已阻止自动重发：</strong>
                  检测到状态未知的镜头。请先检查状态查回原任务结果（零费用），避免重复扣费。
                </div>
                <button
                  type="button"
                  className="ew-vs-btn ew-vs-btn-sm"
                  onClick={() => void handleCheckUnknownStatus()}
                >
                  一键检查状态
                </button>
              </div>
            )}

            <div className="ew-vs-shots" data-ratio={project.aspectRatio}>
              {(() => {
                const timeline = computeShotTimeline(project.shots);
                return project.shots.map((shot, idx) => {
                  const range = timeline.ranges[idx];
                  const op = shotOpsMap.get(shot.id);
                  const isQueuedLocal = queuedShotIds.includes(shot.id);
                  const isRunningLocal = runningShotIds.includes(shot.id);
                  const status = isRunningLocal
                    ? op?.status === 'queued'
                      ? 'queued'
                      : 'running'
                    : isQueuedLocal
                      ? 'queued'
                      : (op?.status ?? 'draft');
                  const isDone = status === 'completed';
                  const isBusy =
                    status === 'queued' ||
                    status === 'running' ||
                    status === 'submitting' ||
                    status === 'downloading';
                  const isFailed = status === 'failed';
                  const isUnknown = status === 'outcomeUnknown';

                  return (
                    <article
                      key={shot.id}
                      className={`ew-vs-shot ${selectedShotId === shot.id ? 'ew-vs-shot-sel' : ''} ${
                        !shot.included ? 'ew-vs-shot-excluded' : ''
                      }`}
                    >
                      <div className="ew-vs-frame-wrap">
                        <button
                          type="button"
                          className="ew-vs-frame"
                          aria-label={`打开镜头 ${idx + 1}`}
                          onClick={() => {
                            setShotTip('');
                            setDrawerAutoPlay(false);
                            setSelectedShotId(shot.id);
                          }}
                        >
                          {isDone && op?.posterUrl ? (
                            <img src={op.posterUrl} alt="" className="ew-vs-frame-img" />
                          ) : isDone ? (
                            <span className="ew-vs-frame-desc">
                              <b>已生成视频片段</b>
                              <p>{shot.prompt}</p>
                            </span>
                          ) : (
                            <>
                              {(status === 'running' || status === 'submitting') && (
                                <span className="ew-vs-runbar" />
                              )}
                              <span
                                className={`ew-vs-frame-desc ${
                                  isFailed ? 'ew-vs-desc-bad' : isUnknown ? 'ew-vs-desc-warn' : ''
                                }`}
                              >
                                {isFailed ? (
                                  <>
                                    <b>服务商没有生成成功</b>
                                    <span>可以直接重试，或改一下画面描述。</span>
                                  </>
                                ) : isUnknown ? (
                                  <>
                                    <b>无法确认是否已扣费</b>
                                    <span>提交时连接中断。请先检查状态，避免重复生成。</span>
                                  </>
                                ) : (
                                  <p>{shot.prompt || '还没有画面描述'}</p>
                                )}
                              </span>
                            </>
                          )}
                        </button>

                        {isDone && (
                          <button
                            type="button"
                            className="ew-vs-playmark"
                            aria-label={`播放镜头 ${idx + 1}`}
                            title="播放这个镜头"
                            onClick={() => {
                              setShotTip('');
                              setDrawerAutoPlay(true);
                              setSelectedShotId(shot.id);
                            }}
                          >
                            {renderIcon('play')}
                          </button>
                        )}

                        {shot.referenceImageRefs.length > 0 && (
                          <span className="ew-vs-badge-tr">
                            参考图 {shot.referenceImageRefs.length}
                          </span>
                        )}
                      </div>

                      <div className="ew-vs-cap">
                        <strong>镜头 {idx + 1}</strong>
                        {range && <span className="ew-vs-tag ew-vs-num">{range}</span>}
                        {shot.shotSize && <span className="ew-vs-tag">{shot.shotSize}</span>}
                        {status === 'queued' && <span className="ew-vs-tag">排队中</span>}
                        {(status === 'running' ||
                          status === 'submitting' ||
                          status === 'downloading') && (
                          <span className="ew-vs-tag ew-vs-tag-run ew-vs-num">
                            {status === 'downloading'
                              ? '下载校验中'
                              : `生成中，${formatElapsed(op?.submittedAt ?? op?.createdAt, nowTick)}`}
                          </span>
                        )}
                        {isFailed && <span className="ew-vs-tag ew-vs-tag-bad">失败</span>}
                        {isUnknown && <span className="ew-vs-tag ew-vs-tag-warn">状态未知</span>}
                        {isDone && !shot.included && <span className="ew-vs-tag">不进成片</span>}
                        {isDone && shot.included && shot.stale && (
                          <span className="ew-vs-tag ew-vs-tag-warn">设置已改，画面还是旧的</span>
                        )}
                        {isDone && shot.included && !shot.stale && (
                          <span className="ew-vs-tag ew-vs-tag-ok">已完成</span>
                        )}

                        <span className="ew-vs-cap-acts">
                          {isBusy ? (
                            <button
                              type="button"
                              className="ew-vs-link ew-vs-link-bad"
                              onClick={() => void handleCancelShot(shot)}
                            >
                              取消
                            </button>
                          ) : isFailed ? (
                            <>
                              <button
                                type="button"
                                className="ew-vs-link"
                                onClick={() => void requestGenerateShots([shot])}
                              >
                                重试
                              </button>
                              <button
                                type="button"
                                className="ew-vs-link"
                                onClick={() => {
                                  setDrawerAutoPlay(false);
                                  setSelectedShotId(shot.id);
                                }}
                              >
                                调整
                              </button>
                            </>
                          ) : isUnknown ? (
                            <>
                              <button
                                type="button"
                                className="ew-vs-link"
                                onClick={() => void handleCheckUnknownStatus()}
                              >
                                检查状态
                              </button>
                              <button
                                type="button"
                                className="ew-vs-link ew-vs-link-warn"
                                onClick={() => setAckUnknownShotId(shot.id)}
                              >
                                仍要重发
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="ew-vs-link"
                              onClick={() => {
                                setDrawerAutoPlay(false);
                                setSelectedShotId(shot.id);
                              }}
                            >
                              {isDone ? '调整' : '编辑'}
                            </button>
                          )}
                        </span>
                      </div>

                      <p className="ew-vs-line">{shot.narration ?? ''}</p>

                      {ackUnknownShotId === shot.id && isUnknown && (
                        <div className="ew-vs-risk-box" role="alert">
                          提交后断网，服务商可能已受理并计费。建议先核对账单，再决定是否重发。
                          <div className="ew-vs-risk-acts">
                            <button
                              type="button"
                              className="ew-vs-btn ew-vs-btn-sm"
                              onClick={() => setAckUnknownShotId(null)}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              className="ew-vs-btn ew-vs-btn-sm ew-vs-btn-danger"
                              onClick={() => void handleForceResendUnknown(shot)}
                            >
                              确认风险并重发
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                });
              })()}
            </div>
          </div>
        </div>

        {selectedShot && (
          <aside className="ew-vs-panel" aria-label={`镜头 ${selectedShotIndex + 1} 设置`}>
            <header className="ew-vs-panel-head">
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm ew-vs-back-mobile"
                onClick={() => {
                  setSelectedShotId(null);
                  setDrawerAutoPlay(false);
                }}
              >
                {renderIcon('arrow-left')}
                <span>镜头列表</span>
              </button>
              <h2>镜头 {selectedShotIndex + 1}</h2>
              <button
                type="button"
                className="ew-vs-iconbtn ew-vs-close-desktop"
                aria-label="关闭"
                onClick={() => {
                  setSelectedShotId(null);
                  setDrawerAutoPlay(false);
                }}
              >
                {renderIcon('close')}
              </button>
            </header>

            {selectedOp?.status === 'completed' && (
              <div className="ew-vs-mini-player">
                <div className="ew-vs-mini-screen" data-ratio={project.aspectRatio}>
                  {selectedVideoUrl ? (
                    <video
                      key={selectedOp.artifactId ?? selectedOp.id}
                      className="ew-vs-stage-video"
                      src={selectedVideoUrl}
                      poster={selectedOp.posterUrl ?? undefined}
                      controls
                      autoPlay={drawerAutoPlay}
                      playsInline
                    />
                  ) : selectedOp.posterUrl ? (
                    <img src={selectedOp.posterUrl} alt="" className="ew-vs-frame-img" />
                  ) : (
                    <div className="ew-vs-frame-desc">
                      <b>视频已就绪</b>
                    </div>
                  )}
                </div>
                <p className="ew-vs-note">
                  {selectedOp.resolution} · {selectedOp.durationSec} 秒 ·{' '}
                  {selectedOp.generateAudio ? '含原片环境音' : '无声'}
                </p>
              </div>
            )}

            <div className="ew-vs-d-drawer-pair">
              <label className="ew-vs-field">
                <span>景别</span>
                <select
                  aria-label="镜头景别"
                  value={selectedShot.shotSize ?? ''}
                  onChange={(e) =>
                    updateShot(
                      selectedShot.id,
                      { shotSize: e.target.value || undefined },
                      { markStaleIfDone: true },
                    )
                  }
                >
                  <option value="">自动</option>
                  {SHOT_SIZES.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ew-vs-field">
                <span>机位 / 运镜</span>
                <input
                  type="text"
                  aria-label="镜头机位"
                  placeholder="如 正面平视机位"
                  value={selectedShot.camera ?? ''}
                  onChange={(e) =>
                    updateShot(
                      selectedShot.id,
                      { camera: e.target.value || undefined },
                      { markStaleIfDone: true },
                    )
                  }
                />
              </label>
            </div>

            <label className="ew-vs-field">
              <span>画面描述</span>
              <textarea
                className="ew-vs-area"
                rows={4}
                aria-label="镜头画面描述"
                value={selectedShot.prompt}
                onChange={(e) =>
                  updateShot(selectedShot.id, { prompt: e.target.value }, { markStaleIfDone: true })
                }
              />
              {hasDirectorMetadata(project) && (
                <small>提交生成时会自动拼装「生成目标」中的全局主体与场景一致性总纲。</small>
              )}
            </label>

            <div className="ew-vs-field">
              <span>
                图片（{selectedShot.referenceImageRefs.length} / {MAX_SHOT_REF_IMAGES}）
              </span>
              {selectedShot.referenceImageRefs.length > 0 && (
                <div className="ew-vs-files">
                  {selectedShot.referenceImageNames.map((name, ri) => (
                    <div key={`${name}_${ri}`} className="ew-vs-file">
                      <div className="ew-vs-file-th">
                        {selectedShot.referencePreviewUrls[ri] ? (
                          <img src={selectedShot.referencePreviewUrls[ri]} alt="" />
                        ) : (
                          renderIcon('image')
                        )}
                      </div>
                      <span className="ew-vs-file-nm" title={name}>
                        {name}
                      </span>
                      <button
                        type="button"
                        className="ew-vs-iconbtn"
                        aria-label={`移除 ${name}`}
                        onClick={() => handleRemoveShotRef(ri)}
                      >
                        {renderIcon('close')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {(project.assetMappings ?? []).some((a) => Boolean(a.referenceRef)) && (
                <div className="ew-vs-pool-picks" aria-label="从项目素材池选用">
                  <small>项目素材池（点按切换本镜引用，最多 {MAX_SHOT_REF_IMAGES} 张）：</small>
                  <div className="ew-vs-pool-chips">
                    {(project.assetMappings ?? [])
                      .filter((a) => Boolean(a.referenceRef))
                      .map((asset) => {
                        const active = selectedShot.referenceImageRefs.includes(
                          asset.referenceRef!,
                        );
                        return (
                          <button
                            key={asset.tag}
                            type="button"
                            className={`ew-vs-pool-chip ${active ? 'ew-vs-pool-chip-on' : ''}`}
                            aria-pressed={active}
                            title={`${asset.tag} · ${asset.fileName}`}
                            onClick={() => handleToggleShotPoolAsset(asset)}
                          >
                            {asset.previewUrl ? (
                              <img src={asset.previewUrl} alt="" className="ew-vs-img-chip-th" />
                            ) : (
                              renderIcon('image')
                            )}
                            <span>{asset.tag}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
              <input
                ref={shotFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                aria-label="上传镜头参考图片"
                onChange={(e) => {
                  void handleUploadShotImages(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-sm"
                disabled={selectedShot.referenceImageRefs.length >= MAX_SHOT_REF_IMAGES}
                onClick={() => shotFileInputRef.current?.click()}
              >
                {renderIcon('image')}
                <span>添加图片</span>
              </button>
              <small role="status">
                {shotTip ||
                  `加上图片，外观更不容易走样。单镜最多 ${MAX_SHOT_REF_IMAGES} 张（项目素材池最多 ${MAX_PROJECT_REF_IMAGES} 张）。`}
              </small>
              {project.aspectRatio === '9:16' && selectedShot.referenceImageRefs.length > 0 && (
                <small className="ew-vs-warn-text">
                  当前为竖屏 9:16，横图作为首帧时画幅会跟随首帧图片；建议换竖图以免合成留边。
                </small>
              )}
            </div>

            <label className="ew-vs-field">
              <span>时长</span>
              <select
                aria-label="镜头时长"
                value={String(selectedShot.durationSec)}
                onChange={(e) =>
                  updateShot(
                    selectedShot.id,
                    { durationSec: Number(e.target.value) },
                    { markStaleIfDone: true },
                  )
                }
              >
                {SHOT_SECONDS.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec} 秒
                  </option>
                ))}
              </select>
            </label>

            <label className="ew-vs-check">
              <span>参与最终合成</span>
              <input
                type="checkbox"
                checked={selectedShot.included}
                onChange={(e) => updateShot(selectedShot.id, { included: e.target.checked })}
              />
            </label>

            <details
              className="ew-vs-more"
              open={moreOpen}
              onToggle={(e) => setMoreOpen((e.target as HTMLDetailsElement).open)}
            >
              <summary>更多设置</summary>
              {availableModels.length > 0 && (
                <label className="ew-vs-field">
                  <span>视频模型</span>
                  <select
                    aria-label="单镜视频模型"
                    value={selectedModel?.id ?? ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const nextModel = findModel(nextId);
                      const nextRes = nextModel
                        ? fitResolution(nextModel.supportedResolutions, selectedShot.resolution)
                        : selectedShot.resolution;
                      updateShot(
                        selectedShot.id,
                        { modelId: nextId, resolution: nextRes },
                        { markStaleIfDone: true },
                      );
                    }}
                  >
                    {availableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="ew-vs-field">
                <span>分辨率</span>
                <select
                  aria-label="单镜分辨率"
                  value={selectedShot.resolution}
                  onChange={(e) =>
                    updateShot(
                      selectedShot.id,
                      { resolution: e.target.value as Resolution },
                      { markStaleIfDone: true },
                    )
                  }
                >
                  {ALL_RESOLUTIONS.map((r) => {
                    const ok = (selectedSupportedRes as readonly string[]).includes(r);
                    return (
                      <option key={r} value={r} disabled={!ok}>
                        {ok ? r : `${r}（不支持）`}
                      </option>
                    );
                  })}
                </select>
                <small>只改这个镜头，其他镜头沿用顶部默认设置。</small>
              </label>

              <label className="ew-vs-check">
                <span>生成原片环境音</span>
                <input
                  type="checkbox"
                  checked={selectedShot.generateAudio}
                  onChange={(e) =>
                    updateShot(
                      selectedShot.id,
                      { generateAudio: e.target.checked },
                      { markStaleIfDone: true },
                    )
                  }
                />
              </label>
            </details>

            {selectedBusy ? (
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-wide ew-vs-btn-danger"
                onClick={() => void handleCancelShot(selectedShot)}
              >
                取消正在生成的镜头
              </button>
            ) : selectedOp?.status === 'outcomeUnknown' ? (
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-wide"
                onClick={() => void handleCheckUnknownStatus()}
              >
                检查这个镜头的状态
              </button>
            ) : (
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-wide"
                disabled={!hasConfiguredModel || !selectedShot.prompt.trim()}
                onClick={() => void requestGenerateShots([selectedShot])}
              >
                {selectedOp?.status === 'completed'
                  ? selectedShot.stale
                    ? '按新设置重新生成'
                    : '重新生成这个镜头'
                  : '只生成这个镜头'}
              </button>
            )}
          </aside>
        )}
      </div>
    );
  };

  /* -------------------- 渲染：第 3 步 成片 -------------------- */

  const renderFinalStep = () => {
    if (!project) return null;
    const viewingOp = viewingVersionId
      ? (composedOps.find((o) => o.id === viewingVersionId) ?? null)
      : null;
    const latestReadyOp = !composeDirty ? (composedOps[0] ?? null) : null;
    const activeComposedOp = viewingOp ?? latestReadyOp;
    const activeComposedUrl = activeComposedOp?.artifactId
      ? videoUrls[activeComposedOp.artifactId]
      : undefined;

    const safeSegIdx = Math.min(activeSegIndex, Math.max(0, previewSegments.length - 1));
    const currentSeg = previewSegments[safeSegIdx];
    const segShotOp = currentSeg?.shot ? shotOpsMap.get(currentSeg.shot.id) : undefined;
    const segShotUrl = segShotOp?.artifactId ? videoUrls[segShotOp.artifactId] : undefined;
    const displayRatio = activeComposedOp?.aspectRatio ?? project.aspectRatio;

    const isLatestDone = Boolean(composedOps[0] && !composeDirty);
    const outroSummary = project.outroEnabled !== false ? brandName : '不加片尾';

    return (
      <div className="ew-vs-scroll">
        <div className="ew-vs-page">
          <div className="ew-vs-head">
            <div>
              <h1>{isLatestDone ? '视频做好了' : '合成视频'}</h1>
              <p>
                {isLatestDone
                  ? '还想改就调整右边的设置，会另存为新版本，不覆写旧版本。'
                  : '右边的设置都有默认值，可以直接在本机合成。'}
              </p>
            </div>
          </div>

          <div className="ew-vs-final">
            <div>
              {viewingOp && (
                <div className="ew-vs-ver-banner">
                  <span>
                    正在回看{' '}
                    <strong>版本 {composedOps.length - composedOps.indexOf(viewingOp)}</strong>（
                    {ratioLabel(viewingOp.aspectRatio)}）
                  </span>
                  <button
                    type="button"
                    className="ew-vs-link"
                    onClick={() => setViewingVersionId(null)}
                  >
                    回到当前预览
                  </button>
                </div>
              )}

              <div className="ew-vs-player">
                <div className="ew-vs-screen" data-ratio={displayRatio}>
                  {activeComposedOp ? (
                    activeComposedUrl ? (
                      <video
                        className="ew-vs-stage-video"
                        src={activeComposedUrl}
                        poster={activeComposedOp.posterUrl ?? undefined}
                        controls
                        playsInline
                      />
                    ) : activeComposedOp.posterUrl ? (
                      <img src={activeComposedOp.posterUrl} alt="" className="ew-vs-frame-img" />
                    ) : (
                      <div className="ew-vs-frame-desc">
                        <b>成片已生成</b>
                      </div>
                    )
                  ) : currentSeg?.kind === 'end' ? (
                    <div className="ew-vs-outro">
                      {brandPreviewUrls.logo ? (
                        <img src={brandPreviewUrls.logo} alt="" className="ew-vs-outro-logo-img" />
                      ) : brandVi?.logoPath ? (
                        <span className="ew-vs-outro-logo">{brandName.slice(0, 2)}</span>
                      ) : null}
                      <b>{brandName}</b>
                      <span>{brandSlogan}</span>
                      {brandCta && <em>{brandCta}</em>}
                      {brandPreviewUrls.qr ? (
                        <img src={brandPreviewUrls.qr} alt="" className="ew-vs-outro-qr-img" />
                      ) : brandVi?.qrImagePath ? (
                        <span className="ew-vs-outro-qr-tag">已配置二维码</span>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      {segShotUrl ? (
                        <video
                          className="ew-vs-stage-video"
                          src={segShotUrl}
                          poster={segShotOp?.posterUrl ?? undefined}
                          controls
                          playsInline
                        />
                      ) : segShotOp?.posterUrl ? (
                        <img src={segShotOp.posterUrl} alt="" className="ew-vs-frame-img" />
                      ) : (
                        <div className="ew-vs-frame-desc">
                          <b>{currentSeg?.label ?? '镜头预览'}</b>
                          <p>{currentSeg?.shot?.prompt ?? ''}</p>
                        </div>
                      )}
                      {project.watermarkEnabled && (
                        <span className="ew-vs-wm">
                          <i />
                          {brandName}
                        </span>
                      )}
                      {project.subtitlesEnabled !== false &&
                        currentSeg?.shot?.narration?.trim() && (
                          <div className="ew-vs-sub">
                            <span>{currentSeg.shot.narration}</span>
                          </div>
                        )}
                    </>
                  )}
                </div>
              </div>

              {!activeComposedOp && previewSegments.length > 0 && (
                <div className="ew-vs-controls">
                  <div className="ew-vs-segs">
                    {previewSegments.map((seg, i) => (
                      <button
                        key={`${seg.label}_${i}`}
                        type="button"
                        className="ew-vs-seg"
                        style={{ flexGrow: seg.sec }}
                        aria-current={i === safeSegIdx ? 'true' : undefined}
                        aria-label={seg.label}
                        title={seg.label}
                        onClick={() => setActiveSegIndex(i)}
                      >
                        <i>
                          <u className={i <= safeSegIdx ? 'ew-vs-seg-filled' : ''} />
                        </i>
                        <span>
                          {previewSegments.length > 7 && seg.kind === 'shot' ? i + 1 : seg.label}
                        </span>
                      </button>
                    ))}
                  </div>
                  <span className="ew-vs-num ew-vs-note">{totalPreviewSec} 秒</span>
                </div>
              )}

              <p className="ew-vs-note ew-vs-stage-hint">
                {viewingOp
                  ? '这是已合成的历史版本回放，包含当时的画幅、字幕与片尾。'
                  : isLatestDone
                    ? '可直接播放检查成片效果，或点击下方「另存为」导出 MP4。'
                    : '现在是镜头预览，配音和背景音乐要本机合成后才能听到。'}
              </p>

              {composedOps.length > 0 && (
                <section className="ew-vs-vers">
                  <h2>版本（点按可回放对比）</h2>
                  {composedOps.map((op, idx) => {
                    const verNum = composedOps.length - idx;
                    const isViewing =
                      viewingVersionId === op.id ||
                      (!viewingVersionId && !composeDirty && idx === 0);
                    return (
                      <div key={op.id} className={`ew-vs-ver ${isViewing ? 'ew-vs-ver-on' : ''}`}>
                        <div className="ew-vs-ver-main">
                          <strong>版本 {verNum}</strong>
                          <span>
                            {ratioLabel(op.aspectRatio)}，{op.durationSec} 秒，
                            {formatTimeStamp(op.completedAt ?? op.createdAt)}
                          </span>
                        </div>
                        <div className="ew-vs-ver-acts">
                          <button
                            type="button"
                            className="ew-vs-btn ew-vs-btn-sm"
                            onClick={() => {
                              setViewingVersionId(viewingVersionId === op.id ? null : op.id);
                              if (op.artifactId) ensureVideoUrl(op.artifactId);
                            }}
                          >
                            {viewingVersionId === op.id ? '正在回看' : '回放'}
                          </button>
                          <button
                            type="button"
                            className="ew-vs-btn ew-vs-btn-sm"
                            onClick={() => void handleSaveAs(op.artifactId, `版本 ${verNum}`)}
                          >
                            另存为
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </section>
              )}
            </div>

            <section className="ew-vs-opts">
              <h2>设置</h2>

              {/* 配音 */}
              <details
                className="ew-vs-opt"
                open={openSettingKey === 'voice'}
                onToggle={(e) => {
                  if ((e.target as HTMLDetailsElement).open) setOpenSettingKey('voice');
                  else if (openSettingKey === 'voice') setOpenSettingKey(null);
                }}
              >
                <summary>
                  <b>配音</b>
                  <span>{currentVoiceLabel}</span>
                  {renderIcon('chevron-right')}
                </summary>
                <div className="ew-vs-opt-in">
                  <label className="ew-vs-check">
                    <span>给视频配音</span>
                    <input
                      type="checkbox"
                      checked={project.voiceEnabled !== false}
                      onChange={(e) => {
                        setComposeDirty(true);
                        setViewingVersionId(null);
                        persistProject({ ...project, voiceEnabled: e.target.checked });
                      }}
                    />
                  </label>
                  <label className="ew-vs-field">
                    <span>声音</span>
                    <select
                      aria-label="配音声音"
                      value={project.ttsVoice}
                      onChange={(e) => {
                        setComposeDirty(true);
                        setViewingVersionId(null);
                        persistProject({
                          ...project,
                          ttsVoice: e.target.value,
                          voiceoverRef: null,
                        });
                      }}
                    >
                      {ttsVoiceOptions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="ew-vs-field">
                    <span>语速</span>
                    <select
                      aria-label="配音语速"
                      value={String(project.ttsSpeed)}
                      onChange={(e) => {
                        setComposeDirty(true);
                        setViewingVersionId(null);
                        persistProject({
                          ...project,
                          ttsSpeed: Number(e.target.value),
                          voiceoverRef: null,
                        });
                      }}
                    >
                      <option value="0.9">慢一点</option>
                      <option value="1.05">正常</option>
                      <option value="1.2">快一点</option>
                    </select>
                  </label>
                  <p className="ew-vs-note">
                    开启配音后，原片环境音会自动压低。旁白来自脚本。
                    <button type="button" className="ew-vs-link" onClick={() => setView('script')}>
                      去改脚本
                    </button>
                    {settings && !settings.ttsEnabled && onOpenSettings && (
                      <>
                        {' · '}
                        <button type="button" className="ew-vs-link" onClick={onOpenSettings}>
                          去设置启用配音
                        </button>
                      </>
                    )}
                  </p>
                </div>
              </details>

              {/* 字幕 */}
              <details
                className="ew-vs-opt"
                open={openSettingKey === 'sub'}
                onToggle={(e) => {
                  if ((e.target as HTMLDetailsElement).open) setOpenSettingKey('sub');
                  else if (openSettingKey === 'sub') setOpenSettingKey(null);
                }}
              >
                <summary>
                  <b>字幕</b>
                  <span>{project.subtitlesEnabled !== false ? '显示' : '不显示'}</span>
                  {renderIcon('chevron-right')}
                </summary>
                <div className="ew-vs-opt-in">
                  <label className="ew-vs-check">
                    <span>显示字幕</span>
                    <input
                      type="checkbox"
                      checked={project.subtitlesEnabled !== false}
                      onChange={(e) => {
                        setComposeDirty(true);
                        setViewingVersionId(null);
                        persistProject({ ...project, subtitlesEnabled: e.target.checked });
                      }}
                    />
                  </label>
                  <p className="ew-vs-note">
                    字幕跟着旁白走，毫秒级自动对齐，竖屏自动避开底部遮挡区。
                  </p>
                </div>
              </details>

              {/* 音乐 */}
              <details
                className="ew-vs-opt"
                open={openSettingKey === 'bgm'}
                onToggle={(e) => {
                  if ((e.target as HTMLDetailsElement).open) setOpenSettingKey('bgm');
                  else if (openSettingKey === 'bgm') setOpenSettingKey(null);
                }}
              >
                <summary>
                  <b>音乐</b>
                  <span>{project.bgmName || '无'}</span>
                  {renderIcon('chevron-right')}
                </summary>
                <div className="ew-vs-opt-in">
                  <input
                    ref={bgmFileInputRef}
                    type="file"
                    accept="audio/mpeg,audio/mp4,audio/wav,audio/aac,.mp3,.m4a,.wav,.aac"
                    hidden
                    aria-label="选择背景音乐文件"
                    onChange={(e) => {
                      void handleUploadBgm(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  {project.bgmName ? (
                    <>
                      <div className="ew-vs-file">
                        <span className="ew-vs-file-nm" title={project.bgmName}>
                          {project.bgmName}
                        </span>
                        <button
                          type="button"
                          className="ew-vs-iconbtn"
                          aria-label="移除音乐"
                          onClick={() => {
                            setComposeDirty(true);
                            setViewingVersionId(null);
                            persistProject({ ...project, bgmPath: '', bgmName: '' }, true);
                          }}
                        >
                          {renderIcon('close')}
                        </button>
                      </div>
                      <label className="ew-vs-check">
                        <span>说话时自动压低音乐</span>
                        <input
                          type="checkbox"
                          checked={project.bgmDucking}
                          onChange={(e) => {
                            setComposeDirty(true);
                            setViewingVersionId(null);
                            persistProject({ ...project, bgmDucking: e.target.checked });
                          }}
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ew-vs-btn ew-vs-btn-sm"
                        onClick={() => bgmFileInputRef.current?.click()}
                      >
                        选择音频文件
                      </button>
                      <p className="ew-vs-note">本地混音，音乐文件不会上传云端。</p>
                    </>
                  )}
                </div>
              </details>

              {/* 片尾 */}
              <details
                className="ew-vs-opt"
                open={openSettingKey === 'end'}
                onToggle={(e) => {
                  const isOpen = (e.target as HTMLDetailsElement).open;
                  if (isOpen) {
                    setOpenSettingKey('end');
                    if (
                      project.outroEnabled !== false &&
                      previewSegments.length > 0 &&
                      !viewingOp
                    ) {
                      setActiveSegIndex(previewSegments.length - 1);
                      setComposeDirty(true);
                    }
                  } else if (openSettingKey === 'end') {
                    setOpenSettingKey(null);
                  }
                }}
              >
                <summary>
                  <b>片尾</b>
                  <span>{outroSummary}</span>
                  {renderIcon('chevron-right')}
                </summary>
                <div className="ew-vs-opt-in">
                  <label className="ew-vs-check">
                    <span>在最后加 3 秒片尾</span>
                    <input
                      type="checkbox"
                      checked={project.outroEnabled !== false}
                      onChange={(e) => {
                        setComposeDirty(true);
                        setViewingVersionId(null);
                        persistProject({ ...project, outroEnabled: e.target.checked });
                      }}
                    />
                  </label>
                  <label className="ew-vs-field">
                    <span>品牌名</span>
                    <input
                      type="text"
                      value={brandVi?.brandName ?? brandName}
                      onChange={(e) =>
                        void persistBrandViFields({
                          workspacePath: effectiveWorkspace,
                          brandName: e.target.value,
                          slogan: brandVi?.slogan ?? brandSlogan,
                          ctaText: brandVi?.ctaText ?? brandCta,
                          logoPath: brandVi?.logoPath ?? '',
                          qrImagePath: brandVi?.qrImagePath ?? '',
                          bgColor: brandVi?.bgColor ?? '',
                          accentColor: brandVi?.accentColor ?? '',
                          textColor: brandVi?.textColor ?? '',
                        })
                      }
                    />
                  </label>
                  <label className="ew-vs-field">
                    <span>宣传语</span>
                    <input
                      type="text"
                      value={brandVi?.slogan ?? brandSlogan}
                      onChange={(e) =>
                        void persistBrandViFields({
                          workspacePath: effectiveWorkspace,
                          brandName: brandVi?.brandName ?? brandName,
                          slogan: e.target.value,
                          ctaText: brandVi?.ctaText ?? brandCta,
                          logoPath: brandVi?.logoPath ?? '',
                          qrImagePath: brandVi?.qrImagePath ?? '',
                          bgColor: brandVi?.bgColor ?? '',
                          accentColor: brandVi?.accentColor ?? '',
                          textColor: brandVi?.textColor ?? '',
                        })
                      }
                    />
                  </label>
                  <label className="ew-vs-field">
                    <span>引导语</span>
                    <input
                      type="text"
                      value={brandVi?.ctaText ?? brandCta}
                      onChange={(e) =>
                        void persistBrandViFields({
                          workspacePath: effectiveWorkspace,
                          brandName: brandVi?.brandName ?? brandName,
                          slogan: brandVi?.slogan ?? brandSlogan,
                          ctaText: e.target.value,
                          logoPath: brandVi?.logoPath ?? '',
                          qrImagePath: brandVi?.qrImagePath ?? '',
                          bgColor: brandVi?.bgColor ?? '',
                          accentColor: brandVi?.accentColor ?? '',
                          textColor: brandVi?.textColor ?? '',
                        })
                      }
                    />
                  </label>
                  <div className="ew-vs-field">
                    <span>标志和二维码</span>
                    <input
                      ref={logoFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      aria-label="上传品牌标志"
                      onChange={(e) => {
                        void handleUploadBrandImage(e.target.files?.[0], 'logo');
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={qrFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      aria-label="上传片尾二维码"
                      onChange={(e) => {
                        void handleUploadBrandImage(e.target.files?.[0], 'qr');
                        e.target.value = '';
                      }}
                    />
                    <div className="ew-vs-btn-row">
                      <button
                        type="button"
                        className="ew-vs-btn ew-vs-btn-sm"
                        onClick={() => logoFileInputRef.current?.click()}
                      >
                        {brandVi?.logoPath ? '✓ 已添加标志' : '添加标志'}
                      </button>
                      <button
                        type="button"
                        className="ew-vs-btn ew-vs-btn-sm"
                        onClick={() => qrFileInputRef.current?.click()}
                      >
                        {brandVi?.qrImagePath ? '✓ 已添加二维码' : '添加二维码'}
                      </button>
                    </div>
                  </div>
                  <label className="ew-vs-check">
                    <span>在正片右上角显示标志</span>
                    <input
                      type="checkbox"
                      checked={project.watermarkEnabled}
                      onChange={(e) => {
                        setComposeDirty(true);
                        setViewingVersionId(null);
                        persistProject({ ...project, watermarkEnabled: e.target.checked });
                      }}
                    />
                  </label>
                  <p className="ew-vs-note">
                    保存在工作区「{workspaceName(effectiveWorkspace)}
                    」，永不上传云端；下次做视频会自动带上。
                  </p>
                </div>
              </details>

              {/* 画幅 */}
              <details
                className="ew-vs-opt"
                open={openSettingKey === 'out'}
                onToggle={(e) => {
                  if ((e.target as HTMLDetailsElement).open) setOpenSettingKey('out');
                  else if (openSettingKey === 'out') setOpenSettingKey(null);
                }}
              >
                <summary>
                  <b>画幅</b>
                  <span>{ratioLabel(project.aspectRatio)}</span>
                  {renderIcon('chevron-right')}
                </summary>
                <div className="ew-vs-opt-in">
                  <label className="ew-vs-field">
                    <span>输出画幅</span>
                    <select
                      aria-label="输出画幅"
                      value={project.aspectRatio}
                      onChange={(e) => {
                        setComposeDirty(true);
                        setViewingVersionId(null);
                        persistProject(
                          { ...project, aspectRatio: e.target.value as AspectRatio },
                          true,
                        );
                      }}
                    >
                      <option value="16:9">横屏 16:9</option>
                      <option value="9:16">竖屏 9:16</option>
                    </select>
                    <small>切换画幅会在本机重新适配（¥0），想铺满需要按新画幅重生成镜头。</small>
                  </label>
                </div>
              </details>
            </section>
          </div>
        </div>
      </div>
    );
  };

  /* -------------------- 渲染：底部栏与内联确认 -------------------- */

  const renderInlineConfirmBar = () => {
    if (view !== 'final' || !ttsConfirmOpen || !project) return null;
    const hostLabel = settings?.ttsBaseUrl
      ? formatHost(settings.ttsBaseUrl)
      : 'openspeech.bytedance.com';
    return (
      <div className="ew-vs-inline-confirm" role="region" aria-label="确认生成配音">
        <div className="ew-vs-ic-body">
          <strong>先生成中文配音，再本机合成（无需弹窗）</strong>
          <p>
            将发送 {includedDoneShots.length} 段旁白（共 {includedNarrationChars} 字）至配音服务（
            {hostLabel}，本机钥匙串凭据），按字数计费。视频、产品图与品牌素材不会发送。
          </p>
          <label className="ew-vs-ic-chk">
            <input
              type="checkbox"
              checked={ttsRememberChecked}
              onChange={(e) => setTtsRememberChecked(e.target.checked)}
            />
            <span>本视频后续改旁白或换声音时不再重复确认</span>
          </label>
        </div>
        <div className="ew-vs-ic-acts">
          <button
            type="button"
            className="ew-vs-btn ew-vs-btn-sm"
            onClick={() => setTtsConfirmOpen(false)}
          >
            取消
          </button>
          <button
            type="button"
            className="ew-vs-btn ew-vs-btn-primary"
            onClick={() => {
              if (ttsRememberChecked) setTtsSessionAuth(true);
              void executeCompose(true);
            }}
          >
            确认配音并合成
          </button>
        </div>
      </div>
    );
  };

  const renderFooter = () => {
    if (!project) return null;

    if (view === 'script') {
      const hasEmpty = project.shots.some(
        (s) => (s.lipSync !== 'none' && !(s.narration ?? '').trim()) || !s.prompt.trim(),
      );
      const timeline = computeShotTimeline(project.shots);
      const overSec = estimatedReadSec - project.targetDurationSec;
      return (
        <footer className="ew-vs-foot">
          <div className="ew-vs-hint ew-vs-num">
            {hasEmpty ? (
              <span className="ew-vs-warn-text">有空着的旁白或画面，补上后再继续。</span>
            ) : overSec > 1 ? (
              <>
                <span className="ew-vs-warn-text">
                  旁白约 {estimatedReadSec} 秒，比目标长 {overSec} 秒。
                </span>
                {!rewritePreview && (
                  <button
                    type="button"
                    className="ew-vs-link"
                    onClick={() => void handleAiRewrite('concise')}
                  >
                    让 AI 缩短
                  </button>
                )}
              </>
            ) : (
              <span>
                {project.shots.length} 镜 · 时间线 {timeline.totalSec} 秒 · 旁白约{' '}
                {estimatedReadSec} 秒
              </span>
            )}
          </div>
          <div className="ew-vs-acts">
            <button
              type="button"
              className="ew-vs-btn ew-vs-btn-primary"
              disabled={
                Boolean(rewritePreview) ||
                hasEmpty ||
                planningStage !== 'ready' ||
                Boolean(enrichingShotId)
              }
              onClick={() => setView('shots')}
            >
              下一步：镜头
            </button>
          </div>
        </footer>
      );
    }

    if (view === 'shots') {
      const authPill =
        remainingAuthorized > 0 ? (
          <span className="ew-vs-auth-pill ew-vs-num">
            已连续授权，剩 {remainingAuthorized} 镜
            <button
              type="button"
              className="ew-vs-link"
              onClick={() => void handleRevokeBatchAuth()}
            >
              撤销
            </button>
          </span>
        ) : null;

      if (!hasConfiguredModel) {
        return (
          <footer className="ew-vs-foot">
            <div className="ew-vs-hint">还没有连接视频模型</div>
            <div className="ew-vs-acts">
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-primary"
                onClick={onOpenSettings}
              >
                去连接视频模型
              </button>
            </div>
          </footer>
        );
      }

      if (hasUnknownShot) {
        return (
          <footer className="ew-vs-foot">
            <div className="ew-vs-hint">
              <span className="ew-vs-warn-text">存在状态未知镜头，请先检查状态再继续生成</span>
            </div>
            <div className="ew-vs-acts">
              {includedDoneShots.length > 0 && (
                <button
                  type="button"
                  className="ew-vs-btn"
                  onClick={() => {
                    setSelectedShotId(null);
                    setView('final');
                  }}
                >
                  先用完成的 {includedDoneShots.length} 个
                </button>
              )}
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-primary"
                onClick={() => void handleCheckUnknownStatus()}
              >
                检查状态
              </button>
            </div>
          </footer>
        );
      }

      if (anyShotBusy) {
        return (
          <footer className="ew-vs-foot">
            <div className="ew-vs-hint ew-vs-num" role="status">
              <span>
                已完成 {doneAllShots.length} / {project.shots.length}
                。可以先去做别的，关掉窗口也不会丢。
              </span>
              {authPill}
            </div>
            <div className="ew-vs-acts">
              <button
                type="button"
                className="ew-vs-btn"
                onClick={() => void handleCancelAllBusy()}
              >
                取消生成
              </button>
              <button type="button" className="ew-vs-btn ew-vs-btn-primary" disabled>
                正在生成
              </button>
            </div>
          </footer>
        );
      }

      const pendingShots = project.shots.filter((s) => {
        const st = shotOpsMap.get(s.id)?.status;
        return !st || st === 'failed' || st === 'cancelled';
      });
      const failedCount = project.shots.filter(
        (s) => shotOpsMap.get(s.id)?.status === 'failed',
      ).length;

      if (pendingShots.length === 0) {
        return (
          <footer className="ew-vs-foot">
            <div className="ew-vs-hint ew-vs-num">
              <span>
                {staleShots.length > 0
                  ? `${project.shots.length} 个镜头已完成，其中 ${staleShots.length} 个修改了设置`
                  : `${project.shots.length} 个镜头都好了`}
                {includedDoneShots.length < doneAllShots.length
                  ? `（已选 ${includedDoneShots.length} 个进成片）`
                  : ''}
              </span>
              {authPill}
            </div>
            <div className="ew-vs-acts">
              {staleShots.length > 0 && (
                <button
                  type="button"
                  className="ew-vs-btn"
                  onClick={() => void requestGenerateShots(staleShots)}
                >
                  重生成修改的 {staleShots.length} 个
                </button>
              )}
              <button
                type="button"
                className="ew-vs-btn ew-vs-btn-primary"
                disabled={includedDoneShots.length === 0}
                onClick={() => {
                  setSelectedShotId(null);
                  setView('final');
                }}
              >
                下一步：成片
              </button>
            </div>
          </footer>
        );
      }

      return (
        <footer className="ew-vs-foot">
          <div className="ew-vs-hint ew-vs-num">
            <span>
              {failedCount > 0
                ? `${doneAllShots.length} 个完成，${failedCount} 个失败`
                : doneAllShots.length > 0
                  ? `已完成 ${doneAllShots.length} / ${project.shots.length}`
                  : '首次生成会弹出 1 次确认，可顺便开启本视频连续授权'}
            </span>
            {authPill}
          </div>
          <div className="ew-vs-acts">
            {includedDoneShots.length > 0 && (
              <button
                type="button"
                className="ew-vs-btn"
                onClick={() => {
                  setSelectedShotId(null);
                  setView('final');
                }}
              >
                先用完成的 {includedDoneShots.length} 个
              </button>
            )}
            <button
              type="button"
              className="ew-vs-btn ew-vs-btn-primary"
              onClick={() => void requestGenerateShots(pendingShots)}
            >
              {failedCount === pendingShots.length
                ? `重试 ${failedCount} 个镜头`
                : `生成 ${pendingShots.length} 个镜头`}
            </button>
          </div>
        </footer>
      );
    }

    // 第 3 步底部栏
    const ttsPill = ttsSessionAuth ? (
      <span className="ew-vs-auth-pill">
        配音已授权
        <button
          type="button"
          className="ew-vs-link"
          onClick={() => {
            setTtsSessionAuth(false);
            showToast('已撤销配音免确认授权');
          }}
        >
          撤销
        </button>
      </span>
    ) : null;

    if (composing) {
      return (
        <footer className="ew-vs-foot">
          <div className="ew-vs-hint" role="status">
            正在本机合成（FFmpeg，不收费）
          </div>
          <div className="ew-vs-acts">
            <button type="button" className="ew-vs-btn ew-vs-btn-primary" disabled>
              正在合成
            </button>
          </div>
        </footer>
      );
    }

    const latestOp = composedOps[0];
    if (latestOp && !composeDirty) {
      return (
        <footer className="ew-vs-foot">
          <div className="ew-vs-hint">
            <span>
              版本 {composedOps.length} 已保存在本机（工作区：{workspaceName(effectiveWorkspace)}）
            </span>
            {ttsPill}
          </div>
          <div className="ew-vs-acts">
            <button
              type="button"
              className="ew-vs-btn ew-vs-btn-primary"
              onClick={() => void handleSaveAs(latestOp.artifactId, `版本 ${composedOps.length}`)}
            >
              另存为
            </button>
          </div>
        </footer>
      );
    }

    const willNeedInlineTts =
      project.voiceEnabled !== false &&
      Boolean(settings?.ttsEnabled) &&
      !project.voiceoverRef &&
      !ttsSessionAuth;

    return (
      <footer className="ew-vs-foot">
        <div className="ew-vs-hint">
          <span>在本机合成，不收费{willNeedInlineTts ? '；配音会在上方内联确认' : ''}</span>
          {ttsPill}
        </div>
        <div className="ew-vs-acts">
          <button
            type="button"
            className="ew-vs-btn ew-vs-btn-primary"
            disabled={ttsConfirmOpen || includedDoneShots.length === 0}
            onClick={handleClickCompose}
          >
            {composedOps.length > 0 ? '合成新版本' : '合成视频'}
          </button>
        </div>
      </footer>
    );
  };

  /* -------------------- 渲染：唯一弹窗（K6 云端视频确认） -------------------- */

  const renderConfirmDialog = () => {
    if (!confirmBatchShots?.length || !project) return null;
    const list = confirmBatchShots;
    const refNames = [...new Set(list.flatMap((s) => s.referenceImageNames))];
    const modelsUsed = [
      ...new Set(list.map((s) => shotModelOf(s)).filter((m): m is ModelOption => Boolean(m))),
    ];
    const resolutions = [...new Set(list.map((s) => s.resolution))];
    const specText =
      resolutions.length > 1
        ? resolutions
            .map((r) => `${r} ${list.filter((s) => s.resolution === r).length} 个`)
            .join('、')
        : (resolutions[0] ?? project.resolution);
    const totalSec = list.reduce((acc, s) => acc + s.durationSec, 0);
    const withAudio = list.some((s) => s.generateAudio);
    const title =
      list.length > 1
        ? `生成 ${list.length} 个镜头？`
        : `生成镜头 ${project.shots.findIndex((s) => s.id === list[0]!.id) + 1}？`;

    return (
      <Dialog
        title={title}
        confirmLabel={batchAuthChecked ? '确认并生成（含连续授权）' : '确认并生成'}
        onCancel={() => {
          setConfirmBatchShots(null);
          setConfirmReason(null);
        }}
        onConfirm={() => void handleConfirmBatchGenerate()}
      >
        {confirmReason && <p className="ew-vs-note ew-vs-warn-text">{confirmReason}</p>}
        <dl className="ew-vs-dl">
          <dt>发送内容</dt>
          <dd>
            {project.entities && project.entities.length > 0
              ? `1 份全局一致性总纲（锁定 ${project.entities.length} 个主体）+ `
              : ''}
            {list.length} 段画面描述
            {refNames.length > 0 ? `和 ${refNames.length} 张图片（${refNames.join('、')}）` : ''}。
            <br />
            <span className="ew-vs-note">本机 PRD、品牌 VI 与其他文件不会发送。</span>
          </dd>
          <dt>发送给</dt>
          <dd>
            {modelsUsed.map((m) => m.name).join('、') || settings?.model || '已配置视频模型'}
            <br />
            <span className="ew-vs-note">
              {[
                ...new Set(
                  modelsUsed.map((m) => (m.baseUrl === 'hosted' ? '组织云端托管网关' : m.baseUrl)),
                ),
              ].join('、') ||
                (settings?.baseUrl === 'hosted' ? '组织云端托管网关' : settings?.baseUrl)}{' '}
              ·{' '}
              {modelsUsed[0]
                ? keySourceLabel(modelsUsed[0].keySource, modelsUsed[0].keyLast4)
                : '本机钥匙串'}
            </span>
          </dd>
          <dt>规格与费用</dt>
          <dd>
            {specText}，{ratioLabel(project.aspectRatio)}，共 {totalSec} 秒
            {withAudio ? '（含环境音）' : '（无声）'}。
            <br />
            <span className="ew-vs-note">由服务商按规格和时长计费，这里无法预估金额。</span>
          </dd>
        </dl>

        <label className="ew-vs-batch-opt">
          <input
            type="checkbox"
            checked={batchAuthChecked}
            onChange={(e) => setBatchAuthChecked(e.target.checked)}
          />
          <span>
            <strong>本视频后续生成免再弹窗</strong>
            （连续授权最多 10
            个镜头，含本次；覆盖不超过本次的模型、分辨率与时长范围，随时可在底栏撤销）
          </span>
        </label>
      </Dialog>
    );
  };

  /* -------------------- 主容器 -------------------- */

  const stepIndex = view === 'script' ? 0 : view === 'shots' ? 1 : view === 'final' ? 2 : -1;
  const canOpenFinal = includedDoneShots.length > 0 || composedOps.length > 0;

  return (
    <section className="ew-vstudio" aria-label="视频工作室">
      {view === 'home' ? (
        renderHome()
      ) : project ? (
        <>
          <header className="ew-vs-top">
            <button
              type="button"
              className="ew-vs-iconbtn"
              aria-label="返回视频工作室"
              title="返回视频工作室"
              onClick={() => {
                setSelectedShotId(null);
                setDrawerAutoPlay(false);
                setTtsConfirmOpen(false);
                setView('home');
              }}
            >
              {renderIcon('arrow-left')}
            </button>
            <input
              type="text"
              className="ew-vs-title-input"
              aria-label="视频名称"
              value={project.title}
              onChange={(e) => persistProject({ ...project, title: e.target.value })}
            />
            <span className="ew-vs-ws-pill" title={effectiveWorkspace ?? '默认工作区'}>
              工作区：{workspaceName(effectiveWorkspace)}
            </span>
            <span className="ew-vs-saved">
              {saveState === 'saving' ? '正在保存…' : '已自动保存'}
            </span>
          </header>

          <nav className="ew-vs-steps" aria-label="制作步骤">
            {(['脚本', '镜头', '成片'] as const).map((label, i) => {
              const target: StudioViewMode = i === 0 ? 'script' : i === 1 ? 'shots' : 'final';
              const enabled = i < 2 || canOpenFinal;
              const isCurrent = i === stepIndex;
              const isDone =
                !isCurrent &&
                (i < stepIndex ||
                  (i === 1 &&
                    doneAllShots.length === project.shots.length &&
                    staleShots.length === 0) ||
                  (i === 2 && composedOps.length > 0 && !composeDirty));
              return (
                <div key={label} className="ew-vs-step-item">
                  {i > 0 && <i className="ew-vs-step-line" />}
                  <button
                    type="button"
                    className={`ew-vs-step ${isDone ? 'ew-vs-step-done' : ''}`}
                    aria-current={isCurrent ? 'step' : undefined}
                    disabled={!enabled}
                    title={enabled ? undefined : '先生成至少 1 个镜头'}
                    onClick={() => {
                      setSelectedShotId(null);
                      setDrawerAutoPlay(false);
                      setTtsConfirmOpen(false);
                      setView(target);
                    }}
                  >
                    <b>{isDone ? renderIcon('check') : i + 1}</b>
                    <span>{label}</span>
                  </button>
                </div>
              );
            })}
          </nav>

          {view === 'script'
            ? renderScriptStep()
            : view === 'shots'
              ? renderShotsStep()
              : renderFinalStep()}

          {renderInlineConfirmBar()}
          {renderFooter()}
        </>
      ) : (
        renderHome()
      )}

      {toast && (
        <div className="ew-vs-toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                const fn = toast.undo;
                setToast(null);
                if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
                fn?.();
              }}
            >
              撤销
            </button>
          )}
        </div>
      )}

      {renderConfirmDialog()}
    </section>
  );
}
