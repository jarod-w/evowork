# 企业服务部署与归档验收

2027-01-01，企业管理控制台、企业身份服务、邀请服务、业务服务、运营平台和两个企业库已迁至腾讯云 `43.143.248.70`。公网入口为 [企业管理控制台](https://enterprise.nucleant.cn/)。企业数据仅在腾讯云写入。阿里云 `47.114.45.193` 保留个人账号、分享和原有服务，旧企业进程、运营站点与控制台站点已停用。私有附件和报价单仍存储在杭州 OSS。

首批部署基于 `09a6f4a2` 和 OSS 双地址改动。第二批基于 `b93b9fcc` 和企业邀请、认证路径、管理控制台入口改动。第三批使用 `94fd7a78` 与本次专项改动，安装包仅供 macOS arm64 隔离验收。详见[腾讯云专项验收与计价](mvp-tencent.md)。

## 身份边界

现有账号站点为 `https://account.nucleant.cn`。原来的 `evowork-identity` 仍使用 SQLite，在阿里云回环地址 8788 提供个人、分享和审计所依赖的身份能力。它没有企业设备授权查询接口。桌面企业空间由 `auth.nucleant.cn` 的 PostgreSQL 企业身份服务签发，原 `/enterprise` 入口保留兼容。两者独立签发和验签，原用户与成员关系均未复制，旧登录态不能用于企业账本。

| 服务 | 监听地址 | 数据库与运行用户 |
| --- | --- | --- |
| `evowork-enterprise-identity` | `127.0.0.1:8791` | `evowork_identity` v5，`ew_identity` |
| `evowork-business-hub` | `127.0.0.1:8792` | `evowork_business` v7，`ew_business` |

两项服务已启用开机启动。两库在本机 PostgreSQL 18 集群内分别创建，经本机 Unix socket 和 peer 身份验证连接。两个角色均无超级用户、建库、建角色和绕过行级安全的权限，互相没有对方库的 CONNECT 权限。34 张业务表均启用强制行级隔离。

- 当前发布目录为 `/opt/evowork-enterprise/94fd-mvp1`，包含 `identity.mjs`、`business-hub.mjs` 和独立站点 `auth`、`ops`、`console`、`share`。旧版目录保留供回滚与兼容登录使用。更换版本时使用新目录并同步更新服务单元和站点配置。
- systemd 分别加载 `/etc/evowork-enterprise-identity.env` 和 `/etc/evowork-business-runtime.env`。后者与 `/etc/evowork-business-hub.env` 仅供业务服务使用。文件均为 root 所有、权限 0600。备份时应将数据库与身份主密钥分别安全保管，不要输出环境变量、预签名 URL 或令牌。
- 腾讯云 Apache 的账号 HTTPS 虚拟主机在通配代理规则之前排除企业静态页面和资源，再引入 `/etc/apache2/evowork-enterprise.inc`。旧版企业登录页位于 `/enterprise/signin`，登录表单提交到 `/auth/v1/login`。企业换票、公钥、策略、设备、目录和配额使用 `/enterprise/v1/` 下的指定端点，成员资料使用 `/enterprise/tenant/v1/me`。业务服务仅开放 `POST /biz/v1/ledger`。内部接口与运营接口不对外代理。
- 随包 `config/account.json` 的 `company` 地址组用于企业登录及恢复会话。显式设置的 `EVOWORK_WEB_ORIGIN`、`EVOWORK_IDENTITY_ORIGIN` 会覆盖随包配置。正常双空间部署请检查启动环境，避免把企业登录指向旧服务。
- 首批只在账号站点公开业务台账接口。第二批增加了下述独立企业管理站点和运营内网入口。旧库邮箱不会自动获得企业权限。

## 企业开户、管理与邀请

运营平台的 HTTP 隧道入口使用 `zz-evowork-ops.conf`，仅绑定腾讯云的 `127.0.0.1:8793`。在有 SSH 权限的工作站建立本地转发，保持终端连接，再打开 [运营平台](http://127.0.0.1:18793/)。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18793:127.0.0.1:8793 root@43.143.248.70
```

使用运营账号、密码和六位动态口令登录。原始运营引导凭据仍保存在阿里云 ECS 的 `/root/evowork-ops-bootstrap.env`，仅 root 可读。正式账号已初始化，运行服务中不再注入引导凭据。交接时将初始密码与 TOTP 种子分别转存到受保护的凭据库和验证器，避免复制到终端日志、工单或仓库。

1. 在运营平台进入「企业客户」并选择「新建公司」，核对行业、席位、首位管理员邮箱、赠分及订阅权益后开户。邀请服务由企业身份进程提供，通过 systemd 加载 `/etc/evowork-enterprise-mail.env`，SMTP 配置独立于运营和业务进程。
2. 企业认证页按 `/` 构建，设置 `EVOWORK_WEB_ORIGIN=https://auth.nucleant.cn`，邀请链接为 `https://auth.nucleant.cn/invite#token=…`。凭据由页面读取后从地址栏移除。受邀人设置密码后登录。已有企业身份账号使用原密码确认。
3. 管理控制台按 `VITE_AUTH_ORIGIN=https://auth.nucleant.cn` 构建。身份和业务服务均配置 `EVOWORK_CONSOLE_ORIGIN=https://enterprise.nucleant.cn`。回调地址为 `https://enterprise.nucleant.cn/callback`。控制台仅代理换票、企业管理、业务工作记录和成本设置接口。桌面管理入口从 `config/account.json` 的 `company.consoleOrigin` 读取，环境变量可覆盖。
4. 在管理控制台的「组织与成员」邀请成员，分配岗位、权限与席位。完成激活后，从桌面企业空间登录并选择公司。普通成员不能通过管理控制台回调换票。

### 域名、证书与回源

- 新的 `auth`、`share`、`ops` 站点使用[独立虚拟主机模板](../build/enterprise-sites.conf)。将 `__RELEASE__` 替换为发布目录，保留 HTTP ACME 配置。运营后台仅允许本机回环地址，继续用 SSH 隧道访问。分享域名剥离 Cookie，原分享服务的 `EVOWORK_SHARE_ORIGIN` 指向 `https://share.nucleant.cn`，历史链接仍可访问。
- 两台权威 DNS 均返回 `enterprise.nucleant.cn A 43.143.248.70`。腾讯云 Apache 使用 `zz-evowork-console.conf` 和 `/etc/apache2/evowork-console-tls.inc` 提供控制台，HTTP 除了 ACME 验证路径外均以 308 跳转 HTTPS。Certbot 使用 `/var/www/acme`，由 `certbot.timer` 续期，部署钩子 `50-evowork-enterprise-apache` 检查配置后重载 Apache。
- 在 `account.nucleant.cn` 下，企业登录页、企业身份接口及业务台账走腾讯云本机。个人账号和分享继续通过腾讯云 Apache 回源阿里云。腾讯云主机全局 `/etc/hosts` 将账号域名定向到阿里云。企业身份服务通过 systemd 的 `20-local-ledger.conf` 将 `/etc/evowork-enterprise.hosts` 只读挂载到进程的 `/etc/hosts`，单独将该域名解析到 `127.0.0.1`，供成员离职时调用本机 HTTPS 业务台账。调整主机解析时同步检查这两处。
- 在腾讯云检查企业接口时，使用 `curl --resolve account.nucleant.cn:443:127.0.0.1 https://account.nucleant.cn/enterprise/v1/jwks`，避免误测阿里云旧站。

### 腾讯云访问杭州 OSS

在业务进程专用的 `/etc/evowork-business-hub.env` 中保留原 RAM 的受限凭据，使用以下配置。完全移除 `EVOWORK_S3_INTERNAL_BUCKET_URL`，不能赋空字符串。此前[阿里云 ECS 双地址部署](mvp-closeout.md)的内网端点只适用于可达该内网的环境。

```dotenv
EVOWORK_S3_BUCKET_URL=https://nucleant-enterprise.s3.oss-cn-hangzhou.aliyuncs.com
EVOWORK_S3_REGION=cn-hangzhou
```

客户端与业务服务都使用同一私有桶的 S3 兼容公网端点。签名包含域名，签发后不要换成原生 OSS 地址。存储键仍为 `tenants/<tenant_id>/<archive_id>`。服务端回读和报价归档会使用跨云公网流量。

### 腾讯云切换验收

- 使用 PostgreSQL 18 完整备份恢复两个库。源端停服前后数据摘要与恢复时一致，签名公钥摘要一致。两个角色不能互连对方数据库，34 张业务表保留强制行级隔离。
- 公网 TLS 验证通过，控制台首页及回调均返回 200。Chrome 实测登录按钮跳转企业登录表单，携带 S256 挑战与正确回调地址。匿名概览与台账返回 401。公网控制台的运营和内部路径返回 404。运营页面本机返回 200，未认证的公司列表返回 401。原账号站点健康及就绪探针均返回 200。
- 从腾讯云经公网签名回读下文四份历史验收文件，大小及 SHA-256 一致，匿名读取全部返回 403。SMTP 通过 TLS 验证，发件账号认证返回 235，未发送外部邮件。此次未重新执行账号激活、已认证登录和新增文件写入。下文端到端记录来自迁移前的阿里云环境。

切换时正式超级运营员有效，现有测试企业均已暂停。运营员通过运营平台开户并邀请首位管理员，管理员激活后才能登录企业管理控制台。

### 第二批验收记录（迁移前）

使用临时销售运营员经过 TOTP 登录，在部署的运营页创建眼镜制造公司，分配两个席位，初始积分为零。隔离 SMTP 仅接收两个合成地址，真实邮件模板发送两次。首次管理员激活后，通过管理控制台邀请销售成员，成员状态从待接受变为已激活。两封邀请复用均返回 400。生产 SMTP 已验证 TLS 和发件认证，未发送外部测试邮件，未验证外部收件率。

使用独立 Chromium 会话及 Electron 测试进程，验证浏览器登录、桌面回调、PKCE 换票、会话刷新、企业策略签名校验、销售报价台账读取及设备撤销。普通销售成员尝试登录管理控制台返回 403。临时运营员、测试公司和账号已停用，测试会话已清除，未充值。17 个测试文件共 141 项通过，桌面、两个 Web 工程与身份服务类型检查通过。

## 验收证据

验收使用隔离的 Electron 窗口、测试预加载桥与临时凭据存储，登录表单由测试程序调用线上登录接口，确认对话框由测试程序应答。真实执行了桌面登录回调、PKCE 换票、会话刷新、策略验签、`Workbench` 和 `Results` 组件、桌面业务主进程、HTTPS 账本、实时授权、PostgreSQL 和阿里云 OSS。未覆盖正式安装包、系统密钥串、完整应用冷启动和人工浏览器登录。

两轮均新建眼镜报价、提交批准、生成客户版、归档、上传 CSV、从工作成果下载两份文件。第一轮使用环境变量，第二轮移除地址覆盖并使用随包配置。两次撤销设备后，原访问令牌读取台账均返回 403。未登录访问账本返回 401，公网访问内部授权接口返回 403。原站点健康和就绪探针均返回 200。

| 测试单据（V1） | 客户版 Excel 字节数 | 下载内容与业务库一致的 SHA-256 |
| --- | ---: | --- |
| `ef35fc7b-0e04-43d3-b281-02fbeccd4fdd` | 1559 | `2d37c024d420b074bfd54364a0986d909bb9a4e5960388087069b549145fa15c` |
| `72de5683-879d-4d77-a31b-ac7a09bb4121` | 1562 | `3a417802ddd839807d716a31b89dd1f046720dcc2370422ab39dc104dc05d80c` |

两份 24 字节 CSV 的 SHA-256 均为 `45938d62f20dadd449ac15cba07659b91b7e85b1eb905df489ad9cdff781266e`。四条归档记录均已确认。解压并核对两份 Excel 的全部单元格，型号 E2E-A01，数量 3 副，含税单价 128 元，税率 13%，合计 384.00 元，未包含内部成本和差额率。

测试公司和关联测试个人空间已暂停，测试成员已禁用，密码验证信息已清除，许可已撤销，设备数为零。保留合成单据和四个 OSS 对象以供复核。未使用生产业务资料、发送邮件或充值。

## 运维与回滚

1. 在腾讯云用 `systemctl is-active evowork-enterprise-identity evowork-business-hub` 检查服务，用 `apache2ctl configtest` 检查站点，确认 8791、8792、8793 仅监听回环地址。后续发布账号站点时保留企业静态资源排除项、企业路由 Include 和安全响应头，规则应在通配代理之前。
2. 迁移前的腾讯云账号站点配置副本为 `/root/ew-tencent-migration/account.before`。如需回退，先暂停企业写入并备份腾讯云两库。核对切换后的新增记录，存在新增写入时先同步数据。保留身份主密钥、签名密钥、对象与审计记录，禁止同时运行两个可写实例。
3. 切换回其他主机前，先确认目标主机的域名接入、证书、回调、数据库权限、OSS 访问和邀请服务正常。按差异恢复路由并检查 Apache 配置后重载。复测企业登录与台账，并确认个人站点的 `/healthz`、`/readyz` 和 `/v1/jwks` 正常。仅恢复账号站点配置不会迁移数据库或恢复独立控制台。
