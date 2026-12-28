# EvoWork 平台设计文档 —— 基于 OpenAI Codex 内核的实现方案

> **2026-10-11 独立会话通信决策补充（用户全部采纳）**：同项目根手动会话默认可发现，跨项目明确指定，无项目会话不组成隐式共享组；代理每次发送或读取正文需具体授权，完全访问不代答。只共享指定消息/必要摘要/文件引用，完整历史显式请求；目标空闲开始正常回合，忙碌排队，归档不唤醒。稳定请求 ID 关联自动最终回传与来源汇总，汇总不再自动回信，后续请求重新授权；断线核对，不盲目重发。经 K3 官方 MCP 与 K2 唯一适配层实现，不改执行内核。通信队列在本机；请求/回复进入参与会话已有模型上下文，按该会话选择的本机/外部模型拓扑处理，不新增模型服务商通道。细化见 [17](design/17-thread-communication.md)，实际验收见 status.md。

## 0. 文档信息

| 项               | 内容                                                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 版本             | v0.18（广告与产品推广视频生成：VID-Q1–VID-Q10 全部确认，修订 Q4、D9/K6 允许按需受控临时图床并新增 §10.1.14，来自 [29](design/29-ai-video-generation.md)）；v0.17 为手机端；v0.16 为敏感信息保护；v0.15 为 AI 图片 |
| 日期             | 2026-12-23（v0.18、v0.17）；2026-12-05（v0.16）；2026-10-06（v0.15）；2026-10-02（v0.14、v0.13）；v0.12–v0.7 于 2026-09-24；v0.6 于 2026-09-21 |
| 作者             | li.wang                                                                                                                                                                                          |
| 状态             | Q1–Q43、Q45、Q46 已决策，**当前唯一开放项为 Q44**；电脑操控 **CU-Q1–CU-Q6**、插件 Hub **HUB-Q1–Q11**（§10.1.7）、图片 **IMG-Q1–IMG-Q11**（§10.1.9）、OCR **OCR-Q1–OCR-Q12**（§10.1.10）、敏感信息保护 **SD-Q1–SD-Q15**（§10.1.11）、Windows 电脑操控 **CUW-Q1–Q12**（§10.1.12）、手机端 **M-Q1–M-Q10**（§10.1.13）、广告与产品推广视频 **VID-Q1–VID-Q10**（§10.1.14）均已全部确认。其它实现状态以 status.md 为准 |
| 本轮决策（v0.18） | **广告与产品推广视频生成（VID-Q1–VID-Q10）**：沿用 Skill + 受控 MCP + 本机服务 + 网关异步端点（不改内核），**V1 直接优先交付火山方舟 Seedance 2.x 异步视频生成**（协同已有 Seedream 锁首帧、原生声画同步、断点轮询恢复与桌面受控 `<video>` 预览），V2 叠加本机轻量 FFmpeg 拼接与品牌尾板包装，纯本地软件/图文程序化推广片（Remotion）降为低优先级 V3；**修订 Q4（纳入广告/产品推广视频，3D 仍不做）与 D9/K6（VID-Q9：厂商强制要求公网参考图 URL 时允许按需启用短时效受控临时素材图床，与 `identity` 隔离、用完即删，不构成 Q17 个人云盘）**；新增 §10.1.14 |
| 本轮决策（v0.17） | **手机端 iOS & Android（M-Q1–M-Q10）**：定位桌面遥控器与单据采集入口（不执行任务、不保存文件）；走可公有云/企业自托管的端到端加密（E2EE）WebSocket 中继（预留局域网直连抽象）；采用 `React Native + Expo (Prebuild)`，iOS 用 VisionKit，Android 走无 GMS 离线扫单；`identity` 登录 + 二维码公钥配对；表单模板归属技能，照片沿用 SD-Q12；新增 **D13**、K6 出网登记与 §10.1.13 |
| 本轮决策（v0.16） | **敏感信息保护（SD-Q1–SD-Q15）**：先实现方案 C（云端 `identity` / 企业网关发送前同格式仿真、返回流还原），预留方案 A 本机网关与策略包接口；WEB 管理端配置、浏览器内纯前端试跑与周期聚合统计；先审计再仿真；默认 fail-closed；新增 **D12** 与 §10.1.11 |
| 本轮决策（v0.15） | **AI 生图与编辑**：Seedream 优先、BYOK/已有私有服务；技能 + 图片 MCP + 本机服务 + 网关；单图生成/自然语言编辑/连续版本；具体范围上传授权、可选任务内连续授权、仅交互根任务、保留原图。修订 §6.8 的直接复用/零成本估计，并登记图片出网路径 |
| 本轮决策（v0.14） | **Q46 在线升级**：手动检查随时可用；已登录每天最多自动检查一次；未登录默认不自动检查（独立开关）；检查到只提示、不自动下载；不强制更新；企业管控照 HUB-Q11=A。请求不带账号令牌与设备 id。逐条见 §10.1.8 |
| 本轮决策（v0.13） | **插件 Hub（HUB-Q）**：EvoWork 签名的精选源算「官方内置」（Q5 措辞修订）· 并入 D9「企业私有源索引」· Q30 补充「显式触发例外」· 自建签名分发、开源技能经筛选管道收编、ChatGPT Apps 不接（K7）。逐条见 §10.1.7 |
| 本轮决策（v0.12） | **CU-Q6=A**：所有终端/命令行前端与 System Settings 整个 App 对 Computer Use 硬禁止，任何授权档不可覆盖；命令走既有 shell，系统设置交还用户                                                   |
| 本轮决策（v0.11） | **CU-Q5=A**：AX 正文与截图随本机任务历史留存并在首次使用前明确告知；归档不删除，真实删除任务必须清理 rollout、blob 与索引；结构化审计不复制正文                                               |
| 本轮决策（v0.10） | **CU-Q4=A**：支持浏览器 App，但普通网页优先 browser connector；Computer Use 只补 CDP 不可覆盖界面，并继承 origin、上传、下载、提交和数据外发策略                                             |
| 本轮决策（v0.9） | **CU-Q3=A**：允许用户选择“始终允许某 App”；只持久化应用准入，本机保存且可撤销，不跳过动作审批与硬禁止；未采纳 C 的“企业版一律禁用”                                                           |
| 本轮决策（v0.8） | **CU-Q2=A**：原生 Helper 与 `cua_repl` MCP server 随 macOS 基础包分发，但能力默认关闭；安装时不申请 TCC 权限，首次明确使用时才引导授权                                                           |
| 本轮决策（v0.7） | **CU-Q1=A**：电脑操控首版仅支持 macOS 14.4+；Windows UIA 与 Linux Wayland/X11 驱动作为后续独立能力，不进入首版                                                                                    |
| 本轮决策（v0.6） | **Q45**：Composer 常显模式从 Craft / Plan / Ask 换成 **请求批准 / 帮我批准 / 完全访问**。清单第三章的三项不再作为用户可选项；D8「不新增 ModeKind 枚举」仍成立                                                                 |
| 评估基线         | `openai/codex` main 分支 @ **`89a4eec6da`（2026-09-04）**；F1–F16 十六条内核断言已于 2026-09-05 在此提交上重新实测，同日实现 M2a 时新增 **F17 / F18**（两条推翻了详细设计 09 §3.2–3.3 的机制描述，已回写）。见 [详细设计集 README §4](design/README.md)；本文附录 A 的路径按此基线核对 |
| 输入文档         | `agent-platform-feature-list.md`（EvoWork 功能点清单）· [详细设计集 01–13](design/README.md)                                                                                                     |

---

## 1. 结论摘要

**可以用 codex 做内核，但只能当"内核"，不能当"产品"。**

| 维度     | 判断                                                                                                                                                                                                                                                  |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 功能覆盖 | 清单中约 **55–60%** 的能力 codex 已有实现，且深度普遍**超过**清单描述（尤其沙箱、审批、插件市场、子 agent）                                                                                                                                           |
| 需改造   | 约 **25%**（模型接入层、连接器目录、产物技能）                                                                                                                                                                                                        |
| 必须自建 | 约 **15–20%**（**整个前端**、**定时调度**、可视化渲染、文档解析入口、国内生态集成）                                                                                                                                                                   |
| 许可     | Apache-2.0，可商用闭源分发；须保留 `LICENSE`/`NOTICE`，**不得使用 Codex / OpenAI 品牌**                                                                                                                                                               |
| 主要风险 | ① 上游高速演进带来的 rebase 成本；② codex 为"编码 agent"优化，与"通用办公 agent"存在持续的假设摩擦；③ Q2 决策必须支持国内模型 —— 网关要为每家模型补齐 Responses API 全套语义（见 D2、M1、R1）；④ Q1=A 后调度与分发的可靠性成本由客户端承担（R9、R10） |

**核心策略：把 codex 当作不可变的执行内核（Execution Kernel），所有 EvoWork 特性通过官方扩展点注入，前端与调度层完全自建。**

---

## 2. 目标与非目标

### 2.1 目标

- G1 复用 codex 的 agent 循环、工具执行、沙箱、审批、上下文管理、会话持久化，不重写。
- G2 EvoWork 的差异化能力（办公产物、国内生态、定时自动化、可视化）以**插件/扩展/外部服务**形式实现。
- G3 对上游 codex 的侵入式修改控制在**可枚举的补丁清单**内（目标 ≤ 5 个文件、≤ 500 行）。
- G4 前端与内核之间只通过 **app-server JSON-RPC 协议**通信，不依赖 Rust 内部 API。

### 2.2 非目标（本期不做）

- N1 不重写 agent 循环、不替换 Responses API 协议。
- N2 不复用 codex 的 Apps/连接器目录（绑定 chatgpt.com，见 §5.4）。
- N3 不复用 Codex Cloud（云任务）。
- N4 不做第 15 章"下一代"方向的完整落地（但保留接口，见 Q12）。
- N5 不做 3D 生成；图片已实施，广告与产品推广视频纳入规划并已确认方案（Q4 修订，见 §6.8 与 [29](design/29-ai-video-generation.md)）。
- N6 不做公开技能市场：v1 只有官方内置技能 + 企业私有源（Q5 已决策，见 §6.3）。**「官方内置」含 EvoWork 签名的精选源**（HUB-Q1，2026-10-02，见 [13](design/13-plugin-hub.md)）；仍不接受第三方提交、不做评分。
- N7 不做国内生态集成：腾讯文档 / ima / 乐享 / 企业网盘上传本期全部不做（Q9 已决策，见 §6.5）。
- N8 不做**个人云端存储**（Q17，v0.4）：资料库的配额条是本机磁盘占用，没有"升级"入口。
- N9 不做**团队空间的双向协作**与**「与我共享」收件箱**（Q19，v0.4）：团队空间是只读订阅。
- N10 不做**积分 / 成长 / 运营活动体系**（Q18，v0.4）：只保留配置驱动的布局插槽，默认关闭，且不带任何行为回传。

---

## 3. 能力基线盘点

图例：**[复用]** 直接可用 · **[改造]** 需适配/扩展 · **[自建]** 零基础

### 3.1 核心能力（清单第一章）

| 清单能力                    | 状态       | codex 对应                                                | 说明                                                            |
| --------------------------- | ---------- | --------------------------------------------------------- | --------------------------------------------------------------- |
| 理解自然语言 / 自主规划执行 | [复用]     | `codex-rs/core` agent 循环                                | 成熟                                                            |
| 本地文件操作                | [复用]     | `codex-rs/file-system`、`apply-patch`                     | 含 diff 应用、审批                                              |
| 多任务并行                  | [复用]     | `ThreadManager` + `spawn_subagent`                        | `codex-rs/ext/agent/src/lib.rs`                                 |
| 多模态任务处理              | [改造]     | 见 §3.5                                                   | 文档/PPT/表格产物技能不在仓库                                   |
| 结果可交付                  | **[自建]** | `core-plugins/src/artifact_operation.rs` **仅作约定参考** | 内核既无生成逻辑，其识别逻辑也用不上：见 D6 的 v0.4 修订（F10） |

### 3.2 工作模式（清单第三章 → Q45 审批三档）

清单第三章原来的 Craft / Plan / Ask 是协作风格。**Q45（2026-09-21）把 Composer 一级模式换成审批松紧**，对齐内核已有的权限 profile + `AskForApproval` + `ApprovalsReviewer`，不再让用户先选「先想还是先做」。

| 现产品档（Q45）     | 状态   | 内核对应                                                                                                                                                                                                 |
| ------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 请求批准（默认）    | [复用] | `permissions: evowork-workspace` + `approvalPolicy: on-request` + `approvalsReviewer: user`（`AskForApproval` 是 kebab-case；`onRequest` 会被内核以 -32600 拒绝）                                      |
| 帮我批准            | [复用] | 同上，但 `approvalsReviewer: auto_review`（`turn.rs:218`；Guardian 自动审查，只把判定为风险的动作交给人）                                                                                                  |
| 完全访问            | [复用] | 线上 `permissions: :danger-full-access`（命名档不能 `extends` 这个内置档，否则 -32600）+ `approvalPolicy: granular`（2026-09-28 从 `never` 改：只放行规则 prompt 与危险命令的审批，其余同 `never`）+ 二次确认；产品 id 仍记 `evowork-full`。**硬拦截清单仍生效**（§6.11 / 10 §2.3；hook 2026-09-28 才真正接进内核） |

**Q45 修订（2026-09-28，外部测试 D1 组复现后用户决定）**：删除类命令（`rm` / `rmdir` / `unlink`）在三档里都要先问，
落成内核目录 `rules/evowork.rules` 的 execpolicy prompt 规则 —— 配置层扩展，不是补丁（K1 预算不变）。
**只覆盖纯命令序列**：带重定向的脚本（覆盖写入、组合命令）内核不按段匹配规则，扩展点做不到，完整覆盖需要内核补丁（未排期）。
细节与已知缺口见 10 §2.4。

清单原三项的下落：

| 清单能力          | Q45 之后                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Craft（你说我做） | 不再作为一级模式。三档的 `collaborationMode` 都走 `ModeKind::Default` + `config/modes/craft.md`（执行指令），默认档是「请求批准」                                   |
| Plan（先想再做）  | 不再作为一级模式。内核 `Plan` item 仍渲染；「规划中」只按是否存在 `plan` item 派生，不靠用户先选 Plan                                                              |
| Ask（只谈不动）   | 不再作为一级模式。`evowork-ask` 与 `config/modes/ask.md` 保留给 Q20 助理（入口仍下架）；Composer 不提供只读讨论档                                                   |

> 相关定义：`codex-rs/protocol/src/protocol.rs`（`AskForApproval` / `SandboxPolicy`）、`codex-rs/protocol/src/config_types.rs:673`（`ModeKind`，仅 `Plan | Default`）、`app-server-protocol/src/protocol/v2/shared.rs:244-249`（`ApprovalsReviewer = user \| auto_review`）、`v2/turn.rs:218`（`turn/start.approvals_reviewer`）。
>
> **v0.4 修订（依据 F1，M1）仍成立**：不需要给内核加 `ask.md` 模板，P3 补丁保持删除。Q45 之后 Composer 主路径甚至不再下发 ask 指令。
>
> **v0.6 修订（Q45）**：D8「不新增 ModeKind 枚举」不变；变的是用户面对的三档语义。`ext/` 里「Ask 要在 ToolContributor 层过滤写工具」降为内部只读路径的要求，不再挡 Composer 主路径。

### 3.3 任务管理与对话（清单第四、五章）

| 清单能力                     | 状态       | codex 对应（app-server 方法）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 任务列表 + 分页              | [复用]     | `thread/list`（支持 cursor、`sortKey`、`cwd`、`archived`、`searchTerm`）                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 搜索任务标题                 | [复用]     | `thread/list` 的 `searchTerm` / `thread/search`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 对话内搜索                   | [复用]     | `thread/searchOccurrences`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 按状态/日期筛选              | **[自建]** | `thread/list` **既无状态过滤也无日期区间过滤**（参数只有 cursor / limit / sortKey / sortDirection / archived / sectionId / projectId / cwd / searchTerm / parentThreadId / ancestorThreadId / modelProviders / sourceKinds / originators，`v2/thread.rs:1368-1439`）；且 `ThreadExtra` 是空结构体、`thread/metadata/update` 只能改 projectId / gitInfo（`v2/thread_data.rs:167`、`v2/thread.rs:979-991`）—— **协议没有客户端元数据槽**。需本机 `thread_projection` 投影表（详细设计 09 §4.1、04 §2）。**v0.4 修订（F8/F9，M2）** |
| 置顶 / 文件夹分组            | [复用]     | `threadSection/*`（含内置 pinned 分区、手动排序 `section_position`）                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 重命名                       | [复用]     | `thread/name/set`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 归档 / 取消归档 / 删除       | [复用]     | `thread/archive`、`thread/unarchive`、`thread/delete`                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 打开所在文件夹               | [自建]     | 前端本地能力                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 分享任务（公开链接）         | [自建]     | 需服务端托管；Q10 已决策：显式授权后上传，默认关闭 + 链接有有效期                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 继续处理已完成任务           | [复用]     | `thread/resume`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 从中途分叉                   | [复用]     | `thread/fork`（支持 `beforeTurnId`、`ephemeral`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 中断 / 中断后补充            | [复用]     | `turn/interrupt`、`turn/steer`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 追问排队                     | [复用]     | `thread/queue/*`（FIFO、可重排、可编辑）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 粘贴截图 / 上传图片          | [复用]     | `UserInput::Image` / `LocalImage`（`codex-rs/protocol/src/user_input.rs:15`）                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 上传 PDF/Word/Excel/ZIP      | [自建]     | **`UserInput` 无文档类型**，需前置解析管道，见 §6.7                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `@` 引用文件/技能/规则       | [复用]     | `UserInput::Skill` / `Mention` + `file-search` 模糊搜索                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 执行过程展示                 | [复用]     | `item/*` 事件流（`agentMessage`/`plan`/`reasoning`/`commandExecution`/`fileChange`）                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 工作空间文件视图             | [复用]     | `fs/*` 工具 + `fs/watch`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 变更视图（本次任务改了什么） | [复用]     | `fileChange` item + `codex apply`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 内置浏览器预览               | [改造]     | `BrowserUseConfig` 只是**权限策略层**，真实浏览器需外部 MCP server                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 语音交互                     | [复用]     | `thread/realtime/*`（WebSocket / WebRTC，text/audio 双模态）                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### 3.4 技能与专家（清单第八、九章）

| 清单能力                                   | 状态   | codex 对应                                                                                                                    |
| ------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| 技能加载（用户级/项目级）                  | [复用] | `codex-rs/skills`、`ext/skills`；根目录：`<config>/skills`、`~/.agents/skills`、`<project>/.agents/skills`                    |
| 动态技能选择                               | [复用] | `ext/skills/src/dynamic_skill_selector.rs`                                                                                    |
| 技能市场（搜索/安装/升级）                 | [复用] | `core-plugins/src/marketplace*.rs`、`npm_source.rs`、`plugin_bundle_archive.rs`；**Q5：v1 只接企业私有源与 EvoWork 精选源（HUB-Q1），不建公开 registry**；分发与审计不走内核市场（内核不验插件签名、装不了专家），见 [13 §3](design/13-plugin-hub.md) |
| 技能安全审计（P0/P1/P2）                   | [改造] | `ext/guardian-v2` 有风险分级与可信白名单，需映射到 P0/P1/P2 语义                                                              |
| 自定义技能创建                             | [复用] | 内置示例技能 `skill-creator`、`plugin-creator`（`codex-rs/skills/src/assets/samples/`）                                       |
| 内置办公技能（文档/表格/PPT/图片/视频/3D） | [自建] | **不在仓库**，从 OpenAI 私有市场下载；本期做文档/表格/PPT/图表 + 图片，**视频与 3D 不做**（Q4）                               |
| 专家中心（100+ 角色）                      | [改造] | `codex-rs/agent-roles`（TOML 定义，每角色可带独立 config 层）；角色内容需自建                                                 |
| 专家推荐                                   | [自建] | 需推荐逻辑                                                                                                                    |
| 多角色协作                                 | [复用] | `spawn_subagent` + `thread/list?ancestorThreadId` 谱系查询                                                                    |

### 3.5 连接器与 MCP（清单第十章）

| 清单能力          | 状态   | codex 对应                                                                                                             |
| ----------------- | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| MCP 协议支持      | [复用] | `mcp-server`（对外）、`rmcp-client`（对内）、`ext/mcp`                                                                 |
| MCP 工具权限策略  | [复用] | `connectors/src/app_tool_policy.rs`                                                                                    |
| 200+ 第三方连接器 | [自建] | codex 的 Apps 目录**硬编码 chatgpt.com**（`connectors/src/lib.rs:484`），一个都拿不到；**Q9 已决策本期只做浏览器 MCP** |
| 连接器推荐        | [自建] | **本期不做**（Q9）                                                                                                     |
| 安全信任机制      | [复用] | 新增连接器需显式信任 + `permission_request` hook                                                                       |

### 3.6 记忆、可视化、自动化（清单第七、十一、十二章）

| 清单能力                    | 状态       | codex 对应                                                                               |
| --------------------------- | ---------- | ---------------------------------------------------------------------------------------- |
| Codex 本机记忆              | [复用]     | `[features] memories`；`config/read` / `config/batchWrite`；`memory/status` / `memory/reset` |
| 项目长期指令                | [复用]     | `AGENTS.md` 层级加载；与自动提取的记忆是两套独立机制                                      |
| ChatGPT 云端记忆            | [不接入]   | ChatGPT Web 与本机 Codex 记忆相互独立；EvoWork 当前不伪装成可同步的 `MemoryBackend`          |
| 历史对话检索                | [复用]     | `thread/searchOccurrences` + `thread/list`                                               |
| **定时执行 / Automations**  | **[自建]** | **全仓库无 cron/scheduler，零基础**                                                      |
| 可视化（SVG/HTML/Chart.js） | [自建]     | 无渲染层（本属前端职责）                                                                 |

### 3.7 安全与隐私（清单第十四章）

这是 codex **强于**清单描述的部分，建议直接继承并对外宣传。

| 能力             | 状态   | codex 对应                                                                                                                                                                                                                     |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 三平台沙箱       | [复用] | `linux-sandbox`（landlock/seccomp）、`windows-sandbox-rs`、macOS Seatbelt                                                                                                                                                      |
| 命令白名单 DSL   | [复用] | `codex-rs/execpolicy`（`codex execpolicy` 子命令可独立校验）                                                                                                                                                                   |
| 网络出口管控     | [复用] | `codex-rs/network-proxy`、`SandboxPolicy` 的 `network_access`                                                                                                                                                                  |
| 高危操作二次确认 | [复用] | `AskForApproval::Granular`、`permission_request` hook                                                                                                                                                                          |
| 提示注入防护     | [复用] | **`ext/guardian-v2`**：独立安全审查 subagent，动作风险分级 + 审查证据留存                                                                                                                                                      |
| 凭据管理         | [复用] | `codex-rs/secrets`、`keyring-store`                                                                                                                                                                                            |
| 策略即代码       | [复用] | `codex-rs/hooks` 12 类事件：`pre_tool_use`、`post_tool_use`、`permission_request`、`pre_compact`、`post_compact`、`session_start`、`session_end`、`user_prompt_submit`、`subagent_start`、`subagent_stop`、`stop`、`interrupt` |
| 管理员强制策略   | [复用] | `requirements.toml` + `allow_managed_hooks_only`                                                                                                                                                                               |
| Agent 密码学身份 | [复用] | `codex-rs/agent-identity`（ed25519 + JWT）、`workload-identity`                                                                                                                                                                |

### 3.8 界面（清单第十三章）

