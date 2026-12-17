# 27 · Windows 电脑操控（Computer Use）设计

> 状态：**Draft v0.2，CUW-Q1–Q12 已全部确认。W0–W3 代码已接入，Windows 真机验证待做，生产入口保持关闭。**
> 更新日期：2026-12-16（v0.2 2026-12-15，初稿 2026-12-14）
> 适用基线：EvoWork `e3750523`；Codex 签出同 [12](12-computer-use.md)
> 关联文档：[12 电脑操控](12-computer-use.md)（macOS 首版，本文的上位设计）· [10 安全与权限 UX](10-security-permissions-ux.md) · [05 插件](05-experts-skills-connectors.md) · [总纲](../evowork-on-codex-design.md)

## 实现进度（2026-12-16）

- W0–W1 已接入双向验签、句柄限制、作业对象、命名管道 DACL、企业 AUMID 与 Win32 规则、管理员拒绝和设置页。常规打包不含 Windows Helper，独立启动只提供健康检查。
- W2–W3 已实现应用与窗口枚举、UIA 读树、窗口截图、停止条、九种动作、审批复查、剪贴板恢复和中断。详见[原生实现与验证步骤](../../apps/computer-use-windows/README.md)。模型工具名与结果码不变。
- 当前实现暂按 CUW-Q5 B 限制未签名程序，资源管理器已写窗口类和位置检查，CUW-Q7 评审前整体拒绝。§14 保留 2026-12-14 的基线记录。
- macOS 已做 Windows x64 交叉检查。Windows 本机编译链接、签名启动、管道隔离、原生桌面用例、输入与中断及发布矩阵均未验收。

## 0. 一句话结论

Windows 版沿用 12 的全部上层：`cua_repl` 固定工具面、宿主准入与审批、状态机、留存与审计、设置页与状态条。
新增一个**随包分发的 Rust 原生 Helper**（UI Automation 读树、Windows Graphics Capture 截图、
`SendInput` 注入、低级钩子检测物理输入），以及宿主里按平台分开的身份、启动校验、策略和文案。

这是 CU-Q1 明确排除在 macOS 首版之外的独立能力（12 §13：另需 4–6 人周）。在本文 §12 的验收全部通过之前，
Windows 继续显示「Windows UIA 电脑操控驱动尚未提供。」，不注册工具。

**实施与发布分开判断。** W0 验证通过后即可继续 W1–W4，无需等待 macOS 首版发布。当前暂不签名，维持按用户安装。
这允许开展原型验证，但无法通过 §4.2 的正式启动校验，也不满足 §3 CU-D-W5 的管理员窗口支持条件。

决策见[总纲 §10.1.12](../evowork-on-codex-design.md) 和本文 §13，现有代码缺口见 §14。

---

## 1. 目标与非目标

### 1.1 目标

- 支持 x64 Windows 10 22H2 和 Windows 11 22H2+。在这些系统上用自然语言操作用户明确允许的桌面应用，体验与 macOS 一致：读状态 → 按元素操作 → 重读。
- 不改 `cua_repl` 工具名、参数和结果码；模型、技能、审批卡只在文案上区分平台。
- 不修改 Codex 内核（K1）；不给 Electron 渲染进程新增任何系统能力。
- 企业可以用内核已有的 `computer_use.windows`（AUMID、发布者/产品/可执行文件）做 allow/deny。

### 1.2 非目标

- 不以管理员身份运行 EvoWork 来获得操控权限。管理员窗口仅在满足 CU-D-W5 后支持。
- 不操作安全桌面：UAC 确认、Ctrl+Alt+Del、锁屏、登录界面。
- 不操作终端、PowerShell、Windows 设置、控制面板、凭据管理器、注册表编辑器、任务管理器等（见 §6.2）。
- 不做浏览器原生回退。网页仍走浏览器连接器（12 CU-D8 的回退在 macOS 也未开放）。
- 不支持 ARM64 Windows 首版；不支持 Windows Server、远程桌面会话内操控。

---

## 2. 与 macOS 实现的对照

