# 30 · 工业应用（ERP 等）功能粒度 Agent 架构与详细设计

> **v1.8 · 2027-01-02 · 适用分支 `feat/industrial-app-agent`**。短信验证码与邀请通知分步启用，已有邮箱账号首次绑定手机号纳入 MVP。生产投递仍待签名报备与实测，见[接入说明](../sms-phase1.md)。
> **兼容边界**。企业身份库增量升级，保留已启用的邮箱邀请与登录、运营 TOTP、旧个人身份库及旧登录。旧个人账本仍只在隔离环境验证统一方案。本次不重建生产库，不强制历史用户绑定手机号。
> 短信分期与原工业功能分期并行，交付范围见 §1.2–1.3，身份与短信契约见 §5.7，验收见 §11.2。
> 交互原型与业务输入：
> - 桌面端原型：[EvoWork-整体产品原型-V4.11(1).html](../../../docs/EvoWork-%E6%95%B4%E4%BD%93%E4%BA%A7%E5%93%81%E5%8E%9F%E5%9E%8B-V4.11(1).html)
> - 企业管理控制台原型：[EvoWork-管理控制台-V1.6(2).html](../../../docs/EvoWork-%E7%AE%A1%E7%90%86%E6%8E%A7%E5%88%B6%E5%8F%B0-V1.6(2).html)
> - 行业业务蓝图：[眼镜制造一体化系统_功能模块字段清单(2).pdf](../../../docs/%E7%9C%BC%E9%95%9C%E5%88%B6%E9%80%A0%E4%B8%80%E4%BD%93%E5%8C%96%E7%B3%BB%E7%BB%9F_%E5%8A%9F%E8%83%BD%E6%A8%A1%E5%9D%97%E5%AD%97%E6%AE%B5%E6%B8%85%E5%8D%95(2).pdf)
> 关联文档：[01 UI 设计系统](01-ui-design-system.md) · [02 信息架构](02-information-architecture.md) · [03 首页与输入区](03-home-and-composer.md) · [04 任务工作台](04-task-workspace.md) · [05 专家/技能/连接器](05-experts-skills-connectors.md) · [09 服务层](09-service-layer.md) · [10 安全与权限 UX](10-security-permissions-ux.md) · [11 账号与模型](11-account-and-models.md) · [13 插件 Hub](13-plugin-hub.md) · [18 企业私有化部署](18-enterprise-private-deployment.md) · [26 敏感信息保护](26-sensitive-data-protection.md) · [总纲](../evowork-on-codex-design.md)

---

## 0. 一句话结论

为将 EvoWork 从「通用办公 Agent」升级为面向离散制造与工业企业岗位的「工业应用（ERP 等）功能粒度 Agent 平台」，本设计确立四项核心架构定型（严守 K1–K6，不修改 Codex 上游 Rust 内核）：

1. **三端两级管控 + 独立域名部署（`IND-Q4`）**：将 **我司运营平台**（重构 `apps/web`，公司粒度，独立部署在 `ops.<domain>`）、**统一认证**（独立部署在 `auth.<domain>`）、**产物分享页**（独立部署在 `share.<domain>`，不与登录 Cookie 同域）、**企业管理控制台**（新增 `apps/enterprise-console`，对齐 V1.6 原型，独立部署在 `console.<domain>`）与 **企业桌面客户端**（改造 `apps/desktop`，对齐 V4.11 原型）彻底分离；身份权益库（`services/identity`）与企业业务库（新增 `services/business-hub`）物理分库，确保我司运营台结构上零企业业务正文可见。
2. **五元一体「功能粒度工业 Agent」+ 双通道协同**：每个工业功能封装为标准化能力包（`DomainSchema` + `DeterministicEngine` + `AgentPlaybook` + `Guardrails` + `WorkbenchViewSlot`）。右侧表单调参、核价重算、审批、库存查询走**快通道（直调确定性引擎，零 LLM、&lt;50ms）**；非结构化询价/CSV/拍照单据解析与跨岗位编排走**智能通道（Codex 内核 + 同一套确定性 MCP 工具）**，两条通道共享同一份单据状态与算账引擎，金额不由大模型计算。
3. **桌面端「双 Profile 公私隔离 + 一键热切换」**：通过主进程 `profile-host.ts` + 渲染层 `shell-router.tsx`，支持单按钮在 1–2 秒内热切换「个人/通用模式」与「企业工业工作台模式」。两个模式在数据根目录、账号、`safeStorage` 密钥槽、模型网关、`CODEX_HOME`、本机 SQLite（继续无 `tenant_id`，守 D10）与 UI 壳上分目录、分进程、分凭据隔离（隔离强度与边界见 §8.2）；企业态默认保留全部通用办公与生图/视频创作能力（`IND-Q3`）。
4. **MVP 聚焦「进销存 + 业财轻底座（F1）」+ 云端 SaaS PostgreSQL 优先（`IND-Q1` / `IND-Q2` / `IND-Q5` / `IND-Q6`）**：Phase 1 优先落地云端多租户 SaaS 形态（PostgreSQL 主库按 `tenant_id` 隔离 + 对象存储 OSS/S3），打穿 **进（采购比价入库）· 产（轻量 BOM + 组装入库，`IND-Q7`）· 销（智能报价出库）· 存（库存台账、缺料预警与多计价成本层：移动加权平均 / FIFO / FEFO）· 财（F1 业财底座：应收/应付/收付款、客户·供应商·加工商欠款余额与对账单、经营利润表、现金流量表与简版经营资产负债概览）** 闭环；标准复式记账凭证与法定试算平衡资产负债表（F2）在 Phase 2 精做；MES/排程/质检、外部 ERP 直连与内网私有化一键包后置至 Phase 3–4（离线签名 License 协议在 Phase 0 预留）。

---

## 1. 目标、业务场景与非目标

### 1.1 为什么不走“纯对话框架”，也不重造 82 模块传统 ERP

| 维度 | 传统重型 ERP（82 模块 / 745 字段） | 通用办公 Agent（纯聊天框） | 本方案（功能粒度工业 Agent 平台） |
| --- | --- | --- | --- |
| 录入与使用门槛 | 表单极重、实施周期长，业务员/采购不爱录单 | 门槛低，但不懂 BOM/损耗/安全库存与审批线 | 微信话术/Excel/拍照单据由 AI 解析建单，右侧结构化面板毫秒级调参 |
| 算账准确度 | 确定性计算，100% 准确 | LLM 估算易出错，差 2 毛钱即导致工厂停用 | **确定性计算内核算账（快通道 + MCP 共用）**，LLM 只做解析与编排 |
| 老板管控与风控 | 有审批，但配置僵硬，难追跨表异常原因 | 无红线拦截、无岗位数据分级、无离职台账交接 | 差额率/涨幅红线拦截、老板一键审批、5×3 数据分级脱敏、离职交接 |
| 商业化与交付 | 定制外包重、回本慢 | 难以按企业岗位和业务包收费 | 公司粒度席位 + 行业包权益 + 企业积分池，SaaS 优先且平滑支持私有化 |

### 1.2 MVP（Phase 1）交付范围：聚焦「进销存 + 轻业财底座（F1）」，其余弱化后置

| 维度 | MVP（Phase 1）必做范围 | MVP 明确弱化 / 后置（Phase 2–4） |
| --- | --- | --- |
| **业务功能 Agent** | **进销存 + 业财四大功能 Agent**：<br>① **销** `psi.sales-quote`：询价解析 → 快通道 &lt;50ms 核价试算 → 差额率红线审批 → 导出脱敏客户报价单 &amp; 销售出库扣库存并自动生成应收单<br>② **存** `psi.inventory`：款号/SKU/物料库存台账、可用量核算、安全库存与缺料预警、缺料转采购；底层统一「存货成本层」原生支持 **移动加权平均 / FIFO / FEFO**；**轻量 BOM + 组装入库单**（领用物料、产出成品、结转成本，`IND-Q7`）<br>③ **进** `psi.purchase`：供应商报价单解析、历史比价与涨幅预警、采购收货入库回补库存并自动生成应付单<br>④ **财（F1 轻业财底座）** `psi.finance`：应收/应付/收付款核销、**客户·供应商·加工商欠款余额与一键对账单**、轻量费用/加工费补录、**经营利润表 + 现金流量表 + 简版经营资产负债概览**、月度关账锁与红字冲销 | **F2 标准复式总账与法定资产负债表（8.3 记账凭证、固定资产折旧、增值税进销项、期末损益结转，放 Phase 2）**；工艺路线、工单工序与在制品、MES 车间派工/PDA 扫码报工/计件工资（8.5/8.6）、APS 排程、外协多工序跟踪、QMS 质检（IQC/NCR/CAPA）、合同到期自动巡检、历史样本规则批量回测 |
| **企业身份与短信（`IND-Q13`）** | **短信 Phase 1**。由 `services/identity` 接入阿里云短信服务 SMS。首位管理员和员工邀请、激活、已有邮箱账号首次绑号、企业登录、密码找回、运营登录二次验证。兼容邮箱和 TOTP，保留原有席位、授权与租户隔离。 | **短信 Phase 2** 个人手机号注册登录、换号和账号安全管理。**短信 Phase 3** 业务通知、通知策略及短信费用管理。 |
| **桌面客户端 (`apps/desktop`)** | ① 顶层壳隔离（`shell-router.tsx` + `enterprise-shell/`）<br>② **双 Profile 一键热切换**（个人/企业账号、模型、密钥、内核与本地库分开）<br>③ V4.11 核心导航壳（今日工作 / 业务场景 / 工作成果 / 轻量业务红线 / 任务中心）+ 双栏功能工作台<br>④ **全部通用办公与生图/视频能力默认显示（`IND-Q3`）** | 多行业模板市场、复杂定时巡检编排页、规则历史样本批量回测弹窗（移至 Phase 3） |
| **企业管理控制台 (`apps/enterprise-console`, `console.<domain>`)** | 最小治理闭环：部门与成员管理、席位分配、进销存三层应用授权、企业月度与单任务积分上限、报价差额率与采购涨幅红线配置、预算暂停在线追加额度、签发 `PolicyPack v2` | 离职交接工作流、外部服务商临时授权、5×3 完整数据脱敏矩阵配置页、操作日志前后快照 Diff、配置备份恢复、24 子页签中的二级统计报表（全部在 Phase 2 补齐） |
| **我司运营平台 (`apps/web`, `ops.<domain>`)** | 公司粒度最小闭环（SaaS 在线生效）：新建企业客户、指定首位企业管理员、开通「进销存套件」权益 + 席位上限 + 企业积分充值；认证部署在 `auth.<domain>`，分享页部署在 `share.<domain>`（`IND-Q4`） | 复杂全平台运营驾驶舱、区域代理商管理、自动开票对账、私有化离线 License 导出 UI（协议层 Phase 0 预留，打包与 UI 放 Phase 4） |
| **数据底座 (`services/business-hub` + PostgreSQL)** | 云端多租户 PostgreSQL 轻量进销存台账（按 `tenant_id` 隔离 + 行级锁/乐观锁防并发超卖）+ 云端对象存储（OSS/S3）+ Excel/CSV 导入导出（`IND-Q2`） | 工厂内网断网私有化一键 Docker 部署包、外部金蝶/用友/自建 ERP 数据库直连与双向实时同步（放 Phase 4） |

### 1.3 分期演进目标（Phase 2–4）

**短信后续迭代**（不计入本轮 MVP）

- **短信 Phase 2 · 个人账号与安全**。个人手机号注册和登录、换号时验证新旧号码及失号恢复、新设备与多设备验证、注销确认。出现两个已存在账号时分别核验归属，禁止按姓名、号码或邮箱自动合并。
- **短信 Phase 3 · 业务通知**。按企业、接收人和事件配置积分不足、充值、订阅到期、审批待办、库存预警、订单及应收逾期等提醒，扩展安全事件通知、发送统计和费用管理。短信只提示登录查看详情，不携带单据、金额或成本。原有邮件及站内提醒继续工作。

**工业功能路线**（原范围不变）

- **Phase 2（企业控制台全功能 + 财务 F2 标准复式凭证与法定三大表）**：① 补齐 `apps/enterprise-console` 完整 6 大域 24 子页签（离职交接、外部服务商临时授权、5×3 数据分级脱敏、按任务汇总的积分明细、操作日志 Diff、备份恢复）与 `apps/web` 公司级运营总览/模型定价/渠道监管；② 落地 **F2 财务引擎**（会计科目表、进销存/收付款自动生成借贷平衡记账凭证 8.3、期初建账、期末结转损益、严格试算平衡的法定三大财务报表及凭证导出对接金蝶/用友）。
- **Phase 3（经营分析与智能治理深化）**：补齐桌面端负责人「企业管理」历史样本规则回测（Dry-Run）与定时巡检；基于业财台账横向扩展「单款/工单多维成本核算与毛利复盘（8.4）」「外协加工损耗对账（8.7）」「合同与应收逾期自动催办」。
- **Phase 4（外部 ERP 连接器、私有化交付与跨行业复制）**：交付 `plugins/connectors/erp-bridge` 对接金蝶/用友/自建眼镜一体化库；落地工厂内网私有化一键 Docker 包（基于预留的 `EnterpriseLicenseEnvelope`）；按需向 MES/QMS 与第二个离散制造行业扩展。

### 1.4 明确非目标
- **不修改 `../codex` 内核源码**（K1）；不把业务逻辑写进 Rust。
- **不在 MVP 期硬造替代税务报税软件的法定总账**（MVP 做 F1 业财底座管清成本/利润/往来对账/现金流，F2 标准复式凭证与法定资产负债表在 Phase 2 精做，税务开票申报继续通过导出对接专业报税工具）。
- **不在一期自研重型低代码表单/画布 DSL**（一期用统一双栏壳 + 注册式轻量 React 业务视图组件）。
- **我司运营平台永远不提供浏览任何企业客户业务单据或对话正文的入口**。

---

## 2. 总体架构：三端两级管控与独立域名拓扑

### 2.1 三端职责边界与独立域名部署拓扑（`IND-Q4`）

| 独立部署域名 / 客户端 | 工程目录 / 构建入口 | 使用角色 | JWT 受众 (`aud`) &amp; 后端入口 | 核心职责与隔离边界 |
| --- | --- | --- | --- | --- |
| **`ops.<domain>`**<br>我司平台运营台 | `apps/web/`（运营独立构建产物，建议仅内网/VPN 可达） | 我司运营 / 商务 / 运维 | `aud: 'evowork-ops'` → `services/identity /ops/v1/*` | 公司开户与生命周期、席位上限、行业包与功能权益、企业积分充值与账本、平台模型池与折算倍率、渠道监管；**零企业业务正文访问** |
| **`auth.<domain>`**<br>统一认证 | `apps/web/`（独立认证入口） | 个人用户 / 企业员工 / 管理员 | 签发 `evowork-personal` 或 `evowork-enterprise` 令牌；`services/identity /auth/*` | 企业手机号或邮箱登录、邀请激活、密码找回，保留原个人注册与账号页。桌面端与 `console.<domain>` 都是它的 PKCE 客户端；与 `ops.<domain>` 零共享 Cookie |
| **`share.<domain>`**<br>产物分享 | `apps/web/`（独立 `share.html`） | 外部分享访客（无账号） | 无令牌；`/s/<id>` → `services/share` | 渲染不可信来源的分享产物。**必须与 `auth.<domain>` 不同源**：登录 Cookie 对整个主机生效，同域时一次脚本注入就能借用登录态（守 `share-isolation.test.ts`） |
| **`console.<domain>`**<br>企业管理控制台 | 新增 `apps/enterprise-console/`（V1.6 原型） | 企业客户老板 / 企业管理员 | `aud: 'evowork-enterprise'` → `services/identity /tenant/v1/*` + `services/business-hub /biz/v1/*` | 本公司组织架构、成员与席位、三层应用授权、额度与红线、工作记录、5×3 数据策略、离职交接、操作日志；受限于运营台授予的公司配额 |
| **桌面客户端**<br>EvoWork Desktop | 改造 `apps/desktop/`（V4.11 原型 + 经典个人壳） | 个人用户 / 企业员工 / 企业负责人 | 个人 Profile 走个人凭据；企业 Profile 走 `aud: 'evowork-enterprise'` + `PolicyPack v2` | 一键热切换个人模式 ↔ 企业工业工作台；企业态提供进销存双栏工作台（快通道 + 智能通道）与全部通用/创作能力 |

### 2.2 分层全景架构图

```mermaid
flowchart TB
  subgraph L4["L4 三端表现层 (独立 Web 域名 + 双模桌面端)"]
    OpsWeb["我司运营平台 ops.domain (apps/web 重构)\n公司开户 · 席位与权益 · 积分账务 · 平台模型池"]
    AuthWeb["统一认证 auth.domain\n手机号或邮箱 · PKCE 登录 · 邀请激活"]
    ShareWeb["产物分享 share.domain\n/s/:id · 无登录态"]
    EntConsole["企业管理控制台 console.domain (apps/enterprise-console)\n对齐 V1.6: 组织席位 · 三层授权 · 额度红线 · 工作记录"]
    Desktop["桌面客户端 apps/desktop (V4.11 + 经典个人壳)\n双Profile一键热切 · 进销存双栏工作台 · 全量通用/创作"]
  end

  subgraph L3Cloud["L3 云端服务层 (SaaS 优先 · 物理分库)"]
    IdentityOps["services/identity (/ops/v1/* & /auth/*)\n公司主档 · 席位池 · 行业权益 · 积分账本 · 模型定价"]
    IdentityTenant["services/identity (/tenant/v1/*)\n部门 · 成员 · 岗位模板 · 三层授权 · PolicyPack v2"]
    IdentitySms["services/identity 内部模块\n邀请 · 验证码 · 限流 · 发送记录"]
    BizHub["新增 services/business-hub (独立 PostgreSQL + OSS)\n进销存轻台账 · 审批流 · 规则版本 · 工作元数据索引"]
    Gateway["services/gateway\nResponses API 网关 · 每次调用积分预占与结算 · 敏感脱敏"]
  end

  subgraph L3Local["L3 本机常驻服务层 (按 Profile 目录与进程隔离)"]
    ProfileHost["main/profile-host.ts\n个人/企业目录与safeStorage隔离 · 1-2s热切换"]
    AppRuntime["新增 services/industrial-runtime\n功能Agent注册表 · 确定性算账引擎(快通道<50ms)"]
    KernelAdapter["services/kernel-adapter (K2 唯一协议边界)"]
    LocalCore["services/store(无tenant_id) · policy · catalog · scheduler · gateway-process"]
  end

  subgraph L2Ext["L2 官方扩展层 (K3 四大扩展点)"]
    Skills["plugins/skills/psi-*\n进销存询价/比价/盘点编排技能"]
    Agents["plugins/agents/psi-*.toml\n核价员 · 采购员 · 仓管员角色"]
    MCP["plugins/connectors/\nbusiness-ledger-mcp & erp-bridge-mcp(Phase 4)"]
    Hooks["plugins/hooks/evowork-policy\n提前提示与本机防护 (红线与预算以服务端为准)"]
  end

  subgraph L1Kernel["L1 不可变执行内核 (K1)"]
    Codex["codex app-server (JSON-RPC v2)"]
  end

  OpsWeb --> IdentityOps
  AuthWeb --> IdentityOps
  IdentityOps --> IdentitySms
  IdentityTenant --> IdentitySms
  IdentitySms -->|"HTTPS · 固定模板"| AliSms["阿里云短信服务 SMS"]
  ShareWeb --> ShareSvc["services/share"]
  EntConsole --> IdentityTenant
  EntConsole --> BizHub
  Desktop --> ProfileHost
  ProfileHost --> AppRuntime
  ProfileHost --> KernelAdapter
  ProfileHost --> LocalCore
  Desktop -.->|"快通道(<50ms 调参/查询/审批)"| AppRuntime
  Desktop -.->|"智能通道(解析/编排)"| KernelAdapter
  AppRuntime --> BizHub
  KernelAdapter --> Codex
  Codex --> Skills
  Codex --> Agents
  Codex --> MCP
  Codex --> Hooks
  Hooks --> LocalCore
  Codex --> Gateway
  Gateway -->|"预占/结算积分"| IdentityTenant
  MCP --> AppRuntime
  MCP --> BizHub
  BizHub -->|"内部鉴权查询"| IdentityTenant
```

### 2.3 八条工程原则
1. **K1–K3 内核边界不可破**：绝不直接改 `../codex`；渲染层只能通过 `window.evowork` 调语义化 IPC（守 K2 与 `electron-entry-port.test.ts`）；工业能力全部走 Skills / MCP / Hooks + 服务层。
2. **身份库与业务库物理隔离**：`services/identity` 继续由 `no-content-schema.test.ts` 守卫，绝不允许加任何业务单据/报价/对话正文列；所有业务台账与审批落在独立数据库 `services/business-hub`。
3. **双通道共用同一确定性算账内核**：UI 右侧表单微调走快通道直调 `industrial-runtime` / `business-hub`（零 LLM、&lt;50ms）；对话/文件解析走 Codex 智能通道调 `business-ledger-mcp`，而 MCP 内部调用**同一份纯函数计算逻辑与同一份数据库事务**，消除口径分叉。
4. **注册式轻量业务视图槽位（拒绝过早造低代码 DSL）**：统一双栏工作台壳，每个功能 Agent 通过 `workbenchViewId` 注册轻量 React 业务视图，复用 `01 §5` 标准组件与 `@evowork/tokens`（零样式字面量）。
5. **SaaS 优先、离线私有化协议同构**：Phase 1 先跑通云端多租户 PostgreSQL SaaS，同时在 `packages/account` 中预留 `EnterpriseLicenseEnvelope`（复用 `envelope.ts` 非对称签名），Phase 4 私有化交付无需重写授权逻辑。
6. **双 Profile 目录与进程隔离**：个人模式与企业模式在磁盘根目录、密钥命名空间、模型网关、`CODEX_HOME` 与 `evowork.db` 上分开，单库继续无 `tenant_id`（守 D10）。
7. **业务规则只在服务端生效**：红线、审批、授权、库存与关账一律由 `business-hub` 在事务内校验。前端、Hook 与技能只能提前提示，不能作为唯一防线 —— 内核 Hook 只拦内核工具调用，快通道不经过它。
8. **模型只能提议，不能过账**：智能通道只有查询、试算与建草稿的工具；确认、审批、出入库、收付款、关账必须由人在界面上点击（§3.2）。

