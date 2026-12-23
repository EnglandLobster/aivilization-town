/**
 * The generation-2 county-seat street map (`county-seat-streets-v1`): a real county town's core
 * (roughly 1.6 km across) plus the farmland, woodland and building-material yards 2–4 km outside.
 *
 * Everything is plain data: place coordinates in metres (x east, y south from the map's top-left),
 * the connected street graph of junction nodes and road segments with lengths, each place's road
 * access, street blocks, land parcels (the W3 grant lots, the commons, and every opening firm and
 * household parcel), and the two bus lines. The world compiles the street graph into walking links
 * (~1.2 m/s); the map is exported whole for the living map.
 */
import type { RoadNetworkSpatial, SpatialTerms } from '@aivilization/world';
import {
  TOWN_ROAD_NETWORK_VERSION,
  TOWN_WALKING_SPEED_M_PER_SECOND,
  compileRoadNetworkLinks,
  roadTravelSeconds,
} from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_PLACES } from './base/spatial';
import { COUNTY_LAND_RESERVE } from './base/w3/clauses/land';
import type { CountyOpening } from './base';

export const COUNTY_G2_MAP_ID = 'county-seat-streets-v1';
export const COUNTY_G2_BUS_SPEED_M_PER_SECOND = 3.5;
export const COUNTY_G2_MAP_BOUNDS = { widthM: 4800, heightM: 5000 } as const;

export const COUNTY_G2_MAP_PLACE_TYPES: Extract<
  SpatialTerms,
  { layout: 'explicit-areas' }
>['placeTypes'] = {
  镇口: { role: 'social', activityAffinities: ['socialize', 'trade', 'work'] },
  菜市: { role: 'market', activityAffinities: ['trade', 'socialize', 'work'] },
  超市: { role: 'market', activityAffinities: ['trade', 'work'] },
  面馆: { role: 'food', activityAffinities: ['eat', 'socialize', 'trade', 'work'] },
  食堂: { role: 'food', activityAffinities: ['eat', 'socialize', 'work'] },
  茶馆: { role: 'food', activityAffinities: ['socialize', 'eat', 'work'] },
  酒馆: { role: 'food', activityAffinities: ['socialize', 'eat', 'work'] },
  旅馆: { role: 'residence', activityAffinities: ['sleep', 'socialize', 'work'] },
  球馆: { role: 'social', activityAffinities: ['socialize', 'health', 'work'] },
  成衣铺: { role: 'market', activityAffinities: ['trade', 'work'] },
  家具店: { role: 'market', activityAffinities: ['trade', 'work'] },
  家电行: { role: 'market', activityAffinities: ['trade', 'work'] },
  日杂店: { role: 'market', activityAffinities: ['trade', 'work'] },
  理发店: { role: 'market', activityAffinities: ['trade', 'socialize', 'work'] },
  修理铺: { role: 'production', activityAffinities: ['work', 'trade'] },
  职教中心: { role: 'education', activityAffinities: ['study', 'work'] },
  卫生室: { role: 'healthcare', activityAffinities: ['health', 'socialize', 'work'] },
  小学: { role: 'education', activityAffinities: ['study', 'socialize', 'work'] },
  中学: { role: 'education', activityAffinities: ['study', 'socialize', 'work'] },
  镇政府: { role: 'social', activityAffinities: ['socialize', 'trade', 'work'] },
  农田: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  磨坊: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  砖窑: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  水泥作坊: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  木工房: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  豆腐坊: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  屠宰点: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  油坊: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  运输队: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  仓库: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  纺织作坊: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  成衣作坊: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  五金作坊: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  变电所: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  住宅: { role: 'residence', activityAffinities: ['sleep', 'socialize'] },
  林地: { role: 'production', activityAffinities: ['work', 'produce'] },
  渔场: { role: 'production', activityAffinities: ['work', 'produce'] },
  供水站: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
};

type PlaceSpec = {
  readonly locationId: string;
  readonly x: number;
  readonly y: number;
  readonly block: string;
  readonly widthM: number;
  readonly heightM: number;
};

