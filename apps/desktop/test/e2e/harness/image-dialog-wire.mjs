import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

// Only the test driver can issue the next single-use allowance after verifying a delivered version.
// Never fabricate a response, change a prompt, or replay a provider request.
export function installImageDialogWire(home) {
  const upstream = globalThis.fetch;
  let sequence = 0;
  const record = (data) => appendFileSync(join(home, 'dialog.jsonl'), JSON.stringify(data) + '\n');
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== 'https://ark.cn-beijing.volces.com' || init?.method !== 'POST')
      return upstream(input, init);
    const body = JSON.parse(init.body);
    const image = url.pathname === '/api/v3/images/generations';
    if (!image && url.pathname !== '/api/v3/chat/completions')
      throw new Error('UNEXPECTED_ARK_ROUTE');
    const digest = (dataUrl) =>
      createHash('sha256')
        .update(Buffer.from(dataUrl.split(',')[1], 'base64'))
        .digest('hex');
    const source = Array.isArray(body.image)
      ? body.image.map(digest)
      : body.image === undefined
        ? null
        : digest(body.image);
    if (image) {
      const path = join(home, 'image-allowance.json');
      const permit = JSON.parse(readFileSync(path, 'utf8'));
      if (
        JSON.stringify(source) !== JSON.stringify(permit.source) ||
        body.model !== permit.model ||
        ![1, 2, 3].includes(permit.turn)
      )
        throw new Error('UNEXPECTED_IMAGE_REQUEST');
      renameSync(path, path + '.used-' + permit.turn);
    }
    const type = image ? 'image' : 'chat';
    const id = process.pid + '-' + ++sequence;
    const userImages = image
      ? undefined
      : (body.messages ?? [])
          .filter((m) => m.role === 'user' && Array.isArray(m.content))
          .flatMap((m) => m.content)
          .filter((p) => p.type === 'image_url').length;
    const promptHash = image ? createHash('sha256').update(body.prompt).digest('hex') : undefined;
    record({
      id,
      at: Date.now(),
      type,
      event: 'request',
      model: body.model,
      source,
      userImages,
      promptHash,
    });
    let response;
    try {
      response = await upstream(input, init);
    } catch (error) {
      record({
        id,
        at: Date.now(),
        type,
        event: 'transport-error',
        aborted: init.signal?.aborted === true || error?.name === 'AbortError',
      });
      throw error;
    }
    record({ id, at: Date.now(), type, event: 'response', status: response.status });
    return response;
  };
}