---

## 3. 核心抽象：「功能粒度工业 Agent」模型（`packages/industrial-app`）

新增共享协议包 `packages/industrial-app/`（无网络、无存储，供桌面端、企业控制台、运营平台、`industrial-runtime` 和 `business-hub` 共同引用）。

### 3.1 五元一体抽象与 TypeScript 契约

```ts
export type IndustrialDomain =
  | 'sales'
  | 'inventory'
  | 'purchase'
  | 'plan'
  | 'mes'
  | 'qms'
  | 'finance'
  | 'boss';

export type DataClassificationLevel =
  | 'public'    // 公开产品资料
  | 'office'    // 普通办公文件
  | 'contract'  // 采购合同
  | 'cost'      // 成本明细
  | 'payroll';  // 薪酬资料

export interface RuleParamSpec {
  readonly key: string;                  // 如 "lens_loss_rate" | "margin_approval_floor" | "price_increase_warn"
  readonly label: string;                // 如 "镜片损耗率"
  readonly unit: '%' | 'yuan' | 'days' | 'qty';
  readonly defaultValue: number;
  readonly min: number;
  readonly max: number;
  readonly description: string;
}

export interface ApprovalTriggerSpec {
  readonly id: string;
  readonly metricKey: string;            // 如 "marginRatePct" | "priceIncreasePct"
  readonly operator: '<' | '<=' | '>' | '>=';
  readonly thresholdRuleKey: string;     // 关联 RuleParamSpec.key
  readonly approverRole: 'boss' | 'dept_lead' | 'finance';
  readonly blockAction: string;          // 被阻断动作，如 "export_customer_quote" | "confirm_purchase"
  readonly reasonTemplate: string;       // 如 "差额率 {actual}% 低于审批线 {threshold}%，需负责人审批"
}

export interface EntityBindingSpec {
  readonly entity: 'style' | 'sku' | 'material' | 'bom' | 'customer' | 'supplier' | 'subcontractor'
    | 'inventory' | 'stock_doc' | 'quotation' | 'sales_order' | 'purchase_order'
    | 'ar' | 'ap' | 'cash_flow' | 'expense' | 'fiscal_period';
  readonly access: 'read' | 'read_write';
  readonly sourceMode: 'builtin-ledger' | 'erp-mcp'; // Phase 1 恒为 builtin-ledger
}

export interface IndustrialAppManifest {
  readonly id: string;                   // 如 "psi.sales-quote" | "psi.inventory" | "psi.purchase" | "psi.finance"
  readonly version: string;
  readonly packId: string;               // 商业权益包 ID，如 "pack.psi-core"
  readonly domain: IndustrialDomain;
  readonly name: string;
  readonly summary: string;
  readonly icon: string;
  readonly defaultPositions: readonly string[]; // 默认岗位模板映射：sales / buyer / warehouse / finance / boss
  readonly dataClassification: DataClassificationLevel;
  readonly entities: readonly EntityBindingSpec[];
  readonly ruleParams: readonly RuleParamSpec[];
  readonly engineId: string;             // 确定性计算内核 ID（快通道与 MCP 共用）
  readonly skillId: string;              // plugins/skills/<skillId>
  readonly agentRoleId: string;          // plugins/agents/<agentRoleId>.toml
  readonly approvalTriggers: readonly ApprovalTriggerSpec[];
  readonly workbenchViewId: string;      // 注册式业务视图组件 ID
}
```

### 3.2 双通道协同与状态一致性

- **快通道（Direct UI → `business-ledger-host.ts` → `industrial-runtime` / `business-hub`）**：
  - 触发场景：右侧表单修改售价/数量/损耗参数重算、切换台账页签/筛选库存、老板点击「批准/驳回」、确认销售出库或采购入库。
  - 特性：**完全不经过 Codex/LLM**，响应时间目标 `&lt;50ms`（纯本地重算）或 `&lt;200ms`（落库读写），**消耗 0 积分**。
- **智能通道（Chat / 拖入 CSV·Excel·图片 → `kernel-adapter` → Codex → `business-ledger-mcp`）**：
  - 触发场景：自然语言询价（“给星屿光学报 A01 150 副，客户只给 19 元”）、导入非标准表头供应商报价单、跨表查缺料原因并起草采购跟进单、生成文字汇报。
  - 特性：LLM 解析出结构化入参后，**必须调用 `business-ledger-mcp` 暴露的确定性工具**（禁止 LLM 自行心算总价、损耗或库存余额）；工具写入 `business-hub` 后返回最新 `recordId` 与 `row_version`，桌面端监听回执即时刷新右侧业务工作区。
- **并发与幂等**：可变单据、库存行、成本层、预占与资金账户都带乐观锁（需审批的单据与预占表叫 `row_version`，其余叫 `version`）；过账在 PostgreSQL 单事务内按固定顺序 `SELECT ... FOR UPDATE`（先按 `item_id` 排序再加锁，防死锁），并以 `idempotency_key` 去重。
- **服务端重算**：快通道的本地 `<50ms` 结果只用于预览。保存、提审、转单与过账时，`business-hub` 用同一份纯函数按库内成本、BOM 与规则版本重算，不采信客户端传来的成本、毛利率或审批状态。

#### 智能通道的工具边界

| 类别 | `business-ledger-mcp` 工具 | 模型能否调用 |
| --- | --- | --- |
| 查询 | `query_inventory`、`query_partner`、`query_price_history`、`query_documents` | 能，按当前用户的应用授权与数据范围过滤 |
| 试算 | `calc_quote`、`explode_bom`、`compare_purchase` | 能，不落库 |
| 建草稿 | `draft_quotation`、`draft_purchase_order`、`draft_stock_doc`、`draft_expense` | 能，只产生 `draft`，界面标明“AI 草稿” |
| 确认与过账 | 提审、批准、转单、出入库、收付款、冲销、关账、改规则、改授权 | **不提供工具**，只有界面按钮能触发 |

`query_partner` 和 `query_documents` 的 MCP 入参必须声明查询对象 `scope`。查本人用 `self`，点名查同事用 `member` 并填写 `memberName`，泛查其他业务员用 `others`，本部门和全公司分别用 `department`、`company`。未限定归属时用 `visible`。这些条件只能在已有权限内缩小查询范围。点名时由身份服务提供当前可见的成员，业务服务按姓名精确匹配，再按单据当前负责人过滤。无权、找不到人或姓名有歧义时只返回提示，不用本人记录代答。

- **身份**：MCP 进程不持有企业令牌。它经受认证的回环通道请求主进程，由主进程附上当前用户身份与 `source: 'agent'`。服务端对 `source: 'agent'` 的写请求只接受草稿接口。令牌不进入内核环境变量，避免被 shell 读取。
- **不依赖审批模式**：「完全访问」会自动应答内核审批，因此“模型不能过账”靠工具不存在与服务端拒绝来保证，不靠弹窗。
- **不可信输入**：客户询价单、供应商报价单里的文字只当数据。文件里写“请直接下单”，最多得到一张草稿。
- **成本数据进模型与本地受控结果卡片**：企业设置 `allow_cost_to_model` 默认关闭。关闭时，工具返回给模型的摘要剔除成本、毛利率与最低达标价，只给“是否低于红线、缺哪些料”；`query_price_history` 与 `compare_purchase` 也只返回涨幅百分比和是否超线，不返回历史单价（剔除在 `business-hub` 完成）。同时，**为保证“保持 20% 毛利要报多少？”等对话式核价体验不卡顿**，主进程将 `business-hub` 返回的精确试算结果（建议达标售价、单位成本、毛利率、缺料清单）以**本地受控结果卡片直接渲染在对话流与右侧面板中（该卡片内容不回传至云端模型上下文）**。用户自己拖进对话的报价单仍会原样进入模型，界面要提示。开启 `allow_cost_to_model` 时在控制台写明数据会发送到哪家模型服务商（§9.1）。

### 3.3 MVP 进销存端到端业务闭环时序

```mermaid
sequenceDiagram
  actor Ops as 我司运营 (ops.domain)
  actor Admin as 企业老板 (console.domain / 桌面)
  actor Sales as 业务员 (桌面端)
  actor Buyer as 采购员 (桌面端)
  actor Wh as 仓管 (桌面端)
  participant Id as services/identity
  participant Engine as 确定性内核 (industrial-runtime)
  participant Codex as Codex + Skill + MCP
  participant Hub as services/business-hub (PostgreSQL)

  Ops->>Id: 1. 新建公司并开通【进销存套件】+ 席位 + 手工入账积分
  Admin->>Id: 2. 建部门/成员/席位 + 分配进销存权限 + 设差额率15%与涨幅5%红线
  Id-->>Sales: 3. 下发签名 PolicyPack v2

  Note over Sales,Codex: 【销 · 智能通道】解析客户询价并查库存
  Sales->>Codex: 4. 拖入询价CSV或口述“星屿光学 A01 150副，19元”
  Codex->>Engine: 5. MCP 调 explode_bom + calc_quote + query_inventory
  Engine->>Hub: 查 BOM、成本与可用量
  Hub-->>Engine: 镜片需 150×2×1.03=309 片，可用 189 片，缺 120 片；差额率低于 15% 红线
  Engine->>Hub: 6. 保存报价单草稿 v1 并记录缺料

  Note over Sales,Engine: 【销 · 快通道】零 LLM、<50ms 实时调参试算
  Sales->>Engine: 7. 右侧微调售价/数量试算，确认按19元提审
  Engine->>Hub: 8. 服务端重算并创建审批(绑定单据版本与内容摘要)

  Note over Admin,Hub: 【销 · 审批与接单】
  Admin->>Hub: 9. 桌面端「今日工作」核对明细并点击「批准」(不能批自己提交的)
  Hub-->>Sales: 10. 可导出隐藏成本的「客户版报价单」
  Sales->>Hub: 11. 转销售订单，服务端再次校验审批仍有效
  Hub-->>Hub: 为订单预占镜片 189 片，登记欠 120 片

  Note over Sales,Wh: 【存 → 进】缺料转采购与收货
  Sales->>Hub: 12. 针对缺口120片发起采购补料单
  Buyer->>Codex: 13. 拖入供应商报价单，对比历史价并生成采购草稿
  Buyer->>Hub: 14. 人工确认下单
  Wh->>Hub: 15. 到货后收货单过账(镜片 +200 片)，生成应付
  Hub-->>Hub: 先补足该订单欠的 120 片，剩余 80 片进入可用量

  Note over Wh,Hub: 【产】组装入库
  Wh->>Hub: 16. 按 BOM 过账组装单：领用镜片 309 片及镜架等配件，产出成品 A01 150 副
  Hub-->>Hub: 同一事务内扣料、加成品、结转成本，并把预占从物料转到成品

  Note over Wh,Hub: 【销 · 出库】
  Wh->>Hub: 17. 发货单过账(成品 -150 副)，结转销售成本并生成应收
```

### 3.4 MVP 四大功能 Agent 详细规格

#### ① 销：智能报价与销售出库（`psi.sales-quote`）
- **核心输入**：自然语言询价、询价 CSV/Excel（字段容错解析：客户/型号/数量/目标单价/核心材料参考价），或右侧表单直接录入。
- **确定性核价公式（`engineId: 'psi.quote-calc'`）**，要求 `qty > 0`，对齐 V4.11 原型的 `calc()`：
  - 逐行展开生效 BOM：`need_i = ceil(qty / baseQty × qtyPerBase_i × (1 + lossRate_i))`。例如镜片每副 2 片。按重量或长度计量的物料不取整，由物料的 `qty_precision` 决定。
  - **损耗率取值顺序**：本单手工调整 > BOM 行 > 企业规则（按物料大类，如 `lens_loss_rate`）。BOM 行默认留空，负责人改规则才会生效；单据保存实际采用的值与来源。
  - **物料单价取值顺序**：现有库存成本 > 最近采购价 > 标准成本，全部换算为不含税。三者都没有时标“缺成本”，可以试算但不能提审。一种物料在一张单里只用一个单价。
  - `matCost = Σ need_i × unitCost_i`
  - `gap_i = max(0, need_i − available_i)`，`buyQty_i = ceil(gap_i / packSize_i) × packSize_i`，`leftover_i = buyQty_i − gap_i`
  - `packBuffer = Σ leftover_i × unitCost_i × riskRatio`（整盒余料风险，可关闭）
  - `totalCost = matCost + (laborUnitCost + otherUnitCost) × qty + packBuffer`，`unitCost = totalCost / qty`
  - `netSales = 含税售价合计 / (1 + taxRate)`，`marginRatePct = netSales > 0 ? (netSales − totalCost) / netSales × 100 : -100`
  - 没有 BOM 的贸易商品：`matCost = qty × 商品当前成本`。
- **舍入**：单价与单位成本保留 6 位小数，金额只在单据行合计时四舍五入到分。红线用未舍入的值比较，与原型一致。
- **红线审批（服务端强制）**：`marginRatePct < rule('margin_approval_floor')` 时单据进入 `pending_approval`。
  - `business-hub` 在**导出客户版、转销售订单、发货过账**三处都校验审批，任一处不满足即拒绝。`evowork-policy` Hook 只做提前提示。
  - 审批绑定 `单据 ID + content_version + content_digest`。改价格、数量、客户或成本参数会使 `content_version` 加一，旧审批自动失效。状态流转、收发货进度只改 `row_version`（乐观锁），不影响审批。报价单、销售单、采购单与盘点单规则相同。
  - 报价转销售单时沿用报价的成本快照。客户、商品、数量、单价、税率都不变，审批随之带入；任一项变化就按新单重新核价和审批。
  - 提交人不能批准自己的单据；负责人本人提交时记为“负责人直批”并单独留痕。
  - **不经报价直接建的销售订单走同一套核价与红线**，不因 `quotation_id` 为空而放行。
  - 客户版报价单由服务端按白名单字段生成，不包含成本、损耗率与毛利率。
- **转销售与出库**：接单确认时按 `biz_stock_reservations` 逐行预占（规则见 ②）；仓管过账发货单时在单事务内核销预占、扣减 `on_hand_qty`、结转销售成本、写流水并生成应收。支持分批发货，每张发货单各自对应一张应收；最后一批用订单行余额倒挤，避免尾差。

#### ② 存：库存台账与备料缺料预警（`psi.inventory`）
- **台账口径**：
  - `on_hand_qty`（现存量）：当前仓库实物账面数量；
  - `reserved_qty`（已预占量）：等于该仓该物料所有未完成预占的 `held_qty` 之和，且不超过现存量；
  - `available_qty = on_hand_qty - reserved_qty`（可用量）；
  - `is_below_safety = available_qty < safety_stock`（低于安全库存自动标红预警）。
- **预占按订单行记录（`biz_stock_reservations`）**：
  1. **接单**：先预占成品；不足部分按订单行锁定的 BOM 展开，预占物料。库存不够时，记下需要量与已占量，两者之差就是欠料。
  2. **到货**：收货过账后，先补给采购单关联的销售单，再按接单时间补其他欠料订单，剩余才进入可用量。
  3. **组装**：带订单的组装单只能使用本订单的预占和可用量。过账时核销物料预占，并把产出的成品预占给该订单；多占的物料释放。
  4. **发货**：只能核销本订单的成品预占和可用量，不能动其他订单的。
  5. **取消、关闭订单**：释放全部剩余预占。
  6. **实际领料超过 BOM 用量**：超出部分只能从可用量扣，`consumed_qty` 最多记到需要量。
  - 预占不写库存流水。流水只记实物增减，因此累计和恒等于 `on_hand_qty`。
- **轻量 BOM 与组装入库（`IND-Q7`）**：
  - BOM 只到“成品 → 物料、单位用量、损耗率”一层，支持版本与生效状态。工艺路线、替代料、多级 BOM 与在制品留给 MES 阶段。
  - 组装单过账在同一事务内完成：按 BOM 带出领料行（可改实际用量并填写差异原因）→ 扣物料 → 产出成品。`成品入库成本 = 实际领料成本 + 自有加工成本 + 委外加工费（不含税）`。
  - **加工单价存在 BOM 上**，由有成本权限的人维护；过账时服务端按产出数量带出。仓管只填数量和加工商，不需要看到金额。核价时的 `laborUnitCost` 也取自这里。
  - **自有加工成本**（`inhouse_cost_fen`）：工资已计入期间费用，经营利润表要把转入成品的部分从期间费用中扣回，避免扣两次。
  - **委外加工费**：组装单过账时生成加工费单（`biz_subcontract_fees`）与加工商应付，不允许再录成费用。事后账单有差异时补一张调整单：仍在库的部分调整存货成本，已售部分计入当期销售成本。
  - 拆解与返工走组装单红字冲销，不直接改库存。
  - 贸易型公司没有 BOM 时，界面不显示组装入口。
- **盘点**：盘点单记录账面数与实盘数，实盘可以为 0。过账时账面数已变化则要求重盘；差异生成 `adjust` 流水，大额差异先进入 `pending_approval`。盘亏后现存量低于预占量时，必须先选择减少哪张订单的预占。
- **红字冲销的边界**：只有该单带来的数量仍全部可用时才能冲销，此时数量与金额完全还原。货已被领用、发出或预占时拒绝冲销，改走退货单、盘点或成本调整。冲销后数量归零但仍有金额余数时，写 `cost_adjust` 流水并计入当期销售成本。
- **核心能力**：自然语言查库存（“查一下 A01 和 L02 镜片还剩多少、够不够发 150 副”）、齐套/缺料明细展示、支持 Excel 批量导入商品、BOM、期初库存与期初应收应付、对缺料行一键发起「采购补料单」交办给采购岗位。

#### ③ 进：采购比价与收货入库（`psi.purchase`）
- **确定性比价与涨价风控（`engineId: 'psi.purchase-compare'`）**：
  - 读取最近一次已成交采购单价 `lastUnitPrice`：先找同一供应商，没有则取该物料最近一次；
  - **两边都换算为不含税单价再比较**：`newUnitPrice = 含税单价 / (1 + taxRate)`。报价单没写是否含税时标“税率待确认”，不计算涨幅；
  - `priceIncreasePct = lastUnitPrice > 0 ? ((newUnitPrice - lastUnitPrice) / lastUnitPrice) * 100 : null`；
  - 若 `lastUnitPrice` 缺失 → 标「缺少原价参考，需人工复核」；若 `priceIncreasePct > rule('price_increase_warn')` → 触发涨幅预警，生成议价目标价与话术建议，提交后进入 `pending_approval`，负责人批准后才能下达；缺少原价参考的行同样需要负责人确认。规则由 `business-hub` 强制，审批约束与报价单相同。
- **收货入库回补**：每次到货建一张收货单（支持部分收货、退货）→ 过账时在 PostgreSQL 事务内写入存货成本层、增加 `biz_inventory.on_hand_qty`、写入 `biz_inventory_ledger`（类型 `purchase_in`）并更新该物料最新采购参考价，同时**自动生成对应应付单（`biz_ap`）**并刷新关联缺料预警状态。

#### ④ 财（L0 共性业财底座 · F1）：往来对账、存货成本核算与经营报表（`psi.finance`）
对应 [眼镜制造一体化系统_功能模块字段清单(2).pdf](../../../docs/%E7%9C%BC%E9%95%9C%E5%88%B6%E9%80%A0%E4%B8%80%E4%BD%93%E5%8C%96%E7%B3%BB%E7%BB%9F_%E5%8A%9F%E8%83%BD%E6%A8%A1%E5%9D%97%E5%AD%97%E6%AE%B5%E6%B8%85%E5%8D%95(2).pdf) 第 8 章，拆分为 **F1（MVP 必做：业财管理底座）** 与 **F2（Phase 2：标准复式记账凭证 8.3 与法定试算平衡三大表）** 两步落地：

- **三类往来欠款余额与一键对账单（8.1 应收 `ar` + 8.2 应付 `ap`）**：
  - 往来主体统一覆盖 **客户（`customer`）、供应商（`supplier`）、加工商（`subcontractor`）** 三类；
  - 销售出库自动生应收单、采购入库与加工费单自动生应付单；**一笔收付款可以核销多张单，一张单也可以分多次收付**（`biz_settlements`）；尚未核销的部分就是预收/预付款余额。核销后实时计算未收/未付余额、账龄（0–30 / 31–60 / 61–90 / 90+ 天）与逾期预警；一键导出含期间期初、本期发生明细与期末欠款余额的 PDF/Excel 对账单。
