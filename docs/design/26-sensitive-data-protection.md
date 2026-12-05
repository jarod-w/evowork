# 26 · 敏感信息保护：发送前仿真，返回后还原

| 项 | 内容 |
| --- | --- |
| 版本 | **v1.0（2026-12-05，SD-Q1–SD-Q15 全部确认，S0–S3 首版已实现并验证）** |
| 对应需求 | [功能规格 A8.2](../agent-platform-feature-spec.md)（P0）、B3.3 敏感信息规则库；现状 ❌（同文件 A8 现状段：「没有敏感信息检测、脱敏、令牌化与输出过滤」） |
| 关联 | 总纲 D12 / K4 / K6 / D9 / D11 / Q14 / Q43 / R11；[11 §7 签名策略包](11-account-and-models.md)、[11 §13.3 本机网关常驻](11-account-and-models.md)；[25 对话内容审计](25-conversation-audit.md)；[10 安全与权限](10-security-permissions-ux.md) |
| 总纲回写 | **已回写（2026-12-05，总纲 v0.16）**：新增 **D12** 与 **§10.1.11（SD-Q1–SD-Q15）**，登记 K6 内存流转边界与不覆盖出网路径 |

---

## 0. 一句话

**管理员在 WEB 管理端配置「什么算敏感、命中后怎么办」并在浏览器内试跑；云端入口在把请求发往第三方模型厂商之前，把命中的值换成同类型、同格式、能通过同样校验的仿真值，并在模型返回的 SSE 流里把仿真值换回原值。本机网关与签名策略包预留方案 A（本机网关执行）接口，本期不启用本机执行。**

内核、对话区、工具执行、本机文件看到的始终是原值；从云端/企业网关离开、到达外部模型厂商的只有仿真值。对外安全口径：**云端强制仿真与拦截（需配合策略包禁用自定义模型实现全流量覆盖）**（SD-Q14）。

---

## 1. 目标与非目标

### 1.1 目标

| # | 目标 | 验收含义 |
| --- | --- | --- |
| G1 | **发往模型厂商前替换** | 经云端/企业入口发往外部模型厂商的 `/v1/responses` 请求体中，不出现任何已命中的原值；内存中处理，不落盘 |
| G2 | **用户无感且可知** | 对话区、产物、工具参数、写入磁盘的文件中都是原值；任务过程块展示「已对 N 处敏感信息仿真后发送」，员工不可自行豁免 |
| G3 | **管理员可配、可试跑、可看聚合统计** | 类型、动作、保留属性、自定义词典 / 正则、例外名单、拦截含图片请求开关；规则加密存于 `identity`；浏览器内纯前端试跑；管理端查看按类型与策略版本的周期聚合计数 |
| G4 | **可观测但不泄露** | 日志、统计、响应头只含计数和类型，不含原值、仿真值、映射关系、人员或按天时间线（Q14 / Q43） |
| G5 | **多轮一致与 prompt cache 稳定** | 同一任务内同一原值每轮得到同一仿真值，包括云端多实例调度与重启之后；不持久化映射表 |
| G6 | **平滑演进到本机执行** | 检测/仿真/还原核心抽为共享纯函数库，策略包与本机网关预留方案 A 接口，未来启用本机执行不重写核心引擎 |

### 1.2 非目标（首版）

- **本机网关执行（方案 A）**：首版只预留接口，不支持本机端执行；未登录个人用户首版不提供（SD-Q1 / SD-Q2）。
- **本机 NER（人名 / 地址 / 机构名）与国际证件**：首版只做中国大陆规则 + 校验位 + 自定义词典；国际证件与 NER 后续按插件扩展（SD-Q3）。
- **业务数值（金额、日期）**：不在敏感类型范围内（SD-Q5）。
- **图片内容 OCR 检测与仿真**：首版不扫描图片像素，仅提供租户级开关「启用保护时拦截含图片请求」（SD-Q12）。
- **模型局部改写的部分还原**（如「尾号 2184」）：首版只还原完整值及分隔符变体（SD-Q15）。
- **输出合规过滤（A8.3）、数据分级随会话传播（A8.5）**。
- **`/v1/responses` 以外的出网路径**：生图提示词留待 v1.1；语音转写、分享上传不在本需求范围内（SD-Q13）。

---

## 2. 术语

| 词 | 含义 |
| --- | --- |
| **原值** | 用户内容中被识别为敏感的那段文本，如 `13812345678` |
| **仿真值** | 替换原值的值：同类型、同格式、通过同样的校验位，如 `13955062184`。本文不用「令牌化」，因为令牌通常指 `[PHONE_1]` 这类占位符，那是另一种动作（§6.4） |
| **命中** | 一次检测结果：`{type, start, end, original}` |
| **映射** | 一次请求内 `仿真值 → 原值` 的反查表，**只在内存中、只活一个请求** |
| **检测器** | 某一类型的识别逻辑：正则 + 校验 + 上下文词 |
| **执行模式** | `cloud`（方案 C，首版实现）或 `local`（方案 A，预留接口） |

---

## 3. 落在哪一层（方案 C 云端执行 + 方案 A 预留）

### 3.1 当前真实请求链路（对着代码核对）

按仓库现有实现，三种上游（11 §3.1）的 `/v1/responses` 路径如下：

| 上游 | 实际链路 | 代码落点 | 方案 C 能否覆盖 |
| --- | --- | --- | --- |
| **B · 云端托管** | 内核 → 本机网关 (`forwardHosted`) → **`services/identity` (`POST /v1/responses`)** → 托管上游模型（或开启审计时转给受信 `services/gateway`） | `apps/desktop/src/main/account.ts:412` → `services/gateway/src/forward.ts:53` → `services/identity/src/http.ts:481,505` | **✓ 完全覆盖** |
| **C · 企业私有** | 内核 → 本机网关 (`forwardHosted`) → 企业机房的 `identity` 或企业终端 `services/gateway` → 模型厂商 | `apps/desktop/src/main/model-access.ts:370` → 企业 `identity` / `services/gateway/src/server.ts:266` | **✓ 完全覆盖** |
| **A · 本机 BYOK** | 内核 → 本机网关 (`runPipeline`) → 用户填的厂商 endpoint | `services/gateway/src/server.ts:525` | **✗ 物理不经过云端**（见 §3.4） |

### 3.2 为什么先落在云端入口（SD-Q1 = C）

