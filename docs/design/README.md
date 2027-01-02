# EvoWork 详细设计文档集 —— 索引

## 0. 这套文档是什么

[docs/evowork-on-codex-design.md](../evowork-on-codex-design.md)（下称**总纲**）确定了架构、决策 D1–D9、产品决策 Q1–Q16、里程碑 M0–M9 与风险 R1–R11。本目录是它的**下一层细化**：把每个模块拆到"能直接开工"的粒度 —— 页面规格、组件规格、数据模型、协议调用序列、状态机、文案。

| 项           | 内容                                                                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 版本         | v0.3                                                                                                                                                                                |
| 日期         | 2026-09-11（ChatGPT-like UI 方案回写）                                                                                                                                               |
| 作者         | li.wang                                                                                                                                                                             |
| 上游内核签出 | `openai/codex` @ **`89a4eec6da`（2026-09-04）**；F1–F16 已于 **2026-09-05 在此提交上重新实测**，全部仍成立，部分行号已更新；同日实现 M2a 时新增 **F17 / F18**（两条推翻了 09 §3.2–3.3 的机制描述），实现 M4 策略包时新增 **F19**（hooks 输出契约的三条硬约束）；2026-09-06 第一次把桌面 App 真拉起来按回车时新增 **F20 / F21**（共同表现是「任务建得出来、但什么都没发生」），接上真 key 拿到第一条回答后新增 **F22 / F23**（共同表现是「回答是对的，但那不是我们的产品」）；2026-09-06 接模型下拉时新增 **F24**（模型清单的真源不是内核），见 §4                                                 |
| UI 基线      | [类 ChatGPT UI 设计方案](../chatgpt-like-ui-design.md) **Approved v0.10**；视觉数值见 [01 §2](01-ui-design-system.md#2-design-token) 的冷灰工作台基线；原 4 张截图只作历史测量参考 |
| 状态         | 01–10 已评审并回写；11 按其文内状态推进；12 的 **CU-Q1–CU-Q6 已全部确认，实施中**（协议、MCP、宿主授权与 UI 已落地，真机与发布验收未完成，见 12 文首）；13–21 各按文内状态。实现按 Approved 方案和各篇接线边界验收 |

**分工边界**：总纲是决策的唯一真源（D\*/Q\*/K\*/M\*/R\*），本目录**不重复也不推翻**它，只做展开。若细化过程中发现总纲的某条判断与内核实际不符，处理方式是在本文 §4 登记修订项、并按 CLAUDE.md §9「改架构先改文档」回写总纲，**不在细化文档里悄悄改口**。

---

## 1. 文档地图

| #   | 文档                                                    | 覆盖                                                                                                                                        | 对应总纲 / 清单                      |
| --- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| 01  | [UI 设计系统](01-ui-design-system.md)                   | 工作台浅色 token、对话优先布局、按需结果区、组件规格、状态/空态与可访问性                                                                          | 清单 §13；总纲 §3.8（[自建]）        |
| 02  | [信息架构与导航](02-information-architecture.md)        | 新任务、搜索、项目/最近任务独立分区、插件、自动化、资料库、用户菜单、路由与快捷键                                                            | 清单 §13；总纲 §6.1                  |
| 03  | [首页与输入区](03-home-and-composer.md)                 | 克制首页、上下文建议、Composer（@ / 斜杠 / 附件 / 插件 / 模型 / 审批三档 / 项目 / 语音）                                                   | 清单 §3、§5.1、§5.3；总纲 §6.2、D8、Q45   |
| 04  | [任务工作台](04-task-workspace.md)                      | 侧栏 + 对话、意图驱动结果工作区、过程块、19 类 Item 映射、审批、排队与中断、任务状态投影                                                     | 清单 §4、§5、§6；总纲 §6.1、§6.10    |
| 05  | [插件（技能 · 连接器 · 专家）](05-experts-skills-connectors.md) | 统一插件概念、发现/我的已装双视图、三类能力、安装/信任流程、P0/P1/P2 审计、Composer“使用插件”选择器                               | 清单 §8、§9、§10；总纲 §6.3–6.5      |
| 06  | [资料库](06-library.md)                                 | **总纲缺失模块**：本地产物 / 我的资料 / 团队空间 / 分享收件、三栏规格、与 K6/D9/Q10 的冲突处理                                              | 清单 §6.2–6.3、§12；总纲 D6、D9      |
| 07  | [自动化](07-automations.md)                             | 自然语言配置向导、cron 编辑器、执行历史、misfire 文案、设备绑定与迁移 UI、失败与预算通知                                                    | 清单 §7；总纲 D5、§6.9、Q8、Q15      |
| 08  | [产物与文档解析](08-artifacts-and-ingest.md)            | 产物识别（**自建**）、四个办公技能包接口、解析管道分级、上传 UX、产物卡片与版本、分享授权流                                                 | 清单 §2、§6；总纲 §6.7、D6、Q10      |
| 09  | [服务层与本机数据模型](09-service-layer.md)             | 进程模型、app-server 适配层、事件流→UI 状态、本机 sqlite 数据模型、重连与错误、离线降级                                                       | 清单 —；总纲 §4.1、D3、D9            |
| 10  | [安全与权限 UX](10-security-permissions-ux.md)          | 权限 profile 目录、审批卡四类、敏感目录拦截、guardian 分级呈现、预算与并发闸门、审计留痕                                                    | 清单 §5.4、§14；总纲 §6.11–6.12、Q11 |
| 11  | [账号与模型管理](11-account-and-models.md)              | **产品决策完毕，待技术评审（v0.4）**：三种上游与本机网关常驻、模型注册表四层、`safeStorage`、PKCE 登录、设置页、**客户端与 WEB 三面（§13）**、**Q38 种子管理员**、**Q39–Q42 注销 / 设备吊销 / 分享页不渲染办公文件 / v1 不做支付（§13.9）**、D10 / D11 草案、**Q30–Q42 全部决策** | 总纲 D9、K4、Q14；status.md §4     |
| 12  | [电脑操控](12-computer-use.md)                          | 基于 Codex Computer Use 分层的自主实现：原生 Helper、`cua_repl` MCP、AX/截图闭环、应用准入、动作审批、隐私留存与打包验收；**CU-Q1–CU-Q6 全部确认**：macOS 14.4+、随包默认关闭、持久 App 授权、浏览器 CDP 优先、AX/截图随任务留存、终端/系统设置硬禁止 | 清单 §5、§10、§14；总纲 K1–K7 |
| 13  | [插件 Hub](13-plugin-hub.md)                            | **v1.5：HUB-Q 全部确认，已回写总纲（§10.1.7）；H0 / H1 客户端与 H6 已实现，H2 现状见 13 §13.1**：专家 · 技能 · 连接器的签名分发与更新、三层（核心 / 按需 / 长尾）应对 prompt 预算、开源技能筛选管道、ChatGPT 生态的处理、「套件」Tab 的先决修复 | 清单 §8–§10；总纲 D9、K5–K7、Q5、Q30、Q44 |
| 14  | [语音输入](14-voice-input.md)                          | **Draft v0.1，待确认**：以当前 ChatGPT/Codex 听写为体验参考；录音、确认转写、草稿回填、独立 ASR、隐私边界与真机验收；§12 列出待确认问题及建议 | 03 §4.7；总纲 K1、K4、K6、D9、Q26 |
| 15  | [真正的 AI 生图与编辑](15-ai-image-generation.md)     | **v0.3：单图生成/编辑、连续版本、具体上传/费用确认和失败恢复已接通**；§13 保留已确认决策，§15 登记 Flash 真模型与真内核窗口验收及发布边界 | 总纲 §6.8、Q4、K1、K4、K6；03/04/08–11 |
| 16  | [扫描件 OCR 与资料库正文检索](16-ocr-and-library-search.md) | **v0.3：OCR-Q1–OCR-Q12 已确认，本地首版已接通，发布验证未完成**：本地逐页 OCR、完整正文索引、短词搜索/来源定位、受控导入、停止恢复、离线安装；O0–O3 最小可用，O4 正式发布，决策见总纲 §10.1.10 | P1；总纲 K1/K2/K6、D6/D9；03/06/08–10 |
| 17  | [独立会话通信](17-thread-communication.md)             | 2026-10-11 新增：同项目发现、显式跨项目、逐次授权、本机持久队列、请求回复闭环与断线核对；2026-10-18 起由正常对话发起，独立通信表单已移除，验收见文内 | 总纲 K1/K2/K3/K6；04/09/10 |
| 19  | [文件交付、工作区差异与磁盘撤销](19-file-lifecycle.md) | 2026-10-17：文件归属与发现、明确打开、任务/回合净差异、本机磁盘撤销、Office 离线版式预览 | 总纲 D6、K6；04 §6、08 |
| 20 | [外部记忆导入](20-memory-import.md) | Claude Code 项目记忆原生迁移、设置与 `/import`、引用/整体整理状态及显式授权自动同步；WorkBuddy 文本快照导入；验收见记录 | 总纲 §6.6；K1/K2/K6 |
| 21 | [项目记忆隔离与遗忘方案](21-project-memory-isolation-and-forgetting.md) | 提案，未实施：scope 接口与独立实例对比、遗忘屏障和验收矩阵 | 20；总纲 K1/K2/K6 |
| 22 | [任务完成后的下一步建议](22-next-actions.md) | 当前 Agent 提交结构化候选，本机校验与存储，成功回合后筛选展示，采纳为草稿再发送 | 总纲 K1/K2/K3/K6；03/04/09 |
| 23 | [从任务会话提炼技能](23-session-to-skill.md) | **交互已确认，功能已接线，验收见文内**：来源范围、关联提炼任务、草稿审阅与修改、使用范围、保存启用与复用；附可点击原型 | 04/05/10/22；总纲 K1/K2/K6 |
| 26 | [敏感信息保护：发送前仿真，返回后还原](26-sensitive-data-protection.md) | **v1.0（2026-12-05，SD-Q1–SD-Q15 全部确认，S0–S3 首版已实现）**：先实现方案 C（WEB 管理端配置、周期聚合统计与浏览器内试跑；云端 `identity` / 企业网关发送前同格式仿真、返回流还原，先审计再仿真，确定性派生不存映射表），预留方案 A 本机网关与策略包接口 | 功能规格 A8.2 / B3.3；总纲 D12/K6/D11/Q14/Q43/R11；11/25 |
| 27 | [Windows 电脑操控](27-computer-use-windows.md) | **Draft v0.2（2026-12-15，未实现，CUW-Q1–Q12 已确认，W0 通过即可继续 W1–W4）**。Windows 10 22H2 与 Windows 11 22H2+，Rust Helper。暂不签名，发布校验与管理员窗口支持的前提尚未满足 | 12；10 §7；总纲 K1、§10.1.12 |
| 28 | [手机端（iOS & Android）](28-mobile.md) | **v0.2（2026-12-23，M-Q1–M-Q10 全部确认并回写总纲 v0.17，尚未实现，可启动 M0 技术尖刺）**：桌面遥控器与单据采集入口（不执行任务、不保存文件），可自托管 E2EE WebSocket 中继、`React Native + Expo (Prebuild)`、双层登录配对、技能表单与 SD-Q12 拍照填表 | 原型 `mobile-prototype/`；总纲 D9/D10/D13/K6、§10.1.13；02/04/10/11/16/18/26 |
| 29 | [广告与产品推广视频生成](29-ai-video-generation.md) | **v0.8（2026-12-24，V0–V2.5 与方案 B 侧栏「视频工作室」全闭环通过单测、真机 FFmpeg 实测与真 Electron/内核 E2E，详见 §13）**：面向企业广告/产品推广视频，V1 交付火山方舟 Seedance 异步生成，V2 交付随包静态 FFmpeg 多镜拼接/中文字幕/品牌 VI 表单/封面抽帧与改稿 ¥0 重渲，V2.5 交付受控商业中文旁白 TTS、句级精准字幕对齐与 BGM 自动闪避，并落地桌面端侧栏独立一级视图「视频工作室」（AI 优化脚本 + 分镜画布 + 本地参考图/Logo/二维码/BGM 上传 + K6 确认直调），纯本地软件/图文推广片延至 V3 | 原型 [video-generation-prototype.html](video-generation-prototype.html)；总纲 Q4/D9/K1/K4/K6、§10.1.14；03/04/08–11/15 |
| 30 | [工业应用功能粒度 Agent](30-industrial-app-agent.md) | **v1.5（2026-12-30，IND-Q1–IND-Q12 已确认并回写总纲 v0.19，尚未实现）**：运营平台/企业控制台/桌面端三端架构、进销存与业财 MVP、积分预占结算、PostgreSQL 数据模型 | 11、18、25、28；总纲 K1–K7 |
| —   | **[ui-spec.html](ui-spec.html)** ·「旧版可视对照」      | 旧 token 与组件的渲染样本；尚未回写新版页面拼装，不能作为 Approved 布局或主题要求的验收依据                                                       | 01 的历史辅助材料                    |

**阅读顺序**：先看 [Approved UI 方案](../chatgpt-like-ui-design.md)，再读 01 + 02（骨架与规则），然后按里程碑选择：M2 看 03/04/09，M3 看 08，M4 看 10，M5 看 07，M7 看 05，M8 看 06/08。`ui-spec.html` 只用于查看旧组件样本。

> **ui-spec.html 与 01 的关系**：01 是数值真源，HTML 是它的渲染面。两者不一致时**以 01 为准**并回来修 HTML。HTML 按仓库既有约定写成 artifact body 形式（同 `docs/evowork-on-codex-assessment.html`：无 doctype，以 `<title>` + `<style>` 起头），可直接用浏览器打开，也可发布为在线页面。

---

## 2. 本轮细化的一句话结论

原截图展示的产品范围比总纲更大，曾引入资料库、助理、“发现应用”和积分运营位等额外概念。2026-09-11 的 Approved 方案完成了收敛：资料库保留；助理继续下架；“发现应用”统一进插件概念；首页和侧栏不设置运营位。本文档集的处理原则：

1. **交互与信息架构以 Approved 方案为准** —— 对话优先、项目与任务分区、结果按需并排、不可用入口隐藏；截图只用于校准 token 与组件密度（01–04）。
2. **截图有、总纲无的模块**：按已定决策（K6/D9/Q5/Q10）做最小实现；Q17–Q20 已决策，Q18 的 UI 落点由 2026-09-11 评审更新。
3. **总纲有、截图无的功能**：使用同一组件族做渐进披露；请求批准 / 帮我批准 / 完全访问、项目、模型的层级见 03 §4.5（Q45）。
4. **凡引用内核能力，先核对再写** —— §3 是本轮实测结果，§4 是由此产生的总纲修订项。

---

## 3. UI 基线：截图与页面的对应

| 截图 | 页面                                                                     | 细化在     |
| ---- | ------------------------------------------------------------------------ | ---------- |
| 1    | 旧首页（仅用于测量 token、间距和既有组件；布局不再复刻）                   | 01、03     |
| 2    | 旧技能目录（对应新版“插件 → 技能”）                                     | 01、05     |
| 3    | 旧连接器目录（对应新版“插件 → 连接器”）                                 | 01、05     |
| 4    | 资料库（三栏：导航 + 资料树 + 内容表格）                                 | 01、06     |

**未被截图覆盖、需按设计系统推导的页面**：任务对话工作台（04）、自动化（07）、专家 Tab（05）、设置/数据管理（02）、通知中心（02）、审批卡（10）。这些页面的所有控件都必须能在 01 的组件清单里找到出处 —— 不允许出现清单外的组件而不先登记进 01。

> **品牌**：截图中的产品名为 **WorkBuddy**，本文档集统一按 **EvoWork** 落地（总纲 K5：对外不得出现第三方品牌）。品牌只通过 appName、logo、accent 与文案表达；新版首页不使用吉祥物或运营位。

---

## 4. 内核实测核对结果

### 上游兼容性复核（2027-01-02，`cfbdbdcc4a63`）

日常复核和推送检查以实际检出的上游 main 为准。桌面发货仍锁定 `d583e73c4d12`，保留该版本的两份补丁及协议判断。只有完整提交号一致才使用该版本的适配，其他版本必须通过上游检查。缺失签出、断言失效、补丁不能直接应用均阻断 CI。

P6 依据准备后的命令和工作目录判断覆盖写入，保留上游拒绝、人工复核和明确白名单决定。P7 的空树初始化已由上游实现，保留上游的锁、大小限制和损坏恢复，只增补首轮导入、重复准备、成功整理与删除的回归测试。各版本独立核验 K1 预算和构建来源。

| 编号 | 最新结论 | 上游 codex-rs 路径与行号 |
| --- | --- | --- |
| F13 | ThreadItem 展平 ThreadItemPayload，保留 19 类载荷并附带起止时间 | `app-server-protocol/src/protocol/v2/item.rs:362`、`app-server-protocol/src/protocol/v2/item.rs:279` |
| F24 | 显式模型目录优先返回静态管理器，缺省时使用 OpenAI 模型端点与可配置管理器 | `model-provider/src/provider.rs:770` |
| F27 | 使用 V2 运行时的 V2、V3 子代理禁止 app-server 直接输入 | `app-server/src/request_processors/thread_input.rs:9`、`protocol/src/protocol.rs:3614` |
| F28 | spawn_agent 的 fork_turns 默认 all，可选 none，返回规范任务名并回传最终答复 | `core/src/tools/handlers/multi_agents_spec.rs:710`、`core/src/tools/handlers/multi_agents_spec.rs:845` |
| F29 | V2 send_message 仅排队，V3 可唤醒 worker，followup_task 用 TriggerTurn 触发回合 | `core/src/tools/handlers/multi_agents_v2/message_tool.rs:39`、`core/src/tools/handlers/multi_agents_v2/followup_task.rs:40`、`core/src/tools/handlers/multi_agents_v2/send_message.rs:41` |
| F31 | SSE 读取按拒绝状态和空闲时限计算轮询超时，空闲失败发出 Stream 错误 | `codex-api/src/sse/responses.rs:718` |
| F32 | response.failed 先识别终止错误，限流采用服务端提示，未知错误保留消息和重试时间 | `codex-api/src/sse/responses_error.rs:88`、`codex-api/src/sse/responses.rs:520` |
| F33 | Stream 使用退避，ServerOverloaded 仅按服务端重试指示处理 | `protocol/src/error.rs:582`、`protocol/src/error.rs:523` |
| F40 | plugin/list 显式选择 local 时没有全局远端目录，本地提供方包含精选市场 | `core-plugins/src/provider/local.rs:47`、`app-server/src/request_processors/plugins.rs:613` |
| F47 | context_length_exceeded 在无状态码或 HTTP 400 时映射到上下文超长，invalid_prompt 独立处理 | `codex-api/src/error.rs:215` |
| F49 | configRequirements/read 的 requirements 可空，电脑操控和逐应用审批策略使用 camelCase | `app-server-protocol/src/protocol/v2/config.rs:419`、`app-server-protocol/src/protocol/v2/config.rs:907` |
| F50 | 原生图片工具检查功能、套餐、提供方生图能力、模型读图与身份，不再要求 namespace_tools | `core/src/tools/spec_plan.rs:1115` |
| F51 | 图片扩展排除同时不满足 OpenAI、OpenAI 认证及 actor 授权的提供方 | `ext/image-generation/src/extension.rs:67` |
| F52 | 原生图片模型固定 gpt-image-2，最多五张引用，支持 GIF 和透明背景，未开放模型、尺寸、质量和遮罩 | `ext/image-generation/src/tool.rs:80`、`ext/image-generation/src/tool.rs:147` |
| F54 | 内核从配置读取 chatgpt_base_url，默认值由模型提供方常量给出 | `core/src/config/mod.rs:5187`、`model-provider/src/chatgpt_base_url.rs:6` |
| F55 | 精选插件预热先检查开关和缓存，再按配置的 ChatGPT 地址查询远端 | `core-plugins/src/manager.rs:2440`、`core-plugins/src/manager.rs:274` |

### 发货内核核对记录（2026-09-24，`d583e73c4d12`）

CLAUDE.md 要求「引用内核代码用 `path:line` 并当场核对」。下表是本轮为写这套文档而实测的结论，路径相对 `../codex/codex-rs/`。**✅ = 总纲判断成立；⚠️ = 需修订总纲**。

> **2026-09-25 增量复核**：Goal 已是 `tokenBudget` 且状态为 `active / paused / blocked / usageLimited / budgetLimited / complete`；队列已有 update/reorder；搜索已有 `thread/searchOccurrences`；通知增加 `thread/goal/cleared`。F3 的代码已重写为显式构造两个 preset，但“只有 Plan + Default”结论不变；机器断言已改为核对两个 `ModeKind`，并把 F17–F29 全部纳入漂移雷达（含锚点局部范围与仓内接线检查）。F26–F29 钉住多代理 V2 默认关闭、子代理禁止 app-server 直接输入、`fork_turns` 快照与两类后续消息的唤醒语义。

> **2026-09-05 复核结论**：内核已从 v0.1 的基线 `728cb12fe5` 前进 **53 个提交**到 `89a4eec6da`。**F1–F16 十六条全部仍然成立**，无一条被推翻。变化只有行号与两处细节；此外 M2a 的实现过程新增了 **F17 / F18** 两条（表格末尾），它们**推翻了 09 §3.2 第 4–5 步与 §3.3 的机制描述** —— 这两条不是靠读文档发现的，是写适配层时被内核的实际行为纠正的：
>
> | 变化     | 内容                                                                                                                                                                                                                                                                                                                                                                                                                            |
> | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | 行号漂移 | `ThreadItem` enum 由 `item.rs:237` 移到 **`:234`**（19 个变体不变）；`recognize_artifact_operation` 的 analytics 消费点由 `core/src/tools/events.rs:111,140-142` 移到 **`:108-150`**；hooks 12 类事件由 `hooks/src/lib.rs:95-111` 移到 **`:95-110`**；`AskForApproval` `protocol.rs:965`→**`:984`**、`SandboxPolicy` `:1051`→**`:1070`**；`connectors/src/lib.rs:483`→**`:484`**；`model-provider-info/src/lib.rs:57`→**`:58`** |
> | 行号未变 | F1（`v2/turn.rs:243-251`）· F4（`v2/permissions.rs:406-412`）· F5（`v2/turn.rs:207-212`）· F6（`user_input.rs:15-55`）· F7（`v2/thread.rs:1639-1656`）· F8（`:1368-1439`）· F9（`v2/thread_data.rs:167`、`v2/thread.rs:979-991`）· F12（`v2/turn.rs:32-37`、`:519-533`）· F14（`common.rs:1700-1731`）· F2（`config_types.rs:673-683`）· F3（`manager.rs:322`）                                                                 |
> | 细节增补 | F8 的 `thread/list` 参数在新版里**又多了一个 `originators`**（`v2/thread.rs:1393`）—— 仍然没有状态与日期过滤，结论不变，但这正是 R2 的日常形态：参数会长，缺的那两个不会自己长出来                                                                                                                                                                                                                                              |

| #   | 实测事实                                                                                                                                                                                                                                                                                                                             | 出处                                                                                           | 对设计的影响                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| F1  | `turn/start` 接受完整 `collaborationMode: CollaborationMode`，含 `settings.developer_instructions`；注释明示它「优先于 model / reasoning_effort / developer instructions」                                                                                                                                                           | `app-server-protocol/src/protocol/v2/turn.rs:243-250`                                          | ✅ 且**更好**：总纲 P3（改 `collaboration-mode-templates` 加 `ask.md`）**不需要打补丁**，Ask 模式纯配置可实现 → 见 §4.1 |
| F2  | `ModeKind` 仅 `Plan \| Default`                                                                                                                                                                                                                                                                                                      | `protocol/src/config_types.rs:673-683`                                                         | ✅ D8「不新增模式枚举」成立                                                                                             |
| F3  | `collaborationMode/list` 返回**硬编码** builtins（仅 plan + default），不读 config                                                                                                                                                                                                                                                   | `models-manager/src/collaboration_mode_presets.rs:6-25`     | ⚠️ 场景包/模式预设**不能靠 `config.toml` 扩展**，必须由 EvoWork 侧维护目录并在每次 `turn/start` 下发完整结构 → 03 §3.3  |
| F4  | `permissionProfile/list` 返回 `{id, description, allowed}`；内置 `:read-only` / `:workspace` / `:danger-full-access`；支持用户自定义 `[permissions.<id>]` + `extends`                                                                                                                                                                | `v2/permissions.rs:406-436`、`protocol/src/models.rs:407-413`                                  | ✅ 「默认权限 ∨」下拉可**完全由协议驱动**，`allowed=false` 直接对应企业策略置灰 → 10 §2                                 |
| F5  | `turn/start.permissions`（命名 profile，实验字段）与 `sandboxPolicy` **互斥**                                                                                                                                                                                                                                                        | `v2/turn.rs:207-212`                                                                           | ✅ 场景/模式只下发 `permissions`，不再自己拼 `sandboxPolicy` → 03 §3.4                                                  |
| F6  | `UserInput` = Text / Image / LocalImage / Audio / LocalAudio / Skill / Mention，**无文档类型**                                                                                                                                                                                                                                       | `protocol/src/user_input.rs:15-55`                                                             | ✅ §6.7 前置解析管道成立 → 08 §3                                                                                        |
| F7  | `ThreadStatus` = `NotLoaded \| Idle \| SystemError \| Active{activeFlags}`；`ThreadActiveFlag` = `WaitingOnApproval \| WaitingOnUserInput`                                                                                                                                                                                           | `v2/thread.rs:1639-1656`                                                                       | 部分 ✅：待处理态可直接映射；已完成/失败**不在** ThreadStatus 里                                                        |
| F8  | `thread/list` 参数**无状态过滤、无日期区间过滤**（有 cursor / limit / sortKey / sortDirection / archived / sectionId / projectId / cwd / searchTerm / parentThreadId / ancestorThreadId / modelProviders / sourceKinds）                                                                                                             | `v2/thread.rs:1368-1439`、`:1498-1503`                                                         | ⚠️ 清单 §4.2「按状态或日期筛选」总纲标 [复用] **不成立**，应为 [自建] → 04 §3.4、09 §4                                  |
| F9  | `ThreadExtra` 是空结构体；`thread/metadata/update` 只支持 `projectId` + `gitInfo`                                                                                                                                                                                                                                                    | `v2/thread_data.rs:167`、`v2/thread.rs:979-991`                                                | ⚠️ 协议**没有客户端自定义元数据槽**，EvoWork 的派生状态/场景/产物计数/分享状态必须落本机投影表 → 09 §4.1                |
| F10 | `recognize_artifact_operation` 的输出**只喂 `codex_analytics`**，不进 app-server 协议；且硬编码 `marketplace_name == "openai-primary-runtime"` 与 4 个 plugin 名 / 精确脚本路径                                                                                                                                                      | `core-plugins/src/artifact_operation.rs:4,24-49,57-58`、`core/src/tools/events.rs:111,140-142` | ⚠️ **产物识别 100% 自建**。总纲 D6「内核已有识别逻辑」措辞误导 → 08 §2                                                  |
| F11 | 内核 `artifact_type` 只有 `presentation` / `document` / `spreadsheet` / `pdf`，**无 chart**                                                                                                                                                                                                                                          | `core-plugins/src/artifact_operation.rs:24-49`                                                 | 总纲 §6.7 的 `charts` 技能没有内核类型可对齐 → 08 §2.3 自建类型体系                                                     |
| F12 | `TurnStatus` = `Completed \| Interrupted \| Failed \| InProgress`；`turn/diff/updated` 给出**聚合 diff 字符串**；`turn/plan/updated` 给出 plan steps                                                                                                                                                                                 | `v2/turn.rs:32-37`、`:519-533`                                                                 | ✅ 变更视图与「规划中」态的数据来源确定 → 04 §5.3、§6.3                                                                 |
| F13 | `ThreadItem` 共 **19 个变体**：UserMessage / HookPrompt / AgentMessage / FunctionCallOutput / Plan / Reasoning / CommandExecution / FileChange / McpToolCall / DynamicToolCall / CollabAgentToolCall / SubAgentActivity / WebSearch / ImageView / Sleep / ImageGeneration / EnteredReviewMode / ExitedReviewMode / ContextCompaction | `v2/item.rs:237-414`                                                                           | 对话区渲染面是 19 类，不是"消息+工具"两类 → 04 §5 逐类给规范                                                            |
| F14 | 审批走 **server→client request**（不是通知）：`item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/tool/requestUserInput`、`item/permissions/requestApproval`、`item/tool/call`                                                                                                                         | `app-server-protocol/src/protocol/common.rs:1700-1731`                                         | 前端必须实现**可回复的请求处理器**，超时/离线语义要自己定 → 10 §3                                                       |
| F15 | hooks 12 类事件确认无误                                                                                                                                                                                                                                                                                                              | `hooks/src/hook_event_key_label`（`hooks/src/lib.rs:95-111`）                                  | ✅ 总纲 §6.11 策略包清单成立                                                                                            |
| F16 | 内核确有 `v2/apps.rs` 与 `app/list/updated` 通知                                                                                                                                                                                                                                                                                     | `v2/apps.rs`、`common.rs:1918`                                                                 | K7 已决定不复用 Apps 目录；Composer 使用本机 catalog 提供“使用插件”选择器 → 05 §6                                     |
| **F17** | 客户端通知的方法名是 **`initialized`**，不是 `notifications/initialized`。`ClientNotification` 用 `#[serde(tag="method")] + rename_all="camelCase"`，变体 `Initialized` 因此序列化成 `"initialized"`；内核自己的测试客户端也是这么发的 | `app-server-protocol/src/protocol/common.rs:1660-1690`（宏）· `:1994`（定义）· `app-server-test-client/src/lib.rs:1773`（实证） | ⚠️ **09 §3.2 第 4 步写错了**，已回写。写错的后果不是报错，而是**握手看起来成功但内核收不到 initialized** —— 这种"静默半成功"比报错难查得多。2026-09-05 实现适配层时发现 |
| **F18** | `experimentalFeature/list` 返回的是**内核运行时功能开关**（`shell_tool` / `unified_exec` / `transcript_v2` 这类，共 **141** 项），**与"某个实验协议方法在不在"无关**。实验方法的真实门禁是两层：① `initialize` 声明 `capabilities.experimentalApi`（否则 -32600 + `"… requires experimentalApi capability"`）② 方法被移除时 -32601 | `v2/experimental_feature.rs:43-71` · `features/src/lib.rs:893`（141 条 `FeatureSpec`）· `app-server/src/message_processor.rs:907` · `error_code.rs:3-5` | ⚠️ **09 §3.2 第 5 步与 §3.3 的前提不成立**，已回写：降级判定改为「**启动探测 + 调用失败即定性**」。实质是区分 -32601（降级）与 -32600 门禁（**我们自己的 bug，必须响亮失败**）—— 把后者当降级会让"实验方法全部不可用"静默变成常态 |
| **F19** | `hooks` 的输出契约有三条**写错了不报错、只是策略静默失效**的约束：① `permissionDecision:"deny"` **必须**带非空 `permissionDecisionReason`，否则整条输出被判无效 ② `permissionDecision:"ask"` **不被支持**（策略层无法主动要求用户确认，只能放行后靠内核自己的审批流）③ `updatedInput` 只在 `allow` 时有效。另：`PermissionRequest` 事件用的是 `decision` 而非 `permissionDecision`，两个事件形状不同 | `hooks/src/engine/output_parser.rs:450 / :459 / :510`、`:188-202`；输入形状 `hooks/src/schema.rs:278-296` | ✅ 实现 M4 策略包时逐条实测（2026-09-05）。第 ② 条影响设计：10 §3.2 的「为什么需要确认」**不能**由 hook 触发审批，只能作为 `additionalContext` 附给内核的审批流 |
| **F20** | `turn/start` 的 `collaborationMode.settings` 是 **`Settings { model: String, … }`** —— `model` 是**必填**、不是 `Option`。缺它时内核回 `Invalid request: missing field \`model\``。容易搞错的原因是同一文件里紧挨着的 `CollaborationModeMask`（`:785-791`）**每个字段都是 Option** —— F1 当初读的是 mask，而 `turn/start` 收的是完整的 `CollaborationMode` | `protocol/src/config_types.rs:777-783`（`Settings`）· `:785-791`（对照：`CollaborationModeMask`） | ⚠️ 场景包**必须给 `model`**。`BUILTIN_SCENARIOS` 的兜底值原先只有 toml 里有 model、代码里没有，于是兜底路径**永远起不了一个回合**：任务建得出来、一句话都没有。2026-09-06 第一次真按回车时发现 |
| **F21** | 命名权限档位（`thread/start { permissions: "evowork-workspace" }`）是在**内核家目录的 `config.toml`** 里解析的。没有那个文件时，内核对**每一次** `thread/start` 回 `default_permissions requires a \`[permissions]\` table` | `core/src/config/permissions.rs:342`（另 `:429` / `:448` 同一条） | ⚠️ `config/config.toml.template` 必须在**首次运行时**装进内核家目录，否则干净机器上一个任务都建不出来。模板头注释原先写的落点（`~/.evowork/config.toml`）是错的 —— 内核只读自己家目录。已加 `ensureKernelConfig` 并订正模板 |
| **F22** | **`CollaborationMode.settings` 的字段名是 snake_case**（`model` / `reasoning_effort` / `developer_instructions`）。`Settings` 是 v2 里**唯一没有 `rename_all = "camelCase"`** 的结构体，也**没有 `deny_unknown_fields`** —— 所以写成 `developerInstructions` 不会报错，只会**被静默丢掉** | `protocol/src/config_types.rs:777-783`（`Settings`，无任何 serde 属性）· 对照 `:704-710` 的 `CollaborationMode` 用的是 `rename_all = "lowercase"` | 🚨 **这是 K5 在运行时的破口**：被丢掉的那段指令第一句是「你是 EvoWork 的执行智能体」，丢了它内核自带的身份原样漏出来 —— 用户问「介绍一下你自己」，回答是「我是运行在 Codex CLI 里的编码代理」。`model` 恰好两种写法相同，所以「模型是对的、只有指令没生效」这个组合最难归因。已改 snake_case 并加断言钉住三个键名。2026-09-06 用真 key 跑通后立刻暴露 |
| **F23** | `config/modes/*.md` 与 `config.toml.template` 一样，随包分发但**没人安装** —— `readInstructions` 读的是 `~/.evowork/modes/`，那个目录在干净机器上不存在 | 我们这侧：`service-host.ts` 的 `ensureModeInstructions` | ⚠️ 与 F21 同一类缺陷（内容随包、无人安装），但后果不同：F21 是任务建不出来（响亮），这条是**指令为空**（完全静默）。空的 `developer_instructions` 是合法值，所以没有任何一层会报错 |
| **F24** | 内核的 `model/list` **不能当模型下拉的数据源**。三条，第一条是决定性的：① 它不知道**哪家厂商的密钥配好了**（那是网关的知识），会把连不上的模型也列出来；② 不配 `model_catalog_json` 时它走 `OpenAiModelsManager` + `OpenAiModelsEndpoint`，返回的是 **OpenAI 的型号清单** —— 对外可见的品牌字符串（K5）+ 一条没登记的出网路径（K6）；③ 它的 `Model` 结构里与我们的能力徽标对得上的只有 `input_modalities`，reasoning / parallelToolCalls / promptCache 都没有。**配了 `model_catalog_json` 则换成 `StaticModelsManager`，完全取代内置与远端 catalog** —— 这是把内核的模型清单收归 EvoWork 的正规路子，本期未用上（下拉直接读网关） | `model-provider/src/provider.rs:444-466`（有无 config catalog 的两条分支）· `core/src/config/mod.rs:962-964`（"replaces the bundled catalog"）· `:3961`（加载）· `app-server/src/models.rs:13-24`（`model/list` 的实现） | ⚠️ **03 §7 与 09 §3.2 第 6 步写错了**，已回写：模型下拉的真源改为网关的 `GET /v1/evowork/models`。②③ 是**读码断言**（2026-09-06，未实测）；①是实测的：接下拉时发现网关自己也有同一类缺陷（`availableModels()` 被当成 `createModelRegistry` 的 `extra` 传进去，导致没配密钥的厂商被原样加回来且每条重复一次），修法见 `services/gateway/src/main.ts` 的 `availableModelRegistry` |
| **F25** | **`thread/start.baseInstructions` 整段替换模型底稿**，不是叠加。`developer_instructions` 盖不住「You are a coding agent running in the Codex CLI」。另：`config.toml` 的 `model_instructions_file` 相对路径按 **cwd** 解析，不能写进随包模板 | `app-server-protocol/src/protocol/v2/thread.rs:104`（`ThreadStartParams.base_instructions`）· `config/src/config_toml.rs:249-253`（`model_instructions_file` 注释）· `core/src/config/mod.rs:3906-3918`（覆盖顺序：thread 传入 → 文件 → `instructions`） | 🚨 **K5 的第二层破口**（F22/F23 是第一层：developer 指令没送进去）。2026-09-07 用户问「介绍一下自己」，回答同时带了 Codex CLI（底稿）和 Craft（developer）—— 两层都生效，模型听系统底稿的产品名。不打 P4 补丁，走官方接口。系统技能 `openai-docs` 另关：它把「you / this app」绑到 Codex 文档上 |
| **F26** | `multi_agent_v2` 已是 stable，但 `default_enabled: false`；不显式配置就仍回落到 V1 | `features/src/lib.rs:1319-1323` | 🚨 首次模板与已有安装都必须启用 `[features.multi_agent_v2]`；只改模板不能修复升级用户 |
| **F27** | V2 的 thread-spawn 子代理禁止 app-server 直接输入，错误为 `direct app-server input is not allowed for multi-agent v2 sub-agents` | `app-server/src/request_processors/thread_input.rs:9-34` | 🚨 子代理时间线必须只读；用户追问先回根任务，再由根代理使用 `send_message` / `followup_task` 路由 |
| **F28** | V2 `spawn_agent.fork_turns` 默认 `all`，可设 `none` / 最近 N 轮；工具返回 canonical agent path | `core/src/tools/handlers/multi_agents_spec.rs:646-768` | ✅ 上下文是创建时快照，不是持续共享；UI 必须保留 agent path |
| **F29** | `send_message` 与 `followup_task` 共用消息通道；后者使用 `TriggerTurn` 唤醒目标，前者只向运行中代理送达 | `core/src/tools/handlers/multi_agents_v2/message_tool.rs:41-95` | ✅ 运行中补充走 `send_message`，空闲/完成后的追加走 `followup_task` |
| **F30** | 内核**显式忽略** `response.in_progress`（与 `content_part.added` 等一起走 `trace!` 分支，不产生任何 `ResponseEvent`）——所以网关可以拿它当心跳帧：能让内核的空闲计时器重来，又到不了前端 | `codex-api/src/sse/responses.rs:531-542` | ✅ **2026-09-26 用真实 app-server E2E 实测**（把心跳帧混进假网关的流：回合照常完成，时间线上没有它）。SSE 注释行（`: ping`）**不行** —— 注释不派发事件，`stream.next()` 不返回，计时器也就不会重来 |
| **F31** | 内核读 SSE 的循环是 `timeout(idle_timeout, stream.next())`，**默认 300 秒一帧都没收到就判整个回合失败**，错误文案是 `stream disconnected before completion: idle timeout waiting for SSE`；它映射成 `CodexErr::Stream`，还会自动重试 5 次 | `codex-api/src/sse/responses.rs:591`（计时）· `:612`（错误）· `model-provider-info/src/lib.rs:63`（`DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000`）· `core/src/responses_retry.rs:50` + `protocol/src/error.rs:379-420`（`Stream` 可重试） | 🚨 **2026-09-26 真机上发生过**：kimi-k3 的回合以这句英文告终。网关有好几段「活着但一帧都不发」的时间（上游在想、思维链被能力表挡掉、工具调用参数要攒完整才发得出去），加起来超过 300 秒就是这个结果。修法两件：① 网关心跳（F30）② 网关自己先一步判上游死掉并给中文原因 |

| **F32** | `response.failed` 里**内核认不出来的 `code`** → `Retryable{message}` → `CodexErr::Stream`：按退避自动重试，重试用完后把 message 显示给用户 | `codex-api/src/sse/responses.rs:462-469` | ✅ 网关的 `UPSTREAM_DISCONNECTED` 走的就是这条 |
| **F33** | `CodexErrorDetails::Stream(..)` 可重试（`backoff`），而 **`ServerOverloaded` 是终止态**（`retry_delay → None`）且 Display 是写死的 "Selected model is at capacity. Please try a different model." | `protocol/src/error.rs:379-420` | 🚨 **2026-09-26 三处已改**：网关原来用 `server_is_overloaded` 表示「连不上 / 断流 / 厂商 5xx」—— 既不重试，又把我们写给用户的中文换成那句英文。最该重试的三种故障因此一次都没重试过 |
| **F34** | 未知型号套用兜底元数据，`context_window` 一律 272_000 | `models-manager/src/model_info.rs:99`（`model_info_from_slug`） | ✅ 2026-09-26（`scripts/kernel-assertions.json` 机器复核）：没有模型目录时，窗口小于 272k 的模型永远等不到压缩、1M 的浪费七成多 —— 这是我们要给内核一份模型目录的理由（2026-10-05：内置三家按厂商文档订正为 1M 级，小窗口那条如今落在表外的自定义模型上） |
| **F35** | 模型目录的每条模型必须带 `base_instructions` 或 `model_messages.instructions_template`，否则整份配置加载失败 | `protocol/src/openai_models.rs:800`（`deserialize_model_infos_with_legacy_base`） | ✅ 2026-09-26（机器复核）：缺了它所有任务都起不来（`thread/start` -32600） |
| **F36** | 内核插件包只能装 skills · mcp_servers · apps · hooks，**没有 agent role** | `plugin/src/manifest.rs:19-25` | ✅ 2026-10-02 读码（13 HF1）：内核市场装不了专家，专家要走我们自己的通道 |
| **F37** | 内核**不验插件签名** | `plugin/src/bundled_hooks.rs:2`（注释原文 `does not verify plugin signatures`） | ✅ 2026-10-02 读码（13 HF2）：「验签失败拒装」只能在我们这一层做 |
| **F38** | 内核市场的来源只有 git 与本地目录；更新要显式调 `marketplace/upgrade` | `core-plugins/src/marketplace_add/metadata.rs:138-143` · `core-plugins/src/marketplace_upgrade.rs:73` | ✅ 2026-10-02 读码（13 HF3） |
| **F39** | `plugin/list` 的 `workspace-directory` 是 **ChatGPT 远端目录**；没登录 ChatGPT 时**整个请求报错** | `app-server/src/request_processors/plugins.rs:719` | 🚨 **2026-10-02 实测**（App 0.0.4 的内核）：`chatgpt authentication required for remote plugin catalog`。「套件」Tab 是空的，原因是这个错误被吞掉了（13 HF4） |
| **F40** | `plugin/list` 的 `local` 类型**包含** OpenAI curated 市场 | `plugins.rs:617` · `core-plugins/src/manager.rs:3540`（`marketplace_roots`）· `:620` | 🚨 **2026-10-02 实测**：只传 `['local']` 会返回「Codex official」50 个插件。总纲 K6 登记里那条「看不见」的理由因此订正（13 HF5 / §9） |
| **F41** | 技能目录进 prompt 有预算：上下文窗口的 2%（拿不到窗口大小时 8,000 字符）；超了先截断描述，再删光描述并漏掉技能 | `ext/skills/src/render.rs:17-25` | ✅ 2026-10-02 读码（13 HF6）：启用越多，所有技能越难被触发 |
| **F42** | `agents/openai.yaml` 里 `policy.allow_implicit_invocation: false` 的技能**仍启用，但不进 prompt 目录** | `ext/skills/src/provider/host.rs:144-149` · `ext/skills/src/catalog.rs:256-262` | ⚠️ 读码成立；**「这类技能仍能被显式选中」是推断，未实测**（13 HF7 / §12 V1）。Hub 的按需层以它为前提 |
| **F43** | 显式选中（`UserInput::Skill`）**跳过已停用的技能** | `skills/src/selection.rs:82` | ✅ 2026-10-02 读码（13 HF8）：「装了先停用、用时再带入」走不通 |
| **F44** | 技能 name ≤ 64 字符，description ≤ 1024 字符 | `skills/src/interface.rs:10-11` | ✅ 2026-10-02 读码（13 HF9） |
| **F45** | `plugin/install` 装完**无条件**把插件写成启用；预写的 `enabled = false` 会被覆盖 | `core-plugins/src/manager.rs:2256`（`set_user_plugin_enabled(.., /*enabled*/ true)`） | ✅ 2026-10-02 实测 + 读码（13 §12.1 V6）：「套件」git / npm 来源先装后审只能装完再停用，中间有空窗（13 §14） |
| **F46** | 压缩点 = min(模型元数据的 `auto_compact_token_limit`, 窗口 × 90%)；`config.toml` 的 `model_auto_compact_token_limit` 会**盖过**元数据 | `protocol/src/openai_models.rs:525` · `models-manager/src/model_info.rs:29`（`with_config_overrides`） | ✅ 2026-10-05 读码（`scripts/kernel-assertions.json` 机器复核）：模型目录给 1M 级模型写的 256k 上限靠「取较小值」成立（总纲 D2 2026-10-05）；企业在 config.toml 里设的上限优先于我们的 |
| **F47** | 内核只把 `error.code == "context_length_exceeded"` 认作上下文超长；别的码（包括 `invalid_prompt`）都不触发「标满用量、下一轮先压缩」 | `codex-api/src/sse/responses.rs:721`（`is_context_window_error`） | ✅ 2026-10-06 读码 + 实测（`scripts/kernel-assertions.json` 机器复核）：网关的 `isContextOverflow` 把 DeepSeek / vLLM 式的超长原文映射到这个码；同一场景给 `invalid_prompt` 时内核下一轮原样重发、不压缩 |
| **F48** | 采样以上下文超长失败时，内核把用量标成已满并结束本轮，下一轮开始前先压缩 | `core/src/session/turn.rs:1660`（`set_total_tokens_full`）· `:1286`（采样前压缩） | ✅ 2026-10-06 真内核 + 假上游实测：第一轮 `contextWindowExceeded` 失败；第二轮先发压缩请求再发正常请求，时间线出现压缩分隔线。用户文案「再发一条会先压缩早期对话」靠它 |
| **F49** | `configRequirements/read` 返回可空的有效 requirements；电脑操控总开关、持久授权和 macOS bundle id 约束在线上使用 camelCase | `app-server-protocol/src/protocol/v2/config.rs:413`（有效策略）· `:505`（电脑操控约束）· `:737`（可空响应） | ✅ 2026-10-06 读码并纳入机器复核；宿主逐层合并内核有效策略与 EvoWork 自有 requirements，失败保守拒绝；真内核链路另见设计 12 P2 验收 |
| **F50** | 原生生图工具同时检查功能开关、provider 图片/namespace 能力、模型读图能力及 OpenAI actor/Codex backend 身份 | `core/src/tools/spec_plan.rs:694` | ⚠️ 2026-10-06 静态读码：普通 EvoWork BYOK 不能靠新增 HTTP 路由获得工具；15 §2.2 / G0，尚未做运行探针 |
| **F51** | 图片扩展配置要求 OpenAI provider、OpenAI auth 或 actor authorization | `ext/image-generation/src/extension.rs:41` | ⚠️ 2026-10-06 静态读码：扩展安装不等于普通自有 provider 已可用；15 §2.2 |
| **F52** | 原生图片工具固定 `gpt-image-2`；最多 5 张引用；参数只有 prompt、引用路径或最近图片数 | `ext/image-generation/src/tool.rs:59`、`:90` | ⚠️ 2026-10-06 静态读码：不能假定原生工具已提供可选图片模型、尺寸、质量、透明背景或 mask；15 §2.2 |
| **F53** | 原生图片 API 使用独立 `images/generations` / `images/edits` 路径，并将请求序列化为 JSON | `codex-api/src/endpoint/images.rs:35`、`:58` | ⚠️ 2026-10-06 静态读码：当前 Responses 翻译管道不足以支持；需独立适配；15 §2.2 / §6 |
| **F54** | 内核所有「ChatGPT 后端」请求的地址取自配置键 `chatgpt_base_url`，默认 `https://chatgpt.com/backend-api/` | `core/src/config/mod.rs:4317` | 🚨 2026-10-22 实测：未登录也会请求 chatgpt.com。模板根键改成 `evowork-disabled://chatgpt-backend/` 断掉，老安装由启动迁移补上；见总纲「K6 登记：内核连 ChatGPT 后端」与 `scripts/verify-kernel-egress.mjs` |
| **F55** | 精选插件预热只看插件功能开关、**不看是否登录**，地址来自 `remote_plugin_service_config`（即 `chatgpt_base_url`） | `core-plugins/src/manager.rs:1832` | 🚨 启动 / `plugin/list` 时向 `chatgpt.com/backend-api/plugins/featured` 发请求（401，已到达对方）。关插件功能会连本机套件一起关，所以走 F54 那个配置键 |

> **已确认修订（2026-10-06）**：F50–F53 不支持原总纲 §6.8 “复用 `ext/image-generation`，增量成本≈0”的估计。IMG-Q1–IMG-Q11 全部采纳建议，采用官方技能/MCP/本机图片服务/网关；已回写总纲与受控图片连接器范围。静态核对和产品决策均不表示图片功能已落地，G0 探针与实际型号仍待验证。

### 4.1 F1 的直接收益：补丁清单从 P3+P4 缩到只有 P4

总纲 §7 结论是「真正的代码补丁只有 P3/P4」。F1 实测后 **P3 也可以去掉**：

```
Ask 模式 = turn/start {
  collaborationMode: { mode: "default",
                       settings: { model, reasoning_effort,
                                   developer_instructions: <EvoWork 侧 ask 指令文本> } },
  permissions: "evowork-ask",     // config.toml 里的 [permissions.evowork-ask]，read-only + 无网络
  approvalPolicy: "never"
}
```

`developer_instructions` 由 EvoWork 随包分发（`config/modes/*.md`），不进内核仓库，不需要改 `collaboration-mode-templates/`。**K1 的补丁面因此只剩品牌字符串（P4）一项**，硬上限余量充足。

> Q45 之后 Composer 主路径不再下发 ask 指令。内部只读路径（Q20 助理）若恢复，仍应在 `ToolContributor` 层过滤写工具 —— 它是 `ext/` 里的扩展，不是补丁。

---

## 5. Q17–Q20 —— **已于 2026-09-05 决策，结论 = 本文档集的默认方案**

这 4 条都是**截图里存在、但总纲 v0.3 第 10 章没有对应决策**的东西，且都触碰已定的硬约束。本文档集当时按"不违反现有决策的最小实现"给出默认方案并继续推进设计；**2026-09-05 产品决策全部采纳这些默认方案**，已回写 [总纲 §10.1.1](../evowork-on-codex-design.md)。下表的"默认"列即最终结论。

| #       | 问题                                                                                               | 为什么必须拍板                                                                                          | **已决策（= 本文档集默认）**                                                                        | 展开在         |
| ------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------- |
| **Q17** | 是否提供**个人云端存储**？截图 4 显示"已使用 880.1 KB / 5.0 GB + 升级"                             | 这会新增 D9 之外的**第五项云端数据面职责**，与 K6「本地优先」和 Q1=A 直接冲突；且"升级"意味着存储商业化 | **不做个人云盘**。配额条改为展示**本机磁盘占用**（产物 + 解析缓存），无"升级"入口                   | 06 §3.5        |
| **Q18** | 是否做**积分 / 成长 / 运营位**？截图 1 有相关内容 | 需要云端活动服务 + 用户行为上报，与 Q3 隐私硬约束的口径要单独对齐 | **2026-09-11 UI 评审覆盖原“保留插槽”方案：本版首页与侧栏不设置运营位；未来如需建设，另立需求评审** | 01 §7.3、03 §5 |
| **Q19** | 「**团队空间**」（截图 4）的形态：只读订阅、还是双向协作？                                         | 双向协作 = 用户内容常态上云，推翻 D9                                                                    | **只读订阅**，复用 D9 已批准的"企业私有源索引"这条云端职责；写入走 Q10 的逐次授权分享通道           | 06 §4          |
| **Q20** | 「**助理**」（截图 1 侧边栏）与「任务」的关系：独立产品形态、还是一个特殊任务？                    | 影响任务列表语义与计费口径                                                                              | **一个常驻的特殊 Thread**（固定 cwd、内部只读 `evowork-ask`、不进任务列表、可 `thread/fork` 升级；入口下架。Q45 后 Ask 不再是 Composer 一级模式） | 02 §4.2        |

另有 **3 条截图与已定决策的冲突**，不构成新问题（决策已明确），但 UI 必须如实降级，不能照抄截图：

| 冲突                                                                        | 已定决策                             | UI 处理                                                                                                    |
| --------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 截图 2 有「SkillHub」公开市场 Tab、精选/换一换/评分位                       | **Q5：v1 不做公开 registry**         | Tab 保留但只呈现"官方内置 + 企业私有源"两个来源；SkillHub 位在 v1 不渲染（非置灰，直接不出现），见 05 §3.2 |
| 截图 3 的连接器全是国内生态（腾讯文档 / 企微 / 飞书 / 钉钉 / TAPD / 微云…） | **Q9：国内办公生态本期只做 browser/**；受控图片工具按 IMG-Q3 | 不铺国内办公连接器卡片；图片/电脑操控按各自已批准范围，尚未实现的能力不冒充目录现状，见 05 / 12 / 15 |
| 截图 4 有「与我共享」收件箱                                                 | Q10 只决策了**出方向**（我分享出去） | v1 只做「我分享的」；「与我共享」需要云端收件与通知，归入 Q19 一并决策，见 06 §4.3                         |

---

## 6. 需回写总纲的修订清单 —— **已于 2026-09-05 全部回写（总纲 v0.4）**

按 CLAUDE.md §9，下面 5 条已在总纲里改掉。**本表保留为审计线索**（可对照总纲 v0.4 的 `git diff` 逐条验证），不是待办：

| #   | 总纲位置                   | 现状表述                                                                             | 应改为                                                                                                                           | 依据               |
| --- | -------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| M1  | §7 P3、§3.2                | Ask 模式需新增 `ask.md` 模板，「需改（也可通过 `developer_instructions` 配置注入）」 | **删除 P3**，明确 Ask 走 `turn/start.collaborationMode.settings.developer_instructions`；补丁清单只剩 P4                         | F1                 |
| M2  | §3.3 表「按状态/日期筛选」 | [复用] · `thread/list` + `ThreadStatus`                                              | **[自建]** · `thread/list` 无状态与日期过滤参数；需本机任务状态投影表                                                            | F8、F9             |
| M3  | D6、§6.7                   | 「内核已有识别逻辑（`artifact_operation.rs`）」                                      | 内核的识别**只服务于 analytics 且硬编码 OpenAI marketplace 名**，产物识别为 **[自建]**；`artifact_operation.rs` 只作**约定参考** | F10                |
| M4  | §6.7 技能表                | 四个技能 documents / spreadsheets / presentations / **charts**                       | 注明内核 `artifact_type` 无 `chart`，charts 走 EvoWork 自建产物类型                                                              | F11                |
| M5  | 第 10 章                   | Q1–Q16 全部决策完毕，无开放项                                                        | 新增 **Q17–Q20**（本文 §5）                                                                                                      | 截图与总纲的范围差 |

另在总纲 §3.8 补了两行：**资料库** [自建]（清单第 6/12 章里被拆散、真实产品里是独立一级入口，见 06）与**场景包** [自建]（F3）。

### 6.1 模块级修订建议（分散在各文档末章）—— 已一并回写

上表 5 条是**跨模块、动摇总纲判断**的修订。此外每个细化文档在末章登记了自己那块的修订建议，已于同一次回写全部处理：

| 文档          | 末章      | 条数 | 主要内容                                                                                                                             |
| ------------- | --------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 04 任务工作台 | §2.2 内嵌 | 2    | 「按状态/日期筛选」改 [自建]；清单 §4.3 补「已中断」态                                                                               |
| 06 资料库     | §8        | 4    | §3.8 补资料库为一级入口；M8 范围增量 +3 人周；补 Q17/Q19；记忆按当前 Codex 基线收口到「设置 → 个性化」，不做正文浏览器                         |
| 07 自动化     | §8        | 4    | `automation_run` 增 `trigger` / `original_fire_time` / `failure_class`；环境原因失败不计入自动暂停计数；定时任务强制硬预算           |
| 08 产物与解析 | §9        | 5    | 产物识别改 [自建]；产物类型体系无 `chart`；解析运行时分档分发；结构化生成原则；M3 范围补充                                           |
| 10 安全与权限 | §10       | 5    | 敏感目录硬拦截对 `danger-full-access` 也生效；定时任务审批超时语义；并发上限不可上调；Q12 保留接口的具体含义；Windows 降级的 UI 处理 |

**两处范围增量需要注意**（不是估算误差，是漏项）：资料库主体约 **+3 人周**（06 §8）、解析运行时的三档分发工作应显式计入 M3（08 §9）。**已回写**：总纲 §8 的合计由 53 改为 **57 人周**，其中 M8 5→8（Q28）、M3 8→9、并单列 **M2a 2–3 人周**（Q27，服务层与协议适配从 M2 里显式拆出）。

### 6.2 回写后的一处校准

回写时发现一条**本文档集自己需要修正**的表述：§4 的 F1 收益写作「补丁清单从 P3+P4 缩到只有 P4」，措辞暗示 P1/P2/P5 也是补丁。总纲 §7 的原意是 P1/P2/P5 **本来就靠配置绕过、从不需要改码**，只有 P3/P4 是真补丁。因此准确的说法是：**真补丁由两项（P3、P4）缩到一项（P4）**。总纲 v0.4 已按这个措辞写。

---

## 7. 约定（本目录内）

- 组件命名统一用 01 §5 的名字（如 `NavItem`、`ItemCard`、`Composer`）；跨文档引用写 `01 §5.12 Composer`。
- 协议方法一律写全名（`thread/list`、`turn/start`），实验方法标注 **(exp)**，并在 09 §3 的适配层收口 —— 前端不直连实验方法。
- 每个页面规格必须给出：布局尺寸 → 数据来源（协议方法或本机表）→ 交互状态 → 空态/错误态 → 文案。缺任一项视为未完成。
- 文案用中文，且**如实**：涉及 Q1=A 的可靠性缺口（本机调度、当前设备、无云端兜底）必须在 UI 上说清，不得暗示云端级 SLA（总纲 R9、D6）。
