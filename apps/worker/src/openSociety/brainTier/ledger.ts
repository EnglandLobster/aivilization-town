/**
 * `brain-ledger-v2`: the operator ledger of heterogeneous-brain-v1 (RFC W4 §4 AC6/AC7, §5).
 *
 * One JSONL file beside the journal (`brain-tier-ledger.jsonl`), never part of it: significant
 * events found in commits (the history the tier function reads), tier changes, promotions and the
 * wakes a runner started with their tier and model. Nothing in the world log, a snapshot or a
 * replay reads this file; deleting it loses only operator metadata, which `recomputeBrainLedger`
 * rebuilds from the journal.
 *
 * Writes are appended after the commit they describe is journalled. A `head` line marks how far
 * the commits were scanned; a ledger behind its journal (a crash between the two writes) is
 * rebuilt from the journal on open, and lines past the journal (a journal recovered shorter) are
 * dropped.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OpenAgentBrainTiersPolicy } from '@aivilization/agent-runtime';
import type { W4SignificantEventKind } from '@aivilization/world';
import { digest } from '../jsonCommitments';
import {
  BRAIN_TIER_LEDGER_FILE,
  BRAIN_TIER_LEDGER_VERSION,
  type BrainLedgerLine,
  type BrainSignificantLedgerLine,
  type BrainTier,
  type BrainTierAssignment,
  type BrainTierBasis,
  type BrainWakeLedgerLine,
} from './contracts';
import type { SignificantHit } from './significance';
import type { BrainTierHistory } from './tier';

/** Commits between two `head` lines when nothing else is written. */
const HEAD_EVERY = 1024;

/** Parses ledger text; a torn last line (a crash mid-append) is ignored. */
export function parseBrainLedger(text: string): BrainLedgerLine[] {
  const lines: BrainLedgerLine[] = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') continue;
    try {
      const line = JSON.parse(raw) as BrainLedgerLine;
      if (line?.version === BRAIN_TIER_LEDGER_VERSION) lines.push(line);
    } catch {
      // A torn final append; every complete line before it stays.
    }
  }
  return lines;
}

export function readBrainLedger(rootDir: string): BrainLedgerLine[] {
  const path = join(rootDir, BRAIN_TIER_LEDGER_FILE);
  return existsSync(path) ? parseBrainLedger(readFileSync(path, 'utf8')) : [];
}

/** The digest naming one policy: a ledger written under other terms is rebuilt, not reused. */
export function brainPolicyDigest(policy: OpenAgentBrainTiersPolicy): string {
  return digest(policy).slice(0, 16);
}

/** The revision a line covers (head, significant, promotion, wake and tier lines). */
const revisionOf = (line: BrainLedgerLine): number =>
  'revision' in line ? (line.revision ?? 0) : 0;

/** The significant-event history folded from ledger lines, in file order. */
export function historyOfLines(
  lines: readonly BrainLedgerLine[],
  townStartAt: number,
): { history: BrainTierHistory; lastSignificantAt: Map<string, number> } {
  const lastSignificantAt = new Map<string, number>();
  for (const line of lines)
    if (line.kind === 'significant')
      lastSignificantAt.set(
        line.residentId,
        Math.max(lastSignificantAt.get(line.residentId) ?? -Infinity, line.at),
      );
  return { history: { lastSignificantAt, townStartAt }, lastSignificantAt };
}

export class BrainTierLedger {
  readonly path: string;
  readonly policyDigest: string;
  private readonly lastSignificantAt: Map<string, number>;
  private readonly lastTier = new Map<string, { tier: BrainTier; overflow: boolean }>();
  private readonly lastRouted = new Map<string, { tier: BrainTier; overflow: boolean }>();
  private scannedThrough: number;
  private sinceHead = 0;
  /** Lines kept in memory for the operator command and tests (bounded by the file itself). */
  private readonly townStartAt: number;

