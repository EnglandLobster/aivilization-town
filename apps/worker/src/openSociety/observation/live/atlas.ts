import type {
  AtlasFirm,
  AtlasSite,
  AtlasMoment,
  AtlasChange,
  AtlasJourney,
} from '@aivilization/observability';
import { CITY_RIDE_REASON } from '../../body/cityLines';
import type { OpenSocietyState } from '../../types';

/** Reserve addresses in first-commit order. Keyframes may skip an entire building's lifetime. */
export class AtlasAddresses {
  private readonly slots = new Map<string, number>();
  private readonly foundingTenants = new Set<string>();

  record(state: OpenSocietyState, previous?: OpenSocietyState) {
    const world = state.world;
    if (previous?.world.locations !== world.locations) {
      for (const id of Object.keys(world.locations).sort()) this.reserve('place:' + id);
    }
    if (world.bank) this.reserve('institution:bank');
    if (previous?.world.enterprises !== world.enterprises) {
      for (const [id, firm] of Object.entries(world.enterprises).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        if (!previous && firm.placeId && Object.hasOwn(world.locations, firm.placeId))
          this.foundingTenants.add(id);
        if (!this.foundingTenants.has(id)) this.reserve('firm:' + id);
      }
    }
  }

  private reserve(id: string) {
    if (!this.slots.has(id)) this.slots.set(id, this.slots.size);
  }

  sites(state: OpenSocietyState): AtlasSite[] {
    const sites: AtlasSite[] = [];
    const tenants = new Map<string, AtlasFirm[]>();
    for (const firm of Object.values(state.world.enterprises)) {
      const info: AtlasFirm = {
        id: firm.enterpriseId,
        name: firm.name,
        owner: firm.ownerAgentId,
        occupation: firm.occupationName,
        ...(firm.industryTag ? { industryTag: firm.industryTag } : {}),
        ...(firm.productionRecipeId ? { productionRecipeId: firm.productionRecipeId } : {}),
        status: firm.status,
        employees: firm.employeeAgentIds,
        inventory: firm.inventory,
        cash: firm.balance,
        sales: firm.cumulativeSales,
        purchases: firm.cumulativePurchases,
        foundedAt: firm.foundedAt,
      };
      if (this.foundingTenants.has(info.id) && firm.placeId) {
        const row = tenants.get(firm.placeId) ?? [];
        row.push(info);
        tenants.set(firm.placeId, row);
      } else {
        const id = 'firm:' + info.id;
        sites.push({
          id,
          slot: this.slots.get(id)!,
          name: info.name,
          kind: 'market',
          firms: [info],
          ...(firm.placeId ? { locationId: firm.placeId } : {}),
        });
      }
    }
    if (state.world.bank) {
      const id = 'institution:bank';
      sites.push({
        id,
        slot: this.slots.get(id)!,
        name: '银行',
        kind: 'bank',
        firms: [],
        bankBalance: state.world.bank.balance,
      });
    }
    const buildings = new Map(
      Object.values(state.world.premises?.buildings ?? {}).map((b) => [b.locationId, b]),
    );
    for (const location of Object.values(state.world.locations)) {
      const id = 'place:' + location.locationId;
      const building = buildings.get(location.locationId);
      if (building?.status === 'demolished') continue;
      sites.push({
        id,
        slot: this.slots.get(id)!,
        locationId: location.locationId,
        name: location.name,
        kind: location.kind,
        firms: tenants.get(location.locationId) ?? [],
        ...(building
          ? {
              building: {
                id: building.id,
                area: building.blueprint.floorArea,
                status: building.status,
              },
            }
          : {}),
      });
    }
    return sites.sort((a, b) => a.slot - b.slot);
  }
}

export function journeyOf(state: OpenSocietyState, id: string): AtlasJourney | undefined {
  const trip = state.world.transitByAgent?.[id];
  if (!trip) return undefined;
  return {
    from: trip.fromLocationId,
    to: trip.toLocationId,
    via: trip.routeLocationIds,
    mode: trip.reason === 'public-transit' || trip.reason === CITY_RIDE_REASON ? 'ride' : 'walk',
    departedAt: trip.departedAt,
    arrivesAt: trip.arrivesAt,
  };
}

// Keep lightweight playback boundaries alongside the sparse state snapshots. A complete
// trip or opening can fall between two state snapshots, even at one simulation timestamp.
export function atlasMoment(
  previous: OpenSocietyState,
  state: OpenSocietyState,
  commit: number,
): AtlasMoment | undefined {
  const world = state.world,
    before = previous.world;
  const changes: AtlasChange[] = [];
  if (before.locations !== world.locations) {
    for (const place of Object.values(world.locations)) {
      if (!before.locations[place.locationId])
        changes.push({
          kind: 'building',
          id: 'place:' + place.locationId,
          name: place.name,
          locationId: place.locationId,
        });
    }
  }
  if (before.enterprises !== world.enterprises) {
    for (const firm of Object.values(world.enterprises)) {
      if (!before.enterprises[firm.enterpriseId])
        changes.push({
          kind: 'shop',
          id: 'firm:' + firm.enterpriseId,
          name: firm.name,
          ...(firm.placeId ? { locationId: firm.placeId } : {}),
        });
    }
  }
  if (previous.arrivedResidents !== state.arrivedResidents) {
    for (const [id, person] of Object.entries(state.arrivedResidents ?? {})) {
      const agent = world.agents[id];
      if (!previous.arrivedResidents?.[id] && agent)
        changes.push({
          kind: 'resident',
          id,
          name: person.displayName,
          ...(agent.locationId ? { locationId: agent.locationId } : {}),
        });
    }
  }
  const departures: string[] = [],
    arrivals: string[] = [];
  if (before.transitByAgent !== world.transitByAgent) {
    for (const [id, trip] of Object.entries(world.transitByAgent ?? {})) {
      const prior = before.transitByAgent?.[id];
      if (
        state.residents[id] &&
        (!prior || trip.departedAt !== prior.departedAt || trip.toLocationId !== prior.toLocationId)
      )
        departures.push(id);
    }
    for (const [id, trip] of Object.entries(before.transitByAgent ?? {})) {
      if (
        state.residents[id] &&
        !world.transitByAgent?.[id] &&
        world.agents[id]?.locationId === trip.toLocationId
      )
        arrivals.push(id);
    }
  }
  if (!departures.length && !arrivals.length && !changes.length) return undefined;
  return {
    commit,
    at: world.clock.now,
    ...(departures.length ? { departures } : {}),
    ...(arrivals.length ? { arrivals } : {}),
    ...(changes.length ? { changes } : {}),
  };
}
