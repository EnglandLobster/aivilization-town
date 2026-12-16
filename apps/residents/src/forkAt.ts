/**
 * `archive-fork-at-v1`: fork a stopped town's archive at an earlier simulated time, not only at
 * its last commit. The source is read only: the new town copies the manifest and the journal
 * prefix of a quiescent commit boundary at or before `atMs`, copies each resident's agent files
 * and memory log up to that boundary, and records the source town, the requested and actual
 * simulated instants, the commit/sequence and the code revision it was made by. The source
 * archive is never modified and stays replayable on its own.
 *
 * When the current code cannot open the copied archive state, or normalizes fields of it, the
 * mismatch is written down in `migration.json` and in `fork.json` (`mismatches`); it is not
 * silently repaired.
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  OpenSocietyRuntime,
  normalizeOpenSocietyState,
  readWriterLock,
  writerLockHolderAlive,
} from '@aivilization/worker';

export const FORK_AT_VERSION = 'archive-fork-at-v1';
export const MIGRATION_REPORT_VERSION = 'archive-state-migration-v1';

export type ForkAtCodeInfo = {
  readonly commit?: string;
  readonly dirty?: boolean;
  readonly promptVersion?: string;
};

export type ForkAtMismatch = {
  readonly kind: 'open-error' | 'normalized-field' | 'state-revision' | 'warning';
  readonly path?: string;
  readonly detail: string;
};

export type ForkAtRecord = {
  readonly version: typeof FORK_AT_VERSION;
  readonly source: string;
  readonly sourceDigest: string;
  readonly sourceSequence: number;
  readonly sourceHash: string;
  readonly sourceSimulationTime: number;
  readonly requestedAtMs: number;
  readonly targetSequence: number;
  readonly targetSimulationTime: number;
  readonly code: ForkAtCodeInfo;
  readonly journalFiles: number;
  readonly agentFiles: number;
  readonly mismatches: readonly ForkAtMismatch[];
};

function assertStopped(root: string): void {
  const path = join(root, 'writer.lock');
  if (!existsSync(path)) return;
  let lock: ReturnType<typeof readWriterLock>;
  try {
    lock = readWriterLock(path);
  } catch {
    throw new Error('fork-at-source-lock-unreadable');
  }
  if (writerLockHolderAlive(lock)) throw new Error('fork-at-source-town-is-running');
}

function listSourceSegments(
  root: string,
): { name: string; first: number; last: number; path: string }[] {
  const dir = join(root, 'journal-segments');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => {
      const match = /^(\d{12})-(\d{12})\.jsonl$/u.exec(name);
      if (match === null) throw new Error('fork-at-invalid-journal-segment-name');
      return {
        name,
        first: Number(match[1]),
        last: Number(match[2]),
        path: join(dir, name),
      };
    })
    .sort((a, b) => a.first - b.first);
}

type ScannedCommit = {
  readonly sequence: number;
  readonly at: number;
  readonly hash?: string;
  readonly turns?: readonly {
    readonly id: string;
    readonly status: string;
    readonly startedAt?: number;
  }[];
};

function eachLine(text: string, visit: (line: string) => boolean | void): void {
  let start = 0;
  while (start < text.length) {
    const end = text.indexOf('\n', start);
    const stop = end === -1 ? text.length : end;
    const line = text.slice(start, stop).trimEnd();
    if (line !== '' && visit(line) === true) return;
    if (end === -1) return;
    start = end + 1;
  }
}

function scanSource(
  root: string,
  atMs: number,
): {
  readonly lastQuiet?: { sequence: number; at: number; hash: string };
  readonly lastAny?: { sequence: number; at: number; hash: string };
  readonly turns: Map<string, { startedAt: number; sequence: number }>;
} {
  const segments = listSourceSegments(root);
  const active = join(root, 'journal.jsonl');
  const files = [
    ...segments.map((segment) => ({
      path: segment.path,
      sealed: true,
      first: segment.first,
      last: segment.last,
    })),
    ...(existsSync(active) ? [{ path: active, sealed: false, first: 0, last: Infinity }] : []),
  ];
  const status = new Map<string, string>();
  const turns = new Map<string, { startedAt: number; sequence: number }>();
  let lastQuiet: { sequence: number; at: number; hash: string } | undefined;
  let lastAny: { sequence: number; at: number; hash: string } | undefined;
  outer: for (const file of files) {
    const text = readFileSync(file.path, 'utf8');
    let stop = false;
    eachLine(text, (line) => {
      let parsed: ScannedCommit;
      try {
        parsed = JSON.parse(line) as ScannedCommit;
      } catch {
        throw new Error('fork-at-unreadable-journal-line');
      }
      if (typeof parsed.sequence !== 'number' || typeof parsed.at !== 'number')
        throw new Error('fork-at-invalid-journal-record');
      for (const turn of parsed.turns ?? []) {
        status.set(turn.id, turn.status);
        if (!turns.has(turn.id) && typeof turn.startedAt === 'number')
          turns.set(turn.id, { startedAt: turn.startedAt, sequence: parsed.sequence });
        else if (turn.status === 'running' && !turns.has(turn.id))
          turns.set(turn.id, { startedAt: parsed.at, sequence: parsed.sequence });
      }
      if (parsed.at <= atMs) {
        lastAny = {
          sequence: parsed.sequence,
          at: parsed.at,
          hash: typeof parsed.hash === 'string' ? parsed.hash : '',
        };
        let running = 0;
        for (const value of status.values()) if (value === 'running') running++;
        if (running === 0)
          lastQuiet = {
            sequence: parsed.sequence,
            at: parsed.at,
            hash: typeof parsed.hash === 'string' ? parsed.hash : '',
          };
      }
      if (parsed.at > atMs) {
        stop = true;
        return true;
      }
      return false;
    });
    if (stop) break outer;
  }
  return {
    ...(lastQuiet === undefined ? {} : { lastQuiet }),
    ...(lastAny === undefined ? {} : { lastAny }),
    turns,
  };
}

function copyJournalPrefix(
  sourceRoot: string,
  targetRoot: string,
  sequence: number,
): { files: number } {
  const segments = listSourceSegments(sourceRoot);
  mkdirSync(join(targetRoot, 'journal-segments'), { recursive: true });
  let copiedSequence = 0;
  let wroteActive = false;
  let files = 0;
  for (const segment of segments) {
    if (segment.last <= sequence) {
      copyFileSync(segment.path, join(targetRoot, 'journal-segments', segment.name));
      copiedSequence = segment.last;
      files++;
      continue;
    }
    if (segment.first <= sequence && sequence < segment.last) {
      const lines = readFileSync(segment.path, 'utf8')
        .split('\n')
        .filter((line) => line !== '');
      const count = sequence - segment.first + 1;
      const chosen = lines.slice(0, count);
      writeFileSync(join(targetRoot, 'journal.jsonl'), `${chosen.join('\n')}\n`, { mode: 0o600 });
      copiedSequence = sequence;
      wroteActive = true;
      files++;
      break;
    }
    break;
  }
  if (!wroteActive && copiedSequence < sequence) {
    const activePath = join(sourceRoot, 'journal.jsonl');
    if (!existsSync(activePath)) throw new Error('fork-at-source-journal-too-short');
    const lines = readFileSync(activePath, 'utf8')
      .split('\n')
      .filter((line) => line !== '');
    const top = segments.at(-1);
    const firstActive = (top?.last ?? 0) + 1;
    const need = sequence - firstActive + 1;
    if (need > lines.length) throw new Error('fork-at-source-journal-too-short');
    writeFileSync(join(targetRoot, 'journal.jsonl'), `${lines.slice(0, need).join('\n')}\n`, {
      mode: 0o600,
    });
    files++;
    wroteActive = true;
  }
  if (!wroteActive) writeFileSync(join(targetRoot, 'journal.jsonl'), '', { mode: 0o600 });
  return { files };
}

function sourceFingerprint(root: string): string {
  const entries: string[] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const stats = statSync(path);
        entries.push(
          `${path.slice(root.length + 1)}\t${stats.size}\t${Math.trunc(stats.mtimeMs * 1000)}`,
        );
      }
    }
  };
  walk(root);
  entries.sort();
  return createHash('sha256').update(entries.join('\n')).digest('hex');
}

function copyAgentPrefix(input: {
  readonly sourceRoot: string;
  readonly targetRoot: string;
  readonly includedTurns: ReadonlyMap<string, { startedAt: number; sequence: number }>;
  readonly targetSequence: number;
}): { files: number } {
  const sourceAgent = join(input.sourceRoot, 'agent');
  if (!existsSync(sourceAgent)) return { files: 0 };
  const targetAgent = join(input.targetRoot, 'agent');
  mkdirSync(targetAgent, { recursive: true });
  const included = new Set<string>();
  for (const [turnId, turn] of input.includedTurns)
    if (turn.sequence <= input.targetSequence) included.add(turnId);
  let files = 0;
  for (const entry of readdirSync(sourceAgent, { withFileTypes: true })) {
    const sourcePath = join(sourceAgent, entry.name);
    if (!entry.isDirectory()) {
      copyFileSync(sourcePath, join(targetAgent, entry.name));
      files++;
      continue;
    }
    const actorId = entry.name;
    const targetDir = join(targetAgent, actorId);
    mkdirSync(targetDir, { recursive: true });
    for (const file of readdirSync(sourcePath)) {
      const sourceFile = join(sourcePath, file);
      if (file === 'memory.jsonl') {
        const kept: string[] = [];
        for (const line of readFileSync(sourceFile, 'utf8').split('\n')) {
          if (line.trim() === '') continue;
          let event: Record<string, unknown>;
          try {
            event = JSON.parse(line) as Record<string, unknown>;
          } catch {
            kept.push(line);
            continue;
          }
          const turnId = typeof event.turnId === 'string' ? event.turnId : undefined;
          if (turnId !== undefined && included.has(turnId)) kept.push(line);
        }
        writeFileSync(targetDir + '/memory.jsonl', kept.length > 0 ? `${kept.join('\n')}\n` : '', {
          mode: 0o600,
        });
        files++;
        continue;
      }
      if (/^turn-.*\.json$/u.test(file)) {
        const turnId = file.replace(/\.json$/u, '');
        const baseTurnId = turnId.includes('-attempt-') ? turnId.split('-attempt-')[0]! : turnId;
        if (!included.has(baseTurnId)) continue;
        copyFileSync(sourceFile, join(targetDir, file));
        files++;
        continue;
      }
      copyFileSync(sourceFile, join(targetDir, file));
      files++;
    }
  }
  return { files };
}

function diffStatePaths(
  before: unknown,
  after: unknown,
  path = '$',
  out: { path: string; before: unknown; after: unknown }[] = [],
  limit = 40,
): { path: string; before: unknown; after: unknown }[] {
  if (out.length >= limit) return out;
  if (before === after) return out;
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length)
      out.push({ path: `${path}.length`, before: before.length, after: after.length });
    for (let index = 0; index < Math.max(before.length, after.length); index++)
      diffStatePaths(before[index], after[index], `${path}[${index}]`, out, limit);
    return out;
  }
  const isObj = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  if (isObj(before) && isObj(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      if (out.length >= limit) break;
      if (!(key in before))
        out.push({ path: `${path}.${key}`, before: undefined, after: after[key] });
      else if (!(key in after))
        out.push({ path: `${path}.${key}`, before: before[key], after: undefined });
      else diffStatePaths(before[key], after[key], `${path}.${key}`, out, limit);
    }
    return out;
  }
  if (!isObj(before) && !isObj(after) && before !== after) out.push({ path, before, after });
  return out;
}

export function forkTownAt(input: {
  readonly sourceRoot: string;
  readonly targetRoot: string;
  readonly atMs: number;
  readonly code?: ForkAtCodeInfo;
}): ForkAtRecord & { readonly migrationVersion: typeof MIGRATION_REPORT_VERSION } {
  const source = resolve(input.sourceRoot);
  const target = resolve(input.targetRoot);
  if (!Number.isSafeInteger(input.atMs) || input.atMs < 0)
    throw new Error('fork-at-at-ms-must-be-a-nonnegative-integer');
  if (!existsSync(join(source, 'manifest.json'))) throw new Error('fork-at-source-is-not-a-town');
  if (existsSync(target) && readdirSync(target).length > 0)
    throw new Error('fork-at-target-not-empty');
  if (target === source || target.startsWith(`${source}/`))
    throw new Error('fork-at-target-inside-source');
  assertStopped(source);
  const sourceBefore = sourceFingerprint(source);
  const scan = scanSource(source, input.atMs);
  const targetChoice = scan.lastQuiet ?? scan.lastAny;
  if (targetChoice === undefined) throw new Error('fork-at-no-commit-before-at-ms');
  const targetSequence = targetChoice.sequence;
  mkdirSync(target, { recursive: true });
  copyFileSync(join(source, 'manifest.json'), join(target, 'manifest.json'));
  if (existsSync(join(source, 'credentials.json')))
    copyFileSync(join(source, 'credentials.json'), join(target, 'credentials.json'));
  const journalFiles = copyJournalPrefix(source, target, targetSequence);
  const agentFiles = copyAgentPrefix({
    sourceRoot: source,
    targetRoot: target,
    includedTurns: scan.turns,
    targetSequence,
  });
  const mismatches: ForkAtMismatch[] = [];
  if (scan.lastQuiet === undefined)
    mismatches.push({
      kind: 'warning',
      detail: `no quiescent boundary found at or before ${input.atMs}; using commit ${targetSequence} with in-flight turns`,
    });
  else if (scan.lastQuiet.at < input.atMs)
    mismatches.push({
      kind: 'warning',
      detail: `requested ${input.atMs}, nearest quiescent commit is at ${scan.lastQuiet.at} (sequence ${scan.lastQuiet.sequence})`,
    });
  let targetSimulationTime = targetChoice.at;
  let stateRevision: number | undefined;
  let migrationMismatches: ForkAtMismatch[] = [];
  try {
    const runtime = new OpenSocietyRuntime(target);
    try {
      targetSimulationTime = runtime.state.world.clock.now;
      stateRevision = runtime.state.revision;
      if (stateRevision !== targetSequence)
        migrationMismatches.push({
          kind: 'state-revision',
          detail: `current code opened revision ${stateRevision}, expected commit ${targetSequence}`,
        });
      const normalized = normalizeOpenSocietyState(runtime.state, runtime.manifest);
      const diff = diffStatePaths(runtime.state, normalized);
      for (const entry of diff)
        migrationMismatches.push({
          kind: 'normalized-field',
          path: entry.path,
          detail: `current code normalization would change ${entry.path} from ${JSON.stringify(entry.before)} to ${JSON.stringify(entry.after)}`,
        });
      const activeRunning = Object.values(runtime.state.turns ?? {}).filter(
        (turn) => turn.status === 'running',
      );
      if (activeRunning.length > 0)
        migrationMismatches.push({
          kind: 'warning',
          detail: `${activeRunning.length} turns still have status running at commit ${targetSequence}`,
        });
    } finally {
      runtime.close();
    }
  } catch (error) {
    migrationMismatches = [
      {
        kind: 'open-error',
        detail: error instanceof Error ? error.message : String(error),
      },
    ];
    mismatches.push(...migrationMismatches);
    const migration = {
      version: MIGRATION_REPORT_VERSION,
      source,
      sourceSequence: targetSequence,
      requestedAtMs: input.atMs,
      targetSimulationTime: targetSimulationTime,
      applied: false,
      mismatches: migrationMismatches,
    } as const;
    writeFileSync(join(target, 'migration.json'), `${JSON.stringify(migration, null, 2)}\n`, {
      mode: 0o600,
    });
    writeFileSync(
      join(target, 'fork.json'),
      `${JSON.stringify(
        {
          version: FORK_AT_VERSION,
          source,
          sourceSequence: targetSequence,
          sourceHash: targetChoice.hash,
          sourceSimulationTime: targetChoice.at,
          requestedAtMs: input.atMs,
          targetSequence,
          targetSimulationTime,
          code: input.code ?? {},
          journalFiles: journalFiles.files,
          agentFiles: agentFiles.files,
          mismatches,
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
    throw new Error(`fork-at-current-code-cannot-open-archive:${migrationMismatches[0]!.detail}`);
  }
  mismatches.push(...migrationMismatches);
  const after = sourceFingerprint(source);
  if (after !== sourceBefore) throw new Error('fork-at-source-changed');
  const migration = {
    version: MIGRATION_REPORT_VERSION,
    source,
    sourceSequence: targetSequence,
    requestedAtMs: input.atMs,
    targetSimulationTime,
    applied: true,
    mismatches: migrationMismatches,
  };
  writeFileSync(join(target, 'migration.json'), `${JSON.stringify(migration, null, 2)}\n`, {
    mode: 0o600,
  });
  const record: ForkAtRecord = {
    version: FORK_AT_VERSION,
    source,
    sourceDigest: sourceBefore,
    sourceSequence: targetSequence,
    sourceHash: targetChoice.hash,
    sourceSimulationTime: targetChoice.at,
    requestedAtMs: input.atMs,
    targetSequence,
    targetSimulationTime,
    code: input.code ?? {},
    journalFiles: journalFiles.files,
    agentFiles: agentFiles.files,
    mismatches,
  };
  writeFileSync(join(target, 'fork.json'), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  return { ...record, migrationVersion: MIGRATION_REPORT_VERSION };
}

/** Counts the files a fork snapshot contains (for the operator report); excludes fork metadata. */
export function countForkFiles(root: string): number {
  let count = 0;
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && !['fork.json', 'migration.json'].includes(entry.name)) count++;
    }
  };
  walk(root);
  return count;
}

/** A small empty temp directory helper for callers that run the fork command in tests. */
export function makeEmptyForkTarget(prefix = 'archive-fork-at-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}
