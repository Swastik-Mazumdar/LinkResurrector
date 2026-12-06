/**
 * Appearance Service: Theme (Dark / Light) + Media Wallpaper (Image / Live Video)
 * with automatic Snapshot Capture for the Extension Popup.
 *
 * Security invariants:
 *   - Strictly rejects SVG (`image/svg+xml`), HTML, and script uploads to block stored XSS.
 *   - Validates both MIME type and binary file magic bytes.
 *   - Enforces file size limits (images <= 12MB, videos <= 35MB).
 *   - Heavy Blobs live in origin-shared IndexedDB (`lr_appearance_media`); lightweight
 *     snapshots & theme metadata live in `chrome.storage.local` via `linkService`.
 */

import { getSettings, normalizeThemeId, updateSettings } from './linkService.js';

export const PREDEFINED_THEMES = [
  {
    id: 'dark',
    name: 'Obsidian',
    mode: 'dark',
    bgRgb: '11 12 14',
    surfaceRgb: '16 18 22',
    elevatedRgb: '23 26 32',
    accentRgb: '94 139 255',
    accentDeepRgb: '74 118 232',
    textRgb: '238 240 243',
    swatches: ['#0b0c0e', '#101216', '#5e8bff'],
  },
  {
    id: 'light',
    name: 'Daylight',
    mode: 'light',
    bgRgb: '250 250 251',
    surfaceRgb: '255 255 255',
    elevatedRgb: '243 244 246',
    accentRgb: '37 99 235',
    accentDeepRgb: '29 78 216',
    textRgb: '17 19 24',
    swatches: ['#fafafb', '#ffffff', '#2563eb'],
  },
  {
    id: 'midnight-indigo',
    name: 'Midnight Indigo',
    mode: 'dark',
    bgRgb: '10 13 24',
    surfaceRgb: '16 20 36',
    elevatedRgb: '24 30 52',
    accentRgb: '129 140 248',
    accentDeepRgb: '99 102 241',
    textRgb: '238 242 255',
    swatches: ['#0a0d18', '#101424', '#818cf8'],
  },
  {
    id: 'emerald-forest',
    name: 'Emerald Forest',
    mode: 'dark',
    bgRgb: '8 17 14',
    surfaceRgb: '12 25 20',
    elevatedRgb: '18 37 30',
    accentRgb: '52 211 153',
    accentDeepRgb: '16 185 129',
    textRgb: '236 253 245',
    swatches: ['#08110e', '#0c1914', '#34d399'],
  },
  {
    id: 'crimson-ember',
    name: 'Crimson Ember',
    mode: 'dark',
    bgRgb: '18 11 13',
    surfaceRgb: '27 16 19',
    elevatedRgb: '39 23 27',
    accentRgb: '251 113 133',
    accentDeepRgb: '244 63 94',
    textRgb: '255 241 242',
    swatches: ['#120b0d', '#1b1013', '#fb7185'],
  },
  {
    id: 'amber-dusk',
    name: 'Amber Dusk',
    mode: 'dark',
    bgRgb: '18 15 10',
    surfaceRgb: '27 22 15',
    elevatedRgb: '38 31 21',
    accentRgb: '245 158 11',
    accentDeepRgb: '217 119 6',
    textRgb: '255 251 235',
    swatches: ['#120f0a', '#1b160f', '#f59e0b'],
  },
  {
    id: 'nordic-frost',
    name: 'Nordic Frost',
    mode: 'light',
    bgRgb: '241 245 249',
    surfaceRgb: '255 255 255',
    elevatedRgb: '226 232 240',
    accentRgb: '2 132 199',
    accentDeepRgb: '3 105 161',
    textRgb: '15 23 42',
    swatches: ['#f1f5f9', '#ffffff', '#0284c7'],
  },
  {
    id: 'warm-sand',
    name: 'Warm Sand',
    mode: 'light',
    bgRgb: '250 246 240',
    surfaceRgb: '255 253 249',
    elevatedRgb: '243 236 226',
    accentRgb: '217 119 6',
    accentDeepRgb: '180 83 9',
    textRgb: '28 25 23',
    swatches: ['#faf6f0', '#fffdf9', '#d97706'],
  },
];

export function getThemeDefinition(themeId) {
  const normalized = normalizeThemeId(themeId);
  return PREDEFINED_THEMES.find((t) => t.id === normalized) || PREDEFINED_THEMES[0];
}

