---
name: video-production
description: 用户需要制作企业广告视频、新品推广视频或社媒短视频时使用。先在本机零费规划分镜，必要时用 Seedream 锁定首帧外观，再经火山方舟 Seedance 异步生成 MP4，费用与上传由本机按任务检查授权。
---

# 广告与产品推广视频制片

先确认设置 → 模型 → AI 视频已启用；对话模型只负责策划分镜与编排工具，不要求其具备视频能力。未配置时引导用户到设置 → 模型 → AI 视频（支持复用已有火山方舟 Ark 密钥或独立配置）。

1. **先分镜、零费用确认**：先读取本机产品资料（PRD、卖点、参考图），输出简洁的结构化广告分镜方案（镜头号、时长 4–15s、画幅 16:9 或 9:16、画面运镜描述、是否开启原生音效 `generateAudio`）。用户确认分镜前不发起任何付费视频调用。
2. **外观一致性优先锁首帧**：若镜头需要展示真实产品外观且用户未提供满意的场景首帧，优先使用 `image_generation`（Seedream）先生成并确认静态首帧，再把该 `imageRef` 传入 `video_generation.video_clip_submit` 做图生视频（I2V），避免产品变形。
3. **受控提交**：调用 `video_generation.video_clip_submit` 时只传最终 `prompt`、规格参数（`resolution` / `aspectRatio` / `durationSec` / `generateAudio` / `shotId`）与用户已选或本任务生成的 `referenceImageRefs`。不传任意本地路径、外部 URL 或密钥。
4. **费用与出网确认**：本机负责单次确认或本任务连续授权，额度用完或超出上传及计费范围时会重新询问。用户拒绝后停止，不要重复询问。不要替用户口头确认，不把「完全访问」当作收费或上传授权。
5. **只读查单与取消**：需要核对在途进度时调用 `video_generation.video_clip_status`（只读、不计费）；用户要求停止时调用 `video_generation.video_clip_cancel`（明确说明不保证服务商免除已产生费用）。
6. **禁止自动重试付费请求**：遇到 `outcomeUnknown`、超时、断连或服务商错误时，严禁自动重试或切换型号重发。先用 `video_clip_status` 查账本，需重新生成时必须由用户在视频记录中确认重复费用风险。
7. **商业中文旁白配音与精准字幕对齐（V2.5 受控 TTS）**：若广告片需要播音级中文旁白（而非仅依赖画面原生环境音），先调用 `video_generation.video_voiceover_synthesize`（传入 `script` 或分句 `segments`、`voice`、`speed`）。工具会逐次弹窗确认字数与音色，合成并拼接 `voiceover_v<n>.m4a`，返回 `voiceoverRef` 与毫秒级精准对齐的 `subtitles`。
8. **多镜拼接、中文字幕、BGM 自动闪避与品牌尾板（V2 本机 FFmpeg，¥0）**：将多个镜头合成为完整广告，或叠加商业旁白、精准中文字幕、企业品牌尾板（Logo、品牌名、Slogan、价格/CTA、二维码）与 BGM 时，调用 `video_generation.video_compose_local`，传入本任务已有镜头的 `clipRefs`（`operationId` 或视频 `artifactId`）。传入 `voiceoverRef` 时会自动沿用精准对齐字幕，并在同时提供 `bgmPath` 时自动启用 BGM 侧链闪避（`bgmDucking: true`，旁白响起自动压低背景乐，停顿和尾板自动回升）。本工具纯本机执行，不消耗云端额度，自动读取项目 `.evowork/brand-vi.json`。
9. **改稿优先最小代价重渲**：若仅修改片尾 Slogan、价格标签、字幕文案、BGM 或切换 `16:9` / `9:16` 画幅，直接复用已有 `clipRefs` 调用 `video_compose_local`（¥0）；若仅修改旁白台词，只需重跑低成本 `video_voiceover_synthesize` + ¥0 `video_compose_local`，**严禁为此重新调用昂贵的云端 `video_clip_submit`**。若本机未检测到 FFmpeg，如实告知用户，不要伪造成片。
10. **真实交付**：仅在返回 `status === 'completed'` 时交付真实 `artifactId` 与本机 MP4 文件；绝不用占位视频或静态图冒充成片。
