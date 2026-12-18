import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import * as cheerio from 'cheerio';

import { auditUrl, createAuditContext } from '../src/auditor.js';
import { detectLocalization, detectPlatform, detectSeo, detectTracking } from '../src/detectors.js';
import { HostRateLimiter, isBlockedIp, safeFetch, validateTargetUrl } from '../src/http.js';
import { getAiBotStatuses, isPathAllowed, parseRobotsTxt } from '../src/robots.js';
import { computeScores } from '../src/scoring.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function makeHtml({
  lang = 'ar',
  dir = 'rtl',
  head = '',
  body = '',
  bodyClass = '',
} = {}) {
  const attrs = [lang !== null ? `lang="${lang}"` : '', dir !== null ? `dir="${dir}"` : ''].filter(Boolean).join(' ');
  const bAttr = bodyClass ? ` class="${bodyClass}"` : '';
  return `<!doctype html><html ${attrs}><head><meta charset="utf-8">${head}</head><body${bAttr}>${body}</body></html>`;
}

describe('MENA Store Auditor — Unit & Integration Suite', () => {
  let serverA;
  let baseUrlA;
  let hostA;
  let hitsA;

  let serverB;
  let baseUrlB;

  before(async () => {
    hitsA = new Map();
    const bump = (p) => hitsA.set(p, (hitsA.get(p) || 0) + 1);

    serverA = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, 'http://127.0.0.1');
      const pathname = reqUrl.pathname;
      bump(pathname);

      if (pathname === '/robots.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end([
          'User-agent: *',
          'Disallow: /private-area/',
          'Allow: /private-area/public.html',
          '',
          'User-agent: GPTBot',
          'Disallow: /',
          '',
          'User-agent: ClaudeBot',
          'Allow: /',
          '',
          'User-agent: Google-Extended',
          'Disallow: /',
          '',
          `Sitemap: ${baseUrlA}/sitemap.xml`,
        ].join('\n'));
        return;
      }

      if (pathname === '/sitemap.xml') {
        res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
        res.end(`<?xml version="1.0" encoding="UTF-8"?>
          <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
            <url><loc>${baseUrlA}/healthy-store</loc></url>
            <url><loc>${baseUrlA}/page-a</loc></url>
            <url><loc>${baseUrlA}/page-b</loc></url>
            <url><loc>${baseUrlA}/gzip-page</loc></url>
          </urlset>`);
        return;
      }

      if (pathname === '/llms.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end([
          '# Sample MENA Store',
          '',
          '> Great Arabic storefront documentation.',
          '',
          `- [Home](${baseUrlA}/healthy-store)`,
          `- [No-HEAD OK](${baseUrlA}/head-405)`,
          `- [Broken Page](${baseUrlA}/missing-doc)`,
        ].join('\n'));
        return;
      }

      if (pathname === '/llms-full.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('# Sample MENA Store Full Context\nDetailed store catalog overview.');
        return;
      }

      if (pathname === '/.well-known/mcp/server-card.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'sample-store', version: '1.0' }));
        return;
      }

      if (pathname === '/head-405') {
        if (req.method === 'HEAD') {
          res.writeHead(405);
          res.end();
        } else {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('ok via get');
        }
        return;
      }

      if (pathname === '/missing-doc') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }

      if (pathname === '/healthy-store') {
        if ((req.headers.accept || '').toLowerCase().includes('text/markdown')) {
          res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
          res.end('# متجر العطور الفاخرة\nمرحبا بكم في متجرنا الإلكتروني.');
          return;
        }
        const html = makeHtml({
          lang: 'ar',
          dir: 'rtl',
          head: `
            <title>متجر العطور الفاخرة — تسوق أونلاين في السعودية</title>
            <meta name="description" content="اكتشف أفضل العطور الشرقية والفرنسية الأصلية بأسعار مميزة وشحن سريع لجميع مدن المملكة العربية السعودية مع ضمان الجودة الكامل.">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="canonical" href="${baseUrlA}/healthy-store">
            <meta property="og:title" content="متجر العطور الفاخرة">
            <meta property="og:description" content="عطور أصلية وشحن سريع">
            <meta property="og:image" content="${baseUrlA}/og.jpg">
            <meta name="twitter:card" content="summary_large_image">
            <script src="https://cdn.salla.sa/twilight/theme.js"></script>
            <script>
              window.Salla = {};
              fbq('init', '123456789012345');
              gtag('config', 'G-ABCDE12345');
            </script>
            <noscript><img src="https://www.facebook.com/tr?id=123456789012345&ev=PageView"></noscript>
            <script type="application/ld+json">${JSON.stringify({
              '@context': 'https://schema.org',
              '@graph': [
                { '@type': 'Organization', name: 'متجر العطور', sameAs: ['https://instagram.com/sample', 'https://x.com/sample'] },
                { '@type': 'WebSite', name: 'متجر العطور' },
                { '@type': 'Product', name: 'عود ملكي' },
              ],
            })}</script>
          `,
          body: `
            <h1>متجر العطور الفاخرة للعطور الشرقية</h1>
            <h2>الأكثر مبيعاً هذا الأسبوع</h2>
            <p>أهلاً بكم في متجرنا الإلكتروني المتخصص في العطور الفاخرة والعود الأصلي.</p>
            <salla-products-list></salla-products-list>
            <img src="/a.jpg" alt="عود ملكي فاخر" loading="lazy">
            <img src="/b.jpg" alt="">
          `,
        });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (pathname === '/page-a' || pathname === '/page-b' || pathname === '/private-area/secret') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(makeHtml({
          lang: 'en',
          dir: 'ltr',
          head: '<title>Simple Page For Host Cache Verification Test</title><meta name="viewport" content="width=device-width, initial-scale=1">',
          body: `<h1>${pathname}</h1><p>Hello world caching test page.</p>`,
        }));
        return;
      }

      if (pathname === '/gzip-page') {
        const html = makeHtml({
          lang: 'en',
          dir: 'ltr',
          head: `<title>Gzip Compressed Test Page For Auditor Verification</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="canonical" href="${baseUrlA}/gzip-page">`,
          body: `<h1>Compressed Storefront</h1><p>${'Quality e-commerce goods delivered quickly across the region. '.repeat(40)}</p>`,
        });
        const gz = zlib.gzipSync(Buffer.from(html, 'utf8'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip' });
        res.end(gz);
        return;
      }

      if (pathname === '/hop1') {
        res.writeHead(301, { Location: '/hop2' });
        res.end();
        return;
      }
      if (pathname === '/hop2') {
        res.writeHead(302, { Location: '/healthy-store' });
        res.end();
        return;
      }
      if (pathname === '/redirect-ssrf-meta') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      if (pathname === '/redirect-ssrf-local') {
        res.writeHead(302, { Location: 'http://127.0.0.1:1/admin' });
        res.end();
        return;
      }
      if (pathname === '/redirect-loop') {
        res.writeHead(302, { Location: '/redirect-loop' });
        res.end();
        return;
      }
      if (pathname === '/forbidden') {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body>Access Denied</body></html>');
        return;
      }
      if (pathname === '/ratelimit') {
        res.writeHead(429, { 'Content-Type': 'text/plain' });
        res.end('Too Many Requests');
        return;
      }
      if (pathname === '/cf-challenge') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<!doctype html><html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/h/b"></script><script>window._cf_chl_opt={};</script></body></html>');
        return;
      }
      if (pathname === '/server-error') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Internal Error');
        return;
      }
      if (pathname === '/slow') {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end('<html><body>Slow</body></html>');
          }
        }, 600);
        return;
      }
      if (pathname === '/huge') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<html><body>${'A'.repeat(20000)}</body></html>`);
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise((resolve) => serverA.listen(0, '127.0.0.1', resolve));
    const addrA = serverA.address();
    hostA = `127.0.0.1:${addrA.port}`;
    baseUrlA = `http://${hostA}`;

    // Second mock server for sitemap index, SPA HTML fallback on /llms.txt, and invalid MCP JSON
    serverB = http.createServer((req, res) => {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      if (pathname === '/robots.txt') {
        res.writeHead(404);
        res.end();
        return;
      }
      if (pathname === '/sitemap_index.xml') {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(`<?xml version="1.0" encoding="UTF-8"?>
          <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
            <sitemap><loc>${baseUrlB}/post-sitemap.xml</loc></sitemap>
            <sitemap><loc>${baseUrlB}/product-sitemap.xml</loc></sitemap>
            <sitemap><loc>${baseUrlB}/page-sitemap.xml</loc></sitemap>
          </sitemapindex>`);
        return;
      }
      if (pathname === '/llms.txt') {
        // SPA catch-all returning 200 HTML should NOT count as valid llms.txt
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body>SPA Shell</body></html>');
        return;
      }
      if (pathname === '/.well-known/mcp/server-card.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{invalid json');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(makeHtml({
        lang: 'en',
        dir: 'ltr',
        head: '<title>Server B Storefront Testing Index Sitemap Only</title>',
        body: '<h1>Server B</h1><p>Testing sitemap index and invalid MCP card.</p>',
      }));
    });

    await new Promise((resolve) => serverB.listen(0, '127.0.0.1', resolve));
    baseUrlB = `http://127.0.0.1:${serverB.address().port}`;
  });

  after(async () => {
    await Promise.all([
      new Promise((resolve) => serverA.close(resolve)),
      new Promise((resolve) => serverB.close(resolve)),
    ]);
  });

  test('1. isBlockedIp blocks all private/loopback/metadata/IPv6-mapped ranges and allows public IPs', () => {
    const blocked = [
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '0.0.0.0',
      '100.64.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
      '0:0:0:0:0:ffff:10.0.0.5',
      '64:ff9b::10.0.0.1',
      'not-an-ip',
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIp(ip), true, `Expected ${ip} to be blocked`);
    }

    const allowed = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'];
    for (const ip of allowed) {
      assert.equal(isBlockedIp(ip), false, `Expected ${ip} to be allowed`);
    }
  });

  test('2. SSRF blocks loopback, localhost, metadata, private IPs, IPv6, bad schemes, and DNS-to-private', async () => {
    const badUrls = [
      'http://127.0.0.1',
      'http://localhost',
      'http://169.254.169.254',
      'http://10.0.0.1',
      'http://[::1]',
      'http://metadata.google.internal',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'http://user:pass@example.com/',
    ];
    for (const url of badUrls) {
      const result = await auditUrl(url, { delayBetweenRequestsMs: 100 });
      assert.equal(result.auditStatus, 'ssrf_blocked', `Expected ssrf_blocked for ${url}, got ${result.auditStatus}`);
      assert.equal(result.overallScore, null);
    }

    const dnsRebind = await validateTargetUrl('https://evil.example/', {
      lookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    assert.equal(dnsRebind.ok, false);
    assert.equal(dnsRebind.errorType, 'ssrf_blocked');

    const malformed = await auditUrl('not-a-valid-url');
    assert.equal(malformed.auditStatus, 'invalid_url');
    assert.equal(malformed.overallScore, null);
  });

  test('3. SSRF blocks redirects from an allowed mock origin to private/metadata IPs', async () => {
    const opts = {
      allowPrivateHostAllowlist: [hostA],
      delayBetweenRequestsMs: 0,
      checkRobotsAndSitemap: false,
      respectRobotsTxt: false,
    };

    const metaRes = await auditUrl(`${baseUrlA}/redirect-ssrf-meta`, opts);
    assert.equal(metaRes.auditStatus, 'ssrf_blocked');
    assert.equal(metaRes.overallScore, null);
    assert.equal(metaRes.redirectChain.includes('http://169.254.169.254/latest/meta-data/'), true);

    const localRes = await auditUrl(`${baseUrlA}/redirect-ssrf-local`, opts);
    assert.equal(localRes.auditStatus, 'ssrf_blocked');
    assert.equal(localRes.overallScore, null);
  });

  test('4. Platform detection covers MENA & global platforms and distinguishes WooCommerce from WordPress', () => {
    const cases = [
      ['salla', '<script src="https://cdn.salla.sa/app.js"></script><salla-button></salla-button>', {}, 'https://shop.sa'],
      ['zid', '<img src="https://media.zid.store/1.jpg"><script>window.zid={};</script>', {}, 'https://shop.zid.store'],
      ['woocommerce', '<link href="/wp-content/plugins/woocommerce/assets/css.css"><meta name="generator" content="WordPress 6.6"><meta name="generator" content="WooCommerce 9.1">', {}, 'https://shop.com'],
      ['wordpress', '<link href="/wp-content/themes/hello/style.css"><meta name="generator" content="WordPress 6.6">', {}, 'https://blog.com'],
      ['shopify', '<script src="https://cdn.shopify.com/s/files/a.js"></script><script>window.Shopify={};</script>', { 'x-shopify-stage': 'production' }, 'https://shop.myshopify.com'],
      ['easyorders', '<img src="https://files.easy-orders.net/img.webp">', {}, 'https://store.easy-orders.net'],
      ['youcan', '<script src="https://cdn.youcan.shop/app.js"></script>', {}, 'https://brand.youcan.shop'],
      ['magento', '<script type="text/x-magento-init">{}</script><script src="/static/version123/Magento_Catalog/x.js"></script>', {}, 'https://megastore.com'],
      ['opencart', '<link href="catalog/view/theme/default/style.css"><a href="index.php?route=product/product&id=1">Buy</a>', {}, 'https://oc.com'],
      ['expandcart', '<script src="https://cdn.expandcart.com/store.js"></script>', {}, 'https://ec.com'],
      ['unknown', '<html><body><h1>Plain custom static site</h1></body></html>', {}, 'https://plain.example'],
    ];

    for (const [expected, snippet, headers, finalUrl] of cases) {
      const html = snippet.startsWith('<html') ? snippet : makeHtml({ head: snippet, body: snippet });
      const $ = cheerio.load(html);
      const res = detectPlatform({ $, html, finalUrl, headers });
      assert.equal(res.platform, expected, `Expected ${expected}, got ${res.platform} (${res.platformSignals.join(', ')})`);
      if (expected !== 'unknown') {
        assert.ok(res.platformSignals.length >= 1);
      }
    }
  });

  test('5. Arabic RTL/lang mismatch detection, single-language fairness, and bilingual hreflang', () => {
    const arText = 'مرحباً بكم في متجرنا الإلكتروني لبيع المنتجات الأصلية عالية الجودة.';

    const mismatchHtml = makeHtml({ lang: 'en', dir: 'ltr', body: `<p>${arText}</p>` });
    const mismatch = detectLocalization({ $: cheerio.load(mismatchHtml) });
    assert.equal(mismatch.hasArabicContent, true);
    assert.equal(mismatch.rtlMismatch, true);
    assert.equal(mismatch.langMismatch, true);

    const revMismatch = detectLocalization({ $: cheerio.load(makeHtml({ lang: 'en', dir: 'rtl', body: '<p>Pure English text only.</p>' })) });
    assert.equal(revMismatch.hasArabicContent, false);
    assert.equal(revMismatch.rtlMismatch, true);
    assert.equal(revMismatch.langMismatch, false);

    const bilingualHtml = makeHtml({
      lang: 'ar-SA',
      dir: 'rtl',
      head: `
        <link rel="alternate" hreflang="ar" href="https://store.example/ar">
        <link rel="alternate" hreflang="en" href="https://store.example/en">
        <link rel="alternate" hreflang="x-default" href="https://store.example/">
      `,
      body: `<p>${arText}</p>`,
    });
    const bilingual = detectLocalization({ $: cheerio.load(bilingualHtml) });
    assert.equal(bilingual.rtlMismatch, false);
    assert.equal(bilingual.langMismatch, false);
    assert.equal(bilingual.hreflangCount, 3);
    assert.equal(bilingual.hasXDefault, true);
    assert.equal(bilingual.hasArHreflang, true);
    assert.equal(bilingual.hasEnHreflang, true);

    // Single-language valid Arabic page gets 100 localizationScore with 0 hreflang tags
    const singleAr = detectLocalization({ $: cheerio.load(makeHtml({ lang: 'ar', dir: 'rtl', body: `<p>${arText}</p>` })) });
    const scores = computeScores({
      http: { finalUrl: 'https://x.com/', isHttps: true, redirectHops: 0, ttfbMs: 100, htmlSizeBytes: 500 },
      seo: detectSeo({ $: cheerio.load(makeHtml()), finalUrl: 'https://x.com/' }),
      localization: singleAr,
      tracking: detectTracking({ $: cheerio.load(makeHtml()), html: makeHtml() }),
      aiReadiness: null,
      checksEnabled: { checkRobotsAndSitemap: false, checkAiReadiness: false, checkMarkdownNegotiation: false },
    });
    assert.equal(scores.localizationScore, 100);
  });

  test('6. SEO detector catches canonical mismatch, multiple H1, heading skip, missing alt, and JSON-LD', () => {
    const html = makeHtml({
      head: `
        <title>Short</title>
        <meta name="description" content="Too short desc">
        <meta name="robots" content="index, follow">
        <link rel="canonical" href="https://other.example/page">
        <script type="application/ld+json">{ bad json</script>
        <script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Watch', sameAs: 'https://x.com/w' })}</script>
      `,
      body: `
        <h1>First</h1>
        <h1>Second</h1>
        <h3>Skipped H2</h3>
        <img src="/1.png">
        <img src="/2.png" alt="">
        <img src="/3.png" alt="Valid" loading="lazy">
      `,
    });
    const $ = cheerio.load(html);
    const seo = detectSeo({ $, finalUrl: 'https://store.example/page', headers: { 'x-robots-tag': 'noindex' } });
    assert.equal(seo.titleLength, 5);
    assert.equal(seo.isNoindex, true);
    assert.equal(seo.hasViewport, false);
    assert.equal(seo.canonicalMatchesFinalUrl, false);
    assert.equal(seo.h1Count, 2);
    assert.equal(seo.hasHeadingSkip, true);
    assert.equal(seo.totalImages, 3);
    assert.equal(seo.missingAltCount, 1);
    assert.equal(seo.emptyAltCount, 1);
    assert.equal(seo.lazyImagesCount, 1);
    assert.equal(seo.jsonLdCount, 2);
    assert.equal(seo.jsonLdInvalidCount, 1);
    assert.equal(seo.hasProduct, true);
    assert.equal(seo.sameAsCount, 1);
  });

  test('7. Tracking detector extracts IDs, flags duplicate Meta Pixel init, and emits GTM note', () => {
    const html = makeHtml({
      head: `
        <script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script>
        <script src="https://www.googletagmanager.com/gtag/js?id=G-9876543210"></script>
        <script>
          fbq('init', '111222333444');
          fbq('init', '111222333444');
          gtag('config', 'G-9876543210');
          gtag('config', 'AW-123456789');
          ttq.load('C1234567890ABCD');
          snaptr('init', 'a1b2c3d4-e5f6-7890-abcd-ef1234567890');
          twq('init', 'o1234');
          pintrk('load', '2612345678901');
        </script>
        <script src="https://www.clarity.ms/tag/xyz"></script>
        <script src="https://static.hotjar.com/c/hotjar-123.js"></script>
      `,
    });
    const $ = cheerio.load(html);
    const trk = detectTracking({ $, html });
    assert.equal(trk.hasMetaPixel, true);
    assert.deepEqual(trk.metaPixelIds, ['111222333444']);
    assert.equal(trk.metaPixelInitCount, 2);
    assert.equal(trk.hasGtm, true);
    assert.deepEqual(trk.gtmIds, ['GTM-ABC1234']);
    assert.equal(trk.hasGa4, true);
    assert.deepEqual(trk.ga4Ids, ['G-9876543210']);
    assert.equal(trk.hasGoogleAds, true);
    assert.deepEqual(trk.googleAdsIds, ['AW-123456789']);
    assert.equal(trk.hasTikTokPixel, true);
    assert.deepEqual(trk.tiktokPixelIds, ['C1234567890ABCD']);
    assert.equal(trk.hasSnapchatPixel, true);
    assert.deepEqual(trk.snapchatPixelIds, ['a1b2c3d4-e5f6-7890-abcd-ef1234567890']);
    assert.equal(trk.hasXPixel, true);
    assert.equal(trk.hasClarity, true);
    assert.equal(trk.hasHotjar, true);
    assert.equal(trk.hasPinterestTag, true);
    assert.equal(trk.totalPlatformsDetected, 10);
    assert.ok(trk.duplicateTrackingWarnings.some((w) => w.includes('initialized 2 times')));
    assert.equal(trk.gtmDetectedNoteActive, true);
    assert.ok(trk.gtmDetectedNote && trk.gtmDetectedNote.includes('GTM-ABC1234'));

    // Single fbq('init') + noscript tr?id= must NOT trigger duplicate warning
    const singleHtml = makeHtml({
      head: `<script>fbq('init', '555666777888');</script>`,
      body: `<noscript><img src="https://www.facebook.com/tr?id=555666777888&ev=PageView"></noscript>`,
    });
    const singleTrk = detectTracking({ $: cheerio.load(singleHtml), html: singleHtml });
    assert.equal(singleTrk.metaPixelInitCount, 1);
    assert.equal(singleTrk.duplicateTrackingWarnings.length, 0);
  });

  test('8. robots.txt parser handles AI bots, Allow/Disallow precedence, and Sitemap extraction', () => {
    const parsed = parseRobotsTxt([
      'User-agent: *',
      'Disallow: /private/',
      'Allow: /private/open.html',
      'User-agent: GPTBot',
      'Disallow: /',
      'User-agent: ClaudeBot',
      'Allow: /',
      'Sitemap: https://example.com/sitemap.xml',
    ].join('\n'));

    const bots = getAiBotStatuses(parsed);
    assert.equal(bots.GPTBot, 'disallowed');
    assert.equal(bots.ClaudeBot, 'allowed');
    assert.equal(bots.PerplexityBot, 'not_mentioned');
    assert.deepEqual(parsed.sitemaps, ['https://example.com/sitemap.xml']);

    assert.equal(isPathAllowed(parsed, '/private/secret', 'MENAStoreAuditor').allowed, false);
    assert.equal(isPathAllowed(parsed, '/private/open.html', 'MENAStoreAuditor').allowed, true);
    assert.equal(isPathAllowed(parsed, '/public', 'MENAStoreAuditor').allowed, true);
  });

  test('9. respectRobotsTxt skips disallowed path and allows when disabled', async () => {
    const blocked = await auditUrl(`${baseUrlA}/private-area/secret`, {
      allowPrivateHosts: true,
      delayBetweenRequestsMs: 0,
      respectRobotsTxt: true,
    });
    assert.equal(blocked.auditStatus, 'robots_disallowed');
    assert.equal(blocked.robotsAllowed, false);
    assert.equal(blocked.overallScore, null);

    const allowed = await auditUrl(`${baseUrlA}/private-area/secret`, {
      allowPrivateHosts: true,
      delayBetweenRequestsMs: 0,
      respectRobotsTxt: false,
      checkAiReadiness: false,
      checkMarkdownNegotiation: false,
    });
    assert.equal(allowed.auditStatus, 'ok');
    assert.equal(allowed.robotsAllowed, false);
  });

  test('10. End-to-end healthy Salla store audit + AI readiness + llms.txt link sample', async () => {
    const result = await auditUrl(`${baseUrlA}/healthy-store`, {
      allowPrivateHosts: true,
      delayBetweenRequestsMs: 0,
      checkLlmsLinksSample: 10,
    });

    assert.equal(result.auditStatus, 'ok');
    assert.equal(result.httpStatus, 200);
    assert.equal(result.platform, 'salla');
    assert.equal(result.platformConfidence, 'high');
    assert.equal(result.localizationScore, 100);
    assert.equal(result.trackingScore, 100);
    assert.equal(result.robotsExists, true);
    assert.equal(result.gptBotStatus, 'disallowed');
    assert.equal(result.claudeBotStatus, 'allowed');
    assert.equal(result.perplexityBotStatus, 'not_mentioned');
    assert.equal(result.sitemapExists, true);
    assert.equal(result.aiReadiness.sitemapIsIndex, false);
    assert.equal(result.sitemapEntryCount, 4);
    assert.equal(result.hasLlmsTxt, true);
    assert.equal(result.aiReadiness.llmsTxtHasH1, true);
    assert.equal(result.aiReadiness.llmsTxtLinkCount, 3);
    // /head-405 must succeed via GET fallback; only /missing-doc should be broken
    assert.equal(result.aiReadiness.llmsTxtBrokenSample.length, 1);
    assert.ok(result.aiReadiness.llmsTxtBrokenSample[0].url.endsWith('/missing-doc'));
    assert.equal(result.hasLlmsFullTxt, true);
    assert.equal(result.supportsMarkdownAccept, true);
    assert.equal(result.hasMcpServerCard, true);
    assert.equal(result.aiReadiness.mcpServerCardValidJson, true);
    assert.ok(result.overallScore >= 0 && result.overallScore <= 100);
  });

  test('11. Sitemap index, SPA HTML fallback for /llms.txt, and invalid MCP JSON', async () => {
    const result = await auditUrl(`${baseUrlB}/`, {
      allowPrivateHosts: true,
      delayBetweenRequestsMs: 0,
      checkMarkdownNegotiation: false,
    });
    assert.equal(result.auditStatus, 'ok');
    assert.equal(result.robotsExists, false);
    assert.equal(result.sitemapExists, true);
    assert.equal(result.aiReadiness.sitemapIsIndex, true);
    assert.equal(result.sitemapEntryCount, 3);
    assert.equal(result.hasLlmsTxt, false);
    assert.equal(result.hasMcpServerCard, false);
    assert.equal(result.aiReadiness.mcpServerCardStatus, 200);
    assert.equal(result.aiReadiness.mcpServerCardValidJson, false);
  });

  test('12. Redirect chain (2 hops), 403/429/CF interstitial, 500, timeout, and redirect loop', async () => {
    const opts = {
      allowPrivateHosts: true,
      delayBetweenRequestsMs: 0,
      checkRobotsAndSitemap: false,
      checkAiReadiness: false,
      checkMarkdownNegotiation: false,
      respectRobotsTxt: false,
    };

    const redir = await auditUrl(`${baseUrlA}/hop1`, opts);
    assert.equal(redir.auditStatus, 'ok');
    assert.equal(redir.redirectHops, 2);
    assert.equal(redir.redirectChain.length, 3);
    assert.ok(redir.finalUrl.endsWith('/healthy-store'));

    const forbidden = await auditUrl(`${baseUrlA}/forbidden`, opts);
    assert.equal(forbidden.auditStatus, 'blocked');
    assert.equal(forbidden.httpStatus, 403);
    assert.equal(forbidden.overallScore, null);

    const rateLimited = await auditUrl(`${baseUrlA}/ratelimit`, opts);
    assert.equal(rateLimited.auditStatus, 'rate_limited');
    assert.equal(rateLimited.httpStatus, 429);
    assert.equal(rateLimited.overallScore, null);

    const cf = await auditUrl(`${baseUrlA}/cf-challenge`, opts);
    assert.equal(cf.auditStatus, 'blocked');
    assert.equal(cf.overallScore, null);

    const err500 = await auditUrl(`${baseUrlA}/server-error`, opts);
    assert.equal(err500.auditStatus, 'http_error');
    assert.equal(err500.httpStatus, 500);
    assert.equal(err500.overallScore, null);

    const loop = await auditUrl(`${baseUrlA}/redirect-loop`, opts);
    assert.equal(loop.auditStatus, 'http_error');
    assert.ok(loop.errorMessage.toLowerCase().includes('loop'));

    const slow = await auditUrl(`${baseUrlA}/slow`, { ...opts, timeoutMs: 150 });
    assert.equal(slow.auditStatus, 'timeout');
    assert.equal(slow.overallScore, null);
  });

  test('13. Per-origin host cache fetches /robots.txt, /sitemap.xml, and /llms.txt only once', async () => {
    hitsA.clear();
    const ctx = createAuditContext({ delayBetweenRequestsMs: 0 });
    const opts = {
      allowPrivateHosts: true,
      delayBetweenRequestsMs: 0,
      checkMarkdownNegotiation: false,
    };

    const [r1, r2] = await Promise.all([
      auditUrl(`${baseUrlA}/page-a`, opts, ctx),
      auditUrl(`${baseUrlA}/page-b`, opts, ctx),
    ]);

    assert.equal(r1.auditStatus, 'ok');
    assert.equal(r2.auditStatus, 'ok');
    assert.equal(hitsA.get('/robots.txt'), 1);
    assert.equal(hitsA.get('/sitemap.xml'), 1);
    assert.equal(hitsA.get('/llms.txt'), 1);
  });

  test('14. Gzip response decompresses cleanly and preserves content-encoding', async () => {
    const res = await auditUrl(`${baseUrlA}/gzip-page`, {
      allowPrivateHosts: true,
      delayBetweenRequestsMs: 0,
      checkRobotsAndSitemap: false,
      checkAiReadiness: false,
      checkMarkdownNegotiation: false,
      respectRobotsTxt: false,
    });
    assert.equal(res.auditStatus, 'ok');
    assert.equal(res.contentEncoding, 'gzip');
    assert.ok(res.htmlSizeBytes > 1024);
    assert.equal(res.issues.some((i) => i.code === 'seo_no_compression'), false);
  });

  test('15. safeFetch enforces maxBytes cap cleanly', async () => {
    const res = await safeFetch(`${baseUrlA}/huge`, {
      allowPrivateHosts: true,
      maxBytes: 1024,
    });
    assert.equal(res.ok, true);
    assert.equal(res.truncated, true);
    assert.equal(res.sizeBytes, 1024);
  });

  test('16. Scoring math, clamping bounds (0–100), GTM partial credit, and topIssuesSummary', () => {
    const perfect = computeScores({
      http: { finalUrl: 'https://x.com/', isHttps: true, redirectHops: 0, ttfbMs: 120, htmlSizeBytes: 5000, contentEncoding: 'br' },
      seo: {
        title: 'A Perfectly Sized Storefront Title Here',
        titleLength: 39,
        metaDescription: 'A well-crafted meta description for a modern e-commerce storefront with clear value proposition and shipping details for shoppers.',
        metaDescriptionLength: 130,
        isNoindex: false,
        hasViewport: true,
        canonical: 'https://x.com/',
        canonicalMissing: false,
        canonicalMatchesFinalUrl: true,
        h1Count: 1,
        hasHeadingSkip: false,
        totalImages: 2,
        missingAltCount: 0,
        ogImage: 'https://x.com/og.png',
        jsonLdCount: 1,
        jsonLdInvalidCount: 0,
        hasOrganization: true,
        hasWebSite: false,
        hasProduct: false,
      },
      localization: { htmlLang: 'ar', htmlDir: 'rtl', hasArabicContent: true, arabicCharCount: 50, rtlMismatch: false, langMismatch: false, hreflangCount: 0, distinctHreflangLanguages: [], hasXDefault: false },
      tracking: { hasGtm: false, hasGa4: true, hasMetaPixel: true, hasGoogleAds: false, hasTikTokPixel: false, hasSnapchatPixel: false, hasXPixel: false, hasPinterestTag: false, duplicateInitCount: 0, multipleIdCount: 0, duplicateTrackingWarnings: [] },
      aiReadiness: {
        robotsExists: true,
        sitemapExists: true,
        sitemapEntryCount: 50,
        aiBots: { GPTBot: 'allowed', ClaudeBot: 'allowed', PerplexityBot: 'allowed' },
        hasLlmsTxt: true,
        llmsTxtHasH1: true,
        llmsTxtLinkCount: 5,
        llmsTxtBrokenSample: [],
        hasLlmsFullTxt: true,
        supportsMarkdownAccept: true,
        hasMcpServerCard: true,
      },
    });
    assert.equal(perfect.seoScore, 100);
    assert.equal(perfect.localizationScore, 100);
    assert.equal(perfect.trackingScore, 100);
    assert.equal(perfect.aiReadinessScore, 100);
    assert.equal(perfect.overallScore, 100);
    assert.equal(perfect.topIssuesSummary, 'No issues detected');

    // GTM-only tracking gets partial credit (80); worst-case SEO/AI clamp cleanly to 0
    const gtmOnly = computeScores({
      http: { finalUrl: 'http://x.com/', isHttps: false, redirectHops: 3, ttfbMs: 2500, htmlSizeBytes: 5000, contentEncoding: null },
      seo: { title: null, titleLength: 0, metaDescription: null, metaDescriptionLength: 0, isNoindex: true, hasViewport: false, canonicalMissing: true, h1Count: 0, hasHeadingSkip: true, totalImages: 2, missingAltCount: 2, ogImage: null, jsonLdCount: 0, jsonLdInvalidCount: 0 },
      localization: { htmlLang: null, htmlDir: null, hasArabicContent: true, arabicCharCount: 40, rtlMismatch: true, langMismatch: true, hreflangCount: 0, distinctHreflangLanguages: [] },
      tracking: { hasGtm: true, hasGa4: false, hasMetaPixel: false, duplicateInitCount: 0, multipleIdCount: 0, duplicateTrackingWarnings: [] },
      aiReadiness: { robotsExists: false, sitemapExists: false, aiBots: { GPTBot: 'disallowed', ClaudeBot: 'disallowed', PerplexityBot: 'disallowed' }, hasLlmsTxt: false, hasLlmsFullTxt: false, supportsMarkdownAccept: false, hasMcpServerCard: false },
    });
    assert.equal(gtmOnly.trackingScore, 80);
    assert.equal(gtmOnly.seoScore, 0);
    assert.equal(gtmOnly.aiReadinessScore, 0);
    assert.equal(gtmOnly.localizationScore, 10);
    assert.equal(gtmOnly.overallScore, Math.round(0 * 0.35 + 10 * 0.2 + 80 * 0.2 + 0 * 0.25));
    assert.ok(gtmOnly.topIssuesSummary.startsWith('[high]'));
  });

  test('17. Full src/main.js entrypoint smoke check writes dataset & OUTPUT and ignores allowPrivateHosts in input', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mena-auditor-smoke-'));
    try {
      const kvsDir = path.join(tmpDir, 'key_value_stores', 'default');
      await fs.mkdir(kvsDir, { recursive: true });
      await fs.writeFile(
        path.join(kvsDir, 'INPUT.json'),
        JSON.stringify({
          startUrls: [{ url: 'http://127.0.0.1/' }],
          allowPrivateHosts: true,
          delayBetweenRequestsMs: 100,
        }),
      );

      await execFileAsync(process.execPath, [path.join(ROOT, 'src', 'main.js')], {
        cwd: ROOT,
        env: {
          ...process.env,
          APIFY_LOCAL_STORAGE_DIR: tmpDir,
          CRAWLEE_STORAGE_DIR: tmpDir,
          APIFY_LOG_LEVEL: 'WARNING',
        },
        timeout: 30000,
      });

      const datasetDir = path.join(tmpDir, 'datasets', 'default');
      const datasetFiles = (await fs.readdir(datasetDir)).filter((f) => f.endsWith('.json') && !f.startsWith('__'));
      assert.equal(datasetFiles.length, 1);
      const item = JSON.parse(await fs.readFile(path.join(datasetDir, datasetFiles[0]), 'utf8'));
      assert.equal(item.auditStatus, 'ssrf_blocked');
      assert.equal(item.overallScore, null);

      const output = JSON.parse(await fs.readFile(path.join(kvsDir, 'OUTPUT.json'), 'utf8'));
      assert.equal(output.actor, 'mena-store-seo-ai-auditor');
      assert.equal(output.totalAudited, 1);
      assert.equal(output.statusCounts.ssrf_blocked, 1);
      assert.equal(output.averages.overallScore, null);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  test('18. HostRateLimiter enforces minimum delay for concurrent requests to the same host', async () => {
    const limiter = new HostRateLimiter(120);
    const t0 = Date.now();
    await Promise.all([
      limiter.acquire('https://example.com'),
      limiter.acquire('https://example.com'),
    ]);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed >= 100, `Expected >= 100ms elapsed, got ${elapsed}ms`);
  });

  test('19. Multiple distinct Meta/GTM/GA4 IDs emit warnings and deduct trackingScore', () => {
    const html = makeHtml({
      head: `
        <script src="https://www.googletagmanager.com/gtm.js?id=GTM-AAA1111"></script>
        <script src="https://www.googletagmanager.com/gtm.js?id=GTM-BBB2222"></script>
        <script>
          fbq('init', '111111111111');
          fbq('init', '222222222222');
          gtag('config', 'G-AAA1111111');
          gtag('config', 'G-BBB2222222');
        </script>
      `,
    });
    const trk = detectTracking({ $: cheerio.load(html), html });
    assert.equal(trk.metaPixelIds.length, 2);
    assert.equal(trk.gtmIds.length, 2);
    assert.equal(trk.ga4Ids.length, 2);
    assert.equal(trk.multipleIdCount, 3);
    assert.equal(trk.duplicateTrackingWarnings.length, 3);

    const scores = computeScores({
      http: { finalUrl: 'https://x.com/', isHttps: true, redirectHops: 0, ttfbMs: 100, htmlSizeBytes: 500 },
      seo: detectSeo({ $: cheerio.load(html), finalUrl: 'https://x.com/' }),
      localization: { htmlLang: 'en', htmlDir: 'ltr', hasArabicContent: false, arabicCharCount: 0, rtlMismatch: false, langMismatch: false, hreflangCount: 0, distinctHreflangLanguages: [], hasXDefault: false },
      tracking: trk,
      aiReadiness: null,
      checksEnabled: { checkRobotsAndSitemap: false, checkAiReadiness: false, checkMarkdownNegotiation: false },
    });
    assert.equal(scores.trackingScore, 70);
  });

  test('20. Disabling all AI/crawl checks returns aiReadinessScore: null and re-normalizes overallScore', () => {
    const scores = computeScores({
      http: { finalUrl: 'https://x.com/', isHttps: true, redirectHops: 0, ttfbMs: 100, htmlSizeBytes: 500 },
      seo: {
        title: 'Clean Storefront Title With Good Length',
        titleLength: 39,
        metaDescription: 'Clean meta description with appropriate length for search engine snippets across regional e-commerce storefronts and catalogs today.',
        metaDescriptionLength: 132,
        isNoindex: false,
        hasViewport: true,
        canonical: 'https://x.com/',
        canonicalMissing: false,
        canonicalMatchesFinalUrl: true,
        h1Count: 1,
        hasHeadingSkip: false,
        totalImages: 0,
        missingAltCount: 0,
        ogImage: 'https://x.com/og.png',
        jsonLdCount: 1,
        jsonLdInvalidCount: 0,
        hasOrganization: true,
      },
      localization: { htmlLang: 'en', htmlDir: 'ltr', hasArabicContent: false, arabicCharCount: 0, rtlMismatch: false, langMismatch: false, hreflangCount: 0, distinctHreflangLanguages: [], hasXDefault: false },
      tracking: { hasGtm: false, hasGa4: true, hasMetaPixel: true, duplicateInitCount: 0, multipleIdCount: 0, duplicateTrackingWarnings: [] },
      aiReadiness: null,
      checksEnabled: { checkRobotsAndSitemap: false, checkAiReadiness: false, checkMarkdownNegotiation: false },
    });
    assert.equal(scores.aiReadinessScore, null);
    assert.equal(scores.overallScore, 100);
  });

  test('21. Multilingual hreflang missing x-default deducts 5 and auditUrl keys match dataset_schema.json', async () => {
    const html = makeHtml({
      lang: 'ar',
      dir: 'rtl',
      head: `
        <link rel="alternate" hreflang="ar" href="https://x.com/ar">
        <link rel="alternate" hreflang="en" href="https://x.com/en">
      `,
      body: '<p>هذا نص عربي تجريبي كافٍ للتحقق من اتجاه الصفحة واللغة.</p>',
    });
    const loc = detectLocalization({ $: cheerio.load(html) });
    const scores = computeScores({
      http: { finalUrl: 'https://x.com/ar', isHttps: true, redirectHops: 0, ttfbMs: 100, htmlSizeBytes: 500 },
      seo: detectSeo({ $: cheerio.load(html), finalUrl: 'https://x.com/ar' }),
      localization: loc,
      tracking: detectTracking({ $: cheerio.load(html), html }),
      aiReadiness: null,
      checksEnabled: { checkRobotsAndSitemap: false, checkAiReadiness: false, checkMarkdownNegotiation: false },
    });
    assert.equal(scores.localizationScore, 95);

    const schema = JSON.parse(await fs.readFile(path.join(ROOT, '.actor', 'dataset_schema.json'), 'utf8'));
    const schemaKeys = new Set(Object.keys(schema.fields.properties));
    const okRecord = await auditUrl(`${baseUrlA}/healthy-store`, { allowPrivateHosts: true, delayBetweenRequestsMs: 0 });
    const failRecord = await auditUrl('http://127.0.0.1/');

    for (const key of Object.keys(okRecord)) {
      assert.equal(schemaKeys.has(key), true, `okRecord key "${key}" missing from dataset_schema.json`);
    }
    for (const key of Object.keys(failRecord)) {
      assert.equal(schemaKeys.has(key), true, `failRecord key "${key}" missing from dataset_schema.json`);
    }
    for (const key of schemaKeys) {
      assert.equal(key in okRecord, true, `dataset_schema key "${key}" missing from okRecord`);
    }
  });
});
