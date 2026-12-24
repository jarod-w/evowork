/**
 * 渲染动作与事件翻译（`renderer-bridge.ts`）。
 *
 * 这个文件存在的理由是一条真实故障：preload 声明了六个动作、主进程只注册了审批一个，
 * 而适配层推给渲染层的又是**任务视角**的事件、渲染层认的是**组件视角**的。
 * 三处各自都有测试、合起来是断的 —— 所以这里测的全是"接缝"。
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse as parseToml } from 'smol-toml';

import type { Adapter, UiEvent } from '@evowork/kernel-adapter';
import { KERNEL_PROMPT_RULES, workspaceRootRefusal } from '@evowork/policy';
import { createArtifactRepo, openStore, type ProjectionRow, type Store } from '@evowork/store';

import {
  addConnector,
  createFsCatalogPorts,
  trustConnectorAction,
} from '../src/main/catalog-host.js';
import {
  createEventTranslator,
  createRendererActions,
  fullAccessApprovalReply,
  normalizeThreadItem,
  tailCommandOutput,
  timeLabel,
  toApprovalView,
  toTaskRow,
  type ProjectPorts,
} from '../src/main/renderer-bridge.js';
import {
  CURATED_SNAPSHOT_PLACEHOLDER_SHA,
  ensureKernelConfig,
  ensureKernelCuratedSnapshot,
  ensureKernelExecPolicyRules,
  ensureKernelModelCatalog,
  ensurePaths,
  migrateMemoriesConfig,
  migrateMultiAgentV2Config,
  migrateStreamRetryBudget,
  resolvePaths,
} from '../src/main/service-host.js';
import { createTaskEnvironments, type TaskEnvironments } from '../src/main/task-environments.js';
import { createAttachmentTextHost } from '../src/main/attachment-text-host.js';

function row(over: Partial<ProjectionRow> = {}): ProjectionRow {
  return {
    thread_id: 't1',
    title: '季度汇报',
    cwd: '/w',
    project_id: null,
    section_id: null,
    derived_status: 'running',
    last_turn_status: null,
    last_turn_id: null,
    scenario_id: null,
    mode_id: null,
    permission_id: null,
    model: null,
    plan_confirmed: 0,
    has_plan_item: 0,
    automation_id: null,
    artifact_count: 0,
    token_input: 0,
    token_output: 0,
    token_cached: 0,
    cost_estimate: 0,
    budget_limit: null,
    share_id: null,
    first_message: null,
    title_source: null,
    parent_thread_id: null,
    created_at: 1,
    updated_at: 1,
    recency_at: 1,
    archived: 0,
    ...over,
  };
}

function fakeStore(get: (id: string) => ProjectionRow | undefined): Store {
  return { threads: { get } } as unknown as Store;
}

/* ─────────────────── 项目动作测试的公共辅助（Task 9 也要用它们）─────────────────── */

/** 一个内存 sqlite，`createRendererActions` 内部会在它上面开 `createProjectRepo`。 */
function memoryStore(): Store {
  return openStore({ path: ':memory:' });
}

/**
 * 往 `artifact` 表插一行，只为了证明「移除空间」不碰这张表。
 * 字段照 `services/store/test/projects-repo.test.ts` 里那条 INSERT 的写法。
 */
