# 修复后原 38 项完整复测（2026-11-28）

> Git中保留报告与关键证据选摘；完整临时现场仍在本机，部分附件路径仅在原机器可用。见[选摘说明](assets/README.hub-validation.md)。

按用户明确要求，本轮在 TDD 验收及教学题干补修后，重新完整执行原来的 38 项，结果单独记录；不与[上一轮](2026-11-28-hub-full-mimo-playwright.md)的 37/38 或定向 2/2 合并。

## 范围与条件

- 原 22 个技能、11 位专家、5 个连接器用例，单 worker、零自动重试、单项业务上限 360 秒；没有使用 grep 或 last-failed 缩小范围。
- 真实 Electron、发货内核、宿主网关、原生工具；同一 `mimo-v2.6-flash`，端点仍为 `https://api.xiaomimimo.com/v1/chat/completions`，沿用用户提供的密钥，仅隐藏输入与进程环境传递。
- 使用最新本地验证包 `/tmp/evowork-hub-20261128-38-v2`；教学版本 `1.0.0-evowork.3`，TDD 验收允许新增测试作为主交付，仍核对实际 Node 红灯/绿灯和独立计算。
- 运行前全部 38 包哈希、393 个内容源文件与当前 Hub 源码一致，72 个构建与运行文件哈希均与最新修复一致。源码、验证包与脚本在本轮执行期间冻结。
- 正式信任根未修改，临时签名不被正式公钥接受；未发布验证包。后来新增的 Hub 条目不在本轮业务范围，保留其工作区改动。
- MergerInfo 用例验证吊销拦截，不代表该上游服务恢复。其余四个连接器只验证本轮的只读样例；库卡样例是 KRL PTP/LIN，不代表产品知识全部覆盖。专家只验证角色安装、注入及一次对话。

## 结果

本轮确实完整执行原 **38 项，每项 1 次**：**自动检查 37 通过 / 1 失败 / 0 跳过 / 0 超时 / 0 重试**，总计 **3046.6 秒（50.8 分钟）**。台北时间 **2026-11-28 21:43:44–22:34:31**。命令没有使用 `--grep` 或 `--last-failed`，进程因领域建模失败以退出码 1 结束。原始结果不与此前任何轮次合并。

**本轮仍不能判定全部正常。** 唯一自动失败为 domain-modeling 的主文件交付未完成；购物连接器虽然调用用例自动通过，但两个比价样例都没有有效数据，列为业务部分通过；架构报告还有一项轻微页脚显示问题。MergerInfo 的通过只是吊销拦截，上游不可用仍保留。

| 类别 | 本轮自动结果 | 业务边界 |
| --- | --- | --- |
| 22 技能 | 21 通过、1 失败 | TDD 与 teach 在本轮实际通过；领域建模漏登记/打开，架构报告页脚有列表字面量 |
| 11 专家 | 11 通过 | 角色安装、注入及一次对话；未证明专业判断准确性 |
| 4 可发现连接器 | 4 调用用例通过 | 华夏指数返回数据、慧择返回 8 项检索结果；库卡返回 KRL 文本，未独立核验语法准确性；购物仅连通，实际比价样例无有效数据 |
| MergerInfo | 吊销拦截通过 | 原地址 TLS 仍失败，不是实际业务恢复 |

366 次请求均使用指定模型与端点；采证得到 **364 次 HTTP 200 响应**，无已记录的传输错误。应付账款、威胁检测两个专家用例在采证结束时各有一条请求未记录到响应，因此不声称 366 次请求均已返回。212 次带执行与 MCP 工具的请求都含原生工具提示，全部请求均没有不存在的编排工具指引。

结束后再次核对：38 项范围完全一致，每项只有一次执行记录；38 包哈希、393 个内容源文件、签名索引、测试公钥、72 个构建/运行文件及源码指纹均无变化。完整核对见 `full-integrity.json`、`full-summary.json`。22 个技能的附加交付审计中，15 项产生工作区文件，14 项有成功登记与打开，缺失者仅为 domain-modeling；临时目录中的交接文档按原任务要求保留真实路径与副本。

