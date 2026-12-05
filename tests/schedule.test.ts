import { describe, expect, it } from 'vitest';
import { blockContains, evaluate, nextChange } from '../src/shared/schedule';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import type { Settings } from '../src/shared/types';

const at = (iso: string) => new Date(iso); // local time
const s = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...over });

describe('schedule blocks', () => {
  const nap = { id: 'n', label: 'Nap', days: [3], start: '11:00', end: '13:00', activity: 'sleep' as const };
  const bed = { id: 'b', label: 'Bed', days: [3], start: '23:00', end: '07:00', activity: 'sleep' as const };
  it('matches inside a same-day block', () => {
    expect(blockContains(nap, at('2026-12-02T12:00:00'))).toBe(true); // a Wednesday
    expect(blockContains(nap, at('2026-12-02T13:00:00'))).toBe(false);
    expect(blockContains(nap, at('2026-12-03T12:00:00'))).toBe(false); // Thursday
  });
  it('wraps past midnight into the next day', () => {
    expect(blockContains(bed, at('2026-12-02T23:30:00'))).toBe(true);
    expect(blockContains(bed, at('2026-12-03T06:59:00'))).toBe(true); // Thursday morning, Wednesday's block
    expect(blockContains(bed, at('2026-12-03T07:00:00'))).toBe(false);
  });
});

describe('evaluate', () => {
  const base = { now: at('2026-12-02T10:00:00').getTime(), frontApp: null, randomVisible: true };
  it('walks during the morning walk block in scheduled mode', () => {
    const d = evaluate({ ...base, settings: s({ mode: 'scheduled' }) });
    expect(d).toMatchObject({ visible: true, force: 'walk' });
  });
  it('sleeps in sleep mode', () => {
    expect(evaluate({ ...base, settings: s({ mode: 'sleep' }) }).force).toBe('sleep');
  });
  it('hides during focus apps when focus behaviour is hide', () => {
    const settings = s({ mode: 'focus', focus: { ...DEFAULT_SETTINGS.focus, behavior: 'hide' } });
    expect(evaluate({ ...base, settings, frontApp: 'zoom.us' }).visible).toBe(false);
    expect(evaluate({ ...base, settings, frontApp: 'Safari' }).visible).toBe(true);
  });
  it('a focus session puts pets to sleep even in always mode', () => {
    const settings = s({ focus: { ...DEFAULT_SETTINGS.focus, sessionUntil: base.now + 60000 } });
    expect(evaluate({ ...base, settings }).force).toBe('sleep');
  });
  it('respects hide-all', () => {
    expect(evaluate({ ...base, settings: s({ allHidden: true }) }).visible).toBe(false);
  });
  it('random mode follows the random phase', () => {
    expect(evaluate({ ...base, randomVisible: false, settings: s({ mode: 'random' }) }).visible).toBe(false);
  });
  it('always mode still honours bedtime', () => {
    const d = evaluate({ ...base, now: at('2026-12-02T23:30:00').getTime(), settings: s() });
    expect(d.force).toBe('sleep');
  });
});

describe('nextChange', () => {
  it('finds the midday nap after the morning walk', () => {
    const n = nextChange(s({ mode: 'scheduled' }), at('2026-12-02T10:00:00').getTime());
    expect(n?.label).toContain('Midday nap');
    expect(new Date(n!.at).getHours()).toBe(11);
  });
});
