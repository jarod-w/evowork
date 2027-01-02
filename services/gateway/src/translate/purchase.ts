import type { ChatMessage } from './to-chat.js';
import type { ChatChunk } from './from-chat.js';

// 正数有理数。数量、单价、折扣与税率均按字符串读取，最终输出前不舍入。
type Value = { n: bigint; d: bigint };
const integer = (n: bigint): Value => ({ n, d: 1n });
const multiply = (a: Value, b: Value): Value => ({ n: a.n * b.n, d: a.d * b.d });
const divide = (a: Value, b: Value): Value => ({ n: a.n * b.d, d: a.d * b.n });
const add = (a: Value, b: Value): Value => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const subtract = (a: Value, b: Value) => add(a, { n: -b.n, d: b.d });
const one = integer(1n);
function decimal(text: string): Value {
  const [whole, frac = ''] = text.replaceAll(',', '').split('.');
  return { n: BigInt(whole! + frac), d: 10n ** BigInt(frac.length) };
}
function format(value: Value, cents = false) {
  const { d } = value;
  let { n } = value;
  if (cents) {
    const units = (n * 200n + d) / (2n * d);
    return String(units / 100n) + '.' + String(units % 100n).padStart(2, '0');
  }
  const whole = String(n / d);
  let fraction = '';
  n %= d;
  // 含税反推可能无限循环。未指定精度时只返回可精确表示的结果。
  while (n && fraction.length < 40) {
    n *= 10n;
    fraction += String(n / d);
    n %= d;
  }
  if (n) return;
  return whole + (fraction ? '.' + fraction : '');
}

const units = new Map<string, { kind: string; size: bigint }>();
function register(kind: string, size: bigint, ...names: string[]) {
  for (const name of names) units.set(name, { kind, size });
}
register('mass', 1n, '克', 'g');
register('mass', 1000n, '千克', '公斤', 'kg');
register('mass', 1000000n, '吨', 't');
register('length', 1n, '毫米', 'mm');
register('length', 10n, '厘米', 'cm');
register('length', 1000n, '米', 'm');
register('length', 1000000n, '千米', '公里', 'km');
register('volume', 1n, '毫升', 'ml', 'mL');
register('volume', 1000n, '升', 'L', 'l');
register('volume', 1000000n, '立方米', 'm³');
for (const name of ['件', '箱', '个', '袋', '台']) register(name, 1n, name);
function convert(value: Value, from: string, to: string) {
  const source = units.get(from),
    target = units.get(to);
  if (!source || !target || source.kind !== target.kind) return;
  return multiply(value, { n: source.size, d: target.size });
}

const number = String.raw`(?:\d{1,15}|\d{1,3}(?:,\d{3}){1,4})(?:\.\d{1,6})?`;
const unit = '(?:' + [...units.keys()].join('|') + ')';
const convertPattern = new RegExp(
  '^(' +
    number +
    ')(' +
    unit +
    ')(?:等于多少|是多少|换算成|换算为|转换为)(' +
    unit +
    ')[?？。,]?只(?:回复|输出|回答)数字[。！]?$',
  'u',
);
const baseAmount = new RegExp(
  '^(?:(不含税|未税|含税)(?:金额|总价)|原价)(?:为)?(' + number + ')元(.*)$',
  'u',
);
const start = new RegExp(
  '^([\\p{Script=Han}A-Za-z]{0,20})(' + number + ')(' + unit + ')[,。]?(.*)$',
  'u',
);
const pricePattern = new RegExp(
  '^每(' + unit + ')(不含税|未税|含税)?(?:单价)?(' + number + ')元(.*)$',
  'u',
);
const perPattern = new RegExp(
  '^(不含税|未税|含税)?单价(' + number + ')元/(' + unit + ')(.*)$',
  'u',
);
const totalPattern = new RegExp(
  '^(两|二|三|四|五|六|七|八|九|十|[2-9]|10)项(?:合计|共|一共|总计)多少(元|' +
    unit +
    ')[?？。]?只(?:回复|输出|回答)数字[。！]?$',
  'u',
);

function clean(text: string) {
  if (/\d\s+\d/u.test(text)) return '';
  return text
    .trim()
    .replace(/^(?:禁止使用任何工具|不要使用工具)[。！]\s*/u, '')
    .replaceAll('，', ',')
    .replaceAll('％', '%')
    .replace(/\s+/gu, '');
}

