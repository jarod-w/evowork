// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { SAMPLE_TRAVEL_EXPENSE_FORM } from '@evowork/mobile-protocol';
import { openStore } from '@evowork/store';

import {
  classifyAutomationNoticeEvent,
  createDesktopNotificationStore,
  createGatewayFormExtractors,
  createSensitiveOcrRedactor,
  createSpreadsheetFormWriter,
  expandUserPath,
  notifyRelayPush,
  notifyRelayRevoke,
  mobileTaskInput,
  mobileApproval,
  ocrPageToLines,
  parseExtractedFieldsJson,
  relayHttpOriginFromWs,
} from '../src/main/mobile-desktop-adapters.js';

describe('mobile-desktop-adapters', () => {
  it('手机任务使用指定项目与可用模型，并保持请求批准', () => {
    const task = { prompt: '处理草稿', projectId: 'p1', approvalPolicy: 'ask' } as const;
    expect(mobileTaskInput(task, [{ id: 'blocked', denied: '不可用' }, { id: 'active' }])).toEqual({
      text: task.prompt,
      workspaceId: 'p1',
      modeId: 'request-approval',
      modelId: 'active',
    });
    expect(() => mobileTaskInput(task, [])).toThrow('NO_AVAILABLE_MODEL');
  });

  it('手机审批卡显示文件改动和项目范围', () => {
    const card = mobileApproval({
      id: 'approval-1',
      threadId: 'task-1',
      kind: 'fileChange',
      changes: [{ path: 'notes.txt', kind: 'update', outsideWorkspace: true }],
      allowAcceptForSession: false,
    });
    expect(card).toMatchObject({
      taskId: 'task-1',
      approvalRequestId: 'approval-1',
      kind: 'file_write',
    });
    expect(card.detail).toContain('notes.txt');
    expect(card.detail).toContain('工作空间之外');
  });

  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('redacts Chinese ID card, mobile phone, and email via @evowork/sensitive while preserving invoice amounts', () => {
    const redact = createSensitiveOcrRedactor();
    const raw =
      '开票日期 2026-12-18 价税合计 600.00 手机号 13812345678 邮箱 finance@example.com 身份证 11010519491231002X';
    const masked = redact(raw);

    expect(masked).not.toContain('13812345678');
    expect(masked).not.toContain('11010519491231002X');
    expect(masked).not.toContain('finance@example.com');
    expect(masked).toContain('2026-12-18');
    expect(masked).toContain('600.00');
  });

  it('appends verified form rows to CSV with header creation and RFC 4180 escaping', async () => {
    const home = mkdtempSync(join(tmpdir(), 'evowork-form-writer-'));
    tempDirs.push(home);

    const csvTemplate = {
      ...SAMPLE_TRAVEL_EXPENSE_FORM,
      target: {
        kind: 'spreadsheet_append' as const,
        path: '~/财务/报销台账.csv',
      },
    };
    const writer = createSpreadsheetFormWriter({ home });

    await writer(csvTemplate, [
      { key: 'invoice_type', value: '电子普票', source: 'extracted' },
      { key: 'invoice_date', value: '2026-12-18', source: 'extracted' },
      { key: 'seller', value: '上海"锦江",酒店', source: 'extracted' },
      { key: 'invoice_no', value: '24312000000012345678', source: 'extracted' },
      { key: 'amount_excl_tax', value: '566.04', source: 'extracted' },
      { key: 'tax_amount', value: '33.96', source: 'extracted' },
      { key: 'total_amount', value: '600.00', source: 'extracted' },
      { key: 'category', value: '住宿费', source: 'inferred' },
      { key: 'reason', value: '杭州客户现场实施', source: 'extracted' },
    ]);

    const filePath = expandUserPath('~/财务/报销台账.csv', home);
    const lines = readFileSync(filePath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('开票日期,销售方,发票号码');
    expect(lines[1]).toContain('"上海""锦江"",酒店"');
    expect(lines[1]).toContain('杭州客户现场实施');
  });

  it('derives relay HTTP origin and dispatches revoke and sanitized push notifications', async () => {
    expect(relayHttpOriginFromWs('wss://relay.evowork.cn:9443/v1/relay')).toBe(
      'https://relay.evowork.cn:9443',
    );
    expect(relayHttpOriginFromWs('ws://127.0.0.1:8795/v1/relay')).toBe('http://127.0.0.1:8795');

    const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    expect(
      await notifyRelayRevoke({
        relayUrl: 'wss://relay.evowork.cn/v1/relay',
        internalSecret: 'sec_1',
        deviceId: 'dev_ios_1',
        fetchFn: fetchMock as unknown as typeof fetch,
      }),
    ).toBe(true);

    expect(
      await notifyRelayPush({
        relayUrl: 'wss://relay.evowork.cn/v1/relay',
        accessToken: 'jwt_1',
        targetMobileDeviceId: 'dev_ios_1',
        eventType: 'approval',
        displayTitle: '整理 Q4 报价表',
        taskId: 'task_1',
        fetchFn: fetchMock as unknown as typeof fetch,
      }),
    ).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('groups OCR words into lines with union normalized bboxes and classifies automation notices', () => {
    const lines = ocrPageToLines(
      {
        page: 1,
        state: 'complete',
        source: 'ocr',
        text: '价税合计 600.00\n开票日期 2026-12-18',
        words: [
          { text: '价税合计', confidence: 96, box: [0.1, 0.2, 0.15, 0.04] },
          { text: '600.00', confidence: 94, box: [0.28, 0.205, 0.12, 0.04] },
          { text: '开票日期', confidence: 92, box: [0.1, 0.35, 0.15, 0.04] },
          { text: '2026-12-18', confidence: 98, box: [0.27, 0.35, 0.18, 0.04] },
        ],
      },
      0,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]?.text).toBe('价税合计 600.00');
    expect(lines[0]?.bbox?.[0]).toBeCloseTo(0.1);
    expect(lines[0]?.bbox?.[2]).toBeCloseTo(0.3);
    expect(lines[0]?.confidence).toBeCloseTo(0.95);

    expect(classifyAutomationNoticeEvent('「日报」已因预算耗尽暂停')).toBe('budget_exhausted');
    expect(classifyAutomationNoticeEvent('「周报」本次触发被跳过')).toBe('trigger_skipped');
    expect(classifyAutomationNoticeEvent('「同步」已暂停：工作空间路径不存在')).toBe(
      'automation_paused',
    );
  });

  it('extracts form fields via gateway SSE (vision & OCR) with strict anti-hallucination and bbox backfill', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'evowork-gw-extract-'));
    tempDirs.push(dir);
    const imgPath = join(dir, 'invoice.jpg');
    writeFileSync(imgPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const modelPayload = JSON.stringify({
      fields: [
        { key: 'invoice_type', value: '电子普票', source: 'extracted', confidence: 0.96 },
        { key: 'invoice_date', value: '2026-12-18', source: 'extracted', confidence: 0.95 },
        // allowInfer=false 但模型标了 inferred -> 必须降级为 needs_review
        { key: 'seller', value: '上海锦江酒店', source: 'inferred', confidence: 0.9 },
        // 置信度低于 0.8 -> 必须标 needs_review
        { key: 'invoice_no', value: '24312000000012345678', source: 'extracted', confidence: 0.65 },
        { key: 'amount_excl_tax', value: '566.04', source: 'extracted', confidence: 0.99 },
        { key: 'tax_amount', value: '33.96', source: 'extracted', confidence: 0.99 },
        { key: 'total_amount', value: '600.00', source: 'extracted', confidence: 0.99 },
        { key: 'category', value: '住宿费', source: 'inferred', confidence: 0.92 },
        // 故意不返回 reason（必填）-> 必须强制标 missing 且值置空
      ],
    });
    const sseBody = [
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: modelPayload.slice(0, 40) })}`,
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: modelPayload.slice(40) })}`,
      'data: [DONE]',
      '',
    ].join('\n');

    const capturedBodies: string[] = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      capturedBodies.push(String(init?.body ?? ''));
      return new Response(sseBody, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const extractors = createGatewayFormExtractors({
      resolveGateway: async () => ({
        baseUrl: 'http://127.0.0.1:8787',
        token: 'gw_tok',
        visionModel: 'vision-1',
        textModel: 'text-1',
      }),
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    // 1. 读图路径：请求包含 input_image
    const visionFields = await extractors.extractWithVisionModel(SAMPLE_TRAVEL_EXPENSE_FORM, [
      {
        uploadId: 'up_1',
        filePath: imgPath,
        mimeType: 'image/jpeg',
        sha256Hex: 'abc',
        totalBytes: 4,
        addToLibrary: false,
        captureOrder: 0,
      },
    ]);
    expect(capturedBodies[0]).toContain('input_image');
    expect(visionFields.find((f) => f.key === 'seller')?.source).toBe('needs_review');
    expect(visionFields.find((f) => f.key === 'invoice_no')?.source).toBe('needs_review');
    expect(visionFields.find((f) => f.key === 'category')?.source).toBe('inferred');
    expect(visionFields.find((f) => f.key === 'reason')).toEqual({
      key: 'reason',
      value: '',
      source: 'missing',
    });

    // 2. OCR 文本路径：绝不发送 input_image，并自动从 OCR 行回填 bbox
    const ocrFields = await extractors.extractFromOcrText(SAMPLE_TRAVEL_EXPENSE_FORM, [
      { text: '价税合计 600.00', pageIndex: 0, confidence: 0.98, bbox: [0.1, 0.2, 0.3, 0.04] },
    ]);
    expect(capturedBodies[1]).not.toContain('input_image');
    expect(ocrFields.find((f) => f.key === 'total_amount')?.bbox).toEqual([0.1, 0.2, 0.3, 0.04]);

    // 3. 枚举值非法时强制 needs_review
    const badEnum = parseExtractedFieldsJson(
      JSON.stringify({ fields: [{ key: 'category', value: '未知分类', source: 'extracted' }] }),
      SAMPLE_TRAVEL_EXPENSE_FORM,
    );
    expect(badEnum.find((f) => f.key === 'category')?.source).toBe('needs_review');
  });

  it('persists desktop mobile inbox notifications in SQLite notification table and marks them read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evowork-notify-db-'));
    tempDirs.push(dir);
    const store = openStore({ path: join(dir, 'state.sqlite') });
    try {
      const notifications = createDesktopNotificationStore(store.db);
      const id1 = notifications.record({
        kind: 'task_completed',
        title: '整理 Q4 报价表',
        threadId: 'thr_1',
        createdAt: 1000,
      });
      notifications.record({
        kind: 'budget_exhausted',
        title: '每日销售汇总',
        automationId: 'auto_1',
        createdAt: 2000,
      });

      const listed = notifications.list(10);
      expect(listed).toHaveLength(2);
      expect(listed[0]?.kind).toBe('budget_exhausted');
      expect(listed[0]?.action).toBe('extend_budget');
      expect(listed[0]?.read).toBe(false);
      expect(listed[1]?.id).toBe(`nt:${id1}`);
      expect(listed[1]?.read).toBe(false);

      notifications.markRead(`nt:${id1}`);
      const after = notifications.list(10);
      expect(after.find((i) => i.id === `nt:${id1}`)?.read).toBe(true);
      expect(after[0]?.read).toBe(false);
    } finally {
      store.close();
    }
  });
});
