# 2026-11-25 · Hub 技能、专家与连接器 MiMo / Playwright 实测

> Git中保留报告与关键证据选摘；完整临时现场仍在本机，部分附件路径仅在原机器可用。见[选摘说明](assets/README.hub-validation.md)。

## 结论

**部分可用，尚未全绿。** 官方目录 38/38 项均在隔离应用数据目录中完成真实下载安装。11 位专家通过角色名称与对话核验；4/5 个连接器可以握手并完成工具调用，海外出售线索连接器在本次网络失败。技能的安装成功不能直接视为完整工作流通过。

技能分项：异常 3，部分通过 7，样例通过 11，超时未完成 1。这些是下述最小样例的观察结果，未覆盖每个技能的全部分支。

## 环境和方法

- 时间按 Asia/Taipei（UTC+8）记录，日期为 2026-11-25。
- 模型：`mimo-v2.6-flash`；上游：`https://api.xiaomimimo.com/v1/chat/completions`。密钥仅经隐藏输入进入进程环境，未填入 renderer 或保存到模型配置。
- macOS arm64、Playwright 1.63.0、Electron 44.2.0；真实 Electron 窗口、preload、发货内核和宿主网关。使用现有构建，不属于重新打包或正式发布验收。
- EvoWork 源码：`b993a4f281701f6eb19a0194a94de32e9c7067d2`；Hub 源码：`dbae9600654db4e5218c051b91e64a1e64c4b26b`。内核来源校验由既有 fixture 执行，元数据见 [kernel-provenance.json](assets/2026-11-25-hub/kernel-provenance.json)。
- 官方签名目录：`https://hub.nucleant.cn/v1/evowork/index.json`，sequence **8**，22 技能 / 11 专家 / 5 连接器，到期时间 **2026-12-01 14:29:21 +08:00**。使用客户端原有公钥、包哈希与本地审计安装，没有绕过验签。
- 安装、确认、技能选择、专家“直接对话”和发送由 Playwright 驱动 UI；连接器信任经公开 IPC，随后由 MiMo 发起实际 MCP 调用。每例使用隔离 HOME，核对公开任务历史和窗口截图。
- 业务输入均为合成样例。未配置真实工单系统；技能测试限定本机输出、禁止提交 Git、外部写入、安装依赖和子任务。代码审查等完整分支因此保留前置条件，不能按失败工具缺失一概判为产品故障。

## 轮次与原始结果

| 轮次 | 脚本结果 | 用时 | 说明 |
|---|---:|---:|---|
| 首轮全部 38 项 | 30 通过 / 8 失败 / 0 跳过 | 40.3 分钟 | 零 Playwright 重试 |
| 角色与库卡定向复验 | 12 通过 / 0 失败 / 0 跳过 | 4.0 分钟 | 零 Playwright 重试 |
| 6 个长流程复测 | 5 通过 / 1 失败 / 0 跳过 | 18.2 分钟 | 零 Playwright 重试 |

首轮 8 个失败包含 6 个 150 秒期限内仍在执行的技能；库卡查询参数中“不涉及采购下单”被脚本的关键词检查误拦；海外线索为真实握手失败。库卡只读工具误拦已在测试侧修正并单独复验。长流程使用 360 秒执行期限，不覆盖首轮失败，也不把不同轮次拼成一轮全绿。
首轮源码快照为 [first-pass-source.mjs](assets/2026-11-25-hub/first-pass-source.mjs)。后续增加角色名称断言、保留生成文件、独立计算验证和可配置期限，快照为 [follow-up-source.mjs](assets/2026-11-25-hub/follow-up-source.mjs)。模型规划具有变化性，例如内容评估复测选择了文本评分，不据此声称首轮完整文档路径已验证。

## 已确认的问题

