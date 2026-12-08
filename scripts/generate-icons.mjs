/**
 * Generates LinkResurrector v1.3.0 extension icons (icon16.png, icon48.png, icon128.png)
 * from public/icons/logo-mark.svg using the installed SVG renderer when available,
 * with a pure-Node supersampled geometric fallback matching the split-bracket + bridge mark.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'icons');
const SVG_PATH = path.join(OUT_DIR, 'logo-mark.svg');
const SIZES = [16, 48, 128];

const RENDER_PY = path.join(
  process.env.HOME || '',
  '.gemini/config/skills/logo-design/scripts/render_png.py'
);

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function inRoundedRect(nx, ny, x0, y0, w, h, r) {
  const cx = Math.max(x0 + r, Math.min(x0 + w - r, nx));
  const cy = Math.max(y0 + r, Math.min(y0 + h - r, ny));
  const dx = nx - cx;
  const dy = ny - cy;
  return dx * dx + dy * dy <= r * r;
}

function renderFallback(size) {
  const ss = 4;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const nx = ((x + (sx + 0.5) / ss) / size) * 128;
          const ny = ((y + (sy + 0.5) / ss) / size) * 128;
          if (!inRoundedRect(nx, ny, 4, 4, 120, 120, 28)) continue;

          let pr = 12;
          let pg = 14;
          let pb = 18;

          const leftBracket =
            inRoundedRect(nx, ny, 24, 34, 10, 60, 5) ||
            inRoundedRect(nx, ny, 24, 34, 28, 10, 5) ||
            inRoundedRect(nx, ny, 24, 84, 28, 10, 5);
          const rightBracket =
            inRoundedRect(nx, ny, 94, 34, 10, 60, 5) ||
            inRoundedRect(nx, ny, 76, 34, 28, 10, 5) ||
            inRoundedRect(nx, ny, 76, 84, 28, 10, 5);
          const bridge = inRoundedRect(nx, ny, 44, 59, 40, 10, 5);

          if (leftBracket || rightBracket) {
            pr = 244;
            pg = 244;
            pb = 245;
          } else if (bridge) {
            pr = 56;
            pg = 189;
            pb = 248;
          }

          rSum += pr;
          gSum += pg;
          bSum += pb;
          aSum += 255;
        }
      }
      const n = ss * ss;
      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(rSum / n);
      rgba[idx + 1] = Math.round(gSum / n);
      rgba[idx + 2] = Math.round(bSum / n);
      rgba[idx + 3] = Math.round(aSum / n);
    }
  }
  return encodePNG(size, size, rgba);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

let renderedWithSvg = false;
if (fs.existsSync(SVG_PATH) && fs.existsSync(RENDER_PY)) {
  try {
    for (const size of SIZES) {
      const out = path.join(OUT_DIR, `icon${size}.png`);
      execFileSync('python3', [RENDER_PY, SVG_PATH, '--size', String(size), '--out', out], {
        stdio: 'pipe',
      });
      console.log(`Generated ${path.relative(ROOT, out)} from logo-mark.svg (${size}x${size})`);
    }
    renderedWithSvg = true;
  } catch {
    renderedWithSvg = false;
  }
}

if (!renderedWithSvg) {
  for (const size of SIZES) {
    const out = path.join(OUT_DIR, `icon${size}.png`);
    fs.writeFileSync(out, renderFallback(size));
    console.log(`Generated ${path.relative(ROOT, out)} (${size}x${size})`);
  }
}
