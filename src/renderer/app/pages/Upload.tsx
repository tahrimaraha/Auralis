import { useEffect, useMemo, useRef, useState } from 'react';
import { PERSONALITIES, type AnimName, type AppState, type PetConfig, type Personality, type TemplateLook } from '../../../shared/types';
import type { Nav } from '../App';
import { api, uid } from '../hooks';
import { Card, PageHead, Segmented } from '../components/ui';
import { PetCanvas } from '../components/PetCanvas';
import { GENERATORS, analyzePhoto, fileToCanvas, mergeLooks, packFromSheet, sampleColor, type PhotoAnalysis } from '../../lib/photo';
import { canvasToPng, generatePet } from '../../lib/templateCat';
import { fileBytes, videoFrames } from '../../lib/media';
import { PERSONALITY_INFO } from './Studio';

const ROW_CHOICES: Array<AnimName | 'skip'> = ['idle', 'walk', 'run', 'sit', 'sleep', 'jump', 'play', 'groom', 'stretch', 'roll', 'lookAround', 'skip'];

export function Upload({ nav }: { state: AppState; nav: Nav }) {
  const [tab, setTab] = useState<'photos' | 'sheet'>('photos');
  return (
    <div className="page">
      <PageHead kicker="Upload your pet" title="Bring your pet to life">
        <Segmented value={tab} onChange={setTab} options={[['photos', 'From photos'], ['sheet', 'Import a sprite sheet']]} />
      </PageHead>
      {tab === 'photos' ? <FromPhotos nav={nav} /> : <FromSheet nav={nav} />}
    </div>
  );
}

function baseConfig(name: string, personality: Personality): PetConfig {
  return { id: uid(), packId: '', name, personality, size: 96, speed: 1, placement: 'desktop', chaseCursor: true, enabled: true, hidden: false, photos: [], createdAt: Date.now() };
}

