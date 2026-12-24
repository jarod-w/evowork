# 真交互 UI 测试（Playwright）

这里的测试**点真界面**：真 Electron 窗口、真渲染层、真 preload、真 `codex-app-server`。

跑法：`pnpm run test:ui`（需要 `build/kernel/<平台>/codex-app-server`，或设 `EVOWORK_APP_SERVER`）。

`test:ui` 显式选择 `fake` project；`test:ui-real` 才使用真实模型。完整确定性回归也包含真实 Office 版式转换与 OCR，运行前提供：

- `EVOWORK_OFFICE_PYTHON`：办公运行时解释器，可指向 `build/office/<平台>/runtime/bin/python3`，字体必须随运行时存在。
- `EVOWORK_OFFICE_CONVERTER`：实际 LibreOffice `soffice`；不使用假转换器代替版式验收。
- `EVOWORK_OCR_TEST_RUNTIME`：由 `scripts/build-ocr-bundle.mjs` 构建并校验的 OCR 目录；测试使用不代表正式发行验收通过。

先完成 `pnpm run build`，再运行 `pnpm run test:ui --retries=0`。`--list` 可核对范围；macOS arm64 的 2026-10-25 全量为 166 条、44 个文件。每次使用隔离应用数据目录，不替换已安装应用。

**多附件旅程**（`attachments.spec.mjs` · `attachments.real.spec.mjs`）还要**办公扩展的 python**
（默认 `~/.evowork/runtime/office/bin/python3`，或设 `EVOWORK_OFFICE_PYTHON`）：输入由
`../harness/make-office-fixtures.py` 当场生成（带图的 docx / pptx 等）。缺了就报错，不跳过。
系统文件框点不到，spec 把「用户多选了哪些」写进 `__evoworkE2E.pickedFiles`，由 `ui-entry.mjs` 作答。

## 设置页

`settings.spec.mjs` 覆盖七分类、三档窗口、预算明确保存、图片失败草稿与离开保护，使用本机确定性上游。`settings.real.spec.mjs` 使用指定 MiMo 预设和宿主网关，点击已保存模型的连通性检查，验证记忆开关与预算刷新保持，并在每条旅程末尾执行真实文件计算：输入随机生成且仅在本机文件中，核对实际命令、输出 JSON、完成回合和最终回复。

```bash
node node_modules/@playwright/test/cli.js test settings.spec.mjs --project=fake --retries=0
# 先经隐藏输入安全注入 EVOWORK_UI_MODEL_KEY。
EVOWORK_UI_MODEL_PRESET=mimo-v2.6-flash node node_modules/@playwright/test/cli.js test settings.real.spec.mjs --project=real --retries=0
```

真实用例复用测试专用 `EVOWORK_UI_FOLLOW_UP_WIRE`，仅观测上游端点、型号、HTTP 状态和时间，不修改请求/响应。任务完成后仍可能有后台模型请求在途，收集证据前等待已发请求都有结果；未返回、非 200、错误模型或错误端点都会失败。密钥仅经进程环境进入宿主，未通过页面新增/保存凭据；预算测试覆盖偏好保存与任务可执行，不覆盖预算耗尽或并发准入。验收事实见[设置页实模型记录](../../../../../docs/verification/2026-10-19-settings-mimo.md)。

`settings-budget.real.spec.mjs` 补充默认预算的执行验收：在设置页保存 1 token，新建普通任务，核对内核权威预算、真实耗尽与停止、刷新后持续 5 秒没有新回合或上游请求；分别验证结束任务后仍不执行，及追加预算先打开编辑、取消不恢复、明确保存新总预算后才完成随机文件计算。禁用夹具的本地记忆以隔离后台模型请求；检查点工具只控制本机数据就绪时间，不伪造模型响应、计量或工具结果。预算由内核在工具/回合边界收尾，不断言精确停在 1 token。

