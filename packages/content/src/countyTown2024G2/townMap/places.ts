/** The places every town has: what each is, the ground it takes and where in a town it is found. */
import type { SpatialPlaceTypes } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import type { Outlying, Quarter } from './landforms';

export const TOWN_PLACE_TYPES: SpatialPlaceTypes = deepFreeze({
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
  铺面: { role: 'market', activityAffinities: ['trade', 'work', 'socialize'] },
  工场: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
  住宅: { role: 'residence', activityAffinities: ['sleep', 'socialize'] },
  林地: { role: 'production', activityAffinities: ['work', 'produce'] },
  渔场: { role: 'production', activityAffinities: ['work', 'produce'] },
  供水站: { role: 'production', activityAffinities: ['work', 'produce', 'trade'] },
});

export type TownPlace = {
  readonly locationId: string;
  readonly type: string;
  readonly capacity: number;
  /** The part of the town it counts in (`COUNTY_DISTRICTS`). */
  readonly district: 'centre' | 'west' | 'east';
  /** Its ground along the street and back from it, metres. */
  readonly ground: readonly [widthM: number, depthM: number];
  /**
   * Where it is looked for: the quarters it may stand in, the likeliest first, and how far from the
   * middle of the town along the streets; or out of town, at the end of that road.
   */
  readonly site: { readonly quarters: readonly Quarter[]; readonly nearM: number } | Outlying;
};

const RESIDENTIAL =
  /school|middle|vocational|gym|furniture|appliance|repair|tofu|oil-press|farm-fields|woodlot|home-[3-7]$/u;
const INDUSTRIAL = /gate|power|station/u;
const districtOf = (
  locationId: string,
  quarters: readonly Quarter[] | Outlying,
): TownPlace['district'] =>
  RESIDENTIAL.test(locationId)
    ? 'west'
    : INDUSTRIAL.test(locationId) || typeof quarters === 'string' || quarters[0] === 'work'
      ? 'east'
      : 'centre';

const place = (
  locationId: string,
  type: string,
  capacity: number,
  ground: TownPlace['ground'],
  quarters: readonly Quarter[] | Outlying,
  nearM = 0,
): TownPlace => ({
  locationId,
  type,
  capacity,
  district: districtOf(locationId, quarters),
  ground,
  site: typeof quarters === 'string' ? quarters : { quarters, nearM },
});

/**
 * Every place a town may have, in the order they choose their ground; the office and the market stand
 * on the square. A town has the public ones and homes, those its firms are in, and some premises
 * nobody is in, to let.
 */
