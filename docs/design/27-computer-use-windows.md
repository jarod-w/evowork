# 27 · Windows 电脑操控（Computer Use）设计

> 状态：**Draft v0.1，待评审。未实现，Windows 上电脑操控保持关闭。**
> 日期：2026-12-14
> 适用基线：EvoWork `e3750523`；Codex 签出同 [12](12-computer-use.md)
> 关联文档：[12 电脑操控](12-computer-use.md)（macOS 首版，本文的上位设计）· [10 安全与权限 UX](10-security-permissions-ux.md) · [05 插件](05-experts-skills-connectors.md) · [总纲](../evowork-on-codex-design.md)

## 0. 一句话结论

Windows 版沿用 12 的全部上层：`cua_repl` 固定工具面、宿主准入与审批、状态机、留存与审计、设置页与状态条。
新增的只有一个**随包签名的 Windows 原生 Helper**（UI Automation 读树、Windows Graphics Capture 截图、
`SendInput` 注入、低级钩子检测物理输入），以及宿主里按平台分开的身份、启动校验、策略和文案。

这是 CU-Q1 明确排除在 macOS 首版之外的独立能力（12 §13：另需 4–6 人周）。在本文 §12 的验收全部通过之前，
Windows 继续显示「Windows UIA 电脑操控驱动尚未提供。」，不注册工具。

本文 §13 列出评审前必须拍板的问题，§14 列出这次核对中发现的现有代码缺口。

---

## 1. 目标与非目标

### 1.1 目标

- 在 Windows 上用自然语言操作用户明确允许的桌面应用，体验与 macOS 一致：读状态 → 按元素操作 → 重读。
- 不改 `cua_repl` 工具名、参数和结果码；模型、技能、审批卡只在文案上区分平台。
- 不修改 Codex 内核（K1）；不给 Electron 渲染进程新增任何系统能力。
- 企业可以用内核已有的 `computer_use.windows`（AUMID、发布者/产品/可执行文件）做 allow/deny。

### 1.2 非目标

- 不操作**以管理员身份运行**的窗口，不申请 `uiAccess`，不提权（见 CU-D-W5）。
- 不操作安全桌面：UAC 确认、Ctrl+Alt+Del、锁屏、登录界面。
- 不操作终端、PowerShell、Windows 设置、控制面板、凭据管理器、注册表编辑器、任务管理器等（见 §6.2）。
- 不做浏览器原生回退。网页仍走浏览器连接器（12 CU-D8 的回退在 macOS 也未开放）。
- 不支持 ARM64 Windows 首版；不支持 Windows Server、远程桌面会话内操控。

---

## 2. 与 macOS 实现的对照

| 能力 | macOS（现有） | Windows（本文） |
| --- | --- | --- |
| 原生进程 | `EvoWork Computer Use.app`（Swift，LSUIElement） | `EvoWorkComputerUse.exe`（无窗口子系统，见 CUW-Q2） |
| 界面树 | AXUIElement | UI Automation（`IUIAutomation`，Control View + CacheRequest） |
| 元素动作 | AXPress / AXValue / AXShowMenu … | Invoke / Value / Toggle / ExpandCollapse / SelectionItem / Scroll / Text 模式，LegacyIAccessible 兜底 |
| 密码字段 | `AXSecureTextField` | UIA `IsPassword` 属性 |
| 截图 | ScreenCaptureKit | Windows Graphics Capture（按窗口），`PrintWindow(PW_RENDERFULLCONTENT)` 兜底 |
| 输入注入 | CGEvent | `SendInput` |
| 物理输入中断 | CGEventTap | `WH_MOUSE_LL` / `WH_KEYBOARD_LL`，以 `LLMHF_INJECTED` / `LLKHF_INJECTED` 区分注入与真人 |
| 应用身份 | bundle id + 签名标识 + Team ID + CDHash | 打包应用：AUMID + 包发布者；Win32：Authenticode 签名者 + 版本资源 ProductName + 可执行文件名 |
| 系统权限 | TCC 辅助功能 / 屏幕录制 | 无对应授权弹窗；受 UIPI 完整性级别约束（见 §5.4） |
| 锁屏 | `CGSessionCopyCurrentDictionary` | `WTSRegisterSessionNotification` + 当前输入桌面是否为 `Default` |
| 遮罩与停止条 | 透明 `NSPanel` | 置顶分层窗口（`WS_EX_LAYERED \| WS_EX_TRANSPARENT \| WS_EX_NOACTIVATE`），`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` 不进截图 |
| 宿主 ↔ MCP | Unix socket（0700 目录） | 命名管道 `\\.\pipe\ew-cua-<pid>-<random>`（宿主已有，`computer-use-host.ts:184-185`） |
| 宿主 ↔ Helper | 继承 stdio 长度帧 | 相同 |
| 启动校验 | `codesign` + 同 Team ID | `WinVerifyTrust` + 与 EvoWork.exe 同一签名证书 |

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
| 无签名程序 | 见 CUW-Q5 | 见 CUW-Q5 |

