/**
 * Track D1 — the observer's live view: `society-observation-v1` frames from committed facts.
 *
 * This directory builds the observer DTO (people and activity stages, places and foot traffic,
 * the five-sector money map, the brain layer, one resident's day) from the fact stream and the
 * body's activity stages. It is read-only: no writes, no town lock, no decision, and no resident
 * surface may import it (`eslint.config.js` enforces that).
 *
 * Quoting rules it must keep: a person's place and stage come from committed facts and body
 * stages, never from a model's account of itself; original words are quoted with the fact they
 * belong to and never paraphrased into state.
 *
 * The seam is deliberately empty in W0; D1 lands its frames, routes and keyframes here without
 * editing resident context, tools or prompts.
 *
 * Integration: `createTownObserver({ root })` reads `manifest.json` and complete journal records
 * with no writer lock. Track C's money-flow and brain-layer modules are injected as
 * `moneyFlowProvider` / `brainLayerProvider`; without them the document carries the honest
 * fallback in `fallback.ts`.
 */
export { TownObserver, createTownObserver } from './service';
export {
  brainCostPanelOfLines,
  buildW4FiscalPanel,
  buildW4Layer,
  buildW4MoneyPanel,
} from './w4Layer';
export type {
  BrainCostProvider,
  BrainLayerProvider,
  MoneyFlowProvider,
  ObservationQuery,
  ObserverKeyframeMeta,
  ObserverProviderContext,
  ObserverTimeline,
  TownObserverOptions,
} from './ports';
export {
  observerCurrency,
  observerDayLengthMs,
  observerDefinition,
  observerManifestDigest,
  observerPolicyVersions,
  readObserverManifest,
} from './source';
export type {
  ObservationCounters,
  ObservationInteraction,
  ObservationKeyframe,
  ObservationLedgerLine,
  ObservationTransition,
} from './history';
export { countyMembers, createCountyReader, readCountyAtlas } from './county';
