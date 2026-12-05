// The ocean corner: beach photos turned into pixel art, ready-made pixel
// beaches (sunrise, sunset, day, night), and how they are drawn on screen:
// in a sandy postcard or a porthole, with the water sparkling and seagulls
// gliding overhead.
import { fileToCanvas } from './photo';
import type { DrawnItem, LoadedItemImage } from './garden';

export type BeachMood = 'sunrise' | 'sunset' | 'day' | 'night';
export type PixelDetail = 'chunky' | 'medium' | 'fine';

/** Width of the artwork in art pixels for each level of detail. */
const DETAIL: Record<PixelDetail, { width: number; colors: number }> = {
  chunky: { width: 64, colors: 12 },
  medium: { width: 96, colors: 16 },
  fine: { width: 144, colors: 22 },
};

type RGB = [number, number, number];

function hsl(r: number, g: number, b: number) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-6) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/** Scale up crisply, so every art pixel becomes a square block. */
function upscale(c: HTMLCanvasElement, k: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = c.width * k;
  out.height = c.height * k;
  const o = out.getContext('2d')!;
  o.imageSmoothingEnabled = false;
  o.drawImage(c, 0, 0, out.width, out.height);
  return out;
}

// ------------------------------------------------------ photo to pixel art

/** A few rounds of k-means over the pixels: the photo's own palette. */
function palette(px: RGB[], k: number): RGB[] {
  // Start from colours spread across the brightness range, so the sun and the deep water both get one.
  const sorted = [...px].sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  let centers: RGB[] = Array.from({ length: k }, (_, i) => [...sorted[Math.floor(((i + 0.5) / k) * sorted.length)]] as RGB);
  for (let round = 0; round < 8; round++) {
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (const p of px) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const q = centers[c];
        const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
      const s = sum[best];
      s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    }
    centers = centers.map((c, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : c) as RGB);
  }
  // A touch more colour, like hand-picked pixel-art palettes.
  return centers.map(([r, g, b]) => {
    const m = (r + g + b) / 3;
    const k2 = 1.18;
    return [r, g, b].map((v) => Math.max(0, Math.min(255, m + (v - m) * k2))) as RGB;
  });
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);

/**
 * Turn a beach photo (a sunrise, a sunset, any ocean view) into pixel art:
 * cropped to a postcard shape, shrunk to a small grid, reduced to its own
 * palette with a little ordered dithering, and scaled back up crisply.
 */
export async function beachPixelArt(file: Blob, detail: PixelDetail = 'medium'): Promise<HTMLCanvasElement> {
  const src = await fileToCanvas(file, 1400);
  // Keep it postcard shaped: between 4:5 portrait and 2:1 panorama.
  let sw = src.width, sh = src.height;
  if (sw / sh > 2) sw = sh * 2;
  if (sw / sh < 0.8) sh = sw / 0.8;
  const sx = (src.width - sw) / 2, sy = (src.height - sh) / 2;

  const { width: W, colors } = DETAIL[detail];
  const H = Math.max(8, Math.round(W * (sh / sw)));
  // Shrink in steps so every art pixel is the average of its area, not one sampled point.
  let cur: HTMLCanvasElement = src;
  let cx = sx, cy = sy, cw = sw, ch = sh;
  while (cw / 2 > W) {
    const half = document.createElement('canvas');
    half.width = Math.round(cw / 2); half.height = Math.round(ch / 2);
    const hg = half.getContext('2d')!;
    hg.imageSmoothingQuality = 'high';
    hg.drawImage(cur, cx, cy, cw, ch, 0, 0, half.width, half.height);
    cur = half; cx = 0; cy = 0; cw = half.width; ch = half.height;
  }
  const small = document.createElement('canvas');
  small.width = W; small.height = H;
  const g = small.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(cur, cx, cy, cw, ch, 0, 0, W, H);

  const img = g.getImageData(0, 0, W, H);
  const d = img.data;
  const px: RGB[] = [];
  for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
  const pal = palette(px, colors);
  const spread = 26;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const o = BAYER[(y % 4) * 4 + (x % 4)] * spread;
    const r = d[i] + o, gg = d[i + 1] + o, b = d[i + 2] + o;
    let best = pal[0], bd = Infinity;
    for (const q of pal) {
      const dd = (r - q[0]) ** 2 + (gg - q[1]) ** 2 + (b - q[2]) ** 2;
      if (dd < bd) { bd = dd; best = q; }
    }
    d[i] = best[0]; d[i + 1] = best[1]; d[i + 2] = best[2]; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return upscale(small, Math.max(3, Math.round(640 / W)));
}