这与内核企业约束的形状一一对应（`codex-rs/config/src/computer_use.rs:21-35`：`aumids`、`exes[{publisher_name, product_name, binary_name, access}]`），
企业规则可以直接匹配，不需要再翻译。

身份由 Helper 对**实际运行进程的映像路径**校验：`QueryFullProcessImageNameW` → `WinVerifyTrust`（含目录签名查找）→
版本资源。与 macOS 不同，**不把文件哈希放进 identity**：Win32 程序每次更新哈希都会变，绑定哈希会让「始终允许」在每次更新后失效；
签名者 + 产品名已能拒绝冒名程序。显示名、窗口标题、进程名都不能作为身份。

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

### CU-D-W5 · 不提权，不碰高完整性窗口

Windows 用 UIPI 隔离完整性级别：普通完整性进程不能向管理员窗口注入输入，也读不全其 UIA 树。本设计**不绕过**它：

- Helper 不声明 `uiAccess`，也不安装到需要 `uiAccess` 的受保护目录。
- `list_apps` 不列出完整性高于 Helper 的进程；显式指定时返回 `POLICY_DENIED`，提示「该应用以管理员身份运行，电脑操控不会操作它」。
- **EvoWork 自己以管理员身份运行时，设置页拒绝启用电脑操控**。否则 Helper 继承高完整性，变成一条提权通道。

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
是否把协议名改为平台中性的 `Mod+`，见 CUW-Q8。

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

```text
resources/computer-use/win-x64/EvoWorkComputerUse.exe
resources/computer-use/win-x64/release.json   # { protocolVersion, buildVersion, releaseVerified }
```

`electron-builder.yml` 在 `win.extraResources` 增加这一项（对应现有 `mac.extraResources`，`build/electron-builder.yml:66-69`）。
构建脚本强制写 `releaseVerified = false`；只有 §12 全部通过的正式签名构建才可以为 true，不能手改。

### 4.2 启动校验（宿主 → Helper）

