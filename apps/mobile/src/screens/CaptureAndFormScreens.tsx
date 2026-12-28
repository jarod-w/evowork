import { useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import type { MobileApprovalDecision } from '@evowork/mobile-protocol/client';

import type { ScanMode } from '../native/contracts.js';
import type { MobileAppState } from '../state/mobile-store.js';
import { buildConfirmScreenModel, buildFormScreenModel } from '../ui/screen-models.js';
import type { MobileTheme } from '../ui/theme.js';
import {
  HeaderBar,
  PrimaryButton,
  SecondaryButton,
  StatusPill,
  SurfaceCard,
} from './components.js';

const SCAN_MODES: readonly { readonly id: ScanMode; readonly label: string }[] = [
  { id: 'receipt', label: '发票 / 票据' },
  { id: 'document', label: '文档单页' },
  { id: 'card', label: '名片' },
  { id: 'photo', label: '普通照片' },
];

export function CaptureScreen(props: {
  readonly theme: MobileTheme;
  readonly onBack: () => void;
  readonly onCapture: (mode: ScanMode) => void;
}) {
  const { theme } = props;
  const [mode, setMode] = useState<ScanMode>('receipt');

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title="扫单拍照"
        subtitle="绝不写入系统相册 · 自动去 GPS"
        onBack={props.onBack}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <SurfaceCard theme={theme}>
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>选择拍摄模式</Text>
          <View style={styles.chipWrap}>
            {SCAN_MODES.map((m) => {
              const active = m.id === mode;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => setMode(m.id)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.accent : theme.surfaceSubtle,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? theme.onAccent : theme.textPrimary,
                      fontSize: 13,
                      fontWeight: active ? '700' : '500',
                    }}
                  >
                    {m.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 12, lineHeight: 18 }}>
            拍摄完成后文件仅暂存在 App
            私有隔离目录，加密传至你的电脑后立即销毁，手机相册与云备份零残留。
          </Text>
          <View style={{ marginTop: 16 }}>
            <PrimaryButton
              theme={theme}
              label="拉起系统扫单相机"
              onPress={() => props.onCapture(mode)}
            />
          </View>
        </SurfaceCard>
      </ScrollView>
    </View>
  );
}

export function AlbumScreen(props: {
  readonly theme: MobileTheme;
  readonly onBack: () => void;
  readonly onPick: () => void;
}) {
  const { theme } = props;
  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title="从相册选择"
        subtitle="系统受限选图器 · 不申请全量相册权限"
        onBack={props.onBack}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <SurfaceCard theme={theme}>
          <Text style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 20 }}>
            最多可一次选择 9 张单据图片。App 仅能读取你点选的图片，并在上传前自动重新编码剥离 GPS
            定位信息。
          </Text>
          <View style={{ marginTop: 16 }}>
            <PrimaryButton theme={theme} label="打开系统照片选择器" onPress={props.onPick} />
          </View>
        </SurfaceCard>
      </ScrollView>
    </View>
  );
}

