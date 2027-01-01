import { extname, join } from 'node:path';
import type { IngestOutcome } from '@evowork/ingest';
import type { ComposerAttachmentView, ComposerReferenceView } from '../shared/ipc.js';
export function attachmentFromOutcome(
  outcome: IngestOutcome,
  id: string,
  originalPath: string,
): ComposerAttachmentView {
  const kind =
    outcome.kind === 'image'
      ? ('image' as const)
      : outcome.kind === 'code'
        ? ('code' as const)
        : outcome.kind === 'zip'
          ? ('archive' as const)
          : ('document' as const);
  if (outcome.status === 'parsed' || outcome.status === 'passthrough') {
    const references: ComposerReferenceView[] = outcome.injection.map((item) =>
      item.type === 'text'
        ? { type: 'text', text: item.text }
        : item.type === 'localImage'
          ? { type: 'localImage', name: outcome.fileName, path: item.path }
          : { type: 'mention', name: item.name, path: item.path },
    );
    return {
      id,
      name: outcome.fileName,
      kind,
      sizeLabel: '已保存到项目',
      state: 'ready',
      ...(outcome.status === 'parsed' && ['csv', 'tsv', 'xlsx'].includes(outcome.kind)
        ? { tablePreview: outcome.result.markdown.slice(0, 400) }
        : {}),
      references,
    };
  }
  if (outcome.status === 'runtime-missing' || outcome.status === 'unparsed') {
    const original =
      outcome.status === 'runtime-missing'
        ? originalPath
        : join(
            outcome.uploadDir,
            `original${extname(outcome.fileName).toLocaleLowerCase() || '.bin'}`,
          );
    return {
      id,
      name: outcome.fileName,
      kind,
      sizeLabel: outcome.status === 'runtime-missing' ? '缺少解析组件' : '解析失败',
      state: 'failed',
      error: outcome.message,
      references: [],
      rawReference: { type: 'mention', name: outcome.fileName, path: original },
    };
  }
  return {
    id,
    name: outcome.fileName,
    kind,
    sizeLabel: '未添加',
    state: 'failed',
    error: outcome.rejection.message,
    references: [],
  };
}
