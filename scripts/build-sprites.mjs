// Builds the built-in pet packs (Kiara and Eren) from the pixel-art sprite
// sheets in assets/source/v2. Each pack is an atlas PNG plus a pet.json that
// lists every frame and every animation (frame order, speed, and how it
// moves).
//
//   npm run sprites            build the packs
//   npm run sprites -- --review  also write review sheets to assets/source/v2/review
//
// The three sheets were drawn at different sizes, so every frame is scaled
// to the same cat size (sheet 2 is the reference), then doubled with crisp
// pixels so the art stays sharp on Retina screens. All frames of one
// animation share one canvas, lined up on the same floor line and body
// centre, so a cycle plays in place without jitter.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { loadPng, savePng, scale } from './extract-lib.mjs';
import { anchors, crop, segment } from './sheet-lib.mjs';

const root = path.resolve(import.meta.dirname, '..');
const src = path.join(root, 'assets/source/v2');
const review = process.argv.includes('--review');

// ------------------------------------------------------------------ sheets

const EXPECTED = {
  1: [8, 10, 10, 9, 9, 8, 10, 10, 9, 8],
  2: [8, 8, 8, 8, 8, 8, 8, 8, 7],
  3: [10, 10, 10, 10, 10, 10, 6, 7],
};
const sheets = {};
for (const n of [1, 2, 3]) {
  const png = loadPng(path.join(src, `sheet${n}.png`));
  const rows = segment(png);
  const counts = rows.map((r) => r.length);
  if (JSON.stringify(counts) !== JSON.stringify(EXPECTED[n])) {
    throw new Error(`sheet${n}.png: expected rows of ${EXPECTED[n].join(',')} drawings, found ${counts.join(',')}. Was the sheet changed?`);
  }
  sheets[n] = { png, rows };
}

// Where each cat is on each sheet.
//  sheet 1: one cat per row block (rows named below), columns as drawn
//  sheet 2: Eren in columns 0-3, Kiara in 4-7 (rows 0-7)
//  sheet 3: Kiara in columns 0-4, Eren in 5-9 (rows 0-5)
const LAYOUT = {
  eren: { s1: { sit: 0, move: 1, rest: 2, misc: 3, misc2: 4 }, s2: 0, s3: 5 },
  kiara: { s1: { sit: 5, move: 6, rest: 7, misc: 8 }, s2: 4, s3: 0 },
};

/** A frame on a sheet: "2:3.1" = sheet 2, row 3, this cat's column 1; "1:rest.5" = sheet 1, row block "rest", column 5. */
function locate(cat, ref) {
  const [s, rest] = ref.split(':');
  const [row, col] = rest.split('.');
  const L = LAYOUT[cat];
  const sheet = Number(s);
  if (sheet === 1) return { sheet, row: L.s1[row], col: Number(col) };
  return { sheet, row: Number(row), col: Number(col) + (sheet === 2 ? L.s2 : L.s3) };
}

function rawFrame(cat, ref) {
  const { sheet, row, col } = locate(cat, ref);
  const box = sheets[sheet].rows[row]?.[col];
  if (!box) throw new Error(`${cat}: no drawing at ${ref}`);
  return { sheet, img: crop(sheets[sheet].png, box, { pad: 0 }) };
}

/** Nearest-neighbour upscale by a whole number. */
function upscale(img, k) {
  if (k === 1) return img;
  const out = new PNG({ width: img.width * k, height: img.height * k });
  for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) {
    const s = (((y / k) | 0) * img.width + ((x / k) | 0)) * 4, o = (y * out.width + x) * 4;
    out.data[o] = img.data[s]; out.data[o + 1] = img.data[s + 1]; out.data[o + 2] = img.data[s + 2]; out.data[o + 3] = img.data[s + 3];
  }
  return out;
}

/** Resize by any factor: crisp whole-number upscale first, then a box filter down to size. */
function resample(img, f) {
  const k = Math.max(1, Math.ceil(f - 1e-6));
  const up = upscale(img, k);
  return Math.abs(f - k) < 1e-6 ? up : scale(up, f / k);
}

const OUT_SCALE = 2; // final pixels per sheet-2 pixel

/** How much to scale each sheet so this cat is the same size on all of them (from its sitting-front height). */
function sheetFactors(cat) {
  const h = (ref) => rawFrame(cat, ref).img.height;
  const ref2 = h('2:3.0');
  return { 1: (ref2 / h('1:sit.0')) * OUT_SCALE, 2: OUT_SCALE, 3: (ref2 / h('3:0.0')) * OUT_SCALE };
}

