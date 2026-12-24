/**
 * Several generation-2 towns opened together: each the ordinary town of its size, seed and
 * endowment (`g2TownDefinition`), with its own ids, its place on the map, its two stations and the
 * terms it trades, writes and moves people by. Nothing about the town itself is made here.
 */
import {
  CIVILIZATION_DEFINITION_VERSION,
  CIVILIZATION_FEDERATION_VERSION,
  compileRoadNetworkLinks,
  COUNTY_OPENING_VERSION,
  TOWN_ROAD_NETWORK_VERSION,
  townDefinitionDigest,
  type CivilizationDefinition,
  type CivFederationTerms,
  type CountyOpeningTerms,
  type TownDefinition,
} from '@aivilization/world';
import type { KnownPerson } from '@aivilization/society';
import { deepFreeze } from '../deepFreeze';
import { g2TownDefinition } from '../countyTown2024G2/definition';
import type { TownPerson } from '../countyTown2024G2/households';
import { endowedTownPeople } from '../countyTown2024G2/townOpening';
import { namedTownsMap, ringMap, type CivilizationMap, type TownNode } from './map';

/** 岭口, 河湾 and 城关: building materials, timber and furniture, trade and food. */
export const CIVILIZATION_2024_G2_ID = 'civilization-2024-g2';
/** The ten named towns. */
export const CIVILIZATION_10TOWN_G2_ID = 'civilization-10town-g2';
/** Any number of towns round a county seat; the id ends in the number. */
export const CIVILIZATION_NTOWN_G2_ID = 'civilization-ntown-g2';
export const CIVILIZATION_PRESETS = [
  CIVILIZATION_2024_G2_ID,
  CIVILIZATION_10TOWN_G2_ID,
  CIVILIZATION_NTOWN_G2_ID,
] as const;
export type CivilizationPresetId = (typeof CIVILIZATION_PRESETS)[number];
export const CIVILIZATION_DEFAULT_RESIDENTS = 100;
const DEFAULT_SEED = 'civ-g2-default';

export const CIV_G2_EPOCH_MS = 3_600_000;
export const CIV_G2_DAY_MS = 86_400_000;
export const CIV_G2_STARTS_AT = 0;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Attach the two inter-town stations at the seat's gateway. The station IDs and coordinates come
 * from the town's own federation terms and its spatial map (the seat area's gateway, its road
 * access and walking speed), so a later per-town map can replace the map data without touching
 * the world rules or hard-coding another town's place IDs here.
 */
function withStations(definition: TownDefinition, federation: CivFederationTerms): TownDefinition {
  const spatial = definition.spatial;
  if (spatial.layout !== 'explicit-areas' || spatial.version !== TOWN_ROAD_NETWORK_VERSION)
    throw new Error('civ-g2-county-layout');
  const settlement = spatial.areas.find(
    (area) => area.kind === 'settlement' && area.gatewayLocationId !== undefined,
  );
  const gatewayId = settlement?.gatewayLocationId ?? spatial.places[0]!.locationId;
  const stationSpecs = [
    { locationId: federation.passengerStationId, name: '客运站' },
    { locationId: federation.freightStationId, name: '货运站' },
  ];
  {
    const gateway =
      spatial.places.find((place) => place.locationId === gatewayId) ?? spatial.places[0]!;
    const access =
      spatial.placeAccess.find((entry) => entry.locationId === gateway.locationId) ??
      spatial.placeAccess[0];
    if (access === undefined) throw new Error('civ-g2-map-no-place-access');
    const basePosition = gateway.mapPosition ?? { x: 0.5, y: 0.5, width: 0.02, height: 0.02 };
    const stationPlaces = stationSpecs.map((spec, index) => ({
      ...spec,
      type: '镇口',
      areaId: gateway.areaId,
      capacity: 200,
      x: (gateway.x ?? 0) + 60 * (index + 1),
      y: (gateway.y ?? 0) + 40 * (index + 1),
      ...(gateway.block === undefined ? {} : { block: gateway.block }),
      widthM: 36,
      heightM: 28,
      mapPosition: {
        x: clamp01(basePosition.x + 0.01 * (index + 1)),
        y: clamp01(basePosition.y + 0.01 * (index + 1)),
        width: basePosition.width,
        height: basePosition.height,
      },
    }));
    const stationAccess = stationSpecs.map((spec, index) => ({
      locationId: spec.locationId,
      roadNodeId: access.roadNodeId,
      accessM: access.accessM + 30 * (index + 1),
    }));
    const next = {
      ...spatial,
      places: [...spatial.places, ...stationPlaces],
      placeAccess: [...spatial.placeAccess, ...stationAccess],
    };
    return deepFreeze({
      ...definition,
      spatial: { ...next, links: compileRoadNetworkLinks(next) },
    });
  }
}

