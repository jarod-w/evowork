import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { generateEs256KeyPair, signAccessToken, type AccessClaims } from '@evowork/account';
import {
  createDesktopMobileHost,
  type DesktopMobileHost,
  type PendingPairingRequest,
} from '../../desktop/src/main/mobile-host.js';
import { nodeCryptoProvider, type ApprovalRequestedPayload } from '@evowork/mobile-protocol';
import { listenRelayServer, type RelayServerHandle } from '@evowork/relay';

import { MobileClient, type SecureVaultAdapter } from '../src/index.js';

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
      resolve(here, '../../../packages/mobile-protocol/src/types.ts'),
      resolve(here, '../src/client/mobile-client.ts'),
      resolve(here, '../src/native/contracts.ts'),
      resolve(here, '../src/index.ts'),
    ];

    for (const file of filesToScan) {
      const content = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(content, `${file} must not import node:* builtins`).not.toMatch(/['"]node:/);
      expect(content, `${file} must not reference Node Buffer`).not.toMatch(/\bBuffer\b/);
    }
  });
});

describe('MobileClient <-> Relay <-> DesktopMobileHost end-to-end', () => {
  const relays: RelayServerHandle[] = [];
  const hosts: DesktopMobileHost[] = [];
  const clients: MobileClient[] = [];

  afterEach(async () => {
    for (const c of clients.splice(0)) await c.disconnect();
    for (const h of hosts.splice(0)) await h.dispose();
    for (const r of relays.splice(0)) await r.close();
  });

  it('runs complete iOS/Android pairing, capabilities, task launch, and approval round-trip', async () => {
    const jwtKeys = generateEs256KeyPair();
    const relay = await listenRelayServer({ jwtVerify: { publicPem: jwtKeys.publicPem } });
    relays.push(relay);

    const decideSpy = vi.fn(async () => ({ outcome: 'allow_once' as const }));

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
            id: 'task_1',
            title: '整理 Q4 供应商报价对比表',
            status: 'waiting_approval',
            projectName: '采购分析',
            updatedAt: 1_766_400_000_000,
          },
        ],
        startTask: async () => ({ taskId: 'task_2' }),
        followupTask: async () => undefined,
        interruptTask: async () => undefined,
        decideApproval: decideSpy,
      },
    });
    hosts.push(desktopHost);

    const pairing = await desktopHost.startPairing();
    expect(pairing.ok).toBe(true);
    if (!pairing.ok) return;

    const mobile = new MobileClient({
      mobileDeviceId: 'dev_android_1',
      platform: 'android',
      appVersion: '0.1.0',
      crypto: nodeCryptoProvider,
      vault: createMemorySecureVault(),
      getAccessToken: () => makeJwt(jwtKeys.privatePem, 'user_jarod', 'dev_android_1'),
    });
    clients.push(mobile);

    // 1. 扫码完成双端 E2EE 配对
    const paired = await mobile.pairWithQrUri(pairing.qrUri);
    expect(paired.ok).toBe(true);
    if (!paired.ok) return;
    expect(paired.desktop.desktopName).toBe('MacBook-Pro-J');
    expect(await mobile.listPairedDesktops()).toHaveLength(1);

    // 2. 拉取桌面能力（包含组织 blockImages -> local_ocr_blocked_images 状态）与任务列表
    const caps = await mobile.hello();
    expect(caps.blockImages).toBe(true);
    expect(caps.recognitionRoute).toBe('local_ocr_blocked_images');

    const tasks = await mobile.listTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.title).toBe('整理 Q4 供应商报价对比表');

    // 3. 发起新任务 + 接收桌面推送的审批卡 + 在手机上点击「允许本次」
    const started = await mobile.startTask('帮我把发票写进报销台账');
    expect(started.taskId).toBe('task_2');

    const receivedApproval = new Promise<ApprovalRequestedPayload>((resolve) => {
      mobile.onApprovalRequested(resolve);
    });
    desktopHost.notifyApprovalRequested({
      approvalRequestId: 'apr_88',
      taskId: 'task_2',
      kind: 'file_write',
      summary: '写入文件',
      detail: '在 ~/财务/报销台账.xlsx 末尾追加 1 行（第 15 行）',
    });

    const card = await receivedApproval;
    expect(card.approvalRequestId).toBe('apr_88');

    const decided = await mobile.decideApproval('apr_88', 'task_2', 'allow_once');
    expect(decided).toEqual({ outcome: 'allow_once', deduplicated: false });
    expect(decideSpy).toHaveBeenCalledTimes(1);
  });
});
