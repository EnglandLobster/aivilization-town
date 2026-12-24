/**
 * The two W1 domain ports (W1.2), with in-memory test doubles.
 *
 * A port isolates one changing axis: `LienPort` lets credit ask an asset's owning context whether a
 * pledged asset may move, and `ProcessSessionPort` lets dining (Track B) reserve process capacity
 * without importing Track A's session aggregate. No I/O, no clock, no randomness: the doubles are
 * plain deterministic state, safe in the pure layer.
 *
 * The production implementation is supplied by the owning context when its track lands; nothing in
 * this file decides money, quantities or legality beyond the port's own contract.
 */

/** The result of asking whether an asset may leave its owner's control. */
export type LienDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly reason: 'pledged' | 'below-pledge-value';
      readonly pledgeId: string;
    };

/** One active lien, as the asset's context sees it. */
export type ActiveLien = {
  readonly pledgeId: string;
  readonly assetId: string;
  readonly debtorId: string;
  readonly lenderId: string;
  readonly value: number;
};

/**
 * Asked by the asset's own context before a transfer or a consumption that could take an asset
 * below its pledged value. The context owns the asset rule; credit owns the registration.
 */
export interface LienPort {
  activeLien(assetId: string): ActiveLien | undefined;
  /** `remainingValue` is the value the asset would keep after the move; absent means a full move. */
  mayMove(assetId: string, remainingValue?: number): LienDecision;
}
