import type {
  HouseholdEvent,
  HouseholdKin,
  HouseholdPartnership,
  HouseholdRegistryState,
} from './householdTypes';

export function sortedPair(a: string, b: string): readonly [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function activePartnershipsOf(
  state: HouseholdRegistryState,
  residentId: string,
): readonly HouseholdPartnership[] {
  return Object.values(state.partnerships)
    .filter((p) => p.status === 'active' && p.memberIds.includes(residentId))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function kinOf(state: HouseholdRegistryState, residentId: string): readonly HouseholdKin[] {
  return Object.values(state.kin)
    .filter((k) => k.memberIds.includes(residentId))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function activePartnersOf(state: HouseholdRegistryState, residentId: string): string[] {
  return [
    ...new Set(
      activePartnershipsOf(state, residentId).flatMap((p) =>
        p.memberIds.filter((id) => id !== residentId),
      ),
    ),
  ].sort();
}

export function kinIdsOf(state: HouseholdRegistryState, residentId: string): string[] {
  return [
    ...new Set(
      kinOf(state, residentId).flatMap((k) => k.memberIds.filter((id) => id !== residentId)),
    ),
  ].sort();
}

/** The partner and relatives recorded at the instant of death, for the estate's order. */
export function householdEstateSuccession(
  registry: HouseholdRegistryState,
  residentId: string,
): { readonly partnerIds: readonly string[]; readonly kinIds: readonly string[] } {
  return {
    partnerIds: activePartnersOf(registry, residentId),
    kinIds: kinIdsOf(registry, residentId),
  };
}

/** Applies one fact of the register; what does not follow from the state before it is refused. */
export function applyHouseholdEvent(
  state: HouseholdRegistryState,
  event: HouseholdEvent,
): HouseholdRegistryState {
  switch (event.type) {
    case 'HouseholdFamilyCame': {
      const { residentId, lineage, partnership, kin, at } = event;
      // Couples as they are now, also when one began or ended elsewhere.
      const ended = Object.fromEntries(
        activePartnershipsOf(state, residentId)
          .filter((one) => one.id !== partnership?.id)
          .map((one) => [one.id, { ...one, status: 'ended' as const, endedAt: at }]),
      );
      return {
        ...state,
        lineage: { ...lineage, ...state.lineage },
        partnerships: {
          ...state.partnerships,
          ...ended,
          ...(partnership === undefined ? {} : { [partnership.id]: partnership }),
        },
        kin: { ...state.kin, ...Object.fromEntries(kin.map((one) => [one.id, one])) },
      };
    }
    case 'HouseholdPartnershipStarted': {
      const { partnership } = event;
      if (state.partnerships[partnership.id] !== undefined)
        throw Error('household-partnership-already-exists');
      if (partnership.memberIds.some((id) => activePartnersOf(state, id).length > 0))
        throw Error('household-partnership-already-active');
      return {
        ...state,
        partnerships: { ...state.partnerships, [partnership.id]: partnership },
      };
    }
    case 'HouseholdPartnershipEnded': {
      const partnership = state.partnerships[event.partnershipId];
      if (partnership?.status !== 'active') throw Error('household-partnership-not-active');
      return {
        ...state,
        partnerships: {
          ...state.partnerships,
          [partnership.id]: { ...partnership, status: 'ended', endedAt: event.at },
        },
      };
    }
    case 'HouseholdCareEpisodeObserved': {
      const previous = state.careEpisodes?.[event.patientId];
      if ((previous?.active ?? false) === event.active)
        throw Error('household-care-episode-not-a-transition');
      return {
        ...state,
        careEpisodes: {
          ...state.careEpisodes,
          [event.patientId]: {
            sequence: (previous?.sequence ?? 0) + (event.active ? 1 : 0),
            active: event.active,
          },
        },
      };
    }
  }
}

export function applyHouseholdEvents(
  state: HouseholdRegistryState,
  events: readonly HouseholdEvent[],
): HouseholdRegistryState {
  return events.reduce(applyHouseholdEvent, state);
}
