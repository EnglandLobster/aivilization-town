/**
 * `court-custody-v1` money readings (RFC W3 §4 D4, §6 base debt "custody BoP gap").
 *
 * Custody accounts are domestic circulating accounts: the money they hold is part of the supply, so
 * "money held = money supply" is read with the custody balances included. A custody-enabled town
 * moves escrow into custody as a balanced domestic transfer; a v2b town's "leaves circulation /
 * returns at enforcement" pair is never rewritten on the write side, and this reader reclassifies
 * the pair as domestic custody so observer and BoP reconciliations close inside the window.
 */
import {
  CUSTODY_MONEY_VERSION,
  assertCustodyMoneyReading,
  type CustodyMoneyReading,
  type CustodyReclassification,
} from './custody';

/** One reading per custody account, in id order. */
export function custodyMoneyReadings(
  balances: Readonly<Record<string, number>>,
): readonly CustodyMoneyReading[] {
  return Object.keys(balances)
    .sort()
    .map((custodyId) => {
      const reading: CustodyMoneyReading = {
        version: CUSTODY_MONEY_VERSION,
        custodyId,
        balance: balances[custodyId] ?? 0,
        inMoneySupply: true,
      };
      assertCustodyMoneyReading(reading);
      return reading;
    });
}

/** Money held by every domestic account the caller counted plus every custody account. */
export function moneyHeldWithCustody(input: {
  readonly domesticHeld: number;
  readonly custody: readonly CustodyMoneyReading[];
}): number {
  return input.domesticHeld + input.custody.reduce((sum, reading) => sum + reading.balance, 0);
}

/** The gap between held money (custody included) and the recorded supply; 0 when conserved. */
export function custodyMoneyGap(input: {
  readonly domesticHeld: number;
  readonly custody: readonly CustodyMoneyReading[];
  readonly moneySupply: number;
}): number {
  return moneyHeldWithCustody(input) - input.moneySupply;
}

/** One v2b escrow fact as the read side sees it. */
export type V2bEscrowFact =
  | {
      readonly kind: 'funded';
      readonly factId: string;
      readonly adjudicationId: string;
      readonly amount: number;
    }
  | {
      readonly kind: 'returned';
      readonly factId: string;
      readonly adjudicationId: string;
      readonly amount: number;
    };

/**
 * Pair every v2b funding fact with its enforcement return (when one exists) and reclassify the
 * pair as domestic custody. Only the reader moves; the committed facts are untouched.
 */
export function reclassifyV2bEscrowPairs(
  facts: readonly V2bEscrowFact[],
): readonly CustodyReclassification[] {
  const funded = new Map<string, { factId: string; amount: number }>();
  const returned = new Map<string, string>();
  for (const fact of facts) {
    if (fact.kind === 'funded') {
      const current = funded.get(fact.adjudicationId);
      funded.set(fact.adjudicationId, {
        factId: current?.factId ?? fact.factId,
        amount: (current?.amount ?? 0) + fact.amount,
      });
    } else if (!returned.has(fact.adjudicationId)) returned.set(fact.adjudicationId, fact.factId);
  }
  return [...funded.keys()].sort().map((adjudicationId) => {
    const entry = funded.get(adjudicationId)!;
    const returnFactId = returned.get(adjudicationId);
    return {
      version: CUSTODY_MONEY_VERSION,
      outOfCirculationFactId: entry.factId,
      ...(returnFactId === undefined ? {} : { returnFactId }),
      custodyId: `custody:adjudication:${adjudicationId}`,
      amount: entry.amount,
      readSideOnly: true,
    };
  });
}

/** The v2b escrow still outside the recorded supply that the reclassification restores. */
export function reclassifiedOpenEscrow(entries: readonly CustodyReclassification[]): number {
  return entries
    .filter((entry) => entry.returnFactId === undefined)
    .reduce((sum, entry) => sum + entry.amount, 0);
}