// ----------------------------------------------------- ready-made beaches

interface Mood {
  sky: string[];
  sun: [string, string];
  sea: string[];
  glint: string;
  sand: [string, string];
  foam: string;
  palm?: { trunk: string; leaf: string; leafDark: string };
  cloud?: string;
}

const MOODS: Record<BeachMood, Mood> = {
  sunrise: {
    sky: ['#2e3a75', '#4a4791', '#7a5aa6', '#b0679e', '#e07f92', '#f8a487', '#ffc98f', '#ffe2a8'],
    sun: ['#fff4c4', '#ffcf73'],
    sea: ['#7c76b8', '#5b6fb0', '#46579a', '#36447f'],
    glint: '#ffe8b0',
    sand: ['#ecc9a0', '#d6ad82'],
    foam: '#fff6ee',
    cloud: '#f6b3a6',
    palm: { trunk: '#4a3550', leaf: '#3c2f58', leafDark: '#2c2246' },
  },
  sunset: {
    sky: ['#2b1a4f', '#4f2464', '#7a2f6b', '#a83a6c', '#d0506a', '#ef7552', '#ff9e4a', '#ffc65c'],
    sun: ['#fff0a0', '#ff9a3d'],
    sea: ['#9a4a72', '#6a3b6e', '#4d2c5e', '#35204a'],
    glint: '#ffd27a',
    sand: ['#c98b6b', '#a86f55'],
    foam: '#ffe3cf',
    cloud: '#e8607a',
    palm: { trunk: '#2a1630', leaf: '#2a1630', leafDark: '#1d0f22' },
  },
  day: {
    sky: ['#4aa8ea', '#5fb8f0', '#74c3f3', '#8bcef6', '#a2daf9', '#bce6fb', '#d4effd', '#e8f8ff'],
    sun: ['#fffbe0', '#ffe066'],
    sea: ['#3ccbd9', '#29b6d1', '#1e97b8', '#16799b'],
    glint: '#e9fdff',
    sand: ['#f6dfaa', '#e5c68a'],
    foam: '#ffffff',
    cloud: '#ffffff',
    palm: { trunk: '#9a6a3e', leaf: '#4caf50', leafDark: '#2e7d32' },
  },
  night: {
    sky: ['#070b24', '#0b1030', '#0f1539', '#121a44', '#17204e', '#1b2658', '#212e63', '#28366e'],
    sun: ['#fbf7e0', '#d9d4b0'],
    sea: ['#22336a', '#1a2a5c', '#142150', '#0e1840'],
    glint: '#e6ecff',
    sand: ['#5d5878', '#4b4766'],
    foam: '#aab4dd',
    palm: { trunk: '#141a36', leaf: '#141a36', leafDark: '#0c1028' },
  },
};

