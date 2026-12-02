import { createHash, type Hash } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  openSync,
  readSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { KeyTable, syncPath } from './journalStorage';
import { stableJson } from './jsonCommitments';
import type { CognitiveEntry, CognitiveEvent } from '@aivilization/memory';
import type { ResidentExperience, ResidentReminder } from './types';

/**
 * `resident-history-store-v1`: what residents can recall, kept on disk instead of in the state, so
 * that a commit, a snapshot and the heap cost what is live rather than everything that happened.
 *
 * Three streams: `experience` (every experience; immutable, IDs unique per owner), `reminder`
 * (every version of every reminder) and `cognition` (every version of every personal cognition
 * entry, by key). Two files under the town root:
 *
 * - `resident-history.jsonl`: one `stableJson` record per line, in the order the journal produced
 *   them: the manifest's historical records, then each commit's experiences, reminders and
 *   cognition entries.
 * - `resident-history-index.bin`: one 32-byte entry per line: hash of (stream, owner, ID) (8),
 *   hash of the line (8), byte position (8), line length (4), owner ordinal (3), stream (1).
 *
 * Both are derived from the journal and never the only copy of anything. A snapshot names the
 * prefix it was taken after (`HistoryCheckpoint`). Opening checks that prefix (the index by its
 * SHA-256, the content by its length and last line), cuts both files back to it and appends what
 * the replayed commits produce; a prefix that does not check out is rebuilt from the journal.
 * Every line read back is checked against its entry, and a mismatch rebuilds the store before the
 * read is answered. `verify-journal` compares every byte with a replay from genesis.
 *
 * Memory holds about 45 bytes per line (position, length, line hash, stream, a key slot and a
 * place in the owner's list), never the records.
 */
export const HISTORY_FILE = 'resident-history.jsonl';
export const HISTORY_INDEX_FILE = 'resident-history-index.bin';
const HISTORY_VERSION = 'resident-history-store-v1';
const ENTRY_BYTES = 32;
const STREAMS = ['experience', 'reminder', 'cognition'] as const;
export type HistoryStream = (typeof STREAMS)[number];
type StreamRecord = {
  readonly experience: ResidentExperience;
  readonly reminder: ResidentReminder;
  readonly cognition: CognitiveEntry;
};
type HistoryRecord = StreamRecord[HistoryStream];
/** Experiences and reminders are keyed by `id`, cognition entries by their own `key`. */
const recordId = (record: HistoryRecord) => ('key' in record ? record.key : record.id);
/** Lines for one commit or genesis, in store order. */
export type HistoryLines = readonly (readonly [HistoryStream, HistoryRecord])[];
/** The store prefix a snapshot was taken after. */
export type HistoryCheckpoint = {
  readonly version: typeof HISTORY_VERSION;
  readonly count: number;
  readonly bytes: number;
  /** SHA-256 of the first `count` index entries. */
  readonly indexSha256: string;
  /** Owner IDs by ordinal, in order of first appearance. */
  readonly owners: readonly string[];
};

/** A line or entry that does not match: the store is damaged and must be rebuilt. */
class HistoryDamage extends Error {}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest();
const keyHash = (stream: HistoryStream, ownerId: string, id: string) =>
  sha256(JSON.stringify([stream, ownerId, id])).subarray(0, 8);
function encode(
  stream: HistoryStream,
  record: HistoryRecord,
  offset: number,
  owner: number,
): { line: Buffer; entry: Buffer } {
  const line = Buffer.from(`${stableJson(record)}\n`);
  const entry = Buffer.alloc(ENTRY_BYTES);
  keyHash(stream, record.ownerId, recordId(record)).copy(entry, 0);
  sha256(line).copy(entry, 8, 0, 8);
  entry.writeDoubleLE(offset, 16);
  entry.writeUInt32LE(line.length, 24);
  entry.writeUIntLE(owner, 28, 3);
  entry.writeUInt8(STREAMS.indexOf(stream), 31);
  return { line, entry };
}
function readFully(fd: number, buffer: Buffer, position: number): boolean {
  for (let filled = 0; filled < buffer.length; ) {
    const n = readSync(fd, buffer, filled, buffer.length - filled, position + filled);
    if (n === 0) return false;
    filled += n;
  }
  return true;
}
function validCheckpoint(value: unknown): value is HistoryCheckpoint {
  if (value === null || typeof value !== 'object') return false;
  const c = value as Partial<HistoryCheckpoint>;
  return (
    c.version === HISTORY_VERSION &&
    Number.isSafeInteger(c.count) &&
    c.count! >= 0 &&
    Number.isSafeInteger(c.bytes) &&
    c.bytes! >= 0 &&
    typeof c.indexSha256 === 'string' &&
    Array.isArray(c.owners) &&
    c.owners.every((owner) => typeof owner === 'string') &&
    new Set(c.owners).size === c.owners.length
  );
}