export function ConfirmScreen(props: {
  readonly theme: MobileTheme;
  readonly state: MobileAppState;
  readonly onBack: () => void;
  readonly onAddCapture: () => void;
  readonly onAddAlbum: () => void;
  readonly onReorderPage: (fromIndex: number, toIndex: number) => void;
  readonly onRemovePage: (index: number) => void;
  readonly onSelectTemplate: (templateId: string) => void;
  readonly onSetAddToLibrary: (enabled: boolean) => void;
  readonly onConfirm: () => void;
}) {
  const { theme, state } = props;
  const model = buildConfirmScreenModel(state);
  const canAddMore = model.pageCount < 9;

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title="确认照片与填表目标"
        subtitle={`已选 ${model.pageCount} / 9 页`}
        onBack={props.onBack}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 10 }}
        >
          {state.stagedPages.map((page, idx) => (
            <View key={page.tempUri} style={{ alignItems: 'center', gap: 4 }}>
              <View style={[styles.thumbBox, { borderColor: theme.border }]}>
                <Image source={{ uri: page.tempUri }} style={styles.thumbImg} resizeMode="cover" />
                <Pressable
                  onPress={() => props.onRemovePage(idx)}
                  style={[styles.removeBadge, { backgroundColor: theme.danger }]}
                >
                  <Text style={{ color: theme.onAccent, fontSize: 10, fontWeight: '700' }}>✕</Text>
                </Pressable>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Pressable
                  disabled={idx === 0}
                  onPress={() => props.onReorderPage(idx, idx - 1)}
                  style={{ opacity: idx === 0 ? 0.3 : 1, paddingHorizontal: 4 }}
                >
                  <Text style={{ color: theme.textSecondary, fontSize: 12 }}>←</Text>
                </Pressable>
                <Text style={{ color: theme.textMuted, fontSize: 11 }}>{idx + 1}</Text>
                <Pressable
                  disabled={idx === state.stagedPages.length - 1}
                  onPress={() => props.onReorderPage(idx, idx + 1)}
                  style={{
                    opacity: idx === state.stagedPages.length - 1 ? 0.3 : 1,
                    paddingHorizontal: 4,
                  }}
                >
                  <Text style={{ color: theme.textSecondary, fontSize: 12 }}>→</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </ScrollView>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <SecondaryButton
              theme={theme}
              label="+ 继续加拍一页"
              disabled={!canAddMore}
              onPress={props.onAddCapture}
            />
          </View>
          <View style={{ flex: 1 }}>
            <SecondaryButton
              theme={theme}
              label="+ 从相册补选"
              disabled={!canAddMore}
              onPress={props.onAddAlbum}
            />
          </View>
        </View>

        <SurfaceCard theme={theme}>
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>选择表单技能</Text>
          <View style={styles.chipWrap}>
            {model.templates.map((tpl) => {
              const active = tpl.id === model.selectedTemplateId;
              return (
                <Pressable
                  key={tpl.id}
                  onPress={() => props.onSelectTemplate(tpl.id)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.accent : theme.surfaceSubtle,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? theme.onAccent : theme.textPrimary,
                      fontSize: 13,
                      fontWeight: active ? '700' : '500',
                    }}
                  >
                    {tpl.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {model.templateHint ? (
            <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 10 }}>
              {model.templateHint}
            </Text>
          ) : null}
        </SurfaceCard>

        <SurfaceCard theme={theme} style={{ borderColor: theme.warning }}>
          <Text style={{ color: theme.warning, fontSize: 12, fontWeight: '700' }}>
            数据路径明示（SD-Q12）
          </Text>
          <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 6, lineHeight: 19 }}>
            {model.routeNotice}
          </Text>
        </SurfaceCard>

        <SurfaceCard theme={theme}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.textPrimary, fontSize: 14 }}>
                同时加入电脑「我的资料」
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 2 }}>
                默认关闭，仅作本次任务附件
              </Text>
            </View>
            <Switch value={model.addToLibrary} onValueChange={props.onSetAddToLibrary} />
          </View>
        </SurfaceCard>

        <PrimaryButton
          theme={theme}
          label={model.primaryButtonLabel}
          disabled={model.pageCount === 0}
          onPress={props.onConfirm}
        />
      </ScrollView>
    </View>
  );
}

