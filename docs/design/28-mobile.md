# 28 · 手机端（iOS & Android）设计

> 状态：**v0.2（2026-12-23，M-Q1–M-Q10 已全部确认并回写总纲 v0.17：D9/K6、D13 与 §10.1.13）。尚未实现，可启动 M0 技术尖刺。**
> 更新日期：2026-12-23
> 交互原型：[mobile-prototype/prototype.canvas.tsx](mobile-prototype/prototype.canvas.tsx)（[说明](mobile-prototype/README.md)）
> 关联文档：[01 UI 设计系统](01-ui-design-system.md) · [02 信息架构](02-information-architecture.md) · [03 首页与输入区](03-home-and-composer.md) · [04 任务工作台](04-task-workspace.md) · [05 插件](05-experts-skills-connectors.md) · [07 自动化](07-automations.md) · [08 产物与文档解析](08-artifacts-and-ingest.md) · [10 安全与权限 UX](10-security-permissions-ux.md) · [11 账号与模型](11-account-and-models.md) · [14 语音输入](14-voice-input.md) · [16 OCR 与检索](16-ocr-and-library-search.md) · [18 公有云与企业私有化](18-enterprise-private-deployment.md) · [19 文件生命周期](19-file-lifecycle.md) · [26 敏感信息保护](26-sensitive-data-protection.md) · [总纲](../evowork-on-codex-design.md)

---

## 0. 一句话结论

EvoWork 手机端（同时覆盖 **iOS** 与 **Android**）定位为**桌面端的远程遥控器与单据采集入口**：在手机上发起任务、拍照/选图填表、批准或拒绝高风险操作、查看只读预览与收件箱；**手机端不执行 Agent、不保存任务文件与原图副本**。

为在不破坏总纲 **K6（本地优先、云端不落内容）** 与 **D10（数据归属执行机器而非账号）** 的前提下支持外出移动场景，手机与电脑通过**可公有云/企业自托管的端到端加密（E2EE）WebSocket 中继**通信，中继只做身份路由与密文转发；客户端采用 **React Native + Expo（Prebuild / Development Build）**，复用仓库 TypeScript 协议与校验代码，强原生能力（扫单找边、受限相册、安全密钥存储、系统推送）按 iOS 与 Android（含无 GMS 国产机型）分别适配。

决策清单见 §13（`M-Q1–M-Q10`），K6 / D9 回写草案见 §9，现有代码前置缺口见 §10，分阶段计划见 §12。

---

## 1. 目标与非目标

### 1.1 目标

- **双端覆盖**：同时支持 **iPhone（iOS 16+）** 与 **Android（Android 10+ / API 29+，不强依赖 Google Play Services）**。
- **核心遥控闭环（Phase 1）**：在手机上向指定在线电脑发起任务、查看所有绑定设备的任务列表、进入任务详情跟进进度、审批高风险操作（仅「拒绝 / 允许本次」）、追问或停止执行、处理收件箱事件、管理自动化开关与查看用量。
- **拍照填表与只读预览（Phase 2）**：原生扫单连拍/受限相册选图（去 GPS EXIF、不入系统相册）、选择技能自带的表单模板、按当前模型与组织策略透明分流识别（读图 / 本地 OCR / `blockImages` 拦截）、逐项核对并定位原图区域、经确认后由电脑写入目标文件或连接器；支持产物按需只读预览与链接转发。
- **严守既有架构原则**：
  - 不修改 Codex 内核（K1）；
  - 云端不存储对话正文、照片、表单内容与产物文件（K6 / D9）；
  - 任务与产物继续归属具体执行电脑，不做云端同步盘（D10）。

### 1.2 非目标（第一版不做）

以下能力与原型确认的边界一致，在手机端不实现，必要入口仅提示「请在电脑上操作」：

- **本地执行与离线代跑**：手机不跑 Agent，电脑离线时禁止发起新任务，不做云端静默排队。
- **文件持久化与编辑**：手机不缓存产物原文件、不写入系统相册、不提供文档编辑器。
- **宽松权限档**：手机端不提供「完全访问 / 始终允许」，高风险操作一律显式逐次审批。
- **重桌面配置能力**：资料库浏览、插件安装与信任审计、智能体编排、自动化规则新建/编辑、项目管理、电脑操控（Computer Use）。
- **无账号纯本地直连（Q30=A）**：首版要求手机与电脑登录同一公有云或企业私有部署账号；纯本地局域网扫码直连留待后续版本（见 M-Q3）。
- **多人协作与中心记忆**：[18 §1.3](18-enterprise-private-deployment.md) 规划的企业中心记忆查看/编辑与群组任务协作独立演进，不与本方案的“个人桌面遥控器”底座强耦合；双方复用同一移动 App 壳与身份登录体系。

---

## 2. 总体架构与连接通道（M-D1）

