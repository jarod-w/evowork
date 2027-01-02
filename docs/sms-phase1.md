# 企业短信 Phase 1 开发与隔离验收

范围以[工业应用 Agent 设计 §5.7、§11.2](design/30-industrial-app-agent.md)为准。企业身份库增量升级至 v7，业务库和个人 SQLite 无迁移。没有上线真实短信，也没有开放个人手机号注册、历史账号绑换号或业务通知。

## 接入和回退

- 先备份企业身份库、主密钥和站点配置。身份服务启动时在迁移锁和事务内升级。先更新 business-hub，再升级 identity，两者配套传递和检查令牌签发时间。旧版业务服务不能识别改密后的签发下限。
- 更新认证、运营、企业控制台构建及 [Apache 模板](../build/enterprise-sites.conf)。控制台构建时设置 `VITE_AUTH_ORIGIN=https://auth.nucleant.cn`。运营入口只允许 SSH 回环访问。认证域仅代理 `/auth/v1/sms/send`、`/auth/v1/sms/verify` 及原有路径。控制台通过同源 `/tenant/v1/sms/{send,verify}` 进行管理权限复核，服务端按令牌确定企业和操作者。代理需覆盖 `X-Forwarded-Proto`，追加真实客户端 IP。
- 关闭真实发送时移除 `EVOWORK_SMS_ENABLED` 或置为 `0` 并重启身份服务。已验证的手机号仍能使用密码。保留邮箱和运营 TOTP，不删除新列、手机号账号或席位，不回退至强制邮箱非空的旧服务。保留原身份主密钥。更换密钥必须先迁移密文和查询摘要。
- 仅在企业身份服务的私密配置中设置下表变量。凭据独立于 OSS，RAM 仅授予 `dysms:SendSms` 和 `dysms:QuerySendDetails`，不得写入前端构建、仓库或日志。上线前核对签名、两个已审核模板、供应商流控及授权测试号码。

| 环境变量 | 用途 |
| --- | --- |
| `EVOWORK_SMS_ENABLED` | 仅 `1` 开启。缺少必要配置时拒绝启动，测试与 CI 禁止真实发送 |
| `EVOWORK_SMS_ACCESS_KEY_ID`、`EVOWORK_SMS_ACCESS_KEY_SECRET` | 短信专用访问凭据 |
| `EVOWORK_SMS_SIGN_NAME` | 阿里云已审核签名 |
| `EVOWORK_SMS_INVITE_TEMPLATE` | 固定邀请模板，提示进入「接受邀请」，不带链接、令牌、密码或企业数据 |
| `EVOWORK_SMS_CODE_TEMPLATE` | 验证码模板，只传 `code` 变量 |

供应商请求使用固定 HTTPS 端点和 [ACS3 签名](https://help.aliyun.com/zh/sdk/product-overview/v3-request-structure-and-signature)。[SendSms](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-sendsms) 受理后保存 BizId，再按需调用 [QuerySendDetails](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-querysenddetails) 并匹配 OutId。回执只更改投递状态。发送任务在事务提交后执行，遇到超时或进程中断时标记未知，不自动重试。管理员可在原邀请上受限重发。

## 试运行参数

首批仅支持中国内地手机号。验证码 6 位、有效期 5 分钟、错 5 次失效，短时凭证 5 分钟。邀请 48 小时到期。验证码重发至少间隔 60 秒。邀请明确失败可以受限重试，未知状态至少等待 5 分钟。以下为代码中的初始上限，正式启用前需结合供应商配额确认。

| 维度 | 滚动 1 小时 | 滚动 24 小时 |
| --- | ---: | ---: |
| 号码 | 10 | 20 |
| IP | 100 | 500 |
| 浏览器会话 | 60 | 300 |
| 已确定的企业 | 200 | 2,000 |
| 平台 | 1,000 | 10,000 |

企业和运营使用独立的带密钥查询摘要。辅助联系方式仅加密保存在邀请上，不用于登录或找回。号码回收、换号风险由身份库 `users.phone_risk` 标记，命中后阻止单独短信登录和找回。未接入外部号码风险数据源。高权限账号无独立核验渠道时转人工处理。

## 自动化验收

在仓库根目录为 `EVOWORK_TEST_PG` 指定独立测试库。全仓检查另需 `EVOWORK_TEST_BUSINESS_PG`、办公 Python 和项目依赖仓库。禁止使用正式数据库。

```bash
pnpm --dir services/identity exec vitest run test/sms-
node scripts/sms-acceptance.mjs
pnpm run test:mvp
pnpm run check
```

腾讯云复验使用一次性空目录，提前确认转发端口空闲。脚本仅向指定主机复制测试包与临时集群启动脚本。服务器需提供 PostgreSQL 18、Node 22 和 runuser。本地需安装 Chrome。CI 使用本地模式。

```bash
export SMS_QA_SSH=root@43.143.248.70 SMS_QA_PORT=59731
export SMS_QA_DIR="/tmp/ew-sms-$(node -p "require('node:crypto').randomBytes(6).toString('hex')")"
ssh "$SMS_QA_SSH" "mkdir -m 700 $SMS_QA_DIR"
node scripts/sms-acceptance.mjs
```

验收使用云端临时身份服务、独立 PostgreSQL 18 集群、模拟阿里云传输和内存邮件。Chrome 在本机加载三个临时构建，通过 SSH 转发调用云端接口。临时集群仅使用私有 Unix 套接字，身份进程仅监听回环地址。验证码走测试进程管道，未开放调试 HTTP 入口。

| 范围 | 验证内容 |
| --- | --- |
| A1 | 首次绑定、普通运营短信登录、按角色限制 TOTP、手机号开户和管理员激活、旧邮箱开户、投递超时和重试、单次赠分 |
| A2 | 单人和批量去重、跨企业沿用用户、原密码验证、并发席位、撤销到期、重发后旧凭证失效、敏感操作绑定 |
| A3 | 企业控制台与桌面回调、PKCE、移动回调接口、验证码错误和重放、短信重置、同设备重新登录仍拒绝旧令牌 |

浏览器验收覆盖控制台回调和模拟桌面回环客户端，移动端通过授权单测与接口换票验证。既有 Electron、个人 BYOK 和业务流程由原 MVP 本机回归覆盖。隔离验收不证明运营商实际到达率、真实模板通过审核或移动真机表现。

## 2027-01-02 验收记录

- 腾讯云 `43.143.248.70` 两轮隔离联调通过。最后一次使用 Node 22.22.1 和 PostgreSQL 18，A1、A2、A3 的 HTTP 与 Chrome 流程全部通过。改密后在同一设备再次登录，旧令牌仍返回 401。临时目录与数据库已清理，正式身份服务、业务服务和 Apache 仍处于运行状态。
- 本地短信专项 5 个测试文件、11 项通过，另有控制台批量去重和移动端取消、失败保留原会话的回归。原 `pnpm run test:mvp` 的 68 项事务测试、Web、Electron 空间切换、个人 BYOK 隔离及业务 UI 验收通过。
- `pnpm run check` 通过，4,528 项通过、6 项跳过，格式、ESLint、类型、内核补丁预算、协议和许可证检查通过。本机使用 Node 22、项目 pnpm 依赖仓库及随应用提供的办公 Python，仅在检查进程中移除 `EVOWORK_AUDIT_DESKTOP_TENANT`。
- 隔离收件器模拟短信受理、拒绝、超时和回执，未调用真实阿里云投递，也未发送外部邮件。未部署生产版本。
