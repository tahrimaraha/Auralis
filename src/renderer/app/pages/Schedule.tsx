import { useState } from 'react';
import type { ActivityMode, AppState, AppStatus, BlockActivity, ScheduleBlock } from '../../../shared/types';
import { toMinutes } from '../../../shared/schedule';
import { api, relDay, uid } from '../hooks';
import { Card, PageHead, Pill, Segmented, Slider, Toggle } from '../components/ui';

const MODES: Array<[ActivityMode, string, string, string]> = [
  ['always', 'Always active', 'Out and about all day. Still sleeps during your sleep blocks.', '☀️'],
  ['scheduled', 'Scheduled', 'Follows the time blocks below, day by day.', '🗓'],
  ['focus', 'Focus', 'Sleeps or hides while focus apps are in front, or during a focus session.', '🎧'],
  ['sleep', 'Sleep', 'Curls up and stays asleep until you change it.', '💤'],
  ['random', 'Random', 'Pops in and out at random times.', '🎲'],
  ['manual', 'Manual', 'Only does what you ask, from the menu or the dashboard.', '🎮'],
];

const ACTS: Array<[BlockActivity, string]> = [['active', 'Free time'], ['walk', 'Walk around'], ['play', 'Play'], ['sleep', 'Sleep'], ['hidden', 'Hidden']];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COLORS: Record<BlockActivity, string> = { active: 'var(--mint)', walk: 'var(--sky)', play: 'var(--peach)', sleep: 'var(--lilac)', hidden: 'var(--gray)' };

