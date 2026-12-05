// Cuts individual pet poses out of an illustrated character sheet.
// Background is removed by flood-filling from the crop border, then the
// largest connected shapes are kept (drops sparkles, hearts, "zzz", labels).
import fs from 'node:fs';
import { PNG } from 'pngjs';

export function loadPng(file) {
  return PNG.sync.read(fs.readFileSync(file));
}

export function savePng(file, img) {
  fs.writeFileSync(file, PNG.sync.write(img));
}

const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

export function cutout(src, box, opts = {}) {
  const { threshold = 55, keepRatio = 0.04, pad = 2 } = opts;
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0, h = y1 - y0;
  const px = (x, y) => {
    const i = ((y0 + y) * src.width + (x0 + x)) * 4;
    return [src.data[i], src.data[i + 1], src.data[i + 2]];
  };
  // Background colour: median of the crop's border pixels.
  const border = [];
  for (let x = 0; x < w; x += 3) { border.push(px(x, 0), px(x, h - 1)); }
  for (let y = 0; y < h; y += 3) { border.push(px(0, y), px(w - 1, y)); }
  const med = [0, 1, 2].map((c) => border.map((p) => p[c]).sort((a, b) => a - b)[border.length >> 1]);
  const bg = opts.bg ?? med;
  const bgLight = (bg[0] + bg[1] + bg[2]) / 3 > 128;

  // Flood fill background from all border pixels.
  const isBg = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const k = y * w + x;
    if (isBg[k]) return;
    const c = px(x, y);
    const lum = (c[0] + c[1] + c[2]) / 3, sat = Math.max(...c) - Math.min(...c);
    const shadowLike = opts.shadow !== false && (bgLight ? lum > 165 && sat < 48 : lum < 120 && sat < 60);
    if (dist(c, bg) > threshold && !shadowLike) return;
    isBg[k] = 1; stack.push(k);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const k = stack.pop(); const x = k % w, y = (k / w) | 0;
    push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
  }

  // Connected components of the foreground.
  const label = new Int32Array(w * h).fill(-1);
  const sizes = [];
  for (let k = 0; k < w * h; k++) {
    if (isBg[k] || label[k] >= 0) continue;
    const id = sizes.length; let n = 0; const st = [k]; label[k] = id;
    while (st.length) {
      const c = st.pop(); n++;
      const x = c % w, y = (c / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nk = ny * w + nx;
        if (!isBg[nk] && label[nk] < 0) { label[nk] = id; st.push(nk); }
      }
    }
    sizes.push(n);
  }
  const biggest = Math.max(...sizes);
  const keep = new Set(sizes.map((s, i) => (s >= biggest * keepRatio ? i : -1)).filter((i) => i >= 0));

  // Bounding box of kept pixels.
  let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
  for (let k = 0; k < w * h; k++) {
    if (label[k] >= 0 && keep.has(label[k])) {
      const x = k % w, y = (k / w) | 0;
      bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
    }
  }
  const ow = bx1 - bx0 + 1 + pad * 2, oh = by1 - by0 + 1 + pad * 2;
  const out = new PNG({ width: ow, height: oh });
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const sx = x + bx0 - pad, sy = y + by0 - pad;
    const o = (y * ow + x) * 4;
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
    const k = sy * w + sx;
    if (label[k] >= 0 && keep.has(label[k])) {
      const p = px(sx, sy);
      out.data[o] = p[0]; out.data[o + 1] = p[1]; out.data[o + 2] = p[2]; out.data[o + 3] = 255;
    }
  }
  return out;
}

export function scale(img, f) {
  // Box-filter downscale (premultiplied) or nearest upscale.
  const w = Math.max(1, Math.round(img.width * f)), h = Math.max(1, Math.round(img.height * f));
  const out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx0 = x / f, sy0 = y / f, sx1 = (x + 1) / f, sy1 = (y + 1) / f;
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let sy = Math.floor(sy0); sy < Math.max(Math.ceil(sy1), Math.floor(sy0) + 1); sy++)
      for (let sx = Math.floor(sx0); sx < Math.max(Math.ceil(sx1), Math.floor(sx0) + 1); sx++) {
        if (sx >= img.width || sy >= img.height) continue;
        const i = (sy * img.width + sx) * 4; const al = img.data[i + 3] / 255;
        r += img.data[i] * al; g += img.data[i + 1] * al; b += img.data[i + 2] * al; a += al; n++;
      }
    const o = (y * w + x) * 4;
    if (a > 0) { out.data[o] = r / a; out.data[o + 1] = g / a; out.data[o + 2] = b / a; }
    out.data[o + 3] = n ? (a / n) * 255 : 0;
  }
  return out;
}
