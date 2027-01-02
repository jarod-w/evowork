# Android 与桌面端真实模型联调

在 macOS ARM64 上使用 Playwright 驱动 Electron、Chrome 和一次性 Android 15 模拟器。测试使用同一临时个人账号登录两端，扫描桌面动态二维码并确认绑定，再从手机提交两个任务。拒绝后验证原文件不变，允许本次后验证只有对应测试文件被改写。脚本同时核对手机终态、审批事件和 DeepSeek 请求结果。

准备 Node 22、pnpm、Chrome、Python 3、Homebrew Bash、JDK 17、Android SDK 及 API 35 Google APIs ARM64 镜像。需要可离线构建的 Gradle 缓存、仓库指定的桌面执行内核，以及允许创建临时 schema 的本机测试数据库。将 `EVOWORK_TEST_PG` 设为使用 `127.0.0.1` 和显式端口的测试连接串，确保 5584 和 18941–18943 端口空闲。

在干净的仓库根目录运行下列命令。

```bash
pnpm install --frozen-lockfile
pnpm run build
pnpm --dir apps/web run build
bash apps/mobile/test/android-e2e/run.sh
```

按提示输入 DeepSeek API 密钥，输入不回显。测试会真实调用 `deepseek-flash`，产生模型费用。仅联调包允许访问本机回环 HTTP。脚本在临时目录保存截图和筛选后的日志，并在退出时关闭模拟器。请勿提交运行产物或密钥。