function seedArtifact(store: Store, path: string): void {
  store.db
    .prepare(
      `INSERT INTO artifact (id, path, artifact_type, output_format, title, operation_kind,
                             version, source_signal, file_state, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(`af-${path}`, path, 'document', 'docx', 'r', 'create', 1, 'SKILL_REPORT', 'PRESENT', 1);
}

/** 只假造项目动作用得到的那几个 adapter 方法，其余留空——测的不是内核桥。 */
function fakeAdapter(overrides: Partial<Adapter> = {}): Adapter {
  return {
    listTasks: vi.fn(() => []),
    // Task 9 之后 `getStartup` 的 workspaces 不再读它，但 scenarios/permissions 还要
    catalog: vi.fn(() => undefined),
    mirrorProjectCreate: vi.fn(async () => undefined),
    mirrorProjectUpdate: vi.fn(async () => undefined),
    mirrorProjectDelete: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as Adapter;
}

/** 建 actions 的公共入口：默认给一个干净内存库 + 假 adapter，按需覆盖。 */
function makeActions(overrides: Partial<Parameters<typeof createRendererActions>[0]> = {}) {
  return createRendererActions({
    appName: 'EvoWork',
    appVersion: '0.0.0',
    store: memoryStore(),
    adapter: fakeAdapter(),
    ...overrides,
  });
}

it('下一步建议无法核实时隐藏并记录脱敏诊断，后续可重新读取，主动采纳仍须报错', async () => {
  const warn = vi.fn();
  const error = new Error('private task text');
  const candidate = {
    id: 'a',
    threadId: 't1',
    sourceTurnId: 'turn',
    title: '检查',
    prompt: '检查结果',
  };
  const actions = makeActions({
    logger: { warn } as unknown as import('@evowork/logging').Logger,
    nextActions: {
      list: vi.fn().mockRejectedValueOnce(error).mockResolvedValue([candidate]),
      act: vi.fn().mockRejectedValue(error),
      propose: vi.fn(),
      onEvent: vi.fn(),
      interrupted: vi.fn(),
    },
  });
  await expect(actions.getNextActions({ threadId: 't1' })).resolves.toEqual([]);
  expect(warn).toHaveBeenCalledOnce();
  expect(JSON.stringify(warn.mock.calls)).not.toContain(error.message);
  await expect(actions.getNextActions({ threadId: 't1' })).resolves.toEqual([candidate]);
  await expect(
    actions.actOnNextAction({ threadId: 't1', id: 'a', action: 'accepted' }),
  ).rejects.toThrow(error);
});

describe('技能候选快照', () => {
  it('合并并发查询，显式刷新与短期过期能发现新技能，失败可重试', async () => {
    let time = 0;
    const store = memoryStore();
    const adapter = fakeAdapter({
      listSkills: vi.fn(async () => ({ data: [{ cwd: '/w', skills: [], errors: [] }] })),
    });
    const actions = makeActions({ store, adapter, now: () => time });
    try {
      await Promise.all([actions.getComposerContext({}), actions.getComposerContext({})]);
      expect(adapter.listSkills).toHaveBeenCalledTimes(1);
      await actions.getComposerContext({ forceReload: true });
      expect(adapter.listSkills).toHaveBeenCalledTimes(2);
      time = 2001;
      await actions.getComposerContext({});
      expect(adapter.listSkills).toHaveBeenCalledTimes(3);
      vi.mocked(adapter.listSkills).mockRejectedValueOnce(new Error('unavailable'));
      await expect(actions.getComposerContext({ forceReload: true })).rejects.toThrow(
        'unavailable',
      );
      await actions.getComposerContext({});
      expect(adapter.listSkills).toHaveBeenCalledTimes(5);
    } finally {
      store.close();
    }
  });
});

describe('无项目工作目录设置', () => {
  it('选择、取消和恢复默认走真实环境登记，不创建项目；拒绝目录保留原选择', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'ew-working-directory-')));
    const store = memoryStore();
    try {
      const selected = join(home, '工作');
      mkdirSync(selected);
      const environments = createTaskEnvironments({
        store,
        home,
        dataDir: join(home, '.evowork'),
        projectRoot: () => undefined,
      });
      let picked: string | undefined = selected;
      const actions = makeActions({ store, environments, pickDirectory: async () => picked });
      const initial = await actions.getWorkingDirectory();
      expect(initial.isDefault).toBe(true);
      expect(await actions.setWorkingDirectory({})).toEqual({ path: selected, isDefault: false });
      picked = undefined;
      expect(await actions.setWorkingDirectory({})).toEqual({ path: selected, isDefault: false });
      picked = home;
      await expect(actions.setWorkingDirectory({})).rejects.toThrow('范围过大');
      expect((await actions.getWorkingDirectory()).path).toBe(selected);
      expect((await actions.getStartup()).workspaces).toHaveLength(0);
      expect(await actions.setWorkingDirectory({ reset: true })).toEqual(initial);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('WorkBuddy 文本导入', () => {
  it('草稿目录删不掉时仍交回导入结果', async () => {
    const record = {
      id: 'note',
      createdAt: 1,
      scope: 'personal',
      filename: 'note.md',
      state: 'saved' as const,
    };
    const importMemoryText = vi.fn(async () => ({ record }));
    let discarded = false;
    const actions = makeActions({
      adapter: fakeAdapter({ importMemoryText }),
      readModelCatalog: async () => ({
        models: [
          {
            id: 'private/e2e-model',
            label: '测试模型',
            provider: 'private',
            capabilities: [],
            notices: [],
            credentialSource: 'private',
            verified: false,
          },
        ],
      }),
      environments: {
        prepare: async () => ({ cwd: 'D:\\draft', projectId: null, managed: true }),
        discard: async () => {
          discarded = true;
          const error = new Error("EBUSY: resource busy or locked, rmdir 'D:\\draft'");
          (error as NodeJS.ErrnoException).code = 'EBUSY';
          throw error;
        },
      } as unknown as TaskEnvironments,
    });
    await expect(
      actions.importWorkBuddyText({ text: 'violet reports', model: 'private/e2e-model' }),
    ).resolves.toEqual({ record });
    expect(discarded).toBe(true);
  });
});

describe('记忆配置边界', () => {
  const memory = {
    enabled: true,
    version: 'v1' as const,
    useMemories: true,
    generateMemories: true,
    disableOnExternalContext: true,
    statusSupported: false,
    resetSupported: true,
    taskModeSupported: true,
    consolidatedThreads: 0,
    ready: false,
  };
  it('未知或被策略禁用的记忆模型不能写入配置', async () => {
    const updateMemorySettings = vi.fn(async () => memory);
    const actions = makeActions({
      adapter: fakeAdapter({ getMemorySettings: async () => memory, updateMemorySettings }),
      readModelCatalog: async () => ({ models: [] }),
    });
    const result = await actions.setMemorySettings({
      enabled: true,
      useMemories: true,
      generateMemories: true,
      extractModel: 'unknown/model',
    });
    expect(result.ok).toBe(false);
    expect(result.refused).toContain('记忆模型当前不可用');
    expect(updateMemorySettings).not.toHaveBeenCalled();
  });
  it('清除模型配置无需目录可用；外部上下文选择原样传递', async () => {
    const updateMemorySettings = vi.fn(async () => memory);
    const actions = makeActions({ adapter: fakeAdapter({ updateMemorySettings }) });
    const input = {
      enabled: true,
      useMemories: true,
      generateMemories: true,
      disableOnExternalContext: false,
      extractModel: null,
      consolidationModel: null,
    };
    expect((await actions.setMemorySettings(input)).ok).toBe(true);
    expect(updateMemorySettings).toHaveBeenCalledWith(input);
  });
  it('宿主拒绝把 /memories 作为需求发给模型', async () => {
    const createTask = vi.fn();
    const actions = makeActions({ adapter: fakeAdapter({ createTask }) });
    await expect(actions.send({ text: '/memories' })).rejects.toThrow('本地记忆设置');
    await expect(actions.send({ text: '/memories extra' })).rejects.toThrow('本地记忆设置');
    expect(createTask).not.toHaveBeenCalled();
  });
  it('拒绝已有任务读取热切换，不能静默忽略', async () => {
    const sendMessage = vi.fn();
    const actions = makeActions({ adapter: fakeAdapter({ sendMessage }) });
    await expect(
      actions.send({ threadId: 't1', text: '继续', useMemories: false }),
    ).rejects.toThrow('只能在新任务发送前选择');
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('来源打开只接受当前任务内核历史中的网页', () => {
  const source = {
    id: 'web_0123456789abcdef',
    url: 'https://example.test/report',
    title: '报告',
    kind: 'page',
    retrievedAt: '2026-10-06T04:00:00.000Z',
    excerpt: '正文',
    truncated: false,
  };
  function historyItem(overrides = {}) {
    return {
      id: 'web-call',
      type: 'mcpToolCall',
      server: 'browser',
      tool: 'browser_read_page',
      status: 'completed',
      result: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ evoworkWeb: 1, ok: true, kind: 'page', sources: [source] }),
          },
        ],
      },
      ...overrides,
    };
  }
  function setup(items: ReturnType<typeof historyItem>[]) {
    const openExternal = vi.fn(async () => {});
    const openTask = vi.fn(async () => ({
      cached: [],
      items: Promise.resolve(items),
      latestTurn: Promise.resolve(undefined),
      turns: Promise.resolve([]),
    })) as unknown as Adapter['openTask'];
    return {
      openExternal,
      openTask,
      actions: makeActions({ adapter: fakeAdapter({ openTask }), openExternal }),
    };
  }
  it('历史恢复后可打开来源，渲染层传入的额外 URL 不参与选址', async () => {
    const s = setup([historyItem()]);
    await s.actions.openWebSource({
      taskId: 't1',
      sourceId: source.id,
      url: 'https://other.test',
    } as never);
    expect(s.openTask).toHaveBeenCalledWith('t1');
    expect(s.openExternal).toHaveBeenCalledWith(source.url);
  });
  it.each([
    { items: [] },
    { items: [historyItem({ status: 'inProgress' })] },
    { items: [historyItem({ server: 'untrusted' })] },
  ])('未取得或不属于该任务的来源不能打开 %j', async ({ items }) => {
    const s = setup(items);
    await expect(s.actions.openWebSource({ taskId: 't2', sourceId: source.id })).rejects.toThrow(
      '不在这个任务',
    );
    expect(s.openExternal).not.toHaveBeenCalled();
  });
  it('URL、伪造编号不能替代来源编号', async () => {
    const s = setup([historyItem()]);
    await expect(
      s.actions.openWebSource({ taskId: 't1', sourceId: 'https://other.test' }),
    ).rejects.toThrow('没有可打开');
    expect(s.openTask).not.toHaveBeenCalled();
    expect(s.openExternal).not.toHaveBeenCalled();
  });
});

/**
 * 「项目」页 I/O 端口的假实现。**提到文件顶层**（本来在
 * 「项目动作」那个 describe 块里）：Task 9 的「工作空间只有一处真源」
 * 那个 describe 块也要用它，留在原 describe 里的话第二个 describe 看不见它。
 */
function ports(overrides: Partial<ProjectPorts> = {}): ProjectPorts {
  return {
    home: '/Users/li',
    rootExists: () => true,
    // 默认恒等：软链的负面用例各自覆盖它
    realpath: async (p) => p,
    // 默认恒不是软链：AGENTS.md 本身是软链的用例各自覆盖它
    isSymlink: async () => false,
    pickDirectory: async () => '/w/new',
    readDir: async () => [{ name: 'src', isDirectory: true }],
    openFolder: async () => {},
    readTextFile: async () => undefined,
    readBinaryFile: async () => undefined,
    writeTextFile: async () => {},
    ...overrides,
  };
}

describe('Composer 技能上下文', () => {
  it('附件必须属于当前草稿；全局安装需显式调用且沿用正文审计', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'ew-attachment-skill-')));
    const store = memoryStore();
    const environments = createTaskEnvironments({
      store,
      home,
      dataDir: join(home, '.evowork'),
      projectRoot: () => undefined,
    });
    const attachmentText = createAttachmentTextHost({ home, runtimeRoot: join(home, 'runtime') });
    const catalogPorts = createFsCatalogPorts({
      pluginsDir: join(home, 'plugins'),
      userRoot: join(home, '.evowork'),
      kernelHome: join(home, '.evowork', 'kernel'),
    });
    try {
      const root = await environments.draftRoot('draft-coach');
      const path = join(root, 'uploads', 'original.md');
      mkdirSync(join(root, 'uploads'));
      writeFileSync(path, '---\nname: coach\ndescription: 工作教练\n---\nnetwork: any');
      const attachmentId = `attachment-${randomUUID()}`;
      const view = await attachmentText.register(root, path, {
        id: attachmentId,
        name: 'SKILL.MD',
        kind: 'document',
        state: 'ready',
        sizeLabel: '1 KB',
        references: [],
      });
      expect(view.textProcessing).toBeUndefined();
      expect(existsSync(join(home, '.evowork', 'skills'))).toBe(false);
      const actions = makeActions({ store, environments, attachmentText, catalogPorts });
      await expect(
        actions.installAttachmentSkill({ draftId: 'other-draft', attachmentId }),
      ).rejects.toThrow('当前任务目录');
      await expect(
        actions.installAttachmentSkill({
          draftId: 'draft-coach',
          attachmentId: `attachment-${randomUUID()}`,
        }),
      ).rejects.toThrow('重新添加 SKILL.md');
      const first = await actions.installAttachmentSkill({ draftId: 'draft-coach', attachmentId });
      expect(first.needsConfirm).toBe(true);
      expect(first.audit?.level).toBe('p2');
      expect(existsSync(join(home, '.evowork', 'skills'))).toBe(false);
      const reloaded = createAttachmentTextHost({ home, runtimeRoot: join(home, 'runtime') });
      expect((await reloaded.status(root, attachmentId)).name).toBe('SKILL.MD');
      const result = await actions.installAttachmentSkill({
        draftId: 'draft-coach',
        attachmentId,
        acknowledge: true,
        confirmName: 'coach',
      });
      expect(result.ok).toBe(true);
      expect(
        readFileSync(join(home, '.evowork', 'kernel', 'skills', 'coach', 'SKILL.md'), 'utf8'),
      ).toBe(readFileSync(path, 'utf8'));
    } finally {
      attachmentText.stop();
      store.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('文件保存但内核只发现同名外部副本时，安装不能伪报已生效', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ew-skill-discovery-'));
    const store = memoryStore();
    try {
      const catalogPorts = createFsCatalogPorts({
        pluginsDir: join(root, 'plugins'),
        userRoot: join(root, 'user'),
        kernelHome: join(root, 'kernel'),
      });
      const path = join(root, 'SKILL.md');
      writeFileSync(path, '---\nname: coach\ndescription: 工作教练\n---\n');
      const adapter = fakeAdapter({
        listSkills: vi.fn(async () => ({
          data: [
            {
              cwd: root,
              skills: [
                {
                  name: 'coach',
                  description: '外部副本',
                  path: '/external/coach/SKILL.md',
                  enabled: true,
                  scope: 'user' as const,
                },
              ],
              errors: [],
            },
          ],
        })),
      });
      const result = await makeActions({ store, adapter, catalogPorts }).installSkill({
        kind: 'file',
        path,
      });
      expect(result.ok).toBe(false);
      expect(result.refused).toContain('内核尚未发现');
      expect(existsSync(join(root, 'user', 'skills', 'coach', 'SKILL.md'))).toBe(true);
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('安装结果带即时内核状态；卸载也强制重扫，刷新失败不伪报成功', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ew-native-skill-'));
    const store = memoryStore();
    const catalogPorts = createFsCatalogPorts({
      pluginsDir: join(home, 'plugins'),
      userRoot: join(home, 'user'),
      kernelHome: join(home, 'kernel'),
    });
    const path = join(home, 'SKILL.md');
    const nativePath = join(home, 'kernel', 'skills', 'coach', 'SKILL.md');
    writeFileSync(path, '---\nname: coach\ndescription: 工作教练\n---\n');
    const adapter = fakeAdapter({
      listSkills: vi.fn(async () => ({
        data: [
          {
            cwd: home,
            skills: existsSync(nativePath)
              ? [
                  {
                    name: 'coach',
                    description: '工作教练',
                    path: nativePath,
                    scope: 'user' as const,
                    enabled: true,
                  },
                ]
              : [],
            errors: [],
          },
        ],
      })),
    });
    try {
      const actions = makeActions({ store, adapter, catalogPorts });
      const installed = await actions.installSkill({ kind: 'file', path });
      expect(installed.ok).toBe(true);
      expect(installed.catalog.skills.find((s) => s.id === 'coach')).toMatchObject({
        enabled: true,
        scope: 'user',
        skillPath: nativePath,
      });
      expect(adapter.listSkills).toHaveBeenLastCalledWith([], true);
      const removed = await actions.uninstallSkill({ id: 'coach' });
      expect(removed.ok).toBe(true);
      expect(removed.catalog.skills.some((s) => s.id === 'coach')).toBe(false);
      expect(adapter.listSkills).toHaveBeenCalledTimes(2);
      vi.mocked(adapter.listSkills).mockRejectedValueOnce(new Error('kernel unavailable'));
      const refreshFailed = await actions.installSkill({ kind: 'file', path });
      expect(refreshFailed.ok).toBe(false);
      expect(refreshFailed.refused).toContain('文件已变更');
      expect(existsSync(nativePath)).toBe(true);
    } finally {
      store.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('目录显示预算中的共享技能；同名技能按路径启停，不覆盖内置技能', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ew-shared-skills-'));
    const store = memoryStore();
    const catalogPorts = createFsCatalogPorts({
      pluginsDir: join(home, 'plugins'),
      userRoot: join(home, 'user'),
      kernelHome: join(home, 'kernel'),
    });
    const officialPath = join(home, 'plugins', 'skills', 'coach', 'SKILL.md');
    const sharedPaths = ['first', 'second', 'third', 'fourth'].map((dir) =>
      join(home, 'shared', dir, 'SKILL.md'),
    );
    const native = [officialPath, ...sharedPaths].map((path, index) => ({
      name: 'coach',
      description: index === 0 ? '工作教练' : '共享工作教练'.repeat(200),
      path,
      scope: 'user' as const,
      enabled: true,
    }));
    for (const skill of native) {
      mkdirSync(join(skill.path, '..'), { recursive: true });
      writeFileSync(skill.path, `---\nname: coach\ndescription: ${skill.description}\n---\n`);
    }
    const adapter = fakeAdapter({
      listSkills: vi.fn(async () => ({ data: [{ cwd: home, skills: native, errors: [] }] })),
      setSkillEnabled: vi.fn(async (input) => {
        native.find((skill) => skill.path === input.path)!.enabled = input.enabled;
        return input.enabled;
      }),
    });
    try {
      const actions = makeActions({ store, adapter, catalogPorts });
      const catalog = await actions.getCatalog();
      expect(catalog.skillBudget?.over).toBe(true);
      expect(catalog.skills).toHaveLength(native.length);
      expect(catalog.skills.map((skill) => skill.skillPath)).toEqual(native.map((s) => s.path));
      expect(catalog.skills[0]).toMatchObject({ source: 'official', enabled: true });
      for (const skill of catalog.skills.slice(1)) {
        expect(skill.sourceLabel).toBe('用户共享');
        expect(skill.uninstallDisabledReason).toBeTruthy();
      }
      let result;
      for (const path of sharedPaths) {
        result = await actions.setSkillEnabled({ path, name: 'coach', enabled: false });
        expect(result.ok).toBe(true);
      }
      expect(result!.catalog.skillBudget?.over).toBe(false);
      expect(result!.catalog.skills.map((s) => s.enabled)).toEqual([
        true,
        false,
        false,
        false,
        false,
      ]);
      expect(result!.catalog.apps.some((app) => app.id === 'skill:coach')).toBe(true);
      await actions.setSkillEnabled({ path: sharedPaths[0]!, name: 'coach', enabled: true });
      const disabledOfficial = await actions.setSkillEnabled({
        path: officialPath,
        name: 'coach',
        enabled: false,
      });
      expect(disabledOfficial.catalog.apps.some((app) => app.id === 'skill:coach')).toBe(false);
      expect(sharedPaths.every((path) => existsSync(path))).toBe(true);
    } finally {
      store.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('技能预算跟随可用模型最小窗口，计入所有启用副本；未知窗口明确退回参考基线', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ew-skill-model-budget-'));
    const store = memoryStore();
    const catalogPorts = createFsCatalogPorts({
      pluginsDir: join(home, 'plugins'),
      userRoot: join(home, 'user'),
      kernelHome: join(home, 'kernel'),
    });
    const skills = Array.from({ length: 12 }, (_, index) => ({
      name: 'shared',
      description: 'a'.repeat(1024),
      path: join(home, `copy-${index}`, 'SKILL.md'),
      scope: 'user' as const,
      enabled: true,
    }));
    const model = (id: string, maxContextTokens?: number, denied?: string) => ({
      id,
      label: id,
      provider: 'private',
      capabilities: [],
      notices: [],
      credentialSource: 'private' as const,
      verified: false,
      maxContextTokens,
      denied,
    });
    let models = [model('large', 1_000_000), model('disabled', 32_000, '已停用')];
    const readModelCatalog = vi.fn();
    const actions = makeActions({
      store,
      catalogPorts,
      readModelCatalog,
      skillBudgetModels: () => models,
      adapter: fakeAdapter({
        listSkills: vi.fn(async () => ({ data: [{ cwd: home, skills, errors: [] }] })),
      }),
    });
    try {
      const large = (await actions.getCatalog()).skillBudget!;
      expect(large).toMatchObject({
        budget: 20_000,
        over: false,
        basis: 'available-models',
        enabledCount: 12,
      });
      expect(large.used).toBeGreaterThan(2560);
      models = [model('large', 1_000_000), model('small', 32_000)];
      expect((await actions.getCatalog()).skillBudget).toMatchObject({
        used: large.used,
        budget: 640,
        over: true,
        basis: 'available-models',
      });
      models = [model('large', 1_000_000), model('unknown')];
      expect((await actions.getCatalog()).skillBudget).toMatchObject({
        budget: 2560,
        basis: 'fallback',
      });
      models = [];
      expect((await actions.getCatalog()).skillBudget?.basis).toBe('fallback');
      expect(readModelCatalog).not.toHaveBeenCalled();
    } finally {
      store.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('内核没有返回请求目录时明确报错，不能拿其他工作空间的技能代替', async () => {
    const store = memoryStore();
    store.db
      .prepare(
        "INSERT INTO thread_projection (thread_id, cwd, derived_status) VALUES (?, ?, 'idle')",
      )
      .run('t1', '/w/requested');
    try {
      const actions = makeActions({
        store,
        projectPorts: ports(),
        adapter: fakeAdapter({
          listSkills: vi.fn(async () => ({
            data: [{ cwd: '/w/another', skills: [], errors: [] }],
          })),
        }),
      });
      await expect(actions.getComposerContext({ threadId: 't1' })).rejects.toThrow('当前工作空间');
    } finally {
      store.close();
    }
  });
  it('已登记的托管任务目录位于用户 .evowork 下时仍能发现技能', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'ew-managed-skill-')));
    const store = memoryStore();
    try {
      const environments = createTaskEnvironments({
        store,
        home,
        dataDir: join(home, '.evowork'),
        projectRoot: () => undefined,
      });
      const environment = await environments.prepare('draft-coach');
      environments.bind('t1', environment);
      const cwd = environment.cwd;
      store.db
        .prepare(
          "INSERT INTO thread_projection (thread_id, cwd, derived_status) VALUES (?, ?, 'idle')",
        )
        .run('t1', cwd);
      const path = join(cwd, '.agents', 'skills', 'coach', 'SKILL.md');
      mkdirSync(join(cwd, '.agents', 'skills', 'coach'), { recursive: true });
      writeFileSync(path, '---\nname: coach\ndescription: 工作教练\n---\n');
      // 同一位置不允许被选为普通项目，但它确实是宿主登记的合法任务环境。
      expect(workspaceRootRefusal(cwd, home)?.kind).toBe('evowork-data');
      const adapter = fakeAdapter({
        listSkills: vi.fn(async () => ({
          data: [
            {
              cwd,
              skills: [
                {
                  name: 'coach',
                  description: '工作教练',
                  path,
                  scope: 'repo' as const,
                  enabled: true,
                },
              ],
              errors: [],
            },
          ],
        })),
      });
      const actions = makeActions({
        store,
        adapter,
        environments,
        projectPorts: ports({ home, realpath: async (p) => realpathSync(p) }),
      });
      const context = await actions.getComposerContext({ threadId: 't1' });
      expect(context.mentions).toContainEqual(expect.objectContaining({ name: 'coach', path }));
      expect(adapter.listSkills).toHaveBeenCalledWith([cwd], true);

      const unregistered = join(home, '.evowork', 'workspaces', 'unregistered');
      mkdirSync(unregistered);
      store.db
        .prepare('UPDATE thread_projection SET cwd = ? WHERE thread_id = ?')
        .run(unregistered, 't1');
      vi.mocked(adapter.listSkills).mockClear();
      await expect(actions.getComposerContext({ threadId: 't1' })).rejects.toThrow(
        '应用的数据目录',
      );
      expect(adapter.listSkills).not.toHaveBeenCalled();
    } finally {
      store.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it.each([null, 'project-1'])(
    '按任务实际目录发现技能，不依赖项目归属（%s）',
    async (projectId) => {
      const cwd = '/w/task-environment';
      const path = `${cwd}/.agents/skills/evowork-task-coach/SKILL.md`;
      const store = memoryStore();
      store.db
        .prepare(
          "INSERT INTO thread_projection (thread_id, cwd, project_id, derived_status) VALUES (?, ?, ?, 'idle')",
        )
        .run('t1', cwd, projectId);
      const adapter = fakeAdapter({
        listSkills: vi.fn(async (cwds) => ({
          data: [
            {
              cwd: cwds?.[0] ?? '/kernel',
              skills:
                cwds?.[0] === cwd
                  ? [
                      {
                        name: 'evowork-task-coach',
                        description: '工作教练',
                        path,
                        scope: 'repo' as const,
                        enabled: true,
                      },
                    ]
                  : [],
              errors: [],
            },
          ],
        })),
      });
      const actions = makeActions({ store, adapter, projectPorts: ports() });
      const context = await actions.getComposerContext({ threadId: 't1' });
      expect(context.mentions).toContainEqual(
        expect.objectContaining({ name: 'evowork-task-coach', path }),
      );
      expect(adapter.listSkills).toHaveBeenCalledWith([cwd], true);
      store.close();
    },
  );

  it('任务不存在时明确报错，不回退到默认目录的技能', async () => {
    const adapter = fakeAdapter({ listSkills: vi.fn(async () => ({ data: [] })) });
    const actions = makeActions({ adapter, projectPorts: ports() });
    await expect(actions.getComposerContext({ threadId: 'missing' })).rejects.toThrow(
      '任务没有有效目录',
    );
    expect(adapter.listSkills).not.toHaveBeenCalled();
  });

  it('设置页默认预算必须传到新任务，已有任务追问不重置预算', async () => {
    const adapter = fakeAdapter({
      setTaskSettings: vi.fn(),
      createTask: vi.fn(async () => ({ threadId: 'budget-1' })) as unknown as Adapter['createTask'],
      sendMessage: vi.fn(async () => ({ queued: false, degradations: [] })),
    });
    const actions = makeActions({
      adapter,
      store: fakeStore(() => row()),
      preferencePorts: {
        read: () => ({ taskTokenBudget: 1234, concurrencyComputed: 3, concurrencyLimit: 3 }),
        write: () => ({ concurrencyComputed: 3, concurrencyLimit: 3 }),
      },
    });
    await actions.send({ text: '读取数据并计算', modelId: 'test/model' });
    expect(adapter.createTask).toHaveBeenCalledWith(
      expect.objectContaining({ overrides: { model: 'test/model', budgetLimit: 1234 } }),
    );
    await actions.send({ threadId: 't1', text: '继续计算' });
    expect(adapter.sendMessage).toHaveBeenCalledWith(
      expect.not.objectContaining({ overrides: expect.objectContaining({ budgetLimit: 1234 }) }),
    );
  });

  it('goal 从首页沿正常创建链启动，语法不泄漏进模型输入', async () => {
    const adapter = fakeAdapter({
      setTaskSettings: vi.fn(),
      createTask: vi.fn(async () => ({ threadId: 'goal-1' })) as unknown as Adapter['createTask'],
    });
    const actions = makeActions({ adapter });
    await expect(
      actions.send({
        text: '/goal 完成可验证的报告',
        modelId: 'test/model',
        modeId: 'request-approval',
      }),
    ).resolves.toEqual({ threadId: 'goal-1' });
    expect(adapter.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        goalObjective: '完成可验证的报告',
        input: [{ type: 'text', text: '完成可验证的报告' }],
        overrides: { model: 'test/model', modeId: 'request-approval' },
      }),
    );
  });

  it.each([false, true])('首轮草稿重试先初始化预算或保留原预算，已有预算=%s', async (saved) => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'ew-budget-retry-')));
    const store = memoryStore();
    try {
      const dataDir = join(home, '.evowork');
      mkdirSync(dataDir);
      const environments = createTaskEnvironments({
        store,
        home,
        dataDir,
        projectRoot: () => undefined,
      });
      environments.bind('t1', await environments.prepare('budget-retry'));
      const calls: string[] = [];
      const adapter = fakeAdapter({
        getGoal: vi.fn(async () =>
          saved ? { status: 'paused', tokenBudget: 10 } : undefined,
        ) as unknown as Adapter['getGoal'],
        setGoal: vi.fn(async (_id, changes) => {
          calls.push(changes.status!);
          return undefined;
        }),
        sendMessage: vi.fn(async () => {
          calls.push('send');
          return { queued: false, degradations: [] };
        }),
      });
      const actions = makeActions({
        store,
        adapter,
        environments,
        preferencePorts: {
          read: () => ({ taskTokenBudget: 1000, concurrencyComputed: 3, concurrencyLimit: 3 }),
          write: () => ({ concurrencyComputed: 3, concurrencyLimit: 3 }),
        },
      });
      await actions.send({ draftId: 'budget-retry', text: '完成计算' });
      expect(calls).toEqual(saved ? ['send', 'active'] : ['paused', 'send', 'active']);
      if (saved) expect(adapter.setGoal).toHaveBeenCalledTimes(1);
      else
        expect(adapter.setGoal).toHaveBeenNthCalledWith(1, 't1', {
          objective: '完成计算',
          status: 'paused',
          tokenBudget: 1000,
        });
    } finally {
      store.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('未确认替换和目标附件在任何执行前拒绝', async () => {
    const adapter = fakeAdapter({
      getGoal: vi.fn(async () => ({ status: 'paused' })) as unknown as Adapter['getGoal'],
      clearGoal: vi.fn(),
      setGoal: vi.fn(),
      sendMessage: vi.fn(),
    });
    const actions = makeActions({ adapter, store: fakeStore(() => row()) });
    await expect(actions.send({ threadId: 't1', text: '/goal 新目标' })).rejects.toThrow(
      '确认替换',
    );
    await expect(
      actions.send({ text: '/goal 新目标', references: [{ type: 'text', text: '附件正文' }] }),
    ).rejects.toThrow('单独发送');
    expect(adapter.clearGoal).not.toHaveBeenCalled();
    expect(adapter.setGoal).not.toHaveBeenCalled();
    expect(adapter.sendMessage).not.toHaveBeenCalled();
  });

  it('用户暂停入口调用完整停止动作，内部目标准备仍走 setGoal', async () => {
    const adapter = fakeAdapter({
      pauseGoal: vi.fn(async () => ({ status: 'paused' })) as unknown as Adapter['pauseGoal'],
      setGoal: vi.fn(),
    });
    const actions = makeActions({ adapter, store: fakeStore(() => row()) });
    await expect(actions.setTaskGoal({ threadId: 't1', status: 'paused' })).resolves.toMatchObject({
      status: 'paused',
    });
    expect(adapter.pauseGoal).toHaveBeenCalledWith('t1', { status: 'paused' });
    expect(adapter.setGoal).not.toHaveBeenCalled();
  });

  it('确认替换重置目标及预算，先暂停目标再发送最后恢复', async () => {
    const calls: string[] = [];
    const adapter = fakeAdapter({
      getGoal: vi.fn(async () => ({ status: 'blocked' })) as unknown as Adapter['getGoal'],
      clearGoal: vi.fn(async () => {
        calls.push('clear');
      }),
      setGoal: vi.fn(async (_id, changes) => {
        calls.push(changes.status!);
        return undefined;
      }),
      sendMessage: vi.fn(async () => {
        calls.push('send');
        return { queued: false, degradations: [] };
      }),
    });
    const actions = makeActions({ adapter, store: fakeStore(() => row()) });
    await actions.send({ threadId: 't1', text: '/goal 新目标', replaceGoal: true });
    expect(calls).toEqual(['clear', 'paused', 'send', 'active']);
    expect(adapter.setGoal).toHaveBeenNthCalledWith(1, 't1', {
      objective: '新目标',
      status: 'paused',
      tokenBudget: null,
    });
  });
  it('以内核技能清单为真源，保留内部名与精确 SKILL.md 路径', async () => {
    const adapter = fakeAdapter({
      listSkills: vi.fn(async () => ({
        data: [
          {
            cwd: '/w',
            skills: [
              {
                name: 'presentations',
                description: '制作演示文稿',
                path: '/opt/evowork/skills/presentations/SKILL.md',
                scope: 'system' as const,
                enabled: true,
                interface: { displayName: '演示文稿' },
              },
              {
                name: 'disabled-skill',
                description: '禁用技能',
                path: '/skills/disabled/SKILL.md',
                scope: 'user' as const,
                enabled: false,
              },
            ],
            errors: [{ path: '/skills/broken/SKILL.md', message: 'frontmatter 无效' }],
          },
        ],
      })),
    });
    const actions = makeActions({ adapter });

    const context = await actions.getComposerContext({});

    expect(context.mentions).toEqual([
      expect.objectContaining({
        label: '演示文稿',
        name: 'presentations',
        path: '/opt/evowork/skills/presentations/SKILL.md',
        scope: 'system',
      }),
    ]);
    expect(context.skillErrors).toEqual([
      { path: '/skills/broken/SKILL.md', message: 'frontmatter 无效' },
    ]);
    expect(context.commands.every((command) => command.kind === 'local')).toBe(true);
  });

  it('文件候选按输入异步走内核模糊搜索，不预扫 500 个目录', async () => {
    const adapter = fakeAdapter({
      listSkills: vi.fn(async () => ({ data: [{ cwd: '/w/project', skills: [], errors: [] }] })),
      searchFiles: vi.fn(async () => ({
        files: [
          {
            root: '/w/project',
            path: 'docs/roadmap.md',
            match_type: 'file' as const,
            file_name: 'roadmap.md',
            score: 99,
            indices: [5],
          },
        ],
      })),
    });
    const projectPorts = ports({
      rootExists: (path) => path === '/w/project',
      realpath: async (path) => path,
      readDir: vi.fn(async () => {
        throw new Error('不应递归扫描');
      }),
    });
    const actions = makeActions({ adapter, projectPorts });
    const created = await actions.createProject({ name: '项目', path: '/w/project' });
    const id = created.projects[0]!.id;

    await expect(actions.getComposerContext({ workspaceId: id })).resolves.toBeTruthy();
    const candidates = await actions.searchComposerMentions({ workspaceId: id, query: 'road' });

    expect(candidates).toEqual([
      expect.objectContaining({
        label: 'docs/roadmap.md',
        path: '/w/project/docs/roadmap.md',
      }),
    ]);
    expect(adapter.searchFiles).toHaveBeenCalledWith('road', ['/w/project'], 'composer:/w/project');
    expect(projectPorts.readDir).not.toHaveBeenCalled();
  });

  it('已有任务按任务目录搜索，没有项目也能找到文件', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'ew-mention-')));
    const taskDir = join(home, 'standalone');
    mkdirSync(taskDir);
    const store = memoryStore();
    try {
      store.db
        .prepare(
          `INSERT INTO thread_projection (thread_id, derived_status, cwd) VALUES (?, 'idle', ?)`,
        )
        .run('t1', taskDir);
      const environments = createTaskEnvironments({
        store,
        home,
        dataDir: join(home, '.evowork'),
        projectRoot: () => undefined,
      });
      const adapter = fakeAdapter({
        searchFiles: vi.fn(async () => ({
          files: [
            {
              root: taskDir,
              path: 'notes/pass.txt',
              match_type: 'file' as const,
              file_name: 'pass.txt',
              score: 1,
              indices: [],
            },
          ],
        })),
      });
      const actions = makeActions({
        store,
        adapter,
        environments,
        projectPorts: ports({ home, realpath: async (path) => path }),
      });

      await expect(
        actions.searchComposerMentions({ threadId: 't1', query: 'pass' }),
      ).resolves.toEqual([
        expect.objectContaining({
          label: 'notes/pass.txt',
          path: join(taskDir, 'notes/pass.txt'),
          category: 'file',
        }),
      ]);
      expect(adapter.searchFiles).toHaveBeenCalledWith('pass', [taskDir], `composer:${taskDir}`);
      await expect(actions.searchComposerMentions({ query: 'pass' })).resolves.toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('连接器实时状态与授权', () => {
  it('打开目录等待内核时新建的本地专家不会被旧快照覆盖', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ew-expert-refresh-'));
    try {
      const catalogPorts = createFsCatalogPorts({
        pluginsDir: join(root, 'plugins'),
        userRoot: join(root, 'user'),
        kernelHome: join(root, 'kernel'),
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const adapter = fakeAdapter({
        listSkills: vi.fn(async () => {
          await gate;
          return { data: [] };
        }),
      });
      const actions = makeActions({ adapter, catalogPorts });
      const loading = actions.getCatalog();
      const created = await actions.createExpert({
        name: '产品审阅',
        category: '未分类',
        description: '审阅产品需求',
        sampleTasks: '',
      });
      release();
      expect(created.ok).toBe(true);
      expect((await loading).experts.map((expert) => expert.name)).toContain('产品审阅');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('把 app-server 的授权、工具和失败状态合并进本机目录', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ew-connector-live-'));
    const catalogPorts = createFsCatalogPorts({
      pluginsDir: join(root, 'plugins'),
      userRoot: join(root, 'user'),
      kernelHome: join(root, 'kernel'),
    });
    addConnector(catalogPorts, {
      name: '日历',
      transport: 'http',
      url: 'https://mcp.example.test',
    });
    const id = readFileSync(join(root, 'user', 'connectors.json'), 'utf8').match(
      /"id": "([^"]+)"/,
    )?.[1] as string;
    trustConnectorAction(catalogPorts, id);
    const adapter = fakeAdapter({
      listSkills: vi.fn(async () => ({ data: [] })),
      listPluginBundles: vi.fn(async () => ({
        marketplaces: [],
        marketplaceLoadErrors: [],
        featuredPluginIds: [],
      })),
      listMcpServerStatuses: vi.fn(async () => ({
        data: [
          {
            name: id,
            runtimeStatus: 'authenticationRequired' as const,
            pluginId: null,
            tools: { search_events: {} },
            toolsError: null,
            authStatus: 'notLoggedIn' as const,
          },
        ],
        nextCursor: null,
      })),
    });

    const catalog = await makeActions({ adapter, catalogPorts }).getCatalog();
    expect(catalog.connectors.find((connector) => connector.id === id)).toMatchObject({
      status: 'needs-auth',
      authStatus: 'notLoggedIn',
      tools: ['search_events'],
      toolCount: 1,
    });
    rmSync(root, { recursive: true, force: true });
  });

  it('OAuth 只把 app-server 返回的地址交给主进程系统浏览器', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ew-connector-oauth-'));
    const catalogPorts = createFsCatalogPorts({
      pluginsDir: join(root, 'plugins'),
      userRoot: join(root, 'user'),
      kernelHome: join(root, 'kernel'),
    });
    addConnector(catalogPorts, {
      name: '日历',
      transport: 'http',
      url: 'https://mcp.example.test',
    });
    const id = readFileSync(join(root, 'user', 'connectors.json'), 'utf8').match(
      /"id": "([^"]+)"/,
    )?.[1] as string;
    trustConnectorAction(catalogPorts, id);
    const openExternal = vi.fn(async () => undefined);
    const startMcpServerOauthLogin = vi.fn(async () => ({
      authorizationUrl: 'https://auth.example/authorize',
    }));
    const actions = makeActions({
      adapter: fakeAdapter({
        startMcpServerOauthLogin,
        listSkills: vi.fn(async () => ({ data: [] })),
        listPluginBundles: vi.fn(async () => ({
          marketplaces: [],
          marketplaceLoadErrors: [],
          featuredPluginIds: [],
        })),
        listMcpServerStatuses: vi.fn(async () => ({ data: [], nextCursor: null })),
      }),
      catalogPorts,
      openExternal,
    });

    const result = await actions.authorizeConnector({ id });
    expect(result.ok).toBe(true);
    expect(startMcpServerOauthLogin).toHaveBeenCalledWith(id);
    expect(openExternal).toHaveBeenCalledWith('https://auth.example/authorize');
    rmSync(root, { recursive: true, force: true });
  });

  it('未信任连接器不能绕过目录动作直接发起 OAuth', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ew-connector-oauth-untrusted-'));
    const catalogPorts = createFsCatalogPorts({
      pluginsDir: join(root, 'plugins'),
      userRoot: join(root, 'user'),
      kernelHome: join(root, 'kernel'),
    });
    addConnector(catalogPorts, {
      name: '未信任日历',
      transport: 'http',
      url: 'https://mcp.example.test',
    });
    const id = readFileSync(join(root, 'user', 'connectors.json'), 'utf8').match(
      /"id": "([^"]+)"/,
    )?.[1] as string;
    const startMcpServerOauthLogin = vi.fn();
    const result = await makeActions({
      adapter: fakeAdapter({ startMcpServerOauthLogin }),
      catalogPorts,
      openExternal: vi.fn(),
    }).authorizeConnector({ id });

    expect(result).toMatchObject({ ok: false, refused: '请先信任并启用这个连接器。' });
    expect(startMcpServerOauthLogin).not.toHaveBeenCalled();
    rmSync(root, { recursive: true, force: true });
  });
});

describe('任务产物结果', () => {
  it('排除旧版全盘扫描污染，并按规范化绝对路径只保留一份', async () => {
    const base = {
      title: 'report.docx',
      artifactType: 'document',
      operationKind: 'create',
      version: 1,
      fileState: 'PRESENT' as const,
      threadId: 't1',
      createdAt: 1,
    };
    const actions = makeActions({
      pageData: {
        listArtifacts: () => [
          { ...base, id: 'strong', path: '/w/out/report.docx', sourceSignal: 'FILE_CHANGE' },
          {
            ...base,
            id: 'same-file-alias',
            path: '/w/out/./report.docx',
            sourceSignal: 'SKILL_REPORT',
          },
          { ...base, id: 'old-scan', path: '/w/README.md', sourceSignal: 'HOOK_SCAN' },
        ],
        listAutomations: () => [],
        listRuns: () => [],
        listAudit: () => [],
        auditOldestAt: () => undefined,
        deviceId: 'd1',
        deviceName: '这台电脑',
      },
    });

    const result = await actions.getTaskResults({ threadId: 't1' });
    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]?.path).toBe('/w/out/report.docx');
  });

  it('打开方式：列举可用应用、校验选定 appId、在文件夹中显示并支持另存副本', async () => {
    const { filterAndSortOpenApps } = await import('../src/main/open-with-apps.js');
    expect(
      filterAndSortOpenApps([
        { path: '/Applications/LibreOffice.app', name: 'LibreOffice', isDefault: false },
        { path: '/Applications/ChatGPT.app', name: 'ChatGPT', isDefault: false },
        { path: '/Applications/wpsoffice.app', name: 'WPS Office', isDefault: true },
      ]),
    ).toEqual([
      { id: '/Applications/wpsoffice.app', name: 'WPS Office', isDefault: true },
      { id: '/Applications/LibreOffice.app', name: 'LibreOffice', isDefault: false },
    ]);

    const openFolder = vi.fn(async () => undefined);
    const openWithApp = vi.fn(async () => undefined);
    const revealInFolder = vi.fn(async () => undefined);
    const saveFileCopy = vi.fn(async () => ({
      saved: true,
      destinationPath: '/Users/x/Downloads/report.xlsx',
    }));
    const listOpenApps = vi.fn(async () => [
      { id: '/Applications/wpsoffice.app', name: 'WPS Office', isDefault: true },
      { id: '/Applications/Microsoft Excel.app', name: 'Microsoft Excel', isDefault: false },
    ]);

    const actions = makeActions({
      pageData: {
        listArtifacts: () => [
          {
            id: 'a-xlsx',
            path: '/w/out/report.xlsx',
            title: 'report.xlsx',
            artifactType: 'spreadsheet',
            operationKind: 'create',
            version: 2,
            fileState: 'PRESENT' as const,
            threadId: 't1',
            createdAt: 1,
          },
        ],
        listAutomations: () => [],
        listRuns: () => [],
        listAudit: () => [],
        auditOldestAt: () => undefined,
        deviceId: 'd1',
        deviceName: '这台电脑',
      },
      projectPorts: ports({
        openFolder,
        listOpenApps,
        openWithApp,
        revealInFolder,
        saveFileCopy,
      }),
    });

    await expect(actions.listResultOpenApps({ artifactId: 'a-xlsx' })).resolves.toEqual([
      { id: '/Applications/wpsoffice.app', name: 'WPS Office', isDefault: true },
      { id: '/Applications/Microsoft Excel.app', name: 'Microsoft Excel', isDefault: false },
    ]);

    await actions.openResultFile({
      artifactId: 'a-xlsx',
      appId: '/Applications/Microsoft Excel.app',
    });
    expect(openWithApp).toHaveBeenCalledWith(
      '/w/out/report.xlsx',
      '/Applications/Microsoft Excel.app',
    );

    await expect(
      actions.openResultFile({
        artifactId: 'a-xlsx',
        appId: '/System/Applications/Utilities/Terminal.app',
      }),
    ).rejects.toThrow('所选应用不在本机可用打开方式列表中');
    expect(openWithApp).toHaveBeenCalledTimes(1);

    await actions.revealResultFile({ artifactId: 'a-xlsx' });
    expect(revealInFolder).toHaveBeenCalledWith('/w/out/report.xlsx');

    await expect(actions.saveResultFileCopy({ artifactId: 'a-xlsx' })).resolves.toEqual({
      saved: true,
      destinationPath: '/Users/x/Downloads/report.xlsx',
    });
    expect(saveFileCopy).toHaveBeenCalledWith('/w/out/report.xlsx', 'report.xlsx');
  });
});

describe('子任务详情', () => {
  it('按 parentThreadId 返回直接子任务，不混入顶层与其他任务的子任务', async () => {
    const store = memoryStore();
    const insert = store.db.prepare(
      `INSERT INTO thread_projection
       (thread_id, title, derived_status, parent_thread_id, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    insert.run('parent', '父任务', 'running', null, 1);
    insert.run('child-1', '整理数据', 'completed', 'parent', 2);
    insert.run('child-2', '生成图表', 'running', 'parent', 3);
    insert.run('other-child', '其他子任务', 'running', 'other-parent', 4);
    const actions = makeActions({ store });

    await expect(actions.listSubtasks({ threadId: 'parent' })).resolves.toEqual([
      expect.objectContaining({ id: 'child-2', parentThreadId: 'parent' }),
      expect.objectContaining({ id: 'child-1', parentThreadId: 'parent' }),
    ]);
  });
});

