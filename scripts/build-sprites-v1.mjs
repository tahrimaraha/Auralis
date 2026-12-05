// Builds the built-in pet packs (Kiara and Eren) from the illustrated
// character sheets in assets/source. Each pack is an atlas PNG plus a
// pet.json that describes frames, animations and how each one moves.
//
//   npm run sprites
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { loadPng, savePng, cutout, scale } from './extract-lib.mjs';

const root = path.resolve(import.meta.dirname, '..');
// The first version of the packs, from the two illustrated character sheets.
// Kept for reference; `npm run sprites` now builds from assets/source/v2.
const light = loadPng(path.join(root, 'assets/source/kiara-eren-light.png'));
const dark = loadPng(path.join(root, 'assets/source/kiara-eren-dark.png'));

// Crop boxes [x0, y0, x1, y1] measured on the 1312x1199 sheets.
const SHEETS = {
  kiara: {
    light: {
      sitFront: [25, 280, 200, 442], walk: [282, 268, 528, 442], run: [560, 285, 790, 428],
      sitHappy: [838, 282, 992, 442], sleep: [1045, 300, 1252, 442], jump: [18, 468, 222, 627],
      stretch: [278, 488, 548, 627], play: [562, 482, 802, 627], lookUp: [828, 462, 992, 627],
      roll: [1028, 468, 1292, 627],
    },
    dark: { idle: [5, 292, 152, 485], blink: [343, 298, 483, 485] },
    darkOpts: {},
  },
  eren: {
    light: {
      sitFront: [22, 652, 218, 812], walk: [262, 648, 502, 812], run: [555, 650, 802, 808],
      sitHappy: [838, 652, 1012, 812], sleep: [1058, 690, 1278, 812], jump: [12, 832, 218, 992],
      stretch: [268, 838, 542, 988], play: [572, 848, 792, 992], lookUp: [838, 832, 1012, 988],
      groom: [1088, 838, 1272, 992],
    },
    dark: { idle: [163, 305, 335, 485], blink: [488, 312, 635, 485] },
    darkOpts: { shadow: false, threshold: 30 },
  },
};
const PAIRS = { nuzzle: [412, 1008, 702, 1168], cuddle: [8, 1012, 392, 1168] };

// Which way each drawing faces, so the renderer knows when to mirror it.
const FACING = {
  walk: 'right', run: 'right', jump: 'right', stretch: 'right', play: 'right', roll: 'right',
  sleep: 'right', groom: 'right',
};

// Animations are built from the poses. `motion` names a procedural
// movement layered on top by the renderer (breathing, gait bounce, etc.).
function animations(has) {
  const a = {
    idle: { frames: ['idle', 'idle', 'idle', 'idle', 'idle', 'idle', 'idle', 'idle', 'idle', 'blink'], fps: 3, loop: true, motion: 'breathe' },
    blink: { frames: ['blink'], fps: 3, loop: true, motion: 'breathe' },
    sit: { frames: ['sitFront'], fps: 2, loop: true, motion: 'breathe' },
    happy: { frames: ['sitHappy'], fps: 2, loop: true, motion: 'purr' },
    walk: { frames: ['walk'], fps: 8, loop: true, motion: 'gait' },
    run: { frames: ['run'], fps: 12, loop: true, motion: 'gallop' },
    sleep: { frames: ['sleep'], fps: 1, loop: true, motion: 'sleep' },
    fallAsleep: { frames: ['sitHappy', 'sleep'], fps: 0.8, loop: false, motion: 'settle', next: 'sleep' },
    wake: { frames: ['sleep', 'blink'], fps: 1.4, loop: false, motion: 'settle', next: 'stretch' },
    jump: { frames: ['jump'], fps: 4, loop: true, motion: 'none' },
    stretch: { frames: ['stretch'], fps: 1, loop: false, motion: 'stretch', duration: 1800, next: 'idle' },
    play: { frames: ['play'], fps: 6, loop: true, motion: 'swat' },
    lookAround: { frames: ['sitFront', 'lookUp', 'sitFront', 'idle'], fps: 0.9, loop: true, motion: 'breathe' },
    lookUp: { frames: ['lookUp'], fps: 1, loop: true, motion: 'breathe' },
    groom: has.groom
      ? { frames: ['groom'], fps: 4, loop: true, motion: 'groom' }
      : { frames: ['sitHappy'], fps: 4, loop: true, motion: 'groom' },
    roll: has.roll
      ? { frames: ['roll'], fps: 2, loop: true, motion: 'roll' }
      : { frames: ['play'], fps: 2, loop: true, motion: 'roll' },
    drag: { frames: ['jump'], fps: 4, loop: true, motion: 'dangle' },
    fall: { frames: ['jump'], fps: 4, loop: true, motion: 'none' },
  };
  return a;
}