### 2.1 分层架构图

```mermaid
flowchart TB
  subgraph Phone["手机端（iOS / Android · RN + Expo）"]
    UI["10 屏 UI & 状态机"]
    Native["原生桥接：扫单 / 受限相册 / Keychain·Keystore / 听写"]
    CryptoM["E2EE 会话层（X25519 + AEAD）"]
    TransM["传输适配层（Relay WS / 预留 LAN WS）"]
    UI --> Native
    UI --> CryptoM
    CryptoM --> TransM
  end

  subgraph Control["云端或企业自托管控制面"]
    Identity["services/identity（账号 / SSO / 设备注册与吊销）"]
    Relay["services/relay（无状态 E2EE 密文转发，不落内容）"]
    Push["推送网关（APNs / FCM / 国内厂商，仅发标题）"]
  end

  subgraph Desktop["员工电脑（桌面宿主）"]
    TransD["传输适配层（Relay WS 长连）"]
    CryptoD["E2EE 会话层 & 公钥白名单"]
    Host["Desktop Service Host（审批路由 / 表单校验 / 预览渲染）"]
    Kernel["Codex app-server 内核"]
    Local["本机文件 / sqlite / OCR / 技能"]
    TransD --> CryptoD --> Host
    Host --> Kernel
    Host --> Local
  end

  Phone -. "PKCE / OIDC 登录 & 设备表" .-> Identity
  Desktop -. "设备注册 & 策略包" .-> Identity
  TransM <== "TLS + E2EE 密文帧" ==> Relay <== "TLS + E2EE 密文帧" ==> TransD
  Host -. "脱敏事件触发（无正文/文件名）" .-> Push -. "系统通知" .-> Phone
```

### 2.2 为什么选「可自托管 E2EE 中继」而不是「纯局域网直连」

| 维度 | 仅局域网直连 | 可自托管 E2EE 中继（推荐，M-Q1） |
| --- | --- | --- |
| 离开工位/出差场景（拍发票、外勤审批） | 不可用 | 完整可用 |
| 公司办公 Wi-Fi（常开 AP 隔离 / 多 VLAN） | 经常连不上 | 不受限制 |
| K6 本地优先 / 云端零内容 | 满足 | **满足**：两端配对交换公钥，中继只见密文与路由 ID，不落盘、不可解密 |
| 企业私有化 / 内网部署（18） | 局域网可用 | **同一份 `services/relay` 随企业部署跑在内网**，无公网依赖 |
| 电脑离线时的语义 | 不可连接 | 同样不可执行，中继**不缓存任务队列**，与原型一致 |

### 2.3 加密信封与传输抽象

- **传输层与业务层解耦**：业务层只面向 `MobileTransport` 接口（发送/接收已加密信封），Phase 1 实现 `RelayWebSocketTransport`；未来给 Q30=A 或同网大文件加速补 `LanWebSocketTransport` 时，上层协议与 UI 零改动。
- **加密方案（M-D1）**：
  - 首次配对时手机与桌面各自生成长期 X25519 身份密钥对（私钥存系统 Keychain / Keystore / `safeStorage`），通过桌面一次性二维码核对公钥指纹。
  - 每次建立逻辑会话通过 ephemeral X25519 + HKDF 派生双向会话密钥，载荷用 `AES-256-GCM` 或 `XChaCha20-Poly1305` 加密，帧头携带单调递增序号防重放。
  - 照片分片传输按分片独立认证加密，电脑收齐校验后直接写入该任务的本机附件目录，中继仅透传流式帧、不缓存完整文件。
- **电脑离线与重连行为**：
  - 桌面端常驻维持到 `services/relay` 的低功耗心跳；设备离线时中继仅通知手机「设备离线 + 最后在线时间」。
  - 手机本地只保留极轻量只读索引（最近任务标题、状态、设备名、时间戳，不含对话正文和产物文件），电脑重连后自动拉取最新快照补齐。

---

## 3. 跨端技术选型与 iOS / Android 平台对照（M-D2）

### 3.1 技术栈选择：React Native + Expo（Prebuild / Development Build）

- **单仓同栈复用**：EvoWork 现为 `pnpm + TypeScript 5.9 + React 19` monorepo，在 `apps/mobile` 新增移动端工程，可直接复用 `packages/protocol`、`packages/account`、E2EE 协议实现、表单本地校验器及 `packages/tokens` 语义色板，避免双端原生或 Dart 技术栈带来的协议双写成本。
- **必须走 Prebuild（Continuous Native Generation）**：不依赖 Expo Go，直接生成并托管原生工程配置，确保可自由接入 iOS `VisionKit`、Android 无 GMS 离线扫单、系统推送 SDK 与企业内网签名打包。

### 3.2 iOS 与 Android 平台能力对照表