export function FormScreen(props: {
  readonly theme: MobileTheme;
  readonly state: MobileAppState;
  readonly onBack: () => void;
  readonly onSwitchTemplate?: ((templateId: string) => void) | undefined;
  readonly onUpdateField: (key: string, value: string) => void;
  readonly onPeekOriginal: (key: string) => void;
  readonly onSubmit: () => void;
  readonly onConfirmWriteApproval: (decision: MobileApprovalDecision) => void;
}) {
  const { theme, state } = props;
  const model = buildFormScreenModel(state);

  if (!model) {
    return (
      <View style={[styles.root, { backgroundColor: theme.bg }]}>
        <HeaderBar theme={theme} title="核对表单" onBack={props.onBack} />
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title={model.title}
        subtitle={`已确认 ${model.confirmedCount}/${model.totalFields} 项 · ${model.pageCount} 页`}
        onBack={props.onBack}
      />

      <ScrollView contentContainerStyle={styles.content}>
        {model.autoMatched &&
        model.stage === 'edit' &&
        model.alternativeTemplates.length > 0 &&
        props.onSwitchTemplate ? (
          <SurfaceCard theme={theme}>
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
              已为你自动匹配「{model.title}」，如不是这张表可一键切换重抽：
            </Text>
            <View style={styles.chipWrap}>
              {model.alternativeTemplates.map((alt) => (
                <Pressable
                  key={alt.id}
                  onPress={() => props.onSwitchTemplate?.(alt.id)}
                  style={[
                    styles.chip,
                    { backgroundColor: theme.surfaceSubtle, borderColor: theme.border },
                  ]}
                >
                  <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '600' }}>
                    切换为「{alt.title}」
                  </Text>
                </Pressable>
              ))}
            </View>
          </SurfaceCard>
        ) : null}

        {model.stage === 'done' ? (
          <SurfaceCard theme={theme} style={{ borderColor: theme.success }}>
            <Text style={{ color: theme.success, fontSize: 15, fontWeight: '700' }}>
              已写入电脑端目标表格
            </Text>
            <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 6 }}>
              {model.targetSummary ?? '已完成写入，手机端未留存任何单据照片。'}
            </Text>
          </SurfaceCard>
        ) : null}

        {model.stage === 'approve' ? (
          <SurfaceCard theme={theme} style={{ borderColor: theme.warning }}>
            <Text style={{ color: theme.warning, fontSize: 13, fontWeight: '700' }}>
              需要你确认：写入文件
            </Text>
            <Text style={{ color: theme.textPrimary, fontSize: 14, marginTop: 6 }}>
              {model.targetSummary}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              <View style={{ flex: 1 }}>
                <SecondaryButton
                  theme={theme}
                  label="取消"
                  onPress={() => props.onConfirmWriteApproval('deny')}
                />
              </View>
              <View style={{ flex: 1 }}>
                <PrimaryButton
                  theme={theme}
                  label="允许本次写入"
                  onPress={() => props.onConfirmWriteApproval('allow_once')}
                />
              </View>
            </View>
          </SurfaceCard>
        ) : null}

        {model.validationIssues.length > 0 ? (
          <SurfaceCard theme={theme} style={{ borderColor: theme.danger }}>
            <Text style={{ color: theme.danger, fontSize: 12, fontWeight: '700' }}>
              桌面本地确定性校验
            </Text>
            {model.validationIssues.map((issue) => (
              <Text key={issue.ruleId} style={{ color: theme.danger, fontSize: 12, marginTop: 4 }}>
                • {issue.message}
              </Text>
            ))}
          </SurfaceCard>
        ) : null}

        {model.peekCrop ? (
          <SurfaceCard theme={theme}>
            <Text style={{ color: theme.textSecondary, fontSize: 12, marginBottom: 8 }}>
              原图局部定位（不下载原图）
            </Text>
            <Image
              source={{
                uri: `data:${model.peekCrop.mimeType};base64,${model.peekCrop.dataB64}`,
              }}
              style={styles.cropImg}
              resizeMode="contain"
            />
          </SurfaceCard>
        ) : null}

        {model.fieldRows.map((row) => (
          <SurfaceCard
            key={row.key}
            theme={theme}
            style={row.warn ? { borderColor: theme.warning } : undefined}
          >
            <View style={styles.rowBetween}>
              <Text style={{ color: theme.textPrimary, fontSize: 13, fontWeight: '600' }}>
                {row.label}
                {row.required ? ' *' : ''}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <StatusPill
                  label={row.sourceLabel}
                  color={row.warn ? theme.warning : theme.textSecondary}
                  bg={theme.surfaceSubtle}
                />
                {row.canPeekOriginal ? (
                  <Pressable onPress={() => props.onPeekOriginal(row.key)}>
                    <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '600' }}>
                      {row.peeking ? '收起原图' : '原图'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
            <TextInput
              value={row.value}
              onChangeText={(val) => props.onUpdateField(row.key, val)}
              placeholder={row.required ? '请填写此必填项' : '可留空'}
              placeholderTextColor={theme.textMuted}
              style={[
                styles.fieldInput,
                {
                  color: theme.textPrimary,
                  borderColor: row.warn ? theme.warning : theme.border,
                  backgroundColor: theme.surfaceSubtle,
                },
              ]}
            />
          </SurfaceCard>
        ))}

        <PrimaryButton
          theme={theme}
          label={model.submitLabel}
          disabled={!model.canSubmit}
          onPress={props.onSubmit}
        />
      </ScrollView>
    </View>
  );
}

