import type { UnitPrices } from '@evowork/account';

// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ （积分 / token）
export const flashPeak = { token_in: '0.0002', token_cached: '0.000004', token_out: '0.0008' };
const flashIdle = { token_in: '0.0001', token_cached: '0.000002', token_out: '0.0004' };
export const seedanceFlash = 'doubao-seedance-2-5-flash-261115';
export const seedreamFlash = 'doubao-seedream-5-0-flash-260915';

// 国务院办公厅公布的放假区间。周末补班也按空闲价，按北京时间判断。
const holidays: Record<number, number[][]> = {
  2026: [
    [101, 103],
    [215, 223],
    [404, 406],
    [501, 505],
    [619, 621],
    [925, 927],
    [1001, 1007],
  ],
  2027: [
    [101, 103],
    [205, 213],
    [403, 405],
    [501, 505],
    [609, 609],
    [915, 915],
    [1001, 1007],
  ],
};
export function reservationPrices(
  model: { id: string; provider: string; upstream_model: string; prices: UnitPrices },
  now = new Date(),
): UnitPrices {
  if (
    model.id !== 'deepseek-flash' ||
    model.provider !== 'deepseek' ||
    model.upstream_model !== model.id ||
    !Object.entries(flashPeak).every(
      ([key, price]) => Number(model.prices[key as keyof UnitPrices]) === Number(price),
    )
  )
    return model.prices;
  const local = new Date(now.getTime() + 8 * 3600_000);
  const d = local.getUTCDay(),
    h = local.getUTCHours(),
    md = (local.getUTCMonth() + 1) * 100 + local.getUTCDate();
  const holiday = holidays[local.getUTCFullYear()]?.some(
    ([start, end]) => md >= start! && md <= end!,
  );
  return d > 0 && d < 6 && !holiday && ((h >= 9 && h < 12) || (h >= 14 && h < 18))
    ? model.prices
    : flashIdle;
}

// 方舟无视频输入。仅预占用量按帧估算，结算以供应商返回的 completion_tokens 为准。
export function videoEstimate(seconds: number, resolution: string) {
  return { token_out: seconds * (resolution === '480p' ? 9720 : 21600) };
}

// https://console.volcengine.com/ark/region%3Acn-beijing/docs/model-pricing
export function listModels(keys: { deepseek: string; ark: string }) {
  const ark = 'https://ark.cn-beijing.volces.com/api/v3/';
  return [
    {
      id: 'deepseek-flash',
      displayName: 'DeepSeek Flash',
      provider: 'deepseek',
      kind: 'text',
      baseUrl: 'https://api.deepseek.com',
      apiKey: keys.deepseek,
      prices: flashPeak,
    },
    {
      id: seedreamFlash,
      displayName: 'Seedream 5.0 Flash',
      provider: 'ark-seedream',
      kind: 'image',
      baseUrl: ark,
      apiKey: keys.ark,
      prices: { image: '12' },
    },
    {
      id: seedanceFlash,
      displayName: 'Seedance 2.5 Flash',
      provider: 'ark-seedance',
      kind: 'video',
      baseUrl: ark,
      apiKey: keys.ark,
      prices: { token_out: '0.0046' },
    },
  ].map((m) => ({ ...m, upstreamModel: m.id, enabled: true, rounding: 'ceil' }));
}
