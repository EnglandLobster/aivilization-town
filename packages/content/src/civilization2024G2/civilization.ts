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
  type TownDefinition,
} from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { g2TownDefinition } from '../countyTown2024G2/definition';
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

function memberTown(
  civilizationId: string,
  node: TownNode,
  map: CivilizationMap,
  { size, seed }: { readonly size: number; readonly seed: string },
): TownDefinition {
  const id = `${civilizationId}/${node.townId}:n${size}:${seed}`;
  const federation: CivFederationTerms = {
    version: CIVILIZATION_FEDERATION_VERSION,
    civilizationId,
    townId: node.townId,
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
      size,
      seed,
      endowment: node.endowment,
      idPrefix: node.namespacePrefix,
    }),
    federation,
  );
  if (town.w1 === undefined) throw new Error('civ-g2-town-without-port');
  return deepFreeze({
    ...town,
    w1: { ...town.w1, port: { ...town.w1.port, portDistanceKm: node.borderDistanceKm } },
    civ: {
      trade: { federation, trade: { version: 'inter-town-trade-v2' } },
      migration: {
        migration: { version: 'inter-town-migration-v1' },
        gazette: { version: 'town-gazette-v1', publishMinute: 0 },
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
  const towns = Object.fromEntries(
    map.nodes.map((node) => [node.townId, memberTown(id, node, map, { size, seed })]),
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