1. 用 `WinVerifyTrust` 校验 `EvoWorkComputerUse.exe` 签名有效、未吊销，并取得叶证书指纹。
2. 校验当前 `EvoWork.exe` 的叶证书与之**相同**；任一未签名或不同则 `component-error`，不启动。
3. 校验 `release.json` 的 `buildVersion` 与应用版本一致。
4. 以 `CREATE_NO_WINDOW` 启动，只继承本次创建的匿名管道句柄（`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`），并放入
   `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 作业，EvoWork 退出时 Helper 随之结束。
5. 每次启动都重新校验，不缓存结果（Helper 位于用户可写目录，见 §14 第 2 条）。

### 4.3 反向校验（Helper → 宿主）

Helper 只接受来自继承 stdin 的请求，这是主要的信任锚。父进程校验（取父 PID → 映像路径 → 签名与 Helper 相同）作为第二层：
Windows 的父 PID 可以被伪造，所以它只能补充、不能替代 stdio 继承。父进程校验失败时，除 `health` 外的所有方法返回 `POLICY_DENIED`
（对应 macOS 的 `trustedCaller()`，`HelperMain.swift:63-76`）。

---

## 5. 权限与状态

### 5.1 `health` 的 Windows 语义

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
| 组件缺失、签名无效、版本不符 | 「组件缺失或签名无效，请重新安装 EvoWork。」 | 无 |
| EvoWork 以管理员身份运行 | 「请以普通身份重新打开 EvoWork 后再启用电脑操控。」 | 无 |
| 截图不可用 | 「截图不可用，将只用界面元素模式。」 | 仅 UIA |
| 企业禁用 | 沿用现有文案 | 无 |
| 就绪 | 沿用现有文案 | 全部 |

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

在 `services/policy` 维护，与 macOS 的 `HARD_DENIED` 并列，按 CU-D-W2 的规范 id 匹配；激活、读树、截图之前拒绝，`list_apps` 不返回。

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
- 位置是控制面板、「此电脑」以外的 Shell 命名空间，或窗口导航到这类位置时，返回 `POLICY_DENIED` 并结束控制。
- 桌面（`Progman` / `WorkerW`）与任务栏（`Shell_TrayWnd`）不可操作。

是否首版就支持资源管理器，见 CUW-Q7。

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
解析失败时与 macOS 一致，整体保守拒绝。

---

## 7. 时序

与 12 §6 相同，只在两处有差别：

1. **首次读取**：没有系统授权等待；宿主收到 `health.integrity = high` 时直接 `POLICY_DENIED`。
2. **执行动作**：注入前确认前台窗口；`SendInput` 被 UIPI 拦截时返回 `POLICY_DENIED`，Helper 不切换其它方式重试。

---

## 8. 隐私、留存与审计

沿用 12 §8，额外约束：

- 审计不记录窗口标题、可执行文件完整路径（只记规范 id）。
- Helper 不写日志文件；崩溃时不生成包含屏幕内容的转储（`SetErrorMode` 关闭错误报告对话框，WER 本地转储需在安装时排除 Helper，见 CUW-Q11）。
- 剪贴板约束见 CU-D-W7。

---

## 9. 代码改动面

| 位置 | 改动 |
| --- | --- |
| `apps/computer-use-windows/`（新增） | Helper 源码、原生测试、`release.json` 生成 |
| `scripts/build-computer-use.mjs` | 按平台构建；Windows 产出 `build/computer-use/win-x64/` |
| `build/electron-builder.yml` | `win.extraResources` 加入 Helper；签名配置覆盖 Helper |
| `apps/desktop/src/main/computer-use-helper.ts` | 拆出 macOS / Windows 两个实现：路径、签名校验、启动方式 |
| `apps/desktop/src/main/computer-use-host.ts` | 平台闸门从 `=== 'darwin'` 改为「受支持平台列表」（`:239-250`、`:817`、`:970`、`:988`）；`requestPermission` 在 Windows 为空操作；Windows 文案 |
| `apps/desktop/src/main/service-host.ts` | `writeComputerUseConfig`（`:1572`）与 `EVOWORK_CUA_HOST_READY`（`:1898`）放开 Windows；`helperApp` 路径按平台（`:1586-1591`）；`openComputerUseSettings` 在 Windows 不跳转 |
| `services/policy/src/computer-use.ts` | Windows 硬禁止列表；`ComputerUseAppKind` 不变 |
| `services/policy/src/computer-use-requirements.ts` | 解析 `windows.aumids` / `windows.exes`（§14 第 1 条） |
| `services/computer-use/src/protocol.ts` | 工具说明去掉「bundle id」字样（`:42-45`），改为「list_apps 返回的 app 字段」 |
| `plugins/skills/computer-use/SKILL.md` | 描述不再限定 macOS；示例补 Windows 应用；`launch_app` 改为「填 list_apps 或 inspect 返回的 app」 |
| `apps/desktop/src/renderer/views/settings.tsx` | Windows 状态文案；隐藏 macOS 系统设置按钮 |
| `apps/desktop/test/e2e/ui/computer-use.spec.mjs` | 去掉 `platform() !== 'darwin'` 的整文件跳过，假 Helper 链路在 Windows 也跑 |

---

## 10. 测试

### 10.1 自动化

- **策略单测**：Windows 规范 id 解析、硬禁止、资源管理器位置判断、企业 `windows` 规则合并（含解析失败保守拒绝）。
- **宿主单测**：Windows 启动校验（未签名、证书不同、版本不符各一例）、高完整性拒绝、按键映射不发送 Win 键。
- **Helper 原生测试**：UIA 读树预算与密码字段抑制、DPI 坐标换算、剪贴板三格式与恢复、注入标记判定、元素快照重验。
- **真窗口 E2E（假 Helper）**：`computer-use.spec.mjs` 全部用例在 Windows 跑通，宿主使用命名管道。
- **真窗口 E2E（真 Helper，有桌面会话的 Windows 机器）**：记事本输入与保存、拒绝终端和设置、用户移动鼠标中断。

### 10.2 真机矩阵

| 维度 | 取值 |
| --- | --- |
| 系统 | Windows 11 24H2；Windows 10 22H2（取决于 CUW-Q1） |
| 缩放 | 100%、150%、双屏混合缩放 |
| 安装 | 全新安装；从上一版升级；用户目录含中文与空格 |
| 应用 | 记事本、文件资源管理器、Excel 或 WPS 表格、Outlook 或 Thunderbird、微信（视 CUW-Q10） |
| 审批档 | 请求批准、帮我批准 |
| 模型 | 支持图片与不支持图片各一 |
| 安全软件 | Windows Defender；至少一款国内常见安全软件（见 §11 R3） |

---

## 11. 风险

| # | 风险 | 缓解 |
| --- | --- | --- |
| R1 | 国内常用应用（微信、企业微信、钉钉、WPS）多为 Qt/自绘界面，UIA 树很浅 | 依赖截图坐标，要求图片模型；验收时逐个应用记录可用程度，不笼统宣称支持 |
| R2 | Chromium/Electron 应用的 UIA 树要等辅助技术被检测到才完整生成，首次读取可能为空 | 首次读取为空时等待 300 ms 重读一次；仍为空则 `requiresScreenshot = true` |
| R3 | 低级钩子 + `SendInput` + 读其它进程界面，与键盘记录器行为相似，可能被安全软件拦截或报毒 | 正式签名；向主流厂商报备；验收矩阵包含安全软件；被拦截时如实显示组件错误 |
| R4 | UIA 调用在目标进程挂起时阻塞 | 每次调用有超时；超时后丢弃本次 UIA 对象，必要时重启 Helper |
| R5 | 用户目录中的 Helper 可被同一用户的其它程序替换 | 每次启动校验签名与证书一致（§4.2）；不签名不启用 |
| R6 | WGC 在 Win10 上无法隐藏黄色边框 | 告知文案说明；或首版只支持 Win11（CUW-Q1） |
| R7 | 剪贴板历史或云剪贴板记录粘贴内容 | CU-D-W7 三个排除格式；验收时检查 Win+V 历史 |

---

## 12. 发布验收

全部满足后，Windows 构建才可写 `releaseVerified = true`：

1. §13 的问题全部书面确认。
2. EvoWork.exe 与 Helper 正式签名，签名证书相同；未签名构建在设置页显示组件错误。
3. §10.1 自动化全部通过；`pnpm run check` 全绿；内核补丁为 0。
4. §10.2 矩阵在至少两台干净机器、一台升级机器上完成，保留截图与日志证据。
5. 12 §12.3 的验收任务按 Windows 改写后通过：记事本输入三行并保存；资源管理器重命名指定文件（如 CUW-Q7 采纳）；
   表格改单元格；用户移动鼠标后一次动作内停止；终端与设置在读取前被拒；管理员窗口被拒。
6. 停止延迟 P95 < 500 ms；固定任务动作成功率 ≥ 90%；审计中无界面正文、标题和截图。
7. Win+V 剪贴板历史中查不到 `paste` 写入的内容。
8. 任务真实删除后，Windows 下的 rollout 与图片内容不可恢复（12 CU-R8 的同一验收在 Windows 上重做）。

---

## 13. 待确认问题

| # | 问题 | 选项 | 建议 |
| --- | --- | --- | --- |
| **CUW-Q1** | 最低系统版本 | A 仅 Windows 11 22H2+；B 同时支持 Windows 10 22H2 | **A**。Windows 10 已于 2025-10 停止常规支持，WGC 黄框无法去掉；但当前测试机是 Win10 22H2，选 A 需另备 Win11 测试机 |
| **CUW-Q2** | Helper 实现语言 | A Rust（`windows` crate）；B C# .NET 8 NativeAOT；C C++ | **A**。单个原生可执行文件、无运行时依赖、内存安全，COM/UIA 绑定完整 |
| **CUW-Q3** | Windows 代码签名证书 | A Azure Trusted Signing；B 购买 OV/EV 证书；C 暂不签名 | **A 或 B**。不签名无法完成 §4.2，**C 等于不能发布**；当前安装包未签名（§14 第 2 条） |
| **CUW-Q4** | 安装位置 | A 维持按用户安装（`%LOCALAPPDATA%\Programs`）；B 改为按机器安装到 Program Files | **A**。不申请 `uiAccess` 就不需要受保护目录；靠每次启动验签防替换 |
| **CUW-Q5** | 无签名的目标应用 | A 一律拒绝；B 允许，但只能「仅本次任务」授权，不能「始终允许」；C 与签名应用同等对待 | **B**。企业内部工具常无签名，一律拒绝过严；无签名时没有可靠身份，不应持久授权 |
| **CUW-Q6** | 管理员身份运行的窗口 | A 拒绝；B 申请 `uiAccess` 后支持 | **A**（CU-D-W5） |
| **CUW-Q7** | 文件资源管理器 | A 首版支持（按 §6.3 限定文件系统位置）；B 首版整体拒绝 `explorer.exe` | **A**，但 §6.3 的位置判断必须先通过安全评审；评审不过则退回 B |
| **CUW-Q8** | 按键名 | A 保留 `Meta+*`，Windows 映射为 Ctrl；B 协议改为平台中性 `Mod+*`，两端同时改 | **A**。改协议牵动 macOS 已验证的风险判定与测试；在工具说明里写明「Meta 在 Windows 上是 Ctrl」 |
| **CUW-Q9** | 截图兜底 | A WGC 失败时用 PrintWindow；B 只用 WGC | **A** |
| **CUW-Q10** | 首版验收的应用范围 | A 只承诺记事本、资源管理器、Office；B 加入微信、企业微信、WPS、钉钉 | **A**，B 中的应用按 R1 逐个记录可用程度，达标再加入 |
| **CUW-Q11** | 崩溃转储 | A 安装时为 Helper 关闭 WER 本地转储；B 保留系统默认 | **A**。转储可能含屏幕内容和剪贴板 |
| **CUW-Q12** | 排期 | 是否在 macOS 首版（12 §17 CU-R1–R12）完成前启动 | 建议 macOS 发布闸门关闭前只做 W0 技术尖刺（UIA、WGC、SendInput、签名），其余排在 macOS 首版之后 |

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

| 阶段 | 内容 | 预估 |
| --- | --- | --- |
| W0 技术尖刺 | UIA 读树与模式、WGC 与 PrintWindow、`SendInput` 与 UIPI、低级钩子判定、签名与启动校验、命名管道访问控制（§14 第 4 条） | 1 人周 |
| W1 宿主与策略 | 平台闸门、Windows 身份与硬禁止、企业 `windows` 规则、文案与设置页、假 Helper E2E 在 Windows 跑通 | 1–1.5 人周 |
| W2 只读链路 | Helper `health`/`list_apps`/`list_windows`/`get_app_state`/截图、遮罩与停止条 | 1–1.5 人周 |
| W3 动作链路 | 九个动作、剪贴板、中断、重验 | 1–1.5 人周 |
| W4 收口 | 签名打包、真机矩阵、§12 验收 | 0.5–1 人周 |

合计约 **4.5–6.5 人周**，与 12 §13 的 4–6 人周估算一致；W0 结论不理想（例如安全软件普遍拦截、签名证书无法取得）时，停止后续阶段并重新评估。