class Uint32List {
  length = 0;
  items = new Uint32Array(16);
  push(value: number): void {
    if (this.length === this.items.length) {
      const grown = new Uint32Array(this.items.length * 2);
      grown.set(this.items);
      this.items = grown;
    }
    this.items[this.length++] = value;
  }
}

export class ResidentHistory {
  /** Lines in the store, written or pending. */
  private count = 0;
  private bytes = 0;
  private offsets = new Float64Array(1024);
  private lengths = new Uint32Array(1024);
  private lineHashes = new Uint8Array(8 * 1024);
  private streams = new Uint8Array(1024);
  private keys = new KeyTable();
  private owners: string[] = [];
  private ownerOrdinals = new Map<string, number>();
  private ownerLines: Uint32List[] = [];
  private indexHash: Hash = createHash('sha256');
  private pendingLines: Buffer[] = [];
  private pendingEntries: Buffer[] = [];
  private pendingBytes = 0;
  /** Lines and bytes already in the files. */
  private writtenCount = 0;
  private writtenBytes = 0;
  private contentFd: number | undefined;
  private indexFd: number | undefined;
  /** Re-derives the store from the journal; set by the journal that owns this store. */
  rebuild: (() => void) | undefined;
  constructor(private readonly rootDir: string) {}

  /** Number of lines; the next line's ordinal. */
  get length(): number {
    return this.count;
  }
  /** Empties the store and both files (which are created by the first line written). */
  reset(): void {
    this.clear();
    this.cut();
  }
  /**
   * Adopts the prefix a snapshot names when both files still hold it, and cuts them back to it.
   * Returns false (leaving the store empty) when they do not; the caller then rebuilds.
   */
  restore(checkpoint: unknown): boolean {
    this.clear();
    if (!validCheckpoint(checkpoint)) return false;
    if (checkpoint.count === 0) {
      if (checkpoint.bytes !== 0 || checkpoint.owners.length) return false;
      this.cut();
      return true;
    }
    const contentPath = join(this.rootDir, HISTORY_FILE);
    const indexPath = join(this.rootDir, HISTORY_INDEX_FILE);
    if (!existsSync(contentPath) || !existsSync(indexPath)) return false;
    if (
      fstatSync(this.content()).size < checkpoint.bytes ||
      fstatSync(this.index()).size < checkpoint.count * ENTRY_BYTES
    )
      return false;
    this.owners = [...checkpoint.owners];
    this.owners.forEach((owner, ordinal) => {
      this.ownerOrdinals.set(owner, ordinal);
      this.ownerLines.push(new Uint32List());
    });
    const total = checkpoint.count * ENTRY_BYTES;
    const chunk = Buffer.allocUnsafe(ENTRY_BYTES * 65536);
    for (let position = 0; position < total; ) {
      const length = Math.min(chunk.length, total - position);
      const piece = chunk.subarray(0, length);
      if (!readFully(this.index(), piece, position)) return this.abandon();
      for (let at = 0; at < length; at += ENTRY_BYTES) {
        const entry = piece.subarray(at, at + ENTRY_BYTES);
        const owner = entry.readUIntLE(28, 3);
        const stream = entry.readUInt8(31);
        const lineLength = entry.readUInt32LE(24);
        if (
          entry.readDoubleLE(16) !== this.bytes ||
          lineLength === 0 ||
          owner >= this.owners.length ||
          stream >= STREAMS.length
        )
          return this.abandon();
        this.remember(entry, owner);
      }
      position += length;
    }
    if (
      this.bytes !== checkpoint.bytes ||
      this.indexHash.copy().digest('hex') !== checkpoint.indexSha256
    )
      return this.abandon();
    this.writtenCount = this.count;
    this.writtenBytes = this.bytes;
    // A cheap check that the content is the one indexed; every other line is checked when read.
    if (this.count > 0) {
      try {
        this.line(this.count - 1);
      } catch (error) {
        if (error instanceof HistoryDamage) return this.abandon();
        throw error;
      }
    }
    this.cut();
    return true;
  }
  /** Appends lines in memory; `flush` writes them. Never fails part-way for valid records. */
  append(lines: HistoryLines): void {
    for (const [stream, record] of lines) {
      let owner = this.ownerOrdinals.get(record.ownerId);
      if (owner === undefined) {
        owner = this.owners.length;
        if (owner >= 2 ** 24) throw new Error('resident-history-owner-limit');
        this.owners.push(record.ownerId);
        this.ownerOrdinals.set(record.ownerId, owner);
        this.ownerLines.push(new Uint32List());
      }
      const { line, entry } = encode(stream, record, this.bytes, owner);
      this.remember(entry, owner);
      this.pendingLines.push(line);
      this.pendingEntries.push(entry);
      this.pendingBytes += line.length;
    }
    if (this.pendingBytes >= 8 * 1024 * 1024) this.flush();
  }
  /** Writes pending lines and entries at their positions (not durably; see `sync`). */
  flush(): void {
    if (!this.pendingLines.length) return;
    const lines = Buffer.concat(this.pendingLines);
    const entries = Buffer.concat(this.pendingEntries);
    const content = this.content();
    for (let written = 0; written < lines.length; )
      written += writeSync(
        content,
        lines,
        written,
        lines.length - written,
        this.writtenBytes + written,
      );
    const index = this.index();
    const at = this.writtenCount * ENTRY_BYTES;
    for (let written = 0; written < entries.length; )
      written += writeSync(index, entries, written, entries.length - written, at + written);
    this.writtenBytes += lines.length;
    this.writtenCount += this.pendingEntries.length;
    this.pendingLines = [];
    this.pendingEntries = [];
    this.pendingBytes = 0;
  }
  /** Flushes and makes both files durable; a snapshot naming this prefix must come after. */
  sync(): void {
    this.flush();
    if (this.writtenCount === 0) return;
    fsyncSync(this.content());
    fsyncSync(this.index());
  }
  checkpoint(): HistoryCheckpoint {
    return {
      version: HISTORY_VERSION,
      count: this.count,
      bytes: this.bytes,
      indexSha256: this.indexHash.copy().digest('hex'),
      owners: [...this.owners],
    };
  }
  close(): void {
    for (const fd of [this.contentFd, this.indexFd]) if (fd !== undefined) closeSync(fd);
    this.contentFd = this.indexFd = undefined;
  }

