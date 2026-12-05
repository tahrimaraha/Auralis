import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { BehaviorEngine, type EngineInput } from '../src/main/engine/behavior';
import { homeFloors, placeItem, type DisplayInfo, type Floor } from '../src/main/engine/world';
import { withinHours } from '../src/shared/schedule';
import { builtinPet } from '../src/shared/defaults';
import type { PetPack, SceneItem } from '../src/shared/types';

const pack = (id: string) => JSON.parse(fs.readFileSync(`assets/pets/${id}/pet.json`, 'utf8')) as PetPack;
const packs = new Map([['kiara', pack('kiara')], ['eren', pack('eren')]]);
const display: DisplayInfo = { id: 1, primary: true, bounds: { x: 0, y: 0, w: 1440, h: 900 }, workArea: { x: 0, y: 25, w: 1440, h: 800 } };
const ground: Floor = { id: 'ground:1', kind: 'ground', y: 825, x0: 0, x1: 1440 };

function seeded(seed = 1) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

function input(now: number, floors: Floor[], over: Partial<EngineInput> = {}): EngineInput {
  return {
    now, floors, cursor: { x: 0, y: 0 }, cursorMovedAt: 0,
    directive: { visible: true, force: 'none', autonomous: true, allowChase: true, reason: '' },
    activityFrequency: 2, chaseEnabled: true, petsInteract: true, perchOnWindows: true, ...over,
  };
}

describe('home spots', () => {
  it('builds one shared floor per corner, inside the work area', () => {
    const kiara = { ...builtinPet('kiara'), home: { spot: 'bottom-right' as const } };
    const eren = { ...builtinPet('eren'), home: { spot: 'top-left' as const } };
    const floors = homeFloors([kiara, eren], [display]);
    const br = floors.find((f) => f.pets?.includes('kiara'))!;
    const tl = floors.find((f) => f.pets?.includes('eren'))!;
    expect(br.y).toBe(825);
    expect(br.x1).toBeLessThanOrEqual(1440);
    expect(br.x0).toBeGreaterThan(700);
    expect(tl.y).toBeGreaterThan(25 + 96); // room for the pet under the menu bar
    expect(tl.x0).toBeLessThan(100);
    expect(homeFloors([{ ...kiara, home: { spot: 'roam' } }], [display])).toHaveLength(0);
  });

  it('keeps a homed pet in its corner instead of wandering the screen', () => {
    const e = new BehaviorEngine(seeded(5));
    const kiara = builtinPet('kiara');
    const floors = [ground, ...homeFloors([kiara], [display])];
    const home = floors.find((f) => f.kind === 'home')!;
    e.sync([kiara], packs, floors, 0);
    for (let t = 0; t < 120000; t += 33) {
      e.tick(input(t, floors));
      const s = e.snapshot(t)[0];
      if (['jump', 'fall', 'drag'].includes(s.anim)) continue;
      expect(s.x).toBeGreaterThanOrEqual(home.x0 - 1);
      expect(s.x).toBeLessThanOrEqual(home.x1 + 1);
      expect(Math.abs(s.y - home.y)).toBeLessThan(1);
    }
  });

  it('stays where it is dropped and reports the spot', () => {
    const e = new BehaviorEngine(seeded(2));
    const kiara = builtinPet('kiara');
    let floors = [ground, ...homeFloors([kiara], [display])];
    e.sync([kiara], packs, floors, 0);
    e.tick(input(0, floors));
    e.grab('kiara', { x: 1300, y: 780 }, 100);
    e.tick(input(200, floors, { cursor: { x: 600, y: 400 } }));
    e.tick(input(260, floors, { cursor: { x: 610, y: 400 } }));
    const spot = e.release('kiara', 900, true)!;
    expect(spot).toBeTruthy();
    expect(spot.x).toBe(610);
    // The caller makes it the pet's home; the pet then lives there.
    const moved = { ...kiara, home: { spot: 'custom' as const, ...spot } };
    floors = [ground, ...homeFloors([moved], [display])];
    e.sync([moved], packs, floors, 900);
    for (let t = 900; t < 20000; t += 33) e.tick(input(t, floors));
    const s = e.snapshot(20000)[0];
    expect(Math.abs(s.y - spot.y)).toBeLessThan(1);
    expect(Math.abs(s.x - spot.x)).toBeLessThan(200);
  });

  it('a click still counts as a poke and asks for a meow', () => {
    const e = new BehaviorEngine(seeded(9));
    const kiara = builtinPet('kiara');
    const floors = [ground, ...homeFloors([kiara], [display])];
    e.sync([kiara], packs, floors, 0);
    e.tick(input(0, floors));
    e.grab('kiara', { x: 1300, y: 780 }, 100);
    expect(e.release('kiara', 200, true)).toBeNull();
    expect(e.drainEvents().map((x) => x.kind)).toContain('meow');
  });

  it('places plants and photos in their corner', () => {
    const item: SceneItem = { id: 'p', kind: 'plant', name: 'Daisy', image: 'p.png', size: 150, aspect: 0.75, home: { spot: 'bottom-left' }, enabled: true, butterflies: 3, frame: 'polaroid', createdAt: 0 };
    const v = placeItem(item, [display]);
    expect(v.y).toBe(825);
    expect(v.x).toBeLessThan(150);
    const dropped = placeItem({ ...item, home: { spot: 'custom', x: 5000, y: 5000 } }, [display]);
    expect(dropped.x).toBeLessThanOrEqual(1440);
    expect(dropped.y).toBeLessThanOrEqual(825);
  });
});

