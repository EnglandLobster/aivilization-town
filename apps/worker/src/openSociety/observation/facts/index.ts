/**
 * Track C — the anti-corruption layer between the write side and `observation-facts-v1`.
 *
 * This directory is the read side's only code that knows how world events are shaped. Its job is
 * one-way translation: a committed journal record in, a neutral fact
 * (`@aivilization/observability`'s `observation-facts-v1`) out. It may read committed records and
 * the published contract; it may not decide anything, write anything, open the town for writing,
 * or be imported by write-side and resident-facing modules (`eslint.config.js` enforces the last
 * one).
 *
 * The package exposes this directory through the read-only `@aivilization/worker/observation`
 * subpath. A consumer that is not itself on the read side (the operator CLI) loads it lazily, so
 * the analysis never becomes part of a resident's decision path.
 */
export {
  observationFactsOfCommits,
  readObservationFacts,
  type ObservationFactsResult,
  type ObservationTownContext,
  type ReadObservationFactsOptions,
} from './translate';
export {
  compositionOf,
  createMoneyFlowMatrix,
  observationSectorOf,
  type MoneyComposition,
  type MoneyFlowInput,
  type MoneyMovement,
} from './moneyFlow';
