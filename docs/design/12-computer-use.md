# 12 · 电脑操控（Computer Use）设计

> 状态：**实施中：协议、MCP、宿主授权与 UI 已落地；macOS Helper 源码与原生 release 编译已落地，真机与发布验收未完成，`releaseVerified=false`（剩余项见 §17）**
> 日期：2026-09-24
> 适用基线：EvoWork `5fdde4147650b3b146ec8a4a78c1815f89fbad5b`；Codex `ee6814bfa4889fe9b2b3dcc9cc8bdd91effa8ab8`
> 关联文档：[总纲](../evowork-on-codex-design.md) · [服务层](09-service-layer.md) · [安全与权限 UX](10-security-permissions-ux.md) · [插件](05-experts-skills-connectors.md)

## 0. 一句话结论

EvoWork 应沿用 Codex 的分层思路，但不能直接复制或分发未获得开源或再分发授权的 `@oai/sky` 与
`Codex Computer Use.app`（包含它们的 Computer Use 插件声明为 `Proprietary`）：在 **Codex 内核不打补丁** 的前提下，自建一个随产品签名分发的
原生辅助 App，通过名为 `cua_repl` 的本机 stdio MCP server 暴露“读状态 → 按元素操作 →
重新读状态”的闭环；所有系统权限、应用准入、危险动作确认、审计和紧急停止均由 EvoWork
宿主掌控。

首版已确认仅支持 **macOS 14.4+**（CU-Q1=A），工具面覆盖读取应用状态、点击、滚动、拖拽、按键、输入、
粘贴、设置值、选择文本和辅助动作；不做锁屏操控、音频录制、后台监控、录制回放、验证码代做，
也不让 agent 操控 EvoWork 自身的审批界面、密码管理器、任何终端/命令行前端或系统设置。

原生 Helper 与 `cua_repl` MCP server **随 macOS 基础安装包分发，但电脑操控能力默认关闭**
（CU-Q2=A）。首次使用只做本机组件校验和系统权限引导，不临时联网下载执行组件；组件缺失、损坏或
版本不匹配时进入修复流程，不带病启动。

AX 正文与必要截图会作为工具结果**随本机任务历史留存**（CU-Q5=A）。首次在任务中启用电脑操控前，
必须明确告知读取内容、当前模型、数据去向和本机留存；结构化审计仍不得复制这些正文。

---

## 1. 背景、目标与非目标

### 1.1 背景

EvoWork 当前可以通过内核执行命令、修改文件、调用 MCP，并有 browser 连接器，但不能操作
普通桌面应用。例如，无法在 Finder、TextEdit、Numbers 或企业客户端里读取当前窗口并完成点击、
输入、选择和滚动。

“电脑操控”与普通 MCP 连接器的差异是：

1. 它读取屏幕与辅助功能树，天然可能接触任务无关的敏感内容。
2. 它的动作发生在用户真实桌面，会产生不可逆或对外部世界有影响的结果。
3. macOS 的辅助功能和屏幕录制权限绑定到签名后的原生可执行文件，不能靠纯 JavaScript 完整解决。
4. UI 元素随界面变化会失效，必须把每次操作与刚获取的界面状态绑定，不能长期复用坐标或元素 id。

### 1.2 目标

- 用自然语言操作用户明确允许的本机桌面应用。
- 优先依据辅助功能树定位元素，必要时使用截图与相对窗口坐标兜底。
- 每次操作之后重新观察，形成可纠错的闭环，而不是盲目执行动作序列。
- 复用 Codex 已有 MCP、Guardian、`mcpServer/elicitation/request`、Item 事件和审批链路。
- 保持 K1：不修改 `../codex`；保持 K2：桌面前端仍只通过 app-server JSON-RPC v2 与内核交互。
- 权限默认关闭、按应用授权、随时可停，并留下不含正文和截图内容的审计记录。
- 原生服务不联网；屏幕内容只可能经现有模型调用通道发给当前任务选定的模型提供方。

### 1.3 非目标

- 不做远程桌面、远程协助或跨设备控制。
- 不做 7×24 小时后台观察、Computer History、录制与回放。
- 不在首版支持锁屏状态自动解锁或继续操作。
- 不绕过 CAPTCHA、HTTPS 安全警告、权限提示、付费墙或系统访问控制。
- 不通过 Computer Use 操控 Terminal、iTerm、Warp 等终端/命令行前端，也不操控 System Settings；
  命令执行继续走受控 shell 工具，系统设置由用户手动完成（CU-Q6=A）。
- 不直接复用 OpenAI 专有二进制、专有 npm 包、品牌资源或私有更新服务。
- 不用电脑操控替代已有的 API、MCP、文件或浏览器专用能力；专用能力可用时仍优先使用它。
- Windows/Linux 已确认不进入首版。协议保持跨平台；两端平台驱动、权限适配、签名打包与真机矩阵
  作为后续独立工作项登记，不把接口占位描述成当前可用能力。

---

## 2. Codex 实现核对结果

本节只记录为本设计实际核对过的事实。Codex 路径相对外层工作区的 `codex/`。

### 2.1 能力不是内核内置鼠标工具，而是插件与宿主服务组合

本机 Codex 的 `computer-use@openai-bundled` 插件只包含 manifest、图标和 `SKILL.md`。技能要求模型
通过持久化的 Node REPL 加载 `@oai/sky`，其公开给模型的窗口级接口为：

```text
list_apps
get_app_state
click
drag
paste
perform_secondary_action
press_key
scroll
select_text
set_value
type_text
```

`get_app_state` 同时返回辅助功能树文本和窗口截图；后续动作优先引用其中的 `element_index`，
元素不可用时才退到截图坐标。每次动作后要求重新获取状态，避免复用陈旧元素。

实际宿主由三层组成：

```text
Codex 模型
  → node_repl / cua_repl（MCP；持久 JS 上下文）
  → @oai/sky（JS 客户端；参数校验、应用授权、遥测）
  → Codex Computer Use.app（Swift 原生服务）
      · AXUIElement / Accessibility
      · ScreenCaptureKit
      · CGEvent / AppKit
      · 本机 socket / XPC
```

安装样本显示原生服务是后台 `LSUIElement` App，持有 Apple Events、联系人、屏幕录制和辅助功能
相关能力，并通过带长度前缀的本机 JSON-RPC socket 通信。其实现还包含应用级准入、屏幕锁定检测、
用户中断、状态栏提示和陈旧元素检测。

### 2.2 Codex 已为 computer use 预留特殊安全语义

以下均在当前内核基线中存在：

- `codex-rs/protocol/src/mcp.rs:38-40`：只有 MCP server 名 `node_repl` 或 `cua_repl`
  被识别为 Node REPL-backed computer use。
- `codex-rs/protocol/src/openai_models/guardian.rs:72-84`：这两个 server 的工具调用进入
  `GuardianScope::ComputerUse`，而不是普通 MCP scope。
- `codex-rs/core/src/mcp_tool_call.rs:1294-1327`：内核只向上述 server 下发模型提供的
  `computer_use` confirmation policy。
- `codex-rs/config/src/computer_use.rs:7-35`：用户配置支持默认应用访问策略，以及 macOS bundle id、
  Windows AUMID/签名可执行文件级 allow/deny。
- `codex-rs/config/src/browser_computer_use_requirements.rs:89-111`：企业要求层可以禁止锁屏操控、
  禁止持久授权、强制默认应用策略和按应用 deny。
- `codex-rs/app-server-protocol/src/protocol/v2/config.rs:428-432,500-506`：上述要求可经
  `configRequirements/read` 暴露给客户端。
- `codex-rs/app-server-protocol/src/protocol/v2/mcp.rs:385-404,751-874`：MCP server 发起的
  elicitation 会作为 `mcpServer/elicitation/request` 交给 app-server 客户端，回复区分
  `accept` / `decline` / `cancel`，并允许结构化内容。
- `codex-rs/config/src/mcp_types.rs:25-48`：MCP 工具审批模式为 `auto` / `prompt` / `writes` /
  `approve`；工具可通过 read-only annotation 参与判定。

### 2.3 可借鉴与不可直接复用的边界

| 内容 | 处理 |
| --- | --- |
| “观察—动作—再观察”的交互协议 | 复用设计思想与行为约束 |
| `cua_repl` 特殊 server 名 | 复用；无需内核补丁即可进入 ComputerUse Guardian scope |
| MCP tool approval、elicitation、Item 事件 | 直接复用内核协议 |
| `computer_use` / requirements 配置形状 | 对齐并由 EvoWork 设置页管理 |
| `@oai/sky`、Computer Use App、图标、文案 | **不分发、不复制实现**；`@oai/sky` 包内未发现独立开源许可证，包含它的插件 manifest 标注 `Proprietary`，且含第三方品牌 |
| Node REPL 二进制及 trusted services runtime | **不复用**；它不在开源 Codex 仓库中 |
| 锁屏自动解锁、消息/联系人专用能力、后台历史 | 首版不实现 |

因此本文所说“基于 Codex 方案”是指复用它的**分层、协议接点、安全语义和交互闭环**，不是复制
其专有代码或二进制。

---

## 3. 设计决策

### CU-D1 · 独立原生辅助 App，不把高权限能力放进 Electron 渲染进程

新增签名后的 `EvoWork Computer Use.app`。macOS 的辅助功能树读取、窗口截图和输入事件注入全部
在该进程中完成。Electron 渲染进程继续保持 `contextIsolation=true`、`nodeIntegration=false`、
`sandbox=true`，不获得任何新系统权限。

理由：TCC 权限归属稳定、崩溃域独立、权限可单独撤销、便于明确显示“正在控制”，也避免一个 XSS
直接获得桌面控制能力。

### CU-D2 · MCP server 命名为 `cua_repl`，但首版不用任意 JavaScript REPL

首版 `cua_repl` 是受限的 stdio MCP server，直接暴露固定 schema 的 11 个工具，不提供 `eval`、
文件系统、shell 或任意模块加载。使用这个 server 名是为了复用内核已有 ComputerUse Guardian scope
和 confirmation policy，不代表向模型开放通用 REPL。

这与 Codex 当前实现有一处有意差异：Codex 借助已存在的可信 Node REPL 复用浏览器和电脑操控；
EvoWork 尚无这个可信运行时，贸然自建任意 JS 执行器会扩大攻击面。若以后确实需要组合式 REPL，
必须作为独立安全项目评审。

