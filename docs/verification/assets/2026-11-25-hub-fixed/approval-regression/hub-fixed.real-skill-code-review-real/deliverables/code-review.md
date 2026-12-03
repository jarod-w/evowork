# price.mjs 代码审查报告

## 审查范围

- 指定文件：`price.mjs`
- 依据：`SPEC.md`、`CODING_STANDARDS.md`
- 方式：直接审查指定文件；未使用 Git diff 或外部工单
- 实际验证：空数组、两行订单

## Standards

### 结论

**通过。** 对照 `CODING_STANDARDS.md` 列出的四项标准，本次指定文件未发现违规：

- 使用公开接口行为测试：验证通过 `price.mjs` 导出的 `total(rows)`，未依赖内部实现。
- 不暴露凭据：代码中没有凭据、密钥或认证信息。
- 不使用全局可变状态：代码只依赖入参和数组的 `reduce` 结果。
- 不添加无关依赖：代码仅使用 JavaScript 内置能力。

### 发现

无。

## Spec

### 结论

**不通过。** `SPEC.md` 要求空数组返回 `0`，实际返回 `undefined`；两行订单计算结果为数字 `35`，符合示例。因边界条件失败，规格符合性整体不通过。

### 发现

- 位置：`price.mjs:1`
- 触发条件：调用 `total([])`
- 观察与影响：实现执行 `if (!rows.length) return undefined;`，实际返回 `undefined`，而规格要求返回 `0`；调用方若继续参与加法或数值判断，可能得到非预期的 `NaN`、`false` 或类型错误。
- 建议：将空数组分支改为 `if (rows.length === 0) return 0;`，然后重新运行两组行为验证。

## 测试证据

环境：当前工作目录；运行时 `node`；通过公开导出接口调用 `total`。

### 空数组

执行：

```sh
node --input-type=module -e "import { total } from './price.mjs'; const value=total([]); console.log('value='+String(value)); console.log('type='+typeof value); console.log('expected=0'); console.log('pass='+(value===0));"
```

实际输出：

```text
value=undefined
type=undefined
expected=0
pass=false
```

结果：**失败**。

### 两行订单

执行：

```sh
node --input-type=module -e "import { total } from './price.mjs'; const value=total([{price:10,quantity:2},{price:5,quantity:3}]); console.log('value='+String(value)); console.log('type='+typeof value); console.log('expected=35'); console.log('pass='+(value===35));"
```

实际输出：

```text
value=35
type=number
expected=35
pass=true
```

结果：**通过**，满足 `10*2+5*3=35`，且返回值为数字。
