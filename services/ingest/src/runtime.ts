/**
 * 三档解析运行时的分发（08 §4，R10 的落点）。
 *
 * 办公运行时在构建时安装好并随主程序分发，用户直接使用随包解释器；OCR 仍独立。
 * 解析与生成共用同一份档位、路径和提示文案。
 *
 * 落法是：这里与 `plugins/skills/_shared/evowork_skill.py` 的 `RUNTIME_TIERS` 是同一份数据，
 * 由 `test/runtime.test.ts` 逐字段比对 —— 两边分叉会直接变红。
 * 不共用一个文件是因为一边是 TS 一边是 Python，而这条约束值得用测试而不是靠自觉来守。
 */

export type RuntimeTier = 'base' | 'office' | 'ocr';

export interface TierSpec {
  readonly label: string;
  /** 用户看到的体积说明 */
  readonly size: string;
  readonly note: string;
  /** 判定这一档是否可用的探针（python 模块名；base 档为空） */
  readonly probeModules: readonly string[];
}

export const RUNTIME_TIERS: Readonly<Record<RuntimeTier, TierSpec>> = Object.freeze({
  base: {
    label: '基础组件',
    size: '0MB',
    note: '随主程序，无需下载',
    probeModules: [],
  },
  office: {
    label: '办公扩展',
    size: '随应用提供，无需下载',
    note: 'Word / Excel / PPT / PDF 文本层',
    probeModules: ['docx', 'openpyxl', 'pptx', 'pdfplumber', 'matplotlib'],
  },
  ocr: {
    label: 'OCR 扩展',
    size: '约 23MB',
    note: '扫描件与图片文字识别（PDF 另需办公扩展）',
    probeModules: [],
  },
});

/**
 * 统一文案（08 §4）。**生成与解析共用这一句** ——
 * 一处说"解析组件"、一处说"生成组件"会让用户以为要装两个东西。
 */
export function runtimeMissingMessage(tier: RuntimeTier, what: string): string {
  const spec = RUNTIME_TIERS[tier];
  return `需要安装本地${spec.label}（${spec.size}）才能${what}。安装后重试即可。`;
}

// 只展示预定义提示。子进程的 stderr 可能含本机路径或文件内容。
export function unparsedMessage(hasParser: boolean, reason?: string): string {
  if (!hasParser) return '这个版本还不能解析这种文件的内容。';
  switch (reason) {
    case 'EMPTY':
      return '没有可提取的内容，请确认文件是否为空或只有图片。';
    case 'ENCRYPTED':
      return '文件受密码保护，请用原应用另存为未加密的副本后重试。';
    case 'DAMAGED':
      return '无法读取文件结构，文件可能损坏或格式与扩展名不符。请重新另存后重试。';
    case 'UNSUPPORTED':
      return '暂不支持这种文件格式，请用原应用另存为新版格式后重试。';
    case 'TIMEOUT':
      return '本地解析超时，请拆分文件后重试。';
    case 'LIMIT':
      return '文件内容超过本地解析上限，请拆分文件后重试。';
    case 'RUNTIME_MISSING':
      return '本地办公组件不完整，请更新或修复办公组件后重试。';
    default:
      return '未能解析文件内容，请重试或选择「以原始文件引用」。';
  }
}

/** 可解析的输入类型。`code` 与 `image` 不进解析器（08 §3.3 的最后两行）。 */
export type InputKind =
  | 'txt'
  | 'md'
  | 'csv'
  | 'tsv'
  | 'json'
  | 'zip'
  | 'pdf'
  | 'pdf-scanned'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'rtf'
  | 'image'
  | 'code'
  | 'unknown';

/**
 * 每种输入需要哪一档运行时。
 *
 * `image` 与 `code` 是 `base` 而不是"不需要"：它们**走的是不解析这条路**
 * （直接 `LocalImage` / `Mention`），而那条路本来就不需要任何扩展。
 */
export const TIER_OF: Readonly<Record<InputKind, RuntimeTier>> = Object.freeze({
  txt: 'base',
  md: 'base',
  csv: 'base',
  tsv: 'base',
  json: 'base',
  zip: 'base',
  image: 'base',
  code: 'base',
  unknown: 'base',
  pdf: 'office',
  docx: 'office',
  xlsx: 'office',
  pptx: 'office',
  rtf: 'office',
  'pdf-scanned': 'ocr',
});

/**
 * 办公扩展装在**它自己的目录**里（`~/.evowork/runtime/office`），不污染系统 python。
 *
 * 这样三件事同时成立：卸载扩展 = 删一个目录；系统 python 升级不会带走它；
 * 而"装没装"这个判断就是"那个目录里的解释器能不能 import 那些模块"，没有歧义。
 * 企业离线部署把它装在别处时用 `EVOWORK_OFFICE_PYTHON` 覆盖。
 *
 * 与 `plugins/skills/_shared/evowork_skill.py` 的 `office_python()` 是同一套路径约定，
 * 由 `test/runtime.test.ts` 比对 —— 两边分叉的表现是"解析说装了、生成说没装"。
 */