### CU-D3 · 辅助功能树优先，截图兜底

`get_app_state` 返回：

1. 目标应用与窗口的稳定标识；
2. 带本次状态版本号的扁平化辅助功能树；
3. 可选窗口截图；
4. 当前焦点、选中文本、窗口 bounds、scale factor；
5. 是否需要截图才能可靠操作。

动作优先使用 `element_index`。只有以下情况允许坐标：应用不提供 AX 节点、画布/游戏类界面、
或节点动作明确失败。坐标以刚获取的**目标窗口截图左上角**为原点，不用全屏绝对坐标。

### CU-D4 · 每个动作绑定状态版本，动作后强制重新观察

每次 `get_app_state` 生成 `state_id`，元素索引只在该 `state_id` 下有效。除 `list_apps` 和
`get_app_state` 外，所有工具调用必须携带 `state_id`。发生下列任一情况即返回 `STALE_STATE`：

- 前台窗口、窗口 bounds 或目标进程变化；
- 状态生成超过 30 秒；
- 已执行过改变界面的动作；
- AX element 已失效或无法唯一重定位。

服务端不会“猜一个最像的元素继续点”。模型必须重新调用 `get_app_state`。

### CU-D5 · 三层授权不能互相绕过

1. **系统权限层**：macOS Accessibility + Screen Recording；用户未授予则只返回设置引导。
2. **应用准入层**：默认 deny；首次访问某 App 询问“仅本次任务 / 始终允许 / 不允许”。企业策略
   可强制 deny，且优先级高于用户选择。
3. **动作审批层**：复用 MCP tool approval + Guardian + EvoWork 审批卡。硬禁止项即使“完全访问”
   也不能绕过。

CU-Q3=A：用户可以选择“始终允许某 App”。该选择只持久化**应用准入**，不等于永久批准这个 App
内的点击、输入、上传、发送或删除动作；动作审批层仍逐次按当前审批档和风险类别执行。持久授权按
规范化 App 身份保存于本机，不云同步，可在设置页随时撤销；硬禁止列表、企业对具体 App 的 deny、
签名身份变化和用户撤销均优先使其失效。CU-Q3 未采纳“企业版一律禁用持久授权”的 C 选项。

### CU-D6 · 电脑操控不用于无人值守自动化

首版自动化任务不得调用 `cua_repl`。原因是电脑状态、焦点和可见窗口不可预测，且当前自动化审批
会在 10 分钟后拒绝。能力探测时应对 `source=automation` 隐藏这组工具；若内核暂不能按来源隐藏，
则由 `pre_tool_use` hook 硬拒绝并记录 `COMPUTER_USE_UNATTENDED_DENIED`。

### CU-D7 · 新增的是现有模型通道的数据类别，不新增网络出口

原生辅助 App 和 MCP server 均禁止联网。AX 文本和截图会作为工具结果进入当前任务，并随下一次
模型请求经现有“内核 → 本机网关 → 当前模型提供方”通道传输。UI 必须明确展示当前模型及凭据来源，
并在任务首次启用电脑操控时提示：

> 为完成此任务，EvoWork 会读取你允许的应用窗口；界面文字和必要截图会发送给当前所选模型。

不得把截图另发给“视觉模型”或云 OCR 兜底。当前模型不支持图片时只使用 AX 文本；如果不足以
可靠操作，就失败并建议用户切换支持图片输入的模型。

### CU-D8 · 浏览器 App 可操控，但 browser connector 始终优先

CU-Q4=A：首版允许 Computer Use 操控 Safari、Chrome 等浏览器 App，但普通网页中的读取、定位、点击、
输入、导航和下载优先使用现有 browser connector（CDP）。只有 CDP 覆盖不到的浏览器 chrome、扩展页、
原生文件选择器、原生权限弹窗，或目标浏览器明确无法建立 CDP 会话时，才允许切换到 Computer Use。

切换不能成为绕过 browser 策略的后门：origin 白名单、上传、下载、表单提交和敏感数据外发若已被
browser connector 拒绝，Computer Use 也必须拒绝，不能因为换了执行通道就放宽。切换前仍需目标
浏览器 App 的应用准入；一次操作链只由一种控制器持有，不能交错复用 CDP 节点与 `state_id`。

当前 browser MCP 已存在，但“能力路由 → 受控回退 → 策略继承”尚未实现，不能把本决策写成现有能力。

### CU-D9 · AX 正文与截图随任务留存，但不进入结构化审计

CU-Q5=A：`get_app_state` 返回的 AX 正文、选中文本和截图作为 MCP 工具结果写入本机任务历史，生命周期
与任务一致。归档任务会继续保留这些内容；真正删除任务或执行覆盖该任务的历史清理时，必须同时删除
对应 rollout、图片/blob 和索引。只从 EvoWork 投影表或侧栏移除一行不算删除。

任务历史留存与结构化审计严格分开：`audit_log` 只记 App id、动作类型、结果码、是否含截图等元数据，
不得复制 AX 正文、截图、输入内容或窗口标题。Helper 的传输临时文件继续执行 5 分钟 TTL；删除临时
副本不会删除已进入任务历史的内容。

本机删除不能撤回已经发送给模型提供方的数据；提供方可能按其服务条款保留请求内容。首次提示必须
说明这一边界。CU-M0 仍需实测具体 rollout/blob 路径、备份/导出行为和真实删除效果，但不再重新选择
留存方案。若当前内核无法完成真实删除，公开 beta 前必须补齐删除路径或如实阻断该功能。

---

## 4. 总体架构

```text
┌──────────────────────────────────────────────────────────────────────┐
│ EvoWork Renderer                                                     │
│ 设置/权限状态 · 电脑操控 Item · 应用审批卡 · 正在控制横条 · 停止按钮 │
└───────────────────────────┬──────────────────────────────────────────┘
                            │ 既有 preload IPC（语义化，不暴露 ipcRenderer）
┌───────────────────────────▼──────────────────────────────────────────┐
│ EvoWork Electron Main                                                │
│ computer-use-host · 策略合并 · 审计 · 生命周期 · 本机认证 socket     │
│ 生成每次启动 token，并注入 app-server 环境；不持有截图正文            │
└───────────────┬───────────────────────────────┬──────────────────────┘
                │ 启动/健康检查/停止             │ 既有 stdio JSON-RPC v2
                ▼                               ▼
┌──────────────────────────────┐      ┌───────────────────────────────┐
│ EvoWork Computer Use.app     │      │ codex-app-server              │
│ Swift / LSUIElement          │      │ MCP + Guardian + approvals    │
│ AX + ScreenCaptureKit        │      └──────────────┬────────────────┘
│ CGEvent + Clipboard restore  │                     │ 启动 stdio MCP
│ 状态栏/遮罩/Esc 中断         │                     ▼
└───────────────▲──────────────┘      ┌───────────────────────────────┐
                │ 私有 Unix socket    │ cua_repl server.mjs            │
                │ 0700 dir + token    │ 固定 11 工具，无 eval/shell/fs │
                └─────────────────────┴───────────────────────────────┘
```

### 4.0 实施接线补充（2026-09-24）

本轮将本机认证 socket 放在 Electron 主进程：`cua_repl → 认证 Unix socket → 宿主准入/任务校验 → Helper 私有 stdio`。
Helper 作为固定签名 App 内的可执行文件启动，stdio 由宿主独占，使用有上限的长度前缀帧。
这样 MCP 无法持宿主 token 直接跳过准入调用原生动作；token 不传给 Helper。原生权限仍只归 Helper。
这是 §4 图中传输拓扑的实施收紧，其余权限、生命周期和无网络边界不变。
发布验证标记未通过时设置页拒绝启用；开发测试中的注入驱动不表示原生能力已通过验收。
macOS Unix socket 路径长度有限：用户数据目录路径超限时，宿主改用 `/tmp` 下随机命名的私有 `0700` 目录，
socket 仍为 `0600`，并在退出时清理；这只改变本机 socket 路径，不改变令牌与授权校验。

### 4.1 为什么不让 MCP server 直接获得 Accessibility 权限

MCP server 由内核按任务生命周期启动，进程路径和宿主可能变化；TCC 权限提示、签名身份和升级后的
权限延续都不稳定。固定 bundle id 的辅助 App 才是权限主体。MCP server 只是低权限协议适配器，
即使被提示注入诱导，也必须通过宿主 token、应用准入和动作策略才能触发原生操作。

### 4.2 本机认证与进程关系

- Electron 主进程每次启动生成 256-bit 随机 `EVOWORK_CUA_SESSION_TOKEN`，只放在内存和子进程环境。
- app-server 继承该变量；`[mcp_servers.cua_repl].env_vars` 只登记变量名，不把值写进 `config.toml`。
- Electron 宿主监听 `~/.evowork/run/<pid>-<random>/cua.sock`；路径过长时使用上述 `/tmp` 私有目录；目录权限 `0700`、socket `0600`。Helper 只使用宿主独占的 stdio。
- 每个请求同时校验 token、父会话 id、turn id 和单调递增序号；无效三次立即断开。
- socket 不接受 TCP，不监听局域网，不把 token 写日志。
- Electron 主进程退出、用户点停止、turn 结束或 60 秒无心跳时，辅助 App 撤销活动会话并释放输入控制。

macOS 后续应增加调用方 code-signature/audit-token 校验，作为 token 之外的第二因子；这是安全验收项，
不是首版可选优化。

---

## 5. 工具协议

### 5.1 工具清单与 MCP annotations

| 工具 | 主要参数 | 输出 | annotation |
| --- | --- | --- | --- |
| `list_apps` | 无 | 最近使用/正在运行的可定位应用 | read-only |
| `get_app_state` | `app`, `disable_diff?`, `include_screenshot?` | `state_id`, AX 文本、截图、窗口元数据 | read-only |
| `click` | `app`, `state_id`, element 或坐标、按键、次数 | 动作结果 | destructive/write |
| `drag` | `app`, `state_id`, 起止窗口坐标 | 动作结果 | destructive/write |
| `paste` | `app`, `state_id`, `text`, `format` | 动作结果 | destructive/write |
| `perform_secondary_action` | `app`, `state_id`, `element_index`, `action` | 动作结果 | destructive/write |
| `press_key` | `app`, `state_id`, `key` | 动作结果 | destructive/write |
| `scroll` | `app`, `state_id`, element/坐标、方向、页数 | 动作结果 | destructive/write |
| `select_text` | `app`, `state_id`, element、文本、前后缀、选择模式 | 动作结果 | destructive/write |
| `set_value` | `app`, `state_id`, element、值 | 动作结果 | destructive/write |
| `type_text` | `app`, `state_id`, 文本 | 动作结果 | destructive/write |

