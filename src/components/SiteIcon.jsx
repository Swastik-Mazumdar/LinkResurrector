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
 * Renders a website's favicon using Google's favicon service for public domains,
 * gracefully falling back to a clean initial letter badge.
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

  const boxSize = size === 'sm' ? 'h-6 w-6 rounded-md text-[10px]' : 'h-8 w-8 rounded-lg text-xs';
  const imgSize = size === 'sm' ? 'h-4 w-4' : 'h-4 w-4';

  return (
    <span
      className={`flex shrink-0 items-center justify-center border border-white/10 bg-obsidian font-semibold text-crimson overflow-hidden ${boxSize} ${className}`}
    >
      {!failed && faviconUrl ? (
        <img
          src={faviconUrl}
          alt=""
          loading="lazy"
          className={`${imgSize} object-contain rounded-xs`}
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{cleanChar}</span>
      )}
    </span>
  );
}
