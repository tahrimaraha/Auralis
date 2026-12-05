// The desktop garden: plants and photos that sit on screen, and butterflies
// that fly from flower to flower. Used by the overlay and the dashboard
// previews.

export interface LoadedItemImage {
  img: HTMLImageElement | HTMLCanvasElement;
  alpha: ImageData | null;
  /** Flower spots as fractions of the image (u across, v down). */
  flowers: Array<{ u: number; v: number }>;
}

// ---------------------------------------------------------------- flowers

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

/**
 * Find where the flowers are: colourful pixels that are not leaf green.
 * Falls back to the top of the plant when it has no blooms.
 */
export function findFlowers(alpha: ImageData | null, w: number, h: number): Array<{ u: number; v: number }> {
  if (!alpha) return [{ u: 0.5, v: 0.15 }, { u: 0.35, v: 0.25 }, { u: 0.65, v: 0.25 }];
  const d = alpha.data;
  const cell = Math.max(4, Math.round(Math.min(w, h) / 24));
  const blooms: Array<{ u: number; v: number; score: number }> = [];
  const tops: Array<{ u: number; v: number }> = [];
  for (let cy = 0; cy < h; cy += cell) for (let cx = 0; cx < w; cx += cell) {
    let n = 0, flowerish = 0, opaque = 0;
    for (let y = cy; y < Math.min(h, cy + cell); y += 2) for (let x = cx; x < Math.min(w, cx + cell); x += 2) {
      const i = (y * w + x) * 4;
      n++;
      if (d[i + 3] < 120) continue;
      opaque++;
      const { h: hue, s, l } = hsl(d[i], d[i + 1], d[i + 2]);
      const green = hue > 65 && hue < 170;
      if (!green && s > 0.35 && l > 0.25 && l < 0.92) flowerish++;
      else if (l > 0.85 && s < 0.2) flowerish += 0.6; // white petals
    }
    if (!n) continue;
    const u = (cx + cell / 2) / w, v = (cy + cell / 2) / h;
    if (opaque / n > 0.5 && v < 0.75) tops.push({ u, v });
    if (flowerish / n > 0.35 && v < 0.8) blooms.push({ u, v, score: flowerish / n });
  }
  // Keep spots spread out: one per neighbourhood.
  const pick = (list: Array<{ u: number; v: number }>, max: number) => {
    const out: Array<{ u: number; v: number }> = [];
    for (const p of list) {
      if (out.every((q) => Math.hypot(q.u - p.u, q.v - p.v) > 0.12)) out.push(p);
      if (out.length >= max) break;
    }
    return out;
  };
  const b = pick(blooms.sort((x, y) => y.score - x.score), 10);
  if (b.length >= 2) return b;
  const t = pick(tops.sort((x, y) => x.v - y.v), 6);
  return t.length ? t : [{ u: 0.5, v: 0.15 }];
}

// ------------------------------------------------------------ butterflies

export interface Butterfly {
  id: number;
  /** The plant whose butterfly this is (it still visits other plants). */
  owner: string;
  /** The plant it is on or heading to. */
  plantId: string;
  x: number; y: number;
  vx: number; vy: number;
  /** Where it is heading: a plant and one of its flowers, or a free point. */
  target: { plantId: string; spot: number } | { x: number; y: number };
  mode: 'fly' | 'rest';
  until: number;
  flap: number;
  colors: [string, string, string];
  size: number;
  seed: number;
}

const PALETTES: Array<[string, string, string]> = [
  ['#ff9f43', '#2d1e12', '#ffe0b3'], // monarch
  ['#7cc4ff', '#1d3557', '#e6f4ff'], // blue morpho
  ['#ffd93d', '#3b2f0b', '#fff6c9'], // brimstone
  ['#ff7eb6', '#4a1630', '#ffe0ef'], // pink
  ['#b892ff', '#2e1a52', '#efe6ff'], // lilac
  ['#ffffff', '#3a3a3a', '#f0f0f0'], // cabbage white
];

let nextId = 1;

