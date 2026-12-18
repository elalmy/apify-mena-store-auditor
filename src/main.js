import { Actor, log } from 'apify';
import { auditUrl, createAuditContext } from './auditor.js';

function clampInt(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

function extractStartUrls(startUrls, maxUrls) {
  if (!Array.isArray(startUrls)) return [];
  const urls = [];
  const seen = new Set();

  for (const entry of startUrls) {
    if (urls.length >= maxUrls) break;
    let raw = null;
    if (typeof entry === 'string') {
      raw = entry.trim();
    } else if (entry && typeof entry === 'object') {
      if (entry.requestsFromUrl) {
        log.warning('Skipping requestsFromUrl entry; provide explicit public URL objects in startUrls.');
        continue;
      }
      if (typeof entry.url === 'string') {
        raw = entry.url.trim();
      }
    }
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    urls.push(raw);
  }

  return urls;
}

function average(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (nums.length === 0) return null;
  return Math.round(nums.reduce((sum, v) => sum + v, 0) / nums.length);
}

function buildRunSummary(results, totalInputUrls, durationMs) {
  const statusCounts = {};
  const platformCounts = {};
  const issueCounts = new Map();

  for (const item of results) {
    statusCounts[item.auditStatus] = (statusCounts[item.auditStatus] || 0) + 1;
    if (item.auditStatus === 'ok') {
      platformCounts[item.platform] = (platformCounts[item.platform] || 0) + 1;
    }
    for (const issue of item.issues || []) {
      const current = issueCounts.get(issue.code) || {
        code: issue.code,
        category: issue.category,
        severity: issue.severity,
        title: issue.title,
        count: 0,
      };
      current.count += 1;
      issueCounts.set(issue.code, current);
    }
  }

  const okResults = results.filter((r) => r.auditStatus === 'ok');
  const topIssuesAcrossRun = [...issueCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return {
    actor: 'mena-store-seo-ai-auditor',
    version: '1.0.0',
    finishedAt: new Date().toISOString(),
    durationMs,
    totalInputUrls,
    totalAudited: results.length,
    statusCounts,
    platformCounts,
    averages: {
      overallScore: average(okResults.map((r) => r.overallScore)),
      seoScore: average(okResults.map((r) => r.seoScore)),
      localizationScore: average(okResults.map((r) => r.localizationScore)),
      trackingScore: average(okResults.map((r) => r.trackingScore)),
      aiReadinessScore: average(okResults.map((r) => r.aiReadinessScore)),
      ttfbMs: average(okResults.map((r) => r.ttfbMs)),
    },
    topIssuesAcrossRun,
    resultsPreview: results.map((r) => ({
      inputUrl: r.inputUrl,
      finalUrl: r.finalUrl,
      auditStatus: r.auditStatus,
      httpStatus: r.httpStatus,
      platform: r.platform,
      overallScore: r.overallScore,
      topIssuesSummary: r.topIssuesSummary,
    })),
    notes: [
      'This Actor inspects raw HTTP responses and HTML without executing client-side JavaScript. Pixels or analytics tags injected dynamically inside Google Tag Manager (GTM) may not be directly visible.',
    ],
  };
}

await Actor.init();

try {
  const startedAt = Date.now();
  const input = (await Actor.getInput()) ?? {};

  const maxUrls = clampInt(input.maxUrls, 50, 1, 200);
  const checkRobotsAndSitemap = input.checkRobotsAndSitemap !== false;
  const checkAiReadiness = input.checkAiReadiness !== false;
  const checkMarkdownNegotiation = input.checkMarkdownNegotiation !== false;
  const checkLlmsLinksSample = clampInt(input.checkLlmsLinksSample, 0, 0, 20);
  const respectRobotsTxt = input.respectRobotsTxt !== false;
  const maxConcurrency = clampInt(input.maxConcurrency, 2, 1, 5);
  const delayBetweenRequestsMs = clampInt(input.delayBetweenRequestsMs, 500, 100, 10000);
  const timeoutMs = clampInt(input.timeoutMs, 15000, 3000, 30000);

  const rawListLength = Array.isArray(input.startUrls) ? input.startUrls.length : 0;
  const urls = extractStartUrls(input.startUrls, maxUrls);

  if (urls.length === 0) {
    throw new Error('Input "startUrls" must contain at least one URL.');
  }

  log.info('Starting MENA E-Commerce SEO, Tracking & AI Auditor', {
    urlsQueued: urls.length,
    maxConcurrency,
    delayBetweenRequestsMs,
    timeoutMs,
    checkRobotsAndSitemap,
    checkAiReadiness,
    checkMarkdownNegotiation,
    checkLlmsLinksSample,
    respectRobotsTxt,
  });

  // Note: allowPrivateHosts is intentionally never accepted from Actor input.
  const auditOptions = {
    checkRobotsAndSitemap,
    checkAiReadiness,
    checkMarkdownNegotiation,
    checkLlmsLinksSample,
    respectRobotsTxt,
    timeoutMs,
    delayBetweenRequestsMs,
  };
  const context = createAuditContext(auditOptions);

  const results = new Array(urls.length);
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIndex;
      if (idx >= urls.length) return;
      nextIndex += 1;

      const targetUrl = urls[idx];
      log.info(`Auditing [${idx + 1}/${urls.length}]: ${targetUrl}`);
      const record = await auditUrl(targetUrl, auditOptions, context);
      results[idx] = record;
      await Actor.pushData(record);
      log.info(`Completed [${idx + 1}/${urls.length}]`, {
        url: targetUrl,
        status: record.auditStatus,
        platform: record.platform,
        overallScore: record.overallScore,
      });
    }
  };

  const workerCount = Math.min(maxConcurrency, urls.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const durationMs = Date.now() - startedAt;
  const summary = buildRunSummary(results, rawListLength, durationMs);
  await Actor.setValue('OUTPUT', summary);

  log.info('Audit run finished', {
    totalAudited: summary.totalAudited,
    statusCounts: summary.statusCounts,
    averageOverallScore: summary.averages.overallScore,
    durationMs,
  });

  await Actor.exit();
} catch (err) {
  log.exception(err, 'Actor run failed');
  await Actor.fail(err?.message || 'Unexpected error');
}