function FromPhotos({ nav }: { nav: Nav }) {
  const [files, setFiles] = useState<Blob[]>([]);
  const [sounds, setSounds] = useState<File[]>([]);
  const [note, setNote] = useState('');
  const [analyses, setAnalyses] = useState<PhotoAnalysis[]>([]);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [personality, setPersonality] = useState<Personality>('playful');
  const [look, setLook] = useState<TemplateLook | null>(null);
  const [eyeMode, setEyeMode] = useState(false);
  const [gen, setGen] = useState(GENERATORS[0].id);
  const [selected, setSelected] = useState(0);
  const photoRef = useRef<HTMLCanvasElement>(null);

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const all0 = [...list];
    const audio = all0.filter((f) => f.type.startsWith('audio/'));
    if (audio.length) { setSounds((x) => [...x, ...audio]); setNote(`Added ${audio.length} ${audio.length === 1 ? 'sound' : 'sounds'}.`); }
    const fs: Blob[] = all0.filter((f) => f.type.startsWith('image/'));
    const videos = all0.filter((f) => f.type.startsWith('video/'));
    if (!fs.length && !videos.length) return;
    setBusy(true);
    for (const v of videos) {
      // A video becomes a handful of still frames, as if you had taken several photos.
      try { fs.push(...(await videoFrames(v, 4))); setNote(`Took 4 frames from ${v.name}.`); }
      catch (e) { setNote(String(e instanceof Error ? e.message : e)); }
    }
    if (!fs.length) { setBusy(false); return; }
    const more = await Promise.all(fs.map((f) => analyzePhoto(f)));
    const all = [...analyses, ...more];
    setFiles((x) => [...x, ...fs]);
    setAnalyses(all);
    setLook((l) => ({ ...mergeLooks(all.map((a) => a.suggested)), eye: l?.eye ?? all[0].suggested.eye }));
    setBusy(false);
  };

  useEffect(() => {
    const a = analyses[selected];
    const c = photoRef.current;
    if (!a || !c) return;
    c.width = a.source.width; c.height = a.source.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(eyeMode ? a.source : a.cutout, 0, 0);
  }, [analyses, selected, eyeMode]);

  const preview = useMemo(() => (look ? generatePet('preview', name || 'Your pet', look) : null), [look, name]);

  const create = async () => {
    if (!look) return;
    const g = GENERATORS.find((x) => x.id === gen)!;
    const id = `pet-${uid()}`;
    const { pack, canvas } = await g.generate({ id, name: name || 'Buddy', look, photos: analyses });
    const photos = await Promise.all(files.map(async (f) => canvasToPng(await fileToCanvas(f, 1600))));
    const cfg = await api.addPet({ config: { ...baseConfig(name || 'Buddy', personality), packId: id }, pack, atlas: await canvasToPng(canvas), photos });
    if (sounds.length) await api.addPetSounds(cfg.id, await Promise.all(sounds.map(async (f) => ({ ...(await fileBytes(f)), name: f.name.replace(/\.[^.]+$/, '') }))));
    nav(`studio/${cfg.id}`);
  };

  return (
    <div className="two-col">
      <div className="stack">
        <Card tone="pink">
          <h2>1. Photos, videos &amp; voice</h2>
          <label className="dropzone" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addFiles(e.dataTransfer.files); }}>
            <input type="file" accept="image/*,video/*,audio/*" multiple onChange={(e) => void addFiles(e.target.files)} />
            <span className="drop-icon">📷 🎬 🎵</span>
            <strong>{busy ? 'Looking closely at your photos…' : 'Drop photos, a video or a sound clip here'}</strong>
            <span className="muted">Side views and full-body shots work best. A short video works too. Add a clip of your pet's meow and it plays when you click them.</span>
          </label>
          {note && <p className="fine">{note}</p>}
          {sounds.length > 0 && <div className="row wrap">{sounds.map((f, i) => (
            <span key={i} className="pill pill-mint">🎵 {f.name} <button className="ghost small" onClick={() => setSounds(sounds.filter((_, j) => j !== i))}>✕</button></span>
          ))}</div>}
          {analyses.length > 0 && (
            <>
              <div className="thumbs">
                {analyses.map((a, i) => (
                  <button key={i} className={`thumb ${i === selected ? 'on' : ''}`} onClick={() => setSelected(i)}>
                    <img src={a.cutout.toDataURL()} alt="" />
                    {a.confidence === 'rough' && <span className="thumb-warn" title="Busy background: the cut-out is a guess">~</span>}
                  </button>
                ))}
              </div>
              <div className={`photo-pick ${eyeMode ? 'picking' : ''}`}>
                <canvas ref={photoRef} onClick={(e) => {
                  if (!eyeMode || !look) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const a = analyses[selected];
                  const x = Math.round(((e.clientX - r.left) / r.width) * a.source.width);
                  const y = Math.round(((e.clientY - r.top) / r.height) * a.source.height);
                  setLook({ ...look, eye: sampleColor(a.source, x, y) });
                  setEyeMode(false);
                }} />
              </div>
              <div className="row">
                <button className={eyeMode ? 'primary' : 'secondary'} onClick={() => setEyeMode(!eyeMode)}>{eyeMode ? 'Now click your pet’s eye' : '👁 Pick eye colour from photo'}</button>
                <div className="palette">{analyses[selected].colors.map((c) => <span key={c.hex} title={`${Math.round(c.share * 100)}%`} style={{ background: c.hex }} />)}</div>
              </div>
            </>
          )}
        </Card>
        <Card tone="cream">
          <h2>2. About your pet</h2>
          <label className="field"><span>Name</span><input value={name} placeholder="Mochi" onChange={(e) => setName(e.target.value)} /></label>
          <div className="chip-grid">
            {PERSONALITIES.map((p) => (
              <button key={p} className={`choice ${personality === p ? 'on' : ''}`} onClick={() => setPersonality(p)}><strong>{p}</strong><small>{PERSONALITY_INFO[p]}</small></button>
            ))}
          </div>
        </Card>
      </div>
      <div className="stack">
        <Card tone="lilac" className="studio-stage">
          <h2>3. Your pixel {name || 'pet'}</h2>
          {preview ? (
            <>
              <div className="stage-floor"><PetCanvas pack={preview.pack} atlas={preview.canvas} roam size={120} width={460} height={190} /></div>
              <div className="look-grid">
                {(['fur', 'secondary', 'belly', 'eye'] as const).map((k) => (
                  <label key={k} className="color-field">
                    <input type="color" value={look![k]} onChange={(e) => setLook({ ...look!, [k]: e.target.value })} />
                    <span>{k === 'secondary' ? 'markings' : k}</span>
                  </label>
                ))}
              </div>
              <Segmented value={look!.pattern} onChange={(v) => setLook({ ...look!, pattern: v })} options={[['solid', 'Solid'], ['tabby', 'Tabby'], ['tuxedo', 'Tuxedo'], ['patches', 'Patches'], ['points', 'Points']]} />
              <div className="row wrap">
                <Segmented value={look!.ears} onChange={(v) => setLook({ ...look!, ears: v })} options={[['pointy', 'Pointy ears'], ['round', 'Round'], ['floppy', 'Floppy']]} />
                <Segmented value={look!.build} onChange={(v) => setLook({ ...look!, build: v })} options={[['slim', 'Slim'], ['normal', 'Normal'], ['chonky', 'Chonky']]} />
              </div>
            </>
          ) : <p className="muted">Add a photo and a preview appears here, already walking.</p>}
        </Card>
        <Card tone="mint">
          <h2>4. How to draw it</h2>
          {GENERATORS.map((g) => (
            <label key={g.id} className={`gen-option ${!g.available ? 'disabled' : ''}`}>
              <input type="radio" name="gen" disabled={!g.available} checked={gen === g.id} onChange={() => setGen(g.id)} />
              <span><strong>{g.label}</strong> {g.local ? <em className="tag-local">on this Mac</em> : <em className="tag-cloud">cloud, asks first</em>}<br /><small className="muted">{g.description}</small></span>
            </label>
          ))}
          <button className="primary big" disabled={!look || busy} onClick={create}>Bring {name || 'my pet'} to life</button>
        </Card>
      </div>
    </div>
  );
}

