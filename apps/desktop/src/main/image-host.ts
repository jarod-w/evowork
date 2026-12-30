/** 图片工具只接收不透明引用；真实任务身份来自适配层正在执行的 MCP item。 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import {
  createImageService,
  parseImageToolInput,
  inspectPng,
  inspectImageInput,
  type ImageContext,
} from '@evowork/image-generation';
import {
  boundedImageJson,
  encodeImageModelProfiles,
  IMAGE_API_BASE,
  IMAGE_CONFIGS_ENV,
  IMAGE_KEY_ENV_PREFIX,
  IMAGE_MODELS,
  IMAGE_MAX_INPUTS,
  OPENAI_IMAGE_API_BASE,
  imageBaseUrl,
  imageModelId,
  normalizeArkImageModelAlias,
  validateImageModelProfile,
  ImageApiError,
  type HostedImageModelSpec,
  type ImageModelProfileSpec,
  type ImageResponse,
} from '@evowork/gateway';
import { readMeta, writeMeta, type Store } from '@evowork/store';
import type { Adapter } from '@evowork/kernel-adapter';
import type { AccountVault } from './account.js';
import type {
  ComposerAttachmentView,
  ConfiguredImageModelView,
  ImageModelPresetView,
  ImageSettingsView,
  SaveImageSettingsInput,
  UpsertImageModelInput,
  ImageOperationView,
} from '../shared/ipc.js';

const IMAGE_PRESET_MODELS: readonly ImageModelPresetView[] = [
  {
    id: IMAGE_MODELS[0].id,
    name: IMAGE_MODELS[0].name,
    provider: 'ark-seedream',
    upstreamModel: IMAGE_MODELS[0].id,
    baseUrl: IMAGE_API_BASE,
  },
  {
    id: IMAGE_MODELS[1].id,
    name: IMAGE_MODELS[1].name,
    provider: 'ark-seedream',
    upstreamModel: IMAGE_MODELS[1].id,
    baseUrl: IMAGE_API_BASE,
  },
  {
    id: 'openai-gpt-image-1',
    name: 'OpenAI GPT Image 1',
    provider: 'openai-images',
    upstreamModel: 'gpt-image-1',
    baseUrl: OPENAI_IMAGE_API_BASE,
  },
];

interface StoredImageConfig {
  readonly enabled: boolean;
  readonly defaultModelId: string;
  readonly profiles: readonly ImageModelProfileSpec[];
}

function assignImageKeyEnv(existing: readonly ImageModelProfileSpec[]): string {
  const used = new Set(existing.map((p) => p.keyEnv));
  for (let i = 1; i <= 1000; i += 1) {
    const candidate = `${IMAGE_KEY_ENV_PREFIX}${i}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error('自定义图片模型过多，无法分配新的密钥槽位。');
}

function defaultSeedProfile(modelRaw: string, baseUrlRaw: string): ImageModelProfileSpec {
  const id = imageModelId(modelRaw);
  const baseUrl = imageBaseUrl(baseUrlRaw);
  const preset = IMAGE_MODELS.find((m) => m.id === id);
  return {
    id,
    name: preset?.name ?? id,
    provider: 'ark-seedream',
    upstreamModel: id,
    baseUrl,
    keyEnv: 'ARK_API_KEY',
  };
}

function keyLast4(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length >= 4 ? trimmed.slice(-4) : undefined;
}

export interface ImageHostOptions {
  store: Store;
  adapter: () => Adapter;
  vault: AccountVault;
  secretBackend: string;
  sharedKeyChanged?: () => void;
  hostedModels?: (() => readonly HostedImageModelSpec[]) | undefined;
  keyPresent?: (() => boolean) | undefined;
  envValue?: ((name: string) => string | undefined) | undefined;
  gateway: () => { baseUrl: string; token?: string };
  denied: () => boolean;
  configure: (enabled: boolean) => void;
  restartGateway: () => Promise<void>;
  normalize?: ((bytes: Buffer) => Buffer) | undefined;
  changed?: ((threadId: string) => void) | undefined;
}
export function createImageHost(options: ImageHostOptions) {
  let token = randomBytes(32).toString('base64url');
  const bindings = new Map<string, () => boolean>();

  const readSecretValue = (keyEnv: string): string | undefined => {
    const fromEnv = options.envValue?.(keyEnv)?.trim();
    if (fromEnv) return fromEnv;
    const fromVault = options.vault.get(keyEnv)?.trim();
    return fromVault || undefined;
  };

  const HOSTED_BASE_SENTINEL = 'hosted';
  const HOSTED_KEY_ENV = '__EVOWORK_HOSTED__';

  const hostedProfiles = (
    localProfiles: readonly ImageModelProfileSpec[],
  ): ImageModelProfileSpec[] => {
    const localIds = new Set(localProfiles.map((p) => p.id));
    const out: ImageModelProfileSpec[] = [];
    for (const item of options.hostedModels?.() ?? []) {
      if (localIds.has(item.id)) continue;
      out.push({
        id: item.id,
        name: item.name,
        provider: item.provider,
        upstreamModel: item.upstreamModel,
        baseUrl: HOSTED_BASE_SENTINEL,
        keyEnv: HOSTED_KEY_ENV,
      });
    }
    return out;
  };

  const isHostedProfile = (profile: ImageModelProfileSpec): boolean =>
    profile.keyEnv === HOSTED_KEY_ENV;

  const hasKeyForEnv = (keyEnv: string): boolean => {
    if (keyEnv === HOSTED_KEY_ENV) return true;
    if (keyEnv === 'ARK_API_KEY' && options.keyPresent) {
      return options.keyPresent() || Boolean(options.vault.get('ARK_API_KEY')?.trim());
    }
    return Boolean(readSecretValue(keyEnv));
  };

  const readConfig = (): StoredImageConfig => {
    const raw = readMeta(options.store.db, 'image.settings');
    if (!raw) {
      const hosted = hostedProfiles([]);
      return {
        enabled: hosted.length > 0,
        defaultModelId: hosted[0]?.id ?? '',
        profiles: [],
      };
    }
    try {
      const saved = JSON.parse(raw) as Record<string, unknown>;
      const profiles: ImageModelProfileSpec[] = [];
      if (Array.isArray(saved.profiles)) {
        const seen = new Set<string>();
        for (const item of saved.profiles) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          try {
            const valid = validateImageModelProfile(item as Record<string, unknown>);
            if (!seen.has(valid.id)) {
              seen.add(valid.id);
              profiles.push(valid);
            }
          } catch {
            /* 忽略单条损坏配置 */
          }
        }
      } else if (typeof saved.model === 'string' && saved.model.trim()) {
        profiles.push(
          defaultSeedProfile(
            saved.model,
            typeof saved.baseUrl === 'string' ? saved.baseUrl : IMAGE_API_BASE,
          ),
        );
      }
      const allProfiles = [...profiles, ...hostedProfiles(profiles)];
      const requestedDefault =
        typeof saved.defaultModelId === 'string'
          ? saved.defaultModelId
          : typeof saved.model === 'string'
            ? normalizeArkImageModelAlias(saved.model)
            : (allProfiles[0]?.id ?? '');
      const defaultProfile =
        allProfiles.find((p) => p.id === requestedDefault) ??
        allProfiles.find((p) => p.upstreamModel === requestedDefault) ??
        allProfiles[0];
      const activeKey = allProfiles.some((p) => hasKeyForEnv(p.keyEnv));
      return {
        enabled: activeKey,
        defaultModelId: defaultProfile?.id ?? '',
        profiles,
      };
    } catch {
      const hosted = hostedProfiles([]);
      return {
        enabled: hosted.length > 0,
        defaultModelId: hosted[0]?.id ?? '',
        profiles: [],
      };
    }
  };

  const allProfilesOf = (cfg: StoredImageConfig): readonly ImageModelProfileSpec[] => [
    ...cfg.profiles,
    ...hostedProfiles(cfg.profiles),
  ];

  const persistConfig = (cfg: StoredImageConfig): void => {
    const all = allProfilesOf(cfg);
    const active = all.find((p) => p.id === cfg.defaultModelId) ?? all[0];
    const effectiveEnabled = all.some((p) => hasKeyForEnv(p.keyEnv));
    writeMeta(
      options.store.db,
      'image.settings',
      JSON.stringify({
        enabled: effectiveEnabled,
        defaultModelId: active?.id ?? '',
        profiles: cfg.profiles,
        model: active?.id ?? '',
        baseUrl: active && !isHostedProfile(active) ? active.baseUrl : IMAGE_API_BASE,
      }),
    );
  };

  const activeProfile = (cfg = readConfig()): ImageModelProfileSpec | undefined => {
    const all = allProfilesOf(cfg);
    return all.find((p) => p.id === cfg.defaultModelId) ?? all[0];
  };

  const findProfile = (modelId?: string, cfg = readConfig()): ImageModelProfileSpec | undefined => {
    if (!modelId?.trim()) return activeProfile(cfg);
    const raw = modelId.trim();
    const alias = normalizeArkImageModelAlias(raw);
    return allProfilesOf(cfg).find(
      (p) => p.id === raw || p.id === alias || p.upstreamModel === raw || p.upstreamModel === alias,
    );
  };

  const configuredViews = (cfg: StoredImageConfig): readonly ConfiguredImageModelView[] =>
    allProfilesOf(cfg).map((p) => {
      if (isHostedProfile(p)) {
        return {
          id: p.id,
          name: p.name,
          provider: p.provider,
          upstreamModel: p.upstreamModel,
          baseUrl: HOSTED_BASE_SENTINEL,
          hasKey: true,
          keySource: 'hosted',
          credentialSource: 'hosted',
        };
      }
      const hasKey = hasKeyForEnv(p.keyEnv);
      const last4 = keyLast4(readSecretValue(p.keyEnv));
      const keySource: ConfiguredImageModelView['keySource'] = !hasKey
        ? 'none'
        : p.keyEnv === 'ARK_API_KEY'
          ? 'shared-ark'
          : 'dedicated';
      return {
        id: p.id,
        name: p.name,
        provider: p.provider,
        upstreamModel: p.upstreamModel,
        baseUrl: p.baseUrl,
        hasKey,
        keySource,
        credentialSource: 'byok',
        ...(last4 ? { keyLast4: last4 } : {}),
      };
    });

  const anyConfiguredHasKey = (cfg = readConfig()): boolean =>
    allProfilesOf(cfg).some((p) => hasKeyForEnv(p.keyEnv));

  const isActive = (cfg = readConfig()): boolean => anyConfiguredHasKey(cfg) && !options.denied();

  const view = (): ImageSettingsView => {
    const cfg = readConfig();
    const active = activeProfile(cfg);
    const configured = configuredViews(cfg);
    const sharedArkAvailable = hasKeyForEnv('ARK_API_KEY');
    const sharedArkLast4 = keyLast4(readSecretValue('ARK_API_KEY'));
    const mergedModels: { id: string; name: string }[] = [...IMAGE_MODELS];
    for (const p of allProfilesOf(cfg)) {
      if (!mergedModels.some((m) => m.id === p.id)) {
        mergedModels.push({ id: p.id, name: p.name });
      }
    }
    return {
      enabled: isActive(cfg),
      model: active?.id ?? '',
      baseUrl: active?.baseUrl ?? IMAGE_API_BASE,
      hasKey: active ? hasKeyForEnv(active.keyEnv) : sharedArkAvailable,
      models: mergedModels,
      configuredModels: configured,
      presetModels: IMAGE_PRESET_MODELS,
      sharedArkAvailable,
      ...(sharedArkLast4 ? { sharedArkKeyLast4: sharedArkLast4 } : {}),
      secretBackend: options.secretBackend,
    };
  };

  const valid = (context: ImageContext) => {
    const cfg = readConfig();
    const row = options.store.threads.get(context.threadId);
    const matched = allProfilesOf(cfg).find(
      (p) => p.id === context.model && p.baseUrl === context.baseUrl && hasKeyForEnv(p.keyEnv),
    );
    return (
      !options.denied() &&
      !!row &&
      row.cwd === context.cwd &&
      !!matched &&
      options.adapter().isDesktopInteractiveTurn(context.threadId, context.turnId) &&
      bindings.get(context.callId)?.() === true
    );
  };
  const service = createImageService({
    db: options.store.db,
    valid,
    validateOutput: (bytes) => {
      if (options.normalize) options.normalize(bytes);
    },
    ...(options.changed ? { changed: options.changed } : {}),
    indexed: (threadId) => options.store.threads.incrementArtifactCount(threadId),
    ask: async (context, message, signal, batchSize) => {
      const choice = '确认本次上传与费用';
      const batch = batchSize > 1 ? `本任务连续授权 ${batchSize} 次` : undefined;
      const reply = await Promise.race([
        options.adapter().requestComputerUseConsent({
          id: 'image_' + randomUUID(),
          kind: 'mcp',
          threadId: context.threadId,
          turnId: context.turnId,
          unattended: false,
          receivedAtMs: Date.now(),
          params: {
            mode: 'form',
            serverName: 'image_generation',
            message,
            requestedSchema: {
              type: 'object',
              properties: { scope: { type: 'string', enum: batch ? [choice, batch] : [choice] } },
              required: ['scope'],
            },
          },
        }),
        new Promise<{ decision: 'cancel' }>((resolve) => {
          if (signal.aborted) resolve({ decision: 'cancel' });
          else
            signal.addEventListener('abort', () => resolve({ decision: 'cancel' }), { once: true });
        }),
      ]);
      if (reply.decision !== 'accept' || !('optionId' in reply)) return 'decline';
      if (batch && reply.optionId === batch) return 'batch';
      return reply.optionId === choice ? 'once' : 'decline';
    },
    submit: async (request, signal, threadId) => {
      const gateway = options.gateway();
      try {
        const response = await fetch(
          new URL('evowork/image-operations', gateway.baseUrl.replace(/\/?$/, '/')),
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'thread-id': threadId,
              ...(gateway.token ? { Authorization: 'Bearer ' + gateway.token } : {}),
            },
            body: JSON.stringify(request),
            signal: AbortSignal.any([signal, AbortSignal.timeout(310_000)]),
            redirect: 'error',
          },
        );
        const body = (await boundedImageJson(response)) as ImageResponse & {
          error?: { code?: string; outcomeUnknown?: boolean };
        };
        if (!response.ok)
          throw new ImageApiError(
            body.error?.code ?? 'IMAGE_GATEWAY_FAILED',
            body.error?.outcomeUnknown ?? response.status >= 500,
          );
        return body;
      } catch (e) {
        if (e instanceof ImageApiError) throw e;
        throw new ImageApiError('IMAGE_OUTCOME_UNKNOWN', true);
      }
    },
  });
  function stop(threadId?: string) {
    service.cancel(threadId);
    if (threadId === undefined) bindings.clear();
    options.adapter().cancelImageApprovals(threadId);
  }
  const server = createServer((req, res) => {
    if (
      req.method !== 'POST' ||
      req.url !== '/call' ||
      req.headers.authorization !== 'Bearer ' + token
    ) {
      res.writeHead(403).end();
      return;
    }
    const chunks: Buffer[] = [];
    let length = 0;
    req.on('data', (part: Buffer) => {
      length += part.length;
      if (length > 65536) req.destroy();
      else chunks.push(part);
    });
    req.on('end', () => {
      void (async () => {
        try {
          const call = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            threadId?: unknown;
            sessionId?: unknown;
            name?: unknown;
            arguments?: unknown;
          };
          if (
            typeof call.threadId !== 'string' ||
            typeof call.sessionId !== 'string' ||
            typeof call.name !== 'string'
          )
            throw new ImageApiError('IMAGE_CONTEXT_DENIED');
          const active = activeProfile();
          if (!isActive() || !active || !hasKeyForEnv(active.keyEnv))
            throw new ImageApiError('IMAGE_DISABLED');
          if (!['image_generate', 'image_edit'].includes(call.name))
            throw new ImageApiError('IMAGE_TOOL_UNKNOWN');
          const args = parseImageToolInput(call.name, call.arguments);
          const bound = options
            .adapter()
            .resolveImageToolCall(call.threadId, call.name, call.arguments);
          const row = options.store.threads.get(call.threadId);
          if (!bound || !row?.cwd) throw new ImageApiError('IMAGE_CONTEXT_DENIED');
          bindings.set(bound.callId, () => {
            const current = options
              .adapter()
              .resolveImageToolCall(call.threadId as string, call.name as string, call.arguments);
            return current?.callId === bound.callId && current.generation === bound.generation;
          });
          try {
            const op = await service.run(
              {
                threadId: call.threadId,
                turnId: bound.turnId,
                callId: bound.callId,
                cwd: row.cwd,
                model: active.id,
                baseUrl: active.baseUrl,
              },
              args,
            );
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(
              JSON.stringify({
                operationId: op.id,
                status: op.status,
                artifactId: op.artifact_id,
                imageRef: op.artifact_id,
                width: op.width,
                height: op.height,
                errorCode: op.error_code,
              }),
            );
          } finally {
            bindings.delete(bound.callId);
          }
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              errorCode: e instanceof ImageApiError ? e.code : 'IMAGE_REQUEST_FAILED',
            }),
          );
        }
      })();
    });
  });
  const ready = new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  ready.catch(() => undefined);
  const endpoint = () => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('IMAGE_HOST_UNAVAILABLE');
    return 'http://127.0.0.1:' + address.port + '/call';
  };
  function checkEditCount(count: number) {
    if (!isActive()) throw new Error('请先在「设置 → 模型 → 图片模型」中添加并配置图片模型。');
    if (count > IMAGE_MAX_INPUTS)
      throw new Error('AI 编辑一次最多使用 ' + IMAGE_MAX_INPUTS + ' 张参考图。');
  }
  function readEditSource(root: string, path: string) {
    let rootReal: string;
    let resolved: string;
    try {
      rootReal = realpathSync(root);
      resolved = realpathSync(path);
    } catch {
      throw new Error('图片不在已选附件目录中。');
    }
    // Compare the resolved file, not the raw string: Windows ingest paths keep a
    // trailing forward slash from createUploadDir, so realpath never equals the
    // original mixed-separator path even when it is the same uploaded file.
    const rel = relative(join(rootReal, 'uploads'), resolved);
    if (
      !rel ||
      rel.startsWith('..') ||
      isAbsolute(rel) ||
      lstatSync(path).isSymbolicLink() ||
      !lstatSync(resolved).isFile()
    )
      throw new Error('图片不在已选附件目录中。');
    if (lstatSync(resolved).size > 10 * 1024 * 1024) throw new Error('编辑图片应小于 10 MiB。');
    const bytes = readFileSync(resolved);
    try {
      inspectImageInput(bytes);
    } catch {
      throw new Error('AI 编辑仅接受有效的静态 PNG、JPEG 或 WebP 图片（最多 1600 万像素）。');
    }
    return bytes;
  }
  options.configure(isActive());
  return {
    ready,
    get environment() {
      return { EVOWORK_IMAGE_ENDPOINT: endpoint(), EVOWORK_IMAGE_TOKEN: token };
    },
    env() {
      const cfg = readConfig();
      const active = activeProfile(cfg);
      const localActive = active && !isHostedProfile(active) ? active : cfg.profiles[0];
      return {
        ARK_BASE_URL: localActive?.baseUrl ?? IMAGE_API_BASE,
        [IMAGE_CONFIGS_ENV]: encodeImageModelProfiles(cfg.profiles),
        EVOWORK_DISABLE_IMAGE_GENERATION: isActive(cfg) ? '0' : '1',
      };
    },
    syncHosted() {
      options.configure(isActive());
    },
    prepareAttachments(
      root: string,
      attachments: readonly ComposerAttachmentView[],
    ): readonly ComposerAttachmentView[] {
      checkEditCount(attachments.length);
      return attachments.map((a) => {
        if (a.state !== 'ready' || a.kind !== 'image')
          throw new Error('AI 编辑仅接受 PNG、JPEG 或 WebP 图片。');
        const references = a.references.map((ref) => {
          if (ref.type !== 'localImage') throw new Error('请选择图片文件。');
          readEditSource(root, ref.path);
          return { ...ref, purpose: 'imageEdit' as const };
        });
        return { ...a, references };
      });
    },
    view,
    checkEditCount,
    // Normalize after draft migration so picker, drop and paste all use the same checked copy.
    register(root: string, path: string, threadId: string | undefined, name: string) {
      const normalized = options.normalize?.(readEditSource(root, path));
      if (!normalized) throw new Error('当前构建缺少图片解码器。');
      inspectPng(normalized);
      if (normalized.length > 10 * 1024 * 1024) throw new Error('标准化图片超过 10 MiB。');
      const copy = join(dirname(path), 'image-edit-' + randomUUID() + '.png');
      writeFileSync(copy, normalized, { mode: 0o600, flag: 'wx' });
      return service.register(root, copy, threadId, name);
    },
    async verify(modelId?: string) {
      const cfg = readConfig();
      const target = findProfile(modelId, cfg);
      if (!target) throw new Error('未找到指定的图片模型配置。');
      if (options.denied()) {
        throw new Error('当前组织策略已停用图片生成。');
      }
      if (!hasKeyForEnv(target.keyEnv)) {
        throw new Error('请先为该图片模型保存密钥。');
      }
      const gateway = options.gateway();
      const url = new URL('evowork/image-models', gateway.baseUrl.replace(/\/?$/, '/'));
      url.searchParams.set('modelId', target.id);
      const response = await fetch(url, {
        headers: { ...(gateway.token ? { Authorization: 'Bearer ' + gateway.token } : {}) },
        redirect: 'error',
        signal: AbortSignal.timeout(25_000),
      });
      const result = (await boundedImageJson(response)) as {
        models?: { id: string; upstreamModel?: string; available: boolean }[];
        error?: { code: string };
      };
      if (!response.ok) throw new Error(result.error?.code ?? 'IMAGE_DIRECTORY_UNAVAILABLE');
      if (
        !result.models?.some(
          (m) =>
            (m.id === target.id ||
              m.id === target.upstreamModel ||
              m.upstreamModel === target.upstreamModel) &&
            m.available,
        )
      ) {
        throw new Error('服务商目录未列出所选型号，请检查账户权限或选择其它型号。');
      }
      return '密钥和型号目录验证通过。本次未生成图片。';
    },
    async save(input: SaveImageSettingsInput) {
      const previous = readConfig();
      const prevActive = activeProfile(previous);
      const matchedExisting = findProfile(input.model, previous);
      const switchingToHosted =
        matchedExisting !== undefined &&
        isHostedProfile(matchedExisting) &&
        !input.apiKey &&
        !input.clearKey;
      if (switchingToHosted) {
        persistConfig({
          enabled: anyConfiguredHasKey(previous),
          defaultModelId: matchedExisting.id,
          profiles: previous.profiles,
        });
        options.configure(isActive());
        return view();
      }
      const baseUrl = imageBaseUrl(input.baseUrl);
      const switchingOnlyToExisting =
        matchedExisting !== undefined &&
        !isHostedProfile(matchedExisting) &&
        !input.apiKey &&
        !input.clearKey &&
        matchedExisting.baseUrl === baseUrl;

      if (switchingOnlyToExisting) {
        persistConfig({
          enabled: anyConfiguredHasKey(previous),
          defaultModelId: matchedExisting.id,
          profiles: previous.profiles,
        });
        options.configure(isActive());
        return view();
      }

      if (service.busy()) throw new Error('请先停止正在进行的图片操作，再修改设置。');
      const normalizedModel =
        !prevActive || prevActive.provider === 'ark-seedream'
          ? imageModelId(input.model)
          : input.model.trim();
      const preset = IMAGE_MODELS.find((m) => m.id === normalizedModel);
      const updatedActive = validateImageModelProfile({
        id:
          !prevActive ||
          (prevActive.provider === 'ark-seedream' &&
            IMAGE_MODELS.some((m) => m.id === prevActive.id))
            ? normalizedModel
            : prevActive.id,
        name:
          !prevActive || (prevActive.provider === 'ark-seedream' && preset)
            ? (preset?.name ?? normalizedModel)
            : prevActive.name,
        provider: prevActive?.provider ?? 'ark-seedream',
        upstreamModel: normalizedModel,
        baseUrl,
        keyEnv: prevActive?.keyEnv ?? 'ARK_API_KEY',
      });

      if (
        input.apiKey ||
        input.clearKey ||
        !prevActive ||
        updatedActive.id !== prevActive.id ||
        updatedActive.baseUrl !== prevActive.baseUrl
      ) {
        service.revokeAll();
      }
      if (input.apiKey && !options.vault.set(updatedActive.keyEnv, input.apiKey.trim())) {
        throw new Error('系统密钥库不可用，密钥未保存。');
      }
      if (input.clearKey) options.vault.remove(updatedActive.keyEnv);
      if ((input.apiKey || input.clearKey) && updatedActive.keyEnv === 'ARK_API_KEY') {
        options.sharedKeyChanged?.();
      }
      const nextProfiles = prevActive
        ? previous.profiles.map((p) => (p.id === prevActive.id ? updatedActive : p))
        : [updatedActive];
      persistConfig({
        enabled: nextProfiles.some((p) => hasKeyForEnv(p.keyEnv)),
        defaultModelId: updatedActive.id,
        profiles: nextProfiles,
      });
      options.configure(isActive());
      await options.restartGateway();
      return view();
    },
    async upsertModel(input: UpsertImageModelInput) {
      if (service.busy()) throw new Error('请先停止正在进行的图片操作，再修改设置。');
      const previous = readConfig();
      if (
        input.id &&
        !previous.profiles.some((p) => p.id === input.id) &&
        hostedProfiles(previous.profiles).some((p) => p.id === input.id)
      ) {
        throw new Error('云端托管的图片模型由管理员在账号后台配置，无法在本地编辑。');
      }
      const existing = input.id ? previous.profiles.find((p) => p.id === input.id) : undefined;
      const upstreamTrimmed = input.upstreamModel.trim();
      const normalizedUpstream =
        input.provider === 'ark-seedream'
          ? normalizeArkImageModelAlias(upstreamTrimmed)
          : upstreamTrimmed;
      const candidateId =
        existing?.id ??
        (input.id?.trim() ||
          (previous.profiles.some((p) => p.id === normalizedUpstream)
            ? `${input.provider === 'openai-images' ? 'openai' : 'ark'}-${normalizedUpstream}-${randomBytes(2).toString('hex')}`
            : normalizedUpstream));

      let keyEnv: string;
      if (input.provider === 'ark-seedream' && input.reuseSharedArkKey) {
        keyEnv = 'ARK_API_KEY';
      } else if (existing && existing.keyEnv !== 'ARK_API_KEY') {
        keyEnv = existing.keyEnv;
      } else if (
        existing &&
        existing.keyEnv === 'ARK_API_KEY' &&
        input.provider === 'ark-seedream' &&
        !input.apiKey &&
        !input.clearKey
      ) {
        keyEnv = 'ARK_API_KEY';
      } else if (
        !existing &&
        input.provider === 'ark-seedream' &&
        !input.apiKey?.trim() &&
        hasKeyForEnv('ARK_API_KEY')
      ) {
        keyEnv = 'ARK_API_KEY';
      } else if (
        existing?.keyEnv === 'ARK_API_KEY' &&
        input.provider === 'ark-seedream' &&
        previous.profiles.filter((p) => p.keyEnv === 'ARK_API_KEY').length <= 1
      ) {
        keyEnv = 'ARK_API_KEY';
      } else if (
        !existing &&
        input.provider === 'ark-seedream' &&
        !hasKeyForEnv('ARK_API_KEY') &&
        !previous.profiles.some((p) => p.keyEnv === 'ARK_API_KEY')
      ) {
        keyEnv = 'ARK_API_KEY';
      } else {
        keyEnv = assignImageKeyEnv(previous.profiles);
      }

      const profile = validateImageModelProfile({
        id: candidateId,
        name: input.name?.trim() || normalizedUpstream,
        provider: input.provider,
        upstreamModel: normalizedUpstream,
        baseUrl: input.baseUrl,
        keyEnv,
      });

      if (input.apiKey?.trim() && !options.vault.set(profile.keyEnv, input.apiKey.trim())) {
        throw new Error('系统密钥库不可用，密钥未保存。');
      }
      if (input.clearKey) {
        options.vault.remove(profile.keyEnv);
      }
      if ((input.apiKey?.trim() || input.clearKey) && profile.keyEnv === 'ARK_API_KEY') {
        options.sharedKeyChanged?.();
      }
      if (
        input.apiKey?.trim() ||
        input.clearKey ||
        (existing &&
          (existing.baseUrl !== profile.baseUrl ||
            existing.upstreamModel !== profile.upstreamModel))
      ) {
        service.revokeAll();
      }

      const nextProfiles = existing
        ? previous.profiles.map((p) => (p.id === existing.id ? profile : p))
        : [...previous.profiles, profile];
      const nextDefault = input.setAsDefault
        ? profile.id
        : !existing
          ? previous.defaultModelId || profile.id
          : previous.defaultModelId === existing.id
            ? profile.id
            : previous.defaultModelId;

      persistConfig({
        enabled: nextProfiles.some((p) => hasKeyForEnv(p.keyEnv)),
        defaultModelId: nextDefault,
        profiles: nextProfiles,
      });
      options.configure(isActive());
      await options.restartGateway();
      return view();
    },
    async deleteModel(id: string) {
      if (service.busy()) throw new Error('请先停止正在进行的图片操作，再删除模型。');
      const previous = readConfig();
      if (
        !previous.profiles.some((p) => p.id === id) &&
        hostedProfiles(previous.profiles).some((p) => p.id === id)
      ) {
        throw new Error('云端托管的图片模型由管理员在账号后台配置，无法在本地删除。');
      }
      const target = previous.profiles.find((p) => p.id === id);
      if (!target) throw new Error('未找到要删除的图片模型配置。');
      const nextProfiles = previous.profiles.filter((p) => p.id !== id);
      if (
        target.keyEnv.startsWith(IMAGE_KEY_ENV_PREFIX) &&
        !nextProfiles.some((p) => p.keyEnv === target.keyEnv)
      ) {
        options.vault.remove(target.keyEnv);
      }
      const nextDefault =
        previous.defaultModelId === target.id
          ? (nextProfiles[0]?.id ?? '')
          : previous.defaultModelId;
      service.revokeAll();
      persistConfig({
        enabled: nextProfiles.some((p) => hasKeyForEnv(p.keyEnv)),
        defaultModelId: nextDefault,
        profiles: nextProfiles,
      });
      options.configure(isActive());
      await options.restartGateway();
      return view();
    },
    list(threadId: string): ImageOperationView[] {
      const remaining = service.remaining(threadId);
      return service.list(threadId).map((o, index) => ({
        ...(index === 0 && remaining !== undefined ? { remainingAuthorized: remaining } : {}),
        id: o.id,
        callId: o.call_id,
        status: o.status,
        model: o.model,
        artifactId: o.artifact_id,
        parentId: o.parent_id,
        width: o.width,
        height: o.height,
        errorCode: o.error_code,
        submitted: o.submitted_at !== null,
        ...(o.status === 'outcomeUnknown' && service.acknowledged(o.id)
          ? { acknowledged: true }
          : {}),
      }));
    },
    recover: service.recover,
    acknowledge(threadId: string, operationId: string) {
      service.acknowledge(threadId, operationId);
    },
    revoke: service.revoke,
    stop,
    remove(threadId: string) {
      service.remove(threadId);
    },
    rotate() {
      stop();
      token = randomBytes(32).toString('base64url');
    },
    close() {
      stop();
      server.closeAllConnections();
      server.close();
    },
  };
}
export type ImageHost = Awaited<ReturnType<typeof createImageHost>>;
