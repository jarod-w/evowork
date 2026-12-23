import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import type { ApprovalRequestedPayload } from '@evowork/mobile-protocol/client';

import type { MobileTab } from '../state/mobile-store.js';
import type { TabBarItemModel } from '../ui/screen-models.js';
import type { MobileTheme } from '../ui/theme.js';

export function HeaderBar(props: {
  readonly theme: MobileTheme;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly right?: React.ReactNode;
}) {
  const { theme } = props;
  return (
    <View
      style={[styles.header, { borderBottomColor: theme.border, backgroundColor: theme.surface }]}
    >
      <View style={styles.headerLeft}>
        {props.onBack ? (
          <Pressable
            onPress={props.onBack}
            style={[styles.backBtn, { borderColor: theme.border }]}
            accessibilityRole="button"
            accessibilityLabel="返回"
          >
            <Text style={{ color: theme.textPrimary, fontSize: 14, fontWeight: '600' }}>←</Text>
          </Pressable>
        ) : null}
        <View style={{ flexShrink: 1 }}>
          <Text numberOfLines={1} style={[styles.headerTitle, { color: theme.textPrimary }]}>
            {props.title}
          </Text>
          {props.subtitle ? (
            <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>
              {props.subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {props.right ? <View>{props.right}</View> : null}
    </View>
  );
}

export function SurfaceCard(props: {
  readonly theme: MobileTheme;
  readonly children: React.ReactNode;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: props.theme.surface, borderColor: props.theme.border },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

export function StatusPill(props: {
  readonly label: string;
  readonly color: string;
  readonly bg: string;
}) {
  return (
    <View style={[styles.pill, { backgroundColor: props.bg }]}>
      <Text style={{ color: props.color, fontSize: 11, fontWeight: '600' }}>{props.label}</Text>
    </View>
  );
}

export function PrimaryButton(props: {
  readonly theme: MobileTheme;
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean | undefined;
  readonly danger?: boolean | undefined;
}) {
  const bg = props.disabled
    ? props.theme.border
    : props.danger
      ? props.theme.danger
      : props.theme.accent;
  return (
    <Pressable
      disabled={props.disabled}
      onPress={props.onPress}
      style={[styles.primaryBtn, { backgroundColor: bg }]}
      accessibilityRole="button"
    >
      <Text
        style={{
          color: props.disabled ? props.theme.textMuted : props.theme.onAccent,
          fontSize: 14,
          fontWeight: '600',
        }}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

export function SecondaryButton(props: {
  readonly theme: MobileTheme;
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean | undefined;
}) {
  return (
    <Pressable
      disabled={props.disabled}
      onPress={props.onPress}
      style={[
        styles.secondaryBtn,
        {
          borderColor: props.theme.border,
          backgroundColor: props.theme.surfaceSubtle,
          opacity: props.disabled ? 0.5 : 1,
        },
      ]}
      accessibilityRole="button"
    >
      <Text style={{ color: props.theme.textPrimary, fontSize: 13, fontWeight: '500' }}>
        {props.label}
      </Text>
    </Pressable>
  );
}

export function TabBar(props: {
  readonly theme: MobileTheme;
  readonly items: readonly TabBarItemModel[];
  readonly onSelect: (tab: MobileTab) => void;
}) {
  const { theme } = props;
  return (
    <View style={[styles.tabBar, { backgroundColor: theme.surface, borderTopColor: theme.border }]}>
      {props.items.map((item) => (
        <Pressable
          key={item.id}
          onPress={() => props.onSelect(item.id)}
          style={styles.tabItem}
          accessibilityRole="tab"
          accessibilityState={{ selected: item.active }}
        >
          <View style={styles.tabLabelRow}>
            <Text
              style={{
                color: item.active ? theme.accent : theme.textSecondary,
                fontSize: 13,
                fontWeight: item.active ? '700' : '500',
              }}
            >
              {item.label}
            </Text>
            {item.badgeCount > 0 ? (
              <View style={[styles.badge, { backgroundColor: theme.danger }]}>
                <Text style={{ color: theme.onAccent, fontSize: 10, fontWeight: '700' }}>
                  {item.badgeCount > 99 ? '99+' : String(item.badgeCount)}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * 远程审批卡（M-Q7：手机端仅提供「拒绝 / 允许本次」，不提供「始终允许」或「完全放行」）。
 */
export function ApprovalCard(props: {
  readonly theme: MobileTheme;
  readonly approval: ApprovalRequestedPayload;
  readonly onAllowOnce: () => void;
  readonly onDeny: () => void;
}) {
  const { theme, approval } = props;
  return (
    <View
      style={[
        styles.approvalCard,
        { backgroundColor: theme.surfaceSubtle, borderColor: theme.warning },
      ]}
    >
      <Text style={{ color: theme.warning, fontSize: 12, fontWeight: '700' }}>
        需要你确认 · 仅本次放行
      </Text>
      <Text style={{ color: theme.textPrimary, fontSize: 15, fontWeight: '600', marginTop: 4 }}>
        {approval.summary}
      </Text>
      <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 6 }}>
        {approval.detail}
      </Text>
      {approval.cwdDisplay ? (
        <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 4 }}>
          目录：{approval.cwdDisplay}
        </Text>
      ) : null}
      <View style={styles.approvalActions}>
        <View style={{ flex: 1 }}>
          <SecondaryButton theme={theme} label="拒绝" onPress={props.onDeny} />
        </View>
        <View style={{ flex: 1 }}>
          <PrimaryButton theme={theme} label="允许本次" onPress={props.onAllowOnce} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  backBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: 'flex-start',
  },
  primaryBtn: {
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtn: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  tabLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  badge: {
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  approvalCard: {
    borderRadius: 12,
    borderWidth: 1.5,
    padding: 14,
    marginVertical: 8,
  },
  approvalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
});