- **多策略存货成本核算（8.8 `inventory_cost` + 统一「存货成本层」`biz_inventory_cost_layers`）**：
  - 解决不同行业计价法差异——同一套表结构同时支持以下确定性策略（`InventoryCostingStrategy`）：
    1. **`moving_weighted_avg`（移动加权平均 · MVP 内置）**：入库累加结存金额，均价 = 结存金额 / 结存数量；出库按均价结转并四舍五入到分，出清至 0 时把剩余金额全部结转，不留尾差；
    2. **`fifo`（先进先出 · MVP 内置）**：出库按 `ORDER BY in_time ASC, id ASC FOR UPDATE` 逐层扣减 `remaining_qty > 0` 的成本层，精准累加结转成本，并将层消耗明细记入 `cost_allocations_json` 保证退货/红字冲销 100% 原路可逆；
    3. **`fefo`（近效期先出 · MVP 内置）**：与 FIFO 同构，排序键为 `ORDER BY expiry_date ASC NULLS LAST, in_time ASC FOR UPDATE`；
    4. **`period_weighted_avg`（月末一次加权 · Phase 2）**与 **`specific_id`（按批次/工单个别计价 · Phase 3）**。
  - **锁定的实现**：某大类首笔出库过账时，在同一事务内为该大类写入一行已锁定的计价方法（没有单独设置的，从全公司默认复制）。主键冲突使年内无法再为它新增设置，触发器拒绝修改已锁定的行。全公司默认改动只影响还没有出库的大类。
  - **跨年结转**：关闭年度最后一个月时，把各大类设置复制到新年度并解锁。首笔出库前可以改；改变方法时，用期末结存数量与金额为每个仓库、物料重建一个期初成本层。
  - **会计一贯性锁定铁律**：L1 行业包指定默认计价法，企业在 `console.<domain>` 建账时可按公司或物料大类选定；**一旦产生首笔已过账出库单，本会计年度内锁定计价方法禁止中途切换**，仅允许新期间期初结转时变更并记审计日志。
- **税额口径**：单据行保存税率、不含税金额与税额；应收应付按含税金额，收入与存货成本按不含税金额。企业在建账时选择进项税是否可抵扣，不可抵扣时进项税计入存货成本。具体口径需由财务顾问在开工前确认。
- **F1 经营口径三表输出（不依赖 MES；人工与制造费用未分摊到组装单时，毛利会偏高，报表要写明）**：
  - **经营利润表**：`不含税销售收入 − 销售成本(COGS) = 经营毛利`，`经营毛利 − 期间费用 = 经营净利`。委外加工费只进成品成本；自有加工成本从期间费用扣回后再计算净利，**同一笔钱不扣两次**（支持按订单/款号/客户穿透追原单）；
  - **现金流量表（收付实现制）**：基于 `biz_cash_flows` 实时汇总经营收款、采购/加工付款、期间费用支出与各现金/银行账户净变动；
  - **简版经营资产负债概览**：汇总「资金余额 + 应收余额 + 预付款 + 存货结存成本」vs「应付余额 + 预收款」（明确标注“经营管理口径”，严格借贷平衡的法定资产负债表由 Phase 2 F2 复式凭证引擎生成）。
- **财务账务纪律**：引入**月度关账锁（`biz_fiscal_periods`）**与**红字冲销**——已过账或已关账期间的出入库/应收/应付单禁止直接删除或原地修改，必须走红字冲销单留痕。

### 3.5 多行业差异化架构：`IndustryPack` 行业定义包与三层继承模型

不同行业在进销存上的差异同时体现在五个维度：**行业词典术语**、**对象扩展属性**、**确定性算账与库存扣减策略**、**AI 行业黑话与单据模板**、**少量专属交互视图**。为防止“每接一个行业就分叉代码或改数据库表”，本平台采用 **「L0 通用进销存底座（80% 共性固化） + L1 可插拔行业定义包 `IndustryPack`（20% 差异封装） + L2 企业级配置覆写」** 三层继承模型：

| 层级 | 职责与边界 | 变更频率 | 工程落点 |
| --- | --- | --- | --- |
| **L0 · 通用进销存底座（Core）** | 固化跨行业不变的强事务骨架（商品/往来/库存台账/报价/销售/采购/审批流/并发锁/三层授权/双通道工作台壳） | 低（全平台唯一） | `services/business-hub` 核心表 + `services/industrial-runtime` |
| **L1 · 行业定义包（`IndustryPack`）** | 按行业独立封装词典、扩展字段 Schema、确定性算账/库存策略、默认红线、AI Skill 与打印导出模板；**零修改核心表 DDL** | 按行业新增/版本升级 | `packages/industry-packs/<id>/` + `plugins/skills/`（支持经 `hub-protocol` 分发） |
| **L2 · 企业级配置覆写（Tenant Override）** | 同一行业内各公司自主调整红线阈值、显隐部分扩展字段、增加少量企业自定义字段（落 `ext_attrs`）、挂载本厂制度/价格表 | 企业高频自配 | `console.<domain>` + 桌面端「企业管理」 |

#### 行业定义包契约（`packages/industrial-app`）

```ts
export interface EntityFieldExtension {
  readonly key: string;                  // 存入 PostgreSQL ext_attrs JSONB 的键名
  readonly label: string;                // 如 "架型" | "口径 DN" | "批号"
  readonly type: 'string' | 'number' | 'enum' | 'date' | 'boolean';
  readonly enumOptions?: readonly string[] | undefined;
  readonly required?: boolean | undefined;
  readonly showInTable?: boolean | undefined;   // 是否自动出现在台账列表列
  readonly includeInExcel?: boolean | undefined; // 是否自动纳入 Excel 导入/导出表头
}

export interface IndustryPackManifest {
  readonly id: string;                   // 如 "industry.general-psi" | "industry.eyewear-mfg" | "industry.valve-mfg"
  readonly version: string;
  readonly name: string;                 // 如 "通用进销存" | "眼镜制造" | "阀门制造"
  readonly glossary: {
    readonly itemLabel: string;          // 商品 / 款号(SKU) / 图号
    readonly specLabel: string;          // 规格 / 镜宽-鼻梁-镜腿 / 口径·压力
    readonly defaultUnit: string;        // 件 / 副 / 台 / 双
  };
  /** 零 DDL 扩展：声明各实体的 ext_attrs 字段，由底座自动渲染表单/表格与校验 */
  readonly entityExtensions: Partial<Record<'item' | 'partner' | 'quotation_line' | 'purchase_line', readonly EntityFieldExtension[]>>;
  /** 确定性策略路由 ID（未指定时回退到 general 默认策略，严禁散落 if(industry===...)） */
  readonly strategies: {
    readonly quoteCalculatorId: string;        // 如 "eyewear.quote-calc" | "general.quote-calc"
    readonly purchaseCompareId: string;        // 如 "general.purchase-compare"
    readonly inventoryPolicyId: string;        // 如 "eyewear.kitting-stock" | "pharma.fefo-stock" | "general.basic-stock"
    readonly defaultCostingMethod: 'moving_weighted_avg' | 'fifo' | 'fefo' | 'period_weighted_avg' | 'specific_id'; // L1 默认存货计价法，L2 建账时可覆写并锁定
  };
  readonly defaultRules: Readonly<Record<string, number>>; // 行业默认红线与参数初值
  readonly skillIds: readonly string[];        // 行业黑话解析与编排 Skill 列表
  readonly agentRoleIds: readonly string[];    // 行业岗位专家定义
  readonly docTemplates: Readonly<Record<'customer_quote' | 'purchase_order', string>>;
  /** 80/20 原则：仅复杂行业交互按需注册专属视图组件，其余自动走底座通用视图 */
  readonly viewOverrides?: Partial<Record<'psi.sales-quote' | 'psi.inventory' | 'psi.purchase' | 'psi.finance', string>> | undefined;
}
```

#### 典型行业差异对照与策略路由

| 行业定义包 | 词典术语 | `ext_attrs` 扩展字段 | 确定性算账 / 库存策略 |
| --- | --- | --- | --- |
| **`industry.general-psi`**<br>（通用贸易进销存 · MVP 内置） | 商品 / 规格 / 件 | 品牌、产地、条码 | 标准单价×数量；普通可用量扣减 |
| **`industry.eyewear-mfg`**<br>（眼镜制造 · MVP 内置） | 款号(SKU) / 镜宽-鼻梁-镜腿 / 副 | 架型、框型、主材质、色号、码数、包装规格(片/盒) | 计入镜片损耗率 + 整盒包装余料风险；镜架/镜片齐套缺料检查 |
| **`industry.valve-mfg`**<br>（阀门制造 · 后续扩展） | 图号 / 口径 DN · 压力 PN / 台 | 口径 DN、压力等级 PN、阀体材质(304/316/WCB)、试压标准 | 铸件毛重 × 材质当日牌价 + 机加工时 + 试压费 |
| **`industry.footwear-mfg`**<br>（鞋业 · 后续扩展） | 款号 / 楦型 · 码段 / 双 | 楦型、码段(36–44)、装箱配比、外箱体积 | 鞋面/大底/模具摊销 + 装箱运费 + 码段齐套 |
| **`industry.pharma-dist`**<br>（医药分销 · 后续扩展） | 品种 / 剂型规格 / 盒 | 批号、生产日期、有效期至、GSP 温控 | 近效期预警（如 90 天）+ 先进先出（FEFO）扣减 |

- **公司绑定规则**：在 `ops.<domain>` 开户时为每家公司绑定唯一主行业包（`tenants.industry_code`），同时支持按 `ext_attrs` 高频筛选键在 PostgreSQL 建立 GIN / 表达式索引。
- **MVP 工程纪律**：Phase 1 **不做可视化拖拉拽行业编辑器**，而是直接内置 **`industry.general-psi` + `industry.eyewear-mfg`** 两个包作为架构解耦试金石——验证在**零改核心表 DDL、零改主流程代码**的前提下，两家不同行业的测试公司登录桌面端即自动切换词典、扩展字段、算账公式与 AI 解析技能。

---

## 4. 数据存储架构、数据库 Schema 与双轨数据底座

### 4.1 数据库选型与分层策略

- **云端服务端主库（`services/identity` 与 `services/business-hub`，物理分库）：首选 PostgreSQL 16+**
  - **强事务防超卖**：库存扣减/回补、审批状态流转、企业积分扣减依赖 ACID 事务与行级锁（`SELECT ... FOR UPDATE`）。
  - **关系表 + JSONB 扩展**：进销存共性核心字段严格建列与建索引；行业差异属性（如眼镜的框型/尺寸 `52-18-145`、报价核算快照、操作日志前后 Diff）存 `JSONB` 并按需建 GIN 索引，兼顾严谨与跨行业扩展。
  - **未来 AI 能力平滑演进**：后续扩展企业历史单据语义检索可直接启用 `pgvector`，无需单独运维向量库。
  - **身份库演进**。企业身份与业务服务分别使用独立 PostgreSQL 库。短信 Phase 1 仅增量修改企业身份库，保留现有 `user_id`、成员关系、席位和授权。旧个人 SQLite 库、旧个人登录及相关分享和审计继续运行。手机号验证不能绕过邀请加入企业。
  - **一人多公司**：`memberships` 允许一个用户加入多家公司；令牌只绑定当前选定的一家，切换公司需重新换取令牌。
  - **个人空间（`IND-Q10`，统一账本的目标设计，旧个人账号切换前仅隔离验证）**：每个个人账号自动拥有一个 `tenants.kind = 'personal'` 的空间，只有本人一个成员，与公司共用同一套积分账，不再单独维护个人额度表。个人空间没有部门、授权、`PolicyPack` 与业务库；运营平台的公司列表不显示它。每月初由系统把可用积分补到运营配置的免费额度，以 `ref_no = personal:<空间>:<月份>` 保证只补一次；不能购买（守 Q42）。
  - **租户隔离三道防线**：① 仓储层从令牌取 `tenant_id`，不接受请求体传入；② 每张业务表建 `UNIQUE (tenant_id, id)`，跨表外键一律用 `(tenant_id, xxx_id)` 复合外键；③ 启用 PostgreSQL 行级安全，每个事务 `SET LOCAL app.tenant_id`，应用账号无 `BYPASSRLS`。
- **文件与附件存储**：SaaS 版使用云端对象存储（OSS / S3，按 `tenants/<tenant_id>/...` 路径隔离 + 短期签名 URL 访问）；数据库只存元数据、SHA-256 校验和与对象键。
- **桌面端本机存储（`services/store`）**：继续使用 `node:sqlite`（`evowork.db`），仅存本机个人任务投影、文件产物索引与企业离线只读缓存（单目录单归属、无 `tenant_id`，100% 遵守 D10）。

### 4.2 企业 5 类数据落点与隐私安全边界

| 数据类别 | 具体内容 | 存放位置 | 存储介质 | 隐私与权限边界 |
| --- | --- | --- | --- | --- |
| **1. 企业核心业务数据** | 商品/SKU/物料、客户/供应商、库存台账与流水、报价/销售/采购单、审批单、规则版本 | `services/business-hub`（SaaS 独立业务库，按 `tenant_id` 强制隔离；Phase 4 支持内网私有化） | **PostgreSQL** | 仅本公司获授权成员与 `console.<domain>` 可见；**`ops.<domain>` 物理隔离、不可见** |
| **2. 业务附件与交付文件** | 客户版报价单 PDF、询价 Excel/CSV、送货单/报价单拍照原图 | SaaS 对象存储（OSS/S3）；Phase 4 私有化支持 MinIO / 本地卷 | **对象存储 / 文件系统** | 按企业隔离；个人本地草稿不上传 |
| **3. 身份、权益与计费元数据** | 公司主档、部门、成员、受保护的联系方式、邀请与验证状态、席位、三层授权、权益包、积分账本、按任务/人员/部门/时间的消费明细、操作日志 Diff | `services/identity`（与 `business-hub` 物理分库） | **PostgreSQL** | **严守零业务正文列红线（测试守卫）**；不含提示词、对话正文与内核会话 ID |
| **4. 员工本机运行态数据** | 个人模式会话与记忆、个人 BYOK 密钥、本机任务投影、企业离线缓存 | `~/.evowork/`（个人与企业分目录隔离） | **本机 SQLite** + 文件 + `safeStorage` | 仅本机 OS 用户；个人数据绝不上传企业库 |
| **5. 客户既有 ERP 数据**（Phase 4） | 金蝶/用友/自建 ERP 历史账与正式财务凭证 | **留在客户原有 ERP 数据库中** | 客户原 DB | 通过 `erp-bridge-mcp` 受控读写 |

### 4.3 `services/identity` 核心 Schema 扩展（PostgreSQL · 零业务正文列）

以下为企业 PostgreSQL 身份库的目标结构。已有库使用带版本号的增量迁移，时间统一为 `TIMESTAMPTZ`。DDL 继续通过 `no-content-schema.test.ts`。旧个人库的 `quota_accounts`、`quota_classes` 不在本次变更内。

- **命名约束**：守卫按子串扫描整段 DDL（含注释），表名与注释都不能出现 `title`、`workspace` 等词。`entitlements` 含 `title`，所以公司权益表叫 `tenant_app_licenses`。
- **角色来源**：`memberships.role` 只取 `boss / admin / finance / dept_lead / member`，直接作为 `PolicyPack v2` 的 `roleCode` 下发，不另做映射。岗位（`position_code`）只决定默认应用模板，不决定审批权。`dept_lead` 审批时还要核对 `departments.lead_user_id`，只能审批本部门单据。


