import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  renameSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, createArtifactRepo, type Store } from '@evowork/store';
import { IMAGE_MODELS, ImageApiError, type ImageRequest } from '@evowork/gateway';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createImageService, inspectPng, type ImageContext } from '../src/index.js';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64',
);
let root: string, store: Store, context: ImageContext;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'evowork-image-')));
  store = openStore({ path: join(root, 'db') });
  context = {
    cwd: root,
    threadId: 'thread',
    turnId: 'turn',
    callId: 'call',
    model: IMAGE_MODELS[0].id,
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
  };
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});
const response = () =>
  Promise.resolve({ b64: png.toString('base64'), model: IMAGE_MODELS[0].id, generatedImages: 1 });
it('outside task files, including another Windows volume, are denied before content parsing', () => {
  const service = createImageService({
    db: store.db,
    valid: () => true,
    ask: async () => 'once',
    submit: response,
  });
  expect(() => service.register(root, fileURLToPath(import.meta.url))).toThrow('IMAGE_PATH_DENIED');
});
it('PNG validates complete compressed bytes and rejects altered/truncated bytes', () => {
  expect(inspectPng(png)).toEqual({ width: 1, height: 1 });
  expect(() => inspectPng(png.subarray(0, -1))).toThrow();
  const bad = Buffer.from(png);
  bad[45] = 9;
  expect(() => inspectPng(bad)).toThrow();
});
it('declining uploads/cost makes zero paid calls; repeating the same call does not ask twice', async () => {
  const ask = vi.fn(async () => 'decline' as const),
    submit = vi.fn((_request: ImageRequest) => response());
  const service = createImageService({ db: store.db, valid: () => true, ask, submit });
  const first = await service.run(context, { prompt: 'a cat' });
  expect(first.status).toBe('cancelled');
  expect(await service.run(context, { prompt: 'a cat' })).toEqual(first);
  await expect(service.run(context, { prompt: 'different contents' })).rejects.toThrow(
    'IMAGE_CALL_CHANGED',
  );
  expect(ask).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});
it('real bytes are atomically saved/indexed, repeated calls deduplicate, edit keeps both versions', async () => {
  const submit = vi.fn((_request: ImageRequest) => response()),
    indexed = vi.fn();
  const service = createImageService({
    db: store.db,
    valid: () => true,
    ask: async () => 'once',
    submit,
    indexed,
  });
  const [a, b] = await Promise.all([
    service.run(context, { prompt: 'a cat' }),
    service.run(context, { prompt: 'a cat' }),
  ]);
  expect(a.status).toBe('completed');
  expect(b.id).toBe(a.id);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(readFileSync(a.output_path!)).toEqual(png);
  const edit = await service.run(
    { ...context, callId: 'edit' },
    { prompt: 'make it blue', imageRef: a.artifact_id! },
  );
  expect(edit.status).toBe('completed');
  expect(edit.parent_id).toBe(a.id);
  expect(edit.output_path).not.toBe(a.output_path);
  expect(submit.mock.calls[1]![0]).toHaveProperty(
    'image',
    'data:image/png;base64,' + png.toString('base64'),
  );
  expect(createArtifactRepo(store.db).listForThread('thread')).toHaveLength(2);
  service.recover();
  expect(indexed).toHaveBeenCalledTimes(2);
});
it('one task grant covers ten submissions across turns, then asks on the pending request', async () => {
  const ask = vi.fn(async () => 'batch' as const);
  const submit = vi.fn(response);
  const service = createImageService({ db: store.db, valid: () => true, ask, submit });
  const run = (i: number) => service.run({ ...context, turnId: String(i) }, { prompt: 'cat ' + i });
  const first = await run(1);
  expect(await run(1)).toEqual(first);
  await service.run(
    { ...context, callId: 'edit' },
    { prompt: 'blue', imageRef: first.artifact_id! },
  );
  for (let i = 3; i <= 10; i++) await run(i);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(10);
  expect(service.remaining('thread')).toBe(0);
  expect((await run(11)).status).toBe('completed');
  expect(ask).toHaveBeenCalledTimes(2);
  expect(ask).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.stringContaining('已用完'),
    expect.anything(),
    10,
  );
  expect(service.remaining('thread')).toBe(9);
  service.revoke('thread');
  await run(12);
  expect(ask).toHaveBeenCalledTimes(3);
});

