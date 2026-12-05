import type { AppState, AppStatus, PetCommand } from '../../../shared/types';
import type { Nav } from '../App';
import { api, relDay, useWorld } from '../hooks';
import { Card, PageHead, Pill } from '../components/ui';
import { PetCanvas } from '../components/PetCanvas';

const CONTROLS: Array<[PetCommand, string]> = [
  ['sit', 'Sit'], ['purr', 'Purr'], ['walk', 'Walk'], ['run', 'Zoom'], ['play', 'Play'], ['jump', 'Jump'],
  ['groom', 'Groom'], ['roll', 'Roll'], ['lookAround', 'Look'], ['chase', 'Chase me'], ['come', 'Come here'],
];

const MODE_NAMES: Record<string, string> = {
  always: 'Always active', scheduled: 'Scheduled', focus: 'Focus', sleep: 'Sleep', random: 'Random', manual: 'Manual',
};

export function Dashboard({ state, status, nav }: { state: AppState; status: AppStatus | null; nav: Nav }) {
  const world = useWorld();
  const visible = status?.directive.visible ?? true;
  const focusOn = state.settings.focus.sessionUntil > Date.now();
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return (
    <div className="page">
      <PageHead kicker={hello} title="Your pets today">
        <Pill tone={visible ? 'mint' : 'lilac'}>{status?.directive.reason ?? '…'}</Pill>
      </PageHead>

      <div className="quick-actions">
        {visible
          ? <button className="chip-btn" onClick={() => api.hideAll(null)}>🙈 Hide all</button>
          : <button className="chip-btn on" onClick={() => api.showAll()}>👀 Show all</button>}
        <button className="chip-btn" onClick={() => api.hideAll(15)}>⏱ Hide 15 min</button>
        <button className="chip-btn" onClick={() => api.commandAll('sleep')}>💤 Everyone nap</button>
        <button className="chip-btn" onClick={() => api.commandAll('wake')}>☀️ Wake up</button>
        <button className="chip-btn" onClick={() => api.commandAll('come')}>🐾 Come here</button>
        <button className={`chip-btn ${focusOn ? 'on' : ''}`} onClick={() => api.focus(focusOn ? 0 : 25)}>
          {focusOn ? '✓ End focus session' : '🎧 Focus 25 min'}
        </button>
      </div>

      <div className="masonry">
        {state.pets.map((pet, i) => {
          const pack = state.packs.find((p) => p.id === pet.packId);
          const snap = world.get(pet.id);
          const off = !pet.enabled || pet.hidden || !visible;
          const st = off ? 'Hidden' : snap?.sleeping ? 'Sleeping' : 'Active';
          const tones = ['pink', 'lilac', 'peach', 'mint', 'sky'] as const;
          return (
            <Card key={pet.id} tone={tones[i % tones.length]} className="pet-card">
              <div className="pet-card-art">
                {pack && <PetCanvas pack={pack} anim={off ? 'sleep' : snap?.anim ?? 'idle'} animStart={snap?.animStart} facing={snap?.facing} size={110} width={240} height={150} />}
              </div>
              <div className="pet-card-head">
                <div>
                  <h2>{pet.name}</h2>
                  <div className="muted">{pack?.traits?.join(' · ') ?? pet.personality}</div>
                </div>
                <Pill tone={st === 'Active' ? 'mint' : st === 'Sleeping' ? 'lilac' : 'gray'}>{st}</Pill>
              </div>
              <div className="activity">
                <span className="activity-label">Right now</span>
                <span className="activity-text">{off ? 'Out of sight' : snap?.activity ?? 'Settling in…'}</span>
              </div>
              <div className="activity">
                <span className="activity-label">Next on the schedule</span>
                <span className="activity-text small">{status?.next ? `${status.next.label}, ${relDay(status.next.at)}` : `Nothing planned (${MODE_NAMES[state.settings.mode]})`}</span>
              </div>
              <div className="controls">
                {snap?.sleeping
                  ? <button className="mini primary" onClick={() => api.command(pet.id, 'wake')}>Wake up</button>
                  : <button className="mini" onClick={() => api.command(pet.id, 'sleep')}>Nap</button>}
                {CONTROLS.map(([c, l]) => <button key={c} className="mini" onClick={() => api.command(pet.id, c)}>{l}</button>)}
              </div>
              <div className="pet-card-foot">
                <button className="ghost small" onClick={() => api.updatePet(pet.id, { hidden: !pet.hidden })}>{pet.hidden ? 'Show' : 'Hide'}</button>
                <button className="ghost small" onClick={() => api.updatePet(pet.id, { chaseCursor: !pet.chaseCursor })}>
                  Cursor chasing: {pet.chaseCursor ? 'on' : 'off'}
                </button>
                <button className="ghost small" onClick={() => nav(`studio/${pet.id}`)}>Customize</button>
              </div>
            </Card>
          );
        })}

        <Card tone="cream" className="add-card">
          <div className="add-plus">+</div>
          <h2>Add your own pet</h2>
          <p className="muted">Upload a few photos, or import a sprite sheet you already have.</p>
          <button className="primary" onClick={() => nav('upload')}>Upload photos</button>
        </Card>

        <Card tone="sky" className="mode-card">
          <div className="kicker">Activity mode</div>
          <h2>{MODE_NAMES[state.settings.mode]}</h2>
          <p className="muted">{status?.frontApp ? `In front: ${status.frontApp}` : 'Pets follow your schedule even when Chrome is closed.'}</p>
          <button className="secondary" onClick={() => nav('schedule')}>Edit schedule</button>
        </Card>
      </div>
    </div>
  );
}
