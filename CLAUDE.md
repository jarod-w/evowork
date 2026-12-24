# CLAUDE.md — EvoWork

EvoWork 是全场景职场 AI 智能体工作台：用一句话下达需求，自主规划执行，交付可验收的产物。

实现路线一句话：**把 `openai/codex` 当作不可变的执行内核（Execution Kernel），所有 EvoWork 特性通过官方扩展点注入，前端与调度层完全自建。**

单一真源，别在本文件里重复它们的内容：

- [docs/evowork-on-codex-design.md](docs/evowork-on-codex-design.md) —— 架构、决策 D1–D9、上游补丁清单、里程碑 M0–M9、风险 R1–R11、**产品决策记录（第 10 章；Q45 已把 Composer 三档改为审批模式，Q44 仍是唯一开放项）**、内核代码路径索引（附录 A）
- [docs/agent-platform-feature-list.md](docs/agent-platform-feature-list.md) —— 功能点清单（需求基线）
- [docs/agent-platform-implementation-summary.md](docs/agent-platform-implementation-summary.md) —— 端云协同架构的观察与推断
- [docs/status.md](docs/status.md) —— **当前开发状态**：做到哪了、什么验过了、什么卡住了。**接手前先读它**
- [docs/build-and-deploy.md](docs/build-and-deploy.md) —— 编译与部署（含上游内核）。**每条命令都实际跑过；没跑通的写明「没验过」**

Cursor 侧的仓级约定正文是 [`.cursorrules`](.cursorrules)，Agent 模式靠
[`.cursor/rules/`](.cursor/rules/) 加载（`00-core.mdc` 用 `@.cursorrules`
把正文拉进上下文，其余按路径挂分册）。与本文件说的是同一套，不要在那边
另写一份「更强」的保证。跨工具入口是 [AGENTS.md](AGENTS.md)，只做指针。

本文件只写「跨会话必须遵守的规则」和「怎么找东西」。

---

## 1. 仓库与工作区

| 位置 | 角色 | 可写性 |
|---|---|---|
| 本仓库 `evowork` | 产品：前端 · 服务层 · 扩展包 · 配置 · 文档 | 可写 |
| `../codex` | 执行内核（`openai/codex` 上游签出，Apache-2.0） | **只读**，见 K1 |
| `../evowork-hub` | 插件 Hub 的内容与筛选管道（[13 篇](docs/design/13-plugin-hub.md)，HUB-Q9=A；远端 `jarod-w/evowork-hub`，**公开仓库**） | 可写；约束见它自己的 CLAUDE.md 与 13 §7.5 |

用 [evowork.code-workspace](../evowork.code-workspace) 打开（多根：`evowork` + `evowork-hub` + `codex-kernel`），内核目录在编辑器里被标为只读，构建产物已从搜索/监听中排除。

> **本文件在仓库根**（2026-09-05 从上一层移进来）。铁律只放在这里，有版本历史。
> 上一层（`evowork.code-workspace` 旁边）有一份短路由：[`../CLAUDE.md`](../CLAUDE.md) 与 [`../.cursorrules`](../.cursorrules)。它只写三份签出谁可写，以及 `codex/AGENTS.md` 不能当成改内核的许可。不要把本文件复制上去——2026-09-05 的整份副本和仓库分叉过（写着「仓库里还没有代码」，当时 M0–M9 已经落地），已删除。
> Claude Code 从工作目录向上找，所以上一层那份会和本文件同时加载；冲突时以本文件为准。
> 工作目录在 `../evowork-hub` 时读不到本文件。那个仓库有自己的 `CLAUDE.md`。不要把本文件复制过去。

**仓库现状**：**M0–M9 的核心实现全部落地**（`pnpm run check` 全绿）。
第 3 节的每个目录都已存在且非空 —— 新文件按它落位，不要另起一套。
详细进度、验过什么、卡在什么，一律看 [status.md](docs/status.md)，**不要在本文件里再记一份**。

**内核基线漂移**：总纲 v0.1 的评估基线是 `1c1e17782a`（2026-08-31），详细设计集 v0.1 的实测基线是 `728cb12fe5`（2026-09-03）；`../codex` 当前签出 **`89a4eec6da`（2026-09-04）**，距前者 **237 个提交**、距后者 **53 个提交**。这就是 R2「上游高速演进」的量级。F1–F16 已于 2026-09-05 在当前签出上复核（全部成立，6 处行号已订正），同日实现时新增 **F17 / F18 / F19** 三条（见 [详细设计集 §4](docs/design/README.md)）——
**这三条都不是读文档读出来的，是写代码时被内核的实际行为纠正的**。
**其余带 `path:line` 的断言动手前仍要重新核对**，行号大概率已经变了：

```bash
cd ../codex && git --no-pager log --oneline HEAD..origin/main   # 或用工作区任务 "kernel: 查看上游新增提交"
```

`../codex/AGENTS.md` 是上游写给内核贡献者的。本工作区里 `../codex` 只读，在本仓库工作遵守本文件。上游那份里的 `just fmt` / `just test` 不是直接改内核的许可。

---

## 2. 铁律（不可协商）

违反其中任何一条，代价都不是「代码丑」，而是每次上游 rebase 都要重付一遍。

