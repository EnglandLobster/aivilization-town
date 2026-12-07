import type { OpenSocietyState } from '../types';
import {
  compareNearbyPresence,
  type NearbyPerson,
  type NearbyPresenceIndex,
  type NearbyView,
} from './nearbyTypes';

/**
 * Stage 2 presence index (`resident-nearby-v1`). Wave 0 is a pure skeleton: the index is derived
 * from each resident's committed `presence` record, and a look reads only the IDs at one place.
 *
 * Track T1 fills only these functions; no world event, reducer or capability is added elsewhere.
 * Because the index is a pure function of committed resident facts, replay reproduces it exactly.
 *
 * Evidence level: `脚本`.
 */

/** Wave 0: no snapshot carries a presence record yet, so the index stays empty. */
export function presenceIndexAfter(state: OpenSocietyState): NearbyPresenceIndex {
  return state.presenceIndex ?? { version: 'resident-nearby-v1', byLocation: {} };
}

/**
 * People at one place, capped, in arrival order. Wave 0 returns nothing; T1 sorts the index's IDs
 * by `presence.arrivedAt` (ties by ID) and fills the view from derived facts.
 */
export function nearbyAt(state: OpenSocietyState, locationId: string): NearbyView | undefined {
  const index = presenceIndexAfter(state);
  const ids = index.byLocation[locationId];
  if (ids === undefined) return undefined;
  const people: NearbyPerson[] = ids
    .flatMap((residentId) => {
      const presence = state.residents[residentId]?.presence;
      return presence === undefined || presence.locationId !== locationId
        ? []
        : [{ residentId, arrivedAt: presence.arrivedAt }];
    })
    .sort(compareNearbyPresence);
  return {
    locationId,
    people,
    totalPeople: people.length,
    counters: [],
    totalCounters: 0,
    publicPosts: [],
    totalPublicPosts: 0,
  };
}
