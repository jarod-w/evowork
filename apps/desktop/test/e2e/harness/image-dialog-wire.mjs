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
    const source =
      body.image === undefined
        ? null
        : createHash('sha256')
            .update(Buffer.from(body.image.split(',')[1], 'base64'))
            .digest('hex');
    if (image) {
      const path = join(home, 'image-allowance.json');
      const permit = JSON.parse(readFileSync(path, 'utf8'));
      if (
        source !== permit.source ||
        body.model !== permit.model ||
        ![1, 2, 3].includes(permit.turn)
      )
        throw new Error('UNEXPECTED_IMAGE_REQUEST');
      renameSync(path, path + '.used-' + permit.turn);
    }
    const type = image ? 'image' : 'chat';
    const id = process.pid + '-' + ++sequence;
    record({ id, at: Date.now(), type, event: 'request', model: body.model, source });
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