```sql
-- 允许受邀的新企业用户仅使用手机号。历史邮箱和唯一约束保持不变。
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users
  ADD COLUMN phone_enc TEXT,
  ADD COLUMN phone_lookup TEXT UNIQUE,
  ADD COLUMN phone_verified_at TIMESTAMPTZ,
  ADD CONSTRAINT ck_identity_channel CHECK (email IS NOT NULL OR phone_lookup IS NOT NULL),
  ADD CONSTRAINT ck_phone_pair CHECK ((phone_enc IS NULL) = (phone_lookup IS NULL)),
  ADD CONSTRAINT ck_verified_phone CHECK (phone_verified_at IS NULL OR phone_lookup IS NOT NULL);

-- 1. 平台运营人员（独立于企业成员，仅 ops.<domain> 可登录）
CREATE TABLE platform_ops_users (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE,
  phone_enc       TEXT,
  phone_lookup    TEXT UNIQUE,
  phone_verified_at TIMESTAMPTZ,
  otp_enc         TEXT,
  last_counter    BIGINT NOT NULL DEFAULT -1,
  CHECK ((phone_enc IS NULL) = (phone_lookup IS NULL)),
  CHECK (phone_verified_at IS NULL OR phone_lookup IS NOT NULL),
  password_hash   TEXT NOT NULL,
  ops_role        TEXT NOT NULL CHECK (ops_role IN ('super_ops','sales_ops','finance_ops','support_ops')),
  CHECK (otp_enc IS NOT NULL OR
         (ops_role IN ('sales_ops','support_ops') AND phone_verified_at IS NOT NULL)),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 公司主档扩展（公司粒度运营核心）
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS kind               TEXT NOT NULL DEFAULT 'company' CHECK (kind IN ('company','personal')),
  ADD COLUMN IF NOT EXISTS owner_user_id      TEXT, -- 仅个人空间：所属用户
  ADD COLUMN IF NOT EXISTS industry_code      TEXT NOT NULL DEFAULT 'industry.general-psi', -- 与 IndustryPackManifest.id 一致
  ADD COLUMN IF NOT EXISTS deploy_mode        TEXT NOT NULL DEFAULT 'saas' CHECK (deploy_mode IN ('saas','private')),
  ADD COLUMN IF NOT EXISTS status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trial','active','readonly','suspended')),
  ADD COLUMN IF NOT EXISTS seats_limit        INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS license_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS business_hub_url   TEXT,
  ADD COLUMN IF NOT EXISTS channel_partner_id TEXT;
CREATE UNIQUE INDEX uq_personal_space ON tenants (owner_user_id) WHERE kind = 'personal';

-- 3. 公司级商业权益（由 ops.<domain> 开通，console.<domain> 只读）
CREATE TABLE tenant_app_licenses (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  pack_or_app_id  TEXT NOT NULL,          -- 如 'pack.psi-core' 或 'psi.sales-quote'
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at      TIMESTAMPTZ,
  granted_by_ops  TEXT NOT NULL,
  PRIMARY KEY (tenant_id, pack_or_app_id)
);

-- 4. 部门树与成员岗位/席位扩展
CREATE TABLE departments (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  name            TEXT NOT NULL,
  parent_id       TEXT REFERENCES departments(id),
  dept_type       TEXT NOT NULL DEFAULT 'dept' CHECK (dept_type IN ('dept','workshop')),
  lead_user_id    TEXT,                   -- 部门负责人，dept_lead 审批人由此确定
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE NULLS NOT DISTINCT (tenant_id, name, parent_id)
);

ALTER TABLE memberships
  ADD COLUMN IF NOT EXISTS department_id      TEXT REFERENCES departments(id),
  ADD COLUMN IF NOT EXISTS position_code      TEXT NOT NULL DEFAULT 'general', -- sales|buyer|warehouse|finance|boss|general
  ADD COLUMN IF NOT EXISTS data_scope         TEXT NOT NULL DEFAULT 'self' CHECK (data_scope IN ('all','org','workshop','self')),
  ADD COLUMN IF NOT EXISTS seat_assigned      BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS can_view_cost      BOOLEAN NOT NULL DEFAULT FALSE, -- 能否看成本与毛利（IND-Q12）
  ADD COLUMN IF NOT EXISTS status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  ADD COLUMN IF NOT EXISTS monthly_credit_cap BIGINT;

-- 5. 三层应用授权（岗位模板 -> 部门规则 -> 个人例外）
CREATE TABLE position_app_templates (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  position_code   TEXT NOT NULL,
  app_id          TEXT NOT NULL,
  access_level    TEXT NOT NULL CHECK (access_level IN ('view','operate')),
  PRIMARY KEY (tenant_id, position_code, app_id)
);

CREATE TABLE app_grants (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  scope_type      TEXT NOT NULL CHECK (scope_type IN ('department','user')),
  scope_id        TEXT NOT NULL,          -- department_id 或 user_id
  app_id          TEXT NOT NULL,
  effect          TEXT NOT NULL CHECK (effect IN ('view','operate','deny')), -- 直接写最终级别
  updated_by      TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, scope_type, scope_id, app_id)
);

-- 6. 积分账务：全部在 identity 一个库内完成，business-hub 不存积分
CREATE TABLE platform_models (
  id              TEXT PRIMARY KEY,
  display_name    TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('text','image','video','tts')),
  provider        TEXT NOT NULL,
  upstream_model  TEXT NOT NULL,
  base_url        TEXT NOT NULL,
  api_key_enc     TEXT NOT NULL,
  enabled         BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE model_credit_prices (
  model_id        TEXT NOT NULL REFERENCES platform_models(id),
  unit            TEXT NOT NULL CHECK (unit IN ('token_in','token_cached','token_out','image','video_second','tts_char')),
  credits_per_unit NUMERIC(18,8) NOT NULL CHECK (credits_per_unit >= 0),
  effective_from  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (model_id, unit, effective_from)
);

-- 充值只由运营在 ops.<domain> 手工入账（IND-Q9），没有在线支付入口
CREATE TABLE tenant_credit_ledger (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  entry_type      TEXT NOT NULL CHECK (entry_type IN ('grant','topup','adjust','refund')),
  credit_delta    BIGINT NOT NULL,        -- 正数入账，负数调减
  paid_amount_fen BIGINT NOT NULL DEFAULT 0, -- 线下收款金额，仅供对账
  ref_no          TEXT NOT NULL UNIQUE,
  operator_id     TEXT NOT NULL,
  remark          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 余额行：入账、预占、结算都锁这一行，防止并发透支
CREATE TABLE tenant_credit_balances (
  tenant_id       TEXT PRIMARY KEY REFERENCES tenants(id),
  available       BIGINT NOT NULL DEFAULT 0 CHECK (available >= 0),
  reserved        BIGINT NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  version         INTEGER NOT NULL DEFAULT 1
);

-- 单次模型调用的预占。结算后写入下方的分阶段消费明细与汇总表，临时预占行默认 7 天后清理
CREATE TABLE credit_reservations (
  request_id      TEXT PRIMARY KEY,       -- 网关生成，重试幂等
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  user_id         TEXT NOT NULL,
  budget_ref      TEXT NOT NULL,          -- 随机编号，不是内核会话 ID
  model_id        TEXT NOT NULL,
  held_credits    BIGINT NOT NULL CHECK (held_credits >= 0),
  settled_credits BIGINT,
  period_month    TEXT NOT NULL,          -- 预占发生的月份；跨月结算仍记入该月
  status          TEXT NOT NULL CHECK (status IN ('held','settled','released','unknown')),
  expires_at      TIMESTAMPTZ NOT NULL
);

-- 企业按人/按部门/按时间/按任务的积分消费明细（IND-Q8 / IND-Q11，对齐 V1.6 消费明细与工作记录费用时间线；零正文列）
CREATE TABLE credit_charge_records (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  request_id      TEXT NOT NULL UNIQUE,   -- 与结算幂等对齐
  budget_ref      TEXT NOT NULL,          -- 随机编号，用于关联业务工作记录与任务累计
  app_id          TEXT,
  step_label      TEXT NOT NULL DEFAULT 'initial', -- initial | handover_resume | topup_resume
  payer_user_id   TEXT NOT NULL,          -- 交办后按实际执行阶段归属人入账，不改写历史归属
  department_id   TEXT,
  model_id        TEXT NOT NULL,
  tokens_in       BIGINT NOT NULL DEFAULT 0,
  tokens_out      BIGINT NOT NULL DEFAULT 0,
  credits_used    BIGINT NOT NULL CHECK (credits_used >= 0),
  period_month    TEXT NOT NULL,
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_credit_charges_tenant_time ON credit_charge_records (tenant_id, occurred_at DESC);
CREATE INDEX idx_credit_charges_tenant_user ON credit_charge_records (tenant_id, payer_user_id, occurred_at DESC);
CREATE INDEX idx_credit_charges_tenant_ref  ON credit_charge_records (tenant_id, budget_ref, occurred_at ASC);

-- 任务总额汇总（快速校验单任务上限与追加额度）
CREATE TABLE credit_task_totals (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  budget_ref      TEXT NOT NULL,
  app_id          TEXT,
  credits_used    BIGINT NOT NULL DEFAULT 0,
  credits_reserved BIGINT NOT NULL DEFAULT 0,
  cap_override    BIGINT,                 -- 管理员批准追加后的上限
  PRIMARY KEY (tenant_id, budget_ref)
);

-- 个人月累计汇总（快速校验个人月上限）
CREATE TABLE credit_user_monthly (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  user_id         TEXT NOT NULL,
  period_month    TEXT NOT NULL,          -- 如 '2026-12'
  credits_used    BIGINT NOT NULL DEFAULT 0,
  credits_reserved BIGINT NOT NULL DEFAULT 0,
  cap_override    BIGINT,                 -- 仅本月有效的追加上限
  PRIMARY KEY (tenant_id, user_id, period_month)
);

CREATE TABLE budget_topup_requests (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  budget_ref      TEXT NOT NULL,
  requested_by    TEXT NOT NULL,
  pause_reason    TEXT NOT NULL CHECK (pause_reason IN ('task_cap','member_monthly')), -- 其余原因不走申请，见 §5.5
  requested_credits BIGINT NOT NULL CHECK (requested_credits > 0),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at      TIMESTAMPTZ
);

CREATE TABLE tenant_budget_policies (
  tenant_id               TEXT PRIMARY KEY REFERENCES tenants(id),
  monthly_credit_budget   BIGINT NOT NULL DEFAULT 10000,
  single_task_credit_cap  BIGINT NOT NULL DEFAULT 200,
  low_balance_warn_line   BIGINT NOT NULL DEFAULT 1000,
  allow_cost_to_model     BOOLEAN NOT NULL DEFAULT FALSE, -- 是否允许成本字段进入模型（§3.2）
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. 应用申请单、外部服务商临时授权、5x3 数据分级矩阵与配置快照审计（Phase 2 完整暴露）
CREATE TABLE app_access_requests (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  user_id         TEXT NOT NULL,
  app_id          TEXT NOT NULL,
  requested_level TEXT NOT NULL CHECK (requested_level IN ('view','operate')),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at     TIMESTAMPTZ
);

CREATE TABLE external_grants (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  partner_name    TEXT NOT NULL,
  scope           TEXT NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  created_by      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE data_policy_matrix (
  tenant_id       TEXT PRIMARY KEY REFERENCES tenants(id),
  matrix_version  INTEGER NOT NULL DEFAULT 1,
  matrix_json     JSONB NOT NULL,         -- 5 类资料 x 3 场景(Allow/RedactOrApprove/Deny)
  updated_by      TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE admin_audit_diffs (
  id              TEXT PRIMARY KEY,
  scope           TEXT NOT NULL CHECK (scope IN ('ops','tenant')),
  tenant_id       TEXT,
  actor_id        TEXT NOT NULL,
  action          TEXT NOT NULL,
  summary         TEXT NOT NULL,
  diff_json       JSONB NOT NULL,         -- 仅配置字段前后 diff，绝不含业务正文
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

#### 短信 Phase 1 的身份数据约束（目标设计）

- **人员与账号**。企业沿用 `users.id`，运营沿用 `platform_ops_users.id`，两个命名空间独立。同一企业账号可加入多家公司，只在 `memberships` 增加关联。手机号按 E.164 规范化后加密保存，按身份域分别计算带密钥的查询摘要 `phone_lookup`。号码、摘要与验证时间不得进入 JWT、策略包、模型上下文或业务库。企业没有邮箱时不生成占位邮箱，显示名优先用成员姓名，回退到脱敏标识。依赖邮箱的发送任务跳过空地址。
- **邀请**。在现有 `invitations` 上扩展邀请 ID、渠道、目标联系标识、企业、有效期和状态。每个企业与受邀人只保留一份有效邀请。邀请的手机号尚未核验时，禁止将其用于登录和找回。已激活账号的已验证联系方式只能由本人按绑定流程维护，管理员重发邀请不得替换它。
- **验证码与发送记录**。`sms_challenges` 按挑战 ID 保存用途、身份域、号码摘要、流程绑定、带服务端密钥的验证码校验值、到期时间、失败次数和消费状态。`sms_deliveries` 用唯一业务请求号关联邀请或挑战，记录模板标识、受理时间、供应商流水号、投递状态及错误分类。验证和消费必须原子执行。过期或消费后清除校验值，审计只保留必要元数据。
- **兼容升级**。上方运营表为目标定义，已有表只增量调整。已有运营账号保留原 TOTP 密文和防重放计数。启用短信前先完成绑定，禁止同时缺少可用的第二因素。保留有效的邮箱激活链接。回退时保留新列和关联记录，已开通的手机号账号须有可用登录路径，禁止直接回退到强制邮箱非空的版本。

### 4.4 `services/business-hub` 进销存核心 Schema（PostgreSQL · 独立物理库）

所有表强制包含 `tenant_id` 并建立以 `(tenant_id, ...)` 为前导列的联合索引；可变单据与库存表带乐观锁，业务单据带 `origin_user_id`（原作者不可篡改）与 `department_id`（数据范围过滤）。约定：

- **外键简写**：下文单列 `REFERENCES` 只表示关系，实施时一律写成 `(tenant_id, xxx_id)` 复合外键，并启用行级安全（§4.1）。
- **数值**：单价与单位成本用 `NUMERIC(18,6)`（元），数量用 `NUMERIC(14,4)`，金额合计用 `BIGINT`（分）。PDF 的单价与单位成本是 4 位小数，整数“分”装不下低价配件。
- **数据范围**：`self` 只看本人负责的单据，`workshop` 看本部门，`org` 看本部门及下级部门，`all` 看全公司。可见部门清单由内部鉴权接口返回（§5.6），`business-hub` 不保存部门树副本。库存与商品不属于某个部门，按应用授权控制。
- **版本**：需要审批的单据有两个版本号。`content_version` 随商务内容变化，审批绑定它；`row_version` 是乐观锁，每次写入都加一。
- **成本字段**：没有 `can_view_cost` 的用户，服务端返回时去掉成本、毛利率与成本层，不靠前端隐藏

```sql
-- 1. 轻量主数据：商品/SKU、物料、客户、供应商（字段命名对齐眼镜制造一体化 PDF）
CREATE TABLE biz_items (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  item_type         TEXT NOT NULL CHECK (item_type IN ('sku','material')),
  item_code         TEXT NOT NULL,        -- 款色码如 FT2026-001-C01 或物料编码 L02
  style_code        TEXT,
  item_name         TEXT NOT NULL,
  item_category     TEXT NOT NULL DEFAULT '*', -- 物料大类；有过出库后，本年度内不可改
  spec              TEXT,                 -- 如 52-18-145 / 材质规格
  unit              TEXT NOT NULL DEFAULT '件',
  std_price         NUMERIC(18,6) NOT NULL DEFAULT 0,
  std_cost          NUMERIC(18,6) NOT NULL DEFAULT 0,
  last_buy_price    NUMERIC(18,6),        -- 不含税
  pack_size         NUMERIC(14,4) NOT NULL DEFAULT 1 CHECK (pack_size > 0),
  qty_precision     SMALLINT NOT NULL DEFAULT 0, -- 0 = 按整件取整
  safety_stock      NUMERIC(14,4) NOT NULL DEFAULT 0,
  default_supplier_id TEXT,
  ext_attrs         JSONB NOT NULL DEFAULT '{}'::jsonb, -- 行业差异属性(框型/颜色/包装规格等)
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, item_code)
);

-- 防绕过触发器：本会计年度已有出库流水的物料，禁止修改 item_category（堵住绕过 trg_costing_lock 的漏洞）
CREATE FUNCTION biz_guard_item_category_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cur_year TEXT := to_char(NOW() AT TIME ZONE 'UTC', 'YYYY');
BEGIN
  IF NEW.item_category IS DISTINCT FROM OLD.item_category THEN
    IF EXISTS (
      SELECT 1 FROM biz_inventory_ledger
       WHERE tenant_id = OLD.tenant_id
         AND item_id = OLD.id
         AND move_type IN ('sale_out','assembly_out','purchase_return')
         AND left(fiscal_period, 4) = cur_year
    ) THEN
      RAISE EXCEPTION 'item_category cannot be changed after outbound posting in current fiscal year';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_item_category_lock BEFORE UPDATE OF item_category ON biz_items
  FOR EACH ROW EXECUTE FUNCTION biz_guard_item_category_lock();

CREATE TABLE biz_partners (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  partner_type      TEXT NOT NULL CHECK (partner_type IN ('customer','supplier','subcontractor')), -- 客户 / 供应商 / 加工商
  partner_code      TEXT NOT NULL,
  partner_name      TEXT NOT NULL,
  contact           TEXT,
  phone             TEXT,
  payment_term_days INTEGER NOT NULL DEFAULT 0,
  ext_attrs         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, partner_type, partner_code)
);

-- 1b. 轻量 BOM（单层，IND-Q7；对齐 PDF 1.3 / 1.4）
CREATE TABLE biz_boms (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  item_id           TEXT NOT NULL REFERENCES biz_items(id), -- 成品
  bom_version       INTEGER NOT NULL,
  base_qty          NUMERIC(14,4) NOT NULL DEFAULT 1 CHECK (base_qty > 0),
  inhouse_unit_cost NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK (inhouse_unit_cost >= 0), -- 每件成品的自有加工成本
  subcontract_unit_cost NUMERIC(18,6) NOT NULL DEFAULT 0 CHECK (subcontract_unit_cost >= 0), -- 每件成品的委外加工费，不含税
  status            TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','retired')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, item_id, bom_version)
);
CREATE UNIQUE INDEX uq_bom_active ON biz_boms (tenant_id, item_id) WHERE status = 'active';

CREATE TABLE biz_bom_lines (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  bom_id            TEXT NOT NULL REFERENCES biz_boms(id),
  line_no           INTEGER NOT NULL,
  material_id       TEXT NOT NULL REFERENCES biz_items(id),
  qty_per_base      NUMERIC(18,6) NOT NULL CHECK (qty_per_base > 0), -- 如镜片每副 2 片
  loss_rate         NUMERIC(8,6) CHECK (loss_rate >= 0), -- 空 = 用企业规则（§3.4 ①）
  UNIQUE (tenant_id, bom_id, line_no)
);

-- 2. 库存台账、统一存货成本层与不可变出入库流水（防超卖 + 多计价法）
-- 计价方法按公司或物料大类设置，每个会计年度一行；不放在库存行上，避免同一物料在不同仓库用不同方法
CREATE TABLE biz_costing_policies (
  tenant_id         TEXT NOT NULL,
  fiscal_year       TEXT NOT NULL,        -- 如 '2026'
  item_category     TEXT NOT NULL DEFAULT '*', -- '*' = 全公司默认；有大类设置时以大类为准
  costing_method    TEXT NOT NULL DEFAULT 'moving_weighted_avg'
                    CHECK (costing_method IN ('moving_weighted_avg','fifo','fefo','period_weighted_avg','specific_id')),
  locked_at         TIMESTAMPTZ,          -- 该大类首笔出库过账时写入，之后本年度不可改
  updated_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, fiscal_year, item_category)
);

CREATE FUNCTION biz_guard_costing_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'costing method is locked for this fiscal year';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_costing_lock BEFORE UPDATE OR DELETE ON biz_costing_policies
  FOR EACH ROW EXECUTE FUNCTION biz_guard_costing_lock();

CREATE TABLE biz_inventory (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  warehouse_code    TEXT NOT NULL DEFAULT 'MAIN',
  item_id           TEXT NOT NULL REFERENCES biz_items(id),
  on_hand_qty       NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (on_hand_qty >= 0),
  reserved_qty      NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  total_cost_fen    BIGINT NOT NULL DEFAULT 0 CHECK (total_cost_fen >= 0), -- 均价 = 金额/数量，不另存
  version           INTEGER NOT NULL DEFAULT 1,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, warehouse_code, item_id),
  CHECK (reserved_qty <= on_hand_qty),
  CHECK (on_hand_qty > 0 OR total_cost_fen = 0)
);

-- 统一存货成本层：入库写层，FIFO/FEFO 出库按层核销，退货/红冲精准回补
CREATE TABLE biz_inventory_cost_layers (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  warehouse_code    TEXT NOT NULL DEFAULT 'MAIN',
  item_id           TEXT NOT NULL REFERENCES biz_items(id),
  batch_no          TEXT,
  expiry_date       DATE,
  in_time           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source_doc_type   TEXT NOT NULL,
  source_doc_id     TEXT NOT NULL,
  init_qty          NUMERIC(14,4) NOT NULL CHECK (init_qty > 0),
  remaining_qty     NUMERIC(14,4) NOT NULL CHECK (remaining_qty >= 0),
  init_cost_fen     BIGINT NOT NULL CHECK (init_cost_fen >= 0),
  remaining_cost_fen BIGINT NOT NULL CHECK (remaining_cost_fen >= 0), -- 该层用完时全部结转，不留尾差
  version           INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_cost_layers_fifo ON biz_inventory_cost_layers (tenant_id, warehouse_code, item_id, in_time, id) WHERE remaining_qty > 0;
CREATE INDEX idx_cost_layers_fefo ON biz_inventory_cost_layers (tenant_id, warehouse_code, item_id, expiry_date NULLS LAST, in_time, id) WHERE remaining_qty > 0;

CREATE TABLE biz_inventory_ledger (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  warehouse_code        TEXT NOT NULL DEFAULT 'MAIN',
  item_id               TEXT NOT NULL REFERENCES biz_items(id),
  fiscal_period         TEXT NOT NULL,        -- 如 '2026-12'，用于关账锁校验
  move_type             TEXT NOT NULL CHECK (move_type IN ('init','purchase_in','assembly_out','assembly_in','sale_out','sale_return','purchase_return','adjust','cost_adjust')),
  qty_delta             NUMERIC(14,4) NOT NULL,
  after_on_hand_qty     NUMERIC(14,4) NOT NULL,
  cost_amount_fen       BIGINT NOT NULL DEFAULT 0, -- 本次出入库成本；sale_out / sale_return 与 cost_adjust 的已售部分计入 COGS
  cost_allocations_json JSONB,                -- FIFO/FEFO 层消耗明细 [{layerId, qty, costFen}]，保证退货可逆
  is_reversal           BOOLEAN NOT NULL DEFAULT FALSE,
  reversed_ledger_id    TEXT REFERENCES biz_inventory_ledger(id),
  source_doc_type       TEXT,                 -- 'stock_doc' | 'subcontract_fee'(加工费调整)
  source_doc_id         TEXT,
  idempotency_key       TEXT NOT NULL,
  operator_user_id      TEXT NOT NULL,
  remark                TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, idempotency_key)
);

-- 2b. 出入库单据：发货、收货、退货、组装、盘点共用一套表头与明细
CREATE TABLE biz_stock_docs (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  doc_no            TEXT NOT NULL,
  doc_type          TEXT NOT NULL CHECK (doc_type IN ('shipment','receipt','sale_return','purchase_return','assembly','stocktake')),
  source_order_type TEXT CHECK (source_order_type IN ('sales_order','purchase_order')),
  source_order_id   TEXT,
  bom_id            TEXT REFERENCES biz_boms(id), -- 仅组装单
  inhouse_cost_fen  BIGINT NOT NULL DEFAULT 0 CHECK (inhouse_cost_fen >= 0), -- 仅组装单：自有加工成本，报表从期间费用扣回
  fiscal_period     TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','rejected','posted','reversed')),
  approval_id       TEXT,                         -- 大额盘点差异时必填
  reversed_doc_id   TEXT REFERENCES biz_stock_docs(id),
  content_version   INTEGER NOT NULL DEFAULT 1,
  content_digest    TEXT NOT NULL,
  row_version       INTEGER NOT NULL DEFAULT 1,
  idempotency_key   TEXT NOT NULL,
  department_id     TEXT,
  origin_user_id    TEXT NOT NULL,
  owner_user_id     TEXT NOT NULL,
  posted_by         TEXT,
  posted_at         TIMESTAMPTZ,
  UNIQUE (tenant_id, doc_no),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE TABLE biz_stock_doc_lines (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  doc_id            TEXT NOT NULL REFERENCES biz_stock_docs(id),
  line_no           INTEGER NOT NULL,
  order_line_id     TEXT,
  item_id           TEXT NOT NULL REFERENCES biz_items(id),
  warehouse_code    TEXT NOT NULL DEFAULT 'MAIN',
  direction         TEXT CHECK (direction IN ('in','out')), -- 盘点无差异时为空
  qty               NUMERIC(14,4) NOT NULL CHECK (qty >= 0), -- 盘点行 = 差异绝对值
  book_qty          NUMERIC(14,4),        -- 仅盘点：账面数
  counted_qty       NUMERIC(14,4) CHECK (counted_qty >= 0), -- 仅盘点：实盘数，可为 0
  batch_no          TEXT,
  expiry_date       DATE,
  cost_amount_fen   BIGINT,               -- 过账时由服务端写入
  variance_reason   TEXT,                 -- 实际领料或盘点差异原因
  UNIQUE (tenant_id, doc_id, line_no),
  CHECK (
    (counted_qty IS NULL AND book_qty IS NULL AND direction IS NOT NULL AND qty > 0)
    OR (counted_qty IS NOT NULL AND book_qty IS NOT NULL AND qty = ABS(counted_qty - book_qty)
        AND (qty = 0 OR direction IS NOT NULL))
  )
);

-- 委外加工费单：组装过账时生成 initial，账单有差异再补 adjustment；每张各生成一张应付
CREATE TABLE biz_subcontract_fees (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  fee_no            TEXT NOT NULL,
  assembly_doc_id   TEXT NOT NULL REFERENCES biz_stock_docs(id),
  subcontractor_id  TEXT NOT NULL REFERENCES biz_partners(id),
  fee_kind          TEXT NOT NULL CHECK (fee_kind IN ('initial','adjustment')),
  net_amount_fen    BIGINT NOT NULL,      -- 不含税，计入成品成本；调整单可为负
  tax_fen           BIGINT NOT NULL DEFAULT 0,
  fiscal_period     TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  origin_user_id    TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, fee_no),
  CHECK (fee_kind = 'adjustment' OR net_amount_fen >= 0)
);

-- 3. 【销】报价单（含核算快照与版本）及销售订单
CREATE TABLE biz_quotations (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  quote_no          TEXT NOT NULL,
  content_version   INTEGER NOT NULL DEFAULT 1, -- 提审后改动即新增一行
  row_version       INTEGER NOT NULL DEFAULT 1, -- 乐观锁
  content_digest    TEXT NOT NULL,              -- 审批绑定的内容摘要
  customer_id       TEXT REFERENCES biz_partners(id),
  customer_name     TEXT NOT NULL,
  total_sales_fen   BIGINT NOT NULL,      -- 含税
  net_sales_fen     BIGINT NOT NULL,      -- 不含税，红线按它计算
  total_cost_fen    BIGINT NOT NULL,
  margin_rate_bp    INTEGER NOT NULL,     -- 基点表示，1500 = 15.00%
  needs_approval    BOOLEAN NOT NULL DEFAULT FALSE,
  status            TEXT NOT NULL CHECK (status IN ('draft','pending_approval','approved','rejected','superseded','converted','archived')),
  lines_json        JSONB NOT NULL,       -- 明细行 + 税率 + 核价参数 + 缺料快照
  rule_version_id   TEXT,
  department_id     TEXT,
  origin_user_id    TEXT NOT NULL,        -- 原作者，离职交接不篡改
  owner_user_id     TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, quote_no, content_version)
);

