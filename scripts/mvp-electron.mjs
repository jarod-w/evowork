// 使用构建后的渲染页、预加载、ProfileHost 与本地身份服务，替代内核及设备宿主。
import { app, BrowserWindow, ipcMain, session } from 'electron';
import { createRequire } from 'node:module';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
const dir = process.argv[2];
const root = path.resolve(import.meta.dirname, '../apps/desktop/dist');
const { ProfileHost, loginCompany, profileRoot } = createRequire(import.meta.url)(
  path.join(dir, 'modules/profile.cjs'),
);
const profiles = new ProfileHost();
const { openStore } = createRequire(import.meta.url)(path.join(dir, 'modules/store.cjs'));
const { createModelAccess } = createRequire(import.meta.url)(path.join(dir, 'modules/models.cjs'));
const secret = randomUUID(),
  taskId = randomUUID();
let store, models;
function openSpace(profile) {
  const home = profileRoot(dir, profile);
  mkdirSync(home, { recursive: true });
  store = openStore({ path: path.join(home, 'evowork.db') });
  const file = (name) => path.join(home, name);
  // 仅合成值，隔离测试不触碰系统钥匙串。
  models = createModelAccess({
    paths: {
      home,
      kernelHome: file('kernel'),
      secrets: file('secrets.bin'),
      secretsPlain: file('secrets.plain.json'),
      appConfig: file('app.toml'),
      modelsFile: file('models.toml'),
      gatewayEnv: file('gateway.env'),
      gatewayToken: file('gateway-token'),
      requirements: file('requirements.toml'),
    },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(plain),
      decryptString: (bytes) => bytes.toString(),
    },
    baseEnv: {},
    kernelBaseUrl: 'http://127.0.0.1:8787/v1',
    readFlag: () => undefined,
    writeFlag: () => {},
  });
}
function checkSpace(personal) {
  assert.equal(models.env().MOONSHOT_API_KEY, personal ? secret : undefined);
  assert.equal(store.threads.get(taskId)?.title, personal ? '个人验收任务' : undefined);
}

app.setPath('userData', dir);
const responses = {
  refreshVisible: null,
  listModels: { models: [] },
  getUpdateStatus: { state: 'idle' },
  getMobileCompanionStatus: { connected: false },
  getStartup: {
    onboarded: true,
    appName: 'EvoWork',
    appVersion: '0.6.14',
    userName: '测试',
    cases: [],
    tasks: [],
    scenarios: [],
    permissions: [],
    workspaces: [],
    models: [],
    notices: [],
  },
  getPendingApprovals: [],
  getModels: { models: [] },
  getRuntimeStatus: { installed: true, missing: [], supported: true },
  getLibrary: { rows: [] },
  getComposerContext: { mentions: [], commands: [], plugins: [] },
  getAudit: { records: [], retentionDays: 90, retentionWarningDays: 7 },
  getAutomations: { automations: [], runs: {}, deviceName: '测试' },
  getModelAccess: { view: {} },
  getCatalog: { skills: [], plugins: [], connectors: [] },
  listProjects: [],
  getPendingSend: null,
  takeDeeplink: null,
  getPreferences: {},
  getWorkingDirectory: {},
  getWorkspaceList: [],
};
async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*'] },
    (_request, cb) => cb({ cancel: true }),
  );
  openSpace(profiles.profile);
  assert(models.saveProviderKey({ providerId: 'moonshot', apiKey: secret }));
  const at = Math.floor(Date.now() / 1000);
  store.threads.upsertFromThread({
    id: taskId,
    name: '个人验收任务',
    model: 'moonshot',
    cwd: dir,
    turns: [],
    status: { type: 'idle' },
    createdAt: at,
    updatedAt: at,
  });
  checkSpace(true);
  for (const [k, v] of Object.entries(responses)) {
    ipcMain.handle('evowork:' + k, () => {
      if (k !== 'getStartup') return v;
      const row = store.threads.get(taskId);
      return {
        ...v,
        tasks: row
          ? [
              {
                id: taskId,
                title: row.title,
                modelId: row.model,
                updatedAt: row.updated_at,
                status: 'idle',
              },
            ]
          : [],
      };
    });
  }
  ipcMain.handle('evowork:getProfile', () => profiles.profile);
  ipcMain.handle('evowork:ledgerCall', () => ({ queue: [], tasks: [] }));
  const targets = [];
  ipcMain.handle('evowork:switchProfile', async (_event, target) => {
    targets.push(target);
    return profiles.switch(
      () =>
        loginCompany(undefined, async (url) => {
          assert.equal(new URL(url).origin, process.env.EVOWORK_WEB_ORIGIN);
          process.send({ url });
        }),
      async () => store.close(),
      async (next) => openSpace(next?.profile ?? { kind: 'personal' }),
      target,
    );
  });
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 820,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(root, 'preload/index.bundle.cjs'),
    },
  });
  const wc = win.webContents;
  await win.loadFile(path.join(root, 'renderer/index.html'));
  await wc.executeJavaScript('window.confirm=()=>true;void 0');
  async function locate(selector, click = true) {
    for (let i = 0; i < 300; i++) {
      const target = await wc.executeJavaScript(
        `(()=>{const a=document.querySelector(${JSON.stringify(selector)});if(!a||a.disabled)return null;const r=a.getBoundingClientRect();return r.width?{x:Math.floor(r.left+12),y:Math.floor(r.top+10)}:null})()`,
      );
      if (target) {
        if (click)
          for (const type of ['mouseDown', 'mouseUp'])
            wc.sendInputEvent({ type, ...target, button: 'left', clickCount: 1 });
        return;
      }
      await sleep(100);
    }
    throw Error('未找到可操作控件 ' + selector);
  }
  await locate('button.ew-profile');
  await locate('.ew-space-list summary');
  assert.equal(profiles.profile.company, '天光眼镜');
  checkSpace(false);
  assert.equal(
    await wc.executeJavaScript("document.body.innerText.includes('个人验收任务')"),
    false,
  );
  await locate('.ew-space-list button:last-child');
  await locate('button.ew-profile', false);
  assert.deepEqual(targets, ['enterprise', 'personal']);
  assert.equal(profiles.profile.kind, 'personal');
  checkSpace(true);
  store.close();
  console.log('A3 BYOK AND STORE ISOLATION PASS');
}
run()
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