/** A small pixel-art beach for each time of day, for people without a photo handy. */
export function sampleBeach(mood: BeachMood): HTMLCanvasElement {
  const W = 128, H = 84;
  const m = MOODS[mood];
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const px = (x: number, y: number, w: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  // A fixed seed, so the same mood always draws the same picture.
  let s = mood.length * 977;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);

  const horizon = 46;
  const shore = 64;

  // Sky in bands, with dithered seams between them.
  const band = horizon / m.sky.length;
  for (let i = 0; i < m.sky.length; i++) {
    const y0 = Math.round(i * band), y1 = Math.round((i + 1) * band);
    px(0, y0, W, y1 - y0, m.sky[i]);
    if (i + 1 < m.sky.length) for (let x = (i % 2); x < W; x += 2) px(x, y1 - 1, 1, 1, m.sky[i + 1]);
  }

  // Stars at night.
  if (mood === 'night') {
    for (let i = 0; i < 46; i++) {
      const x = Math.floor(rnd() * W), y = Math.floor(rnd() * (horizon - 8));
      px(x, y, 1, 1, rnd() < 0.3 ? '#ffffff' : '#9aa6d8');
    }
    for (const [x, y] of [[18, 8], [96, 14], [60, 6]]) {
      px(x, y - 1, 1, 3, '#ffffff'); px(x - 1, y, 3, 1, '#ffffff');
    }
  }

  // Sun or moon.
  const sun = mood === 'sunrise' ? { x: 34, y: horizon - 2, r: 9 }
    : mood === 'sunset' ? { x: 88, y: horizon + 1, r: 11 }
      : mood === 'day' ? { x: 98, y: 13, r: 6 }
        : { x: 92, y: 14, r: 6 };
  if (mood !== 'night') {
    // Soft glow ring
    for (let y = -sun.r - 3; y <= sun.r + 3; y++) for (let x = -sun.r - 3; x <= sun.r + 3; x++) {
      const d = Math.hypot(x, y);
      if (d > sun.r && d <= sun.r + 3 && (x + y) % 2 === 0 && sun.y + y < horizon) px(sun.x + x, sun.y + y, 1, 1, m.sun[0]);
    }
  }
  for (let y = -sun.r; y <= sun.r; y++) for (let x = -sun.r; x <= sun.r; x++) {
    const d = Math.hypot(x, y);
    if (d > sun.r || sun.y + y >= horizon) continue;
    px(sun.x + x, sun.y + y, 1, 1, d < sun.r * 0.6 ? m.sun[0] : m.sun[1]);
  }
  if (mood === 'night') {
    // Crescent: bite out of the moon with the sky colour of each row.
    for (let y = -sun.r; y <= sun.r; y++) for (let x = -sun.r; x <= sun.r; x++) {
      if (Math.hypot(x, y) > sun.r || Math.hypot(x - 3, y - 2) > sun.r - 1) continue;
      px(sun.x + x, sun.y + y, 1, 1, m.sky[Math.min(m.sky.length - 1, Math.floor((sun.y + y) / band))]);
    }
  }

  // Clouds: stacks of flat pixel lozenges.
  if (m.cloud) {
    const cloud = (x: number, y: number, w: number) => {
      px(x, y, w, 2, m.cloud!);
      px(x + 3, y - 2, w - 7, 2, m.cloud!);
      px(x + 6, y - 3, Math.max(3, w - 14), 1, m.cloud!);
    };
    cloud(8, 14, 22); cloud(58, 22, 18); cloud(104, 30, 16);
    if (mood === 'day') cloud(40, 8, 14);
  }

  // Sea in bands, getting deeper toward the shore.
  const seaBand = (shore - horizon) / m.sea.length;
  for (let i = 0; i < m.sea.length; i++) {
    const y0 = horizon + Math.round(i * seaBand), y1 = horizon + Math.round((i + 1) * seaBand);
    px(0, y0, W, y1 - y0, m.sea[i]);
  }
  // Little wave dashes
  for (let y = horizon + 2; y < shore - 1; y += 3) {
    for (let i = 0; i < 9; i++) {
      const x = Math.floor(rnd() * W);
      px(x, y, 3 + Math.floor(rnd() * 4), 1, m.sea[0]);
    }
  }
  // The sun's road on the water.
  for (let y = horizon; y < shore - 1; y++) {
    const spreadW = 2 + Math.floor((y - horizon) * 0.45);
    for (let x = -spreadW; x <= spreadW; x += 2) {
      if ((y + x) % 3 === 0 && rnd() < 0.75) px(sun.x + x + (y % 2), y, 2, 1, m.glint);
    }
  }

  // Sand, with a scalloped line of foam where the waves meet it.
  px(0, shore, W, H - shore, m.sand[0]);
  for (let x = 0; x < W; x++) {
    const wave = Math.round(Math.sin(x / 6) * 1.5);
    px(x, shore + wave - 1, 1, 2, m.foam);
    if (wave > 0) px(x, shore - 1, 1, wave, m.foam);
    px(x, shore + wave + 1, 1, 1, m.sea[m.sea.length - 1]);
  }
  for (let i = 0; i < 70; i++) px(Math.floor(rnd() * W), shore + 4 + Math.floor(rnd() * (H - shore - 4)), 1, 1, m.sand[1]);

  // Shells and a starfish on the sand.
  const star = (x: number, y: number, col: string) => {
    px(x, y - 2, 1, 5, col); px(x - 2, y, 5, 1, col); px(x - 1, y + 1, 1, 2, col); px(x + 1, y + 1, 1, 2, col);
  };
  star(24, 76, mood === 'night' ? '#8a6a8a' : '#ff8a65');
  px(70, 74, 3, 2, mood === 'night' ? '#9a94b8' : '#fff1e0'); px(71, 73, 1, 1, mood === 'night' ? '#9a94b8' : '#fff1e0');
  px(104, 79, 2, 2, mood === 'night' ? '#8a84a8' : '#f7c6d0');

  // A palm tree leaning in from the side.
  if (m.palm) {
    const p = m.palm;
    const left = mood === 'sunset' || mood === 'night';
    const baseX = left ? 12 : 114;
    const dir = left ? 1 : -1;
    let tx = baseX, ty = 0;
    for (let i = 0; i < 40; i++) {
      ty = 80 - i;
      tx = baseX + dir * Math.round((i * i) / 140);
      px(tx - 1, ty, 3, 1, i % 4 === 0 ? p.leafDark : p.trunk);
    }
    const crownX = tx, crownY = ty;
    const frond = (ang: number, len: number) => {
      for (let i = 0; i < len; i++) {
        const fx = crownX + Math.round(Math.cos(ang) * i);
        const fy = crownY + Math.round(Math.sin(ang) * i + (i * i) / 22);
        px(fx, fy, 2, 2, i < len * 0.5 ? p.leaf : p.leafDark);
      }
    };
    for (const a of [-2.8, -2.2, -1.5, -0.9, -0.3, 0.3]) frond(a, 14);
    px(crownX - 1, crownY, 3, 3, mood === 'day' ? '#7a4a28' : p.leafDark); // coconuts
  }

  // A sailboat on the horizon by day, a gull or two by sunrise.
  if (mood === 'day' || mood === 'sunrise') {
    const bx = mood === 'day' ? 56 : 78, by = horizon + 3;
    px(bx, by, 9, 2, mood === 'day' ? '#ffffff' : '#3a2f5a');
    px(bx + 1, by + 2, 7, 1, mood === 'day' ? '#c84b4b' : '#2c2246');
    for (let i = 0; i < 7; i++) px(bx + 4 - Math.floor(i / 2), by - 1 - i, 1 + Math.floor(i / 2), 1, mood === 'day' ? '#ffffff' : '#3a2f5a');
  }

  return upscale(c, 5);
}

