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
    const routes = { ops: '/ops/', auth: '/signin', share: '/s/' };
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
      if (mode !== 'auth') expect(source.includes('/auth/v1/'), mode + ' 混入认证接口').toBe(false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);