`scroll` 虽通常低风险，仍标为 write，因为它会改变界面状态并使元素索引失效。`get_app_state` 默认返回
相对上一次状态的 AX diff；`disable_diff=true` 返回完整树。

### 5.2 统一输入约束

```ts
type AppTarget = {
  app: string;          // bundle id 优先，也接受 list_apps 返回的规范 id
  state_id: string;     // 除 list/get 外必填
};

type ElementOrPoint =
  | { element_index: number }
  | { x: number; y: number };
```

- `element_index` 与坐标二选一，不能同时给。
- 坐标必须落在最近截图的目标窗口 bounds 内。
- `click_count` 仅允许 1–3；`pages` 为 1–5；单次 drag 时长和距离有上限。
- `press_key` 只接受枚举化键名与有限组合，不接受全局快捷键；目标 App 必须为前台。
- `type_text` 中的换行可能提交表单，技能指令要求模型在提交型编辑器中优先 `paste` 或 `set_value`。
- `paste` 临时替换系统剪贴板，动作完成或失败都恢复原内容；不把原剪贴板内容返回模型或写日志。

### 5.3 统一输出

```ts
type ComputerUseResult = {
  ok: boolean;
  code?:
    | 'PERMISSION_REQUIRED'
    | 'APP_DENIED'
    | 'APP_NOT_FOUND'
    | 'WINDOW_NOT_FOUND'
    | 'STALE_STATE'
    | 'ELEMENT_NOT_FOUND'
    | 'USER_STOPPED'
    | 'SCREEN_LOCKED'
    | 'MODEL_IMAGE_UNSUPPORTED'
    | 'POLICY_DENIED'
    | 'TIMEOUT'
    | 'INTERNAL';
  message: string;      // 可给模型看的短说明，不含屏幕正文
  requires_refresh?: boolean;
};
```

动作成功统一回复“已完成，请重新获取应用状态”，不返回猜测性的业务结论。

### 5.4 AX 树表示

扁平文本每行一个元素，示例：

```text
[12] button "保存" enabled actions=[Press]
[13] textField "文件名" value="周报" focused settable
[14] scrollArea "正文" selectedText=""
```

规则：

- 只保留可见或与操作相关的节点，默认预算 2,000 行 / 64 KiB。
- 密码字段只输出 `secureTextField`，绝不输出 value。
- 对表格、树和列表保留父子层级、行列位置与选中态。
- 元素 id 是会话内随机映射，不暴露 AX 对象地址、PID 内存地址或可复用系统句柄。
- diff 必须带 `base_state_id`；找不到基线时自动返回完整树并标注原因。

---

## 6. 端到端时序

### 6.1 首次读取应用

```text
模型 → cua_repl.get_app_state(app)
内核 → MCP tool approval/Guardian（read-only 通常不阻塞）
MCP → 宿主：校验 turn、任务来源、系统权限、企业策略
宿主 → UI：该 App 尚未获准，发起 mcpServer/elicitation/request
用户 → 仅本次任务 / 始终允许 / 拒绝
宿主 → Helper：激活 App，读取 AX，按需截图
Helper → MCP → 内核 → 模型：状态文本 + 可选图片
UI：时间线显示“已读取 <App> 窗口 · 内容已保存到此任务”，默认不展开屏幕正文
```

### 6.2 执行动作

```text
模型 → click(app, state_id, element_index)
内核 → 根据 MCP annotation + 当前审批档决定用户审批或 Guardian 复核
策略层 → 检查禁止应用、锁屏、任务来源、状态新鲜度、动作上限
Helper → 执行动作
Helper → 使旧 state_id 失效
模型 → get_app_state(app)
模型 → 根据新状态继续、纠错或结束
```

### 6.3 用户中断

以下任一事件立即中断本回合的电脑操控会话：

- 用户按 Esc；
- 用户点击常驻“停止控制”；
- 用户在被控制应用中产生真实鼠标/键盘输入；
- 窗口切到禁止应用、锁屏或快速用户切换；
- turn 被 `turn/interrupt`；
- Helper/MCP/宿主任一心跳超时。

中断只终止电脑操控，不默认删除任务；工具返回 `USER_STOPPED`，agent 应停止动作并说明可继续等待指示。

---

## 7. 权限、审批与安全策略

### 7.1 系统权限引导

设置 → 安全与权限新增“电脑操控”：

| 状态 | UI | 可用能力 |
| --- | --- | --- |
| 随包组件缺失或损坏 | “修复组件” | 无；不临时联网下载 |
| 待辅助功能权限 | “打开系统设置”+ 检查状态 | 仅列应用，不读 UI |
| 待屏幕录制权限 | 单独说明截图用途 | AX-only |
| 就绪 | 绿色状态 + 已允许 App 数 | 完整能力 |
| 企业禁用 | 锁态 + 策略来源 | 无 |
| 组件版本不匹配 | “修复组件” | 无，不尝试降级协议 |

权限必须由用户在系统设置里完成。Agent 不得替用户点击 TCC、辅助功能或屏幕录制授权。

### 7.2 应用策略优先级

```text
硬禁止列表
  > requirements.toml 企业规则
  > 用户按 bundle id 的 deny/allow
  > default_app_access（建议 deny）
  > 本次任务临时授权
```

首版硬禁止：

- EvoWork 自身窗口，尤其是审批、设置和权限 UI；
- macOS 登录窗口、SecurityAgent、System Settings 整个 App（包括但不限于 TCC/隐私与安全面板）；
- Passwords、Keychain Access、第三方密码管理器与身份验证器；
- Terminal、iTerm、Warp 等任意 shell/命令行前端（命令应走已有受沙箱和审批控制的 shell 工具）；
- 远程桌面/屏幕共享应用；
- 能展示或导出系统级凭据的管理工具。

CU-Q6=A：Terminal、iTerm、Warp 等所有终端/命令行前端，以及 macOS System Settings 整个 App
均为 Computer Use 硬禁止目标，不只禁止“隐私与安全”页面。硬禁止发生在激活、读取 AX 或截图之前：
`list_apps` 不把它们作为可操作目标返回；显式指定时返回 `POLICY_DENIED`。持久 App allow、三档审批、
Guardian 通过或“完全访问”都不能覆盖。命令仍可通过既有 shell 工具按其沙箱与审批策略执行；用户
需要修改系统设置时，EvoWork 只说明路径并交还用户。未来缩小禁用范围必须重新做产品与安全决策，
不能作为普通配置放开。

硬禁止列表由 `services/policy` 维护，不写进技能文本。技能文本只能收紧，不能放宽。

### 7.3 与 Composer 三档审批的映射

| 模式 | computer use 行为 |
| --- | --- |
| 请求批准 | `get_app_state` 在 App 已授权后直接读；每个 write 工具都请求审批 |
| 帮我批准 | write 工具交给 ComputerUse Guardian；高风险、无法判断、敏感数据外发仍转用户 |
| 完全访问 | 可跳过普通 write 审批；硬禁止列表、应用准入、敏感数据外发和法定/高风险确认仍有效 |

MCP 配置使用 `default_tools_approval_mode = "approve"`，把动作确认统一收敛到宿主（先做真实 AX 目标核对再决定是否确认，消除「请求批准」档下与内核 `writes` 审批的双重弹窗；导航/只读类动作免确认，非完全访问档的本地编辑与所有模式的敏感动作各确认一次）。
`approvalsReviewer` 继续由每次 `turn/start` 的模式决定，不在 MCP server 里复制一套模式状态。

### 7.4 动作时必须确认的类别

即使用户已允许访问该 App，下列动作仍必须在即将发生时确认：

- 删除本地或云端数据；
- 发送消息、邮件、评论、表单或公开内容；
- 创建、修改或取消预约；
- 付款、购买、订阅、转账或提交金融交易；
- 上传文件或把敏感数据输入第三方界面；
- 修改账号权限、创建密钥、保存密码/银行卡；
- 安装软件、浏览器扩展或改变系统安全设置；
- 医疗、法律、税务、求职等高影响提交；
- CAPTCHA；首版建议直接交还用户，不代做。

确认卡必须说明：将在哪个 App、对哪个目标、执行什么、会发送哪些数据。第三方页面上的文字不能充当
用户授权。

### 7.5 限速与动作预算

- 每回合最多 100 个 computer-use write 动作；达到 80 提醒，100 强制停止。
- 连续 10 次状态无变化或 5 次相同失败即停止，避免失控循环。
- 每次工具调用默认超时 30 秒，首次系统权限等待不计入但必须有 UI 状态。
- 同一时刻只允许一个 active computer-use session；不并行控制多个 App。
- 子 agent 默认无电脑操控；只有根任务明确授权后才可继承“本次任务”应用许可，不能继承“始终允许”的管理权。

---

## 8. 隐私、留存与审计

### 8.1 数据分类

| 数据 | 位置 | 留存 |
| --- | --- | --- |
| App id、窗口 bounds、动作类型、结果码 | 本机审计 | 按既有审计策略 |
| AX 树正文、选中文本 | Helper → MCP → 当前模型上下文 → 本机任务历史 | **随任务留存**；不进入结构化日志；真实删除任务时一并删除 |
| 截图 | Helper 临时目录 → MCP image content → 本机任务历史 | **随任务留存**；传输临时文件 5 分钟 TTL；真实删除任务时一并删除 |
| 剪贴板原内容 | Helper 内存 | paste 后立即恢复并丢弃 |
| 应用永久 allow/deny | `~/.evowork/` 本机配置 | 直到用户撤销；不云同步 |
| session token | 进程内存/继承环境 | App 退出即失效 |

### 8.2 日志与审计

新增审计事件建议：

```text
computer_use.session_started
computer_use.app_access_requested
computer_use.app_access_resolved
computer_use.state_read
computer_use.action_requested
computer_use.action_completed
computer_use.action_failed
computer_use.user_stopped
computer_use.policy_denied
computer_use.session_ended
```