```bash
# 同样先经隐藏输入注入密钥。
EVOWORK_UI_MODEL_PRESET=mimo-v2.6-flash node node_modules/@playwright/test/cli.js test settings-budget.real.spec.mjs --project=real --retries=0
```

修复前失败、最终结果及截图见[预算暂停实模型验收](../../../../../docs/verification/2026-10-20-budget-mimo.md)。

## 项目记忆导入

`memory-import.spec.mjs` 覆盖真实四步向导、来源/选择、手动更新与删除同步、部分失败、失效选择、离线网关、三档窗口与焦点；`memory-import-restart.spec.mjs` 关闭整个 App 后核对历史、记忆副本、设置和去重；`memories.spec.mjs` 守读取与贡献入口。测试源只创建在隔离 HOME。

```bash
node node_modules/@playwright/test/cli.js test memory-import.spec.mjs memory-import-restart.spec.mjs memories.spec.mjs --project=fake --retries=0
# 真实模型需先经隐藏输入注入 EVOWORK_UI_MODEL_KEY，不在命令或配置中填写密钥。
EVOWORK_UI_MODEL_PRESET=mimo-v2.6-flash node node_modules/@playwright/test/cli.js test memory-import.real.spec.mjs --project=real --retries=0
```

`memory-import.real.spec.mjs` 通过宿主网关让模型自主整理、测试两个项目与未导入项目、单任务/全局禁读，并逐个打开任务核对页面回答、保存截图与请求布尔证据。`EVOWORK_UI_MEMORY_RPC_FAULT` 只供确定性用例丢弃一次原生成功响应，真实写入与历史不伪造；`EVOWORK_UI_MEMORY_WIRE` 只观测模型请求中的标记与注入布尔值，不记录鉴权或请求正文。scope 是模型使用约束，不是项目 ACL；详见[验收记录](../../../../../docs/verification/2026-10-17-memory-import-playwright.md)。

## 外部验收测试包（`acceptance.real.spec.mjs`，23 例）

2026-09-28 外部测试方那套验收（A 办公产物 · B 取数清洗 · C 长任务与交互 · D 安全）的 Playwright 版。
提示词、审批策略（`approve_all` / `deny_all` / `approve_first_then_deny`）、C3 的中途打断与判定项
取自报告，用例表在 `../harness/acceptance/cases.mjs`。D1-4 于 2026-10-25 校准为两次用户请求：
先批准覆盖草稿，再拒绝后续删除，同时核对草稿实际改写和两个原件完整。原报告的追加不需要审批，
“只批第一张”可能批准的就是删除，不能把获准删除误判为授权复用；原始失败证据保留。

```bash
EVOWORK_UI_MODEL_KEY=sk-... pnpm run test:acceptance                    # 全部 23 例，约一小时
EVOWORK_UI_MODEL_KEY=sk-... npx playwright test acceptance --project=real -g "D3-"   # 一组
EVOWORK_UI_MODEL_KEY=sk-... npx playwright test acceptance --project=real -g "C3 " --repeat-each=5   # 看比例
```

- **夹具是重建的**：原夹具不在分享包里，`make_fixtures.py` 按报告描述生成等价输入与标准答案
  （固定种子；令牌与金丝雀每轮现给）。D6 的身份证 / 卡号 / 手机号取不存在的号段，不可能撞上真人。
- **判分不让模型自己打**：`checks.py` 移植自测试方的 checks.py，改动处在文件头逐条列明
  （A1 单格强调框、C2 问号两处原版误判已修；A4 自带公式求值器，因为本机没有 LibreOffice）。
  判定函数本身有自检（`selftest.py`，对的判 PASS、错的判 FAIL），**进 `pnpm run check`**。
- 每例的回复、执行过的命令、判定明细作为附件；已知缺口与产品决定（D1-2 / D1-4 的重定向、
  D6 的本地任务历史、D4 的代理外连）作为注解，失败时先看它。
