<div align="center">

# ⚡ LinkResurrector

**Autonomous bookmark preservation, migration recovery, and safe-navigation vault for Chrome and Brave.**  
Traces dead websites across HTTP redirects, historical archives, and public developer/reference APIs — independently verifying live successors, locking permanently dead links, and guarding external browser navigation.

[![Version](https://img.shields.io/badge/version-1.3.0-D95F38.svg?style=flat-square)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![Chrome Extension](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](public/manifest.json)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white)](server/)
[![Test Suite](https://img.shields.io/badge/Tests-151%20%2F%20151%20Passing-brightgreen?style=flat-square&logo=checkmarx)](test/)
[![Release Package](https://img.shields.io/badge/Release-v1.3.0%20ZIP-2563EB?style=flat-square&logo=zip)](LinkResurrector-v1.3.0.zip)

</div>

---

## Table of Contents

1. [What's New in v1.3.0](#1-whats-new-in-v130)
2. [How the Engine Works (Complete End-to-End Pipeline)](#2-how-the-engine-works-complete-end-to-end-pipeline)
3. [How Engine Working Evolved Since v1.0.0](#3-how-engine-working-evolved-since-v100)
4. [Every API, Permission & Stack Component Used](#4-every-api-permission--stack-component-used)
5. [Confidence Scoring & Verification Rules](#5-confidence-scoring--verification-rules)
6. [Security Architecture & Verification Tests](#6-security-architecture--verification-tests)
7. [Testing & Verification Report](#7-testing--verification-report)
8. [Installation & Building from Source](#8-installation--building-from-source)
9. [Repository Structure](#9-repository-structure)
10. [Privacy, Limitations & Disclaimer](#10-privacy-limitations--disclaimer)

---

## 1. What's New in v1.3.0

- **Glass UI Interface, Expanded Vault Integrity & Delete Confirmation (`GlassSurface.jsx`, `LinksView.jsx`, `ResurrectorView.jsx`, `DeleteConfirmModal.jsx`):**
  - Hardware-composited Glass UI surfaces with a collapsible sidebar, expanded full-viewport **Vault Integrity** statistics modal, and a delete confirmation modal for saved links.
  - Redesigned **Resurrector** view with a full-height perimeter border loading screen that transitions smoothly into large-format **Exists**, **Migrated**, or **Shut down** results.
- **Throttled & Low-Heat "Check All Now" Sweep (`linkService.js`, `browserEngine.js`, `DashboardApp.jsx`):**
  - Batched sweep (`concurrency = 2`, `200ms` pause between batches) with a single-flight lock and batched `chrome.storage` / UI updates.
  - `lightweightProbeUrl` uses `HEAD` first with `AbortSignal.timeout(6000)` and falls back to an aborted-body `GET` on `403`/`405`/`503`, while preserving full multi-hop redirect & resurrection verification for migrated or unreachable links.
- **Configurable Auto-Check Cadence (`SettingsView.jsx`, `background.js`, `linkService.js`):**
  - Supports **Weekly** (minimum safe interval), **Monthly**, **Quarterly**, **Half-Yearly**, and **Yearly** schedules persisted across Popup, Dashboard, and MV3 alarms.
- **v1.3.0 Security Hardening:**
  - Per-startup 32-byte `Authorization: Bearer` token on `127.0.0.1:8787` (`crypto.timingSafeEqual`) handed off over Native Messaging and cached in `chrome.storage.session`, `Retry-After` on `429` responses, and a 10-connection per-job SSE subscriber cap.
  - Strict `new URL(...)` `Host` header parsing, fail-closed JSON nesting depth checks (`routes.js` & `nativeProtocol.js`), fail-closed `getPrivateRuntimeDir()` + `uid`/`0o600` token verification (`native-host.js`), strict MV3 `runtime.onMessage` sender origin checks (`background.js`), and hop-by-hop `redirect: 'manual'` + TTL-honoring fail-closed DoH preflight in `browserEngine.js`.

### Earlier in v1.2.1

- **Predefined Themes (`src/services/appearanceService.js`, `src/dashboard/SettingsView.jsx`):**
  Added 8 curated predefined themes (**Obsidian**, **Daylight**, **Midnight Indigo**, **Emerald Forest**, **Crimson Ember**, **Amber Dusk**, **Nordic Frost**, and **Warm Sand**) with color-swatch previews and dark/light mode persistence across Dashboard and Popup.
- **Clear Translucent Panels & Dynamic Wallpaper Dimming (`appearanceService.js`, `global.css`, `DashboardApp.jsx`, `PopupApp.jsx`):**
  Computes perceived wallpaper luminance and dynamically strengthens the wallpaper dim scrim (`--lr-wallpaper-dim`) as wallpapers get brighter, while keeping panels and text boxes clear/translucent in the user's chosen theme so all text and muted labels remain legible.
- **Faster Engine Discovery (`orchestrator.js`, `search.js`, `mentions.js`, `wayback.js`, `cache.js`):**
  Parallelized Wayback snapshot fetches and search queries, ran search + public web-mention lookups concurrently, added TTL caching with in-flight request deduplication across providers, and upgraded `createTtlCache` to $O(1)$ LRU eviction.
- **Comprehensive Security Hardening (v1.2.1 Audit Fixes):**
  - Added explicit MV3 `extension_pages` CSP (`script-src 'self'; object-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'`) in `public/manifest.json`.
  - Enforced pinned extension origin CORS in `server/src/api/routes.js`, added `x-content-type-options`, `x-frame-options`, `referrer-policy`, `cache-control: no-store`, and recursive `hasForbiddenKey` prototype-pollution checks.
  - Added pre-connect DoH DNS validation + `chrome.webRequest.onResponseStarted` connected-IP SSRF checks, trailing-dot FQDN blocking, and fail-closed `opaqueredirect` handling in `src/services/browserEngine.js` & `src/background.js`.
  - Moved `server/native-host.js` lock/diagnostic files into a `0o700` user-private directory, opened diagnostics with `O_NOFOLLOW`, and added `randomUUID()` lock tokens + `ino`/`dev` stale-lock verification.
  - Replaced polynomial backtracking HTML regexes in `server/src/util/html.js` with linear-time $O(N)$ `indexOf`-based scanners (`stripAngleTags`, `findTags`, `stripTagBlock`).

### Earlier in v1.2.0

- **Leave-Extension Warning Modal (`src/components/LeaveWarningModal.jsx`):**
  Every clickable external link across the Popup, Saved Links table, Overview, and Resurrector intercepts navigation through a confirmation dialog (`"You are about to leave the extension and go to a website"`) showing the sanitized full destination URL before opening in a new tab with `noopener,noreferrer`.
- **Settings Trusted Whitelist (`src/dashboard/SettingsView.jsx`, `src/services/linkService.js`):**
  A dedicated **Trusted Whitelist** section populated from your non-dead **saved links list**. Toggling a saved link (or its verified successor destination) ON allows direct navigation without the leave-extension warning; deleted or newly dead links are automatically pruned from the whitelist.
- **Locked Dead, Last-Known & Unverified Links (`LinkTable.jsx`, `PopupApp.jsx`, `ResurrectorView.jsx`):**
  Any URL classified as permanently dead (`dead`), a last-known shutdown address (`isLastKnownUrl`), or an unverified candidate is strictly locked: no clickable `<a>` tag, `cursor-not-allowed`, `select-none`, disabled dragging (`draggable={false}`), and blocked `onCopy` / `onCut` / `onContextMenu` handlers with a lock icon.
- **Simplified Result-Only Resurrector View (`src/dashboard/ResurrectorView.jsx`):**
  Removed the migration chain, historical Wayback fallback card, candidate verification dump, evidence log, and warnings drawer below the result card — showing only the 3-step live progress bar and final verified/locked result.
- **Redesigned Warm Editorial UI & Smooth Motion (`tailwind.config.js`, `global.css`, `Sidebar.jsx`, `Logo.jsx`):**
  Replaced dark obsidian + neon glow shadows with a grounded **Graphite Charcoal & Terracotta Copper** dark palette and **Warm Alabaster & Ink** light palette, subtle hairline card borders, `tabular-nums`, and studio cubic-bezier ease-out animations (`[0.22, 1, 0.36, 1]`) with `prefers-reduced-motion` support.
- **Sharp HD Wallpapers (`src/services/appearanceService.js`, `DashboardApp.jsx`, `PopupApp.jsx`):**
  Upgraded snapshot resolution from `720px` (`0.86` JPEG) to **1920px** with `imageSmoothingQuality = 'high'` (`WebP` 0.94 / `JPEG` 0.93 with quota-safe fallback), enabled native HD IndexedDB blob playback in both Dashboard and Popup, and removed `backdrop-blur-[2px]` overlays over the background wallpaper layer so photos and videos render cleanly.
- **Additional Security Hardening:**
  Tightened MV3 `webRequest` initiator isolation (`src/background.js`), restricted Google Favicon lookups to validated public hostnames (`src/components/SiteIcon.jsx`), and enforced strict canonical whitelist matching (`test/v120-security-and-features.test.js`).

---

## 2. How the Engine Works (Complete End-to-End Pipeline)

All link checks and recovery jobs run locally through the 3-tier dispatcher in [`src/services/backend.js`](src/services/backend.js):
1. **Chrome Native Messaging** (`com.linkresurrector.native`) when an up-to-date `1.3.0` host is installed.
2. **Local Node.js Daemon** (`http://127.0.0.1:8787`) when running via `npm run setup`.
3. **Built-in Extension Engine** ([`src/services/browserEngine.js`](src/services/browserEngine.js)), which bundles the shared core (`server/src/core/*`, `server/src/providers/*`, `server/src/util/*`) directly inside Chrome MV3 so the extension works immediately with zero setup.

```text
Input URL (normalized, public HTTP/HTTPS, no credentials)
   │
   ▼
[Phase 1] Live Health & Redirect Tracer (healthChecker.js + MV3 webRequest)
   ├─ Live same-domain 2xx + clean HTML ──▶ Mark Active (or parent fallback if deleted SPA item)
   ├─ Bot-restricted (401 / 403 / 429)   ──▶ Keep Active/Restricted (never bypass anti-bot/paywalls)
   ├─ Cross-domain 301/302/307/308 or
   │  HTML canonical / meta-refresh / JS  ──▶ Send destination candidate straight to Phase 3
   └─ 404 / 410 / 5xx / DNS / Parked /
      Soft-404 / Redirect-Shell           ──▶ Advance to Phase 2
   │
   ▼
[Phase 2] Wayback Machine Historical Identity (wayback.js)
   ├─ Query CDX JSON (`200 text/html` + `301|302` captures, fallback `/wayback/available`)
   ├─ Fetch up to 4 raw (`id_`) snapshots under independent try/catch + 15s cap
   └─ Extract historical title (og:title/twitter:title fallback), description & inline clues
   │
   ▼
[Phase 3] Public API Discovery, Multi-Hop Recursion & Verification Gate
   ├─ Query HN Algolia, DuckDuckGo IA, GitHub Repos, Wikipedia & crt.sh in parallel
   ├─ Rank multi-provider root domain mentions first + optional clean TLD probes
   ├─ candidateVerifier strips tracking params, blocks ad/seizure/parked/soft-404 hosts
   ├─ Recurse up to Depth 4 across multi-hop rebrands (e.g. A → B → C, 75s/90s budget)
   └─ Score 0–100 (confidence.js) ──▶ >= 80 verified successor OR locked Permanently Dead
```

### Detailed Walkthrough of Each Stage

#### Stage 1 — Live Check & Hop-by-Hop MV3 Redirect Tracing
- **Safe Fetching:** Uses `redirect: 'manual'`, `cache: 'no-store'`, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, **10s** abort timeout, and **512 KB** streamed body truncation (so oversized modern HTML pages are sampled safely instead of crashing with `BODY_TOO_LARGE`).
- **Solving Chrome's Opaque `redirect: 'manual'` Limitation:** In Chromium MV3 extensions, `fetch(..., { redirect: 'manual' })` returns an opaque response (`status: 0`, hidden `Location`) rather than exposing the redirect target. To keep full SSRF safety while tracing cross-domain migrations (e.g., permanent HTTP `301`/`308` domain changes across any public website), [`src/background.js`](src/background.js) attaches a non-blocking `chrome.webRequest.onHeadersReceived` observer strictly scoped to LinkResurrector's own requests. `browserEngine.js` asks `background.js` (`LR_GET_REDIRECT`) for each hop's `Location` header, checks it against the private-IP/SSRF blocklist *before* making the next request, and records the exact hop chain up to 5 hops.
- **HTML & Page Classification (`server/src/core/healthChecker.js`, `server/src/util/html.js`):**
  Detects not only HTTP `404`/`410`/`5xx` and DNS failures, but also **HTTP `200` soft-404s** (`"domain expired"`, `"page no longer available"`, `"account suspended"`), **parked/for-sale domain landers**, generic **redirect shells** (`"Redirecting..."`), and attribute-order-independent `<meta http-equiv="refresh">` or JS redirects (`window.location`, `location.replace`, `document.location.assign`).
- **Generic Website Support + Ad/Seizure Filtering:**
  All `http://` and `https://` public websites are treated uniformly. `isAdOrSeizureHost()` filters known ad auctions, tracker paths (`/<digits>/<hex16+>`), schema/font namespace hosts (`schema.org`, `ogp.me`, `fonts.googleapis.com`), and law-enforcement domain seizure portals (`fbi.gov`, `alliance4creativity.com`, etc.), while keeping `INFRA_HOSTS` separate so direct permanent HTTP `301`/`308` migrations to major public destinations succeed cleanly without misclassifying social share links inside footers.

#### Stage 2 — Historical Identity via Wayback Machine
- [`server/src/providers/wayback.js`](server/src/providers/wayback.js) queries Internet Archive's CDX API (`web.archive.org/cdx/search/cdx`) for both `statuscode:200` HTML pages and archived `301|302` redirect records (with `/wayback/available` fallback and apex domain lookup if a deep path wasn't captured).
- Reads `id_` raw playback HTML captures under a **15s** timeout and body truncation cap so historical brand names, meta descriptions, archived redirect locations (including off-archive redirect chains), and migration notices (`"we moved to..."`) are recovered without ever poisoning the title with a later domain-squatter page.

#### Stage 3 — Public API Discovery, Multi-Generation Chaining & Verification Gate
- Before querying any external discovery endpoint, [`stripUrlForPublicApi`](server/src/providers/mentions.js) removes query strings, fragments, and credentials.
- Queries 5 zero-key official APIs concurrently (each cached for **24h TTL** and rate-gated): Hacker News Algolia, DuckDuckGo Instant Answer, GitHub Repositories, Wikipedia Search (+ intro extracts), and TLS Certificate Transparency (`crt.sh`). Unauthenticated Reddit scraping (`reddit.com/search.json`) was **permanently removed** because headless Chrome/browser extension requests hit IP/bot rate blocks.
- When a valid historical brand title exists and no direct redirect was present, the engine probes clean alternate TLDs (`.com`, `.org`, `.net`, `.io`, `.tv`, `.pw`, `.to`) and ranks multi-provider root-domain matches above deep blog posts.
- **Verification & Multi-Hop Chaining (`server/src/core/candidateVerifier.js`, `orchestrator.js`):**
  Every candidate URL has tracking parameters (`utm_*`, `fbclid`, `gclid`, `click_id`, `zoneid`, etc.) stripped, is verified against SSRF and content-type rules (`text/html` required), and is scored (`0–100`) on structural proof + title/content similarity. If an intermediate candidate moved again (`A → B → C → D`), the orchestrator chains up to **depth 4** within the recovery budget; if intermediate links went dead too, the terminal dead URL can surface as a **locked `isLastKnownUrl`** indicator without ever presenting it as live or copyable.

---

## 3. How Engine Working Evolved Since v1.0.0

| Subsystem | v1.0.0 (Initial) | v1.1.1 (Zero-Setup & Redirect Fix) | v1.2.1 (Current) |
|---|---|---|---|
| **Runtime & Setup** | Required installing local Node daemon + pinning Chrome Extension ID in manifest manually | Added built-in Vite-bundled MV3 browser engine (`browserEngine.js`), signed **CRX3** (`Cr24` v3) + pinned ID, and host version checks | Unified `1.2.1` runtime handshake (`backend.js`, `native-host.js`, `routes.js`, `browserEngine.js`), pinned CORS, private IPC dir |
| **HTTP `30x` Redirects** | Used standard Node `fetch`; browser `redirect: 'manual'` failed on Chrome `opaqueredirect` (`status: 0`) | Added scoped MV3 `webRequest.onHeadersReceived` hop-by-hop capture + cache-bypassed `no-store` manual fetch + separate `isAdOrSeizureHost` | Hardened initiator ownership checks (`initiatorMatchesSelf`) and header CRLF/length clamping in `background.js` |
| **HTML & Archive Recovery** | Basic title scraping & rigid `<meta refresh>` regex; single-failure could abort Wayback | Added streamed HTML body truncation, `og:title` fallback, JS redirect extraction, CDX `301\|302` captures, 15s Wayback timeout, and apex fallbacks | Retained clean historical capture + simplified Resurrector view to show verified result / locked status directly |
| **Discovery Providers** | Wayback + unreliable Reddit JSON scraping; sequential candidate loop | Removed Reddit search completely; added **HN Algolia, DDG IA, GitHub, Wikipedia, `crt.sh`** in parallel + root-domain ranking + depth-4 multi-hop chaining | Full transparency in docs; public-hostname favicon checks (`SiteIcon.jsx`) |
| **Navigation & Dead-Link UX** | Links opened directly via `<a target="_blank">`; dead `lastKnownUrl` could be selected/copied | Made dead titles & `lastKnownUrl` unclickable | Added **Leave-Extension Warning Modal** on every exit + **Settings Whitelist from Saved Links**; locked all dead/last-known/unverified links against selection, drag & copy |
| **Design & Wallpapers** | Dark obsidian `#09090B` + crimson neon glow blobs; blurry `720px` wallpaper with `backdrop-blur-[2px]` scrim | Added Light mode, auto-categorization, and monthly background sweep (`43,200` min) | Warm Graphite & Ivory editorial palette, ease-out `[0.22, 1, 0.36, 1]` animations, and **1920px HD** unblurred wallpapers |

---

## 4. Every API, Permission & Stack Component Used

### External Endpoints Contacted (Zero Telemetry / Direct from Client)

| Endpoint | Purpose | Sanitization Applied |
|---|---|---|
| **Saved / Candidate Websites** | Live status check, hop-by-hop redirects, HTML identity | SSRF IP blocklist, `credentials: 'omit'`, `no-referrer`, 512 KB HTML cap, 10s timeout |
| `https://web.archive.org/cdx/search/cdx` & `/web/*id_/*` | Historical HTML & archived `301`/`302` captures | Credentials, query params & fragments stripped; 15s timeout |
| `https://archive.org/wayback/available` | Fallback archive snapshot lookup | Clean target URL only |
| `https://hn.algolia.com/api/v1/search` | Official Hacker News public discussion mentions | Stripped domain / brand query only; 24h TTL cache |
| `https://api.duckduckgo.com/` | Official DuckDuckGo Instant Answer JSON API | Brand/domain query (`t=LinkResurrector`, `no_redirect=1`) |
| `https://api.github.com/search/repositories` | Official GitHub repository search for moved projects | Public brand/domain query (`User-Agent: LinkResurrector/1.2.1`) |
| `https://en.wikipedia.org/w/api.php` | Official MediaWiki search & intro summary API | Brand query only (`origin=*`) |
| `https://crt.sh/` | Public TLS Certificate Transparency domain records | Registrable domain only (skipped for non-public/local TLDs) |
| `https://www.google.com/s2/favicons` | Website icon thumbnails in Popup/Dashboard UI | Strictly validated public non-IP domain names only (`SiteIcon.jsx`) |
| *Optional:* Bing Search v7 / Google CSE | Extended web search only if API keys set in `.env` | Disabled unless user sets `BING_API_KEY` or `GOOGLE_API_KEY` |

### Chrome Manifest V3 Permissions & Browser APIs ([`public/manifest.json`](public/manifest.json))

- **`storage` (`chrome.storage.local`):** Stores saved vault links (`lr_links`) and user settings (`lr_settings`: `monitoring`, `theme`, `leaveWhitelist`, `wallpaper` metadata).
- **`IndexedDB` (`lr_appearance_media`):** Stores uploaded full-resolution image and live video wallpaper blobs locally in the extension origin.
- **`alarms` (`chrome.alarms`):** Runs automatic vault health sweeps **monthly (`43,200` minutes)** to avoid aggressive polling or IP rate-limits.
- **`activeTab` (`chrome.tabs.query`):** Pre-fills the active tab's URL and cleaned title into the Popup save form when clicked (only when opening the Popup).
- **`webRequest` + `host_permissions` (`http://*/*`, `https://*/*`):** Non-blocking `onHeadersReceived` observer filtered strictly to LinkResurrector's own extension-initiated requests so `redirect: 'manual'` resolves cross-domain `30x` headers hop-by-hop with SSRF protection. Never modifies third-party tabs or injects content scripts.
- **`nativeMessaging`:** Optional communication channel with `com.linkresurrector.native` for OS-level Node DNS inspection.

### Frontend, Build & Tooling Stack

- **UI Framework:** React `18.3.1`, Framer Motion `11.11.17`, Tailwind CSS `3.4.15`, PostCSS `8.4.49`, Autoprefixer `10.4.20`
- **Bundler & Packer:** Vite `6.4.6`, pure Node.js CRX3 (`Cr24` v3) builder ([`scripts/pack-crx3.mjs`](scripts/pack-crx3.mjs))
- **Runtime & Tests:** Built-in Node.js test runner (`node --test`), ES Modules (`"type": "module"`), zero runtime telemetry SDKs.

---

## 5. Confidence Scoring & Verification Rules

Implemented deterministically in [`server/src/core/confidence.js`](server/src/core/confidence.js) on a clamped **`0–100`** scale (evidence types are deduplicated so repeated chatter cannot artificially pass):

| Signal | Contribution |
|---|---|
| `verified_redirect` (live clean HTTP 301/308 or verified migration chain) | **+60** |
| Corroborated `search_result` / `web_mention` | **+52** |
| `official_migration_announcement` in HTML/archive text | **+35** |
| HTML `title_similarity` (Jaccard token overlap vs original) | **Up to +30** |
| `ACCESSIBLE_DESTINATION_BONUS` (verified live HTML destination) | **+20** |
| HTML `<meta http-equiv="refresh">` cross-domain target | **+20** |
| HTML `content_similarity` | **Up to +20** |
| Off-domain `<link rel="canonical">` / `og:url` | **+18** |
| Penalties: `parked_domain` (**-25**), canonical back to dead domain (**-20**), contradiction (**-15**) | Subtracted |

**Hard Acceptance Gate (`>= 80/100`):** A candidate is promoted to `verified_successor` **only** when `!contradicted`, `score >= 80`, **and** it carries either structural migration evidence OR strong independent content/title identity corroboration (`titleSim >= 0.5` & `contentSim >= 0.3`). Otherwise, search-only hits are capped at `55` and never returned as verified.

---

## 6. Security Architecture & Verification Tests

LinkResurrector is tested using automated security verification suites covering every storage, network, and UI trust boundary:

1. **Leave-Extension Warning & Whitelist Spoofing Defences (`linkService.js`, `LeaveWarningModal.jsx`):**
   - `normalizeWhitelistUrl()` rejects non-HTTP(S) schemes (`javascript:`, `data:`, `file:`, `chrome:`), embedded URL credentials (`https://trusted.com@evil.test/`), ASCII control/CRLF characters, and URLs over 2048 chars; normalizes WHATWG punycode (preventing IDN Cyrillic homographs from matching ASCII entries) and strips `#hash` fragments.
   - `isWhitelistedDestination()` performs exact canonical matching — blocking HTTP protocol downgrades, subdomain spoofing (`sub.example.com` or `example.com.evil.com`), and path traversal mismatches.
   - Settings and link patches strip `__proto__`, `constructor`, and `prototype` keys cleanly, and `deleteLink()` / dead sweep transitions automatically prune stale or dead entries from `leaveWhitelist`.
   - External opens re-validate `safeHref()` / `normalizeWhitelistUrl()` on confirm and open tabs with `'noopener,noreferrer'`.
2. **Dead-Link & Unverified URL Locking (`LinkTable.jsx`, `PopupApp.jsx`, `ResurrectorView.jsx`):**
   - All dead links, `isLastKnownUrl` entries, and unverified successor candidates render with zero `<a href>` or `target="_blank"` tags, `select-none`, `draggable={false}`, and prevented `onCopy`, `onCut`, `onContextMenu`, and `onDragStart` handlers.
3. **SSRF, DNS Rebinding & Host Guard (`server/src/security/ssrf.js`, `src/services/browserEngine.js`, `server/src/api/routes.js`):**
   - Refuses `localhost`, `0.0.0.0`, `127.0.0.0/8`, `::1`, `::ffff:7f00:1`, RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), CGNAT (`100.64.0.0/10`), link-local / cloud metadata (`169.254.0.0/16`, `169.254.169.254`, `metadata.google.internal`, trailing-dot FQDNs, `.localdomain`, `.arpa`) pre-fetch and on every redirect hop.
   - Built-in browser engine adds pre-connect DoH DNS validation (`assertBrowserDnsSafe`), connect-time `chrome.webRequest.onResponseStarted` peer-IP inspection (`LR_GET_RESPONSE_IP`), and fail-closed rejection on uncaptured `opaqueredirect` responses when `webRequest` is active.
   - Local daemon uses connect-time socket IP inspection (`safeLookupFactory`), enforces pinned extension-origin CORS (`isAllowedOrigin`), returns `403 SECURITY_BLOCKED` on tampered `Host` headers, sets `x-content-type-options: nosniff` / `x-frame-options: DENY` / `referrer-policy: no-referrer` / `cache-control: no-store`, and rejects nested `__proto__`/`constructor`/`prototype` keys (`hasForbiddenKey`).
4. **MV3 `webRequest` Isolation, CSP & Native IPC Hardening (`src/background.js`, `public/manifest.json`, `server/native-host.js`, `server/src/util/html.js`):**
   - `onHeadersReceived` and `onResponseStarted` capture redirect/IP metadata only for self-initiated requests (`initiatorMatchesSelf`, `extOrigin` check) and reject CRLF or >2048-char headers.
   - Explicit MV3 `extension_pages` CSP (`script-src 'self'; object-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'`).
   - Native Messaging host stores its lockfile and diagnostic log in a `0o700` user-private directory, opens logs with `O_NOFOLLOW` (`0o600`), and verifies `randomUUID()` lock tokens + `ino`/`dev` before stale-lock reclamation.
   - HTML metadata extraction (`stripAngleTags`, `findTags`, `stripTagBlock`, bounded `<title>`) runs in linear $O(N)$ time to prevent ReDoS over 512 KB responses.
5. **Upload XSS & UI Sanitization (`appearanceService.js`, `SiteIcon.jsx`, `format.js`):**
   - Zero `eval()` or `dangerouslySetInnerHTML`; `safeHref()` neutralizes dangerous schemes; wallpaper uploads block SVGs and verify binary file magic headers (`PNG`, `JPEG`, `WebP`, `GIF`, `AVIF`, `MP4`, `WebM`, `MOV`, `OGG`); `SiteIcon.jsx` refuses favicon requests for non-public, local, or IP-literal hosts.

---

## 7. Testing & Verification Report

```text
Total Automated Tests: 148 tests across 2 suites
Passing:               148 / 148 (100% passing)
Failing:               0
```

- **Extension, UI Invariants & Security Suite (`npm test` — 21/21 passing):**
  - `test/frontend-backend.test.js`: Native helper lifecycle, HTTP `403` vs `404` status mapping, unverified suggestion isolation, `safeHref` XSS defense, interrupted-check crash recovery.
  - `test/v101-features-and-pentest.test.js`: Auto-categorization, magic-byte upload security tests (SVG XSS rejection), CRX3 `Cr24` v3 signature/ID pinning, built-in engine MV3 hop-by-hop `30x` tracing & private-IP redirect blocking.
  - `test/v120-security-and-features.test.js`: Whitelist spoof/downgrade/homograph/credential rejection, prototype-pollution immunity, automatic whitelist pruning on delete, dead-link locking invariants, Resurrector simplification, HD unblurred wallpaper checks, `webRequest` initiator isolation, public-hostname favicon checks, and `1.2.1` version parity.
  - `test/v121-features-and-security.test.js`: Dynamic wallpaper dimming contrast, predefined themes, search caching/deduplication, manifest CSP & API security headers, nested prototype-pollution guard, trailing-dot & DNS/connected-IP SSRF blocking, and linear-time HTML parsing.
- **Engine, Orchestrator & Daemon Security Suite (`npm run test:engine` — 127/127 passing):**
  - Covers `server/test/*.test.js` (`api`, `confidence`, `evidence`, `health`, `intake`, `jobStore`, `mentions`, `nativeHost`, `nativeProtocol`, `orchestrator`, `search`, `security`, `v101-security-and-redirect-guard`, `verification`, `wayback`).

---

## 8. Installation & Building from Source

- **From `LinkResurrector-v1.2.1.zip` (Fastest):**
  1. Download and extract [`LinkResurrector-v1.2.1.zip`](LinkResurrector-v1.2.1.zip) into a folder containing `manifest.json`.
  2. Open `chrome://extensions` (or `brave://extensions`), turn on **Developer mode**, click **Load unpacked**, and select the extracted folder.
- **Build & Test from Source:**
  ```bash
  npm ci
  npm test && npm run test:engine
  npm run package
  ```
  Then click **Load unpacked** in `chrome://extensions` and select `LinkResurrector/dist`.
- **Optional Local Native Daemon (for OS-level Node DNS inspection):**
  Run `npm run setup` (or `server/install.sh` / `server/install.bat`).

---

## 9. Repository Structure

```text
LinkResurrector/
├── public/                        # MV3 manifest (v1.2.1, pinned key, strict CSP) & icons
├── src/
│   ├── background.js              # Scoped MV3 webRequest 30x capture & monthly alarm
│   ├── components/                # LeaveWarningModal, Logo, Icon, SiteIcon, StatusBadge, etc.
│   ├── dashboard/                 # DashboardApp, Sidebar, LinksView, LinkTable, ResurrectorView, SettingsView, AboutView
│   ├── popup/                     # PopupApp (quick monitor, vault list, leave guard)
│   ├── services/                  # backend.js, browserEngine.js, linkService.js, appearanceService.js, categorizer.js
│   ├── lib/                       # Pure URL & time formatting utilities (safeHref, domainOf)
│   └── styles/                    # global.css theme CSS variables & wallpaper glass panels
├── server/
│   ├── src/core/                  # healthChecker, candidateVerifier, confidence, orchestrator, jobStore
│   ├── src/providers/             # wayback.js (CDX), mentions.js (HN/DDG/GitHub/Wiki/crt.sh), search.js
│   ├── src/security/ssrf.js       # Private/loopback/metadata IP & DNS-rebinding guards
│   ├── src/api/                   # Optional local HTTP daemon routes
│   ├── native-host.js             # Chrome Native Messaging stdin/stdout bridge
│   └── test/                      # 127 engine & security unit tests
├── scripts/                       # CRX3 packer & icon generator
├── test/                          # 21 extension, UI invariant & security unit tests
├── tailwind.config.js             # Predefined theme & wallpaper token configuration
├── package.json                   # Scripts & v1.2.1 metadata
└── README.md
```

---

## 10. Privacy, Limitations & Disclaimer

- **Zero Telemetry & Local Vault:** Links, trusted whitelist settings, and wallpapers remain solely inside your browser profile (`chrome.storage.local` + `IndexedDB`). LinkResurrector has no remote analytics server or developer backend.
- **Respects Bot Protections & Paywalls:** HTTP `401`, `403`, and `429` responses are treated cleanly as `restricted`; LinkResurrector never attempts to solve CAPTCHAs or bypass logins/paywalls.
- **Heuristic Matching Disclaimer:** A verified migration (`>= 80/100`) reflects automated HTTP, archive, and public-API correlation signals, while unverified, last-known, and dead links stay locked in UI. Always review external destination URLs shown in the Leave Warning prompt before continuing.
- **Privacy & Terms:** See our [Privacy Policy](PRIVACY.md) and [Terms and Conditions](TERMS.md).
- **License:** Distributed under the [MIT License](LICENSE). Users and operators are responsible for complying with applicable laws and third-party website rate limits/Terms of Service.

---

<div align="center">
  <b>LinkResurrector v1.3.0</b> • Built by Swastik Mazumdar • MIT Licensed
</div>