/** Every place's street front / access point in metres and its block. */
export const COUNTY_G2_PLACE_GEOMETRY: readonly PlaceSpec[] = deepFreeze([
  { locationId: 'county-gate', x: 3700, y: 2600, block: '车站街', widthM: 70, heightM: 50 },
  { locationId: 'county-market', x: 2400, y: 2500, block: '集市广场', widthM: 90, heightM: 70 },
  { locationId: 'county-supermarket', x: 3100, y: 2500, block: '主街', widthM: 70, heightM: 55 },
  { locationId: 'county-noodle-shop', x: 2900, y: 2500, block: '主街', widthM: 45, heightM: 40 },
  { locationId: 'county-restaurant', x: 2550, y: 2500, block: '集市广场', widthM: 70, heightM: 55 },
  { locationId: 'county-teahouse', x: 3000, y: 3100, block: '河沿', widthM: 55, heightM: 45 },
  { locationId: 'county-tavern', x: 3200, y: 3100, block: '河沿', widthM: 45, heightM: 40 },
  { locationId: 'county-inn', x: 3500, y: 2200, block: '车站街', widthM: 55, heightM: 50 },
  { locationId: 'county-gym', x: 2800, y: 2000, block: '新街', widthM: 80, heightM: 60 },
  { locationId: 'county-clothing', x: 3300, y: 2500, block: '东街', widthM: 45, heightM: 40 },
  { locationId: 'county-furniture', x: 1850, y: 2500, block: '西街', widthM: 60, heightM: 55 },
  { locationId: 'county-appliance', x: 1700, y: 2500, block: '西街', widthM: 55, heightM: 50 },
  { locationId: 'county-grocery', x: 2800, y: 2900, block: '南巷', widthM: 45, heightM: 40 },
  { locationId: 'county-barber', x: 3000, y: 2250, block: '东街', widthM: 35, heightM: 35 },
  { locationId: 'county-repair', x: 1550, y: 2500, block: '西街', widthM: 45, heightM: 40 },
  { locationId: 'county-vocational', x: 2250, y: 2000, block: '新街', widthM: 90, heightM: 70 },
  { locationId: 'county-clinic', x: 2600, y: 2250, block: '集市广场', widthM: 70, heightM: 55 },
  { locationId: 'county-school', x: 2000, y: 2000, block: '新街', widthM: 110, heightM: 90 },
  { locationId: 'county-middle', x: 1800, y: 2000, block: '新街', widthM: 100, heightM: 80 },
  { locationId: 'county-office', x: 2300, y: 2500, block: '集市广场', widthM: 75, heightM: 60 },
  { locationId: 'farm-fields', x: 2100, y: 400, block: '农田', widthM: 180, heightM: 120 },
  { locationId: 'county-mill', x: 3100, y: 2700, block: '南巷', widthM: 50, heightM: 45 },
  { locationId: 'county-brickworks', x: 2850, y: 4600, block: '南郊', widthM: 120, heightM: 90 },
  { locationId: 'county-cement', x: 3300, y: 4600, block: '南郊', widthM: 100, heightM: 80 },
  { locationId: 'county-carpentry', x: 3450, y: 2900, block: '南巷', widthM: 60, heightM: 55 },
  { locationId: 'county-tofu', x: 2100, y: 2250, block: '北巷', widthM: 45, heightM: 40 },
  { locationId: 'county-slaughter', x: 3100, y: 2250, block: '北巷', widthM: 55, heightM: 45 },
  { locationId: 'county-oil-press', x: 1850, y: 2250, block: '北巷', widthM: 50, heightM: 45 },
  { locationId: 'county-transport', x: 3500, y: 2600, block: '车站街', widthM: 80, heightM: 60 },
  { locationId: 'county-warehouse', x: 3500, y: 2800, block: '车站街', widthM: 90, heightM: 70 },
  { locationId: 'county-textile', x: 2800, y: 2700, block: '南巷', widthM: 65, heightM: 55 },
  { locationId: 'county-garment', x: 3100, y: 2950, block: '南巷', widthM: 60, heightM: 50 },
  { locationId: 'county-hardware', x: 3250, y: 2900, block: '南巷', widthM: 50, heightM: 45 },
  { locationId: 'county-power', x: 3300, y: 2000, block: '新街', widthM: 70, heightM: 55 },
  { locationId: 'county-home-1', x: 3400, y: 2400, block: '东街', widthM: 55, heightM: 45 },
  { locationId: 'county-home-2', x: 3400, y: 2800, block: '东街', widthM: 55, heightM: 45 },
  { locationId: 'county-home-3', x: 2000, y: 2600, block: '老巷', widthM: 55, heightM: 45 },
  { locationId: 'county-home-4', x: 1700, y: 2650, block: '老巷', widthM: 55, heightM: 45 },
  { locationId: 'county-home-5', x: 2100, y: 2900, block: '南巷', widthM: 55, heightM: 45 },
  { locationId: 'county-home-6', x: 2350, y: 2250, block: '北巷', widthM: 55, heightM: 45 },
  { locationId: 'county-home-7', x: 2400, y: 2000, block: '新街', widthM: 55, heightM: 45 },
  { locationId: 'county-home-8', x: 3400, y: 3100, block: '河沿', widthM: 55, heightM: 45 },
  { locationId: 'county-woodlot', x: 2850, y: 250, block: '北坡', widthM: 180, heightM: 130 },
  { locationId: 'county-fishpond', x: 3600, y: 3100, block: '河沿', widthM: 100, heightM: 55 },
  { locationId: 'county-water', x: 3500, y: 3000, block: '车站街', widthM: 50, heightM: 45 },
]);

