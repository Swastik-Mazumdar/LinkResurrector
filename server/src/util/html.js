/**
 * Safe HTML metadata extraction (Phase 5).
 *
 * The engine never executes retrieved JavaScript and never interprets HTML
 * structurally. Everything is extracted with strict regexes over the raw
 * text and aggressively sanitized (tags stripped, entities decoded,
 * lengths clamped) before use.
 */

const MIGRATION_PATTERNS = [
  /we (?:have|has|had) moved/i,
  /moved to (?:our |a )?new (?:domain|address|home|website|site|url)/i,
  /new (?:official )?(?:website|domain|address|url|home)/i,
  /find us at/i,
  /(?:is |are now |can now be found )?(?:now )?(?:at|available at) (?:our |the )?new/i,
  /(?:previous|old) (?:domain|site|address|website) (?:is |has )?(?:no longer active|retired)/i,
  /has (?:permanently )?moved/i,
  /is now (?:at|located at)/i,
  /please update your (?:bookmarks|links|records)/i,
  /redirecting (?:you )?to/i,
  /you (?:will be|are being) redirected/i,
  /visit(?:ing)? us (?:at|on) our new/i,
  /rebrand(?:ed|ing)? (?:to|as)/i,
  /(?:is|are|has been) rebranded/i,
  /migrat(?:ed|ing)? to/i,
  /switch(?:ed)? to/i,
  /official (?:mirror|backup|successor|alternative|domain)/i,
  /(?:watch|stream|read|visit) (?:on|at) (?:our new )?/i,
];

const AD_AND_SEIZURE_HOSTS = new Set([
  // Ad/analytics infra
  'doubleclick.net', 'googlesyndication.com', 'google-analytics.com',
  'googletagmanager.com',
  // Vocabulary/namespace hosts (RDFa prefixes, JSON-LD contexts, og: meta, CMS/font schemas).
  // Pages embed `https://ogp.me/ns#` and `https://schema.org/...` markers in
  // nearly every document; they are protocol identifiers, never successors.
  'ogp.me', 'schema.org', 'w3.org', 'purl.org', 'xmlns.com',
  'data-vocabulary.org', 'microformats.org', 'dublincore.org', 'rdfs.org',
  'json-ld.org', 'vocab.org', 'opengraphprotocol.org', 'ampproject.org',
  'gmpg.org', 'yoast.com', 'api.w.org', 'w.org', 's.w.org', 'wordpress.org',
  'fonts.googleapis.com', 'fonts.gstatic.com', 'gravatar.com',
  'cdnjs.cloudflare.com', 'unpkg.com', 'jsdelivr.net', 'bootstrapcdn.com', 'fontawesome.com',
  // Domain seizure and anti-piracy landing portals (not successors)
  'alliance4creativity.com', 'ace-alliance.org', 'mpa-i.org', 'brein.nl',
  'fbi.gov', 'ice.gov', 'justice.gov', 'europol.europa.eu', 'cityoflondon.police.uk',
]);

const INFRA_HOSTS = new Set([
  ...AD_AND_SEIZURE_HOSTS,
  // Social platform share/profile links extracted from body HTML are never random site successors.
  'facebook.com', 'twitter.com', 'x.com',
  'instagram.com', 'youtube.com', 'linkedin.com', 'tiktok.com',
  'pinterest.com', 'reddit.com', 'whatsapp.com', 't.me',
]);

const ENTITY_MAP = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };

function decodeEntities(text) {
  return String(text ?? '').replace(
    /&(?:amp|lt|gt|quot|#39|apos|nbsp);/g,
    (entity) => ENTITY_MAP[entity] ?? entity
  );
}

function stripAngleTags(str) {
  let out = '';
  let pos = 0;
  let cachedGt = -2;
  while (pos < str.length) {
    const lt = str.indexOf('<', pos);
    if (lt === -1) {
      out += str.slice(pos);
      break;
    }
    out += str.slice(pos, lt);
    if (cachedGt !== -1 && cachedGt < lt + 1) {
      cachedGt = str.indexOf('>', lt + 1);
    }
    const gt = cachedGt;
    if (gt === -1) {
      out += ' ' + str.slice(lt + 1);
      break;
    }
    const nextLt = str.indexOf('<', lt + 1);
    if (nextLt !== -1 && nextLt < gt) {
      // Unclosed '<' before next '<': emit space and advance to nextLt in O(1) (reuse cachedGt)
      out += ' ' + str.slice(lt + 1, nextLt);
      pos = nextLt;
    } else {
      out += ' ';
      pos = gt + 1;
    }
  }
  return out;
}

/** Strips tags, decodes entities, removes remaining angle brackets, clamps length. */
export function sanitizeText(raw, max = 300) {
  return stripAngleTags(decodeEntities(String(raw ?? '')))
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function findTags(html, tagName) {
  const lower = html.toLowerCase();
  const open = `<${tagName}`;
  const tags = [];
  let pos = 0;
  let cachedGt = -2;
  while (pos < html.length) {
    const start = lower.indexOf(open, pos);
    if (start === -1) break;
    const after = lower[start + open.length];
    if (after && !/[\s>]/.test(after)) {
      pos = start + open.length;
      continue;
    }
    if (cachedGt !== -1 && cachedGt < start + open.length) {
      cachedGt = lower.indexOf('>', start + open.length);
    }
    const gt = cachedGt;
    if (gt === -1) break;
    const nextLt = lower.indexOf('<', start + open.length);
    if (nextLt !== -1 && nextLt < gt) {
      pos = nextLt;
      continue;
    }
    if (gt - start <= 2048) {
      tags.push(html.slice(start, gt + 1));
    }
    pos = gt + 1;
  }
  return tags;
}

function metaContent(html, attributePattern) {
  const attrRe = new RegExp(attributePattern, 'i');
  for (const tag of findTags(html, 'meta')) {
    if (!attrRe.test(tag)) continue;
    const content = tag.match(/content\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (content) return sanitizeText(content[2] ?? content[3] ?? content[4] ?? '', 500);
  }
  return '';
}

function stripTagBlock(html, tagName) {
  const lower = html.toLowerCase();
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let out = '';
  let pos = 0;
  let noMoreClose = false;
  while (pos < html.length) {
    const start = lower.indexOf(openToken, pos);
    if (start === -1) {
      out += html.slice(pos);
      break;
    }
    const nextChar = lower[start + openToken.length];
    if (nextChar && nextChar !== '>' && !/\s/.test(nextChar)) {
      out += html.slice(pos, start + openToken.length);
      pos = start + openToken.length;
      continue;
    }
    out += html.slice(pos, start) + ' ';
    const end = noMoreClose ? -1 : lower.indexOf(closeToken, start + openToken.length);
    if (end === -1) {
      noMoreClose = true;
      const gt = lower.indexOf('>', start + openToken.length);
      pos = gt === -1 ? html.length : gt + 1;
    } else {
      pos = end + closeToken.length;
    }
  }
  return out;
}

/**
 * Extracts identity, redirect hints and candidate successor URLs from a
 * (historical or live) HTML document.
 *
 * @param {string} html raw HTML text
 * @param {string} baseUrl absolute URL of the document
 * @returns {object} see extractIdentity
 */
export function extractIdentity(html, baseUrl) {
  const safeHtml = String(html ?? '').slice(0, 512 * 1024); // defensive cap

  const rawTitle = sanitizeText(
    safeHtml.match(/<title(?:\s[^<>]{0,500})?>([\s\S]{0,500}?)<\/title>/i)?.[1] ?? '',
    200
  );
  const title = rawTitle || metaContent(safeHtml, 'property\\s*=\\s*["\']?og:title');
  const description = metaContent(safeHtml, 'name\\s*=\\s*["\']?description');
  const canonical = extractLinkHref(safeHtml, 'canonical', baseUrl);
  const ogUrl = metaContent(safeHtml, 'property\\s*=\\s*["\']?og:url');
  const metaRefresh = extractMetaRefresh(safeHtml, baseUrl);
  const jsRedirect = extractJsRedirect(safeHtml, baseUrl);

  // Absolute http(s) URLs in the document, host-classified. Asset URLs found
  // in image/script attributes are filtered out later by extension, so a
  // plain-text URL in the body still counts as weak evidence.
  const externalLinks = [];
  const seenHosts = new Set();
  const urlPattern = /https?:\/\/[a-z0-9-._~%]+[a-z0-9-._~%/:?#[\]@!$&'()*+,;=]*/gi;
  const baseHost = safeHost(baseUrl);
  for (const match of safeHtml.matchAll(urlPattern)) {
    let candidate;
    try {
      candidate = new URL(match[0].replace(/[.,;:)>'"]+$/, ''));
    } catch {
      continue;
    }
    if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:') continue;
    if (!candidate.hostname) continue;
    if (seenHosts.has(candidate.hostname)) continue;
    seenHosts.add(candidate.hostname);
    if (candidate.hostname === baseHost) continue;
    externalLinks.push({
      url: `${candidate.protocol}//${candidate.hostname}${candidate.pathname}`,
      host: candidate.hostname,
    });
  }

  // Migration announcements: phrase match → URLs found near the phrase.
  const announcements = [];
  for (const pattern of MIGRATION_PATTERNS) {
    const match = safeHtml.match(pattern);
    if (!match) continue;
    const index = match.index ?? 0;
    const window = safeHtml.slice(Math.max(0, index - 200), index + 400);
    const urls = [];
    for (const urlMatch of window.matchAll(urlPattern)) {
      try {
        const candidate = new URL(urlMatch[0].replace(/[.,;:)>'"]+$/, ''));
        if (
          (candidate.protocol === 'http:' || candidate.protocol === 'https:') &&
          candidate.hostname &&
          candidate.hostname !== baseHost
        ) {
          urls.push(`${candidate.protocol}//${candidate.hostname}${candidate.pathname}`);
        }
      } catch {
        continue;
      }
    }
    announcements.push({ text: sanitizeText(window, 400), urls, phrase: match[0] });
  }

  const visibleText = sanitizeText(
    stripAngleTags(stripTagBlock(stripTagBlock(safeHtml, 'script'), 'style')),
    4000
  );

  return { title, description, canonical, ogUrl, metaRefresh, jsRedirect, externalLinks, announcements, visibleText };
}

function extractJsRedirect(html, baseUrl) {
  const pattern = /(?:window\.|document\.|top\.|self\.)?location(?:\.(?:href|replace|assign))?\s*(?:=\s*|\(\s*)['"`](https?:(?:\\\/|\/){2}[^'"`\s>]+)['"`]/i;
  const match = html.match(pattern);
  if (!match) return '';
  try {
    return new URL(match[1].replace(/\\\//g, '/'), baseUrl).href;
  } catch {
    return '';
  }
}

function extractLinkHref(html, rel, baseUrl) {
  const relRe = new RegExp(`rel\\s*=\\s*["']?${rel}["']?(?=[\\s>])`, 'i');
  for (const tag of findTags(html, 'link')) {
    if (!relRe.test(tag)) continue;
    const href = tag.match(/href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!href) continue;
    try {
      return new URL(href[2] ?? href[3] ?? href[4] ?? '', baseUrl).href;
    } catch {
      return '';
    }
  }
  return '';
}

function extractMetaRefresh(html, baseUrl) {
  for (const tag of findTags(html, 'meta')) {
    if (!/http-equiv\s*=\s*["']?refresh["']?(?=[\s>])/i.test(tag)) continue;
    const content = tag.match(/content\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const value = content ? (content[2] ?? content[3] ?? content[4] ?? '') : '';
    const urlMatch = value.match(/url\s*=\s*(\S+)/i);
    if (!urlMatch) continue;
    try {
      return new URL(urlMatch[1].replace(/['";]+$/, ''), baseUrl).href;
    } catch {
      return '';
    }
  }
  return '';
}

function safeHost(urlLike) {
  try {
    return new URL(urlLike).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** Hosts that must never become successor candidates (ad/analytics/social footer infra). */
export function isInfraHost(host) {
  const value = String(host ?? '').toLowerCase();
  if (!value) return false;
  if (INFRA_HOSTS.has(value)) return true;
  for (const blocked of INFRA_HOSTS) {
    if (value.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Ad-network, schema, and domain-seizure hosts — unsafe even as explicit redirect targets. */
export function isAdOrSeizureHost(host) {
  const value = String(host ?? '').toLowerCase();
  if (!value) return false;
  if (AD_AND_SEIZURE_HOSTS.has(value)) return true;
  for (const blocked of AD_AND_SEIZURE_HOSTS) {
    if (value.endsWith(`.${blocked}`)) return true;
  }
  return false;
}
