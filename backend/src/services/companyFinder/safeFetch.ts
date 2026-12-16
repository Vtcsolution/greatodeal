import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import zlib from 'zlib';
import { USER_AGENT } from './http';

/**
 * Fetches public web pages only. The reader is pointed at addresses that come
 * from map data, so it must never be usable to reach this server's own network
 * (SSRF): private, local and reserved addresses are refused, both in the URL
 * and after DNS lookup, on every redirect hop.
 */

export interface Page {
  status: number;
  /** The address after redirects. */
  url: string;
  contentType: string;
  body: string;
}

/** Returns the page, or null when the site did not answer or is not allowed. */
export type GetPage = (url: string) => Promise<Page | null>;

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 4;

export function isPublicIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // carrier NAT
    if (a === 169 && b === 254) return false; // link-local, cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a >= 224) return false; // multicast and reserved
    return true;
  }
  if (version === 6) {
    const v6 = ip.toLowerCase();
    if (v6 === '::' || v6 === '::1') return false;
    if (v6.startsWith('::ffff:')) {
      const mapped = v6.slice(7);
      return net.isIP(mapped) === 4 ? isPublicIp(mapped) : false;
    }
    if (/^f[cd]/.test(v6)) return false; // unique local
    if (/^fe[89ab]/.test(v6)) return false; // link-local
    if (v6.startsWith('ff')) return false; // multicast
    if (v6.startsWith('64:ff9b:') || v6.startsWith('2001:db8:') || v6.startsWith('2002:')) return false;
    return true;
  }
  return false;
}

/** True for a plain public http(s) address on the standard ports. */
export function isAllowedUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== '80' && url.port !== '443') return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return isPublicIp(host);
  if (!host.includes('.')) return false; // "localhost", bare machine names
  if (/\.(local|localhost|internal|lan|home|corp|intranet|test|invalid)$/.test(host)) return false;
  return true;
}

// Used as the socket's DNS lookup, so the address that was checked is the very
// address the connection goes to (no second lookup that could answer differently).
const publicOnlyLookup = (hostname: string, options: any, callback: any) => {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (addresses.length === 0 || addresses.some((a) => !isPublicIp(a.address))) {
      return callback(new Error('Address is not public'));
    }
    if (options && options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

interface RawAnswer {
  status: number;
  location: string;
  contentType: string;
  body: string;
}

function requestOnce(url: string): Promise<RawAnswer | null> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const done = (value: RawAnswer | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };

    try {
      const lib = url.startsWith('https:') ? https : http;
      const req = lib.get(
        url,
        {
          lookup: publicOnlyLookup as any,
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
            'Accept-Encoding': 'gzip, deflate, br',
            'Accept-Language': 'en',
          },
        },
        (res) => {
          const status = res.statusCode || 0;
          const contentType = String(res.headers['content-type'] || '').toLowerCase();
          const location = String(res.headers.location || '');
          if (status >= 300 && status < 400) {
            res.resume();
            return done({ status, location, contentType, body: '' });
          }
          if (contentType && !/text\/|html|xml/.test(contentType)) {
            res.destroy();
            return done({ status, location, contentType, body: '' });
          }

          const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
          let stream: NodeJS.ReadableStream = res;
          if (encoding === 'gzip') stream = res.pipe(zlib.createGunzip());
          else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
          else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());

          const chunks: Buffer[] = [];
          let size = 0;
          const finish = () => done({ status, location, contentType, body: Buffer.concat(chunks).toString('utf8') });
          stream.on('data', (chunk: Buffer) => {
            if (settled) return;
            size += chunk.length;
            chunks.push(chunk);
            if (size >= MAX_BYTES) {
              // Enough to find contact details; stop reading a huge page.
              finish();
              res.destroy();
            }
          });
          stream.on('end', finish);
          stream.on('error', () => (chunks.length > 0 ? finish() : done(null)));
          res.on('error', () => (chunks.length > 0 ? finish() : done(null)));
        }
      );
      timer = setTimeout(() => {
        done(null);
        req.destroy();
      }, TIMEOUT_MS);
      req.on('error', () => done(null));
    } catch {
      done(null);
    }
  });
}

export const getPublicPage: GetPage = async (startUrl) => {
  let url = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedUrl(url)) return null;
    const res = await requestOnce(url);
    if (!res) return null;
    if (res.status >= 300 && res.status < 400 && res.location) {
      try {
        url = new URL(res.location, url).toString();
      } catch {
        return null;
      }
      continue;
    }
    return { status: res.status, url, contentType: res.contentType, body: res.body };
  }
  return null;
};