// -------------------------------------------------------------- animations
//
// Each animation lists its drawings (`f`, as [ref, facing]) and the order to
// play them in (`seq`, indexes into `f`; defaults to each once). `stride` is
// how far, in cat heights, one loop of a walk or run carries the cat: the
// renderer then picks frames from the distance travelled so paws don't slide.

function catAnimations(cat) {
  const K = cat === 'kiara';
  const sleep = [0, 1, 2, 3].map((i) => [`3:4.${i}`, 'right']);
  return {
    // Sheet 2, row 3: the cats sitting. Eren: 0-1 eyes open, 2-3 closing.
    // Kiara: 0 eyes open, 1-2 a wink, 3 eyes half closed.
    idle: K
      ? {
        f: [['2:3.0', 'front'], ['2:3.3', 'front']],
        seq: [...Array(22).fill(0), 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1],
        fps: 4, loop: true, motion: 'breathe',
      }
      : {
        f: [0, 1, 2, 3].map((i) => [`2:3.${i}`, 'front']),
        seq: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 2, 3, 3, 2, 0, 0, 0, 0, 1, 1, 1, 1],
        fps: 4, loop: true, motion: 'breathe',
      },
    blink: K
      ? { f: [['2:3.3', 'front']], fps: 1, loop: true, motion: 'breathe' }
      : { f: [['2:3.2', 'front'], ['2:3.3', 'front']], seq: [0, 1, 1, 0], fps: 6, loop: true, motion: 'breathe' },
    sit: { f: [['2:3.0', 'front']], fps: 1, loop: true, motion: 'breathe' },
    happy: { f: [['2:3.2', 'front'], ['2:3.3', 'front']], seq: [1, 1, 1, 0, 1, 1, 1, 1], fps: 1.5, loop: true, motion: 'purr' },
    walk: {
      f: [0, 1, 2, 3, 4].map((i) => [`3:1.${i}`, 'left']),
      fps: 7, loop: true, motion: 'none', stride: 0.62,
    },
    run: {
      f: [0, 1, 2, 3, 4].map((i) => [`3:2.${i}`, 'left']),
      fps: 11, loop: true, motion: 'none', stride: 1.15,
    },
    sleep: { f: sleep, seq: [0, 0, 1, 1, 2, 2, 3, 3, 2, 2, 1, 1], fps: 1.2, loop: true, motion: 'sleep' },
    fallAsleep: {
      // Eyes get heavy, curl into a loaf, lie down, sleep.
      f: [['2:3.2', 'front'], ['1:rest.8', 'left'], ['1:rest.9', 'left'], sleep[0]],
      fps: 1.6, loop: false, motion: 'settle', next: 'sleep',
    },
    wake: {
      f: [sleep[0], ['3:4.4', 'right'], ['1:rest.8', 'left']],
      fps: 2.2, loop: false, motion: 'settle', next: 'stretch',
    },
    jump: {
      f: (K ? ['3:5.3', '3:5.1', '3:5.0'] : ['3:5.2', '3:5.1', '3:5.0']).map((r) => [r, 'right']),
      fps: 4.5, loop: false, motion: 'none',
    },
    fall: { f: [['3:5.0', 'right']], fps: 1, loop: true, motion: 'none' },
    drag: { f: [['1:misc.4', 'right']], fps: 1, loop: true, motion: 'dangle' },
    stretch: {
      f: [0, 1, 2, 3].map((i) => [`2:7.${i}`, 'left']),
      seq: [0, 1, 2, 2, 3], fps: 2.8, loop: false, motion: 'none', next: 'idle',
    },
    play: {
      f: (K ? ['1:misc.2', '1:misc.0'] : ['1:misc.2', '1:misc2.2']).map((r) => [r, 'left']),
      seq: [0, 0, 1, 0, 1, 1], fps: 3, loop: true, motion: 'none',
    },
    lookAround: {
      f: [['3:0.0', 'front'], ['3:0.4', 'front'], ['3:3.4', 'left']],
      seq: [0, 1, 1, 0, 2, 2, 0], fps: 0.9, loop: true, motion: 'breathe',
    },
    lookUp: { f: [['3:3.1', K ? 'right' : 'front']], fps: 1, loop: true, motion: 'breathe' },
    groom: {
      f: (K ? ['1:rest.5', '1:misc.6'] : ['1:rest.5', '1:rest.6']).map((r) => [r, 'left']),
      seq: [0, 1, 0, 1, 1, 0], fps: 2.5, loop: true, motion: 'groom',
    },
    roll: { f: [0, 1, 2, 3].map((i) => [`2:6.${i}`, 'front']), seq: [0, 1, 2, 3, 2, 1], fps: 3, loop: true, motion: 'none' },
  };
}

