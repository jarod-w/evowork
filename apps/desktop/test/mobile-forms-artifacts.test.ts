// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { SAMPLE_TRAVEL_EXPENSE_FORM } from '@evowork/mobile-protocol';

import { createDesktopMobileArtifactService } from '../src/main/mobile-artifacts.js';
import {
  createDesktopMobileFormEngine,
  loadSkillFormTemplates,
  selectBestFormTemplate,
} from '../src/main/mobile-forms.js';

describe('DesktopMobileFormEngine (Phase 2)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function makeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'evowork-mobile-forms-'));
    tempDirs.push(dir);
    return dir;
  }

  function uploadSamplePhoto(
    engine: ReturnType<typeof createDesktopMobileFormEngine>,
    uploadId: string,
    bytes: Buffer,
    addToLibrary = false,
  ): void {
    const sha = createHash('sha256').update(bytes).digest('hex');
    const half = Math.ceil(bytes.length / 2);
    expect(
      engine.initUpload({
        uploadId,
        mimeType: 'image/jpeg',
        totalBytes: bytes.length,
        totalChunks: 2,
        sha256Hex: sha,
        addToLibrary,
        captureOrder: 0,
      }).accepted,
    ).toBe(true);
    expect(
      engine.appendUploadChunk({
        uploadId,
        chunkIndex: 0,
        dataB64: bytes.subarray(0, half).toString('base64'),
      }).completed,
    ).toBe(false);
    const done = engine.appendUploadChunk({
      uploadId,
      chunkIndex: 1,
      dataB64: bytes.subarray(half).toString('base64'),
    });
    expect(done.completed).toBe(true);
    expect(done.sha256Verified).toBe(true);
  }

  it('loads skill forms/*.form.json alongside the 2 builtin sample templates (M-Q4 / M-Q9)', () => {
    const root = makeDir();
    const skillFormsDir = join(root, 'visitor-desk', 'forms');
    mkdirSync(skillFormsDir, { recursive: true });
    writeFileSync(
      join(skillFormsDir, 'visitor.form.json'),
      JSON.stringify({
        id: 'visitor-checkin-v1',
        title: '访客登记表',
        skillId: 'visitor-desk',
        skillTitle: '前台访客助手',
        fields: [{ key: 'name', label: '姓名', type: 'string', required: true, allowInfer: false }],
        validations: [],
        target: { kind: 'spreadsheet_append', path: '~/行政/访客登记.xlsx', sheet: '登记' },
      }),
    );

    const templates = loadSkillFormTemplates([root]);
    expect(templates.map((t) => t.id)).toEqual(
      expect.arrayContaining(['travel-expense-v1', 'supplier-card-v1', 'visitor-checkin-v1']),
    );
  });

  it('enforces SD-Q12 blockImages route: never calls vision model and redacts OCR text before extraction', async () => {
    const dir = makeDir();
    const visionSpy = vi.fn();
    const redactSpy = vi.fn((text: string) => text.replace(/310101199001011234/g, '[ID_REDACTED]'));
    const ocrModelSpy = vi.fn(async (_tpl, lines: readonly { text: string }[]) => {
      // 模型绝对看不到原始身份证号
      expect(lines.map((l) => l.text).join('\n')).not.toContain('310101199001011234');
      expect(lines.map((l) => l.text).join('\n')).toContain('[ID_REDACTED]');
      return [
        { key: 'invoice_date', value: '2026-12-18', source: 'extracted' as const },
        { key: 'seller', value: '上海锦江之星酒店', source: 'extracted' as const },
        {
          key: 'invoice_no',
          value: '24312000000012345?78',
          source: 'needs_review' as const,
          pageIndex: 0,
          bbox: [0.1, 0.2, 0.5, 0.08] as const,
        },
        { key: 'amount_excl_tax', value: '566.04', source: 'extracted' as const },
        { key: 'tax_amount', value: '33.96', source: 'extracted' as const },
        { key: 'total_amount', value: '600.00', source: 'extracted' as const },
        { key: 'reason', value: '', source: 'missing' as const },
      ];
    });

    const writeSpy = vi.fn(async () => undefined);
    let pendingCommit: (() => Promise<void>) | undefined;

    const engine = createDesktopMobileFormEngine({
      attachmentsDir: join(dir, 'attachments'),
      getRecognitionPolicy: async () => ({ visionSupported: true, blockImages: true }),
      extractWithVisionModel: visionSpy,
      runLocalOcr: async () => [
        {
          text: '发票号码 24312000000012345?78 身份证 310101199001011234',
          pageIndex: 0,
          confidence: 0.72,
          bbox: [0.1, 0.2, 0.5, 0.08],
        },
      ],
      redactOcrText: redactSpy,
      extractFromOcrText: ocrModelSpy,
      requestWriteApproval: async ({ commitWrite }) => {
        pendingCommit = commitWrite;
        return { approvalRequestId: 'apr_form_1' };
      },
      writeFormTarget: writeSpy,
      nowDate: () => new Date('2026-12-23T00:00:00Z'),
    });

    uploadSamplePhoto(engine, 'up_1', Buffer.from('FAKE_JPEG_DATA_FOR_INVOICE_123456'));

    const extracted = await engine.extractForm({
      uploadIds: ['up_1'],
      templateId: SAMPLE_TRAVEL_EXPENSE_FORM.id,
      addToLibrary: false,
    });

    expect(extracted.recognitionRoute).toBe('local_ocr_blocked_images');
    expect(extracted.routeNotice).toContain('不允许向模型发送图片');
    expect(visionSpy).not.toHaveBeenCalled();
    expect(redactSpy).toHaveBeenCalled();
    expect(extracted.validation.canSubmit).toBe(false);
    expect(extracted.validation.blockingCount).toBe(2);

    // 拉取模糊字段的原图局部裁剪预览
    const crop = await engine.getFieldCrop({
      extractionId: extracted.extractionId,
      fieldKey: 'invoice_no',
    });
    expect(crop.pageIndex).toBe(0);
    expect(crop.dataB64.length).toBeGreaterThan(20);

    // 未修复前桌面端强制阻断提交
    const blocked = await engine.submitForm({
      extractionId: extracted.extractionId,
      templateId: SAMPLE_TRAVEL_EXPENSE_FORM.id,
      fields: extracted.fields,
      idempotencyKey: 'k_blocked',
    });
    expect(blocked.status).toBe('blocked');
    expect(writeSpy).not.toHaveBeenCalled();

    // 修复模糊字段与空必填后提交 -> 触发写文件审批
    const fixedFields = extracted.fields.map((f) =>
      f.key === 'invoice_no'
        ? { ...f, value: '24312000000012345678', source: 'extracted' as const }
        : f.key === 'reason'
          ? { ...f, value: '杭州客户现场实施', source: 'extracted' as const }
          : f,
    );
    const submitted = await engine.submitForm({
      extractionId: extracted.extractionId,
      templateId: SAMPLE_TRAVEL_EXPENSE_FORM.id,
      fields: fixedFields,
      idempotencyKey: 'k_ok_1',
    });
    expect(submitted.status).toBe('pending_approval');
    expect(submitted.approvalRequestId).toBe('apr_form_1');
    expect(writeSpy).not.toHaveBeenCalled();

    // 审批通过后才真正落盘写入
    await pendingCommit?.();
    expect(writeSpy).toHaveBeenCalledTimes(1);
  });
});

