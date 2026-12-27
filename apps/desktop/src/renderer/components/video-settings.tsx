import { useEffect, useRef, useState } from 'react';
import type {
  ConfiguredVideoModelView,
  FilePreviewView,
  SaveVideoBrandViInput,
  SaveVideoSettingsInput,
  UpsertVideoModelInput,
  VerifyVideoConnectionInput,
  VideoBrandViView,
  VideoModelPresetView,
  VideoOperationView,
  VideoProviderId,
  VideoSettingsView,
} from '../../shared/ipc.js';
import { renderIcon } from './icons.js';
import { InlineSelect } from './menu.js';
import { Badge, Banner, Dialog, IconButton, PillButton } from './primitives.js';
import {
  SettingsFeedback,
  SettingsRow,
  useSettingsAction,
  type SettingsFormState,
} from './settings-controls.js';

export interface VideoUiPorts {
  verifyVideoConnection?(input?: VerifyVideoConnectionInput): Promise<string>;
  getVideoSettings?(): Promise<VideoSettingsView>;
  saveVideoSettings?(input: SaveVideoSettingsInput): Promise<VideoSettingsView>;
  upsertVideoModel?(input: UpsertVideoModelInput): Promise<VideoSettingsView>;
  deleteVideoModel?(input: { id: string }): Promise<VideoSettingsView>;
  getVideoBrandVi?(input?: { workspacePath?: string }): Promise<VideoBrandViView>;
  saveVideoBrandVi?(input: SaveVideoBrandViInput): Promise<VideoBrandViView>;
  getVideoOperations?(input: { threadId: string }): Promise<VideoOperationView[]>;
  recoverVideoOperations?(): Promise<void>;
  acknowledgeVideoOutcome?(input: { operationId: string }): Promise<void>;
  revokeVideoAuthorization?(input: { threadId: string }): Promise<void>;
  cancelVideoOperation?(input: { threadId: string; operationId: string }): Promise<void>;
  readResultPreview?(input: { artifactId: string }): Promise<FilePreviewView>;
}

const VIDEO_PROVIDER_LABEL: Record<VideoProviderId, string> = {
  'ark-seedance': '火山方舟 Seedance',
};

const ARK_VIDEO_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3/';

const TTS_MODE_LABEL: Record<NonNullable<VideoSettingsView['ttsMode']>, string> = {
  'volcengine-v1': '火山豆包语音 v1（HTTP）',
  'volcengine-v3': '火山豆包语音 v3（Seed-TTS 2.0）',
  'openai-compat': 'OpenAI 兼容（/audio/speech）',
};

interface VideoProfileDraft {
  id?: string | undefined;
  name: string;
  provider: VideoProviderId;
  upstreamModel: string;
  baseUrl: string;
  apiKey: string;
  hasExistingKey: boolean;
  existingKeyLast4?: string | undefined;
  reuseSharedArkKey: boolean;
  setAsDefault: boolean;
}

interface TtsDraft {
  enabled: boolean;
  mode: NonNullable<VideoSettingsView['ttsMode']>;
  baseUrl: string;
  voice: string;
  appId: string;
  apiKey: string;
}

function resolveConfiguredVideoModels(
  view: VideoSettingsView,
): readonly ConfiguredVideoModelView[] {
  if (view.configuredModels !== undefined) return view.configuredModels;
  if (!view.model) return [];
  const label = view.models.find((m) => m.id === view.model)?.name ?? view.model;
  return [
    {
      id: view.model,
      name: label,
      provider: 'ark-seedance',
      upstreamModel: view.model,
      baseUrl: view.baseUrl,
      hasKey: view.hasKey,
      keySource: view.keySource,
    },
  ];
}

function safeHexColor(value: string): string | undefined {
  return /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim() : undefined;
}

