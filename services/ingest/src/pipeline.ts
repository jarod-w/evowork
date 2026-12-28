/**
 * 解析管道的编排（08 §3.2）。
 *
 * ```
 * 拖入/选择 → ① 类型识别 → ② 闸门 → ③ 落盘 uploads/<时间戳-slug>/original.<ext>
 *          → ④ 解析器 → content.md · assets/ · meta.json
 *          → ⑤ 注入 turn/start（路径 + 摘要 + 关键页，**不塞全文**）
 *          → ⑥ 索引进资料库全文
 * ```
 *
 * ## 三条不能松的
 *
 * 1. **没有云端兜底**（K6 / Q3）。office 与 ocr 档缺失时给出"装扩展"或"以原始文件引用"
 *    两个出路，**不存在"那就传到云上解析"这条分支** —— 这个文件里也确实没有任何出网调用。
 * 2. **落盘在工作空间内**（`uploads/`），因此天然在沙箱允许范围内，agent 不需要额外授权。
 *    Ask 模式下这个写入由**服务层**完成（不是 agent），所以不违反只读语义 ——
 *    但 UI 要说明"上传的文件会保存到工作空间"（08 §3.5）。
 * 3. **解析进程不出网**。内置解析器是纯计算；外部解析器由 `ExternalParser` 注入，
 *    其实现必须在受限子进程里跑（网络关闭）—— 强制点在 M4 的沙箱，这里是接口约束。
 *    办公档的实现是 `createOfficeParser`：宿主注入解释器，跑 `parsers/office.py`。
 */

import { detectKind, extensionOf } from './detect.js';
import {
  checkArchive,
  checkFileSize,
  checkUploadCount,
  LIMITS,
  type GateRejection,
} from './gates.js';
import { buildInjection, buildPassThrough, type InjectionItem } from './inject.js';
import { parseDelimited, parseJson, parsePlainText, type ParseResult } from './parsers/builtin.js';
import { isDirectoryEntry, listZipEntries, readZipEntry } from './parsers/zip.js';
import { availabilityFor, unparsedMessage, type InputKind, type RuntimeProbe } from './runtime.js';

/** 落盘接口。注入以便测试，也让"写哪儿"这件事只有一处知道。 */
export interface UploadStore {
  /** 建目录并返回相对工作空间的路径（以 `/` 结尾） */
  createUploadDir(slug: string, at: Date): string;
  writeFile(uploadDir: string, relativePath: string, bytes: Uint8Array): void;
  writeText(uploadDir: string, relativePath: string, text: string): void;
}

/**
 * 需要 office / ocr 档的解析器。由宿主注入（它知道怎么起受限子进程）。
 *
 * 没有解析结果时可报告机器码。原因随本次请求传递，避免并发附件串用错误状态。
 */
export interface ExternalParser {
  parse(input: {
    readonly kind: InputKind;
    readonly absolutePath: string;
    readonly timeoutMs: number;
    readonly onFailure?: (code: string) => void;
  }): Promise<ParseResult | undefined>;
}

export interface IngestOptions {
  readonly store: UploadStore;
  readonly probe: RuntimeProbe;
  readonly externalParser?: ExternalParser | undefined;
  readonly now?: (() => Date) | undefined;
}

