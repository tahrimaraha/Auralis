// Desktop cleaning: the safety rules, the no-overwrite move, the history
// with undo, and the pet's job sequence. Everything runs in temporary
// folders; no real Desktop file is touched.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFile, checkFolder, freeName, isTestFile } from '../src/main/cleaning/safety';
import { moveNoOverwrite, MoveError } from '../src/main/cleaning/mover';
import { MoveHistory } from '../src/main/cleaning/history';
import { alternativeName, categoryOf, TEST_PREFIX } from '../src/shared/cleaning';
import { BehaviorEngine, type EngineInput, type TaskEvent, type TaskPlan } from '../src/main/engine/behavior';
import { builtinPet } from '../src/shared/defaults';
import type { PetPack } from '../src/shared/types';
import type { Floor } from '../src/main/engine/world';

let root: string;
let desktop: string;
let docs: string;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'auralis-clean-')));
  desktop = path.join(root, 'Desktop');
  docs = path.join(desktop, 'Documents');
  fs.mkdirSync(docs, { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const put = (p: string, body = 'x', mode = 0o644) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body, { mode }); return p; };

describe('what the pet may touch', () => {
  it('accepts an ordinary document on the Desktop', () => {
    const c = checkFile(put(path.join(desktop, 'report.pdf')), desktop);
    expect(c.ok).toBe(true);
    expect(c.category).toBe('documents');
  });

  it('refuses files that are not directly on the Desktop', () => {
    expect(checkFile(put(path.join(docs, 'inside.pdf')), desktop).ok).toBe(false);
    expect(checkFile(put(path.join(root, 'elsewhere.pdf')), desktop).ok).toBe(false);
  });

  it('refuses folders, apps and links', () => {
    expect(checkFile(docs, desktop).reason).toMatch(/folder/);
    fs.mkdirSync(path.join(desktop, 'Thing.app'));
    expect(checkFile(path.join(desktop, 'Thing.app'), desktop).reason).toMatch(/app/);
    const target = put(path.join(root, 'real.txt'));
    fs.symlinkSync(target, path.join(desktop, 'link.txt'));
    expect(checkFile(path.join(desktop, 'link.txt'), desktop).reason).toMatch(/link/);
  });

  it('refuses programs, installers, scripts and shortcuts on every system', () => {
    for (const n of ['setup.exe', 'pkg.msi', 'run.bat', 'run.cmd', 'x.ps1', 'Word.lnk', 'site.url', 'a.sh', 'b.command', 'c.dmg', 'd.pkg', 'e.scpt', 'f.jar', 'g.py', 'h.webloc']) {
      const c = checkFile(put(path.join(desktop, n)), desktop);
      expect(c.ok, n).toBe(false);
    }
  });

  it('refuses hidden, system and executable files', () => {
    expect(checkFile(put(path.join(desktop, '.secret.txt')), desktop).ok).toBe(false);
    expect(checkFile(put(path.join(desktop, 'desktop.ini')), desktop).ok).toBe(false);
    if (process.platform !== 'win32') {
      expect(checkFile(put(path.join(desktop, 'tool'), '#!/bin/sh\n', 0o755), desktop).reason).toMatch(/program/);
    }
  });

  it('refuses Finder aliases', () => {
    if (process.platform !== 'darwin') return;
    const b = Buffer.alloc(64);
    b.write('book', 0, 'latin1');
    b.write('mark', 8, 'latin1');
    put(path.join(desktop, 'My alias'), b.toString('latin1'));
    expect(checkFile(path.join(desktop, 'My alias'), desktop).reason).toMatch(/alias/);
  });

  it('only takes folders that exist, are writable and are not the Desktop', () => {
    expect(checkFolder(docs, desktop).ok).toBe(true);
    expect(checkFolder(desktop, desktop).ok).toBe(false);
    expect(checkFolder(path.join(desktop, 'nope'), desktop).ok).toBe(false);
    expect(checkFolder(put(path.join(desktop, 'file.txt')), desktop).ok).toBe(false);
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const ro = path.join(desktop, 'Locked');
      fs.mkdirSync(ro, { mode: 0o555 });
      expect(checkFolder(ro, desktop).ok).toBe(false);
      fs.chmodSync(ro, 0o755);
    }
  });

  it('finds a free name instead of overwriting', () => {
    put(path.join(docs, 'a.txt'));
    put(path.join(docs, 'a (2).txt'));
    expect(freeName(docs, 'a.txt', alternativeName)).toEqual({ name: 'a (3).txt', changed: true });
    expect(freeName(docs, 'b.txt', alternativeName)).toEqual({ name: 'b.txt', changed: false });
  });

  it('knows its own test files', () => {
    const f = put(path.join(desktop, `${TEST_PREFIX}Notes.txt`));
    const other = put(path.join(desktop, 'Notes.txt'));
    expect(isTestFile(f, [f])).toBe(true);
    expect(isTestFile(other, [f])).toBe(false);
    expect(isTestFile(other, [other])).toBe(false); // needs the test prefix too
  });

  it('sorts files into kinds', () => {
    expect(categoryOf('a.JPG')).toBe('images');
    expect(categoryOf('a.mov')).toBe('videos');
    expect(categoryOf('a.zip')).toBe('archives');
    expect(categoryOf('a.mp3')).toBe('audio');
    expect(categoryOf('README')).toBe('other');
  });
});