describe('visible hours', () => {
  it('shows things only inside their hours', () => {
    const mon10 = new Date(2026, 11, 7, 10, 0).getTime(); // a Monday
    const mon20 = new Date(2026, 11, 7, 20, 0).getTime();
    const h = { enabled: true, days: [1], start: '09:00', end: '18:00' };
    expect(withinHours(h, mon10)).toBe(true);
    expect(withinHours(h, mon20)).toBe(false);
    expect(withinHours({ ...h, enabled: false }, mon20)).toBe(true);
    expect(withinHours(undefined, mon20)).toBe(true);
  });
});

describe('pets in separate spots', () => {
  it('visit each other, then go home again', () => {
    const kiara = { ...builtinPet('kiara'), home: { spot: 'bottom-left' as const } };
    const eren = { ...builtinPet('eren'), home: { spot: 'bottom-right' as const } };
    const floors = [ground, ...homeFloors([kiara, eren], [display])];
    let met = false, returned = false;
    for (let seed = 1; seed <= 6 && !(met && returned); seed++) {
      const e = new BehaviorEngine(seeded(seed));
      e.sync([kiara, eren], packs, floors, 0);
      let together = false;
      for (let t = 0; t < 600000; t += 50) {
        e.tick(input(t, floors, { activityFrequency: 3 }));
        const snap = e.snapshot(t);
        if (snap.some((s) => /^(Cuddling|Saying hi)/.test(s.activity))) { together = true; met = true; }
        if (together) {
          const homeOk = snap.every((s) => {
            const h = floors.find((f) => f.kind === 'home' && f.pets?.includes(s.id))!;
            return s.x >= h.x0 - 1 && s.x <= h.x1 + 1 && !/^(Cuddling|Saying hi|Visiting|Going to|Heading home|Tag|Chasing)/.test(s.activity);
          });
          if (homeOk) { returned = true; break; }
        }
      }
    }
    expect(met).toBe(true);
    expect(returned).toBe(true);
  });
});

describe('time together and apart', () => {
  it('meet now and then but spend most of the day on their own', () => {
    const kiara = { ...builtinPet('kiara'), personality: 'cuddly' as const, home: { spot: 'bottom-left' as const } };
    const eren = { ...builtinPet('eren'), home: { spot: 'bottom-right' as const } };
    const floors = [ground, ...homeFloors([kiara, eren], [display])];
    let together = 0, total = 0, meetings = 0, was = false;
    for (let seed = 1; seed <= 3; seed++) {
      const e = new BehaviorEngine(seeded(seed));
      e.sync([kiara, eren], packs, floors, 0);
      for (let t = 0; t < 30 * 60000; t += 100) {
        e.tick(input(t, floors));
        const now = e.snapshot(t).some((s) => /^(Cuddling|Saying hi|Visiting|Going to|Heading home|Tag|Chasing)/.test(s.activity));
        if (now && !was) meetings++;
        was = now; total++; if (now) together++;
      }
    }
    console.log(`together ${(100 * together / total).toFixed(1)}% of the time, ${meetings} meetings in 90 min`);
    expect(meetings).toBeGreaterThanOrEqual(3);
    expect(together / total).toBeLessThan(0.35);
  });

  it('a spot dropped just above the bottom edge sits on it', () => {
    const kiara = { ...builtinPet('kiara'), home: { spot: 'custom' as const, x: 300, y: 790 } };
    const f = homeFloors([kiara], [display])[0];
    expect(f.y).toBe(825);
  });
});
