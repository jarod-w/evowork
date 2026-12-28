import type { FilePreviewView, OpenTaskResult } from '../src/shared/ipc.js';
/**
 * 渲染进程外壳（`app.tsx`）。
 *
 * 盯两件事：**首页不创建 Thread**（发送后才有任务、才切页），
 * 以及流式增量按 id 合并 —— 后者做错的表现是同一条消息在对话里出现两次。
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Adapter } from '@evowork/kernel-adapter';
import { openStore } from '@evowork/store';

import type {
  CatalogDataView,
  ModelAccessView,
  ModelCatalogResult,
  ModelOptionView,
  RendererEvent,
  StartupInfo,
} from '../src/shared/ipc.js';
import {
  App,
  applyHistory,
  changedFilesFromItems,
  lastUserMessageRequest,
  actionErrorText,
  turnFailureCopy,
  mergeItem,
  reconcileComposerReferences,
  rootTaskFor,
  type EvoworkBridge,
} from '../src/renderer/app.js';

import { newSingleAgent } from '../src/renderer/views/agent-workspace-state.js';

describe('子代理交互归属根任务', () => {
  it('沿完整父链解析根任务，缺链或循环时不猜', () => {
    const tasks = [
      {
        id: 'root',
        title: '根任务',
        status: 'running' as const,
        timeLabel: '刚刚',
        updatedAt: 3,
        sectionId: 'ungrouped',
      },
      {
        id: 'child',
        title: '子任务',
        status: 'running' as const,
        timeLabel: '刚刚',
        updatedAt: 2,
        sectionId: 'ungrouped',
        parentThreadId: 'root',
      },
      {
        id: 'grandchild',
        title: '孙任务',
        status: 'idle' as const,
        timeLabel: '刚刚',
        updatedAt: 1,
        sectionId: 'ungrouped',
        parentThreadId: 'child',
      },
    ];
    expect(rootTaskFor(tasks, 'grandchild')?.id).toBe('root');
    expect(
      rootTaskFor(
        [
          ...tasks,
          {
            ...tasks[0]!,
            id: 'orphan',
            parentThreadId: 'missing',
          },
        ],
        'orphan',
      ),
    ).toBeUndefined();
  });
});
import { createRendererActions } from '../src/main/renderer-bridge.js';
import { TOAST_AUTO_DISMISS_MS } from '../src/renderer/components/panels.js';

const STARTUP: StartupInfo = {
  appName: 'EvoWork',
  appVersion: '0.0.0',
  userName: '本机用户',
  scenarios: [{ id: 'office', name: '日常办公', chips: [], defaults: {} }],
  permissions: [{ id: 'evowork-workspace', label: 'evowork-workspace', allowed: true }],
  cases: [],
  workspaces: [],
  onboarded: true,
  tasks: [],
};

describe('任务内的技能发现', () => {
  it.each(['presentations', 'goal', 'import', 'memories'])(
    '从 / 选择技能 %s 后编辑并发送，保持技能绑定且不执行本地操作',
    async (name) => {
      const { bridge } = fakeBridge({
        getComposerContext: vi.fn(async () => ({
          mentions: [
            {
              id: `skill:${name}`,
              label: name,
              name,
              category: 'skill' as const,
              insertAs: 'skill' as const,
              path: `/skills/${name}/SKILL.md`,
            },
          ],
          commands: [],
        })),
      });
      render(<App bridge={bridge} />);
      const box = await screen.findByLabelText('需求输入');
      fireEvent.change(box, { target: { value: `/${name}` } });
      fireEvent.click(await screen.findByRole('option', { name: `${name}技能` }));
      const token = name === 'presentations' ? `/${name}` : `/skills/${name}`;
      expect(box).toHaveProperty('value', `${token} `);
      fireEvent.change(box, { target: { value: `${token} 请处理这份材料` } });
      fireEvent.keyDown(box, { key: 'Enter' });
      await waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({
            text: `${token} 请处理这份材料`,
            references: [{ type: 'skill', name, path: `/skills/${name}/SKILL.md` }],
          }),
        ),
      );
    },
  );

  it('切换任务后，旧技能查询迟到不能覆盖当前任务的候选', async () => {
    const skillContext = (name: string) => ({
      mentions: [
        {
          id: `skill:${name}`,
          label: name,
          name,
          category: 'skill' as const,
          insertAs: 'skill' as const,
          path: `/${name}/SKILL.md`,
        },
      ],
      commands: [],
    });
    let finishOld!: (context: ReturnType<typeof skillContext>) => void;
    const getComposerContext = vi.fn(async (input: { threadId?: string }) => {
      if (input.threadId === 'old')
        return new Promise<ReturnType<typeof skillContext>>((resolve) => {
          finishOld = resolve;
        });
      return input.threadId === 'new' ? skillContext('new-coach') : { mentions: [], commands: [] };
    });
    const { bridge } = fakeBridge({
      getComposerContext,
      getStartup: async () => ({
        ...STARTUP,
        tasks: ['old', 'new'].map((id) => ({
          id,
          title: `${id}任务`,
          status: 'idle' as const,
          timeLabel: '刚刚',
          updatedAt: Date.now(),
          sectionId: 'ungrouped',
          cwd: `/${id}`,
        })),
      }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('old任务'));
    await waitFor(() => expect(finishOld).toBeDefined());
    fireEvent.click(screen.getByText('new任务'));
    await waitFor(() => expect(getComposerContext).toHaveBeenLastCalledWith({ threadId: 'new' }));
    await act(async () => {
      finishOld(skillContext('old-coach'));
    });
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '/' } });
    expect(await screen.findByRole('option', { name: /new-coach/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /old-coach/ })).toBeNull();
  });

  it.each(['skills-changed', 'turn-completed'] as const)(
    '无项目任务在 %s 后能在 / 中选到新增技能并发送绑定',
    async (eventType) => {
      let installed = false;
      const getComposerContext = vi.fn(async (input: { threadId?: string }) => ({
        mentions:
          input.threadId === 'standalone' && installed
            ? [
                {
                  id: 'skill:coach',
                  label: '工作教练',
                  name: 'evowork-task-coach',
                  category: 'skill' as const,
                  insertAs: 'skill' as const,
                  path: '/task/.agents/skills/evowork-task-coach/SKILL.md',
                },
              ]
            : [],
        commands: [],
      }));
      const { bridge, emit } = fakeBridge({
        getComposerContext,
        getStartup: async () => ({
          ...STARTUP,
          tasks: [
            {
              id: 'standalone',
              title: '独立任务',
              status: 'idle',
              timeLabel: '刚刚',
              updatedAt: Date.now(),
              sectionId: 'ungrouped',
              cwd: '/task',
            },
          ],
        }),
      });
      render(<App bridge={bridge} />);
      fireEvent.click(await screen.findByText('独立任务'));
      await waitFor(() =>
        expect(getComposerContext).toHaveBeenLastCalledWith({ threadId: 'standalone' }),
      );
      installed = true;
      await act(async () => {
        emit.ui?.(
          eventType === 'skills-changed'
            ? { type: eventType }
            : {
                type: eventType,
                taskId: 'standalone',
                turnId: 'import-skill',
                status: 'completed',
              },
        );
      });
      expect(getComposerContext).toHaveBeenLastCalledWith({
        threadId: 'standalone',
        forceReload: true,
      });
      fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '/' } });
      expect(await screen.findByRole('option', { name: /工作教练/ })).toBeTruthy();
      fireEvent.click(screen.getByRole('option', { name: /工作教练/ }));
      expect((screen.getByLabelText('需求输入') as HTMLTextAreaElement).value).toContain(
        '/工作教练',
      );
      fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
      await waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({
            threadId: 'standalone',
            references: [
              expect.objectContaining({
                type: 'skill',
                name: 'evowork-task-coach',
                path: '/task/.agents/skills/evowork-task-coach/SKILL.md',
              }),
            ],
          }),
        ),
      );
    },
  );
});

function sampleCatalog(): CatalogDataView {
  const skills = (
    [
      ['documents', '文档', '生成文档'],
      ['spreadsheets', '表格', '生成表格'],
      ['presentations', '幻灯片', '生成幻灯片'],
      ['charts', '图表', '画一张图'],
    ] as const
  ).map(([id, name, description]) => ({
    id,
    name,
    description,
    category: '办公',
    source: 'official' as const,
    sourceLabel: '官方内置',
    installed: true,
    featured: true,
    riskLevel: 'p1' as const,
    riskLabel: '需注意',
    findings: ['会执行脚本'],
    defaultPrompt: `用${name}`,
  }));
  return {
    skills,
    connectors: [
      {
        id: 'browser',
        name: '浏览器',
        kind: 'official',
        transport: 'stdio',
        trusted: false,
        status: 'untrusted',
        category: 'browser',
        toolPolicy: {},
      },
    ],
    experts: [],
    apps: skills.map((s) => ({
      id: `skill:${s.id}`,
      kind: 'skill' as const,
      displayName: s.name,
      description: s.description,
      category: s.category,
      defaultPrompt: s.defaultPrompt,
    })),
  };
}

/** 网关目录里的两个模型。**能力位刻意不同** —— 下拉要能画出"这个不支持读图"。 */
const MODELS: readonly ModelOptionView[] = [
  {
    id: 'evowork/deepseek-v4-flash',
    label: 'deepseek/deepseek-v4-flash',
    provider: 'deepseek',
    capabilities: [
      { id: 'reasoning', label: '推理', available: true },
      { id: 'image-input', label: '读图', available: false },
      { id: 'parallel-tools', label: '并行工具', available: true },
    ],
    notices: ['这个模型不支持图片输入，可切换模型。'],
    credentialSource: 'byok',
    verified: true,
  },
  {
    id: 'evowork/kimi-k3',
    label: 'moonshot/kimi-k3',
    provider: 'moonshot',
    capabilities: [
      { id: 'reasoning', label: '推理', available: true },
      { id: 'image-input', label: '读图', available: true },
      { id: 'parallel-tools', label: '并行工具', available: true },
    ],
    notices: [],
    credentialSource: 'byok',
    verified: true,
  },
];

/** 设置页的默认视图。**没有任何密钥字段** —— 那个类型里就没有（11 §12 第 2 条） */
const ACCESS: ModelAccessView = {
  mode: 'local',
  secretBackend: 'keychain',
  providers: [
    { id: 'deepseek', label: 'DeepSeek', saved: true, last4: '3f9a' },
    { id: 'moonshot', label: 'Kimi（Moonshot）', saved: false },
    { id: 'zhipu', label: 'GLM（智谱）', saved: false },
  ],
  customModels: [],
  models: MODELS,
  allowCustomModels: true,
  signedIn: false,
};

function fakeBridge(over: Partial<EvoworkBridge> = {}) {
  const emit: { ui?: (e: RendererEvent) => void } = {};
  const bridge: EvoworkBridge = {
    onUiEvent: (handler) => {
      emit.ui = handler;
      return () => undefined;
    },
    onNotice: () => () => undefined,
    onPendingApprovals: () => () => undefined,
    onDegrade: () => () => undefined,
    send: vi.fn(async () => ({ threadId: 't1' })),
    setTaskMode: vi.fn(async () => undefined),
    interrupt: vi.fn(async () => undefined),
    decideApproval: vi.fn(async () => undefined),
    rowAction: vi.fn(async () => undefined),
    refreshVisible: vi.fn(async () => undefined),
    // 真桥一直有它。默认给个空的：渲染层用 `?.` 调，不给的话大多数测试里它是个空操作，
    // 而「挂载时领一次」正是主进程判断渲染层订阅好了没有的依据（02 §8）
    takeDeeplink: vi.fn(async () => null),
    openTask: vi.fn(async () => ({ items: [] })),
    getTaskResults: vi.fn(async () => ({ artifacts: [] })),
    getComposerContext: vi.fn(async () => ({
      mentions: sampleCatalog().skills.map((skill) => ({
        id: `skill:/skills/${skill.id}/SKILL.md`,
        label: skill.name,
        name: skill.id,
        category: 'skill' as const,
        insertAs: 'skill' as const,
        path: `/skills/${skill.id}/SKILL.md`,
      })),
      commands: [
        { id: 'memories', label: 'memories · 记忆设置', kind: 'local' as const },
        { id: 'new-task', label: 'new · 新建任务', kind: 'local' as const },
        { id: 'clear', label: 'clear · 清空输入', kind: 'local' as const },
      ],
    })),
    openResultFile: vi.fn(async () => undefined),
    readTaskFilePreview: vi.fn(async () => ({
      name: 'file.txt',
      kind: 'text' as const,
      content: '',
    })),
    getStartup: async () => STARTUP,
    listModels: vi.fn(async () => ({ models: MODELS })),
    applyModelAccess: vi.fn(async () => ({ models: MODELS })),
    getLibrary: vi.fn(async () => ({ rows: [] })),
    getAutomations: vi.fn(async () => ({ automations: [], runs: {}, deviceName: '这台电脑' })),
    getAudit: vi.fn(async () => ({ records: [], retentionDays: 90, retentionWarningDays: 7 })),
    pickWorkspace: vi.fn(async () => ({ path: '/Users/x/work' })),
    pickProjectDirectory: vi.fn(async () => ({ path: '/Users/x/work' })),
    completeOnboarding: vi.fn(async () => undefined),
    /*
     * 模拟未准备的办公组件，用于覆盖设置中的修复状态。
     */
    getRuntimeStatus: vi.fn(async () => ({
      installed: false,
      missing: ['docx', 'openpyxl', 'pptx', 'pdfplumber', 'matplotlib'],
      supported: true,
      downloadSize: '约 43 MB',
    })),
    installOfficeRuntime: vi.fn(async () => ({ ok: true })),
    onRuntimeProgress: () => () => undefined,
    listProjects: vi.fn(async () => ({ projects: [] })),
    createProject: vi.fn(async () => ({ ok: true, projects: [] })),
    importProject: vi.fn(async () => ({ ok: true, projects: [] })),
    renameProject: vi.fn(async () => ({ ok: true, projects: [] })),
    removeProject: vi.fn(async () => ({ ok: true, projects: [] })),
    openProjectFolder: vi.fn(async () => undefined),
    readProjectDetail: vi.fn(async () => null),
    listProjectDir: vi.fn(async () => []),
    readAgentsMemo: vi.fn(async () => ({ exists: false, content: '' })),
    writeAgentsMemo: vi.fn(async () => ({ ok: true })),
    getCatalog: vi.fn(async () => sampleCatalog()),
    installSkill: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    uninstallSkill: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    setSkillEnabled: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    installPluginBundle: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    uninstallPluginBundle: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    addConnector: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    trustConnector: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    authorizeConnector: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    setConnectorToolPolicy: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    removeConnector: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    createExpert: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    removeExpert: vi.fn(async () => ({ ok: true, catalog: sampleCatalog() })),
    /*
     * 设置页（M10a）。默认是**这台机器的常见状态**：钥匙串可用、配了一家密钥、
     * 没有自定义模型、未登录（Q30=A 下未登录是常态而不是待修复状态）。
     */
    getModelAccess: vi.fn(async () => ({ ok: true, view: ACCESS })),
    saveProviderKey: vi.fn(async () => ({ ok: true, view: ACCESS })),
    clearProviderKey: vi.fn(async () => ({ ok: true, view: ACCESS })),
    addCustomModel: vi.fn(async () => ({ ok: true, view: ACCESS })),
    addCustomModels: vi.fn(async () => ({ ok: true, view: ACCESS })),
    updateCustomModel: vi.fn(async () => ({ ok: true, view: ACCESS })),
    removeCustomModel: vi.fn(async () => ({ ok: true, view: ACCESS })),
    testCustomModel: vi.fn(async () => ({ ok: true, message: '通了：这把密钥能调用这个模型。' })),
    openModelsFolder: vi.fn(async () => undefined),
    openProviderDocs: vi.fn(async () => ({ ok: true })),
    setSecretFallback: vi.fn(async () => ({ ok: true, view: ACCESS })),
    probeModel: vi.fn(async () => ({ ok: true, message: '通了：这个模型现在可以用。' })),
    getWorkingDirectory: vi.fn(async () => ({ path: '/w/workspaces', isDefault: true })),
    setWorkingDirectory: vi.fn(async () => ({ path: '/w/workspaces', isDefault: true })),
    getPreferences: vi.fn(async () => ({ concurrencyComputed: 3, concurrencyLimit: 3 })),
    startLogin: vi.fn(async () => ({ ok: true })),
    logout: vi.fn(async () => ({ ok: true })),
    listDevices: vi.fn(async () => []),
    revokeDevice: vi.fn(async () => ({ ok: true })),
    openAccountWeb: vi.fn(async () => ({ ok: true })),
    setPreferences: vi.fn(async () => ({ concurrencyComputed: 3, concurrencyLimit: 2 })),
    ...over,
  };
  return { bridge, emit };
}

describe('自动消失提示的生命周期', () => {
  it.each(['dismiss', 'unmount'])('%s 会清理待执行的提示定时器', async (action) => {
    const timeout = vi.spyOn(window, 'setTimeout');
    const clear = vi.spyOn(window, 'clearTimeout');
    const { bridge } = fakeBridge();
    const view = render(<App bridge={bridge} />);
    try {
      await screen.findByRole('heading', { name: '有什么可以帮忙的？' });
      fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '/goal' } });
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
      await screen.findByText('还没有目标。输入 /goal 加上目标描述开始。');
      const index = timeout.mock.calls.findLastIndex((call) => call[1] === TOAST_AUTO_DISMISS_MS);
      expect(index).toBeGreaterThanOrEqual(0);
      const timer = timeout.mock.results[index]!.value;
      if (action === 'dismiss') fireEvent.click(screen.getByRole('button', { name: '关闭提示' }));
      else view.unmount();
      expect(clear).toHaveBeenCalledWith(timer);
    } finally {
      view.unmount();
      timeout.mockRestore();
      clear.mockRestore();
    }
  });
});

