# 29 · 广告与产品推广视频生成设计

> 状态：**v0.8（2026-12-24，VID-Q1–VID-Q10 已全部确认并回写总纲 v0.18；V0 Seedance 2.5 实测探针、V1 异步生成、V2 随包静态 FFmpeg 真实 16:9/9:16 压片、低配机防卡顿优化、品牌 VI 表单、自动封面抽帧、V2.5 受控商业中文旁白 TTS + 句级毫秒对齐字幕 + BGM 自动闪避，以及方案 B 桌面端侧栏独立一级视图「视频工作室」均已落地并通过单测/真机 FFmpeg 实测/全仓构建/真 Electron+内核 E2E，详见 §13）**
> 更新日期：2026-12-24
> 交互原型：[video-generation-prototype.html](video-generation-prototype.html)
> 关联文档：[01 UI 设计系统](01-ui-design-system.md) · [03 首页与输入区](03-home-and-composer.md) · [04 任务工作台](04-task-workspace.md) · [08 产物与文档解析](08-artifacts-and-ingest.md) · [09 服务层](09-service-layer.md) · [10 安全与权限 UX](10-security-permissions-ux.md) · [11 账号与模型](11-account-and-models.md) · [15 AI 生图与编辑](15-ai-image-generation.md) · [19 文件生命周期](19-file-lifecycle.md) · [总纲](../evowork-on-codex-design.md)

---

## 0. 一句话结论

为满足企业内部**广告视频、新品推广视频、社媒信息流与产品发布会短片**的商用交付需求，EvoWork 采用**「火山方舟 Seedance 优先的混合制片管线」**（路线 B 扩展，不改内核）：

1. **V1 直接打通 Seedance 广告视频主路径**：依托现有对话模型在本机零费规划分镜，对产品外观敏感镜头复用 [15 AI 生图（Seedream）](15-ai-image-generation.md) 锁定首帧，再经由 **Skill + 受控视频 MCP + 本机 `video-generation` 服务 + EvoWork 网关异步视频端点** 调用**火山方舟 Seedance 2.x**（支持文生/图生/多图参考与原生声画同步 `generate_audio`），补齐 `services/artifacts` 视频产物与桌面端受控 `<video>` 播放器，让用户第一时间拿到可交付的视频成片。
2. **V2 叠加轻量本机拼接与品牌包装，V3 按需补纯本地推广片**：V2 引入轻量 **FFmpeg** 完成多段 Seedance 镜头拼接、精准中文字幕、企业 Logo/片尾 CTA 与改尾板零费重渲；**纯本地软件/图文程序化推广片（Remotion 模板）优先级较低，延至 V3 按需排期**，不阻塞 V1 上线与桌面安装包体积。
3. **按需受控临时素材图床（VID-Q9，修订 D9/K6）**：参考图优先走直传/`data:` URI/厂商官方临时上传接口；当视频模型 API 强制要求公网 HTTPS URL 时，允许启用与 `services/identity` 隔离的短时效受控临时图床（默认 TTL 15–30 分钟、硬上限 ≤ 1 小时、拉取受理或终态立即主动删除，不构成 Q17 个人云盘）。
4. **严守 K1–K6 与 15 号设计铁律**：不修改 Codex 内核（K1）；技能/MCP/渲染层不持密钥、不直连厂商（K4）；云端视频调用默认关闭、按单次或本任务连续授权确认上传范围与计费规格（K6）；长时异步任务落本机权威账本，断线/崩溃恢复只轮询已有任务、**绝不自动重发付费请求**。

已确认产品决策见 §12（`VID-Q1–VID-Q10`），K6 / D9 出网登记与受控临时素材图床边界见 §9.1，分阶段验收切片见 §11；均已回写总纲 v0.18（Q4、D9/K6 与 §10.1.14）。

---

## 1. 目标、业务场景与非目标

### 1.1 核心业务场景（为什么不做纯文生视频）

公司内部制作广告与产品推广视频，与个人体验 AI 视频存在四项结构性差异：

| 痛点 | 纯文生视频（T2V）直出 | 本方案（AI 素材 + 本地程序化合成） |
| --- | --- | --- |
| 产品与 UI 一致性 | 真实产品外观、软件界面、Logo 易漂移变形 | 真实录屏/产品图本地合成；实拍镜头先用 Seedream 锁首帧再 I2V |
| 中文文案与卖点准确度 | 价格、参数、Slogan、二维码易乱码 | 全部花字、字幕、参数卡与尾板由本机引擎按矢量字体渲染，100% 准确 |
| 成片结构 | 单镜头 4–15s，缺乏完整广告节奏 | 标准多镜头广告结构（Hook → 演示 → 特写 → 卖点数据 → 品牌 CTA） |
| 高频改稿与多平台适配 | 改一个字或切竖屏需重新抽卡，耗时且重复扣费 | 仅改文案/价格/画幅时复用本地缓存片段，本机秒级重渲，费用 ¥0 |

### 1.2 首版交付目标（MVP，V0–V1：Seedance 直连闭环）

| 场景 | 用户行为 | 可验收结果 |
| --- | --- | --- |
| 文生 / 图生广告推广视频（Seedance 主路径） | 输入产品推广需求，或挂入产品图 / 先用 Seedream 锁首帧，审核分镜后批准调用火山方舟 Seedance 2.x 生成（支持原生音效） | 费用/出网确认 → 异步提交与轮询 → 受限下载校验并落盘 1080p/720p MP4 → 入产物索引并在桌面端受控 `<video>` 播放器直接播放 |
| 跨会话恢复与失败保护 | 生成期间断网、关闭窗口或重启应用 | 重开后从 `video_operation` 账本恢复只读轮询或本机下载，不丢失已提交任务、不自动重复扣费 |
| 资料库预览与导出 | 在任务结果区或资料库点击 MP4 播放、查看模型/时长/AI 标识、另存到指定目录 | 走受控本机媒体预览边界；导出不重新调用模型 |

### 1.3 二期及后续增强（V2–V4）

- **V2 本机轻量精剪与品牌包装（FFmpeg 优先）**：多段 Seedance 镜头无缝拼接、精准中文花字/字幕压制、企业品牌 VI（Logo、色板、片尾 CTA 二维码）、BGM/TTS 配音对齐与秒级零费改稿重渲（复用已生成 `clips/`）。
- **V3 纯本地软件/图文程序化推广片（低优先级，Remotion 模板）**：不调用云端视频模型、仅凭本机 PRD/截图/UI 录屏合成动效推广片（高优先级先给 Seedance，本项按需排期）。
- **V4 多模型能力矩阵与数字人口播**：按能力矩阵扩展 Kling（强运镜/动作）、Wan（高性价比批量）、Google Veo（高端品牌大片）、企业私有 endpoint（如内网 ComfyUI），以及 `avatar` 数字人口播镜头类型。

### 1.4 明确非目标（本期不做）

非线性多轨专业剪辑时间线编辑器（对标剪映/Premiere）、多人在线实时协作审片、本机运行大型开源视频扩散模型（GPU 门槛与包体积不可控）、自动发布到抖音/视频号/YouTube 等外发平台（遵守 Q9）、无限并发批量投放生成、自动去除服务商生成水印、为视频单独新增云端存储盘（遵守 D9/Q17）。

---

## 2. 技术路线比较

| 方案 | 核心做法 | 优点 | 局限 | 结论 |
| --- | --- | --- | --- | --- |
| A. 纯视频大模型 API 直出 | 仿照生图，单次需求直接调用视频模型生成一段 MP4 | 实拍光影质感强，链路较短 | 中文花字易错、产品细节难保真、改稿需重抽卡、单镜头难成完整广告片 | 不适合作为唯一方案 |
| B. 纯本地程序化渲染（Remotion / FFmpeg） | Agent 写分镜与动效代码，纯本机合成 MP4 | 100% 符合 K6、零模型费、文字/VI 精准、改稿极快 | 无法凭空生成实拍级光影、硬件微距、真人/生活氛围镜头 | 作为底座保留，但覆盖面不全 |
| C. 纯数字人口播 API | 脚本 + 数字人 + 产品画中画 | 适合口播带货与多语种宣讲 | 风格单一、肖像合规复杂、无法满足品牌创意广告 | 作为 V4 可选镜头类型 |
| D. 对接第三方一站式广告 SaaS / 自建 ComfyUI | MCP 调外部 SaaS 或自建 GPU 集群 | 模板多 / 可控性强 | SaaS 数据合规与 D9 冲突；自建 GPU 运维重（Q29 无自建推理） | 仅在网关为企业私有部署预留自定义 endpoint |
| **E. 混合制片管线（AI 素材 + 本地程序化合成）** | **分镜分流 → Seedream 锁首帧 → Seedance 等 I2V 仅生成实拍片段 → 本机 Remotion/FFmpeg 合成成片** | **实拍质感 + 100% 精准文字/VI + 成本降 70%+ + 秒级零费改稿 + 守住 K1/K4/K6** | 需补齐异步状态机与本地合成运行时 | **推荐采用** |