describe('moving without losing anything', () => {
  it('moves a file and leaves nothing behind', () => {
    const src = put(path.join(desktop, 'a.txt'), 'hello');
    moveNoOverwrite(src, path.join(docs, 'a.txt'));
    expect(fs.existsSync(src)).toBe(false);
    expect(fs.readFileSync(path.join(docs, 'a.txt'), 'utf8')).toBe('hello');
  });

  it('never overwrites, and leaves both files as they were', () => {
    const src = put(path.join(desktop, 'a.txt'), 'new');
    put(path.join(docs, 'a.txt'), 'old');
    expect(() => moveNoOverwrite(src, path.join(docs, 'a.txt'))).toThrow(MoveError);
    expect(fs.readFileSync(src, 'utf8')).toBe('new');
    expect(fs.readFileSync(path.join(docs, 'a.txt'), 'utf8')).toBe('old');
  });

  it('says so when the file or the folder is gone', () => {
    expect(() => moveNoOverwrite(path.join(desktop, 'missing.txt'), path.join(docs, 'x.txt'))).toThrow(/not there/);
    const src = put(path.join(desktop, 'b.txt'));
    expect(() => moveNoOverwrite(src, path.join(desktop, 'Gone', 'b.txt'))).toThrow(MoveError);
    expect(fs.existsSync(src)).toBe(true);
  });
});

describe('history and undo', () => {
  const rec = (src: string, dest: string) => ({
    id: 'r1', time: 1, original: src, destination: dest, originalName: path.basename(src), newName: path.basename(dest),
    status: 'moved' as const, undo: 'none' as const, test: true,
  });

  it('puts a moved file back and remembers it', () => {
    const src = put(path.join(desktop, 'a.txt'), 'data');
    const dest = path.join(docs, 'a.txt');
    moveNoOverwrite(src, dest);
    const h = new MoveHistory(path.join(root, 'h.json'));
    h.add(rec(src, dest));
    expect(h.undo('r1').undo).toBe('done');
    expect(fs.readFileSync(src, 'utf8')).toBe('data');
    expect(new MoveHistory(path.join(root, 'h.json')).records[0].undo).toBe('done');
  });

  it('does not overwrite on undo, and keeps the record', () => {
    const src = put(path.join(desktop, 'a.txt'), 'moved');
    const dest = path.join(docs, 'a.txt');
    moveNoOverwrite(src, dest);
    put(src, 'a new file with the same name');
    const h = new MoveHistory(path.join(root, 'h.json'));
    h.add(rec(src, dest));
    const r = h.undo('r1');
    expect(r.undo).toBe('failed');
    expect(r.undoError).toMatch(/already/);
    expect(r.status).toBe('moved');
    expect(fs.readFileSync(src, 'utf8')).toBe('a new file with the same name');
    expect(fs.readFileSync(dest, 'utf8')).toBe('moved');
  });

  it('after a crash, records what really happened', () => {
    const a = put(path.join(desktop, 'a.txt'));
    const b = put(path.join(desktop, 'b.txt'));
    moveNoOverwrite(b, path.join(docs, 'b.txt'));
    const h = new MoveHistory(path.join(root, 'h.json'));
    h.add({ ...rec(a, path.join(docs, 'a.txt')), id: 'x', status: 'started' });
    h.add({ ...rec(b, path.join(docs, 'b.txt')), id: 'y', status: 'started' });
    h.recover();
    expect(h.records.find((r) => r.id === 'x')!.status).toBe('interrupted');
    expect(h.records.find((r) => r.id === 'y')!.status).toBe('moved');
  });
});

// ------------------------------------------------------------- the job

