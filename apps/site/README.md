# apps/site —— EvoWork 企业官网（中英双语）

面向企业管理决策者与渠道合作伙伴的 EvoWork 产品官网——定位为**企业级、不断成长的 AI 大脑 / AI 智慧中台（为企业量身定制的 AI 解决方案）**，覆盖五个核心页面：

- **首页**（`/zh/` · `/en/`）：企业 AI 大脑定位 Hero、老板视角五大痛点与因果对照表（员工个人用 AI vs. EvoWork）、AI 大脑四步成长飞轮与五部门交付矩阵、与通用 AI 工具差异（场景适配 + FDE 工程化服务主打卖点）、全栈数据安全与高密级本地模型可选增强、三步试点算清 ROI + 6 个脱敏交付案例 + 核心团队背景。
- **企业方案**（`/zh/enterprise` · `/en/enterprise`）：量身定制与 FDE 前线工程交付、三种部署形态、全量操作日志审计与敏感信息仿真脱敏、机密场景本地模型可选增强、预约现场演示表单。
- **渠道合作**（`/zh/partners` · `/en/partners`）：面向区域渠道商与行业系统集成商的合作方案（解决通用工具不做定制、缺乏工程支持的痛点），含原厂 FDE 联合售前/交付支持与合作申请表单。
- **下载**（`/zh/download` · `/en/download`）：macOS（Apple 芯片）与 Windows（64 位）试点客户端、可配置开关的 macOS 未签名引导卡、3 步试点指引。
- **文档**（`/zh/docs/:slug` · `/en/docs/:slug`）：面向企业试点负责人与管理员的实用手册。

## 子路径与本地开发

```bash
pnpm --filter @evowork/site dev                              # 本地预览 http://localhost:5175
VITE_BASE_PATH=/evwork/ pnpm --filter @evowork/site build    # 构建 /evwork/ 子路径生产包
pnpm --filter @evowork/site test                             # 单元测试与 token 样式守卫
```
