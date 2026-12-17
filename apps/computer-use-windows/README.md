# Windows 电脑操控 Helper

[设计 27](../../docs/design/27-computer-use-windows.md) 的 W0–W3 代码。Windows 生产入口保持关闭，常规打包不包含 Helper，手动构建写入 `releaseVerified=false`。直接运行即使传入授权字段也只能调用 `health`。

## 信任边界

- 宿主每次冷启动重读版本清单，调用系统 Windows PowerShell 的 Authenticode 接口，在只共享读的映像锁内核对两份签名及叶证书的 SHA-256 指纹。系统禁用该接口、签名无效或版本不符时拒绝启动。宿主只传必要的环境变量。
- 同一个 EXE 的监督进程用 WinTrust 验证宿主和自身，检查父进程与标准输入输出的管道来源。只将这两个句柄传给工作进程。创建工作进程时绑定作业，宿主或监督进程退出时作业关闭。工作进程再次检查进程链、作业和管道，原生吊销检查只用系统缓存。
- MCP 命名管道使用 128 位随机后缀。宿主开始处理请求前，Helper 核实管道服务器 PID 并设置当前用户专用 DACL。仍须校验 256 位会话令牌及单调递增的序号。标准输入输出继续使用协议 v1 的 16 MiB 大端长度帧。
- 管理员进程、远程会话和安全桌面拒绝控制。应用硬禁止名单来自 [共享策略](../../services/policy/src/computer-use-windows.json)。无签名应用只允许授权给当前任务中的运行实例。资源管理器的窗口类与文件系统位置检查已实现，评审前整类关闭。

## 读写和中断

- UIA 只读目标窗口的 Control View，最多 2,000 行、64 KiB，按需获取窗口 PNG。WGC 失败时尝试 PrintWindow。返回截图前重读 UIA 树。全黑、包含密码控件、出现其他进程的可见内容或树被截断时不返回截图。树被截断时拒绝写入。读树包含动作执行前的复查，超过 5 秒会关闭当前会话。
- 九种动作优先使用 UIA 模式。坐标操作需要同次观测的截图并重验像素摘要。后台模式拒绝硬件输入。未运行的打包应用无法保证后台激活，因此拒绝后台启动。
- 审批绑定动作、参数和状态。原生端复核窗口、进程创建时间、焦点、DPI、控件快照和位置。物理输入、Esc、锁屏和前台切换会中断控制。启动应用和切换窗口时保留真人输入检测。拖拽期间只累计真人移动，超过 24 个物理像素即停止。等待宿主审批时隐藏停止条，仍响应 Esc 和会话变化。
- 粘贴前复制所有可恢复的剪贴板格式，超过 16 MiB 或无法安全复制就拒绝。临时文本附带三种历史和同步排除标记。独立线程负责恢复，序号或所有者变化时保留新内容。中断时窗口线程继续处理剪贴板通知，避免阻塞恢复。

## 验证

以下命令从仓库根目录运行。Windows x64 机器需有 MSVC 工具链、Windows SDK、Rust 和可交互的本地桌面。测试会短暂显示一个合成窗口，检查 UIA 元素变化、密码抑制、WGC 和 PrintWindow，可能出现系统捕获边框。测试不向用户应用注入事件。

```sh
cargo test --locked --manifest-path apps/computer-use-windows/Cargo.toml
node scripts/build-computer-use.mjs
node scripts/verify-computer-use-health.mjs
```

检查输出目录 `build/computer-use/win-x64/`。握手脚本核对编译时版本、协议、健康字段、关闭标记及拒绝枚举应用的结果。假 Helper 旅程使用独立的桌面测试入口，在完成桌面构建且本机已有随包内核时运行。

```sh
pnpm exec playwright test --project=fake computer-use.spec.mjs
```

非 Windows 机器可以运行纯逻辑测试和交叉检查。交叉检查不链接 Windows 可执行文件，也不执行原生桌面测试。

```sh
cd apps/computer-use-windows
cargo test --locked
cargo check --locked --release --target x86_64-pc-windows-msvc
cargo clippy --locked --target x86_64-pc-windows-msvc --all-targets -- -D warnings
```

## 留待 Windows 验收

在正式签名构建上验证双向验签、证书不一致、作业退出清理和跨用户及低完整性管道访问。用本地合成数据检查混合 DPI、窗口切换、按键及拖拽中断、粘贴恢复和 Win+V 历史。完整矩阵见设计 27 §10–12。独立启动的握手测试只证明默认拒绝路径。
