/**
 * The town's map as its definition carries it (`town-road-network-v1`): the ground plan of
 * `geography.ts` with the places the opening uses, what they are called, the land of its firms and
 * households, and the two bus lines. The walk between two places, what a resident passes on the way
 * and what the viewer draws all come from this one map.
 */
import type { RoadNetworkSpatial, TownDefinition } from '@aivilization/world';
import {
  compileRoadNetworkLinks,
  extendRoadsTo,
  roadTravelSeconds,
  TOWN_ROAD_NETWORK_VERSION,
  TOWN_WALKING_SPEED_M_PER_SECOND,
} from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import type { CountyOpening } from '../base';
import { COUNTY_ENDOWMENT_ID, townEndowment } from '../endowments';
import { SINGLE_TOWN_ID_PREFIX } from '../households';
import {
  geographyOf,
  type Geography,
  type Plot,
  type RentBand,
  type SitedPlace,
} from './geography';
import type { Facing } from './landforms';
import { COMPASS, counted } from './names';
import { isToLet, placesWith, toLetAt, townPlace, TOWN_PLACE_TYPES } from './places';

export * from './geography';
export type { Facing, Landform } from './landforms';
export * from './places';

/** Which town: its trades and the prefix of its ids, both in its opening terms. */
export type TownId = { readonly endowment: string; readonly idPrefix: string };

/** The forty-person street lies in the town that has every trade. */
export const STREET_TOWN: TownId = {
  endowment: COUNTY_ENDOWMENT_ID,
  idPrefix: SINGLE_TOWN_ID_PREFIX,
};

/**
 * Metres of the map in a second on foot. Streets, lots and houses are one to one, and the few
 * hundred people of the town stand for a town some six times as wide: crossing it takes as long as
 * there, a quarter of an hour from one part to another.
 */
export const TOWN_PACE_M_PER_SECOND = 0.2;
/** How much faster than on foot one gets about by bus. */
const BUS_SPEED = 3.5 / TOWN_WALKING_SPEED_M_PER_SECOND;

const SETTLEMENT = 'county-seat';

function parcelOf(
  parcelId: string,
  { ground, block, rentBand }: Plot,
  areaSqm: number,
  use: string,
  locationId?: string,
): RoadNetworkSpatial['parcels'][number] {
  const cm = (value: number) => Math.round(value * 100) / 100;
  return {
    parcelId,
    x: cm(ground.x - ground.widthM / 2),
    y: cm(ground.y - ground.depthM / 2),
    widthM: ground.widthM,
    heightM: ground.depthM,
    facing: ground.facing,
    areaSqm,
    use,
    block,
    rentBand,
    ...(locationId === undefined ? {} : { locationId }),
  };
}

/** What the town's own places are called after its name. */
const TOWNS_OWN: Readonly<Record<string, string>> = {
  菜市: '菜市场',
  卫生室: '卫生院',
  镇政府: '镇人民政府',
  小学: '中心小学',
  中学: '中学',
  职教中心: '职教中心',
  变电所: '变电所',
  供水站: '供水站',
};

/** What every place of a town is called: after the firm there, the town or its street. */
export function townPlaceNames(
  town: TownId,
  opening: Pick<CountyOpening, 'enterprises'>,
): (locationId: string) => string {
  const geography = geographyOf(town);
  const { land } = townEndowment(town.endowment);
  const firmsAt = new Map<string, string[]>();
  for (const { placeId, name } of opening.enterprises)
    firmsAt.set(placeId, [...(firmsAt.get(placeId) ?? []), name]);
  const centre = geography.map.square;
  /** On which side of the town something lies. */
  const side = ({ door }: SitedPlace) => {
    const [dx, dy] = [door.x - centre.x, door.y - centre.y];
    const facing: Facing =
      Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north';
    return COMPASS[facing];
  };
  return (locationId: string): string => {
    const { type } = townPlace(locationId);
    const site = geography.sites.get(locationId)!;
    const number = () => counted(Number(/\d+$/u.exec(locationId)![0]));
    if (type === '住宅') return `${site.street}${number()}号院`;
    if (type === '镇口') return '镇口';
    if (type === '林地') return `${side(site)}坡林地`;
    if (type === '渔场') return `${site.street}鱼塘`;
    // Whoever takes it puts up a sign of their own; the house keeps its number.
    if (isToLet(locationId)) return `${site.street}${number()}号${type}`;
    const own = TOWNS_OWN[type];
    if (own !== undefined) return `${land.name}${own}`;
    const [firm] = firmsAt.get(locationId) ?? [];
    return firm ?? `${site.street}${type}`;
  };
}

