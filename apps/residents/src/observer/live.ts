/**
 * The live server's only bridge to the restricted read side.
 *
 * `server.ts` is a resident-adapter composition point and may not import the observation entry
 * point directly (AGENTS.md §2.4). This file lives in the observer adapter directory, which is
 * allowed to read it, and exposes just the factory and the provider types to the listener.
 */
import {
  createTownObserver,
  type BrainLayerProvider,
  type MoneyFlowProvider,
  type TownObserver,
} from '@aivilization/worker/observation';

export type { BrainLayerProvider, MoneyFlowProvider, TownObserver };

export function createLiveObserver(options: {
  readonly root: string;
  readonly moneyFlowProvider?: MoneyFlowProvider;
  readonly brainLayerProvider?: BrainLayerProvider;
}): TownObserver {
  return createTownObserver(options);
}
