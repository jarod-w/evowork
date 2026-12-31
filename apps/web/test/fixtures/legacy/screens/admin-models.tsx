/**
 * 默认模型页。
 *
 * 支持为租户统一配置文本对话、生图与生视频三类云端托管模型：
 * 成员客户端只看到模型名称与类型，看不到 base_url，也看不到密钥的任何一位。
 *
 * 「协议适配类型」是个枚举而不是自由 URL：`base_url + key` 不足以决定怎么跟对面说话，
 * **填错的表现不是报错，是"配好了但流式输出是乱的"**（D2 的语义矩阵）。
 */
import { useRef, useState } from 'react';

import {
  api,
  modelKindLabel,
  modelKindOf,
  type ModelKind,
  type PublicModel,
} from '../../../../src/api.js';
import {
  Async,
  Badge,
  Banner,
  Button,
  Dialog,
  EmptyState,
  Field,
  FilterChip,
  RowMenu,
  StatusDot,
  type Tone,
} from '../../../../src/components.js';
import { useAction, useAsync } from '../../../../src/use-async.js';

const OPENAI_BASE_URL = 'https://api.openai.com/v1';
const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

interface ProviderOption {
  readonly value: string;
  readonly label: string;
  readonly defaultBaseUrl?: string;
  readonly placeholder?: string;
  readonly presets?: readonly { readonly id: string; readonly label: string }[];
}

const MODEL_KINDS: readonly { readonly value: ModelKind; readonly label: string }[] = [
  { value: 'text', label: '文本对话' },
  { value: 'image', label: '生图模型' },
  { value: 'video', label: '生视频模型' },
];

const PROVIDERS_BY_KIND: Record<ModelKind, readonly ProviderOption[]> = {
  text: [
    { value: 'openai', label: 'OpenAI 官方 API', defaultBaseUrl: OPENAI_BASE_URL },
    { value: 'deepseek', label: 'DeepSeek', placeholder: 'https://api.deepseek.com' },
    { value: 'moonshot', label: 'Moonshot / Kimi', placeholder: 'https://api.moonshot.cn/v1' },
    { value: 'zhipu', label: '智谱 / GLM', placeholder: 'https://open.bigmodel.cn/api/paas/v4' },
    {
      value: 'private',
      label: '私有部署（自定义鉴权）',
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
        { id: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5' },
        { id: 'doubao-seedance-2-6-flash-261215', label: 'Seedance 2.6 Flash' },
        { id: 'doubao-seedance-2-6-261215', label: 'Seedance 2.6' },
        { id: 'doubao-seedance-2-0-260128', label: 'Seedance 2.0' },
      ],
    },
  ],
};

function defaultProviderForKind(kind: ModelKind): string {
  if (kind === 'text') return 'deepseek';
  return PROVIDERS_BY_KIND[kind][0]?.value ?? 'deepseek';
}

function providerOptionOf(kind: ModelKind, provider: string): ProviderOption | undefined {
  return PROVIDERS_BY_KIND[kind].find((item) => item.value === provider);
}

function defaultBaseUrlFor(kind: ModelKind, provider: string): string {
  if (kind === 'text') return provider === 'openai' ? OPENAI_BASE_URL : '';
  return providerOptionOf(kind, provider)?.defaultBaseUrl ?? '';
}

function kindBadgeTone(kind: ModelKind): Tone {
  if (kind === 'image') return 'accent';
  if (kind === 'video') return 'success';
  return 'neutral';
}