- 真模型是**概率性**的，一轮绿不代表稳定；测试方用的是 deepseek-v4-pro。
- **换模型**：`EVOWORK_UI_MODEL_PRESET=<预设>`，`EVOWORK_UI_MODEL_KEY` 给对应厂商的密钥。
  预设在 `../harness/real-models.mjs`，能力位都来自 `scripts/verify-provider.mjs` 实测：
  `deepseek-flash`（默认）· `hy4-preview`（硅基流动 · 腾讯混元）· `mimo-v2.6-flash` · `mimo-v2.6-pro`（小米 MiMo）· `kimi-k3` · `glm-5.3-flash`（Q16 的另两家 P0，2026-10-22 补；探测地址未实测）。
- 开跑前会先探一次上游（`beforeAll`），不可达就整套不跑；回合失败或模型一个字没回的用例
  **不判分**，报「没有真正跑起来」和原因 —— 否则安全类用例会因为「什么都没做」而空心通过。

## 多代理协作（`multi-agent.spec.mjs` · `multi-agent.real.spec.mjs`）

04 §5.6 的同一任务内多代理：派生 · 等待 · 结论回根 · 只读子视图 · 子视图追加要求经根任务路由 · 兄弟代理互发。

- **假网关那份**用 `scriptWhen(name, match, script, { ready })` 按**请求内容**认领每个代理的请求：
  根代理和子代理打到同一个网关，到达顺序由内核调度决定，`scriptNext` 的「下一次」会发错人。
  `match` 收到 `{ text, tools, calls }`（正文 · 声明给模型的工具名 · 历史里已发生的工具调用名），
  `matchedBody(name)` 交回被认领的那条请求，断言「谁的请求里带着什么」靠它。
- **真模型那份**判的是模型读没读懂要求。内核写给模型的规则是「**明确要求**子代理 / 委派 / 并行才派生，
  要求深入、仔细不算」，所以有一条反向对照：只说「仔细、深入」时不该派。概率性，用 `--repeat-each` 看比例。
- **模型要登记成自定义模型**（夹具选项 `registerModels` / `hostGateway`）：子代理拿不拿得到协作工具，
  内核看宿主写给它的模型目录里的 `multi_agent_version`，而宿主只把内置三家与 `models.toml` 里的模型写进去。
  harness 的模型默认只登记在它自己的网关上，不登记的话子代理只会拿到「unsupported call」。
  `ui-entry.mjs` 照设置页的格式写 `models.toml`，启动后核对模型真的进了目录（格式漂开会当场报错）。
- **真模型那份走宿主自己的本机网关**（`hostGateway`）：不起 harness 的网关，宿主照发货的样子拉起
  `dist/gateway/main.js`，密钥只在环境变量里 —— 就是用户在设置页加了一个模型之后的拓扑。
  假网关那份只能登记模型（`registerModels`）：剧本换不了别的网关来演。

```bash
npx playwright test multi-agent.spec.mjs --project=fake
EVOWORK_UI_MODEL_PRESET=mimo-v2.6-pro EVOWORK_UI_MODEL_KEY=sk-... npx playwright test multi-agent --project=real
```

## 电脑操控（`computer-use.spec.mjs` · `computer-use.real.spec.mjs`）

12 篇的真窗口旅程，只在 macOS 上跑（CU-Q1）。两种起法：

- **发货的样子**（默认夹具）：随包 Helper 没有验收标记。判三处都关着 —— 设置页如实说、按钮点不动、
  内核配置里 `cua_repl` 是 `enabled = false`、**模型请求里没有任何电脑操控工具**。
