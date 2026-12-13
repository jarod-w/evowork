# 企业文本对话审计

桌面向账号服务提交本轮原文。账号服务根据已登录租户，将审计事件和该租户的模型请求发送到受信企业网关，模型权限和配额仍由账号服务检查。网关校验用户、设备、会话及回合回执，在 Kafka 副本确认后发送对应文本。首段立即提交，后续相邻增量最多合并约 35 ms / 16 KiB。消费者异步将密文和索引写入 PostgreSQL。消费者离线期间可继续对话，积压须在主题保留期内恢复。

## 部署

1. 在客户内网提供支持 TLS 的 Kafka 集群，建立专用主题。配置三副本、`min.insync.replicas=2`、`cleanup.policy=delete`。主题保留期需覆盖最长数据库恢复和积压追赶时间，也要满足正文删除期限。按租户留存规则不兼容时，使用独立部署和主题。监控最老积压、消费组延迟、磁盘容量、ISR 不足、HTTP 503 和 `audit_archive_batch_failed`。
2. 在 PostgreSQL 14 或更新版本执行 [schema.sql](schema.sql)。由专用迁移账号持有 schema。写入账号需有 schema 的 USAGE、event 和 conflict 的 SELECT/INSERT、payload 的 INSERT 权限。调查账号只授予 USAGE 和两个调查函数的 EXECUTE 权限；由管理员在 `audit.investigator(login,tenant)` 登记其可调查的租户。使用实名数据库账号，角色均不可有 SUPERUSER、BYPASSRLS 或迁移账号权限。
3. 在终端网关配置清单中的模型和服务商凭据。在账号服务的租户模型目录中登记对应模型 ID。账号服务只向运维配置的 HTTPS 网关地址转交用户 JWT，受审计租户的模型目录不能指定 JWT 的目的地。网关使用账号服务的 JWT 公钥，网关入口只对受信账号服务开放，桌面只访问企业账号服务。
4. 启动独立消费者 `pnpm --filter @evowork/enterprise-audit start`。配置消费者的数据库连接、Kafka TLS 及只读主题和消费组权限。网关只需要主题写入与幂等生产所需权限。生产账号按角色分开发放。网关滚动更新前验证所有实例的策略版本、签名密钥及版本化加密密钥一致。
5. 向用户告知记录范围、用途、查阅角色及期限后，在受管工作站配置目标租户，重新启动桌面应用。该安装只支持经指定网关的受管文本模型。个人安装保持默认配置。

| 进程         | 配置                                                                                                                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 账号服务     | `EVOWORK_AUDIT_TENANTS` 逗号分隔的租户 ID，`EVOWORK_AUDIT_GATEWAY_ORIGIN` 受信企业 HTTPS 网关                                                                                                                          |
| 企业网关     | `EVOWORK_AUTH_MODE=hosted`、`EVOWORK_JWT_PUBLIC_PEM`、相同的 `EVOWORK_AUDIT_TENANTS`、`EVOWORK_AUDIT_RETENTION_DAYS`、`EVOWORK_AUDIT_POLICY_VERSION`、`EVOWORK_AUDIT_KEY_VERSION`                                      |
| 企业网关密钥 | 由企业密钥管理系统注入 `EVOWORK_AUDIT_KEY` 与独立的 `EVOWORK_AUDIT_SIGNING_KEY`，均为 32 字节随机值的 Base64。前者派生租户内容加密密钥，后者签发回执并生成重放摘要。内容密钥轮换时更新版本，按留存期保留历史解密材料。 |
| 网关和消费者 | `EVOWORK_AUDIT_BROKERS` 逗号分隔、`EVOWORK_AUDIT_TOPIC`、私有 CA 配置 `NODE_EXTRA_CA_CERTS`。支持 SCRAM-SHA-512，通过各自的 `EVOWORK_AUDIT_SASL_USER` 与 `EVOWORK_AUDIT_SASL_PASSWORD` 注入。                          |
| 消费者       | `DATABASE_URL`，使用 TLS 校验和最小权限账号。固定消费组为 `evowork-audit-archive-v1`。                                                                                                                                 |
| 受管桌面     | `EVOWORK_AUDIT_DESKTOP_TENANT` 和企业 HTTPS 账号服务 `EVOWORK_IDENTITY_ORIGIN`。正文与回执由主进程发送，服务端重新验签。                                                                                               |
| 调查工具     | `DATABASE_URL`、`EVOWORK_AUDIT_READ_KEYS`（从密钥管理系统注入的 JSON 对象，按版本映射 Base64 密钥）                                                                                                                    |