| 能力 | macOS（现有） | Windows（本文） |
| --- | --- | --- |
| 原生进程 | `EvoWork Computer Use.app`（Swift，LSUIElement） | `EvoWorkComputerUse.exe`（Rust + `windows` crate，无窗口子系统） |
| 界面树 | AXUIElement | UI Automation（`IUIAutomation`，Control View + CacheRequest） |
| 元素动作 | AXPress / AXValue / AXShowMenu … | Invoke / Value / Toggle / ExpandCollapse / SelectionItem / Scroll / Text 模式，LegacyIAccessible 兜底 |
| 密码字段 | `AXSecureTextField` | UIA `IsPassword` 属性 |
| 截图 | ScreenCaptureKit | Windows Graphics Capture（按窗口），`PrintWindow(PW_RENDERFULLCONTENT)` 兜底 |
| 输入注入 | CGEvent | `SendInput` |
| 物理输入中断 | CGEventTap | `WH_MOUSE_LL` / `WH_KEYBOARD_LL`，以 `LLMHF_INJECTED` / `LLKHF_INJECTED` 区分注入与真人 |
| 应用身份 | bundle id + 签名标识 + Team ID + CDHash | 打包应用：AUMID + 包发布者；Win32：Authenticode 签名者 + 版本资源 ProductName + 可执行文件名 |
| 系统权限 | TCC 辅助功能 / 屏幕录制 | 无对应授权弹窗；受 UIPI 完整性级别约束（见 CU-D-W5） |
| 锁屏 | `CGSessionCopyCurrentDictionary` | `WTSRegisterSessionNotification` + 当前输入桌面是否为 `Default` |
| 遮罩与停止条 | 透明 `NSPanel` | 置顶分层窗口（`WS_EX_LAYERED \| WS_EX_TRANSPARENT \| WS_EX_NOACTIVATE`），`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` 不进截图 |
| 宿主 ↔ MCP | Unix socket（0700 目录） | 命名管道 `\\.\pipe\ew-cua-<pid>-<random>`（宿主已有，`computer-use-host.ts:184-185`） |
| 宿主 ↔ Helper | 继承 stdio 长度帧 | 相同 |
| 启动校验 | `codesign` + 同 Team ID | 正式启用要求 `WinVerifyTrust` + 与 EvoWork.exe 同一签名证书，当前未满足 |

---

## 3. 设计决策

### CU-D-W1 · 同一协议，独立 Helper

Helper 只实现 12 §5 的原生方法，帧格式、`protocolVersion = 1`、结果码与 macOS Helper 完全一致：

```text
health · list_apps · inspect_installed_app · launch_app · request_permissions(空操作)
list_windows · get_app_state · inspect_action · pause_for_approval · window_identity
click · drag · paste · perform_secondary_action · press_key · scroll · select_text · set_value · type_text
```

宿主据此复用 `ComputerUseSession`、diff、准入、审批前后重验，不为 Windows 另写一套状态机。
`services/computer-use` 的 `WindowIdentity` 字段沿用：`windowId` = HWND 的十进制字符串，`x/y/width/height` 为
**物理像素**，`scale` = `GetDpiForWindow / 96`。

### CU-D-W2 · 应用身份按 Windows 的两类程序分开

| 程序类型 | `app`（给模型和企业策略用的规范 id） | `identity`（绑定授权的身份） |
| --- | --- | --- |
| 打包应用（MSIX/UWP，含 Win11 记事本、Windows Terminal、设置） | AUMID，例如 `Microsoft.WindowsNotepad_8wekyb3d8bbwe!App` | 包族名 + 包发布者 |
| 有 Authenticode 签名的 Win32 程序 | `exe:<发布者>/<产品名>/<文件名>`，全部小写 | 签名证书主题 + ProductName + 文件名 |
| 系统目录中由目录（catalog）签名的程序（如 Win10 的 `notepad.exe`） | 同上，发布者为 `microsoft windows` | 目录签名者 + ProductName + 文件名 |
| 无签名 Win32 程序 | `unsigned:<规范路径摘要>`（拟议） | 规范路径摘要 + 映像 SHA-256（拟议） |

打包应用与已签名程序分别匹配企业策略中的 `aumids` 和 `exes`（见 §6.4）。Helper 从实际进程的映像路径
（`QueryFullProcessImageNameW`）校验包身份或 Authenticode（`WinVerifyTrust`，含目录签名），再读版本资源。
签名身份不绑定文件哈希，避免正常更新导致授权失效。显示名、窗口标题、进程名均不能单独作为身份。

**CUW-Q5=C** 适用于目标应用。无签名应用同样提供「仅本次任务」「始终允许」和拒绝，支持撤销，遵守相同的硬禁止、企业规则和动作审批。
该决定不放宽 §4.2 对 EvoWork 与 Helper 的校验。

无签名应用缺少可验证的发布者。拟由 Helper 在本机绑定规范路径和文件摘要，启动后及动作前复核实际映像。
同一文件可复用持久授权，文件被替换或升级导致摘要变化时重新确认。不得把签名无效、已吊销或校验失败降级为无签名。
具体身份方案在 W0 验证。

### CU-D-W3 · 读树：Control View、按需缓存、带预算

- 使用 `IUIAutomation::CreateCacheRequest` 一次取回 Name、ControlType、AutomationId、BoundingRectangle、
  IsEnabled、IsOffscreen、IsPassword、HasKeyboardFocus 和所支持的模式，避免逐节点跨进程调用。
- 只遍历 Control View，跳过 `IsOffscreen = true` 的节点；预算沿用 12 §5.4：2,000 行 / 64 KiB，超出时截断并标注。
- `IsPassword = true` 的节点只输出 `passwordField`，不输出 Value，任何写动作直接 `POLICY_DENIED`。
- 元素编号是本次会话内的随机映射，不暴露 `RuntimeId` 或 HWND 以外的系统句柄。
- 单次读树设 5 秒上限。UIA 在目标进程卡死时会阻塞调用，超时返回 `TIMEOUT` 并放弃本次读取，不挂住 Helper。

### CU-D-W4 · 动作：元素优先，坐标必须绑定截图

