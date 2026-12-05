// The work-mode layers drawn over a pet doing a desktop-cleaning job: a
// little yellow construction helmet, the file's icon in its mouth, and
// dashed outlines where an icon's position is only an estimate.
//
// Nothing here knows what kind of animal the pet is. The head and mouth
// are found from the frame's own pixels: the head is the highest part of
// the body on the side the drawing faces, the mouth the furthest point
// forward a little below the top of the head. That works for cats, dogs,
// rabbits and birds (the beak) alike. The pet's own art is never changed.
import type { CarryPoint, WorkerView } from '../../shared/types';
import type { DrawResult } from './sprites';

interface Anchors {
  /** In the frame's own pixels (0,0 = its top-left). */
  headTop: { x: number; y: number };
  headWidth: number;
  headCentre: number;
  mouth: { x: number; y: number };
}

const anchorCache = new Map<string, Anchors>();

/** Head and mouth of one frame, worked out once from its alpha channel. */
function anchorsFor(d: DrawResult, facing: 'left' | 'right'): Anchors {
  const fr = d.frame as DrawResult['frame'] & { facing?: 'left' | 'right' };
  const key = `${d.alpha ? d.alpha.width : 0}:${fr.x},${fr.y},${fr.w},${fr.h}`;
  const hit = anchorCache.get(key);
  if (hit) return hit;
  const { w, h } = fr;
  // Which way the drawing itself faces (the transform mirrors it as needed).
  const dir = (fr.facing ?? 'right') === 'left' ? -1 : 1;
  void facing;
  const fallback: Anchors = {
    headTop: { x: w * (0.5 + dir * 0.22), y: h * 0.12 },
    headWidth: w * 0.36,
    headCentre: w * (0.5 + dir * 0.22),
    mouth: { x: w * (0.5 + dir * 0.42), y: h * 0.34 },
  };
  const a = d.alpha;
  if (!a) { anchorCache.set(key, fallback); return fallback; }
  const solid = (x: number, y: number) => {
    const ax = fr.x + x, ay = fr.y + y;
    if (ax < 0 || ay < 0 || ax >= a.width || ay >= a.height) return false;
    return a.data[(ay * a.width + ax) * 4 + 3] > 60;
  };
  // Top of the head: the highest solid pixel in the facing 60% of the frame.
  const xs: number[] = [];
  for (let x = 0; x < w; x++) if (dir > 0 ? x >= w * 0.4 : x <= w * 0.6) xs.push(x);
  let top: { x: number; y: number } | null = null;
  for (let y = 0; y < h && !top; y++) for (const x of xs) if (solid(x, y)) { top = { x, y }; break; }
  if (!top) { anchorCache.set(key, fallback); return fallback; }
  // Head width: the solid run through the top's column, a little below the top (below the ears).
  const band = Math.min(h - 1, Math.round(top.y + h * 0.16));
  let l = top.x, r = top.x;
  if (!solid(top.x, band)) {
    // The top was an ear tip; find the nearest solid pixel on that row.
    for (let k = 1; k < w; k++) {
      if (solid(top.x + k, band)) { l = r = top.x + k; break; }
      if (solid(top.x - k, band)) { l = r = top.x - k; break; }
    }
  }
  while (l > 0 && solid(l - 1, band)) l--;
  while (r < w - 1 && solid(r + 1, band)) r++;
  // A head is rarely wider than half the body: trim towards the facing side.
  const maxW = w * 0.5;
  if (r - l > maxW) { if (dir > 0) l = r - maxW; else r = l + maxW; }
  // Mouth: the furthest-forward solid pixel between the top of the head and a bit below.
  let best = { x: dir > 0 ? -1 : w, y: band };
  const y0 = top.y + Math.round(h * 0.08), y1 = Math.min(h - 1, top.y + Math.round(h * 0.42));
  for (let y = y0; y <= y1; y++) {
    if (dir > 0) { for (let x = w - 1; x > best.x; x--) if (solid(x, y)) { best = { x, y }; break; } }
    else { for (let x = 0; x < best.x; x++) if (solid(x, y)) { best = { x, y }; break; } }
  }
  if (best.x < 0 || best.x >= w) best = { x: dir > 0 ? r : l, y: band };
  const res: Anchors = {
    headTop: top,
    headWidth: Math.max(w * 0.18, r - l),
    headCentre: (l + r) / 2,
    // Just under and behind the tip of the snout or beak, where something is held.
    mouth: { x: best.x - dir * w * 0.04, y: best.y + h * 0.06 },
  };
  anchorCache.set(key, res);
  return res;
}

/** A point in the frame's pixels, in the canvas's drawing units. */
function toCanvas(d: DrawResult, x: number, y: number, unit: number) {
  const p = d.matrix.transformPoint(new DOMPoint(x - d.frame.w / 2, y - d.frame.h));
  return { x: p.x / unit, y: p.y / unit };
}

// 14 x 7 pixel helmet. O outline, Y yellow, H highlight, S shade, R ridge.
const HELMET = [
  '....OOOOOO....',
  '..OOYYRRYYOO..',
  '.OYHHYRRYYYSO.',
  '.OYHYYRRYYYSO.',
  '.OYYYYRRYYYSO.',
  'OOYYYYYYYYYSOO',
  'OOOOOOOOOOOOOOOO',
];
const HELMET_COLORS: Record<string, string> = { O: '#6b4a10', Y: '#f5c518', H: '#ffe680', S: '#d49a0e', R: '#e0ac10' };