1. **防员工绕过、生效即时**：策略保存在服务端并直接在云端执行，管理员修改规则对下一个请求立即生效，员工无法通过篡改本机客户端文件绕过保护（SD-Q14）。
2. **自定义词典不落终端**：客户名单、项目代号等自定义词典加密存于 `identity`，仅在云端内存解密使用，不必分发到每台员工设备（SD-Q8）。
3. **本机网关与桌面端改动收敛**：内核、对话区、工具执行仍完全无感；本机网关 `forwardHosted` 保持字节直通，只透传一条非内容汇总响应头（§11）。
4. **不碰内核**：K1 无补丁，K2 不受影响。

### 3.3 云端具体挂点（防重复仿真，SD-Q9 = A）

云端实际存在两处 `/v1/responses` 处理器，**共用同一套 `packages/sensitive` 引擎接口 `SensitiveStage`**：

1. **无审计托管路径：`services/identity` 的 `proxyResponses`（`services/identity/src/http.ts:505`）**
   - 所有托管默认模型必经此处；同进程内直接读取租户已发布的敏感策略、已验签的 `actor.tenant` / `actor.sub` 和主密钥，无跨服务拉取开销。
   - 请求发往上游前调用 `stage.maskRequest(raw, ctx)`；上游返回时在 `relayUpstream`（`services/identity/src/http.ts:47`）中逐帧解析 SSE、调用 `stage.restoreEvent` 后再写回下游，同时沿用现有边转发边提取 `response.completed` 用量的逻辑。
2. **开启企业对话审计（25 篇）或独立企业终端网关：`services/gateway`（`services/gateway/src/server.ts:266`）**
   - 当租户启用 `auditGateway` 时（`services/identity/src/http.ts:539`），**`identity` 不做仿真，原样将请求转交受信 `auditGateway`**，由 `auditGateway` 执行**「先审计、再仿真；先还原、再审计模型输出」**（SD-Q9 = A）：
     - 请求方向：先记录 `model.started`（原值上下文） → 执行 `stage.maskRequest` → 将仿真请求发往外部模型厂商；
     - 响应方向：上游 SSE（仿真值） → 先执行 `stage.restoreEvents` 还原为原值 → 写入审计流（`auditSegments` + `audit.before(event)`，记录 `model.output` 原值） → 推送给下游。
   - 这样企业审计库全链路（`user.submitted`、`model.started`、`model.output`、`reply.finalized`）**全部保持原值一致**，且发往第三方模型厂商的仍是仿真值，全程只执行一次仿真，绝不双重仿真。
   - 独立企业私有 `services/gateway` 部署（不经 `identity/v1/responses`）走同一 `SensitiveStage` 挂点，通过 `GET /v1/internal/sensitive-policy?tenant=<id>`（§9.2）拉取规则。

### 3.4 与 SD-Q2 的衔接：BYOK 提示联动（SD-Q2 补充 = A）

方案 C 在云端执行，本机 BYOK（上游 A）直连厂商、物理不经云端（按 Q34 / 11 §13.3 也不允许把用户 BYOK 密钥或流量拉上云）。落地策略：

- 管理员在 WEB 启用敏感信息保护时，若当前策略包仍允许自定义模型（`models.allowCustom = true`），管理端展示强提示并提供**「前往策略包禁用自定义模型」**一键入口；**不自动静默改写**策略包，避免灰度测试期误锁全员 BYOK。
- 若管理员保持 `allowCustom = true`，管理端与桌面端设置页均如实标注：「自定义模型直连厂商，在云端执行模式下不受敏感信息保护覆盖；需禁用自定义模型或待本机执行模式（方案 A）支持。」
- 未登录个人用户首版不提供（保持 Q30 零出网）。

### 3.5 为方案 A（本机网关执行）预留的接口

本期不实现本机执行逻辑，但在三处保留干净的扩展点，确保未来实现方案 A 时不重写核心代码：

| 预留位置 | 预留内容 | 首版（方案 C）行为 | 未来方案 A 行为 |
| --- | --- | --- | --- |
| **`packages/sensitive`** | 抽离 `SensitiveKeyProvider`（密钥派生源）和 `SensitivePolicyProvider`（策略加载源）两个接口，核心引擎不依赖服务端或浏览器 API | 云端传入服务端 `KeyProvider` + `identity` 策略源；WEB 传入浏览器试跑临时密钥 | 本机网关传入 `safeStorage` 设备 `KeyProvider` + 本机策略文件源 |
| **`packages/account/src/policy-pack.ts`** | `PolicyPackPayload` 预留可选字段 `sensitive?: SensitivePolicyPackField`（含 `executionMode: 'cloud' \| 'local'`） | 方案 C 下仅携带只读元信息摘要 `{ enabled, executionMode: 'cloud', policyVersion }` 供桌面端展示状态，不下发词典明文；解析器已兼容缺省与严格校验 | `executionMode: 'local'` 时携带完整规则与加密/签名词典，宿主验签后落地 `~/.evowork/sensitive-policy.json` |
| **`services/gateway/src/server.ts`** | `ServerOptions` 预留可选字段 `sensitive?: SensitiveStage` | 云端/企业网关模式可注入；本机网关启动时传 `undefined`（不启用，`forwardHosted` 保持字节直通） | 本机网关启动时注入实例，在路由分叉前遮蔽，在 `runPipeline` 和 `pipeForward`（升级为 SSE 帧解析）后还原 |

---

## 4. 总体架构

```mermaid
flowchart LR
    subgraph Admin["WEB 管理端（apps/web）"]
        W["数据保护页<br/>配置 · 聚合统计 · 浏览器内纯前端试跑"]
    end

    subgraph Cloud["云端 / 企业内网（首版执行点：方案 C）"]
        I["identity<br/>加密存策略/词典 · 聚合计数 · 验签配额"]
        subgraph Exec["云端执行层（packages/sensitive）"]
            M["仿真 mask"]
            U["流式还原 restore"]
        end
        G2["受信企业网关（审计开启时：<br/>先审计再仿真 / 先还原再审计）"]
    end

    subgraph Device["本机（方案 A 预留接口）"]
        K["内核<br/>历史中始终是原值"]
        LG["本机网关（D11）<br/>托管流量字节直通 · 透传汇总头<br/>预留 SensitiveStage"]
        UI["桌面宿主 / UI<br/>设置页状态 + 过程块计数"]
    end

    P["第三方模型厂商"]

    W -- "规则 CRUD / 聚合统计（无试跑正文）" --> I
    K -- "Responses 请求（原值）" --> LG
    LG -- "TLS + Access JWT" --> I
    I --> M
    M -- "仿真值（非审计路径）" --> P
    I -- "原值（审计路径）" --> G2
    G2 -- "仿真值" --> P
    P -- "SSE（仿真值）" --> U
    P -- "SSE（仿真值）" --> G2
    U -- "SSE（原值）+ 汇总头" --> LG
    G2 -- "SSE（原值）+ 汇总头" --> LG
    LG -- "SSE（原值）" --> K
    LG -. "IPC（仅类型与个数）" .-> UI
```

