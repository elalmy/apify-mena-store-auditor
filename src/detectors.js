import { normalizeUrlForComparison } from './http.js';

function getMetaContent($, keyName, attr = 'name') {
  const target = keyName.toLowerCase();
  let found = null;
  $(`meta[${attr}]`).each((_, el) => {
    if (found !== null) return;
    const key = ($(el).attr(attr) || '').trim().toLowerCase();
    if (key === target) {
      const content = ($(el).attr('content') || '').replace(/\s+/g, ' ').trim();
      if (content) found = content;
    }
  });
  return found;
}

function unique(arr) {
  return [...new Set(arr)];
}

/**
 * Detects e-commerce / CMS platform from HTML markup, asset URLs, and response headers.
 * Distinguishes WooCommerce from plain WordPress.
 */
export function detectPlatform({ $, html, finalUrl = '', headers = {} }) {
  const lowerHtml = (html || '').toLowerCase();
  const generator = (getMetaContent($, 'generator') || '').toLowerCase();
  const bodyClass = ($('body').attr('class') || '').toLowerCase();
  const headerEntries = Object.entries(headers || {}).map(([k, v]) => `${k.toLowerCase()}:${String(v).toLowerCase()}`);
  const headerBlob = headerEntries.join('\n');
  const urlLower = String(finalUrl).toLowerCase();

  const scores = new Map();
  const signals = new Map();

  const addSignal = (platform, weight, label) => {
    scores.set(platform, (scores.get(platform) || 0) + weight);
    if (!signals.has(platform)) signals.set(platform, []);
    const list = signals.get(platform);
    if (!list.includes(label)) list.push(label);
  };

  // Salla (MENA)
  if (/cdn\.salla\.sa|cdn\.assets\.salla\.network|cdn\.salla\.cloud/.test(lowerHtml)) addSignal('salla', 4, 'Salla CDN assets');
  if (/<salla-[a-z-]+|salla-products-list|salla-button/.test(lowerHtml)) addSignal('salla', 3, 'Salla Twilight web components');
  if (/window\.salla\b|salla\.twilight|twilight\.bundle/.test(lowerHtml)) addSignal('salla', 3, 'Salla runtime/Twilight JS');
  if (generator.includes('salla') || urlLower.includes('.salla.sa')) addSignal('salla', 4, 'Salla generator/domain');
  if (/x-powered-by:.*salla/.test(headerBlob)) addSignal('salla', 3, 'Salla response header');

  // Zid (MENA)
  if (/media\.zid\.store|cdn\.zid\.sa|assets\.zid\.store/.test(lowerHtml)) addSignal('zid', 4, 'Zid CDN assets');
  if (/window\.zid\b|zid-theme|zidapp|zid_checkout/.test(lowerHtml)) addSignal('zid', 3, 'Zid runtime/markup');
  if (generator.includes('zid') || urlLower.includes('.zid.store')) addSignal('zid', 4, 'Zid generator/domain');
  if (/x-zid-|x-powered-by:.*zid/.test(headerBlob)) addSignal('zid', 3, 'Zid response header');

  // Shopify
  if (/cdn\.shopify\.com/.test(lowerHtml)) addSignal('shopify', 4, 'cdn.shopify.com assets');
  if (/window\.shopify\b|shopify\.theme|shopify\.shop/.test(lowerHtml)) addSignal('shopify', 3, 'Shopify JS object');
  if (/shopify-section|myshopify\.com/.test(lowerHtml) || urlLower.includes('.myshopify.com')) addSignal('shopify', 2, 'Shopify section/domain');
  if (/x-shopify-stage:|x-shopid:|x-shopify-nginx-noip:/.test(headerBlob)) addSignal('shopify', 4, 'Shopify response header');
  if (generator.includes('shopify')) addSignal('shopify', 3, 'Shopify meta generator');

  // WooCommerce
  if (/wp-content\/plugins\/woocommerce/.test(lowerHtml)) addSignal('woocommerce', 4, 'WooCommerce plugin assets');
  if (generator.includes('woocommerce')) addSignal('woocommerce', 4, 'WooCommerce meta generator');
  if (/\bwoocommerce(?:-page|-no-js|-js|-cart|-checkout)?\b/.test(bodyClass)) addSignal('woocommerce', 3, 'WooCommerce body class');
  if (/wc_add_to_cart_params|wc-blocks|wc-cart-fragments|woocommerce_params/.test(lowerHtml)) addSignal('woocommerce', 2, 'WooCommerce JS params/blocks');

  // WordPress
  if (/wp-content\/|wp-includes\//.test(lowerHtml)) addSignal('wordpress', 3, 'wp-content/wp-includes paths');
  if (generator.includes('wordpress')) addSignal('wordpress', 4, 'WordPress meta generator');
  if (/rel=["']https:\/\/api\.w\.org\/["']|\/wp-json\//.test(lowerHtml)) addSignal('wordpress', 2, 'WordPress REST API link');
  if (/x-pingback:.*xmlrpc\.php/.test(headerBlob)) addSignal('wordpress', 2, 'WordPress xmlrpc header');

  // EasyOrders (MENA)
  if (/files\.easy-orders\.net|cdn\.easy-orders\.net|easy-orders\.net|easyorders\.app/.test(lowerHtml)) addSignal('easyorders', 4, 'EasyOrders CDN/assets');
  if (urlLower.includes('easy-orders.net') || urlLower.includes('easyorders')) addSignal('easyorders', 4, 'EasyOrders domain');
  if (generator.includes('easyorders') || generator.includes('easy-orders') || /window\.__easyorders|easy-orders-store/.test(lowerHtml)) {
    addSignal('easyorders', 3, 'EasyOrders generator/runtime');
  }

  // YouCan (MENA)
  if (/cdn\.youcan\.shop|static\.youcan\.shop|youcan\.shop/.test(lowerHtml)) addSignal('youcan', 4, 'YouCan CDN/assets');
  if (urlLower.includes('.youcan.shop')) addSignal('youcan', 4, 'YouCan domain');
  if (/window\.dotshop\b|cdn\.dotshop|youcan-pay|youcanpay/.test(lowerHtml)) addSignal('youcan', 3, 'YouCan/Dotshop runtime');
  if (generator.includes('youcan')) addSignal('youcan', 3, 'YouCan meta generator');

  // Magento / Adobe Commerce
  if (/text\/x-magento-init|data-mage-init/.test(lowerHtml)) addSignal('magento', 4, 'Magento RequireJS init');
  if (/\/static\/version\d+\/|mage\.cookies|magento_catalog|magento_theme/.test(lowerHtml)) addSignal('magento', 3, 'Magento static/JS assets');
  if (/x-magento-/.test(headerBlob)) addSignal('magento', 4, 'Magento response header');
  if (generator.includes('magento')) addSignal('magento', 3, 'Magento meta generator');

  // OpenCart
  if (/catalog\/view\/theme\/|catalog\/view\/javascript\/common\.js/.test(lowerHtml)) addSignal('opencart', 4, 'OpenCart catalog theme/JS');
  if (/index\.php\?route=(?:common|product|checkout|account)\//.test(lowerHtml)) addSignal('opencart', 3, 'OpenCart route URLs');
  if (generator.includes('opencart')) addSignal('opencart', 3, 'OpenCart meta generator');

  // ExpandCart (MENA)
  if (/cdn\.expandcart\.com|expandcart\.com/.test(lowerHtml)) addSignal('expandcart', 4, 'ExpandCart CDN/assets');
  if (urlLower.includes('expandcart.com')) addSignal('expandcart', 4, 'ExpandCart domain');
  if (generator.includes('expandcart') || /x-expandcart/.test(headerBlob)) addSignal('expandcart', 3, 'ExpandCart generator/header');

  // Prefer WooCommerce over plain WordPress whenever WooCommerce has clear evidence.
  if ((scores.get('woocommerce') || 0) >= 3 && (scores.get('wordpress') || 0) > 0) {
    scores.set('woocommerce', scores.get('woocommerce') + scores.get('wordpress'));
    const wpSignals = signals.get('wordpress') || [];
    for (const s of wpSignals) {
      addSignal('woocommerce', 0, `Built on WordPress (${s})`);
    }
  }

  let bestPlatform = 'unknown';
  let bestScore = 0;
  for (const [platform, score] of scores.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestPlatform = platform;
    }
  }

  if (bestScore === 0) {
    return { platform: 'unknown', platformConfidence: 'low', platformSignals: [] };
  }

  const platformConfidence = bestScore >= 5 ? 'high' : bestScore >= 3 ? 'medium' : 'low';
  return {
    platform: bestPlatform,
    platformConfidence,
    platformSignals: signals.get(bestPlatform) || [],
  };
}

/**
 * Inspects HTML lang, dir, Arabic visible text, RTL/lang mismatches, and hreflang tags.
 */
export function detectLocalization({ $ }) {
  const htmlEl = $('html').first();
  const htmlLangRaw = (htmlEl.attr('lang') || '').trim();
  const htmlDirRaw = (htmlEl.attr('dir') || '').trim().toLowerCase();
  const htmlLang = htmlLangRaw || null;
  const htmlDir = htmlDirRaw || null;

  const cloned = $.root().clone();
  cloned.find('script, style, noscript, template, svg').remove();
  const visibleText = (cloned.find('body').text() || cloned.text() || '').replace(/\s+/g, ' ').trim();
  const arabicMatches = visibleText.match(/[\u0600-\u06FF]/g);
  const arabicCharCount = arabicMatches ? arabicMatches.length : 0;
  const hasArabicContent = arabicCharCount >= 20;

  const rtlMismatch = (hasArabicContent && htmlDir !== 'rtl') || (!hasArabicContent && htmlDir === 'rtl');
  const langMismatch = hasArabicContent && (!htmlLang || !htmlLang.toLowerCase().startsWith('ar'));

  const hreflangs = [];
  const seenPairs = new Set();
  $('link[rel]').each((_, el) => {
    const rel = ($(el).attr('rel') || '').toLowerCase().split(/\s+/);
    if (!rel.includes('alternate')) return;
    const hreflang = ($(el).attr('hreflang') || '').trim();
    const href = ($(el).attr('href') || '').trim();
    if (!hreflang || !href) return;
    const key = `${hreflang.toLowerCase()}|${href}`;
    if (seenPairs.has(key)) return;
    seenPairs.add(key);
    hreflangs.push({ hreflang, href });
  });

  const lowerCodes = hreflangs.map((h) => h.hreflang.toLowerCase());
  const hasXDefault = lowerCodes.includes('x-default');
  const hasArHreflang = lowerCodes.some((c) => c === 'ar' || c.startsWith('ar-'));
  const hasEnHreflang = lowerCodes.some((c) => c === 'en' || c.startsWith('en-'));
  const distinctLanguages = unique(
    lowerCodes.filter((c) => c !== 'x-default').map((c) => c.split('-')[0]),
  );

  return {
    htmlLang,
    htmlDir,
    arabicCharCount,
    hasArabicContent,
    rtlMismatch,
    langMismatch,
    hreflangCount: hreflangs.length,
    hreflangs,
    hasXDefault,
    hasArHreflang,
    hasEnHreflang,
    distinctHreflangLanguages: distinctLanguages,
  };
}

function collectJsonLdNodes(value, typesSet, sameAsSet, visited) {
  if (!value || typeof value !== 'object') return;
  if (visited.has(value)) return;
  visited.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      collectJsonLdNodes(item, typesSet, sameAsSet, visited);
    }
    return;
  }

  const rawType = value['@type'];
  if (typeof rawType === 'string') {
    const clean = rawType.replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '').trim();
    if (clean) typesSet.add(clean);
  } else if (Array.isArray(rawType)) {
    for (const t of rawType) {
      if (typeof t === 'string') {
        const clean = t.replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '').trim();
        if (clean) typesSet.add(clean);
      }
    }
  }

  const rawSameAs = value.sameAs;
  if (typeof rawSameAs === 'string' && rawSameAs.trim()) {
    sameAsSet.add(rawSameAs.trim());
  } else if (Array.isArray(rawSameAs)) {
    for (const entry of rawSameAs) {
      if (typeof entry === 'string' && entry.trim()) {
        sameAsSet.add(entry.trim());
      }
    }
  }

  if (Array.isArray(value['@graph'])) {
    collectJsonLdNodes(value['@graph'], typesSet, sameAsSet, visited);
  }

  for (const [k, v] of Object.entries(value)) {
    if (k === '@type' || k === 'sameAs' || k === '@graph' || k === '@context') continue;
    if (v && typeof v === 'object') {
      collectJsonLdNodes(v, typesSet, sameAsSet, visited);
    }
  }
}

