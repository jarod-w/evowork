# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: hub-added.real.spec.mjs >> skill: reconciliation
- Location: apps/desktop/test/e2e/ui/hub-added.real.spec.mjs:432:3

# Error details

```
Error: electron.launch: Failed to launch: Error: spawn /Users/jarod.ai/develop/evowork/evowork/node_modules/.pnpm/electron@44.2.0/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron ENOENT
Call log:
  - <launching> /Users/jarod.ai/develop/evowork/evowork/node_modules/.pnpm/electron@44.2.0/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron --inspect=0 --remote-debugging-port=0 /private/tmp/evowork-sea-date-20261202-snapshot/evowork/apps/desktop/test/e2e/harness/ui-entry.mjs
  - [pid=N/A] starting temporary directories cleanup
  - [pid=N/A] finished temporary directories cleanup

```

# Test source

```ts
  49  |   if (!key) {
  50  |     throw new Error(
  51  |       '真模型 UI 测试需要 EVOWORK_UI_MODEL_KEY（厂商密钥）。\n' +
  52  |         '例：EVOWORK_UI_MODEL_KEY=sk-... pnpm run test:ui-real',
  53  |     );
  54  |   }
  55  |   return key;
  56  | }
  57  | 
  58  | /** 进程还在不在。`kill(pid, 0)` 只探测、不发信号 */
  59  | function alive(pid) {
  60  |   try {
  61  |     process.kill(pid, 0);
  62  |     return true;
  63  |   } catch {
  64  |     return false;
  65  |   }
  66  | }
  67  | 
  68  | /**
  69  |  * 等真网关退出；两秒后还在就杀掉它，并返回 true（= 它泄漏了）。
  70  |  * 给它一点时间，是因为 will-quit 里发的 SIGTERM 要等它自己收尾。
  71  |  */
  72  | async function reapGateway(pid) {
  73  |   if (typeof pid !== 'number') return false;
  74  |   for (let waited = 0; waited < 2_000; waited += 100) {
  75  |     if (!alive(pid)) return false;
  76  |     await new Promise((resolve) => setTimeout(resolve, 100));
  77  |   }
  78  |   process.kill(pid, 'SIGKILL');
  79  |   return true;
  80  | }
  81  | 
  82  | export const test = base.extend({
  83  |   /** 不预建测试项目，保留全新用户状态。 */
  84  |   freshStart: [false, { option: true }],
  85  | 
  86  |   /**
  87  |    * 用真网关 + 真厂商跑。由 `playwright.config.mjs` 的 `real` project 打开。
  88  |    *
  89  |    * **没有密钥就报错，不跳过** —— 跳过的测试会让人以为验过了（CLAUDE.md §9.1）。
  90  |    * 密钥只经环境变量传进子进程：不写盘、不进日志、不提交。
  91  |    */
  92  |   realModel: [false, { option: true }],
  93  | 
  94  |   /**
  95  |    * 把这次用的模型登记成用户的自定义模型（`models.toml`），让它进宿主写给内核的模型目录。
  96  |    * 子代理拿不拿得到协作工具看的就是那份目录（见 `ui-entry.mjs` 的 `REGISTER_MODELS`）。
  97  |    */
  98  |   registerModels: [false, { option: true }],
  99  | 
  100 |   /**
  101 |    * 真模型走宿主自己的本机网关（D11），不起 harness 那只（见 `ui-entry.mjs` 的 `HOST_GATEWAY`）。
  102 |    * 隐含登记模型。只对 `realModel` 有意义：假网关的剧本换不了别的网关来演。
  103 |    */
  104 |   hostGateway: [false, { option: true }],
  105 | 
  106 |   /**
  107 |    * 电脑操控用假原生 Helper（见 `harness/fake-computer-use.mjs`）。
  108 |    * 测的是宿主 → 内核 → MCP → 界面那一段；AX、TCC、签名不经过它。
  109 |    */
  110 |   fakeComputerUse: [false, { option: true }],
  111 |   ocrBundle: [undefined, { option: true }],
  112 |   imageInput: [false, { option: true }],
  113 |   imageGeneration: [false, { option: true }],
  114 |   desktopEnv: [{}, { option: true }],
  115 | 
  116 |   electronApp: async (
  117 |     {
  118 |       freshStart,
  119 |       realModel,
  120 |       registerModels,
  121 |       hostGateway,
  122 |       fakeComputerUse,
  123 |       ocrBundle,
  124 |       imageInput,
  125 |       imageGeneration,
  126 |       desktopEnv,
  127 |     },
  128 |     use,
  129 |     testInfo,
  130 |   ) => {
  131 |     if (!existsSync(KERNEL)) {
  132 |       // 不跳过：缺内核就是没验证，而"跳过的测试"会让人以为验过了（CLAUDE.md §9.1）
  133 |       throw new Error(`找不到真实 app-server：${KERNEL}。先构建或设置 EVOWORK_APP_SERVER。`);
  134 |     }
  135 |     // 没打补丁的内核照样能跑，只是少了那几项修复 —— 在它上面判出来的红绿不代表发货的内核
  136 |     if (kernelProvenance()) throw new Error(kernelProvenance());
  137 | 
  138 |     /*
  139 |      * `ELECTRON_RUN_AS_NODE` 必须摘掉 —— 与两个 runner 脚本同一个理由：
  140 |      * VS Code 的终端与扩展宿主会设它，继承下去 Electron 就以普通 Node 启动，
  141 |      * 入口第一行 import 直接报 "does not provide an export named 'app'"。
  142 |      */
  143 |     const { appTestEnvironment } = await import('../harness/app-test-path.mjs');
  144 |     const parentEnv = appTestEnvironment(process.env);
  145 | 
  146 |     // 产物归当前测试的结果目录，便于保留证据，避免驱动私有临时目录的清理阻塞退出。
  147 |     const artifactsDir = testInfo.outputPath('electron-artifacts');
  148 |     mkdirSync(artifactsDir, { recursive: true });
> 149 |     const app = await electron.launch({
      |                 ^ Error: electron.launch: Failed to launch: Error: spawn /Users/jarod.ai/develop/evowork/evowork/node_modules/.pnpm/electron@44.2.0/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron ENOENT
  150 |       artifactsDir,
  151 |       executablePath: require('electron'),
  152 |       args: [resolve(ROOT, 'apps/desktop/test/e2e/harness/ui-entry.mjs')],
  153 |       cwd: ROOT,
  154 |       env: {
  155 |         ...parentEnv,
  156 |         ...desktopEnv,
  157 |         EVOWORK_E2E_REPO_ROOT: ROOT,
  158 |         EVOWORK_APP_SERVER: KERNEL,
  159 |         ...(imageInput ? { EVOWORK_UI_IMAGE_INPUT: '1' } : {}),
  160 |         ...(imageGeneration ? { EVOWORK_UI_IMAGE_GENERATION: imageGeneration } : {}),
  161 |         ...(ocrBundle
  162 |           ? {
  163 |               EVOWORK_OCR_BUNDLE: ocrBundle,
  164 |               EVOWORK_OCR_BUNDLE_DIGEST: createHash('sha256')
  165 |                 .update(readFileSync(join(ocrBundle, 'ocr-runtime.json')))
  166 |                 .digest('hex'),
  167 |             }
  168 |           : {}),
  169 |         ...(freshStart ? { EVOWORK_UI_FRESH_START: '1' } : {}),
  170 |         ...(realModel ? { EVOWORK_UI_REAL_MODEL: '1', EVOWORK_UI_MODEL_KEY: requireKey() } : {}),
  171 |         ...(registerModels ? { EVOWORK_UI_REGISTER_MODELS: '1' } : {}),
  172 |         ...(hostGateway ? { EVOWORK_UI_HOST_GATEWAY: '1' } : {}),
  173 |         ...(fakeComputerUse ? { EVOWORK_UI_FAKE_COMPUTER_USE: '1' } : {}),
  174 |       },
  175 |       timeout: 120_000,
  176 |     });
  177 |     /*
  178 |      * 主进程的输出与退出方式落进这个用例的输出目录。
  179 |      * 2026-09-29/30 的真模型轮次里 App 三次在用例中途**自己关掉了**（Target page … has been closed），
  180 |      * 与测试方 A4 #0 的 TargetClosedError 同一个样子 —— 而主进程的日志当时只在内存里，
  181 |      * 进程一退就什么都不剩。退出码 / 信号能分出是崩了、被杀了还是自己 quit 了。
  182 |      */
  183 |     const mainLog = testInfo.outputPath('electron-main.log');
  184 |     const keep = (chunk) => {
  185 |       try {
  186 |         appendFileSync(mainLog, chunk);
  187 |       } catch {
  188 |         /* 诊断用的副本写不进去不影响测试 */
  189 |       }
  190 |     };
  191 |     app.process().stdout?.on('data', keep);
  192 |     app.process().stderr?.on('data', keep);
  193 |     app
  194 |       .process()
  195 |       .on('exit', (code, signal) =>
  196 |         keep(
  197 |           `\n[fixtures] 主进程退出 code=${code} signal=${signal} at ${new Date().toISOString()}\n`,
  198 |         ),
  199 |       );
  200 |     await use(app);
  201 | 
  202 |     /*
  203 |      * 路径要在**测试跑完之后、关闭之前**取：太早的话 `bootApp` 还没发布控制面，
  204 |      * 拿到的是 undefined；太晚的话进程没了，问不出来。
  205 |      */
  206 |     if (testInfo.status !== testInfo.expectedStatus) {
  207 |       // Public bridge only; retain a failed task without inspecting native kernel files.
  208 |       let timer;
  209 |       const capture = app
  210 |         .firstWindow()
  211 |         .then((page) =>
  212 |           page.evaluate(async () => {
  213 |             const startup = await window.evowork.getStartup();
  214 |             const task = [...startup.tasks].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  215 |             return {
  216 |               task,
  217 |               history: task ? await window.evowork.openTask({ threadId: task.id }) : null,
  218 |             };
  219 |           }),
  220 |         )
  221 |         .catch(() => null);
  222 |       const state = await Promise.race([
  223 |         capture,
  224 |         new Promise((resolve) => {
  225 |           timer = setTimeout(() => resolve(null), 1500);
  226 |         }),
  227 |       ]).finally(() => clearTimeout(timer));
  228 |       if (state) {
  229 |         let body = JSON.stringify(state, null, 2);
  230 |         const secret = process.env.EVOWORK_UI_MODEL_KEY;
  231 |         if (secret && body.includes(secret))
  232 |           body = JSON.stringify({
  233 |             error: 'Credential detected; public history capture discarded.',
  234 |           });
  235 |         writeFileSync(testInfo.outputPath('failure-public-state.json'), body);
  236 |       }
  237 |     }
  238 | 
  239 |     const lifecycle = await app
  240 |       .evaluate(() => globalThis.__evoworkE2E?.kernelLifecycle?.())
  241 |       .catch(() => undefined);
  242 |     const unexpectedExits =
  243 |       lifecycle?.filter((event) => event.kind === 'exited' && !event.intentional) ?? [];
  244 |     if (lifecycle)
  245 |       writeFileSync(
  246 |         testInfo.outputPath('kernel-lifecycle.json'),
  247 |         JSON.stringify(lifecycle, null, 2),
  248 |       );
  249 |     const home = await app.evaluate(() => globalThis.__evoworkE2E?.home).catch(() => undefined);
```