### 4.1 组件与落点

| 组件 | 落点 | 职责 | 状态 |
| --- | --- | --- | --- |
| **检测与仿真库** | **新增 `packages/sensitive`** | 检测器、校验算法、同格式仿真生成器、请求遮蔽（mask）、流式还原（restore）、策略校验与正则安全检查。**无网络、无存储**，纯函数。被 `services/identity`、`services/gateway`、`apps/web` 三处共用 | 本期实现 |
| **云端策略、统计与执行** | `services/identity` | 新增加密策略表与周期聚合计数表；管理端 CRUD / 统计 API；内部策略查询接口；`proxyResponses` / `relayUpstream` 挂载 `SensitiveStage`；管理动作审计 | 本期实现 |
| **网关统一执行钩子** | `services/gateway/src/sensitive-stage.ts`（新） + `server.ts` + `forward.ts` | `ServerOptions.sensitive` 接口与事件流还原适配（配合 `audit` 实现先审计再仿真/先还原再审计）；`forwardHosted` 透传 `x-evowork-sensitive-summary` 汇总头并通过 IPC 上报本机宿主 | 本期实现接口、云端挂载与汇总头透传；本机执行不启用 |
| **策略包预留字段** | `packages/account/src/policy-pack.ts` | `PolicyPackPayload` 增加可缺省的 `sensitive` 字段（含 `executionMode`） | 本期实现摘要与 schema 预留 |
| **管理界面** | `apps/web/src/screens/admin-data-protection.tsx`（新） | 规则配置、BYOK 联动提示、含图片拦截开关、浏览器内纯前端试跑、周期聚合统计 | 本期实现 |
| **桌面端** | `apps/desktop` | 设置页只读展示保护状态与覆盖范围说明；接收本机网关 IPC 汇总计数并在任务过程块展示「已对 N 处敏感信息仿真后发送」；拦截文案复用 `invalid_prompt` 展示 | 本期实现 |

新目录 `packages/sensitive` 需配 `README.md`，并登记进 `CLAUDE.md` §3 目录表。

---

## 5. 检测

### 5.1 首版内置类型与默认动作（SD-Q3 / SD-Q5 已确认）

首版只覆盖中国大陆常见敏感类型 + 凭据 + 自定义词典 / 正则。**首版不做本机 NER**（重点人名、客户名、项目代号通过自定义词典录入）；**金额、日期不纳入检测范围**；新加坡 / 日本 / 韩国等国际证件作为可插拔检测器留待后续版本。

| 类型 id | 名称 | 识别方法 | 校验 | 默认动作 |
| --- | --- | --- | --- | --- |
| `cn_mobile` | 手机号（中国大陆） | `1[3-9]\d{9}`，两侧非数字 | 号段表 | **仿真** |
| `cn_landline` | 固定电话 | 区号 + 7–8 位，支持 `-` / 空格 | 区号表 | **仿真** |
| `cn_id_card` | 居民身份证 | 18 位（含末位 X） | GB 11643 校验位 + 出生日期合法 + 地区码存在 | **仿真** |
| `bank_card` | 银行卡号 | 16–19 位，允许每 4 位分隔 | Luhn + BIN 前缀表 | **仿真** |
| `email` | 电子邮箱 | RFC 5322 子集 | 域名有 TLD | **仿真** |
| `cn_uscc` | 统一社会信用代码 | 18 位 | GB 32100 校验位 | **仿真** |
| `passport` | 护照 / 港澳台通行证 | 格式 + **必须有上下文词** | 无校验位，靠上下文 | **仿真** |
| `cn_plate` | 车牌号 | 省份简称 + 字母 + 5–6 位 | 格式 | **仿真** |
| `ip_address` | IP 地址 | IPv4 / IPv6 | 合法性；私有段与公网段分开计 | **仅记录** |
| `secret` | 凭据 / 密钥 | 已知前缀（`sk-`、`AKIA`、`ghp_`、PEM 私钥头、JWT 三段式等） | 长度 + 字符集 + 熵 | **拦截**（按 §8 分流） |
| `custom_dict` | 自定义词典 | 管理员录入词条（重点人名、客户名、项目代号），Aho-Corasick | 精确匹配，可选大小写不敏感 | 指定别名或占位符 |
| `custom_regex` | 自定义正则 | 管理员录入 | 受限语法白名单（§9.3） | 管理员指定 |

### 5.2 降低误报

- **校验位优先**：有校验位的类型只认校验通过的串；随机 18 位数字通过 GB 11643 的概率约 1/11，叠加出生日期与地区码后误报率极低。
- **上下文词**：无校验位的类型（护照等）必须在前后 N 个字符内出现上下文词（「护照」「Passport No」）才算命中。
- **例外名单**：管理员可登记不需要保护的值（公司客服热线、对外公开邮箱）。
- **重叠裁决**：自定义词典 > 有校验位的类型 > 纯正则；同级取更长者。

### 5.3 扫描范围（Responses 请求的哪些字段）

| 位置 | 是否扫描 | 说明 |
| --- | --- | --- |
| `instructions` | 扫描 | 系统底稿，开销小，统一扫 |
| `message.content[].input_text / output_text` | 扫描 | 用户输入、AGENTS.md、记忆摘要、上一轮回答（内核里已是原值） |
| `function_call.arguments` | 扫描（**按 JSON 解析后扫字符串值**，再序列化） | 直接在字节上替换会破坏转义 |
| `function_call_output.output` | 扫描（字符串或内容块数组里的文本） | 文件内容、命令输出、MCP 结果 —— 这是敏感数据最主要的来源 |
| `reasoning.summary / content` 文本 | 扫描 | 上一轮的思维链摘要 |
| `agent_message` 的 `input_text` | 扫描 | 多代理消息 |
| `input_image` | 不扫描像素；受 `blockImages` 开关控制 | 默认放行；开启 `blockImages` 时，若本轮请求含 `input_image` 直接按 §8 返回 `invalid_prompt`（SD-Q12 = A） |
| `input_audio`、`reasoning.encrypted_content`、`agent_message.encrypted_content` | 不扫描 | 不透明或非首版范围 |
| `tools`（工具定义） | 不扫描 | 工具 schema，非用户内容 |
| `client_metadata`、`prompt_cache_key` | 不扫描、不改写 | 审计回执（25）和缓存键 |

### 5.4 性能与多租户缓存

内核每轮重发完整历史，长任务的输入可达数十万字符。云端同时服务多租户，性能策略如下：