function packAtlas(images) {
  // Simple shelf packer.
  const W = 1024, gap = 2; let x = 0, y = 0, rowH = 0; const rects = {};
  const sorted = Object.entries(images).sort((a, b) => b[1].height - a[1].height);
  for (const [name, im] of sorted) {
    if (x + im.width > W) { x = 0; y += rowH + gap; rowH = 0; }
    rects[name] = { x, y, w: im.width, h: im.height };
    x += im.width + gap; rowH = Math.max(rowH, im.height);
  }
  const H = y + rowH;
  const atlas = new PNG({ width: W, height: H });
  for (const [name, im] of Object.entries(images)) {
    const r = rects[name];
    PNG.bitblt(im, atlas, 0, 0, im.width, im.height, r.x, r.y);
  }
  return { atlas, rects };
}

function buildPet(id, info, displayName, extra) {
  const images = {};
  for (const [pose, box] of Object.entries(info.light)) images[pose] = cutout(light, box);
  const darkIdle = cutout(dark, info.dark.idle, info.darkOpts);
  const darkBlink = cutout(dark, info.dark.blink, info.darkOpts);
  // The dark sheet is drawn bigger. Match it to the light sheet's sitting height.
  const f = images.sitFront.height / darkIdle.height;
  images.idle = scale(darkIdle, f);
  images.blink = scale(darkBlink, f);

  const { atlas, rects } = packAtlas(images);
  const frames = {};
  for (const [name, r] of Object.entries(rects)) frames[name] = { ...r, facing: FACING[name] ?? 'front' };
  const has = { groom: !!images.groom, roll: !!images.roll };
  const pack = {
    id, name: displayName, species: 'cat', source: 'builtin',
    atlas: 'atlas.png', baseHeight: images.sitFront.height, frames,
    animations: animations(has), ...extra,
  };
  const dir = path.join(root, 'assets/pets', id);
  fs.mkdirSync(dir, { recursive: true });
  savePng(path.join(dir, 'atlas.png'), atlas);
  fs.writeFileSync(path.join(dir, 'pet.json'), JSON.stringify(pack, null, 2));
  // Small portrait for menus and the extension.
  savePng(path.join(dir, 'portrait.png'), scale(images.idle, 64 / images.idle.height));
  console.log(`built ${id}: ${Object.keys(frames).length} poses, atlas ${atlas.width}x${atlas.height}`);
}

buildPet('kiara', SHEETS.kiara, 'Kiara', {
  traits: ['Ginger cat', 'Sweet & curious'], defaultPersonality: 'curious',
  palette: ['#f3a542', '#d9782c', '#7a3d1d', '#f6c6c9', '#8fae4a'],
});
buildPet('eren', SHEETS.eren, 'Eren', {
  traits: ['Black tabby', 'Calm & cool, a little grumpy'], defaultPersonality: 'lazy',
  palette: ['#6f5b4c', '#4b3c33', '#2c221e', '#d9b48a', '#d98a2b'],
});

// Shared art of both cats together, used when they meet.
const pairDir = path.join(root, 'assets/pets/_pairs');
fs.mkdirSync(pairDir, { recursive: true });
for (const [name, box] of Object.entries(PAIRS)) savePng(path.join(pairDir, `kiara-eren-${name}.png`), cutout(light, box));
fs.writeFileSync(path.join(pairDir, 'pairs.json'), JSON.stringify([
  { pets: ['kiara', 'eren'], awake: 'kiara-eren-nuzzle.png', asleep: 'kiara-eren-cuddle.png', left: 'kiara' },
], null, 2));
console.log('built pair art');
