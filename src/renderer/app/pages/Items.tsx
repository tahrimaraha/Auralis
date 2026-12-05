// Plants (with butterflies), photos, and ocean pictures (with seagulls) that live on the desktop.
import { useState } from 'react';
import type { AppState, SceneItem } from '../../../shared/types';
import { api, uid } from '../hooks';
import { Card, PageHead, Segmented, Slider, Toggle } from '../components/ui';
import { HoursEditor, SpotPicker } from '../components/placement';
import { ItemPreview } from '../components/ItemPreview';
import { photoCanvas, plantCutout } from '../../lib/media';
import { samplePlant } from '../../lib/garden';
import { beachPixelArt, sampleBeach, type BeachMood, type PixelDetail } from '../../lib/ocean';
import { canvasToPng } from '../../lib/templateCat';

const TEXT = {
  plant: {
    kicker: 'Garden',
    title: 'Plants & butterflies',
    intro: 'No pet? Bring a plant instead. Upload a photo of your flower or houseplant and little butterflies will fly from flower to flower on your screen.',
    add: 'Add a plant photo',
    drop: 'Drop a photo of your plant here, or click to choose',
    tip: 'A plain wall or sheet behind the plant gives the cleanest cut-out.',
    empty: 'No plants yet.',
    what: 'the plant',
  },
  photo: {
    kicker: 'Memories',
    title: 'Photos with your pet',
    intro: 'Put a favourite photo of you and your pet on your desktop, in a little frame. Drag it wherever you like.',
    add: 'Add a photo',
    drop: 'Drop a photo of you with your pet, or click to choose',
    tip: 'Photos stay on this Mac.',
    empty: 'No photos yet.',
    what: 'the photo',
  },
  ocean: {
    kicker: 'Ocean',
    title: 'Your beach in pixels',
    intro: 'Love the ocean? Post a photo of a sunrise, a sunset or any beach you love. Auralis turns it into pixel art, puts it in a sandy postcard or a porthole, makes the water sparkle and sends seagulls gliding over it.',
    add: 'Post an ocean photo',
    drop: 'Drop a sunrise, sunset or beach photo here, or click to choose',
    tip: 'Wide shots with the horizon in view look best. Photos stay on this Mac.',
    empty: 'No ocean pictures yet.',
    what: 'the picture',
  },
};

type Kind = keyof typeof TEXT;
const SHOW_KEY = { plant: 'plants', photo: 'photos', ocean: 'ocean' } as const;
const MOODS: Array<[BeachMood, string, string]> = [
  ['sunrise', '🌅', 'Sunrise'],
  ['sunset', '🌇', 'Sunset'],
  ['day', '🏖', 'Sunny day'],
  ['night', '🌙', 'Moonlit night'],
];

