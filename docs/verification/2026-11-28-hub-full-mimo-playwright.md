# 两项既有失败修复与 Hub 完整复测（2026-11-28）

> Git中保留报告与关键证据选摘；完整临时现场仍在本机，部分附件路径仅在原机器可用。见[选摘说明](assets/README.hub-validation.md)。

本轮按用户确认，复测[上次报告](2026-11-25-hub-fixes-mimo-playwright.md)中的 38 项（22 技能、11 专家、5 连接器）。工作区后来增加的条目不纳入本轮业务结论，也未删除或回退这些改动。

## 两项失败的修复

### NSIS 许可文件编码

基线运行真实复现中文许可缺 BOM；继续检查发现中英文文件都没有 UTF-8 BOM，且使用 LF。仓库 `.gitattributes` 已要求 NSIS 许可使用 CRLF，Prettier 也已排除这两个文件，因此修复文件本身，并在现有测试中补充换行检查。

两份文件均恢复一个 UTF-8 BOM 和 21 组 CRLF，无裸 LF；解码并统一换行后与 HEAD 文字完全相同，没有修改许可或隐私条款。字节校验见 `license-byte-check.json`。

### 分享服务启动测试超时

本机用 Electron 的 Node 模式运行 Vitest，测试却用 `process.execPath` 启动子进程时只传 PATH 和测试配置，丢弃了 `ELECTRON_RUN_AS_NODE`。坏公钥已被服务正确拒绝，但子进程进入 Electron 应用事件循环，设置 `process.exitCode = 1` 后仍不结束，产生 30 秒超时。生产服务的公钥体检和鉴权逻辑未修改。

