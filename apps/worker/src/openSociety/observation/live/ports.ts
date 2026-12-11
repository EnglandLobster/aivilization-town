/**
 * The observer's optional injection ports (Track C integration seam).
 *
 * The live observer derives the document's world layer from committed facts by itself. Two
 * layers belong to another read-side module in Wave 1 and are therefore injected instead of
 * copied:
 *
 * - `moneyFlowProvider` — Track C's five-sector matrix and the balance-of-payments fold.
 * - `brainLayerProvider` — Track C's operations-metadata ACL over wake and request records.
 *
 * Both receive the same context: the target state, the commits up to the target, the window and
 * the town's currency. A caller that does not inject one gets the honest fallback in
 * `fallback.ts`; integration is one assignment, not a rewrite of this module.
 */
import type {
  SocietyBrainLayer,
  SocietyMoneyFlowMatrix,
  SocietyW4BrainCostPanel,
} from '@aivilization/observability';
import type { OpenSocietyCommit, OpenSocietyManifest, OpenSocietyState } from '../../types';

/** What a provider may read. It is a value: a provider must not mutate it. */
export type ObserverProviderContext = {
  readonly manifest: OpenSocietyManifest;
  readonly state: OpenSocietyState;
  /** Committed records up to and including the target, in sequence order. */
  readonly commits: readonly OpenSocietyCommit[];
  readonly window: { readonly from: number; readonly to: number };
  readonly currency: string;
  readonly dayLengthMs: number;
  /** The circulating supply before the window (the founding state's `moneySupply`). */
  readonly openingMoneySupply: number;
};

export type MoneyFlowProvider = (context: ObserverProviderContext) => SocietyMoneyFlowMatrix;

export type BrainLayerProvider = (context: ObserverProviderContext) => SocietyBrainLayer;

/**
 * heterogeneous-brain-v1 (RFC W4 §5): the brain-cost panel from the `brain-ledger-v2` operator
 * ledger, or undefined for a town without brain tiers. Operations metadata, never a world fact.
 */
export type BrainCostProvider = (
  context: ObserverProviderContext,
) => SocietyW4BrainCostPanel | undefined;

/** A commit (`commit`) or a simulation instant (`at`); never both. */
export type ObservationQuery = {
  readonly commit?: number;
  readonly at?: number;
};

export type TownObserverOptions = {
  readonly root: string;
  /**
   * Store a keyframe every N commits (default 50). Positioning is always "nearest keyframe at or
   * before the target, then a deterministic replay", so this only trades memory for replay work.
   */
  readonly keyframeEveryCommits?: number;
  readonly moneyFlowProvider?: MoneyFlowProvider;
  readonly brainLayerProvider?: BrainLayerProvider;
  readonly brainCostProvider?: BrainCostProvider;
};

export type ObserverKeyframeMeta = {
  readonly commit: number;
  readonly at: number;
};

export type ObserverTimeline = {
  readonly commits: number;
  readonly from: number;
  readonly to: number;
  readonly keyframes: readonly ObserverKeyframeMeta[];
};