| 能力 | iPhone（iOS 16+） | Android（Android 10+ / API 29+） | 共同约束 |
| --- | --- | --- | --- |
| **文档/票据扫单** | `VisionKit`（`VNDocumentCameraViewController`）：原生找边、透视矫正、增强对比度、多页连拍 | **禁止强绑 GMS**：默认内置无 GMS 依赖的离线边缘检测与透视矫正（如轻量 OpenCV / 自研原生扫描模块）；海外有 GMS 机型可按需评估 ML Kit 适配 | 普通照片模式保持原样；照片绝不写入系统相册 |
| **相册选图** | `PHPickerViewController`（受限选择器，不申请完整相册权限） | Android 系统 `Photo Picker`（Android 13+ 原生，10–12 走 AndroidX Backport） | 多选上限 9 张；保留选中顺序；发送前剥离 GPS 等 EXIF，仅保留拍摄时间 |
| **零文件留存** | 写入 `NSTemporaryDirectory()` 并标记 `NSURLIsExcludedFromBackupKey`；上传完成/取消/退后台超期即删 | 写入 `context.cacheDir`（排除 Auto Backup）；上传完成/取消/超期即删 | 禁用系统相册导出与「保存到文件」；产物仅内存/临时渲染预览 |
| **密钥与凭据存储** | Keychain（`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`，不同步 iCloud Keychain） | Android Keystore（硬件支持优先，禁止云备份） | 保存 OAuth refresh token 与每台配对电脑的 E2EE 密钥 |
| **语音输入（首期）** | 系统输入法听写 / `SFSpeechRecognizer` | 系统输入法语音 / Android `SpeechRecognizer` | 先不阻塞在桌面 [14 语音输入](14-voice-input.md) 的独立 ASR 决策上，后续可统一切换 |
| **后台系统推送** | APNs（必须） | 海外走 FCM；**国内机型接国产厂商推送（华为/小米/OPPO/vivo 等）**；完全断网内网部署关闭公网推送，仅靠前台长连 | 推送 payload **仅含事件类型与标题**，绝不携带对话正文、命令详情或文件名 |
| **安全区与交互** | Safe Area、右侧滑返回、底部 Home Indicator 避让、深浅色跟随系统 | 全面屏手势导航（Edge-to-Edge）、系统返回键逐层关闭、深浅色跟随系统 | 与 [01 UI 设计系统](01-ui-design-system.md) 对齐语义色，不硬编码主题色 |

---

## 4. 登录、配对与信任边界（M-D3）

### 4.1 双层绑定模型

1. **第一层：账号与设备注册（复用 `services/identity`）**
   - 手机端走与桌面一致的 PKCE / OIDC 登录流程（公有云邮箱账号或企业 SSO，连接用户所选的部署地址，对齐 [18 §1.4](18-enterprise-private-deployment.md)）。
   - 登录成功后向 `services/identity` 注册为 `device_kind = "mobile"` 的独立设备，颁发独立 refresh token。
   - 桌面「设备中心」和 WEB 账号页可按 **Q40** 单独「吊销登录」某部手机，不影响电脑自身登录态。
2. **第二层：手机 ↔ 电脑 E2EE 密钥配对**
   - 手机首次连接某台在线电脑前，需在桌面端打开「绑定手机」生成**一次性配对二维码**（有效期 120 秒，包含 `desktop_device_id`、桌面长期公钥指纹、一次性 `pairing_nonce`）。
   - 手机扫码后，双方经中继完成密钥交换并在桌面端提示确认「允许 `<手机名称>` 远程控制本机」；确认后桌面端将该手机公钥写入本机受信任列表。
   - **安全保证**：即使云端中继被攻破，攻击者没有桌面认可的手机私钥，既解不开密文，也无法伪造「允许本次」审批响应。

### 4.2 多设备与撤权联动

- 一部手机可配对同一账号下的多台电脑（如 `MacBook-Pro-J`、`Windows-Office`），在首页顶部与「我的 · 设备」中切换。
- 当管理员执行离职回收，或用户在桌面/WEB 吊销某部手机时：
  1. `services/identity` 作废该手机 refresh token，并主动通知 `services/relay` 断开其 WebSocket 连接；
  2. 桌面端收到设备吊销事件后，立即从本地配对白名单移除该手机公钥，拒绝后续任何会话恢复。

### 4.3 无账号纯本地模式（Q30=A）的边界

- 首版**不支持**未登录桌面端与手机配对，在手机登录页明确说明「需与电脑登录同一 EvoWork 账号或企业服务」。
- 后续若需覆盖 Q30=A，可通过 §2.3 预留的 `LanWebSocketTransport` 增加「局域网扫码直连」，无需改动 E2EE 与业务协议。

---

## 5. 信息架构、十屏规格与异常状态机

