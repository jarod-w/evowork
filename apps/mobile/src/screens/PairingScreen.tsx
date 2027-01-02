import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';

import { DEFAULT_CLOUD_IDENTITY_ORIGIN, normalizeIdentityOrigin } from '../auth/identity-origin.js';
import type { MobileTheme } from '../ui/theme.js';
import { HeaderBar, PrimaryButton, SecondaryButton, SurfaceCard } from './components.js';

export function PairingScreen(props: {
  readonly theme: MobileTheme;
  readonly signedIn: boolean;
  readonly identityOrigin: string;
  readonly onChangeIdentityOrigin: (origin: string) => Promise<void>;
  readonly onSignIn: (space?: 'company' | 'personal') => Promise<void>;
  readonly onPairQr: (uri: string) => Promise<void>;
  readonly onOfflineScanQr?: (() => Promise<string | null>) | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly errorText?: string | null | undefined;
}) {
  const { theme } = props;
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [manualUri, setManualUri] = useState('');
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showEnterpriseServer, setShowEnterpriseServer] = useState(
    props.identityOrigin !== DEFAULT_CLOUD_IDENTITY_ORIGIN,
  );
  const [originDraft, setOriginDraft] = useState(props.identityOrigin);
  const [originError, setOriginError] = useState<string | null>(null);

  const applyIdentityOrigin = async (): Promise<void> => {
    const check = normalizeIdentityOrigin(originDraft);
    if (!check.ok) {
      setOriginError(check.message);
      return;
    }
    setOriginError(null);
    setOriginDraft(check.origin);
    await props.onChangeIdentityOrigin(check.origin);
  };

  const handleSignIn = async (space?: 'company' | 'personal'): Promise<void> => {
    if (signingIn) return;
    setLocalError(null);
    setSigningIn(true);
    try {
      await props.onSignIn(space);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : '登录失败，请稍后重试。');
    } finally {
      setSigningIn(false);
    }
  };

  const submitQr = async (uri: string): Promise<void> => {
    const trimmed = uri.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setScanning(false);
    try {
      await props.onPairQr(trimmed);
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : '配对失败，请重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title="连接执行电脑"
        subtitle="账号登录 + 端到端加密公钥配对"
        onBack={props.onBack}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {!props.signedIn ? (
          <SurfaceCard theme={theme}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              第 1 步 · 登录 EvoWork 账号
            </Text>
            <Text
              style={{ color: theme.textSecondary, fontSize: 13, marginTop: 6, lineHeight: 20 }}
            >
              通过系统浏览器安全登录（OAuth PKCE），手机端不保存账号密码，也不会留存你的工作文件。
            </Text>
            <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 8 }}>
              当前服务器：{props.identityOrigin}
            </Text>
            <View style={{ marginTop: 14, gap: 10 }}>
              <PrimaryButton
                theme={theme}
                label={signingIn ? '正在打开登录页…' : '使用浏览器登录'}
                disabled={signingIn}
                onPress={() => void handleSignIn()}
              />
              <SecondaryButton
                theme={theme}
                label={signingIn ? '正在打开登录页…' : '企业账号登录'}
                disabled={signingIn}
                onPress={() => void handleSignIn('company')}
              />
            </View>

            <Pressable
              onPress={() => setShowEnterpriseServer((v) => !v)}
              style={{ marginTop: 14, alignSelf: 'flex-start' }}
            >
              <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '600' }}>
                {showEnterpriseServer ? '收起企业私有部署地址' : '企业私有部署？设置自定义服务地址'}
              </Text>
            </Pressable>

            {showEnterpriseServer ? (
              <View style={{ marginTop: 10, gap: 8 }}>
                <TextInput
                  value={originDraft}
                  onChangeText={setOriginDraft}
                  placeholder="https://id.your-company.com"
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={[
                    styles.input,
                    {
                      color: theme.textPrimary,
                      borderColor: originError ? theme.danger : theme.border,
                      backgroundColor: theme.surfaceSubtle,
                    },
                  ]}
                />
                {originError ? (
                  <Text style={{ color: theme.danger, fontSize: 12 }}>{originError}</Text>
                ) : null}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <SecondaryButton
                      theme={theme}
                      label="恢复默认云端"
                      onPress={() => {
                        setOriginDraft(DEFAULT_CLOUD_IDENTITY_ORIGIN);
                        setOriginError(null);
                        void props.onChangeIdentityOrigin(DEFAULT_CLOUD_IDENTITY_ORIGIN);
                      }}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <SecondaryButton
                      theme={theme}
                      label="保存服务器地址"
                      onPress={() => void applyIdentityOrigin()}
                    />
                  </View>
                </View>
              </View>
            ) : null}
          </SurfaceCard>
        ) : (
          <SurfaceCard theme={theme}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              扫描电脑端配对二维码
            </Text>
            <Text
              style={{ color: theme.textSecondary, fontSize: 13, marginTop: 6, lineHeight: 20 }}
            >
              在电脑端 EvoWork「设置 → 手机伴侣」打开一次性二维码（120 秒有效），扫码后将通过 X25519
              端到端加密直连你的电脑。
            </Text>

            {scanning && permission?.granted ? (
              <View style={[styles.cameraBox, { borderColor: theme.accent }]}>
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={(res) => {
                    if (res.data) void submitQr(res.data);
                  }}
                />
              </View>
            ) : null}

            <View style={{ marginTop: 14, gap: 10 }}>
              <PrimaryButton
                theme={theme}
                label={scanning ? '关闭扫码相机' : '打开相机扫描二维码'}
                disabled={busy}
                onPress={() => {
                  setLocalError(null);
                  if (scanning) {
                    setScanning(false);
                    return;
                  }
                  if (permission?.granted) {
                    setScanning(true);
                  } else {
                    void requestPermission().then((res) => {
                      if (res.granted) setScanning(true);
                    });
                  }
                }}
              />
              {Platform.OS === 'android' && props.onOfflineScanQr ? (
                <SecondaryButton
                  theme={theme}
                  label="无 GMS 离线拍照扫码（华为 / 国产机）"
                  disabled={busy}
                  onPress={() => {
                    setLocalError(null);
                    setBusy(true);
                    void props
                      .onOfflineScanQr?.()
                      .then((decoded) => {
                        if (decoded) return props.onPairQr(decoded.trim());
                        return undefined;
                      })
                      .catch((err: unknown) => {
                        setLocalError(
                          err instanceof Error ? err.message : '离线扫码失败，请重试。',
                        );
                      })
                      .finally(() => setBusy(false));
                  }}
                />
              ) : null}
            </View>

            <View style={[styles.divider, { backgroundColor: theme.border }]} />
            <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 6 }}>
              或粘贴配对链接（evowork-pair://v1?...）
            </Text>
            <TextInput
              value={manualUri}
              onChangeText={setManualUri}
              placeholder="evowork-pair://v1?..."
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  color: theme.textPrimary,
                  borderColor: theme.border,
                  backgroundColor: theme.surfaceSubtle,
                },
              ]}
            />
            <View style={{ marginTop: 10 }}>
              <SecondaryButton
                theme={theme}
                label={busy ? '正在校验配对…' : '提交配对链接'}
                disabled={busy || manualUri.trim().length === 0}
                onPress={() => void submitQr(manualUri)}
              />
            </View>
          </SurfaceCard>
        )}

        {localError || props.errorText ? (
          <Text style={{ color: theme.danger, fontSize: 13, marginTop: 8 }}>
            {localError ?? props.errorText}
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 16, gap: 14 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  cameraBox: {
    height: 240,
    borderRadius: 12,
    borderWidth: 2,
    overflow: 'hidden',
    marginTop: 14,
  },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 16 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
});
