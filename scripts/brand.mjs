// Makes the app icon and tray icon from assets/brand/logo.png.
// Run: node scripts/brand.mjs
import fs from 'node:fs';
import { PNG } from 'pngjs';

const src = PNG.sync.read(fs.readFileSync('assets/brand/logo.png'));
const px = (img, x, y) => { const i = (y * img.width + x) * 4; return img.data.slice(i, i + 4); };
const bg = px(src, 8, 8);

function crop(x0, y0, w, h) {
  const out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x0 + x, sy = y0 + y;
    const c = sx >= 0 && sy >= 0 && sx < src.width && sy < src.height ? px(src, sx, sy) : bg;
    c.copy ? c.copy(out.data, (y * w + x) * 4) : out.data.set(c, (y * w + x) * 4);
  }
  return out;
}

/** Rounded-square mask like a macOS icon, with a margin. */
function roundIcon(img, margin, r) {
  const { width: w, height: h } = img;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = Math.max(margin + r - x, 0, x - (w - margin - r - 1));
    const dy = Math.max(margin + r - y, 0, y - (h - margin - r - 1));
    const d = Math.hypot(dx, dy) - r;
    const inside = x >= margin && y >= margin && x < w - margin && y < h - margin;
    const a = !inside ? 0 : Math.max(0, Math.min(1, 0.5 - d));
    img.data[(y * w + x) * 4 + 3] = Math.round(img.data[(y * w + x) * 4 + 3] * a);
  }
  return img;
}

// The whole logo (illustration and name), centred in a square tile.
const S = 1180;
const icon = roundIcon(crop(775 - S / 2, 485 - S / 2, S, S), 40, 220);
fs.writeFileSync('assets/brand/icon.png', PNG.sync.write(icon));
// Just the cat's face for the menu bar.
fs.writeFileSync('assets/brand/tray.png', PNG.sync.write(crop(470, 265, 300, 280)));
console.log('wrote assets/brand/icon.png, assets/brand/tray.png');