describe('首页不创建 Thread（03 §1）', () => {
  it('打开任务时较早的目标快照不能覆盖新的完成通知', async () => {
    const goal = {
      threadId: 't1',
      objective: '测试目标',
      status: 'paused' as const,
      tokenBudget: null,
      tokensUsed: 5,
      timeUsedSeconds: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    let resolveGoal!: (value: typeof goal) => void;
    const initial = new Promise<typeof goal>((resolve) => {
      resolveGoal = resolve;
    });
    const { bridge, emit } = fakeBridge({ getTaskGoal: vi.fn(() => initial) });
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('需求输入'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '第一条' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() => expect(bridge.getTaskGoal).toHaveBeenCalledWith({ threadId: 't1' }));
    emit.ui?.({ type: 'task-goal-changed', taskId: 't1', goal: { ...goal, status: 'complete' } });
    await waitFor(() => expect(screen.getByLabelText('持续目标').textContent).toContain('已完成'));
    resolveGoal(goal);
    await initial;
    await waitFor(() => expect(screen.getByLabelText('持续目标').textContent).toContain('已完成'));
  });
  it('goal 控制命令不创建任务，创建后替换需确认且取消保留草稿', async () => {
    const goal = {
      threadId: 't1',
      objective: '原目标',
      status: 'paused' as const,
      tokenBudget: null,
      tokensUsed: 5,
      timeUsedSeconds: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    const { bridge, emit } = fakeBridge({
      getTaskGoal: vi.fn(async () => goal),
      setTaskGoal: vi.fn(async (input) => ({ ...goal, status: input.status ?? goal.status })),
      clearTaskGoal: vi.fn(async () => undefined),
    });
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('需求输入'));
    const submit = (text: string) => {
      fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: text } });
      fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    };
    submit('/goal');
    await waitFor(() => expect(screen.getByLabelText('需求输入')).toHaveProperty('value', ''));
    expect(bridge.send).not.toHaveBeenCalled();
    submit('/goal 原目标');
    await waitFor(() => expect(bridge.send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('有什么可以帮忙的？')).toBeNull());
    submit('/goal resume');
    await waitFor(() =>
      expect(bridge.setTaskGoal).toHaveBeenCalledWith({ threadId: 't1', status: 'active' }),
    );
    expect(bridge.send).toHaveBeenCalledTimes(1);
    emit.ui?.({ type: 'task-goal-changed', taskId: 't1', goal: { ...goal, status: 'blocked' } });
    await waitFor(() =>
      expect(screen.getByLabelText('持续目标').textContent).toContain('等待解除阻塞'),
    );
    submit('/goal 新目标');
    await waitFor(() => screen.getByRole('dialog', { name: '替换当前目标？' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByLabelText('需求输入')).toHaveProperty('value', '/goal 新目标');
    expect(bridge.send).toHaveBeenCalledTimes(1);
    submit('/goal 新目标');
    await waitFor(() => screen.getByRole('dialog', { name: '替换当前目标？' }));
    fireEvent.click(screen.getByRole('button', { name: '替换并开始' }));
    await waitFor(() =>
      expect(bridge.send).toHaveBeenLastCalledWith(
        expect.objectContaining({ threadId: 't1', text: '/goal 新目标', replaceGoal: true }),
      ),
    );
    submit('/goal clear');
    await waitFor(() => expect(bridge.clearTaskGoal).toHaveBeenCalledWith({ threadId: 't1' }));
    expect(bridge.send).toHaveBeenCalledTimes(2);
  });
  it('刚打开时在首页，且**还没有任何任务**', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '有什么可以帮忙的？' })).toBeTruthy(),
    );
    expect(bridge.send).not.toHaveBeenCalled();
    expect(screen.getByText('有什么可以帮忙的？')).toBeTruthy();
  });

  it('发送第一条消息后才建任务并切到任务页', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('需求输入'));

    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '做个周报' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });

    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith({
        draftId: expect.any(String),
        submissionId: expect.any(String),
        recovery: expect.any(Object),
        text: '做个周报',
        scenarioId: 'office',
        // 场景没给默认模型 → 用列表里第一个可用的（resolveModelChoice）
        modelId: 'evowork/deepseek-v4-flash',
        modeId: 'request-approval',
      }),
    );
    // 切到任务页：首页的 Hero 不在了
    await waitFor(() => expect(screen.queryByText('有什么可以帮忙的？')).toBeNull());
  });

  function memoryBridge(over: Partial<EvoworkBridge> = {}) {
    return fakeBridge({
      getMemorySettings: vi.fn(async () => ({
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
      })),
      ...over,
    });
  }

  async function openMemoriesCommand() {
    await waitFor(() => screen.getByLabelText('需求输入'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '/memories' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() => screen.getByRole('dialog', { name: '记忆设置' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存' })).toHaveProperty('disabled', false),
    );
  }

  it('/memories 本地打开设置，新任务禁读在保存后随创建发送', async () => {
    const { bridge } = memoryBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('需求输入'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '/memories' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => screen.getByRole('radio', { name: '不读取已有记忆' }));
    expect(bridge.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: '不读取已有记忆' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '记忆设置' })).toBeNull());
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '独立处理这次任务' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ useMemories: false })),
    );
    expect(screen.queryByRole('button', { name: '任务记忆' })).toBeNull();
    expect(screen.queryByRole('button', { name: '新任务读取记忆' })).toBeNull();
  });

  it('取消 /memories 不保存选择，也不创建任务；可进入全局设置', async () => {
    const { bridge } = memoryBridge();
    render(<App bridge={bridge} />);
    await openMemoriesCommand();
    fireEvent.click(screen.getByRole('radio', { name: '不读取已有记忆' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await openMemoriesCommand();
    expect(screen.getByRole('radio', { name: /跟随全局设置/ })).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('button', { name: '打开全局记忆设置' }));
    await waitFor(() => screen.getByRole('checkbox', { name: '启用本地记忆' }));
    expect(bridge.send).not.toHaveBeenCalled();
  });

  it('已有任务通过 /memories 单独关闭贡献，不发送命令或改变全局', async () => {
    const setTaskMemoryMode = vi.fn(async () => ({ ok: true }));
    const { bridge } = memoryBridge({ setTaskMemoryMode });
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('需求输入'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '先创建任务' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() => expect(screen.queryByText('有什么可以帮忙的？')).toBeNull());
    await openMemoriesCommand();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText(/更改读取方式请新建任务/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: '允许当前任务贡献新记忆' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(setTaskMemoryMode).toHaveBeenCalledWith({ threadId: 't1', enabled: false }),
    );
    expect(bridge.send).toHaveBeenCalledTimes(1);
  });

  it('/memories 保存失败时保留弹窗与选择，不把命令发给模型', async () => {
    const { bridge } = memoryBridge({ setTaskMemoryMode: vi.fn(async () => ({ ok: false })) });
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('需求输入'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '先创建任务' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() => expect(screen.queryByText('有什么可以帮忙的？')).toBeNull());
    await openMemoriesCommand();
    fireEvent.click(screen.getByRole('checkbox', { name: '允许当前任务贡献新记忆' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('不支持任务级记忆控制'),
    );
    expect(screen.getByRole('checkbox', { name: '允许当前任务贡献新记忆' })).toHaveProperty(
      'checked',
      false,
    );
    expect(bridge.send).toHaveBeenCalledTimes(1);
  });

  it('在任务页里发送带上 threadId（不会又建一个新任务）', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('需求输入'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '第一条' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() => expect(screen.queryByText('有什么可以帮忙的？')).toBeNull());

    // 任务页底部是**同一个** Composer（03 §4.6），再发一条要带上 threadId
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '第二条' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() =>
      expect(bridge.send).toHaveBeenLastCalledWith({
        draftId: expect.any(String),
        submissionId: expect.any(String),
        recovery: expect.any(Object),
        threadId: 't1',
        text: '第二条',
        scenarioId: 'office',
        modelId: 'evowork/deepseek-v4-flash',
        modeId: 'request-approval',
      }),
    );
  });
});

describe('运行中的本次发送方式与回执', () => {
  const tasks = ['first', 'second'].map((id) => ({
    id,
    title: `${id}运行任务`,
    status: 'running' as const,
    timeLabel: '刚刚',
    updatedAt: 1,
    sectionId: 'ungrouped',
  }));
  const startup = async () => ({ ...STARTUP, tasks });
  const selectSteer = async () => {
    fireEvent.click(await screen.findByRole('button', { name: '本次发送方式' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /立即插话/ }));
  };

  it('插话成功恢复排队，下一条按排队发送，反馈来自实际回执', async () => {
    const send = vi.fn(async (input: import('../src/shared/ipc.js').SendInput) => ({
      threadId: 'first',
      ...(input.steer ? { steered: true } : { queued: true }),
    }));
    const { bridge } = fakeBridge({ getStartup: startup, send });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('first运行任务'));
    const box = screen.getByLabelText('需求输入');
    fireEvent.change(box, { target: { value: '换个方向' } });
    await selectSteer();
    fireEvent.click(screen.getByRole('button', { name: '立即插话' }));
    await waitFor(() =>
      expect(screen.getByLabelText('发送状态').textContent).toBe('已发送，正在调整方向'),
    );
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ threadId: 'first', steer: true }),
    );
    expect(box).toHaveProperty('value', '');
    expect(screen.queryByRole('button', { name: '排队发送' })).toBeNull();
    fireEvent.change(box, { target: { value: '完成后补一页' } });
    expect(screen.getByRole('button', { name: '排队发送' })).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByLabelText('发送状态').textContent).toBe('等待当前任务完成'),
    );
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ steer: false, text: '完成后补一页' }),
    );
    expect(bridge.interrupt).not.toHaveBeenCalled();
  });

  it('插话降级时显示排队结果与原因，不冒充调整成功', async () => {
    const { bridge } = fakeBridge({
      getStartup: startup,
      send: vi.fn(async () => ({
        threadId: 'first',
        queued: true,
        degradations: ['当前没有可插话的回合，这条输入已改为排队。'],
      })),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('first运行任务'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '改查上海' } });
    await selectSteer();
    fireEvent.click(screen.getByRole('button', { name: '立即插话' }));
    await waitFor(() =>
      expect(screen.getByLabelText('发送状态').textContent).toBe(
        '等待当前任务完成 当前没有可插话的回合，这条输入已改为排队。',
      ),
    );
    expect(screen.queryByText('已发送，正在调整方向')).toBeNull();
    expect(screen.queryByRole('button', { name: '立即插话' })).toBeNull();
  });

  it('发送失败保留草稿和插话选择，重试成功后才重置', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('暂时断线'))
      .mockResolvedValue({ threadId: 'first', steered: true });
    const { bridge } = fakeBridge({ getStartup: startup, send });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('first运行任务'));
    const box = screen.getByLabelText('需求输入');
    fireEvent.change(box, { target: { value: '保留这条' } });
    await selectSteer();
    fireEvent.click(screen.getByRole('button', { name: '立即插话' }));
    await screen.findByText('没能发出去：暂时断线');
    expect(box).toHaveProperty('value', '保留这条');
    expect(screen.getByRole('button', { name: '立即插话' })).toBeTruthy();
    expect(screen.queryByLabelText('发送状态')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '立即插话' }));
    await waitFor(() => expect(box).toHaveProperty('value', ''));
    expect(screen.queryByRole('button', { name: '立即插话' })).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('切任务和结束运行都重置选择，回到原任务也不恢复插话', async () => {
    const { bridge, emit } = fakeBridge({ getStartup: startup });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('first运行任务'));
    const box = screen.getByLabelText('需求输入');
    fireEvent.change(box, { target: { value: '草稿' } });
    await selectSteer();
    expect(screen.getByRole('button', { name: '立即插话' })).toBeTruthy();
    fireEvent.click(screen.getByText('second运行任务'));
    expect(box).toHaveProperty('value', '');
    fireEvent.change(box, { target: { value: '另一个任务的内容' } });
    await waitFor(() => expect(screen.getByRole('button', { name: '排队发送' })).toBeTruthy());
    fireEvent.click(screen.getByText('first运行任务'));
    expect(box).toHaveProperty('value', '草稿');
    expect(screen.getByRole('button', { name: '排队发送' })).toBeTruthy();
    await selectSteer();
    expect(screen.getByRole('button', { name: '立即插话' })).toBeTruthy();
    act(() => emit.ui?.({ type: 'task-updated', taskId: 'first', status: 'idle' }));
    expect(screen.queryByRole('button', { name: '本次发送方式' })).toBeNull();
    act(() => emit.ui?.({ type: 'task-updated', taskId: 'first', status: 'running' }));
    expect(screen.getByRole('button', { name: '排队发送' })).toBeTruthy();
  });

  it('发送在途时不可重复提交，切任务后迟到的回执不改变新草稿与选择', async () => {
    let finish!: (result: import('../src/shared/ipc.js').SendResult) => void;
    const send = vi.fn(
      () =>
        new Promise<import('../src/shared/ipc.js').SendResult>((resolve) => {
          finish = resolve;
        }),
    );
    const { bridge } = fakeBridge({ getStartup: startup, send });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('first运行任务'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '旧消息' } });
    await selectSteer();
    fireEvent.click(screen.getByRole('button', { name: '立即插话' }));
    expect(screen.getByRole('button', { name: '立即插话' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: '本次发送方式' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: '停止' })).toHaveProperty('disabled', false);
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    expect(send).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText('second运行任务'));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '新任务草稿' } });
    await act(async () => finish({ threadId: 'first', steered: true }));
    expect(screen.getByLabelText('需求输入')).toHaveProperty('value', '新任务草稿');
    expect(screen.getByRole('button', { name: '排队发送' })).toBeTruthy();
    expect(screen.queryByLabelText('发送状态')).toBeNull();
  });
});

describe('事件接线', () => {
  it('任务创建事件进侧边栏列表', async () => {
    const { bridge, emit } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => expect(emit.ui).toBeDefined());

    emit.ui?.({
      type: 'task-created',
      task: {
        id: 't9',
        title: '季度汇报',
        status: 'running',
        timeLabel: '刚刚',
        updatedAt: Date.now(),
        sectionId: 'ungrouped',
      },
    });
    await waitFor(() => expect(screen.getByText('季度汇报')).toBeTruthy());
  });

  it('后到的未命名 task-created 不能把已经显示的标题冲掉', async () => {
    const { bridge, emit } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => expect(emit.ui).toBeDefined());
    const row = {
      id: 't9',
      title: '你认为学播音的去英国读怎么样' as string | null,
      status: 'running' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
    };
    emit.ui?.({ type: 'task-created', task: row });
    await waitFor(() => expect(screen.getByText('你认为学播音的去英国读怎么样')).toBeTruthy());

    emit.ui?.({ type: 'task-created', task: { ...row, title: null } });
    await waitFor(() => expect(screen.getByText('你认为学播音的去英国读怎么样')).toBeTruthy());
    expect(screen.queryByText('未命名任务')).toBeNull();
  });

  it('后台任务进入运行态不会把当前任务的 Composer 误切成中断按钮', async () => {
    const current = {
      id: 'current',
      title: '当前任务',
      status: 'idle' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
    };
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [current] }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('当前任务'));
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeTruthy());

    emit.ui?.({ type: 'task-updated', taskId: 'background', status: 'running' });

    expect(screen.queryByRole('button', { name: '停止' })).toBeNull();
    expect(screen.getByRole('button', { name: '发送' })).toBeTruthy();
  });

  it('可见页变化往主进程报（04 §3.4 第②步）', async () => {
    const { bridge, emit } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => expect(emit.ui).toBeDefined());
    emit.ui?.({
      type: 'task-created',
      task: {
        id: 't9',
        title: 'x',
        status: 'idle',
        timeLabel: '刚刚',
        updatedAt: Date.now(),
        sectionId: 'ungrouped',
      },
    });
    await waitFor(() => expect(bridge.refreshVisible).toHaveBeenCalledWith(['t9']));
  });

  it('旁聊继承当前时间线并作为当前窗口的临时任务打开', async () => {
    const customModel = {
      ...(MODELS[0] as ModelOptionView),
      id: 'deepseek/deepseek-flash',
      label: 'deepseek/deepseek-flash',
    };
    const source = {
      id: 'source',
      title: '源任务',
      status: 'completed' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
      modelId: customModel.id,
    };
    const forkTask = vi.fn(async () => ({
      threadId: 'side-chat',
      task: { ...source, id: 'side-chat', title: '源任务 · 旁聊', status: 'idle' as const },
    }));
    const openTask = vi.fn(async ({ threadId }: { threadId: string }) => ({
      items:
        threadId === 'source' ? [{ id: 'answer-1', type: 'agentMessage', text: '已有回答' }] : [],
    }));
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [source] }),
      listModels: vi.fn(async () => ({ models: [customModel] })),
      forkTask,
      openTask,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByText('源任务'));
    await screen.findByText('已有回答');
    fireEvent.click(screen.getByRole('button', { name: '任务更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '旁聊' }));

    await waitFor(() =>
      expect(forkTask).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: 'source', ephemeral: true }),
      ),
    );
    expect((await screen.findAllByText('源任务 · 旁聊')).length).toBeGreaterThan(0);
    expect(screen.getByText('已有回答')).toBeTruthy();
    expect(screen.queryByText(/evowork\/deepseek-v4-flash.*当前不可用/)).toBeNull();
    await waitFor(() => expect(openTask).toHaveBeenCalledWith({ threadId: 'side-chat' }));
  });

  it('新建任务会清掉旧任务的读取错误与模型回退提示，并恢复可用默认模型', async () => {
    const customModel = {
      ...(MODELS[0] as ModelOptionView),
      id: 'deepseek/deepseek-flash',
      label: 'deepseek/deepseek-flash',
    };
    const brokenTask = {
      id: 'broken-task',
      title: '旧任务',
      status: 'completed' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
      modelId: 'evowork/deepseek-v4-flash',
    };
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [brokenTask] }),
      listModels: vi.fn(async () => ({ models: [customModel] })),
      openTask: vi.fn(async () => ({
        items: [],
        incomplete: '读不到这个任务的完整历史：thread/read 失败（code -32600）',
      })),
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByText('旧任务'));
    expect(await screen.findByText(/evowork\/deepseek-v4-flash.*当前不可用/)).toBeTruthy();
    expect(await screen.findByText(/thread\/read 失败.*-32600/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /新建任务/ }));

    await waitFor(() => {
      expect(screen.queryByText(/evowork\/deepseek-v4-flash.*当前不可用/)).toBeNull();
      expect(screen.queryByText(/thread\/read 失败.*-32600/)).toBeNull();
      expect(screen.getByLabelText('选择模型').textContent).toContain('deepseek/deepseek-flash');
    });
  });
});

