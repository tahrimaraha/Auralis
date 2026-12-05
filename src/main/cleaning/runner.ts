// Runs desktop-cleaning jobs: one file, one pet, one job at a time.
//
//   assign(file)            checks the file (safety.ts), finds or asks for
//                           its folder, asks before anything happens, then
//                           sends a pet to fetch it.
//   pet reaches the folder  the file is checked again and moved (mover.ts),
//                           then checked once more; the pet celebrates only
//                           if the move really happened.
//
// Nothing is ever deleted or overwritten, folders are only created when the
// user clicks the button that says so, and until "real files" is turned on
// only the dummy files that test mode made can be moved.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { app, dialog, nativeImage, Notification, screen, shell, type BrowserWindow, type MessageBoxOptions } from 'electron';
import {
  alternativeName, CATEGORIES, CATEGORY_FOLDER, CATEGORY_LABEL, TEST_FOLDER, TEST_PREFIX,
  type Category, type CleaningSettings, type CleaningState, type CleanTaskView, type RuleView, type TaskPhase,
} from '../../shared/cleaning';
import type { BehaviorEngine, EnginePhase, TaskEvent, TaskPlan } from '../engine/behavior';
import { checkFile, checkFolder, freeName, isTestFile, type FileCheck } from './safety';
import { moveNoOverwrite } from './mover';
import { MoveHistory } from './history';
import {
  ACTION_NAME, iconPositions, installMacQuickAction, installWinContextMenu, macQuickActionInstalled, macWorkflowPath,
  removeWinContextMenu, selectedDesktopFiles, WIN_KEY, winContextMenuInstalled, winRegistryPlan, type IconSpot,
} from './platform';

export const CLEAN_SHORTCUT = 'CommandOrControl+Alt+K';
export const CANCEL_SHORTCUT = 'CommandOrControl+Alt+.';

export interface RunnerDeps {
  engine: BehaviorEngine;
  settings: () => CleaningSettings;
  save: () => void;
  /** Pets on screen, in the user's order: [id, name]. */
  pets: () => Array<{ id: string; name: string }>;
  sendIcon: (id: string, dataUrl: string | null) => void;
  /** The cleaning state changed (for the dashboard). */
  changed: () => void;
  window: () => BrowserWindow | null;
  dataDir: string;
  socket: string;
}

interface Job {
  view: CleanTaskView;
  check: FileCheck;
  folder: string;
  dest: string;
  recordId: string;
  ended: boolean;
  moved: boolean;
}

type Source = 'menu' | 'shortcut' | 'dashboard' | 'drop';

const PHASE: Record<EnginePhase, TaskPhase | null> = {
  notice: 'notice', toFile: 'toFile', pickup: 'pickup', toFolder: 'toFolder', deliver: 'deliver', wait: 'moving',
  celebrate: 'celebrate', failed: 'failed', cancelled: 'cancelled', helmetOff: null, returning: null,
};

export class CleaningRunner {
  readonly history: MoveHistory;
  private job: Job | null = null;
  /** Dialogs are open for a new job: a second one waits its turn. */
  private planning = false;
  private winInstalled = false;

  constructor(private d: RunnerDeps) {
    this.history = new MoveHistory(path.join(d.dataDir, 'cleaning-history.json'));
    // A move that was under way when Auralis last closed: write down what really happened.
    this.history.recover();
    if (process.platform === 'win32') void winContextMenuInstalled().then((v) => { this.winInstalled = v; this.d.changed(); });
  }

  get desktop() { return app.getPath('desktop'); }
  get busy() { return !!this.job || this.planning; }

  // ------------------------------------------------------------- dialogs

  /** Automatic answers for unattended tests: development builds, test files only. */
  private auto(test: boolean) {
    return test && !app.isPackaged && process.env.AURALIS_CLEAN_AUTOCONFIRM === '1';
  }

  private async ask(opts: MessageBoxOptions, auto?: number): Promise<{ response: number; checkboxChecked: boolean }> {
    if (auto !== undefined) return { response: auto, checkboxChecked: !!opts.checkboxChecked };
    if (process.platform === 'darwin') app.focus({ steal: true });
    const win = this.d.window();
    return win && win.isVisible() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
  }

