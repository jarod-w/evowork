import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  sales,
  inventory,
  purchase,
  tools,
  type Command,
  type Reply,
} from '@evowork/industrial-runtime';

export function businessLedgerHost(
  credentials: () => { origin: string | undefined; jwt: string | undefined },
  notify: (reply: Reply) => void,
) {
  const secret = randomUUID(),
    stop = new AbortController();
  const environment: NodeJS.ProcessEnv = {};
  async function request(
    { op, input, key, budgetRef }: Command & { budgetRef?: string },
    source: 'agent' | 'ui',
  ) {
    const { origin, jwt } = credentials();
    if (!origin || !jwt || stop.signal.aborted) throw new Error('请重新登录企业工作台');
    const url = new URL('/biz/v1/ledger', origin);
    if (url.protocol !== 'https:') throw new Error('业务服务需要安全连接');
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(15000)]),
      headers: { authorization: 'Bearer ' + jwt, 'content-type': 'application/json' },
      body: JSON.stringify({ op, input, budgetRef, key: key ?? randomUUID(), source }),
    });
    const data = (await response.json()) as Reply & { model?: unknown; error?: string };
    if (!response.ok) throw new Error(data.error ?? '请检查当前授权和业务服务');
    return data;
  }
  const http = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    try {
      if (
        req.method !== 'POST' ||
        req.url !== '/tool' ||
        req.headers.origin ||
        req.headers.authorization !== 'Bearer ' + secret ||
        req.headers.host !== new URL(environment.EVOWORK_LEDGER_ENDPOINT!).host
      )
        throw new Error();
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) throw new Error();
        chunks.push(chunk);
      }
      const { op, input, key } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Command;
      if (!tools.some((t) => t === op)) throw new Error();
      const { model, ...local } = await request({ op, input, ...(key ? { key } : {}) }, 'agent');
      if (local.draft || local.recordId)
        notify({
          ...local,
          app:
            op === 'explode_bom' || op === 'draft_stock_doc'
              ? inventory
              : op === 'compare_purchase' || op === 'draft_purchase_order'
                ? purchase
                : sales,
        });
      // 受控试算只发给工作台。绝不将整个业务响应透传到工具。
      res.end(
        JSON.stringify(
          model ?? { recordId: local.recordId, rowVersion: local.rowVersion, status: 'draft' },
        ),
      );
    } catch {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: '无法办理，请核对字段、权限和企业工作台提示' }));
    }
  });
  return {
    environment,
    call: (p: Command & { budgetRef?: string }) => request(p, 'ui'),
    async start() {
      http.listen(0, '127.0.0.1');
      await once(http, 'listening');
      const addr = http.address();
      if (!addr || typeof addr === 'string') throw new Error('企业工具通道启动失败');
      environment.EVOWORK_LEDGER_ENDPOINT = 'http://127.0.0.1:' + addr.port + '/tool';
      environment.EVOWORK_LEDGER_TOKEN = secret;
    },
    close() {
      stop.abort();
      http.close();
      http.closeAllConnections();
      delete environment.EVOWORK_LEDGER_TOKEN;
    },
  };
}