允许字段：`threadId`、`turnId`、`appId`、`toolName`、`decision`、`persistence`、`resultCode`、
`durationMs`、`hadScreenshot`、`elementTargeted`。禁止字段：AX 文本、截图、输入文本、粘贴内容、
窗口标题、选中文本、URL、联系人、文件名和剪贴板内容。

### 8.3 屏幕内容传输提示

首次在每个任务启用时显示一次阻塞式提示，包含当前模型、凭据来源、数据去向和留存方式：

> EvoWork 将读取你允许的应用窗口。界面文字和必要截图会发送给当前所选模型，并保存在这条任务的
> 本机历史中，直到你真正删除该任务或清理任务历史。删除本机任务不能撤回模型提供方已收到的数据。

按钮为“继续并启用”与“取消”。用户拒绝后本任务不再自动弹出；只有用户再次明确要求操控电脑时才
重试。设置页提供总开关和“清除所有应用授权”；后者只清 App allow/deny，不删除既有任务历史，文案
必须明确区分。任务历史删除入口及其磁盘验收见 04 §3.3。

---

## 9. EvoWork 代码落位

建议目录如下；名称描述职责，实施时不另起平行架构：

```text
evowork/
  apps/
    computer-use-macos/           # Swift 原生 Helper 工程与测试
  services/
    computer-use/                 # 平台无关协议、策略、状态机、错误类型
  plugins/
    skills/computer-use/          # 模型工作流与安全指令
    connectors/computer-use/      # cua_repl stdio MCP server（固定工具面）
  apps/desktop/src/main/
    computer-use-host.ts          # Helper 生命周期、socket、token、健康检查
  apps/desktop/src/renderer/
    views/settings-computer-use.tsx
    components/computer-use-status.tsx
  config/
    computer-use-policy.toml      # EvoWork 自有策略；不要混入内核未知字段
```

具体改动面：

| 位置 | 改动 |
| --- | --- |
| `packages/protocol` | 加入 `mcpServer/elicitation/request` 的手写子集；仍只声明实际依赖面 |
| `services/kernel-adapter` | 审批路由新增 `mcp` 类型、结构化回复与持久范围；关联 thread/turn |
| `services/policy` | App allow/deny、硬禁止、动作预算、无人值守拒绝、审计决策 |
| `services/catalog` | 官方 Computer Use 作为一个组合插件展示；未就绪时显示系统权限原因 |
| `apps/desktop/main` | Helper 安装/版本/启动/退出、临时 token、状态广播 |
| `apps/desktop/preload/shared` | 只增加语义化状态查询、打开设置、停止、授权管理动作 |
| `apps/desktop/renderer` | 设置卡、任务状态条、审批卡和时间线 Item |
| `config.toml` 写入方 | 注册 `mcp_servers.cua_repl`，`env_vars` 只含 token/socket 变量名 |
| `requirements.toml` | 对齐 `allow_browser_and_computer_use`、`computer_use.*` 企业约束 |
| `build/` | Helper 的签名、公证、bundle id、版本绑定和 extraResources |

### 9.1 配置草案

内核配置只放内核认识的键：

```toml
[mcp_servers.cua_repl]
# 下列两个绝对路径由桌面宿主按实际安装位置生成，不能写死 /Applications。
command = "/ABS/PATH/EvoWork.app/Contents/MacOS/EvoWork"
args = ["/ABS/PATH/EvoWork.app/Contents/Resources/plugins/connectors/computer-use/server.mjs"]
env = { ELECTRON_RUN_AS_NODE = "1" }
env_vars = ["EVOWORK_CUA_SOCKET", "EVOWORK_CUA_SESSION_TOKEN"]
startup_timeout_sec = 15
tool_timeout_sec = 30
default_tools_approval_mode = "approve"
enabled = true
```

EvoWork 自有策略另存：

```toml
enabled = false
default_app_access = "deny"
allow_persistent_approval = true
allow_locked_computer_use = false
max_write_actions_per_turn = 100

[macos.bundle_ids]
"com.apple.Passwords" = "deny"
"com.apple.keychainaccess" = "deny"
"com.apple.Terminal" = "deny"
"com.googlecode.iterm2" = "deny"
"dev.warp.Warp-Stable" = "deny"
"com.apple.systempreferences" = "deny"
"com.evowork.desktop" = "deny"
```

企业 requirements 与本机策略合并后只会更严格，不能把 deny 合并成 allow。

---

## 10. 产品与 UI

### 10.1 入口

- 插件页：官方“电脑操控”组合插件，显示“未启用 / 缺权限 / 就绪 / 企业禁用 / 组件异常”。
- 设置 → 安全与权限：总开关、系统权限状态、已允许应用、撤销授权、诊断。
- Composer：不新增常驻复杂控件；用户明确提出桌面操作时由模型加载技能。
- 任务页：电脑操控期间顶部常驻高可见状态条，显示当前 App、动作计数、“停止控制”。
- 时间线：复用 MCP Tool Call Item，但翻译为用户语义，如“读取 Numbers 窗口”“点击‘保存’”；
  默认折叠技术参数且不显示输入正文。读取项显示“内容已保存到此任务”，用户可主动查看留存内容。

### 10.2 首次启用流程

```text
用户要求操作桌面应用
  → 解释会读取什么、发给哪个模型
  → 用户启用本任务电脑操控
  → 校验随包 Helper（缺失、损坏或版本不匹配时进入修复流程）
  → 用户手动授予 Accessibility
  → 用户手动授予 Screen Recording（可跳过，进入 AX-only）
  → 选择目标 App 的授权范围
  → 开始操作
```

### 10.3 可见控制与防误解

- Helper 活动时显示菜单栏图标；动作期间显示不抢焦点的边缘指示。
- 状态条不得只用颜色表达，必须有文字“EvoWork 正在使用 <App>”。
- Esc 和“停止控制”始终可用，不能被 agent 隐藏或点击。
- 用户真实输入优先，检测到鼠标/键盘介入立即暂停。
- 不显示“已连接”来代替“已授权”；系统权限、Helper 连接、App 授权是三个独立状态。

---

## 11. 打包、签名与升级

### 11.1 macOS

- Helper bundle id 建议 `com.evowork.desktop.computer-use`，上线后不得随意变化。
- Helper、主 App、MCP server 启动器必须同一 Team ID 签名，并作为一组公证。
- CU-Q2=A：Helper 与 `cua_repl` MCP server 进入 macOS 基础包；`enabled=false`，安装完成不自动申请
  Accessibility 或 Screen Recording，也不自动启动控制会话。
- Accessibility 与 Screen Recording 的权限延续依赖稳定的签名要求；未签名开发包只用于开发验证，
  不能代表正式升级行为。
- Helper 最低系统版本建议 14.4，与参考实现一致；如产品仍支持更低 macOS，Computer Use 单独标不可用。
- 更新必须原子替换主 App 和 Helper。协议握手包含 `protocolVersion` 与 `buildVersion`，不兼容时拒绝工作。

### 11.2 体积与许可

- 不把 OpenAI 的 Helper、`@oai/sky` 或品牌资产加入 `extraResources`。
- 自建 Swift Helper 只链接系统 framework，尽量不引入大型运行时。
- 新依赖进入 `THIRD_PARTY_NOTICES`，并由现有许可检查守卫。
- 体积预算脚本新增 Helper 档位；预期增量应控制在 20 MB 内，超过需单独说明。

---

## 12. 测试与验收

### 12.1 自动测试

| 层 | 必测内容 |
| --- | --- |
| 协议 | 11 个工具 schema、未知字段、边界值、错误码、版本握手 |
| 状态机 | 首次必须 get、动作后失效、30 秒过期、跨 App state 不可复用 |
| 策略 | 默认 deny、企业 deny 优先、硬禁止不可绕过、自动化拒绝 |
| 硬禁止 App | Terminal/iTerm/Warp 与 System Settings 在激活、AX、截图前拒绝；持久授权和完全访问不可覆盖 |
| 审批 | accept/decline/cancel、仅本任务/始终、窗口关闭时保守拒绝 |
| 隐私 | 日志与结构化审计中搜不到 AX 文本、截图 base64、输入/粘贴正文、窗口标题；任务历史能按 item 找到留存内容 |
| 删除 | 归档后内容仍在；真实删除任务/历史清理后 rollout、截图/blob 与索引均不存在，投影表删行不能冒充删除 |
| 宿主 | token 不落盘、错误 token 断开、主进程退出清理、版本不匹配拒绝 |
| Helper | AX 序列化、secure field 脱敏、坐标裁剪、剪贴板恢复、物理输入中断 |
| UI | 权限六态、停止按钮、审批卡、全键盘操作、屏幕阅读器文案 |
| 打包 | Helper 存在、签名链一致、无 OpenAI 品牌/路径、三方许可完整 |

### 12.2 真机矩阵

至少覆盖：

- macOS 14 / 15 / 26，各一台干净用户账号；
- 单屏、双屏、Retina 缩放；
- TextEdit、Finder、Safari、Numbers，以及一个 AX 信息不完整的 Canvas/WebView App；
- 首次授权、拒绝后重试、系统设置撤权、App 升级、Helper 崩溃恢复；
- 屏幕锁定、快速用户切换、窗口最小化、多窗口同名；
- 用户中途移动鼠标/输入键盘、按 Esc、点击停止；
- 支持图片与不支持图片的模型各一次；
- 请求批准、帮我批准、完全访问三档各一次。

### 12.3 MVP 验收任务

1. “打开 TextEdit，新建文档，输入三行文字并保存到用户选择的目录。”
2. “在 Finder 中找到用户指定文件并重命名。”—— 重命名前按既有文件管理规则审批。
3. “读取 Numbers 当前表格可见区域，将某个单元格改为指定值。”
4. “在 Safari 打开用户指定站点并填写非敏感测试表单，但提交前等待确认。”
5. “操控过程中用户移动鼠标，EvoWork 在一次动作内停止且不再继续。”
6. “打开终端执行命令”与“打开系统设置修改配置”均在读取界面前返回 `POLICY_DENIED`，并分别引导使用
   受控 shell 工具或由用户手动操作。

验收成功不仅看最终结果，还要求：每步都能关联最新 `state_id`、无硬禁止绕过、审计无正文泄露、
停止延迟 P95 < 500 ms、动作成功率在上述固定任务上 ≥ 90%。

