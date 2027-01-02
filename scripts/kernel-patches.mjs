import { join } from 'node:path';

// 只有已发货的精确版本需要旧实现。未知提交必须接受上游检查。
export const RELEASE_KERNEL = 'd583e73c4d1204f1e9f654ef87065e9f0dd07ac7';

export function patchDirectory(root, commit) {
  const dir = join(root, 'patches', 'evowork');
  return commit === RELEASE_KERNEL ? join(dir, RELEASE_KERNEL.slice(0, 12)) : dir;
}
