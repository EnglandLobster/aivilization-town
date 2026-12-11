/**
 * `metro-town-2024-v4` five-district space (W4 Wave 0 skeleton, RFC W4 §9 五区).
 *
 * Five functional districts: the old core, the central business district, the west residential
 * quarter, the east industrial and logistics quarter and the south science-and-education new town.
 * The districts are data: their ids, functions, resident shares, place shares at N = 500 and opening
 * facilities. One settlement area holds every place (a district is a compute and distance boundary,
 * never a wall, as in county v3); each place hangs off its district hub, and the hubs are linked by
 * the inter-district walking times below. The functional-districts clause over these places is
 * block Ⅱ's (`clauses/w3Adapt.ts`); there is no land-price score anywhere on the write side.
 *
 * The place types reuse the county v2 catalogue and add the few a metro needs (bank, office tower,
 * hospital, research institute, court). Data only; the explicit-areas layout is validated by
 * `world`.
 */
import type { SpatialTerms } from '@aivilization/world';
import { COUNTY_V2_SPATIAL } from '../countyTown2024V2/spatial';
import { deepFreeze } from '../deepFreeze';
import { metroV4ScaleRow, type MetroV4ScaleRow } from './scale';

type ExplicitSpatial = Extract<SpatialTerms, { layout: 'explicit-areas' }>;

export const METRO_V4_DISTRICT_IDS = [
  'district-old-core',
  'district-cbd',
  'district-west-residential',
  'district-east-industrial-logistics',
  'district-south-science-education',
] as const;
export type MetroV4DistrictId = (typeof METRO_V4_DISTRICT_IDS)[number];

export type MetroV4District = {
  readonly districtId: MetroV4DistrictId;
  readonly name: string;
  readonly function:
    | 'old-core'
    | 'central-business'
    | 'west-residential'
    | 'east-industrial-logistics'
    | 'south-science-education';
  /** Share of residents, in basis points (sums to 10 000). */
  readonly residentShareBps: number;
  /** Places at N = 500 (sums to 90); other sizes scale by the same proportion. */
  readonly placesAtN500: number;
  /** The opening facilities the RFC lists for the district (descriptive). */
  readonly openingFacilities: readonly string[];
  /** Short id prefix of the district's places. */
  readonly placePrefix: string;
  /** The district hub's place type; every other place of the district links to the hub. */
  readonly hubType: string;
  /** Place types that fill the district after its facilities, cycled in order. */
  readonly fillTypes: readonly string[];
};

export const METRO_V4_DISTRICTS: readonly MetroV4District[] = deepFreeze([
  {
    districtId: 'district-old-core',
    name: '老城中心',
    function: 'old-core',
    residentShareBps: 2_000,
    placesAtN500: 20,
    openingFacilities: ['市场', '诊所 1', '小学 1', '公营镇银行'],
    placePrefix: 'old',
    hubType: '菜市',
    fillTypes: ['住宅', '面馆', '住宅', '日杂店', '住宅', '茶馆', '成衣铺', '理发店'],
  },
  {
    districtId: 'district-cbd',
    name: '中央商务区',
    function: 'central-business',
    residentShareBps: 800,
    placesAtN500: 12,
    openingFacilities: ['商业银行甲总部', '商业银行乙', '市政厅', '法院'],
    placePrefix: 'cbd',
    hubType: '镇政府',
    fillTypes: ['写字楼', '住宅', '超市', '写字楼', '酒馆', '住宅'],
  },
  {
    districtId: 'district-west-residential',
    name: '城西居住',
    function: 'west-residential',
    residentShareBps: 3_700,
    placesAtN500: 24,
    openingFacilities: ['诊所 1', '小学 1', '中学 1', '银行甲分支'],
    placePrefix: 'west',
    hubType: '住宅',
    fillTypes: ['住宅', '住宅', '日杂店', '住宅', '修理铺', '住宅', '食堂', '住宅'],
  },
  {
    districtId: 'district-east-industrial-logistics',
    name: '城东工业物流',
    function: 'east-industrial-logistics',
    residentShareBps: 1_500,
    placesAtN500: 18,
    openingFacilities: ['批发仓', '货运站', '口岸'],
    placePrefix: 'east',
    hubType: '运输队',
    fillTypes: ['砖窑', '住宅', '木工房', '磨坊', '五金作坊', '住宅', '纺织作坊', '屠宰点'],
  },
  {
    districtId: 'district-south-science-education',
    name: '城南科教新区',
    function: 'south-science-education',
    residentShareBps: 2_000,
    placesAtN500: 16,
    openingFacilities: ['综合医院 1', '诊所 1', '职业学院', '研究所'],
    placePrefix: 'south',
    hubType: '医院',
    fillTypes: ['住宅', '住宅', '球馆', '住宅', '超市', '住宅'],
  },
] satisfies readonly MetroV4District[]);

