/**
 * 桌面端拍照填表引擎（28 篇 §6 / M-Q4 / M-Q5 / SD-Q12）。
 *
 * 职责：
 *   1. 从已安装技能目录加载 `forms/*.form.json` 并与首批示例表单模板合并（M-Q4 / M-Q9）；
 *   2. 接收手机端加密分片上传的单据照片，校验 SHA-256 后落入本机私密附件目录，默认不入资料库；
 *   3. 严格按「可读图 / 模型不支持读图 / 组织拦截图片 (`blockImages`)」三条路径分流识别（SD-Q12）；
 *   4. 按字段 `bbox` 返回原图局部裁剪预览（不把原图传回手机）；
 *   5. 提交时在桌面端再次运行确定性本地校验，通过后必须经标准「写入文件」审批方可写入目标表格/连接器。
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  BUILTIN_SAMPLE_FORMS,
  parseSkillFormTemplate,
  validateExtractedForm,
  type ExtractedFormField,
  type FormCropPayload,
  type FormCropResult,
  type FormExtractPayload,
  type FormExtractResult,
  type FormSubmitPayload,
  type FormSubmitResult,
  type NormalizedBBox,
  type RecognitionRoute,
  type SkillFormTemplate,
  type UploadChunkPayload,
  type UploadChunkResult,
  type UploadInitPayload,
  type UploadInitResult,
} from '@evowork/mobile-protocol';

import { writePrivateFile } from './private-file.js';

export const MAX_MOBILE_UPLOAD_PAGES = 9;
export const MAX_MOBILE_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_MOBILE_UPLOAD_CHUNKS = 512;

export const ROUTE_NOTICES: Readonly<Record<RecognitionRoute, string>> = Object.freeze({
  vision:
    '照片会原样发送给模型。敏感数据保护不检查图片内容，照片里的身份证号、银行卡号不会被替换。',
  local_ocr_no_vision:
    '当前模型不支持读图，已改用本地 OCR。手写内容和印章可能识别不出，会标为“需核对”。',
  local_ocr_blocked_images:
    '组织的数据保护策略不允许向模型发送图片，已改用本地 OCR。照片留在电脑上，识别出的文字按规则替换敏感信息后再发给模型。',
});

export interface UploadedAttachmentRecord {
  readonly uploadId: string;
  readonly filePath: string;
  readonly mimeType: UploadInitPayload['mimeType'];
  readonly sha256Hex: string;
  readonly totalBytes: number;
  readonly addToLibrary: boolean;
  readonly captureOrder: number;
  readonly capturedAt?: string | undefined;
}

export interface LocalOcrLine {
  readonly text: string;
  readonly pageIndex: number;
  readonly confidence: number;
  readonly bbox?: NormalizedBBox | undefined;
}

export interface MobileFormEngineOptions {
  /** 本机任务附件存放目录（0600 私有写入） */
  readonly attachmentsDir: string;
  /** 可选：扫描已安装技能目录中的 `forms/*.form.json` */
  readonly skillDirs?: readonly string[] | undefined;
  /** 动态读取当前桌面模型能力与组织 `blockImages` 策略 */
  readonly getRecognitionPolicy: () => Promise<{
    readonly visionSupported: boolean;
    readonly blockImages: boolean;
  }>;
  /** 路径 1（仅 `blockImages=false && visionSupported=true` 调用）：读图模型抽取字段 */
  readonly extractWithVisionModel?:
    | ((
        template: SkillFormTemplate,
        attachments: readonly UploadedAttachmentRecord[],
      ) => Promise<readonly ExtractedFormField[]>)
    | undefined;
  /** 路径 2 & 3：电脑本地 OCR 识别文字及坐标 */
  readonly runLocalOcr?:
    | ((attachments: readonly UploadedAttachmentRecord[]) => Promise<readonly LocalOcrLine[]>)
    | undefined;
  /** 路径 3（`blockImages=true`）：把本地 OCR 文本按组织敏感规则替换后再交给模型 */
  readonly redactOcrText?: ((text: string) => Promise<string> | string) | undefined;
  /** 从（脱敏后的）OCR 文本抽取结构化字段 */
  readonly extractFromOcrText?:
    | ((
        template: SkillFormTemplate,
        lines: readonly LocalOcrLine[],
      ) => Promise<readonly ExtractedFormField[]>)
    | undefined;
  /** 可选：按归一化 bbox 裁剪原图局部区域 */
  readonly cropImageRegion?:
    | ((
        filePath: string,
        bbox: NormalizedBBox,
      ) => Promise<{ readonly mimeType: 'image/png' | 'image/jpeg'; readonly dataB64: string }>)
    | undefined;
  /** 触发桌面标准写文件审批（28 篇 §6.3）；审批通过后由宿主执行 `commitWrite()` */
  readonly requestWriteApproval?:
    | ((input: {
        readonly template: SkillFormTemplate;
        readonly fields: readonly ExtractedFormField[];
        readonly targetSummary: string;
        readonly commitWrite: () => Promise<void>;
      }) => Promise<{ readonly approvalRequestId: string }>)
    | undefined;
  /** 实际写入目标表格/连接器 */
  readonly writeFormTarget?:
    | ((template: SkillFormTemplate, fields: readonly ExtractedFormField[]) => Promise<void>)
    | undefined;
  /** 可选：用户显式勾选“加入资料库”时的回调（默认不调用） */
  readonly onAddToLibrary?:
    ((attachments: readonly UploadedAttachmentRecord[]) => Promise<void>) | undefined;
  readonly nowDate?: (() => Date) | undefined;
}