export function ItemsPage({ state, kind }: { state: AppState; kind: Kind }) {
  const t = TEXT[kind];
  const items = state.items.filter((i) => i.kind === kind);
  const show = state.settings.show;
  const showKey = SHOW_KEY[kind];
  const shown = show[showKey];
  const ocean = kind === 'ocean';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<PixelDetail>('medium');

  const add = async (canvas: HTMLCanvasElement, name: string) => {
    const item: SceneItem = {
      id: `${kind}-${uid()}`, kind, name, image: '', size: kind === 'plant' ? 150 : ocean ? 160 : 170, aspect: canvas.width / canvas.height,
      home: { spot: kind === 'plant' ? 'bottom-left' : ocean ? 'top-left' : 'top-right' }, enabled: true,
      butterflies: kind === 'plant' ? 3 : ocean ? 2 : 0,
      frame: 'polaroid', createdAt: Date.now(),
    };
    await api.addItem({ item, png: await canvasToPng(canvas) });
    if (!shown) await api.updateSettings({ show: { ...show, [showKey]: true } });
  };

  const addFiles = async (list: FileList | null) => {
    const files = [...(list ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    setError('');
    try {
      for (const f of files) {
        setBusy(kind === 'plant' ? 'Cutting your plant out of the photo…' : ocean ? 'Painting your beach in pixels…' : 'Framing your photo…');
        const base = f.name.replace(/\.[^.]+$/, '').slice(0, 30) || (kind === 'plant' ? 'My plant' : ocean ? 'My beach' : 'Us');
        if (kind === 'plant') {
          const { canvas } = await plantCutout(f);
          await add(canvas, base);
        } else if (ocean) {
          await add(await beachPixelArt(f, detail), base);
        } else {
          await add(await photoCanvas(f), base);
        }
      }
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
    setBusy('');
  };

  const update = (id: string, patch: Partial<SceneItem>) => api.updateItem(id, patch);

  return (
    <div className={`page ${ocean ? 'ocean-page' : ''}`}>
      <PageHead kicker={t.kicker} title={t.title}>
        <Toggle label={kind === 'plant' ? 'Show plants on my screen' : ocean ? 'Show the ocean on my screen' : 'Show photos on my screen'} on={shown}
          onChange={(v) => api.updateSettings({ show: { ...show, [showKey]: v } })} />
      </PageHead>
      <p className="lead-left">{t.intro}</p>

      <div className="two-col">
        <Card tone={kind === 'plant' ? 'mint' : ocean ? 'sea' : 'pink'}>
          <h2>{t.add}</h2>
          {ocean && (
            <div className="field"><span>Pixel size</span>
              <Segmented value={detail} onChange={setDetail} options={[['chunky', 'Chunky'], ['medium', 'Medium'], ['fine', 'Fine']]} />
            </div>
          )}
          <label className="dropzone" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addFiles(e.dataTransfer.files); }}>
            <input type="file" accept="image/*" multiple onChange={(e) => void addFiles(e.target.files)} />
            <span className="drop-icon">{kind === 'plant' ? '🪴' : ocean ? '🌊' : '🖼'}</span>
            <strong>{busy || t.drop}</strong>
            <span className="muted">{t.tip}</span>
          </label>
          {error && <p className="error">{error}</p>}
          {kind === 'plant' && (
            <>
              <h3>No photo handy? Pick one of ours</h3>
              <div className="row wrap">
                {(['daisy', 'tulip', 'lavender'] as const).map((k) => (
                  <button key={k} className="secondary" onClick={() => add(samplePlant(k), k[0].toUpperCase() + k.slice(1) + 's')}>
                    {k === 'daisy' ? '🌼' : k === 'tulip' ? '🌷' : '💜'} {k[0].toUpperCase() + k.slice(1)} pot
                  </button>
                ))}
              </div>
            </>
          )}
          {ocean && (
            <>
              <h3>No photo handy? Pick one of our pixel beaches</h3>
              <div className="row wrap">
                {MOODS.map(([m, icon, label]) => (
                  <button key={m} className="secondary" onClick={() => add(sampleBeach(m), label)}>{icon} {label}</button>
                ))}
              </div>
            </>
          )}
        </Card>
        <Card tone="cream">
          <h2>How it works</h2>
          <ul className="howto">
            <li>{kind === 'plant' ? 'Plants sit in a corner of your screen and sway a little.' : ocean ? 'Your beach becomes a little pixel-art picture in a corner of your screen.' : 'Photos sit in a corner of your screen in a frame.'}</li>
            <li><b>Drag</b> {t.what} anywhere: it stays where you drop it.</li>
            {kind === 'plant' && <li>Butterflies visit the flowers. Tap the plant and they flutter off; move your cursor close and they fly away.</li>}
            {ocean && <li>The water twinkles and seagulls glide over it. Choose a sandy postcard, a ship's porthole, or no frame.</li>}
            {ocean && <li>Want the whole app to feel like the seaside? Turn on <b>Ocean colours</b> below.</li>}
            <li>Set the hours it shows up, or hide it any time from the 🐾 menu.</li>
          </ul>
          {ocean && (
            <Toggle label="Ocean colours" hint="Paint the whole Auralis window in sea blues and sand." on={state.settings.theme === 'ocean'}
              onChange={(v) => api.updateSettings({ theme: v ? 'ocean' : 'blossom' })} />
          )}
        </Card>
      </div>

      {items.length === 0 && <p className="muted">{t.empty}</p>}
      <div className="item-grid">
        {items.map((it) => (
          <Card key={it.id} tone={kind === 'plant' ? 'mint' : ocean ? 'sea' : 'peach'} className="item-card">
            <div className={`item-art ${ocean ? 'beach' : ''}`}>
              <ItemPreview kind={kind} file={it.image} butterflies={it.butterflies} frame={it.frame} />
            </div>
            <div className="row between">
              <input className="name-input" value={it.name} onChange={(e) => update(it.id, { name: e.target.value })} />
              <Toggle label="On screen" on={it.enabled} onChange={(v) => update(it.id, { enabled: v })} />
            </div>
            <Slider label="Size" value={it.size} min={60} max={360} step={10} format={(v) => `${v} pt`} onChange={(v) => update(it.id, { size: v })} />
            {kind === 'plant' && <Slider label="Butterflies" value={it.butterflies} min={0} max={6} onChange={(v) => update(it.id, { butterflies: v })} format={(v) => (v ? `${v} 🦋` : 'none')} />}
            {ocean && <Slider label="Seagulls" value={it.butterflies} min={0} max={6} onChange={(v) => update(it.id, { butterflies: v })} format={(v) => (v ? `${v} 🕊` : 'none')} />}
            {kind !== 'plant' && (
              <div className="field"><span>Frame</span>
                <Segmented value={it.frame} onChange={(v) => update(it.id, { frame: v })}
                  options={ocean ? [['polaroid', 'Sandy postcard'], ['round', 'Porthole'], ['none', 'No frame']] : [['polaroid', 'Polaroid'], ['round', 'Round'], ['none', 'No frame']]} />
              </div>
            )}
            <div className="field"><span>Where it sits</span>
              <SpotPicker home={it.home} allowRoam={false} what={t.what} onChange={(home) => update(it.id, { home })} />
            </div>
            <HoursEditor hours={it.hours} what={t.what} onChange={(hours) => update(it.id, { hours })} />
            <div className="row end">
              <button className="danger small" onClick={() => api.removeItem(it.id)}>Remove</button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
