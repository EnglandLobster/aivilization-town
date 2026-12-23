import type { OpenSocietyState } from '../types';
import { activePartnershipsOf, kinOf } from './householdRegistry';

/** The caller's own couple and relatives, for their brief. */
export function householdContext(state: OpenSocietyState, actorId: string) {
  if (!state.household || !state.households) return undefined;
  const registry = state.households;
  return {
    partners: activePartnershipsOf(registry, actorId).map((p) => ({
      id: p.memberIds.find((id) => id !== actorId)!,
      since: p.since,
    })),
    kin: kinOf(registry, actorId).map((k) => ({
      id: k.id,
      members: k.memberIds.filter((id) => id !== actorId),
    })),
  };
}
