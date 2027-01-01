# Phase 1a 本地接入与验收

> 以下为该阶段记录。个人账号页、设备管理与身份库版本 3 见 [MVP 收尾验收](mvp-closeout.md)。

按 [工业应用 Agent 设计 §11.1](design/30-industrial-app-agent.md) 验证公司、授权、积分与双空间。不要把本页的测试配置指向生产服务。业务单据和过账要在 Phase 1b 验收。

## 启动与边界

运行 `pnpm install --frozen-lockfile` 和 `pnpm run build` 后，使用 `node dist/identity/main.js` 启动身份服务。默认监听 127.0.0.1:8788。PostgreSQL 和 SQLite 两条启动路径互斥。新入口必须提供下列配置。

| 变量 | 值与用途 |
| --- | --- |
| EVOWORK_IDENTITY_DATABASE_URL | PostgreSQL 15+ 专用空库的连接串。首次启动事务建表，后续按迁移版本复用。缺省会进入旧 SQLite 服务。配置后连接失败即停止，不能自动回退。 |
| EVOWORK_IDENTITY_MASTER_KEY | 32 字节随机密钥的 64 位十六进制表示。用于保护签名私钥、平台模型凭据、动态口令种子和敏感规则。重启须保持一致。 |
| EVOWORK_IDENTITY_INTERNAL_TOKEN | 独立生成的至少 32 字符服务间凭据。只在内网传递。 |
| EVOWORK_WEB_ORIGIN | 认证站点源，本地使用 http://127.0.0.1:5174。 |
| EVOWORK_CONSOLE_ORIGIN | 企业控制台源，本地使用 http://127.0.0.1:5175。只接受该源的 /callback 或桌面回环回调。桌面主进程同时读取此变量打开管理入口。 |
| EVOWORK_BUSINESS_HUB_URL | 预先分配给业务中心的 HTTPS 地址，写入签名策略。Phase 1a 不启动业务中心。 |
| EVOWORK_OPS_EMAIL、EVOWORK_OPS_PASSWORD、EVOWORK_OPS_TOTP_SECRET | 空库初始化首位运营账号使用。口令至少 12 位，包含字母和数字。动态口令种子使用随机 20 字节以上的无填充大写 Base32。初始化完成后移除三项。 |
| EVOWORK_MAIL_TRANSPORT | 按 identity 既有方式选择 smtp 或 api。仅限隔离开发环境可用 log，此时邀请及验证链接会写到本机标准错误。 |

桌面使用 `EVOWORK_IDENTITY_ORIGIN` 指向身份服务，`EVOWORK_WEB_ORIGIN` 指向认证站。首次使用建议通过 `EVOWORK_HOME` 指定独立测试根目录。个人和企业分别写入 `profiles/personal/` 与 `profiles/enterprise/<tenantId>/<userId>/`。从旧版直接升级时，如果根目录已有普通文件 evowork.db 和 app.toml，且尚无 profiles/personal 目录，个人空间继续使用原目录，保留资料索引与密钥路径。已有独立个人目录时优先使用该目录。两套数据不会自动合并或搬迁。切换前保存当前编辑。企业依赖可用的系统密钥库，登录期间不向个人密钥库写企业票据。另一个空间的目录受路径规则保护，同一操作系统用户下不提供进程沙箱保证。

## 构建与路由

分别运行 `pnpm --filter @evowork/web build` 与 `pnpm --filter @evowork/enterprise-console build`。构建控制台时设置 `VITE_AUTH_ORIGIN` 为实际认证源。为每份产物配置单独站点与 SPA 回退。访问令牌只驻留内存，控制台回调的一次性 PKCE 状态存在当前站点会话中。

| 站点 | 产物与回退 | 同源反向代理 |
| --- | --- | --- |
| ops | apps/web/dist/ops/ops.html | /ops/v1/* 到 identity，仅供运营内网使用 |
| auth | apps/web/dist/auth/index.html | /auth/v1/* 到 identity |
| console | apps/enterprise-console/dist/index.html | /tenant/v1/*、/v1/oauth/token 到 identity |
| share | apps/web/dist/share/share.html | 沿用独立分享服务与 /s/ 路由 |

不要把 /internal/v1/* 暴露在上述站点。授权读取使用 `GET /internal/v1/authz/:tenantId/:userId` 和内部 Bearer 凭据。授权写入后 PostgreSQL 通知频道为 `identity_authz`。后续业务中心写操作每次重新取权，读取缓存不得超过 30 秒。未接入业务中心时，工作记录页明确显示不可查询。

## 验收顺序

1. 运营使用密码及动态验证码登录，创建 5 席企业并启用进销存与财务套件。初始赠分与收款分开。收款 100 元填 10000 分并输入单号，可用积分增加 10000。重复相同单号不重复记账。模型价格与取整须单独填写。
2. 从邀请邮件激活首位管理员。已有账号接受另一家公司邀请时使用原密码。登录控制台选择公司，创建部门并邀请成员。首位管理员与待激活的已分配成员都占席位。
3. 在权限管理按岗位、部门、个人配置。确认前核对逐人预览。个人例外优先，其次为部门、岗位。许可是上限。撤销后立即检查内部鉴权和该成员的签名策略。
4. 在订阅与费用设置公司月预算、单任务上限、预警线。个人月上限由成员页设置。未填上限时仍检查账户余额。个人免费额度在当月首次查询或用量操作时按 UTC 月份补齐。
5. 桌面侧创建个人任务、保存个人模型，切换至企业登录。检查任务、模型清单、角色入口与申请。切回个人后确认原任务和模型仍在。企业工作台的任务队列和成果使用本机数据。
6. 使用小额度验证预算暂停。文字按请求字节数除以 3 向上取整估算输入，输出按请求上限预占，缺省 4096。实际按服务商用量结算。图片按张，视频按提交时长，轮询成功后结算。任务或个人月上限可申请追加，批准不自动重跑。余额不足联系运营，公司月预算不足由管理员调整。无结果的预占保留 24 小时，内部服务可按 request_id 补结算。平台差额记录在 loss_credits 并发出 credit_loss 通知。

## 测试与待验项

将 `EVOWORK_TEST_PG` 设为具有建 schema 权限的隔离测试库连接串，运行 `pnpm exec vitest run services/identity/test/enterprise.test.ts services/identity/test/no-content-schema.test.ts services/gateway/test/budget-ref.test.ts apps/desktop/test/profile-host.test.ts apps/desktop/test/service-host.test.ts`。集成测试会创建并清理随机 schema，使用内存邮件和模拟上游，不发送真实邮件或付费调用。缺少测试库时跳过 PostgreSQL 用例。

仍需用正式配置验证四个域名、真实邮件、分享服务、供应商计费与对账、Electron 系统钥匙串及真实内核热切换和暂停续跑。旧 SQLite 身份服务和旧页面源码仍保留，新站点产物未加载旧管理路由。个人账号页目前提供登录、空间查看与密码重置，旧账号设备管理等功能尚未全部迁移。工作记录和成本字段过滤需与 Phase 1b 业务中心联调。
