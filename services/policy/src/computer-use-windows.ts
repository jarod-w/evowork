import denied from './computer-use-windows.json' with { type: 'json' };
import type { ComputerUseAppKind } from './computer-use.js';

type WindowsAppId =
  | { type: 'package'; aumid: string; packageName: string; entry: string }
  | { type: 'exe'; publisher: string; product: string; binary: string };

/** 不接受路径、控制字符或有歧义的分隔符。身份来自 Helper，不能从显示名推断。 */
export function windowsIdentityPart(value: unknown, binary = false): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.trim() !== value ||
    /[\\/]/.test(value) ||
    /\p{Cc}/u.test(value) ||
    (binary && (!/^.+\.exe$/i.test(value) || /[:*?"<>|]/.test(value)))
  )
    throw new Error('INVALID_WINDOWS_ID');
  return value.toLowerCase();
}

export function parseWindowsAppId(id: string): WindowsAppId | undefined {
  if (typeof id !== 'string' || !id || id.length > 256) return;
  const key = id.toLowerCase();
  const packaged = /^([a-z0-9.-]+)_[a-z0-9]+!([a-z0-9.-]+)$/.exec(key);
  if (packaged)
    return { type: 'package', aumid: key, packageName: packaged[1]!, entry: packaged[2]! };
  const unsigned = /^unsigned:([0-9a-f]{64})\/(.+)$/u.exec(key);
  if (unsigned) {
    try {
      return {
        type: 'exe',
        publisher: '',
        product: '',
        binary: windowsIdentityPart(unsigned[2], true),
      };
    } catch {
      return;
    }
  }
  if (!key.startsWith('exe:')) return;
  const parts = key.slice(4).split('/');
  if (parts.length !== 3) return;
  try {
    return {
      type: 'exe',
      publisher: windowsIdentityPart(parts[0]),
      product: windowsIdentityPart(parts[1]),
      binary: windowsIdentityPart(parts[2], true),
    };
  } catch {
    return;
  }
}

// 27 §6.2。资源管理器在窗口类与 Shell 位置重验通过前整体拒绝。
const restricted = new Map<string, ComputerUseAppKind>();
for (const [kind, names] of Object.entries(denied))
  for (const name of names) restricted.set(name, kind as ComputerUseAppKind);

export function windowsAppKind(id: string): ComputerUseAppKind {
  const parsed = parseWindowsAppId(id);
  if (!parsed) return 'unknown';
  // 与原生 restricted 相同。包入口和产品名也可能直接标明受限组件。
  const names =
    parsed.type === 'package'
      ? [parsed.packageName, parsed.entry]
      : [parsed.binary, parsed.product];
  for (const name of names) {
    const kind = restricted.get(name.replaceAll(' ', '').replace(/\.exe$/u, ''));
    if (kind) return kind;
  }
  return 'ordinary';
}