export interface IngestFile {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

export type IngestOutcome =
  | {
      readonly status: 'parsed';
      readonly fileName: string;
      readonly kind: InputKind;
      readonly uploadDir: string;
      readonly result: ParseResult;
      readonly injection: readonly InjectionItem[];
    }
  | {
      readonly status: 'passthrough';
      readonly fileName: string;
      readonly kind: 'code' | 'image';
      readonly uploadDir: string;
      readonly injection: readonly InjectionItem[];
    }
  | {
      readonly status: 'rejected';
      readonly fileName: string;
      readonly kind: InputKind;
      readonly rejection: GateRejection;
    }
  | {
      /** 运行时缺失。**两个出路**：装扩展，或以原始文件引用（03 §8） */
      readonly status: 'runtime-missing';
      readonly fileName: string;
      readonly kind: InputKind;
      readonly message: string;
      readonly fallback: 'refer-as-raw';
    }
  | {
      /**
       * 扩展装了，但这个文件没解析出内容。
       *
       * **与 `runtime-missing` 分开，因为 UI 要给的东西不一样**：那个要给「安装」按钮，
       * 这个给了也没用 —— 装过了。合并成一种状态的后果 2026-09-06 兑现过一次：
       * 用户装好扩展后拖入 docx，仍然被告知「需要安装本地办公扩展」。
       */
      readonly status: 'unparsed';
      readonly fileName: string;
      readonly kind: InputKind;
      readonly uploadDir: string;
      readonly message: string;
      readonly fallback: 'refer-as-raw';
    };

const HEAD_BYTES = 512;

export function slugify(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '');
  const slug = base
    .replace(/[\s/\\:*?"<>|]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'file';
}

export function timestampOf(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function createIngest(options: IngestOptions) {
  const now = options.now ?? (() => new Date());

  async function ingestOne(file: IngestFile, depth = 0): Promise<IngestOutcome[]> {
    const head = file.bytes.subarray(0, HEAD_BYTES);
    const isZipHead = head[0] === 0x50 && head[1] === 0x4b;
    const zipEntries = isZipHead ? safeListZipPaths(file.bytes) : undefined;
    const kind = detectKind({
      fileName: file.fileName,
      head,
      ...(zipEntries ? { zipEntries } : {}),
    });

    // ② 闸门：大小
    const sizeRejection = checkFileSize(file.bytes.byteLength, file.fileName);
    if (sizeRejection) {
      return [{ status: 'rejected', fileName: file.fileName, kind, rejection: sizeRejection }];
    }

    // 不解析这条路：直接落盘 + Mention / LocalImage
    if (kind === 'code' || kind === 'image') {
      const uploadDir = writeOriginal(file, kind);
      return [
        {
          status: 'passthrough',
          fileName: file.fileName,
          kind,
          uploadDir,
          injection: buildPassThrough(
            kind,
            file.fileName,
            `${uploadDir}original.${extensionOf(file.fileName)}`,
          ),
        },
      ];
    }

    if (kind === 'zip') return ingestArchive(file, depth);

    // ② 闸门：这一档运行时装了没
    const availability = availabilityFor(kind, options.probe);
    if (!availability.available) {
      return [
        {
          status: 'runtime-missing',
          fileName: file.fileName,
          kind,
          message: availability.message ?? '',
          fallback: 'refer-as-raw',
        },
      ];
    }

    const uploadDir = writeOriginal(file, kind);
    let reason: string | undefined;
    const result = await runParser(kind, file, uploadDir, (code) => {
      reason = code;
    });
    if (!result) {
      /*
       * 走到这里意味着**闸门已经放行**（该装的都装了），解析器却没给出内容。
       * 所以这里绝不能再说"需要安装组件" —— 装了的人会被这句话骗去装第二遍。
       * 原来的写法是 `availability.message ?? '这种文件需要额外的本地组件才能解析。'`，
       * 而 `availability.message` 在"装好了"的分支上恒为 undefined，
       * 于是那句兜底文案是**装好之后唯一会出现的一句**。
       */
      return [
        {
          status: 'unparsed',
          fileName: file.fileName,
          kind,
          uploadDir,
          message: unparsedMessage(options.externalParser !== undefined, reason),
          fallback: 'refer-as-raw',
        },
      ];
    }

    // ④ 产出
    options.store.writeText(uploadDir, 'content.md', result.markdown);
    options.store.writeText(uploadDir, 'meta.json', JSON.stringify(result.meta, null, 2));

    return [
      {
        status: 'parsed',
        fileName: file.fileName,
        kind,
        uploadDir,
        result,
        injection: buildInjection({
          fileName: file.fileName,
          uploadDir,
          result,
          // assets/ 里不全是图：xlsx 每个工作表会产一份 csv。把 csv 当 localImage 发给模型，
          // 它拿到的是一张"读不出来的图"，那张表等于没附上
          keyImages: result.assets.filter(isImageAsset).map((a) => `${uploadDir}${a}`),
        }),
      },
    ];
  }

  async function ingestArchive(file: IngestFile, depth: number): Promise<IngestOutcome[]> {
    const buffer = Buffer.from(file.bytes);
    let entries;
    try {
      entries = listZipEntries(buffer).filter((entry) => !isDirectoryEntry(entry));
    } catch (err) {
      return [
        {
          status: 'rejected',
          fileName: file.fileName,
          kind: 'zip',
          rejection: {
            code: 'ARCHIVE_PATH_TRAVERSAL',
            message: err instanceof Error ? err.message : '这个压缩包读不出来。',
          },
        },
      ];
    }

    // **先列后解**：炸弹检查在解压任何一个字节之前完成
    const rejection = checkArchive(entries, depth + 1);
    if (rejection) {
      return [{ status: 'rejected', fileName: file.fileName, kind: 'zip', rejection }];
    }

    const outcomes: IngestOutcome[] = [];
    for (const entry of entries) {
      const bytes = readZipEntry(buffer, entry);
      const name = entry.path.split('/').pop() ?? entry.path;
      outcomes.push(...(await ingestOne({ fileName: name, bytes }, depth + 1)));
    }
    return outcomes;
  }

  async function runParser(
    kind: InputKind,
    file: IngestFile,
    uploadDir: string,
    onFailure: (code: string) => void,
  ): Promise<ParseResult | undefined> {
    switch (kind) {
      case 'txt':
      case 'unknown':
        return parsePlainText(file.bytes, 'txt');
      case 'md':
        return parsePlainText(file.bytes, 'md');
      case 'json':
        return parseJson(file.bytes);
      case 'csv':
        return parseDelimited(file.bytes, ',');
      case 'tsv':
        return parseDelimited(file.bytes, '\t');
      default:
        // office / ocr 档：交给受限子进程里的外部解析器（**不出网**）
        return options.externalParser?.parse({
          kind,
          absolutePath: `${uploadDir}original.${extensionOf(file.fileName)}`,
          timeoutMs: LIMITS.parseTimeoutMs,
          onFailure,
        });
    }
  }

  function writeOriginal(file: IngestFile, _kind: InputKind): string {
    const uploadDir = options.store.createUploadDir(slugify(file.fileName), now());
    const extension = extensionOf(file.fileName) || 'bin';
    options.store.writeFile(uploadDir, `original.${extension}`, file.bytes);
    return uploadDir;
  }

  /**
   * 单次上传，**按输入逐个分组**返回：第 i 组是第 i 个输入产出的结果（压缩包一组可能有多条）。
   *
   * 数量闸门是 08 §3.4 的「拒绝多余部分」：前 20 个照常处理，之后的每一个都拿到一条
   * `rejected`。**每个输入都有结果** —— 原来的写法超限时只返回多余那几条的拒绝，
   * 前 20 个既没处理也没有任何结果，在调用方眼里就是凭空消失了。
   *
   * 分组是给宿主用的：它要把结果对回原文件（原路径、读失败的那几个），
   * 而压缩包会把一个输入展开成多条，拍平之后就对不回去了。宿主因此不必为了对得上
   * 而一个一个地调 —— 那样数量闸门每次只看到 1，等于没有。
   */
  async function ingestEach(files: readonly IngestFile[]): Promise<IngestOutcome[][]> {
    const countRejection = checkUploadCount(files.length);
    const groups: IngestOutcome[][] = [];
    for (const [index, file] of files.entries()) {
      if (countRejection && index >= LIMITS.maxFilesPerUpload) {
        groups.push([
          {
            status: 'rejected',
            fileName: file.fileName,
            kind: detectKind({ fileName: file.fileName, head: file.bytes.subarray(0, HEAD_BYTES) }),
            rejection: countRejection,
          },
        ]);
        continue;
      }
      groups.push(await ingestOne(file));
    }
    return groups;
  }

  return {
    ingestEach,
    /** 单次上传。与 `ingestEach` 同一套闸门，只是结果拍平。 */
    async ingest(files: readonly IngestFile[]): Promise<IngestOutcome[]> {
      return (await ingestEach(files)).flat();
    },
  };
}

/** 列条目时不抛错：判定类型阶段还不该因为坏包而失败，那是闸门那一步的事。 */
function safeListZipPaths(bytes: Uint8Array): readonly string[] | undefined {
  try {
    return listZipEntries(Buffer.from(bytes)).map((entry) => entry.path);
  } catch {
    return undefined;
  }
}

const IMAGE_ASSET = /\.(png|jpe?g|gif|webp|bmp)$/i;

function isImageAsset(relativePath: string): boolean {
  return IMAGE_ASSET.test(relativePath);
}
