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

import { renderPdfPages } from '@evowork/ingest/pdf-pages.js';
import type {
  ExtractedFormField,
  NormalizedBBox,
  SkillFormTemplate,
} from '@evowork/mobile-protocol';
import {
  compileRules,
  createDefaultSensitivePolicy,
  detectSensitive,
  partialMask,
  resolveOverlaps,
  type SensitivePolicyConfig,
} from '@evowork/sensitive';

const execFileAsync = promisify(execFile);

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