function drawHelmet(ctx: CanvasRenderingContext2D, cx: number, bottom: number, width: number, facingLeft: boolean, lift: number, alpha: number) {
  const px = Math.max(1, width / 14);
  const rows = HELMET.length;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(Math.round(cx), Math.round(bottom - lift));
  if (facingLeft) ctx.scale(-1, 1);
  HELMET.forEach((row, ry) => {
    [...row].forEach((c, rx) => {
      const col = HELMET_COLORS[c];
      if (!col) return;
      // The brim (last row) sticks out a little to the front.
      ctx.fillStyle = col;
      ctx.fillRect((rx - 7) * px, (ry - rows) * px, px + 0.5, px + 0.5);
    });
  });
  ctx.restore();
}

const ease = (k: number) => (k < 0 ? 0 : k > 1 ? 1 : k * k * (3 - 2 * k));

export interface WorkerContext {
  ctx: CanvasRenderingContext2D;
  /** Device pixels per drawing unit (dpr x zoom). */
  unit: number;
  /** The monitor's top-left, to turn screen points into canvas units. */
  origin: { x: number; y: number };
  icons: Map<string, HTMLImageElement | HTMLCanvasElement>;
  now: number;
}

/** Outlines where the desktop did not tell us where an icon is. Drawn before the pets. */
export function drawMarks(w: WorkerView, c: WorkerContext) {
  const { ctx } = c;
  for (const m of w.marks) {
    const x = m.x - c.origin.x, y = m.y - c.origin.y, s = m.size;
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 197, 24, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -c.now / 60;
    ctx.strokeRect(x - s / 2, y - s / 2, s, s);
    ctx.setLineDash([]);
    ctx.font = '600 11px "Pixelify Sans", ui-rounded, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(40, 30, 10, 0.75)';
    ctx.strokeText(m.label, x, y + s / 2 + 14);
    ctx.fillStyle = '#ffe680';
    ctx.fillText(m.label, x, y + s / 2 + 14);
    ctx.restore();
  }
}

/** The helmet and the carried icon, on top of a pet that has just been drawn. */
export function drawWorker(d: DrawResult, facing: 'left' | 'right', height: number, w: WorkerView, c: WorkerContext) {
  const { ctx, now } = c;
  const an = anchorsFor(d, facing);
  // On-screen direction of the drawing (the transform may mirror it).
  const p0 = toCanvas(d, 0, 0, c.unit), p1 = toCanvas(d, d.frame.w, 0, c.unit);
  const frameDir = ((d.frame as { facing?: string }).facing ?? 'right') === 'left' ? -1 : 1;
  const screenDir = Math.sign(p1.x - p0.x) * frameDir;
  const scale = Math.hypot(p1.x - p0.x, p1.y - p0.y) / d.frame.w;

  // Helmet: drops on, then (when the job is over) lifts off and fades.
  const on = ease((now - w.since) / 380);
  const off = w.off ? ease((now - w.off) / 650) : 0;
  if (on > 0 && off < 1) {
    const top = toCanvas(d, an.headCentre, an.headTop.y + d.frame.h * 0.1, c.unit);
    const width = Math.max(14, Math.min(an.headWidth * scale * 1.12, height * 0.4));
    const lift = (1 - on) * height * 0.7 + off * height * 0.45;
    drawHelmet(ctx, top.x, top.y, width, screenDir < 0, lift, Math.min(1, on * 1.5) * (1 - off));
  }

  // The file's icon: picked up, carried, put into the folder (or back).
  const cr = w.carry;
  const img = c.icons.get(w.icon);
  if (!cr || !img) return;
  const mouth = toCanvas(d, an.mouth.x, an.mouth.y, c.unit);
  const pt = (q: CarryPoint) => (q === 'mouth' ? mouth : { x: q.x - c.origin.x, y: q.y - c.origin.y });
  const held = Math.max(14, Math.min(cr.size * 0.5, height * 0.3));
  const sizeAt = (q: CarryPoint) => (q === 'mouth' ? held : cr.size);
  const k = ease((now - cr.t0) / Math.max(1, cr.T));
  const a = pt(cr.from), b = pt(cr.to);
  let x = a.x + (b.x - a.x) * k;
  let y = a.y + (b.y - a.y) * k;
  let size = sizeAt(cr.from) + (sizeAt(cr.to) - sizeAt(cr.from)) * k;
  // A little arc when it flies between the desktop and the mouth.
  if (cr.from !== cr.to) y -= Math.sin(k * Math.PI) * Math.min(60, Math.hypot(b.x - a.x, b.y - a.y) * 0.35);
  let alpha = 1;
  let rot = 0;
  if (cr.from === 'mouth' && cr.to === 'mouth') {
    // Held: bobs with the pet's steps.
    y += Math.sin(now / 130) * height * 0.012;
    rot = Math.sin(now / 260) * 0.08;
  }
  if (cr.to === 'mouth') {
    // Hangs just below the mouth.
    y += size * 0.45 * k;
  }
  if (cr.fade) {
    size *= 1 - 0.55 * k;
    alpha = 1 - ease((k - 0.6) / 0.4);
  }
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const ratio = img.width / img.height || 1;
  const iw = ratio >= 1 ? size : size * ratio, ih = ratio >= 1 ? size / ratio : size;
  ctx.shadowColor = 'rgba(40, 20, 30, 0.35)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 2;
  ctx.drawImage(img, -iw / 2, -ih / 2, iw, ih);
  ctx.restore();
}
