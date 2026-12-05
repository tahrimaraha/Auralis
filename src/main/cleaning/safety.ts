// What the pet may and may not touch. Every rule here is checked before a
// job starts and again right before the file is moved.
//
//   - Only regular files sitting directly on the user's Desktop.
//   - Never folders, app bundles, links, shortcuts, aliases, hidden or
//     system files, programs, installers or scripts.
//   - Only into an existing, writable folder on the same drive.
//   - Never over an existing file.
//
// Plain Node only, so it can be tested without Electron.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { BLOCKED_EXT, BLOCKED_NAMES, categoryOf, extOf, TEST_PREFIX, type Category } from '../../shared/cleaning';

export interface FileCheck {
  ok: boolean;
  /** Why not, in words the pet's owner understands. */
  reason?: string;
  /** The file's real path (links resolved), its name and kind. */
  real?: string;
  name?: string;
  category?: Category;
  size?: number;
  mtimeMs?: number;
  ino?: number;
  dev?: number;
}

const same = (a: string, b: string) => (process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b);

function realDir(dir: string): string {
  try { return fs.realpathSync.native(dir); } catch { return path.resolve(dir); }
}

/** A Finder alias: a small file holding bookmark data ("book....mark"). */
function isFinderAlias(file: string): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    const fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(16);
    fs.readSync(fd, b, 0, 16, 0);
    fs.closeSync(fd);
    return b.toString('latin1', 0, 4) === 'book' && b.toString('latin1', 8, 12) === 'mark';
  } catch { return false; }
}

/** Windows hidden or system attribute. */
function hasHiddenAttribute(file: string): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('attrib', [file], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const flags = out.slice(0, Math.max(0, out.toLowerCase().indexOf(file.slice(0, 2).toLowerCase())));
    return /[HS]/.test(flags);
  } catch { return false; }
}

/** May this file be tidied? `desktop` is the user's Desktop folder. */
export function checkFile(file: string, desktop: string): FileCheck {
  if (!file || typeof file !== 'string') return { ok: false, reason: 'No file was given.' };
  if (/[\r\n]/.test(file)) return { ok: false, reason: 'That file name has a line break in it, which Auralis does not handle.' };
  const abs = path.resolve(file);
  const name = path.basename(abs);
  let st: fs.Stats;
  try { st = fs.lstatSync(abs); } catch { return { ok: false, reason: `“${name}” is not there any more.` }; }
  if (st.isSymbolicLink()) return { ok: false, reason: `“${name}” is a link to somewhere else. Links and shortcuts stay where they are.` };
  if (st.isDirectory()) {
    const e = extOf(name);
    if (e === 'app') return { ok: false, reason: `“${name}” is an app. Apps stay where they are.` };
    return { ok: false, reason: `“${name}” is a folder (or a package). For now the pet only carries single files.` };
  }
  if (!st.isFile()) return { ok: false, reason: `“${name}” is not an ordinary file.` };

  const real = fs.realpathSync.native(abs);
  if (!same(path.dirname(real), realDir(desktop))) {
    return { ok: false, reason: `“${name}” is not on your Desktop. The pet only tidies files that sit directly on the Desktop.` };
  }
  if (name.startsWith('.') || BLOCKED_NAMES.has(name.toLowerCase())) return { ok: false, reason: `“${name}” is a hidden or system file. Those stay where they are.` };
  if (hasHiddenAttribute(real)) return { ok: false, reason: `“${name}” is hidden or a system file. Those stay where they are.` };
  const e = extOf(name);
  if (BLOCKED_EXT.has(e)) return { ok: false, reason: `“${name}” is a program, installer, script or shortcut (.${e}). Those stay where they are.` };
  if (process.platform !== 'win32' && (st.mode & 0o111) !== 0) return { ok: false, reason: `“${name}” can be run as a program. Those stay where they are.` };
  if (isFinderAlias(real)) return { ok: false, reason: `“${name}” is an alias. Aliases stay where they are.` };
  return { ok: true, real, name, category: categoryOf(name), size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, dev: st.dev };
}

/** Is this one of the dummy files test mode made? */
export function isTestFile(real: string, testFiles: string[]): boolean {
  return path.basename(real).startsWith(TEST_PREFIX) && testFiles.some((t) => same(realDir(path.dirname(t)) + path.sep + path.basename(t), real));
}

export interface FolderCheck { ok: boolean; reason?: string; real?: string }

/** Can files from `desktop` go into this folder? */
export function checkFolder(folder: string | null | undefined, desktop: string, fileDev?: number): FolderCheck {
  if (!folder) return { ok: false, reason: 'No folder chosen yet.' };
  let st: fs.Stats;
  try { st = fs.statSync(folder); } catch { return { ok: false, reason: `The folder “${path.basename(folder)}” does not exist.` }; }
  if (!st.isDirectory()) return { ok: false, reason: `“${path.basename(folder)}” is not a folder.` };
  const real = realDir(folder);
  if (same(real, realDir(desktop))) return { ok: false, reason: 'That is the Desktop itself.' };
  if (extOf(real) === 'app' || extOf(real) === 'bundle') return { ok: false, reason: 'That is an app, not a folder.' };
  try { fs.accessSync(real, fs.constants.W_OK); } catch { return { ok: false, reason: `Auralis is not allowed to put files in “${path.basename(real)}”.` }; }
  if (fileDev !== undefined && st.dev !== fileDev) {
    return { ok: false, reason: `“${path.basename(real)}” is on another drive. The pet only moves files within the same drive, so nothing is ever copied and removed.` };
  }
  return { ok: true, real };
}

/** The first free name in `folder`: the file's own name, or "name (2).ext", "name (3).ext"... */
export function freeName(folder: string, name: string, alt: (name: string, n: number) => string): { name: string; changed: boolean } {
  if (!fs.existsSync(path.join(folder, name))) return { name, changed: false };
  for (let n = 2; n < 1000; n++) {
    const c = alt(name, n);
    if (!fs.existsSync(path.join(folder, c))) return { name: c, changed: true };
  }
  throw new Error('Could not find a free file name.');
}