  /** Whether the owner has a record with this ID in the stream. */
  has(stream: HistoryStream, ownerId: string, id: string): boolean {
    return this.repaired(() => this.newestMatch(stream, ownerId, id) !== undefined);
  }
  /** The newest version of the owner's record with this ID. */
  latest<S extends HistoryStream>(
    stream: S,
    ownerId: string,
    id: string,
  ): StreamRecord[S] | undefined {
    return this.repaired(
      () => this.newestMatch(stream, ownerId, id) as StreamRecord[S] | undefined,
    );
  }
  /** Every line of the owner's stream, oldest first. */
  records<S extends HistoryStream>(stream: S, ownerId: string): StreamRecord[S][] {
    return this.repaired(() => {
      const owner = this.ownerOrdinals.get(ownerId);
      if (owner === undefined) return [];
      const code = STREAMS.indexOf(stream);
      const list = this.ownerLines[owner]!;
      const lines: number[] = [];
      for (let at = 0; at < list.length; at++)
        if (this.streams[list.items[at]!] === code) lines.push(list.items[at]!);
      return this.readLines(lines).map(
        (line) => JSON.parse(line.toString('utf8')) as StreamRecord[S],
      );
    });
  }
  /**
   * The owner's records of one stream among at most `max` of their lines (any stream) before
   * position `before` (default: after the newest), newest first, with the position to continue
   * from (`null` once their first line was visited). Reads only those lines, so a call costs the
   * same however long the owner has lived.
   */
  newest<S extends HistoryStream>(
    stream: S,
    ownerId: string,
    before: number | undefined,
    max: number,
  ): { records: { position: number; record: StreamRecord[S] }[]; next: number | null } {
    return this.repaired(() => {
      const owner = this.ownerOrdinals.get(ownerId);
      if (owner === undefined) return { records: [], next: null };
      const list = this.ownerLines[owner]!;
      const code = STREAMS.indexOf(stream);
      const from = Math.min(before ?? list.length, list.length);
      const to = Math.max(0, from - max);
      const positions: number[] = [];
      for (let at = from - 1; at >= to; at--)
        if (this.streams[list.items[at]!] === code) positions.push(at);
      positions.reverse();
      const lines = this.readLines(positions.map((at) => list.items[at]!));
      return {
        records: positions
          .map((position, i) => ({
            position,
            record: JSON.parse(lines[i]!.toString('utf8')) as StreamRecord[S],
          }))
          .reverse(),
        next: to > 0 ? to : null,
      };
    });
  }
  /** Refuses experiences whose IDs their owner already has, or that repeat within the batch. */
  assertNewExperiences(experiences: readonly ResidentExperience[]): void {
    const batch = new Set<string>();
    for (const { ownerId, id } of experiences) {
      const key = JSON.stringify([ownerId, id]);
      if (batch.has(key) || this.has('experience', ownerId, id))
        throw new Error('duplicate-experience-id');
      batch.add(key);
    }
  }
  /**
   * Compares line `ordinal` and its index entry, byte for byte, with what they must be; returns
   * the expected entry. Used by `HistoryVerification`.
   */
  verifyLine(
    ordinal: number,
    stream: HistoryStream,
    record: HistoryRecord,
    offset: number,
    owner: number,
  ): Buffer {
    this.flush();
    const expected = encode(stream, record, offset, owner);
    const entry = Buffer.alloc(ENTRY_BYTES);
    const line = Buffer.alloc(expected.line.length);
    if (
      ordinal >= this.writtenCount ||
      !readFully(this.index(), entry, ordinal * ENTRY_BYTES) ||
      !entry.equals(expected.entry) ||
      !readFully(this.content(), line, offset) ||
      !line.equals(expected.line)
    )
      throw new Error('resident-history-mismatch');
    return expected.entry;
  }