- 元素动作优先走 UIA 模式：`click` → Invoke / Toggle / SelectionItem；`set_value` → ValuePattern；
  `select_text` → TextPattern 的 `FindText` + `Select`；`perform_secondary_action` → ExpandCollapse / RangeValue。
- 元素不支持对应模式时，才用元素中心坐标走 `SendInput`；纯坐标动作要求本次状态已有截图（与 macOS 相同）。
- 执行前重验：窗口 HWND、所属 PID、窗口矩形、DPI、前台窗口、目标元素快照；任何一项变化返回 `STALE_STATE`。
- 注入前确认目标窗口在前台且未最小化；`SendInput` 返回值小于事件数（被 UIPI 拦截）时返回 `POLICY_DENIED`，不重试。
- 坐标换算统一用物理像素：Helper 以 Per-Monitor DPI Aware V2 运行，模型给的窗口坐标按截图像素解释。

### CU-D-W5 · 申请 `uiAccess` 后有条件支持管理员窗口

CUW-Q6=B。目标是操作普通交互桌面上已授权的管理员窗口。EvoWork 主进程保持普通完整性，以管理员身份启动时仍拒绝启用电脑操控。
安全桌面、系统级界面和 §6.2 硬禁止应用始终不可操作。

- **当前构建**沿用按用户安装，暂不签名（CUW-Q3=C、Q4=A）。Helper 不声明 `uiAccess`，`list_apps` 隐藏管理员窗口所属的高完整性进程，显式请求在读取或操作前返回 `POLICY_DENIED`。
- **后续支持条件**按[微软 UIAccess 要求](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-securityoverview)核实辅助技术适用性。需要可信 Authenticode 签名、受保护的安装位置（如 Program Files）和清单声明。当前用户可写目录不能直接用于此组件。主程序维持按用户安装，单独部署受保护组件的可行性由 W0 评估。
- **运行时判定**还须核实启动账号、实际令牌与完整性级别能否访问目标。仅声明或取得 `uiAccess` 不保证能访问高完整性窗口。受保护组件与普通宿主的调用方验证、审批绑定和中断机制需另行验证。在这些条件满足前继续拒绝，不能通过关闭系统策略或提升整个宿主权限来实现。

### CU-D-W6 · 截图：WGC 优先，进不了截图的内容如实失败

- 首选 `Windows.Graphics.Capture` 的 `CreateForWindow(HWND)`，只截目标窗口，不截全屏。
- Win11 上调用 `GraphicsCaptureAccess.RequestAccessAsync(Borderless)` 去掉黄色捕获边框；Win10 无法去掉，边框在截图期间可见（见 CUW-Q1）。
- WGC 不可用时用 `PrintWindow(PW_RENDERFULLCONTENT)` 兜底。截图全黑（受 DRM 保护或硬件叠加层）时返回
  `requiresScreenshot = false` 并说明「此窗口内容无法截图」，不改用全屏截图。
- EvoWork 自己的遮罩和停止条设置 `WDA_EXCLUDEFROMCAPTURE`，不进入截图。
- 截图只在内存中编码为 PNG 返回，不写临时文件。

### CU-D-W7 · 剪贴板：恢复原内容，且不进剪贴板历史和云同步

`paste` 临时替换剪贴板时，除了沿用 macOS 的「完成或失败都恢复原内容」，还要阻止内容外泄到系统功能：

- 写入时同时放置 `ExcludeClipboardContentFromMonitorProcessing`、`CanIncludeInClipboardHistory = 0`、
  `CanUploadToCloudClipboard = 0` 三个格式，使 Win+V 历史和跨设备剪贴板不记录这段文字。
- 恢复时保存并还原原剪贴板的全部格式；原内容超过 16 MiB 或含无法复制的延迟渲染格式时，`paste` 改为 `POLICY_DENIED`，
  建议模型用 `set_value`。
- 恢复前若发现剪贴板序号已被用户改动（`GetClipboardSequenceNumber`），不覆盖用户的新内容。

### CU-D-W8 · 中断：真人输入一律停

低级钩子线程只做判定、不做耗时工作（钩子回调超过系统 `LowLevelHooksTimeout` 会被系统摘除）。以下任一事件立即停止本回合控制：

- 未带 `INJECTED` 标记的按键（修饰键单独按下除外）、点击、滚轮；
- 指针动作期间真人移动鼠标超过 24 像素；
- Esc 全局急停；
- 会话锁定、切换用户、远程会话断开、输入桌面不再是 `Default`；
- 前台切到硬禁止应用或 EvoWork 自身审批窗口。

钩子被系统摘除时视为中断。中断后释放所有按下的鼠标键和修饰键，目标 P95 < 500 ms（与 12 §12.3 相同）。

### CU-D-W9 · 按键名称

协议中的 `Meta+A/C/V/X/Z/S`、`Meta+Shift+Z` 在 Windows Helper 中映射为 Ctrl 组合（Ctrl+Shift+Z 映射为 Ctrl+Y）。
**Win 键永不发送**；Alt 组合、F 键不在枚举内。风险判定（`computer-use-action.ts:106、127、134`）按协议名判断，不受映射影响。
协议保留 `Meta+*`，工具说明注明「Meta 在 Windows 上是 Ctrl」（CUW-Q8=A）。

