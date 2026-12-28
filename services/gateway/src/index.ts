/**
 * @evowork/gateway —— Responses API 网关（M1，云端）。
 *
 * **全项目最容易被低估的工作量**（R1，8 人周，关键路径最长的单项）。它不是薄转发：
 * `wire_api = "chat"` 已被上游移除，内核**只认 Responses API**，所以流式语义、工具调用、
 * reasoning 段、prompt cache 口径全都得由网关补齐（D2）。
 *
 * 文件分工：
 *   · `protocol.ts`            内核与网关之间的线上契约，含**三条会让整条流失败的硬约束**
 *   · `capabilities.ts`        能力声明（D2 语义矩阵 + Q16 三家），含"未验证"如实标注
 *   · `known-models.ts`        **能力位的唯一真源**：按 (适配类型, 上游模型名) 索引，① 层与 ③ 层共用
 *   · `layers.ts`              模型注册表的四层与合并顺序（② > ②' > ③ > ①，11 §4.1）
 *   · `custom-models.ts`       第③层的线上形状（**宿主与网关共用**，密钥不进那个 JSON）
 *   · `catalog.ts`             模型下拉的线上契约（**桌面 App 与网关共用同一个类型**，F24）
 *   · `translate/to-chat.ts`   Responses → Chat（instructions / tool 结果 / 图片拒绝 / thinking 回传）
 *   · `translate/from-chat.ts` Chat 流 → Responses 事件（编号 / 工具参数重组 / reasoning）
 *   · `translate/usage.ts`     用量规范化（cache 如实报 0、缺数据宁可省略）
 *   · `providers/registry.ts`  三家的发送与**错误码映射**（映射不上会被内核当可重试）
 *   · `pipeline.ts`            一次请求的完整链路（可脱离 HTTP 层测试）
 *   · `server.ts`              三个端点，零框架依赖
 */
