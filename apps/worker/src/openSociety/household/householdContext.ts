import type { OpenSocietyState } from '../types';
import { activeKinOf, activePartnershipsOf, agreementsOf } from './householdRegistry';

/**
 * A bounded, private household preview for Wave 2's `context.ts`. It names only the caller's own
 * active relationships and pending proposal count; agreement amounts, care details and other
 * households are never placed in the normal prompt. The resident can read the exact terms on
 * demand through `household.agreements`.
 *
 * Evidence level: `脚本`.
 */
export type HouseholdContext = {
  readonly partners: readonly { readonly id: string; readonly since: number }[];
  readonly kin: readonly { readonly id: string; readonly members: readonly string[] }[];
  readonly pendingProposals: number;
  readonly activeAgreements: number;
  readonly note: string;
};

export function householdContext(
  state: OpenSocietyState,
  actorId: string,
): HouseholdContext | undefined {
  if (!state.household || !state.households) return undefined;
  const registry = state.households;
  const pending = Object.values(registry.proposals).filter(
    (p) => p.status === 'pending' && p.counterpartId === actorId,
  ).length;
  return {
    partners: activePartnershipsOf(registry, actorId).map((p) => ({
      id: p.memberIds.find((id) => id !== actorId)!,
      since: p.since,
    })),
    kin: activeKinOf(registry, actorId).map((k) => ({
      id: k.id,
      members: k.memberIds.filter((id) => id !== actorId),
    })),
    pendingProposals: pending,
    activeAgreements: agreementsOf(registry, actorId).filter((a) => a.status === 'active').length,
    note: 'Your own household facts; read any exact written figures yourself with household.agreements.',
  };
}