describe('全局快捷键与侧栏折叠', () => {
  it('侧栏确认删除后调用权威删除链路，并立即从任务列表移除', async () => {
    const rowAction = vi.fn(async () => undefined);
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        tasks: [
          {
            id: 'delete-me',
            title: '待删除任务',
            status: 'completed',
            timeLabel: '刚刚',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
          },
        ],
      }),
      rowAction,
    });
    render(<App bridge={bridge} />);

    await screen.findByText('待删除任务');
    fireEvent.click(screen.getByLabelText('待删除任务 的更多操作'));
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }));
    fireEvent.click(screen.getByRole('button', { name: '删除任务' }));

    await waitFor(() =>
      expect(rowAction).toHaveBeenCalledWith({ action: 'delete', threadId: 'delete-me' }),
    );
    await waitFor(() => expect(screen.queryByText('待删除任务')).toBeNull());
  });

  it('删除任务失败时任务还在，并把原因说出来', async () => {
    const rowAction = vi.fn(async () => {
      throw new Error('内核拒绝删除。');
    });
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        tasks: [
          {
            id: 'delete-me',
            title: '待删除任务',
            status: 'completed' as const,
            timeLabel: '刚刚',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
          },
        ],
      }),
      rowAction,
    });
    render(<App bridge={bridge} />);

    await screen.findByText('待删除任务');
    fireEvent.click(screen.getByLabelText('待删除任务 的更多操作'));
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }));
    fireEvent.click(screen.getByRole('button', { name: '删除任务' }));

    expect(await screen.findByText('内核拒绝删除。')).toBeTruthy();
    expect(screen.getByText('待删除任务')).toBeTruthy();
  });

  it('任务删除后，迟到的电脑操控历史与 Item 事件不会重建留存内容', async () => {
    let resolveHistory:
      | ((value: { items: readonly { id: string; type: string; text: string }[] }) => void)
      | undefined;
    const openTask = vi.fn(
      () =>
        new Promise<{ items: readonly { id: string; type: string; text: string }[] }>((resolve) => {
          resolveHistory = resolve;
        }),
    );
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        tasks: [
          {
            id: 'delete-me',
            title: '待删除任务',
            status: 'completed',
            timeLabel: '刚刚',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
          },
        ],
      }),
      openTask,
    });
    render(<App bridge={bridge} />);
    await screen.findByText('待删除任务');
    fireEvent.click(screen.getByText('待删除任务'));
    await waitFor(() => expect(openTask).toHaveBeenCalledWith({ threadId: 'delete-me' }));

    emit.ui?.({ type: 'task-removed', taskId: 'delete-me' });
    resolveHistory?.({
      items: [{ id: 'late-history', type: 'agentMessage', text: '迟到历史正文' }],
    });
    emit.ui?.({
      type: 'item',
      taskId: 'delete-me',
      item: {
        id: 'late-cua',
        type: 'mcpToolCall',
        server: 'cua_repl',
        tool: 'get_app_state',
        result: { content: [{ type: 'text', text: '迟到截图正文' }] },
      },
    });
    emit.ui?.({
      type: 'task-created',
      task: {
        id: 'delete-me',
        title: '待删除任务',
        status: 'completed',
        timeLabel: '刚刚',
        updatedAt: Date.now(),
        sectionId: 'ungrouped',
      },
    });

    await waitFor(() => expect(screen.queryByText('待删除任务')).toBeNull());
    expect(screen.queryByText('迟到历史正文')).toBeNull();
    expect(screen.queryByText('迟到截图正文')).toBeNull();
  });

  it('⌘K 打开搜索，⌘⇧O 回到新任务，⌘\\ 可折叠并恢复侧栏', async () => {
    const { bridge, emit } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => expect(emit.ui).toBeDefined());
    emit.ui?.({
      type: 'task-created',
      task: {
        id: 't1',
        title: '旧任务',
        status: 'completed',
        timeLabel: '刚刚',
        updatedAt: Date.now(),
        sectionId: 'ungrouped',
      },
    });
    fireEvent.click(await screen.findByText('旧任务'));

    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByRole('dialog', { name: '搜索聊天' })).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: '搜索聊天' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'o', metaKey: true, shiftKey: true });
    expect(await screen.findByRole('heading', { name: '有什么可以帮忙的？' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: '搜索聊天' })).toBeNull();

    fireEvent.keyDown(window, { key: '\\', code: 'Backslash', metaKey: true });
    expect(screen.queryByLabelText('侧边栏')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '展开侧边栏' }));
    expect(screen.getByLabelText('侧边栏')).toBeTruthy();
  });

  it('Windows 折叠侧边栏后在左上角保留紧凑工具簇，可直接新建任务或恢复侧栏', async () => {
    const previousPlatform = document.documentElement.dataset.platform;
    document.documentElement.dataset.platform = 'windows';
    try {
      const { bridge, emit } = fakeBridge();
      const { container } = render(<App bridge={bridge} />);
      await waitFor(() => expect(emit.ui).toBeDefined());
      emit.ui?.({
        type: 'task-created',
        task: {
          id: 't-win',
          title: 'Windows 旧任务',
          status: 'completed',
          timeLabel: '刚刚',
          updatedAt: Date.now(),
          sectionId: 'ungrouped',
        },
      });
      fireEvent.click(await screen.findByText('Windows 旧任务'));
      expect(container.querySelector('.ew-app')?.getAttribute('data-window-topbar')).toBe('inline');

      fireEvent.click(screen.getByRole('button', { name: '折叠侧边栏' }));
      expect(screen.queryByLabelText('侧边栏')).toBeNull();
      expect(container.querySelector('.ew-sidebar-restore .ew-brand-logo svg')).not.toBeNull();

      fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
      expect(await screen.findByRole('heading', { name: '有什么可以帮忙的？' })).toBeTruthy();
      expect(container.querySelector('.ew-app')?.getAttribute('data-window-topbar')).toBe(
        'standalone',
      );

      fireEvent.click(screen.getByRole('button', { name: '展开侧边栏' }));
      expect(screen.getByLabelText('侧边栏')).toBeTruthy();
    } finally {
      if (previousPlatform === undefined) {
        delete document.documentElement.dataset.platform;
      } else {
        document.documentElement.dataset.platform = previousPlatform;
      }
    }
  });

  it('点搜索按钮打开覆盖当前界面的面板，先显示最近聊天与快捷操作', async () => {
    const searchTasks = vi.fn(async () => [
      {
        task: {
          id: 't-search',
          title: '搜索命中的聊天',
          status: 'completed' as const,
          timeLabel: '刚刚',
          updatedAt: Date.now(),
          sectionId: 'ungrouped',
          cwd: '/Users/x/evowork',
        },
        snippet: '正文里的搜索命中片段',
      },
    ]);
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        workspaces: [{ id: 'p1', name: 'evowork', path: '/Users/x/evowork' }],
        tasks: [
          {
            id: 't-recent',
            title: '最近的聊天',
            status: 'running',
            timeLabel: '刚刚',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
            cwd: '/Users/x/evowork',
          },
        ],
      }),
      searchTasks,
    });
    render(<App bridge={bridge} />);

    await screen.findByText('最近的聊天');
    fireEvent.click(screen.getByLabelText('打开搜索框'));

    const dialog = screen.getByRole('dialog', { name: '搜索聊天' });
    expect(within(dialog).getByText('最近的聊天')).toBeTruthy();
    expect(within(dialog).getByText('evowork')).toBeTruthy();
    expect(within(dialog).getByText('新聊天')).toBeTruthy();
    expect(within(dialog).getByText('打开文件夹')).toBeTruthy();
    expect(within(dialog).getByText('搜索文件')).toBeTruthy();
    // 浮层打开时，当前首页没有被搜索页替换。已有任务时首页先给出工作状态。
    expect(screen.getByRole('region', { name: '当前工作' })).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText('搜索聊天'), {
      target: { value: '片段' },
    });
    await waitFor(() => expect(searchTasks).toHaveBeenCalledWith({ query: '片段' }));
    expect(await within(dialog).findByText('搜索命中的聊天')).toBeTruthy();

    fireEvent.keyDown(within(dialog).getByLabelText('搜索聊天'), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '搜索聊天' })).toBeNull();
  });
});

describe('结果工作区真实接线', () => {
  const resultTask = {
    id: 't-result',
    title: '生成季度报告',
    status: 'completed' as const,
    timeLabel: '刚刚',
    updatedAt: Date.now(),
    sectionId: 'ungrouped',
    cwd: '/Users/x/q3',
  };

  it('发送后仅进入处理中时不因项目既有文件显示结果区', async () => {
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        workspaces: [{ id: 'p1', name: '季度汇报', path: '/Users/x/q3' }],
      }),
      listProjectDir: vi.fn(async () => [
        {
          name: '已有资料.docx',
          path: '/Users/x/q3/已有资料.docx',
          isDirectory: false,
          noisy: false,
        },
      ]),
    });
    vi.mocked(bridge.send).mockImplementation(async () => {
      emit.ui?.({
        type: 'task-created',
        task: {
          id: 't-processing',
          title: '整理季度资料',
          status: 'running',
          timeLabel: '刚刚',
          updatedAt: Date.now(),
          sectionId: 'ungrouped',
          cwd: '/Users/x/q3',
        },
      });
      return { threadId: 't-processing' };
    });

    render(<App bridge={bridge} />);
    fireEvent.change(await screen.findByLabelText('需求输入'), {
      target: { value: '整理季度资料' },
    });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });

    await waitFor(() => expect(bridge.listProjectDir).toHaveBeenCalledWith({ id: 'p1' }));
    expect(screen.queryByRole('button', { name: '关闭结果' })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开结果' })).toBeNull();
  });

  it('按任务读取产物，结果默认显示并可交给系统打开文件', async () => {
    const openResultFile = vi.fn(async () => undefined);
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
      getTaskResults: vi.fn(async () => ({
        artifacts: [
          {
            id: 'a1',
            name: '季度报告.docx',
            path: '/Users/x/q3/季度报告.docx',
            artifactType: 'document',
            version: 2,
          },
        ],
      })),
      openResultFile,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));

    expect(await screen.findByRole('button', { name: '关闭结果' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /季度报告\.docx/ }));
    expect(openResultFile).toHaveBeenCalledWith({ artifactId: 'a1' });
  });

  it('预览顶栏与产物列表的「打开方式」菜单可调用指定本机应用、在 Finder 中显示与下载副本', async () => {
    const openResultFile = vi.fn(async () => undefined);
    const revealResultFile = vi.fn(async () => undefined);
    const saveResultFileCopy = vi.fn(async () => ({
      saved: true,
      destinationPath: '/Users/x/Downloads/天津未来三天天气对比_20261025-1027.xlsx',
    }));
    const listResultOpenApps = vi.fn(async () => [
      { id: '/Applications/wpsoffice.app', name: 'WPS Office', isDefault: true },
      { id: '/Applications/Microsoft Excel.app', name: 'Microsoft Excel', isDefault: false },
    ]);
    const readResultPreview = vi.fn(async () => ({
      name: '天津未来三天天气对比_20261025-1027.xlsx',
      kind: 'markdown' as const,
      content: '### 逐日对比',
      message: '未找到本机 LibreOffice 版式转换器；以下仅为正文预览，不代表原文件排版。',
    }));
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
      getTaskResults: vi.fn(async () => ({
        artifacts: [
          {
            id: 'a-weather',
            name: '天津未来三天天气对比_20261025-1027.xlsx',
            path: '/Users/x/q3/天津未来三天天气对比_20261025-1027.xlsx',
            artifactType: 'spreadsheet',
            version: 3,
          },
        ],
      })),
      openResultFile,
      revealResultFile,
      saveResultFileCopy,
      listResultOpenApps,
      readResultPreview,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));

    expect(await screen.findByText('逐日对比')).toBeTruthy();
    const trigger = await screen.findByRole('button', { name: '打开方式' });
    fireEvent.click(trigger);

    const wpsItem = await screen.findByRole('menuitem', { name: 'WPS Office（默认）' });
    expect(screen.getByRole('menuitem', { name: 'Microsoft Excel' })).toBeTruthy();
    fireEvent.click(wpsItem);
    expect(openResultFile).toHaveBeenCalledWith({
      artifactId: 'a-weather',
      appId: '/Applications/wpsoffice.app',
    });

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: '在 Finder 中显示' }));
    expect(revealResultFile).toHaveBeenCalledWith({ artifactId: 'a-weather' });

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: '下载副本' }));
    await waitFor(() =>
      expect(saveResultFileCopy).toHaveBeenCalledWith({ artifactId: 'a-weather' }),
    );
  });

  it('明确打开事件可以预览未索引文件；迟到的旧预览不能覆盖新的打开请求', async () => {
    let finishFirst!: (preview: FilePreviewView) => void;
    const readTaskFilePreview = vi.fn(async (input: { path: string }): Promise<FilePreviewView> => {
      if (input.path === 'first.txt')
        return new Promise((done) => {
          finishFirst = done;
        });
      return { name: 'second.txt', kind: 'text', content: '第二份文件' };
    });
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
      readTaskFilePreview,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));
    await waitFor(() => expect(emit.ui).toBeDefined());
    emit.ui?.({
      type: 'file-open-requested',
      taskId: resultTask.id,
      path: 'first.txt',
      requestId: 'first',
    });
    emit.ui?.({
      type: 'file-open-requested',
      taskId: resultTask.id,
      path: 'second.txt',
      requestId: 'second',
    });
    expect(await screen.findByText('第二份文件')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^文件$/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: '关闭结果' })).toBeTruthy();
    await act(async () =>
      finishFirst({ name: 'first.txt', kind: 'text', content: '迟到的第一份文件' }),
    );
    expect(screen.queryByText('迟到的第一份文件')).toBeNull();
  });

  it('有登记产物时默认落在「产物」并直接显示预览，同时按内容收敛无用标签', async () => {
    const readResultPreview = vi.fn(async () => ({
      name: 'out.xlsx',
      kind: 'text' as const,
      content: '直接预览正文',
    }));
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
      readResultPreview,
      getTaskResults: async () => ({
        artifacts: [
          {
            id: 'a1',
            name: 'out.xlsx',
            path: '/w/out.xlsx',
            version: 1,
            artifactType: 'spreadsheet',
          },
        ],
        workspace: {
          turnId: 'one',
          thread: [
            {
              path: '/w/out.xlsx',
              added: 0,
              removed: 0,
              diff: '二进制或较大文件内容已变化；可打开文件查看。',
              kind: 'add' as const,
              source: 'task' as const,
              reversible: true,
              revision: 'r1',
              diffMode: 'net' as const,
            },
          ],
          turn: [
            {
              path: '/w/out.xlsx',
              added: 0,
              removed: 0,
              diff: '二进制或较大文件内容已变化；可打开文件查看。',
              kind: 'add' as const,
              source: 'task' as const,
              reversible: true,
              revision: 'r1',
              diffMode: 'net' as const,
            },
          ],
          files: [{ path: '/w/out.xlsx', source: 'task' as const }],
          warnings: [],
        },
      }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));
    expect(await screen.findByText('直接预览正文')).toBeTruthy();
    expect(readResultPreview).toHaveBeenCalledWith({ artifactId: 'a1' });
    expect(screen.getByRole('tab', { name: '产物' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('tab', { name: '验收' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '浏览器' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '文件' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '变更' })).toBeNull();
  });

  it('助手交付措辞不再代替明确打开事件', async () => {
    const readTaskFilePreview = vi.fn(async () => ({
      name: 'out.md',
      kind: 'text' as const,
      content: 'preview',
    }));
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
      readTaskFilePreview,
      getTaskResults: async () => ({
        artifacts: [],
        workspace: {
          turnId: 'one',
          thread: [],
          turn: [],
          files: [{ path: '/w/out.md', source: 'task' as const }],
          warnings: [],
        },
      }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));
    expect(await screen.findByRole('button', { name: '关闭结果' })).toBeTruthy();
    await act(async () =>
      emit.ui?.({
        type: 'item',
        taskId: resultTask.id,
        item: { id: 'msg', type: 'agentMessage', text: '已完成，已生成，请查看预览。' },
      }),
    );
    expect(readTaskFilePreview).not.toHaveBeenCalled();
  });

  it('慢文件预览返回前用户已关闭结果区，旧请求不能重新展开', async () => {
    let finish!: (preview: FilePreviewView) => void;
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
      getTaskResults: async () => ({
        artifacts: [
          {
            id: 'a1',
            name: 'report.docx',
            path: '/w/report.docx',
            artifactType: 'document',
            version: 1,
          },
        ],
      }),
      readTaskFilePreview: async () =>
        new Promise((done) => {
          finish = done;
        }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));
    await screen.findByRole('button', { name: '关闭结果' });
    act(() =>
      emit.ui?.({
        type: 'file-open-requested',
        taskId: resultTask.id,
        path: 'report.docx',
        requestId: 'slow',
      }),
    );
    await waitFor(() => expect(finish).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: '关闭结果' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '关闭结果' })).toBeNull());
    await act(async () => finish({ name: 'report.docx', kind: 'text', content: '迟到预览' }));
    expect(screen.queryByRole('button', { name: '关闭结果' })).toBeNull();
    expect(screen.queryByText('迟到预览')).toBeNull();
  });

  it('磁盘撤销须确认并携带快照版本，成功后重新读取真实差异', async () => {
    const change = {
      path: '/w/app.ts',
      added: 1,
      removed: 1,
      diff: '-before\n+after',
      kind: 'modify' as const,
      source: 'task' as const,
      reversible: true,
      revision: 'revision-1',
      diffMode: 'net' as const,
    };
    const getTaskResults = vi
      .fn()
      .mockResolvedValueOnce({
        artifacts: [],
        workspace: { turnId: 'one', thread: [change], turn: [change], files: [], warnings: [] },
      })
      .mockResolvedValue({
        artifacts: [],
        workspace: { turnId: 'one', thread: [], turn: [], files: [], warnings: [] },
      });
    const revertTaskFile = vi.fn(async () => undefined);
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
      getTaskResults,
      revertTaskFile,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));
    fireEvent.click(await screen.findByRole('button', { name: '撤销这次变更' }));
    expect(revertTaskFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^确认$/ }));
    await waitFor(() =>
      expect(revertTaskFile).toHaveBeenCalledWith({
        threadId: resultTask.id,
        path: change.path,
        scope: 'thread',
        revision: 'revision-1',
      }),
    );
    expect(await screen.findByText('磁盘文件已恢复，文件与差异已刷新。')).toBeTruthy();
  });

  it('时间线的文件变更可直接跳到完整 diff，并按任务记住选中 Tab', async () => {
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));
    await waitFor(() => expect(emit.ui).toBeDefined());
    emit.ui?.({
      type: 'item',
      taskId: resultTask.id,
      item: {
        id: 'change-1',
        type: 'fileChange',
        completed: true,
        changes: [
          {
            path: 'report.md',
            added: 2,
            removed: 1,
            diff: '@@ -1 +1 @@\n-old\n+new',
          },
        ],
      },
    });

    expect(await screen.findByRole('button', { name: '关闭结果' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '变更' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByText('还没有产物')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'report.md' }));
    expect(screen.getByRole('tab', { name: '变更' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/-old/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '关闭结果' }));
    fireEvent.click(screen.getByRole('button', { name: '打开结果' }));
    expect(screen.getByRole('tab', { name: '变更' }).getAttribute('aria-selected')).toBe('true');
  });

  it('本回合恢复原文后仍可切回全部历史，不因净差异为空关闭结果区', async () => {
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));
    await waitFor(() => expect(emit.ui).toBeDefined());
    emit.ui?.({ type: 'turn-started', taskId: resultTask.id, turnId: 'one' });
    emit.ui?.({
      type: 'item',
      taskId: resultTask.id,
      item: {
        id: 'patch',
        type: 'fileChange',
        _turnId: 'one',
        changes: [{ path: 'app.ts', diff: '-before\n+after' }],
      },
    });
    expect(await screen.findByRole('button', { name: '关闭结果' })).toBeTruthy();
    emit.ui?.({ type: 'turn-diff', taskId: resultTask.id, turnId: 'one', diff: '' });
    fireEvent.click(screen.getByRole('tab', { name: '本回合' }));
    expect(await screen.findByText('当前范围没有文件变更')).toBeTruthy();
    expect(screen.getByRole('button', { name: '关闭结果' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '本任务全部' }));
    expect(await screen.findByText(/-before/)).toBeTruthy();
  });

  it('点击新增文件路径后按任务身份安全读取，并在应用内打开文件预览', async () => {
    const readTaskFilePreview = vi.fn(async () => ({
      name: 'report.md',
      kind: 'text' as const,
      content: '# 新增报告',
    }));
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [resultTask] }),
      readTaskFilePreview,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('生成季度报告'));
    await waitFor(() => expect(emit.ui).toBeDefined());
    emit.ui?.({
      type: 'item',
      taskId: resultTask.id,
      item: {
        id: 'change-add',
        type: 'fileChange',
        completed: true,
        changes: [{ path: 'out/report.md', kind: 'add', added: 1, removed: 0 }],
      },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'out/report.md' }));

    await waitFor(() =>
      expect(readTaskFilePreview).toHaveBeenCalledWith({
        threadId: resultTask.id,
        path: 'out/report.md',
      }),
    );
    expect(screen.getByRole('tab', { name: '文件' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('# 新增报告')).toBeTruthy();
  });
});