// Extra rows drawn on the review sheet, to compare cycles from different sheets.
const CANDIDATES = (K) => ({
  'walk (sheet 2)': [0, 1, 2, 3].map((i) => [`2:1.${i}`, 'right']),
  'walk (sheet 1)': [0, 1, 2, 3, 4, 5].map((i) => [`1:move.${i}`, 'left']),
  'run (sheet 2)': [0, 1, 2, 3].map((i) => [`2:2.${i}`, 'right']),
  'run (sheet 1)': [6, 7, 8, 9].map((i) => [`1:move.${i}`, 'left']),
  'play (sheet 2)': [0, 1, 2, 3].map((i) => [`2:5.${i}`, K ? 'right' : 'right']),
  'sleep (sheet 2)': [0, 1, 2, 3].map((i) => [`2:4.${i}`, 'left']),
});

// ------------------------------------------------------------------ build

/** Put the frames of one animation on one shared canvas size, feet on the floor line, body centres lined up. */
function layoutFrames(imgs) {
  const a = imgs.map((im) => ({ im, ...anchors(im) }));
  const left = Math.max(...a.map((f) => f.massX));
  const right = Math.max(...a.map((f) => f.im.width - f.massX));
  const half = Math.ceil(Math.max(left, right)) + 2;
  const H = Math.max(...a.map((f) => f.bottom + 1)) + 2;
  return a.map((f) => {
    const out = new PNG({ width: half * 2, height: H });
    const dx = Math.round(half - f.massX), dy = H - 1 - f.bottom;
    for (let y = 0; y < f.im.height; y++) for (let x = 0; x < f.im.width; x++) {
      const tx = x + dx, ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= out.width || ty >= out.height) continue;
      const s = (y * f.im.width + x) * 4, o = (ty * out.width + tx) * 4;
      out.data[o] = f.im.data[s]; out.data[o + 1] = f.im.data[s + 1]; out.data[o + 2] = f.im.data[s + 2]; out.data[o + 3] = f.im.data[s + 3];
    }
    return out;
  });
}

function packAtlas(images, W = 2048) {
  const gap = 2;
  let x = 0, y = 0, rowH = 0;
  const rects = {};
  const sorted = Object.entries(images).sort((a, b) => b[1].height - a[1].height);
  for (const [name, im] of sorted) {
    if (x + im.width > W) { x = 0; y += rowH + gap; rowH = 0; }
    rects[name] = { x, y, w: im.width, h: im.height };
    x += im.width + gap;
    rowH = Math.max(rowH, im.height);
  }
  const atlas = new PNG({ width: W, height: y + rowH });
  for (const [name, im] of Object.entries(images)) PNG.bitblt(im, atlas, 0, 0, im.width, im.height, rects[name].x, rects[name].y);
  return { atlas, rects };
}

function buildPet(id, displayName, extra) {
  const factors = sheetFactors(id);
  const cache = new Map();
  const frameImg = (ref) => {
    if (!cache.has(ref)) {
      const { sheet, img } = rawFrame(id, ref);
      cache.set(ref, resample(img, factors[sheet]));
    }
    return cache.get(ref);
  };

  const images = {};
  const frames = {};
  const animations = {};
  const defs = catAnimations(id);
  for (const [anim, def] of Object.entries(defs)) {
    const laid = layoutFrames(def.f.map(([ref]) => frameImg(ref)));
    const names = laid.map((im, i) => {
      const name = `${anim}_${i}`;
      images[name] = im;
      frames[name] = { facing: def.f[i][1] };
      return name;
    });
    const seq = def.seq ?? names.map((_, i) => i);
    const out = { frames: seq.map((i) => names[i]), fps: def.fps, loop: def.loop, motion: def.motion };
    if (def.next) out.next = def.next;
    if (def.stride) out.stride = def.stride;
    animations[anim] = out;
  }

  const { atlas, rects } = packAtlas(images);
  for (const [name, r] of Object.entries(rects)) frames[name] = { ...r, facing: frames[name].facing };
  const pack = {
    id, name: displayName, species: 'cat', source: 'builtin',
    atlas: 'atlas.png', baseHeight: rects.sit_0.h, frames, animations, ...extra,
  };
  const dir = path.join(root, 'assets/pets', id);
  fs.mkdirSync(dir, { recursive: true });
  savePng(path.join(dir, 'atlas.png'), atlas);
  fs.writeFileSync(path.join(dir, 'pet.json'), JSON.stringify(pack, null, 2));
  savePng(path.join(dir, 'portrait.png'), scale(images.sit_0, 64 / images.sit_0.height));
  console.log(`built ${id}: ${Object.keys(frames).length} frames in ${Object.keys(animations).length} animations, atlas ${atlas.width}x${atlas.height}`);

  if (review) {
    const rows = Object.entries(defs).map(([anim, def]) => [anim, laidRow(def.f.map(([ref]) => frameImg(ref)))]);
    for (const [label, f] of Object.entries(CANDIDATES(id === 'kiara'))) rows.push([label, laidRow(f.map(([ref]) => frameImg(ref)))]);
    writeReview(path.join(src, 'review', `${id}.png`), rows);
  }
  return { factors };
}

