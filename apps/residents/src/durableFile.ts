import { randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  linkSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

/**
 * Local file writes of the resident driver's own records (conversations, traces). Neither kind is
 * domain state: a lost or torn file costs a resident their working memory or the research a
 * trace, never a fact of the town. A reader never sees half a file.
 */

const fsyncPath = (path: string) => {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};

/** A temporary file next to `path` holding `text`, flushed to disk. */
function writeTemporary(path: string, text: string, mode: number): string {
  const temporary = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(temporary, text, { flag: 'wx', mode });
  try {
    fsyncPath(temporary);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  return temporary;
}

/**
 * Replaces `path` whole: written to a temporary file, flushed, renamed over it, and the directory
 * flushed, so a crash or power loss leaves the old file or the new one, never a torn one.
 */
export function replaceFileDurably(path: string, text: string, mode = 0o600) {
  const temporary = writeTemporary(path, text, mode);
  try {
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  fsyncPath(dirname(path));
}

/**
 * Creates `path` with `text` unless it exists: false when another writer created it first. The
 * file appears complete or not at all (written aside, then hard-linked into place, which fails if
 * the name is taken), so concurrent writers of the same file never interleave.
 */
export function createFileOnce(path: string, text: string, mode = 0o600): boolean {
  const temporary = writeTemporary(path, text, mode);
  try {
    linkSync(temporary, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * System error codes that mean the machine's own storage or limits failed (a full or read-only
 * disk, an I/O error, a permission or descriptor limit): a local fault no retry against the
 * provider can mend, which must stop the runner rather than be counted as a provider failure.
 */
const LOCAL_FAULT_CODES = new Set([
  'ENOSPC',
  'EDQUOT',
  'EIO',
  'EROFS',
  'EACCES',
  'EPERM',
  'EMFILE',
  'ENFILE',
]);
export function isLocalFault(error: unknown): error is NodeJS.ErrnoException {
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  return typeof code === 'string' && LOCAL_FAULT_CODES.has(code);
}