describe('回合失败留在任务时间线', () => {
  it('重启补齐的历史优先于失联前发起的读取，失效的流式条目被清除', async () => {
    let resolveHistory!: (value: {
      items: readonly { id: string; type: string; text: string }[];
    }) => void;
    const task = {
      id: 'restored',
      title: '恢复历史任务',
      status: 'running' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
    };
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [task] }),
      openTask: () =>
        new Promise((resolve) => {
          resolveHistory = resolve;
        }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('恢复历史任务'));
    await waitFor(() => expect(resolveHistory).toBeDefined());
    emit.ui?.({
      type: 'item',
      taskId: 'restored',
      item: { id: 'stale-reasoning', type: 'reasoning', completed: false },
    });
    emit.ui?.({ type: 'task-disconnected', taskId: 'restored' });
    emit.ui?.({ type: 'task-updated', taskId: 'restored', status: 'interrupted' });
    emit.ui?.({
      type: 'task-restored',
      taskId: 'restored',
      history: {
        items: [{ id: 'saved', type: 'agentMessage', text: '已保存的真实历史', completed: true }],
        latestTurnId: 'turn-saved',
      },
    });
    resolveHistory({ items: [{ id: 'old', type: 'agentMessage', text: '失联前的过期快照' }] });
    await screen.findByText('已保存的真实历史');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '继续任务' }).hasAttribute('disabled')).toBe(false),
    );
    expect(screen.queryByText('失联前的过期快照')).toBeNull();
    expect(screen.queryByText('思考中…')).toBeNull();
  });
  it('旧历史到达时保留新回合计时和失败原因，同时补回旧消息', async () => {
    let resolveHistory!: (value: OpenTaskResult) => void;
    const task = {
      id: 'race',
      title: '恢复计时任务',
      status: 'running' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
    };
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [task] }),
      openTask: () =>
        new Promise((resolve) => {
          resolveHistory = resolve;
        }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('恢复计时任务'));
    await waitFor(() => expect(resolveHistory).toBeDefined());
    emit.ui?.({ type: 'turn-started', taskId: 'race', turnId: 'new', startedAtMs: 100_000 });
    emit.ui?.({
      type: 'item',
      taskId: 'race',
      item: { id: 'live', type: 'agentMessage', _turnId: 'new', text: '新回合进展' },
    });
    emit.ui?.({
      type: 'turn-completed',
      taskId: 'race',
      turnId: 'new',
      status: 'failed',
      durationMs: 11_000,
    });
    emit.ui?.({ type: 'turn-failed', taskId: 'race', message: '真实新回合失败' });
    resolveHistory({
      items: [
        {
          id: 'saved-cmd',
          type: 'commandExecution',
          _turnId: 'old',
          command: 'ls',
          completed: true,
        },
        {
          id: 'saved',
          type: 'agentMessage',
          _turnId: 'old',
          text: '旧回合的历史',
          completed: true,
        },
      ],
      latestTurnId: 'old',
      turns: [{ id: 'old', status: 'completed', durationMs: 7_000 }],
    });
    expect(await screen.findByText('旧回合的历史')).toBeTruthy();
    expect(await screen.findByText('新回合进展')).toBeTruthy();
    expect(screen.getByText('真实新回合失败')).toBeTruthy();
    expect(screen.getAllByLabelText('回合处理时间').map((node) => node.textContent)).toEqual([
      '7s',
      '失败 11s',
    ]);
  });

  it('继续在原任务追加恢复要求，保留草稿且连续点击只发一次', async () => {
    let finish!: (value: { threadId: string }) => void;
    const send = vi.fn(
      () =>
        new Promise<{ threadId: string }>((resolve) => {
          finish = resolve;
        }),
    );
    const task = {
      id: 'recover',
      title: '中断的报告',
      status: 'interrupted' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
    };
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [task] }),
      send,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('中断的报告'));
    const button = await screen.findByRole('button', { name: '继续任务' });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '保留这条草稿' } });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'recover',
        text: expect.stringContaining('只执行剩余步骤'),
      }),
    );
    expect((screen.getByLabelText('需求输入') as HTMLTextAreaElement).value).toBe('保留这条草稿');
    finish({ threadId: 'recover' });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  });
  it.each([false, true])(
    '失败时保留原因并按历史完整性选择重试方式，不完整=%s',
    async (incomplete) => {
      const send = vi.fn(async () => ({ threadId: 't-failed' }));
      const task = {
        id: 't-failed',
        title: '失败任务',
        status: 'failed' as const,
        timeLabel: '刚刚',
        updatedAt: Date.now(),
        sectionId: 'ungrouped',
      };
      const { bridge, emit } = fakeBridge({
        getStartup: async () => ({ ...STARTUP, tasks: [task] }),
        openTask: vi.fn(async () => ({
          ...(incomplete ? { incomplete: '只能读取缓存摘要' } : {}),
          latestTurnId: 'failed-turn',
          turns: [{ id: 'failed-turn', status: 'failed' as const }],
          items: [
            {
              id: 'u1',
              _turnId: 'failed-turn',
              type: 'userMessage',
              completed: true,
              content: [{ type: 'text', text: '继续生成报告' }],
            },
          ],
        })),
        send,
      });
      render(<App bridge={bridge} />);
      fireEvent.click(await screen.findByText('失败任务'));
      expect(await screen.findByText('继续生成报告')).toBeTruthy();
      await waitFor(() => expect(emit.ui).toBeDefined());
      emit.ui?.({
        type: 'turn-failed',
        taskId: 't-failed',
        message: '模型暂时不可用',
        details: '上游超时',
      });
      expect(await screen.findByText(/模型暂时不可用（上游超时）/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '重试' }));
      await waitFor(() =>
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({
            threadId: 't-failed',
            text: incomplete ? expect.stringContaining('只执行剩余步骤') : '继续生成报告',
          }),
        ),
      );
    },
  );

  it('内核重试期间显示「正在重新连接」，**下一条内容一到就撤掉**', async () => {
    const task = {
      id: 't-retry',
      title: '重连任务',
      status: 'running' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
    };
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [task] }),
      openTask: vi.fn(async () => ({ items: [] })),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('重连任务'));
    await waitFor(() => expect(emit.ui).toBeDefined());

    emit.ui?.({ type: 'turn-retrying', taskId: 't-retry', attempt: 1, maxAttempts: 2 });
    expect(await screen.findByText(/正在尝试重新连接（1\/2）/)).toBeTruthy();

    /*
     * 内核**不会**专门说"我重连上了"——它只是继续吐字。所以"又有内容进来"
     * 就是那次重连成功的唯一信号；不接这个信号，这行字会一直挂到回合结束。
     */
    emit.ui?.({
      type: 'item',
      taskId: 't-retry',
      item: { id: 'a1', type: 'agentMessage', completed: false, text: '好的，我继续。' },
    });
    await waitFor(() => expect(screen.queryByText(/正在尝试重新连接/)).toBeNull());
  });
});

describe('生成后的产物刷新', () => {
  it('宿主通知产物已入库后重读当前任务，不用切走再切回才看到', async () => {
    const task = {
      id: 't-report',
      title: '分析报告',
      status: 'running' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
    };
    const getTaskResults = vi
      .fn()
      .mockResolvedValueOnce({ artifacts: [] })
      .mockResolvedValueOnce({
        artifacts: [
          {
            id: 'artifact-1',
            name: '分析报告.docx',
            path: '/workspace/分析报告.docx',
            artifactType: 'document',
            version: 1,
          },
        ],
      });
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [task] }),
      getTaskResults,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('分析报告'));
    await waitFor(() => expect(getTaskResults).toHaveBeenCalledTimes(1));

    emit.ui?.({ type: 'task-results-updated', taskId: 't-report' } as never);

    expect(await screen.findByRole('button', { name: /分析报告\.docx/ })).toBeTruthy();
    expect(getTaskResults).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('button', { name: '关闭结果' })).toBeTruthy();
  });

  it('交付文案里的文件名可点开，并展开结果区', async () => {
    const task = {
      id: 't-report',
      title: '分析报告',
      status: 'running' as const,
      timeLabel: '刚刚',
      updatedAt: Date.now(),
      sectionId: 'ungrouped',
    };
    const artifact = {
      id: 'artifact-1',
      name: '分析报告.docx',
      path: '/workspace/分析报告.docx',
      artifactType: 'document',
      version: 1,
    };
    const getTaskResults = vi
      .fn()
      .mockResolvedValueOnce({ artifacts: [] })
      .mockResolvedValue({ artifacts: [artifact] });
    const readResultPreview = vi.fn(async () => ({
      name: '分析报告.docx',
      kind: 'unsupported' as const,
      message: '用系统应用打开',
    }));
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [task] }),
      getTaskResults,
      readResultPreview,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('分析报告'));
    await waitFor(() => expect(getTaskResults).toHaveBeenCalledTimes(1));

    emit.ui?.({
      type: 'item',
      taskId: 't-report',
      item: {
        id: 'm1',
        type: 'agentMessage',
        text: '已生成文件\n\n- `分析报告.docx` — 完整报告',
      },
    });
    emit.ui?.({ type: 'task-results-updated', taskId: 't-report' } as never);

    expect(await screen.findByRole('button', { name: '关闭结果' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '分析报告.docx' }));
    await waitFor(() =>
      expect(readResultPreview).toHaveBeenCalledWith({ artifactId: 'artifact-1' }),
    );
  });
});

describe('点开已完成任务要看到历史（不是「还没有消息」）', () => {
  it('点侧边栏一行会调 openTask，并把条目画进对话区', async () => {
    const openTask = vi.fn(async () => ({
      items: [
        {
          id: 'u1',
          type: 'userMessage',
          completed: true,
          content: [{ type: 'text', text: '介绍一下自己' }],
        },
        { id: 'a1', type: 'agentMessage', completed: true, text: '我是 EvoWork' },
      ],
    }));
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        tasks: [
          {
            id: 't-done',
            title: '介绍一下自己',
            status: 'completed',
            timeLabel: '25 分钟前',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
          },
        ],
      }),
      openTask,
    });
    render(<App bridge={bridge} />);
    await waitFor(() => expect(screen.getByText('介绍一下自己')).toBeTruthy());

    fireEvent.click(screen.getByText('介绍一下自己'));

    await waitFor(() => expect(openTask).toHaveBeenCalledWith({ threadId: 't-done' }));
    await waitFor(() => expect(screen.getByText('我是 EvoWork')).toBeTruthy());
    expect(screen.queryByText('输入你的第一个需求')).toBeNull();
  });

  it('切走之后才回来的历史**不会**盖到当前任务上', async () => {
    let resolveFirst:
      | ((value: { items: readonly { id: string; type: string; text: string }[] }) => void)
      | undefined;
    const openTask = vi.fn(async ({ threadId }: { threadId: string }) => {
      if (threadId === 't1') {
        return new Promise<{ items: readonly { id: string; type: string; text: string }[] }>(
          (resolve) => {
            resolveFirst = resolve;
          },
        );
      }
      return { items: [{ id: 'b', type: 'agentMessage', text: '第二个任务的回答' }] };
    });
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        tasks: [
          {
            id: 't1',
            title: '先点这个',
            status: 'completed',
            timeLabel: '1 小时前',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
          },
          {
            id: 't2',
            title: '再点这个',
            status: 'completed',
            timeLabel: '刚刚',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
          },
        ],
      }),
      openTask,
    });
    render(<App bridge={bridge} />);
    await waitFor(() => expect(screen.getByText('先点这个')).toBeTruthy());
    fireEvent.click(screen.getByText('先点这个'));
    fireEvent.click(screen.getByText('再点这个'));
    await waitFor(() => expect(openTask).toHaveBeenCalledWith({ threadId: 't2' }));
    await waitFor(() => expect(screen.getByText('第二个任务的回答')).toBeTruthy());

    resolveFirst?.({ items: [{ id: 'a', type: 'agentMessage', text: '不该出现的旧历史' }] });
    await waitFor(() => expect(screen.getByText('第二个任务的回答')).toBeTruthy());
    expect(screen.queryByText('不该出现的旧历史')).toBeNull();
  });
});

describe('流式增量按 id 合并（04 §5.1）', () => {
  it('同 id 覆盖，新 id 追加 —— 不合并的表现是同一条消息出现两次', () => {
    const a = { id: 'i1', type: 'agentMessage', text: '你' };
    const a2 = { id: 'i1', type: 'agentMessage', text: '你好' };
    const b = { id: 'i2', type: 'agentMessage', text: '第二条' };

    expect(mergeItem([], a)).toEqual([a]);
    expect(mergeItem([a], a2)).toEqual([a2]);
    expect(mergeItem([a], b)).toEqual([a, b]);
    // 覆盖时**保持原位置**，否则流式更新会让消息在列表里跳到末尾
    expect(mergeItem([a, b], a2)).toEqual([a2, b]);
  });
});

describe('回合失败卡的两层文案（03 §8 / 2026-09-27）', () => {
  /**
   * 用户截图里那句 `stream disconnected before completion: idle timeout waiting for SSE`
   * —— 03 §8 要求不改写不归类，于是内核给的原因被原样显示，而面对中文用户它等于什么都没说。
   *
   * 两层同时满足两件事：**原文一个字都不丢**（进详情），上面那行换成人话。
   */
  it('英文原因折进详情，上面给人话', () => {
    const r = turnFailureCopy(
      'stream disconnected before completion: idle timeout waiting for SSE',
    );
    expect(r.text).toMatch(/详情|重试/);
    expect(r.text).not.toContain('idle timeout');
    expect(r.detail).toBe('stream disconnected before completion: idle timeout waiting for SSE');
  });

  it('details 也要跟着进详情，不能丢', () => {
    const r = turnFailureCopy('upstream failed', 'HTTP 503');
    expect(r.detail).toBe('upstream failed（HTTP 503）');
  });

  /**
   * **我们自己写给用户的中文仍然直接显示**。网关那句就是为这一刻写的，
   * 把它也折起来等于用一种信息损失换另一种。
   */
  it('中文原因直接显示，不折叠', () => {
    const r = turnFailureCopy('与模型服务的连接中断，重试多次仍未成功。');
    expect(r.text).toBe('与模型服务的连接中断，重试多次仍未成功。');
    expect(r.detail).toBeUndefined();
  });
});

describe('动作失败时给用户看的那句话', () => {
  /**
   * **`Error invoking remote method ...` 不许到用户眼前。**
   *
   * 2026-09-27 的用户截图：点「停止」失败之后弹出来的错误条写着
   * `Error invoking remote method 'evowork:interrupt': JsonRpcCallError: turn/interrupt 失败 (code -32600)`
   * —— 内部通道名、内部错误类、裸错误码三样齐全，而对用户没有任何可操作信息。
   *
   * 成因是旧实现「有 message 就显示 message」：调用方为每个动作写的兜底文案
   * **几乎永远轮不到**。所以这里钉的是"轮得到"，不是"某个具体措辞"。
   */
  it('IPC 包装与内部错误类不许泄漏到错误条（2026-09-27 用户截图）', () => {
    const fallback = '没能停下这个任务。';
    const leaked = new Error(
      "Error invoking remote method 'evowork:interrupt': JsonRpcCallError: turn/interrupt 失败 (code -32600)",
    );
    expect(actionErrorText(leaked, fallback)).toBe(fallback);

    // 单独一条：只剥包装不够 —— 剥完还剩内部错误类时也要退回兜底
    expect(actionErrorText(new Error('JsonRpcCallError: 什么什么'), fallback)).toBe(fallback);
    expect(actionErrorText(new Error('turn/interrupt 失败 (code -32600)'), fallback)).toBe(
      fallback,
    );
    expect(actionErrorText(new Error('boom\n    at foo (bar.js:1:1)'), fallback)).toBe(fallback);

    // **我们自己写给用户的那句话仍要显示** —— 否则这个修复会把有用的信息也一起吞掉
    const ours = new Error('与模型服务的连接中断，重试多次仍未成功。');
    expect(actionErrorText(ours, fallback)).toBe('与模型服务的连接中断，重试多次仍未成功。');
    expect(actionErrorText(new Error('   '), fallback)).toBe(fallback);
    expect(actionErrorText('不是 Error 对象', fallback)).toBe(fallback);
  });

  it('打开任务时权威历史是顺序真源，流式增量叠上去', () => {
    const history = [
      { id: 'u1', type: 'userMessage', text: '问' },
      { id: 'a1', type: 'agentMessage', text: '答（历史）' },
    ];
    const live = [
      { id: 'a1', type: 'agentMessage', text: '答（还在流）' },
      { id: 'a2', type: 'agentMessage', text: '刚到的一句' },
    ];
    expect(applyHistory(live, history)).toEqual([
      { id: 'u1', type: 'userMessage', text: '问' },
      { id: 'a1', type: 'agentMessage', text: '答（还在流）' },
      { id: 'a2', type: 'agentMessage', text: '刚到的一句' },
    ]);
  });
});

describe('Composer 可见 token 与结构化引用一致', () => {
  const candidates = [
    {
      id: 'skill:/skills/presentations/SKILL.md',
      label: '演示文稿',
      name: 'presentations',
      category: 'skill' as const,
      insertAs: 'skill' as const,
      path: '/skills/presentations/SKILL.md',
    },
    {
      id: 'file:/w/Q3.xlsx',
      label: 'Q3.xlsx',
      category: 'file' as const,
      insertAs: 'mention' as const,
      path: '/w/Q3.xlsx',
    },
  ];
  const references = [
    { type: 'skill' as const, name: 'presentations', path: '/skills/presentations/SKILL.md' },
    { type: 'mention' as const, name: 'Q3.xlsx', path: '/w/Q3.xlsx' },
  ];

  it.each(['/演示文稿', '$演示文稿', '/presentations'])(
    '保留仍有 %s / @文件 token 的引用',
    (token) => {
      expect(
        reconcileComposerReferences(`用 ${token} 处理 @Q3.xlsx `, references, candidates),
      ).toEqual(references);
    },
  );

  it('删除可见 token 时同步删除后台结构化引用', () => {
    expect(reconcileComposerReferences('只处理 @Q3.xlsx ', references, candidates)).toEqual([
      references[1],
    ]);
  });
});

