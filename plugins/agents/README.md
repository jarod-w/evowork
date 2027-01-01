# agents —— 专家角色包（M7 / 05 §5 / 30 §3.1）

放 `*.toml`（`agent-roles` 格式 + `[interface]` 展示段）。

- 工业进销存随包预置 4 个角色包：`psi-sales-quote.toml`（销售核价专员）、`psi-purchase.toml`（采购比价专员）、`psi-inventory.toml`（仓管备料专员）、`psi-finance.toml`（业财对账专员）。
- 通用办公专家不铺演示数据；用户可在「技能·连接器 → 专家」里新建，或把 TOML 放到 `~/.evowork/agents/`。
