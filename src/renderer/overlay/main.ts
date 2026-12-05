// The desktop overlay: a transparent full-screen canvas on one monitor.
// The main process sends the pets' state and the plants and photos to show;
// this page draws them (and the butterflies) and tells the main process when
// the mouse is over something, so that only those pixels catch clicks and
// everything else passes through to the apps underneath.
import '@fontsource/pixelify-sans/600.css';
import type { ItemView, PairArt, PetPack, PetSnapshot, WorldFrame } from '../../shared/types';
import { alphaOf, drawParticles, drawPet, drawWhole, forgetPack, hitTest, loadImage, loadPack, packUrl, type DrawResult, type LoadedPack } from '../lib/sprites';
import {
  drawButterfly, drawPhoto, drawPlant, findFlowers, hitItem, makeButterfly, startle, stepButterfly,
  type Butterfly, type DrawnItem, type LoadedItemImage, type PlantSpot,
} from '../lib/garden';
import { drawOcean, findSparkles } from '../lib/ocean';
import { butterflyFlutter, oceanWaves, speak, workSound } from '../lib/sounds';
import { drawMarks, drawWorker } from '../lib/worker';

const api = window.petverse;
const canvas = document.getElementById('stage') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
let bounds = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
let dpr = window.devicePixelRatio || 1;
/**
 * CSS pixels per screen point. Normally 1, but if the page was zoomed (the
 * dashboard shares this page's zoom setting) everything would be drawn at the
 * wrong size and place, so all drawing and mouse handling go through it.
 */
let zoom = 1;
const pt = (e: MouseEvent) => ({ x: e.clientX / zoom, y: e.clientY / zoom });
let frame: WorldFrame = { pets: [], t: 0 };
let received = 0;
const packs = new Map<string, LoadedPack>();
const pairImgs = new Map<string, { img: HTMLImageElement; alpha: ImageData | null }>();
let packList: PetPack[] = [];
let drawn: DrawResult[] = [];
let interactive = false;
let dragging = false;
let lastDraw = 0;
let lastStep = performance.now();
let bust = '';

// Plants and photos
let items: ItemView[] = [];
const itemImgs = new Map<string, LoadedItemImage>();
let drawnItems: DrawnItem[] = [];
let butterflies: Butterfly[] = [];
const rustle = new Map<string, number>();
let itemDrag: { id: string; dx: number; dy: number; x: number; y: number; moved: boolean; sx: number; sy: number } | null = null;
let mouse = { x: -1000, y: -1000 };
let rafPending = false;
/** Icons of files being carried by a pet, by id. */
const taskIcons = new Map<string, HTMLImageElement>();

function resize() {
  dpr = window.devicePixelRatio || 1;
  zoom = bounds.width > 0 ? window.innerWidth / bounds.width : 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  schedule();
}
window.addEventListener('resize', resize);
resize();

async function refreshPacks(list: PetPack[]) {
  packList = list;
  for (const p of list) {
    if (!packs.has(p.id)) loadPack(p, bust).then((lp) => packs.set(p.id, lp)).catch(console.warn);
  }
}

async function loadPairs() {
  try {
    const res = await fetch(packUrl('_pairs', 'pairs.json'));
    const pairs = (await res.json()) as PairArt[];
    for (const pr of pairs) for (const f of [pr.awake, pr.asleep]) {
      const img = await loadImage(packUrl('_pairs', f));
      pairImgs.set(f, { img, alpha: alphaOf(img) });
    }
  } catch { /* no pair art */ }
}

