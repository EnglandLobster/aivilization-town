/**
 * A town's committed records as those read them who do not write it: once from the first to the last, in slices,
 * and any of them again from its place in the file. Nothing of a record stays in memory but where it
 * lies. No lock is taken and nothing is written.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { ACTIVE_SEGMENT, forEachLine, listSealedSegments } from './journalStorage';
import type { OpenSocietyCommit } from './types';

const ROTATIONS = 3;
/** Little is read ahead: a turn of reading may be over after a few records. */
const CHUNK_BYTES = 512 * 1024;

export class CommittedRecords {
  /** Where each record begins and how long it is; record n is at n - 1. */
  private readonly starts: number[] = [];
  private readonly lengths: number[] = [];
  /** The file last read from: a rename to a sealed segment keeps the inode, a new one begins at 0. */
  private reading: { readonly inode: number; offset: number } | undefined;
  private sealed = 0;

  constructor(private readonly root: string) {}

  get count(): number {
    return this.starts.length;
  }

  private pathOf(sequence: number): string {
    const segment = listSealedSegments(this.root).find(({ last }) => last >= sequence);
    return segment?.path ?? join(this.root, ACTIVE_SEGMENT);
  }

  /** How many bytes there are, and how many of them were read. */
  progress(): { readonly read: number; readonly total: number } {
    const segments = listSealedSegments(this.root);
    let active = 0;
    try {
      const fd = openSync(join(this.root, ACTIVE_SEGMENT), 'r');
      active = fstatSync(fd).size;
      closeSync(fd);
    } catch {
      // Between a rotation and the next record there is no active file.
    }
    const total = segments.reduce((sum, { size }) => sum + size, active);
    return { read: Math.min(total, this.sealed + (this.reading?.offset ?? 0)), total };
  }

  /**
   * Visits the records not read yet, as long as `more` says so. True when there is no complete one
   * left; what is still being written is left for the next time.
   */
  readOn(visit: (commit: OpenSocietyCommit) => void, more: () => boolean): boolean {
    for (let rotations = 0; rotations < ROTATIONS; ) {
      const segment = listSealedSegments(this.root).find(({ last }) => last > this.count);
      let fd: number;
      try {
        fd = openSync(segment?.path ?? join(this.root, ACTIVE_SEGMENT), 'r');
      } catch (error) {
        if (segment === undefined && (error as NodeJS.ErrnoException).code === 'ENOENT')
          return true;
        throw error;
      }
      let ended: 'paused' | 'ahead' | undefined;
      try {
        const { ino, size } = fstatSync(fd);
        if (this.reading?.inode !== ino) {
          this.sealed += this.reading?.offset ?? 0;
          this.reading = { inode: ino, offset: 0 };
        }
        const place = this.reading;
        forEachLine(
          fd,
          place.offset,
          size,
          (line, offset) => {
            let commit: OpenSocietyCommit;
            try {
              commit = JSON.parse(line.toString('utf8')) as OpenSocietyCommit;
            } catch {
              return true;
            }
            if (commit.sequence > this.count + 1) {
              ended = 'ahead';
              return true;
            }
            place.offset = offset + line.length + 1;
            if (commit.sequence <= this.count) return false;
            visit(commit);
            this.starts.push(offset);
            this.lengths.push(line.length);
            if (more()) return false;
            ended = 'paused';
            return true;
          },
          CHUNK_BYTES,
        );
      } finally {
        closeSync(fd);
      }
      if (ended === 'paused') return false;
      if (ended === 'ahead') rotations += 1;
      else if (segment === undefined) return true;
      else if (segment.last > this.count) throw new Error('journal-segment-unreadable');
    }
    throw new Error('observer-journal-gap');
  }

  /** The records `from` to `to`, both of them read before, from the files. */
  *range(from: number, to: number): Generator<OpenSocietyCommit> {
    let open: { readonly path: string; readonly fd: number } | undefined;
    try {
      for (let sequence = Math.max(1, from); sequence <= Math.min(to, this.count); sequence++) {
        let commit = open && this.readAt(open.fd, sequence);
        for (let attempt = 0; commit === undefined && attempt < ROTATIONS; attempt++) {
          if (open !== undefined) closeSync(open.fd);
          open = undefined;
          const path = this.pathOf(sequence);
          open = { path, fd: openSync(path, 'r') };
          commit = this.readAt(open.fd, sequence);
        }
        if (commit === undefined) throw new Error('observer-journal-gap');
        yield commit;
      }
    } finally {
      if (open !== undefined) closeSync(open.fd);
    }
  }

  at(sequence: number): OpenSocietyCommit {
    for (const commit of this.range(sequence, sequence)) return commit;
    throw new Error('observer-journal-gap');
  }

  /** Undefined: this file does not hold it there. */
  private readAt(fd: number, sequence: number): OpenSocietyCommit | undefined {
    const bytes = Buffer.allocUnsafe(this.lengths[sequence - 1]!);
    const read = readSync(fd, bytes, 0, bytes.length, this.starts[sequence - 1]!);
    if (read !== bytes.length) return undefined;
    try {
      const commit = JSON.parse(bytes.toString('utf8')) as OpenSocietyCommit;
      return commit.sequence === sequence ? commit : undefined;
    } catch {
      return undefined;
    }
  }
}
