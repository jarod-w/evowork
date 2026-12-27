import { useEffect, useRef, useState } from 'react';
import type {
  ConfiguredImageModelView,
  FilePreviewView,
  ImageModelPresetView,
  ImageOperationView,
  ImageProviderId,
  ImageSettingsView,
  SaveImageSettingsInput,
  UpsertImageModelInput,
  VerifyImageConnectionInput,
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

export interface ImageUiPorts {
  verifyImageConnection?(input?: VerifyImageConnectionInput): Promise<string>;
  getImageSettings?(): Promise<ImageSettingsView>;
  saveImageSettings?(input: SaveImageSettingsInput): Promise<ImageSettingsView>;
  upsertImageModel?(input: UpsertImageModelInput): Promise<ImageSettingsView>;
  deleteImageModel?(input: { id: string }): Promise<ImageSettingsView>;
  getImageOperations?(input: { threadId: string }): Promise<ImageOperationView[]>;
  recoverImageFiles?(): Promise<void>;
  acknowledgeImageOutcome?(input: { threadId: string; operationId: string }): Promise<void>;
  revokeImageAuthorization?(input: { threadId: string }): Promise<void>;
  readResultPreview?(input: { artifactId: string }): Promise<FilePreviewView>;
}

const IMAGE_PROVIDER_LABEL: Record<ImageProviderId, string> = {
  'ark-seedream': '火山方舟 Seedream',
  'openai-images': 'OpenAI Images 兼容',
};

const ARK_IMAGE_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3/';
const OPENAI_IMAGE_BASE_URL = 'https://api.openai.com/v1/';

interface ImageProfileDraft {
  id?: string | undefined;
  name: string;
  provider: ImageProviderId;
  upstreamModel: string;
  baseUrl: string;
  apiKey: string;
  hasExistingKey: boolean;
  existingKeyLast4?: string | undefined;
  reuseSharedArkKey: boolean;
  setAsDefault: boolean;
}

function resolveConfiguredImageModels(
  view: ImageSettingsView,
): readonly ConfiguredImageModelView[] {
  if (view.configuredModels !== undefined) return view.configuredModels;
  if (!view.model) return [];
  const label = view.models.find((m) => m.id === view.model)?.name ?? view.model;
  return [
    {
      id: view.model,
      name: label,
      provider: 'ark-seedream',
      upstreamModel: view.model,
      baseUrl: view.baseUrl,
      hasKey: view.hasKey,
      keySource: view.hasKey ? 'shared-ark' : 'none',
    },
  ];
}

export function ImageSettings({
  ports,
  onFormState,
  resetRevision = 0,
}: {
  readonly ports?: ImageUiPorts | undefined;
  readonly onFormState?: ((state: SettingsFormState) => void) | undefined;
  readonly resetRevision?: number | undefined;
}) {
  const [saved, setSaved] = useState<ImageSettingsView>();
  const [profileEditor, setProfileEditor] = useState<ImageProfileDraft | null>(null);
  const [revealKey, setRevealKey] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const action = useSettingsAction();
  const revision = useRef(resetRevision);
  const verification = useRef('');

  const dirty = profileEditor !== null;

  useEffect(() => {
    let active = true;
    setLoadError(undefined);
    void ports
      ?.getImageSettings?.()
      .then((view) => {
        if (active) setSaved(view);
      })
      .catch(() => {
        if (active) setLoadError('未能读取图片设置，请重试。');
      });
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
    setConfirmDeleteId(null);
  }, [resetRevision]);

  function openNewProfile(preset?: ImageModelPresetView) {
    const models = saved ? resolveConfiguredImageModels(saved) : [];
    const chosen = preset ?? saved?.presetModels?.[0];
    const provider: ImageProviderId = chosen?.provider ?? 'ark-seedream';
    const canReuseArk =
      provider === 'ark-seedream' &&
      Boolean(
        saved?.sharedArkAvailable ||
        models.some((m) => m.provider === 'ark-seedream' && m.hasKey && m.keySource !== 'hosted'),
      );
    setRevealKey(false);
    setProfileEditor({
      name: preset ? preset.name : '',
      provider,
      upstreamModel: preset ? preset.upstreamModel : '',
      baseUrl:
        chosen?.baseUrl ??
        (provider === 'openai-images' ? OPENAI_IMAGE_BASE_URL : ARK_IMAGE_BASE_URL),
      apiKey: '',
      hasExistingKey: false,
      reuseSharedArkKey: canReuseArk,
      setAsDefault: models.length === 0,
    });
  }

  function openEditProfile(item: ConfiguredImageModelView) {
    const models = saved ? resolveConfiguredImageModels(saved) : [];
    const otherArkExists = models.some(
      (m) =>
        m.id !== item.id && m.provider === 'ark-seedream' && m.hasKey && m.keySource !== 'hosted',
    );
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
      reuseSharedArkKey: item.keySource === 'shared-ark' && otherArkExists,
      setAsDefault: item.id === saved?.model,
    });
  }

  async function submitProfileEditor() {
    if (!profileEditor) return;
    if (ports?.upsertImageModel) {
      const input: UpsertImageModelInput = {
        ...(profileEditor.id ? { id: profileEditor.id } : {}),
        ...(profileEditor.name.trim() ? { name: profileEditor.name.trim() } : {}),
        provider: profileEditor.provider,
        upstreamModel: profileEditor.upstreamModel.trim(),
        baseUrl: profileEditor.baseUrl.trim(),
        ...(profileEditor.apiKey.trim() ? { apiKey: profileEditor.apiKey.trim() } : {}),
        ...(profileEditor.provider === 'ark-seedream' && profileEditor.reuseSharedArkKey
          ? { reuseSharedArkKey: true }
          : {}),
        ...(profileEditor.setAsDefault ? { setAsDefault: true } : {}),
      };
      const ok = await action.run(
        async () => {
          const next = await ports.upsertImageModel!(input);
          setSaved(next);
        },
        profileEditor.id ? '图片模型配置已更新。' : '图片模型已添加并生效，新任务即可使用。',
      );
      if (ok) {
        setProfileEditor(null);
        setRevealKey(false);
      }
      return;
    }
    if (ports?.saveImageSettings) {
      const input: SaveImageSettingsInput = {
        enabled: true,
        model: profileEditor.upstreamModel.trim(),
        baseUrl: profileEditor.baseUrl.trim(),
        ...(profileEditor.apiKey.trim() ? { apiKey: profileEditor.apiKey.trim() } : {}),
      };
      const ok = await action.run(async () => {
        const next = await ports.saveImageSettings!(input);
        setSaved(next);
      }, '图片模型配置已保存。');
      if (ok) {
        setProfileEditor(null);
        setRevealKey(false);
      }
    }
  }

  async function switchDefaultModel(item: ConfiguredImageModelView) {
    if (!saved || !ports?.saveImageSettings) return;
    await action.run(async () => {
      const next = await ports.saveImageSettings!({
        enabled: true,
        model: item.id,
        baseUrl: item.baseUrl,
      });
      setSaved(next);
    }, `已将默认图片模型切换为 ${item.name}。`);
  }

  async function confirmDeleteModel() {
    if (!confirmDeleteId || !ports?.deleteImageModel) return;
    const targetId = confirmDeleteId;
    const wasLast = saved ? resolveConfiguredImageModels(saved).length <= 1 : false;
    const ok = await action.run(
      async () => {
        const next = await ports.deleteImageModel!({ id: targetId });
        setSaved(next);
      },
      wasLast ? '已删除最后一个图片模型，AI 图片工具已自动停用。' : '图片模型已删除。',
    );
    if (ok) setConfirmDeleteId(null);
  }

  if (!ports?.getImageSettings)
    return <p className="ew-settings-note">当前版本不支持图片模型配置。</p>;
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
        正在读取图片设置…
      </p>
    );

  const models = resolveConfiguredImageModels(saved);
  const hasActiveModel = models.some((m) => m.hasKey) && saved.enabled !== false;
  const sharedArkAvailable = Boolean(
    saved.sharedArkAvailable ||
    models.some((m) => m.provider === 'ark-seedream' && m.hasKey && m.keySource !== 'hosted'),
  );
  const sharedArkLast4 =
    saved.sharedArkKeyLast4 ??
    models.find((m) => m.provider === 'ark-seedream' && m.hasKey && m.keyLast4)?.keyLast4;
  const canEdit = Boolean(ports.upsertImageModel || ports.saveImageSettings);
  const deleteTarget = confirmDeleteId ? models.find((m) => m.id === confirmDeleteId) : undefined;
  const isDeletingLast = models.length <= 1;

  const editorCanSubmit =
    profileEditor !== null &&
    !action.busy &&
    profileEditor.upstreamModel.trim() !== '' &&
    profileEditor.baseUrl.trim() !== '' &&
    (profileEditor.id !== undefined ||
      profileEditor.apiKey.trim() !== '' ||
      (profileEditor.provider === 'ark-seedream' &&
        profileEditor.reuseSharedArkKey &&
        sharedArkAvailable));

  return (
    <div className="ew-settings-section ew-image-settings">
      <div className="ew-settings-model-directory">
        <div className="ew-settings-model-card-head">
          <div className="ew-settings-model-head-copy">
            <div className="ew-settings-model-head-title">
              <h3 className="ew-settings-model-card-title">图片模型</h3>
              <Badge
                variant={hasActiveModel ? 'success' : models.length > 0 ? 'warning' : 'neutral'}
              >
                {hasActiveModel ? '已生效' : models.length > 0 ? '待配置密钥' : '未配置'}
              </Badge>
            </div>
            <p className="ew-settings-note">
              在任务中生成图片或通过文字编辑图片；添加并配置密钥后自动生效，独立于对话模型。
            </p>
          </div>
          {canEdit ? (
            <PillButton
              variant="accent"
              disabled={action.busy || profileEditor !== null}
              onClick={() => openNewProfile()}
            >
              添加图片模型
            </PillButton>
          ) : null}
        </div>

        {models.length === 0 ? (
          <div className="ew-settings-media-empty">
            <p className="ew-settings-media-empty-title">尚未配置图片模型</p>
            <p className="ew-settings-note">
              支持火山方舟 Seedream、OpenAI Images
              及其他兼容服务。配置完成后即可在任务中直接生图与修图，无需额外开启开关。
            </p>
            {canEdit && saved.presetModels?.length ? (
              <div className="ew-settings-media-presets">
                {saved.presetModels.slice(0, 3).map((preset) => (
                  <PillButton
                    key={preset.id}
                    disabled={action.busy}
                    onClick={() => openNewProfile(preset)}
                  >
                    快速添加 {preset.name}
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
                    {renderIcon('image')}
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
                      {IMAGE_PROVIDER_LABEL[item.provider]} · {item.upstreamModel}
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
                    {!isDefault && ports.saveImageSettings ? (
                      <PillButton
                        variant="ghost"
                        disabled={action.busy}
                        onClick={() => void switchDefaultModel(item)}
                      >
                        设为默认
                      </PillButton>
                    ) : null}
                    {ports.verifyImageConnection ? (
                      <IconButton
                        label={`测试 ${item.name} 连接`}
                        icon={renderIcon('link')}
                        disabled={action.busy || !item.hasKey}
                        disabledReason={!item.hasKey ? '请先编辑并填写密钥后再测试连接' : undefined}
                        onClick={() =>
                          void action.run(
                            async () => {
                              verification.current = await ports.verifyImageConnection!({
                                modelId: item.id,
                              });
                            },
                            () => verification.current,
                            '正在测试图片模型配置…',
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
                    {ports.deleteImageModel && !isHosted ? (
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

      <SettingsFeedback feedback={profileEditor ? null : action.feedback} />

      {saved.secretBackend === 'plaintext-fallback' || saved.secretBackend === 'unavailable' ? (
        <Banner tone="warning">
          {saved.secretBackend === 'plaintext-fallback'
            ? '图片密钥以明文文件保存，请留意这台电脑的访问权限。'
            : '系统密钥库不可用，图片密钥无法加密保存。'}
        </Banner>
      ) : null}

      <div className="ew-settings-callout">
        <p className="ew-settings-callout-title">计费与授权说明</p>
        <p className="ew-settings-note">
          自备密钥由服务商按次计费，云端托管模型经组织网关转发并受组织配额管理。每次调用前需单次确认，或在当前任务内连续授权最多
          10 次。用完后再次询问，可在最近的图片操作记录中随时撤销，退出应用后授权失效。
        </p>
      </div>

      {profileEditor ? (
        <Dialog
          title={profileEditor.id ? '编辑图片模型' : '添加图片模型'}
          confirmLabel={action.busy ? '正在保存…' : profileEditor.id ? '保存修改' : '保存图片模型'}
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
            <div className="ew-field">
              <span>服务协议</span>
              <InlineSelect
                field
                ariaLabel="图片服务协议"
                value={profileEditor.provider}
                placeholder="选择服务协议"
                options={[
                  { id: 'ark-seedream', label: IMAGE_PROVIDER_LABEL['ark-seedream'] },
                  { id: 'openai-images', label: IMAGE_PROVIDER_LABEL['openai-images'] },
                ]}
                disabled={action.busy}
                onChange={(provider) =>
                  setProfileEditor({
                    ...profileEditor,
                    provider: provider as ImageProviderId,
                    baseUrl:
                      provider === 'openai-images' ? OPENAI_IMAGE_BASE_URL : ARK_IMAGE_BASE_URL,
                    reuseSharedArkKey: provider === 'ark-seedream' ? sharedArkAvailable : false,
                  })
                }
              />
            </div>
            {!profileEditor.id && saved.presetModels?.length ? (
              <div className="ew-field">
                <span>快速填充预设（可选）</span>
                <InlineSelect
                  field
                  ariaLabel="快速填充图片预设"
                  value=""
                  placeholder="选择常用型号自动填充"
                  options={saved.presetModels
                    .filter((p) => p.provider === profileEditor.provider)
                    .map((p) => ({ id: p.id, label: `${p.name}（${p.upstreamModel}）` }))}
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
                aria-label="图片模型显示名称"
                value={profileEditor.name}
                placeholder="例如：Seedream 5.0 Pro 或 GPT Image 1"
                onChange={(e) => setProfileEditor({ ...profileEditor, name: e.target.value })}
              />
            </label>
            <label className="ew-field">
              <span>上游模型 ID</span>
              <input
                aria-label="图片上游模型 ID"
                value={profileEditor.upstreamModel}
                placeholder={
                  profileEditor.provider === 'openai-images'
                    ? '例如：gpt-image-1'
                    : '例如：doubao-seedream-5-0-pro-260628'
                }
                onChange={(e) =>
                  setProfileEditor({ ...profileEditor, upstreamModel: e.target.value })
                }
              />
            </label>
            <label className="ew-field">
              <span>接口地址</span>
              <input
                aria-label="图片接口地址"
                value={profileEditor.baseUrl}
                onChange={(e) => setProfileEditor({ ...profileEditor, baseUrl: e.target.value })}
              />
            </label>
            {profileEditor.provider === 'ark-seedream' &&
            (sharedArkAvailable || profileEditor.reuseSharedArkKey) ? (
              <SettingsRow
                label={
                  sharedArkLast4
                    ? `复用已保存的火山方舟 Ark 密钥（****${sharedArkLast4}）`
                    : '复用已保存的火山方舟 Ark 密钥'
                }
                htmlFor="settings-image-reuse-ark"
              >
                <input
                  id="settings-image-reuse-ark"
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
                    aria-label="图片模型 API Key"
                    type={revealKey ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    value={profileEditor.apiKey}
                    placeholder={
                      profileEditor.hasExistingKey
                        ? `已保存${profileEditor.existingKeyLast4 ? ` · ****${profileEditor.existingKeyLast4}` : ''}（留空保持不变）`
                        : '粘贴服务商 API Key'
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
            <SettingsRow label="设为默认图片模型" htmlFor="settings-image-set-default">
              <input
                id="settings-image-set-default"
                className="ew-settings-switch"
                type="checkbox"
                checked={profileEditor.setAsDefault}
                onChange={(e) =>
                  setProfileEditor({ ...profileEditor, setAsDefault: e.target.checked })
                }
              />
            </SettingsRow>
            <p className="ew-settings-note">
              保存后自动生效。图片工具对新任务生效；已有任务请重新打开。
            </p>
          </fieldset>
        </Dialog>
      ) : null}

      {confirmDeleteId ? (
        <Dialog
          title="删除图片模型配置？"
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
            {isDeletingLast ? '这是最后一个图片模型，删除后将自动停用 AI 图片工具。' : ''}
            已有图片产物和任务历史不会被删除。
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}
const STATES: Record<string, string> = {
  awaitingApproval: '等待上传与费用确认',
  submitting: '服务商正在生成',
  saving: '文件保存需要恢复',
  completed: '图片已完成',
  failed: '生成失败',
  cancelled: '已取消',
  outcomeUnknown: '结果未知，可能已计费',
};
export function ImageOperationCard({
  ports,
  threadId,
  callId,
  onOpen,
  onEdit,
}: {
  ports?: ImageUiPorts | undefined;
  threadId?: string | undefined;
  callId: string;
  onOpen?: ((id: string) => void) | undefined;
  onEdit?: ((id: string) => void) | undefined;
}) {
  const [operations, setOperations] = useState<ImageOperationView[]>([]),
    [preview, setPreview] = useState(''),
    [error, setError] = useState(''),
    [confirmRetryId, setConfirmRetryId] = useState<string>(),
    [acknowledgedId, setAcknowledgedId] = useState<string>();
  useEffect(() => {
    if (!threadId || !ports?.getImageOperations) return;
    let active = true;
    const refresh = () =>
      void ports.getImageOperations!({ threadId })
        .then((rows) => {
          if (active) setOperations(rows);
        })
        .catch(() => {
          if (active) setError('未能读取图片操作状态。');
        });
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [ports, threadId]);
  const operation =
    operations.find((o) => o.id === callId) ?? operations.find((o) => o.callId === callId);
  const cancelled = operation?.errorCode === 'IMAGE_CANCELLED';
  const status =
    operation?.status === 'failed' && cancelled && !operation.submitted
      ? 'cancelled'
      : operation?.status;
  const acknowledged = operation && (operation.acknowledged || operation.id === acknowledgedId);
  useEffect(() => {
    let active = true;
    setPreview('');
    if (operation?.artifactId)
      void ports
        ?.readResultPreview?.({ artifactId: operation.artifactId })
        .then((p) => {
          if (active && p.kind === 'image' && p.content?.startsWith('data:image/'))
            setPreview(p.content);
        })
        .catch(() => {
          if (active) setError('图片预览不可用，可从结果面板打开。');
        });
    return () => {
      active = false;
    };
  }, [operation?.artifactId, ports]);
  async function acknowledge() {
    if (!threadId || !operation || !ports?.acknowledgeImageOutcome) return;
    try {
      await ports.acknowledgeImageOutcome({ threadId, operationId: operation.id });
      setConfirmRetryId(undefined);
      setAcknowledgedId(operation.id);
      setError('');
    } catch {
      setError('操作未完成。');
    }
  }
  async function revoke() {
    if (!threadId || !ports?.revokeImageAuthorization) return;
    try {
      await ports.revokeImageAuthorization({ threadId });
      setOperations((rows) => rows.map((row) => ({ ...row, remainingAuthorized: undefined })));
      setError('已撤销连续授权，下次生成或编辑时将重新确认。');
    } catch {
      setError('撤销失败，请重试。');
    }
  }
  return (
    <div className="ew-image-operation" aria-label="AI 图片操作">
      <strong>{status ? (STATES[status] ?? status) : '正在核对图片操作…'}</strong>
      {operation ? (
        <p>
          {operation.model} ·{' '}
          {operation.width && operation.height
            ? `${operation.width} × ${operation.height} · PNG`
            : '单张图片'}{' '}
          · 服务商金额未知
        </p>
      ) : null}
      {preview ? (
        <img src={preview} alt="AI 生成的图片" style={{ maxWidth: '100%', maxHeight: 400 }} />
      ) : null}
      {operation?.artifactId ? (
        <div>
          <PillButton onClick={() => onOpen?.(operation.artifactId!)}>打开图片</PillButton>
          <PillButton onClick={() => onEdit?.(operation.artifactId!)}>继续修改</PillButton>
        </div>
      ) : null}
      {operation?.status === 'outcomeUnknown' && !acknowledged ? (
        <PillButton onClick={() => setConfirmRetryId(operation.id)}>
          确认可能重复计费后再生成
        </PillButton>
      ) : null}
      {operation?.status === 'saving' ? (
        <PillButton
          onClick={() =>
            void ports?.recoverImageFiles?.().catch(() => setError('本机文件恢复失败。'))
          }
        >
          恢复本机文件交付
        </PillButton>
      ) : null}
      {operation?.remainingAuthorized !== undefined && operation.remainingAuthorized > 0 ? (
        <div>
          本任务连续授权剩余 {operation.remainingAuthorized} 次{' '}
          <PillButton onClick={() => void revoke()}>撤销连续授权</PillButton>
        </div>
      ) : null}
      {operation?.status === 'outcomeUnknown' &&
      !acknowledged &&
      confirmRetryId === operation.id ? (
        <div role="alert">
          <p>原请求可能已经计费。确认允许随后发起新的付费请求？</p>
          <PillButton onClick={() => void acknowledge()}>确认</PillButton>
          <PillButton onClick={() => setConfirmRetryId(undefined)}>取消</PillButton>
        </div>
      ) : null}
      {status === 'cancelled' && !operation?.submitted ? (
        <p>未提交图片请求。如需继续，请重新发送生成或编辑要求。</p>
      ) : cancelled ? (
        <p>图片请求已提交，但等待结果时中断。请先核对服务商的生成和计费记录。</p>
      ) : operation?.errorCode ? (
        <p>{operation.errorCode}</p>
      ) : null}
      {operation?.status === 'outcomeUnknown' && acknowledged ? (
        <p role="status">已确认可能重复计费。再次发送编辑或生成要求会发起新操作。</p>
      ) : null}
      {error ? <p role="status">{error}</p> : null}
    </div>
  );
}
