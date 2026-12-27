import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';

import { generateEs256KeyPair } from '@evowork/account';
import { afterEach, describe, expect, it } from 'vitest';

import { migrateIdentityDb, openIdentityDb, type SqliteLike } from '../src/db.js';
import { createIdentityServer } from '../src/http.js';
import { memoryMailer } from '../src/mailer.js';
import { TEST_ARGON } from '../src/password.js';
import { parseMasterKey } from '../src/secret-box.js';
import { createIdentity } from '../src/service.js';

const MASTER = parseMasterKey('ef'.repeat(32));
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

describe('托管生图与生视频模型（identity）', () => {
  it('老库 hosted_models 无 kind 列时迁移成功且默认归类为 text', () => {
    const raw = new DatabaseSync(':memory:');
    const db = raw as unknown as SqliteLike;
    db.exec(`
      CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE memberships (user_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE quota_accounts (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, tokens_limit INTEGER NOT NULL, tokens_used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, user_id));
      CREATE TABLE quota_classes (tenant_id TEXT NOT NULL, name TEXT NOT NULL, tokens_limit INTEGER NOT NULL, PRIMARY KEY (tenant_id, name));
      CREATE TABLE tenant_settings (tenant_id TEXT PRIMARY KEY, warn_member INTEGER NOT NULL DEFAULT 1, warn_percent INTEGER NOT NULL DEFAULT 80, warn_admin INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE identity_audit (id TEXT PRIMARY KEY, at INTEGER NOT NULL, actor_user_id TEXT NOT NULL, action TEXT NOT NULL, target_user_id TEXT);
      CREATE TABLE devices (id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, last_seen_at INTEGER NOT NULL, revoked_at INTEGER, PRIMARY KEY (user_id, id));
      CREATE TABLE policy_packs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, payload_json TEXT NOT NULL, signature TEXT NOT NULL, kid TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, actor_user_id TEXT NOT NULL, revoked_at INTEGER);
      CREATE TABLE hosted_models (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        provider TEXT NOT NULL,
        upstream_model TEXT NOT NULL,
        adapter TEXT NOT NULL,
        base_url TEXT NOT NULL,
        api_key_enc TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      INSERT INTO hosted_models VALUES ('m1', 't1', 'deepseek-chat', 'DeepSeek', 'deepseek', 'deepseek-chat', 'deepseek', 'https://api.deepseek.com', 'enc', 1);
    `);

    migrateIdentityDb(db);

    const row = db.prepare(`SELECT model_id, kind FROM hosted_models WHERE id = 'm1'`).get() as {
      model_id: string;
      kind: string;
    };
    expect(row).toEqual({ model_id: 'deepseek-chat', kind: 'text' });
  });

  it('支持添加、校验、查询生图与生视频模型，拒绝类型与协议混配，并拦截 /v1/responses 误调用', async () => {
    const db = openIdentityDb(':memory:');
    const keys = generateEs256KeyPair();
    const identity = createIdentity({
      db,
      keys,
      masterKey: MASTER,
      mailer: memoryMailer(),
      argon: TEST_ARGON,
      publicOrigin: 'http://127.0.0.1',
    });
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const boot = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'adm-1',
    });
    identity.changePassword(boot.userId, 'change-me', 'AdminPass1234!');
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'AdminPass1234!',
      deviceId: 'adm-1',
    });

    const upstreamCalls: Array<{
      method: string;
      url: string;
      auth: string | undefined;
      body?: string;
    }> = [];
    const upstream = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const bodyStr = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : undefined;
        upstreamCalls.push({
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          auth: req.headers.authorization,
          ...(bodyStr ? { body: bodyStr } : {}),
        });
        if (req.method === 'GET' && req.url === '/api/v3/models') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              data: [
                { id: 'doubao-seedream-5-0-flash-260915' },
                { id: 'doubao-seedance-2-5-260628' },
              ],
            }),
          );
          return;
        }
        if (req.method === 'POST' && req.url === '/api/v3/images/generations') {
          res.writeHead(200, {
            'content-type': 'application/json',
            'x-request-id': 'req_img_01',
          });
          res.end(
            JSON.stringify({
              data: [{ b64_json: TINY_PNG_B64 }],
              usage: { generated_images: 1 },
            }),
          );
          return;
        }
        if (req.method === 'POST' && req.url === '/api/v3/contents/generations/tasks') {
          res.writeHead(200, {
            'content-type': 'application/json',
            'x-request-id': 'req_vid_01',
          });
          res.end(JSON.stringify({ id: 'task_seedance_1234', status: 'queued' }));
          return;
        }
        if (
          req.method === 'GET' &&
          req.url === '/api/v3/contents/generations/tasks/task_seedance_1234'
        ) {
          const addr = upstream.address() as AddressInfo;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'succeeded',
              content: { video_url: `http://127.0.0.1:${addr.port}/cdn/output.mp4` },
            }),
          );
          return;
        }
        if (req.method === 'GET' && req.url === '/cdn/output.mp4') {
          res.writeHead(200, { 'content-type': 'video/mp4' });
          res.end(Buffer.from('FAKE_MP4_DATA'));
          return;
        }
        if (
          req.method === 'DELETE' &&
          req.url === '/api/v3/contents/generations/tasks/task_seedance_1234'
        ) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        res.writeHead(404).end();
      });
    });
    const upstreamOrigin = await listen(upstream);
    const arkBase = `${upstreamOrigin}/api/v3`;

    const idBase = await listen(
      createIdentityServer({
        identity,
        keys,
        allowPrivateUpstreams: true,
      }),
    );

    const authHeaders = {
      authorization: `Bearer ${admin.accessToken}`,
      'content-type': 'application/json',
    };

    // 协议与类型不匹配必须拒绝
    const mismatchImg = await fetch(`${idBase}/v1/admin/models`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        modelId: 'bad-img',
        displayName: 'Bad Img',
        provider: 'deepseek',
        upstreamModel: 'deepseek-chat',
        adapter: 'deepseek',
        kind: 'image',
        baseUrl: arkBase,
        apiKey: 'secret-1',
      }),
    });
    expect(mismatchImg.status).toBe(400);

    const mismatchText = await fetch(`${idBase}/v1/admin/models`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        modelId: 'bad-text',
        displayName: 'Bad Text',
        provider: 'ark-seedance',
        upstreamModel: 'doubao-seedance-2-5-260628',
        adapter: 'ark-seedance',
        kind: 'text',
        baseUrl: arkBase,
        apiKey: 'secret-1',
      }),
    });
    expect(mismatchText.status).toBe(400);

    // 保存生图模型与生视频模型
    const addImg = await fetch(`${idBase}/v1/admin/models`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        modelId: 'doubao-seedream-5-0-flash-260915',
        displayName: 'Seedream 5.0 Flash',
        provider: 'ark-seedream',
        upstreamModel: 'doubao-seedream-5-0-flash-260915',
        adapter: 'ark-seedream',
        kind: 'image',
        baseUrl: arkBase,
        apiKey: 'ark-secret-img',
      }),
    });
    expect(addImg.status).toBe(200);

    const addVid = await fetch(`${idBase}/v1/admin/models`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        modelId: 'doubao-seedance-2-5-260628',
        displayName: 'Seedance 2.5',
        provider: 'ark-seedance',
        upstreamModel: 'doubao-seedance-2-5-260628',
        adapter: 'ark-seedance',
        kind: 'video',
        baseUrl: arkBase,
        apiKey: 'ark-secret-vid',
      }),
    });
    expect(addVid.status).toBe(200);

    // /v1/catalog 返回 kind 且绝不泄露 baseUrl / apiKey
    const catalogRes = await fetch(`${idBase}/v1/catalog`, {
      headers: { authorization: `Bearer ${admin.accessToken}` },
    });
    expect(catalogRes.status).toBe(200);
    const catalog = (await catalogRes.json()) as { data: Array<Record<string, unknown>> };
    expect(catalog.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'doubao-seedream-5-0-flash-260915',
          kind: 'image',
          provider: 'ark-seedream',
          credentialSource: 'hosted',
        }),
        expect.objectContaining({
          id: 'doubao-seedance-2-5-260628',
          kind: 'video',
          provider: 'ark-seedance',
          credentialSource: 'hosted',
        }),
      ]),
    );
    expect(JSON.stringify(catalog.data)).not.toContain('ark-secret');
    expect(JSON.stringify(catalog.data)).not.toContain(arkBase);

    // /v1/responses 拒绝生图/生视频模型
    const badChat = await fetch(`${idBase}/v1/responses`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ model: 'doubao-seedream-5-0-flash-260915', input: [] }),
    });
    expect(badChat.status).toBe(400);

    // 云端托管生图目录验证 + 生图转发
    const imgModels = await fetch(
      `${idBase}/v1/evowork/image-models?modelId=doubao-seedream-5-0-flash-260915`,
      { headers: { authorization: `Bearer ${admin.accessToken}` } },
    );
    expect(imgModels.status).toBe(200);
    expect(await imgModels.json()).toEqual({
      models: [
        expect.objectContaining({
          id: 'doubao-seedream-5-0-flash-260915',
          available: true,
          credentialSource: 'hosted',
        }),
      ],
    });

    const imgOp = await fetch(`${idBase}/v1/evowork/image-operations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        model: 'doubao-seedream-5-0-flash-260915',
        prompt: 'a minimalist studio lamp',
      }),
    });
    expect(imgOp.status).toBe(200);
    expect(await imgOp.json()).toEqual({
      b64: TINY_PNG_B64,
      model: 'doubao-seedream-5-0-flash-260915',
      generatedImages: 1,
      requestId: 'req_img_01',
    });

    // 云端托管生视频：目录验证、创建、轮询（不泄露 video_url）、下载（不带上游密钥）、取消
    const vidModels = await fetch(
      `${idBase}/v1/evowork/video-models?modelId=doubao-seedance-2-5-260628`,
      { headers: { authorization: `Bearer ${admin.accessToken}` } },
    );
    expect(vidModels.status).toBe(200);
    expect(await vidModels.json()).toEqual({
      models: [
        expect.objectContaining({
          id: 'doubao-seedance-2-5-260628',
          available: true,
          credentialSource: 'hosted',
        }),
      ],
    });

    const vidSubmit = await fetch(`${idBase}/v1/evowork/video-operations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        model: 'doubao-seedance-2-5-260628',
        prompt: 'product turntable shot',
        resolution: '720p',
        aspectRatio: '16:9',
        durationSec: 5,
        generateAudio: true,
      }),
    });
    expect(vidSubmit.status).toBe(200);
    expect(await vidSubmit.json()).toEqual({
      providerTaskId: 'task_seedance_1234',
      status: 'queued',
      model: 'doubao-seedance-2-5-260628',
      requestId: 'req_vid_01',
    });

    const vidPoll = await fetch(
      `${idBase}/v1/evowork/video-operations/task_seedance_1234?modelId=doubao-seedance-2-5-260628`,
      { headers: { authorization: `Bearer ${admin.accessToken}` } },
    );
    expect(vidPoll.status).toBe(200);
    const pollBody = (await vidPoll.json()) as Record<string, unknown>;
    expect(pollBody).toEqual({
      providerTaskId: 'task_seedance_1234',
      status: 'succeeded',
      hasDownload: true,
    });
    expect(pollBody.downloadUrl).toBeUndefined();

    const vidDownload = await fetch(
      `${idBase}/v1/evowork/video-operations/task_seedance_1234/download?modelId=doubao-seedance-2-5-260628`,
      { headers: { authorization: `Bearer ${admin.accessToken}` } },
    );
    expect(vidDownload.status).toBe(200);
    expect(vidDownload.headers.get('content-type')).toBe('video/mp4');
    expect(Buffer.from(await vidDownload.arrayBuffer()).toString('utf8')).toBe('FAKE_MP4_DATA');
    const cdnCall = upstreamCalls.find((c) => c.url === '/cdn/output.mp4');
    expect(cdnCall?.auth).toBeUndefined();

    const vidCancel = await fetch(
      `${idBase}/v1/evowork/video-operations/task_seedance_1234?modelId=doubao-seedance-2-5-260628`,
      {
        method: 'DELETE',
        headers: { authorization: `Bearer ${admin.accessToken}` },
      },
    );
    expect(vidCancel.status).toBe(200);
    expect(await vidCancel.json()).toEqual({
      providerTaskId: 'task_seedance_1234',
      cancelled: true,
    });
  });
});