export type BuildTownMapInput = {
  readonly town: TownId;
  readonly opening: CountyOpening;
  readonly homeCapacity: number;
};

export function townMapOf({ town, opening, homeCapacity }: BuildTownMapInput): RoadNetworkSpatial {
  const geography = geographyOf(town);
  const { land } = townEndowment(town.endowment);
  const { map, sites, granted } = geography;
  const { mapBounds } = map;
  const nameOf = townPlaceNames(town, opening);
  const places = placesWith(
    [
      ...opening.enterprises.map(({ placeId }) => placeId),
      ...opening.publicEmployers.map(({ placeId }) => placeId),
    ],
    toLetAt(opening.n),
  ).map(({ locationId, type, capacity }) => {
    const { ground, door, block } = sites.get(locationId)!;
    return {
      locationId,
      name: nameOf(locationId),
      type,
      areaId: SETTLEMENT,
      capacity: type === '住宅' ? homeCapacity : capacity,
      x: door.x,
      y: door.y,
      block,
      ground,
      mapPosition: mapPosition(ground, mapBounds),
    };
  });
  const lotFor = geography.surveyor();
  const needed = new Set<string>();
  const areas = new Map(opening.parcels.map(({ parcelId, areaSqm }) => [parcelId, areaSqm]));
  const own = (parcelId: string, use: string, locationId: string) => {
    const areaSqm = areas.get(parcelId);
    // The water works stands on its own place and has no land beside it.
    if (areaSqm === undefined) return [];
    const plot = lotFor(locationId, areaSqm);
    if (plot.stretchId !== undefined) needed.add(plot.stretchId);
    return [parcelOf(parcelId, plot, areaSqm, use, locationId)];
  };
  const [school, gate] = [sites.get('county-school')!, sites.get('county-gate')!];
  const lines: RoadNetworkSpatial['transitLines'] = [
    {
      lineId: 'line-centre-west',
      name: `1路 集市—${school.block}—学校`,
      fromAreaId: 'area-old-town-center',
      toAreaId: 'area-west-residential',
      stops: ['county-market', 'county-school'],
      headwayMs: 20 * 60_000,
      seatCapacity: 18,
      farePerSegment: 100,
      waitForNextSeat: true,
    },
    {
      lineId: 'line-centre-east',
      name: `2路 集市—${gate.block}—镇口`,
      fromAreaId: 'area-old-town-center',
      toAreaId: 'area-east-industrial-logistics',
      stops: ['county-market', 'county-gate'],
      headwayMs: 30 * 60_000,
      seatCapacity: 24,
      farePerSegment: 200,
      waitForNextSeat: true,
    },
  ];
  const spatial: RoadNetworkSpatial = {
    layout: 'explicit-areas',
    version: TOWN_ROAD_NETWORK_VERSION,
    mapId: `town-map:${town.endowment}:${town.idPrefix}`,
    walkSpeedMPerSecond: TOWN_PACE_M_PER_SECOND,
    areas: [
      { areaId: 'county', name: land.name, kind: 'county', parentAreaId: null },
      {
        areaId: SETTLEMENT,
        name: `${land.name}街区`,
        kind: 'settlement',
        parentAreaId: 'county',
        gatewayLocationId: 'county-gate',
      },
    ],
    placeTypes: TOWN_PLACE_TYPES,
    ...map,
    places,
    placeAccess: places.map(({ locationId }) => ({
      locationId,
      roadNodeId: sites.get(locationId)!.nodeId,
      accessM: 0,
    })),
    parcels: [
      ...[...granted].map(([parcelId, plot]) =>
        parcelOf(
          parcelId,
          plot,
          Math.round(plot.ground.widthM * plot.ground.depthM),
          GRANTED_USE[/^parcel-grant-(\w+)-/u.exec(parcelId)![1]!]!,
        ),
      ),
      ...(['county-woodlot', 'county-fishpond'] as const).map((locationId) => {
        const { ground } = sites.get(locationId)!;
        return parcelOf(
          `parcel-commons-${locationId.slice('county-'.length)}`,
          sites.get(locationId)!,
          ground.widthM * ground.depthM,
          'commons',
          locationId,
        );
      }),
      ...opening.enterprises.flatMap(({ id, placeId }) =>
        own(`parcel-e-${id}`, 'production', placeId),
      ),
      ...opening.households.flatMap(({ householdId, residenceLocationId }) =>
        own(`parcel-h-${householdId}`, 'residence', residenceLocationId),
      ),
    ],
    transitLines: lines,
    links: [],
  };
  return linked(withStretches(spatial, needed));
}
const linked = (spatial: RoadNetworkSpatial): RoadNetworkSpatial =>
  deepFreeze({ ...spatial, links: compileRoadNetworkLinks(spatial) });