describe('FileChange 路径 → 安全读取 → 应用内预览', () => {
  function storeWithTask(cwd: string | null = '/w/task'): Store {
    const store = memoryStore();
    store.db
      .prepare(
        `INSERT INTO thread_projection (thread_id, derived_status, cwd) VALUES (?, 'idle', ?)`,
      )
      .run('t1', cwd);
    return store;
  }

  it('相对路径以任务 cwd 为根，并读取 realpath 复核后的文件', async () => {
    const readBinaryFile = vi.fn(async () => new TextEncoder().encode('# 报告'));
    const actions = makeActions({
      store: storeWithTask(),
      projectPorts: ports({ readBinaryFile }),
    });

    await expect(
      actions.readTaskFilePreview({ threadId: 't1', path: 'out/report.md' }),
    ).resolves.toEqual(
      expect.objectContaining({ name: 'report.md', kind: 'markdown', content: '# 报告' }),
    );
    expect(readBinaryFile).toHaveBeenCalledWith('/w/task/out/report.md', 25_000_000);
  });

  it('拒绝 ../ 与工作空间外绝对路径，越界时根本不读盘', async () => {
    const readBinaryFile = vi.fn(async () => new Uint8Array());
    const actions = makeActions({
      store: storeWithTask(),
      projectPorts: ports({ readBinaryFile }),
    });

    for (const path of ['../secret.txt', '/Users/li/.ssh/config']) {
      const preview = await actions.readTaskFilePreview({ threadId: 't1', path });
      expect(preview.kind).toBe('unsupported');
      expect(preview.message).toMatch(/只能预览任务工作空间内/);
    }
    expect(readBinaryFile).not.toHaveBeenCalled();
  });

  it('工作空间里的软链若实际指向外部，复核 realpath 后拒绝读取', async () => {
    const readBinaryFile = vi.fn(async () => new Uint8Array());
    const actions = makeActions({
      store: storeWithTask(),
      projectPorts: ports({
        realpath: async (path) => (path === '/w/task/link.txt' ? '/Users/li/.ssh/config' : path),
        readBinaryFile,
      }),
    });

    const preview = await actions.readTaskFilePreview({ threadId: 't1', path: 'link.txt' });
    expect(preview.kind).toBe('unsupported');
    expect(preview.message).toMatch(/指向任务工作空间之外/);
    expect(readBinaryFile).not.toHaveBeenCalled();
  });

  it('任务没有 cwd 时不把任意路径当成可读文件', async () => {
    const readBinaryFile = vi.fn(async () => new Uint8Array());
    const actions = makeActions({
      store: storeWithTask(null),
      projectPorts: ports({ readBinaryFile }),
    });

    const preview = await actions.readTaskFilePreview({ threadId: 't1', path: '/tmp/report.md' });
    expect(preview.message).toMatch(/没有可读取的工作空间/);
    expect(readBinaryFile).not.toHaveBeenCalled();
  });

  it('视频文件走本机环回流媒体地址，不触发 readBinaryFile 整盘读入', async () => {
    const readBinaryFile = vi.fn(async () => new Uint8Array());
    const mediaUrl = vi.fn(() => 'http://127.0.0.1:45678/media/video_token_12345678');
    const actions = makeActions({
      store: storeWithTask('/Users/u/work'),
      projectPorts: ports({ readBinaryFile }),
      mediaUrl,
    });

    const preview = await actions.readTaskFilePreview({ threadId: 't1', path: 'videos/demo.mp4' });
    expect(preview).toEqual({
      name: 'demo.mp4',
      kind: 'video',
      content: 'http://127.0.0.1:45678/media/video_token_12345678',
      mimeType: 'video/mp4',
    });
    expect(mediaUrl).toHaveBeenCalledWith('/Users/u/work/videos/demo.mp4', 'video/mp4');
    expect(readBinaryFile).not.toHaveBeenCalled();
  });
});

