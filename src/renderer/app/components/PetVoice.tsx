// A pet's sounds: as many as you like, one picked at random on each click.
import { useCallback, useEffect, useState } from 'react';
import type { PetConfig, SoundGroup } from '../../../shared/types';
import { api } from '../hooks';
import { Card } from './ui';
import { fileBytes, recordAudio } from '../../lib/media';
import { catMeow, playUserSound } from '../../lib/sounds';

const GROUP_EMOJI: Record<string, string> = { cat: '🐱', dog: '🐶', bird: '🐦', rabbit: '🐰' };

export function PetVoice({ pet, species, volume }: { pet: PetConfig; species: string; volume: number }) {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [library, setLibrary] = useState<SoundGroup[]>([]);
  const [group, setGroup] = useState('');
  const sounds = pet.sounds ?? [];
  const has = new Set(sounds.map((x) => x.file));

  const refresh = useCallback(() => { void api.soundLibrary().then(setLibrary); }, []);
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  // Show the pet's own kind first.
  const groups = [...library].sort((a, b) => Number(b.name === species) - Number(a.name === species));
  const open = groups.find((g) => g.name === group) ?? groups[0];

  const addFiles = async (list: FileList | File[] | null) => {
    const files = [...(list ?? [])].filter((f) => f.type.startsWith('audio/') || f.type.startsWith('video/') || /\.(mp3|m4a|wav|ogg|oga|aac|flac|webm|mp4|mov)$/i.test(f.name));
    if (!files.length) return;
    setBusy(true);
    const payload = await Promise.all(files.map(async (f) => ({ ...(await fileBytes(f)), name: f.name.replace(/\.[^.]+$/, '') })));
    await api.addPetSounds(pet.id, payload);
    setMsg(`Added ${files.length} ${files.length === 1 ? 'sound' : 'sounds'}.`);
    setBusy(false);
  };

  return (
    <Card tone="pink">
      <h2>{pet.name}'s sounds</h2>
      <p className="muted">Add as many sounds as you like. Each time you click {pet.name}, one of them plays at random.</p>
      <label className="dropzone small" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addFiles(e.dataTransfer.files); }}>
        <input type="file" accept="audio/*,video/*,.mp3,.m4a,.wav,.ogg" multiple onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
        <strong>{busy ? 'Adding…' : '🎵 Drop MP3s or other sound files here, or click to choose (several at once is fine)'}</strong>
        <span className="muted">Silence at the start and end is skipped automatically.</span>
      </label>
      <div className="row wrap">
        <button className="secondary" disabled={recording} onClick={async () => {
          setRecording(true); setMsg('Recording for 3 seconds…');
          try {
            const r = await recordAudio(3000);
            await api.addPetSounds(pet.id, [{ ...r, name: `Recording ${sounds.length + 1}` }]);
            setMsg('Recorded!');
          } catch { setMsg('Could not use the microphone. Check System Settings → Privacy → Microphone.'); }
          setRecording(false);
        }}>{recording ? '● Recording…' : '🎙 Record 3 seconds'}</button>
      </div>
      {sounds.length > 0 ? (
        <ul className="sound-list">
          {sounds.map((snd) => (
            <li key={snd.file}>
              <button className="mini" title="Play" onClick={() => void playUserSound(snd.file, volume)}>▶</button>
              <span className="grow">{snd.name}{snd.file.startsWith('library:') && <small className="tag">default</small>}</span>
              <button className="ghost small" title={snd.file.startsWith('library:') ? 'Remove from this pet' : 'Delete'} onClick={() => api.removePetSound(pet.id, snd.file)}>✕</button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="row">
          <span className="muted">No sounds of its own yet, so {pet.name} uses {species === 'dog' ? 'the default dog sounds' : "a real cat's meow"}. Pick some below or add your own.</span>
          {species !== 'dog' && <button className="mini" onClick={() => void catMeow(volume)}>▶ Hear it</button>}
        </div>
      )}

      <div className="library">
        <div className="row between">
          <h3>Default sounds</h3>
          <div className="row" style={{ marginTop: 0 }}>
            <button className="ghost small" title="Look for newly added files" onClick={refresh}>↻ Refresh</button>
            <button className="ghost small" title="Add your own default sounds to this folder" onClick={() => api.openSoundLibrary()}>📁 Open folder</button>
          </div>
        </div>
        {groups.length === 0 ? (
          <p className="muted">No default sounds yet. Click "Open folder" and drop audio files into a folder such as cat or dog.</p>
        ) : (
          <>
            <div className="chip-row">
              {groups.map((g) => (
                <button key={g.name} className={`chip ${open?.name === g.name ? 'on' : ''}`} onClick={() => setGroup(g.name)}>
                  {GROUP_EMOJI[g.name.toLowerCase()] ?? '🎵'} {g.name} <small>{g.sounds.length}</small>
                </button>
              ))}
            </div>
            {open && (
              <>
                <ul className="sound-list">
                  {open.sounds.map((snd) => (
                    <li key={snd.file}>
                      <button className="mini" title="Play" onClick={() => void playUserSound(snd.file, volume)}>▶</button>
                      <span className="grow">{snd.name}</span>
                      {has.has(snd.file)
                        ? <span className="muted small-note">✓ Added</span>
                        : <button className="secondary small" onClick={() => api.addLibrarySounds(pet.id, [snd])}>+ Use for {pet.name}</button>}
                    </li>
                  ))}
                </ul>
                {open.sounds.some((x) => !has.has(x.file)) && (
                  <div className="row end">
                    <button className="secondary small" onClick={() => api.addLibrarySounds(pet.id, open.sounds.filter((x) => !/purr/i.test(x.file)))}>Use all {open.name} sounds</button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
      {msg && <p className="fine">{msg}</p>}
    </Card>
  );
}