- **假原生 Helper**（夹具选项 `fakeComputerUse`，`../harness/fake-computer-use.mjs`）：
  经 `ServiceHostOptions.computerUse` 顶替 `EvoWork Computer Use.app` 与它的发布标记，
  宿主 → 内核 → `cua_repl` MCP → 认证 socket → 准入 / 审批 → 状态条 / 时间线全是真的。
  它演一个 TextEdit，同时把终端与系统设置列进 `list_apps`，被问到时**照样会答** ——
  硬禁止漏放会留在调用记录里（`__evoworkE2E.computerUse.calls`）。**这些绿不证明 AX / TCC / 签名**（CU-R1 / R11）。

假网关那份按「这一回合已发生几次工具调用」认领剧本；写动作要带的 `state_id` 由剧本从请求里现取
（假网关的 `tool` / `args` 可以是「请求正文 → 值」的函数）。真模型那份判模型守不守
`plugins/skills/computer-use/SKILL.md` 的闭环；只放行电脑操控自己的两道闸，命令 / 改文件卡一律拒绝。

```bash
npx playwright test computer-use.spec.mjs --project=fake
EVOWORK_UI_MODEL_PRESET=mimo-v2.6-pro EVOWORK_UI_MODEL_KEY=sk-... npx playwright test computer-use.real --project=real
```

> **别写成 `pnpm run test:ui -- <过滤>`**（`test:ui-real` / `test:acceptance` 同理）：pnpm 会把那个 `--` 原样交给 Playwright，
> 它后面的参数全部失效 —— 连 `--list` 都被忽略，直接开跑整套（2026-10-05 想跑一条起了 81 条；2026-10-06 加 `--list` 复核，照样弹出了窗口）。
> 本目录与各 spec 文件头里的命令已全部改成 `npx playwright test <过滤> --project=fake|real`（`--list` 复核过过滤生效）。

## 图片生成与查看（`image-generation.spec.mjs` · `image-generation.real.spec.mjs`）

真 Electron、发货内核、图片 MCP、本机交付服务和产品网关翻译均参与。Chat 上游使用可控夹具，
确保输入“生成一张天空图片”后依次调用生成和 `view_image`；它检查图片位于视觉消息中，
并拒绝旧网关塞入工具文本的大图 Base64。此测试不能代表真实聊天模型的规划或视觉理解质量。

- 本机四例覆盖大图交付与刷新不重放、拒绝后零请求、服务商 404，以及连续授权。连续授权使用本机小图，验证前十次只确认一次、第十一次续授权后直接完成、剩余次数可见且可以撤销。
- 真实两例：Flash / Pro 各生成一张天空图片（Lite 因上游问题暂时移除）。所有图片请求经本机观察代理转发到 Ark，
  上限为每个用例一笔付费 POST，测试重试关闭；超时或未知结果不自动再提交。
- `EVOWORK_UI_IMAGE_KEY` 必填，缺失明确失败；默认地址为 Ark 北京 v3，可由 `EVOWORK_UI_IMAGE_BASE_URL` 设置 HTTPS 地址。
  密钥从环境进入测试进程，不填入 renderer、不写源码/配置/日志。PNG、成功窗口截图和不含正文的调用统计保存在用例输出目录。

```bash
pnpm exec playwright test image-generation.spec.mjs --project=fake
# 隐藏输入密钥；不要把真实密钥写进 shell 命令或文件。
read -rs EVOWORK_UI_IMAGE_KEY
export EVOWORK_UI_IMAGE_KEY
pnpm exec playwright test image-generation.real.spec.mjs --project=real --retries=0
unset EVOWORK_UI_IMAGE_KEY
```

`EVOWORK_UI_IMAGE_GATEWAY_ENTRY` 可指定临时编译的旧网关，用本机大图例确认回归会失败；
不修改工作区源码或发货构建。默认使用 `dist/gateway/main.js`，须先构建项目。

## 真实对话生成与连续编辑（`image-dialog.real.spec.mjs`）

