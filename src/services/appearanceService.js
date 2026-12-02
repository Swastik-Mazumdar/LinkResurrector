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

import { getSettings, updateSettings } from './linkService.js';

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

/** Captures a high-resolution snapshot suitable for instant paint and the Popup menu. */
export async function captureMediaSnapshot(blob, kind) {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
    return '';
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
      return encodeCrispSnapshot(canvas);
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
    return encodeCrispSnapshot(canvas);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function saveWallpaperFile(file) {
  const { kind, mimeType } = await validateWallpaperFile(file);
  const snapshotDataUrl = await captureMediaSnapshot(file, kind);
  await putBlobInDb(file);

  const wallpaper = {
    kind,
    mimeType,
    fileName: String(file.name || 'wallpaper').replace(/[\x00-\x1f<>]/g, '').slice(0, 120),
    snapshotDataUrl,
    updatedAt: Date.now(),
  };
  await updateSettings({ wallpaper });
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
      updatedAt: Date.now(),
    },
  });
  return next.wallpaper;
}

export async function loadWallpaperMedia() {
  const settings = await getSettings();
  const meta = settings.wallpaper || { kind: 'none' };
  if (meta.kind === 'none') return { ...meta, mediaUrl: '' };

  try {
    const blob = await getBlobFromDb();
    if (blob && typeof URL?.createObjectURL === 'function') {
      return { ...meta, mediaUrl: URL.createObjectURL(blob), isObjectUrl: true };
    }
  } catch {
    // Fallback cleanly to stored snapshot
  }

  return {
    ...meta,
    mediaUrl: meta.snapshotDataUrl || '',
    isObjectUrl: false,
  };
}

export async function setTheme(theme) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  applyThemeToDocument(normalized);
  return updateSettings({ theme: normalized });
}

export function applyThemeToDocument(theme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const normalized = theme === 'light' ? 'light' : 'dark';
  root.dataset.theme = normalized;
  root.classList.toggle('theme-light', normalized === 'light');
  root.classList.toggle('theme-dark', normalized !== 'light');
}
