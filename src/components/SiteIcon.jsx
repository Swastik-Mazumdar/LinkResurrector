import { useState } from 'react';
import { domainOf } from '../lib/format.js';
import { normalizeWhitelistUrl } from '../services/linkService.js';

function isPublicHostname(host) {
  if (!host || host.length > 253) return false;
  if (host === 'localhost' || host.endsWith('.local')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return false;
  return /^[a-z0-9.-]+\.(?:[a-z]{2,}|xn--[a-z0-9]+)$/i.test(host);
}

/**
 * Clean unboxed favicon thumbnail with fallback initial badge for offline/non-public hosts.
 */
export default function SiteIcon({ url, title, className = '', size = 'md' }) {
  const [failed, setFailed] = useState(false);
  const safe = normalizeWhitelistUrl(url);
  const domain = safe ? domainOf(safe) : '';
  const faviconUrl = domain && isPublicHostname(domain)
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`
    : null;

  const cleanChar = (title || domain || 'W')
    .replace(/^[^a-zA-Z0-9]+/, '')
    .charAt(0)
    .toUpperCase() || 'W';

  const boxSize = size === 'sm' ? 'h-4 w-4 text-[9px]' : 'h-4.5 w-4.5 text-[10px]';

  if (!failed && faviconUrl) {
    return (
      <img
        src={faviconUrl}
        alt=""
        loading="lazy"
        className={`shrink-0 rounded-[3px] object-contain ${size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} ${className}`}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-[4px] bg-white/[0.06] font-mono font-semibold text-zinc-400 ${boxSize} ${className}`}
    >
      {cleanChar}
    </span>
  );
}
