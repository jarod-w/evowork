# build/office —— 构建输入与完整办公运行时

`NotoSansSC.ttf` 是构建输入（固定 Google Fonts 版本与 sha256，见 manifest.ts）。
`node scripts/build-office-runtime.mjs` 在构建机器安装 Python、全部办公依赖并切静态字体，
产出 `<os>-<arch>/runtime/`；搬迁后实际核验模块/版本/字体，不提交成品二进制。

macOS 和 Windows 同架构运行 `pnpm run package` 会复用验收通过的成品，缺失或验收失败时自动重建。
离线构建可设置 `EVOWORK_OFFICE_BUNDLE`。`--dry-run` 仅检查。Linux 仍需提前准备目标架构成品。
最终验收失败会阻止打包。安装后的应用直接使用随包运行时，无需下载或运行 pip。
详见 [编译与部署](../../docs/build-and-deploy.md#33-完整办公运行时随应用分发08-4)。
