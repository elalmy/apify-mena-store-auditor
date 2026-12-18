import dns from 'node:dns/promises';
import net from 'node:net';
import { performance } from 'node:perf_hooks';

export const USER_AGENT = 'MENAStoreAuditor/1.0 (+https://ahmed-abdelhamed.com/)';
export const USER_AGENT_TOKEN = 'MENAStoreAuditor';
export const MAX_REDIRECTS = 5;
export const MAX_HTML_BYTES = 5 * 1024 * 1024;
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const BLOCKED_IPV4_CIDRS = [
  ['0.0.0.0', 8],       // "This" network / unspecified
  ['10.0.0.0', 8],      // RFC 1918 private
  ['100.64.0.0', 10],   // Shared address space / CGNAT
  ['127.0.0.0', 8],     // Loopback
  ['169.254.0.0', 16],  // Link-local / cloud metadata (169.254.169.254)
  ['172.16.0.0', 12],   // RFC 1918 private
  ['192.0.0.0', 24],    // IETF protocol assignments
  ['192.0.2.0', 24],    // TEST-NET-1
  ['192.168.0.0', 16],  // RFC 1918 private
  ['198.18.0.0', 15],   // Benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24],  // TEST-NET-3
  ['224.0.0.0', 4],     // Multicast
  ['240.0.0.0', 4],     // Reserved / broadcast
];

function ipv4ToInt(ip) {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function intToIpv4(num) {
  return [
    (num >>> 24) & 0xff,
    (num >>> 16) & 0xff,
    (num >>> 8) & 0xff,
    num & 0xff,
  ].join('.');
}

const COMPILED_IPV4_RANGES = BLOCKED_IPV4_CIDRS.map(([base, prefix]) => {
  const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
  return { base: (ipv4ToInt(base) & mask) >>> 0, mask };
});

function expandIpv6(ip) {
  const noZone = ip.split('%')[0].toLowerCase();
  const hasDoubleColon = noZone.includes('::');
  if (hasDoubleColon && noZone.indexOf('::') !== noZone.lastIndexOf('::')) {
    return null;
  }

  let working = noZone;
  // Convert embedded dotted-quad IPv4 tail into two 16-bit hex groups.
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const v4Part = working.slice(lastColon + 1);
    const v4Int = ipv4ToInt(v4Part);
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  let groups;
  if (working.includes('::')) {
    const [leftRaw, rightRaw] = working.split('::');
    const left = leftRaw ? leftRaw.split(':') : [];
    const right = rightRaw ? rightRaw.split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    groups = working.split(':');
  }

  if (groups.length !== 8) return null;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? Number.parseInt(g, 16) : NaN));
  if (nums.some((n) => Number.isNaN(n))) return null;
  return nums;
}

/**
 * Returns true if the given IP address is private, loopback, link-local,
 * multicast, unspecified, metadata, reserved, or unparseable.
 */
export function isBlockedIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0];
  const version = net.isIP(cleaned);

  if (version === 4) {
    const ipInt = ipv4ToInt(cleaned);
    if (ipInt === null) return true;
    return COMPILED_IPV4_RANGES.some(({ base, mask }) => ((ipInt & mask) >>> 0) === base);
  }

  if (version === 6) {
    const g = expandIpv6(cleaned);
    if (!g) return true;

    const allFirst5Zero = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;

    // Unspecified (::), loopback (::1), and deprecated IPv4-compatible (::/96)
    if (allFirst5Zero && g[5] === 0) return true;

    // IPv4-mapped IPv6 (::ffff:0:0/96)
    if (allFirst5Zero && g[5] === 0xffff) {
      const embedded = intToIpv4((((g[6] << 16) >>> 0) | g[7]) >>> 0);
      return isBlockedIp(embedded);
    }

    // IPv4-translated (::ffff:0:0:0/96)
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
      const embedded = intToIpv4((((g[6] << 16) >>> 0) | g[7]) >>> 0);
      return isBlockedIp(embedded);
    }

    // NAT64 well-known prefix (64:ff9b::/96)
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      const embedded = intToIpv4((((g[6] << 16) >>> 0) | g[7]) >>> 0);
      return isBlockedIp(embedded);
    }

    // NAT64 local-use (64:ff9b:1::/48)
    if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;

    // Discard-only (100::/64)
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;

    // Documentation (2001:db8::/32)
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;

    // 6to4 (2002::/16)
    if (g[0] === 0x2002) {
      const embedded = intToIpv4((((g[1] << 16) >>> 0) | g[2]) >>> 0);
      return isBlockedIp(embedded);
    }

    // Unique local address (fc00::/7)
    if ((g[0] & 0xfe00) === 0xfc00) return true;

    // Link-local (fe80::/10)
    if ((g[0] & 0xffc0) === 0xfe80) return true;

    // Deprecated site-local (fec0::/10)
    if ((g[0] & 0xffc0) === 0xfec0) return true;

    // Multicast (ff00::/8)
    if ((g[0] & 0xff00) === 0xff00) return true;

    return false;
  }

  // Fail closed for unrecognized strings
  return true;
}