const BLOCKS = [
  { blockId: '东街', name: '东街', kind: 'street' as const },
  { blockId: '西街', name: '西街', kind: 'street' as const },
  { blockId: '主街', name: '主街', kind: 'street' as const },
  { blockId: '集市广场', name: '集市广场', kind: 'square' as const },
  { blockId: '南巷', name: '南巷', kind: 'lane' as const },
  { blockId: '北巷', name: '北巷', kind: 'lane' as const },
  { blockId: '老巷', name: '老巷', kind: 'lane' as const },
  { blockId: '新街', name: '新街', kind: 'street' as const },
  { blockId: '河沿', name: '河沿', kind: 'riverside' as const },
  { blockId: '车站街', name: '车站街', kind: 'street' as const },
  { blockId: '北坡', name: '北坡', kind: 'outer' as const },
  { blockId: '农田', name: '农田', kind: 'outer' as const },
  { blockId: '南郊', name: '南郊', kind: 'outer' as const },
] as const;

type Street = {
  readonly name: string;
  readonly kind: 'street' | 'lane' | 'rural' | 'path';
  readonly points: readonly (string | readonly [number, number])[];
};

const STREETS: readonly Street[] = [
  {
    name: '主街',
    kind: 'street',
    points: [
      'county-repair',
      'county-appliance',
      'county-furniture',
      [2000, 2500],
      [2250, 2500],
      'county-office',
      'county-market',
      'county-restaurant',
      'county-noodle-shop',
      [2800, 2500],
      'county-supermarket',
      'county-clothing',
      [3400, 2500],
      [3500, 2500],
    ],
  },
  {
    name: '北巷',
    kind: 'lane',
    points: [
      'county-oil-press',
      'county-tofu',
      [2250, 2250],
      'county-home-6',
      'county-clinic',
      [2800, 2250],
      'county-barber',
      'county-slaughter',
    ],
  },
  {
    name: '新街',
    kind: 'street',
    points: [
      'county-middle',
      'county-school',
      'county-vocational',
      'county-home-7',
      'county-gym',
      [3100, 2000],
      'county-power',
      [3400, 2000],
      [3500, 2000],
    ],
  },
  {
    name: '南巷',
    kind: 'lane',
    points: [
      [2000, 2900],
      'county-home-5',
      [2250, 2900],
      [2600, 2900],
      'county-grocery',
      [3100, 2900],
      'county-hardware',
      [3400, 2900],
      'county-carpentry',
      [3500, 2900],
    ],
  },
  {
    name: '河沿',
    kind: 'path',
    points: [
      [2250, 3100],
      [2800, 3100],
      'county-teahouse',
      [3100, 3100],
      'county-tavern',
      'county-home-8',
      'county-fishpond',
    ],
  },
  {
    name: '车站街',
    kind: 'street',
    points: [
      [3500, 2000],
      'county-inn',
      [3500, 2500],
      'county-transport',
      'county-warehouse',
      [3500, 2900],
      'county-water',
      [3500, 3100],
    ],
  },
  {
    name: '车站街支路',
    kind: 'street',
    points: ['county-transport', 'county-gate'],
  },
  { name: '西街支巷', kind: 'lane', points: ['county-appliance', 'county-home-4'] },
  { name: '油坊巷', kind: 'lane', points: ['county-oil-press', 'county-furniture'] },
  {
    name: '西巷',
    kind: 'lane',
    points: ['county-school', [2000, 2250], [2000, 2500], 'county-home-3', [2000, 2900]],
  },
  {
    name: '集市街',
    kind: 'lane',
    points: [
      [2250, 2000],
      [2250, 2250],
      [2250, 2500],
      [2250, 2900],
      [2250, 3100],
    ],
  },
  {
    name: '东巷',
    kind: 'lane',
    points: [
      'county-gym',
      [2800, 2250],
      [2800, 2500],
      'county-textile',
      'county-grocery',
      [2800, 3100],
    ],
  },
  {
    name: '新街东巷',
    kind: 'lane',
    points: [
      [3100, 2000],
      'county-slaughter',
      'county-supermarket',
      'county-mill',
      [3100, 2900],
      'county-garment',
      [3100, 3100],
    ],
  },
  {
    name: '车站西巷',
    kind: 'lane',
    points: [
      [3400, 2000],
      'county-home-1',
      [3400, 2500],
      'county-home-2',
      [3400, 2900],
      'county-home-8',
    ],
  },
  {
    name: '北出镇路',
    kind: 'rural',
    points: ['county-school', [2000, 1500], [2050, 1000], 'farm-fields'],
  },
  {
    name: '北坡林道',
    kind: 'rural',
    points: [[2000, 1500], [2850, 1100], 'county-woodlot'],
  },
  {
    name: '南出镇路',
    kind: 'rural',
    points: [[2800, 3100], [2800, 3700], [2850, 4300], 'county-brickworks'],
  },
  {
    name: '砖窑岔路',
    kind: 'rural',
    points: [[2800, 3700], [3250, 3700], [3300, 4300], 'county-cement'],
  },
];