function FromSheet({ nav }: { nav: Nav }) {
  const [sheet, setSheet] = useState<HTMLCanvasElement | null>(null);
  const [cols, setCols] = useState(4);
  const [rows, setRows] = useState(8);
  const [rowAnims, setRowAnims] = useState<Array<AnimName | 'skip'>>(ROW_CHOICES.slice(0, 8));
  const [facesLeft, setFacesLeft] = useState(false);
  const [removeBg, setRemoveBg] = useState(true);
  const [name, setName] = useState('');
  const result = useMemo(() => (sheet ? packFromSheet('sheet-preview', name || 'Pet', { canvas: sheet, cols, rows, rowAnims, facesLeft, removeBg }) : null), [sheet, cols, rows, rowAnims, facesLeft, removeBg, name]);
  const create = async () => {
    if (!sheet) return;
    const id = `pet-${uid()}`;
    const { pack, canvas } = packFromSheet(id, name || 'Pet', { canvas: sheet, cols, rows, rowAnims, facesLeft, removeBg });
    const cfg = await api.addPet({ config: { ...baseConfig(name || 'Pet', 'playful'), packId: id }, pack, atlas: await canvasToPng(canvas), photos: [] });
    nav(`studio/${cfg.id}`);
  };
  return (
    <div className="two-col">
      <Card tone="sky">
        <h2>Your sprite sheet</h2>
        <label className="dropzone small">
          <input type="file" accept="image/png,image/gif,image/webp" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setSheet(await fileToCanvas(f, 4096)); }} />
          <strong>{sheet ? 'Choose a different sheet' : 'Choose a sheet (rows = animations, columns = frames)'}</strong>
        </label>
        {sheet && <div className="sheet-preview" style={{ backgroundImage: `url(${sheet.toDataURL()})` }}>
          <div className="sheet-grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
            {Array.from({ length: cols * rows }, (_, i) => <span key={i} />)}
          </div>
        </div>}
        <div className="row">
          <label className="field"><span>Columns</span><input type="number" min={1} max={32} value={cols} onChange={(e) => setCols(Number(e.target.value))} /></label>
          <label className="field"><span>Rows</span><input type="number" min={1} max={32} value={rows} onChange={(e) => { const n = Number(e.target.value); setRows(n); setRowAnims((r) => Array.from({ length: n }, (_, i) => r[i] ?? 'skip')); }} /></label>
        </div>
      </Card>
      <Card tone="cream">
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" /></label>
        <h3>What is in each row?</h3>
        <div className="row-map">
          {rowAnims.map((a, i) => (
            <label key={i}><span>Row {i + 1}</span>
              <select value={a} onChange={(e) => setRowAnims(rowAnims.map((x, j) => (j === i ? (e.target.value as AnimName) : x)))}>
                {ROW_CHOICES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          ))}
        </div>
        <label className="check"><input type="checkbox" checked={facesLeft} onChange={(e) => setFacesLeft(e.target.checked)} /> The art faces left</label>
        <label className="check"><input type="checkbox" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} /> Remove a solid background</label>
        {result && <div className="stage-floor"><PetCanvas pack={result.pack} atlas={result.canvas} roam size={110} width={420} height={170} /></div>}
        <button className="primary big" disabled={!sheet} onClick={create}>Add this pet</button>
      </Card>
    </div>
  );
}
