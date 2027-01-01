/**
 * 桌面端手机伴侣真实引擎适配器（28 篇 §6–§8 / Phase 1.5 + Phase 2 真实落地）。
 *
 * 将 `mobile-forms.ts`、`mobile-artifacts.ts` 和 `service-host.ts` 的回调接到桌面真实能力：
 *   1. `createSensitiveOcrRedactor` —— 复用 `@evowork/sensitive`（身份证/银行卡/手机号/密钥/邮箱脱敏），
 *      支撑组织开启 `blockImages` 时的本地 OCR 文本替换；
 *   2. `createSpreadsheetFormWriter` —— 经审批后真实追加写入 `.csv` 或 `.xlsx`（通过办公 Python `openpyxl`）；
 *   3. `createSpreadsheetTableReader` —— 读取 `.xlsx` 前 N 行用于手机只读表格预览；
 *   4. `createImageBboxCropper` —— 按归一化 `bbox` 裁出原图局部 PNG（经 Python Pillow）；
 *   5. `createPdfPagePreviewRenderer` —— 复用 `@evowork/ingest/pdf-pages.js` 离线渲染 PDF 单页；
 *   6. `relayHttpOriginFromWs` / `notifyRelayRevoke` / `notifyRelayPush` —— 中继吊销联动与脱敏推送触发。
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { createOcrProcessor, type OcrPage } from '@evowork/ingest';
import { renderPdfPages } from '@evowork/ingest/pdf-pages.js';
import type {
  ApprovalRequestedPayload,
  TaskStartPayload,
  ExtractedFormField,
  InboxActionKind,
  InboxEventKind,
  InboxItemView,
  NormalizedBBox,
  SkillFormTemplate,
} from '@evowork/mobile-protocol';
import type { ApprovalView, ModelOptionView, SendInput } from '../shared/ipc.js';
import type { SqliteLike } from '@evowork/store';
import type { LocalOcrLine, UploadedAttachmentRecord } from './mobile-forms.js';
import {
  compileRules,
  createDefaultSensitivePolicy,
  detectSensitive,
  partialMask,
  resolveOverlaps,
  type SensitivePolicyConfig,
} from '@evowork/sensitive';

const execFileAsync = promisify(execFile);

// 手机没有模型选择器，沿用桌面目录中第一个可用模型。
export function mobileTaskInput(
  payload: TaskStartPayload,
  models: readonly Pick<ModelOptionView, 'id' | 'denied'>[],
): SendInput {
  const model = models.find((entry) => !entry.denied);
  if (!model) throw new Error('NO_AVAILABLE_MODEL');
  return {
    text: payload.prompt,
    modelId: model.id,
    modeId: 'request-approval',
    ...(payload.projectId ? { workspaceId: payload.projectId } : {}),
  };
}

// 推送到手机的加密事件和手动刷新详情使用同一份审批说明。
export function mobileApproval(view: ApprovalView): ApprovalRequestedPayload {
  const changes = view.kind === 'fileChange' ? view.changes : undefined;
  const files = changes?.map((change) => {
    const action = change.kind === 'delete' ? '删除' : change.kind === 'add' ? '新增' : '修改';
    const target = change.movePath ? ' → ' + change.movePath : '';
    return (change.outsideWorkspace ? '工作空间之外 · ' : '') + action + ' ' + change.path + target;
  });
  return {
    approvalRequestId: view.id,
    taskId: view.threadId,
    kind:
      view.kind === 'command'
        ? 'command'
        : view.kind === 'fileChange'
          ? 'file_write'
          : view.kind === 'userInput'
            ? 'user_input'
            : 'permission',
    summary:
      view.impact ??
      view.reason ??
      (files?.length ? '将改动 ' + files.length + ' 个文件' : '需要你确认操作'),
    detail: files?.length
      ? files.join('\n')
      : (view.command ?? view.question ?? view.reason ?? '请查看桌面任务详情'),
    ...(view.cwd ? { cwdDisplay: view.cwd } : {}),
  };
}

/**
 * 将 `~/` 安全展开为用户主目录，避免把字面量 `~` 写进当前工作目录。
 */
