// One place to decide what is on screen, where it lives and when.
import type { AppState, PetConfig } from '../../../shared/types';
import type { Nav } from '../App';
import { api } from '../hooks';
import { Card, PageHead, Slider, Toggle } from '../components/ui';
import { HoursEditor, SpotPicker } from '../components/placement';
import { PetCanvas } from '../components/PetCanvas';
import { synthMeow, synthPurr } from '../../lib/sounds';

export function MyScreen({ state, nav }: { state: AppState; nav: Nav }) {
  const s = state.settings;
  const plants = state.items.filter((i) => i.kind === 'plant');
  const photos = state.items.filter((i) => i.kind === 'photo');
  const ocean = state.items.filter((i) => i.kind === 'ocean');
  const update = (id: string, patch: Partial<PetConfig>) => api.updatePet(id, patch);
  return (
    <div className="page">
      <PageHead kicker="My screen" title="What lives on your screen" />

      <div className="choice-row">
        <button className={`big-choice ${s.show.pets ? 'on' : ''}`} onClick={() => api.updateSettings({ show: { ...s.show, pets: !s.show.pets } })}>
          <span className="big-emoji">🐱</span>
          <strong>Pets</strong>
          <small>{state.pets.length} {state.pets.length === 1 ? 'pet' : 'pets'}</small>
          <span className="check-dot">{s.show.pets ? '✓' : ''}</span>
        </button>
        <button className={`big-choice ${s.show.plants ? 'on' : ''}`} onClick={() => (plants.length ? api.updateSettings({ show: { ...s.show, plants: !s.show.plants } }) : nav('garden'))}>
          <span className="big-emoji">🪴</span>
          <strong>Plants &amp; butterflies</strong>
          <small>{plants.length ? `${plants.length} ${plants.length === 1 ? 'plant' : 'plants'}` : 'Add your first plant →'}</small>
          <span className="check-dot">{s.show.plants && plants.length ? '✓' : ''}</span>
        </button>
        <button className={`big-choice ${s.show.photos ? 'on' : ''}`} onClick={() => (photos.length ? api.updateSettings({ show: { ...s.show, photos: !s.show.photos } }) : nav('photos'))}>
          <span className="big-emoji">🖼</span>
          <strong>Photos</strong>
          <small>{photos.length ? `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}` : 'Add a photo with your pet →'}</small>
          <span className="check-dot">{s.show.photos && photos.length ? '✓' : ''}</span>
        </button>
        <button className={`big-choice ${s.show.ocean ? 'on' : ''}`} onClick={() => (ocean.length ? api.updateSettings({ show: { ...s.show, ocean: !s.show.ocean } }) : nav('ocean'))}>
          <span className="big-emoji">🌊</span>
          <strong>Ocean &amp; seagulls</strong>
          <small>{ocean.length ? `${ocean.length} ${ocean.length === 1 ? 'beach' : 'beaches'}` : 'Post a sunrise or sunset →'}</small>
          <span className="check-dot">{s.show.ocean && ocean.length ? '✓' : ''}</span>
        </button>
      </div>

      <h2 className="section-title">Where your pets live</h2>
      <p className="muted">Pick a corner so they never sit in the middle of your work, or drag a pet anywhere on screen and it stays there.</p>
      <div className="item-grid">
        {state.pets.map((pet) => {
          const pack = state.packs.find((p) => p.id === pet.packId);
          return (
            <Card key={pet.id} tone="lilac" className="item-card">
              <div className="row between">
                <div className="row" style={{ marginTop: 0 }}>
                  {pack && <PetCanvas pack={pack} anim="sit" size={46} width={64} height={58} />}
                  <h2 style={{ margin: 0 }}>{pet.name}</h2>
                </div>
                <Toggle label="On screen" on={pet.enabled && !pet.hidden} onChange={(v) => update(pet.id, { enabled: true, hidden: !v })} />
              </div>
              <SpotPicker home={pet.home} what={pet.name} onChange={(home) => update(pet.id, { home })} />
              <HoursEditor hours={pet.hours} what={pet.name} onChange={(hours) => update(pet.id, { hours })} />
            </Card>
          );
        })}
      </div>

      <div className="two-col">
        <Card tone="cream">
          <h2>Moving things around</h2>
          <Toggle label="Stay where I drop them" hint="Drag a pet with the mouse and let go: that becomes its new home spot." on={s.stayWhereDropped} onChange={(v) => api.updateSettings({ stayWhereDropped: v })} />
          <Toggle label="Chase my cursor sometimes" hint="Pets join in when your mouse moves near them." on={s.chaseCursor} onChange={(v) => api.updateSettings({ chaseCursor: v })} />
          <Toggle label="Roaming pets sit on windows" hint="Only for pets set to roam the whole screen." on={s.perchOnWindows} onChange={(v) => api.updateSettings({ perchOnWindows: v })} />
        </Card>
        <Card tone="peach">
          <h2>Sounds</h2>
          <Toggle label="Pets make sounds" hint="A meow when you click them, a purr when they're happy. Add your pet's own sounds in the Studio." on={s.sound.enabled} onChange={(v) => api.updateSettings({ sound: { ...s.sound, enabled: v } })} />
          <Slider label="Volume" value={Math.round(s.sound.volume * 100)} min={0} max={100} step={5} format={(v) => `${v}%`} onChange={(v) => api.updateSettings({ sound: { ...s.sound, volume: v / 100 } })} />
          <div className="row">
            <button className="secondary" onClick={() => synthMeow(s.sound.volume)}>▶ Meow</button>
            <button className="secondary" onClick={() => synthPurr(s.sound.volume)}>▶ Purr</button>
          </div>
        </Card>
      </div>
    </div>
  );
}