  /**
   * Opens the ledger of `rootDir` for a journal at `journalRevision`. `rebuild` is called when the
   * ledger is behind the journal (or was written under another policy) and returns the
   * significant lines recomputed from the journal; the file is then rewritten from them.
   */
  constructor(input: {
    readonly rootDir: string;
    readonly policy: OpenAgentBrainTiersPolicy;
    readonly townStartAt: number;
    readonly journalRevision: number;
    readonly rebuild: () => readonly BrainSignificantLedgerLine[];
  }) {
    this.path = join(input.rootDir, BRAIN_TIER_LEDGER_FILE);
    this.policyDigest = brainPolicyDigest(input.policy);
    this.townStartAt = input.townStartAt;
    let lines = existsSync(this.path) ? parseBrainLedger(readFileSync(this.path, 'utf8')) : [];
    const heads = lines.filter((line) => line.kind === 'head');
    const samePolicy = heads.every((line) => line.policyDigest === this.policyDigest);
    const covered = lines.reduce((max, line) => Math.max(max, revisionOf(line)), 0);
    const headAt = heads.reduce((max, line) => Math.max(max, line.revision), 0);
    if (!samePolicy || headAt < input.journalRevision) {
      // Behind (or foreign): keep the runner's wake lines up to the journal, recompute the rest.
      const wakes = samePolicy
        ? lines.filter((line) => line.kind === 'wake' && line.revision <= input.journalRevision)
        : [];
      lines = [...input.rebuild(), ...wakes, this.headLine(input.journalRevision)];
      writeFileSync(this.path, lines.map((line) => `${JSON.stringify(line)}\n`).join(''), {
        mode: 0o600,
      });
    } else if (covered > input.journalRevision) {
      // The journal was recovered shorter: drop what it no longer holds.
      lines = lines.filter((line) => revisionOf(line) <= input.journalRevision);
      lines.push(this.headLine(input.journalRevision));
      writeFileSync(this.path, lines.map((line) => `${JSON.stringify(line)}\n`).join(''), {
        mode: 0o600,
      });
    }
    this.lastSignificantAt = historyOfLines(lines, input.townStartAt).lastSignificantAt;
    for (const line of lines)
      if (line.kind === undefined || line.kind === 'tier')
        (line.basis === 'routing' ? this.lastRouted : this.lastTier).set(line.residentId, {
          tier: line.to,
          overflow: line.overflow === true,
        });
    this.scannedThrough = input.journalRevision;
  }

  /** The history the tier function reads (live view; do not keep across commits). */
  get history(): BrainTierHistory {
    return { lastSignificantAt: this.lastSignificantAt, townStartAt: this.townStartAt };
  }

  /** Residents whose last wake-rule evaluation was `tier`, in id order. */
  residentsOnTier(tier: BrainTier): string[] {
    const out: string[] = [];
    for (const [id, last] of this.lastTier) if (last.tier === tier) out.push(id);
    return out.sort();
  }

  /** The last tier recorded for a resident, if any. */
  tierOf(residentId: string): BrainTier | undefined {
    return this.lastTier.get(residentId)?.tier;
  }

  private headLine(revision: number): BrainLedgerLine {
    return {
      version: BRAIN_TIER_LEDGER_VERSION,
      kind: 'head',
      revision,
      policyDigest: this.policyDigest,
    };
  }

  private append(lines: readonly BrainLedgerLine[]): void {
    if (lines.length === 0) return;
    appendFileSync(this.path, lines.map((line) => `${JSON.stringify(line)}\n`).join(''), {
      mode: 0o600,
    });
  }

  /** The significant events of journal commit `revision` at `at` (already journalled). */
  observeCommit(hits: readonly SignificantHit[], revision: number, at: number): void {
    if (revision <= this.scannedThrough) return;
    const lines: BrainLedgerLine[] = hits.map((hit) => ({
      version: BRAIN_TIER_LEDGER_VERSION,
      kind: 'significant',
      residentId: hit.residentId,
      event: hit.event,
      at,
      revision,
    }));
    for (const hit of hits)
      this.lastSignificantAt.set(
        hit.residentId,
        Math.max(this.lastSignificantAt.get(hit.residentId) ?? -Infinity, at),
      );
    this.scannedThrough = revision;
    if (++this.sinceHead >= HEAD_EVERY || lines.length > 0) {
      lines.push(this.headLine(revision));
      this.sinceHead = 0;
    }
    this.append(lines);
  }

  /** Records an evaluation; a line is written only when the tier (or overflow) changed. */
  recordTier(assignment: BrainTierAssignment, revision: number, basis: BrainTierBasis): void {
    const last = basis === 'routing' ? this.lastRouted : this.lastTier;
    const before = last.get(assignment.residentId);
    const overflow = assignment.overflow === true;
    if (before !== undefined && before.tier === assignment.tier && before.overflow === overflow)
      return;
    last.set(assignment.residentId, { tier: assignment.tier, overflow });
    this.append([
      {
        version: BRAIN_TIER_LEDGER_VERSION,
        kind: 'tier',
        residentId: assignment.residentId,
        from: before?.tier ?? null,
        to: assignment.tier,
        reason: assignment.reason,
        at: assignment.at,
        revision,
        ...(overflow ? { overflow: true as const } : {}),
        basis,
      },
    ]);
  }

  recordPromotion(input: {
    readonly residentId: string;
    readonly event: W4SignificantEventKind;
    readonly at: number;
    readonly wakeAt: number;
    readonly revision: number;
  }): void {
    this.append([{ version: BRAIN_TIER_LEDGER_VERSION, kind: 'promotion', ...input }]);
  }

  recordWake(line: Omit<BrainWakeLedgerLine, 'version' | 'kind'>): void {
    this.append([{ version: BRAIN_TIER_LEDGER_VERSION, kind: 'wake', ...line }]);
  }

  /** Marks the scan position (on close), so the next open does not rebuild. */
  close(revision: number): void {
    this.scannedThrough = Math.max(this.scannedThrough, revision);
    this.append([this.headLine(this.scannedThrough)]);
  }
}