- **规则编译缓存**：按 `(tenantId, policyVersion)` 在内存中缓存编译好的 Aho-Corasick 自动机与正则集，规则不变时零重编译开销。
- **条目级扫描缓存**：按 `(tenantId, policyVersion, sha256(item))` 缓存命中的相对偏移与类型（有界 LRU，仅存内存、不存原值文本、不落盘；短 TTL 如 10 分钟）。历史条目不变时，第二轮起只扫新增条目。
- 目标：20 万字符冷扫描 < 50 ms，热路径（只扫新增）< 5 ms。验收时实测。

---

## 6. 仿真（SD-Q1 / SD-Q4 已确认）

### 6.1 原则

1. **同型**：手机号换成手机号，身份证换成身份证。
2. **同形**：长度、分隔符风格、大小写与原值一致。
3. **能通过同样的校验**：身份证校验位、Luhn、GB 32100 都要重算。否则模型会说「这个身份证号校验位不对」或主动「纠正」它，导致还原失败。
4. **不撞车**：仿真值不能等于本请求内的任何原值，也不能是本请求里已经出现过的其他字符串。
5. **确定性**：同一任务内同一原值永远得到同一仿真值（G5）。

### 6.2 确定性，且不保存映射表

```
K_session = KeyProvider.deriveSessionKey(ctx)
seed      = HMAC-SHA256(K_session, type ‖ normalize(原值))
仿真值    = Generator_type(seed, attempt)      // 撞车时 attempt + 1
```

两种执行模式只换 `KeyProvider`，算法完全一致：

| 模式 | `K_session` 派生方式 | 说明 |
| --- | --- | --- |
| **方案 C · 云端（首版）** | `HKDF(cloudMasterKey, salt = "evowork-sensitive-v1", info = tenant ‖ "\|" ‖ sub ‖ "\|" ‖ sessionKey)` | `cloudMasterKey` 来自 `EVOWORK_SENSITIVE_MASTER_KEY`（32 字节 hex，未单设时由 `EVOWORK_IDENTITY_MASTER_KEY` 经 HKDF 域分离派生）。云端多实例共用同一主密钥，**横向扩容或重启后仿真值完全一致**。不同租户、不同用户、不同任务之间完全隔离，外部模型厂商无法跨任务关联 |
| **方案 A · 本机（预留）** | `HKDF(deviceKey, salt = "evowork-sensitive-v1", info = sessionKey)` | `deviceKey` 首次启用时随机生成，经 `safeStorage` 加密保存 |

- **`sessionKey` 来源**：取请求的 `prompt_cache_key`。内核用会话 id 作缓存键，子代理（`SessionSource::Internal`）用 `{source}:{parent_thread_id}`（`codex/codex-rs/core/src/client.rs:561-573`），所以同一任务及其子代理共用同一把 `K_session`。若某个请求未携带 `prompt_cache_key`，退回请求级随机 UUID 并记录 `sensitiveSessionEphemeral`（不影响单次请求的正确性，仅失去跨轮 cache 亲和）。
- **无持久化映射表**：每个请求都从原值重新遮蔽（内核历史里永远是原值），反查表在遮蔽时顺手建在内存里，HTTP 请求结束立即丢弃。**云端数据库和本机磁盘上都不存在任何「原值 ↔ 仿真值」表**。
- **密钥轮换**：轮换 `EVOWORK_SENSITIVE_MASTER_KEY` 时，在途流不受影响（已建好内存反查表），下一轮仅发生一次 prompt cache miss，功能正确性零影响。
- **撞车**：号码类空间极大，撞车概率可忽略；池子较小的类型撞车时按 `seed` 排序裁决并 `attempt + 1`。

### 6.3 各类型生成器与默认保留属性（SD-Q4 已确认）

| 类型 | 生成方式 | 默认保留的属性 | 可选开启的属性（默认关闭） |
| --- | --- | --- | --- |
| 手机号 | 号段 + 随机 8 位 | **号段（运营商）** | — |
| 身份证 | 真实码表地区码 + 合法出生日期 + 顺序码 + 重算校验位 | **性别（顺序码奇偶）** | **省份**、**出生年**（管理员可按需开启） |
| 银行卡 | BIN + 随机位 + 重算 Luhn | **发卡行（BIN）** | — |
| 邮箱 | 本地部分随机（保留长度区间）；域名按规则 | **公共邮箱域名**（qq.com / 163.com 等保留；企业域名替换为仿真域名） | — |
| 统一社会信用代码 | 登记机关码 + 随机 + 重算校验位 | 登记管理部门类别 | — |
| 车牌 | 省份简称 + 字母 + 随机位 | 省份 | — |
| 凭据（若管理员改为仿真） | 保留前缀（`sk-`），其余按原字符集等长随机 | 前缀 | — |
| 自定义词典 | 管理员指定别名（如「星辰项目 → 北极项目」）；未指定则用占位符 `〔敏感词1〕` | — | — |
| 自定义正则 | 字符类保形替换（数字→数字、大写→大写、小写→小写，保留分隔符与固定字面量） | 固定前缀/分隔符 | — |

### 6.4 其他动作

| 动作 | 示例 | 可还原 | 适用 |
| --- | --- | --- | --- |
| **仿真**（默认） | `13812345678 → 13955062184` | ✓ | 大多数内置类型 |
| **占位符** | `13812345678 → 〔手机号1〕` | ✓ | 自定义词典（未配别名时）；希望模型明确知道此处已脱敏 |
| **部分打码** | `13812345678 → 138****5678` | ✗ | 不希望模型拿到可用形态；历史/工具输出中拦截类降级（§8） |
| **拦截** | 整轮不发送，返回 `invalid_prompt` | — | 凭据、绝密词条（§8） |
| **仅记录** | 原样发送，计数 +1 | — | 观察期、IP 地址等低敏类型 |

---

## 7. 还原

### 7.1 反查表

每个请求的反查表 = 本请求遮蔽时产生的 `{仿真值 → 原值}`。号码类同时登记**规范化变体**：去掉空格、`-`、`.` 之后匹配。例如模型把 `13955062184` 写成 `139-5506-2184`，也能还原成 `138-1234-5678`，并保留模型使用的分隔格式。

### 7.2 必须还原的事件

| 事件 | 为什么 |
| --- | --- |
| `response.output_text.delta` / `.done` | 对话区流式文字 |
| 思维链与摘要的 delta / done | 过程块里显示 |
| `response.function_call_arguments.delta` / `.done` | **内核据此执行工具**，不还原就会把假值写进文件或拿去查询 |
| `response.output_item.added` / `.done` | **内核从 `output_item.done` 写历史**（`codex/codex-rs/codex-api/src/sse/responses.rs:357-360`），而对话区依赖 delta。两边必须一致，否则界面和历史各说各话 |
| `response.completed` 里的 `output` | 同上 |
| `response.failed` 的错误消息 | 上游的内容审核错误可能复述输入 |

