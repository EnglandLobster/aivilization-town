/**
 * `attribute-reveal-v1`: when a hidden quality value becomes known (W2a Track K, RFC §4 D3).
 *
 * The timing set is frozen: `on-use` (a person experiences the batch and learns it themselves) and
 * `on-inspection` (a short on-site step that requires the inspector and the batch to be at the same
 * place). A remote order can never inspect: the whole point of the second timing is presence, and
 * an inspection without the goods is not an inspection. The decision is pure; the world handler
 * records the accepted fact.
 */
import type { AttributeRevealTiming } from '@aivilization/economy';

export const ATTRIBUTE_REVEAL_POLICY_VERSION = 'attribute-reveal-v1' as const;
export type AttributeRevealPolicyVersion = typeof ATTRIBUTE_REVEAL_POLICY_VERSION;

export type AttributeRevealRequest = {
  readonly timing: AttributeRevealTiming;
  readonly actorId: string;
  /** Where the inspector stands; absent means the request cannot prove presence. */
  readonly actorPlaceId?: string;
  /** Where the batch currently is; absent means presence cannot be proven. */
  readonly batchPlaceId?: string;
  /** A remote order never counts as presence, even if the actor names a place. */
  readonly remoteOrder?: boolean;
};

export type AttributeRevealDecision =
  | {
      readonly accepted: true;
      readonly timing: AttributeRevealTiming;
      readonly revealedToId: string;
    }
  | { readonly accepted: false; readonly reason: string };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/**
 * Decide one reveal. `on-use` always reveals to the actor (their own experience); `on-inspection`
 * needs a non-remote request and both places equal.
 */
export function decideAttributeReveal(request: AttributeRevealRequest): AttributeRevealDecision {
  if (!isName(request.actorId)) return { accepted: false, reason: 'reveal-actor-missing' };
  if (request.timing === 'on-use')
    return { accepted: true, timing: request.timing, revealedToId: request.actorId };
  if (request.timing === 'on-inspection') {
    if (request.remoteOrder === true)
      return { accepted: false, reason: 'remote-order-cannot-inspect' };
    if (!isName(request.actorPlaceId) || !isName(request.batchPlaceId))
      return { accepted: false, reason: 'inspection-needs-presence' };
    if (request.actorPlaceId !== request.batchPlaceId)
      return { accepted: false, reason: 'inspector-not-at-batch' };
    return { accepted: true, timing: request.timing, revealedToId: request.actorId };
  }
  return { accepted: false, reason: 'reveal-timing-unknown' };
}
