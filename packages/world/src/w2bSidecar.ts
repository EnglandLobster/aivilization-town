/**
 * The optional W2b world-projection sidecar.
 *
 * Wave 0 froze the ten empty applier families but not a projection field for them, and this block
 * must not edit `projection.ts`. The sidecar is therefore an optional key added to the projection
 * object only when a W2b fact first applies. A legacy town never carries it, so its bytes and replay
 * digest are unchanged; an enabled town persists it like any other projection slice and a replay
 * rebuilds it from the same committed events.
 */
import type {
  CommonsAccessRule,
  NaturalStockLedger,
  MeteredAccessLedger,
} from '@aivilization/premises';
import type { NaturalStockSurvey } from '@aivilization/economy';
import type { WorldProjection } from './projection';

export type W2bCommonsState = {
  readonly stock: NaturalStockLedger;
  readonly access: MeteredAccessLedger;
  readonly surveys: Readonly<Record<string, NaturalStockSurvey>>;
  /** The instant each stock was last settled (additive; absent: settled at founding). */
  readonly settledAt?: Readonly<Record<string, number>>;
  /** Town-enacted commons access rules by parcelId (additive; absent: definition defaults). */
  readonly rules?: Readonly<Record<string, CommonsAccessRule>>;
};

export type W2bProjectionState = {
  readonly commons?: W2bCommonsState;
};

type WorldProjectionWithW2b = WorldProjection & { readonly w2b?: W2bProjectionState };

/** The sidecar, or undefined on every town that never applied a W2b fact. */
export function readW2bProjection(projection: WorldProjection): W2bProjectionState | undefined {
  return (projection as WorldProjectionWithW2b).w2b;
}

/** Write the sidecar; callers pass the previous slice to keep unrelated families untouched. */
export function writeW2bProjection(
  projection: WorldProjection,
  state: W2bProjectionState,
): WorldProjection {
  return { ...projection, w2b: state } as WorldProjectionWithW2b;
}
