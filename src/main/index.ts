// PetVerse desktop companion: main process.
// Owns the pets' simulation, the scheduler, the overlay windows, the tray,
// the dashboard window and the bridge to the Chrome extension. Everything
// runs locally and keeps working when Chrome is closed.
import path from 'node:path';
import fs from 'node:fs';
import {
  app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, powerMonitor, screen, shell, Tray,
  type MenuItemConstructorOptions,
} from 'electron';
import { Store } from './store';
import { assetsDir, defaultVoice, PackManager, registerScheme, soundLibrary, soundLibraryDir } from './packs';
import { OverlayManager, preloadPath } from './overlay';
import { PlatformHelper } from './platform/helper';
import { bridgePath, startBridge } from './bridge';
import { CANCEL_SHORTCUT, CLEAN_SHORTCUT, CleaningRunner } from './cleaning/runner';
import { CATEGORIES, type Category, type CleaningSettings } from '../shared/cleaning';
import { installNativeHost } from './nativeHost';
import { BehaviorEngine } from './engine/behavior';
import { groundFloors, homeFloors, placeItem, windowFloors, type DisplayInfo, type Floor } from './engine/world';
import { evaluate, nextChange, withinHours } from '../shared/schedule';
import { EXTENSION_ID, TOGGLE_SHORTCUT } from '../shared/constants';
import type { AppState, AppStatus, Directive, HomeSpot, ItemView, PetCommand, PetConfig, PetPack, SceneItem, Settings } from '../shared/types';

app.setName('Auralis');
// Keep using the data folder from when the app was called PetVerse, so pets, plants and settings carry over.
app.setPath('userData', path.join(app.getPath('appData'), 'PetVerse'));
registerScheme();
if (!app.requestSingleInstanceLock()) app.quit();

let store: Store;
let packs: PackManager;
let overlays: OverlayManager;
let helper: PlatformHelper;
let engine: BehaviorEngine;
let cleaning: CleaningRunner;
let tray: Tray | null = null;
let dashboard: BrowserWindow | null = null;
let floors: Floor[] = [];
let displays: DisplayInfo[] = [];
let directive: Directive = { visible: true, force: 'none', autonomous: true, allowChase: true, reason: '' };
let cursor = { x: 0, y: 0 };
let cursorMovedAt = 0;
let draggingPet: string | null = null;
let extensionSeen = 0;
let nativeHostInstalled = false;
let randomVisible = true;
let randomFlipAt = 0;
let tickTimer: NodeJS.Timeout | null = null;
let lastDashboardPush = 0;
let onBattery = false;
/** Pets off screen right now because of their own hours or the "show pets" switch. */
let offIds = new Set<string>();
let itemViews: ItemView[] = [];
let itemsKey = '';
let overlayOn = true;

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL;

