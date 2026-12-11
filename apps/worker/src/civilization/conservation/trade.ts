/**
 * W5 block Ⅰ's custody contribution (RFC W5 §4, §6 S12): escrow and goods in transit, folded from
 * the civilization ledger's trade envelopes (`foldInterTownCustody`).
 *
 * The fold is read as of the view's last epoch checkpoint: an envelope is delivered once its
 * `deliverAt` is at or before that checkpoint's `endsAt`. The coordinator computes a new
 * checkpoint's custody over the ledger plus that checkpoint (`civCustodyAt`), so every recorded
 * checkpoint states the custody of its own instant.
 */
import { foldInterTownCustody, type InterTownCustodyFold } from '@aivilization/economy';
import type { CivLedgerRecord } from '@aivilization/sim-core';
import type { CivCustodyContributionPort, CivLedgerView } from '@aivilization/world';
import { civLedgerEnvelopes } from '../civLedger';

/** The instant a view is read at: its last checkpoint's end (0 before the first). */
export function civLedgerViewAsOf(records: readonly CivLedgerRecord[]): number {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index]!;
    if (record.kind === 'epoch') return record.endsAt;
  }
  return 0;
}

/** The full trade fold (escrow and transit by pair too), as of the view's last checkpoint. */
export function tradeCustodyFold(ledger: CivLedgerView): InterTownCustodyFold {
  return foldInterTownCustody(
    civLedgerEnvelopes(ledger.records),
    civLedgerViewAsOf(ledger.records),
  );
}

export const TRADE_CUSTODY: CivCustodyContributionPort = {
  custodyOf(ledger) {
    const fold = tradeCustodyFold(ledger);
    return { escrowCents: fold.escrowCents, travelCents: 0, transit: fold.transit, inJourney: [] };
  },
};