describe('DesktopMobileArtifactService (Phase 2)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('serves read-only table & text previews, share links, and desktop open without sending raw files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'evowork-mobile-artifacts-'));
    tempDirs.push(dir);
    const csvPath = join(dir, 'quotes.csv');
    writeFileSync(
      csvPath,
      '物料,A,B,C\nM-001 铝型材,12.40,11.85,12.10\nM-002 螺栓,0.42,0.39,0.45\nM-003 颗粒,9.80,—,9.55\n',
      'utf8',
    );

    const openSpy = vi.fn(async () => undefined);
    const svc = createDesktopMobileArtifactService({
      desktopName: 'MacBook-Pro-J',
      findArtifact: (id) =>
        id === 'art_quotes'
          ? { id, title: '报价对比.csv', path: csvPath, artifactType: 'spreadsheet' }
          : undefined,
      createShareLink: async () => ({ ok: true, shareUrl: 'https://share.evowork.example/s/abc' }),
      openPathOnDesktop: openSpy,
    });

    const preview = await svc.previewArtifact({ artifactId: 'art_quotes', maxRows: 2 });
    expect(preview.readonlyNotice).toContain('手机不保存文件');
    expect(preview.body.kind).toBe('table');
    if (preview.body.kind === 'table') {
      expect(preview.body.headers).toEqual(['物料', 'A', 'B', 'C']);
      expect(preview.body.rows).toHaveLength(2);
      expect(preview.body.totalRows).toBe(3);
    }

    expect(await svc.shareArtifact('art_quotes')).toEqual({
      ok: true,
      shareUrl: 'https://share.evowork.example/s/abc',
    });
    expect(await svc.openOnDesktop('art_quotes')).toEqual({ ok: true });
    expect(openSpy).toHaveBeenCalledWith(csvPath);
  });

  it('loads built-in travel-expense and supplier-card form manifests from plugins/skills/scan-to-ledger/forms', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const templates = loadSkillFormTemplates([resolve(here, '../../../plugins/skills')]);
    const travel = templates.find((t) => t.id === 'travel-expense-v1');
    const supplier = templates.find((t) => t.id === 'supplier-card-v1');
    expect(travel?.skillId).toBe('scan-to-ledger');
    expect(supplier?.skillId).toBe('scan-to-ledger');
    expect(travel?.fields.length).toBeGreaterThanOrEqual(8);
    expect(supplier?.fields.length).toBeGreaterThanOrEqual(5);

    const pickedSupplier = selectBestFormTemplate(templates, [
      {
        text: '华东精密制造有限公司 名片 联系人 张敏 职位 采购经理 手机号 13900139000',
        pageIndex: 0,
        confidence: 0.95,
      },
    ]);
    expect(pickedSupplier?.id).toBe('supplier-card-v1');

    const pickedExpense = selectBestFormTemplate(templates, [
      {
        text: '电子发票 开票日期 2026-12-20 销售方 上海酒店 税额 33.96 价税合计 600.00',
        pageIndex: 0,
        confidence: 0.95,
      },
    ]);
    expect(pickedExpense?.id).toBe('travel-expense-v1');
  });
});