import { join } from 'node:path';

export const OFFICE_RUNTIME_DIR = '.evowork/runtime/office';

/**
 * 中文字体放在扩展里的哪儿（`plugins/skills/charts` 会去扫它）。
 *
 * 字体是**扩展的一部分**，不是"希望系统里刚好有一款"。在此之前 charts 的提示写着
 * "请安装办公扩展（它带中文字体）"而扩展里一个字体都没有 —— macOS/Windows 靠系统字体
 * 侥幸能过，裸 Linux 与精简 Windows 镜像上那句话指的路修不好问题。
 */
export const OFFICE_FONTS_SUBDIR = 'fonts';

export function officeFontsPath(home: string): string {
  return join(home, OFFICE_RUNTIME_DIR, OFFICE_FONTS_SUBDIR);
}

/**
 * 解释器的候选路径，**按优先级**。
 *
 * 四个候选对应两种来源，缺一不可：
 *
 *   · `bin/python` / `Scripts/python.exe` —— venv 布局。企业用 `uv venv` 自建的环境，
 *     以及 2026-09-06 之前文档里教的那种装法；
 *   · `bin/python3` / `python.exe`（在根上）—— python-build-standalone 的 `install_only`
 *     布局，也就是内置安装器装出来的那种。**windows 上它就在根目录**，
 *     `Scripts/` 里放的是 pip.exe 之类，不是解释器。
 *
 * 只认前一种的话，内置安装器装完之后探针会说"没装" —— 装了却用不了是最难查的一类故障。
 * 与 `plugins/skills/_shared/evowork_skill.py` 的 `office_python()` 是同一份约定，
 * 由 `test/runtime.test.ts` 逐条比对。
 */
export function officeInterpreterPaths(home: string, runtimeRoot?: string): readonly string[] {
  const root = runtimeRoot ?? join(home, OFFICE_RUNTIME_DIR);
  return [
    join(root, 'bin', 'python'),
    join(root, 'bin', 'python3'),
    join(root, 'Scripts', 'python.exe'),
    join(root, 'python.exe'),
  ];
}

export interface RuntimeProbe {
  /** 某个 python 模块在不在。注入以便测试 */
  hasModule(name: string): boolean;
  /** Verified native engine, decoder and language data; Python wrappers are insufficient. */
  hasOcrRuntime?(): boolean;
}

export interface TierStatus {
  readonly tier: RuntimeTier;
  readonly installed: boolean;
  /** 缺哪些模块。**逐个列出来**，因为"装了一半"是真实会发生的状态 */
  readonly missing: readonly string[];
}

export function probeTiers(probe: RuntimeProbe): readonly TierStatus[] {
  return (Object.keys(RUNTIME_TIERS) as RuntimeTier[]).map((tier) => {
    const missing =
      tier === 'ocr'
        ? probe.hasOcrRuntime?.()
          ? []
          : ['ocr-runtime']
        : RUNTIME_TIERS[tier].probeModules.filter((m) => !probe.hasModule(m));
    return { tier, installed: missing.length === 0, missing };
  });
}

/**
 * 这种输入现在能不能处理。
 *
 * 返回的不是布尔而是"缺什么 + 该说什么"，因为 03 §8 要求的是
 * 「需要安装本地解析组件（随应用提供，无需下载）」+ 「安装」/「以原始文件引用」两个出路，
 * 而不是一句"不支持"。
 */
export interface Availability {
  readonly available: boolean;
  readonly tier: RuntimeTier;
  readonly message?: string;
}

export function availabilityFor(kind: InputKind, probe: RuntimeProbe): Availability {
  const tier = TIER_OF[kind];
  if (tier === 'base') return { available: true, tier };
  if (kind === 'pdf-scanned' && probe.hasOcrRuntime?.()) {
    if (!probe.hasModule('pypdfium2') || !probe.hasModule('PIL'))
      return {
        available: false,
        tier: 'office',
        message: runtimeMissingMessage('office', '渲染扫描件'),
      };
    return { available: true, tier };
  }
  const missing =
    tier === 'ocr'
      ? ['ocr-runtime']
      : RUNTIME_TIERS[tier].probeModules.filter((m) => !probe.hasModule(m));
  if (missing.length === 0) return { available: true, tier };
  return {
    available: false,
    tier,
    message: runtimeMissingMessage(tier, kind === 'pdf-scanned' ? '识别扫描件' : '解析这个文件'),
  };
}
