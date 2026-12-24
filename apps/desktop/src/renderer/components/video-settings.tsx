import { useEffect, useRef, useState } from 'react';
import type {
  ConfiguredVideoModelView,
  FilePreviewView,
  SaveVideoBrandViInput,
  SaveVideoSettingsInput,
  UpsertVideoModelInput,
  VerifyVideoConnectionInput,
  VideoBrandViView,
  VideoOperationView,
  VideoProviderId,
  VideoSettingsView,
} from '../../shared/ipc.js';
import { Banner, Dialog, PillButton } from './primitives.js';
import { InlineSelect } from './menu.js';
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

interface VideoProfileDraft {
  id?: string | undefined;
  name: string;
  provider: VideoProviderId;
  upstreamModel: string;
  baseUrl: string;
  apiKey: string;
  reuseSharedArkKey: boolean;
  setAsDefault: boolean;
}

const KEY_SOURCE_LABEL: Record<VideoSettingsView['keySource'], string> = {
  dedicated: '已保存独立视频密钥',
  'shared-ark': '复用已保存的火山方舟 Ark 密钥',
  none: '尚未配置密钥',
};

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
  const [draft, setDraft] = useState<VideoSettingsView>();
  const [key, setKey] = useState('');
  const [ttsKey, setTtsKey] = useState('');
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [ttsExpanded, setTtsExpanded] = useState(false);
  const [brandExpanded, setBrandExpanded] = useState(false);
  const [brandSaved, setBrandSaved] = useState<VideoBrandViView>();
  const [brandDraft, setBrandDraft] = useState<VideoBrandViView>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [profileEditor, setProfileEditor] = useState<VideoProfileDraft | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const action = useSettingsAction();
  const revision = useRef(resetRevision);
  const verification = useRef('');

  const brandDirty =
    !!brandSaved &&
    !!brandDraft &&
    (brandDraft.brandName !== brandSaved.brandName ||
      brandDraft.slogan !== brandSaved.slogan ||
      brandDraft.ctaText !== brandSaved.ctaText ||
      brandDraft.logoPath !== brandSaved.logoPath ||
      brandDraft.qrImagePath !== brandSaved.qrImagePath ||
      brandDraft.bgColor !== brandSaved.bgColor ||
      brandDraft.accentColor !== brandSaved.accentColor ||
      brandDraft.textColor !== brandSaved.textColor);

  const ttsDirty =
    !!saved &&
    !!draft &&
    (ttsKey !== '' ||
      Boolean(draft.ttsEnabled) !== Boolean(saved.ttsEnabled) ||
      (draft.ttsMode ?? 'volcengine-v1') !== (saved.ttsMode ?? 'volcengine-v1') ||
      (draft.ttsBaseUrl ?? '') !== (saved.ttsBaseUrl ?? '') ||
      (draft.ttsVoice ?? '') !== (saved.ttsVoice ?? '') ||
      (draft.ttsAppId ?? '') !== (saved.ttsAppId ?? ''));

  const dirty =
    profileEditor !== null ||
    brandDirty ||
    ttsDirty ||
    (!!saved &&
      !!draft &&
      (key !== '' || draft.model !== saved.model || draft.baseUrl !== saved.baseUrl));

  useEffect(() => {
    let active = true;
    setLoadError(undefined);
    void ports
      ?.getVideoSettings?.()
      .then((view) => {
        if (active) {
          setSaved(view);
          setDraft(view);
        }
      })
      .catch(() => {
        if (active) setLoadError('未能读取视频设置，请重试。');
      });
    void ports
      ?.getVideoBrandVi?.()
      .then((vi) => {
        if (active) {
          setBrandSaved(vi);
          setBrandDraft(vi);
        }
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
    setDraft(saved);
    setBrandDraft(brandSaved);
    setKey('');
    setTtsKey('');
    setExpanded(false);
    setTtsExpanded(false);
    setBrandExpanded(false);
    setProfileEditor(null);
    setConfirmDeleteId(null);
  }, [resetRevision, saved, brandSaved]);

  function openNewProfile() {
    const preset = saved?.presetModels?.[0];
    setProfileEditor({
      name: '',
      provider: preset?.provider ?? 'ark-seedance',
      upstreamModel: '',
      baseUrl: preset?.baseUrl ?? 'https://ark.cn-beijing.volces.com/api/v3/',
      apiKey: '',
      reuseSharedArkKey: false,
      setAsDefault: false,
    });
  }

  function openEditProfile(item: ConfiguredVideoModelView) {
    setProfileEditor({
      id: item.id,
      name: item.name,
      provider: item.provider,
      upstreamModel: item.upstreamModel,
      baseUrl: item.baseUrl,
      apiKey: '',
      reuseSharedArkKey: item.keySource === 'shared-ark',
      setAsDefault: item.id === saved?.model,
    });
  }

  async function submitProfileEditor() {
    if (!profileEditor || !ports?.upsertVideoModel) return;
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
        setDraft(next);
      },
      profileEditor.id ? '视频模型配置已更新。' : '视频模型已添加。',
    );
    if (ok) setProfileEditor(null);
  }

  async function switchDefaultModel(item: ConfiguredVideoModelView) {
    if (!saved || !ports?.saveVideoSettings) return;
    await action.run(async () => {
      const next = await ports.saveVideoSettings!({
        enabled: saved.enabled,
        model: item.id,
        baseUrl: item.baseUrl,
      });
      setSaved(next);
      setDraft(next);
    }, `已将默认视频模型切换为 ${item.name}。`);
  }

  async function confirmDeleteModel() {
    if (!confirmDeleteId || !ports?.deleteVideoModel) return;
    const targetId = confirmDeleteId;
    const ok = await action.run(async () => {
      const next = await ports.deleteVideoModel!({ id: targetId });
      setSaved(next);
      setDraft(next);
    }, '视频模型已删除。');
    if (ok) setConfirmDeleteId(null);
  }

  async function saveTts(clearTtsKey = false) {
    if (!draft || !ports?.saveVideoSettings) return;
    const ok = await action.run(
      async () => {
        const next = await ports.saveVideoSettings!({
          enabled: draft.enabled,
          model: draft.model,
          baseUrl: draft.baseUrl.trim(),
          ttsEnabled: draft.ttsEnabled === true,
          ...(draft.ttsMode ? { ttsMode: draft.ttsMode } : {}),
          ...(draft.ttsBaseUrl ? { ttsBaseUrl: draft.ttsBaseUrl.trim() } : {}),
          ...(draft.ttsVoice ? { ttsVoice: draft.ttsVoice.trim() } : {}),
          ...(draft.ttsAppId !== undefined ? { ttsAppId: draft.ttsAppId.trim() } : {}),
          ...(ttsKey.trim() ? { ttsApiKey: ttsKey.trim() } : {}),
          ...(clearTtsKey ? { clearTtsKey: true } : {}),
        });
        setSaved(next);
        setDraft(next);
        setTtsKey('');
      },
      clearTtsKey ? '独立配音密钥已移除。' : '商业旁白配音（TTS）配置已保存。',
    );
    if (ok) setTtsExpanded(false);
  }

  async function saveBrandVi() {
    if (!brandDraft || !ports?.saveVideoBrandVi) return;
    const ok = await action.run(async () => {
      const next = await ports.saveVideoBrandVi!({
        ...(brandDraft.workspacePath ? { workspacePath: brandDraft.workspacePath } : {}),
        brandName: brandDraft.brandName,
        slogan: brandDraft.slogan,
        ctaText: brandDraft.ctaText,
        logoPath: brandDraft.logoPath,
        qrImagePath: brandDraft.qrImagePath,
        bgColor: brandDraft.bgColor,
        accentColor: brandDraft.accentColor,
        textColor: brandDraft.textColor,
      });
      setBrandSaved(next);
      setBrandDraft(next);
    }, '企业品牌 VI 已保存到工作区 .evowork/brand-vi.json（仅本机合成使用，永不上传云端）。');
    if (ok) setBrandExpanded(false);
  }

  async function save(clearKey = false) {
    if (!draft || !ports?.saveVideoSettings) return;
    const input: SaveVideoSettingsInput = {
      enabled: draft.enabled,
      model: draft.model,
      baseUrl: draft.baseUrl.trim(),
      ...(key.trim() ? { apiKey: key.trim() } : {}),
      ...(clearKey ? { clearKey: true } : {}),
    };
    const ok = await action.run(
      async () => {
        const next = await ports.saveVideoSettings!(input);
        setSaved(next);
        setDraft(next);
        setKey('');
      },
      clearKey ? '独立视频密钥已移除。' : '已保存。视频工具对新任务生效；已有任务请重新打开。',
    );
    if (ok) {
      setExpanded(false);
      setConfirmRemove(false);
    }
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
  if (!saved || !draft)
    return (
      <p className="ew-settings-note" role="status">
        正在读取视频设置…
      </p>
    );

  return (
    <div className="ew-settings-section ew-video-settings">
      <SettingsRow
        label="启用 AI 视频"
        htmlFor="settings-video-enabled"
        description="在任务中生成广告或产品推广视频（火山方舟 Seedance，支持首帧图生视频与原生音效）。"
      >
        <input
          id="settings-video-enabled"
          className="ew-settings-switch"
          type="checkbox"
          checked={pendingEnabled ?? saved.enabled}
          disabled={action.busy || dirty || !ports.saveVideoSettings}
          onChange={(event) => {
            const enabled = event.target.checked;
            setPendingEnabled(enabled);
            void action
              .run(async () => {
                const next = await ports.saveVideoSettings!({
                  enabled,
                  model: saved.model,
                  baseUrl: saved.baseUrl,
                });
                setSaved(next);
                setDraft(next);
              })
              .finally(() => setPendingEnabled(null));
          }}
        />
      </SettingsRow>
      <SettingsRow
        label={saved.models.find((model) => model.id === saved.model)?.name ?? saved.model}
        description={
          <>
            <p>独立于对话模型；可复用图片 Ark 密钥或独立配置</p>
            <p>{KEY_SOURCE_LABEL[saved.keySource]}</p>
            <p>
              本机合成（FFmpeg 多镜拼接/字幕/品牌尾板）：
              {saved.ffmpegAvailable
                ? `已就绪（${saved.ffmpegSource === 'env' ? '环境变量' : saved.ffmpegSource === 'bundled' ? '随包' : '系统路径'}）`
                : '未检测到（需安装 FFmpeg 或设置 EVOWORK_FFMPEG_BIN）'}
            </p>
          </>
        }
      >
        <PillButton
          disabled={action.busy}
          onClick={() => setExpanded((value) => !value)}
          expanded={expanded}
        >
          配置视频模型
        </PillButton>
      </SettingsRow>
      {expanded ? (
        <div className="ew-settings-form">
          <div className="ew-field">
            <span>视频模型</span>
            <InlineSelect
              ariaLabel="视频模型"
              value={draft.model}
              placeholder="选择视频模型"
              options={draft.models.map((model) => ({ id: model.id, label: model.name }))}
              disabled={action.busy}
              onChange={(model) => setDraft({ ...draft, model })}
            />
          </div>
          <label className="ew-field">
            <span>接口地址</span>
            <input
              aria-label="视频接口地址"
              value={draft.baseUrl}
              disabled={action.busy}
              onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
            />
          </label>
          <label className="ew-field">
            <span>Ark 视频 API Key（留空自动复用图片 Ark 密钥）</span>
            <input
              aria-label="Ark 视频 API Key"
              type="password"
              autoComplete="off"
              value={key}
              disabled={action.busy}
              onChange={(event) => setKey(event.target.value)}
              placeholder={
                saved.keySource === 'dedicated'
                  ? '已保存独立密钥；留空保持'
                  : saved.keySource === 'shared-ark'
                    ? '当前复用图片 Ark 密钥；如需独立请粘贴'
                    : '粘贴火山方舟密钥'
              }
            />
          </label>
          <p className="ew-settings-note">
            更改参数后需要保存。视频工具对新任务生效；已有任务请重新打开。
          </p>
          <div className="ew-settings-form-actions">
            <PillButton
              disabled={
                action.busy ||
                dirty ||
                !saved.enabled ||
                !saved.hasKey ||
                !ports.verifyVideoConnection
              }
              disabledReason={dirty ? '请先保存配置，再测试已保存的视频型号与凭据。' : undefined}
              onClick={() =>
                void action.run(
                  async () => {
                    verification.current = await ports.verifyVideoConnection!();
                  },
                  () => verification.current,
                  '正在测试已保存视频配置…',
                )
              }
            >
              测试已保存配置
            </PillButton>
            <span className="ew-settings-note" role="status">
              {dirty ? '未保存' : null}
            </span>
            <PillButton
              disabled={action.busy}
              onClick={() => {
                setDraft(saved);
                setKey('');
                setExpanded(false);
              }}
            >
              取消
            </PillButton>
            <PillButton
              variant="accent"
              disabled={action.busy || !dirty || !draft.baseUrl.trim() || !ports.saveVideoSettings}
              onClick={() => void save()}
            >
              {action.busy ? '正在保存…' : '保存视频设置'}
            </PillButton>
          </div>
          <PillButton
            variant="danger"
            disabled={
              action.busy || dirty || saved.keySource !== 'dedicated' || !ports.saveVideoSettings
            }
            onClick={() => setConfirmRemove(true)}
          >
            移除独立视频密钥
          </PillButton>
        </div>
      ) : null}
      {saved.configuredModels || ports.upsertVideoModel ? (
        <div className="ew-settings-model-directory">
          <div className="ew-settings-model-card-head">
            <div>
              <h3 className="ew-settings-model-card-title">已配置的视频模型</h3>
            </div>
            {ports.upsertVideoModel ? (
              <PillButton
                variant="accent"
                disabled={action.busy || profileEditor !== null}
                onClick={openNewProfile}
              >
                添加视频模型
              </PillButton>
            ) : null}
          </div>
          {profileEditor ? (
            <div className="ew-settings-form">
              {saved.presetModels?.length ? (
                <div className="ew-field">
                  <span>快速填充预设（可选）</span>
                  <InlineSelect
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
                  disabled={action.busy}
                  placeholder="例如：Seedance 2.6 Flash（快速试跑）"
                  onChange={(e) => setProfileEditor({ ...profileEditor, name: e.target.value })}
                />
              </label>
              <label className="ew-field">
                <span>上游模型 ID</span>
                <input
                  aria-label="视频上游模型 ID"
                  value={profileEditor.upstreamModel}
                  disabled={action.busy}
                  placeholder="例如：doubao-seedance-2-6-flash-261215"
                  onChange={(e) =>
                    setProfileEditor({ ...profileEditor, upstreamModel: e.target.value })
                  }
                />
              </label>
              <label className="ew-field">
                <span>接口地址</span>
                <input
                  aria-label="新增视频模型接口地址"
                  value={profileEditor.baseUrl}
                  disabled={action.busy}
                  onChange={(e) => setProfileEditor({ ...profileEditor, baseUrl: e.target.value })}
                />
              </label>
              <SettingsRow label="复用已保存的火山方舟 Ark 密钥" htmlFor="settings-video-reuse-ark">
                <input
                  id="settings-video-reuse-ark"
                  className="ew-settings-switch"
                  type="checkbox"
                  checked={profileEditor.reuseSharedArkKey}
                  disabled={action.busy}
                  onChange={(e) =>
                    setProfileEditor({ ...profileEditor, reuseSharedArkKey: e.target.checked })
                  }
                />
              </SettingsRow>
              {!profileEditor.reuseSharedArkKey ? (
                <label className="ew-field">
                  <span>API Key（留空自动复用 Ark 密钥）</span>
                  <input
                    aria-label="新增视频模型 API Key"
                    type="password"
                    autoComplete="off"
                    value={profileEditor.apiKey}
                    disabled={action.busy}
                    placeholder={profileEditor.id ? '留空保持原有密钥' : '粘贴火山方舟密钥'}
                    onChange={(e) => setProfileEditor({ ...profileEditor, apiKey: e.target.value })}
                  />
                </label>
              ) : null}
              <SettingsRow label="设为默认视频模型" htmlFor="settings-video-set-default">
                <input
                  id="settings-video-set-default"
                  className="ew-settings-switch"
                  type="checkbox"
                  checked={profileEditor.setAsDefault}
                  disabled={action.busy}
                  onChange={(e) =>
                    setProfileEditor({ ...profileEditor, setAsDefault: e.target.checked })
                  }
                />
              </SettingsRow>
              <div className="ew-settings-form-actions">
                <PillButton disabled={action.busy} onClick={() => setProfileEditor(null)}>
                  取消
                </PillButton>
                <PillButton
                  variant="accent"
                  disabled={
                    action.busy ||
                    !profileEditor.upstreamModel.trim() ||
                    !profileEditor.baseUrl.trim()
                  }
                  onClick={() => void submitProfileEditor()}
                >
                  {action.busy ? '正在保存…' : profileEditor.id ? '保存修改' : '保存视频模型'}
                </PillButton>
              </div>
            </div>
          ) : null}
          {saved.configuredModels?.length ? (
            <ul className="ew-settings-model-list">
              {saved.configuredModels.map((item) => {
                const isDefault = item.id === saved.model;
                return (
                  <li key={item.id} className="ew-settings-model-row">
                    <div className="ew-settings-model-copy">
                      <div className="ew-settings-model-name">
                        <span className="ew-settings-model-id" title={item.id}>
                          {item.name}
                        </span>
                        {isDefault ? <span className="ew-settings-model-kind">默认</span> : null}
                      </div>
                      <span className="ew-settings-model-meta">
                        {VIDEO_PROVIDER_LABEL[item.provider]} · {item.upstreamModel}
                      </span>
                      {item.hasKey ? (
                        <span className="ew-settings-model-meta">
                          {KEY_SOURCE_LABEL[item.keySource]}
                          {item.keyLast4 ? `（****${item.keyLast4}）` : ''}
                        </span>
                      ) : (
                        <span className="ew-settings-model-warn">尚未配置密钥</span>
                      )}
                    </div>
                    <div className="ew-settings-model-actions">
                      {!isDefault && ports.saveVideoSettings ? (
                        <PillButton
                          disabled={action.busy}
                          onClick={() => void switchDefaultModel(item)}
                        >
                          设为默认
                        </PillButton>
                      ) : null}
                      {ports.verifyVideoConnection ? (
                        <PillButton
                          disabled={action.busy || !saved.enabled || !item.hasKey}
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
                        >
                          测试
                        </PillButton>
                      ) : null}
                      {ports.upsertVideoModel ? (
                        <PillButton disabled={action.busy} onClick={() => openEditProfile(item)}>
                          编辑
                        </PillButton>
                      ) : null}
                      {ports.deleteVideoModel && saved.configuredModels!.length > 1 ? (
                        <PillButton
                          variant="danger"
                          disabled={action.busy}
                          onClick={() => setConfirmDeleteId(item.id)}
                        >
                          删除
                        </PillButton>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
      <SettingsRow
        label="商业旁白配音（TTS）"
        description={
          <>
            <p>
              {saved.ttsEnabled
                ? `已启用（${saved.ttsMode ?? 'volcengine-v1'} · 音色 ${saved.ttsVoice ?? '默认'}）`
                : '默认关闭；开启后可为广告视频生成播音级中文旁白、毫秒级精准字幕与 BGM 自动闪避'}
            </p>
            <p>调用前逐次确认字数与音色，仅播报台词出网，不上传本地文档或视频片段。</p>
          </>
        }
      >
        <PillButton
          disabled={action.busy}
          onClick={() => setTtsExpanded((value) => !value)}
          expanded={ttsExpanded}
        >
          配置商业配音
        </PillButton>
      </SettingsRow>
      {ttsExpanded ? (
        <div className="ew-settings-form">
          <SettingsRow label="启用商业旁白配音" htmlFor="settings-video-tts-enabled">
            <input
              id="settings-video-tts-enabled"
              className="ew-settings-switch"
              type="checkbox"
              checked={draft.ttsEnabled === true}
              disabled={action.busy}
              onChange={(event) => setDraft({ ...draft, ttsEnabled: event.target.checked })}
            />
          </SettingsRow>
          <div className="ew-field">
            <span>配音接口协议</span>
            <InlineSelect
              ariaLabel="配音接口协议"
              value={draft.ttsMode ?? 'volcengine-v1'}
              placeholder="选择配音协议"
              options={[
                { id: 'volcengine-v1', label: '火山豆包语音 v1（HTTP）' },
                { id: 'volcengine-v3', label: '火山豆包语音 v3（Seed-TTS 2.0）' },
                { id: 'openai-compat', label: 'OpenAI 兼容（/audio/speech）' },
              ]}
              disabled={action.busy}
              onChange={(mode) =>
                setDraft({
                  ...draft,
                  ttsMode: mode as VideoSettingsView['ttsMode'],
                })
              }
            />
          </div>
          <div className="ew-field">
            <span>默认播音音色</span>
            <InlineSelect
              ariaLabel="默认播音音色"
              value={draft.ttsVoice ?? ''}
              placeholder="选择播音音色"
              options={(saved.ttsVoices ?? []).map((v) => ({ id: v.id, label: v.name }))}
              disabled={action.busy}
              onChange={(voice) => setDraft({ ...draft, ttsVoice: voice })}
            />
          </div>
          <label className="ew-field">
            <span>配音接口地址</span>
            <input
              aria-label="配音接口地址"
              value={draft.ttsBaseUrl ?? ''}
              disabled={action.busy}
              onChange={(event) => setDraft({ ...draft, ttsBaseUrl: event.target.value })}
            />
          </label>
          <label className="ew-field">
            <span>火山语音 App ID（豆包 v1 必填）</span>
            <input
              aria-label="配音 App ID"
              value={draft.ttsAppId ?? ''}
              disabled={action.busy}
              placeholder="火山控制台语音合成应用的 App ID"
              onChange={(event) => setDraft({ ...draft, ttsAppId: event.target.value })}
            />
          </label>
          <label className="ew-field">
            <span>配音 Access Token / API Key</span>
            <input
              aria-label="配音 API Key"
              type="password"
              autoComplete="off"
              value={ttsKey}
              disabled={action.busy}
              onChange={(event) => setTtsKey(event.target.value)}
              placeholder={saved.ttsHasKey ? '已保存或复用现有凭据；留空保持' : '粘贴语音服务密钥'}
            />
          </label>
          <div className="ew-settings-form-actions">
            <span className="ew-settings-note" role="status">
              {ttsDirty ? '未保存' : null}
            </span>
            <PillButton
              disabled={action.busy}
              onClick={() => {
                setDraft(saved);
                setTtsKey('');
                setTtsExpanded(false);
              }}
            >
              取消
            </PillButton>
            <PillButton
              variant="accent"
              disabled={action.busy || !ttsDirty || !ports.saveVideoSettings}
              onClick={() => void saveTts(false)}
            >
              {action.busy ? '正在保存…' : '保存配音设置'}
            </PillButton>
          </div>
        </div>
      ) : null}
      {ports.getVideoBrandVi && brandDraft ? (
        <>
          <SettingsRow
            label="企业品牌包装（VI）"
            description={
              <>
                <p>
                  {brandSaved?.brandName
                    ? `${brandSaved.brandName}${brandSaved.slogan ? ` · ${brandSaved.slogan}` : ''}`
                    : '尚未配置片尾品牌信息；保存后写入当前工作区 .evowork/brand-vi.json'}
                </p>
                <p>仅用于本机 FFmpeg 品牌尾板与水印合成，永不上传云端。</p>
              </>
            }
          >
            <PillButton
              disabled={action.busy}
              onClick={() => setBrandExpanded((value) => !value)}
              expanded={brandExpanded}
            >
              配置品牌尾板
            </PillButton>
          </SettingsRow>
          {brandExpanded ? (
            <div className="ew-settings-form">
              <label className="ew-field">
                <span>公司 / 品牌名称</span>
                <input
                  aria-label="品牌名称"
                  value={brandDraft.brandName}
                  disabled={action.busy}
                  placeholder="例如：EvoWork 智造科技"
                  onChange={(event) =>
                    setBrandDraft({ ...brandDraft, brandName: event.target.value })
                  }
                />
              </label>
              <label className="ew-field">
                <span>核心宣传语（Slogan）</span>
                <input
                  aria-label="品牌宣传语"
                  value={brandDraft.slogan}
                  disabled={action.busy}
                  placeholder="例如：新品首发 · 效率翻倍"
                  onChange={(event) => setBrandDraft({ ...brandDraft, slogan: event.target.value })}
                />
              </label>
              <label className="ew-field">
                <span>片尾行动引导（CTA）</span>
                <input
                  aria-label="片尾 CTA"
                  value={brandDraft.ctaText}
                  disabled={action.busy}
                  placeholder="例如：扫码预约演示 · 限时特惠"
                  onChange={(event) =>
                    setBrandDraft({ ...brandDraft, ctaText: event.target.value })
                  }
                />
              </label>
              <label className="ew-field">
                <span>Logo 图片路径（工作区相对路径，可选）</span>
                <input
                  aria-label="Logo 图片路径"
                  value={brandDraft.logoPath}
                  disabled={action.busy}
                  placeholder="例如：assets/logo.png"
                  onChange={(event) =>
                    setBrandDraft({ ...brandDraft, logoPath: event.target.value })
                  }
                />
              </label>
              <label className="ew-field">
                <span>二维码图片路径（工作区相对路径，可选）</span>
                <input
                  aria-label="二维码图片路径"
                  value={brandDraft.qrImagePath}
                  disabled={action.busy}
                  placeholder="例如：assets/qr.png"
                  onChange={(event) =>
                    setBrandDraft({ ...brandDraft, qrImagePath: event.target.value })
                  }
                />
              </label>
              <label className="ew-field">
                <span>尾板底色（Hex）</span>
                <input
                  aria-label="尾板底色"
                  value={brandDraft.bgColor}
                  disabled={action.busy}
                  placeholder="输入 6 位十六进制色值（默认深蓝底）"
                  onChange={(event) =>
                    setBrandDraft({ ...brandDraft, bgColor: event.target.value })
                  }
                />
              </label>
              <label className="ew-field">
                <span>强调按钮色（Hex）</span>
                <input
                  aria-label="强调按钮色"
                  value={brandDraft.accentColor}
                  disabled={action.busy}
                  placeholder="输入 6 位十六进制色值（默认品牌绿）"
                  onChange={(event) =>
                    setBrandDraft({ ...brandDraft, accentColor: event.target.value })
                  }
                />
              </label>
              <label className="ew-field">
                <span>文字颜色（Hex）</span>
                <input
                  aria-label="文字颜色"
                  value={brandDraft.textColor}
                  disabled={action.busy}
                  placeholder="输入 6 位十六进制色值（默认纯白）"
                  onChange={(event) =>
                    setBrandDraft({ ...brandDraft, textColor: event.target.value })
                  }
                />
              </label>
              <div className="ew-settings-form-actions">
                <span className="ew-settings-note" role="status">
                  {brandDirty ? '未保存' : null}
                </span>
                <PillButton
                  disabled={action.busy}
                  onClick={() => {
                    setBrandDraft(brandSaved);
                    setBrandExpanded(false);
                  }}
                >
                  取消
                </PillButton>
                <PillButton
                  variant="accent"
                  disabled={action.busy || !brandDirty || !ports.saveVideoBrandVi}
                  onClick={() => void saveBrandVi()}
                >
                  {action.busy ? '正在保存…' : '保存品牌 VI'}
                </PillButton>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      <SettingsFeedback feedback={action.feedback} />
      {saved.secretBackend === 'plaintext-fallback' || saved.secretBackend === 'unavailable' ? (
        <Banner tone="warning">
          {saved.secretBackend === 'plaintext-fallback'
            ? '视频密钥以明文文件保存，请留意这台电脑的访问权限。'
            : '系统密钥库不可用，视频密钥无法加密保存。'}
        </Banner>
      ) : null}
      <p className="ew-settings-note">
        服务商按规格与时长计费。可单次确认，或在本任务内连续授权 10
        个镜头。用完后再次询问，可随时撤销。退出应用后授权失效，恢复进度不重复提交。
      </p>
      {confirmRemove ? (
        <Dialog
          title="移除独立视频密钥？"
          confirmLabel="确认移除"
          variant="danger"
          confirmDisabled={action.busy}
          onCancel={() => {
            if (!action.busy) setConfirmRemove(false);
          }}
          onConfirm={() => void save(true)}
        >
          <p>移除后若仍保存了图片 Ark 密钥将自动回落复用；已有视频产物和任务历史不会被删除。</p>
        </Dialog>
      ) : null}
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
          <p>删除后将同时移除该模型对应的独立密钥。已有视频产物和任务历史不会被删除。</p>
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
