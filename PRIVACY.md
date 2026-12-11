# Privacy Policy — LinkResurrector

**Effective Date:** December 11, 2026  
**Version:** 1.3.0

LinkResurrector is a local-first browser extension and optional on-device helper designed to monitor saved bookmarks and discover verified replacement destinations when links break or migrate.

---

## 1. Data Stored Locally
All vault and preference data stays on your device inside your browser profile:
- **Saved Links & Recovery Results (`chrome.storage.local`):** Bookmarked URLs, titles, categories, check timestamps, HTTP status codes, and verified/locked successor records.
- **Settings & Trusted Whitelist (`chrome.storage.local`):** Monitoring toggle, auto-check cadence (`weekly`, `monthly`, `quarterly`, `half_yearly`, `yearly`), theme selection, and user-approved whitelist destinations.
- **Custom Wallpapers (`IndexedDB`):** User-selected image or video wallpaper files and metadata stored locally in the browser.
- **Session Daemon Token (`chrome.storage.session`):** Ephemeral per-session authentication token if the optional local Node.js helper is running.

LinkResurrector does **not** operate a remote database, user account system, analytics SDK, or telemetry server.

---

## 2. Network Requests Made by the Extension
LinkResurrector only makes outbound network requests to perform link checking and migration recovery:
1. **Target Websites:** When you save a link, click **Check All Now**, run **Resurrect URL**, or allow scheduled background checks, the extension sends `HEAD`/`GET` requests to the saved URLs (with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`).
2. **DNS-over-HTTPS Preflight (`https://dns.google/resolve`):** Queries host A/AAAA records to block private, loopback, and link-local IP addresses (SSRF protection).
3. **Public Historical & Discovery APIs (only when a link is dead or redirected):**
   - Internet Archive Wayback Machine (`web.archive.org`)
   - Public developer/reference APIs (`hn.algolia.com`, `api.duckduckgo.com`, `api.github.com`, `en.wikipedia.org`, `crt.sh`)
   - Optional user-configured search APIs (`BING_API_KEY`, `GOOGLE_API_KEY`) if you run the local helper with your own keys.

---

## 3. Browser Permissions Explained
- **`storage`**: Stores your saved links, settings, and trusted whitelist locally.
- **`alarms`**: Runs scheduled background link checks at your chosen cadence.
- **`activeTab`**: Pre-fills the current tab's URL and title only when you open the extension popup.
- **`webRequest`**: Inspects `Location` redirect headers and peer IP addresses strictly for LinkResurrector's own extension-initiated requests to enforce SSRF protection.
- **`nativeMessaging`**: Communicates with the optional local Node.js helper (`com.linkresurrector.native`) on your machine when installed.
- **`http://*/*` & `https://*/*`**: Allows the extension to check reachability and follow redirects for arbitrary public websites you choose to save or investigate.

---

## 4. Data Sharing & Limited Use
- We do **not** sell, rent, or trade your data.
- We do **not** use your browsing or bookmark data for advertising, profiling, or creditworthiness.
- Data is never transferred outside your device except for the direct URL/API lookups described in Section 2.

---

## 5. Deleting Your Data
You can delete individual links from the Dashboard at any time, or remove all locally stored vault data by uninstalling the extension or clearing extension storage in Chrome/Brave.

---

## 6. Contact
For privacy questions or security reports, please open an issue on the [LinkResurrector GitHub repository](https://github.com/Swastik-Mazumdar/LinkResurrector).