### 5.1 底部 4 Tab 与 10 屏映射（对齐原型）

| 底部 Tab | 页面（原型 `Screen`） | 核心职责 | 对应桌面设计 |
| --- | --- | --- | --- |
| **首页** | `home` 首页 · 新任务 | 选择执行设备、输入/语音发起任务、默认「不使用项目」与「请求批准」、`+` 调起拍照/相册/文件 | [03](03-home-and-composer.md) · [14](14-voice-input.md) |
| （首页流程） | `capture` 拍照 | 文档/票据/名片/普通照片四模式、连拍多页、不写入系统相册 | 手机端新增 · 沿用 [16 §5.3](16-ocr-and-library-search.md) |
| （首页流程） | `album` 相册 | 受限相册多选（最多 9 张）、按选序识别、移除 GPS EXIF | 手机端新增 |
| （首页流程） | `confirm` 确认照片 · 选表单 | 裁剪/旋转/补拍、选技能表单或作为附件、明示 3 种识别路径、可选「加入资料库」（默认不选） | [03 §8](03-home-and-composer.md) · [15](15-ai-image-generation.md) · [16](16-ocr-and-library-search.md) · [26](26-sensitive-data-protection.md) |
| （首页流程） | `form` 识别结果 · 填表 | 展示字段来源（识别/推断/需核对/需填写）、点「原图」看对应框、本地校验、确认后触发电脑写文件审批 | [10](10-security-permissions-ux.md) · [16 §5.3](16-ocr-and-library-search.md) |
| **任务** | `tasks` 任务列表 | 跨设备汇总，排序「待你确认 → 执行中 → 最近活动」，筛选「全部/执行中/待确认/已完成」 | [02 §4.3](02-information-architecture.md) · [04](04-task-workspace.md) |
| （任务详情） | `task` 任务详情 · 审批 | 折叠工具调用摘要、底部固定审批卡（仅「拒绝 / 允许本次」）、追问或停止执行、查看产物卡片 | [04](04-task-workspace.md) · [10](10-security-permissions-ux.md) · [22](22-next-actions.md) |
| （产物预览） | `artifact` 产物预览 | 电脑实时生成只读预览、不存本地、转发仅生成分享链接、「在电脑上打开」「让它修改…」 | [08](08-artifacts-and-ingest.md) · [19](19-file-lifecycle.md) |
| **收件箱** | `inbox` 收件箱 | 集中处理待确认、完成/失败、自动化暂停、预算耗尽、触发跳过，支持卡片直达操作 | [02 §5.1](02-information-architecture.md) · [07](07-automations.md) |
| **我的** | `me` 我的 · 设备 | 账号信息、执行设备在线态与绑定自动化数、自动化暂停/恢复开关、本月用量只读 | [02 §5.2](02-information-architecture.md) · [07](07-automations.md) · [11](11-account-and-models.md) |

### 5.2 原型未展开的关键异常与边界状态（开发前必补齐）

1. **电脑离线 / 休眠 / 弱网断连**
   - 首页选中设备离线时：禁用发送与拍照填表按钮，顶部条明示「`MacBook-Pro-J` 离线 · 上次在线 XX 分钟前」，提供「切换设备」。
   - 任务执行中电脑断连：时间线顶部显示「与电脑断开连接，正在重连…」，禁用追问与审批按钮；重连后拉取当前回合最新状态，不盲目重发上一次操作。
   - **审批超时与失效（对应 `F14`）**：内核审批为阻塞式 `server→client request`。若电脑侧已超时、任务已中断、或用户在电脑上已点过审批，桌面立即下发 `approval.resolved`，手机端审批卡即时收起并显示「已在电脑上处理」或「请求已过期」。
2. **双端并发操作收敛**
   - 审批响应必须携带唯一 `approval_request_id` 与幂等键；桌面宿主只接受第一个有效决策，后续重复提交返回幂等结果并同步终态。
   - 桌面与手机同时对同一任务发追问时，按桌面内核现有队列语义（`README F12` / 排队）串行化并在两端同步显示。
3. **19 类 `ThreadItem`（`F13`）与多代理子代理（`F27`）的手机降级呈现**
   - 手机端不完整渲染长 diff、大段终端输出和工具原始 JSON：将连续的工具类 Item（`CommandExecution`、`FileChange`、`McpToolCall`、`WebSearch` 等）按回合折叠为一行摘要（如「读取 3 个文件 · 运行 1 条命令」），点击展开只读简版明细。
   - `SubAgentActivity` / 子代理时间线严格遵循 **F27** 设为只读，底部明确提示「子代理仅查看，追问请返回主任务」。
   - 电脑操控（`cua_repl`）相关操作在手机端只展示摘要与审批卡，不尝试回传实时远程桌面控制。
