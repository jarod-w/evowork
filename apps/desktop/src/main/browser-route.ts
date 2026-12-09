import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

/** Only the official browser receives this capability. No proxy credentials or PAC URLs leave Electron. */
export function createBrowserRouteHost(resolveProxy?: (url: string) => Promise<string>) {
  const token = randomBytes(32).toString('hex');
  const server = createServer(async (request, response) => {
    if (
      request.method !== 'POST' ||
      request.url !== '/route' ||
      request.headers.authorization !== 'Bearer ' + token
    ) {
      response.writeHead(403).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 16384) {
          response.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const url = new URL(Buffer.concat(chunks).toString('utf8'));
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
        response.writeHead(400).end();
        return;
      }
      // A PAC fallback list (including "PROXY ...; DIRECT") is not a direct-only route.
      // Errors and empty answers stay unknown so the connector does not treat them as proxy consent.
      const route = (await resolveProxy?.(url.href))?.trim();
      response.end(route === 'DIRECT' ? 'direct' : route ? 'proxy' : 'unknown');
    } catch {
      response.end('unknown');
    }
  });
  const ready = new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  ready.catch(() => {});
  return {
    ready,
    get environment() {
      const address = server.address();
      if (!address || typeof address === 'string') return {};
      return {
        EVOWORK_BROWSER_ROUTE_ENDPOINT: 'http://127.0.0.1:' + address.port + '/route',
        EVOWORK_BROWSER_ROUTE_TOKEN: token,
      };
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
