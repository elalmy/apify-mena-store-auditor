import * as cheerio from 'cheerio';
import {
  checkMarkdownNegotiation,
  fetchHostAiFiles,
  fetchHostRobots,
  fetchHostSitemap,
} from './aiReadiness.js';
import {
  detectLocalization,
  detectPlatform,
  detectSeo,
  detectTracking,
} from './detectors.js';
import {
  detectAntiBotStatus,
  HostRateLimiter,
  MAX_HTML_BYTES,
  safeFetch,
  USER_AGENT_TOKEN,
  validateTargetUrl,
} from './http.js';
import { isPathAllowed } from './robots.js';
import { computeScores } from './scoring.js';

export function createAuditContext(options = {}) {
  return {
    rateLimiter: new HostRateLimiter(options.delayBetweenRequestsMs ?? 500),
    robotsCache: new Map(),
    sitemapCache: new Map(),
    aiFilesCache: new Map(),
  };
}

function getOrCompute(cache, key, factory) {
  if (!cache.has(key)) {
    const promise = Promise.resolve().then(factory).catch((err) => {
      cache.delete(key);
      throw err;
    });
    cache.set(key, promise);
  }
  return cache.get(key);
}

function buildFailedRecord({
  inputUrl,
  finalUrl = null,
  auditStatus,
  errorMessage,
  httpStatus = null,
  redirectHops = 0,
  redirectChain = [],
  ttfbMs = null,
  htmlSizeBytes = null,
  headers = {},
  robotsAllowed = null,
  robotsData = null,
}) {
  const isHttps = typeof finalUrl === 'string' && finalUrl.toLowerCase().startsWith('https://');
  return {
    auditedAt: new Date().toISOString(),
    inputUrl: String(inputUrl ?? ''),
    finalUrl,
    auditStatus,
    errorMessage,
    httpStatus,
    redirectHops,
    redirectChain,
    isHttps,
    ttfbMs,
    htmlSizeBytes,
    contentType: headers['content-type'] || null,
    contentEncoding: headers['content-encoding'] || null,
    cacheControl: headers['cache-control'] || null,
    xRobotsTag: headers['x-robots-tag'] || null,
    robotsAllowed,
    platform: 'unknown',
    platformConfidence: 'low',
    platformSignals: [],
    overallScore: null,
    seoScore: null,
    localizationScore: null,
    trackingScore: null,
    aiReadinessScore: null,
    htmlLang: null,
    htmlDir: null,
    hasArabicContent: false,
    rtlMismatch: false,
    langMismatch: false,
    hreflangCount: 0,
    title: null,
    titleLength: 0,
    metaDescriptionLength: 0,
    isNoindex: false,
    canonical: null,
    canonicalMissing: false,
    canonicalMatchesFinalUrl: null,
    h1Count: 0,
    hasHeadingSkip: false,
    totalImages: 0,
    missingAltCount: 0,
    hasOgImage: false,
    jsonLdCount: 0,
    jsonLdInvalidCount: 0,
    schemaTypes: [],
    hasMetaPixel: false,
    metaPixelIds: [],
    hasGtm: false,
    gtmIds: [],
    hasGa4: false,
    ga4Ids: [],
    hasGoogleAds: false,
    googleAdsIds: [],
    hasTikTokPixel: false,
    tiktokPixelIds: [],
    hasSnapchatPixel: false,
    snapchatPixelIds: [],
    hasXPixel: false,
    hasClarity: false,
    hasHotjar: false,
    hasPinterestTag: false,
    totalPlatformsDetected: 0,
    duplicateTrackingWarnings: [],
    gtmDetectedNote: null,
    robotsExists: robotsData ? robotsData.robotsExists : null,
    gptBotStatus: robotsData ? robotsData.aiBots.GPTBot : null,
    claudeBotStatus: robotsData ? robotsData.aiBots.ClaudeBot : null,
    perplexityBotStatus: robotsData ? robotsData.aiBots.PerplexityBot : null,
    sitemapExists: null,
    sitemapEntryCount: null,
    hasLlmsTxt: null,
    llmsTxtSizeBytes: null,
    hasLlmsFullTxt: null,
    supportsMarkdownAccept: null,
    hasMcpServerCard: null,
    issuesCount: 0,
    highSeverityIssuesCount: 0,
    topIssuesSummary: errorMessage ? `[${auditStatus}] ${errorMessage}` : auditStatus,
    issues: [],
    localization: null,
    seo: null,
    tracking: null,
    aiReadiness: null,
  };
}