4. **权限拒绝与空态**
   - 首次点拍照前先展示应用内用途说明，再触发系统相机权限；被拒绝后入口切换为「去系统设置开启」，不反复弹系统框。
   - 未绑定任何电脑时，首页与任务页展示「绑定你的电脑」空态引导（含桌面端打开二维码的路径说明）。
   - 相册多选（最多 9 张）与连拍多页：确认页支持横向滑动预览、单张裁剪/旋转、删除、长按重排（重排顺序即识别与填表顺序）。
5. **产物只读预览降级**
   - 桌面端按产物类型生成适配手机宽度的只读预览：表格类（`.xlsx`/`.csv`）返回分页结构化行列（首屏默认前 50 行，按需翻页）；文档/PPT/PDF 返回桌面离线渲染的压缩页图流（复现 [19](19-file-lifecycle.md) 离线版式预览能力）；文本/Markdown 返回受限分页文本。
   - 预览数据仅存内存缓存，退出预览页或 App 退后台超 5 分钟后自动释放。

---

## 6. 拍照填表与技能表单协议（M-D4）

### 6.1 已确认原则（2026-12-20）

1. **表单模板是技能（Skill）的一部分（M-Q4，已确认）**：企业通过插件中心分发「差旅报销单」「访客登记」「供应商名片入库」等技能，手机端不另做表单管理后台。
2. **照片沿用现有敏感数据保护（M-Q5，已确认，对齐 [26 SD-Q12](26-sensitive-data-protection.md)）**：不新增像素级脱敏扫描；识别分流规则完全透明：
   - **可读图 + 未开启 `blockImages`**：照片传至执行电脑存为任务附件后原样发给读图模型，确认页明示「敏感数据保护不检查图片内容，身份证号、银行卡号不会被替换」。
   - **当前模型不支持读图**：自动改用电脑本地 OCR（[16](16-ocr-and-library-search.md)）提取文字后再交给模型填表，确认页明示手写与印章可能标为「需核对」。
   - **组织开启 `blockImages`（拦截含图片请求）**：强制改用电脑本地 OCR，原图不离开电脑，识别出的文字经现有敏感信息保护规则替换后再发给模型。

### 6.2 技能表单声明扩展（草案）

在技能包中新增可选声明文件（如 `forms/*.form.json`，需在 [05](05-experts-skills-connectors.md) 与 [13](13-plugin-hub.md) 评审确认），包含四部分：

```json
{
  "id": "travel-expense-v1",
  "title": "差旅报销单",
  "skillId": "finance-reimbursement-helper",
  "fields": [
    { "key": "invoice_date", "label": "开票日期", "type": "date", "required": true, "allowInfer": false },
    { "key": "seller", "label": "销售方", "type": "string", "required": true, "allowInfer": false },
    { "key": "invoice_no", "label": "发票号码", "type": "string", "required": true, "allowInfer": false, "monospace": true },
    { "key": "amount_excl_tax", "label": "金额（不含税）", "type": "decimal", "required": false, "allowInfer": false },
    { "key": "tax_amount", "label": "税额", "type": "decimal", "required": false, "allowInfer": false },
    { "key": "total_amount", "label": "价税合计", "type": "decimal", "required": true, "allowInfer": false },
    { "key": "category", "label": "费用类别", "type": "enum", "options": ["住宿费", "交通费", "餐饮费"], "required": false, "allowInfer": true },
    { "key": "reason", "label": "出差事由", "type": "string", "required": true, "allowInfer": false }
  ],
  "validations": [
    { "id": "sum-check", "expr": "amount_excl_tax + tax_amount == total_amount", "message": "金额 + 税额 必须等于价税合计" },
    { "id": "date-window", "expr": "days_since(invoice_date) <= 90", "message": "开票日期需在 90 天内" }
  ],
  "target": {
    "kind": "spreadsheet_append",
    "path": "~/财务/报销台账.xlsx",
    "sheet": "明细"
  }
}
```

### 6.3 核对、原图定位与提交闭环

- **字段来源四态**：`extracted`（识别）/ `inferred`（推断，仅 `allowInfer: true` 允许）/ `needs_review`（需核对，置信度低于阈值）/ `missing`（需要你填写，图里没有的必填项留空，禁止模型编造）。
- **原图区域定位（bbox）**：本地 OCR 路径天然返回行/词归一化坐标 `[x, y, w, h]`；读图模型路径下，桌面先做一次轻量本地 OCR 框对齐或要求模型输出归一化坐标，手机点字段旁「原图」时仅向桌面请求该裁剪区域小图（不下载原图）。
- **确定性本地校验**：校验表达式在电脑侧确定性执行（同步可在手机预览），结果以独立状态条展示，不混入模型文本回答。
- **提交闸门与写文件审批**：存在任一 `needs_review` 或必填项为空或硬校验失败时，禁用「确认并写入」按钮；提交后由桌面发起标准的写文件/连接器调用审批，在手机端弹出「需要你确认：写入文件」审批卡（仅「取消 / 允许本次」）。

