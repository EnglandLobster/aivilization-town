/**
 * The live observer's Track C providers: the five-sector money map and the brain ledger.
 *
 * Track D1 reserved two injection ports so it never copies Track C's analysis. This module is the
 * one assignment: the observers (`society-observe`, `serve`, `resident-society`) hand these
 * providers to the town observer, and the document's `moneyFlow` / `brains` layers become the real
 * read-side results instead of the honest fallback.
 *
 * Both providers read the commits the observer has already replayed up to its target, so a replay
 * at an older commit cannot include facts or wakes from a later one. Neither writes anything.
 */
import type {
  BrainCostProvider,
  BrainLayerProvider,
  MoneyFlowProvider,
  ObserverProviderContext,
} from '@aivilization/worker/observation';
import { brainCostPanelOfLines, observationFactsOfCommits } from '@aivilization/worker/observation';
import { readBrainLedger } from '@aivilization/worker';
import { brainLedgerOfCommits, type BrainLedger } from './brainLedger';

export type ObserverProviderSet = {
  readonly moneyFlowProvider: MoneyFlowProvider;
  readonly brainLayerProvider: BrainLayerProvider;
  readonly brainCostProvider: BrainCostProvider;
};

/**
 * heterogeneous-brain-v1 (RFC W4 §5): the brain-cost panel from `brain-ledger-v2`, cut at the
 * observer's target revision; undefined for a town without brain tiers.
 */
export function brainCostProviderFor(root: string): BrainCostProvider {
  return (context: ObserverProviderContext) =>
    context.manifest.policy.brainTiers === undefined
      ? undefined
      : brainCostPanelOfLines(readBrainLedger(root), context.state.revision);
}

/** The money map from the same closed-set facts ACL the vitality CLI and the golden sample use. */
export const moneyFlowProvider: MoneyFlowProvider = (context: ObserverProviderContext) =>
  observationFactsOfCommits(context.manifest, context.commits, {
    from: context.window.from,
    to: context.window.to,
  }).context.moneyFlow;

/** Map the operations-metadata ledger onto the published brain-layer contract. */
export function brainLayerOfLedger(ledger: BrainLedger): ReturnType<BrainLayerProvider> {
  return {
    available: ledger.available,
    window: { from: ledger.window.from, to: ledger.window.to },
    residentDays: ledger.residentDays,
    wakes: {
      total: ledger.wakes.total,
      byReason: ledger.wakes.byReason,
      perResidentDay: ledger.wakes.perResidentDay,
    },
    requests: {
      total: ledger.requests.total,
      perResidentDay: ledger.requests.perResidentDay,
      rejected: ledger.requests.rejected,
      rejectionReasons: ledger.requests.rejectionReasons,
    },
    byCategory: ledger.byCategory.map((category) => ({
      category: category.category,
      residentDays: category.residentDays,
      wakes: category.wakes,
      requests: category.requests,
    })),
    ...(ledger.tokens === undefined ? {} : { tokens: { ...ledger.tokens } }),
    extrapolated: false,
    perResident: ledger.perResident.map((row) => ({
      residentId: row.residentId,
      category: row.category,
      wakes: row.wakes,
      requests: row.requests,
    })),
  };
}

/** The brain layer for the observer's target, from the same traces the vitality report reads. */
export function brainLayerProviderFor(root: string): BrainLayerProvider {
  return (context: ObserverProviderContext) =>
    brainLayerOfLedger(
      brainLedgerOfCommits(root, context.manifest, context.commits, {
        from: context.window.from,
        to: context.window.to,
      }),
    );
}

/** Both providers, bound to the town whose traces live under `root`. */
export function createObserverProviders(root: string): ObserverProviderSet {
  return {
    moneyFlowProvider,
    brainLayerProvider: brainLayerProviderFor(root),
    brainCostProvider: brainCostProviderFor(root),
  };
}