const pack = (id: string) => JSON.parse(fs.readFileSync(`assets/pets/${id}/pet.json`, 'utf8')) as PetPack;
const packs = new Map([['kiara', pack('kiara')], ['eren', pack('eren')]]);
const ground: Floor = { id: 'ground:1', kind: 'ground', y: 900, x0: 0, x1: 1440 };
const input = (now: number): EngineInput => ({
  now, floors: [ground], cursor: { x: 0, y: 0 }, cursorMovedAt: 0,
  directive: { visible: true, force: 'none', autonomous: true, allowChase: false, reason: '' },
  activityFrequency: 1, chaseEnabled: false, petsInteract: false, perchOnWindows: false,
});
const plan = (over: Partial<TaskPlan> = {}): TaskPlan => ({
  id: 't1', icon: 't1', file: { x: 1300, y: 120, size: 64, estimated: false }, folder: { x: 200, y: 700, size: 64, estimated: true },
  speed: 2, run: true, pickupMs: 600, deliverMs: 600, celebrateMs: 800, celebration: 'hop', ...over,
});

function engineWithPet() {
  let seed = 11;
  const e = new BehaviorEngine(() => ((seed = (seed * 16807) % 2147483647) / 2147483647));
  e.sync([{ ...builtinPet('kiara'), home: { spot: 'roam' } }], packs, [ground], 0);
  for (let t = 0; t < 3000; t += 33) e.tick(input(t));
  return { e, id: builtinPet('kiara').id };
}

/** Run until `until` returns true (or time runs out), collecting job events. */
function runJob(e: BehaviorEngine, from: number, ms: number, onEvent: (ev: TaskEvent, t: number) => void, until?: () => boolean) {
  let t = from;
  for (; t < from + ms; t += 33) {
    e.tick(input(t));
    for (const ev of e.drainTaskEvents()) onEvent(ev, t);
    if (until?.()) break;
  }
  return t;
}

describe('the cleaning job', () => {
  it('goes notice → file → pickup → folder → deliver, waits for the move, celebrates, then goes back', () => {
    const { e, id } = engineWithPet();
    const before = e.snapshot(3000)[0];
    expect(e.startTask(id, plan(), 3000)).toBe(true);
    expect(e.snapshot(3000)[0].worker).toBeTruthy();
    const phases: string[] = [];
    let arrivedAt = 0;
    let t = runJob(e, 3033, 60000, (ev, at) => {
      if (ev.kind === 'phase') phases.push(ev.phase);
      if (ev.kind === 'arrived') { arrivedAt = at; e.finishTask('t1', true, at); }
    }, () => !e.taskOf(id));
    expect(arrivedAt).toBeGreaterThan(0);
    expect(phases).toEqual(['notice', 'toFile', 'pickup', 'toFolder', 'deliver', 'wait', 'celebrate', 'helmetOff', 'returning']);
    expect(e.taskOf(id)).toBeNull();
    t = runJob(e, t, 3000, () => {});
    const after = e.snapshot(t)[0];
    expect(after.worker).toBeUndefined();
    expect(after.y).toBe(before.y); // back on its floor
  });

  it('does not celebrate when the move fails', () => {
    const { e, id } = engineWithPet();
    e.startTask(id, plan(), 3000);
    const phases: string[] = [];
    let ended = '';
    runJob(e, 3033, 60000, (ev, at) => {
      if (ev.kind === 'phase') phases.push(ev.phase);
      if (ev.kind === 'arrived') e.finishTask('t1', false, at);
      if (ev.kind === 'ended') ended = ev.result;
    }, () => !e.taskOf(id));
    expect(ended).toBe('failed');
    expect(phases).toContain('failed');
    expect(phases).not.toContain('celebrate');
  });

  it('can be cancelled before the move, and never reaches the folder', () => {
    const { e, id } = engineWithPet();
    e.startTask(id, plan(), 3000);
    let arrived = false;
    let ended = '';
    let t = runJob(e, 3033, 60000, () => {}, () => e.taskOf(id)?.phase === 'toFolder');
    expect(e.cancelTask('t1', t)).toBe(true);
    runJob(e, t, 60000, (ev) => {
      if (ev.kind === 'arrived') arrived = true;
      if (ev.kind === 'ended') ended = ev.result;
    }, () => !e.taskOf(id));
    expect(arrived).toBe(false);
    expect(ended).toBe('cancelled');
  });

  it('cancels when the pet is grabbed, and takes one job at a time', () => {
    const { e, id } = engineWithPet();
    expect(e.startTask(id, plan(), 3000)).toBe(true);
    expect(e.startTask(id, plan({ id: 't2' }), 3000)).toBe(false);
    e.grab(id, { x: 500, y: 500 }, 3100);
    const ev = e.drainTaskEvents();
    expect(ev.some((x) => x.kind === 'ended' && x.result === 'cancelled')).toBe(true);
    expect(e.taskOf(id)).toBeNull();
  });

  it('shows estimated spots only for positions that are estimates', () => {
    const { e, id } = engineWithPet();
    e.startTask(id, plan(), 3000);
    const marks = e.snapshot(3000)[0].worker!.marks;
    expect(marks).toHaveLength(1);
    expect(marks[0].label).toMatch(/folder/);
  });
});
