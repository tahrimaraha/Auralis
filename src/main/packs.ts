// Pet asset manager: built-in packs ship with the app, the user's own pets
// are stored in the data folder. Both are served to the pages through the
// petverse:// protocol so the overlay and dashboard can load them.
import fs from 'node:fs';
import path from 'node:path';
import { app, net, protocol } from 'electron';
import { pathToFileURL } from 'node:url';
import type { PairArt, PetPack, SoundGroup } from '../shared/types';

export const assetsDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'assets') : path.join(app.getAppPath(), 'assets'));

/** The default sound library: one folder per group (cat, dog, ...), shared by every user. */
export const soundLibraryDir = () => path.join(assetsDir(), 'sounds', 'library');
const AUDIO = /\.(mp3|m4a|wav|ogg|oga|aac|flac|webm)$/i;

/** Every group in the sound library and its sounds. Sound files are 'library:<group>/<file>'. */
/** Library folders that belong to the desktop scene (plants, ocean), not to pets' voices. */
const SCENE_GROUPS = new Set(['butterfly', 'ocean']);

/**
 * The sound library, one group per folder. 'pets' lists the voices a pet can
 * use (cat, dog, ...); 'scene' lists the sounds of the garden and the ocean.
 */
export function soundLibrary(kind: 'pets' | 'scene' | 'all' = 'pets'): SoundGroup[] {
  const root = soundLibraryDir();
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => ({
      name: d.name,
      sounds: fs.readdirSync(path.join(root, d.name)).filter((f) => AUDIO.test(f) && !f.startsWith('.')).sort()
        .map((f) => ({ file: `library:${d.name}/${f}`, name: prettyName(f) })),
    }))
    .filter((g) => g.sounds.length)
    .filter((g) => kind === 'all' || SCENE_GROUPS.has(g.name.toLowerCase()) === (kind === 'scene'))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function prettyName(file: string) {
  const s = file.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What a pet with no sounds of its own says: its species' folder in the library (purrs aside). */
export function defaultVoice(species: string): string[] {
  const g = soundLibrary().find((x) => x.name.toLowerCase() === species.toLowerCase());
  return g ? g.sounds.filter((x) => !/purr/i.test(x.file)).map((x) => x.file) : [];
}

export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'petverse', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ]);
}

export class PackManager {
  packs = new Map<string, PetPack>();
  pairs: PairArt[] = [];
  private dirs = new Map<string, string>();

  constructor(private userPetsDir: string, private mediaDirs: { item: string; sound: string } = { item: '', sound: '' }) {}

  load() {
    this.packs.clear();
    this.dirs.clear();
    const builtin = path.join(assetsDir(), 'pets');
    for (const root of [builtin, this.userPetsDir]) {
      if (!fs.existsSync(root)) continue;
      for (const id of fs.readdirSync(root)) {
        const file = path.join(root, id, 'pet.json');
        if (!fs.existsSync(file)) continue;
        try {
          const pack = JSON.parse(fs.readFileSync(file, 'utf8')) as PetPack;
          this.packs.set(pack.id, pack);
          this.dirs.set(pack.id, path.join(root, id));
        } catch (e) { console.warn('bad pet pack', file, e); }
      }
    }
    try { this.pairs = JSON.parse(fs.readFileSync(path.join(builtin, '_pairs', 'pairs.json'), 'utf8')); } catch { this.pairs = []; }
  }

  /** Save a pet made in the dashboard: its pack description, atlas and the original photos. */
  saveUserPack(pack: PetPack, atlasPng: Uint8Array, photos: Uint8Array[]): string[] {
    const dir = path.join(this.userPetsDir, pack.id);
    fs.mkdirSync(path.join(dir, 'photos'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'atlas.png'), atlasPng);
    fs.writeFileSync(path.join(dir, 'pet.json'), JSON.stringify({ ...pack, atlas: 'atlas.png' }, null, 2));
    const saved = photos.map((buf, i) => {
      const f = path.join(dir, 'photos', `photo-${i + 1}.png`);
      fs.writeFileSync(f, buf);
      return f;
    });
    this.load();
    return saved;
  }

  removeUserPack(id: string) {
    const dir = path.join(this.userPetsDir, id);
    if (dir.startsWith(this.userPetsDir) && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true });
    this.load();
  }

  filePath(packId: string, file: string): string | null {
    const dir = packId === '_pairs' ? path.join(assetsDir(), 'pets', '_pairs') : this.dirs.get(packId);
    if (!dir) return null;
    const full = path.normalize(path.join(dir, file));
    return full.startsWith(dir) ? full : null;
  }

  /** A plant/photo image or a pet sound, kept inside its folder. */
  mediaPath(kind: 'item' | 'sound' | 'asset', file: string): string | null {
    const dir = kind === 'asset' ? path.join(assetsDir(), 'sounds') : this.mediaDirs[kind];
    if (kind !== 'item' && file.startsWith('library:')) return this.libraryPath(file.slice(8));
    if (!dir || !file) return null;
    const full = path.normalize(path.join(dir, path.basename(file)));
    return full.startsWith(dir) ? full : null;
  }

  /** 'cat/meow.mp3' inside the sound library. */
  libraryPath(rel: string): string | null {
    const root = soundLibraryDir();
    const full = path.normalize(path.join(root, rel));
    return full.startsWith(root + path.sep) && AUDIO.test(full) ? full : null;
  }

  /** petverse://pack/<packId>/<file>, petverse://item/<file>, petverse://sound/<file> */
  handleProtocol() {
    protocol.handle('petverse', async (req) => {
      const url = new URL(req.url);
      const [packId, ...rest] = url.pathname.replace(/^\/+/, '').split('/');
      const file = url.host === 'library' ? this.libraryPath(url.pathname.split('/').filter(Boolean).map(decodeURIComponent).join('/'))
        : url.host === 'pack' ? this.filePath(decodeURIComponent(packId), rest.join('/'))
        : url.host === 'item' || url.host === 'sound' || url.host === 'asset' ? this.mediaPath(url.host, decodeURIComponent(packId))
        : null;
      if (!file || !fs.existsSync(file)) return new Response('not found', { status: 404 });
      const res = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(res.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Cache-Control', 'no-cache');
      return new Response(res.body, { status: 200, headers });
    });
  }

  dataUrl(packId: string, file: string): string | null {
    const f = this.filePath(packId, file);
    if (!f || !fs.existsSync(f)) return null;
    return `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`;
  }
}
