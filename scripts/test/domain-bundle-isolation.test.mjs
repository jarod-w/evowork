import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { it, expect } from 'vitest';

const cwd = resolve(import.meta.dirname, '../../apps/web');
const vite = join(
  dirname(createRequire(join(cwd, 'package.json')).resolve('vite/package.json')),
  'bin/vite.js',
);
it('独立构建 ops、auth 和 share，所有分块仅含各自域的路由', () => {
  const dir = mkdtempSync(join(tmpdir(), 'evowork-domain-test-'));
  try {
    const routes = { ops: '/ops/', auth: '/auth/v1/', share: '/s/' };
    for (const [mode, route] of Object.entries(routes)) {
      const out = join(dir, mode);
      execFileSync(process.execPath, [vite, 'build', '--mode', mode, '--outDir', out], {
        cwd,
        stdio: 'pipe',
      });
      const files = readdirSync(out, { recursive: true }).filter((f) => /\.(?:js|html)$/.test(f));
      const source = files.map((f) => readFileSync(join(out, f), 'utf8')).join('\n');
      expect(source.includes(route), mode + ' 入口未构建').toBe(true);
      for (const other of Object.values(routes))
        if (other !== route) expect(source.includes(other), mode + ' 混入 ' + other).toBe(false);
      // Vite 会将 BASE_URL 与相对路径拆为两个字面量。
      if (mode === 'auth') expect(source).toContain('signin?');
      else expect(source).not.toContain('/signin');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);

it('发布配置隔离认证、企业控制台、运营和分享，保留原个人登录', () => {
  const sites = JSON.parse(readFileSync(resolve(cwd, '../../config/account.json'), 'utf8'));
  const apache = readFileSync(resolve(cwd, '../../build/enterprise-sites.conf'), 'utf8');
  const hosts = [
    sites.company.identityOrigin,
    sites.company.consoleOrigin,
    sites.shareOrigin,
    'https://ops.nucleant.cn',
  ];
  expect(new Set(hosts).size).toBe(4);
  expect(sites.identityOrigin).toBe('https://account.nucleant.cn');
  expect(sites.company.identityOrigin).toBe(sites.company.webOrigin);
  const vhost = (origin) => {
    const name = new URL(origin).hostname;
    const section = apache
      .split('<VirtualHost *:443>')
      .find((s) => s.includes('ServerName ' + name + '\n'));
    expect(section).toBeDefined();
    return section;
  };
  const auth = vhost(hosts[0]),
    share = vhost(hosts[2]),
    ops = vhost(hosts[3]);
  for (const name of [
    'account',
    'redlines',
    'responses',
    'image-operations',
    'video-operations',
    'biz/v1/ledger',
  ])
    expect(auth).toContain(name);
  expect(auth).toMatch(/AliasMatch "\^\/\(\?:[^"]*\baccount\b[^"]*\)\$"/);
  expect(auth).not.toMatch(/ops\/v1|internal\/v1/);
  expect(share).toContain('RequestHeader unset Cookie');
  expect(share).toContain('Header always unset Set-Cookie');
  expect(share).not.toMatch(/auth\/v1|ops\/v1|tenant\/v1/);
  expect(ops).toMatch(/<Location \/>\s+Require ip 127\.0\.0\.1\s+<\/Location>/);
});
