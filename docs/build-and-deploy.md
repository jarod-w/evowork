# 编译与部署手册

> **更新于 2026-10-01；2026-10-20 按当前代码订正**（构建步骤与产物、内核补丁数、出网点、分享 / 策略包 / 更新源 / 电脑操控的现状、§6 / §7 里已修掉的条目；没有重跑任何命令，订正处只对照了代码与配置）。本文里的每条命令都在本机实际跑过；**跑不通的地方会写明"没验过"**，
> 不写"应该可以"。**唯一的例外是 §5.2.1 的历史部署命令**（账号页与账号服务），该段照录的是
> 另一轮在 Ubuntu 上的实测，本文作者没有重跑 —— 该节开头与 §7 都标着这件事；2026-10-31 追加的迁移与 HTTPS 段已独立实测。上游内核与本仓库分开写，因为它们的工具链、构建时长、失败方式完全不同。

两个项目的关系见 [CLAUDE.md](../CLAUDE.md) 第 1 节：`../codex` 是**只读的执行内核**，
本仓库是产品。产品需要内核的一个二进制（`codex-app-server`），两者只通过 JSON-RPC 说话（K2）。

---

## 1. 先决条件

| 组件 | 版本 | 用在哪 | 怎么装 |
| --- | --- | --- | --- |
| Node.js | **≥ 22.12**（实测 22.22） | 整个 evowork | nvm / 系统包 |
| pnpm | **10.30.3**（`packageManager` 已锁） | 整个 evowork | `corepack enable` |
| Rust | **1.95.0**（`codex-rs/rust-toolchain.toml` 已锁） | 只构建内核时需要 | rustup（会按 toolchain 文件自动切） |
| Python | ≥ 3.10（实测 3.12） | 办公扩展的宿主 | 系统自带 |
| `pkg-config` + `libssl-dev` | — | **只构建内核时需要** | `apt install pkg-config libssl-dev` |
| `bubblewrap` | — | 内核在 Linux 上的沙箱（**运行时**需要，不是构建时） | `apt install bubblewrap` |
| Electron | **≥ 35**（当前 44.2.0，带 Node 24.20） | 桌面壳与打包 | `pnpm install`（装在**仓库根**，见 §6） |

> **Electron 的下限不是随便定的**：`services/store` 用 `node:sqlite`，那是 Node **22.5** 起才有的
> 内置模块，而 **Electron 的 Node 版本比同期 Node LTS 落后一到两代** —— Electron 33 带的是
> Node 20.18.3，主进程 bundle 在 `import` 阶段就抛 `ERR_UNKNOWN_BUILTIN_MODULE`，
> 表现是**装得上、点了没反应、一行日志都没有**（2026-09-06 实测，见 §6）。
> 升降 Electron 之前先验一句：
> `ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron -e "require('node:sqlite')"`。

> 下面这三个都是实测踩到的：
>
> - 缺 `pkg-config` / `libssl-dev` 时 `cargo build` 在 `openssl-sys` 上失败，而错误出现在
>   几百行输出的中间，`cargo` 最后只说 "build failed"。macOS 上通常由 Homebrew 的 openssl
>   满足；Debian/Ubuntu 要显式装。
> - 缺 `bubblewrap` 时**构建不受影响**，但内核启动会往 stderr 报
>   `Codex could not find bubblewrap on PATH`，然后回落到自带的那个。
>   这条在容器里尤其容易漏 —— 它不阻断启动，所以很容易被当成噪音。

只用产品、不改内核的话，**Rust 与那两个系统包都不需要** —— 直接用发布的内核二进制即可（§2.3）。

---

## 2. 构建内核（`../codex`）

### 2.0 发货与 E2E 用的内核：`scripts/build-kernel.mjs`（2026-10-01 起）

`patches/evowork/` 里现有两个内核补丁：`0001-exec-overwrite-approval`（P6，覆盖已有文件要审批，2026-10-01）与
`0002-memory-initial-baseline`（P7，首轮记忆基线保留未整理来源，2026-10-17）；合计 4 文件 / 208 行（`node scripts/patch-budget.mjs`）。**补丁只存在于这个脚本编出来的
二进制里** —— 直接在 `../codex` 里 `cargo build`（§2.1）得到的内核能正常跑，只是没有那项修复。

```bash
node scripts/build-kernel.mjs           # release → build/kernel/<平台>/codex-app-server + KERNEL_PROVENANCE.json
node scripts/build-kernel.mjs --check   # 只试打补丁，不编译（上游 rebase 后先跑它）
node scripts/build-kernel.mjs --debug   # debug（编得快，二进制约 1 GB，只给本机调试）
```

它把 `../codex` 的 HEAD 用 `git archive` **导出**到 `build/.kernel-src/`，在副本上打补丁、编译
（缓存在 `build/.kernel-target/`），`../codex` 本身一个字节都不动（K1）。补丁打不上就直接失败并说是哪一个。
打完还**按内容核对**补丁涉及的每个文件都变了：`build/.kernel-src` 在 evowork 仓库里面，`git apply` 在仓库子目录里
会把补丁路径当成相对仓库根、**静默跳过**当前目录之外的文件且退出码为 0 —— 2026-10-01 第一次编 P6 就这样编出了
一个记着「打了补丁」的原样内核，是 E2E 的 P6 用例抓到的。现在 `git apply` 带 `GIT_CEILING_DIRECTORIES` 跑。
内核提交与补丁都没变时不重新导出，第二次起是增量编译。

`KERNEL_PROVENANCE.json` 记着内核提交、每个补丁的哈希与二进制哈希。**打包前置检查、Playwright 夹具、
`desktop-skills-e2e` 与 `verify-agent-loop` 都会核对它**（`scripts/kernel-provenance.mjs`）：
没有这个文件、二进制被换过、或补丁改了没重编，都直接报错 —— 在不发货的内核上判出来的红绿不算数。

实测（Apple M1 8 核，`../codex` @ `d583e73c4d`，2026-10-01）：

- `--check` 几秒。
- release 冷编约 **75 分钟**：第一次跑到 30 分钟被工具的默认超时掐掉，续跑（依赖已在缓存里）又用了 44 分钟。
- 补丁改了之后重编（依赖都在缓存里，只重编 `codex-shell-command`、`codex-core` 及其下游）：**54 分钟**
  （其间并行跑过一次 `pnpm run check`）。`codex-core` 一个 crate 就超过 35 分钟，而 P6 改的正是它 ——
  **每改一次补丁都要再付这三刻钟到一小时**。放后台跑时把超时设够。
- 产物约 232 MB，与不打补丁的上游 release 构建一样大（上游 release profile 带 line-tables 调试信息、不 strip）。

### 2.1 只构建我们需要的那一个（摸协议 / 调内核用）

```bash
cd ../codex/codex-rs
cargo build -p codex-app-server              # 开发用
cargo build -p codex-app-server --release    # 分发用
```

产物：`target/{debug,release}/codex-app-server`。**debug 构建出来的二进制约 1.1 GB**
（带完整调试信息，属正常），`target/` 总计约 7.7 GB。

**只构建这一个 crate**，不要 `cargo build --workspace`：内核工作区有 200+ 个 crate，
而 EvoWork 只对话 app-server 这一个进程（K2）。全量构建会多花几十分钟，且构建出的
TUI / CLI 我们一个都不用。

首次构建会拉几百个依赖并编译，**耗时以小时计**：本机（多核容器）实测约 40 分钟，
其间 `target/` 一路涨到 7.7 GB。留足时间与磁盘（**准备 10 GB 以上**），
别在 CI 里给它设 30 分钟超时。增量构建通常在一分钟内。

在没有改内核的场景下，这一整节都可以跳过 —— 见 §2.3。

### 2.1.1 验证它能用

```bash
./target/debug/codex-app-server --help      # 能打出用法就说明构建没问题
```

再验一次真正重要的那条 —— **K2 边界**：给它一行 `initialize` 请求，看它回什么。
注意 **stdin 要保持打开**：管道一关它就退出，你会看到"没有响应"而误以为握手失败。

```bash
node -e '
const {spawn}=require("node:child_process");
const p=spawn("./target/debug/codex-app-server",[],{
  env:{...process.env, CODEX_HOME:"/tmp/probe-home"}, stdio:["pipe","pipe","ignore"]});
p.stdout.on("data",d=>{console.log(String(d)); p.kill(); process.exit(0);});
p.stdin.write(JSON.stringify({jsonrpc:"2.0",id:1,method:"initialize",
  params:{clientInfo:{name:"evowork-probe",title:"EvoWork",version:"0.0.0"},
          capabilities:{experimentalApi:true}}})+"\n");
setTimeout(()=>{console.log("超时"); p.kill(); process.exit(1);}, 20000);'
```

实测返回：

```json
{"id":1,"result":{"userAgent":"evowork-probe/0.0.0 (...)","codexHome":"/tmp/probe-home",
                  "platformFamily":"unix","platformOs":"linux"}}
```

`codexHome` 回显的是我们给的 `CODEX_HOME` —— 这正是桌面壳把内核家目录指到
`~/.evowork/kernel/` 的机制（K5：只改对外可见字符串，内部环境变量名不动）。

### 2.2 摸协议行为（改适配层之前建议先跑）

```bash
cd ../codex
just app-server-test-client   # 交互式 JSON-RPC 客户端
just codex                    # TUI，看内核原生行为
```

改 `services/kernel-adapter` 之前用它确认协议的实际形状 —— F17/F18/F19 都是这样发现的
（见 [详细设计集 §4](design/README.md)）。

### 2.3 不自己构建内核

打包时内核二进制随包分发（`build/kernel/<平台>-<架构>/`，见
[electron-builder.yml](../build/electron-builder.yml) 的 `extraResources`）。
开发时如果不改内核，可以把一份 **`build-kernel.mjs` 编出来的**二进制连同它的
`KERNEL_PROVENANCE.json` 放到那里，跳过整个 §2。只拷二进制不行：没有来源文件，打包与 E2E 都会拒绝它（§2.0）。

---

## 3. 构建 evowork