  private notify(title: string, body: string) {
    if (Notification.isSupported()) new Notification({ title, body, silent: true }).show();
  }

  private async tell(message: string, detail: string, test = false) {
    if (this.auto(test)) { console.log(`[cleaning] ${message} ${detail}`); return; }
    await this.ask({ type: 'info', message, detail, buttons: ['OK'] });
  }

  // ------------------------------------------------------------ assigning

  /** A pet to do the job: the chosen one if it is free and on screen, otherwise the first free one. */
  private pickPet(): { id: string; name: string } | null {
    const pets = this.d.pets().filter((p) => this.d.engine.canWork(p.id));
    const want = this.d.settings().petId;
    return pets.find((p) => p.id === want) ?? pets[0] ?? null;
  }

  /** The first pet on screen, to react to refused files. */
  private anyPet() { return this.d.pets()[0]?.id; }

  /** Tidy up the file selected on the Desktop (the keyboard shortcut). */
  async assignSelection() {
    const sel = await selectedDesktopFiles();
    if (sel.problem) return this.tell('Could not see which file is selected', sel.problem);
    if (!sel.paths.length) return this.tell('Select a file on the Desktop first', `Click a file on the Desktop, then press ${CLEAN_SHORTCUT.replace('CommandOrControl', process.platform === 'darwin' ? 'Cmd' : 'Ctrl')}. The pet then takes that one file.`);
    return this.assign(sel.paths[0], 'shortcut', sel.paths.length > 1);
  }

  /** Ask a pet to tidy one file. Returns what happened, in words. */
  async assign(file: string, source: Source, multi = false): Promise<{ ok: boolean; message: string }> {
    if (this.busy) {
      const msg = this.job ? `${this.job.view.petName} is still busy with “${this.job.view.fileName}”. One file at a time.` : 'Another file is being set up right now. One file at a time.';
      this.notify('One file at a time', msg);
      return { ok: false, message: msg };
    }
    this.planning = true;
    try {
      return await this.plan(file, source, multi);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      this.notify('Could not start the job', m);
      return { ok: false, message: m };
    } finally {
      this.planning = false;
      this.d.changed();
    }
  }

  private refuse(reason: string, title = 'The pet left this file alone') {
    const pet = this.anyPet();
    if (pet) this.d.engine.refuse(pet, Date.now());
    this.notify(title, reason);
    return { ok: false, message: reason };
  }

