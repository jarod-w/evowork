import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

const str = { type: 'string' };
const app = { type: 'string', enum: ['psi.sales-quote', 'psi.inventory', 'psi.purchase'] };
const ownership = {
  scope: {
    type: 'string',
    enum: ['self', 'member', 'others', 'department', 'company', 'visible'],
    description:
      '按用户原意填写。本人用 self，点名其他业务员用 member 并填写 memberName，其他人用 others，本部门用 department，全公司用 company，未指定归属才用 visible。',
  },
  memberName: { type: 'string', description: '指定业务员的完整姓名，仅 member 时填写。' },
};
const scopeRule =
  '点名查同事必须传 scope=member 和 memberName。无权或无法确定归属时只回复提示，禁止改查本人或可见列表、引用历史数据代答。';
const lineBase = {
  itemId: str,
  qty: str,
  price: str,
  taxPct: { type: ['string', 'null'] },
};
const quoteLine = {
  type: 'object',
  properties: { ...lineBase, loss: str, materialRef: str },
  required: Object.keys(lineBase),
  additionalProperties: false,
};
const purchaseLine = {
  type: 'object',
  properties: { ...lineBase, orderId: str },
  required: Object.keys(lineBase),
  additionalProperties: false,
};
const form = {
  ...lineBase,
  partner: str,
};
function tool(name, description, properties, required = Object.keys(properties)) {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
  };
}
const tools = [
  tool(
    'query_finance',
    '查询本期往来、逾期和获准的经营报表。月份格式 YYYY-MM。',
    { period: str },
    [],
  ),
  tool('query_inventory', '查询现存、已占、可用与安全库存', { itemId: str }, []),
  tool('query_partner', '按应用和负责人查往来单位。' + scopeRule, { app, ...ownership }, [
    'app',
    'scope',
  ]),
  tool('query_price_history', '查已成交采购涨幅与红线', { itemId: str }),
  tool(
    'query_documents',
    '按负责人查单据、缺料与履行进度。' + scopeRule,
    { app, itemId: str, ...ownership },
    ['app', 'scope'],
  ),
  tool(
    'calc_quote',
    '内部核价。数量、含税单价和百分数传十进制字符串，税率须确认。精确结果显示在本机工作台。',
    { ...form, loss: str, materialRef: str },
    Object.keys(form),
  ),
  tool('explode_bom', '展开成品备料，计算需求、缺口与整包建议', { itemId: str, qty: str }),
  tool('compare_purchase', '供应商报价比价，税率未知填 null', form),
  tool(
    'draft_quotation',
    '按明确要求建立单行或多行报价草稿（同客户最多 100 行，传 partner + lines 数组或单行字段），不提交。loss 为百分数，materialRef 为核心材料参考价，只用于核对',
    {
      ...form,
      loss: str,
      materialRef: str,
      lines: { type: 'array', items: quoteLine, minItems: 1, maxItems: 100 },
    },
    ['partner'],
  ),
  tool(
    'draft_purchase_order',
    '按明确要求建立单行或多行采购草稿（同供应商最多 100 行，传 partner + lines 数组或单行字段），不下单',
    {
      ...form,
      orderId: str,
      lines: { type: 'array', items: purchaseLine, minItems: 1, maxItems: 100 },
    },
    ['partner'],
  ),
  tool('draft_stock_doc', '按用户提供的实盘数量建立盘点草稿，不过账', {
    itemId: str,
    counted: str,
  }),
  tool(
    'draft_expense',
    '仅起草期间费用，金额 amount 为人民币分的正整数字符串。委外加工费不能作为期间费用。',
    {
      category: { type: 'string', enum: ['人工', '房租水电', '运费', '销售管理', '其他'] },
      amount: str,
      reason: str,
    },
  ),
];
async function call({ name, arguments: input }) {
  if (!tools.some((t) => t.name === name)) throw new Error();
  if (
    (name === 'query_partner' || name === 'query_documents') &&
    !ownership.scope.enum.includes(input?.scope)
  )
    return {
      isError: true,
      content: [{ type: 'text', text: '请按用户指定的查询对象填写 scope。' + scopeRule }],
    };
  const endpoint = new URL(process.env.EVOWORK_LEDGER_ENDPOINT);
  if (endpoint.hostname !== '127.0.0.1' || endpoint.protocol !== 'http:') throw new Error();
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(18000),
    headers: {
      authorization: 'Bearer ' + process.env.EVOWORK_LEDGER_TOKEN,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      op: name,
      input,
      key: randomUUID(),
    }),
  });
  return { isError: !response.ok, content: [{ type: 'text', text: await response.text() }] };
}
const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  let id;
  try {
    const msg = JSON.parse(line);
    id = msg.id;
    if (id === undefined) continue;
    let result;
    switch (msg.method) {
      case 'initialize':
        result = {
          protocolVersion: msg.params.protocolVersion,
          serverInfo: { name: 'business-ledger', version: '1.0.0' },
          capabilities: { tools: {} },
        };
        break;
      case 'tools/list':
        result = { tools };
        break;
      case 'tools/call':
        result = await call(msg.params);
        break;
      case 'ping':
        result = {};
        break;
      default:
        throw new Error();
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
  } catch {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: id ?? null,
        error: { code: -32602, message: '业务工具不可用，请核对参数和企业授权' },
      }) + '\n',
    );
  }
}
