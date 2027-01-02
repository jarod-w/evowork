import { join } from 'node:path';
import { it, expect } from 'vitest';
import { ProfileHost, profileRoot, type Login } from '../src/main/profile-host.js';
import { classifyPath } from '@evowork/policy';
const login: Login = {
  deviceId: 'd',
  refresh: 'test',
  profile: {
    kind: 'enterprise',
    company: '测试公司',
    tenantId: 'tenant',
    userId: 'user',
    manager: false,
    entitledApps: [],
    grantedApps: [],
    pauses: [],
  },
};
it('切换前验证企业身份，旧服务停止后再启动新服务，个人根目录稳定', async () => {
  const host = new ProfileHost();
  const root = profileRoot('/tmp/ew', host.profile);
  const events: string[] = [];
  const switchOnce = () =>
    host.switch(
      async () => {
        events.push('login');
        return login;
      },
      async () => {
        events.push('stop');
      },
      async (next) => {
        events.push(next ? 'enterprise' : 'personal');
      },
    );
  const started = switchOnce();
  await expect(switchOnce()).rejects.toThrow('正在切换');
  await started;
  expect(profileRoot('/tmp/ew', host.profile)).toBe(
    join('/tmp/ew', 'profiles', 'enterprise', 'tenant', 'user'),
  );
  await switchOnce();
  expect(profileRoot('/tmp/ew', host.profile)).toBe(root);
  expect(events).toEqual(['login', 'stop', 'enterprise', 'stop', 'personal']);
  expect(host.generation).toBe(2);
  expect(() => profileRoot('/tmp/ew', { ...login.profile, userId: '..' })).toThrow();
});
it('企业启动失败后重建个人宿主，拒绝跨空间读写', async () => {
  const host = new ProfileHost();
  const events: string[] = [];
  await expect(
    host.switch(
      async () => login,
      async () => {
        events.push('stop');
      },
      async (next) => {
        if (next) throw new Error('验签失败');
        events.push('restore');
      },
    ),
  ).rejects.toThrow('验签失败');
  expect(events).toEqual(['stop', 'stop', 'restore']);
  expect(host.profile.kind).toBe('personal');
  for (const access of ['read', 'write'] as const) {
    expect(
      classifyPath(
        '/tmp/ew/profiles/personal/files/a',
        {
          home: '/tmp',
          workspaceRoot: '/tmp/ew',
          evoworkDataDir: '/tmp/ew/profiles/enterprise/t/u',
        },
        access,
      ).verdict,
    ).toBe('hard-block');
  }
});

it('企业间直切重新验签，取消后原企业保持可用', async () => {
  const host = new ProfileHost();
  const events: string[] = [];
  const stop = async () => {
    events.push('stop');
  };
  const start = async (next?: Login) => {
    events.push(next?.profile.tenantId ?? 'personal');
  };
  await host.switch(async () => login, stop, start);
  const a = profileRoot('/tmp/ew', host.profile);
  await expect(
    host.switch(
      async () => {
        throw Error('取消');
      },
      stop,
      start,
      'enterprise',
    ),
  ).rejects.toThrow('取消');
  expect(profileRoot('/tmp/ew', host.profile)).toBe(a);
  await host.switch(
    async () => ({ ...login, profile: { ...login.profile, tenantId: 'second' } }),
    stop,
    start,
    'enterprise',
  );
  expect(profileRoot('/tmp/ew', host.profile)).not.toBe(a);
  expect(events).toEqual(['stop', 'tenant', 'stop', 'second']);
});

it('keeps the original personal database and absolute library paths on upgrade without moving secrets', async () => {
  const { mkdtemp, mkdir, rm, writeFile, readFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const root = await mkdtemp(join(tmpdir(), 'evowork-legacy-'));
  const personal = { kind: 'personal' } as const;
  const modern = join(root, 'profiles', 'personal');
  try {
    expect(profileRoot(root, personal)).toBe(modern);
    await writeFile(join(root, 'evowork.db'), 'legacy-db');
    await writeFile(join(root, 'app.toml'), '');
    await writeFile(join(root, 'secrets.bin'), 'encrypted-placeholder');
    await mkdir(profileRoot(root, login.profile), { recursive: true });
    expect(profileRoot(root, personal)).toBe(root);
    await mkdir(modern);
    await writeFile(join(modern, 'evowork.db'), 'new-db');
    expect(profileRoot(root, personal)).toBe(modern);
    expect(await readFile(join(root, 'secrets.bin'), 'utf8')).toBe('encrypted-placeholder');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it('prevents a legacy personal workspace and an enterprise profile from accessing each other', () => {
  for (const [scope, target] of [
    ['/tmp/ew', '/tmp/ew/profiles/enterprise/t/u/documents/a'],
    ['/tmp/ew/profiles/enterprise/t/u', '/tmp/ew/library/a'],
    ['/tmp/ew/profiles/enterprise/t/u', '/tmp/ew/secrets.bin'],
    ['D:/App', 'D:/app/PROFILES/enterprise/t/u/docs/a'],
  ] as const)
    for (const access of ['read', 'write'] as const) {
      expect(
        classifyPath(target, { home: '/tmp', workspaceRoot: scope, evoworkDataDir: scope }, access)
          .verdict,
      ).toBe('hard-block');
    }
});
