# 本机 AI 视频交付服务

设计：[29](../../docs/design/29-ai-video-generation.md)。宿主提供可信调用、费用/出网确认与网关异步端点；本包不持密钥、不直连服务商。`video_operation` 是权威异步账本，文件是真源。

核心纪律：

- 仅允许用户交互发起的根任务调用（VID-Q7）；可单次确认或在本任务连续授权 10 个云端镜头、全局最多 2 个在途（VID-Q6）。
- 连续授权含本次，用完后下次提交时再询问。新增参考图、提高计费规格或切换配置需要重新确认。仅本次应用运行期间有效，可在最近的镜头卡或视频工作室撤销。
- 付费异步 POST 永不重放；提交失联留 `outcomeUnknown` 并阻断后续付费调用，须用户确认风险后才可发起新操作。
- 已取得 `provider_task_id` 后若 App 重启，启动恢复只做只读轮询与受限下载，绝不重复扣费。
- 输出 MP4 校验 `ftyp` 容器头后原子落盘至 `artifacts/videos/<operationId>/render_v1.mp4` 并入产物索引；原图与旧版成片永不覆写。
- V2 本机轻量合成（`composeLocal` / `src/compose.ts`）：基于随包静态 FFmpeg（自动探测随包路径、系统路径或 `EVOWORK_FFMPEG_BIN`，缺失时明确报 `VIDEO_FFMPEG_UNAVAILABLE`）完成多镜拼接、精准中文字幕（`.srt` + `.ass`，含 9:16 安全区）、项目 `.evowork/brand-vi.json` 品牌尾板包装与自动封面抽帧（`poster_v<n>.jpg`）；全程零出网、零云端费用、低配机友好（`veryfast` + 线程留白 + 低优先级 + 全局串行队列），递增输出 `render_v1.mp4`、`render_v2.mp4`...
- V2.5 受控商业中文旁白配音（`synthesizeVoiceover` / `src/voiceover.ts`）：经网关适配火山豆包 v1/v3 与 OpenAI 兼容 TTS，逐次确认字数与音色，按真实时长拼接 `voiceover_v<n>.m4a` 与毫秒级对齐字幕；传入 `composeLocal` 时自动继承对齐字幕，并在同时有 BGM 时自动启用 `sidechaincompress` 侧链闪避混音。

验证：`pnpm exec vitest run services/video-generation/test`
