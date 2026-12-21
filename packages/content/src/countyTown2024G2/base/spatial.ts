/**
 * `county-town-2024-v2` spatial data: one county seat area, walkable street blocks and the places
 * the four chains and four commercial formats occupy. The gate links every place; the home blocks
 * link to the third spaces within a short walk, which is what makes an evening at the tea house or
 * the sports hall a real option rather than a teleport.
 *
 * Data only; the explicit-areas layout is validated by `world`.
 */
import type { SpatialTerms } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';

const PLACE_TYPES: Extract<SpatialTerms, { layout: 'explicit-areas' }>['placeTypes'] = {
  镇口: { role: 'social', activityAffinities: ['socialize', 'trade'] },
  菜市: { role: 'market', activityAffinities: ['trade', 'socialize'] },
  超市: { role: 'market', activityAffinities: ['trade'] },
  面馆: { role: 'food', activityAffinities: ['eat', 'socialize', 'trade'] },
  食堂: { role: 'food', activityAffinities: ['eat', 'socialize'] },
  茶馆: { role: 'food', activityAffinities: ['socialize', 'eat'] },
  酒馆: { role: 'food', activityAffinities: ['socialize', 'eat'] },
  旅馆: { role: 'residence', activityAffinities: ['sleep', 'socialize'] },
  球馆: { role: 'social', activityAffinities: ['socialize', 'health'] },
  成衣铺: { role: 'market', activityAffinities: ['trade'] },
  家具店: { role: 'market', activityAffinities: ['trade'] },
  家电行: { role: 'market', activityAffinities: ['trade'] },
  日杂店: { role: 'market', activityAffinities: ['trade'] },
  理发店: { role: 'market', activityAffinities: ['trade', 'socialize'] },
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
  变电所: { role: 'production', activityAffinities: ['work', 'produce'] },
  住宅: { role: 'residence', activityAffinities: ['sleep', 'socialize'] },
};

type Place = {
  readonly locationId: string;
  readonly name: string;
  readonly type: keyof typeof PLACE_TYPES;
  readonly capacity: number;
  readonly block: string;
};

export const COUNTY_V2_BLOCKS = [
  '东街',
  '西街',
  '南巷',
  '北巷',
  '新街',
  '河沿',
  '车站街',
  'market-square',
] as const;
export type CountyV2Block = (typeof COUNTY_V2_BLOCKS)[number];

