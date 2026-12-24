#!/usr/bin/env node
/**
 * V0 火山方舟 Seedance 异步视频接口探针（设计 29 §11）。
 *
 * 这个脚本**不进 `pnpm run check`**：它需要真实网络与 API Key。
 *
 * 纪律（与 scripts/verify-provider.mjs 及设计 15/29 一致）：
 *   1. 默认只跑只读目录核对（GET /models），**绝不偷偷产生视频费用**。
 *   2. 只有显式传入 `--paid-smoke` 才会发起一次最小付费异步任务，并执行轮询（可选 `--cancel`）。
 *   3. 终端只打印响应字段形状、状态机迁移、耗时与错误码；绝不打印 API Key、完整提示词或远端签名 URL 全文。
 *
 * 用法（只读目录核对，零费用）：
 *   EVOWORK_VIDEO_KEY=... node scripts/verify-video-provider.mjs \
 *     --base https://ark.cn-beijing.volces.com/api/v3/
 *
 * 用法（最小付费异步探针，请先确认账号额度）：
 *   EVOWORK_VIDEO_KEY=... node scripts/verify-video-provider.mjs \
 *     --base https://ark.cn-beijing.volces.com/api/v3/ \
 *     --model doubao-seedance-2-5-260628 \
 *     --paid-smoke true \
 *     --duration 4 \
 *     --resolution 480p \
 *     --out /tmp/seedance-smoke.mp4
 */
import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { argv, env, exit } from 'node:process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const args = new Map();
for (let i = 2; i < argv.length; i += 2) {
  const key = argv[i]?.replace(/^--/, '');
  if (key) args.set(key, argv[i + 1] ?? 'true');
}

const BASE =
  (args.get('base') ?? 'https://ark.cn-beijing.volces.com/api/v3/').replace(/\/+$/, '') + '/';
const MODEL = args.get('model') ?? '';
const PAID_SMOKE = args.get('paid-smoke') === 'true';
const TEST_CANCEL = args.get('cancel') === 'true';
const DURATION = Number(args.get('duration') ?? 4);
const RESOLUTION = args.get('resolution') ?? '480p';
const RATIO = args.get('ratio') ?? '16:9';
const GENERATE_AUDIO = args.get('audio') === 'true';
const REF_IMAGE = args.get('ref-image') ?? '';
const OUT_FILE = args.get('out') ?? '';
const POLL_MS = Math.max(3000, Number(args.get('poll-ms') ?? 10_000));
const MAX_WAIT_MS = Math.max(30_000, Number(args.get('max-wait-ms') ?? 600_000));
const KEY = env.EVOWORK_VIDEO_KEY ?? '';

if (!KEY) {
  console.error('缺少环境变量 EVOWORK_VIDEO_KEY（密钥请通过环境传入，勿写入脚本或文档）');
  exit(2);
}

function shape(value, depth = 0) {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    return depth > 2 ? 'array' : `[${value.length ? shape(value[0], depth + 1) : ''}]`;
  }
  if (typeof value === 'object') {
    if (depth > 2) return 'object';
    return `{${Object.entries(value)
      .map(([k, v]) => `${k}:${shape(v, depth + 1)}`)
      .join(',')}}`;
  }
  return typeof value;
}

function record(id, ok, detail) {
  console.log(`${ok ? '✅' : '❌'} ${id}${detail ? ` —— ${detail}` : ''}`);
}

