# ECS 企业业务服务与归档验收

本次部署基于 `09a6f4a2` 和工作区中 `services/business-hub/src/records.ts` 的 OSS 双地址改动。上线范围是桌面企业登录、授权、业务台账与附件归档。桌面源码增加了企业入口，尚未发布桌面安装包。

## 身份边界

现有账号站点为 `https://account.nucleant.cn`。原来的 `evowork-identity` 仍使用 SQLite，在回环地址 8788 提供个人、分享和审计所依赖的身份能力。它没有企业设备授权查询接口。桌面企业空间采用同一站点下的 PostgreSQL 企业身份服务。两者独立签发和验签，原用户与成员关系均未复制，旧登录态不能用于企业账本。

| 服务 | 监听地址 | 数据库与运行用户 |
| --- | --- | --- |
| `evowork-enterprise-identity` | `127.0.0.1:8791` | `evowork_identity` v5，`ew_identity` |
| `evowork-business-hub` | `127.0.0.1:8792` | `evowork_business` v7，`ew_business` |

两项服务已启用开机启动。两库在本机 PostgreSQL 18 集群内分别创建，经本机 Unix socket 和 peer 身份验证连接。两个角色均无超级用户、建库、建角色和绕过行级安全的权限，互相没有对方库的 CONNECT 权限。34 张业务表均启用强制行级隔离。

- 部署目录为 `/opt/evowork-enterprise/09a6f4a2-oss1`。在目录中执行 `sha256sum -c SHA256SUMS` 核对构建产物。身份入口按项目约定命名为 `identity/main.js`，与 `identity.mjs` 为同一文件的硬链接。更换版本时使用新目录并同步更新服务单元。
- systemd 分别加载 `/etc/evowork-enterprise-identity.env` 和 `/etc/evowork-business-runtime.env`。后者与 `/etc/evowork-business-hub.env` 仅供业务服务使用。文件均为 root 所有、权限 0600。备份时应将数据库与身份主密钥分别安全保管，不要输出环境变量、预签名 URL 或令牌。
- Apache 的 HTTPS 虚拟主机引入 `/etc/apache2/evowork-enterprise.inc`。企业登录页位于 `/enterprise/signin`，登录表单提交到 `/auth/v1/login`。企业换票、公钥、策略、设备、目录和配额使用 `/enterprise/v1/` 下的指定端点，成员资料使用 `/enterprise/tenant/v1/me`。业务服务仅开放 `POST /biz/v1/ledger`。内部接口与运营接口不对外代理。
- 随包 `config/account.json` 的 `company` 地址组用于企业登录及恢复会话。显式设置的 `EVOWORK_WEB_ORIGIN`、`EVOWORK_IDENTITY_ORIGIN` 会覆盖随包配置。正常双空间部署请检查启动环境，避免把企业登录指向旧服务。
- 企业控制台回调使用不可用的占位源 `https://console.invalid`。未部署企业控制台和运营开户站点，未开通运营账号、实际企业席位或 SMTP。启用这些能力前按 [Phase 1a](phase-1a.md) 配置独立站点、真实回调源和邮件，并验证邀请链接。不要按旧库邮箱自动授予企业权限。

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
