import { canonicalHistoricalRequestIds } from '../canonicalRequestHistory';
import { createHash, type Hash } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { assertOpenAgentPolicy, type OpenToolResult } from '@aivilization/agent-runtime';
import { assertInformationPolicy } from '@aivilization/information';
import {
  applyOpenSocietyCommit,
  CommitLineage,
  initialExperiences,
  initialOpenSocietyState,
  normalizeOpenSocietyState,
} from './state';
import {
  HistoryVerification,
  ResidentHistory,
  commitHistory,
  type HistoryCheckpoint,
  type HistoryLines,
} from './residentHistory';
import {
  JOURNAL_GROUP_COMMIT_VERSION,
  OPEN_SOCIETY_SCHEMA_VERSION,
  type OpenSocietyCommit,
  type OpenSocietyEffects,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from './types';
import {
  ACTIVE_SEGMENT,
  CommitIndex,
  INDEX_ENTRY_BYTES,
  INDEX_FILE,
  SEGMENT_DIRECTORY,
  forEachLine,
  indexEntry,
  listSealedSegments,
  listSnapshots,
  readSnapshotFile,
  requestKeyHash,
  sealedSegmentName,
  snapshotJson,
  syncPath,
  writeSnapshotFile,
} from './journalStorage';
import { stableJson, digest, sealCommit } from './jsonCommitments';
import {
  scaleEngineV3SwitchesOf,
  type ScaleEngineChoice,
  type ScaleEngineV3Switches,
} from './scaleEngine/policy';
import { preserveAndReplaceJournal, type JournalRecoveryReport } from './journalRecovery';
import { acquireWriterLock } from './writerLock';

export { stableJson, digest } from './jsonCommitments';

/** What an idempotent retry needs from an earlier commit with the same request ID. */
type JournalRequestRecord = Pick<OpenSocietyCommit, 'fingerprint' | 'result'>;

export type OpenSocietyJournalStorage = {
  /** Seal the active segment before an append once it holds this many bytes (default 64 MiB). */
  readonly segmentBytes?: number;
  /** Least journal growth, in bytes, between two snapshots (default 16 MiB; see `maybeSnapshot`). */
  readonly snapshotBytes?: number;
  /**
   * `scale-engine-v2` (RFC W4 §10): which engine applies commits. Absent follows the manifest's
   * `scaleEnginePolicy`; `w2a-s2` forces the historical engine and `scale-engine-v2` forces every
   * optimisation on, for an A/B comparison of the same town. Operator metadata, never persisted:
   * both engines commit identical bytes.
   */
  readonly engine?: ScaleEngineChoice;
  /**
   * `scale-engine-v3` (RFC W5 §7.1): turn single v3 switches off (or on) for an A/B comparison of
   * one switch. Operator metadata, never persisted; every combination commits the same bytes.
   */
  readonly engineSwitches?: Partial<ScaleEngineV3Switches>;
  /**
   * Offline tooling hook: called after each commit replayed while opening (never on append), with
   * the state, history store, byte range and index digest at that commit. Used by the replay bench
   * to take snapshots at selected earlier points without opening a live town there.
   */
  readonly onReplayCommit?: (replay: {
    readonly commit: OpenSocietyCommit;
    readonly state: OpenSocietyState;
    readonly history: ResidentHistory;
    readonly line: Buffer;
    readonly start: number;
    readonly end: number;
    readonly indexSha256: string;
  }) => void;
};
type OpenSocietyJournalOptions = OpenSocietyJournalStorage & {
  readonly incompleteTail?: 'preserve-and-recover';
  readonly replica?: true;
};

const DEFAULT_SEGMENT_BYTES = 64 * 1024 * 1024;
const DEFAULT_SNAPSHOT_BYTES = 16 * 1024 * 1024;
const KEEP_SNAPSHOTS = 2;
/** v2: the state keeps live records only, and names the resident history prefix it goes with. */
const SNAPSHOT_VERSION = 'society-journal-snapshot-v2';
/**
 * State after commit `sequence`, bound to that commit's hash and end, to the index prefix and to
 * the resident history prefix.
 */
type Snapshot = {
  readonly version: typeof SNAPSHOT_VERSION;
  readonly manifestHash: string;
  readonly sequence: number;
  readonly hash: string;
  /** Byte position right after commit `sequence` across all segments; replay resumes there. */
  readonly end: number;
  /** SHA-256 of the first `sequence` entries of the index file. */
  readonly indexSha256: string;
  readonly history: HistoryCheckpoint;
  readonly state: OpenSocietyState;
};
function parseSnapshot(value: unknown, sequence: number, manifestHash: string) {
  if (value === null || typeof value !== 'object') return undefined;
  const snapshot = value as Partial<Snapshot>;
  return snapshot.version === SNAPSHOT_VERSION &&
    snapshot.manifestHash === manifestHash &&
    snapshot.sequence === sequence &&
    sequence >= 1 &&
    typeof snapshot.hash === 'string' &&
    typeof snapshot.indexSha256 === 'string' &&
    Number.isSafeInteger(snapshot.end) &&
    typeof snapshot.history === 'object' &&
    typeof snapshot.state === 'object' &&
    snapshot.state !== null &&
    snapshot.state.revision === sequence
    ? (snapshot as Snapshot)
    : undefined;
}

/** A segment placed in the journal's byte space; the active one has no upper sequence bound. */
type Segment = {
  readonly path: string;
  readonly first: number;
  readonly last: number;
  readonly start: number;
  size: number;
};

export type JournalVerificationReport = {
  readonly version: 'society-journal-verification-v1';
  readonly commits: number;
  readonly segments: number;
  readonly lastHash: string;
  /** `digest` of the replayed state; equal to the state the journal opened with. */
  readonly stateDigest: string;
  /** Snapshot the journal opened from (0: full replay). */
  readonly openedFromSnapshot: number;
  readonly snapshots: readonly {
    readonly sequence: number;
    readonly status: 'equal' | 'invalid-file';
  }[];
};

/**
 * One authoritative writer; commits contain the complete cross-domain effect before publication.
 * Storage is `society-journal-storage-v1` (see `journalStorage.ts`): bounded segments, a derived
 * per-commit index and verified snapshots. Opening restores the newest snapshot that verifies and
 * replays only the commits after it. Memory holds the current state and a fixed-width index entry
 * per commit; full commits, including retry results, are read back from the segments on demand.
 * The resident history store (`history`) is kept in step with every commit applied.
 */
export class OpenSocietyJournal {
  readonly manifest: OpenSocietyManifest;
  readonly recoveryReport?: JournalRecoveryReport;
  /** Sequence of the snapshot this journal was opened from; 0 means a full replay from genesis. */
  readonly openedFromSnapshot: number = 0;
  /** Every experience and every reminder and cognition version, derived from this journal. */
  readonly history: ResidentHistory;
  private current: OpenSocietyState;
  private readonly lockPath: string;
  private readonly journalPath: string;
  private readonly manifestHash: string;
  private readonly segments: Segment[];
  private index = new CommitIndex();
  /** Running SHA-256 over the index entries of commits 1..commitCount. */
  private indexHash: Hash = createHash('sha256');
  /** Byte position right after the last commit; the next append starts at or after it. */
  private indexedEnd = 0;
  private indexFd: number | undefined;
  private activeFd: number | undefined;
  private lastHash: string;
  /**
   * The chain of committed states this journal applies (replayed or live): its `turns` and
   * `memories` tables are written in place once each commit is accepted (`CommitLineage`).
   */
  private readonly lineage = new CommitLineage();
  /** E1 in force: a failed apply may have written the previous state, which is then unusable. */
  private poisoned = false;
  private readonly segmentBytes: number;
  private readonly snapshotBytes: number;
  private bytesSinceSnapshot = 0;
  private lastSnapshotBytes = 0;
  private closed = false;
  private readonly replica: boolean;
  private lockReleased = false;
  private historicalRequests: ReadonlySet<string> = new Set();
  /**
   * `journal-group-commit-v1` (RFC W2a D15(d)): commits made inside an open group are appended at
   * once and synced with the group's single fsync. A town without the manifest field keeps the
   * per-commit fsync exactly as before, so its bytes, call pattern and crash window are unchanged.
   */
  private readonly groupCommitEnabled: boolean;
  private groupDepth = 0;
  private groupDirty = false;
  private groupSnapshot = false;
  /** Journal fsyncs performed by appends and groups; a benchmark counter, never persisted. */
  private journalFsyncs = 0;
  constructor(
    readonly rootDir: string,
    seed?: OpenSocietyManifest,
    options: OpenSocietyJournalOptions = {},
  ) {
    mkdirSync(rootDir, { recursive: true, mode: 0o700 });
    this.lockPath = join(rootDir, 'writer.lock');
    this.journalPath = join(rootDir, ACTIVE_SEGMENT);
    acquireWriterLock(this.lockPath);
    this.history = new ResidentHistory(rootDir);
    this.history.rebuild = () => this.rebuildHistory();
    this.replica = options.replica === true;
    this.segmentBytes = options.segmentBytes ?? DEFAULT_SEGMENT_BYTES;
    this.snapshotBytes = options.snapshotBytes ?? DEFAULT_SNAPSHOT_BYTES;
    try {
      if (!(this.segmentBytes >= 1) || !(this.snapshotBytes >= 1))
        throw new Error('invalid-journal-storage-options');
      const rolePath = join(rootDir, 'replica-role.json');
      if (existsSync(rolePath)) {
        if (!this.replica) throw new Error('replica-cannot-own-authority');
        if (readFileSync(rolePath, 'utf8') !== 'society-commit-replica-v1\n')
          throw new Error('invalid-replica-role');
      } else if (this.replica) {
        if (existsSync(join(rootDir, 'manifest.json')))
          throw new Error('authority-cannot-become-replica');
        writeFileSync(rolePath, 'society-commit-replica-v1\n', { flag: 'wx', mode: 0o600 });
        syncPath(rolePath);
        syncPath(rootDir);
      }
      const manifestPath = join(rootDir, 'manifest.json');
      if (!existsSync(manifestPath)) {
        if (seed === undefined) throw new Error('open-society-not-initialized');
        writeFileSync(manifestPath, stableJson(seed), { flag: 'wx', mode: 0o600 });
        syncPath(manifestPath);
        syncPath(rootDir);
      }
      // The schema/version and hash chain below guard this persisted JSON envelope boundary.
      this.manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as OpenSocietyManifest;
      if (this.manifest.schemaVersion !== OPEN_SOCIETY_SCHEMA_VERSION)
        throw new Error('unsupported-open-society-schema');
      this.groupCommitEnabled =
        this.manifest.journalPolicy?.version === JOURNAL_GROUP_COMMIT_VERSION;
      // scale-engine-v2 E1: the lineage writes its per-resident world tables in place (same bytes).
      // scale-engine-v3 contains it (RFC W5 §7.1).
      this.engineV3 = scaleEngineV3SwitchesOf(
        this.manifest.policy,
        options.engine,
        options.engineSwitches,
      );
      if (
        options.engine === 'scale-engine-v2' ||
        this.engineV3 !== undefined ||
        (options.engine === undefined && this.manifest.scaleEnginePolicy?.lineageInPlaceWrites)
      )
        this.lineage.enableWorldInPlace();
      this.historicalRequests = canonicalHistoricalRequestIds(
        this.manifest.canonicalRequestHistory,
        this.manifest.simulationId,
      );
      assertOpenAgentPolicy(this.manifest.policy);
      assertInformationPolicy(this.manifest.informationPolicy);
      this.manifestHash = digest(this.manifest);
      if (seed !== undefined && digest(seed) !== this.manifestHash)
        throw new Error('manifest-seed-mismatch');
      let start = 0;
      this.segments = listSealedSegments(rootDir).map((segment) => {
        const placed = { ...segment, start };
        start += segment.size;
        return placed;
      });
      this.segments.push({
        path: this.journalPath,
        first: (this.segments.at(-1)?.last ?? 0) + 1,
        last: Infinity,
        start,
        size: existsSync(this.journalPath) ? statSync(this.journalPath).size : 0,
      });
      this.current = initialOpenSocietyState(this.manifest);
      this.lastHash = this.manifestHash;
      // Snapshots are derived data: one that fails its own digest or the index is skipped. A
      // genuine snapshot still proves its commit was acknowledged, so the journal must reach it.
      let acknowledged = 0;
      let restored: Snapshot | undefined;
      for (const file of listSnapshots(rootDir)) {
        const snapshot = parseSnapshot(readSnapshotFile(file), file.sequence, this.manifestHash);
        if (snapshot === undefined) continue;
        acknowledged = Math.max(acknowledged, snapshot.sequence);
        if (!this.restoreIndex(snapshot)) continue;
        this.current = normalizeOpenSocietyState(snapshot.state, this.manifest);
        this.lastHash = snapshot.hash;
        this.openedFromSnapshot = snapshot.sequence;
        this.lastSnapshotBytes = statSync(file.path).size;
        restored = snapshot;
        break;
      }
      // The history store follows the state: the snapshot's prefix (rebuilt from the commits up
      // to the snapshot if the files do not hold it), or empty at genesis; replay appends the rest.
      if (restored === undefined) {
        this.history.reset();
        this.history.append(this.genesisHistory());
      } else if (!this.history.restore(restored.history)) this.rebuildHistory();
      const indexPath = join(rootDir, INDEX_FILE);
      if (existsSync(indexPath)) {
        this.indexFd = openSync(indexPath, 'r+');
        ftruncateSync(this.indexFd, this.index.length * INDEX_ENTRY_BYTES);
      }
      const replayFrom = this.indexedEnd;
      const onReplayCommit = options.onReplayCommit;
      const tail = this.scan(replayFrom, Infinity, (line, offset, segment) =>
        this.replay(
          line,
          offset,
          segment,
          onReplayCommit === undefined
            ? undefined
            : (commit) =>
                onReplayCommit({
                  commit,
                  state: this.current,
                  history: this.history,
                  line,
                  start: offset,
                  end: offset + line.length + 1,
                  indexSha256: this.indexHash.copy().digest('hex'),
                }),
        ),
      );
      const active = this.active;
      if (tail.length && !options.incompleteTail) throw new Error('truncated-open-society-journal');
      if (options.incompleteTail) {
        // The active segment is bounded by the rotation size, so it is read whole here.
        const bytes = active.size ? readFileSync(this.journalPath) : Buffer.alloc(0);
        let recovered = bytes;
        let action: JournalRecoveryReport['action'] = 'unchanged';
        if (tail.length) {
          // A whole record lacking only the delimiter is kept, never silently discarded.
          let complete = true;
          try {
            JSON.parse(tail.toString('utf8'));
          } catch (error) {
            if (error instanceof SyntaxError) complete = false;
            else throw error;
          }
          if (complete) {
            this.replay(tail, active.start + active.size - tail.length, active);
            recovered = Buffer.concat([bytes, Buffer.from('\n')]);
            action = 'completed-record-newline';
          } else {
            recovered = bytes.subarray(0, bytes.length - tail.length);
            action = 'removed-incomplete-tail';
          }
        }
        this.recoveryReport = preserveAndReplaceJournal(
          rootDir,
          bytes,
          recovered,
          this.current.revision,
          action,
        );
        active.size = recovered.length;
      }
      if (this.index.length < active.first - 1) throw new Error('journal-segment-gap');
      if (acknowledged > this.index.length) throw new Error('journal-missing-snapshotted-commits');
      this.history.flush();
      this.bytesSinceSnapshot = this.indexedEnd - replayFrom;
      if (!options.incompleteTail) this.maybeSnapshot();
    } catch (error) {
      this.closeFiles();
      rmSync(this.lockPath);
      throw error;
    }
  }
  /**
   * The committed state. Read it again after a commit: a superseded state shares its `turns` and
   * `memories` tables with the newer one (`CommitLineage`).
   */
  get state(): OpenSocietyState {
    if (this.poisoned) throw new Error('journal-lineage-poisoned-reopen');
    return this.current;
  }
  /** The engine that computes this town: E1 (v2), plus E3–E6 (v3). Same bytes either way. */
  get engine(): ScaleEngineChoice {
    if (this.engineV3 !== undefined) return 'scale-engine-v3';
    return this.lineage.writesInPlace ? 'scale-engine-v2' : 'w2a-s2';
  }
  /** `scale-engine-v3`'s switches in force for this process, if v3 runs (RFC W5 §7.1). */
  engineV3: ScaleEngineV3Switches | undefined;
  /** Number of commits; equals `state.revision`. */
  get commitCount(): number {
    return this.index.length;
  }
  /** Journal fsyncs so far: one per commit, or one per commit group. Benchmark metadata. */
  get fsyncCount(): number {
    return this.journalFsyncs;
  }
  /** Hash of the newest commit (the manifest hash before the first): it names every committed byte. */
  get headHash(): string {
    return this.lastHash;
  }
  /** Whether this town records commit groups (`journal-group-commit-v1` in its manifest). */
  get groupCommit(): boolean {
    return this.groupCommitEnabled;
  }
  /**
   * Runs `work` as one durability group (RFC W2a D15(d)). On a town that recorded
   * `journal-group-commit-v1`, every commit inside is appended at once and the whole group is synced
   * with a single fsync when `work` returns. A town without the policy runs `work` unchanged and
   * syncs every commit.
   *
   * The caller must not acknowledge a commit to a resident, deliver a message, or send a context
   * built from the new state until this returns: inside the group a result is provisional, exactly
   * as if the process had appended the record but not yet synced it. A nested group joins the outer
   * one (the outermost return is the durable boundary). If `work` throws after some commits, the
   * group is still synced before the error propagates, so a caught error never leaves acknowledged
   * state only in memory.
   */
  runInCommitGroup<T>(work: () => T): T {
    if (!this.groupCommitEnabled) return work();
    const outer = this.groupDepth === 0;
    this.groupDepth++;
    try {
      const value = work();
      this.groupDepth--;
      if (outer) this.syncGroup();
      return value;
    } catch (error) {
      this.groupDepth--;
      if (outer) {
        try {
          this.syncGroup();
        } catch {
          // The original error is the one the caller can act on; the journal stays closed.
        }
      }
      throw error;
    }
  }
  /** Hash of commit `sequence` (1-based). */
  hashAt(sequence: number): string {
    if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > this.index.length)
      throw new Error('journal-sequence-out-of-range');
    return this.index.hashAt(sequence);
  }
  /** Commit `sequence` (1-based), read back from its segment. */
  commitAt(sequence: number): OpenSocietyCommit {
    return this.readCommits(sequence, 1)[0]!;
  }
  /**
   * Up to `count` commits starting at `sequence` (1-based), read back from the segments in bounded
   * chunks. Each record must carry the expected sequence and the indexed hash and must hash to it.
   */
  readCommits(sequence: number, count: number): OpenSocietyCommit[] {
    if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > this.index.length + 1)
      throw new Error('journal-sequence-out-of-range');
    const last = Math.min(this.index.length, sequence + Math.max(0, count) - 1);
    if (last < sequence) return [];
    const from = this.index.offsetAt(sequence);
    const to = last < this.index.length ? this.index.offsetAt(last + 1) : this.indexedEnd;
    const commits: OpenSocietyCommit[] = [];
    this.scan(from, to, (line) => {
      const commit = JSON.parse(line.toString('utf8')) as OpenSocietyCommit;
      const expected = sequence + commits.length;
      const { hash, ...body } = commit;
      // Segments are append-only under our lock; a mismatch means a file changed underneath us.
      if (
        commit.sequence !== expected ||
        expected > last ||
        hash !== this.index.hashAt(expected) ||
        hash !== digest(body)
      )
        throw new Error('journal-read-mismatch');
      commits.push(commit);
    });
    if (commits.length !== last - sequence + 1) throw new Error('journal-read-mismatch');
    return commits;
  }
  /**
   * Every commit, read from the segments on each call. For reports, verification and tests;
   * runtime paths read bounded ranges with `readCommits`.
   */
  get commits(): readonly OpenSocietyCommit[] {
    return this.readCommits(1, this.index.length);
  }
  isHistoricalRequest(requestId: string): boolean {
    return this.historicalRequests.has(requestId);
  }
  private assertCurrentRequest(requestId: string): void {
    if (this.isHistoricalRequest(requestId)) throw new Error('historical-request-id');
  }
  lookup(actorId: string, requestId: string): JournalRequestRecord | undefined {
    const commit = this.findRequest(requestKeyHash(actorId, requestId), actorId, requestId);
    return commit && { fingerprint: commit.fingerprint, result: commit.result };
  }
  commit(input: {
    actorId: string;
    requestId: string;
    fingerprint: string;
    capability: string;
    result: OpenToolResult;
    effects: OpenSocietyEffects;
  }): OpenToolResult {
    if (this.closed) throw new Error('journal-closed');
    if (this.replica) throw new Error('replica-cannot-decide');
    this.assertCurrentRequest(input.requestId);
    const key = requestKeyHash(input.actorId, input.requestId);
    const previous = this.findRequest(key, input.actorId, input.requestId);
    if (previous !== undefined) {
      if (previous.fingerprint !== input.fingerprint) throw new Error('request-id-conflict');
      return previous.result;
    }
    const body: Omit<OpenSocietyCommit, 'hash'> = {
      schemaVersion: OPEN_SOCIETY_SCHEMA_VERSION,
      sequence: this.current.revision + 1,
      actorId: input.actorId,
      requestId: input.requestId,
      fingerprint: input.fingerprint,
      capability: input.capability,
      at: this.current.world.clock.now,
      result: { ...input.result, revision: this.current.revision + 1 },
      ...input.effects,
      previousHash: this.lastHash,
    };
    const sealed = sealCommit(body);
    const record: OpenSocietyCommit = { ...body, hash: sealed.hash };
    return this.appendSealed(record, key, sealed.text, sealed.resultText);
  }
  /** Trusted authority delivery only; never accepts resident-authored effects. */
  receive(input: OpenSocietyCommit): void {
    const record = structuredClone(input);
    this.assertCurrentRequest(record.requestId);
    if (this.closed) throw new Error('journal-closed');
    if (!this.replica) throw new Error('authority-cannot-receive-replica-record');
    const { hash, ...body } = record;
    const sealed = sealCommit(body);
    if (record.schemaVersion !== OPEN_SOCIETY_SCHEMA_VERSION || sealed.hash !== hash)
      throw new Error('invalid-open-society-journal-hash');
    if (
      Number.isSafeInteger(record.sequence) &&
      record.sequence >= 1 &&
      record.sequence <= this.index.length
    ) {
      if (this.index.hashAt(record.sequence) !== hash) throw new Error('replica-history-conflict');
      return;
    }
    if (record.previousHash !== this.lastHash) throw new Error('replica-cursor-conflict');
    const key = requestKeyHash(record.actorId, record.requestId);
    if (this.findRequest(key, record.actorId, record.requestId))
      throw new Error('duplicate-journal-request');
    this.appendSealed(record, key, sealed.text, sealed.resultText);
  }
  /**
   * Explicit operator check: replays every commit from genesis without snapshots or the index,
   * verifying the hash chain, sequences, segment ranges and request uniqueness; requires the index
   * to match; and requires the state to equal (by `digest`) both the state this journal opened with
   * and every readable retained snapshot at its sequence. Throws on the first disagreement.
   */
  verifyFromGenesis(): JournalVerificationReport {
    let state = initialOpenSocietyState(this.manifest);
    // This check owns the chain of states it replays (it only compares digests of them). It uses
    // the same engine switches and in-place world-table writes as the opening replay; both produce
    // the same bytes, and without them a long archive pays the old full-table copy on every commit.
    const lineage = new CommitLineage();
    if (this.lineage.writesInPlace) lineage.enableWorldInPlace();
    let previous = this.manifestHash;
    const seen = new CommitIndex();
    const snapshots = new Map(listSnapshots(this.rootDir).map((file) => [file.sequence, file]));
    const checked: { sequence: number; status: 'equal' | 'invalid-file' }[] = [];
    const history = new HistoryVerification(this.history);
    history.next(this.genesisHistory());
    this.scan(0, this.indexedEnd, (line, offset, segment) => {
      const commit = JSON.parse(line.toString('utf8')) as OpenSocietyCommit;
      const { hash, ...body } = commit;
      if (
        commit.schemaVersion !== OPEN_SOCIETY_SCHEMA_VERSION ||
        commit.previousHash !== previous ||
        hash !== digest(body)
      )
        throw new Error('invalid-open-society-journal-hash');
      this.assertCurrentRequest(commit.requestId);
      state = applyOpenSocietyCommit(state, commit, {
        lineage,
        ...(this.engineV3 === undefined ? {} : { engine: this.engineV3 }),
      });
      lineage.accept();
      history.next(commitHistory(commit));
      if (commit.sequence < segment.first || commit.sequence > segment.last)
        throw new Error('journal-segment-range-mismatch');
      const key = requestKeyHash(commit.actorId, commit.requestId);
      for (const candidate of seen.requestCandidates(key)) {
        const other = this.commitAt(candidate);
        if (other.actorId === commit.actorId && other.requestId === commit.requestId)
          throw new Error('duplicate-journal-request');
      }
      seen.push(indexEntry(hash, key, offset));
      if (
        commit.sequence > this.index.length ||
        this.index.hashAt(commit.sequence) !== hash ||
        this.index.offsetAt(commit.sequence) !== offset
      )
        throw new Error('journal-index-mismatch');
      previous = hash;
      const file = snapshots.get(commit.sequence);
      if (file === undefined) return;
      const snapshot = parseSnapshot(readSnapshotFile(file), file.sequence, this.manifestHash);
      if (snapshot === undefined) checked.push({ sequence: file.sequence, status: 'invalid-file' });
      else if (digest(normalizeOpenSocietyState(snapshot.state, this.manifest)) !== digest(state))
        throw new Error('journal-snapshot-state-mismatch');
      else if (digest(snapshot.history) !== digest(history.checkpoint()))
        throw new Error('journal-snapshot-history-mismatch');
      else checked.push({ sequence: file.sequence, status: 'equal' });
    });
    if (state.revision !== this.index.length) throw new Error('journal-verification-incomplete');
    history.finish();
    const stateDigest = digest(state);
    if (stateDigest !== digest(this.current)) throw new Error('journal-state-mismatch');
    return {
      version: 'society-journal-verification-v1',
      commits: state.revision,
      segments: this.segments.filter((segment) => segment.size > 0).length,
      lastHash: previous,
      stateDigest,
      openedFromSnapshot: this.openedFromSnapshot,
      snapshots: checked,
    };
  }
  close(): void {
    this.closed = true;
    this.closeFiles();
    if (this.lockReleased) return;
    if (existsSync(this.lockPath)) rmSync(this.lockPath);
    this.lockReleased = true;
  }
  private get active(): Segment {
    return this.segments[this.segments.length - 1]!;
  }
  private closeFiles(): void {
    for (const fd of [this.activeFd, this.indexFd]) if (fd !== undefined) closeSync(fd);
    this.activeFd = this.indexFd = undefined;
    this.history.close();
  }
  /** The manifest's historical records: the store's first lines. */
  private genesisHistory(): HistoryLines {
    return initialExperiences(this.manifest).map((e) => ['experience', e] as const);
  }
  /**
   * Re-derives the history store from the manifest and every commit applied so far, read back
   * (and checked against the index) in bounded pages. Only for a store that is missing or damaged.
   */
  private rebuildHistory(): void {
    this.history.reset();
    this.history.append(this.genesisHistory());
    for (let sequence = 1; sequence <= this.index.length; sequence += 256)
      for (const commit of this.readCommits(sequence, 256))
        this.history.append(commitHistory(commit));
    this.history.flush();
  }
  /**
   * Visits the complete lines in byte range [from, to) of the journal, segment by segment, and
   * returns the active segment's bytes after its last newline. A sealed segment never has any.
   */
  private scan(
    from: number,
    to: number,
    visit: (line: Buffer, offset: number, segment: Segment) => void,
  ): Buffer {
    let tail: Buffer = Buffer.alloc(0);
    for (const segment of this.segments) {
      const begin = Math.max(from, segment.start);
      const end = Math.min(to, segment.start + segment.size);
      if (begin >= end) continue;
      const fd = openSync(segment.path, 'r');
      try {
        tail = forEachLine(fd, begin - segment.start, end - segment.start, (line, offset) =>
          visit(line, segment.start + offset, segment),
        );
      } finally {
        closeSync(fd);
      }
      if (tail.length && segment.last !== Infinity)
        throw new Error('incomplete-sealed-journal-segment');
    }
    return tail;
  }
  /**
   * Loads the snapshot's index prefix if it is intact (otherwise the snapshot is skipped). Once the
   * index is verified, the journal itself must agree with the snapshot: any disagreement means a
   * segment changed underneath, and opening fails closed instead of trying older history.
   */
  private restoreIndex(snapshot: Snapshot): boolean {
    const path = join(this.rootDir, INDEX_FILE);
    const bytes = snapshot.sequence * INDEX_ENTRY_BYTES;
    if (!existsSync(path) || statSync(path).size < bytes) return false;
    const index = new CommitIndex();
    const hash = createHash('sha256');
    const fd = openSync(path, 'r');
    try {
      const chunk = Buffer.allocUnsafe(INDEX_ENTRY_BYTES * 65536);
      for (let position = 0; position < bytes; ) {
        const length = Math.min(chunk.length, bytes - position);
        for (let filled = 0; filled < length; ) {
          const n = readSync(fd, chunk, filled, length - filled, position + filled);
          if (n === 0) return false;
          filled += n;
        }
        hash.update(chunk.subarray(0, length));
        for (let at = 0; at < length; at += INDEX_ENTRY_BYTES)
          index.push(chunk.subarray(at, at + INDEX_ENTRY_BYTES));
        position += length;
      }
    } finally {
      closeSync(fd);
    }
    if (hash.copy().digest('hex') !== snapshot.indexSha256) return false;
    const conflict = () => new Error('journal-snapshot-conflict');
    if (index.hashAt(snapshot.sequence) !== snapshot.hash) throw conflict();
    for (const segment of this.segments)
      if (segment.first <= snapshot.sequence && index.offsetAt(segment.first) !== segment.start)
        throw conflict();
    const records: OpenSocietyCommit[] = [];
    try {
      this.scan(index.offsetAt(snapshot.sequence), snapshot.end, (line) => {
        records.push(JSON.parse(line.toString('utf8')) as OpenSocietyCommit);
      });
    } catch {
      throw conflict();
    }
    const record = records[0];
    if (records.length !== 1 || record === undefined) throw conflict();
    const { hash: recordHash, ...body } = record;
    if (
      record.sequence !== snapshot.sequence ||
      recordHash !== snapshot.hash ||
      digest(body) !== recordHash
    )
      throw conflict();
    this.index = index;
    this.indexHash = hash;
    this.indexedEnd = snapshot.end;
    return true;
  }
  private replay(
    line: Buffer,
    offset: number,
    segment: Segment,
    after?: (commit: OpenSocietyCommit) => void,
  ): void {
    // Persisted envelope boundary: hash, schema, sequence, duplicate ID and domain replay validate it.
    const commit = JSON.parse(line.toString('utf8')) as OpenSocietyCommit;
    const { hash, ...body } = commit;
    if (
      commit.schemaVersion !== OPEN_SOCIETY_SCHEMA_VERSION ||
      commit.previousHash !== this.lastHash ||
      hash !== digest(body)
    )
      throw new Error('invalid-open-society-journal-hash');
    this.assertCurrentRequest(commit.requestId);
    this.current = applyOpenSocietyCommit(this.current, commit, {
      lineage: this.lineage,
      ...(this.engineV3 === undefined ? {} : { engine: this.engineV3 }),
    });
    // Opening fails as a whole on any error below, so the replayed commit is accepted at once.
    this.lineage.accept();
    this.history.assertNewExperiences(commit.experiences ?? []);
    if (commit.sequence < segment.first || commit.sequence > segment.last)
      throw new Error('journal-segment-range-mismatch');
    const key = requestKeyHash(commit.actorId, commit.requestId);
    if (this.findRequest(key, commit.actorId, commit.requestId))
      throw new Error('duplicate-journal-request');
    this.remember(hash, key, offset, offset + line.length + 1);
    this.history.append(commitHistory(commit));
    after?.(commit);
  }
  /** The key hash narrows to candidates; the real key is compared on the commit read from disk. */
  private findRequest(
    key: Buffer,
    actorId: string,
    requestId: string,
  ): OpenSocietyCommit | undefined {
    for (const sequence of this.index.requestCandidates(key)) {
      const commit = this.commitAt(sequence);
      if (commit.actorId === actorId && commit.requestId === requestId) return commit;
    }
    return undefined;
  }
  private appendSealed(
    record: OpenSocietyCommit,
    key: Buffer,
    text: string,
    resultText: string,
  ): OpenToolResult {
    // The journaled text is the one form of the commit: the same bytes a replay reads back are
    // applied here, so the live state is the replayed state field order included, and the receipt
    // is parsed from the same `result` text. Reducers never compare records by their JSON text any
    // more (they compare canonically, RFC W2a D15(b)), but iteration order still reaches arithmetic
    // and quoted-event text, so the canonical form — not the caller's insertion order — is applied.
    let next: OpenSocietyState;
    try {
      next = applyOpenSocietyCommit(this.current, JSON.parse(text) as OpenSocietyCommit, {
        lineage: this.lineage,
        ...(this.engineV3 === undefined ? {} : { engine: this.engineV3 }),
      });
      this.history.assertNewExperiences(record.experiences ?? []);
    } catch (error) {
      // A rejected commit leaves the committed state exactly as it was (W2a S2). Under E1 the
      // apply may already have written the previous state's lineage tables: the in-memory chain is
      // dropped and the town must be reopened from its journal, which holds every accepted byte.
      this.lineage.discard();
      if (this.lineage.writesInPlace) {
        this.poisoned = true;
        this.closed = true;
      }
      throw error;
    }
    const bytes = Buffer.from(`${text}\n`);
    try {
      if (this.active.size >= this.segmentBytes && this.index.length >= this.active.first) {
        // Sealing renames the file away: its bytes must be durable before the rename is.
        if (this.groupDepth > 0) this.syncActive();
        this.rotate();
      }
      const active = this.active;
      const fd = (this.activeFd ??= this.openActive());
      for (let written = 0; written < bytes.length; )
        written += writeSync(fd, bytes, written, bytes.length - written);
      if (this.groupDepth > 0) this.groupDirty = true;
      else this.syncActive();
      const offset = active.start + active.size;
      active.size += bytes.length;
      this.current = next;
      this.lineage.accept();
      this.remember(record.hash, key, offset, offset + bytes.length);
      // Derived data, written once the commit is durable; a crash before this is repaired on open.
      this.history.append(commitHistory(record));
      this.history.flush();
    } catch (error) {
      this.closed = true;
      this.lineage.discard();
      throw error;
    }
    this.bytesSinceSnapshot += bytes.length;
    if (this.groupDepth > 0) this.groupSnapshot = true;
    else this.maybeSnapshot();
    // Acknowledge the journaled form: a retry reads the result back from disk, and must return the
    // identical value, key order included. `resultText` is that same canonical text.
    return JSON.parse(resultText) as OpenToolResult;
  }
  /** fsyncs the active segment and counts it as this journal's durability sync. */
  private syncActive(): void {
    if (this.activeFd === undefined) return;
    fsyncSync(this.activeFd);
    this.journalFsyncs++;
  }
  /**
   * The durable boundary of one commit group: the group's lines, the index entries that name them
   * and the resident history prefix, then any snapshot that fell due. Only after this returns may
   * the group's receipts be acknowledged or its messages delivered.
   */
  private syncGroup(): void {
    if (!this.groupDirty) return;
    this.groupDirty = false;
    try {
      this.syncActive();
      if (this.indexFd !== undefined) fsyncSync(this.indexFd);
      this.history.sync();
    } catch (error) {
      this.closed = true;
      throw error;
    }
    if (this.groupSnapshot) {
      this.groupSnapshot = false;
      this.maybeSnapshot();
    }
  }
  private openActive(): number {
    const created = !existsSync(this.journalPath);
    const fd = openSync(this.journalPath, 'a', 0o600);
    try {
      if (created) syncPath(this.rootDir);
    } catch (error) {
      closeSync(fd);
      throw error;
    }
    return fd;
  }
  /** Seals the active segment under its sequence range; the next append starts a new one. */
  private rotate(): void {
    const active = this.active;
    if (this.activeFd !== undefined) closeSync(this.activeFd);
    this.activeFd = undefined;
    const dir = join(this.rootDir, SEGMENT_DIRECTORY);
    if (!existsSync(dir)) {
      mkdirSync(dir, { mode: 0o700 });
      syncPath(this.rootDir);
    }
    const last = this.index.length;
    const path = join(dir, sealedSegmentName(active.first, last));
    renameSync(this.journalPath, path);
    syncPath(dir);
    syncPath(this.rootDir);
    this.segments[this.segments.length - 1] = { ...active, path, last };
    this.segments.push({
      path: this.journalPath,
      first: last + 1,
      last: Infinity,
      start: active.start + active.size,
      size: 0,
    });
  }
  private remember(hash: string, key: Buffer, offset: number, end: number): void {
    const entry = indexEntry(hash, key, offset);
    this.index.push(entry);
    const fd = (this.indexFd ??= openSync(
      join(this.rootDir, INDEX_FILE),
      constants.O_RDWR | constants.O_CREAT,
      0o600,
    ));
    const position = (this.index.length - 1) * INDEX_ENTRY_BYTES;
    for (let written = 0; written < entry.length; )
      written += writeSync(fd, entry, written, entry.length - written, position + written);
    this.indexHash.update(entry);
    this.indexedEnd = end;
    this.lastHash = hash;
  }
  /**
   * Cadence: opening replays every byte written after the newest snapshot, and a snapshot costs
   * O(state) to write. A new snapshot is taken once the journal has grown by the larger of
   * `snapshotBytes` (16 MiB) and the size of the previous snapshot. That bounds replay on open to
   * about that much journal, and keeps snapshot writes at most equal to journal writes, so a growing
   * state never makes snapshots dominate I/O. It runs after a commit is durable; a failed snapshot
   * leaves the journal valid (opening falls back) and is retried after the next interval.
   */
  private maybeSnapshot(): void {
    if (
      this.index.length === 0 ||
      this.bytesSinceSnapshot < Math.max(this.snapshotBytes, this.lastSnapshotBytes)
    )
      return;
    this.bytesSinceSnapshot = 0;
    try {
      // The snapshot names index and history prefixes, which must be durable before it is.
      if (this.indexFd !== undefined) fsyncSync(this.indexFd);
      this.history.sync();
      const snapshot: Snapshot = {
        version: SNAPSHOT_VERSION,
        manifestHash: this.manifestHash,
        sequence: this.index.length,
        hash: this.lastHash,
        end: this.indexedEnd,
        indexSha256: this.indexHash.copy().digest('hex'),
        history: this.history.checkpoint(),
        state: this.current,
      };
      const bytes = Buffer.from(snapshotJson(snapshot));
      writeSnapshotFile(this.rootDir, snapshot.sequence, bytes, KEEP_SNAPSHOTS);
      this.lastSnapshotBytes = bytes.length;
    } catch (error) {
      process.emitWarning(
        `open-society-snapshot-failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** Explicit operator recovery; never called by normal startup or a resident tool. */
export function recoverOpenSocietyJournal(rootDir: string): JournalRecoveryReport {
  const journal = new OpenSocietyJournal(rootDir, undefined, {
    incompleteTail: 'preserve-and-recover',
    ...(existsSync(join(rootDir, 'replica-role.json')) ? { replica: true as const } : {}),
  });
  try {
    if (!journal.recoveryReport) throw Error('journal-recovery-no-journal');
    return journal.recoveryReport;
  } finally {
    journal.close();
  }
}

/** Explicit operator verification from genesis; takes the writer lock like any other writer. */
export function verifyOpenSocietyJournal(rootDir: string): JournalVerificationReport {
  const journal = new OpenSocietyJournal(
    rootDir,
    undefined,
    existsSync(join(rootDir, 'replica-role.json')) ? { replica: true } : {},
  );
  try {
    return journal.verifyFromGenesis();
  } finally {
    journal.close();
  }
}

/**
 * Complete records in sequence order without the writer lock, for read-only reports while a town
 * runs. Stops at the first incomplete line and follows a rotation that happens during the read.
 */
export function forEachCommittedRecord(
  rootDir: string,
  visit: (commit: OpenSocietyCommit) => void,
  // An observer may retain a cursor scoped to this append-only journal. A rename
  // to a sealed segment preserves the inode. A new active file starts at byte 0.
  cursor?: { sequence: number; inode?: number; offset?: number },
): void {
  let next = (cursor?.sequence ?? 0) + 1;
  /** 'ahead': the file starts after `next` (renamed away since the listing); 'stopped': incomplete. */
  const read = (path: string): 'complete' | 'missing' | 'ahead' | 'stopped' => {
    let fd: number;
    try {
      fd = openSync(path, 'r');
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'missing';
      throw error;
    }
    let status: 'complete' | 'ahead' | 'stopped' = 'complete';
    try {
      const { ino, size } = fstatSync(fd);
      const from = cursor?.inode === ino ? (cursor.offset ?? 0) : 0;
      forEachLine(fd, from, size, (line, offset) => {
        let commit: OpenSocietyCommit;
        try {
          commit = JSON.parse(line.toString('utf8')) as OpenSocietyCommit;
        } catch {
          status = 'stopped';
          return true;
        }
        if (commit.sequence < next) return false;
        if (commit.sequence > next) {
          status = 'ahead';
          return true;
        }
        visit(commit);
        if (cursor) {
          cursor.sequence = commit.sequence;
          cursor.inode = ino;
          cursor.offset = offset + line.length + 1;
        }
        next++;
        return false;
      });
    } finally {
      closeSync(fd);
    }
    return status;
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const segment of listSealedSegments(rootDir))
      if (segment.last >= next && read(segment.path) !== 'complete')
        throw new Error('journal-segment-unreadable');
    const status = read(join(rootDir, ACTIVE_SEGMENT));
    if (status !== 'missing' && status !== 'ahead') return;
  }
}