**不变式（测试必须断言）**：同一输出条目的所有 delta 拼起来，必须**逐字等于**还原后的 done 文本。

### 7.3 流式还原

- 用本请求全部仿真值及其变体建一台 Aho-Corasick 自动机。
- 按 `(item_id, content_index)` 各维护一个缓冲区：把「之后不可能再成为任一仿真值前缀」的部分立即放行，只**扣住尾部最长可能前缀**（不超过最长仿真值长度，约 64 字符）。
- 收到 `.done`、取消或出错时清空缓冲区。
- 若本请求无任何命中（反查表为空），**直接走零开销透传分支**，不做 SSE 重编码。

### 7.4 工具调用参数

- 有 JSON 结构的参数：缓冲到 `function_call_arguments.done`，解析后**只在字符串值上**还原，再序列化，随后补发还原后的 delta 与 done。内核本来也要等参数完整才执行，所以不增加等待；代价是参数在界面上不再逐字流出。
- 自由文本参数（如 `apply_patch` 的补丁正文）：按 §7.3 的文本方式还原。
- JSON 里的 `\uXXXX` 转义：先解码后匹配，避免因模型用转义写中文而漏还原。

### 7.5 云端路径接线与汇总头透传

| 路径 | 现状 | 首版改动 |
| --- | --- | --- |
| `services/identity` 的 `proxyResponses` + `relayUpstream`（`services/identity/src/http.ts:47,505`） | 请求原样转发；`relayUpstream` 边写边扫用量 | 非审计租户：发送前调 `maskRequest`；响应头附 `x-evowork-sensitive-summary`（仅含命中类型与计数）；反查表非空时 `relayUpstream` 按完整 SSE 帧解析 → `restoreEvent` → 重序列化写出，并提取 `response.completed` 用量。心跳帧（`response.in_progress`）原样透传；非 SSE 错误体整包还原。审计租户：原样转交 `auditGateway` 不做仿真 |
| `services/gateway` 云端/企业终端模式（`runPipeline`，`services/gateway/src/server.ts:525`） | 产出 `ResponsesEvent` 对象流 | 审计开启时：**先开审计（`audit.open` 记 `model.started`） → `stage.maskRequest` → `runPipeline` → `stage.restoreEvents` → `auditSegments` + `audit.before`（记 `model.output` 原值）**（SD-Q9 = A）；响应头附 `x-evowork-sensitive-summary` |
| **本机网关 `forwardHosted`**（`services/gateway/src/forward.ts:53`） | 字节直通 | **保持字节直通、不解析 SSE**；仅读取上游响应头 `x-evowork-sensitive-summary`，通过现有父子进程 IPC 把 `{ threadId, counts }` 通知桌面宿主（SD-Q11 = A） |

### 7.6 还原边界（SD-Q15 已确认）

| 情况 | 例 | 处理 |
| --- | --- | --- |
| 模型改写了仿真值 | 只写「尾号 2184」、写成「李先生」 | 首版只还原完整值与分隔符变体，不做局部引用还原（避免误还原） |
| 模型对仿真值做了运算 | 根据仿真身份证算年龄 | 身份证出生年默认不保留（SD-Q4），若业务需要可由管理员按类型开启；数据分析任务主路径是让模型写代码在本机执行真实数据 |
| 误还原 | 模型恰好自己生成了一个与仿真值相同的串 | 号码类概率可忽略；自定义词典别名应避开高频日常词 |

---

## 8. 「拦截」的语义（SD-Q6 / SD-Q12 已确认）

云端拦截时返回 `response.failed`，错误码用 `invalid_prompt`。内核把它映射为 `ApiError::InvalidRequest`，**不重试**（`codex/codex-rs/codex-api/src/sse/responses.rs:454`），与现有「能力缺失 → 显式失败」用同一码（`services/gateway/src/pipeline.ts:138`）。文案只说类型与个数，不复述原值：

- 文本拦截：> 本轮内容包含 1 处凭据（密钥），组织策略不允许发送给模型。请删除后重试。
- 图片拦截（`blockImages: true` 时）：> 组织的数据保护策略当前不允许在模型对话中发送图片。请移除图片后重试。

### 防卡死分流（SD-Q6）

被拦截的内容一旦进入历史（例如模型 `cat` 了含密钥的 `.env`，或内核已把被拒的用户消息写进历史），若每轮都整轮拦截，任务会永久卡死。方案 C 下按 `ResponsesRequest.input` 的位置做确定性分流：

1. **本轮用户输入命中拦截类**（判定：当前 `request.input` 的**最后一个条目**是 `role === 'user'` 的 `message`，且命中发生在这一条目中）：
   - **整轮拦截**，返回 `invalid_prompt`，不向模型厂商发请求。
2. **历史条目或工具输出命中拦截类**（`function_call_output`、`function_call`、以及非末条的早期消息）：
   - **自动降级为不可逆部分打码**（例如 `sk-proj-****89ab`）后放行，避免任务卡死；
   - 同步记录降级计数（`sensitiveAction: 'downgraded_mask'`），并随 `x-evowork-sensitive-summary` 透出给桌面过程块。
   - 即使内核已把上一轮被拦截的用户消息留在历史里，用户下一轮发新消息时，旧消息已不再是末条，会自动降级打码，任务可继续推进。
3. **未来增强（方案 A / 桌面 Composer 预检）**：启用本机执行后，可在用户输入进入内核历史前直接在 Composer 拦住。

---

## 9. 策略模型、存储、统计与生效（SD-Q7 / SD-Q8 / SD-Q10 / SD-Q12 已确认）

### 9.1 策略结构

```json
{
  "version": 3,
  "enabled": true,
  "executionMode": "cloud",
  "failMode": "closed",
  "blockImages": false,
  "types": {
    "cn_mobile":  { "action": "surrogate", "keep": ["carrier"] },
    "cn_landline":{ "action": "surrogate", "keep": ["areaCode"] },
    "cn_id_card": { "action": "surrogate", "keep": ["gender"] },
    "bank_card":  { "action": "surrogate", "keep": ["bin"] },
    "email":      { "action": "surrogate", "keep": ["publicDomain"] },
    "cn_uscc":    { "action": "surrogate", "keep": ["authority"] },
    "passport":   { "action": "surrogate", "keep": [] },
    "cn_plate":   { "action": "surrogate", "keep": ["province"] },
    "ip_address": { "action": "log",       "keep": [] },
    "secret":     { "action": "block",     "keep": [] }
  },
  "custom": [
    { "id": "c1", "label": "重点客户", "kind": "dictionary", "action": "placeholder",
      "terms": ["星辰科技", "北辰集团"], "aliases": { "星辰科技": "远航科技" } },
    { "id": "c2", "label": "合同编号", "kind": "regex", "action": "surrogate",
      "pattern": "HT-\\d{4}-\\d{6}" }
  ],
  "allow": ["400-800-8888"]
}
```