/**
 * Inspects technical SEO, meta tags, canonical, headings, images, Open Graph, and JSON-LD.
 */
export function detectSeo({ $, finalUrl, headers = {} }) {
  const titleText = $('title').first().text().replace(/\s+/g, ' ').trim();
  const title = titleText || null;
  const titleLength = titleText.length;

  const metaDescription = getMetaContent($, 'description', 'name');
  const metaDescriptionLength = metaDescription ? metaDescription.length : 0;

  const robotsValues = [];
  $('meta[name]').each((_, el) => {
    const name = ($(el).attr('name') || '').trim().toLowerCase();
    if (name === 'robots' || name === 'googlebot') {
      const content = ($(el).attr('content') || '').trim();
      if (content) robotsValues.push(content);
    }
  });
  const metaRobots = robotsValues.length ? robotsValues.join(', ') : null;
  const xRobotsTag = headers['x-robots-tag'] || null;
  const combinedRobots = [metaRobots, xRobotsTag].filter(Boolean).join(', ');
  const isNoindex = /\bnoindex\b/i.test(combinedRobots);
  const isNofollow = /\bnofollow\b/i.test(combinedRobots);

  const hasViewport = Boolean(getMetaContent($, 'viewport', 'name'));

  let canonical = null;
  $('link[rel]').each((_, el) => {
    if (canonical !== null) return;
    const rel = ($(el).attr('rel') || '').toLowerCase().split(/\s+/);
    if (rel.includes('canonical')) {
      const href = ($(el).attr('href') || '').trim();
      if (href) canonical = href;
    }
  });
  const canonicalMissing = !canonical;
  let canonicalMatchesFinalUrl = null;
  if (canonical && finalUrl) {
    const normCanonical = normalizeUrlForComparison(canonical, finalUrl);
    const normFinal = normalizeUrlForComparison(finalUrl);
    canonicalMatchesFinalUrl = Boolean(normCanonical && normFinal && normCanonical === normFinal);
  }

  const h1Texts = [];
  $('h1').each((_, el) => {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (h1Texts.length < 20) {
      h1Texts.push(text.slice(0, 200));
    }
  });
  const h1Count = $('h1').length;

  let prevLevel = null;
  let hasHeadingSkip = false;
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const tag = (el.tagName || el.name || '').toLowerCase();
    const level = Number.parseInt(tag.slice(1), 10);
    if (!Number.isInteger(level)) return;
    if (prevLevel !== null && level > prevLevel + 1) {
      hasHeadingSkip = true;
    }
    prevLevel = level;
  });

  let totalImages = 0;
  let missingAltCount = 0;
  let emptyAltCount = 0;
  let lazyImagesCount = 0;
  $('img').each((_, el) => {
    totalImages += 1;
    const alt = $(el).attr('alt');
    if (alt === undefined) {
      missingAltCount += 1;
    } else if (alt.trim() === '') {
      emptyAltCount += 1;
    }
    const loading = ($(el).attr('loading') || '').trim().toLowerCase();
    if (loading === 'lazy' || $(el).attr('data-src') !== undefined || $(el).attr('data-lazy-src') !== undefined) {
      lazyImagesCount += 1;
    }
  });

  const ogTitle = getMetaContent($, 'og:title', 'property') || getMetaContent($, 'og:title', 'name');
  const ogDescription = getMetaContent($, 'og:description', 'property') || getMetaContent($, 'og:description', 'name');
  const ogImage = (
    getMetaContent($, 'og:image', 'property')
    || getMetaContent($, 'og:image:url', 'property')
    || getMetaContent($, 'og:image', 'name')
  );
  const twitterCard = getMetaContent($, 'twitter:card', 'name') || getMetaContent($, 'twitter:card', 'property');

  let jsonLdCount = 0;
  let jsonLdInvalidCount = 0;
  const typesSet = new Set();
  const sameAsSet = new Set();
  const visited = new WeakSet();

  $('script[type]').each((_, el) => {
    const type = ($(el).attr('type') || '').trim().toLowerCase().split(';')[0].trim();
    if (type !== 'application/ld+json') return;
    jsonLdCount += 1;
    const raw = $(el).text().trim();
    if (!raw) {
      jsonLdInvalidCount += 1;
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      collectJsonLdNodes(parsed, typesSet, sameAsSet, visited);
    } catch {
      jsonLdInvalidCount += 1;
    }
  });

  const schemaTypes = [...typesSet];
  const lowerTypes = new Set(schemaTypes.map((t) => t.toLowerCase()));

  return {
    title,
    titleLength,
    metaDescription,
    metaDescriptionLength,
    metaRobots,
    isNoindex,
    isNofollow,
    hasViewport,
    canonical,
    canonicalMissing,
    canonicalMatchesFinalUrl,
    h1Count,
    h1Texts,
    hasHeadingSkip,
    totalImages,
    missingAltCount,
    emptyAltCount,
    lazyImagesCount,
    ogTitle,
    ogDescription,
    ogImage,
    twitterCard,
    jsonLdCount,
    jsonLdInvalidCount,
    schemaTypes,
    hasOrganization: (
      lowerTypes.has('organization')
      || lowerTypes.has('onlinestore')
      || lowerTypes.has('store')
      || lowerTypes.has('localbusiness')
      || lowerTypes.has('corporation')
    ),
    hasPerson: lowerTypes.has('person'),
    hasWebSite: lowerTypes.has('website'),
    hasProduct: lowerTypes.has('product') || lowerTypes.has('productgroup'),
    hasFAQPage: lowerTypes.has('faqpage'),
    hasBreadcrumbList: lowerTypes.has('breadcrumblist'),
    sameAsCount: sameAsSet.size,
  };
}

