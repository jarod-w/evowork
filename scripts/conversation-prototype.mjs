// Build just the audit prototype. The HTML also works directly from file://.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const web = resolve(import.meta.dirname, '../apps/web');
const output = resolve(web, 'out/conversation-prototype.html');
const result = await build({
  absWorkingDir: web,
  entryPoints: ['src/conversation-prototype.tsx'],
  bundle: true,
  write: false,
  minify: true,
  jsx: 'automatic',
  outfile: 'out/prototype.js',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
});
const asset = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
<title>对话审计与 Skill 提取 · EvoWork 本地原型</title>
<link rel="icon" href="data:,">
<style>${asset('.css')}</style></head>
<body><div id="root"></div><script>${asset('.js').replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
await mkdir(resolve(web, 'out'), { recursive: true });
await writeFile(output, html);
console.log(output);

if (!process.argv.includes('--build-only')) {
  const port = Number(process.env.PORT ?? 4176);
  const host = '127.0.0.1';
  const server = createServer(async (req, res) => {
    if (
      !['GET', 'HEAD'].includes(req.method) ||
      !['/', '/admin/conversations', '/conversation-prototype.html'].includes(req.url.split('?')[0])
    ) {
      res.writeHead(404).end();
      return;
    }
    try {
      const page = await readFile(output);
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
      });
      res.end(page);
    } catch {
      res.writeHead(503).end();
    }
  });
  server.listen(port, host, () => console.log(`http://${host}:${server.address().port}/`));
}
