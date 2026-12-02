<div align="center">

# ⚡ LinkResurrector

**Autonomous website successor recovery for Chrome and Brave.**  
Follows credible website migrations across generations, verifies every candidate independently, and distinguishes verified live successors from archived snapshots or permanently dead links.

[![Version](https://img.shields.io/badge/version-1.1.1-crimson.svg?style=flat-square)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![Chrome Extension](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](public/manifest.json)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B%20(tested%20up%20to%2026)-339933?style=flat-square&logo=nodedotjs&logoColor=white)](server/)
[![Test Suite](https://img.shields.io/badge/Tests-133%20%2F%20133%20Passing%20(100%25)-brightgreen?style=flat-square&logo=checkmarx)](test/)
[![Release Package](https://img.shields.io/badge/Release-v1.1.1%20ZIP-blue?style=flat-square&logo=zip)](LinkResurrector-v1.1.1.zip)

</div>

---

## Table of Contents

1. [How It Works (Exact End-to-End Pipeline)](#1-how-it-works-exact-end-to-end-pipeline)
2. [Every External Endpoint Contacted (Full Transparency)](#2-every-external-endpoint-contacted-full-transparency)
3. [Confidence Scoring & Verification Rules](#3-confidence-scoring--verification-rules)
4. [How It Is Built (Architecture & Internals)](#4-how-it-is-built-architecture--internals)
5. [What Changed in v1.1.1 (vs v1.0.0) & Trade-offs](#5-what-changed-in-v101-vs-v100--trade-offs)
6. [Security Architecture & Penetration Tests Performed](#6-security-architecture--penetration-tests-performed)
7. [Testing & Verification Report](#7-testing--verification-report)
8. [Installation & Building from Source](#8-installation--building-from-source)
9. [Repository Structure](#9-repository-structure)
10. [Privacy & Disclaimer](#10-privacy--disclaimer)

---

## 1. How It Works (Exact End-to-End Pipeline)

When you save a link or run **Resurrect URL**, LinkResurrector runs a deterministic **3-step pipeline** (`server/src/core/orchestrator.js`) locally on your device:

### Step 1 — Live Check (`server/src/core/healthChecker.js`)
- Fetches the saved URL using `redirect: 'manual'` (up to 5 hops), `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, a **10s** timeout, and a **512 KB** streamed body cap.
- Re-validates every redirect `Location` target against the SSRF blocklist before following.
- Classifies the response:
  - **Live & clean (`LIVE_OK`)** on the same domain → stops immediately and marks the link **Active** (or for deleted SPA deep links like shared chats/posts, switches to the parent website while marking the specific item inactive).
  - **Bot-restricted (`401` / `403` / `429`)** → respected (never bypassed) and marked `restricted`.
  - **Dead (`404` / `410` / `5xx` / DNS failure)**, **`parked_domain`** (for-sale/auction landers), **`error_page`**, **`soft_404`** (`"no longer available"`, `"account suspended"`, etc.), or **`redirect_shell`** (`<title>Redirecting...</title>`, `<title>Loading...</title>`) → proceeds to Step 2.
  - **Off-domain migration signal** (HTTP 30x redirect or off-domain `<link rel="canonical">`, `og:url`, or `<meta http-equiv="refresh">`) → recorded as `crossDomainRedirect` and verified in Step 3.

### Step 2 — Wayback Machine Archive (`server/src/providers/wayback.js`)
- Queries the Internet Archive CDX API (`web.archive.org/cdx/search/cdx`, with `archive.org/wayback/available` fallback) for archived `200 text/html` snapshots.
- Fetches up to 4 snapshots (`id_` raw HTML playback) independently — each in its own `try/catch` so one missing/404 snapshot never aborts the rest.
- Extracts the site's original historical **title & description** (never poisoned by a hijack destination's title) plus migration clues (`"moved to..."`, `canonical`, `meta refresh`, outbound links).

### Step 3 — Public API Discovery, Verification & Scoring
- Strips query strings, fragments, and embedded credentials from the dead URL (`stripUrlForPublicApi`), then queries key-free official APIs (24-hour TTL cached and rate-gated in `server/src/providers/mentions.js`):
  - **Hacker News (Algolia)**, **DuckDuckGo Instant Answer**, **GitHub Repositories**, **Wikipedia**, and **TLS Certificate Transparency (`crt.sh`)**.
- When a Wayback title exists and no live redirect was found, probes up to **4** alternate TLDs of the same brand in order (`['.com', '.org', '.net', '.io', '.tv', '.pw', '.to']`, skipping the original TLD).
- **Independent Verification (`server/src/core/candidateVerifier.js`):**
  - Strips known tracking parameters (`utm_*`, `fbclid`, `gclid`, `click_id`, `zoneid`, `subid`, etc.) and fetches the underlying destination HTML page.
  - Rejects non-HTML assets, opaque ad-network redirect paths (`/<digits>/<hex16+>`), ad/CDN infra domains, parked/auction pages, `redirect_shell` pages, `soft_404` pages, and empty-title pages.
  - Compares destination title/content against the original historical identity and follows verified migrations across generations (`A → B → C → D`, max depth 4, 90s budget).
  - If no candidate clears the **`>= 80/100`** verification gate, the link is honestly marked **Permanently Dead (`no_successor`)** with any Wayback snapshot stored separately as a historical fallback.

---

## 2. Every External Endpoint Contacted (Full Transparency)

LinkResurrector contains **no hidden telemetry, no analytics, and no HTML search-engine scraping**. Every outbound network request goes directly from your device to:

| Target | Purpose | Data Sent |
|---|---|---|
| **Saved / Candidate URLs** | Check live status, redirects, and HTML title/meta | Standard HTTP `GET` (`credentials: 'omit'`, `no-referrer`) |
| `web.archive.org` / `archive.org` | Historical snapshot index & raw HTML captures | Archived URL (credentials & fragments stripped) |
| `hn.algolia.com` | Official Hacker News public search API | Site title / brand query |
| `api.duckduckgo.com` | Official DuckDuckGo Instant Answer JSON API | Site title / brand query |
| `api.github.com` | Official GitHub public repository search API | Site title / brand query (`User-Agent` header set) |
| `en.wikipedia.org` | Official MediaWiki search API | Site title / brand query |
| `crt.sh` | Public TLS Certificate Transparency logs | Registrable domain (only for non-reserved TLDs) |
| `www.google.com/s2/favicons` | Crisp site icons in the popup/dashboard UI | Domain name (falls back to initials if offline) |
| *Optional:* Bing v7 / Google CSE | Only if you manually set `BING_API_KEY` or `GOOGLE_API_KEY` | Search query (off by default) |

---

## 3. Confidence Scoring & Verification Rules

Implemented transparently in [`server/src/core/confidence.js`](server/src/core/confidence.js):
- **Score range:** `0–100` (de-duplicated per evidence type so repeated mentions cannot inflate the score).
- **Weights:** `verified_redirect` (60), `official_migration_announcement` (35), `meta_refresh` (20), `canonical_url` (18), `title_similarity` (up to 30), `content_similarity` (up to 20), `ACCESSIBLE_DESTINATION_BONUS` (20), corroborated `search_result`/`web_mention` (52).
- **Penalties & hard rejections:**
  - `parked_domain` (`-25`), other verification contradictions (`-15`), `canonical` pointing back to old domain (`-20`), search/mention without identity match (capped at `55`).
  - A candidate becomes **`verified_successor`** only if `!contradicted`, `score >= 80`, and it has either structural migration evidence or strong identity corroboration (`titleSim >= 0.5` and `contentSim >= 0.3`).

---

## 4. How It Is Built (Architecture & Internals)

- **3-Tier Runtime (`src/services/backend.js`):**
  1. Chrome Native Messaging (`com.linkresurrector.native`) if an up-to-date `1.1.1` native host is installed.
  2. Auto-started local Node.js daemon (`127.0.0.1:8787`) if running.
  3. **Built-in Standalone Browser Engine (`src/services/browserEngine.js`)** — bundles the exact same shared core (`server/src/core/*`, `server/src/providers/*`, `server/src/util/*`) via Vite into Chrome MV3 so the extension works immediately with zero installer.
- **Data & Storage (`src/services/linkService.js`, `src/services/appearanceService.js`):**
  - Links, settings, and recovery results live locally in `chrome.storage.local`.
  - Uploaded image/video wallpapers are validated by binary magic bytes and stored locally in **IndexedDB** (`lr_appearance_media`), with a `<canvas>` snapshot generated for the toolbar popup.
  - Background alarm (`src/background.js`) checks vault links **once a month** (every 30 days / `43,200` minutes) to avoid rate-limiting or IP-ban risks, auto-recovers interrupted checks on reload, and keeps manual **Check Now** available anytime.
- **Deterministic Categorization (`src/services/categorizer.js`):**
  - Classifies links locally into `Learning`, `Development`, `Work`, `Entertainment`, `News`, `Shopping`, `Finance`, `Social`, or `Personal` using domain, path, and title/description rules (no AI or external calls).
- **Packaging (`scripts/pack-crx3.mjs`):**
  - Pure Node.js protobuf **CRX3 (`Cr24` v3)** builder signing `dist/` with a deterministic pinned Extension ID (`delpoelopfijifinemddekmakbkaijgb`).

---

## 5. What Changed in v1.1.1 (vs v1.0.0) & Trade-offs

| Area | v1.0.0 | v1.1.1 |
|---|---|---|
| **Setup** | Required terminal installer + copying Extension ID | **Zero-setup:** built-in Chrome engine works immediately |
| **Packaging** | CRX2 (rejected by modern Chrome) | Valid signed **CRX3** + pinned Extension ID |
| **Stale Hosts** | Used any installed native host blindly | Verifies engine version (`1.1.1`) and skips stale hosts |
| **UI & Themes** | Dark theme only, manual categories | **Dark/Light** mode, **image/video wallpapers**, **Auto-Categorize** |
| **Discovery** | Wayback + broken Reddit path (`data.children`) | Official key-free JSON APIs + `crt.sh` + verified TLD probing |
| **Redirect Safety** | Blind HTTP 200 redirects could pass | `redirect_shell`, `soft_404`, auction/ad-path & off-domain canonical guards; safe `opaqueredirect` handling for YouTube/Google Meet/Gemini |
| **Speed & Concurrency** | Sequential link & candidate checks | Parallel vault checks (4 workers), parallel mention/cert queries & candidate verification, tuned timeouts |
| **Background Sweep** | Every 30 minutes | **Monthly** (`43,200` min / 30 days) to prevent rate-limit or IP-ban risks; manual **Check Now** available anytime |

### Honest Limitations (Where It Might Lack)
- **Unarchived total rebrands:** If a site died *before* Wayback captured a migration notice, changed to a completely different brand name with no shared SSL certificate on `crt.sh`, and is absent from HN/Wikipedia/GitHub, LinkResurrector cannot guess the new domain without an optional Bing/Google Search API key and will mark it **Permanently Dead**.
- **Anti-bot JS gates:** Sites behind Cloudflare Turnstile / CAPTCHAs are reported as `restricted` (`403`/`429`) and are never bypassed.
- **Browser vs OS socket DNS checks:** Inside the built-in browser engine, `fetch()` uses Chrome's network stack plus pre/post-redirect IP checks; OS-level connect-time DNS socket inspection (`safeLookupFactory`) requires running the optional Node.js native host or daemon.

---

## 6. Security Architecture & Penetration Tests Performed

- **SSRF & DNS Rebinding:** Blocks `localhost`, loopback (`127.0.0.0/8`, `::1`, `::ffff:7f00:1`), RFC1918 private IPs (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local/CGNAT (`169.254.0.0/16`, `100.64.0.0/10`), cloud metadata (`169.254.169.254`, `metadata.google.internal`), embedded URL credentials, and non-http(s) schemes. Local Node daemon validates DNS before connecting and enforces `Host` header allowlisting (`403 SECURITY_BLOCKED`).
- **XSS & File Uploads:** `safeHref()` neutralizes `javascript:`/`data:`/`vbscript:` links; zero `eval()`/`dangerouslySetInnerHTML`; wallpaper uploads reject SVG/HTML and verify binary magic headers (`PNG`, `JPEG`, `WebP`, `GIF`, `AVIF`, `MP4`, `WebM`, `MOV`, `OGG`).
- **Prototype Pollution & Caps:** Rejects `__proto__`, `constructor`, `prototype` keys; caps browser HTML reads at **512 KB** and **10s** timeouts.

---

## 7. Testing & Verification Report

```text
Total Automated Tests: 140 tests (2 suites)
Passing:               140 / 140 (100% pass rate)
Failing:               0
```

- **Frontend, Packaging & Extension Security (`npm test` — 13/13 Passed):** Built-in engine, MV3 `webRequest` hop-by-hop `30x` resolution & pre-fetch SSRF redirect blocking, partial redirect preservation, `WALLPAPER-XSS-03` media magic-byte pentest, `Cr24` v3 CRX3 verification, `safeHref` XSS defense, auto-categorization, crash self-healing.
- **Engine, Orchestration & Daemon Security (`npm run test:engine` — 127/127 Passed):** `DAEMON-HOST-GUARD`, `UNIVERSAL REDIRECT GUARD` (opaque ad paths, blank titles, `redirect_shell`), `soft_404`, off-domain `canonical`, `stripUrlForPublicApi`, `stripTrackingParams`, `crt.sh` filtering, multi-generation recursion, key-free rebrand chaining, Wayback CDX, `safeFetch` SSRF & DNS rebinding.

---

## 8. Installation & Building from Source

- **From `LinkResurrector-v1.1.1.zip`:** Extract `LinkResurrector-v1.1.1.zip` into a folder, open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the extracted folder (it contains `manifest.json`).
- **From Source (`dist/`):**
  ```bash
  npm ci
  npm test && npm run test:engine
  npm run build
  ```
  Then click **Load unpacked** in `chrome://extensions` and select the **`LinkResurrector/dist`** folder (not the outer `LinkResurrector` source folder, because `manifest.json` is built into `dist/`).
- **Optional Native Daemon:** Run `npm run setup` (or `install.sh` / `install.bat`) once for OS-level Node.js DNS socket inspection.

---

## 9. Repository Structure

```text
LinkResurrector/
├── public/                        # MV3 manifest (pinned key) & extension icons
├── src/                           # React UI, appearance, categorizer, built-in browser engine
├── server/                        # Shared core engine, SSRF security, providers, optional daemon
├── scripts/                       # CRX3 packer & icon generator
├── test/                          # Extension & security pentest suite (npm test)
├── server/test/                   # Engine, orchestrator & security test suite (npm run test:engine)
├── .env.example                   # Optional search API key placeholders
├── LinkResurrector-v1.1.1.zip     # Packed extension ZIP (ready for Load unpacked)
├── LICENSE                        # MIT License (Copyright 2026 Swastik Mazumdar)
└── package.json                   # Build, test, setup & packaging scripts
```

---

## 10. Privacy & Disclaimer

- **Local-only execution with zero telemetry:** LinkResurrector runs entirely on your device. It has no central backend and collects or transmits zero telemetry, analytics, or browsing history to the author.
- **Scoped extension permissions:** Non-blocking MV3 `webRequest` (`onHeadersReceived`) is strictly filtered to requests initiated by LinkResurrector itself (`tabId === -1` or the extension origin) so HTTP `301`/`302`/`307`/`308` `Location` headers can be SSRF-validated hop-by-hop — it never inspects or modifies normal browsing tabs.
- **Sanitized public API queries:** When recovering a link, sanitized queries (with query strings, fragments, and embedded credentials stripped) are sent directly from your device to public APIs (Wayback Machine, Hacker News Algolia, DuckDuckGo Instant Answer, GitHub, Wikipedia, and `crt.sh`).
- **Heuristic verdict, not a security guarantee:** A `verified_successor` (`>= 80/100`) result is an automated heuristic match based on redirects, archived evidence, and page similarity — not a guarantee of domain ownership, safety, or security.
- **User & operator responsibility:** LinkResurrector is provided for personal, archival, and educational use under the [MIT License](LICENSE). Operators and users are responsible for complying with applicable laws and the Terms of Service and rate limits of any third-party APIs or target websites.

---

<div align="center">
  <b>LinkResurrector v1.1.1</b> • Built by Swastik Mazumdar • MIT Licensed
</div>
