// Pet rendering engine. Draws a pet from its atlas, picks the animation
// frame, layers procedural motion on top (breathing, gait bounce, swats,
// rolling) and draws little particles (hearts, zzz, sparkles). Used by the
// desktop overlay, the previews in the dashboard and the studio.
import type { AnimName, MotionKind, Particle, PetPack, PetSnapshot } from '../../shared/types';

export interface LoadedPack {
  pack: PetPack;
  img: HTMLImageElement | HTMLCanvasElement;
  alpha: ImageData | null;
}

const cache = new Map<string, Promise<LoadedPack>>();

export function packUrl(packId: string, file: string, bust = '') {
  return `petverse://pack/${encodeURIComponent(packId)}/${file}${bust ? `?v=${bust}` : ''}`;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not load ${src}`));
    img.src = src;
  });
}

export function alphaOf(img: HTMLImageElement | HTMLCanvasElement): ImageData | null {
  try {
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  } catch {
    return null;
  }
}

export function loadPack(pack: PetPack, bust = ''): Promise<LoadedPack> {
  const key = `${pack.id}:${bust}`;
  let p = cache.get(key);
  if (!p) {
    p = loadImage(packUrl(pack.id, pack.atlas, bust)).then((img) => ({ pack, img, alpha: alphaOf(img) }));
    cache.set(key, p);
  }
  return p;
}

export function forgetPack(id: string) {
  for (const k of [...cache.keys()]) if (k.startsWith(`${id}:`)) cache.delete(k);
}

/** Load a pack whose atlas is already in memory (studio previews). */
export function packFromCanvas(pack: PetPack, canvas: HTMLCanvasElement): LoadedPack {
  return { pack, img: canvas, alpha: null };
}

export function frameAt(pack: PetPack, anim: AnimName, elapsedMs: number, speed = 1): string {
  const def = pack.animations[anim] ?? pack.animations.idle;
  const n = def.frames.length;
  const i = Math.floor((elapsedMs / 1000) * def.fps * speed);
  return def.frames[def.loop ? i % n : Math.min(n - 1, i)];
}

interface Motion { sx: number; sy: number; dx: number; dy: number; rot: number }

export function motion(kind: MotionKind, tMs: number, speed: number): Motion {
  const t = tMs / 1000;
  const m: Motion = { sx: 1, sy: 1, dx: 0, dy: 0, rot: 0 };
  const TAU = Math.PI * 2;
  switch (kind) {
    case 'breathe': {
      const b = Math.sin((TAU * t) / 2.6);
      m.sy = 1 + 0.014 * b;
      m.sx = 1 - 0.006 * b;
      break;
    }
    case 'purr': {
      // Slow, content breathing with the fine buzz of a purr on top.
      const b = Math.sin((TAU * t) / 1.8);
      const buzz = Math.sin(TAU * t * 23) * Math.sin(TAU * t * 17);
      m.sy = 1 + 0.016 * b + 0.004 * buzz;
      m.sx = 1 - 0.004 * b;
      m.dx = 0.0025 * buzz;
      m.rot = Math.sin(TAU * t * 0.25) * 1.2;
      break;
    }
    case 'gait': {
      const ph = t * 2.2 * speed;
      m.dy = -Math.abs(Math.sin(Math.PI * ph * 2)) * 0.045;
      m.rot = Math.sin(TAU * ph) * 2.2;
      m.sx = 1 + 0.015 * Math.cos(TAU * ph * 2);
      break;
    }
    case 'gallop': {
      const ph = t * 3.2 * speed;
      m.dy = -Math.abs(Math.sin(Math.PI * ph)) * 0.11;
      m.sx = 1 + 0.05 * Math.sin(TAU * ph);
      m.sy = 1 - 0.04 * Math.sin(TAU * ph);
      m.rot = Math.sin(TAU * ph) * 4;
      break;
    }
    case 'sleep': {
      const b = Math.sin((TAU * t) / 3.6);
      m.sy = 1 + 0.03 * b;
      m.sx = 1 + 0.008 * b;
      break;
    }
    case 'settle':
      m.sy = 1 - 0.02 * Math.sin(Math.min(1, t / 2) * Math.PI);
      break;
    case 'stretch': {
      const k = Math.sin(Math.min(1, t / 1.8) * Math.PI);
      m.sx = 1 + 0.07 * k;
      m.sy = 1 - 0.05 * k;
      break;
    }
    case 'swat':
      m.rot = Math.sin(t * 11 * speed) * 3;
      m.dx = Math.sin(t * 11 * speed) * 0.02;
      m.sy = 1 + 0.01 * Math.sin(t * 22);
      break;
    case 'groom':
      m.rot = Math.sin(t * 7) * 2.5;
      m.sy = 1 + 0.012 * Math.sin(t * 7);
      break;
    case 'roll':
      m.rot = Math.sin(t * 2.6) * 11;
      m.dy = -Math.abs(Math.sin(t * 2.6)) * 0.03;
      break;
    case 'dangle':
      m.rot = Math.sin(t * 4.2) * 7;
      m.sy = 1.05;
      break;
    default:
  }
  return m;
}

export interface DrawResult { id: string; matrix: DOMMatrix; frame: { x: number; y: number; w: number; h: number }; alpha: ImageData | null }

// ------------------------------------------------------------------ the rig
//
// Built-in pets have one drawing per pose. Sliding a single walking drawing
// along the floor looks like a cardboard cut-out, so the renderer cuts the
// drawing into a body and two leg groups (front and back) and swings the legs
// from the hips, in a stride that matches how far the pet has travelled.

const hipCache = new Map<string, number>();

/** Where the legs start, as a fraction of the frame height, found from the alpha mask. */
function hipLine(lp: LoadedPack, name: string): number {
  const key = `${lp.pack.id}:${name}`;
  const hit = hipCache.get(key);
  if (hit !== undefined) return hit;
  const fr = lp.pack.frames[name];
  let hip = 0.62;
  const a = lp.alpha;
  if (a && fr) {
    // Legs are where a row of the drawing gets much narrower than the torso.
    const rows: number[] = [];
    for (let y = 0; y < fr.h; y++) {
      let n = 0;
      const ay = fr.y + y;
      if (ay >= a.height) break;
      for (let x = 0; x < fr.w; x += 2) {
        const ax = fr.x + x;
        if (ax < a.width && a.data[(ay * a.width + ax) * 4 + 3] > 60) n++;
      }
      rows.push(n);
    }
    const max = Math.max(1, ...rows);
    for (let y = rows.length - 1; y > rows.length * 0.4; y--) {
      if (rows[y] > max * 0.62) { hip = (y + 1) / fr.h; break; }
    }
    hip = Math.min(0.78, Math.max(0.5, hip));
  }
  hipCache.set(key, hip);
  return hip;
}

type Rig = 'walk' | 'run' | 'swat' | 'knead';

interface RigPose {
  /** Leg angles in degrees, positive = swung forward. */
  back: number;
  front: number;
  /** How much each leg group is lifted (0..1) while swinging forward. */
  backLift: number;
  frontLift: number;
  /** Where the front group starts, as a fraction of the frame width. */
  split: number;
}

function rigPose(rig: Rig, phase: number, t: number, speed: number): RigPose {
  switch (rig) {
    case 'walk': {
      // A four-beat walk: the back legs lead the front ones by a quarter stride.
      const A = 15;
      const f = phase, b = phase - Math.PI / 2;
      return { front: A * Math.sin(f), back: A * Math.sin(b), frontLift: Math.max(0, Math.cos(f)) * 0.1, backLift: Math.max(0, Math.cos(b)) * 0.1, split: 0.5 };
    }
    case 'run': {
      // A bound: legs reach out together, then gather under the body.
      const A = 22;
      const c = Math.cos(phase);
      return { front: A * c, back: -A * c, frontLift: Math.max(0, -c) * 0.14, backLift: Math.max(0, -c) * 0.14, split: 0.5 };
    }
    case 'swat': {
      // Quick bats with a front paw, a pause, then again.
      const k = (t * speed) % 1.6;
      const hit = k < 0.5 ? Math.sin((k / 0.5) * Math.PI) : 0;
      return { front: 14 * hit * hit, back: 0, frontLift: 0.12 * hit, backLift: 0, split: 0.55 };
    }
    case 'knead':
    default: {
      const s = Math.sin(t * 5.5 * speed);
      return { front: 9 * s, back: -9 * s, frontLift: 0, backLift: 0, split: 0.5 };
    }
  }
}

function drawRigged(ctx: CanvasRenderingContext2D, img: CanvasImageSource, fr: { x: number; y: number; w: number; h: number }, hip: number, rig: Rig, pose: RigPose) {
  const { w, h } = fr;
  const split = Math.round(w * pose.split);
  const draw = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number) => {
    if (sw > 0 && sh > 0) ctx.drawImage(img, fr.x + sx, fr.y + sy, sw, sh, dx, dy, sw, sh);
  };
  const tilt = (deg: number) => Math.tan((deg * Math.PI) / 180);
  if (rig === 'knead') {
    // Belly up: the paws are at the top of the drawing and wave in the air.
    const band = Math.round(h * 0.42);
    draw(0, band - 1, w, h - band + 1, -w / 2, -h + band - 1);
    for (const [x0, x1, deg] of [[0, split, pose.back], [split, w, pose.front]] as const) {
      ctx.save();
      ctx.translate(0, -h + band);
      ctx.transform(1, 0, -tilt(deg), 1, 0, 0);
      draw(x0, 0, x1 - x0, band, -w / 2 + x0, -band);
      ctx.restore();
    }
    return;
  }
  const hy = Math.round(h * hip);
  const legH = h - hy;
  // Body first, overlapping the legs by a pixel so no seam shows.
  draw(0, 0, w, hy + 1, -w / 2, -h);
  const groups: Array<[number, number, number, number]> = [
    [0, split, pose.back, pose.backLift],
    [split, w, pose.front, pose.frontLift],
  ];
  for (const [x0, x1, deg, lift] of groups) {
    ctx.save();
    ctx.translate(0, -legH);
    // Swing from the hip: shear the leg strip so the feet move and the hip stays put.
    ctx.transform(1, 0, -tilt(deg), 1, 0, 0);
    ctx.scale(1, 1 - lift);
    draw(x0, hy, x1 - x0, legH, -w / 2 + x0, 0);
    ctx.restore();
  }
}

// ----------------------------------------------------- four separate legs

interface Leg { x0: number; x1: number; cx: number; offset: number }
const legCache = new Map<string, Leg[] | null>();

/**
 * Find each leg in a drawing: near the feet the legs are separate columns of
 * pixels. Returns the column range of every leg and when in the stride it
 * moves, or null if the drawing doesn't show separate legs.
 */
function findLegs(lp: LoadedPack, name: string, hip: number, gallop: boolean): Leg[] | null {
  const key = `${lp.pack.id}:${name}:${gallop}`;
  if (legCache.has(key)) return legCache.get(key)!;
  const fr = lp.pack.frames[name];
  const a = lp.alpha;
  let legs: Leg[] | null = null;
  if (fr && a) {
    const hy = Math.round(fr.h * hip);
    const legH = fr.h - hy;
    const top = fr.h - Math.max(4, Math.round(legH * 0.45));
    const present: boolean[] = [];
    for (let x = 0; x < fr.w; x++) {
      let n = 0;
      for (let y = top; y < fr.h; y++) {
        const ax = fr.x + x, ay = fr.y + y;
        if (ax < a.width && ay < a.height && a.data[(ay * a.width + ax) * 4 + 3] > 80) n++;
      }
      present.push(n > 1);
    }
    let runs: Array<[number, number]> = [];
    for (let x = 0; x < fr.w; x++) {
      if (!present[x]) continue;
      const last = runs[runs.length - 1];
      if (last && x - last[1] <= 2) last[1] = x; else runs.push([x, x]);
    }
    runs = runs.filter(([s0, s1]) => s1 - s0 >= 3);
    while (runs.length > 4) {
      // Two runs that almost touch are one leg.
      let best = 0;
      for (let i = 1; i < runs.length - 1; i++) if (runs[i + 1][0] - runs[i][1] < runs[best + 1][0] - runs[best][1]) best = i;
      runs.splice(best, 2, [runs[best][0], runs[best + 1][1]]);
    }
    if (runs.length >= 3) {
      const mid = fr.w * 0.5;
      const back = runs.filter(([s0, s1]) => (s0 + s1) / 2 < mid);
      const front = runs.filter(([s0, s1]) => (s0 + s1) / 2 >= mid);
      // A cat's walk: back-left, front-left, back-right, front-right, a quarter stride apart.
      // A gallop: the back legs land together, then the front legs.
      const offs = (group: typeof runs, base: number) => group.map((_, i) => (gallop ? base + i * 0.1 : base + i * 0.5));
      const offsets = [...offs(back, 0), ...offs(front, gallop ? 0.5 : 0.25)];
      legs = runs.map(([s0, s1], i) => {
        const prev = i > 0 ? Math.ceil((runs[i - 1][1] + s0) / 2) : 0;
        const next = i < runs.length - 1 ? Math.floor((s1 + runs[i + 1][0]) / 2) : fr.w;
        return { x0: Math.max(prev, s0 - 4), x1: Math.min(next, s1 + 5), cx: (s0 + s1) / 2, offset: offsets[i] };
      });
    }
  }
  legCache.set(key, legs);
  return legs;
}

const WALK_SWING = 17; // degrees each leg swings either side of straight down
const STANCE = 0.62; // share of the stride a foot spends on the ground

/** One leg's angle and lift at a point in the stride (0..1). */
function legAt(u: number, gallop: boolean): { deg: number; lift: number } {
  u = ((u % 1) + 1) % 1;
  if (gallop) return { deg: 24 * Math.cos(u * Math.PI * 2), lift: Math.max(0, -Math.sin(u * Math.PI * 2)) * 0.16 };
  if (u < STANCE) {
    // On the ground: the foot stays put while the body moves over it.
    return { deg: WALK_SWING * (1 - (2 * u) / STANCE), lift: 0 };
  }
  // In the air: lift the paw and swing it forward, easing in and out.
  const v = (u - STANCE) / (1 - STANCE);
  return { deg: -WALK_SWING + 2 * WALK_SWING * ((1 - Math.cos(Math.PI * v)) / 2), lift: Math.sin(Math.PI * v) * 0.16 };
}

/** How far the pet moves in one stride, so planted feet don't slide. In frame pixels. */
function strideFor(fr: { h: number }, hip: number) {
  const legH = fr.h * (1 - hip);
  return (2 * Math.tan((WALK_SWING * Math.PI) / 180) * legH) / STANCE;
}

function drawLegs(ctx: CanvasRenderingContext2D, img: CanvasImageSource, fr: { x: number; y: number; w: number; h: number }, hip: number, legs: Leg[], cycle: number, gallop: boolean) {
  const { w, h } = fr;
  const hy = Math.round(h * hip);
  const legH = h - hy;
  const draw = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number) => {
    if (sw > 0 && sh > 0) ctx.drawImage(img, fr.x + sx, fr.y + sy, sw, sh, dx, dy, sw, sh);
  };
  draw(0, 0, w, hy + 1, -w / 2, -h);
  // The parts of the leg strip between the legs (belly, tail tip) stay still.
  let x = 0;
  for (const l of legs) { draw(x, hy, l.x0 - x, legH, -w / 2 + x, -legH); x = l.x1; }
  draw(x, hy, w - x, legH, -w / 2 + x, -legH);
  // Far legs (drawn first) sit a touch behind the near ones.
  const order = [...legs].sort((a, b) => (a.offset % 0.5) - (b.offset % 0.5));
  for (const l of order) {
    const { deg, lift } = legAt(cycle - l.offset, gallop);
    ctx.save();
    ctx.translate(0, -legH);
    ctx.transform(1, 0, -Math.tan((deg * Math.PI) / 180), 1, 0, 0);
    ctx.scale(1, 1 - lift);
    draw(l.x0, hy, l.x1 - l.x0, legH, -w / 2 + l.x0, 0);
    ctx.restore();
  }
}

function rigFor(motion: MotionKind, singleFrame: boolean): Rig | null {
  if (!singleFrame) return null; // packs with real walk cycles animate themselves
  switch (motion) {
    case 'gait': return 'walk';
    case 'gallop': return 'run';
    case 'swat': return 'swat';
    default: return null;
  }
}

/** Body movement that goes with a rigged stride. */
function rigMotion(rig: Rig, phase: number, t: number, base: Motion): Motion {
  const m = { ...base };
  switch (rig) {
    case 'walk':
      // A soft dip at each footfall; cats keep their heads and backs level.
      m.dy = -Math.abs(Math.sin(phase * 2)) * 0.008;
      m.rot = Math.sin(phase) * 0.4;
      m.sx = 1; m.sy = 1 + 0.005 * Math.cos(phase * 4);
      break;
    case 'run': {
      const s = Math.sin(phase);
      m.dy = -Math.max(0, s) * 0.09;
      m.rot = -s * 3.5;
      m.sx = 1 + 0.045 * Math.cos(phase);
      m.sy = 1 - 0.03 * Math.cos(phase);
      break;
    }
    case 'swat':
      m.rot = 0; m.dx = 0;
      m.sy = 1 + 0.012 * Math.sin(t * 2.4);
      break;
    case 'knead':
    default:
  }
  return m;
}

/** Rolling over: wiggle on the back, then flip to the other side now and then. */
function rollFlip(t: number): { flip: number; dy: number; rot: number } {
  const P = 3.2;
  const u = t / P;
  const k = Math.floor(u);
  const f = u - k;
  const side = k % 2 === 0 ? 1 : -1;
  if (f < 0.78) return { flip: side, dy: 0, rot: Math.sin(f * Math.PI * 4) * 7 };
  const g = (f - 0.78) / 0.22;
  const c = Math.cos(g * Math.PI);
  return { flip: side * (Math.abs(c) < 0.18 ? Math.sign(c || 1) * 0.18 : c), dy: -Math.sin(g * Math.PI) * 0.06, rot: 0 };
}

/**
 * Draw one pet. (x, y) is the centre of its feet in canvas coordinates.
 * `travel` is the distance the pet has moved along the floor (any origin);
 * walking legs follow it so the feet never slide. Returns the transform used,
 * for hit testing.
 */
export function drawPet(
  ctx: CanvasRenderingContext2D,
  lp: LoadedPack,
  s: Pick<PetSnapshot, 'anim' | 'animStart' | 'facing' | 'height' | 'speed' | 'rotation' | 'id'> & { x: number; y: number; travel?: number },
  now: number,
  opts: { shadow?: boolean; airborne?: boolean } = {},
): DrawResult | null {
  const { pack, img } = lp;
  const def = pack.animations[s.anim] ?? pack.animations.idle;
  const elapsed = now - s.animStart;
  let name = frameAt(pack, s.anim, elapsed, s.speed);
  if (def.stride && s.travel !== undefined && def.frames.length > 1) {
    // Step through the cycle by distance, so each paw stays planted while it is on the ground.
    const along = (s.travel * (s.facing === 'left' ? -1 : 1)) / (def.stride * s.height);
    const n = def.frames.length;
    name = def.frames[(((Math.floor(along * n) % n) + n) % n)];
  }
  const fr = pack.frames[name];
  if (!fr) return null;
  const scale = s.height / pack.baseHeight;
  const single = new Set(def.frames).size === 1;
  const rig = rigFor(def.motion, single);
  let flip = fr.facing === 'right' && s.facing === 'left' ? -1 : fr.facing === 'left' && s.facing === 'right' ? -1 : 1;
  const t = elapsed / 1000;

  const hip = rig ? hipLine(lp, name) : 0.62;
  const legs = rig === 'walk' || rig === 'run' ? findLegs(lp, name, hip, rig === 'run') : null;
  // Stride phase: from distance travelled when moving, else from time (previews).
  // A walking stride is exactly as long as a planted foot lets the body travel.
  const stride = rig === 'walk' && legs ? strideFor(fr, hip) * scale : s.height * (rig === 'run' ? 0.8 : 0.55);
  const dir = s.facing === 'left' ? -1 : 1;
  const phase = s.travel !== undefined
    ? ((s.travel * dir) / stride) * Math.PI * 2
    : t * Math.PI * 2 * (rig === 'run' ? 2.4 : 1.5) * s.speed;

  let mo = motion(def.motion, elapsed, s.speed);
  let extraRot = 0;
  if (rig) mo = rigMotion(rig, phase, t, mo);
  let flipScale = 1;
  if (def.motion === 'roll') {
    const r = rollFlip(t * s.speed);
    flipScale = r.flip;
    mo.dy += r.dy;
    extraRot = r.rot;
    mo.rot = 0;
  }

  if (opts.shadow !== false && !opts.airborne) {
    ctx.save();
    ctx.fillStyle = 'rgba(60, 30, 40, 0.16)';
    ctx.beginPath();
    const shrink = 1 + mo.dy * 3; // the shadow tightens as the body lifts
    ctx.ellipse(s.x, s.y - 1, fr.w * scale * 0.38 * Math.max(0.6, shrink), Math.max(2, s.height * 0.05), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(s.x + mo.dx * fr.w * scale * flip, s.y + mo.dy * s.height);
  ctx.rotate(((s.rotation + (mo.rot + extraRot) * flip) * Math.PI) / 180);
  flip *= flipScale;
  ctx.scale(flip * scale * mo.sx, scale * mo.sy);
  const matrix = ctx.getTransform();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (legs) drawLegs(ctx, img, fr, hip, legs, phase / (Math.PI * 2), rig === 'run');
  else if (rig) drawRigged(ctx, img, fr, hip, rig, rigPose(rig, phase, t, s.speed));
  else ctx.drawImage(img, fr.x, fr.y, fr.w, fr.h, -fr.w / 2, -fr.h, fr.w, fr.h);
  ctx.restore();
  return { id: s.id, matrix, frame: fr, alpha: lp.alpha };
}

/** Draw a whole image (shared art of two pets) with its feet at (x, y). */
export function drawWhole(ctx: CanvasRenderingContext2D, img: HTMLImageElement, alpha: ImageData | null, id: string, x: number, y: number, scale: number, now: number): DrawResult {
  const b = Math.sin((Math.PI * 2 * now) / 3200 / 1);
  ctx.save();
  ctx.fillStyle = 'rgba(60, 30, 40, 0.16)';
  ctx.beginPath();
  ctx.ellipse(x, y - 1, img.width * scale * 0.42, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(x, y);
  ctx.scale(scale, scale * (1 + 0.015 * b));
  const matrix = ctx.getTransform();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, -img.width / 2, -img.height);
  ctx.restore();
  return { id, matrix, frame: { x: 0, y: 0, w: img.width, h: img.height }, alpha };
}

/** Is the canvas point (px, py) on an opaque pixel of the drawn pet? */
export function hitTest(r: DrawResult, px: number, py: number, dpr: number): boolean {
  const inv = r.matrix.inverse();
  const p = inv.transformPoint(new DOMPoint(px * dpr, py * dpr));
  const lx = p.x + r.frame.w / 2;
  const ly = p.y + r.frame.h;
  if (lx < 0 || ly < 0 || lx >= r.frame.w || ly >= r.frame.h) return false;
  if (!r.alpha) return true;
  const ax = Math.floor(r.frame.x + lx);
  const ay = Math.floor(r.frame.y + ly);
  // Be generous: count a pixel as solid if anything within 3 px is.
  for (let dy = -3; dy <= 3; dy += 3) for (let dx = -3; dx <= 3; dx += 3) {
    const x = ax + dx, y = ay + dy;
    if (x < 0 || y < 0 || x >= r.alpha.width || y >= r.alpha.height) continue;
    if (r.alpha.data[(y * r.alpha.width + x) * 4 + 3] > 40) return true;
  }
  return false;
}

// ---------------------------------------------------------------- particles

const GLYPHS: Record<Exclude<Particle['kind'], 'zzz'>, { color: string; rows: string[] }> = {
  heart: { color: '#ff7aa2', rows: ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'] },
  sparkle: { color: '#ffd166', rows: ['...X...', '...X...', '.XXXXX.', 'XXXXXXX', '.XXXXX.', '...X...', '...X...'] },
  exclaim: { color: '#ff8c69', rows: ['XX', 'XX', 'XX', 'XX', '..', 'XX'] },
  note: { color: '#9d8cff', rows: ['..XXX', '..X.X', '..X..', '..X..', 'XXX..', 'XXX..'] },
  anger: { color: '#ff5c5c', rows: ['X.X.X', '.XXX.', 'XX.XX', '.XXX.', 'X.X.X'] },
  purr: { color: '#e79bb5', rows: ['.XX...XX..', 'X..X.X..X.', '....X....X'] },
  check: { color: '#3fbf6f', rows: ['......X', '.....XX', 'X...XX.', 'XX.XX..', '.XXX...', '..X....'] },
  cross: { color: '#e5534b', rows: ['XX...XX', '.XX.XX.', '..XXX..', '.XX.XX.', 'XX...XX'] },
};

export function drawParticles(ctx: CanvasRenderingContext2D, particles: Particle[], x: number, y: number, h: number, now: number) {
  const px = Math.max(2, Math.round(h / 32));
  for (const q of particles) {
    const k = (now - q.born) / q.life;
    if (k < 0 || k > 1) continue;
    const alpha = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.6) / 0.4);
    const purr = q.kind === 'purr';
    const bx = x + q.dx + (q.kind === 'zzz' ? h * 0.3 + Math.sin(k * 6) * 6 : purr ? h * 0.35 + k * h * 0.2 : Math.sin(k * 8) * 4);
    const by = purr ? y - h * 0.55 - k * h * 0.3 : y - h * 1.05 - k * h * 0.55;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    if (q.kind === 'zzz') {
      ctx.fillStyle = '#8f7cc9';
      ctx.font = `700 ${Math.round(h * 0.16 + k * h * 0.1)}px "Pixelify Sans", ui-rounded, sans-serif`;
      ctx.fillText('z', bx, by);
    } else {
      const g = GLYPHS[q.kind];
      ctx.fillStyle = g.color;
      const w = g.rows[0].length * px;
      g.rows.forEach((row, ry) => [...row].forEach((c, rx) => {
        if (c === 'X') ctx.fillRect(Math.round(bx - w / 2 + rx * px), Math.round(by + ry * px), px, px);
      }));
    }
    ctx.restore();
  }
}
