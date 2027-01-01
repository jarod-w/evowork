import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { extractLibraryBody } from '../src/library-extract.js';
import { resolveOfficeInterpreter } from '../src/probe.js';
let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'evowork-body-extract-')));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
it('body extraction does not stop at the attachment summary and exposes character truncation', async () => {
  const path = join(root, 'notes.txt');
  writeFileSync(path, 'first ' + 'a'.repeat(25000) + ' 后部合同');
  const result = await extractLibraryBody({ path });
  expect(result.blocks.map((b) => b.text).join('')).toContain('后部合同');
  expect(result.partial).toBe(false);
  writeFileSync(path, 'x'.repeat(2_100_000));
  const large = await extractLibraryBody({ path });
  expect(large.partial).toBe(true);
  expect(large.characters).toBeLessThanOrEqual(2_000_000);
});
it('spreadsheet indexing includes row 201 and keeps sheet/row anchors, or reports the genuinely missing runtime', async () => {
  const path = join(root, 'rows.xlsx'),
    interpreter = resolveOfficeInterpreter();
  if (!interpreter || process.platform !== 'darwin') {
    writeFileSync(path, 'not decoded');
    await expect(
      extractLibraryBody({ path, interpreter: join(root, 'missing-python') }),
    ).rejects.toThrow();
    return;
  }
  execFileSync(interpreter, [
    '-c',
    "import openpyxl,sys;w=openpyxl.Workbook();s=w.active;[s.append([i,'后部合同' if i==201 else '普通记录']) for i in range(1,241)];w.save(sys.argv[1])",
    path,
  ]);
  const result = await extractLibraryBody({ path, interpreter });
  expect(result.partial).toBe(false);
  const block = result.blocks.find((b) => b.text.includes('后部合同'));
  expect(block?.location).toContain('201');
});

it.each([
  ['note.pdf', '%PDF-invalid', 'DAMAGED_PDF'],
  ['note.docx', 'PK-invalid', 'DAMAGED_OFFICE'],
  ['note.xlsx', '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 'OLE_CONTAINER'],
])('文件头不符时无需启动解释器 %s', async (name, bytes, reason) => {
  const path = join(root, name);
  writeFileSync(path, bytes, 'latin1');
  await expect(extractLibraryBody({ path, interpreter: join(root, 'missing') })).rejects.toThrow(
    reason,
  );
});

it('隔离阅读器在无 Python 时可用，拒绝不可信返回及超长正文', async () => {
  const path = join(root, 'test.pdf');
  writeFileSync(path, '%PDF-1.7\n');
  const block = { text: '模拟正文', location: '第 1 页', page: 1, source: 'textLayer' };
  const value = { blocks: [block], partial: false, ocrCandidates: 0 };
  const input = { path, interpreter: join(root, 'missing') };
  await expect(
    extractLibraryBody({ ...input, restrictedReader: async () => value }),
  ).resolves.toEqual(value);
  await expect(
    extractLibraryBody({
      ...input,
      restrictedReader: async () => ({ ...value, blocks: [{ ...block, source: 'unknown' }] }),
    }),
  ).rejects.toThrow('LIBRARY_RESULT_INVALID');
  await expect(
    extractLibraryBody({
      ...input,
      restrictedReader: async () => ({
        ...value,
        blocks: [{ ...block, text: 'x'.repeat(2000001) }],
      }),
    }),
  ).rejects.toThrow('LIBRARY_OUTPUT_LIMIT');
});
