import { MAX_TEXT_BYTES, safeFetch } from './http.js';
import { getAiBotStatuses, isPathAllowed, parseRobotsTxt } from './robots.js';

function isLikelyHtml(contentType = '', body = '') {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return true;
  }
  const sample = String(body || '').trimStart().slice(0, 200).toLowerCase();
  return sample.startsWith('<!doctype html') || sample.startsWith('<html') || sample.startsWith('<head');
}

function isLikelyXml(contentType = '', body = '') {
  const ct = String(contentType || '').toLowerCase();
  const sample = String(body || '').trimStart().slice(0, 400).toLowerCase();
  if (sample.includes('<urlset') || sample.includes('<sitemapindex') || sample.startsWith('<?xml')) {
    return true;
  }
  if (ct.includes('xml') && !isLikelyHtml(ct, body)) {
    return true;
  }
  return false;
}

export function extractLlmsLinks(text, baseOrigin) {
  const links = [];
  const seen = new Set();

  const add = (raw) => {
    const cleaned = raw.trim().replace(/[).,;:]+$/, '');
    if (!cleaned || cleaned.startsWith('#') || /^(mailto|tel|javascript|data):/i.test(cleaned)) return;
    try {
      const resolved = new URL(cleaned, baseOrigin).toString();
      if (!/^https?:\/\//i.test(resolved)) return;
      if (!seen.has(resolved)) {
        seen.add(resolved);
        links.push(resolved);
      }
    } catch {
      // Ignore malformed links inside llms.txt
    }
  };

  // Markdown links: [text](url "optional title")
  const mdRegex = /\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
  let match;
  while ((match = mdRegex.exec(text)) !== null) {
    add(match[1]);
  }

  // Bare URLs outside markdown link parentheses
  const stripped = text.replace(mdRegex, ' ');
  const bareRegex = /\bhttps?:\/\/[^\s<>()]+/gi;
  while ((match = bareRegex.exec(stripped)) !== null) {
    add(match[0]);
  }

  return links;
}

export async function fetchHostRobots(origin, fetchOpts) {
  const robotsUrl = `${origin}/robots.txt`;
  const res = await safeFetch(robotsUrl, {
    ...fetchOpts,
    headers: { Accept: 'text/plain,*/*;q=0.5' },
    maxBytes: MAX_TEXT_BYTES,
  });

  const ct = res.headers?.['content-type'] || '';
  const valid = Boolean(res.ok && res.httpStatus === 200 && !isLikelyHtml(ct, res.body));

  if (!valid) {
    return {
      robotsExists: false,
      robotsStatus: res.httpStatus ?? null,
      robotsSitemaps: [],
      aiBots: getAiBotStatuses(null),
      wildcardBlocksRoot: false,
      parsed: null,
    };
  }

  const parsed = parseRobotsTxt(res.body);
  const wildcardCheck = isPathAllowed(parsed, '/', '*');
  return {
    robotsExists: true,
    robotsStatus: res.httpStatus,
    robotsSitemaps: parsed.sitemaps,
    aiBots: getAiBotStatuses(parsed),
    wildcardBlocksRoot: !wildcardCheck.allowed,
    parsed,
  };
}

export async function fetchHostSitemap(origin, robotsSitemaps = [], fetchOpts = {}) {
  const candidates = [];
  const seen = new Set();
  for (const candidate of [...robotsSitemaps, `${origin}/sitemap_index.xml`, `${origin}/sitemap.xml`]) {
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      candidates.push(candidate);
    }
  }

  let lastStatus = null;
  let lastUrl = candidates[0] || `${origin}/sitemap.xml`;

  for (const candidate of candidates.slice(0, 4)) {
    lastUrl = candidate;
    const res = await safeFetch(candidate, {
      ...fetchOpts,
      headers: { Accept: 'application/xml,text/xml,*/*;q=0.5' },
      maxBytes: MAX_TEXT_BYTES,
    });
    lastStatus = res.httpStatus ?? null;
    const ct = res.headers?.['content-type'] || '';

    if (res.ok && res.httpStatus === 200 && isLikelyXml(ct, res.body)) {
      const sitemapIsIndex = /<\s*(?:[a-z0-9_-]+:)?sitemapindex\b/i.test(res.body);
      const entryRegex = sitemapIsIndex
        ? /<\s*(?:[a-z0-9_-]+:)?sitemap\b/gi
        : /<\s*(?:[a-z0-9_-]+:)?url\b/gi;
      const matches = res.body.match(entryRegex);
      return {
        sitemapExists: true,
        sitemapStatus: res.httpStatus,
        sitemapUrl: res.finalUrl || candidate,
        sitemapIsIndex,
        sitemapEntryCount: matches ? matches.length : 0,
      };
    }
  }

  return {
    sitemapExists: false,
    sitemapStatus: lastStatus,
    sitemapUrl: lastUrl,
    sitemapIsIndex: false,
    sitemapEntryCount: 0,
  };
}

