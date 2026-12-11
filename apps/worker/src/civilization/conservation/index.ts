/**
 * The civilization conservation frame (W5 Wave 0, RFC W5 §4 CV1–CV5, §6 S12).
 *
 * Civilization custody is the sum of the two blocks' contributions (`conservation/trade.ts`,
 * `conservation/migration.ts`, each a `CivCustodyContributionPort`), folded from the ledger. Each
 * invariant is a pure check over numbers the coordinator reads at an epoch checkpoint; a failure
 * stops the run. Wave 0 registers the frame: both contributions are zero and no check is wired.
 */
import { EMPTY_CIV_CUSTODY, type CivCustodySnapshot } from '@aivilization/sim-core';
import type { CivConservationFailure, CivConservationInvariant } from '@aivilization/economy';
import type { CivCustodyContributionPort, CivLedgerView } from '@aivilization/world';
import { TRADE_CUSTODY } from './trade';
import { MIGRATION_CUSTODY } from './migration';

export const CIV_CUSTODY_CONTRIBUTIONS: readonly CivCustodyContributionPort[] = [
  TRADE_CUSTODY,
  MIGRATION_CUSTODY,
];

/** The civilization's custody: every block's contribution, summed. */
export function civCustodyOf(ledger: CivLedgerView): CivCustodySnapshot {
  let total: CivCustodySnapshot = EMPTY_CIV_CUSTODY;
  for (const port of CIV_CUSTODY_CONTRIBUTIONS) {
    const part = port.custodyOf(ledger);
    const transit: Record<string, number> = { ...total.transit };
    for (const [commodity, quantity] of Object.entries(part.transit))
      transit[commodity] = (transit[commodity] ?? 0) + quantity;
    total = {
      escrowCents: total.escrowCents + part.escrowCents,
      travelCents: total.travelCents + part.travelCents,
      transit,
      inJourney: [...total.inJourney, ...part.inJourney].sort(),
    };
  }
  return total;
}

/** One invariant's check at a checkpoint: named failures, empty when it holds. */
export type CivConservationCheck<TInput> = (input: TInput) => readonly CivConservationFailure[];

/** Which block wires each invariant's check (CV5 is the coordinator's replay and lint). */
export const CIV_CONSERVATION_OWNERS: Readonly<
  Record<CivConservationInvariant, 'trade' | 'migration' | 'coordinator'>
> = { CV1: 'trade', CV2: 'trade', CV3: 'trade', CV4: 'migration', CV5: 'coordinator' };