```bash
pnpm install        # pnpm 10 默认拦 install script，electron 已在 onlyBuiltDependencies 里
pnpm run check      # 格式 · lint · 类型（含测试）· 测试 · K1 补丁预算 · 协议形状 · 许可清单（要 ../codex 在位）
pnpm run build      # 见下
```

`pnpm run build` 有四步，顺序是刻意的（见 [scripts/build.mjs](../scripts/build.mjs) 的头注释）。在 macOS 上，四步之前还会先跑 `scripts/build-computer-use.mjs` 装配电脑操控 Helper（见文末「Computer Use 构建状态」）：

| 步 | 做什么 | 漏了会怎样 |
| --- | --- | --- |
| ① `tsc --build` | 编译所有包，产出 JS 与声明文件 | — |
| ② 复制入口 | `electron-entry.mjs` → dist | 打包出的应用**没有入口** |
| ③ esbuild 打单文件 | 网关、identity、主进程、preload，hook 插件目录里的策略包 `vendor/policy.mjs`，浏览器连接器的 `vendor/policy.mjs`，电脑操控 MCP `vendor/server.mjs`；策略包打完拷到空目录里单独 import 一次，浏览器 / 图片 / 会话通信 MCP 也拷到独立目录里试启动，任一失败就失败；最后把 `office.py` / `ocr.py` / `library.py` 拷到 `apps/desktop/dist/main/` | 见下；策略包装错 = 打包后的应用里**策略静默失效**（hook 找不到实现会放行） |
| ④ vite 打包渲染层 | — | — |

### GitHub Actions 双平台编译

推送到 `ui_based_codex` 或向它提交 PR 时，[Desktop build](../.github/workflows/desktop-build.yml)
在 macOS 26（Intel x64）和 Windows（x64）上分别执行 `pnpm install --frozen-lockfile` 和 `pnpm run build`。
两个平台并行执行，任一平台失败不会取消另一平台。原有 Linux CI 独立运行。新提交排队时保留正在构建的任务。

编译后会上传源码构建产物，再执行 §5.4 的安装包流程。首次构建从固定的 Codex 提交编译带补丁的内核，
按系统、架构、提交、内核构建脚本和补丁缓存成品。后续打包仍校验内核来源记录、办公运行时和 FFmpeg。
CI 使用平台对应的 Python 3.12 预取 wheel，随包解释器仍按运行时清单下载并验收。

登录 GitHub，打开 **Actions → Desktop build → 对应运行记录 → Artifacts**，直接下载安装包。
macOS Intel 选 `.dmg`，Windows x64 选 `.exe`。同页 `.tar.gz` 是编译中间产物。文件保留 7 天。
此流程不使用正式签名证书，文件名包含 `unsigned`，系统可能拦截或提示未知发布者。
不会创建 GitHub Release，也不会向更新服务器发布。

### 3.1 为什么第 ③ 步必须存在

**策略包（2026-10-01 订正）**：之前第 ② 步把 `services/policy/dist/index.js` 原样拷进 hook 目录。那个文件
只有一串 `export * from './audit.js'`，vendor 目录里没有那些文件，import 必然失败，运行器退回仓库里的
`services/policy/dist`。开发与 E2E 有那个路径，所以一直是绿的；打包后的应用里没有（`extraResources` 只带 `plugins/`），
**四个策略 hook（含凭据硬拦截）在发出去的应用里全部静默放行**。是给 apply_patch 加规则时发现的：新规则编进去了，
vendor 文件里却搜不到。现在策略包与其他入口一样打成单文件，并在构建时单独加载验证。


workspace 包的 `exports` 指向 **TS 源码**（`./src/index.ts`），这让 vitest 与 tsc 直接吃源码，
开发期是对的。但 `node services/gateway/dist/main.js` 会顺着同一个 exports 去加载 `.ts` 然后炸掉 ——
**这是实测踩到的**，报错是 `ERR_MODULE_NOT_FOUND: .../src/fields.js`，跟真正的原因看不出关系。

打成单文件顺带解决了部署侧两件事：网关不用把 pnpm 的 `node_modules` 结构搬到服务器上；
Electron 主进程不再依赖 workspace 链接（electron-builder 打包 pnpm workspace 一直是个麻烦）。

### 3.2 产物

```
dist/gateway/main.js                            网关，单文件，可直接 node 运行
dist/identity/main.js                           账号服务，单文件（§5.2.1）
apps/desktop/dist/renderer/                     渲染层（vite，含代码分割）
apps/desktop/dist/main/electron-entry.mjs       Electron 入口
apps/desktop/dist/main/bootstrap.bundle.js      主进程，单文件
apps/desktop/dist/main/{office,ocr,library}.py  解析脚本（随主进程带走）
apps/desktop/dist/preload/index.bundle.cjs      preload，单文件（CJS：窗口开着 sandbox）
plugins/hooks/evowork-policy/vendor/policy.mjs  策略包
plugins/connectors/browser/vendor/policy.mjs    浏览器连接器的动作策略
plugins/connectors/computer-use/vendor/server.mjs  电脑操控 MCP
```

`dist/` 与 `vendor/` 都已 gitignore —— 它们是产物。

### 3.2.1 构建前先确认树是干净的

```bash
git status --short        # 非空就别构建要拿去部署的产物
```

`dist/` 是**全仓共用的一个目录**，而产物的**时间戳看不出它是从哪个源码状态出来的**。
多个人（或多个会话）同时在一棵树上工作时，`pnpm run build` 会把别人还没提交的在制品
一起打进 `dist/`，而部署流程是从 `dist/` 取文件的 —— 两件事各自都对，合起来就会把
半成品送上线。

**2026-09-26 真的发生过**：一次为了验打包产物而跑的 `pnpm run build`
（它会把所有 service 一起构建）覆盖了 `dist/identity/main.js`，而当时树上有另一个人
未提交的改动。那份产物没有被部署，但事后确认"它到底是不是那一版"花掉的时间，
远超过一句 `git status`。

要么构建前确认树干净，要么从独立的 `git worktree` 构建。线上那份产物**从哪来**，
建议在服务器上落一份 `PROVENANCE`：commit、构建时树是否干净、验证方法、已知缺口。

### 3.3 完整办公运行时（随应用分发，08 §4）

正式 DMG/ZIP 内的 `.app` 携带完整 Python、已安装的办公依赖与静态中文字体。
首次启动先加载主界面，服务握手期间显示准备提示；办公组件直接使用
`Resources/office/runtime/` 的解释器，不复制到用户数据目录、不运行 pip、不下载依赖。
后台以单个 Python 进程验证模块/版本/字体并预热 `EVOWORK_HOME/cache/matplotlib/`（默认 `~/.evowork/cache/matplotlib/`）；会话内复用结果。
设置展示正在验证/可用/失败，可重新验证；资源损坏须重新安装应用。升级应用即使用新随包运行时，旧版用户目录的副本不优先使用。
管理员仍可用 `EVOWORK_OFFICE_PYTHON` 指定解释器。探针、内核技能、预览与资料库解析统一选择同一解释器，用户数据不写入 `.app`。

macOS 和 Windows 上运行 `pnpm run package` 时，若目标架构与当前 Node 一致，打包脚本会先验收对应的 `build/office/mac-<arch>/runtime/` 或 `build/office/win-<arch>/runtime/`。验收通过直接复用。缺少成品、依赖清单变化或模块、字体校验失败时，脚本自动重建一次，重新验收通过后再打包。构建机默认联网下载依赖，可设置 `EVOWORK_OFFICE_BUNDLE` 指向目标架构的离线包。`--dry-run` 仅检查，不下载或重建。

Linux 仍需提前准备成品。以下手动构建方式适用于所有平台，请在目标架构上任选一种。

```bash
node scripts/build-office-runtime.mjs
# 构建机也可使用旧式离线解释器 + wheels 作为输入
node scripts/build-office-runtime.mjs --bundle /path/to/office-bundle
# 或复用清单一致的完整运行时（仍会复制到新位置后真实验收）
node scripts/build-office-runtime.mjs --from-runtime /path/to/installed/office
```

应用构建与打包命令如下。

```bash
pnpm run build
pnpm run package
node scripts/verify-packaged-app.mjs
```

输出为 `build/office/<os>-<arch>/runtime/`，包含 `.evowork-runtime.json`、
`.evowork-bundle.json` 与全部传递依赖的 `installed-packages.json`。
构建时完成字体静态实例化；最终路径再次验收 Python/平台/包版本、模块和字体，拒绝树外或绝对符号链接。
`--arch` 必须与构建机的 Node 架构相同；x64 成品需由 x64 构建环境单独生成并执行验证。
打包前验收失败会阻止出包，不能只在 arm64 机器上下载 x64 wheels 后跳过运行验证。

`extraResources` 将该目录放到 `Resources/office/runtime/`，用户拖动应用时一起带走。
随包目录缺失/损坏/版本或架构不符会明确提示重新安装 EvoWork，不联网补装。
打包后冒烟使用实际 `.app` 资源向全新临时目录部署，并拒绝下载和 pip/字体处理调用。
基础包压缩预算 400 MiB，办公目录安装后预算 350 MiB，分别测量 DMG/ZIP 与目录体积。

`python-build-standalone` 的自包含 `install_only` 仍是解释器来源，禁止直接拷贝开发机 `.venv`。
`scripts/build-office-bundle.mjs` 与 `EVOWORK_OFFICE_BUNDLE` 保留为构建/显式开发安装兼容路径；
正式应用始终使用随包成品，无需用户配置离线包变量。OCR 继续使用独立管理员离线发行包。

---

## 4. 开发时怎么跑

### 4.1 网关（本机）

```bash
DEEPSEEK_API_KEY=sk-... \
MOONSHOT_API_KEY=sk-... \
ZHIPU_API_KEY=... \
EVOWORK_GATEWAY_TOKENS=local-dev-token \
PORT=8787 \
node dist/gateway/main.js
```

**端口要与内核 `config.toml` 的 `base_url` 一致**（模板里是 `127.0.0.1:8787`）。
桌面 App 的模型下拉也读这个地址 —— 它是从同一个 `config.toml` 里取的，
所以只要改一处，内核与下拉会一起跟着走（见 `main/model-catalog.ts`）。

