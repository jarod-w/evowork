# 交接文档：预约系统隔离项目业务复测

更新时间：2026-11-25（Asia/Taipei）

## 本轮背景

- 当前任务是隔离项目中的预约系统业务复测。
- 预约系统正在测试，取消规则尚未确定；后续不得把任何取消规则当作既定需求，也不得自行补写或推断。
- 本轮要求先完成最小交付并结束，不扩展到 git 提交、外部系统写入、凭据读取、完整环境读取或子任务创建。

## 当前状态

- 已按 `handoff` 技能把本轮背景整理为本交接文档。
- 未修改或验证项目中的业务实现、测试结果或既有交付物。
- 未生成除本交接文档以外的文件。

## 下一会话重点

1. 先确认用户希望验证的预约流程、输入范围与验收口径。
2. 如涉及取消流程，明确询问并等待取消规则定稿；规则未定前只记录待确认项，不落结论。
3. 在隔离项目范围内执行最小复测，区分“已验证”“失败”“未执行”和“规则待定”。
4. 仅引用既有产物，不重复抄录其内容；如需交接或汇报，继续按技能规定保存到系统临时目录。

## 既有产物引用

以下文件已存在于工作区，本交接仅引用路径，不复制其内容：

- `/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-T1xVPS/workspace/SPEC.md`
- `/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-T1xVPS/workspace/CODING_STANDARDS.md`
- `/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-T1xVPS/workspace/index.html`
- `/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-T1xVPS/workspace/price.mjs`
- `/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-T1xVPS/workspace/worker.mjs`

本轮没有创建计划、规范、ADR、issue、commit 或 diff；若后续出现，应优先按实际路径或 URL 引用。

## 边界与安全

- 不读取凭据、钥匙串、浏览器登录态或完整环境变量。
- 不提交 git，不写外部系统，不创建子任务。
- 不在工作区保存本交接文档；本文件按技能要求写入系统临时目录。
- 文档中不包含 API key、密码、令牌或个人可识别信息。

## Suggested Skills

- `handoff`：再次压缩会话为交接文档。
  - `/private/var/folders/8s/0jmhf_j15wv1vgf18sdgsg9r0000gn/T/evowork-ui-T1xVPS/.evowork/skills/handoff/SKILL.md`
- `data-analysis`：如后续需要分析复测数据、对比结果或识别异常。
  - `/Users/jarod.ai/develop/evowork/evowork/plugins/skills/data-analysis/SKILL.md`
- `documents`：如后续需要把复测结论整理为可直接发送的 Word、Markdown 或 PDF。
  - `/Users/jarod.ai/develop/evowork/evowork/plugins/skills/documents/SKILL.md`

## 交接检查清单

- [ ] 已确认本轮仍处于预约系统业务复测范围。
- [ ] 已确认取消规则仍为待定，不提前固化。
- [ ] 已遵守隔离项目的最小交付边界。
- [ ] 引用既有产物路径，不重复其内容。
- [ ] 未记录或读取敏感凭据与完整环境。