function loadPage(win: BrowserWindow, page: 'index' | 'overlay', hash = '') {
  if (isDev) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${page}.html${hash ? '#' + hash : ''}`);
  else void win.loadFile(path.join(__dirname, `../renderer/${page}.html`), { hash });
}

// ------------------------------------------------------------------ world

function refreshDisplays() {
  const all = store.settings.multiMonitor ? screen.getAllDisplays() : [screen.getPrimaryDisplay()];
  const primary = screen.getPrimaryDisplay().id;
  displays = all.map((d) => ({
    id: d.id,
    primary: d.id === primary,
    bounds: { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height },
    workArea: { x: d.workArea.x, y: d.workArea.y, w: d.workArea.width, h: d.workArea.height },
  }));
  refreshFloors();
}

function refreshFloors() {
  const ground = groundFloors(displays);
  const homes = homeFloors(store.pets.filter((p) => p.enabled && p.placement !== 'browser'), displays);
  floors = store.settings.perchOnWindows ? [...ground, ...windowFloors(helper.windows, displays), ...homes] : [...ground, ...homes];
  if (itemsKey) pushItems(true);
}

// ------------------------------------------------------- plants & photos

function itemsVisible(now: number) {
  const s = store.settings;
  return !s.allHidden && !(s.hiddenUntil && now < s.hiddenUntil);
}

/** Send the overlays the plants and photos that should be on screen now. */
function pushItems(force = false) {
  const now = Date.now();
  const s = store.settings;
  const views = itemsVisible(now)
    ? store.items
      .filter((i) => i.enabled && (i.kind === 'plant' ? s.show.plants : i.kind === 'ocean' ? s.show.ocean : s.show.photos) && withinHours(i.hours, now))
      .map((i) => placeItem(i, displays))
    : [];
  const key = JSON.stringify(views);
  if (!force && key === itemsKey) return;
  itemsKey = key;
  itemViews = views;
  overlays.send('overlay:items', views);
  updateOverlayVisibility();
}

function updateOverlayVisibility() {
  const want = directive.visible || itemViews.length > 0;
  overlayOn = want;
  overlays.setVisible(want);
}

function updateOffIds(now: number) {
  const s = store.settings;
  const next = new Set(store.pets.filter((p) => !s.show.pets || !withinHours(p.hours, now)).map((p) => p.id));
  if ([...next].join() !== [...offIds].join()) { offIds = next; pushStatus(); }
}

function cornerLabel(spot: HomeSpot) {
  return ({ 'bottom-right': 'Bottom right', 'bottom-left': 'Bottom left', 'top-right': 'Top right', 'top-left': 'Top left', custom: 'Where I dropped it', roam: 'Roam everywhere' })[spot];
}

function syncPets() {
  engine.setPairs(packs.pairs);
  engine.sync(store.pets, packs.packs, floors, Date.now());
}

// -------------------------------------------------------------- scheduler

function updateDirective() {
  const now = Date.now();
  const s = store.settings;
  if (s.mode === 'random' && now > randomFlipAt) {
    randomVisible = !randomVisible;
    const [lo, hi] = randomVisible ? [s.random.activeMin, s.random.activeMax] : [s.random.restMin, s.random.restMax];
    randomFlipAt = now + (lo + Math.random() * Math.max(0, hi - lo)) * 60000;
  }
  if (s.focus.sessionUntil && s.focus.sessionUntil < now) { s.focus.sessionUntil = 0; store.save(); }
  if (s.hiddenUntil && s.hiddenUntil < now) { s.hiddenUntil = 0; store.save(); pushState(); }
  const prev = directive;
  directive = evaluate({ settings: s, now, frontApp: helper.frontApp, randomVisible });
  updateOffIds(now);
  pushItems();
  if (prev.visible !== directive.visible) updateOverlayVisibility();
  if (prev.reason !== directive.reason || prev.visible !== directive.visible) { updateTray(); pushStatus(); }
}

// ------------------------------------------------------------------- loop

function tick() {
  const now = Date.now();
  const c = screen.getCursorScreenPoint();
  if (c.x !== cursor.x || c.y !== cursor.y) { cursor = c; cursorMovedAt = now; }
  const s = store.settings;
  const busy = engine.tick({
    now, floors, cursor, cursorMovedAt, directive,
    activityFrequency: s.activityFrequency,
    chaseEnabled: s.chaseCursor,
    petsInteract: s.petsInteract,
    perchOnWindows: s.perchOnWindows,
    offIds,
  });
  const pets = engine.snapshot(now);
  if (overlayOn) overlays.broadcast({ pets, t: now });
  cleaning.onTick(engine.drainTaskEvents(), (id) => pets.find((p) => p.id === id)?.visible ?? false);
  const sounds = engine.drainEvents();
  if (sounds.length && s.sound.enabled && directive.visible) {
    for (const e of sounds) {
      if (e.kind !== 'meow' && e.kind !== 'purr') {
        // Work sounds (pickup, drop, success, fail) have their own switch.
        if (s.cleaning?.sound !== false) overlays.sendOne('overlay:sound', { ...e, species: 'cat', volume: s.sound.volume });
        continue;
      }
      const pet = store.pets.find((p) => p.id === e.petId);
      const pack = pet && packs.packs.get(pet.packId);
      const own = pet?.sounds?.map((x) => x.file) ?? [];
      const species = pack?.species ?? 'cat';
      // No sounds of its own: the species' folder in the sound library (cat/, dog/ ...).
      const files = own.length ? own : defaultVoice(species);
      overlays.sendOne('overlay:sound', { ...e, files, species, volume: s.sound.volume });
    }
  }
  if (dashboard && !dashboard.isDestroyed() && now - lastDashboardPush > 500) {
    lastDashboardPush = now;
    dashboard.webContents.send('app:world', { pets, t: now });
  }
  // Tick fast only while something moves; slowly when pets idle or sleep.
  const anyVisible = overlayOn && pets.some((p) => p.visible);
  const lowPower = s.lowPower || onBattery;
  const delay = !anyVisible ? 1000 : busy || draggingPet ? (lowPower ? 50 : 33) : lowPower ? 250 : 120;
  tickTimer = setTimeout(tick, delay);
}

// ------------------------------------------------------------------ state

function state(): AppState {
  return { settings: store.settings, pets: store.pets, packs: [...packs.packs.values()], items: store.items };
}

function status(): AppStatus {
  return {
    directive,
    next: nextChange(store.settings, Date.now()),
    frontApp: helper.frontApp,
    extensionSeen,
    nativeHostInstalled,
    helperRunning: helper.running,
    extensionId: EXTENSION_ID,
  };
}

function pushState() {
  const st = state();
  dashboard?.webContents.send('app:state', st);
  overlays.send('app:state', st);
  updateTray();
}

function pushStatus() {
  dashboard?.webContents.send('app:status', status());
}

function updateSettings(patch: Partial<Settings>) {
  // Cleaning settings only change through the cleaning runner, which asks before risky ones.
  if ('cleaning' in patch) { patch = { ...patch }; delete patch.cleaning; }
  const s = store.settings;
  const before = { ...s };
  Object.assign(s, patch);
  if (patch.focus) s.focus = { ...before.focus, ...patch.focus };
  if (patch.random) s.random = { ...before.random, ...patch.random };
  if (patch.mode === 'random') { randomVisible = true; randomFlipAt = 0; }
  if (patch.launchAtLogin !== undefined) app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin });
  if (patch.multiMonitor !== undefined) { overlays.sync(s.multiMonitor); refreshDisplays(); }
  if (patch.perchOnWindows !== undefined) refreshFloors();
  if (patch.show) s.show = { ...before.show, ...patch.show };
  if (patch.sound) s.sound = { ...before.sound, ...patch.sound };
  store.save();
  updateDirective();
  pushState();
  pushStatus();
}

function updatePet(id: string, patch: Partial<PetConfig>) {
  const pet = store.pets.find((p) => p.id === id);
  if (!pet) return;
  Object.assign(pet, patch);
  store.save();
  refreshFloors();
  syncPets();
  updateOffIds(Date.now());
  pushState();
}

function updateItem(id: string, patch: Partial<SceneItem>) {
  const item = store.items.find((i) => i.id === id);
  if (!item) return;
  Object.assign(item, patch);
  store.save();
  pushItems();
  pushState();
}

function sendHome(id: string, spot: HomeSpot) {
  updatePet(id, { home: { spot } });
}

function commandPet(id: string, cmd: PetCommand) {
  if (cmd === 'hide' || cmd === 'show') return updatePet(id, { hidden: cmd === 'hide' });
  engine.command(id, cmd, Date.now());
}

function commandAll(cmd: PetCommand) {
  for (const p of store.pets) commandPet(p.id, cmd);
}

function hideAll(minutes: number | null) {
  if (minutes === null) updateSettings({ allHidden: true, hiddenUntil: 0 });
  else updateSettings({ allHidden: false, hiddenUntil: Date.now() + minutes * 60000 });
}

function showAll() {
  for (const p of store.pets) p.hidden = false;
  store.settings.show = { pets: true, plants: true, photos: true, ocean: true };
  updateSettings({ allHidden: false, hiddenUntil: 0 });
  syncPets();
}

function toggleAll() {
  if (directive.visible) hideAll(null); else showAll();
}

function startFocus(minutes: number) {
  updateSettings({ focus: { ...store.settings.focus, sessionUntil: minutes > 0 ? Date.now() + minutes * 60000 : 0 } });
}

// ------------------------------------------------------------- dashboard

function openDashboard(page = '') {
  if (dashboard && !dashboard.isDestroyed()) {
    if (page) dashboard.webContents.send('app:navigate', page);
    dashboard.show();
    dashboard.focus();
    return;
  }
  dashboard = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: 'Auralis',
    icon: path.join(assetsDir(), 'brand', 'icon.png'),
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#fff7f2',
    show: false,
    webPreferences: { preload: preloadPath(), sandbox: false },
  });
  loadPage(dashboard, 'index', page);
  dashboard.once('ready-to-show', () => dashboard?.show());
  dashboard.on('closed', () => { dashboard = null; });
  dashboard.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: 'deny' }; });
}

// ------------------------------------------------------------------ menus

function petMenu(id: string): Menu {
  const pet = store.pets.find((p) => p.id === id);
  const snap = engine.snapshot(Date.now()).find((p) => p.id === id);
  const job = engine.taskOf(id);
  const items: MenuItemConstructorOptions[] = [
    { label: `${pet?.name ?? 'Pet'} · ${snap?.activity ?? ''}`, enabled: false },
    { type: 'separator' },
    ...(job && !job.result ? [
      { label: 'Stop tidying (leave the file where it is)', click: () => { cleaning.cancel(); } },
      { type: 'separator' as const },
    ] : []),
    snap?.sleeping
      ? { label: 'Wake up', click: () => commandPet(id, 'wake') }
      : { label: 'Take a nap', click: () => commandPet(id, 'sleep') },
    { label: 'Sit', click: () => commandPet(id, 'sit') },
    { label: 'Purr', click: () => commandPet(id, 'purr') },
    { label: 'Play', click: () => commandPet(id, 'play') },
    { label: 'Roll over', click: () => commandPet(id, 'roll') },
    { label: 'Chase my cursor', click: () => commandPet(id, 'chase') },
    { label: 'Jump', click: () => commandPet(id, 'jump') },
    { label: 'Groom', click: () => commandPet(id, 'groom') },
    { type: 'separator' },
    {
      label: 'Where it lives',
      submenu: (['bottom-right', 'bottom-left', 'top-right', 'top-left', 'roam'] as HomeSpot[]).map((spot) => ({
        label: cornerLabel(spot), type: 'radio' as const, checked: (pet?.home?.spot ?? 'bottom-right') === spot,
        click: () => sendHome(id, spot),
      })),
    },
    { type: 'separator' },
    { label: `Hide ${pet?.name ?? 'pet'}`, click: () => commandPet(id, 'hide') },
    { label: 'Hide all pets for 30 minutes', click: () => hideAll(30) },
    { type: 'separator' },
    { label: 'Tidy up a Desktop file…', click: () => openDashboard('tidy') },
    { label: 'Customize…', click: () => openDashboard(`studio/${id}`) },
    { label: 'Open Auralis', click: () => openDashboard() },
  ];
  return Menu.buildFromTemplate(items);
}

function updateTray() {
  if (!tray) return;
  const s = store.settings;
  const mode = (m: Settings['mode'], label: string): MenuItemConstructorOptions => ({
    label, type: 'radio', checked: s.mode === m, click: () => updateSettings({ mode: m }),
  });
  const visible = directive.visible;
  const menu = Menu.buildFromTemplate([
    { label: `Auralis · ${directive.reason}`, enabled: false },
    { type: 'separator' },
    visible
      ? { label: 'Hide pets', accelerator: TOGGLE_SHORTCUT, click: () => hideAll(null) }
      : { label: 'Show pets', accelerator: TOGGLE_SHORTCUT, click: showAll },
    { label: 'Hide for 15 minutes', enabled: visible, click: () => hideAll(15) },
    { label: 'Hide for 1 hour', enabled: visible, click: () => hideAll(60) },
    { type: 'separator' },
    { label: 'Everyone nap', click: () => commandAll('sleep') },
    { label: 'Everyone wake up', click: () => commandAll('wake') },
    { label: 'Come here', click: () => commandAll('come') },
    {
      label: s.focus.sessionUntil > Date.now() ? 'End focus session' : 'Focus for 25 minutes',
      click: () => startFocus(s.focus.sessionUntil > Date.now() ? 0 : 25),
    },
    { type: 'separator' },
    {
      label: 'Activity mode',
      submenu: [
        mode('always', 'Always active'), mode('scheduled', 'Scheduled'), mode('focus', 'Focus'),
        mode('sleep', 'Sleep'), mode('random', 'Random'), mode('manual', 'Manual'),
      ],
    },
    {
      label: 'On my screen',
      submenu: [
        { label: 'Pets', type: 'checkbox', checked: s.show.pets, click: () => updateSettings({ show: { ...s.show, pets: !s.show.pets } }) },
        { label: 'Plants & butterflies', type: 'checkbox', checked: s.show.plants, click: () => updateSettings({ show: { ...s.show, plants: !s.show.plants } }) },
        { label: 'Photos', type: 'checkbox', checked: s.show.photos, click: () => updateSettings({ show: { ...s.show, photos: !s.show.photos } }) },
        { label: 'Ocean & seagulls', type: 'checkbox', checked: s.show.ocean, click: () => updateSettings({ show: { ...s.show, ocean: !s.show.ocean } }) },
      ],
    },
    {
      label: 'Pets',
      submenu: store.pets.map((p) => ({
        label: p.name, type: 'checkbox' as const, checked: p.enabled && !p.hidden,
        click: () => updatePet(p.id, { hidden: !p.hidden ? true : false, enabled: true }),
      })),
    },
    { type: 'separator' },
    cleaning?.state().task && !['celebrate', 'failed', 'cancelled', 'done'].includes(cleaning.state().task!.phase)
      ? { label: 'Stop tidying', accelerator: CANCEL_SHORTCUT, click: () => { cleaning.cancel(); } }
      : { label: 'Tidy the selected Desktop file', accelerator: CLEAN_SHORTCUT, click: () => { void cleaning.assignSelection(); } },
    { label: 'Tidy up…', click: () => openDashboard('tidy') },
    { type: 'separator' },
    { label: 'Open Auralis…', click: () => openDashboard() },
    { label: 'Schedule…', click: () => openDashboard('schedule') },
    { type: 'separator' },
    { label: 'Quit Auralis', role: 'quit' },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`Auralis: ${directive.reason}`);
}

function createTray() {
  let img = nativeImage.createFromPath(path.join(assetsDir(), 'brand', 'tray.png'));
  if (!img.isEmpty()) img = img.resize({ height: 18 });
  tray = new Tray(img);
  updateTray();
}

// ------------------------------------------------------------------- IPC

function registerIpc() {
  ipcMain.handle('app:getState', () => state());
  ipcMain.handle('app:getStatus', () => status());
  ipcMain.handle('app:updateSettings', (_e, patch: Partial<Settings>) => updateSettings(patch));
  ipcMain.handle('app:updatePet', (_e, id: string, patch: Partial<PetConfig>) => updatePet(id, patch));
  ipcMain.handle('app:command', (_e, id: string, cmd: PetCommand) => commandPet(id, cmd));
  ipcMain.handle('app:commandAll', (_e, cmd: PetCommand) => commandAll(cmd));
  ipcMain.handle('app:hideAll', (_e, minutes: number | null) => hideAll(minutes));
  ipcMain.handle('app:showAll', () => showAll());
  ipcMain.handle('app:focus', (_e, minutes: number) => startFocus(minutes));
  ipcMain.handle('app:addPet', (_e, args: { config: PetConfig; pack: PetPack; atlas: Uint8Array; photos: Uint8Array[] }) => {
    const photos = packs.saveUserPack(args.pack, args.atlas, args.photos);
    const config: PetConfig = { ...args.config, packId: args.pack.id, photos };
    store.pets.push(config);
    store.save();
    syncPets();
    pushState();
    return config;
  });
  ipcMain.handle('app:updatePack', (_e, args: { pack: PetPack; atlas: Uint8Array }) => {
    packs.saveUserPack(args.pack, args.atlas, []);
    overlays.send('app:packChanged', args.pack.id);
    syncPets();
    pushState();
  });
  ipcMain.handle('app:removePet', (_e, id: string) => {
    const pet = store.pets.find((p) => p.id === id);
    store.pets = store.pets.filter((p) => p.id !== id);
    if (pet && packs.packs.get(pet.packId)?.source !== 'builtin' && !store.pets.some((p) => p.packId === pet.packId)) {
      packs.removeUserPack(pet.packId);
    }
    store.save();
    syncPets();
    pushState();
  });
  ipcMain.handle('app:addItem', (_e, args: { item: SceneItem; png: Uint8Array }) => {
    const file = `${args.item.id}.png`;
    const full = packs.mediaPath('item', file);
    if (!full) throw new Error('bad item');
    fs.writeFileSync(full, args.png);
    const item: SceneItem = { ...args.item, image: file };
    store.items.push(item);
    store.save();
    pushItems();
    pushState();
    return item;
  });
  ipcMain.handle('app:updateItem', (_e, id: string, patch: Partial<SceneItem>) => updateItem(id, patch));
  ipcMain.handle('app:removeItem', (_e, id: string) => {
    const item = store.items.find((i) => i.id === id);
    store.items = store.items.filter((i) => i.id !== id);
    const full = item && packs.mediaPath('item', item.image);
    if (full && fs.existsSync(full)) fs.unlinkSync(full);
    store.save();
    pushItems();
    pushState();
  });
  ipcMain.handle('app:addPetSounds', (_e, id: string, list: Array<{ data: Uint8Array; ext: string; name: string }>) => {
    const pet = store.pets.find((p) => p.id === id);
    if (!pet) return;
    const added = list.map((snd, i) => {
      const ext = snd.ext.replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'mp3';
      const file = `${id.replace(/[^a-z0-9-]/gi, '')}-${Date.now()}-${i}.${ext}`;
      fs.writeFileSync(packs.mediaPath('sound', file)!, snd.data);
      return { file, name: snd.name.slice(0, 60) || 'Sound' };
    });
    updatePet(id, { sounds: [...(pet.sounds ?? []), ...added] });
  });
  ipcMain.handle('app:removePetSound', (_e, id: string, file: string) => {
    const pet = store.pets.find((p) => p.id === id);
    if (!pet) return;
    // Library sounds are shared: only the pet's own uploads are deleted from disk.
    const full = file.startsWith('library:') ? null : packs.mediaPath('sound', file);
    if (full && fs.existsSync(full)) fs.unlinkSync(full);
    updatePet(id, { sounds: (pet.sounds ?? []).filter((x) => x.file !== file) });
  });
  ipcMain.handle('app:soundLibrary', () => soundLibrary());
  ipcMain.handle('app:soundLibraryAll', () => soundLibrary('all'));
  ipcMain.handle('app:openSoundLibrary', () => shell.openPath(soundLibraryDir()));
  ipcMain.handle('app:addLibrarySounds', (_e, id: string, list: Array<{ file: string; name: string }>) => {
    const pet = store.pets.find((p) => p.id === id);
    if (!pet) return;
    const have = new Set((pet.sounds ?? []).map((x) => x.file));
    const add = list.filter((x) => x.file.startsWith('library:') && packs.libraryPath(x.file.slice(8)) && !have.has(x.file))
      .map((x) => ({ file: x.file, name: x.name.slice(0, 60) }));
    if (add.length) updatePet(id, { sounds: [...(pet.sounds ?? []), ...add] });
  });
  // Give a pet new art (made from photos), or put back its original look.
  ipcMain.handle('app:repackPet', (_e, args: { petId: string; pack?: PetPack; atlas?: Uint8Array; restore?: boolean }) => {
    const pet = store.pets.find((p) => p.id === args.petId);
    if (!pet) return;
    const oldPack = pet.packId;
    let packId: string;
    if (args.restore) {
      if (!packs.packs.get(pet.id) || packs.packs.get(pet.id)?.source !== 'builtin') return;
      packId = pet.id;
    } else {
      if (!args.pack || !args.atlas) return;
      packs.saveUserPack(args.pack, args.atlas, []);
      packId = args.pack.id;
    }
    pet.packId = packId;
    if (oldPack !== packId && packs.packs.get(oldPack)?.source !== 'builtin' && !store.pets.some((p) => p.packId === oldPack)) {
      packs.removeUserPack(oldPack);
    }
    store.save();
    overlays.send('app:packChanged', packId);
    syncPets();
    pushState();
  });
  ipcMain.handle('app:installNativeHost', () => {
    const r = installNativeHost(store.dir);
    nativeHostInstalled = r.installed.length > 0;
    pushStatus();
    return r;
  });
  ipcMain.handle('app:openDataFolder', () => shell.openPath(store.dir));
  ipcMain.handle('app:openExtensionFolder', () => shell.openPath(path.join(app.getAppPath(), 'extension')));

  // Desktop cleaning
  ipcMain.handle('cleaning:get', () => cleaning.state());
  ipcMain.handle('cleaning:assign', (_e, file: string) => cleaning.assign(String(file), 'drop'));
  ipcMain.handle('cleaning:chooseFile', async () => {
    const opts = { title: 'Which Desktop file should the pet tidy?', defaultPath: app.getPath('desktop'), properties: ['openFile'] as Array<'openFile'> };
    const r = dashboard ? await dialog.showOpenDialog(dashboard, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return { ok: false, message: '' };
    return cleaning.assign(r.filePaths[0], 'dashboard');
  });
  ipcMain.handle('cleaning:cancel', () => cleaning.cancel());
  ipcMain.handle('cleaning:update', (_e, patch: Partial<CleaningSettings>) => cleaning.update(patch));
  ipcMain.handle('cleaning:setRealFiles', (_e, on: boolean) => cleaning.setRealFiles(!!on));
  const cat = (c: unknown) => { if (!CATEGORIES.includes(c as Category)) throw new Error('unknown kind'); return c as Category; };
  ipcMain.handle('cleaning:chooseRule', (_e, c: string) => cleaning.chooseRule(cat(c)));
  ipcMain.handle('cleaning:createRule', (_e, c: string) => cleaning.createRuleFolder(cat(c)));
  ipcMain.handle('cleaning:clearRule', (_e, c: string) => cleaning.clearRule(cat(c)));
  ipcMain.handle('cleaning:createTestFiles', () => cleaning.createTestFiles());
  ipcMain.handle('cleaning:undo', (_e, id: string) => cleaning.undo(String(id)));
  ipcMain.handle('cleaning:installIntegration', () => cleaning.installIntegration());
  ipcMain.handle('cleaning:removeIntegration', () => cleaning.removeIntegration());
  ipcMain.handle('cleaning:reveal', (_e, p: string) => shell.showItemInFolder(String(p)));

  // Overlay
  ipcMain.on('overlay:interactive', (e, on: boolean) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) overlays.setInteractive(win, on);
  });
  ipcMain.on('overlay:grab', (_e, id: string) => {
    draggingPet = id;
    overlays.setDragging(true);
    engine.grab(id, screen.getCursorScreenPoint(), Date.now());
  });
  ipcMain.on('overlay:release', () => {
    if (!draggingPet) return;
    const id = draggingPet;
    const spot = engine.release(id, Date.now(), store.settings.stayWhereDropped);
    draggingPet = null;
    overlays.setDragging(false);
    if (spot) updatePet(id, { home: { spot: 'custom', x: spot.x, y: spot.y } });
  });
  // Plants and photos are dragged by the overlay page itself.
  ipcMain.on('overlay:itemDrag', (_e, on: boolean) => overlays.setDragging(on));
  ipcMain.on('overlay:itemDrop', (_e, id: string, x: number, y: number) => {
    updateItem(id, { home: { spot: 'custom', x: Math.round(x), y: Math.round(y) } });
  });
  ipcMain.on('overlay:ready', (e) => {
    e.sender.send('overlay:items', itemViews);
  });
  ipcMain.on('overlay:menu', (e, id: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    petMenu(id).popup({ window: win ?? undefined });
  });
}

// ---------------------------------------------------------------- bridge

async function handleBridge(msg: Record<string, unknown>) {
  extensionSeen = Date.now();
  pushStatus();
  switch (msg.type) {
    case 'ping':
      return { app: 'PetVerse', version: app.getVersion() };
    case 'getState': {
      const snaps = engine.snapshot(Date.now());
      return {
        settings: store.settings,
        directive,
        next: nextChange(store.settings, Date.now()),
        pets: store.pets.map((p) => ({
          ...p,
          activity: snaps.find((s) => s.id === p.id)?.activity ?? (p.hidden ? 'Hidden' : 'Resting'),
          sleeping: snaps.find((s) => s.id === p.id)?.sleeping ?? false,
          portrait: packs.packs.get(p.packId)?.source === 'builtin' ? packs.dataUrl(p.packId, 'portrait.png') : null,
        })),
      };
    }
    case 'getPack': {
      const pack = packs.packs.get(String(msg.packId));
      if (!pack) throw new Error('unknown pack');
      return { pack, atlas: packs.dataUrl(pack.id, pack.atlas) };
    }
    case 'setMode': updateSettings({ mode: msg.mode as Settings['mode'] }); return true;
    case 'command': commandPet(String(msg.petId), msg.command as PetCommand); return true;
    case 'commandAll': commandAll(msg.command as PetCommand); return true;
    case 'updatePet': updatePet(String(msg.petId), msg.patch as Partial<PetConfig>); return true;
    case 'hideAll': hideAll((msg.minutes as number | null) ?? null); return true;
    case 'showAll': showAll(); return true;
    case 'focus': startFocus(Number(msg.minutes)); return true;
    case 'updateSettings': updateSettings(msg.patch as Partial<Settings>); return true;
    case 'open': openDashboard(String(msg.page ?? '')); return true;
    case 'clean': {
      // From the Finder Quick Action (or a test script): one file. Answer at once; dialogs follow.
      if (typeof msg.path !== 'string') throw new Error('no file');
      void cleaning.assign(msg.path, 'menu', msg.multi === true);
      return true;
    }
    default: throw new Error(`unknown message ${String(msg.type)}`);
  }
}

// ------------------------------------------------------------------ start

app.whenReady().then(() => {
  store = new Store();
  packs = new PackManager(store.petsDir, { item: store.itemsDir, sound: store.soundsDir });
  packs.load();
  packs.handleProtocol();
  helper = new PlatformHelper();
  engine = new BehaviorEngine();
  overlays = new OverlayManager(preloadPath(), (win, page) => loadPage(win, page as 'overlay'));
  cleaning = new CleaningRunner({
    engine,
    settings: () => store.settings.cleaning!,
    save: () => store.save(),
    pets: () => (directive.visible ? store.pets.filter((p) => p.enabled && !p.hidden && !offIds.has(p.id) && engine.has(p.id)).map((p) => ({ id: p.id, name: p.name })) : []),
    sendIcon: (id, dataUrl) => overlays.send('overlay:taskIcon', { id, dataUrl }),
    changed: () => { dashboard?.webContents.send('cleaning:state', cleaning.state()); updateTray(); },
    window: () => dashboard,
    dataDir: store.dir,
    socket: bridgePath(store.dir),
  });
  cleaning.onOpenPage = () => openDashboard('tidy');

  registerIpc();
  refreshDisplays();
  helper.start(() => {
    refreshFloors();
    updateDirective();
  });
  syncPets();
  overlays.sync(store.settings.multiMonitor);
  createTray();
  updateDirective();
  setInterval(updateDirective, 1000);
  tick();

  pushItems(true);
  screen.on('display-added', () => { overlays.sync(store.settings.multiMonitor); refreshDisplays(); cleaning.displaysChanged(); });
  screen.on('display-removed', () => { overlays.sync(store.settings.multiMonitor); refreshDisplays(); cleaning.displaysChanged(); });
  screen.on('display-metrics-changed', () => { overlays.sync(store.settings.multiMonitor); refreshDisplays(); cleaning.displaysChanged(); });
  onBattery = powerMonitor.isOnBatteryPower();
  powerMonitor.on('on-battery', () => { onBattery = true; });
  powerMonitor.on('on-ac', () => { onBattery = false; });

  globalShortcut.register(TOGGLE_SHORTCUT, toggleAll);
  globalShortcut.register(CLEAN_SHORTCUT, () => { void cleaning.assignSelection(); });
  globalShortcut.register(CANCEL_SHORTCUT, () => { cleaning.cancel(); });

  startBridge(store.dir, handleBridge);
  try { nativeHostInstalled = installNativeHost(store.dir).installed.length > 0; } catch (e) { console.warn('native host', e); }

  // Remember where the pets were.
  setInterval(() => {
    for (const pos of engine.positions()) {
      const pet = store.pets.find((p) => p.id === pos.id);
      if (pet) pet.lastPosition = { x: pos.x, y: pos.y };
    }
    store.save();
  }, 15000);

  // Development aid: PETVERSE_CAPTURE=<dir> saves what the overlay and dashboard draw every few seconds.
  const captureDir = process.env.PETVERSE_CAPTURE;
  if (captureDir) {
    fs.mkdirSync(captureDir, { recursive: true });
    setInterval(async () => {
      for (const win of BrowserWindow.getAllWindows()) {
        const img = await win.webContents.capturePage();
        const name = win === dashboard ? 'dashboard' : `overlay-${win.id}`;
        fs.writeFileSync(path.join(captureDir, `${name}.png`), img.toPNG());
      }
      // Run a queued script in the dashboard (used to test pages end to end).
      const script = path.join(captureDir, 'run.js');
      if (dashboard && fs.existsSync(script)) {
        const code = fs.readFileSync(script, 'utf8');
        fs.unlinkSync(script);
        const out = await dashboard.webContents.executeJavaScript(code).catch((e) => `error: ${e}`);
        fs.writeFileSync(path.join(captureDir, 'run-out.json'), JSON.stringify(out, null, 1));
      }
      fs.writeFileSync(path.join(captureDir, 'world.json'), JSON.stringify({ floors, directive, pets: engine.snapshot(Date.now()) }, null, 1));
    }, 3000);
  }

  // Started from Explorer's "Let My Pet Clean This" (Windows): the file comes on the command line.
  const first = cleanArg(process.argv);
  if (first) setTimeout(() => void cleaning.assign(first, 'menu'), 1500);

  if (!store.settings.onboarded || process.argv.includes('--dashboard')) openDashboard(store.settings.onboarded ? '' : 'welcome');
  if (process.platform === 'darwin') app.dock?.setIcon(nativeImage.createFromPath(path.join(assetsDir(), 'brand', 'icon.png')));
});

/** The file after --clean, if Auralis was started to tidy one. */
function cleanArg(argv: string[]): string | null {
  const i = argv.indexOf('--clean');
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}

app.on('second-instance', (_e, argv) => {
  const file = cleanArg(argv);
  if (file && cleaning) void cleaning.assign(file, 'menu');
  else openDashboard();
});
app.on('activate', () => openDashboard());
// The pets keep living when the dashboard closes; quit from the tray.
app.on('window-all-closed', () => { /* stay running */ });
app.on('before-quit', () => {
  if (tickTimer) clearTimeout(tickTimer);
  for (const pos of engine?.positions() ?? []) {
    const pet = store.pets.find((p) => p.id === pos.id);
    if (pet) pet.lastPosition = { x: pos.x, y: pos.y };
  }
  store?.flush();
  helper?.stop();
  globalShortcut.unregisterAll();
  const sock = path.join(store?.dir ?? '', 'bridge.sock');
  if (process.platform !== 'win32' && fs.existsSync(sock)) fs.unlinkSync(sock);
});