// --------------------------------------------------- sparkles and gulls

/**
 * Find spots on the water that can sparkle: blue-green pixels, or bright
 * reflections, in the lower part of the picture.
 */
export function findSparkles(data: ImageData | null, w: number, h: number): Array<{ u: number; v: number }> {
  if (!data) return [{ u: 0.3, v: 0.7 }, { u: 0.6, v: 0.65 }, { u: 0.75, v: 0.75 }];
  const d = data.data;
  const cell = Math.max(4, Math.round(Math.min(w, h) / 22));
  const found: Array<{ u: number; v: number; score: number }> = [];
  for (let cy = Math.floor(h * 0.35); cy < h - cell; cy += cell) for (let cx = 0; cx < w - cell; cx += cell) {
    const x = cx + (cell >> 1), y = cy + (cell >> 1);
    const i = (y * w + x) * 4;
    const { h: hue, s, l } = hsl(d[i], d[i + 1], d[i + 2]);
    const water = hue > 165 && hue < 265 && s > 0.15 && l > 0.15 && l < 0.8;
    const glint = l > 0.72 && s > 0.2;
    if (water || glint) found.push({ u: x / w, v: y / h, score: (glint ? 2 : 1) + Math.random() });
  }
  found.sort((a, b) => b.score - a.score);
  const out: Array<{ u: number; v: number }> = [];
  for (const p of found) {
    if (out.every((q) => Math.hypot(q.u - p.u, q.v - p.v) > 0.08)) out.push(p);
    if (out.length >= 16) break;
  }
  return out.length >= 3 ? out : [{ u: 0.3, v: 0.7 }, { u: 0.6, v: 0.65 }, { u: 0.75, v: 0.75 }];
}

/** Seagull frames, facing right: w = white, g = grey wing tip, y = beak. */
const GULL = {
  up: ['g.........g', '.ww.....ww.', '...wwwwwwy.'],
  level: ['...........', 'gwww...wwwg', '...wwwwwwy.'],
  down: ['...wwwwwwy.', '.ww.....ww.', 'g.........g'],
};

/** A small pixel seagull, with a soft shadow under each pixel so it shows on light screens too. */
function drawGull(ctx: CanvasRenderingContext2D, x: number, y: number, p: number, flap: number, facing: number, night: boolean) {
  const rows = flap > 0.33 ? GULL.up : flap < -0.33 ? GULL.down : GULL.level;
  const col: Record<string, string> = night
    ? { w: '#d4d8ef', g: '#6a70a0', y: '#d8b860' }
    : { w: '#ffffff', g: '#6b7080', y: '#ffb340' };
  const ox = Math.round(x - 5.5 * p), oy = Math.round(y - 1.5 * p);
  for (let pass = 0; pass < 2; pass++) {
    ctx.fillStyle = 'rgba(40, 60, 80, 0.45)';
    rows.forEach((row, ry) => {
      for (let rx = 0; rx < row.length; rx++) {
        const ch = row[facing > 0 ? rx : row.length - 1 - rx];
        if (ch === '.') continue;
        if (pass === 1) ctx.fillStyle = col[ch];
        ctx.fillRect(ox + rx * p, oy + ry * p + (pass === 0 ? Math.ceil(p / 2) : 0), p, p);
      }
    });
  }
}

