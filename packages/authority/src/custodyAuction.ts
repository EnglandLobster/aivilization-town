/**
 * `court-custody-v1`: the judicial auction ladder (RFC W3 §4 D4).
 *
 * The ladder is the custody account's only way to turn property into money. Every step is a public
 * listing at a fixed ask; a buyer who pays the ask while the step is open buys at that price, and
 * the price is the committed fact. When a step's listing window passes unsold, the next step lowers
 * the ask by the agreed basis points, never below the floor; a step at the floor that passes unsold
 * withdraws the listing (no sale). The code never values the asset: the start and the floor are the
 * listing party's own terms.
 */
import {
  assertJudicialAuctionTerms,
  type JudicialAuctionReading,
  type JudicialAuctionTerms,
} from './custody';
import type { CustodyDecision } from './custodyLedger';

const ok = <T>(value: T): CustodyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): CustodyDecision<T> => ({ accepted: false, reason });

/** The opening listing of a valid ladder. */
export function listJudicialAuction(
  terms: JudicialAuctionTerms,
  at: number,
): CustodyDecision<JudicialAuctionReading> {
  try {
    assertJudicialAuctionTerms(terms);
  } catch (error) {
    return no(error instanceof Error ? error.message : 'invalid-judicial-auction-terms');
  }
  if (!Number.isSafeInteger(at) || at < 0) return no('auction:at');
  return ok({
    auctionId: terms.auctionId,
    status: 'listed',
    askPrice: terms.startingPrice,
    listedAt: at,
  });
}

/** True while the current step may still be bought. */
export function auctionStepOpen(
  terms: JudicialAuctionTerms,
  reading: JudicialAuctionReading,
  at: number,
): boolean {
  return (
    (reading.status === 'listed' || reading.status === 'lowered') &&
    at >= reading.listedAt &&
    at < reading.listedAt + terms.listingWindowMs
  );
}

/** The ask one step below `ask`, rounded down to a whole unit and never below the floor. */
export function nextAuctionAsk(terms: JudicialAuctionTerms, ask: number): number {
  const lowered = Math.floor((ask * (10_000 - terms.stepBps)) / 10_000);
  return Math.max(terms.floorPrice, lowered);
}

/**
 * Lower (or withdraw) a step whose window has passed unsold. The next listing starts exactly at the
 * previous window's end, so settling one window at a time and several at once give the same steps.
 */
export function lowerJudicialAuction(
  terms: JudicialAuctionTerms,
  reading: JudicialAuctionReading,
  at: number,
): CustodyDecision<JudicialAuctionReading> {
  if (reading.status !== 'listed' && reading.status !== 'lowered') return no('auction:not-listed');
  const windowEnd = reading.listedAt + terms.listingWindowMs;
  if (at < windowEnd) return no('auction:window-open');
  if (reading.askPrice <= terms.floorPrice)
    return ok({ ...reading, status: 'withdrawn', listedAt: windowEnd });
  return ok({
    auctionId: reading.auctionId,
    status: 'lowered',
    askPrice: nextAuctionAsk(terms, reading.askPrice),
    listedAt: windowEnd,
  });
}

/** A buyer pays the current ask while the step is open. */
export function sellJudicialAuction(
  terms: JudicialAuctionTerms,
  reading: JudicialAuctionReading,
  input: { readonly bid: number; readonly at: number },
): CustodyDecision<JudicialAuctionReading> {
  if (reading.status !== 'listed' && reading.status !== 'lowered') return no('auction:not-listed');
  if (!auctionStepOpen(terms, reading, input.at)) return no('auction:step-closed');
  if (
    !(typeof input.bid === 'number' && Number.isFinite(input.bid)) ||
    input.bid < reading.askPrice
  )
    return no('auction:bid-below-ask');
  return ok({ ...reading, status: 'sold', soldPrice: reading.askPrice, soldAt: input.at });
}

/** Every window boundary in (from, to] the ladder crosses unsold, as successive readings. */
export function settleAuctionWindows(
  terms: JudicialAuctionTerms,
  reading: JudicialAuctionReading,
  to: number,
): readonly JudicialAuctionReading[] {
  const steps: JudicialAuctionReading[] = [];
  let current = reading;
  while (current.status === 'listed' || current.status === 'lowered') {
    const next = lowerJudicialAuction(terms, current, to);
    if (!next.accepted) break;
    steps.push(next.value);
    current = next.value;
  }
  return steps;
}