function isBlockedHostname(hostname) {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  return (
    lower === 'localhost'
    || lower.endsWith('.localhost')
    || lower.endsWith('.local')
    || lower.endsWith('.internal')
    || lower === 'metadata.google.internal'
    || lower === 'metadata'
  );
}

function isHostInAllowlist(parsedUrl, allowlist) {
  if (!allowlist) return false;
  const hostLower = parsedUrl.host.toLowerCase();
  if (allowlist instanceof Set) return allowlist.has(hostLower);
  if (Array.isArray(allowlist)) return allowlist.some((item) => String(item).toLowerCase() === hostLower);
  return false;
}

/**
 * Validates scheme, hostname, and resolved DNS IP addresses against SSRF rules.
 * `allowPrivateHosts` and `allowPrivateHostAllowlist` are internal-only options
 * intended strictly for local loopback unit tests and must never be exposed in Actor input.
 */
export async function validateTargetUrl(rawUrl, options = {}) {
  const {
    allowPrivateHosts = false,
    allowPrivateHostAllowlist = null,
    lookupFn = dns.lookup,
  } = options;

  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, errorType: 'invalid_url', errorMessage: 'URL is empty or not a string.' };
  }

  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, errorType: 'invalid_url', errorMessage: `Invalid URL format: ${trimmed}` };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      errorType: 'ssrf_blocked',
      errorMessage: `Disallowed URL scheme "${parsed.protocol}". Only http: and https: are permitted.`,
    };
  }

  if (!parsed.hostname) {
    return { ok: false, errorType: 'invalid_url', errorMessage: 'URL is missing a hostname.' };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      errorType: 'ssrf_blocked',
      errorMessage: 'URLs containing embedded credentials are not permitted.',
    };
  }

  const bypassForTest = allowPrivateHosts || isHostInAllowlist(parsed, allowPrivateHostAllowlist);
  if (bypassForTest) {
    return { ok: true, url: parsed };
  }

  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');

  if (isBlockedHostname(bareHost)) {
    return {
      ok: false,
      errorType: 'ssrf_blocked',
      errorMessage: `Blocked private or reserved hostname: ${bareHost}`,
    };
  }

  if (net.isIP(bareHost)) {
    if (isBlockedIp(bareHost)) {
      return {
        ok: false,
        errorType: 'ssrf_blocked',
        errorMessage: `Blocked private or non-public IP address: ${bareHost}`,
      };
    }
    return { ok: true, url: parsed };
  }

  let records;
  try {
    records = await lookupFn(bareHost, { all: true, verbatim: true });
  } catch (err) {
    return {
      ok: false,
      errorType: 'error',
      errorMessage: `DNS lookup failed for ${bareHost}: ${err?.code || err?.message || 'unknown error'}`,
    };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return {
      ok: false,
      errorType: 'error',
      errorMessage: `DNS lookup returned no addresses for ${bareHost}.`,
    };
  }

  for (const record of records) {
    if (isBlockedIp(record.address)) {
      return {
        ok: false,
        errorType: 'ssrf_blocked',
        errorMessage: `Hostname ${bareHost} resolved to blocked IP address ${record.address}.`,
      };
    }
  }

  return { ok: true, url: parsed };
}

/**
 * Serializes polite per-host delays safely across concurrent workers.
 */
export class HostRateLimiter {
  constructor(delayMs = 500) {
    this.delayMs = Math.max(0, Number(delayMs) || 0);
    this.tails = new Map();
  }

  async acquire(originKey) {
    if (this.delayMs <= 0) return;
    const key = String(originKey).toLowerCase();
    const prev = this.tails.get(key) || Promise.resolve();

    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.tails.set(key, chained);

    await prev;
    setTimeout(() => {
      release();
      if (this.tails.get(key) === chained) {
        this.tails.delete(key);
      }
    }, this.delayMs).unref?.();
  }
}