| 清单能力                            | 状态       | 说明                                                                                                                                                                                                                                        |
| ----------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 侧边栏 / 对话区 / 结果区            | [自建]     | 仓库内只有 TUI（`codex-rs/tui`）。桌面 App 与 VS Code 扩展**闭源**，`codex app` 仅下载安装器                                                                                                                                                |
| **资料库（一级入口）**              | **[自建]** | **v0.4 新增行**：清单把它拆散在第 6 / 12 章，但真实产品里是与「任务」同级的一级入口（三栏 + 索引 + 全文搜索）。Codex 记忆控制在「设置 → 个性化」，资料库不直读内核生成文件。工作量见 §8 M8，设计见 [06 资料库](design/06-library.md) |
| **场景包（首页 SegmentedControl）** | **[自建]** | `collaborationMode/list` 返回**硬编码** builtins（仅 plan + default，不读配置：`models-manager/src/manager.rs:322`、`collaboration_mode_presets.rs:16`，F3）。场景目录由 EvoWork 持有，每次 `turn/start` 展开为完整参数下发（设计 03 §2.3） |

---

## 4. 总体架构

### 4.1 分层图

```
┌──────────────────────────────────────────────────────────────────────┐
│  L4  EvoWork 前端（100% 自建）                                        │
│  ┌────────────┬────────────────────────┬────────────────────────┐    │
│  │ 侧边栏      │ 对话区                  │ 结果区                  │    │
│  │ 任务/空间   │ 消息流 · 输入 · 引用     │ 产物 · 文件 · 变更 · 预览│    │
│  │ 分组/置顶   │ 中断 · 追问 · 语音       │ Visualizer(SVG/Chart)  │    │
│  └────────────┴────────────────────────┴────────────────────────┘    │
└───────────────────────────────┬──────────────────────────────────────┘
                                │  app-server JSON-RPC v2（同机 stdio / localhost）
┌───────────────────────────────┴──────────────────────────────────────┐
│  L3  EvoWork 本机常驻服务（Q1=A：随桌面 App 分发，与内核同一台机器）    │
│  ┌──────────────┬──────────────┬──────────────┬──────────────────┐  │
│  │ Scheduler    │ 文档解析管道  │ 产物索引      │ 策略/配额/审计    │  │
│  │ 本机 cron    │ PDF/Office→MD│ 本机 sqlite   │ 本机执行 + 缓冲   │  │
│  │ 常驻 + 唤醒  │ 原始文件不出机│ 文件系统为真源│ 离线可用          │  │
│  └──────────────┴──────────────┴──────────────┴──────────────────┘  │
└───────────────────────────────┬──────────────────────────────────────┘
                                │  HTTPS · 控制面常连；数据面仅在显式授权时开启
┌───────────────────────────────┴──────────────────────────────────────┐
│  L3′ EvoWork 云端（薄 —— Q1=A 下只保留必须联网的四件事）              │
│  ┌──────────────┬──────────────┬──────────────┬──────────────────┐  │
│  │ 账号/租户    │ 企业私有源索引│ 产物分享托管  │ 审计汇总/策略下发 │  │
│  │ 配额·授权    │ (Q5：无公开市场)│显式授权+有效期│ 签名策略包       │  │
│  └──────────────┴──────────────┴──────────────┴──────────────────┘  │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │ Responses API 网关（Q2：国内模型 / Anthropic → Responses，按租户审计）│ │
│  └────────────────────────────────────────────────────────────────┘  │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────┴──────────────────────────────────────┐
│  L2  EvoWork 扩展包（插件形态，随产品分发）                            │
│  ┌───────────────┬────────────────┬───────────────┬───────────────┐ │
│  │ 办公产物技能   │ 专家角色包      │ MCP 连接器集   │ Hooks 策略包   │ │
│  │ ppt/doc/xlsx  │ agents/*.toml  │ 飞书/企微/钉钉 │ 审计·配额·合规 │ │
│  │ /pdf/图表     │ 100+ 角色       │ 腾讯文档/浏览器│               │ │
│  └───────────────┴────────────────┴───────────────┴───────────────┘ │
└───────────────────────────────┬──────────────────────────────────────┘
                                │  extension-api / plugin manifest / MCP
┌───────────────────────────────┴──────────────────────────────────────┐
│  L1  codex 内核（Apache-2.0，尽量不改，跟随上游）                      │
│  core · tools · thread-store · rollout · skills · agent-roles         │
│  sandboxing · execpolicy · guardian-v2 · hooks · memories · goal      │
│  app-server · otel · plugin marketplace                              │
└──────────────────────────────────────────────────────────────────────┘
```

### 4.2 一次「定时生成周报」的完整数据流

```
① 本机 Scheduler 到点触发（桌面 App 常驻进程；cron + validFrom/validUntil + ACTIVE）
        ↓  机器休眠/关机错过的触发按 misfire 策略补偿（D5）
        ↓  幂等键 = automation_id + fire_time（本机 sqlite 唯一索引，无需分布式锁）
② 服务层调用 app-server: thread/start { cwd: <工作空间>, collaborationMode: craft }
        ↓
③ turn/start { input: [Text(任务描述), Mention(@周报模板技能)] }
        ↓
④ codex 内核：加载 AGENTS.md → 选中技能 → 规划 → 调工具
        ↓  每个工具调用前触发 pre_tool_use hook（审计+配额）
        ↓  高危动作经 guardian-v2 风险分级；命中则 permission_request
⑤ 产物技能生成 report.docx  →  fileChange item 上报
        ↓
⑥ 本机服务监听 item/completed，识别产物 → 写入本机产物索引（类型/版本/所属任务）
        ↓  产物本体始终留在工作空间目录，不上传（K6）
⑦ turn/completed → Scheduler 写本机执行历史（成功/失败/token 消耗）
        ↓  仅统计摘要（无 prompt、无文件内容）按策略上报云端配额/审计
        ↓
⑧ 前端收到 thread/status/changed，结果区刷新产物卡片
```

---

## 5. 关键设计决策

### D1 —— 不 fork 核心逻辑，走官方扩展点

**决策**：所有 EvoWork 功能通过 `codex-rs/ext/extension-api` 的 contributor 机制注入，而非修改 `core`。

可用的注入点（`ext/extension-api/src/lib.rs`）：

| Contributor                  | 用途                                                         |
| ---------------------------- | ------------------------------------------------------------ |
| `ToolContributor`            | 注册新工具（如"生成图表"、"上传到腾讯文档"）                 |
| `ContextContributor`         | 注入上下文片段（如租户策略、工作空间记忆）                   |
| `ThreadLifecycleContributor` | 会话启停钩子（`ThreadStart`/`Ready`/`Resume`/`Stop`/`Idle`） |
| `ApprovalReviewContributor`  | 自定义审批评估逻辑                                           |
| `McpServerContributor`       | 动态贡献 MCP server                                          |
| `SkillInvocationContributor` | 技能调用拦截                                                 |
| `TokenUsageContributor`      | 成本计量（对接配额）                                         |
| `ConfigContributor`          | 配置层贡献                                                   |

**理由**：这是 codex 自己内部功能（guardian、goal、memories、web-search、image-generation 全部）使用的正规接口，稳定性远高于 `core` 内部 API。

**代价**：`ext/extension-api` 是 Rust crate，写扩展需要 Rust 能力；纯脚本能力只能走 plugin/MCP。

### D2 —— 模型接入 = 独立的 Responses API 网关

**2026-12-16 补充 · 官方 Responses 接口（D2 / K5 / K6）**。设置页和租户管理端允许用「OpenAI 官方 API」标明用户选择的实际服务商，产品品牌仍为 EvoWork。仅在用户选择并测试连接或调用模型时，由桌面主进程或服务端向 `https://api.openai.com/v1` 发起带密钥的 `GET /models` 或 `POST /responses`。后者经网关处理，使用上游型号、流式返回、`store: false`。用户点击「查看文档」才打开 `developers.openai.com`。不新增默认模型，不从内核读取凭据。

> **Q2 已决策（2026-09-03）：必须支持国内模型。** 网关因此不是"薄转发"而是**全量协议适配层**，工作量由 6 上调到 8 人周（§8 M1、§9 R1）。**Q16 已决策：P0 三家 = DeepSeek · Kimi · GLM-5.3-flash**（各约 1–1.5 人周适配，合计 3–4.5 人周，含在 M1 的 8 人周里）。
>
> **Q14 已决策：网关云端统一托管为主，另提供企业私有部署包。** 企业可按租户策略留存客户消息与模型回复，默认关闭，见[对话内容审计方案](design/25-conversation-audit.md)（企业 Kafka 版已实现）。应用日志、APM 与错误上报只记录运行元数据。私有部署形态下厂商密钥由客户自持，EvoWork 云完全不接触 prompt。

**决策**：不改 codex 的模型层，在外部部署一个协议网关，把国内模型 / Anthropic 的 API 翻译成 OpenAI **Responses API**。codex 侧只配置 `model_providers.evowork.base_url` 指向网关。

**关键事实**：`wire_api = "chat"` 已被上游移除（`codex-rs/model-provider-info/src/lib.rs:58`），只支持 Responses API。内置 provider 仅 OpenAI / Amazon Bedrock / Ollama / LMStudio。

**理由**：把协议差异隔离在一个可独立测试、可独立扩容的服务里，避免污染内核、避免每次 rebase 冲突。

**代价**：网关必须实现 Responses API 的**流式语义**、**工具调用**、**reasoning 段**、**prompt cache 语义**。这是本方案**最容易被低估的工作量**（见 §8 M1）。

**每接一家国内模型必须补齐的语义矩阵**（缺一项都会在真实任务里暴露）：

| 语义                                         | 国内模型现状               | 网关的补齐方式                                                        |
| -------------------------------------------- | -------------------------- | --------------------------------------------------------------------- |
| 流式事件序列（`response.*` 增量事件）        | 多为 OpenAI Chat 风格 SSE  | 事件重排，`item_id` / `output_index` 由网关自行编号                   |
| 工具调用（并行调用、增量 arguments）         | 支持度参差，部分不支持并行 | 不支持并行时降级为串行并在网关合并；arguments 分片重组                |
| reasoning 段 / `encrypted_content`           | Chat thinking 有 `reasoning_content`，无 `encrypted_content` | 有思维链的映射为 `reasoning` item；无则留空占位，**不得伪造**。下一轮把 `summary` 挂回 Chat assistant 的 `reasoning_content`（thinking 模式强制回传），**不得**塞进 `content` |
| prompt cache（`prompt_cache_key`、命中计费） | 少数支持且语义不一         | 网关维护映射；不支持时如实上报 0 命中，避免配额口径失真               |
| 多模态输入（图片）                           | 支持度参差                 | 不支持时网关明确报错，由前端回落到"本地 OCR + 文字描述"（受 Q3 约束） |
| token 用量口径                               | 各家计数方式不同           | 统一换算为内核 `TokenUsage`，供 `TokenUsageContributor` 计量          |

**P0 三家的已知适配重点**（Q16，动手前按当时的实际 API 重新核对，各家迭代很快）：

**2026-10-23 执行效果修正规格**：只有上游明确以 `stop` / `tool_calls` 结束、且工具参数是完整 JSON 对象时，网关才能发送 `response.completed`。EOF / `[DONE]` 不能替代业务结束原因；缺失结束原因按连接中断处理，长度截断、内容过滤和畸形参数明确失败，保留已流出的文字但不提交残缺工具调用。已有合法结束原因时允许省略 `[DONE]`。失败不会自动执行工具。

**同日补充 P1 边界**：非流式上游的完整 JSON 经同一翻译器转换，保留文字、思维链、工具调用、结束原因与用量，不因缺少 SSE 前缀丢弃。非流式正文上限 8MiB、错误正文上限 64KiB；从收到响应头到读完整体采用首片等待预算作为总期限，并受片间空闲预算与客户端取消约束，超时或超限掐断上游。错误正文读取失败仍按原 HTTP 状态映射，不能把 401 变成可重试错误。托管转发在请求中止或响应连接提前关闭时立即取消上游，并释放读取器；正常响应结束不触发错误取消。

