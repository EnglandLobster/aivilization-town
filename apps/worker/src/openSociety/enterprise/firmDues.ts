/** Cash reserved before the owners take anything: all money debts, and what waits to be paid for on delivery. */
import { outstandingLoanDebt } from '@aivilization/credit';
import type { Obligation } from '@aivilization/agreements';
import { unpaidEarnedCents } from '@aivilization/enterprise';
import { enterprisePartyId } from '@aivilization/world';
import type { OpenSocietyState } from '../types';

export function firmDuesCents(state: OpenSocietyState, enterpriseId: string): number {
  const partyId = enterprisePartyId(enterpriseId);
  const { agreements, world } = state;
  const firm = world.enterprises[enterpriseId];
  const bank = Object.values(world.bank?.loans ?? {})
    .filter(
      (l) => l.borrowerAgentId === partyId && (l.status === 'active' || l.status === 'defaulted'),
    )
    .reduce((sum, l) => sum + Math.ceil(outstandingLoanDebt(l)), 0);
  const statutory =
    (firm?.sectorTaxArrearsCents ?? 0) +
    (world.socialInsurance?.firmArrearsCents[enterpriseId] ?? 0);
  return (
    bank +
    statutory +
    (agreements?.openObligations ?? []).reduce((sum, id) => {
      const { content, debtorId, creditorId, dueAt, priceCents = 0 } = agreements!.obligations[id]!;
      if (content.kind === 'money') return debtorId === partyId ? sum + content.amountCents : sum;
      return dueAt <= world.clock.now && creditorId === partyId ? sum + priceCents : sum;
    }, 0)
  );
}

/** A payday still to come with nothing owed on it: no debt of anybody's, only a date. */
export const isQuietPayday = (
  state: OpenSocietyState,
  { content, creditorId, status }: Obligation,
): boolean =>
  content.kind === 'wages' &&
  status === 'open' &&
  wagesOwedCents(state, content.enterpriseId, creditorId) === 0;

/** What a firm still owes somebody for work they have done. */
export const wagesOwedCents = (
  { world }: OpenSocietyState,
  enterpriseId: string,
  workerId: string,
): number =>
  Object.values(world.enterprises[enterpriseId]?.earnedPayroll?.claims ?? {})
    .filter(({ actorId }) => actorId === workerId)
    .reduce((sum, claim) => sum + unpaidEarnedCents(claim), 0);

/** Death or departure must not free assets backing a firm's debts. */
export function firmReservesOnExit(
  state: OpenSocietyState,
  id: string,
): Readonly<Record<string, number>> {
  const reserves: Record<string, number> = {};
  for (const firm of Object.values(state.world.enterprises)) {
    if (firm.status === 'closed' || (firm.ownerAgentId !== id && !firm.ownershipShares?.[id]))
      continue;
    const party = enterprisePartyId(firm.enterpriseId);
    const cover = Object.values(state.agreements?.certificates?.series ?? {}).some(
      (s) =>
        s.issuerId === party &&
        s.status === 'open' &&
        s.kind === 'policy' &&
        s.unitsSold &&
        s.coverUntil! > state.world.clock.now,
    );
    const owed = firmDuesCents(state, firm.enterpriseId);
    const frozen = cover || (firm.bankruptcy !== undefined && firm.bankruptcy.phase !== 'done');
    if (frozen || owed > 0) reserves[firm.enterpriseId] = frozen ? firm.balance : owed;
  }
  return reserves;
}