const TRANSIT_LINES: RoadNetworkSpatial['transitLines'] = deepFreeze([
  {
    lineId: 'line-centre-west',
    name: '1路 集市—新街—学校',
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
    name: '2路 集市—车站—镇口',
    fromAreaId: 'area-old-town-center',
    toAreaId: 'area-east-industrial-logistics',
    stops: ['county-market', 'county-gate'],
    headwayMs: 30 * 60_000,
    seatCapacity: 24,
    farePerSegment: 200,
    waitForNextSeat: true,
  },
]);

const LAND_USES: RoadNetworkSpatial['landUses'] = deepFreeze([
  {
    useId: 'land-farmland-north',
    name: '丰收合作社北片农田',
    kind: 'farmland',
    x: 1750,
    y: 220,
    widthM: 520,
    heightM: 420,
    areaSqm: 218_400,
  },
  {
    useId: 'land-woodland-north',
    name: '北坡林地',
    kind: 'woodland',
    x: 2620,
    y: 140,
    widthM: 480,
    heightM: 380,
    areaSqm: 182_400,
  },
  {
    useId: 'land-kiln-south',
    name: '南窑砖瓦取土区',
    kind: 'kiln',
    x: 2700,
    y: 4450,
    widthM: 330,
    heightM: 260,
    areaSqm: 85_800,
  },
  {
    useId: 'land-cement-south',
    name: '南郊水泥原料场',
    kind: 'earth-pit',
    x: 3200,
    y: 4380,
    widthM: 300,
    heightM: 260,
    areaSqm: 78_000,
  },
  {
    useId: 'land-sand-pit-west',
    name: '西河采砂场',
    kind: 'sand-pit',
    x: 950,
    y: 3900,
    widthM: 440,
    heightM: 320,
    areaSqm: 140_800,
  },
  {
    useId: 'land-river',
    name: '南河河面',
    kind: 'water',
    x: 2200,
    y: 3260,
    widthM: 1500,
    heightM: 130,
    areaSqm: 195_000,
  },
]);

const RENT_BAND: Readonly<Record<string, 'prime' | 'main' | 'side' | 'back' | 'outer'>> = {
  集市广场: 'prime',
  主街: 'main',
  东街: 'main',
  西街: 'main',
  车站街: 'main',
  新街: 'side',
  河沿: 'side',
  南巷: 'side',
  北巷: 'side',
  老巷: 'back',
  北坡: 'outer',
  农田: 'outer',
  南郊: 'outer',
};

