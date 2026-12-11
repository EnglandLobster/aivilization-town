/**
 * The envelope router (W5 Wave 0, RFC W5 D2–D3, §6 S12): which envelopes a town receives in an
 * epoch, in delivery order. Pure.
 *
 * Epoch k covers `(T_k, T_k + E]`. Every kind's latency is at least E (CF1), so an envelope sent in
 * epoch k is delivered in a later epoch, and towns may advance one epoch in any order.
 */
import { compareCivDelivery, type CivEnvelope } from '@aivilization/sim-core';

/** `(from, to]` of epoch `epoch` (0-based) from the civilization start. */
export function epochWindow(
  startsAt: number,
  epochMs: number,
  epoch: number,
): { readonly from: number; readonly to: number } {
  return { from: startsAt + epoch * epochMs, to: startsAt + (epoch + 1) * epochMs };
}

/** The envelopes addressed to `townId` whose `deliverAt` falls in `(from, to]`, delivery-ordered. */
export function deliveriesFor(
  pending: readonly CivEnvelope[],
  townId: string,
  window: { readonly from: number; readonly to: number },
): CivEnvelope[] {
  return pending
    .filter(
      (envelope) =>
        envelope.toTown === townId &&
        envelope.deliverAt > window.from &&
        envelope.deliverAt <= window.to,
    )
    .sort(compareCivDelivery);
}