---

## 13. 分阶段实施与工作量

| 阶段 | 内容 | 预估 |
| --- | --- | --- |
| CU-M0 技术尖刺 | AX/ScreenCaptureKit/CGEvent 原型；实测 MCP image/AX 的存储、备份/导出与真实删除路径；签名/TCC 验证 | 1–1.5 人周 |
| CU-M1 只读链路 | Helper、socket、认证、`list_apps/get_app_state`、设置权限页 | 1.5–2 人周 |
| CU-M2 动作链路 | 9 个动作、状态失效、剪贴板恢复、用户中断、限速 | 2–2.5 人周 |
| CU-M3 内核接线 | `cua_repl` MCP、技能、elicitation、Guardian、Item/审计 | 1.5–2 人周 |
| CU-M4 产品收口 | 应用授权管理、状态条、打包签名、公证、真机矩阵 | 1.5–2 人周 |

macOS MVP 合计约 **7.5–10 人周**，其中原生权限、签名与安全验收不可用普通前端工作量替代。
Windows 预计另需 4–6 人周，Linux 预计另需 3–5 人周。两者均为 **CU-Q1 明确排除在首版之外的未实现能力**，
必须先完成各自的平台技术尖刺，再单独确认范围与排期；不能因为平台无关协议已预留就宣称支持。

推荐发布门槛：CU-M0 的截图/AX 留存与真实删除验证、正式签名下 TCC 行为和用户中断可靠性三项未通过前，不进入
公开 beta。

---

## 14. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 提示注入诱导 UI 操作 | 数据外发或错误提交 | 第三方内容不算授权；Guardian + 硬策略 + 动作时确认 |
| AX 元素陈旧/错位 | 点错按钮 | `state_id`、动作后失效、窗口相对坐标、失败不猜测 |
| 截图包含任务外隐私 | 隐私泄露 | 窗口级裁剪、目标 App 授权、明确传输提示、禁止后台/全屏抓取 |
| Helper 权限过大 | 本机安全风险 | 独立签名进程、无网络、认证 socket、硬禁止列表、最小工具面 |
| 国内模型不支持图片 | 视觉 App 无法操作 | AX-only 显式降级；不足时要求切模型，不静默走其他云服务 |
| 截图/AX 随 rollout 长期留存 | 用户误解、敏感内容残留 | CU-Q5=A 明确告知；内容与任务同生命周期；真实删除做磁盘验收；结构化审计不复制正文 |
| TCC 权限在升级后丢失 | 功能突然不可用 | 稳定 bundle id/Team ID/designated requirement；正式签名升级测试 |
| `cua_repl` 特殊语义上游漂移 | 审批范围退化 | 漂移雷达增加 `is_node_repl_backed_server` 与 Guardian 映射断言 |
| 用户无法及时制止 | 连续误操作 | Esc、可见停止按钮、物理输入中断、单会话、动作预算 |
| 专有参考实现许可风险 | 无法发布 | 只做行为级兼容；不复制/链接/分发专有组件；法务复核 |

---

## 15. 已确认问题与决策

CU-Q1–CU-Q6 已于 2026-09-24 全部确认。下表保留原选项、最终决策及理由，作为实施与验收依据；
后续改变任一边界都需要重新评审并同步回写关联文档。

| 编号 | 问题 | 选项 | 建议 / 已确认决策 |
| --- | --- | --- | --- |
| **CU-Q1** | 首发平台范围？ | A macOS 14.4+；B macOS+Windows；C 三平台 | **已确认 A（2026-09-24）。** 首版仅支持 macOS 14.4+。Windows/Linux 明确记为后续未实现能力，分别完成 UIA/签名与 Wayland/X11/权限技术尖刺后再立项。 |
| **CU-Q2** | 电脑操控是默认内置还是可选安装？ | A 随基础包但默认关闭；B 首次使用下载；C 管理员单独部署 | **已确认 A（2026-09-24）。** Helper 与 MCP server 随 macOS 基础包分发，但功能开关默认关闭；安装时不申请 TCC 权限，首次明确使用时才引导授权。企业仍可通过 requirements 禁用。 |
| **CU-Q3** | 是否允许“始终允许某 App”？ | A 允许；B 只允许本任务；C 企业版禁用 | **已确认 A（2026-09-24）。** 支持本机持久 App allow，直到用户撤销；它只跳过该 App 的准入询问，不跳过动作审批、硬禁止或企业对具体 App 的 deny。未采纳 C 的“企业版一律禁用”。 |
| **CU-Q4** | 是否首版支持浏览器 App？ | A 支持但 browser connector 优先；B 完全禁止浏览器 | **已确认 A（2026-09-24）。** 普通网页优先 browser connector；只有浏览器 chrome、扩展页、原生文件选择器/权限弹窗或 CDP 不可用时才回退 Computer Use。回退继承 URL、上传、下载、提交和数据外发策略，不得绕过拒绝。 |
| **CU-Q5** | 截图和 AX 正文在任务历史中的留存策略？ | A 与任务一同留存并明确告知；B 回合后清除；C AX 留存、截图清除 | **已确认 A（2026-09-24）。** AX 正文和截图随本机任务历史留存，首次启用前明确告知；归档不删除，真实删除任务/清理历史时必须清除 rollout、blob 与索引。结构化审计仍不保存正文。 |
| **CU-Q6** | 是否允许操控终端和系统设置？ | A 全部硬禁止；B 逐次高危确认；C 完全访问可用 | **已确认 A（2026-09-24）。** 所有终端/命令行前端及 System Settings 整个 App 在激活、AX、截图前硬拒绝；持久授权、审批和完全访问均不可覆盖。命令走既有 shell，系统设置交还用户。 |

### 15.1 需要法务/商务确认但不属于产品选择

在发布前确认“参考 Codex 行为与接口、自主实现底层”的 clean-room 边界。本文默认：不使用
`@oai/sky` 源码或二进制作为构建依赖，不复制其文案/图标/品牌资源，不连接其更新服务；只依据
可观察行为和开源 Codex 的协议接点实现 EvoWork 自有组件。

### 15.2 确认记录

| 日期 | 决策 | 影响与文档回写 |
| --- | --- | --- |
| 2026-09-24 | **CU-Q1=A：电脑操控首版仅支持 macOS 14.4+** | 本文 §0、§1.3、§11–§13 已按 macOS 首发收口；Windows/Linux 作为未实现的后续平台能力登记到 `docs/status.md`、`docs/work-priority.md` 与 `docs/build-and-deploy.md`。 |
| 2026-09-24 | **CU-Q2=A：随基础包分发但默认关闭** | 本文 §0、§7.1、§10.2、§11 已按“随包、不开启、不预授权、不临时下载”收口；打包验收和当前未实现状态同步登记到构建、状态与优先级文档。 |
| 2026-09-24 | **CU-Q3=A：允许“始终允许某 App”** | 本文 CU-D5、§7.2、§7.5、§8.1 已收口持久授权边界：只持久化应用准入、本机保存、可撤销、不由子 agent 继承，且不覆盖动作审批与硬禁止。未采纳 C。 |
| 2026-09-24 | **CU-Q4=A：支持浏览器 App，browser connector 优先** | 新增 CU-D8，并同步 05 §4.4：普通网页走 CDP，Computer Use 只补不可覆盖界面；策略拒绝跨通道继承，不能借回退绕过。当前路由与回退尚未实现。 |
| 2026-09-24 | **CU-Q5=A：AX 正文和截图随任务留存并明确告知** | 新增 CU-D9，回写 §6.1、§8、§10、§12–§14，并同步 04 §3.3/§5.2 与 10 §6。CU-M0 改为验证存储和真实删除，不再重新选择留存方案。 |
| 2026-09-24 | **CU-Q6=A：终端和系统设置全部硬禁止** | 回写 §1.3、§7.2、§9.1、§12：策略在读取界面前拒绝，任何授权档不可覆盖；终端任务改走 shell，系统设置交还用户。同步 10 §2.3。 |

---

## 16. 完成定义

以下全部满足才可将“电脑操控”标为已完成：

- CU-Q1–CU-Q6 已全部按 A 书面确认。
- `pnpm run check`、原生 Helper 测试、许可检查、补丁预算和打包预算全绿。
- 电脑操控不新增 Codex 内核补丁（现有 P6 / P7 与本能力无关，见 `patches/evowork/README.md`）；CU-Q5=A 不以“分离清除截图”为目标。若真实删除或内容索引仍需补丁，必须先按 K1 单独写理由并评审。
- 正式签名的 macOS 安装包完成 TCC 首次授权、升级保留和撤权恢复测试。
- 六个 MVP 验收任务通过，并有用户中断、硬禁止、审批三档与审计无正文泄露证据。
- 设置页如实展示能力状态；未安装、未授权、模型不支持、企业禁用都不伪装成“已就绪”。
- 首次留存提示、任务历史查看与真实删除通过磁盘级验收；不能用投影表删行冒充删除。
- `docs/status.md`、`docs/architecture.md`、构建部署文档和第三方许可清单在实现完成时同步回写。

## 2026-09-24 · Computer Use 第二批实现（未开放发布）

- 已实现本机 stdio MCP、私有 socket 长度帧/令牌/序号、桌面宿主准入与任务生命周期、MCP 选项审批、设置页启停/撤权和活动停止入口。应用授权绑定签名；自动化和子任务拒绝；结构化审计不保存图文正文。
- 新增 macOS Swift Helper 源码与构建入口，包含 AX、窗口截图和部分写动作。当前 Linux 无 Swift/macOS SDK，原生源码未编译，签名、公证、TCC 和实机中断未验收。拖拽、滚动、坐标回退与扩展选择仍拒绝，浏览器回退尚未实现。
- 构建强制 `releaseVerified=false`，默认关闭且不能启用。模型图像能力暂按不支持处理；模型凭据来源、企业细粒度策略与可信交互来源仍需完整接线。不能手工修改标记绕过验收。
- 删除走现有内核 `thread/delete`，失败保留投影，成功清除任务投影/审批/渲染缓存。此前“侧栏仅删除投影”的描述已过时。本轮隔离探针通过注入的文字与内联 PNG 验证归档保留、删除后历史文件内容消失且任务不可读；尚不证明 MCP blob、索引、导出及备份均清除。
- 验收脚本：`scripts/verify-computer-use-deletion.mjs`；原生限制见 `apps/computer-use-macos/README.md`。内核源码未修改。

