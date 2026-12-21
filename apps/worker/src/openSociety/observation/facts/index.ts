/**
 * Track C — the anti-corruption layer between the write side and the neutral fact stream.
 *
 * This directory is the read side's only code that knows how world events are shaped. Its job is
 * one-way translation: a committed journal record in, a neutral fact
 * (`@aivilization/observability`'s `observation-facts-v1`/`v2`) out. It may read committed records
 * and the published contract; it may not decide anything, write anything, open the town for
 * writing, or be imported by write-side and resident-facing modules (`eslint.config.js` enforces
 * the last one).
 *
 * `readObservationFacts` keeps the v1 contract byte-for-byte. `readObservationFactsV2` produces the
 * W1 contract, which accepts every v1 fact unchanged and adds the W1 families, the folded
 * `localProduction` the vitality analysis needs, and translates the W1 event vocabulary.
 *
 * The package exposes this directory through the read-only `@aivilization/worker/observation`
 * subpath. A consumer that is not itself on the read side (the operator CLI) loads it lazily, so
 * the analysis never becomes part of a resident's decision path.
 */
export {
  observationFactsOfCommits,
  observationFactsV2OfCommits,
  observationFactsV3OfCommits,
  observationFactsV4OfCommits,
  readObservationFacts,
  readObservationFactsV2,
  readObservationFactsV3,
  readObservationFactsV4,
  readObservationFactsV5,
  observationFactsV5OfCommits,
  type ObservationFactsV5Result,
  // W4 Wave 0 seam: the v6 read (strict superset of v5).
  readObservationFactsV6,
  observationFactsV6OfCommits,
  type ObservationFactsV6Result,
  readObservationFactsV7,
  observationFactsV7OfCommits,
  type ObservationFactsV7Result,
  type ObservationFactsFormat,
  type ObservationFactsResult,
  type ObservationFactsV2Result,
  type ObservationFactsV3Result,
  type ObservationFactsV4Result,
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
