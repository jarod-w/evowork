import { useEffect, useRef, useState } from 'react';
import type {
  ConfiguredImageModelView,
  FilePreviewView,
  ImageOperationView,
  ImageProviderId,
  ImageSettingsView,
  SaveImageSettingsInput,
  UpsertImageModelInput,
  VerifyImageConnectionInput,
} from '../../shared/ipc.js';
import { Banner, Dialog, PillButton } from './primitives.js';
import { InlineSelect } from './menu.js';
import {
  SettingsRow,
  SettingsFeedback,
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

interface ImageProfileDraft {
  id?: string | undefined;
  name: string;
  provider: ImageProviderId;
  upstreamModel: string;
  baseUrl: string;
  apiKey: string;
  reuseSharedArkKey: boolean;
  setAsDefault: boolean;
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
  const [draft, setDraft] = useState<ImageSettingsView>();
  const [key, setKey] = useState('');
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [profileEditor, setProfileEditor] = useState<ImageProfileDraft | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const action = useSettingsAction();
  const revision = useRef(resetRevision);
  const verification = useRef('');
  const dirty =
    profileEditor !== null ||
    (!!saved &&
      !!draft &&
      (key !== '' || draft.model !== saved.model || draft.baseUrl !== saved.baseUrl));
  useEffect(() => {
    let active = true;
    setLoadError(undefined);
    void ports
      ?.getImageSettings?.()
      .then((view) => {
        if (active) {
          setSaved(view);
          setDraft(view);
        }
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
    setDraft(saved);
    setKey('');
    setExpanded(false);
    setProfileEditor(null);
    setConfirmDeleteId(null);
  }, [resetRevision, saved]);

  function openNewProfile() {
    const preset = saved?.presetModels?.[0];
    setProfileEditor({
      name: '',
      provider: preset?.provider ?? 'ark-seedream',
      upstreamModel: '',
      baseUrl: preset?.baseUrl ?? 'https://ark.cn-beijing.volces.com/api/v3/',
      apiKey: '',
      reuseSharedArkKey: false,
      setAsDefault: false,
    });
  }

  function openEditProfile(item: ConfiguredImageModelView) {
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
    if (!profileEditor || !ports?.upsertImageModel) return;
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
        setDraft(next);
      },
      profileEditor.id ? '图片模型配置已更新。' : '图片模型已添加。',
    );
    if (ok) setProfileEditor(null);
  }

  async function switchDefaultModel(item: ConfiguredImageModelView) {
    if (!saved || !ports?.saveImageSettings) return;
    await action.run(async () => {
      const next = await ports.saveImageSettings!({
        enabled: saved.enabled,
        model: item.id,
        baseUrl: item.baseUrl,
      });
      setSaved(next);
      setDraft(next);
    }, `已将默认图片模型切换为 ${item.name}。`);
  }

  async function confirmDeleteModel() {
    if (!confirmDeleteId || !ports?.deleteImageModel) return;
    const targetId = confirmDeleteId;
    const ok = await action.run(async () => {
      const next = await ports.deleteImageModel!({ id: targetId });
      setSaved(next);
      setDraft(next);
    }, '图片模型已删除。');
    if (ok) setConfirmDeleteId(null);
  }
  async function save(clearKey = false) {
    if (!draft || !ports?.saveImageSettings) return;
    const input: SaveImageSettingsInput = {
      enabled: draft.enabled,
      model: draft.model,
      baseUrl: draft.baseUrl.trim(),
      ...(key.trim() ? { apiKey: key.trim() } : {}),
      ...(clearKey ? { clearKey: true } : {}),
    };
    const ok = await action.run(
      async () => {
        const next = await ports.saveImageSettings!(input);
        setSaved(next);
        setDraft(next);
        setKey('');
      },
      clearKey ? '图片密钥已移除。' : '已保存。图片工具对新任务生效；已有任务请重新打开。',
    );
    if (ok) {
      setExpanded(false);
      setConfirmRemove(false);
    }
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
  if (!saved || !draft)
    return (
      <p className="ew-settings-note" role="status">
        正在读取图片设置…
      </p>
    );
  return (
    <div className="ew-settings-section ew-image-settings">
      <SettingsRow
        label="启用 AI 图片"
        htmlFor="settings-image-enabled"
        description="在任务中生成图片或通过文字编辑图片。"
      >
        <input
          id="settings-image-enabled"
          className="ew-settings-switch"
          type="checkbox"
          checked={pendingEnabled ?? saved.enabled}
          disabled={action.busy || dirty || !ports.saveImageSettings}
          onChange={(event) => {
            const enabled = event.target.checked;
            setPendingEnabled(enabled);
            void action
              .run(async () => {
                const next = await ports.saveImageSettings!({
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
            <p>独立于对话模型</p>
            <p>{saved.hasKey ? '密钥已保存' : '尚未配置密钥'}</p>
          </>
        }
      >
        <PillButton
          disabled={action.busy}
          onClick={() => setExpanded((value) => !value)}
          expanded={expanded}
        >
          配置图片模型
        </PillButton>
      </SettingsRow>
      {expanded ? (
        <div className="ew-settings-form">
          <div className="ew-field">
            <span>图片模型</span>
            <InlineSelect
              ariaLabel="图片模型"
              value={draft.model}
              placeholder="选择图片模型"
              options={draft.models.map((model) => ({ id: model.id, label: model.name }))}
              disabled={action.busy}
              onChange={(model) => setDraft({ ...draft, model })}
            />
          </div>
          <label className="ew-field">
            <span>接口地址</span>
            <input
              aria-label="图片接口地址"
              value={draft.baseUrl}
              disabled={action.busy}
              onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
            />
          </label>
          <label className="ew-field">
            <span>Ark API Key</span>
            <input
              aria-label="Ark API Key"
              type="password"
              autoComplete="off"
              value={key}
              disabled={action.busy}
              onChange={(event) => setKey(event.target.value)}
              placeholder={saved.hasKey ? '已保存；留空保持' : '粘贴密钥'}
            />
          </label>
          <p className="ew-settings-note">
            更改参数后需要保存。图片工具对新任务生效；已有任务请重新打开。
          </p>
          <div className="ew-settings-form-actions">
            <PillButton
              disabled={
                action.busy ||
                dirty ||
                !saved.enabled ||
                !saved.hasKey ||
                !ports.verifyImageConnection
              }
              disabledReason={dirty ? '请先保存配置，再测试已保存的型号与凭据。' : undefined}
              onClick={() =>
                void action.run(
                  async () => {
                    verification.current = await ports.verifyImageConnection!();
                  },
                  () => verification.current,
                  '正在测试已保存配置…',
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
              disabled={action.busy || !dirty || !draft.baseUrl.trim() || !ports.saveImageSettings}
              onClick={() => void save()}
            >
              {action.busy ? '正在保存…' : '保存图片设置'}
            </PillButton>
          </div>
          <PillButton
            variant="danger"
            disabled={action.busy || dirty || !saved.hasKey || !ports.saveImageSettings}
            onClick={() => setConfirmRemove(true)}
          >
            移除图片密钥
          </PillButton>
        </div>
      ) : null}
      {saved.configuredModels || ports.upsertImageModel ? (
        <div className="ew-settings-model-directory">
          <div className="ew-settings-model-card-head">
            <div>
              <h3 className="ew-settings-model-card-title">已配置的图片模型</h3>
            </div>
            {ports.upsertImageModel ? (
              <PillButton
                variant="accent"
                disabled={action.busy || profileEditor !== null}
                onClick={openNewProfile}
              >
                添加图片模型
              </PillButton>
            ) : null}
          </div>
          {profileEditor ? (
            <div className="ew-settings-form">
              <div className="ew-field">
                <span>服务协议</span>
                <InlineSelect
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
                        provider === 'openai-images'
                          ? 'https://api.openai.com/v1/'
                          : 'https://ark.cn-beijing.volces.com/api/v3/',
                      reuseSharedArkKey:
                        provider === 'ark-seedream' ? profileEditor.reuseSharedArkKey : false,
                    })
                  }
                />
              </div>
              {saved.presetModels?.length ? (
                <div className="ew-field">
                  <span>快速填充预设（可选）</span>
                  <InlineSelect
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
                  disabled={action.busy}
                  placeholder="例如：Seedream 5.0 Pro 或 GPT Image 1"
                  onChange={(e) => setProfileEditor({ ...profileEditor, name: e.target.value })}
                />
              </label>
              <label className="ew-field">
                <span>上游模型 ID</span>
                <input
                  aria-label="图片上游模型 ID"
                  value={profileEditor.upstreamModel}
                  disabled={action.busy}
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
                  aria-label="新增图片模型接口地址"
                  value={profileEditor.baseUrl}
                  disabled={action.busy}
                  onChange={(e) => setProfileEditor({ ...profileEditor, baseUrl: e.target.value })}
                />
              </label>
              {profileEditor.provider === 'ark-seedream' ? (
                <SettingsRow
                  label="复用已保存的火山方舟 Ark 密钥"
                  htmlFor="settings-image-reuse-ark"
                >
                  <input
                    id="settings-image-reuse-ark"
                    className="ew-settings-switch"
                    type="checkbox"
                    checked={profileEditor.reuseSharedArkKey}
                    disabled={action.busy}
                    onChange={(e) =>
                      setProfileEditor({ ...profileEditor, reuseSharedArkKey: e.target.checked })
                    }
                  />
                </SettingsRow>
              ) : null}
              {!profileEditor.reuseSharedArkKey ? (
                <label className="ew-field">
                  <span>API Key</span>
                  <input
                    aria-label="新增图片模型 API Key"
                    type="password"
                    autoComplete="off"
                    value={profileEditor.apiKey}
                    disabled={action.busy}
                    placeholder={profileEditor.id ? '留空保持原有密钥' : '粘贴密钥'}
                    onChange={(e) => setProfileEditor({ ...profileEditor, apiKey: e.target.value })}
                  />
                </label>
              ) : null}
              <SettingsRow label="设为默认图片模型" htmlFor="settings-image-set-default">
                <input
                  id="settings-image-set-default"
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
                  {action.busy ? '正在保存…' : profileEditor.id ? '保存修改' : '保存图片模型'}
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
                        {IMAGE_PROVIDER_LABEL[item.provider]} · {item.upstreamModel}
                      </span>
                      {item.hasKey ? (
                        <span className="ew-settings-model-meta">
                          {item.keySource === 'shared-ark' ? '复用 Ark 密钥' : '独立密钥'}
                          {item.keyLast4 ? `（****${item.keyLast4}）` : ''}
                        </span>
                      ) : (
                        <span className="ew-settings-model-warn">尚未配置密钥</span>
                      )}
                    </div>
                    <div className="ew-settings-model-actions">
                      {!isDefault && ports.saveImageSettings ? (
                        <PillButton
                          disabled={action.busy}
                          onClick={() => void switchDefaultModel(item)}
                        >
                          设为默认
                        </PillButton>
                      ) : null}
                      {ports.verifyImageConnection ? (
                        <PillButton
                          disabled={action.busy || !saved.enabled || !item.hasKey}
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
                        >
                          测试
                        </PillButton>
                      ) : null}
                      {ports.upsertImageModel ? (
                        <PillButton disabled={action.busy} onClick={() => openEditProfile(item)}>
                          编辑
                        </PillButton>
                      ) : null}
                      {ports.deleteImageModel && saved.configuredModels!.length > 1 ? (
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
      <SettingsFeedback feedback={action.feedback} />
      {saved.secretBackend === 'plaintext-fallback' || saved.secretBackend === 'unavailable' ? (
        <Banner tone="warning">
          {saved.secretBackend === 'plaintext-fallback'
            ? '图片密钥以明文文件保存，请留意这台电脑的访问权限。'
            : '系统密钥库不可用，图片密钥无法加密保存。'}
        </Banner>
      ) : null}
      <p className="ew-settings-note">
        使用自备密钥，服务商按次计费，金额未知。可单次确认，或在当前任务内连续授权最多 10
        次。用完后再次询问，可在最近的图片操作记录中撤销。退出应用后授权失效。
      </p>
      {confirmRemove ? (
        <Dialog
          title="移除图片密钥？"
          confirmLabel="确认移除"
          variant="danger"
          confirmDisabled={action.busy}
          onCancel={() => {
            if (!action.busy) setConfirmRemove(false);
          }}
          onConfirm={() => void save(true)}
        >
          <p>移除后需要重新填写密钥才能生成图片。已有图片和任务历史不会被删除。</p>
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
          <p>删除后将同时移除该模型对应的独立密钥。已有图片产物和任务历史不会被删除。</p>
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
