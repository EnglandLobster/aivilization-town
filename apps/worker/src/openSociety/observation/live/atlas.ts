import {
  observedResidentName,
  onParcel,
  type AtlasFirm,
  type AtlasFact,
  type AtlasMap,
  type AtlasSite,
  type AtlasMoment,
  type AtlasChange,
  type AtlasJourney,
  type AtlasLeg,
  type AtlasTraffic,
  type AtlasTrip,
} from '@aivilization/observability';
import {
  builtPlaces,
  graphOf,
  nearnessInTown,
  trafficOf,
  type End,
  type Leg,
  type Trip,
  factorySessionsOf,
  resolveFactoryLine,
  settlementOf,
  streetFootfallAt,
  stateOwnedRecordOf,
  w3PropertyStateOf,
} from '@aivilization/world';
import type { StreetEvent } from './atlasFacts';
import { firmWhy } from '../../enterprise/firmWhy';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';

/** What the firm's owner reads of it, with made goods called what people call them. */
function whyOf(
  town: Parameters<typeof firmWhy>[0],
  firm: Parameters<typeof firmWhy>[1],
): Pick<AtlasFirm, 'why'> {
  const why = firmWhy(town, firm);
  if (why === undefined) return {};
  const plain = (text: string) => text.replace(/#[0-9a-f]{8}/gu, '');
  return {
    why: {
      text: plain(why.text),
      factors: why.factors.map((one) => ({ ...one, text: plain(one.text) })),
    },
  };
}

/** Reserve addresses in first-commit order. Keyframes may skip an entire building's lifetime. */
export class AtlasAddresses {
  private readonly slots = new Map<string, number>();
  private readonly foundingTenants = new Set<string>();

  record(state: OpenSocietyState, previous?: OpenSocietyState) {
    const world = state.world;
    const projects = w3PropertyStateOf(world).construction?.open;
    if (
      projects &&
      (!previous || w3PropertyStateOf(previous.world).construction?.open !== projects)
    )
      for (const project of Object.values(projects)) this.reserve('stock:' + project.buildingId);
    if (previous?.world.locations !== world.locations) {
      for (const id of Object.keys(world.locations).sort()) this.reserve('place:' + id);
    }
    if (previous?.world.premises?.builtStock !== world.premises?.builtStock) {
      for (const id of Object.keys(world.premises?.builtStock?.buildings ?? {}).sort())
        this.reserve('stock:' + id);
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

  sites(
    state: OpenSocietyState,
    frames: readonly AtlasMoment[] = [],
    map?: AtlasMap,
    manifest: Pick<OpenSocietyManifest, 'townDefinition'> = {},
  ): AtlasSite[] {
    const sites: AtlasSite[] = [];
    const sessions = new Map<string, { workers: string[]; completed: number }>();
    const lineKey = (firm: string, line: string) => JSON.stringify([firm, line]);
    for (const session of factorySessionsOf(state.world)) {
      const key = lineKey(session.enterpriseId, session.lineId);
      const run = sessions.get(key) ?? { workers: [], completed: 0 };
      if (session.status === 'active') run.workers.push(session.workerId);
      if (session.status === 'completed') run.completed++;
      sessions.set(key, run);
    }
    const tenants = new Map<string, AtlasFirm[]>();
    for (const firm of Object.values(state.world.enterprises)) {
      const utility = stateOwnedRecordOf(state.world, firm.enterpriseId);
      const ids = firm.productionRecipeId ? [firm.productionRecipeId] : [];
      const lines = new Map<string, NonNullable<AtlasFirm['lines']>[number]>();
      for (const id of ids) {
        const line = resolveFactoryLine({
          projection: state.world,
          enterprise: firm,
          recipeId: id,
        });
        if (!line) continue;
        const key = line.lineId;
        lines.set(key, {
          id: key,
          product:
            line.kind === 'recipe' ? Object.keys(line.recipe.outputs).join('、') : line.displayName,
          active: true,
          ...(sessions.get(lineKey(firm.enterpriseId, key)) ?? { workers: [], completed: 0 }),
        });
      }
      const info: AtlasFirm = {
        ...(lines.size ? { lines: [...lines.values()] } : {}),
        id: firm.enterpriseId,
        name: firm.name,
        owner: firm.ownerAgentId,
        occupation: firm.occupationName,
        ownership: firm.ownership ?? 'private',
        ...(utility
          ? {
              utility: {
                commodity: utility.commodity,
                min: utility.minPrice,
                max: utility.maxPrice,
              },
            }
          : {}),
        ...(firm.industryTag ? { industryTag: firm.industryTag } : {}),
        ...(firm.productionRecipeId ? { productionRecipeId: firm.productionRecipeId } : {}),
        status: firm.status,
        employees: firm.employeeAgentIds,
        inventory: firm.inventory,
        cash: firm.balance,
        sales: firm.cumulativeSales,
        purchases: firm.cumulativePurchases,
        foundedAt: firm.foundedAt,
        ...whyOf({ state, manifest }, firm),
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
    const property = w3PropertyStateOf(state.world);
    const holders = new Map(
      Object.values(property.property?.records ?? {})
        // Land, or a house that has the land it stands on in its title.
        .filter((r) => r.rightKind === 'use-right' || r.remainingTermMs !== undefined)
        .map((r) => [r.parcelId, r.holderId]),
    );
    function land(parcel: string) {
      const landHolder = holders.get(parcel);
      return landHolder ? { landHolder } : {};
    }
    const places = new Map(
      builtPlaces(state.world).map((one) => [one.parcelId, state.world.locations[one.locationId]]),
    );
    /** A finished building is called by its type and its parcel. */
    function houseType(one: { readonly parcelId: string; readonly houseTypeId?: string }) {
      const called = places.get(one.parcelId)?.name ?? '';
      return one.houseTypeId === undefined
        ? {}
        : { houseType: { id: one.houseTypeId, name: called.replace(`（${one.parcelId}）`, '') } };
    }
    for (const project of Object.values(property.construction?.open ?? {})) {
      const id = 'stock:' + project.buildingId;
      sites.push({
        id,
        slot: this.slots.get(id)!,
        name: onParcel(map, project.parcelId, '工地'),
        kind: 'construction',
        locationId: project.place.locationId,
        firms: [],
        building: {
          id: project.buildingId,
          parcel: project.parcelId,
          status: 'under-construction',
          builder:
            state.world.enterprises[project.enterpriseId]?.ownerAgentId ?? project.principalId,
          principal: project.principalId,
          ...land(project.parcelId),
          houseType: { id: project.houseTypeId, name: project.houseName },
          area: project.floors.reduce((sum, f) => sum + f.areaM2, 0),
          floors: project.floors.length,
          uses: project.floors.map((f) => f.use),
        },
      });
    }
    // A construction completion may open a reachable location. Link only by that
    // recorded fact. A building without a street address still has its parcel.
    const completed = new Map<string, AtlasChange>();
    for (const frame of frames)
      for (const change of frame.changes ?? []) {
        if (change.buildingId) completed.set(change.buildingId, change);
      }
    const mapped = new Map<string, AtlasSite['building']>();
    for (const change of completed.values())
      if (change.locationId) mapped.set(change.locationId, undefined);
    // A building site is a place people work at; it is drawn as the site.
    for (const { place } of Object.values(property.construction?.open ?? {}))
      mapped.set(place.locationId, undefined);
    for (const b of Object.values(state.world.premises?.builtStock?.buildings ?? {})) {
      const change = completed.get(b.buildingId);
      const building = {
        id: b.buildingId,
        parcel: b.parcelId,
        status: 'completed',
        uses: b.floors.map((f) => f.use),
        completedAt: b.state.builtAt,
        ...houseType(b),
        ...land(b.parcelId),
        ...(change?.principal ? { principal: change.principal } : {}),
        floors: b.floors.length,
        area: b.floors.reduce((sum, f) => sum + f.areaM2, 0),
        ...(change?.owner ? { builder: change.owner } : {}),
      };
      if (change?.locationId) mapped.set(change.locationId, building);
      else {
        const id = 'stock:' + b.buildingId;
        const home = b.floors.some((f) => f.use === 'residential');
        sites.push({
          id,
          slot: this.slots.get(id)!,
          name: change?.name ?? onParcel(map, b.parcelId, home ? '住宅' : '建筑'),
          kind: home ? 'residence' : 'production',
          firms: [],
          building,
        });
      }
    }
    for (const location of Object.values(state.world.locations)) {
      if (mapped.has(location.locationId) && !mapped.get(location.locationId)) continue;
      const id = 'place:' + location.locationId;
      sites.push({
        id,
        slot: this.slots.get(
          mapped.get(location.locationId) ? 'stock:' + mapped.get(location.locationId)!.id : id,
        )!,
        locationId: location.locationId,
        name: location.name,
        kind: location.kind,
        firms: tenants.get(location.locationId) ?? [],
        ...(mapped.get(location.locationId) ? { building: mapped.get(location.locationId)! } : {}),
      });
    }
    if (state.world.streetFootfall) {
      for (const [i, site] of sites.entries()) {
        if (site.locationId)
          sites[i] = {
            ...site,
            footfall: streetFootfallAt(state.world, site.locationId, state.world.clock.now),
          };
      }
    }
    return sites.sort((a, b) => a.slot - b.slot);
  }
}

export function journeyOf(state: OpenSocietyState, id: string): AtlasJourney | undefined {
  const trip = state.world.transitByAgent?.[id];
  if (!trip) return undefined;
  const { fromLocationId: from, toLocationId: to, purpose, legs, departedAt, arrivesAt } = trip;
  return { from, to, purpose, legs: legs.map(legOf), departedAt, arrivesAt };
}
const legOf = ({ mode, path, seconds, line }: Leg): AtlasLeg => ({
  mode,
  path,
  seconds,
  ...(line === undefined ? {} : { line }),
});
const endOf = ({ place, street }: End) => ({
  ...(place === undefined ? {} : { place }),
  ...(street === undefined ? {} : { street }),
});

/** The list of the hour and the state of the streets, as the town has them. */
export function atlasTraffic({ world }: OpenSocietyState): AtlasTraffic | undefined {
  const traffic = trafficOf(world);
  if (traffic === undefined) return undefined;
  const shown = ({ from, to, legs, carries: _loads, house: _house, ...trip }: Trip): AtlasTrip => {
    void [_loads, _house];
    return { ...trip, from: endOf(from), to: endOf(to), legs: legs.map(legOf) };
  };
  return {
    at: traffic.at,
    trips: traffic.trips.map(shown),
    there: traffic.there.map(shown),
    roads: traffic.roads,
    near: nearStreets(world),
  };
}
/** From the middle of every street, how many minutes it is on foot to what people need. */
function nearStreets(world: OpenSocietyState['world']): AtlasTraffic['near'] {
  const traffic = trafficOf(world);
  const nearness = nearnessInTown(world);
  if (traffic === undefined || nearness === undefined) return {};
  const pieces = new Map<string, { node: number; metres: number }[]>();
  for (const { a, name, metres } of graphOf(traffic.streets).edges)
    if (name !== '')
      pieces.set(name, [...(pieces.get(name) ?? []), { node: a, metres: metres / 2 }]);
  return Object.fromEntries(
    [...pieces].map(([name, stands]) => [
      name,
      Object.fromEntries(
        Object.entries(nearness).map(([kind, seconds]) => [
          kind,
          Math.round(seconds(stands[Math.floor(stands.length / 2)]!) / 60),
        ]),
      ),
    ]),
  );
}

// Keep lightweight playback boundaries alongside the sparse state snapshots. A complete
// trip or opening can fall between two state snapshots, even at one simulation timestamp.
const isSite = (world: OpenSocietyState['world'], placeId: string) =>
  Object.values(w3PropertyStateOf(world).construction?.open ?? {}).some(
    (site) => site.place.locationId === placeId,
  );

export function atlasMoment(
  previous: OpenSocietyState,
  state: OpenSocietyState,
  commit: number,
  facts: readonly AtlasFact[] = [],
  events: readonly StreetEvent[] = [],
  map?: AtlasMap,
): AtlasMoment | undefined {
  const world = state.world,
    before = previous.world;
  const changes: AtlasChange[] = [];
  for (const event of events) {
    if (event.type !== 'BuiltStockCompleted') continue;
    const { buildingId, parcelId, floors } = event.payload;
    const completion = events.find(
      (e) => e.type === 'ConstructionCompleted' && e.payload.ledger.buildingId === buildingId,
    );
    const project = completion?.type === 'ConstructionCompleted' ? completion.payload : undefined;
    const open = project && w3PropertyStateOf(before).construction?.open[project.ledger.processId];
    const location = project?.place;
    const residential =
      location?.kind === 'residence' || !!floors?.some((f) => f.use === 'residential');
    changes.push({
      kind: 'building',
      buildingId,
      parcel: parcelId,
      ...(floors ? { uses: floors.map((f) => f.use) } : {}),
      ...(open?.principalId ? { principal: open.principalId } : {}),
      residential,
      id: location ? 'place:' + location.locationId : 'stock:' + buildingId,
      name: location?.name ?? onParcel(map, parcelId, residential ? '新住宅' : '新建筑'),
      ...(location ? { locationId: location.locationId } : {}),
      ...(project ? { owner: project.ownerId } : {}),
    });
  }
  if (before.locations !== world.locations) {
    for (const place of Object.values(world.locations)) {
      if (
        !before.locations[place.locationId] &&
        !isSite(world, place.locationId) &&
        // A home let in an ordinary house is nothing new that stands there.
        settlementOf(world)?.flats[place.locationId] === undefined &&
        !changes.some((c) => c.locationId === place.locationId)
      )
        changes.push({
          kind: 'building',
          id: 'place:' + place.locationId,
          name: place.name,
          residential: place.kind === 'residence',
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
          owner: firm.ownerAgentId,
          ...(firm.placeId ? { locationId: firm.placeId } : {}),
        });
    }
  }
  if (previous.arrivedResidents !== state.arrivedResidents) {
    for (const [id, person] of Object.entries(state.arrivedResidents ?? {})) {
      const agent = world.agents[id];
      if (
        !previous.arrivedResidents?.[id] &&
        !events.some(
          (e) =>
            e.type === 'ResidentArrivedFromTown' &&
            e.payload.journey.actorId === id &&
            (e.payload.journey.mode === 'sojourn' || e.payload.journey.returning),
        ) &&
        agent &&
        !facts.some((f) => f.kind === 'birth' && f.id === id)
      )
        changes.push({
          kind: 'resident',
          id,
          name: observedResidentName(person.displayName, id) ?? '一位新居民',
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
  const boundary =
    events.some(
      (e) =>
        e.type === 'ResidentArrivedFromTown' ||
        e.type === 'ResidentDepartedForTown' ||
        e.type === 'InterTownOrderArrived' ||
        e.type === 'AgentEmigrated' ||
        e.type === 'BuiltStockDemolished',
    ) ||
    (previous.world.publicGovernance?.authority.offices &&
      Object.values(previous.world.publicGovernance.authority.offices.seats).some(
        (s) => s.holder && !world.publicGovernance?.authority.offices?.seats[s.officeId]?.holder,
      ));
  if (!boundary && !facts.length && !departures.length && !arrivals.length && !changes.length)
    return undefined;
  return {
    commit,
    at: world.clock.now,
    ...(facts.length ? { facts } : {}),
    ...(departures.length ? { departures } : {}),
    ...(arrivals.length ? { arrivals } : {}),
    ...(changes.length ? { changes } : {}),
  };
}
