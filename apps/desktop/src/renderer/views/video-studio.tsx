import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  FilePreviewView,
  ImportVideoStudioAssetInput,
  SaveVideoBrandViInput,
  SaveVideoStudioProjectInput,
  StudioComposeLocalInput,
  StudioGenerateShotInput,
  StudioOptimizeScriptInput,
  StudioOptimizeScriptResult,
  StudioSynthesizeVoiceoverInput,
  StudioSynthesizeVoiceoverResult,
  VideoBrandViView,
  VideoOperationView,
  VideoSettingsView,
  VideoStudioAssetView,
  VideoStudioProjectView,
  VideoStudioShotView,
  VideoStudioSubtitleCue,
} from '../../shared/ipc.js';
import { Banner, Dialog, PillButton } from '../components/primitives.js';
import { InlineSelect } from '../components/menu.js';

export interface VideoStudioPorts {
  getVideoSettings?(): Promise<VideoSettingsView>;
  getVideoBrandVi?(input?: { workspacePath?: string }): Promise<VideoBrandViView>;
  saveVideoBrandVi?(input: SaveVideoBrandViInput): Promise<VideoBrandViView>;
  revokeVideoAuthorization?(input: { threadId: string }): Promise<void>;
  acknowledgeVideoOutcome?(input: { operationId: string }): Promise<void>;
  getVideoOperations?(input: { threadId: string }): Promise<VideoOperationView[]>;
  cancelVideoOperation?(input: { threadId: string; operationId: string }): Promise<void>;
  readResultPreview?(input: { artifactId: string }): Promise<FilePreviewView>;
  listVideoStudioProjects?(): Promise<VideoStudioProjectView[]>;
  saveVideoStudioProject?(input: SaveVideoStudioProjectInput): Promise<VideoStudioProjectView>;
  deleteVideoStudioProject?(input: { id: string }): Promise<void>;
  importVideoStudioAsset?(input: ImportVideoStudioAssetInput): Promise<VideoStudioAssetView>;
  studioGenerateShot?(input: StudioGenerateShotInput): Promise<VideoOperationView | null>;
  studioSynthesizeVoiceover?(
    input: StudioSynthesizeVoiceoverInput,
  ): Promise<StudioSynthesizeVoiceoverResult>;
  studioComposeLocal?(input: StudioComposeLocalInput): Promise<VideoOperationView>;
  studioOptimizeScript?(input: StudioOptimizeScriptInput): Promise<StudioOptimizeScriptResult>;
}

type StudioTab = 'script' | 'shot' | 'voice' | 'brand';
type OptGoal = StudioOptimizeScriptInput['goal'];

const DEFAULT_SCRIPT = [
  'EvoPod Air 新品首发，99.2% 智能会议降噪，让嘈杂办公室瞬间安静。',
  '开放工位随时开会，背景人声键盘声一键过滤，每句重点清晰直达客户。',
  '轻巧机身充一次用一周，企业新品限时首发价 ¥299，扫码立即预约演示。',
].join('\n');

function normalizeStudioProject(p: VideoStudioProjectView): VideoStudioProjectView {
  const shots = Array.isArray(p.shots)
    ? p.shots.map((s, idx) => ({
        ...s,
        id: s.id || `S${idx + 1}`,
        title: s.title || `镜头 ${idx + 1}`,
        prompt: s.prompt ?? '',
        durationSec: typeof s.durationSec === 'number' ? s.durationSec : 5,
        generateAudio: s.generateAudio !== false,
        includeInCompose: s.includeInCompose !== false,
        referenceImageRefs: Array.isArray(s.referenceImageRefs) ? s.referenceImageRefs : [],
        referenceImageNames: Array.isArray(s.referenceImageNames) ? s.referenceImageNames : [],
        referencePreviewUrls: Array.isArray(s.referencePreviewUrls) ? s.referencePreviewUrls : [],
      }))
    : [];
  return {
    ...p,
    shots,
    subtitles: Array.isArray(p.subtitles) ? p.subtitles : [],
  };
}

function createBlankProject(
  workspacePath: string | null,
  index: number,
  defaultVoice: string,
): SaveVideoStudioProjectInput {
  return {
    title: index === 1 ? '新品推广广告视频' : `广告视频方案 ${index}`,
    workspacePath,
    aspectRatio: '16:9',
    resolution: '1080p',
    scriptText: DEFAULT_SCRIPT,
    scriptStyle: 'hook',
    targetDurationSec: 15,
    shots: [
      {
        id: 'S1',
        title: '产品微距开场',
        prompt: '产品主机放在极简桌面，柔和侧逆光缓慢推近，突出金属与材质细节',
        resolution: '1080p',
        durationSec: 5,
        generateAudio: true,
        included: true,
        referenceImageRefs: [],
        referenceImageNames: [],
        referencePreviewUrls: [],
        operationId: null,
      },
      {
        id: 'S2',
        title: '核心场景演示',
        prompt: '现代明亮办公会议场景，人物自然交流，背景柔和虚化，电影级稳定跟拍',
        resolution: '1080p',
        durationSec: 5,
        generateAudio: true,
        included: true,
        referenceImageRefs: [],
        referenceImageNames: [],
        referencePreviewUrls: [],
        operationId: null,
      },
      {
        id: 'S3',
        title: '轻巧细节特写',
        prompt: '近景展示产品便携轻巧与细节工艺，自然日光暖色调，顺滑运镜',
        resolution: '1080p',
        durationSec: 5,
        generateAudio: true,
        included: true,
        referenceImageRefs: [],
        referenceImageNames: [],
        referencePreviewUrls: [],
        operationId: null,
      },
    ],
    subtitles: [
      { startSec: 0.25, endSec: 3.1, text: 'EvoPod Air 新品首发，99.2% 智能会议降噪' },
      { startSec: 3.32, endSec: 6.8, text: '开放工位随时开会，每句重点清晰直达客户' },
      { startSec: 7.02, endSec: 10.6, text: '充一次用一周，企业新品限时首发价 ¥299' },
    ],
    voiceoverRef: null,
    ttsVoice: defaultVoice,
    ttsSpeed: 1.05,
    bgmPath: '',
    bgmName: '',
    bgmDucking: true,
    watermarkEnabled: true,
  };
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('未能读取所选本地文件。'));
    reader.readAsDataURL(file);
  });
}

const OP_STATUS_LABEL: Readonly<Record<string, string>> = {
  awaitingApproval: '待确认',
  submitting: '提交中',
  queued: '排队中',
  running: '渲染中…',
  downloading: '下载中',
  composing: '本地合成中…',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  outcomeUnknown: '状态未知',
};