export const COUNTY_V2_PLACES: readonly Place[] = deepFreeze([
  { locationId: 'county-gate', name: '镇口', type: '镇口', capacity: 300, block: '车站街' },
  {
    locationId: 'county-market',
    name: '县城菜市场',
    type: '菜市',
    capacity: 160,
    block: 'market-square',
  },
  { locationId: 'county-supermarket', name: '惠民超市', type: '超市', capacity: 80, block: '东街' },
  { locationId: 'county-noodle-shop', name: '陈记面馆', type: '面馆', capacity: 32, block: '东街' },
  {
    locationId: 'county-restaurant',
    name: '镇食堂',
    type: '食堂',
    capacity: 80,
    block: 'market-square',
  },
  { locationId: 'county-teahouse', name: '河沿茶馆', type: '茶馆', capacity: 40, block: '河沿' },
  { locationId: 'county-tavern', name: '小酒馆', type: '酒馆', capacity: 28, block: '河沿' },
  { locationId: 'county-inn', name: '县城旅馆', type: '旅馆', capacity: 18, block: '车站街' },
  { locationId: 'county-gym', name: '县球馆', type: '球馆', capacity: 60, block: '新街' },
  { locationId: 'county-clothing', name: '成衣铺', type: '成衣铺', capacity: 24, block: '东街' },
  { locationId: 'county-furniture', name: '家具店', type: '家具店', capacity: 24, block: '西街' },
  { locationId: 'county-appliance', name: '家电行', type: '家电行', capacity: 20, block: '西街' },
  { locationId: 'county-grocery', name: '日杂店', type: '日杂店', capacity: 40, block: '南巷' },
  { locationId: 'county-barber', name: '理发店', type: '理发店', capacity: 12, block: '东街' },
  { locationId: 'county-repair', name: '修理铺', type: '修理铺', capacity: 16, block: '西街' },
  {
    locationId: 'county-vocational',
    name: '职教中心',
    type: '职教中心',
    capacity: 60,
    block: '新街',
  },
  {
    locationId: 'county-clinic',
    name: '镇卫生院',
    type: '卫生室',
    capacity: 30,
    block: 'market-square',
  },
  { locationId: 'county-school', name: '中心小学', type: '小学', capacity: 160, block: '新街' },
  { locationId: 'county-middle', name: '镇中学', type: '中学', capacity: 120, block: '新街' },
  {
    locationId: 'county-office',
    name: '镇人民政府',
    type: '镇政府',
    capacity: 60,
    block: 'market-square',
  },
  { locationId: 'farm-fields', name: '丰收合作社农田', type: '农田', capacity: 90, block: '北巷' },
  { locationId: 'county-mill', name: '老周磨坊', type: '磨坊', capacity: 24, block: '西街' },
  {
    locationId: 'county-brickworks',
    name: '南窑砖瓦作坊',
    type: '砖窑',
    capacity: 36,
    block: '南巷',
  },
  { locationId: 'county-cement', name: '水泥作坊', type: '水泥作坊', capacity: 24, block: '南巷' },
  {
    locationId: 'county-carpentry',
    name: '张木匠家具铺',
    type: '木工房',
    capacity: 24,
    block: '西街',
  },
  { locationId: 'county-tofu', name: '豆香豆腐坊', type: '豆腐坊', capacity: 16, block: '北巷' },
  {
    locationId: 'county-slaughter',
    name: '镇生猪屠宰点',
    type: '屠宰点',
    capacity: 20,
    block: '北巷',
  },
  { locationId: 'county-oil-press', name: '老油坊', type: '油坊', capacity: 16, block: '北巷' },
  {
    locationId: 'county-transport',
    name: '镇运输队',
    type: '运输队',
    capacity: 24,
    block: '车站街',
  },
  { locationId: 'county-warehouse', name: '镇仓库', type: '仓库', capacity: 40, block: '车站街' },
  { locationId: 'county-textile', name: '纺织作坊', type: '纺织作坊', capacity: 30, block: '南巷' },
  { locationId: 'county-garment', name: '成衣作坊', type: '成衣作坊', capacity: 30, block: '南巷' },
  {
    locationId: 'county-hardware',
    name: '五金作坊',
    type: '五金作坊',
    capacity: 24,
    block: '西街',
  },
  { locationId: 'county-power', name: '镇变电所', type: '变电所', capacity: 16, block: '新街' },
  { locationId: 'county-home-1', name: '东街一号院', type: '住宅', capacity: 40, block: '东街' },
  { locationId: 'county-home-2', name: '东街二号院', type: '住宅', capacity: 40, block: '东街' },
  { locationId: 'county-home-3', name: '西街三号院', type: '住宅', capacity: 40, block: '西街' },
  { locationId: 'county-home-4', name: '西街四号院', type: '住宅', capacity: 40, block: '西街' },
  { locationId: 'county-home-5', name: '南巷五号院', type: '住宅', capacity: 40, block: '南巷' },
  { locationId: 'county-home-6', name: '北巷六号院', type: '住宅', capacity: 40, block: '北巷' },
  { locationId: 'county-home-7', name: '新街七号院', type: '住宅', capacity: 40, block: '新街' },
  { locationId: 'county-home-8', name: '河沿八号院', type: '住宅', capacity: 40, block: '河沿' },
]);

export const COUNTY_V2_RESIDENCE_LOCATIONS: readonly string[] = deepFreeze(
  COUNTY_V2_PLACES.filter((place) => place.type === '住宅').map((place) => place.locationId),
);

/** The blocks' third spaces; homes link here with a short walk. */
const THIRD_SPACES = ['county-teahouse', 'county-tavern', 'county-gym', 'county-inn'];

function links() {
  const result: { from: string; to: string; travelDurationSeconds: number }[] = [];
  for (const place of COUNTY_V2_PLACES) {
    if (place.locationId === 'county-gate') continue;
    const index = COUNTY_V2_PLACES.findIndex((p) => p.locationId === place.locationId);
    result.push({
      from: 'county-gate',
      to: place.locationId,
      travelDurationSeconds: 60 + (index % 6) * 60,
    });
  }
  for (const home of COUNTY_V2_RESIDENCE_LOCATIONS) {
    const homeBlock = COUNTY_V2_PLACES.find((place) => place.locationId === home)!.block;
    for (const third of THIRD_SPACES) {
      const thirdBlock = COUNTY_V2_PLACES.find((place) => place.locationId === third)!.block;
      result.push({
        from: home,
        to: third,
        travelDurationSeconds: homeBlock === thirdBlock ? 180 : 420,
      });
    }
  }
  return result;
}

export const COUNTY_V2_SPATIAL: SpatialTerms = deepFreeze({
  layout: 'explicit-areas',
  version: 'town-explicit-areas-v1',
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
  placeTypes: PLACE_TYPES,
  places: COUNTY_V2_PLACES.map((place) => ({
    locationId: place.locationId,
    name: place.name,
    type: place.type,
    capacity: place.capacity,
    areaId: 'county-seat',
  })),
  links: links(),
});

export function countyV2ResidenceFor(index: number): string {
  return COUNTY_V2_RESIDENCE_LOCATIONS[index % COUNTY_V2_RESIDENCE_LOCATIONS.length]!;
}

export function countyV2BlockOf(locationId: string): string {
  return COUNTY_V2_PLACES.find((place) => place.locationId === locationId)?.block ?? '车站街';
}