export const ALLOWED_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export const ALLOWED_VIDEO_MIME = new Set([
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
]);

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 35 * 1024 * 1024;

const DB_NAME = 'lr_appearance_media';
const STORE_NAME = 'wallpapers';
const ACTIVE_KEY = 'active_wallpaper';

let memoryMediaBlob = null;

function openMediaDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return resolve(null);
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open media storage.'));
  });
}

async function putBlobInDb(blob) {
  const db = await openMediaDb();
  if (!db) {
    memoryMediaBlob = blob;
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, ACTIVE_KEY);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error('Could not save wallpaper media.')); };
  });
}

async function getBlobFromDb() {
  const db = await openMediaDb();
  if (!db) return memoryMediaBlob;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(ACTIVE_KEY);
    req.onsuccess = () => { db.close(); resolve(req.result || null); };
    req.onerror = () => { db.close(); reject(req.error || new Error('Could not read wallpaper media.')); };
  });
}

async function deleteBlobFromDb() {
  memoryMediaBlob = null;
  const db = await openMediaDb();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(ACTIVE_KEY);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error('Could not clear wallpaper media.')); };
  });
}

/** Validates file MIME type, size, extension, and binary magic header against XSS/abuse. */
export async function validateWallpaperFile(file) {
  if (!file || typeof file !== 'object') {
    throw new Error('No file selected.');
  }

  const name = String(file.name || '').toLowerCase();
  const mime = String(file.type || '').toLowerCase();

  if (mime === 'image/svg+xml' || name.endsWith('.svg') || name.endsWith('.svgz') || name.endsWith('.html') || name.endsWith('.htm')) {
    throw new Error('SVG and HTML files are blocked for security. Please upload a raster image or video.');
  }

  const isImage = ALLOWED_IMAGE_MIME.has(mime);
  const isVideo = ALLOWED_VIDEO_MIME.has(mime);
  if (!isImage && !isVideo) {
    throw new Error('Unsupported format. Allowed: PNG, JPG, WebP, GIF, AVIF, MP4, WebM, MOV, OGG.');
  }

  const size = Number(file.size || 0);
  if (size <= 0) throw new Error('Uploaded file is empty.');
  if (isImage && size > MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds maximum 12 MB limit.');
  }
  if (isVideo && size > MAX_VIDEO_BYTES) {
    throw new Error('Video exceeds maximum 35 MB limit.');
  }

  // Verify leading magic bytes if Blob.slice/arrayBuffer is available
  if (typeof file.slice === 'function') {
    const headBuf = await file.slice(0, 16).arrayBuffer();
    const bytes = new Uint8Array(headBuf);
    if (!matchesMediaMagic(bytes, isImage ? 'image' : 'video', mime)) {
      throw new Error('File contents do not match an approved image or video header.');
    }
  }

  return { kind: isVideo ? 'video' : 'image', mimeType: mime };
}

export function matchesMediaMagic(bytes, kind, mime = '') {
  if (!bytes || bytes.length < 4) return false;
  // Reject leading `<` (`<svg`, `<!DOCTYPE`, `<html`, `<script`)
  const textHead = String.fromCharCode(...bytes.slice(0, 12)).trimStart().toLowerCase();
  if (textHead.startsWith('<')) return false;

  if (kind === 'image') {
    if (mime === 'image/png') {
      return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    }
    if (mime === 'image/jpeg') {
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (mime === 'image/gif') {
      return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
    }
    if (mime === 'image/webp') {
      return bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
    }
    if (mime === 'image/avif') {
      return bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
    }
    return false;
  }

  // Video formats
  if (mime === 'video/mp4' || mime === 'video/quicktime') {
    return bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  }
  if (mime === 'video/webm') {
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
  if (mime === 'video/ogg') {
    return bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53;
  }
  return false;
}

function encodeCrispSnapshot(canvas) {
  // Prefer high-efficiency WebP when supported, falling back to high-quality JPEG
  const webp = canvas.toDataURL('image/webp', 0.94);
  if (webp.startsWith('data:image/webp') && webp.length <= 2_400_000) {
    return webp;
  }
  const jpegHigh = canvas.toDataURL('image/jpeg', 0.93);
  if (jpegHigh.length <= 2_400_000) {
    return jpegHigh;
  }
  return canvas.toDataURL('image/jpeg', 0.86);
}

/**
 * Computes perceived relative luminance [0..1] from a canvas using ITU-R BT.709 weights.
 */
export function computeCanvasLuminance(canvas) {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const w = Math.max(1, Math.min(canvas.width, 96));
    const h = Math.max(1, Math.min(canvas.height, 96));
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = w;
    sampleCanvas.height = h;
    const sctx = sampleCanvas.getContext('2d');
    sctx.drawImage(canvas, 0, 0, w, h);
    const data = sctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    let topSum = 0;
    const halfRows = Math.max(1, Math.floor(h / 2));
    const pixels = w * h;
    const topPixels = w * halfRows;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const lum = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        sum += lum;
        if (y < halfRows) topSum += lum;
      }
    }
    const avg = sum / Math.max(1, pixels);
    const topAvg = topSum / Math.max(1, topPixels);
    const effective = Math.max(avg, topAvg * 0.92);
    return Math.round(Math.min(1, Math.max(0, effective)) * 1000) / 1000;
  } catch {
    return null;
  }
}