  private repaired<T>(read: () => T): T {
    try {
      return read();
    } catch (error) {
      if (!(error instanceof HistoryDamage) || this.rebuild === undefined) throw error;
    }
    this.rebuild();
    try {
      return read();
    } catch (error) {
      if (error instanceof HistoryDamage) throw new Error('resident-history-unrecoverable');
      throw error;
    }
  }
  /**
   * The newest line that is this owner's record with this ID. Lines sharing the key's hash are
   * tried from the newest, so a page with many versions costs one read, not one per version.
   */
  private newestMatch(
    stream: HistoryStream,
    ownerId: string,
    id: string,
  ): HistoryRecord | undefined {
    const code = STREAMS.indexOf(stream);
    const lines = this.keys
      .find(keyHash(stream, ownerId, id))
      .map((value) => value - 1)
      .filter((line) => this.streams[line] === code)
      .sort((a, b) => b - a);
    for (const line of lines) {
      const record = this.record(line);
      if (record.ownerId === ownerId && recordId(record) === id) return record;
    }
    return undefined;
  }
  private record(ordinal: number): HistoryRecord {
    return JSON.parse(this.line(ordinal).toString('utf8')) as HistoryRecord;
  }
  private line(ordinal: number): Buffer {
    return this.readLines([ordinal])[0]!;
  }
  /** Reads lines (ascending ordinals), merging adjacent ones into one read, each checked. */
  private readLines(ordinals: readonly number[]): Buffer[] {
    this.flush();
    const lines: Buffer[] = [];
    for (let first = 0; first < ordinals.length; ) {
      let last = first;
      let size = this.lengths[ordinals[first]!]!;
      while (
        last + 1 < ordinals.length &&
        size < 1024 * 1024 &&
        this.offsets[ordinals[last + 1]!] ===
          this.offsets[ordinals[last]!]! + this.lengths[ordinals[last]!]!
      )
        size += this.lengths[ordinals[++last]!]!;
      const start = this.offsets[ordinals[first]!]!;
      const buffer = Buffer.allocUnsafe(size);
      if (!readFully(this.content(), buffer, start)) throw new HistoryDamage();
      for (let at = first; at <= last; at++) {
        const ordinal = ordinals[at]!;
        const line = buffer.subarray(
          this.offsets[ordinal]! - start,
          this.offsets[ordinal]! - start + this.lengths[ordinal]!,
        );
        if (
          line.at(-1) !== 10 ||
          !sha256(line)
            .subarray(0, 8)
            .equals(this.lineHashes.subarray(ordinal * 8, ordinal * 8 + 8))
        )
          throw new HistoryDamage();
        lines.push(line);
      }
      first = last + 1;
    }
    return lines;
  }
  private remember(entry: Buffer, owner: number): void {
    const ordinal = this.count;
    if (ordinal === this.offsets.length) {
      const grow = <A extends Float64Array | Uint32Array | Uint8Array>(
        array: A,
        make: (n: number) => A,
      ) => {
        const grown = make(array.length * 2);
        grown.set(array);
        return grown;
      };
      this.offsets = grow(this.offsets, (n) => new Float64Array(n));
      this.lengths = grow(this.lengths, (n) => new Uint32Array(n));
      this.lineHashes = grow(this.lineHashes, (n) => new Uint8Array(n));
      this.streams = grow(this.streams, (n) => new Uint8Array(n));
    }
    this.offsets[ordinal] = entry.readDoubleLE(16);
    this.lengths[ordinal] = entry.readUInt32LE(24);
    this.lineHashes.set(entry.subarray(8, 16), ordinal * 8);
    this.streams[ordinal] = entry.readUInt8(31);
    this.keys.add(entry.subarray(0, 8), ordinal + 1);
    this.ownerLines[owner]!.push(ordinal);
    this.indexHash.update(entry);
    this.count = ordinal + 1;
    this.bytes += this.lengths[ordinal];
  }
  private clear(): void {
    this.count = this.bytes = this.writtenCount = this.writtenBytes = 0;
    this.offsets = new Float64Array(1024);
    this.lengths = new Uint32Array(1024);
    this.lineHashes = new Uint8Array(8 * 1024);
    this.streams = new Uint8Array(1024);
    this.keys = new KeyTable();
    this.owners = [];
    this.ownerOrdinals = new Map();
    this.ownerLines = [];
    this.indexHash = createHash('sha256');
    this.pendingLines = [];
    this.pendingEntries = [];
    this.pendingBytes = 0;
  }
  /** Cuts both files back to what has been written (files that do not exist stay absent). */
  private cut(): void {
    for (const [name, size] of [
      [HISTORY_FILE, this.writtenBytes],
      [HISTORY_INDEX_FILE, this.writtenCount * ENTRY_BYTES],
    ] as const)
      if (existsSync(join(this.rootDir, name)))
        ftruncateSync(name === HISTORY_FILE ? this.content() : this.index(), size);
  }
  private abandon(): false {
    this.clear();
    return false;
  }
  private content(): number {
    return (this.contentFd ??= this.open(HISTORY_FILE));
  }
  private index(): number {
    return (this.indexFd ??= this.open(HISTORY_INDEX_FILE));
  }
  private open(name: string): number {
    const path = join(this.rootDir, name);
    const created = !existsSync(path);
    const fd = openSync(path, constants.O_RDWR | constants.O_CREAT, 0o600);
    if (created) syncPath(this.rootDir);
    return fd;
  }
}