export function VideoSettings({
  ports,
  onFormState,
  resetRevision = 0,
}: {
  readonly ports?: VideoUiPorts | undefined;
  readonly onFormState?: ((state: SettingsFormState) => void) | undefined;
  readonly resetRevision?: number | undefined;
}) {
  const [saved, setSaved] = useState<VideoSettingsView>();
  const [brandSaved, setBrandSaved] = useState<VideoBrandViView>();
  const [profileEditor, setProfileEditor] = useState<VideoProfileDraft | null>(null);
  const [revealKey, setRevealKey] = useState(false);
  const [ttsEditor, setTtsEditor] = useState<TtsDraft | null>(null);
  const [revealTtsKey, setRevealTtsKey] = useState(false);
  const [brandEditor, setBrandEditor] = useState<VideoBrandViView | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const action = useSettingsAction();
  const revision = useRef(resetRevision);
  const verification = useRef('');

  const brandDirty =
    !!brandSaved &&
    !!brandEditor &&
    (brandEditor.brandName !== brandSaved.brandName ||
      brandEditor.slogan !== brandSaved.slogan ||
      brandEditor.ctaText !== brandSaved.ctaText ||
      brandEditor.logoPath !== brandSaved.logoPath ||
      brandEditor.qrImagePath !== brandSaved.qrImagePath ||
      brandEditor.bgColor !== brandSaved.bgColor ||
      brandEditor.accentColor !== brandSaved.accentColor ||
      brandEditor.textColor !== brandSaved.textColor);

  const ttsDirty =
    !!saved &&
    !!ttsEditor &&
    (ttsEditor.apiKey !== '' ||
      ttsEditor.enabled !== Boolean(saved.ttsEnabled) ||
      ttsEditor.mode !== (saved.ttsMode ?? 'volcengine-v1') ||
      ttsEditor.baseUrl !== (saved.ttsBaseUrl ?? '') ||
      ttsEditor.voice !== (saved.ttsVoice ?? '') ||
      ttsEditor.appId !== (saved.ttsAppId ?? ''));

  const dirty = profileEditor !== null || ttsEditor !== null || brandEditor !== null;

  useEffect(() => {
    let active = true;
    setLoadError(undefined);
    void ports
      ?.getVideoSettings?.()
      .then((view) => {
        if (active) setSaved(view);
      })
      .catch(() => {
        if (active) setLoadError('未能读取视频设置，请重试。');
      });
    void ports
      ?.getVideoBrandVi?.()
      .then((vi) => {
        if (active) setBrandSaved(vi);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [ports, attempt]);

  useEffect(() => {
    onFormState?.({ dirty, busy: action.busy });
  }, [dirty, action.busy, onFormState]);

  useEffect(
    () => () => {
      onFormState?.({ dirty: false, busy: false });
    },
    [onFormState],
  );

  useEffect(() => {
    if (revision.current === resetRevision) return;
    revision.current = resetRevision;
    setProfileEditor(null);
    setRevealKey(false);
    setTtsEditor(null);
    setRevealTtsKey(false);
    setBrandEditor(null);
    setConfirmDeleteId(null);
  }, [resetRevision]);

  function openNewProfile(preset?: VideoModelPresetView) {
    const models = saved ? resolveConfiguredVideoModels(saved) : [];
    const chosen = preset ?? saved?.presetModels?.[0];
    const sharedArkAvailable = Boolean(
      saved?.sharedArkAvailable || saved?.keySource === 'shared-ark',
    );
    setRevealKey(false);
    setProfileEditor({
      name: preset ? preset.name : '',
      provider: chosen?.provider ?? 'ark-seedance',
      upstreamModel: preset ? preset.upstreamModel : '',
      baseUrl: chosen?.baseUrl ?? ARK_VIDEO_BASE_URL,
      apiKey: '',
      hasExistingKey: false,
      reuseSharedArkKey: sharedArkAvailable,
      setAsDefault: models.length === 0,
    });
  }

  function openEditProfile(item: ConfiguredVideoModelView) {
    setRevealKey(false);
    setProfileEditor({
      id: item.id,
      name: item.name,
      provider: item.provider,
      upstreamModel: item.upstreamModel,
      baseUrl: item.baseUrl,
      apiKey: '',
      hasExistingKey: item.hasKey,
      existingKeyLast4: item.keyLast4,
      reuseSharedArkKey: item.keySource === 'shared-ark',
      setAsDefault: item.id === saved?.model,
    });
  }

  function openTtsDialog(forceEnable = false) {
    if (!saved) return;
    setRevealTtsKey(false);
    setTtsEditor({
      enabled: forceEnable ? true : Boolean(saved.ttsEnabled),
      mode: saved.ttsMode ?? 'volcengine-v1',
      baseUrl: saved.ttsBaseUrl ?? '',
      voice: saved.ttsVoice ?? '',
      appId: saved.ttsAppId ?? '',
      apiKey: '',
    });
  }

  function openBrandDialog() {
    if (!brandSaved) return;
    setBrandEditor({ ...brandSaved });
  }

  async function submitProfileEditor() {
    if (!profileEditor) return;
    if (ports?.upsertVideoModel) {
      const input: UpsertVideoModelInput = {
        ...(profileEditor.id ? { id: profileEditor.id } : {}),
        ...(profileEditor.name.trim() ? { name: profileEditor.name.trim() } : {}),
        provider: profileEditor.provider,
        upstreamModel: profileEditor.upstreamModel.trim(),
        baseUrl: profileEditor.baseUrl.trim(),
        ...(profileEditor.apiKey.trim() ? { apiKey: profileEditor.apiKey.trim() } : {}),
        ...(profileEditor.reuseSharedArkKey ? { reuseSharedArkKey: true } : {}),
        ...(profileEditor.setAsDefault ? { setAsDefault: true } : {}),
      };
      const ok = await action.run(
        async () => {
          const next = await ports.upsertVideoModel!(input);
          setSaved(next);
        },
        profileEditor.id ? '视频模型配置已更新。' : '视频模型已添加并生效，新任务即可使用。',
      );
      if (ok) {
        setProfileEditor(null);
        setRevealKey(false);
      }
      return;
    }
    if (ports?.saveVideoSettings) {
      const input: SaveVideoSettingsInput = {
        enabled: true,
        model: profileEditor.upstreamModel.trim(),
        baseUrl: profileEditor.baseUrl.trim(),
        ...(profileEditor.apiKey.trim() ? { apiKey: profileEditor.apiKey.trim() } : {}),
      };
      const ok = await action.run(async () => {
        const next = await ports.saveVideoSettings!(input);
        setSaved(next);
      }, '视频模型配置已保存。');
      if (ok) {
        setProfileEditor(null);
        setRevealKey(false);
      }
    }
  }

  async function switchDefaultModel(item: ConfiguredVideoModelView) {
    if (!saved || !ports?.saveVideoSettings) return;
    await action.run(async () => {
      const next = await ports.saveVideoSettings!({
        enabled: true,
        model: item.id,
        baseUrl: item.baseUrl,
      });
      setSaved(next);
    }, `已将默认视频模型切换为 ${item.name}。`);
  }

  async function confirmDeleteModel() {
    if (!confirmDeleteId || !ports?.deleteVideoModel) return;
    const targetId = confirmDeleteId;
    const wasLast = saved ? resolveConfiguredVideoModels(saved).length <= 1 : false;
    const ok = await action.run(
      async () => {
        const next = await ports.deleteVideoModel!({ id: targetId });
        setSaved(next);
      },
      wasLast ? '已删除最后一个视频模型，AI 视频工具已自动停用。' : '视频模型已删除。',
    );
    if (ok) setConfirmDeleteId(null);
  }

  async function toggleTtsQuick(nextEnabled: boolean) {
    if (!saved || !ports?.saveVideoSettings) return;
    if (nextEnabled && !saved.ttsHasKey) {
      openTtsDialog(true);
      return;
    }
    await action.run(
      async () => {
        const next = await ports.saveVideoSettings!({
          enabled: saved.enabled,
          model: saved.model,
          baseUrl: saved.baseUrl,
          ttsEnabled: nextEnabled,
        });
        setSaved(next);
      },
      nextEnabled ? '已启用商业旁白配音（TTS）。' : '已关闭商业旁白配音（TTS）。',
    );
  }

  async function submitTtsEditor(clearTtsKey = false) {
    if (!saved || !ttsEditor || !ports?.saveVideoSettings) return;
    const ok = await action.run(
      async () => {
        const next = await ports.saveVideoSettings!({
          enabled: saved.enabled,
          model: saved.model,
          baseUrl: saved.baseUrl,
          ttsEnabled: ttsEditor.enabled,
          ttsMode: ttsEditor.mode,
          ...(ttsEditor.baseUrl.trim() ? { ttsBaseUrl: ttsEditor.baseUrl.trim() } : {}),
          ...(ttsEditor.voice.trim() ? { ttsVoice: ttsEditor.voice.trim() } : {}),
          ttsAppId: ttsEditor.appId.trim(),
          ...(ttsEditor.apiKey.trim() ? { ttsApiKey: ttsEditor.apiKey.trim() } : {}),
          ...(clearTtsKey ? { clearTtsKey: true } : {}),
        });
        setSaved(next);
      },
      clearTtsKey ? '独立配音密钥已移除。' : '商业旁白配音（TTS）配置已保存。',
    );
    if (ok) {
      setTtsEditor(null);
      setRevealTtsKey(false);
    }
  }

  async function submitBrandEditor() {
    if (!brandEditor || !ports?.saveVideoBrandVi) return;
    const ok = await action.run(async () => {
      const next = await ports.saveVideoBrandVi!({
        ...(brandEditor.workspacePath ? { workspacePath: brandEditor.workspacePath } : {}),
        brandName: brandEditor.brandName,
        slogan: brandEditor.slogan,
        ctaText: brandEditor.ctaText,
        logoPath: brandEditor.logoPath,
        qrImagePath: brandEditor.qrImagePath,
        bgColor: brandEditor.bgColor,
        accentColor: brandEditor.accentColor,
        textColor: brandEditor.textColor,
      });
      setBrandSaved(next);
    }, '企业品牌 VI 已保存到工作区 .evowork/brand-vi.json（仅本机合成使用，永不上传云端）。');
    if (ok) setBrandEditor(null);
  }

  if (!ports?.getVideoSettings)
    return <p className="ew-settings-note">当前版本不支持视频模型配置。</p>;
  if (loadError)
    return (
      <Banner
        tone="danger"
        action={<PillButton onClick={() => setAttempt((value) => value + 1)}>重试</PillButton>}
      >
        {loadError}
      </Banner>
    );
  if (!saved)
    return (
      <p className="ew-settings-note" role="status">
        正在读取视频设置…
      </p>
    );

  const models = resolveConfiguredVideoModels(saved);
  const hasActiveModel = models.some((m) => m.hasKey) && saved.enabled !== false;
  const sharedArkAvailable = Boolean(
    saved.sharedArkAvailable ||
    saved.keySource === 'shared-ark' ||
    models.some((m) => m.keySource === 'shared-ark'),
  );
  const sharedArkLast4 =
    saved.sharedArkKeyLast4 ??
    models.find((m) => m.keySource === 'shared-ark' && m.keyLast4)?.keyLast4;
  const canEdit = Boolean(ports.upsertVideoModel || ports.saveVideoSettings);
  const deleteTarget = confirmDeleteId ? models.find((m) => m.id === confirmDeleteId) : undefined;
  const isDeletingLast = models.length <= 1;

  const ffmpegSourceLabel =
    saved.ffmpegSource === 'env'
      ? '环境变量'
      : saved.ffmpegSource === 'bundled'
        ? '随包'
        : '系统路径';

  const activeTtsVoiceLabel =
    saved.ttsVoices?.find((v) => v.id === saved.ttsVoice)?.name ?? saved.ttsVoice ?? '默认音色';
  const brandConfigured = Boolean(
    brandSaved &&
    (brandSaved.brandName.trim() || brandSaved.slogan.trim() || brandSaved.ctaText.trim()),
  );
  const brandSwatchBg = brandSaved ? safeHexColor(brandSaved.bgColor) : undefined;
  const brandSwatchAccent = brandSaved ? safeHexColor(brandSaved.accentColor) : undefined;

  const editorCanSubmit =
    profileEditor !== null &&
    !action.busy &&
    profileEditor.upstreamModel.trim() !== '' &&
    profileEditor.baseUrl.trim() !== '' &&
    (profileEditor.id !== undefined ||
      profileEditor.apiKey.trim() !== '' ||
      (profileEditor.reuseSharedArkKey && sharedArkAvailable));

  const anyDialogOpen = profileEditor !== null || ttsEditor !== null || brandEditor !== null;

  return (
    <div className="ew-settings-section ew-video-settings">
      {/* Group 1: Video Models Directory */}
      <div className="ew-settings-model-directory">
        <div className="ew-settings-model-card-head">
          <div className="ew-settings-model-head-copy">
            <div className="ew-settings-model-head-title">
              <h3 className="ew-settings-model-card-title">视频模型</h3>
              <Badge
                variant={hasActiveModel ? 'success' : models.length > 0 ? 'warning' : 'neutral'}
              >
                {hasActiveModel ? '已生效' : models.length > 0 ? '待配置密钥' : '未配置'}
              </Badge>
            </div>
            <p className="ew-settings-note">
              在任务与视频工作室中生成广告或产品推广视频，支持首帧图生视频与原生音效；配置后自动生效。
            </p>
          </div>
          {canEdit ? (
            <PillButton
              variant="accent"
              disabled={action.busy || profileEditor !== null}
              onClick={() => openNewProfile()}
            >
              添加视频模型
            </PillButton>
          ) : null}
        </div>

        {models.length === 0 ? (
          <div className="ew-settings-media-empty">
            <p className="ew-settings-media-empty-title">尚未配置视频模型</p>
            <p className="ew-settings-note">
              添加视频模型后才会向任务挂载视频生成工具，避免未使用的工具占用上下文。
            </p>
            {sharedArkAvailable ? (
              <p className="ew-settings-media-hint">
                已检测到图片模型保存的火山方舟 Ark 密钥
                {sharedArkLast4 ? `（****${sharedArkLast4}）` : ''}，添加 Seedance 时可一键复用。
              </p>
            ) : null}
            {canEdit && saved.presetModels?.length ? (
              <div className="ew-settings-media-presets">
                {saved.presetModels.slice(0, 2).map((preset, index) => (
                  <PillButton
                    key={preset.id}
                    variant={index === 0 && sharedArkAvailable ? 'accent' : 'default'}
                    disabled={action.busy}
                    onClick={() => openNewProfile(preset)}
                  >
                    {index === 0 && sharedArkAvailable
                      ? `快速添加 ${preset.name}（复用 Ark 密钥）`
                      : `快速添加 ${preset.name}`}
                  </PillButton>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <ul className="ew-settings-model-list">
            {models.map((item) => {
              const isDefault = item.id === saved.model;
              const isHosted = item.keySource === 'hosted' || item.credentialSource === 'hosted';
              return (
                <li key={item.id} className="ew-settings-model-row">
                  <span className="ew-settings-model-icon" aria-hidden="true">
                    {renderIcon('video')}
                  </span>
                  <div className="ew-settings-model-copy">
                    <div className="ew-settings-model-name">
                      <span className="ew-settings-model-id" title={item.id}>
                        {item.name}
                      </span>
                      {isDefault ? <Badge variant="info">默认</Badge> : null}
                      {isHosted ? <Badge variant="neutral">云端托管</Badge> : null}
                    </div>
                    <span className="ew-settings-model-meta">
                      {VIDEO_PROVIDER_LABEL[item.provider]} · {item.upstreamModel}
                    </span>
                    {isHosted ? (
                      <span className="ew-settings-model-meta">组织云端托管（无需本地密钥）</span>
                    ) : item.hasKey ? (
                      <span className="ew-settings-model-meta">
                        {item.keySource === 'shared-ark' ? '复用 Ark 密钥' : '独立密钥'}
                        {item.keyLast4 ? `（****${item.keyLast4}）` : ''}
                      </span>
                    ) : (
                      <span className="ew-settings-model-warn">尚未配置密钥，请编辑后补充。</span>
                    )}
                  </div>
                  <div className="ew-settings-model-actions">
                    {!isDefault && ports.saveVideoSettings ? (
                      <PillButton
                        variant="ghost"
                        disabled={action.busy}
                        onClick={() => void switchDefaultModel(item)}
                      >
                        设为默认
                      </PillButton>
                    ) : null}
                    {ports.verifyVideoConnection ? (
                      <IconButton
                        label={`测试 ${item.name} 连接`}
                        icon={renderIcon('link')}
                        disabled={action.busy || !item.hasKey}
                        disabledReason={!item.hasKey ? '请先编辑并填写密钥后再测试连接' : undefined}
                        onClick={() =>
                          void action.run(
                            async () => {
                              verification.current = await ports.verifyVideoConnection!({
                                modelId: item.id,
                              });
                            },
                            () => verification.current,
                            '正在测试视频模型配置…',
                          )
                        }
                      />
                    ) : null}
                    {canEdit && !isHosted ? (
                      <IconButton
                        label={`编辑 ${item.name}`}
                        icon={renderIcon('pencil')}
                        disabled={action.busy}
                        onClick={() => openEditProfile(item)}
                      />
                    ) : null}
                    {ports.deleteVideoModel && !isHosted ? (
                      <IconButton
                        label={`删除 ${item.name}`}
                        icon={renderIcon('trash')}
                        disabled={action.busy}
                        onClick={() => setConfirmDeleteId(item.id)}
                      />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Group 2: Production Add-ons & Local Compositing */}
      <div className="ew-settings-group">
        <h3>制作增强与本机合成</h3>
        <SettingsRow
          label={
            <span className="ew-settings-inline-heading">
              <span>商业旁白配音（TTS）</span>
              <Badge variant={saved.ttsEnabled ? 'success' : 'neutral'}>
                {saved.ttsEnabled ? '已启用' : '已关闭'}
              </Badge>
            </span>
          }
          description={
            <>
              <p>
                {saved.ttsEnabled
                  ? `${TTS_MODE_LABEL[saved.ttsMode ?? 'volcengine-v1']} · ${activeTtsVoiceLabel}`
                  : '默认关闭；开启后可为广告视频生成播音级中文旁白、毫秒级精准字幕与 BGM 自动闪避'}
              </p>
              <p>调用前逐次确认字数与音色，仅播报台词出网，不上传本地文档或视频片段。</p>
            </>
          }
        >
          {ports.saveVideoSettings ? (
            <input
              aria-label="快捷开关商业旁白配音"
              className="ew-settings-switch"
              type="checkbox"
              checked={saved.ttsEnabled === true}
              disabled={action.busy}
              onChange={(event) => void toggleTtsQuick(event.target.checked)}
            />
          ) : null}
          <PillButton disabled={action.busy} onClick={() => openTtsDialog()}>
            配置商业配音
          </PillButton>
        </SettingsRow>

        {ports.getVideoBrandVi && brandSaved ? (
          <SettingsRow
            label={
              <span className="ew-settings-inline-heading">
                <span>企业品牌包装（VI）</span>
                <Badge variant="info">当前工作区</Badge>
                {brandConfigured && brandSwatchBg && brandSwatchAccent ? (
                  <span className="ew-vi-swatches" aria-hidden="true">
                    <span className="ew-vi-swatch" style={{ backgroundColor: brandSwatchBg }} />
                    <span className="ew-vi-swatch" style={{ backgroundColor: brandSwatchAccent }} />
                  </span>
                ) : null}
              </span>
            }
            description={
              <>
                <p>
                  {brandSaved.brandName
                    ? `${brandSaved.brandName}${brandSaved.slogan ? ` · ${brandSaved.slogan}` : ''}`
                    : '尚未配置片尾品牌信息；保存后写入当前工作区 .evowork/brand-vi.json'}
                </p>
                <p>仅用于本机 FFmpeg 品牌尾板与水印合成，永不上传云端。</p>
              </>
            }
          >
            <PillButton disabled={action.busy} onClick={openBrandDialog}>
              配置品牌尾板
            </PillButton>
          </SettingsRow>
        ) : null}

        <div className="ew-settings-engine-status">
          <div className="ew-settings-engine-copy">
            <span className="ew-settings-engine-title">本机合成引擎（FFmpeg）</span>
            <span className="ew-settings-note">
              {saved.ffmpegAvailable
                ? '多镜拼接 · 字幕压制 · 品牌尾板（本机免费合成）'
                : '未检测到 FFmpeg，无法执行多镜拼接与品牌尾板；请安装 FFmpeg 或设置 EVOWORK_FFMPEG_BIN。'}
            </span>
          </div>
          <Badge variant={saved.ffmpegAvailable ? 'success' : 'warning'}>
            {saved.ffmpegAvailable ? `已就绪（${ffmpegSourceLabel}）` : '未检测到'}
          </Badge>
        </div>
      </div>

      <SettingsFeedback feedback={anyDialogOpen ? null : action.feedback} />

      {saved.secretBackend === 'plaintext-fallback' || saved.secretBackend === 'unavailable' ? (
        <Banner tone="warning">
          {saved.secretBackend === 'plaintext-fallback'
            ? '视频密钥以明文文件保存，请留意这台电脑的访问权限。'
            : '系统密钥库不可用，视频密钥无法加密保存。'}
        </Banner>
      ) : null}

      {/* Group 3: Billing & Authorization Callout */}
      <div className="ew-settings-callout">
        <p className="ew-settings-callout-title">计费与授权说明</p>
        <p className="ew-settings-note">
          服务商按规格与时长计费。每次调用前需单次确认，或在本任务内连续授权最多 10
          个镜头；用完后再次询问，可随时撤销。退出应用后授权失效，恢复进度不重复提交。
        </p>
      </div>

      {/* Add / Edit Video Model Dialog */}
      {profileEditor ? (
        <Dialog
          title={profileEditor.id ? '编辑视频模型' : '添加视频模型'}
          confirmLabel={action.busy ? '正在保存…' : profileEditor.id ? '保存修改' : '保存视频模型'}
          confirmDisabled={!editorCanSubmit}
          closable
          onCancel={() => {
            if (!action.busy) {
              setProfileEditor(null);
              setRevealKey(false);
            }
          }}
          onConfirm={() => void submitProfileEditor()}
        >
          <fieldset className="ew-settings-dialog-fields" disabled={action.busy}>
            {action.feedback?.error ? (
              <p className="ew-settings-feedback" data-error="true" role="alert">
                {action.feedback.text}
              </p>
            ) : null}
            {!profileEditor.id && saved.presetModels?.length ? (
              <div className="ew-field">
                <span>快速填充预设（可选）</span>
                <InlineSelect
                  field
                  ariaLabel="快速填充视频预设"
                  value=""
                  placeholder="选择常用 Seedance 型号自动填充"
                  options={saved.presetModels.map((p) => ({
                    id: p.id,
                    label: `${p.name}（${p.upstreamModel}）`,
                  }))}
                  disabled={action.busy}
                  onChange={(presetId) => {
                    const preset = saved.presetModels?.find((p) => p.id === presetId);
                    if (!preset) return;
                    setProfileEditor({
                      ...profileEditor,
                      name: preset.name,
                      upstreamModel: preset.upstreamModel,
                      baseUrl: preset.baseUrl,
                    });
                  }}
                />
              </div>
            ) : null}
            <label className="ew-field">
              <span>显示名称</span>
              <input
                aria-label="视频模型显示名称"
                value={profileEditor.name}
                placeholder="例如：Seedance 2.6 Flash（快速试跑）"
                onChange={(e) => setProfileEditor({ ...profileEditor, name: e.target.value })}
              />
            </label>
            <label className="ew-field">
              <span>上游模型 ID</span>
              <input
                aria-label="视频上游模型 ID"
                value={profileEditor.upstreamModel}
                placeholder="例如：doubao-seedance-2-6-flash-261215"
                onChange={(e) =>
                  setProfileEditor({ ...profileEditor, upstreamModel: e.target.value })
                }
              />
            </label>
            <label className="ew-field">
              <span>接口地址</span>
              <input
                aria-label="视频接口地址"
                value={profileEditor.baseUrl}
                onChange={(e) => setProfileEditor({ ...profileEditor, baseUrl: e.target.value })}
              />
            </label>
            {sharedArkAvailable || profileEditor.reuseSharedArkKey ? (
              <SettingsRow
                label={
                  sharedArkLast4
                    ? `复用已保存的火山方舟 Ark 密钥（****${sharedArkLast4}）`
                    : '复用已保存的火山方舟 Ark 密钥'
                }
                htmlFor="settings-video-reuse-ark"
              >
                <input
                  id="settings-video-reuse-ark"
                  className="ew-settings-switch"
                  type="checkbox"
                  checked={profileEditor.reuseSharedArkKey}
                  onChange={(e) =>
                    setProfileEditor({ ...profileEditor, reuseSharedArkKey: e.target.checked })
                  }
                />
              </SettingsRow>
            ) : null}
            {!profileEditor.reuseSharedArkKey ? (
              <div className="ew-field">
                <span>API Key</span>
                <span className="ew-field-secret">
                  <input
                    aria-label="视频模型 API Key"
                    type={revealKey ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    value={profileEditor.apiKey}
                    placeholder={
                      profileEditor.hasExistingKey
                        ? `已保存${profileEditor.existingKeyLast4 ? ` · ****${profileEditor.existingKeyLast4}` : ''}（留空保持不变）`
                        : '粘贴火山方舟密钥'
                    }
                    onChange={(e) => setProfileEditor({ ...profileEditor, apiKey: e.target.value })}
                  />
                  <IconButton
                    label={revealKey ? '隐藏 API Key' : '显示 API Key'}
                    icon={renderIcon(revealKey ? 'eye' : 'eye-off')}
                    onClick={() => setRevealKey((v) => !v)}
                  />
                </span>
              </div>
            ) : null}
            <SettingsRow label="设为默认视频模型" htmlFor="settings-video-set-default">
              <input
                id="settings-video-set-default"
                className="ew-settings-switch"
                type="checkbox"
                checked={profileEditor.setAsDefault}
                onChange={(e) =>
                  setProfileEditor({ ...profileEditor, setAsDefault: e.target.checked })
                }
              />
            </SettingsRow>
            <p className="ew-settings-note">
              保存后自动生效。视频工具对新任务生效；已有任务请重新打开。
            </p>
          </fieldset>
        </Dialog>
      ) : null}

      {/* Commercial TTS Dialog */}
      {ttsEditor ? (
        <Dialog
          title="商业旁白配音（TTS）"
          confirmLabel={action.busy ? '正在保存…' : '保存配音设置'}
          confirmDisabled={action.busy || !ttsDirty || !ports.saveVideoSettings}
          closable
          onCancel={() => {
            if (!action.busy) {
              setTtsEditor(null);
              setRevealTtsKey(false);
            }
          }}
          onConfirm={() => void submitTtsEditor(false)}
        >
          <fieldset className="ew-settings-dialog-fields" disabled={action.busy}>
            {action.feedback?.error ? (
              <p className="ew-settings-feedback" data-error="true" role="alert">
                {action.feedback.text}
              </p>
            ) : null}
            <SettingsRow label="启用商业旁白配音" htmlFor="settings-video-tts-enabled">
              <input
                id="settings-video-tts-enabled"
                className="ew-settings-switch"
                type="checkbox"
                checked={ttsEditor.enabled}
                onChange={(event) => setTtsEditor({ ...ttsEditor, enabled: event.target.checked })}
              />
            </SettingsRow>
            <div className="ew-field">
              <span>配音接口协议</span>
              <InlineSelect
                field
                ariaLabel="配音接口协议"
                value={ttsEditor.mode}
                placeholder="选择配音协议"
                options={[
                  { id: 'volcengine-v1', label: TTS_MODE_LABEL['volcengine-v1'] },
                  { id: 'volcengine-v3', label: TTS_MODE_LABEL['volcengine-v3'] },
                  { id: 'openai-compat', label: TTS_MODE_LABEL['openai-compat'] },
                ]}
                disabled={action.busy}
                onChange={(mode) =>
                  setTtsEditor({
                    ...ttsEditor,
                    mode: mode as NonNullable<VideoSettingsView['ttsMode']>,
                  })
                }
              />
            </div>
            <div className="ew-field">
              <span>默认播音音色</span>
              <InlineSelect
                field
                ariaLabel="默认播音音色"
                value={ttsEditor.voice}
                placeholder="选择播音音色"
                options={(saved.ttsVoices ?? []).map((v) => ({ id: v.id, label: v.name }))}
                disabled={action.busy}
                onChange={(voice) => setTtsEditor({ ...ttsEditor, voice })}
              />
            </div>
            <label className="ew-field">
              <span>配音接口地址</span>
              <input
                aria-label="配音接口地址"
                value={ttsEditor.baseUrl}
                onChange={(event) => setTtsEditor({ ...ttsEditor, baseUrl: event.target.value })}
              />
            </label>
            <label className="ew-field">
              <span>火山语音 App ID（豆包 v1 必填）</span>
              <input
                aria-label="配音 App ID"
                value={ttsEditor.appId}
                placeholder="火山控制台语音合成应用的 App ID"
                onChange={(event) => setTtsEditor({ ...ttsEditor, appId: event.target.value })}
              />
            </label>
            <div className="ew-field">
              <span>配音 Access Token / API Key</span>
              <span className="ew-field-secret">
                <input
                  aria-label="配音 API Key"
                  type={revealTtsKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={ttsEditor.apiKey}
                  onChange={(event) => setTtsEditor({ ...ttsEditor, apiKey: event.target.value })}
                  placeholder={
                    saved.ttsHasKey ? '已保存或复用现有凭据；留空保持' : '粘贴语音服务密钥'
                  }
                />
                <IconButton
                  label={revealTtsKey ? '隐藏配音密钥' : '显示配音密钥'}
                  icon={renderIcon(revealTtsKey ? 'eye' : 'eye-off')}
                  onClick={() => setRevealTtsKey((v) => !v)}
                />
              </span>
            </div>
          </fieldset>
        </Dialog>
      ) : null}

      {/* Enterprise Brand VI Dialog with Live End-Card Preview */}
      {brandEditor ? (
        <Dialog
          title="企业品牌包装（VI）"
          confirmLabel={action.busy ? '正在保存…' : '保存品牌 VI'}
          confirmDisabled={action.busy || !brandDirty || !ports.saveVideoBrandVi}
          closable
          onCancel={() => {
            if (!action.busy) setBrandEditor(null);
          }}
          onConfirm={() => void submitBrandEditor()}
        >
          <fieldset className="ew-settings-dialog-fields" disabled={action.busy}>
            {action.feedback?.error ? (
              <p className="ew-settings-feedback" data-error="true" role="alert">
                {action.feedback.text}
              </p>
            ) : null}
            <div
              className="ew-brand-vi-preview"
              style={{
                ...(safeHexColor(brandEditor.bgColor)
                  ? { backgroundColor: safeHexColor(brandEditor.bgColor) }
                  : {}),
                ...(safeHexColor(brandEditor.textColor)
                  ? { color: safeHexColor(brandEditor.textColor) }
                  : {}),
              }}
            >
              <strong className="ew-brand-vi-preview-name">
                {brandEditor.brandName.trim() || '您的品牌名称'}
              </strong>
              <span className="ew-brand-vi-preview-slogan">
                {brandEditor.slogan.trim() || '核心宣传语将显示在片尾'}
              </span>
              <span
                className="ew-brand-vi-preview-cta"
                style={
                  safeHexColor(brandEditor.accentColor)
                    ? { backgroundColor: safeHexColor(brandEditor.accentColor) }
                    : undefined
                }
              >
                {brandEditor.ctaText.trim() || '扫码预约演示'}
              </span>
            </div>
            <label className="ew-field">
              <span>公司 / 品牌名称</span>
              <input
                aria-label="品牌名称"
                value={brandEditor.brandName}
                placeholder="例如：EvoWork 智造科技"
                onChange={(event) =>
                  setBrandEditor({ ...brandEditor, brandName: event.target.value })
                }
              />
            </label>
            <label className="ew-field">
              <span>核心宣传语（Slogan）</span>
              <input
                aria-label="品牌宣传语"
                value={brandEditor.slogan}
                placeholder="例如：新品首发 · 效率翻倍"
                onChange={(event) => setBrandEditor({ ...brandEditor, slogan: event.target.value })}
              />
            </label>
            <label className="ew-field">
              <span>片尾行动引导（CTA）</span>
              <input
                aria-label="片尾 CTA"
                value={brandEditor.ctaText}
                placeholder="例如：扫码预约演示 · 限时特惠"
                onChange={(event) =>
                  setBrandEditor({ ...brandEditor, ctaText: event.target.value })
                }
              />
            </label>
            <div className="ew-brand-vi-colors">
              <label className="ew-field">
                <span>尾板底色</span>
                <span className="ew-color-field">
                  <input
                    aria-label="选择尾板底色"
                    type="color"
                    value={safeHexColor(brandEditor.bgColor) ?? ''}
                    onChange={(event) =>
                      setBrandEditor({ ...brandEditor, bgColor: event.target.value })
                    }
                  />
                  <input
                    aria-label="尾板底色"
                    value={brandEditor.bgColor}
                    placeholder="6 位 Hex"
                    onChange={(event) =>
                      setBrandEditor({ ...brandEditor, bgColor: event.target.value })
                    }
                  />
                </span>
              </label>
              <label className="ew-field">
                <span>强调按钮色</span>
                <span className="ew-color-field">
                  <input
                    aria-label="选择强调按钮色"
                    type="color"
                    value={safeHexColor(brandEditor.accentColor) ?? ''}
                    onChange={(event) =>
                      setBrandEditor({ ...brandEditor, accentColor: event.target.value })
                    }
                  />
                  <input
                    aria-label="强调按钮色"
                    value={brandEditor.accentColor}
                    placeholder="6 位 Hex"
                    onChange={(event) =>
                      setBrandEditor({ ...brandEditor, accentColor: event.target.value })
                    }
                  />
                </span>
              </label>
              <label className="ew-field">
                <span>文字颜色</span>
                <span className="ew-color-field">
                  <input
                    aria-label="选择文字颜色"
                    type="color"
                    value={safeHexColor(brandEditor.textColor) ?? ''}
                    onChange={(event) =>
                      setBrandEditor({ ...brandEditor, textColor: event.target.value })
                    }
                  />
                  <input
                    aria-label="文字颜色"
                    value={brandEditor.textColor}
                    placeholder="6 位 Hex"
                    onChange={(event) =>
                      setBrandEditor({ ...brandEditor, textColor: event.target.value })
                    }
                  />
                </span>
              </label>
            </div>
            <label className="ew-field">
              <span>Logo 图片路径（工作区相对路径，可选）</span>
              <input
                aria-label="Logo 图片路径"
                value={brandEditor.logoPath}
                placeholder="例如：assets/logo.png"
                onChange={(event) =>
                  setBrandEditor({ ...brandEditor, logoPath: event.target.value })
                }
              />
            </label>
            <label className="ew-field">
              <span>二维码图片路径（工作区相对路径，可选）</span>
              <input
                aria-label="二维码图片路径"
                value={brandEditor.qrImagePath}
                placeholder="例如：assets/qr.png"
                onChange={(event) =>
                  setBrandEditor({ ...brandEditor, qrImagePath: event.target.value })
                }
              />
            </label>
            <p className="ew-settings-note">
              保存后写入当前工作区 .evowork/brand-vi.json，仅本机合成使用，永不上传云端。
            </p>
          </fieldset>
        </Dialog>
      ) : null}

      {/* Delete Confirmation Dialog */}
      {confirmDeleteId ? (
        <Dialog
          title="删除视频模型配置？"
          confirmLabel="确认删除"
          variant="danger"
          confirmDisabled={action.busy}
          onCancel={() => {
            if (!action.busy) setConfirmDeleteId(null);
          }}
          onConfirm={() => void confirmDeleteModel()}
        >
          <p>
            将删除 <strong>{deleteTarget?.name ?? confirmDeleteId}</strong> 及该模型对应的独立密钥。
            {isDeletingLast ? '这是最后一个视频模型，删除后将自动停用 AI 视频工具。' : ''}
            已有视频产物和任务历史不会被删除。
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}

const VIDEO_STATES: Record<string, string> = {
  awaitingApproval: '等待上传与费用确认',
  submitting: '正在提交异步视频任务',
  queued: '已进入云端渲染队列',
  running: '服务商正在渲染视频',
  downloading: '正在流式下载并校验 MP4',
  composing: '本机 FFmpeg 正在拼接合成与压制字幕',
  saving: '本机交付保存需要恢复',
  completed: '视频已完成',
  failed: '视频生成失败',
  cancelled: '已取消',
  expired: '远端临时片源已过期',
  outcomeUnknown: '结果未知，可能已计费',
};

const ACTIVE_VIDEO_STATES = new Set([
  'awaitingApproval',
  'submitting',
  'queued',
  'running',
  'downloading',
]);

export function VideoOperationCard({
  ports,
  threadId,
  callId,
  onOpen,
}: {
  readonly ports?: VideoUiPorts | undefined;
  readonly threadId?: string | undefined;
  readonly callId: string;
  readonly onOpen?: ((id: string) => void) | undefined;
}) {
  const [operations, setOperations] = useState<VideoOperationView[]>([]);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [confirmRetry, setConfirmRetry] = useState(false);

  useEffect(() => {
    if (!threadId || !ports?.getVideoOperations) return;
    let active = true;
    const refresh = () =>
      void ports.getVideoOperations!({ threadId })
        .then((rows) => {
          if (active) setOperations(rows);
        })
        .catch(() => {
          if (active) setError('未能读取视频操作状态。');
        });
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [ports, threadId]);

  const operation =
    operations.find((o) => o.id === callId) ?? operations.find((o) => o.callId === callId);

  useEffect(() => {
    let active = true;
    setPreview('');
    if (operation?.artifactId) {
      void ports
        ?.readResultPreview?.({ artifactId: operation.artifactId })
        .then((p) => {
          if (active && p.kind === 'video' && p.content) setPreview(p.content);
        })
        .catch(() => {
          if (active) setError('视频预览不可用，可从结果面板打开。');
        });
    }
    return () => {
      active = false;
    };
  }, [operation?.artifactId, ports]);

  async function resolveConfirm() {
    if (!threadId || !operation) return;
    try {
      if (!ports?.acknowledgeVideoOutcome) return;
      await ports.acknowledgeVideoOutcome({ operationId: operation.id });
      setConfirmRetry(false);
      setError('已确认。再次发送视频需求后会发起新操作。');
    } catch {
      setError('操作未完成。');
    }
  }

  async function revoke() {
    if (!threadId || !ports?.revokeVideoAuthorization) return;
    try {
      await ports.revokeVideoAuthorization({ threadId });
      setOperations((rows) => rows.map((row) => ({ ...row, remainingAuthorized: undefined })));
      setError('已撤销连续授权，下次生成镜头时将重新确认。');
    } catch {
      setError('撤销失败，请重试。');
    }
  }

  return (
    <div className="ew-video-operation" aria-label="AI 视频操作">
      <strong>
        {operation ? (VIDEO_STATES[operation.status] ?? operation.status) : '正在核对视频操作…'}
      </strong>
      {operation ? (
        <p>
          {operation.operationKind === 'compose_local' ? '本机品牌合成（¥0）' : operation.model}
          {operation.shotId
            ? operation.operationKind === 'compose_local'
              ? ` · 版本 ${operation.shotId}`
              : ` · 镜头 ${operation.shotId}`
            : ''}{' '}
          · {operation.resolution} · {operation.aspectRatio}
          {operation.operationKind === 'compose_local'
            ? ''
            : ` · ${operation.durationSec}s · ${operation.generateAudio ? '含原生音效' : '无声'}`}
        </p>
      ) : null}
      {preview ? (
        <video
          className="ew-video-operation-player"
          src={preview}
          poster={operation?.posterUrl ?? undefined}
          controls
          preload="metadata"
          playsInline
          aria-label="AI 生成的视频"
        />
      ) : null}
      <div>
        {operation?.artifactId ? (
          <PillButton onClick={() => onOpen?.(operation.artifactId!)}>打开视频</PillButton>
        ) : null}
        {operation && ACTIVE_VIDEO_STATES.has(operation.status) && ports?.cancelVideoOperation ? (
          <PillButton
            variant="danger"
            onClick={() =>
              void ports.cancelVideoOperation!({ threadId: threadId!, operationId: operation.id })
                .then(() => setError('已请求取消；不能保证服务商免除已产生的计算费用。'))
                .catch(() => setError('取消视频任务失败。'))
            }
          >
            取消生成
          </PillButton>
        ) : null}
        {operation?.status === 'outcomeUnknown' && operation.needsRiskAcknowledgement !== false ? (
          <PillButton onClick={() => setConfirmRetry(true)}>确认可能重复计费后再生成</PillButton>
        ) : null}
        {operation &&
        ['queued', 'running', 'downloading', 'saving'].includes(operation.status) &&
        ports?.recoverVideoOperations ? (
          <PillButton
            onClick={() =>
              void ports.recoverVideoOperations!().catch(() => setError('恢复视频状态失败。'))
            }
          >
            检查并恢复状态
          </PillButton>
        ) : null}
      </div>
      {operation?.remainingAuthorized ? (
        <div>
          本任务连续授权剩余 {operation.remainingAuthorized} 次{' '}
          <PillButton onClick={() => void revoke()}>撤销连续授权</PillButton>
        </div>
      ) : null}
      {confirmRetry ? (
        <div role="alert">
          <p>原请求可能已经计费。确认允许随后发起新的付费视频生成？</p>
          <PillButton onClick={() => void resolveConfirm()}>确认</PillButton>
          <PillButton onClick={() => setConfirmRetry(false)}>取消</PillButton>
        </div>
      ) : null}
      {operation?.errorCode ? (
        <p>
          {operation.errorCode === 'VIDEO_MODEL_NOT_ACTIVATED'
            ? '所选视频型号尚未在火山方舟控制台开通模型服务，请开通后再试。'
            : operation.errorCode === 'VIDEO_FFMPEG_UNAVAILABLE'
              ? '本机未检测到 FFmpeg，无法执行多镜拼接与品牌包装；请安装 FFmpeg 或配置 EVOWORK_FFMPEG_BIN。'
              : operation.errorCode}
        </p>
      ) : null}
      {error ? <p role="status">{error}</p> : null}
    </div>
  );
}