## 查阅和清理

调查员在受控环境执行 `node services/enterprise-audit/read.mjs <tenant> <thread> <reason>`。工具先提交读取人和事由，再按该次授权读取并解密。标准输出是敏感数据。过期正文返回 null。数据库禁止只凭自报租户读取内容。

用独立维护账号每天执行 `psql -v ON_ERROR_STOP=1 -v metadata_days=180 -f services/enterprise-audit/retention.sql`，按合同配置元数据期限。维护账号需能跨租户清理，例如由受控作业使用表所有者权限。配置 Kafka 容量和过期、备份轮转及恢复后清理。相同事件 ID 载荷冲突时保留首次归档并在 `audit.conflict` 留痕，应监控 `audit_event_conflict`。中途失去网关的请求可能只有已确认分段而没有终止记录，调查时按未知结果处理。

## 开启管理端调阅

仅适用于上面的企业审计部署。先完成告知和授权，明确对话二次用于生成技能时的模型、用途和留存期。开启调阅不会补采历史消息。账号库不保存对话，账号服务不需要解密密钥。

1. 在审计库用迁移账号重新执行 `schema.sql`。为同机调阅进程创建独立的非所有者登录账号，下例使用 `audit_web`。只授予以下权限，不授予表权限和 CLI 调查权限。将示例中的租户和用户 ID 换成实际值，用户 ID 可从管理端成员接口取得。删除对应的 `audit.web_investigator` 记录即可取消调查授权。

```sql
GRANT USAGE ON SCHEMA audit TO audit_web;
GRANT EXECUTE ON FUNCTION
  audit.web_page(text,text,text,text,timestamptz,timestamptz,timestamptz,text),
  audit.web_history(text,text,bigint),
  audit.web_start(text,text,text,text,text), audit.web_fetch(text,text,bigint)
TO audit_web;
INSERT INTO audit.web_investigator(login,tenant,user_id)
VALUES ('audit_web','ten_example','usr_example') ON CONFLICT DO NOTHING;
```

2. 仅给调阅进程注入调查工具所需的两个变量，使用上述账号的 `DATABASE_URL` 和版本化的 `EVOWORK_AUDIT_READ_KEYS`。给调阅进程和账号服务注入相同的独立随机令牌 `EVOWORK_AUDIT_READER_TOKEN`，建议 32 随机字节转十六进制。两者使用同一网络命名空间，`EVOWORK_AUDIT_READER_PORT` 默认 8794。运行 `node services/enterprise-audit/reader.mjs`，只监听 127.0.0.1。不要把这个端口对外代理。重启已配置企业网关的账号服务，部署新版 Web。确保 Web 的 `/admin/conversations` 回落到账号入口，`/v1/admin/conversations/*` 经过 HTTPS 到账号服务，关闭请求和响应正文日志及缓存。
3. 同时具备租户管理员和调查授权的用户可以按成员、会话号和日期查询。列表每页最多 20 条，仅显示提交索引。已归档表示已有模型请求的起止事件和分段齐全。缺失分段或未见请求结束时，最近 5 分钟内有记录则显示归档中，否则显示结果未知。填写事由后调阅单轮正文，`audit.access` 记录调查账号、管理员 ID、提交编号和操作用途。单轮超过 10000 个事件时使用 CLI 查阅。账号站点和浏览器应处于受控环境。
4. 「操作记录」按当前租户和管理员展示本人的调阅和提炼请求，包含事由，每页最多 20 条。请求记录不能证明模型已成功生成草稿。正式页面不提供删除操作。
5. 先调阅需提炼的回合，选择「提取 Skill」后检查并精简材料，最多 30000 字。常见邮箱、手机号和部分密钥仅做初步遮盖。管理员确认后，系统记录提炼操作并把审阅过的材料作为管理员的新回合经企业网关发给所选租户模型，计入管理员配额。材料和模型输出会被归档。审核生成的指令后可下载 `SKILL.md`，放入与技能名称同名的目录。下载文件由管理员保管，审计库到期清理不覆盖下载副本。

## 当前覆盖

