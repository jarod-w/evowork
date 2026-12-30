import { Decimal } from 'decimal.js';

// 不修改宿主应用的全局 Decimal 配置。先乘后除，红线比较用交叉乘积。
export const D = Decimal.clone({ precision: 80, rounding: Decimal.ROUND_HALF_UP });
export function value(raw: string, scale = 6, digits = 12) {
  if (
    typeof raw !== 'string' ||
    !/^\d+(?:\.\d+)?$/.test(raw) ||
    raw.split('.')[0]!.length > digits ||
    (raw.split('.')[1]?.length ?? 0) > scale
  )
    throw new RangeError('请输入有效的非负十进制数');
  return new D(raw);
}
export function positive(raw: string, scale = 4, digits = 10) {
  const n = value(raw, scale, digits);
  if (n.isZero()) throw new RangeError('数量必须大于零');
  return n;
}
