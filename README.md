<div align="center">

# ⚡ LinkResurrector

**Autonomous website successor recovery for Chrome and Brave.**  
Follows credible website migrations across generations, verifies each candidate independently, and distinguishes verified live successors from archived snapshots or permanently dead links.

[![Version](https://img.shields.io/badge/version-1.0.1-crimson.svg?style=flat-square)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![Chrome Extension](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](public/manifest.json)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B%20(tested%20up%20to%2026)-339933?style=flat-square&logo=nodedotjs&logoColor=white)](server/)
[![Test Suite](https://img.shields.io/badge/Tests-132%20%2F%20132%20Passing%20(100%25)-brightgreen?style=flat-square&logo=checkmarx)](test/)
[![Release Package](https://img.shields.io/badge/Release-v1.0.1%20CRX3%20%2F%20ZIP-blue?style=flat-square&logo=zip)](LinkResurrector-v1.0.1.zip)

</div>

---

## Table of Contents

1. [What Changed in v1.0.1 (vs v1.0.0)](#1-what-changed-in-v101-vs-v100)
2. [Where v1.0.1 Is Better & Where It Has Limitations](#2-where-v101-is-better--where-it-has-limitations)
3. [Technology & Language Breakdown](#3-technology--language-breakdown)
4. [Security Architecture & Penetration Tests Performed](#4-security-architecture--penetration-tests-performed)
5. [Testing & Verification Report](#5-testing--verification-report)
6. [Installation (Zero Terminal Required)](#6-installation-zero-terminal-required)
7. [Repository Structure](#7-repository-structure)

---

## 1. What Changed in v1.0.1 (vs v1.0.0)

| Area | v1.0.0 Architecture | v1.0.1 Architecture |
|---|---|---|
| **Execution Runtime** | Required running `install.mjs <EXT_ID>` in terminal to register the Node.js Native Messaging host before the extension could check or recover links. | **Standalone Built-In Browser Engine** ([`src/services/browserEngine.js`](src/services/browserEngine.js)) runs the shared recovery core natively inside Chrome MV3 out of the box (optional native host / auto-start daemon still supported). |
| **Extension Packaging** | Shipped CRX2 (`LinkResurrector-v1.0.0.crx`), which modern Chrome rejects, with unpinned extension IDs. | Builds valid signed **CRX3** (`Cr24` v3) via [`scripts/pack-crx3.mjs`](scripts/pack-crx3.mjs) with a pinned Extension ID (`delpoelopfijifinemddekmakbkaijgb`) in `manifest.json`. |
| **Stale Host Isolation** | Connected blindly to any installed native host on `com.linkresurrector.native`. | Checks engine version (`1.0.1`) in [`src/services/backend.js`](src/services/backend.js) and automatically bypasses outdated v1.0.0 native hosts/daemons. |
| **Theme & Wallpapers** | Fixed dark theme only. | Added **Dark / Light** mode + local **image & live video wallpaper** uploads in Dashboard **Settings** ([`src/dashboard/SettingsView.jsx`](src/dashboard/SettingsView.jsx), [`src/services/appearanceService.js`](src/services/appearanceService.js)), syncing a `<canvas>` snapshot to the extension popup. |
| **Link Categorization** | Manual category dropdown selection. | Deterministic **Auto-Categorize** engine ([`src/services/categorizer.js`](src/services/categorizer.js)) classifies links automatically on save and recovery. |
| **Discovery & Legal APIs** | Wayback + broken Reddit JSON path (`data.children`) + HN + DDG Instant Answer. | Strictly uses official, key-free, ToS-safe public APIs: **Wayback Machine CDX**, **Hacker News (Algolia)**, **Wikipedia**, **GitHub**, **DuckDuckGo Instant Answer**, **TLS Certificate Transparency (`crt.sh`)**, and verified **same-brand TLD probing**. |
| **Redirect & Hijack Guards** | Live HTTP 200 cross-domain redirects could pass without identity checks; JS `Redirecting...` pages read as `LIVE_OK`. | Added universal `redirect_shell` detection, domain-auction/broker detection, opaque ad-tracker URL rejection (`/4/<hex>`, `click_id`/`zoneid`/`subid`), empty-title rejection, and cross-domain identity poisoning fix. |

---

## 2. Where v1.0.1 Is Better & Where It Has Limitations

### How v1.0.1 Is Better
- **Zero-setup installation:** Drop `LinkResurrector-v1.0.1.crx` or `dist/` into Chrome and it works immediately with no terminal scripts or Extension ID copying.
- **Much lower false-positive rate:** Expired domains hijacked by ad/auction landers or JS redirect shells (`<title>Redirecting...</title>`) are detected and rejected instead of being promoted as `verified_successor`.
- **Open-source ToS safety:** No HTML search-engine scraping and no unapproved automated forum scraping — every built-in discovery source is an official public API.
- **Richer UX:** Light/Dark themes, image & live video wallpapers with popup snapshot sync, and automatic link categorization.

### Current Limitations (Where It Might Lack)
- **Complete brand-new rebrands without archives:** If a website shut down *before* Wayback archived a migration notice, uses a totally different brand name with no shared TLS certificate on `crt.sh`, and is not mentioned on Hacker News, Wikipedia, or GitHub, LinkResurrector cannot guess the new domain without a paid search API key (`BING_API_KEY` / `GOOGLE_API_KEY`) and will honestly mark it **Permanently Dead (`no_successor`)**.
- **Anti-bot JS challenges:** Sites behind strict Cloudflare Turnstile / CAPTCHA gates cannot be bypassed; they are reported honestly as `HTTP 403/429 (restricted)` rather than falsely marked dead.
- **Browser-sandbox vs OS socket DNS checks:** Inside the built-in Chrome engine, fetch relies on Chrome's network stack and pre/post-redirect IP/hostname checks; OS-level connect-time DNS rebinding socket inspection (`safeLookupFactory`) requires running the optional Node.js native host or daemon.

---

## 3. Technology & Language Breakdown

| Layer | Technology | Version / Standards | Purpose |
|---|---|---|---|
| **Extension UI** | **React 18** + **JSX** | 18.3.1 | Dashboard & Popup UI with XSS-safe rendering |
| **Motion & Styling** | **Framer Motion** + **Tailwind CSS** | 11.11.17 / 3.4.15 | Dark & Light theme system, wallpaper glass panels |
| **Build & Packing** | **Vite** + **CRX3 Builder** | 6.4.6 | ES module bundling + signed `Cr24` v3 `.crx` generation |
| **Recovery Engine** | **Isomorphic Node.js / Browser ESM** | Node 18–26+ / Chrome MV3 | Shared core (`orchestrator`, `healthChecker`, `candidateVerifier`, `confidence`) |
| **Browser Platform** | **Chrome Extensions API** | Manifest V3 | `chrome.storage.local`, `chrome.alarms`, `chrome.tabs`, IndexedDB media |

---

## 4. Security Architecture & Penetration Tests Performed

The security model treats every external URL, redirect target, HTML document, uploaded wallpaper file, and IPC message as untrusted input.

### Security Controls Verified
- **SSRF & DNS-Rebinding Defense:**
  - Blocks `localhost`, loopback (`127.0.0.0/8`, `::1`, `::ffff:7f00:1`), private LAN (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local/CGNAT (`169.254.0.0/16`, `100.64.0.0/10`), and cloud metadata IPs (`169.254.169.254`, `metadata.google.internal`).
  - Re-validates every redirect hop, strips credentials on cross-origin redirects, and enforces `credentials: 'omit'` + `referrerPolicy: 'no-referrer'` in the browser engine.
  - Local daemon enforces `Host` header allowlisting (`127.0.0.1`, `localhost`, `::1`) returning `403 SECURITY_BLOCKED` on DNS rebinding attempts.
- **XSS & File-Upload Hardening:**
  - `safeHref()` in [`src/lib/format.js`](src/lib/format.js) neutralizes `javascript:`, `data:`, and `vbscript:` links.
  - Wallpaper uploads reject SVG/HTML XSS payloads and validate real binary magic headers (`PNG`, `JPEG`, `WebP`, `GIF`, `AVIF`, `MP4`, `WebM`, `MOV`, `OGG`) in [`src/services/appearanceService.js`](src/services/appearanceService.js).
  - Stored wallpaper metadata and category labels are sanitized before persistence.
- **Hijacked / Opaque Redirect Guard:**
  - Rejects opaque ad/tracker redirect paths (`/<digits>/<hex16+>`, `click_id`, `zoneid`, `subid`), empty-title HTML shells, `redirect_shell` pages, domain-auction landers, and non-HTML assets.
- **Prototype Pollution & Resource Caps:**
  - Strips `__proto__`, `constructor`, and `prototype` in storage patchers, JSON body parsers, and native decoders; caps response bodies (4 MB) and timeouts.

---

## 5. Testing & Verification Report

```text
Total Automated Tests: 132 tests (2 suites)
Passing:               132 / 132 (100% pass rate)
Failing:               0
```

- **Frontend, Packaging & Extension Security Suite (`npm test` — 13/13 Passed):**
  - Native messaging + built-in standalone engine execution + SSRF redirect blocking
  - Heuristic auto-categorization + `addLink` default auto-categorization + XSS category sanitization
  - `WALLPAPER-XSS-03` pentest (rejects SVG XSS & spoofed PNG headers, allows valid PNG/MP4)
  - `PACKING & INSTALLER` (verifies valid `Cr24` v3 CRX3 matching pinned ID `delpoelopfijifinemddekmakbkaijgb`)
  - DOM XSS `safeHref` neutralization, crash self-healing, HTTP 403/404 status mapping
- **Engine, Orchestration & Daemon Security Suite (`npm run test:engine` — 119/119 Passed):**
  - `DAEMON-HOST-GUARD` (blocks DNS-rebinding `Host` headers with HTTP 403)
  - `UNIVERSAL REDIRECT GUARD` (rejects opaque ad/auction redirects, blank-title landers, and `redirect_shell` HTTP 200s)
  - Multi-generation recursion (`A → B → C → D`), live redirect vs stale archive, impersonation/parked/soft-404 guards, `crt.sh` sibling filtering, Wayback CDX parsing, SSRF `safeFetch`, and rate limiting.

---

## 6. Installation (Zero Terminal Required)

1. **CRX3:** Open `chrome://extensions`, enable **Developer mode**, and drag-and-drop [`LinkResurrector-v1.0.1.crx`](LinkResurrector-v1.0.1.crx) (or [`LinkResurrector.crx`](LinkResurrector.crx)).
2. **Unpacked ZIP:** Extract [`LinkResurrector-v1.0.1.zip`](LinkResurrector-v1.0.1.zip) (or build `dist/` via `npm run package`) and click **Load unpacked** in `chrome://extensions`.

### Optional Native OS Helper / Daemon
If you also want OS-level Node.js connect-time DNS socket inspection, run `npm run setup` (or `install.sh` / `install.bat`) once — no Extension ID needed.

---

## 7. Repository Structure

```text
LinkResurrector/
├── public/                        # MV3 manifest (pinned key) & extension icons
├── src/                           # React UI, appearance, categorizer, built-in browser engine
├── server/                        # Shared core engine, security (SSRF), providers, optional daemon
├── scripts/                       # CRX3 packer & icon generator
├── test/                          # Extension & security pentest suite (npm test)
├── server/test/                   # Engine, orchestrator & security test suite (npm run test:engine)
├── LinkResurrector-v1.0.1.crx     # Signed CRX3 extension package
├── LinkResurrector-v1.0.1.zip     # Packed extension ZIP
├── LICENSE                        # MIT License
└── package.json                   # Build, test, setup & packaging scripts
```

---

## 8. Privacy & Disclaimer

- **Local-only execution with zero telemetry:** LinkResurrector runs entirely on your device. It has no central backend and collects or transmits zero telemetry, analytics, or browsing history to the author.
- **Sanitized public API queries:** When recovering a link, sanitized queries (with query strings, fragments, and embedded credentials stripped) are sent directly from your device to public APIs (Wayback Machine, Hacker News Algolia, DuckDuckGo Instant Answer, GitHub, Wikipedia, and `crt.sh`).
- **Heuristic verdict, not a security guarantee:** A `verified_successor` (`>= 80/100`) result is an automated heuristic match based on redirects, archived evidence, and page similarity — not a guarantee of domain ownership, safety, or security.
- **User & operator responsibility:** LinkResurrector is provided for personal, archival, and educational use under the [MIT License](LICENSE). Operators and users are responsible for complying with applicable laws and the Terms of Service and rate limits of any third-party APIs or target websites.

---

<div align="center">
  <b>LinkResurrector v1.0.1</b> • Built by Swastik Mazumdar • MIT Licensed
</div>