function builtStreetGraph() {
  const placeByLocationId = new Map(
    COUNTY_G2_PLACE_GEOMETRY.map((place) => [place.locationId, place]),
  );
  const placeByCoordinate = new Map(
    COUNTY_G2_PLACE_GEOMETRY.map((place) => [`${place.x},${place.y}`, place.locationId]),
  );
  const nodes = new Map<string, RoadNetworkSpatial['roadNodes'][number]>();
  const segments: RoadNetworkSpatial['roadSegments'][number][] = [];
  const coordinateToNode = new Map<string, string>();
  const nodeSequence = { junctions: 0, segments: 0 };
  const pointOf = (token: string | readonly [number, number]) => {
    if (typeof token === 'string') {
      const place = placeByLocationId.get(token);
      if (place === undefined) throw new Error(`county-g2-map-unknown-place:${token}`);
      return { key: `${place.x},${place.y}`, x: place.x, y: place.y, placeId: token };
    }
    return { key: `${token[0]},${token[1]}`, x: token[0], y: token[1] };
  };
  const nodeFor = (token: string | readonly [number, number]): string => {
    const point = pointOf(token);
    const known = coordinateToNode.get(point.key);
    if (known !== undefined) return known;
    const placeId = 'placeId' in point ? point.placeId : placeByCoordinate.get(point.key);
    let nodeId: string;
    if (placeId !== undefined) {
      nodeId = `node-${placeId}`;
      nodes.set(nodeId, {
        nodeId,
        x: point.x,
        y: point.y,
        kind: 'frontage',
      });
    } else {
      nodeSequence.junctions += 1;
      nodeId = `node-j-${String(nodeSequence.junctions).padStart(3, '0')}`;
      nodes.set(nodeId, {
        nodeId,
        x: point.x,
        y: point.y,
        kind: 'intersection',
      });
    }
    coordinateToNode.set(point.key, nodeId);
    return nodeId;
  };
  for (const street of STREETS) {
    const nodeIds = street.points.map(nodeFor);
    for (let index = 0; index < nodeIds.length - 1; index += 1) {
      const fromNodeId = nodeIds[index]!;
      const toNodeId = nodeIds[index + 1]!;
      const from = nodes.get(fromNodeId)!;
      const to = nodes.get(toNodeId)!;
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      if (!(length > 0)) continue;
      nodeSequence.segments += 1;
      segments.push({
        segmentId: `seg-${String(nodeSequence.segments).padStart(3, '0')}`,
        fromNodeId,
        toNodeId,
        lengthM: Math.round(length * 10) / 10,
        name: street.name,
        kind: street.kind,
      });
    }
  }
  return { nodes: [...nodes.values()], segments, coordinateToNode };
}

function placeTypesFor(): RoadNetworkSpatial['placeTypes'] {
  // The map's own list already carries `work` on every trade; still obey the opening firms' rule
  // for any place type not listed there.
  return COUNTY_G2_MAP_PLACE_TYPES;
}

function parcelRectForPlace(
  place: PlaceSpec,
  index: number,
  areaSqm: number,
  widthM?: number,
): { x: number; y: number; widthM: number; heightM: number } {
  const width = widthM ?? Math.max(8, Math.round(Math.sqrt(areaSqm) * 0.55));
  const height = Math.max(8, Math.round(areaSqm / width));
  // Spread a home's households in a small grid behind the street front so each has its own lot.
  const ring = index % 12;
  const col = ring % 4;
  const row = Math.floor(ring / 4);
  const offsetX = (col - 1.5) * (width + 4);
  const offsetY = 18 + row * (height + 4);
  return {
    x: Math.max(
      0,
      Math.min(COUNTY_G2_MAP_BOUNDS.widthM - width, Math.round(place.x + offsetX - width / 2)),
    ),
    y: Math.max(0, Math.min(COUNTY_G2_MAP_BOUNDS.heightM - height, Math.round(place.y + offsetY))),
    widthM: width,
    heightM: height,
  };
}