  private async plan(file: string, source: Source, multi: boolean): Promise<{ ok: boolean; message: string }> {
    const s = this.d.settings();
    const desktop = this.desktop;
    const check = checkFile(file, desktop);
    if (!check.ok) return this.refuse(check.reason!);
    const test = isTestFile(check.real!, s.testFiles);
    const auto = this.auto(test);
    if (!s.realFiles && !test) {
      const r = await this.ask({
        type: 'info', message: 'Real files are switched off',
        detail: `For now the pet only practises with test files. To let it tidy “${check.name}”, open Auralis → Tidy up and switch on “Move real files”. You can try it first with test files from the same page.`,
        buttons: ['Open Tidy up', 'OK'], defaultId: 0, cancelId: 1,
      });
      if (r.response === 0) this.openPage();
      return { ok: false, message: 'Real files are switched off (test mode).' };
    }
    if (multi) this.notify('One file at a time', `Several files were selected; the pet takes “${check.name}”.`);

    // Where it goes.
    const category = check.category!;
    let folder: string | null = null;
    let remember = false;
    if (test) {
      const tf = checkFolder(s.testFolder, desktop, check.dev);
      if (!tf.ok) return this.refuse(`The test folder is missing (${tf.reason}). Create the test files again in Tidy up.`, 'Test folder missing');
      folder = tf.real!;
    } else {
      const rule = s.rules[category];
      const rc = rule ? checkFolder(rule, desktop, check.dev) : null;
      if (rc?.ok) folder = rc.real!;
      else {
        if (rule && rc) await this.tell(`The ${CATEGORY_LABEL[category]} folder cannot be used`, `${rc.reason} Choose another one.`);
        const pickedFolder = await this.askFolder(category, check);
        if (!pickedFolder) return { ok: false, message: 'Cancelled.' };
        folder = pickedFolder.folder;
        remember = pickedFolder.remember;
      }
    }

    // Never over an existing file: offer another name or another folder.
    let newName = check.name!;
    for (;;) {
      const fc = checkFolder(folder, desktop, check.dev);
      if (!fc.ok) return this.refuse(fc.reason!, 'Cannot use that folder');
      folder = fc.real!;
      const free = freeName(folder, check.name!, alternativeName);
      if (!free.changed) { newName = check.name!; break; }
      const r = await this.ask({
        type: 'question', message: `There is already a “${check.name}” in “${path.basename(folder)}”`,
        detail: 'Nothing will be overwritten. The pet can put this one in with a different name, or take it to another folder.',
        buttons: [`Use the name “${free.name}”`, 'Choose another folder…', 'Cancel'], defaultId: 0, cancelId: 2,
      }, auto ? 0 : undefined);
      if (r.response === 2) return { ok: false, message: 'Cancelled.' };
      if (r.response === 0) { newName = free.name; break; }
      if (test) return this.refuse('Test files always go into the test folder.', 'Test mode');
      const other = await this.pickFolder(`Where should “${check.name}” go?`);
      if (!other) return { ok: false, message: 'Cancelled.' };
      folder = other;
      remember = false;
    }
    if (remember && !test) { s.rules[category] = folder; this.d.save(); }

    // Confirm, showing exactly what will happen.
    const pet = this.pickPet();
    if (!pet) {
      const msg = this.d.pets().length ? 'Your pet is busy (being carried?). Try again in a moment.' : 'No pet is on screen to do it. Show your pets first.';
      return this.refuse(msg, 'No pet available');
    }
    const dest = path.join(folder, newName);
    const r = await this.ask({
      type: 'question',
      message: `Let ${pet.name} put “${check.name}” into “${path.basename(folder)}”?`,
      detail: [
        `From: ${check.real}`,
        `To:   ${dest}`,
        newName !== check.name ? `It will be called “${newName}” because that folder already has a “${check.name}”.` : '',
        test ? 'This is a test file Auralis made.' : 'The file is moved, not copied. You can put it back from Tidy up → History.',
        'You can still cancel while the pet is on its way (right-click the pet, or the Auralis menu).',
      ].filter(Boolean).join('\n'),
      buttons: ['Go!', 'Cancel'], defaultId: 0, cancelId: 1,
    }, auto ? 0 : undefined);
    if (r.response !== 0) return { ok: false, message: 'Cancelled.' };

    // Re-check: dialogs take time, and the file may have changed meanwhile.
    const again = checkFile(check.real!, desktop);
    if (!again.ok || again.ino !== check.ino) return this.refuse(again.reason ?? `“${check.name}” changed while you were deciding. Nothing was moved.`);
    if (!this.d.engine.canWork(pet.id)) return this.refuse(`${pet.name} got busy. Nothing was moved.`, 'Cancelled');

    // Where things are on screen.
    const spots = await this.positions(check.real!, folder, test);
    const id = randomUUID();
    const icon = await this.iconFor(check.real!, check.category!);
    this.d.sendIcon(id, icon);
    const plan: TaskPlan = {
      id, icon: id,
      file: spots.file, folder: spots.folder,
      speed: Math.min(3, Math.max(0.3, s.speed)), run: s.run,
      pickupMs: clampMs(s.pickupMs), deliverMs: clampMs(s.deliverMs), celebrateMs: clampMs(s.celebrateMs, 600, 8000),
      celebration: s.celebration,
    };
    const record = {
      id, time: Date.now(), original: check.real!, destination: dest, originalName: check.name!, newName,
      status: 'started' as const, undo: 'none' as const, test, petName: pet.name,
    };
    this.history.add(record);
    if (!this.d.engine.startTask(pet.id, plan, Date.now())) {
      this.history.update(id, { status: 'cancelled', error: 'The pet could not start.' });
      return this.refuse(`${pet.name} could not start. Nothing was moved.`, 'Cancelled');
    }
    this.job = {
      check, folder, dest, recordId: id, ended: false, moved: false,
      view: {
        id, petId: pet.id, petName: pet.name, fileName: check.name!, from: check.real!, toFolder: folder, newName,
        phase: 'notice', message: `${pet.name} is putting on the work helmet`, test,
        filePosition: spots.file.estimated ? 'estimated' : 'desktop', folderPosition: spots.folder.estimated ? 'estimated' : 'desktop',
      },
    };
    void source;
    return { ok: true, message: `${pet.name} is on it.` };
  }