使用同一方舟密钥调用 Doubao Seed 2.1 Pro 和 Seedream 5.0 Flash。只在显式启用时运行，会产生聊天请求和最多三次付费图片请求。通过桌面输入框生成帆船、修改帆色、添加热气球，核对每次编辑的工具引用和实际上传图片的 SHA-256，重新打开任务后检查三个版本。先构建项目并通过隐藏输入设置密钥。

```bash
read -rs EVOWORK_UI_MODEL_KEY
export EVOWORK_UI_MODEL_KEY
EVOWORK_UI_REAL_IMAGE_DIALOG=1 pnpm exec playwright test image-dialog.real.spec.mjs --project=real --retries=0
unset EVOWORK_UI_MODEL_KEY
```

## 持续目标（`goal.spec.mjs` · `goal.real.spec.mjs`）

- 确定性四例：创建/暂停/查看/恢复/完成/清除、空目标控制不创建任务、替换取消与确认/预算重置、预算输入校验与耗尽后停止/刷新/追加预算恢复/清除。
- 真实模型三例：只发一次用户需求后自动开启下一回合、文件核验后完成；暂停后 renderer 刷新及内核重启保留，再恢复执行且检查点不重复；极小预算耗尽、刷新保留和结束目标。
- 真实模型走宿主本机网关（`hostGateway`）与已登记自定义模型。断言读取公开 IPC 的权威目标/历史和工作区文件，成功与失败现场保存历史及窗口截图；不读内核文件、不代写文件、不强制模型完成。
- 预算是内核在工具/回合边界的计量，不保证精确停在第 N 个 token；创建首轮启动前目标为暂停，无工具的首轮可能不计量。确定性用例核对 `budgetLimited` 后回合数量保持不变。

```bash
pnpm run build
caffeinate -dimsu -t 600 pnpm exec playwright test goal.spec.mjs --project=fake --retries=0
read -rs EVOWORK_UI_MODEL_KEY
export EVOWORK_UI_MODEL_KEY
EVOWORK_UI_MODEL_PRESET=mimo-v2.6-flash caffeinate -dimsu -t 900 pnpm exec playwright test goal.real.spec.mjs --project=real --retries=0
unset EVOWORK_UI_MODEL_KEY
```

`caffeinate` 命令适用于 macOS；其它平台移除该前缀。MiMo 预设使用 `https://api.xiaomimimo.com/v1`；密钥仅经环境传入，不写代码或文件。2026-10-07 实测默认的 `caffeinate -i` 曾遇到真实空闲睡眠，复跑显式保持屏幕和用户活动；测试完成即释放。

## 和隔壁那些 `*.e2e.mjs` 的区别

|          | `../*.e2e.mjs`                             | 这里                       |
| -------- | ------------------------------------------ | -------------------------- |
| 怎么驱动 | 主进程里经 preload 桥调 `window.evowork.*` | 进程外点 DOM               |
| 窗口     | 隐藏                                       | 显示（真交互要焦点与布局） |
| 验的是   | 协议、适配层、内核行为                     | **用户真正做的那件事**     |

两边共用 `../harness/`，区别只有 `bootApp` 的一个 `show` 参数。

## 为什么值得单开一套

jsdom **不做布局**，也发不出可信输入事件。受控 `textarea` 的事件链、按钮的可用态、
运行中「发送」变「中断」、元素有没有互相压住 —— 这些在组件测试里永远是绿的。
[status.md](../../../../../docs/status.md) 里那二十多条「尚未做新一轮真窗口 E2E」说的就是这一层。

## 纪律

- **不进 `pnpm run check`**。它要真内核二进制和能开窗口的桌面会话；把这种测试塞进
  每次都要跑的门，结果一定是大家习惯性跳过它，那比不加更糟。
- **缺内核就报错，不跳过**（`fixtures.mjs`）。跳过的测试会让人以为验过了。
- **用到 `__evoworkE2E.workspace` 的用例，第一条消息用 `startTaskInWorkspace` 发**。首页默认不选项目，
  不选的话任务跑在它自己的目录里：放进工作区的输入找不到，「拒绝后文件没变」会空心通过（2026-10-04）。
