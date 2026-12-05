# packages/sensitive —— 敏感信息检测、仿真与流式还原

设计：[26 · 敏感信息保护](../../docs/design/26-sensitive-data-protection.md) · 总纲 D12 / SD-Q1–SD-Q15

跨层共享纯函数库：**无网络、无存储、无 Node 专属依赖**，可在云端（`services/identity`、`services/gateway`）与浏览器（`apps/web` 纯前端试跑）中以完全一致的算法运行，并为未来本机网关执行（方案 A）预留 `SensitiveKeyProvider` / `SensitivePolicyProvider` 接口。

## 模块职责

- `crypto.ts`：纯 TypeScript 实现的 SHA-256 / HMAC-SHA256 / HKDF-SHA256，与 `node:crypto` 字节级一致，确保无状态确定性仿真在服务端与浏览器端行为相同。
- `aho-corasick.ts`：多模式自动机，服务自定义词典检测与流式 SSE 还原。
- `detectors.ts`：10 类中国大陆/通用内置检测器（含 GB 11643、Luhn+BIN、GB 32100 校验与上下文词）、自定义词典、安全受限自定义正则、例外名单与重叠裁决。
- `generators.ts`：同类型、同格式、重算校验位的确定性仿真生成器、占位符与不可逆部分打码。
- `mask.ts`：`ResponsesRequest` 字段级遮蔽、SD-Q6 末条拦截 vs 历史降级打码、SD-Q12 `blockImages` 开关与有界条目摘要 LRU 缓存。
- `restore.ts`：SSE 帧与 `ResponsesEvent` 流式还原（含跨 chunk 拆分还原、分隔符变体还原、JSON 工具调用参数还原与 `delta === done` 不变式）。
- `policy.ts`：策略校验、正则安全白名单、非内容汇总头 `x-evowork-sensitive-summary` 编解码。
- `engine.ts`：统一 `SensitiveStage` 执行封装与 `(tenant, policyVersion)` 规则编译缓存。
