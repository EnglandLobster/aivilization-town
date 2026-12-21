/**
 * Track C — the anti-corruption layer between the write side and the neutral fact stream.
 *
 * This directory is the read side's only code that knows how world events are shaped. Its job is
 * one-way translation: a committed journal record in, a neutral fact stream out. It may read
 * committed records and the published contract; it may not decide anything, write anything, open
 * the town for writing, or be imported by write-side and resident-facing modules.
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
export { partyOf, sectorOfId } from './parties';
export {
  isW1ObservedType,
  translateW1Event,
  W1_OBSERVED_EVENT_TYPES,
  W1_WRAPPER_EVENT_TYPES,
  type W1FactInput,
  type W1TranslateInput,
  type W1TranslateResult,
} from './w1';
export { buildW1Layer, type BuildW1LayerInput, type W1EnterpriseSnapshot } from './w1View';
export {
  isW2aObservedType,
  translateW2aEvent,
  W2A_KNOWN_IGNORED_EVENT_TYPES,
  W2A_OBSERVED_EVENT_TYPES,
  type W2aFactInput,
  type W2aTranslateInput,
  type W2aTranslateResult,
} from './w2a';
export { buildW2aLayer, type BuildW2aLayerInput } from './w2aView';
export {
  isW2bObservedType,
  translateW2bEvent,
  W2B_KNOWN_IGNORED_EVENT_TYPES,
  W2B_OBSERVED_EVENT_TYPES,
  type W2bFactInput,
  type W2bTranslateInput,
  type W2bTranslateResult,
} from './w2b';