export async function computeSnapshotLuminance(dataUrl) {
  if (!dataUrl || typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = dataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.min(img.naturalWidth || 64, 96));
    canvas.height = Math.max(1, Math.min(img.naturalHeight || 64, 96));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return computeCanvasLuminance(canvas);
  } catch {
    return null;
  }
}

/**
 * Computes dynamic wallpaper dim scrim & clear-surface contrast tokens from
 * wallpaper luminance [0..1] and the user's active theme mode ('dark' | 'light').
 * Keeps the user's chosen theme intact with clear translucent panels while
 * dimming bright wallpapers so all text remains crisp and readable.
 */
export function computeAdaptiveWallpaperTokens(luminance, themeMode = 'dark') {
  if (typeof luminance !== 'number' || !Number.isFinite(luminance)) {
    return null;
  }
  const lum = Math.min(1, Math.max(0, luminance));
  const isLightTheme = themeMode === 'light';

  if (!isLightTheme) {
    // Dark theme: dynamically dim the wallpaper more as it gets lighter (0.34 -> 0.70)
    const dimOpacity = 0.34 + 0.36 * lum;
    return {
      isLightWallpaper: lum >= 0.26,
      luminance: lum,
      dimOverlay: `rgba(6, 7, 10, ${dimOpacity.toFixed(2)})`,
      textColor: '#f4f6fa',
      mutedColor: 'rgba(226, 232, 240, 0.84)',
      placeholderColor: 'rgba(203, 213, 225, 0.60)',
    };
  }

  // Light theme: soft bright scrim so dark theme text stays sharp over dark wallpapers
  const dimOpacity = 0.42 + 0.28 * (1 - lum);
  return {
    isLightWallpaper: lum >= 0.26,
    luminance: lum,
    dimOverlay: `rgba(248, 250, 252, ${dimOpacity.toFixed(2)})`,
    textColor: '#0f172a',
    mutedColor: 'rgba(30, 41, 59, 0.82)',
    placeholderColor: 'rgba(51, 65, 85, 0.68)',
  };
}