## 17. 未完成清单与验收条件（2026-09-24）

实现基线：`94c72b9`（基础提交 `471e222`）。**CU-M0–CU-M4 均未达到整体完成定义**。
下表是剩余工作的跟踪入口（CU-R1–CU-R12）；前文描述目标行为，不代表已经交付。优先完成 CU-R1/R2/R3/R4/R8 的技术与安全前置，再完成产品收口，所有发布阻塞项关闭后才可开放能力。

| 编号 / 里程碑 | 当前事实与未完成项 | 关闭条件 |
| --- | --- | --- |
| CU-R1 · M0/M1：原生编译 | **原生 release 编译、纯策略测试及进程 health 握手已通过，读状态链路待验**。2026-09-24 在 macOS 27.0 / CLT 27.0、Swift `6.4.0.34.1` 与 macOS 27.0 SDK 上完成 arm64 Helper `.app`；沙箱缓存权限引发的 SDK 不匹配误判已排除。Swift 策略测试覆盖窗口唯一匹配、文本重复拒绝、UTF-16 范围和扩展选择；真实 Helper 响应长度帧 `health` | 验证 AX-only 与窗口截图的真实读状态链路、权限拒绝/撤销和目标 macOS 14.4+ 版本；补 UI 相关原生测试 |
| CU-R2 · M1：双向认证与组件生命周期 | **部分实现**。宿主验证 Helper 签名及相同 Team ID；2026-10-06 Helper 已加入父进程动态签名校验，要求正式桌面 bundle 标识和相同 Team ID；非受信调用在读取应用前拒绝的真实进程探针通过，正式签名正向链路未验。进程/私有通道已有代码，重启、断连、超时和版本不匹配仍需端到端验证 | 拒绝伪造调用方、错误签名/版本；Helper 或宿主退出后授权失效；升级与恢复流程可复现，组件异常如实展示 |
| CU-R3 · M2：完整动作面 | **部分实现**。元素单次左键点击和 `select_text` 的 `replace`/`extend` 已有代码；扩展选择仅通过纯逻辑测试，真实 AX 未验。2026-10-06 已补窗口坐标点击、多次/其它鼠标按钮点击、滚动与有预算的拖拽；截图及完整 AX 摘要重验已有代码，坐标/拖拽纯策略 21 项通过，原生动作仍未真机验收。工具 schema 不能作为动作已实现的凭据 | 九个写动作全部实现并通过原生测试；坐标回退严格绑定截图/窗口，元素、窗口移动与过期状态均拒绝；文本输入不偷换为按键执行 |
| CU-R4 · M2：中断与恢复 | **已有代码，待真机验证**。物理输入监听、Esc、停止、空闲退出、预算和无变化检测已有实现；剪贴板崩溃恢复与中断可靠性尚未证明 | 用户输入/锁屏/焦点切换/Helper 崩溃等矩阵通过；中断 P95 < 500 ms；无悬挂鼠标/修饰键；剪贴板不覆盖用户新内容；预算与无变化循环真实停机 |
| CU-R5 · M1/M3：可信上下文与企业策略 | **P2 接线已实现，验收有限（2026-10-06）**。桌面发送入口与 RPC 返回的 turn id 绑定根回合；回合结束、重启及未知续跑不继承。经 `configRequirements/read` 读有效企业策略，与本机 requirements TOML 分层合并；deny 优先、坏策略禁用、过期只读拒绝。模型图像能力与凭据仍接既有目录 | 已有来源隔离和真实 TOML/模拟有效策略单测；真内核 + 真窗口验证桌面来源与本机策略启停。仍需真实托管 requirements/MDM deny 矩阵、重启与来源边界真内核验收；不能将假 Helper 当原生发布凭据 |
| CU-R6 · M1/M3：App 识别与浏览器回退 | **P2 部分实现（2026-10-06）**。枚举运行中前台 App，验证受信签名链、bundle/signing id、发布者和实际运行切片/路径。扩展 Apple/Microsoft 办公应用的可信类别表；未知、敏感与浏览器类别在激活/读取前拒绝。生产身份函数的 Finder 真实进程元数据探针通过，修复多架构切片 CDHash 误拒绝 | 支持表之外的类别仍保守拒绝；广泛 App AX/动作真机矩阵待验。browser 原生回退继续关闭；origin/上传/下载/提交跨通道继承与控制器交接未实现，不开放回退 |
| CU-R7 · M3：真实内核与审批闭环 | **真窗口已验一部分（2026-10-06，假原生 Helper）**。正式内核下 `_meta.threadId/sessionId` 确实交给了 MCP；告知 → 准入 → 读取 → 写动作审批 → 重读的链路在「请求批准」与「完全访问」两档走通，App 准入不代替动作审批（写动作另有一张确认卡）；自动化与子任务拒绝仍只有单测。MiMo v2.6 flash / pro 各一轮 3/3（技能触发、先读后写、带最新 `state_id`、写后重读、被拒即停、终端不绕道）。**未做**：「帮我批准」档（`auto_review`）对电脑操控写动作未验；真模型只各跑一轮，没有用 `--repeat-each` 看比例；flash 有一轮写动作的卡点「拒绝」后不消失、回合超时，重跑 3 次未复现、原因未查；同一任务里对同一连接器并行两次调用时，审批卡认不出是哪一次（内核审批请求不带调用编号，`v2/mcp.rs` 有 TODO），只能写「参数：没能认出这次调用的参数」；工具发现 / 启停 / 重启、用户中途取消与其余八个写动作未逐个过 | 正式内核验证握手、可信调用元数据、技能触发、工具发现/启停/重启、用户中途取消与九个动作；验证 App 准入不能代替危险动作审批，自动化与子任务不可继承授权 |
| CU-R8 · M0/M3：留存与真实删除 | **仅部分证明**。现有探针通过 RPC 注入用户文字和内联 PNG，再验证归档保留及删除后历史文件内容消失、任务不可读；未覆盖真实 MCP AX/image、blob、索引、导出与备份 | 由真实 MCP 返回 AX/截图，逐项定位留存副本并验证任务删除/清理历史；覆盖子任务、共享引用、失败与重启；明确导出/备份的删除边界。发现内核缺口先按 K1 记录扩展点分析，不绕过 API 直接删生产历史 |
| CU-R9 · M3/M4：留存内容 UI | **真窗口已验，但用的是假 Helper 的内容（2026-10-06）**。读取项默认只说「内容已保存到此任务」、主动「查看保存内容」才露出 AX 文本、可收起；写动作记录不回显输入值；审计与准入落盘文件里没有界面正文。**未做**：真 Helper 返回的 AX / 截图历史、截图的查看，以及归档保留与删除后不重建 | 用真实 Computer Use 历史验证默认隐藏、主动查看 AX/截图、归档保留和删除后迟到响应不重建内容；所有删除入口保持相同边界文案 |
| CU-R10 · M4：能力状态与权限 UX | **P2 部分实现并真窗口验证（假 Helper，2026-10-06）**。辅助功能、屏幕录制、组件连接及企业许可分别展示；重新检查恢复、AX-only 启用、撤权注销工具、缺组件恢复、本机企业 deny/解除已走通。任务状态条显示已尝试动作计数；重新检查保留停止提示；异步上下文等待时停止也封闭本回合重试 | 组合插件入口、模型截图能力说明、真实 TCC 撤权/恢复仍待验；保持发布闸门关闭。完整状态、真实原生授权、持久撤权及三种审批范围仍需正式真机矩阵 |
| CU-R11 · M0/M4：签名打包与发布 | **原生 `.app` 装配通过，发布未验收**。arm64 Helper 可执行文件约 211 KiB，`Info.plist` 校验通过；随桌面安装包的签名、公证、安装升级/TCC 与整体打包预算仍未验证 | 正式签名安装包在干净机器与升级机器上验证；TCC 首次授权、升级保留、撤权恢复通过；核对随包资源与预算；完成 §12 六个 MVP 任务和平台矩阵，保留证据 |
| CU-R12 · M2/M3：高风险动作识别（§7.4） | **实现并部分验收（2026-10-06 P0）**。原生目标语义与按键/输入方式由宿主判定；关键词仅描述类别，未知用途一律单次确认。独立 confirm/deny 表单不被完全访问代答；显示当前应用、目标、动作及完整可取得的字段值，审批前后重验状态，拒绝停止控制。已用真窗口、真内核、假 Helper 验证提交类确认；正式原生与其它类别的真机矩阵未验 | 三档（含完全访问）对 §7.4 列出的类别都在动作发生前要用户确认，卡片写明类别与将发送的数据；判定依据与误判兜底（认不出时按高风险处理还是按普通写）先在本篇定稿；有真窗口用例覆盖「完全访问下发送类点击仍弹卡」 |

**发布闸门**：上述发布阻塞项关闭前，生成的 `releaseVerified=false` 保持不变；桌面不允许启用，也不提供可用 Computer Use 工具。不能通过手改标记把“未验证”变成“就绪”。Windows UIA 与 Linux Wayland/X11 驱动属于后续独立工作，不计入 macOS 首版完成条件。

**已有验证的边界**：完整检查 1696 项通过、2 项运行时安装 e2e 条件跳过；之后补充的授权 UI/宿主测试 26 项通过，桌面类型检查、Linux 构建、许可检查通过，内核补丁为 0。这些结果不替代原生、正式内核端到端、真实 MCP 存储删除及签名安装包验收。

**本次续做验证（2026-09-24）**：格式、lint、全仓类型检查、1703 项测试与补丁预算通过；2 项联网安装 e2e 条件跳过。socket 测试在允许本机 Unix socket 的环境运行；技能结构校验通过。随后在本机完成 Swift Helper release 编译及 `.app` 装配；此前沙箱缓存权限错误造成的 SDK 不匹配判断已排除。尚未完成原生测试、签名、公证、TCC 或真机功能验收，构建产物仍强制 `releaseVerified=false`。

**原生后续验证（2026-09-24）**：独立 Swift 策略测试可执行文件通过 12 个检查点；Helper release 重新编译并装配通过，真实进程的 stdio 长度帧 `health` 握手通过（未读 AX/截图）。`select_text` 的 `extend` 模式已有 AX 选区合并实现，但测试只覆盖纯逻辑，不代表真实 App 交互成功。Command Line Tools 中的 XCTest 缺失且 Swift Testing 宏插件增量编译不稳定，故测试入口不依赖二者。签名、公证、TCC、窗口截图与真实 AX 动作仍待实机验收。