/** The static grant and commons parcels that the W3 / commons terms refer to by id. */
const STATIC_PARCELS: RoadNetworkSpatial['parcels'] = deepFreeze([
  {
    parcelId: 'parcel-grant-centre-1',
    x: 2400,
    y: 2470,
    widthM: 10,
    heightM: 15,
    areaSqm: 150,
    use: 'commercial',
    block: '集市广场',
    locationId: 'county-market',
    frontage: true,
    rentBand: 'prime',
  },
  {
    parcelId: 'parcel-grant-east-1',
    x: 3430,
    y: 2680,
    widthM: 30,
    heightM: 40,
    areaSqm: 1_200,
    use: 'industrial',
    block: '车站街',
    locationId: 'county-warehouse',
    rentBand: 'main',
  },
  {
    parcelId: 'parcel-grant-west-1',
    x: 1620,
    y: 2740,
    widthM: 10,
    heightM: 20,
    areaSqm: 200,
    use: 'residential',
    block: '老巷',
    rentBand: 'back',
  },
  {
    parcelId: 'parcel-grant-west-2',
    x: 1760,
    y: 2760,
    widthM: 10,
    heightM: 20,
    areaSqm: 200,
    use: 'residential',
    block: '老巷',
    rentBand: 'back',
  },
  {
    parcelId: 'parcel-grant-west-3',
    x: 1900,
    y: 2740,
    widthM: 10,
    heightM: 20,
    areaSqm: 200,
    use: 'residential',
    block: '老巷',
    rentBand: 'back',
  },
  ...COUNTY_LAND_RESERVE.map((lot) => ({
    ...lot.at,
    parcelId: lot.parcelId,
    areaSqm: lot.areaSqm,
    use: lot.use,
  })),
  {
    parcelId: 'parcel-commons-woodlot',
    x: 2580,
    y: 120,
    widthM: 540,
    heightM: 360,
    areaSqm: 194_400,
    use: 'commons',
    block: '北坡',
    locationId: 'county-woodlot',
    rentBand: 'outer',
  },
  {
    parcelId: 'parcel-commons-fishpond',
    x: 3500,
    y: 3140,
    widthM: 100,
    heightM: 60,
    areaSqm: 6_000,
    use: 'commons',
    block: '河沿',
    locationId: 'county-fishpond',
    rentBand: 'side',
  },
]);

/** A shop's parcel, behind its street front. */
export function parcelOnMap(
  locationId: string,
  parcelId: string,
  areaSqm: number,
): RoadNetworkSpatial['parcels'][number] {
  const place = COUNTY_G2_PLACE_GEOMETRY.find((entry) => entry.locationId === locationId);
  if (place === undefined) throw new Error(`county-g2-map-unknown-place:${locationId}`);
  return {
    parcelId,
    ...parcelRectForPlace(place, 0, areaSqm),
    areaSqm,
    use: 'production',
    block: place.block,
    locationId,
    rentBand: RENT_BAND[place.block] ?? 'side',
  };
}

function openingParcels(opening: CountyOpening): RoadNetworkSpatial['parcels'] {
  const geometry = new Map(COUNTY_G2_PLACE_GEOMETRY.map((place) => [place.locationId, place]));
  const parcels: RoadNetworkSpatial['parcels'][number][] = [];
  const homeIndexByPlace = new Map<string, number>();
  const openingParcelById = new Map(opening.parcels.map((parcel) => [parcel.parcelId, parcel]));
  for (const enterprise of opening.enterprises) {
    const place = geometry.get(enterprise.placeId);
    if (place === undefined) continue;
    const parcelId = `parcel-e-${enterprise.id}`;
    const areaSqm = openingParcelById.get(parcelId)?.areaSqm ?? 2_400;
    parcels.push(parcelOnMap(place.locationId, parcelId, areaSqm));
  }
  for (const household of opening.households) {
    const place = geometry.get(household.residenceLocationId);
    if (place === undefined) continue;
    const parcelId = `parcel-h-${household.householdId}`;
    const index = homeIndexByPlace.get(place.locationId) ?? 0;
    homeIndexByPlace.set(place.locationId, index + 1);
    const areaSqm = openingParcelById.get(parcelId)?.areaSqm ?? 120;
    const rect = parcelRectForPlace(place, index, areaSqm, 8);
    parcels.push({
      parcelId,
      ...rect,
      areaSqm,
      use: 'residence',
      block: place.block,
      locationId: place.locationId,
      rentBand: RENT_BAND[place.block] ?? 'back',
    });
  }
  return parcels;
}

export type BuildCountyG2MapInput = {
  readonly opening: CountyOpening;
  readonly homeCapacity: number;
  readonly includeWater: boolean;
};