async function readBodyCapped(response, maxBytes) {
  if (!response.body) {
    return { body: '', sizeBytes: 0, truncated: false };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock?.();
  }

  const buffer = chunks.length === 1 ? Buffer.from(chunks[0]) : Buffer.concat(chunks, total);
  return { body: buffer.toString('utf8'), sizeBytes: total, truncated };
}

function headersToObject(headers) {
  const out = {};
  for (const [k, v] of headers.entries()) {
    out[k.toLowerCase()] = v;
  }
  return out;
}

/**
 * Fetches a URL with strict SSRF validation on the initial URL and every manual
 * redirect hop, bounded redirect count, timeout, per-host rate limiting, and body size cap.
 */
export async function safeFetch(rawUrl, options = {}) {
  const {
    method = 'GET',
    headers = {},
    timeoutMs = 15000,
    maxBytes = MAX_HTML_BYTES,
    maxRedirects = MAX_REDIRECTS,
    rateLimiter = null,
    readBody = true,
    allowPrivateHosts = false,
    allowPrivateHostAllowlist = null,
    lookupFn = dns.lookup,
  } = options;

  const initialCheck = await validateTargetUrl(rawUrl, {
    allowPrivateHosts,
    allowPrivateHostAllowlist,
    lookupFn,
  });

  if (!initialCheck.ok) {
    return {
      ok: false,
      errorType: initialCheck.errorType,
      errorMessage: initialCheck.errorMessage,
      httpStatus: null,
      finalUrl: null,
      redirectHops: 0,
      redirectChain: [],
      ttfbMs: null,
      headers: {},
      body: '',
      sizeBytes: 0,
      truncated: false,
    };
  }

  let currentUrl = initialCheck.url.toString();
  let currentParsed = initialCheck.url;
  const redirectChain = [currentUrl];
  let redirectHops = 0;

  const requestHeaders = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
    ...headers,
  };

  while (true) {
    if (rateLimiter) {
      await rateLimiter.acquire(currentParsed.origin);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();

    let response;
    let ttfbMs;
    const startedAt = performance.now();

    try {
      response = await fetch(currentUrl, {
        method,
        headers: requestHeaders,
        redirect: 'manual',
        signal: controller.signal,
      });
      ttfbMs = Math.max(0, Math.round(performance.now() - startedAt));

      const location = response.headers.get('location');
      if (REDIRECT_STATUSES.has(response.status) && location) {
        await response.body?.cancel().catch(() => {});
        clearTimeout(timer);

        if (redirectHops >= maxRedirects) {
          return {
            ok: false,
            errorType: 'http_error',
            errorMessage: `Exceeded maximum redirect limit (${maxRedirects}).`,
            httpStatus: response.status,
            finalUrl: currentUrl,
            redirectHops,
            redirectChain,
            ttfbMs,
            headers: headersToObject(response.headers),
            body: '',
            sizeBytes: 0,
            truncated: false,
          };
        }

        let nextRaw;
        try {
          nextRaw = new URL(location, currentUrl).toString();
        } catch {
          return {
            ok: false,
            errorType: 'http_error',
            errorMessage: `Invalid redirect Location header: ${location}`,
            httpStatus: response.status,
            finalUrl: currentUrl,
            redirectHops,
            redirectChain,
            ttfbMs,
            headers: headersToObject(response.headers),
            body: '',
            sizeBytes: 0,
            truncated: false,
          };
        }

        const hopCheck = await validateTargetUrl(nextRaw, {
          allowPrivateHosts,
          allowPrivateHostAllowlist,
          lookupFn,
        });

        if (!hopCheck.ok) {
          return {
            ok: false,
            errorType: hopCheck.errorType,
            errorMessage: `Redirect blocked: ${hopCheck.errorMessage}`,
            httpStatus: response.status,
            finalUrl: currentUrl,
            redirectHops: redirectHops + 1,
            redirectChain: [...redirectChain, nextRaw],
            ttfbMs,
            headers: headersToObject(response.headers),
            body: '',
            sizeBytes: 0,
            truncated: false,
          };
        }

        const nextUrl = hopCheck.url.toString();
        if (redirectChain.includes(nextUrl)) {
          return {
            ok: false,
            errorType: 'http_error',
            errorMessage: `Redirect loop detected at ${nextUrl}.`,
            httpStatus: response.status,
            finalUrl: currentUrl,
            redirectHops,
            redirectChain: [...redirectChain, nextUrl],
            ttfbMs,
            headers: headersToObject(response.headers),
            body: '',
            sizeBytes: 0,
            truncated: false,
          };
        }

        redirectHops += 1;
        redirectChain.push(nextUrl);
        currentUrl = nextUrl;
        currentParsed = hopCheck.url;
        continue;
      }

      const responseHeaders = headersToObject(response.headers);
      let bodyData = { body: '', sizeBytes: 0, truncated: false };
      if (readBody && method.toUpperCase() !== 'HEAD') {
        bodyData = await readBodyCapped(response, maxBytes);
      } else {
        await response.body?.cancel().catch(() => {});
      }

      clearTimeout(timer);
      return {
        ok: true,
        errorType: null,
        errorMessage: null,
        httpStatus: response.status,
        finalUrl: currentUrl,
        redirectHops,
        redirectChain,
        ttfbMs,
        headers: responseHeaders,
        body: bodyData.body,
        sizeBytes: bodyData.sizeBytes,
        truncated: bodyData.truncated,
      };
    } catch (err) {
      clearTimeout(timer);
      const isAbort = err?.name === 'AbortError' || controller.signal.aborted;
      const causeCode = err?.cause?.code || err?.code;
      return {
        ok: false,
        errorType: isAbort ? 'timeout' : 'error',
        errorMessage: isAbort
          ? `Request timed out after ${timeoutMs} ms.`
          : `Network error fetching ${currentUrl}: ${causeCode ? `${causeCode} - ` : ''}${err?.message || 'unknown error'}`,
        httpStatus: null,
        finalUrl: currentUrl,
        redirectHops,
        redirectChain,
        ttfbMs: null,
        headers: {},
        body: '',
        sizeBytes: 0,
        truncated: false,
      };
    }
  }
}