  /** Ask where files of this kind go. Creates a folder only when that button is clicked. */
  private async askFolder(category: Category, check: FileCheck): Promise<{ folder: string; remember: boolean } | null> {
    const suggestion = path.join(this.desktop, CATEGORY_FOLDER[category]);
    const exists = fs.existsSync(suggestion) && fs.statSync(suggestion).isDirectory();
    const buttons = ['Choose a folder…', exists ? `Use “${CATEGORY_FOLDER[category]}” on the Desktop` : `Create a “${CATEGORY_FOLDER[category]}” folder on the Desktop`, 'Cancel'];
    const r = await this.ask({
      type: 'question',
      message: `Where should ${CATEGORY_LABEL[category].toLowerCase()} like “${check.name}” go?`,
      detail: exists ? '' : 'Auralis only makes that folder if you click the button that says so.',
      buttons, defaultId: 1, cancelId: 2,
      checkboxLabel: `Always put ${CATEGORY_LABEL[category].toLowerCase()} there`, checkboxChecked: true,
    });
    if (r.response === 2) return null;
    if (r.response === 0) {
      const f = await this.pickFolder(`Where should ${CATEGORY_LABEL[category].toLowerCase()} go?`);
      return f ? { folder: f, remember: r.checkboxChecked } : null;
    }
    if (!exists) fs.mkdirSync(suggestion); // the user clicked "Create …"; never recursive, never over anything
    return { folder: suggestion, remember: r.checkboxChecked };
  }