export function makeButterfly(plantId: string, x: number, y: number, size: number): Butterfly {
  return {
    id: nextId++, owner: plantId, plantId, x, y, vx: 0, vy: 0, target: { plantId, spot: 0 }, mode: 'fly', until: 0, flap: Math.random() * 6,
    colors: PALETTES[Math.floor(Math.random() * PALETTES.length)], size, seed: Math.random() * 100,
  };
}

export interface PlantSpot { id: string; spots: Array<{ x: number; y: number }> }

/** Pick the next flower: usually on another plant if there is one. */
function nextFlower(b: Butterfly, plants: PlantSpot[]) {
  const others = plants.filter((p) => p.id !== b.plantId && p.spots.length);
  const here = plants.find((p) => p.id === b.plantId);
  const pool = others.length && Math.random() < 0.65 ? others : here?.spots.length ? [here] : plants.filter((p) => p.spots.length);
  if (!pool.length) return null;
  const plant = pool[Math.floor(Math.random() * pool.length)];
  b.plantId = plant.id;
  return { plantId: plant.id, spot: Math.floor(Math.random() * plant.spots.length) };
}

function targetPoint(b: Butterfly, plants: PlantSpot[]): { x: number; y: number } | null {
  const t = b.target;
  if ('x' in t) return t;
  const p = plants.find((q) => q.id === t.plantId);
  return p?.spots[t.spot % Math.max(1, p.spots.length)] ?? null;
}

/** Move a butterfly. `cursor` is in the same coordinates (null when far away). */
export function stepButterfly(b: Butterfly, plants: PlantSpot[], dt: number, now: number, cursor: { x: number; y: number } | null) {
  const scared = cursor && Math.hypot(cursor.x - b.x, cursor.y - b.y) < 70;
  if (b.mode === 'rest') {
    const p = targetPoint(b, plants);
    if (p) { b.x = p.x; b.y = p.y; }
    if (now > b.until || scared || !p) startle(b, plants, !!scared);
    b.flap += dt * 1.4;
    return;
  }
  const p = targetPoint(b, plants);
  if (!p) { b.target = { x: b.x + (Math.random() - 0.5) * 200, y: b.y - 60 }; return; }
  const dx = p.x - b.x, dy = p.y - b.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 5) {
    if ('x' in b.target) {
      const f = nextFlower(b, plants);
      if (f) b.target = f;
      else b.target = { x: b.x + (Math.random() - 0.5) * 160, y: b.y + (Math.random() - 0.5) * 80 };
      return;
    }
    b.mode = 'rest';
    b.until = now + 2500 + Math.random() * 5000;
    b.vx = 0; b.vy = 0;
    return;
  }
  // Fluttery flight: steer toward the flower, with loops and dips on the way.
  const t = now / 1000 + b.seed;
  const speed = Math.min(110, 40 + dist * 0.8) * (b.size / 18);
  const wob = Math.min(1, dist / 80);
  const ax = (dx / dist) * speed + Math.sin(t * 2.3) * 45 * wob;
  const ay = (dy / dist) * speed + Math.sin(t * 6.1) * 55 * wob - 8;
  b.vx += (ax - b.vx) * Math.min(1, dt * 3);
  b.vy += (ay - b.vy) * Math.min(1, dt * 3);
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.flap += dt * 13;
}

/** Leave the flower: away from the cursor when scared, else on to the next bloom (maybe via a loop). */
export function startle(b: Butterfly, plants: PlantSpot[], scared = true) {
  b.mode = 'fly';
  if (scared || Math.random() < 0.25) {
    b.target = { x: b.x + (Math.random() - 0.5) * 260, y: b.y - 60 - Math.random() * 120 };
  } else {
    const f = nextFlower(b, plants);
    if (f) b.target = f;
  }
}

