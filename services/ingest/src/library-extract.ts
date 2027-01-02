import { TextDecoder } from 'node:util';
import { createReadStream, existsSync } from 'node:fs';
import { lstat, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runIsolatedProcess } from './isolated-process.js';
import { resolveOfficeInterpreter } from './probe.js';
import { sniffEncoding } from './detect.js';

export interface ExtractedBlock {
  readonly text: string;
  readonly location: string;
  readonly page?: number;
  readonly source: 'text' | 'textLayer' | 'ocr';
  readonly needsReview?: boolean;
}
export interface LibraryExtraction {
  readonly blocks: readonly ExtractedBlock[];
  readonly partial: boolean;
  readonly ocrCandidates: number;
  readonly characters?: number;
}
export type RestrictedReader = (path: string, signal?: AbortSignal) => Promise<unknown>;
function validateExtraction(value: unknown): LibraryExtraction {
  if (!value || typeof value !== 'object') throw new Error('LIBRARY_RESULT_INVALID');
  const result = value as LibraryExtraction & { error?: string };
  if (
    result.error &&
    [
      'ENCRYPTED',
      'DAMAGED_OFFICE',
      'DAMAGED_PDF',
      'ARCHIVE_LIMIT',
      'PARSER_DEPENDENCY',
      'LIBRARY_OUTPUT_LIMIT',
      'LIBRARY_RESULT_INVALID',
    ].includes(result.error)
  )
    throw new Error(result.error);
  if (
    typeof result.partial !== 'boolean' ||
    !Number.isSafeInteger(result.ocrCandidates) ||
    result.ocrCandidates < 0 ||
    result.ocrCandidates > 100 ||
    !Array.isArray(result.blocks) ||
    result.blocks.length > 100000
  )
    throw new Error('LIBRARY_RESULT_INVALID');
  let used = 0;
  const blocks = result.blocks.map((b: ExtractedBlock) => {
    if (
      !b ||
      typeof b.text !== 'string' ||
      typeof b.location !== 'string' ||
      b.location.length > 1024 ||
      !['text', 'textLayer'].includes(b.source) ||
      (b.page !== undefined && (!Number.isSafeInteger(b.page) || b.page < 1))
    )
      throw new Error('LIBRARY_RESULT_INVALID');
    if (b.text.length > 2 * (2_000_000 - used)) throw new Error('LIBRARY_OUTPUT_LIMIT');
    used += Array.from(b.text).length;
    if (used > 2_000_000) throw new Error('LIBRARY_OUTPUT_LIMIT');
    return {
      text: b.text,
      location: b.location,
      source: b.source,
      ...(b.page !== undefined ? { page: b.page } : {}),
    };
  });
  return { blocks, partial: result.partial, ocrCandidates: result.ocrCandidates };
}
export async function extractLibraryBody(input: {
  readonly restrictedReader?: RestrictedReader;
  readonly path: string;
  readonly signal?: AbortSignal;
  readonly interpreter?: string;
}): Promise<LibraryExtraction> {
  const info = await lstat(input.path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 200 * 1024 * 1024)
    throw new Error('LIBRARY_FILE_LIMIT');
  const ext = extname(input.path).toLowerCase();
  if (['.txt', '.md', '.csv', '.tsv', '.json'].includes(ext)) {
    const stream = createReadStream(input.path, {
      ...(input.signal ? { signal: input.signal } : {}),
    });
    let decoder: TextDecoder | undefined,
      text = '',
      count = 0,
      partial = false;
    try {
      for await (const chunk of stream) {
        const bytes = chunk as Buffer;
        decoder ??= new TextDecoder(
          sniffEncoding(bytes.subarray(0, 512)) === 'gbk' ? 'gbk' : 'utf-8',
        );
        const decoded = Array.from(decoder.decode(bytes, { stream: true }));
        const remaining = 2_000_000 - count;
        text += decoded.slice(0, remaining).join('');
        count += Math.min(remaining, decoded.length);
        if (decoded.length > remaining) {
          partial = true;
          break;
        }
      }
      if (!partial && decoder) {
        const tail = Array.from(decoder.decode()),
          remaining = 2_000_000 - count;
        text += tail.slice(0, remaining).join('');
        partial = tail.length > remaining;
      }
    } finally {
      stream.destroy();
    }
    const blocks: ExtractedBlock[] = [],
      chars = Array.from(text);
    let line = 1;
    for (let offset = 0; offset < chars.length; offset += 3800) {
      blocks.push({
        text: chars.slice(offset, offset + 4000).join(''),
        location: `行 ${line} · 字符 ${offset + 1}`,
        source: 'text',
      });
      line += chars.slice(offset, offset + 3800).filter((c) => c === '\n').length;
    }
    return { blocks, partial, ocrCandidates: 0, characters: Array.from(text).length };
  }
  if (!['.pdf', '.docx', '.xlsx', '.pptx'].includes(ext)) throw new Error('LIBRARY_UNSUPPORTED');
  const file = await open(input.path, 'r');
  try {
    const header = Buffer.alloc(1024);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (ext === '.pdf') {
      if (!/%PDF-\d\.\d/u.test(header.toString('latin1', 0, bytesRead)))
        throw new Error('DAMAGED_PDF');
    } else {
      if (header.readUInt32BE(0) === 0xd0cf11e0) throw new Error('OLE_CONTAINER');
      if (header.readUInt32LE(0) !== 0x04034b50) throw new Error('DAMAGED_OFFICE');
    }
  } finally {
    await file.close();
  }
  if (input.signal?.aborted) throw new Error('CANCELLED');
  if (input.restrictedReader)
    return validateExtraction(await input.restrictedReader(input.path, input.signal));
  const interpreter = input.interpreter ?? resolveOfficeInterpreter();
  if (!interpreter) throw new Error('LIBRARY_RUNTIME_MISSING');
  const base = dirname(fileURLToPath(import.meta.url));
  const script = [join(base, 'parsers/library.py'), join(base, 'library.py')].find(existsSync);
  if (!script) throw new Error('LIBRARY_PARSER_MISSING');
  const work = await mkdtemp(join(tmpdir(), 'evowork-library-'));
  try {
    const executableScript = join(work, 'parser.py'),
      result = join(work, 'result.json');
    await writeFile(executableScript, await readFile(script));
    await runIsolatedProcess({
      executable: interpreter,
      args: [executableScript, '--input', input.path, '--result', result],
      readPaths: [input.path, dirname(dirname(interpreter))],
      writeDirectory: work,
      timeoutMs: 30_000,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    if ((await lstat(result)).size > 32 * 1024 * 1024) throw new Error('LIBRARY_OUTPUT_LIMIT');
    return validateExtraction(JSON.parse(await readFile(result, 'utf8')));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