export function expandUserPath(rawPath: string, home: string = homedir()): string {
  if (rawPath === '~') return home;
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return resolve(home, rawPath.slice(2));
  }
  return resolve(rawPath);
}

/**
 * 1. 基于 `@evowork/sensitive` 的本地 OCR 文本脱敏器（28 篇 §6.1 / SD-Q12）。
 *    零网络调用，在 `blockImages=true` 路径下于文本离开电脑前完成确定性局部掩码。
 */
export function createSensitiveOcrRedactor(
  policy: SensitivePolicyConfig = createDefaultSensitivePolicy(),
): (text: string) => string {
  const effectivePolicy: SensitivePolicyConfig = { ...policy, enabled: true };
  const compiled = compileRules(effectivePolicy);

  return (text: string): string => {
    if (text.length === 0) return text;
    const rawHits = detectSensitive(text, compiled);
    const hits = resolveOverlaps(rawHits);
    if (hits.length === 0) return text;

    let out = text;
    for (let i = hits.length - 1; i >= 0; i -= 1) {
      const hit = hits[i]!;
      const masked = partialMask(hit.type, hit.original);
      out = out.slice(0, hit.start) + masked + out.slice(hit.end);
    }
    return out;
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

const XLSX_APPEND_SCRIPT = `
import json, os, sys
from openpyxl import Workbook, load_workbook

payload = json.loads(sys.stdin.read())
path = payload["path"]
sheet_name = payload.get("sheet") or "Sheet1"
headers = payload["headers"]
row = payload["row"]

os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
if os.path.exists(path):
    wb = load_workbook(path)
    ws = wb[sheet_name] if sheet_name in wb.sheetnames else wb.create_sheet(title=sheet_name)
    if ws.max_row == 1 and all(cell.value is None for cell in ws[1]):
        ws.delete_rows(1)
        ws.append(headers)
else:
    wb = Workbook()
    ws = wb.active
    ws.title = sheet_name
    ws.append(headers)

ws.append(row)
wb.save(path)
print(json.dumps({"rowNumber": ws.max_row}))
`;

/**
 * 2. 经审批后将核对完毕的表单追加写入目标 `.csv` 或 `.xlsx`。
 */
export function createSpreadsheetFormWriter(options?: {
  readonly interpreter?: (() => string | undefined) | undefined;
  readonly home?: string | undefined;
}): (template: SkillFormTemplate, fields: readonly ExtractedFormField[]) => Promise<void> {
  return async (template, fields) => {
    if (template.target.kind !== 'spreadsheet_append' || !template.target.path) {
      throw new Error('FORM_TARGET_UNSUPPORTED');
    }
    const absPath = expandUserPath(template.target.path, options?.home);
    const ext = extname(absPath).toLowerCase();
    const byKey = new Map(fields.map((f) => [f.key, f.value]));
    const headers = template.fields.map((spec) => spec.label);
    const row = template.fields.map((spec) => byKey.get(spec.key) ?? '');

    mkdirSync(dirname(absPath), { recursive: true });

    if (ext === '.csv') {
      const existing = existsSync(absPath) ? readFileSync(absPath, 'utf8') : '';
      const prefix =
        existing.trim().length === 0
          ? `${headers.map(escapeCsvCell).join(',')}\n`
          : existing.endsWith('\n')
            ? existing
            : `${existing}\n`;
      const next = `${prefix}${row.map(escapeCsvCell).join(',')}\n`;
      writeFileSync(absPath, next, 'utf8');
      return;
    }

    if (ext === '.xlsx') {
      const py = options?.interpreter?.();
      if (!py) {
        throw new Error('需要安装办公扩展（Python openpyxl）才能写入 Excel 表格。');
      }
      await execPythonJson(py, XLSX_APPEND_SCRIPT, {
        path: absPath,
        sheet: template.target.sheet ?? '明细',
        headers,
        row,
      });
      return;
    }

    throw new Error(`暂不支持写入 ${ext || '该类型'} 表格文件。`);
  };
}

const XLSX_READ_SCRIPT = `
import json, sys
from openpyxl import load_workbook

payload = json.loads(sys.stdin.read())
wb = load_workbook(payload["path"], read_only=True, data_only=True)
ws = wb.active
max_rows = int(payload["maxRows"])
headers = []
rows = []
total_rows = 0
for idx, raw in enumerate(ws.iter_rows(values_only=True)):
    vals = ["" if v is None else str(v) for v in raw]
    if idx == 0:
        headers = vals
    else:
        total_rows += 1
        if len(rows) < max_rows:
            rows.append(vals)
wb.close()
print(json.dumps({"headers": headers, "rows": rows, "totalRows": total_rows, "sheetName": ws.title}))
`;

/**
 * 3. 读取 `.xlsx` 前 N 行用于手机只读表格预览。
 */
export function createSpreadsheetTableReader(interpreter: () => string | undefined): (
  path: string,
  maxRows: number,
) => Promise<
  | {
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
      readonly totalRows: number;
      readonly sheetName?: string | undefined;
    }
  | undefined
> {
  return async (path, maxRows) => {
    const py = interpreter();
    if (!py) return undefined;
    try {
      const out = await execPythonJson<{
        headers: string[];
        rows: string[][];
        totalRows: number;
        sheetName?: string;
      }>(py, XLSX_READ_SCRIPT, { path, maxRows });
      return out;
    } catch {
      return undefined;
    }
  };
}

const IMAGE_CROP_SCRIPT = `
import base64, io, json, sys
from PIL import Image

payload = json.loads(sys.stdin.read())
img = Image.open(payload["path"])
w, h = img.size
x, y, bw, bh = payload["bbox"]
left = max(0, min(w - 1, int(round(x * w))))
top = max(0, min(h - 1, int(round(y * h))))
right = max(left + 1, min(w, int(round((x + bw) * w))))
bottom = max(top + 1, min(h, int(round((y + bh) * h))))
cropped = img.crop((left, top, right, bottom))
if cropped.width > 640:
    ratio = 640.0 / cropped.width
    cropped = cropped.resize((640, max(1, int(round(cropped.height * ratio)))))
buf = io.BytesIO()
cropped.save(buf, format="PNG")
print(json.dumps({"mimeType": "image/png", "dataB64": base64.b64encode(buf.getvalue()).decode("ascii")}))
`;

/**
 * 4. 按归一化 `bbox` 从桌面原图裁出局部 PNG（手机端不下载原图）。
 */
export function createImageBboxCropper(
  interpreter: () => string | undefined,
): (
  filePath: string,
  bbox: NormalizedBBox,
) => Promise<{ readonly mimeType: 'image/png' | 'image/jpeg'; readonly dataB64: string }> {
  return async (filePath, bbox) => {
    const py = interpreter();
    if (!py) throw new Error('PILLOW_UNAVAILABLE');
    return execPythonJson<{ mimeType: 'image/png' | 'image/jpeg'; dataB64: string }>(
      py,
      IMAGE_CROP_SCRIPT,
      { path: filePath, bbox },
    );
  };
}

/**
 * 5. 复用 `@evowork/ingest/pdf-pages.js` 离线渲染 PDF 指定页为 PNG，供手机只读翻页预览。
 */
export function createPdfPagePreviewRenderer(interpreter: () => string | undefined): (
  path: string,
  page: number,
) => Promise<
  | {
      readonly page: number;
      readonly totalPages: number;
      readonly mimeType: 'image/png' | 'image/jpeg';
      readonly imageB64: string;
    }
  | undefined
> {
  return async (path, page) => {
    if (extname(path).toLowerCase() !== '.pdf') return undefined;
    const py = interpreter();
    if (!py) return undefined;
    const dir = mkdtempSync(join(tmpdir(), 'evowork-mobile-pdf-'));
    try {
      copyFileSync(path, join(dir, 'original.pdf'));
      const rendered = await renderPdfPages(dir, py);
      if (rendered.pages.length === 0) return undefined;
      const clampedPage = Math.max(1, Math.min(page, rendered.pages.length));
      const buf = rendered.pages[clampedPage - 1];
      if (!buf) return undefined;
      return {
        page: clampedPage,
        totalPages: rendered.total,
        mimeType: 'image/png',
        imageB64: buf.toString('base64'),
      };
    } catch {
      return undefined;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

/**
 * 6. 由中继 WebSocket 地址推导 HTTP 基址（`wss://host/v1/relay` → `https://host`）。
 */
export function relayHttpOriginFromWs(wsUrl: string): string | undefined {
  try {
    const parsed = new URL(wsUrl);
    if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
    else if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
    else return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export async function notifyRelayRevoke(options: {
  readonly relayUrl: string;
  readonly internalSecret: string;
  readonly deviceId: string;
  readonly fetchFn?: typeof fetch | undefined;
}): Promise<boolean> {
  const origin = relayHttpOriginFromWs(options.relayUrl);
  if (!origin) return false;
  try {
    const res = await (options.fetchFn ?? fetch)(`${origin}/internal/revoke`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.internalSecret}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ deviceId: options.deviceId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function notifyRelayPush(options: {
  readonly relayUrl: string;
  readonly accessToken: string;
  readonly targetMobileDeviceId: string;
  readonly eventType:
    | 'approval'
    | 'task_completed'
    | 'task_failed'
    | 'automation_paused'
    | 'budget_exhausted'
    | 'trigger_skipped';
  readonly displayTitle: string;
  readonly taskId?: string | undefined;
  readonly fetchFn?: typeof fetch | undefined;
}): Promise<boolean> {
  const origin = relayHttpOriginFromWs(options.relayUrl);
  if (!origin) return false;
  try {
    const res = await (options.fetchFn ?? fetch)(`${origin}/v1/push/notify`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        targetMobileDeviceId: options.targetMobileDeviceId,
        eventType: options.eventType,
        displayTitle: options.displayTitle,
        ...(options.taskId ? { taskId: options.taskId } : {}),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function execPythonJson<T>(
  interpreter: string,
  script: string,
  stdinPayload: unknown,
): Promise<T> {
  const child = execFileAsync(interpreter, ['-c', script], {
    timeout: 20_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const proc = child.child;
  proc.stdin?.end(JSON.stringify(stdinPayload));
  const { stdout } = await child;
  return JSON.parse(stdout.trim()) as T;
}

/**
 * 7. 基于 `@evowork/ingest` 本机离线 OCR 引擎的表单图片文字与坐标提取（K6 零出网）。
 */
export function ocrPageToLines(page: OcrPage, pageIndex: number): LocalOcrLine[] {
  if (page.words && page.words.length > 0) {
    // 按 y 中心接近程度把同行词聚合为行，并求并集 bbox
    const sorted = [...page.words].sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
    const groups: {
      words: {
        readonly text: string;
        readonly confidence: number;
        readonly box: readonly [number, number, number, number];
      }[];
      yCenter: number;
      lineHeight: number;
    }[] = [];

    for (const w of sorted) {
      const [x, y, bw, bh] = w.box;
      if (w.text.trim().length === 0) continue;
      const center = y + bh / 2;
      const match = groups.find(
        (g) => Math.abs(g.yCenter - center) <= Math.max(g.lineHeight, bh, 0.015) * 0.7,
      );
      if (match) {
        match.words.push({ text: w.text, confidence: w.confidence, box: [x, y, bw, bh] });
        const count = match.words.length;
        match.yCenter = (match.yCenter * (count - 1) + center) / count;
        match.lineHeight = Math.max(match.lineHeight, bh);
      } else {
        groups.push({
          words: [{ text: w.text, confidence: w.confidence, box: [x, y, bw, bh] }],
          yCenter: center,
          lineHeight: bh,
        });
      }
    }

    return groups.map((g) => {
      g.words.sort((a, b) => a.box[0] - b.box[0]);
      let minX = 1;
      let minY = 1;
      let maxX = 0;
      let maxY = 0;
      let confSum = 0;
      for (const w of g.words) {
        const [wx, wy, ww, wh] = w.box;
        minX = Math.min(minX, wx);
        minY = Math.min(minY, wy);
        maxX = Math.max(maxX, wx + ww);
        maxY = Math.max(maxY, wy + wh);
        confSum += w.confidence;
      }
      const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));
      const bx = clamp01(minX);
      const by = clamp01(minY);
      const bw = clamp01(maxX - minX);
      const bh = clamp01(maxY - minY);
      const rawConf = confSum / g.words.length;
      const normalizedConf = rawConf > 1 ? Math.min(1, rawConf / 100) : Math.max(0, rawConf);
      const bbox: NormalizedBBox | undefined = bw > 0 && bh > 0 ? [bx, by, bw, bh] : undefined;
      return {
        text: g.words
          .map((w) => w.text)
          .join(' ')
          .trim(),
        pageIndex,
        confidence: Number(normalizedConf.toFixed(3)),
        ...(bbox ? { bbox } : {}),
      };
    });
  }

  const fallbackConf =
    page.confidence !== undefined
      ? page.confidence > 1
        ? Math.min(1, page.confidence / 100)
        : Math.max(0, page.confidence)
      : 0.78;
  return page.text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((text) => ({
      text,
      pageIndex,
      confidence: Number(fallbackConf.toFixed(3)),
    }));
}

export function createLocalOcrRunner(options: {
  readonly runtimeRoot: string;
  readonly cacheRoot: string;
  readonly interpreter?: (() => string | undefined) | undefined;
}): (attachments: readonly UploadedAttachmentRecord[]) => Promise<readonly LocalOcrLine[]> {
  return async (attachments) => {
    const interpreter = options.interpreter?.();
    const processor = createOcrProcessor({
      runtimeRoot: options.runtimeRoot,
      cacheRoot: options.cacheRoot,
      ...(interpreter ? { interpreter } : {}),
    });
    const out: LocalOcrLine[] = [];
    for (let i = 0; i < attachments.length; i += 1) {
      const att = attachments[i]!;
      const result = await processor.recognize({ path: att.filePath, priority: 'foreground' });
      for (const page of result.pages) {
        if (page.state !== 'complete') continue;
        out.push(...ocrPageToLines(page, i));
      }
    }
    return out;
  };
}

function isValidBBox(value: unknown): value is NormalizedBBox {
  if (!Array.isArray(value) || value.length !== 4) return false;
  const nums = value as unknown[];
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  const [x, y, w, h] = nums as [number, number, number, number];
  return x >= 0 && y >= 0 && x <= 1 && y <= 1 && w > 0 && h > 0 && w <= 1 && h <= 1;
}

function findMatchingOcrLine(
  value: string,
  lines: readonly LocalOcrLine[] | undefined,
): LocalOcrLine | undefined {
  if (!lines || lines.length === 0) return undefined;
  const needle = value.trim();
  if (needle.length < 2) return undefined;
  const direct = lines.find((line) => line.bbox && line.text.includes(needle));
  if (direct) return direct;
  const compact = needle.replace(/[\s,￥¥]/g, '');
  if (compact.length < 2) return undefined;
  return lines.find((line) => line.bbox && line.text.replace(/[\s,￥¥]/g, '').includes(compact));
}

function extractJsonBlock(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) return undefined;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

/**
 * 解析模型返回的表单抽取 JSON，并确定性执行 28 篇 §6.3 的四态与反幻觉约束：
 *   - 缺失的必填项强制标 `missing` 且值置空；
 *   - `allowInfer === false` 时不允许 `inferred`，降级为 `needs_review`；
 *   - 置信度低于 0.8 或枚举值不在可选列表中时强制标 `needs_review`；
 *   - 若提供 `ocrLines`，自动回填匹配行的高亮 `bbox` 供手机「原图定位」使用。
 */
export function parseExtractedFieldsJson(
  rawText: string,
  template: SkillFormTemplate,
  ocrLines?: readonly LocalOcrLine[],
): readonly ExtractedFormField[] {
  const parsed = extractJsonBlock(rawText);
  const rawList: readonly Record<string, unknown>[] = Array.isArray(parsed)
    ? (parsed.filter((item) => item && typeof item === 'object') as Record<string, unknown>[])
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { fields?: unknown }).fields)
      ? ((parsed as { fields: unknown[] }).fields.filter(
          (item) => item && typeof item === 'object',
        ) as Record<string, unknown>[])
      : [];

  const byKey = new Map<string, Record<string, unknown>>();
  for (const entry of rawList) {
    if (typeof entry.key === 'string' && entry.key.trim().length > 0) {
      byKey.set(entry.key.trim(), entry);
    }
  }

  return template.fields.map((def): ExtractedFormField => {
    const raw = byKey.get(def.key);
    const value =
      raw && (typeof raw.value === 'string' || typeof raw.value === 'number')
        ? String(raw.value).trim()
        : '';
    if (value.length === 0) {
      return {
        key: def.key,
        value: '',
        source: def.required ? 'missing' : 'extracted',
      };
    }

    const rawSource = typeof raw?.source === 'string' ? raw.source : 'extracted';
    const rawConfidence =
      typeof raw?.confidence === 'number' && Number.isFinite(raw.confidence)
        ? Math.max(0, Math.min(1, raw.confidence))
        : undefined;

    let source: ExtractedFormField['source'] =
      rawSource === 'inferred'
        ? def.allowInfer
          ? 'inferred'
          : 'needs_review'
        : rawSource === 'needs_review'
          ? 'needs_review'
          : rawSource === 'missing'
            ? 'missing'
            : 'extracted';

    if (def.type === 'enum' && def.options && !def.options.includes(value)) {
      source = 'needs_review';
    }
    if (rawConfidence !== undefined && rawConfidence < 0.8 && source !== 'missing') {
      source = 'needs_review';
    }

    const matchedLine = findMatchingOcrLine(value, ocrLines);
    const bbox = isValidBBox(raw?.bbox) ? raw.bbox : matchedLine?.bbox;
    const pageIndex =
      typeof raw?.pageIndex === 'number' && Number.isInteger(raw.pageIndex) && raw.pageIndex >= 0
        ? raw.pageIndex
        : matchedLine?.pageIndex;

    return {
      key: def.key,
      value,
      source,
      ...(rawConfidence !== undefined ? { confidence: rawConfidence } : {}),
      ...(bbox ? { bbox } : {}),
      ...(pageIndex !== undefined ? { pageIndex } : {}),
    };
  });
}

function buildFormExtractionPrompt(template: SkillFormTemplate): string {
  const schemaLines = template.fields.map((f) => {
    const extras: string[] = [
      `type=${f.type}`,
      f.required ? 'required=true' : 'required=false',
      f.allowInfer ? 'allowInfer=true' : 'allowInfer=false',
    ];
    if (f.options && f.options.length > 0) extras.push(`options=${JSON.stringify(f.options)}`);
    return `- ${f.key} (${f.label}): ${extras.join(', ')}`;
  });
  return [
    `你是精准单据表单抽取助手。请从提供的单据中提取「${template.title}」的字段。`,
    '严格规则：',
    '1. 仅输出 JSON 对象：{"fields":[{"key":"...","value":"...","source":"extracted|inferred|needs_review|missing","confidence":0.95,"pageIndex":0,"bbox":[x,y,w,h]}]}。不要输出任何解释或 Markdown。',
    '2. 图中或文本中未出现的必填字段，value 必须为空字符串 "" 且 source 为 "missing"，严禁编造。',
    '3. 仅当 allowInfer=true 时才允许 source="inferred"；不确定或模糊时请标 source="needs_review"。',
    '4. 日期统一为 YYYY-MM-DD，金额统一为纯数字（不含货币符号和逗号）。',
    '字段定义：',
    ...schemaLines,
  ].join('\n');
}

function parseResponsesSseText(rawBody: string): string {
  // 兼容纯 JSON 响应与 SSE (`text/event-stream`) 响应
  const trimmed = rawBody.trim();
  if (trimmed.startsWith('{')) {
    try {
      const json = JSON.parse(trimmed) as {
        output_text?: string;
        output?: { content?: { type?: string; text?: string }[] }[];
      };
      if (typeof json.output_text === 'string') return json.output_text;
      if (Array.isArray(json.output)) {
        const parts: string[] = [];
        for (const item of json.output) {
          for (const c of item.content ?? []) {
            if (typeof c.text === 'string') parts.push(c.text);
          }
        }
        if (parts.length > 0) return parts.join('');
      }
    } catch {
      /* 退回 SSE 解析 */
    }
  }

  let deltas = '';
  let completedText = '';
  for (const line of rawBody.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload.length === 0 || payload === '[DONE]') continue;
    try {
      const evt = JSON.parse(payload) as {
        type?: string;
        delta?: string;
        text?: string;
        response?: { output?: { content?: { type?: string; text?: string }[] }[] };
      };
      if (evt.type === 'response.output_text.delta' && typeof evt.delta === 'string') {
        deltas += evt.delta;
      } else if (evt.type === 'response.output_text.done' && typeof evt.text === 'string') {
        completedText = evt.text;
      } else if (evt.type === 'response.completed' && Array.isArray(evt.response?.output)) {
        const parts: string[] = [];
        for (const item of evt.response.output) {
          for (const c of item.content ?? []) {
            if (typeof c.text === 'string') parts.push(c.text);
          }
        }
        if (parts.length > 0) completedText = parts.join('');
      }
    } catch {
      /* 忽略非 JSON 心跳行 */
    }
  }
  return deltas.length > 0 ? deltas : completedText;
}

/**
 * 8. 基于桌面本地网关 `/v1/responses` 的表单抽取适配器（读图路径 + 脱敏 OCR 文本路径）。
 */
export function createGatewayFormExtractors(options: {
  readonly resolveGateway: () => Promise<
    | {
        readonly baseUrl: string;
        readonly token?: string | undefined;
        readonly visionModel?: string | undefined;
        readonly textModel?: string | undefined;
      }
    | undefined
  >;
  readonly fetchFn?: typeof fetch | undefined;
}): {
  readonly extractWithVisionModel: (
    template: SkillFormTemplate,
    attachments: readonly UploadedAttachmentRecord[],
  ) => Promise<readonly ExtractedFormField[]>;
  readonly extractFromOcrText: (
    template: SkillFormTemplate,
    lines: readonly LocalOcrLine[],
  ) => Promise<readonly ExtractedFormField[]>;
} {
  const invokeGateway = async (input: {
    readonly baseUrl: string;
    readonly token?: string | undefined;
    readonly model: string;
    readonly instructions: string;
    readonly content: readonly (
      | { readonly type: 'input_text'; readonly text: string }
      | { readonly type: 'input_image'; readonly image_url: string }
    )[];
  }): Promise<string> => {
    const endpoint = `${input.baseUrl.replace(/\/+$/, '')}/v1/responses`;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'text/event-stream, application/json',
    };
    if (input.token) headers.authorization = `Bearer ${input.token}`;
    const res = await (options.fetchFn ?? fetch)(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: input.model,
        instructions: input.instructions,
        input: [{ type: 'message', role: 'user', content: input.content }],
        stream: true,
      }),
    });
    if (!res.ok) {
      throw new Error(`GATEWAY_FORM_EXTRACT_HTTP_${res.status}`);
    }
    return parseResponsesSseText(await res.text());
  };

  return {
    async extractWithVisionModel(template, attachments) {
      const gw = await options.resolveGateway();
      const model = gw?.visionModel ?? gw?.textModel;
      if (!gw || !model) {
        return parseExtractedFieldsJson('', template);
      }
      const content: (
        | { readonly type: 'input_text'; readonly text: string }
        | { readonly type: 'input_image'; readonly image_url: string }
      )[] = [{ type: 'input_text', text: `请抽取以下 ${attachments.length} 页单据中的字段。` }];
      for (const att of attachments) {
        const b64 = readFileSync(att.filePath).toString('base64');
        content.push({
          type: 'input_image',
          image_url: `data:${att.mimeType};base64,${b64}`,
        });
      }
      const raw = await invokeGateway({
        baseUrl: gw.baseUrl,
        token: gw.token,
        model,
        instructions: buildFormExtractionPrompt(template),
        content,
      });
      return parseExtractedFieldsJson(raw, template);
    },

    async extractFromOcrText(template, lines) {
      const gw = await options.resolveGateway();
      const model = gw?.textModel ?? gw?.visionModel;
      if (!gw || !model || lines.length === 0) {
        return parseExtractedFieldsJson('', template, lines);
      }
      const textBlock = lines
        .map((line, idx) => `[p${line.pageIndex + 1}#${idx + 1}] ${line.text}`)
        .join('\n');
      const raw = await invokeGateway({
        baseUrl: gw.baseUrl,
        token: gw.token,
        model,
        instructions: buildFormExtractionPrompt(template),
        content: [
          {
            type: 'input_text',
            text: `以下是本机 OCR 识别（已按规则脱敏）的文本行：\n${textBlock}`,
          },
        ],
      });
      return parseExtractedFieldsJson(raw, template, lines);
    },
  };
}

/**
 * 9. 将桌面定时任务通知文案归类为脱敏推送事件类型（28 篇 §8）。
 */
export function classifyAutomationNoticeEvent(
  text: string,
): 'automation_paused' | 'budget_exhausted' | 'trigger_skipped' {
  if (text.includes('预算')) return 'budget_exhausted';
  if (text.includes('跳过')) return 'trigger_skipped';
  return 'automation_paused';
}

interface RawNotificationRow {
  readonly id: string;
  readonly kind: string;
  readonly thread_id: string | null;
  readonly automation_id: string | null;
  readonly title: string;
  readonly body: string | null;
  readonly read_at: number | null;
  readonly created_at: number;
}

const VALID_INBOX_KINDS: readonly InboxEventKind[] = [
  'approval',
  'budget_exhausted',
  'automation_paused',
  'task_completed',
  'task_failed',
  'trigger_skipped',
];

function defaultInboxActionForKind(kind: InboxEventKind): {
  readonly action: InboxActionKind;
  readonly actionLabel: string;
} {
  switch (kind) {
    case 'approval':
      return { action: 'open_task', actionLabel: '去确认' };
    case 'budget_exhausted':
      return { action: 'extend_budget', actionLabel: '追加预算并恢复' };
    case 'automation_paused':
      return { action: 'resume_automation', actionLabel: '恢复' };
    default:
      return { action: 'view_task', actionLabel: '查看' };
  }
}

/**
 * 10. 桌面本机 `notification` 权威表访问器（02 §5.1 / 28 篇 §10 缺口 1）。
 *     将任务终态、自动化暂停、预算耗尽与触发跳过等系统事件持久化落盘，
 *     供手机端重连后补拉收件箱并持久化已读态。
 */
export function createDesktopNotificationStore(db: SqliteLike) {
  const MAX_RETAINED_ROWS = 200;

  return {
    record(input: {
      readonly kind: InboxEventKind;
      readonly title: string;
      readonly body?: string | undefined;
      readonly threadId?: string | undefined;
      readonly automationId?: string | undefined;
      readonly createdAt?: number | undefined;
    }): string {
      const id = `nt_${randomUUID()}`;
      const now = input.createdAt ?? Date.now();
      db.prepare(
        `INSERT INTO notification (id, kind, thread_id, automation_id, title, body, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      ).run(
        id,
        input.kind,
        input.threadId ?? null,
        input.automationId ?? null,
        input.title,
        input.body ?? null,
        now,
      );
      db.prepare(
        `DELETE FROM notification WHERE id NOT IN (
           SELECT id FROM notification ORDER BY created_at DESC LIMIT ?
         )`,
      ).run(MAX_RETAINED_ROWS);
      return id;
    },

    list(limit = 40): readonly InboxItemView[] {
      const rows = db
        .prepare(
          `SELECT id, kind, thread_id, automation_id, title, body, read_at, created_at
             FROM notification
            ORDER BY created_at DESC
            LIMIT ?`,
        )
        .all(limit) as RawNotificationRow[];

      return rows.map((row): InboxItemView => {
        const kind: InboxEventKind = VALID_INBOX_KINDS.includes(row.kind as InboxEventKind)
          ? (row.kind as InboxEventKind)
          : 'task_completed';
        const { action, actionLabel } = defaultInboxActionForKind(kind);
        return {
          id: `nt:${row.id}`,
          kind,
          title: row.title,
          detail: row.body ?? row.title,
          action,
          actionLabel,
          ...(row.thread_id ? { taskId: row.thread_id } : {}),
          ...(row.automation_id ? { automationId: row.automation_id } : {}),
          createdAt: row.created_at,
          read: row.read_at !== null,
        };
      });
    },

    markRead(id: string): void {
      const rawId = id.startsWith('nt:') ? id.slice(3) : id;
      db.prepare('UPDATE notification SET read_at = COALESCE(read_at, ?) WHERE id = ?').run(
        Date.now(),
        rawId,
      );
    },
  };
}
