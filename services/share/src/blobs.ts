/**
 * 分享文件的字节存放处。
 *
 * 落盘而不进 sqlite：200MB 的 BLOB 放进行里会让每一次元数据查询都可能把它拖进内存。
 *
 * ## 文件名就是 share id
 *
 * 不带扩展名、不带原始文件名 —— 磁盘上的目录列表也是一处会泄露文件名的地方，
 * 而云端本来就不知道那个名字（见 `schema.ts`）。
 */
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import type { ShareBlobs } from './service.js';

/** share id 只允许这套字符：它直接参与拼路径。 */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function assertSafeId(id: string): void {
  if (!SAFE_ID.test(id)) throw new Error(`不安全的 share id：${id}`);
}

export function fileBlobs(dir: string): ShareBlobs {
  const root = resolve(dir);
  return {
    async put(id, bytes) {
      assertSafeId(id);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, id), bytes);
    },
    async putStream(id, stream, maxBytes) {
      assertSafeId(id);
      await mkdir(root, { recursive: true });
      const tmp = join(root, `.tmp_${id}_${randomBytes(6).toString('hex')}`);
      const handle = await open(tmp, 'wx');
      let sizeBytes = 0;
      let committed = false;
      try {
        for await (const raw of stream) {
          const buf = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
          sizeBytes += buf.byteLength;
          if (sizeBytes > maxBytes) {
            await handle.close();
            await rm(tmp, { force: true });
            return { ok: false, reason: 'too-large' };
          }
          if (buf.byteLength > 0) {
            await handle.write(buf);
          }
        }
        await handle.close();
        await rename(tmp, join(root, id));
        committed = true;
        return { ok: true, sizeBytes };
      } catch (err) {
        if (!committed) {
          await handle.close().catch(() => undefined);
          await rm(tmp, { force: true }).catch(() => undefined);
        }
        throw err;
      }
    },
    async read(id) {
      assertSafeId(id);
      try {
        return new Uint8Array(await readFile(join(root, id)));
      } catch {
        return undefined;
      }
    },
    async remove(id) {
      assertSafeId(id);
      await rm(join(root, id), { force: true });
    },
  };
}

/** 测试用。 */
export function memoryBlobs(): ShareBlobs & { readonly map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>();
  return {
    map,
    put(id, bytes) {
      assertSafeId(id);
      map.set(id, bytes);
      return Promise.resolve();
    },
    read(id) {
      return Promise.resolve(map.get(id));
    },
    remove(id) {
      map.delete(id);
      return Promise.resolve();
    },
  };
}