function discount(text: string) {
  const percent = /^(?:优惠|减免|降价)(\d{1,3}(?:\.\d{1,6})?)%$/u.exec(text);
  if (percent) return subtract(one, divide(decimal(percent[1]!), integer(100n)));
  const match = /^(?:打|折扣)?(\d{1,2}(?:\.\d{1,6})?|[一二三四五六七八九]{1,2})折$/u.exec(text);
  if (!match) return;
  const amount = match[1]!;
  if (/^\d/u.test(amount)) return divide(decimal(amount), integer(10n));
  const digits = Array.from(amount, (c) => '零一二三四五六七八九'.indexOf(c)).join('');
  return decimal('0.' + digits);
}
const targetPattern =
  /^(含税金额|含税总价|价税合计|应付总额|不含税金额|不含税总价|未税金额|税额|折后金额|折后总价|优惠金额|金额|总价|数字)$/u;
function parsePrice(text: string) {
  const base = baseAmount.exec(text);
  if (base)
    return {
      original: decimal(base[2]!),
      basis: base[1],
      tail: base[3]!,
      quantity: undefined,
      unit: undefined,
    };
  const prefix = start.exec(text);
  if (
    !prefix ||
    /约|近|超|余|折|减|退|扣|赠|差|税|费|至少|最多|不足|假如|不含|负|第|每|另加|满|多于|少于/u.test(
      prefix[1]!,
    )
  )
    return;
  const quantity = decimal(prefix[2]!),
    source = prefix[3]!;
  const price = pricePattern.exec(prefix[4]!),
    per = perPattern.exec(prefix[4]!);
  if (!price && !per) return;
  const count = convert(quantity, source, price?.[1] ?? per![3]!);
  if (!count) return;
  const original = multiply(count, decimal(price?.[3] ?? per![2]!));
  const basis = price?.[2] ?? per?.[1];
  const tail = price?.[4] ?? per![4]!;
  return { original, basis, tail, quantity, unit: source };
}

function line(text: string) {
  const parsed = parsePrice(text);
  if (!parsed) return;
  const { original, tail, quantity, unit } = parsed;
  let { basis } = parsed;
  const end = /^(.*)只(?:回复|输出|回答)([^。！]+)[。！]?$/u.exec(tail);
  if (!end || !targetPattern.test(end[2]!)) return;
  let query = end[2]!;
  const suffix = query === '数字' ? '' : '元';
  let charged = original,
    discounted = false,
    cents = false;
  let rate: Value | undefined, freight: Value | undefined;
  const clauses = end[1]!
    .replace(/^[（(](含税|未税|不含税)[）)]/u, ',$1')
    .replace(/^[,。；]/u, '')
    .replace(/[,。；?？]$/u, '');
  for (const part of clauses ? clauses.split(/[,。；]/u) : []) {
    const tax = /^(?:增值税率|税率)(?:为)?(\d{1,3}(?:\.\d{1,6})?)%$/u.exec(part);
    const reduction = /^整单(?:减|优惠)(\d{1,15}(?:\.\d{1,6})?)元$/u.exec(part);
    const fee = /^另加不计税运费(\d{1,15}(?:\.\d{1,6})?)元$/u.exec(part);
    const factor = discount(part);
    const ask = /^(.+?)(?:是多少|多少|为多少)$/u.exec(part);
    if (!basis && /^(含税|不含税|未税)$/u.test(part)) basis = part;
    else if (fee && !freight) freight = decimal(fee[1]!);
    else if (tax && !rate) {
      rate = divide(decimal(tax[1]!), integer(100n));
      if (rate.n > rate.d) return;
    } else if (!discounted && (factor || reduction)) {
      if (factor && (factor.n < 0n || factor.n > factor.d)) return;
      charged = factor ? multiply(original, factor) : subtract(original, decimal(reduction![1]!));
      if (charged.n < 0n) return;
      discounted = true;
    } else if (!cents && /^(?:精确到分|(?:四舍五入)?保留[两二2]位小数|四舍五入到分)$/u.test(part))
      cents = true;
    else if (ask && query === '数字' && targetPattern.test(ask[1]!) && ask[1] !== '数字')
      query = ask[1]!;
    else return;
  }
  if (freight && query !== '应付总额') return;
  const gross =
    ['含税金额', '含税总价', '价税合计'].includes(query) || (query === '应付总额' && !!rate);
  const net = ['未税金额', '不含税金额', '不含税总价'].includes(query);
  let amount = charged,
    kind = 'amount';
  if (rate || gross || net || query === '税额') {
    // 不猜税率、报价是否含税或用户所要的金额口径。
    if (!basis || !rate || (!net && !gross && query !== '税额')) return;
    const untaxed = basis === '含税' ? divide(charged, add(one, rate)) : charged;
    kind = gross ? 'gross' : net ? 'net' : 'tax';
    amount = gross ? multiply(untaxed, add(one, rate)) : net ? untaxed : multiply(untaxed, rate);
  } else {
    if ((query.startsWith('折后') || query === '优惠金额') && !discounted) return;
    if (query === '优惠金额') {
      kind = 'discount';
      amount = subtract(original, charged);
    } else if (basis) kind = basis === '含税' ? 'gross' : 'net';
  }
  if (query === '应付总额') {
    if (basis && basis !== '含税' && !rate) return;
    if (freight) amount = add(amount, freight);
    kind = 'payable';
  }
  return { amount, quantity, unit, suffix, kind, cents };
}