/** With the stretches of road open that lots were laid out on. */
const withStretches = (spatial: RoadNetworkSpatial, needed: ReadonlySet<string>) =>
  [...needed].reduce(
    (map, stretchId) =>
      map.growth!.roadSegments.some((one) => one.stretchId === stretchId)
        ? extendRoadsTo(map, stretchId)
        : map,
    spatial,
  );
const GRANTED_USE: Readonly<Record<string, string>> = {
  west: 'residential',
  centre: 'commercial',
  east: 'industrial',
};

/** Where a place is on the whole map, as parts of its width and height. */
function mapPosition(
  { x, y, widthM, depthM }: SitedPlace['ground'],
  bounds: Geography['map']['mapBounds'],
) {
  const part = (value: number) => Math.min(1, Math.max(0, value));
  return {
    x: part((x - widthM / 2) / bounds.widthM),
    y: part((y - depthM / 2) / bounds.heightM),
    width: part(widthM / bounds.widthM),
    height: part(depthM / bounds.heightM),
  };
}

/** The town with its two stations by the gate, for a town that has others to travel to. */
export function withStations(
  spatial: RoadNetworkSpatial,
  town: TownId,
  stations: readonly {
    readonly site: 'passenger-station' | 'freight-station';
    readonly locationId: string;
    readonly name: string;
  }[],
): RoadNetworkSpatial {
  const { sites } = geographyOf(town);
  const { land } = townEndowment(town.endowment);
  const next = {
    ...spatial,
    places: [
      ...spatial.places,
      ...stations.map(({ site, locationId, name }) => {
        const { ground, door, block } = sites.get(site)!;
        return {
          locationId,
          name: `${land.name}${name}`,
          type: '镇口',
          areaId: SETTLEMENT,
          capacity: 200,
          x: door.x,
          y: door.y,
          block,
          ground,
          mapPosition: mapPosition(ground, spatial.mapBounds),
        };
      }),
    ],
    placeAccess: [
      ...spatial.placeAccess,
      ...stations.map(({ site, locationId }) => ({
        locationId,
        roadNodeId: sites.get(site)!.nodeId,
        accessM: 0,
      })),
    ],
  };
  return linked(next);
}

/** More lots beside places, clear of every lot the map has already. */
export function withYards(
  spatial: RoadNetworkSpatial,
  town: TownId,
  yards: readonly {
    readonly parcelId: string;
    readonly placeId: string;
    readonly areaSqm: number;
  }[],
): RoadNetworkSpatial {
  const lotFor = geographyOf(town).surveyor(spatial.parcels);
  const plots = yards.map((yard) => ({ ...yard, plot: lotFor(yard.placeId, yard.areaSqm) }));
  return linked(
    withStretches(
      {
        ...spatial,
        parcels: [
          ...spatial.parcels,
          ...plots.map(({ parcelId, placeId, areaSqm, plot }) =>
            parcelOf(parcelId, plot, areaSqm, 'production', placeId),
          ),
        ],
      },
      new Set(plots.flatMap(({ plot }) => plot.stretchId ?? [])),
    ),
  );
}

const RENT_BAND_MULTIPLIER: Readonly<Record<RentBand, { enterprise: number; home: number }>> = {
  prime: { enterprise: 1.6, home: 1.4 },
  main: { enterprise: 1.25, home: 1.15 },
  side: { enterprise: 1, home: 1 },
  back: { enterprise: 0.7, home: 0.75 },
  outer: { enterprise: 0.5, home: 0.6 },
};

/**
 * Opening default rents follow the street (owner authorisation 2026-12-15): the square and the main
 * street dearer, back lanes and outer production land cheaper. This is opening definition data
 * only; the engine never calculates a landlord's rent from a formula.
 */