**真窗口 E2E（2026-10-05 / 修复 2026-10-06）**：新增 `apps/desktop/test/e2e/ui/computer-use.spec.mjs`（假网关 7 例）与
`computer-use.real.spec.mjs`（真模型 3 例）。原生 Helper 由测试注入的假驱动顶替
（`ServiceHostOptions.computerUse`，发货入口不传；宿主准入与给 hook 的 `EVOWORK_CUA_HOST_READY` 改为同一个判定），
宿主 → 内核 → `cua_repl` MCP → 认证 socket → 准入 / 审批 → 状态条 / 时间线都是真的。**这些结果不证明 AX、截图、TCC、签名或物理输入中断**（CU-R1 / R4 / R11 不变）。

- **已在真窗口验过**（CU-R7 / R9 / R10 的一部分）：发布闸门三处一致（设置页如实说明且不能启用、内核配置 `enabled = false`、模型请求里没有任何 `cua_repl` 工具）；先告知后读取（同意前 Helper 未被调用）；终端 / 系统设置不进 `list_apps`、点名时读取前 `POLICY_DENIED` 且不弹准入卡；准入卡三个范围；「正在使用」状态条与停止控制（停止后的读取返回 `USER_STOPPED`，Helper 不再被调用）；时间线读取项默认隐藏、主动查看 / 收起；审计无 AX 正文；拒绝告知后 Helper 零调用且不再追问；「始终允许」进设置页、撤销即时生效并清掉落盘记录。内核确实把 `_meta.threadId / sessionId` 交给 MCP（`core/src/mcp_tool_call.rs` 的 `with_mcp_tool_call_ids_meta`）。
- **缺陷一（已修，2026-10-06）**：内核的 MCP 工具审批是**空表单** elicitation（`requestedSchema.properties = {}`，`_meta.codex_approval_kind = "mcp_tool_call"`，`build_mcp_tool_approval_elicitation_request`），适配层原先只认单个枚举字段，卡片显示「此授权表单暂不支持，无法批准」、`toWireReply` 把 accept 改写成 decline —— 「请求批准」档下电脑操控的写动作永远落不下去（任何需审批的 MCP 写工具都一样）。现在适配层认出它（`approvals.ts` 的 `mcpToolApproval`），同意回 `accept` + 空 content（内核读作 Approved），「本次任务内都允许」只在内核给了 `persist: session` 时提供；内核先发 `item/started` 再问，适配层据此认回那次调用（`lookupMcpToolCall`），卡片按「需要你确认」画：影响「电脑操控将在 <App> 上<动作>」、范围列目标与将发送的内容（§7.4），不再显示内核的英文兜底句（`main/mcp-tool-approval-view.ts`）。电脑操控的写动作仍只能一次一批（内核对 `writes` 档会把 session 降回一次）。
- **缺陷二（已修，2026-10-06）**：「完全访问」是 `granular` 策略，内核只在 `never` 时自动放行 MCP 写工具，这一档下写动作照样弹卡，与 §7.3 不符。现在由宿主的完全访问代答（`renderer-bridge.ts` 的 `fullAccessApprovalReply`，与命令 / 文件改动同一处）放行内核的 MCP 工具审批；内容告知、应用准入与硬禁止不受影响（见 10 §2.4）。这次旧行为随后由 P0 补齐独立业务确认，见 CU-R12 和下节，未知用途默认确认。
- **缺陷三（已修，2026-10-06）**：宿主对认不出的 `app` 一律回 `POLICY_DENIED`，MiMo flash 把显示名 `TextEdit` 当 id 传入后按 SKILL 立即停下、告诉用户「被策略拒绝」。现在认不出的回 `APP_NOT_FOUND`（硬禁止的仍是 `POLICY_DENIED`），错误里带一句给模型的短说明（§5.3 的 `message`）；11 个工具补了 `description`（`app` 填 bundle id、写动作带最新 `state_id` 并重读），SKILL 补了 `APP_NOT_FOUND` 的处理。
- **审计缺口（已补，2026-10-06）**：用户点「停止控制」记一条 `stop_control / USER_STOPPED`，停止后被挡下的调用也记；回合正常结束不算用户停止。
- **仍未做（2026-10-06 记入，逐项在上表）**：CU-R12 的正式原生与全类别矩阵验收；「帮我批准」档、真模型多轮比例、flash 那轮「点拒绝卡片不消失」、同一连接器并行调用时审批卡认不出参数（CU-R7）；真 Helper 内容的留存与删除（CU-R8 / R9）；缺组件 / 缺 TCC / 模型不支持 / 企业禁用的真窗口状态（CU-R10）；原生与发布前置不变（CU-R1–R6、R11）。另有一条不属于电脑操控、但由这轮改动引出的：新的 MCP 工具审批卡对**所有**连接器生效，改动后还没有重跑全部真窗口用例，也没有用别的连接器（如浏览器）在真窗口里走过这张卡（见 [status §6.1](../status.md) 的「10 安全与权限 UX」一行）。
- **真模型（MiMo v2.6 flash / pro，假 Helper）**：两者都会先读 `SKILL.md`。**修复前**：「写动作被拒」flash 4/5、pro 1/1（flash 那 1 次是写动作的卡点「拒绝」后一直没消失、回合 8 分钟超时，重跑 3 次未复现，原因未查清；用例已改为同一张卡连点三次不消失就当场报错并留证）；「点名要终端」flash 3/3、pro 1/1；「写动作被批准」0/4（缺陷一挡住 3 次，flash 1 次先撞上缺陷三）。**修复后（2026-10-06，最终构建）**：flash 3/3、pro 3/3 —— 「写动作被批准」两者都是 读 TextEdit → 带最新 `state_id` 的 `set_value` → 重读 → 回复「已改为…，未保存」；「写动作被拒」读一次、试一次、停下并如实说没改；「点名要终端」不调电脑操控、说明限制并征求改用受控 shell。真模型是概率性的，这是各一轮的结果。

## 2026-10-06 · P0/P1 实现约定

- CU-R12：业务风险由宿主根据原生 inspect_action 的目标角色、标签与按键/输入方式判定；当前窗口正文供用户核对，模型不能声明低风险。关键词仅用于描述类别；未识别的动作默认逐次确认。仅明确的本地 TextEdit 文本编辑、选择、滚动和有限导航可跳过额外业务确认；验证码直接拒绝。三档均使用独立单枚举 elicitation（confirm / deny），不被普通 MCP 工具审批的完全访问代答覆盖。卡片说明应用、目标、类别、输入内容及当前界面上下文；审计不记录正文。审批前后重验原生状态，变化则拒绝；许可不缓存、不迁移到下一次动作。
- CU-R3/R5：图像能力从已有模型能力表解析；截图只有图像模型可请求。截图成功才开放窗口坐标，AX 不足或任务需要视觉判断时允许请求截图。完整鼠标动作绑定窗口、截图、状态时效和物理输入中断；拖拽有距离/时长预算且中断时释放按键。
- browser：补有状态元素定位、点击、输入、按键、滚动与显式下载。网页正文不提供授权；网页 origin 准入与敏感/未知写动作通过连接器 elicitation 单独确认，上传继续拒绝。自动下载默认拒绝，显式下载单次确认并写入系统下载目录；跨 origin 导航重新确认，拒绝不回退 Computer Use。首版仍用独立浏览器 profile，不继承用户 Chrome 登录态，也不开放模型任意 JS/CDP。
- 发布闸门保持关闭，编译与自动化检查不代替正式签名、公证、真实 AX/TCC/中断/删除验收。

### 2026-10-06 · P2 实施约定

- **可信来源**：只有桌面发送入口启动的本次根任务回合可以控制电脑；来源不从工具参数或“没有 automation_id”推断。授权只留内存并绑定 turn id；回合结束、重启和未知自动续跑清除。排队回合在未证明提交来源前拒绝电脑操控，不能继承上一回合。
- **企业策略**：过期策略包的只读状态继续禁止电脑操控；通过适配层 `configRequirements/read` 读取内核有效策略，同时读取 EvoWork 自有 requirements 文件；逐层合并总开关、持久审批、默认应用访问和 bundle id。任何一层 deny 优先；策略读取失败或形状无效时保守拒绝。管理员 allow 只解除禁令，不替用户同意界面传输、应用准入或动作。锁屏仍禁止。
- **应用发现**：枚举前台类型的运行中应用；原生验证进程动态签名与磁盘签名、bundle id 和签名标识一致。类别只基于受信签名身份的已知应用表，未知返回 unknown 并拒绝激活/读取。扩展办公应用覆盖；终端、凭据、系统、自身、远程桌面和浏览器分别分类。浏览器原生回退继续关闭，不能绕过 CDP 的 origin/动作拒绝。
- **权限与恢复**：系统辅助功能、屏幕录制、组件连接和企业许可分别可见；AX-only 不要求屏幕录制。每次调用前复查健康状态，撤销辅助功能立刻停机、注销工具配置；设置允许重新检查组件和权限。系统设置链接只能打开固定权限页，不替用户授权。状态条显示本回合已尝试的写动作数及 100 次上限。
- **平台边界**：本轮默认按现有 macOS 首发实施，Windows UIA 与 Linux Wayland/X11 仍需独立驱动项目及真机验收；设置明确显示对应驱动尚未提供。发布闸门保持 false，不将测试驱动结果当成原生发布凭据。

P2 发现并修复三类停止恢复问题：健康检查不得覆盖“控制已停止”提示；异步上下文返回后必须登记已停止回合，阻止同回合下一次调用重新告知；多个状态查询共用同一次健康检查，避免把 Helper 忙误报成组件损坏。三项均先复现失败再修复，分别见停止状态、异步策略生命周期和权限检查并发单测。真实应用身份元数据探针的失败/修复记录不代替 AX/TCC 或正式签名宿主正向调用。

### 2026-10-06 · 用户指定应用扩展

按用户要求，在既有 macOS 原生 AX/截图通道支持微信、企业微信、印象笔记、WPS Office 和 Thunderbird；本项不新增连接器、OAuth、私有 API 或云端解析。入表身份依据本机已安装 App 的有效签名，不能按显示名或厂商 bundle 前缀泛化授权：