**K1 · 内核不可变。** 不在 `../codex` 里直接改代码。确实无法用扩展点实现时，改动必须落成 `patches/evowork/*.patch`，每个补丁配一份说明「为什么扩展点做不到」。硬上限：**≤ 5 个文件、≤ 500 行**（工作区任务 `evowork: 内核补丁清单自检` 可查）。**已落地 2 个：P6（覆盖已有文件要审批，2026-10-01）与 P7（首轮记忆基线保留来源，2026-10-17）**；设计上待做的还有 P4（对外可见品牌字符串），其余全部靠配置绕过。**补丁只存在于 `scripts/build-kernel.mjs` 编出来的内核里**（导出 HEAD → 打补丁 → 编，`../codex` 不动），打包与 E2E 会核对它旁边的 `KERNEL_PROVENANCE.json`，直接编 `../codex` 的内核会被拒。原 P3（`ask.md` 模式模板）已删除：F1 实测 `turn/start.collaborationMode.settings.developer_instructions` 可纯配置注入模式指令，文本随 EvoWork 分发在 `config/modes/*.md`，不进内核仓库。Q45 之后 Composer 主路径只下发 craft 指令。

**K2 · 唯一边界是 app-server JSON-RPC v2。** 前端与服务层只说这个协议，不链接 Rust、不调 SDK 内部、不读内核的 sqlite/rollout 文件。协议定义在 `../codex/codex-rs/app-server-protocol/src/protocol/v2/`。初始化时声明 `capabilities.experimentalApi = true` 才能用 `project/*`、`thread/queue/*`、`goal`、timeline 等实验方法；实验方法一律在服务层收一层适配，不让前端直接依赖。

**K3 · 功能注入只走四个官方扩展点。** 优先级从上到下：

1. **技能包**（`SKILL.md` + 脚本）—— 能用它表达就别写 Rust
2. **MCP server** —— 需要外部系统、OAuth、长连接
3. **hooks** —— 策略、审计、配额、审批对接（12 类事件，见 `../codex/codex-rs/hooks/`）
4. **`extension-api` contributor**（Rust）—— 需要内核内部状态或事件流时才用；这是内核自身 guardian / goal / memories / web-search / image-generation 走的正规接口

**K4 · 模型接入走外部 Responses API 网关。** 不改内核模型层，只在 `config.toml` 里配 `model_providers.evowork.base_url` 指向自建网关。**Q2 已决策：必须支持国内模型**，所以网关是全量协议适配层（流式事件重排、工具调用降级、reasoning 占位、cache 口径统一），不是薄转发；每加一家约 1–1.5 人周，语义矩阵见设计文档 D2。`wire_api = "chat"` 已被上游移除，内核只认 Responses API——流式语义、工具调用、reasoning 段、prompt cache 都得由网关补齐。这是全项目**最容易被低估的工作量**（R1）。**图片调用同样经过网关，但用独立图片适配端点，不伪装成文字 Responses**（IMG-Q3，15 §6）；技能、MCP 和 renderer 不持服务商密钥、不直连模型。

**K5 · 许可与品牌。** 保留内核的 `LICENSE`/`NOTICE`，建并维护 `THIRD_PARTY_NOTICES`。产品对外**不得出现 Codex / OpenAI 品牌**。改品牌字符串只改对外可见的那些，内部路径名（如 `CODEX_HOME`）保持不动，减少补丁面。

**K6 · 隐私边界：本地优先。** 「文件处理默认在本地完成、原始数据不上传云端」是**硬约束**（Q3 已决策）。叠加 Q1=A（纯本地桌面应用）后，执行面整体在本机：**不存在"退回云端解析"的兜底路径**，扫描件也不能走云端 OCR。文档解析、数据分析必须本地执行；任何离开本机的动作（分享链接、云记忆、云端多模态）都收敛到**显式授权点**，默认关闭。新增出网路径时，在设计文档里登记。

**K7 · 不复用两块上游能力。** ① codex 的 Apps / 连接器目录——`connectors` 硬编码 `chatgpt.com`，账号与 OAuth 回调都在 OpenAI 侧，自托管不可能；连接器全部自建 MCP server，只借用 `app_tool_policy` 的权限模型思路。② Codex Cloud 云任务。

### 2.1 铁律现在是**机器守着的**，不是靠自觉

写下来的规则会被 deadline 压垮，所以这几条都落成了会失败的检查。改代码撞到它们时，
**先看它拦的是什么，多半它是对的**：

