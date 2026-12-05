import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { BehaviorEngine, type EngineInput } from '../src/main/engine/behavior';
import { builtinPet } from '../src/shared/defaults';
import type { PetPack } from '../src/shared/types';
import type { Floor } from '../src/main/engine/world';

const pack = (id: string) => JSON.parse(fs.readFileSync(`assets/pets/${id}/pet.json`, 'utf8')) as PetPack;
const packs = new Map([['kiara', pack('kiara')], ['eren', pack('eren')]]);
const ground: Floor = { id: 'ground:1', kind: 'ground', y: 900, x0: 0, x1: 1440 };
const windowTop: Floor = { id: 'win:7:0', kind: 'window', windowId: 7, y: 500, x0: 300, x1: 900 };

function seeded(seed = 1) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

function input(now: number, over: Partial<EngineInput> = {}): EngineInput {
  return {
    now, floors: [ground, windowTop], cursor: { x: 0, y: 0 }, cursorMovedAt: 0,
    directive: { visible: true, force: 'none', autonomous: true, allowChase: true, reason: '' },
    activityFrequency: 1, chaseEnabled: true, petsInteract: true, perchOnWindows: true, ...over,
  };
}

function run(engine: BehaviorEngine, from: number, ms: number, over: Partial<EngineInput> = {}) {
  for (let t = from; t < from + ms; t += 33) engine.tick(input(t, over));
  return from + ms;
}

describe('behavior engine', () => {
  it('keeps pets on a floor and varies what they do', () => {
    const e = new BehaviorEngine(seeded(3));
    e.sync([builtinPet('kiara')], packs, [ground, windowTop], 0);
    const seen = new Set<string>();
    let t = 0;
    for (let i = 0; i < 400; i++) {
      t = run(e, t, 500);
      const s = e.snapshot(t)[0];
      seen.add(s.anim);
      expect(s.x).toBeGreaterThanOrEqual(-50);
      expect(s.x).toBeLessThanOrEqual(1490);
    }
    expect(seen.size).toBeGreaterThan(5);
  });

  it('falls onto the ground when its window disappears', () => {
    const e = new BehaviorEngine(seeded(5));
    const cfg = { ...builtinPet('eren'), lastPosition: { x: 600, y: 500 } };
    e.sync([cfg], packs, [ground, windowTop], 0);
    let t = run(e, 0, 300);
    expect(e.snapshot(t)[0].y).toBe(500);
    t = run(e, t, 2000, { floors: [ground] });
    expect(e.snapshot(t)[0].y).toBe(900);
  });

  it('wakes up when poked while sleeping', () => {
    const e = new BehaviorEngine(seeded(7));
    e.sync([builtinPet('eren')], packs, [ground], 0);
    const sleepDir = { visible: true, force: 'sleep' as const, autonomous: false, allowChase: false, reason: '' };
    let t = run(e, 0, 8000, { floors: [ground], directive: sleepDir });
    expect(e.snapshot(t)[0].anim).toBe('sleep');
    e.poke('eren', t);
    t = run(e, t, 200, { floors: [ground] });
    expect(['wake', 'stretch']).toContain(e.snapshot(t)[0].anim);
  });

  it('can be dragged and dropped', () => {
    const e = new BehaviorEngine(seeded(9));
    e.sync([builtinPet('kiara')], packs, [ground], 0);
    let t = run(e, 0, 200, { floors: [ground] });
    e.grab('kiara', { x: 700, y: 880 }, t);
    for (let i = 0; i < 20; i++) { t += 33; e.tick(input(t, { floors: [ground], cursor: { x: 700 + i * 5, y: 600 } })); }
    expect(e.snapshot(t)[0].anim).toBe('drag');
    e.release('kiara', t);
    t = run(e, t, 2500, { floors: [ground], cursor: { x: 795, y: 600 } });
    expect(e.snapshot(t)[0].y).toBe(900);
  });

  it('chases a moving cursor', () => {
    const e = new BehaviorEngine(seeded(11));
    const cfg = { ...builtinPet('kiara'), personality: 'playful' as const, lastPosition: { x: 200, y: 900 } };
    e.sync([cfg], packs, [ground], 0);
    e.command('kiara', 'chase', 0);
    let t = 0;
    for (let i = 0; i < 60; i++) { t += 33; e.tick(input(t, { floors: [ground], cursor: { x: 900, y: 880 }, cursorMovedAt: t })); }
    expect(e.snapshot(t)[0].x).toBeGreaterThan(260);
  });

  it('two pets with pair art meet and share one drawing', () => {
    const e = new BehaviorEngine(seeded(2));
    e.setPairs([{ pets: ['kiara', 'eren'], awake: 'n.png', asleep: 'c.png', left: 'kiara' }]);
    e.sync([{ ...builtinPet('kiara'), lastPosition: { x: 300, y: 900 } }, { ...builtinPet('eren'), lastPosition: { x: 800, y: 900 } }], packs, [ground], 0);
    let met = false;
    let t = 0;
    for (let i = 0; i < 600 && !met; i++) {
      t = run(e, t, 500, { floors: [ground] });
      met = e.snapshot(t).some((s) => s.pairArt);
    }
    expect(met).toBe(true);
  });
});