/** Captures a high-resolution snapshot suitable for instant paint and the Popup menu. */
export async function captureMediaSnapshot(blob, kind) {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
    return { snapshotDataUrl: '', luminance: null };
  }

  const objectUrl = URL.createObjectURL(blob);
  const MAX_WIDTH = 1920;

  try {
    if (kind === 'image') {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode uploaded image.'));
        el.src = objectUrl;
      });
      const scale = img.naturalWidth > MAX_WIDTH ? MAX_WIDTH / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);
      return {
        snapshotDataUrl: encodeCrispSnapshot(canvas),
        luminance: computeCanvasLuminance(canvas),
      };
    }

    // Video live-wallpaper snapshot: load metadata/frame, seek cleanly, and capture canvas frame
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out reading video frame.')), 8000);
      video.onloadeddata = () => {
        clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('Unsupported video codec or corrupted video file.'));
      };
      video.src = objectUrl;
    });

    if (Number.isFinite(video.duration) && video.duration > 0.3) {
      await new Promise((resolve) => {
        const done = () => resolve();
        const t = setTimeout(done, 1500);
        video.onseeked = () => { clearTimeout(t); done(); };
        video.currentTime = Math.min(0.6, video.duration * 0.2);
      });
    }

    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const scale = vw > MAX_WIDTH ? MAX_WIDTH / vw : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vw * scale));
    canvas.height = Math.max(1, Math.round(vh * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return {
      snapshotDataUrl: encodeCrispSnapshot(canvas),
      luminance: computeCanvasLuminance(canvas),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function saveWallpaperFile(file) {
  const { kind, mimeType } = await validateWallpaperFile(file);
  const captured = await captureMediaSnapshot(file, kind);
  const snapshotDataUrl = typeof captured === 'string' ? captured : (captured?.snapshotDataUrl || '');
  const luminance = typeof captured === 'object' ? captured?.luminance ?? null : null;
  await putBlobInDb(file);

  const wallpaper = {
    kind,
    mimeType,
    fileName: String(file.name || 'wallpaper').replace(/[\x00-\x1f<>]/g, '').slice(0, 120),
    snapshotDataUrl,
    luminance,
    updatedAt: Date.now(),
  };
  await updateSettings({ wallpaper });
  applyWallpaperContrastToDocument(wallpaper);
  return wallpaper;
}

export async function clearWallpaper() {
  await deleteBlobFromDb();
  const next = await updateSettings({
    wallpaper: {
      kind: 'none',
      mimeType: '',
      fileName: '',
      snapshotDataUrl: '',
      luminance: null,
      updatedAt: Date.now(),
    },
  });
  applyWallpaperContrastToDocument(next.wallpaper);
  return next.wallpaper;
}

export async function loadWallpaperMedia() {
  const settings = await getSettings();
  const meta = settings.wallpaper || { kind: 'none' };
  if (meta.kind === 'none') {
    applyWallpaperContrastToDocument(meta);
    return { ...meta, mediaUrl: '' };
  }

  let luminance = null;
  if (meta.snapshotDataUrl) {
    luminance = await computeSnapshotLuminance(meta.snapshotDataUrl);
  }
  if (luminance === null && typeof meta.luminance === 'number') {
    luminance = meta.luminance;
  }
  const enrichedMeta = { ...meta, luminance };
  applyWallpaperContrastToDocument(enrichedMeta, settings.theme);

  try {
    const blob = await getBlobFromDb();
    if (blob && typeof URL?.createObjectURL === 'function') {
      return { ...enrichedMeta, mediaUrl: URL.createObjectURL(blob), isObjectUrl: true };
    }
  } catch {
    // Fallback cleanly to stored snapshot
  }

  return {
    ...enrichedMeta,
    mediaUrl: meta.snapshotDataUrl || '',
    isObjectUrl: false,
  };
}

export function applyWallpaperContrastToDocument(wallpaper, themeId = null) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.remove('lr-wallpaper-light', 'lr-wallpaper-dark');
  if (!wallpaper || wallpaper.kind === 'none') {
    root.style.removeProperty('--lr-wallpaper-dim');
    root.style.removeProperty('--lr-input-text');
    root.style.removeProperty('--lr-input-muted');
    root.style.removeProperty('--lr-input-placeholder');
    return;
  }

  const activeTheme = themeId ? getThemeDefinition(themeId) : getThemeDefinition(root.dataset.theme || 'dark');
  const tokens = computeAdaptiveWallpaperTokens(wallpaper.luminance ?? 0.5, activeTheme.mode);
  if (!tokens) return;

  root.style.setProperty('--lr-wallpaper-dim', tokens.dimOverlay);
  root.style.setProperty('--lr-input-text', tokens.textColor);
  root.style.setProperty('--lr-input-muted', tokens.mutedColor);
  root.style.setProperty('--lr-input-placeholder', tokens.placeholderColor);
}

export async function setTheme(theme) {
  const normalized = normalizeThemeId(theme);
  applyThemeToDocument(normalized);
  const updated = await updateSettings({ theme: normalized });
  if (updated?.wallpaper?.kind && updated.wallpaper.kind !== 'none') {
    applyWallpaperContrastToDocument(updated.wallpaper, normalized);
  }
  return updated;
}

export function applyThemeToDocument(theme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const def = getThemeDefinition(theme);
  root.dataset.theme = def.id;
  root.classList.toggle('theme-light', def.mode === 'light');
  root.classList.toggle('theme-dark', def.mode !== 'light');
  root.style.setProperty('--lr-bg-rgb', def.bgRgb);
  root.style.setProperty('--lr-surface-rgb', def.surfaceRgb);
  root.style.setProperty('--lr-elevated-rgb', def.elevatedRgb);
  root.style.setProperty('--lr-accent-rgb', def.accentRgb);
  root.style.setProperty('--lr-accent-deep-rgb', def.accentDeepRgb);
  root.style.setProperty('--lr-text-rgb', def.textRgb);
}