export function VideoStudioView({
  ports,
  workspacePath,
  defaultChatModelId,
  onOpenSettings,
  onOpenArtifact,
}: {
  readonly ports: VideoStudioPorts;
  readonly workspacePath?: string | null | undefined;
  readonly defaultChatModelId?: string | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onOpenArtifact?: ((artifactId: string) => void) | undefined;
}) {
  const [settings, setSettings] = useState<VideoSettingsView | null>(null);
  const [projects, setProjects] = useState<VideoStudioProjectView[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [history, setHistory] = useState<{ id: string; rows: VideoOperationView[] }>();
  const [authorizeBatch, setAuthorizeBatch] = useState(false);
  const [brandVi, setBrandVi] = useState<VideoBrandViView | null>(null);
  const [brandPreviewUrls, setBrandPreviewUrls] = useState<{ logo?: string; qr?: string }>({});
  const [activeTab, setActiveTab] = useState<StudioTab>('script');
  const [selectedItemId, setSelectedItemId] = useState<string>('S1');
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string>('');
  const [busyMessage, setBusyMessage] = useState<string>('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  // 脚本优化状态
  const [optGoal, setOptGoal] = useState<OptGoal>('hook');
  const [optCustomNote, setOptCustomNote] = useState('');
  const [optResult, setOptResult] = useState<StudioOptimizeScriptResult | null>(null);
  const [previousScript, setPreviousScript] = useState<string | null>(null);

  // K6 二次确认弹窗
  const [confirmShot, setConfirmShot] = useState<VideoStudioShotView | null>(null);
  const [confirmTts, setConfirmTts] = useState<boolean>(false);

  const dragShotId = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const project = useMemo(
    () => projects.find((p) => p.id === activeId) ?? projects[0] ?? null,
    [projects, activeId],
  );

  const operations = useMemo(
    () => (history && history.id === project?.id ? history.rows : []),
    [history, project?.id],
  );
  const remaining = operations.find(
    (o) => o.remainingAuthorized !== undefined,
  )?.remainingAuthorized;
  const unknown = operations.find((o) => o.needsRiskAcknowledgement);
  const availableVideoModels = useMemo(() => {
    if (settings?.configuredModels?.length) {
      return settings.configuredModels.map((m) => ({
        id: m.id,
        name: m.name,
        baseUrl: m.baseUrl,
        hasKey: m.hasKey,
      }));
    }
    if (!settings) return [];
    const label = settings.models.find((m) => m.id === settings.model)?.name ?? settings.model;
    return [
      {
        id: settings.model,
        name: label,
        baseUrl: settings.baseUrl,
        hasKey: settings.hasKey,
      },
    ];
  }, [settings]);

  const activeVideoModel = useMemo(() => {
    const requested = project?.modelId;
    if (requested) {
      const matched = availableVideoModels.find((m) => m.id === requested);
      if (matched) return matched;
    }
    return (
      availableVideoModels.find((m) => m.id === settings?.model) ?? availableVideoModels[0] ?? null
    );
  }, [availableVideoModels, project?.modelId, settings?.model]);

  const effectiveWorkspace = project?.workspacePath ?? workspacePath ?? null;

  // 首次挂载加载配置、项目与品牌 VI
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [cfg, list, vi] = await Promise.all([
          ports.getVideoSettings?.() ?? Promise.resolve(null),
          ports.listVideoStudioProjects?.() ?? Promise.resolve([]),
          ports.getVideoBrandVi?.(workspacePath ? { workspacePath } : undefined) ??
            Promise.resolve(null),
        ]);
        if (!alive) return;
        setSettings(cfg);
        setBrandVi(vi);
        if (list.length > 0) {
          const normalized = list.map(normalizeStudioProject);
          setProjects(normalized);
          setActiveId(normalized[0]!.id);
          setSelectedItemId(normalized[0]!.shots[0]?.id ?? 'OUTRO');
        } else if (ports.saveVideoStudioProject) {
          const created = await ports.saveVideoStudioProject(
            createBlankProject(
              workspacePath ?? null,
              1,
              cfg?.ttsVoice ?? 'zh_female_shuangkuaisisi_moon_bigtts',
            ),
          );
          if (!alive) return;
          setProjects([created]);
          setActiveId(created.id);
          setSelectedItemId(created.shots[0]?.id ?? 'OUTRO');
        }
      } catch {
        if (alive) setNotice({ tone: 'danger', text: '未能加载视频工作室数据，请重试。' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [ports, workspacePath]);

  // 轮询当前项目的视频操作记录
  const refreshOperations = useCallback(async () => {
    if (!project || !ports.getVideoOperations) return;
    try {
      const rows = await ports.getVideoOperations({ threadId: project.id });
      setHistory({ id: project.id, rows });
    } catch {
      // 忽略瞬时刷新错误
    }
  }, [ports, project]);

  useEffect(() => {
    void refreshOperations();
    const timer = setInterval(() => void refreshOperations(), 3000);
    return () => clearInterval(timer);
  }, [refreshOperations]);

  const persistProject = useCallback(
    (next: VideoStudioProjectView, immediate = false) => {
      setProjects((prev) => prev.map((p) => (p.id === next.id ? next : p)));
      if (!ports.saveVideoStudioProject) return;
      const runSave = () => {
        void ports.saveVideoStudioProject!({
          id: next.id,
          title: next.title,
          workspacePath: next.workspacePath,
          ...(next.modelId ? { modelId: next.modelId } : {}),
          aspectRatio: next.aspectRatio,
          resolution: next.resolution,
          scriptText: next.scriptText,
          scriptStyle: next.scriptStyle,
          targetDurationSec: next.targetDurationSec,
          shots: next.shots,
          subtitles: next.subtitles,
          voiceoverRef: next.voiceoverRef,
          ttsVoice: next.ttsVoice,
          ttsSpeed: next.ttsSpeed,
          bgmPath: next.bgmPath,
          bgmName: next.bgmName,
          bgmDucking: next.bgmDucking,
          watermarkEnabled: next.watermarkEnabled,
        }).catch(() => undefined);
      };
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (immediate) {
        runSave();
      } else {
        saveTimer.current = setTimeout(runSave, 350);
      }
    },
    [ports],
  );

  const selectedShot = useMemo(
    () => project?.shots.find((s) => s.id === selectedItemId) ?? project?.shots[0] ?? null,
    [project, selectedItemId],
  );

  const opByShot = useMemo(() => {
    const map = new Map<string, VideoOperationView>();
    for (const op of operations) {
      if (op.operationKind !== 'compose_local' && op.shotId && !map.has(op.shotId)) {
        map.set(op.shotId, op);
      }
    }
    return map;
  }, [operations]);

  const compositions = useMemo(
    () => operations.filter((o) => o.operationKind === 'compose_local'),
    [operations],
  );

  const previewOp =
    selectedItemId !== 'OUTRO' && selectedShot ? opByShot.get(selectedShot.id) : undefined;
  const activeArtifactId = previewOp?.status === 'completed' ? previewOp.artifactId : null;

  // 每轮查询都会重建 opByShot。仅在产物切换时加载视频，避免中断正在播放的镜头。
  useEffect(() => {
    let alive = true;
    setPreviewVideoUrl('');
    if (!activeArtifactId || !ports.readResultPreview) return;
    void ports
      .readResultPreview({ artifactId: activeArtifactId })
      .then((res) => {
        if (alive && res.kind === 'video' && res.content) {
          setPreviewVideoUrl(res.content);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [activeArtifactId, ports]);

  async function handleCreateProject() {
    if (!ports.saveVideoStudioProject) return;
    const created = await ports.saveVideoStudioProject(
      createBlankProject(
        workspacePath ?? null,
        projects.length + 1,
        settings?.ttsVoice ?? 'zh_female_shuangkuaisisi_moon_bigtts',
      ),
    );
    setProjects((prev) => [created, ...prev]);
    setActiveId(created.id);
    setSelectedItemId(created.shots[0]?.id ?? 'OUTRO');
    setActiveTab('script');
    setOptResult(null);
    setNotice({ tone: 'info', text: `已新建广告视频项目「${created.title}」。` });
  }

  function updateShot(shotId: string, patch: Partial<VideoStudioShotView>) {
    if (!project) return;
    const nextShots = project.shots.map((s) => (s.id === shotId ? { ...s, ...patch } : s));
    persistProject({ ...project, shots: nextShots });
  }

  function reorderShots(fromId: string, toId: string) {
    if (!project || fromId === toId) return;
    const list = [...project.shots];
    const from = list.findIndex((s) => s.id === fromId);
    const to = list.findIndex((s) => s.id === toId);
    if (from < 0 || to < 0) return;
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved!);
    persistProject({ ...project, shots: list }, true);
    setNotice({
      tone: 'info',
      text: `已调整镜头顺序（${moved!.id} 移至第 ${to + 1} 位），本地重渲 ¥0。`,
    });
  }

  function addNewShot() {
    if (!project) return;
    const id = `S${project.shots.length + 1}`;
    const shot: VideoStudioShotView = {
      id,
      title: `新增镜头 ${project.shots.length + 1}`,
      prompt: '产品特写缓慢推进，明亮干净商业棚拍光影',
      resolution: project.resolution,
      durationSec: 5,
      generateAudio: true,
      included: true,
      referenceImageRefs: [],
      referenceImageNames: [],
      referencePreviewUrls: [],
      operationId: null,
    };
    persistProject({ ...project, shots: [...project.shots, shot] }, true);
    setSelectedItemId(id);
    setActiveTab('shot');
  }

  async function handleUploadShotImage(file: File, shot: VideoStudioShotView) {
    if (!project || !ports.importVideoStudioAsset) return;
    if (shot.referenceImageRefs.length >= 4) {
      setNotice({ tone: 'danger', text: '单个镜头最多上传 4 张参考图。' });
      return;
    }
    setBusyMessage('正在导入本地参考图…');
    try {
      const dataBase64 = await readFileAsBase64(file);
      const asset = await ports.importVideoStudioAsset({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        kind: 'image',
        fileName: file.name,
        dataBase64,
      });
      if (!asset.referenceRef) throw new Error('图片登记失败。');
      updateShot(shot.id, {
        referenceImageRefs: [...shot.referenceImageRefs, asset.referenceRef],
        referenceImageNames: [...shot.referenceImageNames, asset.fileName],
        referencePreviewUrls: [...shot.referencePreviewUrls, asset.previewUrl ?? ''],
      });
      setNotice({
        tone: 'info',
        text: `已为镜头 ${shot.id} 导入参考图「${asset.fileName}」（仅提交该镜时上传）。`,
      });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '导入图片失败。',
      });
    } finally {
      setBusyMessage('');
    }
  }

  async function handleUploadBrandImage(file: File, target: 'logo' | 'qr') {
    if (!project || !ports.importVideoStudioAsset) return;
    setBusyMessage(target === 'logo' ? '正在导入品牌 Logo…' : '正在导入片尾二维码…');
    try {
      const dataBase64 = await readFileAsBase64(file);
      const asset = await ports.importVideoStudioAsset({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        kind: 'image',
        fileName: file.name,
        dataBase64,
      });
      setBrandVi((prev) => ({
        workspacePath: prev?.workspacePath ?? effectiveWorkspace,
        brandName: prev?.brandName ?? '',
        slogan: prev?.slogan ?? '',
        ctaText: prev?.ctaText ?? '',
        logoPath: target === 'logo' ? asset.relativePath : (prev?.logoPath ?? ''),
        qrImagePath: target === 'qr' ? asset.relativePath : (prev?.qrImagePath ?? ''),
        bgColor: prev?.bgColor ?? '',
        accentColor: prev?.accentColor ?? '',
        textColor: prev?.textColor ?? '',
      }));
      if (asset.previewUrl) {
        setBrandPreviewUrls((prev) => ({ ...prev, [target]: asset.previewUrl! }));
      }
      setNotice({
        tone: 'info',
        text: `已导入本地${target === 'logo' ? '品牌 Logo' : '片尾二维码'}「${asset.fileName}」（仅本机合成，永不上传云端）。`,
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : '导入品牌图失败。' });
    } finally {
      setBusyMessage('');
    }
  }

  async function handleUploadBgm(file: File) {
    if (!project || !ports.importVideoStudioAsset) return;
    setBusyMessage('正在导入背景音乐…');
    try {
      const dataBase64 = await readFileAsBase64(file);
      const asset = await ports.importVideoStudioAsset({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        kind: 'audio',
        fileName: file.name,
        dataBase64,
      });
      persistProject({ ...project, bgmPath: asset.relativePath, bgmName: asset.fileName }, true);
      setNotice({
        tone: 'info',
        text: `已导入本地背景音乐「${asset.fileName}」（合成时自动启用闪避混音）。`,
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : '导入音频失败。' });
    } finally {
      setBusyMessage('');
    }
  }

  async function handleOptimizeScript() {
    if (!project || !ports.studioOptimizeScript) return;
    setBusyMessage('正在调用对话模型优化脚本（零视频费用）…');
    setNotice(null);
    try {
      const res = await ports.studioOptimizeScript({
        script: project.scriptText,
        goal: optGoal,
        style: project.scriptStyle,
        targetDurationSec: project.targetDurationSec,
        ...(optCustomNote.trim() ? { customNote: optCustomNote.trim() } : {}),
        ...(defaultChatModelId ? { modelId: defaultChatModelId } : {}),
      });
      setOptResult(res);
      setNotice({
        tone: 'info',
        text: `已使用对话模型（${res.modelUsed}）生成「${res.badge}」，零视频模型费用。`,
      });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '优化脚本失败。',
      });
    } finally {
      setBusyMessage('');
    }
  }

  function handleBreakdownScript() {
    if (!project) return;
    const rawLines = project.scriptText
      .split(/\n+/)
      .flatMap((line) => line.split(/(?<=[。！？!?])/))
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawLines.length === 0) {
      setNotice({ tone: 'danger', text: '脚本为空，请先输入广告文案或卖点。' });
      return;
    }
    const targetShots = project.targetDurationSec >= 20 ? 4 : 3;
    const k = Math.min(targetShots, rawLines.length);
    const grouped: string[] = [];
    for (let s = 0; s < k; s += 1) {
      const start = Math.floor((s * rawLines.length) / k);
      const end = Math.floor(((s + 1) * rawLines.length) / k);
      grouped.push(rawLines.slice(start, end).join(''));
    }
    const roleTitles = ['开场钩子', '核心卖点演示', '场景细节特写', '行动号召收尾'];
    const camHints = [
      '商业微距缓慢推近，柔和侧逆光，突出产品主体质感',
      '明亮现代办公场景中景跟拍，自然光影与浅景深层次',
      '近景特写产品细节与便携体验，自然暖色调流畅运镜',
      '简洁桌面全景缓拉，留白承接品牌片尾',
    ];
    const nextShots: VideoStudioShotView[] = grouped.map((text, idx) => {
      const prev = project.shots[idx];
      return {
        id: `S${idx + 1}`,
        title: roleTitles[idx] ?? `分镜 ${idx + 1}`,
        prompt: `【对应脚本：${text}】${camHints[idx % camHints.length]}`,
        resolution: prev?.resolution ?? project.resolution,
        durationSec: prev?.durationSec ?? 5,
        generateAudio: prev?.generateAudio ?? true,
        included: true,
        referenceImageRefs: prev?.referenceImageRefs ?? [],
        referenceImageNames: prev?.referenceImageNames ?? [],
        referencePreviewUrls: prev?.referencePreviewUrls ?? [],
        operationId: prev?.operationId ?? null,
      };
    });

    let cursor = 0.25;
    const nextSubs: VideoStudioSubtitleCue[] = grouped.map((text) => {
      const dur = Math.max(
        1.8,
        Number(((text.length * 0.21) / (project.ttsSpeed || 1)).toFixed(2)),
      );
      const cue: VideoStudioSubtitleCue = {
        startSec: Number(cursor.toFixed(2)),
        endSec: Number((cursor + dur).toFixed(2)),
        text,
      };
      cursor += dur + 0.22;
      return cue;
    });

    persistProject({ ...project, shots: nextShots, subtitles: nextSubs }, true);
    setSelectedItemId('S1');
    setActiveTab('shot');
    setNotice({
      tone: 'info',
      text: `已将脚本拆解为 ${nextShots.length} 张分镜卡片并同步「3. 旁白字幕」，未产生任何视频费用。`,
    });
  }

  function requestShot(shot: VideoStudioShotView) {
    if (busyMessage || unknown) return;
    setAuthorizeBatch(false);
    if (remaining) void executeGenerateShot(shot, false);
    else setConfirmShot(shot);
  }

  async function revoke() {
    if (!project || !ports.revokeVideoAuthorization) return;
    try {
      await ports.revokeVideoAuthorization({ threadId: project.id });
      await refreshOperations();
      setNotice({ tone: 'info', text: '已撤销连续授权，下次生成镜头时将重新确认。' });
    } catch {
      setNotice({ tone: 'danger', text: '撤销失败，请重试。' });
    }
  }

  async function executeGenerateShot(shot: VideoStudioShotView, confirmed: boolean) {
    if (!project || !ports.studioGenerateShot) return;
    const shotModel =
      (shot.modelId ? availableVideoModels.find((m) => m.id === shot.modelId) : undefined) ??
      activeVideoModel;
    setConfirmShot(null);
    setBusyMessage(`正在提交镜头 ${shot.id} 到云端 ${shotModel?.name ?? 'Seedance'}…`);
    setNotice(null);
    try {
      const op = await ports.studioGenerateShot({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        shotId: shot.id,
        prompt: shot.prompt,
        resolution: shot.resolution,
        aspectRatio: project.aspectRatio,
        durationSec: shot.durationSec,
        generateAudio: shot.generateAudio,
        referenceImageRefs: shot.referenceImageRefs,
        confirmed,
        authorization: !confirmed ? 'reuse' : authorizeBatch ? 'batch' : undefined,
        model: shotModel?.id ?? settings?.model,
        baseUrl: shotModel?.baseUrl ?? settings?.baseUrl,
      });
      if (!op) {
        await refreshOperations();
        setConfirmShot(shot);
        return;
      }
      updateShot(shot.id, { operationId: op.id });
      await refreshOperations();
      setNotice({
        tone: 'info',
        text:
          op.status === 'completed'
            ? `镜头 ${shot.id} 已生成并落盘，可直接参与 ¥0 本机合成。`
            : `镜头 ${shot.id} 状态：${OP_STATUS_LABEL[op.status] ?? op.status}。`,
      });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '调用视频模型失败。',
      });
    } finally {
      setBusyMessage('');
    }
  }

  async function executeSynthesizeVoiceover() {
    if (!project || !ports.studioSynthesizeVoiceover) return;
    setConfirmTts(false);
    setBusyMessage('正在合成商业中文旁白并精准对齐字幕…');
    setNotice(null);
    try {
      const segments = project.subtitles.map((c) => c.text.trim()).filter(Boolean);
      const res = await ports.studioSynthesizeVoiceover({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        ...(segments.length > 0 ? { segments } : { script: project.scriptText }),
        voice: project.ttsVoice,
        speed: project.ttsSpeed,
        confirmed: true,
      });
      persistProject(
        { ...project, voiceoverRef: res.voiceoverRef, subtitles: res.subtitles },
        true,
      );
      setNotice({
        tone: 'info',
        text: `商业旁白 v${res.version} 已生成（${res.segmentCount} 句 · ${res.totalDurationSec.toFixed(1)}s），字幕已毫秒对齐。`,
      });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '合成商业旁白失败。',
      });
    } finally {
      setBusyMessage('');
    }
  }

  async function handleSaveBrandVi(thenCompose = false) {
    if (!brandVi || !ports.saveVideoBrandVi) return;
    setBusyMessage('正在保存企业品牌 VI…');
    try {
      const saved = await ports.saveVideoBrandVi({
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        brandName: brandVi.brandName,
        slogan: brandVi.slogan,
        ctaText: brandVi.ctaText,
        logoPath: brandVi.logoPath,
        qrImagePath: brandVi.qrImagePath,
        bgColor: brandVi.bgColor,
        accentColor: brandVi.accentColor,
        textColor: brandVi.textColor,
      });
      setBrandVi(saved);
      setNotice({ tone: 'info', text: '企业品牌 VI 已保存到工作区 .evowork/brand-vi.json。' });
      if (thenCompose) {
        await handleComposeLocal(saved);
      }
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '保存品牌 VI 失败。',
      });
    } finally {
      setBusyMessage('');
    }
  }

  async function handleComposeLocal(overrideBrand?: VideoBrandViView) {
    if (!project || !ports.studioComposeLocal) return;
    const clipRefs = project.shots
      .filter((s) => s.included)
      .map((s) => {
        const op = opByShot.get(s.id);
        return op?.status === 'completed' ? op.id : null;
      })
      .filter((id): id is string => Boolean(id));
    if (clipRefs.length === 0) {
      setNotice({
        tone: 'danger',
        text: '请先生成并勾选至少 1 个已完成的镜头，再执行本机 FFmpeg 合成。',
      });
      return;
    }
    const vi = overrideBrand ?? brandVi;
    setBusyMessage('本机随包 FFmpeg 正在拼接合成与压制字幕（¥0）…');
    setNotice(null);
    try {
      const op = await ports.studioComposeLocal({
        studioId: project.id,
        ...(effectiveWorkspace ? { workspacePath: effectiveWorkspace } : {}),
        clipRefs,
        aspectRatio: project.aspectRatio,
        resolution: project.resolution,
        title: `${project.title} (${project.aspectRatio})`,
        subtitles: project.subtitles,
        ...(project.voiceoverRef ? { voiceoverRef: project.voiceoverRef } : {}),
        ...(project.bgmPath ? { bgmPath: project.bgmPath } : {}),
        bgmDucking: project.bgmDucking,
        ...(project.watermarkEnabled && vi?.logoPath ? { watermarkLogoPath: vi.logoPath } : {}),
        ...(vi && (vi.brandName || vi.slogan || vi.ctaText || vi.logoPath)
          ? {
              outro: {
                enabled: true,
                brandName: vi.brandName || undefined,
                slogan: vi.slogan || undefined,
                ctaText: vi.ctaText || undefined,
                logoPath: vi.logoPath || undefined,
                qrImagePath: vi.qrImagePath || undefined,
                bgColor: vi.bgColor || undefined,
                accentColor: vi.accentColor || undefined,
                textColor: vi.textColor || undefined,
              },
            }
          : {}),
      });
      await refreshOperations();
      setNotice({
        tone: 'info',
        text:
          op.status === 'completed'
            ? `本机合成完成（${op.shotId ?? '新版'} · ${op.aspectRatio} · 云端费用 ¥0）。`
            : `本地合成失败：${op.errorCode ?? '请检查 FFmpeg 状态'}`,
      });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : '本机合成失败。',
      });
    } finally {
      setBusyMessage('');
    }
  }

  if (!project) {
    return (
      <section className="ew-vstudio" aria-label="视频工作室">
        <p className="ew-settings-note" role="status">
          正在准备视频工作室…
        </p>
      </section>
    );
  }

  const scriptChars = project.scriptText.replace(/\s+/g, '').length;
  const estSpeechSec = Math.max(1, Math.round((scriptChars * 0.21) / (project.ttsSpeed || 1)));
  const isOutroSelected = selectedItemId === 'OUTRO';
  const stageSubtitle = (() => {
    if (isOutroSelected || !selectedShot) return '';
    const idx = project.shots.findIndex((s) => s.id === selectedShot.id);
    return project.subtitles[idx]?.text ?? project.subtitles[0]?.text ?? '';
  })();

  return (
    <section className="ew-vstudio" aria-label="视频工作室">
      {/* 顶部多项目切换与操作栏 */}
      <header className="ew-vstudio-topbar">
        <div className="ew-vstudio-projects">
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              className="ew-vstudio-project-tab"
              disabled={Boolean(busyMessage)}
              data-active={p.id === project.id ? 'true' : 'false'}
              onClick={() => {
                setActiveId(p.id);
                setSelectedItemId(p.shots[0]?.id ?? 'OUTRO');
                setOptResult(null);
              }}
            >
              {p.title}
            </button>
          ))}
          <PillButton disabled={Boolean(busyMessage)} onClick={() => void handleCreateProject()}>
            新建广告视频
          </PillButton>
        </div>
        <div className="ew-vstudio-top-actions">
          {availableVideoModels.length > 1 ? (
            <InlineSelect
              ariaLabel="视频生成模型"
              value={activeVideoModel?.id ?? ''}
              placeholder="选择视频模型"
              options={availableVideoModels.map((m) => ({
                id: m.id,
                label: m.hasKey ? m.name : `${m.name}（未配密钥）`,
              }))}
              disabled={Boolean(busyMessage)}
              onChange={(modelId) => persistProject({ ...project, modelId }, true)}
            />
          ) : null}
          <div className="ew-vstudio-segmented" role="group" aria-label="输出画幅">
            {(['16:9', '9:16'] as const).map((r) => (
              <button
                key={r}
                type="button"
                className="ew-vstudio-seg-btn"
                data-active={project.aspectRatio === r ? 'true' : 'false'}
                onClick={() => persistProject({ ...project, aspectRatio: r }, true)}
              >
                {r === '16:9' ? '16:9 横版' : '9:16 竖版'}
              </button>
            ))}
          </div>
          {onOpenSettings ? <PillButton onClick={onOpenSettings}>视频与配音设置</PillButton> : null}
          <PillButton
            variant="accent"
            disabled={Boolean(busyMessage)}
            onClick={() => void handleComposeLocal()}
          >
            一键本地合成 {project.aspectRatio}（¥0）
          </PillButton>
        </div>
      </header>

      {remaining ? (
        <Banner
          tone="info"
          action={<PillButton onClick={() => void revoke()}>撤销连续授权</PillButton>}
        >
          本项目连续授权剩余 {remaining} 次
        </Banner>
      ) : null}
      {unknown ? (
        <Banner
          tone="warning"
          action={
            <PillButton
              onClick={() =>
                void ports
                  .acknowledgeVideoOutcome?.({ operationId: unknown.id })
                  .then(refreshOperations)
                  .catch(() => setNotice({ tone: 'danger', text: '确认失败，请重试。' }))
              }
            >
              确认可能重复计费
            </PillButton>
          }
        >
          镜头 {unknown.shotId} 的结果未知，可能已计费。确认风险后才可生成新镜头。
        </Banner>
      ) : null}
      {/* 状态提示 */}
      {busyMessage ? (
        <Banner tone="info">{busyMessage}</Banner>
      ) : notice ? (
        <Banner tone={notice.tone === 'danger' ? 'danger' : 'info'}>{notice.text}</Banner>
      ) : null}
      {settings && (!settings.enabled || !(activeVideoModel?.hasKey ?? settings.hasKey)) ? (
        <Banner
          tone="warning"
          action={
            onOpenSettings ? <PillButton onClick={onOpenSettings}>前往配置</PillButton> : undefined
          }
        >
          云端视频生成（Seedance）尚未启用或缺少火山方舟密钥；你仍可先编写脚本、AI
          优化并拆镜，生成镜头前再启用。
        </Banner>
      ) : null}

      {/* 主两栏工作区：左（大舞台 + 分镜画布 + 版本记录） · 右（4步检视器） */}
      <div className="ew-vstudio-body">
        <div className="ew-vstudio-stage-col">
          {/* 实时预览舞台 */}
          <div className="ew-vstudio-card">
            <div className="ew-vstudio-card-head">
              <div>
                <strong>实时预览舞台</strong>
                <span className="ew-vstudio-meta">
                  {isOutroSelected
                    ? `品牌尾板 · ${project.aspectRatio}`
                    : `${selectedShot?.id ?? 'S1'} ${selectedShot?.title ?? ''} · ${project.aspectRatio} · ${project.resolution}`}
                </span>
              </div>
              <span className="ew-vstudio-meta">
                FFmpeg：{settings?.ffmpegAvailable ? '随包已就绪（本地合成 ¥0）' : '未检测到'}
              </span>
            </div>

            <div className="ew-vstudio-stage-well">
              <div
                className="ew-vstudio-stage-frame"
                data-ratio={project.aspectRatio}
                aria-label="视频预览画布"
              >
                {previewVideoUrl ? (
                  <video
                    className="ew-vstudio-stage-video"
                    src={previewVideoUrl}
                    poster={previewOp?.posterUrl ?? undefined}
                    controls
                    preload="metadata"
                    playsInline
                  />
                ) : isOutroSelected ? (
                  <div className="ew-vstudio-stage-outro">
                    {brandPreviewUrls.logo ? (
                      <img
                        className="ew-vstudio-outro-logo"
                        src={brandPreviewUrls.logo}
                        alt="品牌 Logo 预览"
                      />
                    ) : null}
                    <strong>{brandVi?.brandName || '企业品牌名称'}</strong>
                    <p>{brandVi?.slogan || '在右侧「4. 品牌尾板」填写 Slogan 与 CTA'}</p>
                    {brandVi?.ctaText ? (
                      <span className="ew-vstudio-outro-cta">{brandVi.ctaText}</span>
                    ) : null}
                    {brandPreviewUrls.qr ? (
                      <img
                        className="ew-vstudio-outro-qr"
                        src={brandPreviewUrls.qr}
                        alt="片尾二维码预览"
                      />
                    ) : null}
                  </div>
                ) : (
                  <div className="ew-vstudio-stage-mock">
                    {selectedShot?.referencePreviewUrls[0] ? (
                      <img
                        className="ew-vstudio-stage-ref-img"
                        src={selectedShot.referencePreviewUrls[0]}
                        alt="镜头参考首帧预览"
                      />
                    ) : null}
                    <strong>
                      {selectedShot?.id} · {selectedShot?.title}
                    </strong>
                    <p>{selectedShot?.prompt}</p>
                    {stageSubtitle ? (
                      <div className="ew-vstudio-stage-sub" data-ratio={project.aspectRatio}>
                        {stageSubtitle}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 横向分镜画布 */}
          <div className="ew-vstudio-card">
            <div className="ew-vstudio-card-head">
              <div>
                <strong>分镜画布（拖拽调整顺序 · 勾选参与合成）</strong>
                <p className="ew-settings-note">
                  无需返回对话框打字，点任意镜头上传参考图或单镜调用 Seedance。
                </p>
              </div>
              <PillButton onClick={addNewShot}>新建镜头</PillButton>
            </div>

            <div className="ew-vstudio-shots-grid">
              {project.shots.map((shot, idx) => {
                const op = opByShot.get(shot.id);
                const statusLabel = op ? (OP_STATUS_LABEL[op.status] ?? op.status) : '草稿';
                const thumbUrl = op?.posterUrl ?? shot.referencePreviewUrls[0] ?? null;
                return (
                  <article
                    key={shot.id}
                    className="ew-vstudio-shot-card"
                    data-selected={selectedItemId === shot.id ? 'true' : 'false'}
                    draggable
                    onDragStart={() => {
                      dragShotId.current = shot.id;
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragShotId.current) reorderShots(dragShotId.current, shot.id);
                      dragShotId.current = null;
                    }}
                    onClick={() => {
                      setSelectedItemId(shot.id);
                      setActiveTab('shot');
                    }}
                  >
                    <div className="ew-vstudio-shot-top">
                      <label className="ew-vstudio-shot-check" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={shot.included}
                          onChange={(e) => updateShot(shot.id, { included: e.target.checked })}
                        />
                        <span>{shot.id}</span>
                      </label>
                      <div className="ew-vstudio-move-btns" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          aria-label={`左移 ${shot.id}`}
                          disabled={idx === 0}
                          onClick={() => reorderShots(shot.id, project.shots[idx - 1]!.id)}
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          aria-label={`右移 ${shot.id}`}
                          disabled={idx === project.shots.length - 1}
                          onClick={() => reorderShots(shot.id, project.shots[idx + 1]!.id)}
                        >
                          →
                        </button>
                      </div>
                    </div>

                    <div className="ew-vstudio-shot-thumb">
                      {thumbUrl ? (
                        <img src={thumbUrl} alt={`${shot.id} 预览`} />
                      ) : (
                        <span>{shot.title}</span>
                      )}
                    </div>

                    <div className="ew-vstudio-shot-foot">
                      <span>
                        {statusLabel} · {shot.durationSec}s
                        {shot.referenceImageRefs.length > 0
                          ? ` · 参考图 ${shot.referenceImageRefs.length}`
                          : ''}
                      </span>
                      <button
                        type="button"
                        className="ew-vstudio-link-btn"
                        disabled={Boolean(busyMessage || unknown)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedItemId(shot.id);
                          setActiveTab('shot');
                          requestShot(shot);
                        }}
                      >
                        {op?.status === 'completed' ? '单镜重做' : '生成本镜'}
                      </button>
                    </div>
                  </article>
                );
              })}

              {/* 固定品牌尾板卡 */}
              <article
                className="ew-vstudio-shot-card"
                data-selected={isOutroSelected ? 'true' : 'false'}
                onClick={() => {
                  setSelectedItemId('OUTRO');
                  setActiveTab('brand');
                }}
              >
                <div className="ew-vstudio-shot-top">
                  <strong>品牌尾板</strong>
                  <span className="ew-vstudio-meta">¥0</span>
                </div>
                <div className="ew-vstudio-shot-thumb">
                  <span>{brandVi?.brandName || '点击配置企业 VI'}</span>
                </div>
                <div className="ew-vstudio-shot-foot">
                  <span>本机渲染 · 零出网</span>
                  <span className="ew-vstudio-link-btn">编辑 VI</span>
                </div>
              </article>
            </div>
          </div>

          {/* 本地成片版本列表 */}
          <div className="ew-vstudio-card">
            <div className="ew-vstudio-card-head">
              <strong>成片版本历史（递增落盘 · 永不覆写旧版）</strong>
              <span className="ew-vstudio-meta">共 {compositions.length} 版</span>
            </div>
            {compositions.length === 0 ? (
              <p className="ew-settings-note">
                尚未本地合成成片；生成镜头后点击右上角「一键本地合成（¥0）」即可输出 MP4。
              </p>
            ) : (
              <div className="ew-vstudio-history">
                {compositions.map((c) => (
                  <div key={c.id} className="ew-vstudio-history-row">
                    <span>
                      <strong>render_{c.shotId ?? 'v1'}.mp4</strong> · {c.aspectRatio} ·{' '}
                      {c.resolution} · {OP_STATUS_LABEL[c.status] ?? c.status}
                    </span>
                    {c.artifactId && onOpenArtifact ? (
                      <PillButton onClick={() => onOpenArtifact(c.artifactId!)}>
                        打开播放
                      </PillButton>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 右侧 4 步检视器 */}
        <aside className="ew-vstudio-inspector">
          <div className="ew-vstudio-tabs" role="tablist" aria-label="视频制片步骤">
            {(
              [
                ['script', '1. 脚本'],
                ['shot', '2. 镜头'],
                ['voice', '3. 旁白字幕'],
                ['brand', '4. 品牌尾板'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                className="ew-vstudio-tab"
                data-active={activeTab === id ? 'true' : 'false'}
                onClick={() => setActiveTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Tab 1: 脚本 + AI 优化脚本 + 一键拆镜 */}
          {activeTab === 'script' ? (
            <div className="ew-vstudio-panel">
              <label className="ew-field">
                <span>广告项目名称</span>
                <input
                  aria-label="广告项目名称"
                  value={project.title}
                  onChange={(e) => persistProject({ ...project, title: e.target.value })}
                />
              </label>

              <div className="ew-vstudio-grid-2">
                <label className="ew-field">
                  <span>广告风格</span>
                  <select
                    aria-label="广告风格"
                    value={project.scriptStyle}
                    onChange={(e) =>
                      persistProject({
                        ...project,
                        scriptStyle: e.target.value as VideoStudioProjectView['scriptStyle'],
                      })
                    }
                  >
                    <option value="hook">电商种草 · 黄金3秒</option>
                    <option value="tech">新品发布 · 科技感</option>
                    <option value="b2b">B2B 痛点反转</option>
                  </select>
                </label>
                <label className="ew-field">
                  <span>目标时长</span>
                  <select
                    aria-label="目标时长"
                    value={String(project.targetDurationSec)}
                    onChange={(e) =>
                      persistProject({ ...project, targetDurationSec: Number(e.target.value) })
                    }
                  >
                    <option value="15">15 秒（3 镜）</option>
                    <option value="20">20 秒（4 镜）</option>
                  </select>
                </label>
              </div>

              <label className="ew-field">
                <span>
                  完整广告脚本（{scriptChars} 字 · 约 {estSpeechSec} 秒口播）
                </span>
                <textarea
                  aria-label="完整广告脚本"
                  rows={6}
                  value={project.scriptText}
                  onChange={(e) => persistProject({ ...project, scriptText: e.target.value })}
                  placeholder="直接输入或粘贴产品卖点与广告口播文案，每行一句…"
                />
              </label>

              <div className="ew-vstudio-subbox">
                <div className="ew-vstudio-card-head">
                  <strong>AI 优化脚本（仅调对话模型，零视频费）</strong>
                  {previousScript ? (
                    <button
                      type="button"
                      className="ew-vstudio-link-btn"
                      onClick={() => {
                        persistProject({ ...project, scriptText: previousScript }, true);
                        setPreviousScript(null);
                      }}
                    >
                      撤回上一版
                    </button>
                  ) : null}
                </div>
                <div className="ew-vstudio-chips">
                  {(
                    [
                      ['hook', '强化前3秒钩子'],
                      ['concise', '精简控时'],
                      ['spoken', '更口语化适合配音'],
                      ['cta', '强化转化与价格'],
                    ] as const
                  ).map(([goal, label]) => (
                    <button
                      key={goal}
                      type="button"
                      className="ew-vstudio-chip"
                      data-active={optGoal === goal ? 'true' : 'false'}
                      onClick={() => setOptGoal(goal)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  aria-label="脚本优化补充要求"
                  value={optCustomNote}
                  onChange={(e) => setOptCustomNote(e.target.value)}
                  placeholder="可选补充要求，例如：面向企业采购负责人、突出免费试用…"
                />
                <PillButton
                  disabled={Boolean(busyMessage) || !project.scriptText.trim()}
                  onClick={() => void handleOptimizeScript()}
                >
                  AI 优化当前脚本
                </PillButton>
              </div>

              {optResult ? (
                <div className="ew-vstudio-diff-box">
                  <div className="ew-vstudio-card-head">
                    <strong>AI 优化建议 · {optResult.badge}</strong>
                    <span className="ew-vstudio-meta">{optResult.modelUsed}</span>
                  </div>
                  <pre className="ew-vstudio-diff-text">{optResult.optimizedScript}</pre>
                  <ul className="ew-vstudio-diff-notes">
                    {optResult.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                  <div className="ew-vstudio-actions-row">
                    <PillButton
                      variant="accent"
                      onClick={() => {
                        setPreviousScript(project.scriptText);
                        persistProject({ ...project, scriptText: optResult.optimizedScript }, true);
                        setOptResult(null);
                      }}
                    >
                      采纳优化版
                    </PillButton>
                    <PillButton onClick={() => setOptResult(null)}>放弃</PillButton>
                  </div>
                </div>
              ) : null}

              <PillButton variant="accent" onClick={handleBreakdownScript}>
                一键拆解到分镜画布并同步字幕
              </PillButton>
            </div>
          ) : null}

          {/* Tab 2: 单镜编辑、本地参考图上传与直调 Seedance */}
          {activeTab === 'shot' && selectedShot ? (
            <div className="ew-vstudio-panel">
              <div className="ew-vstudio-card-head">
                <strong>镜头 {selectedShot.id}</strong>
                <span className="ew-vstudio-meta">
                  {opByShot.get(selectedShot.id)
                    ? OP_STATUS_LABEL[opByShot.get(selectedShot.id)!.status]
                    : '草稿未生成'}
                </span>
              </div>

              <label className="ew-field">
                <span>镜头标题</span>
                <input
                  aria-label="镜头标题"
                  value={selectedShot.title}
                  onChange={(e) => updateShot(selectedShot.id, { title: e.target.value })}
                />
              </label>

              <label className="ew-field">
                <span>画面运镜提示词（传给 Seedance）</span>
                <textarea
                  aria-label="画面运镜提示词"
                  rows={4}
                  value={selectedShot.prompt}
                  onChange={(e) => updateShot(selectedShot.id, { prompt: e.target.value })}
                />
              </label>

              {/* 本地参考图上传（最多 4 张，用于 Seedance I2V 防变形） */}
              <div className="ew-vstudio-subbox">
                <div className="ew-vstudio-card-head">
                  <strong>参考首帧 / 产品图（{selectedShot.referenceImageRefs.length} / 4）</strong>
                  <label className="ew-vstudio-upload-btn">
                    上传本地图片
                    <input
                      type="file"
                      aria-label="上传镜头参考图片"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadShotImage(file, selectedShot);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <p className="ew-settings-note">
                  可用产品实拍图生成视频。仅在授权范围内上传，新增参考图需另行确认。
                </p>
                {selectedShot.referenceImageNames.length > 0 ? (
                  <div className="ew-vstudio-ref-list">
                    {selectedShot.referenceImageNames.map((name, i) => (
                      <div key={`${name}-${i}`} className="ew-vstudio-ref-item">
                        {selectedShot.referencePreviewUrls[i] ? (
                          <img src={selectedShot.referencePreviewUrls[i]} alt={name} />
                        ) : null}
                        <span>{name}</span>
                        <button
                          type="button"
                          aria-label={`移除参考图 ${name}`}
                          onClick={() =>
                            updateShot(selectedShot.id, {
                              referenceImageRefs: selectedShot.referenceImageRefs.filter(
                                (_, idx) => idx !== i,
                              ),
                              referenceImageNames: selectedShot.referenceImageNames.filter(
                                (_, idx) => idx !== i,
                              ),
                              referencePreviewUrls: selectedShot.referencePreviewUrls.filter(
                                (_, idx) => idx !== i,
                              ),
                            })
                          }
                        >
                          移除
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="ew-vstudio-grid-2">
                <label className="ew-field">
                  <span>分辨率</span>
                  <select
                    aria-label="镜头分辨率"
                    value={selectedShot.resolution}
                    onChange={(e) =>
                      updateShot(selectedShot.id, {
                        resolution: e.target.value as VideoStudioShotView['resolution'],
                      })
                    }
                  >
                    <option value="720p">720p</option>
                    <option value="1080p">1080p</option>
                  </select>
                </label>
                <label className="ew-field">
                  <span>镜头时长</span>
                  <select
                    aria-label="镜头时长"
                    value={String(selectedShot.durationSec)}
                    onChange={(e) =>
                      updateShot(selectedShot.id, { durationSec: Number(e.target.value) })
                    }
                  >
                    <option value="4">4 秒</option>
                    <option value="5">5 秒</option>
                    <option value="8">8 秒</option>
                    <option value="10">10 秒</option>
                  </select>
                </label>
              </div>

              <label className="ew-vstudio-toggle-row">
                <span>开启 Seedance 原生环境音效</span>
                <input
                  type="checkbox"
                  checked={selectedShot.generateAudio}
                  onChange={(e) => updateShot(selectedShot.id, { generateAudio: e.target.checked })}
                />
              </label>

              <PillButton
                variant="accent"
                disabled={Boolean(busyMessage || unknown) || !selectedShot.prompt.trim()}
                onClick={() => requestShot(selectedShot)}
              >
                调用 Seedance 生成 / 重做本镜
              </PillButton>
            </div>
          ) : null}

          {/* Tab 3: 商业旁白 TTS + 字幕编辑 + BGM 上传与自动闪避 */}
          {activeTab === 'voice' ? (
            <div className="ew-vstudio-panel">
              <div className="ew-vstudio-grid-2">
                <label className="ew-field">
                  <span>商业播音音色</span>
                  <select
                    aria-label="商业播音音色"
                    value={project.ttsVoice}
                    onChange={(e) => persistProject({ ...project, ttsVoice: e.target.value })}
                  >
                    {(
                      settings?.ttsVoices ?? [
                        {
                          id: 'zh_female_shuangkuaisisi_moon_bigtts',
                          name: '爽快思思（活力电商女声）',
                          provider: 'volcengine',
                        },
                      ]
                    ).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ew-field">
                  <span>语速（{project.ttsSpeed.toFixed(2)}x）</span>
                  <input
                    type="range"
                    aria-label="配音语速"
                    min="0.8"
                    max="1.3"
                    step="0.05"
                    value={project.ttsSpeed}
                    onChange={(e) =>
                      persistProject({ ...project, ttsSpeed: Number(e.target.value) })
                    }
                  />
                </label>
              </div>

              <div className="ew-vstudio-subbox">
                <div className="ew-vstudio-card-head">
                  <strong>背景音乐（BGM，仅本机混音）</strong>
                  <label className="ew-vstudio-upload-btn">
                    上传音频
                    <input
                      type="file"
                      aria-label="上传背景音乐"
                      accept=".mp3,.m4a,.wav,.aac,audio/*"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadBgm(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <p className="ew-settings-note">
                  {project.bgmName ? `已选择：${project.bgmName}` : '未选择 BGM（可选）'}
                </p>
                <label className="ew-vstudio-toggle-row">
                  <span>BGM 侧链自动闪避（旁白响起自动压低）</span>
                  <input
                    type="checkbox"
                    checked={project.bgmDucking}
                    onChange={(e) => persistProject({ ...project, bgmDucking: e.target.checked })}
                  />
                </label>
              </div>

              <div className="ew-vstudio-cue-list">
                {project.subtitles.map((cue, idx) => (
                  <div key={idx} className="ew-vstudio-cue-row">
                    <span className="ew-vstudio-meta">
                      第 {idx + 1} 句 · {cue.startSec.toFixed(2)}s → {cue.endSec.toFixed(2)}s
                    </span>
                    <input
                      aria-label={`字幕第 ${idx + 1} 句`}
                      value={cue.text}
                      onChange={(e) => {
                        const next = project.subtitles.map((c, i) =>
                          i === idx ? { ...c, text: e.target.value } : c,
                        );
                        persistProject({ ...project, subtitles: next });
                      }}
                    />
                  </div>
                ))}
              </div>

              <PillButton
                variant="accent"
                disabled={Boolean(busyMessage)}
                onClick={() => setConfirmTts(true)}
              >
                生成商业旁白并毫秒对齐字幕（TTS）
              </PillButton>
            </div>
          ) : null}

          {/* Tab 4: 企业品牌尾板 VI + Logo/二维码本地上传 */}
          {activeTab === 'brand' ? (
            <div className="ew-vstudio-panel">
              <p className="ew-settings-note">
                保存至工作区 .evowork/brand-vi.json，仅本机 FFmpeg 合成使用，永不上传云端。
              </p>

              <label className="ew-field">
                <span>公司 / 品牌名称</span>
                <input
                  aria-label="工作室品牌名称"
                  value={brandVi?.brandName ?? ''}
                  onChange={(e) =>
                    setBrandVi((prev) => ({
                      workspacePath: prev?.workspacePath ?? effectiveWorkspace,
                      brandName: e.target.value,
                      slogan: prev?.slogan ?? '',
                      ctaText: prev?.ctaText ?? '',
                      logoPath: prev?.logoPath ?? '',
                      qrImagePath: prev?.qrImagePath ?? '',
                      bgColor: prev?.bgColor ?? '',
                      accentColor: prev?.accentColor ?? '',
                      textColor: prev?.textColor ?? '',
                    }))
                  }
                />
              </label>

              <label className="ew-field">
                <span>核心宣传语（Slogan）</span>
                <input
                  aria-label="工作室品牌宣传语"
                  value={brandVi?.slogan ?? ''}
                  onChange={(e) =>
                    setBrandVi((prev) => ({
                      workspacePath: prev?.workspacePath ?? effectiveWorkspace,
                      brandName: prev?.brandName ?? '',
                      slogan: e.target.value,
                      ctaText: prev?.ctaText ?? '',
                      logoPath: prev?.logoPath ?? '',
                      qrImagePath: prev?.qrImagePath ?? '',
                      bgColor: prev?.bgColor ?? '',
                      accentColor: prev?.accentColor ?? '',
                      textColor: prev?.textColor ?? '',
                    }))
                  }
                />
              </label>

              <label className="ew-field">
                <span>片尾价格 / 行动引导（CTA）</span>
                <input
                  aria-label="工作室片尾 CTA"
                  value={brandVi?.ctaText ?? ''}
                  onChange={(e) =>
                    setBrandVi((prev) => ({
                      workspacePath: prev?.workspacePath ?? effectiveWorkspace,
                      brandName: prev?.brandName ?? '',
                      slogan: prev?.slogan ?? '',
                      ctaText: e.target.value,
                      logoPath: prev?.logoPath ?? '',
                      qrImagePath: prev?.qrImagePath ?? '',
                      bgColor: prev?.bgColor ?? '',
                      accentColor: prev?.accentColor ?? '',
                      textColor: prev?.textColor ?? '',
                    }))
                  }
                />
              </label>

              <div className="ew-vstudio-subbox">
                <div className="ew-vstudio-card-head">
                  <strong>品牌 Logo（正片水印 + 片尾展示）</strong>
                  <label className="ew-vstudio-upload-btn">
                    上传 Logo
                    <input
                      type="file"
                      aria-label="上传品牌 Logo 图片"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadBrandImage(file, 'logo');
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <p className="ew-settings-note">{brandVi?.logoPath || '未上传 Logo'}</p>

                <div className="ew-vstudio-card-head">
                  <strong>片尾二维码（扫码转化）</strong>
                  <label className="ew-vstudio-upload-btn">
                    上传二维码
                    <input
                      type="file"
                      aria-label="上传片尾二维码图片"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadBrandImage(file, 'qr');
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <p className="ew-settings-note">{brandVi?.qrImagePath || '未上传二维码'}</p>
              </div>

              <label className="ew-vstudio-toggle-row">
                <span>正片右上角叠加品牌水印（尾板自动隐藏防重复）</span>
                <input
                  type="checkbox"
                  checked={project.watermarkEnabled}
                  onChange={(e) =>
                    persistProject({ ...project, watermarkEnabled: e.target.checked })
                  }
                />
              </label>

              <div className="ew-vstudio-actions-row">
                <PillButton
                  disabled={Boolean(busyMessage)}
                  onClick={() => void handleSaveBrandVi(false)}
                >
                  仅保存品牌 VI
                </PillButton>
                <PillButton
                  variant="accent"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void handleSaveBrandVi(true)}
                >
                  保存并 ¥0 重渲
                </PillButton>
              </div>
            </div>
          ) : null}
        </aside>
      </div>

      {/* Seedance 镜头授权 */}
      {confirmShot
        ? (() => {
            const confirmModel =
              (confirmShot.modelId
                ? availableVideoModels.find((m) => m.id === confirmShot.modelId)
                : undefined) ?? activeVideoModel;
            return (
              <Dialog
                title={`确认调用云端视频模型生成镜头 ${confirmShot.id}？`}
                confirmLabel={authorizeBatch ? '确认连续授权并生成' : '确认本次上传与费用'}
                onCancel={() => setConfirmShot(null)}
                onConfirm={() => void executeGenerateShot(confirmShot, true)}
              >
                <p>
                  {remaining === 0
                    ? '本项目的连续授权次数已用完。'
                    : remaining
                      ? '本次镜头超出原授权范围。'
                      : ''}
                  模型：
                  {confirmModel?.name ??
                    confirmModel?.id ??
                    settings?.model ??
                    'doubao-seedance-2-5-260628'}{' '}
                  · 规格：{confirmShot.resolution} · {project.aspectRatio} ·{' '}
                  {confirmShot.durationSec}s · {confirmShot.generateAudio ? '含原生音效' : '无声'}
                </p>
                <p>
                  本次上传镜头提示词
                  {confirmShot.referenceImageNames.length > 0
                    ? ` 与已选参考图（${confirmShot.referenceImageNames.join('、')}）`
                    : '（无参考图）'}
                  ；未选中的工作区文档、品牌 VI 与其他文件绝不上传。
                </p>
                <p>服务地址：{confirmModel?.baseUrl ?? settings?.baseUrl}</p>
                <p>服务商按规格与时长计费，金额未知。每次提交均计次，结果未知不会自动重发。</p>
                <label className="ew-vstudio-toggle-row">
                  <span>本项目连续授权 10 次（含本次）</span>
                  <input
                    type="checkbox"
                    checked={authorizeBatch}
                    onChange={(e) => setAuthorizeBatch(e.target.checked)}
                  />
                </label>
                <p>
                  连续授权允许发送后续提示词并复用已选参考图。提高分辨率、延长时长、从无声改为有声或新增参考图需另行确认。可随时撤销，退出应用后失效。
                  {remaining ? '单次确认占用一次，连续授权将替换原授权。' : ''}
                </p>
              </Dialog>
            );
          })()
        : null}

      {/* K6 逐次费用确认弹窗：商业旁白 TTS */}
      {confirmTts ? (
        <Dialog
          title="确认调用商业旁白配音（TTS）？"
          confirmLabel="确认配音并对齐字幕"
          onCancel={() => setConfirmTts(false)}
          onConfirm={() => void executeSynthesizeVoiceover()}
        >
          <p>
            音色：{project.ttsVoice} · 共 {project.subtitles.length} 句（约 {scriptChars} 字）· 语速{' '}
            {project.ttsSpeed.toFixed(2)}x。
          </p>
          <p>
            仅本次待播报台词出网，不上传本地文档或视频片段；生成后自动毫秒对齐字幕，不动已有视频镜头。
          </p>
        </Dialog>
      ) : null}
    </section>
  );
}
