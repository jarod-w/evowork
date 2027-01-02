/** @vitest-environment node */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { tools } from '@evowork/industrial-runtime';
import { businessLedgerHost } from '../src/main/business-ledger-host.js';
it('真实 MCP 子进程只能查询、试算与建草稿，受控卡不进入模型上下文', async () => {
  const notify = vi.fn();
  const host = businessLedgerHost(
    () => ({ origin: 'https://business.example.org', jwt: 'enterprise-test' }),
    notify,
  );
  const backend = vi.fn(async (_url: URL, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    if (payload.op === 'link_budget') {
      expect(payload).toMatchObject({
        input: { id: 'expense-1' },
        source: 'ui',
        budgetRef: 'local-budget',
      });
      return Response.json({});
    }
    expect(payload.source).toBe('agent');
    expect(payload.budgetRef).toBeUndefined();
    if (payload.op === 'explode_bom') {
      expect(payload.input).toEqual({ itemId: 'A', qty: '8' });
      const requirements = [{ itemId: 'B', gap: '0', buyQty: '0' }];
      return Response.json({ requirements, model: { status: 'calculated', requirements } });
    }
    if (payload.op === 'draft_expense') return Response.json({ recordId: 'expense-1' });
    if (payload.op === 'query_documents') {
      expect(payload.input).toEqual({
        app: 'psi.sales-quote',
        scope: 'member',
        memberName: '李明',
      });
      return Response.json({
        model: { code: 'SCOPE_DENIED', message: '当前无权查询其他业务员的数据。' },
      });
    }
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer enterprise-test');
    return Response.json({
      model: { needsApproval: true },
      draft: { partner: '甲' },
      calculation: { minimum: '19.52', totalCost: '2400.00' },
    });
  });
  vi.stubGlobal('fetch', backend);
  try {
    await host.start();
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(
          new URL('../../../plugins/connectors/business-ledger-mcp/server.mjs', import.meta.url),
        ),
      ],
      { env: host.environment },
    );
    let data = '';
    child.stdout.on('data', (b) => {
      data += b;
    });
    const done = once(child, 'close');
    const requests = [
      { method: 'tools/list' },
      { method: 'tools/call', params: { name: 'calc_quote', arguments: {} } },
      { method: 'tools/call', params: { name: 'ship', arguments: {} } },
      {
        method: 'tools/call',
        params: {
          name: 'draft_expense',
          arguments: { category: '运费', amount: '199', reason: '寄样' },
        },
      },
      {
        method: 'tools/call',
        params: { name: 'explode_bom', arguments: { itemId: 'A', qty: '8' } },
      },
      {
        method: 'tools/call',
        params: { name: 'query_partner', arguments: { app: 'psi.sales-quote' } },
      },
      {
        method: 'tools/call',
        params: {
          name: 'query_documents',
          arguments: { app: 'psi.sales-quote', scope: 'member', memberName: '李明' },
        },
      },
    ];
    child.stdin.end(
      requests.map((r, id) => JSON.stringify({ jsonrpc: '2.0', id, ...r })).join('\n') + '\n',
    );
    await done;
    const messages = data
      .trim()
      .split('\n')
      .map((r) => JSON.parse(r));
    expect(messages[0].result.tools.map((r: { name: string }) => r.name)).toEqual(tools);
    expect(messages[1].result.content[0].text).toContain('needsApproval');
    expect(messages[2].error).toBeDefined();
    expect(data).not.toMatch(/19\.52|2400|enterprise-test/);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ calculation: expect.objectContaining({ minimum: '19.52' }) }),
    );
    // 缺少归属范围时，不允许连接器发起默认的可见列表查询。
    expect(messages[5].result.isError).toBe(true);
    expect(messages[5].result.content[0].text).toContain('scope');
    expect(JSON.parse(messages[6].result.content[0].text)).toEqual({
      code: 'SCOPE_DENIED',
      message: '当前无权查询其他业务员的数据。',
    });
    expect(backend).toHaveBeenCalledTimes(4);
    expect(JSON.parse(messages[4].result.content[0].text)).toEqual({
      status: 'calculated',
      requirements: [{ itemId: 'B', gap: '0', buyQty: '0' }],
    });
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ app: 'psi.inventory', requirements: expect.any(Array) }),
    );
    expect(messages[3].result.content[0].text).toContain('expense-1');
    await host.attachTask(
      { content: [{ type: 'text', text: '{"recordId":"unknown"}' }] },
      'forged',
    );
    await expect(host.call({ op: 'link_budget', input: { id: 'expense-1' } })).rejects.toThrow();
    await host.attachTask(messages[3].result, 'local-budget');
    await host.attachTask(messages[3].result, 'duplicate');
    expect(backend).toHaveBeenCalledTimes(5);
  } finally {
    host.close();
    vi.unstubAllGlobals();
  }
});

it('主进程归档时只向业务库传元数据，下载检查摘要且不暴露签名地址', async () => {
  const host = businessLedgerHost(
    () => ({ origin: 'https://business.example.org', jwt: 'enterprise-test' }),
    vi.fn(),
  );
  const bytes = new TextEncoder().encode('abc');
  const file = {
    id: 'f',
    name: 'test.csv',
    size: 3,
    sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  };
  let complete = false,
    corrupt = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init: RequestInit) => {
      if (String(url).startsWith('https://bucket.example.org/')) {
        expect(new Headers(init.headers).has('authorization')).toBe(false);
        if (init.method === 'PUT') {
          expect(Buffer.from(init.body as Uint8Array).toString()).toBe('abc');
          return new Response(null);
        }
        return new Response(corrupt ? 'abd' : 'abc', { headers: { 'content-length': '3' } });
      }
      const { op, input } = JSON.parse(String(init.body));
      expect(input).not.toHaveProperty('bytes');
      if (op === 'archive_prepare') expect(input.sha256).toBe(file.sha256);
      if (op === 'archive_ticket')
        return Response.json({
          file,
          ticket: {
            url: 'https://bucket.example.org/f',
            headers: complete ? {} : { 'x-amz-checksum-sha256': 'checksum' },
          },
        });
      if (op === 'archive_finish') complete = true;
      return Response.json({ file });
    }),
  );
  try {
    const input = { id: 'f' };
    await expect(host.call({ op: 'archive_ticket', input })).rejects.toThrow();
    expect(
      await host.call({
        op: 'archive_upload',
        input: { doc: 'd', version: 1, name: file.name, bytes },
      }),
    ).toEqual({ file });
    expect(complete).toBe(true);
    expect(await host.call({ op: 'archive_download', input })).toEqual({ file, bytes });
    corrupt = true;
    await expect(host.call({ op: 'archive_download', input })).rejects.toThrow('校验');
  } finally {
    host.close();
    vi.unstubAllGlobals();
  }
});

it('MCP 工具声明支持单行或多行报价与采购草稿（最多 100 行）', async () => {
  const child = spawn(process.execPath, [
    fileURLToPath(
      new URL('../../../plugins/connectors/business-ledger-mcp/server.mjs', import.meta.url),
    ),
  ]);
  let data = '';
  child.stdout.on('data', (b) => {
    data += b;
  });
  const done = once(child, 'close');
  child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  await done;
  const msg = JSON.parse(data.trim());
  const list = msg.result.tools as {
    name: string;
    inputSchema: { properties: Record<string, { maxItems?: number }> };
  }[];
  for (const name of ['draft_quotation', 'draft_purchase_order']) {
    const t = list.find((item) => item.name === name);
    expect(t?.inputSchema.properties.lines?.maxItems).toBe(100);
  }
});
