// Photo-to-sprite import pipeline. Everything here runs on this device:
// photos are never uploaded. A pipeline is a list of steps, and the last
// step is a pluggable generator, so an AI generator (opt-in, with consent)
// or a new species template can be added later without touching the UI.
import type { AnimName, FrameRect, PetPack, TemplateLook } from '../../shared/types';
import { generatePet } from './templateCat';

export interface PhotoAnalysis {
  /** The pet cut out of the photo, on transparency. */
  cutout: HTMLCanvasElement;
  source: HTMLCanvasElement;
  mask: Uint8Array;
  colors: Array<{ hex: string; share: number }>;
  suggested: TemplateLook;
  confidence: 'good' | 'rough';
}

export interface SpriteGenerator {
  id: string;
  label: string;
  description: string;
  local: boolean;
  available: boolean;
  generate(input: { id: string; name: string; look: TemplateLook; photos: PhotoAnalysis[] }): Promise<{ pack: PetPack; canvas: HTMLCanvasElement }>;
}

/** Registered generators. The first is the default. */
export const GENERATORS: SpriteGenerator[] = [
  {
    id: 'pixel-template',
    label: 'Pixel pet from your photo',
    description: 'Builds a full animated pixel pet using the fur colours, pattern and eye colour found in your photos. Runs on your Mac.',
    local: true,
    available: true,
    generate: async ({ id, name, look }) => generatePet(id, name, look),
  },
  {
    id: 'ai-artist',
    label: 'AI sprite artist',
    description: 'Would send your photos to an image model to draw a custom sprite sheet. Not connected yet, and it will always ask before any photo leaves your device.',
    local: false,
    available: false,
    generate: async () => { throw new Error('No AI generator is connected.'); },
  },
];

export async function fileToCanvas(file: Blob, max = 520): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

type RGB = [number, number, number];
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const toHex = (c: number[]) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const lum = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

/** Step 1: separate the pet from the background by flood-filling from the edges. */
export function removeBackground(src: HTMLCanvasElement): { mask: Uint8Array; uniform: boolean } {
  const w = src.width, h = src.height;
  const d = src.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  const px = (i: number): RGB => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
  const border: RGB[] = [];
  for (let x = 0; x < w; x += 2) border.push(px(x), px((h - 1) * w + x));
  for (let y = 0; y < h; y += 2) border.push(px(y * w), px(y * w + w - 1));
  const med: RGB = [0, 1, 2].map((c) => border.map((p) => p[c]).sort((a, b) => a - b)[border.length >> 1]) as RGB;
  const spread = border.reduce((s, p) => s + dist(p, med), 0) / border.length;
  const uniform = spread < 38;
  const mask = new Uint8Array(w * h).fill(1);
  if (uniform) {
    const tol = Math.max(30, spread * 2.2);
    const stack: number[] = [];
    const visit = (i: number) => { if (mask[i] && dist(px(i), med) < tol) { mask[i] = 0; stack.push(i); } };
    for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
    while (stack.length) {
      const i = stack.pop()!; const x = i % w;
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < w * (h - 1)) visit(i + w);
    }
  } else {
    // Busy background: assume the pet fills the middle of the frame.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (x - w / 2) / (w * 0.36), dy = (y - h / 2) / (h * 0.4);
      if (dx * dx + dy * dy > 1) mask[y * w + x] = 0;
    }
  }
  return { mask, uniform };
}

/** Step 2: find the main fur colours with k-means. */
export function dominantColors(src: HTMLCanvasElement, mask: Uint8Array, k = 5): Array<{ rgb: RGB; share: number }> {
  const d = src.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, src.width, src.height).data;
  const pts: RGB[] = [];
  for (let i = 0; i < mask.length; i += 3) if (mask[i]) pts.push([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]);
  if (!pts.length) return [];
  let centers: RGB[] = Array.from({ length: k }, (_, j) => pts[Math.floor(((j + 0.5) / k) * pts.length)]);
  const assign = new Uint8Array(pts.length);
  for (let it = 0; it < 12; it++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    pts.forEach((p, i) => {
      let best = 0, bd = Infinity;
      centers.forEach((c, j) => { const dd = dist(p, c); if (dd < bd) { bd = dd; best = j; } });
      assign[i] = best;
      const s = sums[best]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    });
    centers = sums.map((s, j) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : centers[j]) as RGB);
  }
  const counts = centers.map((_, j) => 0 + [...assign].filter((a) => a === j).length);
  return centers.map((rgb, j) => ({ rgb, share: counts[j] / pts.length })).filter((c) => c.share > 0.02).sort((a, b) => b.share - a.share);
}