### 9.2 存储、统计与生效

- **策略存储（SD-Q8 = A）**：在 `services/identity` 新增表 `tenant_sensitive_policies`（主键 `tenant_id`），记录 `version`、`enabled`、`execution_mode`、`fail_mode`、`block_images`、`config_enc`（完整规则与自定义词典 JSON 使用 `secret-box.ts` + `EVOWORK_IDENTITY_MASTER_KEY` 做 AES-256-GCM 加密存储）、`updated_at`、`updated_by`。
  - 列名严格避开 `services/identity/test/no-content-schema.test.ts` 的内容面禁用词表。
  - **词典不出云端**：方案 C 下词条只在 `identity` / 受信云端网关内存中解密，不下发到员工本机。
- **周期聚合统计（SD-Q10 = A）**：新增表 `tenant_sensitive_stats`，主键为 `(tenant_id, policy_version, period_bucket, rule_type, action)`，仅存 `hit_count`（`period_bucket` 按周或月归桶，查询接口只返回近 7 天 / 30 天汇总总数，**不存 `user_id`、`thread_id`，不按天切分输出**，严格遵守 Q43 / 11 §6.1 的反时间线纪律）。独立 `services/gateway` 上报聚合增量走现有内部鉴权通道（批量定时上送，无正文、无用户标识）。
- **即时生效**：管理员在 WEB 保存发布后，`version` 递增，`identity` 失效该租户的编译规则缓存，**下一个请求即按新策略执行**，进行中的流不切换。
- **企业独立 `services/gateway` 拉取策略**：复用 `services/identity` 现有 `EVOWORK_IDENTITY_INTERNAL_TOKEN` 内部通道（同 `GET /v1/internal/upstream`，`services/identity/src/http.ts:314`），新增 `GET /v1/internal/sensitive-policy?tenant=<id>`，网关短 TTL（如 30s）内存缓存，过期且拉取失败时按 `failMode` 处理。
- **策略包预留（方案 A）**：`PolicyPackPayload` 新增可缺省字段 `sensitive`：
  - 方案 C 下签发策略包时只写入摘要 `{ enabled, executionMode: 'cloud', policyVersion }`，供桌面设置页展示；
  - 字段缺省 = 关闭（向后兼容旧包）；字段存在但形状非法 = 整包不认；过期包照样生效（R11）。

### 9.3 自定义正则的安全

- 保存时与加载时均做语法白名单校验：禁止反向引用与环视，限制量词嵌套，单条长度 ≤ 256 字符。
- 运行时对单条正则设超时预算；超时按 `failMode`（默认 `closed`，SD-Q7）处理，并记录 `sensitiveRegexTimeout`。
- 体积上限：最多 50 条自定义正则、5000 个词典词条、500 条例外名单。

---

## 10. WEB 管理端

### 10.1 入口

管理端左导航新增 **「数据保护」**（`/admin/data-protection`），排在「策略与审计」之前。

- 方案 C 下规则保存发布即在云端生效，无需每次调规则都重签发全员策略包；
- 启用保护且策略包仍允许 BYOK 时，给出强提示与「前往策略包禁用自定义模型」跳转入口（SD-Q2 补充 = A）。

### 10.2 页面内容

| 区块 | 内容 |
| --- | --- |
| 总开关与覆盖范围 | 启用 / 停用；展示当前模式「云端强制仿真与拦截（覆盖托管与企业私有模型）」；BYOK 强提示条（若 `allowCustom = true`，引导跳转禁用，不自动改写）；「拦截含图片请求」开关（默认关，明示不扫描图片内容，SD-Q12 = A）；检测失败策略（默认 fail-closed，可切 fail-open，SD-Q7） |
| 内置类型 | 表格：类型、示例、动作下拉、保留属性多选（默认值按 §5.1 / §6.3） |
| 自定义规则 | 词典（手动录入 / CSV 导入，可配别名）· 正则（实时校验 §9.3 语法白名单） |
| 例外名单 | 不需要保护的具体值 |
| **试跑** | 粘贴一段样例 → 显示命中高亮、仿真结果、模拟模型回答后的还原结果。**完全在浏览器内用 `packages/sensitive` 运行，样例文本不发给 `identity`** |
| **命中统计** | 近 7 天 / 30 天按类型、按策略版本、按动作的聚合累计计数（无人员维度、无按天折线，SD-Q10 = A） |

### 10.3 必须守住的结构约束

- **试跑样例不出浏览器**：扩展 `apps/web/test/no-content.test.ts`，断言试跑组件不调用 `api.ts` 中的任何方法，守住管理端「结构上看不到员工内容」的承诺（11 §13.1）。
- 新增接口类型不出现 `readonly prompt` / `threadId` / `artifact` / `byDay` / `days`（现有扫描守着）。
- 管理动作审计：启用、停用、修改规则写入现有「管理动作审计」，**只记策略版本号、变更类型与规则 id，不记词条和样例内容**。
- 新增 UI 组件（如命中高亮文本视图）先登记进 01 §5。

---

## 11. 桌面端（SD-Q11 = A）

| 位置 | 行为 |
| --- | --- |
| 设置 → 模型 / 隐私 | 只读展示「敏感信息保护：已由组织开启（云端执行）」；若同时存在 BYOK 自定义模型，明确标注「自定义模型直连厂商，不受云端敏感信息保护覆盖」 |
| 任务过程块 | 本机网关读取云端响应头 `x-evowork-sensitive-summary`（格式如 `v1;surrogate=cn_mobile:2,cn_id_card:1;downgraded=secret:1`，**绝不含原值或仿真值**），结合请求头 `x-client-request-id`（threadId）经现有父子进程 IPC 交给宿主，过程块展示「已对 3 处敏感信息仿真后发送」（降级打码时补充「另有 1 处历史凭据已打码」）。**员工不可自行豁免** |
| 拦截失败 | 复用现有 `invalid_prompt` 展示链路，原样显示 §8 的中文提示，不新增任务状态 |
| Composer 本地预检 | 方案 C 首版不做；留待方案 A 统一接入 |

---

## 12. 与现有约束和功能的关系

