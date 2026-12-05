// Moving one file without ever overwriting or losing anything.
//
// The move is a hard link to the new name (which fails if anything already
// has that name, so nothing can be overwritten even in a race), a check
// that the new name is the very same file, then removing the old name. The
// file's data is never copied and never deleted: it only gets a new name.
// File systems without hard links (FAT, exFAT, some network drives) fall
// back to a rename after checking the name is free; on Windows that check
// is required because a plain rename would replace an existing file.
// Moves between drives are refused (they would mean copy-then-delete).
import fs from 'node:fs';
import path from 'node:path';

export class MoveError extends Error {
  constructor(message: string, public code: string) { super(message); }
}

function explain(e: NodeJS.ErrnoException, name: string): MoveError {
  switch (e.code) {
    case 'EEXIST': return new MoveError(`A file called “${name}” is already there. Nothing was overwritten.`, 'EEXIST');
    case 'EXDEV': return new MoveError('The folder is on another drive. Nothing was moved.', 'EXDEV');
    case 'EBUSY': return new MoveError(`“${name}” is open or locked by another app. Close it and try again.`, 'EBUSY');
    case 'EACCES':
    case 'EPERM': return new MoveError(`Auralis is not allowed to move “${name}” there (it may be open, locked or protected).`, e.code);
    case 'ENOENT': return new MoveError(`“${name}” or the folder is not there any more.`, 'ENOENT');
    default: return new MoveError(`Could not move “${name}”: ${e.message}`, e.code ?? 'EUNKNOWN');
  }
}

/**
 * Move `src` to `dest` (a full path). Throws MoveError and leaves the file
 * where it was if anything is not right. Returns after checking that the
 * file is at `dest` and no longer at `src`.
 */
export function moveNoOverwrite(src: string, dest: string): void {
  const name = path.basename(src);
  let before: fs.Stats;
  try { before = fs.lstatSync(src); } catch (e) { throw explain(e as NodeJS.ErrnoException, name); }
  if (!before.isFile()) throw new MoveError(`“${name}” is not an ordinary file.`, 'ENOTFILE');
  if (fs.existsSync(dest)) throw new MoveError(`A file called “${path.basename(dest)}” is already there. Nothing was overwritten.`, 'EEXIST');
  let linked = false;
  try {
    fs.linkSync(src, dest);
    linked = true;
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === 'EEXIST' || err.code === 'EXDEV' || err.code === 'ENOENT' || err.code === 'EBUSY') throw explain(err, name);
    // No hard links here: rename, after making sure the name is still free.
    if (fs.existsSync(dest)) throw new MoveError(`A file called “${path.basename(dest)}” is already there. Nothing was overwritten.`, 'EEXIST');
    try { fs.renameSync(src, dest); } catch (e2) { throw explain(e2 as NodeJS.ErrnoException, name); }
  }
  if (linked) {
    const after = fs.lstatSync(dest);
    if (after.ino !== before.ino || after.dev !== before.dev || after.size !== before.size) {
      // Not the same file (should not happen): take the new name away again, the file stays where it was.
      try { fs.unlinkSync(dest); } catch { /* the original is untouched either way */ }
      throw new MoveError('The move could not be checked, so it was undone. The file is where it was.', 'EVERIFY');
    }
    try {
      fs.unlinkSync(src); // removes the old name only; the data stays under the new name
    } catch (e) {
      try { fs.unlinkSync(dest); } catch { /* original name still there */ }
      throw explain(e as NodeJS.ErrnoException, name);
    }
  }
  verifyMoved(src, dest, before.size);
}

function verifyMoved(src: string, dest: string, size: number) {
  let st: fs.Stats;
  try { st = fs.lstatSync(dest); } catch { throw new MoveError('After the move the file could not be found in the folder.', 'EVERIFY'); }
  if (st.size !== size) throw new MoveError('After the move the file has a different size.', 'EVERIFY');
  if (fs.existsSync(src)) throw new MoveError('The file is still in its old place as well.', 'EVERIFY');
}