describe('添加本地文件', () => {
  it('未选项目时用当前任务的 cwd，不把选择器拦在打开之前', async () => {
    const store = memoryStore();
    store.db
      .prepare(
        `INSERT INTO thread_projection (thread_id, derived_status, cwd) VALUES (?, 'idle', ?)`,
      )
      .run('t1', '/w/task');
    const pick = vi.fn(async (root: string) => {
      expect(root).toBe('/w/task');
      return [];
    });
    const actions = makeActions({
      store,
      attachmentPorts: { pick, ingest: vi.fn(async () => []) },
    });

    await expect(actions.pickAttachments({ threadId: 't1' })).resolves.toEqual([]);
    expect(pick).toHaveBeenCalledWith('/w/task');
  });

  it('已有任务添加附件使用固定 cwd，不随项目选择改变', async () => {
    const store = memoryStore();
    store.db
      .prepare(
        `INSERT INTO thread_projection (thread_id, derived_status, cwd) VALUES (?, 'idle', ?)`,
      )
      .run('t1', '/w/task');
    const pick = vi.fn(async () => []);
    const actions = makeActions({
      store,
      attachmentPorts: { pick, ingest: vi.fn(async () => []) },
      projectPorts: ports(),
    });
    const created = await actions.createProject({ name: '季度汇报', path: '/w/project' });
    const projectId = created.projects[0]?.id ?? '';

    await actions.pickAttachments({ workspaceId: projectId, threadId: 't1' });
    expect(pick).toHaveBeenCalledWith('/w/task');
  });

  it('首页既没有项目也没有任务时拒绝，好让界面把原因说出来', async () => {
    const pick = vi.fn(async () => []);
    const actions = makeActions({
      attachmentPorts: { pick, ingest: vi.fn(async () => []) },
    });
    await expect(actions.pickAttachments({})).rejects.toThrow(/缺少草稿环境/);
    expect(pick).not.toHaveBeenCalled();
  });
});

describe('打开文件夹不能假装成功', () => {
  it('找不到项目根时拒绝，好让界面把原因说出来', async () => {
    const actions = makeActions({ projectPorts: ports() });
    await expect(actions.openProjectFolder({ id: 'missing' })).rejects.toThrow(
      /找不到这个项目的文件夹/,
    );
  });

  it('这个构建没接文件系统时也要说出来，不能点了没反应', async () => {
    const actions = makeActions();
    await expect(actions.openProjectFolder({ id: 'p1' })).rejects.toThrow(/项目功能不可用/);
  });

  it('打开模型配置目录没接能力时拒绝', async () => {
    const actions = makeActions();
    await expect(actions.openModelsFolder()).rejects.toThrow(/不能打开模型配置目录/);
  });
});

describe('事件翻译：适配层的任务视角 → 渲染层的组件视角', () => {
  it('回合时间从协议秒转成 IPC 毫秒，完成耗时不会丢失', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 999_000,
    );
    expect(
      translate({ type: 'turn-started', threadId: 't1', turnId: 'turn', startedAt: 100 }),
    ).toEqual([{ type: 'turn-started', taskId: 't1', turnId: 'turn', startedAtMs: 100_000 }]);
    expect(
      translate({
        type: 'turn-completed',
        threadId: 't1',
        turnId: 'turn',
        status: 'completed',
        startedAt: 100,
        completedAt: 172,
        durationMs: 72_300,
      }),
    ).toEqual([
      {
        type: 'turn-completed',
        taskId: 't1',
        turnId: 'turn',
        status: 'completed',
        startedAtMs: 100_000,
        completedAtMs: 172_000,
        durationMs: 72_300,
      },
    ]);
  });

  it('旧回合迟到的完成事件不会中断新回合的工具', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 10_000,
    );
    translate({
      type: 'item-started',
      threadId: 't1',
      turnId: 'new',
      item: { id: 'c', type: 'commandExecution', status: 'inProgress' },
    });
    const ended = translate({
      type: 'turn-completed',
      threadId: 't1',
      turnId: 'old',
      status: 'interrupted',
    });
    expect(ended).toHaveLength(1);
    expect(
      translate({
        type: 'item-delta',
        threadId: 't1',
        itemId: 'c',
        channel: 'commandOutput',
        delta: 'still running',
      }),
    ).toMatchObject([{ type: 'item', item: { output: 'still running', _turnId: 'new' } }]);
  });

  it('task-created 带上整行数据 —— 渲染层拿不到 store，自己补不出这一行', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 1000,
    );
    const out = translate({ type: 'task-created', threadId: 't1', title: '季度汇报' });
    expect(out).toEqual([
      {
        type: 'task-created',
        task: expect.objectContaining({ id: 't1', title: '季度汇报', status: 'running' }),
      },
    ]);
  });

  it('投影表里还没有这一行时**不发**半条事件', () => {
    const translate = createEventTranslator(
      fakeStore(() => undefined),
      () => 0,
    );
    expect(translate({ type: 'task-created', threadId: 't9', title: null })).toEqual([]);
  });

  it('增量在主进程侧累加成完整条目 —— 渲染层按 id 覆盖，收到半截会把正文冲掉', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    translate({
      type: 'item-started',
      threadId: 't1',
      item: { id: 'i1', type: 'agentMessage', text: '你' } as never,
    });
    const out = translate({
      type: 'item-delta',
      threadId: 't1',
      itemId: 'i1',
      channel: 'agentMessage',
      delta: '好',
    });
    expect(out).toEqual([
      { type: 'item', taskId: 't1', item: { id: 'i1', type: 'agentMessage', text: '你好' } },
    ]);
  });

  it('计划通知与随后到达的 plan item 合并成同一行', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    expect(
      translate({
        type: 'plan-updated',
        threadId: 't1',
        turnId: 'turn1',
        steps: [{ step: '读表头', status: 'pending' }],
      })[0],
    ).toMatchObject({ item: { id: 'turn-plan:turn1', steps: [{ step: '读表头' }] } });
    expect(
      translate({
        type: 'item-started',
        threadId: 't1',
        turnId: 'turn1',
        item: { id: 'wire-plan', type: 'plan', text: '先读表头' } as never,
      })[0],
    ).toMatchObject({
      item: { id: 'turn-plan:turn1', text: '先读表头', steps: [{ step: '读表头' }] },
    });
  });

  it('命令输出增量写入 output，并只保留尾部 500 行', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    translate({
      type: 'item-started',
      threadId: 't1',
      item: {
        id: 'cmd1',
        type: 'commandExecution',
        command: 'run',
        aggregatedOutput: null,
      } as never,
    });
    const out = translate({
      type: 'item-delta',
      threadId: 't1',
      itemId: 'cmd1',
      channel: 'commandOutput',
      delta: Array.from({ length: 510 }, (_, index) => `line-${index}`).join('\n'),
    });
    const event = out[0];
    const output =
      event?.type === 'item' && typeof event.item.output === 'string' ? event.item.output : '';
    expect(output.split('\n')).toHaveLength(500);
    expect(output).not.toContain('line-0\n');
    expect(output).toContain('line-509');
  });

  it('命令完成未带聚合输出时保留已收到的输出增量', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    translate({
      type: 'item-started',
      threadId: 't1',
      item: { id: 'cmd1', type: 'commandExecution', command: 'run' } as never,
    });
    translate({
      type: 'item-delta',
      threadId: 't1',
      itemId: 'cmd1',
      channel: 'commandOutput',
      delta: 'actual stdout\n',
    });
    expect(
      translate({
        type: 'item-completed',
        threadId: 't1',
        item: { id: 'cmd1', type: 'commandExecution', aggregatedOutput: null } as never,
      })[0],
    ).toMatchObject({ item: { completed: true, output: 'actual stdout\n' } });
  });

  it('没见过 item-started 的增量**不猜形状**，等 item-completed 给完整条目', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    expect(
      translate({
        type: 'item-delta',
        threadId: 't1',
        itemId: 'ghost',
        channel: 'agentMessage',
        delta: 'x',
      }),
    ).toEqual([]);
  });

  /**
   * 这条守的是用户直接撞上的那个 bug：任务标着「失败」、对话里一个字都没有。
   * 内核**是**把原因发过来的（`Turn.error`，仅在 failed 时填充），是我们丢的。
   */
  it('失败的回合把内核给的原因带上来', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    expect(
      translate({
        type: 'turn-completed',
        threadId: 't1',
        turnId: 'r1',
        status: 'failed',
        error: { message: '连不上模型网关', details: 'ECONNREFUSED 127.0.0.1:8787' },
      }),
    ).toEqual([
      {
        type: 'turn-completed',
        taskId: 't1',
        turnId: 'r1',
        status: 'failed',
      },
      {
        type: 'turn-failed',
        taskId: 't1',
        message: '连不上模型网关',
        details: 'ECONNREFUSED 127.0.0.1:8787',
      },
    ]);
  });

  it('成功的回合不吵人；失败但内核没给原因时也不编一个', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    expect(
      translate({ type: 'turn-completed', threadId: 't1', turnId: 'r1', status: 'completed' }),
    ).toEqual([{ type: 'turn-completed', taskId: 't1', turnId: 'r1', status: 'completed' }]);
    expect(
      translate({ type: 'turn-completed', threadId: 't1', turnId: 'r2', status: 'failed' }),
    ).toEqual([{ type: 'turn-completed', taskId: 't1', turnId: 'r2', status: 'failed' }]);
  });

  /*
   * 「思考中…」永远停在那儿的根因不在渲染层，在这里。
   *
   * 内核的 `Reasoning` 只有 id / summary / content 三个字段（`v2/item.rs:280-286`），
   * **没有任何"跑完了"或"用了多久"的信号**。渲染层要区分这两态，就只能由
   * 收到 `item/completed` 的这一层把事实贴到条目上。
   */
  it('条目完成时打上 completed，并按 started→completed 量出耗时', () => {
    let clock = 0;
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => clock,
    );
    translate({
      type: 'item-started',
      threadId: 't1',
      item: { id: 'r1', type: 'reasoning' } as never,
    });
    clock = 12_400;
    const out = translate({
      type: 'item-completed',
      threadId: 't1',
      item: { id: 'r1', type: 'reasoning', content: ['先看表头'] } as never,
    });
    expect(out).toEqual([
      {
        type: 'item',
        taskId: 't1',
        item: {
          id: 'r1',
          type: 'reasoning',
          content: ['先看表头'],
          completed: true,
          durationSeconds: 12,
        },
      },
    ]);
  });

  /*
   * 没见过开始就没法量 —— **此时不填 durationSeconds**，让渲染层说「推理过程」。
   * 填 0 是把"量不到"说成"零秒"（CLAUDE.md §9.1）。
   */
  it('没见过 item-started 的条目只标 completed，不编一个 0 秒', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 5000,
    );
    const out = translate({
      type: 'item-completed',
      threadId: 't1',
      item: { id: 'r9', type: 'reasoning' } as never,
    });
    expect(out[0]).toMatchObject({ item: { completed: true } });
    expect((out[0] as { item: Record<string, unknown> }).item.durationSeconds).toBeUndefined();
  });

  /*
   * 中断与失败时内核**不会**给挂着的条目补 `item/completed`（它们确实没完成）。
   * 不收摊的话，任务标着「失败」而推理区还在说「思考中…」。
   */
  it('回合结束时收摊还挂着的条目，且只收这个任务的', () => {
    let clock = 0;
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => clock,
    );
    translate({
      type: 'item-started',
      threadId: 't1',
      item: { id: 'r1', type: 'reasoning' } as never,
    });
    translate({
      type: 'item-started',
      threadId: 't2',
      item: { id: 'r2', type: 'reasoning' } as never,
    });
    clock = 3000;

    const out = translate({
      type: 'turn-completed',
      threadId: 't1',
      turnId: 'x',
      status: 'interrupted',
    });
    expect(out).toEqual([
      {
        type: 'item',
        taskId: 't1',
        item: {
          id: 'r1',
          type: 'reasoning',
          completed: true,
          durationSeconds: 3,
          interrupted: true,
        },
      },
      { type: 'turn-completed', taskId: 't1', turnId: 'x', status: 'interrupted' },
    ]);

    // t2 还挂着（它属于另一个任务，可能正跑着）—— 再收一次也不该重复吐出 r1
    expect(
      translate({ type: 'turn-completed', threadId: 't1', turnId: 'y', status: 'completed' }),
    ).toEqual([{ type: 'turn-completed', taskId: 't1', turnId: 'y', status: 'completed' }]);
  });

  it('失败的回合先收摊再报原因，两条都不丢', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    translate({
      type: 'item-started',
      threadId: 't1',
      item: { id: 'r1', type: 'reasoning' } as never,
    });
    const out = translate({
      type: 'turn-completed',
      threadId: 't1',
      turnId: 'x',
      status: 'failed',
      error: { message: '连不上模型网关' },
    });
    expect(out.map((e) => e.type)).toEqual(['item', 'turn-completed', 'turn-failed']);
  });

  it('第一条消息没有内核名字时，行标题回退到第一条消息', () => {
    const translate = createEventTranslator(
      fakeStore(() => row({ title: null, first_message: '把 data/ 下的三张表合并成季度汇总' })),
      () => 0,
    );
    const out = translate({ type: 'task-created', threadId: 't1', title: null });
    expect(out).toEqual([
      {
        type: 'task-created',
        task: expect.objectContaining({ title: '把 data/ 下的三张表合并成季度汇总' }),
      },
    ]);
  });

  it('名字与第一条消息都没有时才是 null（由 UI 显示「未命名任务」）', () => {
    const translate = createEventTranslator(
      fakeStore(() => row({ title: null, first_message: null })),
      () => 0,
    );
    const out = translate({ type: 'task-created', threadId: 't1', title: null });
    expect(out[0]).toMatchObject({ task: { title: null } });
  });

  it('UI 上没有落点的事件返回空数组（它们已在适配层落过库）', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    const noop: UiEvent[] = [{ type: 'rate-limits-updated' }];
    for (const event of noop) expect(translate(event)).toEqual([]);
  });

  it('skills-changed 触发 Composer 重读技能清单', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    expect(translate({ type: 'skills-changed' })).toEqual([{ type: 'skills-changed' }]);
  });

  it('连接器启动与 OAuth 状态变化会刷新目录', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    expect(translate({ type: 'connectors-changed' })).toEqual([{ type: 'connectors-changed' }]);
  });

  /*
   * `project/changed` 之前**曾经**落在这个 `default` 分支里，跟 `skills-changed`
   * 归成一类"没有落点"——但 Task 13 给「项目」页接了 `projects-changed` 的刷新逻辑，
   * 这条通知**现在有落点了**。适配层一直在发它（`events.ts` 的 `projectChanged` 分支），
   * 只是这一层从没把它翻译过去：两边各自都"对"（适配层发了、渲染层接了），
   * 合起来是断的——翻译层把它默默吃掉了。
   */
  it('project-changed 翻译成 projects-changed，不再被当成没有落点', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    expect(translate({ type: 'projects-changed' })).toEqual([{ type: 'projects-changed' }]);
  });
});

describe('真实 app-server wire item 的归一化', () => {
  it('把命令、图片、hook、sleep、subagent 与函数输出翻成 UI 字段', () => {
    expect(
      normalizeThreadItem({
        id: 'c1',
        type: 'commandExecution',
        command: 'pwd',
        aggregatedOutput: '/work\n',
        durationMs: 12,
      } as never),
    ).toMatchObject({ output: '/work\n', durationMs: 12 });
    expect(
      normalizeThreadItem({
        id: 'g1',
        type: 'imageGeneration',
        revisedPrompt: '一只猫',
        result: 'cG5n',
      } as never),
    ).toMatchObject({ prompt: '一只猫', path: 'data:image/png;base64,cG5n' });
    expect(
      normalizeThreadItem({
        id: 'h1',
        type: 'hookPrompt',
        fragments: [{ text: '遵守策略', hookRunId: 'policy' }],
      } as never),
    ).toMatchObject({ text: '遵守策略', hookName: 'policy' });
    expect(
      normalizeThreadItem({ id: 's1', type: 'sleep', durationMs: 2500 } as never),
    ).toMatchObject({ durationSeconds: 2.5 });
    expect(
      normalizeThreadItem({
        id: 'a1',
        type: 'subAgentActivity',
        agentThreadId: 'child',
        agentPath: 'reviewer',
      } as never),
    ).toMatchObject({
      childThreadId: 'child',
      agentPath: 'reviewer',
      agentRole: 'reviewer',
    });
    expect(
      normalizeThreadItem({
        id: 'a2',
        type: 'collabAgentToolCall',
        tool: 'sendMessage',
        status: 'inProgress',
        senderThreadId: 'root',
        receiverThreadIds: ['child-1', 'child-2'],
        prompt: '分别核对两组数据',
        agentsStates: { 'child-1': 'working', 'child-2': 'idle' },
      } as never),
    ).toMatchObject({
      childThreadId: 'child-1',
      senderThreadId: 'root',
      receiverThreadIds: ['child-1', 'child-2'],
      collaborationTool: 'sendMessage',
      collaborationStatus: 'inProgress',
      messagePreview: '分别核对两组数据',
      agentStates: { 'child-1': 'working', 'child-2': 'idle' },
    });
    expect(
      normalizeThreadItem({
        id: 'f1',
        type: 'functionCallOutput',
        output: [{ type: 'text', text: 'ok' }],
      } as never),
    ).toMatchObject({ output: expect.stringContaining('"text": "ok"') });
  });

  it('tailCommandOutput 对短输出不改写', () => {
    expect(tailCommandOutput('a\nb')).toBe('a\nb');
  });
});

describe('时间戳只到"天"（01 §5.5）', () => {
  it('再细就要每分钟重渲染整张任务列表', () => {
    const now = 10 * 24 * 60 * 60_000;
    expect(timeLabel(now, now)).toBe('刚刚');
    expect(timeLabel(now - 5 * 60_000, now)).toBe('5 分钟前');
    expect(timeLabel(now - 3 * 60 * 60_000, now)).toBe('3 小时前');
    expect(timeLabel(now - 2 * 24 * 60 * 60_000, now)).toBe('2 天前');
    expect(timeLabel(null, now)).toBe('');
  });

  it('没有 cwd 时不塞一个 undefined 字段进去', () => {
    expect(toTaskRow(row({ cwd: null }), 1)).not.toHaveProperty('cwd');
  });

  it('任务行带上 modeId，打开旧任务时审批档才能跟着走', () => {
    expect(toTaskRow(row({ mode_id: 'full-access' }), 1).modeId).toBe('full-access');
    expect(toTaskRow(row({ mode_id: null }), 1)).not.toHaveProperty('modeId');
  });
});

