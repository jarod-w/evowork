import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const out = join(here, 'dist');

await mkdir(out, { recursive: true });
await build({
  entryPoints: [join(here, 'main.tsx')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  jsx: 'automatic',
  alias: { 'cursor/canvas': join(here, 'canvas-shim.tsx') },
  // 根目录不提升 react，借用桌面渲染层的那一份。
  nodePaths: [join(repo, 'apps/desktop/node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: join(out, 'app.js'),
  logLevel: 'info',
});
await copyFile(join(here, 'index.html'), join(out, 'index.html'));
