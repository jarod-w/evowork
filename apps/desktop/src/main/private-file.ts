import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';

export class InvalidPrivateFileLink extends Error {
  constructor(options?: ErrorOptions) {
    super('配置或密钥文件的符号链接无法使用，请确认链接指向已有的普通文件后重试。', options);
  }
}

function writeDestination(path: string): string {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return path;
  // Resolve the entire chain before staging. A dangling link must survive a failed save.
  try {
    const target = realpathSync.native(path);
    if (statSync(target).isFile()) return target;
  } catch (cause) {
    throw new InvalidPrivateFileLink({ cause });
  }
  throw new InvalidPrivateFileLink();
}

/** Write beside the destination so a failed write cannot truncate a live config or key file. */
export function writePrivateFile(path: string, contents: string | Buffer): void {
  const destination = writeDestination(path);
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, contents, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}