export async function fetchHostAiFiles(origin, { checkLlmsLinksSample = 0 } = {}, fetchOpts = {}) {
  const llmsRes = await safeFetch(`${origin}/llms.txt`, {
    ...fetchOpts,
    headers: { Accept: 'text/plain,text/markdown,*/*;q=0.5' },
    maxBytes: MAX_TEXT_BYTES,
  });
  const llmsCt = llmsRes.headers?.['content-type'] || '';
  const hasLlmsTxt = Boolean(
    llmsRes.ok
    && llmsRes.httpStatus === 200
    && llmsRes.body.trim().length > 0
    && !isLikelyHtml(llmsCt, llmsRes.body),
  );
  const llmsTxtHasH1 = hasLlmsTxt ? /^#\s+\S+/m.test(llmsRes.body) : false;
  const llmsLinks = hasLlmsTxt ? extractLlmsLinks(llmsRes.body, origin) : [];
  const llmsTxtBrokenSample = [];

  if (hasLlmsTxt && checkLlmsLinksSample > 0 && llmsLinks.length > 0) {
    const sample = llmsLinks.slice(0, checkLlmsLinksSample);
    for (const linkUrl of sample) {
      let checkRes = await safeFetch(linkUrl, {
        ...fetchOpts,
        method: 'HEAD',
        readBody: false,
        maxBytes: 16 * 1024,
      });
      if (checkRes.ok && (checkRes.httpStatus === 405 || checkRes.httpStatus === 501)) {
        checkRes = await safeFetch(linkUrl, {
          ...fetchOpts,
          method: 'GET',
          maxBytes: 16 * 1024,
        });
      }
      if (!checkRes.ok || checkRes.httpStatus >= 400) {
        llmsTxtBrokenSample.push({
          url: linkUrl,
          status: checkRes.httpStatus ?? null,
          reason: checkRes.errorType || `http_${checkRes.httpStatus}`,
        });
      }
    }
  }

  const llmsFullRes = await safeFetch(`${origin}/llms-full.txt`, {
    ...fetchOpts,
    headers: { Accept: 'text/plain,text/markdown,*/*;q=0.5' },
    maxBytes: MAX_TEXT_BYTES,
  });
  const llmsFullCt = llmsFullRes.headers?.['content-type'] || '';
  const hasLlmsFullTxt = Boolean(
    llmsFullRes.ok
    && llmsFullRes.httpStatus === 200
    && llmsFullRes.body.trim().length > 0
    && !isLikelyHtml(llmsFullCt, llmsFullRes.body),
  );

  const mcpRes = await safeFetch(`${origin}/.well-known/mcp/server-card.json`, {
    ...fetchOpts,
    headers: { Accept: 'application/json,*/*;q=0.5' },
    maxBytes: MAX_TEXT_BYTES,
  });
  const mcpCt = mcpRes.headers?.['content-type'] || '';
  let mcpServerCardValidJson = false;
  if (mcpRes.ok && mcpRes.httpStatus === 200 && !isLikelyHtml(mcpCt, mcpRes.body)) {
    try {
      const parsed = JSON.parse(mcpRes.body);
      mcpServerCardValidJson = Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
    } catch {
      mcpServerCardValidJson = false;
    }
  }

  return {
    hasLlmsTxt,
    llmsTxtStatus: llmsRes.httpStatus ?? null,
    llmsTxtSizeBytes: hasLlmsTxt ? llmsRes.sizeBytes : null,
    llmsTxtHasH1,
    llmsTxtLinkCount: llmsLinks.length,
    llmsTxtBrokenSample,
    hasLlmsFullTxt,
    llmsFullTxtStatus: llmsFullRes.httpStatus ?? null,
    llmsFullTxtSizeBytes: hasLlmsFullTxt ? llmsFullRes.sizeBytes : null,
    hasMcpServerCard: Boolean(mcpRes.ok && mcpRes.httpStatus === 200 && mcpServerCardValidJson),
    mcpServerCardStatus: mcpRes.httpStatus ?? null,
    mcpServerCardValidJson,
  };
}

export async function checkMarkdownNegotiation(finalUrl, fetchOpts = {}) {
  const res = await safeFetch(finalUrl, {
    ...fetchOpts,
    method: 'GET',
    headers: { Accept: 'text/markdown' },
    maxBytes: 32 * 1024,
  });
  const ct = res.headers?.['content-type'] || null;
  const supportsMarkdownAccept = Boolean(
    res.ok && res.httpStatus === 200 && ct && /^text\/markdown\b/i.test(ct.trim()),
  );
  return {
    supportsMarkdownAccept,
    markdownAcceptContentType: ct,
  };
}