| 约束 / 功能 | 影响 |
| --- | --- |
| K1 内核不可变 | 无补丁 |
| K2 唯一边界 | 无影响 |
| K4 网关 | `services/gateway` 预留统一阶段，不改各厂商协议适配 |
| **K6 本地优先** | **不新增出网路径**（仅作用于已选择云端托管或企业私有模型的请求）。已在总纲 D12 披露：方案 C 下原值经 TLS 到达云端/企业入口内存（不落盘），在离开云端发往外部模型厂商前完成仿真；强合规要求「原值不出终端」的场景由预留的方案 A 满足。同时登记 §12.1 的未覆盖路径 |
| **Q14 日志不含正文** | 云端与本机的日志、APM、错误上报严禁包含原值、仿真值、映射表；新注册字段只有计数与类型：`sensitiveHits`、`sensitiveTypes`、`sensitiveAction`、`sensitiveSessionEphemeral`、`sensitiveRegexTimeout` |
| **11 §13.1 / Q43 管理端无内容、无时间线** | `identity` 数据库与管理 API 不存员工对话内容（只存管理员加密规则与按周期聚合计数，无 `threadId`、无 `userId`、无按天切分）；试跑纯前端执行 |
| Prompt cache | §6.2 确定性派生，云端多实例/重启后前缀保持稳定 |
| 记忆提取、上下文压缩 | 走托管模型时同样经过 `/v1/responses`，自动覆盖；压缩摘要返回时还原 |
| 子代理 | 共用父任务 `prompt_cache_key` → 共用同一 `K_session` |
| **对话审计（25）** | **先审计、再仿真；先还原、再审计模型输出**（SD-Q9 = A），审计库全链路保持原值一致 |
| 计量 | token 数基于仿真后的请求，与原值长度相近，偏差可忽略 |

### 12.1 本方案不覆盖的出网路径（已登记总纲 D12）

| 路径 | 现状 | 处理 |
| --- | --- | --- |
| 本机 BYOK 自定义模型（上游 A） | 本机直连厂商，不经过云端 | 管理员在策略包禁用 `allowCustom` 堵住（§3.4），或待方案 A 覆盖 |
| 图片生成 `/v1/evowork/image-operations` 提示词 | 不经过 `/v1/responses` | 留待 v1.1 复用 `packages/sensitive`（SD-Q13） |
| 用户上传图片 / 截图（`input_image`）像素内容 | 不做像素 OCR | 明示不覆盖；提供租户级「拦截含图片请求」开关（SD-Q12 = A） |
| 语音转写（14）、分享上传（Q10） | 独立链路 | 不在本需求范围内（SD-Q13） |
| 浏览器连接器 | 模型传入的参数已还原 | 真实值填入第三方网页属浏览器 origin 策略管辖 |

---

## 13. 失败与降级

| 故障 | 行为 | 依据 |
| --- | --- | --- |
| 检测器抛异常或正则超时 | 默认 **fail-closed**：本轮返回明确错误，不向模型厂商发送未遮蔽内容（SD-Q7）；管理员可显式改为 fail-open | 「不静默降级」 |
| 企业终端网关拉取 `identity` 策略失败且缓存过期 | 按已配置的 `failMode`（默认 fail-closed）拒绝请求 | 不得静默变成无保护 |
| 租户未配置策略或 `enabled=false` | 零开销直接透传 | — |
| 请求未携带 `prompt_cache_key` | 退回请求级随机键并记 `sensitiveSessionEphemeral` | 单次请求仍正确仿真与还原 |
| 客户端中途断开 | 中断上游流、清空还原缓冲区、丢弃内存反查表 | — |
| 上游错误消息含仿真值 | 还原后再返回给下游 | §7.2 |
| 还原缓冲超过上限（异常长流） | 强制放行已缓冲内容并计数 | 防止无限扣留 |

---

## 14. 依赖的内核行为（需登记 F 号并纳入漂移雷达）

| 断言 | 出处（2026-12-04 读码，**动手前实测核对**） | 对设计的影响 |
| --- | --- | --- |
| `prompt_cache_key` = 会话 id；内部子代理 = `{source}:{parent_thread_id}` | `codex/codex-rs/core/src/client.rs:561-573` | `K_session` 的派生依据 |
| 请求头 `x-client-request-id` = thread id | `codex/codex-rs/codex-api/src/endpoint/responses.rs:88` | 本机网关把云端 `x-evowork-sensitive-summary` 汇总头关联回本机任务过程块 |
| 内核从 `response.output_item.done` 取条目写历史 | `codex/codex-rs/codex-api/src/sse/responses.rs:357-360` | done 必须还原，且与 delta 一致 |
| `invalid_prompt` → `InvalidRequest`，不重试 | `codex/codex-rs/codex-api/src/sse/responses.rs:454` | 拦截不会触发 5 次重试 |
| 每轮请求携带完整历史（无 `previous_response_id` 续接） | 待实测核对 | 「每轮重新遮蔽、不存映射表」的前提。若内核改为服务端续接，§6.2 需改为持久化映射 |

---

## 15. 测试与验收（断言写后果）

| # | 断言 |
| --- | --- |
| 1 | 启用后，云端 `identity`（及企业终端 `services/gateway`）发往假模型厂商的请求体里**搜不到**任何已命中的原值 |
| 2 | 内核写入历史的条目、对话区收到的 delta 中**都是原值**；delta 拼接逐字等于 done |
| 3 | 模型以工具调用引用仿真手机号时，内核执行的命令里是**原值**（真内核 + 云端代理 + 假模型 E2E） |
| 4 | 同一任务第 1 轮与第 5 轮、云端服务重启前后，同一原值的仿真值相同；不同租户 / 不同用户 / 不同任务不同 |
| 5 | 仿真身份证、银行卡、统一社会信用代码**能通过各自的校验算法**；默认保留号段 / BIN / 性别，不保留身份证省份与出生年 |
| 6 | 仿真值被拆在两个 SSE delta 之间时仍能还原；正常文本放行延迟不超过最长仿真值长度；无命中请求零开销透传 |
| 7 | 模型写成 `139-5506-2184` 时还原为 `138-1234-5678` |
| 8 | 末条用户输入命中拦截类（如 `secret`）返回 `invalid_prompt` 且内核不重试；历史或工具输出命中拦截类自动降级为不可逆部分打码，任务不卡死 |
| 9 | 开启 `blockImages` 时含 `input_image` 的请求返回 `invalid_prompt`；关闭时放行 |
| 10 | 检测器抛异常或正则超时时，默认 fail-closed **请求未发往模型厂商**；切为 fail-open 时放行并记录告警 |
| 11 | 云端日志、APM、错误上报、响应头 `x-evowork-sensitive-summary` 中搜不到原值和仿真值（Q14）；数据库与磁盘中不存在任何映射表 |
| 12 | 自定义词典在 `identity` 库中为密文存储，管理动作审计不记录词条原文；统计表与统计 API 不含 `userId` / `threadId` / 按天切分（Q43） |
| 13 | 开启企业对话审计（`auditGateway`）时只执行一次仿真，且审计记录的 `model.output` 为还原后的**原值**，发往上游厂商的为仿真值（SD-Q9 = A） |
| 14 | 本机网关透传 `x-evowork-sensitive-summary` 经 IPC 到桌面宿主，过程块展示命中计数且无豁免按钮（SD-Q11 = A） |
| 15 | 管理端试跑时浏览器没有发出包含样例文本的请求（`no-content.test.ts` 结构守卫）；恶意正则保存时被拒绝、绕过保存写库时运行时超时按 `failMode` 处理 |
| 16 | 方案 A 预留接口验证：策略包缺 `sensitive` = 关闭、形状错误 = 整包不认、`ServerOptions.sensitive` 可独立注入并通过单测 |

