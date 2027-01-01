# ECS 企业业务服务与归档验收

首批部署基于 `09a6f4a2` 和 OSS 双地址改动。第二批基于 `b93b9fcc` 和企业邀请、认证路径、管理控制台入口改动。桌面源码增加了企业入口，尚未发布桌面安装包。

## 身份边界

现有账号站点为 `https://account.nucleant.cn`。原来的 `evowork-identity` 仍使用 SQLite，在回环地址 8788 提供个人、分享和审计所依赖的身份能力。它没有企业设备授权查询接口。桌面企业空间采用同一站点下的 PostgreSQL 企业身份服务。两者独立签发和验签，原用户与成员关系均未复制，旧登录态不能用于企业账本。

| 服务 | 监听地址 | 数据库与运行用户 |
| --- | --- | --- |
| `evowork-enterprise-identity` | `127.0.0.1:8791` | `evowork_identity` v5，`ew_identity` |
| `evowork-business-hub` | `127.0.0.1:8792` | `evowork_business` v7，`ew_business` |

两项服务已启用开机启动。两库在本机 PostgreSQL 18 集群内分别创建，经本机 Unix socket 和 peer 身份验证连接。两个角色均无超级用户、建库、建角色和绕过行级安全的权限，互相没有对方库的 CONNECT 权限。34 张业务表均启用强制行级隔离。

- 业务服务部署目录为 `/opt/evowork-enterprise/09a6f4a2-oss1`。当前企业身份服务及三个站点目录为 `/opt/evowork-enterprise/b93b9fcc-onboard1`，包含 `identity/main.js`、`auth`、`ops`、`console`。分别在两个目录执行 `sha256sum -c SHA256SUMS` 核对构建产物。更换版本时使用新目录并同步更新服务单元和站点配置。
- systemd 分别加载 `/etc/evowork-enterprise-identity.env` 和 `/etc/evowork-business-runtime.env`。后者与 `/etc/evowork-business-hub.env` 仅供业务服务使用。文件均为 root 所有、权限 0600。备份时应将数据库与身份主密钥分别安全保管，不要输出环境变量、预签名 URL 或令牌。
- Apache 的 HTTPS 虚拟主机引入 `/etc/apache2/evowork-enterprise.inc`。企业登录页位于 `/enterprise/signin`，登录表单提交到 `/auth/v1/login`。企业换票、公钥、策略、设备、目录和配额使用 `/enterprise/v1/` 下的指定端点，成员资料使用 `/enterprise/tenant/v1/me`。业务服务仅开放 `POST /biz/v1/ledger`。内部接口与运营接口不对外代理。
- 随包 `config/account.json` 的 `company` 地址组用于企业登录及恢复会话。显式设置的 `EVOWORK_WEB_ORIGIN`、`EVOWORK_IDENTITY_ORIGIN` 会覆盖随包配置。正常双空间部署请检查启动环境，避免把企业登录指向旧服务。
- 首批只在账号站点公开业务台账接口。第二批增加了下述独立企业管理站点和运营内网入口。旧库邮箱不会自动获得企业权限。

## 企业开户、管理与邀请

运营平台使用 `zz-evowork-ops.conf`，仅绑定 ECS 的 `127.0.0.1:8793`。在有 SSH 权限的工作站建立本地转发，保持终端连接，再打开 [运营平台](http://127.0.0.1:18793/)。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18793:127.0.0.1:8793 root@47.114.45.193
```

使用运营账号、密码和六位动态口令登录。运营引导凭据保存在 ECS 的 `/root/evowork-ops-bootstrap.env`，仅 root 可读。正式账号已初始化，运行服务中不再注入引导凭据。交接时将初始密码与 TOTP 种子分别转存到受保护的凭据库和验证器，避免复制到终端日志、工单或仓库。

1. 在运营平台进入「企业客户」并选择「新建公司」，核对行业、席位、首位管理员邮箱、赠分及订阅权益后开户。邀请服务由企业身份进程提供，通过 systemd 加载 `/etc/evowork-enterprise-mail.env`，SMTP 配置独立于运营和业务进程。
2. 企业认证页按 `/enterprise/` 构建，邮件链接使用 `/enterprise/invite#token=…`。凭据由页面读取后从地址栏移除。受邀人设置密码后登录。已有企业身份账号使用原密码确认。
3. 管理控制台按 `VITE_AUTH_ORIGIN=https://account.nucleant.cn/enterprise` 构建。身份和业务服务均配置 `EVOWORK_CONSOLE_ORIGIN=https://console.nucleant.cn`。回调地址为 `https://console.nucleant.cn/callback`。控制台仅代理换票、企业管理、业务工作记录和成本设置接口。桌面管理入口从 `config/account.json` 的 `company.consoleOrigin` 读取，环境变量可覆盖。
4. 在管理控制台的「组织与成员」邀请成员，分配岗位、权限与席位。完成激活后，从桌面企业空间登录并选择公司。普通成员不能通过管理控制台回调换票。

### 域名与证书

2027-01-01 首次验收期间，权威 DNS 尚未返回 `console.nucleant.cn` 的 A 记录。企业管理站点通过临时回环 HTTPS 路由和独立测试证书完成验收。该临时路由和证书已移除，公网签发与访问需另行核对。

- ECS 已配置 `zz-evowork-console.conf` 的 HTTP 证书验证入口及 `/etc/apache2/evowork-console-tls.inc`。仅在目标域名 A 记录单独指向 `47.114.45.193` 且没有额外 AAAA 记录时开始签发。发布脚本使用现有 Certbot 账号和 webroot，随后启用 HTTPS，检查管理页、回调、匿名访问拒绝、内部接口隔离和旧站健康。证书更新时通过 deploy hook 重载 Apache。
- 一次性任务 `evowork-publish-console.service` 在 2027-01-01 10:43（北京时间）启动，每五分钟检查一次，最长等待 24 小时。用 `journalctl -u evowork-publish-console.service --no-pager` 查看结果。任务超时或 ECS 重启后，确认解析再运行 `/usr/local/sbin/evowork-publish-console`。以外网可信 HTTPS、浏览器登录和控制台概览正常为公网验收依据。
- 如需回滚第二批服务，先停止等待中的发布任务，再停用新增的两个 Apache 站点。从 `/root/ew-onboard-backup` 对照恢复账号站点 Include、企业身份单元、企业身份及业务运行配置，移除新增的邮件配置引用。先检查后重载 Apache，执行 `systemctl daemon-reload` 并重启两项企业服务。保留数据库、账号、密钥与审计记录。首批服务整体下线步骤见文末。

### 第二批验收记录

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

1. 用 `systemctl is-active evowork-enterprise-identity evowork-business-hub` 检查新服务，用 `apache2ctl configtest` 检查代理。核对新服务仅绑定回环地址。后续发布现有账号站点时保留企业路由的 Include。
2. 如需下线，先从账号站点 HTTPS 虚拟主机移除这一条 Include。变更前备份为 `/root/evowork-pre-hub-09a6f4a2/site.conf`，若站点已有后续改动，只对照差异移除本次接入。运行 `apache2ctl configtest && systemctl reload apache2`，复查原站点的 `/healthz`、`/readyz` 和 `/v1/jwks`。
3. 确认业务流量已停止后，运行 `systemctl disable --now evowork-business-hub evowork-enterprise-identity`。保留两库、密钥和对象，避免误删或丢失解密能力。原账号、分享和审计服务无需停止。