it('single approvals never grant a batch, and declining renewal leaves all later requests gated', async () => {
  const ask = vi.fn(async (): Promise<'once' | 'decline' | 'batch'> => 'once');
  const submit = vi.fn(response);
  const service = createImageService({ db: store.db, valid: () => true, ask, submit });
  const run = (i: number) => service.run({ ...context, callId: String(i) }, { prompt: 'sky' });
  for (let i = 0; i < 5; i++) await run(i);
  expect(ask).toHaveBeenCalledTimes(5);
  ask.mockResolvedValueOnce('batch');
  for (let i = 5; i < 15; i++) await run(i);
  ask.mockResolvedValueOnce('decline');
  expect((await run(15)).status).toBe('cancelled');
  expect(submit).toHaveBeenCalledTimes(15);
  await run(16);
  expect(ask).toHaveBeenCalledTimes(8);
});

it('task, model, endpoint and new local uploads cannot inherit unrelated consent', async () => {
  const ask = vi
    .fn(async (): Promise<'once' | 'decline' | 'batch'> => 'decline')
    .mockResolvedValueOnce('batch');
  const submit = vi.fn(response);
  const service = createImageService({ db: store.db, valid: () => true, ask, submit });
  await service.run(context, { prompt: 'sky' });
  const path = join(root, 'selected.png');
  writeFileSync(path, png);
  const imageRef = service.register(root, path, 'thread');
  const edit = await service.run({ ...context, callId: 'local' }, { prompt: 'sky', imageRef });
  expect(edit.status).toBe('cancelled');
  expect(service.remaining('thread')).toBe(9);
  for (const change of [
    { threadId: 'other' },
    { model: 'other' },
    { baseUrl: 'https://other.example/' },
  ]) {
    const result = await service.run(
      { ...context, ...change, callId: JSON.stringify(change) },
      { prompt: 'sky' },
    );
    expect(result.status).toBe('cancelled');
  }
  expect(submit).toHaveBeenCalledTimes(1);
});

it('limits the final grant to the remaining task capacity, even after renewal', async () => {
  const ask = vi.fn(async (): Promise<'once' | 'batch'> => 'batch').mockResolvedValueOnce('once');
  const submit = vi.fn(async () => {
    throw new ImageApiError('IMAGE_MODEL_UNAVAILABLE');
  });
  const service = createImageService({ db: store.db, valid: () => true, ask, submit });
  const run = (i: number) => service.run({ ...context, callId: String(i) }, { prompt: 'sky' });
  for (let i = 1; i <= 100; i++) await run(i);
  expect(ask).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), 9);
  expect(service.remaining('thread')).toBe(0);
  await expect(run(101)).rejects.toThrow('IMAGE_BUDGET_EXHAUSTED');
  expect(submit).toHaveBeenCalledTimes(100);
});

it('reuses the approved local input but never restores paid authorization after restart', async () => {
  const ask = vi.fn(async () => 'batch' as const);
  const options = { db: store.db, valid: () => true, ask, submit: response };
  const service = createImageService(options);
  const path = join(root, 'selected.png');
  writeFileSync(path, png);
  const imageRef = service.register(root, path, context.threadId);
  await service.run(context, { prompt: 'sky', imageRef });
  await service.run({ ...context, callId: 'edit' }, { prompt: 'sun', imageRef });
  expect(ask).toHaveBeenCalledTimes(1);
  expect(service.remaining('thread')).toBe(8);
  const restarted = createImageService(options);
  await restarted.run({ ...context, callId: 'after-restart' }, { prompt: 'sun', imageRef });
  expect(ask).toHaveBeenCalledTimes(2);
  restarted.remove('thread');
  expect(restarted.remaining('thread')).toBeUndefined();
});

it('never grants a batch if the selected file changed during approval', async () => {
  const path = join(root, 'selected.png');
  writeFileSync(path, png);
  const submit = vi.fn(response);
  const service = createImageService({
    db: store.db,
    valid: () => true,
    submit,
    ask: async () => {
      writeFileSync(path, 'modified');
      return 'batch';
    },
  });
  const imageRef = service.register(root, path, context.threadId);
  const result = await service.run(context, { prompt: 'sky', imageRef });
  expect(result.error_code).toBe('IMAGE_FILE_CHANGED');
  expect(service.remaining('thread')).toBeUndefined();
  expect(submit).not.toHaveBeenCalled();
});

