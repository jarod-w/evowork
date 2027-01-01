/** One disposable Chromium renderer per document. No preload, Node, file URL or caller-supplied script. */
import { randomUUID } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const CSP =
  "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const assets = new Set([
  'library-reader.mjs',
  'zip-native.min.js',
  'pdf.min.mjs',
  'pdf.worker.min.mjs',
]);
const failure = () => new Response(null, { status: 403 });
const maxResult = 32 * 1024 * 1024;

// Read only the size admitted on the open handle, even if the source grows.
async function inputBytes({ path, signal }) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 200 * 1024 * 1024) throw Error('LIBRARY_FILE_LIMIT');
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(
        bytes,
        offset,
        Math.min(1024 * 1024, bytes.length - offset),
        offset,
      );
      if (!bytesRead) throw Error('LIBRARY_FILE_CHANGED');
      offset += bytesRead;
    }
    signal.throwIfAborted();
    return bytes;
  } finally {
    await file.close();
  }
}

export function createLibraryReader({ app, session, BrowserWindow }) {
  let partition;
  const jobs = new Map();
  function offlineSession() {
    if (partition) return partition;
    const local = session.fromPartition('library-' + randomUUID(), { cache: false });
    local.setPermissionCheckHandler(() => false);
    local.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
    local.setSpellCheckerEnabled(false);
    // No pass-through to the default protocol. A job has a unique origin and only
    // its own exact URLs. File data never appears in a URL or JS source.
    local.webRequest.onBeforeRequest((request, done) => {
      const job = jobs.get(new URL(request.url).origin);
      done({
        cancel:
          !job ||
          (request.url === job.input && request.webContentsId !== job.owner) ||
          !job.urls.has(request.url) ||
          request.method !== 'GET',
      });
    });
    local.protocol.handle('https', async (request) => {
      const url = new URL(request.url),
        job = jobs.get(url.origin);
      if (!job || !job.urls.has(url.href) || request.method !== 'GET') return failure();
      const name = url.pathname.slice(1);
      const reply = (content, type) =>
        new Response(content, {
          headers: {
            'Content-Type': type,
            'Cache-Control': 'no-store',
            'Content-Security-Policy': CSP,
            'X-Content-Type-Options': 'nosniff',
          },
        });
      if (!name)
        return reply(
          '<!doctype html><meta charset="utf-8"><script type="module" src="/library-reader.mjs"></script>',
          'text/html',
        );
      if (assets.has(name))
        return reply(await readFile(new URL('./' + name, import.meta.url)), 'text/javascript');
      if (name !== 'input' || !job.allowed) return failure();
      job.allowed = false;
      return reply(await inputBytes(job), 'application/octet-stream');
    });
    partition = local;
    return local;
  }
  return async function read(path, signal) {
    const type = extname(path).slice(1).toLowerCase();
    if (!['pdf', 'xlsx', 'docx', 'pptx'].includes(type)) throw Error('LIBRARY_UNSUPPORTED');
    if (signal?.aborted) throw Error('CANCELLED');
    if (app.commandLine.hasSwitch('no-sandbox')) throw Error('SANDBOX_UNAVAILABLE');
    const origin = 'https://' + randomUUID() + '.invalid';
    const controller = new AbortController();
    const job = {
      path,
      signal: controller.signal,
      allowed: false,
      urls: new Set(['', 'input', ...assets].map((n) => origin + '/' + n)),
    };
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        session: offlineSession(),
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        devTools: false,
        webviewTag: false,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    const wc = win.webContents;
    job.input = origin + '/input';
    job.owner = wc.id;
    jobs.set(origin, job);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (event) => event.preventDefault());
    let fail;
    const stopped = new Promise((_, reject) => {
      fail = (code) => reject(Error(code));
    });
    const cancel = () => fail('CANCELLED');
    wc.once('render-process-gone', (_event, reason) =>
      fail(reason.reason === 'oom' ? 'MEMORY_LIMIT' : 'PROCESS_FAILED'),
    );
    signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(() => fail('TIMEOUT'), 30000);
    let memory;
    try {
      const run = async () => {
        await win.loadURL(origin + '/');
        controller.signal.throwIfAborted();
        const pid = wc.getOSProcessId();
        const metric = () => app.getAppMetrics().find((m) => m.pid === pid);
        if (!pid || metric()?.sandboxed !== true) throw Error('SANDBOX_UNAVAILABLE');
        memory = setInterval(() => {
          if ((metric()?.memory.workingSetSize ?? 0) > 512 * 1024) fail('MEMORY_LIMIT');
        }, 250);
        job.allowed = true;
        const json = await wc.executeJavaScript(
          'globalThis.readLibraryDocument(' + JSON.stringify(type) + ')',
        );
        if (typeof json !== 'string' || Buffer.byteLength(json) > maxResult)
          throw Error('LIBRARY_OUTPUT_LIMIT');
        return JSON.parse(json);
      };
      return await Promise.race([run(), stopped]);
    } finally {
      clearTimeout(timeout);
      clearInterval(memory);
      controller.abort();
      jobs.delete(origin);
      signal?.removeEventListener('abort', cancel);
      if (!win.isDestroyed()) win.destroy();
    }
  };
}
