# services —— L3 服务层

Q1=A（纯本地桌面应用）之后，这一层分成**本机常驻**与**云端**两组，边界不可混：

| 目录                                       | 位置     | 角色                                                                      | 里程碑   |
| ------------------------------------------ | -------- | ------------------------------------------------------------------------- | -------- |
| [`kernel-adapter/`](kernel-adapter/)       | 本机     | app-server JSON-RPC v2 适配层：收敛实验方法、展开 EvoWork 概念、降级兜底  | **M2a**  |
| [`store/`](store/)                         | 本机     | 本机 sqlite（24 张表，含 `meta`）+ 两个迁移器 + 任务状态投影              | **M2a**  |
| [`scheduler/`](scheduler/)                 | 本机     | Automations 定时调度：misfire 补偿 + 设备绑定/迁移                        | M5       |
| [`ingest/`](ingest/)                       | 本机     | 文档解析管道：PDF/Office/ZIP → Markdown + 图片                            | M3       |
| [`artifacts/`](artifacts/)                 | 本机     | 产物识别与索引（三信号源）+ 版本                                          | M3 / M8  |
| [`catalog/`](catalog/)                     | 本机     | 技能 / 连接器 / 专家 / 套件的审计与判定；Hub 条目合并与更新判定（不出网） | 05 / 13  |
| [`hub-client/`](hub-client/)               | 本机     | 插件 Hub 的下行通道（K6：唯一为 Hub 出网的包）                            | 13 H1    |
| [`runtime-installer/`](runtime-installer/) | 本机     | 办公扩展的按需安装（K6：唯一为装扩展而出网的包）                          | M9       |
| [`policy/`](policy/)                       | 本机     | 三级路径策略 · 命令风险 · 审计链 · hooks 决策                             | M4       |
| [`projects/`](projects/)                   | 本机     | 「项目」的归属判定与视图组装（不做 I/O）                                  | M2       |
| [`computer-use/`](computer-use/)           | 本机     | 电脑操控的固定协议与会话状态机（12）                                      | P1       |
| [`image-generation/`](image-generation/)   | 本机     | AI 图片交付服务：授权 · 操作账本 · 落盘与恢复（15）                       | P1       |
| [`video-generation/`](video-generation/)   | 本机     | AI 视频异步交付服务：授权 · 异步账本 · 轮询恢复 · MP4 校验落盘（29）      | V1       |
| [`gateway/`](gateway/)                     | **云端** | Responses API 网关：全量协议适配 + 三家国内模型                           | **M1**   |
| [`identity/`](identity/)                   | **云端** | 账号 · 租户 · 配额 · 计量 · 默认模型（M10b）。策略包签发随 M10c           | **M10b** |
| [`share/`](share/)                         | **云端** | 分享托管（Q41）：与 identity 分进程分库                                   | Q41      |

**为什么本机的这些不拆进程、而云端的必须独立**：崩溃域。内核崩溃不该带走调度器，
调度器崩溃不该带走 UI（09 §1）；而云端那几个是多租户服务，与本机进程模型无关。

**云端只有四件事**（D9）：账号/租户/配额 · 企业私有源索引 · 模型网关 · 产物分享托管+审计汇总。
任何"再加一项云端职责"的设计都必须先回到 D9 重新决策 —— Q17（个人云盘）就是这样被否掉的。
