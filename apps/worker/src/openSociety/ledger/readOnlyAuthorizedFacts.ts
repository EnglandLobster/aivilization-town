/**
 * Phase 1 lane A read-only query entry: resolve one viewer's projection at a world commit prefix
 * without opening the writer, taking the writer lock or mutating any journal/snapshot/index file.
 *
 * The loader selects the newest valid snapshot at or before the requested commit, verifies the
 * journal hash chain from there to the prefix, and applies only committed records. Public query
 * functions return the viewer-scoped projection or necessary-facts result, never the whole town
 * state or the full history sequence.
 */
import { closeSync, existsSync, openSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from '../jsonCommitments';
import {
  ACTIVE_SEGMENT,
  forEachLine,
  listSealedSegments,
  readSnapshotFile,
} from '../journalStorage';
import { scaleEngineV3SwitchesOf } from '../scaleEngine/policy';
import {
  applyOpenSocietyCommit,
  initialOpenSocietyState,
  normalizeOpenSocietyState,
} from '../state';
import {
  OPEN_SOCIETY_SCHEMA_VERSION,
  type OpenSocietyCommit,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from '../types';
import type {
  AuthorizedFactDetail,
  AuthorizedFactProjection,
  AuthorizedFactProjectionOptions,
  NecessaryDecisionType,
  NecessaryFactsResult,
} from './authorizedFactTypes';
import { buildAuthorizedFactProjection, lookupAuthorizedFactDetail } from './authorizedFacts';
import { queryNecessaryFacts } from './necessaryFacts';

const SNAPSHOT_VERSION = 'society-journal-snapshot-v2';
const SNAPSHOT_DIRECTORY = 'journal-snapshots';
const SNAPSHOT_NAME = /^(\d{12})-([0-9a-f]{64})\.json$/;

type ReadOnlySnapshot = {
  readonly version: typeof SNAPSHOT_VERSION;
  readonly manifestHash: string;
  readonly sequence: number;
  readonly hash: string;
  readonly end: number;
  readonly state: OpenSocietyState;
};

function snapshotFiles(rootDir: string): { path: string; sequence: number; sha256: string }[] {
  const dir = join(rootDir, SNAPSHOT_DIRECTORY);
  if (!existsSync(dir)) return [];
  const files: { path: string; sequence: number; sha256: string }[] = [];
  for (const name of readdirSync(dir)) {
    const match = SNAPSHOT_NAME.exec(name);
    if (match === null) continue;
    files.push({ path: join(dir, name), sequence: Number(match[1]), sha256: match[2]! });
  }
  return files.sort((a, b) => b.sequence - a.sequence);
}

function parseSnapshot(
  value: unknown,
  sequence: number,
  manifestHash: string,
): ReadOnlySnapshot | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const snapshot = value as Partial<ReadOnlySnapshot>;
  if (
    snapshot.version !== SNAPSHOT_VERSION ||
    snapshot.manifestHash !== manifestHash ||
    snapshot.sequence !== sequence ||
    sequence < 1 ||
    typeof snapshot.hash !== 'string' ||
    !Number.isSafeInteger(snapshot.end) ||
    typeof snapshot.state !== 'object' ||
    snapshot.state === null ||
    snapshot.state.revision !== sequence
  )
    return undefined;
  return snapshot as ReadOnlySnapshot;
}

export type ReadOnlyStateQuery = {
  readonly townRoot: string;
  /** World commit prefix to reconstruct; must be an existing committed sequence. */
  readonly commitPrefix: number;
};

export type ReadOnlyStateAtCommit = {
  readonly manifest: OpenSocietyManifest;
  readonly state: OpenSocietyState;
  readonly commitSequence: number;
};

function readManifest(rootDir: string): OpenSocietyManifest {
  const path = join(rootDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as OpenSocietyManifest;
  if (manifest.schemaVersion !== OPEN_SOCIETY_SCHEMA_VERSION)
    throw new Error('unsupported-open-society-schema');
  return manifest;
}

/**
 * Reconstruct the committed state at exactly `commitPrefix` from the town's files without writing.
 * Uses the newest valid snapshot <= prefix, then replays the journal tail with hash checking.
 */
export function loadReadOnlyOpenSocietyState(input: ReadOnlyStateQuery): ReadOnlyStateAtCommit {
  if (!Number.isSafeInteger(input.commitPrefix) || input.commitPrefix < 0)
    throw new Error('invalid-read-only-commit-prefix');
  const rootDir = input.townRoot;
  const manifest = readManifest(rootDir);
  const manifestHash = digest(manifest);
  const engine = scaleEngineV3SwitchesOf(manifest.policy, undefined);
  const applyOptions = engine === undefined ? {} : { engine };

  let state = initialOpenSocietyState(manifest);
  let lastHash = manifestHash;
  let replayFrom = 0;
  let startSequence = 0;

  for (const file of snapshotFiles(rootDir)) {
    if (file.sequence > input.commitPrefix) continue;
    const snapshot = parseSnapshot(readSnapshotFile(file), file.sequence, manifestHash);
    if (snapshot === undefined) continue;
    state = normalizeOpenSocietyState(snapshot.state, manifest);
    lastHash = snapshot.hash;
    replayFrom = snapshot.end;
    startSequence = snapshot.sequence;
    break;
  }

  if (input.commitPrefix > startSequence) {
    const placed: {
      readonly path: string;
      readonly first: number;
      readonly last: number;
      readonly start: number;
      readonly size: number;
    }[] = [];
    let offset = 0;
    for (const segment of listSealedSegments(rootDir)) {
      placed.push({ ...segment, start: offset });
      offset += segment.size;
    }
    const activePath = join(rootDir, ACTIVE_SEGMENT);
    const activeSize = existsSync(activePath) ? statSync(activePath).size : 0;
    placed.push({
      path: activePath,
      first: (placed.at(-1)?.last ?? 0) + 1,
      last: Infinity,
      start: offset,
      size: activeSize,
    });

    let reached = startSequence;
    let stopped = false;
    for (const segment of placed) {
      if (stopped) break;
      if (segment.size === 0) continue;
      const segmentEnd = segment.start + segment.size;
      if (segmentEnd <= replayFrom) continue;
      if (segment.first > input.commitPrefix) break;
      const fd = openSync(segment.path, 'r');
      try {
        const begin = Math.max(0, replayFrom - segment.start);
        forEachLine(fd, begin, segment.size, (line, lineOffset) => {
          const absolute = segment.start + lineOffset;
          if (absolute < replayFrom) return;
          const text = line.toString('utf8');
          if (text.trim() === '') return;
          const commit = JSON.parse(text) as OpenSocietyCommit;
          if (commit.sequence > input.commitPrefix) {
            stopped = true;
            return true;
          }
          const { hash, ...body } = commit;
          if (
            commit.schemaVersion !== OPEN_SOCIETY_SCHEMA_VERSION ||
            commit.previousHash !== lastHash ||
            hash !== digest(body)
          )
            throw new Error('invalid-open-society-journal-hash');
          if (commit.sequence !== state.revision + 1) throw new Error('journal-sequence-gap');
          state = applyOpenSocietyCommit(state, commit, applyOptions);
          lastHash = hash;
          reached = commit.sequence;
          if (commit.sequence === input.commitPrefix) {
            stopped = true;
            return true;
          }
          return;
        });
      } finally {
        closeSync(fd);
      }
      if (reached === input.commitPrefix && stopped) break;
    }
    if (reached !== input.commitPrefix) throw new Error('read-only-commit-not-found');
  }

  return { manifest, state, commitSequence: state.revision };
}

export type ReadOnlyAuthorizedFactsQuery = {
  readonly townRoot: string;
  readonly viewerId: string;
  readonly commitPrefix: number;
  readonly now?: number;
  readonly learnedAtByEvent?: Readonly<Record<string, number>>;
  readonly learnedAtBySource?: Readonly<Record<string, number>>;
  readonly revokedAtByScope?: Readonly<Record<string, number>>;
  readonly knownBeforeRevocationRefs?: readonly string[];
};

function projectionOptions(
  input: Omit<ReadOnlyAuthorizedFactsQuery, 'townRoot' | 'viewerId'>,
): AuthorizedFactProjectionOptions {
  return {
    commitPrefix: input.commitPrefix,
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.learnedAtByEvent === undefined ? {} : { learnedAtByEvent: input.learnedAtByEvent }),
    ...(input.learnedAtBySource === undefined
      ? {}
      : { learnedAtBySource: input.learnedAtBySource }),
    ...(input.revokedAtByScope === undefined ? {} : { revokedAtByScope: input.revokedAtByScope }),
    ...(input.knownBeforeRevocationRefs === undefined
      ? {}
      : { knownBeforeRevocationRefs: input.knownBeforeRevocationRefs }),
  };
}

/** Viewer-scoped complete authorised projection at one committed prefix. Read-only, no state returned. */
export function queryAuthorizedFactsReadOnly(
  input: ReadOnlyAuthorizedFactsQuery,
): AuthorizedFactProjection {
  const { manifest, state } = loadReadOnlyOpenSocietyState(input);
  return buildAuthorizedFactProjection(state, manifest, input.viewerId, projectionOptions(input));
}

export type ReadOnlyAuthorizedFactDetailQuery = ReadOnlyAuthorizedFactsQuery & {
  readonly originalRef: string;
};

export function queryAuthorizedFactDetailReadOnly(
  input: ReadOnlyAuthorizedFactDetailQuery,
): AuthorizedFactDetail | undefined {
  const { manifest, state } = loadReadOnlyOpenSocietyState(input);
  return lookupAuthorizedFactDetail({
    state,
    manifest,
    viewerId: input.viewerId,
    originalRef: input.originalRef,
    options: projectionOptions(input),
  });
}

export type ReadOnlyNecessaryFactsQuery = Omit<ReadOnlyAuthorizedFactsQuery, 'viewerId'> & {
  readonly viewerId: string;
  readonly decisionType: NecessaryDecisionType;
  readonly counterpartyId?: string;
};

/** Necessary-facts query at one committed prefix. Read-only and viewer-scoped. */
export function queryNecessaryFactsReadOnly(
  input: ReadOnlyNecessaryFactsQuery,
): NecessaryFactsResult {
  const { manifest, state } = loadReadOnlyOpenSocietyState(input);
  return queryNecessaryFacts({
    state,
    manifest,
    viewerId: input.viewerId,
    decisionType: input.decisionType,
    ...(input.counterpartyId === undefined ? {} : { counterpartyId: input.counterpartyId }),
    commitPrefix: input.commitPrefix,
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.learnedAtByEvent === undefined ? {} : { learnedAtByEvent: input.learnedAtByEvent }),
    ...(input.learnedAtBySource === undefined
      ? {}
      : { learnedAtBySource: input.learnedAtBySource }),
    ...(input.revokedAtByScope === undefined ? {} : { revokedAtByScope: input.revokedAtByScope }),
    ...(input.knownBeforeRevocationRefs === undefined
      ? {}
      : { knownBeforeRevocationRefs: input.knownBeforeRevocationRefs }),
  });
}