/** Step 3: turn colours and texture into a look for the generator. */
export function suggestLook(src: HTMLCanvasElement, mask: Uint8Array, colors: Array<{ rgb: RGB; share: number }>): TemplateLook {
  // Ignore near-black shadow clusters when picking the main fur.
  const fur = colors.find((c) => lum(c.rgb) > 35) ?? colors[0];
  const others = colors.filter((c) => c !== fur);
  const white = others.find((c) => lum(c.rgb) > 195 && c.share > 0.08);
  const secondary = others.filter((c) => c !== white).sort((a, b) => dist(b.rgb, fur.rgb) * b.share - dist(a.rgb, fur.rgb) * a.share)[0];
  const sec = secondary?.rgb ?? (fur.rgb.map((v) => v * 0.7) as RGB);

  // Texture: count light/dark switches along rows through the pet. Stripes switch a lot.
  const w = src.width, h = src.height;
  const d = src.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  const lums: number[] = [];
  for (let i = 0; i < mask.length; i += 7) if (mask[i]) lums.push(lum([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]));
  lums.sort((a, b) => a - b);
  const mid = lums[lums.length >> 1] ?? 128;
  let switches = 0, samples = 0;
  for (let y = Math.floor(h * 0.3); y < h * 0.7; y += 6) {
    let prev = -1;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) { prev = -1; continue; }
      const l = lum([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]);
      const cls = l > mid + 18 ? 2 : l < mid - 18 ? 0 : prev < 0 ? 1 : prev;
      if (prev >= 0 && cls !== prev) switches++;
      prev = cls;
      samples++;
    }
  }
  // Light/dark switches per 100 pixels of fur.
  const stripeRate = samples ? (switches / samples) * 100 : 0;
  let pattern: TemplateLook['pattern'] = 'solid';
  const furDark = lum(fur.rgb) < 90;
  if (white && furDark) pattern = 'tuxedo';
  else if (white && secondary && dist(secondary.rgb, fur.rgb) > 90 && secondary.share > 0.12) pattern = 'patches';
  else if (stripeRate > 4) pattern = 'tabby';
  else if (secondary && lum(secondary.rgb) < lum(fur.rgb) - 50 && secondary.share > 0.15) pattern = 'points';

  return {
    fur: toHex(pattern === 'tuxedo' ? (white?.rgb ?? fur.rgb) : fur.rgb),
    secondary: toHex(pattern === 'tuxedo' ? fur.rgb : sec),
    belly: toHex(white?.rgb ?? [255, 244, 230]),
    eye: '#8fae4a',
    nose: '#f08a9a',
    pattern,
    ears: 'pointy',
    build: 'normal',
    collar: '#ff8fb1',
  };
}

export async function analyzePhoto(file: Blob): Promise<PhotoAnalysis> {
  const source = await fileToCanvas(file);
  const { mask, uniform } = removeBackground(source);
  const colors = dominantColors(source, mask);
  const cutout = document.createElement('canvas');
  cutout.width = source.width;
  cutout.height = source.height;
  const cctx = cutout.getContext('2d')!;
  const img = source.getContext('2d')!.getImageData(0, 0, source.width, source.height);
  for (let i = 0; i < mask.length; i++) if (!mask[i]) img.data[i * 4 + 3] = 0;
  cctx.putImageData(img, 0, 0);
  return {
    cutout, source, mask,
    colors: colors.map((c) => ({ hex: toHex(c.rgb), share: c.share })),
    suggested: suggestLook(source, mask, colors),
    confidence: uniform ? 'good' : 'rough',
  };
}

/** Merge looks from several photos: the most common pattern, averaged colours. */
export function mergeLooks(looks: TemplateLook[]): TemplateLook {
  if (looks.length === 1) return looks[0];
  const avg = (key: 'fur' | 'secondary' | 'belly') => {
    const cs = looks.map((l) => [1, 3, 5].map((i) => parseInt(l[key].slice(i, i + 2), 16)));
    return toHex([0, 1, 2].map((c) => cs.reduce((s, v) => s + v[c], 0) / cs.length));
  };
  const counts = new Map<string, number>();
  looks.forEach((l) => counts.set(l.pattern, (counts.get(l.pattern) ?? 0) + 1));
  const pattern = [...counts].sort((a, b) => b[1] - a[1])[0][0] as TemplateLook['pattern'];
  return { ...looks[0], fur: avg('fur'), secondary: avg('secondary'), belly: avg('belly'), pattern };
}

