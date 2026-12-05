// Pixel-art pet generator. Draws a full set of animation frames (real leg
// cycles for walking and running, not a stretched photo) from a "look":
// fur colours, pattern, eye colour, ears and build. The photo pipeline
// fills the look in from the user's pictures. Runs entirely on this device.
import type { AnimationDef, AnimName, FrameRect, PetPack, TemplateLook } from '../../shared/types';

const N = 32; // frame size in art pixels
const UP = 4; // atlas scale

type Ellipse = [number, number, number, number];
type Seg = [number, number, number, number];

interface Pose {
  body: Ellipse[];
  head: { cx: number; cy: number; r: number };
  front?: boolean;
  eyes?: 'open' | 'closed' | 'happy' | 'wide';
  eyeDY?: number;
  legs?: Seg[];
  tail?: Array<[number, number]>;
  tongue?: [number, number];
  ball?: [number, number];
  collar?: boolean;
}

// Part ids in the drawing buffer.
const BODY = 1, HEAD = 2, LEG = 3, TAIL = 4, EAR_IN = 5, EYE = 6, NOSE = 7, COLLAR = 8, LID = 9, TONGUE = 10, BALL = 11, SHINE = 12;
const FUR = new Set([BODY, HEAD, LEG, TAIL]);

function stand(k = 0, walk = false): Pose {
  const s = (o: number) => (walk ? Math.round(2 * Math.sin((k * Math.PI) / 2 + o)) : 0);
  const lift = (o: number) => (walk && Math.cos((k * Math.PI) / 2 + o) > 0.7 ? 1 : 0);
  const bob = walk ? k % 2 : 0;
  const legs: Seg[] = [
    [9, 23 + bob, 9 + s(0), 30 - lift(0)],
    [12, 23 + bob, 12 + s(Math.PI), 30 - lift(Math.PI)],
    [19, 23 + bob, 19 + s(Math.PI), 30 - lift(Math.PI)],
    [22, 23 + bob, 22 + s(0), 30 - lift(0)],
  ];
  const sway = walk ? (k % 2 ? 1 : -1) : 0;
  return {
    body: [[15.5, 20.5 + bob, 8.5, 4.2]],
    head: { cx: 24, cy: 14.5 + bob, r: 4.6 },
    legs,
    tail: [[8, 19 + bob], [6, 17], [5, 14], [5 + sway, 11], [6 + sway, 9]],
    collar: true,
  };
}

function run(k: number): Pose {
  const open = k % 2 === 0;
  const up = k === 2 ? -1 : 0;
  return {
    body: [[15.5, 20 + up, 9.5, 3.6]],
    head: { cx: 25, cy: 15 + up, r: 4.5 },
    legs: open
      ? [[10, 22 + up, 4, 28], [12, 22 + up, 6, 29], [20, 22 + up, 26, 28], [22, 22 + up, 28, 29]]
      : [[10, 22 + up, 14, 29], [12, 22 + up, 15, 29], [20, 22 + up, 17, 29], [22, 22 + up, 18, 29]],
    tail: [[6, 19 + up], [4, 18], [2, 18 - (k % 2)]],
    eyes: 'open',
    collar: true,
  };
}

function sit(eyes: Pose['eyes'] = 'open', tailK = 0): Pose {
  return {
    front: true,
    body: [[15.5, 22.5, 5.2, 6], [12.5, 26.5, 5, 3.8]],
    head: { cx: 16.5, cy: 12.5, r: 5 },
    legs: [[14.5, 24, 14.5, 30], [18, 24, 18, 30]],
    tail: [[11, 30], [8, 30], [6, 29], [5 - tailK, 27]],
    eyes,
    collar: true,
  };
}