function laidRow(imgs) { return layoutFrames(imgs); }

/** A contact sheet: one animation per row on a light background, with the floor line drawn. */
function writeReview(file, rows) {
  const k = 0.5;
  const scaled = rows.map(([label, imgs]) => [label, imgs.map((im) => scale(im, k))]);
  const W = Math.max(...scaled.map(([, imgs]) => imgs.reduce((s, im) => s + im.width + 8, 8)));
  const H = scaled.reduce((s, [, imgs]) => s + Math.max(...imgs.map((im) => im.height)) + 12, 0);
  const out = new PNG({ width: W, height: H });
  out.data.fill(255);
  let y = 0, band = 0;
  for (const [, imgs] of scaled) {
    const rh = Math.max(...imgs.map((im) => im.height)) + 12;
    const tint = band++ % 2 ? [226, 238, 248] : [240, 246, 252];
    for (let yy = y; yy < y + rh; yy++) for (let xx = 0; xx < W; xx++) { const o = (yy * W + xx) * 4; out.data[o] = tint[0]; out.data[o + 1] = tint[1]; out.data[o + 2] = tint[2]; }
    let x = 8;
    for (const im of imgs) {
      const oy = y + rh - 6 - im.height;
      for (let yy = 0; yy < im.height; yy++) for (let xx = 0; xx < im.width; xx++) {
        const s = (yy * im.width + xx) * 4, a = im.data[s + 3] / 255;
        const o = ((oy + yy) * W + x + xx) * 4;
        for (let c = 0; c < 3; c++) out.data[o + c] = im.data[s + c] * a + out.data[o + c] * (1 - a);
      }
      // Frame outline and floor line
      for (let xx = 0; xx < im.width; xx++) { const o = ((y + rh - 6) * W + x + xx) * 4; out.data[o] = 230; out.data[o + 1] = 90; out.data[o + 2] = 90; }
      x += im.width + 8;
    }
    y += rh;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  savePng(file, out);
}

buildPet('kiara', 'Kiara', {
  traits: ['Ginger cat', 'Sweet & curious'], defaultPersonality: 'curious',
  palette: ['#f3a542', '#d9782c', '#7a3d1d', '#f6c6c9', '#8fae4a'],
});
buildPet('eren', 'Eren', {
  traits: ['Black tabby', 'Calm & cool, a little grumpy'], defaultPersonality: 'lazy',
  palette: ['#6f5b4c', '#4b3c33', '#2c221e', '#d9b48a', '#d98a2b'],
});

// ------------------------------------------------------------- pair art
//
// Both cats together, shown when they meet: sitting cheek to cheek when
// awake, curled up together when asleep. Same scale as the packs.
const pairDir = path.join(root, 'assets/pets/_pairs');
fs.mkdirSync(pairDir, { recursive: true });
const pairOf = (row, col) => upscale(crop(sheets[2].png, sheets[2].rows[row][col], { pad: 2 }), OUT_SCALE);
savePng(path.join(pairDir, 'kiara-eren-nuzzle.png'), pairOf(8, 1));
savePng(path.join(pairDir, 'kiara-eren-cuddle.png'), pairOf(8, 6));
fs.writeFileSync(path.join(pairDir, 'pairs.json'), JSON.stringify([
  { pets: ['kiara', 'eren'], awake: 'kiara-eren-nuzzle.png', asleep: 'kiara-eren-cuddle.png', left: 'eren' },
], null, 2));
console.log('built pair art');
