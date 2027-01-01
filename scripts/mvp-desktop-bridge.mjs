/* global window */
export function installDesktopBridge(page) {
  return page.addInitScript(() => {
    window.evowork = {
      ledgerCall: ({ taskId: _taskId, ...p }) => window.ledger(p),
      openTask: async ({ threadId }) => {
        if (window.continuation) return window.resumeStep('openTask', { threadId });
        window.openedTask = threadId;
        return { items: [], turns: [] };
      },
      send: async (input) => {
        if (window.continuation) return window.resumeStep('send', input);
        window.resumed = { opened: window.openedTask, ...input };
        return { threadId: input.threadId };
      },
      getTaskResults: async () => ({ artifacts: [] }),
      getLibrary: async () => ({ rows: [] }),
      getAudit: async () => ({ records: [], retentionDays: 90, retentionWarningDays: 7 }),
      getAutomations: async () => ({ automations: [], runs: {}, deviceName: '测试' }),
      getModelAccess: async () => ({ view: {} }),
      getPreferences: async () => ({}),
      getWorkingDirectory: async () => ({}),
      getCatalog: async () => ({ skills: [], connectors: [], plugins: [] }),
      listProjects: async () => ({ projects: [] }),
      refreshVisible: async () => {},
      getComposerContext: async () => ({ mentions: [], commands: [], plugins: [] }),
      getRuntimeStatus: async () => ({ installed: true, missing: [], supported: true }),
      onRuntimeProgress: () => () => {},
      listModels: async () => ({ models: [] }),
      getProfile: async () => ({
        kind: 'enterprise',

        memberName: '陈晓岚',
        departmentName: '经营部',
        positionCode: 'boss',
        ...(await window.businessSpace()),

        manager: true,
        grantedApps: ['psi.inventory', 'psi.purchase', 'psi.sales-quote', 'psi.finance'].map(
          (appId) => ({ appId, level: 'operate' }),
        ),
        entitledApps: ['psi.inventory', 'psi.purchase', 'psi.sales-quote', 'psi.finance'],
        pauses: window.continuation ? [window.continuation.pause] : [],
      }),
      getStartup: async () => ({
        onboarded: true,
        appName: 'EvoWork',
        appVersion: '0.0.0',
        userName: '测试',
        cases: [],
        tasks: [
          {
            id: window.continuation?.pause.localTaskId ?? 'paused-task',
            title: '暂停的报价任务',
            status: 'failed',
            modelId: window.continuation?.model ?? 'acceptance-model',
            updatedAt: Date.now(),
          },
        ],
        scenarios: ['会议纪要', '表格核对', '合同初审', '岗位说明书', '采购比价', '经营分析'].map(
          (name, i) => ({ id: String(i), name, chips: [], defaults: {} }),
        ),
        permissions: [],
        workspaces: [],
        models: [],
        notices: [],
      }),
      onUiEvent: (listener) => {
        window.ledgerEvent = listener;
        return () => {
          if (window.ledgerEvent === listener) delete window.ledgerEvent;
        };
      },
      onNotice: () => () => {},
      onDegrade: () => () => {},
      onPendingApprovals: () => () => {},
      takeDeeplink: async () => undefined,
      getPendingApprovals: async () => [],
      getModels: async () => ({ models: [] }),
    };
  });
}