| 铁律 | 谁在守 | 撞上时长什么样 |
|---|---|---|
| K1（补丁预算） | `scripts/patch-budget.mjs`，进 `pnpm run check` | 「超出 K1 上限」 |
| K1（补丁真的编进去了） | `scripts/kernel-provenance.mjs`，进打包前置检查与 Playwright 夹具 | 「旁边没有 KERNEL_PROVENANCE.json」/「补丁与现在的 patches/evowork/ 不一致」—— 没打补丁的内核照样能跑，这是唯一拦得住它的地方 |
| K2（唯一边界） | eslint `@evowork/no-kernel-internals` | 「只有 `services/kernel-adapter` 可以引用 `CODEX_HOME`」—— 它把 launcher 从桌面壳里赶了出来 |
| K5（品牌） | `scripts/gen-third-party-notices.mjs --check`，**2026-09-26 起进 `pnpm run check`** | 依赖树与 NOTICES 不一致 |
| K6（Hub 只下行） | `services/catalog/test/hub.test.ts` 扫 catalog 整个 `src/`（也不许依赖 hub-client）；`services/hub-client/test/client.test.ts` 用真 HTTP 服务断言请求头里只多了 `If-None-Match` | 「不该出现 fetch(」/ 请求头里多了 `authorization`、`cookie` 或任何自定义头 —— Hub 是下行通道，不能长成数据面（R12） |
| K6（不出网） | `services/ingest/test/pipeline.test.ts` 扫 **整个 `src/` 目录**里的 `fetch` / `node:http` | 「解析管道里不该出现 fetch(」——**云端兜底是结构上不存在，不是"默认关闭"**。2026-09-07 从"手工列的文件名单"收紧成整目录：办公扩展的下载器被放进了另一个包（`services/runtime-installer`），这里就不必留口子 |
| Q14（运维日志排除正文） | `packages/logging` 的类型 + 字段注册表 + 泄露检测 | 没有接受自由字符串的日志入口；未注册的字段被**静默丢掉** |
| 01 §9（token-only） | eslint `@evowork/no-style-literals` + `test/styles.test.ts` 扫 CSS | 「组件里不许出现颜色字面量」—— 它拦下过 mermaid 主题的硬编码兜底色 |
| D10 / Q31（账号是凭据） | `services/store/test/schema-no-tenancy.test.ts` 扫**两个迁移器的全部 DDL** | 「本机表不许有 `tenant_id`」—— 2026-09-08 首次跑它就抓到 `automation` 里两个从没人读写的列（迁移 v3 已删） |
| Q34（密钥不落明文盘） | `apps/desktop/test/secret-store.test.ts` + IPC 载荷扫描 | 「渲染层收到的任何 payload 里不许出现密钥」；钥匙串不可用时不写明文，除非用户显式选了那条路 |

---

## 3. 目录结构（已是现状，不是目标）

```
evowork/
  docs/                  设计与功能文档（唯一真源，改架构先改这里）
  apps/
    desktop/             桌面壳 + 三栏 UI（侧边栏/对话区/结果区）；Q1=A 后它同时是本机服务的宿主
    web/                 【云端】账号页 + 租户管理端（Q32=B 的密码表单**只在这里**）。
                         **分享页 `/s/<id>` 是这里的第二个入口**（`share.html` + `src/share/`，独立 bundle、
                         不读账号会话），后端在 `services/share`。
    computer-use-macos/  macOS 原生电脑操控 Helper（Swift，设计 12）；AX/TCC 真机与签名验收前不能启用
  services/              L3 服务层。Q1=A：标【本机】的随桌面 App 在**本机**常驻，标【云端】的在**云端**
    kernel-adapter/      【本机】app-server JSON-RPC v2 适配层（M2a）—— **K2 边界的唯一实现处**
    store/               【本机】本机 sqlite **27 张表**（`schema.ts` 26 张含 FTS 虚表 + `meta`）+ 两个迁移器 + 状态投影 + automation/audit/artifact/project/share 五个 repo（M2a，见 09 §4）
    scheduler/           【本机】定时调度（M5；带时区的 cron · misfire 补偿 · 设备绑定 · 与内核的桥接）
    ingest/              【本机】解析管道：识别 · 六道闸门 · 内置解析器 · 三档运行时（M3，K6，无云端兜底）
    runtime-installer/   【本机】完整办公运行时的随包本地部署（08 §4）；下载/pip 仅供构建或显式开发安装——
                         下载器不放进 ingest，正是为了让那边的"不出网"扫描能收紧成整个 src 目录
    catalog/             【本机】技能 · 连接器 · 专家 ·「套件」的判定：P0/P1/P2 审计 · Hub 条目合并与 5.4 更新判定（05 / 13）。**不出网**（整目录扫描守着）
    hub-client/          【本机】插件 Hub 的下行通道：拉索引 · 验签 · 缓存 · 下载（13，H1）。**K6 登记：唯一为 Hub 出网的包**——
                         理由同 runtime-installer：让 catalog 的「不出网」扫描能覆盖整个目录
    policy/              【本机】安全与策略（M4）：三级路径策略 · profile 文案 · 命令风险 · 并发预算 · 审计链 · **四个 hook 的决策**
    artifacts/           【本机】产物识别（三信号）· 分享授权与上传 · 资料库视图 · fs 监听（M8，D6/Q10）
    projects/            【本机】「项目」的归属判定与视图组装，不做 I/O（02 §4.3）
    computer-use/        【本机】电脑操控的固定协议与会话状态机（12）；正式发布仍受 `releaseVerified=false` 闸门约束
    image-generation/    【本机】AI 图片交付服务：授权 · 操作账本 · 落盘与恢复，不持密钥、不直连服务商（15）
    gateway/             【云端】Responses API 网关（M1，K4；Q2=必须支持国内模型 → 全量适配）
    identity/            【云端】账号 · 租户 · 配额班级 · 计量 · 默认模型 · 策略包签发（M10b/M10c）
    share/               【云端】分享托管（Q41）。**云端唯一存内容的服务，所以它与 identity 分开**——
                         identity 的 DDL 被测试守着不许有内容列，那是「管理端结构上看不到内容」的实现处
  packages/              跨层共享库（只放"被两层以上使用、复制会造成语义分裂"的东西）
    protocol/            app-server v2 的类型与传输（手写子集 = 依赖面的声明）
    logging/             结构化日志：正文字段在序列化层被过滤（Q14「不落盘」的实现处）
    tokens/              01 §2 的 design token（前端与 charts 技能共用）
    account/             账号协议：JWT 验签 · PKCE · 计量类型 · 签名信封（策略包与 Hub 索引共用）（无网络、无存储）
    sensitive/           敏感信息保护核心：10 类内置检测与校验 · 自定义词典/安全正则 · 确定性同格式仿真 · 流式 SSE 还原（无网络、无存储，云端/WEB 试跑共用，预留方案 A 接口，26）
    hub-protocol/        插件 Hub 的索引协议：形状 · 验签 · 内容包 tar.gz · 版本与吊销范围（13 §4；evowork-hub 的 CI 也用它）
  ext/                   L2 Rust 扩展 crate（extension-api contributor）
  plugins/               L2 随产品分发的插件包
    skills/              办公产物技能 documents / spreadsheets / presentations / charts（共用 `_shared/`）
                         + 文种与辅助技能 minutes · weekly-report · email-draft · data-analysis · diagrams · scan-to-ledger · batch-files（#20）
                         + image-generation（AI 生图与编辑）· computer-use（电脑操控）· skill-creator（在项目里新建技能）
    agents/              专家角色 *.toml（agent-roles 格式）
    connectors/          MCP server 集合。办公生态本期只做 browser/（Q9）；computer-use/ 按 CU-Q；
                         image-generation/ 按 IMG-Q3（15，Seedream 单图生成与编辑已接线）；
                         thread-communication/（独立会话通信，17）· workspace-files/（本机文件交付）为内置工具；
                         不开放国内办公生态集成
    hooks/               策略包 `evowork-policy/`：四个事件的 I/O 壳，**决策在 `services/policy`**（放脚本里就测不了）
  config/                config.toml 模板 · requirements.toml · 权限 profile · 模式模板
  patches/evowork/       对内核的补丁 + 每个补丁的理由说明（K1 硬上限；当前 2 个：P6 / P7）
  build/                 M9 打包：electron-builder 配置 · entitlements。**是源码不是产物**
  scripts/               漂移雷达（含 F1–F55 断言复核）· 补丁预算 · 许可清单 · **provider 实测探针** · 打包预算
  tools/                 开发期工具（eslint 规则：K2 边界 + token-only 样式）
```

**每个目录下有一份 README**，写清它的里程碑、对应设计文档、该目录特有的纪律。新增目录时一并加。

---

## 4. 新需求落在哪一层（先走这棵树，再写代码）

```
是纯展示 / 渲染 / 交互？
  └→ L4 前端 apps/desktop  （Visualizer 也在这里：mermaid、evowork-chart、沙箱 iframe）

需要跨用户、跨会话、定时、或持久化元数据？
  └→ L3 services/          （调度、产物索引、配额、解析管道）

是「一段能被模型调用的能力」？
  ├→ 能用 SKILL.md + 脚本表达      → plugins/skills/      ← 首选
  ├→ 要连外部系统 / OAuth          → plugins/connectors/  （MCP server）
  └→ 要读写内核内部状态或事件流    → ext/                 （Rust contributor）

是策略 / 审批 / 审计 / 成本控制？
  └→ plugins/hooks/        （session_start · pre_tool_use · permission_request ·
                            post_tool_use · subagent_start/stop · session_end）

以上都不行？
  └→ 先在 docs/ 里写清「为什么扩展点做不到」，再考虑 patches/evowork/（K1）
```

判不出来时，默认往**外**推：能放服务层就不放扩展，能放技能就不写 Rust。

---

## 5. 概念映射（EvoWork ↔ 内核）

| EvoWork | 内核 | 说明 |
|---|---|---|
| 任务 | Thread | 一个 rollout 文件 + sqlite 元数据 |
| 空间 / 工作空间 | Project + cwd | `project/*`（实验方法） |
| 文件夹分组 / 置顶 | ThreadSection | 内置 pinned 分区即置顶 |
| 消息 / 回合 | Turn / Item | `thread/turns/list`、`thread/items/list` |
| 子任务 | Subagent Thread | `parentThreadId` / `ancestorThreadId` |
| 产物 | 工作空间里的文件 | 文件系统是真源，服务层只存索引（D6） |
| 请求批准 / 帮我批准 / 完全访问 | `permissions` + `approvalPolicy` + `approvalsReviewer` | Q45。Composer 一级模式。`send(modeId)` 已展开进 `turn/start`；`auto_review` 仅单测，未对真实内核验证 |
| 「规划中」状态 | 无对应 | 服务层按是否有 `plan` item 派生（Q45：不看协作模式） |

---

## 6. 内核高频入口（其余见设计文档附录 A）

| 要找什么 | 去哪 |
|---|---|
| GUI 协议（K2 边界） | `../codex/codex-rs/app-server-protocol/src/protocol/v2/` |
| 扩展点签名（K3） | `../codex/codex-rs/ext/extension-api/src/lib.rs` |
| 已有扩展的写法参考 | `../codex/codex-rs/ext/{goal,memories,guardian-v2,image-generation,web-search}/` |
| 技能格式与示例 | `../codex/codex-rs/skills/`、`skills/src/assets/samples/` |
| 插件 / 市场 manifest | `../codex/codex-rs/plugin/`、`core-plugins/` |
| 产物识别约定 | `../codex/codex-rs/core-plugins/src/artifact_operation.rs` |
| 沙箱 / 审批策略 | `../codex/codex-rs/sandboxing/`、`protocol/src/protocol.rs`、`execpolicy/` |
| hooks 事件 | `../codex/codex-rs/hooks/` |
| **hooks 的输入输出契约**（F19，三条"写错了不报错"） | `hooks/src/schema.rs:278-296`（输入）· `hooks/src/engine/output_parser.rs:450/459/510`（输出）—— 我们这边的镜像在 `services/policy/src/hooks/contract.ts` |
| 官方 SDK（服务层可用） | `../codex/sdk/typescript`、`../codex/sdk/python` |

---

## 7. 常用命令

```bash
# ── 本仓库（改代码前后各跑一次，它是唯一的验收口径）──
pnpm run check                    # 格式 · lint（含 K2 边界规则）· 类型（含测试）· 测试 · K1 补丁预算 · 协议形状 · 许可清单
                                  # 许可清单那步要 `../codex` 在位（它要读内核的 LICENSE）；CI 没有签出，所以那边只当 warning
pnpm run build                    # 四步装配：tsc → 复制入口 → esbuild 单文件（主进程 · preload · 网关 · 账号服务 · 各 vendor）→ vite 渲染层
pnpm run test -- --project store  # 只跑一个包
node scripts/kernel-drift.mjs     # 上游漂移 + kernel-assertions.json 里的 F 编号断言机器复核

# 拿到某家模型的 key 之后跑一次，把能力表里的 verified 变成有依据的值（U2 / U7）
# --image true 会发一张 32×32 纯红图问颜色：**答不出颜色 = 看不见**，只看状态码会判错
EVOWORK_PROBE_KEY=... node scripts/verify-provider.mjs \
  --base https://api.deepseek.com --model deepseek-flash --reasoning true --image true

code evowork.code-workspace                       # 打开多根工作区

cd ../codex                                       # just 会自动切到 codex-rs/
(cd codex-rs && cargo build -p codex-app-server)  # 上游原样构建，只用来摸协议；**发货 / E2E 用 node scripts/build-kernel.mjs**（带补丁）
just app-server-test-client                       # 交互式 JSON-RPC 客户端，摸协议行为
just exec "根据 data/ 下的表格生成一份周报 docx"   # 办公场景端到端冒烟（M0）
just codex                                        # TUI，看内核原生行为
codex execpolicy check -r <policy> -- <cmd>        # 单独校验命令白名单 DSL（-r 可重复）
git --no-pager log --oneline HEAD..origin/main    # 上游漂移（D7）
```

同名任务已配在工作区里（终端 → 运行任务）。

**本机运行时**（08 §4：构建时安装全部依赖、完整成品随应用分发）：

| 位置 | 内容 | 谁在用 |
|---|---|---|
| `.app/Contents/Resources/office/runtime/`（正式包；旧版/开发为 `~/.evowork/runtime/office/`） | 自包含 CPython 3.12 + 六个钉死版本的包（python-docx · openpyxl · python-pptx · matplotlib · pdfplumber · jsonschema）+ `fonts/` 里一份中文字体 | 四个技能的 `render.py`（缺模块时**自动换到这个解释器重跑**）· `services/ingest` 的运行时探测 |

**主界面先加载，正式包直接使用随包办公运行时，后台单进程异步验证与字体缓存预热，不再展示首次引导**；设置显示验证状态、提供重新验证。零复制、零 pip、零网络，资源损坏需重新安装应用，不得回退下载。验证与构建安装器在 `services/runtime-installer`，后台编排在 `local-services.ts`。
装在自己的目录里而不是系统 python：卸载 = 删一个目录，系统 python 升级不会带走它，
而"装没装"这个判断就是"那个解释器能不能 import 那些模块"，没有歧义。

**别再用 `uv venv` 装它**：uv 建的目录不可搬运（`bin/python` 是指向 uv 自己 python 目录的
绝对符号链接），而且不带 pip —— 客户机器上拷过去就是死链。安装器用
python-build-standalone 的 `install_only` 构建，自包含、位置无关、自带 pip。
构建机用 `scripts/build-office-runtime.mjs` 准备完整成品，旧式 `EVOWORK_OFFICE_BUNDLE` 仅供构建/开发兼容（插件 Hub 离线包仍用 `EVOWORK_HUB_BUNDLE` + `scripts/build-hub-bundle.mjs`），
或用 `EVOWORK_OFFICE_PYTHON` 指向已装好的解释器。

---

## 8. 已定的产品决策 —— 照着做，别再当成开放问题

**OCR-Q1–OCR-Q12 已于 2026-10-06 全部采纳建议**，决策真源见总纲 §10.1.10，细化见 [16](docs/design/16-ocr-and-library-search.md)，实施与验收进度见 [status.md](docs/status.md)。不把 FTS 表存在或 `pytesseract` 导入成功当作功能与发布验收通过。

**图片 IMG-Q1–IMG-Q11 已于 2026-10-06 全部采纳建议**，已回写总纲 §6.8 / §10.1.9 与 [15 v0.3](docs/design/15-ai-image-generation.md)；G0–G3 首版已于 2026-10-06 接通（Seedream Flash / Pro，Lite 于 2026-10-07 暂时移除），G4 与正式发布边界见 15 §15。

设计文档第 10 章的 **Q1–Q29、Q45、Q46 已决策**。账号与模型那一块的 **Q30–Q43 也已决策**（记在 [11 §9](docs/design/11-account-and-models.md)，不在总纲复制一份）。插件 Hub 的 **HUB-Q1–Q11 也已决策**（[13 §10](docs/design/13-plugin-hub.md)，总纲 §10.1.7）；客户端（H0 / H1 / H6）已实现，**官方源要等 H2 的签名公钥与 CDN** —— 在那之前产品里如实显示「还没有接入」、不发请求，进度见 13 §13.1。**当前唯一的开放项是 Q44**：企业私有源索引的管理面做到哪一层（推荐"只注册源、不托管内容"）—— 开着期间不要在 `apps/web` 建 `/admin/sources`。下面是会直接影响写码方式的几条，完整表格见 [设计文档 §10.1 / §10.1.1 / §10.1.3 / §10.1.5 / §10.1.8](docs/evowork-on-codex-design.md)：

| 决策 | 结论 | 写码时意味着什么 |
|---|---|---|
| **Q1 部署形态** | **A 纯本地桌面应用** | 调度器 / 解析 / 产物索引都是**本机常驻进程**，不是云服务；云端只有账号·私有源索引·模型网关·分享托管四件事（D9） |
| **Q2 国内模型** | **必须支持** | 网关按全量适配层设计（K4、D2） |
| **Q3 隐私** | **硬约束** | 见 K6，没有云端兜底 |
| **Q4 / IMG-Q1–IMG-Q11 图片** | **全部采纳建议，首版已接通（2026-10-06）** | Seedream 优先、BYOK；技能/MCP/本机服务/网关，独立图片模型；单图生成/编辑/连续版本、具体上传授权、单次或本任务最多十次连续授权、一个在途，仅交互根任务，原图不覆写。图片预算独立于 token，未知结果不重发；详见 [15](docs/design/15-ai-image-generation.md) 与总纲 §10.1.9 |
| Q6 Windows | 支持，暂用上游 `windows-sandbox-rs` | 不自研沙箱；隔离强度结论在 M4 给出 |
| Q8 定时任务 | SKIP + 不自动重试 + 连败 3 次自动 PAUSE | scheduler 数据模型已定型（设计文档 §6.9） |
| Q9 国内生态集成 | **本期不做** | 办公生态只做 browser/；受控图片 MCP 按 IMG-Q3、电脑操控按 CU-Q；别去写飞书/企微/钉钉/腾讯文档 |
| Q10 产物分享 | 显式授权后上传，默认关闭 + 有效期 | 任何上传动作都要有逐次授权入口 |
| Q11 并发与预算 | 单用户 3 并行（按本机资源下调）+ 单任务硬预算 + 超预算暂停询问 | 用 `ThreadGoal.tokenBudget` 与 `subagent_start` hook，别自建 |
| Q13 CLI | 保留，独立品牌「EvoWork CLI」 | CLI 的命令名/帮助文案属于 K5 的对外可见字符串 |
| **Q14 网关托管** | 云端统一托管为主 + 企业私有部署包；企业可按租户策略启用对话存档（见设计 25） | 网关的日志、APM trace（span attribute）、错误上报三条路径都不许带正文，只记 token 数/时延/错误码 |
| **Q15 多设备** | automation 绑定创建它的设备，其他设备只读 + 可「迁移到本机」，离线超 7 天提示迁移 | scheduler 要有 `device_id`；迁移时重置 misfire 基准，否则新设备一上线就补一堆历史触发 |
| **Q16 国内模型 P0** | **DeepSeek · Kimi · GLM-5.3-flash** 三家 | 网关先按 DeepSeek 做基准实现；GLM-5.3-flash 是轻量档，M0 就用它验证产物质量的下限 |
| **Q17 个人云盘** | **不做** | 资料库的配额条显示**本机磁盘占用**（产物 + 解析缓存 + 索引），动作是「清理」不是「升级」；别加第五项云端数据面职责 |
| Q18 运营位 | **本版首页与侧栏不设置运营位**、不做积分体系 | 2026-09-11 UI 评审覆盖原“保留插槽”方案；未来如需建设必须另立需求并重新评审隐私与数据边界 |
| Q19 团队空间 | **只读订阅** | 复用「企业私有源索引」这一条云端职责，不新增；写入方向走 Q10 分享通道。「与我共享」收件箱不做 |
| **Q20 助理** | **一个常驻的特殊 Thread** | 固定 cwd `~/.evowork/assistant/`、内部只读（`evowork-ask`）、不进任务列表、可 `thread/fork` 升级；别为它自建会话存储。入口仍下架 |
| **Q45 Composer 主模式** | **请求批准 / 帮我批准 / 完全访问** | 前端传 `modeId`，适配层展开为 `permissions` + `approvalPolicy` + `approvalsReviewer`。帮我批准未接通时禁用并给原因，**不静默降级**。发送链路已接；`auto_review` 仅单测 |
| **Q46 在线升级** | 手动「检查更新」随时可点；已登录每天最多自动检查一次（**可关**）；未登录默认不自动（独立开关，不和 Hub 的合并）；检查到只提示、不自动下载，包下到「下载」文件夹；**不强制更新**；**首页不放提示** | 更新请求**不带账号令牌、`deviceId`、版本号**；本机执行面永远不因版本旧而停用；企业用 `disableUpdateCheck` / `EVOWORK_UPDATE_FEED`。自动安装等 U4（证书） |
| **Q23 桌面壳** | **Electron** | 不用 Tauri（体积优势被随包 Python 运行时抹平，而侧载子进程/自动更新/公证的成熟度 Electron 更高） |
| **Q24 前端栈** | **React + TS + Vite，组件全自建（token 驱动），不引 UI 库** | 组件只能来自 01 §5 的清单（现 37 个）；**出现清单外的组件先补进 01** |
| **Q25 品牌** | 代码与文档统一 **EvoWork** | WorkBuddy 只是候选对外名；品牌层 = `--accent` 系列 + appName + logo + mascot 四项 token |
| Q26 首发平台 | **macOS 首发**，Windows 随 M4 结论 | Windows 隔离不足时把 `evowork-full` 标 `allowed:false` **并给原因页**，不静默降级 |
| **Q27 M2a** | **单列里程碑**（服务层与协议适配 2–3 人周） | 前端**不得**直连实验方法，一律经适配层（破 K2 的最常见方式就是把它挤压掉） |
| Q29 自建推理 | **无** | 网关保留私有 endpoint + 自定义鉴权的配置项（成本≈0），不为它排期 |
| **Q30 未登录能否用** | **能用**，BYOK 与登录并列 | 未登录可用全部执行面、**只能用自定义模型**；未登录时对我们的域名**零请求**（连模型清单都不拉），拔网线后 BYOK 仍可用。**零请求管的是自动 / 后台请求**（2026-10-02，HUB-Q3=B）：用户显式触发的可以发，打开自动拉取的开关本身就是显式授权；别为此另立规则，引用总纲 §10.1.4 的 Q30 |
| **Q31 多账号共机** | **不做产品内隔离** | 隔离边界是 **OS 账号**。**本机 sqlite 的任何表都不许有 `user_id` / `tenant_id`**（D10）—— 有 schema 扫描守着 |
| **Q34 密钥存哪** | **Electron `safeStorage`** | 密文落 `~/.evowork/secrets.bin`；**不读回渲染层**（只显示后四位）；钥匙串不可用时**显式让用户选**，不静默写明文 |
| **Q37 管理员是谁** | **租户管理员** | 管理端在 `apps/web/`，客户端**没有管理界面**；管理端 API 的类型里没有能装内容的字段 |

**本期不做**：多模态视频 / 3D（Q4）、公开技能市场与上架审核（Q5）、国内生态集成（Q9）、设计文档第 15 章「下一代」除「审计留痕」与「单任务预算」外的方向（Q12）、**个人云盘（Q17）**、**团队空间双向协作与「与我共享」（Q19）**、**积分/运营活动体系（Q18）**。

**M0 必须拿到结论的三件事**（决策已定，但只有真做才会暴露）：GLM-5.3-flash 能否撑住 PPT/表格产物质量（R4）· 网关不落盘承诺的可审计手段（R7）· misfire 补偿的真实体验与文案一致性（R9）。

---

## 9. 约定

- **文档中文，commit message 英文**（subject 与 body 都是）。
- **改架构先改文档**：决策（D*）、补丁清单（P*）、新增出网路径、新增内核依赖，都先在 `docs/evowork-on-codex-design.md` 落地再动代码；文档与代码冲突时，文档是错的那一方要被修掉，不要让代码悄悄漂移。
- 引用内核代码用 `path:line` 形式，并**当场核对**（第 1 节：行号会漂）。
- 讨论功能时用第 5 节的映射表说话（「任务」还是「Thread」都行，但别混着造第三个词）。
- 别把内核能力重新实现一遍。动手前先在 `../codex` 里搜一遍——设计文档的判断是清单里 55–60% 的能力内核已有，且深度普遍超过清单描述（沙箱、审批、子 agent、插件市场尤其）。

### 版本准备与更新说明

- 需要升级产品版本时，先提交本次要发布的改动，在干净工作区运行
  `pnpm run release:prepare -- <新版本> --dry-run` 预览，再运行
  `pnpm run release:prepare -- <新版本>` 写入。只支持递增的正式版本 `x.y.z`。
- 使用 [`scripts/prepare-release.mjs`](scripts/prepare-release.mjs) 同步根目录与桌面
  `package.json` 的版本，并更新 `build/release-notes.md` 与 `CHANGELOG.md`；不要只改一个版本号
  或沿用上一版更新说明。脚本从当前分支可达的最高正式版本 tag 到 HEAD 整理提交标题。
- 生成结果是草稿。发布前审核实际可用的用户变更，改写内部术语、去掉未开放能力，
  并同步两处说明。脚本不调用模型、不自动提交、不打 tag、不打包、不上传；
  后续沿用既有发布检查。完整步骤见 [编译与部署](docs/build-and-deploy.md#用-git-记录准备下一版)。
- 用户只要求添加或修改发布工具时，不顺带升级产品版本或发布。

### 9.1 写代码时的几条（都是踩过才写下来的）

- **断言写后果，不写实现。** `expect(x).toBe(3)` 半年后没人知道为什么是 3。
  写成「超预算只给两个动作，**没有"用便宜模型继续"**（Q11：不自动降级）」，改的人才知道自己在破坏什么。
  反过来的判据同样管用：**一条会因为「代码被修对」而变红的测试，拦的是修复本身。**
  2026-09-27 写过两条正则断言，判的是 `bootstrap.ts` 长什么样，于是接线一改好它们就红了 ——
  那说明它们守的是当时的写法，不是那个行为。
- **渲染层的可选 prop 写成 `?: T | undefined`**，服务层保持 `exactOptionalPropertyTypes` 的严格语义。
  React 边界上"没这个字段"与"字段是 undefined"没有区别，而每处转发都写条件展开会把 JSON 淹没在噪音里。
  这不是把开关关掉 —— `apps/desktop/src/main`、`packages/`、`services/` 仍然受它约束。
- **降级、跳过、认不出来都要如实说。** 「不静默降级」在这个项目里出现了太多次（D2 的能力缺失、
  03 §8 的模型不可用、08 §4 的运行时缺失、07 §5 的漏跑）—— 它们是同一条纪律的不同落点。
- **测试跳过要能被环境证伪。** `skipIf(装了扩展)` 在装了扩展的机器上会让"没装时怎么办"永远没人验，
  而那条路径恰恰是用户第一次用时走的。正确做法是**强制构造那个环境**（如 `EVOWORK_OFFICE_PYTHON` 指向不存在的路径）。
- **两个模块各自对，合起来可能不对。** 接线时抓到过四个这类缺陷（幂等键与补偿策略互斥、
  产物类型订正被去重挡掉、共用骨架的签名不匹配、日志字段名没注册）。
  **端到端测试不是锦上添花** —— 它是唯一能抓到这类问题的东西。
- **接缝上要有守卫，而且守的是那一类，不是那一个。** 上一条说的缺陷都长在**类型检查够不着的接缝**上：
  `.mjs` 真入口填 `ElectronApi` 那个端口（不在 typecheck 覆盖面里，成员又是可选、用 `?.` 调，
  **漏填一项不报错，那个功能只是静默不存在**）、两端各写一遍的 IPC 频道字符串（两边不一样也不报错）。
  2026-09-27 深链一条链路上八个缺陷，**类型检查抓到 0 条、当时已有的测试抓到 0 条** ——
  不是看得不够细，是那段接缝上压根没有任何一层在看。
  加守卫时判**包含关系**，别判那几个名字：`electron-entry-port.test.ts` 断的是
  「bootstrap 调过的每一个端口成员，真入口都得提供」，所以以后往端口上加一项忘了填，同样会红；
  `bootstrap.test.ts` 断的是「主进程任何发送点都不许手写频道字面量」，而不是"那一处别写错"。
  **给守卫留的例外口子，就是下一个缺陷的入口**：那八条里的最后一条，正是从
  「两份频道常量逐项相等」那条守卫里一句 `if (mine === undefined) continue;` 溜过去的。
  那句的理由（渲染层可以比主进程多几个频道）本身成立，是想清楚了才写的 ——
  **错在没接着问「被放行的那条路径上还有什么」**：那里有一个手写的频道字面量，
  而它同时绕过了另一条按常量表遍历的守卫。所以守卫写完要再问一遍它漏了什么，
  这件事不需要打包、不需要起应用，是那八条里最便宜的一条。

---

## 10. 开工前检查清单

0. **先读 [status.md](docs/status.md)** —— 做到哪了、什么验过了、什么卡住了。省得重做已有的东西。
1. 这个需求在设计文档里有对应条目吗？状态是 [复用] / [改造] / [自建]？
2. 如果是 [复用]，我是不是在重写内核已有的东西？
3. 它落在第 4 节决策树的哪一层？有没有更「外」的落法？
4. 是否触碰 K1–K7 中的任何一条？触碰了就先改文档。
5. 依赖的内核 `path:line` 还成立吗？（`git log HEAD..origin/main`）
6. 有没有引入未经显式授权的出网路径？（K6）
7. 要用一个 01 §5 清单之外的 UI 组件吗？**先把它补进 01 §5**（现在是 37 个，最新的第 37 个是 SettingsRow。第 35 个 SecretInput 是 2026-09-08 为 M10a 的设置页加的；它原本被计划成第 34 个，而那个号当天已被 Dialog 占了 —— 登记制度就是在这种时候起作用的）。

---

## 11. 还没被证伪的断言（**别当成已验证**）

完整表格在 [work-priority §10](docs/work-priority.md)。这里只列结论，因为它们最容易被
「代码写完了」这件事盖过去：

| # | 断言 | 需要什么才能证伪 |
|---|---|---|
| U1 | GLM-5.3-flash 能撑住 PPT / 表格产物质量（R4） | 人工评分（08 §5.4 的三个任务）。**协议语义验过了不等于产物质量验过了** |
| U3 | misfire 补偿的真实体验与文案一致（R9） | 真机关机一夜再唤醒。单测能证明落库顺序对，证明不了 OS 的休眠行为 |
| U4 | 三平台签名 / 公证链路可用 | P0-5 的证书 |
| U5 | Windows 隔离强度足以支撑 `evowork-full`（Q6 / Q26） | 一台 Windows 机器。当前 `WINDOWS_ISOLATION = 'unknown'`，**按保守侧走** |
| U6 | `safeStorage` 在真机上的行为（M10a / Q34） | 三台真机。测试里的 `safeStorage` 是注入的假的 —— 首次加密会不会弹钥匙串授权、换 OS 账号后解密失败的表现、以及**没有 keyring 的 Linux 上那两个方法到底返回什么**（我们按 `basic_text` = 不可用处理，那是照文档写的） |

**U2 已于 2026-09-05 关闭**：三家模型全部对真实 endpoint 实测过，并因此改出三个真缺陷。