describe('任务输出恢复', () => {
  it('重试会无损带回 mention / skill / localImage 引用', () => {
    expect(
      lastUserMessageRequest([
        {
          id: 'u1',
          type: 'userMessage',
          content: [
            { type: 'text', text: '分析这些材料' },
            { type: 'mention', name: '表格', path: '/w/a.xlsx' },
            { type: 'skill', name: 'spreadsheets', path: '/skills/spreadsheets' },
            { type: 'localImage', path: '/w/chart.png' },
          ],
        },
      ]),
    ).toEqual({
      text: '分析这些材料',
      references: [
        { type: 'mention', name: '表格', path: '/w/a.xlsx' },
        { type: 'skill', name: 'spreadsheets', path: '/skills/spreadsheets' },
        { type: 'localImage', name: 'chart.png', path: '/w/chart.png' },
      ],
    });
  });

  it('本回合 Changes 只取匹配 turnId 的文件，并用聚合 diff 补增量窗口', () => {
    const files = changedFilesFromItems(
      [
        {
          id: 'f1',
          type: 'fileChange',
          _turnId: 'old',
          changes: [{ path: 'old.md', diff: '+old' }],
        },
        {
          id: 'f2',
          type: 'fileChange',
          _turnId: 'new',
          changes: [{ path: 'new.md', diff: '+new' }],
        },
      ],
      'new',
      'diff --git a/new.md b/new.md\n--- /dev/null\n+++ b/new.md\n@@ -0,0 +1 @@\n+new\ndiff --git a/live.md b/live.md\n--- a/live.md\n+++ b/live.md\n@@ -0,0 +1 @@\n+live',
    );
    expect(files.map((file) => file.path)).toEqual(['new.md', 'live.md']);
  });

  it('同一文件在多个回合反复修改，全部变更保留每次差异和累计统计', () => {
    const files = changedFilesFromItems([
      {
        id: 'first',
        type: 'fileChange',
        _turnId: 'one',
        changes: [{ path: 'app.ts', added: 1, removed: 1, diff: '@@ -1 +1 @@\n-before\n+middle' }],
      },
      {
        id: 'second',
        type: 'fileChange',
        _turnId: 'two',
        changes: [{ path: 'app.ts', added: 1, removed: 1, diff: '@@ -1 +1 @@\n-middle\n+after' }],
      },
    ]);
    expect(files).toHaveLength(1);
    expect(files[0]?.diff).toContain('-before');
    expect(files[0]?.diff).toContain('+middle');
    expect(files[0]?.diff).toContain('-middle');
    expect(files[0]?.diff).toContain('+after');
    expect(files[0]).toMatchObject({ added: 2, removed: 2 });
  });

  it('本回合聚合 diff 优先于最后一项补丁，展示修改前到最终状态的净差异', () => {
    const aggregate =
      'diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-before\n+after';
    const files = changedFilesFromItems(
      [
        {
          id: 'first',
          type: 'fileChange',
          _turnId: 'one',
          changes: [{ path: 'app.ts', diff: '@@ -1 +1 @@\n-before\n+middle' }],
        },
        {
          id: 'second',
          type: 'fileChange',
          _turnId: 'one',
          changes: [{ path: 'app.ts', diff: '@@ -1 +1 @@\n-middle\n+after' }],
        },
      ],
      'one',
      aggregate,
    );
    expect(files).toHaveLength(1);
    expect(files[0]?.diff).toBe(aggregate);
    expect(files[0]).toMatchObject({ added: 1, removed: 1 });
  });

  it('同回合尚无聚合快照也不丢历史，后到的空 diff 不清空已有补丁', () => {
    const first = {
      id: 'first',
      type: 'fileChange',
      _turnId: 'one',
      changes: [{ path: 'app.ts', added: 1, diff: '+first' }],
    };
    const second = {
      id: 'second',
      type: 'fileChange',
      _turnId: 'one',
      changes: [{ path: 'app.ts', added: 1, diff: '+second' }],
    };
    expect(changedFilesFromItems([first, second], 'one')[0]?.diff).toMatch(
      /\+first[\s\S]*\+second/,
    );
    expect(
      changedFilesFromItems([first, { ...second, changes: [{ path: 'app.ts' }] }], 'one')[0]?.diff,
    ).toBe('+first');
  });

  it('绝对路径 FileChange 与工作目录下的相对聚合路径只展示一个文件', () => {
    const items = [
      {
        id: 'f1',
        type: 'fileChange',
        _turnId: 'one',
        changes: [
          { path: '/work/src/app.ts', diff: '-middle\n+after' },
          { path: '/other/src/app.ts', diff: '-outside\n+changed', outsideWorkspace: true },
        ],
      },
    ];
    const aggregate =
      'diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-before\n+after\ndiff --git a//other/src/app.ts b//other/src/app.ts\n--- a//other/src/app.ts\n+++ b//other/src/app.ts\n@@ -1 +1 @@\n-outside\n+changed';
    const files = changedFilesFromItems(items, 'one', aggregate, '/work');
    expect(files).toHaveLength(2);
    expect(files[0]?.path).toBe('/work/src/app.ts');
    expect(files[0]?.diff).toContain('-before');
    expect(files[0]?.diff).not.toContain('middle');
    expect(files[1]).toMatchObject({ path: '/other/src/app.ts', outsideWorkspace: true });
  });

  it('Windows 路径与相对路径按任务目录归并，逐项历史也能统一点路径', () => {
    const files = changedFilesFromItems(
      [
        {
          id: 'first',
          type: 'fileChange',
          changes: [{ path: 'C:\\work\\src\\app.ts', diff: '+first' }],
        },
        {
          id: 'second',
          type: 'fileChange',
          changes: [{ path: './src/../src/app.ts', diff: '+second' }],
        },
      ],
      undefined,
      undefined,
      'C:\\work',
    );
    expect(files).toHaveLength(1);
    expect(files[0]?.diff).toMatch(/\+first[\s\S]*\+second/);
  });

  it('聚合快照以最终状态为准，已恢复原文的文件不再显示虚假改动', () => {
    const items = [
      {
        id: 'first',
        type: 'fileChange',
        _turnId: 'one',
        changes: [{ path: 'app.ts', diff: '-before\n+middle' }],
      },
      {
        id: 'second',
        type: 'fileChange',
        _turnId: 'one',
        changes: [{ path: 'app.ts', diff: '-middle\n+before' }],
      },
    ];
    expect(changedFilesFromItems(items, 'one', '')).toEqual([]);
    expect(changedFilesFromItems(items)[0]?.diff).toMatch(/-before[\s\S]*\+before/);
  });
});

describe('手动选模型（03 §4.5 / §2.4）', () => {
  it('下拉里按 provider 分组列出网关给的模型，并画出缺失能力', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('选择模型'));

    fireEvent.click(screen.getByLabelText('选择模型'));
    expect(screen.getByRole('menuitem', { name: /deepseek\/deepseek-v4-flash/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /moonshot\/kimi-k3/ })).toBeTruthy();
    // D2「降级必须显式」：不支持的能力**渲染出来**（灰色划除），不隐藏
    expect(screen.getAllByLabelText('不支持读图').length).toBe(1);
  });

  /** 这条就是需求本身：选中的那个必须真的跟着消息发出去。 */
  it('选中一个模型后，发出去的消息带的是**它**，不是场景默认值', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('选择模型'));

    fireEvent.click(screen.getByLabelText('选择模型'));
    fireEvent.click(screen.getByRole('menuitem', { name: /moonshot\/kimi-k3/ }));

    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '做个周报' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });

    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith({
        draftId: expect.any(String),
        submissionId: expect.any(String),
        recovery: expect.any(Object),
        text: '做个周报',
        scenarioId: 'office',
        modelId: 'evowork/kimi-k3',
        modeId: 'request-approval',
      }),
    );
  });

  it('选「帮我批准」后发出去的是这个档，不是场景默认的请求批准', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('审批档'));

    fireEvent.click(screen.getByLabelText('审批档'));
    fireEvent.click(screen.getByRole('menuitem', { name: /帮我批准/ }));

    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '做个周报' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });

    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ text: '做个周报', modeId: 'approve-for-me' }),
      ),
    );
  });

  it('帮我批准未接通时不能发出这个档', async () => {
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, approvalsReviewerAvailable: false }),
    });
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('审批档'));

    fireEvent.click(screen.getByLabelText('审批档'));
    await waitFor(() =>
      expect(
        (screen.getByRole('menuitem', { name: /帮我批准/ }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );

    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '做个周报' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });

    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ text: '做个周报', modeId: 'request-approval' }),
      ),
    );
  });

  it('完全访问未确认时不发出这个档', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('审批档'));

    fireEvent.click(screen.getByLabelText('审批档'));
    fireEvent.click(screen.getByRole('menuitem', { name: /完全访问/ }));
    expect(screen.getByRole('alertdialog', { name: '开启完全访问？' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '装个依赖' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    expect(bridge.send).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ text: '装个依赖', modeId: 'request-approval' }),
      ),
    );
  });

  it('任务发出后切到完全访问，会立即把新档位交给主进程', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('需求输入'));

    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '抓取行情' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() => expect(bridge.send).toHaveBeenCalled());

    fireEvent.click(screen.getByLabelText('审批档'));
    fireEvent.click(screen.getByRole('menuitem', { name: /完全访问/ }));
    fireEvent.click(screen.getByRole('button', { name: '仅当前任务使用完全访问' }));

    await waitFor(() =>
      expect(bridge.setTaskMode).toHaveBeenCalledWith({
        threadId: 't1',
        modeId: 'full-access',
      }),
    );
  });

  it('手动选过之后出现"已被你改过"的圆点（03 §2.5）', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByLabelText('选择模型'));
    expect(screen.queryByLabelText(/模型已被你改过/)).toBeNull();

    fireEvent.click(screen.getByLabelText('选择模型'));
    fireEvent.click(screen.getByRole('menuitem', { name: /moonshot\/kimi-k3/ }));

    await waitFor(() => expect(screen.getByLabelText(/模型已被你改过/)).toBeTruthy());
  });

  /**
   * 03 §8：网关不通时**在发送之前就说**，并禁用发送。
   * 上一版的表现是：能打字、能回车、任务建出来、然后失败 —— 用户唯一能做的是再试一次。
   */
  it('网关连不上 → danger 条 + 发送按钮禁用，而不是让用户发出去再失败', async () => {
    const { bridge } = fakeBridge({
      listModels: vi.fn(async () => ({ models: [], unavailable: '连不上模型网关' })),
    });
    render(<App bridge={bridge} />);

    await waitFor(() => expect(screen.getByText('连不上模型网关')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '做个周报' } });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    expect(bridge.send).not.toHaveBeenCalled();
  });

  it('没配模型时指向设置页添加，不是就地录入三家密钥', async () => {
    const { bridge } = fakeBridge({
      listModels: vi.fn(async (): Promise<ModelCatalogResult> => ({
        models: [],
        reason: 'no-keys',
        unavailable: '本机网关没有启动：一家模型厂商的密钥都没有配置',
      })),
    });
    render(<App bridge={bridge} />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '去设置添加模型' })).toBeTruthy(),
    );
    expect(screen.queryByText('DeepSeek API 密钥')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '去设置添加模型' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: '自定义模型' })).toBeTruthy());
  });

  /**
   * 打开一个用别的模型跑过的旧任务 → 下拉必须显示**那个任务的**模型。
   *
   * 少了它，用户打开旧任务直接接着问一句，那一句会被发给当前选中的模型 ——
   * 又一次"静默换模型"，而且完全看不出来。
   */
  it('切到旧任务时，下拉跟着那个任务上次用的模型走', async () => {
    const { bridge, emit } = fakeBridge();
    render(<App bridge={bridge} />);
    // 场景没给默认模型 → 先选中列表里第一个
    await waitFor(() =>
      expect(screen.getByLabelText('选择模型').textContent).toContain('deepseek/deepseek-v4-flash'),
    );

    emit.ui?.({
      type: 'task-created',
      task: {
        id: 't-old',
        title: '上周的周报',
        status: 'completed',
        timeLabel: '2 天前',
        updatedAt: Date.now(),
        sectionId: 'ungrouped',
        modelId: 'evowork/kimi-k3',
      },
    });
    fireEvent.click(await screen.findByText('上周的周报'));

    await waitFor(() =>
      expect(screen.getByLabelText('选择模型').textContent).toContain('moonshot/kimi-k3'),
    );
  });

  it('「检查模型接入」重新拉一次列表 —— 用户通常是去把网关起起来了再回来点它', async () => {
    const listModels = vi.fn(async () => ({ models: [], unavailable: '连不上模型网关' }));
    const { bridge } = fakeBridge({ listModels });
    render(<App bridge={bridge} />);

    await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: '检查模型接入' }));
    await waitFor(() => expect(listModels).toHaveBeenCalledTimes(2));
  });
});

/* ─────────────────── 侧边栏六个入口的路由（02 §1）─────────────────── */