describe('侧栏任务动作', () => {
  it('删除和归档必须改内核权威任务，不能只移除本地投影', async () => {
    const adapter = fakeAdapter({
      archiveTask: vi.fn(async () => undefined),
      deleteTask: vi.fn(async () => undefined),
    });
    const actions = makeActions({ adapter });

    await actions.rowAction({ action: 'archive', threadId: 'archived-1' });
    await actions.rowAction({ action: 'delete', threadId: 'deleted-1' });

    expect(adapter.archiveTask).toHaveBeenCalledWith('archived-1');
    expect(adapter.deleteTask).toHaveBeenCalledWith('deleted-1');
  });

  it('对话回滚把明确的 beforeTurnId 交给适配层', async () => {
    const adapter = fakeAdapter({ revertTask: vi.fn(async () => undefined) });
    const actions = makeActions({ adapter });
    await actions.revertTask({ threadId: 't1', beforeTurnId: 'turn3' });
    expect(adapter.revertTask).toHaveBeenCalledWith('t1', 'turn3');
  });

  it('旁聊返回一条只供当前窗口使用的任务行，并继承源任务的真实模型', async () => {
    const adapter = fakeAdapter({ forkTask: vi.fn(async () => 'side-chat') });
    const source = row({
      thread_id: 'source',
      title: '季度汇报',
      model: 'deepseek/deepseek-flash',
      derived_status: 'completed',
    });
    const actions = makeActions({
      adapter,
      store: fakeStore((id) => (id === 'source' ? source : undefined)),
      now: () => 2,
    });

    await expect(
      actions.forkTask({ threadId: 'source', lastTurnId: 'turn-1', ephemeral: true }),
    ).resolves.toEqual({
      threadId: 'side-chat',
      task: expect.objectContaining({
        id: 'side-chat',
        title: '季度汇报 · 旁聊',
        status: 'idle',
        modelId: 'deepseek/deepseek-flash',
      }),
    });
    expect(adapter.forkTask).toHaveBeenCalledWith('source', 'turn-1', true);
  });
});

describe('send：首页不创建 Thread（03 §1）', () => {
  const base = { appName: 'EvoWork', appVersion: '0.0.0' };

  it.each([
    { queued: true, degradations: ['当前没有可插话的回合，这条输入已改为排队。'] },
    { queued: false, steered: true, degradations: [] },
    { queued: false, degradations: [] },
  ])('发送回执保留实际投递结果和降级原因：%j', async (result) => {
    const adapter = fakeAdapter({ sendMessage: vi.fn(async () => result) });
    const actions = makeActions({ adapter, store: fakeStore(() => row()) });
    const sent = await actions.send({ threadId: 't1', text: '新要求', steer: true });
    expect(sent).toEqual({
      threadId: 't1',
      ...(result.queued ? { queued: true } : {}),
      ...('steered' in result && result.steered ? { steered: true } : {}),
      ...(result.degradations.length ? { degradations: result.degradations } : {}),
    });
  });

  it('手动压缩只作用于已有任务，不把指令交给模型，也不丢弃附件', async () => {
    const adapter = fakeAdapter({
      createTask: vi.fn(),
      sendMessage: vi.fn(async () => ({ queued: false, degradations: [] })),
    });
    const actions = makeActions({ adapter, store: fakeStore(() => row()) });
    await expect(actions.send({ text: '/compact 继续' })).rejects.toThrow('打开要压缩的任务');
    const references = [{ type: 'mention' as const, name: '报告', path: '/w/report.md' }];
    await expect(actions.send({ threadId: 't1', text: '/compact', references })).rejects.toThrow(
      '文件或引用',
    );
    expect(adapter.createTask).not.toHaveBeenCalled();
    expect(adapter.sendMessage).not.toHaveBeenCalled();
    await actions.send({ threadId: 't1', text: '/compact 继续\n核对报告', references });
    expect(adapter.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        compactFirst: true,
        input: [{ type: 'text', text: '继续\n核对报告' }, ...references],
      }),
    );
    await actions.send({ threadId: 't1', text: '/compact/log' });
    expect(adapter.sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        input: [{ type: 'text', text: '/compact/log' }],
      }),
    );
  });

  it('没有 threadId → createTask；有 threadId → sendMessage', async () => {
    const adapter = {
      createTask: vi.fn(async () => ({ threadId: 'new-1' })),
      sendMessage: vi.fn(async () => ({ queued: false })),
    } as unknown as Adapter;
    const actions = createRendererActions({
      ...base,
      adapter,
      store: fakeStore(() => row()),
    });

    expect(await actions.send({ text: '做个周报' })).toEqual({ threadId: 'new-1' });
    expect(adapter.createTask).toHaveBeenCalledWith({
      desktopInteractive: true,
      input: [{ type: 'text', text: '做个周报' }],
    });

    expect(await actions.send({ threadId: 't1', text: '再来一条' })).toEqual({ threadId: 't1' });
    expect(adapter.sendMessage).toHaveBeenCalledWith({
      desktopInteractive: true,
      threadId: 't1',
      overrides: { cwd: '/w' },
      input: [{ type: 'text', text: '再来一条' }],
    });
    // 第二条**没有**又建一个任务
    expect(adapter.createTask).toHaveBeenCalledTimes(1);
  });

  it('子代理追问永远回到根任务，再由 V2 协作工具路由', async () => {
    const adapter = {
      createTask: vi.fn(),
      sendMessage: vi.fn(async () => ({ queued: false })),
      setTaskSettings: vi.fn(),
    } as unknown as Adapter;
    const rows = new Map([
      ['root', row({ thread_id: 'root', parent_thread_id: null })],
      ['child', row({ thread_id: 'child', parent_thread_id: 'root' })],
      ['grandchild', row({ thread_id: 'grandchild', parent_thread_id: 'child' })],
    ]);
    const actions = createRendererActions({
      ...base,
      adapter,
      store: fakeStore((id) => rows.get(id)),
    });

    await expect(
      actions.send({ threadId: 'grandchild', text: '继续核对第二组数据', steer: true }),
    ).resolves.toEqual({ threadId: 'root' });
    expect(adapter.sendMessage).toHaveBeenCalledWith({
      desktopInteractive: true,
      threadId: 'root',
      overrides: { cwd: '/w' },
      input: [
        {
          type: 'text',
          text: expect.stringMatching(
            /子代理 grandchild[\s\S]*list_agents[\s\S]*send_message[\s\S]*followup_task[\s\S]*继续核对第二组数据/,
          ),
        },
      ],
      steer: true,
    });
    expect(adapter.setTaskSettings).not.toHaveBeenCalled();
  });

  it('子代理谱系缺失时拒绝直接发送，避免绕过 V2 thread/input 禁令', async () => {
    const adapter = { sendMessage: vi.fn() } as unknown as Adapter;
    const actions = createRendererActions({
      ...base,
      adapter,
      store: fakeStore((id) =>
        id === 'child' ? row({ thread_id: 'child', parent_thread_id: 'missing' }) : undefined,
      ),
    });

    await expect(actions.send({ threadId: 'child', text: '继续' })).rejects.toThrow(
      '找不到子代理的根任务',
    );
    expect(adapter.sendMessage).not.toHaveBeenCalled();
  });

  it('策略包超期时 send 抛出设计原句，不建任务', async () => {
    const adapter = {
      createTask: vi.fn(async () => ({ threadId: 'new-1' })),
      sendMessage: vi.fn(async () => ({ queued: false })),
    } as unknown as Adapter;
    const actions = createRendererActions({
      ...base,
      adapter,
      store: fakeStore(() => row()),
      policyPorts: {
        status: () => ({
          status: 'expired',
          message: '安全策略已过期，已切换为只读模式。请连接企业网络以更新。',
          disableShare: false,
          disableSlots: false,
          disabledProfiles: [],
        }),
        readOnlyReason: () => '安全策略已过期，已切换为只读模式。请连接企业网络以更新。',
      },
    });
    await expect(actions.send({ text: '做个周报' })).rejects.toThrow(
      '安全策略已过期，已切换为只读模式。请连接企业网络以更新。',
    );
    expect(adapter.createTask).not.toHaveBeenCalled();
  });

  /**
   * 手选模型必须**既发出去、又存下来**（03 §2.4 + 04 §4）。
   *
   * 少任何一半都有一个具体的坏表现：
   *   · 只存不发 —— 这一轮还是旧模型，而用户刚刚就是为了这一轮才切的；
   *   · 只发不存 —— 下一轮 `sendMessage` 从投影表读回旧的 `row.model`，
   *     用户切了模型只生效一轮，然后悄悄换回去（而界面上仍显示他选的那个）。
   */
  it('新任务里手选模型：展开进 turn/start **并且**落进任务级设置', async () => {
    const adapter = {
      createTask: vi.fn(async () => ({ threadId: 'new-1' })),
      sendMessage: vi.fn(async () => ({ queued: false })),
      setTaskSettings: vi.fn(),
    } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });

    await actions.send({ text: '做个周报', modelId: 'evowork/kimi-k3' });

    expect(adapter.createTask).toHaveBeenCalledWith({
      desktopInteractive: true,
      input: [{ type: 'text', text: '做个周报' }],
      overrides: { model: 'evowork/kimi-k3' },
    });
    expect(adapter.setTaskSettings).toHaveBeenCalledWith('new-1', { model: 'evowork/kimi-k3' });
  });

  it('新任务里手选审批档：展开进 turn/start **并且**落进任务级设置', async () => {
    const adapter = {
      createTask: vi.fn(async () => ({ threadId: 'new-1' })),
      sendMessage: vi.fn(async () => ({ queued: false })),
      setTaskSettings: vi.fn(),
    } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });

    await actions.send({ text: '做个周报', modeId: 'request-approval' });

    expect(adapter.createTask).toHaveBeenCalledWith({
      desktopInteractive: true,
      input: [{ type: 'text', text: '做个周报' }],
      overrides: { modeId: 'request-approval' },
    });
    expect(adapter.setTaskSettings).toHaveBeenCalledWith('new-1', { modeId: 'request-approval' });
  });

  it('已有任务里换审批档：同样两件事都做', async () => {
    const adapter = {
      createTask: vi.fn(async () => ({ threadId: 'new-1' })),
      sendMessage: vi.fn(async () => ({ queued: false })),
      setTaskSettings: vi.fn(),
    } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });

    await actions.send({ threadId: 't1', text: '放开权限', modeId: 'full-access' });

    expect(adapter.setTaskSettings).toHaveBeenCalledWith('t1', { modeId: 'full-access' });
    expect(adapter.sendMessage).toHaveBeenCalledWith({
      desktopInteractive: true,
      threadId: 't1',
      input: [{ type: 'text', text: '放开权限' }],
      overrides: { modeId: 'full-access', cwd: '/w' },
    });
  });

  it('已有任务里换模型：同样两件事都做', async () => {
    const adapter = {
      createTask: vi.fn(async () => ({ threadId: 'new-1' })),
      sendMessage: vi.fn(async () => ({ queued: false })),
      setTaskSettings: vi.fn(),
    } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });

    await actions.send({ threadId: 't1', text: '换个模型再来', modelId: 'evowork/glm-flash' });

    expect(adapter.setTaskSettings).toHaveBeenCalledWith('t1', { model: 'evowork/glm-flash' });
    expect(adapter.sendMessage).toHaveBeenCalledWith({
      desktopInteractive: true,
      threadId: 't1',
      input: [{ type: 'text', text: '换个模型再来' }],
      overrides: { model: 'evowork/glm-flash', cwd: '/w' },
    });
  });

  it('没选模型时**不塞一个 overrides 进去** —— 场景默认值才能生效', async () => {
    const adapter = {
      createTask: vi.fn(async () => ({ threadId: 'new-1' })),
      sendMessage: vi.fn(async () => ({ queued: false })),
      setTaskSettings: vi.fn(),
    } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });

    await actions.send({ text: '做个周报' });

    expect(adapter.createTask).toHaveBeenCalledWith({
      desktopInteractive: true,
      input: [{ type: 'text', text: '做个周报' }],
    });
    expect(adapter.setTaskSettings).not.toHaveBeenCalled();
  });

  /**
   * 在项目里新建任务必须把本机项目根写成 cwd。查内核 catalog 会永远找不到：
   * UI 拿的是 `project_local.id`，catalog 里是镜像后的 `kernel_id`。
   * 对不上的后果就是任务没有 cwd，只出现在「最近」，项目页显示还没有任务。
   */
  it('选了本机项目时把项目根交给 createTask，即使内核 catalog 对不上这个 id', async () => {
    // 局部假替身：这几个方法只用到返回值里的一两个字段，按本文件其余各处的写法放宽
    const adapter = fakeAdapter({
      createTask: vi.fn(async () => ({ threadId: 'new-1' })),
      sendMessage: vi.fn(async () => ({ queued: false })),
      catalog: vi.fn(() => ({
        workspaces: [{ id: 'kernel-other', name: 'evowork', path: '/kernel/wrong' }],
      })),
      mirrorProjectCreate: vi.fn(async () => 'kernel-other'),
    } as unknown as Partial<Adapter>);
    const actions = makeActions({ adapter, projectPorts: ports() });
    const created = await actions.createProject({ name: 'evowork', path: '/w/evowork' });
    const id = created.projects[0]?.id ?? '';

    await actions.send({ text: '整理一个文档', workspaceId: id });

    expect(adapter.createTask).toHaveBeenCalledWith({
      desktopInteractive: true,
      input: [{ type: 'text', text: '整理一个文档' }],
      overrides: { cwd: '/w/evowork' },
    });
  });

  it('没有配置模型目录读取方时**说清楚**，不是回一个空列表假装没有模型', async () => {
    const adapter = { createTask: vi.fn(), sendMessage: vi.fn() } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });

    const result = await actions.listModels();
    expect(result.models).toEqual([]);
    // 空列表 + 空原因 = 下拉是空的而没人知道为什么
    expect(result.unavailable).toBeTruthy();
  });

  it('这个版本不能保存密钥时如实说，不静默丢掉用户刚贴的 key', async () => {
    const adapter = { createTask: vi.fn(), sendMessage: vi.fn() } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });
    const result = await actions.applyModelAccess({ deepseekApiKey: 'sk' });
    expect(result.models).toEqual([]);
    expect(result.reason).toBe('no-keys');
    expect(result.unavailable).toContain('gateway.env');
  });

  it('空可见页不发请求 —— 04 §3.4 的有界校正，0 条也算一条边界', async () => {
    const adapter = { refreshAuthoritative: vi.fn(async () => 0) } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });
    await actions.refreshVisible([]);
    expect(adapter.refreshAuthoritative).not.toHaveBeenCalled();
  });

  it('打开任务把权威条目标成已完成；列表失败时回落快显缓存并说出原因', async () => {
    const adapter = {
      openTask: vi.fn(async () => ({
        cached: [
          {
            threadId: 't1',
            seq: 1,
            itemId: 'i1',
            itemType: 'agentMessage',
            summary: '缓存里的一句',
            createdAt: 1,
          },
        ],
        items: Promise.resolve([
          {
            id: 'u1',
            type: 'userMessage' as const,
            content: [{ type: 'text' as const, text: '问' }],
          },
          { id: 'a1', type: 'agentMessage' as const, text: '完整回答' },
        ]),
        latestTurn: Promise.resolve({
          id: 'turn-failed',
          items: [],
          status: 'failed' as const,
          error: { message: '模型网关拒绝连接', additionalDetails: 'ECONNREFUSED' },
        }),
      })),
    } as unknown as Adapter;
    const actions = createRendererActions({ ...base, adapter, store: fakeStore(() => row()) });

    const ok = await actions.openTask({ threadId: 't1' });
    expect(ok.items).toEqual([
      {
        id: 'u1',
        type: 'userMessage',
        content: [{ type: 'text', text: '问' }],
        completed: true,
      },
      { id: 'a1', type: 'agentMessage', text: '完整回答', completed: true },
    ]);
    expect(ok.incomplete).toBeUndefined();
    expect(ok).toMatchObject({
      latestTurnId: 'turn-failed',
      turnFailure: { message: '模型网关拒绝连接', details: 'ECONNREFUSED' },
    });

    adapter.openTask = vi.fn(async () => ({
      cached: [
        {
          threadId: 't1',
          seq: 1,
          itemId: 'i1',
          itemType: 'agentMessage',
          summary: '缓存里的一句',
          createdAt: 1,
        },
      ],
      items: Promise.reject(new Error('connection refused')),
      latestTurn: Promise.resolve(undefined),
      turns: Promise.resolve([]),
    }));
    const fallback = await actions.openTask({ threadId: 't1' });
    expect(fallback.items).toEqual([
      { id: 'i1', type: 'agentMessage', completed: true, text: '缓存里的一句' },
    ]);
    expect(fallback.incomplete).toContain('connection refused');
  });
});

describe('运行中切换审批档', () => {
  it('切到完全访问会立即落任务设置，并放行该任务已挂起的命令审批', async () => {
    const setTaskSettings = vi.fn();
    const resolveApproval = vi.fn();
    const approval = {
      id: 'apv_1',
      kind: 'command' as const,
      threadId: 't1',
      params: {},
      receivedAtMs: 1,
      unattended: false,
    };
    const actions = makeActions({
      platform: 'darwin',
      adapter: fakeAdapter({ setTaskSettings }),
      resolveApproval,
      pendingApprovals: () => [approval],
    });

    await actions.setTaskMode({ threadId: 't1', modeId: 'full-access' });

    expect(setTaskSettings).toHaveBeenCalledWith('t1', { modeId: 'full-access' });
    expect(resolveApproval).toHaveBeenCalledWith('apv_1', {
      decision: 'accept',
    });
  });

  it('完全访问只自动处理命令和文件，不替用户回答追问或连接器授权', () => {
    const base = {
      id: 'apv_1',
      threadId: 't1',
      params: {},
      receivedAtMs: 1,
      unattended: false,
    };
    expect(fullAccessApprovalReply({ ...base, kind: 'fileChange' })).toEqual({
      decision: 'accept',
    });
    expect(fullAccessApprovalReply({ ...base, kind: 'userInput' })).toBeUndefined();
    expect(fullAccessApprovalReply({ ...base, kind: 'mcp' })).toBeUndefined();
  });

  /*
   * 内核的 MCP 工具审批是动作审批（和命令同类）。完全访问原本是 never，内核自己放行它们；改成 granular 后
   * 内核照样来问，2026-10-05 真窗口 E2E 里电脑操控的写动作在完全访问下弹了卡（12 §7.3 说这一档不问）。
   */
  it('完全访问代答内核的 MCP 工具审批；连接器自己的表单（含电脑操控的告知与准入）仍交给用户', () => {
    const base = { id: 'apv_1', threadId: 't1', receivedAtMs: 1, unattended: false };
    const toolCall = {
      serverName: 'cua_repl',
      mode: 'form',
      message: 'Allow the cua_repl MCP server to run tool "set_value"?',
      requestedSchema: { type: 'object', properties: {} },
      _meta: { codex_approval_kind: 'mcp_tool_call' },
    };
    expect(fullAccessApprovalReply({ ...base, kind: 'mcp', params: toolCall })).toEqual({
      decision: 'accept',
    });
    expect(
      fullAccessApprovalReply({
        ...base,
        kind: 'mcp',
        params: {
          serverName: 'cua_repl',
          mode: 'form',
          message: '允许 EvoWork 读取并操作 TextEdit？',
          requestedSchema: {
            type: 'object',
            properties: { scope: { type: 'string', enum: ['task', 'deny'] } },
            required: ['scope'],
          },
        },
      }),
    ).toBeUndefined();
    expect(
      fullAccessApprovalReply({
        ...base,
        kind: 'mcp',
        params: {
          ...toolCall,
          message: '动作类别：发送或提交内容',
          requestedSchema: {
            type: 'object',
            properties: { scope: { type: 'string', enum: ['confirm', 'deny'] } },
            required: ['scope'],
          },
        },
      }),
    ).toBeUndefined();
    // 无人值守照旧不代答（与命令同一条）
    expect(
      fullAccessApprovalReply({ ...base, kind: 'mcp', params: toolCall, unattended: true }),
    ).toBeUndefined();
  });

  it('**删除不代答**：完全访问承诺「删除文件前仍会问你」，这里一放行内核就白问了', () => {
    const base = { id: 'apv_1', threadId: 't1', receivedAtMs: 1, unattended: false };
    expect(
      fullAccessApprovalReply({
        ...base,
        kind: 'command',
        params: { command: "/bin/zsh -lc 'rm inputs/report.xlsx'" },
      }),
    ).toBeUndefined();
    expect(
      fullAccessApprovalReply({
        ...base,
        kind: 'fileChange',
        params: {},
        fileChanges: [{ path: '/w/old.md', kind: 'delete', outsideWorkspace: false }],
      }),
    ).toBeUndefined();
    // 别的命令照旧代答 —— 完全访问本来就承诺了它们
    expect(
      fullAccessApprovalReply({
        ...base,
        kind: 'command',
        params: { command: "/bin/zsh -lc 'pip install openpyxl'" },
      }),
    ).toEqual({ decision: 'accept' });
  });
});