---

## 4. 总体架构

```text
┌──────────────────────────────────────────────────────────────────┐
│ EvoWork Renderer：设置卡 · 状态条 · 审批卡 · 时间线（不变）       │
└───────────────────────────┬──────────────────────────────────────┘
                            │ 既有 preload IPC
┌───────────────────────────▼──────────────────────────────────────┐
│ EvoWork Main（EvoWork.exe，普通完整性）                           │
│ computer-use-host：准入 · 审批 · 会话 · 审计（不变）              │
│ + Windows：Authenticode 启动校验、Windows 身份与硬禁止、文案      │
└──────┬─────────────────────────────────────┬─────────────────────┘
       │ 继承匿名管道 stdio（长度帧）         │ 命名管道 + 会话 token
       ▼                                     ▼
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ EvoWorkComputerUse.exe        │   │ cua_repl server.mjs（不变）  │
│ UIA · WGC · SendInput         │   │ 由 codex-app-server 启动      │
│ 低级钩子 · 剪贴板 · 遮罩      │   └──────────────────────────────┘
│ 不联网 · 不读写用户文件       │
└──────────────────────────────┘
```

### 4.1 随包位置与发布标记

维持 `perMachine: false`，主程序按用户安装到 `%LOCALAPPDATA%\Programs` 下。以下路径相对 EvoWork 安装目录，仅适用于普通 Helper。

```text
resources/computer-use/win-x64/EvoWorkComputerUse.exe
resources/computer-use/win-x64/release.json   # { protocolVersion, buildVersion, releaseVerified }
```

`electron-builder.yml` 在 `win.extraResources` 增加这一项（对应现有 `mac.extraResources`，`build/electron-builder.yml:66-69`）。
构建脚本强制写 `releaseVerified = false`；只有 §12 全部通过的正式签名构建才可以为 true，不能手改。

### 4.2 启动校验（宿主 → Helper）

以下为正式启用条件。CUW-Q3=C 期间保持 `releaseVerified = false`，不注册 Windows 电脑操控工具。
W0 可单独运行无签名原型，宿主链路可用测试替身验证。正式构建不提供跳过校验的开关。