describe('侧边栏的六个入口都要有落点', () => {
  /*
   * 2026-09-06 之前：`app.tsx` 只挂了 Home / TaskWorkspace / Sidebar，
   * `onNavSelect` 没人传 —— 项目 / 技能·连接器 / 自动化 / 资料库 / 更多
   * **点了没有任何反应**。用户看到的是一个六个菜单项、五个是死的应用，
   * 而"点了没反应"与"坏了"在界面上完全无法区分。
   */
  it('点「资料库」进资料库页，并去拉那一页的数据', async () => {
    const openResultFile = vi.fn(async () => undefined);
    const getLibrary = vi.fn(async () => ({
      rows: [
        {
          id: 'a1',
          name: '季度汇报.pptx',
          source: 'artifact' as const,
          owner: '我',
          location: '/Users/x/work',
          accessedAt: Date.now(),
          artifactType: 'presentation',
        },
      ],
    }));
    const { bridge } = fakeBridge({ getLibrary, openResultFile });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: /资料库/ }));
    expect(await screen.findByText('季度汇报.pptx')).toBeTruthy();
    expect(getLibrary).toHaveBeenCalled();
    fireEvent.click(screen.getByText('季度汇报.pptx').closest('tr') as HTMLElement);
    expect(openResultFile).toHaveBeenCalledWith({ artifactId: 'a1' });
  });

  it('点「自动化」进自动化页；一条都没有时说清"绑这台电脑、关机不跑"', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);

    expect(
      (await screen.findByRole('button', { name: '新建任务' })).getAttribute('aria-current'),
    ).toBe('page');

    fireEvent.click(screen.getByRole('button', { name: /自动化/ }));
    expect(await screen.findByText('还没有定时任务')).toBeTruthy();
    // Q8 / R9：这两条要在**看到列表时**就说，不是等它漏跑了再解释
    expect(screen.getByText(/关机期间不会执行/)).toBeTruthy();
    // 02 §2：主区换了，侧边栏选中态也要跟上。猜成「没选任务 = 首页」会让高亮停在「新建任务」
    expect(screen.getByRole('button', { name: '自动化' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      screen.getByRole('button', { name: '新建任务' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('点「资料库」点亮的是「资料库」，从用户菜单进设置则哪一项都不点亮', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: /资料库/ }));
    expect(screen.getByRole('button', { name: '资料库' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      screen.getByRole('button', { name: '新建任务' }).getAttribute('aria-current'),
    ).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
    await waitFor(() => expect(bridge.getModelAccess).toHaveBeenCalled());
    // 02 §2：`/settings/*` 不点亮任何一级导航（从「更多」进入）
    expect(
      screen.getByRole('button', { name: '新建任务' }).getAttribute('aria-current'),
    ).toBeNull();
    expect(screen.getByRole('button', { name: '资料库' }).getAttribute('aria-current')).toBeNull();
  });

  /*
   * 还没做的页面**说清是没做**，不留一个空白主区
   * （CLAUDE.md §9.1：降级、跳过、认不出来都要如实说）。
   */
  it('智能体对话可单独选模型，取消不改默认值，开始后继续使用所选模型', async () => {
    const { bridge } = fakeBridge({
      pickAttachments: async () => [
        {
          id: 'old',
          name: '旧草稿.txt',
          kind: 'document',
          sizeLabel: '1 KB',
          state: 'ready',
          references: [{ type: 'mention', name: '旧草稿.txt', path: '/tmp/旧草稿.txt' }],
        },
      ],
    });
    bridge.listAgentWorkspace = vi.fn(async () => [
      { ...newSingleAgent(), id: 'saved', revision: 1, name: '周报助手' },
    ]);
    render(<App bridge={bridge} />);
    fireEvent.change(await screen.findByLabelText('需求输入'), { target: { value: '首页未发送' } });
    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /添加本地文件/ }));
    await screen.findByText('旧草稿.txt');
    fireEvent.click(await screen.findByRole('button', { name: '智能体' }));
    const start = await screen.findByRole('button', { name: '开始对话' });
    const selectKimi = () => {
      fireEvent.click(start);
      const picker = screen.getByLabelText('选择模型');
      expect(picker.textContent).toContain('deepseek/deepseek-v4-flash');
      fireEvent.click(picker);
      fireEvent.click(screen.getByRole('menuitem', { name: /moonshot\/kimi-k3/ }));
    };
    selectKimi();
    const picker = screen.getByLabelText('选择模型');
    fireEvent.click(picker);
    fireEvent.keyDown(picker, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '模型列表' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(bridge.send).not.toHaveBeenCalled();
    selectKimi();
    fireEvent.change(screen.getByLabelText('任务需求'), { target: { value: '整理周报' } });
    fireEvent.click(screen.getByRole('button', { name: '开始任务' }));
    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ agentId: 'saved', text: '整理周报', modelId: 'evowork/kimi-k3' }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByLabelText('选择模型').textContent).toContain('moonshot/kimi-k3');
    const input = screen.getByLabelText('需求输入');
    expect(input).toHaveProperty('value', '');
    expect(screen.queryByText('旧草稿.txt')).toBeNull();
    fireEvent.change(input, { target: { value: '精简内容' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(bridge.send).toHaveBeenLastCalledWith(
        expect.objectContaining({ threadId: 't1', text: '精简内容', modelId: 'evowork/kimi-k3' }),
      ),
    );
    expect(vi.mocked(bridge.send).mock.calls[1]?.[0].references).toBeUndefined();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '侧边栏' })).getByRole('button', {
        name: '新建任务',
      }),
    );
    expect(screen.getByLabelText('需求输入')).toHaveProperty('value', '首页未发送');
    expect(screen.getByText('旧草稿.txt')).toBeTruthy();
  });

  it('智能体入口保留插件，后台配置跨导航恢复，保存不创建任务', async () => {
    const { bridge } = fakeBridge();
    let configurations: import('@evowork/store/agent-workspace-model').AgentWorkspaceItem[] = [];
    bridge.listAgentWorkspace = vi.fn(async () => configurations);
    bridge.saveAgentWorkspace = vi.fn(async ({ agent }) => {
      const saved = { ...agent, revision: 1 };
      configurations = [saved];
      return saved;
    });
    render(<App bridge={bridge} />);
    const entry = await screen.findByRole('button', { name: '智能体' });
    fireEvent.click(entry);
    expect(entry.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: '插件' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '新建智能体' }));
    await screen.findByLabelText(/智能体名称/);
    fireEvent.change(screen.getByLabelText(/智能体名称/), { target: { value: '前端审阅助手' } });
    fireEvent.change(screen.getByLabelText(/角色说明/), { target: { value: '供页面审阅' } });
    fireEvent.change(screen.getByLabelText(/^工作指令/), { target: { value: '整理输入材料' } });
    fireEvent.click(screen.getByRole('button', { name: '保存智能体' }));
    await screen.findByRole('article', { name: '前端审阅助手' });
    fireEvent.click(screen.getByRole('button', { name: '插件' }));
    await screen.findByRole('tab', { name: '技能' });
    fireEvent.click(screen.getByRole('button', { name: '智能体' }));
    expect(await screen.findByRole('article', { name: '前端审阅助手' })).toBeTruthy();
    expect(bridge.send).not.toHaveBeenCalled();
    expect(bridge.createExpert).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole('article', { name: '前端审阅助手' })).getByRole('button', {
        name: '编辑',
      }),
    );
    await screen.findByLabelText(/智能体名称/);
    fireEvent.change(screen.getByLabelText(/智能体名称/), { target: { value: '未保存的名称' } });
    fireEvent.click(screen.getByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
    const leave = await screen.findByRole('dialog', { name: '离开当前配置？' });
    fireEvent.click(within(leave).getByRole('button', { name: '继续编辑' }));
    expect((screen.getByLabelText(/智能体名称/) as HTMLInputElement).value).toBe('未保存的名称');
  });

  it('插件页是真目录，不是「还没做好」', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '插件' }));
    expect(await screen.findByRole('tab', { name: '技能' })).toBeTruthy();
    expect((await screen.findAllByText('文档')).length).toBeGreaterThan(0);
    expect(screen.queryByText('技能·连接器还没做好')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: '专家' }));
    expect(await screen.findByText('还没有专家')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: '连接器' }));
    expect(await screen.findByText(/官方连接器目录将在后续版本提供/)).toBeTruthy();
  });

  it('Composer 的「使用插件」列出已装技能，选中后只填入不自动发送', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /使用插件/ }));
    expect(await screen.findByRole('dialog', { name: '使用插件' })).toBeTruthy();
    const skill = await screen.findByRole('menuitem', { name: /文档/ });
    expect(skill.textContent).toContain('生成文档');

    fireEvent.click(skill);
    expect((screen.getByLabelText('需求输入') as HTMLTextAreaElement).value).not.toBe('');
    expect(bridge.send).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /使用插件/ }));
    fireEvent.click(screen.getByRole('button', { name: '管理插件 →' }));
    expect(await screen.findByRole('tab', { name: '技能' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: '使用插件' })).toBeNull();
  });

  it('已有任务未选项目时，添加本地文件仍打开选择器', async () => {
    const pickAttachments = vi.fn(async () => [
      {
        id: 'a1',
        name: '周报.docx',
        kind: 'document' as const,
        sizeLabel: '12 KB',
        state: 'ready' as const,
        references: [
          { type: 'mention' as const, name: '周报.docx', path: '/w/uploads/x/周报.docx' },
        ],
      },
    ]);
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        tasks: [
          {
            id: 't1',
            title: 'hello. 介绍一下自己',
            status: 'completed' as const,
            timeLabel: '刚刚',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
            cwd: '/Users/x/default',
          },
        ],
      }),
      pickAttachments,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('hello. 介绍一下自己'));
    fireEvent.click(await screen.findByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /添加本地文件/ }));
    await waitFor(() =>
      expect(pickAttachments).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: 't1', draftId: expect.any(String) }),
      ),
    );
    expect(await screen.findByText('周报.docx')).toBeTruthy();
  });

  it('发送还没结束时添加的文件会排上，结束后仍然出现', async () => {
    let finishSend: (value: { threadId: string }) => void = () => undefined;
    const sendGate = new Promise<{ threadId: string }>((resolve) => {
      finishSend = resolve;
    });
    const pickAttachments = vi.fn(async () => [
      {
        id: 'later',
        name: '补充.docx',
        kind: 'document' as const,
        sizeLabel: '1 KB',
        state: 'ready' as const,
        references: [{ type: 'mention' as const, name: '补充.docx', path: '/w/uploads/补充.docx' }],
      },
    ]);
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        tasks: [
          {
            id: 't1',
            title: 'hello. 介绍一下自己',
            status: 'completed' as const,
            timeLabel: '刚刚',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
            cwd: '/Users/x/default',
          },
        ],
      }),
      send: vi.fn(() => sendGate),
      pickAttachments,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('hello. 介绍一下自己'));
    const input = await screen.findByLabelText('需求输入');
    fireEvent.change(input, { target: { value: '先发这一句' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(bridge.send).toHaveBeenCalled());
    expect(pickAttachments).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /添加本地文件/ }));
    expect(pickAttachments).not.toHaveBeenCalled();
    finishSend({ threadId: 't1' });
    expect(await screen.findByText('补充.docx')).toBeTruthy();
    expect(pickAttachments).toHaveBeenCalledTimes(1);
  });

  it('首页未选项目就添加本地文件时说明原因，不静默没反应', async () => {
    const pickAttachments = vi.fn(async () => {
      throw new Error('先选择一个项目，附件会保存在项目的 uploads 目录。');
    });
    const { bridge } = fakeBridge({ pickAttachments });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /添加本地文件/ }));
    expect(await screen.findByText(/先选择一个项目/)).toBeTruthy();
  });

  describe('当前模型读不了图时的附件（03 §8）', () => {
    /*
     * 03 §8 的接缝：Composer 画的、`send()` 发的必须是同一份。
     * 默认选中的 deepseek-v4-flash 在这组夹具里标着「不支持读图」，kimi-k3 能读图。
     */
    const SCREENSHOT = {
      id: 'img',
      name: '截图.png',
      kind: 'image' as const,
      sizeLabel: '已保存到项目',
      state: 'ready' as const,
      references: [
        { type: 'localImage' as const, name: '截图.png', path: '/w/uploads/a/截图.png' },
      ],
    };

    async function attach(pickAttachments: NonNullable<EvoworkBridge['pickAttachments']>) {
      const { bridge } = fakeBridge({ pickAttachments });
      render(<App bridge={bridge} />);
      await waitFor(() =>
        expect(screen.getByLabelText('选择模型').textContent).toContain('deepseek-v4-flash'),
      );
      fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /添加本地文件/ }));
      await waitFor(() => expect(pickAttachments).toHaveBeenCalled());
      fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '整理一下' } });
      return bridge;
    }

    it('文档解析失败先阻止发送，明确选择原文件后清除错误并只发送路径', async () => {
      const rawReference = {
        type: 'mention' as const,
        name: '空白.doc',
        path: '/w/uploads/original.doc',
      };
      const bridge = await attach(
        vi.fn(async () => [
          {
            id: 'doc',
            name: '空白.doc',
            kind: 'document' as const,
            sizeLabel: '解析失败',
            state: 'failed' as const,
            error: '没有可提取的内容。',
            references: [],
            rawReference,
          },
        ]),
      );
      expect(await screen.findByText(/没有可提取的内容/)).toBeTruthy();
      expect(screen.queryByText('已引用原文件')).toBeNull();
      fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
      expect(bridge.send).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: '以原始文件引用' }));
      expect(screen.queryByText(/没有可提取的内容|解析失败|未添加/)).toBeNull();
      expect(screen.getByText('已引用原文件')).toBeTruthy();
      fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
      await waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({ references: [rawReference] }),
        ),
      );
    });

    it('当前模型读不了图：附件区就拒掉图片、不发出去；换成能读图的模型，图片照常发', async () => {
      const bridge = await attach(vi.fn(async () => [SCREENSHOT]));
      expect(
        await screen.findByText('《截图.png》当前模型不支持图片输入，可切换模型。'),
      ).toBeTruthy();
      expect(screen.queryByText(/将向对话模型发送/)).toBeNull();
      fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
      expect(bridge.send).not.toHaveBeenCalled();

      // attachments 本身没被改写：换了模型，图片就回来了
      fireEvent.click(screen.getByLabelText('选择模型'));
      fireEvent.click(screen.getByRole('menuitem', { name: /moonshot\/kimi-k3/ }));
      await waitFor(() => expect(screen.queryByText(/当前模型不支持图片输入/)).toBeNull());
      expect(screen.getByText('将向对话模型发送 1 张图片。')).toBeTruthy();
      fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
      await waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({
            modelId: 'evowork/kimi-k3',
            references: SCREENSHOT.references,
          }),
        ),
      );
    });

    it('被拦下的图片改用原始文件引用后发出去的是路径，不是图片', async () => {
      const bridge = await attach(vi.fn(async () => [SCREENSHOT]));
      fireEvent.click(await screen.findByRole('button', { name: '以原始文件引用' }));
      expect(
        screen.getByText('将向对话模型发送 1 个文件的路径。后续读取的内容也可能发给模型。'),
      ).toBeTruthy();
      fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
      await waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({
            references: [{ type: 'mention', name: '截图.png', path: '/w/uploads/a/截图.png' }],
          }),
        ),
      );
    });

    it('带插图的文档发给读不了图的模型：文字照常发、插图留下，并说一声', async () => {
      const text = { type: 'text' as const, text: '已上传《年报.docx》，正文在 content.md' };
      const mention = { type: 'mention' as const, name: '年报.docx', path: '/w/uploads/b/' };
      const bridge = await attach(
        vi.fn(async () => [
          {
            id: 'doc',
            name: '年报.docx',
            kind: 'document' as const,
            sizeLabel: '已保存到项目',
            state: 'ready' as const,
            references: [
              text,
              {
                type: 'localImage' as const,
                name: '年报.docx',
                path: '/w/uploads/b/assets/p1.png',
              },
              mention,
            ],
          },
        ]),
      );
      expect(
        await screen.findByText(/1 份文档摘要及路径。当前模型不支持读图，已排除文档插图/),
      ).toBeTruthy();
      fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
      await waitFor(() =>
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({ references: [text, mention] }),
        ),
      );
    });
  });

  it('中断失败时说明原因，不让停止按钮变成没反应', async () => {
    const interrupt = vi.fn(async () => {
      throw new Error('内核没有响应。');
    });
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        tasks: [
          {
            id: 't-run',
            title: '正在跑',
            status: 'running' as const,
            timeLabel: '刚刚',
            updatedAt: Date.now(),
            sectionId: 'ungrouped',
          },
        ],
      }),
      interrupt,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('正在跑'));
    fireEvent.click(await screen.findByRole('button', { name: '停止' }));
    await waitFor(() => expect(interrupt).toHaveBeenCalledWith('t-run'));
    expect(await screen.findByText('内核没有响应。')).toBeTruthy();
  });

  /*
   * 「助理」2026-09-07 下架（02 §4.2 标注，方案保留）。
   *
   * 钉住的是**下架**这件事本身：它的方案（常驻特殊 Thread、固定 cwd、默认 Ask、
   * 自动压缩、读用户级记忆）一行都没有，所以侧边栏里不该有一格去承诺它。
   * 把它加回来之前，得先有那条链路 —— 否则这条断言应该失败。
   */
  it('侧边栏没有「助理」入口，也没有它的空页', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);

    await screen.findByRole('button', { name: /新建任务/ });
    expect(screen.queryByRole('button', { name: /助理/ })).toBeNull();
    expect(screen.queryByText(/助理/)).toBeNull();
  });

  it('从别的页面点「新建任务」回到首页', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: /资料库/ }));
    expect(screen.queryByLabelText('需求输入')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /新建任务/ }));
    expect(await screen.findByLabelText('需求输入')).toBeTruthy();
  });

  /*
   * **每次进都重拉**：这三张表随时在被别的东西写（调度器在跑、watcher 在索引产物、
   * hook 在写审计）。缓存一份的话，用户跑完一个任务回到资料库看不到新产物，
   * 而他没有任何理由知道要刷新。
   */
  it('离开再进资料库会重新拉一次', async () => {
    const getLibrary = vi.fn(async () => ({ rows: [] }));
    const { bridge } = fakeBridge({ getLibrary });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: /资料库/ }));
    await waitFor(() => expect(getLibrary).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /新建任务/ }));
    fireEvent.click(screen.getByRole('button', { name: /资料库/ }));
    await waitFor(() => expect(getLibrary).toHaveBeenCalledTimes(2));
  });
});

describe('首次启动直接进入主界面（02 §9）', () => {
  it.each([false, true])(
    '旧引导标记 %s 都不阻止使用，不要求选择目录或安装组件',
    async (onboarded) => {
      const { bridge } = fakeBridge({
        getStartup: async () => ({ ...STARTUP, onboarded, workspaces: [] }),
      });
      render(<App bridge={bridge} />);
      expect(await screen.findByLabelText('需求输入')).toBeTruthy();
      expect(screen.getByLabelText('选择项目').textContent).toContain('不使用项目');
      expect(screen.queryByRole('heading', { name: '欢迎使用 EvoWork' })).toBeNull();
      expect(screen.queryByRole('button', { name: '开始使用' })).toBeNull();
      expect(screen.queryByRole('button', { name: '现在安装' })).toBeNull();
      expect(bridge.completeOnboarding).not.toHaveBeenCalled();
      expect(bridge.setWorkingDirectory).not.toHaveBeenCalled();
      expect(bridge.createProject).not.toHaveBeenCalled();
      expect(bridge.installOfficeRuntime).not.toHaveBeenCalled();
    },
  );

  it('已有项目不被自动选中', async () => {
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        onboarded: false,
        workspaces: [{ id: 'p1', name: '已有项目', path: '/projects/existing' }],
      }),
    });
    render(<App bridge={bridge} />);
    expect(await screen.findByLabelText('需求输入')).toBeTruthy();
    expect(screen.getByLabelText('选择项目').textContent).toContain('不使用项目');
  });
});

/*
 * 「项目」页接线（Task 13）。
 *
 * 前十二个任务分别把纯逻辑包、两张 sqlite 表、协议声明、内核镜像调用、十个 IPC
 * 动作、两个 React 页面各自做对了——**接线本身没有单测能抓**（CLAUDE.md §9.1）。
 * 这里测的不是任何一个模块，是缝：点侧边栏到拉列表、点卡片到拉详情、
 * 拒绝到显示、成功到不重拉、新建任务到落点预选、内核事件到条件刷新。
 */
