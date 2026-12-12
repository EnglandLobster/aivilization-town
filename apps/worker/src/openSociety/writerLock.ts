import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

/**
 * The single-writer lock of a town directory: `writer.lock` holds the writer's pid and, where
 * `/proc` exists, the kernel start time of that process. A lock whose process is gone is reclaimed:
 * the pid does not exist (`ESRCH`), it has exited and awaits reaping (a zombie, which `kill(pid, 0)`
 * still reports as present), or the pid now names another process (its start time differs). A live
 * holder, one that may not be signalled (`EPERM`) or one that cannot be told apart from the recorded
 * process is refused, so two writers never share a town.
 */
export type WriterLock = { readonly pid: number; readonly startTime?: number };

/** The process's `/proc/<pid>/stat` state letter and start time, or undefined without `/proc`. */
function procStat(pid: number): { readonly state: string; readonly startTime: number } | undefined {
  let text: string;
  try {
    text = readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch {
    return undefined;
  }
  // `pid (comm) state ppid ...`: comm may hold spaces and parentheses, so read after the last `)`.
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
  const startTime = Number(fields[19]);
  return fields[0] && Number.isSafeInteger(startTime) ? { state: fields[0], startTime } : undefined;
}

/** This process's lock record. */
export function ownWriterLock(): WriterLock {
  const startTime = procStat(process.pid)?.startTime;
  return startTime === undefined ? { pid: process.pid } : { pid: process.pid, startTime };
}

/** A lock file's record; throws `invalid-writer-lock` on anything else. */
export function readWriterLock(path: string): WriterLock {
  const lock: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    lock === null ||
    typeof lock !== 'object' ||
    !('pid' in lock) ||
    typeof lock.pid !== 'number' ||
    !Number.isSafeInteger(lock.pid) ||
    lock.pid < 1 ||
    ('startTime' in lock &&
      (typeof lock.startTime !== 'number' || !Number.isSafeInteger(lock.startTime)))
  )
    throw new Error('invalid-writer-lock');
  return lock as WriterLock;
}

/** False only when the lock's process is certainly gone. */
export function writerLockHolderAlive(lock: WriterLock): boolean {
  try {
    process.kill(lock.pid, 0);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return false;
    return true;
  }
  const stat = procStat(lock.pid);
  if (stat === undefined) return true;
  if (stat.state === 'Z' || stat.state === 'X') return false;
  return lock.startTime === undefined || lock.startTime === stat.startTime;
}

export function acquireWriterLock(path: string): void {
  const ownLock = () =>
    writeFileSync(path, JSON.stringify(ownWriterLock()), { flag: 'wx', mode: 0o600 });
  if (!existsSync(path)) {
    ownLock();
    return;
  }
  // Serialize recovery so two starters cannot unlink each other's replacement lock.
  const recoveryPath = `${path}.recovery`;
  writeFileSync(recoveryPath, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 });
  try {
    if (existsSync(path)) {
      if (writerLockHolderAlive(readWriterLock(path)))
        throw new Error('open-society-writer-already-running');
      rmSync(path);
    }
    ownLock();
  } finally {
    rmSync(recoveryPath);
  }
}