/** Sample the eye colour where the user clicked on the photo. */
export function sampleColor(src: HTMLCanvasElement, x: number, y: number): string {
  const d = src.getContext('2d', { willReadFrequently: true })!.getImageData(Math.max(0, x - 1), Math.max(0, y - 1), 3, 3).data;
  const c = [0, 0, 0];
  for (let i = 0; i < 9; i++) { c[0] += d[i * 4]; c[1] += d[i * 4 + 1]; c[2] += d[i * 4 + 2]; }
  return toHex(c.map((v) => v / 9));
}

// ------------------------------------------------------ sprite sheet import

export interface SheetImport {
  canvas: HTMLCanvasElement;
  cols: number;
  rows: number;
  rowAnims: Array<AnimName | 'skip'>;
  facesLeft: boolean;
  removeBg: boolean;
}

/** Build a pack from a hand-made grid sprite sheet (rows = animations, columns = frames). */
export function packFromSheet(id: string, name: string, s: SheetImport): { pack: PetPack; canvas: HTMLCanvasElement } {
  const cw = Math.floor(s.canvas.width / s.cols), ch = Math.floor(s.canvas.height / s.rows);
  const canvas = document.createElement('canvas');
  canvas.width = cw * s.cols;
  canvas.height = ch * s.rows;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(s.canvas, 0, 0);
  if (s.removeBg) {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const bg: RGB = [img.data[0], img.data[1], img.data[2]];
    if (img.data[3] > 200) for (let i = 0; i < img.data.length; i += 4) {
      if (dist([img.data[i], img.data[i + 1], img.data[i + 2]], bg) < 28) img.data[i + 3] = 0;
    }
    ctx.putImageData(img, 0, 0);
  }
  const frames: Record<string, FrameRect> = {};
  const anims: Partial<Record<AnimName, string[]>> = {};
  for (let r = 0; r < s.rows; r++) {
    const a = s.rowAnims[r];
    if (!a || a === 'skip') continue;
    for (let c = 0; c < s.cols; c++) {
      // Skip empty cells.
      const cell = ctx.getImageData(c * cw, r * ch, cw, ch).data;
      let solid = 0;
      for (let i = 3; i < cell.length; i += 16) if (cell[i] > 40) solid++;
      if (solid < 8) continue;
      const fname = `${a}${c}`;
      frames[fname] = { x: c * cw, y: r * ch, w: cw, h: ch, facing: s.facesLeft ? 'left' : 'right' };
      (anims[a] ??= []).push(fname);
    }
  }
  const first = Object.values(anims)[0] ?? [Object.keys(frames)[0]];
  const pick = (...names: AnimName[]) => names.map((n) => anims[n]).find((f) => f?.length) ?? first;
  const def = (frames: string[], fps: number, motion: PetPack['animations']['idle']['motion'], loop = true) => ({ frames, fps, loop, motion });
  const pack: PetPack = {
    id, name, species: 'cat', source: 'imported', atlas: 'atlas.png', baseHeight: ch * 0.85, frames,
    animations: {
      idle: def(pick('idle', 'sit'), 4, 'breathe'),
      blink: def(pick('blink', 'idle'), 4, 'breathe'),
      sit: def(pick('sit', 'idle'), 3, 'breathe'),
      happy: def(pick('happy', 'sit', 'idle'), 3, 'purr'),
      walk: def(pick('walk', 'run'), 8, (anims.walk?.length ?? 0) > 1 ? 'none' : 'gait'),
      run: def(pick('run', 'walk'), 12, (anims.run?.length ?? 0) > 1 ? 'none' : 'gallop'),
      sleep: def(pick('sleep', 'sit'), 2, 'sleep'),
      fallAsleep: { ...def(pick('sleep', 'sit'), 2, 'settle', false), next: 'sleep' },
      wake: { ...def(pick('wake', 'sleep'), 2, 'settle', false), next: 'stretch' },
      jump: def(pick('jump', 'run'), 8, 'none'),
      stretch: { ...def(pick('stretch', 'idle'), 4, 'stretch', false), duration: 1800, next: 'idle' },
      play: def(pick('play', 'idle'), 6, 'swat'),
      lookAround: def(pick('lookAround', 'idle'), 2, 'breathe'),
      lookUp: def(pick('lookUp', 'lookAround', 'idle'), 2, 'breathe'),
      groom: def(pick('groom', 'sit'), 5, 'groom'),
      roll: def(pick('roll', 'play'), 4, 'roll'),
      drag: def(pick('drag', 'jump', 'idle'), 4, 'dangle'),
      fall: def(pick('fall', 'jump', 'idle'), 4, 'none'),
    },
  };
  return { pack, canvas };
}