> **本机网关常驻**（2026-09-08 / D11）：内核 `base_url` 恒为 loopback。
> `~/.evowork/app.toml` 的 `mode` 描述的是默认模型的上游在哪，不是"起不起本机网关"。
> 老装机没有那个文件时，App 会按 `base_url` 反推**一次**并写回 `app.toml`，
> 随后把内核 URL 改回 loopback。

密钥多了之后放一个只有自己能读的文件更省事（**在仓库之外**）：

```bash
umask 177 && cat > ~/.evowork/gateway.env <<'EOF'
DEEPSEEK_API_KEY=sk-...
MOONSHOT_API_KEY=sk-...
ZHIPU_API_KEY=...
EOF
```

**这个文件已经退役**（2026-09-08 / M10a）—— 它现在只用于两件事：

| 场景 | 行为 |
| --- | --- |
| **手工单独起网关**（就是上面那条命令） | 仍然要自己 `set -a && . ~/.evowork/gateway.env`。网关只从进程环境读密钥，它不读任何配置文件（Q14 / K6） |
| **桌面 App 首次启动** | 把里面的密钥**导入系统钥匙串**，然后把文件改名成 `gateway.env.migrated`（不删 —— 本文一直让人手写它，静默删掉会让照文档操作的人困惑） |

**新装机器不需要这个文件**：在应用内「设置 → 模型」填密钥即可，
它进 `~/.evowork/secrets.bin`（密文，由 macOS Keychain / Windows DPAPI / Linux libsecret 托管，Q34=A）。

**例外**：这台机器上没有可用的系统钥匙串时（常见于没装 keyring 的 Linux），
密钥库不可用 —— 此时 App **不迁移、不改名、继续读这个文件**，并在设置页
明确让用户二选一（以 600 明文保存 / 每次启动手填）。**不静默写明文**。

验证（**列出来的就是"现在真的能选的"**）：

```bash
curl -H "authorization: Bearer local-dev-token" http://127.0.0.1:8787/v1/evowork/models
```

配了几家就只应该出现几家：只配 DeepSeek 时不该看到 Kimi 与 GLM。
2026-09-06 这里曾经**不成立**（没配密钥的厂商被原样加回来，且每条重复一次），
修法与回归测试见 `services/gateway/src/main.ts` 的 `availableModelRegistry`。

**至少要有一家厂商的密钥，且至少要有一个访问 token**，否则网关**拒绝启动**并说明原因 ——
起一个"看起来正常但每次请求都失败"的网关，会让排查从"没配密钥"变成"模型为什么总报错"。

### 4.2 桌面 App

```bash
# 终端 1：渲染层热更新
pnpm --filter @evowork/desktop run dev

# 终端 2：Electron 主进程
EVOWORK_DEV=1 \
EVOWORK_GATEWAY_TOKEN=local-dev-token \
./node_modules/.bin/electron apps/desktop/dist/main/electron-entry.mjs
```

`EVOWORK_DEV=1` 让入口去连 vite dev server，并用 `../codex/codex-rs/target/debug/codex-app-server`
作为内核（见 [electron-entry.mjs](../apps/desktop/src/main/electron-entry.mjs)）。
**那是上游的原样构建，没有 `patches/evowork/` 的补丁**（§2.0）：要在开发模式下看 P6 这类行为，
设 `EVOWORK_APP_SERVER=$PWD/build/kernel/mac-arm64/codex-app-server`。
没有 debug 构建时可以用 `EVOWORK_APP_SERVER=<路径>` 指向任意一个内核二进制 ——
少了它唯一的症状是启动失败，与"代码写错了"区分不开。

#### 网关访问令牌怎么给到桌面 App

内核按 `config.toml` 的 `env_key` 从**它自己的进程环境**里取令牌，而
**从访达双击启动的应用不继承任何 shell 环境变量** —— 所以宿主必须显式传。
两个来源，按顺序；拓扑 A（本机网关）两个都没有时**宿主会自己签一个**写进文件，
用户不需要知道有令牌这么回事：

```bash
# ① 环境变量（开发时从终端起、企业用 launchd 注入）
EVOWORK_GATEWAY_TOKEN=local-dev-token ./node_modules/.bin/electron …

# ② 文件（**已退役**：M10a 起首次启动会把它导入钥匙串并改名成 .migrated）
printf 'local-dev-token\n' > ~/.evowork/gateway-token && chmod 600 ~/.evowork/gateway-token
```

正式机制是**密钥库**（M10a / Q34=A）：`local` 拓扑下 App 自己签一个令牌存进钥匙串，
用户不需要知道有这么回事。上面这两条只在开发与企业注入时用。

这个值要与网关的 `EVOWORK_GATEWAY_TOKENS` 里的某一个**逐字相同**（宿主拉起本机网关时会把同一个值传进去）。

#### 模型下拉读的是哪个地址

同一个令牌，地址取自**内核的 `~/.evowork/kernel/config.toml`** 里
`[model_providers.evowork]` 段的 `base_url` —— 与内核发请求用的是同一个值，
所以改私有网关只改这一处。开发时要临时指到别的端口用 `EVOWORK_GATEWAY_URL`：

```bash
EVOWORK_GATEWAY_URL=http://127.0.0.1:8791/v1 ./node_modules/.bin/electron …
```

下拉里列出的是网关**真的配了密钥**的那些模型（F24）。网关没起时下拉是空的，
Composer 顶部给一条 danger 提示并**禁用发送** —— 03 §8：模型不可用要在发送之前就说。

> **明文文件只剩开发与企业注入两种用法。** 正式机制已落地：M10a 用 Electron `safeStorage`
> 存进系统钥匙串 + 设置页录入（见上文「正式机制是密钥库」）；登录后 hosted 模型经 identity
> 签发的 access JWT 转发（M10b）。见 [status.md](status.md)。

> **以 root 运行时** Electron 需要 `--no-sandbox`，否则直接 `FATAL ... Running as root is not supported`。
> 这是容器/CI 里的常见情况；正常桌面环境不需要它，**也不该加**。

---

## 5. 部署

Q1=A（纯本地桌面应用，见 D9）决定了部署面很小：**服务端必须部署的只有网关一个组件**，
而它甚至不一定在服务器上 —— [config.toml.template](../config/config.toml.template) 里
`base_url` 的默认值就是 `http://127.0.0.1:8787/v1`。

### 5.1 需要几台服务器

先回答"除了用户的工作机还要什么"这个问题，再看每个组件怎么装。

| 拓扑 | 服务端 | 适用 | 代价 |
| --- | --- | --- | --- |
| **A · 零服务器** | 无。网关作为本机进程随桌面 App 起，监听 `127.0.0.1` | 个人 · 试点 · 完全离网的私有环境 | **厂商 API key 落在用户机器上**，没有集中计量与配额 —— Q14 选"云端托管为主"正是为了托管密钥 |
| **B · 一台服务器 + 一个静态桶** | 网关（§5.2）· 静态文件源（§5.3） | 团队 · 生产的最小面。**推荐的起点** | 要管 TLS 与 token 发放；配额仍是静态 token 粒度 |
| **C · 完整企业形态** | B + identity · 分享托管 · 私有源索引 · 策略包下发 | 多租户 · 企业合规 | identity、分享托管、签名策略包已实现；企业私有源索引仍未决策（Q44，§5.6） |

**为什么网关省不掉**：内核只认 Responses API —— `wire_api = "chat"` 已被上游移除
（`model-provider-info/src/lib.rs:57`，2026-09-05 在签出 `728cb12fe5` 上核对），
而 DeepSeek / Kimi / GLM 都只说 Chat。**不存在"让内核直连厂商"这条路** ——
可选的是网关的位置，不是它的存在。

用户机器上跑的是执行面的**全部**：agent 循环、沙箱、文档解析、定时调度、产物索引、
策略与审计，没有一样在服务端（进程图见 [architecture.md §1](architecture.md)）。
全仓库非测试代码里的出网调用点（2026-10-20 按 `fetch(` 重新清点；早先这里只有前两行）：

| 出网点 | 谁在发 | 什么时候 |
| --- | --- | --- |
| [providers/registry.ts:179](../services/gateway/src/providers/registry.ts) | **网关** | 每次模型调用；运维日志仅记元数据（Q14） |
| [artifacts/src/upload.ts:85](../services/artifacts/src/upload.ts) | 桌面 App → 分享托管 | 仅在逐次授权的分享上传 / 撤销时（`service-host.ts` 组装，§5.6） |
| [gateway/src/forward.ts](../services/gateway/src/forward.ts) · [images.ts](../services/gateway/src/images.ts) | 网关 | hosted 模型转发到 identity；AI 图片请求到服务商 |
| [account.ts](../apps/desktop/src/main/account.ts) · [policy-pack.ts](../apps/desktop/src/main/policy-pack.ts) | 桌面 App → identity | 登录后：账号、设备、JWKS 与签名策略包 |
| [update-check.ts](../apps/desktop/src/main/update-check.ts) | 桌面 App → 更新源 | 检查 / 下载更新（§5.3.1） |
| [hub-client](../services/hub-client/src/node.ts) | 桌面 App → 插件 Hub | 刷新索引、下载内容包（§5.3.2） |
| [runtime-installer/src/download.ts](../services/runtime-installer/src/download.ts) | 构建/显式开发安装 → GitHub / 清华 PyPI 镜像 | 只用于准备办公成品（§3.3）；正式应用直接使用随包运行时，不调用下载器 |
| [identity/src/http.ts](../services/identity/src/http.ts) | identity | 转发 hosted 模型调用；管理端探测上游模型目录 |

另有随包的浏览器 MCP 驱动本机 Chrome 访问网页（连接器被信任后按 origin 逐次授权），不经上面任何一处。

### 5.2 网关（唯一必须的服务端组件）

产物是一个文件，运行时只需要 Node ≥ 22：

```bash
scp dist/gateway/main.js server:/opt/evowork/
```

