// Shared controls: where something lives on screen, and when it is visible.
import type { Home, HomeSpot, VisibleHours } from '../../../shared/types';
import { Toggle } from './ui';

const CORNERS: Array<[HomeSpot, string, string]> = [
  ['top-left', 'Top left', 'tl'],
  ['top-right', 'Top right', 'tr'],
  ['bottom-left', 'Bottom left', 'bl'],
  ['bottom-right', 'Bottom right', 'br'],
];

/** A little picture of the screen with a button in each corner. */
export function SpotPicker({ home, onChange, allowRoam = true, what = 'it' }: { home?: Home; onChange: (h: Home) => void; allowRoam?: boolean; what?: string }) {
  const spot = home?.spot ?? 'bottom-right';
  return (
    <div className="spot-picker">
      <div className="mini-screen">
        <div className="mini-menubar" />
        {CORNERS.map(([s, label, cls]) => (
          <button key={s} type="button" className={`corner ${cls} ${spot === s ? 'on' : ''}`} title={label} onClick={() => onChange({ spot: s })}>
            <span>{spot === s ? '🐾' : ''}</span>
          </button>
        ))}
        {spot === 'custom' && <div className="custom-dot" title="Where you dropped it">📍</div>}
        <div className="mini-dock" />
      </div>
      <div className="spot-text">
        <strong>{spot === 'roam' ? 'Roams everywhere' : spot === 'custom' ? 'Where you dropped it' : CORNERS.find(([s]) => s === spot)?.[1]}</strong>
        <span className="hint">Or drag {what} anywhere on your screen: it stays where you drop it.</span>
        {allowRoam && (
          <button type="button" className={`mini ${spot === 'roam' ? 'primary' : ''}`} onClick={() => onChange({ spot: spot === 'roam' ? 'bottom-right' : 'roam' })}>
            {spot === 'roam' ? 'Keep to a corner instead' : 'Let it roam the whole screen'}
          </button>
        )}
      </div>
    </div>
  );
}

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DEFAULT_HOURS: VisibleHours = { enabled: false, days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00' };

/** "Only show between ... and ..., on these days." */
export function HoursEditor({ hours, onChange, what = 'it' }: { hours?: VisibleHours; onChange: (h: VisibleHours) => void; what?: string }) {
  const h = hours ?? DEFAULT_HOURS;
  const set = (patch: Partial<VisibleHours>) => onChange({ ...h, ...patch });
  return (
    <div className="hours">
      <Toggle label="Only at certain times" hint={h.enabled ? `Outside these hours ${what} is hidden.` : `${what[0].toUpperCase()}${what.slice(1)} is on screen all day.`} on={h.enabled} onChange={(v) => set({ enabled: v })} />
      {h.enabled && (
        <>
          <div className="row hours-row">
            <label className="field"><span>Appears at</span><input type="time" value={h.start} onChange={(e) => set({ start: e.target.value })} /></label>
            <label className="field"><span>Leaves at</span><input type="time" value={h.end} onChange={(e) => set({ end: e.target.value })} /></label>
          </div>
          <div className="day-chips">
            {DAYS.map((d, i) => (
              <button key={i} type="button" className={h.days.includes(i) ? 'on' : ''} onClick={() => set({ days: h.days.includes(i) ? h.days.filter((x) => x !== i) : [...h.days, i].sort() })}>{d}</button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
