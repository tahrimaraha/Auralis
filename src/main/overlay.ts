// Desktop window manager: one transparent, borderless, always-on-top,
// click-through window per monitor. The windows never take focus, so they
// cannot interfere with typing. The overlay page tells us when the mouse is
// over a pet's visible pixels; only then do we stop ignoring mouse events.
import path from 'node:path';
import { BrowserWindow, screen, type Display } from 'electron';
import type { WorldFrame } from '../shared/types';

export class OverlayManager {
  private windows = new Map<number, BrowserWindow>();
  private interactive = new Set<number>();
  private dragging = false;

  constructor(private preload: string, private loadPage: (win: BrowserWindow, page: string) => void) {}

  sync(multiMonitor: boolean) {
    const displays = multiMonitor ? screen.getAllDisplays() : [screen.getPrimaryDisplay()];
    const ids = new Set(displays.map((d) => d.id));
    for (const [id, win] of this.windows) if (!ids.has(id)) { win.destroy(); this.windows.delete(id); }
    for (const d of displays) {
      const win = this.windows.get(d.id);
      if (win) { win.setBounds(d.bounds); win.webContents.send('overlay:display', this.displayInfo(d)); }
      else this.create(d);
    }
  }

  private displayInfo(d: Display) {
    return { id: d.id, bounds: d.bounds, scaleFactor: d.scaleFactor };
  }

  private create(d: Display) {
    const win = new BrowserWindow({
      ...d.bounds,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      fullscreenable: false,
      enableLargerThanScreen: true,
      backgroundColor: '#00000000',
      show: false,
      webPreferences: { preload: this.preload, sandbox: false, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true, { forward: true });
    win.setBounds(d.bounds);
    this.loadPage(win, 'overlay');
    // The overlay must never be zoomed: its pixels are screen positions.
    win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
    win.webContents.on('zoom-changed', () => win.webContents.setZoomFactor(1));
    win.webContents.once('did-finish-load', () => {
      win.webContents.send('overlay:display', this.displayInfo(d));
      win.showInactive();
    });
    this.windows.set(d.id, win);
  }

  /** Called by the overlay page as the mouse enters or leaves a pet. */
  setInteractive(win: BrowserWindow, on: boolean) {
    const id = [...this.windows].find(([, w]) => w === win)?.[0];
    if (id === undefined) return;
    if (on) this.interactive.add(id); else this.interactive.delete(id);
    if (!this.dragging) win.setIgnoreMouseEvents(!on, { forward: true });
  }

  /** While dragging, every overlay catches the mouse so the drop lands on one of them. */
  setDragging(on: boolean) {
    this.dragging = on;
    for (const [id, win] of this.windows) win.setIgnoreMouseEvents(!(on || this.interactive.has(id)), { forward: true });
  }

  broadcast(frame: WorldFrame) {
    for (const win of this.windows.values()) if (!win.isDestroyed()) win.webContents.send('overlay:frame', frame);
  }

  /** Send to one overlay only (the main monitor's), e.g. for sounds. */
  sendOne(channel: string, ...args: unknown[]) {
    const primary = screen.getPrimaryDisplay().id;
    const win = this.windows.get(primary) ?? [...this.windows.values()][0];
    if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
  }

  send(channel: string, ...args: unknown[]) {
    for (const win of this.windows.values()) if (!win.isDestroyed()) win.webContents.send(channel, ...args);
  }

  setVisible(on: boolean) {
    for (const win of this.windows.values()) {
      if (on && !win.isVisible()) win.showInactive();
      if (!on && win.isVisible()) win.hide();
    }
  }

  destroy() { for (const w of this.windows.values()) w.destroy(); this.windows.clear(); }
}

export const preloadPath = () => path.join(__dirname, '../preload/index.js');
