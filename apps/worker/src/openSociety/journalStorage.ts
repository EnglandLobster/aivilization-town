import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * On-disk layout of an open-society journal (`society-journal-storage-v1`), all under the town root:
 *
 * - `journal.jsonl`: the active segment, the only file that is appended to. A town that never
 *   rotated (every town written before this layout) consists of this file alone.
 * - `journal-segments/<first>-<last>.jsonl`: sealed segments, renamed from `journal.jsonl` once it
 *   reached the rotation size; immutable afterwards. Names carry the sequence range they hold.
 * - `journal-index.bin`: one 48-byte entry per commit (hash, request-key hash, byte position).
 *   Derived data: rewritten from the replay point on every open, verified through snapshots.
 * - `journal-snapshots/<sequence>-<sha256>.json`: verified state snapshots, named by the commit
 *   they follow and the SHA-256 of their own bytes.
 * - `resident-history.jsonl` and `resident-history-index.bin`: every experience and every version
 *   of each reminder and cognition entry, derived from the journal (see `residentHistory.ts`);
 *   snapshots name the prefix they go with.
 */
export const ACTIVE_SEGMENT = 'journal.jsonl';
export const SEGMENT_DIRECTORY = 'journal-segments';
export const SNAPSHOT_DIRECTORY = 'journal-snapshots';
export const INDEX_FILE = 'journal-index.bin';
export const INDEX_ENTRY_BYTES = 48;
/** Upper bound of one read; no reader ever holds more than this (or one record) at once. */
const CHUNK_BYTES = 8 * 1024 * 1024;

