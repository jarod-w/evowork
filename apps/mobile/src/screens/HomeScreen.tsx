import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { MobileAppState } from '../state/mobile-store.js';
import { buildHomeScreenModel } from '../ui/screen-models.js';
import type { MobileTheme } from '../ui/theme.js';
import {
  HeaderBar,
  PrimaryButton,
  SecondaryButton,
  StatusPill,
  SurfaceCard,
} from './components.js';

export function HomeScreen(props: {
  readonly theme: MobileTheme;
  readonly state: MobileAppState;
  readonly onChangeDraft: (text: string) => void;
  readonly onSelectProject: (projectId: string | null) => void;
  readonly onSend: () => void;
  readonly onToggleDictation: () => void;
  readonly onOpenCapture: () => void;
  readonly onOpenAlbum: () => void;
  readonly onOpenPairing: () => void;
}) {
  const { theme, state } = props;
  const model = buildHomeScreenModel(state);
  const projects = state.capabilities?.projects ?? [];

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title="EvoWork"
        subtitle={`${model.desktopName} · ${model.projectLabel}`}
        right={
          <StatusPill
            label={model.desktopOnline ? '电脑在线' : '电脑离线'}
            color={model.desktopOnline ? theme.success : theme.warning}
            bg={theme.surfaceSubtle}
          />
        }
      />

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {model.offlineBanner ? (
          <SurfaceCard theme={theme} style={{ borderColor: theme.warning }}>
            <Text style={{ color: theme.warning, fontSize: 13, lineHeight: 19 }}>
              {model.offlineBanner}
            </Text>
            {state.pairedDesktops.length === 0 ? (
              <View style={{ marginTop: 10 }}>
                <PrimaryButton theme={theme} label="去扫码绑定电脑" onPress={props.onOpenPairing} />
              </View>
            ) : null}
          </SurfaceCard>
        ) : null}

        {projects.length > 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: '600' }}>
              执行项目上下文
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}
            >
              <Pressable
                onPress={() => props.onSelectProject(null)}
                style={[
                  styles.projectChip,
                  {
                    backgroundColor:
                      state.selectedProjectId === null ? theme.accent : theme.surface,
                    borderColor: state.selectedProjectId === null ? theme.accent : theme.border,
                  },
                ]}
              >
                <Text
                  style={{
                    color: state.selectedProjectId === null ? theme.onAccent : theme.textSecondary,
                    fontSize: 12,
                    fontWeight: state.selectedProjectId === null ? '700' : '500',
                  }}
                >
                  不使用项目
                </Text>
              </Pressable>
              {projects.map((p) => {
                const active = state.selectedProjectId === p.id;
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => props.onSelectProject(p.id)}
                    style={[
                      styles.projectChip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? theme.onAccent : theme.textSecondary,
                        fontSize: 12,
                        fontWeight: active ? '700' : '500',
                      }}
                    >
                      {p.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        <SurfaceCard theme={theme}>
          <Text style={{ color: theme.textSecondary, fontSize: 12, marginBottom: 8 }}>
            快捷拍照填表或提问（所有文件留在电脑上，手机不留副本）
          </Text>
          <View style={styles.quickRow}>
            <View style={{ flex: 1 }}>
              <SecondaryButton
                theme={theme}
                label="📷 拍照扫单"
                disabled={!model.desktopOnline}
                onPress={props.onOpenCapture}
              />
            </View>
            <View style={{ flex: 1 }}>
              <SecondaryButton
                theme={theme}
                label="🖼 相册选图"
                disabled={!model.desktopOnline}
                onPress={props.onOpenAlbum}
              />
            </View>
          </View>
        </SurfaceCard>

        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: '600' }}>
            试试让电脑帮你处理
          </Text>
          {model.suggestions.map((suggestion) => (
            <Pressable
              key={suggestion}
              onPress={() => props.onChangeDraft(suggestion)}
              style={[
                styles.suggestionItem,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}
            >
              <Text style={{ color: theme.textPrimary, fontSize: 14 }}>{suggestion}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>

      <View
        style={[styles.composer, { backgroundColor: theme.surface, borderTopColor: theme.border }]}
      >
        {state.lastError ? (
          <Text accessibilityRole="alert" style={{ color: theme.danger }}>
            {state.lastError}
          </Text>
        ) : null}
        <View style={styles.composerMeta}>
          <Text style={{ color: theme.textMuted, fontSize: 11 }}>
            权限上限：{model.approvalPolicyLabel}（重要操作由你确认）
          </Text>
          {model.attachmentCount > 0 ? (
            <Text style={{ color: theme.accent, fontSize: 11, fontWeight: '600' }}>
              已附 {model.attachmentCount} 张照片
            </Text>
          ) : null}
        </View>
        <TextInput
          value={state.composerDraft}
          onChangeText={props.onChangeDraft}
          placeholder="输入要让电脑执行的任务，或点击语音听写…"
          placeholderTextColor={theme.textMuted}
          multiline
          style={[
            styles.input,
            {
              color: theme.textPrimary,
              borderColor: theme.border,
              backgroundColor: theme.surfaceSubtle,
            },
          ]}
        />
        <View style={styles.composerActions}>
          <SecondaryButton
            theme={theme}
            label={model.dictating ? '停止听写' : '🎙 语音听写'}
            onPress={props.onToggleDictation}
          />
          <View style={{ flex: 1 }}>
            <PrimaryButton
              theme={theme}
              label="发给电脑执行"
              disabled={!model.canSend}
              onPress={props.onSend}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 16, gap: 14 },
  projectChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quickRow: { flexDirection: 'row', gap: 10 },
  suggestionItem: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
  },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 8,
  },
  composerMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    minHeight: 44,
    maxHeight: 110,
  },
  composerActions: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
});
