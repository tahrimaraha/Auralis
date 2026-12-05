// The activity scheduler. Pure functions: given the settings, the time and
// what app is in front, decide what the pets should be doing. The main
// process runs this once a second; it does not depend on Chrome at all.
import type { BlockActivity, Directive, NextChange, ScheduleBlock, Settings, VisibleHours } from './types';

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h % 24) * 60 + (m || 0);
}

/** Is `date` inside the block? Blocks whose end is before start wrap past midnight. */
export function blockContains(block: ScheduleBlock, date: Date): boolean {
  const s = toMinutes(block.start);
  const e = toMinutes(block.end);
  const mins = date.getHours() * 60 + date.getMinutes();
  const day = date.getDay();
  if (s === e) return false;
  if (s < e) return block.days.includes(day) && mins >= s && mins < e;
  // Wraps: the part after midnight belongs to the previous day's block.
  if (mins >= s) return block.days.includes(day);
  if (mins < e) return block.days.includes((day + 6) % 7);
  return false;
}

export function activeBlock(blocks: ScheduleBlock[], date: Date): ScheduleBlock | null {
  // Later blocks in the list win when two overlap.
  for (let i = blocks.length - 1; i >= 0; i--) if (blockContains(blocks[i], date)) return blocks[i];
  return null;
}

const fromActivity = (a: BlockActivity | 'active', reason: string): Directive => {
  switch (a) {
    case 'hidden': return { visible: false, force: 'none', autonomous: false, allowChase: false, reason };
    case 'sleep': return { visible: true, force: 'sleep', autonomous: false, allowChase: false, reason };
    case 'walk': return { visible: true, force: 'walk', autonomous: true, allowChase: true, reason };
    case 'play': return { visible: true, force: 'play', autonomous: true, allowChase: true, reason };
    default: return { visible: true, force: 'none', autonomous: true, allowChase: true, reason };
  }
};

export interface SchedulerInput {
  settings: Settings;
  now: number;
  frontApp: string | null;
  /** For Random mode: whether the current random phase is "visible". */
  randomVisible: boolean;
}

export function evaluate({ settings, now, frontApp, randomVisible }: SchedulerInput): Directive {
  let d: Directive;
  if (settings.allHidden || (settings.hiddenUntil && now < settings.hiddenUntil)) {
    return { visible: false, force: 'none', autonomous: false, allowChase: false, reason: 'Hidden by you' };
  }
  const focusing = isFocusActive(settings, now, frontApp);
  switch (settings.mode) {
    case 'sleep':
      d = fromActivity('sleep', 'Sleep mode');
      break;
    case 'manual':
      d = { visible: true, force: 'none', autonomous: false, allowChase: false, reason: 'Manual mode' };
      break;
    case 'random':
      d = randomVisible ? fromActivity('active', 'Random mode: out to play') : fromActivity('hidden', 'Random mode: resting');
      break;
    case 'focus':
      d = focusing
        ? fromActivity(settings.focus.behavior === 'hide' ? 'hidden' : 'sleep', focusReason(settings, now, frontApp))
        : fromActivity('active', 'Focus mode: waiting for a focus app or session');
      break;
    case 'scheduled': {
      const b = activeBlock(settings.schedule, new Date(now));
      d = b ? fromActivity(b.activity, b.label) : fromActivity(settings.outsideBlocks, 'Outside schedule');
      break;
    }
    default: {
      // Always Active still honours sleep blocks so "sleeping hours" work.
      const b = activeBlock(settings.schedule.filter((x) => x.activity === 'sleep'), new Date(now));
      d = b ? fromActivity('sleep', b.label) : fromActivity('active', 'Always active');
    }
  }
  // A manual focus session overrides every mode except Sleep and Manual.
  if (focusing && settings.mode !== 'focus' && settings.mode !== 'sleep' && settings.mode !== 'manual' && settings.focus.sessionUntil > now) {
    d = fromActivity(settings.focus.behavior === 'hide' ? 'hidden' : 'sleep', focusReason(settings, now, frontApp));
  }
  if (!settings.chaseCursor) d.allowChase = false;
  return d;
}

export function isFocusActive(settings: Settings, now: number, frontApp: string | null): boolean {
  if (settings.focus.sessionUntil > now) return true;
  if (!frontApp) return false;
  const f = frontApp.toLowerCase();
  return settings.focus.apps.some((a) => a.trim() && f.includes(a.trim().toLowerCase()));
}

function focusReason(settings: Settings, now: number, frontApp: string | null): string {
  if (settings.focus.sessionUntil > now) {
    const mins = Math.ceil((settings.focus.sessionUntil - now) / 60000);
    return `Focus session, ${mins} min left`;
  }
  return `Focus: ${frontApp}`;
}

/** The next time the schedule changes what pets do, for the dashboard. */
export function nextChange(settings: Settings, now: number): NextChange | null {
  if (settings.mode !== 'scheduled' && settings.mode !== 'always') return null;
  const blocks = settings.mode === 'always' ? settings.schedule.filter((b) => b.activity === 'sleep') : settings.schedule;
  if (!blocks.length) return null;
  const cur = activeBlock(blocks, new Date(now));
  // Step through the next 8 days five minutes at a time, then refine to the minute.
  const step = 5 * 60000;
  const start = Math.ceil(now / 60000) * 60000;
  for (let t = start; t < now + 8 * 86400000; t += step) {
    const b = activeBlock(blocks, new Date(t));
    if (b?.id !== cur?.id) {
      let lo = Math.max(start, t - step);
      while (lo < t && activeBlock(blocks, new Date(lo))?.id === cur?.id) lo += 60000;
      const label = b ? `${b.label} (${verb(b.activity)})` : settings.mode === 'always' ? 'Awake and active' : outsideLabel(settings);
      return { label, at: lo };
    }
  }
  return null;
}

const verb = (a: BlockActivity) => ({ active: 'active', walk: 'walking', play: 'playing', sleep: 'sleeping', hidden: 'hidden' })[a];
const outsideLabel = (s: Settings) => ({ hidden: 'Hidden', active: 'Free time', sleep: 'Sleeping' })[s.outsideBlocks];

/** Is something with these visible hours on screen at `now`? No hours (or turned off) means always. */
export function withinHours(hours: VisibleHours | undefined, now: number): boolean {
  if (!hours?.enabled) return true;
  if (hours.start === hours.end) return hours.days.includes(new Date(now).getDay());
  return blockContains({ id: '', label: '', days: hours.days, start: hours.start, end: hours.end, activity: 'active' }, new Date(now));
}