export function syncPath(path: string): void {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

const pad = (sequence: number) => String(sequence).padStart(12, '0');
const SEGMENT_NAME = /^(\d{12})-(\d{12})\.jsonl$/;
export const sealedSegmentName = (first: number, last: number) =>
  `${pad(first)}-${pad(last)}.jsonl`;

export type SealedSegment = {
  readonly path: string;
  readonly first: number;
  readonly last: number;
  readonly size: number;
};
/** Sealed segments in sequence order; their ranges must be contiguous from sequence 1. */
export function listSealedSegments(rootDir: string): SealedSegment[] {
  const dir = join(rootDir, SEGMENT_DIRECTORY);
  if (!existsSync(dir)) return [];
  const segments = readdirSync(dir)
    .map((name) => {
      const match = SEGMENT_NAME.exec(name);
      if (!match) throw new Error('invalid-journal-segment-name');
      const path = join(dir, name);
      return { path, first: Number(match[1]), last: Number(match[2]), size: statSync(path).size };
    })
    .sort((a, b) => a.first - b.first);
  let next = 1;
  for (const segment of segments) {
    if (segment.first !== next || segment.last < segment.first || segment.size === 0)
      throw new Error('journal-segment-gap');
    next = segment.last + 1;
  }
  return segments;
}

/**
 * Visits each newline-terminated, non-empty line of the open file in bytes [from, to), with its
 * starting byte, reading bounded chunks; `visit` returns true to stop early. Returns the bytes after
 * the last newline (empty when stopped).
 */
export function forEachLine(
  fd: number,
  from: number,
  to: number,
  visit: (line: Buffer, offset: number) => boolean | void,
  chunkBytes = CHUNK_BYTES,
): Buffer {
  let pending: Buffer[] = [];
  let lineStart = from;
  for (let position = from; position < to; ) {
    const chunk = Buffer.allocUnsafe(Math.min(chunkBytes, to - position));
    for (let filled = 0; filled < chunk.length; ) {
      const n = readSync(fd, chunk, filled, chunk.length - filled, position + filled);
      if (n === 0) throw new Error('journal-read-truncated');
      filled += n;
    }
    let start = 0;
    for (let newline = chunk.indexOf(10); newline !== -1; newline = chunk.indexOf(10, start)) {
      const piece = chunk.subarray(start, newline);
      const line = pending.length ? Buffer.concat([...pending, piece]) : piece;
      if (line.length && visit(line, lineStart) === true) return Buffer.alloc(0);
      pending = [];
      start = newline + 1;
      lineStart = position + start;
    }
    if (start < chunk.length) pending.push(chunk.subarray(start));
    position += chunk.length;
  }
  return Buffer.concat(pending);
}

/** First 8 bytes of SHA-256 over the request key; only narrows a lookup, never decides it. */
export function requestKeyHash(actorId: string, requestId: string): Buffer {
  return createHash('sha256')
    .update(JSON.stringify([actorId, requestId]))
    .digest()
    .subarray(0, 8);
}
export function indexEntry(hash: string, key: Buffer, offset: number): Buffer {
  const entry = Buffer.alloc(INDEX_ENTRY_BYTES);
  if (entry.write(hash, 0, 32, 'hex') !== 32) throw new Error('invalid-open-society-journal-hash');
  key.copy(entry, 32, 0, 8);
  entry.writeDoubleLE(offset, 40);
  return entry;
}

/**
 * Open addressing from 64-bit key hashes to non-zero 32-bit values, at most 70% full (12 bytes per
 * slot). A key hash only narrows a lookup: callers compare the real key on the record it names.
 */
export class KeyTable {
  private keys = new Uint32Array(2 * 1024);
  private values = new Uint32Array(1024);
  private size = 0;
  add(key: Buffer, value: number): void {
    if (++this.size * 10 > this.values.length * 7) this.rehash(this.values.length * 2);
    this.insert(key.readUInt32LE(0), key.readUInt32LE(4), value);
  }
  /** Values stored under `key`, in insertion order of their slots. */
  find(key: Buffer): number[] {
    const hi = key.readUInt32LE(0),
      lo = key.readUInt32LE(4),
      mask = this.values.length - 1;
    const found: number[] = [];
    for (let slot = lo & mask; this.values[slot] !== 0; slot = (slot + 1) & mask)
      if (this.keys[2 * slot] === hi && this.keys[2 * slot + 1] === lo)
        found.push(this.values[slot]!);
    return found;
  }
  private insert(hi: number, lo: number, value: number): void {
    const mask = this.values.length - 1;
    let slot = lo & mask;
    while (this.values[slot] !== 0) slot = (slot + 1) & mask;
    this.keys[2 * slot] = hi;
    this.keys[2 * slot + 1] = lo;
    this.values[slot] = value;
  }
  private rehash(capacity: number): void {
    const keys = this.keys,
      values = this.values;
    this.keys = new Uint32Array(2 * capacity);
    this.values = new Uint32Array(capacity);
    for (let slot = 0; slot < values.length; slot++)
      if (values[slot] !== 0) this.insert(keys[2 * slot]!, keys[2 * slot + 1]!, values[slot]!);
  }
}

/**
 * What stays in memory per commit: its hash (32 bytes), its byte position across all segments
 * (8 bytes), and a slot in a `KeyTable` from the 64-bit request-key hash to the sequence (about
 * 17–34 bytes per commit). Results are not kept; a lookup reads the candidate commit back from
 * disk and compares the real key.
 */
export class CommitIndex {
  length = 0;
  private hashes = new Uint8Array(32 * 1024);
  private offsets = new Float64Array(1024);
  private readonly requests = new KeyTable();
  push(entry: Buffer): void {
    const index = this.length;
    if (index === this.offsets.length) {
      const hashes = new Uint8Array(this.hashes.length * 2);
      hashes.set(this.hashes);
      this.hashes = hashes;
      const offsets = new Float64Array(this.offsets.length * 2);
      offsets.set(this.offsets);
      this.offsets = offsets;
    }
    this.hashes.set(entry.subarray(0, 32), index * 32);
    this.offsets[index] = entry.readDoubleLE(40);
    this.length = index + 1;
    this.requests.add(entry.subarray(32, 40), this.length);
  }
  /** Hex hash of commit `sequence` (1-based, within range). */
  hashAt(sequence: number): string {
    return Buffer.from(this.hashes.buffer, (sequence - 1) * 32, 32).toString('hex');
  }
  /** Byte position of commit `sequence` across all segments (1-based, within range). */
  offsetAt(sequence: number): number {
    return this.offsets[sequence - 1]!;
  }
  /** Sequences whose request-key hash equals `key`, in insertion order of their slots. */
  requestCandidates(key: Buffer): number[] {
    return this.requests.find(key);
  }
}

const SNAPSHOT_NAME = /^(\d{12})-([0-9a-f]{64})\.json$/;
export type SnapshotFile = {
  readonly path: string;
  readonly sequence: number;
  readonly sha256: string;
};
/** Snapshot files by name, newest first. Leftover temporary files of an interrupted write are removed. */
export function listSnapshots(rootDir: string): SnapshotFile[] {
  const dir = join(rootDir, SNAPSHOT_DIRECTORY);
  if (!existsSync(dir)) return [];
  const files: SnapshotFile[] = [];
  for (const name of readdirSync(dir)) {
    const match = SNAPSHOT_NAME.exec(name);
    if (match) files.push({ path: join(dir, name), sequence: Number(match[1]), sha256: match[2]! });
    else if (name.startsWith('.tmp-')) rmSync(join(dir, name), { force: true });
  }
  return files.sort((a, b) => b.sequence - a.sequence);
}
/** The parsed snapshot if its bytes match the digest in its name; undefined otherwise. */
export function readSnapshotFile(file: SnapshotFile): unknown {
  let bytes: Buffer;
  try {
    bytes = readFileSync(file.path);
  } catch {
    return undefined;
  }
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) return undefined;
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}
/**
 * Plain JSON in the state's own key order, so keyed tables iterate in the same insertion order after
 * a restore as after a replay. (Field order inside records already differs between a live state and
 * a replayed one, whose events come from sorted-key JSON; equality is judged by `digest`.) Refuses
 * values JSON would silently change: undefined, non-finite numbers, class instances.
 */
export function snapshotJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (
      entry === undefined ||
      typeof entry === 'function' ||
      typeof entry === 'symbol' ||
      (typeof entry === 'number' && !Number.isFinite(entry))
    )
      throw new Error('snapshot-value-not-json');
    if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
      const prototype = Object.getPrototypeOf(entry) as unknown;
      if (prototype !== Object.prototype && prototype !== null)
        throw new Error('snapshot-value-not-json');
    }
    return entry;
  });
}
/** Atomic and durable: temporary file, fsync, rename, fsync directory. Keeps the newest `keep`. */
export function writeSnapshotFile(
  rootDir: string,
  sequence: number,
  bytes: Buffer,
  keep: number,
): void {
  const dir = join(rootDir, SNAPSHOT_DIRECTORY);
  if (!existsSync(dir)) {
    mkdirSync(dir, { mode: 0o700 });
    syncPath(rootDir);
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const temporary = join(dir, `.tmp-${randomUUID()}`);
  try {
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      for (let offset = 0; offset < bytes.length; )
        offset += writeSync(fd, bytes, offset, bytes.length - offset);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, join(dir, `${pad(sequence)}-${sha256}.json`));
    syncPath(dir);
  } finally {
    rmSync(temporary, { force: true });
  }
  for (const old of listSnapshots(rootDir).slice(keep)) rmSync(old.path, { force: true });
}