const POSES: Record<string, Pose> = {
  idle: stand(),
  blink: { ...stand(), eyes: 'closed' },
  sitFront: sit('open'),
  sitTail: sit('open', 1),
  sitHappy: sit('happy'),
  sitBlink: sit('closed'),
  lookUp: { ...sit('open'), head: { cx: 17, cy: 11.5, r: 5 }, eyeDY: -1 },
  walk1: stand(0, true), walk2: stand(1, true), walk3: stand(2, true), walk4: stand(3, true),
  run1: run(0), run2: run(1), run3: run(2), run4: run(3),
  sleep: {
    body: [[16, 26, 9.5, 4.5]], head: { cx: 23.5, cy: 25.5, r: 4.2 }, eyes: 'closed',
    tail: [[7, 28], [8, 30], [14, 30], [21, 30]],
  },
  jump: {
    body: [[16, 17, 8.5, 3.6]], head: { cx: 25, cy: 12, r: 4.5 }, eyes: 'wide',
    legs: [[20, 19, 26, 14], [22, 19, 28, 16], [10, 19, 5, 25], [12, 19, 7, 26]],
    tail: [[8, 17], [5, 18], [3, 21]], collar: true,
  },
  stretch: {
    body: [[12, 19, 5.5, 4], [19, 23, 5.5, 3.2]], head: { cx: 25.5, cy: 22, r: 4.2 }, eyes: 'closed',
    legs: [[21, 25, 28, 30], [20, 25, 26, 30], [9, 22, 9, 30], [12, 22, 12, 30]],
    tail: [[8, 17], [7, 13], [8, 9], [10, 7]],
  },
  play1: {
    body: [[14, 24, 8.5, 4]], head: { cx: 22, cy: 20, r: 4.6 }, eyes: 'wide',
    legs: [[9, 27, 9, 30], [12, 27, 12, 30], [19, 26, 25, 29]], tail: [[7, 22], [4, 19], [4, 16]], ball: [28.5, 28.5], collar: true,
  },
  play2: {
    body: [[14, 24, 8.5, 4]], head: { cx: 22, cy: 20, r: 4.6 }, eyes: 'wide',
    legs: [[9, 27, 9, 30], [12, 27, 12, 30], [19, 25, 24, 20]], tail: [[7, 22], [4, 20], [3, 17]], ball: [28.5, 28.5], collar: true,
  },
  groom1: { ...sit('closed'), head: { cx: 18, cy: 13.5, r: 5 }, legs: [[14.5, 24, 14.5, 30], [18, 23, 20, 16]], tongue: [21, 17] },
  groom2: { ...sit('closed'), head: { cx: 18, cy: 13.5, r: 5 }, legs: [[14.5, 24, 14.5, 30], [18, 23, 19, 18]] },
  roll: {
    body: [[16, 26, 8.5, 4]], head: { cx: 24, cy: 26, r: 4.2 }, eyes: 'happy',
    legs: [[11, 23, 10, 18], [14, 23, 15, 18], [19, 23, 18, 18], [21, 23, 23, 19]], tail: [[8, 27], [5, 26], [3, 24]],
  },
  drag: {
    front: true, body: [[16, 19, 4.5, 7]], head: { cx: 16, cy: 8, r: 4.8 }, eyes: 'wide',
    legs: [[13.5, 24, 13.5, 30], [18.5, 24, 18.5, 30], [13, 14, 12, 19], [19, 14, 20, 19]], tail: [[16, 25], [17, 28], [16, 31]],
  },
};

const FACING: Record<string, FrameRect['facing']> = {};
for (const [k, p] of Object.entries(POSES)) FACING[k] = p.front ? 'front' : 'right';

const ANIMS: Record<AnimName, AnimationDef> = {
  idle: { frames: ['idle', 'idle', 'idle', 'idle', 'idle', 'blink'], fps: 3, loop: true, motion: 'breathe' },
  blink: { frames: ['blink'], fps: 3, loop: true, motion: 'breathe' },
  sit: { frames: ['sitFront', 'sitFront', 'sitTail', 'sitFront', 'sitBlink', 'sitFront', 'sitTail'], fps: 2, loop: true, motion: 'breathe' },
  happy: { frames: ['sitHappy'], fps: 2, loop: true, motion: 'purr' },
  walk: { frames: ['walk1', 'walk2', 'walk3', 'walk4'], fps: 7, loop: true, motion: 'none' },
  run: { frames: ['run1', 'run2', 'run3', 'run4'], fps: 12, loop: true, motion: 'none' },
  sleep: { frames: ['sleep'], fps: 1, loop: true, motion: 'sleep' },
  fallAsleep: { frames: ['sitBlink', 'sleep'], fps: 0.8, loop: false, motion: 'settle', next: 'sleep' },
  wake: { frames: ['sleep', 'sitBlink'], fps: 1.4, loop: false, motion: 'settle', next: 'stretch' },
  jump: { frames: ['jump'], fps: 4, loop: true, motion: 'none' },
  stretch: { frames: ['stretch'], fps: 1, loop: false, motion: 'stretch', duration: 1800, next: 'idle' },
  play: { frames: ['play1', 'play2'], fps: 5, loop: true, motion: 'none' },
  lookAround: { frames: ['sitFront', 'lookUp', 'sitFront', 'sitTail'], fps: 0.9, loop: true, motion: 'breathe' },
  lookUp: { frames: ['lookUp'], fps: 1, loop: true, motion: 'breathe' },
  groom: { frames: ['groom1', 'groom2'], fps: 4, loop: true, motion: 'none' },
  roll: { frames: ['roll'], fps: 2, loop: true, motion: 'roll' },
  drag: { frames: ['drag'], fps: 4, loop: true, motion: 'dangle' },
  fall: { frames: ['jump'], fps: 4, loop: true, motion: 'none' },
};

