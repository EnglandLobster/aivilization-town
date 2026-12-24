/** What a firm owes that has fallen due: its debts, and what waits to be paid for on delivery. */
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
