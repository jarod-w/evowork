#!/usr/bin/env node
/**
 * 构建产物装配（M9）。
 *
 * 三步，顺序是刻意的：
 *
 *   ① `tsc --build`   —— 产出所有包的 JS 与声明文件（含主进程、preload、服务层）
 *   ② 复制 Electron 入口
 *   ③ esbuild 打单文件 —— 含 hook 插件目录里的策略包 `vendor/policy.mjs`
 *   ④ `vite build`    —— 渲染层打包（它 import 的是 TS 源码，不依赖 ①）
 *
 * ## 为什么单独一个脚本而不是三条 npm script 串起来
 *
 * 因为好几步不是一条命令 —— 要检查源文件在不在、产物能不能独立加载，
 * 而策略包装错的表现是**策略在打包后的应用里静默失效**（hook 运行器会退回
 * 仓库路径，而打包产物里没有那个路径）。这种失败要在构建时就红，不能等到运行时。
 */
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildSync } from 'esbuild';
import { HOOK_VENDOR } from './package-plan.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function run(command, args, cwd = ROOT) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  execFileSync(command, args, { cwd, stdio: 'inherit' });
}

if (process.platform === 'darwin') run('node', [join(ROOT, 'scripts/build-computer-use.mjs')]);

console.log('① 编译 TypeScript（含声明文件）');
run('node', [join(ROOT, 'node_modules/typescript/bin/tsc'), '--build', 'tsconfig.build.json']);

console.log('\n② 复制 Electron 入口');
/*
 * `electron-entry.mjs` 是 JS 不是 TS（见它的头注释：electron 依赖属 M9，
 * 写成 .ts 会让 typecheck 因为找不到模块而红），所以 tsc 不会把它带进 dist。
 * 漏了这一步的表现是打包出来的应用**没有入口** —— 而 electron-builder 不会告诉你为什么。
 */
