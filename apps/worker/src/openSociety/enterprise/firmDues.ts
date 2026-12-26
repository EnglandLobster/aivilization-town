/** What a firm owes that has fallen due: its debts, and what waits to be paid for on delivery. */
import type { Obligation } from '@aivilization/agreements';
import { unpaidEarnedCents } from '@aivilization/enterprise';
import { enterprisePartyId } from '@aivilization/world';
import type { OpenSocietyState } from '../types';

export function firmDuesCents(state: OpenSocietyState, enterpriseId: string): number {
  const partyId = enterprisePartyId(enterpriseId);
  const { agreements, world } = state;
  return (agreements?.openObligations ?? []).reduce((sum, id) => {
    const { content, debtorId, creditorId, dueAt, priceCents = 0 } = agreements!.obligations[id]!;
    if (dueAt > world.clock.now) return sum;
    if (content.kind === 'money') return debtorId === partyId ? sum + content.amountCents : sum;
    return creditorId === partyId ? sum + priceCents : sum;
  }, 0);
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
