import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { generateEs256KeyPair, signAccessToken, type AccessClaims } from '@evowork/account';
import { createDesktopMobileArtifactService } from '../../desktop/src/main/mobile-artifacts.js';
import { createDesktopMobileFormEngine } from '../../desktop/src/main/mobile-forms.js';
import {
  createDesktopMobileHost,
  type DesktopMobileHost,
  type PendingPairingRequest,
} from '../../desktop/src/main/mobile-host.js';
import {
  nodeCryptoProvider,
  SAMPLE_TRAVEL_EXPENSE_FORM,
  type ApprovalRequestedPayload,
} from '@evowork/mobile-protocol';
import { listenRelayServer, type RelayServerHandle } from '@evowork/relay';

import {
  buildConfirmScreenModel,
  buildFormScreenModel,
  buildHomeScreenModel,
  buildMeScreenModel,
  buildTabBarModel,
  buildTasksScreenModel,
  MOBILE_DARK_THEME,
  MOBILE_LIGHT_THEME,
  MobileAppStore,
  MobileClient,
  type DocumentScannerAdapter,
  type SecureVaultAdapter,
  type TempFileJanitor,
  type VoiceDictationAdapter,
} from '../src/index.js';

function createMemorySecureVault(): SecureVaultAdapter {
  const store = new Map<string, string>();
  return {
    async getItem(key) {
      return store.get(key);
    },
    async setItem(key, value) {
      store.set(key, value);
    },
    async deleteItem(key) {
      store.delete(key);
    },
  };
}

function createDesktopVault() {
  const store = new Map<string, string>();
  return {
    get: (k: string) => store.get(k),
    set: (k: string, v: string) => {
      store.set(k, v);
      return true;
    },
    remove: (k: string) => store.delete(k),
  };
}

function makeJwt(privatePem: string, sub: string, deviceId: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: AccessClaims = {
    sub,
    tenant: 'tenant_acme',
    deviceId,
    aud: 'evowork-enterprise',
    position: 'general',
    data_scope: 'self',
    scope: 'gateway',
    quotaClass: 'default',
    role: 'member',
    iat: nowSec - 5,
    exp: nowSec + 900,
  };
  return signAccessToken(privatePem, claims);
}