function parseTotal(prompt: string) {
  const sum = totalPattern.exec(prompt);
  if (!sum) return;
  const count = Number(sum[1]) || '零一二三四五六七八九十'.indexOf(sum[1]!.replace('两', '二'));
  return { count, unit: sum[2]! };
}

export function purchaseAnswer(messages: readonly ChatMessage[]) {
  const last = messages.at(-1);
  if (last?.role !== 'user' || typeof last.content !== 'string' || last.content.length > 256)
    return;
  const prompt = clean(last.content);
  const conversion = convertPattern.exec(prompt);
  if (conversion) {
    const result = convert(decimal(conversion[1]!), conversion[2]!, conversion[3]!);
    return result && format(result);
  }
  const single = line(prompt);
  if (single) {
    const value = format(single.amount, single.cents);
    return value === undefined ? undefined : value + single.suffix;
  }
  const sum = parseTotal(prompt);
  if (!sum) return;
  const { count, unit } = sum;
  let afterTotal = false,
    kind: string | undefined;
  let total = integer(0n),
    remaining = count;
  for (let i = messages.length - 2; i >= 0 && remaining > 0; i--) {
    const msg = messages[i]!;
    if (msg.role === 'assistant' && !msg.tool_calls?.length) continue;
    if (msg.role !== 'user' || typeof msg.content !== 'string' || msg.content.length > 256) return;
    const text = clean(msg.content);
    if (remaining === count && unit !== '元' && !afterTotal) {
      const previous = parseTotal(text);
      if (previous?.count === count && previous.unit === '元') {
        afterTotal = true;
        continue;
      }
    }
    const item = line(text);
    if (!item) return;
    if (unit === '元') {
      if (item.cents || (kind !== undefined && kind !== item.kind)) return;
      kind = item.kind;
      total = add(total, item.amount);
    } else {
      if (!item.quantity || !item.unit) return;
      const quantity = convert(item.quantity, item.unit, unit);
      if (!quantity) return;
      total = add(total, quantity);
    }
    remaining--;
  }
  if (!remaining) return format(total);
}

// 只在明确要求单一数值、正常结束且确实返回单一数值时核对。
// 不改变工具/拒答/解释、推理字段、计量或上游的中止语义。
export function checkAmountStream(answer: string) {
  let pending = '',
    active = true;
  return (chunk: ChatChunk): ChatChunk => {
    if (!active || !chunk.choices?.length) return chunk;
    const [choice, ...rest] = chunk.choices;
    if (!choice) return chunk;
    const content = choice.delta?.content ?? '';
    pending += content;
    if (
      !choice.finish_reason &&
      !choice.delta?.tool_calls?.length &&
      !rest.length &&
      pending.length <= 128
    ) {
      if (!content) return chunk;
      return { ...chunk, choices: [{ ...choice, delta: { ...choice.delta, content: null } }] };
    }
    active = false;
    if (!pending) return chunk;
    const numeric =
      /^\s*(?:\*\*)?(?:人民币|[¥￥])?\s*[+-]?(?:\d+|\d{1,3}(?:[,，]\d{3})+)(?:\.\d+)?\s*(?:万?元|万元整|元整|吨|公斤|千克|件|箱|个|袋|台|米|升|克|毫米|厘米|千米|公里|毫升|立方米|kg|g|t|mm|cm|m|km|mL|ml|L|l|m³)?(?:\*\*)?[。.]?\s*$/u.test(
        pending,
      );
    const checked =
      numeric &&
      choice.finish_reason === 'stop' &&
      !choice.delta?.tool_calls?.length &&
      !rest.length;
    return {
      ...chunk,
      choices: [
        { ...choice, delta: { ...choice.delta, content: checked ? answer : pending } },
        ...rest,
      ],
    };
  };
}