export function drawButterfly(ctx: CanvasRenderingContext2D, b: Butterfly) {
  const resting = b.mode === 'rest';
  // Wings seen from above: their width follows the flap.
  const open = resting ? 0.35 + 0.65 * Math.abs(Math.cos(b.flap)) : 0.18 + 0.82 * Math.abs(Math.cos(b.flap));
  const s = b.size / 18;
  const [main, dark, light] = b.colors;
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(Math.max(-0.5, Math.min(0.5, b.vx / 400)));
  ctx.scale(s, s);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side * open, 1);
    // Upper wing
    ctx.fillStyle = main;
    ctx.strokeStyle = dark;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(6, -4, 7, 6, -0.5, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    // Lower wing
    ctx.beginPath();
    ctx.ellipse(4.5, 4, 4.5, 4, 0.5, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    // Spots
    ctx.fillStyle = light;
    ctx.beginPath(); ctx.arc(8.5, -6, 1.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = dark;
    ctx.beginPath(); ctx.arc(5, -3, 1.1, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // Body and antennae
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.ellipse(0, 0.5, 1.3, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = dark;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, -4.5); ctx.quadraticCurveTo(-1.5, -8, -3, -9);
  ctx.moveTo(0, -4.5); ctx.quadraticCurveTo(1.5, -8, 3, -9);
  ctx.stroke();
  ctx.restore();
}

// ------------------------------------------------------------ plants, photos

export interface DrawnItem { id: string; kind: 'plant' | 'photo' | 'ocean'; x0: number; y0: number; w: number; h: number; alpha: ImageData | null; imgW: number; imgH: number }

/** A plant sways gently from its pot; `rustle` (0..1) makes it shake after a touch. */
export function drawPlant(ctx: CanvasRenderingContext2D, li: LoadedItemImage, x: number, y: number, h: number, now: number, seed: number, rustle: number): DrawnItem {
  const img = li.img;
  const w = h * (img.width / img.height);
  const t = now / 1000;
  const sway = Math.sin(t * 0.9 + seed) * 0.025 + Math.sin(t * 2.1 + seed * 2) * 0.01 + Math.sin(t * 14) * 0.05 * rustle;
  ctx.save();
  ctx.fillStyle = 'rgba(60, 40, 30, 0.14)';
  ctx.beginPath();
  ctx.ellipse(x, y - 1, w * 0.32, Math.max(2, h * 0.03), 0, 0, Math.PI * 2);
  ctx.fill();
  // Draw in horizontal slices so the top sways more than the base.
  const slices = 12;
  const sh = img.height / slices;
  ctx.imageSmoothingQuality = 'high';
  for (let i = 0; i < slices; i++) {
    const v = i / slices; // 0 = top
    const lean = sway * (1 - v) * (1 - v) * h;
    ctx.drawImage(img, 0, i * sh, img.width, sh + 1, x - w / 2 + lean, y - h + v * h, w, h / slices + 1);
  }
  ctx.restore();
  return { id: '', kind: 'plant', x0: x - w / 2, y0: y - h, w, h, alpha: li.alpha, imgW: img.width, imgH: img.height };
}

export function drawPhoto(ctx: CanvasRenderingContext2D, li: LoadedItemImage, x: number, y: number, h: number, frame: 'polaroid' | 'round' | 'none', seed: number): DrawnItem {
  const img = li.img;
  const aspect = img.width / img.height;
  ctx.save();
  ctx.shadowColor = 'rgba(60, 30, 40, 0.28)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  let w: number, bh: number;
  if (frame === 'polaroid') {
    const pad = h * 0.06;
    const ph = h - pad * 4.2;
    const pw = ph * aspect;
    w = pw + pad * 2; bh = h;
    ctx.translate(x, y - h / 2);
    ctx.rotate(((seed % 7) - 3) * 0.012);
    ctx.fillStyle = '#fffdf8';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.shadowColor = 'transparent';
    ctx.drawImage(img, -pw / 2, -h / 2 + pad, pw, ph);
  } else if (frame === 'round') {
    const r = h / 2;
    w = h; bh = h;
    ctx.translate(x, y - r);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath(); ctx.arc(0, 0, r - Math.max(3, h * 0.04), 0, Math.PI * 2); ctx.clip();
    const side = Math.min(img.width, img.height);
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, -r, -r, h, h);
  } else {
    w = h * aspect; bh = h;
    ctx.translate(x, y - h / 2);
    const r = Math.min(16, h * 0.08);
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, r);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
  }
  ctx.restore();
  return { id: '', kind: 'photo', x0: x - w / 2, y0: y - bh, w, h: bh, alpha: null, imgW: img.width, imgH: img.height };
}

/** Is the point on the item? Plants test their own pixels; photos their frame. */
export function hitItem(d: DrawnItem, px: number, py: number): boolean {
  if (px < d.x0 || py < d.y0 || px > d.x0 + d.w || py > d.y0 + d.h) return false;
  if (!d.alpha) return true;
  const ix = Math.floor(((px - d.x0) / d.w) * d.imgW);
  const iy = Math.floor(((py - d.y0) / d.h) * d.imgH);
  for (let oy = -4; oy <= 4; oy += 4) for (let ox = -4; ox <= 4; ox += 4) {
    const x = ix + ox, y = iy + oy;
    if (x < 0 || y < 0 || x >= d.alpha.width || y >= d.alpha.height) continue;
    if (d.alpha.data[(y * d.alpha.width + x) * 4 + 3] > 50) return true;
  }
  return false;
}

// -------------------------------------------------------- built-in plant

/** A potted flowering plant in the pets' pixel style, for people without a photo handy. */
export function samplePlant(kind: 'daisy' | 'tulip' | 'lavender' = 'daisy'): HTMLCanvasElement {
  const W = 72, H = 96;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const px = (x: number, y: number, w: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  // Pot
  px(20, 72, 32, 4, '#c8643c');
  px(22, 76, 28, 18, '#d9774d');
  px(22, 76, 4, 18, '#e89569');
  px(46, 76, 4, 18, '#b9552f');
  px(24, 94, 24, 2, '#a64a28');
  px(22, 70, 28, 3, '#5b3a26');
  const leaf = '#4caf50', leafDark = '#2e7d32', leafLight = '#7ed27f';
  const stem = (x: number, top: number) => { px(x, top, 2, 70 - top, leafDark); };
  const leafAt = (x: number, y: number, dir: number) => {
    for (let i = 0; i < 6; i++) px(x + dir * i, y - Math.round(i / 2), 2, 3 - Math.floor(i / 3), i < 3 ? leaf : leafLight);
  };
  const blooms: Array<[number, number]> = kind === 'lavender'
    ? [[22, 26], [30, 16], [38, 20], [46, 28], [34, 34]]
    : [[20, 30], [34, 14], [48, 26], [28, 42], [42, 40]];
  for (const [x, y] of blooms) {
    stem(x + 1, y + 2);
    leafAt(x + 3, y + 18 + (x % 5), 1);
    leafAt(x - 1, y + 26 - (x % 3), -1);
  }
  for (const [x, y] of blooms) {
    if (kind === 'daisy') {
      const petal = '#ffffff', edge = '#e8e0f0';
      for (const [dx, dy] of [[-4, 0], [4, 0], [0, -4], [0, 4], [-3, -3], [3, -3], [-3, 3], [3, 3]]) px(x + dx, y + dy, 3, 3, Math.abs(dx) + Math.abs(dy) > 4 ? edge : petal);
      px(x - 1, y - 1, 4, 4, '#ffc93c');
      px(x, y, 2, 2, '#f39c12');
    } else if (kind === 'tulip') {
      const col = ['#ff6b8b', '#ff9f43', '#c56cf0'][(x + y) % 3];
      px(x - 3, y - 4, 8, 7, col);
      px(x - 3, y - 6, 2, 3, col);
      px(x + 3, y - 6, 2, 3, col);
      px(x, y - 7, 2, 3, col);
      px(x - 2, y - 3, 2, 5, 'rgba(255,255,255,0.35)');
    } else {
      for (let i = 0; i < 6; i++) px(x - 1 + (i % 2), y - 8 + i * 2, 3, 2, i % 2 ? '#9b7bd8' : '#b79cf0');
    }
  }
  // Scale up crisply so it matches the pixel-art pets.
  const out = document.createElement('canvas');
  out.width = W * 4; out.height = H * 4;
  const o = out.getContext('2d')!;
  o.imageSmoothingEnabled = false;
  o.drawImage(c, 0, 0, out.width, out.height);
  return out;
}