/** What tools read from the store: always in step with the committed state they are given. */
export type HistoryReader = Pick<ResidentHistory, 'has' | 'latest' | 'records' | 'newest'>;

/** The history lines one commit adds, in store order. */
export function commitHistory(effects: {
  readonly experiences?: readonly ResidentExperience[];
  readonly reminders?: readonly ResidentReminder[];
  readonly cognitiveEvents?: readonly CognitiveEvent[];
}): HistoryLines {
  return [
    ...(effects.experiences ?? []).map((e) => ['experience', e] as const),
    ...(effects.reminders ?? []).map((r) => ['reminder', r] as const),
    ...(effects.cognitiveEvents ?? []).map((e) => ['cognition', e.entry] as const),
  ];
}
/** Each record of the stream as it is now, in the order its ID first appeared. */
export function latestVersions<S extends 'reminder' | 'cognition'>(
  history: HistoryReader,
  stream: S,
  ownerId: string,
): StreamRecord[S][] {
  const latest = new Map<string, StreamRecord[S]>();
  for (const version of history.records(stream, ownerId)) latest.set(recordId(version), version);
  return [...latest.values()];
}

/**
 * `verify-journal`: feeds the lines a replay from genesis produces and checks that the store holds
 * exactly them, and that each snapshot named exactly the prefix it was taken after.
 */
export class HistoryVerification {
  private count = 0;
  private bytes = 0;
  private readonly hash = createHash('sha256');
  private readonly owners: string[] = [];
  private readonly ordinals = new Map<string, number>();
  constructor(private readonly store: ResidentHistory) {}
  next(lines: HistoryLines): void {
    for (const [stream, record] of lines) {
      let owner = this.ordinals.get(record.ownerId);
      if (owner === undefined) {
        owner = this.owners.push(record.ownerId) - 1;
        this.ordinals.set(record.ownerId, owner);
      }
      const entry = this.store.verifyLine(this.count, stream, record, this.bytes, owner);
      this.hash.update(entry);
      this.count++;
      this.bytes += entry.readUInt32LE(24);
    }
  }
  checkpoint(): HistoryCheckpoint {
    return {
      version: HISTORY_VERSION,
      count: this.count,
      bytes: this.bytes,
      indexSha256: this.hash.copy().digest('hex'),
      owners: [...this.owners],
    };
  }
  finish(): void {
    if (this.count !== this.store.length) throw new Error('resident-history-mismatch');
  }
}
