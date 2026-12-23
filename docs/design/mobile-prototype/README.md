# 手机端原型

EvoWork 手机端的可点击原型（2026-12-20）。手机端定位为桌面的遥控器：发起任务、拍照填表、批准操作、查看结果，不执行任务，也不保存文件。

这是设计原型，不是产品代码。移动端正式设计见 [28-mobile.md](../28-mobile.md)，全部决策（`M-Q1–M-Q10`）及 K6 出网登记已于 2026-12-23 回写至总纲 v0.17。

## 文件

| 文件 | 作用 |
| --- | --- |
| `prototype.canvas.tsx` | 原型本体：十个界面、交互和右侧设计说明。**改原型只改这个文件** |
| `canvas-shim.tsx` | `cursor/canvas` 组件的轻量替身，让原型脱离 Cursor 在浏览器里运行 |
| `main.tsx`、`index.html` | 网页入口 |
| `build.mjs` | 用仓库自带的 esbuild 打包到 `dist/`（已被 git 忽略） |
| `deploy.sh` | 打包并上传到演示服务器 |

## 查看与发布

- 在 Cursor 里看：把 `prototype.canvas.tsx` 复制到 `~/.cursor/projects/Users-jarod-ai-develop-evowork/canvases/`，在聊天旁打开。那里的副本不是真源，改完要复制回来。
- 本机打包：`node docs/design/mobile-prototype/build.mjs`，然后用浏览器打开 `dist/index.html`。
- 发布：`bash docs/design/mobile-prototype/deploy.sh`，默认上传到 `115.190.115.161` 的 `/opt/evowork/site/mobile-prototype/`，访问 <http://115.190.115.161/mobile-prototype/>。可用 `DEPLOY_HOST`、`DEPLOY_DIR`、`DEPLOY_URL` 覆盖。

## 注意

- 页面公开、无需登录，内容全是示例数据。
- 目标目录在网页站点 `/opt/evowork/site` 之下。网页站点重新发布时如果清空该目录，原型会被一起删除，需要重新执行 `deploy.sh`。
- 替身只实现了原型用到的组件；原型改用新的 `cursor/canvas` 组件时，需要在 `canvas-shim.tsx` 补上。

## 已确认决策（2026-12-20 / 2026-12-23）

- 表单模板是技能的一部分：技能声明字段、必填项、校验规则和写入目标（`M-Q4`）。
- 照片沿用现有敏感数据保护，不新增图片扫描。组织开启“拦截含图片请求”时改走本地 OCR，识别出的文字按现有规则替换敏感信息；未开启时照片原样发送，确认页明示不检查图片内容（`SD-Q12` / `M-Q5`）。
- 手机连接电脑采用**可公有云/企业自托管的端到端加密（E2EE）WebSocket 中继**（`M-Q1`），传输层抽象预留局域网直连；技术栈选定 `React Native + Expo（Prebuild）` 覆盖 iOS 与 Android（`M-Q2`）。完整决策表见 [28-mobile.md §13](../28-mobile.md)。
