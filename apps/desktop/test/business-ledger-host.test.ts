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
    expect(JSON.parse(String(init.body)).source).toBe('agent');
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
    expect(backend).toHaveBeenCalledTimes(1);
  } finally {
    host.close();
    vi.unstubAllGlobals();
  }
});
