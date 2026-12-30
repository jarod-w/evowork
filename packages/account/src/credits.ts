/** 充值兑换比例与每次模型调用的计价分开。所有金额均为人民币整数分。 */
export const CREDITS_PER_RMB = 100n;
export function creditsForPayment(paidFen: bigint): bigint {
  if (paidFen < 0n) throw new RangeError('充值金额不能为负数');
  return (paidFen * CREDITS_PER_RMB) / 100n;
}

export type CreditUnit =
  'token_in' | 'token_cached' | 'token_out' | 'image' | 'video_second' | 'tts_char';
export type CreditRounding = 'ceil' | 'half_up' | 'floor';
export type UnitPrices = Readonly<Partial<Record<CreditUnit, string>>>;
const scale = 100_000_000n;
/** 30 §4.3 NUMERIC(18,8)。按调用汇总后取整一次，token_in 不包含缓存命中。 */
export function calculateCredits(
  usage: Readonly<Partial<Record<CreditUnit, bigint>>>,
  prices: UnitPrices,
  rounding: CreditRounding,
): bigint {
  let sum = 0n;
  for (const unit of Object.keys(usage) as CreditUnit[]) {
    const qty = usage[unit];
    const rate = prices[unit];
    if (typeof qty !== 'bigint' || qty < 0n) throw new RangeError('无效用量');
    if (qty === 0n) continue;
    if (typeof rate !== 'string' || !/^\d{1,10}(\.\d{1,8})?$/.test(rate))
      throw new RangeError('缺少有效单价 ' + unit);
    const [whole, fraction = ''] = rate.split('.');
    sum += qty * BigInt(whole + fraction.padEnd(8, '0'));
  }
  switch (rounding) {
    case 'ceil':
      return (sum + scale - 1n) / scale;
    case 'half_up':
      return (sum + scale / 2n) / scale;
    case 'floor':
      return sum / scale;
    default:
      throw new RangeError('未指定积分取整方式');
  }
}