export interface DesktopMobileFormEngine {
  listTemplates(): readonly SkillFormTemplate[];
  initUpload(payload: UploadInitPayload): UploadInitResult;
  appendUploadChunk(payload: UploadChunkPayload): UploadChunkResult;
  extractForm(payload: FormExtractPayload): Promise<FormExtractResult>;
  getFieldCrop(payload: FormCropPayload): Promise<FormCropResult>;
  submitForm(payload: FormSubmitPayload): Promise<FormSubmitResult>;
}

interface PendingUpload {
  readonly meta: UploadInitPayload;
  readonly chunks: Map<number, Buffer>;
}

interface StoredExtraction {
  readonly extractionId: string;
  readonly template: SkillFormTemplate;
  readonly attachments: readonly UploadedAttachmentRecord[];
  readonly fields: readonly ExtractedFormField[];
}

export function loadSkillFormTemplates(
  skillDirs: readonly string[] = [],
): readonly SkillFormTemplate[] {
  const byId = new Map<string, SkillFormTemplate>();
  for (const builtin of BUILTIN_SAMPLE_FORMS) byId.set(builtin.id, builtin);

  for (const root of skillDirs) {
    if (!existsSync(root)) continue;
    let entries: string[];
    try {
      entries = readdirSync(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const formsDir = join(root, entry, 'forms');
      if (!existsSync(formsDir)) continue;
      let formFiles: string[];
      try {
        formFiles = readdirSync(formsDir).filter((f) => f.endsWith('.form.json'));
      } catch {
        continue;
      }
      for (const file of formFiles) {
        try {
          const parsed = parseSkillFormTemplate(
            JSON.parse(readFileSync(join(formsDir, file), 'utf8')),
          );
          if (parsed) byId.set(parsed.id, parsed);
        } catch {
          // 跳过格式损坏的技能表单声明
        }
      }
    }
  }

  return [...byId.values()];
}

function scoreTemplateAgainstOcr(template: SkillFormTemplate, corpus: string): number {
  const lower = corpus.toLowerCase();
  let score = 0;
  if (lower.includes(template.title.toLowerCase())) score += 5;
  for (const field of template.fields) {
    if (field.label.length >= 2 && lower.includes(field.label.toLowerCase())) {
      score += 3;
    }
  }
  if (template.id.includes('expense') || template.title.includes('报销')) {
    for (const kw of ['发票', '税额', '价税合计', '开票日期', '销售方', '报销', '金额']) {
      if (lower.includes(kw)) score += 2;
    }
  }
  if (template.id.includes('supplier') || template.title.includes('名片')) {
    for (const kw of ['名片', '联系人', '手机', '邮箱', '职位', '公司', '采购', '供应']) {
      if (lower.includes(kw)) score += 2;
    }
  }
  return score;
}

/**
 * 在 `templateId === 'auto'` 时，根据本机 OCR 文本与表单技能声明自动匹配最合适的模板。
 */
export function selectBestFormTemplate(
  templates: readonly SkillFormTemplate[],
  ocrLines: readonly LocalOcrLine[],
): SkillFormTemplate | undefined {
  if (templates.length === 0) return undefined;
  const corpus = ocrLines
    .map((l) => l.text)
    .join('\n')
    .trim();
  if (corpus.length === 0) return templates[0];

  let best = templates[0]!;
  let bestScore = -1;
  for (const tpl of templates) {
    const score = scoreTemplateAgainstOcr(tpl, corpus);
    if (score > bestScore) {
      best = tpl;
      bestScore = score;
    }
  }
  return best;
}

function resolveRecognitionRoute(policy: {
  readonly visionSupported: boolean;
  readonly blockImages: boolean;
}): RecognitionRoute {
  if (policy.blockImages) return 'local_ocr_blocked_images';
  if (!policy.visionSupported) return 'local_ocr_no_vision';
  return 'vision';
}

function mimeToExt(mime: UploadInitPayload['mimeType']): string {
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  return '.jpg';
}

function buildTargetSummary(template: SkillFormTemplate): string {
  if (template.target.kind === 'spreadsheet_append') {
    const path = template.target.path ?? '目标表格';
    const sheet = template.target.sheet ? `（${template.target.sheet}）` : '';
    return `在 ${path}${sheet} 末尾追加 1 行`;
  }
  return `写入连接器 ${template.target.connectorId ?? template.title}`;
}

function buildFallbackCropSvg(label: string, value: string, bbox?: NormalizedBBox): string {
  const safeLabel = label.replace(/[<>&"]/g, '');
  const safeValue = value.replace(/[<>&"]/g, '');
  const regionNote = bbox ? `区域 [${bbox.map((n) => n.toFixed(2)).join(', ')}]` : '原图对应区域';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="64" viewBox="0 0 320 64">` +
    `<rect width="320" height="64" rx="6" fill="#f3f3f3" stroke="#d0d0d0"/>` +
    `<text x="12" y="24" font-size="11" fill="#666666">${safeLabel} · ${regionNote}</text>` +
    `<text x="12" y="46" font-size="14" font-family="monospace" fill="#111111">${safeValue}</text>` +
    `</svg>`;
  return Buffer.from(svg, 'utf8').toString('base64');
}

function defaultExtractFromTemplate(
  template: SkillFormTemplate,
  lines: readonly LocalOcrLine[],
): readonly ExtractedFormField[] {
  const joined = lines.map((l) => l.text).join('\n');
  return template.fields.map((spec) => {
    const matched = lines.find((l) => l.text.includes(spec.label));
    if (matched) {
      const value = matched.text
        .replace(`${spec.label}`, '')
        .replace(/^[:：\s]+/, '')
        .trim();
      return {
        key: spec.key,
        value,
        source: matched.confidence < 0.85 ? 'needs_review' : 'extracted',
        confidence: matched.confidence,
        pageIndex: matched.pageIndex,
        ...(matched.bbox ? { bbox: matched.bbox } : {}),
      };
    }
    if (spec.required) {
      return { key: spec.key, value: '', source: 'missing' };
    }
    return {
      key: spec.key,
      value: joined.length > 0 && spec.allowInfer && spec.options?.[0] ? spec.options[0] : '',
      source: joined.length > 0 && spec.allowInfer && spec.options?.[0] ? 'inferred' : 'missing',
    };
  });
}

export function createDesktopMobileFormEngine(
  options: MobileFormEngineOptions,
): DesktopMobileFormEngine {
  const pendingUploads = new Map<string, PendingUpload>();
  const completedUploads = new Map<string, UploadedAttachmentRecord>();
  const extractions = new Map<string, StoredExtraction>();
  const submittedKeys = new Map<string, FormSubmitResult>();
  const nowDate = options.nowDate ?? (() => new Date());

  const listTemplates = (): readonly SkillFormTemplate[] =>
    loadSkillFormTemplates(options.skillDirs);

  return {
    listTemplates,

    initUpload(payload: UploadInitPayload): UploadInitResult {
      if (
        payload.totalBytes <= 0 ||
        payload.totalBytes > MAX_MOBILE_UPLOAD_BYTES ||
        payload.totalChunks <= 0 ||
        payload.totalChunks > MAX_MOBILE_UPLOAD_CHUNKS
      ) {
        return { uploadId: payload.uploadId, accepted: false };
      }
      pendingUploads.set(payload.uploadId, { meta: payload, chunks: new Map() });
      return { uploadId: payload.uploadId, accepted: true };
    },

    appendUploadChunk(payload: UploadChunkPayload): UploadChunkResult {
      const pending = pendingUploads.get(payload.uploadId);
      if (!pending) {
        throw new Error('UPLOAD_NOT_FOUND');
      }
      if (payload.chunkIndex < 0 || payload.chunkIndex >= pending.meta.totalChunks) {
        throw new Error('INVALID_CHUNK_INDEX');
      }
      pending.chunks.set(payload.chunkIndex, Buffer.from(payload.dataB64, 'base64'));
      const receivedChunks = pending.chunks.size;
      if (receivedChunks < pending.meta.totalChunks) {
        return {
          uploadId: payload.uploadId,
          chunkIndex: payload.chunkIndex,
          receivedChunks,
          completed: false,
        };
      }

      const ordered: Buffer[] = [];
      for (let i = 0; i < pending.meta.totalChunks; i += 1) {
        const part = pending.chunks.get(i);
        if (!part) throw new Error('INCOMPLETE_UPLOAD');
        ordered.push(part);
      }
      const full = Buffer.concat(ordered);
      const actualSha = createHash('sha256').update(full).digest('hex');
      if (actualSha !== pending.meta.sha256Hex.toLowerCase()) {
        pendingUploads.delete(payload.uploadId);
        throw new Error('UPLOAD_SHA256_MISMATCH');
      }

      const safeId = payload.uploadId.replace(/[^A-Za-z0-9_-]/g, '_');
      mkdirSync(options.attachmentsDir, { recursive: true, mode: 0o700 });
      const filePath = join(options.attachmentsDir, `${safeId}${mimeToExt(pending.meta.mimeType)}`);
      writePrivateFile(filePath, full);

      completedUploads.set(payload.uploadId, {
        uploadId: payload.uploadId,
        filePath,
        mimeType: pending.meta.mimeType,
        sha256Hex: actualSha,
        totalBytes: full.length,
        addToLibrary: pending.meta.addToLibrary,
        captureOrder: pending.meta.captureOrder,
        ...(pending.meta.capturedAt ? { capturedAt: pending.meta.capturedAt } : {}),
      });
      pendingUploads.delete(payload.uploadId);

      return {
        uploadId: payload.uploadId,
        chunkIndex: payload.chunkIndex,
        receivedChunks,
        completed: true,
        sha256Verified: true,
      };
    },

    async extractForm(payload: FormExtractPayload): Promise<FormExtractResult> {
      if (payload.uploadIds.length === 0 || payload.uploadIds.length > MAX_MOBILE_UPLOAD_PAGES) {
        throw new Error('INVALID_UPLOAD_BATCH');
      }
      const attachments = payload.uploadIds
        .map((id) => completedUploads.get(id))
        .filter((a): a is UploadedAttachmentRecord => a !== undefined)
        .sort((a, b) => a.captureOrder - b.captureOrder);

      if (attachments.length !== payload.uploadIds.length) {
        throw new Error('ATTACHMENT_NOT_READY');
      }

      const templates = listTemplates();
      const policy = await options.getRecognitionPolicy();
      const recognitionRoute = resolveRecognitionRoute(policy);

      let cachedRawOcrLines: readonly LocalOcrLine[] | undefined;
      const getRawOcrLines = async (): Promise<readonly LocalOcrLine[]> => {
        if (cachedRawOcrLines === undefined) {
          cachedRawOcrLines = options.runLocalOcr ? await options.runLocalOcr(attachments) : [];
        }
        return cachedRawOcrLines;
      };

      const template =
        payload.templateId === 'auto'
          ? selectBestFormTemplate(templates, await getRawOcrLines())
          : templates.find((t) => t.id === payload.templateId);
      if (!template) throw new Error('FORM_TEMPLATE_NOT_FOUND');

      // 仅当用户显式勾选“加入资料库”时才通知资料库索引，默认不入库
      if (payload.addToLibrary && options.onAddToLibrary) {
        await options.onAddToLibrary(attachments);
      }

      let fields: readonly ExtractedFormField[];

      if (recognitionRoute === 'vision') {
        if (options.extractWithVisionModel) {
          fields = await options.extractWithVisionModel(template, attachments);
        } else {
          const ocrLines = await getRawOcrLines();
          fields = options.extractFromOcrText
            ? await options.extractFromOcrText(template, ocrLines)
            : defaultExtractFromTemplate(template, ocrLines);
        }
      } else {
        // local_ocr_no_vision 与 local_ocr_blocked_images 两条路径严禁调用读图模型
        const rawLines = await getRawOcrLines();
        const lines: LocalOcrLine[] = [];
        for (const line of rawLines) {
          const text =
            recognitionRoute === 'local_ocr_blocked_images' && options.redactOcrText
              ? await options.redactOcrText(line.text)
              : line.text;
          lines.push({ ...line, text });
        }
        fields = options.extractFromOcrText
          ? await options.extractFromOcrText(template, lines)
          : defaultExtractFromTemplate(template, lines);
      }

      const validation = validateExtractedForm(template, fields, nowDate());
      const extractionId = `ext_${randomBytes(8).toString('hex')}`;
      extractions.set(extractionId, { extractionId, template, attachments, fields });

      return {
        extractionId,
        template,
        recognitionRoute,
        routeNotice: ROUTE_NOTICES[recognitionRoute],
        pageCount: attachments.length,
        fields,
        validation,
      };
    },

    async getFieldCrop(payload: FormCropPayload): Promise<FormCropResult> {
      const ext = extractions.get(payload.extractionId);
      if (!ext) throw new Error('EXTRACTION_NOT_FOUND');
      const field = ext.fields.find((f) => f.key === payload.fieldKey);
      const spec = ext.template.fields.find((s) => s.key === payload.fieldKey);
      if (!field || !spec) throw new Error('FIELD_NOT_FOUND');

      const pageIndex = field.pageIndex ?? 0;
      const attachment = ext.attachments[pageIndex] ?? ext.attachments[0];
      if (attachment && field.bbox && options.cropImageRegion) {
        const cropped = await options.cropImageRegion(attachment.filePath, field.bbox);
        return {
          extractionId: payload.extractionId,
          fieldKey: payload.fieldKey,
          pageIndex,
          bbox: field.bbox,
          mimeType: cropped.mimeType,
          dataB64: cropped.dataB64,
          caption: `原图第 ${pageIndex + 1} 页 · ${spec.label}`,
        };
      }

      return {
        extractionId: payload.extractionId,
        fieldKey: payload.fieldKey,
        pageIndex,
        ...(field.bbox ? { bbox: field.bbox } : {}),
        mimeType: 'image/svg+xml',
        dataB64: buildFallbackCropSvg(spec.label, field.value || '（空）', field.bbox),
        caption: `原图第 ${pageIndex + 1} 页 · ${spec.label}`,
      };
    },

    async submitForm(payload: FormSubmitPayload): Promise<FormSubmitResult> {
      const cached = submittedKeys.get(payload.idempotencyKey);
      if (cached) return cached;

      const template = listTemplates().find((t) => t.id === payload.templateId);
      if (!template) throw new Error('FORM_TEMPLATE_NOT_FOUND');

      // 桌面端强制复验，绝不信任客户端校验结果
      const validation = validateExtractedForm(template, payload.fields, nowDate());
      if (!validation.canSubmit) {
        return {
          status: 'blocked',
          blockingIssues: validation.issues,
        };
      }

      const targetSummary = buildTargetSummary(template);
      const commitWrite = async (): Promise<void> => {
        if (options.writeFormTarget) {
          await options.writeFormTarget(template, payload.fields);
        }
      };

      if (options.requestWriteApproval) {
        const { approvalRequestId } = await options.requestWriteApproval({
          template,
          fields: payload.fields,
          targetSummary,
          commitWrite,
        });
        const pendingResult: FormSubmitResult = {
          status: 'pending_approval',
          approvalRequestId,
          targetSummary,
        };
        submittedKeys.set(payload.idempotencyKey, pendingResult);
        return pendingResult;
      }

      await commitWrite();
      const writtenResult: FormSubmitResult = {
        status: 'written',
        targetSummary,
      };
      submittedKeys.set(payload.idempotencyKey, writtenResult);
      return writtenResult;
    },
  };
}