const ALL_PLACES: readonly TownPlace[] = deepFreeze([
  place('county-office', '镇政府', 60, [25, 20], ['high']),
  place('county-market', '菜市', 160, [30, 20], ['high']),
  place('county-gate', '镇口', 300, [30, 20], ['gate'], 1_000),
  place('county-restaurant', '食堂', 80, [20, 15], ['high'], 50),
  place('county-noodle-shop', '面馆', 32, [15, 10], ['high'], 60),
  place('county-clinic', '卫生室', 30, [25, 20], ['high', 'home'], 80),
  place('county-supermarket', '超市', 80, [25, 20], ['high'], 80),
  place('county-inn', '旅馆', 18, [20, 15], ['gate', 'high', 'work'], 170),
  place('county-clothing', '成衣铺', 24, [10, 15], ['high'], 90),
  place('county-barber', '理发店', 12, [10, 10], ['high', 'home'], 90),
  place('county-teahouse', '茶馆', 40, [15, 15], ['water', 'high'], 110),
  place('county-tavern', '酒馆', 28, [15, 15], ['water', 'high'], 125),
  place('county-fishpond', '渔场', 30, [30, 25], ['water', 'high'], 190),
  place('county-furniture', '家具店', 24, [15, 15], ['high', 'home'], 120),
  place('county-appliance', '家电行', 20, [15, 15], ['high', 'home'], 125),
  place('county-grocery', '日杂店', 40, [10, 10], ['home'], 120),
  place('county-school', '小学', 160, [30, 20], ['home'], 160),
  place('county-middle', '中学', 120, [30, 20], ['home'], 210),
  place('county-vocational', '职教中心', 60, [25, 20], ['home'], 190),
  place('county-gym', '球馆', 60, [30, 20], ['home'], 150),
  place('county-transport', '运输队', 24, [25, 20], ['work', 'gate'], 230),
  place('county-warehouse', '仓库', 40, [25, 20], ['work', 'gate'], 240),
  place('county-textile', '纺织作坊', 30, [30, 20], ['work'], 190),
  place('county-power', '变电所', 16, [25, 20], ['work', 'home'], 260),
  place('county-water', '供水站', 16, [25, 20], ['water', 'work'], 230),
  place('county-carpentry', '木工房', 24, [20, 15], ['work'], 190),
  place('county-garment', '成衣作坊', 30, [15, 15], ['work'], 180),
  place('county-hardware', '五金作坊', 24, [15, 15], ['work'], 190),
  place('county-mill', '磨坊', 24, [15, 15], ['work', 'water'], 170),
  place('county-slaughter', '屠宰点', 20, [15, 15], ['work', 'home'], 210),
  place('county-oil-press', '油坊', 16, [15, 15], ['home', 'work'], 150),
  place('county-tofu', '豆腐坊', 16, [10, 10], ['home'], 110),
  place('county-repair', '修理铺', 16, [10, 10], ['high', 'home'], 170),
  place('county-sawmill', '木工房', 24, [20, 15], ['work'], 190),
  place('county-timber-yard', '木工房', 24, [25, 20], ['work'], 210),
  place('county-shoe-works', '成衣作坊', 24, [15, 15], ['work'], 185),
  ...[60, 90, 130, 75, 160, 110, 190, 140].map((nearM, i) =>
    place(
      `county-shop-${i + 1}`,
      '铺面',
      24,
      [10, 15],
      i % 2 === 0 ? ['high', 'home'] : ['home'],
      nearM,
    ),
  ),
  ...[200, 230, 180, 250, 210].map((nearM, i) =>
    place(`county-workshop-${i + 1}`, '工场', 24, [15, 15], ['work', 'home'], nearM),
  ),
  place('county-home-1', '住宅', 40, [20, 20], ['home', 'high'], 80),
  place('county-home-2', '住宅', 40, [20, 20], ['home', 'high'], 100),
  place('county-home-3', '住宅', 40, [20, 20], ['home'], 130),
  place('county-home-4', '住宅', 40, [20, 20], ['home'], 150),
  place('county-home-5', '住宅', 40, [20, 20], ['home'], 140),
  place('county-home-6', '住宅', 40, [20, 20], ['home'], 130),
  place('county-home-7', '住宅', 40, [20, 20], ['home', 'water'], 160),
  place('county-home-8', '住宅', 40, [20, 20], ['water', 'home'], 120),
  place('farm-fields', '农田', 90, [30, 30], 'farm'),
  place('county-woodlot', '林地', 40, [30, 25], 'wood'),
  place('county-brickworks', '砖窑', 36, [30, 25], 'kiln'),
  place('county-cement', '水泥作坊', 24, [30, 25], 'cement'),
  place('county-sand-pit', '砖窑', 24, [25, 20], 'kiln'),
]);

export const TOWN_HOME_IDS: readonly string[] = deepFreeze(
  ALL_PLACES.filter(({ type }) => type === '住宅').map(({ locationId }) => locationId),
);
/** What every town has whoever lives there. */
const EVERY_TOWNS: ReadonlySet<string> = new Set([
  ...TOWN_HOME_IDS,
  'county-office',
  'county-market',
  'county-gate',
  'county-clinic',
  'county-school',
  'county-fishpond',
  'county-woodlot',
]);
const TO_LET = /^county-(shop|workshop)-(\d+)$/u;
/** Whether it is one of the town's premises that stood empty when it opened. */
export const isToLet = (locationId: string): boolean => TO_LET.test(locationId);
/** The places of a town whose firms are at `taken`, with so many empty shops and workshops. */
export function placesWith(
  taken: Iterable<string>,
  toLet: { readonly shops: number; readonly workshops: number },
): readonly TownPlace[] {
  const firms = new Set(taken);
  return ALL_PLACES.filter(({ locationId }) => {
    const [, kind, n] = TO_LET.exec(locationId) ?? [];
    if (kind !== undefined) return Number(n) <= (kind === 'shop' ? toLet.shops : toLet.workshops);
    return EVERY_TOWNS.has(locationId) || firms.has(locationId);
  });
}
/** Premises to let when a town of `n` opens. */
export const toLetAt = (n: number) => ({
  shops: Math.min(8, Math.max(3, Math.round(n / 14))),
  workshops: Math.min(5, Math.max(2, Math.round(n / 40))),
});
const byId = new Map(ALL_PLACES.map((one) => [one.locationId, one]));
export function townPlace(locationId: string): TownPlace {
  const found = byId.get(locationId);
  if (found === undefined) throw new Error(`town-map-unknown-place:${locationId}`);
  return found;
}
/** The land a firm takes with its place: a yard behind a shop, a workshop's, a field or a pit. */
export function firmGroundSqm(locationId: string): number {
  const { site } = townPlace(locationId);
  if (typeof site === 'string') return 2_400;
  return site.quarters[0] === 'work' ? 600 : 300;
}
