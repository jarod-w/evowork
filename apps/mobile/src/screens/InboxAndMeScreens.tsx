import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import type { InboxItemView } from '@evowork/mobile-protocol/client';

import type { MobileAppState } from '../state/mobile-store.js';
import { buildMeScreenModel } from '../ui/screen-models.js';
import type { MobileTheme } from '../ui/theme.js';
import {
  HeaderBar,
  PrimaryButton,
  SecondaryButton,
  StatusPill,
  SurfaceCard,
} from './components.js';

export function InboxScreen(props: {
  readonly theme: MobileTheme;
  readonly state: MobileAppState;
  readonly onActItem: (item: InboxItemView) => void;
  readonly onRefresh: () => void;
}) {
  const { theme, state } = props;

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title="收件箱"
        subtitle="审批提醒、任务终态与定时异常"
        right={<SecondaryButton theme={theme} label="刷新" onPress={props.onRefresh} />}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {state.inbox.length === 0 ? (
          <SurfaceCard theme={theme}>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>暂时没有待处理的系统消息。</Text>
          </SurfaceCard>
        ) : (
          state.inbox.map((item) => (
            <SurfaceCard
              key={item.id}
              theme={theme}
              style={!item.read ? { borderColor: theme.accent } : undefined}
            >
              <Text style={{ color: theme.textPrimary, fontSize: 15, fontWeight: '600' }}>
                {item.title}
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 6 }}>
                {item.detail}
              </Text>
              <View style={{ marginTop: 10, alignSelf: 'flex-start' }}>
                <SecondaryButton
                  theme={theme}
                  label={item.actionLabel}
                  onPress={() => props.onActItem(item)}
                />
              </View>
            </SurfaceCard>
          ))
        )}
      </ScrollView>
    </View>
  );
}

export function MeScreen(props: {
  readonly theme: MobileTheme;
  readonly state: MobileAppState;
  readonly onSelectDesktop: (desktopDeviceId: string) => void;
  readonly onOpenPairing: () => void;
  readonly onToggleAutomation: (automationId: string) => void;
  readonly onToggleTheme: () => void;
  readonly onLogout: () => void;
}) {
  const { theme, state } = props;
  const model = buildMeScreenModel(state);

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title="我的"
        subtitle="设备管理 · 定时任务 · 用量"
        right={<SecondaryButton theme={theme} label="扫码绑定" onPress={props.onOpenPairing} />}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <SurfaceCard theme={theme}>
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>已配对执行电脑</Text>
          {model.devices.length === 0 ? (
            <Text style={{ color: theme.textMuted, fontSize: 13, marginTop: 8 }}>
              尚未绑定电脑。点击右上角「扫码绑定」。
            </Text>
          ) : (
            model.devices.map((dev) => (
              <View key={dev.desktopDeviceId} style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.textPrimary, fontSize: 14, fontWeight: '600' }}>
                    {dev.desktopName}
                  </Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 2 }}>
                    指纹：{dev.desktopFingerprint.slice(0, 17)}…
                  </Text>
                </View>
                <StatusPill
                  label={dev.online ? '在线' : '离线'}
                  color={dev.online ? theme.success : theme.warning}
                  bg={theme.surfaceSubtle}
                />
                {!dev.selected ? (
                  <SecondaryButton
                    theme={theme}
                    label="切换"
                    onPress={() => props.onSelectDesktop(dev.desktopDeviceId)}
                  />
                ) : null}
              </View>
            ))
          )}
        </SurfaceCard>

        <SurfaceCard theme={theme}>
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
            定时任务（自动化）
          </Text>
          {model.automations.length === 0 ? (
            <Text style={{ color: theme.textMuted, fontSize: 13, marginTop: 8 }}>
              电脑端暂无已配置的定时任务。
            </Text>
          ) : (
            model.automations.map((auto) => (
              <View key={auto.id} style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.textPrimary, fontSize: 14 }}>{auto.name}</Text>
                  {auto.pausedByFailures ? (
                    <Text style={{ color: theme.warning, fontSize: 11, marginTop: 2 }}>
                      已因异常自动暂停
                    </Text>
                  ) : null}
                </View>
                <Switch
                  value={auto.enabled}
                  onValueChange={() => props.onToggleAutomation(auto.id)}
                />
              </View>
            ))
          )}
        </SurfaceCard>

        <SurfaceCard theme={theme}>
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Token 用量与预算</Text>
          <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 8 }}>
            已用 {model.usage.usedTokens.toLocaleString()} /{' '}
            {model.usage.limitTokens.toLocaleString()}（{model.usage.percent}%）
          </Text>
          <View style={[styles.progressTrack, { backgroundColor: theme.surfaceSubtle }]}>
            <View
              style={[
                styles.progressBar,
                { width: `${model.usage.percent}%`, backgroundColor: theme.accent },
              ]}
            />
          </View>
        </SurfaceCard>

        <View style={{ gap: 10 }}>
          <SecondaryButton
            theme={theme}
            label={`切换外观（当前：${theme.kind === 'dark' ? '深色' : '浅色'}）`}
            onPress={props.onToggleTheme}
          />
          <PrimaryButton
            theme={theme}
            label="退出登录并清除本机密钥"
            danger
            onPress={props.onLogout}
          />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 16, gap: 14 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 12,
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 8,
  },
  progressBar: {
    height: '100%',
  },
});