/**
 * Detects rate-limiting or anti-bot/CAPTCHA interstitial pages conservatively
 * so legitimate storefronts containing normal form CAPTCHAs are not flagged.
 */
export function detectAntiBotStatus(httpStatus, html = '', headers = {}) {
  if (httpStatus === 429) {
    return { status: 'rate_limited', reason: 'Target returned HTTP 429 Too Many Requests.' };
  }
  if (httpStatus === 403) {
    return { status: 'blocked', reason: 'Target returned HTTP 403 Forbidden.' };
  }

  const cfMitigated = (headers['cf-mitigated'] || '').toLowerCase();
  if (cfMitigated === 'challenge') {
    return { status: 'blocked', reason: 'Target returned a Cloudflare challenge header.' };
  }

  if (!html || html.length > 150_000) {
    return null;
  }

  const lower = html.toLowerCase();
  const titleMatch = lower.match(/<title[^>]*>([\s\S]*?)<\/title>/);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';

  const isCloudflareChallenge = (
    title === 'just a moment...'
    || title.includes('attention required! | cloudflare')
    || (lower.includes('cdn-cgi/challenge-platform') && lower.includes('cf_chl_opt'))
    || lower.includes('cf-browser-verification')
  );
  if (isCloudflareChallenge) {
    return { status: 'blocked', reason: 'Cloudflare anti-bot challenge interstitial detected.' };
  }

  if (lower.includes('captcha-delivery.com') && lower.includes('datadome')) {
    return { status: 'blocked', reason: 'DataDome anti-bot interstitial detected.' };
  }

  if (lower.includes('_pxcaptcha') || (title.includes('access to this page has been denied') && lower.includes('perimeterx'))) {
    return { status: 'blocked', reason: 'PerimeterX anti-bot interstitial detected.' };
  }

  if (
    httpStatus === 503
    && (lower.includes('checking your browser') || lower.includes('please verify you are a human'))
  ) {
    return { status: 'blocked', reason: 'HTTP 503 anti-bot challenge interstitial detected.' };
  }

  if (
    html.length < 25_000
    && (lower.includes('pardon our interruption') || lower.includes('please verify you are a human'))
  ) {
    return { status: 'blocked', reason: 'Anti-bot verification interstitial detected.' };
  }

  return null;
}

export function normalizeUrlForComparison(rawUrl, baseUrl = undefined) {
  try {
    const parsed = new URL(rawUrl, baseUrl);
    const protocol = parsed.protocol.toLowerCase();
    const hostname = parsed.hostname.toLowerCase();
    let port = parsed.port;
    if ((protocol === 'http:' && port === '80') || (protocol === 'https:' && port === '443')) {
      port = '';
    }
    let pathname = parsed.pathname || '/';
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    const host = port ? `${hostname}:${port}` : hostname;
    return `${protocol}//${host}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}
