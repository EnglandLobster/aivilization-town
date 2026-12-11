/**
 * `counterfactual-lab-v1`, the fork: a control arm and a treatment arm that are the same world up to
 * one committed boundary. The source town must be stopped (no live writer); the fork copies every
 * file byte for byte (journal, snapshots, credentials, conversations), checks the copy against the
 * source and the source against itself before and after, and records where it came from in
 * `fork.json`. The source is only read: its SHA-256 listing is the same after the fork.
 *
 * The boundary is the source's last commit. Forking at an earlier revision would mean cutting a
 * journal, its snapshots and every resident's conversation consistently; it is not offered.
 */
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { forEachCommittedRecord } from '@aivilization/worker';

export const FORK_RECORD_VERSION = 'counterfactual-lab-v1';
const LOCK = 'writer.lock';

/** Every file under a directory with its SHA-256, sorted by path; the lock file is not town data. */
export function townFileDigests(root: string): readonly (readonly [string, string])[] {
  const files: [string, string][] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && !(directory === root && entry.name === LOCK))
        files.push([
          relative(root, path),
          createHash('sha256').update(readFileSync(path)).digest('hex'),
        ]);
    }
  };
  walk(root);
  return files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** One digest for a listing (file names and contents). */
export const listingDigest = (listing: readonly (readonly [string, string])[]) =>
  createHash('sha256').update(JSON.stringify(listing)).digest('hex');

function assertStopped(root: string): void {
  const path = join(root, LOCK);
  if (!existsSync(path)) return;
  let pid: unknown;
  try {
    pid = (JSON.parse(readFileSync(path, 'utf8')) as { pid?: unknown }).pid;
  } catch {
    throw new Error('fork-source-lock-unreadable');
  }
  if (typeof pid !== 'number') throw new Error('fork-source-lock-unreadable');
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return;
    throw error;
  }
  throw new Error('fork-source-town-is-running');
}

export type ForkRecord = {
  readonly version: typeof FORK_RECORD_VERSION;
  readonly source: string;
  readonly sourceDigest: string;
  readonly files: number;
  readonly revision: number;
  readonly headHash: string;
  readonly simulationTime: number;
};

/** Fork `source` into the new directory `target`; returns the record written to `fork.json`. */
export function forkTown(sourceRoot: string, targetRoot: string): ForkRecord {
  const source = resolve(sourceRoot);
  const target = resolve(targetRoot);
  if (!existsSync(join(source, 'manifest.json'))) throw new Error('fork-source-is-not-a-town');
  if (existsSync(target) && readdirSync(target).length > 0)
    throw new Error('fork-target-not-empty');
  if (target === source || target.startsWith(`${source}/`))
    throw new Error('fork-target-inside-source');
  assertStopped(source);
  const before = townFileDigests(source);
  let revision = 0;
  let headHash = '';
  let simulationTime = 0;
  forEachCommittedRecord(source, (commit) => {
    revision = commit.sequence;
    headHash = commit.hash;
    simulationTime = commit.result.simulationTime;
  });
  mkdirSync(target, { recursive: true, mode: statSync(source).mode & 0o777 });
  cpSync(source, target, {
    recursive: true,
    preserveTimestamps: true,
    filter: (path) => resolve(path) !== join(source, LOCK),
  });
  const after = townFileDigests(source);
  const copy = townFileDigests(target);
  if (listingDigest(after) !== listingDigest(before)) throw new Error('fork-source-changed');
  if (listingDigest(copy) !== listingDigest(before)) throw new Error('fork-copy-differs');
  const record: ForkRecord = {
    version: FORK_RECORD_VERSION,
    source,
    sourceDigest: listingDigest(before),
    files: before.length,
    revision,
    headHash,
    simulationTime,
  };
  writeFileSync(join(target, 'fork.json'), `${JSON.stringify(record, null, 2)}\n`, {
    mode: 0o600,
  });
  return record;
}
