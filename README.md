# MENA E-Commerce SEO, Tracking & AI Auditor

[![Run on Apify](https://img.shields.io/badge/Apify-Run%20this%20Actor-2ea44f)](https://apify.com/ahmed-abdelhamed/apify-mena-store-auditor)

Fast, lightweight, **HTTP-only** Apify Actor that audits public e-commerce stores and websites across the MENA region (and globally) — single URL or bulk lists of up to **200 URLs** — and outputs clean, structured JSON, CSV, and Excel reports.

Built specifically to catch the checks standard generic SEO crawlers often miss on regional stores: **Salla, Zid, EasyOrders, YouCan, ExpandCart, WooCommerce, Shopify**, **Arabic RTL/language mismatches**, **duplicate ad pixels**, and **AI & LLM readiness** (`robots.txt` AI bots, `/llms.txt`, `/llms-full.txt`, `Accept: text/markdown`, and `/.well-known/mcp/server-card.json`).

---

## Why HTTP-Only?

This Actor intentionally avoids headless browsers (no Chromium, Playwright, or Puppeteer). It uses Node.js 22 built-in `fetch` and `cheerio` to keep the Docker image small, run comfortably on **128–256 MB RAM**, finish quickly, and minimize compute usage per audited site.

> **Important limitation (GTM & client-side JS):** Because this Actor inspects raw HTTP responses and HTML without executing client-side JavaScript, pixels or analytics tags injected dynamically inside **Google Tag Manager (GTM)** (or rendered strictly via client-side hydration) may not be directly visible. Whenever GTM is detected, the Actor emits a clear `gtmDetectedNote` and awards partial credit on the tracking sub-score instead of harshly penalizing missing inline pixels.

---

## What It Audits

### 1. E-Commerce & CMS Platform Detection
Evidence-based detection from HTML markup, script/asset URLs, meta generators, and response headers (distinguishing **WooCommerce** from plain **WordPress**):
- **MENA-focused platforms:** Salla, Zid, EasyOrders, YouCan, ExpandCart
- **Global platforms:** WooCommerce, WordPress, Shopify, Magento, OpenCart
- Returns `platform`, `platformConfidence` (`high` | `medium` | `low`), and `platformSignals[]`.

### 2. MENA / Arabic Localization & RTL Checks
- `<html lang>` and `<html dir>` attributes
- Arabic visible text detection (Unicode `\u0600–\u06FF`, threshold `>= 20` characters after stripping scripts/styles)
- `rtlMismatch` (Arabic text without `dir="rtl"`, or non-Arabic text with `dir="rtl"`)
- `langMismatch` (Arabic text with missing or non-`ar` `lang`)
- `rel="alternate" hreflang` inventory (`hreflangCount`, `hasXDefault`, `hasArHreflang`, `hasEnHreflang`)

### 3. Technical SEO, Meta, Open Graph & JSON-LD Schema
- HTTPS status, redirect hop count & full `redirectChain`, TTFB (`ttfbMs`), HTML size, `Content-Encoding`, `Cache-Control`, `X-Robots-Tag`
- `<title>` and meta description lengths, meta robots (`isNoindex`, `isNofollow`), viewport meta
- Canonical link presence & normalized URL match against `finalUrl`
- `<h1>` count/texts and heading hierarchy skip detection (e.g., `H1` -> `H3`)
- Image `alt` attribute audit (`totalImages`, `missingAltCount`, `emptyAltCount`, `lazyImagesCount`)
- Open Graph (`og:title`, `og:description`, `og:image`) and `twitter:card`
- JSON-LD structured data parsing & validation (`jsonLdCount`, `jsonLdInvalidCount`, `schemaTypes[]`, `hasOrganization`, `hasPerson`, `hasWebSite`, `hasProduct`, `hasFAQPage`, `hasBreadcrumbList`, `sameAsCount`)

### 4. Advertising & Analytics Tracking (Raw HTML)
Detects tags and extracts unique container/pixel IDs when present in raw HTML:
- **Analytics & Tag Managers:** Google Tag Manager (`GTM-...`), GA4 (`G-...`), Microsoft Clarity, Hotjar
- **Ad Pixels:** Meta Pixel (`fbq('init', ...)` & `facebook.com/tr?id=...`), Google Ads (`AW-...`), TikTok Pixel, Snapchat Pixel, X (Twitter) Pixel, Pinterest Tag
- **Hygiene checks:** `duplicateTrackingWarnings[]` (repeated initializations or multiple distinct IDs for Meta Pixel, GTM, or GA4) and `gtmDetectedNote`.

### 5. AI & Crawl Readiness
Host-level checks are **cached once per origin per run**, so auditing 10 pages on the same domain fetches `/robots.txt`, the sitemap, and `/llms.txt` only once:
- `/robots.txt` parsing & explicit status (`allowed` | `disallowed` | `not_mentioned`) for `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, and `Googlebot`
- XML sitemap discovery (from `robots.txt` `Sitemap:` directives, `/sitemap_index.xml`, or `/sitemap.xml`) with `sitemapIsIndex` flag and `sitemapEntryCount`
- `/llms.txt` (non-HTML verification, byte size, Markdown H1 check, link count, plus optional `checkLlmsLinksSample` broken-link check)
- `/llms-full.txt`
- `Accept: text/markdown` content negotiation test on the audited URL
- `/.well-known/mcp/server-card.json` presence and valid JSON object check

---

## Input Example

```json
{
  "startUrls": [
    { "url": "https://ahmed-abdelhamed.com/" }
  ],
  "maxUrls": 50,
  "checkRobotsAndSitemap": true,
  "checkAiReadiness": true,
  "checkMarkdownNegotiation": true,
  "checkLlmsLinksSample": 0,
  "respectRobotsTxt": true,
  "maxConcurrency": 2,
  "delayBetweenRequestsMs": 500,
  "timeoutMs": 15000
}
```

### Input Parameters

| Field | Type | Default | Range | Description |
| :--- | :--- | :--- | :--- | :--- |
| `startUrls` | Array | *(required)* | 1–200 | Public HTTP/HTTPS URLs (`[{ "url": "..." }]`). |
| `maxUrls` | Integer | `50` | `1–200` | Maximum unique URLs to audit in a single run. |
| `checkRobotsAndSitemap` | Boolean | `true` | — | Fetch `/robots.txt`, inspect AI bot rules, and check XML sitemap. |
| `checkAiReadiness` | Boolean | `true` | — | Check `/llms.txt`, `/llms-full.txt`, and `/.well-known/mcp/server-card.json`. |
| `checkMarkdownNegotiation` | Boolean | `true` | — | Request the audited URL with `Accept: text/markdown`. |
| `checkLlmsLinksSample` | Integer | `0` | `0–20` | Verify up to N links extracted from `/llms.txt` for broken URLs (`0` disables). |
| `respectRobotsTxt` | Boolean | `true` | — | Skip paths disallowed in `/robots.txt` (`auditStatus: "robots_disallowed"`). |
| `maxConcurrency` | Integer | `2` | `1–5` | Concurrent URL audits across hosts. |
| `delayBetweenRequestsMs` | Integer | `500` | `100–10000` | Minimum polite delay between requests to the same host (ms). |
| `timeoutMs` | Integer | `15000` | `3000–30000` | Per-request timeout (ms). |

---

## Output & Dataset Views

Each audited URL is saved as one record in the default **Dataset** with **flattened top-level fields** (ideal for CSV, Excel, Google Sheets, n8n, and Apify MCP Server) plus detailed nested objects (`localization`, `seo`, `tracking`, `aiReadiness`) and a prioritized `issues[]` array.

Three built-in Console table views are included:
1. **`overview`** — URLs, status, HTTP code, platform, all 5 scores, key tracking flags, `llms.txt`, TTFB, and `topIssuesSummary`.
2. **`aiReadiness`** — AI score, `robots.txt`, `GPTBot`/`ClaudeBot`/`PerplexityBot` statuses, `llms.txt` bytes, `llms-full.txt`, Markdown negotiation, and MCP server card.
3. **`tracking`** — Tracking score, detected pixels & extracted IDs, duplicate warnings, and `gtmDetectedNote`.

At the end of every run, a consolidated summary JSON is also stored in the default Key-Value Store under the key **`OUTPUT`** (status counts, platform breakdown, average scores, top issues across the run, and preview list).

### Sample Output Item (Abbreviated)

```json
{
  "inputUrl": "https://example-store.com/",
  "finalUrl": "https://example-store.com/",
  "auditStatus": "ok",
  "httpStatus": 200,
  "platform": "salla",
  "platformConfidence": "high",
  "platformSignals": ["Salla CDN assets", "Salla Twilight web components"],
  "overallScore": 79,
  "seoScore": 86,
  "localizationScore": 100,
  "trackingScore": 80,
  "aiReadinessScore": 54,
  "htmlLang": "ar",
  "htmlDir": "rtl",
  "hasArabicContent": true,
  "rtlMismatch": false,
  "hasMetaPixel": true,
  "metaPixelIds": ["123456789012345"],
  "hasGtm": true,
  "gtmIds": ["GTM-XXXXXXX"],
  "gtmDetectedNote": "Google Tag Manager (GTM-XXXXXXX) was found. Because this Actor inspects raw HTML without executing JavaScript, additional pixels or analytics tags loaded dynamically inside GTM may not appear in these results.",
  "gptBotStatus": "not_mentioned",
  "claudeBotStatus": "allowed",
  "perplexityBotStatus": "not_mentioned",
  "hasLlmsTxt": false,
  "ttfbMs": 320,
  "topIssuesSummary": "[low] Missing /llms.txt; [info] GTM found; no inline GA4 tag; [info] Missing /llms-full.txt"
}
```

> When `auditStatus !== "ok"` (e.g., `blocked`, `rate_limited`, `http_error`, `robots_disallowed`, `ssrf_blocked`, `timeout`), all score fields are returned as `null` rather than `0`.

---

## Transparent Scoring (`0–100`)

All scores are deterministic integers clamped to `[0, 100]`.

**Overall formula:**
`overallScore = round(seoScore * 0.35 + localizationScore * 0.20 + trackingScore * 0.20 + aiReadinessScore * 0.25)`

*(If all AI/crawl toggles are turned off, `aiReadinessScore` is `null` and the remaining weights are re-normalized.)*

### `seoScore` (starts at `100`)
| Check | Impact |
| :--- | :--- |
| Not served over HTTPS | `-15` |
| Redirect chain (`>= 2` hops) | `-5` |
| Page marked `noindex` (`meta robots` or `X-Robots-Tag`) | `-20` |
| Missing `<title>` / outside `30–60` chars | `-15` / `-5` |
| Missing meta description / outside `120–160` chars | `-10` / `-4` |
| Missing canonical / canonical differs from `finalUrl` | `-8` / `-5` |
| Missing `<h1>` / multiple `<h1>` tags | `-10` / `-5` |
| Skipped heading level (e.g., `H1` -> `H3`) | `-4` |
| Missing `viewport` meta tag | `-10` |
| Missing `og:image` | `-4` |
| No JSON-LD / invalid JSON-LD / missing core type (`Organization`, `WebSite`, `Product`) | `-8` / `-8` / `-3` |
| Images missing `alt` (`>= 50%` / `< 50%`) | `-8` / `-4` |
| No `br`/`gzip`/`zstd` compression header (HTML `>= 1 KB`) | `-4` |
| TTFB `> 1800 ms` / `800–1800 ms` | `-12` / `-5` |

### `localizationScore` (starts at `100`)
Single-language stores with valid `lang` and `dir` receive `100` without penalty for omitting `hreflang`.

| Check | Impact |
| :--- | :--- |
| Missing `<html lang>` | `-25` |
| Missing `<html dir>` (Arabic / non-Arabic) | `-15` / `-10` |
| `rtlMismatch` (Arabic without `rtl` or non-Arabic with `rtl`) | `-30` |
| `langMismatch` (Arabic content with missing or non-`ar` `lang`) | `-20` |
| Multilingual `hreflang` (`>= 2` languages) missing `x-default` | `-5` |

### `trackingScore` (starts at `100`)
| Check | Impact |
| :--- | :--- |
| Neither GTM nor GA4 detected | `-35` |
| GTM detected without inline GA4 (informational) | `-10` |
| No ad pixel detected (without GTM / with GTM partial credit) | `-35` / `-10` |
| Duplicate initialization of the same Meta/GTM/GA4 ID (each) | `-15` |
| Multiple distinct IDs on Meta/GTM/GA4 (each platform) | `-10` |

### `aiReadinessScore` (additive, `100` points total when all checks enabled)
| Signal | Points |
| :--- | :--- |
| `/robots.txt` exists (non-HTML HTTP 200) | `+15` |
| Valid XML sitemap exists (`> 0` entries / `0` entries) | `+15` / `+10` |
| `GPTBot` not disallowed in `robots.txt` | `+8` |
| `ClaudeBot` not disallowed in `robots.txt` | `+8` |
| `PerplexityBot` not disallowed in `robots.txt` | `+8` |
| `/llms.txt` exists (non-HTML HTTP 200) | `+16` |
| `/llms.txt` contains a Markdown H1 (`# ...`) | `+4` |
| `/llms.txt` contains at least 1 link | `+4` |
| Broken link(s) found in sampled `/llms.txt` links | `-4` |
| `/llms-full.txt` exists | `+8` |
| `Accept: text/markdown` returns `text/markdown` | `+8` |
| Valid JSON at `/.well-known/mcp/server-card.json` | `+6` |

*(If a bot is disallowed, it is logged with `info` severity because blocking AI crawlers may be intentional.)*

---

## Security, Privacy & Politeness

- **Public pages only — zero PII scraping:** Does not extract personal emails, phone numbers, or user accounts, and never attempts login or authentication.
- **No anti-bot or CAPTCHA bypass:** HTTP `403`, `429`, and challenge interstitials are recorded cleanly as `blocked` or `rate_limited` and skipped without aggressive retries.
- **SSRF protection:** Only `http:` and `https:` schemes are permitted. Hostnames are resolved via DNS before fetching and checked against loopback, private RFC 1918, CGNAT, link-local/cloud metadata (`169.254.0.0/16`), multicast, unspecified, IPv6 ULA/link-local, and IPv4-mapped IPv6 ranges. Redirects are followed manually (max `5` hops) and **every redirect target** is re-validated.
- **Polite crawling:** Sends a transparent `User-Agent` (`MENAStoreAuditor/1.0 (+https://ahmed-abdelhamed.com/)`), respects `/robots.txt` by default, enforces per-host delays, and caps downloaded body sizes (`5 MB` HTML, `2 MB` text/XML/JSON).

---

## Pricing (v1.0)

This Actor runs on Apify's standard **Pay per usage** model in v1.0 (no extra Actor event fee — you only pay for your Apify platform compute usage).

---

## Automating Weekly Audits with n8n

A ready-to-import n8n workflow template is included in the repository at [`examples/n8n-weekly-store-audit.json`](https://github.com/elalmy/apify-mena-store-auditor/blob/main/examples/n8n-weekly-store-audit.json). It schedules a weekly audit, calls the Actor via Apify's API using an n8n HTTP Header Auth credential, summarizes scores, and routes stores below your threshold to a notification node.

---

## Author & Support

Built and maintained by **Ahmed Abdelhamed (أحمد عبد الحميد)**
- Website: [ahmed-abdelhamed.com](https://ahmed-abdelhamed.com/)
- Run it on Apify: [apify.com/ahmed-abdelhamed/apify-mena-store-auditor](https://apify.com/ahmed-abdelhamed/apify-mena-store-auditor)
- Source repository: [github.com/elalmy/apify-mena-store-auditor](https://github.com/elalmy/apify-mena-store-auditor)
- License: MIT
