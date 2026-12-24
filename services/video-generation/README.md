# 本机 AI 视频交付服务

设计：[29](../../docs/design/29-ai-video-generation.md)。宿主提供可信调用、费用/出网确认与网关异步端点；本包不持密钥、不直连服务商。`video_operation` 是权威异步账本，文件是真源。

核心纪律：

- 仅允许用户交互发起的根任务调用（VID-Q7）；每任务默认最多 4 个云端镜头、全局最多 2 个在途（VID-Q6）。
- 提交前逐次弹窗确认模型、凭据来源、参考图范围与费用上限；拒绝后零出网。
- 付费异步 POST 永不重放；提交失联留 `outcomeUnknown` 并阻断后续付费调用，须用户确认风险后才可发起新操作。
- 已取得 `provider_task_id` 后若 App 重启，启动恢复只做只读轮询与受限下载，绝不重复扣费。
- 输出 MP4 校验 `ftyp` 容器头后原子落盘至 `artifacts/videos/<operationId>/render_v1.mp4` 并入产物索引；原图与旧版成片永不覆写。
- V2 本机轻量合成（`composeLocal` / `src/compose.ts`）：基于本机 FFmpeg（自动探测系统路径或 `EVOWORK_FFMPEG_BIN`，缺失时明确报 `VIDEO_FFMPEG_UNAVAILABLE`）完成多镜拼接、精准中文字幕（`.srt` + `.ass`，含 9:16 安全区）与项目 `.evowork/brand-vi.json` 品牌尾板包装；全程零出网、零云端费用、不占用云端额度，递增输出 `render_v1.mp4`、`render_v2.mp4`...

验证：`pnpm exec vitest run services/video-generation/test`
