/**
 * Lazily load the Track C observer providers.
 *
 * The implementation lives under `observation/` (the read side). Keeping the import dynamic means
 * the resident runtime module graph never includes it; only an observer adapter that explicitly
 * asks gets the analysis. The returned functions are pure reads over the commits the observer has
 * already replayed.
 */
import type {
  BrainCostProvider,
  BrainLayerProvider,
  MoneyFlowProvider,
} from '@aivilization/worker/observation';

export type ObserverProviderSet = {
  readonly moneyFlowProvider: MoneyFlowProvider;
  readonly brainLayerProvider: BrainLayerProvider;
  /** heterogeneous-brain-v1: the brain-cost panel from the operator ledger (W4 §5). */
  readonly brainCostProvider?: BrainCostProvider;
};

export async function observerProviders(root: string): Promise<ObserverProviderSet> {
  const module = await import('../observation/observerProviders');
  return module.createObserverProviders(root);
}
