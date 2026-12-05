// Runs the native helper that reports other apps' windows and the front
// app. On platforms without a helper yet, pets just use the screen bottoms.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { WindowInfo } from '../engine/world';

export class PlatformHelper {
  windows: WindowInfo[] = [];
  frontApp: string | null = null;
  running = false;
  private proc: ChildProcess | null = null;
  private buf = '';

  start(onUpdate: () => void) {
    if (process.platform !== 'darwin') return;
    const bin = app.isPackaged
      ? path.join(process.resourcesPath, 'bin', 'petverse-helper')
      : path.join(app.getAppPath(), 'resources', 'bin', 'petverse-helper');
    if (!fs.existsSync(bin)) { console.warn('Window helper not built. Run: npm run helper'); return; }
    this.proc = spawn(bin, [String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.running = true;
    this.proc.stdout!.setEncoding('utf8');
    this.proc.stdout!.on('data', (chunk: string) => {
      this.buf += chunk;
      let i: number;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        try {
          const msg = JSON.parse(line);
          this.windows = msg.windows;
          this.frontApp = msg.front || null;
          onUpdate();
        } catch { /* partial line */ }
      }
    });
    this.proc.on('exit', () => { this.running = false; this.proc = null; });
  }

  stop() { this.proc?.kill(); }
}
