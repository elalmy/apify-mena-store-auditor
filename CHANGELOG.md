# Changelog

All notable changes to **MENA E-Commerce SEO, Tracking & AI Auditor** will be documented in this file.

## [1.0.0] - 2026-12-18

### Added
- Initial release of the HTTP-only Apify Store Actor (`mena-store-seo-ai-auditor`) on Node.js 22 (ESM).
- **Platform detection** for Salla, Zid, WooCommerce, WordPress, Shopify, EasyOrders, YouCan, Magento, OpenCart, and ExpandCart with confidence levels and signal evidence.
- **MENA / Arabic localization & RTL checks**: `lang`, `dir`, Arabic content detection, RTL/language mismatch warnings, and `hreflang` (`x-default`, `ar`, `en`) inspection.
- **Technical SEO, meta, Open Graph & JSON-LD checks**: HTTPS, redirect chain, TTFB, compression headers, title/meta description lengths, canonical matching, H1 count, heading hierarchy skips, image `alt` coverage & lazy-loading, OG/Twitter tags, and JSON-LD validation.
- **Raw-HTML tracking & pixel detection**: Meta Pixel, GTM, GA4, Google Ads, TikTok, Snapchat, X, Microsoft Clarity, Hotjar, and Pinterest, with duplicate-ID warnings and a clear GTM caveat note.
- **AI & crawl readiness checks**: `robots.txt` parsing (including `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `Googlebot`), XML sitemap / sitemap-index counting, `/llms.txt` (with optional link-health sampling), `/llms-full.txt`, `Accept: text/markdown` content negotiation, and `/.well-known/mcp/server-card.json`.
- **Transparent 0–100 scoring** across 4 sub-scores (`seoScore`, `localizationScore`, `trackingScore`, `aiReadinessScore`) plus prioritized `issues[]`, `topIssuesSummary`, and `OUTPUT` run summary in the default Key-Value Store.
- **Strict security & politeness**: SSRF guard on initial URLs and every manual redirect hop, `robots.txt` respect toggle, per-host polite delay, per-origin caching for host-level checks, bounded concurrency, timeouts, and response body size caps.
- Apify schemas (`actor.json`, `input_schema.json`, `output_schema.json`, `dataset_schema.json` with `overview`, `aiReadiness`, and `tracking` views).
- Ready-to-import n8n weekly audit workflow template (`examples/n8n-weekly-store-audit.json`) and Arabic publishing guide (`docs/PUBLISH-GUIDE-AR.md`).