  private async pickFolder(title: string): Promise<string | null> {
    if (process.platform === 'darwin') app.focus({ steal: true });
    const opts = { title, message: title, defaultPath: this.desktop, properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
    const win = this.d.window();
    const r = win && win.isVisible() ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  }

  // ---------------------------------------------------- screen positions

  private async positions(file: string, folder: string, test: boolean) {
    const s = this.d.settings();
    const onDesktop = path.dirname(folder).toLowerCase() === fs.realpathSync.native(this.desktop).toLowerCase();
    const want = onDesktop ? [file, folder] : [file];
    let probe: { spots: Map<string, IconSpot>; problem?: string } = { spots: new Map() };
    let allowed = true;
    if (process.platform === 'darwin' && !s.finderExplained && !this.auto(test)) {
      const r = await this.ask({
        type: 'info', message: 'May Auralis ask Finder where the icons are?',
        detail: 'So the pet walks to the real file and folder, Auralis asks Finder for the position of those two icons (nothing else). macOS will ask you once to allow Auralis to control Finder. If you say no, the pet uses estimated spots, marked with a dashed outline.\n\nYou can change this later in System Settings → Privacy & Security → Automation.',
        buttons: ['Continue', 'Use estimated spots'], defaultId: 0, cancelId: 1,
      });
      s.finderExplained = true;
      this.d.save();
      allowed = r.response === 0;
    }
    if (allowed) {
      const primary = screen.getPrimaryDisplay();
      probe = await iconPositions(want, (p) => (process.platform === 'win32' ? screen.screenToDipPoint(p) : p), primary.scaleFactor);
      if (probe.problem) console.warn('[cleaning]', probe.problem);
    }
    const onScreen = (sp?: IconSpot) => !!sp && screen.getAllDisplays().some((d) => {
      const b = d.bounds;
      return sp.x >= b.x && sp.x <= b.x + b.width && sp.y >= b.y && sp.y <= b.y + b.height;
    });
    const wa = screen.getPrimaryDisplay().workArea;
    const f = probe.spots.get(file);
    const g = onDesktop ? probe.spots.get(folder) : undefined;
    // Estimates: the Desktop's first icon spot (top right on a Mac, top left on Windows); folders bottom left.
    const fileGuess = process.platform === 'darwin' ? { x: wa.x + wa.width - 70, y: wa.y + 70 } : { x: wa.x + 50, y: wa.y + 50 };
    const folderGuess = { x: wa.x + 90, y: wa.y + wa.height - 110 };
    return {
      file: onScreen(f) ? { ...f!, estimated: false } : { ...fileGuess, size: 64, estimated: true },
      folder: onScreen(g) ? { ...g!, estimated: false } : { ...folderGuess, size: 64, estimated: true },
    };
  }

  private async iconFor(file: string, category: Category): Promise<string | null> {
    try {
      if (category === 'images' || category === 'documents' || category === 'videos') {
        const t = await nativeImage.createThumbnailFromPath(file, { width: 128, height: 128 });
        if (!t.isEmpty()) return t.toDataURL();
      }
    } catch { /* no thumbnail for this file: use its icon */ }
    try {
      const i = await app.getFileIcon(file, { size: process.platform === 'win32' ? 'large' : 'normal' });
      return i.isEmpty() ? null : i.toDataURL();
    } catch { return null; }
  }

  // ----------------------------------------------------------- the job

  /** Called every engine tick. */
  onTick(events: TaskEvent[], visible: (petId: string) => boolean) {
    const job = this.job;
    for (const e of events) {
      if (!job || e.id !== job.view.id) continue;
      if (e.kind === 'phase') {
        const ph = PHASE[e.phase];
        if (ph) { job.view.phase = ph; job.view.message = MESSAGES[ph](job.view); this.d.changed(); }
      } else if (e.kind === 'arrived') {
        this.performMove(job);
      } else if (e.kind === 'ended') {
        job.ended = true;
        if (e.result === 'cancelled' && !job.moved) {
          this.history.update(job.recordId, { status: 'cancelled', error: 'Cancelled before anything was moved.' });
          job.view.phase = 'cancelled';
          job.view.message = MESSAGES.cancelled(job.view);
        }
        this.d.changed();
      }
    }
    if (!job) return;
    // The pet went away (hidden, screen gone): stop at once, nothing touched.
    if (!job.ended && !visible(job.view.petId)) {
      this.d.engine.cancelTask(job.view.id, Date.now(), true);
    }
    // The pet is back to normal: the job is over.
    if (job.ended && !this.d.engine.taskOf(job.view.petId)) {
      this.job = null;
      this.d.sendIcon(job.view.id, null);
      this.d.changed();
    }
  }

  /** The pet is at the folder: move the file now, for real, and check it. */
  private performMove(job: Job) {
    const now = Date.now();
    const fail = (why: string) => {
      this.history.update(job.recordId, { status: 'failed', error: why, time: now });
      this.d.engine.finishTask(job.view.id, false, now);
      job.view.message = why;
      this.notify(`Could not put “${job.view.fileName}” away`, why);
    };
    try {
      const s = this.d.settings();
      const desktop = this.desktop;
      const c = checkFile(job.check.real!, desktop);
      if (!c.ok) return fail(c.reason!);
      if (c.ino !== job.check.ino || c.dev !== job.check.dev) return fail(`“${job.view.fileName}” was replaced by a different file meanwhile. Nothing was moved.`);
      const test = isTestFile(c.real!, s.testFiles);
      if (job.view.test !== test) return fail('The file is not the one that was planned. Nothing was moved.');
      if (!test && !s.realFiles) return fail('Real files were switched off meanwhile. Nothing was moved.');
      const fc = checkFolder(job.folder, desktop, c.dev);
      if (!fc.ok) return fail(fc.reason!);
      moveNoOverwrite(c.real!, job.dest);
      job.moved = true;
      this.history.update(job.recordId, { status: 'moved', time: Date.now() });
      this.d.engine.finishTask(job.view.id, true, Date.now());
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  }

  /** Stop the job, if the file has not been moved yet. */
  cancel(): { ok: boolean; message: string } {
    const job = this.job;
    if (!job) return { ok: false, message: 'Nothing to cancel.' };
    if (job.moved || job.ended) return { ok: false, message: 'Too late, the job is already finished.' };
    const ok = this.d.engine.cancelTask(job.view.id, Date.now());
    return ok ? { ok, message: 'Cancelled. Nothing was moved.' } : { ok, message: 'The file is being moved right now.' };
  }

  /** Screens were added, removed or rearranged: icon spots are no longer right. */
  displaysChanged() {
    const job = this.job;
    if (job && !job.ended && !job.moved) {
      this.d.engine.cancelTask(job.view.id, Date.now(), true);
      this.notify('Job cancelled', 'The screen layout changed. Nothing was moved.');
    }
  }

  undo(id: string) {
    const r = this.history.undo(id);
    this.d.changed();
    if (r.undo === 'failed') this.notify('Could not put it back', r.undoError ?? '');
    return r;
  }

  // ----------------------------------------------------------- settings

  async setRealFiles(on: boolean) {
    const s = this.d.settings();
    if (on && !s.realFiles) {
      const r = await this.ask({
        type: 'warning',
        message: 'Let the pet move real files on your Desktop?',
        detail: [
          'Only when you ask it to, one file at a time, and only files directly on the Desktop.',
          'Before each move you see where the file is going and can cancel.',
          'Programs, installers, scripts, shortcuts, aliases, folders, hidden and system files are never touched.',
          'Nothing is ever deleted or overwritten; every move can be undone from History.',
        ].join('\n\n'),
        buttons: ['Allow real files', 'Not now'], defaultId: 1, cancelId: 1,
      });
      if (r.response !== 0) return false;
    }
    s.realFiles = on;
    this.d.save();
    this.d.changed();
    return on;
  }

  update(patch: Partial<CleaningSettings>) {
    const s = this.d.settings();
    // Only the job's style here; real files, rules and test files have their own, checked paths.
    const allowed: Array<keyof CleaningSettings> = ['petId', 'speed', 'run', 'pickupMs', 'deliverMs', 'celebrateMs', 'celebration', 'sound'];
    for (const k of allowed) if (k in patch) (s as unknown as Record<string, unknown>)[k] = patch[k];
    this.d.save();
    this.d.changed();
  }

  async chooseRule(category: Category) {
    const f = await this.pickFolder(`Where should ${CATEGORY_LABEL[category].toLowerCase()} go?`);
    if (!f) return;
    const c = checkFolder(f, this.desktop);
    if (!c.ok) return this.tell('That folder cannot be used', c.reason!);
    this.d.settings().rules[category] = c.real!;
    this.d.save();
    this.d.changed();
  }

  async createRuleFolder(category: Category) {
    const target = path.join(this.desktop, CATEGORY_FOLDER[category]);
    if (!fs.existsSync(target)) {
      const r = await this.ask({
        type: 'question', message: `Create a folder called “${CATEGORY_FOLDER[category]}” on your Desktop?`,
        detail: `${CATEGORY_LABEL[category]} will go there.`, buttons: ['Create it', 'Cancel'], defaultId: 0, cancelId: 1,
      });
      if (r.response !== 0) return;
      fs.mkdirSync(target);
    }
    const c = checkFolder(target, this.desktop);
    if (!c.ok) return this.tell('That folder cannot be used', c.reason!);
    this.d.settings().rules[category] = c.real!;
    this.d.save();
    this.d.changed();
  }

  clearRule(category: Category) {
    delete this.d.settings().rules[category];
    this.d.save();
    this.d.changed();
  }

  // ---------------------------------------------------------- test mode

  /** Make dummy files on the Desktop and a test folder, after asking. Never replaces anything. */
  async createTestFiles(): Promise<string[]> {
    const desktop = this.desktop;
    const files: Array<[string, () => Buffer]> = [
      [`${TEST_PREFIX}Notes.txt`, () => Buffer.from('A test file made by Auralis. It is safe to move or throw away.\n')],
      [`${TEST_PREFIX}Photo.png`, () => testPng()],
      [`${TEST_PREFIX}Report.pdf`, () => testPdf()],
      [`${TEST_PREFIX}Song.mp3`, () => Buffer.alloc(0)],
      [`${TEST_PREFIX}Duplicate.txt`, () => Buffer.from('This name is already taken in the test folder, to try the duplicate question.\n')],
      [`${TEST_PREFIX}Script.sh`, () => Buffer.from('# A test script. The pet must refuse to move it.\necho hello\n')],
    ];
    const folder = path.join(desktop, TEST_FOLDER);
    const r = await this.ask({
      type: 'question', message: 'Create test files on your Desktop?',
      detail: [
        `These ${files.length} small dummy files are made on your Desktop:`,
        ...files.map(([n]) => `  • ${n}`),
        `and a folder “${TEST_FOLDER}” for them to go into (with one “${TEST_PREFIX}Duplicate.txt” already inside, to test the duplicate-name question).`,
        '',
        'In test mode the pet only moves these files. Existing files are never replaced. Delete them yourself when you are done.',
      ].join('\n'),
      buttons: ['Create test files', 'Cancel'], defaultId: 0, cancelId: 1,
    }, this.auto(true) ? 0 : undefined);
    if (r.response !== 0) return [];
    if (!fs.existsSync(folder)) fs.mkdirSync(folder);
    const made: string[] = [];
    for (const [name, body] of files) {
      const p = path.join(desktop, name);
      try { fs.writeFileSync(p, body(), { flag: 'wx' }); } catch { /* already there: keep it */ }
      if (fs.existsSync(p)) made.push(fs.realpathSync.native(p));
    }
    try { fs.writeFileSync(path.join(folder, `${TEST_PREFIX}Duplicate.txt`), 'Already here.\n', { flag: 'wx' }); } catch { /* already there */ }
    const s = this.d.settings();
    s.testFiles = [...new Set([...s.testFiles.filter((f) => !made.includes(f)), ...made])];
    s.testFolder = fs.realpathSync.native(folder);
    this.d.save();
    this.d.changed();
    return made;
  }

  // -------------------------------------------------------- integration

  integration(): CleaningState['integration'] {
    if (process.platform === 'darwin') {
      return {
        kind: 'quick-action', installed: macQuickActionInstalled(), location: macWorkflowPath(),
        detail: `Finder: right-click a file → Quick Actions → “${ACTION_NAME}”.`,
      };
    }
    if (process.platform === 'win32') {
      return {
        kind: 'context-menu', installed: this.winInstalled, location: `${WIN_KEY}`,
        detail: `Explorer: right-click a file → “${ACTION_NAME}” (on Windows 11 it is under “Show more options”).`,
      };
    }
    return { kind: 'none', installed: false, location: '', detail: 'Not available on this system.' };
  }

  async installIntegration() {
    if (process.platform === 'darwin') {
      const r = await this.ask({
        type: 'question', message: `Add “${ACTION_NAME}” to Finder?`,
        detail: [
          `Auralis will create a Quick Action at:\n${macWorkflowPath()}`,
          'It sends the file you right-clicked to Auralis (which then asks before doing anything). It does nothing when Auralis is closed.',
          'Remove it any time from Tidy up, or by moving that file to the Trash. You can also turn it off in System Settings → Keyboard → Keyboard Shortcuts → Services (or Extensions → Finder).',
        ].join('\n\n'),
        buttons: ['Add Quick Action', 'Cancel'], defaultId: 0, cancelId: 1,
      });
      if (r.response !== 0) return false;
      installMacQuickAction(this.d.socket);
    } else if (process.platform === 'win32') {
      const appPath = app.isPackaged ? null : app.getAppPath();
      const plan = winRegistryPlan(process.execPath, appPath);
      const r = await this.ask({
        type: 'question', message: `Add “${ACTION_NAME}” to the right-click menu?`,
        detail: [
          'Auralis will write these values to your own part of the Windows registry (HKEY_CURRENT_USER, no administrator rights needed):',
          ...plan.map((e) => `  ${e.key}\n    ${e.name} = ${e.value}`),
          'Remove them any time from Tidy up (it deletes exactly that key), or by deleting the key in Registry Editor.',
        ].join('\n'),
        buttons: ['Add to the menu', 'Cancel'], defaultId: 0, cancelId: 1,
      });
      if (r.response !== 0) return false;
      await installWinContextMenu(process.execPath, appPath);
      this.winInstalled = await winContextMenuInstalled();
    }
    this.d.changed();
    return true;
  }

  async removeIntegration() {
    if (process.platform === 'darwin') {
      if (macQuickActionInstalled()) await shell.trashItem(macWorkflowPath());
    } else if (process.platform === 'win32') {
      await removeWinContextMenu();
      this.winInstalled = await winContextMenuInstalled();
    }
    this.d.changed();
  }

  // -------------------------------------------------------------- state

  rules(): RuleView[] {
    const s = this.d.settings();
    return CATEGORIES.map((category) => {
      const folder = s.rules[category] ?? null;
      const c = folder ? checkFolder(folder, this.desktop) : null;
      const sug = path.join(this.desktop, CATEGORY_FOLDER[category]);
      return {
        category, label: CATEGORY_LABEL[category], folder, ok: !!c?.ok, problem: c && !c.ok ? c.reason : undefined,
        suggestion: !folder && fs.existsSync(sug) ? sug : undefined,
      };
    });
  }

  state(): CleaningState {
    const s = this.d.settings();
    return {
      platform: process.platform,
      desktop: this.desktop,
      settings: s,
      rules: this.rules(),
      task: this.job ? { ...this.job.view } : null,
      history: this.history.records.slice(0, 100),
      historyFile: this.history.file,
      integration: this.integration(),
      shortcut: CLEAN_SHORTCUT,
      testFolder: s.testFolder ?? null,
      testFiles: s.testFiles.map((p) => ({ path: p, name: path.basename(p), present: fs.existsSync(p) })),
    };
  }

  private openPage() { this.onOpenPage?.(); }
  onOpenPage?: () => void;
}

const MESSAGES: Record<TaskPhase, (v: CleanTaskView) => string> = {
  notice: (v) => `${v.petName} is putting on the work helmet`,
  toFile: (v) => `${v.petName} is going to “${v.fileName}”`,
  pickup: (v) => `${v.petName} is picking up “${v.fileName}”`,
  toFolder: (v) => `${v.petName} is carrying it to “${path.basename(v.toFolder)}”`,
  deliver: (v) => `${v.petName} is putting it into “${path.basename(v.toFolder)}”`,
  moving: () => 'Moving the file…',
  celebrate: (v) => `Done: “${v.newName}” is in “${path.basename(v.toFolder)}”`,
  failed: (v) => `“${v.fileName}” could not be moved; it is still on the Desktop`,
  cancelled: () => 'Cancelled. Nothing was moved.',
  done: () => 'Done',
};

const clampMs = (v: number, lo = 300, hi = 6000) => Math.min(hi, Math.max(lo, Number(v) || lo));

/** A 64x64 picture (a little sun over the sea) for the test files. */
function testPng(): Buffer {
  const W = 64, H = 64;
  const buf = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const sun = (x - 40) ** 2 + (y - 22) ** 2 < 100;
    const [r, g, b] = sun ? [255, 200, 80] : y > 40 ? [40, 120, 190] : [250, 170 - y, 150 + y];
    // BGRA, as nativeImage expects
    buf[i] = b; buf[i + 1] = g; buf[i + 2] = r; buf[i + 3] = 255;
  }
  return nativeImage.createFromBitmap(buf, { width: W, height: H }).toPNG();
}

/** A one-page PDF that says what it is. */
function testPdf(): Buffer {
  const text = 'Auralis test file - safe to move or delete.';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 120] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 11 Tf 20 60 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