/** Walking seconds between district hubs (symmetric; the matrix the hubs link by). */
const HUB_SECONDS: Readonly<Record<string, number>> = {
  'old/cbd': 480,
  'old/west': 600,
  'old/east': 900,
  'old/south': 900,
  'cbd/west': 600,
  'cbd/east': 900,
  'cbd/south': 720,
  'west/east': 1_200,
  'west/south': 1_200,
  'east/south': 1_500,
};

/** The metro place types: the county v2 catalogue plus the five a metro adds. */
export const METRO_V4_PLACE_TYPES: ExplicitSpatial['placeTypes'] = deepFreeze({
  ...(COUNTY_V2_SPATIAL as ExplicitSpatial).placeTypes,
  银行: { role: 'market', activityAffinities: ['trade', 'work'] },
  写字楼: { role: 'production', activityAffinities: ['work', 'trade'] },
  医院: { role: 'healthcare', activityAffinities: ['health', 'work'] },
  研究所: { role: 'education', activityAffinities: ['study', 'work'] },
  法院: { role: 'social', activityAffinities: ['socialize', 'work'] },
});

/** One generated place: id, type, district and capacity. */
export type MetroV4Place = {
  readonly locationId: string;
  readonly name: string;
  readonly type: string;
  readonly districtId: MetroV4DistrictId;
  readonly capacity: number;
};

/** The facility kinds the scale table counts, and the district rotation each is sited by. */
const FACILITY_ROTATION: readonly {
  readonly count: (row: MetroV4ScaleRow) => number;
  readonly type: string;
  readonly slug: string;
  readonly districts: readonly MetroV4DistrictId[];
}[] = [
  {
    count: (row) => row.clinics,
    type: '卫生室',
    slug: 'clinic',
    districts: [
      'district-old-core',
      'district-west-residential',
      'district-south-science-education',
    ],
  },
  {
    count: (row) => row.hospitals,
    type: '医院',
    slug: 'hospital',
    districts: [
      'district-south-science-education',
      'district-west-residential',
      'district-old-core',
    ],
  },
  {
    count: (row) => row.primarySchools,
    type: '小学',
    slug: 'primary',
    districts: [
      'district-old-core',
      'district-west-residential',
      'district-south-science-education',
    ],
  },
  {
    count: (row) => row.middleSchools,
    type: '中学',
    slug: 'middle',
    districts: [
      'district-west-residential',
      'district-south-science-education',
      'district-old-core',
    ],
  },
  {
    count: (row) => row.vocationalColleges,
    type: '职教中心',
    slug: 'vocational',
    districts: ['district-south-science-education', 'district-east-industrial-logistics'],
  },
  {
    count: (row) => row.researchInstitutes,
    type: '研究所',
    slug: 'research',
    districts: ['district-south-science-education', 'district-cbd'],
  },
  {
    // Every commercial bank's head office is in the CBD; bank A's branch is in the west.
    count: (row) => row.commercialBanks,
    type: '银行',
    slug: 'bank',
    districts: ['district-cbd'],
  },
];

/** The fixed opening places of a metro of any size: the town bank, bank A's branch, civic sites. */
const FIXED_PLACES: readonly {
  readonly slug: string;
  readonly type: string;
  readonly districtId: MetroV4DistrictId;
}[] = [
  { slug: 'town-bank', type: '银行', districtId: 'district-old-core' },
  { slug: 'court', type: '法院', districtId: 'district-cbd' },
  { slug: 'bank-a-branch', type: '银行', districtId: 'district-west-residential' },
  { slug: 'wholesale', type: '仓库', districtId: 'district-east-industrial-logistics' },
  { slug: 'port', type: '镇口', districtId: 'district-east-industrial-logistics' },
];

/** The id of the city gateway: the national-road port in the east quarter. */
export const METRO_V4_GATEWAY_ID = 'east-port';

/** Split `total` by `weights` with largest remainders, deterministically. */
function apportion(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((weight) => (total * weight) / sum);
  const counts = exact.map(Math.floor);
  let left = total - counts.reduce((a, b) => a + b, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (left === 0) break;
    counts[index] = counts[index]! + 1;
    left -= 1;
  }
  return counts;
}

/** Residents per district at size N (by the resident shares). */
export function metroV4ResidentsPerDistrict(n: number): readonly number[] {
  return apportion(
    n,
    METRO_V4_DISTRICTS.map((district) => district.residentShareBps),
  );
}

