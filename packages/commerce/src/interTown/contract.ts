/**
 * What becomes of an order between two towns. An offer is sold by the piece until none is left; each
 * order is a contract of its own, whose escrow is exactly `quantity × unitPriceCents`. The seller's
 * town sends it with the next lorry or refuses it the moment it hears of it, so nothing waits past a
 * deadline.
 */
import type { InterTownContractStatus } from './contracts';

/** The legal moves; anything else is a corrupt fact (the applier throws). */
export const INTER_TOWN_CONTRACT_TRANSITIONS: Readonly<
  Record<InterTownContractStatus, readonly InterTownContractStatus[]>
> = {
  accepted: ['dispatched', 'arrived', 'refunded'],
  dispatched: ['settled'],
  arrived: [],
  settled: [],
  refunded: [],
};

export function assertInterTownTransition(
  from: InterTownContractStatus,
  to: InterTownContractStatus,
): void {
  if (!INTER_TOWN_CONTRACT_TRANSITIONS[from].includes(to))
    throw new Error(`inter-town-contract:transition:${from}->${to}`);
}