// The app's sound setting, for the garden's and the ocean's own sounds.
let sound = { enabled: true, volume: 0.6 };
api.getState().then((s) => { sound = s.settings.sound; refreshPacks(s.packs); });
api.onState((s) => { sound = s.settings.sound; refreshPacks(s.packs); });
api.overlay.onPackChanged((id) => {
  forgetPack(id);
  packs.delete(id);
  bust = String(Date.now());
  refreshPacks(packList);
});
api.overlay.onDisplay((d) => { bounds = d.bounds; resize(); syncButterflies(); });
api.overlay.onFrame((f) => {
  frame = f;
  received = performance.now();
  schedule();
});
api.overlay.onItems((list) => {
  items = list;
  for (const it of list) void loadItem(it);
  syncButterflies();
  schedule();
});
api.overlay.onSound((e) => {
  if (e.kind === 'meow' || e.kind === 'purr') void speak(e.kind, { files: e.files, species: e.species, volume: e.volume, petId: e.petId });
  else workSound(e.kind, e.volume);
});
api.overlay.onTaskIcon((t) => {
  if (!t.dataUrl) { taskIcons.delete(t.id); return; }
  loadImage(t.dataUrl).then((img) => { taskIcons.set(t.id, img); schedule(); }).catch(console.warn);
});
api.overlay.ready();
void loadPairs();

// ------------------------------------------------------------ the garden

const itemUrl = (file: string) => `petverse://item/${encodeURIComponent(file)}`;

async function loadItem(it: ItemView) {
  if (itemImgs.has(it.image)) return;
  try {
    const img = await loadImage(itemUrl(it.image));
    const alpha = alphaOf(img);
    itemImgs.set(it.image, {
      img, alpha,
      flowers: it.kind === 'plant' ? findFlowers(alpha, img.width, img.height) : it.kind === 'ocean' ? findSparkles(alpha, img.width, img.height) : [],
    });
    syncButterflies();
    schedule();
  } catch (e) { console.warn('item image', e); }
}

/** Items on this monitor, in local coordinates (with the drag applied). */
function localItems() {
  return items
    .map((it) => {
      const d = itemDrag?.id === it.id && itemDrag.moved ? { x: itemDrag.x, y: itemDrag.y } : { x: it.x - bounds.x, y: it.y - bounds.y };
      return { it, x: d.x, y: d.y };
    })
    .filter(({ x, y, it }) => x > -it.size * 3 && y > -10 && x < bounds.width + it.size * 3 && y < bounds.height + it.size + 10);
}

function plantSpots(): PlantSpot[] {
  return localItems()
    .filter(({ it }) => it.kind === 'plant')
    .map(({ it, x, y }) => {
      const li = itemImgs.get(it.image);
      if (!li) return { id: it.id, spots: [] };
      const h = it.size;
      const w = h * (li.img.width / li.img.height);
      return { id: it.id, spots: li.flowers.map((f) => ({ x: x - w / 2 + f.u * w, y: y - h + f.v * h })) };
    });
}

/** Keep each plant's butterflies in step with its setting. */
function syncButterflies() {
  const plants = localItems().filter(({ it }) => it.kind === 'plant');
  const want = new Map(plants.map(({ it }) => [it.id, Math.max(0, Math.min(6, it.butterflies))]));
  // Butterflies belong to the plant that brought them, wherever they are flying.
  const kept: Butterfly[] = [];
  for (const b of butterflies) {
    if (kept.filter((k) => k.owner === b.owner).length < (want.get(b.owner) ?? 0)) kept.push(b);
  }
  butterflies = kept;
  for (const { it, x, y } of plants) {
    const have = butterflies.filter((b) => b.owner === it.id).length;
    for (let i = have; i < (want.get(it.id) ?? 0); i++) {
      const b = makeButterfly(it.id, x + (Math.random() - 0.5) * 300, y - it.size - 80 - Math.random() * 120, 18 + Math.random() * 9);
      b.target = { plantId: it.id, spot: Math.floor(Math.random() * 8) };
      butterflies.push(b);
    }
  }
}

// ------------------------------------------------------------------ drawing

function schedule() {
  if (!rafPending) { rafPending = true; requestAnimationFrame(render); }
}

