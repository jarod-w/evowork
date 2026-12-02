import { raceIdle, STALLED } from './idle.js';
import { EVENT, type ResponsesEvent } from './protocol.js';

// One upstream read ahead at most. Flush the first delta immediately, then bound
// both added latency and the amount released by each broker acknowledgement.
export async function* auditSegments(
  source: AsyncGenerator<ResponsesEvent>,
  abort: AbortController,
) {
  let buffer: ResponsesEvent | undefined;
  let bytes = 0;
  let deadline = 0;
  let first = true;
  let next: ReturnType<typeof source.next> | undefined;
  let finished = false;
  try {
    for (;;) {
      if (!next) {
        next = source.next();
        // A broker acknowledgement may delay the next await past a rejected read.
        void next.catch(() => {});
      }
      const wait = Math.ceil(deadline - performance.now());
      const result = buffer ? (wait <= 0 ? STALLED : await raceIdle(next, wait)) : await next;
      if (result === STALLED) {
        if (buffer) yield buffer;
        buffer = undefined;
        continue;
      }
      next = undefined;
      if (result.done) {
        finished = true;
        if (buffer) yield buffer;
        return;
      }
      const event = result.value;
      if (event.type !== EVENT.outputTextDelta || typeof event.delta !== 'string') {
        if (buffer) yield buffer;
        buffer = undefined;
        yield event;
        continue;
      }
      if (first) {
        first = false;
        yield event;
        continue;
      }
      const size = Buffer.byteLength(event.delta);
      if (
        buffer?.type === EVENT.outputTextDelta &&
        typeof buffer.delta === 'string' &&
        buffer.item_id === event.item_id &&
        buffer.content_index === event.content_index &&
        buffer.output_index === event.output_index &&
        bytes + size <= 16384
      ) {
        buffer = { ...event, delta: buffer.delta + event.delta };
        bytes += size;
      } else {
        if (buffer) yield buffer;
        buffer = event;
        bytes = size;
        deadline = performance.now() + 35;
      }
      if (bytes >= 16384) {
        yield buffer;
        buffer = undefined;
      }
    }
  } finally {
    if (!finished) abort.abort();
    await source.return(undefined);
  }
}
