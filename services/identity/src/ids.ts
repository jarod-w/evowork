import { createHash, randomBytes } from 'node:crypto';

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString('base64url')}`;
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** refresh / email token 只存哈希。原文只走一次响应或邮件。 */
export function randomSecret(): string {
  return randomBytes(24).toString('base64url');
}

/** 去掉 0/O/1/I，避免客户照着念的时候念错。32 个字符，256 能整除，没有取模偏差。 */
const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomInviteCode(): string {
  const bytes = randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += INVITE_CODE_ALPHABET[bytes[i]! % INVITE_CODE_ALPHABET.length];
  }
  return raw;
}

export function normalizeInviteCode(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase();
}

export function inviteCodeIsWellFormed(raw: string): boolean {
  return raw.length === 8 && [...raw].every((ch) => INVITE_CODE_ALPHABET.includes(ch));
}

export function formatInviteCode(raw: string): string {
  return raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}