// 将工作表流式 XML 解析器打进同一浏览器模块，受限窗口无需 Node 或新协议权限。
buildSync({
  absWorkingDir: ROOT,
  entryPoints: ['apps/desktop/src/main/library-reader.mjs'],
  outfile: 'apps/desktop/dist/main/library-reader.mjs',
  bundle: true,
  platform: 'browser',
  format: 'esm',
  external: ['./pdf.min.mjs', './zip-native.min.js'],
});
// Windows 资料库受限进程只加载这些本地资源，不能走 CDN。
for (const [source, name] of [
  ['src/main/library-sandbox.mjs', 'library-sandbox.mjs'],
  ['node_modules/@zip.js/zip.js/dist/zip-native.min.js', 'zip-native.min.js'],
  ['src/main/xlsx-xml-LICENSE.txt', 'xlsx-xml-LICENSE.txt'],
  ['node_modules/@zip.js/zip.js/LICENSE', 'zip-LICENSE.txt'],
  ['node_modules/pdfjs-dist/build/pdf.min.mjs', 'pdf.min.mjs'],
  ['node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'pdf.worker.min.mjs'],
  ['node_modules/pdfjs-dist/LICENSE', 'pdf-LICENSE.txt'],
])
  copyFileSync(join(ROOT, 'apps/desktop', source), join(ROOT, 'apps/desktop/dist/main', name));
const ENTRY = 'apps/desktop/src/main/electron-entry.mjs';
copyFileSync(join(ROOT, ENTRY), join(ROOT, 'apps/desktop/dist/main/electron-entry.mjs'));
console.log(`   ${ENTRY} → dist/main/`);

console.log('\n③ 打包可独立运行的入口（esbuild）');
/*
 * ## 为什么要打包，而不是直接跑 tsc 产出的 dist
 *
 * workspace 包的 `exports` 指向 **TS 源码**（`./src/index.ts`）——
 * 这让 vitest 与 tsc 都能直接吃到源码，是开发期正确的选择。
 * 但 `node services/gateway/dist/main.js` 会顺着同一个 exports 去加载 `.ts`，然后炸掉。
 *
 * 两条路：给每个包加条件 exports（dist 陈旧时测试会读到旧代码），或者把入口打成单文件。
 * 选后者，因为它顺带解决了部署侧的两个问题：
 *   · 网关变成一个文件 —— 不用把 pnpm 的 node_modules 结构搬到服务器上；
 *   · Electron 主进程不再依赖 workspace 链接 —— electron-builder 打包 pnpm workspace
 *     一直是个麻烦，打包之后它就只是一个普通文件。
 */
const BUNDLES = [
  /*
   * hook 策略包。**必须打成单文件**：2026-10-01 之前这里是把 `services/policy/dist/index.js`
   * 原样拷过去，而那个文件只有一串 `export * from './audit.js'` —— vendor 目录里没有那些文件，
   * import 必然失败，运行器退回仓库路径。开发与 E2E 有那个路径所以一直是绿的；
   * 打包后的应用里没有（extraResources 只带 plugins/），**四个策略 hook 全部静默放行**。
   */
  { entry: HOOK_VENDOR.from, out: HOOK_VENDOR.to, format: 'esm' },
  {
    entry: 'services/policy/src/computer-use-action.ts',
    out: 'plugins/connectors/browser/vendor/policy.mjs',
    format: 'esm',
  },
  {
    entry: 'services/computer-use/src/mcp-main.ts',
    out: 'plugins/connectors/computer-use/vendor/server.mjs',
    format: 'esm',
  },
  { entry: 'services/gateway/src/main.ts', out: 'dist/gateway/main.js', format: 'esm' },
  { entry: 'services/business-hub/src/main.ts', out: 'dist/business-hub/main.js', format: 'esm' },
  { entry: 'services/identity/src/main.ts', out: 'dist/identity/main.js', format: 'esm' },
  { entry: 'services/relay/src/main.ts', out: 'dist/relay/main.js', format: 'esm' },
  {
    entry: 'apps/desktop/src/main/bootstrap.ts',
    out: 'apps/desktop/dist/main/bootstrap.bundle.js',
    format: 'esm',
  },
  {
    /*
     * preload 的入口是 `preload-entry.cjs` 而不是 `index.ts` —— 后者只导出
     * `installBridge`，没有自调用，单独打包出来是一段谁也不执行的代码（见那个 .cjs 的头注释）。
     *
     * 格式必须是 **cjs**：窗口开着 `sandbox: true`，而 Electron 的沙箱化 preload 不支持 ESM。
     * 后缀跟着写 `.cjs`，因为 apps/desktop 是 `"type": "module"`。
     */
    entry: 'apps/desktop/src/preload/preload-entry.cjs',
    out: 'apps/desktop/dist/preload/index.bundle.cjs',
    format: 'cjs',
  },
];
for (const bundle of BUNDLES) {
  /*
   * Windows 上 esbuild 的 bin 仍是 JS，必须交给 node。
   * 其它平台的安装脚本会把这个文件换成原生二进制，node 执行会直接报语法错误。
   */
  const esbuildBin = join(ROOT, 'node_modules/esbuild/bin/esbuild');
  const header = Buffer.alloc(2);
  const fd = openSync(esbuildBin, 'r');
  try {
    readSync(fd, header, 0, 2, 0);
  } finally {
    closeSync(fd);
  }
  const esbuildCommand = header[0] === 0x23 && header[1] === 0x21 ? process.execPath : esbuildBin;
  const esbuildArgs = header[0] === 0x23 && header[1] === 0x21 ? [esbuildBin] : [];
  run(esbuildCommand, [
    ...esbuildArgs,
    bundle.entry,
    '--bundle',
    `--outfile=${bundle.out}`,
    '--platform=node',
    `--format=${bundle.format}`,
    '--target=node22',
    /*
     * **只把 electron 排除在外**，workspace 包必须打进来 ——
     * 它们不是运行时能解析到的 npm 依赖，`--packages=external` 会让产物在服务器上
     * 找不到 `@evowork/logging`。node 内置模块由 `--platform=node` 自动外置。
     */
    ...(bundle.entry === 'services/business-hub/src/main.ts' ||
    bundle.entry === 'services/gateway/src/main.ts' ||
    bundle.entry === 'services/identity/src/main.ts'
      ? [
          '--banner:js=import { createRequire as auditRequire } from "node:module"; const require = auditRequire(import.meta.url);',
        ]
      : []),
    '--external:electron',
    '--log-level=warning',
  ]);
  console.log(`   ${bundle.entry} → ${bundle.out}`);
}

/*
 * 策略包要能**单独**加载：拷到一个只有它自己的目录里 import 一次。
 * 在原位置 import 证明不了什么 —— 旧的错误产物在原位置同样会失败，但谁也不会在构建时去 import 它。
 */
{
  const alone = mkdtempSync(join(tmpdir(), 'evowork-policy-vendor-'));
  try {
    const copy = join(alone, 'policy.mjs');
    copyFileSync(join(ROOT, HOOK_VENDOR.to), copy);
    const policy = await import(pathToFileURL(copy).href);
    const missing = ['handlePreToolUse', 'handlePermissionRequest', 'serialize'].filter(
      (name) => typeof policy[name] !== 'function',
    );
    if (missing.length > 0) throw new Error(`缺导出：${missing.join('、')}`);
    console.log(`   ${HOOK_VENDOR.to} 可独立加载（${statSync(copy).size} 字节）`);
  } catch (error) {
    console.error(
      `${HOOK_VENDOR.to} 不能独立加载：${error.message}\n` +
        '打包后的应用里 hook 会找不到策略实现、全部放行 —— 不能发出去。',
    );
    process.exit(1);
  } finally {
    rmSync(alone, { recursive: true, force: true });
  }
}

/*
 * 办公解析脚本必须躺在主进程产物旁边。esbuild 只打包 JS；漏拷的表现是
 * 开发时（vitest 从 src/ 加载 office.py）解析成功，装好的 App 拖入 docx
 * 永远「解析失败」。Python 读不了 asar 里的文件，运行时还会再物化一份。
 */
{
  const alone = mkdtempSync(join(tmpdir(), 'evowork-next-actions-bundle-'));
  try {
    const server = join(alone, 'server.mjs');
    copyFileSync(join(ROOT, 'plugins/connectors/next-actions/server.mjs'), server);
    const output = execFileSync(process.execPath, [server], {
      encoding: 'utf8',
      timeout: 5000,
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n',
    });
    const tools = JSON.parse(output.trim()).result.tools;
    if (!tools.some((tool) => tool.name === 'propose_next_actions'))
      throw new Error('下一步建议 MCP 发布包缺少工具');
    console.log('   next actions MCP 可脱离 workspace 独立启动');
  } finally {
    rmSync(alone, { recursive: true, force: true });
  }
}
// 从无 workspace 的目录启动浏览器 MCP，验证发布包的策略与工具清单接线。
{
  const alone = mkdtempSync(join(tmpdir(), 'evowork-browser-bundle-'));
  try {
    mkdirSync(join(alone, 'vendor'));
    for (const name of [
      'server.mjs',
      'runtime.mjs',
      'cdp.mjs',
      'research.mjs',
      'public-document.mjs',
      'vendor/policy.mjs',
    ])
      copyFileSync(join(ROOT, 'plugins/connectors/browser', name), join(alone, name));
    const output = execFileSync(process.execPath, [join(alone, 'server.mjs')], {
      encoding: 'utf8',
      timeout: 5000,
      input:
        [
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        ]
          .map((frame) => JSON.stringify(frame))
          .join('\n') + '\n',
    });
    const listed = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .find((frame) => frame.id === 2)?.result?.tools;
    if (
      !listed?.some((tool) => tool.name === 'browser_login') ||
      !listed?.some((tool) => tool.name === 'browser_download') ||
      !listed?.some((tool) => tool.name === 'browser_fill') ||
      !listed?.some((tool) => tool.name === 'browser_search') ||
      !listed?.some((tool) => tool.name === 'browser_read_page')
    )
      throw new Error('浏览器 MCP 发布包缺少完整工具清单');
    console.log('   browser MCP 可脱离 workspace 启动，策略 bundle 与联网研究工具已接通');
  } finally {
    rmSync(alone, { recursive: true, force: true });
  }
}

const OFFICE_PARSER = 'services/ingest/src/parsers/office.py';
const OFFICE_PARSER_DEST = 'apps/desktop/dist/main/office.py';
if (!existsSync(join(ROOT, OFFICE_PARSER))) {
  console.error(`找不到 ${OFFICE_PARSER}。办公解析脚本必须随主进程一起带走。`);
  process.exit(1);
}
mkdirSync(dirname(join(ROOT, OFFICE_PARSER_DEST)), { recursive: true });
copyFileSync(join(ROOT, OFFICE_PARSER), join(ROOT, OFFICE_PARSER_DEST));
console.log(`   ${OFFICE_PARSER} → ${OFFICE_PARSER_DEST}`);
const OCR_PARSER = 'services/ingest/src/parsers/ocr.py';
const OCR_PARSER_DEST = 'apps/desktop/dist/main/ocr.py';
if (!existsSync(join(ROOT, OCR_PARSER))) throw new Error('缺少 OCR 解析脚本');
copyFileSync(join(ROOT, OCR_PARSER), join(ROOT, OCR_PARSER_DEST));
console.log(`   ${OCR_PARSER} → ${OCR_PARSER_DEST}`);
copyFileSync(
  join(ROOT, 'services/ingest/src/parsers/library.py'),
  join(ROOT, 'apps/desktop/dist/main/library.py'),
);

// 图片 MCP 只依赖内置模块；从独立目录启动，防止安装包依赖 workspace。
{
  const alone = mkdtempSync(join(tmpdir(), 'evowork-image-bundle-'));
  try {
    const server = join(alone, 'server.mjs');
    copyFileSync(join(ROOT, 'plugins/connectors/image-generation/server.mjs'), server);
    const output = execFileSync(process.execPath, [server], {
      encoding: 'utf8',
      timeout: 5000,
      input:
        [
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        ]
          .map((frame) => JSON.stringify(frame))
          .join('\n') + '\n',
    });
    const tools = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .find((frame) => frame.id === 2)?.result?.tools;
    if (
      !['image_generate', 'image_edit'].every((name) => tools?.some((tool) => tool.name === name))
    )
      throw new Error('图片 MCP 发布包缺少工具');
    console.log('   image MCP 可脱离 workspace 独立启动');
  } finally {
    rmSync(alone, { recursive: true, force: true });
  }
}

// 视频 MCP 只依赖内置模块；从独立目录启动，防止安装包依赖 workspace。
{
  const alone = mkdtempSync(join(tmpdir(), 'evowork-video-bundle-'));
  try {
    const server = join(alone, 'server.mjs');
    copyFileSync(join(ROOT, 'plugins/connectors/video-generation/server.mjs'), server);
    const output = execFileSync(process.execPath, [server], {
      encoding: 'utf8',
      timeout: 5000,
      input:
        [
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        ]
          .map((frame) => JSON.stringify(frame))
          .join('\n') + '\n',
    });
    const tools = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .find((frame) => frame.id === 2)?.result?.tools;
    if (
      ![
        'video_clip_submit',
        'video_clip_status',
        'video_clip_cancel',
        'video_compose_local',
        'video_voiceover_synthesize',
      ].every((name) => tools?.some((tool) => tool.name === name))
    )
      throw new Error('视频 MCP 发布包缺少工具');
    console.log('   video MCP 可脱离 workspace 独立启动');
  } finally {
    rmSync(alone, { recursive: true, force: true });
  }
}

// 独立会话 MCP 同样必须脱离 workspace 启动，发货包只依赖 Node 内置模块。
{
  const alone = mkdtempSync(join(tmpdir(), 'evowork-communication-bundle-'));
  try {
    const server = join(alone, 'server.mjs');
    copyFileSync(join(ROOT, 'plugins/connectors/thread-communication/server.mjs'), server);
    const output = execFileSync(process.execPath, [server], {
      encoding: 'utf8',
      timeout: 5000,
      input:
        [
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        ]
          .map((frame) => JSON.stringify(frame))
          .join('\n') + '\n',
    });
    const tools = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .find((frame) => frame.id === 2)?.result?.tools;
    if (
      !['list_threads', 'read_thread', 'send_request'].every((name) =>
        tools?.some((tool) => tool.name === name),
      )
    )
      throw new Error('会话通信 MCP 发布包缺少工具');
    console.log('   thread communication MCP 可脱离 workspace 独立启动');
  } finally {
    rmSync(alone, { recursive: true, force: true });
  }
}

console.log('\n④ 打包渲染层');
/*
 * 从桌面包解析 Vite，避免依赖 pnpm 的提升或平台特定的 .bin 启动脚本。
 * 使用 Node 执行 JS 入口，在 Windows 上也不需要 shell。
 */
const desktopDir = join(ROOT, 'apps/desktop');
const desktopRequire = createRequire(join(desktopDir, 'package.json'));
run(
  process.execPath,
  [join(dirname(desktopRequire.resolve('vite/package.json')), 'bin/vite.js'), 'build'],
  desktopDir,
);

console.log('\n✅ 构建完成。产物：');
console.log('   dist/gateway/main.js                             网关（单文件，可直接 node 运行）');
console.log('   dist/business-hub/main.js                        企业业务服务（云端，不进桌面包）');
console.log('   dist/identity/main.js                            账号服务（云端，不进桌面包）');
console.log(
  '   dist/relay/main.js                               手机中继（无状态 E2EE，不进桌面包）',
);
console.log('   apps/desktop/dist/renderer/                      渲染层（vite）');
console.log('   apps/desktop/dist/main/electron-entry.mjs        Electron 入口');
console.log('   apps/desktop/dist/main/bootstrap.bundle.js       主进程（单文件）');
console.log('   apps/desktop/dist/preload/index.bundle.cjs       preload（单文件，CJS）');
console.log('   plugins/hooks/evowork-policy/vendor/policy.mjs   策略包');
