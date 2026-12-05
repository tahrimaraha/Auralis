// Redraw any pet (built-in ones too) from photos of your own pet.
import { useMemo, useState } from 'react';
import type { PetConfig, PetPack, TemplateLook } from '../../../shared/types';
import { api, uid } from '../hooks';
import { Card, Segmented } from './ui';
import { PetCanvas } from './PetCanvas';
import { GENERATORS, analyzePhoto, mergeLooks, type PhotoAnalysis } from '../../lib/photo';
import { canvasToPng, generatePet } from '../../lib/templateCat';
import { videoFrames } from '../../lib/media';
import { forgetPack } from '../../lib/sprites';

export function LookFromPhotos({ pet, pack, original }: { pet: PetConfig; pack: PetPack; original: PetPack | null }) {
  const [analyses, setAnalyses] = useState<PhotoAnalysis[]>([]);
  const [look, setLook] = useState<TemplateLook | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const preview = useMemo(() => (look ? generatePet('look-preview', pet.name, look) : null), [look, pet.name]);
  const changed = pack.id !== pet.id && original;

  const addFiles = async (list: FileList | null) => {
    const files = [...(list ?? [])];
    const blobs: Blob[] = files.filter((f) => f.type.startsWith('image/'));
    setBusy('Looking closely at your photos…');
    for (const v of files.filter((f) => f.type.startsWith('video/'))) {
      try { blobs.push(...(await videoFrames(v, 4))); } catch (e) { setMsg(String(e instanceof Error ? e.message : e)); }
    }
    if (!blobs.length) { setBusy(''); return; }
    const more = await Promise.all(blobs.map((b) => analyzePhoto(b)));
    const all = [...analyses, ...more];
    setAnalyses(all);
    setLook(mergeLooks(all.map((a) => a.suggested)));
    setBusy('');
  };

  const apply = async () => {
    if (!look) return;
    setBusy(`Redrawing ${pet.name}…`);
    const id = `pet-${uid()}`;
    const { pack: newPack, canvas } = await GENERATORS[0].generate({ id, name: pet.name, look, photos: analyses });
    await api.repackPet({ petId: pet.id, pack: newPack, atlas: await canvasToPng(canvas) });
    forgetPack(pack.id);
    setAnalyses([]); setLook(null); setBusy('');
    setMsg(`${pet.name} now has your pet's colours. Fine-tune them below.`);
  };

  return (
    <Card tone="mint">
      <h2>Change {pet.name}'s look from photos</h2>
      <p className="muted">Upload photos (or a short video) of your own cat and {pet.name} is redrawn as a pixel cat with its fur colours, pattern and eye colour. {pet.name}'s name, sounds, spot and personality stay the same.</p>
      <label className="dropzone small" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addFiles(e.dataTransfer.files); }}>
        <input type="file" accept="image/*,video/*" multiple onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
        <strong>{busy || '📷 Drop photos or a video of your cat, or click to choose'}</strong>
        <span className="muted">Clear, full-body photos on a plain background work best. Several photos help.</span>
      </label>
      {analyses.length > 0 && (
        <div className="thumbs">
          {analyses.map((a, i) => <span key={i} className="thumb"><img src={a.cutout.toDataURL()} alt="" /></span>)}
        </div>
      )}
      {preview && look && (
        <>
          <div className="stage-floor"><PetCanvas pack={preview.pack} atlas={preview.canvas} roam size={110} width={460} height={170} /></div>
          <div className="look-grid">
            {(['fur', 'secondary', 'belly', 'eye'] as const).map((k) => (
              <label key={k} className="color-field">
                <input type="color" value={look[k]} onChange={(e) => setLook({ ...look, [k]: e.target.value })} />
                <span>{k === 'secondary' ? 'markings' : k}</span>
              </label>
            ))}
          </div>
          <Segmented value={look.pattern} onChange={(v) => setLook({ ...look, pattern: v })} options={[['solid', 'Solid'], ['tabby', 'Tabby'], ['tuxedo', 'Tuxedo'], ['patches', 'Patches'], ['points', 'Points']]} />
          <div className="row end">
            <button className="ghost" onClick={() => { setAnalyses([]); setLook(null); }}>Cancel</button>
            <button className="primary" disabled={!!busy} onClick={apply}>Use this look for {pet.name}</button>
          </div>
        </>
      )}
      {changed && (
        <div className="row">
          <span className="muted grow">Want the hand-drawn {original.name} back?</span>
          <button className="secondary" onClick={async () => { await api.repackPet({ petId: pet.id, restore: true }); setMsg(`Original ${original.name} is back.`); }}>Restore original look</button>
        </div>
      )}
      {msg && <p className="fine">{msg}</p>}
    </Card>
  );
}