export function withStreetRentDefaults(opening: CountyOpening, town: TownId): CountyOpening {
  const { sites } = geographyOf(town);
  const adjusted = (base: number, locationId: string, kind: 'enterprise' | 'home'): number => {
    const { rentBand } = sites.get(locationId)!;
    const factor = RENT_BAND_MULTIPLIER[rentBand][kind];
    return Math.max(10_000, Math.round((base * factor) / 1_000) * 1_000);
  };
  const enterprises = opening.enterprises.map((enterprise) => ({
    ...enterprise,
    monthlyRent: adjusted(enterprise.monthlyRent, enterprise.placeId, 'enterprise'),
  }));
  const households = opening.households.map((household) => ({
    ...household,
    monthlyRent: adjusted(household.monthlyRent, household.residenceLocationId, 'home'),
  }));
  const rentOf = new Map([
    ...enterprises.map((entry) => [entry.id, entry.monthlyRent] as const),
    ...households.map((entry) => [entry.householdId, entry.monthlyRent] as const),
  ]);
  return {
    ...opening,
    enterprises,
    households,
    leases: opening.leases.map((lease) => {
      const rent = rentOf.get(lease.lesseeId);
      return rent === undefined ? lease : { ...lease, rentPerPeriod: rent };
    }),
  };
}

const DISTRICTS = {
  centre: 'district-old-town-center',
  west: 'district-west-residential',
  east: 'district-east-industrial-logistics',
} as const;

type Walked = Pick<
  RoadNetworkSpatial,
  'places' | 'roadNodes' | 'roadSegments' | 'placeAccess' | 'walkSpeedMPerSecond'
>;

/** In-vehicle seconds of a bus line between its stops, from the road distance. */
export function busRideSeconds(map: Walked, stops: readonly string[]): number {
  const walk = roadTravelSeconds(map, stops[0]!, stops.at(-1)!) ?? 0;
  return Math.max(60, Math.ceil(walk / BUS_SPEED));
}

/** The districts with the places the town has, as far from each other as their gateways by road. */
export function withDistricts(
  w3: NonNullable<TownDefinition['w3']>,
  spatial: RoadNetworkSpatial,
): NonNullable<TownDefinition['w3']> {
  const { districts, diffusion } = w3;
  if (districts === undefined) return w3;
  const here = new Set(spatial.places.map(({ locationId }) => locationId));
  const gateway = new Map(
    districts.districts.flatMap(({ districtId, areaId, gatewayPlaceId = '' }) => [
      [districtId, gatewayPlaceId],
      [areaId, gatewayPlaceId],
    ]),
  );
  const metres = new Map<string, number>();
  const between = (from: string, to: string): number => {
    const [a, b] = [gateway.get(from) ?? from, gateway.get(to) ?? to];
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!metres.has(key))
      metres.set(
        key,
        Math.max(1, Math.round(roadTravelSeconds(spatial, a, b)! * spatial.walkSpeedMPerSecond)),
      );
    return metres.get(key)!;
  };
  return {
    ...w3,
    districts: {
      ...districts,
      districts: districts.districts.map((district) => ({
        ...district,
        placeIds: [...here].filter(
          (id) => DISTRICTS[townPlace(id).district] === district.districtId,
        ),
      })),
      ...(districts.distances === undefined
        ? {}
        : {
            distances: districts.distances.map((one) => ({
              ...one,
              distanceM: between(one.fromDistrictId, one.toDistrictId),
            })),
          }),
    },
    ...(diffusion === undefined
      ? {}
      : {
          diffusion: {
            ...diffusion,
            edges: diffusion.edges
              .filter(({ fromLocationId: from }) => gateway.has(from) || here.has(from))
              .map((edge) => ({
                ...edge,
                distanceM: between(edge.fromLocationId, edge.toLocationId),
              })),
          },
        }),
  };
}

/** The whole map as one JSON-safe object for the viewer, with the bus lines' riding time. */
export function exportTownMap(map: RoadNetworkSpatial) {
  const {
    mapId,
    version,
    mapBounds,
    blocks,
    places,
    roadNodes,
    roadSegments,
    placeAccess,
    parcels,
    landUses,
    waters,
    square,
    middle,
    bank,
    rail,
  } = map;
  return {
    mapId,
    version,
    bounds: mapBounds,
    blocks,
    places,
    roadNodes,
    roadSegments,
    placeAccess,
    parcels,
    landUses,
    ...(waters === undefined ? {} : { waters }),
    ...(square === undefined ? {} : { square }),
    ...(middle === undefined ? {} : { middle }),
    ...(bank === undefined ? {} : { bank }),
    ...(rail === undefined ? {} : { rail }),
    transitLines: map.transitLines.map((line) => ({
      ...line,
      rideSeconds: busRideSeconds(map, line.stops),
    })),
  };
}