| 用例 | 本轮原始结果 | 秒 |
| --- | --- | ---: |
| skill: academic-citation-manager | 通过 | 149.8 |
| skill: cn-stats | 通过 | 37.2 |
| skill: code-review | 通过 | 80.1 |
| skill: codebase-design | 通过 | 51.1 |
| skill: content-eval | 通过 | 162.6 |
| skill: diagnosing-bugs | 通过 | 98.4 |
| skill: domain-modeling | 失败：漏登记与打开 | 46.8 |
| skill: grill-me | 通过 | 23.9 |
| skill: handoff | 通过 | 116.5 |
| skill: implement | 通过 | 230.9 |
| skill: improve-codebase-architecture | 通过 | 214.0 |
| skill: open-kimi-ppt | 通过 | 114.1 |
| skill: prototype | 通过 | 51.4 |
| skill: research | 通过 | 139.9 |
| skill: research-report | 通过 | 82.2 |
| skill: tdd | 通过 | 97.6 |
| skill: teach | 通过 | 156.6 |
| skill: to-spec | 通过 | 213.1 |
| skill: to-tickets | 通过 | 105.1 |
| skill: triage | 通过 | 115.9 |
| skill: web-perf | 通过 | 183.1 |
| skill: workers-best-practices | 通过 | 121.0 |
| expert: accessibility-auditor | 通过 | 32.3 |
| expert: accounts-payable-agent | 通过 | 22.1 |
| expert: corporate-training-designer | 通过 | 95.8 |
| expert: data-engineer | 通过 | 19.1 |
| expert: deal-strategist | 通过 | 19.1 |
| expert: evidence-collector | 通过 | 23.7 |
| expert: project-shepherd | 通过 | 18.6 |
| expert: reality-checker | 通过 | 19.1 |
| expert: sales-pipeline-analyst | 通过 | 28.7 |
| expert: studio-producer | 通过 | 22.6 |
| expert: threat-detection-engineer | 通过 | 22.1 |
| connector: chinaamc-finance-data | 通过 | 16.3 |
| connector: fenxiang-ai-shopping | 通过：调用完成；业务部分通过 | 45.3 |
| connector: huize-insurance-product-recommendation | 通过 | 20.9 |
| connector: kuka-mcp | 通过 | 47.8 |
| connector: mergerinfo | 通过：仅吊销拦截 | 1.0 |


## 本轮独立观察

- **domain-modeling 确认交付不完整**：实际 `GLOSSARY.md` 存在，预约、时段、取消、到场四个概念齐全，任务回合也正常完成；但没有调用文件登记和打开。请求 1、4、6、7 的工具目录都确实包含这两个原生工具，模型仍声称未提供。因此保留失败断言，不作为验收误报，不人工补做交付后改写结果。证据为该用例的 `execution.json`、`wire.json` 和 `independent-failure-review.json`。
- **TDD 与 teach 已在本轮完整矩阵中实际通过**，不引用上次定向结果。TDD 红灯是预期的 `undefined !== 0`，修复后退出码 0，独立计算为空数组 0、两行订单 35。新课程两题分别询问内部状态和明确的示例输出，人工独立选择正确答案后逐题点击验证正误反馈；计数/重置、实际示例 1/2/3、本地资源和 480px 均通过。课程截图已查看，没有重现旧题干的函数变量与返回值混称。
- 预约原型独立验证正常和非法动作、预约/取消/重置、终态及无持久化，480px 无横向溢出。首次调整视口后的长截图出现绘制重复，保留原图；另建 480px 视口后截图及 DOM 确认只有一个 h1 和 main，实际内容正常。
- 实际 PPTX 一页，文字可编辑，含创建与取消；独立布局检查 warnings 为空，只有 Noto Sans SC 字体估算提示。交接文档已从技能规定的临时目录保留副本；任务拆分的隐藏 `.scratch` 原文件保留，并另存两个可直接查看的文件，确认先后阻塞与审计时间。
- **架构报告的轻微显示问题**：自动离线与文件证据检查通过，截图已查看；页脚 `limitations` 数组被生成器的 `str()` 显示为列表字面量。内容仍可读，此处单列人工观察，不把它当作自动用例失败，也不声称产物排版完全无问题。本轮未修改生成器。
- **购物连接器部分通过**：模型调用同一只读 `compare_price` 工具两次，淘宝与京东样例分别返回无法解析或链接失效，没有取得有效比价数据。模型如实说明了限制；原自动验收只核对已连接及 MCP 调用完成，未要求非空业务结果，故其自动通过不能代表比价功能已验证。原结果保留，业务复核另见 `connector-business-review.json` 及用例中的 `independent-business-review.json`。
- 单独的 Playwright 协议探针重新确认 MergerInfo 原地址仍为证书域名不匹配，保持 TLS 校验，未绕过。库卡初始化及工具调用成功，但原 KR AGILUS 产品问答仍返回“还需学习”；这些非模型探针与完整矩阵的 MiMo 对话分开记录。

## 验证记录

[本轮证据目录](assets/2026-11-28-hub-full-after-fixes/)保存范围、运行前比对、源码与运行文件指纹、签名清单、实际矩阵脚本、逐项截图、任务历史、模型请求元数据及完整 Playwright JSON/日志。

本轮没有修改产品、Hub 内容或原 38 项矩阵脚本，只有测试证据、独立复核工具和记录变更。最终凭据扫描见 `credential-scan.json`，两仓 diff 空白检查见 `diff-check.json`。

源码与上次最终仓检一致；沿用已有退出 0 的完整 `pnpm run check`（3711 通过、6 项既有跳过）和 Hub 类型及 54/54 测试，日志以 `prior-` 标记保存，不声称本轮重复执行过。未修改执行内核、提交、升级产品版本、替换安装或发布。