/**
 * Audits a single URL end-to-end with per-origin caching and polite rate limiting.
 * `allowPrivateHosts` / `allowPrivateHostAllowlist` / `lookupFn` are internal test options.
 */
export async function auditUrl(rawUrl, options = {}, context = createAuditContext(options)) {
  const {
    checkRobotsAndSitemap = true,
    checkAiReadiness = true,
    checkMarkdownNegotiation: shouldCheckMarkdown = true,
    checkLlmsLinksSample = 0,
    respectRobotsTxt = true,
    timeoutMs = 15000,
    allowPrivateHosts = false,
    allowPrivateHostAllowlist = null,
    lookupFn = undefined,
  } = options;

  const fetchOpts = {
    timeoutMs,
    rateLimiter: context.rateLimiter,
    allowPrivateHosts,
    allowPrivateHostAllowlist,
    ...(lookupFn ? { lookupFn } : {}),
  };

  const validation = await validateTargetUrl(rawUrl, {
    allowPrivateHosts,
    allowPrivateHostAllowlist,
    ...(lookupFn ? { lookupFn } : {}),
  });

  if (!validation.ok) {
    return buildFailedRecord({
      inputUrl: rawUrl,
      auditStatus: validation.errorType,
      errorMessage: validation.errorMessage,
    });
  }

  const initialParsed = validation.url;
  const initialOrigin = initialParsed.origin;

  let initialRobots = null;
  let robotsAllowed = null;

  if (respectRobotsTxt || checkRobotsAndSitemap) {
    initialRobots = await getOrCompute(
      context.robotsCache,
      initialOrigin,
      () => fetchHostRobots(initialOrigin, fetchOpts),
    );
    if (initialRobots.robotsExists && initialRobots.parsed) {
      const decision = isPathAllowed(
        initialRobots.parsed,
        `${initialParsed.pathname}${initialParsed.search}`,
        USER_AGENT_TOKEN,
      );
      robotsAllowed = decision.allowed;
      if (respectRobotsTxt && !decision.allowed) {
        return buildFailedRecord({
          inputUrl: rawUrl,
          finalUrl: initialParsed.toString(),
          auditStatus: 'robots_disallowed',
          errorMessage: `Path disallowed by ${initialOrigin}/robots.txt (matched rule: ${decision.matchedRule?.pattern || 'Disallow'}).`,
          robotsAllowed: false,
          robotsData: initialRobots,
        });
      }
    } else if (respectRobotsTxt) {
      robotsAllowed = true;
    }
  }

  const htmlRes = await safeFetch(initialParsed.toString(), {
    ...fetchOpts,
    method: 'GET',
    maxBytes: MAX_HTML_BYTES,
  });

  if (!htmlRes.ok) {
    return buildFailedRecord({
      inputUrl: rawUrl,
      finalUrl: htmlRes.finalUrl,
      auditStatus: htmlRes.errorType,
      errorMessage: htmlRes.errorMessage,
      httpStatus: htmlRes.httpStatus,
      redirectHops: htmlRes.redirectHops,
      redirectChain: htmlRes.redirectChain,
      ttfbMs: htmlRes.ttfbMs,
      headers: htmlRes.headers,
      robotsAllowed,
      robotsData: initialRobots,
    });
  }

  const antiBot = detectAntiBotStatus(htmlRes.httpStatus, htmlRes.body, htmlRes.headers);
  if (antiBot) {
    return buildFailedRecord({
      inputUrl: rawUrl,
      finalUrl: htmlRes.finalUrl,
      auditStatus: antiBot.status,
      errorMessage: antiBot.reason,
      httpStatus: htmlRes.httpStatus,
      redirectHops: htmlRes.redirectHops,
      redirectChain: htmlRes.redirectChain,
      ttfbMs: htmlRes.ttfbMs,
      htmlSizeBytes: htmlRes.sizeBytes,
      headers: htmlRes.headers,
      robotsAllowed,
      robotsData: initialRobots,
    });
  }

  if (htmlRes.httpStatus >= 400) {
    return buildFailedRecord({
      inputUrl: rawUrl,
      finalUrl: htmlRes.finalUrl,
      auditStatus: 'http_error',
      errorMessage: `Target returned HTTP ${htmlRes.httpStatus}.`,
      httpStatus: htmlRes.httpStatus,
      redirectHops: htmlRes.redirectHops,
      redirectChain: htmlRes.redirectChain,
      ttfbMs: htmlRes.ttfbMs,
      htmlSizeBytes: htmlRes.sizeBytes,
      headers: htmlRes.headers,
      robotsAllowed,
      robotsData: initialRobots,
    });
  }

  const finalParsed = new URL(htmlRes.finalUrl);
  const finalOrigin = finalParsed.origin;

  // If redirected to a different origin, evaluate robots/sitemap/AI files against the final origin.
  let finalRobots = initialRobots;
  if (finalOrigin !== initialOrigin && (respectRobotsTxt || checkRobotsAndSitemap)) {
    finalRobots = await getOrCompute(
      context.robotsCache,
      finalOrigin,
      () => fetchHostRobots(finalOrigin, fetchOpts),
    );
    if (finalRobots.robotsExists && finalRobots.parsed) {
      const decision = isPathAllowed(
        finalRobots.parsed,
        `${finalParsed.pathname}${finalParsed.search}`,
        USER_AGENT_TOKEN,
      );
      robotsAllowed = decision.allowed;
      if (respectRobotsTxt && !decision.allowed) {
        return buildFailedRecord({
          inputUrl: rawUrl,
          finalUrl: htmlRes.finalUrl,
          auditStatus: 'robots_disallowed',
          errorMessage: `Final redirected path disallowed by ${finalOrigin}/robots.txt.`,
          httpStatus: htmlRes.httpStatus,
          redirectHops: htmlRes.redirectHops,
          redirectChain: htmlRes.redirectChain,
          ttfbMs: htmlRes.ttfbMs,
          headers: htmlRes.headers,
          robotsAllowed: false,
          robotsData: finalRobots,
        });
      }
    }
  }

  const $ = cheerio.load(htmlRes.body);
  const platformInfo = detectPlatform({
    $,
    html: htmlRes.body,
    finalUrl: htmlRes.finalUrl,
    headers: htmlRes.headers,
  });
  const localization = detectLocalization({ $ });
  const seo = detectSeo({ $, finalUrl: htmlRes.finalUrl, headers: htmlRes.headers });
  const tracking = detectTracking({ $, html: htmlRes.body });

  let sitemapData = null;
  if (checkRobotsAndSitemap) {
    sitemapData = await getOrCompute(
      context.sitemapCache,
      finalOrigin,
      () => fetchHostSitemap(finalOrigin, finalRobots?.robotsSitemaps || [], fetchOpts),
    );
  }

  let aiFilesData = null;
  if (checkAiReadiness) {
    const aiCacheKey = `${finalOrigin}|sample=${checkLlmsLinksSample}`;
    aiFilesData = await getOrCompute(
      context.aiFilesCache,
      aiCacheKey,
      () => fetchHostAiFiles(finalOrigin, { checkLlmsLinksSample }, fetchOpts),
    );
  }

  let markdownData = null;
  if (shouldCheckMarkdown) {
    markdownData = await checkMarkdownNegotiation(htmlRes.finalUrl, fetchOpts);
  }

  const aiReadiness = {
    robotsExists: finalRobots ? finalRobots.robotsExists : null,
    robotsStatus: finalRobots ? finalRobots.robotsStatus : null,
    robotsSitemaps: finalRobots ? finalRobots.robotsSitemaps : [],
    wildcardBlocksRoot: finalRobots ? finalRobots.wildcardBlocksRoot : false,
    aiBots: finalRobots ? finalRobots.aiBots : null,
    sitemapExists: sitemapData ? sitemapData.sitemapExists : null,
    sitemapStatus: sitemapData ? sitemapData.sitemapStatus : null,
    sitemapUrl: sitemapData ? sitemapData.sitemapUrl : null,
    sitemapIsIndex: sitemapData ? sitemapData.sitemapIsIndex : false,
    sitemapEntryCount: sitemapData ? sitemapData.sitemapEntryCount : null,
    hasLlmsTxt: aiFilesData ? aiFilesData.hasLlmsTxt : null,
    llmsTxtStatus: aiFilesData ? aiFilesData.llmsTxtStatus : null,
    llmsTxtSizeBytes: aiFilesData ? aiFilesData.llmsTxtSizeBytes : null,
    llmsTxtHasH1: aiFilesData ? aiFilesData.llmsTxtHasH1 : false,
    llmsTxtLinkCount: aiFilesData ? aiFilesData.llmsTxtLinkCount : 0,
    llmsTxtBrokenSample: aiFilesData ? aiFilesData.llmsTxtBrokenSample : [],
    hasLlmsFullTxt: aiFilesData ? aiFilesData.hasLlmsFullTxt : null,
    llmsFullTxtStatus: aiFilesData ? aiFilesData.llmsFullTxtStatus : null,
    llmsFullTxtSizeBytes: aiFilesData ? aiFilesData.llmsFullTxtSizeBytes : null,
    supportsMarkdownAccept: markdownData ? markdownData.supportsMarkdownAccept : null,
    markdownAcceptContentType: markdownData ? markdownData.markdownAcceptContentType : null,
    hasMcpServerCard: aiFilesData ? aiFilesData.hasMcpServerCard : null,
    mcpServerCardStatus: aiFilesData ? aiFilesData.mcpServerCardStatus : null,
    mcpServerCardValidJson: aiFilesData ? aiFilesData.mcpServerCardValidJson : false,
  };

  const isHttps = finalParsed.protocol === 'https:';
  const httpMeta = {
    finalUrl: htmlRes.finalUrl,
    isHttps,
    redirectHops: htmlRes.redirectHops,
    ttfbMs: htmlRes.ttfbMs,
    htmlSizeBytes: htmlRes.sizeBytes,
    contentEncoding: htmlRes.headers['content-encoding'] || null,
  };

  const scoring = computeScores({
    http: httpMeta,
    seo,
    localization,
    tracking,
    aiReadiness,
    checksEnabled: {
      checkRobotsAndSitemap,
      checkAiReadiness,
      checkMarkdownNegotiation: shouldCheckMarkdown,
    },
  });

  return {
    auditedAt: new Date().toISOString(),
    inputUrl: String(rawUrl),
    finalUrl: htmlRes.finalUrl,
    auditStatus: 'ok',
    errorMessage: null,
    httpStatus: htmlRes.httpStatus,
    redirectHops: htmlRes.redirectHops,
    redirectChain: htmlRes.redirectChain,
    isHttps,
    ttfbMs: htmlRes.ttfbMs,
    htmlSizeBytes: htmlRes.sizeBytes,
    contentType: htmlRes.headers['content-type'] || null,
    contentEncoding: htmlRes.headers['content-encoding'] || null,
    cacheControl: htmlRes.headers['cache-control'] || null,
    xRobotsTag: htmlRes.headers['x-robots-tag'] || null,
    robotsAllowed,
    platform: platformInfo.platform,
    platformConfidence: platformInfo.platformConfidence,
    platformSignals: platformInfo.platformSignals,
    overallScore: scoring.overallScore,
    seoScore: scoring.seoScore,
    localizationScore: scoring.localizationScore,
    trackingScore: scoring.trackingScore,
    aiReadinessScore: scoring.aiReadinessScore,
    htmlLang: localization.htmlLang,
    htmlDir: localization.htmlDir,
    hasArabicContent: localization.hasArabicContent,
    rtlMismatch: localization.rtlMismatch,
    langMismatch: localization.langMismatch,
    hreflangCount: localization.hreflangCount,
    title: seo.title,
    titleLength: seo.titleLength,
    metaDescriptionLength: seo.metaDescriptionLength,
    isNoindex: seo.isNoindex,
    canonical: seo.canonical,
    canonicalMissing: seo.canonicalMissing,
    canonicalMatchesFinalUrl: seo.canonicalMatchesFinalUrl,
    h1Count: seo.h1Count,
    hasHeadingSkip: seo.hasHeadingSkip,
    totalImages: seo.totalImages,
    missingAltCount: seo.missingAltCount,
    hasOgImage: Boolean(seo.ogImage),
    jsonLdCount: seo.jsonLdCount,
    jsonLdInvalidCount: seo.jsonLdInvalidCount,
    schemaTypes: seo.schemaTypes,
    hasMetaPixel: tracking.hasMetaPixel,
    metaPixelIds: tracking.metaPixelIds,
    hasGtm: tracking.hasGtm,
    gtmIds: tracking.gtmIds,
    hasGa4: tracking.hasGa4,
    ga4Ids: tracking.ga4Ids,
    hasGoogleAds: tracking.hasGoogleAds,
    googleAdsIds: tracking.googleAdsIds,
    hasTikTokPixel: tracking.hasTikTokPixel,
    tiktokPixelIds: tracking.tiktokPixelIds,
    hasSnapchatPixel: tracking.hasSnapchatPixel,
    snapchatPixelIds: tracking.snapchatPixelIds,
    hasXPixel: tracking.hasXPixel,
    hasClarity: tracking.hasClarity,
    hasHotjar: tracking.hasHotjar,
    hasPinterestTag: tracking.hasPinterestTag,
    totalPlatformsDetected: tracking.totalPlatformsDetected,
    duplicateTrackingWarnings: tracking.duplicateTrackingWarnings,
    gtmDetectedNote: tracking.gtmDetectedNote,
    robotsExists: aiReadiness.robotsExists,
    gptBotStatus: aiReadiness.aiBots ? aiReadiness.aiBots.GPTBot : null,
    claudeBotStatus: aiReadiness.aiBots ? aiReadiness.aiBots.ClaudeBot : null,
    perplexityBotStatus: aiReadiness.aiBots ? aiReadiness.aiBots.PerplexityBot : null,
    sitemapExists: aiReadiness.sitemapExists,
    sitemapEntryCount: aiReadiness.sitemapEntryCount,
    hasLlmsTxt: aiReadiness.hasLlmsTxt,
    llmsTxtSizeBytes: aiReadiness.llmsTxtSizeBytes,
    hasLlmsFullTxt: aiReadiness.hasLlmsFullTxt,
    supportsMarkdownAccept: aiReadiness.supportsMarkdownAccept,
    hasMcpServerCard: aiReadiness.hasMcpServerCard,
    issuesCount: scoring.issuesCount,
    highSeverityIssuesCount: scoring.highSeverityIssuesCount,
    topIssuesSummary: scoring.topIssuesSummary,
    issues: scoring.issues,
    localization,
    seo,
    tracking,
    aiReadiness,
  };
}
