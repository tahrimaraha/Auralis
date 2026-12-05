// Surfaces a pet can stand on: the bottom of every screen (above the Dock or
// taskbar), the visible top edges of other apps' windows, and each pet's
// home spot (a screen corner or wherever the user dropped it).
import type { Home, ItemView, SceneItem } from '../../shared/types';

export interface Rect { x: number; y: number; w: number; h: number }

export interface Floor {
  id: string;
  kind: 'ground' | 'window' | 'home';
  /** For home floors: the pets that live there. Other pets never use it. */
  pets?: string[];
  /** For window floors: the window id, so a pet can ride a window that moves. */
  windowId?: number;
  y: number;
  x0: number;
  x1: number;
}

export interface DisplayInfo { id: number; bounds: Rect; workArea: Rect; primary?: boolean }

export interface WindowInfo { id: number; owner: string; x: number; y: number; w: number; h: number }

export function groundFloors(displays: DisplayInfo[]): Floor[] {
  return displays.map((d) => ({
    id: `ground:${d.id}`,
    kind: 'ground' as const,
    y: d.workArea.y + d.workArea.h,
    x0: d.workArea.x,
    x1: d.workArea.x + d.workArea.w,
  }));
}

/**
 * Top edges of windows that are not covered by windows in front of them.
 * `windows` is ordered front to back, as the window server reports it.
 */
export function windowFloors(windows: WindowInfo[], displays: DisplayInfo[], minWidth = 80): Floor[] {
  const out: Floor[] = [];
  windows.forEach((win, i) => {
    if (win.w < 160 || win.h < 100) return;
    const y = win.y;
    // The edge must sit on a screen, below the top of its work area.
    const disp = displays.find((d) => win.x + win.w / 2 >= d.bounds.x && win.x + win.w / 2 < d.bounds.x + d.bounds.w);
    if (!disp || y < disp.workArea.y + 70 || y > disp.workArea.y + disp.workArea.h - 60) return;
    // Full-screen or maximised windows have no useful top edge.
    if (win.w >= disp.workArea.w - 4 && win.h >= disp.workArea.h - 4) return;
    let segs: Array<[number, number]> = [[Math.max(win.x, disp.workArea.x), Math.min(win.x + win.w, disp.workArea.x + disp.workArea.w)]];
    for (let j = 0; j < i; j++) {
      const f = windows[j];
      // A window in front covers this edge if it spans the edge's height (with a little headroom for the pet).
      if (f.y > y - 20 || f.y + f.h < y) continue;
      segs = subtract(segs, f.x, f.x + f.w);
      if (!segs.length) break;
    }
    segs.filter(([a, b]) => b - a >= minWidth).forEach(([a, b], k) => {
      out.push({ id: `win:${win.id}:${k}`, kind: 'window', windowId: win.id, y, x0: a, x1: b });
    });
  });
  return out;
}

function subtract(segs: Array<[number, number]>, a: number, b: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [s, e] of segs) {
    if (b <= s || a >= e) { out.push([s, e]); continue; }
    if (a > s) out.push([s, a]);
    if (b < e) out.push([b, e]);
  }
  return out;
}

/** The highest floor at or below `y` that spans `x`. */
export function floorBelow(floors: Floor[], x: number, y: number, tolerance = 1): Floor | null {
  let best: Floor | null = null;
  for (const f of floors) {
    if (x < f.x0 || x > f.x1 || f.y < y - tolerance) continue;
    if (!best || f.y < best.y) best = f;
  }
  return best;
}

// ------------------------------------------------------------------ homes

const INSET = 18;

function primaryOf(displays: DisplayInfo[]): DisplayInfo | undefined {
  return displays.find((d) => d.primary) ?? displays[0];
}

/** The display that holds a point, or the nearest one. */
export function displayAt(displays: DisplayInfo[], x: number, y: number): DisplayInfo | undefined {
  let best: DisplayInfo | undefined;
  let bestD = Infinity;
  for (const d of displays) {
    const b = d.bounds;
    const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
    const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
    const dist = dx + dy;
    if (dist < bestD) { bestD = dist; best = d; }
  }
  return best;
}

/** Keep a custom spot on screen, with room for something `size` tall above the feet. */
export function clampSpot(displays: DisplayInfo[], x: number, y: number, size: number): { x: number; y: number } {
  const d = displayAt(displays, x, y);
  if (!d) return { x, y };
  const wa = d.workArea;
  return {
    x: Math.min(Math.max(x, wa.x + size * 0.5), wa.x + wa.w - size * 0.5),
    y: Math.min(Math.max(y, wa.y + size * 1.05), wa.y + wa.h),
  };
}

interface Homed { id: string; size: number; home?: Home }

/**
 * Floors for pets that stay home. Pets sharing a corner share one floor so
 * they can sit together; a custom spot is a short shelf around the drop point.
 */
export function homeFloors(pets: Homed[], displays: DisplayInfo[]): Floor[] {
  const d = primaryOf(displays);
  if (!d) return [];
  const wa = d.workArea;
  const out: Floor[] = [];
  const corners = new Map<string, Homed[]>();
  for (const p of pets) {
    const spot = p.home?.spot ?? 'bottom-right';
    if (spot === 'roam') continue;
    if (spot === 'custom' && p.home?.x !== undefined && p.home?.y !== undefined) {
      const c = clampSpot(displays, p.home.x, p.home.y, p.size);
      const half = Math.max(110, p.size * 1.3);
      const dd = displayAt(displays, c.x, c.y)!;
      const bottom = dd.workArea.y + dd.workArea.h;
      if (bottom - c.y < 60) c.y = bottom; // dropped near the bottom: sit on the bottom edge
      out.push({
        id: `home:${p.id}`, kind: 'home', pets: [p.id], y: c.y,
        x0: Math.max(dd.workArea.x + 4, c.x - half), x1: Math.min(dd.workArea.x + dd.workArea.w - 4, c.x + half),
      });
      continue;
    }
    const key = spot === 'custom' ? 'bottom-right' : spot;
    corners.set(key, [...(corners.get(key) ?? []), p]);
  }
  for (const [spot, group] of corners) {
    const width = Math.max(260, group.reduce((s, p) => s + p.size * 2, 0));
    const tallest = Math.max(...group.map((p) => p.size));
    const right = spot.endsWith('right');
    const top = spot.startsWith('top');
    const x0 = right ? wa.x + wa.w - INSET - width : wa.x + INSET;
    out.push({
      id: `home:${spot}`, kind: 'home', pets: group.map((p) => p.id),
      y: top ? wa.y + tallest * 1.1 + 10 : wa.y + wa.h,
      x0, x1: x0 + width,
    });
  }
  return out;
}

/** Where a plant or photo sits: feet (bottom centre) in global points. */
export function placeItem(item: SceneItem, displays: DisplayInfo[]): ItemView {
  const aspect = item.aspect || 1;
  const d = primaryOf(displays);
  const size = item.size;
  if (!d) return { ...item, x: 200, y: 600 };
  const spot = item.home.spot;
  if ((spot === 'custom' || spot === 'roam') && item.home.x !== undefined && item.home.y !== undefined) {
    return { ...item, ...clampSpot(displays, item.home.x, item.home.y, size) };
  }
  const wa = d.workArea;
  const halfW = (size * aspect) / 2 + INSET;
  const right = spot.endsWith('right');
  const top = spot.startsWith('top');
  return { ...item, x: right ? wa.x + wa.w - halfW : wa.x + halfW, y: top ? wa.y + size + 14 : wa.y + wa.h };
}
