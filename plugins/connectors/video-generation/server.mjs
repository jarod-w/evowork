/** Stdio MCP transport for AI video generation. Credentials and media bytes never enter this process. */
import { createInterface } from 'node:readline';

const tools = [
  {
    name: 'video_clip_submit',
    description:
      '提交一次云端 AI 视频镜头生成（文生或基于本任务参考图/Seedream 首帧的图生视频）。本机检查任务授权，未授权、超范围或次数用完时确认上传与费用，返回真实 MP4 产物与 operationId。禁止自动重试付费请求。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', minLength: 1, maxLength: 8000 },
        resolution: { type: 'string', enum: ['480p', '720p', '1080p'] },
        aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:3', '3:4'] },
        durationSec: { type: 'integer', minimum: 4, maximum: 15 },
        generateAudio: { type: 'boolean' },
        shotId: { type: 'string', minLength: 1, maxLength: 64 },
        referenceImageRefs: {
          type: 'array',
          maxItems: 4,
          items: { type: 'string', minLength: 1, maxLength: 128 },
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'video_clip_status',
    description: '只读查询当前任务既有视频操作（operationId）的状态与落盘产物，不产生新费用。',
    inputSchema: {
      type: 'object',
      properties: {
        operationId: { type: 'string', minLength: 1, maxLength: 128 },
      },
      required: ['operationId'],
      additionalProperties: false,
    },
  },
  {
    name: 'video_clip_cancel',
    description: '取消当前任务在途的视频生成操作（尽力通知远端取消，不承诺退款）。',
    inputSchema: {
      type: 'object',
      properties: {
        operationId: { type: 'string', minLength: 1, maxLength: 128 },
      },
      required: ['operationId'],
      additionalProperties: false,
    },
  },
  {
    name: 'video_compose_local',
    description:
      '本机轻量 FFmpeg 合成（零云端费用、零出网）：把当前任务已生成的多个视频镜头（clipRefs）按顺序拼接，并叠加精准中文字幕、企业品牌尾板（Logo/品牌名/Slogan/CTA/二维码）与可选 BGM，输出不覆写旧版的递增版本 MP4。改文案、改价格、切 16:9/9:16 横竖屏时必须优先调用此工具重渲，不得重复调用云端视频模型。',
    inputSchema: {
      type: 'object',
      properties: {
        clipRefs: {
          type: 'array',
          minItems: 1,
          maxItems: 16,
          items: { type: 'string', minLength: 1, maxLength: 128 },
        },
        aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
        resolution: { type: 'string', enum: ['720p', '1080p'] },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        subtitles: {
          type: 'array',
          maxItems: 200,
          items: {
            type: 'object',
            properties: {
              startSec: { type: 'number', minimum: 0 },
              endSec: { type: 'number', exclusiveMinimum: 0 },
              text: { type: 'string', minLength: 1, maxLength: 200 },
            },
            required: ['startSec', 'endSec', 'text'],
            additionalProperties: false,
          },
        },
        outro: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            brandName: { type: 'string', maxLength: 80 },
            slogan: { type: 'string', maxLength: 160 },
            ctaText: { type: 'string', maxLength: 100 },
            durationSec: { type: 'integer', minimum: 2, maximum: 8 },
            logoPath: { type: 'string', maxLength: 512 },
            qrImagePath: { type: 'string', maxLength: 512 },
            bgColor: { type: 'string', maxLength: 16 },
            accentColor: { type: 'string', maxLength: 16 },
            textColor: { type: 'string', maxLength: 16 },
          },
          additionalProperties: false,
        },
        watermarkLogoPath: { type: 'string', maxLength: 512 },
        bgmPath: { type: 'string', maxLength: 512 },
        bgmVolume: { type: 'number', minimum: 0.05, maximum: 0.6 },
        voiceoverRef: { type: 'string', maxLength: 128 },
        voiceoverPath: { type: 'string', maxLength: 512 },
        voiceoverOffsetSec: { type: 'number', minimum: 0, maximum: 30 },
        clipAudioVolume: { type: 'number', minimum: 0, maximum: 1 },
        bgmDucking: { type: 'boolean' },
      },
      required: ['clipRefs'],
      additionalProperties: false,
    },
  },
  {
    name: 'video_voiceover_synthesize',
    description:
      '受控商业中文旁白配音（TTS）与句级精准字幕时间轴生成。调用前由本机弹窗确认字数与音色；返回 voiceoverRef 与毫秒对齐 subtitles，可直接传入 video_compose_local 实现自动 BGM 闪避混音。',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', minLength: 1, maxLength: 3000 },
        segments: {
          type: 'array',
          minItems: 1,
          maxItems: 40,
          items: { type: 'string', minLength: 1, maxLength: 500 },
        },
        voice: { type: 'string', maxLength: 80 },
        speed: { type: 'number', minimum: 0.5, maximum: 2.0 },
        pauseMs: { type: 'integer', minimum: 0, maximum: 2000 },
        offsetSec: { type: 'number', minimum: 0, maximum: 30 },
      },
      additionalProperties: false,
    },
  },
];

function send(id, result, error) {
  process.stdout.write(
    JSON.stringify({ jsonrpc: '2.0', id, ...(error ? { error } : { result }) }) + '\n',
  );
}

async function dispatch(message) {
  if (message.id === undefined) return;
  if (message.method === 'initialize')
    return send(message.id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'evowork-video-generation', version: '1.0.0' },
    });
  if (message.method === 'ping') return send(message.id, {});
  if (message.method === 'tools/list') return send(message.id, { tools });
  if (message.method !== 'tools/call')
    return send(message.id, null, { code: -32601, message: 'Unknown method' });

  try {
    const params = message.params ?? {};
    const meta = params._meta ?? {};
    if (
      !tools.some((t) => t.name === params.name) ||
      typeof meta.threadId !== 'string' ||
      typeof meta.sessionId !== 'string'
    )
      throw new Error('VIDEO_CONTEXT_DENIED');

    const endpoint = process.env.EVOWORK_VIDEO_ENDPOINT;
    const token = process.env.EVOWORK_VIDEO_TOKEN;
    if (!endpoint || !token) throw new Error('VIDEO_HOST_UNAVAILABLE');

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        threadId: meta.threadId,
        sessionId: meta.sessionId,
        name: params.name,
        arguments: params.arguments,
      }),
      signal: AbortSignal.timeout(900_000),
      redirect: 'error',
    });
    const result = await response.json();
    const okStatus =
      params.name === 'video_clip_submit' || params.name === 'video_compose_local'
        ? result.status === 'completed'
        : response.ok && !result.error && !result.errorCode;
    send(message.id, {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
      ...(response.ok && okStatus ? {} : { isError: true }),
    });
  } catch {
    send(message.id, {
      content: [
        {
          type: 'text',
          text: 'VIDEO_CALL_INTERRUPTED：结果可能未知，请调用 video_clip_status 或查看视频操作记录。禁止自动重试付费请求。',
        },
      ],
      isError: true,
    });
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', (line) => {
  if (line.length > 65536) return;
  try {
    void dispatch(JSON.parse(line));
  } catch {
    send(null, null, { code: -32700, message: 'Invalid JSON' });
  }
});