支持受管桌面手动提交、追加及本机排队派发的文本、模型可见文本、工具名/调用 ID、终态及用量和应用最终文本。不采集附件二进制、完整工具参数或隐藏推理。未持有有效回合回执的调用在受管网关拒绝；自动化、跨任务派发和未经验证的子代理回合应在覆盖验证后再接入。输入原文来自受管桌面的提交事件。回执校验提交者、设备、会话和回合；自建 API 客户端仍能自行构造输入，当前版本不能用其回执证明实际模型请求与申报原文一致。服务端策略通过部署配置下发，当前以独立受管租户部署为单位；多空间细分和单机磁盘队列是后续选项。

使用一次性 PostgreSQL 测试库执行建表后，可运行 `node services/enterprise-audit/archive.integration.mjs` 验证事务回滚、重复消费、冲突、过期及调查授权。该测试写入独立的临时租户，仅用于测试库。

## 单机 PostgreSQL 部署

单租户、小流量环境可选 `local-gateway.mjs`。它复用网关的回执校验、数据保护、分段加密和归档事务，直接等待本机 PostgreSQL 提交。此模式无需 Kafka。数据库故障会中断受管请求，单机故障没有副本接管。集群部署仍使用原先的网关和 `worker.mjs`。

在仓库根目录执行以下命令，使用 Node 22 及以上版本。部署目录中的 `main.js` 需要 `"type":"module"`。

```bash
for entry in services/identity/src/main.ts services/enterprise-audit/local-gateway.mjs services/enterprise-audit/reader.mjs; do
  file=$(basename "$entry" | sed 's/\.ts$/.js/')
  node_modules/.bin/esbuild "$entry" --bundle --platform=node --target=node22 --format=esm \
    '--banner:js=import {createRequire as rq} from "node:module"; const require=rq(import.meta.url);' \
    --outfile="dist/audit/$file"
done
```

- 账号服务沿用原库和签名密钥。为审计网关和账号服务配置相同的单个 `EVOWORK_AUDIT_TENANTS`、独立随机的 `EVOWORK_AUDIT_GATEWAY_TOKEN`、`EVOWORK_IDENTITY_INTERNAL_TOKEN` 和 `EVOWORK_SENSITIVE_MASTER_KEY`。前两个令牌至少 32 字符，数据保护密钥是 32 随机字节的十六进制值。已启用数据保护的租户应保留原密钥。不得对公网代理 `/v1/internal/`。
- 网关仅在本机回环地址监听，默认端口 8795。配置 `EVOWORK_AUDIT_TLS_KEY`、`EVOWORK_AUDIT_TLS_CERT` 文件路径和本机 `EVOWORK_IDENTITY_ORIGIN`。账号服务配置对应的 HTTPS `EVOWORK_AUDIT_GATEWAY_ORIGIN`，通过 `NODE_EXTRA_CA_CERTS` 信任内部证书。到期前更换证书并重启双方。网关需要账号 JWT 公钥和上文的审计加密、签名、留存与策略版本变量。更新 JWT 签名密钥时同步更新网关公钥。
- `EVOWORK_TENANT_MODELS` 使用租户公开目录 JSON 数组，至少给出 id、provider 和 upstreamModel。当前单机入口支持同一 `EVOWORK_AUDIT_UPSTREAM_ORIGIN` 下的 private Chat Completions 模型。增删或修改型号后更新此清单并重启审计网关。每次调用从账号服务的内部接口获取当前上游凭据，不复制到清单中。
- PostgreSQL 可使用本机 Unix socket 和 peer 认证。网关和调阅进程分别用写入角色和调阅角色的 `DATABASE_URL`，权限和人员登记按上文设置。仅迁移维护角色运行清理任务。例如每小时运行 `psql -X -v ON_ERROR_STOP=1 -v metadata_days=90 -v access_days=90 -d evowork_audit -f retention.sql`。正文到期后立即不可调阅，定时任务物理删除过期记录。未传 access_days 时保留调查操作记录。
- 在账号服务设置 `EVOWORK_AUDIT_MANAGED_CLIENTS_ONLY=1` 时，普通客户端继续原模型调用流程。带审计回执的请求和管理端提取 Skill 走网关，无效回执将被拒绝。该模式依赖受管配置上报，不能保证采集租户的每次请求。未设置时，启用审计的租户默认要求所有托管模型请求携带回执。
- 仅在已获授权的工作站上，使用支持对话审计的桌面版本，按上文配置 `EVOWORK_AUDIT_DESKTOP_TENANT` 和 `EVOWORK_IDENTITY_ORIGIN` 后重启。普通安装不设置这两个审计相关变量。操作系统、反向代理和数据库日志均不应记录请求正文、令牌和 SQL 参数。