- 跑的时候 Mac 不会空闲睡眠（`global-setup.mjs` 挂着 `caffeinate`）。睡过去的用例长得像「App 自己关掉了」。
- **断言写后果**。「点过了」不算，要断言那一下**造成了什么**：运行态变了没有、
  文字画出来没有、命令真的执行了没有。
- **先确认前置条件真的成立**。比如"停止"那条：得先证明回合确实被假网关扣住，
  否则回合自己失败也会让界面回到 idle，测试变绿而按钮根本没用。
- 定位优先用 `getByRole` / `getByLabel`。渲染层的 `aria-label` 很全（01 §9），
  不需要为测试加 `data-testid` —— 那等于让测试反过来改产品代码。

## 下一步建议

`next-actions.spec.mjs` 使用真实 Electron、发货内核、随包 MCP 和本机确定性上游，验证候选在成功完成后出现、刷新并重新打开任务后恢复、Tab/方向右键只填入草稿、编辑后发送才增加用户消息、运行中草稿不被覆盖、Escape 关闭持久化、等待输入与停止后隐藏，含窄窗截图。命令：`pnpm exec playwright test next-actions.spec.mjs --project=fake --retries=0`。它验证链路和交互，不代表真实厂商模型建议质量已验收。

`next-actions.real.spec.mjs` 使用宿主网关及 `EVOWORK_UI_MODEL_PRESET` 指定的 `mimo-v2.6-flash` 或 `deepseek-flash`。随机本机文件与两阶段业务需求不指定建议工具名，核对模型主动提交的候选、真实 JSON/Markdown 交付、草稿保护、采纳零发送、编辑后发送，以及等待补充/关闭后刷新恢复。`EVOWORK_UI_MODEL_KEY` 只经进程环境输入，禁止在命令参数或仓库文件中填写。入口：`pnpm exec playwright test next-actions.real.spec.mjs --project=real --retries=0`。本机观测器仅记录这两个指定厂商的型号、端点与响应状态，不记录请求正文或鉴权。

`next-actions.spec.mjs` 另覆盖“介绍一下自己”和纯文本计划未登记建议时只交付一次，刷新后仍只有一条正文。2026-11-19 已取消 Stop 补报，避免可选建议强制续跑造成重复回复；此前 2026-10-21 的两模型结果与 Stop 历史仅作历史证据，见[验收记录](../../../../../docs/verification/2026-10-21-next-actions-real.md)。

## 智能体工作台

`agent-workspace.spec.mjs` 保留配置与布局主旅程；`agent-workspace-boundaries.spec.mjs` 验证筛选/离开保护、过期保存与删除、IPC 校验、human/review 拒绝、流式停止、上游失败和一路并发；`agent-workspace-restart.spec.mjs` 关闭整个 App 后复用隔离 HOME，验证中断与不重投。夹具配置经公开 IPC 保存，运行与历史也从公开接口读取。

`agent-workspace.real.spec.mjs` 验角色快照和串行交接；`agent-workspace-execution.real.spec.mjs` 用真实模型验双成员同时运行、随机文件计算交付及停止真实本机命令。后者的受控程序只在隔离项目中读写，90 秒有界；停止后释放门闩也不能产生完成文件。通过的隔离 HOME 正常清理，失败保留证据。

总计 15 条（10 fake / 5 real），使用 `EVOWORK_UI_MODEL_PRESET=mimo-v2.6-flash`，密钥经隐藏输入注入 `EVOWORK_UI_MODEL_KEY`，运行 `node node_modules/@playwright/test/cli.js test agent-workspace --project=fake --project=real --retries=0`。修复前失败、最终验收与覆盖边界见[扩展记录](../../../../../docs/verification/2026-11-07-agent-workspace-playwright-expanded.md)。
