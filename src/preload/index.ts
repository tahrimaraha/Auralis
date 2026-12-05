// The only bridge between pages and the main process.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { Category, CleaningSettings, CleaningState, MoveRecord } from '../shared/cleaning';
import type { AppState, AppStatus, ItemView, PetCommand, PetConfig, PetPack, SceneItem, Settings, SoundEvent, SoundGroup, WorldFrame } from '../shared/types';

const on = <T>(channel: string, cb: (v: T) => void) => {
  const fn = (_e: IpcRendererEvent, v: T) => cb(v);
  ipcRenderer.on(channel, fn);
  return () => { ipcRenderer.removeListener(channel, fn); };
};

const api = {
  getState: (): Promise<AppState> => ipcRenderer.invoke('app:getState'),
  getStatus: (): Promise<AppStatus> => ipcRenderer.invoke('app:getStatus'),
  updateSettings: (patch: Partial<Settings>) => ipcRenderer.invoke('app:updateSettings', patch),
  updatePet: (id: string, patch: Partial<PetConfig>) => ipcRenderer.invoke('app:updatePet', id, patch),
  command: (id: string, cmd: PetCommand) => ipcRenderer.invoke('app:command', id, cmd),
  commandAll: (cmd: PetCommand) => ipcRenderer.invoke('app:commandAll', cmd),
  hideAll: (minutes: number | null) => ipcRenderer.invoke('app:hideAll', minutes),
  showAll: () => ipcRenderer.invoke('app:showAll'),
  focus: (minutes: number) => ipcRenderer.invoke('app:focus', minutes),
  addPet: (args: { config: PetConfig; pack: PetPack; atlas: Uint8Array; photos: Uint8Array[] }): Promise<PetConfig> =>
    ipcRenderer.invoke('app:addPet', args),
  updatePack: (args: { pack: PetPack; atlas: Uint8Array }) => ipcRenderer.invoke('app:updatePack', args),
  removePet: (id: string) => ipcRenderer.invoke('app:removePet', id),
  addItem: (args: { item: SceneItem; png: Uint8Array }): Promise<SceneItem> => ipcRenderer.invoke('app:addItem', args),
  updateItem: (id: string, patch: Partial<SceneItem>) => ipcRenderer.invoke('app:updateItem', id, patch),
  removeItem: (id: string) => ipcRenderer.invoke('app:removeItem', id),
  addPetSounds: (id: string, sounds: Array<{ data: Uint8Array; ext: string; name: string }>) => ipcRenderer.invoke('app:addPetSounds', id, sounds),
  removePetSound: (id: string, file: string) => ipcRenderer.invoke('app:removePetSound', id, file),
  soundLibrary: (): Promise<SoundGroup[]> => ipcRenderer.invoke('app:soundLibrary'),
  /** Every library folder, pets' voices and the scene's sounds (butterfly, ocean). */
  soundLibraryAll: (): Promise<SoundGroup[]> => ipcRenderer.invoke('app:soundLibraryAll'),
  openSoundLibrary: () => ipcRenderer.invoke('app:openSoundLibrary'),
  addLibrarySounds: (id: string, sounds: Array<{ file: string; name: string }>) => ipcRenderer.invoke('app:addLibrarySounds', id, sounds),
  repackPet: (args: { petId: string; pack?: PetPack; atlas?: Uint8Array; restore?: boolean }) => ipcRenderer.invoke('app:repackPet', args),
  installNativeHost: (): Promise<{ installed: string[]; launcher: string }> => ipcRenderer.invoke('app:installNativeHost'),
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
  openExtensionFolder: () => ipcRenderer.invoke('app:openExtensionFolder'),
  onState: (cb: (s: AppState) => void) => on('app:state', cb),
  onStatus: (cb: (s: AppStatus) => void) => on('app:status', cb),
  onWorld: (cb: (w: WorldFrame) => void) => on('app:world', cb),
  onNavigate: (cb: (page: string) => void) => on('app:navigate', cb),

  /** Desktop cleaning: the pet tidies one Desktop file when asked. */
  cleaning: {
    get: (): Promise<CleaningState> => ipcRenderer.invoke('cleaning:get'),
    onState: (cb: (s: CleaningState) => void) => on('cleaning:state', cb),
    /** A file dropped on the page: its path on disk. */
    pathOf: (file: File) => webUtils.getPathForFile(file),
    assign: (path: string): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke('cleaning:assign', path),
    chooseFile: (): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke('cleaning:chooseFile'),
    cancel: (): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke('cleaning:cancel'),
    update: (patch: Partial<CleaningSettings>) => ipcRenderer.invoke('cleaning:update', patch),
    setRealFiles: (on: boolean): Promise<boolean> => ipcRenderer.invoke('cleaning:setRealFiles', on),
    chooseRule: (c: Category) => ipcRenderer.invoke('cleaning:chooseRule', c),
    createRule: (c: Category) => ipcRenderer.invoke('cleaning:createRule', c),
    clearRule: (c: Category) => ipcRenderer.invoke('cleaning:clearRule', c),
    createTestFiles: (): Promise<string[]> => ipcRenderer.invoke('cleaning:createTestFiles'),
    undo: (id: string): Promise<MoveRecord> => ipcRenderer.invoke('cleaning:undo', id),
    installIntegration: (): Promise<boolean> => ipcRenderer.invoke('cleaning:installIntegration'),
    removeIntegration: () => ipcRenderer.invoke('cleaning:removeIntegration'),
    reveal: (path: string) => ipcRenderer.invoke('cleaning:reveal', path),
  },

  overlay: {
    onDisplay: (cb: (d: { id: number; bounds: { x: number; y: number; width: number; height: number }; scaleFactor: number }) => void) =>
      on('overlay:display', cb),
    onFrame: (cb: (f: WorldFrame) => void) => on('overlay:frame', cb),
    onPackChanged: (cb: (id: string) => void) => on('app:packChanged', cb),
    setInteractive: (v: boolean) => ipcRenderer.send('overlay:interactive', v),
    grab: (id: string) => ipcRenderer.send('overlay:grab', id),
    release: () => ipcRenderer.send('overlay:release'),
    menu: (id: string) => ipcRenderer.send('overlay:menu', id),
    ready: () => ipcRenderer.send('overlay:ready'),
    onItems: (cb: (items: ItemView[]) => void) => on('overlay:items', cb),
    onSound: (cb: (e: SoundEvent & { species: string; volume: number }) => void) => on('overlay:sound', cb),
    itemDrag: (on: boolean) => ipcRenderer.send('overlay:itemDrag', on),
    itemDrop: (id: string, x: number, y: number) => ipcRenderer.send('overlay:itemDrop', id, x, y),
    onTaskIcon: (cb: (t: { id: string; dataUrl: string | null }) => void) => on('overlay:taskIcon', cb),
  },
};

export type PetVerseApi = typeof api;
contextBridge.exposeInMainWorld('petverse', api);
