import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoApiError } from '@evowork/gateway';
import { createArtifactRepo, openStore } from '@evowork/store';
import { createVideoService, inspectMp4, type VideoContext } from '../src/index.js';

const tempDirs: string[] = [];
function makeCwd(): string {
  const dir = mkdtempSync(join(tmpdir(), 'evowork-vid-test-'));
  tempDirs.push(dir);
  return dir;
}

const VALID_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);

const VALID_PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function ctx(cwd: string, callId = 'c1', threadId = 't1'): VideoContext {
  return {
    threadId,
    turnId: 'turn1',
    callId,
    cwd,
    model: 'doubao-seedance-2-5-260628',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
  };
}

describe('本机 AI 视频交付服务（设计 29）', () => {
  it('校验真实 MP4 ftyp 容器头并拒绝 HTML/伪造字节', () => {
    expect(inspectMp4(VALID_MP4).majorBrand).toBe('isom');
    expect(() => inspectMp4(Buffer.from('<html>502 Bad Gateway</html>'))).toThrow(VideoApiError);
    expect(() => inspectMp4(Buffer.alloc(0))).toThrow(VideoApiError);
  });

  it('审批拒绝后零提交、零落盘、不占付费额度', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    let submitted = 0;
    const service = createVideoService({
      db: store.db,
      ask: async () => false,
      submit: async () => {
        submitted += 1;
        return { providerTaskId: 'task_1', status: 'queued', model: 'doubao-seedance-2-5-260628' };
      },
      poll: async () => ({ providerTaskId: 'task_1', status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
      valid: () => true,
      pollIntervalMs: 0,
    });

    const op = await service.generate(ctx(cwd), { prompt: '广告开场镜头' });
    expect(op.status).toBe('cancelled');
    expect(op.error_code).toBe('VIDEO_APPROVAL_DENIED');
    expect(submitted).toBe(0);
    expect(createArtifactRepo(store.db).listForThread('t1')).toHaveLength(0);
  });

  it('完成异步提交、轮询、落盘校验与 video 产物入索引，且支持受控参考图', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const productImg = join(cwd, 'product.png');
    writeFileSync(productImg, VALID_PNG_HEAD);

    let polls = 0;
    let receivedRefs = 0;
    const service = createVideoService({
      db: store.db,
      ask: async () => true,
      submit: async (req) => {
        receivedRefs = req.referenceImages?.length ?? 0;
        return { providerTaskId: 'task_seedance_ok', status: 'queued', model: req.model };
      },
      poll: async () => {
        polls += 1;
        return polls === 1
          ? { providerTaskId: 'task_seedance_ok', status: 'running', hasDownload: false }
          : { providerTaskId: 'task_seedance_ok', status: 'succeeded', hasDownload: true };
      },
      download: async () => VALID_MP4,
      valid: () => true,
      pollIntervalMs: 0,
    });

    const ref = service.registerReference(cwd, productImg, 't1');
    const op = await service.generate(ctx(cwd), {
      prompt: '基于产品图做缓慢环绕光影镜头',
      resolution: '1080p',
      aspectRatio: '16:9',
      durationSec: 5,
      shotId: 'S3',
      referenceImageRefs: [ref],
    });

    expect(op.status).toBe('completed');
    expect(op.operation_kind).toBe('i2v');
    expect(receivedRefs).toBe(1);
    expect(polls).toBe(2);
    expect(op.output_path && existsSync(op.output_path)).toBe(true);

    const artifacts = createArtifactRepo(store.db).listForThread('t1');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]?.artifactType).toBe('video');
    expect(artifacts[0]?.outputFormat).toBe('mp4');

    // 同 call 重复调用直接返回已有记录，不再次付费
    const again = await service.generate(ctx(cwd), {
      prompt: '基于产品图做缓慢环绕光影镜头',
      resolution: '1080p',
      aspectRatio: '16:9',
      durationSec: 5,
      shotId: 'S3',
      referenceImageRefs: [ref],
    });
    expect(again.id).toBe(op.id);
  });

  it('禁止子代理与自动化任务发起付费视频生成（VID-Q7）', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const service = createVideoService({
      db: store.db,
      ask: async () => true,
      submit: async () => ({ providerTaskId: 't', status: 'queued', model: 'm' }),
      poll: async () => ({ providerTaskId: 't', status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
      valid: () => true,
    });

    await expect(
      service.generate({ ...ctx(cwd, 'c-sub'), isSubagent: true }, { prompt: '子代理偷跑' }),
    ).rejects.toThrow('VIDEO_INTERACTIVE_ROOT_ONLY');

    await expect(
      service.generate({ ...ctx(cwd, 'c-auto'), isAutomation: true }, { prompt: '定时偷跑' }),
    ).rejects.toThrow('VIDEO_INTERACTIVE_ROOT_ONLY');
  });

  it('同任务并行请求仅确认一次，第 11 次才需续期，拒绝不扣费，撤销后重新确认', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const ask = vi.fn(async (): Promise<boolean | 'batch'> => 'batch');
    let calls = 0;
    const service = createVideoService({
      db: store.db,
      ask,
      valid: () => true,
      submit: async (r) => ({ providerTaskId: 't' + ++calls, model: r.model, status: 'queued' }),
      poll: async (providerTaskId) => ({ providerTaskId, status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
    });
    const run = (id: number) =>
      service.generate({ ...ctx(cwd, String(id)), turnId: 'turn' + id }, { prompt: 'shot ' + id });
    await Promise.all([run(1), run(2), run(1)]);
    expect(calls).toBe(2);
    expect(ask).toHaveBeenCalledTimes(1);
    for (let n = 3; n <= 9; n++) await run(n);
    expect(service.remaining('t1')).toBe(1);
    ask.mockResolvedValueOnce(false);
    const last = await Promise.all([run(10), run(11)]);
    expect(last.map((o) => o.status)).toEqual(['completed', 'cancelled']);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.stringContaining('已用完'),
      expect.anything(),
      10,
    );
    expect(service.remaining('t1')).toBe(0);
    expect(calls).toBe(10);
    await run(12);
    expect(service.remaining('t1')).toBe(9);
    service.revoke('t1');
    await run(13);
    expect(ask).toHaveBeenCalledTimes(4);
    expect(calls).toBe(12);
    service.deleteThread('t1');
    expect(service.remaining('t1')).toBeUndefined();
  });

  it('授权隔离任务、项目、型号、地址、参考图与计费规格，降低规格可复用', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const ask = vi.fn(async (): Promise<boolean | 'batch'> => false).mockResolvedValueOnce('batch');
    let calls = 0;
    const service = createVideoService({
      db: store.db,
      ask,
      valid: () => true,
      submit: async (r) => ({ providerTaskId: 't' + ++calls, model: r.model, status: 'queued' }),
      poll: async (providerTaskId) => ({ providerTaskId, status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
    });
    const file = join(cwd, 'photo.png');
    writeFileSync(file, VALID_PNG_HEAD);
    const ref = service.registerReference(cwd, file, 't1');
    const input = { prompt: 'sky', generateAudio: false };
    await service.generate(ctx(cwd), input);
    for (const [id, change] of Object.entries({
      music: { generateAudio: true },
      duration: { durationSec: 8 },
      resolution: { resolution: '1080p' as const },
      upload: { referenceImageRefs: [ref] },
    })) {
      expect((await service.generate(ctx(cwd, id), { ...input, ...change })).status).toBe(
        'cancelled',
      );
    }
    for (const change of [
      { threadId: 't2' },
      { model: 'other' },
      { baseUrl: 'https://other.example/' },
    ]) {
      expect(
        (await service.generate({ ...ctx(cwd, JSON.stringify(change)), ...change }, input)).status,
      ).toBe('cancelled');
    }
    await expect(service.generate(ctx(cwd, 'studio'), input, 'reuse')).rejects.toThrow(
      'VIDEO_CONFIRMATION_REQUIRED',
    );
    await service.generate(ctx(cwd, 'smaller'), { ...input, resolution: '480p', durationSec: 4 });
    expect(calls).toBe(2);
    expect(service.remaining('t1')).toBe(8);
    service.revokeAll();
    expect((await service.generate(ctx(cwd, 'reset'), input)).status).toBe('cancelled');
    expect(calls).toBe(2);
  });

  it('提交失联留 outcomeUnknown 并阻断后续付费，确认风险后才允许新操作', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    let calls = 0;
    const service = createVideoService({
      db: store.db,
      ask: async () => 'batch',
      submit: async () => {
        calls += 1;
        if (calls === 1) throw new VideoApiError('VIDEO_OUTCOME_UNKNOWN', true);
        return { providerTaskId: 'task_2', status: 'queued', model: 'doubao-seedance-2-5-260628' };
      },
      poll: async () => ({ providerTaskId: 'task_2', status: 'succeeded', hasDownload: true }),
      download: async () => VALID_MP4,
      valid: () => true,
      pollIntervalMs: 0,
    });

    const first = await service.generate(ctx(cwd, 'c1'), { prompt: '镜头 1' });
    expect(first.status).toBe('outcomeUnknown');
    expect(service.remaining('t1')).toBe(9);

    // 未经用户明确确认重复费用风险前，后续生成被阻断
    await expect(service.generate(ctx(cwd, 'c2'), { prompt: '镜头 2' })).rejects.toThrow(
      'VIDEO_UNKNOWN_PENDING',
    );
    expect(calls).toBe(1);

    // 用户确认风险后才放行新操作
    service.acknowledgeUnknown(first.id);
    const second = await service.generate(ctx(cwd, 'c2'), { prompt: '镜头 2' });
    expect(second.status).toBe('completed');
    expect(calls).toBe(2);
  });

  it('启动恢复：已有 provider_task_id 仅恢复只读轮询与落盘，无 task_id 的 submitting 标未知不重放', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const now = Date.now();
    // 模拟崩溃前一条已拿到 taskId 正在 running，另一条在 submitting 失联
    store.db
      .prepare(
        `INSERT INTO video_operation (
          id, cwd, thread_id, turn_id, call_id, model, provider_endpoint, operation_kind,
          request_hash, status, provider_task_id, resolution, aspect_ratio, duration_sec, generate_audio, created_at, cancelled
        ) VALUES
          ('vid_running', ?, 't1', 'u1', 'c1', 'doubao-seedance-2-5-260628', 'https://ark.cn-beijing.volces.com/api/v3/', 't2v', 'h1', 'running', 'task_resume_1', '720p', '16:9', 5, 1, ?, 0),
          ('vid_lost', ?, 't1', 'u1', 'c2', 'doubao-seedance-2-5-260628', 'https://ark.cn-beijing.volces.com/api/v3/', 't2v', 'h2', 'submitting', NULL, '720p', '16:9', 5, 1, ?, 0)`,
      )
      .run(cwd, now, cwd, now);

    let submitCalls = 0;
    let pollCalls = 0;
    const service = createVideoService({
      db: store.db,
      ask: async () => true,
      submit: async () => {
        submitCalls += 1;
        return { providerTaskId: 'never', status: 'queued', model: 'm' };
      },
      poll: async (taskId) => {
        pollCalls += 1;
        expect(taskId).toBe('task_resume_1');
        return { providerTaskId: taskId, status: 'succeeded', hasDownload: true };
      },
      download: async () => VALID_MP4,
      valid: () => true,
      pollIntervalMs: 0,
    });

    const recovered = await service.recover();
    expect(submitCalls).toBe(0);
    expect(pollCalls).toBe(1);
    expect(recovered.resumed).toEqual(['vid_running']);
    expect(recovered.markedUnknown).toEqual(['vid_lost']);
    expect(service.get('vid_running')?.status).toBe('completed');
    expect(service.get('vid_lost')?.status).toBe('outcomeUnknown');
  });

  it('在途任务透传原模型与端点路由，且 busy(modelId) 精准保护在途模型', async () => {
    const store = openStore({ path: ':memory:' });
    const cwd = makeCwd();
    const routes: Array<{ stage: string; model?: string; baseUrl?: string }> = [];
    let releasePoll!: () => void;
    const pollGate = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });

    const service = createVideoService({
      db: store.db,
      ask: async () => true,
      submit: async (req) => ({
        providerTaskId: 'task_route_1',
        status: 'queued',
        model: req.model,
      }),
      poll: async (taskId, _sig, route) => {
        routes.push({ stage: 'poll', ...(route ?? {}) });
        await pollGate;
        return { providerTaskId: taskId, status: 'succeeded', hasDownload: true };
      },
      download: async (_taskId, _sig, route) => {
        routes.push({ stage: 'download', ...(route ?? {}) });
        return VALID_MP4;
      },
      valid: () => true,
      pollIntervalMs: 0,
    });

    const pending = service.generate(
      {
        ...ctx(cwd, 'c_route'),
        model: 'vid-profile-a',
        baseUrl: 'https://endpoint-a.example/api/v3/',
      },
      { prompt: '路由测试镜头' },
    );

    // 等待进入轮询态
    await new Promise((r) => setTimeout(r, 20));
    expect(service.busy()).toBe(true);
    expect(service.busy('vid-profile-a')).toBe(true);
    expect(service.busy('vid-profile-b')).toBe(false);

    releasePoll();
    const done = await pending;
    expect(done.status).toBe('completed');
    expect(service.busy()).toBe(false);
    expect(routes).toEqual([
      { stage: 'poll', model: 'vid-profile-a', baseUrl: 'https://endpoint-a.example/api/v3/' },
      { stage: 'download', model: 'vid-profile-a', baseUrl: 'https://endpoint-a.example/api/v3/' },
    ]);
  });
});