---

## 7. 手机 ↔ 桌面通信协议契约（草案）

建议在 `packages/protocol` 下新增 `mobile` 命名空间，手机与桌面所有消息均走 E2EE 信封内的 JSON-RPC / 类型化帧：

| 域 | 方法 / 事件 | 方向 | 说明 |
| --- | --- | --- | --- |
| **会话与能力** | `mobile.hello` / `desktop.capabilities` | 双向 | 协商协议版本、返回当前模型是否支持读图、租户 `blockImages` 策略、可用表单技能列表、项目只读列表 |
| **任务管理** | `tasks.list` / `tasks.events` | 手机→桌面 / 推送 | 拉取聚合任务快照、订阅状态变更流 |
| **任务执行** | `task.start` / `task.followup` / `task.interrupt` | 手机→桌面 | 发起任务（强制 `approvalPolicy = ask`，禁止 `full-access`）、追加消息、中断回合 |
| **远程审批** | `approval.requested` / `approval.decide` / `approval.resolved` | 双向 | 下发审批摘要（命令/目标路径/目录/风险说明）；回复 `allow_once \| deny`（带幂等键与签名）；同步终态 |
| **照片与填表** | `upload.init` / `upload.chunk` / `form.extract` / `form.crop` / `form.submit` | 手机→桌面 | 加密分片传图（支持断点重试、带 `addToLibrary` 默认 `false`）、触发识别、按需拉取原图字段裁剪区、提交写入 |
| **产物预览** | `artifact.preview` / `artifact.share` / `artifact.openOnDesktop` | 手机→桌面 | 分页拉取只读预览、复用 `services/share` 生成分享链接、在电脑上打开原文件 |
| **收件箱与设备** | `inbox.list` / `inbox.act` / `automation.toggle` / `usage.read` | 手机→桌面 | 拉取事件流、执行快捷动作（追加预算/恢复自动化）、开关自动化、读取用量与预算 |

---

## 8. 推送通知与隐私边界