function matchAllGroup1(text, regex) {
  const results = [];
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match[1]) results.push(match[1]);
  }
  return results;
}

function countOccurrences(items) {
  const counts = new Map();
  for (const item of items) {
    counts.set(item, (counts.get(item) || 0) + 1);
  }
  return counts;
}

/**
 * Inspects raw HTML for analytics and advertising pixels. Does not execute JS.
 */
export function detectTracking({ $, html }) {
  const raw = html || '';
  const scriptTexts = [];
  const scriptSrcs = [];
  $('script').each((_, el) => {
    const src = $(el).attr('src');
    if (src) scriptSrcs.push(src);
    const body = $(el).text();
    if (body) scriptTexts.push(body);
  });
  const allScripts = scriptTexts.join('\n');
  const allSrcs = scriptSrcs.join('\n');

  // Meta Pixel
  const metaInitCalls = matchAllGroup1(allScripts, /\bfbq\s*\(\s*['"]init['"]\s*,\s*['"]?(\d{5,20})['"]?/gi);
  const metaImgIds = matchAllGroup1(raw, /facebook\.com\/tr\?[^"'<>\s]*?\bid=(\d{5,20})/gi);
  const metaPixelIds = unique([...metaInitCalls, ...metaImgIds]);
  const metaPixelInitCount = metaInitCalls.length;
  const hasMetaPixel = metaPixelIds.length > 0 || /connect\.facebook\.net\/[^"'<>\s]*fbevents\.js/i.test(raw);

  // Google Tag Manager
  const gtmScriptLoads = [
    ...matchAllGroup1(allSrcs, /googletagmanager\.com\/gtm\.js\?[^"'<>\s]*?\bid=(GTM-[A-Z0-9]{5,10})/gi),
    ...matchAllGroup1(allScripts, /gtm\.js['"][^;]{0,200}(GTM-[A-Z0-9]{5,10})/gi),
    ...matchAllGroup1(allScripts, /['"](GTM-[A-Z0-9]{5,10})['"]\s*\)\s*;?/gi),
  ].map((s) => s.toUpperCase());
  const gtmIds = unique([
    ...matchAllGroup1(raw, /\b(GTM-[A-Z0-9]{5,10})\b/g),
    ...gtmScriptLoads,
  ]);
  const hasGtm = gtmIds.length > 0 || /googletagmanager\.com\/gtm\.js/i.test(raw);

  // Count distinct gtm.js load references without double-counting snippet inner match + wrapper match.
  const gtmExplicitLoadCounts = countOccurrences(
    [
      ...matchAllGroup1(allSrcs, /googletagmanager\.com\/gtm\.js\?[^"'<>\s]*?\bid=(GTM-[A-Z0-9]{5,10})/gi),
      ...matchAllGroup1(allScripts, /\}\)\s*\(\s*window\s*,\s*document\s*,\s*['"]script['"]\s*,\s*['"][^'"]+['"]\s*,\s*['"](GTM-[A-Z0-9]{5,10})['"]\s*\)/gi),
    ].map((s) => s.toUpperCase()),
  );

  // GA4
  const ga4ConfigCalls = matchAllGroup1(allScripts, /\bgtag\s*\(\s*['"]config['"]\s*,\s*['"](G-[A-Z0-9]{6,14})['"]/gi)
    .map((s) => s.toUpperCase());
  const ga4SrcIds = matchAllGroup1(raw, /googletagmanager\.com\/gtag\/js\?[^"'<>\s]*?\bid=(G-[A-Z0-9]{6,14})/gi)
    .map((s) => s.toUpperCase());
  const ga4JsonIds = matchAllGroup1(raw, /["']measurement_id["']\s*:\s*["'](G-[A-Z0-9]{6,14})["']/gi)
    .map((s) => s.toUpperCase());
  const ga4Ids = unique([...ga4ConfigCalls, ...ga4SrcIds, ...ga4JsonIds]);
  const hasGa4 = ga4Ids.length > 0;

  // Google Ads
  const gadsConfig = matchAllGroup1(allScripts, /\bgtag\s*\(\s*['"]config['"]\s*,\s*['"](AW-\d{7,14})['"]/gi)
    .map((s) => s.toUpperCase());
  const gadsSrc = matchAllGroup1(raw, /googletagmanager\.com\/gtag\/js\?[^"'<>\s]*?\bid=(AW-\d{7,14})/gi)
    .map((s) => s.toUpperCase());
  const gadsLegacy = matchAllGroup1(raw, /googleadservices\.com\/pagead\/conversion\/(\d{7,14})/gi)
    .map((id) => `AW-${id}`);
  const googleAdsIds = unique([...gadsConfig, ...gadsSrc, ...gadsLegacy]);
  const hasGoogleAds = googleAdsIds.length > 0;

  // TikTok Pixel
  const tiktokIds = unique([
    ...matchAllGroup1(allScripts, /\bttq\.load\s*\(\s*['"]([A-Z0-9]{10,30})['"]/gi),
    ...matchAllGroup1(raw, /analytics\.tiktok\.com\/i18n\/pixel\/events\.js[^"'<>\s]*?\bsdkid=([A-Z0-9]{10,30})/gi),
  ]);
  const hasTikTokPixel = tiktokIds.length > 0 || /analytics\.tiktok\.com\/i18n\/pixel/i.test(raw);

  // Snapchat Pixel
  const snapIds = unique(
    matchAllGroup1(allScripts, /\bsnaptr\s*\(\s*['"]init['"]\s*,\s*['"]([a-f0-9-]{8,40})['"]/gi)
      .map((s) => s.toLowerCase()),
  );
  const hasSnapchatPixel = snapIds.length > 0 || /sc-static\.net\/scevent\.min\.js/i.test(raw);

  // X (Twitter), Clarity, Hotjar, Pinterest
  const hasXPixel = (
    /static\.ads-twitter\.com\/uwt\.js/i.test(raw)
    || /\btwq\s*\(\s*['"](?:init|config)['"]/i.test(allScripts)
    || /analytics\.twitter\.com\/i\/adsct/i.test(raw)
  );
  const hasClarity = /clarity\.ms\/tag\//i.test(raw) || /\bwindow\.clarity\b/i.test(allScripts);
  const hasHotjar = /static\.hotjar\.com\/c\/hotjar-/i.test(raw) || /\bwindow\._hjSettings\b/i.test(allScripts);
  const hasPinterestTag = /s\.pinimg\.com\/ct\/core\.js/i.test(raw) || /\bpintrk\s*\(\s*['"]load['"]/i.test(allScripts);

  const duplicateTrackingWarnings = [];
  const duplicateInitCount = { count: 0 };
  const multipleIdCount = { count: 0 };

  for (const [id, count] of countOccurrences(metaInitCalls).entries()) {
    if (count >= 2) {
      duplicateTrackingWarnings.push(`Meta Pixel ${id} is initialized ${count} times via fbq('init').`);
      duplicateInitCount.count += 1;
    }
  }
  if (metaPixelIds.length > 1) {
    duplicateTrackingWarnings.push(
      `Multiple distinct Meta Pixel IDs detected (${metaPixelIds.join(', ')}). Confirm this is intentional to avoid duplicate events.`,
    );
    multipleIdCount.count += 1;
  }

  for (const [id, count] of gtmExplicitLoadCounts.entries()) {
    if (count >= 2) {
      duplicateTrackingWarnings.push(`GTM container ${id} is loaded ${count} times.`);
      duplicateInitCount.count += 1;
    }
  }
  if (gtmIds.length > 1) {
    duplicateTrackingWarnings.push(`Multiple GTM container IDs detected (${gtmIds.join(', ')}).`);
    multipleIdCount.count += 1;
  }

  for (const [id, count] of countOccurrences(ga4ConfigCalls).entries()) {
    if (count >= 2) {
      duplicateTrackingWarnings.push(`GA4 ID ${id} is configured ${count} times via gtag('config').`);
      duplicateInitCount.count += 1;
    }
  }
  if (ga4Ids.length > 1) {
    duplicateTrackingWarnings.push(`Multiple distinct GA4 measurement IDs detected (${ga4Ids.join(', ')}).`);
    multipleIdCount.count += 1;
  }

  const totalPlatformsDetected = [
    hasMetaPixel,
    hasGtm,
    hasGa4,
    hasGoogleAds,
    hasTikTokPixel,
    hasSnapchatPixel,
    hasXPixel,
    hasClarity,
    hasHotjar,
    hasPinterestTag,
  ].filter(Boolean).length;

  const gtmDetectedNote = hasGtm
    ? `Google Tag Manager (${gtmIds.length ? gtmIds.join(', ') : 'detected'}) was found. Because this Actor inspects raw HTML without executing JavaScript, additional pixels or analytics tags loaded dynamically inside GTM may not appear in these results.`
    : null;

  return {
    hasMetaPixel,
    metaPixelIds,
    metaPixelInitCount,
    hasGtm,
    gtmIds,
    hasGa4,
    ga4Ids,
    hasGoogleAds,
    googleAdsIds,
    hasTikTokPixel,
    tiktokPixelIds: tiktokIds,
    hasSnapchatPixel,
    snapchatPixelIds: snapIds,
    hasXPixel,
    hasClarity,
    hasHotjar,
    hasPinterestTag,
    totalPlatformsDetected,
    duplicateTrackingWarnings,
    duplicateInitCount: duplicateInitCount.count,
    multipleIdCount: multipleIdCount.count,
    gtmDetectedNoteActive: hasGtm,
    gtmDetectedNote,
  };
}
