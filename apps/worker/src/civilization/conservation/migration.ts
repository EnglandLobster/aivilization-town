/**
 * W5 block Ⅱ's custody contribution (RFC W5 §4 CV1/CV4, §6 S12): travel cash and people in
 * journey, folded from the civilization ledger alone.
 *
 * A journey is in custody from its departure (the envelope is carried by the departure fact) until
 * its `deliverAt`, when the cash is credited at the destination. So at an instant `at`, custody is
 * exactly the `migration.journey` and `people.money` envelopes sent at or before `at` and not yet
 * delivered. `custodyOf` reads that at the latest epoch checkpoint of the view;
 * `migrationCustodyAt` takes the instant explicitly (the coordinator computes a checkpoint's custody
 * before the checkpoint record exists).
 */
import {
  EMPTY_CIV_CUSTODY,
  type CivCustodySnapshot,
  type CivLedgerRecord,
} from '@aivilization/sim-core';
import type { TownMailPayload } from '@aivilization/society';
import type { CivCustodyContributionPort, CivLedgerView } from '@aivilization/world';

type JourneyPayload = {
  readonly journey?: { readonly actorId?: string; readonly cashCents?: number };
};

export function migrationCustodyAt(
  records: readonly CivLedgerRecord[],
  at: number,
): CivCustodySnapshot {
  let travelCents = 0;
  const inJourney: string[] = [];
  for (const record of records) {
    if (record.kind !== 'envelope') continue;
    const envelope = record.envelope;
    if (envelope.sentAt > at || envelope.deliverAt <= at) continue;
    if (envelope.kind === 'people.money')
      travelCents += (envelope.payload as TownMailPayload['people.money']).amountCents;
    if (envelope.kind !== 'migration.journey') continue;
    const journey = (envelope.payload as JourneyPayload).journey;
    travelCents += journey?.cashCents ?? 0;
    if (journey?.actorId !== undefined) inJourney.push(journey.actorId);
  }
  return { ...EMPTY_CIV_CUSTODY, travelCents, inJourney: inJourney.sort() };
}

export const MIGRATION_CUSTODY: CivCustodyContributionPort = {
  custodyOf: (ledger: CivLedgerView) => {
    const last = [...ledger.records].reverse().find((record) => record.kind === 'epoch');
    return last === undefined ? EMPTY_CIV_CUSTODY : migrationCustodyAt(ledger.records, last.endsAt);
  },
};