沿用 [02 §5.1](02-information-architecture.md#51-通知中心铃铛) 的 5 类系统通知（待你确认、任务完成/失败、自动化已自动暂停、触发被跳过、预算耗尽已暂停）：

- **最小暴露原则**：桌面端触发推送时，只向推送网关提交 `{ targetMobileDeviceId, eventType, displayTitle, desktopDeviceId, taskId }`，**严禁携带命令内容、对话正文、文件路径或附件名**。
- **平台落地策略**：
  - **iOS**：通过 APNs 投递。
  - **Android**：海外走 FCM；国内机型采用厂商通道（华为 HMS / 小米 / OPPO / vivo），在 Phase 1 同步申请资质、Phase 1.5 接入；完全断网的企业内网部署关闭公网推送，通过前台长连 + 收件箱未读提示兜底（企业若已部署企微/飞书，可评估仅发无正文跳转卡片）。

---

## 9. K6 出网路径与 D9 / D10 边界登记（2026-12-23 已回写总纲 v0.17）

以下条目已于 2026-12-23 回写至[总纲](../evowork-on-codex-design.md)（D9 的 K6 出网登记、D13 与 §10.1.13）：

| 出网路径 | 触发时机 | 去哪 | 带什么 | 不联网 / 私有部署时 |
| --- | --- | --- | --- | --- |
| **手机 ↔ 桌面 E2EE 中继长连** | 用户在桌面显式绑定至少一部手机后建立（未绑定手机不发起连接） | 公有云：`wss://relay.<evowork-domain>`；企业私有：企业自托管 relay 地址 | 设备认证令牌、路由头、**端到端加密密文帧**（中继不可解密、不落盘） | 未绑定手机不连；企业私有指向内网 relay；断网时桌面照常独立工作，手机显示设备离线 |
| **移动端脱敏推送触发** | 桌面产生需提醒手机的 5 类事件且已绑定手机 | 公有云/企业推送网关 → APNs / FCM / 厂商推送 | 仅 `device_id`、事件类型、脱敏标题（无对话正文、无文件名、无图片） | 完全断网企业部署默认关闭公网推送，仅靠内网 App 前台长连提醒 |

**与 D10 的自洽声明**：引入手机端不改变「数据属于执行电脑而非账号」的原则——任务历史、文件、照片附件、表单写入结果仍只存在于对应电脑的本机存储中；手机仅是经过公钥配对的远程终端，登出或吊销后手机不留存任何用户内容。

---

## 10. 现有代码与模块前置缺口

在启动手机端联调前，桌面端与服务端需补齐以下 5 个明确缺口：

1. **桌面「通知中心」与「设备中心」尚未端到端接通**：[02 §5](02-information-architecture.md#5-通知与设备接通后再暴露) 目前隐藏了入口；需先打通本机 `notification` 表事件投递、`services/identity` 设备列表及状态上报，手机端「收件箱」与「我的 · 设备」才有真实数据源。
2. **中继服务 `services/relay` 尚不存在**：仓内现有 `services/identity` 与 `services/share`，无长连密文中继服务，需新建轻量无状态 `services/relay`（支持与 `identity` 同部署单元启动，便于企业私有交付）。
3. **技能「表单模板」协议与桌面本地校验器未实现**：现有技能体系不含 `forms/*.form.json` schema、本地确定性校验器、表格/连接器追加写入执行器及字段 bbox 裁剪接口。
4. **产物面向手机的只读预览接口缺失**：现有 [19](19-file-lifecycle.md) 面向桌面本机预览，需补充面向手机的表格分页提取、文档分页压缩图渲染与按需流式输出接口（注意对齐 [11 Q41](11-account-and-models.md)：Web 分享页本身仍不渲染办公文件，只读预览仅走 E2EE 通道供已配对手机查看）。
5. **桌面语音输入（[14](14-voice-input.md)）尚为 Draft**：手机端首期不依赖它，直接走 iOS / Android 系统听写能力解耦推进。

---

## 11. 风险与缓解

| # | 风险 | 缓解措施 |
| --- | --- | --- |
| **M-R1** | 国内无 GMS 安卓机无法使用 Google ML Kit 文档扫描 | 明确禁止强依赖 GMS；M0 技术尖刺即在华为/小米等无 GMS 真机验证离线边缘检测与透视矫正方案 |
| **M-R2** | 电脑合盖休眠后无法远程执行，用户误以为手机端卡死 | 中继实时反映在线/离线态；离线时明确禁止发送并展示上次在线时间，文案说明「任务在电脑上执行，需电脑保持开机在线」 |
| **M-R3** | 国内安卓后台杀进程导致收不到审批提醒 | 推送走系统级厂商通道（Phase 1.5）；同时在审批卡设计合理的超时与电脑端并存机制，避免单端漏看 |
| **M-R4** | 手机端误将单据照片或产物写入系统相册/云备份，违反「不保存文件」承诺 | 原生层强制走私有临时目录 + 禁止系统备份标记；发布验收加入 iOS 相册/iCloud 备份与 Android 媒体库扫描检查项 |
| **M-R5** | 读图模型幻觉编造必填字段或原图定位不准 | 必填项在图中不存在时必须标 `missing` 留空；金额/日期等关键逻辑由桌面确定性校验规则兜底；存在 `needs_review` 时前端与桌面双端阻断提交 |
| **M-R6** | 应用商店审核与国内合规周期长（Apple 权限说明、国内 ICP/软著、厂商推送审核） | 在 M0/Phase 1 启动初期即并行提交开发者资质、隐私清单与厂商推送申请，不拖到提测前 |

---

## 12. 分阶段实施计划

| 阶段 | 目标与交付物 | 关键退出标准（Exit Criteria） | 预估 |
| --- | --- | --- | --- |
| **M0 技术尖刺** | 验证 `RN + Expo Prebuild` monorepo 接入；跑通 E2EE WebSocket 中继最小原型；真机验证 **iOS VisionKit** + **Android 无 GMS 离线扫单** + **PHPicker / Photo Picker + 去 EXIF**；确认 `M-Q1–M-Q10` 并回写总纲 | iPhone 与至少 1 台无 GMS 国产安卓机跑通扫单→去 EXIF→密文传桌面全链路；中继日志确认零明文 | 1.5–2 人周 |
| **Phase 1：远程遥控闭环** | 建 `services/relay` 与 `packages/protocol/mobile`；接通桌面通知/设备中心；实现登录 + 二维码 E2EE 配对；交付 `home`、`tasks`、`task`（含审批卡/中断/折叠过程块）、`inbox`、`me` 6 屏；接入 iOS APNs + 系统语音听写 | iPhone + Android 真机完成「发任务 → 远程批准/拒绝 → 中断 → 开关自动化 → 吊销手机」端到端验收 | 4–5 人周 |
| **Phase 1.5：推送与企业适配** | 接入国内 Android 厂商推送通道；完成企业私有化部署内网 relay 配置与 OIDC SSO 登录联调；补齐离线/休眠/弱网重连压力测试 | 企业内网环境与国产安卓主流机型锁屏审批通知正常触达且 payload 无敏感内容 | 1.5–2 人周 |
| **Phase 2：拍照填表 + 产物预览** | 落地技能表单 schema、桌面本地校验器、字段 bbox 原图裁剪与写入审批；交付 `capture`、`album`、`confirm`（3 种识别路径 + `blockImages`）、`form`、`artifact` 4 屏；上线首批 2 个示例表单技能（差旅报销单、名片入库） | 3 种识别路径（可读图 / 无读图 / `blockImages`）全通过；存在「需核对」或空必填项无法提交；写入报销台账触发标准审批；手机相册与文件 App 零残留 | 4–5 人周 |

---

## 13. 已确认决策（M-Q1–M-Q10）

> 2026-12-23 全部确认（其中 M-Q4、M-Q5 于 2026-12-20 确认），已同步至[总纲 §10.1.13](../evowork-on-codex-design.md)。

| # | 问题 | 状态 | 已确认结论 |
| --- | --- | --- | --- |
| **M-Q1** | 手机如何连接到执行电脑？ | ✅ 已确认（2026-12-23） | **可自托管的 E2EE WebSocket 中继为主**（公有云官方中继 / 企业内网自托管），传输层抽象以预留未来局域网直连。已登记进总纲 K6 / D9 / D13 |
| **M-Q2** | 移动端技术栈选型（需覆盖 iOS + Android）？ | ✅ 已确认（2026-12-23） | **`React Native + Expo（Prebuild / Development Build）`**，复用仓库 TS 协议与校验代码；iOS 用 `VisionKit`，Android 走无 GMS 离线扫单方案 |
| **M-Q3** | 认证配对机制与 Q30=A 无账号本地用户边界？ | ✅ 已确认（2026-12-23） | **`services/identity` 登录 + 桌面一次性二维码 E2EE 公钥配对**双层绑定；首版仅面向登录/企业部署用户，暂不做无账号直连 |
| **M-Q4** | 拍照填表的表单模板由谁定义与分发？ | ✅ 已确认（2026-12-20） | **表单模板是技能的一部分**，声明字段、必填项、校验规则与写入目标，通过插件中心分发，手机端不另做表单管理 |
| **M-Q5** | 照片是否新增图片内容敏感扫描？ | ✅ 已确认（2026-12-20） | **不新增图片像素扫描**，沿用现有敏感数据保护（`SD-Q12`）：开启 `blockImages` 改走本地 OCR + 文本替换；未开启时原样发送并在确认页明示 |
| **M-Q6** | 手机端语音输入首期实现方式？ | ✅ 已确认（2026-12-23） | **首期直接复用 iOS / Android 系统原生听写**，不阻塞在桌面 [14](14-voice-input.md) 独立 ASR 决策上 |
| **M-Q7** | 手机端权限档位上限？ | ✅ 已确认（2026-12-23） | 默认且最高为**「请求批准」**，手机端不提供「完全放行」与「本任务内始终允许」，防止小屏误触放宽权限 |
| **M-Q8** | 国内 Android 后台推送的纳入节奏？ | ✅ 已确认（2026-12-23） | **Phase 1 先上 iOS APNs + 双端前台长连，Phase 1.5 补齐国产厂商推送通道**（资质在 M0 并行申请）；完全断网企业关闭公网推送 |
| **M-Q9** | 首批内置/示范表单技能范围？ | ✅ 已确认（2026-12-23） | Phase 2 随包或经官方 Hub 提供 **2 个**：`差旅报销单`（表格追加写入）+ `供应商名片入库`（验证多类型单据），作为第三方技能样板 |
| **M-Q10** | 首版分发渠道（TestFlight / App Store / 企业内测包）？ | ✅ 已确认（2026-12-23） | Phase 1 先走 **TestFlight + Android 签名 APK / 企业内部分发** 跑通内测，Phase 2 完成隐私清单、软著与备案后提交正式商店 |

---

## 14. 发布验收清单

以下条件全部通过后，手机端方可进入正式发布：

1. §13 的 `M-Q1–M-Q10` 全部书面确认，且 §9 的 K6 / D9 条目已回写总纲。
2. **真机矩阵全通**：至少覆盖 2 台 iPhone（含不同屏幕尺寸）+ 2 台 Android（其中至少 1 台无 GMS 国产机型），覆盖浅色/深色模式、弱网、断网重连与电脑休眠唤醒。
3. **E2EE 与零留存审计通过**：抓包与中继日志确认无明文对话/照片/表单；拍照、选图、产物预览结束后，系统相册、iCloud 备份清单、Android 媒体库与文件管理器均查不到任何单据或产物副本。
4. **安全与权限验收通过**：伪造或重放审批包被桌面拒绝；在桌面或管理端吊销手机后，中继在 5 秒内断开且旧公钥无法重连；开启 `blockImages` 时图片绝不发出，确认页文案与实际路由 100% 一致。
5. **推送脱敏验收通过**：检查 APNs / FCM / 厂商推送实际下发的 payload，确认不含对话正文、命令原文与文件名。
6. **仓库基线守护**：`pnpm run check` 全绿，Codex 内核新增补丁为 0。