describe('Hermes / React Native runtime safety guard', () => {
  it('keeps @evowork/mobile-protocol/client and apps/mobile/src free of node:* and Buffer', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const filesToScan = [
      resolve(here, '../../../packages/mobile-protocol/src/client.ts'),
      resolve(here, '../../../packages/mobile-protocol/src/bytes.ts'),
      resolve(here, '../../../packages/mobile-protocol/src/crypto-core.ts'),
      resolve(here, '../../../packages/mobile-protocol/src/pairing-core.ts'),
      resolve(here, '../../../packages/mobile-protocol/src/relay-ws-transport.ts'),
      resolve(here, '../../../packages/mobile-protocol/src/form-validator.ts'),
      resolve(here, '../../../packages/mobile-protocol/src/sample-forms.ts'),
      resolve(here, '../../../packages/mobile-protocol/src/types.ts'),
      resolve(here, '../src/auth/identity-origin.ts'),
      resolve(here, '../src/auth/mobile-auth.ts'),
      resolve(here, '../src/client/mobile-client.ts'),
      resolve(here, '../src/state/mobile-store.ts'),
      resolve(here, '../src/ui/screen-models.ts'),
      resolve(here, '../src/ui/theme.ts'),
      resolve(here, '../src/native/contracts.ts'),
      resolve(here, '../src/native/hermes-crypto.ts'),
      resolve(here, '../src/native/push-provider.ts'),
      resolve(here, '../src/index.ts'),
    ];

    for (const file of filesToScan) {
      const content = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(content, `${file} must not import node:* builtins`).not.toMatch(/['"]node:/);
      expect(content, `${file} must not reference Node Buffer`).not.toMatch(/\bBuffer\b/);
    }

    expect(MOBILE_LIGHT_THEME.accent).toBeTruthy();
    expect(MOBILE_DARK_THEME.accent).toBeTruthy();
  });
});

describe('Phase 1 MobileAppStore <-> Relay <-> DesktopMobileHost 6-screen E2E', () => {
  const relays: RelayServerHandle[] = [];
  const hosts: DesktopMobileHost[] = [];
  const clients: MobileClient[] = [];
  const stores: MobileAppStore[] = [];

  afterEach(async () => {
    for (const s of stores.splice(0)) s.dispose();
    for (const c of clients.splice(0)) await c.disconnect();
    for (const h of hosts.splice(0)) await h.dispose();
    for (const r of relays.splice(0)) await r.close();
  });

  it('exercises Pairing, Home (voice + offline guard), Tasks (sort + filter), TaskDetail (approval + interrupt), Inbox, and Me', async () => {
    const jwtKeys = generateEs256KeyPair();
    const relay = await listenRelayServer({ jwtVerify: { publicPem: jwtKeys.publicPem } });
    relays.push(relay);

    let autoEnabled = false;
    const decideSpy = vi.fn(async () => ({ outcome: 'allow_once' as const }));
    const interruptSpy = vi.fn(async () => undefined);

    const desktopHost = createDesktopMobileHost({
      desktopDeviceId: 'dev_macbook_pro',
      desktopName: 'MacBook-Pro-J',
      relayUrl: relay.wsUrl,
      vault: createDesktopVault(),
      getAccessToken: () => makeJwt(jwtKeys.privatePem, 'user_jarod', 'dev_macbook_pro'),
      onPairingRequest: (req: PendingPairingRequest) => {
        void desktopHost.confirmPairing(req.pairingNonce, true);
      },
      bridge: {
        getCapabilities: async () => ({
          visionSupported: true,
          blockImages: true,
          recognitionRoute: 'local_ocr_blocked_images',
          availableForms: [],
          projects: [{ id: 'proj_fin', name: '财务报销' }],
        }),
        listTasks: async () => [
          {
            id: 'task_done',
            title: '会议录音转成纪要',
            status: 'completed',
            projectName: '产品周会',
            updatedAt: 1_766_400_500_000,
          },
          {
            id: 'task_wait',
            title: '整理 Q4 供应商报价对比表',
            status: 'waiting_approval',
            projectName: '采购分析',
            updatedAt: 1_766_400_100_000,
          },
          {
            id: 'task_run',
            title: '汇总销售日报',
            status: 'running',
            updatedAt: 1_766_400_200_000,
          },
        ],
        getTaskDetail: async (taskId) => ({
          taskId,
          title: taskId === 'task_new' ? '起草明天周会议程' : '整理 Q4 供应商报价对比表',
          status: 'running',
          projectName: '采购分析',
          updatedAt: 1_766_400_600_000,
          entries: [
            {
              kind: 'user',
              id: 'u1',
              text: '把三家报价合并成对比表',
              createdAt: 1_766_400_500_000,
            },
            {
              kind: 'tool_summary',
              id: 't1',
              summary: '读取 3 个文件 · 运行 1 条命令',
              details: ['读取 供应商A报价.xlsx', '运行 python inspect_quotes.py'],
            },
            {
              kind: 'assistant',
              id: 'a1',
              text: '已识别 42 个物料，接下来运行合并脚本。',
              createdAt: 1_766_400_550_000,
            },
          ],
        }),
        startTask: async ({ prompt }) => {
          if (prompt === '失败后保留草稿') throw new Error('unavailable');
          return { taskId: 'task_new' };
        },
        followupTask: async () => undefined,
        interruptTask: interruptSpy,
        decideApproval: decideSpy,
        listInbox: async () =>
          autoEnabled
            ? []
            : [
                {
                  id: 'auto:auto_1',
                  kind: 'automation_paused',
                  title: '每日同步销售日报',
                  detail: '连续失败 3 次，已自动暂停',
                  action: 'resume_automation',
                  actionLabel: '恢复',
                  automationId: 'auto_1',
                  createdAt: 1_766_400_000_000,
                  read: false,
                },
              ],
        actInbox: async (payload) => {
          if (payload.action === 'resume_automation' && payload.automationId === 'auto_1') {
            autoEnabled = true;
          }
          return { ok: true };
        },
        listAutomations: async () => [
          {
            id: 'auto_1',
            name: '每日同步销售日报',
            enabled: autoEnabled,
            pausedByFailures: !autoEnabled,
          },
        ],
        toggleAutomation: async ({ enabled }) => {
          autoEnabled = enabled;
          return { enabled };
        },
        readUsage: async () => ({ usedTokens: 1_240_000, limitTokens: 3_000_000 }),
      },
    });
    hosts.push(desktopHost);

    const voiceMock: VoiceDictationAdapter = {
      backend: 'ios_speech',
      isAvailable: async () => true,
      start: async (onPartial) => onPartial('帮我起草明天'),
      stop: async () => '帮我起草明天周会的议程',
      cancel: async () => undefined,
    };

    const mobileClient = new MobileClient({
      mobileDeviceId: 'dev_iphone_16',
      platform: 'ios',
      appVersion: '0.1.0',
      crypto: nodeCryptoProvider,
      vault: createMemorySecureVault(),
      getAccessToken: () => makeJwt(jwtKeys.privatePem, 'user_jarod', 'dev_iphone_16'),
    });
    clients.push(mobileClient);

    const appStore = new MobileAppStore({ client: mobileClient, voice: voiceMock });
    stores.push(appStore);

    // 1. 未配对启动 -> 自动引导到 pairing 屏，且禁止发送
    await appStore.hydrate();
    expect(appStore.getState().screen).toBe('pairing');
    expect(appStore.canSendNewTask).toBe(false);

    // 2. Pairing 屏：扫描桌面二维码完成配对并自动切回 Home
    const pairing = await desktopHost.startPairing();
    expect(pairing.ok).toBe(true);
    if (!pairing.ok) return;

    const paired = await appStore.pairWithQr(pairing.qrUri);
    expect(paired.ok).toBe(true);
    expect(appStore.getState().screen).toBe('home');
    expect(appStore.isSelectedDesktopOnline).toBe(true);
    expect(appStore.getState().capabilities?.recognitionRoute).toBe('local_ocr_blocked_images');

    // 3. Tasks 屏：校验「待确认 → 执行中 → 最近活动」排序与 4 个筛选
    appStore.navigate('tasks');
    expect(appStore.visibleTasks.map((t) => t.id)).toEqual(['task_wait', 'task_run', 'task_done']);
    appStore.setTaskFilter('waiting_approval');
    expect(appStore.visibleTasks.map((t) => t.id)).toEqual(['task_wait']);
    appStore.setTaskFilter('completed');
    expect(appStore.visibleTasks.map((t) => t.id)).toEqual(['task_done']);
    appStore.setTaskFilter('all');

    // 4. Home 屏：语音听写填草稿 → 发起任务 → 自动跳入 TaskDetail
    appStore.navigate('home');
    expect(await appStore.startVoiceDictation()).toBe(true);
    expect(appStore.getState().composerDraft).toBe('帮我起草明天');
    await appStore.stopVoiceDictation();
    expect(appStore.getState().composerDraft).toBe('帮我起草明天周会的议程');
    expect(appStore.canSendNewTask).toBe(true);

    appStore.setComposerDraft('失败后保留草稿');
    expect(await appStore.submitNewTask()).toBeUndefined();
    expect(appStore.getState().composerDraft).toBe('失败后保留草稿');
    expect(appStore.getState().lastError).toContain('电脑');
    appStore.setComposerDraft('帮我起草明天周会的议程');
    const newTaskId = await appStore.submitNewTask();
    expect(newTaskId).toBe('task_new');
    expect(appStore.getState().screen).toBe('task');
    expect(appStore.getState().activeTaskDetail?.entries).toHaveLength(3);

    // 折叠工具摘要展开切换
    appStore.toggleToolExpansion('t1');
    expect(appStore.getState().expandedToolIds).toEqual(['t1']);

    // 5. TaskDetail 实时审批卡推送 → 手机点「允许本次」 → 停止任务
    const approvalCard: ApprovalRequestedPayload = {
      approvalRequestId: 'apr_phase1',
      taskId: 'task_new',
      kind: 'command',
      summary: '运行合并脚本',
      detail: 'python merge_quotes.py',
      cwdDisplay: '~/采购分析',
    };
    const approvalArrived = new Promise<void>((resolve) => {
      const off = appStore.subscribe((st) => {
        if (st.activeTaskDetail?.pendingApproval?.approvalRequestId === 'apr_phase1') {
          off();
          resolve();
        }
      });
    });
    desktopHost.notifyApprovalRequested(approvalCard);
    await approvalArrived;
    expect(appStore.inboxUnreadCount).toBe(2); // 1 条自动化暂停 + 1 条新审批

    await appStore.decideActiveApproval('allow_once');
    expect(decideSpy).toHaveBeenCalledTimes(1);
    expect(appStore.getState().activeTaskDetail?.pendingApproval).toBeUndefined();

    await appStore.interruptActiveTask();
    expect(interruptSpy).toHaveBeenCalledWith({ taskId: 'task_new' });
    expect(appStore.getState().activeTaskDetail?.status).toBe('stopped');

    // 6. Inbox 屏直达「恢复自动化」 + Me 屏查看用量与开关自动化
    appStore.navigate('inbox');
    const pausedItem = appStore.getState().inbox.find((i) => i.kind === 'automation_paused');
    expect(pausedItem).toBeDefined();
    await appStore.actOnInboxItem(pausedItem!);
    expect(appStore.getState().inbox).toHaveLength(0);
    expect(appStore.getState().automations[0]?.enabled).toBe(true);

    appStore.navigate('me');
    expect(appStore.usagePercent).toBe(41);
    const meModel = buildMeScreenModel(appStore.getState());
    expect(meModel.usage.percent).toBe(41);
    expect(buildTabBarModel(appStore.getState()).find((t) => t.id === 'me')?.active).toBe(true);
    expect(buildHomeScreenModel(appStore.getState()).approvalPolicyLabel).toBe('请求批准');
    expect(buildTasksScreenModel(appStore.getState()).filters).toHaveLength(4);
    await appStore.toggleAutomation('auto_1');
    expect(appStore.getState().automations[0]?.enabled).toBe(false);
    await desktopHost.dispose(true);
    await vi.waitFor(() =>
      expect(buildHomeScreenModel(appStore.getState()).offlineBanner).toContain(
        '正在使用企业工作台',
      ),
    );
    expect(appStore.canSendNewTask).toBe(false);
  });

  it('exercises Phase 2 end-to-end: scanner capture -> confirm -> chunked E2EE upload -> janitor purge -> form review/crop/approval -> artifact preview & zero retention', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'evowork-phase2-e2e-'));
    try {
      const jwtKeys = generateEs256KeyPair();
      const relay = await listenRelayServer({ jwtVerify: { publicPem: jwtKeys.publicPem } });
      relays.push(relay);

      const csvPath = join(tempRoot, 'quotes.csv');
      writeFileSync(csvPath, '物料,A,B\nM-001 铝型材,12.40,11.85\nM-002 螺栓,0.42,0.39\n', 'utf8');

      const writeTargetSpy = vi.fn(async () => undefined);
      const pendingFormCommits = new Map<string, () => Promise<void>>();

      const formEngine = createDesktopMobileFormEngine({
        attachmentsDir: join(tempRoot, 'attachments'),
        getRecognitionPolicy: async () => ({ visionSupported: true, blockImages: false }),
        extractWithVisionModel: async () => [
          { key: 'invoice_date', value: '2026-12-18', source: 'extracted' },
          { key: 'seller', value: '上海锦江之星酒店', source: 'extracted' },
          {
            key: 'invoice_no',
            value: '24312000000012345?78',
            source: 'needs_review',
            pageIndex: 0,
            bbox: [0.1, 0.2, 0.5, 0.08],
          },
          { key: 'amount_excl_tax', value: '566.04', source: 'extracted' },
          { key: 'tax_amount', value: '33.96', source: 'extracted' },
          { key: 'total_amount', value: '600.00', source: 'extracted' },
          { key: 'category', value: '住宿费', source: 'inferred' },
          { key: 'reason', value: '', source: 'missing' },
        ],
        requestWriteApproval: async ({ commitWrite }) => {
          pendingFormCommits.set('apr_write_9', commitWrite);
          return { approvalRequestId: 'apr_write_9' };
        },
        writeFormTarget: writeTargetSpy,
        nowDate: () => new Date('2026-12-23T00:00:00Z'),
      });

      const artifactService = createDesktopMobileArtifactService({
        desktopName: 'MacBook-Pro-J',
        findArtifact: (id) =>
          id === 'art_1'
            ? { id, title: '报价对比.csv', path: csvPath, artifactType: 'spreadsheet' }
            : undefined,
        createShareLink: async () => ({
          ok: true,
          shareUrl: 'https://share.evowork.example/s/quotes-1',
        }),
        openPathOnDesktop: async () => undefined,
      });

      const desktopHost = createDesktopMobileHost({
        desktopDeviceId: 'dev_mac_p2',
        desktopName: 'MacBook-Pro-J',
        relayUrl: relay.wsUrl,
        vault: createDesktopVault(),
        getAccessToken: () => makeJwt(jwtKeys.privatePem, 'user_jarod', 'dev_mac_p2'),
        onPairingRequest: (req: PendingPairingRequest) => {
          void desktopHost.confirmPairing(req.pairingNonce, true);
        },
        bridge: {
          getCapabilities: async () => ({
            visionSupported: true,
            blockImages: false,
            recognitionRoute: 'vision',
            availableForms: formEngine.listTemplates(),
            projects: [],
          }),
          listTasks: async () => [],
          startTask: async () => ({ taskId: 't_1' }),
          followupTask: async () => undefined,
          interruptTask: async () => undefined,
          decideApproval: async (payload) => {
            const commit = pendingFormCommits.get(payload.approvalRequestId);
            if (commit && payload.decision === 'allow_once') {
              pendingFormCommits.delete(payload.approvalRequestId);
              await commit();
            }
            return { outcome: payload.decision };
          },
          initUpload: (p) => formEngine.initUpload(p),
          appendUploadChunk: (p) => formEngine.appendUploadChunk(p),
          extractForm: (p) => formEngine.extractForm(p),
          getFieldCrop: (p) => formEngine.getFieldCrop(p),
          submitForm: (p) => formEngine.submitForm(p),
          previewArtifact: (p) => artifactService.previewArtifact(p),
          shareArtifact: (id) => artifactService.shareArtifact(id),
          openArtifactOnDesktop: (id) => artifactService.openOnDesktop(id),
          readUsage: async () => ({ usedTokens: 0, limitTokens: 3_000_000 }),
        },
      });
      hosts.push(desktopHost);

      const pairing = await desktopHost.startPairing();
      expect(pairing.ok).toBe(true);
      if (!pairing.ok) return;

      const fakeImageBytes = new Uint8Array(64 * 1024).fill(0xab);
      const purgedUris: string[] = [];
      const janitor: TempFileJanitor = {
        purge: async (uris) => {
          purgedUris.push(...uris);
        },
        purgeAll: async () => undefined,
      };
      const scanner: DocumentScannerAdapter = {
        backend: 'android_offline_non_gms',
        checkPermission: async () => 'granted',
        requestPermission: async () => 'granted',
        capture: async () => ({
          cancelled: false,
          pages: [
            {
              tempUri: 'file:///sandbox/tmp/invoice-01.jpg',
              mimeType: 'image/jpeg',
              width: 1200,
              height: 1600,
              byteSize: fakeImageBytes.length,
              sha256Hex: 'unused',
              mode: 'receipt',
              savedToSystemGallery: false,
              gpsExifStripped: true,
            },
          ],
        }),
      };

      const mobileClient = new MobileClient({
        mobileDeviceId: 'dev_android_p2',
        platform: 'android',
        appVersion: '0.1.0',
        crypto: nodeCryptoProvider,
        vault: createMemorySecureVault(),
        getAccessToken: () => makeJwt(jwtKeys.privatePem, 'user_jarod', 'dev_android_p2'),
      });
      clients.push(mobileClient);

      const store = new MobileAppStore({
        client: mobileClient,
        scanner,
        janitor,
        readTempFileBytes: async () => fakeImageBytes,
        nowDate: () => new Date('2026-12-23T00:00:00Z'),
      });
      stores.push(store);

      await store.pairWithQr(pairing.qrUri);

      // 1. 扫单拍照 -> 进入 confirm 确认页（默认 addToLibrary=false）
      expect(await store.captureWithScanner('receipt')).toBe(true);
      expect(store.getState().screen).toBe('confirm');
      expect(store.getState().addToLibrary).toBe(false);
      store.selectFormTemplate(SAMPLE_TRAVEL_EXPENSE_FORM.id);
      expect(buildConfirmScreenModel(store.getState()).primaryButtonLabel).toBe('开始识别');

      // 2. 分片加密上传 + 识别 -> 手机临时照片立刻被 janitor 清除
      expect(await store.confirmAndRecognize()).toBe(true);
      expect(purgedUris).toEqual(['file:///sandbox/tmp/invoice-01.jpg']);
      expect(store.getState().screen).toBe('form');
      expect(store.canSubmitActiveForm).toBe(false);
      expect(buildFormScreenModel(store.getState())?.submitLabel).toBe('还有 2 项需要处理');

      // 3. 点「原图」查看模糊发票号码裁剪区 -> 核对并补全必填项 -> 解锁提交 -> 写入审批
      const crop = await store.peekFieldOriginal('invoice_no');
      expect(crop?.fieldKey).toBe('invoice_no');

      store.updateFormField('invoice_no', '24312000000012345678');
      store.updateFormField('reason', '杭州客户现场实施');
      expect(store.canSubmitActiveForm).toBe(true);

      expect(await store.submitActiveForm()).toBe(true);
      expect(store.getState().activeForm?.stage).toBe('approve');
      expect(writeTargetSpy).not.toHaveBeenCalled();

      await store.confirmFormWriteApproval('allow_once');
      expect(store.getState().activeForm?.stage).toBe('done');
      expect(writeTargetSpy).toHaveBeenCalledTimes(1);

      // 4. 产物只读预览 -> 链接转发 -> 离开页面自动清空内存预览
      await store.openArtifactPreview('art_1');
      expect(store.getState().screen).toBe('artifact');
      expect(store.getState().activeArtifactPreview?.body.kind).toBe('table');
      expect(await store.shareActiveArtifact()).toBe('https://share.evowork.example/s/quotes-1');
      expect(await store.openActiveArtifactOnDesktop()).toBe(true);

      store.navigate('tasks');
      expect(store.getState().activeArtifactPreview).toBeNull();
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