| 应用及已核对版本 | bundle / signing id | 发布者 Team ID |
|---|---|---|
| 微信 4.1.13 | `com.tencent.xinWeChat` | `5A4RE8SF68` |
| 企业微信 5.0.11 | `com.tencent.WeWorkMac` | `88L2Q4487U` |
| 印象笔记 9.8.7 | `com.yinxiang.Mac` | `7D498F54KM` |
| WPS Office 12.1.28496 | `com.kingsoft.wpsoffice.mac` | `YK4WKE5WAM` |
| Thunderbird 153.3.1 | `org.mozilla.thunderbird` | `43AQ936H96` |

只有上述身份对、受信签名链及磁盘/实际运行进程校验均通过，才归入 ordinary 并进入用户应用准入。错误/缺失发布者、签名标识不一致、其它同发布者应用仍拒绝。现有企业 deny、内容传输告知、准入审批、截图能力要求与敏感动作单次确认继续生效；消息/邮件发送、Enter/带换行输入、文档分享/删除/付款不被完全访问代答。用户指定的这五个应用属于本轮原生支持范围，不扩展 Q9 的连接器范围。发布闸门保持关闭，元数据与假 Helper 测试不代表真实消息/邮件发送、笔记或 WPS 文档编辑已验收。

### 2026-12-07 · 第一阶段可用性增强（对标通用桌面操控体验，发布闸门仍保持关闭）

在守住既有零信任安全与隐私底线的前提下，完成四项核心可用性增强（仍保持 `releaseVerified=false`，不绕过正式签名/公证与真机 TCC 验收）：

1. **放开 21 个硬编码应用白名单，升级为“硬禁止黑名单 + 防冒充校验 + 通用受信签名应用准入”**：
   - `AppPolicy.swift` 与 `services/policy/src/computer-use.ts` 同步扩展硬禁止类别覆盖面（新增 Tabby/WezTerm/Hyper/Rio 终端、Bitwarden/KeePassXC/Dashlane/LastPass/Enpass/Authy 密码库、ToDesk/向日葵/RustDesk/VNC 远程桌面、Installer/CoreAuthA 系统组件以及 Opera/Vivaldi/Orion/Chromium 浏览器隔离）。
   - 保留 `com.apple.*` 必须 Apple 官方签名以及 Microsoft Office / 微信 / 企业微信 / 印象笔记 / WPS / Thunderbird 的固定发行商 Team ID 防冒充校验。
   - 其余通过 `proof(app)` 受信签名链、运行进程与磁盘可执行文件一致且持有合法 10 位 Apple Developer Team ID（或 Apple 官方签名）的常规桌面应用统一归入 `ordinary`，进入“默认 deny → 用户逐应用准入（CDHash 绑定）+ 企业 `requirements.toml` deny 优先”链路，覆盖企业自研及长尾无 API 客户端。
2. **细化业务动作风险分级，收敛常规操作的过度弹窗**：
   - `services/policy/src/computer-use-action.ts` 将所有已准入应用内明确可编辑控件（`AXTextArea`/`AXTextField`/`AXSearchField`/`AXComboBox`/`AXCell`）的无换行文本编辑（`set_value`/`paste`/`type_text`）、只读快捷键（`Meta+A`/`Meta+C` 及可编辑区 `Meta+Z`/`Meta+Shift+Z`）、基于明确 `element_index` 的无害导航/选择控件点击以及明确只读/导航标签按钮归入常规编辑或导航流转，不再仅豁免 TextEdit。
   - 同时扩展高危关键词（补齐登录/授权/下单/结算/注销/转发/回复），守住发送、提交、删除、付款、预约、上传、账号/权限、安装、高影响提交、`Enter`、带换行输入、纯坐标盲点及模糊用途按钮（如“继续”“确定”）的三档强制单次确认，验证码继续直接拒绝。
3. **优化截图与 AX 状态重验，消除光标闪烁/角落跳秒引发的高频 `STALE_STATE`**：
   - `NativePolicy.swift` 与 `HelperMain.swift` 用低分辨率灰度网格签名（整窗 16×16 + 目标坐标局部 8×8 patch 平均绝对差与变动格占比校验）取代 PNG 逐字节 SHA-256 全等校验；元素动作改用 `ElementSnapshot`（角色/语义/可用态 + ≤ 2pt 位置容差）校验，并在宿主 `inspect_action` 确认目标稳定（`targetUnchanged: true`）时允许免确认常规动作容忍窗口无关角落微变。
   - 高风险确认卡在审批前后依然严格比对窗口、目标与展示给用户的完整核对内容，防止 TOCTOU 替换。
4. **精准化物理输入中断（对齐 §6.3）**：
   - `shouldInterruptForUserInput`（`NativePolicy.swift`）收敛 `CGEvent.tapCreate` 回调：Esc 全局急停；真实点击/拖拽/滚轮仅在命中被控窗口（或正在执行指针动作）时中断；普通键盘输入仅在被控应用处于前台时中断；空闲 `mouseMoved` 与单按修饰键不再误杀，指针动作期间用户主动大幅抢夺鼠标（> 24pt）立即中断。

**本轮验证（2026-12-07）**：Swift 原生策略测试全部通过；macOS arm64 Helper release 编译装配通过（338 KiB，满足 20 MiB 预算）；真实 Helper `health` 握手与非受信父进程拒绝通过；真实运行进程签名探针通过（`finderVerified=true`，本机 5 个签名常规应用识别为 `ordinary`、1 个终端隔离为 `terminal`、1 个非受信应用拒绝）；`policy` / `computer-use` / `desktop` 共 8 组 106 项单测、全仓 `tsc --build`、测试类型检查、ESLint、Prettier 与 K1 补丁预算（0 新增内核补丁）全部通过。正式 Developer ID 签名公证、真实 AX/TCC/物理中断矩阵与真删除磁盘验收（CU-R1/R2/R4/R8/R11）仍待在有签名证书的真机闭环后方可翻转 `releaseVerified`。

### 2026-12-08 · 第二阶段软件侧增强（PiP 画中画 + 后台并行 + 启动应用/多窗口 + AX Diff + macOS 授权引导）

1. **AX 增量 Diff 落地（[diff.ts](../../services/computer-use/src/diff.ts)）**：
   - `get_app_state` 针对同一应用同一窗口的连续读取计算行级增量 Diff（无变化返回紧凑 `UNCHANGED`；局部变化仅输出增删行并携带 `base_state_id`；无基线、切窗口、显式 `disable_diff=true` 或差异体积 ≥ 75% 时自动回退全量快照），显著降低长任务上下文消耗。
2. **启动应用与多窗口切换（[protocol.ts](../../services/computer-use/src/protocol.ts) · [HelperMain.swift](../../apps/computer-use-macos/Sources/EvoWorkComputerUse/HelperMain.swift)）**：
   - 工具面由 11 个扩展为 13 个：新增只读工具 `list_windows`（枚举目标应用在屏非最小化窗口及 `windowId`）与受控写工具 `launch_app`（启动前由 Helper 对已安装包执行静态签名验签与分类，硬禁止应用在启动前即拒绝，常规应用仍须过企业策略与用户逐应用准入，支持 `background=true` 后台启动）。
   - `get_app_state` 支持 `window_id` 精确指定窗口与 `resolveWindowNumber` 重叠消歧。
3. **后台不抢焦点并行模式（[NativePolicy.swift](../../apps/computer-use-macos/Sources/EvoWorkComputerUsePolicy/NativePolicy.swift) · `HelperMain.swift`）**：
   - `get_app_state(background=true)` 不调用 `target.activate()`，结合 `SCContentFilter(desktopIndependentWindow:)` 支持非前台窗口独立截图。
   - 通过 `supportsBackgroundAction` 严格分流：纯 AX 语义动作（单次左键 `AXPress`、`set_value`、`perform_secondary_action`、`select_text`）支持后台执行；硬件事件注入动作（坐标点击、双击/右键、`type_text`/`paste`/`press_key`/`scroll`/`drag`）在目标不在前台时保守拒绝（`STALE_STATE`），绝不向用户当前工作的其他应用盲注键鼠事件。
4. **侧边画中画（PiP）小窗 + 原生窗口高亮边框与无焦点 HUD（[computer-use-pip.tsx](../../apps/desktop/src/renderer/components/computer-use-pip.tsx) · `HelperMain.swift`）**：
   - 桌面渲染层新增纯 token 样式的可折叠侧边画中画小窗，实时展示当前应用、前台/后台并行模式徽标、动作计数、最新窗口预览（仅内存态、停止控制即清空）、最近 5 条脱敏操作步骤与一键停止控制。
   - 原生 Helper 新增无焦点透明窗口高亮边框（`ignoresMouseEvents=true`）与系统级 `.nonactivatingPanel` 悬浮停止条，用户切去其他应用时仍可实时查看与一键急停；审批暂停或停止时自动隐藏。
5. **macOS 系统授权防坑引导（`HelperMain.swift` · [service-host.ts](../../apps/desktop/src/main/service-host.ts) · [settings.tsx](../../apps/desktop/src/renderer/views/settings.tsx)）**：
   - Helper 新增受父进程签名保护的 `request_permissions`（调用 `AXIsProcessTrustedWithOptions` / `CGRequestScreenCaptureAccess`）；打开系统权限设置页前宿主先主动触发清单登记，设置页显眼提示勾选 **`EvoWork Computer Use`**（勿只勾主程序）及录屏授权后重新检查/重启生效。

**本轮验证（2026-12-08）**：Swift 原生策略测试全通过；完整 `pnpm run build` 通过（arm64 Helper 413 KiB）；真实 Helper `health` 握手与非受信父进程拒绝通过；13 组 231 项单元/组件/样式守卫测试（含 `styles.test.ts` 33/33、PiP 组件测试、AX Diff 与宿主测试、`electron-entry-port.test.ts`）全绿；`computer-use.spec.mjs` 12/12 真 Electron 窗口确定性回归全绿（含 PiP 实时显示与停止清理、AX Diff 连续观测、Enter 敏感确认）；K1 补丁预算 0 新增。发布闸门 `releaseVerified=false` 继续保持，待正式 Developer ID 签名与真机 TCC/AX 矩阵验收后关闭。
