// Settings and pets live in one JSON file in the app's data folder.
// Pet photos and generated art live next to it, in pets/<id>/; plants and
// photos for the desktop in items/, pets' own sounds in sounds/. Nothing is uploaded.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { DEFAULT_SETTINGS, builtinPet } from '../shared/defaults';
import { DEFAULT_CLEANING } from '../shared/cleaning';
import type { PetConfig, SceneItem, Settings } from '../shared/types';

interface Saved { version: 1; settings: Settings; pets: PetConfig[]; items?: SceneItem[] }

export class Store {
  readonly dir = app.getPath('userData');
  readonly petsDir = path.join(this.dir, 'pets');
  readonly itemsDir = path.join(this.dir, 'items');
  readonly soundsDir = path.join(this.dir, 'sounds');
  private file = path.join(this.dir, 'petverse.json');
  private timer: NodeJS.Timeout | null = null;
  settings: Settings;
  pets: PetConfig[];
  items: SceneItem[];

  constructor() {
    for (const d of [this.petsDir, this.itemsDir, this.soundsDir]) fs.mkdirSync(d, { recursive: true });
    let saved: Partial<Saved> = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* first run */ }
    this.settings = {
      ...DEFAULT_SETTINGS, ...saved.settings,
      focus: { ...DEFAULT_SETTINGS.focus, ...saved.settings?.focus },
      random: { ...DEFAULT_SETTINGS.random, ...saved.settings?.random },
      show: { ...DEFAULT_SETTINGS.show, ...saved.settings?.show },
      sound: { ...DEFAULT_SETTINGS.sound, ...saved.settings?.sound },
      cleaning: { ...DEFAULT_CLEANING, ...saved.settings?.cleaning, rules: { ...saved.settings?.cleaning?.rules } },
    };
    this.pets = saved.pets ?? [builtinPet('kiara'), builtinPet('eren')];
    // Pets from before home spots existed wandered the whole screen; now they live in a corner.
    for (const p of this.pets) {
      p.home ??= { spot: 'bottom-right' };
      if (p.sound) { p.sounds = [...(p.sounds ?? []), { file: p.sound, name: 'My recording' }]; delete p.sound; }
    }
    this.items = saved.items ?? [];
  }

  save() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 400);
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const data: Saved = { version: 1, settings: this.settings, pets: this.pets, items: this.items };
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(data, null, 2));
    fs.renameSync(this.file + '.tmp', this.file);
  }
}
