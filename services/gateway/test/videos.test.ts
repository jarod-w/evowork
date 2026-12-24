import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createGatewayServer } from '../src/server.js';
import {
  createEphemeralVideoAssetStore,
  validateVideoDownloadUrl,
  VIDEO_ASSET_MAX_TTL_MS,
  VIDEO_MODELS,
  VideoApiError,
} from '../src/videos.js';

const servers: Array<ReturnType<typeof createServer>> = [];

async function listen(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<string> {
  const srv = createServer(handler);
  servers.push(srv);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('unexpected address');
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))),
  );
});

describe('网关异步视频与受控临时素材图床（设计 29）', () => {
  it('阻止私网与云元数据地址作为结果下载目标（SSRF 守卫）', () => {
    expect(() => validateVideoDownloadUrl('http://169.254.169.254/latest/meta-data')).toThrow(
      VideoApiError,
    );
    expect(() => validateVideoDownloadUrl('https://127.0.0.1/video.mp4')).toThrow(VideoApiError);
    expect(() => validateVideoDownloadUrl('https://10.0.0.5/video.mp4')).toThrow(VideoApiError);
    expect(() => validateVideoDownloadUrl('http://cdn.example.com/video.mp4')).toThrow(
      VideoApiError,
    );
    expect(validateVideoDownloadUrl('https://cdn.example.com/clip.mp4').href).toBe(
      'https://cdn.example.com/clip.mp4',
    );
  });

  it('受控临时素材图床遵守硬 TTL 上限、过期自动失效与主动删除（VID-Q9）', () => {
    let clock = 1_000_000;
    const store = createEphemeralVideoAssetStore(() => clock);
    const saved = store.put(Buffer.from('fake-png-bytes'), 'image/png', VIDEO_ASSET_MAX_TTL_MS * 3);
    expect(saved.expiresAt - clock).toBe(VIDEO_ASSET_MAX_TTL_MS);
    expect(store.get(saved.id)?.bytes.toString()).toBe('fake-png-bytes');

    // 主动删除后立即可见失效
    expect(store.delete(saved.id)).toBe(true);
    expect(store.get(saved.id)).toBeUndefined();

    // TTL 过期后失效
    const saved2 = store.put(Buffer.from('second'), 'image/png', 120_000);
    clock += 120_001;
    expect(store.get(saved2.id)).toBeUndefined();
  });

  it('完成目录查询、异步创建、轮询、流式下载、取消与受控临时图床完整闭环', async () => {
    let fakeMp4Url = '';
    let submitCount = 0;
    let pollCount = 0;
    let cancelledTask = '';
    const mp4Bytes = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
    ]);

    const upstreamBase = await listen((req, res) => {
      if (req.method === 'GET' && req.url === '/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: VIDEO_MODELS[0]!.id }] }));
        return;
      }
      if (req.method === 'POST' && req.url === '/contents/generations/tasks') {
        submitCount += 1;
        res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req_vid_1' });
        res.end(JSON.stringify({ id: 'task_seedance_01', status: 'queued' }));
        return;
      }
      if (req.method === 'GET' && req.url === '/contents/generations/tasks/task_seedance_01') {
        pollCount += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        if (pollCount === 1) {
          res.end(JSON.stringify({ id: 'task_seedance_01', status: 'running' }));
        } else {
          res.end(
            JSON.stringify({
              id: 'task_seedance_01',
              status: 'succeeded',
              content: { video_url: fakeMp4Url },
            }),
          );
        }
        return;
      }
      if (req.method === 'DELETE' && req.url === '/contents/generations/tasks/task_seedance_01') {
        cancelledTask = 'task_seedance_01';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === 'GET' && req.url === '/download/final.mp4') {
        // 下载域不得收到厂商密钥
        expect(req.headers.authorization).toBeUndefined();
        res.writeHead(200, { 'content-type': 'video/mp4' });
        res.end(mp4Bytes);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    fakeMp4Url = `${upstreamBase}/download/final.mp4`;

    const assetStore = createEphemeralVideoAssetStore();
    const gw = createGatewayServer({
      models: { find: () => undefined, list: () => [] },
      providers: {},
      configFor: () => ({ baseUrl: upstreamBase, apiKey: 'ark-secret-key' }),
      authenticate: (a) => a === 'Bearer gw-secret',
      videoProvider: {
        baseUrl: upstreamBase,
        apiKey: 'ark-secret-key',
        allowLoopbackDownload: true,
        assetStore,
      },
    });
    servers.push(gw);
    await new Promise<void>((resolve) => gw.listen(0, '127.0.0.1', () => resolve()));
    const addr = gw.address();
    if (!addr || typeof addr === 'string') throw new Error('unexpected gateway address');
    const gwBase = `http://127.0.0.1:${addr.port}`;
    const auth = { authorization: 'Bearer gw-secret', 'content-type': 'application/json' };

    // 未鉴权拒绝
    const unauth = await fetch(`${gwBase}/v1/evowork/video-models`);
    expect(unauth.status).toBe(401);

    // 1. 只读目录查询
    const dirRes = await fetch(`${gwBase}/v1/evowork/video-models`, { headers: auth });
    expect(dirRes.status).toBe(200);
    const dir = (await dirRes.json()) as { models: Array<{ id: string; available: boolean }> };
    expect(dir.models.find((m) => m.id === VIDEO_MODELS[0]!.id)?.available).toBe(true);

    // 2. 临时图床上传、免 Bearer 高熵拉取与主动删除
    const upRes = await fetch(`${gwBase}/v1/evowork/video-assets`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        dataUri: `data:image/png;base64,${Buffer.from('png-data').toString('base64')}`,
      }),
    });
    expect(upRes.status).toBe(201);
    const up = (await upRes.json()) as { assetId: string; expiresAt: number };
    const fetchAsset = await fetch(`${gwBase}/v1/evowork/video-assets/${up.assetId}`);
    expect(fetchAsset.status).toBe(200);
    expect(await fetchAsset.text()).toBe('png-data');
    const delAsset = await fetch(`${gwBase}/v1/evowork/video-assets/${up.assetId}`, {
      method: 'DELETE',
      headers: auth,
    });
    expect(delAsset.status).toBe(200);
    expect((await fetch(`${gwBase}/v1/evowork/video-assets/${up.assetId}`)).status).toBe(404);

    // 3. 异步提交
    const subRes = await fetch(`${gwBase}/v1/evowork/video-operations`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        model: 'Doubao-Seedance-2.5',
        prompt: '产品微距环绕光影',
        resolution: '1080p',
        aspectRatio: '16:9',
        durationSec: 5,
        generateAudio: true,
      }),
    });
    expect(subRes.status).toBe(200);
    const sub = (await subRes.json()) as { providerTaskId: string; status: string };
    expect(sub.providerTaskId).toBe('task_seedance_01');
    expect(submitCount).toBe(1);

    // 4. 轮询（不暴露远端签名 URL 给客户端）
    const p1 = (await (
      await fetch(`${gwBase}/v1/evowork/video-operations/task_seedance_01`, { headers: auth })
    ).json()) as { status: string; hasDownload: boolean; downloadUrl?: string };
    expect(p1.status).toBe('running');
    expect(p1.hasDownload).toBe(false);

    const p2 = (await (
      await fetch(`${gwBase}/v1/evowork/video-operations/task_seedance_01`, { headers: auth })
    ).json()) as { status: string; hasDownload: boolean; downloadUrl?: string };
    expect(p2.status).toBe('succeeded');
    expect(p2.hasDownload).toBe(true);
    expect(p2.downloadUrl).toBeUndefined();

    // 5. 流式下载 MP4
    const dlRes = await fetch(`${gwBase}/v1/evowork/video-operations/task_seedance_01/download`, {
      headers: auth,
    });
    expect(dlRes.status).toBe(200);
    expect(Buffer.from(await dlRes.arrayBuffer())).toEqual(mp4Bytes);

    // 6. 取消端点
    const cancelRes = await fetch(`${gwBase}/v1/evowork/video-operations/task_seedance_01`, {
      method: 'DELETE',
      headers: auth,
    });
    expect(cancelRes.status).toBe(200);
    expect(cancelledTask).toBe('task_seedance_01');
  });

  it('上游 5xx 时标记 outcomeUnknown=true 且不自动重试付费 POST', async () => {
    let calls = 0;
    const upstreamBase = await listen((req, res) => {
      if (req.method === 'POST' && req.url === '/contents/generations/tasks') {
        calls += 1;
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'bad gateway' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const gw = createGatewayServer({
      models: { find: () => undefined, list: () => [] },
      providers: {},
      configFor: () => ({ baseUrl: upstreamBase, apiKey: 'ark-secret-key' }),
      authenticate: (a) => a === 'Bearer gw-secret',
      videoProvider: { baseUrl: upstreamBase, apiKey: 'ark-secret-key' },
    });
    servers.push(gw);
    await new Promise<void>((resolve) => gw.listen(0, '127.0.0.1', () => resolve()));
    const addr = gw.address();
    if (!addr || typeof addr === 'string') throw new Error('unexpected address');
    const res = await fetch(`http://127.0.0.1:${addr.port}/v1/evowork/video-operations`, {
      method: 'POST',
      headers: { authorization: 'Bearer gw-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'Doubao-Seedance-2.5', prompt: '测试' }),
    });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: { code: string; outcomeUnknown: boolean } };
    expect(body.error.outcomeUnknown).toBe(true);
    expect(calls).toBe(1);
  });
});