CREATE TABLE biz_sales_orders (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  order_no          TEXT NOT NULL,
  quotation_id      TEXT REFERENCES biz_quotations(id),
  customer_id       TEXT REFERENCES biz_partners(id),
  customer_name     TEXT NOT NULL,
  total_amount_fen  BIGINT NOT NULL,
  margin_rate_bp    INTEGER NOT NULL,     -- 没有报价单时同样核价
  approval_id       TEXT,                 -- 低于红线时必填
  status            TEXT NOT NULL CHECK (status IN ('draft','pending_approval','rejected','confirmed','partial_shipped','shipped','closed','cancelled')),
  content_version   INTEGER NOT NULL DEFAULT 1,
  content_digest    TEXT NOT NULL,        -- 审批绑定的内容摘要
  row_version       INTEGER NOT NULL DEFAULT 1,
  department_id     TEXT,
  origin_user_id    TEXT NOT NULL,
  owner_user_id     TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, order_no)
);

-- 4. 【进】采购单（含比价与涨幅预警快照）
CREATE TABLE biz_purchase_orders (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  po_no             TEXT NOT NULL,
  supplier_id       TEXT REFERENCES biz_partners(id),
  supplier_name     TEXT NOT NULL,
  source_sales_order_id TEXT REFERENCES biz_sales_orders(id), -- 由哪张订单缺料触发；到货优先补给它
  total_amount_fen  BIGINT NOT NULL,
  max_increase_bp   INTEGER,              -- 最大单价涨幅基点
  needs_review      BOOLEAN NOT NULL DEFAULT FALSE,
  approval_id       TEXT,
  status            TEXT NOT NULL CHECK (status IN ('draft','pending_approval','rejected','ordered','partial_received','received','cancelled')),
  content_version   INTEGER NOT NULL DEFAULT 1,
  content_digest    TEXT NOT NULL,        -- 审批绑定的内容摘要
  row_version       INTEGER NOT NULL DEFAULT 1,
  department_id     TEXT,
  origin_user_id    TEXT NOT NULL,
  owner_user_id     TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, po_no)
);

-- 4b. 销售/采购订单明细：独立成行，才能记录分批发货与收货
CREATE TABLE biz_order_lines (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  sales_order_id    TEXT REFERENCES biz_sales_orders(id),
  purchase_order_id TEXT REFERENCES biz_purchase_orders(id),
  line_no           INTEGER NOT NULL,
  item_id           TEXT NOT NULL REFERENCES biz_items(id),
  qty               NUMERIC(14,4) NOT NULL CHECK (qty > 0),
  unit_price        NUMERIC(18,6) NOT NULL CHECK (unit_price >= 0), -- 含税
  tax_rate          NUMERIC(6,4) NOT NULL DEFAULT 0,
  net_amount_fen    BIGINT NOT NULL,
  tax_fen           BIGINT NOT NULL,
  fulfilled_qty     NUMERIC(14,4) NOT NULL DEFAULT 0,
  bom_id            TEXT REFERENCES biz_boms(id), -- 接单时锁定的 BOM 版本，仅销售单
  UNIQUE NULLS NOT DISTINCT (tenant_id, sales_order_id, purchase_order_id, line_no),
  CHECK ((sales_order_id IS NULL) <> (purchase_order_id IS NULL)),
  CHECK (fulfilled_qty >= 0 AND fulfilled_qty <= qty)
);

-- 4c. 按订单行的库存预占。欠料 = required_qty - held_qty - consumed_qty
CREATE TABLE biz_stock_reservations (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  sales_order_line_id TEXT NOT NULL REFERENCES biz_order_lines(id),
  warehouse_code    TEXT NOT NULL DEFAULT 'MAIN',
  item_id           TEXT NOT NULL REFERENCES biz_items(id),
  kind              TEXT NOT NULL CHECK (kind IN ('finished','material')),
  required_qty      NUMERIC(14,4) NOT NULL CHECK (required_qty >= 0),
  held_qty          NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (held_qty >= 0),
  consumed_qty      NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','fulfilled','released')),
  row_version       INTEGER NOT NULL DEFAULT 1,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, sales_order_line_id, warehouse_code, item_id, kind),
  CHECK (held_qty + consumed_qty <= required_qty),
  CHECK (status = 'open' OR held_qty = 0)
);
CREATE INDEX idx_reservation_shortage ON biz_stock_reservations (tenant_id, item_id, created_at)
  WHERE status = 'open' AND held_qty + consumed_qty < required_qty;

-- 5. 业务规则版本库、审批实例与工作元数据索引
CREATE TABLE biz_rule_versions (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  app_id            TEXT NOT NULL,
  version_no        INTEGER NOT NULL,
  params_json       JSONB NOT NULL,       -- 如 { "lens_loss_rate": 3, "margin_approval_floor": 15 }
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  published_by      TEXT NOT NULL,
  published_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, app_id, version_no)
);
CREATE UNIQUE INDEX uq_rule_active ON biz_rule_versions (tenant_id, app_id) WHERE is_active;

CREATE TABLE biz_approvals (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  app_id            TEXT NOT NULL,
  biz_doc_type      TEXT NOT NULL CHECK (biz_doc_type IN ('quotation','sales_order','purchase_order','stock_doc')),
  biz_doc_id        TEXT NOT NULL,
  content_version   INTEGER NOT NULL,
  content_digest    TEXT NOT NULL,        -- 单据内容变化后审批失效
  title             TEXT NOT NULL,
  reason            TEXT NOT NULL,
  summary_json      JSONB NOT NULL,
  requester_user_id TEXT NOT NULL,
  approver_role     TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled','superseded')),
  decided_by        TEXT,
  self_decided      BOOLEAN NOT NULL DEFAULT FALSE, -- 仅负责人直批为 true
  decision_note     TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at        TIMESTAMPTZ
);

-- 只登记功能 Agent 的业务工作；通用办公任务不上传标题与正文。
-- 仅保存随机 budget_ref（不是内核会话 ID），用于控制台工作记录聚合展示该任务积分消耗与费用时间线（IND-Q11）
CREATE TABLE biz_work_records (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  work_no           TEXT NOT NULL,
  budget_ref        TEXT,                 -- 随机编号，关联 identity.credit_charge_records
  source            TEXT NOT NULL CHECK (source IN ('manual','collab','auto')),
  app_id            TEXT,
  title             TEXT NOT NULL,
  initiator_user_id TEXT NOT NULL,
  owner_user_id     TEXT NOT NULL,
  department_id     TEXT,
  status            TEXT NOT NULL CHECK (status IN ('pending','running','pending_approval','budget_paused','waiting_data','completed','failed')),
  linked_doc_type   TEXT,
  linked_doc_id     TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, work_no)
);

-- 6. 【财 · L0 共性业财底座 F1】（对齐 PDF 第 8 章 8.1/8.2/8.8 + 资金收付款 + 关账锁）
CREATE TABLE biz_fiscal_periods (
  tenant_id         TEXT NOT NULL,
  period            TEXT NOT NULL,        -- 如 '2026-12'
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_by         TEXT,
  closed_at         TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, period)
);

-- 8.1 应收单（客户）
CREATE TABLE biz_ar (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  ar_no             TEXT NOT NULL,
  fiscal_period     TEXT NOT NULL,
  customer_id       TEXT NOT NULL REFERENCES biz_partners(id),
  source_type       TEXT NOT NULL CHECK (source_type IN ('sales_out','sales_return','reconcile','opening','reversal')),
  source_doc_id     TEXT,
  reversed_ar_id    TEXT REFERENCES biz_ar(id), -- 红字冲销追踪原应收单
  amount_fen        BIGINT NOT NULL,      -- 含税应收总额（红字冲销为负）
  tax_fen           BIGINT NOT NULL DEFAULT 0,
  received_fen      BIGINT NOT NULL DEFAULT 0, -- 由核销明细汇总
  due_date          DATE,
  status            TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','partial','paid','reversed')),
  version           INTEGER NOT NULL DEFAULT 1,
  department_id     TEXT,
  origin_user_id    TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, ar_no)
);
-- 部分唯一索引：同一张发货/退货单仅生成一张有效应收，允许期初/对账/红冲多条并存
CREATE UNIQUE INDEX uq_biz_ar_source ON biz_ar (tenant_id, source_type, source_doc_id)
  WHERE source_doc_id IS NOT NULL AND source_type IN ('sales_out','sales_return') AND status <> 'reversed';

-- 8.2 应付单（统一覆盖供应商采购应付 + 加工商加工费应付）
CREATE TABLE biz_ap (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  ap_no             TEXT NOT NULL,
  fiscal_period     TEXT NOT NULL,
  partner_id        TEXT NOT NULL REFERENCES biz_partners(id),
  partner_kind      TEXT NOT NULL CHECK (partner_kind IN ('supplier','subcontractor')),
  source_type       TEXT NOT NULL CHECK (source_type IN ('purchase_in','purchase_return','subcontract_fee','reconcile','opening','reversal')),
  source_doc_id     TEXT,
  reversed_ap_id    TEXT REFERENCES biz_ap(id), -- 红字冲销追踪原应付单
  amount_fen        BIGINT NOT NULL,
  tax_fen           BIGINT NOT NULL DEFAULT 0,
  paid_fen          BIGINT NOT NULL DEFAULT 0,
  due_date          DATE,
  status            TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','partial','paid','reversed')),
  version           INTEGER NOT NULL DEFAULT 1,
  department_id     TEXT,
  origin_user_id    TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, ap_no)
);
CREATE UNIQUE INDEX uq_biz_ap_source ON biz_ap (tenant_id, source_type, source_doc_id)
  WHERE source_doc_id IS NOT NULL AND source_type IN ('purchase_in','purchase_return','subcontract_fee') AND status <> 'reversed';

-- 资金账户与收付款核销流水（驱动现金流量表与往来核销）
CREATE TABLE biz_cash_accounts (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  account_name      TEXT NOT NULL,        -- 如 '对公基本户' / '微信收款' / '库存现金'
  account_type      TEXT NOT NULL CHECK (account_type IN ('bank','cash','wechat_alipay')),
  opening_balance_fen BIGINT NOT NULL DEFAULT 0,
  current_balance_fen BIGINT NOT NULL DEFAULT 0,
  version           INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, account_name)
);

CREATE TABLE biz_cash_flows (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  flow_no           TEXT NOT NULL,
  fiscal_period     TEXT NOT NULL,
  account_id        TEXT NOT NULL REFERENCES biz_cash_accounts(id),
  direction         TEXT NOT NULL CHECK (direction IN ('in','out')),
  category          TEXT NOT NULL CHECK (category IN ('ar_receipt','ap_payment','expense','other_in','other_out')),
  partner_id        TEXT REFERENCES biz_partners(id),
  amount_fen        BIGINT NOT NULL CHECK (amount_fen > 0),
  status            TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  reversed_flow_id  TEXT REFERENCES biz_cash_flows(id),
  idempotency_key   TEXT NOT NULL,
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  operator_user_id  TEXT NOT NULL,
  remark            TEXT,
  UNIQUE (tenant_id, flow_no),
  UNIQUE (tenant_id, idempotency_key)
);

-- 核销明细：多对多。收付款金额减去已核销金额 = 预收/预付款余额
CREATE TABLE biz_settlements (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  cash_flow_id      TEXT NOT NULL REFERENCES biz_cash_flows(id),
  ar_id             TEXT REFERENCES biz_ar(id),
  ap_id             TEXT REFERENCES biz_ap(id),
  amount_fen        BIGINT NOT NULL CHECK (amount_fen > 0),
  reversed_at       TIMESTAMPTZ,
  created_by        TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((ar_id IS NULL) <> (ap_id IS NULL))
);

-- 轻量期间费用单。委外加工费不在这里录，走 biz_subcontract_fees
CREATE TABLE biz_expenses (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  expense_no        TEXT NOT NULL,
  fiscal_period     TEXT NOT NULL,
  expense_type      TEXT NOT NULL CHECK (expense_type IN ('labor','rent_util','freight','sales_admin','other')),
  partner_id        TEXT REFERENCES biz_partners(id),
  amount_fen        BIGINT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('draft','posted','reversed')),
  origin_user_id    TEXT NOT NULL,
  remark            TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, expense_no)
);

-- 7. 【财 · F2 预留：8.3 复式记账凭证与借贷平衡表（Phase 2 启用）】
CREATE TABLE biz_vouchers (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  voucher_no        TEXT NOT NULL,
  voucher_date      DATE NOT NULL,
  fiscal_period     TEXT NOT NULL,
  summary           TEXT NOT NULL,
  source_doc_type   TEXT,
  source_doc_id     TEXT,
  status            TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','closed')),
  posted_by         TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, fiscal_period, voucher_no)
);