| 环境变量 | 必填 | 说明 |
| --- | --- | --- |
| `EVOWORK_GATEWAY_TOKENS` | **是** | 逗号分隔的访问 token。空则拒绝启动 |
| `DEEPSEEK_API_KEY` / `MOONSHOT_API_KEY` / `ZHIPU_API_KEY` | **至少一个** | 一家都没有则拒绝启动 |
| `PRIVATE_MODEL_API_KEY` + `PRIVATE_MODEL_BASE_URL` | 否 | 私有 endpoint（Q29 保留的配置项） |
| `*_BASE_URL` | 否 | 覆盖各家默认地址（私有部署 / 代理） |
| `PORT` / `HOST` | 否 | 默认 `8787` / **`127.0.0.1`** |
| `LOG_LEVEL` | 否 | 默认 `info` |

**密钥只从环境变量读，不写进配置文件**（K4 / Q14）。两个拒绝启动的条件见 §4.1 ——
起一个"看起来正常但每次请求都失败"的网关，会让排查从"没配密钥"变成"模型为什么总报错"。

三条只在"放到服务器上"时才会遇到的（前两条是代码事实，不是建议）：

| 事实 | 出处 | 部署时怎么办 |
| --- | --- | --- |
| **默认只监听 `127.0.0.1`** | [main.ts](../services/gateway/src/main.ts) 的 `HOST` 默认值 | 显式设 `HOST=0.0.0.0`。忘了的表现是"服务起来了但从外面连不上" |
| **是明文 HTTP，没有 TLS** | [server.ts](../services/gateway/src/server.ts) 用 `node:http`，全仓库没有 `createSecureServer` | 证书由反向代理终止。**这一段没实测过**（§7） |
| **无状态**：不写盘、无数据库、无会话亲和 | 同上；`server.ts` 里没有任何持久化 | LB 后面水平扩展不需要共享存储。**长压测没做**（status.md 的 M1 剩余项） |

systemd 单元示例（**本机没以服务方式跑过**，见 §7）：

```ini
[Service]
ExecStart=/usr/bin/node /opt/evowork/main.js
EnvironmentFile=/etc/evowork/gateway.env
Restart=always
DynamicUser=yes
# 网关不需要写盘：本示例使用只读文件系统
ReadOnlyPaths=/
PrivateTmp=yes
```

#### Q14 的可审计手段

网关运维日志排除 prompt 与响应体。`@evowork/logging` 没有接受自由字符串的
日志入口，未注册的字段会被静默丢掉，测试里还有 8 字滑窗的泄露检测。
运维侧要验证这件事，看两处：`packages/logging` 的字段注册表、
`services/gateway/test/pipeline.test.ts` 的 Q14 组。

### 5.2.1 账号页与账号服务（`apps/web` + `services/identity`）

> **这一节的命令不是本文作者跑的。** 2026-09-26 由做部署的那一轮在一台 Ubuntu 24.04 上
> 实测执行过，本文照录；本文作者没有重跑（见 §7）。其余各节仍遵守「每条都跑过」。

Q1=A 之下这两件仍在云端（D9 四条职责里的第一条）。

```bash
# SPA。默认走页面同源；显式 VITE_IDENTITY_ORIGIN 在构建期编进包里
VITE_IDENTITY_ORIGIN=http://<host> pnpm --filter @evowork/web build
rsync -az --delete apps/web/dist/ root@<host>:/opt/evowork/web/

# 账号服务。单文件，node 直接跑
./node_modules/.bin/esbuild services/identity/src/main.ts --bundle \
  --outfile=dist/identity/main.js --platform=node --format=esm --target=node22 --external:electron
scp dist/identity/main.js root@<host>:/opt/evowork/identity/main.js
```

identity 监听 `127.0.0.1:8788`，**不对外**；SPA 与 `/v1/*` 由同一个 vhost 从 80 端口出去，
因此不需要 CORS。必配的环境变量以 [`services/identity/README.md`](../services/identity/README.md)
为准（那里也是它当前已知缺口的真源 —— 这一节不复制一份，复制的那份一定会先过期）。
一条例外值得写在这里：**`EVOWORK_IDENTITY_DB` 不设就是 `:memory:`**，
签发私钥与策略包重启即丢，生产必须给文件路径。

反向代理上有三处**漏了就会静默出错**：

| 配置 | 漏了之后长什么样 |
| --- | --- |
| SPA 回落要排除 `/v1/` `/healthz` `/.well-known/` | 接口返回一段 HTML 而不是 JSON。前端报「请求失败」，而**服务端日志干干净净** |
| `*.html` 必须 `no-cache, must-revalidate` | 重新部署后用户仍加载旧壳，**没有任何报错**。实测踩到过：被换掉的那张默认页没带 `Cache-Control`，浏览器按启发式缓存了它，用户看到的一直是旧页面 |
| `/assets/*` 可以 `immutable` 长缓存 | 文件名带内容哈希，改了必换名，所以这条是安全的 |

**2026-10-31：SMTP 已接入**。真实发信配置见 `services/identity/README.md`，只保存在服务端环境。
注册、验证重发、密码重置及邀请等待投递服务接受；失败返回 503。只有显式选择 `EVOWORK_MAIL_TRANSPORT=log`
的开发环境才写验证链接到 stderr。当前虚拟机使用 QQ SMTP 465 TLS，Web 与 API 同源走 HTTPS。
桌面随包 `config/account.json` 配置同一地址，访达启动不再依赖 shell 环境变量。

#### 2026-10-31：迁移及 HTTPS 实测

当前账号与分享入口为 **`https://account.nucleant.cn`**，服务器 **43.143.248.70**。
部署目录 `/opt/evowork-web`，静态页在 `dist/`；identity 与 share 分别监听
`127.0.0.1:8788` / `127.0.0.1:8790`，由 systemd 管理。
数据库保存在 `/var/lib/evowork-web` / `/var/lib/evowork-share`，服务端环境在
`/etc/evowork-web.env` / `/etc/evowork-share.env`（root 0600）。迁移保留原数据库和签发密钥。

Apache 配置源为 [`build/account-apache.conf`](../build/account-apache.conf)，安装为
`/etc/apache2/sites-available/zz-account.nucleant.cn.conf`，保持更新站点作为默认 TLS vhost。
80 端口保留 `/.well-known/acme-challenge/`，其余请求 308 跳 HTTPS；443 支持 TLS 1.2/1.3。
新 IP 的 8000 端口使用 [`build/account-legacy-http.conf`](../build/account-legacy-http.conf)；
旧 IP `119.3.221.92:8000` 也直接 308 到域名。旧机器账号后端保持停止，数据保留。

`EVOWORK_WEB_ORIGIN`、`EVOWORK_PUBLIC_ORIGIN` 和 share 的 `EVOWORK_SHARE_ORIGIN`
均设为新 HTTPS 地址；验证/重置邮件和分享返回地址使用域名。HTTPS 配置下浏览器会话
Cookie 增加 `Secure`，保留 `HttpOnly` / `SameSite=Lax`。桌面 PKCE 回调仍为本机 loopback HTTP。

证书使用服务器既有 Certbot 和 `/var/www/acme` webroot 签发：

```bash
certbot certonly --webroot -w /var/www/acme --cert-name account.nucleant.cn -d account.nucleant.cn --non-interactive --keep-until-expiring
certbot renew --cert-name account.nucleant.cn --dry-run --run-deploy-hooks
```

证书路径 `/etc/letsencrypt/live/account.nucleant.cn/`，`certbot.timer` 已启用。
部署 hook `/etc/letsencrypt/renewal-hooks/deploy/50-evowork-account-apache` 仅在该证书续期后
执行 Apache `configtest` 和 reload；模拟续期及 hook 已成功执行。
TLS 切换前已先跑新 IP 的真实邮件/桌面账号旅程，切换后验证记录见
[迁移与 HTTPS 验收](verification/2026-10-31-account-https.md)。本节上面的历史部署命令不等于当前目录布局。

### 5.3 两个静态文件源（不是应用服务器）

| 源 | 谁要它 | 状态 |
| --- | --- | --- |
| 自动更新 | [electron-builder.yml](../build/electron-builder.yml) 的 `publish: generic` → `https://update.nucleant.cn/${channel}` | **已上线，2026-10-08 发出第一版 `0.0.5`**（未签名 dmg / zip，`latest/`）。仓库随后打了 `v0.0.6` tag（2026-10-13，`package.json` 现为 0.0.6），但本文与 status.md 都没有它上传到更新源的记录。边界见总纲 Q46（§10.1.8）与 D9 的 K6 登记；没有证书时能做什么，见[在线升级提案](superpowers/specs/2026-10-02-online-update-design.md) |
| 办公运行时 / OCR 扩展 | 08 §4 的分档运行时 | `office` 完整成品随应用分发，构建时安装验收；用户部署零网络、零 pip（§3.3）。`ocr` 仍从管理员离线包安装（`EVOWORK_OCR_BUNDLE` + `EVOWORK_OCR_BUNDLE_DIGEST`），默认构建没有可用 OCR 发行包 |

若将来要把办公扩展改成自托管，这是 B 拓扑里唯一可能要再加一个桶的地方 —— 两个源可以是同一个桶的两个前缀。

#### 5.3.0 服务器（2026-10-07 起：43.143.248.70）

更新源与 Hub 在同一台机器上：**43.143.248.70**（腾讯云，Ubuntu 26.04，root 免密 ssh）。2026-10-31 起同机还部署账号与分享服务（§5.2.1）。
2026-10-07 机主把 `update` / `hub` 两条 A 记录从 115.190.115.161 改到这里（那台在火山引擎上，被未备案拦截挡住，见本节末），
同日在这台空机器上从零搭起。**下面每条都在它上面实际跑过**；服务器上的完整记录在 `/opt/evowork/PROVENANCE`。

| 端口 | 谁在听 | 外网 |
| --- | --- | --- |
| 80 | Apache：默认站点 `000-catchall`（一律 404，不露 Ubuntu 默认页）；两个域名只做 ACME 验证，其余 301 到 `https://<域名>/` | 通 |
| 443 | Apache：`update.nucleant.cn`（**默认站点**：不带 SNI / 按 IP 落到这里）· `hub.nucleant.cn` | 通 |
| 9000 | MinIO，只听 `127.0.0.1` / `::1` | — |

