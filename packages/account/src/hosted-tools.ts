export interface KernelToolName {
  readonly name: string;
  readonly namespace: string;
}

/** Chat 函数名的上限（OpenAI 兼容实现普遍照抄这个限制：`^[A-Za-z0-9_-]{1,64}$`） */
const CHAT_NAME_MAX = 64;

/** 32 位 FNV-1a。只用来给超长名字加个不撞的尾巴，不是安全用途 */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** 一个工具在 Chat 那边叫什么。没有命名空间的原名不动 */
export function chatToolName(name: string, namespace?: string): string {
  if (!namespace) return name;
  const joined = `${namespace}__${name}`.replace(/[^A-Za-z0-9_-]/g, '_');
  if (joined.length <= CHAT_NAME_MAX) return joined;
  return `${joined.slice(0, CHAT_NAME_MAX - 9)}_${fnv1a(`${namespace}\0${name}`)}`;
}