/** Build the complete road-network spatial terms for one generation-2 opening. */
export function countyG2RoadNetworkSpatial(input: BuildCountyG2MapInput): RoadNetworkSpatial {
  const { opening, homeCapacity, includeWater } = input;
  const baseCapacity = new Map(COUNTY_PLACES.map((place) => [place.locationId, place.capacity]));
  const placeIdsAllowed = new Set(
    COUNTY_G2_PLACE_GEOMETRY.filter((place) =>
      place.locationId !== 'county-water' &&
      place.locationId !== 'county-woodlot' &&
      place.locationId !== 'county-fishpond'
        ? baseCapacity.has(place.locationId) ||
          opening.enterprises.some((enterprise) => enterprise.placeId === place.locationId)
        : true,
    )
      .filter((place) => includeWater || place.locationId !== 'county-water')
      .map((place) => place.locationId),
  );
  // The base map covers every county place type; any opening firm at a place not in the old table
  // still has its own opening place in the county opening.
  for (const enterprise of opening.enterprises)
    if (!placeIdsAllowed.has(enterprise.placeId) && enterprise.placeId !== 'county-water') {
      placeIdsAllowed.add(enterprise.placeId);
      if (!COUNTY_G2_PLACE_GEOMETRY.some((place) => place.locationId === enterprise.placeId)) {
        throw new Error(`county-g2-map-missing-enterprise-place:${enterprise.placeId}`);
      }
    }

  const geometry = COUNTY_G2_PLACE_GEOMETRY.filter((place) =>
    placeIdsAllowed.has(place.locationId),
  );
  const allowedSegments = builtStreetGraph();
  // Keep the full street graph (all nodes/segments) so roads stay connected even if an optional
  // place is absent; the optional place's frontage simply remains a road junction.
  const places: RoadNetworkSpatial['places'] = geometry.map((place) => {
    const base = COUNTY_PLACES.find((entry) => entry.locationId === place.locationId);
    const type =
      base?.type ??
      (place.locationId === 'county-woodlot'
        ? '林地'
        : place.locationId === 'county-fishpond'
          ? '渔场'
          : '供水站');
    const capacity =
      type === '住宅'
        ? homeCapacity
        : (base?.capacity ?? (type === '林地' ? 40 : type === '渔场' ? 30 : 16));
    const width = place.widthM / COUNTY_G2_MAP_BOUNDS.widthM;
    const height = place.heightM / COUNTY_G2_MAP_BOUNDS.heightM;
    const cx = place.x / COUNTY_G2_MAP_BOUNDS.widthM;
    const cy = place.y / COUNTY_G2_MAP_BOUNDS.heightM;
    return {
      locationId: place.locationId,
      name:
        base?.name ??
        (place.locationId === 'county-woodlot'
          ? '北坡林地'
          : place.locationId === 'county-fishpond'
            ? '河沿鱼塘'
            : '镇供水站'),
      type,
      areaId: 'county-seat',
      capacity,
      x: place.x,
      y: place.y,
      block: place.block,
      widthM: place.widthM,
      heightM: place.heightM,
      mapPosition: {
        x: Math.min(1, Math.max(0, cx - width / 2)),
        y: Math.min(1, Math.max(0, cy - height / 2)),
        width: Math.min(1, width),
        height: Math.min(1, height),
      },
    };
  });
  const placeAccess: RoadNetworkSpatial['placeAccess'] = geometry.map((place) => ({
    locationId: place.locationId,
    roadNodeId: `node-${place.locationId}`,
    accessM: 0,
  }));
  const parcels = [...STATIC_PARCELS, ...openingParcels(opening)];
  const map: RoadNetworkSpatial = {
    layout: 'explicit-areas',
    version: TOWN_ROAD_NETWORK_VERSION,
    mapId: COUNTY_G2_MAP_ID,
    mapBounds: COUNTY_G2_MAP_BOUNDS,
    walkSpeedMPerSecond: TOWN_WALKING_SPEED_M_PER_SECOND,
    areas: [
      { areaId: 'county', name: '县城', kind: 'county', parentAreaId: null },
      {
        areaId: 'county-seat',
        name: '县城街区',
        kind: 'settlement',
        parentAreaId: 'county',
        gatewayLocationId: 'county-gate',
      },
    ],
    placeTypes: placeTypesFor(),
    blocks: BLOCKS,
    places,
    roadNodes: allowedSegments.nodes,
    roadSegments: allowedSegments.segments,
    placeAccess,
    parcels,
    transitLines: TRANSIT_LINES,
    landUses: LAND_USES,
    links: [],
  };
  return deepFreeze({
    ...map,
    links: compileRoadNetworkLinks(map),
  });
}