// ------------------------------------------------------------------ drawing

function rasterize(pose: Pose, look: TemplateLook): Uint8Array {
  const buf = new Uint8Array(N * N);
  const set = (x: number, y: number, part: number, over = true) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= N || y >= N) return;
    if (over || !buf[y * N + x]) buf[y * N + x] = part;
  };
  const ellipse = ([cx, cy, rx, ry]: Ellipse, part: number) => {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) set(x, y, part);
    }
  };
  const line = (x1: number, y1: number, x2: number, y2: number, part: number, thick = 2) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2));
    for (let i = 0; i <= steps; i++) {
      const x = x1 + ((x2 - x1) * i) / steps, y = y1 + ((y2 - y1) * i) / steps;
      for (let a = 0; a < thick; a++) for (let b = 0; b < thick; b++) set(Math.floor(x - thick / 2 + a + 0.5), Math.floor(y - thick / 2 + b + 0.5), part);
    }
  };
  const bw = look.build === 'chonky' ? 1.1 : look.build === 'slim' ? 0.88 : 1;

  if (pose.tail) for (let i = 1; i < pose.tail.length; i++) line(...pose.tail[i - 1], ...pose.tail[i], TAIL, look.build === 'chonky' ? 3 : 2);
  for (const e of pose.body) ellipse([e[0], e[1], e[2] * bw, e[3] * (bw > 1 ? 1.08 : 1)], BODY);
  for (const l of pose.legs ?? []) line(l[0], l[1], l[2], l[3], LEG, look.build === 'chonky' ? 3 : 2);

  const { cx, cy, r } = pose.head;
  ellipse([cx, cy, r, r * 0.92], HEAD);
  // Ears
  const earTop = cy - r - (look.ears === 'pointy' ? 3 : look.ears === 'round' ? 1.5 : 0);
  const ear = (side: -1 | 1) => {
    const baseX = cx + side * (r - 2);
    if (look.ears === 'floppy') {
      line(cx + side * (r - 1), cy - r + 1, cx + side * (r + 0.5), cy + 1, HEAD, 2);
      return;
    }
    for (let y = Math.round(earTop); y <= cy - r + 2; y++) {
      const t = (y - earTop) / (cy - r + 2 - earTop || 1);
      const half = 0.5 + t * 1.8;
      for (let x = Math.round(baseX - half); x <= Math.round(baseX + half); x++) set(x, y, HEAD);
      if (t > 0.35 && t < 0.95) set(baseX, y, EAR_IN);
    }
  };
  ear(-1); ear(1);

  // Face
  const front = !!pose.front;
  const ey = Math.round(cy + (pose.eyeDY ?? 0) - 0.5);
  const eyesX = front ? [cx - 2.2, cx + 2.2] : [cx - 0.8, cx + 2.4];
  for (const ex of eyesX) {
    const x = Math.round(ex);
    switch (pose.eyes ?? 'open') {
      case 'closed': set(x - 1, ey + 1, LID); set(x, ey + 1, LID); break;
      case 'happy': set(x - 1, ey + 1, LID); set(x, ey, LID); set(x + 1, ey + 1, LID); break;
      case 'wide': set(x, ey, EYE); set(x, ey + 1, EYE); set(x + 1, ey, EYE); set(x + 1, ey + 1, EYE); set(x, ey, SHINE); break;
      default: set(x, ey, EYE); set(x, ey + 1, EYE); set(x, ey, SHINE);
    }
  }
  const nx = Math.round(front ? cx : cx + r - 0.6), ny = Math.round(cy + 1.5);
  set(nx, ny, NOSE);
  if (pose.tongue) set(pose.tongue[0], pose.tongue[1], TONGUE);
  if (pose.collar && look.collar) {
    const y = Math.round(cy + r * 0.92);
    for (let x = Math.round(cx - r + 1); x <= Math.round(cx + r - 1); x++) if (buf[y * N + x] === HEAD || buf[y * N + x] === BODY) set(x, y, COLLAR);
  }
  if (pose.ball) {
    ellipse([pose.ball[0], pose.ball[1], 2.2, 2.2], BALL);
  }
  return buf;
}

const hex = (h: string): [number, number, number] => {
  const v = h.replace('#', '');
  const n = parseInt(v.length === 3 ? v.split('').map((c) => c + c).join('') : v, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t)) as [number, number, number];

