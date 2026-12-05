// Registers the native messaging host with Chrome-family browsers so the
// extension can reach the app. Idempotent; runs at startup and from Settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { app } from 'electron';
import { EXTENSION_ID, NATIVE_HOST_NAME } from '../shared/constants';
import { bridgePath } from './bridge';

function hostScript() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'native-host', 'petverse-host.mjs')
    : path.join(app.getAppPath(), 'native-host', 'petverse-host.mjs');
}

const browserDirs = (): string[] => {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    const base = path.join(home, 'Library', 'Application Support');
    return ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium', 'Microsoft Edge', 'BraveSoftware/Brave-Browser', 'Arc/User Data']
      .map((b) => path.join(base, b));
  }
  if (process.platform === 'linux') {
    return ['google-chrome', 'chromium', 'microsoft-edge', 'BraveSoftware/Brave-Browser'].map((b) => path.join(home, '.config', b));
  }
  return [];
};

export function installNativeHost(dataDir: string): { installed: string[]; launcher: string } {
  const hostDir = path.join(dataDir, 'native-host');
  fs.mkdirSync(hostDir, { recursive: true });
  // Chrome runs the host with a bare environment, so the launcher uses absolute
  // paths and runs the script with Electron's bundled Node.
  const sock = bridgePath(dataDir);
  let launcher: string;
  if (process.platform === 'win32') {
    launcher = path.join(hostDir, 'petverse-host.bat');
    fs.writeFileSync(launcher, `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\nset PETVERSE_SOCKET=${sock}\r\n"${process.execPath}" "${hostScript()}" %*\r\n`);
  } else {
    launcher = path.join(hostDir, 'petverse-host');
    fs.writeFileSync(launcher, `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexport PETVERSE_SOCKET="${sock}"\nexec "${process.execPath}" "${hostScript()}" "$@"\n`);
    fs.chmodSync(launcher, 0o755);
  }
  const manifest = {
    name: NATIVE_HOST_NAME,
    description: 'Auralis desktop companion bridge',
    path: launcher,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
  };
  const installed: string[] = [];
  if (process.platform === 'win32') {
    const file = path.join(hostDir, `${NATIVE_HOST_NAME}.json`);
    fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
    for (const key of ['Google\\Chrome', 'Microsoft\\Edge']) {
      try {
        execFileSync('reg', ['add', `HKCU\\Software\\${key}\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`, '/ve', '/t', 'REG_SZ', '/d', file, '/f']);
        installed.push(key);
      } catch { /* browser not present */ }
    }
  } else {
    for (const dir of browserDirs()) {
      if (!fs.existsSync(dir)) continue;
      const target = path.join(dir, 'NativeMessagingHosts');
      fs.mkdirSync(target, { recursive: true });
      fs.writeFileSync(path.join(target, `${NATIVE_HOST_NAME}.json`), JSON.stringify(manifest, null, 2));
      installed.push(dir);
    }
  }
  return { installed, launcher };
}
