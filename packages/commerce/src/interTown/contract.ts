/**
 * The inter-town contract state machine (W5 block Ⅰ, RFC W5 D7, §2 `commerce`). Pure decisions over
 * numbers the world hands in; no clock, no I/O, no catalogue.
 *
 * One offer is taken whole by one buyer (v1). The escrow is exactly `quantity × unitPriceCents`. A
 * contract is dispatched at most once, from the seller's freight station, within the line's daily
 * freight capacity in that direction, before its ship-by instant; afterwards the deadline cadence
 * records the default and the escrow returns. The code never matches, prices or whitelists goods.
 */
import { refusal } from '@aivilization/sim-core';
import { roundCents } from '@aivilization/economy';
import type {
  InterTownContract,
  InterTownContractStatus,
  InterTownTradeRefusalReason,
} from './contracts';

export type InterTownDecision =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly reason: InterTownTradeRefusalReason };

const ok: InterTownDecision = { accepted: true };
const no = (reason: InterTownTradeRefusalReason): InterTownDecision => ({
  accepted: false,
  reason,
});

/** The legal moves; anything else is a corrupt fact (the applier throws). */
export const INTER_TOWN_CONTRACT_TRANSITIONS: Readonly<
  Record<InterTownContractStatus, readonly InterTownContractStatus[]>
> = {
  posted: ['accepted'],
  accepted: ['dispatched', 'arrived', 'defaulted', 'refunded'],
  dispatched: ['settled'],
  arrived: [],
  settled: [],
  defaulted: [],
  refunded: [],
};

export function assertInterTownTransition(
  from: InterTownContractStatus,
  to: InterTownContractStatus,
): void {
  if (!INTER_TOWN_CONTRACT_TRANSITIONS[from].includes(to))
    throw new Error(`inter-town-contract:transition:${from}->${to}`);
}

/** What a board entry is to the buyer's town. */
export type InterTownBoardStatus = 'open' | 'withdrawn' | 'taken';

/** The seller-side contracts still waiting to ship whose deadline has passed at `at`, by id. */
export function interTownContractsPastDeadline<
  TContract extends Pick<InterTownContract, 'contractId' | 'status' | 'shipBy'>,
>(contracts: readonly TContract[], at: number): TContract[] {
  return contracts
    .filter((contract) => contract.status === 'accepted' && contract.shipBy < at)
    .sort((left, right) => (left.contractId < right.contractId ? -1 : 1));
}
