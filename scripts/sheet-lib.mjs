// Finds the separate drawings on a transparent sprite sheet and cleans them.
//
// The sheets in assets/source/v2 already have transparent backgrounds, but
// the background removal left two kinds of dirt: nearly invisible pixels
// (alpha 1-10) that still carry the old key colour (pure red), and stray
// specks between the cats. segment() finds each drawing as one group of
// pixels (fur tufts, whiskers and toys that float a few pixels away are
// joined to the cat they belong to); crop() cuts one out cleanly.
import { PNG } from 'pngjs';

const SOLID = 48; // alpha that counts as part of a drawing

/** Drawings on the sheet: bounding boxes in sheet pixels, top to bottom, left to right. */
export function segment(src, { minArea = 900, join = 7 } = {}) {
  const { width: w, height: h, data } = src;
  const solid = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) solid[k] = data[k * 4 + 3] >= SOLID ? 1 : 0;

  // Connected groups of solid pixels (8-neighbour).
  const label = new Int32Array(w * h).fill(-1);
  const boxes = [];
  for (let k = 0; k < w * h; k++) {
    if (!solid[k] || label[k] >= 0) continue;
    const id = boxes.length;
    const b = { x0: w, y0: h, x1: 0, y1: 0, area: 0 };
    const st = [k];
    label[k] = id;
    while (st.length) {
      const c = st.pop();
      const x = c % w, y = (c / w) | 0;
      b.area++;
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (solid[n] && label[n] < 0) { label[n] = id; st.push(n); }
      }
    }
    boxes.push(b);
  }

  // Join small bits to a big neighbour whose box they touch (within `join` px).
  let groups = boxes.map((b) => ({ ...b }));
  const near = (a, b) => a.x0 - join <= b.x1 && b.x0 - join <= a.x1 && a.y0 - join <= b.y1 && b.y0 - join <= a.y1;
  let changed = true;
  while (changed) {
    changed = false;
    groups.sort((a, b) => b.area - a.area);
    for (let i = 0; i < groups.length && !changed; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i], b = groups[j];
        // Two big drawings never merge (two cats standing close); a small piece joins a big one.
        if (b.area > minArea * 4 && a.area > minArea * 4) continue;
        if (!near(a, b)) continue;
        a.x0 = Math.min(a.x0, b.x0); a.y0 = Math.min(a.y0, b.y0); a.x1 = Math.max(a.x1, b.x1); a.y1 = Math.max(a.y1, b.y1);
        a.area += b.area;
        groups.splice(j, 1);
        changed = true;
        break;
      }
    }
  }
  groups = groups.filter((g) => g.area >= minArea);

  // Rows: drawings whose vertical spans overlap a lot share a row.
  groups.sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const rows = [];
  for (const g of groups) {
    const cy = (g.y0 + g.y1) / 2;
    const row = rows.find((r) => Math.abs(r.cy - cy) < Math.min(r.h, g.y1 - g.y0) * 0.45);
    if (row) { row.items.push(g); row.cy = row.items.reduce((s, i) => s + (i.y0 + i.y1) / 2, 0) / row.items.length; }
    else rows.push({ cy, h: g.y1 - g.y0, items: [g] });
  }
  rows.sort((a, b) => a.cy - b.cy);
  for (const r of rows) r.items.sort((a, b) => a.x0 - b.x0);
  return rows.map((r) => r.items);
}

/**
 * Cut one drawing out of the sheet: only the pixels connected to it (so a
 * neighbour's tail poking into the box is left behind), the invisible
 * key-colour pixels cleared, and the faint edge colours repaired.
 */
export function crop(src, box, { pad = 3 } = {}) {
  const { x0, y0, x1, y1 } = box;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const a = (x, y) => src.data[((y0 + y) * src.width + (x0 + x)) * 4 + 3];
  // Pixels that belong: solid ones connected to the biggest solid group in the box,
  // plus anything within a few pixels of them (soft edges, whiskers).
  const lab = new Int32Array(bw * bh).fill(-1);
  const sizes = [];
  for (let k = 0; k < bw * bh; k++) {
    if (lab[k] >= 0 || a(k % bw, (k / bw) | 0) < SOLID) continue;
    const id = sizes.length; let n = 0; const st = [k]; lab[k] = id;
    while (st.length) {
      const c = st.pop(); n++;
      const x = c % bw, y = (c / bw) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const nk = ny * bw + nx;
        if (lab[nk] < 0 && a(nx, ny) >= SOLID) { lab[nk] = id; st.push(nk); }
      }
    }
    sizes.push(n);
  }
  const biggest = Math.max(...sizes);
  const keepIds = new Set(sizes.map((s, i) => (s >= biggest * 0.02 || s >= 40 ? i : -1)).filter((i) => i >= 0));
  // Grow the kept area by 3 px so soft edges stay.
  const keep = new Uint8Array(bw * bh);
  for (let k = 0; k < bw * bh; k++) if (lab[k] >= 0 && keepIds.has(lab[k])) keep[k] = 1;
  for (let pass = 0; pass < 3; pass++) {
    const next = keep.slice();
    for (let k = 0; k < bw * bh; k++) {
      if (keep[k]) continue;
      const x = k % bw, y = (k / bw) | 0;
      if ((x > 0 && keep[k - 1]) || (x < bw - 1 && keep[k + 1]) || (y > 0 && keep[k - bw]) || (y < bh - 1 && keep[k + bw])) next[k] = 1;
    }
    keep.set(next);
  }

  const out = new PNG({ width: bw + pad * 2, height: bh + pad * 2 });
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    if (!keep[y * bw + x]) continue;
    const s = ((y0 + y) * src.width + (x0 + x)) * 4;
    const o = ((y + pad) * out.width + (x + pad)) * 4;
    let al = src.data[s + 3];
    if (al < 14) continue; // the invisible key-colour dust
    let r = src.data[s], g = src.data[s + 1], b = src.data[s + 2];
    // Faint edge pixels often keep the key colour: take the colour of the nearest solid pixel instead.
    if (al < 160 && r > 200 && g < 70 && b < 70) {
      const c = nearestSolid(src, x0 + x, y0 + y);
      if (c) [r, g, b] = c;
    }
    out.data[o] = r; out.data[o + 1] = g; out.data[o + 2] = b; out.data[o + 3] = al;
  }
  return out;
}

function nearestSolid(src, x, y) {
  for (let rad = 1; rad <= 4; rad++) for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= src.width || ny >= src.height) continue;
    const i = (ny * src.width + nx) * 4;
    if (src.data[i + 3] >= 200) return [src.data[i], src.data[i + 1], src.data[i + 2]];
  }
  return null;
}

/** The bottom-most solid row and the horizontal centre of mass of the bottom third (where the feet are). */
export function anchors(img) {
  let bottom = 0, sx = 0, n = 0, tsx = 0, tn = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (img.data[(y * img.width + x) * 4 + 3] >= 128) { bottom = Math.max(bottom, y); tsx += x; tn++; }
  }
  for (let y = Math.floor(bottom * 0.66); y <= bottom; y++) for (let x = 0; x < img.width; x++) {
    if (img.data[(y * img.width + x) * 4 + 3] >= 128) { sx += x; n++; }
  }
  return { bottom, feetX: n ? sx / n : img.width / 2, massX: tn ? tsx / tn : img.width / 2 };
}