ufw 没开，**防火墙只有云安全组**。**不再用 9443**：旧机器上用它是权宜之计；用 `:9443` 的版本一个都没发出去过，
所以 2026-10-07 App（更新源、Hub）与发布脚本都改成了默认端口，新机器的安全组也没放行 9443。

```bash
# ① 装包。非交互时让 needrestart 只列不重启
tar czf /root/apache2-backup-20261007-pristine.tgz /etc/apache2
DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get install -y apache2 certbot

# ② 先只开 80（站点文件里先只有 <VirtualHost *:80>），签证书；两个域名共用 webroot
mkdir -p /var/www/acme/.well-known/acme-challenge /var/www/empty /opt/evowork/updates/latest/signatures
a2enmod rewrite && a2dissite 000-default && a2ensite 000-catchall update.nucleant.cn zz-hub.nucleant.cn
apache2ctl configtest && systemctl reload apache2
for d in update hub; do
  certbot certonly --webroot -w /var/www/acme -d $d.nucleant.cn --agree-tos \
    --register-unsafely-without-email --non-interactive --deploy-hook "systemctl reload apache2"
done

# ③ 证书到手后把站点文件换成完整版（加上 <VirtualHost *:443>），再开 HTTPS。443 的 Listen 用 ports.conf 自带的那条
a2enmod ssl headers proxy proxy_http
apache2ctl configtest && systemctl restart apache2
apache2ctl -S   # 80 的默认是 catchall.invalid；443 的默认是 update.nucleant.cn
```

证书：Let's Encrypt，两张都到 **2027-01-05**，`certbot.timer` 自动续期，续完平滑重载 Apache。

**漏了不报错、但会出事**的几处（第一条是在旧机器上踩出来的，照搬过来）：

| 地方 | 漏了会怎样 |
| --- | --- |
| Hub 的站点文件叫 `zz-hub.nucleant.cn.conf` | `sites-enabled` 按名字排序，`hub` 排在 `update` 前面就会**抢走 443 的默认站点**：不带 SNI、按 IP 访问的流量落到 Hub 的反代上 |
| 证书签下来之前，站点文件里不能有 443 段 | `SSLCertificateFile` 指向不存在的文件，`configtest` 直接失败。所以分两步；**不要**用 `<IfFile>` 包起来省事 —— 那样证书没了只是 HTTPS 静默消失 |

**本机代理的坑**：这台发版机走 fake-ip 代理，A 记录改完后一段时间内它解析到的仍是旧机器（两个域名过期的时间还不一样）。
验证时用 `curl --resolve update.nucleant.cn:443:43.143.248.70` 绕开本机 DNS。

#### 5.3.1 更新源 `https://update.nucleant.cn/`

**地址 2026-10-07 从 `https://update.nucleant.cn:9443/` 改成默认端口**（`electron-builder.yml` 的 `publish.url` 与 `update-check.ts` 的 `DEFAULT_UPDATE_FEED`，有测试核对两处一致）。

站点 `update.nucleant.cn.conf`：根目录 `/opt/evowork/updates`，`Options None`（不列目录、不跟符号链接）、只放 `GET` / `HEAD`；
`.yml` / `.yaml` 是 `no-cache, must-revalidate`（清单被缓存住，用户就一直看不到新版本，也不报错）；
`.sig` 与安装包（`dmg` `zip` `exe` `blockmap` `AppImage` `deb`）是 `immutable`（签名按清单内容命名、安装包按版本命名）。

外网验收（2026-10-07，从发版机，443）：TLS 链校验通过 · 探针清单 200 + `no-cache, must-revalidate` · 探针签名 200 + `immutable` ·
`/` 与 `/latest/` 403（不列目录）· 缺清单 404 · `PUT` / `DELETE` 405 · HTTP 301 到 HTTPS · 按 IP 访问 80 是 404。探针已删。
**2026-10-08 发出第一版 `0.0.5`**（未签名）：`/opt/evowork/updates/latest/` 里有清单、签名、dmg 与 zip。外网核对见 [status.md](status.md) 同日条目。

发布（发版机上）：

```bash
node scripts/publish-release.mjs --dest root@43.143.248.70:/opt/evowork/updates --kid evowork-update-1 --dry-run
node scripts/publish-release.mjs --dest root@43.143.248.70:/opt/evowork/updates --kid evowork-update-1
```

脚本用 `rsync -rlt`，不用 `-a`：`-a` 会把发版机的 uid 501 带到服务器上（2026-10-02 在旧机器上实传探针时抓到的）。

**更新说明**：客户端在「可以更新」的卡片里显示清单的 `releaseNotes`，**按纯文本、一行一条**（去掉 `- ` 前缀）。
按 electron-builder 的约定，打包时 `build/release-notes.md` 存在就会被写进 `latest-mac.yml`（`releaseInfo.releaseNotesFile` 的默认值）——
**2026-10-08 的 0.0.5 包验过**：`build/release-notes.md` 写进了 `latest-mac.yml` 的 `releaseNotes:`。
清单是签过名的，所以更新说明也在签名范围内。

回滚（只撤更新源）：`a2dissite update.nucleant.cn && apache2ctl configtest && systemctl reload apache2`。
注意它一撤，443 的默认站点就变成 Hub。

#### 5.3.2 插件 Hub `https://hub.nucleant.cn`

设计见 [13 §3 / §4](design/13-plugin-hub.md)。**地址 2026-10-07 从 `https://hub.nucleant.cn:9443` 改成默认端口**：
App 的 `OFFICIAL_HUB_ORIGIN`（`hub-config.ts`，有测试）与 evowork-hub `release.ts` 的默认 `--origin` 一起改的。

```bash
# ① 对象存储：MinIO 单二进制 + systemd。官网 dl.min.io 在国内不可用，用 dl.minio.org.cn 镜像，按它给的 .sha256sum 核对
#    2026-10-07 装的是 minio RELEASE.2025-07-23T15-54-02Z、mc RELEASE.2025-07-21T05-28-08Z
install -m 755 minio.new /usr/local/bin/minio && install -m 755 mc.new /usr/local/bin/minio-mc   # 叫 minio-mc，不和 Midnight Commander 撞名
useradd --system --no-create-home --shell /usr/sbin/nologin minio-user
#   /etc/default/evowork-hub-minio（600）：MINIO_OPTS="--address 127.0.0.1:9000 --console-address 127.0.0.1:9001"，
#     数据在 /var/lib/evowork-hub-minio/data，root 密码 openssl rand 生成
#   /etc/systemd/system/evowork-hub-minio.service：User=minio-user、MemoryMax=1G、ProtectSystem=strict、
#     IPAddressDeny=any + IPAddressAllow=localhost（只和本机说话，也不让它自己出网）
systemctl enable --now evowork-hub-minio

# ② 桶 hub：匿名只能取对象；写入账号 hub-publisher 只有这个桶的读写
minio-mc mb local/hub && minio-mc anonymous set-json anon-getobject-only.json local/hub
minio-mc admin policy create local hub-readwrite hub-readwrite.json
minio-mc admin user add local hub-publisher <secret> && minio-mc admin policy attach local hub-readwrite --user hub-publisher
#   凭据交给发版机的 ~/.evowork-hub-keys/minio-publisher.env（0600）后，服务器上那份 shred 掉
```

站点 `zz-hub.nucleant.cn.conf` 的 443 段：只放 `GET` / `HEAD`、只反代 `/v1/` → `127.0.0.1:9000/hub/v1/`、**带查询串一律 403**（MinIO 把 `?acl`、`?list-type`
这类查询参数当子操作）、剥掉 `Cookie` / `Authorization`、不让存储种 cookie；`index*.json` 是 `no-cache`（有 ETag，没变化回 304），`*.tar.gz` 是 `immutable`。

| 地方 | 漏了会怎样 |
| --- | --- |
| MinIO 自带的 `anonymous set download` **会放开列目录** | 匿名 `GET /hub/` 返回 200 + 全部对象清单。要用只有 `s3:GetObject` 的自定义策略（`set-json`），改完核对列目录是 403 |
| 匿名可写？ | 不可写，但要验：直连 MinIO 的匿名 `PUT` / `DELETE` 是 403、经反代的 `PUT` / `DELETE` / `POST` 也是 403 |

外网验收（2026-10-07，从发版机，443）：TLS 链校验通过 · 探针读 200 · `If-None-Match` 304 ·
`index*.json` 是 `no-cache`、`.tar.gz` 是 `immutable` · 缺索引 404（`release.ts` 靠它判断「线上还没有索引」）·
`PUT` / `DELETE` / `POST` 403 · 列目录 404 · 带查询串 403 · `/v1/` 以外 404（含 `/minio/health/live`、`/hub/…`、`..` 穿越）·
带伪造 `Authorization` 照样 200（说明被剥掉了，否则 MinIO 会拒签名）· HTTP 301 到 HTTPS。
MinIO 直连（服务器本机，匿名）：列桶 403、取对象 200、`PUT` / `DELETE` 403。
写入链路：用 `hub-publisher` 经 ssh 隧道按 `s3put.ts` 的 SigV4 `PUT` 成功、经 HTTPS 取回内容一致；写别的桶 403。探针已删，**桶现在是空的**。

发布（发版机上，evowork-hub 仓库；`release.ts` 的默认 `--ssh` 已改成 `root@43.143.248.70`）：

```bash
pnpm release --dry-run   # 打包、用日常私钥签名、用 App 钉死的公钥验一遍，不上传
pnpm release             # 经 ssh 隧道直连服务器本机的 MinIO（S3 SigV4 PUT）：先内容包，再离线索引，最后在线索引；再从 HTTPS 取回验证
```