function predicted(p: PetSnapshot) {
  // Extrapolate between engine ticks so movement is smooth at 60 fps.
  const dt = Math.min(0.12, (performance.now() - received) / 1000);
  return { x: p.x + p.vx * dt - bounds.x, y: p.y + p.vy * dt - bounds.y, travel: p.x + p.vx * dt };
}

function render(ts: number) {
  rafPending = false;
  const pets = frame.pets.filter((p) => p.visible);
  const local = localItems();
  const flying = butterflies.some((b) => b.mode === 'fly');
  const moving = pets.some((p) => p.worker || p.vx || p.vy || ['walk', 'run', 'jump', 'fall', 'drag', 'play', 'roll', 'happy'].includes(p.anim) || p.particles.length) || !!itemDrag;
  const sleepy = pets.every((p) => p.sleeping);
  const garden = local.some(({ it }) => it.kind === 'plant' || it.kind === 'ocean');
  // Redraw rate follows what is on screen: smooth when moving, a trickle when sleeping.
  const fps = moving ? 60 : flying ? 45 : garden || butterflies.length ? 24 : sleepy ? 8 : 20;
  const alive = pets.length > 0 || garden || butterflies.length > 0;
  if (ts - lastDraw < 1000 / fps - 2) { if (alive) schedule(); return; }
  const dt = Math.min(0.1, (ts - lastStep) / 1000);
  lastStep = ts;
  lastDraw = ts;
  const now = Date.now();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, 0, 0);

  // Plants and photos sit behind the pets.
  drawnItems = [];
  for (const { it, x, y } of local.sort((a, b) => a.y - b.y)) {
    const li = itemImgs.get(it.image);
    if (!li) continue;
    const seed = it.createdAt % 97;
    const r = Math.max(0, (rustle.get(it.id) ?? 0) - now) / 900;
    const d = it.kind === 'plant' ? drawPlant(ctx, li, x, y, it.size, now, seed, r)
      : it.kind === 'ocean' ? drawOcean(ctx, li, x, y, it.size, now, seed, it.frame, it.butterflies)
        : drawPhoto(ctx, li, x, y, it.size, it.frame, seed);
    d.id = it.id;
    drawnItems.push(d);
  }

  // Dashed outlines where an icon's spot is only an estimate.
  const wctx = { ctx, unit: dpr * zoom, origin: { x: bounds.x, y: bounds.y }, icons: taskIcons, now };
  for (const p of pets) if (p.worker?.marks.length) drawMarks(p.worker, wctx);

  drawn = [];
  const margin = 300;
  for (const p of pets.sort((a, b) => a.y - b.y)) {
    const pos = predicted(p);
    if (pos.x < -margin || pos.y < -margin || pos.x > bounds.width + margin || pos.y > bounds.height + margin) continue;
    if (p.pairArt) {
      const pa = pairImgs.get(p.pairArt);
      const lp = packs.get(p.packId);
      if (pa && lp) {
        drawn.push(drawWhole(ctx, pa.img, pa.alpha, p.id, pos.x, pos.y, p.height / lp.pack.baseHeight, now));
        drawParticles(ctx, p.particles, pos.x, pos.y, p.height, now);
        continue;
      }
    }
    const lp = packs.get(p.packId);
    if (!lp) continue;
    const r = drawPet(ctx, lp, { ...p, ...pos }, now, { airborne: ['jump', 'fall', 'drag'].includes(p.anim) });
    if (r) drawn.push(r);
    if (r && p.worker) drawWorker(r, p.facing, p.height, p.worker, wctx);
    drawParticles(ctx, p.particles, pos.x, pos.y, p.height, now);
  }

  // Butterflies fly above everything.
  if (butterflies.length) {
    const spots = plantSpots();
    const near = mouse.x > -500 ? mouse : null;
    for (const b of butterflies) {
      stepButterfly(b, spots, dt, now, near);
      drawButterfly(ctx, b);
    }
  }
  if (alive || itemDrag) schedule();
}

