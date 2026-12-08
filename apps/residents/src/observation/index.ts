/**
 * Operations metadata for the observer: wake and request records, driver and model, traces.
 *
 * This is the second, independent source of the observation context (the first is world facts in
 * `apps/worker/src/openSociety/observation/`). It answers "what did thinking cost", never "what
 * happened in the world"; the two are never merged into one table. Nothing in this directory may
 * be imported by a resident-facing module (`eslint.config.js` enforces it).
 */
export {
  BRAIN_LEDGER_VERSION,
  brainLedgerOfCommits,
  readBrainLedger,
  type BrainLedger,
} from './brainLedger';
export {
  brainLayerOfLedger,
  brainLayerProviderFor,
  createObserverProviders,
  moneyFlowProvider,
  type ObserverProviderSet,
} from './observerProviders';