export function Schedule({ state, status }: { state: AppState; status: AppStatus | null }) {
  const s = state.settings;
  const [draft, setDraft] = useState<ScheduleBlock>({ id: '', label: 'Study time', days: [1, 2, 3, 4, 5], start: '14:00', end: '16:00', activity: 'hidden' });
  const [newApp, setNewApp] = useState('');
  const saveBlocks = (schedule: ScheduleBlock[]) => api.updateSettings({ schedule });
  const focusOn = s.focus.sessionUntil > Date.now();
  return (
    <div className="page">
      <PageHead kicker="Schedule manager" title="When are your pets out?">
        {status?.next && <Pill tone="lilac">Next: {status.next.label}, {relDay(status.next.at)}</Pill>}
      </PageHead>

      <div className="mode-grid">
        {MODES.map(([m, title, desc, icon]) => (
          <button key={m} className={`mode-tile ${s.mode === m ? 'active' : ''}`} onClick={() => api.updateSettings({ mode: m })}>
            <span className="mode-icon">{icon}</span>
            <strong>{title}</strong>
            <span>{desc}</span>
          </button>
        ))}
      </div>

      <div className="two-col">
        <Card tone="cream">
          <h2>Weekly timeline</h2>
          <p className="muted">
            {s.mode === 'scheduled' ? 'Pets follow these blocks.' : s.mode === 'always' ? 'In Always active mode only the sleep blocks apply.' : 'Switch to Scheduled mode to follow every block.'}
          </p>
          <div className="timeline">
            <div className="timeline-hours">{[0, 6, 12, 18, 24].map((h) => <span key={h} style={{ left: `${(h / 24) * 100}%` }}>{h === 24 ? '' : `${h}:00`}</span>)}</div>
            {DAYS.map((d, di) => (
              <div className="timeline-row" key={d}>
                <span className="timeline-day">{d}</span>
                <div className="timeline-track">
                  {s.schedule.filter((b) => b.days.includes(di) || (toMinutes(b.end) < toMinutes(b.start) && b.days.includes((di + 6) % 7))).flatMap((b) => {
                    const st = toMinutes(b.start), en = toMinutes(b.end);
                    const parts: Array<[number, number]> = [];
                    if (st < en) { if (b.days.includes(di)) parts.push([st, en]); }
                    else {
                      if (b.days.includes(di)) parts.push([st, 1440]);
                      if (b.days.includes((di + 6) % 7)) parts.push([0, en]);
                    }
                    return parts.map(([a, z], k) => (
                      <span key={b.id + k} className="block" title={`${b.label} ${b.start}–${b.end}`} style={{ left: `${(a / 1440) * 100}%`, width: `${((z - a) / 1440) * 100}%`, background: COLORS[b.activity] }} />
                    ));
                  })}
                </div>
              </div>
            ))}
          </div>
          <ul className="block-list">
            {s.schedule.map((b) => (
              <li key={b.id}>
                <span className="swatch" style={{ background: COLORS[b.activity] }} />
                <span className="grow"><strong>{b.label}</strong> <span className="muted">{b.start}–{b.end} · {b.days.length === 7 ? 'every day' : b.days.map((d) => DAYS[d]).join(' ')} · {ACTS.find((a) => a[0] === b.activity)?.[1]}</span></span>
                <button className="ghost small" onClick={() => setDraft(b)}>Edit</button>
                <button className="ghost small" onClick={() => saveBlocks(s.schedule.filter((x) => x.id !== b.id))}>Remove</button>
              </li>
            ))}
          </ul>
          <Segmented value={s.outsideBlocks} onChange={(v) => api.updateSettings({ outsideBlocks: v })}
            options={[['active', 'Outside blocks: free time'], ['sleep', 'Sleep'], ['hidden', 'Hidden']]} />
        </Card>

        <Card tone="pink">
          <h2>{draft.id ? 'Edit block' : 'Add a block'}</h2>
          <label className="field"><span>Name</span><input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></label>
          <div className="day-chips">
            {DAYS.map((d, i) => (
              <button key={d} className={draft.days.includes(i) ? 'on' : ''}
                onClick={() => setDraft({ ...draft, days: draft.days.includes(i) ? draft.days.filter((x) => x !== i) : [...draft.days, i].sort() })}>{d}</button>
            ))}
          </div>
          <div className="row">
            <label className="field"><span>Start</span><input type="time" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} /></label>
            <label className="field"><span>End</span><input type="time" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} /></label>
          </div>
          <Segmented value={draft.activity} options={ACTS} onChange={(v) => setDraft({ ...draft, activity: v })} />
          <div className="row end">
            {draft.id && <button className="ghost" onClick={() => setDraft({ ...draft, id: '' })}>New instead</button>}
            <button className="primary" disabled={!draft.days.length} onClick={() => {
              const block = { ...draft, id: draft.id || uid() };
              saveBlocks(draft.id ? s.schedule.map((b) => (b.id === draft.id ? block : b)) : [...s.schedule, block]);
              setDraft({ ...block, id: '' });
            }}>{draft.id ? 'Save block' : 'Add block'}</button>
          </div>
          <p className="fine">A block whose end is before its start runs past midnight, like 23:00–07:00 for bedtime.</p>
        </Card>
      </div>

      <div className="three-col">
        <Card tone="lilac">
          <h2>Focus</h2>
          <Segmented value={s.focus.behavior} onChange={(v) => api.updateSettings({ focus: { ...s.focus, behavior: v } })} options={[['sleep', 'Pets nap'], ['hide', 'Pets hide']]} />
          <p className="muted">Focus switches on when one of these apps is in front{status?.frontApp ? ` (now: ${status.frontApp})` : ''}:</p>
          <div className="tag-list">
            {s.focus.apps.map((a) => (
              <span key={a} className="tag">{a}<button onClick={() => api.updateSettings({ focus: { ...s.focus, apps: s.focus.apps.filter((x) => x !== a) } })}>×</button></span>
            ))}
          </div>
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (newApp.trim()) api.updateSettings({ focus: { ...s.focus, apps: [...s.focus.apps, newApp.trim()] } }); setNewApp(''); }}>
            <input placeholder="App name, e.g. Code" value={newApp} onChange={(e) => setNewApp(e.target.value)} />
            <button className="secondary">Add</button>
          </form>
          <div className="row">
            {focusOn
              ? <button className="primary" onClick={() => api.focus(0)}>End focus session</button>
              : [25, 50, 90].map((m) => <button key={m} className="secondary" onClick={() => api.focus(m)}>{m} min session</button>)}
          </div>
        </Card>
        <Card tone="peach">
          <h2>Random mode</h2>
          <Slider label="Out for at least" value={s.random.activeMin} min={1} max={60} format={(v) => `${v} min`} onChange={(v) => api.updateSettings({ random: { ...s.random, activeMin: v, activeMax: Math.max(v, s.random.activeMax) } })} />
          <Slider label="Out for at most" value={s.random.activeMax} min={1} max={120} format={(v) => `${v} min`} onChange={(v) => api.updateSettings({ random: { ...s.random, activeMax: Math.max(v, s.random.activeMin) } })} />
          <Slider label="Rest at least" value={s.random.restMin} min={1} max={120} format={(v) => `${v} min`} onChange={(v) => api.updateSettings({ random: { ...s.random, restMin: v, restMax: Math.max(v, s.random.restMax) } })} />
          <Slider label="Rest at most" value={s.random.restMax} min={1} max={240} format={(v) => `${v} min`} onChange={(v) => api.updateSettings({ random: { ...s.random, restMax: Math.max(v, s.random.restMin) } })} />
        </Card>
        <Card tone="mint">
          <h2>Behaviour</h2>
          <Slider label="Activity frequency" value={s.activityFrequency} min={0.3} max={2} step={0.1}
            format={(v) => (v < 0.7 ? 'Calm' : v < 1.3 ? 'Normal' : 'Busy')} onChange={(v) => api.updateSettings({ activityFrequency: v })} />
          <Toggle label="Cursor chasing" hint="Pets may chase your mouse when it moves near them." on={s.chaseCursor} onChange={(v) => api.updateSettings({ chaseCursor: v })} />
          <Toggle label="Pets play together" on={s.petsInteract} onChange={(v) => api.updateSettings({ petsInteract: v })} />
          <Toggle label="Sit on top of windows" on={s.perchOnWindows} onChange={(v) => api.updateSettings({ perchOnWindows: v })} />
        </Card>
      </div>
    </div>
  );
}