---

## 16. 里程碑与工作量

| 段 | 内容 | 估算 |
| --- | --- | --- |
| **S0** | `packages/sensitive`：检测器 + 校验 + 同格式生成器 + `KeyProvider`/`PolicyProvider` 抽象 + 遮蔽 + 流式还原 + 单测 | 1.5 人周 |
| **S1** | 云端执行与审计衔接：`services/identity` 加密策略表 + 周期聚合统计表 + 内部查询接口 + `proxyResponses`/`relayUpstream` 帧级流式还原 + `services/gateway` `SensitiveStage` 挂载（先审计再仿真/先还原再审计）与防重 + E2E | 1.5 人周 |
| **S2** | WEB 管理端：`/admin/data-protection` 配置页 + BYOK 强提示跳转 + `blockImages` 开关 + 浏览器内纯前端试跑 + 周期聚合统计 + 管理审计 + `no-content` 守卫 | 1 人周 |
| **S3** | 桌面端适配与方案 A 预留：`PolicyPackPayload` 预留字段 + `forwardHosted` 汇总头透传 IPC + 设置页只读状态 + 过程块计数展示 | 0.5–1 人周 |
| **合计（首版方案 C）** | | **约 4.5–5 人周**（S0–S3） |
| S4（后续预留） | 方案 A 本机网关执行（含本机 `forwardHosted` SSE 帧解析、Composer 预检、`safeStorage` 密钥与本机策略落地） | +1.5–2 人周 |
| S5（后续可选） | 图片生成提示词覆盖（v1.1）、本机 NER（人名 / 地址 / 机构名）与国际证件扩展包 | 按需排期 |

---

## 17. 已确认决策汇总（SD-Q1–SD-Q15，2026-12-05）

全部 15 项（含 SD-Q2 补充）均已由用户确认，**无遗留开放项**，已同步回写总纲 **D12** 与 **§10.1.11**。

| 编号 | 状态 | 决策结论 |
| --- | --- | --- |
| **SD-Q1** | ✅ 已确认 | **先实现方案 C（云端执行）；预留方案 A（本机网关执行）接口，暂不支持。仿真采用 §6 同格式假值** |
| **SD-Q2** | ✅ 已确认 | 覆盖经云端/企业网关的托管与私有模型；未登录个人用户首版不提供。**补充（A）**：启用保护时若策略包仍允许 BYOK，管理端强提示并提供一键跳转到策略包关闭 `allowCustom`，不自动静默改写策略包 |
| **SD-Q3** | ✅ 已确认 | **A**：首版规则 + 校验位 + 自定义词典，仅中国大陆；不做本机 NER 与国际证件 |
| **SD-Q4** | ✅ 已确认 | 默认保留手机号号段、银行卡 BIN、身份证性别、公共邮箱域名；身份证省份与出生年默认不保留，管理员可按类型开启 |
| **SD-Q5** | ✅ 已确认 | 按 §5.1 默认动作（凭据默认拦截，IP 默认仅记录）；金额与日期不在检测范围内 |
| **SD-Q6** | ✅ 已确认 | 本轮用户输入（`input` 末条）命中拦截类时整轮拦截（`invalid_prompt`）；历史或工具输出命中自动降级为不可逆部分打码后放行 |
| **SD-Q7** | ✅ 已确认 | 默认 **fail-closed**（检测异常或正则超时阻止发送），允许管理员切为 fail-open |
| **SD-Q8** | ✅ 已确认 | **A**：自定义词典加密存入 `identity`（`secret-box.ts`），设条数上限；方案 C 下仅云端内存解密、不下发终端 |
| **SD-Q9** | ✅ 已确认 | **A**：与企业对话审计（25）联用时，**先审计再仿真、先还原再审计模型输出**，审计库全链路存原值 |
| **SD-Q10** | ✅ 已确认 | **A**：管理端提供按类型、按策略版本的周期聚合计数，不带 `threadId` / `userId`、不按天切分（Q43） |
| **SD-Q11** | ✅ 已确认 | **A**：云端通过非内容响应头 `x-evowork-sensitive-summary` 回传类型与个数，桌面过程块展示「已对 N 处敏感信息仿真后发送」，员工不可自行豁免 |
| **SD-Q12** | ✅ 已确认 | **A**：默认放行图片并明示不覆盖图片内容，提供租户级开关「启用保护时拦截含图片请求（`blockImages`）」 |
| **SD-Q13** | ✅ 已确认 | 首版仅覆盖 `/v1/responses` 模型对话；生图提示词放 v1.1；语音转写、分享上传不在范围内 |
| **SD-Q14** | ✅ 已确认 | 方案 C 在云端执行天然防客户端篡改绕过；对外口径定为「云端强制仿真与拦截（需配合禁用自定义模型实现全流量覆盖）」 |
| **SD-Q15** | ✅ 已确认 | 首版仅还原完整值及分隔符变体，不做「尾号 2184」等模型局部改写还原 |

---

## 18. 变更记录

| 版本 | 日期 | 内容 |
| --- | --- | --- |
| v0.1 | 2026-12-04 | 初稿：本机网关落点论证、检测 / 仿真 / 还原设计、策略下发、WEB 管理端、验收与 SD-Q1–SD-Q15 |
| v0.2 | 2026-12-05 | 落入 SD-Q1–SD-Q8 决策：改为主推方案 C（云端 `identity` / 企业网关执行）+ 预留方案 A 本机接口 |
| v1.0 | 2026-12-05 | SD-Q9–SD-Q15 与 SD-Q2 补充全部确认采纳建议；补齐先审计再仿真顺序、周期聚合统计、响应头过程块计数、`blockImages` 开关，并回写总纲 v0.16（D12 / §10.1.11） |