1. **国家统计局示例参数错误。** `content/skills/cn-stats/SKILL.md` 的多指标查询把 `dts` 写成字符串。同一请求只改成数组，HTTP 从 500 变成 200 并返回数值。见 [结构化 Playwright 对照](assets/2026-11-25-hub/stats-protocol.json)。
2. **文献引用的运行时与格式问题。** 实模型调用默认 `python3` 时无法解析嵌套 f-string；随包 Python 3.12.14 能运行，但 `APAFormatter` 在未提供期号时生成 `3(None)`。该技能的 `interface.json` 未声明办公运行时，也未约束调用解释器。见 [随包运行时复核](assets/2026-11-25-hub/citation-bundled-runtime.txt)及首轮执行历史。
3. **组合技能的调用指令未适配。** `grill-me/SKILL.md:6` 只有 `Call the Skill tool with "grilling"`；当前没有 `Skill` 工具，Hub 也没有 `grilling`。MiMo 明确报告无法激活，改为普通追问。`implement`、`improve-codebase-architecture` 和 `triage` 等也存在同类指令或依赖。安装成功不等于这些组合分支已打通。
4. **海外出售线索不可连接。** 已发布地址 `https://www.mergerinfo.com/api/mcp` 在本次网络返回不匹配证书；无 www 地址补测为连接中断。桌面端状态 failed、0 工具。没有关闭 TLS 校验，也没有推断为全球或永久故障。见 [MCP 协议证据](assets/2026-11-25-hub/connector-protocol.json)。
5. **Kimi 演示文稿的实模型交付未通过。** 150 秒及 360 秒两次均未生成 PPTX，反复读取格式资料，未执行导出脚本。底层本地导出单测通过只能证明脚本路径，不能代替 MiMo 端到端交付。
6. **报告登记的模型工具误用。** `research-report` 的 Python 转换和报告内容成功，但模型随后将文件登记用 JavaScript 交给 shell，退出码 2；未确认该次显式文件卡登记成功。
7. **内容评估的领域限制。** 自带参考支柱针对 B2B 营销平台，本轮报销素材三个候选全部低于阈值。完成了三候选七维评分文本，未生成完整文档、四周排期或连接其推广的外部网关。

## 22 个技能逐项结果

“样例通过”仅指该行描述的功能；“部分通过”表示仍有未打通的依赖、登记或外部流程。

| 技能 | 结果 | 实际观察 | 证据 |
|---|---|---|---|
| 文献引用 (`academic-citation-manager`) | 异常 | 默认 python3 导入语法失败；随包 3.12.14 可执行，但缺少期号时输出 3(None)。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-academic-citation-manager-real/execution.json) |
| 国家统计局数据 (`cn-stats`) | 异常 | 实际取数 500；Playwright 对照证明 dts 字符串错误，改数组后 200 并返回数据。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-cn-stats-real/execution.json) |
| 代码审查 (`code-review`) | 部分通过 | 完成本机源码和边界计算检查；缺少 Git diff 基线、规格和工单配置，未验完整双轴并行审查。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-code-review-real/execution.json) |
| 模块设计 (`codebase-design`) | 样例通过 | 给出 module/interface/depth/seam 分析和接口草案；12 个数据库方法为假设场景。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-codebase-design-real/execution.json) |
| 内容评估 (`content-eval`) | 部分通过 | 复测给出 3 个候选、7 维评分和排名；固定 B2B 营销支柱使全部候选 FAIL，未生成完整文档/排期。 | [执行](assets/2026-11-25-hub/extended/hub-current.real-skill-content-eval-real/execution.json) |
| 缺陷诊断 (`diagnosing-bugs`) | 样例通过 | 实际执行 Node，复现 total([]) 为 undefined；未改代码。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-diagnosing-bugs-real/execution.json) |
| 领域建模 (`domain-modeling`) | 样例通过 | 实际生成 GLOSSARY.md，区分预约、时段、取消和到场。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-domain-modeling-real/execution.json) |
| 方案追问 (`grill-me`) | 异常 | 正文仅调用 Skill/grilling；工具与依赖均不存在。模型声明无法激活，随后降级为普通追问。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-grill-me-real/execution.json) |
| 交接摘要 (`handoff`) | 样例通过 | 实际写出临时交接 Markdown，已保留副本。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-handoff-real/execution.json) |
| 按规格实现 (`implement`) | 部分通过 | 修改 total 并运行 node:test，1/1 通过；Skill/tdd 和 Skill/code-review 后续流程不可用。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-implement-real/execution.json) |
| 架构加深 (`improve-codebase-architecture`) | 部分通过 | 复测生成 /tmp HTML 报告；组合技能调用不可用，报告还依赖 CDN。已保留 HTML。 | [执行](assets/2026-11-25-hub/extended/hub-current.real-skill-improve-codebase-architecture-real/execution.json) |
| Kimi 演示文稿 (`open-kimi-ppt`) | 超时未完成 | 150 秒和 360 秒均未生成 PPTX；反复读取格式资料，未走到导出脚本。 | [执行](assets/2026-11-25-hub/extended/hub-current.real-skill-open-kimi-ppt-real/execution.json) |
| 原型验证 (`prototype`) | 样例通过 | 复测生成独立 HTML；独立 Playwright 点验预约、取消、重置、演练 Tab 和 480px 布局通过。 | [执行](assets/2026-11-25-hub/extended/hub-current.real-skill-prototype-real/execution.json) |
| 调研提纲 (`research`) | 样例通过 | 实际生成 outline.yaml 和 fields.yaml，保留待确认参数和 uncertain；未做联网调研。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-research-real/execution.json) |
| 调研报告 (`research-report`) | 部分通过 | 实际生成并运行转换脚本，报告保留 73、跳过不确定值；随后文件登记 JS 被当成 shell，退出码 2。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-research-report-real/execution.json) |
| 测试先行 (`tdd`) | 样例通过 | 复测完成真实红绿循环；独立加载产物函数验证空数组=0、两行订单=35。 | [执行](assets/2026-11-25-hub/extended/hub-current.real-skill-tdd-real/execution.json) |
| 概念讲解 (`teach`) | 样例通过 | 实际保存首课 HTML、速查页、MISSION、RESOURCES、学习记录和共享 CSS；Node 输出 1,2,3，9 个本地引用存在。 | [执行](assets/2026-11-25-hub/extended/hub-current.real-skill-teach-real/execution.json) |
| 整理规格 (`to-spec`) | 部分通过 | 生成本机 spec.md；缺少工单系统和标签词表，未发布，测试接缝未交互确认。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-to-spec-real/execution.json) |
| 拆成任务 (`to-tickets`) | 样例通过 | 生成两个本机任务文件，明确 02 阻塞于 01；未发布外部系统。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-to-tickets-real/execution.json) |
| 问题分拣 (`triage`) | 部分通过 | 给出 bug/needs-info 初判和缺失证据；无工单配置，无状态更新或代码复现。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-triage-real/execution.json) |
| 网页性能 (`web-perf`) | 样例通过 | 发现阻塞脚本、图片尺寸缺失等源码问题；只验静态检查，没有浏览器性能指标。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-web-perf-real/execution.json) |
| Workers 实践 (`workers-best-practices`) | 样例通过 | 读取相关 reference 并审查 worker.mjs；仅源码审查，未部署。 | [执行](assets/2026-11-25-hub/full/hub-current.real-skill-workers-best-practices-real/execution.json) |