/**
 * The places of a metro of size N: per district its hub, its sited facilities, the fixed opening
 * places, then fill places cycled from the district's fill types until the district's share of the
 * scale table's place count is reached. Residence capacity is sized from the residents it houses.
 */
export function metroV4Places(n: number): readonly MetroV4Place[] {
  const row = metroV4ScaleRow(n);
  const perDistrict = apportion(
    row.places,
    METRO_V4_DISTRICTS.map((district) => district.placesAtN500),
  );
  const residents = metroV4ResidentsPerDistrict(n);
  const sited = new Map<MetroV4DistrictId, { slug: string; type: string }[]>();
  for (const district of METRO_V4_DISTRICTS) sited.set(district.districtId, []);
  for (const facility of FACILITY_ROTATION)
    for (let index = 0; index < facility.count(row); index += 1) {
      const districtId = facility.districts[index % facility.districts.length]!;
      sited.get(districtId)!.push({ slug: `${facility.slug}-${index + 1}`, type: facility.type });
    }
  for (const fixed of FIXED_PLACES)
    sited.get(fixed.districtId)!.push({ slug: fixed.slug, type: fixed.type });

  const places: MetroV4Place[] = [];
  METRO_V4_DISTRICTS.forEach((district, districtIndex) => {
    const own: { slug: string; type: string }[] = [
      { slug: 'hub', type: district.hubType },
      ...sited.get(district.districtId)!,
    ];
    let fill = 0;
    while (
      own.length < perDistrict[districtIndex]! ||
      !own.some((place) => place.type === '住宅')
    ) {
      own.push({
        slug: `${String(fill + 1).padStart(3, '0')}`,
        type: district.fillTypes[fill % district.fillTypes.length]!,
      });
      fill += 1;
    }
    const homes = own.filter((place) => place.type === '住宅').length;
    const homeCapacity = Math.ceil(residents[districtIndex]! / homes) + 2;
    const seen = new Map<string, number>();
    for (const place of own) {
      const ordinal = (seen.get(place.type) ?? 0) + 1;
      seen.set(place.type, ordinal);
      places.push({
        locationId:
          place.slug === 'port' ? METRO_V4_GATEWAY_ID : `${district.placePrefix}-${place.slug}`,
        name: `${district.name}${place.type}${ordinal === 1 ? '' : ordinal}`,
        type: place.type,
        districtId: district.districtId,
        capacity: place.type === '住宅' ? homeCapacity : place.slug === 'hub' ? 300 : 120,
      });
    }
  });
  return places;
}

/** The residences of one district, in place order (the opening houses residents round-robin). */
export function metroV4ResidencesOf(
  places: readonly MetroV4Place[],
  districtId: MetroV4DistrictId,
): readonly string[] {
  return places
    .filter((place) => place.districtId === districtId && place.type === '住宅')
    .map((place) => place.locationId);
}

/** The explicit-areas spatial terms of a metro of size N. */
export function metroV4Spatial(n: number): SpatialTerms {
  const places = metroV4Places(n);
  const prefixOf = new Map(METRO_V4_DISTRICTS.map((d) => [d.districtId, d.placePrefix]));
  const links: { from: string; to: string; travelDurationSeconds: number }[] = [];
  for (const place of places) {
    const hub = `${prefixOf.get(place.districtId)!}-hub`;
    if (place.locationId !== hub)
      links.push({ from: hub, to: place.locationId, travelDurationSeconds: 180 });
  }
  const prefixes = METRO_V4_DISTRICTS.map((district) => district.placePrefix);
  for (let a = 0; a < prefixes.length; a += 1)
    for (let b = a + 1; b < prefixes.length; b += 1)
      links.push({
        from: `${prefixes[a]!}-hub`,
        to: `${prefixes[b]!}-hub`,
        travelDurationSeconds: HUB_SECONDS[`${prefixes[a]!}/${prefixes[b]!}`]!,
      });
  return deepFreeze({
    layout: 'explicit-areas',
    version: 'town-explicit-areas-v1',
    areas: [
      { areaId: 'metro', name: '都市', kind: 'county', parentAreaId: null },
      {
        areaId: 'metro-city',
        name: '都市城区',
        kind: 'settlement',
        parentAreaId: 'metro',
        gatewayLocationId: METRO_V4_GATEWAY_ID,
      },
    ],
    placeTypes: METRO_V4_PLACE_TYPES,
    places: places.map((place) => ({
      locationId: place.locationId,
      name: place.name,
      type: place.type,
      capacity: place.capacity,
      areaId: 'metro-city',
    })),
    links,
  } satisfies SpatialTerms);
}
