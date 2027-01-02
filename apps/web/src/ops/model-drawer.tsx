import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SlideDrawer, StatusBadge } from '@evowork/industrial-ui';

export type OpsModelKind = 'text' | 'image' | 'video';

export type OpsModel = {
  id: string;
  display_name: string;
  base_url: string;
  provider: string;
  kind: string;
  upstream_model: string;
  enabled: boolean;
  prices: Record<string, string>;
  rounding: string;
};

type ProviderOption = {
  readonly value: string;
  readonly label: string;
  readonly defaultBaseUrl: string;
  readonly placeholder: string;
  readonly presets?: readonly { readonly id: string; readonly label: string }[];
};

const OPENAI_BASE_URL = 'https://api.openai.com/v1';
const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

export const OPS_MODEL_KINDS: readonly { readonly value: OpsModelKind; readonly label: string }[] =
  [
    { value: 'text', label: '文本对话' },
    { value: 'image', label: '生图模型' },
    { value: 'video', label: '生视频模型' },
  ];

export const OPS_MODEL_KIND_LABELS: Record<string, string> = {
  text: '文本对话',
  image: '生图模型',
  video: '生视频模型',
  tts: '语音合成',
};

const PROVIDERS_BY_KIND: Record<OpsModelKind, readonly ProviderOption[]> = {
  text: [
    {
      value: 'deepseek',
      label: 'DeepSeek',
      defaultBaseUrl: 'https://api.deepseek.com/v1',
      placeholder: 'https://api.deepseek.com/v1',
      presets: [
        { id: 'deepseek-chat', label: 'DeepSeek Chat' },
        { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner' },
      ],
    },
    {
      value: 'moonshot',
      label: 'Moonshot / Kimi',
      defaultBaseUrl: 'https://api.moonshot.cn/v1',
      placeholder: 'https://api.moonshot.cn/v1',
      presets: [{ id: 'kimi-k2-0905-preview', label: 'Kimi K2' }],
    },
    {
      value: 'zhipu',
      label: '智谱 / GLM',
      defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      placeholder: 'https://open.bigmodel.cn/api/paas/v4',
      presets: [{ id: 'glm-4.5', label: 'GLM 4.5' }],
    },
    {
      value: 'openai',
      label: 'OpenAI 官方 API',
      defaultBaseUrl: OPENAI_BASE_URL,
      placeholder: OPENAI_BASE_URL,
      presets: [
        { id: 'gpt-4.1', label: 'GPT-4.1' },
        { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
      ],
    },
    {
      value: 'private',
      label: '私有部署（OpenAI 兼容）',
      defaultBaseUrl: '',
      placeholder: 'https://your-gateway.example/v1',
    },
  ],
  image: [
    {
      value: 'ark-seedream',
      label: '火山方舟 Seedream',
      defaultBaseUrl: ARK_BASE_URL,
      placeholder: ARK_BASE_URL,
      presets: [
        { id: 'doubao-seedream-5-0-flash-260915', label: 'Seedream 5.0 Flash' },
        { id: 'doubao-seedream-5-0-pro-260628', label: 'Seedream 5.0 Pro' },
      ],
    },
    {
      value: 'openai-images',
      label: 'OpenAI Images / 兼容接口',
      defaultBaseUrl: OPENAI_BASE_URL,
      placeholder: OPENAI_BASE_URL,
      presets: [{ id: 'gpt-image-1', label: 'GPT Image 1' }],
    },
  ],
  video: [
    {
      value: 'ark-seedance',
      label: '火山方舟 Seedance',
      defaultBaseUrl: ARK_BASE_URL,
      placeholder: ARK_BASE_URL,
      presets: [
        { id: 'doubao-seedance-2-6-flash-261215', label: 'Seedance 2.6 Flash' },
        { id: 'doubao-seedance-2-6-261215', label: 'Seedance 2.6' },
        { id: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5' },
        { id: 'doubao-seedance-2-0-260128', label: 'Seedance 2.0' },
      ],
    },
  ],
};

const UNITS_BY_KIND: Record<OpsModelKind, readonly string[]> = {
  text: ['token_in', 'token_cached', 'token_out'],
  image: ['image'],
  video: ['video_second'],
};

const UNIT_LABELS: Record<string, string> = {
  token_in: '输入 Token（积分）',
  token_cached: '缓存 Token（积分）',
  token_out: '输出 Token（积分）',
  image: '每张图片（积分）',
  video_second: '视频每秒（积分）',
  tts_char: '语音每字（积分）',
};

export function sanitizeModelId(upstreamModel: string): string {
  const cleaned = upstreamModel
    .trim()
    .replace(/[^a-zA-Z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || 'model';
}

export function parseManualModelList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，\n]/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function sortProbedModels(ids: readonly string[], kind: OpsModelKind): string[] {
  if (kind === 'text') return [...ids];
  const matcher =
    kind === 'image'
      ? (id: string) => /seedream|image|dall|flux|imagen/i.test(id)
      : (id: string) => /seedance|video|sora|veo|kling|wan/i.test(id);
  const preferred: string[] = [];
  const rest: string[] = [];
  for (const id of ids) {
    if (matcher(id)) preferred.push(id);
    else rest.push(id);
  }
  return [...preferred, ...rest];
}

function providerOptionOf(kind: OpsModelKind, provider: string): ProviderOption {
  const list = PROVIDERS_BY_KIND[kind];
  return list.find((p) => p.value === provider) ?? list[0]!;
}

export function OpsModelDrawer({
  open,
  editing,
  initialKind = 'text',
  existingModels,
  busy,
  onClose,
  call,
  onSaved,
}: {
  open: boolean;
  editing?: OpsModel | undefined;
  initialKind?: OpsModelKind;
  existingModels: readonly OpsModel[];
  busy: boolean;
  onClose: () => void;
  call: (path: string, method?: string, body?: unknown) => Promise<Record<string, unknown>>;
  onSaved: (notice: string) => Promise<void>;
}) {
  const isEditing = editing !== undefined;
  const startKind: OpsModelKind =
    editing && (editing.kind === 'text' || editing.kind === 'image' || editing.kind === 'video')
      ? editing.kind
      : initialKind;

  const [kind, setKind] = useState<OpsModelKind>(startKind);
  const [provider, setProvider] = useState<string>(
    editing?.provider ?? PROVIDERS_BY_KIND[startKind][0]!.value,
  );
  const [baseUrl, setBaseUrl] = useState<string>(
    editing?.base_url ??
      providerOptionOf(startKind, PROVIDERS_BY_KIND[startKind][0]!.value).defaultBaseUrl,
  );
  const [apiKey, setApiKey] = useState('');
  const [modelId, setModelId] = useState(editing?.id ?? '');
  const [displayName, setDisplayName] = useState(editing?.display_name ?? '');
  const [upstreamInput, setUpstreamInput] = useState(editing?.upstream_model ?? '');
  const [selectedProbed, setSelectedProbed] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [rounding, setRounding] = useState(editing?.rounding || 'ceil');
  const [enabled, setEnabled] = useState(editing?.enabled ?? true);
  const [prices, setPrices] = useState<Record<string, string>>(() => ({
    token_in: editing?.prices.token_in ?? '0',
    token_cached: editing?.prices.token_cached ?? '0',
    token_out: editing?.prices.token_out ?? '0',
    image: editing?.prices.image ?? '0',
    video_second: editing?.prices.video_second ?? '0',
    ...(editing?.prices.token_out !== undefined && startKind === 'video'
      ? { token_out: editing.prices.token_out }
      : {}),
  }));
  const [probeBusy, setProbeBusy] = useState(false);
  const [probe, setProbe] = useState<
    | { status: 'idle' }
    | { status: 'ok'; latencyMs: number; models: string[] }
    | { status: 'fail'; message: string }
  >({ status: 'idle' });
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');
  const probeSeq = useRef(0);

  useEffect(() => {
    if (!open) return;
    const nextKind: OpsModelKind =
      editing && (editing.kind === 'text' || editing.kind === 'image' || editing.kind === 'video')
        ? editing.kind
        : initialKind;
    const nextProvider = editing?.provider ?? PROVIDERS_BY_KIND[nextKind][0]!.value;
    setKind(nextKind);
    setProvider(nextProvider);
    setBaseUrl(editing?.base_url ?? providerOptionOf(nextKind, nextProvider).defaultBaseUrl);
    setApiKey('');
    setModelId(editing?.id ?? '');
    setDisplayName(editing?.display_name ?? '');
    setUpstreamInput(editing?.upstream_model ?? '');
    setSelectedProbed([]);
    setModelFilter('');
    setRounding(editing?.rounding || 'ceil');
    setEnabled(editing?.enabled ?? true);
    setPrices({
      token_in: editing?.prices.token_in ?? '0',
      token_cached: editing?.prices.token_cached ?? '0',
      token_out: editing?.prices.token_out ?? '0',
      image: editing?.prices.image ?? '0',
      video_second: editing?.prices.video_second ?? '0',
    });
    setProbe({ status: 'idle' });
    setLocalError('');
    probeSeq.current += 1;
  }, [open, editing, initialKind]);

  const pricingUnits =
    kind === 'video' && editing?.prices.token_out !== undefined
      ? ['token_out']
      : UNITS_BY_KIND[kind];
  const providerOpt = providerOptionOf(kind, provider);
  const presets = providerOpt.presets ?? [];
  const existingUpstreamSet = new Set(
    existingModels
      .filter((m) => m.provider === provider && m.kind === kind)
      .map((m) => m.upstream_model),
  );
  const existingIdSet = new Set(existingModels.map((m) => m.id));

  function handleKindChange(nextKind: OpsModelKind) {
    setKind(nextKind);
    const first = PROVIDERS_BY_KIND[nextKind][0]!;
    setProvider(first.value);
    setBaseUrl(first.defaultBaseUrl);
    setSelectedProbed([]);
    setModelFilter('');
    setProbe({ status: 'idle' });
    setLocalError('');
  }

  function handleProviderChange(nextProvider: string) {
    setProvider(nextProvider);
    const opt = providerOptionOf(kind, nextProvider);
    setBaseUrl(opt.defaultBaseUrl);
    setSelectedProbed([]);
    setModelFilter('');
    setProbe({ status: 'idle' });
    setLocalError('');
  }

  async function runProbe() {
    if (!baseUrl.trim()) {
      setProbe({ status: 'fail', message: '请先填写上游 base_url' });
      return;
    }
    const seq = ++probeSeq.current;
    setProbeBusy(true);
    setLocalError('');
    try {
      const res = (await call('/models/probe', 'POST', {
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(editing ? { modelId: editing.id } : {}),
      })) as { ok: boolean; latencyMs?: number; models?: string[]; message?: string };
      if (seq !== probeSeq.current) return;
      if (res.ok) {
        const sorted = sortProbedModels(res.models ?? [], kind);
        setProbe({ status: 'ok', latencyMs: res.latencyMs ?? 0, models: sorted });
        setSelectedProbed([]);
        setModelFilter('');
      } else {
        setProbe({ status: 'fail', message: res.message || '连接探测失败' });
      }
    } catch (e) {
      if (seq !== probeSeq.current) return;
      setProbe({ status: 'fail', message: e instanceof Error ? e.message : '连接探测失败' });
    } finally {
      if (seq === probeSeq.current) setProbeBusy(false);
    }
  }

  const probedList = probe.status === 'ok' ? probe.models : [];
  const filterQ = modelFilter.trim().toLowerCase();
  const filteredProbed = filterQ
    ? probedList.filter((id) => id.toLowerCase().includes(filterQ))
    : probedList;
  const selectableProbed = filteredProbed.filter((id) => !existingUpstreamSet.has(id));
  const selectedSet = new Set(selectedProbed);

  function toggleProbed(id: string) {
    setSelectedProbed((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  const manualList = parseManualModelList(upstreamInput);
  const manualSet = new Set(manualList);
  function togglePreset(presetId: string) {
    const next = manualSet.has(presetId)
      ? manualList.filter((x) => x !== presetId)
      : [...manualList, presetId];
    setUpstreamInput(next.join('\n'));
  }

  const effectiveTargets = isEditing
    ? [upstreamInput.trim()].filter(Boolean)
    : probedList.length > 0
      ? selectedProbed
      : manualList;
  const batchMode = !isEditing && effectiveTargets.length > 1;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLocalError('');
    if (!baseUrl.trim()) {
      setLocalError('请填写上游 base_url');
      return;
    }
    if (!isEditing && !apiKey.trim()) {
      setLocalError('请填写 API Key');
      return;
    }
    if (!effectiveTargets.length) {
      setLocalError(
        probedList.length > 0 ? '请从拉取的清单中至少勾选一个模型' : '请填写至少一个上游模型名称',
      );
      return;
    }
    const pricePayload = Object.fromEntries(
      pricingUnits.map((u) => [u, (prices[u] ?? '0').trim() || '0']),
    );
    setSaving(true);
    const saved: string[] = [];
    try {
      for (const upstream of effectiveTargets) {
        const autoId = sanitizeModelId(upstream);
        const resolvedId = isEditing
          ? editing.id
          : effectiveTargets.length === 1 && modelId.trim()
            ? modelId.trim()
            : existingIdSet.has(autoId)
              ? sanitizeModelId(`${provider}-${upstream}`)
              : autoId;
        const presetLabel = presets.find((p) => p.id === upstream)?.label;
        const resolvedName = isEditing
          ? displayName.trim() || upstream
          : effectiveTargets.length === 1 && displayName.trim()
            ? displayName.trim()
            : (presetLabel ?? upstream);
        await call('/models', 'PUT', {
          id: resolvedId,
          displayName: resolvedName,
          kind,
          provider,
          upstreamModel: upstream,
          baseUrl: baseUrl.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          rounding,
          prices: pricePayload,
          enabled,
        });
        saved.push(upstream);
      }
      await onSaved(
        isEditing
          ? `已更新模型「${displayName.trim() || editing.display_name}」`
          : saved.length > 1
            ? `已批量添加 ${saved.length} 个托管模型`
            : `已添加模型「${saved[0]}」`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存失败';
      setLocalError(saved.length > 0 ? `已保存 ${saved.length} 个，后续保存失败：${msg}` : msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <SlideDrawer
      open={open}
      title={isEditing ? `编辑模型 · ${editing.display_name}` : '添加默认托管模型'}
      onClose={onClose}
    >
      <form className="c-stack" onSubmit={(e) => void handleSubmit(e)}>
        {localError && (
          <div className="c-banner c-banner-danger" role="alert">
            {localError}
          </div>
        )}

        {/* 1. 模型类型（同 account.nucleant.cn 分段芯片） */}
        <div className="c-field">
          <label>模型类型</label>
          <div className="c-chips" role="group" aria-label="模型类型">
            {OPS_MODEL_KINDS.map((item) => (
              <button
                key={item.value}
                type="button"
                className="c-chip"
                aria-pressed={kind === item.value}
                disabled={isEditing}
                onClick={() => handleKindChange(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* 2. 服务商协议 + 自动填入默认 base_url */}
        <div className="c-field">
          <label htmlFor="om-provider">服务商协议</label>
          <select
            id="om-provider"
            className="c-select"
            value={provider}
            onChange={(e) => handleProviderChange(e.target.value)}
          >
            {PROVIDERS_BY_KIND[kind].map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* 3. 上游 base_url + API Key + 测试连接（核心动线） */}
        <div className="c-field">
          <label htmlFor="om-url">上游 base_url</label>
          <input
            id="om-url"
            className="c-input c-mono"
            type="url"
            value={baseUrl}
            placeholder={providerOpt.placeholder}
            onChange={(e) => {
              setBaseUrl(e.target.value);
              setProbe({ status: 'idle' });
            }}
            required
          />
        </div>

        <div className="c-field">
          <label htmlFor="om-key">API Key（仅保存在服务端加密存储，客户端不可见）</label>
          <div className="c-row">
            <input
              id="om-key"
              className="c-input"
              style={{ flex: 1 }}
              type="password"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                setProbe({ status: 'idle' });
              }}
              required={!isEditing}
              placeholder={isEditing ? '留空表示保留原密钥' : 'sk-...'}
              autoComplete="new-password"
            />
            <button
              type="button"
              className="c-btn c-btn-sm"
              disabled={probeBusy || saving || busy || !baseUrl.trim()}
              onClick={() => void runProbe()}
            >
              {probeBusy ? '测试中…' : '测试连接'}
            </button>
          </div>
          {probe.status === 'ok' && (
            <span className="c-muted">
              连接成功（{probe.latencyMs}ms）· 从上游拉到 {probe.models.length} 个模型
            </span>
          )}
          {probe.status === 'fail' && (
            <div className="c-banner c-banner-danger" role="alert">
              {probe.message}
            </div>
          )}
        </div>

        {/* 4. 模型选择（同 account.nucleant.cn：探测成功直接多选勾选，否则推荐快填/手工输入） */}
        {!isEditing && probedList.length > 0 ? (
          <div className="c-field">
            <div className="c-spread">
              <label>选择要添加的模型（已选 {selectedProbed.length}）</label>
              <div className="c-row">
                <button
                  type="button"
                  className="c-btn c-btn-ghost c-btn-sm"
                  disabled={!selectableProbed.length}
                  onClick={() => {
                    const merged = [...selectedProbed];
                    for (const id of selectableProbed) {
                      if (!selectedSet.has(id)) merged.push(id);
                    }
                    setSelectedProbed(merged);
                  }}
                >
                  {filterQ ? '全选匹配' : '全选'}
                </button>
                {selectedProbed.length > 0 && (
                  <button
                    type="button"
                    className="c-btn c-btn-ghost c-btn-sm"
                    onClick={() => setSelectedProbed([])}
                  >
                    清空
                  </button>
                )}
              </div>
            </div>
            <div className="c-model-picker">
              {probedList.length > 6 && (
                <input
                  type="search"
                  className="c-input c-input-sm"
                  aria-label="筛选模型名称"
                  placeholder="搜索模型名称…"
                  value={modelFilter}
                  onChange={(e) => setModelFilter(e.target.value)}
                />
              )}
              {selectedProbed.length > 0 && (
                <div className="c-chips" aria-label="已选模型">
                  {selectedProbed.map((id) => (
                    <span key={id} className="c-model-chip">
                      <span className="c-mono">{id}</span>
                      <button
                        type="button"
                        className="c-model-chip-remove"
                        aria-label={`移除 ${id}`}
                        onClick={() => toggleProbed(id)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="c-model-picker-list" role="group" aria-label="上游模型清单">
                {!filteredProbed.length ? (
                  <span className="c-muted">没有匹配的模型。</span>
                ) : (
                  filteredProbed.map((id) => {
                    const configured = existingUpstreamSet.has(id);
                    return (
                      <label
                        key={id}
                        className="c-model-picker-item"
                        data-selected={selectedSet.has(id) ? 'true' : undefined}
                      >
                        <input
                          type="checkbox"
                          checked={selectedSet.has(id)}
                          disabled={configured}
                          onChange={() => toggleProbed(id)}
                        />
                        <span className="c-mono">{id}</span>
                        {configured && <StatusBadge tone="neutral">已配置</StatusBadge>}
                      </label>
                    );
                  })
                )}
              </div>
            </div>
            <span className="c-muted">
              可一次勾选多个模型批量添加，系统自动生成模型标识与显示名。
            </span>
          </div>
        ) : isEditing ? (
          <div className="c-field">
            <label htmlFor="om-up">上游模型名称</label>
            {probedList.length > 0 ? (
              <select
                id="om-up"
                className="c-select c-mono"
                value={upstreamInput}
                onChange={(e) => setUpstreamInput(e.target.value)}
              >
                {!probedList.includes(upstreamInput) && (
                  <option value={upstreamInput}>{upstreamInput}</option>
                )}
                {probedList.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="om-up"
                className="c-input c-mono"
                value={upstreamInput}
                onChange={(e) => setUpstreamInput(e.target.value)}
                required
              />
            )}
          </div>
        ) : (
          <div className="c-field">
            <label htmlFor="om-manual-models">模型名称</label>
            {presets.length > 0 && (
              <div className="c-chips" role="group" aria-label="推荐型号快速填入">
                {presets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="c-chip"
                    aria-pressed={manualSet.has(preset.id)}
                    onClick={() => togglePreset(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
            <textarea
              id="om-manual-models"
              className="c-textarea c-mono"
              rows={3}
              value={upstreamInput}
              onChange={(e) => setUpstreamInput(e.target.value)}
              placeholder={
                presets.length > 0
                  ? presets.map((p) => p.id).join('\n')
                  : '输入上游模型名，多个模型用换行或逗号分隔'
              }
            />
            <span className="c-muted">
              多个模型用逗号或换行分隔，或点上方「测试连接」从上游自动拉取清单勾选。
            </span>
          </div>
        )}

        {/* 5. 展示名 & 模型标识（单个或编辑时可自定义，批量添加自动生成） */}
        {!batchMode && (
          <div className="c-grid-2">
            <div className="c-field">
              <label htmlFor="om-name">显示名{!isEditing ? '（留空默认同模型名）' : ''}</label>
              <input
                id="om-name"
                className="c-input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={effectiveTargets[0] ?? '如 DeepSeek Chat'}
                required={isEditing}
              />
            </div>
            <div className="c-field">
              <label htmlFor="om-id">模型标识{!isEditing ? '（留空自动生成）' : ''}</label>
              <input
                id="om-id"
                className="c-input c-mono"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder={effectiveTargets[0] ? sanitizeModelId(effectiveTargets[0]) : 'auto'}
                readOnly={isEditing}
              />
            </div>
          </div>
        )}

        {/* 6. 平台计价与取整（默认向上取整 & 0 积分占位，开箱可用） */}
        <div className="c-divider" />
        <div className="c-grid-2">
          <div className="c-field">
            <label htmlFor="om-round">每次结算取整</label>
            <select
              id="om-round"
              className="c-select"
              value={rounding}
              onChange={(e) => setRounding(e.target.value)}
            >
              <option value="ceil">向上取整</option>
              <option value="half_up">四舍五入</option>
              <option value="floor">向下取整</option>
            </select>
          </div>
          {pricingUnits.map((u) => (
            <div className="c-field" key={u}>
              <label htmlFor={`om-p-${u}`}>{UNIT_LABELS[u] ?? u}</label>
              <input
                id={`om-p-${u}`}
                className="c-input"
                type="number"
                min="0"
                step="0.00000001"
                value={prices[u] ?? '0'}
                onChange={(e) => setPrices((prev) => ({ ...prev, [u]: e.target.value }))}
                required
              />
            </div>
          ))}
        </div>

        <label className="c-check">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>保存后立即启用</span>
        </label>

        <div className="c-row">
          <button type="button" className="c-btn" onClick={onClose}>
            取消
          </button>
          <button className="c-btn c-btn-primary" disabled={saving || busy}>
            {saving
              ? '保存中…'
              : isEditing
                ? '保存修改'
                : batchMode
                  ? `批量添加 ${effectiveTargets.length} 个模型`
                  : '保存模型'}
          </button>
        </div>
      </form>
    </SlideDrawer>
  );
}