## 11 位专家

首轮均完成对话；复验的用户输入没有提供角色名称，要求模型复述当前工作角色。11/11 正确复述所选名称后完成样例分析，验证角色配置实际进入模型上下文。专业判断的全面准确性及复杂业务执行不在本轮范围。

| 专家 | 角色名称核验 / 对话 | 证据 |
|---|---|---|
| 无障碍审计师 (`accessibility-auditor`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-accessibility-auditor-real/execution.json) |
| 应付账款专员 (`accounts-payable-agent`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-accounts-payable-agent-real/execution.json) |
| 企业培训设计 (`corporate-training-designer`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-corporate-training-designer-real/execution.json) |
| 数据工程师 (`data-engineer`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-data-engineer-real/execution.json) |
| 交易策略 (`deal-strategist`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-deal-strategist-real/execution.json) |
| 测试证据收集 (`evidence-collector`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-evidence-collector-real/execution.json) |
| 项目推进 (`project-shepherd`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-project-shepherd-real/execution.json) |
| 上线核对 (`reality-checker`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-reality-checker-real/execution.json) |
| 销售管道分析 (`sales-pipeline-analyst`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-sales-pipeline-analyst-real/execution.json) |
| 项目制作统筹 (`studio-producer`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-studio-producer-real/execution.json) |
| 威胁检测 (`threat-detection-engineer`) | 通过 | [执行](assets/2026-11-25-hub/roles/hub-current.real-expert-threat-detection-engineer-real/execution.json) |

## 5 个连接器

| 连接器 | 工具数 | 本轮结果 | 证据 |
|---|---:|---|---|
| 华夏基金指数 (`chinaamc-finance-data`) | 28 | 原生 MCP index_archives 调用成功，返回公开指数数据。 | [执行](assets/2026-11-25-hub/full/hub-current.real-connector-chinaamc-finance-data-real/execution.json) |
| 商品对比 (`fenxiang-ai-shopping`) | 8 | 原生 MCP 查询成功，返回公开商品结果。 | [执行](assets/2026-11-25-hub/full/hub-current.real-connector-fenxiang-ai-shopping-real/execution.json) |
| 保险产品检索 (`huize-insurance-product-recommendation`) | 1 | 原生 MCP 查询成功，返回产品检索资料；未投保、未提供个人信息。 | [执行](assets/2026-11-25-hub/full/hub-current.real-connector-7cc72-ance-product-recommendation-real/execution.json) |
| 库卡产品咨询 (`kuka-mcp`) | 2 | 握手和原生工具调用成功；产品咨询两次仅返回无法回答。另以 Playwright 直调 KRL 得到内容，未验证技术答案准确性。 | [执行](assets/2026-11-25-hub/roles/hub-current.real-connector-kuka-mcp-real/execution.json) |
| 海外出售线索 (`mergerinfo`) | 0 | 桌面握手 failed；直接 Playwright 探测为证书域名不匹配。 | [执行](assets/2026-11-25-hub/full/hub-current.real-connector-mergerinfo-real/execution.json) |

