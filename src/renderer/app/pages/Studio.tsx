import { useEffect, useMemo, useState } from 'react';
import { HoursEditor, SpotPicker } from '../components/placement';
import { PetVoice } from '../components/PetVoice';
import { LookFromPhotos } from '../components/LookFromPhotos';
import { PERSONALITIES, type AnimName, type AppState, type Personality, type Placement, type TemplateLook } from '../../../shared/types';
import type { Nav } from '../App';
import { api } from '../hooks';
import { Card, PageHead, Segmented, Slider, Toggle } from '../components/ui';
import { PetCanvas } from '../components/PetCanvas';
import { canvasToPng, generatePet } from '../../lib/templateCat';
import { forgetPack } from '../../lib/sprites';

const SHOWCASE: Array<[AnimName, string]> = [
  ['idle', 'Idle'], ['walk', 'Walk'], ['run', 'Run'], ['sit', 'Sit'], ['happy', 'Purr'], ['sleep', 'Sleep'], ['jump', 'Jump'],
  ['stretch', 'Stretch'], ['play', 'Play'], ['lookAround', 'Look around'], ['groom', 'Groom'], ['roll', 'Roll'],
];

export const PERSONALITY_INFO: Record<Personality, string> = {
  playful: 'Bats at things, chases the cursor a lot',
  lazy: 'Naps often, hard to impress',
  curious: 'Explores windows and looks around',
  shy: 'Keeps to the corners, avoids the cursor',
  energetic: 'Zooms across the screen, jumps a lot',
  cuddly: 'Seeks out the other pets',
};

export function Studio({ state, petId, nav }: { state: AppState; petId?: string; nav: Nav }) {
  const pet = state.pets.find((p) => p.id === petId) ?? state.pets[0];
  const pack = state.packs.find((p) => p.id === pet?.packId);
  const [anim, setAnim] = useState<AnimName>('walk');
  const [look, setLook] = useState<TemplateLook | undefined>(pack?.look);
  const [bust, setBust] = useState('');
  useEffect(() => setLook(pack?.look), [pack?.id]);
  const generated = useMemo(() => (look && pack ? generatePet(pack.id, pet.name, look) : null), [look, pack?.id]);
  if (!pet || !pack) return <div className="page"><PageHead kicker="Studio" title="No pets yet" /><button className="primary" onClick={() => nav('upload')}>Upload a pet</button></div>;
  const update = (patch: Parameters<typeof api.updatePet>[1]) => api.updatePet(pet.id, patch);
  const lookChanged = JSON.stringify(look) !== JSON.stringify(pack.look);
  const saveLook = async () => {
    if (!generated) return;
    await api.updatePack({ pack: generated.pack, atlas: await canvasToPng(generated.canvas) });
    forgetPack(pack.id);
    setBust(String(Date.now()));
  };
  return (
    <div className="page">
      <PageHead kicker="Pet customization studio" title={`Styling ${pet.name}`}>
        <div className="pet-tabs">
          {state.pets.map((p) => <button key={p.id} className={p.id === pet.id ? 'active' : ''} onClick={() => nav(`studio/${p.id}`)}>{p.name}</button>)}
        </div>
      </PageHead>
      <div className="two-col wide-left">
        <Card tone="lilac" className="studio-stage">
          <div className="stage-floor">
            <PetCanvas pack={generated && lookChanged ? generated.pack : pack} atlas={generated && lookChanged ? generated.canvas : undefined}
              bust={bust} anim={anim} size={pet.size * 1.6} width={520} height={300} speed={pet.speed} />
          </div>
          <div className="anim-buttons">
            {SHOWCASE.map(([a, l]) => <button key={a} className={`mini ${a === anim ? 'primary' : ''}`} onClick={() => setAnim(a)}>{l}</button>)}
          </div>
          <p className="fine">{pack.source === 'builtin' ? `${pet.name}'s art comes from your sprite sheets.` : pack.source === 'template' ? 'Generated on this Mac from your photos.' : 'Imported from your sprite sheet.'}</p>
        </Card>
        <Card tone="cream">
          <label className="field"><span>Name</span><input value={pet.name} onChange={(e) => update({ name: e.target.value })} /></label>
          <div className="field"><span>Personality</span>
            <div className="chip-grid">
              {PERSONALITIES.map((p) => (
                <button key={p} className={`choice ${pet.personality === p ? 'on' : ''}`} onClick={() => update({ personality: p })}>
                  <strong>{p}</strong><small>{PERSONALITY_INFO[p]}</small>
                </button>
              ))}
            </div>
          </div>
          <Slider label="Size on screen" value={pet.size} min={48} max={200} step={4} format={(v) => `${v} pt`} onChange={(v) => update({ size: v })} />
          <Slider label="Animation speed" value={pet.speed} min={0.5} max={2} step={0.1} format={(v) => `${v.toFixed(1)}×`} onChange={(v) => update({ speed: v })} />
          <div className="field"><span>Where it appears</span>
            <Segmented<Placement> value={pet.placement} onChange={(v) => update({ placement: v })} options={[['desktop', 'Desktop'], ['browser', 'Browser'], ['both', 'Both']]} />
          </div>
          <Toggle label="Chase my cursor" on={pet.chaseCursor} onChange={(v) => update({ chaseCursor: v })} />
          <Toggle label="Show this pet" on={pet.enabled && !pet.hidden} onChange={(v) => update({ enabled: true, hidden: !v })} />
        </Card>
      </div>
      <div className="two-col">
        <PetVoice pet={pet} species={pack.species} volume={state.settings.sound.volume} />
        <Card tone="sky">
          <h2>Where {pet.name} lives</h2>
          <SpotPicker home={pet.home} what={pet.name} onChange={(home) => update({ home })} />
          <HoursEditor hours={pet.hours} what={pet.name} onChange={(hours) => update({ hours })} />
        </Card>
      </div>
      <LookFromPhotos pet={pet} pack={pack} original={state.packs.find((p) => p.id === pet.id && p.source === 'builtin') ?? null} />
      {look && (
        <Card tone="peach">
          <h2>Look</h2>
          <div className="look-grid">
            {(['fur', 'secondary', 'belly', 'eye', 'nose', 'collar'] as const).map((k) => (
              <label key={k} className="color-field">
                <input type="color" value={look[k] ?? '#ffffff'} onChange={(e) => setLook({ ...look, [k]: e.target.value })} />
                <span>{k === 'secondary' ? 'markings' : k}</span>
              </label>
            ))}
          </div>
          <div className="row wrap">
            <Segmented value={look.pattern} onChange={(v) => setLook({ ...look, pattern: v })} options={[['solid', 'Solid'], ['tabby', 'Tabby'], ['tuxedo', 'Tuxedo'], ['patches', 'Patches'], ['points', 'Points']]} />
            <Segmented value={look.ears} onChange={(v) => setLook({ ...look, ears: v })} options={[['pointy', 'Pointy ears'], ['round', 'Round'], ['floppy', 'Floppy']]} />
            <Segmented value={look.build} onChange={(v) => setLook({ ...look, build: v })} options={[['slim', 'Slim'], ['normal', 'Normal'], ['chonky', 'Chonky']]} />
          </div>
          <div className="row end">
            <button className="primary" disabled={!lookChanged} onClick={saveLook}>Save look</button>
          </div>
        </Card>
      )}
      {pack.source !== 'builtin' && (
        <div className="row end"><button className="danger" onClick={async () => { await api.removePet(pet.id); nav('dashboard'); }}>Remove {pet.name}</button></div>
      )}
    </div>
  );
}
