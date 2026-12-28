import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { createModelRegistryFrom } from '../src/capabilities.js';
import { PROVIDERS } from '../src/providers/registry.js';
import { createGatewayServer } from '../src/server.js';

const servers: Server[] = [];

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (!s) continue;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

describe('本机网关托管生图与生视频转发', () => {
  it('无本地密钥时将托管生图与生视频请求透明转发到云端，并执行策略停用', async () => {
    const cloudCalls: Array<{ method: string; url: string; auth: string | undefined }> = [];
    const cloud = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        cloudCalls.push({
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          auth: req.headers.authorization,
        });
        if (req.method === 'GET' && req.url?.startsWith('/v1/evowork/image-models')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              models: [
                {
                  id: 'hosted-seedream',
                  available: true,
                  credentialSource: 'hosted',
                },
              ],
            }),
          );
          return;
        }
        if (req.method === 'POST' && req.url === '/v1/evowork/image-operations') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              b64: 'AAAA',
              model: 'hosted-seedream',
              generatedImages: 1,
            }),
          );
          return;
        }
        if (req.method === 'POST' && req.url === '/v1/evowork/video-operations') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              providerTaskId: 'task_hosted_1',
              status: 'queued',
              model: 'hosted-seedance',
            }),
          );
          return;
        }
        if (
          req.method === 'GET' &&
          req.url?.startsWith('/v1/evowork/video-operations/task_hosted_1/download')
        ) {
          res.writeHead(200, { 'content-type': 'video/mp4' });
          res.end(Buffer.from('HOSTED_MP4'));
          return;
        }
        res.writeHead(404).end();
      });
    });
    const cloudOrigin = await listen(cloud);

    const gwBase = await listen(
      createGatewayServer({
        models: createModelRegistryFrom([]),
        providers: PROVIDERS,
        configFor: () => ({ apiKey: '', baseUrl: '' }),
        authenticate: (auth) => auth === 'Bearer local-tok',
        hostedForward: {
          upstreamBaseUrl: cloudOrigin,
          accessJwt: 'jwt-cloud-123',
        },
        hostedImageModels: [
          {
            id: 'hosted-seedream',
            name: 'Seedream',
            provider: 'ark-seedream',
            upstreamModel: 'doubao-seedream-5-0-flash-260915',
          },
          {
            id: 'blocked-seedream',
            name: 'Blocked',
            provider: 'ark-seedream',
            upstreamModel: 'doubao-seedream-5-0-pro-260628',
          },
        ],
        imageDisabledModelIds: ['blocked-seedream'],
        hostedVideoModels: [
          {
            id: 'hosted-seedance',
            name: 'Seedance 2.5',
            provider: 'ark-seedance',
            upstreamModel: 'doubao-seedance-2-5-260628',
          },
        ],
      }),
    );

    const headers = {
      authorization: 'Bearer local-tok',
      'content-type': 'application/json',
    };

    const imgCheck = await fetch(`${gwBase}/v1/evowork/image-models?modelId=hosted-seedream`, {
      headers,
    });
    expect(imgCheck.status).toBe(200);
    expect(await imgCheck.json()).toEqual({
      models: [{ id: 'hosted-seedream', available: true, credentialSource: 'hosted' }],
    });

    const imgOp = await fetch(`${gwBase}/v1/evowork/image-operations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'hosted-seedream', prompt: 'sunset' }),
    });
    expect(imgOp.status).toBe(200);
    expect(await imgOp.json()).toEqual({
      b64: 'AAAA',
      model: 'hosted-seedream',
      generatedImages: 1,
    });

    // 被策略停用的托管模型必须在本机拦截，不打云端
    const blocked = await fetch(`${gwBase}/v1/evowork/image-operations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'blocked-seedream', prompt: 'blocked' }),
    });
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toEqual({
      error: { code: 'IMAGE_POLICY_DENIED', outcomeUnknown: false },
    });

    const vidOp = await fetch(`${gwBase}/v1/evowork/video-operations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'hosted-seedance', prompt: 'hero shot' }),
    });
    expect(vidOp.status).toBe(200);
    expect(await vidOp.json()).toEqual({
      providerTaskId: 'task_hosted_1',
      status: 'queued',
      model: 'hosted-seedance',
    });

    const vidDl = await fetch(
      `${gwBase}/v1/evowork/video-operations/task_hosted_1/download?modelId=hosted-seedance&baseUrl=hosted`,
      { headers },
    );
    expect(vidDl.status).toBe(200);
    expect(vidDl.headers.get('content-type')).toBe('video/mp4');
    expect(Buffer.from(await vidDl.arrayBuffer()).toString('utf8')).toBe('HOSTED_MP4');

    expect(cloudCalls.every((c) => c.auth === 'Bearer jwt-cloud-123')).toBe(true);
    expect(cloudCalls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /v1/evowork/image-models?modelId=hosted-seedream',
      'POST /v1/evowork/image-operations',
      'POST /v1/evowork/video-operations',
      'GET /v1/evowork/video-operations/task_hosted_1/download?modelId=hosted-seedance',
    ]);
  });
});

it('托管模型和本地模型并存时，本地融合可以接收超过单图请求上限的多图，托管请求保持原上限', async () => {
  const baseUrl = 'https://ark.cn-beijing.volces.com/api/v3/';
  const local = {
    id: 'local-flash',
    name: 'Local Flash',
    provider: 'ark-seedream' as const,
    upstreamModel: 'doubao-seedream-5-0-flash-260915',
  };
  const images = ['A', 'B'].map((c) => 'data:image/png;base64,' + c.repeat(8 * 1024 * 1024));
  let calls = 0;
  const base = await listen(
    createGatewayServer({
      models: createModelRegistryFrom([]),
      providers: PROVIDERS,
      configFor: () => ({ apiKey: '', baseUrl: '' }),
      authenticate: () => true,
      hostedImageModels: [
        { ...local, id: 'hosted-pro', upstreamModel: 'doubao-seedream-5-0-pro-260628' },
      ],
      imageProvider: {
        baseUrl,
        apiKey: '',
        profiles: [{ ...local, baseUrl, keyEnv: 'TEST_IMAGE_KEY', apiKey: 'test-only' }],
        fetchImpl: async (_url, init) => {
          calls++;
          const body = JSON.parse(String(init?.body));
          expect(body.image.map((s: string) => s.slice(-1))).toEqual(['A', 'B']);
          return Response.json({ data: [{ b64_json: 'aGVsbG8=' }] });
        },
      },
    }),
  );
  const send = (model: string) =>
    fetch(base + '/v1/evowork/image-operations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, prompt: 'merge', image: images }),
    });
  const result = await send(local.id);
  expect(result.status).toBe(200);
  await result.json();
  const hosted = await send('hosted-pro');
  expect(hosted.status).toBe(400);
  expect(await hosted.json()).toMatchObject({ error: { code: 'IMAGE_REQUEST_TOO_LARGE' } });
  expect(calls).toBe(1);
});
