/**
 * 桌面端面向手机的产物只读预览与链接分享服务（28 篇 §5.2 / §7）。
 *
 * 原则：
 *   - 原始文件永不离开电脑，仅按需生成适配手机屏幕的分页表格 / 页图 / 受限文本只读预览；
 *   - 「转发」复用桌面现有分享机制生成链接，不在手机端保存副本；
 *   - 「在电脑上打开」由桌面本地调用系统默认应用打开。
 */
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';

import type {
  ArtifactPreviewBody,
  ArtifactPreviewPayload,
  ArtifactPreviewResult,
  ArtifactShareResult,
} from '@evowork/mobile-protocol';

export interface DesktopArtifactMeta {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly artifactType: string;
}

export interface MobileArtifactServiceOptions {
  readonly desktopName: string;
  readonly findArtifact: (artifactId: string) => DesktopArtifactMeta | undefined;
  /** 可选：桌面离线渲染 PDF / Office 单页图片（复用 19 篇离线版式预览能力） */
  readonly renderPageImage?:
    | ((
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
      >)
    | undefined;
  /** 可选：桌面解析表格（如 .xlsx）为行列二维数组 */
  readonly readSpreadsheetTable?:
    | ((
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
      >)
    | undefined;
  readonly createShareLink?: ((artifactId: string) => Promise<ArtifactShareResult>) | undefined;
  readonly openPathOnDesktop?: ((path: string) => Promise<void>) | undefined;
}

export interface DesktopMobileArtifactService {
  previewArtifact(payload: ArtifactPreviewPayload): Promise<ArtifactPreviewResult>;
  shareArtifact(artifactId: string): Promise<ArtifactShareResult>;
  openOnDesktop(artifactId: string): Promise<{ readonly ok: boolean }>;
}

const DEFAULT_MAX_ROWS = 50;
const MAX_TEXT_CHARS = 12_000;

function parseDelimitedTable(
  raw: string,
  delimiter: ',' | '\t',
  maxRows: number,
): Extract<ArtifactPreviewBody, { kind: 'table' }> {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) {
    return { kind: 'table', headers: [], rows: [], totalRows: 0 };
  }
  const splitRow = (line: string): string[] =>
    line.split(delimiter).map((cell) => cell.trim().replace(/^"|"$/g, ''));
  const headers = splitRow(lines[0]!);
  const allRows = lines.slice(1).map(splitRow);
  return {
    kind: 'table',
    headers,
    rows: allRows.slice(0, maxRows),
    totalRows: allRows.length,
  };
}

export function createDesktopMobileArtifactService(
  options: MobileArtifactServiceOptions,
): DesktopMobileArtifactService {
  const readonlyNotice = `只读预览，由 ${options.desktopName} 生成，手机不保存文件`;

  return {
    async previewArtifact(payload: ArtifactPreviewPayload): Promise<ArtifactPreviewResult> {
      const artifact = options.findArtifact(payload.artifactId);
      if (!artifact) throw new Error('ARTIFACT_NOT_FOUND');
      if (!existsSync(artifact.path)) throw new Error('ARTIFACT_FILE_MISSING');

      const ext = extname(artifact.path).toLowerCase();
      const maxRows = Math.min(Math.max(payload.maxRows ?? DEFAULT_MAX_ROWS, 1), 200);
      const page = Math.max(payload.page ?? 1, 1);

      let body: ArtifactPreviewBody;

      if (ext === '.csv' || ext === '.tsv') {
        const raw = readFileSync(artifact.path, 'utf8');
        body = parseDelimitedTable(raw, ext === '.tsv' ? '\t' : ',', maxRows);
      } else if ((ext === '.xlsx' || ext === '.xls') && options.readSpreadsheetTable) {
        const table = await options.readSpreadsheetTable(artifact.path, maxRows);
        body = table
          ? { kind: 'table', ...table }
          : {
              kind: 'text',
              content: '该表格暂不支持快速预览，请点下方「在电脑上打开」。',
              truncated: false,
            };
      } else if (
        (ext === '.pdf' || ext === '.docx' || ext === '.pptx') &&
        options.renderPageImage
      ) {
        const rendered = await options.renderPageImage(artifact.path, page);
        body = rendered
          ? { kind: 'pages', ...rendered }
          : {
              kind: 'text',
              content: '该文档暂不支持移动端分页预览，请点下方「在电脑上打开」。',
              truncated: false,
            };
      } else if (
        ext === '.md' ||
        ext === '.txt' ||
        ext === '.json' ||
        ext === '.log' ||
        ext === '.yaml' ||
        ext === '.yml'
      ) {
        const raw = readFileSync(artifact.path, 'utf8');
        const truncated = raw.length > MAX_TEXT_CHARS;
        body = {
          kind: 'text',
          content: truncated ? raw.slice(0, MAX_TEXT_CHARS) : raw,
          truncated,
        };
      } else {
        body = {
          kind: 'text',
          content: `暂不支持在手机端预览 ${ext || '该类型'} 文件，请点下方「在电脑上打开」。`,
          truncated: false,
        };
      }

      return {
        artifactId: artifact.id,
        name: artifact.title,
        desktopName: options.desktopName,
        readonlyNotice,
        body,
      };
    },

    async shareArtifact(artifactId: string): Promise<ArtifactShareResult> {
      const artifact = options.findArtifact(artifactId);
      if (!artifact) return { ok: false, reason: '找不到该产物。' };
      if (!options.createShareLink) {
        return { ok: false, reason: '当前电脑未启用分享链接服务。' };
      }
      return options.createShareLink(artifactId);
    },

    async openOnDesktop(artifactId: string): Promise<{ readonly ok: boolean }> {
      const artifact = options.findArtifact(artifactId);
      if (!artifact || !existsSync(artifact.path) || !options.openPathOnDesktop) {
        return { ok: false };
      }
      await options.openPathOnDesktop(artifact.path);
      return { ok: true };
    },
  };
}