- **签名密钥 2026-10-07 整对重新生成**（[13 §4.3 换钥记录](design/13-plugin-hub.md)）：10-03 那把日常私钥连同 `~/.evowork-hub-keys/` 整个目录在发版机上丢了
  （用户目录、临时目录、废纸篓、登录钥匙串都找过），而钉着旧公钥的版本没发布过，所以直接换。现在：
  日常 `~/.evowork-hub-keys/evowork-hub-1.pem`（0600，`release` 的默认 `--key`）；
  备份 `~/.evowork-hub-backup-key/evowork-hub-2.pem`（0600）**待挪到离线位置**，挪走后发版机上不该再有它。
  两把都用 App 钉的公钥做过签名—验签往返；要用备份那把就 `--key <pem> --kid evowork-hub-2`。旧私钥的任何副本都已作废。
- **`evowork.lock` 要先升**：`release` 要求 evowork 签出的 HEAD 与锁里钉的提交**完全一致**（`checkPin(true)`，对不上直接失败），
  而且 `hub-config.ts` 不能有未提交的改动。2026-10-07 锁还钉在 `8d3ab3bf`，比当时的 evowork HEAD 落后，与这次改地址无关也得升。
- 新机器首发会是**序号 1**（线上 404 → 0 + 1）。2026-10-03 在旧机器上也发过一份序号 1 的空索引，但带 Hub 的版本还没发布过，
  没有客户端缓存它，**直接发即可**（2026-10-07 与机主确认）。否则缓存着它的客户端会拒收内容不同的新序号 1（`hub-client` 的「同序号不同内容」）。

回滚（只撤 Hub）：`a2dissite zz-hub.nucleant.cn && systemctl reload apache2 && systemctl disable --now evowork-hub-minio`（数据目录留着）。

**带宽没测**：旧机器从发版机下载只有约 6.5KB/s，新机器还没量过。Hub 的索引只有几 KB，影响不大；
**但更新源的安装包有两百多 MB** —— 要在一台真实客户网络的机器上 `curl -o /dev/null -w '%{speed_download}\n' …` 测一次。

**为什么搬家**（2026-10-03 → 10-07）：旧机器 115.190.115.161 在火山引擎上，`nucleant.cn` 没在那里接入备案，
外网访问这几个域名被云厂商网关拦下（80 端口 302 到 `webblock.volcengine.com`，9443 按 SNI 重置握手）。
机主的处理是把两条 A 记录改到这台腾讯云机器。旧机器上的 `update.nucleant.cn.conf` / `zz-hub.nucleant.cn.conf` 与 MinIO **还在、没动过**
（那台机器上还有账号页、分享页与别人的服务，§5.2.1）。

### 5.4 桌面 App

打包配置在 [build/electron-builder.yml](../build/electron-builder.yml)，驱动是
[scripts/package.mjs](../scripts/package.mjs)。三平台目标：macOS（dmg / zip，Q26 首发）·
Windows（nsis：首次安装提供协议确认、安装目录与快捷方式选择向导，应用内升级传 `--updated --force-run /S` 静默覆盖原目录，见 [build/installer.nsh](../build/installer.nsh)）· Linux（AppImage / deb）。

```bash
# 一次性：打补丁编内核，放到 build/kernel/<os>-<arch>/（§2.0；不要再从 ../codex/target 拷）
node scripts/build-kernel.mjs

pnpm run build      # 先构建桌面应用，macOS 和 Windows 打包时会按需重建办公运行时
pnpm run package    # = node scripts/package.mjs；--dry-run 只跑前置检查
```

产物落在 `dist/release/`。

**目录名用 `mac-arm64` 而不是 `darwin-arm64`**：`${os}` 展开的是 electron-builder 的
`buildConfigurationKey`（`app-builder-lib/out/core.js`：`Platform.MAC = ("mac","mac","darwin")`），
即 **mac / win / linux**。写错了不会报错 —— `extraResources` 会静默拷一个空目录，
应用装上了、一启动找不到内核。`scripts/package.mjs` 因此在打包前先校验这个路径存在且有执行位。

**为什么要 `package.mjs` 而不是直接 `electron-builder --mac dmg`**：
`scripts/package-plan.mjs` 里的四条规则写完之后一个调用方都没有 —— 有测试、但打包时不生效。
这个脚本就是调用方，它接的是：

| 规则 | 做什么 | 直接跑 electron-builder 会怎样 |
| --- | --- | --- |
| `planSigning`（U4） | 缺任一 secret → 整体不签名，`-unsigned` 进**文件名**，并显式 `mac.identity=null` | 静默产出一个名字看起来像正式包的未签名 dmg；或摸到钥匙串里任意一张证书签出一个没打算签的包 |
| `checkTierPlacement`（08 §4） | 对**解压后的 .app** 扫文件名，拦办公库混进基础包 | 安装包悄悄胖 200MB，等用户下载时才发现 |
| `checkSizeBudget`（R10） | 对**安装包**（dmg/exe/AppImage/deb）比 240MB 预算 | 同上 |
| 前置检查 | 四个入口产物 + 内核二进制 + 执行位 | 对着空 dist 也会**成功**，产出一个白屏或秒退的应用 |

体积口径是**安装包**不是解压后的 .app：R10 与 08 §4 约束的是"用户下载多少"
（原话「首次下载 300MB+ 挡在体验前面」）。.app 一定更大 —— Electron 的 framework
单独就 250MB 上下，拿它去比 240MB 会永远红，而那个红不指向任何可以做的事。

`files` 里有一条 `!node_modules`：三个入口都是自包含产物（§3.1），运行时唯一的外部
require 是 `electron` 本身，而 electron-builder 默认会把整棵生产依赖树塞进 `app.asar` ——
实测 `app.asar` 80MB 里 7390 个条目是 node_modules、我们自己的只有 75 个，
去掉后同口径的 dmg 从 115MB 降到 95MB（Electron 33 + 占位内核时量的）。
**将来引入原生模块（`.node`）时必须把它加回来**，那种依赖打不进 bundle。

**2026-09-06 的真实数字**（macOS arm64，Electron 44.2.0 + 217MB 内核二进制）：
dmg / zip 各 **197MB**（2026-09-06 口径，**尚未计入** 2026-09-19 随包的 ~18MB 中文字体），对 240MB 预算仍有余量。内核 release 档带着符号
（`strip = false`，上游注释说留给打包阶段归档后再剥），真要压体积第一刀应该切在那里。

### 5.5 首次运行

首次启动直接进入主界面，不再显示欢迎、目录或组件安装引导（02 §9）。默认保存位置可在「设置 → 常规」更改，办公组件自动从随包成品准备。
模型在「设置 → 模型」添加自定义模型（密钥进系统钥匙串）；权限继续由任务输入区设置。

### 5.6 D9 云端职责的现状（2026-10-20 订正：原「还不需要部署的四件事」只剩企业私有源索引一件未建）

D9 给云端留了四类职责。下表是每一类现在的实现状态，按 C 拓扑准备机器前先看这里。

| 组件 | D9 里的职责 | 实际状态 | 不部署它的影响 |
| --- | --- | --- | --- |
| ~~identity~~ | 账号 · 租户 · 配额 · 授权 | **已实现并部署**（2026-09-26），部署步骤见 §5.2.1 | 不部署它时网关退回静态 token（`staticTokenAuth`）：试点够用，但**没有按用户的配额与审计** |
| ~~分享托管~~ | 产物分享（Q10），`/v1/shares` | **已实现**：服务端是独立的 [services/share](../services/share/)（与 identity 分进程分库），接收方页面是 `apps/web` 的 `share.html`；本机侧由 [share-flow.ts](../services/artifacts/src/share-flow.ts) 经 `service-host.ts` 接通。部署要点以 [services/share/README.md](../services/share/README.md) 为准 | 不部署它时「分享」不可用，本机内容除模型调用外不离开设备 |
| 企业私有源索引 | 技能 / 插件分发（Q5：无公开市场） | 官方插件 Hub 已上线（§5.3.2，随包 `plugins/connectors/` 现有五个 MCP 连接器）；**企业私有源**仍未决策（Q44） | 企业只能用随包扩展与官方 Hub |
| ~~签名策略包下发~~ | 审计汇总 · 策略下发（R11） | **已实现**（M10c）：identity 签发、桌面验签后写 `~/.evowork/requirements.toml`（[policy-pack.ts](../apps/desktop/src/main/policy-pack.ts)） | 不登录时不锁 BYOK，本机策略与审计链（`services/policy`）照常生效 |

### 5.7 不是"服务器"，但绕不开的基础设施

问"要几台机器"时真正的成本在这里，不在运行时：

| 需要什么 | 为什么 | 状态 |
| --- | --- | --- |
| **三台构建机**（macOS / Windows / Linux） | 内核二进制要按平台构建后放进 `build/kernel/<os>-<arch>/`（§5.4）；electron-builder 也需要在目标平台上出包 | 只有 macOS 一台 |
| **签名证书** | Apple Developer ID + 公证 · Windows 代码签名 | 卡 P0-5，见 §7 与 U4。缺任一 secret 时 `package.mjs` 整体降级为未签名并标注进文件名 |
| 内核构建的时间与磁盘 | 首次约 40 分钟、`target/` 涨到 7.7 GB（§2.1） | 别在 CI 里给它设 30 分钟超时 |

### 5.8 电脑操控辅助组件（已随包，未开放发布）

CU-Q1、CU-Q2 已于 2026-09-24 确认：电脑操控首版仅支持 **macOS 14.4+**；原生 Helper 与
`cua_repl` MCP server **随基础包分发，但能力默认关闭**。2026-10-20 的打包配置里，macOS 包已经通过
`mac.extraResources` 带上 `build/computer-use/EvoWork Computer Use.app`（`scripts/build-computer-use.mjs` 装配），
MCP 以 `plugins/connectors/computer-use/vendor/server.mjs` 随 `plugins/` 带入；但装配出的 `release.json`
固定 `releaseVerified=false`，发布标记关闭，**仍不能把现有 dmg 描述为支持电脑操控**。

发布前 macOS 包需把自建 Helper 与 MCP server 作为 `extraResources` 随主 App 一起分发，并满足：固定 bundle id、
与主 App 相同 Team ID、整组签名与公证、协议版本绑定、20 MB 增量预算以及 TCC 首次授权/升级保留/
撤权恢复真机测试。`package.mjs` 应在目标声明启用 Computer Use 时校验两项组件存在、版本匹配且签名一致；
不得在首次使用时临时联网下载，也不得把 OpenAI 的 `@oai/sky`、Computer Use App 或品牌资产放入安装包。

