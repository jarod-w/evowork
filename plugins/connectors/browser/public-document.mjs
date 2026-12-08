import { lookup } from 'node:dns/promises';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { BlockList, isIP } from 'node:net';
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
function isPublicAddress({ address }) {
  switch (isIP(address)) {
    case 4:
      return !reserved.check(address, 'ipv4');
    case 6:
      return globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
    default:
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
  { resolve = lookup, get = url.protocol === 'https:' ? httpsGet : httpGet } = {},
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
    : await resolve(host, { all: true }).catch(() => []);

  if (!records.length || !records.every(isPublicAddress)) return;
  signal.throwIfAborted();

  // Connect to the checked addresses, keeping the original host for HTTP and TLS.
  // Do not forward cookies, authorization, proxy credentials or referrers.
  const requestHeaders = { 'accept-encoding': 'identity' };
  for (const [name, value] of Object.entries(headers)) {
    if (['user-agent', 'accept-language', 'accept'].includes(name.toLowerCase()))
      requestHeaders[name] = value;
  }
  const response = await new Promise((accept, reject) => {
    const request = get(
      url,
      {
        agent: false,
        signal,
        lookup: (_host, options, done) =>
          options.all ? done(null, records) : done(null, records[0].address, records[0].family),
        headers: requestHeaders,
      },
      accept,
    );
    request.on('error', reject);
  });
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