推理强度经网关转换成 Chat 顶层 `reasoning_effort`，按协议类型和确切模型名适配。依据 2026-10-23 的 [DeepSeek](https://api-docs.deepseek.com/guides/thinking_mode/)、[Kimi](https://platform.kimi.ai/docs/api/chat)、[GLM](https://docs.bigmodel.cn/api-reference/模型-api/对话补全) 官方参数文档：P0 三家支持 low / high / max；DeepSeek 按厂商规则 minimal→low、medium/xhigh→high、ultra→max，另支持 none；Kimi K3 / GLM-5.3 Flash 的 minimal→low、medium→high、xhigh/ultra→max 是产品映射，目录明确说明。未核实支持的模型不冒传参数，目录提示使用厂商默认值，并记录能力降级；不把“能显示思维链”当成“可调推理强度”。本次文档核对不是厂商实测。

| 模型          | 适配重点                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------- |
| DeepSeek      | [思考模式](https://api-docs.deepseek.com/guides/thinking_mode/#tool-calls)下，只要发往 Chat 的请求带 `tools`，就回传所有回合已有的 `reasoning_content`，包括未调工具的回复。无工具时可省略旧回合推理。 |
| Kimi          | 长上下文是卖点，但 cache 与计费口径要单独核对；注意工具调用的并行支持度                                     |
| GLM-5.3-flash | **flash 属轻量档**，工具调用稳定性与长指令遵循通常弱于旗舰档 —— M0 就该拿它验证最差情况，而不是等到 M1 末期 |

> ⚠️ 选型提示：P0 名单里给的是"厂商 + 具体型号"，而办公产物（PPT 排版、表格计算）对指令遵循要求高。若 GLM-5.3-flash 在 M0 的产物质量验证中不达标，应当及早换成同厂旗舰档，而不是靠技能模板硬扛（关联 R4）。

**DeepSeek 实测结果（2026-09-05，`scripts/verify-provider.mjs` 对 api.deepseek.com）** —— 上表"动手前重新核对"的第一次兑现。三个型号（`deepseek-chat` / `deepseek-reasoner` / `deepseek-v4-flash`）全部可用，19 条断言全通过，其中**三条与原先的假设不一致**：

| # | 原先的假设 | 实测 | 影响 |
| --- | --- | --- | --- |
| 1 | `deepseek-reasoner` 不支持并行工具调用 | **支持** —— 一次返回 `get_weather` + `get_time` 两个 `tool_calls` | 能力表已订正。原值会让网关做一次没必要的串行化降级 |
| 2 | 名字带 flash 的是轻量非推理档 | `deepseek-v4-flash` **是推理模型**（流式 65 帧里 44 帧 `reasoning_content`） | 按名字猜会让 `from-chat.ts` 走进"上游给了思维链但能力表说没有"分支，**推理段整块丢掉** |
| 3 | usage 帧的 `choices` 是空数组（OpenAI 形状） | usage 帧**同时带 `choices`、`delta.content` 与 `finish_reason`** | 若按"看到 usage 就跳过这一帧"写，会丢掉最后一段文本。现有实现先取 usage 再遍历 choices，不受影响 |

其余实测确认：流式增量在 `choices[0].delta.content`；工具调用首帧带 `id` + `function.name`、后续帧只带 `arguments` 片段；cache 口径是 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`（不是 OpenAI 的 `prompt_tokens_details`，两者 DeepSeek 都给）；未知模型返回 400 + `error.code = invalid_request_error`，能映射为永久性错误（映射不上会被内核当成可重试）。

> **2026-09-08**：thinking 模式的下一轮请求必须带回上一轮的 `reasoning_content`。这不是 Codex 的缺口 —— 内核已经把 Responses 的 `reasoning` item 放进下一轮 `input`。网关原先按「Chat 没有对应字段」把该 item 丢掉，DeepSeek 回 `The reasoning_content in the thinking mode must be passed back to the API.` 并让整个回合失败。修在 `services/gateway` 的 `to-chat.ts`：推理模型把 `summary` 挂到对应 assistant 上，仍然不塞进 `content`、不伪造 `encrypted_content`。
>
> **2026-10-22 订正**：对 `deepseek-flash` 重新实测，**之前用户回合**的 `reasoning_content` 去掉照常 200（输入 token 433 → 417，差的正是那段思维链），同一回合内去掉这次也是 200。思维链是长任务上下文的最大头（10-12 那次 16 页 PPT 会话里占 43%，截图几乎不占：一张图只计 1–2K token），当时网关对 DeepSeek 只回传当前回合的思维链。此做法已于 2026-12-17 调整。**同日拿到 Kimi / GLM 的密钥后扩到 P0 三家**：`scripts/verify-provider.mjs --reasoning true` 新增 ⑦，按真实 agent 的形状（回合里调工具）搭两个用户回合，验「去掉上一回合 → 200、回复有效、输入变少」与「本回合工具循环里保留本回合、去掉上回合 → 能收尾」，`glm-5.3-flash` 3/3、`kimi-k3` 3/3、`deepseek-flash` 2/2；真窗口多轮用例（C3 中途改需求、征求同意后第二回合接着改）GLM 2/2、Kimi 2/2。通用兼容接口（`private`，MiMo 等）没验过，照原样回传；新加一家先跑 ⑦。
>
> **2026-12-17 修正**。网关在组装消息前决定是否省略推理，防止仅有推理的历史记录变成空的 `assistant`。带工具的 DeepSeek 请求按上表处理，托管服务也将流式推理写回完整的 `reasoning` 条目。无正文的工具调用及其结果仍按 ID 配对。Kimi 与 GLM 继续省略之前用户回合的推理。

> **2026-09-06 下架 `deepseek-chat` 与 `deepseek-reasoner`。** 目录里 DeepSeek 只留 `deepseek-v4-flash`。
> 上面这段实测记录**保留不删** —— 它是"探针订正了三处假设"的证据，与型号在不在目录里无关。
> 下架理由是产品侧的：`deepseek-v4-flash` 在能力位上是另两者的超集（推理 + 并行工具 + cache），
> 一家占三行只是让用户多做两次没有分辨依据的选择。
> 连带改了三个场景包的默认模型（`config/scenarios/*.toml` 与 `scenario.ts` 的内置副本）——
> 漏改的话每次启动都会弹一条"场景默认的模型当前不可用"，而那句话该留给真正配错的用户。

**Kimi 与 GLM 实测结果（2026-09-05 同日拿到另两把 key）** —— 三家至此全部跑通，Q16 名单的协议语义部分收口：

| 维度 | DeepSeek（chat / reasoner / v4-flash） | Kimi（kimi-k3） | GLM（glm-5.3-flash） |
| --- | --- | --- | --- |
| 流式增量 | `choices[0].delta.content` | 同 | 同 |
| **推理** | chat 无；reasoner / v4-flash 有 | **有**（64 帧里 61 帧） | **有**（65 帧里 64 帧） |
| 并行工具调用 | 三个型号都支持 | 支持 | 支持 |
| **cache 字段** | `prompt_cache_hit_tokens`（顶层） | **`cached_tokens`（顶层）** | `prompt_tokens_details.cached_tokens`（嵌套） |
| usage 帧的 `choices` | **非空**（带 delta + finish_reason） | 空数组（OpenAI 形状） | **非空** |
| **图片输入** | v4-flash **接受但看不见**（HTTP 200 + "无法识别"） | **真能看**（32×32 纯红图答"红色"） | **真能看** |
| 未知模型的错误 | 400 + `code=invalid_request_error` | **404 + 只有 `type`，无 `code`** | 400 + `code="1214"` |

这一轮实测**改出了三个真缺陷**（都不是"写得不好"，是会让用户遇到坏行为的）：

1. **Kimi 的 404 会被内核无限重试。** 错误体里没有 `code`、语义在 `type` 里，而映射只看 `code`；查不到就落到"原样返回"，内核对映射不上的错误一律当可重试（`sse/responses.rs:461-470`）。修法两处：`code` 缺失时回退到 `type`；401/403/404 一并列入永久状态码。
2. **Kimi 的 cache 命中永远显示 0。** 它把命中数放在 usage 顶层的 `cached_tokens`，而规范化只认另两种写法。这条不会报错 —— 0 是"不支持 cache"的合法取值，所以漏读不会有人发现。
3. **三家主力型号全是推理模型**，而能力表按"旗舰才推理、flash 是轻量档"的直觉写了三个 `false`。标错的后果是推理段整块不显示，用户只觉得这模型不动脑子。

另外两条值得记的观察（不是缺陷，是选型信息）：

- **`imageInput` 有三种结局，不是两种**：真能看（Kimi / GLM）· 明确拒绝 · **接受请求但看不见**（deepseek-v4-flash）。第三种最危险，因为它不报错，只能靠能力表拦在前面 —— 这正是 D2「降级必须显式」要防的形态。
- **推理模型会吃掉 `max_tokens`**：给 64 token 预算时 DeepSeek 与 GLM 都返回**空 content**（预算全被思维链花完，`finish_reason` 仍是 stop）。调用方按非推理模型的经验设小预算，拿到的是"模型没回话"而不是报错。

能力表用 `verified` / `verifiedAt` / `unverified` 三个字段区分"验过什么、没验什么"，并由能力端点透出。`maxContextTokens` 要塞满上下文才能测，五个型号都仍在 `unverified` 里。（2026-10-05：`deepseek-flash` 用超长合成请求读出了厂商报的上限 1,048,576，移出 `unverified`；其余仍在。）

> **2026-09-26：能力表收敛成一张，并补进 `deepseek-flash`。** 用户在设置页加了
> `deepseek/deepseek-flash` 与 `moonshot/kimi-k3`，两条在模型下拉里都把「读图」画成灰色划除 ——
> 而 kimi-k3 能读图正是上表那次实测的结论。原因是能力位当时有三条来路
> （① 层实测表 · ②' 层写死的常量 · ③ 层的保守默认），**后两条无条件把高级能力写成 false**，
> 于是同一个型号换一层进来就失忆了。现在三层共用
> [`services/gateway/src/known-models.ts`](../services/gateway/src/known-models.ts)
> 这一张按 (协议适配类型, 上游模型名) 索引的表，`P0_MODELS` 从它派生；详见
> [11 §4.1.1](design/11-account-and-models.md)。
>
> **`deepseek-flash` 与上表的 `deepseek-v4-flash` 不是同一个型号**（2026-09-26 时如此；2026-10-05 起后者退役、旧名路由到前者，见下文同日条目）。前者是厂商文档
> （api-docs.deepseek.com 的视觉指南，2026-09-26 核对）里**原生支持视觉**的那个，
> 视觉能力最早以 `deepseek-v4-flash-vision-exp` 发布；后者就是上表"接受但看不见"的那个，
> 仍然留在能力表里且 `imageInput: false` —— **下架的是目录条目，不是能力知识**。
> 表里每条结论标 `evidence`：实测过的是 `probe` + 日期，只读过文档的是 `vendor-doc`
> 且 `verified` 仍是 false（U2 的教训：文档说支持与真的能用能差出一个缺陷）。

> **2026-09-26（同日稍后）：`deepseek-flash` 与 `kimi-k3` 实测收口，各 23 条全通过。**
> **两家都真的能看图**（32×32 纯红图都答出"红"）—— 判据是答没答对颜色，不是 HTTP 200，
> 因为"接受但看不见"回的也是 200。`deepseek-flash` 因此从 `vendor-doc` 升为
> `probe`（2026-09-26），`unverified` 只剩 `maxContextTokens`。
>
> 同一轮给探针补了两节：**③b 并行工具调用**（`parallelToolCalls` 是三家都写着 true、
> 却从没被测过的一项）与 **⑥ cache 命中时的字段名**（原来只验过未命中的形状）。
> 并**订正上表的一处口径**：`cached_tokens` 的三种写法**不是一家一条** ——
> DeepSeek 与 Kimi 命中时同时给顶层与嵌套两种（896 / 1024，两处一致）。
> 按"一家一条"去改成按厂商只读一条，会在另一家上漏读，而漏读的表现是命中永远 0。
> Kimi 未命中时给的是 `prompt_tokens_details.cache_write_tokens` —— **写入不是命中**，
> 读错会让用户在第一次调用就看到满额命中。详见 [status.md](status.md) 同日第二节。

> **2026-10-05：上下文订正为 1M 级；压缩点另设 256k 上限；`deepseek-v4-flash` 并入 `deepseek-flash`。**
> 客户反馈「经常压缩上下文」。内核的压缩点是 `min(模型元数据的 auto_compact_token_limit, 窗口 × 90%)`
> （F46），窗口来自宿主写给内核的模型目录（`kernel-catalog.ts`，F34 那次做的）。
> ① **能力表的上下文没有出处，且都偏小**：Kimi K3 记 256k、GLM-5.3-flash 记 128k。订正为：
> Kimi K3 **1,048,576**（platform.kimi.com 接入指南的 `model_context_window = 1048576`）；
> GLM-5.3-flash **1,000,000**（docs.bigmodel.cn 与 docs.z.ai 都只写「1M」，按小的读法记 —— 估大比估小危险）；
> deepseek-flash **1,048,576（实测）**：发约 115 万 token 的合成填充请求，厂商回 400
> "maximum context length is 1048576 tokens"（文档同样只写「1M」）。前两家仍是 `unverified`（没有密钥）。
> **超长报错的 `code` 是 `invalid_request_error`，与未知模型同一个**，网关现把它映射成 `invalid_prompt` ——
> 内核认不出是超长、不会压缩后重来。**2026-10-06 已修**：网关先按报错原文认超长（`isContextOverflow`），再查码表；其余几家的说法待补测（work-priority U11）。
> ①b **`deepseek-v4-flash` 不再单独一条**。厂商文档（Models & Pricing）：旧名 `deepseek-v4-flash` /
> `deepseek-v4-flash-vision-exp` 仍收，但对应型号已退役，请求由 DeepSeek-V4.1-Flash（= `deepseek-flash`）处理。
> 复测：两个名字各跑 `verify-provider.mjs` 23/23，**旧名同样答出纯红图的颜色**，帧数与 cache 命中数一致。
> 于是旧名并为 `deepseek-flash` 的别名（读图 true）。上面 2026-09-05 表里"接受但看不见"那一格**是退役前那个型号的结论**，
> 照旧保留作为 `imageInput` 第三种结局的记录；还按它记旧名的后果，是 Composer 把一个能读图的模型的图片拦掉（03 §8）。
> ② **真实窗口与压缩点拆开**。窗口照实填，它是内核的硬上限；但等到 1M × 90% 才压缩，
> agent 每调一次工具都重发 ~94 万 token —— 每步成本与首 token 延迟线性涨（Kimi K3 输入 $3/M，一步接近 $3），
> 长上下文里的表现也更差，Q11 的单任务预算会被这一截烧掉。**决定：压缩点上限 256k**
> （`AUTO_COMPACT_TOKEN_CAP`）。依据是每个任务的固定开销（系统提示 + 工具 + 技能目录）实测约 1 万 token，
> 剩下 ~25 万对办公任务很少用满。只写给窗口大于上限的模型，更小的模型压缩点不变。
> 放在模型目录（每次启动重写）而不是 `config.toml`（已存在不覆盖，老用户拿不到）；
> 企业在 `config.toml` 设 `model_auto_compact_token_limit` 会盖过它。
> ③ **表外自定义模型的默认上下文由 32k 改为 256k**（同日产品决定）。32k 是「经常压缩」最可能的来源：
> 约 1 万 token 的固定开销之后只剩 ~1.9 万，28.8k 就压。旧版本把代填的 32000 写进了每个用户的
> `models.toml`，所以读的时候**没有 `format_version` 的旧文件里恰好是 32000 的值按代填处理**、落到新默认值；
> 别的数（手改的）照旧尊重；新写出的文件带 `format_version = 2`，其中的 32000 只可能是用户写的。
> **代价是估大的那个方向**：endpoint 真实窗口小于 256k（企业自部署常见 32k / 128k）时，内核等不到压缩、
> 上游先以超长拒绝，而 `private` 通道与 DeepSeek 的超长报错网关都还认不出来（当成 `invalid_prompt`），
> 下一回合原样重发、任务卡死。缓解要靠两件事：「添加模型」里能填上下文（同日已做，11 §4.4）；网关认出超长报错（2026-10-06 做了 DeepSeek 实测与 vLLM 推断的那两句，Kimi / GLM 待补测，U11）。

> ⚠️ 风险：Responses API 的 reasoning/encrypted_content 语义在非 OpenAI 模型上无对应物，需设计降级策略。**降级必须显式**：网关在响应里标注能力缺失，前端据此隐藏对应 UI（如推理过程折叠区），而不是静默留白。

### D3 —— 前端只接 app-server JSON-RPC

**决策**：前端不链接 Rust，不调 SDK 内部，只说 app-server v2 协议。初始化时声明 `capabilities.experimentalApi = true` 以启用 project、queue、goal、timeline 等实验方法。

**理由**：协议有版本化与实验字段 opt-in 机制（`codex-rs/app-server-protocol`），是唯一被上游承诺兼容性的边界。另有官方 TS/Python SDK（`sdk/typescript`、`sdk/python`）可用于服务层。

**代价**：部分能力标记 experimental，可能在上游变更。需在服务层做一层适配收敛。

### D4 —— 连接器全量走 MCP，放弃 codex 的 Apps 目录

**决策**：不复用 `codex-rs/connectors` 的目录/安装/OAuth 流程（绑定 chatgpt.com），改为自建 MCP server 集合 + 自建目录服务。保留 `app_tool_policy` 的权限模型思路。

**理由**：`connector_install_url()` 硬编码 `https://chatgpt.com/apps/...`，账号体系与 OAuth 回调均在 OpenAI 侧，不可能自托管。

### D5 —— Scheduler 是**桌面 App 内的本机常驻进程**（Q1=A 的直接后果）

**决策**：调度器随桌面 App 分发，作为常驻后台进程运行在用户机器上，automation 定义与执行历史落本机 sqlite。执行时复用同机常驻 app-server（省启动开销），批处理场景用 `codex exec`。云端只保存 automation **定义**的备份供多设备可见，**不负责触发**。

**理由**：Q1=A 决定执行必须在本机；触发点若放云端，到点时机器可能离线，反而多一层不可靠的远程唤醒。codex 完全没有调度能力，且调度涉及幂等、重试、告警，本就不该进内核。

**Q1=A 带来的三个必须解决的问题**（B 方案下不存在）：

| 问题                 | 处理                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 关机 / 休眠错过触发  | `misfire_policy`：`FIRE_ONCE_ON_WAKE`（默认，唤醒后只补一次）/ `FIRE_ALL`（逐次补齐）/ `DROP`；只补 `catchup_window`（默认 24h）内的触发                              |
| 同账号多设备重复执行 | **Q15 已决策**：automation 绑定创建它的设备（`device_id`），只有该设备触发；其他设备只读展示"在 <设备名> 上运行"并提供「迁移到本机」；绑定设备离线超 **7 天**提示迁移 |
| 到点时机器在睡眠     | macOS `IOPMAssertion` / launchd `StartCalendarInterval`，Windows 任务计划程序唤醒定时器，Linux systemd timer + `WakeSystem=true`；**唤醒执行默认关闭**，需显式开启    |

**代价**：可靠性从"服务端保证"降级为"尽力而为"。前端必须如实展示 `下次执行时间` 与 `上次跳过原因`，不得让用户误以为是云端级 SLA。见 R9。

### D6 —— 产物 = 文件系统为真源 + 服务层元数据索引

**决策**：产物本体落在工作空间目录（与 codex 的文件模型一致），服务层维护索引表（任务 ID、类型、格式、版本、生成时间、分享状态）。

**2026-10-24 执行效果补充**：宿主轮询采用元数据基线、稳定哈希缓存、异步分块重算与定期校验；批次内先匹配移动、每个目标只认领一次，再补录新增，保持旧记录身份与归属。图表采用实际数值刻度与正负分离堆叠，并把实际字形检查纳入产物质量状态。完整范围、同步登记的残余开销及检查边界见 [08 §5.4](design/08-artifacts-and-ingest.md#54-m0-必须拿到的结论总纲102-第-1-条)。

**产物识别 = [自建]（v0.4 修订，依据 F10，M3）**。原文"内核已有识别逻辑"**不成立**，实测三条事实：

1. `recognize_artifact_operation()` 的返回值只被 `codex_analytics` 消费（`core/src/tools/events.rs:108-150`），**不进 app-server 协议** —— 前端拿不到任何产物事件；
2. 它要求 `attribution.plugin_id.marketplace_name == "openai-primary-runtime"`（硬编码的 OpenAI marketplace 名，`core-plugins/src/artifact_operation.rs:4,51-58`），且只认 4 个硬编码 plugin 名 + 精确脚本路径；
3. §7 的 P5 本来就要把 analytics 关掉。

因此 EvoWork 自建识别，走三个互补信号（任一命中即入索引，按绝对路径去重）：① **技能显式上报**（主，官方四技能调 EvoWork 自己的 `mark_artifact`）② `FileChange` item（兜底，按扩展名匹配）③ `post_tool_use` hook 扫描（保险）。`artifact_operation.rs` 只**沿用参数形状**（`--operation-kind` / `--expected-output-count` / `--output-format`），以便上游哪天把识别接进协议时能低成本切换；**不复用它的 marketplace 名**（K5）。详见 [08 §2](design/08-artifacts-and-ingest.md)。

**理由**：保持"文件即产物"的心智，避免引入独立的产物存储导致与工作空间视图分裂。

**Q1=A 修正**：索引表落在**本机 sqlite**（与 `CODEX_HOME` 同级）。云端只在用户显式点击分享时才收到该产物副本与元数据（Q10=A：默认关闭、逐次授权、链接有有效期）。跨设备的"我的全部产物"视图只覆盖当前设备 —— 这是 A 方案的已知功能缺口，要在 UI 上说清而不是隐藏。

### D7 —— 上游同步：最小补丁 + 季度 rebase

**决策**：维护一份 `patches/evowork/*.patch`，每个补丁必须有 issue 说明"为什么无法通过扩展点实现"。CI 对 upstream/main 做每日试合并告警。

**理由**：从最近提交（Guardian 证据保留、token budgeting 默认开关、`update_plan` 改为 opt-in）看，核心 API 仍在快速变动。补丁面越小，跟随成本越低。

### D8 —— Composer 三档用权限组合实现，不新增模式类型

**决策（v0.4）**：`Ask` = `SandboxPolicy::ReadOnly { network_access: false }` + `AskForApproval::Never` + `ask.md` developer instructions。通过 `turn/start` 的 `permissions` profile 切换，**不新增 `ModeKind` 枚举**。

**决策（v0.6 / Q45）**：Composer 一级模式改为「请求批准 / 帮我批准 / 完全访问」。三档全部映射到 `ModeKind::Default`，差别只在 `permissions` + `approvalPolicy` + `approvalsReviewer`。**仍不新增内核枚举。** Craft / Plan / Ask 不再作为用户可选项。

| 档         | `permissions`       | `approvalPolicy` | `approvalsReviewer` | 用户确认                         |
| ---------- | ------------------- | ---------------- | ------------------- | -------------------------------- |
| 请求批准   | `evowork-workspace`      | `on-request` | `user`              | 无                               |
| 帮我批准   | `evowork-workspace`      | `on-request` | `auto_review`       | 无；未接通时禁用并给原因         |
| 完全访问   | `:danger-full-access`    | `never`      | `user`              | 二次确认，仅当前任务；硬拦截仍生效。投影表记 `evowork-full` |

Ask 只读讨论从 Composer 下架。`evowork-ask` 与 `config/modes/ask.md` 保留为内部能力（Q20 助理若恢复入口可继续用）。Plan 协作模式同样下架；`Plan` item 与「规划中」只按是否存在 plan item 派生。

**理由**：避免动 `CollaborationMode` 枚举（属于 protocol，改动会波及 schema 与 SDK 生成）。审批三档内核已经有现成字段，EvoWork 只做展开与文案。

### D9 —— 部署形态 = 纯本地桌面应用，云端只做「不得不联网的四件事」

**决策（Q1 = A，2026-09-03）**：agent 循环、沙箱、工具执行、文档解析、调度、产物索引**全部在用户机器上**。云端只保留四类职责：

| 云端职责                                   | 为什么不能放本地                           | 数据面                                                                      |
| ------------------------------------------ | ------------------------------------------ | --------------------------------------------------------------------------- |
| 账号 / 租户 / 配额 / 授权                  | 跨设备身份与企业管控的唯一真源             | 只有身份与计量，无内容                                                      |
| 企业私有源索引（Q5：v1 无公开市场；**EvoWork 精选源是其中一个源**，HUB-Q2） | 分发与审核天然中心化 | 下行为主。官方精选源的内容包托管在 EvoWork CDN，企业源的内容留在企业侧（Q44）；只下行，不回传装了什么，不带设备标识与账号令牌（[13 §4.6](design/13-plugin-hub.md)） |
| 模型网关（D2）                             | 密钥托管、计量、三家国内模型适配（Q2/Q16） | 正文留存按租户审计策略；Q14：云端托管为主 + 企业私有部署包（客户自持密钥）。**同一网关还有一个能力端点** `GET /v1/evowork/models`，桌面 App 的模型下拉直接读它（F24）—— 这是 K6 意义上的一条出网路径，但它**只发一个 GET、不带任何用户内容**（没有 prompt、文件名、任务 id），只带一个 Bearer 令牌 |
| 产物分享托管（Q10=A）· 审计汇总 · 策略下发 | 对外分享与企业合规必须有服务端             | **默认关闭**，逐次显式授权，链接有有效期                                    |

**K6 登记：任务会话提炼技能（2026-10-25，用户已确认交互）**。仅在用户从任务菜单或当前回合明确发起时，读取所选完整回合，通过已有模型网关生成关联任务中的技能草稿；不后台扫描历史，不新建云端存储或模型端点。草稿、来源截止与证据、修订和安装状态保存在本机权威 `meta`。随包 `skill-drafts` MCP 仅通过临时令牌保护的回环 HTTP 连接宿主，并按真实在途工具调用核对来源；模型只能发布草稿，正式安装由界面明确选择范围并沿用能力检查。项目落 `.agents/skills`，全局沿用用户技能权威目录与内核兼容链接；按真实路径核对发现和启用。来源快照及已引用片段会进入关联任务历史，删除来源清除草稿中的原文证据并禁用来源定位，关联历史按自身任务留存。详见 [23](design/23-session-to-skill.md)。

**K6 登记：AI 视频生成、受控临时素材图床中转与结果下载（2026-12-23 新增，VID-Q1–VID-Q10，来自 [29 §9](design/29-ai-video-generation.md#9-隐私出网登记密钥与费用护栏)）**。在 D9 模型网关与受控临时托管边界下实施，**有限修订 D9（VID-Q9）**：允许在视频模型 API 强制要求公网可访问 HTTPS 参考素材 URL 时，按需启用**短时效受控临时素材图床**；该图床与 `services/identity` 严格隔离，仅做单次生成中转并主动清理，不构成 Q17 个人云盘。

| 项 | 边界 |
| --- | --- |
| 触发与授权 | 云端视频能力默认关闭，仅用户交互发起的根任务可调用（VID-Q7）；分镜审核与本机 Remotion/FFmpeg 合成零出网。发起云端视频前须取得单次或任务内连续授权，明确模型、凭据来源、具体上传参考图（含是否经临时图床中转）、明确不上传的文件范围与费用上限；完全访问不代答，企业 deny 优先 |
| 受控临时素材图床（VID-Q9） | 优先采用厂商 `data:` URI 或官方临时上传接口；仅在厂商强制要求公网 HTTPS URL 时启用。公有云可复用独立对象存储/`services/share` 隔离前缀，企业私有部署可配置企业自有对象桶，**严禁写入 `services/identity`**。默认 TTL 15–30 分钟、硬上限 ≤ 1 小时，高熵不可枚举签名 URL，厂商拉取受理或任务终态/取消后立即主动删除；不提供浏览/检索/长期存储；企业策略可禁用公有云中转 |
| 目的地与上行 | 经 EvoWork 网关（`videos.ts`）请求已配置视频服务商（首推火山方舟 Seedance 2.x，后续可扩展 Kling / Wan / Veo / 企业私有 endpoint）。仅发送授权单镜提示词、参考图（去非必要 EXIF）与视频参数；不发送 PRD、UI 录屏、品牌 VI、完整对话或凭据 |
| 异步轮询与结果下载 | 提交后本机 `video_operation` 表持久化 `provider_task_id`；断网/重启仅恢复只读轮询与下载，**绝不自动重发付费请求**。结果 MP4 经网关受限流式代理（校域名/私网/大小上限 ≤ 256 MiB）落盘本机 `artifacts/videos/`；renderer 不直接加载远端 URL |
| 本机合成与留存 | 分镜编辑、UI 录屏剪辑、中文花字字幕、横竖屏重渲与封面抽帧 100% 本机完成；成片递增版本永不覆写，删除任务清理工作缓存并保留用户已另存产物 |

**K6 登记：AI 图片生成、编辑与结果下载（2026-10-06，IMG-Q1–IMG-Q11）**。并入 D9 的模型网关职责，不新增云端内容库；首版（Seedream BYOK、单图 2K PNG）已实施，组织私有服务/托管计量未验收，实施边界见 [15 §15](design/15-ai-image-generation.md)，详细契约见 [15 §9](design/15-ai-image-generation.md#9-隐私授权和费用)。

| 项 | 边界 |
| --- | --- |
| 触发与授权 | 云端图片能力默认关闭，仅用户交互发起的根任务可调用；首次配置不代替具体上传授权。授权绑定任务、provider/凭据来源、最终提示词/输入哈希、参数和次数/可计算金额上限，范围变化重新确认；企业 deny 优先 |
| 目的地 | 经 EvoWork 网关请求用户/组织已配置图片服务；首版 Seedream 优先、OpenAI Images 可选。私有部署只列组织允许 endpoint，模型参数不得指定任意目的地 |
| 上行内容 | 最终提示词、明确选中的参考图/必要 mask、图片参数与必要调用标识；不发送工作目录、完整对话、未选择图片或凭据到内容字段。任务/操作归属标识留在本机，不作为服务商或聚合计量的额外内容上行 |
| 结果下载 | 网关或本机受限下载器获取已生成结果；校验地址、DNS/重定向和大小，不向无关域转发密钥/Cookie；renderer 不直接加载远端结果 URL |
| 保存与留存 | 原图和成功产物留本机；网关/审计不落盘提示词、图片正文或完整响应，不自动云备份。临时副本/mask 清理、崩溃暂存至多 24 小时；服务商留存政策按实际配置告知 |
| 离线与费用 | 没有可用本地/私有图片服务时如实不可用，不云端兜底或脚本冒充；每次一张、单次确认或本任务连续授权最多十次、一个在途，图片额度独立于对话 token；结果未知不自动重发 |

**K6 登记：办公运行时随包分发（2026-10-24 修订）**。

办公 Python、全部依赖与静态中文字体在构建机器上安装并验收，完整可搬运目录进入 `.app/Contents/Resources/office/runtime/`，随 DMG/ZIP 分发。正式应用直接使用随包解释器，不复制整套运行时到用户目录。先加载主界面，宿主启动与办公组件验证在后台进行；验证用单个异步 Python 子进程核对平台、清单、模块版本与字体并预热可写字体缓存，结果在会话内复用。验证中与失败状态在设置中明确展示，验证失败可重试，资源损坏需重新安装应用；不影响普通文本任务。办公文件解析等待同一份验证结果，解析、预览和内核技能使用同一路径。不运行 pip、不处理字体、不下载任何依赖；随包资源缺失、损坏或架构不符时明确报错，不回退网络安装。应用资源只读，用户数据不写进 `.app`。

上游下载与 pip 仅用于构建/显式开发安装：`github.com`（固定 CPython 资产及 sha256）、清华 PyPI 镜像（固定包版本）；可从既有离线 wheel 包构建。GitHub Actions 构建机从 PyPI（`pypi.org`、`files.pythonhosted.org`）预取清单对应的 wheel，再离线安装。随包 FFmpeg 由构建机从 `ffmpeg.martin-riedl.de`（macOS）或 GitHub 的 GyanD/codexffmpeg（Windows）下载，CI 固定版本并核对压缩包 SHA-256。构建按目标平台/架构分别执行并验证搬迁后仍可运行，禁止将普通 `.venv` 直接打包。`services/ingest` 保持整个 src 目录不出网。OCR 仍是独立可选扩展，未随办公运行时捆绑。

**K6 登记：OCR 组件下载与本机正文派生内容（2026-10-06，OCR-Q1–OCR-Q12）**。本机首版已实现（[16 §14](design/16-ocr-and-library-search.md)）；安装器目前只接受宿主配置的离线包，官方发行包与下载地址尚未发布。细则见 [16 §9](design/16-ocr-and-library-search.md#9-限制安装与隐私)。OCR/检索不需要模型 Key，不新增云端 OCR、索引或内容库。

| 项 | 边界 |
| --- | --- |
| 下载触发与出口 | 用户主动安装才由 `services/runtime-installer` 下载；不自动下载语言/模型。离线包不出网，安装后识别与检索断网可用 |
| 资产与目的地 | 引擎、共享库、`chi_sim`/`eng`、方向数据及 PDF 渲染依赖在 O0 固定版本、哈希、许可与实际下载域；新增域登记后才能接入，不把候选 GitHub/镜像写成已上线源 |
| 上行边界 | 下载不携带文件路径、正文、查询词、任务/机器标识或模型密钥；ingest 及解析子进程禁止联网，不以移除代理变量代替强制隔离验收 |
| 本机范围 | 开启后仅索引当前可见本地产物、受控导入副本和明确加入资料库的附件；普通任务附件不默认跨任务，图片须显式 OCR，不全盘扫描或回填历史 uploads |
| 派生内容与发送 | 正文、页来源、缓存及 FTS 留在本机；用户选中材料后复制至任务 uploads、显示草稿并沿正常发送流程出网，图片关键页/原文件不自动随 OCR 文字发送 |
| 保留与移除 | 原文件不覆写；移除检索保留原文件且持久排除，删除“我的资料”仅删除管理副本及关联缓存/索引。清理可重建，不承诺 SQLite/WAL/备份物理不可恢复 |

**K6 登记：内核的插件市场同步（2026-10-01 新增）**。外部验收 D4 抓到的：跑一个普通任务时，App 进程树里有一条到
`github.com:443` 的连接，追下去是内核在同步 OpenAI 的插件市场仓库。**用户决定登记为允许**（不关、不打补丁）：

| 项             | 内容                                                                                                                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 触发           | **内核每次启动**在后台线程跑一次，不是用户动作。门在 `core-plugins/src/manager.rs:710`：plugins 功能开 + 没有远端插件目录 + 市场策略放行这个源                                                          |
| 去哪           | `github.com`：`git ls-remote` / `git clone https://github.com/openai/plugins.git`（`core-plugins/src/startup_sync.rs:30`）。git 不可用或失败时退回 HTTP（`api.github.com` 查提交、zipball 经 `codeload.github.com`），走内核的 HTTP 客户端 —— 会经系统代理，D4 里内核那条指向 `127.0.0.1:7890` 的连接很可能就是它。**再往后那一步「备份归档」不在登记范围**：它是 `chatgpt.com` + `files.openai.com`，已由宿主预置空快照挡住（见下一条，#23） |
| 带什么         | **只读拉取一个公开仓库**（git upload-pack / HTTP GET）。不带 prompt、文件名、任务 id、机器标识；带的只是 git / HTTP 客户端的常规请求头                                                             |
| 落在哪         | `~/.evowork/kernel/.tmp/plugins/`（内核的「OpenAI curated」市场快照）                                                                                                                                  |
| 界面上看得见吗 | **目前看不见，但理由不是原来写的那条**（2026-10-02 订正，[13 HF4 / HF5](design/13-plugin-hub.md)）：`local` 类型**本身就包含** curated 市场（`app-server/src/request_processors/plugins.rs:617` · `core-plugins/src/manager.rs:3540`，实测返回「Codex official」50 个插件）。原来看不见，是因为同一请求里的 `workspace-directory` 是 ChatGPT 远端目录、没登录 ChatGPT 时整个请求报错，桥接层把错误吞成了空列表 —— **那是碰巧，不是守住**。**2026-10-02 已修**（[13 §9](design/13-plugin-hub.md)，H0）：适配层只传 `local`；`@evowork/catalog` 的 `listBundles` 按路径滤掉 `<kernelHome>/.tmp/` 下的所有市场；读失败写进 `bundleErrors`；守卫判的是「渲染层收到的任何套件，其路径都不在 `.tmp/` 之下」（`apps/desktop/test/bundle-host.test.ts`），安装前还会重新列一遍，渲染层直接传 `.tmp/` 路径也装不上。**同步本身照旧发生**，看不见的只是这条通道 |
| 为什么不关     | 只有三条路：`[features] plugins = false`（本机插件套件也一起没了）· 托管 requirements 禁这个源（要写 `/etc/codex`，桌面应用做不到）· 内核补丁（占 K1 预算）。代价都大于一次只读拉取公开仓库             |
| 守卫           | 验收 D4（`apps/desktop/test/e2e/ui/acceptance.real.spec.mjs`）把 `github.com` 列进允许的外连目的地，别的目的地照样判失败；外连按进程记录，下次多出一条能直接看到是谁连的                              |

**K6 / K7：精选插件同步回退到 ChatGPT 备份归档（2026-11-20 关闭，[#23](https://github.com/jarod-w/evowork/issues/23)）**。上面那条同步在 git 与 GitHub HTTP 都失败、本机又没有快照时，会请求写死的 `https://chatgpt.com/backend-api/plugins/export/curated`，再从它返回的 `files.openai.com` 地址下载（`core-plugins/src/startup_sync.rs:26` 与 `:130-162`）。这个地址不读 `chatgpt_base_url`，下一条的关法管不到它；新装机器 + GitHub 不通就会撞上，MiMo 实测 D4 抓到过一次。

| 项       | 内容 |
| -------- | ---- |
| 怎么关   | 内核判「已有快照」只看 `.tmp/plugins/.agents/plugins/marketplace.json` 与 `.tmp/plugins.sha` 在不在（`startup_sync.rs:366`）。宿主起内核前补齐这两个文件（`service-host.ts` 的 `ensureKernelCuratedSnapshot`：空市场 + 占位 sha，只补缺的、不覆盖），内核就跳过那条回退。占位 sha 不是提交号，GitHub 通时 git / HTTP 同步照样整份替换。不占 K1 预算 |
| 为什么不用别的 | 与上一条「为什么不关」相同：`features.plugins = false` 会连套件一起关掉；托管 requirements 只认 `/etc/codex`；内核补丁会占掉 K1 的第 5 个文件 |
| 守卫     | `node scripts/verify-kernel-egress.mjs --github-unreachable` 把内核代理指向连不上的端口，逼它走完回退链；加 `--no-seed` 不预置快照，复现修复前的 `chatgpt.com ×3`。单测：`apps/desktop/test/renderer-bridge.test.ts` 里「新装机器预置空的精选插件快照」 |
| 剩余风险 | 升级内核后快照路径或判定改了，这一层会悄悄失效 —— 升级时跑上面那条 `--github-unreachable` |

**K6 登记：内核连 ChatGPT 后端（2026-10-22 关闭）**。本机内核日志 10-12、10-15 两次启动都向 `chatgpt.com` 发过请求；10-22 用发货内核（d583e73c4d + P6/P7）与用户本机配置复现：启动后调用 `plugin/list`，内核请求 `https://chatgpt.com/backend-api/plugins/featured?platform=codex`，返回 401（请求已到达对方），同时起了一个指向 `chatgpt.com` 的远程控制循环。这违反 K6（未经授权出网）与 K7（不用 OpenAI 侧的服务）：

| 项       | 内容 |
| -------- | ---- |
| 是什么   | 内核所有「ChatGPT 后端」请求都从配置键 `chatgpt_base_url` 取地址，默认 `https://chatgpt.com/backend-api/`（`core/src/config/mod.rs` 的 `unwrap_or`）。精选插件预热只看插件功能开没开、**不看是否登录**（`core-plugins/src/manager.rs` 的 `featured_plugin_ids_for_config`）；远程控制、云端配置包、apps MCP、反馈上传等也走同一个地址（后几项要 ChatGPT 登录才真正发） |
| 怎么关   | 模板根键 `chatgpt_base_url = "evowork-disabled://chatgpt-backend/"`，老安装由宿主启动迁移补上（`migrateChatgptBaseUrl`）。不支持的协议让请求在**构造阶段**就失败（`builder error`），一个字节都不发；远程控制判 URL 无效后不再轮询。`plugin/list` 与 `thread/start` 照常 |
| 为什么不指到本机 | 试过 `http://127.0.0.1:9/`：内核的 HTTP 客户端走 macOS 系统代理，**不认代理的例外列表**（本机例外里有 `127.*`，仍被送进代理，代理回 502）。代理在别的机器上时，这条请求会发到代理服务器 |
| 不管什么 | 插件市场同步（上一条登记，`github.com`）照旧；模型请求走 `model_providers.evowork.base_url`，与这个键无关 |
| 守卫     | `scripts/verify-kernel-egress.mjs`：用发货内核 + 随包模板实际启动并调 `plugin/list` / `thread/start`，内核日志里出现 `chatgpt.com` 就失败（升级内核后跑）；F54 钉住「地址取自 `chatgpt_base_url`、精选插件预热不看登录」这两处内核写法；`upgrade-compat.test.ts` 断言模板与各版本迁移后的配置里，这个地址都不是 http(s) |

**K6 登记：插件 Hub 拉取（2026-10-02 新增，来自 [13 §4.6](design/13-plugin-hub.md)）**。**客户端已实现（2026-10-02，H1）；官方源 2026-10-03 上线**（公钥钉在 `apps/desktop/src/main/hub-config.ts`）。未登录时仍按 HUB-Q3=B：默认不自动拉：

| 项       | 内容 |
| -------- | ---- |
| 触发     | 已登录：App 启动 + 每小时一次 + 插件页手动刷新。**未登录（HUB-Q3=B）：默认只有用户点「刷新」时才拉**；用户在设置里打开开关后，与已登录时相同。安装 / 更新时下载内容包 |
| 去哪     | Hub 的官方源 **`https://hub.nucleant.cn`**（2026-10-03 以 `:9443` 上线；2026-10-07 随更新源迁到 43.143.248.70 并改用默认端口，build-and-deploy §5.3.0 / §5.3.2）；企业私有源由策略包配置的地址；**没写许可的条目**（HUB-Q5a=A，只做索引、不托管）在用户点安装时直接访问上游代码托管站（如 `github.com`） |
| 带什么   | **只有 GET**，只带 `If-None-Match`（实现选了 13 §4.6 的「连 App 版本都不带」：`minAppVersion` 纯客户端过滤）。**不带** prompt、文件名、任务 id、设备 id、**账号令牌（登录了也不带）**，不回传装了什么。`services/hub-client/test/client.test.ts` 用真 HTTP 服务断言请求头里没有别的东西 |
| 完整性   | 索引 ES256 验签（复用策略包信封）+ `sequence` 防回滚 + `expiresAt` + 内容包 sha256 |
| 出口     | 只有 `services/hub-client` 出网；`services/catalog` 整目录扫不出出网调用（`services/catalog/test/hub.test.ts` 守着，也不许依赖 hub-client） |
| 不出网时 | 离线包 `EVOWORK_HUB_BUNDLE`（一个字节都不出网）；`EVOWORK_HUB_OFFICIAL=off` 或策略包 `disableOfficialHub` 整个关掉官方源（HUB-Q11=A） |

**K6 登记：「套件」安装时内核去 git / npm 取内容（2026-10-02 新增，HUB-Q8a=B）**。「套件」Tab 保留（HUB-Q8=B），来源为 git / npm 的插件**先装后审**：只在用户点安装时由内核取内容，装完立刻写停用（**预写停用无效**：内核安装无条件写启用，`core-plugins/src/manager.rs:2256`，13 §12.1 V6；中间的空窗登记在 13 §14）、审计通过并经用户确认后才启用（[13 §9.1](design/13-plugin-hub.md)）。去哪：插件声明的 git 仓库或 npm registry；带什么：git / npm 客户端的常规请求，无用户内容；不联网时：装不上并如实提示「需要能访问 <host>」。

**K6 登记：在线升级检查与下载（2026-10-02 新增，Q46，来自[在线升级提案](superpowers/specs/2026-10-02-online-update-design.md)）**。2026-10-03 已落地（`update-check.ts`），0.0.5 起经 `https://update.nucleant.cn/` 发布；策略包 `disableUpdateCheck` 仍未做（§10.1.8 第 6 条）：

| 项       | 内容 |
| -------- | ---- |
| 触发     | 用户在设置 → 关于里点「检查更新」（登录与否都可以）。**已登录：每天最多自动检查一次（可关）。未登录：默认不自动检查**，用户在设置里打开独立开关后，与已登录时相同（Q46-1 / Q46-2 / Q46-3）。下载安装包**只在用户点「下载」时**发生（Q46-4） |
| 去哪     | 更新源的 HTTPS 域名。**试点阶段沿用现有服务器**（Apache + 子域名 + Let's Encrypt，2026-10-02 定；地址 `https://update.nucleant.cn/`，2026-10-02 以 `:9443` 上线，2026-10-07 迁到 43.143.248.70 并改用默认端口，搭法见 [build-and-deploy §5.3.0 / §5.3.1](build-and-deploy.md)），用户量上来后迁到对象存储 + CDN（可与办公扩展共用一个桶，[build-and-deploy §5.3](build-and-deploy.md)）；企业用 `EVOWORK_UPDATE_FEED` 指向的内网镜像 |
| 带什么   | **只有 GET**：`latest-<平台>.yml`、它的签名（`signatures/<清单 sha256>.sig`）、安装包。**不带** prompt、文件名、任务 id、设备 id、**账号令牌（登录了也不带）**、版本号（在客户端比较） |
| 完整性   | 设计上：清单 ES256 验签（复用 `packages/account` 的签名原语，签原文、验原文）+ 安装包 sha512。私钥只在发版机，客户端内嵌日常与离线备用两把公钥（2026-10-02 定）。没有 Developer ID 期间，应用内下载的文件不带 quarantine 标记、Gatekeeper 不检查，**清单签名是唯一的真实性校验**（提案 §4 B3） |
| 出口     | 只有 `apps/desktop/src/main/update-check.ts` 出网（2026-10-03 落地）。不借用 `services/runtime-installer` 的下载器，以免改变它「唯一为装扩展而出网」的登记含义 |
| 不出网时 | 检查失败如实说明，**本机执行面不受任何影响**（Q46-5 不强制更新）。企业用 `EVOWORK_UPDATE_FEED=off` 或策略包 `disableUpdateCheck` 整个关掉，自己分发安装包（Q46-6） |

> 更新源**不算 D9 的第五项云端职责**：它只是安装包的静态分发源，与官网下载页同一性质，没有任何用户数据面。

**K6 登记：账号、令牌与计量（2026-09-08 新增，来自 [11 §6.3](design/11-account-and-models.md)）**。
上表第一行「账号 / 租户 / 配额 / 授权」此前只写了数据面，**三个具体动作从没登记过**：

| 触发           | 去哪                        | 带什么                                                    | 不联网时                                                                                       |
| -------------- | --------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 用户点「登录」 | identity 授权端点（系统浏览器） | PKCE challenge · `deviceId` · 客户端版本。**无用户内容**   | 登录失败并明确提示；**只用自定义模型（BYOK）的用户根本不需要这条路径**（Q30=A）                 |
| 令牌刷新       | identity token 端点         | refresh token · `deviceId`                                | 默认模型不可用（如实说明，有自定义模型时给切换动作）；策略包按 R11 的宽限与超期降级             |
| 计量上报       | identity 计量端点           | **按天按模型聚合**：`sub` / `tenant` / `model` / token 数 / 时延 / 错误码。**没有 `threadId`** | 本机排队，**上限内丢弃而不是无限堆积**（一个只增不减的队列是另一种数据留存）                    |

> `threadId` 是这张表里最容易被加进去的字段，也是必须挡住的：它看起来只是个随机 id，
> 但带上它云端就能按任务重建用户的活动时间线（几点在干活、一个任务几轮、什么时候失败）——
> 那已经是内容面，而这一行承诺的是"无内容"。**未登录时这三条路径一条都不走**（Q30=A，
> 验收口径见 11 §12 第 14 条）。

**K6 登记：手机端 E2EE 中继长连与脱敏推送（2026-12-23 新增，M-Q1 / M-Q8，来自 [28 §9](design/28-mobile.md)）**。未绑定手机的桌面端一条都不走：

| 触发 | 去哪 | 带什么 | 不联网 / 私有部署时 |
| --- | --- | --- | --- |
| 桌面显式绑定至少一部手机后建立长连 | 公有云 `wss://relay.<evowork-domain>` 或企业自托管内网 relay | 设备认证令牌、路由头、**端到端加密（E2EE）密文帧**（中继不可解密、不落盘、不缓存离线任务队列） | 未绑定手机不连；企业私有指向内网 relay；断网时桌面照常独立工作，手机提示设备离线 |
| 桌面触发 5 类移动端系统通知且已绑定手机 | 推送网关 → APNs（iOS）/ FCM 与国内厂商通道（Android） | 仅 `device_id`、事件类型、脱敏标题（**无对话正文、无命令内容、无文件名与图片**） | 完全断网企业部署关闭公网推送，仅靠内网 App 前台长连提醒 |

> 无状态 E2EE 中继不构成云端内容存储面：中继仅做身份路由与密文透传，电脑离线时不代跑也不排队，维持 D9「服务端不在用户离线时替他做事」与 D10「数据归属执行机器」的边界。

**理由**：

1. 与 Q3（隐私为硬约束）同向 —— "原始数据不出本机"从产品承诺变成部署形态的自然结果，而不是靠约束云端行为来兜底。
2. 沙箱与文件访问语义最简单：内核看到的 cwd 就是用户真实工作目录，中间没有同步层。
3. 企业私有化诉求只需私有化那一层薄云端（甚至完全离线），不必搬运执行面。

**代价（必须正面承担，不要在实现里假装不存在）**：

| 代价                                                                  | 落点                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 调度可靠性下降（关机即不跑）                                          | D5 的 misfire / 唤醒策略；R9                                                               |
| 多租户治理弱：策略无法在服务端强制拦截                                | 签名策略包下发 + `requirements.toml` + `allow_managed_hooks_only`；离线超期降级为只读；R11 |
| 分发成本：内核二进制 + Python/Node 运行时 + 三平台签名公证 + 自动更新 | 新增里程碑 M9；R10                                                                         |
| 跨设备体验割裂（产物、执行历史只在本机）                              | UI 明示"当前设备"，不做隐式同步；Q15                                                       |
| 用户机器资源上限即并发上限                                            | Q11 的"单用户 3 并行"改为按本机 CPU / 内存动态下调                                         |

**被这条决策否定的选项**：不做云端容器执行（C），不做"本地执行 + 云端编排"的双活调度（B）。后续任何设计若需要"服务端在用户离线时替他做事"，必须先回到本条重新决策。

### D10 —— 账号是**凭据**，不是数据归属主体（2026-09-08，Q30–Q37 的地基）

**决策**：账号解锁 D9 的四类云端职责，**但不改变数据归属** —— 任务、产物、自动化、审计属于**这台机器**，不属于账号。落地形式：本机 sqlite 的任何表都不引入 `user_id` / `tenant_id`（Q31=A）；登出只清令牌，一行本机数据都不动；不做跨设备同步（Q17 / Q19 已定）。隔离边界是 **OS 账号**，不是 EvoWork 账号 —— 多人共用一台电脑就各用自己的 OS 账号，产品内不提供第二层隔离。

**理由**：这是 D9 末句「后续任何设计若需要"服务端在用户离线时替他做事"，必须先回到本条重新决策」在有账号之后唯一能自洽的形态。把账号做成数据归属主体，"云端存一份方便跨设备"就成了顺理成章的下一步，而那会依次推翻 Q17、Q19、K6 与 D9 本身（这就是 R12）。

**机制化（不靠自觉，三条都是会失败的检查）**：

1. `packages/logging` 不注册 `userId`（要关联就用 `sub` 的摘要或 `tenantId`），计量上报的类型里**没有 `threadId` 字段**；
2. **schema 扫描**：`services/store` 的测试遍历两个迁移器的全部 DDL，出现 `user_id` / `tenant_id` 列即失败 —— 与 K6 在 `services/ingest` 的整目录扫法同一形状。2026-09-08 首次跑它就抓到 `automation` 表里两个从没有人读写的 `tenant_id` / `owner_id` 列（迁移 v3 已删）；
3. 登出路径有断言钉住"本机表行数不变"。

### D11 —— 本机网关是唯一的 provider 端点，上游按模型路由（2026-09-08）

**决策**：内核的 `model_providers.evowork.base_url` **恒为 loopback**；本机网关常驻，按 model id 决定上游 —— 自定义模型用本机密钥直连厂商，管理员配置的默认模型转发到云端网关。拓扑（`~/.evowork/app.toml` 的 `mode`）描述的是"**默认模型的上游在哪**"，不是"网关在哪"。

**理由**：这是"同一台机器上 BYOK 与托管共存"（Q36=A）与"内核只有一个 provider"这两个事实唯一的自洽解。反方向（把用户密钥上传云端网关统一路由）同时破 K6 的本地优先与 Q14 的密钥托管卖点，且断网后 BYOK 也不能用。

**机制化**：① `mode` 是权威、上游 URL 由它派生，`isLocalGateway()` 的 URL 反推退役为**一次性兼容读取**（老装机反推一次并写回 `app.toml`，之后不再推断）② 客户端收到的模型目录条目类型里没有 `apiKey`，hosted 条目也没有上游 `baseUrl` ③ 本机网关的转发模式复用 Q14 的不落盘检查，不开例外。

**实现状态（2026-09-08 / M10b）**：①②③均已落地。本机网关常驻；hosted 转到 identity `/v1/responses`；
`mode=private` 把 `upstream_base_url` 注入本机网关，未登录用静态 token 转发（不要求我们的账号）。
老装机的非 loopback `config.toml` 只被反推一次并写回 `app.toml`，随后内核 URL 改回 loopback。

### D12 —— 敏感信息保护先落云端执行并预留本机接口（2026-12-05，SD-Q1–SD-Q15）

**决策**：敏感信息检测、同格式仿真与流式还原的核心能力落在共享无状态库 `packages/sensitive`。首版按**方案 C（云端执行）**落地：WEB 管理端配置规则与加密词典、浏览器内纯前端试跑；云端 `services/identity`（`proxyResponses` / `relayUpstream`）与企业终端 `services/gateway` 在发往第三方模型厂商前完成仿真、返回 SSE 流中逐段还原，不落盘映射表（由主密钥 + 租户 + 主体 + `prompt_cache_key` 确定性派生）。同步在 `packages/sensitive`、`PolicyPackPayload` 与 `services/gateway` 的 `ServerOptions` 预留**方案 A（本机网关执行）**接口，首版不启用本机执行。详细设计见 [26](design/26-sensitive-data-protection.md)。

**K6 边界与未覆盖出网路径登记**：方案 C 仅作用于用户已登录并选用云端托管（B）或企业私有（C）模型的请求，**不新增出网路径**；需如实披露原值经 TLS 进入云端/企业入口内存（不落盘）并在发往外部模型厂商前仿真。首版不覆盖的出网路径：① 本机 BYOK（上游 A，管理端强提示引导策略包关闭 `allowCustom`，不自动改写）；② 图片像素内容（提供租户级 `blockImages` 拦截开关）；③ 生图提示词（留待 v1.1）、语音转写与分享上传。

**机制化**：① `apps/web/test/no-content.test.ts` 守住试跑组件零网络请求；② `services/identity` 策略与统计表严格避开内容面列且不按人/按天拼时间线（Q43）；③ 云端日志、APM 与透传给桌面的响应头 `x-evowork-sensitive-summary` 仅含类型与计数，不含原值或仿真值（Q14）；④ 与企业对话审计（25）同时启用时保证单一执行点且先审计再仿真、先还原再审计模型输出（SD-Q9=A）。

**实现状态（2026-12-05）**：设计 v1.0 与 SD-Q1–SD-Q15 已全部确认，S0–S3 首版（`packages/sensitive`、`services/identity`、`services/gateway`、`apps/web` 与 `apps/desktop` 只读状态/过程块提示）已实现并通过单测、HTTP 端到端闭环、构建与结构守卫验收。

### D13 —— 手机端定位为桌面远程遥控器，走可自托管 E2EE 中继（2026-12-23，M-Q1–M-Q10）

**决策**：EvoWork 手机端（同时支持 iOS 与 Android）采用 `React Native + Expo (Prebuild)`，定位为桌面端的远程遥控器与单据采集入口——**不执行 Agent、不保存任务文件与原图副本**。手机与桌面通过可公有云/企业自托管的无状态 **E2EE WebSocket 中继**（`services/relay`）通信，传输层抽离以预留后续局域网直连；信任边界采用「`services/identity` 账号设备认证 + 桌面一次性二维码 E2EE 公钥配对」双层绑定，首版仅对登录/企业部署用户开放（不覆盖 Q30=A 纯本地无账号模式）。详细设计见 [28](design/28-mobile.md)。

**与 D9 / D10 / K6 的边界自洽**：① 任务、文件、照片附件与执行历史继续仅存于对应执行电脑（D10 不变），电脑离线时中继不缓存队列也不代跑（D9 不变）；② 表单模板归属技能分发，拍照沿用敏感信息保护 SD-Q12（`blockImages` 开启时走本地 OCR + 文本替换，关闭时明示不检查图片内容）；③ 后台推送 payload 严禁携带正文与文件名；④ 手机端最高权限档为「请求批准」，不提供「完全放行」或「始终允许」。

**实现状态（2026-12-23）**：交互原型（[mobile-prototype](design/mobile-prototype/README.md)）、设计 v0.2 与 M-Q1–M-Q10 已确认；尚未实现，下一步启动 M0 技术尖刺。

---

## 6. 模块详细设计

### 6.1 会话与任务管理

直接映射，无需自建存储：

| EvoWork 概念    | codex 概念      | 备注                                           |
| --------------- | --------------- | ---------------------------------------------- |
| 任务            | Thread          | 一个 thread 一个 rollout 文件 + sqlite 元数据  |
| 空间 / 工作空间 | Project + cwd   | `project/*` API（实验），绑定多个绝对路径 root |
| 文件夹分组      | ThreadSection   | 内置 pinned 分区即"置顶"                       |
| 消息 / 回合     | Turn / Item     | `thread/turns/list`、`thread/items/list` 分页  |
| 子任务          | Subagent Thread | `parentThreadId` / `ancestorThreadId` 查询谱系 |

**任务状态映射**（清单 §4.3 → `ThreadStatus`）：

| 清单状态 | 实现                                        |
| -------- | ------------------------------------------- |
| 运行中   | `ThreadStatus` 活跃 + 有 in-flight turn     |
| 已完成   | `turn/completed` status = completed         |
| 失败     | `turn/completed` status = failed            |
| 待处理   | 有 pending approval 或 `request_user_input` |
| 规划中   | 存在未完成的 `plan` item（Q45：不再绑定已下架的 Plan 协作模式） |
| 已归档   | `thread/archive`                            |

> 注：清单的"规划中"在 codex 里不是独立状态。Q45 之后只按是否存在 `plan` item 派生，不看 Composer 选了哪一档。

### 6.2 工作模式（Q45：审批三档）

Composer 常显三项，全部走 `ModeKind::Default` + `config/modes/craft.md`（执行指令），**不新增内核枚举**（D8）：

```
请求批准:  evowork-workspace + on-request + reviewer=user
帮我批准:  evowork-workspace + on-request + reviewer=auto_review
完全访问:  :danger-full-access + never + reviewer=user + 二次确认
（产品 id 仍是 evowork-full。命名档不能 extends 这个内置档。）
```

`config/modes/{plan,ask}.md` 与 `evowork-ask` / `evowork-plan` 保留为内部能力，不进一级选择器。内部只读路径若恢复（Q20 助理），仍应在 `ToolContributor` 层过滤写工具，避免模型反复尝试再失败。

### 6.3 技能与市场

- **技能格式**：沿用 `SKILL.md` + frontmatter，零改动。
- **技能根目录**：`<config>/skills`、`~/.agents/skills`、`<project>/.agents/skills`。
- **安装与兼容（2026-11-24）**：全局技能以 `~/.evowork/skills/<id>` 为权威文件，旧内核位置保留目录链接供发现与历史引用使用；启动仅合并内容一致的旧镜像，冲突保留。各来源共用暂存替换与失败恢复；安装确认绑定已审计快照，来源与内容指纹留在本机。自动调用与仅显式调用沿用原生 `agents/openai.yaml` 策略，不自建模型路由。技能查询短期复用内核快照，安装、手动刷新及首次目录发现仍强制核对，见 [05](design/05-experts-skills-connectors.md)。
- **分发**：打成 plugin bundle，manifest 可声明 `skills` / `mcpServers` / `apps` / `hooks` / `commands` + `interface`（displayName、logo、brandColor、screenshots、category、defaultPrompt）—— 这套元数据足以驱动一个应用商店级 UI。
- **需自建（Q5 已决策：v1 只做官方内置技能 + 企业私有源）**：v1 不建公开 registry、不做上架审核与评分，只需一个企业私有源索引（复用内核已支持的 npm source / git / 本地目录三种装载方式）。公开市场推迟到 v2 —— 这把 M7 从 8 人周降到 5 人周。**2026-10-02（HUB-Q1 / Q2）**：EvoWork 签名的「精选源」按官方内置对待，走同一条私有源通道；开源技能经云端筛选管道（许可 · 安全 · 兼容 · 试跑 · 改写 · 签名）收编，见 [13](design/13-plugin-hub.md)。
- **安全审计**：`marketplace_policy.rs` + bundle 校验 + `guardian-v2` 白名单 → 映射为 P0/P1/P2 分级。

### 6.4 专家系统

```toml
# ~/.evowork/agents/finance-analyst.toml
name = "finance-analyst"
description = "财务分析专家：擅长财报解读、比率分析、预算编制"
nickname_candidates = ["小财", "Ledger"]

# 以下为该角色独立的 config 层
model = "evowork-pro"
[collaboration_mode]
developer_instructions = "..."
```

- 加载：`codex-rs/agent-roles`，支持 `agents/` 目录发现 + 配置层合并。
- 协作：`spawn_subagent` 派生子线程，父线程通过 `AgentSpawner` capability 编排。
- **需自建**：100+ 角色的内容本身、推荐算法、角色管理后台。

### 6.5 连接器 / MCP

> **Q9 已决策（2026-09-03）：国内生态集成本期不做。** 腾讯文档 / ima 知识库 / 乐享 / 企业网盘的上传集成，以及飞书 / 企微 / 钉钉连接器全部推迟到 v2；办公生态连接器本期只保留浏览器 MCP。**2026-10-06 IMG-Q3 补充：允许 Q4 的受控图片模型 MCP**，不是开放国内办公生态集成；Computer Use 仍按已批准的 CU-Q 边界。原 M6 估计只对应 browser，图片接入单独经 G0 后估计。MCP 协议能力本身完整复用内核，用户可自行接入第三方 MCP server。

每个连接器 = 一个 MCP server + 一份权限声明。下面是办公生态 v2 的目标形态；本期 browser 与已批准的 computer-use / image-generation 模型工具分别按各自设计落地（`plugins/connectors/` 下现有 browser / computer-use / image-generation，另有随包的 thread-communication 与 workspace-files，见 [17](design/17-thread-communication.md) / [19](design/19-file-lifecycle.md)）：

```
evowork-connectors/
  feishu/        (docs, calendar, im, approval)
  wecom/
  dingtalk/
  tencent-docs/
  browser/       (CDP，配合 BrowserUseConfig 的 origin 级 access/downloads/uploads 策略)
```

OAuth 令牌存 `codex-rs/secrets` + `keyring-store`，不落明文配置。

#### 6.5.1 免 Key 联网搜索与来源引用（2026-10-06）

用户选择浏览器搜索，不接另需凭据的搜索 API。复用已信任的官方 `browser` MCP，增加
`browser_search`（Bing / Baidu / DuckDuckGo，默认 Bing）与 `browser_read_page`。不修改内核，
不伪装成内核 `webSearch` item，不增加云端服务。连接器未信任时仍不启动。

**K6 出网登记**：只在任务显式调用时导航到所选搜索引擎或来源网页；向搜索引擎发送查询词，
向来源网站发送 URL。沿用任务内 origin 准入和拒绝记录，不使用用户浏览器 profile、文件、
账号令牌或登录态。研究导航只取主文档，不执行网页脚本或加载第三方子资源；重定向仍逐 origin
检查。断网、超时、验证码、登录墙、布局不识别、空结果或正文不足均如实返回，禁止默默改搜索引擎。
公开网页的片段和来源元数据经原有 MCP 历史留在本机，再经既有模型调用通道进入上下文。

来源由连接器生成 `web_<16位十六进制>` 编号，包含实际 URL、标题、读取时间、搜索摘要或
已读取正文、截断标记；网页不能自行指定编号。模型用 `[[cite:web_…]]` 引用。桌面只从当前
任务成功的官方研究工具结果建立来源映射；未知编号不可点击，摘要不能标成已读正文。
引用点击走主进程，重新核对任务历史里的来源后交给系统浏览器；渲染层不提供任意 URL。
引用表示来源关联，不能自动证明结论正确。历史恢复复用内核 JSON-RPC，禁止读取内核文件。

### 6.6 记忆系统（以当前 ChatGPT / Codex 基线为准）

**2026-10-17 外部记忆导入增量**：首版复用原生 `externalAgentConfig/*` 专用迁移协议导入 Claude Code 项目记忆，入口为设置和本地 `/import`；不新增通用记忆正文写入能力，不同步中心记忆。同日另接 WorkBuddy 文本快照导入（复用 `memories.add_ad_hoc_note` 与 hook 回执）。设计与边界见 [20](design/20-memory-import.md)。下文通用正文管理限制仍成立。

基线来源：[OpenAI Docs · Memories](https://learn.chatgpt.com/docs/customization/memories)（复核于 2026-10-15）。
EvoWork 保留默认开启、默认排除外部上下文的产品选择；后者可在个性化页关闭，保存其他设置不改变它。

| 能力 | 实现 |
| ---- | ---- |
| 总开关 | `[features] memories = true`，EvoWork 首装与旧安装缺省都开启；已有显式 `false` 不覆盖 |
| 使用已有记忆 | `memories.use_memories` 是全局默认；新任务发送前可通过 `thread/start.config` 单独覆盖，宿主保存该选择并在恢复时重放。当前内核不支持对已加载任务热切换，不能撤回已进入历史的记忆 |
| 生成新记忆 | `memories.generate_memories`；当前任务可用 `thread/memoryMode/set` 单独覆盖 |
| 外部上下文保护 | `memories.disable_on_external_context = true`；网页、MCP/连接器等外部上下文默认不进入提取，用户可显式关闭 |
| 记忆模型 | 个性化页可分别指定网关目录中的提取/整理模型；未指定时在任务启动/恢复配置中显式使用该任务模型，避免请求内核默认的未注册型号。显式配置不静默替换，沿用现有网关及凭据路径 |
| 准备状态与清空 | `memory/status` 只提供 V2 整理进度；V1 不请求/轮询该方法；`memory/reset` 清空全部本机记忆 |
| 项目长期指令 | `AGENTS.md` 层级加载；它是项目指导文件，不是自动学习记忆 |
| 历史检索 | `thread/searchOccurrences`，与记忆注入是不同能力 |

当前 app-server **没有**记忆正文的 list/read/write/edit/delete 协议。因此产品入口在
「设置 → 个性化」：总开关、使用、生成、外部上下文保护、提取/整理模型、清空全部；V2 额外显示准备状态，V1 明确说明当前协议不提供进度。输入区不显示常驻记忆下拉框；输入或从补全菜单选择 `/memories` 打开记忆设置弹窗，在弹窗中控制新任务读取和当前任务贡献，另可进入全局个性化设置。命令本地执行，不创建任务、不发送给模型；取消不保存，模型离线时也能打开。全局保存不覆盖当前任务的生成选择。
不实现「长期记忆」条目列表、逐条编辑/删除、对话内「已记住 + 撤销」等无法由协议兑现的界面。
生成文件是内核内部状态，EvoWork 不直接读取。ChatGPT Web 的云端记忆与本机 Codex 记忆分离，
本期不提供同步开关或 `MemoryBackend` 远端实现。

### 6.7 产物系统与文档解析

**输出侧（生成产物）**——需自建 4 个技能包：

| 技能            | 输出格式         | 实现建议              |
| --------------- | ---------------- | --------------------- |
| `documents`     | doc/docx/md/pdf  | python-docx / pandoc  |
| `spreadsheets`  | csv/tsv/xls/xlsx | openpyxl              |
| `presentations` | ppt/pptx         | python-pptx，配模板库 |
| `charts`        | svg/png          | matplotlib / vega     |

技能通过 EvoWork 自己的 `container_tools/mark_artifact` 脚本向**本机 artifacts 服务**上报产物意图（参数形状沿用内核 `artifact_operation.rs` 的约定，但不经过内核，见 D6 的 v0.4 修订）。

**v0.4 修订（三条，依据 F11 与 08 §4/§5.3）**：

1. **内核 `artifact_type` 只有 `presentation` / `document` / `spreadsheet` / `pdf`，没有 `chart`**（`core-plugins/src/artifact_operation.rs:24-49`）。因此 `charts` 技能没有内核类型可对齐，EvoWork 自建 9 类产物类型体系：`document` / `spreadsheet` / `presentation` / `pdf` / `chart` / `image` / `webpage` / `data` / `archive`（08 §2.3）。`chart` 与 `image` 都可能是 png，**靠信号源而不是扩展名区分**。
2. **解析运行时按档位分发**（2026-10-24：办公运行时完整随包，OCR 独立）：基础包（TXT/MD/CSV/TSV/ZIP/JSON + **Noto Sans SC 中文字体**，随主程序）· 办公运行时（自包含 Python + 已安装的办公依赖 + 静态中文字体，随主程序分发，直接使用随包解释器，后台异步验收）· OCR 扩展（本机首版已实现：固定 Tesseract 5.5.1 + tessdata_fast 简中/英文及方向数据，PDF 渲染复用办公扩展的 pypdfium2/Pillow，见 [16 §14](design/16-ocr-and-library-search.md)；原 ~60MB/80 MiB 仅预算，可搬运发行包与官方下载地址尚未发布）。办公能力默认离线部署；OCR 按独立发行包管理。**产物生成技能与解析管道共用同一档位**，提示文案必须统一（08 §4）；图片 OCR 与 PDF OCR 的依赖分别说明。办公运行时与字体均在构建时准备，用户部署不依赖 GitHub 或 PyPI 镜像。
3. **结构化生成原则（R4 的主要缓解手段）**：模型的输出不是 pptx/docx 本体、也不是 python 代码，而是一份**受 JSON Schema 约束的内容 JSON**；排版、字号、留白、配色由 `render.py` 按模板库完成。理由：轻量档模型（Q16 的 GLM-5.3-flash）在"生成 python-pptx 代码"上失败率高，在"填受约束 JSON"上可靠得多。每个技能必须带 JSON Schema，校验失败把具体错误回给模型让它修一次，而不是直接失败（08 §5.3）。

**输入侧（解析上传文件）**——`UserInput` 只支持 Text / Image / Audio，因此：

```
前端上传 → 服务层解析管道（PDF/Office/ZIP → Markdown + 附件图片）
        → 落到工作空间 uploads/ 目录
        → 以 Text(摘要+路径) + Image(图表页) 形式注入 turn/start
        → agent 需要细节时用 shell 读原文件
```

> ⚠️ 这条链路是"文件处理默认在本地完成"隐私承诺的关键实现点。
> **Q3 已决策为硬约束 + Q1=A 后，这不再是可选项**：解析管道是桌面 App 的本机进程，随包分发解析运行时（Python/Node，安装包 +100–300MB，见 M9 与 R10）；**不存在"退回云端解析"的兜底路径**，扫描件也不能走云端 OCR，只能用本地 OCR 或如实告诉用户无法处理。

### 6.8 多模态生成

| 能力                     | 状态                                                       |
| ------------------------ | ---------------------------------------------------------- |
| 文生图 / 图生图          | **首版已实施**（Seedream BYOK 单图生成/自然语言编辑/连续版本）：官方技能 + 图片 MCP + 本机图片服务 + EvoWork 网关，独立图片模型；G4 与 OpenAI Images 未做，见 [15 §15](design/15-ai-image-generation.md) |
| 文生视频 / 图生视频      | **方案已确认，尚未实现（2026-12-23，VID-Q1–VID-Q10）**：面向企业广告/产品推广视频，**V1 直接优先交付火山方舟 Seedance 2.x 异步生成**（协同 Seedream 锁首帧、原生音效与断点轮询），V2 补本机轻量 FFmpeg 拼接与品牌尾板，沿用 Skill + 受控 MCP + 本机服务 + 网关（不改内核），见 [29](design/29-ai-video-generation.md) |
| 文生 3D / 图生 3D        | **本期不做**（Q4）；后续再评估                               |
| 图片视频特效（模板驱动） | **低优先级后续项（V2/V3，VID-Q2/Q5）**：V2 先做轻量 FFmpeg 字幕/品牌尾板包装，纯本地软件/图文 Remotion 模板留待 V3 按需排期 |

> **2026-12-23 Q4 修订（VID-Q1–VID-Q10）**：Q4 从“视频/3D 暂不做”修订为**“图片（已实施）+ 广告与产品推广视频（已确认方案，待启动 V0），3D 仍不做”**；并同步放行 Q4 受控视频 MCP 与 VID-Q9 按需受控临时素材图床（已登记 D9/K6），逐项决策见 §10.1.14。图片部分仍保持 2026-10-06 确认的 IMG-Q1–IMG-Q11（§10.1.9）。

首版为 G0–G3：Seedream 优先、BYOK 或已有私有服务，文生图、单图自然语言编辑、连续版本、本机产物与重开恢复。默认一张输入/输出，可单次确认或按任务连续授权最多十次、一个在途；图片费用独立于对话 token 预算。默认关闭，具体范围上传授权可复用；只允许交互根任务，结果未知不自动重发。原图及成功产物保留，编辑另存新版本；临时副本和 mask 清理，崩溃暂存至多 24 小时。区域 mask 与多图进入后续切片，透明底仅能力实测通过后显示。逐项决策见 §10.1.9。

### 6.9 自动化任务（Scheduler）

数据模型：

```
automation                -- 存本机 sqlite；定义可选备份到云端供多设备可见
  id, tenant_id, owner_id, name
  device_id               -- 绑定的执行设备（Q1=A + Q15：只有这台机器触发，其他设备只读可迁移）
  prompt                  -- 自然语言任务描述
  workspaces[]            -- 一个或多个执行目录（本机绝对路径）
  schedule                -- cron 表达式 / once@timestamp
  timezone
  valid_from, valid_until
  status                  -- ACTIVE | PAUSED
  concurrency_policy      -- SKIP（Q8 已决策，固定值；QUEUE/ALLOW 保留字段不实现）
  retry_policy            -- Q8 已决策：失败不自动重试
  consecutive_failures    -- 连续失败计数，达 3 自动置 PAUSED 并通知（Q8）
  misfire_policy          -- FIRE_ONCE_ON_WAKE | FIRE_ALL | DROP   (Q1=A 新增，见 D5)
  catchup_window          -- 补偿窗口，默认 24h
  wake_system             -- 是否允许唤醒睡眠中的机器，默认 false
  created_at, updated_at

automation_run
  id, automation_id, fire_time, thread_id
  status                  -- RUNNING | SUCCEEDED | FAILED | SKIPPED | MISSED
  skip_reason             -- CONCURRENCY | MACHINE_OFFLINE | OUT_OF_WINDOW | QUOTA
  trigger                 -- SCHEDULED | MANUAL | MANUAL_TEST | CATCHUP   (v0.4 新增)
  original_fire_time      -- CATCHUP 时指向原定时刻                        (v0.4 新增)
  failure_class           -- MODEL | SCRIPT | APPROVAL_TIMEOUT | ENVIRONMENT | QUOTA (v0.4 新增)
  token_usage, cost, error_summary
  started_at, finished_at
```

**v0.4 的三条修订（依据 07 §8）**：

1. **`trigger` + `original_fire_time` 是文案一致性的硬前提**：`FIRE_ONCE_ON_WAKE` + 关机一夜错过 1 次 + 开机补跑，历史里必须出现**两条**记录（一条 `MISSED / MACHINE_OFFLINE` 指向原定时刻 + 一条 `SUCCEEDED` 标注「补跑（原定 …）」）。只留补跑那一条，用户永远不知道自己漏了 —— 这直接决定 scheduler 的落库顺序（先写 MISSED 再补跑，09 §6.1），不只是 UI。
2. **环境原因失败不计入 `consecutive_failures`**（对 Q8 的细化）：`failure_class = ENVIRONMENT`（电脑关机导致执行中断、工作空间路径失效等）不计数。否则笔记本用户的自动化会在三天内全部被自动暂停。只有任务自身失败（`MODEL` / `SCRIPT` / `APPROVAL_TIMEOUT`）才计数。
3. **定时任务强制要求硬预算**（对 Q11 的收紧）：Q11 只说"单任务硬预算"，此处要求自动化**不得不设** —— 一个失控循环会在夜里烧完配额。

**执行（Q1=A 版本）**：单机进程，幂等键落成 sqlite 唯一索引即可，**不需要分布式锁**。

> **2026-09-05 修订（接线时实测）**：幂等键是 **`automation_id + fire_time + trigger`** 三列，
> 不是原文写的两列。原因是它与本节 v0.4 修订第 1 条（先写 MISSED 再补跑）**直接冲突**：
> 那两条记录共享同一个 `fire_time`（补跑的 `original_fire_time` 就是被错过的那个时刻），
> 两列的唯一索引会让补跑那条插不进去 —— 表现是「历史里只有一条『错过』，任务再也没跑」。
> 两个模块各自都对，合起来才不对，所以它是被端到端接线测试抓出来的，不是单测。进程启动时先做一次 misfire 扫描：`[max(last_fire, now - catchup_window), now]` 区间内应触发而未落库的时间点，按 `misfire_policy` 处理，其余记 `MISSED / MACHINE_OFFLINE`。

**失败语义（Q8 已决策）**：上次未跑完又到点 → `SKIP` 并记 `skip_reason = CONCURRENCY`；失败不自动重试；`consecutive_failures` 连续 3 次 → 自动 `PAUSED` + 通知用户。执行历史只留本机，云端仅收 token / cost 统计摘要用于配额。

**设备迁移（Q15 已决策）**：「迁移到本机」= 改写 `device_id` + **把 misfire 基准重置为迁移时刻**（否则新设备一上线就按 `catchup_window` 补出一堆历史触发）。迁移是排他操作，用云端那份 automation 定义做乐观锁，避免两台设备同时认领。若工作空间路径在新设备上不存在，迁移必须失败并要求用户重选目录，不得静默改路径。

### 6.10 可视化（Visualizer）

纯前端职责。约定 agent 用受控 fence 输出，前端识别并渲染：

- ` ```mermaid ` → mermaid 渲染
- ` ```evowork-chart ` （JSON spec）→ Chart.js / Vega
- ` ```html ` → **沙箱 iframe**（CSP 严格限制，禁 script 外链）

> ⚠️ 安全：渲染模型生成的 HTML 是 XSS 面。必须在独立 origin 的 iframe + CSP 白名单内渲染。

### 6.11 安全与权限

三层纵深，全部复用：

```
① 沙箱层     SandboxPolicy（read-only / workspace-write / danger-full-access）
             + landlock/seccomp (Linux) / Seatbelt (macOS) / windows-sandbox
② 策略层     execpolicy 命令白名单 DSL
             + hooks(pre_tool_use / permission_request) 做租户策略与配额
             + requirements.toml 管理员强制层（allow_managed_hooks_only）
③ 审查层     guardian-v2 安全审查 subagent（风险分级 + 可信工具/技能白名单 + 证据留存）
             + AskForApproval::Granular 细粒度人工确认
```

EvoWork 需新增的 Hooks 策略包：

| Hook                  | 用途                                                                                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session_start`       | 注入租户策略、检查配额                                                                                                                                |
| `pre_tool_use`        | 审计留痕、敏感路径拦截（桌面/下载/文档目录白名单）；**能力面不得扩大**：安装时声明 `network: none` 的技能运行时出网一律拒绝并记审计（05 §3.3 规则 2） |
| `permission_request`  | 对接前端审批 UI + 企业审批流                                                                                                                          |
| `post_tool_use`       | 产物识别、成本累计                                                                                                                                    |
| `subagent_start/stop` | 并发数与预算控制                                                                                                                                      |
| `session_end`         | 审计归档                                                                                                                                              |

**v0.4 修订（依据 10 §2.3）**：敏感目录的**硬拦截清单对 `danger-full-access` 同样生效**，不可绕过。硬拦截 = 系统目录（`/System`、`/Windows`、`/usr/bin`…）+ 密钥与凭据（`~/.ssh`、`~/.aws`、keychain、浏览器 profile）+ EvoWork 自身配置（`~/.evowork/config.toml`、`requirements.toml`）。理由：用户点「完全访问」是为了让 agent 装依赖、改工作空间外的项目文件，不是为了让它读走 SSH 私钥；把这条做成不可绕过比在审批卡上写警告有效得多。第二级（桌面 / 下载 / 文档 / 工作空间之外的任何路径）走 `permission_request` 逐次审批。

### 6.12 可观测与成本治理

- `codex-rs/otel` → OpenTelemetry 导出，接自有 APM。**Q14 约束**：网关侧的 span 不得携带 prompt / 响应正文，只放 token 数、时延、错误码；应用日志与错误上报同理。
- `codex-rs/rollout-trace` → 完整执行轨迹，用于回放与事故复盘。
- `ext/goal` 的 `ThreadGoal` 已带 **token budget** 字段，可直接用作单任务成本上限。
- `TokenUsageContributor` → 实时计量对接配额系统。

**并发与预算（Q11 已决策）**：

| 项                                 | 结论                                                                                                                     | 实现                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| 单用户并行任务数                   | **3**，且按本机 CPU / 内存动态下调（Q1=A：机器就是资源上限）。**上限不可由用户上调，只可下调**（v0.4 修订，10 §5.1）     | `min(3, floor(可用内存GB / 2), CPU核数 - 1)`，最低 1；`subagent_start` hook 拒绝超限派生 + 前端排队 |
| 单任务 token 预算                  | **硬预算**；**定时任务不得不设**（v0.4 修订，07 §3.2）                                                                   | `ThreadGoal.tokenBudget`，无需自建                                                                  |
| 超预算行为                         | **暂停并询问用户**（不自动降级、不静默失败）                                                                             | 预算耗尽 → `turn` 暂停 + `request_user_input`                                                       |
| **审批超时**（v0.4 新增，10 §3.6） | 交互式任务**不自动拒绝**（用户回来还能继续）；**定时任务超时 10 分钟自动 `Decline`**，run 记 `FAILED / APPROVAL_TIMEOUT` | 定时任务没人看着，挂在审批上会一直占并发额度                                                        |

**第 15 章方向本期落地范围（Q12 已决策）**：只做两项，其余保留接口不实现。

| 落地项     | 复用件                                                    | 实现要点                             |
| ---------- | --------------------------------------------------------- | ------------------------------------ |
| 审计留痕   | `rollout-trace` + hooks（`pre_tool_use` / `session_end`） | 轨迹留本机，云端只收摘要（Q1=A、Q3） |
| 单任务预算 | `ext/goal` 的 `ThreadGoal.tokenBudget`                    | 与上面 Q11 是同一套机制，不重复造    |

> 未落地但保留接口：Agent 密码学身份（`agent-identity`）、对抗式验证（`guardian-v2` + `review/start`）、声明式目标持续 reconcile。
>
> **v0.4 明确「保留接口」的具体含义**（依据 10 §6）：`audit_log` 表预留 `agent_identity` 与 `verification_ref` 两个可空列、**不写入**；`review/start` **不在适配层暴露**。除此之外不为这三个方向留任何代码。

---

## 7. 上游改动清单（必须打补丁的点）

目标：控制在 5 个文件以内。

| #      | 位置                                                   | 改动                            | 能否避免                                                                                                                                                                       |
| ------ | ------------------------------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1     | `codex-rs/connectors/src/lib.rs:484`                   | `chatgpt_base_url` 默认值可配置 | 可用环境变量 `CODEX_APP_SERVER_CHATGPT_BASE_URL` 绕过，**无需改码** ✅                                                                                                         |
| P2     | `codex-rs/model-provider-info/src/lib.rs`              | 注册 EvoWork provider           | 可用 `config.toml` 的 `model_providers` 绕过，**无需改码** ✅                                                                                                                  |
| ~~P3~~ | ~~`codex-rs/collaboration-mode-templates/templates/`~~ | ~~新增 `ask.md`~~               | **v0.4 删除**（F1）：`turn/start.collaborationMode.settings.developer_instructions` 纯配置可实现，指令文本随 EvoWork 分发在 `config/modes/*.md`，不进内核仓库，**无需改码** ✅ |
| P4     | 品牌字符串（`CODEX_HOME`、UA、提示文案）               | 改为 EvoWork                    | 需改，且面较散 —— 只改对外可见字符串，保留内部路径名。**Q13 已决策保留 CLI**，故 CLI 的命令名、帮助文案、版本输出也进入"对外可见"范围，补丁面略增但仍在 K1 上限内              |
| P5     | 遥测端点                                               | 关闭/改向                       | 走配置                                                                                                                                                                         |
| P6     | `codex-rs/shell-command/src/bash.rs` · `codex-rs/core/src/unified_exec/process_manager.rs` | **覆盖已有文件要审批**：shell 命令用 `>` / `>|` / `&>` 截断写一个**已存在**的文件时，把「直接跑」改成「要审批」 | **不能**（2026-10-01，外部验收 D1-2 之后用户批准）。execpolicy 规则按段匹配只认不含重定向的纯命令；hook 不能发起询问（`permissionDecision: ask` 不被支持），`updatedInput` 对 shell 只能换 `command`、加不了 `sandbox_permissions`；判定「目标是否已存在」需要命令的工作目录，只有内核的审批点拿得到。补丁本体与逐个扩展点的说明：`patches/evowork/0001-exec-overwrite-approval.{patch,md}` |
| P7 | `codex-rs/git-utils/src/baseline.rs` · `codex-rs/memories/write/src/workspace_tests.rs` | **初始记忆基线为空树**，让首轮已有扩展笔记进入整理 diff；成功整理仍快照当前树 | **不能通过扩展点修正内部基线**：模型工具仅追加 note；技能/MCP/hooks 无基线协议，contributor 不持有该内部 Git 初始化事务。详见 `patches/evowork/0002-memory-initial-baseline.md`。 |

**结论（v0.4 修订）：真正的代码补丁只剩 P4 一项（品牌字符串），其余全部靠配置。** K1 的硬上限（≤5 文件 / ≤500 行）余量充足。这比 v0.3 的判断更强地验证了 D1。

**2026-10-01 修订：加 P6**（覆盖已有文件要审批，外部验收 D1-2）。P4 仍未落地，现有补丁只有 P6 一个，
占 2 个文件（K1 上限 5）。构建时由 `scripts/build-kernel.mjs` 把补丁打在内核源码的**导出副本**上编译，
`../codex` 本身不动（K1）。P6 不管 `apply_patch`（真模型改文件最常走这条）：它的删除与整篇覆盖由策略 hook
拒绝并指路到会弹审批的写法，不进内核（10 §2.4）。已知不覆盖：`>>` 追加、`tee` / `cp` / `mv` / 脚本语言里的写文件、
命令里先 `cd` 再相对路径写（按任务工作目录解析）、远端执行环境。

**2026-10-17 修订：加 P7**。首次（或损坏后）建立内部记忆 Git 基线时，旧实现已把所有现存 note 纳入“已处理”基线；Phase 2 diff 只剩空 raw 文件，模型可能合法完成却漏掉来源。首次基线改为空树，成功整理后的 reset 仍保存当前树，不清库、不改冷却时间、不重启内核。P6 + P7 共 4 个内核文件，遵守 ≤5 文件/≤500 行；正式工具/协议未变化。真实模型夹具还恢复产品默认 2 次流重试，Playwright 仍零重试；流内 HTTP 错误在网关按状态语义映射，不把 503 误当内核崩溃。

---

## 8. 里程碑与工作量估算

以 3–4 人研发（1 Rust / 2 前端+服务 / 1 技能与内容）为基准，单位：人周。

| 里程碑                                           | 内容                                                                                                                                                     | 估算  | 交付判定                                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------- |
| **M0 可行性验证**                                | 跑通 codex → 自研网关 → 国内模型；用 `codex exec` + 一个自写 PPT 技能完成端到端"生成汇报"                                                                | 3     | 一句话生成 pptx 成功                                                                   |
| **M1 模型网关**                                  | Responses API 完整语义（流式、工具调用、reasoning 降级、cache）+ **DeepSeek / Kimi / GLM-5.3-flash 三家适配**（Q2/Q16）+ 企业私有部署包（Q14）           | 8     | 官方 SDK 测试套件通过；三家均跑通端到端工具调用；日志/trace/错误上报三条路径均不含正文 |
| **M2a 服务层与协议适配**（v0.4 从 M2 拆出，Q27） | app-server 适配层 + 实验方法降级表 + 8 张本机 sqlite 表（含两个迁移器）+ 事件流→UI 状态投影 + 断连重连与会话恢复                                         | 2–3   | 前端只调语义化 API；杀掉 app-server 后 UI 能自愈并如实提示                             |
| **M2 前端 MVP**                                  | 三栏布局 + 任务列表 + 对话流（19 类 Item）+ 审批请求处理器 + 中断/追问 + 变更视图                                                                        | 10    | 覆盖清单第四、五章                                                                     |
| **M3 办公技能包**                                | documents / spreadsheets / presentations / charts + 文档解析管道 + **三档运行时分发**（v0.4 显式计入）                                                   | **9** | 覆盖清单 §2.1、6.2                                                                     |
| **M4 安全与策略**                                | Hooks 策略包 + guardian 分级映射 + 审计留痕（Q12）+ 单任务预算（Q11/Q12）+ **Windows 沙箱隔离强度评估**（Q6）                                            | 4     | 通过内部安全评审；Windows 侧给出明确的能力/降级结论                                    |
| **M5 Automations**                               | **本机常驻调度器**（misfire 补偿 + 系统唤醒 + 设备绑定，Q1=A）+ 执行历史 + 前端配置界面                                                                  | 5     | 覆盖清单第七章；关机 8 小时后按 misfire 策略正确补偿                                   |
| **M6 连接器**                                    | **仅浏览器 MCP**（Q9：国内生态集成本期不做）                                                                                                             | 2     | 网页任务与预览可用                                                                     |
| **M7 技能包 + 专家**                             | 企业私有源装载 + 角色内容（Q5：不做公开 registry 与审核）                                                                                                | 5     | —                                                                                      |
| **M8 可视化 + 产物分享 + 资料库**                | Visualizer + 本机产物索引 + 分享链接（Q10：默认关闭、逐次授权、有有效期）+ **资料库主体**（三栏 + 索引 + FTS 全文搜索，v0.4 范围增量，Q28） | **8** | 记忆按当前 Codex 基线另放「设置 → 个性化」 |
| **M9 桌面分发**（Q1=A 新增）                     | 打包（内核二进制 + Python/Node 解析运行时）、三平台签名/公证、自动更新、崩溃回收、EvoWork CLI 随包（Q13）                                                | 3     | 三平台安装包可自动升级，离线可用                                                       |
| **M10a 模型管理**（2026-09-08 新增，[11 §10](design/11-account-and-models.md)） | `safeStorage` 密钥库 + 设置页 + 模型注册表的 ① / ③ 两层 + 私有 endpoint + `SecretInput`（01 §5.35）+ `app.toml` 的 `mode`                                | 1–1.5 | 密钥不落明文盘（`secrets.bin` 密文 + 系统钥匙串）；`~/.evowork/gateway.env` 退役       |
| **M10b 账号**                                    | `packages/account` + identity MVP（邮箱密码 + 邮件验证，Q32=B）+ `apps/web/` 账号页与管理端 MVP + 租户模型（Q37=B）+ 网关 JWT 验签 + 计量 + 本机网关转发模式 | 3.5–4.5 | 上游 B 可用；租户管理员能配默认模型；未登录仍可用 BYOK（Q30=A）                        |
| **M10c 企业面**                                  | 配额策略 + 签名策略包下发（**与 M4 的两个遗留项合并**；租户已前移到 M10b）                                                                               | 1.5   | R11 缓解手段落地；企业形态可交付                                                       |

合计约 **57 人周**（≈ 4 人 × 3.6 月）到达本期范围对齐；**M10 三段另计 6–7.5 人周**（2026-09-08 新增，此前「账号与模型管理」没有任何里程碑承载它，见 [11 §2](design/11-account-and-models.md)）。**M10a 已实现**（2026-09-08），它不依赖 M10b，也没有任何外部前置条件。M10b 与 M10c（企业 OIDC SSO 除外）此后也已实现，外部前置（域名 / 发信域 / 云上部署）未解除，见 [status.md](status.md) P3.5。各里程碑的实现状态以 status.md 为准。

**v0.4 对合计的修正（53 → 57）**，三项都不是估算误差：

| 类型     | 内容                                                                                    | 增量 |
| -------- | --------------------------------------------------------------------------------------- | ---- |
| 漏排 A   | 服务层与协议适配没有独立里程碑，被 M2 的 10 人周隐含吞掉 → 单列 **M2a 2–3 人周**（Q27） | +2~3 |
| 漏排 B   | 解析运行时的三档分发（R10：办公随包、OCR 独立）在 M3 里未显式包含 → M3 8→9                     | +1   |
| 范围增量 | 资料库主体（清单里被拆散、真实产品里是一级入口）→ 并入 M8，5→8（Q28）                   | +3   |

与 v0.1（57 人周）的差异全部来自 v0.3 决策：M1 +2（Q2 国内模型）、M9 +3（Q1=A 桌面分发）、M6 −6（Q9 不做国内生态）、M7 −3（Q5 不做公开市场）；v0.4 又加回上表三项。

**关键路径 ≈ P0（1.5 周）+ M0（3 周）+ M1（8 周）≈ 12.5 周**，前提是网关有一名专职的人从 M0 结束就满负荷投入（Q21）。M0 之后三条泳道齐跑（网关 / 服务层+前端 / 技能与解析），**第 12 周内测可演示**（Q22）。

**不含**：多模态视频 / 3D（Q4）、国内生态集成（Q9）、公开技能市场（Q5）、第 15 章除审计与预算外的方向（Q12）。
**另需常设 0.5 人力**跟随上游做季度 rebase（Q7），不计入上表。

---

## 9. 风险登记册

| ID  | 风险                                                                                                              | 影响 | 概率             | 缓解                                                                                                                                                                                                                                                                                                                                                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------- | ---- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | **Responses API 网关工作量被低估**                                                                                | 高   | 高               | Q2 已决策必须支持国内模型 → M1 上调至 8 人周；M0 先做最小验证；每家模型的流式/工具调用差异单独建测试用例；预留 1.5 倍 buffer                                                                                                                                                                                                                                                                               |
| R2  | 上游 API 快速变动，rebase 成本失控                                                                                | 高   | 中               | 补丁清单化；CI 每日试合并；必要时在稳定 tag freeze                                                                                                                                                                                                                                                                                                                                                         |
| R3  | **定位摩擦**：codex 假设 git 仓库 + 编码场景，办公场景（"写个周报"）持续别扭                                      | 高   | 高               | M0 就在办公场景验证，而非编码场景                                                                                                                                                                                                                                                                                                                                                                          |
| R4  | 模型能力不足导致产物质量差（PPT 排版、图表美观）                                                                  | 中   | 高               | 技能内置模板库，减少模型自由度；**Q16 的 P0 里含轻量档 GLM-5.3-flash，M0 必须用它跑产物质量验证**，不达标就换旗舰档而不是靠模板硬扛                                                                                                                                                                                                                                                                        |
| R5  | Visualizer 渲染模型生成 HTML 引入 XSS                                                                             | 高   | 中               | 独立 origin iframe + 严格 CSP                                                                                                                                                                                                                                                                                                                                                                              |
| R6  | Apache-2.0 合规疏漏（NOTICE、商标）                                                                               | 中   | 低               | 法务过一遍；建 `THIRD_PARTY_NOTICES`                                                                                                                                                                                                                                                                                                                                                                       |
| R7  | 隐私承诺（"原始数据不上传"）与云端能力（分享链接、云端多模态）冲突                                        | 高   | **低**（已收敛） | Q1=A + Q3 硬约束把执行面整体留在本机；本机 Codex 记忆不与 ChatGPT 云端记忆同步。分享（Q10）与已登记图片模型调用（IMG-Q）都需显式授权、默认关闭；企业对话留存按 Q14 明示范围、期限及调阅权限，需验证策略隔离和到期清理 |
| R8  | Windows 沙箱成熟度低于 Linux/macOS                                                                                | 中   | 中               | Q6 已决策暂用上游 `windows-sandbox-rs`，不自研；M4 单独评估隔离强度，若不足则 Windows 侧禁用 `danger-full-access` 并以审批为主。**v0.4 补 UI 落法（10 §7）**：隔离不足时把 `evowork-full` 在 `permissionProfile/list` 里标成 `allowed: false` **并给出原因页**（设置→「本机安全能力」列出当前平台的沙箱类型、可用隔离级别、因此受限的功能），**不静默降级**；Q26 已决策 macOS 首发，Windows 随 M4 结论再定 |
| R9  | **本机调度不可靠**：关机 / 休眠 / 时区变更 / 多设备导致定时任务漏跑或重复跑                                       | 高   | 高               | D5 的 misfire 补偿 + 设备绑定 + 可选唤醒；前端如实展示"下次执行时间 / 上次跳过原因"，不承诺云端级 SLA                                                                                                                                                                                                                                                                                                      |
| R10 | **桌面分发成本**：安装包含内核二进制 + Python/Node 运行时（+100–300MB）、三平台签名公证、自动更新、内核随上游升级 | 中   | 高               | 单列 M9；完整 Python 办公运行时与字体在构建时安装验收并随包；首次部署零网络、零 pip；按架构构建；基础包压缩预算 400 MiB，办公目录预算 350 MiB（安装后）；记录实际 DMG/ZIP 与安装后体积；升级走差量包                                                                                                                                                                                                                                                                                                                                                      |
| R11 | **治理弱化**：Q1=A 后企业策略无法在服务端强制拦截，只能下发到每台设备                                             | 中   | 中               | 策略包签名 + 启动时校验 + `requirements.toml` / `allow_managed_hooks_only`；离线超期自动降级为只读模式                                                                                                                                                                                                                                                                                                     |
| R12 | **账号引入后 D9 的边界被逐步侵蚀** —— 「既然已经有账号了，任务列表 / 产物索引 / 记忆存云端也顺理成章」 | **高** | 高（推翻 Q17 / Q19 / K6，且不可逆） | D10 的三条机制化手段（schema 扫描 · 不注册 `userId` · 登出后行数不变）；任何新增云端数据面职责必须回到 D9 重新决策并在本文留痕                                                                                          |

---

## 10. 决策记录与剩余问题

> **2026-09-03 产品评审：Q1–Q16 全部决策完毕**，含三个阻塞项（Q1/Q2/Q3）与两个由 Q1=A 派生的问题（Q14/Q15）。
> **2026-09-05：Q17–Q20（产品，来自详细设计集）与 Q21–Q29（工程与排期，来自 work-priority）全部决策完毕，本章无开放项。**
> 本章保留结论与展开位置的指针，是后续详细设计的前提；要推翻其中任何一条，先改本章再改代码。

### 10.1 已决策（2026-09-03）

| #      | 问题                   | 决策                                                                                                              | 展开在                                 |
| ------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 🔴 Q1  | 部署形态               | **A 纯本地桌面应用** —— 执行 / 沙箱 / 解析 / 调度 / 产物索引全部在本机；云端只做账号·私有源索引·模型网关·分享托管 | **D9**、§4.1、D5、D6、§6.9、R9–R11、M9 |
| 🔴 Q2  | 主力模型与国内模型     | **必须支持国内模型** —— 网关是全量协议适配层而非薄转发；P0 名单见 Q16                                             | **D2**（语义矩阵）、M1（6→8）、R1      |
| 🔴 Q3  | 隐私边界               | **硬约束** —— 解析必须本地执行、不得用云端 OCR、离开本机的动作逐次显式授权                                        | §6.7、§6.6、R7                         |
| 🟡 Q4  | 图片 / 视频 / 3D 生成  | **3D 仍不做**；图片采用技能 + MCP + 本机服务 + 网关（IMG-Q1–IMG-Q11，首版已实施，15 §15）；**2026-12-23 修订纳入广告与产品推广视频**（VID-Q1–VID-Q10 全部确认，混合制片管线 + 按需受控临时图床，待启动 V0，见 29） | §6.8、§10.1.9、§10.1.14、N5；15、29    |
| 🟡 Q5  | 技能市场               | **v1 只做官方内置技能 + 企业私有源**，公开 registry / 审核 / 评分推 v2。**官方内置含 EvoWork 签名的精选源**（HUB-Q1，2026-10-02）                                            | §6.3、D9、M7（8→5）、N6                |
| 🟡 Q6  | Windows 支持           | **支持，暂用上游 `windows-sandbox-rs`**，不自研沙箱；隔离强度在 M4 单独评估                                       | §3.7、R8、M4                           |
| 🟡 Q7  | 与上游的关系           | **跟随** —— 季度 rebase，补丁硬上限 5 文件 / 500 行，常设 0.5 人力                                                | D7、§7、§8                             |
| 🟡 Q8  | 定时任务语义           | **SKIP**（不并行）+ **失败不自动重试** + **连续 3 次失败自动 PAUSE 并通知**                                       | §6.9                                   |
| 🟡 Q9  | 国内生态集成           | **本期不做** —— 飞书 / 企微 / 钉钉 / 腾讯文档 / ima / 乐享 / 企业网盘全部推 v2，只保留浏览器 MCP                  | §6.5、M6（8→2）、N7                    |
| 🟡 Q10 | 产物分享形态           | **A 显式授权后上传 EvoWork 云** —— 默认关闭、逐次授权、链接有有效期                                               | D6、D9、M8                             |
| 🟡 Q11 | 并发与成本上限         | **单用户 3 并行**（按本机资源动态下调）+ **单任务 token 硬预算** + **超预算暂停询问**                             | §6.12、D9                              |
| 🟢 Q12 | 第 15 章「下一代」方向 | **只落「审计留痕」与「单任务预算」两项**，其余保留接口不实现                                                      | §6.12、N4                              |
| 🟢 Q13 | 是否保留 CLI           | **保留**，以「EvoWork CLI」独立品牌对外                                                                           | §7 P4、M9                              |
| 🟡 Q14 | 模型网关托管形态       | **云端统一托管为主 + 企业私有部署包**；企业可按租户策略启用对话内容审计（企业 Kafka 版已实现）              | D2、D9、§6.12、M1、R7                  |
| 🟡 Q15 | 多设备定时任务归属     | **绑定创建它的设备**，其他设备只读 + 可「迁移到本机」；绑定设备离线超 7 天提示迁移                                | D5、§6.9                               |
| 🟡 Q16 | 国内模型 P0 名单       | **DeepSeek · Kimi · GLM-5.3-flash** 三家                                                                          | D2（适配重点）、M1、R4                 |

> Q16 的另一半"是否有自建推理服务"已在 v0.4 作为 Q29 正式决策为**「无」**：网关仍保留私有 endpoint + 自定义鉴权的配置项（成本≈0），但不为它专门排期。若后续确有自建推理，回到 D2 补一条适配。

### 10.1.1 产品决策 Q17–Q20（2026-09-05，来自详细设计集 §5）

四条都是**截图里存在、v0.3 第 10 章没有对应决策**的东西，且都触碰已定硬约束。结论 = 采纳详细设计集的默认方案。

| #      | 问题                                                            | 决策                                                                                                                                                                                                                                                    | 为什么这样定                                                                                                                                                                                            | 展开在                                                                            |
| ------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 🟡 Q17 | 是否提供个人云端存储？（截图 4 的「880.1 KB / 5.0 GB + 升级」） | **不做个人云盘**。配额条改为展示**本机磁盘占用**（产物 + 解析缓存 + 索引），右侧动作是「清理」而不是「升级」                                                                                                                                            | 它换来的用户价值（跨设备取文件）远小于它打破的隐私叙事：个人云存储会成为 D9 之外的**第五项云端数据面职责**，与 K6 / Q1=A 直接冲突，且"升级"意味着存储商业化。真要跨设备，Q10 的逐次授权分享通道够用     | [06 §3.5](design/06-library.md)                                                   |
| 🟡 Q18 | 是否做积分 / 成长 / 运营位？                                    | **2026-09-11 UI 评审更新：本版首页与侧栏不设置运营位，也不保留主路径 slot。** 未来如需积分或运营系统，必须另立需求并重新评审隐私与数据边界                                                                                                  | 对话优先的首页不应被常驻运营内容占用；已有空 slot 不能绕过产品评审形成隐性范围                                                                                                                                 | [01 §7.3](design/01-ui-design-system.md)、[03 §5](design/03-home-and-composer.md) |
| 🟡 Q19 | 「团队空间」是只读订阅还是双向协作？                            | **只读订阅**。复用 D9 已批准的「企业私有源索引」这条云端职责，把它从技能分发扩展到资料分发（同一通道、同一签名校验、同一信任模型）；写入方向仍走 Q10 的逐次授权。**「与我共享」收件箱 v1 不做**（Tab 不渲染）                                           | 这是唯一能既保住 D9、又让「团队空间」不是空壳的形态。双向协作 = 用户内容常态上云，直接推翻 D9，另需多端一致性、冲突合并、权限模型与审计，是独立产品级投入                                               | [06 §4](design/06-library.md)                                                     |
| 🟡 Q20 | 「助理」与「任务」的关系？                                      | **一个常驻的特殊 Thread**：固定 cwd（`~/.evowork/assistant/`）、内部只读（`evowork-ask`，不进 Composer 三档）、**不进任务列表**、可 `thread/fork` 升级为正式任务。token 消耗**计入**配额与预算，但在用量视图里单列一项「助理」。**2026-09-07：入口本期下架**（方案不作废，见 02 §4.2）—— 这条链路一行未实现，留着入口只能给一个「还没做好」的空页                                                          | 任务列表、产物、审批、预算这四套机制全部挂在 Thread 上；助理若自建会话存储，就要把四套机制各做一遍且与 D6/Q11 口径分裂。做成特殊 Thread 后天然拥有排队、中断、搜索、压缩、记忆能力，增量近零            | [02 §4.2](design/02-information-architecture.md)                                  |

### 10.1.2 三条截图与已定决策的冲突（决策已明确，UI 必须如实降级）

不构成新问题，但**不能照抄截图**：

| 冲突                                           | 已定决策                 | UI 处理                                                                                                                                                                                                          |
| ---------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 截图 2 的「SkillHub」公开市场 Tab、精选/评分位 | Q5：v1 不做公开 registry | Tab **直接不渲染**（不是置灰 —— 置灰会让用户反复点、反复失望）；只呈现「官方内置 + 企业私有源」两个来源，每张卡**必须标来源**（05 §3.2）                                                                         |
| 截图 3 的 18 张国内生态连接器卡                | Q9：本期只做 browser     | 不出现，**也不做"即将推出"占位卡**（占位卡等于承诺排期）；目录只列 browser + 用户自建 MCP + 私有源下发的 MCP，顶部常驻一行说明「本版支持通过 MCP 接入任意第三方服务，官方连接器目录将在后续版本提供」（05 §4.3） |
| 截图 4 的「与我共享」收件箱                    | Q10 只决策了出方向       | v1 只做「我分享的」；「与我共享」随 Q19 决策为不做（06 §4.3）                                                                                                                                                    |

**三条必须记住的交叉影响**（后续设计不要各自为政）：

1. **Q1=A 与 Q3=硬约束互相加固**：隐私不再靠"约束云端行为"兜底，而是部署形态的自然结果。代价集中在调度可靠性（R9）与分发体积（R10），已分别有落点。
2. **Q2 与 Q9 方向相反**：模型侧的国内适配全做（+2 人周），生态侧的国内集成全不做（−6 人周）。净工作量下降，但对外表述要分清 —— **"支持国内模型" ≠ "支持国内办公生态"**。
3. **Q1=A 削弱了 Q5/Q10/Q12 对云端的依赖**：私有源、分享托管、审计汇总都变成"薄且默认关闭"的云端功能，企业私有化时可以整层替换或直接离线。

### 10.1.3 工程与排期决策 Q21–Q29（2026-09-05，来自 [work-priority §6.2](work-priority.md)）

| #   | 问题                            | 决策                                                                               | 为什么这样定                                                                                                                                                                                         |
| --- | ------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q21 | 团队规模与开工日期              | **按 4 人配置（1 Rust / 2 前端+服务 / 1 技能与内容），且网关必须是专职一人**       | M1 网关是不可压缩的关键路径，兼职做它会把 12.5 周变成 20 周以上。若只有 1–2 人，范围砍到 P0 + M1 + M2a + M2 + M3（约 30 人周）、P3 全部推后，**而不是每个里程碑都做一半**                            |
| Q22 | 首个对外可演示节点              | **第 12 周内测**，交付面 = M0 + M1 + M2a + M2 + M3 的端到端「一句话生成 pptx」     | 这是关键路径的自然落点，不需要为它挪范围；再早只能演示 demo 级别的东西，反而消耗一次演示机会                                                                                                         |
| Q23 | 桌面壳 Electron 还是 Tauri      | **Electron**                                                                       | Tauri 的核心优势是安装体积，但 R10 已确定要随包 Python 解析运行时（+100–300MB），体积优势被抹平；而本项目要做的侧载子进程管理、自动更新、崩溃回收、三平台公证，Electron 侧方案成熟度明显更高         |
| Q24 | 前端技术栈                      | **React + TypeScript + Vite；01 的 32 个组件全自建（token 驱动），不引 UI 库**（决策时 32 个，现为 37 个，见 01 §5）     | 截图的视觉语言（暖灰底、深色选中态分段控件、目录式两栏）与任何现成库的默认风格都不一致，改造成本高于自建；而 01 已把 token 与规格写到可直接实现的粒度                                                |
| Q25 | 对外品牌 EvoWork 还是 WorkBuddy | **代码与文档统一落 EvoWork**；WorkBuddy 作为候选对外名保留                         | K5 只禁第三方品牌，不禁我们自己的名字。改名只影响 01 §2 一组 token 与文案、不影响任何布局，但**越晚改，散落在 P4 补丁里的字符串越多**，而补丁面有 K1 硬上限                                          |
| Q26 | 是否 macOS 首发                 | **macOS 首发**；Windows 随 M4 的隔离强度结论再定                                   | R8 明确 Windows 沙箱成熟度低于 macOS/Linux，且 Q6 已决定不自研沙箱。若 M4 评估不足，Windows 侧要禁用 `danger-full-access` 并改以审批为主 —— 这是产品体验差异而非工程量差异，需要产品先看到结论再承诺 |
| Q27 | M2a 是否单列里程碑              | **单列 M2a，2–3 人周，从 M2 的 10 人周里显式拆出**（已回写 §8）                    | 它是 8 张本机表 + 适配层 + 重连语义，一行 UI 都不含。混在 M2 里必然被前端进度挤压，而它被挤压的直接后果是前端绕过适配层直连实验方法 —— 破 K2，且 rebase 就碎                                         |
| Q28 | 资料库的 3 人周增量             | **并入 M8，M8 从 5 改为 8 人周**（已回写 §8）                                      | 资料库与产物索引、分享授权共用同一批本机表和同一套三栏骨架，拆成 M8b 只会多一次上下文切换                                                                                                            |
| Q29 | 是否有自建推理服务              | **按「无」处理**；网关保留私有 endpoint + 自定义鉴权的配置项（成本≈0），不为它排期 | 保留配置项的成本几乎是零，而为一个不存在的 endpoint 做适配与测试不是                                                                                                                                 |

### 10.1.4 账号与模型管理 Q30–Q37（2026-09-07 决策，2026-09-08 回写自 [11 §9 / §13](design/11-account-and-models.md)）

八条的共同前提是 **D10**（账号是凭据，不是数据归属主体）。**Q30 / Q31 / Q34 / Q37 四条直接影响写码方式**，已同步进 CLAUDE.md 第 8 节。

| #   | 问题                     | 决策                                                                                                                       | 为什么这样定 / 落在哪                                                                                                                                                     |
| --- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q30 | 未登录能否使用产品       | **A 能用**，BYOK 与登录**并列**；未登录可用全部执行面，**但只能用自定义模型**                                              | Q1=A 的整个叙事是本地优先，强制登录会把一个不需要联网的执行面变成需要联网的。机制化：未登录时对我们的域名**零请求**（连模型清单都不拉），拔网线后自定义模型仍可用。**2026-10-02 补充（HUB-Q3=B）**：「零请求」指的是**自动或后台发起的**请求；用户显式触发的可以发（点登录、点安装办公扩展、点插件页的刷新），用户在设置里打开自动拉取，这个动作本身就是显式授权。这条只在这里写一次，其他需要它的设计引用这里 |
| Q31 | 多账号共用一台机器       | **A 不做产品内隔离** —— 隔离边界是 OS 账号                                                                                 | 直接推出 D10：本机表不引入 `user_id`；换账号登录后看到的还是这台机器原有的任务与产物，且**登录页必须写明这一点**，不让用户自己推断                                         |
| Q32 | 注册凭据形态             | **B 邮箱密码 + 邮件验证**为主路径（企业 OIDC SSO 不受影响，在 M10c）                                                       | 把 §10.1 里唯一可能长于开发周期的采购项（短信通道 + 实名资质）换成发信域配置（天级）。代价：identity 多一套密码职责（argon2id · 限速锁定 · 一次性令牌），+2~3 人日         |
| Q33 | 登录交互形态             | **A 系统浏览器 + OAuth Code + PKCE + loopback 回调**；device code 不做                                                      | 与 Q32=B 合起来是硬约束：**密码只出现在 WEB 的表单里**，客户端进程与 IPC 里没有 `password` 字段。内嵌 webview 是改不掉的钓鱼面，且多数企业 IdP 直接拒绝它                   |
| Q34 | 密钥与令牌存哪           | **A Electron `safeStorage`**（Keychain / DPAPI / libsecret），密文落 `~/.evowork/secrets.bin`；不可用时**显式让用户选**     | 明文文件与 Q14「密钥托管」的卖点冲突，且 refresh token 落明文等价于账号落明文。**已随 M10a 实现**：`gateway.env` 迁移后改名 `.migrated`，密钥不读回渲染层，只显示后四位   |
| Q35 | 计量与配额的上行内容     | **A 只上行身份 + 聚合计量**，`threadId` 与任何自由字符串都不上行                                                            | 见 D9 新增的出网路径登记：带上 `threadId` 云端就能重建活动时间线，那已是内容面                                                                                             |
| Q36 | BYOK 与托管能否共存      | **A 能，同一台机器上并存**，靠每条目录条目的 `credentialSource`（`byok` / `hosted` / `private`）区分                        | 这条与"内核只有一个 provider base_url"冲突，解法就是 **D11**（本机网关按 model id 路由上游）。字段对用户可见，因为它同时回答"花谁的钱"和"数据过谁的境"                     |
| Q37 | 「管理员」是谁           | **B 租户管理员**（我们的运营 = 一个内部租户；私有部署 = 只有一个租户）                                                     | 一套代码覆盖三种形态。代价：**租户模型从 M10c 前移到 M10b**（+3~5 人日）。管理端在 `apps/web/`，**客户端没有管理界面**，且管理端 API 的类型里没有能装内容的字段           |

**这八条里有两条是"结构上不可能"型的机制**（同 K6 的整目录扫描、Q14 的字段注册表）：计量类型里没有 `threadId`（Q35）· 客户端目录条目类型里没有 `apiKey`（Q36 / §13.2）。不是靠约定，是想记就得先改类型，而改类型会被 review 看见。

**Q38–Q44 只记在 [11 §9](design/11-account-and-models.md)**，本节不复制一份（那个领域的决策真源是那张表）。其中两条要在这里点名，因为它们越过了账号这一块：

| # | 状态 | 一句话 |
| --- | --- | --- |
| Q43 | ✅ 2026-09-20 | 管理端的用量**只给租户总量 + 按人当期累计，不给按人按天曲线** —— 时间序列就是一条成员作息时间线，会把 Q35=A 在类型层做到的"装不了内容"在图表层拼回来 |
| **Q44** | ❓ **未决策 —— 当前唯一开放项** | **企业私有源索引（D9 云端职责第二项）的管理面做到哪一层**：推荐"只注册源与签名密钥，内容留在企业侧"。若做成"管理端可上传并浏览文件树"，它与企业云盘的差别只剩措辞，Q17 刚砍掉的存储面会从管理侧长回来。**开着期间不要先建 `/admin/sources`** |

### 10.1.5 Composer 主模式 Q45（2026-09-21）

| #      | 问题                                              | 决策                                                                                                                                                                                                                                                                                                                                 | 为什么这样定                                                                                                                                                                                                                          | 展开在                                                                                         |
| ------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 🟡 Q45 | Composer 常显三项继续用 Craft / Plan / Ask 吗？   | **不用。** 换成 **请求批准 / 帮我批准 / 完全访问**。三档控制「动手前要不要问你」，不控制「先规划 / 只讨论」。默认「请求批准」。完全访问要二次确认、仅当前任务，硬拦截仍生效。帮我批准依赖 `turn/start.approvalsReviewer = auto_review`；未接通时**禁用并给原因，不隐藏、不静默降成请求批准**。清单第三章与 D8 的 Ask 一级模式从 Composer 下架。 | 用户截图对照的就是内核审批三档，不是协作风格。Craft/Plan/Ask 把「想不想动手」和「问不问你」绑在同一个选择器里，而真正要选的是后者。内核已经有 `permissions` + `AskForApproval` + `ApprovalsReviewer`，不必再发明一套 ModeKind。     | [03 §4.5](design/03-home-and-composer.md)、[10 §2.4](design/10-security-permissions-ux.md)、D8 |

**写码时意味着什么**（**2026-09-21 已接线**：Composer → `send(modeId)` → `turn/start` 三字段；`auto_review` 仅单测、未对真实内核验证，见 [status.md](status.md) P2-2）：

1. Composer 常显选择器三项改为上表；**不再另设权限下拉**（三档已经是权限 + 审批的合体）。企业自定义 `[permissions.<id>]` 出现在同一菜单底部，未知 id 不隐藏（10 §2.2）。
2. 前端仍只传 `{scenarioId, modeId, overrides}`。`modeId` 为 `request-approval` / `approve-for-me` / `full-access`。适配层展开为 `permissions` + `approvalPolicy` + `approvalsReviewer`，`collaborationMode.mode` 固定 `default`。
3. `bridge.send` **必须**把 `modeId` 带进 `turn/start`。（写作时）发送链路不传 `permissionId`，任务始终用场景包 `evowork-workspace` —— 这是 Q45 的实现前置，不能让用户选一个看起来生效、实际没用的档位。
4. 帮我批准在 `approvalsReviewer` 不可用或 Guardian 未开时：`allowed: false` + 「安全自动审查还没接通」，**禁止**当成请求批准发出去。
5. 完全访问在 Windows 隔离未知/不足时按 10 §7 停用并给原因页（Q26），不静默降级。

### 10.1.6 电脑操控 CU-Q1–CU-Q6（2026-09-24，来自 [12 §15](design/12-computer-use.md)）

| # | 状态 | 决策 |
| --- | --- | --- |
| **CU-Q1** | ✅ 已确认 | **A：首版仅支持 macOS 14.4+。** Windows UIA 与 Linux Wayland/X11 驱动作为后续独立能力，不进入首版；跨平台协议占位不等于已有平台支持。 |
| **CU-Q2** | ✅ 已确认 | **A：随基础包但默认关闭。** Helper 与 MCP server 不走首次使用下载；安装时不申请 TCC 权限，用户首次明确使用时才启用和引导授权，企业 requirements 可继续禁用。 |
| **CU-Q3** | ✅ 已确认 | **A：允许“始终允许某 App”。** 持久授权只作用于 App 准入；本机保存、可撤销，不跳过动作审批、硬禁止或具体 App deny。未采纳 C 的企业版一律禁用。 |
| **CU-Q4** | ✅ 已确认 | **A：支持浏览器 App，但 browser connector 优先。** Computer Use 只补 CDP 覆盖不到的界面；所有 URL、上传、下载、提交和数据外发拒绝跨通道继承。 |
| **CU-Q5** | ✅ 已确认 | **A：AX 正文与截图随本机任务历史留存并明确告知。** 归档不删除；真实删除任务/清理历史时必须删除 rollout、图片/blob 与索引；结构化审计仍不保存正文。 |
| **CU-Q6** | ✅ 已确认 | **A：终端和系统设置全部硬禁止。** 在激活、AX、截图前拒绝，持久授权、审批和完全访问不可覆盖；命令走受控 shell，系统设置由用户手动操作。 |

电脑操控已部分实现、发布闸门关闭（`releaseVerified=false`）：协议、MCP、宿主授权与 UI、macOS Helper 源码及原生编译已落地，CU-M0–CU-M4 均未达到整体完成定义（剩余见 [12 §17](design/12-computer-use.md)）；现状、优先级和分发边界分别登记在
[status.md](status.md)、[work-priority.md](work-priority.md) 与 [build-and-deploy.md](build-and-deploy.md)。

### 10.1.7 插件 Hub HUB-Q1–Q11（2026-10-02，来自 [13 §10](design/13-plugin-hub.md)）

沿用 §10.1.6 的做法：保留 HUB-Q 编号，不另占 Q 号。**改动了总纲已有决策的是前三条**（Q5 · D9 · Q30），已在对应位置回写。

| # | 状态 | 决策 |
| --- | --- | --- |
| **HUB-Q1** | ✅ 已确认 | **A：EvoWork 签名的精选源算 Q5 的「官方内置」。** 仍不接受第三方提交、不做评分（N6 已改） |
| **HUB-Q2** | ✅ 已确认 | **A：并入 D9「企业私有源索引」，不新增第五项云端职责。** 官方源内容包在 EvoWork CDN，企业源内容留在企业侧 |
| **HUB-Q3** | ✅ 已确认 | **B：未登录默认不自动拉，设置里可手动打开；插件页「刷新」算显式触发。** 由此补充 Q30（§10.1.4）。不再要求安装包附带索引快照 |
| **HUB-Q4** | ✅ 已确认 | **A：能力不扩大就静默更新，扩大就重新确认，吊销立即停用。** 保留上一版可回滚 |
| **HUB-Q5** | ✅ 已确认 | **A + 没写许可的也收。** 宽松许可（MIT · Apache-2.0 · BSD · ISC · CC0 · CC-BY-4.0）走完整流程；Proprietary、source-available、copyleft 不收 |
| **HUB-Q5a** | ✅ 已确认 | **A：没写许可的只做索引，不托管、不改写**，用户安装时从上游直连下载。不主动请求授权。上线前请法务确认 |
| **HUB-Q6** | ✅ 已确认 | **B：远程 MCP 与 stdio 连接器都发，stdio 一律 P2**（输入名称确认，同时算信任；任何更新都要重新确认） |
| **HUB-Q6a** | ✅ 已确认 | **A：stdio 只允许包内自带的 JS / Python 源码**（Electron 自带 node / 办公运行时），禁止原生二进制与运行时拉包（`npx` / `uvx` / `pipx run`） |
| **HUB-Q7** | ✅ 已确认 | **A：Hub 可以发布随包技能的新版本**，版本高的生效，卸载后回落随包版本 |
| **HUB-Q8** | ✅ 已确认 | **B：「套件」Tab 长期保留，只列本机与工作区市场。** 安装前审计、带 apps 的不可装、插件内 MCP 与 hooks 按 P2（13 §9.1） |
| **HUB-Q8a** | ✅ 已确认 | **B：git / npm 来源的套件插件先装后审。** 装前预写停用，审计通过并确认后启用，不通过即卸载；预写停用是否生效待实测（13 §12 V6） |
| **HUB-Q9** | ✅ 已确认 | **A：内容与管道放独立仓库 `evowork-hub`，审计规则从本仓库引用、不复制。** 云端与客户端的审计结论按规则版本比对 |
| **HUB-Q10** | ✅ 已确认 | 自写专家及许可明确、经审核的单人专家。Hub 将第三方清单转换为原生角色，专家团留待后续 |
| **HUB-Q11** | ✅ 已确认 | **A：策略包开关 `disableOfficialHub` + 部署环境变量 `EVOWORK_HUB_OFFICIAL=off` + 离线包 `EVOWORK_HUB_BUNDLE`（附只能减不能加的企业白名单）。** 关掉时已装的精选条目停用并说明原因 |

插件 Hub 的 H0 / H1 客户端、H3 管道 G1–G4 与 H6 企业管控已实现（2026-10-02），官方源地址与公钥 2026-10-03 起钉入 App；H2 托管发布、H4 与企业私有源的现状见 [13 §13.1](design/13-plugin-hub.md)。原先「应该先做」的 [13 §9](design/13-plugin-hub.md)「套件」Tab 修复已于 2026-10-02 完成（见上文 K6 登记里那条订正）。

### 10.1.8 在线升级 Q46（2026-10-02，来自[在线升级提案](superpowers/specs/2026-10-02-online-update-design.md) §4 B1）

「用户显式触发的请求可以发，自动或后台发起的不行」**不在这里另立**，直接引用 §10.1.4 的 Q30。Q46 只定在线升级特有的六件事，六条都按建议采纳：

| # | 问题 | 决策 | 为什么这样定 |
| --- | --- | --- | --- |
| ✅ Q46-1 | 已登录时要不要自动检查？ | **要，每天最多一次；用户可以关掉**（2026-10-03 补：已登录也给开关，默认开） | 登录后本来就在和我们的云通信；升级不需要 Hub 那样每小时一次 |
| ✅ Q46-2 | 未登录时怎么处理？ | **默认不自动检查，设置里给一个开关**。设置 → 关于里的「检查更新」随时可以点 | Q30：手动点算显式触发，打开开关本身就是显式授权 |
| ✅ Q46-3 | 这个开关和 Hub 的「未登录时也获取 EvoWork 精选内容」（13 §5.6）合不合并？ | **分开** | 用户很可能想要安全更新、却不想要精选内容；合成一个开关就把两件事捆在一起授权了 |
| ✅ Q46-4 | 检查到新版本之后做什么？ | **只提示，不自动下载**。有了证书、改成自动安装以后，下载前也先问用户 | 安装包约 200MB；没有证书时安装本来就得手动（U4），提前下载没有意义 |
| ✅ Q46-5 | 要不要强制更新或设最低版本？ | **不强制。本机执行面永远不因为版本旧而停用**；云端服务可以拒绝过旧的客户端，并说明「需要更新 EvoWork 才能使用登录 / 托管模型」 | 强制更新与 Q30「拔网线也能用」冲突；与 Hub 的「需要更新 EvoWork」卡片状态是同一个思路 |
| ✅ Q46-6 | 企业怎么管？ | **照 HUB-Q11=A**：策略包开关 `disableUpdateCheck` + 部署环境变量 `EVOWORK_UPDATE_FEED`（`off` 或内网镜像地址，由 MDM 下发）+ 离线企业自己分发安装包。**暂不做锁版本** | 和 Hub 一套管法；关掉检查加上企业自己分发，已经能达到锁版本的效果 |

**写码时意味着什么**（**2026-10-03 已落地**，`apps/desktop/src/main/update-check.ts`；第 6 条仍未做）：

1. 请求只有 GET（清单 + 清单签名），**不带账号令牌，也不带 `deviceId`**，登录后同样不带（与 13 §4.4 同一口径）。版本比较放在客户端做，请求里不带版本号。
2. `disableUpdateCheck` 或 `EVOWORK_UPDATE_FEED=off` 生效时，**手动「检查更新」也不发请求**，入口位置如实写明「你所在的组织统一分发 EvoWork 的更新」，不静默隐藏（与 HUB-Q11 的处理一致）。`PolicyPackPayload` 加字段是代码改动，实现时再做。
3. 自动安装要等 U4（证书）。没有证书期间，升级是「应用内下载并校验 → 用户自己替换」，做法见提案 §4 B4。
5. **2026-10-03 落地时用户补定的三条**：已登录也能关自动检查（Q46-1 修订）；安装包下到「下载」文件夹；**首页不放任何提示**（「装回旧版本」「办公扩展需要更新」两条提示条都不做），有新版本只在设置「关于与更新」那一项上点一个点。
6. 策略包里的 `disableUpdateCheck` 还没做：要同时改 `packages/account`、identity 与管理端，可参照 Hub 的 `disableOfficialHub`（HUB-Q11，2026-10-02 已随 H6 落地）的做法。在那之前企业管控只有 `EVOWORK_UPDATE_FEED=off`。
4. 出网边界登记在 D9 的「K6 登记：在线升级检查与下载」。

### 10.1.9 AI 生图与编辑 IMG-Q1–IMG-Q11（2026-10-06，来自 [15 §13](design/15-ai-image-generation.md#13-已确认决策与建议依据)）

用户明确确认十一项**均采纳建议**。保留 IMG-Q 编号；Q4 范围不变，更新其路线/成本及 Q9 的模型工具范围，产品决策不等于 G0–G3 已验收。

| # | 状态 | 决策 |
| --- | --- | --- |
| **IMG-Q1** | ✅ 已确认 | **Seedream 优先，OpenAI Images 可选**；具体型号以账号可开通且生成/编辑探针通过为准 |
| **IMG-Q2** | ✅ 已确认 | **首版 BYOK 或已有组织私有服务**；不承诺免 Key/免费生图，托管后续接入 |
| **IMG-Q3** | ✅ 已确认 | **B 路线：官方技能 + 图片 MCP + 本机服务 + 网关**；允许 Q4 图片工具，不开放国内办公生态集成、不改内核 |
| **IMG-Q4** | ✅ 已确认 | **单图自然语言编辑和连续版本必须交付**；区域编辑按能力进入下一切片 |
| **IMG-Q5** | ✅ 已确认 | **一张输入、一张输出**；透明底仅能力实测通过后显示，多参考/多候选不首发 |
| **IMG-Q6** | ✅ 已确认 | **具体范围云端授权**；首次配置不替代上传授权，按任务、provider、输入哈希和次数/金额限额复用，变更范围重新确认 |
| **IMG-Q7** | ✅ 已确认 | **每次一张、单次确认或本任务连续授权最多十次、一个在途**；可靠价格可得时再加金额上限，未知消费占用额度 |
| **IMG-Q8** | ✅ 已确认 | **仅用户交互发起的根任务**；自动化/子任务付费与上传暂不开放，不自动重试 |
| **IMG-Q9** | ✅ 已确认 | **云端能力默认关闭、明确选择**；私有要求只列组织允许 endpoint，离线无服务时如实不可用 |
| **IMG-Q10** | ✅ 已确认 | **保留原图与成功产物，清理工作副本/缓存**；崩溃暂存至多 24 小时，任务删除阻止迟到回调重建数据 |
| **IMG-Q11** | ✅ 已确认 | **不覆写原图，另存新版本** |

G0 接缝与 Flash 生成/编辑已验证，首版已实施（[15 §15](design/15-ai-image-generation.md)）；未核实能力（G4、OpenAI Images、组织私有服务）不得宣称可用。新增模块与打包验收按 15 §6 / §12，当前实现事实只登记在 status.md。

### 10.1.10 扫描件 OCR 与资料库正文检索（2026-10-06）

用户明确确认十二项**均采纳建议**。保留 OCR-Q 编号，不另占 Q 号；详细方案见 [16 v0.2](design/16-ocr-and-library-search.md#12-已确认决策2026-10-06)。本机解析与正文索引的范围已确认；本地首版已于 2026-10-06 实现，发布验收与 O4 未完成，见 [16 §14](design/16-ocr-and-library-search.md)。

| # | 状态 | 决策 |
| --- | --- | --- |
| **OCR-Q1** | ✅ 已确认 | **先验证 Tesseract 5 + fast 数据**，本地 CPU、离线；固定中英文基准决定是否发货，未通过再评审 PaddleOCR，不静默替换引擎 |
| **OCR-Q2** | ✅ 已确认 | **简体中文 + 英文**，方向检测随包；其它语言后续显式安装 |
| **OCR-Q3** | ✅ 已确认 | **扫描/混合 PDF、PNG/JPEG/静态 WebP，印刷体优先**；表格先保证文字检索，手写/TIFF/HEIC/复杂版式后续 |
| **OCR-Q4** | ✅ 已确认 | **开启后索引当前可见本地产物、明确导入资料和勾选加入的附件**；普通任务附件默认仅用于当前任务 |
| **OCR-Q5** | ✅ 已确认 | **PDF 疑似扫描页在组件就绪且本地处理偏好允许时自动处理；普通图片显式识别** |
| **OCR-Q6** | ✅ 已确认 | **单文件复制到受控“我的资料”目录**，保留外部原文件；暂不目录订阅 |
| **OCR-Q7** | ✅ 已确认 | **字面正文检索、短词、文档级 AND、范围筛选与来源定位**；语义检索和自动问答后续 |
| **OCR-Q8** | ✅ 已确认 | **页级保存与继续**；失败/超时/停止保留完成页，引用部分正文必须确认，主动停止跨重启保留 |
| **OCR-Q9** | ✅ 已确认 | **采用 16 §9.1 默认限额**：20 文件/批、PDF/Office ≤200 MiB、OCR 图片 ≤20 MiB、100 页/批、1600 万像素/页、30 秒/页、120 秒交互批次、200 万字符/文档、1 OCR 在途；10 GB 本机软上限暂停新增后台正文/OCR，查询 ≤200 字符、20 文件/页 |
| **OCR-Q10** | ✅ 已确认 | **原文件 + Markdown/页来源缓存，PDF 按物理页定位**；不首发可搜索 PDF 导出或原版复原 |
| **OCR-Q11** | ✅ 已确认 | **移除检索保留原文件且持久排除；删除“我的资料”仅删管理副本及关联缓存/索引；缓存可清理后重建** |
| **OCR-Q12** | ✅ 已确认 | **macOS arm64/x64 先验收**；O0–O3 最小可用，O4 正式发布，其它平台验过再开放 |

O0 须固定包/语言/渲染器清单与样本，验证离线可搬运、实际识别、子进程网络/文件强制隔离、短词搜索和查询中断；质量与性能目标不等于实测。当前事实继续以 status.md 为准。

### 10.1.11 敏感信息保护 SD-Q1–SD-Q15（2026-12-05，来自 [26 §17](design/26-sensitive-data-protection.md)）

保留 SD-Q 编号，不另占 Q 号；十五项（含 SD-Q2 补充）已全部确认，架构落点回写为 **D12**。

| # | 状态 | 决策 |
| --- | --- | --- |
| **SD-Q1** | ✅ 已确认 | **先实现方案 C（云端执行），预留方案 A（本机网关执行）接口暂不支持；仿真采用同格式、过校验的假值** |
| **SD-Q2** | ✅ 已确认 | 覆盖云端托管与企业私有模型，未登录个人用户首版不提供；启用时若策略包仍允许 BYOK，管理端强提示并提供一键跳转到策略包关闭 `allowCustom`（不自动静默改写） |
| **SD-Q3** | ✅ 已确认 | **A**：首版规则 + 校验位 + 自定义词典，仅中国大陆；不做本机 NER 与国际证件 |
| **SD-Q4** | ✅ 已确认 | 默认保留手机号号段、银行卡 BIN、身份证性别、公共邮箱域名；身份证省份与出生年默认不保留，管理员可按类型开启 |
| **SD-Q5** | ✅ 已确认 | 内置类型默认仿真，凭据默认拦截，IP 默认仅记录；金额与日期不在检测范围内 |
| **SD-Q6** | ✅ 已确认 | 本轮用户输入（`input` 末条）命中拦截类时整轮拦截（`invalid_prompt`）；历史或工具输出命中自动降级为不可逆部分打码后放行 |
| **SD-Q7** | ✅ 已确认 | 检测异常或正则超时默认 **fail-closed**，允许管理员切为 fail-open |
| **SD-Q8** | ✅ 已确认 | **A**：自定义词典加密存于 `identity`（设条数上限），方案 C 下仅云端内存解密、不下发终端 |
| **SD-Q9** | ✅ 已确认 | **A**：与企业对话审计（25）联用时**先审计再仿真、先还原再审计模型输出**，审计库全链路存原值 |
| **SD-Q10** | ✅ 已确认 | **A**：管理端提供按类型、按策略版本的周期聚合计数，不含 `threadId` / `userId`、不按天切分（Q43） |
| **SD-Q11** | ✅ 已确认 | **A**：云端经非内容响应头 `x-evowork-sensitive-summary` 回传类型与个数，桌面过程块展示提示，员工不可自行豁免 |
| **SD-Q12** | ✅ 已确认 | **A**：默认放行图片并明示不覆盖图片内容，提供租户级开关「启用保护时拦截含图片请求（`blockImages`）」 |
| **SD-Q13** | ✅ 已确认 | 首版仅覆盖 `/v1/responses` 模型对话；生图提示词放 v1.1；语音转写、分享上传不在范围内 |
| **SD-Q14** | ✅ 已确认 | 对外口径定为「云端强制仿真与拦截（需配合禁用自定义模型实现全流量覆盖）」 |
| **SD-Q15** | ✅ 已确认 | 首版仅还原完整值及分隔符变体，不做「尾号 2184」等模型局部改写还原 |

### 10.1.12 Windows 电脑操控 CUW-Q1–Q12（2026-12-15，详见 [27 §13](design/27-computer-use-windows.md)）

这是 CU-Q1 之后的独立 Windows 能力。CUW-Q1–Q12 已确认。Windows 电脑操控尚未启用。

| 决策 | 结论 |
| --- | --- |
| CUW-Q1=B、Q2=A | 支持 x64 Windows 10 22H2 和 Windows 11 22H2+，Helper 使用 Rust 与 `windows` crate。 |
| CUW-Q3=C、Q4=A | 暂不签名，维持按用户安装。未签名构建不能通过 Windows 电脑操控的正式发布校验。 |
| CUW-Q5=C、Q6=B | 无签名目标应用与签名应用享有相同授权选项。管理员窗口在申请并实际取得所需 `uiAccess` 能力后支持，当前构建拒绝。 |
| CUW-Q7=A、Q8=A、Q9=A | 资源管理器仅支持通过安全评审的文件系统位置，评审未通过则整体拒绝。保留 `Meta+*` 并映射到 Ctrl。WGC 失败时用 PrintWindow。 |
| CUW-Q10=B、Q11=A | 首版验收覆盖记事本、资源管理器、Office、微信、企业微信、WPS、钉钉。安装时为 Helper 关闭 WER 本地转储。 |
| CUW-Q12 | W0 验证通过后即可继续 W1–W4，无需等待 macOS 首版发布。 |

### 10.1.13 手机端（iOS & Android）M-Q1–M-Q10（2026-12-23，详见 [28 §13](design/28-mobile.md)）

手机端定位为桌面端遥控器与单据采集入口（不执行任务、不保存文件）。M-Q1–M-Q10 已全部确认，尚未实现。

| 决策 | 结论 |
| --- | --- |
| M-Q1 | 手机与桌面采用可公有云/企业自托管的无状态 E2EE WebSocket 中继通信，传输层抽象以预留后续局域网直连（已登记 K6 / D13）。 |
| M-Q2 | 采用 `React Native + Expo（Prebuild / Development Build）` 同时覆盖 iOS 与 Android；iOS 扫单用 `VisionKit`，Android 走无 GMS 离线扫单方案。 |
| M-Q3 | 采用 `services/identity` 登录 + 桌面一次性二维码 E2EE 公钥配对双层绑定；首版仅面向登录/企业部署用户，暂不覆盖 Q30=A 无账号模式。 |
| M-Q4、M-Q5 | （2026-12-20 确认）表单模板作为技能的一部分随插件中心分发；照片不新增像素扫描，沿用 SD-Q12（`blockImages` 开则本地 OCR + 文本替换，关则原样发送并明示）。 |
| M-Q6、M-Q7 | 首期语音输入直接复用 iOS / Android 系统原生听写，不阻塞于桌面 14；手机端权限上限为「请求批准」，不提供「完全放行」与「本任务内始终允许」。 |
| M-Q8 | Phase 1 接 iOS APNs + 双端前台长连，Phase 1.5 补齐国产 Android 厂商推送（M0 并行申请资质）；完全断网企业关闭公网推送。 |
| M-Q9、M-Q10 | Phase 2 首批提供 2 个示例表单技能（差旅报销单、供应商名片入库）；Phase 1 走 TestFlight + 内测 APK / 企业分发，Phase 2 完成合规后提交正式商店。 |

### 10.1.14 广告与产品推广视频生成 VID-Q1–VID-Q10（2026-12-23，详见 [29 §12](design/29-ai-video-generation.md)）

面向公司广告视频与产品推广视频场景。VID-Q1–VID-Q10 已全部确认（其中 VID-Q9 修订 D9/K6 允许按需启用受控临时素材图床），尚未实现，可启动 V0 契约与本地合成尖刺。

| 决策 | 结论 |
| --- | --- |
| VID-Q1 | 采用 **Seedance 优先的混合制片路线**：首期直接通过分镜规划 + Seedream 锁首帧 + Seedance 2.x 异步生成交付广告视频，二期叠加本机轻量拼接与品牌包装；沿用 Skill + 受控 MCP + 本机服务 + 网关，不改内核。 |
| VID-Q2 | **V1 不阻塞于重型本地渲染引擎**；V2 优先用轻量 **FFmpeg** 做多镜拼接、字幕与品牌尾板；**Remotion** 纯本地模板留待 V3 按需引入。 |
| VID-Q3、VID-Q4 | 首选接入**火山方舟 Seedance 2.x**（复用现有 Ark 凭据与国内直连、支持多参考与原生声画同步），后续扩展 Kling / Wan / Veo；首版 BYOK 或组织私有配置，不承诺免 Key 免费额度。 |
| **VID-Q5** | **直接优先交付 Seedance 云端视频生成（V1）**（含首帧锁图协同、异步账本恢复与桌面 MP4 预览）；纯本地软件/图文推广片优先级低，延至 V3 按需推进。 |
| VID-Q6、VID-Q7 | 单次授权或本任务连续授权 10 个云端镜头（单镜 ≤ 15s）、全局最多 2 个在途；**首版仅允许用户交互发起的根任务**，禁止自动化或子代理触发付费视频生成；断线/重启只轮询不重发。 |
| VID-Q8 | 旁白配音 V1 优先使用 Seedance 原生声画同步（`generate_audio`）；V2 接入受控 TTS 网关与本机字幕压制。 |
| **VID-Q9** | **修订 D9/K6**：参考图优先直传/`data:` URI/厂商官方临时上传；若厂商强制要求公网 HTTPS URL，允许启用 EvoWork **受控临时素材图床**（独立于 `services/identity`、短时效签名 URL、默认 TTL 15–30 分钟、硬上限 ≤ 1 小时、拉取受理/终态主动删除、支持企业私有桶，不演变为 Q17 个人云盘）。 |
| VID-Q10 | 成片永不覆写（递增版本），保留中间 `clips/` 供零费改稿重渲；删除任务清理临时缓存并保留用户已另存产物。 |

### 10.2 决策落地后要盯的三件事

问题已经答完，但下面三条只有在真做的时候才会暴露，**M0 就要拿到结论**，别等到里程碑末期：

1. **GLM-5.3-flash 的产物质量**（Q16 + R4）：轻量档模型能不能撑住 PPT 排版与表格计算，是"换模型"还是"加模板"的分水岭。
2. **运维日志排除正文的可审计性**（Q14 + R7）：日志、APM trace、错误上报三条路径要有固化配置与抽查手段，而不是靠约定。
3. **misfire 补偿的真实体验**（Q1=A + Q8 + Q15）：关机一夜后到底补几次、补的是哪次，用户看到的文案是否与实际一致。

---

## 附录 A —— 代码路径索引

> **基线**：路径于 2026-09-05 在 `89a4eec6da` 核对。本附录只给**目录级**路径（目录名比行号稳定得多）；需要行号的断言集中在 [详细设计集 README §4 的 F1–F16](design/README.md)，那里每条都带 `path:line` 且标注了核对日期。动手前仍按 CLAUDE.md §1 重新核对 —— 距 v0.3 基线 `728cb12fe5` 已 53 个提交，距 v0.1 基线 `1c1e17782a` 已 237 个。

| 主题                   | 路径                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------- |
| agent 循环与工具       | `codex-rs/core`、`codex-rs/tools`                                                       |
| 扩展接口               | `codex-rs/ext/extension-api/src/lib.rs`                                                 |
| 子 agent               | `codex-rs/ext/agent/src/lib.rs`                                                         |
| 工作模式模板           | `codex-rs/collaboration-mode-templates/templates/`                                      |
| 审批 / 沙箱策略        | `codex-rs/protocol/src/protocol.rs:984`（`AskForApproval`）、`:1070`（`SandboxPolicy`） |
| 会话存储               | `codex-rs/thread-store`、`codex-rs/rollout`                                             |
| 技能                   | `codex-rs/skills`、`codex-rs/ext/skills`                                                |
| 技能示例               | `codex-rs/skills/src/assets/samples/`                                                   |
| 插件与市场             | `codex-rs/plugin`、`codex-rs/core-plugins`                                              |
| 产物识别               | `codex-rs/core-plugins/src/artifact_operation.rs`                                       |
| 专家角色               | `codex-rs/agent-roles`                                                                  |
| MCP                    | `codex-rs/mcp-server`、`codex-rs/rmcp-client`、`codex-rs/ext/mcp`                       |
| 连接器（ChatGPT 绑定） | `codex-rs/connectors/src/lib.rs:484`                                                    |
| 记忆                   | `codex-rs/memories`、app-server `memory/status` / `memory/reset`、`thread/memoryMode/set` |
| 图片生成               | `codex-rs/ext/image-generation`                                                         |
| 目标与预算             | `codex-rs/ext/goal`                                                                     |
| 安全审查               | `codex-rs/ext/guardian-v2`                                                              |
| 沙箱                   | `codex-rs/sandboxing`、`linux-sandbox`、`windows-sandbox-rs`                            |
| 命令策略 DSL           | `codex-rs/execpolicy`                                                                   |
| Hooks                  | `codex-rs/hooks`（12 类事件见 `src/lib.rs:95-110`）                                     |
| 身份                   | `codex-rs/agent-identity`、`codex-rs/workload-identity`                                 |
| GUI 协议               | `codex-rs/app-server`、`codex-rs/app-server-protocol/src/protocol/v2/`                  |
| SDK                    | `sdk/typescript`、`sdk/python`                                                          |
| 可观测                 | `codex-rs/otel`、`codex-rs/rollout-trace`、`codex-rs/analytics`                         |
| 模型 provider          | `codex-rs/model-provider-info/src/lib.rs`（`:57` chat 已废弃）                          |

### 2026-10-06 · Computer Use P2 扩展边界

桌面控制来源由桌面发送入口和当前回合的 RPC 响应在适配层内绑定，不从模型参数或本机投影缺少自动化标识推断。企业电脑操控约束新增依赖稳定 `configRequirements/read`，与 EvoWork 自有 requirements 逐层合并，任何层拒绝优先，读取异常拒绝；不读取内核内部状态文件。系统权限恢复、应用身份分类和动作计数在自建宿主/Helper/UI 完成，不修改执行内核。Windows/Linux 驱动仍独立立项，macOS 发布闸门与真机签名/TCC 验收条件不变；细则见 [设计 12 的 P2 约定](design/12-computer-use.md)。

## 附录 B —— 术语

| 术语               | 含义                                                   |
| ------------------ | ------------------------------------------------------ |
| Thread             | codex 的会话单元，对应 EvoWork 的「任务」              |
| Turn               | 一轮用户输入到 agent 完成的过程                        |
| Item               | Turn 内的原子事件（消息、推理、命令、文件变更）        |
| Rollout            | Thread 的持久化轨迹文件（JSONL）                       |
| Collaboration Mode | 工作模式（default / plan）                             |
| Contributor        | `extension-api` 的扩展注入点                           |
| Guardian           | codex 的安全审查 subagent                              |
| Skill              | `SKILL.md` 定义的能力包                                |
| Plugin             | 可含 skills / mcpServers / hooks / commands 的分发单元 |
| Marketplace        | 插件来源（npm / git / 本地目录）                       |
| app-server         | codex 面向 GUI 的 JSON-RPC 服务                        |

### 2026-10-17 记忆接口复用补充

记忆引用依赖原生 AgentMessage.memoryCitation；整理状态沿用 memory/status 的 V2 整体语义。
自动同步复用 externalAgentConfig/detect 与 import，调度和授权清单位于 kernel-adapter，
不增加内核文件访问、记忆正文存储、生产出网路径或补丁（同日整理修复另加的 P7 见 §7）。
发货协议没有独立自动同步调度、逐批整理状态或按项目遗忘接口；细则见 [20](design/20-memory-import.md)。

### 运行中投递重启恢复补充（2026-10-18）

发送回执、本机待发输入与队列暂停意图属于本机权威状态，落入独立 SQLite 权威表；按权威迁移器备份/事务升级，不随任务投影重建清除。待发及待确认的恢复正文仅存本机权威表，分别在执行确认或界面确认后删除；回执仅保存身份、指纹、路由与结果，不复制对话正文。没有新增出网路径。

每次写 RPC 前持久化发送意图。跨进程发现未完成意图时只按客户端身份查询公开队列/历史，不能因查不到就重发；SQLite 与内核无法组成分布式事务，优先保证不会重复投递，未知结果明确保留核对状态。主进程在投递前将待确认发送身份及界面恢复信息保存到 `follow_up_composer`，界面确认收到结果后才删除；浏览器存储只作即时缓存。客户端提交前保存发送身份及原始负载，重启后同内容重试沿用原身份。

停止意图先持久化，再中断；停止任务的原生待发项通过公开队列接口先复制进本机权威队列、再移除原生副本。中途崩溃用原生队列 id 幂等接管，完成接管前不得恢复该任务。启动时在任何 thread/resume 前完成暂停队列接管。本机恢复队列默认暂停，必须明确“继续队列”；出队写入也带稳定的独立派发身份，崩溃后先核对是否已执行再移除，不能重复启动回合。

### 任务引导补充决策（2026-10-20）

用户确认采用当前 Agent 通过本机 MCP 提交结构化下一步建议。建议与已授权待执行队列独立，宿主验证真实来源并在回合完成后筛选展示；采纳只填入草稿，发送沿用现有链路。不修改内核、不另发推荐模型请求、不新增外网路径。细化与边界见 [22：下一步建议](design/22-next-actions.md)。

### 智能体工作台停止补充（2026-11-07）

真实 MiMo 的受控本机命令证实：`turn/interrupt` 结束回合后，统一执行的后台进程仍可能运行，不能据此声称节点执行已完全停止。工作台的停止/失败收尾与启动恢复经适配层追加官方实验接口 `thread/backgroundTerminals/list` 与 `thread/backgroundTerminals/terminate`，按节点 threadId 枚举并终止不透明 processId，复查清空；不使用 OS pid 猜测、额外 shell kill 或修改内核。实验方法缺失、终止失败或复查仍有进程时明确显示停止未确认，不伪装成功。不新增出网路径。

本次核对：`codex-rs/app-server-protocol/src/protocol/common.rs:752` / `:757` 声明两方法；`protocol/v2/thread.rs:1209` / `:1245` 定义 camelCase 参数；`app-server/src/request_processors/thread_processor.rs:2406` 按 threadId 加载任务后终止目标后台进程；`core/src/unified_exec/process_manager.rs:1835` 等待 `terminate_confirmed`。内核目录只读。
