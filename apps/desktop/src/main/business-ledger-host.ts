import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  sales,
  finance,
  inventory,
  purchase,
  tools,
  type Command,
  type Reply,
} from '@evowork/industrial-runtime';

export function businessLedgerHost(
  credentials: () => { origin: string | undefined; jwt: string | undefined },
  notify: (reply: Reply) => void,
  transport: typeof fetch = (...args) => fetch(...args),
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
    const response = await transport(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(15000)]),
      headers: { authorization: 'Bearer ' + jwt, 'content-type': 'application/json' },
      body: JSON.stringify({ op, input, budgetRef, key: key ?? randomUUID(), source }),
    });
    const data = (await response.json()) as Reply & {
      model?: unknown;
      error?: string;
      businessHistoryKey?: string;
    };
    if (!response.ok) throw new Error(data.error ?? '请检查当前授权和业务服务');
    return data;
  }
  const pending = new Set<string>();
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
      const { model, businessHistoryKey, ...local } = await request(
        { op, input, ...(key ? { key } : {}) },
        'agent',
      );
      const createdIds = local.records?.length
        ? local.records.map((r) => r.id)
        : local.recordId
          ? [local.recordId]
          : [];
      for (const createdId of createdIds) {
        if (pending.size >= 500) pending.delete(pending.values().next().value!);
        pending.add(createdId);
      }
      if (local.draft || local.recordId || local.requirements)
        notify({
          ...local,
          app:
            op === 'draft_expense'
              ? finance
              : op === 'explode_bom' || op === 'draft_stock_doc'
                ? inventory
                : op === 'compare_purchase' || op === 'draft_purchase_order'
                  ? purchase
                  : sales,
        });
      // 受控试算只发给工作台。绝不将整个业务响应透传到工具。
      res.end(
        JSON.stringify(
          businessHistoryKey
            ? { businessHistoryKey, data: model }
            : (model ?? {
                recordId: local.recordId,
                rowVersion: local.rowVersion,
                ...(local.records ? { records: local.records } : {}),
                status: 'draft',
              }),
        ),
      );
    } catch {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: '无法办理，请核对字段、权限和企业工作台提示' }));
    }
  });
  return {
    environment,
    // 仅用内核已完成的调用结果匹配本机刚创建的草稿。并行任务不共享“当前会话”。
    async attachTask(result: unknown, budgetRef: string) {
      const content = (result as { content?: { type: string; text?: string }[] } | null)?.content;
      if (!Array.isArray(content)) return;
      for (const x of content) {
        if (x.type !== 'text' || !x.text) continue;
        let ids: string[];
        try {
          const parsed = JSON.parse(x.text) as {
            recordId?: string;
            records?: { id?: string }[];
          };
          ids = Array.isArray(parsed.records)
            ? parsed.records.map((r) => r.id).filter((v): v is string => typeof v === 'string')
            : typeof parsed.recordId === 'string'
              ? [parsed.recordId]
              : [];
        } catch {
          continue;
        }
        for (const id of ids) {
          if (!pending.has(id)) continue;
          await request({ op: 'link_budget', input: { id }, budgetRef }, 'ui');
          pending.delete(id);
        }
      }
    },
    async call(p: Command & { budgetRef?: string }) {
      if (['link_budget', 'archive_ticket', 'archive_finish', 'archive_prepare'].includes(p.op))
        throw new Error('请从工作成果办理附件');
      const upload = p.op === 'archive_upload';
      if (!upload && p.op !== 'archive_download') return request(p, 'ui');
      const bytes = p.input.bytes;
      const hash = (v: Uint8Array) => createHash('sha256').update(v).digest('hex');
      let id = p.input.id;
      if (upload) {
        if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 16777216)
          throw new Error('附件须为 16 MB 以内的非空文件');
        const { doc, version, name } = p.input;
        const prepared = await request(
          {
            op: 'archive_prepare',
            input: { doc, version, name, sha256: hash(bytes), size: bytes.length },
          },
          'ui',
        );
        id = prepared.file?.id;
      }
      const { ticket, file } = await request({ op: 'archive_ticket', input: { id } }, 'ui');
      if (
        !ticket ||
        !file ||
        !ticket.url.startsWith('https://') ||
        upload !== !!ticket.headers['x-amz-checksum-sha256']
      )
        throw new Error('附件暂不可用');
      const response = await fetch(ticket.url, {
        method: upload ? 'PUT' : 'GET',
        redirect: 'error',
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(30000)]),
        ...(upload ? { headers: ticket.headers, body: Buffer.from(bytes as Uint8Array) } : {}),
      }).catch(() => null);
      if (!response?.ok) throw new Error('对象存储连接失败，请稍后重试');
      if (upload) return request({ op: 'archive_finish', input: { id } }, 'ui');
      if (Number(response.headers.get('content-length')) !== file.size)
        throw new Error('附件大小不符');
      const payload = new Uint8Array(await response.arrayBuffer());
      if (hash(payload) !== file.sha256) throw new Error('附件校验失败');
      return { file, bytes: payload };
    },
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
