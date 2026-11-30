/**
 * Automatic Link Categorizer.
 *
 * Deterministically classifies bookmarks into categories (Learning, Work,
 * Entertainment, Development, News, Shopping, Finance, Social, Personal)
 * from URL domain, path, title, and description.
 */

export function sanitizeCategoryLabel(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[\x00-\x1f\x7f<>`"'\\{}()[\];]/g, '')
    .trim()
    .slice(0, 28);
  if (!cleaned || /https?:|javascript:|script|onerror|onload/i.test(cleaned)) return null;
  const words = cleaned.split(/\s+/).filter((w) => /^[A-Za-z0-9&/-]+$/.test(w)).slice(0, 3);
  if (words.length === 0) return null;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

const DOMAIN_RULES = [
  // Learning & Education & Reference
  { category: 'Learning', pattern: /(coursera|udemy|edx|khanacademy|udacity|pluralsight|skillshare|brilliant|duolingo|codecademy|freecodecamp|w3schools|geeksforgeeks|arxiv|scholar\.google|wikipedia|wikibooks|mit\.edu|stanford\.edu|harvard\.edu|ox\.ac\.uk|medium\.com\/towards|tutorialspoint|leetcode|hackerrank|kaggle|mdn|developer\.mozilla)/i },
  // Development & Engineering (maps cleanly to Work or Development)
  { category: 'Development', pattern: /(github\.com|gitlab\.com|bitbucket\.org|stackoverflow\.com|stackexchange\.com|npmjs\.com|pypi\.org|crates\.io|pkg\.go\.dev|hub\.docker\.com|vercel\.com|netlify\.com|cloudflare\.com|aws\.amazon\.com|console\.cloud\.google|learn\.microsoft\.com|codepen\.io|replit\.com|codesandbox\.io)/i },
  // Work & Productivity
  { category: 'Work', pattern: /(slack\.com|notion\.so|notion\.site|linear\.app|atlassian\.|jira|trello\.com|asana\.com|monday\.com|figma\.com|miro\.com|docs\.google\.com|drive\.google\.com|sheets\.google\.com|slides\.google\.com|mail\.google\.com|outlook\.|teams\.microsoft|zoom\.us|meet\.google|calendar\.google|airtable\.com|dropbox\.com|box\.com|linkedin\.com)/i },
  // Entertainment & Media & Streaming
  { category: 'Entertainment', pattern: /(netflix\.com|twitch\.tv|spotify\.com|soundcloud\.com|hulu\.com|disneyplus|primevideo|crunchyroll|hianime|aniwatch|zoro\.to|9anime|imdb\.com|rottentomatoes|steampowered|store\.epicgames|ign\.com|gamespot|boardgamegeek|9gag|imgur|pinterest|tiktok\.com|instagram\.com|vimeo\.com)/i },
  // News & Reading
  { category: 'News', pattern: /(nytimes\.com|bbc\.com|bbc\.co\.uk|reuters\.com|apnews\.com|theguardian\.com|washingtonpost\.com|wsj\.com|bloomberg\.com|techcrunch\.com|theverge\.com|arstechnica\.com|wired\.com|news\.ycombinator\.com|slashdot\.org|substack\.com|cnn\.com)/i },
  // Shopping
  { category: 'Shopping', pattern: /(amazon\.|ebay\.com|etsy\.com|aliexpress\.com|walmart\.com|target\.com|bestbuy\.com|flipkart\.com|shopify\.com|ikea\.com)/i },
  // Finance
  { category: 'Finance', pattern: /(paypal\.com|stripe\.com|coinbase\.com|binance\.com|robinhood\.com|fidelity\.com|vanguard\.com|schwab\.com|chase\.com|bankofamerica|yahoo\.com\/finance|investing\.com|tradingview\.com)/i },
  // Social & Communities
  { category: 'Social', pattern: /(reddit\.com|x\.com|twitter\.com|mastodon\.|bsky\.app|threads\.net|discord\.com|facebook\.com)/i },
];

const KEYWORD_RULES = [
  { category: 'Learning', pattern: /\b(course|tutorial|learn|guide|syllabus|lecture|study|textbook|documentation|docs|handbook|cheat\s?sheet|bootcamp|lesson|academy|university|research\s+paper)\b/i },
  { category: 'Work', pattern: /\b(dashboard|invoice|sprint|roadmap|meeting|workspace|crm|analytics|project\s+plan|kanban|resume|portfolio|client)\b/i },
  { category: 'Entertainment', pattern: /\b(watch\s+online|stream|anime|movie|episode|season|music|playlist|podcast|gaming|trailer|comics|manga)\b/i },
  { category: 'Shopping', pattern: /\b(buy\s+now|checkout|cart|store|shop|discount|coupon|deals|price)\b/i },
  { category: 'Finance', pattern: /\b(stock|crypto|budget|tax|banking|invest|portfolio\s+tracker|dividend|mortgage)\b/i },
  { category: 'News', pattern: /\b(breaking\s+news|headline|editorial|newsletter|daily\s+brief|report)\b/i },
  { category: 'Personal', pattern: /\b(recipe|travel|fitness|workout|journal|diary|hobby|family|health|wellness)\b/i },
];

export function heuristicCategorize({ url = '', title = '', description = '' } = {}) {
  let host = '';
  let pathStr = '';
  try {
    const u = new URL(url);
    host = u.hostname.toLowerCase();
    pathStr = u.pathname.toLowerCase();
  } catch {
    host = String(url).toLowerCase();
  }

  const text = `${title} ${description}`;

  // YouTube can be Learning or Entertainment depending on title
  if (/(youtube\.com|youtu\.be)/i.test(host)) {
    if (/\b(lecture|course|tutorial|explained|programming|math|physics|history|documentary|how\s+to|lesson|study)\b/i.test(text)) {
      return 'Learning';
    }
    return 'Entertainment';
  }

  for (const rule of DOMAIN_RULES) {
    if (rule.pattern.test(`${host}${pathStr}`)) {
      return rule.category;
    }
  }

  // Fallback URL path heuristics (e.g. /docs/, /wiki/, /blog/)
  if (/\/(docs|documentation|wiki|learn|courses?|tutorials?)\b/i.test(pathStr)) {
    return 'Learning';
  }

  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(text)) {
      return rule.category;
    }
  }

  return 'Personal';
}

/**
 * Automatically determines the best category for a URL using on-device heuristics.
 */
export async function autoCategorizeLink({
  url,
  title = '',
  description = '',
} = {}) {
  return { category: heuristicCategorize({ url, title, description }), method: 'heuristic' };
}
