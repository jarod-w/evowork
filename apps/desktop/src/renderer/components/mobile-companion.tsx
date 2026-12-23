/**
 * 桌面设置 → 账号页「手机遥控」绑定区块（28 篇 §4.1 / D13）。
 *
 * 严格遵循 01 设计系统 token-only 规则，复用了纯黑白二维码组件 `QrCode`。
 */
import { useState } from 'react';

import type { MobileCompanionStatusView, MobilePairingStartResult } from '../../shared/ipc.js';
import { Banner, PillButton } from './primitives.js';
import { QrCode } from './qr.js';
import { SettingsRow } from './settings-controls.js';

export interface MobileCompanionProps {
  readonly signedIn: boolean;
  readonly status: MobileCompanionStatusView | null | undefined;
  readonly onStartPairing?: (() => Promise<MobilePairingStartResult>) | undefined;
  readonly onConfirmPairing?:
    ((pairingNonce: string, accept: boolean) => Promise<void>) | undefined;
  readonly onRevokeMobile?: ((deviceId: string) => Promise<void>) | undefined;
}

const STATE_LABEL: Readonly<Record<MobileCompanionStatusView['transportState'], string>> = {
  disconnected: '未连接',
  connecting: '正在连接中继…',
  connected: '已连接中继（端到端加密）',
  reconnecting: '正在重连…',
};

export function MobileCompanionSection(props: MobileCompanionProps) {
  const { signedIn, status, onStartPairing, onConfirmPairing, onRevokeMobile } = props;
  const [busy, setBusy] = useState(false);
  const [qrState, setQrState] = useState<MobilePairingStartResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleStartPairing = async (): Promise<void> => {
    if (!onStartPairing) return;
    setBusy(true);
    setError(null);
    try {
      const res = await onStartPairing();
      if (!res.ok) {
        setQrState(null);
        setError(res.reason ?? '暂时无法生成配对二维码。');
      } else {
        setQrState(res);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async (nonce: string, accept: boolean): Promise<void> => {
    if (!onConfirmPairing) return;
    setBusy(true);
    try {
      await onConfirmPairing(nonce, accept);
      setQrState(null);
    } finally {
      setBusy(false);
    }
  };

  const paired = status?.pairedDevices ?? [];
  const pending = status?.pendingPairing;

  return (
    <div className="ew-settings-group">
      <h3>手机遥控（iPhone / Android）</h3>
      <SettingsRow
        label={status ? STATE_LABEL[status.transportState] : '未启用'}
        description={
          !signedIn
            ? '登录账号后可绑定手机，实现远程发任务、审批与拍照填表。未绑定手机时本机不建立任何中继连接。'
            : status?.relayConfigured === false
              ? '当前未配置中继地址（EVOWORK_RELAY_WS_URL），暂不可绑定手机。'
              : '所有对话、审批与照片均经端到端加密传输，中继与云端不存任何正文或文件。'
        }
      >
        {signedIn && onStartPairing ? (
          <PillButton
            variant="accent"
            disabled={busy || status?.relayConfigured === false}
            onClick={() => void handleStartPairing()}
          >
            {qrState?.ok ? '刷新二维码' : '绑定手机'}
          </PillButton>
        ) : null}
      </SettingsRow>

      {error ? <Banner tone="warning">{error}</Banner> : null}

      {qrState?.ok && qrState.qrUri ? (
        <div className="ew-settings-row">
          <QrCode value={qrState.qrUri} size={172} title="绑定手机配对二维码" />
          <div className="ew-settings-note">
            <p>打开 EvoWork 手机端扫码配对（有效期 120 秒）。</p>
            {qrState.desktopFingerprint ? <p>本机公钥指纹：{qrState.desktopFingerprint}</p> : null}
          </div>
        </div>
      ) : null}

      {pending ? (
        <Banner tone="info">
          <p>
            收到手机配对请求（{pending.mobilePlatform === 'ios' ? 'iPhone' : 'Android'} · 指纹{' '}
            {pending.mobileFingerprint}），是否允许它远程遥控本机？
          </p>
          <div className="ew-settings-actions">
            <PillButton
              disabled={busy}
              onClick={() => void handleConfirm(pending.pairingNonce, false)}
            >
              拒绝
            </PillButton>
            <PillButton
              variant="accent"
              disabled={busy}
              onClick={() => void handleConfirm(pending.pairingNonce, true)}
            >
              允许绑定
            </PillButton>
          </div>
        </Banner>
      ) : null}

      {paired.length > 0 ? (
        paired.map((dev) => (
          <SettingsRow
            key={dev.deviceId}
            label={`${dev.platform === 'ios' ? 'iPhone' : 'Android'} · ${dev.deviceId}`}
            description={`公钥指纹 ${dev.fingerprint}`}
          >
            {onRevokeMobile ? (
              <PillButton disabled={busy} onClick={() => void onRevokeMobile(dev.deviceId)}>
                解除绑定
              </PillButton>
            ) : null}
          </SettingsRow>
        ))
      ) : (
        <p className="ew-settings-note">尚未绑定手机。</p>
      )}
    </div>
  );
}
