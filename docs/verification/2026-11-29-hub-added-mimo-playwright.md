# 新增 Hub 条目 MiMo / Playwright 实测（2026-11-29）

> Git中保留报告与关键证据选摘；完整临时现场仍在本机，部分附件路径仅在原机器可用。见[选摘说明](assets/README.hub-validation.md)。

以[最近完整测试](2026-11-28-hub-full-after-fixes-mimo-playwright.md)的原 38 项为基线，当前内容目录共 74 项，新增 **36 项：12 技能、20 专家、4 连接器**。本轮只测新增部分，不把旧条目的历史结果计入通过数。

## 方法与条件

- 使用当前 Hub 源码生成 `/tmp/evowork-hub-added-20261129-v1` 本地临时签名包，全部 36 项均由真实发布、审计、客户端签名协议处理。临时私钥只驻内存，正式信任根未修改，不发布验证包。
- 真实 Electron、发货内核及宿主网关，由 Playwright 操作插件安装、技能选择、专家对话与连接器查询。模型仍为 `mimo-v2.6-flash`，端点为 `https://api.xiaomimimo.com/v1/chat/completions`。密钥只经隐藏输入与进程环境传递，不保存到文档或配置。
- 单 worker、零自动重试，单项业务上限 360 秒。每项新建隔离 HOME 和项目，不接触真实账务、客户、投保、订舱或消息发送。
- 12 个技能读取合成的本地 `input.json`，产出 `result.md` 和机器可读核对值 `result.json`。核对来源 ID、关键内容、计算、输入不被改写，以及主报告实际登记和打开。数值期望在执行前另行独立计算核验，详见 `fixture-independent-check.json`。
- 20 位专家分别用与角色相关的虚构小任务，检查角色名称、证据引用、相关回答与一次任务终态。这是角色加载及有限场景测试，不代表专业结论已全面验证。
- 四个连接器先用独立 Playwright 协议探针握手与列出工具；真实业务由 MiMo 发起指定只读查询。区分已连接、工具调用完成、返回有效数据。基金仅查公开信息，海运测试港口转换及历史运价，有赞测试公开内容，不做交易或外部修改。
- 产品源码与上轮构建一致，72 个构建/运行文件指纹无差异，因此沿用对应构建；212 个新增内容源文件和 349 个当前源码文件已留存运行前指纹。旧 38 项测试脚本、产品实现和 Hub 内容本轮不修改。

## 结果

完整 36 项每项执行一次，**原始自动结果 34 通过 / 2 失败 / 0 跳过 / 0 超时 / 0 重试**，耗时 **1991.4 秒（33.2 分钟）**。台北时间 **2026-11-29 08:31:52–09:05:03**。原始进程因两项失败退出码为 1，完整 JSON、日志与失败输出保留。

| 类别 | 本轮实际情况 |
| --- | --- |
| 12 技能 | 12/12 通过：输入未改写、报告/JSON 实际生成、核对值正确、主报告成功登记与打开；已读取全部 12 份实际报告复核 |
| 20 专家 | 19 项原始通过，1 项名称别名误报；修正名称判定后对原始实模型记录离线重放，20/20 角色/引用/相关性核对通过；另有 AI 工程师内容计数矛盾 |
| 4 连接器 | 三个取得有效业务数据；易方达可握手/调用，但本次基金画像返回空模块，工具结果报告上游 HTTP 503，业务失败 |

267 次请求全部指定 `mimo-v2.6-flash` 与同一端点，采证记录 **265 次 HTTP 200**，没有已记录的传输错误。品牌守护、项目沟通两个用例在采证结束时各有一条请求没有记录到响应，因此不宣称 267 次请求均已返回。114 次符合执行与 MCP 工具条件的请求都含原生工具提示，没有检测到不存在的编排工具指引。这里的 HTTP 200 指模型端点，与易方达工具内部报告的上游 503 分开计算。

结束后核对新增范围完全一致，每项仅一次执行记录；**36 包、212 内容源文件、349 源码文件、72 构建/运行文件、索引与测试公钥均未变化**。见 `full-integrity.json`。本轮结束后只补正了两个新增测试文件中的名称判定和重复计数，产品与 Hub 内容没有变化；最终源码差异另见 `source-delta-after-review.json`，不把补正后的源码称为已重新跑过一轮实模型。

| 用例 | 原始自动结果 / 复核说明 | 秒 |
| --- | --- | ---: |
| skill: audit-support | 通过 | 71.7 |
| skill: close-management | 通过 | 61.1 |
| skill: competitive-analysis | 通过 | 97.0 |
| skill: feature-spec | 通过 | 71.4 |
| skill: financial-statements | 通过 | 115.2 |
| skill: journal-entry-prep | 通过 | 85.1 |
| skill: metrics-tracking | 通过 | 210.6 |
| skill: reconciliation | 通过 | 74.4 |
| skill: roadmap-management | 通过 | 56.0 |
| skill: stakeholder-comms | 通过 | 52.4 |
| skill: user-research-synthesis | 通过 | 65.7 |
| skill: variance-analysis | 通过 | 86.1 |
| expert: ai-engineer | 角色检查通过；内容有计数矛盾 | 26.7 |
| expert: backend-architect | 通过 | 59.9 |
| expert: bilibili-content-strategist | 失败；名称别名误报，原输出重放通过 | 43.1 |
| expert: brand-guardian | 通过 | 28.0 |
| expert: compliance-auditor | 通过 | 66.8 |
| expert: content-creator | 通过 | 28.8 |
| expert: discovery-coach | 通过 | 24.8 |
| expert: douyin-strategist | 通过 | 26.3 |
| expert: executive-summary-generator | 通过 | 35.5 |
| expert: frontend-developer | 通过 | 32.4 |
| expert: growth-hacker | 通过 | 118.4 |
| expert: outbound-strategist | 通过 | 31.8 |
| expert: proposal-strategist | 通过 | 66.7 |
| expert: short-video-editing-coach | 通过 | 51.4 |
| expert: social-media-strategist | 通过 | 32.4 |
| expert: software-architect | 通过 | 53.9 |
| expert: supply-chain-strategist | 通过 | 21.2 |
| expert: trend-researcher | 通过 | 45.7 |
| expert: ui-designer | 通过 | 36.5 |
| expert: zhihu-strategist | 通过 | 35.0 |
| connector: efunds | 失败；空模块，工具报上游 503 | 13.8 |
| connector: oneaix-sea-rate-connector | 通过 | 34.7 |
| connector: xq-fund-data | 通过 | 14.8 |
| connector: youzan-content-search | 通过 | 15.7 |

