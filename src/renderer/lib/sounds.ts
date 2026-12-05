// Pet sounds. A pet's own recording when there is one, otherwise the
// recordings in the default sound library (assets/sounds/library): the
// species' folder for meows, barks and purrs, butterfly/ for the garden,
// ocean/ for the beach pictures. Each meow is played a little higher or
// lower, so it never sounds like a loop.
import type { SoundGroup } from '../../shared/types';

let ac: AudioContext | null = null;
const ctx = () => (ac ??= new AudioContext());

/** A pet sound: one of the user's uploads, or 'library:<group>/<file>' from the default library. */
export function soundUrl(file: string) {
  if (file.startsWith('library:')) return `petverse://library/${file.slice(8).split('/').map(encodeURIComponent).join('/')}`;
  return `petverse://sound/${encodeURIComponent(file)}`;
}

// ------------------------------------------------------- the sound library

let lib: { at: number; groups: Promise<SoundGroup[]> } | null = null;

/** Every folder in the sound library, read again at most every 30 s (so new files are picked up). */
function library(): Promise<SoundGroup[]> {
  if (!lib || Date.now() - lib.at > 30000) {
    const groups = window.petverse.soundLibraryAll().catch(() => [] as SoundGroup[]);
    lib = { at: Date.now(), groups };
  }
  return lib.groups;
}

/** Files in one library folder; `purr` picks the purring ones (true), the rest (false), or all (undefined). */
async function libraryFiles(group: string, purr?: boolean): Promise<string[]> {
  const g = (await library()).find((x) => x.name.toLowerCase() === group.toLowerCase());
  return (g?.sounds ?? []).map((x) => x.file).filter((f) => purr === undefined || /purr/i.test(f) === purr);
}

const lastOf = new Map<string, string>();
/** A random file from the list, never the same one twice in a row (per key). */
function pickFrom(list: string[], key: string): string | null {
  if (!list.length) return null;
  const choices = list.length > 1 ? list.filter((f) => f !== lastOf.get(key)) : list;
  const pick = choices[Math.floor(Math.random() * choices.length)];
  lastOf.set(key, pick);
  return pick;
}

const buffers = new Map<string, Promise<AudioBuffer | null>>();

/** Load a built-in recording, trimmed to where the sound actually is. */
function builtin(file: string): Promise<AudioBuffer | null> {
  return loadBuffer(soundUrl(file));
}

/** Load one of the pet's own sounds the same way. */
export function userSound(file: string): Promise<AudioBuffer | null> {
  return loadBuffer(soundUrl(file));
}

function loadBuffer(url: string): Promise<AudioBuffer | null> {
  let p = buffers.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => r.arrayBuffer())
      .then((b) => ctx().decodeAudioData(b))
      .then(trimSilence)
      .catch(() => null);
    buffers.set(url, p);
  }
  return p;
}

function trimSilence(buf: AudioBuffer): AudioBuffer {
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const th = peak * 0.04;
  let a = 0, b = d.length - 1;
  while (a < b && Math.abs(d[a]) < th) a++;
  while (b > a && Math.abs(d[b]) < th) b--;
  a = Math.max(0, a - Math.round(buf.sampleRate * 0.02));
  b = Math.min(d.length - 1, b + Math.round(buf.sampleRate * 0.05));
  const out = ctx().createBuffer(buf.numberOfChannels, b - a + 1, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).slice(a, b + 1), c);
  // Normalise so every recording plays at about the same loudness.
  const k = peak > 0 ? 0.9 / peak : 1;
  for (let c = 0; c < out.numberOfChannels; c++) { const x = out.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] *= k; }
  return out;
}

function play(buf: AudioBuffer, volume: number, opts: { rate?: number; offset?: number; duration?: number; fade?: number } = {}) {
  const c = ctx();
  if (c.state === 'suspended') void c.resume();
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = opts.rate ?? 1;
  const g = c.createGain();
  const t = c.currentTime + 0.01;
  const dur = Math.min(opts.duration ?? buf.duration, (buf.duration - (opts.offset ?? 0)) / (opts.rate ?? 1));
  const fade = opts.fade ?? 0.03;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(volume, t + fade);
  g.gain.setValueAtTime(volume, t + Math.max(fade, dur - fade * 2));
  g.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(g).connect(c.destination);
  src.start(t, opts.offset ?? 0);
  src.stop(t + dur + 0.02);
}

/** Play a recorded file (the pet's own voice). Resolves false if it could not be played. */
export async function playFile(url: string, volume = 0.7): Promise<boolean> {
  try {
    const a = new Audio(url);
    a.volume = Math.max(0, Math.min(1, volume));
    await a.play();
    return true;
  } catch {
    return false;
  }
}

