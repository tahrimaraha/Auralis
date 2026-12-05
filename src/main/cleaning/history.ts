// Every move the pet makes is written down before it happens and updated
// after, so it can be undone, and so a crash in the middle is noticed on the
// next start. Kept as JSON in the app's data folder.
import fs from 'node:fs';
import path from 'node:path';
import type { MoveRecord } from '../../shared/cleaning';
import { moveNoOverwrite, MoveError } from './mover';

export class MoveHistory {
  records: MoveRecord[] = [];

  constructor(readonly file: string) {
    try { this.records = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { this.records = []; }
    if (!Array.isArray(this.records)) this.records = [];
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.records, null, 2));
    fs.renameSync(this.file + '.tmp', this.file);
  }

  add(r: MoveRecord) { this.records.unshift(r); this.records = this.records.slice(0, 500); this.save(); }

  update(id: string, patch: Partial<MoveRecord>) {
    const r = this.records.find((x) => x.id === id);
    if (r) { Object.assign(r, patch); this.save(); }
    return r;
  }

  /**
   * After a crash: a move marked "started" either happened (the file is in
   * the folder and gone from the Desktop) or it did not. Nothing is moved
   * here; the record just says what is true.
   */
  recover() {
    let changed = false;
    for (const r of this.records) {
      if (r.status !== 'started') continue;
      const atDest = fs.existsSync(r.destination);
      const atSrc = fs.existsSync(r.original);
      r.status = atDest && !atSrc ? 'moved' : 'interrupted';
      r.error = r.status === 'moved' ? 'Auralis closed during the move; the file had been moved.' : 'Auralis closed before the file was moved; it was left where it was.';
      changed = true;
    }
    if (changed) this.save();
  }

  /** Put a moved file back where it came from. Never overwrites; on failure the record keeps its history. */
  undo(id: string): MoveRecord {
    const r = this.records.find((x) => x.id === id);
    if (!r) throw new Error('That move is not in the history.');
    if (r.status !== 'moved') throw new Error('Only completed moves can be undone.');
    if (r.undo === 'done') throw new Error('That move was already undone.');
    try {
      if (!fs.existsSync(r.destination)) throw new MoveError(`“${r.newName}” is no longer in ${path.dirname(r.destination)}.`, 'ENOENT');
      if (!fs.existsSync(path.dirname(r.original))) throw new MoveError('The original folder is gone.', 'ENOENT');
      if (fs.existsSync(r.original)) throw new MoveError(`A file called “${r.originalName}” is already back on the Desktop. Nothing was overwritten.`, 'EEXIST');
      moveNoOverwrite(r.destination, r.original);
      Object.assign(r, { undo: 'done', undoTime: Date.now(), undoError: undefined });
    } catch (e) {
      Object.assign(r, { undo: 'failed', undoTime: Date.now(), undoError: e instanceof Error ? e.message : String(e) });
    }
    this.save();
    return r;
  }
}