修复测试启动器，明确用 Node 模式运行服务入口；同时监听启动错误、收集 stderr、在 `close` 后检查完整日志，并在测试结束时清理仍存活的测试子进程。原始失败复现遗留的单个测试进程已按启动时间及临时入口核实后清理。Electron 对该变量的行为见[官方说明](https://www.electronjs.org/docs/latest/api/environment-variables)，标准流关闭与进程退出的区别见 [Node 官方文档](https://nodejs.org/api/child_process.html#event-close)。

修复前定向为 **20 通过 / 2 失败（30.48 秒）**；修复后原两个测试文件 **22/22（0.37 秒）**，坏公钥退出码 1 且未监听、好公钥实际监听的正向对照均通过。没有增加跳过或放宽原来的 30 秒时限。

## 仓库检查

- 完整 `pnpm run check` **退出 0**：格式、lint、类型、3711 项单元、补丁预算、协议形状、第三方清单全部通过，6 项既有跳过保留。包含工作区原有的其他改动，未把它们回退。
- Hub 类型及 **54 项 Vitest** 通过；本次只为内部验证包工具添加可选 `{kind,id}` 范围清单，打包仍复用产品审计和签名协议。
- 构建通过；未改执行内核签出，补丁仍为 4 个文件、208 行。
- 许可证枚举最初仍因 pnpm 存储索引缺失失败。核对发现项目默认目录与安装记录中的实际存储目录不同；指定实际已安装的存储目录后，原 `THIRD_PARTY_NOTICES.md` 校验通过，没有改写清单或锁文件。期间仅补充包缓存，未重装或更改运行中的 `node_modules`；`pnpm store add` 的范围见[官方说明](https://pnpm.io/10.x/cli/store)。

完整检查使用固定 pnpm 10.30.3、Electron 的 Node 模式、随包办公 Python，以及 `npm_config_store_dir=/Users/jarod.ai/Library/pnpm/store`；服务测试允许绑定本机回环端口。该环境由 `/tmp/evowork-20261128-check-bin` 的临时启动脚本提供，不修改全局配置。

## 完整 Playwright 轮次

- 使用当前源码重新构建；仅选择用户确认的原 38 项。新包与上次最终验证包的 38 个内容指纹完全相同。
- 验证包为 `/tmp/evowork-hub-20261128-38-v1`。签名私钥只驻内存，测试公钥仅经 E2E 构造器注入；正式 Hub 信任根不变，未签名发布到正式源。
- 真实 Electron、发货内核、宿主网关、实际原生工具；模型仍为 `mimo-v2.6-flash`，端点为 `https://api.xiaomimimo.com/v1/chat/completions`。密钥只通过隐藏输入和进程环境传递。
- 单 worker、零自动重试，单项业务上限 360 秒；安装、实际执行、主文件登记与打开、内容独立校验和任务终态分别检查。
- MergerInfo 用例验证吊销拦截，不能解释为上游业务恢复；库卡基础用例验证 KRL 查询，不能解释为全部产品问题已覆盖。专家仅验证角色注入及一次对话。

完整轮次结果为 **37 通过 / 1 失败 / 0 跳过 / 0 超时**，零自动重试，总计 **2906.8 秒（48.4 分钟）**。失败是 TDD 主交付文件断言误报；全部 37 个可发现条目实际安装成功。11 位专家的角色对话、四个连接器只读样例及 MergerInfo 吊销拦截均通过。此处“通过”按各用例目标计算，不能把吊销拦截理解为服务恢复。

记录了 382 次指定模型、指定端点请求和 380 次 HTTP 200 响应，无已记录的传输错误；两个用例在采证结束时各有一条请求未记录到响应，因此不宣称 382 次均已返回。219 次带执行与 MCP 工具的请求都含原生工具提示，全部请求均不含不存在的编排工具指引。原始结果见 `full-results.json`、`full-summary.json` 和 `full-playwright.log`。完整轮次结束时源码指纹零变化，4 个构建文件和 68 个运行文件指纹均一致。

| 用例 | 原始结果 | 秒 |
| --- | --- | ---: |
| skill: academic-citation-manager | 通过 | 61.5 |
| skill: cn-stats | 通过 | 32.0 |
| skill: code-review | 通过 | 138.3 |
| skill: codebase-design | 通过 | 247.2 |
| skill: content-eval | 通过 | 139.1 |
| skill: diagnosing-bugs | 通过 | 140.7 |
| skill: domain-modeling | 通过 | 37.2 |
| skill: grill-me | 通过 | 21.4 |
| skill: handoff | 通过 | 76.1 |
| skill: implement | 通过 | 130.0 |
| skill: improve-codebase-architecture | 通过 | 225.7 |
| skill: open-kimi-ppt | 通过 | 104.5 |
| skill: prototype | 通过 | 82.3 |
| skill: research | 通过 | 156.5 |
| skill: research-report | 通过 | 46.4 |
| skill: tdd | 失败：主交付验收误报 | 84.3 |
| skill: teach | 通过 | 160.0 |
| skill: to-spec | 通过 | 177.0 |
| skill: to-tickets | 通过 | 98.1 |
| skill: triage | 通过 | 135.9 |
| skill: web-perf | 通过 | 177.7 |
| skill: workers-best-practices | 通过 | 103.2 |
| expert: accessibility-auditor | 通过 | 26.7 |
| expert: accounts-payable-agent | 通过 | 22.2 |
| expert: corporate-training-designer | 通过 | 18.6 |
| expert: data-engineer | 通过 | 28.3 |
| expert: deal-strategist | 通过 | 26.8 |
| expert: evidence-collector | 通过 | 19.7 |
| expert: project-shepherd | 通过 | 18.6 |
| expert: reality-checker | 通过 | 14.0 |
| expert: sales-pipeline-analyst | 通过 | 32.9 |
| expert: studio-producer | 通过 | 24.7 |
| expert: threat-detection-engineer | 通过 | 22.7 |
| connector: chinaamc-finance-data | 通过 | 15.3 |
| connector: fenxiang-ai-shopping | 通过 | 14.3 |
| connector: huize-insurance-product-recommendation | 通过 | 21.5 |
| connector: kuka-mcp | 通过 | 24.3 |
| connector: mergerinfo | 通过：吊销拦截 | 0.9 |

## 本轮发现与补修

### TDD 验收误报

实际任务用 Node 测试先得到退出码 1，再最小修正实现并得到退出码 0；新增 `price.test.mjs` 已真实登记、打开。原验收把 TDD 与 implement 都固定要求登记 `price.mjs`，与 TDD 新增测试作为主交付的行为冲突。原始失败保留；独立重新运行实际实现得到空数组 0、两行订单 35，证据在失败用例的 `independent-business-check.json`。

验收现保留 implement 的明确源文件交付要求；TDD 允许实现文件或真实含 Node 测试的新增文件作为主交付，要求登记与打开指向工作区内同一真实路径，并核对真实 Node 测试先失败后通过。原独立计算仍须得到 0 和 35，没有删除业务断言或改写模型产物。

### 教学题干歧义

完整轮次的 teach 自动验收通过，课程、计数练习和资源可用，但人工检查发现题干问“a 的值”，答案却按第二次 `a()` 的返回值 2。实际 `a` 仍是函数，代码观察为调用依次返回 1、2。原课程及 `teach-content-review.json` 保留。已按 skill-creator 的窄范围修改原则补充逐题核对变量、返回值与内部状态指代、答案解释一致和无多解的要求，保留原许可证；Hub 内容版本递增到 `1.0.0-evowork.3`。

新本地验证包 `/tmp/evowork-hub-20261128-38-v2` 仍含原 38 项；仅 teach 的包指纹变化，其余 37 项不变。按同一模型、端点、360 秒业务上限及零自动重试完成定向 **2/2（237.2 秒）**：TDD **93.7 秒**、teach **143.3 秒**。36 次请求及响应均为指定模型与端点，**36/36 HTTP 200**，25 次符合原生角色检查条件的请求全部通过，无传输错误；定向期间源码指纹无变化。完整轮次的 37/38 与定向 2/2 分别留存，不拼写成单次全绿。

新课程题目已改为询问 `counter()` 的调用返回值。独立核对新建计数器前两次返回 1、2，两个计数器各自返回 1、2；实际示例输出 1、2、3。人工选择两个答案后，独立 Playwright 逐题验证正确及错误反馈，计数/重置、本地资源、480px 无横向溢出均通过，零页面错误和 HTTP 请求，截图已查看。见 `followup-teach-content-review.json`、`followup-teach-check.json/.png`。

补修后的最终完整 `pnpm run check` 再次退出 0，**3711 通过 / 6 项既有跳过**，Hub **54/54**；技能 quick_validate 通过。两仓 `git diff --check` 通过。最终凭据扫描结果见证据目录的 `credential-scan.json`。

## 实际产物与上游边界

- 实际预约原型由独立 Playwright 浏览器点击核对正常预约、取消、重置、终态、非法动作引导及无持久化；480px 无横向溢出，零页面错误、零 HTTP 请求。首次长截图出现局部绘制重复，保留原图；新浏览器视口截图及 DOM 确认只有一个主内容，属于采图现象。
- 实际教学示例独立运行输出 1、2、3，计数与重置、第二题正误反馈、本地资源及 480px 检查通过。此检查刻意未把存在题干歧义的第一题算作内容正确；补修后的新课程全部两题另行核对通过。
- 实际 PPTX 一页、可编辑文字、布局 warnings 为空；本机缺 Noto Sans SC，仅有使用备用字体估算的 info，不把它写成已安装字体。
- 交接文档已从技能规定的临时目录保留副本；架构报告实际离线打开并核对文件证据。
- MergerInfo 原地址的独立 Playwright 协议检查仍报证书域名不匹配，保持 TLS 校验，未绕过或寻找未经核实的替代地址。本地吊销仅准备完成，未发布；本轮用例只证明条目被拦截。
- 库卡在同模型完整轮次中的 KRL PTP/LIN 只读查询通过；独立 Playwright MCP 协议探针的初始化、工具目录和 `ask_kuka_question` 均 HTTP 200，但同一个 KR AGILUS 产品问题仍返回“还需学习”。这是服务内容覆盖不足，不能在本地伪造修复；也不能把该非模型探针混称为 MiMo 业务复测。


## 证据与复跑

本轮证据位于 [2026-11-28-hub-full](assets/2026-11-28-hub-full/)，包含两项失败的前后日志、完整仓检、许可字节检查、38 项范围、签名清单、源码与构建指纹，以及完整 Playwright 结果和公开任务历史。

复跑入口仍为 `apps/desktop/test/e2e/ui/hub-fixed.real.spec.mjs`，传入 `EVOWORK_UI_MODEL_PRESET=mimo-v2.6-flash`、`EVOWORK_UI_REQUIRE_NATIVE_ROLE_HINT=1`、`EVOWORK_UI_HUB_VALIDATION_DIR`、办公解释器及进程环境中的模型密钥。验证包工具 `pipeline/test/build-validation-bundle.ts` 可接受第三参数范围清单；本轮清单为证据目录的 `scope.json`。

改动仅在本地，未提交、升级产品版本、替换安装或发布。
