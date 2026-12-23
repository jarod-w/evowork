// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { SAMPLE_TRAVEL_EXPENSE_FORM } from '@evowork/mobile-protocol';

import {
  createSensitiveOcrRedactor,
  createSpreadsheetFormWriter,
  expandUserPath,
  notifyRelayPush,
  notifyRelayRevoke,
  relayHttpOriginFromWs,
} from '../src/main/mobile-desktop-adapters.js';

describe('mobile-desktop-adapters', () => {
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
});