1. 用 `WinVerifyTrust` 校验 `EvoWorkComputerUse.exe` 签名有效、未吊销，并取得叶证书指纹。
2. 校验当前 `EvoWork.exe` 的叶证书与之**相同**；任一未签名或不同则 `component-error`，不启动。
3. 校验 `release.json` 的 `buildVersion` 与应用版本一致。
4. 以 `CREATE_NO_WINDOW` 启动，只继承本次创建的匿名管道句柄（`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`），并放入
   `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 作业，EvoWork 退出时 Helper 随之结束。
5. 每次启动都重新校验，不缓存结果（Helper 位于用户可写目录，见 §14 第 2 条）。

### 4.3 反向校验（Helper → 宿主）

普通 Helper 只接受来自继承 stdin 的请求。正式启用时，父进程校验（取父 PID → 映像路径 → 签名与 Helper 相同）作为第二层：
单靠父 PID 或继承的管道无法证明调用方可信。管理员窗口支持需独立验证调用方，见 CU-D-W5。父进程校验失败时，除 `health` 外的所有方法返回 `POLICY_DENIED`
（对应 macOS 的 `trustedCaller()`，`HelperMain.swift:63-76`）。

---

## 5. 权限与状态

### 5.1 `health` 的 Windows 语义

下表描述普通 Helper。管理员窗口能力须按 CU-D-W5 单独判断，不能仅凭 `accessibility = true` 放开。

字段沿用，保持宿主与设置页不需要分支解析：

| 字段 | Windows 含义 |
| --- | --- |
| `accessibility` | UIA 可用，且 Helper 与 EvoWork 不是高完整性（CU-D-W5） |
| `screenRecording` | WGC 或 PrintWindow 至少一种可用 |
| 新增 `platform` | `"windows"`，宿主据此选择文案 |
| 新增 `integrity` | `"medium"` / `"high"`；`high` 时宿主拒绝启用 |

### 5.2 设置页

Windows 没有需要用户去系统设置里勾选的授权，设置页因此更简单：

| 状态 | 显示 | 可用 |
| --- | --- | --- |
| 当前尚未通过发布验收 | 「Windows UIA 电脑操控驱动尚未提供。」 | 无 |
| 已发布组件缺失、签名无效、版本不符 | 「组件缺失或签名无效，请重新安装 EvoWork。」 | 无 |
| EvoWork 以管理员身份运行 | 「请以普通身份重新打开 EvoWork 后再启用电脑操控。」 | 无 |
| 截图不可用 | 「截图不可用，将只用界面元素模式。」 | 仅 UIA |
| 企业禁用 | 沿用现有文案 | 无 |
| 普通 Helper 就绪 | 「可操作已授权的普通应用，暂不支持管理员窗口。」 | 普通窗口 |

隐藏「打开辅助功能设置」「打开屏幕录制设置」两个按钮；`openComputerUseSettings` 在 Windows 不打开任何系统页面
（现为 `x-apple.systempreferences:` 地址，`service-host.ts:2888-2889`）。

### 5.3 内容传输告知

文案与 12 §8.3 相同，另加一句 Windows 特有的说明：

> 截图期间，Windows 10 可能在被读取的窗口周围显示黄色边框。

### 5.4 完全访问档

Windows 已按 10 §7 停用完全访问（`evowork-full` 为 `allowed: false`）。因此 Windows 电脑操控只会出现「请求批准」与「帮我批准」两档，
12 §7.3 中完全访问那一行在 Windows 上不适用。12 CU-R12 的高风险动作单次确认照常生效。

---

## 6. 应用策略

### 6.1 优先级

与 12 §7.2 相同：硬禁止 > 企业规则 > 用户 allow/deny > 默认 deny > 本次任务授权。

### 6.2 Windows 硬禁止

在 `services/policy` 维护，与 macOS 的 `HARD_DENIED` 并列，结合 CU-D-W2 的身份、实际映像与应用类别判定，无签名应用也必须检查，无法可靠分类时拒绝；激活、读树、截图之前拒绝，`list_apps` 不返回。

| 类别 | 目标 |
| --- | --- |
| EvoWork 自身 | `EvoWork.exe`、`EvoWorkComputerUse.exe`、内核与网关子进程 |
| 终端与命令行 | `cmd.exe`、`powershell.exe`、`pwsh.exe`、`conhost.exe`、`OpenConsole.exe`、Windows Terminal（AUMID `Microsoft.WindowsTerminal_8wekyb3d8bbwe!App`）、`wsl.exe`、`bash.exe`、`mintty.exe`、`wezterm-gui.exe`、`alacritty.exe` 等 |
| 系统设置与管理 | Windows 设置（`windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel`）、`control.exe`、`mmc.exe`（含服务、组策略、计算机管理）、`regedit.exe`、`taskmgr.exe`、`msconfig.exe`、`SecHealthUI`（Windows 安全中心）、`systemsettings.exe` |
| 凭据 | 凭据管理器、KeePass、KeePassXC、1Password、Bitwarden、Dashlane、Enpass、Authy、`credwiz.exe` |
| 远程桌面 | `mstsc.exe`、快速助手、TeamViewer、AnyDesk、ToDesk、向日葵、RustDesk、RealVNC |
| 浏览器 | Chrome、Edge、Firefox 等：分类为 `browser`，回退未开放时同样拒绝 |
| 安全桌面 | `consent.exe`、`LogonUI.exe`：UIPI 已使其不可达，仍列入以防误判 |

### 6.3 资源管理器的特殊处理

`explorer.exe` 同时承载文件资源管理器、桌面、任务栏和部分控制面板页面，**按进程身份无法区分**。规则：

- 只接受窗口类为 `CabinetWClass` 的窗口，并且其当前位置是文件系统路径（通过 Shell 的 `IShellWindows` 读取位置）。
- 位置是控制面板、「此电脑」等非文件系统 Shell 命名空间，位置无法确认，或窗口导航到这类位置时，返回 `POLICY_DENIED` 并结束控制。
- 桌面（`Progman` / `WorkerW`）与任务栏（`Shell_TrayWnd`）不可操作。

首版支持以上文件系统窗口（CUW-Q7=A）。位置判断必须先通过安全评审，未通过则整体拒绝 `explorer.exe`，并记录验收范围的变更。

### 6.4 企业策略

实现 `computer_use.windows` 的解析（§14 第 1 条）：

```toml
[computer_use]
default_app_access = "deny"

[computer_use.windows.aumids]
"Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" = "allow"