本方案沿用 [15 §5](15-ai-image-generation.md#5-技术路线比较) 的 **B 路线架构（官方技能 + 受控 MCP + 本机服务 + 网关视频适配）**，复用任务、审批、密钥库、产物索引与恢复框架，**不新增 Rust 内核补丁**。

---

## 3. 产品流程与交互规格

完整交互可对照可点击原型 [video-generation-prototype.html](video-generation-prototype.html)。界面沿用 [01 UI 设计系统](01-ui-design-system.md) 的三栏工作台与已有组件族，**不新增独立视频首页**。

### 3.1 首次配置（设置 → 模型 → AI 视频）

- 在“设置 → 模型”下新增 **AI 视频**分组，与“AI 图片”并列：
  - 默认关闭；
  - 支持复用已有火山方舟 Ark 凭据（需用户显式勾选授权复用）或独立录入密钥（存入 `safeStorage`）；
  - “验证连接”仅执行只读目录探测（`GET /models`），**绝不偷偷发起付费样片生成**；
  - 区分“未配置 / 未授权 / 配置有效 / 已实测生成 / 组织已停用 / 密钥失效”状态。
- 本地合成引擎状态（FFmpeg / Remotion 运行时）在“设置 → 运行时”展示，沿用现有随包/按需校验口径，未就绪时明确提示原因，**不静默降级**。

### 3.2 五步任务闭环

1. **发需求与挂素材（零费用）**：
   - 用户在共用 Composer 输入需求并附加本机 PRD、产品图、UI 录屏，可选用内置「广告视频制片」技能。
   - 对话模型仅在本机读取资料（`ingest`），此时不触发任何云端视频出网。
2. **分镜脚本审核与引擎分流（零费用）**：
   - Agent 输出结构化分镜 `storyboard_v1.json`，右侧工作区以分镜卡列表展示：每镜编号、时长、画面说明、屏幕花字、旁白、画幅、**生成引擎标签（云端 AI 实拍 / 本地动效合成）**与估算单价。
   - 用户可直接通过对话或分镜卡切换单个镜头的引擎（例如把全部镜头切为本地合成即可 ¥0 出片）。
3. **首帧视觉锁定与费用/出网确认**：
   - 对标记为「云端 AI 实拍」且需保证产品外观一致的镜头，优先调用已有 `image-generation`（Seedream 5.0）生成静态首帧供确认（或在用户已提供高质量实拍产品图时直接引用）。
   - 发起云端视频生成前，本机强制弹出**费用与出网确认卡**（即使处于“完全访问”模式也不自动代答）：
     - 目标服务商、模型名称、凭据来源（如 `本机钥匙串 BYOK ****8f2a`）；
     - 将要上传的具体参考图清单与内容哈希、最终提示词摘要；
     - 明确列出**不会上传**的本机文件（PRD、价格表、Logo、录屏）；
     - 按「镜头数 × 分辨率 × 时长」计算的费用估算上限（无可靠报价时显示“服务商计费，费用暂不能确认”，不伪造 ¥0）；
     - 产物保存路径。
4. **异步执行与本机精剪合成**：
   - 确认后展示真实阶段状态条：`已提交异步任务 → 云端排队/渲染中（轮询耗时） → 受限下载并校验 MP4 → 本机合成与字幕压制 → 已交付`。
   - **只显示真实阶段、已耗时与已完成镜头数，不编造平滑假百分比**。
   - 所有云端下载片段保存为独立中间文件 `artifacts/videos/<operationId>/clips/<shotId>.mp4`。
5. **成片预览、多规格导出与秒级改稿**：
   - 右侧预览区使用受控本机 `<video>` 播放器播放成片，提供分镜时间轴快速跳转、分辨率/时长/模型与 AI 生成标识、「另存 MP4」。
   - 用户追问改文案、改价格、改字幕开关、换 BGM 或切换 16:9 / 9:16 时，Agent 仅更新分镜 JSON 并调用本地合成工具，**复用 `clips/` 下的已有片段，本机秒级输出 `v2.mp4`**，原版本保留不覆写。

### 3.3 取消、中断与重试规则

- 点击停止任务或取消单个视频操作：先中止本机轮询/下载；若上游支持取消（如 `DELETE /tasks/{taskId}`）则尽力调用，但界面明确提示**“已请求取消，不能保证服务商免除已产生的计算费用”**。
- 任一视频操作处于 `outcomeUnknown`（提交后断网/超时/网关 5xx 无法证实是否受理）时，**禁止自动重发**，并阻断同任务后续付费视频调用，直至用户通过“检查状态”查回结果或明确确认可能产生重复费用。

---

## 4. 分层架构与模块落点

### 4.1 调用时序

```mermaid
sequenceDiagram
    participant UI as 桌面工作台 UI
    participant Host as 桌面宿主 / video-generation 服务
    participant Kernel as 原生任务内核 (Codex)
    participant MCP as 官方视频 MCP
    participant LocalRender as 本机合成引擎 (Remotion/FFmpeg)
    participant Gateway as EvoWork 网关 (videos.ts)
    participant Provider as 视频模型服务商 (Seedance 等)

    UI->>Host: 发需求 + 本机素材 (PRD/图/录屏)
    Host->>Kernel: thread/turn JSON-RPC
    Kernel->>MCP: 生成并写入 storyboard.json (零费)
    Host-->>UI: 展示分镜卡与引擎分流
    UI->>Host: 确认分镜（可选 Seedream 锁首帧）
    Kernel->>MCP: video_clip_submit(shotRef, prompt, refImageId)
    MCP->>Host: 可信调用绑定 (thread/turn/call/gen)
    Host-->>UI: 费用与参考图出网确认卡
    UI->>Host: 批准对应请求快照
    Host->>Gateway: POST /v1/evowork/video-operations
    Gateway->>Provider: POST /api/v3/contents/generations/tasks
    Provider-->>Gateway: provider_task_id (queued)
    Gateway-->>Host: 持久化 provider_task_id 至 video_operation
    loop 受控轮询 (10-15s，支持重开恢复)
        Host->>Gateway: GET /v1/evowork/video-operations/{taskId}
        Gateway->>Provider: GET /tasks/{taskId}
        Provider-->>Gateway: running / succeeded + 临时下载链接
    end
    Host->>Gateway: GET /v1/evowork/video-operations/{taskId}/download (流式)
    Gateway-->>Host: 校验 MP4 字节流 → 原子落盘 clips/
    Host-->>MCP: 返回本机 clipRef 与元数据
    Kernel->>MCP: video_compose_local(storyboard, clips, brandVI, aspect)
    MCP->>LocalRender: 本机执行 Remotion/FFmpeg 合成
    LocalRender-->>Host: 原子落盘 evopod_v1.mp4 → artifacts 入索引
    Host-->>UI: 推送视频产物卡与播放器预览
```

### 4.2 模块落位（严守 CLAUDE.md §3–§4）

| 模块路径 | 层级 | 职责 | 约束 |
| --- | --- | --- | --- |
| `plugins/skills/video-production/` | L2 技能 | 广告分镜结构规范、模板指令、引擎分流策略、失败不伪造、改稿优先本地重渲 | 不持密钥、不直连外网 |
| `plugins/connectors/video-generation/` | L2 MCP | 暴露受控视频与本地合成工具，经宿主可信 IPC 通道转发 | 随包分发，独立可启动；不直连服务商 |
| `services/video-generation/` | L3 本机服务 | `video_operation` 异步状态机、授权快照校验、轮询调度、受限流式落盘、本机合成编排与崩溃恢复 | 不持密钥（由网关解析），独立额度账本 |
| `services/gateway/src/videos.ts` | L3 云端/本机网关 | 视频目录、能力矩阵、异步任务创建/查询/取消适配、流式结果代理与 SSRF 防护 | 复用四层模型合并、组织 deny 与 `safeStorage` |
| `services/runtime-installer/` | L3 本机运行时 | 本机 FFmpeg / Remotion 渲染运行时的打包校验与按需准备 | 与 `ingest` 隔离，保持 `ingest` 零出网扫描 |
| `services/store/` | L3 本机存储 | 迁移新增 `video_operation` 权威表与 repository | 不存提示词正文、视频二进制或密钥；无 `tenant_id`（D10） |
| `services/artifacts/` | L3 本机产物 | 扩展 `video` 产物类型、MP4 签名/时长/分辨率校验与封面帧提取 | 文件系统是真源（D6） |
| `apps/desktop/src/main/` & `renderer/` | L4 桌面端 | 设置页 AI 视频分组、费用授权卡、分镜确认卡、异步进度卡、受控 `<video>` 预览播放器与快捷改稿控件 | 仅使用 01 §5 登记组件（新增组件先补 01）；不暴露密钥 |

---

## 5. 工具契约与网关异步接口

### 5.1 受控 MCP 工具（`plugins/connectors/video-generation`）

工具名与内部语义由 EvoWork 自主定义，不透传任意厂商参数、URL、密钥或任意磁盘路径：

| 工具名 | 用途 | 是否触发计费/出网 |
| --- | --- | --- |
| `video_clip_submit` | 为单个分镜提交云端视频生成（文生或参考图生视频） | **是**（强制走本机费用与出网确认卡） |
| `video_clip_status` | 只读查询本任务既有 `operationId` 的当前状态与已落盘 `clipRef` | 仅轮询已提交任务，**不创建新计费** |
| `video_clip_cancel` | 取消本任务在途的云端视频操作 | 否（尽力取消） |
| `video_compose_local` | 基于分镜 JSON + 本机 `clips/` + 本机素材/品牌 VI 渲染成片 MP4 | **否**（100% 本机执行，费用 ¥0） |

身份绑定沿用 `image-host.ts` 机制：MCP 进程凭据随机轮换，宿主将调用与 `kernel-adapter` 维护的真实活动 `(threadId, turnId, callId, kernelGeneration)` 严格绑定，拒绝模型伪造或跨任务引用 `imageRef` / `clipRef`。

### 5.2 网关视频端点（`services/gateway/src/videos.ts`）

与 `images.ts` 同步返回不同，视频端点必须拆分**异步生命周期 + 流式下载**：

| 端点 | 方法 | 职责与安全边界 |
| --- | --- | --- |
| `/v1/evowork/video-models` | `GET` | 返回当前可用视频模型目录、凭据来源、能力矩阵及验证状态（不产生费用） |
| `/v1/evowork/video-assets` | `POST` | **受控临时素材图床中转（按需启用，VID-Q9）**：当所选视频服务商强制要求公网 HTTPS 参考图/音频 URL 时，接收经授权并去 EXIF 的参考素材，写入独立短时效对象存储（严禁写入 `services/identity`），返回不可枚举的短时效签名 HTTPS URL（默认 TTL 15–30 分钟、硬上限 ≤ 1 小时），并在服务商拉取受理或任务进入终态后主动删除 |
| `/v1/evowork/video-operations` | `POST` | 校验组织策略、禁用列表与参数后提交上游异步任务，返回 `{ providerTaskId, status, requestId }`；**不重试、不重定向、不隐式换模型** |
| `/v1/evowork/video-operations/:providerTaskId` | `GET` | 查询上游任务状态（规范化为 `queued / running / succeeded / failed / cancelled`）及用量/耗时元数据 |
| `/v1/evowork/video-operations/:providerTaskId` | `DELETE` | 仅在厂商能力声明 `supportsCancel: true` 时转发取消请求 |
| `/v1/evowork/video-operations/:providerTaskId/download` | `GET` | 网关按服务端持有的受限上游结果 URL 流式代理 MP4 字节（校验 scheme/域名白名单/拒绝私网 IP/大小上限 ≤ 256 MiB），**不把远端 URL 直接暴露给前端渲染层** |

---

## 6. 本机渲染与合成引擎（Remotion / FFmpeg）

本机合成引擎是方案 5 能够“**广告级可用、文字不乱码、改稿 ¥0**”的核心。

### 6.1 渲染架构选型对比

| 维度 | 方案 R1：FFmpeg + Python/SVG 合成 | 方案 R2：Remotion（React + Chromium + FFmpeg） |
| --- | --- | --- |
| 动效与排版表现力 | 中（适合拼接、字幕、简单淡入淡出） | **高**（直接用 React/CSS/SVG 实现发布会级数据卡、弹性动效、复杂中文字体排版、与 EvoWork 前端同栈） |
| Agent 编排成功率 | 中（FFmpeg 复杂 `filter_complex` 易写错） | **高**（LLM 极擅长写结构化 JSON Props 驱动预置 React 模板，而非手拼复杂滤镜） |
| 包体积与分发 | 轻（静态 FFmpeg 二进制约 40–70 MB） | 中（需 FFmpeg + 无头 Chromium；若复用或按需下载 Chromium，需单独评估包体） |
| 渲染速度（16s 1080p） | 极快（2–5s） | 较快（8–20s，硬件加速编码下可接受） |

**推荐落地策略（`VID-Q2` / `VID-Q5` 2026-12-23 修订）**：
- **V1 不阻塞于本机重型渲染引擎**：V1 直接交付**火山方舟 Seedance 2.x 异步视频生成**（含 T2V / I2V / 多图参考 / 原生声画同步 `generate_audio`），桌面端先补齐 MP4 落盘校验、封面帧提取与受控 `<video>` 预览播放；
- **V2 本机轻量精剪与品牌包装**：优先用轻量 **FFmpeg**（通过 `services/runtime-installer` 管理）实现多段 Seedance 镜头拼接、精准中文字幕、Logo 与片尾 CTA 压制，支持改文案/尾板零费重渲；
- **V3 纯本地软件/图文程序化推广片（低优先级，按需排期）**：待有明确需求时再引入预置受控模板的 **Remotion**（并评估 Electron/Chromium 复用与包体积）。

### 6.2 品牌 VI 与多规格模板

项目目录下支持可选的本机配置文件 `.evowork/brand-vi.json`（仅本机读取，不上传云端）：
- `logoPath`（本机 SVG/PNG，经工作区路径边界校验）；
- `primaryColor` / `surfaceColor` / `fontFamily`（默认自带中文字体，沿用 `office/runtime/fonts/`）；
- `outroSlogan` / `ctaText` / `qrImagePath`；
- 同一份 `storyboard.json` 可一键切换 `16:9`（1920×1080，官网/B站/YouTube）与 `9:16`（1080×1920，抖音/视频号/小红书），自动重排安全区（避开短视频底部字幕与右侧互动栏）。

### 6.3 旁白配音与字幕（TTS）

- **V1 基础版**：优先使用 Seedance 2.x 原生声画同步能力（`generate_audio`）直接出有声视频，不额外引入独立 TTS 计费链路；
- **V2 进阶版**：接入受控 TTS（首推同平台的火山豆包语音）与本机 FFmpeg 字幕压制，输出音频与逐句时间轴 JSON，配合多镜头拼接与品牌尾板实现统一口播风格。

---

## 7. 模型能力矩阵与服务商适配

### 7.1 独立视频能力矩阵（`VideoCapabilities`）

延续 15 §7.1 的显式能力声明原则，严禁只用单个 `videoOutput: true` 掩盖差异：

```ts
type VideoCapabilities = {
  textToVideo: boolean;
  imageToVideo: boolean;
  firstLastFrame: boolean;          // 首尾帧控制
  multiReferenceImages: number;     // 最多支持参考图张数
  nativeAudio: boolean;             // 是否支持原生声画同步
  supportedResolutions: string[];   // 如 ['480p', '720p', '1080p']
  supportedAspectRatios: string[];  // 如 ['16:9', '9:16', '1:1']
  minDurationSec: number;
  maxDurationSec: number;
  referenceImageTransport: 'dataUri' | 'publicUrl' | 'providerAssetUpload';
  supportsCancel: boolean;
  supportsLookup: boolean;
  resultUrlTtlHours: number;        // 厂商结果链接有效期，决定下载紧迫度
};
```

每项标注 `documented / verified / unsupported / unknown` 与核对日期。文档宣称支持**不等于**当前账号已开通；实际能力以 V0 探针结果为准。

### 7.2 候选服务商与接入优先级

| 优先级 | 服务商 / 模型 | 接入理由（结合广告场景与 EvoWork 现状） | V0 必须实测核验项 |
| --- | --- | --- | --- |
| **P0 首选** | **火山方舟 Seedance 2.x**（如 2.5 / 2.0 系列） | 与已上线的 Seedream 5.0 共用 `ark.cn-beijing.volces.com/api/v3/` 与 Ark 凭据；国内直连稳定；支持多模态参考与原生音效；标准异步任务接口（`/contents/generations/tasks`） | ① 当前账号实际开通的 Model ID ② 参考图是否支持 `data:image/...` 直传或必须走平台 `asset://` 上传（直接关系 D9 边界） ③ 实际单次耗时、分辨率与返回用量字段 |
| **P1 扩展** | **快手 Kling（可灵）** | 运镜控制强、动态产品动作自然，适合效果广告 B-roll | 异步任务查单/取消契约、账号鉴权方式（JWT/API Key）与价格口径 |
| **P1 扩展** | **阿里 Wan（通义万相）** | 性价比高，适合批量多版本素材生成 | 异步轮询格式、分辨率与参考图限制 |
| **P2 高端** | **Google Veo** | 电影级画质与原生音画同步，适合高端品牌形象片 | 海外网络可达性、企业代理配置与单次成本上限 |
| **企业私有** | **企业自定义 endpoint**（如内网 ComfyUI 封装） | 满足强数据合规企业完全内网生成需求 | 仅支持已登记的标准适配协议，不把任意 URL 标成全功能兼容 |

> **参考图传输策略（VID-Q9 已确认并修订 D9/K6）**：按优先级采用 ① 优先使用厂商支持的 `data:` URI 或官方临时素材上传接口（如 `asset://`）；② 当所选视频模型 API 强制要求公网可访问 HTTPS URL 时，允许启用 EvoWork **受控临时素材图床**（公有云可复用独立对象存储/`services/share` 隔离前缀，企业私有部署可指向企业自有对象桶或内网可出网代理域名，**严禁写入 `services/identity`**）。该图床仅服务于单次已授权视频生成请求，默认 TTL 15–30 分钟、硬上限 ≤ 1 小时，并在厂商拉取受理或任务进入终态/取消后立即主动删除，**不提供浏览、检索、复用或长期留存（不演变为 Q17 个人云盘）**。授权卡须明确告知素材将经临时图床中转。

---

## 8. 数据模型、文件真源与产物预览

### 8.1 文件系统是真源（D6）

每个视频任务写入任务真实 `cwd` 下的受控目录：

```text
<task_cwd>/
  artifacts/
    videos/
      <operationId>/
        storyboard.json         # 分镜与渲染参数真源（可供改稿复用）
        clips/
          S1.mp4                # 云端下载并校验通过的中间实拍片段
          S3.mp4
        audio/
          voiceover.wav         # 配音与字幕时间轴（可选）
          subtitles.json
        render_v1.mp4           # 最终成片（新版本为 render_v2.mp4，永不覆写旧版）
        poster_v1.jpg           # 本机抽取的首帧封面图（用于卡片与资料库）
```

下载与渲染均先写入同目录 `.partial` 临时文件，完成 **MP4 文件头（`ftyp`）与 FFprobe 流完整性校验** 后原子重命名。

### 8.2 本机权威表 `video_operation`（`services/store`）

新增本机 SQLite 权威表（遵循 D10：无 `user_id`/`tenant_id`；遵循 Q14：**不存原始提示词正文、视频二进制或密钥**）：

| 字段组 | 核心字段 |
| --- | --- |
| 身份与归属 | `id (operationId)`, `thread_id`, `turn_id`, `call_id`, `kernel_generation`, `parent_operation_id`, `shot_id` |
| 请求快照 | `kind ('clip_cloud' \| 'compose_local')`, `model_id`, `credential_source`, `request_hash`, `input_ref_hashes`, `resolution`, `aspect_ratio`, `duration_sec` |
| 异步生命周期 | `status`, `provider_task_id`, `created_at`, `submitted_at`, `last_polled_at`, `completed_at`, `error_code`, `cancellation_requested` |
| 交付与产物 | `artifact_id`, `output_path`, `output_sha256`, `poster_path`, `actual_duration_ms`, `file_size_bytes` |
| 费用与配额 | `estimated_max_cost`, `actual_cost`, `currency`, `cost_state ('estimated' \| 'unknown' \| 'settled')`, `reserved_seconds` |

唯一约束覆盖 `(thread_id, turn_id, call_id)`，防止同一次工具调用因重试或重连重复下单。

### 8.3 产物识别与桌面端安全预览

当前代码库中 `services/artifacts` 与 `apps/desktop/src/renderer` 尚无视频类型支持，需一并补齐：
- `services/artifacts` 新增 `kind: 'video'`（识别 `.mp4` / `.webm` / `.mov`，记录时长、分辨率、码率与封面图）；
- 桌面端 `file-preview.tsx` 扩展受控本地视频预览：通过主进程授权后的受控自定义协议（支持 HTTP `Range` 分片拖动播放），**严禁让渲染层直接加载任意 `file://` 路径或远端厂商 URL**。

---

## 9. 隐私、出网登记、密钥与费用护栏

### 9.1 新增出网登记（已确认并回写总纲 v0.18 D9 / K6）

| 数据流 | 会发送什么 | 明确不发送 |
| --- | --- | --- |
| 受控临时素材图床中转（仅厂商要求公网 HTTPS URL 时按需触发，VID-Q9）：本机视频服务 → EvoWork 网关 / 临时图床存储（或企业私有桶） | 经用户逐次确认并去非必要 EXIF 的单次参考图/参考音频，生成高熵随机路径与短时效签名 URL（默认 TTL 15–30 分钟，硬上限 ≤ 1 小时，拉取受理/终态后主动删除，独立于 `services/identity`） | 未选中的文件、PRD 文档、完整工作目录、品牌 VI 源文件、`threadId`/`userId`、聊天历史、可长期访问的公开目录 |
| 云端视频生成：本机视频服务 → EvoWork 网关 → 选定视频服务商 | 用户授权范围内的单镜提示词、明确勾选的参考图（直传、官方临时素材或上述临时图床签名 URL）、时长/分辨率/画幅参数 | 整个工作目录、PRD 文档、未选中的图片、UI 录屏、品牌 VI 源文件、完整聊天历史、日志、任意凭据 |
| 状态轮询与取消：本机视频服务 → 网关 → 视频服务商 | `provider_task_id` 与鉴权头 | 提示词正文、文件内容、本机任务路径 |
| 结果流式下载：网关 → 服务商结果存储域 | 受限结果 URL 请求（域名与私网校验） | 不相关域 Cookie、API Key 或其他用户文件 |
| 分镜编辑、UI 录屏剪辑、花字字幕压制、横竖屏重渲、封面抽帧、另存 | **100% 本机处理，零出网** | 不增加云端渲染或云端存储兜底 |

> 沿用 [15 §9.1](15-ai-image-generation.md#91-新增出网登记已确认并回写总纲-d9) 纪律：去 EXIF 不等同于匿名化，参考图中可见的产品细节、文字或人脸仍会发送给选定服务商（以及在启用临时图床时短暂经过受控临时存储），授权卡必须如实告知；企业策略包可显式关闭公有云临时图床中转或强制指向企业私有对象桶。

### 9.2 费用预算与并发限额

- **独立视频预算**：不把视频费用伪装成聊天 token；不宣称现有 `ThreadGoal.tokenBudget` 覆盖视频计费。
- **首版硬护栏（`VID-Q6`）**：
  - 对话任务和视频工作室项目均可选择单次确认或连续授权 **10 个云端视频镜头**，含本次。第 11 次在提交前续授权。已提交的请求均计次，取消审批、查单、下载、恢复及本机合成不扣次数。配音另行确认。
  - 仅限当前应用进程、同一任务或项目、目录、模型与服务地址。覆盖后续提示词、已确认的参考图及不超过本次的分辨率、时长与原生音效范围。超范围需单独确认，新的连续授权会替换旧授权。授权可随时撤销，关闭功能、变更凭据或删除任务时失效。
  - 全局最多 **2 个云端视频异步任务同时在途**（避免并发拖垮账单与轮询）；
  - **仅允许用户交互发起的根任务**调用云端视频生成；自动化定时任务与子代理默认禁止发起付费视频生成（沿用 `IMG-Q8` 原则）。

---

## 10. 异步生命周期与失败恢复状态机

```text
prepared → awaitingApproval → submitting → queued ⇄ running → downloading → verifying → completed
              ↓                  ↓            ↓         ↓           ↓            ↓
           cancelled           failed      cancelled  failed   downloadFailed  failed
                                 ↓            ↓         ↓
                           outcomeUnknown  outcomeUnknown
```

| 异常场景 | 恢复规则 | 用户看到什么 |
| --- | --- | --- |
| 审批拒绝或超时 | 未出网，释放预留额度，清理暂存 | 已取消，未提交云端视频请求 |
| 提交请求在发送后断网/超时（无 `provider_task_id`） | 标记 `outcomeUnknown`，保留额度占用，**绝不自动重试** | 状态未知，可能已计费，请核对账单或手动确认后再发新任务 |
| 已取得 `provider_task_id` 后 App 崩溃或重启 | 启动后由 `services/video-generation` 自动恢复只读轮询，直至终态 | 继续追踪已提交镜头，不重复扣费 |
| 云端已 `succeeded` 但下载中断（24h 内） | 仅重试受限下载器（不重新提交生成） | 已生成，正在重新下载到本地 |
| 云端已 `succeeded` 但超过厂商 URL 有效期（如 >24h） | 标记 `expired`，不自动重新生成 | 远端临时片源已过期，需重新生成（提示新费用） |
| 云端生成成功但本机 Remotion 合成失败 | 保留已落盘的 `clips/`，允许单独重试本机合成 | 实拍片段已保存，本机合成失败，重试不产生模型费用 |
| 任务删除期间云端回调/轮询返回完成 | 删除标记阻断落盘与索引重建，清理中间缓存 | 已删除，不会复活已删任务 |

---

## 11. 实施切片与验收闸门（V0–V4）

| 阶段 | 核心交付 | 放行条件（验收闸门） |
| --- | --- | --- |
| **V0 契约验证（Seedance 探针）** | ① 火山方舟 Seedance 2.x 真实异步探针（可用 Model ID、T2V/I2V/多图参考图传输方式、原生音效、轮询/取消、下载 TTL、耗时与响应结构） ② 受控临时素材图床方案核定（若需公网 URL） ③ Electron 受控 `<video>` Range 播放验证 | 拿回真实 Seedance MP4 样本；确认参考图传参路径（直传 / `asset://` / 临时图床）；桌面端可流畅播放并拖动本机 MP4 |
| **V1 Seedance 广告视频首版交付（高优先级）** | `video-production` 技能 + `video-generation` MCP + `services/video-generation` + `video_operation` 权威表 + `services/gateway/src/videos.ts`（Seedance + 按需临时图床）+ 费用/出网授权卡 + 断点轮询恢复 + `services/artifacts` 视频类型 + 桌面端 `<video>` 播放器（并串联已有 Seedream 首帧锁图） | 真内核 + 真窗口 E2E（确定性假网关）全绿：拒绝零出网、重启恢复轮询零重放、取消与删除隔离；完成真实 Seedance 广告样本人工视觉检查 |
| **V2 多镜精剪与企业品牌包装** | 本机轻量 FFmpeg 拼接（将多个 Seedance 片段合成为完整多镜广告）+ 精准中文字幕 + 项目级品牌 VI（Logo、片尾 CTA、二维码）+ 可选 TTS 配音 + 改尾板/字幕零费本地重渲 | 完整跑通“Seedream 锁首帧 → 多段 Seedance 生成 → 本机拼接+品牌尾板”全流程，验证改片尾文案/价格 ¥0 重渲 |
| **V3 纯本地软件/图文推广片（低优先级，按需）** | 预置受控 Remotion 广告模板（不调云端视频模型，基于本机 PRD/截图/UI 录屏出片） | 通过包体积预算评估与 16:9 / 9:16 模板回归 |
| **V4 多模型与口播扩展** | 网关扩展 Kling / Wan / Veo / 企业私有 endpoint；分镜新增 `avatar` 数字人口播节点 | 各厂商逐项完成能力矩阵实测与人工成片质量评审 |

最小可发布切片为 **V0 + V1**（直接交付基于火山方舟 Seedance 的广告/产品推广视频生成、首帧锁图协同与桌面 MP4 预览恢复闭环）。最终发布前均须通过 `pnpm run check`、打包独立启动验证与真机回归。

---

## 12. 已确认产品决策（VID-Q1–VID-Q10）

**2026-12-23 用户确认**：全部 10 项已拍板并回写总纲 v0.18（Q4、D9/K6 与 §10.1.14）；其中 **VID-Q5 修订为 V1 直接优先交付火山方舟 Seedance 方案**（纯本地软件/图文推广片降为低优先级后续项），**VID-Q9 修订为允许修订 D9/K6 按需提供受控临时素材图床**。可立即启动 **V0**：

| 编号 | 确认问题 | 最终决策 | 影响范围 | 状态 |
| --- | --- | --- | --- | --- |
| **VID-Q1** | 整体采用哪种技术路线？ | **Seedance 为主的混合制片路线**：首期直接用分镜规划 + Seedream 锁首帧 + Seedance 异步生成交付可用广告视频，二期叠加本机轻量拼接与品牌包装，不改内核 | 决定整体架构、上线速度与商用成片率 | ✅ 已确认（2026-12-23） |
| **VID-Q2** | 本机合成引擎选 Remotion 还是纯 FFmpeg？ | **V1 不依赖重型本地合成引擎**；V2 优先轻量 **FFmpeg** 做多镜拼接/字幕/品牌尾板；**Remotion** 纯本地程序化模板留待 V3 按需引入 | 显著降低 V1 工程复杂度与桌面安装包体积 | ✅ 已确认：修订采纳（2026-12-23） |
| **VID-Q3** | 首个接入的云端视频服务商是谁？ | **火山方舟 Seedance 2.x 优先**（复用现有 Ark 凭据与国内直连、支持多参考与原生声画同步），后续再扩 Kling / Wan / Veo | 决定首期网关适配、V0 探针与账号成本 | ✅ 已确认（2026-12-23） |
| **VID-Q4** | 视频模型凭据来源是什么？ | **首版 BYOK（支持显式复用已有 Ark 密钥）或组织私有配置**，不提供免 Key 免费额度（对齐 `IMG-Q2`） | 决定账号/计量与成本归属 | ✅ 已确认（2026-12-23） |
| **VID-Q5** | 是否先交付“V1 纯本地软件/图文推广片（¥0）”作为首个里程碑？ | **否（优先级调整）**：纯本地软件/图文推广片优先级不高，**V1 直接交付调用火山方舟 Seedance 的端到端视频生成**（含首帧锁图协同、异步账本恢复与 MP4 预览）；纯本地程序化推广片延至 V3 按需推进 | 缩短商用广告视频首次可用路径，聚焦最高价值场景 | ✅ 已确认：修订采纳（2026-12-23） |
| **VID-Q6** | 云端视频默认额度与并发上限？ | **单次确认或按任务连续授权 10 个云端镜头（单镜 ≤ 15s）、全局最多 2 个在途**，用完后在下一次请求时续授权 | 防止 Agent 失控烧钱与并发拥堵 | ✅ 已确认（2026-12-23） |
| **VID-Q7** | 自动化定时任务或子代理能否调用付费视频生成？ | **首版禁止，仅限用户交互发起的根任务**（对齐 `IMG-Q8`） | 防止无人值守产生意外高额账单 | ✅ 已确认（2026-12-23） |
| **VID-Q8** | 旁白配音（TTS）首版做到什么程度？ | **V1 优先使用 Seedance 原生声画同步（`generate_audio`）；V2 接入受控 TTS 网关 + 本机字幕压制** | 降低首期依赖复杂度，直接产出有声广告视频 | ✅ 已确认（2026-12-23） |
| **VID-Q9** | 若某厂商参考图强制要求公网 URL，是否允许 EvoWork 云端提供临时图中转？ | **允许（修订 D9/K6）**：优先直传/`data:` URI/厂商官方临时上传；确需公网 URL 时启用 EvoWork **受控临时素材图床**（短时效签名 URL、默认 TTL 15–30 分钟、硬上限 ≤ 1 小时、拉取受理/终态主动删除、与 `identity` 隔离、支持企业私有桶，不演变为 Q17 个人云盘） | 解锁多厂商 I2V/多图参考接入，同时严守临时中转与内容隔离边界 | ✅ 已确认：修订采纳（2026-12-23） |
| **VID-Q10** | 改稿与任务删除时的版本与缓存策略？ | **成片永不覆写**（递增 `render_v1/v2.mp4`），保留中间 `clips/` 供零费重渲；删除任务清理临时下载与工作缓存，保留用户已另存产物 | 对齐 `IMG-Q10/Q11` 与文件生命周期语义 | ✅ 已确认（2026-12-23） |

---

## 13. 首版实现与实测验收记录（2026-12-23）

### 13.1 V0 火山方舟 Seedance 真实模型探针

通过 `scripts/verify-video-provider.mjs` 对 `https://ark.cn-beijing.volces.com/api/v3/` 执行了只读目录核对与最小付费样本验证（密钥仅经内存环境传入，未写入仓库或日志）：

1. **目录实测（`GET /models`，零费用）**：共返回 55 个模型，其中视频/Seedance 系列 8 个：`doubao-seedance-2-6-flash-261215`、`doubao-seedance-2-6-261215`、`doubao-seedance-2-5-flash-261115`、`doubao-seedance-2-5-260628`、`doubao-seedance-2-0-mini-260615`、`doubao-seedance-2-0-fast-260128`、`doubao-seedance-2-0-260128`、`doubao-seedance-1-0-pro-fast-251015`（Retiring）。
2. **真实接口约束核实**：
   - 未在火山方舟控制台开通服务时返回 `HTTP 404` + `error.code = "ModelNotOpen"`（已映射为 `VIDEO_MODEL_NOT_ACTIVATED` 并在界面给出明确中文提示）；
   - `doubao-seedance-2-6` 不支持 `480p`（仅支持 `720p`/`1080p`）；
   - 首帧/首尾帧图生视频（I2V）输出画幅跟随首帧图片，传入 `ratio` 会返回 `InvalidParameter.TaskTypeConstraint`（`services/gateway/src/videos.ts` 已在含参考图时自动省略 `ratio`）。
3. **真实异步图生视频样本（`doubao-seedance-2-5-260628`）**：
   - 输入：512×512 合成绿色球体 PNG，通过 **`data:image/png;base64,...` 原生直传**（证实火山方舟 Seedance 2.5 I2V 无需公网图床即可直接接收参考图），规格 `4s · 480p · generate_audio=true`。
   - 异步契约：`POST /contents/generations/tasks` 返回 `{ id: "cgt-..." }`；`GET /contents/generations/tasks/{id}` 在 16s 进入 `running`，177s 进入 `succeeded`，返回 `content.video_url` 与 `usage` 等元数据。
   - 落盘与视觉检查：流式下载获得 `990,605 bytes` 有效 `ftyp/isom` MP4；抽帧视觉检查确认主体绿色球体在浅灰桌面场景下保持外观一致，伴随自然接触阴影与平滑缓推运镜，无明显伪影。

### 13.2 V1 工程实现与确定性回归

- **已落地模块**：`services/store` v9 权威表 `video_operation`、`services/gateway/src/videos.ts`（异步创建/轮询/取消/流式下载 + 受控临时素材图床 `createEphemeralVideoAssetStore`）、`services/video-generation`（异步状态机、MP4 `ftyp` 校验、额度与并发护栏、重启恢复 `recover()`）、`services/kernel-adapter`（`resolveVideoToolCall` / `cancelVideoApprovals`）、`plugins/skills/video-production`、`plugins/connectors/video-generation`、`apps/desktop/src/main/video-host.ts` 与渲染层 `VideoSettings` / `VideoOperationCard`。
- **已通过验收**：
  - `services/store`、`services/gateway/test/videos.test.ts`、`services/video-generation/test/service.test.ts` 与 `apps/desktop/test/{video-settings,bootstrap,electron-entry-port,secret-store,styles}` 全部通过；
  - `pnpm run build` 全仓构建与 `video-generation` MCP 脱离 workspace 独立启动验证通过；
  - `pnpm run test:videos-e2e`（真 Electron + 真发货 `codex-app-server` + 确定性网关）通过：覆盖 v9 迁移、只读目录验证、确认前零提交、批准后异步轮询与 MP4 受控 `<video>` 预览、拒绝零提交、渲染层重载及强杀内核重启零重放。

### 13.3 V2 本机轻量 FFmpeg 多镜拼接、中文字幕与企业品牌尾板包装

- **已落地模块**：
  - **本机合成规划与执行引擎**（`services/video-generation/src/compose.ts`）：
    - `loadBrandVi(cwd)`：读取工作区 `.evowork/brand-vi.json`（支持 `brandName`、`slogan`、`ctaText`、`logoPath`、`qrImagePath`、`bgColor`、`accentColor`、`textColor`、`fontPath`），强制工作区路径边界与 Hex 色彩校验，拒绝越界路径与符号链接逃逸；
    - `buildSrtContent` / `buildAssContent`：生成标准 UTF-8 `.srt` 与 `.ass` 字幕文件，自动按 `16:9` / `9:16` / `1:1` 调整字号与底部安全区（9:16 抖音/视频号底部留白抬高至 `MarginV=260` 避开 UI 遮挡）；
    - `buildFfmpegComposePlan`：多镜头统一缩放/黑边填充（`scale`+`pad`+`30fps`+`yuv420p`）、静音镜头自动补齐 `anullsrc` 音轨防止 `concat` 失败、UTF-8 `textfile=` 渲染中文品牌尾板（规避 FFmpeg `drawtext` 转义注入风险）、支持 Logo 叠加、片尾二维码叠加、角落品牌水印、ASS 字幕压制与 BGM `amix` 混音；
    - `detectFfmpeg` / `findCjkFont`：探测 `EVOWORK_FFMPEG_BIN`、随包目录及常见系统路径（`/opt/homebrew/bin/ffmpeg`、`/usr/local/bin/ffmpeg`、`/usr/bin/ffmpeg`），自动优先选用随包 `NotoSansSC` 或本机中文字体；缺失 FFmpeg 时绝不静默降级，明确返回 `VIDEO_FFMPEG_UNAVAILABLE`。
  - **本机零费合成编排**（`services/video-generation/src/index.ts`）：
    - 新增 `operation_kind = 'compose_local'` 与 `'composing'` 状态，**不计入云端付费额度与全局在途并发上限**，不依赖云端视频密钥；
    - `composeLocal` 仅接受同任务已完成的视频 `operationId` / `artifactId` 或 `registerClip` 登记的工作区 MP4，按 `artifacts/videos/<operationId>/render_v<n>.mp4` 递增落盘（永不覆写旧版，同时产出 `subtitles_v<n>.srt` 与 `storyboard_v<n>.json`），写入 `.partial` 并校验 `ftyp` 后原子重命名并入产物索引；
    - `recover()` 自动将崩溃遗留的 `composing` 记为 `failed / VIDEO_COMPOSE_INTERRUPTED` 并清理孤立 `.partial`。
  - **MCP、技能与桌面 UI 接线**：
    - `plugins/connectors/video-generation/server.mjs` 新增第 4 个受控工具 `video_compose_local`（`scripts/build.mjs` 独立启动验证同步校验全部 4 个工具）；
    - `plugins/skills/video-production/SKILL.md` 增加 V2 多镜拼接、`.evowork/brand-vi.json` 复用及改字幕/价格/画幅 ¥0 本地重渲工作流指引；
    - `apps/desktop/src/main/video-host.ts` 与 `apps/desktop/src/renderer/components/video-settings.tsx` 增加本机 FFmpeg 就绪状态展示、`本机品牌合成（¥0）` 操作卡片样式及 `VIDEO_FFMPEG_UNAVAILABLE` 中文指引。
- **已通过验收**：
  - `services/video-generation/test/{service,compose}.test.ts`（11/11）与 `apps/desktop/test/{video-settings,bootstrap,electron-entry-port,secret-store,styles}.test.ts`（76/76）全部通过；
  - `pnpm run check:kernel-budget`（K1：4/5 文件、208/500 行，无新增内核改动）与 `pnpm run check:kernel-contract`（K2）通过；
  - `pnpm run build`（含 `video-generation` 4 工具独立启动校验）通过；
  - `node scripts/video-generation-e2e.mjs`（真 Electron + 真发货 `codex-app-server` + 确定性网关 + `EVOWORK_FFMPEG_BIN`）通过：验证 `VIDEO_GEN` 云端生成 → `VIDEO_COMPOSE_V1` 本机 9:16 品牌合成（`render_v1.mp4` + `subtitles_v1.srt` + `storyboard_v1.json`，零确认弹窗、零云端调用、受控 `<video>` 预览）→ `VIDEO_COMPOSE_V2` 改价 ¥0 重渲（`render_v2.mp4` 递增落盘且 `render_v1.mp4` 完好保留，`paidCalls` 始终为 `1`）→ 拒绝零调用、渲染层重载与内核重启零重放。
- **发布边界说明**：已通过 `scripts/build-ffmpeg.mjs` 与 `build/electron-builder.yml`（`extraResources` → `ffmpeg/`）接入随包静态 FFmpeg 分发，`scripts/package.mjs` 前置校验自动核验目标架构二进制存在、执行位、必需编码器/滤镜（`libx264` / `aac` / `ass` / `drawtext` / `scale` / `pad` / `concat` / `overlay` / `amix`）及 110 MB 预算上限；正式发版前需按目标平台（mac-arm64 / mac-x64 / win-x64）执行 `pnpm run prepare:ffmpeg` 并在第三方声明中核对 GPL/LGPL 随包合规条款。

### 13.4 V2 真机 FFmpeg 实测、低配机优化与零配置体验补齐（2026-12-24）

- **随包静态 FFmpeg 与打包接线**：
  - 新增 `scripts/build-ffmpeg.mjs`（支持自动拉取或 `--from` 本地/内网预编译二进制，生成 SHA-256 `manifest.json`）并接入 `build/electron-builder.yml`、`scripts/package-plan.mjs`、`scripts/package.mjs`、`apps/desktop/src/main/{electron-entry.mjs,bootstrap.ts,service-host.ts,video-host.ts}`；
  - 本机已拉取并校验原生 `mac-arm64` 静态 FFmpeg 9.1（压缩 27.3 MB / 解压 63.8 MB，`scripts/package.mjs --dry-run` 四项打包前置校验全绿）。
- **低配办公电脑防卡顿优化**：
  - `services/video-generation/src/compose.ts` 采用 `-preset veryfast -crf 21`、按核心数自动保留至少 1 个空闲核心的 `-threads` 上限（`recommendedFfmpegThreads`，1–4 线程）、`os.setPriority(pid, 10)` 低调度优先级；
  - `services/video-generation/src/index.ts` 新增本机合成全局串行队列（同一时间最多 1 个 FFmpeg 进程），避免多路压片拖垮低配 8GB 内存办公本；
  - 修复视觉验收发现的两项排版细节：角落品牌水印仅叠加在正片片段（避免品牌尾板出现双 Logo），ASS 字幕挂载 `:fontsdir` 并优先使用随包静态 Regular 字体 `NotoSansSC-Regular.ttf`。
- **真机 FFmpeg 压片与视觉抽帧验收**：
  - 使用随包 `build/ffmpeg/mac-arm64/ffmpeg` 与 V0 真实 Seedance MP4 样本 + 品牌 Logo/二维码 + `.evowork/brand-vi.json` 实测双镜拼接 + 3 秒企业品牌尾板（总长 11 秒）：
    - **16:9 1080p**：耗时 **851 ms**，输出 `970 KB` MP4 + `11 KB` `poster.jpg`；
    - **9:16 1080p**：耗时 **795 ms**，输出 `946 KB` MP4 + `24 KB` `poster.jpg`；
  - 人工视觉检查 16:9 与 9:16 的中文字幕帧及品牌尾板帧：中文显示清晰锐利无乱码，9:16 竖屏字幕安全区避开底部交互区，尾板 Logo / 品牌名 / Slogan / 绿色 CTA 按钮 / 二维码居中均衡，无重复水印。
- **非技术用户零配置体验补齐**：
  - 设置页新增「企业品牌包装（VI）」可视化表单（`getVideoBrandVi` / `saveVideoBrandVi` IPC，读写工作区 `.evowork/brand-vi.json`，无需手写 JSON，永不上传云端）；
  - 云端下载与本机合成后自动尽力抽取 `poster_v<n>.jpg` 封面图并经受控 `mediaHost` 签发不透明 `posterUrl`，直接挂载到 `VideoOperationCard` 的 `<video poster=...>`；
  - 全套 8 组 103 条单测、`pnpm run build`、K1/K2 护栏与真 Electron + 真内核 E2E（含品牌 VI IPC 与 `posterUrl` 校验）全部通过。

### 13.5 V2.5 受控商业中文旁白配音（TTS）+ 句级字幕对齐 + BGM 自动闪避（2026-12-24）

- **已落地模块**：
  - **网关受控 TTS 适配**（`services/gateway/src/tts.ts` + `server.ts` / `main.ts`）：新增 `GET /v1/evowork/tts-voices` 与 `POST /v1/evowork/tts-synthesize`，同时支持**火山豆包语音 v1（HTTP `openspeech.bytedance.com/api/v1/tts`）**、**火山豆包 v3（Seed-TTS 2.0 `unidirectional`）**及 **OpenAI 兼容 `/audio/speech`** 三种协议；严格 HTTPS 与私网 SSRF 校验，密钥与路由封装在网关内（K4），仅发送待播报台词（K6）。
  - **分句合成、无 `ffprobe` 真实时长探测与毫秒对齐字幕**（`services/video-generation/src/voiceover.ts` + `index.ts`）：
    - `splitVoiceoverScript` 按中英文标点及字幕行宽切分广告脚本；
    - `synthesizeVoiceover` 每次调用前逐次弹窗确认音色与字数（拒绝零出网），逐句合成并通过上游 `addition.duration` 或随包 FFmpeg 自身 `Duration:` 探测真实时长，经 `buildVoiceoverConcatArgs` 拼接为 48kHz 立体声 `voiceover_v<n>.m4a`（带可配句间气口 `pauseMs`），同步落盘毫秒对齐的 `subtitles_v<n>.srt`、`voiceover_v<n>.json` 与同任务隔离的 `voiceoverRef`；
    - 改旁白文案时只需重跑低成本 TTS + ¥0 本机 `composeLocal`，不动昂贵云端视频镜头。
  - **FFmpeg 三轨混音与 BGM 自动闪避（ducking）**（`services/video-generation/src/compose.ts`）：
    - 当同时传入旁白与 BGM 且启用 `bgmDucking`（默认开启）时，使用 `asplit` + `sidechaincompress=threshold=0.02:ratio=6:attack=80:release=450` 在旁白发声时自动压低 BGM、停顿与品牌尾板自动回升，原片环境音自动压低至 `clipAudioVolume=0.35`，末端经 `amix` + `alimiter=limit=0.95` 防爆音；
    - `composeLocal` 传入 `voiceoverRef` 且未手工指定 `subtitles` 时自动继承对齐字幕。
  - **MCP、技能与桌面设置页接线**：
    - `plugins/connectors/video-generation/server.mjs` 新增第 5 个受控工具 `video_voiceover_synthesize`，扩展 `video_compose_local` 参数（`voiceoverRef` / `voiceoverPath` / `voiceoverOffsetSec` / `clipAudioVolume` / `bgmDucking`），`scripts/build.mjs` 独立启动校验同步验证全部 5 个工具；
    - `apps/desktop/src/main/video-host.ts` 与 `apps/desktop/src/renderer/components/video-settings.tsx` 新增「商业旁白配音（TTS）」配置表单与加密密钥库存储（`VIDEO_TTS_API_KEY`）。
- **已通过验收**：
  - 10 组 / 111 条单元测试（含 `services/gateway/test/tts.test.ts`、`services/video-generation/test/voiceover.test.ts`、`apps/desktop/test/video-settings.test.tsx`）全绿；
  - **真机静态 FFmpeg 9.1 三轨混音与 BGM 自动闪避实测**：双句音频拼接实测 `1800ms + 250ms + 2100ms = 4150ms` 精确对齐，叠加 `sidechaincompress` BGM 自动闪避 + 9:16 1080p 双镜拼接 + 对齐中文字幕 + 品牌尾板全流程耗时 **799 ms**（成片 `927 KB`，总长 `11.13s`）；
  - `pnpm run build`（含 5 工具独立 MCP 校验）、K1/K2 护栏与真 Electron + 真内核 E2E（`ttsCalls=2`、`voiceover_v1.m4a`、`subtitles_v1.srt` 及全链路恢复）全部通过。

### 13.6 桌面端「视频工作室」（方案 B：侧栏独立一级视图，2026-12-24）

- **产品入口与定位**：采用方案 B，在桌面端左侧主导航（`apps/desktop/src/renderer/views/sidebar.tsx`）新增与「资料库 / 自动化 / 插件」并列的一级入口 **「视频工作室」**（`id: 'video-studio'`、`icon: 'video'`），与对话区解耦，方便市场/品牌/运营人员在可视化分镜画布中管理多条广告片项目；原有对话流内的自然语言视频生成与审批闭环保持完全兼容。
- **已落地模块**：
  - **受控 IPC 与主进程工作室服务**（`apps/desktop/src/shared/ipc.ts`、`apps/desktop/src/preload/index.ts`、`apps/desktop/src/main/{video-host.ts,service-host.ts,renderer-bridge.ts}`）：
    - 新增 8 个预加载白名单动作：`listVideoStudioProjects` / `saveVideoStudioProject` / `deleteVideoStudioProject`（持久化于本机 SQLite `app_meta` 的 `video.studio.projects`，单项目以 `studio_<uuid>` 作为 `thread_id` 无缝复用 `video_operation` 账本、并发闸门与崩溃恢复）；
    - `importVideoStudioAsset`：校验 PNG/JPG/WebP（≤10 MB）与 MP3/M4A/WAV/AAC（≤25 MB），落盘至 `<workspace>/artifacts/videos/studio-assets/`，经受控 `mediaHost` 签发回环预览地址，并为图片登记受控 `referenceRef`（`vimg_*`）；
    - `studioGenerateShot` & `studioSynthesizeVoiceover`：主进程强校验 `confirmed === true`（未确认硬拦截且零付费调用），复用 `services/video-generation` 既有状态机、额度、并发上限与 SQLite 账本；
    - `studioComposeLocal`：¥0 调用随包本机 FFmpeg 合成 `16:9` / `9:16` 成片，输出递增版本 `render_v<n>.mp4` + `poster_v<n>.jpg`；
    - `studioOptimizeScript`：通过本机网关 `/responses` SSE 调用用户已配置的对话模型，返回结构化 `{ badge, optimizedScript, notes }`，支持原稿/优化稿对照预览、采纳、一键撤销与按目标镜头数均匀拆解到分镜卡片。
  - **可视化 4 步制片工作台**（`apps/desktop/src/renderer/views/video-studio.tsx` + `apps/desktop/src/renderer/styles/app.css`）：
    - 顶部多项目切换条 + `16:9 / 9:16` 一键切换 + `一键本地合成（¥0）`；
    - 左侧大画幅预览舞台（支持 `<video>` 真实成片播放、参考图预览、字幕条实时叠加与品牌尾板实时预览）+ 可拖拽/箭头排序的分镜胶片轨（支持勾选参与合成）；
    - 右侧 4 步检查器：**`1. 脚本`**（写作、AI 优化脚本与 1 键拆解分镜）→ **`2. 镜头`**（提示词、时长、原生音效开关、**本地产品图上传最多 4 张**与 K6 弹窗确认直调 Seedance）→ **`3. 旁白字幕`**（商业 TTS 音色/语速配置、K6 弹窗确认合成、逐句字幕编辑、本地 BGM 上传与自动闪避开关）→ **`4. 品牌尾板`**（本地 Logo/二维码上传、品牌名/Slogan/CTA 写入 `.evowork/brand-vi.json` 并支持 ¥0 重渲，品牌素材永不上传云端）；
    - 全部样式采用设计系统语义 token，通过 `@evowork/no-style-literals` 与 `styles.test.ts` 33/33 校验。
- **已通过验收**：
  - `apps/desktop/test/video-studio.test.tsx`（AI 优化脚本采纳与 3 镜拆解、本地 PNG 上传、K6 取消零调用与确认直调 Seedance、¥0 本地合成）+ 10 组单测全绿；
  - `pnpm run check:kernel-budget`（K1：4/5 文件、208/500 行，无新增内核补丁）与 `pnpm run check:kernel-contract`（K2）全绿；
  - `pnpm run build` 全仓构建与 `node scripts/video-generation-e2e.mjs` 真 Electron + 真发货 `codex-app-server` E2E 全绿（覆盖 `studioProject`、`studioUpload`、`studioRefImageCount=1`、`studioUnconfirmedBlocked`、`studioDirectGenerate`、`studioLocalCompose`、`studioSidebarView` 真实点击渲染）。
- **尚未验收（后续迭代）**：纯本地软件/图文程序化推广片模板（V3）、公有云/私有化对象存储持久化临时图床联调（当后续接入强制要求公网 URL 的厂商时启用）、以及 Windows/Linux 真机与正式签名包验收。

### 13.7 多视频模型配置、按原任务路由与在途保护（2026-12-24）

- **配置与密钥槽位升级**：`meta['video.settings']` 从单模型升级为多条目 `profiles`（`id / name / provider / upstreamModel / baseUrl / keyEnv`）与 `defaultModelId`，自动兼容并迁移旧单配置；独立模型使用 `EVOWORK_VIDEO_KEY_<n>` 存入 `safeStorage`，`ark-seedance` 可显式复用 `ARK_API_KEY` 或既有 `ARK_VIDEO_API_KEY`。设置页提供「已配置的视频模型」列表，支持新增、编辑、删除、单模型目录测试与无重启切换默认模型（`upsertVideoModel` / `deleteVideoModel` / `verifyVideoConnection({ modelId })`）。
- **异步操作按原任务路由与在途保护**：
  - `services/video-generation` 在 `poll` / `download` / `cancelRemote` 时透传记录在 `video_operation` 中的 `{ model, baseUrl }`，网关 `services/gateway/src/videos.ts` 通过 `EVOWORK_VIDEO_MODELS` 与查询参数 `?modelId=...&baseUrl=...` 将轮询、流式下载与取消严格路由回创建该任务的原端点与原密钥，避免切换配置或重启恢复后向新上游查询旧 `providerTaskId`；
  - `services/video-generation` 暴露 `busy(modelId?)`，`video-host.ts` 在存在在途任务时拦截关闭 AI 视频以及修改/删除对应在途模型的端点或密钥；切换默认模型到其他已配置条目无需重启网关且不误杀在途任务。
- **视频工作室按项目选模型**：`VideoStudioView` 支持从已配置视频模型列表中选择当前项目使用的视频模型（持久化于 `VideoStudioProjectView.modelId`），确认弹窗与费用授权按所选模型的 `id` 与 `baseUrl` 精确校验。
