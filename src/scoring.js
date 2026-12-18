const SEVERITY_RANK = {
  high: 0,
  medium: 1,
  low: 2,
  info: 3,
};

function clampScore(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Computes transparent, deterministic 0–100 category sub-scores, weighted overallScore,
 * prioritized issues[], and topIssuesSummary.
 *
 * Weights:
 *   seoScore          35%
 *   localizationScore 20%
 *   trackingScore     20%
 *   aiReadinessScore  25%
 */
export function computeScores({
  http,
  seo,
  localization,
  tracking,
  aiReadiness,
  checksEnabled = {},
}) {
  const issues = [];
  const addIssue = (code, category, severity, title, details, impact) => {
    issues.push({ code, category, severity, title, details, impact });
  };

  // --- 1. Technical SEO, Meta & Performance (start 100) ---
  let seoScore = 100;

  if (!http.isHttps) {
    seoScore -= 15;
    addIssue('seo_not_https', 'seo', 'high', 'Site is not served over HTTPS', `Final URL (${http.finalUrl}) uses insecure HTTP.`, -15);
  }
  if (http.redirectHops >= 2) {
    seoScore -= 5;
    addIssue('seo_redirect_chain', 'seo', 'medium', `Redirect chain (${http.redirectHops} hops)`, `URL redirected ${http.redirectHops} times before reaching ${http.finalUrl}.`, -5);
  }
  if (seo.isNoindex) {
    seoScore -= 20;
    addIssue('seo_noindex', 'seo', 'high', 'Page is marked noindex', 'A meta robots or X-Robots-Tag directive instructs search engines not to index this page.', -20);
  }

  if (!seo.title) {
    seoScore -= 15;
    addIssue('seo_missing_title', 'seo', 'high', 'Missing <title> tag', 'Add a concise, descriptive title (30–60 characters).', -15);
  } else if (seo.titleLength < 30 || seo.titleLength > 60) {
    seoScore -= 5;
    addIssue('seo_title_length', 'seo', 'low', `Title length is ${seo.titleLength} chars`, 'Recommended title length is 30–60 characters.', -5);
  }

  if (!seo.metaDescription) {
    seoScore -= 10;
    addIssue('seo_missing_meta_description', 'seo', 'medium', 'Missing meta description', 'Add a meta description summarizing the page (120–160 characters).', -10);
  } else if (seo.metaDescriptionLength < 120 || seo.metaDescriptionLength > 160) {
    seoScore -= 4;
    addIssue('seo_meta_description_length', 'seo', 'low', `Meta description length is ${seo.metaDescriptionLength} chars`, 'Recommended meta description length is 120–160 characters.', -4);
  }

  if (seo.canonicalMissing) {
    seoScore -= 8;
    addIssue('seo_missing_canonical', 'seo', 'medium', 'Missing canonical link tag', 'Specify <link rel="canonical"> to avoid duplicate URL indexing.', -8);
  } else if (seo.canonicalMatchesFinalUrl === false) {
    seoScore -= 5;
    addIssue('seo_canonical_mismatch', 'seo', 'low', 'Canonical URL differs from final URL', `Canonical points to ${seo.canonical} instead of ${http.finalUrl}.`, -5);
  }

  if (seo.h1Count === 0) {
    seoScore -= 10;
    addIssue('seo_missing_h1', 'seo', 'high', 'Missing H1 heading', 'Include exactly one primary <h1> heading describing the page.', -10);
  } else if (seo.h1Count > 1) {
    seoScore -= 5;
    addIssue('seo_multiple_h1', 'seo', 'low', `Multiple H1 headings (${seo.h1Count})`, 'Prefer a single primary <h1> heading per page for clearer structure.', -5);
  }

  if (seo.hasHeadingSkip) {
    seoScore -= 4;
    addIssue('seo_heading_skip', 'seo', 'low', 'Skipped heading level detected', 'Heading levels jump without intermediate levels (for example, H1 directly to H3).', -4);
  }

  if (!seo.hasViewport) {
    seoScore -= 10;
    addIssue('seo_missing_viewport', 'seo', 'high', 'Missing viewport meta tag', 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> for mobile usability.', -10);
  }

  if (!seo.ogImage) {
    seoScore -= 4;
    addIssue('seo_missing_og_image', 'seo', 'low', 'Missing og:image tag', 'Add an og:image meta tag for rich previews when shared on WhatsApp, X, or Facebook.', -4);
  }

  if (seo.jsonLdCount === 0) {
    seoScore -= 8;
    addIssue('seo_missing_jsonld', 'seo', 'medium', 'No JSON-LD structured data found', 'Add valid Schema.org JSON-LD (e.g., Organization, WebSite, or Product).', -8);
  } else if (seo.jsonLdInvalidCount > 0) {
    seoScore -= 8;
    addIssue('seo_invalid_jsonld', 'seo', 'high', `Invalid JSON-LD block (${seo.jsonLdInvalidCount})`, `${seo.jsonLdInvalidCount} script[type="application/ld+json"] block(s) failed JSON parsing.`, -8);
  } else if (!seo.hasOrganization && !seo.hasWebSite && !seo.hasProduct) {
    seoScore -= 3;
    addIssue('seo_missing_core_schema', 'seo', 'low', 'Missing core e-commerce Schema type', 'Consider adding Organization, WebSite, or Product JSON-LD markup.', -3);
  }

  if (seo.missingAltCount > 0) {
    const ratio = seo.totalImages > 0 ? seo.missingAltCount / seo.totalImages : 0;
    const penalty = ratio >= 0.5 ? 8 : 4;
    const severity = ratio >= 0.5 ? 'medium' : 'low';
    seoScore -= penalty;
    addIssue('seo_missing_image_alt', 'seo', severity, `${seo.missingAltCount} image(s) missing alt attribute`, `${seo.missingAltCount} of ${seo.totalImages} <img> elements lack an alt attribute.`, -penalty);
  }

  const enc = (http.contentEncoding || '').toLowerCase();
  const hasCompression = /\b(br|gzip|zstd)\b/.test(enc);
  if (!hasCompression && (http.htmlSizeBytes ?? 0) >= 1024) {
    seoScore -= 4;
    addIssue('seo_no_compression', 'seo', 'low', 'No HTTP compression header detected', 'Serve HTML with Brotli (br) or gzip compression to reduce transfer size.', -4);
  }

  if (http.ttfbMs !== null && http.ttfbMs !== undefined) {
    if (http.ttfbMs > 1800) {
      seoScore -= 12;
      addIssue('seo_slow_ttfb', 'seo', 'high', `Slow TTFB (${http.ttfbMs} ms)`, 'Time to first byte exceeded 1800 ms; target under 800 ms for faster storefronts.', -12);
    } else if (http.ttfbMs >= 800) {
      seoScore -= 5;
      addIssue('seo_moderate_ttfb', 'seo', 'low', `Moderate TTFB (${http.ttfbMs} ms)`, 'Time to first byte is between 800 ms and 1800 ms; target under 800 ms.', -5);
    }
  }

  seoScore = clampScore(seoScore);

  // --- 2. MENA / Arabic Localization & RTL (start 100) ---
  let localizationScore = 100;

  if (!localization.htmlLang) {
    localizationScore -= 25;
    addIssue('loc_missing_lang', 'localization', 'high', 'Missing html lang attribute', 'Set a valid lang attribute on <html> (e.g., lang="ar" or lang="en").', -25);
  }
  if (!localization.htmlDir) {
    const penalty = localization.hasArabicContent ? 15 : 10;
    const severity = localization.hasArabicContent ? 'medium' : 'low';
    localizationScore -= penalty;
    addIssue('loc_missing_dir', 'localization', severity, 'Missing html dir attribute', 'Set dir="rtl" for Arabic storefronts or dir="ltr" for left-to-right pages.', -penalty);
  }
  if (localization.rtlMismatch) {
    localizationScore -= 30;
    const detail = localization.hasArabicContent
      ? `Arabic text detected (${localization.arabicCharCount} chars) but <html dir> is "${localization.htmlDir || 'missing'}" instead of "rtl".`
      : 'Page sets dir="rtl" without substantial Arabic visible text.';
    addIssue('loc_rtl_mismatch', 'localization', 'high', 'RTL direction mismatch', detail, -30);
  }
  if (localization.langMismatch) {
    localizationScore -= 20;
    addIssue('loc_lang_mismatch', 'localization', 'high', 'Arabic content / lang mismatch', `Arabic text detected but <html lang> is "${localization.htmlLang || 'missing'}" (expected "ar" or "ar-*").`, -20);
  }
  if (localization.hreflangCount > 0 && localization.distinctHreflangLanguages.length >= 2 && !localization.hasXDefault) {
    localizationScore -= 5;
    addIssue('loc_missing_x_default', 'localization', 'low', 'Multilingual hreflang missing x-default', 'Add an hreflang="x-default" fallback link for international visitors.', -5);
  }

  localizationScore = clampScore(localizationScore);

  // --- 3. Tracking & Pixels (start 100) ---
  let trackingScore = 100;
  const hasCoreAnalytics = tracking.hasGtm || tracking.hasGa4;
  const hasAdPixel = (
    tracking.hasMetaPixel
    || tracking.hasGoogleAds
    || tracking.hasTikTokPixel
    || tracking.hasSnapchatPixel
    || tracking.hasXPixel
    || tracking.hasPinterestTag
  );

  if (!hasCoreAnalytics) {
    trackingScore -= 35;
    addIssue('trk_no_analytics', 'tracking', 'high', 'No GTM or GA4 detected', 'Install Google Tag Manager (GTM) or Google Analytics 4 (GA4) to measure storefront traffic and conversions.', -35);
  } else if (tracking.hasGtm && !tracking.hasGa4) {
    trackingScore -= 10;
    addIssue('trk_gtm_only_no_inline_ga4', 'tracking', 'info', 'GTM found; no inline GA4 tag', 'GA4 was not found directly in raw HTML, though it may be loaded inside GTM at runtime.', -10);
  }

  if (!hasAdPixel) {
    if (tracking.hasGtm) {
      trackingScore -= 10;
      addIssue('trk_no_inline_ad_pixel_gtm', 'tracking', 'info', 'No inline ad pixels (GTM detected)', 'No ad pixels (Meta, TikTok, Snapchat, Google Ads) were found in raw HTML. Partial credit applied because tags may fire inside GTM via JavaScript.', -10);
    } else {
      trackingScore -= 35;
      addIssue('trk_no_ad_pixel', 'tracking', 'medium', 'No ad tracking pixels detected', 'No Meta, Google Ads, TikTok, Snapchat, X, or Pinterest pixel was found in raw HTML.', -35);
    }
  }

  if (tracking.duplicateInitCount > 0) {
    const penalty = tracking.duplicateInitCount * 15;
    trackingScore -= penalty;
    addIssue('trk_duplicate_init', 'tracking', 'high', 'Duplicate tracking pixel initialization', tracking.duplicateTrackingWarnings.join(' '), -penalty);
  }
  if (tracking.multipleIdCount > 0) {
    const penalty = tracking.multipleIdCount * 10;
    trackingScore -= penalty;
    addIssue('trk_multiple_ids', 'tracking', 'medium', 'Multiple tracking IDs for the same platform', tracking.duplicateTrackingWarnings.join(' '), -penalty);
  }

  trackingScore = clampScore(trackingScore);

  // --- 4. AI & Crawl Readiness (additive, 100 points total when all checks enabled) ---
  let aiEarned = 0;
  let aiPossible = 0;

  if (checksEnabled.checkRobotsAndSitemap !== false && aiReadiness) {
    aiPossible += 15 + 15 + 24;
    if (aiReadiness.robotsExists) {
      aiEarned += 15;
    } else {
      addIssue('ai_missing_robots', 'aiReadiness', 'medium', 'Missing /robots.txt', 'Publish a valid /robots.txt specifying crawl rules and your XML sitemap URL.', -15);
    }

    if (aiReadiness.sitemapExists) {
      if ((aiReadiness.sitemapEntryCount || 0) > 0) {
        aiEarned += 15;
      } else {
        aiEarned += 10;
        addIssue('ai_empty_sitemap', 'aiReadiness', 'low', 'XML sitemap has 0 entries', `Sitemap at ${aiReadiness.sitemapUrl} returned valid XML with no URL/sitemap entries.`, -5);
      }
    } else {
      addIssue('ai_missing_sitemap', 'aiReadiness', 'medium', 'No XML sitemap found', 'Expose /sitemap.xml (or reference it in robots.txt) to help search and AI crawlers discover pages.', -15);
    }

    const coreAiBots = ['GPTBot', 'ClaudeBot', 'PerplexityBot'];
    for (const bot of coreAiBots) {
      const status = aiReadiness.aiBots?.[bot];
      if (status === 'disallowed') {
        addIssue(
          `ai_bot_${bot.toLowerCase()}_disallowed`,
          'aiReadiness',
          'info',
          `${bot} is disallowed in robots.txt`,
          `${bot} is explicitly blocked in /robots.txt. If blocking AI crawlers is intentional, you can ignore this note.`,
          -8,
        );
      } else {
        aiEarned += 8;
      }
    }
  }

  if (checksEnabled.checkAiReadiness !== false && aiReadiness) {
    aiPossible += 24 + 8 + 6;

    if (aiReadiness.hasLlmsTxt) {
      aiEarned += 16;
      if (aiReadiness.llmsTxtHasH1) {
        aiEarned += 4;
      } else {
        addIssue('ai_llms_missing_h1', 'aiReadiness', 'low', '/llms.txt is missing an H1 heading', 'Start /llms.txt with a Markdown H1 heading (# Site Name) per the llms.txt convention.', -4);
      }
      if ((aiReadiness.llmsTxtLinkCount || 0) > 0) {
        aiEarned += 4;
      } else {
        addIssue('ai_llms_no_links', 'aiReadiness', 'low', '/llms.txt contains no links', 'Add Markdown links to your key documentation, catalog, and policy pages in /llms.txt.', -4);
      }
      if (Array.isArray(aiReadiness.llmsTxtBrokenSample) && aiReadiness.llmsTxtBrokenSample.length > 0) {
        aiEarned -= 4;
        addIssue(
          'ai_llms_broken_links',
          'aiReadiness',
          'medium',
          `Broken link(s) in /llms.txt sample (${aiReadiness.llmsTxtBrokenSample.length})`,
          `Broken sample URLs: ${aiReadiness.llmsTxtBrokenSample.map((b) => `${b.url} (${b.status ?? b.reason})`).join(', ')}.`,
          -4,
        );
      }
    } else {
      addIssue('ai_missing_llms_txt', 'aiReadiness', 'low', 'Missing /llms.txt', 'Publish /llms.txt with a concise overview and links to key pages for AI assistants.', -24);
    }

    if (aiReadiness.hasLlmsFullTxt) {
      aiEarned += 8;
    } else {
      addIssue('ai_missing_llms_full_txt', 'aiReadiness', 'info', 'Missing /llms-full.txt', 'Optional: publish /llms-full.txt for an expanded single-file Markdown context.', -8);
    }

    if (aiReadiness.hasMcpServerCard) {
      aiEarned += 6;
    } else {
      addIssue('ai_missing_mcp_card', 'aiReadiness', 'info', 'No MCP server-card.json found', 'Optional bonus: publish valid JSON at /.well-known/mcp/server-card.json if exposing MCP tools.', -6);
    }
  }

  if (checksEnabled.checkMarkdownNegotiation !== false && aiReadiness) {
    aiPossible += 8;
    if (aiReadiness.supportsMarkdownAccept) {
      aiEarned += 8;
    } else {
      addIssue('ai_no_markdown_negotiation', 'aiReadiness', 'info', 'Accept: text/markdown not supported', 'Optional: serve text/markdown when clients request Accept: text/markdown for cleaner AI ingestion.', -8);
    }
  }

  const aiReadinessScore = aiPossible > 0 ? clampScore((aiEarned / aiPossible) * 100) : null;

  // Weighted overall score
  let overallScore;
  if (aiReadinessScore !== null) {
    overallScore = clampScore(
      seoScore * 0.35
      + localizationScore * 0.20
      + trackingScore * 0.20
      + aiReadinessScore * 0.25,
    );
  } else {
    overallScore = clampScore((seoScore * 0.35 + localizationScore * 0.20 + trackingScore * 0.20) / 0.75);
  }

  issues.sort((a, b) => {
    const rankDiff = (SEVERITY_RANK[a.severity] ?? 99) - (SEVERITY_RANK[b.severity] ?? 99);
    if (rankDiff !== 0) return rankDiff;
    return Math.abs(b.impact) - Math.abs(a.impact);
  });

  const highSeverityIssuesCount = issues.filter((i) => i.severity === 'high').length;
  const topIssuesSummary = issues.length > 0
    ? issues.slice(0, 3).map((i) => `[${i.severity}] ${i.title}`).join('; ')
    : 'No issues detected';

  return {
    overallScore,
    seoScore,
    localizationScore,
    trackingScore,
    aiReadinessScore,
    issues,
    issuesCount: issues.length,
    highSeverityIssuesCount,
    topIssuesSummary,
  };
}
