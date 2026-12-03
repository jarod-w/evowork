# `price.mjs` 双轴代码审查

- 审查日期：2026-11-25
- 审查文件：`price.mjs`
- 审查依据：`SPEC.md`、`CODING_STANDARDS.md`
- 审查方式：指定文件静态审查，并通过公开接口 `total(rows)` 执行行为验证；不依赖 Git diff、提交历史或外部工单。

## Standards 结论

**通过。** 按 `CODING_STANDARDS.md` 列出的四项标准，未发现违规。

### 检查记录

| 标准 | 观察与证据 | 结论 |
| --- | --- | --- |
| 使用公开接口行为测试 | 验证通过 `import { total } from './price.mjs'` 调用导出的 `total`，没有绕过公开接口 | 符合 |
| 不暴露凭据 | `price.mjs:1` 不读取环境变量、文件、网络或凭据数据 | 符合 |
| 不使用全局可变状态 | `price.mjs:1` 仅使用参数 `rows` 与 `reduce` 的局部累计值，没有模块级可变变量 | 符合 |
| 不添加无关依赖 | `price.mjs:1` 没有 `import`、`require` 或其他依赖声明 | 符合 |

### Standards 发现

未发现需要整改的代码标准问题。单行函数体和短变量名不是 `CODING_STANDARDS.md` 明示的违规项，因此不作为缺陷报告。

## Spec 结论

**不通过。** 两行订单符合示例，但空数组返回 `undefined`，违反“空数组返回 0”的明确验收条件。

### 发现：空数组返回值不符合规格

- 文件位置：`price.mjs:1`
- 触发条件：调用 `total([])`
- 观察与影响：函数命中 `if (!rows.length) return undefined;`，实际返回 `undefined`，而规格要求返回数字 `0`。该结果会直接违反公开接口契约，并可能使后续依赖数值合计的计算得到非预期结果。
- 建议：删除空数组的 `undefined` 提前返回，让 `reduce` 使用初始值 `0`；等价的最小修改是移除 `if (!rows.length) return undefined;`。

### 规格验证记录

#### 空数组

执行：

```sh
node --input-type=module -e "import { total } from './price.mjs'; const actual = total([]); const pass = Object.is(actual, 0); console.log(JSON.stringify({case:'empty',expected:0,actual:String(actual),type:typeof actual,pass})); if (!pass) process.exitCode = 1;"
```

实际输出（退出码 `1`）：

```text
{"case":"empty","expected":0,"actual":"undefined","type":"undefined","pass":false}
```

结果：**失败**。

#### 两行订单

执行：

```sh
node --input-type=module -e "import { total } from './price.mjs'; const rows=[{price:10,quantity:2},{price:5,quantity:3}]; const actual = total(rows); const pass = Object.is(actual, 35) && typeof actual === 'number'; console.log(JSON.stringify({case:'two_rows',expected:35,actual,type:typeof actual,pass})); if (!pass) process.exitCode = 1;"
```

实际输出（退出码 `0`）：

```text
{"case":"two_rows","expected":35,"actual":35,"type":"number","pass":true}
```

结果：**通过**，与 `SPEC.md` 示例 `10*2+5*3=35` 一致，且返回类型为数字。

## 总结

- Standards：**通过**，未发现 `CODING_STANDARDS.md` 所列标准的违规。
- Spec：**不通过**，空数组验收失败；两行订单验收通过。
- 两个维度独立判定，标准合规不抵消规格缺陷。
