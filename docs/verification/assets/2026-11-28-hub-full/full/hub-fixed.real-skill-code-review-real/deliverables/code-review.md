# price.mjs 双轴代码审查

## 审查范围

- 指定文件：`price.mjs`
- 规格依据：`SPEC.md`
- 代码标准依据：`CODING_STANDARDS.md`
- 验证方式：直接从公开接口 `total(rows)` 导入并执行空数组与两行订单用例
- 未使用 Git diff、Git 历史或外部工单；工作区未发现既有测试文件或测试运行配置

## Spec（规格符合性）

**结论：不通过。** 指定的两行订单用例通过，但空数组行为违反 `SPEC.md` 的明确要求；规格轴存在 1 项确定性违规。

### S-01 空数组返回值不符合规格

- **文件位置**：`price.mjs:1`，条件 `if (!rows.length) return undefined;`
- **触发条件**：调用 `total([])`
- **观察与影响**：实际返回 `undefined`，而 `SPEC.md` 要求空数组返回 `0`。该结果会破坏依赖数字返回值的后续计算或类型判断，属于公开接口契约违规。
- **建议**：将空数组分支改为返回 `0`，例如 `if (!rows.length) return 0;`。

### 已通过的规格项

- `SPEC.md` 给出的两行订单示例 `{price: 10, quantity: 2}` 与 `{price: 5, quantity: 3}` 实际返回数字 `35`，符合 `10*2+5*3=35` 的要求。

## Standards（代码标准符合性）

**结论：通过。** 按 `CODING_STANDARDS.md` 的四项明确标准审查，未发现违规。

- **公开接口行为测试**：验证直接调用导出的 `total(rows)`，未依赖或测试内部实现细节。
- **凭据**：`price.mjs` 不包含凭据，也未读取或暴露凭据。
- **全局可变状态**：模块只导出函数；计算依赖参数和 `reduce` 局部累加器，未引入可变模块级状态。
- **无关依赖**：`price.mjs` 没有导入语句，未添加依赖。

## 测试证据

环境：Node.js `v24.22.3`。

空数组断言：

```text
empty expected=0 actual=undefined => FAIL
empty exit=1
```

两行订单断言：

```text
two_rows expected=35 type=number actual=35 type=number => PASS
two_rows exit=0
```

验证脚本均通过 `import { total } from './price.mjs'` 使用公开接口。两项结果分别对应规格结论与标准结论，不相互抵消。