安装完成后配置保持 `enabled=false`，不自动启动控制会话，也不主动申请 Accessibility 或 Screen Recording。
只有用户首次明确使用时才展示数据去向并引导系统授权；企业 requirements 可以继续把能力锁为不可启用。

Windows 的 UIA/输入注入/代码签名和 Linux 的 Wayland/X11/门户权限均为后续独立工作；三平台现有
electron-builder 目标并不代表电脑操控已跨平台可用。详细边界见 [12 §11–§13](design/12-computer-use.md)。

---

## 6. 排障

| 现象 | 原因 | 怎么办 |
| --- | --- | --- |
| 受限执行环境中 `pnpm --version` 或许可检查长时间没有输出，而普通终端正常 | 2026-10-16 本机实测：Homebrew pnpm 11.24.0 会先按 `packageManager` 切换到 10.30.3；当前沙箱内启动不返回，沙箱外立即返回锁定版本。不能据此判定依赖树或产品代码有错 | 先在允许包管理器启动的环境核对 `pnpm --version` 为 **10.30.3**，再运行原版 `pnpm run check`（包括 `check:notices`）。受限代理使用其沙箱外执行入口。不要为了绕过启动问题升级锁定版本、重装依赖或跳过许可门禁；仍失败时保留实际错误再排查 |
| 从仓库直接跑构建产物，报 `spawn .../electron/dist/Electron.app/Contents/Resources/kernel/codex-app-server ENOENT` | 旧版入口用一个 `EVOWORK_DEV` 同时决定"随包资源在哪"与"渲染层从哪来"，于是"跑一次构建好的产物"没有表示法。**2026-09-06 已修**：资源看 `app.isPackaged`，vite 才看 `EVOWORK_DEV` | 重新 `pnpm run build`。没有 debug 内核时用 `EVOWORK_APP_SERVER=$PWD/build/kernel/mac-arm64/codex-app-server` |
| 模型下拉里还是旧的模型表 | 网关是**独立进程**，模型表在它内存里；改代码不会让已经在跑的那个变 | 2026-09-06 起 App 会自己拉起本机网关（`base_url` 指向环回时），重启 App 即可。手工跑的旧进程要先 `pkill -f "dist/gateway/main.js"` |
| 首运行卡在「选一个工作空间」，「下一步」一直是灰的 | 干净机器上内核一个 project 都没有，而这一步要求至少一个。**2026-09-06 已修**（接上目录选择器） | 点「选择文件夹」。**不要再往 `meta` 表写 `evowork.workspaces` 做企业预置**：权威迁移 v2 起项目存在 `project_local` / `project_root`，那个键只在 v2 升级时被读一次（`services/store/src/migrate.ts`） |
| `cargo build` 在 `openssl-sys` 失败 | 缺 `pkg-config` / `libssl-dev` | 见 §1 |
| `node dist/.../main.js` 报 `ERR_MODULE_NOT_FOUND: .../src/*.js` | 跑的是 tsc 产物而不是 esbuild 打包产物 | 跑 `pnpm run build`，用 `dist/gateway/main.js` |
| 装好的 App 报「连不上模型网关」，`~/.evowork/gateway.env` 里其实有密钥 | 从访达启动不继承 shell 环境；旧包的宿主不读这个文件，本机网关走 NO_KEYS 根本不起，fetch 打到没人听的 8787 | 2026-09-07 已修（宿主启动时读该文件）。**必须重新构建后再装**；只改源码、继续跑旧 asar，界面上还是同一句。确认手法：终端里起 App，日志应是 `gateway.child.started` 而不是 `skipped reason=NO_KEYS` |
| 网关启动即退出，日志 `gateway.boot.no_models` | 一家厂商密钥都没配 | 见 §5.1 |
| 网关启动即退出，日志 `gateway.boot.no_tokens` | 没配 `EVOWORK_GATEWAY_TOKENS` | 同上 |
| Electron `FATAL ... Running as root` | 容器里以 root 跑 | 加 `--no-sandbox`（仅限容器/CI） |
| `require('electron')` 报 "failed to install correctly" | pnpm 拦了 postinstall，运行时才发现 | `pnpm rebuild electron`；确认 `pnpm-workspace.yaml` 的 `onlyBuiltDependencies` 里有它 |
| 技能报"需要安装本地办公扩展" | 办公扩展没装或路径不对 | 在「设置 → 关于与更新」修复办公组件（§3.3）；或用 `EVOWORK_OFFICE_PYTHON` 指定已装好的解释器 |
| 安装卡在 0% 不动 | 连接停滞。**60 秒收不到数据就会自己失败并给出原因**，不会一直挂着 | 换个网络重试，或用离线包（§3.3） |
| 办公组件部署失败 | 随包成品缺失、损坏、版本/架构不符，或本机磁盘/执行限制 | 查看错误并重新安装对应架构 EvoWork；不会回退网络安装（§3.3） |
| 安装报"下载到的文件与预期不符" | 中间设备改写了响应，或这个 EvoWork 版本的清单已过期 | **不要重试**（内容不对不是运气问题）：换网络，或用离线包 |
| 图表里的中文变方框 | 扩展没装，或字体没被加载 | 装办公扩展 —— 它带一份 Noto Sans SC。装了仍报错时按提示装一款系统中文字体 |
| 内核 stderr 报 `could not find bubblewrap` | Linux 沙箱组件没装 | `apt install bubblewrap`。不装它会回落到自带的那个，**不阻断启动**，所以容易被当成噪音漏掉 |
| 手工发 `initialize` 没有响应 | **stdin 被关掉了** —— 管道一关内核就退出 | 保持 stdin 打开，见 §2.1.1 的写法 |
| electron-builder 报 `Cannot compute electron version from installed node modules` | 它检测到 pnpm workspace 后把 projectDir 定在**仓库根**，去那里找 `node_modules/electron`；而 electron 装在 `apps/desktop` 下 | `electron` 声明在**根** `package.json` 的 devDependencies（2026-09-05 从 apps/desktop 挪过来的原因就是这个） |
| 打包出的 App 双击没反应：主进程活着、**零个 Helper 子进程**、stderr 一行不打 | 主进程 bundle 在 `import` 阶段就抛了 —— `bootstrap()` 从没执行，窗口从没创建，而 Electron 的主进程没有窗口也不会自己退。**2026-09-06 真踩到过一次**：`services/store` 用 `node:sqlite`，而当时钉的 Electron 33 带的是 Node 20.18.3，没有这个内置模块（已随 Electron 升到 44 解决，见 §1） | `ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron -e "import('./apps/desktop/dist/main/bootstrap.bundle.js').catch(e=>console.log(e.code,e.message))"` 会把真正的错误打出来。判"起没起来"别看进程在不在，看 `pgrep -f 'EvoWork Helper'` 有没有子进程 |
| 从终端跑 `EvoWork.app/Contents/MacOS/EvoWork`，**两秒就以退出码 0 退出**，一行日志都没有；带个参数则报 `bad option` | 终端环境里有 `ELECTRON_RUN_AS_NODE=1` —— **VS Code 的集成终端（以及从它起的 agent）会继承这个变量**，于是 EvoWork 被当成 node 跑。2026-10-01 验证打包应用时踩到 | `env -u ELECTRON_RUN_AS_NODE EVOWORK_HOME=<临时目录> dist/release/mac-arm64/EvoWork.app/Contents/MacOS/EvoWork`。E2E 夹具与两个 runner 脚本早就摘掉了它，手工启动时要自己摘 |
| 内核启动即退，且**什么都没说** | 内核要求它的家目录（`~/.evowork/kernel/`）**已存在**，它不会自己建；而我们默认丢弃内核 stderr（launcher.ts 写了为什么） | `createServiceHost` 里的 `ensurePaths` 负责建。手工排查时先 `ls ~/.evowork/` |
| 窗口正常打开、标题栏正常，**整页全白**，主进程日志一切正常 | 打包后走 `loadFile`（file://），而 vite 默认 `base: '/'` 生成的 `<script src="/assets/…">` 在 file:// 下指向**文件系统根目录** | `vite.config.ts` 里 `base: './'`；`apps/desktop/test/packaging.test.ts` 钉住了。排查手法见下方 |
| 界面出来了，但一操作就报 `No handler registered for 'evowork:xxx'` | 旧版 `bootstrap` 只注册了 `askApproval`，preload 声明的六个渲染动作一个都没接 —— M2 的接线缺口，**不是打包问题** | **已修**：`bootstrap` 遍历 `RENDERER_ACTIONS` 逐个注册，`bootstrap.test.ts` 钉住动作清单与 `ServiceHost['actions']` 逐项相等。现在还看到这句，说明跑的是旧产物，重新 `pnpm run build` |

> **怎么查渲染层**：主进程日志看不到渲染进程里的事。给 `BrowserWindow` 挂
> `console-message` / `did-fail-load` / `did-finish-load`，并在 `did-finish-load` 里
> `executeJavaScript` 取 `#root` 的 innerHTML 长度与 `typeof window.evowork` ——
> 这两个数字直接区分开"JS 没加载"、"加载了但渲染为空"、"渲染了但 preload 桥没通"。
| 装好的应用启动即报找不到内核 | `build/kernel/` 下的目录名写成了 `darwin-arm64`。`extraResources` 匹配不到时**不报错**，只拷一个空目录 | 用 `mac-arm64`（§5.4）；`pnpm run package` 会先拦这一条 |
| 装到另一台 Mac 提示「已损坏，无法打开」，要把应用移到废纸篓 | 未签名包（U4）经 Chrome 下载会被打上隔离标记；`identity=null` 还会留下 Electron 残签，`spctl` 报 `code has no resources`。系统把这两件事说成「已损坏」 | 打包侧 `afterPack` 会补完整 ad-hoc 签名。对方机器仍要先清隔离：`xattr -cr /Applications/EvoWork.app`（或对着 dmg 同样做）。右键打开在新系统上不够。正式分发卡 P0-5 证书 |
| 策略 hook 看起来没生效 | 忘了 vendor 步骤，hook 找不到实现会**放行并往 stderr 报错** | 跑 `pnpm run build`；真正的兜底在沙箱层，不在 hook 上 |
| 不确定线上那份产物是从哪个源码状态构建的 | 时间戳只说明文件**何时被写**，不说明源码是哪一版；`dist/` 还可能混进别人未提交的改动（§3.2.1） | **查内容，不查时间戳**：挑几个只存在于待验版本里的字符串（新模板名、新错误码），**再挑几个两版都有的做正向对照**。没有正向对照的话，"全都没找到"既可能是"确实不是那一版"，也可能是"你的查法根本查不到东西" |
| 明知线上显示着某句中文，在产物里却搜不到它 | **两种打包器的编码不一样** | esbuild（identity / gateway）把非 ASCII 转成**大写**十六进制转义 —— `请` 是 `\u8BF7`，用小写探针搜一定是假阴性；Vite（`apps/web` 与桌面渲染层）保留 **UTF-8 原文**。同一个判据在两种产物里要用两种写法。2026-09-26 两边都用正反探针实测过 |