function colorize(buf: Uint8Array, look: TemplateLook, out: ImageData, ox: number) {
  const fur = hex(look.fur), sec = hex(look.secondary), belly = hex(look.belly);
  const outline = mix(mix(fur, sec, 0.5), [25, 15, 20], 0.75);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= N || y >= N ? 0 : buf[y * N + x]);
  // Head extent, for face-based patterns.
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const part = at(x, y);
    let c: [number, number, number] | null = null;
    if (FUR.has(part)) {
      c = fur;
      switch (look.pattern) {
        case 'tabby':
          if ((part === BODY || part === TAIL) && (x + (part === TAIL ? y : 0)) % 4 === 0) c = sec;
          if (part === HEAD && at(x, y - 2) !== HEAD && at(x, y - 1) === HEAD && x % 2 === 0) c = sec;
          if (part === LEG && y % 3 === 0 && y < 28) c = sec;
          break;
        case 'tuxedo':
          c = sec;
          if (part === BODY && at(x, y + 2) !== BODY) c = belly;
          if (part === LEG && at(x, y + 2) === 0) c = belly;
          if (part === HEAD && at(x, y + 2) !== HEAD && at(x, y - 3) === HEAD) c = belly;
          break;
        case 'patches': {
          const n = Math.sin(x * 0.9 + y * 0.45) + Math.sin(x * 0.37 - y * 0.8 + 1.7);
          if (n > 0.75) c = sec;
          if ((part === LEG && at(x, y + 2) === 0) || (part === BODY && at(x, y + 2) === 0)) c = belly;
          break;
        }
        case 'points':
          if (part === TAIL || (part === LEG && at(x, y + 3) === 0)) c = sec;
          if (part === HEAD && (at(x, y - 1) !== HEAD || at(x, y + 1) !== HEAD)) c = mix(fur, sec, 0.6);
          break;
        default:
      }
      // Soft underside shading.
      if (at(x, y + 1) === 0) c = mix(c, [40, 20, 30], 0.18);
      else if (at(x, y - 1) === 0) c = mix(c, [255, 255, 255], 0.12);
    } else {
      switch (part) {
        case EAR_IN: c = hex('#f4a7b5'); break;
        case EYE: c = hex(look.eye); break;
        case SHINE: c = [255, 255, 255]; break;
        case LID: c = outline; break;
        case NOSE: c = hex(look.nose); break;
        case TONGUE: c = hex('#ff8fa3'); break;
        case COLLAR: c = hex(look.collar ?? '#ff8fb1'); break;
        case BALL: c = (x + y) % 2 ? hex('#ff9ec4') : hex('#ff7aa8'); break;
        default:
          // Outline any empty pixel touching the pet.
          if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => at(x + dx, y + dy))) c = outline;
      }
    }
    if (!c) continue;
    for (let sy = 0; sy < UP; sy++) for (let sx = 0; sx < UP; sx++) {
      const i = ((y * UP + sy) * out.width + ox + x * UP + sx) * 4;
      out.data[i] = c[0]; out.data[i + 1] = c[1]; out.data[i + 2] = c[2]; out.data[i + 3] = 255;
    }
  }
}

/** Generate an atlas and pack for a pet with this look. */
export function generatePet(id: string, name: string, look: TemplateLook): { pack: PetPack; canvas: HTMLCanvasElement } {
  const names = Object.keys(POSES);
  const cell = N * UP;
  const canvas = document.createElement('canvas');
  canvas.width = cell * names.length;
  canvas.height = cell;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(canvas.width, canvas.height);
  const frames: Record<string, FrameRect> = {};
  let sitHeight = 0;
  names.forEach((n, i) => {
    const buf = rasterize(POSES[n], look);
    colorize(buf, look, img, i * cell);
    frames[n] = { x: i * cell, y: 0, w: cell, h: cell, facing: FACING[n] };
    if (n === 'sitFront') {
      let top = N;
      for (let k = 0; k < buf.length; k++) if (buf[k]) { top = Math.floor(k / N); break; }
      sitHeight = (N - top + 1) * UP;
    }
  });
  ctx.putImageData(img, 0, 0);
  // The cell is taller than the cat; scale so the sitting cat, not the cell, matches the chosen size.
  const pack: PetPack = {
    id, name, species: 'cat', source: 'template', atlas: 'atlas.png',
    baseHeight: sitHeight, frames, animations: ANIMS, look,
    palette: [look.fur, look.secondary, look.belly, look.eye],
  };
  return { pack, canvas };
}

export const DEFAULT_LOOK: TemplateLook = {
  fur: '#f2a654', secondary: '#c96f2d', belly: '#fff3e2', eye: '#7fae4a', nose: '#f08a9a',
  pattern: 'tabby', ears: 'pointy', build: 'normal', collar: '#ff8fb1',
};

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve) => canvas.toBlob(async (b) => resolve(new Uint8Array(await b!.arrayBuffer())), 'image/png'));
}
