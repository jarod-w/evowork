# scripts —— 仓库脚本

| 脚本                                                         | 用途                                                                                                                                   | 谁在跑                                                                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [`kernel-drift.mjs`](kernel-drift.mjs)                       | 上游漂移雷达：提交量与影响面 · **F1–F55 断言复核** · 补丁试合并                                                                        | 每日 job（`.github/workflows/kernel-drift.yml`）+ 每个 PR + 本地                                                         |
| [`kernel-assertions.json`](kernel-assertions.json)           | F1–F55 的**机器可读孪生体**                                                                                                            | 上面那个脚本读它                                                                                                         |
| [`kernel-contract.mjs`](kernel-contract.mjs)                 | K2 协议形状自检：我们发的 JSON 对不对得上内核真正接受的形状                                                                            | **`pnpm run check`** + CI                                                                                                |
| [`patch-budget.mjs`](patch-budget.mjs)                       | K1 补丁预算自检（≤5 文件 / ≤500 行 + 说明文件）                                                                                        | **`pnpm run check`** + CI                                                                                                |
| [`gen-third-party-notices.mjs`](gen-third-party-notices.mjs) | 生成 / 校验 `THIRD_PARTY_NOTICES.md`（K5）                                                                                             | **`pnpm run check`**（`--check`）+ CI + 依赖变更时                                                                       |
| [`verify-provider.mjs`](verify-provider.mjs)                 | 用**真实 endpoint** 核对一家 provider 的流式语义（U2）                                                                                 | 拿到某家 key 之后跑一次；**不进 `pnpm run check`**（要网络、要钱）                                                       |
| [`verify-kernel-egress.mjs`](verify-kernel-egress.mjs)       | 用**发货内核 + 随包模板**真起一次，按内核日志判它想往哪儿发请求：OpenAI 侧一律失败，未登记目的地失败（K6 / K7，F54 / F55）             | **升级内核后**跑一次；`--config` 可验任意一份配置；不要密钥，**不进 `pnpm run check`**（要先编出内核）                   |
| [`review-sessions.mjs`](review-sessions.mjs)                 | **本机会话复盘**：读本机内核的会话记录，统计回合结局、上下文峰值、策略拦截、翻产品内部、临时文件落点、同一件事反复做、记忆里的注入文本 | 改完 Craft 指令 / 技能 / 网关后跑；**默认不输出对话原文**（`--with-text` 才有）；不进 `pnpm run check`（读的是本机数据） |
| [`build-upgrade-fixture.mjs`](build-upgrade-fixture.mjs)     | 用**某个版本自己的代码**生成升级兼容夹具（库 + 内核配置），在线升级提案 §4 A2                                                          | **发版时**跑一次：`node scripts/build-upgrade-fixture.mjs WORKTREE v<新版本>`；漏了 `upgrade-compat.test.ts` 会红        |
| [`update-signing.mjs`](update-signing.mjs)                   | 更新清单签名：`keygen`（私钥进钥匙串或 0600 文件）· `sign`（写 `signatures/<sha256>.sig`），在线升级提案 §4 B3                         | 发版的人在发版机上；`publish-release.mjs` 也调它                                                                         |
| [`publish-release.mjs`](publish-release.mjs)                 | 把 `dist/release/` 发到更新源：先查八项、再按「安装包 → 签名 → 清单」上传，在线升级提案 §4 B2                                          | 发版时；`--dry-run` 只查不传                                                                                             |

## 改完 agent 行为之后的固定复盘（2026-10-22）

改 `config/modes/*.md`、随包技能、网关翻译或策略包之后，按顺序做三件事，结果记进 `docs/verification/`：

1. **本机会话复盘**：`node scripts/review-sessions.mjs --since <改动那天>`。看「值得看的模式」那张表比上次多了还是少了，
   尤其是策略拦截、翻 App 安装包、在工作区里建临时目录、单次上下文 > 100K、同一件事反复做。
2. **验收集，每个 P0 模型各一遍**：`EVOWORK_UI_MODEL_PRESET=<deepseek-flash | kimi-k3 | glm-5.3-flash> EVOWORK_UI_MODEL_KEY=… node node_modules/@playwright/test/cli.js test acceptance --project=real --retries=0`。
   与上一轮比，新增的失败先看是不是夹具问题（2026-10-22 就有两处空心通过）。
3. **关键行为看比例**：身份 / 技能列表 / 安装指引 / 纪律几条加 `--repeat-each=5`，记「几过几」，不记「过了」。

产物质量（U1）另跑 `u1-artifacts.real.spec.mjs`，它备齐产物与评分表，**分数要人打**（见 08 §5.4）。

## 为什么形状要机器比对，而不是靠断言

`node scripts/verify-goal.mjs` 使用发货的真内核、产品宿主/适配层和本机假网关，核对目标自动续跑、模型完成工具、暂停/恢复/清除、跨内核重启的持久化与预算耗尽。先运行 `pnpm run build`；可通过 `EVOWORK_APP_SERVER` 指定带当前补丁 provenance 的内核。探针隔离在临时目录，不需要厂商密钥；它不替代真模型质量或真窗口验收。

`kernel-assertions.json` 守的是「**我们已经知道要看的东西**还在不在」—— needle 式：
某个字符串是否仍存在于某个内核文件里。它拦不住「内核新加了一个必填字段」
或者「某个枚举换了拼法」，因为没人会为一个还不知道存在的字段写断言。

2026-09-26 那次排查里，同一类缺陷有 **13 处**，`kernel-assertions.json` **一条都发现不了**：

