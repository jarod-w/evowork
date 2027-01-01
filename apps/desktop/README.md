# apps/desktop —— 桌面壳与三栏 UI（L4）

| 项       | 值                                                                                                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 里程碑   | M2 前端 MVP（10 人周）                                                                                                                                                                                                                                |
| 设计     | [01 UI 设计系统](../../docs/design/01-ui-design-system.md) · [02 信息架构](../../docs/design/02-information-architecture.md) · [03 首页与输入区](../../docs/design/03-home-and-composer.md) · [04 任务工作台](../../docs/design/04-task-workspace.md) |
| 技术选型 | **Electron**（Q23）+ **React + TypeScript + Vite**（Q24），37 个组件全自建、token 驱动、不引 UI 库                                                                                                                                                    |

Q1=A 之后它同时是**本机服务的宿主**：`services/*` 的本机模块跑在 Electron 主进程里（09 §1
的决策：不单独拆进程 —— 这些服务的状态加起来就是一个 sqlite 加几个 watcher，拆进程要多付
IPC、崩溃恢复、双向同步三份复杂度，收益为零）。

**两条硬纪律**：

1. **只说 app-server JSON-RPC v2**（K2）。渲染层不直连协议，一律经 `services/kernel-adapter`
   的语义化 API —— 前端直连实验方法是破 K2 最常见的方式（Q27 单列 M2a 就是为了防这件事）。
2. **零字面量样式**（01 §9 验收项 1）。颜色与 px 一律走 token；`eslint` 里的
   `@evowork/no-style-literals` 会拦。第 38 个组件出现前先补进 01 §5。

---

## 目录导览

```
src/
  main/
    service-host.ts   本机服务宿主：先开库 → 起内核 → 对账（09 §1 / §4）
    bootstrap.ts      Electron 引导。**electron 是注入的**，见文件头注释
    secret-store.ts   密钥库（Q34=A / M10a）：safeStorage → secrets.bin 密文。
                      **没有读回明文的方法**；钥匙串不可用时拒绝写入，不静默写明文
    app-config.ts     `~/.evowork/app.toml`：`mode` = 默认模型的上游在哪（D11）。
                      **拓扑的真源** —— URL 反推只剩这里的一次性兼容读取
    model-access.ts   「模型接入」状态机：密钥 · 令牌 · 拓扑 · 自定义模型 · 第②层策略
    custom-models.ts  `~/.evowork/models.toml`（**只有元数据，没有密钥**）
  preload/
    index.ts          渲染进程与主进程之间唯一的通道；暴露面被测试钉住
  renderer/
    app.tsx           外壳：任务（首页 / 工作台）与项目 · 资料库 · 自动化 · 审计 · 目录等视图切换（不引 router）
    views/
      home.tsx            首页：Hero · 场景 · chips · Composer · 案例位（03）
      task-workspace.tsx  三栏工作台（04）
      sidebar.tsx         任务列表 · 六组筛选 · 行操作（04 §3）· 「更多」菜单（02 §4.7）
      agent-workspace.tsx 智能体本机配置、真实任务与团队运行监控（24）
      settings.tsx        设置页七个分类（11 §4.4）：模型标签、记忆与导入、真实保存反馈与未保存草稿保护
    components/
      composer.tsx        首页与任务页**共用**的输入区（03 §4）
      menu.tsx            Menu / Popover / InlineSelect / ModelSelect
      item-renderers.tsx  19 类 ThreadItem（F13）
      approval-card.tsx   四类审批卡（10 §3）
      changes-view.tsx    结果区「变更」（04 §6.3）
      primitives.tsx      01 §5 的基础件
    styles/app.css    只允许 var(--token)，由 test/styles.test.ts 守着
```

## 这一层里"改错了不会立刻报错"的几处

它们都各自配了测试，改动前先看那条测试在断言什么：

| 位置                                | 约束                                                  | 改错的表现                             |
| ----------------------------------- | ----------------------------------------------------- | -------------------------------------- |
| `bootstrap.ts` 的 `WINDOW_SECURITY` | 五项安全参数（R5）                                    | 没有任何开发期症状，只在被注入那天出事 |
| `composer.tsx` 的 `detectTrigger`   | `/` 只在行首触发                                      | `~/work/a.md` 里的斜杠弹出技能菜单     |
| `composer.tsx` 的审批三档           | Q45：完全访问要二次确认；帮我批准未接通时禁用并给原因 | 静默降成请求批准，用户以为在用另一档   |
| `sidebar.tsx` 的 `onVisibleChange`  | 只报可见页（04 §3.4 第②步）                           | "筛出 800 条"变成 800 个 `thread/read` |
| `changes-view.tsx` 的 `REVERT_COPY` | 撤销动磁盘、回滚不动                                  | 两句文案拼反 → 用户丢文件              |
| `app.tsx` 的 `mergeItem`            | 同 id 覆盖且**保持原位置**                            | 流式更新时消息跳到列表末尾             |
| `app.tsx` 切任务                    | 调 `openTask` 拉历史（04 §9）                         | 已完成任务打开后对话区是「还没有消息」 |

## 还没做的

- **签名公证**：Electron 入口（`main/electron-entry.mjs`）与打包（`scripts/package.mjs`）已落地，
  签名公证仍等 P0-5 的证书（U4）。
- 语音输入（03 §4.7）、虚拟滚动。

## 账号服务与在线验收（2026-10-31）

「设置 → 账号」提供浏览器登录与注册。地址读取随包 `config/account.json`，默认指向当前部署的
`https://account.nucleant.cn`。企业登录与会话恢复优先使用配置中的 `company` 地址组，当前为同站点的 `/enterprise`。单站部署可省略该组。环境变量 `EVOWORK_WEB_ORIGIN` / `EVOWORK_IDENTITY_ORIGIN` 可覆盖两种空间的地址。
读取地址不会触发网络请求，未登录仍不自动访问账号服务。

登录在系统浏览器输入密码，经 PKCE 和本机 loopback 返回；注册验证和密码重置保留授权上下文，
十五分钟内可继续原来的客户端登录。refresh 进系统密钥库，access 只在内存。
到期前一分钟自动旋转令牌，通过父子进程 IPC 更新网关，不重启或中断已开始的流。
网络暂时失败每三十秒重试；明确吊销时清会话；登出和关闭后在途响应不能恢复登录。

显式在线验收脚本：`scripts/verify-account-online.mjs`，需独立邮箱和已部署 SMTP；
当前收件探针只读服务器所配 QQ 邮箱中本次 state 对应的验证信，验收邮箱须可由该探针收取；更换邮箱服务需调整探针。
记录摘要，不保存密码、授权码或会话令牌。
默认等待正式十五分钟令牌的提前续期；结束后注销本次创建的测试账号。不能对已有账号运行。
