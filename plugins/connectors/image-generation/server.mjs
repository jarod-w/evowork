/** Stdio MCP transport. Provider credentials and file bytes never enter this process. */
import { createInterface } from 'node:readline';
const tools = [
  {
    name: 'image_generate',
    description:
      '生成一张 AI 图片。由本机检查本任务的上传与费用授权，未授权或额度用完时询问，完成后返回真实 PNG 产物与 imageRef。禁止自动重试付费请求。',
    inputSchema: {
      type: 'object',
      properties: { prompt: { type: 'string', minLength: 1, maxLength: 8000 } },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'image_edit',
    description:
      '单图编辑传 imageRef，多图融合传有序 imageRefs（2–4 张），二选一。需求明确时直接调用一次，prompt 按图号简述用途及约束。要求统一风格时指定用目标媒介重绘各主体的边缘和质感。仅限用户选图或本任务图片工具引用，拒绝路径或 URL。本机确认上传及费用，保留原图，输出一张新图。禁止自动重试。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', minLength: 1, maxLength: 8000 },
        imageRef: { type: 'string', minLength: 1 },
        imageRefs: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          minItems: 2,
          maxItems: 4,
          uniqueItems: true,
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
];
function send(id, result, error) {
  process.stdout.write(
    JSON.stringify({ jsonrpc: '2.0', id, ...(error ? { error } : { result }) }) + '\n',
  );
}
async function dispatch(message) {
  if (message.id === undefined) return;
  if (message.method === 'initialize')
    return send(message.id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'evowork-image-generation', version: '1.0.0' },
    });
  if (message.method === 'ping') return send(message.id, {});
  if (message.method === 'tools/list') return send(message.id, { tools });
  if (message.method !== 'tools/call')
    return send(message.id, null, { code: -32601, message: 'Unknown method' });
  try {
    const params = message.params ?? {},
      meta = params._meta ?? {};
    if (
      !tools.some((t) => t.name === params.name) ||
      typeof meta.threadId !== 'string' ||
      typeof meta.sessionId !== 'string'
    )
      throw new Error('IMAGE_CONTEXT_DENIED');
    const response = await fetch(process.env.EVOWORK_IMAGE_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.EVOWORK_IMAGE_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        threadId: meta.threadId,
        sessionId: meta.sessionId,
        name: params.name,
        arguments: params.arguments,
      }),
      signal: AbortSignal.timeout(600_000),
      redirect: 'error',
    });
    const result = await response.json();
    send(message.id, {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
      ...(response.ok && result.status === 'completed' ? {} : { isError: true }),
    });
  } catch {
    send(message.id, {
      content: [
        {
          type: 'text',
          text: 'IMAGE_CALL_INTERRUPTED：结果可能未知，查看本任务图片操作记录。不要自动重试付费请求。',
        },
      ],
      isError: true,
    });
  }
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', (line) => {
  if (line.length > 65536) return;
  try {
    void dispatch(JSON.parse(line));
  } catch {
    send(null, null, { code: -32700, message: 'Invalid JSON' });
  }
});