// ------------------------------------------------------------- drawing

export type OceanFrame = 'polaroid' | 'round' | 'none';

/**
 * Draw an ocean picture standing on its bottom centre (x, y), `h` tall: in a
 * sandy postcard ('polaroid'), a brass porthole ('round') or bare ('none'),
 * with sparkling water and `gulls` seagulls gliding above it.
 */
export function drawOcean(
  ctx: CanvasRenderingContext2D, li: LoadedItemImage, x: number, y: number, h: number,
  now: number, seed: number, frame: OceanFrame, gulls: number,
): DrawnItem {
  const img = li.img;
  const aspect = img.width / img.height;
  const t = now / 1000;
  const p = Math.max(2, Math.round(h / 60)); // one "pixel" of frame art
  let w: number, x0: number, y0: number;
  let ix: number, iy: number, iw: number, ih: number; // where the picture itself sits
  ctx.save();
  ctx.imageSmoothingEnabled = false;

  if (frame === 'round') {
    const r = h / 2;
    w = h; x0 = x - r; y0 = y - h;
    const cx = x, cy = y - r;
    // Brass ring with rivets
    ctx.fillStyle = 'rgba(20, 40, 60, 0.25)';
    ctx.beginPath(); ctx.arc(cx, cy + p, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b07a2c';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e0a84a';
    ctx.beginPath(); ctx.arc(cx, cy, r - p, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8a5a1e';
    ctx.beginPath(); ctx.arc(cx, cy, r - p * 3.2, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const rx = cx + Math.cos(a) * (r - p * 2.1), ry = cy + Math.sin(a) * (r - p * 2.1);
      ctx.fillStyle = '#7a4a14'; ctx.fillRect(Math.round(rx - p * 0.6), Math.round(ry - p * 0.6), Math.ceil(p * 1.4), Math.ceil(p * 1.4));
      ctx.fillStyle = '#ffd98a'; ctx.fillRect(Math.round(rx - p * 0.6), Math.round(ry - p * 0.6), Math.ceil(p * 0.6), Math.ceil(p * 0.6));
    }
    const ir = r - p * 3.8;
    ctx.beginPath(); ctx.arc(cx, cy, ir, 0, Math.PI * 2); ctx.clip();
    // Fill the round window: crop to the middle of the picture.
    ih = ir * 2; iw = ih * Math.max(1, aspect);
    ix = cx - iw / 2; iy = cy - ir;
    ctx.drawImage(img, ix, iy, iw, ih);
  } else if (frame === 'polaroid') {
    // Sandy postcard: a pixel border with grains, a shell and a starfish.
    const b = p * 4;
    ih = h - b * 2; iw = ih * aspect;
    w = iw + b * 2; x0 = x - w / 2; y0 = y - h;
    ctx.fillStyle = 'rgba(30, 60, 90, 0.22)';
    ctx.fillRect(x0 + p, y0 + p * 2, w, h);
    ctx.fillStyle = '#9c7a4e';
    ctx.fillRect(x0, y0, w, h);
    ctx.fillStyle = '#f2d7a2';
    ctx.fillRect(x0 + p, y0 + p, w - p * 2, h - p * 2);
    ctx.fillStyle = '#ffeccb';
    ctx.fillRect(x0 + p, y0 + p, w - p * 2, p);
    ctx.fillStyle = '#ddb57c';
    let s = seed * 131 + 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < Math.round((w + h) / p / 1.5); i++) {
      // Grains only on the border
      const side = Math.floor(rnd() * 4);
      const gx = side < 2 ? x0 + p + rnd() * (w - p * 3) : side === 2 ? x0 + p + rnd() * (b - p * 2) : x0 + w - b + p + rnd() * (b - p * 2);
      const gy = side === 0 ? y0 + p * 1.5 + rnd() * (b - p * 2.5) : side === 1 ? y0 + h - b + p + rnd() * (b - p * 2) : y0 + p + rnd() * (h - p * 3);
      ctx.fillRect(Math.round(gx / p) * p, Math.round(gy / p) * p, p, p);
    }
    ix = x0 + b; iy = y0 + b;
    ctx.fillStyle = '#7a5a36';
    ctx.fillRect(ix - p, iy - p, iw + p * 2, ih + p * 2);
    ctx.drawImage(img, ix, iy, iw, ih);
    ctx.save();
    ctx.beginPath(); ctx.rect(ix, iy, iw, ih); ctx.clip();
  } else {
    iw = h * aspect; ih = h;
    w = iw; x0 = x - w / 2; y0 = y - h;
    ix = x0; iy = y0;
    ctx.fillStyle = 'rgba(30, 60, 90, 0.22)';
    ctx.fillRect(ix + p, iy + p * 2, iw, ih);
    ctx.drawImage(img, ix, iy, iw, ih);
    ctx.save();
    ctx.beginPath(); ctx.rect(ix, iy, iw, ih); ctx.clip();
  }

  // Twinkling water: little pixel crosses that come and go.
  const sp = Math.max(2, Math.round(ih / 70));
  for (let i = 0; i < li.flowers.length; i++) {
    const f = li.flowers[i];
    const phase = Math.sin(t * (1.6 + (i % 3) * 0.4) + i * 2.17 + seed);
    if (phase < 0.55) continue;
    const a = (phase - 0.55) / 0.45;
    const sx = Math.round(ix + f.u * iw + Math.sin(t * 0.6 + i) * sp), sy = Math.round(iy + f.v * ih);
    ctx.globalAlpha = a;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx - sp, sy, sp * 3, sp);
    ctx.fillRect(sx, sy - sp, sp, sp * 3);
    ctx.globalAlpha = 1;
  }
  if (frame !== 'round') ctx.restore(); // the picture clip
  ctx.restore();

  // Little starfish and shell on the postcard's corners (drawn over the edge).
  if (frame === 'polaroid') {
    ctx.save();
    const sx = x0 + w - p * 3, sy = y0 + h - p * 3;
    ctx.fillStyle = '#ff8a65';
    ctx.fillRect(sx - p * 2, sy, p * 5, p); ctx.fillRect(sx, sy - p * 2, p, p * 5);
    ctx.fillRect(sx - p, sy + p, p, p * 2); ctx.fillRect(sx + p, sy + p, p, p * 2);
    ctx.fillStyle = '#ffc2a8'; ctx.fillRect(sx, sy, p, p);
    const hx = x0 + p * 2, hy = y0 + h - p * 4;
    ctx.fillStyle = '#fff3e6'; ctx.fillRect(hx, hy, p * 4, p * 2); ctx.fillRect(hx + p, hy - p, p * 2, p);
    ctx.fillStyle = '#f2b8c6'; ctx.fillRect(hx + p, hy + p, p, p); ctx.fillRect(hx + p * 3, hy + p, p, p);
    ctx.restore();
  }

  // Seagulls glide in slow loops above the picture.
  const night = isNightPicture(li);
  const gp = Math.max(2, Math.round(h / 48));
  for (let i = 0; i < Math.min(6, gulls); i++) {
    const k = 0.18 + ((seed + i * 37) % 10) / 60;
    const ph = seed + i * 1.9;
    const gx = x + Math.sin(t * k + ph) * (w * 0.55 + i * 6);
    let gy = y0 - h * 0.18 - i * gp * 3 - Math.abs(Math.sin(t * k * 1.7 + ph)) * h * 0.25;
    // Near the top of the screen (under the menu bar) they glide over the picture instead.
    if (gy < 34) gy = 34 + (34 - gy) * 0.6;
    const vx = Math.cos(t * k + ph);
    const glide = Math.sin(t * 0.7 + i) > 0.2;
    const flap = glide ? 0 : Math.sin(t * 9 + i * 1.3);
    drawGull(ctx, gx, gy, gp, flap, vx >= 0 ? 1 : -1, night);
  }

  return { id: '', kind: 'ocean', x0, y0, w, h, alpha: null, imgW: img.width, imgH: img.height };
}

const nightCache = new WeakMap<object, boolean>();
/** Dark pictures get moonlit gulls. */
function isNightPicture(li: LoadedItemImage): boolean {
  const hit = nightCache.get(li.img);
  if (hit !== undefined) return hit;
  let sum = 0, n = 0;
  const d = li.alpha?.data;
  if (d) for (let i = 0; i < d.length; i += 4 * 97) { sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; }
  const night = n > 0 && sum / n < 70;
  nightCache.set(li.img, night);
  return night;
}