describe('项目页接线（Task 13）', () => {
  const PROJECT_CARD = {
    id: 'p1',
    name: '季度汇报',
    rootDisplay: '~/w/q3',
    rootMissing: false,
    taskCount: 2,
    artifactCount: 1,
  };

  const PROJECT_DETAIL = {
    id: 'p1',
    name: '季度汇报',
    rootDisplay: '~/w/q3',
    rootMissing: false,
    tasks: [],
    fileActions: [],
    automations: [],
  };

  it('侧栏「查看所有项目」会去拉列表，而不是显示"还没做好"', async () => {
    const listProjects = vi.fn(async () => ({ projects: [PROJECT_CARD] }));
    const { bridge } = fakeBridge({ listProjects });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await waitFor(() => expect(listProjects).toHaveBeenCalled());
    expect(await screen.findByText('季度汇报')).toBeTruthy();
    expect(screen.queryByText('项目页还没做好')).toBeNull();
  });

  it('侧栏 + 直接打开创建框，创建成功后新项目立刻出现在左侧', async () => {
    let created = false;
    const getStartup = vi.fn(async () => ({
      ...STARTUP,
      workspaces: created ? [{ id: 'p1', name: '季度汇报', path: '/Users/li/w/q3' }] : [],
    }));
    const createProject = vi.fn(async () => {
      created = true;
      return { ok: true, projects: [PROJECT_CARD] };
    });
    const { bridge } = fakeBridge({
      getStartup,
      createProject,
      pickProjectDirectory: vi.fn(async () => ({ path: '/Users/li/w/q3' })),
    });
    render(<App bridge={bridge} />);

    await screen.findByRole('heading', { name: '有什么可以帮忙的？' });
    fireEvent.click(screen.getByRole('button', { name: '创建项目' }));
    expect(screen.getByRole('dialog', { name: '创建项目' })).toBeTruthy();

    fireEvent.click(screen.getByText('选择目录'));
    await waitFor(() =>
      expect((screen.getByLabelText('目录') as HTMLInputElement).value).toBe('/Users/li/w/q3'),
    );
    fireEvent.click(screen.getByRole('button', { name: '创建' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '季度汇报' })).toBeTruthy());
    expect(createProject).toHaveBeenCalledWith({
      name: 'q3',
      path: '/Users/li/w/q3',
    });
    // 首次启动一次，创建成功后再校正一次侧栏工作空间快照。
    expect(getStartup).toHaveBeenCalledTimes(2);
    // 这是机器上唯一的项目：下拉不能继续显示「选择项目」，否则发出去的任务没有 cwd。
    await waitFor(() =>
      expect(screen.getByLabelText('选择项目').textContent).toContain('不使用项目'),
    );
  });

  it('点卡片进详情页，且详情是单独拉的 —— 列表里没有文件树与记忆', async () => {
    const readProjectDetail = vi.fn(async () => PROJECT_DETAIL);
    const listProjectDir = vi.fn(async () => [
      { name: 'src', path: '~/w/q3/src', isDirectory: true, noisy: false },
    ]);
    const readAgentsMemo = vi.fn(async () => ({ exists: true, content: '先看 README' }));
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      readProjectDetail,
      listProjectDir,
      readAgentsMemo,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await screen.findByText('季度汇报');
    // 列表页此刻还没有理由拉详情三件套 —— 这条钉住"按需拉"，不是"进了这一页就顺带全拉了"
    expect(readProjectDetail).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('季度汇报'));
    await waitFor(() => expect(readProjectDetail).toHaveBeenCalledWith({ id: 'p1' }));
    expect(listProjectDir).toHaveBeenCalledWith({ id: 'p1' });
    expect(readAgentsMemo).toHaveBeenCalledWith({ id: 'p1' });
    fireEvent.click(await screen.findByRole('tab', { name: '文件' }));
    expect(await screen.findByText('src')).toBeTruthy();
    fireEvent.click(await screen.findByRole('tab', { name: '项目说明' }));
    expect((screen.getByLabelText('项目说明') as HTMLTextAreaElement).value).toBe('先看 README');
  });

  it('新建被拒时把原话显示出来 —— 不是静默什么都不发生', async () => {
    const createProject = vi.fn(async () => ({
      ok: false,
      refused: '这个目录被安全策略拦下了（受保护目录），换一个吧。',
      projects: [],
    }));
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [] }),
      createProject,
      // 对话框的「选择目录」调的是纯选目录动作（C1），不再是 `pickWorkspace`
      pickProjectDirectory: vi.fn(async () => ({ path: '/Users/li/.ssh' })),
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await waitFor(() => expect(screen.getByText(/还没有项目/)).toBeTruthy());

    // 空态里那个「新建空间」→ 对话框 → 选目录 → 创建
    fireEvent.click(screen.getAllByText('新建项目')[1] as HTMLElement);
    fireEvent.click(screen.getByText('选择目录'));
    await waitFor(() =>
      expect((screen.getByLabelText('目录') as HTMLInputElement).value).toBe('/Users/li/.ssh'),
    );
    fireEvent.click(screen.getByText('创建'));

    await waitFor(() =>
      expect(createProject).toHaveBeenCalledWith({ name: '.ssh', path: '/Users/li/.ssh' }),
    );
    expect((await screen.findAllByText(/被安全策略拦下了/)).length).toBeGreaterThan(0);
  });

  it('新建成功后直接用返回的新列表刷新 —— 不再多调一次 listProjects', async () => {
    const listProjects = vi.fn(async () => ({ projects: [] }));
    const createProject = vi.fn(async () => ({
      ok: true,
      projects: [PROJECT_CARD],
    }));
    const { bridge } = fakeBridge({
      listProjects,
      createProject,
      pickProjectDirectory: vi.fn(async () => ({ path: '/Users/li/w/q3' })),
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await waitFor(() => expect(listProjects).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getAllByText('新建项目')[0] as HTMLElement);
    fireEvent.click(screen.getByText('选择目录'));
    await waitFor(() =>
      expect((screen.getByLabelText('目录') as HTMLInputElement).value).toBe('/Users/li/w/q3'),
    );
    fireEvent.click(screen.getByText('创建'));

    expect(await screen.findByText('季度汇报')).toBeTruthy();
    // 卡片是从 createProject 的返回值直接渲染出来的，不是再拉了一次列表
    expect(listProjects).toHaveBeenCalledTimes(1);
  });

  /*
   * ── C1：选目录 + 按创建只能建出一个空间 ──
   *
   * 上面几条测试里 `pickWorkspace`/`pickProjectDirectory`、`createProject` 全是
   * `vi.fn`——两边各自"看起来对"，但缝上的事这类测试抓不到：真正的
   * `pickWorkspace`（Task 9）选完会**立刻建成一个空间**，而这里如果对话框仍然
   * 错误地调它而不是纯选目录的 `pickProjectDirectory`，用户选目录再按「创建」
   * 就会插入两行。这条不 mock 桥这一侧的任何项目动作，直接用真实的
   * `createRendererActions`（内存 sqlite + 假 `pickDirectory` 端口）驱动整条
   * UI 流程，然后数落库里到底有几个空间。
   */
  it('真实 createRendererActions：选目录再按创建只建出一个空间，不是两个', async () => {
    const store = openStore({ path: ':memory:' });
    const adapter = {
      listTasks: vi.fn(() => []),
      catalog: vi.fn(() => undefined),
      mirrorProjectCreate: vi.fn(async () => undefined),
      mirrorProjectUpdate: vi.fn(async () => undefined),
      mirrorProjectDelete: vi.fn(async () => undefined),
    } as unknown as Adapter;

    const realActions = createRendererActions({
      appName: 'EvoWork',
      appVersion: '0.0.0',
      store,
      adapter,
      projectPorts: {
        home: '/Users/li',
        rootExists: () => true,
        realpath: async (p) => p,
        isSymlink: async () => false,
        pickDirectory: async () => '/w/picked',
        readDir: async () => [],
        openFolder: async () => {},
        readTextFile: async () => undefined,
        readBinaryFile: async () => undefined,
        writeTextFile: async () => {},
      },
    });

    const { bridge } = fakeBridge({
      listProjects: () => realActions.listProjects(),
      createProject: (input) => realActions.createProject(input),
      // 两个都接到真实实现：如果 app.tsx 的源码修复被回退（对话框又调回
      // `pickWorkspace`），这里会真的撞上它的建空间副作用，而不是一个乖乖
      // 什么都不做的 vi.fn——这正是这条测试要能抓到回退的地方。
      pickWorkspace: () => realActions.pickWorkspace(),
      pickProjectDirectory: () => realActions.pickProjectDirectory(),
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await waitFor(() => expect(screen.getByText(/还没有项目/)).toBeTruthy());

    fireEvent.click(screen.getAllByText('新建项目')[1] as HTMLElement);
    fireEvent.click(screen.getByText('选择目录'));
    await waitFor(() =>
      expect((screen.getByLabelText('目录') as HTMLInputElement).value).toBe('/w/picked'),
    );
    fireEvent.click(screen.getByText('创建'));

    await waitFor(() => expect(screen.getAllByText('picked')).toHaveLength(1));
    // DOM 里只有一张卡片还不够扎实——直接数落库里的行数，卡片渲染层面的巧合排除掉
    expect((await realActions.listProjects()).projects).toHaveLength(1);
  });

  it('「在此项目新建任务」把首页的项目预选上 —— 否则跳过去还得再选一次', async () => {
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        workspaces: [{ id: 'p1', name: '季度汇报', path: '~/w/q3' }],
      }),
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await screen.findByText('季度汇报');
    fireEvent.click(screen.getByLabelText('季度汇报 的更多操作'));
    fireEvent.click(screen.getByText('在此项目新建任务'));

    // 回到首页（需求输入框在），且工作空间下拉上真的选中了这个空间 ——
    // 只断言回到了首页而不断言选中项，"点了没换页"与"换页了但没选中"这两种坏法都会被漏掉。
    // 下拉触发按钮的可及名固定是"选择工作空间"（`aria-label`），选中的项文字在按钮内部，
    // 所以用 getByLabelText 拿到按钮本体再看它的文本，而不是按可及名去找"季度汇报"
    expect(await screen.findByLabelText('需求输入')).toBeTruthy();
    expect(screen.getByLabelText('选择项目').textContent).toContain('季度汇报');
  });

  it('projects-changed 事件到达时刷新列表 —— 但本机增删不等它', async () => {
    const listProjects = vi.fn(async () => ({ projects: [] }));
    const { bridge, emit } = fakeBridge({ listProjects });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await waitFor(() => expect(listProjects).toHaveBeenCalledTimes(1));

    emit.ui?.({ type: 'projects-changed' });
    await waitFor(() => expect(listProjects).toHaveBeenCalledTimes(2));
  });

  it('projects-changed 到达但不在项目页时不刷新 —— 回去才需要看到新数据', async () => {
    const listProjects = vi.fn(async () => ({ projects: [] }));
    const { bridge, emit } = fakeBridge({ listProjects });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await waitFor(() => expect(listProjects).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /新建任务/ }));

    emit.ui?.({ type: 'projects-changed' });
    // 给事件循环一个机会：如果错误地不看 view 就刷新，这里就会变成 2
    await Promise.resolve();
    expect(listProjects).toHaveBeenCalledTimes(1);
  });

  it('改名 / 移除 / 导入都直接用返回的新列表，且改名对话框预填旧名字', async () => {
    const renameProject = vi.fn(async () => ({
      ok: true,
      projects: [{ ...PROJECT_CARD, name: '年度汇报' }],
    }));
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      renameProject,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await screen.findByText('季度汇报');
    fireEvent.click(screen.getByLabelText('季度汇报 的更多操作'));
    fireEvent.click(screen.getByText('改名'));
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('季度汇报');
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '年度汇报' } });
    fireEvent.click(screen.getByText('保存'));

    await waitFor(() => expect(renameProject).toHaveBeenCalledWith({ id: 'p1', name: '年度汇报' }));
    expect(await screen.findByText('年度汇报')).toBeTruthy();
  });

  it('移除确认后调 removeProject 并用返回的新列表刷新', async () => {
    const removeProject = vi.fn(async () => ({ ok: true, projects: [] }));
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      removeProject,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await screen.findByText('季度汇报');
    fireEvent.click(screen.getByLabelText('季度汇报 的更多操作'));
    fireEvent.click(screen.getByText('从列表移除'));
    fireEvent.click(screen.getByText('移除'));

    await waitFor(() => expect(removeProject).toHaveBeenCalledWith({ id: 'p1' }));
    await waitFor(() => expect(screen.getByText(/还没有项目/)).toBeTruthy());
  });

  it('「导入现有文件夹」直接调 importProject，不弹对话框', async () => {
    const importProject = vi.fn(async () => ({ ok: true, projects: [PROJECT_CARD] }));
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [] }),
      importProject,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await waitFor(() => expect(screen.getByText(/还没有项目/)).toBeTruthy());
    fireEvent.click(screen.getAllByText('导入现有文件夹')[0] as HTMLElement);

    await waitFor(() => expect(importProject).toHaveBeenCalled());
    expect(await screen.findByText('季度汇报')).toBeTruthy();
  });

  it('列表与详情里的打开文件夹都能对上当前项目', async () => {
    const openProjectFolder = vi.fn(async () => undefined);
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      readProjectDetail: async () => PROJECT_DETAIL,
      openProjectFolder,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await screen.findByText('季度汇报');
    fireEvent.click(screen.getByLabelText('季度汇报 的更多操作'));
    fireEvent.click(screen.getByText('打开所在文件夹'));
    await waitFor(() => expect(openProjectFolder).toHaveBeenCalledWith({ id: 'p1' }));

    openProjectFolder.mockClear();
    fireEvent.click(screen.getByText('季度汇报'));
    await screen.findByText('~/w/q3', { selector: 'p' });
    fireEvent.click(screen.getByText('打开文件夹'));
    await waitFor(() => expect(openProjectFolder).toHaveBeenCalledWith({ id: 'p1' }));
  });

  it('打开文件夹失败时说明原因，不静默没反应', async () => {
    const openProjectFolder = vi.fn(async () => {
      throw new Error('找不到这个项目的文件夹。');
    });
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      openProjectFolder,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    await screen.findByText('季度汇报');
    fireEvent.click(screen.getByLabelText('季度汇报 的更多操作'));
    fireEvent.click(screen.getByText('打开所在文件夹'));
    expect(await screen.findByText('找不到这个项目的文件夹。')).toBeTruthy();
  });

  it('详情页展开目录懒加载子项；刷新按钮重拉根目录', async () => {
    const listProjectDir = vi.fn(async (input: { id: string; path?: string }) =>
      input.path === undefined
        ? [{ name: 'src', path: '~/w/q3/src', isDirectory: true, noisy: false }]
        : [{ name: 'index.ts', path: '~/w/q3/src/index.ts', isDirectory: false, noisy: false }],
    );
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      readProjectDetail: async () => PROJECT_DETAIL,
      listProjectDir,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    fireEvent.click(await screen.findByText('季度汇报'));
    fireEvent.click(await screen.findByRole('tab', { name: '文件' }));
    await screen.findByText('src');
    expect(listProjectDir).toHaveBeenCalledWith({ id: 'p1' });

    fireEvent.click(screen.getByText('src'));
    await waitFor(() =>
      expect(listProjectDir).toHaveBeenCalledWith({ id: 'p1', path: '~/w/q3/src' }),
    );
    expect(await screen.findByText('index.ts')).toBeTruthy();

    listProjectDir.mockClear();
    fireEvent.click(screen.getByLabelText('刷新文件树'));
    await waitFor(() => expect(listProjectDir).toHaveBeenCalledWith({ id: 'p1' }));
  });

  it('保存空间记忆调 writeAgentsMemo 并带上当前空间 id', async () => {
    const writeAgentsMemo = vi.fn(async () => ({ ok: true }));
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      readProjectDetail: async () => PROJECT_DETAIL,
      writeAgentsMemo,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    fireEvent.click(await screen.findByText('季度汇报'));
    fireEvent.click(await screen.findByRole('tab', { name: '项目说明' }));
    const textarea = await screen.findByLabelText('项目说明');
    fireEvent.change(textarea, { target: { value: '新的长期指令' } });
    fireEvent.click(screen.getByText('保存项目说明'));

    await waitFor(() =>
      expect(writeAgentsMemo).toHaveBeenCalledWith({ id: 'p1', content: '新的长期指令' }),
    );
  });

  /*
   * ── C3：`writeAgentsMemo` 的 promise 直接 reject 时也不能让用户看到"已保存" ──
   *
   * `project-detail.test.tsx` 测的是"bridge 老实返回 `{ ok: false }` 时页面怎么办"；
   * 这条测的是更底下一层——桥本身的 promise 被拒绝（对应 `ports.writeTextFile`
   * 抛出 EACCES/ENOSPC 之类）。以前 `app.tsx` 的 `saveProjectMemo` 对这个 rejection
   * 没有 `.catch`，是这个文件里唯一一个没有 `.catch` 的 bridge 调用——表现是一个没人
   * 接住的 unhandled rejection，且因为没走到 `.then`，`ProjectDetailPage` 那句
   * `.then(() => setSaved(true))` 恰好也不会执行，"看起来没问题"掩盖了这个坑。
   * 这里故意让它 reject，钉住两件事：不崩、也不显示已保存。
   */
  it('writeAgentsMemo 的 promise 被拒绝时不崩溃、不显示「已保存」', async () => {
    const writeAgentsMemo = vi.fn(async () => {
      throw new Error('ENOSPC: no space left on device');
    });
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      readProjectDetail: async () => PROJECT_DETAIL,
      writeAgentsMemo,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    fireEvent.click(await screen.findByText('季度汇报'));
    fireEvent.click(await screen.findByRole('tab', { name: '项目说明' }));
    const textarea = await screen.findByLabelText('项目说明');
    fireEvent.change(textarea, { target: { value: '新的长期指令' } });
    fireEvent.click(screen.getByText('保存项目说明'));

    await waitFor(() => expect(writeAgentsMemo).toHaveBeenCalled());
    // 拒绝理由要能看见——不是吞掉之后一片安静
    expect((await screen.findAllByText(/没能保存/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('已保存')).toBeNull();
  });

  it('详情页点任务行会像侧边栏一样真的去拉历史，而不是空对话', async () => {
    const openTask = vi.fn(async () => ({ items: [] }));
    const { bridge } = fakeBridge({
      listProjects: async () => ({ projects: [PROJECT_CARD] }),
      readProjectDetail: async () => ({
        ...PROJECT_DETAIL,
        tasks: [
          {
            id: 't9',
            title: '季度评审',
            status: 'completed' as const,
            timeLabel: '昨天',
            updatedAt: Date.now(),
            sectionId: 'x',
          },
        ],
      }),
      openTask,
    });
    render(<App bridge={bridge} />);

    fireEvent.click(await screen.findByRole('button', { name: '项目更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '查看所有项目' }));
    fireEvent.click(await screen.findByText('季度汇报'));
    fireEvent.click(await screen.findByText('季度评审'));

    await waitFor(() => expect(openTask).toHaveBeenCalledWith({ threadId: 't9' }));
  });
});

/*
 * ── 设置页的入口与接线（M10a）──
 *
 * 二级管理入口统一放在左下用户菜单，不再占用一个「更多」一级导航。
 * 现在它下面的「设置」真的有了，所以这组断言守两件事：菜单里的项能到达设置页，
 * 以及**设置页改完密钥之后 Composer 的下拉跟着变**（两处用的是同一份目录 ——
 * 各拉一次的话，"设置里明明有这个模型、下拉里却没有"会变成一次没人能复现的排查）。
 */
it('服务启动中先显示可编辑的主界面，禁止提前发送，就绪后保留草稿', async () => {
  let release!: (info: StartupInfo) => void;
  const { bridge } = fakeBridge({
    getStartup: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  render(<App bridge={bridge} />);
  const input = screen.getByLabelText('需求输入');
  fireEvent.change(input, { target: { value: '启动时写好的内容' } });
  expect(screen.getByText('正在准备本机服务…')).toBeTruthy();
  expect(screen.getByRole('button', { name: /^发送$/ })).toHaveProperty('disabled', true);
  await act(async () => {
    release(STARTUP);
  });
  await waitFor(() => expect(screen.queryByText('正在准备本机服务…')).toBeNull());
  expect(input).toHaveProperty('value', '启动时写好的内容');
});

describe('设置页（11 §4.4）', () => {
  it('后台验证中不误报未安装，完成通知自动刷新设置状态', async () => {
    let progress!: Parameters<EvoworkBridge['onRuntimeProgress']>[0];
    const status = vi.fn().mockResolvedValue({
      installed: false,
      missing: [],
      supported: true,
      checking: true,
      bundled: true,
    });
    const { bridge } = fakeBridge({
      getRuntimeStatus: status,
      onRuntimeProgress: (handler) => {
        progress = handler;
        return () => undefined;
      },
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
    fireEvent.click(await screen.findByRole('button', { name: '关于与更新' }));
    expect(await screen.findByText('正在后台验证办公组件，可以继续使用其他功能…')).toBeTruthy();
    expect(screen.queryByText('还没有安装。Word / Excel / PPT / PDF 的处理要用它。')).toBeNull();
    status.mockResolvedValue({
      installed: true,
      missing: [],
      supported: true,
      checking: false,
      bundled: true,
    });
    await act(async () => {
      progress({ phase: 'done', label: '检查完成', percent: 100 });
    });
    expect(await screen.findByText('已安装，与这个版本要求的组件一致。')).toBeTruthy();
  });

  it('启动时办公组件初始化失败，进入设置能读到原因并手动修复', async () => {
    const { bridge } = fakeBridge({
      getRuntimeStatus: async () => ({
        installed: false,
        missing: ['docx'],
        supported: true,
        error: '随包办公组件损坏，请重新安装 EvoWork。',
      }),
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
    fireEvent.click(await screen.findByRole('button', { name: '关于与更新' }));
    expect(await screen.findByText('随包办公组件损坏，请重新安装 EvoWork。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新安装' })).toBeTruthy();
  });

  it('用户菜单中的「设置」到达模型接入分区', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
    await waitFor(() => expect(bridge.getModelAccess).toHaveBeenCalled());
    expect(screen.getByRole('navigation', { name: '设置分类' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '自定义模型' })).toBeTruthy();
  });

  it('菜单里没接通的设备与同步入口不显示', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('button', { name: '本机用户 菜单' }));
    expect(screen.queryByRole('menuitem', { name: /设备与同步/ })).toBeNull();
  });

  it('在设置页加完模型后，Composer 的模型下拉用的是同一份新目录', async () => {
    const { bridge } = fakeBridge({
      addCustomModel: vi.fn(async () => ({
        ok: true,
        view: { ...ACCESS, models: [{ ...MODELS[0]!, id: 'evowork/new', label: 'new/model' }] },
      })),
    });
    render(<App bridge={bridge} />);
    await waitFor(() => screen.getByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
    /*
     * 这一页只有「自定义模型」卡（11 §4.4.1，2026-09-19 收口），加模型是唯一的写入动作，
     * 所以这条端到端就走它：目录是不是同一份，只有跨页面才看得出来。
     */
    await waitFor(() => screen.getByRole('button', { name: '添加模型' }));
    fireEvent.click(screen.getByRole('button', { name: '添加模型' }));
    fireEvent.click(screen.getByRole('button', { name: '供应商' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'DeepSeek API' }));
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'sk-new' } });
    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: 'deepseek-v4' } });
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '保存' }) as HTMLElement,
    );
    await waitFor(() => expect(bridge.addCustomModel).toHaveBeenCalled());

    // 回到首页：下拉里应该是设置页刚返回的那一份
    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    await waitFor(() => expect(screen.getByText('new/model')).toBeTruthy());
  });

  /**
   * 两个模块各自对、合起来错：`addCustomModel` 已经把新目录写进 view.models，
   * 但首页的 danger 条来自启动时那次 `listModels` 的 `unavailable`。
   * 只同步下拉、不清那条，就是「设置里明明有模型、输入框上头还说发不出任务」。
   *
   * 顺带守住：场景包里的 `evowork/deepseek-v4-flash` 不在自定义目录里时，
   * 默认就是配置的第一个模型，不弹「场景默认不可用」。
   */
  it('加完自定义模型后，首页不再说网关没起，默认用配置的第一个模型', async () => {
    const noKeys = '本机网关没有启动：一家模型厂商的密钥都没有配置，也没有自定义模型';
    const added: ModelOptionView = {
      id: 'moonshot/kimi-k3',
      label: 'moonshot/kimi-k3',
      provider: 'moonshot',
      capabilities: [],
      notices: [],
      credentialSource: 'byok',
      verified: true,
    };
    const { bridge } = fakeBridge({
      getStartup: async () => ({
        ...STARTUP,
        scenarios: [
          {
            id: 'office',
            name: '日常办公',
            chips: [],
            defaults: { modelId: 'evowork/deepseek-v4-flash' },
          },
        ],
      }),
      listModels: vi.fn(async (): Promise<ModelCatalogResult> => ({
        models: [],
        reason: 'no-keys',
        unavailable: noKeys,
      })),
      getModelAccess: vi.fn(async () => ({
        ok: true,
        view: {
          ...ACCESS,
          models: [],
          catalogUnavailable: noKeys,
          catalogReason: 'no-keys' as const,
        },
      })),
      addCustomModel: vi.fn(async () => ({
        ok: true,
        view: {
          ...ACCESS,
          customModels: [
            {
              id: added.id,
              displayName: added.label,
              provider: 'moonshot',
              upstreamModel: 'kimi-k3',
              baseUrl: 'https://api.moonshot.cn/v1',
              keySaved: true,
            },
          ],
          models: [added],
        },
      })),
    });
    render(<App bridge={bridge} />);
    await waitFor(() => expect(screen.getByText(noKeys)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '本机用户 菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
    await waitFor(() => screen.getByRole('button', { name: '添加模型' }));
    fireEvent.click(screen.getByRole('button', { name: '添加模型' }));
    fireEvent.click(screen.getByRole('button', { name: '供应商' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Kimi（Moonshot）API' }));
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'sk-kimi' } });
    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: 'kimi-k3' } });
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '保存' }) as HTMLElement,
    );
    await waitFor(() => expect(bridge.addCustomModel).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    await waitFor(() =>
      expect(screen.getByLabelText('选择模型').textContent).toContain('moonshot/kimi-k3'),
    );
    expect(screen.queryByText(/本机网关没有启动/)).toBeNull();
    expect(screen.queryByText(/场景默认的模型/)).toBeNull();
  });
});