type Size = { readonly size: number; readonly seed: string };

/**
 * Families of the county are not all of one town. A wife comes from a town down the road, where her
 * parents and brothers live, and a man has left his mother in another; by role in `households.ts`.
 * No parents have more than one child who left.
 */
const PARENTS_ELSEWHERE = [
  { child: 'h05.wife', parents: ['h10.husband', 'h10.wife'], fathersName: true },
  { child: 'h16.man', parents: ['h14.widow'], fathersName: false },
] as const;

type OpeningOfMember = Omit<CountyOpeningTerms, 'version'>;

/** What each town opens with, and who of its people has whom in which other town. */
function familiesOf(map: CivilizationMap, { size, seed }: Size) {
  const openings = new Map<string, OpeningOfMember>(
    map.nodes.map(({ townId, endowment, namespacePrefix: idPrefix }) => [
      townId,
      { size, seed, endowment, idPrefix },
    ]),
  );
  const taken = new Set<string>();
  const ties = map.nodes.flatMap(({ townId: from }, at) => {
    // The towns with a road from here, in the order they come after this one.
    const roads = [...map.nodes.slice(at + 1), ...map.nodes.slice(0, at)]
      .map(({ townId }) => townId)
      .filter((to) => map.routes.some(({ towns }) => towns.includes(from) && towns.includes(to)));
    return PARENTS_ELSEWHERE.flatMap((tie, index) => {
      const free = roads.filter((to) => !taken.has(`${tie.child} ${to}`));
      const to = index === 0 ? free[0] : free.at(-1);
      if (to === undefined) return [];
      taken.add(`${tie.child} ${to}`);
      return [{ ...tie, from, to }];
    });
  });
  const personOf = (townId: string, role: string) =>
    endowedTownPeople(openings.get(townId)!).find((one) => one.role === role)!;
  // A father's surname does not hang on anybody else's: the towns can be named in any order.
  for (const { child, parents, fathersName, from, to } of ties)
    if (fathersName)
      openings.set(from, {
        ...openings.get(from)!,
        surnames: { [child]: personOf(to, parents[0]).displayName.slice(0, 1) },
      });
  const people = new Map(
    [...openings].map(([townId, opening]) => [townId, endowedTownPeople(opening)]),
  );
  const relatives = new Map(
    map.nodes.map(({ townId }) => [
      townId,
      { people: new Map<string, KnownPerson>(), parentsOf: {} as Record<string, string[]> },
    ]),
  );
  const parentsOf = new Map<string, readonly string[]>();
  for (const { child, parents, from, to } of ties) {
    const [there, here] = [people.get(to)!, people.get(from)!];
    const one = here.find(({ role }) => role === child)!;
    const theirs = parents.map((role) => there.find((other) => other.role === role)!);
    const ids = theirs.map(({ id }) => id);
    parentsOf.set(one.id, ids);
    const known = (
      { id, displayName, gender, parentIds, ageDays }: TownPerson,
      townId: string,
    ) => ({
      id,
      displayName,
      townId,
      gender,
      parentIds: parentsOf.get(id) ?? parentIds,
      bornAt: -ageDays * CIV_G2_DAY_MS,
    });
    relatives.get(from)!.parentsOf[one.id] = ids;
    for (const other of there)
      if (ids.includes(other.id) || other.parentIds.some((id) => ids.includes(id)))
        relatives.get(from)!.people.set(other.id, known(other, to));
    relatives.get(to)!.people.set(one.id, known(one, from));
  }
  return { openings, relatives };
}