/** A meow from the species' library folder (cat/ by default), slightly varied each time. */
export async function catMeow(volume = 0.6, species = 'cat') {
  const file = pickFrom(await libraryFiles(species, false), `meow:${species}`);
  if (!file) return;
  const buf = await builtin(file);
  if (!buf) return;
  // A semitone or so either way: a different mood, the same cat. At most 4 s of a long recording.
  play(buf, volume * 0.9, { rate: 0.94 + Math.random() * 0.12, duration: Math.min(buf.duration, 4), fade: 0.03 });
}

/** A few seconds of a purring recording from the library, faded in and out. */
export async function catPurr(volume = 0.6, seconds = 3.2, species = 'cat') {
  const file = pickFrom(await libraryFiles(species, true), `purr:${species}`);
  if (!file) return;
  const buf = await builtin(file);
  if (!buf) return;
  const offset = Math.random() * Math.max(0, buf.duration - seconds);
  play(buf, volume * 0.85, { offset, duration: seconds, fade: 0.6 });
}

/** Wings fluttering, when butterflies take off from a plant. Kept soft. */
export async function butterflyFlutter(volume = 0.6) {
  const file = pickFrom(await libraryFiles('butterfly'), 'butterfly');
  if (!file) return;
  const buf = await builtin(file);
  if (buf) play(buf, volume * 0.55, { rate: 0.95 + Math.random() * 0.1, duration: Math.min(buf.duration, 2), fade: 0.02 });
}

/** A few seconds of waves, when an ocean picture is tapped. */
export async function oceanWaves(volume = 0.6, seconds = 5) {
  const file = pickFrom(await libraryFiles('ocean'), 'ocean');
  if (!file) return;
  const buf = await builtin(file);
  if (!buf) return;
  const offset = Math.random() * Math.max(0, buf.duration - seconds);
  play(buf, volume * 0.7, { offset, duration: Math.min(seconds, buf.duration), fade: 1 });
}

// Kept for anything that still asks for the old names.
export const synthMeow = (volume = 0.6) => void catMeow(volume);
export const synthPurr = (volume = 0.6) => void catPurr(volume);


/** Play one of the pet's own sounds (silence trimmed, at most a few seconds). Resolves false if none played. */
export async function playUserSound(file: string, volume: number): Promise<boolean> {
  const buf = await userSound(file);
  if (!buf) return playFile(soundUrl(file), volume);
  play(buf, volume, { duration: Math.min(buf.duration, 5), fade: 0.02 });
  return true;
}

/** Play what a pet says when touched: one of its own sounds at random, or one from its species' library folder. */
export async function speak(kind: 'meow' | 'purr', opts: { files?: string[]; species?: string; volume: number; petId?: string }) {
  const species = opts.species ?? 'cat';
  if (kind === 'purr') return catPurr(opts.volume, 3.2, species);
  const pick = pickFrom(opts.files ?? [], `pet:${opts.petId ?? ''}`);
  if (pick && await playUserSound(pick, opts.volume)) return;
  await catMeow(opts.volume, species);
}

// ----------------------------------------------------------- work sounds

/** Short, soft sounds for a cleaning job, made on the fly (no files needed). */
export function workSound(kind: 'pickup' | 'drop' | 'success' | 'fail', volume = 0.6) {
  const c = ctx();
  if (c.state === 'suspended') void c.resume();
  const notes: Array<[number, number, number, number]> = // [start s, freq from, freq to, length s]
    kind === 'pickup' ? [[0, 520, 780, 0.1]]
      : kind === 'drop' ? [[0, 320, 140, 0.16]]
        : kind === 'success' ? [[0, 660, 660, 0.12], [0.12, 880, 880, 0.12], [0.24, 1320, 1320, 0.22]]
          : [[0, 440, 420, 0.16], [0.18, 330, 300, 0.26]];
  const t0 = c.currentTime + 0.01;
  for (const [at, f0, f1, len] of notes) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = kind === 'drop' ? 'sine' : 'triangle';
    o.frequency.setValueAtTime(f0, t0 + at);
    o.frequency.exponentialRampToValueAtTime(f1, t0 + at + len);
    g.gain.setValueAtTime(0.0001, t0 + at);
    g.gain.exponentialRampToValueAtTime(0.16 * volume, t0 + at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
    o.connect(g).connect(c.destination);
    o.start(t0 + at);
    o.stop(t0 + at + len + 0.02);
  }
}
