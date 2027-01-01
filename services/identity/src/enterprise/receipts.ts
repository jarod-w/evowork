import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { amount } from './db.js';

export function receiptUsage(requestId: string, input: unknown): Record<string, number> {
  const receipt = z
    .discriminatedUnion('provider', [
      z.strictObject({
        provider: z.literal('deepseek'),
        requestId: z.literal(requestId),
        usage: z.object({
          prompt_tokens: amount,
          prompt_cache_hit_tokens: amount,
          completion_tokens: amount,
        }),
      }),
      z.strictObject({
        provider: z.literal('ark-seedream'),
        requestId: z.literal(requestId),
        usage: z.object({ generated_images: amount }),
      }),
      z.strictObject({
        provider: z.literal('ark-seedance'),
        requestId: z.literal(requestId),
        usage: z.object({ completion_tokens: amount }),
      }),
    ])
    .parse(input);
  if (receipt.provider === 'ark-seedream') return { image: receipt.usage.generated_images };
  if (receipt.provider === 'ark-seedance') return { token_out: receipt.usage.completion_tokens };
  const u = receipt.usage;
  return {
    token_in: amount.parse(u.prompt_tokens - u.prompt_cache_hit_tokens),
    token_cached: u.prompt_cache_hit_tokens,
    token_out: u.completion_tokens,
  };
}

// 受信任的对账进程在目录外写完后原子改名。只按平台请求 UUID 读取，无对外写入口。
export function receiptLookup(directory: string) {
  if (!isAbsolute(directory)) throw Error('账单目录必须为绝对路径');
  return async (requestId: string) => {
    z.uuidv4().parse(requestId);
    const file = await open(
      join(directory, requestId + '.json'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
    if (!file) return;
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 16384) throw Error('账单文件无效');
      return receiptUsage(requestId, JSON.parse(await file.readFile('utf8')));
    } finally {
      await file.close();
    }
  };
}