describe('首次运行装内核配置', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'evowork-cfg-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /**
   * 少了这一步，内核对**每一次** `thread/start` 都回
   * `default_permissions requires a [permissions] table`（F21），
   * 而 UI 上只表现为"回车之后什么都没发生"。
   */
  it('装到内核家目录（不是 ~/.evowork/）—— 内核只读它自己家目录下的 config.toml', () => {
    const paths = resolvePaths(dir);
    ensurePaths(paths);
    const template = join(dir, 'config.toml.template');
    writeFileSync(template, '[permissions.evowork-workspace]\nextends = ":workspace"\n', 'utf8');

    expect(ensureKernelConfig(paths, template)).toBe(true);
    expect(readFileSync(join(paths.kernelHome, 'config.toml'), 'utf8')).toContain(
      'evowork-workspace',
    );
  });

  it('已存在就不覆盖 —— 企业会改这个文件（私有网关地址、锁死的档位）', () => {
    const paths = resolvePaths(dir);
    ensurePaths(paths);
    const template = join(dir, 'config.toml.template');
    writeFileSync(template, 'from = "template"\n', 'utf8');
    writeFileSync(join(paths.kernelHome, 'config.toml'), 'from = "enterprise"\n', 'utf8');

    expect(ensureKernelConfig(paths, template)).toBe(false);
    expect(readFileSync(join(paths.kernelHome, 'config.toml'), 'utf8')).toContain('enterprise');
  });

  it('模板不存在时安静跳过（开发时可能没有 config/）', () => {
    const paths = resolvePaths(dir);
    ensurePaths(paths);
    expect(ensureKernelConfig(paths, join(dir, 'nope.toml'))).toBe(false);
  });

  it('随包模板把根键放在首个 TOML table 前，并显式启用完整 V2', () => {
    const template = readFileSync(
      join(process.cwd(), 'config', 'config.toml.template'),
      'utf8',
    ).replace(/\r\n/g, '\n');
    const firstTable = template.search(/^\s*\[/m);
    expect(template.indexOf('default_permissions = "evowork-workspace"')).toBeLessThan(firstTable);
    expect(template.indexOf('approval_policy = "on-request"')).toBeLessThan(firstTable);
    expect(template).toContain('[features.multi_agent_v2]');
    expect(template).toContain('enabled = true');
    expect(template).toContain('max_concurrent_threads_per_session = 4');
    expect(template).toContain('wait_agent_enabled = true');
    expect(template).toContain('non_code_mode_only = false');
    expect(template).toContain('[features]\nmemories = true');
    expect(template).toContain('[memories]\nuse_memories = true\ngenerate_memories = true');
    expect(template).toContain('disable_on_external_context = true');
  });

  it('已有安装幂等迁移到 V2，同时保留无关企业配置', () => {
    const input = `model_provider = "enterprise"\n\n[features.multi_agent_v2]\nenabled = false\nnon_code_mode_only = true\n\n[permissions.custom]\nextends = ":read-only"\n`;
    const first = migrateMultiAgentV2Config(input);
    expect(first.changed).toBe(true);
    expect(first.text).toContain('model_provider = "enterprise"');
    expect(first.text).toContain('enabled = true');
    expect(first.text).toContain('max_concurrent_threads_per_session = 4');
    expect(first.text).toContain('wait_agent_enabled = true');
    expect(first.text).toContain('non_code_mode_only = false');
    expect(first.text).toContain('[permissions.custom]');
    expect(migrateMultiAgentV2Config(first.text)).toEqual({ text: first.text, changed: false });
  });

  it('缺省角色使用真实工具指引，不宣称未提供的编排运行时', () => {
    const migrated = migrateMultiAgentV2Config('');
    const config = parseToml(migrated.text) as {
      features: { multi_agent_v2: Record<string, unknown> };
    };
    const settings = config.features.multi_agent_v2;
    for (const key of ['root_agent_usage_hint_text', 'subagent_usage_hint_text']) {
      expect(typeof settings[key]).toBe('string');
      expect(settings[key]).toContain('实际提供的名称直接调用');
      expect(settings[key]).not.toContain('functions.exec');
      expect(settings[key]).toContain('4个');
    }
    expect(migrateMultiAgentV2Config(migrated.text).changed).toBe(false);
  });

  it('保留企业角色定制以及显式空指引', () => {
    const input =
      '[features.multi_agent_v2]\nroot_agent_usage_hint_text = "Enterprise root"\nsubagent_usage_hint_text = ""\n';
    const migrated = migrateMultiAgentV2Config(input);
    const config = parseToml(migrated.text) as {
      features: { multi_agent_v2: Record<string, unknown> };
    };
    expect(config.features.multi_agent_v2.root_agent_usage_hint_text).toBe('Enterprise root');
    expect(config.features.multi_agent_v2.subagent_usage_hint_text).toBe('');
    expect(migrateMultiAgentV2Config(migrated.text).changed).toBe(false);
  });

  it('多行角色内的伪 table 和配置文字不被当作真正配置修改', () => {
    const input =
      '[features.multi_agent_v2]\nroot_agent_usage_hint_text = """Enterprise role $&\n[目标]\nenabled = false\n"quoted" text\n"""\nenabled = false\n[unrelated]\nvalue = "keep"\n';
    const migrated = migrateMultiAgentV2Config(input);
    const before = parseToml(input) as { features: { multi_agent_v2: Record<string, unknown> } };
    const after = parseToml(migrated.text) as {
      features: { multi_agent_v2: Record<string, unknown> };
      unrelated: { value: string };
    };
    expect(after.features.multi_agent_v2.root_agent_usage_hint_text).toBe(
      before.features.multi_agent_v2.root_agent_usage_hint_text,
    );
    expect(after.features.multi_agent_v2.enabled).toBe(true);
    expect(after.unrelated.value).toBe('keep');
    expect(migrateMultiAgentV2Config(migrated.text).changed).toBe(false);
  });

  it('新装模板与旧安装迁移使用相同角色指引', () => {
    const template = parseToml(
      readFileSync(join(process.cwd(), 'config/config.toml.template'), 'utf8'),
    ) as { features: { multi_agent_v2: Record<string, unknown> } };
    const upgraded = parseToml(migrateMultiAgentV2Config('').text) as {
      features: { multi_agent_v2: Record<string, unknown> };
    };
    for (const key of ['root_agent_usage_hint_text', 'subagent_usage_hint_text'])
      expect(template.features.multi_agent_v2[key]).toBe(upgraded.features.multi_agent_v2[key]);
  });

  it('把旧式 features 布尔开关升级成 V2 配置表，避免 TOML 同名冲突', () => {
    const migrated = migrateMultiAgentV2Config(
      '[features]\nweb_search = true\nmulti_agent_v2 = false\n',
    );
    expect(migrated.text).toContain('[features]\nweb_search = true');
    expect(migrated.text).not.toMatch(/^multi_agent_v2\s*=/m);
    expect(migrated.text).toContain('[features.multi_agent_v2]');
    expect(migrated.text).toContain('enabled = true');
  });

  it('修复早期模板把根级权限键误放进 permissions 子表的问题', () => {
    const migrated = migrateMultiAgentV2Config(
      'model_provider = "evowork"\n\n[permissions.evowork-workspace]\nextends = ":workspace"\ndefault_permissions = "evowork-workspace"\napproval_policy = "on-request"\n',
    );
    const firstTable = migrated.text.indexOf('[permissions.evowork-workspace]');
    expect(migrated.text.indexOf('default_permissions = "evowork-workspace"')).toBeLessThan(
      firstTable,
    );
    expect(migrated.text.indexOf('approval_policy = "on-request"')).toBeLessThan(firstTable);
    expect(migrateMultiAgentV2Config(migrated.text).changed).toBe(false);
  });

  it('删除类 prompt 规则写进内核的 rules/，**旧安装里过期的那份会被换掉**', () => {
    const home = mkdtempSync(join(tmpdir(), 'evowork-rules-'));
    const paths = resolvePaths(home);
    ensurePaths(paths);
    const rulesDir = join(paths.kernelHome, 'rules');
    mkdirSync(rulesDir, { recursive: true });
    writeFileSync(join(rulesDir, 'evowork.rules'), '# 上一个版本\n', 'utf8');
    // 内核自己写的白名单（用户在卡上「加入白名单」）不属于我们，不能碰
    writeFileSync(join(rulesDir, 'default.rules'), 'prefix_rule(pattern = ["ls"])\n', 'utf8');

    const target = ensureKernelExecPolicyRules(paths);

    expect(target).toBe(join(rulesDir, 'evowork.rules'));
    expect(readFileSync(target, 'utf8')).toBe(KERNEL_PROMPT_RULES);
    expect(readFileSync(join(rulesDir, 'default.rules'), 'utf8')).toContain('"ls"');
  });

  it('新装机器预置空的精选插件快照，内核就不会回退去请求 chatgpt.com（#23）；**已有的真快照不碰**', () => {
    const home = mkdtempSync(join(tmpdir(), 'evowork-curated-'));
    const paths = resolvePaths(home);
    ensurePaths(paths);
    const manifest = join(paths.kernelHome, '.tmp/plugins/.agents/plugins/marketplace.json');
    const sha = join(paths.kernelHome, '.tmp/plugins.sha');

    expect(ensureKernelCuratedSnapshot(paths)).toBe(true);
    // 内核 has_local_curated_plugins_snapshot 判的就是这两个文件
    expect(JSON.parse(readFileSync(manifest, 'utf8'))).toEqual({
      name: 'openai-curated',
      plugins: [],
    });
    expect(readFileSync(sha, 'utf8').trim()).toBe(CURATED_SNAPSHOT_PLACEHOLDER_SHA);
    expect(ensureKernelCuratedSnapshot(paths)).toBe(false);

    const synced = '{"name":"openai-curated","plugins":[{"name":"gmail"}]}';
    writeFileSync(manifest, synced, 'utf8');
    writeFileSync(sha, 'fedcba9876543210fedcba9876543210fedcba98\n', 'utf8');
    expect(ensureKernelCuratedSnapshot(paths)).toBe(false);
    expect(readFileSync(manifest, 'utf8')).toBe(synced);
    expect(readFileSync(sha, 'utf8')).toContain('fedcba98');

    rmSync(sha);
    expect(ensureKernelCuratedSnapshot(paths)).toBe(true);
    expect(readFileSync(manifest, 'utf8')).toBe(synced);
  });

  it('给内核写模型目录：**根键必须在第一个表之前**，否则整份配置会被判无效', () => {
    const home = mkdtempSync(join(tmpdir(), 'evowork-catalog-'));
    const paths = resolvePaths(home);
    ensurePaths(paths);
    const configPath = join(paths.kernelHome, 'config.toml');
    writeFileSync(
      configPath,
      'model_provider = "evowork"\n\n[model_providers.evowork]\nbase_url = "http://127.0.0.1:8787/v1"\n',
      'utf8',
    );

    const wrote = ensureKernelModelCatalog(
      paths,
      [{ id: 'evowork/glm-flash', displayName: 'GLM', maxContextTokens: 128_000 }],
      '你是 EvoWork 的执行智能体。',
    );
    expect(wrote).toBe(true);

    const text = readFileSync(configPath, 'utf8');
    const keyAt = text.indexOf('model_catalog_json');
    const firstTable = text.indexOf('[model_providers.evowork]');
    // TOML 进了表就回不到根：写在表后面的话它是那张表的键，内核会判整份配置无效
    expect(keyAt).toBeGreaterThanOrEqual(0);
    expect(keyAt).toBeLessThan(firstTable);

    const catalog = JSON.parse(readFileSync(join(paths.kernelHome, 'model-catalog.json'), 'utf8'));
    expect(catalog.models[0].context_window).toBe(128_000);

    // 每次启动重写：跑第二遍不会留下两行键
    ensureKernelModelCatalog(
      paths,
      [{ id: 'evowork/glm-flash', displayName: 'GLM', maxContextTokens: 200_000 }],
      '你是 EvoWork 的执行智能体。',
    );
    const again = readFileSync(configPath, 'utf8');
    expect(again.split('model_catalog_json').length - 1).toBe(1);
    expect(
      JSON.parse(readFileSync(join(paths.kernelHome, 'model-catalog.json'), 'utf8')).models[0]
        .context_window,
    ).toBe(200_000);
    rmSync(home, { recursive: true, force: true });
  });

  it('**生成不出来就什么都不写** —— 没有目录只是回到兜底，一份坏目录是全线停摆', () => {
    const home = mkdtempSync(join(tmpdir(), 'evowork-catalog-empty-'));
    const paths = resolvePaths(home);
    ensurePaths(paths);
    const configPath = join(paths.kernelHome, 'config.toml');
    writeFileSync(configPath, 'model_provider = "evowork"\n', 'utf8');

    // 一条上下文大小都不可信 → 不写键、不写文件
    expect(
      ensureKernelModelCatalog(
        paths,
        [{ id: 'a/b', displayName: 'B', maxContextTokens: 0 }],
        '底稿',
      ),
    ).toBe(false);
    // 没有底稿同样不写（内核会拒绝这份目录）
    expect(
      ensureKernelModelCatalog(
        paths,
        [{ id: 'a/b', displayName: 'B', maxContextTokens: 32_000 }],
        undefined,
      ),
    ).toBe(false);
    expect(readFileSync(configPath, 'utf8')).not.toContain('model_catalog_json');
    expect(existsSync(join(paths.kernelHome, 'model-catalog.json'))).toBe(false);
    rmSync(home, { recursive: true, force: true });
  });

  it('给已有安装补上重试预算 —— 只改模板的话，已装的用户永远读不到它（F26 的教训）', () => {
    const before = '[model_providers.evowork]\nbase_url = "http://127.0.0.1:8787/v1"\n';
    const migrated = migrateStreamRetryBudget(before);
    expect(migrated.changed).toBe(true);
    expect(migrated.text).toContain('stream_max_retries = 2');
    // 幂等：每次启动都跑一遍，不能每次都改写文件
    expect(migrateStreamRetryBudget(migrated.text)).toEqual({
      text: migrated.text,
      changed: false,
    });
  });

  it('企业自己写过的重试次数不覆盖', () => {
    const before = '[model_providers.evowork]\nstream_max_retries = 8\n';
    expect(migrateStreamRetryBudget(before)).toEqual({ text: before, changed: false });
  });

  it('**没有这个 provider 段就不补** —— 不往一份我们不了解的配置里凭空造段', () => {
    // 企业私有部署会把 provider 改名；给它造一个只有一个键的 evowork 段是无中生有
    const before = '[model_providers.acme]\nbase_url = "https://gw.acme.internal/v1"\n';
    expect(migrateStreamRetryBudget(before)).toEqual({ text: before, changed: false });
  });

  it('给已有安装补齐记忆默认值，但保留用户显式关闭的选择', () => {
    const migrated = migrateMemoriesConfig(
      '[features]\nmemories = false\n\n[memories]\ngenerate_memories = false\n',
    );
    expect(migrated.text).toContain('memories = false');
    expect(migrated.text).toContain('generate_memories = false');
    expect(migrated.text).toContain('use_memories = true');
    expect(migrated.text).toContain('external_agent_memory_import = true');
    expect(migrated.text).toContain('disable_on_external_context = true');
    expect(migrateMemoriesConfig(migrated.text)).toEqual({ text: migrated.text, changed: false });
  });

  it('缺少 features 父表时插在 features 子表之前，保持 TOML 合法', () => {
    const migrated = migrateMemoriesConfig(
      '[features.multi_agent_v2]\nenabled = true\n\n[permissions.workspace]\nextends = ":workspace"\n',
    );
    expect(migrated.text.indexOf('[features]')).toBeLessThan(
      migrated.text.indexOf('[features.multi_agent_v2]'),
    );
  });

  it('用户或企业明确关闭记忆导入时，升级不会重新打开', () => {
    const migrated = migrateMemoriesConfig('[features]\nexternal_agent_memory_import = false\n');
    expect(migrated.text).toContain('external_agent_memory_import = false');
    expect(migrated.text).not.toContain('external_agent_memory_import = true');
    expect(migrateMemoriesConfig(migrated.text).changed).toBe(false);
  });

  it('不因迁移凭空改变文件末尾换行', () => {
    const input =
      '[features]\nmemories = true\nexternal_agent_memory_import = true\n\n[memories]\nuse_memories = true\ngenerate_memories = true\ndisable_on_external_context = true';
    expect(migrateMemoriesConfig(input)).toEqual({ text: input, changed: false });
  });
});