| 症状                                | 用户看到的                                              |
| ----------------------------------- | ------------------------------------------------------- |
| `turn/interrupt` 漏 `turnId`        | 「停止」按钮从来没成功过一次，弹窗里只有一个裸 `-32600` |
| `thread/list` 的 `sortKey` 写成驼峰 | 一致性校正每十分钟失败一次，**而且没有任何日志**        |
| 权限审批回错形状                    | 点「允许」和点「拒绝」授予的东西一样多：都是零          |

前两种是 -32600；第三种更坏 —— 内核**根本不报错**，`unwrap_or_else` 兜个默认值继续跑。

所以 `kernel-contract.mjs` 换一条路：**直接读内核的 Rust 结构体**，按
`Option<>` / `#[serde(default)]` / `rename_all` / `rename` 算出每个字段在线上
是否必填、叫什么名字，再和我们声明的形状逐条对。它不依赖任何我们手写的镜像，
所以不会过期 —— 上游改字段名的那一刻，`pnpm run check` 就红。

形状写在脚本里的 `OUTGOING` / `INCOMING` / `REPLIES` 三张表，而不是从 TS 里正则抠 ——
**会误报的检查最后一定被关掉**。表和代码脱节由 `checkCoverage()` 兜：
新增一个调用点却不登记，检查就失败。

## 为什么断言要有机器孪生体

CLAUDE.md §1 要求「凡是设计文档里带 `path:line` 的断言，动手前都要重新核对」。这条纪律
在 237 个提交的漂移量下必然失效 —— 不是因为人不守规矩，而是因为没人每天做这件事。

所以把它变成 CI 的活：`kernel-assertions.json` 是 `docs/design/README.md §4` 的孪生体，
改一边必须改另一边。脚本区分三种结果：

- **OK** —— 断言成立且行号未变
- **LINE-MOVED** —— 断言成立、行号漂了（**常态，不算失败**，只提示更新文档）
- **BROKEN** —— needle 消失、枚举变体数变化、或 `mustNotHave` 的字段出现了。
  这意味着**设计文档里的某条判断可能已被上游推翻**，每日 job 会开 issue。

BROKEN 不总是坏消息：比如 `thread/list` 哪天真加了状态过滤参数，F8 会 BROKEN，
而结论是我们可以**删掉**一部分自建投影逻辑。

## `verify-provider.mjs` 的两条纪律

1. **只打印形状，不打印正文。** 它不是网关，但如果它把响应正文打到终端再被贴进 issue，
   Q14 的「不落盘正文」就等于没有。唯一的例外是错误 `code` —— 那本来就是我们要映射的枚举值。
2. **断言写的是"与能力表一致"，不是"我以为的样子"。** 第一版写成"非推理型号不吐
   `reasoning_content`"，对 `deepseek-v4-flash` 报了红 —— 而那不是缺陷，是那个名字带 flash
   的模型确实会推理。判据应当是能力表与上游是否一致，因为不一致才会让翻译层丢东西。

```bash
EVOWORK_PROBE_KEY=... node scripts/verify-provider.mjs \
  --base https://api.deepseek.com --model deepseek-flash --reasoning true
```

## `build-upgrade-fixture.mjs` 为什么要用旧代码建库

迁移第 1 版 `createTables` 用的是**当前**的建表语句，所以全新的库永远是最新形状 ——
「全新库 + 现在的代码」测不出任何升级问题。有人直接改了 `schema.ts` 的 DDL 却没加迁移，
新用户没事，老用户的库缺一列。只有用那个版本自己的 `openStore` 建出来的库才看得见这件事。

脚本用 `git archive` 取出那个 ref 的 `services/store` 与它依赖的两个包，用 esbuild 打成生成器跑一次，
**不 checkout、不动工作树**（多个会话共用这一棵工作树）。每张表按列自省写一行固定的样例值，
重跑结果相同。`upgrade-compat.test.ts` 拿这些夹具判三类事：表结构与全新安装逐列相同、
那一行的每一列都还在、内核配置模板的每个根键迁移后都有。

第三类是 2026-10-02 生成第一批夹具时立刻抓到的真缺陷：0.0.1 / 0.0.2 的配置没有根键
`default_permissions`，现在的内核对 `config/read`、`plugin/list` 等四个方法直接回 -32603
（插件页因此是空的）。修法是 `service-host.ts` 的 `migrateDefaultPermissions`。

## 完整办公运行时（08 §4）

macOS 和 Windows 同架构执行 `pnpm run package` 时先验收，成品缺失、版本过旧或损坏时自动重建。
可设置 `EVOWORK_OFFICE_BUNDLE` 指定离线包。`--dry-run` 只检查。
Linux 打包前在目标架构运行 `node scripts/build-office-runtime.mjs`，
可使用 `--bundle <离线解释器与wheel目录>` 或 `--from-runtime <完整已安装目录>`。
输出 `build/office/<os>-<arch>/runtime/`，搬迁后验证解释器、包版本、模块与字体。
最终验收未通过时停止打包。`verify-packaged-app.mjs` 验证实际随包成品向全新目录本地部署、零下载、零 pip。


### 内核复核版本

默认抓取并检查 `origin/main`。使用 `--no-fetch` 检查本地 HEAD 的提交内容。每日任务在完整 main 签出上加 `--from-release` 统计相对发货内核的提交量。脚本把选定版本导出到临时目录，先执行断言，再按构建顺序直接应用补丁，结束后删除副本。源码缺失、抓取失败、断言失效和补丁冲突都应让 CI 失败。

断言的 `also` 列出同一行为涉及的其他文件或局部分支，每项都必须成立。当前版本的结论和路径见 [设计文档 §4](../docs/design/README.md#4-内核实测核对结果)。发布内核升级时需要一并检查 desktop-build 的 CODEX_REV、kernel-patches.mjs、补丁、协议契约和第三方声明。