export function ArtifactScreen(props: {
  readonly theme: MobileTheme;
  readonly state: MobileAppState;
  readonly onBack: () => void;
  readonly onChangePage: (page: number) => void;
  readonly onRequestModification: (instruction: string) => void;
  readonly onShare: () => void;
  readonly onOpenOnDesktop: () => void;
}) {
  const { theme, state } = props;
  const preview = state.activeArtifactPreview;
  const [modDraft, setModDraft] = useState('');

  if (!preview) {
    return (
      <View style={[styles.root, { backgroundColor: theme.bg }]}>
        <HeaderBar theme={theme} title="只读预览" onBack={props.onBack} />
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <HeaderBar
        theme={theme}
        title={preview.name}
        subtitle={preview.readonlyNotice}
        onBack={props.onBack}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {preview.body.kind === 'table' ? (
          <SurfaceCard theme={theme}>
            <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 8 }}>
              {preview.body.sheetName ? `工作表：${preview.body.sheetName} · ` : ''}共{' '}
              {preview.body.totalRows} 行（只读预览）
            </Text>
            <ScrollView horizontal>
              <View>
                <View style={[styles.tableRow, { borderBottomColor: theme.border }]}>
                  {preview.body.headers.map((h, i) => (
                    <Text
                      key={`h_${i}`}
                      style={[styles.tableCell, { color: theme.textPrimary, fontWeight: '700' }]}
                    >
                      {h}
                    </Text>
                  ))}
                </View>
                {preview.body.rows.map((r, rIdx) => (
                  <View
                    key={`r_${rIdx}`}
                    style={[styles.tableRow, { borderBottomColor: theme.border }]}
                  >
                    {r.map((cell, cIdx) => (
                      <Text
                        key={`c_${rIdx}_${cIdx}`}
                        style={[styles.tableCell, { color: theme.textSecondary }]}
                      >
                        {cell}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          </SurfaceCard>
        ) : preview.body.kind === 'pages' ? (
          <SurfaceCard theme={theme}>
            <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 8 }}>
              第 {preview.body.page} / {preview.body.totalPages} 页（仅驻留内存）
            </Text>
            <Image
              source={{ uri: `data:${preview.body.mimeType};base64,${preview.body.imageB64}` }}
              style={styles.pageImg}
              resizeMode="contain"
            />
            {preview.body.totalPages > 1 ? (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <View style={{ flex: 1 }}>
                  <SecondaryButton
                    theme={theme}
                    label="上一页"
                    disabled={preview.body.page <= 1}
                    onPress={() => {
                      if (preview.body.kind === 'pages') props.onChangePage(preview.body.page - 1);
                    }}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <SecondaryButton
                    theme={theme}
                    label="下一页"
                    disabled={preview.body.page >= preview.body.totalPages}
                    onPress={() => {
                      if (preview.body.kind === 'pages') props.onChangePage(preview.body.page + 1);
                    }}
                  />
                </View>
              </View>
            ) : null}
          </SurfaceCard>
        ) : (
          <SurfaceCard theme={theme}>
            <Text style={{ color: theme.textPrimary, fontSize: 13, lineHeight: 20 }}>
              {preview.body.content}
            </Text>
          </SurfaceCard>
        )}

        {state.lastArtifactShareUrl ? (
          <SurfaceCard theme={theme} style={{ borderColor: theme.success }}>
            <Text style={{ color: theme.success, fontSize: 12, fontWeight: '600' }}>
              已生成只读分享链接：
            </Text>
            <Text selectable style={{ color: theme.textPrimary, fontSize: 12, marginTop: 4 }}>
              {state.lastArtifactShareUrl}
            </Text>
          </SurfaceCard>
        ) : null}

        <SurfaceCard theme={theme}>
          <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: '600' }}>
            让电脑端 AI 继续修改这份产物
          </Text>
          <TextInput
            value={modDraft}
            onChangeText={setModDraft}
            placeholder="例如：把合计行改成万元单位并补充备注…"
            placeholderTextColor={theme.textMuted}
            style={[
              styles.fieldInput,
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
              label="发送修改指令"
              disabled={modDraft.trim().length === 0}
              onPress={() => {
                const text = modDraft.trim();
                if (!text) return;
                setModDraft('');
                props.onRequestModification(text);
              }}
            />
          </View>
        </SurfaceCard>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <SecondaryButton theme={theme} label="转发链接" onPress={props.onShare} />
          </View>
          <View style={{ flex: 1 }}>
            <PrimaryButton theme={theme} label="在电脑上打开" onPress={props.onOpenOnDesktop} />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 16, gap: 12 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  thumbBox: {
    width: 84,
    height: 112,
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  thumbImg: { width: '100%', height: '100%' },
  removeBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    marginTop: 8,
  },
  cropImg: { width: '100%', height: 120 },
  pageImg: { width: '100%', height: 420 },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
  },
  tableCell: { width: 110, fontSize: 12, paddingHorizontal: 6 },
});