---

### 2026-10-06 · 免 Key 联网研究验收

随包 browser MCP 现在包含 `browser_search` / `browser_read_page`，不需搜索服务 Key；本机需要
Chrome / Chromium。在「插件 → 连接器 → 浏览器」信任并启用后，任务中的新网站仍单独确认。
`pnpm run build` 已验证独立目录中的完整工具清单，包括新增的 `research.mjs`。

以下命令已在本机跑通（真窗口需要发货的 app-server 二进制与桌面会话）：

```bash
node scripts/verify-browser.mjs
pnpm exec playwright test web-research.spec.mjs --project=fake
```

前者使用真实 Chrome 和本机合成页面，覆盖搜索结构、正文、HTTP / 格式错误与研究零脚本 / 子资源，
并复验浏览器原有交互和下载。后者使用真实桌面、内核、browser MCP 与 Chrome，可控模型响应覆盖
授权 / 拒绝、来源点击和历史恢复。外站验证码、动态正文、引擎布局与网络稳定性不由确定性测试保证；
本次 Bing 实站搜索 / 官方正文读取通过，百度与 DuckDuckGo 验证码失败，完整状态见 [status](status.md)。

## 7. 本文没验证的部分

**写进手册但没真跑过的，只有这些**，其余每条命令都在本机执行过：

| 项 | 为什么没验 | 关联 |
| --- | --- | --- |
| `electron-builder` 出 Windows / Linux 包 | 缺这两个平台的构建机（macOS 的实测体积见 §5.4） | M9 · §5.7 |
| 代码签名与公证 | 缺证书 | U4 |
| 应用图标 | 还没有 `build/icon.icns` —— 打包时用的是 **Electron 默认图标**（electron-builder 只 warn，不失败） | Q25 品牌 |
| Windows 上的隔离强度 | 缺 Windows 机器；当前按保守侧走（停用完全访问） | U5 |
| §5.2.1 的账号页 / 账号服务部署命令 | 由 2026-09-26 做部署的那一轮在 Ubuntu 24.04 上实测，**本文作者没有重跑**；照录时保留了原话 | §5.2.1 |
| systemd 单元 | 本机没有以服务方式跑过，只跑过前台进程 | §5.2 |
| 网关放到服务器上：`HOST=0.0.0.0` + 反向代理终止 TLS | 只跑过明文 `127.0.0.1` 的前台进程 | §5.2 |
| 网关的水平扩展与长压测 | 只跑过单实例；`maxContextTokens` 也仍未实测 | M1 剩余项 |
| 电脑操控 Helper/MCP 的签名、公证与 TCC 升级行为 | Helper 与 MCP 已进 macOS 打包配置（§5.8），但未签名、未公证，`releaseVerified=false`；CU-Q1、CU-Q2 已确认 macOS 14.4+、随基础包但默认关闭 | §5.8 · 12 §11–§13 |

（2026-10-20 移出本表：「自动更新服务端」已上线并发出 0.0.5，见 §5.3.1；「办公扩展的下载编排」已由 App 内安装器实现，见 §3.3。）

已验证的：

- **内核** `cargo build -p codex-app-server` 编完（Linux debug 约 40 分钟、二进制 1.1 GB；
  **macOS arm64 release 36 分钟、二进制 217 MB** —— release 档开着 `lto = "thin"`，
  最后一个 crate 的链接期优化不打进度，看着像卡住），`--help` 可运行，
  **`initialize` 握手返回正确、`codexHome` 回显我们给的家目录**（2026-09-06 在 macOS 上复验）
- **macOS arm64 的完整打包与启动**（2026-09-06）：`pnpm run package` 出 dmg / zip 各 197MB，
  `hdiutil attach` 可挂载；装出的 App 启动后 **3 个 Helper 子进程 + 1 个内核进程**，
  干净机器上 `~/.evowork/{kernel,logs,evowork.db}` 自动建出、两个迁移器跑完、
  `desktop.host.started` 落日志，**渲染层出界面**（`#root` 有内容、`window.evowork` 是对象）。
  这一次跑通改掉了五个"装得上、看不出哪里错了"的缺陷，见 [status.md](status.md)。
  当时**仍不可用**：六个渲染动作的 IPC handler 没接，界面能看不能用（此后已修，见 §6）
- `pnpm run check`（2026-09-06 时 840 测试；2026-10-20 为 2990 通过、2 跳过，见 status.md 指标表）· `pnpm run build` 四步
- 网关单文件启动 + 能力端点 401/200 + **对 DeepSeek 的端到端流式请求**
- 四个办公技能真实产出 pptx / docx / xlsx / png（xlsx 里确认是 `=B2*C2` 而不是算好的数）
- 策略 hook 加载 vendor 后正确拦截 `~/.ssh` · Electron 二进制 `--version` 可运行

## Computer Use 构建状态（2026-09-24）

Linux `pnpm run build` 已验证 MCP bundle 与桌面代码构建；不会构建 macOS Helper。macOS 分支调用 `node scripts/build-computer-use.mjs`（**当前环境未验过**），依赖本机 Swift/macOS SDK，组装独立 App 并随包带入。生成的 `release.json` 固定 `releaseVerified=false`，待正式签名、公证、TCC、用户中断与图文真实删除验收完成后再建立发布流程。原生详细缺口见 `apps/computer-use-macos/README.md`。

发布前待办按 [设计 12 §17 CU-R1/R2/R4/R8/R11](design/12-computer-use.md#17-未完成清单与验收条件2026-09-24) 验收：原生编译、双向认证、用户中断与恢复、真实 MCP 图文删除、正式签名/TCC/干净安装与升级及体积预算。还需完成其它 CU-R 项才能开放功能，不能手改发布标记替代验收。


### 2026-10-06 · P2 应用身份元数据探针

`node scripts/verify-computer-use-apps.mjs` 已在本机 macOS 27.0 跑通。脚本提取生产 Helper 的签名验证函数，编译临时 Swift 程序，核对运行应用签名与进程元数据；不激活窗口、不读 AX、不请求 TCC。Finder 必须以 ordinary 类别通过，否则退出失败。多架构二进制须对实际运行切片验签，持久身份使用其 CDHash；不能与磁盘默认切片哈希直接比较。该探针不证明正式同 Team ID 宿主正向调用、AX/TCC 或电脑操控发布可用；发布标记仍为 false。

2026-10-06 按用户要求增加微信、企业微信与印象笔记身份。已执行 `node scripts/verify-computer-use-apps.mjs com.tencent.xinWeChat com.tencent.WeWorkMac com.yinxiang.Mac`，三者运行进程均通过生产身份函数，`requestedVerified=3`、分类均为 ordinary；Finder 同时通过。首次探测企业微信主应用未运行时退出失败；出现运行进程后复查通过，不把安装存在当成运行身份通过。上述命令只检查元数据，不读取聊天/笔记内容、不点击发送。版本、Team ID 与边界见 [12 §用户指定应用扩展](design/12-computer-use.md#2026-10-06--用户指定应用扩展)。

同日增加 WPS Office 和 Thunderbird，已执行 `node scripts/verify-computer-use-apps.mjs com.kingsoft.wpsoffice.mac org.mozilla.thunderbird`，两个真实运行进程均通过生产身份函数，`requestedVerified=2`，分类 ordinary；Finder 同时通过。首次探针在原有 10 秒限制内超时，探针等待上限改为与原生 Helper 请求相同的 30 秒后通过；没有缩减签名检查或扩大运行时请求上限。该结果不证明 WPS 文档编辑、Thunderbird 邮件发送、AX/TCC 或中断延迟可用。

### 用 Git 记录准备下一版

先提交本次要发布的改动，再运行：

```bash
pnpm run release:prepare -- 0.0.7 --dry-run
pnpm run release:prepare -- 0.0.7
```

`0.0.7` 替换为目标正式版本（当前版本已是 0.0.6，`v0.0.6` tag 已存在）。脚本要求工作区干净、两个 package.json 版本一致，
且新版本高于当前版本、对应 tag 尚不存在。从当前分支可达的最高正式版本 tag
到 HEAD 读取提交标题，过滤 doc/docs、test、chore、ci、build、refactor、style
类型的内部提交（带 `!` 的不兼容变更保留），去重后生成草稿；普通标题也会保留。
如果没有发布 tag 或过滤后没有内容，拒绝写入。

执行后同步根目录与桌面 package.json 的版本，覆盖 `build/release-notes.md`，
并在 `CHANGELOG.md` 顶部保存本版记录；首次执行还保存当前版本的既有说明。
这是确定性的标题整理，不调用模型，也不会自动翻译或判断实际功能是否已开放。
**发布前必须审核并改写成用户能理解的说明，同步 CHANGELOG.md 与 build/release-notes.md。**
审核 `git diff` 后沿用既有检查、提交、打 tag、打包和发布流程；脚本不自动执行这些动作。
`--dry-run` 只预览说明，不写文件。跨版本升级的客户端仍只展示目标版本说明。