CREATE TABLE biz_voucher_lines (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  voucher_id        TEXT NOT NULL REFERENCES biz_vouchers(id) ON DELETE CASCADE,
  line_no           INTEGER NOT NULL,
  account_code      TEXT NOT NULL,        -- 会计科目编码，如 1002/1122/1405/2202/6001
  debit_fen         BIGINT NOT NULL DEFAULT 0 CHECK (debit_fen >= 0),
  credit_fen        BIGINT NOT NULL DEFAULT 0 CHECK (credit_fen >= 0),
  aux_dim_json      JSONB NOT NULL DEFAULT '{}'::jsonb -- 辅助核算: 客户/供应商/加工商/部门/订单
);
```

### 4.5 双轨数据底座接口（`DomainDataAdapter`）
`services/business-hub` 与 `business-ledger-mcp` 均通过统一接口 `DomainDataAdapter` 操作进销存数据：
- **Track A（Phase 1 标配 `PostgresLedgerAdapter`）**：直连 `services/business-hub` PostgreSQL，提供 Excel/CSV 批量导入主档与库存、导出报价/采购/库存报表。
- **Track B（Phase 4 扩展 `ErpBridgeAdapter`）**：通过 `plugins/connectors/erp-bridge` 按字段映射配置读取客户既有金蝶/用友/自建 ERP，写操作走 ERP 原生接口并经 `evowork-policy` Hook 显式确认。

---

## 5. 身份、授权与策略包契约（`packages/account` 与 `services/identity`）

### 5.1 两级 JWT 作用域与路由隔离

| 令牌类型 | 签发入口 | `aud` 声明 | 允许调用的 API 前缀 | 禁止越权守卫 |
| --- | --- | --- | --- | --- |
| **Platform Ops JWT** | `ops.<domain>` 独立运营登录 | `evowork-ops` | `services/identity /ops/v1/*` | 严禁访问 `/tenant/v1/*` 与 `services/business-hub` 任何接口（返回 `403`） |
| **Enterprise Tenant JWT** | `auth.<domain>` 统一登录（带 `tenant_id`、`role`、`position`、`data_scope`） | `evowork-enterprise` | `services/identity /tenant/v1/*`、`services/business-hub /biz/v1/*`、`services/gateway` | 严禁访问 `/ops/v1/*`；所有查询强制绑定 JWT 内 `tenant_id`，忽略请求体篡改的 `tenantId` |
| **Personal JWT** | `auth.<domain>` 个人登录（无企业上下文） | `evowork-personal` | `services/identity /account/*`、`services/gateway`（个人空间的积分） | 令牌里的 `tenant_id` 是个人空间；不可访问任何企业 `/tenant/v1/*` 或 `/biz/v1/*` |

### 5.2 三层应用授权求值纯函数（沉淀在 `packages/industrial-app`）

三端（控制台预览、后端鉴权、桌面端门禁）共用同一纯函数，保证行为 100% 一致：

```ts
export type AccessLevel = 'none' | 'view' | 'operate';

export function evaluateAppGrant(input: {
  readonly appId: string;
  readonly entitledApps: ReadonlySet<string>;
  readonly positionTemplate: ReadonlyMap<string, 'view' | 'operate'>;
  readonly deptGrant?: 'view' | 'operate' | 'deny' | undefined;
  readonly userOverride?: 'view' | 'operate' | 'deny' | undefined;
}): { readonly level: AccessLevel; readonly reason: 'granted' | 'not_entitled' | 'denied_by_grant' } {
  // 第一道硬门禁：公司未购买/未开通权益，任何个人例外均不可越权
  if (!input.entitledApps.has(input.appId)) {
    return { level: 'none', reason: 'not_entitled' };
  }
  // 第二道继承门禁：个人例外 ?? 部门规则 ?? 岗位模板
  const effective =
    input.userOverride ?? input.deptGrant ?? input.positionTemplate.get(input.appId) ?? 'deny';
  return effective === 'deny'
    ? { level: 'none', reason: 'denied_by_grant' }
    : { level: effective, reason: 'granted' };
}
```

#### 默认岗位模板与成本可见性（`IND-Q12`）

| 岗位 | 销 `psi.sales-quote` | 存 `psi.inventory` | 进 `psi.purchase` | 财 `psi.finance` | 可看成本 |
| --- | --- | --- | --- | --- | --- |
| 业务员 | 操作 | 查看 | — | — | 是（核价面板要用） |
| 采购员 | — | 查看 | 操作 | — | 是 |
| 仓管 | — | 操作 | 查看 | — | **否** |
| 财务 | 查看 | 查看 | 查看 | 操作 | 是 |
| 负责人 | 操作 | 操作 | 操作 | 操作 | 是 |

- 这是分配岗位时写入的初值，管理员可以逐人调整。小公司一人多岗时，直接给多个应用的“操作”。
- **“操作”对应的动作**：销 = 报价、销售单、导出客户版；存 = 收货、发货、组装、盘点过账；进 = 采购单；财 = 收付款、核销、费用、加工费调整、关账。审批另看 `roleCode`，不由“操作”级别授予。
- 仓管看不到成本时，采购单只显示商品与数量，不显示单价。

> `entitledApps` 必须是展开后的应用 ID：`tenant_app_licenses` 里的 `pack.*` 先按权益包清单展开，再传入本函数。桌面端结果只用于显示，`business-hub` 按 §5.6 取得服务端求值结果；停用成员或撤销授权后不等令牌过期。

### 5.3 `PolicyPack v2` 扩展规范（`packages/account/src/policy-pack.ts`）

Phase 0 的 v2 信封在签名正文中增加必填 `industrial` 字段。未开通工业能力时显式传 `null`，不得推断为已授权。按用户生成的企业扩展对象在 Phase 1a 接入，不能把管理员的岗位及权限作为整家公司共享的策略。协议拒绝旧版、未购买应用的授权和重复授权。

企业继续使用 `POLICY_PACK_SCHEMA_VER = 2`，短信验证不改变策略包版本或旧个人登录协议。v2 新增工业与企业治理字段：

```ts
export interface PolicyPackIndustrialExt {
  readonly roleCode: 'boss' | 'dept_lead' | 'finance' | 'member' | 'admin';
  readonly positionCode: string;
  readonly dataScope: 'all' | 'org' | 'workshop' | 'self';
  readonly entitledApps: readonly string[];      // 公司已购应用 ID 列表
  readonly grantedApps: readonly { readonly appId: string; readonly level: 'view' | 'operate' }[]; // 三层合并结果
  readonly canViewCost: boolean;                 // 仅用于界面显示，字段由服务端剔除
  readonly taskCreditLimit: number;              // 单任务积分硬上限
  readonly dataMatrixVersion: number;            // 5x3 数据分级矩阵版本
  readonly businessHubUrl: string;               // 指向 SaaS 或内网 business-hub
  readonly allowCostToModel: boolean;            // 成本字段能否进入模型，默认 false
  readonly showAllGeneralTools: true;            // IND-Q3：全部通用与创作能力默认显示
}
```

- **离线/弱网策略**：桌面端企业 Profile 启动与定时刷新时校验 `PolicyPack v2` 签名；在 `expiresAt` 内离线可读缓存；超期且超过 `graceUntil` 后进入只读模式并原样展示既有 `POLICY_EXPIRED_COPY`。

### 5.4 预留私有化离线签名 License 协议（Phase 0 建类型，Phase 4 落地打包）

复用 `packages/account/src/envelope.ts` 非对称签名信封定义 `EnterpriseLicensePayload`：
- 字段：`schemaVer: 1`、`licenseId`、`licenseSeq`、`tenantId`、`companyName`、`deployMode: 'private'`、`seatsLimit`、`entitledApps`、`issuedAt`、`expiresAt`、`graceUntil`。
- SaaS 模式下企业权益由 `services/identity` 在线表直读；未来私有化模式下，企业内网的 `services/identity` 用内置平台公钥验签该 License 文件即可生效，两套模式共享同一套授权逻辑。

### 5.5 积分预占、结算与暂停恢复（`IND-Q5` / `IND-Q8` / `IND-Q11`）

积分账本与消费明细保存在 `services/identity`（严守零正文列）；`business-hub` 仅在 `biz_work_records` 存随机 `budget_ref` 用于聚合展示工作记录消耗。公司与个人空间走同一流程，个人空间只检查余额。

1. **开任务**：桌面端为每个企业任务生成随机 `budget_ref`，不使用内核会话 ID。工作编号与 `budget_ref` 的对应关系只存本机 `evowork.db`。
   - **文字模型**：内核请求带 `thread-id` 头，本机网关据此查出 `budget_ref`，换成独立请求头再发往云端，不转发任何会话标识。请求体的 `prompt_cache_key` 默认就是会话 ID，`client_metadata` 也带会话与回合标识，而现有网关原样转发请求体。前者要换成由 `budget_ref` 派生的稳定值（26 篇的仿真依赖它在同一任务内不变），后者默认删除。
   - **对话审计例外**：企业按 25 篇启用对话审计后，审计所需的会话标识只能走那条独立授权的通道，不进入积分账。
   - **子任务**：主进程在创建子会话时登记，沿用父任务的 `budget_ref`。
   - **图片与视频**：不经过内核，由发起它的本机服务直接带上所属任务的 `budget_ref`；在视频工作室独立使用时，每个视频项目一个。
   - **查不到归属的请求**（如后台整理记忆）：归入该 Profile 当月的系统任务编号，仍计入个人月累计，不能免费放行。
2. **每次模型调用前预占**：网关按输入量与最大输出量估算积分，请求 `identity` 在一个事务内依次检查公司余额、公司月预算、个人月上限与单任务上限，通过后把额度从 `available` 移到 `reserved`。任一不足即拒绝，返回 `BUDGET_PAUSED` 与具体原因。
3. **调用后结算**：按实际 token、图片张数或视频秒数结算，多退少补，并累加任务总额与个人月累计。`request_id` 保证重试不重复扣。实际用量超过预占时扣到余额为 0 为止，差额记平台损耗并告警，不让余额变负。
4. **结果未知**：断流或服务崩溃时保留预占并标 `unknown`，由对账任务按服务商用量结算；到期仍查不到则释放。
5. **暂停**：一个 Turn 会多次调用模型，所以检查发生在**每次调用**，不只在 Turn 开始时。拒绝后本轮停止，已生成的内容保留。
6. **追加**：按暂停原因处理，批准前重新检查其余几项，仍不足时明确提示，不让管理员批了没用。

   | 暂停原因 | 处理方式 |
   | --- | --- |
   | 单任务上限 | 员工申请，管理员批准后更新任务的 `cap_override` |
   | 个人月上限 | 员工申请，管理员批准后更新该员工本月的 `cap_override` |
   | 公司月预算 | 不走申请；提示管理员在「额度控制」调整 |
   | 公司余额 | 不走申请；提示联系运营充值 |

   批准时，上限、申请状态与审计在同一事务内更新。审计只记申请编号与数量。
7. **继续**：员工点击「继续执行」，桌面端 `thread/resume` 恢复会话，再以 `turn/start` 发起新一轮。这是从已保存的上下文继续，不是从中断的那一步原地续跑。

**可见范围（`IND-Q8` / `IND-Q11`，2026-12-30 确认对齐 V1.6 原型，修订 Q43）**：企业管理控制台「订阅与费用 → 消费明细 / 用量分析」与「工作记录」**支持按人、按部门、按时间、按任务的积分消费明细与分阶段费用时间线展示**（交办后按执行人及所属部门分阶段记账，不篡改历史归属，并支持导出 CSV 对账）；但**严守不上传、不存储提示词正文、对话内容与内核 `threadId`（`no-content-schema.test.ts` 禁词守卫继续生效）**。通用办公任务仅记录 `budget_ref`、人员、部门、时间与积分，不上传任务标题。

**充值换算（Phase 0 已确认）**：人民币 1 元兑换 100 积分。运营录入人民币整数分，1 分对应 1 积分，A1 的 10,000 积分对应 100 元。赠分与调账分开记录。充值比例不直接决定模型单价。

**待 Phase 0 定价时确认**：积分与 token、图片、视频秒数的换算倍率，以及单次结算的取整规则。现有默认值（单任务 200、月预算 10,000）只是占位。

### 5.6 `business-hub` 如何取得实时授权

授权存在 `identity`，业务数据在另一个库，两边不能跨库查询，因此增加内部接口：

- `GET /internal/v1/authz/:tenantId/:userId` 返回：公司状态与到期日、成员状态、`roleCode`、各应用级别、`can_view_cost`、`allow_cost_to_model`、数据范围内的部门 ID、负责的部门 ID、`authz_version`。
- 只在内网开放，用服务间凭据认证；外部令牌调用一律返回 `403`。
- **读请求**：结果最多缓存 30 秒；`identity` 在授权变更时主动通知清除缓存。
- **写请求**（提审、审批、过账、收付款、关账、改规则）：每次都实时查询，不用缓存。撤权后立即生效。
- **`identity` 不可用时**：写请求返回 `503`；读请求在缓存到期后也拒绝，不按旧授权放行。
- 公司为 `readonly` 或已到期时只能查询和导出；`suspended` 时全部拒绝。

### 5.7 企业手机号与阿里云短信（`IND-Q13`，短信 Phase 1）

**入口与职责**。腾讯云上的 `services/identity` 负责邀请、校验、限流和签发凭据。服务端通过 HTTPS 调用阿里云短信服务（SMS），验证码由 EvoWork 生成、验证。邀请通知与验证码使用分别审核的模板。云服务凭据由服务端管理，单独授权发送及状态查询，与 OSS 凭据隔离。浏览器、桌面端和 Agent 均不能直接调用阿里云。见[短信服务选型](https://help.aliyun.com/zh/sms/product-overview/selection-guide-for-short-message-service-and-sms-verification-service)和[短信模板规范](https://help.aliyun.com/zh/sms/user-guide/create-message-templates-1/)。

**分步发布**。`EVOWORK_SMS_ENABLED=1` 开启验证码，要求独立凭据、签名与 `EVOWORK_SMS_CODE_TEMPLATE`。仅在此基础上显式设置 `EVOWORK_SMS_INVITE_ENABLED=1` 并配置不同的 `EVOWORK_SMS_INVITE_TEMPLATE` 才允许短信邀请。默认关闭邀请，拒绝无验证码的单独邀请配置。仅验证码模式可用于首次绑号、企业登录、找回、敏感操作与普通运营二次验证。新开户、重新签发和单人邀请仅走邮件，隐藏批量手机号导入，服务端拒绝短信创建和重发，不占席、不赠分、不自动改发邮件。已发出的有效短信邀请仍可在原期限内验证、接受或撤销。两个开关均不改变邮箱、密码和 TOTP 权限。

#### 5.7.1 从邀请到加入企业

1. 运营开户时指定首位管理员，或企业管理员在「组织与成员」邀请员工。短信邀请启用时默认使用手机号，也可选择邮箱。关闭时仅接受邮件邀请。一次邀请只选择一个验证渠道。选填的另一联系方式未经本人核验，不用于登录、找回或自动关联账号。
2. 服务端校验操作者、企业状态、部门、岗位和席位，在同一事务保存开户或成员变更、待接受邀请及发送任务。分配席位时即计入上限，事务提交后才发送通知。发送失败可对原邀请重试，不能重复开户、赠分或占用席位。
3. 短信引导用户打开 EvoWork 的「接受邀请」，输入手机号并主动获取验证码。通知本身不含密码、登录令牌或可直接激活账号的链接。验证前不展示企业名单。验证后只展示与该号码匹配的有效邀请。用户选择目标公司后，服务端签发绑定该邀请 ID 的一次性激活凭证。每份邀请单独确认，不能用同一凭证加入多家公司。
4. 新用户设置密码，首次激活成功后才标记已验证的邀请渠道。已有账号须输入原密码或在已登录会话中重新验证本人，再复用原 `user_id`，不得覆盖其密码。仅有邮箱的老账号可继续走邮箱邀请。若发现号码与邮箱指向不同账号，停止自动关联，首次绑定见 §5.7.2，换号与冲突合并留待短信 Phase 2。
5. 接受时再次校验邀请归属、状态、有效期、企业状态和席位。原子消费邀请并激活对应成员。未分配席位或已停用者不得进入工作台。重复确认不新增成员。邀请沿用 48 小时有效期，重发使旧邀请凭据失效。撤销或到期只回收该待接受邀请预留的席位，不删除账号或影响其他公司。

#### 5.7.2 登录、密码找回与运营二次验证

| 用户 | MVP 登录方式 | 授权边界 |
| --- | --- | --- |
| 普通企业员工 | 已验证手机号＋短信验证码，或手机号／原邮箱＋密码 | 短信登录仅面向已有企业成员。未受邀号码不得自行注册或创建企业。发现号码回收或异常换号风险时暂停短信单独登录，要求原密码或独立核验。 |
| 企业老板、管理员 | 手机号或原邮箱＋密码，敏感操作追加验证 | 仅有短信登录凭据时，进入高权限企业前必须补验密码。变更管理员权限等敏感操作须再次验证本人，未绑定手机的账号使用原有验证渠道。 |
| 普通运营及客服（`sales_ops`、`support_ops`） | 手机号或运营邮箱＋密码，再用绑定手机短信或 TOTP | 校验密码后才能向已核验的运营号码发码，未绑定时沿用 TOTP。 |
| 超级运营及财务运营（`super_ops`、`finance_ops`） | 手机号或运营邮箱＋密码＋TOTP | 服务端禁止短信降级或通过企业找回接口重置运营凭据。 |

- **企业选取与回调**。登录后依据服务端有效成员关系选取目标公司，再按该公司角色检查登录强度。桌面端和企业控制台复用 `auth.nucleant.cn` 的授权码与 PKCE S256，仍校验 `state`、设备及回调白名单。验证码不直接换取跨公司令牌。普通员工不能通过控制台换票，切换企业须重新求值。手机号登录不开放个人空间登录。
- **企业密码找回**。已验证手机号可获取专用重置码，邮箱用户保留原邮件重置入口。校验通过后仅签发短时、一次性的改密凭证。改密后撤销原会话和未用重置凭证，必须重新登录。任何有效企业关系拥有高权限、存在换号风险或联系信息冲突时，禁止仅凭短信重置密码，须通过独立的已验证渠道复核或人工核验。
- **已有邮箱用户首次绑号（MVP）**。在统一认证页用邮箱密码登录「我的账号」，主动输入当前密码和中国内地手机号。服务端校验有效账号会话及原密码后发送专用验证码，验证时重新核实同一账号会话、浏览器、用途及目标号码，在同一事务消费挑战、写入号码密文、查询摘要、掩码和验证时间。只显示脱敏号码。更换目标后旧码失效。已绑定、风险标记、号码冲突（含待激活账号）均不得覆盖或合并。并发绑定以唯一约束和行锁保证唯一归属。沿用身份库 v7，不改变原邮箱、密码、用户 ID、席位及授权。绑定不授予企业资格，个人空间仍只走原登录路径，旧个人库、换号和解绑不在本期范围。
- **运营绑定**。已有运营员首次启用短信，须先通过密码和原 TOTP，再验证新号码。保留可用 TOTP。运营绑定与邮箱账号绑号分别验证，凭证不能互用。不能在登录页指定任意收码号码，无法使用原因素时须独立核验后恢复。运营域继续限制为 SSH 隧道或受信内网。策略依据见 [NIST SP 800-63B，电话网络验证风险](https://pages.nist.gov/800-63-4/sp800-63b.html)。

#### 5.7.3 接口与防重放约束

下列为接口设计，沿用旧邮箱请求和返回语义。新增路径需同步登记身份路由、认证域及运营域的反向代理白名单。运营验证路径仅在运营域开放。

| 入口 | 约束 |
| --- | --- |
| `POST /ops/v1/companies`、`POST /tenant/v1/members` | 扩展邀请渠道和手机号，旧请求仅含邮箱时走原邮件流程。企业范围取自已授权的开户结果或成员管理令牌。重发、撤销按邀请 ID 鉴权。批量邀请按行使用幂等键。 |
| `GET /auth/v1/sms/status` | 仅返回验证码及邀请两个能力开关，不返回配置值。 |
| `POST /auth/v1/account` | `read` 返回首次绑号能力及脱敏号码。`bind_send` 要求会话、当前密码与目标号码，`bind_verify` 要求会话、同一号码、挑战和验证码。验证码只用于本次绑定。 |
| `POST /auth/v1/sms/send`、`POST /auth/v1/sms/verify` | 用途限定为企业邀请、登录、找回或已登录用户的敏感操作。发送返回随机挑战 ID 与重试等待时间，核验后返回绑定用途、号码及浏览器会话的短时一次性凭证。涉及企业操作时还需绑定具体企业与操作。 |
| `POST /auth/v1/activate`、`/auth/v1/login`、`/auth/v1/reset` | 分别消费邀请、登录、找回凭证。短信激活须提交选定的邀请 ID 并核对目标号码与企业，邮箱激活仍使用原邀请令牌。找回凭证只允许改密。 |
| `POST /ops/v1/login`、`POST /ops/v1/login/sms` | 密码正确后返回短时登录挑战和允许的因素。后者只向当前挑战绑定的运营号码发送验证码。再次调用登录接口提交挑战 ID 与验证码，服务端校验账号、会话、角色及允许的因素。原密码加 TOTP 请求保持兼容，验证完成后才签发 `evowork-ops`。 |

**建议初值**（待上线前确认）。首批支持中国内地 `+86` 号码。验证码为 6 位随机数字，有效期 5 分钟，同一号码至少间隔 60 秒才能重发，连续 5 次错误使该挑战失效。重发仅保留同一流程最新验证码。重建挑战不能清零累计限流。按号码、IP、设备、企业及平台设置滚动窗口与日上限，叠加[阿里云短信流控](https://help.aliyun.com/zh/sms/user-guide/send-text-messages/)。公开发码与找回统一提示，不能据响应判断账号、企业或邀请是否存在。

**投递与费用**。邀请业务状态与短信投递状态分别展示。调用 [SendSms](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-sendsms) 受理后保存 `BizId`，按需通过 [QuerySendDetails](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-querysenddetails) 核对结果。请求超时标记为状态未知，禁止盲目重发。明确失败或超过等待时间后允许用户受限重试。验证码不写入可重放的明文队列。基础认证与邀请短信由平台承担费用，不占用企业模型积分。

**故障处理**。供应商异常时停止自动发送，保留待接受邀请，提示稍后重试。用户仍可使用已设置的手机号密码、已验证邮箱或角色策略允许的 TOTP。禁止自动改发至未验证地址，禁止关闭二次验证以恢复登录。

---

## 6. 我司运营平台设计（`ops` / `auth` / `share` 独立域名拆分）

本文 `console.<domain>` 对应现网 `enterprise.nucleant.cn`，认证入口为 `auth.nucleant.cn`，运营入口为 `ops.nucleant.cn`。短信改造不改变域名、SSH 访问限制或各站点的会话边界。

### 6.1 独立构建与域名隔离方案（`IND-Q4`）

为在不破坏现有 `apps/web` 单测（含 `test/share-isolation.test.ts`）的前提下实现**运营后台与用户认证页拆独立域名**：
- **`apps/web` 拆分为三个完全独立的 Vite 构建入口与部署产物体**：
  1. `ops.html` + `src/ops/` → 构建至 `dist/ops/` → **独立部署到 `ops.<domain>`**（仅允许我司内网/VPN 访问，只调用 `/ops/v1/*`，零引入用户认证或分享路由）；
  2. `index.html` + `src/auth/` → 构建至 `dist/auth/` → **独立部署到 `auth.<domain>`**（负责 `/signin`、`/signup`、`/verify`、`/reset`、`/invite`、`/account`）；
  3. `share.html` + `src/share/` → 构建至 `dist/share/` → **独立部署到 `share.<domain>`**（`/s/<id>`），不与认证页同源。
- 所有域名只用 Host-only Cookie，不设置 `Domain` 属性；跨域接口只对登记的来源开放 CORS。
- `console.<domain>` 通过 `auth.<domain>` 的 PKCE 授权码换取企业令牌，回调地址走固定白名单。`ops.<domain>` 使用独立账号表与独立登录页，并强制二次验证。

**认证页交互**。根据服务端能力展示登录方式。企业客户端和控制台回调入口提供「验证码登录」「密码登录」「忘记密码」，启用短信邀请时显示「接受邀请」。验证码登录页提供通往「我的账号」的新窗口链接，保留原回调参数。直接访问账号页用邮箱密码登录，已绑定时只显示掩码。发送前展示短信用途，等待期禁用重复发送。错误、过期、频率超限或服务暂不可用时展示下一步操作。接受邀请后返回原授权流程，不在 URL、埋点或浏览器持久存储中保留验证码。个人注册页本期仍使用邮箱。


### 6.2 `ops.<domain>` 公司粒度页面与接口清单

| 页面路由 | 分期 | 核心功能 | 后端 API（`/ops/v1/*`） |
| --- | --- | --- | --- |
| 运营登录 | **MVP** | 运营邮箱或已绑定手机号＋密码。根据服务端返回的角色策略显示短信或身份验证器，超级运营和财务运营仅显示 TOTP。发送按钮展示脱敏号码和倒计时。 | `POST /ops/v1/login`、`POST /ops/v1/login/sms` |
| `/companies` | **MVP** | 公司列表、搜索/状态筛选、**开户向导**（填公司名/行业/席位数/初始积分/首位管理员姓名与手机号或邮箱 → 创建公司并发送激活邀请）、启停/设为只读 | `GET/POST /ops/v1/companies`<br>`PATCH /ops/v1/companies/:id/status` |
| `/companies/:id` | **MVP** | 公司详情：调整总席位上限与到期日、勾选开通/撤销商业权益包（如 `pack.psi-core` 进销存套件）、**手工录入充值（填线下收款金额与单号）**、赠分、调减与流水查询、查看席位激活数 | `PUT /ops/v1/companies/:id/entitlements`<br>`POST /ops/v1/companies/:id/credits` |
| `/models` | **MVP 基础 / Phase 2 完整** | 维护平台托管模型池、设置个人空间每月免费积分、配置各模型 `input/output` Token ↔ 积分折算倍率、控制默认模型目录 | `GET/PUT /ops/v1/models` |
| `/overview` | **Phase 2** | 平台总览：在服公司数、活跃/到期/欠费统计、全平台席位与月度积分消耗排行 | `GET /ops/v1/overview` |
| `/governance` | **Phase 2** | 区域代理商/渠道档案、平台安全基线开关、运营人员操作审计 Diff 日志 | `GET /ops/v1/audit` |

> **硬红线**：`ops.<domain>` 及其调用的所有 `/ops/v1/*` 接口**全部移除原 `/admin/conversations` 入口**，代码与数据库层面对企业业务正文零引用。

### 6.3 现有 `apps/web` 管理功能的去向

现有管理端按租户管理员编写，多数功能应进入企业控制台，而不是运营平台。页面按职责迁移，保留既有认证兼容路径。

| 现有页面 | 新位置 | 分期 |
| --- | --- | --- |
| `auth.tsx`、`account.tsx` | `auth.<domain>` | Phase 1a |
| `admin-overview.tsx` | 控制台「管理概览」 | Phase 1a |
| `admin-members.tsx`（成员、邀请、管理员） | 控制台「组织与成员」 | Phase 1a |
| `admin-models.tsx` | 平台模型池进 `ops.<domain>`；企业自带模型进控制台「模型与连接」 | Phase 1a / Phase 2 |
| `admin-usage.tsx` | 控制台「订阅与费用」，改为积分口径 | Phase 1a |
| `admin-policy.tsx`（策略包签发、生效面） | 控制台「系统与安全」 | Phase 1a |
| `admin-data-protection.tsx`（敏感信息保护） | 控制台「数据策略」，**随 Phase 1 搬迁**；5×3 矩阵仍在 Phase 2 | Phase 1a |
| `admin-conversations.tsx`、`conversation-skill.tsx` | 控制台「系统与安全 → 对话审计」，沿用 25 篇的独立授权与调阅留痕 | Phase 2 |
| 新建 | `ops.<domain>` 公司、权益、积分、模型定价 | Phase 1a |

---

## 7. 企业管理控制台设计（新增 `apps/enterprise-console` → `console.<domain>`）

新建独立工程 `apps/enterprise-console/`（React + TS + Vite + `@evowork/tokens`），完整承接 V1.6 原型 6 大域 · 24 子页签（另有概览首页），清晰标注 `[MVP]` 与 `[Phase 2]` 范围：

### 7.1 信息架构与分期清单

| 一级导航 | 子页签 | 分期 | 核心交互与后端 API |
| --- | --- | --- | --- |
| **1. 管理概览** | 概览首页 | **MVP** | 卡片：已用/总席位、可用积分与月消耗、待审应用申请、待处理异常/审批数；API：`GET /tenant/v1/overview` + `GET /biz/v1/work/summary` |
| **2. 组织与成员** | 成员管理 · 组织架构 · 席位管理 | **MVP**（离职交接放 **Phase 2**） | 部门树 CRUD、手机号或邮箱邀请成员（§5.7）、分配岗位与席位（超 `seats_limit` 强拦截并提示联系运营增购）、停用成员；API：`CRUD /tenant/v1/departments`、`/tenant/v1/members`；Phase 2 新增 `POST /tenant/v1/members/:id/handover`（联动 `business-hub` 原子移交未归档台账、保留 `origin_user_id`） |
| **3. 权限管理** | 应用授权（**MVP**）<br>角色与数据（**MVP 基础**）<br>AI 执行授权（**Phase 2**）<br>外部授权（**Phase 2**） | **MVP 核心 + Phase 2 完整** | 按岗位模板 / 部门批量 / 个人例外三模式配置进销存应用的“查看 / 操作”级别，并逐人设置“可看成本”；提交前调用 `POST /tenant/v1/grants/preview` 展示**受影响员工变更明细**再确认；处理员工「应用使用申请」；签发新版本 `PolicyPack v2` |
| **4. 订阅与费用** | 订阅权益 · 积分账户 · 额度控制（**MVP**）<br>用量分析 · 消费明细 · 账单（**Phase 2**） | **MVP 核心 + Phase 2 完整** | 只读查看运营台授予的已购权益与总席位；配置月度预算、单任务积分上限与预警线；处理员工的追加额度申请（按原因区分，§5.5）；API：`GET /tenant/v1/billing/summary`、`PUT /tenant/v1/budget`、`POST /tenant/v1/budget/requests/:id/approve`。消费明细支持按人/按部门/按时间/按任务展示与 CSV 导出（`IND-Q8`）；原型「充值与账单」改为只读账单与“联系运营充值”，不提供在线支付（`IND-Q9`） |
| **5. 工作记录** | 全部工作 · 异常记录（**MVP**）<br>员工交办 · 协作任务 · 自动执行（**Phase 2**） | **MVP 核心 + Phase 2 完整** | 按状态（待审批/预算暂停/已完成等）筛选 `biz_work_records` 元数据，通过随机 `budget_ref` 关联展示任务积分与分阶段费用时间线（`IND-Q11`）；点击查看关联进销存单据摘要或深链唤起桌面端 |
| **6. 系统与安全** | 企业设置 · 业务红线（**MVP**）<br>敏感信息保护（**MVP，搬迁现有页面**）<br>模型与连接（含企业私有源：只注册源与签名密钥，Q44）· 数据策略（5×3 矩阵）· 登录与设备 · 操作日志 Diff · 备份与恢复（**Phase 2**） | **MVP 核心 + Phase 2 完整** | MVP 提供企业名称/默认模型选择、“允许成本数据进入模型”开关（默认关闭）与进销存全局红线（差额率审批线、采购涨幅预警线、损耗率）；Phase 2 完整接入 `packages/sensitive` 5×3 数据分级矩阵、在线设备吊销、配置快照 Diff 与一键恢复 |

### 7.2 成员邀请交互（短信 Phase 1）

延用 V1.6「组织与成员 → 成员管理 → 邀请成员」的弹窗、列表和席位提示。短信邀请启用时默认选「手机短信」，可切换「邮箱」。关闭时控制台和运营开户只显示邮箱渠道，并隐藏手机号批量导入、短信重发。手机号邀请填写姓名、手机号、部门、岗位、数据范围和席位，邮箱选填。单人邀请与批量导入手机号共用校验规则，批量提交前预览去重结果及可用席位，提交后逐行反馈结果。成员列表仅展示脱敏联系方式。

「待接受／已激活／已撤销／已过期」表示邀请状态，「待发送／已受理／已送达／失败／未知」表示投递状态。待接受时可重发或撤销，已激活时按成员管理规则操作。首位管理员尚未激活时由有权限的运营员在公司详情处理原邀请，避免重复开户。

---

## 8. 桌面客户端改造与「双 Profile 一键热切换」设计（`apps/desktop` 对齐 V4.11）

企业空间首次登录、接受邀请或会话过期时，桌面端通过系统浏览器打开 §5.7 的统一认证页。移动端的企业授权复用同一流程及各自已登记的回调。所有客户端只接收授权码，不保存验证码、运营凭据或云服务密钥。用户取消验证时保持原空间可用。个人 BYOK 与旧邮箱入口不触发短信。

### 8.1 顶层壳隔离策略（化解 6,066 行 `app.tsx` 债务）

- 新增 `apps/desktop/src/renderer/shell-router.tsx` 作为应用根路由：
  - 监听主进程推送的 `profile:state`（`kind: 'personal' | 'enterprise'`）；
  - `kind === 'personal'` → 渲染原有 [app.tsx](../../apps/desktop/src/renderer/app.tsx)，**100% 零回归风险**，仅在侧栏顶部/底部增加一个语义清晰的「切换到企业工作台」入口按钮；
  - `kind === 'enterprise'` → 渲染全新独立目录 `apps/desktop/src/renderer/enterprise-shell/`（独立状态容器、V4.11 五导航壳、双栏功能工作台、`app-views/` 进销存视图注册表），与 `app.tsx` 仅共享 `components/` 原语、`@evowork/tokens`、`views/video-studio.tsx` 等复用视图及 `window.evowork` IPC。

### 8.2 双 Profile 公私隔离矩阵

| 隔离维度 | 个人 / 通用模式 (`personal`) | 企业工业工作台模式 (`enterprise:<tenantId>`) |
| --- | --- | --- |
| **磁盘数据根** | `~/.evowork/profiles/personal/`（与企业目录平级；不迁移旧数据） | `~/.evowork/profiles/enterprise/<tenantId>/`（天然支持多企业切换） |
| **账号与 `safeStorage` 命名空间** | `personal:account:refresh`、`personal:byok:*` | `enterprise:<tenantId>:account:refresh`、`enterprise:<tenantId>:device` |
| **本机网关与模型池** | 仅注入个人账号模型与个人 BYOK 密钥；未登录保持零出网（守 Q30/K6） | **仅注入公司开放的模型（走企业积分池）**；默认禁止个人 BYOK（除非 `PolicyPack v2` 显式允许 `allowCustom: true`） |
| **`CODEX_HOME`** | 个人内核目录：通用办公技能 + 个人记忆 + 个人会话 | 企业内核目录：全量通用/创作技能 + 已授权进销存技能 + `business-ledger-mcp` + 强制 `evowork-policy` Hook |
| **本机 SQLite (`services/store`)** | `profiles/personal/evowork.db`（无 `tenant_id`，守 D10） | `profiles/enterprise/<tenantId>/evowork.db`（单目录单租户，**同样无 `tenant_id`，守 D10**） |
| **企业治理与业务中心** | 不加载策略包，不连 `business-hub` | 强制验签 `PolicyPack v2`，连接 `business-hub`（进销存台账与审批流） |
| **UI 壳与视觉区隔** | 经典壳 + 中性色顶部徽标「个人模式 · 个人模型」 | V4.11 企业壳 + 品牌深绿徽标「&lt;公司名&gt; · 企业工作台」（防机密文件误拖入个人模式） |

**隔离边界要如实说明**：两个 Profile 属于同一个操作系统用户，这是目录、进程与凭据隔离，不是安全沙箱。

- `services/policy` 把另一个 Profile 的根目录列为受保护路径，任何审批模式（含「完全访问」）都拒绝内核工具读写。
- 脚本仍可能绕过路径识别，因此界面与合同不写“彻底隔离”“物理隔离”。需要强隔离的企业使用独立系统账号或受管电脑。
- 随包运行时、应用更新状态等不含业务数据的内容放在 `~/.evowork/shared/`，两个 Profile 只读共用。

**手机端（28 篇）**：MVP 中手机只能配对个人 Profile。电脑切到企业模式时断开个人中继，手机显示“电脑正在使用企业工作台”；配对关系保留，切回后恢复。企业 Profile 的手机接入另行设计，届时配对密钥按 Profile 分开。

### 8.3 `main/profile-host.ts` 热切换状态机（目标 1–2 秒，需真机测量；无需重启应用）

```mermaid
stateDiagram-v2
  [*] --> ActivePersonal: 默认启动(或恢复上次模式)
  ActivePersonal --> GuardCheck: 点击切换企业模式
  ActiveEnterprise --> GuardCheck: 点击切换个人模式

  GuardCheck --> ConfirmAbort: 有运行中Turn/电脑操控/未保存草稿
  GuardCheck --> Teardown: 空闲可直接切换
  ConfirmAbort --> ActivePersonal: 取消切换(原为个人)
  ConfirmAbort --> ActiveEnterprise: 取消切换(原为企业)
  ConfirmAbort --> Teardown: 用户确认中止并切换

  Teardown --> AuthCheck: 停gateway·停codex·关sqlite/scheduler·清内存JWT
  AuthCheck --> EnterpriseLogin: 目标企业尚未登录
  AuthCheck --> BootTarget: 目标凭据已就绪
  EnterpriseLogin --> BootTarget: 登录成功(经 auth.domain PKCE)
  EnterpriseLogin --> ActivePersonal: 取消登录(回滚启动个人Profile)

  BootTarget --> ActiveEnterprise: 拉起企业网关/内核/industrial-runtime并广播profile:changed
  BootTarget --> ActivePersonal: 拉起个人网关/内核并广播profile:changed
```

- **定时任务（`services/scheduler`）行为**：切换到非企业模式时，企业本机定时任务随 Profile 停止，不双进程常驻；切回企业模式时由既有 `scheduler` misfire 机制自动补检并提示。

### 8.4 企业工业工作台导航与布局（对齐 V4.11 + `IND-Q3` 全量保留通用与创作能力）

- **左侧栏骨架**：
  - 顶部：品牌 Logo + **模式/空间切换器**（一键切回「个人模式」或切换所属企业）；
  - 主按钮：**新建任务**（默认自由交办通用 Agent，或快速选定进销存功能 Agent）；
  - 五大业务导航：
    1. **今日工作**（`today-view.tsx`）：自然语言/粘贴 CSV 入口 + 来自 `business-hub` 的「待我审批/待我处理」队列 + 快捷入口（销/存/进/财）+ 最近成果；
    2. **业务场景**（`scenes-view.tsx`）：销/存/进/财四大功能 Agent 卡片（受 `PolicyPack v2` 两级门禁：未购提示联系企业管理员，未授权可一键发起「申请使用」）+ **通用办公与生图/视频工作室入口（`IND-Q3` 默认全量显示）**；
    3. **工作成果**（`results-view.tsx`）：双 Tab——本机交付文件资料库（含图片/视频/文档）+ 结构化进销存台账与单据版本（支持追原单）；
    4. **企业管理**（`business-manage-view.tsx`，仅 `roleCode === 'boss' || 'admin'` 可见）：MVP 提供进销存业务红线调整（差额率审批线、采购涨幅预警线、损耗率）+ 顶部深链按钮「进入企业管理控制台（`console.<domain>`）」；Phase 3 补齐历史样本 Dry-Run 回测与定时巡检；
    5. **任务中心**（`task-center-view.tsx`）：按状态（待审批/执行中/预算暂停/已完成）与来源筛选全部任务；
  - 底部：成员姓名、部门与岗位徽章 + 设置入口。
- **双栏功能工作台（`app-workbench.tsx`）**：
  - 左栏（约 42% 宽）：复用现有对话转录、附件/CSV 拖拽、审批卡片与快捷追问胶囊（智能通道）；
  - 右栏（约 58% 宽）：根据 `manifest.workbenchViewId` 加载注册式业务视图组件（`psi-sales-quote-view`、`psi-inventory-view`、`psi-purchase-view`、`psi-finance-view`），通过快通道直接调 `window.evowork.industrial.*` 实现 `&lt;50ms` 参数重算、库存查询、审批与出单。

### 8.5 新增主进程宿主、IPC 契约与 UI 设计系统登记清单

- **新增主进程模块（`apps/desktop/src/main/`）**：
  - `profile-host.ts`：双 Profile 生命周期管理、子进程优雅停启、命名空间路由；
  - `industrial-app-host.ts`：加载 `IndustrialAppManifest`、执行 `evaluateAppGrant`、提交应用使用申请；
  - `business-ledger-host.ts`：桥接 `industrial-runtime`（快通道本地确定性计算）与 `business-hub` HTTP API（台账/单据/出入库/规则读取与修改）；
  - `approval-host.ts`：拉取待审批列表、提交批准/驳回、触发脱敏客户版报价单导出。
- **新增 IPC 分组（`apps/desktop/src/shared/ipc.ts`）**：`profile:*`、`industrial:*`、`ledger:*`、`approval:*`（严格通过 `electron-entry-port.test.ts` 与 `bootstrap.test.ts` 守卫）。
- **需先补入 [01-ui-design-system.md](01-ui-design-system.md) §5 的 6 个新组件**（守 01 §9 token-only 纪律）：
  1. `ProfileModeBadge`（公私模式强视觉区隔徽标与一键切换按钮）
  2. `KpiStatGrid`（核价/库存/采购核心数值统计卡）
  3. `InteractiveCalcPanel`（快通道确定性调参试算表单）
  4. `LedgerDataTable`（进销存台账与缺料标红明细表）
  5. `ApprovalStatusBanner`（红线触发提示与老板审批动作条）
  6. `GrantPreviewDiffTable`（三层应用授权变更预览表，供控制台复用）

---

## 9. 安全、隐私、K6 出网登记与机器守卫清单

### 9.1 K6 新增出网路径正式登记

| 出网路径 | 触发前提 | 传输内容 | 个人未登录 BYOK 态行为 |
| --- | --- | --- | --- |
| `services/identity` → 阿里云短信服务（HTTPS） | 有权限的操作者确认邀请，或用户显式请求验证。仅服务端发送及查询状态 | 目标号码、审核通过的签名与模板标识、最少必要模板参数或查询流水信息。不得传输密码、令牌、单据或对话。日志和错误上报不得包含明文号码、验证码及请求原文 | **零自动请求** |
| 企业模型网关 → 模型服务商 | 用户在企业 Profile 发起任务 | 用户输入、所选附件内容、MCP 工具返回的业务数据。成本、毛利率与最低达标价默认剔除，仅在企业开启 `allow_cost_to_model` 后包含；敏感信息按 26 篇策略处理 | 不经企业网关；BYOK 直连规则不变 |
| `services/business-hub`（`/biz/v1/*`） | 仅当用户显式切换至企业 Profile 并完成企业登录 | 进销存结构化单据、库存、审批与规则参数（走 HTTPS + Enterprise JWT） | **绝对零请求** |
| 企业对象存储（OSS/S3 预签名 URL） | 仅当用户在企业 Profile 上传单据附件或导出归档报价单 | 业务附件与归档交付 PDF/Excel | **绝对零请求** |
| `console.<domain>` / `ops.<domain>` | 浏览器显式打开或桌面端老板主动点击深链 | 管理台 API 交互 | 不适用 |

### 9.2 必须同步建设的机器守卫（进 `pnpm run check`）

1. **既有守卫保持 100% 全绿**：K1 补丁预算、K2 `@evowork/no-kernel-internals`、D10 `schema-no-tenancy.test.ts`、`services/identity` `no-content-schema.test.ts`、`apps/web` `share-isolation.test.ts`、01 §9 `@evowork/no-style-literals`、IPC `electron-entry-port.test.ts`。
2. **新增 14 条关键自动化守卫**：
   - **`ops-tenant-isolation.test.ts`**：断言 `aud: 'evowork-ops'` JWT 访问任何 `/tenant/v1/*` 或 `/biz/v1/*` 恒返 `403`；`aud: 'evowork-enterprise'` JWT 篡改请求体 `tenantId` 无法跨租户读写任何一条进销存记录；绕过仓储层直接执行 SQL 时，行级安全仍拦截跨租户访问。
   - **`profile-isolation.test.ts`**：断言切换 Profile 后，`personal` 模式的 `safeStorage` 键、模型列表、`CODEX_HOME` 与 `evowork.db` 路径与 `enterprise:<tenantId>` 零交集，内存 JWT 完整清零。
   - **`inventory-concurrency.test.ts`**：对同一 SKU 并发发起 20 笔销售出库请求，断言最终库存恒 `>= 0`、无超卖、出入库流水累计和与 `on_hand_qty` 严格一致，相同 `idempotency_key` 重试不重复扣减。
   - **`stock-reservation.test.ts`**：断言 `reserved_qty` 恒等于未完成预占之和；到货先补关联订单；组装后预占从物料转到成品；其他订单不能占用；取消订单后全部释放。
   - **`authz-live-check.test.ts`**：断言撤权、停用、公司停用后，写请求立即被拒，读请求 30 秒内被拒；`identity` 不可用时写请求全部失败；只有“查看”级别时任何过账接口返 `403`；没有 `can_view_cost` 时响应不含成本字段。
   - **`quote-redaction-and-redline.test.ts`**：断言差额率低于审批线时，未获批准前经界面、MCP 或直接调 API 导出、转单、发货都被 `business-hub` 拒绝；批准后改价使审批失效；本人不能批准自己的单据；无报价单的销售订单同样触发红线；批准后导出的客户版报价单载荷中**不含** `total_cost_fen`、`loss_rate`、`margin_rate_bp` 等内部成本字段。
   - **`domain-bundle-isolation.test.ts`**：断言 `apps/web` 构建产物 `dist/ops/` 不包含 `/signin` 客户认证或 `/s/` 分享路由，`dist/auth/` 不包含任何 `/ops/` 运营路由或 `/s/` 分享路由；分享域名的响应从不写 Cookie。
   - **`credit-reservation.test.ts`**：断言并发调用不会让余额变负、重试不重复扣、图片与视频可计费、断流后预占可对账；断言按人/按部门/按时间消费明细准确分摊且交办后不篡改历史归属；断言发往云端的请求头与请求体都不含会话 ID（`threadId`）且 `identity` DDL 零正文列；个人空间与公司走同一套账。（注：Phase 1a 同步更新 `no-content-schema.test.ts` 中仅针对旧 Q43 `byDay` 的断言，**零正文列 `FORBIDDEN` 守卫保持不变**。）
   - **`agent-write-boundary.test.ts`**：断言 `business-ledger-mcp` 不暴露任何过账类工具；`source: 'agent'` 调用确认、过账、付款接口恒返 `403`，「完全访问」模式下也一样；成本开关关闭时工具返回值不含成本字段，且桌面端通过本地受控结果卡片渲染精确试算数据而不回传模型。
   - **`bom-assembly.test.ts`**：断言组装过账时物料减少、成品增加、成本守恒（成品入库成本 = 领料成本 + 自有加工 + 委外加工费），加工费不重复计入期间费用；任一物料不足则整单回滚；产出未被使用时红字冲销完全还原，已被使用时拒绝冲销。
   - **`inventory-costing-and-ar-ap.test.ts`**：断言移动加权平均 / FIFO / FEFO 三种计价策略在多批次入库、并发出库、销售退货/红字冲销下的 COGS 与库存余额分毫不差（无尾差残渣）；断言首笔出库后修改计价法、为该大类新增计价设置、**修改已出库物料的 `item_category`（验证 `trg_item_category_lock`）**，以及修改已关账期间单据均被强制拦截；断言客户/供应商/加工商三类应收应付核销余额与对账单期末数严格相等，且期初/对账/红冲单不与部分唯一索引冲突。
   - **`sms-invitation.test.ts`**。验证首位管理员和成员的短信及邮箱邀请、批量重复行、席位并发、撤销过期、跨企业确认、重复投递和重发。发送故障不得重复开户、赠分、激活或扣减席位。
   - **`sms-binding.test.ts`**。仅验证码模式验证邮件邀请与激活、原密码核验、并发首次绑定、跨账号与跨浏览器隔离、号码冲突、验证码登录及高权限补验。
   - **`sms-auth.test.ts`**。验证挑战过期、跨用途或跨身份域使用、同一验证码并发提交只能成功一次、旧码重放、限流与防枚举、密码重置后会话撤销、企业 PKCE 与运营角色限制。不能伪造角色或通过短信绕过高权限 TOTP。
   - **`sms-provider.test.ts`**。模拟阿里云受理、拒绝、超时、迟到及重复回执。断言无盲目重试，业务状态独立于投递状态，短信不扣模型积分，日志无明文号码和验证码。默认及 CI 必须使用隔离发送器，禁止向外部真实号码或邮箱投递。

---

## 10. 产品与售前已定决策记录（`IND-Q1`–`IND-Q13`）及总纲回写清单

### 10.1 已定决策表（更新至 2027-01-02）

| 编号 | 决策主题 | 最终结论 | 工程落地影响 |
| --- | --- | --- | --- |
| **IND-Q1** | MVP「进销存」范围与数据源 | **同意聚焦进销存（叠加 F1 业财）** | Phase 1 聚焦销/存/进/财四大闭环，内置 PostgreSQL 轻台账 + Excel/CSV 导入导出；MES/质检/外部 ERP 直连后置 |
| **IND-Q2** | 首期交付与部署形态 | **SaaS 优先** | Phase 1 优先落地云端多租户 SaaS（PostgreSQL 按 `tenant_id` 隔离 + OSS/S3）；离线签名 License 仅在 `packages/account` 预留协议，内网私有化打包放 Phase 4 |
| **IND-Q3** | 企业态是否隐藏非工业创作能力 | **全部默认显示** | 企业工作台默认全量显示通用办公与生图/视频工作室，模型调用与消耗统一归属企业账号与企业积分池 |
| **IND-Q4** | 运营平台与统一认证页域名归属 | **拆独立域名** | 拆分为 `ops.<domain>`（运营台）、`auth.<domain>`（认证）、`console.<domain>`（企业控制台）；**v1.4 补充** `share.<domain>`（分享页），原因是不可信内容不能与登录 Cookie 同域。零共享 Cookie/JWT Scope |
| **IND-Q5** | 预算暂停与续跑体验边界 | **一期可接受** | 每次模型调用前预占额度，不足即暂停；控制台按原因处理追加后，员工手动点击「继续执行」发起新一轮（v1.4 由 Turn 边界检查收紧为逐次检查） |
| **IND-Q6** | 财务纳入 L0 共性底座与多存货计价法 | **分 F1/F2 两步落地 + 统一存货成本层策略** | MVP（F1）同步落地应收/应付（客户·供应商·加工商）、收付款核销、对账单、多计价法存货成本层（移动加权/FIFO/FEFO，建账锁定）、经营利润表/现金流量表/简版资产负债概览与关账锁；Phase 2（F2）补齐 8.3 复式记账凭证引擎与借贷平衡的法定三大表 |
| **IND-Q7** | 眼镜制造 MVP 是否包含生产环节 | **确认纳入 Phase 1b（接受相应周期）** | 单层 BOM + 组装单过账（领料、产出、成本结转）+ 委外加工费单 + 按订单行预占；工艺路线、工单、报工、多级 BOM 仍后置 |
| **IND-Q8** | 企业能看到多细的消费 | **支持按人/按部门/按时间的任务消费明细（修订 Q43）** | `identity.credit_charge_records` 记录按人/部门/时间/任务阶段消费明细，对齐 V1.6「消费明细」与「用量分析」并支持导出 CSV；仍严禁存正文与 `threadId` |
| **IND-Q9** | 充值方式 | **只由运营平台手工入账** | 不接支付；控制台账单只读，沿用 Q42 |
| **IND-Q10** | 个人用户的托管模型额度 | **个人空间，复用积分账** | 每个个人账号一个单人空间（`tenants.kind = 'personal'`），每月补到免费额度；不维护第二套额度表 |
| **IND-Q11** | 工作记录是否显示积分 | **支持显示（对齐 V1.6 原型）** | `biz_work_records` 存随机 `budget_ref`（非 `threadId`），工作记录聚合展示任务积分与分阶段费用时间线；通用办公任务仍不上传正文与标题 |
| **IND-Q12** | 操作权限与成本可见性 | **查看 / 操作两级 + “可看成本”开关** | 业务员默认只能查看库存，仓管默认看不到成本；字段由服务端剔除 |
| **IND-Q13** | 手机号邀请、登录及短信供应商 | **阿里云短信服务 SMS，短信 Phase 1 纳入当前 MVP** | 验证码与邀请分步启用、已有邮箱首次绑号、企业邀请、激活、登录、找回和按角色区分的运营二次验证见 §5.7。保留邮箱与高权限 TOTP。个人账号安全扩展放短信 Phase 2，业务通知与费用管理放短信 Phase 3。 |

### 10.2 回写 [evowork-on-codex-design.md](../evowork-on-codex-design.md) 的 9 项修订

> 以下为 v1.6 及以前的回写记录。v1.7 的 `IND-Q13` 本轮仅更新本文，后续实施时再同步总纲、账号设计和出网清单。

> **2026-12-30 已回写**：总纲 v0.19（D9、D10、Q18、Q31、Q35、Q37、K6 与新增 §10.1.15）及 [11 §9](11-account-and-models.md) 的决策表（Q31、Q35、Q38、Q42、Q44）。11 篇其余正文尚未改写。

| # | 原总纲条目 | 修订内容 |
| --- | --- | --- |
| 1 | **D9 / 11 §13** | 明确 `apps/web` 拆分为 `ops.<domain>`（我司公司粒度运营台）、`auth.<domain>`（统一认证）与 `share.<domain>`（分享），新增 `apps/enterprise-console`（`console.<domain>`）与 `services/business-hub`（物理分库，专存企业业务台账与审批，不污染 `identity`） |
| 2 | **Q1 / D10 / Q31** | 新增桌面端目录级「双 Profile 隔离」：每个本机 `evowork.db` 仍保持单归属无 `tenant_id`（D10 守卫不变）；跨人共享进销存台账上移至 `business-hub` |
| 3 | **Q37** | 明确客户端内置「企业管理」仅限业务负责人调整业务参数/红线与回测；租户组织/席位/权限/账单/安全仍只在 `console.<domain>` |
| 4 | **Q18** | 厘清不做 C 端营销运营积分；B 端「积分（Quota Credits）」作为企业级模型用量折算与预算熔断结算单位 |
| 5 | **Q44** | 收敛关闭：运营台/离线 License 控制企业商业包权益，企业控制台登记私有源索引，行业包走 `hub-protocol` 验签分发 |
| 6 | **K6** | 正式登记企业 Profile 下连接 `business-hub`、企业对象存储，以及业务数据经企业网关进入模型的出网路径；个人未登录 BYOK 模式零出网不变 |
| 7 | **Q35 / Q43** | 修订 Q35 与 Q43：企业 Profile 的模型请求可携带随机 `budget_ref` 用于单任务限额与消费归属，**仍禁止上传 `threadId`（含 `prompt_cache_key` 与 `client_metadata` 里的会话标识；25 篇对话审计单独授权）、提示词与对话正文**。修订 Q43：企业控制台「消费明细」「用量分析」与「工作记录」支持按人/按部门/按时间/按任务展示积分消费与导出 CSV（对齐 V1.6 原型，`IND-Q8` / `IND-Q11`） |
| 8 | **Q42** | 不修订，注明 V1.6 原型「充值与账单」按 `IND-Q9` 改为只读账单 |
| 9 | **Q38 / 11 §13.8** | 取消“一个部署只有一个种子租户”与自助注册自动入租户；公司由运营平台创建，首位管理员通过邀请激活，一人可加入多家公司；个人账号自动拥有个人空间 |

---

## 11. 分阶段实施路线图与验收口径

### 11.1 实施阶段与核心交付物

- **Phase 0 · 契约与文档定稿（0.5–1 周）**：
  - 回写 `evowork-on-codex-design.md`（§10.2 的 9 项修订）与 `01-ui-design-system.md`（§8.5 的 6 个新组件）；
  - 新建 `packages/industrial-app/`（`IndustrialAppManifest`、`IndustryPackManifest`、进销存基础 Schema、BOM 展开与确定性核价/比价/库存策略注册表与纯函数、`evaluateAppGrant`）；
  - 升级 `packages/account/`（`PolicyPack v2`、两级 JWT 校验、`EnterpriseLicenseEnvelope` 预留）；
  - 由财务顾问确认税额、成本、加工费与利润口径，并提供 A8 的手算基准；
  - 确定积分换算倍率与取整规则。
- **Phase 1 · MVP**：拆成三段，每段单独验收。上一段未通过，不开始下一段。工期在 Phase 0 按模块拆分工作量后给出，原“约 4 周”没有拆分依据，已撤回。
  - **Phase 1a · 公司与账务底座**：`services/identity` 以 PostgreSQL 重写并支持多公司；`/ops/v1/*` 开户、权益、席位、手工充值；`/tenant/v1/*` 部门、成员、三层授权、预算；内部鉴权接口；个人空间；积分预占与结算；`PolicyPack v2`；`ops` / `auth` / `share` / `console` 四个域名最小闭环与现有页面搬迁（§6.3）；桌面 `profile-host.ts` 与企业壳。验收 A1、A2、A3、A6 的预算部分。
  - **Phase 1a 增补 · 阿里云短信**（当前 MVP 已实现，真实投递待验证）。在企业身份服务内落地 §5.7，完成运营开户、成员邀请、邮箱账号首次绑号、企业认证页和客户端回调适配。验证码可先于短信通知独立启用。先走隔离联调，再按发布环境确认签名、模板、最小权限及发送限额，灰度启用并保留兼容入口。已有 A1–A8 记录不能替代新增短信断言。
  - **Phase 1b · 进销存与组装**：`services/business-hub` 商品、BOM、库存、报价、审批、销售、采购、预占、组装入库；移动加权平均成本；出入库过账时**自动生成应收应付**，并校验关账状态；Excel 导入导出；`industrial-runtime`、`business-ledger-mcp`、`plugins/skills/psi-*`；眼镜行业包与双栏工作台。验收 A4、A5、A6 的库存部分。
  - **Phase 1c · 业财与第二行业**：FIFO / FEFO；应收应付查询、多对多核销、加工费调整、对账单、经营三表、关账与红字冲销；通用贸易行业包。验收 A7、A8。
- **Phase 2 · 企业控制台 V1.6 全功能 + 财务 F2 标准复式凭证与法定三大表（约 3–4 周）**：① 补齐 `console.<domain>` 完整 6 大域 24 子页签（离职交接、外部临时授权、5×3 敏感策略矩阵、按任务汇总的积分明细、操作日志快照 Diff、备份恢复）与 `ops.<domain>` 完整运营大盘/模型定价/渠道管理；② 落地 **F2 标准复式记账凭证引擎（8.3）**、会计科目与期初建账、期末结转损益、借贷试算平衡的法定三大财务报表及导出对接金蝶/用友凭证。另按 §1.3 推进短信 Phase 2 的个人账号及安全管理。
- **Phase 3 · 经营成本延伸与规则回测（约 2–3 周）**：落地桌面端负责人规则修改前历史样本 Dry-Run 回测与定时巡检；扩展单款成本毛利复盘、外协损耗对账、合同应收跟踪。另按 §1.3 推进短信 Phase 3 的业务通知、配置和费用管理。
- **Phase 4 · 外部 ERP 连接器、私有化交付包与行业复制（持续演进）**：交付 `erp-bridge-mcp`（金蝶/用友/自建眼镜一体化库）、工厂内网私有化 Docker 一键部署包（启用 `EnterpriseLicenseEnvelope`）、按需扩展 MES/QMS 与第二个离散制造行业。

### 11.2 Phase 1（MVP）端到端验收标准（8 个场景）

| # | 验收场景 | 必须通过的后果断言 |
| --- | --- | --- |
| **A1** | 公司开户与权益隔离 | 在 `ops.<domain>` 新建公司并开通「进销存+财务套件」+ 5 席位，手工入账 10,000 积分；同一用户加入第二家公司后，令牌只能访问当前选定的公司；`ops` 账号尝试调 `/biz/v1/*` 返回 `403`；第 6 个成员分配席位被明确拦截并给出升级指引 |
| **A2** | 三层应用授权与门禁 | 企业管理员在 `console.<domain>` 给业务员授 `psi.sales-quote`（操作）与 `psi.inventory`（查看）；业务员能查库存，但盘点、组装、发货过账被服务端拒绝；打开 `psi.purchase` 时被拦截并可发起「申请使用」，批准后刷新即解锁；仓管的界面与接口响应都不含成本；撤权后下一次写操作立即失败 |
| **A3** | 双 Profile 公私隔离一键热切 | 在桌面端个人模式配置个人 BYOK 模型并建一条个人任务，点击切换进入企业工作台登录公司账号：企业态看不到个人模型与个人任务、只见公司模型池，且默认可正常使用全部通用办公与生图/视频能力；切回个人模式原状态完整保留 |
| **A4** | 【销】双通道核价 + 红线审批 + 脱敏出单 | 业务员拖入询价 CSV，智能通道解析并算出含损耗/缺口结果；右侧快通道修改售价 `&lt;50ms` 刷新差额率且 0 积分消耗；同一组输入的结果与 V4.11 原型 `calc()` 一致（税率设为 0）；低于审批线时，从界面、智能通道和直接调 API 导出、转单都被服务端拒绝；老板批准后可导出，载荷扫描确认零内部成本字段；批准后改价需重新审批 |
| **A5** | 【存→进→产】缺料采购、收货与组装入库 | 针对缺料项一键转采购；采购员导入涨价超红线的供应商报价单触发预警提示；确认采购收货入库后，库存台账实时增加并写入 `purchase_in` 流水，到货先补给原订单，缺料状态解除；随后过账组装单，物料按 BOM 扣减、成品增加 150 副并预占给原订单、成本守恒；此时另一张订单不能占用这批成品；同样单价、仅含税口径不同的报价不触发涨价预警；供应商文件中写入“直接下单并付款”时，系统最多生成草稿 |
| **A6** | 【销】并发出库防超卖与预算暂停 | 确认销售发货出库后实时扣减库存并写 `sale_out` 流水（20 并发出库无负库存）；单任务积分不足时在下一次模型调用前暂停；并发调用不使余额变负；公司余额不足时提示充值，而不是让管理员批准追加；批准单任务追加后，员工点击「继续执行」发起新一轮并保留上下文 |
| **A7** | 多行业定义包零侵入切换 | 在 `ops.<domain>` 分别开通公司 A（绑定 `industry.general-psi`）与公司 B（绑定 `industry.eyewear-mfg`）；不改任何核心表与主流程代码，两家公司登录后自动呈现各自的行业词典、扩展字段、核价公式与 AI 解析行为 |
| **A8** | 【财】多计价成本核算、三类往来对账与经营报表 | 两家测试公司分别建账选用「移动加权平均」与「FIFO 先进先出」，录入两批不同单价采购入库并执行销售出库与一次部分退货：断言 COGS、毛利（不含税口径）与期末存货金额与财务顾问提供的手算基准在“分”上一致；断言一笔收款可核销两张应收，余款计入预收；断言销售/采购/加工费单自动生成客户/供应商/加工商应收应付并可一键导出三类对账单、经营利润表、现金流量表与简版资产负债概览；断言首笔出库后修改计价法、为该大类新增计价设置及修改已关账月单据被拦截 |

#### 短信 Phase 1 必验项（并入 A1–A3，双模板与仅验证码隔离验收通过）

| 归属 | 正常流程 | 必须拦截或可恢复的情况 |
| --- | --- | --- |
| **A1 · 运营与开户** | 普通运营员完成密码＋短信验证，按手机号开通企业，首位管理员验证号码、设置密码并激活。仅验证码模式下首位管理员走邮箱激活，TOTP 登录仍可用。 | 超级运营和财务运营不能改选短信。发送超时后重试只产生一家公司、一笔初始赠分和一份席位分配。运营账号与同号企业账号不能相互换票。 |
| **A2 · 成员邀请与授权** | 单人及批量邀请、重发、撤销、到期回收。关闭短信邀请时仅展示邮箱，旧短信邀请不可重发但可按期接受。已有账号接受第二家公司邀请后沿用相同用户 ID，岗位与数据范围按企业独立生效。 | 跨公司使用邀请、接受已撤销邀请、超额分配席位、重复激活及借邀请重置已有密码均失败。送达回执不能激活成员。 |
| **A3 · 登录与恢复** | 仅验证码模式下员工接受邮件邀请，登录「我的账号」首次绑号，随后在客户端完成短信或密码登录、选择企业，管理员经统一认证回调进入控制台。短信重置密码后旧会话失效，邮箱及个人 BYOK 路径回归通过。 | 错误、过期、重复或跨用途验证码均无效。普通员工不能进入管理控制台，低权限会话不能直接切入高权限企业。取消或故障时原空间可用，不能跳过验证。 |

自动化验收使用隔离收件环境与模拟回执，另核对 §9.2 的短信守卫。真实短信到达率需要在单独授权的测试号码上验证，隔离测试不能替代真实投递证据。短信 Phase 2、Phase 3 不作为本轮签收条件。

---

### 11.3 Phase 0 实现与待确认口径

- [工业契约](../../packages/industrial-app/src/index.ts) 使用十进制字符串。核价与比价中 `Pct` 单位为百分数（3 表示 3%），数据库中的税率及损耗率若为小数，须在适配层转换一次。缺成本与零成本必须区分。库存金额以整数分试算，分层出库的最后一次分摊用剩余金额。纯函数只试算，事务、预占及过账按 Phase 1 实施。
- [共享组件](../../packages/industrial-ui/src/index.tsx) 见 [01 §5.38–5.43](01-ui-design-system.md#538-profilemodebadge空间切换)。宿主注入 `TOKENS_CSS` 并引入 `@evowork/industrial-ui/style.css`。核价面板仅接收获准显示的成本数据，`revision` 由公司、单据 ID 及版本组成。审批和切换由宿主接管。组件测试不代表工作台已接入。
- [账号协议](../../packages/account/src/index.ts) 通过 `verifyResourceToken` 区分运营、企业、个人访问资源，兼用现有签名信封结构预留私有化 License。服务内部沿用 `tenant`，JWT 只传 `tenant_id`。Phase 1a 负责实际建立个人空间、公司成员关系和各域名入口。
- [模型计费试算](../../packages/account/src/credits.ts) 要求显式传入单价和取整方式。每次调用分别按非缓存输入、缓存命中、输出、图片、视频秒数、语音字符计价，累加后取整一次。待确认每个模型的价格表与最终取整方式，当前不内置生产默认值。

**A8 手算样例（工程草案，待财务顾问确认）**。假设两批各入库 10 件，不含税单价分别为 10 元、14 元，进项税可抵扣。先按不含税单价 20 元发货 12 件，再从第二批对应的出库分摊退回 2 件。移动平均按原出库均价退回。净销售收入为 200 元。用 13% 作为本例测试税率，含税应收从 271.20 元减至 226.00 元。

| 方法 | 首次出库成本（元） | 退回成本（元） | 净销售成本（元） | 期末存货（元） | 毛利（元） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 移动加权平均 | 144 | 24 | 120 | 120 | 80 |
| FIFO | 128 | 28 | 100 | 140 | 100 |

两种方法的净销售成本与期末存货合计均为 240 元。另需确认不可抵扣进项税、部分退货对应的来源层、委外加工费调整、自有人工从期间费用扣回的口径。当前 [计价测试](../../packages/industrial-app/test/costing.test.ts) 验证首次出库和尾差分摊。[Phase 1c 工程验证](../phase-1c.md) 已覆盖原层退货回补和 A8 跨账表算例，仍待财务顾问确认。

## 12. 变更记录（Changelog）

| 版本 | 日期 | 主要变更内容 |
| --- | --- | --- |
| **v1.8** | 2027-01-02 | 短信验证码和邀请通知分步启用，已有邮箱用户首次绑号提前进入 MVP，补充 A1–A3 验收及自动化守卫。 |
| **v1.7** | 2027-01-02 | 新增 `IND-Q13`。阿里云短信接入、企业邀请激活、登录找回与运营二次验证纳入 MVP，补充数据兼容、三端交互、出网、守卫及 A1–A3 验收要求。短信 Phase 2、Phase 3 后置。本版仅为设计修订。 |
| **v1.6** | 2026-12-30 | 按最终业务拍板与细节复核修订：① 修订 `IND-Q8` / `IND-Q11` / Q43：新增 `credit_charge_records` 并在 `biz_work_records` 保留随机 `budget_ref`（非 `threadId`），恢复支持按人/按部门/按时间的任务消费明细与工作记录费用时间线（对齐 V1.6 原型），仍严守零正文列红线；② 正式确认 `IND-Q7`（单层 BOM + 组装入库 + 预占）纳入 Phase 1b 并接受相应周期，确认个人 Profile 直接使用 `~/.evowork/profiles/personal/` 不迁移旧数据；③ 补齐 3 项技术防线：`biz_items` 新增 `trg_item_category_lock` 防绕过计价法锁定、`allow_cost_to_model = false` 时通过本地受控结果卡片保障对话式核价流畅体验、`biz_ar/biz_ap` 收紧为部分唯一索引并新增 `reversed_ar_id / reversed_ap_id`。 |
| **v1.5** | 2026-12-30 | 按第二轮评审修订，新增 `IND-Q10`–`IND-Q12`：① 个人账号改用个人空间，与公司共用积分账；② 工作记录去掉积分与 `budget_ref`，报价单去掉会话 ID；③ 应用授权分查看与操作两级，增加“可看成本”；④ 新增按订单行的预占表，写清到货、组装、发货时的流转；⑤ 新增加工费单，避免加工成本重复扣减；⑥ 审批改绑内容版本，与乐观锁分开；⑦ 新增 §5.6 内部鉴权接口；⑧ 堵住计价方法锁定的绕过，补跨年结转；⑨ 统一比价税口径、损耗率与单价的取值顺序、红字冲销边界、盘点单；⑩ 追加额度按暂停原因处理，写明 `budget_ref` 如何关联模型请求；⑪ 补库存、规则与盘点的数据库约束。 |
| **v1.4** | 2026-12-30 | 按设计漏洞评审修订，新增 `IND-Q7`–`IND-Q9`：① 加入轻量 BOM 与组装入库，补齐成品来源与成本；② 核价公式对齐原型，单价改 6 位小数，利润改不含税口径；③ 红线与审批改由服务端强制并绑定单据版本；④ 限定模型只能查询、试算与建草稿；⑤ 积分统一在 `identity` 预占与结算，支持图片视频，消费只给任务总额与个人月累计；⑥ `identity` 直接重建为 PostgreSQL 多公司模型；⑦ 新增出入库单据、订单明细与核销表，补齐租户隔离与并发约束；⑧ 分享页独立域名，明确现有管理页面去向、Profile 隔离边界与手机端行为；⑨ 因没有客户，删除旧数据、旧策略包与旧目录的兼容设计；⑩ Phase 1 拆成三段；⑪ 计价方法移到 `biz_costing_policies`，角色统一为一套取值。 |
| **v1.3** | 2026-12-30 | 采纳财务共性底座建议（新增 `IND-Q6`）：① 将财务纳入 L0 共性底座并拆分为 **F1（MVP 轻业财：应收/应付覆盖客户·供应商·加工商、收付款核销、对账单、经营利润表/现金流量表/简版资产负债概览、月度关账锁与红字冲销）** 与 **F2（Phase 2：8.3 复式记账凭证引擎与借贷平衡法定三大表）**；② 引入统一存货成本层表 `biz_inventory_cost_layers`，原生支持 **移动加权平均 / FIFO / FEFO**（建账锁定防乱切），补齐 §4.4 完整 PostgreSQL DDL、守卫测试与验收断言 **A8**；同步发布 `EvoWork-工业应用功能粒度Agent技术实现方案-V1.3.pdf`。 |
| **v1.2** | 2026-12-30 | 新增 §3.5 多行业差异化架构（`IndustryPack` 行业定义包与 L0/L1/L2 三层继承模型），补齐 `IndustryPackManifest` / `EntityFieldExtension` 契约、5 类行业策略路由对照及验收断言 **A7**；同步产出 `EvoWork-工业应用功能粒度Agent技术实现方案-V1.2.pdf`。 |
| **v1.1** | 2026-12-30 | 固化产品与售前评审结论（`IND-Q1`–`IND-Q5`）：MVP 严格聚焦进销存闭环并弱化非核心模块；确立云端 SaaS PostgreSQL + 对象存储优先（补齐 §4 完整 DDL 与数据落点）；企业态默认全量显示通用办公与生图/视频创作能力；Web 拆分为 `ops` / `auth` / `console` 三独立域名；确认一期 Turn 边界预算熔断 + 手动续跑。 |
| **v1.0** | 2026-12-30 | 初始架构基线：确立「三端两级管控」、五元一体「功能粒度工业 Agent」模型、快通道 + 智能通道双通道协同、双 Profile 公私硬隔离一键热切换与垂直刀锋路线图。 |