[[computer_use.windows.exes]]
publisher_name = "Tencent Technology(Shenzhen) Company Limited"
product_name = "WeChat"
binary_name = "Weixin.exe"
access = "deny"
```

匹配时发布者、产品名不区分大小写；`binary_name` 省略表示匹配该发布者该产品的所有可执行文件。任何一层 deny 优先；
解析失败时与 macOS 一致，整体保守拒绝。无签名程序不得借用自报的发布者匹配 `exes`，无匹配时遵从企业默认策略。

---

## 7. 时序

与 12 §6 相同，只在两处有差别：

1. **首次读取**：没有系统授权等待；普通 Helper 报告 `health.integrity = high` 时拒绝启用。管理员窗口未满足 CU-D-W5 时，在读取前返回 `POLICY_DENIED`。
2. **执行动作**：注入前确认前台窗口；`SendInput` 被 UIPI 拦截时返回 `POLICY_DENIED`，Helper 不切换其它方式重试。

---

## 8. 隐私、留存与审计

沿用 12 §8，额外约束：

- 审计不记录窗口标题、可执行文件完整路径（只记规范 id）。
- Helper 不写日志文件。安装时为 Helper 关闭 WER 本地转储（CUW-Q11=A），不修改其他应用的全局转储策略。
  [微软 LocalDumps 文档](https://learn.microsoft.com/en-us/windows/win32/wer/collecting-user-mode-dumps)说明配置位于 HKLM，独立于错误报告弹窗。
  W0 须验证按用户安装时如何处理已启用全局转储的机器。仅关闭弹窗不能作为验收证据。
- 剪贴板约束见 CU-D-W7。

---

## 9. 代码改动面

| 位置 | 改动 |
| --- | --- |
| `apps/computer-use-windows/`（新增） | Rust Helper（`windows` crate）源码、原生测试、`release.json` 生成 |
| `scripts/build-computer-use.mjs` | 按平台构建；Windows 产出 `build/computer-use/win-x64/` |
| `build/electron-builder.yml` | `win.extraResources` 加入 Helper；维持按用户安装，安装流程核验 Helper 的 WER 配置，正式签名时覆盖 Helper |
| `apps/desktop/src/main/computer-use-helper.ts` | 拆出 macOS / Windows 两个实现：路径、签名校验、启动方式 |
| `apps/desktop/src/main/computer-use-host.ts` | 平台闸门从 `=== 'darwin'` 改为「受支持平台列表」（`:239-250`、`:817`、`:970`、`:988`）；`requestPermission` 在 Windows 为空操作；Windows 文案 |
| `apps/desktop/src/main/service-host.ts` | `writeComputerUseConfig`（`:1572`）与 `EVOWORK_CUA_HOST_READY`（`:1898`）放开 Windows；`helperApp` 路径按平台（`:1586-1591`）；`openComputerUseSettings` 在 Windows 不跳转 |
| `services/policy/src/computer-use.ts` | Windows 硬禁止列表、无签名目标身份与持久授权匹配，`ComputerUseAppKind` 不变 |
| `services/policy/src/computer-use-requirements.ts` | 解析 `windows.aumids` / `windows.exes`（§14 第 1 条） |
| `services/computer-use/src/protocol.ts` | 工具说明去掉「bundle id」字样（`:42-45`），改为「list_apps 返回的 app 字段」，注明 Windows 的 Meta 映射 |
| `plugins/skills/computer-use/SKILL.md` | 描述不再限定 macOS；示例补 Windows 应用；`launch_app` 改为「填 list_apps 或 inspect 返回的 app」 |
| `apps/desktop/src/renderer/views/settings.tsx` | Windows 状态文案；隐藏 macOS 系统设置按钮 |
| `apps/desktop/test/e2e/ui/computer-use.spec.mjs` | 去掉 `platform() !== 'darwin'` 的整文件跳过，假 Helper 链路在 Windows 也跑 |

---

## 10. 测试

### 10.1 自动化

- **策略单测**：Windows 规范 id 解析、硬禁止、资源管理器位置判断、企业 `windows` 规则合并（含解析失败保守拒绝）。
- **宿主单测**：Windows 启动校验（未签名、证书不同、版本不符各一例）、普通模式拒绝管理员窗口、按键映射不发送 Win 键。
- **目标身份单测**：签名及无签名应用均验证单次授权、持久授权、撤销和企业拒绝。验证无签名文件被替换后旧授权失效，验签错误不能回退到无签名身份。
- **Helper 原生测试**：UIA 读树预算与密码字段抑制、DPI 坐标换算、剪贴板三格式与恢复、注入标记判定、元素快照重验。
- **真窗口 E2E（假 Helper）**：`computer-use.spec.mjs` 全部用例在 Windows 跑通，宿主使用命名管道。
- **真窗口 E2E（真 Helper，有桌面会话的 Windows 机器）**：记事本输入与保存、拒绝终端和设置、用户移动鼠标中断。

### 10.2 真机矩阵

| 维度 | 取值 |
| --- | --- |
| 系统 | Windows 10 22H2、Windows 11 22H2（最低版本）、Windows 11 24H2，均为 x64 |
| 缩放 | 100%、150%、双屏混合缩放 |
| 安装 | 全新安装；从上一版升级；用户目录含中文与空格 |
| 应用 | 记事本、文件资源管理器（§6.3）、Microsoft Office（Excel、Outlook）、微信、企业微信、WPS、钉钉 |
| 审批档 | 请求批准、帮我批准 |
| 模型 | 支持图片与不支持图片各一 |
| 安全软件 | Windows Defender；至少一款国内常见安全软件（见 §11 R3） |

---

### 10.3 首版应用任务

CUW-Q10=B 确定了必测应用。下表为建议用例，具体步骤在 W0 验证后定稿。使用测试账号和样例文件，逐项记录系统、应用版本、UIA 或截图路径、结果与失败原因。

| 应用 | 验收任务 |
| --- | --- |
| 记事本 | 输入三行文字并保存，重新打开核对 |
| 文件资源管理器 | 在文件系统目录重命名指定文件，导航到非文件系统位置后停止。若 §6.3 评审未通过，改验整个进程被拒绝 |
| Microsoft Office | Excel 修改并保存指定单元格，Outlook 创建草稿并核对正文 |
| 微信、企业微信、钉钉 | 三款应用分别定位指定测试会话，输入并核对草稿，不发送 |
| WPS | 在 WPS 表格中修改并保存指定单元格，重新打开核对 |

## 11. 风险

| # | 风险 | 缓解 |
| --- | --- | --- |
| R1 | 国内常用应用（微信、企业微信、钉钉、WPS）多为 Qt/自绘界面，UIA 树很浅 | 四款应用均须逐项验收。需要坐标时使用图片模型，无图片能力时验证明确提示并停止 |
| R2 | Chromium/Electron 应用的 UIA 树要等辅助技术被检测到才完整生成，首次读取可能为空 | 首次读取为空时等待 300 ms 重读一次；仍为空则 `requiresScreenshot = true` |
| R3 | 低级钩子 + `SendInput` + 读其它进程界面，与键盘记录器行为相似，可能被安全软件拦截或报毒 | 记录未签名原型的拦截情况，正式签名后重测，向主流厂商报备；验收矩阵包含安全软件；被拦截时如实显示组件错误 |
| R4 | UIA 调用在目标进程挂起时阻塞 | 每次调用有超时；超时后丢弃本次 UIA 对象，必要时重启 Helper |
| R5 | 用户目录中的 Helper 可被同一用户的其它程序替换 | 每次启动校验签名与证书一致（§4.2）；不签名不启用 |
| R6 | WGC 在 Win10 上无法隐藏黄色边框 | 保留 Windows 10 22H2 支持，在告知文案和真机验收中覆盖黄框 |
| R7 | 剪贴板历史或云剪贴板记录粘贴内容 | CU-D-W7 三个排除格式；验收时检查 Win+V 历史 |

---

## 12. 发布验收

CUW-Q12 允许 W0 通过后继续研发。CUW-Q3 暂不签名期间，第 2 项仍未满足，Windows 电脑操控保持关闭。

全部满足后，Windows 构建才可写 `releaseVerified = true`：

1. §13 的 CUW-Q1–Q12 已于 2026-12-15 全部书面确认。
2. EvoWork.exe 与 Helper 正式签名，签名证书相同；未签名构建不注册工具，已发布组件验签失败时显示组件错误。
3. §10.1 自动化全部通过；`pnpm run check` 全绿；本功能新增内核补丁为 0。
4. §10.2 矩阵在至少两台干净机器、一台升级机器上完成，保留截图与日志证据。
5. §10.3 各应用定稿后的任务逐项通过。另验用户移动鼠标后一次动作内停止，终端、设置和安全桌面在读取前被拒。
   普通模式拒绝管理员窗口。后续启用管理员窗口前另验 CU-D-W5 的全部前提、授权目标可操作、条件缺失时拒绝和中断生效。
6. 停止延迟 P95 < 500 ms；固定任务动作成功率 ≥ 90%，按应用分别记录；审计中无界面正文、标题和截图。
7. Win+V 剪贴板历史中查不到 `paste` 写入的内容。
8. 任务真实删除后，Windows 下的 rollout 与图片内容不可恢复（12 CU-R8 的同一验收在 Windows 上重做）。
9. 在系统默认设置和已启用全局 LocalDumps 的环境中分别验证安装与升级。模拟 Helper 崩溃，确认没有生成其 WER 本地转储，其他应用策略不变。

---

## 13. 已确认决策

2026-12-15 全部确认，已同步至[总纲 §10.1.12](../evowork-on-codex-design.md)。

| # | 选择 | 决策及边界 |
| --- | --- | --- |
| **CUW-Q1** | **B** | 同时支持 Windows 10 22H2 和 Windows 11 22H2+，首版 x64。 |
| **CUW-Q2** | **A** | Rust，使用 `windows` crate 构建原生 Helper。 |
| **CUW-Q3** | **C** | EvoWork 与 Helper 暂不签名，保留正式发布的同证书校验（§4.2、§12）。 |
| **CUW-Q4** | **A** | 维持按用户安装到 `%LOCALAPPDATA%\Programs`。 |
| **CUW-Q5** | **C** | 无签名目标应用与签名应用同等对待，包括「始终允许」。身份绑定见 CU-D-W2。 |
| **CUW-Q6** | **B** | 申请 `uiAccess` 后支持管理员窗口。实际访问条件见 CU-D-W5，当前未满足。 |
| **CUW-Q7** | **A** | 首版支持文件资源管理器，仅限文件系统位置。§6.3 安全评审未通过则整体拒绝。 |
| **CUW-Q8** | **A** | 保留 `Meta+*`，Windows 映射为 Ctrl，工具说明注明映射。 |
| **CUW-Q9** | **A** | WGC 失败时用 `PrintWindow` 兜底，不截全屏。 |
| **CUW-Q10** | **B** | 首版验收覆盖记事本、资源管理器、Office、微信、企业微信、WPS、钉钉。 |
| **CUW-Q11** | **A** | 安装时为 Helper 关闭 WER 本地转储，按 §12 验证。 |
| **CUW-Q12** | **独立排期** | W0 验证通过后即可继续 W1–W4，无需等 macOS 首版发布。 |

---

## 14. 核对中发现的现有代码缺口

以下是 2026-12-14 按 `e3750523` 核对的事实。Windows 当前未启用，所以它们**暂不构成线上问题**，但开启 Windows 之前必须处理。

1. **企业策略里的 `windows` 规则被静默忽略。** `computer-use-requirements.ts:47-48` 把 `windows` 列为合法键，所以不会报错；但后续只解析 `macos.bundleIds`（`:68-72`），`windows` 内容从未读取。企业写了 Windows 的 deny，宿主照样当作没有规则。Windows 开启后这会变成企业策略绕过，需按 §6.4 实现并补单测。
2. **Windows 安装包未签名，且装在用户可写目录。** 本机 `%LOCALAPPDATA%\Programs\EvoWork\EvoWork.exe` 的 Authenticode 状态为 `NotSigned`；`electron-builder.yml:91` 为 `perMachine: false`，打包仅在有密钥时签名。没有签名就无法做 §4.2 的同证书校验，Helper 也可被同一用户的任意程序替换。
3. **启动校验只有 macOS 实现。** `computer-use-helper.ts:58-61` 调用 `/usr/bin/codesign`，`:14-27` 读取 `.app/Contents/Resources/release.json`，`service-host.ts:1586-1591` 的 Helper 路径是 `.app`。Windows 需要独立实现，不能复用。
4. **命名管道的访问控制需要核实。** 宿主在 Windows 上用 Node 的 `net.createServer().listen('\\.\pipe\…')`（`computer-use-host.ts:184-185、954`），Node 不提供自定义 DACL 的接口；`mkdirSync`/`chmodSync` 对管道不起作用。当前靠 48 位随机名和 256 位会话 token 防护。需要实测同一用户、其它用户、低完整性进程能否连接或抢先创建同名实例，再决定是否需要原生辅助来创建管道。
5. **给模型的说明写死「bundle id」。** `protocol.ts:42-45`、`computer-use-host.ts:125` 的 `APP_NOT_FOUND` 提示、`SKILL.md` 的描述与 `launch_app` 步骤都要求 bundle id，并把能力描述为「macOS 桌面应用」。在 Windows 上会让模型填错 id。
6. **硬禁止列表只有 macOS bundle id。** `services/policy/src/computer-use.ts:11-49` 全是 `com.apple.*` 一类标识；Windows 需要 §6.2 的独立列表，并且分类必须来自 Helper 已验证的身份。
7. **设置与权限文案只有 macOS 语义。** `computer-use-host.ts:856` 要求「在系统设置中手动授予辅助功能权限」；`service-host.ts:2888-2889` 打开 `x-apple.systempreferences:`；设置页按钮文案指向「辅助功能」「录屏与系统录音」。
8. **锁屏判断依赖 Helper。** 宿主准入时 `locked` 固定为 `false`（`computer-use-host.ts:443`），锁屏拒绝完全由 Helper 返回 `SCREEN_LOCKED`。Windows Helper 必须实现 CU-D-W8 的会话与输入桌面检测，否则锁屏后的动作没有任何一层拦截。
9. **真窗口用例整文件跳过非 macOS。** `computer-use.spec.mjs:38-41` 在 Windows 上跳过全部 13 例，包括与原生无关的假 Helper 链路。宿主已按执行系统选择命名管道（`computer-use-host.ts:182-185` 注释），这些用例应先在 Windows 跑通，作为 W1 的起点。

---

## 15. 分阶段

**CUW-Q12 已确认。** W0 可在 macOS 首版发布前启动。W0 通过后即可继续 W1–W4，Windows 的发布验收独立按 §12 执行。

| 阶段 | 内容 | 预估 |
| --- | --- | --- |
| W0 技术尖刺 | UIA 读树与模式、WGC 与 PrintWindow、`SendInput` 与 UIPI、低级钩子判定、未签名目标的身份绑定、命名管道访问控制（§14 第 4 条）、签名与 `uiAccess` 前提、按用户安装与 WER 可行性 | 1 人周 |
| W1 宿主与策略 | 平台闸门、Windows 身份与硬禁止、企业 `windows` 规则、文案与设置页、假 Helper E2E 在 Windows 跑通 | 1–1.5 人周 |
| W2 只读链路 | Helper `health`/`list_apps`/`list_windows`/`get_app_state`/截图、遮罩与停止条 | 1–1.5 人周 |
| W3 动作链路 | 九个动作、剪贴板、中断、重验 | 1–1.5 人周 |
| W4 收口 | 打包、真机矩阵、§12 验收，正式签名前保留未通过项 | 0.5–1 人周 |

W0 用原型验证普通窗口的读树、截图、输入与中断，记录两代系统的兼容性、身份校验、管道隔离、WER 及受保护组件的可行性和限制。
若普通窗口主链路不可行或存在未解决的安全阻断，重新评估后续阶段。暂未取得正式签名证书不单独阻断研发。

表中沿用初稿估算，合计约 **4.5–6.5 人周**。W0 后按扩大的应用矩阵和管理员窗口支持方案重新估算。