const RENT_BAND_MULTIPLIER = {
  prime: { enterprise: 1.6, home: 1.4 },
  main: { enterprise: 1.25, home: 1.15 },
  side: { enterprise: 1, home: 1 },
  back: { enterprise: 0.7, home: 0.75 },
  outer: { enterprise: 0.5, home: 0.6 },
} as const;

/** The street rent band of a place on the county map. */
export function rentBandOfPlace(locationId: string): 'prime' | 'main' | 'side' | 'back' | 'outer' {
  const place = COUNTY_G2_PLACE_GEOMETRY.find((entry) => entry.locationId === locationId);
  return place === undefined ? 'side' : (RENT_BAND[place.block] ?? 'side');
}

/**
 * Opening default rents follow the street bands (owner authorisation 2026-12-15): market-square
 * frontage and the main street dearer, back lanes and outer production land cheaper. This is
 * opening definition data only; the engine never calculates a landlord's rent from a formula.
 */
export function withStreetRentDefaults(opening: CountyOpening): CountyOpening {
  const adjustedRent = (
    base: number,
    locationId: string | undefined,
    kind: 'enterprise' | 'home',
  ): number => {
    if (locationId === undefined) return base;
    const factor = RENT_BAND_MULTIPLIER[rentBandOfPlace(locationId)][kind];
    return Math.max(10_000, Math.round((base * factor) / 1_000) * 1_000);
  };
  const enterprises = opening.enterprises.map((enterprise) => ({
    ...enterprise,
    monthlyRent: adjustedRent(enterprise.monthlyRent, enterprise.placeId, 'enterprise'),
  }));
  const households = opening.households.map((household) => ({
    ...household,
    monthlyRent: adjustedRent(household.monthlyRent, household.residenceLocationId, 'home'),
  }));
  const enterpriseRent = new Map(enterprises.map((entry) => [entry.id, entry.monthlyRent]));
  const householdRent = new Map(households.map((entry) => [entry.householdId, entry.monthlyRent]));
  const leases = opening.leases.map((lease) => {
    const rent =
      lease.use === 'production'
        ? enterpriseRent.get(lease.lesseeId)
        : householdRent.get(lease.lesseeId);
    return rent === undefined ? lease : { ...lease, rentPerPeriod: rent };
  });
  return {
    ...opening,
    enterprises,
    households,
    leases,
  };
}

/**
 * The whole map as one JSON-safe object for the living map: coordinates, streets, access, parcels,
 * land uses, bus lines (with their computed in-vehicle seconds) and the compiled walking links.
 */
export function exportCountyG2Map(spatial: RoadNetworkSpatial) {
  const map = spatial;
  return {
    mapId: map.mapId,
    version: map.version,
    bounds: map.mapBounds,
    walkSpeedMPerSecond: map.walkSpeedMPerSecond,
    busSpeedMPerSecond: COUNTY_G2_BUS_SPEED_M_PER_SECOND,
    blocks: map.blocks,
    places: map.places,
    roadNodes: map.roadNodes,
    roadSegments: map.roadSegments,
    placeAccess: map.placeAccess,
    parcels: map.parcels,
    landUses: map.landUses,
    transitLines: map.transitLines.map((line) => ({
      ...line,
      rideSeconds: busRideSeconds(map, line.stops),
    })),
    walkingLinks: map.links,
  };
}

/** In-vehicle seconds of a bus line between its stops, from the road distance. */
export function busRideSeconds(
  map: Pick<
    RoadNetworkSpatial,
    'places' | 'roadNodes' | 'roadSegments' | 'placeAccess' | 'walkSpeedMPerSecond'
  >,
  stops: readonly string[],
): number {
  const from = stops[0]!;
  const to = stops[stops.length - 1]!;
  const walkSeconds = roadTravelSeconds(map, from, to) ?? 0;
  const distanceM = walkSeconds * map.walkSpeedMPerSecond;
  return Math.max(60, Math.ceil(distanceM / COUNTY_G2_BUS_SPEED_M_PER_SECOND));
}
