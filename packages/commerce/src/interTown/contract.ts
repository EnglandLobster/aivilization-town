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

/** The escrow of a whole-unit quantity at an integer unit price; `undefined` when not exact. */
export function interTownEscrowCents(quantity: number, unitPriceCents: number): number | undefined {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return undefined;
  if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents <= 0) return undefined;
  const escrow = quantity * unitPriceCents;
  return Number.isSafeInteger(escrow) ? escrow : undefined;
}

/** Trunk freight: weight × distance × cents per kg·km, rounded to the cent (half to even). */
export function interTownFreightCents(
  weightKg: number,
  distanceKm: number,
  feePerKgKm: number,
): number {
  return roundCents(weightKg * distanceKm * feePerKgKm);
}

/** The first departure at or after `at` (departures are minutes after the civilization's midnight). */
export function nextInterTownDepartureAt(input: {
  readonly departures: readonly number[];
  readonly at: number;
  readonly startsAt: number;
  readonly dayLengthMs: number;
}): number {
  const minuteMs = input.dayLengthMs / 1440;
  const dayStart =
    input.startsAt +
    Math.floor((input.at - input.startsAt) / input.dayLengthMs) * input.dayLengthMs;
  for (const day of [dayStart, dayStart + input.dayLengthMs])
    for (const minute of input.departures) {
      const departs = day + Math.round(minute * minuteMs);
      if (departs >= input.at) return departs;
    }
  throw new Error('inter-town-departures:empty');
}

/** The day a departure belongs to (capacity is counted per line, direction and day). */
export function interTownServiceDay(at: number, startsAt: number, dayLengthMs: number): number {
  return Math.floor((at - startsAt) / dayLengthMs);
}

/** Posting an offer: whole units, an exact escrow, a shippable good and a line to every town. */
export function decideInterTownOffer(input: {
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly shipWithinMs: number;
  readonly unitWeightKg: number | undefined;
  readonly toTowns: readonly string[];
  readonly reachable: ReadonlySet<string>;
}): InterTownDecision {
  if (interTownEscrowCents(input.quantity, input.unitPriceCents) === undefined)
    return no('trade:payload');
  if (!Number.isSafeInteger(input.shipWithinMs) || input.shipWithinMs <= 0)
    return no('trade:payload');
  if (input.unitWeightKg === undefined || !(input.unitWeightKg > 0))
    return no(refusal('trade:commodity-unweighable'));
  if (input.toTowns.length === 0 || input.toTowns.some((town) => !input.reachable.has(town)))
    return no(refusal('trade:route-unknown'));
  return ok;
}

/** What a board entry is to the buyer's town. */
export type InterTownBoardStatus = 'open' | 'withdrawn' | 'taken';

/** Accepting from the board: the buyer's cash must cover the whole escrow now. */
export function decideInterTownAccept(input: {
  readonly status: InterTownBoardStatus | undefined;
  readonly sellerId: string | undefined;
  readonly buyerId: string;
  readonly expiresAt?: number;
  readonly at: number;
  readonly escrowCents: number;
  readonly buyerCashCents: number;
}): InterTownDecision {
  if (input.status === undefined) return no(refusal('trade:offer-unknown'));
  if (input.status === 'withdrawn') return no(refusal('trade:offer-withdrawn'));
  if (input.status === 'taken') return no(refusal('trade:offer-taken'));
  if (input.expiresAt !== undefined && input.at > input.expiresAt)
    return no(refusal('trade:offer-expired'));
  if (input.sellerId === input.buyerId) return no('trade:not-the-buyer');
  if (input.buyerCashCents < input.escrowCents) return no(refusal('trade:escrow-insufficient'));
  return ok;
}

/**
 * The seller's town receiving an acceptance: only an open offer of its own, before it expires, is
 * taken; otherwise the acceptance is refused and the escrow goes back.
 */
export function decideInterTownAcceptanceAtSeller(input: {
  readonly offerStatus: 'open' | 'withdrawn' | 'taken' | undefined;
  readonly expiresAt?: number;
  readonly acceptedAt: number;
}): InterTownDecision {
  if (input.offerStatus === undefined) return no(refusal('trade:offer-unknown'));
  if (input.offerStatus === 'withdrawn') return no(refusal('trade:offer-withdrawn'));
  if (input.offerStatus === 'taken') return no(refusal('trade:offer-taken'));
  if (input.expiresAt !== undefined && input.acceptedAt > input.expiresAt)
    return no(refusal('trade:offer-expired'));
  return ok;
}

/** Dispatching one contract (the seller, at the station, with the goods and the freight). */
export function decideInterTownShipment(input: {
  readonly contract: Pick<InterTownContract, 'sellerId' | 'status' | 'quantity' | 'shipBy'>;
  readonly actorId: string;
  readonly at: number;
  readonly atFreightStation: boolean;
  readonly stockQuantity: number;
  readonly weightKg: number;
  readonly capacityUsedKg: number;
  readonly dailyCapacityKg: number;
  readonly freightCents: number;
  readonly sellerCashCents: number;
}): InterTownDecision {
  if (input.contract.sellerId !== input.actorId) return no('trade:not-the-seller');
  if (input.contract.status === 'dispatched' || input.contract.status === 'settled')
    return no('trade:already-dispatched');
  if (input.contract.status === 'defaulted') return no('trade:deadline-passed');
  if (input.contract.status !== 'accepted') return no(refusal('trade:offer-unknown'));
  if (input.at > input.contract.shipBy) return no('trade:deadline-passed');
  if (!input.atFreightStation) return no('trade:not-at-freight-station');
  if (input.stockQuantity < input.contract.quantity) return no(refusal('trade:stock-short'));
  if (input.capacityUsedKg + input.weightKg > input.dailyCapacityKg)
    return no(refusal('trade:over-capacity'));
  if (input.sellerCashCents < input.freightCents) return no('trade:freight-unaffordable');
  return ok;
}

/** The seller-side contracts still waiting to ship whose deadline has passed at `at`, by id. */
export function interTownContractsPastDeadline<
  TContract extends Pick<InterTownContract, 'contractId' | 'status' | 'shipBy'>,
>(contracts: readonly TContract[], at: number): TContract[] {
  return contracts
    .filter((contract) => contract.status === 'accepted' && contract.shipBy < at)
    .sort((left, right) => (left.contractId < right.contractId ? -1 : 1));
}