function memberTown(
  civilizationId: string,
  node: TownNode,
  map: CivilizationMap,
  { size, seed }: Size,
  { openings, relatives }: ReturnType<typeof familiesOf>,
): TownDefinition {
  const id = `${civilizationId}/${node.townId}:n${size}:${seed}`;
  const federation: CivFederationTerms = {
    version: CIVILIZATION_FEDERATION_VERSION,
    civilizationId,
    townId: node.townId,
    townNames: Object.fromEntries(map.nodes.map(({ townId, name }) => [townId, name])),
    namespacePrefix: node.namespacePrefix,
    epochMs: CIV_G2_EPOCH_MS,
    dayLengthMs: CIV_G2_DAY_MS,
    startsAt: CIV_G2_STARTS_AT,
    passengerStationId: `${node.namespacePrefix}passenger-station`,
    freightStationId: `${node.namespacePrefix}freight-station`,
    routes: map.routes.filter(({ towns }) => towns.includes(node.townId)),
    townCount: map.nodes.length,
    coordinatesKm: node.coordinatesKm,
    borderDistanceKm: node.borderDistanceKm,
  };
  const town = withStations(
    g2TownDefinition(id, {
      version: COUNTY_OPENING_VERSION,
      ...openings.get(node.townId)!,
    }),
    federation,
  );
  if (town.w1 === undefined) throw new Error('civ-g2-town-without-port');
  const elsewhere = relatives.get(node.townId)!;
  return deepFreeze({
    ...town,
    w1: { ...town.w1, port: { ...town.w1.port, portDistanceKm: node.borderDistanceKm } },
    civ: {
      trade: { federation, trade: { version: 'inter-town-trade-v2' } },
      migration: {
        migration: { version: 'inter-town-migration-v1' },
        gazette: { version: 'town-gazette-v1', publishMinute: 0 },
        relatives: { people: [...elsewhere.people.values()], parentsOf: elsewhere.parentsOf },
      },
    },
  });
}

export type Civilization = {
  readonly definition: CivilizationDefinition;
  readonly towns: Readonly<Record<string, TownDefinition>>;
};

/** A preset's towns, each of `residentsPerTown` people. */
export function civilizationOf(
  preset: CivilizationPresetId,
  options: {
    readonly seed?: string;
    readonly residentsPerTown?: number;
    /** For `civilization-ntown-g2` alone: how many towns. */
    readonly townCount?: number;
  } = {},
): Civilization {
  const { seed = DEFAULT_SEED, residentsPerTown: size = CIVILIZATION_DEFAULT_RESIDENTS } = options;
  const ring = preset === CIVILIZATION_NTOWN_G2_ID;
  if (!ring && options.townCount !== undefined)
    throw new Error(`civ-preset-has-its-towns:${preset}`);
  const map = ring
    ? ringMap(options.townCount ?? 3, seed)
    : preset === CIVILIZATION_2024_G2_ID
      ? namedTownsMap(['chengguan', 'hewan', 'lingkou'])
      : namedTownsMap();
  const id = ring ? `${preset}-n${map.nodes.length}` : preset;
  const families = familiesOf(map, { size, seed });
  const towns = Object.fromEntries(
    map.nodes.map((node) => [node.townId, memberTown(id, node, map, { size, seed }, families)]),
  );
  return {
    towns,
    definition: deepFreeze({
      version: CIVILIZATION_DEFINITION_VERSION,
      id,
      epochMs: CIV_G2_EPOCH_MS,
      dayLengthMs: CIV_G2_DAY_MS,
      startsAt: CIV_G2_STARTS_AT,
      townCount: map.nodes.length,
      towns: map.nodes.map(({ townId, namespacePrefix }) => ({
        townId,
        namespacePrefix,
        definitionId: towns[townId]!.id,
        definitionDigest: townDefinitionDigest(towns[townId]!),
      })),
      routes: map.routes,
    }),
  };
}
