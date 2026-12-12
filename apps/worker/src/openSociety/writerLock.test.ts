/**
 * The W5 civ soak left `writer.lock` behind after SIGINT and later starts were refused. A lock whose
 * process is gone is reclaimed; a live holder (or one that cannot be signalled) is still refused.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { acquireWriterLock, ownWriterLock, readWriterLock } from './writerLock';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.reverse()) f();
  cleanup.length = 0;
});
function lockPath(lock: object) {
  const root = mkdtempSync(join(tmpdir(), 'writer-lock-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'writer.lock');
  writeFileSync(path, JSON.stringify(lock));
  return path;
}
/** A pid that existed and has exited (and been reaped). */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
function liveChild() {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  cleanup.push(() => child.kill('SIGKILL'));
  return child.pid!;
}

test('a dead writer’s lock is reclaimed and the new lock names this process', () => {
  const path = lockPath({ pid: deadPid() });
  acquireWriterLock(path);
  expect(readWriterLock(path)).toEqual(ownWriterLock());
  expect(existsSync(`${path}.recovery`)).toBe(false);
});

test('a live writer, or one this process may not signal, is still refused', () => {
  const live = lockPath({ pid: liveChild() });
  const before = readFileSync(live, 'utf8');
  expect(() => acquireWriterLock(live)).toThrow('open-society-writer-already-running');
  expect(readFileSync(live, 'utf8')).toBe(before);
  expect(existsSync(`${live}.recovery`)).toBe(false);
  const self = lockPath(ownWriterLock());
  expect(() => acquireWriterLock(self)).toThrow('open-society-writer-already-running');
  // pid 1 belongs to another user here (EPERM) or is this sandbox's init: alive either way.
  expect(() => acquireWriterLock(lockPath({ pid: 1 }))).toThrow(
    'open-society-writer-already-running',
  );
  expect(() => acquireWriterLock(lockPath({ pid: 'x' }))).toThrow('invalid-writer-lock');
});

test.runIf(existsSync('/proc/self/stat'))('a pid now naming another process is reclaimed', () => {
  const pid = liveChild();
  const startTime = readWriterLock(lockPath(ownWriterLock())).startTime!;
  const path = lockPath({ pid, startTime: startTime - 1 });
  acquireWriterLock(path);
  expect(readWriterLock(path).pid).toBe(process.pid);
});