export {
  CAPABILITY_COPY,
  createModelRegistry,
  createModelRegistryFrom,
  DEGRADE_COPY,
  P0_MODELS,
  type CapabilityLookup,
  type DegradeReason,
  type ModelCapabilities,
  type ModelEntry,
  type ModelRegistryEntry,
  type ProviderId,
} from './capabilities.js';
export {
  ALL_CAPABILITY_KEYS,
  builtinModelEntries,
  findHostedUpstreamModel,
  findKnownModel,
  KNOWN_MODELS,
  knownContextEntries,
  type CapabilityEvidence,
  type KnownContextEntry,
  type KnownModel,
} from './known-models.js';
export {
  CUSTOM_KEY_ENV_PREFIX,
  CUSTOM_MODELS_ENV,
  customModelConfig,
  encodeCustomModels,
  MODEL_POLICY_ENV,
  parseCustomModels,
  parseModelPolicy,
  PROTOCOL_ADAPTERS,
  toRegistryEntry,
  validateCustomModel,
  type CustomModelSpec,
} from './custom-models.js';
export {
  CUSTOM_MODELS_LOCKED,
  DENIED_BY_POLICY,
  mergeModelLayers,
  type CredentialSource,
  type EnterpriseModelPolicy,
  type ModelLayers,
  type ResolvedModel,
} from './layers.js';
export {
  mergeCatalog,
  MODELS_ENDPOINT_PATH,
  parseRemoteCatalog,
  toCatalogEntry,
  type ModelCatalogEntry,
  type ModelCatalogResponse,
} from './catalog.js';
export {
  capabilityNotices,
  degradeNotices,
  ModelNotConfiguredError,
  parseSseData,
  runPipeline,
  type PipelineDeps,
  type PipelineRequestContext,
} from './pipeline.js';
export {
  EVENT,
  toSseData,
  type ContentItem,
  type ResponseItem,
  type ResponsesEvent,
  type ResponsesRequest,
  type ResponsesTool,
  type ResponsesUsage,
} from './protocol.js';
export {
  DEEPSEEK,
  DEFAULT_BASE_URL,
  extractError,
  mapCommonError,
  MOONSHOT,
  OPENAI,
  PRIVATE,
  PROVIDERS,
  ZHIPU,
} from './providers/registry.js';
export {
  isRetryableStatus,
  KERNEL_ERROR,
  type Provider,
  type ProviderConfig,
  type ResponsesProvider,
  type UpstreamResponse,
} from './providers/types.js';
export {
  AUTO_COMPACT_TOKEN_CAP,
  buildKernelModelCatalog,
  MIN_CONTEXT_TOKENS,
  type CatalogSource,
  type KernelCatalogModel,
  type KernelModelCatalog,
} from './kernel-catalog.js';
export {
  configuredGatewaySensitiveStage,
  createRemoteSensitiveStage,
  restoreResponsesEvents,
  type RemoteSensitiveStageOptions,
} from './sensitive-stage.js';
export { createGatewayServer, type ServerOptions } from './server.js';
export {
  IMAGE_MODELS,
  IMAGE_API_BASE,
  OPENAI_IMAGE_API_BASE,
  IMAGE_CONFIGS_ENV,
  HOSTED_IMAGE_MODELS_ENV,
  IMAGE_KEY_ENV_PREFIX,
  IMAGE_PROVIDERS,
  normalizeArkImageModelAlias,
  imageModelId,
  imageBaseUrl,
  validateImageModelProfile,
  encodeHostedImageModels,
  parseHostedImageModels,
  encodeImageModelProfiles,
  parseImageModelProfiles,
  ImageApiError,
  generateImage,
  boundedImageJson,
  IMAGE_MAX_INPUTS,
  IMAGE_MAX_BYTES,
  type ImageProviderKind,
  type HostedImageModelSpec,
  type ImageModelProfileSpec,
  type ResolvedImageModelProfile,
  type ImageRequest,
  type ImageResponse,
  type ImageProviderConfig,
} from './images.js';
export {
  VIDEO_MODELS,
  VIDEO_API_BASE,
  VIDEO_MAX_BYTES,
  VIDEO_ASSET_MAX_BYTES,
  VIDEO_ASSET_DEFAULT_TTL_MS,
  VIDEO_ASSET_MAX_TTL_MS,
  VIDEO_CONFIGS_ENV,
  HOSTED_VIDEO_MODELS_ENV,
  VIDEO_KEY_ENV_PREFIX,
  VIDEO_PROVIDERS,
  normalizeArkVideoModelAlias,
  videoModelId,
  videoBaseUrl,
  validateVideoModelProfile,
  encodeHostedVideoModels,
  parseHostedVideoModels,
  encodeVideoModelProfiles,
  parseVideoModelProfiles,
  validateVideoDownloadUrl,
  validateVideoSubmitRequest,
  normalizeVideoRemoteStatus,
  createEphemeralVideoAssetStore,
  submitVideoOperation,
  pollVideoOperation,
  cancelVideoOperation,
  downloadVideoBytes,
  handleVideoHttp,
  VideoApiError,
  type VideoProviderKind,
  type HostedVideoModelSpec,
  type VideoModelProfileSpec,
  type ResolvedVideoModelProfile,
  type VideoCapabilities,
  type VideoModelSpec,
  type VideoRemoteStatus,
  type VideoAssetRecord,
  type VideoAssetStore,
  type VideoProviderConfig,
  type VideoSubmitRequest,
  type VideoSubmitResponse,
  type VideoPollResponse,
} from './videos.js';
export {
  TTS_MAX_AUDIO_BYTES,
  TTS_MAX_SEGMENT_CHARS,
  TTS_MAX_TEXT_CHARS,
  TTS_VOICES,
  TTS_VOLCENGINE_V1_URL,
  TTS_VOLCENGINE_V3_URL,
  TtsApiError,
  detectAudioDurationMs,
  handleTtsHttp,
  synthesizeTtsUpstream,
  ttsBaseUrl,
  ttsProviderMode,
  ttsVoiceId,
  type TtsProviderConfig,
  type TtsProviderMode,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResponse,
  type TtsVoiceSpec,
} from './tts.js';
export {
  ACCESS_JWT_ENV,
  AUTH_MODE_ENV,
  encodeTenantModels,
  parseTenantModels,
  TENANT_MODELS_ENV,
  UPSTREAM_BASE_URL_ENV,
} from './tenant-models.js';
export {
  forwardHosted,
  hostedEndpoint,
  hostedImageModelsUrl,
  hostedImageOperationsUrl,
  hostedModelsUrl,
  hostedResponsesUrl,
  hostedVideoModelsUrl,
  hostedVideoOperationsUrl,
} from './forward.js';
export {
  chunksFromCompletion,
  createTranslator,
  type ChatChunk,
  type Translator,
  type TranslatorOptions,
} from './translate/from-chat.js';
export {
  toChatRequest,
  UnsupportedInputError,
  type ChatContentPart,
  type ChatMessage,
  type ChatRequest,
  type ChatToolCall,
  type ToChatResult,
} from './translate/to-chat.js';
export { normalizeUsage, type ChatUsage, type NormalizedUsage } from './translate/usage.js';