function sortProbedModels(ids: readonly string[], kind: ModelKind): readonly string[] {
  if (kind === 'text') return ids;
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

export function AdminModels(props: {
  readonly addOpen: boolean;
  readonly onAddOpen: (open: boolean) => void;
  readonly onToast: (text: string) => void;
}) {
  const action = useAction();
  const [kindFilter, setKindFilter] = useState<'all' | ModelKind>('all');
  const [addKind, setAddKind] = useState<ModelKind>('text');
  const [editing, setEditing] = useState<PublicModel | undefined>();
  const [settledIds, setSettledIds] = useState<readonly string[]>([]);
  const [removing, setRemoving] = useState<PublicModel | undefined>();

  const loaded = useAsync<readonly PublicModel[]>(async () => {
    const out = await api<{ models: PublicModel[] }>('/v1/admin/models');
    return out.ok ? { ok: true as const, data: out.data.models } : out;
  }, []);

  const dialogOpen = props.addOpen || editing !== undefined;
  function openAddForKind(kind: ModelKind) {
    setAddKind(kind);
    props.onAddOpen(true);
  }
  function closeDialog() {
    setSettledIds([]);
    props.onAddOpen(false);
    setEditing(undefined);
  }

  return (
    <>
      <p className="ew-muted">
        登录的成员可以直接使用这里配置的文本对话、生图与生视频模型，调用经云端网关转发，密钥留在服务端。客户端只看得到名字与类型
        —— 看不到 base_url，也看不到密钥的任何一位，<b>连后四位都没有</b>，那不是他们的密钥。
      </p>

      {action.error ? <Banner tone="danger">{action.error}</Banner> : null}

      {/*
        对话框在 `Async` 之外：放进 children 分支的话，**空态那条「添加模型」点了没反应**
        —— 空态走的是 `empty` 分支。与成员页同一处结构问题。
      */}
      {dialogOpen ? (
        <AddModelDialog
          key={editing?.id ?? `__new__${addKind}`}
          initialKind={editing ? modelKindOf(editing) : addKind}
          editing={editing}
          settledIds={settledIds}
          existingIds={
            loaded.state.status === 'ready' ? loaded.state.data.map((item) => item.id) : []
          }
          busy={action.busy}
          error={action.error}
          onCancel={closeDialog}
          onSubmit={(bodies) =>
            void action.run(
              async () => {
                const saved: string[] = [];
                for (const body of bodies) {
                  const out = await api('/v1/admin/models', {
                    method: 'POST',
                    body: JSON.stringify({ ...body, createOnly: editing === undefined }),
                  });
                  if (!out.ok) {
                    const conflict = editing === undefined && out.status === 409;
                    if (saved.length > 0 || conflict) {
                      const settled = conflict ? [...saved, body.modelId] : saved;
                      setSettledIds((previous) => [...previous, ...settled]);
                      loaded.reload();
                    }
                    return {
                      ...out,
                      error: {
                        ...out.error,
                        message:
                          saved.length > 0
                            ? `已保存 ${saved.length} 个，保存「${body.upstreamModel}」失败：${out.error.message}`
                            : out.error.message,
                      },
                    };
                  }
                  saved.push(body.modelId);
                }
                return { ok: true as const, data: saved.length };
              },
              () => {
                const wasEditing = editing !== undefined;
                closeDialog();
                props.onToast(
                  wasEditing
                    ? '已替换默认模型密钥'
                    : bodies.length > 1
                      ? `已保存 ${bodies.length} 个默认模型`
                      : '已保存默认模型',
                );
                loaded.reload();
              },
            )
          }
        />
      ) : null}

      <Async
        state={loaded.state}
        onRetry={loaded.reload}
        isEmpty={(models) => models.length === 0}
        empty={
          <section className="ew-card">
            <EmptyState
              title="还没有配置默认模型"
              description="支持添加文本对话、生图与生视频模型。配好之后，登录的成员不用自己准备密钥就能开始用。"
              action={
                <Button variant="primary" icon="plus" onClick={() => openAddForKind('text')}>
                  添加模型
                </Button>
              }
            />
          </section>
        }
        children={(models) => {
          const counts: Record<ModelKind, number> = { text: 0, image: 0, video: 0 };
          for (const model of models) counts[modelKindOf(model)] += 1;
          const visible =
            kindFilter === 'all'
              ? models
              : models.filter((model) => modelKindOf(model) === kindFilter);

          return (
            <>
              <div className="ew-caps" role="group" aria-label="按模型类型筛选">
                <FilterChip selected={kindFilter === 'all'} onClick={() => setKindFilter('all')}>
                  全部（{models.length}）
                </FilterChip>
                {MODEL_KINDS.map((item) => (
                  <FilterChip
                    key={item.value}
                    selected={kindFilter === item.value}
                    onClick={() => setKindFilter(item.value)}
                  >
                    {item.label}（{counts[item.value]}）
                  </FilterChip>
                ))}
              </div>

              {visible.length === 0 && kindFilter !== 'all' ? (
                <section className="ew-card">
                  <EmptyState
                    title={`还没有配置${modelKindLabel(kindFilter)}`}
                    description={`添加后，成员在桌面端无需自备密钥即可使用组织托管的${modelKindLabel(kindFilter)}。`}
                    action={
                      <Button
                        variant="primary"
                        icon="plus"
                        onClick={() => openAddForKind(kindFilter)}
                      >
                        添加{modelKindLabel(kindFilter)}
                      </Button>
                    }
                  />
                </section>
              ) : (
                visible.map((model) => {
                  const kind = modelKindOf(model);
                  return (
                    <div className="ew-model-row" key={model.id}>
                      <StatusDot tone="success" />
                      <span className="ew-model-name">
                        {model.displayName}
                        <span className="ew-mono">
                          {model.provider}/{model.upstreamModel}
                        </span>
                      </span>
                      <span className="ew-caps">
                        <Badge tone={kindBadgeTone(kind)}>{modelKindLabel(kind)}</Badge>
                        <Badge tone="info">{model.adapter}</Badge>
                        <Badge tone="neutral">云端托管</Badge>
                      </span>
                      <span className="ew-grow" />
                      <RowMenu
                        label={`${model.displayName} 的更多操作`}
                        items={[
                          {
                            label: '替换密钥…',
                            onClick: () => setEditing(model),
                          },
                          {
                            label: '删除这个模型…',
                            tone: 'danger',
                            separatorBefore: true,
                            onClick: () => setRemoving(model),
                          },
                        ]}
                      />
                    </div>
                  );
                })
              )}
            </>
          );
        }}
      />

      {removing ? (
        <Dialog
          title={`删除「${removing.displayName}」？`}
          confirmLabel="删除模型"
          confirmVariant="danger"
          busy={action.busy}
          onCancel={() => setRemoving(undefined)}
          onConfirm={() =>
            void action.run(
              () =>
                api('/v1/admin/models/delete', {
                  method: 'POST',
                  body: JSON.stringify({ modelId: removing.id }),
                }),
              () => {
                setRemoving(undefined);
                props.onToast('已删除默认模型');
                loaded.reload();
              },
            )
          }
        >
          <p className="ew-muted">
            正在用这个模型的成员，下一次调用会看到「这个模型不可用」并被要求换一个 ——
            <b>不会自动切到别的模型</b>。密钥一并删除，删了之后没有回显，要恢复得重新填。
          </p>
        </Dialog>
      ) : null}
    </>
  );
}

interface ModelBody {
  readonly modelId: string;
  readonly displayName: string;
  readonly provider: string;
  readonly upstreamModel: string;
  readonly adapter: string;
  readonly kind: ModelKind;
  readonly baseUrl: string;
  readonly apiKey: string;
}

function parseManualModels(raw: string): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，\n]/)) {
    const trimmed = part.trim();
    if (trimmed !== '' && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function AddModelDialog(props: {
  readonly initialKind: ModelKind;
  readonly editing?: PublicModel | undefined;
  readonly settledIds: readonly string[];
  readonly existingIds?: readonly string[] | undefined;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly onCancel: () => void;
  readonly onSubmit: (bodies: readonly ModelBody[]) => void;
}) {
  const isEditing = props.editing !== undefined;
  const [kind, setKind] = useState<ModelKind>(props.initialKind);
  const [displayName, setDisplayName] = useState(props.editing?.displayName ?? '');
  const [provider, setProvider] = useState(
    props.editing?.provider ?? defaultProviderForKind(props.initialKind),
  );
  const [customUrl, setCustomUrl] = useState(() =>
    defaultBaseUrlFor(
      props.initialKind,
      props.editing?.provider ?? defaultProviderForKind(props.initialKind),
    ),
  );
  const fixedOfficialOpenAi = kind === 'text' && provider === 'openai';
  const baseUrl = fixedOfficialOpenAi ? OPENAI_BASE_URL : customUrl;
  const [apiKey, setApiKey] = useState('');
  const [upstreamModel, setUpstreamModel] = useState(props.editing?.upstreamModel ?? '');
  const [selectedModels, setSelectedModels] = useState<readonly string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const probeVersion = useRef(0);
  const [probe, setProbe] = useState<
    | { status: 'idle' }
    | { status: 'busy' }
    | { status: 'ok'; models: readonly string[] }
    | { status: 'fail'; message: string }
  >({ status: 'idle' });

  const providerOptions = PROVIDERS_BY_KIND[kind];
  const currentProviderOption = providerOptionOf(kind, provider) ?? providerOptions[0];
  const presets = currentProviderOption?.presets ?? [];

  const probedModels = probe.status === 'ok' ? probe.models : [];
  const hasProbedList = probe.status === 'ok' && probedModels.length > 0;

  const existingSet = new Set([...(props.existingIds ?? []), ...props.settledIds]);
  const requestedModels = hasProbedList ? selectedModels : parseManualModels(upstreamModel);
  const availableSelection = selectedModels.filter((id) => !existingSet.has(id));
  const targetModels = isEditing
    ? [upstreamModel.trim()].filter(Boolean)
    : requestedModels.filter((id) => !existingSet.has(id));
  // 已成功或冲突的项目在重试时跳过，剩余项目仍沿用本次多选的命名方式。
  const batchNames =
    targetModels.length > 1 || requestedModels.some((id) => props.settledIds.includes(id));

  const ready =
    (!isEditing || displayName.trim() !== '') &&
    baseUrl.trim() !== '' &&
    apiKey.trim() !== '' &&
    targetModels.length > 0;

  const selectedSet = new Set(availableSelection);
  const filterQuery = modelFilter.trim().toLowerCase();
  const filteredModels =
    filterQuery !== ''
      ? probedModels.filter((id) => id.toLowerCase().includes(filterQuery))
      : probedModels;

  const selectableModels = filteredModels.filter((id) => !existingSet.has(id));

  function toggleModel(id: string) {
    setSelectedModels((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function toggleManualPreset(id: string) {
    const current = parseManualModels(upstreamModel);
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    setUpstreamModel(next.join('\n'));
  }

  function resetProbe() {
    probeVersion.current += 1;
    setProbe({ status: 'idle' });
    setModelFilter('');
    if (!isEditing) setSelectedModels([]);
  }

  function handleKindChange(nextKind: ModelKind) {
    const nextProvider = defaultProviderForKind(nextKind);
    if (provider === 'openai' || nextProvider === 'openai') setApiKey('');
    setKind(nextKind);
    setProvider(nextProvider);
    setCustomUrl(defaultBaseUrlFor(nextKind, nextProvider));
    if (!isEditing) setUpstreamModel('');
    resetProbe();
  }

  function handleProviderChange(nextProvider: string) {
    const prevDefault = defaultBaseUrlFor(kind, provider);
    const nextDefault = defaultBaseUrlFor(kind, nextProvider);
    if (provider === 'openai' || nextProvider === 'openai') setApiKey('');
    setProvider(nextProvider);
    if (kind !== 'text' && (customUrl.trim() === '' || customUrl === prevDefault)) {
      setCustomUrl(nextDefault);
    }
    resetProbe();
  }

  /**
   * 「测试连接」走**服务端探针**，不是浏览器直连上游。
   *
   * 浏览器直连是跨源请求，厂商不会给我们的域发 CORS 头 —— 那个按钮在真浏览器里
   * 会永远失败，而在 jsdom 里会"成功"（测试里的 fetch 是假的）。桌面端没这个问题
   * （主进程发的请求），照抄过来正好踩坑。
   */
  async function testConnection() {
    const version = ++probeVersion.current;
    setProbe({ status: 'busy' });
    const out = await api<{ ok: boolean; models?: string[]; message?: string }>(
      '/v1/admin/models/probe',
      { method: 'POST', body: JSON.stringify({ baseUrl, apiKey }) },
    );
    if (version !== probeVersion.current) return;
    if (!out.ok) {
      setProbe({ status: 'fail', message: out.error.message });
      return;
    }
    if (!out.data.ok) {
      setProbe({ status: 'fail', message: out.data.message ?? '连不上这个 base_url。' });
      return;
    }
    const ids = sortProbedModels([...new Set(out.data.models ?? [])], kind);
    setProbe({ status: 'ok', models: ids });
    setModelFilter('');
    if (isEditing) {
      if (ids.length > 0 && upstreamModel === '') setUpstreamModel(ids[0] ?? '');
      return;
    }
    if (ids.length === 1 && ids[0] !== undefined && !existingSet.has(ids[0])) {
      setSelectedModels([ids[0]]);
    } else {
      const manual = parseManualModels(upstreamModel).filter((id) => ids.includes(id));
      setSelectedModels(manual);
    }
  }

  const editingSelectOptions =
    isEditing && upstreamModel !== '' && !probedModels.includes(upstreamModel)
      ? [upstreamModel, ...probedModels]
      : probedModels;

  const confirmLabel = isEditing
    ? '保存并替换密钥'
    : targetModels.length > 1
      ? `保存 ${targetModels.length} 个模型`
      : '保存模型';

  const manualSelectedSet = new Set(parseManualModels(upstreamModel));

  return (
    <Dialog
      title={props.editing ? `替换「${props.editing.displayName}」密钥` : '添加默认模型'}
      wide
      confirmLabel={confirmLabel}
      busy={props.busy}
      lockWhileBusy
      confirmDisabled={!ready}
      confirmDisabledReason={
        isEditing
          ? '显示名、base_url、密钥和模型名都要填'
          : 'base_url、密钥和至少一个模型名称都要填'
      }
      onCancel={props.onCancel}
      onConfirm={() => {
        const trimmedDisplay = displayName.trim();
        const bodies: ModelBody[] = targetModels.map((model) => ({
          modelId: props.editing?.id ?? model,
          displayName: isEditing
            ? trimmedDisplay
            : !batchNames
              ? trimmedDisplay || model
              : trimmedDisplay !== ''
                ? `${trimmedDisplay} · ${model}`
                : model,
          provider,
          upstreamModel: model,
          adapter: provider,
          kind,
          baseUrl,
          apiKey,
        }));
        props.onSubmit(bodies);
      }}
    >
      <p className="ew-muted">保存后密钥只写不读。要换密钥只能整条覆盖，页面上永远不回显。</p>

      <div className="ew-field">
        <label className="ew-label" htmlFor="model-kind">
          模型类型
        </label>
        <select
          id="model-kind"
          className="ew-select"
          value={kind}
          disabled={isEditing}
          onChange={(e) => handleKindChange(e.target.value as ModelKind)}
        >
          {MODEL_KINDS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <span className="ew-muted">
          {kind === 'text'
            ? '用于对话与工具调用任务；会出现在成员客户端的对话模型列表中。'
            : kind === 'image'
              ? '用于图片生成与编辑；成员登录后无需自备密钥即可在任务中生图。'
              : '用于视频生成与视频工作室；成员登录后无需自备密钥即可生成视频。'}
        </span>
      </div>

      <Field
        label="显示名"
        name="displayName"
        required={isEditing}
        value={displayName}
        onChange={setDisplayName}
        placeholder={
          isEditing
            ? undefined
            : batchNames
              ? '可选：留空则各自用模型名称；填写后作为前缀'
              : '可选：留空则默认使用模型名称'
        }
        hint={
          !isEditing && batchNames
            ? `已选 ${targetModels.length} 个模型：留空则各自用模型名称作为显示名；填写后将显示为「显示名 · 模型名称」。`
            : undefined
        }
      />

      <div className="ew-field">
        <label className="ew-label" htmlFor="model-provider">
          协议适配类型
        </label>
        <select
          id="model-provider"
          className="ew-select"
          value={provider}
          onChange={(e) => handleProviderChange(e.target.value)}
        >
          {providerOptions.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <span className="ew-muted">
          {kind === 'text' ? (
            <>
              决定网关怎么跟对面说话（流式重排、工具调用降级、reasoning 占位）。
              <b>填错的表现不是报错，是「配好了但输出是乱的」</b>。
            </>
          ) : kind === 'image' ? (
            '决定云端网关调用生图 / 改图接口的请求格式（火山方舟 Seedream 或 OpenAI Images 协议）。'
          ) : (
            '决定云端网关创建、轮询和下载异步视频任务的协议（火山方舟 Seedance）。'
          )}
        </span>
      </div>

      {fixedOfficialOpenAi ? (
        <p className="ew-muted">
          官方地址 {OPENAI_BASE_URL}，请选择支持 Responses API 和工具调用的对话模型。
        </p>
      ) : (
        <Field
          label="上游 base_url"
          name="baseUrl"
          type="url"
          required
          mono
          value={baseUrl}
          onChange={(next) => {
            setCustomUrl(next);
            resetProbe();
          }}
          placeholder={currentProviderOption?.placeholder ?? 'https://api.deepseek.com'}
        />
      )}

      <div className="ew-field">
        <label className="ew-label" htmlFor="model-key">
          上游 API 密钥
        </label>
        <span className="ew-actions">
          <input
            id="model-key"
            className="ew-input ew-grow"
            type="password"
            autoComplete="off"
            data-mono="true"
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
              resetProbe();
            }}
          />
          <Button
            size="lg"
            busy={probe.status === 'busy'}
            busyLabel="测试中…"
            disabled={baseUrl.trim() === '' || apiKey.trim() === ''}
            disabledReason="先填 base_url 与密钥"
            onClick={() => void testConnection()}
          >
            测试连接
          </Button>
        </span>
        {probe.status === 'ok' ? (
          <span className="ew-ok ew-muted">连接成功 · 拉到 {probe.models.length} 个模型</span>
        ) : null}
        {probe.status === 'fail' ? (
          <span className="ew-error ew-muted">{probe.message}</span>
        ) : null}
      </div>

      {hasProbedList ? (
        isEditing ? (
          <div className="ew-field">
            <label className="ew-label" htmlFor="model-name">
              模型名称
            </label>
            <select
              id="model-name"
              className="ew-select"
              value={upstreamModel}
              onChange={(e) => setUpstreamModel(e.target.value)}
            >
              {editingSelectOptions.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
            <span className="ew-muted">从刚才那次「测试连接」拉回来的清单里选，不用手打。</span>
          </div>
        ) : (
          <div className="ew-field">
            <span className="ew-label-row">
              <span className="ew-label" id="model-name-label">
                模型名称
              </span>
              <span className="ew-model-picker-meta">
                <span className="ew-muted">
                  已选 {availableSelection.length} / {probedModels.length}
                </span>
                <button
                  type="button"
                  className="ew-btn"
                  data-variant="quiet"
                  data-size="sm"
                  disabled={selectableModels.length === 0}
                  onClick={() => {
                    const merged = [...availableSelection];
                    for (const id of selectableModels) {
                      if (!selectedSet.has(id)) merged.push(id);
                    }
                    setSelectedModels(merged);
                  }}
                >
                  {filterQuery !== '' ? '全选匹配' : '全选'}
                </button>
                {availableSelection.length > 0 ? (
                  <button
                    type="button"
                    className="ew-btn"
                    data-variant="quiet"
                    data-size="sm"
                    onClick={() => setSelectedModels([])}
                  >
                    清空
                  </button>
                ) : null}
              </span>
            </span>
            <div className="ew-model-picker">
              {probedModels.length > 6 ? (
                <input
                  type="search"
                  className="ew-input ew-model-picker-search"
                  aria-label="筛选模型名称"
                  placeholder="搜索模型名称…"
                  value={modelFilter}
                  onChange={(e) => setModelFilter(e.target.value)}
                />
              ) : null}
              {availableSelection.length > 0 ? (
                <div className="ew-model-selected" aria-label="已选模型">
                  {availableSelection.map((id) => (
                    <span key={id} className="ew-model-chip">
                      <span className="ew-mono">{id}</span>
                      <button
                        type="button"
                        className="ew-model-chip-remove"
                        aria-label={`移除 ${id}`}
                        onClick={() => toggleModel(id)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="ew-model-picker-list" role="group" aria-labelledby="model-name-label">
                {filteredModels.length === 0 ? (
                  <p className="ew-muted ew-model-picker-empty">没有匹配的模型。</p>
                ) : (
                  filteredModels.map((id) => (
                    <label
                      key={id}
                      className="ew-model-picker-item"
                      data-selected={selectedSet.has(id) ? 'true' : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={selectedSet.has(id)}
                        disabled={existingSet.has(id)}
                        onChange={() => toggleModel(id)}
                      />
                      <span className="ew-mono ew-model-picker-id">{id}</span>
                      {existingSet.has(id) ? <Badge tone="neutral">已配置</Badge> : null}
                    </label>
                  ))
                )}
              </div>
            </div>
            <span className="ew-muted">
              从刚才那次「测试连接」拉回来的清单里勾选一个或多个模型，不用手打。
            </span>
          </div>
        )
      ) : isEditing ? (
        <Field
          label="模型名称"
          name="upstreamModel"
          required
          mono
          value={upstreamModel}
          onChange={setUpstreamModel}
          hint="点「测试连接」可以直接从上游拉一份清单。"
        />
      ) : (
        <div className="ew-field">
          <label className="ew-label" htmlFor="manual-models">
            模型名称
          </label>
          {presets.length > 0 ? (
            <div className="ew-caps" role="group" aria-label="推荐型号快速填入">
              {presets.map((preset) => (
                <FilterChip
                  key={preset.id}
                  selected={manualSelectedSet.has(preset.id)}
                  onClick={() => toggleManualPreset(preset.id)}
                >
                  {preset.label}
                </FilterChip>
              ))}
            </div>
          ) : null}
          <textarea
            id="manual-models"
            name="upstreamModel"
            className="ew-input"
            data-mono="true"
            rows={3}
            required
            value={upstreamModel}
            onChange={(e) => setUpstreamModel(e.target.value)}
            placeholder={presets.length > 0 ? presets.map((p) => p.id).join('\n') : undefined}
          />
          <span className="ew-muted">
            多个模型用逗号或换行分隔。也可点「测试连接」从上游自动拉取清单；已配置的模型会跳过。
          </span>
        </div>
      )}
      {props.error ? <p className="ew-error ew-muted">{props.error}</p> : null}
    </Dialog>
  );
}