// ------------------------------------------------------------- interaction

function petAt(x: number, y: number): string | null {
  for (let i = drawn.length - 1; i >= 0; i--) if (hitTest(drawn[i], x, y, dpr * zoom)) return drawn[i].id;
  return null;
}

function itemAt(x: number, y: number): DrawnItem | null {
  for (let i = drawnItems.length - 1; i >= 0; i--) if (hitItem(drawnItems[i], x, y)) return drawnItems[i];
  return null;
}

function setInteractive(on: boolean) {
  if (on !== interactive) { interactive = on; api.overlay.setInteractive(on); }
}

window.addEventListener('mousemove', (e) => {
  const m = pt(e);
  mouse = m;
  if (itemDrag) {
    itemDrag.x = m.x + itemDrag.dx;
    itemDrag.y = m.y + itemDrag.dy;
    if (Math.abs(m.x - itemDrag.sx) + Math.abs(m.y - itemDrag.sy) > 4) itemDrag.moved = true;
    schedule();
    return;
  }
  if (dragging) return;
  const overPet = petAt(m.x, m.y) !== null;
  const item = overPet ? null : itemAt(m.x, m.y);
  // Brushing past a plant rustles its leaves.
  if (item?.kind === 'plant' && (rustle.get(item.id) ?? 0) < Date.now()) rustle.set(item.id, Date.now() + 700);
  const over = overPet || !!item;
  document.body.classList.toggle('over', over);
  setInteractive(over);
});

window.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const m = pt(e);
  const id = petAt(m.x, m.y);
  if (id) {
    dragging = true;
    document.body.classList.add('dragging');
    api.overlay.grab(id);
    return;
  }
  const item = itemAt(m.x, m.y);
  if (!item) return;
  const view = items.find((i) => i.id === item.id);
  if (!view) return;
  const x = view.x - bounds.x, y = view.y - bounds.y;
  itemDrag = { id: item.id, dx: x - m.x, dy: y - m.y, x, y, moved: false, sx: m.x, sy: m.y };
  document.body.classList.add('dragging');
  api.overlay.itemDrag(true);
});

function dropItem() {
  if (!itemDrag) return;
  const d = itemDrag;
  itemDrag = null;
  document.body.classList.remove('dragging');
  api.overlay.itemDrag(false);
  const view = items.find((i) => i.id === d.id);
  if (d.moved && view) {
    // Keep it where it was dropped until the main process confirms the new spot.
    view.x = d.x + bounds.x;
    view.y = d.y + bounds.y;
    api.overlay.itemDrop(d.id, view.x, view.y);
    syncButterflies();
  } else if (view?.kind === 'plant') {
    // A tap on the plant: the leaves shake and the butterflies take off.
    rustle.set(d.id, Date.now() + 900);
    const spots = plantSpots();
    let flew = false;
    for (const b of butterflies) if (b.plantId === d.id && b.mode === 'rest') { startle(b, spots, true); flew = true; }
    if (flew && sound.enabled) void butterflyFlutter(sound.volume);
  } else if (view?.kind === 'ocean') {
    // A tap on the beach picture: a few seconds of waves.
    if (sound.enabled) void oceanWaves(sound.volume);
  }
  schedule();
}

window.addEventListener('mouseup', () => {
  if (itemDrag) return dropItem();
  // Every overlay catches the mouse while a pet is carried, so the drop
  // can land on any monitor.
  dragging = false;
  document.body.classList.remove('dragging');
  api.overlay.release();
});

window.addEventListener('contextmenu', (e) => {
  const m = pt(e);
  const id = petAt(m.x, m.y);
  if (id) { e.preventDefault(); api.overlay.menu(id); }
});

window.addEventListener('mouseleave', () => {
  mouse = { x: -1000, y: -1000 };
  if (itemDrag) dropItem();
  if (interactive && !dragging) setInteractive(false);
});
