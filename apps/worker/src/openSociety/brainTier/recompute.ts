/**
 * AC6: the operator ledger recomputed from the journal alone.
 *
 * Replays a town's journal from genesis (read-only, no writer lock: `forEachCommittedRecord`),
 * finds the significant events of every commit with the same pure function the live runtime uses,
 * and re-evaluates every recorded tier line on the committed state and history at its revision.
 * The audit counts disagreements; a correct ledger has zero.
 */
import type { OpenAgentBrainTiersPolicy } from '@aivilization/agent-runtime';
import { forEachCommittedRecord } from '../journal';
import { applyOpenSocietyCommit, CommitLineage, initialOpenSocietyState } from '../state';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import {
  BRAIN_TIER_LEDGER_VERSION,
  type BrainLedgerLine,
  type BrainSignificantLedgerLine,
  type BrainTierLedgerLine,
} from './contracts';
import { readBrainLedger } from './ledger';
import { significantEventsOf } from './significance';
import { brainTierOf, routedBrainTierOf, type BrainTierHistory } from './tier';

export type BrainLedgerAudit = {
  readonly commits: number;
  readonly significant: { readonly recorded: number; readonly recomputed: number };
  readonly significantMismatches: number;
  readonly tierLinesChecked: number;
  readonly tierMismatches: number;
  readonly firstMismatch?: string;
};

const keyOf = (line: BrainSignificantLedgerLine) =>
  `${line.revision}|${line.residentId}|${line.event}|${line.at}`;

/**
 * Replays the journal, calling `visit` with every committed state (after commit `revision`) and
 * the history folded so far, and returns the significant lines it found.
 */
export function replayBrainSignificance(input: {
  readonly rootDir: string;
  readonly manifest: OpenSocietyManifest;
  readonly policy: OpenAgentBrainTiersPolicy;
  readonly throughRevision?: number;
  readonly visit?: (state: OpenSocietyState, history: BrainTierHistory) => void;
}): BrainSignificantLedgerLine[] {
  const { manifest, policy } = input;
  let state = initialOpenSocietyState(manifest);
  const lineage = new CommitLineage();
  const lastSignificantAt = new Map<string, number>();
  const history: BrainTierHistory = { lastSignificantAt, townStartAt: state.world.clock.now };
  const found: BrainSignificantLedgerLine[] = [];
  input.visit?.(state, history);
  const through = input.throughRevision ?? Infinity;
  forEachCommittedRecord(input.rootDir, (commit) => {
    if (commit.sequence > through) return;
    const hits = significantEventsOf({ before: state, effects: commit, policy });
    state = applyOpenSocietyCommit(state, commit, { lineage });
    lineage.accept();
    for (const hit of hits) {
      found.push({
        version: BRAIN_TIER_LEDGER_VERSION,
        kind: 'significant',
        residentId: hit.residentId,
        event: hit.event,
        at: commit.at,
        revision: commit.sequence,
      });
      lastSignificantAt.set(
        hit.residentId,
        Math.max(lastSignificantAt.get(hit.residentId) ?? -Infinity, commit.at),
      );
    }
    input.visit?.(state, history);
  });
  return found;
}

/** Compares a ledger with its recomputation from the journal (AC6: zero disagreements). */
export function auditBrainLedger(input: {
  readonly rootDir: string;
  readonly manifest: OpenSocietyManifest;
  readonly lines?: readonly BrainLedgerLine[];
}): BrainLedgerAudit {
  const policy = input.manifest.policy.brainTiers;
  if (policy === undefined) throw new Error('brain-tiers-not-enabled');
  const lines = input.lines ?? readBrainLedger(input.rootDir);
  const tierLines = new Map<number, BrainTierLedgerLine[]>();
  for (const line of lines)
    if (line.kind === undefined || line.kind === 'tier') {
      const revision = line.revision ?? 0;
      const list = tierLines.get(revision) ?? [];
      list.push(line);
      tierLines.set(revision, list);
    }
  let tierLinesChecked = 0;
  let tierMismatches = 0;
  let firstMismatch: string | undefined;
  let commits = 0;
  const recomputed = replayBrainSignificance({
    rootDir: input.rootDir,
    manifest: input.manifest,
    policy,
    visit: (state, history) => {
      commits = state.revision;
      for (const line of tierLines.get(state.revision) ?? []) {
        tierLinesChecked++;
        const again =
          line.basis === 'routing'
            ? routedBrainTierOf({
                residentId: line.residentId,
                state,
                policy,
                at: line.at,
                history,
              })
            : brainTierOf({ residentId: line.residentId, policy, at: line.at, state, history });
        const same =
          again !== undefined &&
          again.tier === line.to &&
          again.reason === line.reason &&
          (again.overflow === true) === (line.overflow === true);
        if (!same) {
          tierMismatches++;
          firstMismatch ??= `tier:${line.revision}:${line.residentId}:${line.to}->${again?.tier}`;
        }
      }
    },
  });
  const recorded = lines.filter(
    (line): line is BrainSignificantLedgerLine => line.kind === 'significant',
  );
  const recordedKeys = new Set(recorded.map(keyOf));
  const recomputedKeys = new Set(recomputed.map(keyOf));
  let significantMismatches = 0;
  for (const key of recomputedKeys)
    if (!recordedKeys.has(key)) {
      significantMismatches++;
      firstMismatch ??= `significant-missing:${key}`;
    }
  for (const key of recordedKeys)
    if (!recomputedKeys.has(key)) {
      significantMismatches++;
      firstMismatch ??= `significant-extra:${key}`;
    }
  return {
    commits,
    significant: { recorded: recorded.length, recomputed: recomputed.length },
    significantMismatches,
    tierLinesChecked,
    tierMismatches,
    ...(firstMismatch === undefined ? {} : { firstMismatch }),
  };
}
