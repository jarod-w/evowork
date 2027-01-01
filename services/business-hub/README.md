# 企业业务服务

按 [工业应用 Agent 设计 `4.4](../../docs/design/30-industrial-app-agent.md) 独立部署。运行配置、模板、审批与验证步骤见 [Phase 1b 接入与验收](../../docs/phase-1b.md)。

- [附件存储和杭州 OSS 双地址配置](../../docs/mvp-closeout.md#杭州阿里云-oss-双地址部署) 由 `src/records.ts` 按调用方选择签名地址。
- `src/server.ts` 验证企业令牌及内部授权。每次读取由身份服务核对设备、成员、企业状态和授权版本，确认版本未变时可复用最多 30 秒的授权结果。写入始终重新取权。身份服务不可用时拒绝读写。`src/index.ts` 分派操作并管理事务和幂等。
- `src/schema.ts` 在隔离的 PostgreSQL 库内建表。`src/catalog.ts` 导入商品、期初及单层 BOM。
- `src/documents.ts` 处理草稿、核价、审核、交办与转单，`src/stock.ts` 负责预占、移动平均计价和过账，`src/query.ts` 生成按权限裁剪的视图。
- `test/ledger.test.ts` 使用临时角色与随机 schema 运行。测试凭据与运行服务的凭据需分别配置。