describe('深链：挂载时那一次 takeDeeplink（02 §8）', () => {
  /*
   * **这个调用不只是取值，它还是一个信号。**
   *
   * 主进程用「渲染层来领过没有」来决定一条深链该推还是该存
   * （`service-host.ts` 的 `rendererSubscribed`）。删掉它，主进程会一直以为
   * 渲染层还没订阅，于是**每一条深链都被存进队列**——而队列只在挂载时领一次，
   * 应用开着的时候点链接就再也没有反应了。
   *
   * 那种故障没有任何报错，所以它需要一条自己的测试。
   */
  it('一挂载就去领一次，这是主进程判断「订阅好了」的唯一依据', async () => {
    const { bridge } = fakeBridge();
    render(<App bridge={bridge} />);
    await waitFor(() => expect(bridge.takeDeeplink).toHaveBeenCalled());
  });

  it('首次启动直接进入主界面时也能看到深链拒绝原因', async () => {
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, onboarded: false }),
      takeDeeplink: vi.fn(async () => ({
        refused: '这份产物不在这台电脑上 —— 它是别人分享给你的，请用网页上的「下载」。',
      })),
    });
    render(<App bridge={bridge} />);

    expect(await screen.findByLabelText('需求输入')).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByText('这份产物不在这台电脑上 —— 它是别人分享给你的，请用网页上的「下载」。'),
      ).toBeTruthy(),
    );
  });

  it('领回来的那条深链要真的被用上 —— 不是领了就扔', async () => {
    /*
     * 正向对照：上面那条只证明"调了"。一个 `takeDeeplink: () => undefined` 的空实现
     * 同样能让它绿，而那时冷启动的链接照样是丢的。
     */
    const { bridge } = fakeBridge({
      takeDeeplink: vi.fn(async () => ({ refused: '该任务不在本机，可能创建于其他设备。' })),
    });
    render(<App bridge={bridge} />);
    await waitFor(() =>
      expect(screen.getByText('该任务不在本机，可能创建于其他设备。')).toBeTruthy(),
    );
  });
});

describe('Composer 文件夹动作与草稿', () => {
  it('文件夹创建后选中项目并保留正文；只有发送时才创建任务', async () => {
    let created = false;
    const importProject = vi.fn(async () => {
      created = true;
      return { ok: true, projectId: 'p1', reused: false, projects: [] };
    });
    const { bridge } = fakeBridge({
      importProject,
      getStartup: async () => ({
        ...STARTUP,
        workspaces: created ? [{ id: 'p1', name: 'Repo', path: '/w/repo' }] : [],
      }),
    });
    render(<App bridge={bridge} />);
    const input = await screen.findByLabelText('需求输入');
    fireEvent.change(input, { target: { value: '先保留这份草稿' } });
    fireEvent.click(screen.getByLabelText('选择项目'));
    fireEvent.click(screen.getByRole('menuitem', { name: /选择文件夹/ }));
    await waitFor(() => expect(screen.getByLabelText('选择项目').textContent).toContain('Repo'));
    expect((input as HTMLTextAreaElement).value).toBe('先保留这份草稿');
    expect(bridge.send).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'p1',
          text: '先保留这份草稿',
          draftId: expect.any(String),
          submissionId: expect.any(String),
          recovery: expect.any(Object),
        }),
      ),
    );
  });
  it('文件夹选择返回前新建草稿，不把旧结果选入新草稿', async () => {
    let resolve!: (value: { ok: boolean; projectId: string; projects: [] }) => void;
    const importProject = vi.fn(
      () =>
        new Promise<{ ok: boolean; projectId: string; projects: [] }>((done) => {
          resolve = done;
        }),
    );
    const { bridge } = fakeBridge({ importProject });
    render(<App bridge={bridge} />);
    await screen.findByLabelText('需求输入');
    fireEvent.click(screen.getByLabelText('选择项目'));
    fireEvent.click(screen.getByRole('menuitem', { name: /选择文件夹/ }));
    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    resolve({ ok: true, projectId: 'old-project', projects: [] });
    await waitFor(() =>
      expect(screen.getByLabelText('选择项目').textContent).toContain('不使用项目'),
    );
    expect(bridge.send).not.toHaveBeenCalled();
  });
});

describe('宿主恢复的待确认发送', () => {
  it('启动核对完成后选择工作目录，仍显示真实的文件准备提示', async () => {
    let finish!: (value: { ok: boolean; projects: [] }) => void;
    const importProject = vi.fn(
      () => new Promise<{ ok: boolean; projects: [] }>((resolve) => (finish = resolve)),
    );
    const { bridge } = fakeBridge({ getPendingSend: async () => undefined, importProject });
    render(<App bridge={bridge} />);
    const project = await screen.findByLabelText('选择项目');
    await waitFor(() => expect(project).toHaveProperty('disabled', false));
    fireEvent.click(project);
    fireEvent.click(screen.getByRole('menuitem', { name: /选择文件夹/ }));
    expect(importProject).toHaveBeenCalledOnce();
    expect(screen.getByText('正在准备文件和工作目录…')).toBeTruthy();
    await act(async () => finish({ ok: false, projects: [] }));
    expect(screen.queryByText('正在准备文件和工作目录…')).toBeNull();
    expect(project).toHaveProperty('disabled', false);
  });

  it('启动核对发送记录时不显示文件准备提示，保留草稿且核对完成前不能发送', async () => {
    let finish!: (value: undefined) => void;
    const { bridge } = fakeBridge({
      getPendingSend: () => new Promise<undefined>((resolve) => (finish = resolve)),
    });
    render(<App bridge={bridge} />);
    const input = await screen.findByLabelText('需求输入');
    expect(screen.queryByText('正在准备文件和工作目录…')).toBeNull();
    fireEvent.change(input, { target: { value: '启动时输入的草稿' } });
    expect(screen.getByRole('button', { name: '发送' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(bridge.send).not.toHaveBeenCalled();

    await act(async () => finish(undefined));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '发送' })).toHaveProperty('disabled', false),
    );
    expect(input).toHaveProperty('value', '启动时输入的草稿');
    expect(screen.queryByText('正在准备文件和工作目录…')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ text: '启动时输入的草稿' }),
      ),
    );
  });

  it('没有浏览器缓存也恢复原身份和审批档，确认收到后才向宿主确认清理', async () => {
    const payload = {
      submissionId: 'durable-send',
      draftId: 'durable-draft',
      text: '崩溃后待确认的需求',
      modeId: 'full-access' as const,
      modelId: 'evowork/deepseek-v4-flash',
    };
    const acknowledgeSend = vi.fn(async () => undefined);
    const { bridge } = fakeBridge({ getPendingSend: async () => payload, acknowledgeSend });
    render(<App bridge={bridge} />);
    expect(await screen.findByDisplayValue(payload.text)).toBeTruthy();
    expect(screen.getByText('完全访问')).toBeTruthy();
    expect(acknowledgeSend).not.toHaveBeenCalled();
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    await waitFor(() => expect(bridge.send).toHaveBeenCalledWith(payload));
    expect(acknowledgeSend).toHaveBeenCalledWith({ submissionId: payload.submissionId });
  });
});

it('恢复接口失败时保留禁止发送状态，不能靠新身份绕过未知回执', async () => {
  const { bridge } = fakeBridge({
    getPendingSend: async () => {
      throw new Error('storage unavailable');
    },
  });
  render(<App bridge={bridge} />);
  expect(await screen.findByText(/没能恢复待确认发送/)).toBeTruthy();
  expect(screen.queryByText('正在准备文件和工作目录…')).toBeNull();
  fireEvent.change(screen.getByLabelText('需求输入'), { target: { value: '不能盲目重发' } });
  expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
  expect(bridge.send).not.toHaveBeenCalled();
});

it('取消离开设置不会提前清理聊天草稿或附件', async () => {
  const discardComposerDraft = vi.fn(async () => {});
  const { bridge } = fakeBridge({ discardComposerDraft });
  render(<App bridge={bridge} />);
  const input = await screen.findByLabelText('需求输入');
  fireEvent.change(input, { target: { value: '尚未发送的聊天草稿' } });
  fireEvent.click(screen.getByRole('button', { name: /菜单$/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: '设置' }));
  await screen.findByRole('heading', { name: '模型' });
  fireEvent.click(screen.getByRole('button', { name: '用量与预算' }));
  await screen.findByRole('heading', { name: '用量与预算' });
  fireEvent.click(screen.getByRole('button', { name: '单任务用量上限' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '自定义' }));
  fireEvent.change(screen.getByLabelText('用量上限（tokens）'), { target: { value: '200000' } });
  discardComposerDraft.mockClear();
  fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
  const dialog = await screen.findByRole('dialog', { name: '设置尚未保存' });
  expect(discardComposerDraft).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  expect((screen.getByLabelText('用量上限（tokens）') as HTMLInputElement).value).toBe('200000');
});

describe('任务引导的异步草稿保护', () => {
  const row = (id: string) => ({
    id,
    title: id + '已完成任务',
    status: 'completed' as const,
    timeLabel: '刚刚',
    updatedAt: 1,
    sectionId: 'ungrouped',
  });
  const candidate = (id = 'a') => ({
    id: id + '-suggestion',
    threadId: id,
    sourceTurnId: 'turn',
    title: '验收结果',
    prompt: id + '检查交付结果。',
  });
  it('进行中和待审批时不读取下一步建议，完成后正常读取', async () => {
    const getNextActions = vi.fn(async () => [candidate()]);
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [{ ...row('a'), status: 'running' }] }),
      getNextActions,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('a已完成任务'));
    await act(async () => {
      emit.ui?.({ type: 'task-updated', taskId: 'a', status: 'pending' });
      emit.ui?.({ type: 'next-actions-changed', taskId: 'a' });
    });
    expect(getNextActions).not.toHaveBeenCalled();
    act(() => emit.ui?.({ type: 'task-updated', taskId: 'a', status: 'completed' }));
    await waitFor(() =>
      expect(screen.getByLabelText('需求输入').getAttribute('placeholder')).toBe(
        candidate().prompt,
      ),
    );
  });
  it('执行服务断开时隐藏已完成任务的建议，重连后重新核实', async () => {
    let notify!: Parameters<EvoworkBridge['onNotice']>[0];
    const getNextActions = vi.fn(async () => [candidate()]);
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [row('a')] }),
      getNextActions,
      onNotice: (handler) => {
        notify = handler;
        return () => undefined;
      },
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('a已完成任务'));
    const placeholder = () => screen.getByLabelText('需求输入').getAttribute('placeholder');
    await waitFor(() => expect(placeholder()).toBe(candidate().prompt));
    act(() => notify({ kind: 'kernel-lost', text: '连接断开' }));
    expect(placeholder()).not.toBe(candidate().prompt);
    expect(getNextActions).toHaveBeenCalledOnce();
    act(() => notify({ kind: 'kernel-restarted', text: '连接恢复' }));
    await waitFor(() => expect(placeholder()).toBe(candidate().prompt));
    expect(getNextActions).toHaveBeenCalledTimes(2);
  });
  it('下一步建议刷新断开时清除过期候选，不把可选建议报成任务错误，恢复后能重新显示', async () => {
    const getNextActions = vi.fn(async () => [candidate()]);
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [row('a')] }),
      getNextActions,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('a已完成任务'));
    const placeholder = () => screen.getByLabelText('需求输入').getAttribute('placeholder');
    await waitFor(() => expect(placeholder()).toBe(candidate().prompt));
    getNextActions.mockRejectedValueOnce(new Error());
    await act(async () => emit.ui?.({ type: 'next-actions-changed', taskId: 'a' }));
    await waitFor(() => expect(placeholder()).not.toBe(candidate().prompt));
    expect(screen.queryByText('没能读取下一步建议。')).toBeNull();
    act(() => emit.ui?.({ type: 'next-actions-changed', taskId: 'a' }));
    await waitFor(() => expect(placeholder()).toBe(candidate().prompt));
  });
  it('采纳等待宿主回执时继续输入，回执不能覆盖新草稿，也不发送', async () => {
    let finish!: (value: ReturnType<typeof candidate>) => void;
    const actOnNextAction = vi.fn(
      () =>
        new Promise<ReturnType<typeof candidate>>((resolve) => {
          finish = resolve;
        }),
    );
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [row('a')] }),
      getNextActions: vi.fn(async () => [candidate()]),
      actOnNextAction,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('a已完成任务'));
    const box = screen.getByLabelText('需求输入');
    await waitFor(() => expect(box.getAttribute('placeholder')).toBe(candidate().prompt));
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    await waitFor(() => expect(actOnNextAction).toHaveBeenCalledOnce());
    fireEvent.change(box, { target: { value: '等待时输入的新草稿' } });
    await act(async () => {
      finish(candidate());
    });
    expect(box).toHaveProperty('value', '等待时输入的新草稿');
    expect(bridge.send).not.toHaveBeenCalled();
  });
  it('软刷新不能让已经可采纳的建议闪退或吞掉 Tab，采纳仍只填草稿', async () => {
    let refresh!: (value: ReturnType<typeof candidate>[]) => void;
    let calls = 0;
    const getNextActions = vi.fn(async () =>
      ++calls === 1
        ? [candidate()]
        : new Promise<ReturnType<typeof candidate>[]>((resolve) => {
            refresh = resolve;
          }),
    );
    const accept = vi.fn(async () => candidate());
    const { bridge, emit } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [row('a')] }),
      getNextActions,
      actOnNextAction: accept,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('a已完成任务'));
    const input = screen.getByLabelText('需求输入');
    await waitFor(() => expect(input.getAttribute('placeholder')).toBe(candidate().prompt));
    await act(async () => {
      emit.ui?.({ type: 'next-actions-changed', taskId: 'a' });
    });
    await waitFor(() => expect(getNextActions).toHaveBeenCalledTimes(2));
    expect(input.getAttribute('placeholder')).toBe(candidate().prompt);
    fireEvent.keyDown(input, { key: 'Tab' });
    await waitFor(() => expect(input).toHaveProperty('value', candidate().prompt));
    expect(accept).toHaveBeenCalledOnce();
    expect(bridge.send).not.toHaveBeenCalled();
    await act(async () => {
      refresh([]);
    });
    expect(input).toHaveProperty('value', candidate().prompt);
  });
  it('切换任务后，旧查询迟到不能替换新建议', async () => {
    let finish!: (value: ReturnType<typeof candidate>[]) => void;
    const getNextActions = vi.fn(async ({ threadId }: { threadId: string }) =>
      threadId === 'a'
        ? new Promise<ReturnType<typeof candidate>[]>((resolve) => {
            finish = resolve;
          })
        : [candidate('b')],
    );
    const { bridge } = fakeBridge({
      getStartup: async () => ({ ...STARTUP, tasks: [row('a'), row('b')] }),
      getNextActions,
    });
    render(<App bridge={bridge} />);
    fireEvent.click(await screen.findByText('a已完成任务'));
    await waitFor(() => expect(getNextActions).toHaveBeenCalledWith({ threadId: 'a' }));
    fireEvent.click(screen.getByText('b已完成任务'));
    const input = screen.getByLabelText('需求输入');
    await waitFor(() => expect(input.getAttribute('placeholder')).toBe(candidate('b').prompt));
    await act(async () => {
      finish([candidate('a')]);
    });
    expect(input.getAttribute('placeholder')).toBe(candidate('b').prompt);
  });
});

it('子代理投影完成后刷新入口且旧的空列表不能覆盖新子任务', async () => {
  const rootRow = {
    id: 'late-root',
    title: '延迟投影根任务',
    status: 'running' as const,
    timeLabel: '刚刚',
    updatedAt: 1,
    sectionId: 'ungrouped',
  };
  const childRow = {
    ...rootRow,
    id: 'late-child',
    title: '延迟投影子任务',
    parentThreadId: rootRow.id,
    status: 'pending' as const,
  };
  let finishOld!: (rows: readonly (typeof childRow)[]) => void;
  const listSubtasks = vi.fn(
    () =>
      new Promise<readonly (typeof childRow)[]>((resolve) => {
        finishOld = resolve;
      }),
  );
  const { bridge, emit } = fakeBridge({
    getStartup: async () => ({ ...STARTUP, tasks: [rootRow] }),
    listSubtasks,
  });
  render(<App bridge={bridge} />);
  fireEvent.click(await screen.findByText(rootRow.title));
  await waitFor(() => expect(finishOld).toBeDefined());
  act(() => emit.ui?.({ type: 'subtasks-changed', taskId: rootRow.id, subtasks: [childRow] }));
  expect(await screen.findByRole('button', { name: '子任务 1' })).toBeTruthy();
  await act(async () => {
    finishOld([]);
  });
  expect(screen.getByRole('button', { name: '子任务 1' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '子任务 1' }));
  fireEvent.click(await screen.findByText(childRow.title));
  expect(await screen.findByRole('button', { name: '返回根任务' })).toBeTruthy();
  expect(
    within(screen.getByRole('navigation', { name: '侧边栏' })).queryByText(childRow.title),
  ).toBeNull();
});

it('子任务抽屉跟进状态和移除通知', async () => {
  const rootRow = {
    id: 'status-root',
    title: '状态根任务',
    status: 'running' as const,
    timeLabel: '刚刚',
    updatedAt: 1,
    sectionId: 'ungrouped',
  };
  const childRow = {
    ...rootRow,
    id: 'status-child',
    title: '状态子任务',
    parentThreadId: rootRow.id,
  };
  const { bridge, emit } = fakeBridge({
    getStartup: async () => ({ ...STARTUP, tasks: [rootRow] }),
    listSubtasks: async () => [childRow],
  });
  render(<App bridge={bridge} />);
  fireEvent.click(await screen.findByText(rootRow.title));
  fireEvent.click(await screen.findByRole('button', { name: '子任务 1' }));
  const drawer = screen.getByRole('complementary', { name: '子任务详情' });
  act(() => emit.ui?.({ type: 'task-updated', taskId: childRow.id, status: 'pending' }));
  expect(await within(drawer).findByText(/待你确认/)).toBeTruthy();
  act(() => emit.ui?.({ type: 'task-removed', taskId: childRow.id }));
  await waitFor(() => expect(within(drawer).queryByText(childRow.title)).toBeNull());
});