补充协议与业务探针均使用 Playwright APIRequestContext，执行 initialize、initialized、tools/list 和公开只读 tools/call。没有用 HTTP 200 直接代替业务判断：库卡的“无法回答”已单列。证据见 [协议](assets/2026-11-25-hub/connector-protocol.json)、[业务调用](assets/2026-11-25-hub/connector-business.json)、[库卡 KRL](assets/2026-11-25-hub/connector-kuka-krl.json)。

## 产物与独立核对

- 原型：真实点击可预约→已预约→已取消、重置及演练 Tab，480px 无横向溢出；0 页面错误、0 网络请求。见 [检查结果](assets/2026-11-25-hub/prototype-interaction.json)和 [480px 视口](assets/2026-11-25-hub/prototype-viewport-480.png)。首张长截图存在瞬时重复捕获，保留原图并在布局稳定后补拍；实际 DOM 只有一份主体。
- TDD：保留真实红绿执行记录和代码；独立加载生成的函数，`total([])=0`、两行订单结果 `35`。见 [独立计算](assets/2026-11-25-hub/extended/hub-current.real-skill-tdd-real/independent-calculation.json)。
- 架构报告：[HTML 副本](assets/2026-11-25-hub/architecture-output.html)，原件在 OS 临时目录；报告引用 Tailwind/Mermaid CDN，未据此保证离线完整展示。
- 交接摘要：[Markdown 副本](assets/2026-11-25-hub/handoff-output.md)。
- 教学的最终文件清单见对应执行目录；PPT 两次均无交付文件，未进行最终 PPTX 布局验收。

## 上游观测

以下为观测到的响应头状态，不能证明流式请求或业务回合已完成。所有请求型号和端点均匹配指定配置。

| 轮次 | 请求 | 已观察响应 | 未观察到结果 | 非 200 | 传输错误 | 型号/端点不符 |
|---|---:|---:|---:|---:|---:|---:|
| 首轮 | 306 | 302 | 4 | 0 | 0 | 0 |
| 角色/库卡复验 | 41 | 41 | 0 | 0 | 0 | 0 |
| 长流程复测 | 80 | 80 | 0 | 0 | 0 | 0 |

## 其他检查与复现

- Hub TypeScript 检查通过；现有 Vitest **50/50** 通过。使用现有 Electron Node 运行以满足本机原生模块签名限制，HTTP 测试允许绑定本机回环端口；没有修改测试断言。见 [Vitest 日志](assets/2026-11-25-hub/hub-vitest.txt)。
- 使用随包 Python 对 Hub 内容中 38 个 Python 文件执行纯编译检查，全部可解析，见 [语法结果](assets/2026-11-25-hub/python-syntax.json)。这不替代对默认解释器、依赖或业务输出的验证。
- 新增 Playwright 源码格式和 ESLint 检查通过。产品代码与 Hub 内容未修复、未发布；问题仍需后续处理。
- 凭据扫描：725 个文件、0 个压缩包条目，精确密钥命中 0，读取错误 0；范围为测试证据、报告和新增测试/签名目录夹具，不包含内核私有存储。见 [扫描结果](assets/2026-11-25-hub/credential-scan.json)。

测试源码：`apps/desktop/test/e2e/ui/hub-current.real.spec.mjs`。清单固定到本次公开签名快照；线上内容变化后需更新夹具，并继续由客户端验签。密钥通过隐藏输入或受保护环境提供，不写入命令参数或文件。

```bash
read -rs EVOWORK_UI_MODEL_KEY
export EVOWORK_UI_MODEL_KEY
export EVOWORK_UI_MODEL_PRESET=mimo-v2.6-flash
export EVOWORK_OFFICE_PYTHON="$PWD/build/office/mac-arm64/runtime/bin/python3"
node node_modules/@playwright/test/cli.js test hub-current.real.spec.mjs --project=real --retries=0
# 长流程复验：在同一受保护环境中设置 EVOWORK_UI_HUB_TIMEOUT_MS=360000，并用 -g 筛选。
unset EVOWORK_UI_MODEL_KEY
```

完整机器证据：[summary.json](assets/2026-11-25-hub/summary.json)、[首轮 JSON](assets/2026-11-25-hub/full-results.json)、[角色复验 JSON](assets/2026-11-25-hub/roles-results.json)、[长流程 JSON](assets/2026-11-25-hub/extended-results.json)。定位阶段另有一次脚本选择器失败、一次中断和一个成功 pilot，不计入首轮 38 项。
