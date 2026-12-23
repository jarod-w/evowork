import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { MobileCompanionSection } from '../src/renderer/components/mobile-companion.js';

describe('MobileCompanionSection', () => {
  it('renders pairing QR code, confirms incoming mobile pairing, and revokes paired devices', async () => {
    const onStartPairing = vi.fn(async () => ({
      ok: true,
      qrUri:
        'evowork-pair://v1?r=wss%3A%2F%2Frelay.example%2Fv1%2Frelay&d=dev_mac&n=MacBook&k=abc&f=1111-2222&p=pn_1&e=9999999999999',
      desktopFingerprint: '11112222-33334444-55556666-77778888',
      expiresAt: Date.now() + 120_000,
    }));
    const onConfirmPairing = vi.fn(async () => undefined);
    const onRevokeMobile = vi.fn(async () => undefined);

    const { rerender } = render(
      <MobileCompanionSection
        signedIn
        status={{
          relayConfigured: true,
          transportState: 'disconnected',
          pairedDevices: [],
        }}
        onStartPairing={onStartPairing}
        onConfirmPairing={onConfirmPairing}
        onRevokeMobile={onRevokeMobile}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '绑定手机' }));
    await waitFor(() => {
      expect(screen.getByRole('img', { name: '绑定手机配对二维码' })).toBeTruthy();
    });
    expect(screen.getByText(/11112222-33334444-55556666-77778888/)).toBeTruthy();

    // 模拟收到手机扫码请求
    rerender(
      <MobileCompanionSection
        signedIn
        status={{
          relayConfigured: true,
          transportState: 'connected',
          pairedDevices: [],
          pendingPairing: {
            pairingNonce: 'pn_1',
            mobileDeviceId: 'dev_ios_1',
            mobileFingerprint: 'aaaa1111-bbbb2222-cccc3333-dddd4444',
            mobilePlatform: 'ios',
            receivedAt: Date.now(),
          },
        }}
        onStartPairing={onStartPairing}
        onConfirmPairing={onConfirmPairing}
        onRevokeMobile={onRevokeMobile}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '允许绑定' }));
    await waitFor(() => {
      expect(onConfirmPairing).toHaveBeenCalledWith('pn_1', true);
    });

    // 模拟绑定完成后展示已绑定列表并支持解除绑定
    rerender(
      <MobileCompanionSection
        signedIn
        status={{
          relayConfigured: true,
          transportState: 'connected',
          pairedDevices: [
            {
              deviceId: 'dev_ios_1',
              fingerprint: 'aaaa1111-bbbb2222-cccc3333-dddd4444',
              platform: 'ios',
              pairedAt: Date.now(),
            },
          ],
        }}
        onStartPairing={onStartPairing}
        onConfirmPairing={onConfirmPairing}
        onRevokeMobile={onRevokeMobile}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '解除绑定' }));
    await waitFor(() => {
      expect(onRevokeMobile).toHaveBeenCalledWith('dev_ios_1');
    });
  });
});