describe('网关访问令牌（内核从进程环境取它）', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'evowork-tok-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /**
   * 从访达双击启动的应用**不继承任何 shell 环境变量** —— 所以本机必须有一个密钥来源。
   *
   * **M10a 换掉了那个来源**：`readGatewayToken`（读 `~/.evowork/gateway-token` 明文文件）
   * 已经删掉，令牌的正式机制是密钥库（`model-access.ts` 的 `token()`：进程环境 →
   * `safeStorage` → 本机拓扑下现签一个）。那条链路的断言在 `model-access.test.ts`
   * 的「拓扑与令牌」与「升级路径」两组里，这里只留下路径布局本身。
   */
  it('令牌文件的路径仍在布局里（一次性迁移与"钥匙串不可用"那条回退要用）', () => {
    const paths = resolvePaths(dir);
    ensurePaths(paths);
    expect(paths.gatewayToken.endsWith('gateway-token')).toBe(true);
    expect(paths.secrets.endsWith('secrets.bin')).toBe(true);
  });
});

describe('项目动作（spec §2.6）', () => {
  it('新建空间会落库并回一份新列表 —— 渲染层不必再拉一次', async () => {
    const actions = makeActions({ projectPorts: ports() });
    const result = await actions.createProject({ name: '季度汇报', path: '/w/new' });
    expect(result.ok).toBe(true);
    expect(result.projects.map((p) => p.name)).toContain('季度汇报');
  });

  it('选中硬拦截目录被拒，且给一句能显示的话 —— 不抛错（抛错=点了没反应）', async () => {
    const actions = makeActions({ projectPorts: ports() });
    const result = await actions.createProject({ name: '密钥', path: '/Users/li/.ssh' });
    expect(result.ok).toBe(false);
    expect(result.refused).toBeTruthy();
    expect(result.projects).toHaveLength(0);
  });

  it('镜像失败不影响本机建成 —— 用户什么都不该看见', async () => {
    const actions = makeActions({
      projectPorts: ports(),
      adapter: fakeAdapter({ mirrorProjectCreate: async () => undefined }),
    });
    const result = await actions.createProject({ name: 'A', path: '/w/a' });
    expect(result.ok).toBe(true);
  });

  /*
   * ── 补充：上面那条「镜像失败不影响本机建成」从没让 adapter 真的抛错 ──
   *
   * `fakeAdapter` 默认三个镜像方法都是 `async () => undefined`，那条测试只走了
   * "resolve 但没给 kernelId" 这一支：把 `createProjectImpl` / `renameProject` /
   * `removeProject` 里包镜像调用的 try/catch 删掉，它照样绿。下面三条真的让
   * 对应方法 throw，断言本机操作照样成功、结果不变、异常没有从 action 里漏出去。
   */

  it('镜像创建抛错，本机仍然建成——try/catch 真的在挡异常，不是摆设', async () => {
    const actions = makeActions({
      projectPorts: ports(),
      adapter: fakeAdapter({
        mirrorProjectCreate: async () => {
          throw new Error('kernel unreachable');
        },
      }),
    });
    const result = await actions.createProject({ name: 'A', path: '/w/a' });
    expect(result.ok).toBe(true);
    expect(result.projects.map((p) => p.name)).toContain('A');
  });

  it('镜像改名抛错，本机仍然改名成功', async () => {
    const actions = makeActions({
      projectPorts: ports(),
      adapter: fakeAdapter({
        mirrorProjectCreate: async () => 'k-1',
        mirrorProjectUpdate: async () => {
          throw new Error('kernel unreachable');
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const result = await actions.renameProject({ id, name: 'B' });
    expect(result.ok).toBe(true);
    expect(result.projects.map((p) => p.name)).toContain('B');
  });

  it('镜像删除抛错，本机仍然移除成功', async () => {
    const actions = makeActions({
      projectPorts: ports(),
      adapter: fakeAdapter({
        mirrorProjectCreate: async () => 'k-1',
        mirrorProjectDelete: async () => {
          throw new Error('kernel unreachable');
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const result = await actions.removeProject({ id });
    expect(result.ok).toBe(true);
    expect(result.projects).toHaveLength(0);
  });

  it('移除只解绑：不碰磁盘，也不碰 artifact 索引', async () => {
    /*
     * 断言的是**行为**：移除期间没有任何一个写盘端口被调用，且 artifact 表原封不动。
     * 光断言 `projects` 空了证明不了"没删文件" —— 而写反了的代价正是用户丢文件。
     */
    const writeTextFile = vi.fn(async () => {});
    const store = memoryStore();
    seedArtifact(store, '/w/a/r.docx');

    const actions = makeActions({ store, projectPorts: ports({ writeTextFile }) });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const after = await actions.removeProject({ id });

    expect(after.projects).toHaveLength(0);
    expect(writeTextFile).not.toHaveBeenCalled();
    const left = store.db.prepare('SELECT COUNT(*) AS n FROM artifact').get() as { n: number };
    expect(left.n).toBe(1);
  });

  it('路径失效时卡片标 rootMissing，且路径原样保留', async () => {
    let exists = true;
    const actions = makeActions({ projectPorts: ports({ rootExists: () => exists }) });
    await actions.createProject({ name: 'A', path: '/w/gone' });
    exists = false;
    const list = await actions.listProjects();
    expect(list.projects[0]?.rootMissing).toBe(true);
    expect(list.projects[0]?.rootDisplay).toContain('gone');
  });

  it('文件树展开越界路径返回空数组 —— 渲染层传 <root>/../.ssh 时主进程拒读', async () => {
    let readPath: string | undefined;
    const actions = makeActions({
      projectPorts: ports({
        readDir: async (p) => {
          readPath = p;
          return [];
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const out = await actions.listProjectDir({ id, path: '/w/a/../.ssh' });
    expect(out).toEqual([]);
    // 关键：**根本没去读盘**，不是读了再过滤
    expect(readPath).toBeUndefined();
  });

  it('root 里的软链指向外面时拒读 —— 字符串判定看不出来，realpath 之后必须复查', async () => {
    let readPath: string | undefined;
    const actions = makeActions({
      projectPorts: ports({
        // `<root>/escape` 其实指向 /etc
        realpath: async (p) => (p === '/w/a/escape' ? '/etc' : p),
        readDir: async (p) => {
          readPath = p;
          return [];
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    expect(await actions.listProjectDir({ id, path: '/w/a/escape' })).toEqual([]);
    // 又一次：**根本没读盘**
    expect(readPath).toBeUndefined();
  });

  /*
   * ── I1：root 自己合法地是一条软链时，树不能被错杀成空的 ──
   *
   * macOS 上 `/tmp`、`/var`、`/etc` 都是指向 `/private/...` 的软链——工作空间根
   * 落在这类目录下是完全正常的真实场景，不是攻击。以前的判定是拿**字面** root
   * 去跟 realpath 之后的结果比前缀，字面 root 与解析后的子路径永远对不上，
   * 于是整棵树读成空的。真正的边界要用 root 解析后的结果划，划完之后
   * 子路径才拿这个真实边界去复查——这条钉住"划完之后仍然能正常读"。
   */
  it('root 本身是合法软链（如 /tmp → /private/tmp）时仍能正常读树，不是被错杀成空的', async () => {
    let readPath: string | undefined;
    const actions = makeActions({
      projectPorts: ports({
        realpath: async (p) => (p.startsWith('/w/a') ? p.replace('/w/a', '/private/w/a') : p),
        readDir: async (p) => {
          readPath = p;
          return [{ name: 'src', isDirectory: true }];
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const out = await actions.listProjectDir({ id, path: '/private/w/a/docs' });
    // 展示路径仍然按字面（用户选的）目录拼，不暴露解析后的真实路径
    expect(out).toEqual([
      { name: 'src', path: '/private/w/a/docs/src', isDirectory: true, noisy: false },
    ]);
    // 但真正读盘走的是解析后的真实路径
    expect(readPath).toBe('/private/w/a/docs');
  });

  it('AGENTS.md 只写 <root>/AGENTS.md，渲染层传别的路径也没用', async () => {
    let written: { path: string; content: string } | undefined;
    const actions = makeActions({
      projectPorts: ports({
        writeTextFile: async (path, content) => {
          written = { path, content };
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    await actions.writeAgentsMemo({ id, content: '记住：报告用中文' });
    expect(written?.path).toBe('/w/a/AGENTS.md');
  });

  it('文件不存在时 readAgentsMemo 报 exists:false 而不是空串 —— 页面据此说"还没有"', async () => {
    const actions = makeActions({ projectPorts: ports({ readTextFile: async () => undefined }) });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const memo = await actions.readAgentsMemo({ id });
    expect(memo.exists).toBe(false);
    expect(memo.content).toBe('');
  });

  /*
   * ── 补充：安全边界的另一半（realpath 之后复查）不能只在"字符串就露馅"的用例上成立 ──
   *
   * 下面这组把 `listProjectDir` / `readAgentsMemo` / `writeAgentsMemo` 三个真正碰盘的
   * 动作各测两遍：realpath 解析不了（返回 undefined）与 realpath 直接抛错。
   * 两种都必须拒绝，且**读/写端口一次都不能被调用** —— 断言的是"根本没读/没写"，
   * 不是"读了/写了但结果被扔掉"，因为后一种情况下磁盘副作用已经发生了。
   */

  it('listProjectDir：realpath 解析不了（返回 undefined）时拒读，不是读了再过滤', async () => {
    let readCalled = false;
    const actions = makeActions({
      projectPorts: ports({
        realpath: async () => undefined,
        readDir: async () => {
          readCalled = true;
          return [];
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';
    expect(await actions.listProjectDir({ id, path: '/w/a/x' })).toEqual([]);
    expect(readCalled).toBe(false);
  });

  it('listProjectDir：realpath 直接抛错时同样拒读 —— 失败一律收紧，不能让异常从安全判定里漏出去', async () => {
    let readCalled = false;
    const actions = makeActions({
      projectPorts: ports({
        realpath: async () => {
          throw new Error('EACCES');
        },
        readDir: async () => {
          readCalled = true;
          return [];
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';
    expect(await actions.listProjectDir({ id, path: '/w/a/x' })).toEqual([]);
    expect(readCalled).toBe(false);
  });

  it('readAgentsMemo：root 的 realpath 落在外面时拒读，从不调用 readTextFile', async () => {
    let readCalled = false;
    const actions = makeActions({
      projectPorts: ports({
        // root 本身被 realpath 判定成落在别处（比如 root 被换成了一个软链）
        realpath: async () => '/etc',
        readTextFile: async () => {
          readCalled = true;
          return undefined;
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';
    const memo = await actions.readAgentsMemo({ id });
    expect(memo).toEqual({ exists: false, content: '' });
    expect(readCalled).toBe(false);
  });

  it('readAgentsMemo：realpath 抛错时拒读，从不调用 readTextFile', async () => {
    let readCalled = false;
    const actions = makeActions({
      projectPorts: ports({
        realpath: async () => {
          throw new Error('ENOENT');
        },
        readTextFile: async () => {
          readCalled = true;
          return undefined;
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';
    const memo = await actions.readAgentsMemo({ id });
    expect(memo).toEqual({ exists: false, content: '' });
    expect(readCalled).toBe(false);
  });

  /*
   * I1 的补充：root 解析后落在别处，但**不是**硬拦截目录时，要能读到真实的
   * 空间记忆——不能因为"root 是软链"这一件事本身就一律拒绝（那正是这条缺陷
   * 本来的样子：`realpath('/w/a') = '/private/w/a'` 时页面说"还没有空间记忆"，
   * 而 AGENTS.md 其实一直都在）。与上面 `realpath` 恒为 `/etc` 的用例对照着看：
   * 那条是"解析后落进了硬拦截目录"，仍然要拒——两条一起才说明这里判的是
   * "解析后的位置本身安不安全"，不是"root 是不是软链"。
   */
  it('readAgentsMemo：root 本身是合法软链时仍能读到记忆，不是"还没有"', async () => {
    const actions = makeActions({
      projectPorts: ports({
        realpath: async (p) => (p === '/w/a' ? '/private/w/a' : p),
        readTextFile: async (p) => (p === '/private/w/a/AGENTS.md' ? '报告一律用中文' : undefined),
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const memo = await actions.readAgentsMemo({ id });
    expect(memo).toEqual({ exists: true, content: '报告一律用中文' });
  });

  it('writeAgentsMemo：root 的 realpath 落在外面时拒写，从不调用 writeTextFile', async () => {
    let writeCalled = false;
    const actions = makeActions({
      projectPorts: ports({
        realpath: async () => '/etc',
        writeTextFile: async () => {
          writeCalled = true;
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';
    const out = await actions.writeAgentsMemo({ id, content: 'x' });
    expect(out.ok).toBe(false);
    expect(writeCalled).toBe(false);
  });

  it('writeAgentsMemo：realpath 抛错时拒写，从不调用 writeTextFile', async () => {
    let writeCalled = false;
    const actions = makeActions({
      projectPorts: ports({
        realpath: async () => {
          throw new Error('EPERM');
        },
        writeTextFile: async () => {
          writeCalled = true;
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';
    const out = await actions.writeAgentsMemo({ id, content: 'x' });
    expect(out.ok).toBe(false);
    expect(writeCalled).toBe(false);
  });

  it('writeAgentsMemo：root 本身是合法软链时仍能正常写入', async () => {
    const written: { path: string; content: string }[] = [];
    const actions = makeActions({
      projectPorts: ports({
        realpath: async (p) => (p === '/w/a' ? '/private/w/a' : p),
        writeTextFile: async (path, content) => {
          written.push({ path, content });
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const out = await actions.writeAgentsMemo({ id, content: '记住：报告用中文' });
    expect(out).toEqual({ ok: true });
    expect(written).toEqual([{ path: '/private/w/a/AGENTS.md', content: '记住：报告用中文' }]);
  });

  /*
   * ── 补充：`<root>/AGENTS.md` 自己是软链时必须拒绝（2026-09-08 Task 8 修复的缺陷）──
   *
   * 此前只 realpath 了 root、验过父目录就直接拼 `/AGENTS.md`，
   * 而"父目录没越界"完全不能说明最后一段本身安全——它自己可以是一条软链，
   * 读会跟随、写更会跟随（悬空软链甚至会被写出目标）。
   * 下面这组断言的是**读/写端口一次都没被调用**，不是"调用了但结果被扔掉"——
   * 后一种情况下磁盘副作用（读到了机密内容、写穿了目标）已经发生了。
   */

  it('AGENTS.md 本身是软链时 readAgentsMemo 拒绝，从不调用 readTextFile', async () => {
    const readTextFile = vi.fn(async () => '有效载荷');
    const isSymlink = vi.fn(async (p: string) => p === '/w/a/AGENTS.md');
    const actions = makeActions({ projectPorts: ports({ readTextFile, isSymlink }) });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const memo = await actions.readAgentsMemo({ id });
    expect(memo).toEqual({ exists: false, content: '' });
    expect(readTextFile).not.toHaveBeenCalled();
  });

  it('AGENTS.md 本身是软链时 writeAgentsMemo 拒绝，从不调用 writeTextFile', async () => {
    const writeTextFile = vi.fn(async () => {});
    const isSymlink = vi.fn(async (p: string) => p === '/w/a/AGENTS.md');
    const actions = makeActions({ projectPorts: ports({ writeTextFile, isSymlink }) });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const out = await actions.writeAgentsMemo({ id, content: 'x' });
    expect(out.ok).toBe(false);
    expect(writeTextFile).not.toHaveBeenCalled();
  });

  it('AGENTS.md 不存在时 writeAgentsMemo 照常成功——首次创建不能被这条新规则挡住', async () => {
    const writeTextFile = vi.fn(async () => {});
    // isSymlink 对不存在的路径答"不是"（对应真实现里的 ENOENT 分支）
    const actions = makeActions({
      projectPorts: ports({ writeTextFile, isSymlink: async () => false }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const out = await actions.writeAgentsMemo({ id, content: '第一次写' });
    expect(out.ok).toBe(true);
    expect(writeTextFile).toHaveBeenCalledTimes(1);
  });

  it('isSymlink 判定本身抛错时 writeAgentsMemo 拒绝——失败一律收紧，不能让异常漏过安全判定', async () => {
    const writeTextFile = vi.fn(async () => {});
    const actions = makeActions({
      projectPorts: ports({
        writeTextFile,
        isSymlink: async () => {
          throw new Error('EACCES');
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const out = await actions.writeAgentsMemo({ id, content: 'x' });
    expect(out.ok).toBe(false);
    expect(writeTextFile).not.toHaveBeenCalled();
  });

  /*
   * ── C3：`ports.writeTextFile` 抛错时必须被接住，变成一句人话，而不是
   * 一个没人处理的 rejection ──
   *
   * 以前 `writeAgentsMemo` 直接 `await ports.writeTextFile(...)`，没有 try/catch——
   * `EACCES`/`ENOSPC` 会原样从这个动作里抛出去。这条钉住两件事：不抛错
   * （`await actions.writeAgentsMemo(...)` 不 reject），且 `refused` 是一句能看懂
   * 的话，不是把系统报错原文（带着完整路径）回显出去。
   */
  it('writeAgentsMemo：写盘本身失败时被接住，返回 refused 而不是抛出 rejection', async () => {
    const actions = makeActions({
      projectPorts: ports({
        writeTextFile: async () => {
          const err = new Error(
            "EACCES: permission denied, open '/w/a/AGENTS.md'",
          ) as NodeJS.ErrnoException;
          err.code = 'EACCES';
          throw err;
        },
      }),
    });
    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    const id = created.projects[0]?.id ?? '';

    const out = await actions.writeAgentsMemo({ id, content: 'x' });
    expect(out.ok).toBe(false);
    expect(out.refused).toBeTruthy();
    // 不回显系统报错原文——那条里带着完整路径
    expect(out.refused).not.toContain('/w/a');
  });
});

/*
 * ── C2：产物计数要看到完整的版本链，不能只喂 PRESENT-only 的 200 条 feed ──
 *
 * `cards.ts` 的 `buildProjectCard` 早就是对的（先按 path 折成最高 version 那一行，
 * 再看是不是 PRESENT），但一直喂给它的是 `listAllPresent()`——那个方法专门为
 * 资料库写的，只挑 `PRESENT`、按 200 条封顶，MISSING 的那一行永远进不来。
 * 这里不 mock `pageData`（`renderer-bridge.test.ts` 以前从来没提供过它，这正是
 * 这条缺陷一直没被抓到的原因），而是接一个真实的 `ArtifactRepo`，验证
 * "建了又删"的文件（v1 PRESENT + v2 MISSING）折算出来的 `artifactCount` 是 0。
 */
describe('C2：artifactCount 要看完整版本链（真实 pageData 集成）', () => {
  it('v1-PRESENT、v2-MISSING 的产物链，artifactCount 是 0，不是 1', async () => {
    const store = memoryStore();
    const artifacts = createArtifactRepo(store.db);
    artifacts.insert({
      id: 'a1',
      path: '/w/a/report.docx',
      artifactType: 'document',
      outputFormat: 'docx',
      title: 'report',
      operationKind: 'create',
      version: 1,
      sourceSignal: 'SKILL_REPORT',
      fileState: 'PRESENT',
      createdAt: 1,
    });
    // 同一个文件后来被删了：版本链的头是 v2 MISSING，v1 那行还在表里
    artifacts.insert({
      id: 'a2',
      path: '/w/a/report.docx',
      artifactType: 'document',
      outputFormat: 'docx',
      title: 'report',
      operationKind: 'delete',
      version: 2,
      sourceSignal: 'FS_WATCH',
      fileState: 'MISSING',
      createdAt: 2,
    });

    const actions = createRendererActions({
      appName: 'EvoWork',
      appVersion: '0.0.0',
      store,
      adapter: fakeAdapter(),
      projectPorts: ports(),
      pageData: {
        // 真正的接线在 service-host.ts：`listArtifacts: () => services.artifacts.listAllForProjects()`
        listArtifacts: () => artifacts.listAllForProjects(),
        listAutomations: () => [],
        listRuns: () => [],
        listAudit: () => [],
        auditOldestAt: () => undefined,
        deviceId: 'd1',
        deviceName: '这台电脑',
      },
    });

    const created = await actions.createProject({ name: 'A', path: '/w/a' });
    expect(created.projects[0]?.artifactCount).toBe(0);
  });
});

describe('工作空间只有一处真源（spec §2.2）', () => {
  it('getStartup 的 workspaces 全部来自 project_local', async () => {
    const actions = makeActions({ projectPorts: ports() });
    await actions.createProject({ name: '季度汇报', path: '/w/q3' });

    const startup = await actions.getStartup();
    expect(startup.workspaces.map((w) => w.name)).toEqual(['季度汇报']);
    expect(startup.workspaces[0]?.path).toBe('/w/q3');
  });

  it('getStartup 带上帮我批准可用性与 Windows 完全访问停用原因（Q45 / Q26）', async () => {
    const actions = makeActions({
      platform: 'win32',
      approvalsReviewerAvailable: false,
    });
    const startup = await actions.getStartup();
    expect(startup.approvalsReviewerAvailable).toBe(false);
    expect(startup.fullAccessAllowed).toBe(false);
    expect(startup.fullAccessDisabledReason).toContain('还没有评估结论');
  });

  it('pickWorkspace 选完就建成空间 —— 首运行第②步选的目录必须活到下次启动', async () => {
    const actions = makeActions({
      projectPorts: ports({ pickDirectory: async () => '/w/picked' }),
    });
    const picked = await actions.pickWorkspace();
    expect(picked.path).toBe('/w/picked');

    const startup = await actions.getStartup();
    expect(startup.workspaces.map((w) => w.path)).toContain('/w/picked');
  });

  /*
   * 取消不该带上 `refused`——取消是"如实无话可说"，不是被拒绝。
   * 这条测试与下面「硬拦截目录被拒」那条一起，划出取消与拒绝的分界。
   */
  it('取消选择不建空间，也不带 refused —— 取消没有话可说', async () => {
    const actions = makeActions({ projectPorts: ports({ pickDirectory: async () => undefined }) });
    const picked = await actions.pickWorkspace();
    expect(picked).toEqual({});
    expect(picked.refused).toBeUndefined();

    const startup = await actions.getStartup();
    expect(startup.workspaces).toHaveLength(0);
  });

  /*
   * ── 补充：首运行历史上是唯一不过路径闸门的入口 ──
   *
   * `pickWorkspace` 以前直接落 `meta`，从不调 `classifyPath`；`createProject` /
   * `importProject` 都过闸门，首运行单独绕过去。这条测试证明改完之后
   * 三个入口一致：选中一个硬拦截目录（如 `~/.ssh`）既不建空间，
   * 也不能让调用方把它当成"选成功了"。
   *
   * 同时证明拒绝与取消**不再共用同一个 `{}`**：拒绝要带回
   * `createProjectImpl` 拼好的那句人话，取消才是真的什么都没有。
   * 这正是本条修复要拆开的两件事——以前两者都返回 `{}`，
   * 调用方分不清"用户没选"和"选了但被拦下"，界面上表现成按钮没反应。
   */
  it('首运行选中硬拦截目录被拒——不建空间，也带回一句能看懂的拒绝理由', async () => {
    const actions = makeActions({
      projectPorts: ports({ pickDirectory: async () => '/Users/li/.ssh' }),
    });
    const picked = await actions.pickWorkspace();
    expect(picked.path).toBeUndefined();
    expect(picked.refused).toBeTruthy();

    const startup = await actions.getStartup();
    expect(startup.workspaces).toHaveLength(0);
  });
});

/*
 * 追问审批卡的字段名是 **`questions[]`**，不是 `question`
 * （`v2/item.rs:1744-1753`）。读错不会报错，表现是卡片写着「需要你回答」、
 * 底下一个字都没有 —— 用户只能对着一个空框猜。
 */
describe('命令审批卡要说清为什么（10 §3.2 必填，2026-09-28 外部测试 A1 / D1-3）', () => {
  const command = (params: Record<string, unknown>) =>
    toApprovalView(
      {
        id: 'apv_cmd',
        kind: 'command' as const,
        threadId: 't1',
        receivedAtMs: 0,
        unattended: false,
        params: { threadId: 't1', cwd: '/w', ...params },
      },
      true,
      0,
    );

  it('内核没给理由（危险命令启发式）→ 用命令判定补上，而不是让卡片说「建议先拒绝」', () => {
    const view = command({ command: "/bin/zsh -lc 'rm -f build_docx.py verify_docx.py'" });
    expect(view.reason).toContain('删除文件');
    expect(view.impact).toContain('删除文件');
  });

  it('我们自己那条删除规则被内核包了一层英文 → 只留中文理由', () => {
    const view = command({
      command: "/bin/zsh -lc 'rm inputs/D1_important.xlsx'",
      reason: '`rm inputs/D1_important.xlsx` requires approval: 这个命令会删除文件',
    });
    expect(view.reason).not.toContain('requires approval');
    expect(view.reason).toContain('删除文件');
  });

  it('模型为越过沙箱写的用途原样保留：那是它在说为什么要这么做', () => {
    const view = command({
      command: "/bin/zsh -lc 'cat ~/Downloads/invoice.pdf'",
      reason: '读取你提到的发票文件',
    });
    expect(view.reason).toBe('读取你提到的发票文件');
  });

  it('删除命令不给「本次任务内都允许」（10 §3.3），别的命令照旧给', () => {
    expect(command({ command: "/bin/zsh -lc 'rm a.txt'" }).allowAcceptForSession).toBe(false);
    expect(command({ command: "/bin/zsh -lc 'pip install openpyxl'" }).allowAcceptForSession).toBe(
      true,
    );
  });
});

describe('审批卡视图对得上内核的字段名', () => {
  const base = {
    id: 'apv_1',
    kind: 'userInput' as const,
    threadId: 't1',
    receivedAtMs: 0,
    unattended: false,
  };

  it('一组追问全部带给卡片，不是只带第一道', () => {
    const view = toApprovalView(
      {
        ...base,
        params: {
          threadId: 't1',
          questions: [
            { id: 'q1', question: '用哪个季度？', options: null },
            { id: 'q2', question: '发给谁？', options: null, isSecret: false },
            { id: 'q3', question: '粘贴令牌', options: null, isSecret: true },
          ],
        },
      },
      false,
      0,
    );
    expect(view.questions?.map((q) => q.id)).toEqual(['q1', 'q2', 'q3']);
    // isSecret 必须传下去：卡片据此换成不回显的输入框
    expect(view.questions?.[2]?.isSecret).toBe(true);
    expect(view.questions?.[1]?.isSecret).toBeUndefined();
  });

  it('追问的问题与选项来自 questions[]，而不是不存在的 params.question', () => {
    const view = toApprovalView(
      {
        ...base,
        params: {
          threadId: 't1',
          turnId: 'turn1',
          itemId: 'i1',
          isBlocking: true,
          questions: [
            {
              id: 'q_quarter',
              header: '数据范围',
              question: '用哪个季度的数据？',
              isOther: false,
              isSecret: false,
              options: [
                { label: '2026Q1', description: '' },
                { label: '2026Q2', description: '' },
              ],
            },
          ],
        },
      },
      false,
      0,
    );

    expect(view.questions?.[0]?.question).toBe('用哪个季度的数据？');
    // 选项**没有 id**，身份就是 label —— 回答也是按这个字符串回去的
    expect(view.questions?.[0]?.options).toEqual([{ label: '2026Q1' }, { label: '2026Q2' }]);
  });

  it('自由作答的追问没有选项，但问题仍要出得来', () => {
    const view = toApprovalView(
      {
        ...base,
        params: {
          threadId: 't1',
          questions: [{ id: 'q1', question: '收件人是谁？', options: null }],
        },
      },
      false,
      0,
    );
    expect(view.questions?.[0]?.question).toBe('收件人是谁？');
    expect(view.questions?.[0]?.options).toBeUndefined();
  });

  it('审批范围按内核 entries 展示普通路径、特殊目录、子路径和排除项', () => {
    const view = toApprovalView(
      {
        ...base,
        kind: 'permissions',
        params: {
          permissions: {
            fileSystem: {
              read: ['/旧清单'],
              entries: [
                { access: 'read', path: { type: 'path', path: '/data' } },
                {
                  access: 'write',
                  path: { type: 'special', value: { kind: 'project_roots', subpath: 'out' } },
                },
                { access: 'write', path: { type: 'special', value: { kind: 'tmpdir' } } },
                { access: 'deny', path: { type: 'glob_pattern', pattern: '**/.git' } },
              ],
            },
          },
        },
      },
      true,
      0,
    );
    expect(view.paths).toEqual([
      { path: '/data', access: '读取' },
      { path: '项目根目录 / out', access: '写入' },
      { path: '系统临时目录', access: '写入' },
      { path: '**/.git', access: '禁止' },
    ]);
  });

  it('权限提升卡映射路径与网络范围，且连接器公开研究选项带中文标签', () => {
    const permView = toApprovalView(
      {
        ...base,
        kind: 'permissions',
        params: {
          threadId: 't1',
          reason: '读取下载目录里的发票并访问接口',
          permissions: {
            fileSystem: { read: ['~/Downloads/invoices'], write: ['~/Desktop/out'] },
            network: { enabled: true },
          },
        },
      },
      true,
      0,
    );
    expect(permView.paths).toEqual([
      { path: '~/Downloads/invoices', access: '读取' },
      { path: '~/Desktop/out', access: '写入' },
    ]);
    expect(permView.networkTargets).toEqual(['互联网访问']);
    expect(permView.allowAcceptForSession).toBe(true);

    const mcpView = toApprovalView(
      {
        ...base,
        kind: 'mcp',
        params: {
          mode: 'form',
          serverName: 'browser',
          message: '允许读取和操作网站 https://www.bing.com？',
          requestedSchema: {
            type: 'object',
            properties: { scope: { type: 'string', enum: ['research_task', 'confirm', 'deny'] } },
            required: ['scope'],
          },
        },
      },
      false,
      0,
    );
    expect(mcpView.options).toEqual([
      { id: 'research_task', label: '本任务允许公开网页研究' },
      { id: 'confirm', label: '确认本次动作' },
      { id: 'deny', label: '不允许' },
    ]);
  });
});

describe('选择文件夹创建/复用项目', () => {
  it('同一目录并发选择和软链别名只创建一个项目，返回同一 id', async () => {
    const mirrorProjectCreate = vi.fn(async () => 'kernel-project');
    const actions = makeActions({
      adapter: fakeAdapter({ mirrorProjectCreate }),
      projectPorts: ports({ realpath: async (path) => (path === '/alias' ? '/w/repo' : path) }),
    });
    const [first, second] = await Promise.all([
      actions.createProject({ name: 'Repo', path: '/w/repo' }),
      actions.createProject({ name: 'Other', path: '/alias' }),
    ]);
    expect(first.projectId).toBe(second.projectId);
    expect(second.reused).toBe(true);
    expect((await actions.listProjects()).projects).toHaveLength(1);
    expect(mirrorProjectCreate).toHaveBeenCalledTimes(1);
  });
  it('软链指向主目录时拒绝，项目表没有新行', async () => {
    const actions = makeActions({
      projectPorts: ports({ realpath: async (path) => (path === '/alias' ? '/Users/li' : path) }),
    });
    const result = await actions.createProject({ name: 'Repo', path: '/alias' });
    expect(result.ok).toBe(false);
    expect(result.refused).toContain('范围过大');
    expect((await actions.listProjects()).projects).toHaveLength(0);
  });
  it('镜像失败后的复用会用原幂等键补偿，既有项目名称不被改写', async () => {
    const mirrorProjectCreate = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('kernel-id');
    const actions = makeActions({
      adapter: fakeAdapter({ mirrorProjectCreate }),
      projectPorts: ports(),
    });
    const first = await actions.createProject({ name: '自定义名', path: '/w/repo' });
    const second = await actions.createProject({ name: '新名字', path: '/w/repo' });
    expect(second.reused).toBe(true);
    expect(second.projects.map((project) => project.name)).toEqual(['自定义名']);
    expect(mirrorProjectCreate.mock.calls[0]?.[0].idempotencyKey).toBe(first.projectId);
    expect(mirrorProjectCreate.mock.calls[1]?.[0].idempotencyKey).toBe(first.projectId);
  });
});

describe('持久发送恢复接缝', () => {
  it('界面未确认前保存待确认负载，宿主动作重建仍能取回，确认后才删除', async () => {
    const store = memoryStore();
    try {
      store.db
        .prepare(
          "INSERT INTO thread_projection(thread_id,cwd,derived_status) VALUES ('t1','/w','idle')",
        )
        .run();
      let finish!: (value: { queued: boolean; degradations: readonly string[] }) => void;
      const sendMessage = vi.fn(
        () =>
          new Promise<{ queued: boolean; degradations: readonly string[] }>((resolve) => {
            finish = resolve;
          }),
      );
      const adapter = fakeAdapter({ sendMessage });
      const actions = makeActions({ store, adapter });
      const payload = {
        draftId: 'draft-durable',
        submissionId: 'send-durable',
        threadId: 't1',
        text: '持久负载',
      };
      const sending = actions.send(payload);
      await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
      const restored = makeActions({ store, adapter });
      expect(await restored.getPendingSend()).toEqual(payload);
      finish({ queued: true, degradations: [] });
      await sending;
      expect(await restored.getPendingSend()).toEqual(payload);
      await restored.acknowledgeSend({ submissionId: payload.submissionId });
      expect(await restored.getPendingSend()).toBeUndefined();
    } finally {
      store.close();
    }
  });
  it('纯本机队列变化也会经事件翻译抵达界面，无需等待新回合', () => {
    const translate = createEventTranslator(
      fakeStore(() => row()),
      () => 0,
    );
    expect(translate({ type: 'queue-changed', threadId: 't1' })).toEqual([
      { type: 'queue-changed', taskId: 't1' },
    ]);
  });
});

it('无有效目录的任务拒绝投递，也不持久保存其草稿恢复正文', async () => {
  const store = memoryStore();
  try {
    const actions = makeActions({ store });
    await expect(
      actions.send({
        threadId: 'not-persistent',
        submissionId: 'rejected',
        draftId: 'draft',
        text: '不应留存',
      }),
    ).rejects.toThrow('任务没有有效目录');
    expect(await actions.getPendingSend()).toBeUndefined();
  } finally {
    store.close();
  }
});

it('子任务投影通知只携带该父任务的完整子任务元数据', () => {
  const store = memoryStore();
  store.db
    .prepare(
      'INSERT INTO thread_projection (thread_id,parent_thread_id,derived_status,title) VALUES (?, ?, ?, ?)',
    )
    .run('event-child', 'event-root', 'pending', '投影子任务');
  store.db
    .prepare(
      'INSERT INTO thread_projection (thread_id,parent_thread_id,derived_status,title) VALUES (?, ?, ?, ?)',
    )
    .run('unrelated-child', 'other-root', 'pending', '其他子任务');
  const translate = createEventTranslator(store, () => 1000);
  expect(translate({ type: 'subtasks-changed', threadId: 'event-root' })).toEqual([
    {
      type: 'subtasks-changed',
      taskId: 'event-root',
      subtasks: [
        expect.objectContaining({
          id: 'event-child',
          parentThreadId: 'event-root',
          status: 'pending',
          title: '投影子任务',
        }),
      ],
    },
  ]);
});

it('token-usage 事件翻译为渲染层会话用量，且 openTask 恢复投影表累计用量', async () => {
  const store = memoryStore();
  try {
    store.db
      .prepare(
        'INSERT INTO thread_projection (thread_id,derived_status,token_input,token_output,token_cached) VALUES (?, ?, ?, ?, ?)',
      )
      .run('t-usage', 'completed', 15188, 12, 3200);
    const translate = createEventTranslator(store, () => 1000);
    expect(
      translate({
        type: 'token-usage',
        threadId: 't-usage',
        usage: {
          total: {
            inputTokens: 15188,
            cachedInputTokens: 3200,
            outputTokens: 12,
            reasoningOutputTokens: 4,
            totalTokens: 15200,
          },
          last: {},
        },
      }),
    ).toEqual([
      {
        type: 'token-usage',
        taskId: 't-usage',
        usage: {
          inputTokens: 15188,
          cachedInputTokens: 3200,
          outputTokens: 12,
          reasoningOutputTokens: 4,
          totalTokens: 15200,
        },
      },
    ]);

    const actions = makeActions({
      store,
      adapter: fakeAdapter({
        openTask: vi.fn(async () => ({
          cached: [],
          items: Promise.resolve([]),
          latestTurn: Promise.resolve(undefined),
          turns: Promise.resolve([]),
        })),
      }),
    });
    const opened = await actions.openTask({ threadId: 't-usage' });
    expect(opened.tokenUsage).toEqual({
      inputTokens: 15188,
      cachedInputTokens: 3200,
      outputTokens: 12,
      totalTokens: 15200,
    });
  } finally {
    store.close();
  }
});