async function checkDirectory() {
  const url = new URL('models', BASE);
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${KEY}` },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    record('目录探测 GET /models', false, `HTTP ${res.status}`);
    exit(1);
  }
  const json = await res.json();
  const list = Array.isArray(json?.data) ? json.data : [];
  const seedanceIds = list
    .map((item) => item?.id)
    .filter((id) => typeof id === 'string' && /seedance|video/i.test(id));
  record(
    '目录探测 GET /models',
    true,
    `总模型 ${list.length} 个，视频/Seedance 相关 ${seedanceIds.length} 个：${seedanceIds.slice(0, 12).join(', ') || '（无匹配）'}`,
  );
  if (MODEL) {
    record(
      '指定型号在目录中',
      list.some((m) => m?.id === MODEL),
      MODEL,
    );
  }
}

async function runPaidSmoke() {
  if (!MODEL) {
    console.error('启用 --paid-smoke 时必须通过 --model 指定真实 Model ID');
    exit(2);
  }
  const content = [
    {
      type: 'text',
      text: 'Minimalist product showcase on matte light gray studio desk, gentle dolly-in',
    },
  ];
  if (REF_IMAGE) {
    const bytes = await readFile(REF_IMAGE);
    const mime = REF_IMAGE.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
    content.push({
      type: 'image_url',
      image_url: { url: `data:${mime};base64,${bytes.toString('base64')}` },
    });
    record('参考图编码', true, `${mime}, ${bytes.length} bytes (data URI)`);
  }

  const startedAt = Date.now();
  const submitRes = await fetch(new URL('contents/generations/tasks', BASE), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${KEY}`,
      'content-type': 'application/json',
    },
    redirect: 'error',
    body: JSON.stringify({
      model: MODEL,
      content,
      resolution: RESOLUTION,
      ...(REF_IMAGE ? {} : { ratio: RATIO }),
      duration: DURATION,
      generate_audio: GENERATE_AUDIO,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const submitBody = await submitRes.json().catch(() => null);
  if (!submitRes.ok) {
    const err = submitBody?.error;
    record(
      '提交异步任务 POST /contents/generations/tasks',
      false,
      `HTTP ${submitRes.status}, code=${err?.code ?? 'unknown'}, type=${err?.type ?? 'unknown'}, param=${err?.param ?? ''}, message=${String(err?.message ?? '').slice(0, 240)}`,
    );
    exit(1);
  }
  const taskId = submitBody?.id ?? submitBody?.data?.task_id ?? submitBody?.task_id;
  record(
    '提交异步任务 POST /contents/generations/tasks',
    typeof taskId === 'string' && taskId.length > 0,
    `taskId=${taskId ?? 'missing'}, shape=${shape(submitBody)}`,
  );
  if (typeof taskId !== 'string' || !taskId) exit(1);

  if (TEST_CANCEL) {
    const cancelRes = await fetch(
      new URL(`contents/generations/tasks/${encodeURIComponent(taskId)}`, BASE),
      {
        method: 'DELETE',
        headers: { authorization: `Bearer ${KEY}` },
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      },
    );
    record(
      '取消任务 DELETE /contents/generations/tasks/{id}',
      cancelRes.ok,
      `HTTP ${cancelRes.status}`,
    );
    return;
  }

  let videoUrl = '';
  let lastStatus = '';
  while (Date.now() - startedAt < MAX_WAIT_MS) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const pollRes = await fetch(
      new URL(`contents/generations/tasks/${encodeURIComponent(taskId)}`, BASE),
      {
        headers: { authorization: `Bearer ${KEY}` },
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      },
    );
    const pollBody = await pollRes.json().catch(() => null);
    if (!pollRes.ok) {
      record('轮询任务', false, `HTTP ${pollRes.status}`);
      exit(1);
    }
    const status = String(pollBody?.status ?? pollBody?.data?.status ?? '').toLowerCase();
    if (status !== lastStatus) {
      lastStatus = status;
      console.log(
        `   [${Math.round((Date.now() - startedAt) / 1000)}s] status=${status}, shape=${shape(pollBody)}`,
      );
    }
    if (status === 'succeeded' || status === 'success' || status === 'completed') {
      videoUrl =
        pollBody?.content?.video_url ??
        pollBody?.data?.content?.video_url ??
        pollBody?.data?.video_url ??
        pollBody?.video_url ??
        '';
      record(
        '异步任务完成',
        typeof videoUrl === 'string' && videoUrl.startsWith('https://'),
        `耗时 ${Math.round((Date.now() - startedAt) / 1000)}s, video_url=${videoUrl ? 'https://[redacted]' : 'missing'}`,
      );
      break;
    }
    if (
      status === 'failed' ||
      status === 'cancelled' ||
      status === 'canceled' ||
      status === 'expired'
    ) {
      record('异步任务终态', false, `status=${status}, code=${pollBody?.error?.code ?? 'unknown'}`);
      exit(1);
    }
  }

  if (!videoUrl) {
    record('等待完成', false, `超过最大等待时间 ${MAX_WAIT_MS}ms（请手动查单，勿重复提交）`);
    exit(1);
  }

  if (OUT_FILE) {
    const dlRes = await fetch(videoUrl, { signal: AbortSignal.timeout(120_000) });
    if (!dlRes.ok || !dlRes.body) {
      record('流式下载 MP4', false, `HTTP ${dlRes.status}`);
      exit(1);
    }
    await pipeline(Readable.fromWeb(dlRes.body), createWriteStream(OUT_FILE));
    const head = (await readFile(OUT_FILE)).subarray(0, 16);
    const hasFtyp = head.length >= 8 && head.subarray(4, 8).toString('ascii') === 'ftyp';
    record('流式落盘并校验 MP4 ftyp', hasFtyp, OUT_FILE);
  }
}

await checkDirectory();
if (PAID_SMOKE) {
  await runPaidSmoke();
} else {
  console.log(
    'ℹ️ 当前为只读目录模式（零费用）。如需实测异步生成，请显式传入 --paid-smoke true --model <id>。',
  );
}