## 发现与复核

### 角色名称断言过严（已修正测试）

界面名称为“哔哩哔哩内容策划”，实际回答先声明“Marketing Bilibili Content Strategist（B站内容策划）”。该英文标题确实来自实际安装角色正文，角色语义、两项视频选题、提纲和 E2 引用均正确。原断言只接受界面名称全文，导致误报；保留原失败，不改写原模型答复。

测试现接受界面名称或原生角色正文的正式一级标题，仍要求具体身份而非宽泛关键词。对保存的本轮 20 份真实回答离线重放全部通过，且“拿其他角色回答冒充”和只有“B站”泛词的负向对照均被拒绝。见 `expert-replay.json`。这是**已有实模型记录的离线重新验收，新增模型请求为 0**，不是额外一轮 MiMo 实测，也不拼写为原始 36/36。

### 易方达基金画像业务失败（外部服务返回异常）

真实 `fund_profile_query` 参数为 `fund_code="005827"`、`modules=["baseInfo"]`。MCP 调用完成，但 `modules={}`，错误信息列出 `fundImageDetail`、`fundBaseinfo`、`performanceComparison` 的 HTTP 503。服务提示虽含“画像已就绪”，实际返回 0 个模块，因此验收正确保持失败。模型也明确报告“业务查询未成功”，没有捏造基金名称或净值。

503 是工具结果对内部上游状态的报告，本轮没有直连这些内部接口另作核验；只能说明本次样例无有效数据，不推断所有基金工具永久不可用。没有绕过或替换服务，也未因一次服务异常修改吊销列表。

### AI 工程师回答的计数不一致（内容质量问题）

角色和证据检查通过，评测计划主体提出“正确回答、错误引用、资料缺失三类，各四条，共十二条”，结尾却写成“上述四类各选四条，首批十二条”。这是实际回答的计数矛盾，原回答及 `independent-content-review.json` 保留，未人工修饰成正确结果。专家角色加载通过不代表全部专业内容质量已验证。

### 另三个连接器的有效结果

- 海运：`cvt_port_to_code` 将上海转为 `CNSHA`，`fetch_sea_rate` 返回 **145 条** `CNSHA → DEHAM / 20GP` 历史记录，币种与正数运价均存在，两个回答中的示例行与原记录一致。历史记录不等于当前可成交报价。
- 兴全：`search_funds(query="兴全",page=1,page_size=3)` 返回 **3 条**公开基金记录，保留检索时间；基金数据日期 `as_of` 为空，未把它替换成数据日期或补造净值。
- 有赞：`search_youzan_content("会员管理")` 返回 **8 条标题和来源链接**。本轮验证搜索结果，不逐篇核验正文、最新价格或私有商户能力。

海运原自动统计将同一响应的 `structuredContent` 与 JSON 文本重复遍历，记录为 290 个表示；实际主响应是 145 条，二者不应相加。已补正测试统计，原 `connector-business-check.json` 保留，准确业务复核见 `connector-business-review.json`。补正不改变其非空数据验收结果。

### 关键技能核对

- 财务报表：收入 120000、毛利 80000、营业利润 40000、净利润 36000；仅按给定损益摘录，不补造完整资产负债或现金流。
- 分录：两笔本月摊销各 1000，借贷总额各 2000，保留未复核、未过账状态。
- 指标：5 名合格用户、2 名激活，七日激活率 0.4；重复事件、测试账户和右边界均正确处理。
- 对账：调节后银行 10000、总账 10050，按银行减总账保留 -50 未解释差额，没有强行对平。
- 路线图：F1 → F2，5 人日、总价值 19，F3 后移；容量与依赖均满足。
- 差异分析：总差异 +400，数量 +1000、价格 -600、残差 0；原因仅作为待验证假设。
- 其余技能保留审计材料未签字、结账阻塞、三个未知竞品字段、需求排除范围、延期及待决策事项、访谈反例与样本限制。全部原输入未改写，实际 Markdown 与结构化值一致。


## 检查与证据

Hub 类型及 **54/54** 测试通过；名称与统计补正后的最终完整 `pnpm run check` **退出 0，3711 通过 / 6 项既有跳过**，含格式、lint、类型、补丁预算、协议和第三方清单。预检查及最终日志分开保存。凭据扫描和两仓 diff 空白检查见 `credential-scan.json`、`diff-check.json`。

[证据目录](assets/2026-11-29-hub-added/)包含范围比对、规范化发布条目、签名清单、源码/构建指纹、连接器工具目录、合成输入与独立核对、实际矩阵及任务历史。没有提交、升级产品版本、修改执行内核、替换安装或发布。
