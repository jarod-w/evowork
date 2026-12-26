import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { MobileApprovalDecision } from '@evowork/mobile-protocol/client';

import type { MobileAppState, TaskListFilter } from '../state/mobile-store.js';
import { buildTasksScreenModel, TASK_STATUS_LABEL } from '../ui/screen-models.js';
import type { MobileTheme } from '../ui/theme.js';
import {
  ApprovalCard,
  HeaderBar,
  PrimaryButton,
  SecondaryButton,
  StatusPill,
  SurfaceCard,
} from './components.js';

export function TasksScreen(props: {
  readonly theme: MobileTheme;
  readonly state: MobileAppState;
  readonly onChangeFilter: (filter: TaskListFilter) => void;
  readonly onOpenTask: (taskId: string) => void;
  readonly onRefresh: () => void;
}) {
  const { theme, state } = props;
  const model = buildTasksScreenModel(state);

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title="任务"
        subtitle={`共 ${state.tasks.length} 条`}
        right={<SecondaryButton theme={theme} label="刷新" onPress={props.onRefresh} />}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterBar}
        style={{ flexGrow: 0 }}
      >
        {model.filters.map((f) => {
          const active = f.id === model.filter;
          return (
            <Pressable
              key={f.id}
              onPress={() => props.onChangeFilter(f.id)}
              style={[
                styles.filterChip,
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
                {f.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.listContent}>
        {model.rows.length === 0 ? (
          <SurfaceCard theme={theme}>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>当前筛选下暂无任务。</Text>
          </SurfaceCard>
        ) : (
          model.rows.map((row) => (
            <Pressable key={row.id} onPress={() => props.onOpenTask(row.id)}>
              <SurfaceCard
                theme={theme}
                style={row.highlight ? { borderColor: theme.warning } : undefined}
              >
                <View style={styles.rowTop}>
                  <Text
                    numberOfLines={1}
                    style={{ color: theme.textPrimary, fontSize: 15, fontWeight: '600', flex: 1 }}
                  >
                    {row.title}
                  </Text>
                  <StatusPill
                    label={row.statusLabel}
                    color={row.highlight ? theme.warning : theme.textSecondary}
                    bg={theme.surfaceSubtle}
                  />
                </View>
                {row.projectName ? (
                  <Text
                    numberOfLines={1}
                    style={{ color: theme.textSecondary, fontSize: 12, marginTop: 6 }}
                  >
                    项目：{row.projectName}
                  </Text>
                ) : null}
              </SurfaceCard>
            </Pressable>
          ))
        )}
      </ScrollView>
    </View>
  );
}

export function TaskDetailScreen(props: {
  readonly theme: MobileTheme;
  readonly state: MobileAppState;
  readonly onBack: () => void;
  readonly onRefresh: () => void;
  readonly onToggleTool: (entryId: string) => void;
  readonly onDecideApproval: (decision: MobileApprovalDecision) => void;
  readonly onInterrupt: () => void;
  readonly onSendFollowup: (text: string) => void;
  readonly onOpenArtifact: (artifactId: string) => void;
}) {
  const { theme, state } = props;
  const detail = state.activeTaskDetail;
  const [followup, setFollowup] = useState('');

  if (!detail) {
    return (
      <View style={[styles.root, { backgroundColor: theme.bg }]}>
        <HeaderBar theme={theme} title="任务详情" onBack={props.onBack} />
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.textMuted }}>正在加载任务详情…</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title={detail.title}
        subtitle={`${detail.desktopName} · ${TASK_STATUS_LABEL[detail.status]}`}
        onBack={props.onBack}
        right={
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <SecondaryButton theme={theme} label="刷新" onPress={props.onRefresh} />
            {detail.status === 'running' ? (
              <SecondaryButton theme={theme} label="中断" onPress={props.onInterrupt} />
            ) : null}
          </View>
        }
      />

      <ScrollView contentContainerStyle={styles.listContent}>
        {state.lastError ? (
          <SurfaceCard theme={theme} style={{ borderColor: theme.danger }}>
            <Text style={{ color: theme.danger, fontSize: 12 }}>{state.lastError}</Text>
          </SurfaceCard>
        ) : null}
        {detail.pendingApproval ? (
          <ApprovalCard
            theme={theme}
            approval={detail.pendingApproval}
            onAllowOnce={() => props.onDecideApproval('allow_once')}
            onDeny={() => props.onDecideApproval('deny')}
          />
        ) : null}

        {detail.entries.map((entry) => {
          if (entry.kind === 'user') {
            return (
              <View key={entry.id} style={[styles.userBubble, { backgroundColor: theme.accent }]}>
                <Text style={{ color: theme.onAccent, fontSize: 14, lineHeight: 20 }}>
                  {entry.text}
                </Text>
              </View>
            );
          }
          if (entry.kind === 'assistant') {
            return (
              <SurfaceCard key={entry.id} theme={theme}>
                <Text style={{ color: theme.textPrimary, fontSize: 14, lineHeight: 21 }}>
                  {entry.text}
                </Text>
              </SurfaceCard>
            );
          }
          if (entry.kind === 'tool_summary') {
            const expanded = state.expandedToolIds.includes(entry.id);
            return (
              <Pressable key={entry.id} onPress={() => props.onToggleTool(entry.id)}>
                <SurfaceCard theme={theme} style={{ backgroundColor: theme.surfaceSubtle }}>
                  <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: '600' }}>
                    {expanded ? '▼ ' : '▶ '}
                    {entry.summary}
                  </Text>
                  {expanded
                    ? entry.details.map((line, i) => (
                        <Text
                          key={`${entry.id}_${i}`}
                          style={{ color: theme.textMuted, fontSize: 11, marginTop: 4 }}
                        >
                          {line}
                        </Text>
                      ))
                    : null}
                </SurfaceCard>
              </Pressable>
            );
          }
          if (entry.kind === 'artifact') {
            return (
              <Pressable key={entry.id} onPress={() => props.onOpenArtifact(entry.artifactId)}>
                <SurfaceCard theme={theme} style={{ borderColor: theme.accent }}>
                  <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '600' }}>
                    {entry.action === 'created' ? '新产物 · 只读预览' : '已更新产物 · 只读预览'}
                  </Text>
                  <Text
                    style={{
                      color: theme.textPrimary,
                      fontSize: 14,
                      fontWeight: '600',
                      marginTop: 4,
                    }}
                  >
                    {entry.name}
                  </Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 2 }}>
                    位于电脑：{entry.pathDisplay}
                  </Text>
                </SurfaceCard>
              </Pressable>
            );
          }
          return (
            <Text
              key={entry.id}
              style={{
                color: theme.textMuted,
                fontSize: 12,
                textAlign: 'center',
                marginVertical: 4,
              }}
            >
              {entry.text}
            </Text>
          );
        })}
      </ScrollView>

      <View
        style={[
          styles.followupBar,
          { backgroundColor: theme.surface, borderTopColor: theme.border },
        ]}
      >
        <TextInput
          value={followup}
          onChangeText={setFollowup}
          placeholder="继续追问或补充指令…"
          placeholderTextColor={theme.textMuted}
          style={[
            styles.followupInput,
            {
              color: theme.textPrimary,
              borderColor: theme.border,
              backgroundColor: theme.surfaceSubtle,
            },
          ]}
        />
        <PrimaryButton
          theme={theme}
          label="发送"
          disabled={followup.trim().length === 0}
          onPress={() => {
            const text = followup.trim();
            if (!text) return;
            setFollowup('');
            props.onSendFollowup(text);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  filterBar: { paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  filterChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  listContent: { padding: 16, gap: 10 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  userBubble: {
    alignSelf: 'flex-end',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxWidth: '85%',
  },
  followupBar: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  followupInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
});