it('unknown outcome consumes a credit and blocks even authorized retries until acknowledgment', async () => {
  const submit = vi.fn(async () => {
    throw new ImageApiError('IMAGE_OUTCOME_UNKNOWN', true);
  });
  const service = createImageService({
    db: store.db,
    valid: () => true,
    ask: async () => 'batch',
    submit,
  });
  const op = await service.run(context, { prompt: 'a cat' });
  expect(op.status).toBe('outcomeUnknown');
  expect(service.remaining('thread')).toBe(9);
  await expect(service.run({ ...context, callId: 'two' }, { prompt: 'a cat' })).rejects.toThrow(
    'IMAGE_PREVIOUS_RESULT_UNRESOLVED',
  );
  expect(submit).toHaveBeenCalledTimes(1);
  service.acknowledge('thread', op.id);
  await service.run({ ...context, callId: 'two' }, { prompt: 'a cat' });
  expect(service.remaining('thread')).toBe(8);
});
it('stopping before the scheduled operation starts does not leave a new approval behind', async () => {
  const ask = vi.fn(async () => 'once' as const);
  const submit = vi.fn(response);
  const service = createImageService({ db: store.db, valid: () => true, ask, submit });
  const operation = service.run(context, { prompt: 'a cat' });
  service.cancel(context.threadId);
  expect(await operation).toMatchObject({ status: 'cancelled', submitted_at: null });
  expect(ask).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it('approval that loses its task binding cancels without submitting or granting paid calls', async () => {
  let valid = true;
  const submit = vi.fn(response);
  const service = createImageService({
    db: store.db,
    valid: () => valid,
    ask: async () => {
      valid = false;
      return 'batch';
    },
    submit,
  });
  const op = await service.run(context, { prompt: 'a cat' });
  expect(op).toMatchObject({
    status: 'cancelled',
    error_code: 'IMAGE_CANCELLED',
    submitted_at: null,
  });
  expect(submit).not.toHaveBeenCalled();
  expect(service.remaining('thread')).toBeUndefined();
});

it('recovery corrects legacy failed cancellations without reissuing a request', () => {
  store.db
    .prepare(
      "INSERT INTO image_operation(id,cwd,thread_id,turn_id,call_id,model,provider_endpoint,operation_kind,request_hash,status,created_at,cancelled,error_code) VALUES('op',?,'thread','turn','call','model','endpoint','generate','hash','failed',1,0,'IMAGE_CANCELLED')",
    )
    .run(root);
  const submit = vi.fn(response);
  const service = createImageService({
    db: store.db,
    valid: () => true,
    ask: async () => 'once',
    submit,
  });
  expect(service.list('thread')[0]?.status).toBe('cancelled');
  expect(submit).not.toHaveBeenCalled();
});

it('loss of binding before rename never leaves a cancelled operation stuck in saving', async () => {
  let valid = true;
  const service = createImageService({
    db: store.db,
    valid: () => valid,
    ask: async () => 'once',
    submit: response,
    changed: () => {
      if (service.list('thread')[0]?.status === 'saving') valid = false;
    },
  });
  const op = await service.run(context, { prompt: 'a cat' });
  expect(op).toMatchObject({ status: 'outcomeUnknown', error_code: 'IMAGE_CANCELLED' });
  service.recover();
  expect(createArtifactRepo(store.db).listForThread('thread')).toHaveLength(0);
  valid = true;
  await expect(service.run({ ...context, callId: 'new' }, { prompt: 'a cat' })).rejects.toThrow(
    'IMAGE_PREVIOUS_RESULT_UNRESOLVED',
  );
  service.acknowledge('thread', op.id);
});

it('cancelled or deleted tasks never deliver late provider bytes', async () => {
  let finish: ((value: Awaited<ReturnType<typeof response>>) => void) | undefined;
  const service = createImageService({
    db: store.db,
    valid: () => true,
    ask: async () => 'once',
    submit: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const pending = service.run(context, { prompt: 'a cat' });
  await vi.waitFor(() => expect(finish).toBeDefined());
  service.remove('thread');
  finish!(await response());
  expect((await pending).status).toBe('outcomeUnknown');
  expect(createArtifactRepo(store.db).listForThread('thread')).toHaveLength(0);
});
it('restart restores valid partial files/indexes locally; a submitting record becomes unknown without POST', async () => {
  const service = createImageService({
    db: store.db,
    valid: () => true,
    ask: async () => 'once',
    submit: response,
  });
  const op = await service.run(context, { prompt: 'a cat' });
  renameSync(op.output_path!, op.output_path! + '.partial');
  store.db.prepare("UPDATE image_operation SET status='saving' WHERE id=?").run(op.id);
  const submit = vi.fn(response);
  const restored = createImageService({
    db: store.db,
    valid: () => true,
    ask: async () => 'once',
    submit,
  });
  expect(restored.list('thread')[0]?.status).toBe('completed');
  expect(readFileSync(op.output_path!)).toEqual(png);
  expect(submit).not.toHaveBeenCalled();
  store.db
    .prepare("UPDATE image_operation SET status='submitting',output_path=NULL WHERE id=?")
    .run(op.id);
  restored.recover();
  expect(restored.list('thread')[0]?.status).toBe('outcomeUnknown');
  expect(submit).not.toHaveBeenCalled();
});
it('only registered bounded files in the same task may be uploaded, mutations/symlinks are refused', async () => {
  const submit = vi.fn((_request: ImageRequest) => response());
  const service = createImageService({
    db: store.db,
    valid: () => true,
    ask: async () => 'once',
    submit,
  });
  const path = join(root, 'selected.png');
  writeFileSync(path, png);
  const ref = service.register(root, path, 'thread');
  const wrong = await service.run(
    { ...context, threadId: 'other' },
    { prompt: 'blue', imageRef: ref },
  );
  expect(wrong.error_code).toBe('IMAGE_REFERENCE_DENIED');
  writeFileSync(path, Buffer.from('changed'));
  const modified = await service.run(context, { prompt: 'blue', imageRef: ref });
  expect(modified.error_code).toBe('IMAGE_FILE_CHANGED');
  expect(submit).not.toHaveBeenCalled();
  let linked = join(root, 'link.png');
  if (process.platform === 'win32') {
    const alias = join(root, 'linked');
    symlinkSync(root, alias, 'junction');
    linked = join(alias, 'selected.png');
  } else {
    symlinkSync(path, linked);
  }
  expect(() => service.register(root, linked)).toThrow('IMAGE_PATH_DENIED');
});

it('binds fusion approval to all images in order and counts one submission per output', async () => {
  const ask = vi
    .fn(async (): Promise<'batch' | 'decline'> => 'decline')
    .mockResolvedValueOnce('batch');
  const submit = vi.fn((_request: ImageRequest) => response());
  const service = createImageService({ db: store.db, valid: () => true, ask, submit });
  const path = join(root, 'photo.png');
  writeFileSync(path, png);
  const local = service.register(root, path, context.threadId, 'photo.png');
  const first = await service.run({ ...context, callId: 'generate' }, { prompt: 'scene' });
  service.revoke(context.threadId);
  ask.mockResolvedValueOnce('batch');
  const imageRefs = [first.artifact_id!, local];
  const input = { prompt: 'fusion', imageRefs };
  const fused = await service.run(context, input);
  expect(fused.status).toBe('completed');
  expect(fused.parent_id).toBe(first.id);
  expect(fused.operation_kind).toBe('edit');
  expect(submit.mock.calls[1]![0].image).toHaveLength(2);
  expect(ask).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.stringMatching(/图 1 .*result.png\n将上传：图 2 · photo.png/),
    expect.anything(),
    10,
  );
  await service.run({ ...context, callId: 'again' }, input);
  expect(ask).toHaveBeenCalledTimes(2);
  const reversed = { ...input, imageRefs: [...imageRefs].reverse() };
  await expect(service.run(context, reversed)).rejects.toThrow('IMAGE_CALL_CHANGED');
  const declined = await service.run({ ...context, callId: 'reverse' }, reversed);
  expect(declined.status).toBe('cancelled');
  expect(ask).toHaveBeenCalledTimes(3);
  expect(submit).toHaveBeenCalledTimes(3);
  expect(service.remaining(context.threadId)).toBe(8);
});

it('refuses mixed, duplicate or invalid references and rechecks every file after consent', async () => {
  const paths = ['one.png', 'two.png'].map((name) => join(root, name));
  const submit = vi.fn(response);
  const ask = vi.fn(async () => {
    writeFileSync(paths[1]!, 'changed');
    return 'batch' as const;
  });
  const service = createImageService({ db: store.db, valid: () => true, ask, submit });
  const imageRefs = paths.map((path) => {
    writeFileSync(path, png);
    return service.register(root, path, context.threadId);
  });
  for (const refs of [[], ['x'], ['x', 'x'], ['a', 'b', 'c', 'd', 'e'], ['x', '']]) {
    await expect(service.run(context, { prompt: 'combine', imageRefs: refs })).rejects.toThrow(
      'IMAGE_REQUEST_INVALID',
    );
  }
  await expect(
    service.run(context, { prompt: 'combine', imageRefs, imageRef: 'x' }),
  ).rejects.toThrow('IMAGE_REQUEST_INVALID');
  const unknown = await service.run(
    { ...context, callId: 'missing' },
    { prompt: 'combine', imageRefs: [imageRefs[0]!, 'x'] },
  );
  expect(unknown.error_code).toBe('IMAGE_REFERENCE_UNKNOWN');
  expect(ask).not.toHaveBeenCalled();
  const changed = await service.run(context, { prompt: 'combine', imageRefs });
  expect(changed.error_code).toBe('IMAGE_FILE_CHANGED');
  expect(service.remaining(context.threadId)).toBeUndefined();
  expect(submit).not.toHaveBeenCalled();
});
