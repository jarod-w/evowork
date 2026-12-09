import { lookup } from 'node:dns/promises';
import { get as httpGet, request as httpRequest } from 'node:http';
import { get as httpsGet } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';

// Only globally routable unicast destinations qualify for the task-wide grant.
const reserved = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  reserved.addSubnet(address, prefix, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
]) {
  reserved.addSubnet(address, prefix, 'ipv6');
}
function isPublicAddress({ address }, local) {
  switch (isIP(address)) {
    case 4:
      return !local.check(address, 'ipv4') && !reserved.check(address, 'ipv4');
    case 6:
      return (
        !local.check(address, 'ipv6') &&
        globalV6.check(address, 'ipv6') &&
        !reserved.check(address, 'ipv6')
      );
    default:
      return false;
  }
}

// The system resolver can stall when the hostname is only resolvable by a proxy.
// A late DNS result must never start a connection after the browser route was offered.
async function resolveAddresses(host, resolve, signal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  deadline.throwIfAborted();
  let onAbort;
  const unavailable = new Promise((done) => {
    onAbort = () => done([]);
    deadline.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([resolve(host, { all: true }).catch(() => []), unavailable]);
  } finally {
    deadline.removeEventListener('abort', onAbort);
  }
}

/** Ask the desktop Chromium session for the effective system/PAC route before local DNS or HTTP. */
export async function allowsDirectRoute(url, signal) {
  const endpoint = process.env.EVOWORK_BROWSER_ROUTE_ENDPOINT;
  const token = process.env.EVOWORK_BROWSER_ROUTE_TOKEN;
  if (!endpoint || !token || !/^http:\/\/127\.0\.0\.1:\d+\/route$/.test(endpoint)) return false;
  try {
    // Keep the bearer token on literal loopback even when the parent enables environment proxies.
    return await new Promise((resolve, reject) => {
      const request = httpRequest(
        endpoint,
        {
          method: 'POST',
          agent: false,
          headers: { authorization: 'Bearer ' + token },
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        },
        (response) => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => {
            if (body.length <= 6) body += chunk;
          });
          response.on('error', reject);
          response.on('end', () => resolve(response.statusCode === 200 && body === 'direct'));
        },
      );
      request.on('error', reject);
      request.end(url.href);
    });
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

const maxBytes = 16 * 1024 * 1024;
/** Fetch one main document. Chrome handles redirects as new guarded requests.
 * undefined means the origin requires explicit consent before Chrome may connect.
 */
export async function publicDocument(
  url,
  headers,
  signal,
  {
    resolve = lookup,
    get = url.protocol === 'https:' ? httpsGet : httpGet,
    interfaces = networkInterfaces,
  } = {},
) {
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const family = isIP(host);
  if (
    !family &&
    (!host.includes('.') ||
      /(?:^|\.)(?:localhost|local|internal|localdomain|home\.arpa|onion)$/.test(host))
  )
    return;
  signal.throwIfAborted();
  const records = family
    ? [{ address: host, family }]
    : await resolveAddresses(host, resolve, signal);
  signal.throwIfAborted();
  if (!records.length) return;

  const local = new BlockList();
  for (const addresses of Object.values(interfaces())) {
    for (const { address } of addresses ?? []) {
      const ip = address.split('%')[0];
      local.addAddress(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
    }
  }
  if (!records.every((record) => isPublicAddress(record, local))) return;
  signal.throwIfAborted();

  // Connect to the checked addresses, keeping the original host for HTTP and TLS.
  // Do not forward cookies, authorization, proxy credentials or referrers.
  const requestHeaders = { 'accept-encoding': 'identity' };
  for (const [name, value] of Object.entries(headers)) {
    if (['user-agent', 'accept-language', 'accept'].includes(name.toLowerCase()))
      requestHeaders[name] = value;
  }
  // Leave time for an explicitly approved browser route when a direct connection stalls.
  const connect = new AbortController();
  const timer = setTimeout(() => connect.abort(), 10000);
  let response;
  try {
    response = await new Promise((accept, reject) => {
      const request = get(
        url,
        {
          agent: false,
          signal: AbortSignal.any([signal, connect.signal]),
          lookup: (_host, options, done) =>
            options.all ? done(null, records) : done(null, records[0].address, records[0].family),
          headers: requestHeaders,
        },
        accept,
      );
      request.on('error', reject);
    });
  } catch (error) {
    signal.throwIfAborted();
    if (
      connect.signal.aborted ||
      [
        'ETIMEDOUT',
        'ECONNRESET',
        'ECONNREFUSED',
        'EPIPE',
        'ENETUNREACH',
        'EHOSTUNREACH',
        'EADDRNOTAVAIL',
      ].includes(error.code)
    )
      return;
    throw error;
  } finally {
    clearTimeout(timer);
  }
  const responseHeaders = [];
  for (const name of [
    'location',
    'content-type',
    'content-language',
    'content-security-policy',
    'x-content-type-options',
  ]) {
    const value = response.headers[name];
    if (typeof value === 'string') responseHeaders.push({ name, value });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('PAGE_UNSUPPORTED');
    chunks.push(chunk);
  }
  let bytes = Buffer.concat(chunks);
  const encoding = response.headers['content-encoding'];
  if (encoding && encoding !== 'identity') {
    const decoders = new Map([
      ['gzip', gunzipSync],
      ['deflate', inflateSync],
      ['br', brotliDecompressSync],
    ]);
    const decode = decoders.get(encoding);
    if (!decode) throw new Error('PAGE_UNSUPPORTED');
    bytes = decode(bytes, { maxOutputLength: maxBytes });
  }
  return { responseCode: response.statusCode, responseHeaders, body: bytes.toString('base64') };
}
